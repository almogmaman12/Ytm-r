'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{PGlite}=require('@electric-sql/pglite');
const {createActivity}=require('./device-activity'),{createPhoneLayoutStore}=require('./phone-layout');
const {operations}=require('./cloud-operations'),{migration}=require('./cloud-portable');
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
for(const name of ['Neon','Supabase','Cloudflare D1','Turso'])test('actual activity and layouts '+name,async t=>{
  const pg=['Neon','Supabase'].includes(name),db=pg?new PGlite():new DatabaseSync(':memory:');
  t.after(()=>db.close());
  if(!pg)for(const {sql} of migration(undefined,name==='Cloudflare D1'?'d1':'turso'))db.exec(sql);
  const raw=async(sql,params)=>{assert(pg,'Unexpected raw query');return (await db.query(sql,params)).rows;};
  const execute=async batch=>{
    if(pg)return db.transaction(async tx=>{const results=[];for(const {sql,params} of batch)results.push((await tx.query(sql,params)).rows);return results;});
    db.exec('BEGIN IMMEDIATE');try{const results=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}
  };
  const ops=operations(name,execute),opts={operations:ops,schemaInitializer:pg?null:async()=>{}};
  let now=1770000000000,n=0;
  const make=()=>createActivity(raw,{...opts,now:()=>now,id:()=>String(++n).padStart(32,'0')});
  const activity=make();await activity.init();
  activity.record('room1',{id:'test',name:'Demo'},'paired');
  activity.record('room2',{id:'other',name:'Demo'},'connected');
  assert.equal((await activity.list('room1')).length,1);
  assert.equal(await activity.flush(),true);
  const restarted=make();await restarted.init();
  assert.equal((await restarted.list('room1','test')).length,1);
  assert.equal((await restarted.list('room1','other')).length,0);
  now+=31*86400000;await restarted.init();assert.equal((await restarted.list('room1')).length,0);
  if(pg)await createPhoneLayoutStore(raw,{...opts,leases:true}).init();
  const store=createPhoneLayoutStore(raw,opts),room='a'.repeat(64),other='b'.repeat(64);
  assert.deepEqual(await store.load(room),{layout:null});
  const saved=await store.save(room,layout);assert.deepEqual(await store.load(room),{layout,updated:saved.updated});
  assert.deepEqual(await store.load(other),{layout:null});
  const leased=createPhoneLayoutStore(raw,{...opts,leases:true});assert.equal((await leased.load(room)).updated,saved.updated);
  assert.equal(await ops.saveLayout(room,{...layout,density:'normal'},saved.updated+1,true),null);
  assert.deepEqual((await leased.load(room)).layout,layout);
  const ahead='c'.repeat(64),high='d'.repeat(64);
  const future=String(Date.now()+86400000);
  assert.deepEqual(await ops.saveLayout(ahead,layout,future),{updated:future});
  const res=await store.save(ahead,{...layout,density:'normal'});
  assert.equal(res.updated,Number(future)+1);
  assert.deepEqual(await store.load(ahead),{layout:{...layout,density:'normal'},updated:res.updated});
  const max='9223372036854775807';assert.deepEqual(await ops.saveLayout(high,layout,max),{updated:max});
  assert.deepEqual(await store.load(high),{layout,updated:null,version:max});
  await assert.rejects(store.save(high,{...layout,density:'normal'}),/version unavailable/);
  assert.deepEqual(await ops.loadLayout(high),{layout,updated:max});
  assert.equal(await ops.saveLayoutIfCurrent(high,layout,max),null);
  assert.deepEqual(await ops.loadLayout(high),{layout,updated:max});
  if(pg){
    const rawStore=createPhoneLayoutStore(raw);
    const rawScope='e'.repeat(64);
    await ops.saveLayout(rawScope,layout,future);
    const rawSaved=await rawStore.save(rawScope,{...layout,density:'normal'});
    assert.equal(rawSaved.updated,Number(future)+1);
    assert.equal((await rawStore.load(rawScope)).updated,rawSaved.updated);
    assert.deepEqual(await rawStore.load(high),{layout,updated:null,version:max});
    await assert.rejects(rawStore.save(high,layout),/version unavailable/);
    const rawLease=createPhoneLayoutStore(raw,{leases:true});
    const leaseScope='f'.repeat(64);await ops.saveLayout(leaseScope,layout,future);
    const leaseSaved=await rawLease.save(leaseScope,layout);
    assert.equal(leaseSaved.updated,Number(future)+1);
  }

});
