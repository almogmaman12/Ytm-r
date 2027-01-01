'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{PGlite}=require('@electric-sql/pglite');
const {createNamedDispatch}=require('./cloud-named-dispatch');
const {migration}=require('./cloud-portable');
function fixtureSerial(){let tail=Promise.resolve();return fn=>{const result=tail.then(fn);tail=result.catch(()=>{});return result;};}
test('named operations compile for the authority selected inside the serial gate; no blind retries',async t=>{
  const pg=new PGlite(),sqlite=new DatabaseSync(':memory:');t.after(()=>pg.close());t.after(()=>sqlite.close());
  await pg.exec('CREATE TABLE ytmr_devices_v1(id text PRIMARY KEY,data jsonb NOT NULL)');
  for(const {sql} of migration())sqlite.exec(sql);
  let lease={provider:'Neon',epoch:'1'},dispatches=0,lose=false;const seen=[];
  const serialize=fixtureSerial();
  const dispatcher=createNamedDispatch({serialize,select:()=>lease,dispatch:async(owned,batch,name)=>{
    assert.deepEqual(owned,lease);dispatches++;seen.push([owned.provider,name,batch[0].sql]);
    let result;
    if(owned.provider==='Neon')result=await pg.transaction(async tx=>{
      const rows=[];for(const x of batch)rows.push((await tx.query(x.sql,x.params)).rows);return rows;
    });else{
      sqlite.exec('BEGIN IMMEDIATE');try{result=batch.map(x=>sqlite.prepare(x.sql).all(...x.params));sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}
    }
    if(lose)throw Error('Lost acknowledgement');return result;
  }});
  const device={id:'a'.repeat(16),name:'Fixture',hash:'b'.repeat(64),token:'fictional-token-abcdefghijkl',created:1,lastSeen:1,paused:false,calendar:false,profile:'viewer'};
  await dispatcher.api.insertDevice(device);
  assert.equal((await dispatcher.api.lookupDevice(device.id)).name,'Fixture');
  const switchFirst=serialize(async()=>{lease={provider:'Turso',epoch:'2'};});
  const pending=dispatcher.api.insertDevice({...device,name:'Portable'});
  await switchFirst;await pending;assert.equal((await dispatcher.api.lookupDevice(device.id)).name,'Portable');
  assert.match(seen[0][2],/\$1/);assert.match(seen[2][2],/\?1/);
  const before=dispatches;lose=true;await assert.rejects(dispatcher.api.renameDevice(device.id,'Committed',2),/Lost acknowledgement/);
  assert.equal(dispatches,before+1);lose=false;assert.equal((await dispatcher.api.lookupDevice(device.id)).name,'Committed');
  await assert.rejects(dispatcher.invoke('SELECT data',[]),/Unknown named/);
  await assert.rejects(dispatcher.invoke('__proto__',[]),/Unknown named/);
});
test('invalid authority and incomplete batch results fail closed',async()=>{
  let lease=null,calls=0;const {api}=createNamedDispatch({serialize:fixtureSerial(),select:()=>lease,dispatch:async()=>{calls++;return []}});
  await assert.rejects(api.lookupDevice('a'.repeat(16)),/authority unavailable/);assert.equal(calls,0);
  lease={provider:'Turso',epoch:'2'};await assert.rejects(api.lookupDevice('a'.repeat(16)),/outcome unconfirmed/);assert.equal(calls,1);
});


test('confirmed occupied share slots continue under the current exact authority; unknown outcomes do not retry',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration())db.exec(sql);
  let epoch=1n,calls=0,loss=false;
  const {api}=createNamedDispatch({serialize:fixtureSerial(),select:()=>({provider:'Turso',epoch:String(epoch)}),dispatch:async(lease,batch)=>{
    assert.equal(lease.epoch,String(epoch));calls++;db.exec('BEGIN IMMEDIATE');
    let result;try{result=batch.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');epoch++;}catch(e){db.exec('ROLLBACK');throw e;}
    if(loss)throw Error('Ambiguous dispatch');return result;
  }});
  const room='c'.repeat(64),first='a'.repeat(32),second='b'.repeat(32),third='d'.repeat(32),cfg=id=>JSON.stringify({source:id,mode:'schedule',retainRevisions:2,configVersion:'f'.repeat(32)});
  assert.equal((await api.createShare(room,first,'a'.repeat(64),cfg(first))).share.slot,0);
  assert.equal((await api.createShare(room,second,'b'.repeat(64),cfg(second))).share.slot,1);
  const before=calls;loss=true;await assert.rejects(api.createShare(room,third,'d'.repeat(64),cfg(third)),/Ambiguous dispatch/);assert.equal(calls,before+1);
  loss=false;assert.equal((await api.listShares(room)).length,2);
});

test('generic dispatcher refuses authority rollback or an ownership change in the same epoch before transport',async()=>{
  for(const next of [{provider:'Neon',epoch:'4'},{provider:'Supabase',epoch:'5'}]){
    let reads=0,calls=0;
    const {api}=createNamedDispatch({serialize:fixtureSerial(),select:()=>++reads===1?{provider:'Neon',epoch:'5'}:next,dispatch:async()=>{calls++;return [[]];}});
    await assert.rejects(api.lookupDevice('a'.repeat(16)),/authority regressed/);assert.equal(calls,0);
  }
});

test('named result arrays must be dense own-index records, but confirmed empty rows remain valid',async()=>{
 const device={id:'a'.repeat(16),name:'Fixture',hash:'b'.repeat(64),token:'fictional-token-abcdefghijkl',created:1,lastSeen:1,paused:false,calendar:false,profile:'viewer'};
 const inherited=()=>{const x=Array(1),p=Object.create(Array.prototype);p[0]=[];Object.setPrototypeOf(x,p);return x;};
 const inner=Array(1),proto=Object.create(Array.prototype);proto[0]={};Object.setPrototypeOf(inner,proto);
 for(const result of [Array(1),inherited(),[Array(1)],[inner],[[null]],[[[]]],[{}]]){
  let calls=0;const {api}=createNamedDispatch({serialize:fixtureSerial(),select:()=>({provider:'Neon',epoch:'1'}),dispatch:async()=>{calls++;return result;}});
  await assert.rejects(api.insertDevice(device),/outcome unconfirmed/);assert.equal(calls,1);
 }
 let calls=0;const {api}=createNamedDispatch({serialize:fixtureSerial(),select:()=>({provider:'Neon',epoch:'1'}),dispatch:async()=>{calls++;return [[]];}});
 assert.equal(await api.lookupDevice(device.id),null);assert.equal(calls,1);
 await assert.rejects(api.insertDevice(device),/outcome unconfirmed/);assert.equal(calls,2);
});
test('atomic transports reject sparse params/results and inherited indexes before treating them as confirmed',async()=>{
 const atomic=require('./cloud-atomic'),command={sql:'SELECT 1',params:[]};
 const hole=value=>{const r=Array(1),proto=Object.create(Array.prototype);proto[0]=value;Object.setPrototypeOf(r,proto);return r;};
 for(const bad of [Array(1),hole(command)])assert.throws(()=>atomic.checked(bad),/Invalid batch/);
 for(const params of [Array(1),hole('x')])assert.throws(()=>atomic.checked([{...command,params}]),/Invalid batch/);
 for(const response of [Array(1),hole({success:true,results:[]}),[{success:true,results:Array(1)}],[{success:true,results:hole({})}],[{success:true,results:[null]}]]){
  const d1=atomic.d1({withSession:()=>({prepare:()=>({}),batch:async()=>response})});await assert.rejects(d1([command]),/D1 outcome unknown/);
 }
 assert.deepEqual(await atomic.d1({withSession:()=>({prepare:()=>({}),batch:async()=>[{success:true,results:[]} ]})})([command]),[[]]);
 const make=()=>({step_results:[{},{cols:[],rows:[]},{},null],step_errors:[null,null,null,null]});
 for(const mutate of [v=>{delete v.step_results[1]},v=>{delete v.step_errors[1]},v=>{delete v.step_results[2]},v=>{v.step_results[1].rows=Array(1)},v=>{v.step_results[1].rows=hole([])},v=>{v.step_results[1].cols=Array(1)},v=>{v.step_results[1]={cols:[{name:'value'}],rows:[Array(1)]}},v=>{v.step_results[1]={cols:[{name:'value'}],rows:[hole({type:'text',value:'x'})]}}]){
  const x=make();mutate(x);await assert.rejects(atomic.turso(async()=>x)([command]),/Turso batch not confirmed|Invalid Turso result/);
 }
 assert.deepEqual(await atomic.turso(async()=>make())([command]),[[]]);
});
