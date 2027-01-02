// Source-only deterministic named-operation plan and independently signed
// receipt trace verifier. No SQL, service invocation, secrets, network,
// provisioning, authority issuance, ACK or production routing.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {createFixedSyntheticOperations} from './cloud-d1-fixed-synthetic-operations.mjs';
import {singleSurvivorAcceptanceManifest as manifest,validateSingleSurvivorPlan,tableStorageMeasurementContract,validateTableStorageMeasurementEvidence,canonicalSingleSurvivorRecord as canonical,singleSurvivorRecordDigest as digest} from './cloud-single-survivor-certification.mjs';
import named from './cloud-named-dispatch.js';
import requestIdentity from './cloud-native-request-identity.js';
const sha=x=>createHash('sha256').update(x).digest('hex');
const fail=()=>Error('Sole-survivor named trace unconfirmed');
const ensure=x=>{if(!x)throw fail();};
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const decimal=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const same=(a,b)=>canonical(a)===canonical(b);
const plus=(x,n)=>{const v=String(BigInt(x)+BigInt(n));ensure(decimal(v));return v;};
const groups={
 activity:['appendActivity','pruneActivity','readActivity'],
 aiShares:['confirmShareAccess','createShare','failShareSync','heartbeatShare','listShares','readShare','readShareByHash','readShareForSync','readShareSnapshot','recordShareAccess','reconfigureShare','revokeShare','rotateShare','saveShareSnapshotIfCurrent'],
 cloudCalendar:['deleteCalendar','loadCalendar','loadNotificationKey','loadSubscriptions','readHostCalendarSnapshots','readHostPushSubscriptions','recordNotifications','saveCalendar','subscribe','unsubscribe'],
 cloudDevices:['importDevices','insertDevice','listDevices','lookupDevice','readHostDevices','renameDevice','revokeDevice','setDeviceAccess','setDeviceProfile'],
 companionBackup:['deleteCompanionBackup','getCompanionBackup','putCompanionBackup'],
 listening:['clearListening','exportListening','getListeningSettings','listListeningSettings','listeningStats','pruneListening','setListeningSettings','upsertListening'],
 ops:['flushOps','getOpsPreferences','loadPreferences','pruneOps','readEvents','readLatency','readOpsBreakdown','savePreferences','setOpsPreferences'],
 phoneLayout:['loadLayout','readLayoutLease','saveLayout','saveLayoutIfCurrent'],
 system:['flushSystem','measureTableStorage','pruneSystem','readConnections','readRelaySession','readRelaySessions','readUsageTotals','startRelay']
};
const byName=Object.fromEntries(Object.entries(groups).flatMap(([service,names])=>names.map(name=>[name,service])));
ensure(Object.keys(groups).length===9&&Object.values(groups).flat().length===68&&same(Object.keys(byName).sort(),[...named.methods].sort()));
const ingressGaps=Object.freeze({
 readHostCalendarSnapshots:'host_startup_only_not_http_ws_service',
 readHostDevices:'host_startup_only_not_http_ws_service',
 readHostPushSubscriptions:'host_startup_only_not_http_ws_service',
 readRelaySession:'no_direct_service_mapping_reviewed',
 readShareSnapshot:'no_direct_service_mapping_reviewed',
 recordShareAccess:'no_direct_service_mapping_reviewed',
 saveLayoutIfCurrent:'no_direct_service_mapping_reviewed'
});
const pinFields=['namespace','generation','authorityDigest','epoch','revision','index','headDigest','digest'];
const checkpointFields=['revision','index','headDigest','digest'];
const caps=Object.freeze({namedInvocations:68,nativeBatchesPerNamed:1,maxArgsBytes:32768,mutations:41,reads:27,planOnly:true});
const plans=new WeakMap();
function checkpoint(v){ensure(exact(v,checkpointFields)&&decimal(v.revision)&&decimal(v.index)&&v.index!=='0'&&hex(v.headDigest)&&hex(v.digest));return v;}
function initialPin(v){ensure(exact(v,pinFields)&&['namespace','generation','authorityDigest','headDigest','digest'].every(k=>hex(v[k]))&&['epoch','revision','index'].every(k=>decimal(v[k]))&&v.epoch!=='0'&&v.index!=='0'&&v.namespace!==v.generation);return freeze({...v});}
function uuidFrom(v){const b=Buffer.from(sha(canonical(v)).slice(0,32),'hex');b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=b.toString('hex');return [x.slice(0,8),x.slice(8,12),x.slice(12,16),x.slice(16,20),x.slice(20)].join('-');}
export function createSoleSurvivorNamedPlan({plan,pins,provider,initial,syntheticAdmissionDigest}={}){
 const qualified=validateSingleSurvivorPlan(plan,pins),scenario=qualified.scenarios.find(s=>s.provider===provider);
 ensure(scenario&&hex(syntheticAdmissionDigest));
 const p=initialPin(initial),fixed=createFixedSyntheticOperations({namespace:p.namespace,generation:p.generation});
 const binding={qualificationPlanDigest:pins.expectedPlanDigest,provider,resourceDigest:scenario.resources.appDatabase,authorityResourceDigest:scenario.resources.doObject,
  sourceTreeDigest:qualified.sourceTreeDigest,entrypointDigest:qualified.entrypointDigest,syntheticAdmissionDigest,initial:p};
 const steps=[];let revision=p.revision,index=p.index;
 for(const s of fixed.steps){
  const effect=manifest.operations[s.name],service=byName[s.name],storage=s.name==='measureTableStorage'?tableStorageMeasurementContract(provider):null;
  ensure(effect&&service&&(s.mode==='write'?effect==='write':effect==='read'));
  const argsDigest=requestIdentity.argsDigest(s.args),requestId=uuidFrom(['ytmr-sole-named-request-v1',binding,s.ordinal,s.name,argsDigest]);
  const expectedBefore={revision,index},expectedAfter={revision:effect==='write'?plus(revision,1):revision,index:effect==='write'?plus(index,2):index};
  const assertionDigest=digest(['ytmr-sole-named-assertion-v1',qualified.sourceTreeDigest,provider,s.ordinal,s.name,storage?storage.metric:'fixed_named_result']);
  const ingressGap=ingressGaps[s.name]??null;
  ensure(Buffer.byteLength(JSON.stringify(s.args))<=caps.maxArgsBytes);
  steps.push({ordinal:s.ordinal,name:s.name,serviceFamily:service,effect,requestId,argsDigest,assertionDigest,expectedBefore,expectedAfter,
   nativeBatches:1,tableStorageMeasurement:storage,ingressGap,scopeAuthorization:'independently_authenticated_exact_synthetic_request',
   journalAdmission:effect==='write'?'independent_durable_intent_native_receipt_terminal_result_before_ack':'read_only_verified_owner_no_write'});
  revision=expectedAfter.revision;index=expectedAfter.index;
 }
 ensure(steps.length===68&&new Set(steps.map(s=>s.requestId)).size===68&&steps.filter(s=>s.effect==='write').length===41);
 const data={version:2,kind:'isolated-sole-survivor-named-plan-v2',binding,caps,steps,appQuota:scenario.appQuota,authorityQuota:scenario.authorityQuota,
  windowStart:qualified.windowStart,windowEnd:qualified.windowEnd,
  plannedOperations:68,plannedNativeOperations:steps.filter(s=>s.nativeBatches===1).length,unconfirmedIngressOperations:steps.filter(s=>s.ingressGap).map(s=>s.name),
  exercisedOperations:0,executionAuthorized:false,productionEligible:false};
 const out=freeze({...data,planDigest:digest(data)});plans.set(out,fixed);return out;
}
// Expose exact fixed synthetic arguments only to trusted fixture code, never
// a user-selected method or arguments. No execution authority is conferred.
export function fixedNamedStep(plan,ordinal){
 const f=plans.get(plan),s=plan?.steps?.[ordinal-1];ensure(f&&Number.isSafeInteger(ordinal)&&s?.ordinal===ordinal);
 const step=f.steps[ordinal-1];
 ensure(requestIdentity.argsDigest(step.args)===s.argsDigest);
 return Object.freeze({name:s.name,args:step.args,requestId:s.requestId,verifyResult(value){
  if(s.name==='measureTableStorage'){
   if(s.tableStorageMeasurement.physicalCapabilityAvailable){
    ensure(exact(value,['supported','tables'])&&value.supported===true&&Array.isArray(value.tables)&&value.tables.length===1&&
     exact(value.tables[0],['name','bytes'])&&value.tables[0].name==='ytmr_devices_v1'&&decimal(value.tables[0].bytes)&&BigInt(value.tables[0].bytes)>0n);
   }else{
    // Actual explicitly admitted native logical registry result required.
    // Passive retained or legacy zero-native result cannot pass this step.
    ensure(exact(value,['supported','tables','physicalBytes','logicalStorage','productionEligible','applicationAck'])&&value.supported===false&&Array.isArray(value.tables)&&value.tables.length===0&&
     value.physicalBytes===null&&value.productionEligible===false&&value.applicationAck===false);
    const l=value.logicalStorage;
    ensure(exact(l,['status','metric','provider','source','observedAt','checkpointDigest','revision','nativeActionCompleted','physicalCapabilityAvailable','physicalBytes','quotaSource','hostedActionVerified','tables'])&&
     l.status==='completed_logical_only'&&l.metric===s.tableStorageMeasurement.metric&&l.provider===plan.binding.provider&&l.source==='isolated_native_bounded_read'&&Number.isSafeInteger(l.observedAt)&&
     l.observedAt>=plan.windowStart&&l.observedAt<=plan.windowEnd&&l.checkpointDigest===null&&l.revision===s.expectedBefore.revision&&l.nativeActionCompleted===true&&
     l.physicalCapabilityAvailable===false&&l.physicalBytes===null&&l.quotaSource===false&&l.hostedActionVerified===false&&Array.isArray(l.tables)&&l.tables.length===1);
    const t=l.tables[0];ensure(exact(t,['name','logicalBytes','quality','rowCount','physicalBytes'])&&t.name==='ytmr_devices_v1'&&decimal(t.logicalBytes)&&BigInt(t.logicalBytes)>0n&&
     t.quality==='exact_bounded_logical'&&Number.isSafeInteger(t.rowCount)&&t.rowCount>0&&t.rowCount<65&&t.physicalBytes===null);
   }
  }else step.check(value);
  return s.assertionDigest;
 }});
}
const key=(pem,d)=>{const k=createPublicKey(pem);ensure(k.type==='public'&&k.asymmetricKeyType==='ed25519'&&k.export({type:'spki',format:'pem'})===pem&&sha(k.export({type:'spki',format:'der'}))===d);return k;};
const obsFields=['ordinal','name','requestId','effectId','serviceFamily','source','entrypoint','argsDigest','assertionDigest','scopeReceiptDigest','nativeReceiptDigest','applicationReceiptDigest','journalReceiptDigest','nativeBatches','intentSequence','nativeSequence','terminalSequence','applicationSequence','before','after'];
const reportFields=['version','kind','source','planDigest','provider','resourceDigest','authorityResourceDigest','runId','runAttempt','startedAt','completedAt','issuedAt','expiresAt','scopeEvidenceDigest','steps'];
export function createSoleSurvivorNamedTraceVerifier({plan,expectedPlanDigest,verificationKey,verificationKeyDigest,clock=Date.now}={}){
 ensure(plans.has(plan)&&hex(expectedPlanDigest)&&plan.planDigest===expectedPlanDigest&&typeof clock==='function');
 const publicKey=key(verificationKey,verificationKeyDigest);
 function assess(envelope){
  try{
   ensure(exact(envelope,['body','signature'])&&typeof envelope.body==='string'&&Buffer.byteLength(envelope.body)<=256*1024&&typeof envelope.signature==='string');
   const signature=Buffer.from(envelope.signature,'base64url');ensure(signature.length===64&&signature.toString('base64url')===envelope.signature&&verify(null,Buffer.from(envelope.body),publicKey,signature));
   const r=JSON.parse(envelope.body),at=clock();ensure(canonical(r)===envelope.body&&exact(r,reportFields)&&r.version===1&&r.kind==='isolated-sole-survivor-named-trace-v1'&&r.source==='authenticated_hosted_independent_reviewer'&&
    r.planDigest===expectedPlanDigest&&r.provider===plan.binding.provider&&r.resourceDigest===plan.binding.resourceDigest&&r.authorityResourceDigest===plan.binding.authorityResourceDigest&&
    typeof r.runId==='string'&&/^[1-9][0-9]{0,19}$/.test(r.runId)&&r.runAttempt===1&&[r.startedAt,r.completedAt,r.issuedAt,r.expiresAt,at].every(Number.isSafeInteger)&&
    r.startedAt>=plan.windowStart&&r.completedAt>=r.startedAt&&r.completedAt<=plan.windowEnd&&r.issuedAt>=r.completedAt&&r.issuedAt<=at&&at<r.expiresAt&&r.expiresAt-r.completedAt<=7*86400000&&hex(r.scopeEvidenceDigest)&&
    Array.isArray(r.steps)&&r.steps.length<=68);
   let prior=Object.fromEntries(checkpointFields.map(k=>[k,plan.binding.initial[k]])),last=0;
   const receipts=new Set([r.scopeEvidenceDigest]),effects=new Set(),covered=[],families=new Set(),writeCount={value:0};
   const add=d=>{ensure(hex(d)&&!receipts.has(d));receipts.add(d);};
   const sequence=n=>{ensure(Number.isSafeInteger(n)&&n>last);last=n;};
   for(let i=0;i<r.steps.length;i++){
    const o=r.steps[i],s=plan.steps[i];
    // Unsupported zero-batch or passive results never count. The exact
    // approved SQLite logical action now requires actual native evidence.
    // Current reviewed ingress gaps still require mapping review.
    ensure(s.nativeBatches===1&&s.ingressGap===null&&exact(o,s.name==='measureTableStorage'?[...obsFields,'measurement']:obsFields)&&o.ordinal===s.ordinal&&o.name===s.name&&o.requestId===s.requestId&&o.serviceFamily===s.serviceFamily&&
     o.source==='actual_relay_service_named_dispatch'&&o.entrypoint===manifest.entrypoint&&o.argsDigest===s.argsDigest&&o.assertionDigest===s.assertionDigest&&o.nativeBatches===1&&
     same(checkpoint(o.before),prior)&&o.before.revision===s.expectedBefore.revision&&o.before.index===s.expectedBefore.index&&
     checkpoint(o.after)&&o.after.revision===s.expectedAfter.revision&&o.after.index===s.expectedAfter.index);
    for(const field of ['scopeReceiptDigest','nativeReceiptDigest','applicationReceiptDigest'])add(o[field]);
    if(s.name==='measureTableStorage'){ensure(validateTableStorageMeasurementEvidence(plan.binding.provider,o.measurement));add(o.measurement.measurementReceiptDigest);add(o.measurement.meterReservationReceiptDigest);}
    if(s.effect==='write'){
     ensure(uuid(o.effectId)&&!effects.has(o.effectId)&&o.effectId!==o.requestId&&o.after.headDigest!==o.before.headDigest);
     effects.add(o.effectId);add(o.journalReceiptDigest);
     sequence(o.intentSequence);sequence(o.nativeSequence);sequence(o.terminalSequence);sequence(o.applicationSequence);writeCount.value++;
    }else{
     ensure(o.effectId===null&&o.journalReceiptDigest===null&&o.intentSequence===null&&o.terminalSequence===null&&same(o.before,o.after));
     sequence(o.nativeSequence);sequence(o.applicationSequence);
    }
    prior=o.after;covered.push(o.name);families.add(o.serviceFamily);
   }
   // A prefix is a count of independently reviewed named dispatch evidence,
   // not service qualification, full cloud certification, or production ACK.
   const next=plan.steps[covered.length]??null;
   return freeze({status:covered.length===68?'complete_named_trace_only':'partial_named_trace',coveredOperations:covered.length,coveredWrites:writeCount.value,coveredReads:covered.length-writeCount.value,
    covered,observedServiceFamilies:[...families].sort(),next:next?{name:next.name,ingressGap:next.ingressGap,nativeBatches:next.nativeBatches}:null,finalCheckpoint:prior,
    hostedSingleSurvivorCertified:false,productionEligible:false,authorityGranted:false,applicationAck:false});
  }catch{return Object.freeze({status:'blocked',coveredOperations:0,hostedSingleSurvivorCertified:false,productionEligible:false,authorityGranted:false,applicationAck:false});}
 }
 return Object.freeze({assess,productionEligible:false});
}
