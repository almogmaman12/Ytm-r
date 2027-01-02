// Synthetic hosted qualification only. No provider credentials, arbitrary
// operation/SQL, production authority grant or app ACK. The exact approved
// plan must be loaded from independently reviewed deployment configuration.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import atomic from './cloud-atomic.js';
import fence from './cloud-sqlite-fence.js';
import ops from './cloud-operations.js';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import logApi from './cloud-native-do-write-log.js';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {singleSurvivorAcceptanceManifest as manifest} from './cloud-single-survivor-certification.mjs';
const {schemas,schemaVersion,canonicalRow,canonicalJson,statements,migration}=portable;
const {GUARD,TICKET,guardedBatch}=fence;
const {isNativeDoWriteLog}=logApi;
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const equal=(a,b)=>canonicalJson(JSON.stringify(a))===canonicalJson(JSON.stringify(b));
const databaseId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const fail=()=>{throw Error('Single isolated D1 qualification unconfirmed');};
const op=(sql,params=[])=>({sql,params});
const TABLE='ytmr_listening_settings_v1',RECEIPTS='ytmr_private_config_v1',ID='ytmr_v3_fixture_identity',GEN='ytmr_v3_fixture_generation',ACTIVE='ytmr_v3_fixture_receipt';
const names=Object.keys(schemas).sort();
const before=(scope)=>canonicalRow(TABLE,{room:scope,data:'{"enabled":true,"includeYoutube":true,"allowPaired":false,"retentionDays":90,"unknown":9223372036854775807}'});
const after=(scope)=>canonicalRow(TABLE,{room:scope,data:before(scope).data.replace('"includeYoutube":true','"includeYoutube":false')});
export function singleD1SeedCheckpoint(scope){
 const row=before(scope),digests={};
 for(const n of names)digests[n]=sha(JSON.stringify(n===TABLE?[[JSON.stringify({room:scope}),sha(JSON.stringify(row))]]:[]));
 return {revision:'100',digest:sha(JSON.stringify([schemaVersion,digests])),schema:schemaVersion,tables:18};
}
export async function singleD1FixedNamedBatch(scope){
 let captured;
 await ops.operations('Cloudflare D1',async batch=>{if(captured||batch.length!==1)fail();captured=atomic.checked(batch);return [[{room:scope,data:after(scope).data}]];}).setListeningSettings(scope,after(scope).data,before(scope).data);
 if(!captured)fail();
 return Object.freeze({name:'setListeningSettings',ordinal:0,baseRevision:'100',statementDigest:sha(JSON.stringify(captured.map(x=>x.sql))),parameters:captured.map(x=>x.params)});
}
// All digests and actual resource IDs are public/sanitized; secret token/K
// values never enter this static plan. Provider-side version readback must
// bind the exact precreated DB UUID; a binding object alone cannot expose ID.
export async function validateSingleD1Plan(raw,expectedDigest,at=Date.now()){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>32768||sha(raw)!==expectedDigest)fail();
 const p=JSON.parse(raw);
 const keys=['version','kind','sourceSha','qualificationId','accountDigest','workerName','authorityWorkerName','origin','databaseId','excludedDatabaseIds','bindingName','doObjectId','doSeedDigest','authorityPinDigest','appPinDigest','slotConfigDigest','authorityRaw','authorityDigest','generation','scope','operationId','issuedAt','expiresAt','namedBatch','quota'];
 if(JSON.stringify(p)!==raw||!exact(p,keys)||p.version!==1||p.kind!=='single-d1-native-qualified-fixture-v1'||!/^[a-f0-9]{40}$/.test(p.sourceSha)||
  ![p.qualificationId,p.accountDigest,p.doObjectId,p.doSeedDigest,p.authorityPinDigest,p.appPinDigest,p.slotConfigDigest,p.authorityDigest,p.generation,p.scope].every(hex)||!uuid(p.operationId)||
  !/^ytmr-d1-qualification-[a-z0-9-]{8,36}$/.test(p.workerName)||!/^ytmr-d1-authority-[a-z0-9-]{8,36}$/.test(p.authorityWorkerName)||!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(p.origin)||new URL(p.origin).hostname.split('.')[0]!==p.workerName||
  !databaseId(p.databaseId)||!Array.isArray(p.excludedDatabaseIds)||p.excludedDatabaseIds.length<2||new Set(p.excludedDatabaseIds).size!==p.excludedDatabaseIds.length||p.excludedDatabaseIds.includes(p.databaseId)||
  p.excludedDatabaseIds.some(x=>!databaseId(x))||p.bindingName!=='D1_SINGLE_APP'||
  ![p.issuedAt,p.expiresAt,at].every(Number.isSafeInteger)||p.issuedAt>at||at>=p.expiresAt||p.expiresAt-p.issuedAt>20*60000||
  p.scope!==sha(JSON.stringify(['single-d1-fictional-room-v1',p.qualificationId]))||sha(p.authorityRaw)!==p.authorityDigest)fail();
 const parsed=JSON.parse(p.authorityRaw),authority=validateAuthorityRecord(p.authorityRaw,parsed.namespace);
 if(JSON.stringify(authority)!==p.authorityRaw||authority.version!==3||authority.phase!=='active'||authority.owner!=='Cloudflare D1'||
  authority.transfer?.target!=='Cloudflare D1'||!equal(authority.transfer.checkpoint,singleD1SeedCheckpoint(p.scope))||
  !hex(authority.namespace)||!hex(authority.legacy?.migrationId)||!hex(authority.transfer.id)||!/^\d{1,19}$/.test(authority.epoch)||
  BigInt(authority.epoch)!==BigInt(authority.transfer.priorEpoch)+1n||!equal(p.namedBatch,await singleD1FixedNamedBatch(p.scope)))fail();
 const q=p.quota;
 if(!exact(q,['observedAt','periodEnd','freePlan','remainingReads','remainingWrites','remainingStorageBytes','remainingWorkerRequests','remainingDoRequests','remainingDoReads','remainingDoWrites'])||
  q.freePlan!==true||!Number.isSafeInteger(q.observedAt)||q.observedAt>at||at-q.observedAt>1200000||!Number.isSafeInteger(q.periodEnd)||q.periodEnd<=p.expiresAt||
  !Object.entries({remainingReads:200000,remainingWrites:10000,remainingStorageBytes:2097152,remainingWorkerRequests:100,remainingDoRequests:100,remainingDoReads:400000,remainingDoWrites:10000}).every(([k,v])=>Number.isSafeInteger(q[k])&&q[k]>=v))fail();
 return Object.freeze(p);
}
function claimOf(p){const a=JSON.parse(p.authorityRaw);return {namespace:a.namespace,migrationId:a.legacy.migrationId,epoch:a.epoch,transferId:a.transfer.id,target:a.owner,priorEpoch:a.transfer.priorEpoch,checkpoint:a.transfer.checkpoint};}
const receiptOf=c=>({namespace:c.namespace,migrationId:c.migrationId,epoch:c.epoch,transferId:c.transferId,target:c.target,priorEpoch:c.priorEpoch,checkpointDigest:c.checkpoint.digest,revision:c.checkpoint.revision});
const noAck=(status,extra={})=>Object.freeze({status,...extra,productionEligible:false,authorityGranted:false,applicationAck:false,full18_68_9Certified:false});
export function singleD1Coverage(){
 const all=Object.keys(manifest.operations),services=manifest.services;
 return Object.freeze({schemaTables:names.length,manifestOperations:all.length,manifestServices:services.length,actualMethods:['setListeningSettings'],actualServiceEntrypoint:false,
  remainingNamedMethods:all.filter(n=>n!=='setListeningSettings'),all68Operations:false,all9Services:false,productionEligible:false});
}
// The caller supplies only real D1 binding and already cryptographically
// authenticated native DO log instance. One-shot claim MUST be durable in
// independent DO storage before D1 dispatch. No arbitrary request operation.
export async function createSingleD1QualificationCore({planRaw,planDigest,appBinding,authorityClient,log,claimDispatch,at=Date.now}={}){
 const p=await validateSingleD1Plan(planRaw,planDigest,at()),claim=claimOf(p);
 if(!authorityClient||typeof authorityClient.readCommittedAuthority!=='function'||!isNativeDoWriteLog(log)||typeof claimDispatch!=='function')fail();
 const slot=log.slot,b=slot.binding;
 if(slot.operation.type!=='named-batch'||!equal(slot.operation.batch,p.namedBatch)||b.ownerProvider!=='Cloudflare D1'||b.ownerEpoch!==claim.epoch||
  b.scope!==p.scope||b.operationId!==p.operationId||b.generation!==p.generation||b.authorityDigest!==p.authorityDigest||b.ownerResourceDigest!==sha(p.databaseId)||
  typeof slot.batchReceipt!=='function')fail();
 const native=atomic.d1(appBinding);
 const authority=async()=>{
  await validateSingleD1Plan(planRaw,planDigest,at());
  if(await authorityClient.readCommittedAuthority()!==p.authorityRaw)fail();
  return JSON.parse(p.authorityRaw);
 };
 const adapter=sqliteV3Fixture({namespace:claim.namespace,provider:'Cloudflare D1',runAtomic:native,readAuthority:authority,fixtureGeneration:p.generation,oneLineDDL:true,captureLimits:{maxRows:256,maxBytes:1048576,maxPages:8,maxMs:15000}});
 // Seed fixture strictly once, on empty DB. The test app row precedes trigger
 // installation, then exact native active receipt from independent DO state.
 async function seed(){
  await authority();
  const first=op("SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT IN ('_cf_KV','_cf_METADATA')) THEN 1 ELSE json_extract('not empty','$') END AS valid");
  const ddl=sqliteV3FixtureSchema('d1',{generationBound:true,oneLineDDL:true}),appDDL=ddl.slice(0,migration(schemaVersion,'d1').length),rest=ddl.slice(appDDL.length),r=receiptOf(claim);
  const batch=[first,...appDDL,statements('d1',TABLE).upsert(before(p.scope)),...rest,
   op('INSERT INTO '+ID+' VALUES(1,?,?)',[claim.namespace,'Cloudflare D1']),
   op('INSERT INTO '+GEN+' VALUES(1,?,?)',[claim.namespace,p.generation]),
   op("UPDATE "+GUARD+" SET epoch=CAST(? AS INTEGER),revision=100,phase='active',digest='' WHERE id=1",[claim.epoch]),
   op('INSERT INTO '+ACTIVE+' VALUES(1,?)',[JSON.stringify(r)])];
  if(batch.length>100)fail();await native(batch);
  if(!await adapter.verifyActiveSchema(claim)||!await adapter.verifyActiveDataFloor(claim,claim.checkpoint))fail();
  return noAck('synthetic_seed_verified',{checkpointDigest:claim.checkpoint.digest,tables:18});
 }
 async function accepted(){
  const first=await log.readSlot();if(first.state!=='intent'&&first.state!=='result')fail();
  const a=first.state==='result'?await log.confirmResult():await log.admit();
  if(a.state!=='intent'&&a.state!=='result')fail();slot.decodeIntent(a.intentHead);return a;
 }
 function nativeReceipt(a){return slot.batchReceipt(a.intentHead);}
 function receiptName(r){return 'single-d1-opaque-receipt:'+r.handle;}
 // Materializer stores only opaque handle + encrypted-result head, never
 // operation/scope/plaintext in receipt. The native app row itself is fictional.
 async function readback(a=undefined){
  await authority();a??=await accepted();const r=nativeReceipt(a);
  const [g,rr,rows]=await native([op('SELECT CAST(epoch AS TEXT) AS epoch,CAST(revision AS TEXT) AS revision,phase FROM '+GUARD+' WHERE id=1'),
    statements('d1',RECEIPTS).read({name:receiptName(r)}),statements('d1',TABLE).read({room:p.scope})]);
  if(g.length!==1||g[0].epoch!==claim.epoch||g[0].phase!=='active'||rows.length!==1)fail();
  if(g[0].revision==='100'&&rr.length===0&&equal(canonicalRow(TABLE,rows[0]),before(p.scope))){
   if(!await adapter.verifyActiveDataFloor(claim,claim.checkpoint))fail();return noAck('pending_fixture');
  }
  if(g[0].revision!==r.revision||rr.length!==1||!equal(canonicalRow(TABLE,rows[0]),after(p.scope)))fail();
  const envelope=JSON.parse(canonicalRow(RECEIPTS,rr[0]).data);
  if(!exact(envelope,['native','encryptedResult'])||!equal(envelope.native,r)||!equal(slot.decodeResult(envelope.encryptedResult,a.intentHead).nativeResult,r))fail();
  const digests={};
  for(const n of names){const v=n===TABLE?after(p.scope):n===RECEIPTS?canonicalRow(RECEIPTS,rr[0]):null;
   digests[n]=sha(JSON.stringify(v?[[JSON.stringify(n===TABLE?{room:p.scope}:{name:v.name}),sha(JSON.stringify(v))]]:[]));
  }
  const checkpoint={revision:r.revision,digest:sha(JSON.stringify([schemaVersion,digests])),schema:schemaVersion,tables:18};
  await authority();if(!await adapter.verifyActiveDataFloor(claim,checkpoint))fail();return noAck('native_commit_readback_verified',{nativeReceipt:r,encryptedResult:envelope.encryptedResult,revision:r.revision,checkpointDigest:checkpoint.digest,schemaTables:18,coverage:singleD1Coverage()});
 }
 async function apply(){
  await authority();const a=await accepted();const existing=await readback(a);if(existing.status!=='pending_fixture'||a.state!=='intent')fail();
  const r=nativeReceipt(a),name=receiptName(r),encryptedResult=slot.buildResult(a.intentHead,r);
  if(await claimDispatch({intentHeadDigest:a.intentHead.headDigest,operationHandle:r.handle,authorityDigest:p.authorityDigest})!==true)fail();
  await authority();if(!slot.current())fail();
  const guard=op("SELECT CASE WHEN EXISTS(SELECT 1 FROM "+ID+" WHERE id=1 AND namespace=?1 AND provider='Cloudflare D1') AND EXISTS(SELECT 1 FROM "+GEN+" WHERE id=1 AND namespace=?1 AND generation=?2) AND EXISTS(SELECT 1 FROM "+ACTIVE+" WHERE id=1 AND raw=?3) THEN 1 ELSE json_extract('identity mismatch','$') END AS valid",[claim.namespace,p.generation,JSON.stringify(receiptOf(claim))]);
  const one=op("SELECT CASE WHEN changes()=1 THEN 1 ELSE json_extract('zero CAS','$') END AS valid");
  const stored=canonicalJson(JSON.stringify({native:r,encryptedResult}));
  const wrapped=async batch=>{
   if(batch.length!==1||sha(JSON.stringify(batch.map(x=>x.sql)))!==p.namedBatch.statementDigest||!equal(batch.map(x=>x.params),p.namedBatch.parameters))fail();
   const fenced=guardedBatch({epoch:claim.epoch,expectedRevision:'100',runAtomic:async x=>(await native([guard,...x])).slice(1)});
   const out=await fenced([...batch,one,op('INSERT INTO '+RECEIPTS+'(name,data) VALUES(?,?)',[name,stored]),one]);
   return [out[0]];
  };
  await ops.operations('Cloudflare D1',wrapped).setListeningSettings(p.scope,after(p.scope).data,before(p.scope).data);
  return readback(a);
 }
 return Object.freeze({seed,apply,readback,productionEligible:false});
}
