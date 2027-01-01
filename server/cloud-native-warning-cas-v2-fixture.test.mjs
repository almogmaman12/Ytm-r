// Actual local PostgreSQL/WASM fixture, synthetic owner and only two rooms.
// No warning delivery, production authority, or application acknowledgement.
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
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {createNativeWarningAttemptFixture} from './cloud-native-warning-attempt-fixture.mjs';
import {createIsolatedWarningCasV2Decision,createNativeWarningCasV2Fixture,nativeWarningCasV2FixtureMigration} from './cloud-native-warning-cas-v2-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),other='e'.repeat(64);
const opId='12345678-1234-4234-8234-123456789abc',reservation='22345678-1234-4234-8234-123456789abc';
const a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const time=1800000000000,prefsTable='ytmr_ops_prefs_v1',receiptTable='ytmr_private_config_v1';
const prior=canonicalRow(prefsTable,{scope,data:JSON.stringify({readAt:7,push:false,documents:true,calendar:false,cloud:{quota:false,provider:true,sync:false,routing:true,backup:false}})});
const otherRow=canonicalRow(prefsTable,{scope:other,data:'{"readAt":"9223372036854775807","cloud":{"provider":false,"backup":null,"future":true},"privateFuture":9223372036854775807}'});
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
function intent(expectedDigest,category='quota',enabled=true){
 const op={operationId:opId,scope,owner,expectedDigest,category,enabled,at:time};
 return {...op,digest:sha('isolated-cloud-warning-enable-cas-v2\0'+JSON.stringify(op))};
}
function resign(d){
 const {decisionDigest,...body}=d;return {...body,decisionDigest:sha(JSON.stringify(body))};
}
test('isolated native warning CAS v2: exact guarded prior, false→true only, no-op, rollback, lost ACK and reopen',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-warning-cas-v2-'));
 let pg=new PGlite(dir);const executedCas=[];t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const endpoint=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text;
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  if(text.startsWith('UPDATE ytmr_ops_prefs_v1 SET data='))executedCas.push({sql:text,params:typeof sql==='string'?p:sql.values});
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const src=fn=>endpoint.transaction(fn),inventory=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await endpoint.init();await src(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const row of [prior,otherRow]){const op=statements('postgres',prefsTable).upsert(row);await q(op.sql,op.params);}
  await postgres.install(q,await postgres.schemaOf(q));
  await q(nativeWarningCasV2FixtureMigration);
 });
 const base=await src(inventory),guard=await src(q=>postgres.guard(q)),previous=sha('synthetic root');
 const config={namespace,generation,scope,owner,epoch:'1',head:{sequence:'0',decisionDigest:previous,proof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion}},fixtureTime:time,key:Buffer.alloc(32,8)};
 const operation=intent(sha(prior.data)),v2=createIsolatedWarningCasV2Decision(config),decision=v2.derive(base,operation);
 const v1Intent={...operation,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(Object.fromEntries(Object.entries(operation).filter(([k])=>k!=='digest'))))};
 const v1=createIsolatedTypedEffectRegistry(config).derive('cloud-warning-enable',base,v1Intent);
 assert.equal(v1.version,1);assert.equal(decision.version,2);assert.notEqual(v1.decisionDigest,decision.decisionDigest);
 assert.equal(BigInt(v1.nativeCursor.after)-BigInt(v1.nativeCursor.before),3n);
 assert.equal(BigInt(decision.nativeCursor.after)-BigInt(decision.nativeCursor.before),2n);
 assert.throws(()=>v2.derive(base,v1Intent),/intent digest/);
 const cipher=v2.seal(base,operation);
 assert.deepEqual(v2.open(base,operation,cipher),decision);
 assert.throws(()=>v2.verify(base,operation,JSON.stringify(v1)),/Decision mismatch/);
 assert.throws(()=>v2.open(base,operation,createIsolatedTypedEffectRegistry(config).seal('cloud-warning-enable',base,v1Intent)));
 assert.throws(()=>v2.verify(base,operation,JSON.stringify(resign({...decision,version:1}))),/Decision mismatch/);
 
 const binding={contract:'native-warning-cas-fixture-v2',version:2,type:'cloud-warning-enable',operationId:opId,decisionDigest:decision.decisionDigest,reservationId:reservation,epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,
 receiptDigest:sha(JSON.stringify(decision.effect.receipt)),previousDecisionDigest:previous,bindingDigest:decision.bindingDigest,category:'quota',at:time};
 let accepted=true,allowed=true,denyCommit=false,commits=0,denyRead=false,reads=0;
 const verifyAccepted=async request=>({binding:request,verified:accepted&&eq(request,binding)});
 const verifyAdmission=async request=>({...request,allowed:allowed&&eq(request.binding,binding)&&!(denyCommit&&request.phase==='commit'&&++commits>=2)&&!(denyRead&&request.phase==='read'&&++reads>=2)});
 const options={mode:'fixture',transaction:src,decision,decisionConfig:config,base,operation,reservationId:reservation,baseDigest:base.digest,verifyAccepted,verifyAdmission};
 const reopen=()=>createNativeWarningCasV2Fixture(options);
 const confirmBase=async()=>{
  assert.equal((await src(inventory)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
 };
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,mode:'hosted'}),/unqualified/);
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:v1}),/unqualified/);
 assert.throws(()=>createNativeWarningAttemptFixture(options),/unqualified/);
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decisionConfig:{...config,key:Buffer.alloc(32,8),head:{...config.head,decisionDigest:sha('wrong predecessor')}}}),/Decision mismatch/);
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:resign({...decision,type:'ops-metric-refresh'})}),/unqualified/);
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:resign({...decision,operation:intent(sha(prior.data),'quota',false)})}),/warning intent/);
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:resign({...decision,operation:intent(sha(prior.data),'__proto__')})}),/warning intent/);
 // A fabricated but re-hashed decision cannot silently normalize a
 // legacy/unknown preference representation or widen the typed model.
 for(const p of [
   {...JSON.parse(prior.data),readAt:'9223372036854775807'},
   {...JSON.parse(prior.data),future:true},
   {...JSON.parse(prior.data),cloud:{...JSON.parse(prior.data).cloud,quota:true}}
 ]){
   const before=canonicalRow(prefsTable,{scope,data:JSON.stringify(p)});
   const bad=resign({...decision,operation:intent(sha(before.data)),effect:{...decision.effect,before}});
   assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:bad}),/unsupported warning preference/);
 }
 const badAfter=canonicalRow(prefsTable,{scope,data:JSON.stringify({...JSON.parse(decision.effect.after.data),push:true})});
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:resign({...decision,effect:{...decision.effect,after:badAfter}})}),/warning decision mismatch/);
 assert.throws(()=>createNativeWarningCasV2Fixture({...options,decision:resign({...decision,nativeCursor:{...decision.nativeCursor,model:'legacy-postgres-warning-enable-existing-upsert'}})}),/warning cursor mismatch/);
 const first=reopen();assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await src(async q=>{
  await q("CREATE FUNCTION fixture_skip_warning_attempt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q("CREATE TRIGGER fixture_skip_warning_attempt BEFORE INSERT ON fixture_warning_native_cas_v2 FOR EACH ROW EXECUTE FUNCTION fixture_skip_warning_attempt()");
 });
 await assert.rejects(first.claim(null,a),/attempt outcome unconfirmed/);
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await src(async q=>{await q('DROP TRIGGER fixture_skip_warning_attempt ON fixture_warning_native_cas_v2');await q('DROP FUNCTION fixture_skip_warning_attempt()');});
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');await confirmBase();
 const wrong=createNativeWarningCasV2Fixture({...options,reservationId:'62345678-1234-4234-8234-123456789abc',
  verifyAccepted:async request=>({binding:request,verified:true}),verifyAdmission:async request=>({...request,allowed:true})});
 await assert.rejects(wrong.claim(null,c),/reservation conflict/);
 await pg.close();pg=new PGlite(dir);
 const fresh=reopen();assert.equal(noAck(await fresh.read()).attemptId,a);
 assert.equal(noAck(await fresh.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.claim(a,c)).status,'stale');
 assert.equal(noAck(await first.materialize(a)).status,'stale');await confirmBase();
 accepted=false;await assert.rejects(fresh.read(),/acceptance unavailable/);accepted=true;
 denyRead=true;reads=0;await assert.rejects(fresh.read(),/fixture admission unavailable/);denyRead=false;
 allowed=false;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);allowed=true;await confirmBase();
 // SQL can acknowledge a statement that mutated zero rows. The named
 // CAS UPDATE's exact RETURNING result is required; the whole transaction
 // including revision-trigger effects must roll back if missing.
 await src(async q=>{
  await q("CREATE FUNCTION fixture_skip_warning_pref() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q("CREATE TRIGGER fixture_skip_warning_pref BEFORE INSERT OR UPDATE ON ytmr_ops_prefs_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_warning_pref()");
 });
 await assert.rejects(fresh.materialize(b),/warning write unconfirmed/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await src(async q=>{await q('DROP TRIGGER fixture_skip_warning_pref ON ytmr_ops_prefs_v1');await q('DROP FUNCTION fixture_skip_warning_pref()');});
 denyCommit=true;commits=0;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);denyCommit=false;
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 const later=reopen();assert.equal(noAck(await later.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.materialize(b)).status,'stale');await confirmBase();
 await later.materialize(c);await pg.close();pg=new PGlite(dir);
 const recovered=reopen(),read=noAck(await recovered.read());assert.equal(read.status,'committed_fixture');assert.equal(read.attemptId,c);
 const final=await src(inventory),after=await src(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 assert.deepEqual(final.rows.get(prefsTable).get(JSON.stringify({scope})).value,decision.effect.after);
 assert.ok(executedCas.length>=4,'suppressed, denied, rolled-back and committed CAS statements observed');
 for(const observed of executedCas){
  assert.match(observed.sql,/^UPDATE ytmr_ops_prefs_v1 SET data=\$2::jsonb WHERE scope=\$1 AND data=\$3::jsonb RETURNING scope,CAST\(data AS TEXT\) AS data$/);
  assert.deepEqual(observed.params,[scope,decision.effect.after.data,decision.effect.before.data]);
 }
 assert.deepEqual(JSON.parse(decision.effect.after.data),{...JSON.parse(prior.data),cloud:{...JSON.parse(prior.data).cloud,quota:true}});
 assert.deepEqual(final.rows.get(prefsTable).get(JSON.stringify({scope:other})).value,otherRow);
 assert.deepEqual(final.rows.get(receiptTable).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
 assert.equal(final.rows.get(receiptTable).size,1);
 assert.equal(JSON.parse(decision.effect.receipt.data).version,2);
 const newer={...config,head:{sequence:'1',decisionDigest:decision.decisionDigest,proof:decision.proof}};
 // A v2 operation ID is not recyclable under v1; shared receipt name
 // also prevents reuse of a v1 ID in v2.
 const nextV1={...v1Intent,expectedDigest:sha(decision.effect.after.data),category:'sync'};
 nextV1.digest=sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(Object.fromEntries(Object.entries(nextV1).filter(([k])=>k!=='digest'))));
 assert.throws(()=>createIsolatedTypedEffectRegistry(newer).derive('cloud-warning-enable',final,nextV1));
 assert.throws(()=>createIsolatedWarningCasV2Decision(newer).derive(final,intent(sha(decision.effect.after.data),'sync')),/already seen/);
 assert.equal(final.rows.get('ytmr_ops_metrics_v1').size,0);
 for(const token of [a,b,c]){
  const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);
 }
 assert.deepEqual(await src(q=>postgres.guard(q)),after);assert.equal((await src(inventory)).digest,final.digest);
 const records=await src(q=>q('SELECT attempts,committed FROM fixture_warning_native_cas_v2 WHERE op=$1',[opId]));
 assert.deepEqual(records,[{attempts:JSON.stringify([a,b,c]),committed:true}]);
});
