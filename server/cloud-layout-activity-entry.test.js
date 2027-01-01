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
  const updatedLayout={...layout,density:'normal'};
  const cas='1'.repeat(64),missing='2'.repeat(64),leaseCas='3'.repeat(64);
  const created=await store.save(cas,layout,null);
  assert.ok(Number.isSafeInteger(created.updated));
  assert.equal((await store.save(cas,updatedLayout,null)).outcome,'conflict');
  assert.equal((await store.save(missing,updatedLayout,String(created.updated))).outcome,'conflict');
  assert.equal((await store.load(missing)).layout,null);
  const changed=await store.save(cas,updatedLayout,String(created.updated));
  assert.ok(changed.updated>created.updated);
  assert.equal((await store.save(cas,layout,String(created.updated))).outcome,'conflict');
  assert.deepEqual(await store.load(cas),{layout:updatedLayout,updated:changed.updated});
  assert.equal((await store.save(high,updatedLayout,max)).outcome,'conflict');
  assert.deepEqual(await ops.loadLayout(high),{layout,updated:max});
  for(const invalid of [1,'01','-1','9223372036854775808',{},true])await assert.rejects(store.save(cas,layout,invalid),/Invalid expected/);
  // Omission intentionally remains an ordinary confirmed replacement.
  const overwritten=await store.save(cas,layout);assert.ok(overwritten.updated>changed.updated);
  const lc=await ops.saveLayout(leaseCas,layout,'100',true,true,null);
  assert.equal(lc.updated,'100');
  assert.equal(await ops.saveLayout(leaseCas,updatedLayout,'101',true,true,'100'),null);
  await execute([{sql:'UPDATE ytmr_phone_layout_v1 SET lease_until=NULL WHERE room='+ (pg?'$1':'?1'),params:[leaseCas]}]);
  assert.deepEqual(await ops.saveLayout(leaseCas,updatedLayout,'99',true,true,'100'),{updated:'101'});
  assert.equal(await ops.saveLayout(leaseCas,layout,'102',true,true,'100'),null);
  assert.deepEqual(await ops.loadLayout(leaseCas),{layout:updatedLayout,updated:'101'});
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
    const rawCas='4'.repeat(64),rawLeaseCas='5'.repeat(64);
    const rawCreate=await rawStore.save(rawCas,layout,null);
    assert.equal((await rawStore.save(rawCas,updatedLayout,null)).outcome,'conflict');
    const rawUpdated=await rawStore.save(rawCas,updatedLayout,String(rawCreate.updated));
    assert.ok(rawUpdated.updated>rawCreate.updated);
    assert.equal((await rawStore.save(rawCas,layout,String(rawCreate.updated))).outcome,'conflict');
    assert.deepEqual(await rawStore.load(rawCas),{layout:updatedLayout,updated:rawUpdated.updated});
    const rc=await rawLease.save(rawLeaseCas,layout,null);
    await execute([{sql:'UPDATE ytmr_phone_layout_v1 SET lease_until=NULL WHERE room=$1',params:[rawLeaseCas]}]);
    const rr=await rawLease.save(rawLeaseCas,updatedLayout,String(rc.updated));
    assert.ok(rr.updated>rc.updated);
  }

});

test('conditional layout save does not retry an ambiguous dispatched mutation',async()=>{
  const lost=Error('synthetic lost acknowledgement');let calls=0;
  const operations={saveLayout:async(...args)=>{calls++;assert.equal(args[5],'123');throw lost;},loadLayout:async()=>null,readLayoutLease:async()=>null};
  const store=createPhoneLayoutStore(async()=>[],{operations,leases:true,schemaInitializer:async()=>{}});
  await assert.rejects(store.save('a'.repeat(64),layout,'123'),e=>e===lost);
  assert.equal(calls,1);
  calls=0;
  const raw=createPhoneLayoutStore(async sql=>{if(sql.startsWith('UPDATE ')){calls++;throw lost;}return [];},{leases:true});
  await assert.rejects(raw.save('a'.repeat(64),layout,'123'),e=>e===lost);
  assert.equal(calls,1);
});

test('owner layout command accepts only exact conditional save bases and forwards to current scope',async()=>{
  const fs=require('node:fs'),source=fs.readFileSync(require.resolve('./server.js'),'utf8');
  const start=source.indexOf("      if(msg.cmd==='phone_layout'){");
  const end=source.indexOf("      if(msg.cmd==='pc_files'){",start);
  assert.ok(start>=0&&end>start);
  const {validLayoutExpectedVersion,isLayoutMutationUnconfirmed,layoutMutationUnconfirmed}=require('./phone-layout');
  const execute=new Function('deps',`return async()=>{const {msg,calendarOwner,ws,send,validLayoutExpectedVersion,cloudQuery,roomKey,token,phoneLayout,isUnconfirmedMutation,isLayoutMutationUnconfirmed,databaseRouter}=deps;let phoneLayoutBusy=false,lastPhoneLayout=0;${source.slice(start,end)}}`) ;
  const calls=[],responses=[],token='fixture',scope='a'.repeat(64),request='r1';
  const deps={calendarOwner:()=>true,ws:{joined:true,readyState:1,dev:false},send:(_ws,frame)=>responses.push(frame),validLayoutExpectedVersion,cloudQuery:true,databaseRouter:null,roomKey:t=>{assert.equal(t,token);return scope;},token,phoneLayout:{save:async(...args)=>{calls.push(args);return {updated:44};},load:async()=>({layout:null})},isUnconfirmedMutation:()=>false,isLayoutMutationUnconfirmed};
  async function cmd(value,overrides={}){await execute({...deps,msg:{cmd:'phone_layout',value:{request,...value}},...overrides})();}
  await cmd({action:'save',layout,expectedVersion:'123'},{calendarOwner:()=>false});assert.equal(calls.length,0);
  for(const expectedVersion of [12,'01','9223372036854775808',true,{},undefined])await cmd({action:'save',layout,expectedVersion});
  await cmd({action:'load',expectedVersion:null});assert.equal(calls.length,0);
  assert.equal(responses.length,7);assert.ok(responses.every(r=>r.error&&r.expectedVersionSupported===true));
  await cmd({action:'save',layout,expectedVersion:'123'},{cloudQuery:false});assert.equal(responses.at(-1).expectedVersionSupported,true);assert.match(responses.at(-1).error,/not configured/);
  await cmd({action:'save',layout,expectedVersion:'123'},{phoneLayout:{save:async()=>{throw Error('failed');}}});assert.equal(responses.at(-1).expectedVersionSupported,true);assert.match(responses.at(-1).error,/request failed/);
  await cmd({action:'save',layout,expectedVersion:'123'},{phoneLayout:{save:async()=>{throw Error('lost');}},isUnconfirmedMutation:()=>true});assert.equal(responses.at(-1).expectedVersionSupported,true);assert.equal(responses.at(-1).outcome,'pending_confirmation');
  await cmd({action:'save',layout,expectedVersion:'123'},{phoneLayout:{save:async()=>{throw layoutMutationUnconfirmed();}}});assert.equal(responses.at(-1).outcome,'pending_confirmation');
  await cmd({action:'save',layout,expectedVersion:'123'});assert.deepEqual(calls[0],[scope,layout,'123']);assert.equal(responses.at(-1).expectedVersionSupported,true);
  await cmd({action:'save',layout,expectedVersion:null});assert.deepEqual(calls[1],[scope,layout,null]);
  await cmd({action:'save',layout});assert.deepEqual(calls[2],[scope,layout,undefined]);assert.equal(responses.at(-1).expectedVersionSupported,true);
  await cmd({action:'load'});assert.equal(responses.at(-1).expectedVersionSupported,true);
});

test('manager never publishes conditional conflict as confirmed replicated layout',async t=>{
  const {createManager}=require('./cloud-manager'),{storage}=require('./cloud-storage');
  let now=1770000000000,stored,replicaWrites=0,reads=0,mode='success';
  const stores=storage({},()=>{throw Error('Unexpected network');},()=>now);
  stores.redis.configured=true;
  stores.redis.access=async(_id,value)=>{if(value){replicaWrites++;stored=value;}return stored;};
  const room='a'.repeat(64),base={layout,updated:123};
  const primary={save:async(scope,input,expected)=>{assert.equal(scope,room);assert.equal(expected,mode==='success'?undefined:'123');return mode==='success'?{updated:123}:{outcome:'conflict',error:'changed'};},load:async()=>{reads++;if(mode==='conflict')throw Error('Unavailable');return base;}};
  const manager=createManager({env:{CLOUD_BACKUP_KEY:'synthetic-test-only'},primary,stores,now:()=>now});t.after(()=>manager.stopBackground());
  await manager.layout.save(room,layout);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(replicaWrites,1);
  assert.deepEqual(await manager.layout.load(room),base);assert.equal(reads,0);
  mode='conflict';assert.equal((await manager.layout.save(room,{...layout,density:'normal'},'123')).outcome,'conflict');
  await new Promise(resolve=>setImmediate(resolve));assert.equal(replicaWrites,1);
  // Prior cached data cannot be presented as a new authoritative base.
  await assert.rejects(manager.layout.load(room),/Unavailable/);assert.equal(reads,1);
});
