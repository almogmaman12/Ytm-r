'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {codec}=require('./cloud-manager'),{TABLE,createAppProof}=require('./cloud-turso-app-proof'),{TABLE_V2,DDL_V2,createAppProofV2,fenceChecks}=require('./cloud-turso-app-proof-v2');
const key=Buffer.alloc(32,1),sc='a'.repeat(64),at=1770000000000;
const initial={status:'blocked',cleanup:'verified',reason:'test_database_configuration_unconfirmed',batches:0,eligible:false};
const final={status:'verified',cleanup:'verified',tables:18,batches:36,appBatches:24,fenceBatches:12,checks:{schema:true,roundTrip:true,rollback:true,paired:true,calendar:true,layout:true,aiShare:true,backup:true,listening:true,cleanup:true},eligible:false,fencing:Object.fromEntries(fenceChecks.map(x=>[x,true]))};
function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const run=async b=>{db.exec('BEGIN IMMEDIATE');try{const r=b.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  let count=0;const opts={run,scope:sc,codec:codec(key),budget:()=>true,now:()=>at};
  const seed=async(value=initial)=>createAppProof({...opts,makeLifecycle:claim=>({validate:async()=>{
    assert(await claim({operation:'turso-isolated-validation',attemptId:'1'.repeat(32)}));
    if(value instanceof Error)throw value;return value;
  }})}).check();
  const make=(id='2'.repeat(32),override={})=>createAppProofV2({...opts,allowV2:true,makeLifecycle:claim=>({validate:async()=>{
    if(!await claim({operation:'turso-isolated-validation',attemptId:id}))return {status:'deferred'};count++;return final;
  }}),...override});
  return {db,run,seed,make,count:()=>count};
}
test('v2 gate exact failed v1, explicit opt-in and immutable one-shot',async t=>{
  const f=fixture(t);assert.equal((await f.make().check()).status,'blocked');assert.equal(f.count(),0);await f.seed();
  const before=f.db.prepare('SELECT * FROM '+TABLE).get();
  assert.equal((await f.make(undefined,{allowV2:false}).check()).reason,'explicit_v2_opt_in_required');
  assert.equal((await f.make().check()).status,'verified');assert.equal(f.count(),1);
  assert.equal((await f.make().check()).status,'verified');assert.equal((await f.make(undefined,{allowV2:false}).stored()).status,'verified');
  assert.equal(f.count(),1);assert.deepEqual(f.db.prepare('SELECT * FROM '+TABLE).get(),before);
});
test('v2 rejects incorrect terminal status/cleanup/reason/batches and invalid prior',async t=>{
  for(const [i,patch] of [{reason:'creation_unconfirmed'},{cleanup:'unconfirmed'},{batches:1},{status:'verified',tables:18,batches:24}].entries()){
    const f=fixture(t);await f.seed({...initial,...patch});assert.equal((await f.make().check()).reason,'v1_retry_not_qualified',String(i));assert.equal(f.count(),0);
  }
  const f=fixture(t);await f.seed(Error('lost'));assert.equal((await f.make().check()).reason,'v1_retry_not_qualified');assert.equal(f.count(),0);
});
test('v2 concurrent claims allow only one creation and reject tampered v1 binding',async t=>{
  const f=fixture(t);await f.seed();await Promise.all([f.make('2'.repeat(32)).check(),f.make('3'.repeat(32)).check()]);
  assert.equal(f.count(),1);f.db.exec("UPDATE "+TABLE+" SET payload='tampered'");
  assert.equal((await f.make().stored()).reason,'v1_retry_not_qualified');
});
test('v2 stale v1 proof between check and claim cannot create marker',async t=>{
  const f=fixture(t);await f.seed();
  const x=await f.make(undefined,{makeLifecycle:claim=>({validate:async()=>{
    f.db.exec("UPDATE "+TABLE+" SET payload='tampered'");assert.equal(await claim({operation:'turso-isolated-validation',attemptId:'2'.repeat(32)}),false);return {status:'deferred'};
  }})}).check();
  assert.equal(x.status,'deferred');assert.equal(f.db.prepare('SELECT count(*) AS n FROM sqlite_schema WHERE name=?').get(TABLE_V2).n,0);
});
test('v2 lost durable claim ACK never retries, missing fencing blocks verified',async t=>{
  const f=fixture(t);await f.seed();let lose=true;
  const transport=async b=>{const r=await f.run(b);if(lose&&b.some(x=>x.sql===DDL_V2)){lose=false;throw Error('lost');}return r;};
  assert.equal((await f.make(undefined,{run:transport}).check()).status,'deferred');
  assert.equal((await f.make().check()).reason,'previous_probe_unconfirmed');assert.equal(f.count(),0);
  const g=fixture(t);await g.seed();
  const x=await g.make(undefined,{makeLifecycle:claim=>({validate:async()=>{assert(await claim({operation:'turso-isolated-validation',attemptId:'2'.repeat(32)}));return {...final,fencing:{}};}})}).check();
  assert.equal(x.status,'blocked');assert.equal(x.reason,'fencing_proof_unconfirmed');assert.equal((await g.make().check()).status,'blocked');
});
test('no successful claim or missing budget can fabricate verified result',async t=>{
  const f=fixture(t);await f.seed();
  assert.equal((await f.make(undefined,{budget:()=>false}).check()).reason,'quota_reserved');
  assert.equal((await f.make(undefined,{makeLifecycle:()=>({validate:async()=>final})}).check()).reason,'proof_unconfirmed');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM sqlite_schema WHERE name=?').get(TABLE_V2).n,0);
});
