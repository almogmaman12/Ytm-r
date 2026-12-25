'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres');
const {router}=require('./cloud-router');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {createPgBridgeCapture}=require('./cloud-pg-bridge-capture');
const {createWitnessMigration}=require('./cloud-witness-migration');
const {createWitnessRetirement}=require('./cloud-witness-retirement');
const {ledger}=require('./cloud-ledger');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'fixture-only'};
async function fixture(t){
  const db={},pgs={},offline=new Set(),opens=new Set(),fault={Neon:'',Supabase:'',final:''},updates={Neon:0,Supabase:0};
  for(const name of ['Neon','Supabase']){
    const pg=pgs[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    const ep=db[name]=endpoint(name,{async connect(){
      if(offline.has(name))throw Error('Fake provider offline');
      assert(!opens.has(name));opens.add(name);let retiring=false;
      return {release(){opens.delete(name);},async query(sql,p){
        const text=typeof sql==='string'?sql:sql.text;
        if(text.startsWith('BEGIN;'))return pg.exec(text);
        if(text.startsWith('UPDATE ytmr_writer_guard SET epoch=$1::bigint,phase=$2')){
          updates[name]++;if(fault[name]==='before'){fault[name]='';throw Error('Fake precommit failure');}
          retiring=true;
        }
        const result=typeof sql==='string'?await pg.query(sql,p):await pg.query(sql.text,sql.values);
        if(text==='COMMIT'&&retiring&&fault[name]==='after'){fault[name]='';throw Error('Fake lost commit ACK');}
        return result;
      }};
    }},()=>{});await ep.init();
    await ep.transaction(async q=>{for(const op of postgresRecoveryMigration())await q(op.sql);});
  }
  const legacy=await db.Neon.transaction(async q=>{
    await q("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{}')");
    const proof=await db.Supabase.transaction(target=>copy(q,target,7,'1000',false));
    await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=7,revision=$1,digest=$2 WHERE id=1",[proof.cursor,proof.digest]);
    return {source:'Neon',ready:true,epoch:7,cursor:proof.cursor,digest:proof.digest,tables:18,verifiedAt:123,history:[]};
  });
  const wdb=new DatabaseSync(':memory:');t.after(()=>wdb.close());
  wdb.exec('CREATE TABLE ytmr_writer_v1 (id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  wdb.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(legacy));
  const old=ledger(env,()=>{},undefined,async(_url,request)=>{
    const {sql,params}=JSON.parse(request.body);
    const rows=wdb.prepare(sql).all(...params);
    return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows,meta:{served_by_primary:true}}]})};
  });
  let flightCount=0,down=false;
  const loadRaw=async()=>{if(down)throw Error('Fake witness unavailable');return wdb.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get()?.body;};
  const witness={loadRaw,async casRaw(a,b){
    flightCount++;assert.deepEqual([...opens],['Neon','Supabase']);
    if(JSON.parse(b).mode==='retired_read_only'&&fault.final==='before'){fault.final='';throw Error('Fake CAS precommit');}
    const result=wdb.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=? RETURNING id').all(b,a);
    if(JSON.parse(b).mode==='retired_read_only'&&fault.final==='after'){fault.final='';throw Error('Fake CAS lost ACK');}
    return result.length===1;
  }};
  const oldRunning=router({witness:old,db,stores:{},log:()=>{}});await oldRunning.init();
  const migrate=createWitnessMigration({witness,withSealedPair:createPgBridgeCapture({db,loadLegacy:()=>old.load()}).withSealedPair});
  const {source,epoch,cursor,legacyDigest,portableDigest}=await migrate.preview();
  assert.equal((await migrate.migrate({confirmation:true,source,epoch,cursor,legacyDigest,portableDigest})).status,'migrated_read_only');
  const migrationRaw=await loadRaw();
  const fresh=()=>createWitnessRetirement({witness,db});
  const bridge=fresh(),p=await bridge.inspect(),confirmation={confirmation:true,source:p.source,epoch:p.epoch,migrationId:p.migrationId,portableDigest:p.portableDigest,cursor:p.cursor};
  return {db,pgs,offline,fault,updates,witness,wdb,legacy,migrationRaw,bridge,fresh,confirmation,old,oldRunning,
    count:()=>flightCount,down:value=>{down=value;},
    restore:raw=>wdb.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(raw),
    rows:name=>db[name].transaction(q=>q('SELECT id FROM ytmr_devices_v1 ORDER BY id')),
    phase:name=>db[name].transaction(async q=>(await q('SELECT phase,epoch::text AS epoch FROM ytmr_writer_guard WHERE id=1'))[0])};
}
test('lost PG retirement ACK and final witness ACK are read back exactly; both floors survive cold verification and stale v1 witness',async t=>{
  const f=await fixture(t);
  assert.equal((await f.bridge.advance({...f.confirmation,confirmation:false})).status,'blocked');
  assert.equal((await f.bridge.advance({...f.confirmation,epoch:'9'})).reason,'stale_confirmation');
  assert.deepEqual(f.updates,{Neon:0,Supabase:0});
  f.fault.Neon='after';f.fault.final='after';
  const result=await f.bridge.advance(f.confirmation);
  assert.equal(result.status,'retired_read_only');assert.equal(result.eligible,false);
  assert.deepEqual(result.floors,{Neon:'retired',Supabase:'retired'});
  assert.deepEqual(f.updates,{Neon:1,Supabase:1});assert.equal(f.count(),2,'one migration and one receipt CAS');
  assert.equal((await f.fresh().inspect()).status,'retired_read_only');
  assert.equal((await f.fresh().advance(f.confirmation)).status,'retired_read_only');
  assert.equal(f.count(),2);
  f.offline.add('Supabase');await assert.rejects(f.fresh().inspect(),/Fake provider offline/);
  f.offline.clear();
  const finalRaw=await f.witness.loadRaw();
  f.restore(JSON.stringify(f.legacy));await assert.rejects(f.bridge.inspect(),/Read-only migration authority required/);
  f.offline.add('Neon');
  // Previously booted legacy instance, not just cold startup, cannot elect
  // its retired target when source is unreachable and witness is old.
  await assert.rejects(f.oldRunning.query("INSERT INTO ytmr_devices_v1 VALUES ('stale','{}')"));
  f.offline.clear();
  assert.deepEqual(await f.rows('Neon'),[{id:'fictional'}]);
  assert.deepEqual(await f.rows('Supabase'),[{id:'fictional'}]);
  f.restore(finalRaw);
  assert.equal((await f.fresh().inspect()).status,'retired_read_only');
  assert.deepEqual(Object.keys(f.bridge).sort(),['advance','eligible','inspect']);
});
test('partial retirement remains non-electable; stale v1 rollback can still accept newer legacy data on unretired peer, so restoration is blocked',async t=>{
  const f=await fixture(t);f.fault.Supabase='before';
  const incomplete=await f.bridge.advance(f.confirmation);
  assert.equal(incomplete.status,'unconfirmed');assert.equal(incomplete.eligible,false);
  const pending=await f.fresh().inspect();
  assert.equal(pending.status,'partial_retirement_read_only');
  assert.deepEqual(pending.floors,{Neon:'retired',Supabase:'prior'});
  assert.equal(f.count(),1);
  // Test an external witness rollback only in disposable fixtures.
  f.restore(JSON.stringify(f.legacy));f.offline.add('Neon');
  // This is the known limitation of unpatched v1. No v2 writer exists.
  await f.oldRunning.query("INSERT INTO ytmr_devices_v1 VALUES ('newer-legacy','{}')");
  f.offline.clear();
  assert.deepEqual(await f.rows('Supabase'),[{id:'fictional'},{id:'newer-legacy'}]);
  const changed=JSON.parse(await f.witness.loadRaw());
  assert.equal(changed.source,'Supabase');assert.equal(changed.ready,false);
  assert.equal((await f.fresh().advance(f.confirmation)).status,'blocked');
  // Even restoring the old v2 marker (external test action) cannot make
  // the stale portable seal eligible or overwrite the newer legacy data.
  f.restore(f.migrationRaw);
  await assert.rejects(f.fresh().inspect(),/Native seal changed|Retirement guard changed/);
  assert.equal((await f.fresh().advance(f.confirmation)).status,'blocked');
  assert.deepEqual(await f.rows('Supabase'),[{id:'fictional'},{id:'newer-legacy'}]);
  assert.equal(f.count(),1);
});
test('partial crash resumes only exact v2, both floor proof required; lost final precommit ACK may be resumed explicitly',async t=>{
  const f=await fixture(t);f.fault.Supabase='before';
  assert.equal((await f.bridge.advance(f.confirmation)).status,'unconfirmed');
  f.down(true);
  assert.equal((await f.fresh().advance(f.confirmation)).status,'blocked');
  await assert.rejects(f.fresh().inspect(),/Fake witness unavailable/);f.down(false);
  f.offline.add('Supabase');
  assert.equal((await f.fresh().advance(f.confirmation)).status,'blocked');f.offline.clear();
  assert.deepEqual(f.updates,{Neon:1,Supabase:1});
  f.fault.final='before';
  const retry=f.fresh();
  assert.equal((await retry.advance(f.confirmation)).status,'unconfirmed');
  assert.equal((await retry.inspect()).status,'retirement_pending_confirmation');
  assert.deepEqual(f.updates,{Neon:1,Supabase:2});
  assert.equal(f.count(),2);
  assert.equal((await f.fresh().advance(f.confirmation)).status,'retired_read_only');
  assert.equal(f.count(),3);
  assert.deepEqual(f.updates,{Neon:1,Supabase:2});
});
test('changed guard executable, owner/search path or guard relation definition blocks retirement before any write',async t=>{
  const f=await fixture(t);
  async function blocked(pattern){
    await assert.rejects(f.fresh().inspect(),pattern);
    assert.equal((await f.fresh().advance(f.confirmation)).status,'blocked');
    assert.deepEqual(f.updates,{Neon:0,Supabase:0});
    assert.equal(f.count(),1);
    assert.equal(await f.witness.loadRaw(),f.migrationRaw);
  }
  // Exact trigger signature/linkage alone would permit this empty function.
  // No application write is attempted; the changed body is detected via
  // the catalog before any retirement mutation.
  await f.db.Neon.transaction(q=>q("CREATE OR REPLACE FUNCTION ytmr_guard_write() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_catalog AS $$ BEGIN RETURN NULL; END $$"));
  await blocked(/Legacy guard function mismatch/);
  await f.db.Neon.init();
  await f.db.Supabase.transaction(q=>q("ALTER FUNCTION ytmr_guard_write() SET search_path TO public,pg_catalog"));
  await blocked(/Legacy guard function mismatch/);
  await f.db.Supabase.init();
  await f.db.Neon.transaction(async q=>{
    await q("CREATE ROLE fixture_owner");
    await q("ALTER FUNCTION ytmr_guard_write() OWNER TO fixture_owner");
  });
  await blocked(/Legacy guard function mismatch/);
  await f.db.Neon.transaction(q=>q("ALTER FUNCTION ytmr_guard_write() OWNER TO postgres"));
  assert.equal((await f.fresh().inspect()).status,'migration_read_only');
  await f.db.Neon.transaction(q=>q("ALTER TABLE ytmr_writer_guard ENABLE ROW LEVEL SECURITY"));
  await blocked(/Legacy guard relation mismatch/);
  await f.db.Neon.transaction(q=>q("ALTER TABLE ytmr_writer_guard DISABLE ROW LEVEL SECURITY"));
  await f.db.Supabase.transaction(q=>q("CREATE INDEX fixture_guard_extra ON ytmr_writer_guard(epoch)"));
  await blocked(/Legacy guard index mismatch/);
  await f.db.Supabase.transaction(q=>q("DROP INDEX fixture_guard_extra"));
  await f.db.Neon.transaction(q=>q("INSERT INTO ytmr_writer_guard VALUES(2,7,'standby',1000,'')"));
  await blocked(/Legacy guard singleton mismatch/);
  await f.db.Neon.transaction(q=>q("DELETE FROM ytmr_writer_guard WHERE id=2"));
  await f.db.Supabase.transaction(q=>q("ALTER TABLE ytmr_writer_guard ADD COLUMN fixture_unexpected text"));
  await blocked(/Legacy guard columns mismatch/);
  assert.deepEqual(await f.rows('Neon'),[{id:'fictional'}]);
  assert.deepEqual(await f.rows('Supabase'),[{id:'fictional'}]);
});
test('exact v2 retirement derives v3 fixture on the same row only after both verified floors',async t=>{
  const f=await fixture(t),{createCoordinator,isolatedTransportContract:transport}=await import('./cloud-witness-coordinator.mjs');
  const namespace='d'.repeat(64);
  const w={...f.witness,namespace,transport};
  assert.throws(()=>createWitnessRetirement({witness:f.witness,db:f.db,fixtureNamespace:namespace}),/fixture required/);
  const derive=()=>createWitnessRetirement({witness:w,db:f.db,fixtureNamespace:namespace});
  await assert.rejects(derive().deriveV3Fixture(),/Final retirement receipt required/);
  f.fault.Supabase='before';assert.equal((await f.bridge.advance(f.confirmation)).status,'unconfirmed');
  await assert.rejects(derive().deriveV3Fixture(),/Final retirement receipt required/);
  assert.equal((await f.fresh().advance(f.confirmation)).status,'retired_read_only');
  f.offline.add('Neon');await assert.rejects(derive().deriveV3Fixture(),/offline/);f.offline.clear();
  const proof=await derive().deriveV3Fixture(),{createHash}=require('node:crypto'),sha=v=>createHash('sha256').update(v).digest('hex'),v3=JSON.parse(proof.after);
  assert.equal(proof.productionEligible,false);assert.equal(v3.legacy.witnessDigest,sha(JSON.stringify(f.legacy)));
  assert.equal(v3.legacy.migrationWitnessDigest,sha(f.migrationRaw));assert.equal(v3.legacy.retiredWitnessDigest,sha(proof.before));
  assert.equal(v3.retirement.retiredWitnessDigest,v3.legacy.retiredWitnessDigest);
  assert.equal(await f.witness.loadRaw(),proof.before,'derivation is read-only');
  // Exact same disposable row, with no alternate authority namespace. This
  // fixture transition is not an exported production writer or migration.
  assert.equal(f.wdb.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=?').run(proof.after,proof.before).changes,1);
  f.offline.add('Neon');f.offline.add('Supabase');
  const c=createCoordinator({namespace,witness:{namespace,transport,read:f.witness.loadRaw,cas:async()=>{throw Error('no fixture activation');}},adapters:{},verifyRetirement:async()=>{throw Error('not re-run after exact receipt');}});
  assert.equal((await c.startup()).status,'retired_read_only');
  assert.equal((await c.begin('Turso')).status,'protected');
});
