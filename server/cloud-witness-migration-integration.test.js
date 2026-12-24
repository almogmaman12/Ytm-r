'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy,verify}=require('./cloud-postgres');
const {inventory}=require('./cloud-checkpoints');
const {router}=require('./cloud-router');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {createPgBridgeCapture}=require('./cloud-pg-bridge-capture');
const {createWitnessMigration}=require('./cloud-witness-migration');
const {ledger,transition}=require('./cloud-ledger');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'fixture-only'};
test('real sealed PG pair + actual SQLite witness CAS + real old ledger parser reject legacy access after migration',async t=>{
  const db={},pgs={},opens=new Set();
  for(const name of ['Neon','Supabase']){
    const pg=pgs[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    const ep=db[name]=endpoint(name,{async connect(){
      assert(!opens.has(name));opens.add(name);
      return {release(){opens.delete(name);},async query(sql,p){
        if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
      }};
    }},()=>{});await ep.init();
    await ep.transaction(async q=>{for(const op of postgresRecoveryMigration())await q(op.sql);});
  }
  const legacy=await db.Neon.transaction(async q=>{
    await q("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{\"wide\":9007199254740993123}')");
    const proof=await db.Supabase.transaction(target=>copy(q,target,7,'9223372036854775806',false));
    await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=7,revision=$1,digest=$2 WHERE id=1",[proof.cursor,proof.digest]);
    return {source:'Neon',ready:true,epoch:7,cursor:proof.cursor,digest:proof.digest,tables:18,verifiedAt:123,history:[]};
  });
  const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());
  witnessDB.exec('CREATE TABLE ytmr_writer_v1 (id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(legacy));
  const legacyLedger=ledger(env,()=>{},undefined,async(_url,request)=>{
    const {sql,params}=JSON.parse(request.body);
    const rows=witnessDB.prepare(sql).all(...params);
    return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows,meta:{served_by_primary:true}}]})};
  });
  let count=0;
  const witness={loadRaw:async()=>witnessDB.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get()?.body,
    async casRaw(old,next){
      count++;assert.deepEqual([...opens],['Neon','Supabase'],'both real PG transactions held during CAS');
      const rows=witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=? RETURNING id').all(next,old);
      assert.equal(rows.length,1);throw Error('simulated lost commit acknowledgment');
    }};
  const make=()=>createWitnessMigration({witness,withSealedPair:createPgBridgeCapture({db,loadLegacy:()=>legacyLedger.load()}).withSealedPair});
  const b=make(),p=await b.preview();
  assert.equal(p.status,'confirmation_required');assert.equal(p.epoch,'7');assert.equal(p.cursor,'9223372036854775806');
  assert.notEqual(p.portableDigest,p.legacyDigest);
  const {source,epoch,cursor,legacyDigest,portableDigest}=p;
  assert.equal((await b.migrate({confirmation:true,source,epoch,cursor,legacyDigest,portableDigest})).status,'migrated_read_only');
  assert.equal(count,1);assert.equal(opens.size,0);
  await assert.rejects(legacyLedger.init(),{code:'WITNESS_INVALID'});
  await assert.rejects(legacyLedger.cas(legacy,transition(legacy,legacy.source,'write_pending')),/Lost ownership race/);
  await assert.rejects(pgs.Neon.query("DELETE FROM ytmr_devices_v1"),/fenced/);
  await assert.rejects(pgs.Supabase.query("DELETE FROM ytmr_live.ytmr_devices_v1"),/fenced/);
  assert.deepEqual(await make().boot(),{status:'migration_read_only',source:'Neon',epoch:'8',eligible:false});
  assert.equal(count,1);
  // Isolated retirement experiment only. It deliberately cannot run against
  // a live router: both endpoints above are disposable PGlite fixtures.
  // A read-only v2 witness is necessary but insufficient if an administrator
  // later restores its old v1 body. Retire the old provider guards with exact
  // migration-bound monotonic floors, leaving all data and native hashes intact.
  const sealedV2=await witness.loadRaw(),v2=JSON.parse(sealedV2);
  const retiredPhase='retired_v2:'+v2.migrationId;
  const expectedEpoch=v2.epoch;
  assert.equal(v2.mode,'migration_read_only');
  const queryGuard="SELECT epoch::text AS epoch,revision::text AS revision,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE";
  const readFloor=name=>db[name].transaction(async q=>(await q(queryGuard))[0]);
  const verifyFloor=async(name)=>db[name].transaction(async q=>{
    const [local]=await q(queryGuard);
    assert.equal(local.epoch,expectedEpoch);
    assert.equal(local.phase,retiredPhase);
    assert.equal(local.revision,legacy.cursor);
    assert.equal(local.digest,legacy.digest);
    await verify(q,legacy);
    assert.equal((await inventory({provider:'postgres',run:async ops=>{
      const rows=[];for(const op of ops)rows.push(await q(op.sql,op.params));return rows;
    }})).digest,v2.portable.digest);
  });
  const retire=async name=>{
    if(await witness.loadRaw()!==sealedV2)throw Error('Migration authority changed');
    await db[name].transaction(async q=>{
      const [local]=await q(queryGuard);
      assert.equal(local.revision,legacy.cursor);assert.equal(local.digest,legacy.digest);
      const before=local.epoch===String(legacy.epoch)&&local.phase===(name===legacy.source?'frozen':'standby');
      const already=local.epoch===expectedEpoch&&local.phase===retiredPhase;
      if(!before&&!already)throw Error('Unconfirmed retirement state');
      await verify(q,legacy);
      assert.equal((await inventory({provider:'postgres',run:async ops=>{
        const rows=[];for(const op of ops)rows.push(await q(op.sql,op.params));return rows;
      }})).digest,v2.portable.digest);
      if(await witness.loadRaw()!==sealedV2)throw Error('Migration authority changed');
      if(before){
        const rows=await q("UPDATE ytmr_writer_guard SET epoch=$1::bigint,phase=$2 WHERE id=1 AND epoch=$3::bigint AND phase=$4 AND revision=$5::bigint AND digest=$6 RETURNING id",
          [expectedEpoch,retiredPhase,local.epoch,local.phase,legacy.cursor,legacy.digest]);
        assert.equal(rows.length,1);
      }
    });
    // Independent post-commit readback: neither 'UPDATE' nor lost ACK alone
    // can authorize a v2 writer. This fixture has no writer activation method.
    if(await witness.loadRaw()!==sealedV2)throw Error('Migration authority changed');
    await verifyFloor(name);
  };
  await retire('Neon');
  assert.equal((await readFloor('Neon')).phase,retiredPhase);
  assert.equal((await readFloor('Supabase')).phase,'standby');
  // Simulate exact old witness restoration halfway through retirement. The
  // old cold router must fail and the fixture must not progress from v1.
  witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(legacy));
  await assert.rejects(retire('Supabase'),/Migration authority changed/);
  const oldRouter=()=>router({witness:legacyLedger,db,stores:{},log:()=>{}});
  await assert.rejects(oldRouter().init(),/Startup fence mismatch|Conflicting database fence/);
  // Restore the same read-only v2 migration fixture (not a production rollback
  // operation). Resume only after independent exact authority/guard reads.
  witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(sealedV2);
  await retire('Neon');await retire('Supabase');await verifyFloor('Neon');await verifyFloor('Supabase');
  const retiredWitness=await witness.loadRaw();
  assert.equal(retiredWitness,sealedV2);
  // Again restore v1 witness alone; both monotonic PG guard floors remain.
  witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(legacy));
  await assert.rejects(oldRouter().init(),/Startup fence mismatch|Conflicting database fence/);
  for(const name of ['Neon','Supabase']){
    await assert.rejects(db[name].transaction(q=>q("DELETE FROM ytmr_devices_v1")),/fenced/);
    assert.equal((await db[name].transaction(q=>q("SELECT count(*)::int AS n FROM ytmr_devices_v1")))[0].n,1);
  }
  // No v2 writer is activated. Full restore of *all* stores, stale running
  // v1 instances and safe partial retirement reconciliation require further
  // independent protocol qualification; this is only a regression fixture.
});
