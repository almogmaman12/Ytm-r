'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {endpoint,copy}=require('./cloud-postgres');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {createPgBridgeCapture,legacyNamed}=require('./cloud-pg-bridge-capture');
async function pair(t){
  const db={},engines={},opens=new Set();
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();
    t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    const e=endpoint(name,{async connect(){
      assert(!opens.has(name));opens.add(name);
      return {release(){opens.delete(name);},async query(sql,p){
        if(sql.startsWith('BEGIN;'))return pg.exec(sql);
        return pg.query(sql,p);
      }};
    }},()=>{});
    db[name]=e;await e.init();
    await e.transaction(async q=>{
      for(const op of postgresRecoveryMigration())await q(op.sql);
    });
  }
  const legacy=await db.Neon.transaction(async source=>{
    await source("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{\"wide\":9007199254740993123,\"order\":{\"z\":2,\"a\":1}}')");
    await source("INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until) VALUES ('fictional','{}',9223372036854775806,'2024-01-01T02:03:04.123456Z')");
    const proof=await db.Supabase.transaction(target=>copy(source,target,7,'9223372036854775806',false));
    await source("UPDATE ytmr_writer_guard SET phase='frozen',epoch=7,revision=$1,digest=$2 WHERE id=1",[proof.cursor,proof.digest]);
    return {source:'Neon',ready:true,epoch:7,cursor:proof.cursor,digest:proof.digest,tables:18,verifiedAt:123,history:[]};
  });
  let live=legacy;
  return {db,legacy,opens,engines,loadLegacy:async()=>structuredClone(live),setLive:v=>{live=v;}};
}
test('real legacy PG digest verified on both guarded PG fixtures, independent canonical proof under both open transactions',async t=>{
  const f=await pair(t),adapter=createPgBridgeCapture(f);
  const evidence=await adapter.withSealedPair(f.legacy,async evidence=>{
    assert.deepEqual([...f.opens],['Neon','Supabase']);
    assert.equal(evidence.Neon.legacy.phase,'frozen');assert.equal(evidence.Supabase.legacy.phase,'standby');
    assert.equal(evidence.Neon.legacy.digest,f.legacy.digest);
    assert.deepEqual(evidence.Neon.portable,evidence.Supabase.portable);
    assert.notEqual(evidence.Neon.portable.digest,f.legacy.digest);
    assert.equal(evidence.Neon.portable.revision,'9223372036854775806');
    assert.equal(evidence.Neon.portable.epoch,'7');
    return evidence;
  });
  assert.equal(f.opens.size,0);assert.equal(evidence.Neon.portable.tables,18);
  // Simulate a v2 cold-start authority confirmer. This does not activate.
  const loaded=await adapter.withSealedPair(f.legacy,async x=>x,{confirmAuthority:async()=>true});
  assert.deepEqual(loaded,evidence);
});
test('legacy witness drift, unavailable quota, altered fence, and corrupted data fail before callback',async t=>{
  const f=await pair(t);let calls=0,seen=0;
  const callback=async()=>{calls++;};
  const drift=createPgBridgeCapture({...f,loadLegacy:async()=>++seen===1?f.legacy:{...f.legacy,epoch:8}});
  await assert.rejects(drift.withSealedPair(f.legacy,callback),/Legacy witness changed/);
  const quota=createPgBridgeCapture({...f,budget:()=>false});
  await assert.rejects(quota.withSealedPair(f.legacy,callback),/budget reserved/);
  const adapter=createPgBridgeCapture(f);
  await f.db.Supabase.transaction(q=>q('ALTER TABLE ytmr_devices_v1 DISABLE TRIGGER ytmr_fence'));
  await assert.rejects(adapter.withSealedPair(f.legacy,callback),/schema\/fence mismatch/);
  await f.db.Supabase.transaction(async q=>{
    await q("UPDATE ytmr_writer_guard SET phase='copying' WHERE id=1");
    await q("UPDATE ytmr_devices_v1 SET data='{\"bad\":true}'::jsonb");
    await q("UPDATE ytmr_writer_guard SET phase='standby' WHERE id=1");
    await q('ALTER TABLE ytmr_devices_v1 ENABLE TRIGGER ytmr_fence');
  });
  await assert.rejects(adapter.withSealedPair(f.legacy,callback),/Verification failed/);
  assert.equal(calls,0);
});
test('named operations stay behind existing legacy router, no second write authority',()=>{
  const calls=[];
  const api={one:()=>true};
  const router={named:track=>{calls.push(track);return api;}};
  const track=()=>{};
  assert.equal(legacyNamed(router,track),api);assert.deepEqual(calls,[track]);
  assert.throws(()=>legacyNamed({}),/boundary required/);
});
