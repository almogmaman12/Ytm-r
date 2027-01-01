import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
const ns='a'.repeat(64),migration='b'.repeat(64),transfer='c'.repeat(64);
const prior='9007199254740993',epoch='9007199254740994',scope='scope';
async function setup(t){
  let witness=null,unavailable=false,lost=null,failAfter=Infinity;
  const fixture=await pgV3Fixture({namespace:ns,priorEpoch:prior,revision:'10',seed:{ytmr_ops_prefs_v1:[{scope,data:'{"n":9007199254740993}'}]},
    readAuthority:async()=>{if(unavailable||--failAfter===0)throw Error('Witness offline');return structuredClone(witness);},loseAck:kind=>{if(lost!==kind)return false;lost=null;return true;}});
  t.after(()=>fixture.close());
  const initial=await fixture.inspect(),cp={revision:initial.revision,digest:initial.digest,schema:1,tables:18};
  const claim={namespace:ns,migrationId:migration,epoch,transferId:transfer,target:'Supabase',priorEpoch:prior,checkpoint:cp};
  witness={version:3,namespace:ns,phase:'pending',epoch,owner:'Supabase',legacy:{migrationId:migration},transfer:{id:transfer,priorEpoch:prior,checkpoint:cp}};
  return {fixture,claim,cp,phase:p=>witness.phase=p,offline:v=>unavailable=v,lose:k=>lost=k,failAfter:n=>failAfter=n,change:w=>Object.assign(witness,w),witness:()=>structuredClone(witness)};
}
test('real embedded PostgreSQL verifies 18-table canonical checkpoint, activates exact receipt, guarded named read/write, atomic seal',async t=>{
  const f=await setup(t);assert(await f.fixture.verifySeal(prior,f.cp));assert.equal(f.fixture.productionEligible,false);
  await assert.rejects(f.fixture.invoke(f.claim,'loadPreferences'),/authority/);
  await f.fixture.activate(f.claim);
  const active=await f.fixture.inspect();assert.equal(active.phase,'active');assert.equal(active.epoch,epoch);assert.equal(active.receipt.transferId,transfer);
  await assert.rejects(f.fixture.invoke(f.claim,'loadPreferences'),/authority/);
  f.phase('active');
  const rows=await f.fixture.invoke(f.claim,'loadPreferences');assert.deepEqual(rows,[{scope,data:'{"n": 9007199254740993}'}]);
  assert.equal((await f.fixture.inspect()).revision,'10');
  // Plain SELECT and the registry's nested read-only CTEs must not dirty the
  // checkpoint; a genuinely mixed DELETE+SELECT calendar load must.
  assert.deepEqual(await f.fixture.invoke(f.claim,'listDevices'),[]);
  assert.equal(await f.fixture.invoke(f.claim,'lookupDevice',['a'.repeat(16)]),null);
  assert.equal(await f.fixture.invoke(f.claim,'readShareSnapshot',['a'.repeat(64),'b'.repeat(32)]),null);
  const stats=await f.fixture.invoke(f.claim,'listeningStats',['a'.repeat(64),'2027-01-01','2027-01-02']);
  assert.equal(stats.ms,'0');
  assert.equal((await f.fixture.inspect()).revision,'10');
  await f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"next":true}'}]);
  assert.equal((await f.fixture.inspect()).revision,'11');
  assert.deepEqual(await f.fixture.invoke(f.claim,'loadPreferences'),[{scope,data:'{"next": true}'}]);
  await f.fixture.invoke(f.claim,'loadCalendar',['0']);
  assert.equal((await f.fixture.inspect()).revision,'12');
  await f.fixture.freeze(f.claim);
  const sealed=await f.fixture.inspect();assert.equal(sealed.phase,'frozen');assert.notEqual(sealed.digest,f.cp.digest);
  assert(await f.fixture.verifySeal(epoch,{revision:'12',digest:sealed.digest,schema:1,tables:18}));
  await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{}'}]),/guard/);
});
test('no source-only bypass, stale/foreign activation, lost ACK and exact readback without replay',async t=>{
  const f=await setup(t);
  f.offline(true);await assert.rejects(f.fixture.activate(f.claim),/Witness offline/);assert.equal((await f.fixture.inspect()).phase,'standby');
  f.offline(false);await assert.rejects(f.fixture.activate({...f.claim,transferId:'d'.repeat(64)}),/authority/);
  f.lose('activate');await assert.rejects(f.fixture.activate(f.claim),/lost activation/);
  assert.equal((await f.fixture.inspect()).epoch,epoch);
  assert(await f.fixture.activate(f.claim)); // pending exact receipt, no second mutation
  f.phase('active');f.offline(true);await assert.rejects(f.fixture.invoke(f.claim,'loadPreferences'),/Witness offline/);
  f.offline(false);f.lose('invoke');await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"once":true}'}]),/no replay/);
  assert.equal((await f.fixture.inspect()).revision,'11');
  assert.deepEqual(await f.fixture.invoke(f.claim,'loadPreferences'),[{scope,data:'{"once": true}'}]);
  f.lose('freeze');await assert.rejects(f.fixture.freeze(f.claim),/lost freeze/);assert.equal((await f.fixture.inspect()).phase,'frozen');
  assert(await f.fixture.freeze(f.claim));
  f.phase('pending');await assert.rejects(f.fixture.activate(f.claim),/Candidate seal mismatch/);
});
test('corrupt sealed digest, unknown raw operation, and invalid named write fail closed',async t=>{
  const f=await setup(t);
  await f.fixture.corruptDigestForTest();assert.equal(await f.fixture.verifySeal(prior,f.cp),false);
  await assert.rejects(f.fixture.activate(f.claim),/Candidate seal mismatch/);
  await assert.rejects(f.fixture.invoke(f.claim,'SELECT * FROM something'),/Unknown named operation/);
});
test('named failed validation leaves mutation and revision unchanged; freeze serializes against writes',async t=>{
  const f=await setup(t);await f.fixture.activate(f.claim);f.phase('active');
  await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'not JSON'}]));
  assert.equal((await f.fixture.inspect()).revision,'10');
  // First authority read succeeds, mutation executes, confirmation fails:
  // the same actual PostgreSQL transaction rolls back the mutation/revision.
  f.failAfter(2);await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"rollback":true}'}]),/Witness offline/);
  f.failAfter(Infinity);
  assert.equal((await f.fixture.inspect()).revision,'10');
  assert.deepEqual(await f.fixture.invoke(f.claim,'loadPreferences'),[{scope,data:'{"n": 9007199254740993}'}]);
  const freeze=f.fixture.freeze(f.claim),late=f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{}'}]);
  await freeze;await assert.rejects(late,/guard/);
  const sealed=await f.fixture.inspect();assert.equal(sealed.revision,'10');assert.equal(sealed.digest,f.cp.digest);
});

test('real PostgreSQL adapter interoperates with coordinator and single isolated SQLite CAS witness across coordinator restart',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {createCoordinator,isolatedTransportContract:transport}=await import('./cloud-witness-coordinator.mjs');
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE fixture_authority(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
  let down=false,lost=null,legacyReads=0;
  const witness={namespace:ns,transport,async read(){if(down)throw Error('offline');return db.prepare('SELECT body FROM fixture_authority WHERE id=1').get()?.body;},
    async cas(a,b){if(down)throw Error('offline');return db.prepare('UPDATE fixture_authority SET body=? WHERE id=1 AND body=?').run(b,a).changes===1;}};
  const fixture=await pgV3Fixture({namespace:ns,priorEpoch:prior,revision:'10',readAuthority:async()=>JSON.parse(await witness.read()),loseAck:k=>{if(lost!==k)return false;lost=null;return true;}});
  t.after(()=>fixture.close());
  const g=await fixture.inspect(),cp={revision:g.revision,digest:g.digest,schema:1,tables:18};
  const legacyEpoch=String(BigInt(prior)-1n),legacy={migrationId:migration,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Neon',epoch:legacyEpoch,checkpoint:cp};
  db.prepare('INSERT INTO fixture_authority VALUES (1,?)').run(JSON.stringify({version:3,namespace:ns,index:'1',phase:'migration_read_only',epoch:prior,owner:null,legacy,retirement:null,checkpoint:cp,transfer:null}));
  let legacyOffline=false;
  const verifyRetirement=async()=>{
    legacyReads++;if(legacyOffline)throw Error('old guards offline');
    const floor={epoch:prior,phase:'retired_v2:'+migration,checkpointDigest:cp.digest,proofDigest:'4'.repeat(64)};
    return {namespace:ns,migrationId:migration,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Neon',legacyEpoch,retiredEpoch:prior,checkpoint:cp,floors:{Neon:floor,Supabase:floor}};
  };
  const make=()=>createCoordinator({namespace:ns,witness,adapters:{Supabase:fixture},verifyRetirement,id:()=>transfer});
  const c=make();assert.equal((await c.startup()).status,'protected');assert.equal((await c.retire()).status,'retired_read_only');
  legacyOffline=true;
  assert.equal((await make().begin('Supabase')).status,'pending');lost='activate';assert.equal((await make().resume()).status,'active');
  assert.equal((await make().startup()).status,'active_fixture_verified');assert.equal(legacyReads,1);
  let state=JSON.parse(await witness.read());
  const claim={namespace:ns,migrationId:migration,epoch:state.epoch,transferId:state.transfer.id,target:state.owner,priorEpoch:state.transfer.priorEpoch,checkpoint:state.transfer.checkpoint};
  down=true;assert.equal((await make().startup()).status,'protected');await assert.rejects(fixture.invoke(claim,'loadPreferences'),/offline/);
  down=false;await fixture.invoke(claim,'savePreferences',[{scope,data:'{}'}]);lost='freeze';
  assert.equal((await make().seal()).status,'sealed');assert.equal((await make().startup()).status,'sealed_report_only');
  assert.equal(legacyReads,1);
});

test('every portable table populated with synthetic rows yields the same canonical seal in PostgreSQL and actual SQLite',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {default:portable}=await import('./cloud-portable.js');
  const {default:fences}=await import('./cloud-sqlite-fence.js');
  const {default:election}=await import('./cloud-portable-election.js');
  const {schemas,migration,statements}=portable,seed={};
  const val={text:'fixture',int16:1,int32:1,int64:'9007199254740993',json:'{"nested":{"n":9007199254740993}}',uuid:'12345678-1234-1234-1234-123456789abc',date:'2027-01-01',timestamp:'2027-01-01T00:00:00.000000Z'};
  for(const [table,definition] of Object.entries(schemas))seed[table]=[Object.fromEntries(Object.entries(definition.columns).map(([k,v])=>[k,v.endsWith('?')?null:val[v]]))];
  const pg=await pgV3Fixture({namespace:ns,priorEpoch:prior,revision:'10',seed,readAuthority:async()=>{throw Error('not needed for sealed proof');}});t.after(()=>pg.close());
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const {sql} of migration(undefined,'turso'))db.exec(sql);
  for(const [table,rows] of Object.entries(seed))for(const row of rows){const op=statements('turso',table).upsert(row);db.prepare(op.sql).run(...op.params);}
  for(const {sql} of [...fences.fenceMigration(),...election.receiptMigration()])db.exec(sql);
  db.prepare('UPDATE '+fences.GUARD+" SET epoch=CAST(? AS INTEGER),revision=10,phase='standby'").run(prior);
  const replica=election.fixtureAdapter({provider:'turso',runAtomic:async batch=>{
    db.exec('BEGIN IMMEDIATE');try{const r=batch.map(op=>db.prepare(op.sql).all(...op.params));db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
  }});
  const pgGuard=await pg.inspect(),sqlite=(await replica.capture()).seal;
  assert.equal(pgGuard.digest,sqlite.digest);assert.equal(sqlite.tables,18);assert.equal(sqlite.revision,'10');
});

test('embedded PG warm confirmed revision floor survives lost ACK but not pinned from rollback',async t=>{
 const f=await setup(t);await f.fixture.activate(f.claim);f.phase('active');
 f.failAfter(2);await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"rolledBack":true}'}]),/Witness offline/);f.failAfter(Infinity);assert.equal((await f.fixture.inspect()).revision,'10');
 await f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"once":true}'}]);assert.equal((await f.fixture.inspect()).revision,'11');
 f.lose('invoke');await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"twice":true}'}]),/no replay/);
 // Internal committed transaction pin must survive lost application ACK even
 // without a following inspect. Deliberately modify disposable guard only.
 await f.fixture.rollbackRevisionForTest();await assert.rejects(f.fixture.inspect(),/revision rollback/);
 await assert.rejects(f.fixture.invoke(f.claim,'savePreferences',[{scope,data:'{"stale":true}'}]),/revision rollback/);
 await assert.rejects(f.fixture.freeze(f.claim),/revision rollback/);
});

test('retained active inventory detects same-revision synthetic data tampering missed by guard/schema',async t=>{const f=await setup(t);await f.fixture.activate(f.claim);f.phase('active');assert.equal(await f.fixture.verifyActiveDataFloor(f.claim,f.cp),true);assert.deepEqual(await f.fixture.captureActiveFloorFixture(f.claim,'fixture'),{status:'active_native_floor_observed_fixture',floor:f.cp,productionEligible:false,authorityGranted:false,applicationAck:false});assert.equal(await f.fixture.observeRetiredActiveFloorFixture(f.claim,f.cp,'fixture'),true);assert.equal(await f.fixture.observeRetiredActiveFloorFixture(f.claim,f.cp,'production'),false);await f.fixture.corruptPreferencesForTest();assert.equal((await f.fixture.inspect()).revision,'10');assert.equal(await f.fixture.verifyActiveSchema(f.claim),true);assert.equal(await f.fixture.verifyActiveDataFloor(f.claim,f.cp),false);assert.equal(await f.fixture.verifyActiveDataFloor(f.claim,{...f.cp,digest:'bad'}),false);assert.equal(await f.fixture.observeRetiredActiveFloorFixture(f.claim,f.cp,'fixture'),false);assert.equal(f.fixture.productionEligible,false);});

test('bounded exact pinned active preferences row read rejects tamper, stale pin and lost authority',async t=>{
 const f=await setup(t);await f.fixture.activate(f.claim);f.phase('active');
 const row=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:'{"n":9007199254740993}'}),pin={namespace:ns,provider:f.claim.target,migrationId:migration,transferId:transfer,epoch,checkpointDigest:f.cp.digest,revision:'10',scope,rowDigest:createHash('sha256').update(JSON.stringify(row)).digest('hex')};
 const verified=await f.fixture.readPinnedPreferencesFixture(f.claim,pin);assert.deepEqual(verified.row,row);assert.equal(verified.status,'verified_fixture_row');assert.equal(verified.applicationAck,false);assert.equal(verified.authorityGranted,false);assert.equal(verified.productionEligible,false);
 await assert.rejects(f.fixture.readPinnedPreferencesFixture(f.claim,{...pin,rowDigest:'0'.repeat(64)}),/Pinned row unconfirmed/);await assert.rejects(f.fixture.readPinnedPreferencesFixture(f.claim,{...pin,scope:'foreign'}),/Pinned row unconfirmed/);
 f.failAfter(2);await assert.rejects(f.fixture.readPinnedPreferencesFixture(f.claim,pin),/Witness offline/);f.failAfter(Infinity);
 assert.equal((await f.fixture.inspect()).revision,'10');await f.fixture.corruptPreferencesForTest();assert.equal((await f.fixture.inspect()).revision,'10');await assert.rejects(f.fixture.readPinnedPreferencesFixture(f.claim,pin),/Pinned row unconfirmed/);
 await f.fixture.invoke(f.claim,'savePreferences',[{scope,data:row.data}]);assert.equal((await f.fixture.inspect()).revision,'11');await assert.rejects(f.fixture.readPinnedPreferencesFixture(f.claim,pin),/Pinned row unconfirmed/);
});
