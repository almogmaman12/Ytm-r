// Actual local PostgreSQL/WASM, synthetic totals and independent synthetic
// global-writer proof. No service route, real owner grant or production ACK.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import {createIsolatedOpsMetricEffect} from './cloud-ops-metric-effect-fixture.mjs';
import {createNativeOpsMetricAttemptFixture,nativeOpsMetricAttemptFixtureMigration} from './cloud-native-ops-metric-attempt-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),cmp=([a],[b])=>a<b?-1:a>b?1:0;
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),other='e'.repeat(64);
const operationId='12345678-1234-4234-8234-123456789abc',reservation='22345678-1234-4234-8234-123456789abc',a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const table='ytmr_ops_metrics_v1',events='ytmr_ops_events_v1',points='ytmr_ops_latency_v1',receipts='ytmr_private_config_v1',name='Diagnostics / setup';
const boot=sha('isolated-ops-metric-boot-v1\0'+JSON.stringify([namespace,generation,scope,owner])).slice(0,32);
const permission='synthetic-global-metrics-only';
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
const batch=q=>async list=>{const result=[];for(const {sql,params} of list)result.push(await q(sql,params));return result;};
async function setup(t,offset=0){
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-ops-metric-'));
 let pg=new PGlite(dir);const writes=[],forbiddenWrites=[],challenges=[],nonces=new Set();
 t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text,params=typeof sql==='string'?p:sql.values;
  if(text.startsWith('INSERT INTO ytmr_ops_metrics_v1 ('))writes.push({sql:text,params});
  if(/^INSERT INTO ytmr_ops_(?:events|latency)_v1 \(/.test(text))forbiddenWrites.push({sql:text,params});
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const tx=fn=>ep.transaction(fn),snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await ep.init();
 const fixtureTime=await tx(async q=>Number((await q('SELECT floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint::text AS ms'))[0].ms))+offset;
 const day=new Date(fixtureTime).toISOString().slice(0,10),previousDay=new Date(fixtureTime-86400000).toISOString().slice(0,10);
 const source=canonicalRow(table,{boot,day,name,calls:'9007199254740993',errors:'5',ms:'9007199254740995'});
 const foreign=canonicalRow(table,{...source,boot:'f'.repeat(32),calls:'3',errors:'1',ms:'123'});
 const priorDay=canonicalRow(table,{...source,day:previousDay,calls:'5',errors:'1',ms:'7'});
 const otherName=canonicalRow(table,{...source,name:'Playback',calls:'7',errors:'2',ms:'10'});
 const event=canonicalRow(events,{id:'1'.repeat(32),scope:other,at_ms:String(fixtureTime-1),kind:'synthetic'});
 const sample=canonicalRow(points,{id:'2'.repeat(32),scope:other,at_ms:String(fixtureTime-1),role:'phone',ms:19});
 await tx(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const [n,row] of [[table,source],[table,foreign],[table,priorDay],[table,otherName],[events,event],[points,sample]]){
   const x=statements('postgres',n).upsert(row);await q(x.sql,x.params);
  }
  await postgres.install(q,await postgres.schemaOf(q));await q(nativeOpsMetricAttemptFixtureMigration);
 });
 const base=await tx(snap),guard=await tx(q=>postgres.guard(q));
 const configFor=(inventory,cursor)=>({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:inventory.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7)});
 const effectConfig=configFor(base,guard.revision),effect=createIsolatedOpsMetricEffect(effectConfig);
 function intent(patch={}){
  const op={operationId,scope,owner,expectedDigest:sha(JSON.stringify(source)),boot,day,name,calls:'9007199254740994',errors:'6',ms:'9007199254741095',...patch};
  return {...op,digest:sha('isolated-ops-metric-refresh-v1\0'+JSON.stringify(op))};
 }
 const op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);
 const contract='native-ops-metric-refresh-attempt-fixture-v1';
 const packed={...decision,data:{...decision.data,rows:[...decision.data.rows].sort(cmp).map(([n,m])=>[n,[...m].sort(cmp)])}};
 const binding={contract,version:1,type:'ops-metric-refresh',operationId,decisionDigest:sha(contract+'\0'+JSON.stringify(packed)),reservationId:reservation,
 epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,receiptDigest:sha(JSON.stringify(decision.effect.receipt)),
 bindingDigest:effect.bindingDigest,cipherDigest:sha(cipher),boot,day,name,expectedDigest:op.expectedDigest};
 const control={accepted:true,allowed:true,denyCommit:false,replay:false,ordinaryOwner:false,wrongBoot:false,reads:0,denyRead:false};
 const verifyAccepted=async request=>({binding:request,verified:control.accepted&&eq(request,binding)});
 const authorizeMetrics=async challenge=>{
  assert.equal(challenge.permission,permission);
  assert.match(challenge.nonce,/^[a-f0-9]{64}$/);assert.equal(nonces.has(challenge.nonce),false);nonces.add(challenge.nonce);
  assert.equal(challenge.expiresAt-challenge.issuedAt,5000);challenges.push(challenge);
  if(control.replay)return {permission,verified:true,challenge:challenges[0]};
  if(control.ordinaryOwner)return {permission:'room-owner',verified:true,challenge};
  if(control.wrongBoot)return {permission,verified:true,challenge:{...challenge,binding:{...challenge.binding,boot:foreign.boot}}};
  return {permission,challenge,verified:control.allowed&&eq(challenge.binding,binding)&&!(control.denyCommit&&challenge.phase==='commit')&&!(control.denyRead&&challenge.phase==='read'&&++control.reads>=2)};
 };
 const options={mode:'fixture',transaction:tx,effectConfig,base,operation:op,cipher,reservationId:reservation,verifyAccepted,authorizeMetrics};
 const reopen=()=>createNativeOpsMetricAttemptFixture(options);
 const confirmBase=async()=>{assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);};
 return {tx,snap,base,guard,source,foreign,priorDay,otherName,configFor,effectConfig,effect,intent,op,decision,cipher,binding,control,options,reopen,confirmBase,writes,forbiddenWrites,challenges,restart:async()=>{await pg.close();pg=new PGlite(dir);}};
}
test('isolated native Ops totals retry: separate synthetic global permission, exact wide counters and lost ACK/reopen',async t=>{
 const env=await setup(t),{tx,snap,base,guard,source,effectConfig,effect,intent,op,decision,cipher,control,options,reopen,confirmBase,writes,forbiddenWrites,challenges}=env;
 assert.throws(()=>createNativeOpsMetricAttemptFixture({...options,mode:'hosted'}),/unqualified/);
 for(const bad of [intent({scope:other}),intent({owner:'8'.repeat(64)}),intent({boot:env.foreign.boot}),intent({day:env.priorDay.day}),intent({name:'Playback'}),intent({expectedDigest:'0'.repeat(64)}),intent({calls:source.calls}),intent({errors:'9'}),intent({ms:'0'}),{...op,events:[{id:'x'}]},{...op,points:[]}])
  assert.throws(()=>createNativeOpsMetricAttemptFixture({...options,operation:bad}));
 assert.throws(()=>createNativeOpsMetricAttemptFixture({...options,effectConfig:{...effectConfig,key:Buffer.alloc(32,9)}}));
 assert.throws(()=>createNativeOpsMetricAttemptFixture({...options,cipher:cipher+'\n'}),/invalid ciphertext/);
 const corrupt=Buffer.from(cipher,'base64');corrupt[corrupt.length-1]^=1;
 assert.throws(()=>createNativeOpsMetricAttemptFixture({...options,cipher:corrupt.toString('base64')}));
 const first=reopen();assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 for(const bad of ['replay','ordinaryOwner','wrongBoot']){control[bad]=true;await assert.rejects(first.claim(null,a),/fixture admission unavailable/);control[bad]=false;}
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_ops_metric_attempt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_ops_metric_attempt BEFORE INSERT ON fixture_ops_metric_native_attempt FOR EACH ROW EXECUTE FUNCTION fixture_skip_ops_metric_attempt()');});
 await assert.rejects(first.claim(null,a),/attempt outcome unconfirmed/);
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_ops_metric_attempt ON fixture_ops_metric_native_attempt');await q('DROP FUNCTION fixture_skip_ops_metric_attempt()');});
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');await confirmBase();
 for(const patch of [{reservationId:'62345678-1234-4234-8234-123456789abc'},{cipher:effect.seal(base,op)}]){
  const different=createNativeOpsMetricAttemptFixture({...options,...patch,verifyAccepted:async request=>({binding:request,verified:true}),authorizeMetrics:async challenge=>({permission,challenge,verified:true})});
  await assert.rejects(different.claim(null,c),/reservation conflict/);
 }
 await env.restart();
 const fresh=reopen();assert.equal(noAck(await fresh.read()).attemptId,a);
 assert.equal(noAck(await fresh.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.materialize(a)).status,'stale');
 control.accepted=false;await assert.rejects(fresh.read(),/acceptance unavailable/);control.accepted=true;
 control.denyRead=true;control.reads=0;await assert.rejects(fresh.read(),/fixture admission unavailable/);control.denyRead=false;
 control.allowed=false;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);control.allowed=true;
 await confirmBase();
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_ops_totals() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_ops_totals BEFORE UPDATE ON ytmr_ops_metrics_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_ops_totals()');});
 await assert.rejects(fresh.materialize(b),/Ops telemetry outcome unconfirmed/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_ops_totals ON ytmr_ops_metrics_v1');await q('DROP FUNCTION fixture_skip_ops_totals()');});
 control.denyCommit=true;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);control.denyCommit=false;
 await confirmBase();
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();
 const later=reopen();assert.equal(noAck(await later.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.materialize(b)).status,'stale');
 await later.materialize(c);await env.restart();
 const recovered=reopen(),read=noAck(await recovered.read());assert.equal(read.status,'committed_fixture');assert.equal(read.attemptId,c);
 const final=await tx(snap),after=await tx(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.deepEqual(final.rows,decision.data.rows);
 assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),3n);
 const row=final.rows.get(table).get(JSON.stringify({boot,day:source.day,name})).value;
 assert.equal(row.calls,'9007199254740994');assert.equal(row.ms,'9007199254741095');assert.equal(row.errors,'6');
 for(const otherRow of [env.foreign,env.priorDay,env.otherName])assert.deepEqual(final.rows.get(table).get(JSON.stringify({boot:otherRow.boot,day:otherRow.day,name:otherRow.name})).value,otherRow);
 assert.deepEqual(final.rows.get(events),base.rows.get(events));assert.deepEqual(final.rows.get(points),base.rows.get(points));assert.equal(forbiddenWrites.length,0);
 assert.equal(final.rows.get(receipts).size,1);assert.equal(writes.length,4);
 for(const write of writes){
  assert.match(write.sql,/INSERT INTO ytmr_ops_metrics_v1 .* ON CONFLICT \(boot,day,name\) DO UPDATE SET calls=GREATEST\(ytmr_ops_metrics_v1\.calls,excluded\.calls\), errors=GREATEST\(ytmr_ops_metrics_v1\.errors,excluded\.errors\), ms=GREATEST\(ytmr_ops_metrics_v1\.ms,excluded\.ms\) RETURNING boot,day,name,CAST\(calls AS TEXT\) AS calls,CAST\(errors AS TEXT\) AS errors,CAST\(ms AS TEXT\) AS ms$/);
  assert.deepEqual(JSON.parse(write.params[0]),[decision.effect.after]);
 }
 const challengesBefore=challenges.length;
 for(const token of [a,b,c]){const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);}
 assert.ok(challenges.length>challengesBefore);
 assert.deepEqual(await tx(q=>postgres.guard(q)),after);assert.equal((await tx(snap)).digest,final.digest);assert.equal(writes.length,4);
});
for(const offset of [-86400000,86400000])test('real UTC day rejects '+(offset<0?'stale':'future')+' prospective totals',async t=>{
 const {reopen,confirmBase,writes,forbiddenWrites}=await setup(t,offset),api=reopen();
 await assert.rejects(api.claim(null,a),/metric UTC day unavailable/);
 assert.equal(noAck(await api.read()).status,'unclaimed_fixture');
 await confirmBase();assert.equal(writes.length,0);assert.equal(forbiddenWrites.length,0);
});
test('claimed totals never overwrite a newer persisted metric',async t=>{
 const {tx,snap,guard,source,reopen,writes,configFor,intent,options}=await setup(t),api=reopen();
 assert.equal(noAck(await api.claim(null,a)).status,'claimed_fixture');
 await tx(async q=>{
  await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  await q('UPDATE ytmr_ops_metrics_v1 SET calls=calls+2 WHERE boot=$1 AND day=$2 AND name=$3',[boot,source.day,name]);
 });
 const changed=await tx(snap),after=await tx(q=>postgres.guard(q));assert.notEqual(after.revision,guard.revision);
 await assert.rejects(api.materialize(a),/native base conflict/);
 await assert.rejects(reopen().read(),/native base conflict/);
 assert.equal((await tx(snap)).digest,changed.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),after);
 assert.equal(changed.rows.get(receipts).size,0);assert.equal(writes.length,0);
 // Existing effect predates some prospective receipt domains. An exact
 // fresh monotonic sealed effect still cannot reuse another type's UUID.
 await tx(async q=>{await q("SELECT set_config('ytmr.writer_epoch','1',true)");await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',['ai-schedule-snapshot-fixture:'+operationId,'{}']);});
 const collisionBase=await tx(snap),collisionGuard=await tx(q=>postgres.guard(q)),current=collisionBase.rows.get(table).get(JSON.stringify({boot,day:source.day,name})).value;
 const cfg=configFor(collisionBase,collisionGuard.revision),effect=createIsolatedOpsMetricEffect(cfg),op=intent({expectedDigest:sha(JSON.stringify(current)),calls:String(BigInt(current.calls)+1n),errors:current.errors,ms:current.ms}),cipher=effect.seal(collisionBase,op);
 assert.throws(()=>createNativeOpsMetricAttemptFixture({...options,base:collisionBase,effectConfig:cfg,operation:op,cipher}),/operation already seen/);
 assert.equal((await tx(snap)).digest,collisionBase.digest);assert.equal(writes.length,0);
});
