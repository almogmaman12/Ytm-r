import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createWitnessBootstrap,createBootstrapRetirementVerifier} from './cloud-witness-bootstrap.mjs';
import {wrapWitness,isolatedJournalTransportContract as transport} from './cloud-witness-journal.mjs';
import portable from './cloud-portable.js';
import retirement from './cloud-witness-retirement.js';
import migration from './cloud-witness-migration.js';
import capture from './cloud-pg-bridge-capture.js';
import postgres from './cloud-postgres.js';
import recovery from './cloud-portable-recovery.js';
import {PGlite} from '@electric-sql/pglite';
const namespace='a'.repeat(64),sha=x=>createHash('sha256').update(x).digest('hex'),raw=x=>JSON.stringify(x);
function sqlStore(t,domain,initial){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE row(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
  db.prepare('INSERT INTO row VALUES(1,?)').run(initial);
  const get=()=>db.prepare('SELECT body FROM row WHERE id=1').get()?.body;
  let calls=0,offline=false,fail=new Set(),lose=new Set(),hook=null;
  return {namespace,transport,failureDomain:domain,async read(){if(offline)throw Error('offline');return get();},
    async cas(a,b){if(offline)throw Error('offline');const n=++calls;if(fail.delete(n))throw Error('before commit');
      const changed=db.prepare('UPDATE row SET body=? WHERE id=1 AND body=?').run(b,a).changes===1;
      if(changed&&hook)hook(n);if(lose.delete(n))throw Error('lost ACK');return changed;},
    get raw(){return get();},get calls(){return calls;},fail(n=calls+1){fail.add(n);},lose(n=calls+1){lose.add(n);},after(fn){hook=fn;},
    set offline(x){offline=x;},restore(x){db.prepare('UPDATE row SET body=? WHERE id=1').run(x);},remove(){db.exec('DELETE FROM row');}};
}
function baseProof(){
  const legacy={source:'Neon',ready:true,epoch:7,cursor:'100',digest:'b'.repeat(64),tables:18,verifiedAt:123,history:[]};
  const cp={revision:'100',digest:'c'.repeat(64),schema:portable.schemaVersion,tables:18};
  const m={version:2,mode:'migration_read_only',source:'Neon',epoch:'8',ready:false,legacyBody:raw(legacy),portable:{epoch:'7',...cp},migrationId:'d'.repeat(64),createdAt:124};
  const before=raw({...m,mode:'retired_read_only'}),l={migrationId:m.migrationId,witnessDigest:sha(m.legacyBody),migrationWitnessDigest:sha(raw(m)),retiredWitnessDigest:sha(before),source:'Neon',epoch:'7',checkpoint:cp};
  const r={namespace,migrationId:l.migrationId,legacyWitnessDigest:l.witnessDigest,migrationWitnessDigest:l.migrationWitnessDigest,retiredWitnessDigest:l.retiredWitnessDigest,legacySource:'Neon',legacyEpoch:'7',retiredEpoch:'8',checkpoint:cp,
    floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'8',phase:'retired_v2:'+l.migrationId,checkpointDigest:cp.digest,proofDigest:sha(n)}]))};
  return {before,after:raw({version:3,namespace,index:'1',phase:'retired_read_only',epoch:'8',owner:null,legacy:l,retirement:r,checkpoint:cp,transfer:null}),productionEligible:false};
}
function fixture(t,proof=baseProof(),verifier,existingA){
  const marker=raw({version:0,namespace,phase:'bootstrap_ready',beforeDigest:sha(proof.before),afterDigest:sha(proof.after)});
  const A=existingA||sqlStore(t,'authority',proof.before),J=sqlStore(t,'journal',marker);
  let allow=true,observed=0;
  const make=(over={})=>createWitnessBootstrap({namespace,authorityStore:A,journalStore:J,marker,deriveV3Fixture:async()=>proof,
    verifyRetirement:async x=>{observed++;return allow&&x.namespace===namespace&&x.before===proof.before&&x.after===proof.after&&(!verifier||await verifier(x));},...over});
  const wrapped=()=>wrapWitness({namespace,authorityStore:A,journalStore:J,verifyPending:async()=>false});
  return {proof,marker,A,J,make,wrapped,get observed(){return observed;},set allow(x){allow=x;}};
}
test('normal exact same-row bootstrap, no normal read before commit, lost ACK resolved by exact readback',async t=>{
  const f=fixture(t);await assert.rejects(f.wrapped().read(),/Journal/);
  f.J.lose(1);f.A.lose();f.J.lose(2);
  assert.deepEqual(await f.make().start(),{status:'committed',productionEligible:false});
  assert.equal(f.A.raw,f.proof.after);assert.equal(f.A.calls,1);assert.equal(f.J.calls,2);
  assert.equal(await f.wrapped().read(),f.proof.after);assert.equal(f.observed,3);
  assert.equal((await f.make().recoverPending()).status,'committed');assert.equal(f.A.calls,1);
});
test('crash before authority CAS forces explicit exact recovery; altered or unavailable evidence blocks',async t=>{
  const f=fixture(t);f.A.fail();
  await assert.rejects(f.make().start(),/unconfirmed/);
  assert.equal(JSON.parse(f.J.raw).phase,'bootstrap_pending');assert.equal(f.A.raw,f.proof.before);
  await assert.rejects(f.wrapped().read(),/Journal/);await assert.rejects(f.make().start(),/Explicit/);
  f.allow=false;await assert.rejects(f.make().recoverPending(),/revalidation/);assert.equal(f.A.calls,1);
  f.allow=true;assert.equal((await f.make().recoverPending()).status,'committed');assert.equal(await f.wrapped().read(),f.proof.after);
});
test('crash after authority CAS before final journal receipt requires independent revalidation on restart',async t=>{
  const f=fixture(t);f.J.fail(2);await assert.rejects(f.make().start(),/unconfirmed/);
  assert.equal(f.A.raw,f.proof.after);assert.equal(JSON.parse(f.J.raw).phase,'bootstrap_pending');await assert.rejects(f.wrapped().read(),/Journal/);
  f.allow=false;await assert.rejects(f.make().recoverPending(),/revalidation/);assert.equal(f.A.calls,1);
  f.allow=true;assert.equal((await f.make().recoverPending()).status,'committed');assert.equal(f.A.calls,1);assert.equal(await f.wrapped().read(),f.proof.after);
});
test('unavailable/missing row, mismatched namespace, competing proposal and rollback fail closed',async t=>{
  const f=fixture(t),bad=raw({...JSON.parse(f.proof.after),epoch:'9'});
  await assert.rejects(f.make({deriveV3Fixture:async()=>({...f.proof,after:bad})}).start(),/digest mismatch/);
  assert.equal(f.A.calls,0);assert.equal(f.J.calls,0);
  await assert.rejects(f.make().recoverPending(),/No pending/);
  f.J.offline=true;await assert.rejects(f.make().start(),/offline/);f.J.offline=false;
  f.J.fail();await assert.rejects(f.make().start(),/unconfirmed/);assert.equal(f.A.calls,0);
  f.A.fail();await assert.rejects(f.make().start(),/unconfirmed/);const pending=f.J.raw,count=f.A.calls;
  f.A.restore(raw({...JSON.parse(f.proof.before),mode:'migration_read_only'}));
  await assert.rejects(f.make().recoverPending(),/mismatch/);assert.equal(f.A.calls,count);
  f.A.restore(f.proof.before);f.J.restore(f.marker);
  // Correlated rollback of BOTH durable rows to a previously consistent state
  // cannot be ruled out by protocol; same process high-water rejects it.
  f.J.restore(pending);const w=f.make();f.allow=false;await assert.rejects(w.recoverPending(),/revalidation/);
  f.J.restore(f.marker);await assert.rejects(w.start(),/rollback/);
  f.J.restore(pending);f.allow=true;await f.make().recoverPending();
  f.A.restore(f.proof.before);await assert.rejects(f.make().recoverPending(),/mismatch/);
  f.A.restore(f.proof.after);f.J.remove();await assert.rejects(f.make().recoverPending(),/unavailable/);
  assert.throws(()=>f.make({namespace:'f'.repeat(64)}),/Independent/);
  assert.throws(()=>f.make({journalStore:{...f.J,failureDomain:f.A.failureDomain}}),/Independent/);
});
test('concurrent exact staging cannot install an alternative claim or writer',async t=>{
  const f=fixture(t);
  const outcomes=await Promise.allSettled([f.make().start(),f.make().start()]);
  assert(outcomes.some(x=>x.status==='fulfilled'));assert.equal(f.A.raw,f.proof.after);
  assert.equal(await f.wrapped().read(),f.proof.after);
  assert.equal(JSON.parse(f.A.raw).owner,null);
});
test('real independent PostgreSQL floor and canonical proof via PGlite are re-derived from exact captured v2 receipt',async t=>{
  const db={},pgs={};
  for(const name of ['Neon','Supabase']){
    const pg=pgs[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=postgres.endpoint(name,{async connect(){return{release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
    await db[name].init();await db[name].transaction(async q=>{for(const op of recovery.postgresRecoveryMigration())await q(op.sql);});
  }
  const legacy=await db.Neon.transaction(async q=>{
    await q("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{}')");
    const p=await db.Supabase.transaction(target=>postgres.copy(q,target,7,'1000',false));
    await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=7,revision=$1,digest=$2 WHERE id=1",[p.cursor,p.digest]);
    return {source:'Neon',ready:true,epoch:7,cursor:p.cursor,digest:p.digest,tables:18,verifiedAt:123,history:[]};
  });
  const A=sqlStore(t,'retire-v2',raw(legacy)),witness={namespace,transport,loadRaw:A.read,casRaw:A.cas};
  const migrate=migration.createWitnessMigration({witness,withSealedPair:capture.createPgBridgeCapture({db,loadLegacy:async()=>JSON.parse(A.raw)}).withSealedPair});
  const {source,epoch,cursor,legacyDigest,portableDigest}=await migrate.preview();await migrate.migrate({confirmation:true,source,epoch,cursor,legacyDigest,portableDigest});
  const retire=retirement.createWitnessRetirement({witness,db,fixtureNamespace:namespace}),p=await retire.inspect();
  assert.equal((await retire.advance({confirmation:true,source:p.source,epoch:p.epoch,migrationId:p.migrationId,portableDigest:p.portableDigest,cursor:p.cursor})).status,'retired_read_only');
  const proof=await retire.deriveV3Fixture(),verify=createBootstrapRetirementVerifier({namespace,db});
  const priorCalls=A.calls;const f=fixture(t,proof,verify,A);f.J.fail(2);await assert.rejects(f.make().start(),/unconfirmed/);
  await db.Supabase.transaction(q=>q("UPDATE ytmr_writer_guard SET digest=$1 WHERE id=1",['0'.repeat(64)]));
  await assert.rejects(f.make().recoverPending(),/Native seal changed/);assert.equal(f.A.calls,priorCalls+1);
  await db.Supabase.transaction(q=>q("UPDATE ytmr_writer_guard SET digest=$1 WHERE id=1",[legacy.digest]));
  assert.equal((await f.make().recoverPending()).status,'committed');assert.equal(f.A.calls,priorCalls+1);
  assert.equal(await f.wrapped().read(),proof.after);
});
