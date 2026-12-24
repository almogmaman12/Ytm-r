'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {createAppProof,TABLE}=require('./cloud-turso-app-proof'),{codec}=require('./cloud-manager');
const key=Buffer.alloc(32,1),scope='a'.repeat(64),at=1770000000000;
function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const run=async b=>{db.exec('BEGIN IMMEDIATE');try{const r=b.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  return {db,run};
}
test('application proof persists once across manager restarts and is authenticated',async t=>{
  const {db,run}=fixture(t);let attempts=0;
  const make=()=>createAppProof({run,scope,codec:codec(key),budget:()=>true,now:()=>at,makeLifecycle:claim=>({validate:async()=>{
    attempts++;assert(await claim({operation:'turso-isolated-validation',attemptId:'b'.repeat(32)}));return {status:'verified',cleanup:'verified',tables:18,batches:23,eligible:false};
  }})});
  assert.equal((await make().check()).status,'verified');assert.equal((await make().check()).status,'verified');assert.equal(attempts,1);
  db.exec("UPDATE "+TABLE+" SET payload='tampered'");assert.equal((await make().check()).reason,'proof_unconfirmed');assert.equal(attempts,1);
});
test('unknown previous claim, missing state and no reserve refuse another synthetic database',async t=>{
  const {db,run}=fixture(t);let attempts=0;
  const make=(budget=()=>true)=>createAppProof({run,scope,codec:codec(key),budget,now:()=>at,makeLifecycle:claim=>({validate:async()=>{
    attempts++;assert(await claim({operation:'turso-isolated-validation',attemptId:'c'.repeat(32)}));throw Error('Synthetic result lost');
  }})});
  assert.equal((await make(()=>false).check()).status,'deferred');assert.equal(attempts,0);
  assert.equal((await make().check()).reason,'proof_unconfirmed');assert.equal((await make().check()).reason,'previous_probe_unconfirmed');assert.equal(attempts,1);
  db.exec('DELETE FROM '+TABLE);assert.equal((await make().check()).reason,'proof_unconfirmed');assert.equal(attempts,1);
});

test('concurrent durable claims allow only one synthetic creation, and read-only hydration needs no authorization to create',async t=>{
  const {run}=fixture(t);let created=0;
  const make=id=>createAppProof({run,scope,codec:codec(key),budget:()=>true,now:()=>at,makeLifecycle:claim=>({validate:async()=>{
    if(!await claim({operation:'turso-isolated-validation',attemptId:id}))return {status:'deferred',eligible:false};
    created++;await Promise.resolve();return {status:'verified',cleanup:'verified',tables:18,batches:24,eligible:false};
  }})});
  await Promise.all([make('a'.repeat(32)).check(),make('b'.repeat(32)).check()]);
  assert.equal(created,1);assert.equal((await make('c'.repeat(32)).stored()).status,'verified');assert.equal(created,1);
});
test('lost durable marker CREATE acknowledgment never authorizes a fresh synthetic database',async t=>{
  const {run}=fixture(t);let created=0,lose=true;
  const transport=async b=>{const result=await run(b);if(lose&&b.some(x=>x.sql.startsWith('CREATE TABLE '+TABLE))){lose=false;throw Error('Lost durable marker ACK');}return result;};
  const make=()=>createAppProof({run:transport,scope,codec:codec(key),budget:()=>true,now:()=>at,makeLifecycle:claim=>({validate:async()=>{
    if(!await claim({operation:'turso-isolated-validation',attemptId:'d'.repeat(32)}))return {status:'deferred',eligible:false};
    created++;return {status:'verified',cleanup:'verified',tables:18,batches:24,eligible:false};
  }})});
  assert.equal((await make().check()).status,'deferred');assert.equal((await make().check()).reason,'previous_probe_unconfirmed');assert.equal(created,0);
});
