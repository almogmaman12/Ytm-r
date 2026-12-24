'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {migration,schemas,statements}=require('./cloud-portable');
const {inventory,inspect}=require('./cloud-checkpoints');
const {schemaState,provisionEmpty,createShadowRuntime}=require('./cloud-shadow-runtime');

function sqlite(t,provider){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const adapter={provider,run:async ops=>{
    db.exec('BEGIN IMMEDIATE');
    try{const rows=ops.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }};
  return {db,adapter};
}
test('explicit provisioning leaves an existing archive table intact and rejects a missing marker',async t=>{
  const {db,adapter}=sqlite(t,'turso');
  db.exec("CREATE TABLE ytmr_layout_replica_v1(id TEXT PRIMARY KEY,payload TEXT);INSERT INTO ytmr_layout_replica_v1 VALUES('archive','untouched')");
  assert.equal(await schemaState(adapter),'empty');
  await provisionEmpty(adapter);
  assert.equal(await schemaState(adapter),'ready');
  assert.equal((await inspect(adapter)).token,'new');
  assert.equal(db.prepare('SELECT payload FROM ytmr_layout_replica_v1').get().payload,'untouched');
  db.exec('DELETE FROM ytmr_shadow_checkpoint');
  await assert.rejects(provisionEmpty(adapter));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ytmr_shadow_checkpoint').get().n,0);
});
test('shadow runtime is gated, quota-aware, captures once and never elects an adapter',async t=>{
  const source=sqlite(t,'turso'),target=sqlite(t,'turso');
  await source.adapter.run(migration());
  await source.adapter.run([statements('turso','ytmr_devices_v1').upsert({id:'fictional',data:'{"enabled":true}'})]);
  let permission=false,captures=0,confirms=0,now=1_000_000;
  const proof={source:'Supabase',epoch:'18',cursor:'7',digest:'a'.repeat(64),ready:true};
  const router={portableSnapshot:async()=>{captures++;return {proof,data:await inventory(source.adapter)};},
    confirmSeal:async p=>{confirms++;return p===proof;}};
  const disabled=createShadowRuntime({router,target:target.adapter,budget:()=>true,now:()=>now});
  await disabled.tick();assert.equal(captures,0);assert.equal(disabled.status().phase,'disabled');
  const runtime=createShadowRuntime({enabled:true,router,target:target.adapter,budget:()=>permission,now:()=>now});
  await runtime.tick();assert.equal(runtime.status().phase,'deferred');
  permission=true;await runtime.tick();assert.equal(runtime.status().phase,'unprovisioned');
  assert.equal(captures,0);
  await runtime.initialize();assert.equal(runtime.status().phase,'verified');
  assert.equal(captures,1);assert(confirms>0);assert.equal(runtime.status().eligible,false);
  assert.equal(runtime.status().checkpoint.tables,Object.keys(schemas).length);
  assert.equal((await inventory(target.adapter)).digest,(await inventory(source.adapter)).digest);
  now+=1000;await runtime.tick();assert.equal(captures,1);
  now+=6*60*60*1000;await runtime.tick();assert.equal(captures,2);
});
test('mixed unknown schema is never provisioned or overwritten',async t=>{
  const {db,adapter}=sqlite(t,'d1');
  db.exec("CREATE TABLE ytmr_devices_v1(id TEXT PRIMARY KEY,legacy TEXT);INSERT INTO ytmr_devices_v1 VALUES ('x','keep')");
  await assert.rejects(provisionEmpty(adapter),/Shadow schema mismatch/);
  assert.equal(db.prepare('SELECT legacy FROM ytmr_devices_v1').get().legacy,'keep');
});
