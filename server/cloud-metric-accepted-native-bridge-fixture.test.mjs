import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import {createIsolatedTypedHistory,isolatedTypedHistorySeed,isolatedTypedHistoryContract,createIsolatedTypedHistorySlot} from './cloud-typed-effect-history-fixture.mjs';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {createIsolatedOpsMetricEffect} from './cloud-ops-metric-effect-fixture.mjs';
import {nativeOpsMetricAttemptFixtureMigration} from './cloud-native-ops-metric-attempt-fixture.mjs';
import {isolatedRequestBindingCodec,isolatedMetricRequestBindingCodec,isolatedMetricPermission,isolatedMetricAttemptContract} from './cloud-journal-request-binding-fixture.mjs';
import {createIsolatedMetricAcceptedNativeBridge,isolatedMetricBridgeReservation} from './cloud-metric-accepted-native-bridge-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),copy=x=>JSON.parse(JSON.stringify(x));
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),qualifier='e'.repeat(64);
const opId='12345678-1234-4234-8234-123456789abc',reservationId='22345678-1234-4234-8234-123456789abc',
 attempt1='32345678-1234-4234-8234-123456789abc',attempt2='42345678-1234-4234-8234-123456789abc';
const table='ytmr_ops_metrics_v1',receipts='ytmr_private_config_v1',name='Diagnostics / setup';
const boot=sha('isolated-ops-metric-boot-v1\0'+JSON.stringify([namespace,generation,scope,owner])).slice(0,32);
const semantic=h=>({sequence:h.sequence,decisionDigest:h.decisionDigest,proof:h.proof});
const batch=q=>async list=>{const rows=[];for(const {sql,params} of list)rows.push(await q(sql,params));return rows;};
const resultNoAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
test('actual isolated common accepted metric history bridges exact encrypted request and reservation to native fenced receipt, no fake ACK',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'ytmr-metric-accepted-bridge-')),journalPath=join(dir,'journal.sqlite'),nativePath=join(dir,'native');
 let pg=new PGlite(nativePath),db=new DatabaseSync(journalPath);
 t.after(async()=>{db.close();await pg.close();rmSync(dir,{recursive:true,force:true});});
 const endpoint=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 await endpoint.init();const src=fn=>endpoint.transaction(fn),inventory=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 const fixtureTime=await src(async q=>Number((await q('SELECT floor(extract(epoch FROM pg_catalog.clock_timestamp())*1000)::bigint::text AS ms'))[0].ms));
 const day=new Date(fixtureTime).toISOString().slice(0,10),source=canonicalRow(table,{boot,day,name,calls:'9007199254740993',errors:'5',ms:'9007199254740995'});
 const foreign=canonicalRow(table,{...source,boot:'f'.repeat(32),calls:'3',errors:'1',ms:'123'});
 await src(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);for(const row of [source,foreign]){const x=statements('postgres',table).upsert(row);await q(x.sql,x.params);}await postgres.install(q,await postgres.schemaOf(q));await q(nativeOpsMetricAttemptFixtureMigration);});
 const base=await src(inventory),g=await src(q=>postgres.guard(q)),baseProof={ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:schemaVersion};
 const key=Buffer.alloc(32,7),effectConfig={namespace,generation,scope,owner,epoch:'1',baseProof,fixtureTime,key};
 const historyConfig={namespace,generation,scope,owner,epoch:'1',baseProof,firstTime:fixtureTime,key,maxEntries:2,maxBytes:4*1024*1024};
 const seed=isolatedTypedHistorySeed(historyConfig,base);
 const unsigned={operationId:opId,scope,owner,expectedDigest:sha(JSON.stringify(source)),boot,day,name,calls:'9007199254740994',errors:'6',ms:'9007199254741095'};
 const operation={...unsigned,digest:sha('isolated-ops-metric-refresh-v1\0'+JSON.stringify(unsigned))};
 const request={type:'ops-metric-refresh',operation,expectedHead:copy(seed.head),time:fixtureTime};
 const nativeEffect=createIsolatedOpsMetricEffect(effectConfig),nativeDecision=nativeEffect.effect(base,operation),nativeCipher=nativeEffect.seal(base,operation);
 const registry=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:semantic(seed.head),fixtureTime,key});
 const common=registry.derive('ops-metric-refresh',base,operation);
 const binding={mode:'staged-metric',provider:'Neon',epoch:'1',qualificationId:qualifier,type:'ops-metric-refresh',scope,owner,operationId:opId,
  operationDigest:operation.digest,requestDigest:sha(JSON.stringify(request)),predecessor:seed.head.recordDigest,
  nativeAttemptContract:isolatedMetricAttemptContract,permission:isolatedMetricPermission,nativeCipherDigest:sha(nativeCipher)};
 const record={binding,request,decisionDigest:common.decisionDigest,nativeCipher};
 const codec=isolatedMetricRequestBindingCodec({mode:'fixture-metric',key,historyBinding:seed.bindingDigest,scope,owner}),encrypted=codec.seal(record);
 assert.deepEqual(codec.open(opId,encrypted.cipher),record);
 // Existing owner request codec remains unable to accept synthetic global metrics.
 assert.throws(()=>isolatedRequestBindingCodec({mode:'fixture',key,historyBinding:seed.bindingDigest,scope,owner}).seal(record));
 const badPermission={...record,binding:{...binding,permission:'room-owner'}};assert.throws(()=>codec.seal(badPermission));
 assert.throws(()=>codec.seal({...record,nativeCipher:nativeCipher+'='}));
 assert.throws(()=>codec.seal({...record,binding:{...binding,nativeCipherDigest:'0'.repeat(64)}}));
 const reservation=isolatedMetricBridgeReservation({bindingId:encrypted.id,bindingCipher:encrypted.cipher,record,nativeDecision,reservationId});
 db.exec('CREATE TABLE history(id INTEGER PRIMARY KEY,raw TEXT NOT NULL);CREATE TABLE request(id TEXT PRIMARY KEY,cipher TEXT NOT NULL);CREATE TABLE reservation(op TEXT PRIMARY KEY,body TEXT NOT NULL)');
 db.prepare('INSERT INTO history VALUES(1,?)').run(seed.raw);
 let pinned=copy(seed.head),journalWrites=0,nativeWrites=0,loseNative=false;
 let allowMetric=true,allowNative=true,ordinaryOwner=false,historyFault=null,requestFault=null,reservationFault=null;
 const nonces=new Set();
 const raw=()=>db.prepare('SELECT raw FROM history WHERE id=1').get().raw;
 let planned={common,encrypted,reservation,operationId:opId};
 const store={transport:isolatedTypedHistoryContract,productionEligible:false,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,
  async read(){return historyFault??raw();},async cas(before,after){
   const next=JSON.parse(after);assert.equal(next.head.decisionDigest,planned.common.decisionDigest);
   db.exec('BEGIN IMMEDIATE');
   try{
    const changed=db.prepare('UPDATE history SET raw=? WHERE id=1 AND raw=?').run(after,before).changes===1;
    if(changed){db.prepare('INSERT INTO request VALUES(?,?)').run(planned.encrypted.id,planned.encrypted.cipher);db.prepare('INSERT INTO reservation VALUES(?,?)').run(planned.operationId,JSON.stringify(planned.reservation));}
    db.exec('COMMIT');if(changed){pinned=copy(next.head);journalWrites++;}
   }catch(e){db.exec('ROLLBACK');throw e;}
   throw Error('synthetic accepted decision ACK lost');
  }};
 const verifyHead=async r=>({...r,accepted:eq(r.head,pinned)}),verifyAdmission=async r=>({...r,allowed:r.scope===scope&&r.owner===owner}),
 verifyCapture=async r=>({...r,allowed:eq(r.head,pinned)}),verifyMetricAdmission=async r=>({...r,allowed:allowMetric&&r.globalTelemetryFixture===true});
 const hist=()=>createIsolatedTypedHistory({config:historyConfig,seedRaw:seed.raw,store,verifyHead,verifyAdmission,verifyCapture,verifyMetricAdmission});
 assert.throws(()=>createIsolatedTypedHistorySlot(historyConfig,seed.raw).candidate('ops-metric-refresh',fixtureTime,operation),/global_metric_slot_unqualified/);
 allowMetric=false;assert.equal((await hist().append(request)).status,'admission_unconfirmed');assert.equal(journalWrites,0);allowMetric=true;
 assert.equal(resultNoAck(await hist().append(request)).status,'decided_fixture');assert.equal(journalWrites,1);assert.equal(pinned.decisionDigest,common.decisionDigest);
 const acceptedHead=copy(pinned);
 const forgedUnbound=Object.assign(Object.create({toJSON:()=>null}),request);
 await assert.rejects(hist().captureMetricRequest(acceptedHead,forgedUnbound),/invalid_operation/);
 // A correctly bound explicit request capture retains the original read
 // result, including noneligible/no-ACK flags.
 const exactCapture=await hist().captureMetricRequest(acceptedHead,request);
 assert.deepEqual(exactCapture.head,acceptedHead);resultNoAck(exactCapture);
 const transaction=async fn=>{
  let mutated=false;
  const result=await src(q=>fn(async(sql,params)=>{
    if(sql.startsWith('INSERT INTO ytmr_ops_metrics_v1 (')){nativeWrites++;mutated=true;}
    return q(sql,params);
  }));if(mutated&&loseNative){loseNative=false;throw Error('synthetic native commit ACK lost');}return result;
 };
 const readRequestBinding=async id=>requestFault??db.prepare('SELECT id,cipher FROM request WHERE id=?').get(id);
 const readReservation=async id=>reservationFault??JSON.parse(db.prepare('SELECT body FROM reservation WHERE op=?').get(id)?.body??'null');
 const authorizeMetrics=async challenge=>{
  assert.equal(nonces.has(challenge.nonce),false);nonces.add(challenge.nonce);
  return {permission:ordinaryOwner?'room-owner':isolatedMetricPermission,verified:allowNative,challenge};
 };
 const options={mode:'fixture-metric-native-bridge',historyConfig,seedRaw:seed.raw,store,verifyHead,verifyAdmission,verifyCapture,verifyMetricAdmission,
  operationId:opId,acceptedHead,base,reservationId,readRequestBinding,readReservation,transaction,authorizeMetrics};
 const reopen=patch=>createIsolatedMetricAcceptedNativeBridge({...options,...patch});
 // Coherently reseal the request AND reservation against a different
 // physical predecessor while retaining its semantic head/proof. Neither
 // the inner semantic decision nor native effect changes. Authenticating
 // the ciphertext alone would still permit the incorrect request.
 const resealWrongPredecessor=({record,nativeDecision,reservationId})=>{
  const fakePrior={...record.request.expectedHead,recordDigest:'0'.repeat(64)};
  assert.notEqual(fakePrior.recordDigest,record.request.expectedHead.recordDigest);
  const fakeRequest={...record.request,expectedHead:fakePrior};
  const fakeRecord={...record,request:fakeRequest,binding:{...record.binding,
   requestDigest:sha(JSON.stringify(fakeRequest)),predecessor:fakePrior.recordDigest}};
  const fakeCipher=codec.seal(fakeRecord);
  assert.deepEqual(codec.open(record.binding.operationId,fakeCipher.cipher),fakeRecord);
  const fakeReservation=isolatedMetricBridgeReservation({bindingId:fakeCipher.id,bindingCipher:fakeCipher.cipher,
   record:fakeRecord,nativeDecision,reservationId});
  assert.equal(fakeReservation.commonDecisionDigest,record.decisionDigest);
  assert.equal(fakeReservation.predecessor,fakePrior.recordDigest);
  requestFault=fakeCipher;reservationFault=fakeReservation;
 };
 // At genesis the retained seed ciphertext determines a unique physical root.
 resealWrongPredecessor({record,nativeDecision,reservationId});
 await assert.rejects(reopen(),/request_unconfirmed/);requestFault=null;reservationFault=null;
 await assert.rejects(reopen({mode:'hosted'}));await assert.rejects(reopen({capture:async()=>({head:acceptedHead})}));
 await assert.rejects(reopen({acceptedHead:{...acceptedHead,recordDigest:'0'.repeat(64)}}));
 // Echo-only head proof cannot create a missing/corrupt accepted history.
 historyFault=seed.raw;await assert.rejects(reopen({verifyHead:async r=>({...r,accepted:true}),verifyCapture:async r=>({...r,allowed:true})}));historyFault=null;
 historyFault=raw().replace(/"cipher":"([A-Za-z0-9+/])/,(_,ch)=>'"cipher":"'+(ch==='A'?'B':'A'));assert.notEqual(historyFault,raw());await assert.rejects(reopen());historyFault=null;
 requestFault={id:encrypted.id,cipher:encrypted.cipher+'='};await assert.rejects(reopen());requestFault=null;
 reservationFault={...reservation,reservationId:attempt2};await assert.rejects(reopen());reservationFault=null;
 // An echo with custom serialization cannot replace an exact durable record.
 reservationFault=Object.assign(Object.create({reservationId}),{toJSON:()=>reservation});await assert.rejects(reopen());reservationFault=null;
 const first=await reopen();resultNoAck(first);
 allowMetric=false;await assert.rejects(first.claim(null,attempt1),/acceptance unavailable/);allowMetric=true;
 ordinaryOwner=true;await assert.rejects(first.claim(null,attempt1),/fixture admission unavailable/);ordinaryOwner=false;
 assert.equal(resultNoAck(await first.claim(null,attempt1)).status,'claimed_fixture');assert.equal(nativeWrites,0);
 reservationFault={...reservation,receiptDigest:'0'.repeat(64)};await assert.rejects(first.materialize(attempt1),/acceptance unavailable/);reservationFault=null;
 requestFault={id:encrypted.id,cipher:encrypted.cipher+'='};await assert.rejects(first.materialize(attempt1),/acceptance unavailable/);requestFault=null;
 allowNative=false;await assert.rejects(first.materialize(attempt1),/fixture admission unavailable/);allowNative=true;
 assert.equal(nativeWrites,0);assert.equal((await src(inventory)).digest,base.digest);
 const rotated=await reopen();assert.equal(resultNoAck(await rotated.claim(attempt1,attempt2)).status,'claimed_fixture');
 assert.equal(resultNoAck(await first.materialize(attempt1)).status,'stale');
 loseNative=true;await assert.rejects(rotated.materialize(attempt2),/commit ACK lost/);assert.equal(nativeWrites,1);
 // Real SQLite request/reservation and PGlite native attempt reopen.
 db.close();db=new DatabaseSync(journalPath);await pg.close();pg=new PGlite(nativePath);
 const reopened=await reopen();assert.equal(resultNoAck(await reopened.read()).status,'committed_fixture');
 assert.equal(resultNoAck(await reopened.claim(null,attempt1)).status,'committed_fixture');
 assert.equal(resultNoAck(await reopened.materialize(attempt2)).status,'committed_fixture');
 assert.equal(nativeWrites,1);assert.equal(journalWrites,1);
 const final=await src(inventory),guard=await src(q=>postgres.guard(q));
 assert.equal(final.digest,common.proof.digest);assert.equal(guard.revision,common.proof.cursor);
 assert.deepEqual(final.rows.get(table).get(JSON.stringify({boot:foreign.boot,day,name})).value,foreign);
 assert.equal(final.rows.get(receipts).size,1);assert.deepEqual(final.rows.get(receipts).get(JSON.stringify({name:nativeDecision.effect.receipt.name})).value,nativeDecision.effect.receipt);
 // A later coherently accepted, not-yet-materialized global metric prefix
 // must not let this old bridge declare a current native claim or replay.
 // Archive fallback and historical materialization remain deliberately off.
 const nextId='52345678-1234-4234-8234-123456789abc',nextReservation='62345678-1234-4234-8234-123456789abc',nextAt=fixtureTime+1;
 const nextUnsigned={...unsigned,operationId:nextId,expectedDigest:sha(JSON.stringify(nativeDecision.effect.after)),calls:'9007199254740995',errors:'6',ms:'9007199254741195'};
 const nextOperation={...nextUnsigned,digest:sha('isolated-ops-metric-refresh-v1\0'+JSON.stringify(nextUnsigned))};
 const nextRequest={type:'ops-metric-refresh',operation:nextOperation,expectedHead:copy(acceptedHead),time:nextAt};
 const nextEffect=createIsolatedOpsMetricEffect({...effectConfig,baseProof:common.proof,fixtureTime:nextAt});
 const nextNative=nextEffect.effect(final,nextOperation),nextCipher=nextEffect.seal(final,nextOperation);
 const nextRegistry=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:semantic(acceptedHead),fixtureTime:nextAt,key});
 const nextCommon=nextRegistry.derive('ops-metric-refresh',final,nextOperation);
 const nextBinding={...binding,operationId:nextId,operationDigest:nextOperation.digest,requestDigest:sha(JSON.stringify(nextRequest)),predecessor:acceptedHead.recordDigest,nativeCipherDigest:sha(nextCipher)};
 const nextRecord={binding:nextBinding,request:nextRequest,decisionDigest:nextCommon.decisionDigest,nativeCipher:nextCipher},nextEncrypted=codec.seal(nextRecord);
 planned={common:nextCommon,encrypted:nextEncrypted,operationId:nextId,reservation:isolatedMetricBridgeReservation({bindingId:nextEncrypted.id,bindingCipher:nextEncrypted.cipher,record:nextRecord,nativeDecision:nextNative,reservationId:nextReservation})};
 assert.equal(resultNoAck(await hist().append(nextRequest)).status,'decided_fixture');
 assert.equal(journalWrites,2);assert.equal(pinned.sequence,'2');
 // Repeat the coherent resealing attack at a nonzero predecessor. This
 // tests a real encrypted prior entry, not just the independently seeded root.
 const nextOptions={operationId:nextId,acceptedHead:copy(pinned),base:final,reservationId:nextReservation};
 resealWrongPredecessor({record:nextRecord,nativeDecision:nextNative,reservationId:nextReservation});
 await assert.rejects(reopen(nextOptions),/request_unconfirmed/);requestFault=null;reservationFault=null;
 // The exact second accepted request must still construct successfully.
 resultNoAck(await reopen(nextOptions));
 await assert.rejects(reopened.read(),/acceptance unavailable/);
 await assert.rejects(reopen({verifyHead:async r=>({...r,accepted:true}),verifyCapture:async r=>({...r,allowed:true})}));
 assert.equal(nativeWrites,1);assert.equal((await src(inventory)).digest,final.digest);
});
