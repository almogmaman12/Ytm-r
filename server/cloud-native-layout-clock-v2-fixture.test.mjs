// Real local PostgreSQL/WASM clock, never replaced or configured. The
// independent acceptance/admission callbacks are synthetic; no live grant.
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
import {createNativeLayoutAttemptFixture} from './cloud-native-layout-attempt-fixture.mjs';
import {createIsolatedLayoutClockV2Decision,createNativeLayoutClockV2Fixture,nativeLayoutClockV2FixtureMigration} from './cloud-native-layout-clock-v2-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),other='e'.repeat(64);
const opId='12345678-1234-4234-8234-123456789abc',reservation='22345678-1234-4234-8234-123456789abc';
const a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const wide='9007199254740993',layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const input=layouts.cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
const prior=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:wide,lease_until:null});
const otherRow=canonicalRow(layoutTable,{room:other,layout:'{}',updated:'10',lease_until:null});
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const waitPast=async(dbTime,leaseUntil)=>{const deadline=performance.now()+10000;while(await dbTime()<leaseUntil){if(performance.now()>=deadline)throw Error('Real database clock did not reach lease end');await new Promise(r=>setTimeout(r,25));}};
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
async function setup(t,type){
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-layout-clock-v2-'));
 let pg=new PGlite(dir);const mut=[];
 t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const endpoint=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text,params=typeof sql==='string'?p:sql.values;
  // The only actual wall-clock source is the unmodified PostgreSQL engine.
  assert.doesNotMatch(text,/CREATE (?:OR REPLACE )?FUNCTION .*clock_timestamp|ytmr\.fixture_clock_ms/i);
  if(text.startsWith('WITH clock')&&/\b(?:UPDATE|INSERT INTO) ytmr_phone_layout_v1\b/.test(text))mut.push({sql:text,params});
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const src=fn=>endpoint.transaction(fn),inventory=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await endpoint.init();await src(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const row of type==='layout-update'?[prior,otherRow]:[otherRow]){const op=statements('postgres',layoutTable).upsert(row);await q(op.sql,op.params);}
  await postgres.install(q,await postgres.schemaOf(q));
  await q(nativeLayoutClockV2FixtureMigration);
 });
 const base=await src(inventory),guard=await src(q=>postgres.guard(q)),previous=sha('synthetic root');
 const dbTime=()=>src(async q=>Number((await q('SELECT floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint::text AS ms'))[0].ms));
 const confirmBase=async()=>{
  assert.equal((await src(inventory)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
 };
 function candidate(acceptedAt,{operationId=opId,reserve=reservation}={}){
  const config={namespace,generation,scope,owner,epoch:'1',head:{sequence:'0',decisionDigest:previous,proof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion}},acceptedAt,key:Buffer.alloc(32,8)};
  const intent={operationId,scope,owner,expectedVersion:type==='layout-update'?wide:null,layout:input,acceptedAt,expiresAt:acceptedAt+60000};
  const operation={...intent,digest:sha('isolated-layout-accepted-clock-v2\0'+type+'\0'+JSON.stringify(intent))};
  const registry=createIsolatedLayoutClockV2Decision(config),decision=registry.derive(type,base,operation);
  const binding={contract:'native-layout-accepted-clock-fixture-v2',version:2,type,operationId,decisionDigest:decision.decisionDigest,reservationId:reserve,epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,
   receiptDigest:sha(JSON.stringify(decision.effect.receipt)),previousDecisionDigest:previous,bindingDigest:decision.bindingDigest,acceptedAt,expiresAt:intent.expiresAt,leaseUntil:acceptedAt+6000,updated:decision.effect.result.updated};
  const control={accepted:true,allowed:true,denyCommit:false};
  const verifyAccepted=async request=>({binding:request,verified:control.accepted&&eq(request,binding)});
  const verifyAdmission=async request=>({...request,allowed:control.allowed&&eq(request.binding,binding)&&!(control.denyCommit&&request.phase==='commit')});
  const options={mode:'fixture',transaction:src,decision,decisionConfig:config,base,operation,reservationId:reserve,baseDigest:base.digest,verifyAccepted,verifyAdmission};
  return {config,operation,decision,registry,binding,control,options,reopen:()=>createNativeLayoutClockV2Fixture(options)};
 }
 return {src,inventory,base,guard,dbTime,confirmBase,candidate,mut,restart:async()=>{await pg.close();pg=new PGlite(dir);}};
}
for(const type of ['layout-update','layout-create'])test('real clock layout v2 '+type+' exact accepted CAS, rollback and lost ACK',async t=>{
 const env=await setup(t,type),{src,inventory,base,guard,dbTime,confirmBase,candidate,mut}=env;
 // Time alone does not authorize an operation. The actual database rejects
 // intents from the future and those whose edit lease has elapsed.
 const now=await dbTime();
 for(const time of [now+30000,now-7000,now-61000]){
  const bad=candidate(time);
  await assert.rejects(bad.reopen().claim(null,a),/accepted clock window unavailable/);
  assert.equal(noAck(await bad.reopen().read()).status,'unclaimed_fixture');
  await confirmBase();
 }
 assert.equal(mut.length,0);
 // Validate v2/v1 separation before entering the short materialization window.
 const probe=candidate(await dbTime()),{config,operation,decision,registry}=probe;
 const oldIntent={operationId:opId,scope,owner,expectedVersion:operation.expectedVersion,layout:input};
 const oldOp={...oldIntent,digest:sha((type==='layout-update'?'ytmr-cloud-outbox-intent-v1':'isolated-layout-create-intent-v1')+'\0'+JSON.stringify(oldIntent)),expiresAt:config.acceptedAt+60000};
 const {acceptedAt,...oldConfig}=config;
 const v1=createIsolatedTypedEffectRegistry({...oldConfig,fixtureTime:acceptedAt}).derive(type,base,oldOp);
 assert.equal(v1.version,1);assert.equal(decision.version,2);
 assert.throws(()=>registry.verify(type,base,operation,JSON.stringify(v1)),/Decision mismatch/);
 assert.throws(()=>registry.derive(type,base,oldOp),/Invalid layout intent/);
 assert.throws(()=>createNativeLayoutClockV2Fixture({...probe.options,mode:'hosted'}),/unqualified/);
 assert.throws(()=>createNativeLayoutClockV2Fixture({...probe.options,decision:v1}),/Decision mismatch/);
 assert.throws(()=>createNativeLayoutAttemptFixture(probe.options),/unqualified/);
 assert.deepEqual(registry.open(type,base,operation,registry.seal(type,base,operation)),decision);
 assert.throws(()=>registry.open(type,base,operation,createIsolatedTypedEffectRegistry({...oldConfig,fixtureTime:acceptedAt}).seal(type,base,oldOp)));
 assert.throws(()=>registry.derive(type,base,{...operation,acceptedAt:acceptedAt+1}),/Invalid layout intent/);
 assert.throws(()=>createNativeLayoutClockV2Fixture({...probe.options,decision:{...decision,effect:{...decision.effect,after:{...decision.effect.after,updated:'0'}}}}),/Decision mismatch/);
 assert.throws(()=>registry.derive(type,base,{...operation,expectedVersion:'1'}));
 // Use a fresh accepted timestamp for this short real-time window, never
 // move or extend it on retry. A wide old version advances losslessly.
 const live=candidate(await dbTime()),first=live.reopen();
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await first.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.materialize(a)).status,'stale');
 live.control.denyCommit=true;
 await assert.rejects(first.materialize(b),/fixture admission unavailable/);live.control.denyCommit=false;
 await confirmBase();
 await assert.rejects(first.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();
 assert.equal(noAck(await first.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await first.materialize(b)).status,'stale');
 // Ignore the native return (lost ACK), close/reopen actual disk state,
 // then recover only the exact accepted receipt under fresh admission.
 await first.materialize(c);await env.restart();
 const final=await src(inventory),after=await src(q=>postgres.guard(q));
 assert.equal(final.digest,live.decision.proof.digest);assert.equal(after.revision,live.decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,live.decision.effect.after);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:other})).value,otherRow);
 assert.deepEqual(final.rows.get(receiptTable).get(JSON.stringify({name:live.decision.effect.receipt.name})).value,live.decision.effect.receipt);
 assert.equal(final.rows.get(receiptTable).size,1);
 assert.equal(JSON.parse(live.decision.effect.receipt.data).version,2);
 assert.equal(live.decision.effect.result.updated,type==='layout-update'?String(BigInt(wide)+1n):String(live.operation.acceptedAt));
 assert.equal(live.decision.effect.result.leaseUntil,live.operation.acceptedAt+6000);
 assert.equal(mut.length,3);
 // SQL contains real clock sensor and exact stable version and lease; no
 // clock-generated version or fresh lease on delayed retries.
 for(const run of mut){
  assert.match(run.sql,/pg_catalog\.clock_timestamp\(\)/);
  if(type==='layout-update'){
   assert.match(run.sql,/WHERE room=\$1 AND updated=\$5::bigint AND layout=\$6::jsonb AND lease_until IS NULL/);
   assert.equal(run.params[4],wide);assert.equal(run.params[5],prior.layout);
  }else assert.match(run.sql,/ON CONFLICT\(room\) DO NOTHING/);
  assert.equal(run.params[2],live.decision.effect.result.updated);assert.equal(run.params[3],live.decision.effect.after.lease_until);
 }
 await waitPast(dbTime,live.binding.leaseUntil);
 const recovered=live.reopen();assert.equal(noAck(await recovered.read()).status,'committed_fixture');
 live.control.accepted=false;await assert.rejects(recovered.read(),/acceptance unavailable/);live.control.accepted=true;
 for(const token of [a,b,c]){
  const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);
 }
 assert.deepEqual(await src(q=>postgres.guard(q)),after);assert.equal((await src(inventory)).digest,final.digest);assert.equal(mut.length,3);
});
test('real clock v2: claimed pending operation cannot materialize after its fixed lease expires',async t=>{
 const env=await setup(t,'layout-create'),{src,inventory,dbTime,candidate,confirmBase,mut}=env;
 // The real database clock must pass the exact immutable lease; no
 // caller-supplied timer, fake clock or lease renewal.
 const pending=candidate(await dbTime()),api=pending.reopen();
 assert.equal(noAck(await api.claim(null,a)).status,'claimed_fixture');
 await waitPast(dbTime,pending.binding.leaseUntil);
 await assert.rejects(api.materialize(a),/accepted clock window unavailable/);
 await assert.rejects(api.claim(a,b),/accepted clock window unavailable/);
 assert.equal(noAck(await api.read()).status,'claimed_fixture');await confirmBase();assert.equal(mut.length,0);
 // Verify real competing prior change through the fenced synthetic writer;
 // no stale full-inventory decision can claim even with admitted identity.
 const next=candidate(await dbTime(),{operationId:'72345678-1234-4234-8234-123456789abc'});
 await src(async q=>{await q("SELECT set_config('ytmr.writer_epoch','1',true)");await q('UPDATE ytmr_phone_layout_v1 SET updated=updated+1 WHERE room=$1',[other]);});
 const changed=await src(inventory);assert.notEqual(changed.digest,env.base.digest);
 await assert.rejects(next.reopen().claim(null,a),/native base conflict/);
 assert.equal((await src(inventory)).digest,changed.digest);
 assert.equal(changed.rows.get(receiptTable).size,0);assert.equal(mut.length,0);
});
