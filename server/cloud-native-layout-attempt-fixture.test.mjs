// Actual isolated PostgreSQL/WASM transactions. Only the fixture supplies
// deterministic database clock and test-local owner/acceptance proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import postgres from './cloud-postgres.js';
import recovery from './cloud-portable-recovery.js';
import checkpoint from './cloud-checkpoints.js';
import layouts from './phone-layout.js';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {createNativeLayoutAttemptFixture,nativeLayoutAttemptFixtureMigration} from './cloud-native-layout-attempt-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),other='e'.repeat(64);
const opId='12345678-1234-4234-8234-123456789abc',reservation='22345678-1234-4234-8234-123456789abc';
const a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const time=1800000000000,wide='9007199254740993',layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const input=layouts.cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
const prior=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:wide,lease_until:null});
const otherRow=canonicalRow(layoutTable,{room:other,layout:'{}',updated:'10',lease_until:null});
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const clockSql="CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE SQL VOLATILE AS $$ SELECT pg_catalog.to_timestamp(pg_catalog.current_setting('ytmr.fixture_clock_ms')::bigint/1000.0) $$";
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
for(const type of ['layout-update','layout-create'])test('isolated native layout attempt: '+type+' exact clock, stale token, rollback, lost ACK and reopen',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-layout-attempt-'));
 let pg=new PGlite(dir);t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const endpoint=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text;
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const src=fn=>endpoint.transaction(fn),inventory=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await endpoint.init();await src(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const row of type==='layout-update'?[prior,otherRow]:[otherRow]){const op=statements('postgres',layoutTable).upsert(row);await q(op.sql,op.params);}
  await postgres.install(q,await postgres.schemaOf(q));
  await q(nativeLayoutAttemptFixtureMigration);await q(clockSql);
 });
 const base=await src(inventory),guard=await src(q=>postgres.guard(q)),previous=sha('synthetic root');
 const config={namespace,generation,scope,owner,epoch:'1',head:{sequence:'0',decisionDigest:previous,proof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion}},fixtureTime:time,key:Buffer.alloc(32,8)};
 const intent={operationId:opId,scope,owner,expectedVersion:type==='layout-update'?wide:null,layout:input};
 const operation={...intent,digest:sha((type==='layout-update'?'ytmr-cloud-outbox-intent-v1':'isolated-layout-create-intent-v1')+'\0'+JSON.stringify(intent)),expiresAt:time+60000};
 const decision=createIsolatedTypedEffectRegistry(config).derive(type,base,operation);
 const binding={type,operationId:opId,decisionDigest:decision.decisionDigest,reservationId:reservation,epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,
 receiptDigest:sha(JSON.stringify(decision.effect.receipt)),previousDecisionDigest:previous,bindingDigest:decision.bindingDigest,fixtureTime:time};
 let accepted=true,allowed=true,denyCommit=false,commits=0,denyRead=false,reads=0;
 const verifyAccepted=async request=>({binding:request,verified:accepted&&eq(request,binding)});
 const verifyAdmission=async request=>({...request,allowed:allowed&&eq(request.binding,binding)&&!(denyCommit&&request.phase==='commit'&&++commits>=2)&&!(denyRead&&request.phase==='read'&&++reads>=2)});
 const options={mode:'fixture',transaction:src,decision,reservationId:reservation,baseDigest:base.digest,verifyAccepted,verifyAdmission};
 const reopen=()=>createNativeLayoutAttemptFixture(options);
 const confirmBase=async()=>{
  assert.equal((await src(inventory)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
 };
 assert.throws(()=>createNativeLayoutAttemptFixture({...options,mode:'hosted'}),/unqualified/);
 assert.throws(()=>createNativeLayoutAttemptFixture({...options,decision:{...decision,decisionDigest:'0'.repeat(64)}}),/decision digest/);
 const first=reopen();assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 // A SQL statement can succeed without inserting its intended attempt
 // row. The exact RETURNING proof prevents a false token claim.
 await src(async q=>{
  await q("CREATE FUNCTION fixture_skip_layout_attempt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q("CREATE TRIGGER fixture_skip_layout_attempt BEFORE INSERT ON fixture_layout_native_attempt FOR EACH ROW EXECUTE FUNCTION fixture_skip_layout_attempt()");
 });
 await assert.rejects(first.claim(null,a),/attempt outcome unconfirmed/);
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await src(async q=>{await q('DROP TRIGGER fixture_skip_layout_attempt ON fixture_layout_native_attempt');await q('DROP FUNCTION fixture_skip_layout_attempt()');});
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');await confirmBase();
 // Even a contradictory synthetic proof from a second wrapper cannot
 // rebind the same native operation to another reservation.
 const wrong=createNativeLayoutAttemptFixture({...options,reservationId:'62345678-1234-4234-8234-123456789abc',
   verifyAccepted:async request=>({binding:request,verified:true}),verifyAdmission:async request=>({...request,allowed:true})});
 await assert.rejects(wrong.claim(null,c),/reservation conflict/);
 // A claimed token and its exact predecessor persist through a real local
 // database close/reopen; lost response does not authorize another write.
 await pg.close();pg=new PGlite(dir);
 const fresh=reopen();assert.equal(noAck(await fresh.read()).attemptId,a);
 assert.equal(noAck(await fresh.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.claim(a,c)).status,'stale');
 assert.equal(noAck(await first.materialize(a)).status,'stale');await confirmBase();
 accepted=false;await assert.rejects(fresh.read(),/acceptance unavailable/);accepted=true;
 denyRead=true;reads=0;await assert.rejects(fresh.read(),/fixture admission unavailable/);denyRead=false;
 allowed=false;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);allowed=true;await confirmBase();
 // A real clock is not a valid synthetic pinned clock. Reject before
 // materialization rather than creating a different version or lease.
 await src(q=>q('DROP FUNCTION public.clock_timestamp()'));
 await assert.rejects(fresh.materialize(b),/fixture clock unavailable/);await confirmBase();
 await src(q=>q(clockSql));
 // Withdrawal after the native mutation and attempt-state update rolls
 // back both. A transport may have no ACK, but the old base stays exact.
 denyCommit=true;commits=0;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);denyCommit=false;
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 const later=reopen();assert.equal(noAck(await later.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.materialize(b)).status,'stale');await confirmBase();
 // Ignore the returned materialization result (lost transport ACK), reopen
 // and recover only from the immutable receipt/current exact native proof.
 await later.materialize(c);await pg.close();pg=new PGlite(dir);
 const recovered=reopen(),read=noAck(await recovered.read());assert.equal(read.status,'committed_fixture');assert.equal(read.attemptId,c);
 const final=await src(inventory),after=await src(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,decision.effect.after);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:other})).value,otherRow);
 assert.deepEqual(final.rows.get(receiptTable).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
 assert.equal(final.rows.get(receiptTable).size,1);
 for(const token of [a,b,c]){
  const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);
 }
 assert.deepEqual(await src(q=>postgres.guard(q)),after);assert.equal((await src(inventory)).digest,final.digest);
 const records=await src(q=>q('SELECT attempts,committed FROM fixture_layout_native_attempt WHERE op=$1',[opId]));
 assert.deepEqual(records,[{attempts:JSON.stringify([a,b,c]),committed:true}]);
});
