'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createHash}=require('node:crypto');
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
  // Model the ledger's existing primary-read exact byte observation. The
  // test never infers a digest from the requested state alone or spends a
  // second witness read; changing the underlying row invalidates evidence.
  let live=legacy,observedRaw=null;
  const loadLegacy=async()=>{observedRaw=JSON.stringify(live);return structuredClone(live);};
  const observedSealedDigest=expected=>observedRaw!==null&&expected?.ready===true&&JSON.stringify(expected)===observedRaw?
    createHash('sha256').update(observedRaw,'utf8').digest('hex'):null;
  return {db,legacy,opens,engines,loadLegacy,observedSealedDigest,setLive:v=>{live=v;observedRaw=null;}};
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

test('automatic bounded preparation verifies real 18-table pair, never grants production eligibility',async t=>{
  const f=await pair(t),{createMigrationPreparation}=require('./cloud-migration-preparation');
  let at=100000,allowed=false,reads=0;
  const service=createMigrationPreparation({db:f.db,loadLegacy:async()=>{reads++;return f.loadLegacy();},observedLegacyDigest:f.observedSealedDigest,budget:()=>allowed,now:()=>at,interval:60000});
  assert.equal((await service.prepare(f.legacy)).status,'waiting_for_verified_pair');
  allowed=true;
  assert.equal((await service.prepare({...f.legacy,ready:false})).status,'waiting_for_verified_pair');
  assert.equal(reads,0,'no probe for dirty seal or unreserved capacity');
  const r=await service.prepare(f.legacy);
  assert.equal(r.status,'pair_verified');assert.equal(r.tables,18);assert.equal(r.productionEligible,false);assert.equal(r.retryNotBefore,at+60000);
  assert.equal(r.blockers.length,4);assert(!JSON.stringify(r).includes(f.legacy.digest));
  const before=reads;assert.equal((await service.prepare(f.legacy)).status,'pair_verified');assert.equal(reads,before);
  const later={...f.legacy,epoch:8};assert.equal(service.status(later).status,'pair_historical');
  at-=1;assert.equal(service.status(f.legacy).retryNotBefore,undefined,'clock rollback cannot imply a retry time');
  at+=60002;assert.equal(service.status(f.legacy).status,'pair_historical');assert.equal(service.status(f.legacy).retryNotBefore,undefined,'elapsed cooldown is not a new scheduled attempt');
  f.setLive(later);assert.equal((await service.prepare(f.legacy)).status,'pair_unconfirmed');
  assert.equal(f.opens.size,0);assert.equal((await f.loadLegacy()).epoch,8,'never modifies authority');
});

test('relay schedules proof only following actual healthy legacy audit; no CAS and no client wake when inactive',async t=>{
  const f=await pair(t),{router}=require('./cloud-router');
  let at=100000,active=false,cas=0,pressure='unknown',reserve=true,witnessReserve=true,loads=0;
  const w={init:f.loadLegacy,load:async()=>{loads++;return f.loadLegacy();},observedSealedDigest:f.observedSealedDigest,cas:async()=>{cas++;throw Error('migration proof must not write authority');}};
  const capacity={providerPressure:()=>pressure,manualPromotionReady:()=>pressure==='normal'&&reserve,info:()=>({pressure:'normal'})};
  const r=router({db:f.db,witness:w,stores:{neon:capacity,supabase:capacity,d1:{witnessRowsReserveReady:()=>witnessReserve}},now:()=>at,log:()=>{},isActive:()=>active,migrationPreflight:true});
  assert.deepEqual(r.status().migrationPreparation.gate,{state:'authority_unverified'});
  await r.init();await r.tick(true);
  assert.equal(r.status().migrationPreparation.status,'waiting_for_verified_pair');
  assert.deepEqual(r.status().migrationPreparation.gate,{state:'waiting_for_activity'});
  active=true;at+=60000;await r.tick(true);
  assert.equal(r.status().migrationPreparation.status,'waiting_for_verified_pair','unknown provider capacity must defer');
  assert.deepEqual(r.status().migrationPreparation.gate,{state:'provider_quota_unconfirmed',provider:'Neon'});
  const before=loads;pressure='normal';reserve=false;
  assert.deepEqual(r.status().migrationPreparation.gate,{state:'provider_reserve_unconfirmed',provider:'Neon'});
  reserve=true;witnessReserve=false;
  assert.deepEqual(r.status().migrationPreparation.gate,{state:'witness_reserve_unconfirmed',provider:'Cloudflare D1'});
  assert.equal(loads,before,'status reads never query the authority');
  witnessReserve=true;at+=60000;await r.tick(true);
  assert.equal(r.status().migrationPreparation.status,'pair_verified');
  assert.equal(r.status().migrationPreparation.productionEligible,false);
  assert.deepEqual(r.status().migrationPreparation.gate,{state:'ready'});
  assert.equal(r.status().replication.ready,true);assert.equal(cas,0);
  pressure='unknown';assert.equal(r.status().migrationPreparation.status,'pair_historical');
});
