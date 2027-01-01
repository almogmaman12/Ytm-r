// Strictly isolated bridge from the existing accepted typed-history global
// metric record to the dedicated native PostgreSQL attempt fixture. It
// constructs its own actual history decoder (not a caller-provided capture
// function), authenticates exact persisted encrypted request + reservation
// against the current accepted head, and rechecks at every native proof.
// No ordinary owner route, quorum/archive use, generic dispatch, or app ACK.
import {createHash} from 'node:crypto';
import {createIsolatedTypedHistory} from './cloud-typed-effect-history-fixture.mjs';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {isolatedMetricRequestBindingCodec,isolatedMetricPermission,isolatedMetricAttemptContract} from './cloud-journal-request-binding-fixture.mjs';
import {createIsolatedOpsMetricEffect} from './cloud-ops-metric-effect-fixture.mjs';
import {createNativeOpsMetricAttemptFixture} from './cloud-native-ops-metric-attempt-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const cmp=([a],[b])=>a<b?-1:a>b?1:0;
const packNative=d=>({...d,data:{...d.data,rows:[...d.data.rows].sort(cmp).map(([name,m])=>[name,[...m].sort(cmp)])}});
const semantic=h=>({sequence:h.sequence,decisionDigest:h.decisionDigest,proof:h.proof});
const fail=()=>Error('Metric accepted bridge unconfirmed');
// Reservation is deliberately a separate exact durable fixture record.
// No live authority is asserted by a local record or initial acceptance.
export function isolatedMetricBridgeReservation({bindingId,bindingCipher,record,nativeDecision,reservationId}={}){
 if(!hex(bindingId)||typeof bindingCipher!=='string'||!uuid(reservationId)||!record?.binding||record.binding.permission!==isolatedMetricPermission||
  record.binding.nativeAttemptContract!==isolatedMetricAttemptContract||!nativeDecision?.effect?.receipt||
  nativeDecision.applicationAck!==false||nativeDecision.authorityGranted!==false||nativeDecision.productionEligible!==false)throw fail();
 return Object.freeze({operationId:record.binding.operationId,reservationId,bindingId,bindingCipherDigest:sha(bindingCipher),
  commonDecisionDigest:record.decisionDigest,nativeDecisionDigest:sha(isolatedMetricAttemptContract+'\0'+JSON.stringify(packNative(nativeDecision))),
  receiptDigest:sha(JSON.stringify(nativeDecision.effect.receipt)),baseDigest:record.request.expectedHead.proof.digest,
  nativeCipherDigest:record.binding.nativeCipherDigest,predecessor:record.binding.predecessor});
}
export async function createIsolatedMetricAcceptedNativeBridge(options={}){
 if(!exact(options,['mode','historyConfig','seedRaw','store','verifyHead','verifyAdmission','verifyCapture','verifyMetricAdmission','operationId','acceptedHead','base','reservationId','readRequestBinding','readReservation','transaction','authorizeMetrics']))throw fail();
 const {mode,historyConfig,seedRaw,store,verifyHead,verifyAdmission,verifyCapture,verifyMetricAdmission,operationId,acceptedHead,base,reservationId,
  readRequestBinding,readReservation,transaction,authorizeMetrics}=options;
 if(mode!=='fixture-metric-native-bridge'||typeof verifyMetricAdmission!=='function'||!uuid(operationId)||!uuid(reservationId)||
  ![readRequestBinding,readReservation,transaction,authorizeMetrics].every(f=>typeof f==='function')||!historyConfig||!Buffer.isBuffer(historyConfig.key))throw fail();
 // Copy key and immutable request/head parameters. Never accept a custom
 // capture, native adapter, generic SQL request or caller-selected provider.
 const config={...copy({...historyConfig,key:undefined}),key:Buffer.from(historyConfig.key)},head=copy(acceptedHead);
 const history=createIsolatedTypedHistory({config,seedRaw,store,verifyHead,verifyAdmission,verifyCapture,verifyMetricAdmission});
 const codec=isolatedMetricRequestBindingCodec({mode:'fixture-metric',key:config.key,historyBinding:history.bindingDigest,scope:config.scope,owner:config.owner});
 const bindingId=codec.lookup(operationId);
 async function requestRow(){
  const row=await readRequestBinding(bindingId);
  if(!exact(row,['id','cipher'])||row.id!==bindingId||typeof row.cipher!=='string')throw fail();
  return {cipher:row.cipher,record:codec.open(operationId,row.cipher)};
 }
 const {cipher:bindingCipher,record}=await requestRow(),request=record.request;
 if(!eq(request.expectedHead.proof,{...config.baseProof})&&request.expectedHead.sequence==='0')throw fail();
 if(!exact(head,['sequence','decisionDigest','proof','recordDigest'])||head.sequence!==String(BigInt(request.expectedHead.sequence)+1n)||
  head.decisionDigest!==record.decisionDigest||!hex(head.recordDigest)||request.expectedHead.proof.digest!==base?.digest)throw fail();
 // Independent rederivation of both canonical common and native decision
 // from the exact same pinned predecessor, no equivalent plaintext/cipher
 // substitution or learned head from the currently available store.
 const effectConfig={namespace:config.namespace,generation:config.generation,scope:config.scope,owner:config.owner,epoch:config.epoch,
  baseProof:copy(request.expectedHead.proof),fixtureTime:request.time,key:Buffer.from(config.key)};
 const nativeEffect=createIsolatedOpsMetricEffect(effectConfig),native=nativeEffect.open(base,request.operation,record.nativeCipher);
 const registry=createIsolatedTypedEffectRegistry({namespace:config.namespace,generation:config.generation,scope:config.scope,owner:config.owner,epoch:config.epoch,
  head:semantic(request.expectedHead),fixtureTime:request.time,key:Buffer.from(config.key)});
 const common=registry.derive('ops-metric-refresh',base,request.operation);
 if(common.decisionDigest!==record.decisionDigest||!eq(common.proof,head.proof)||!eq(common.operation,native.operation)||
  !eq(common.nativeCursor,native.nativeCursor)||!eq(common.effect,native.effect)||!eq(common.proof,native.proof)||!eq(common.data,packNative(native).data))throw fail();
 const reservation=isolatedMetricBridgeReservation({bindingId,bindingCipher,record,nativeDecision:native,reservationId});
 const nativeBinding={contract:isolatedMetricAttemptContract,version:1,type:'ops-metric-refresh',operationId,
  decisionDigest:reservation.nativeDecisionDigest,reservationId,epoch:'1',scope:config.scope,owner:config.owner,
  baseCursor:native.nativeCursor.before,baseDigest:reservation.baseDigest,receiptDigest:reservation.receiptDigest,bindingDigest:nativeEffect.bindingDigest,
  cipherDigest:reservation.nativeCipherDigest,boot:request.operation.boot,day:request.operation.day,name:request.operation.name,expectedDigest:request.operation.expectedDigest};
 async function accepted(){
  // Read exact pinned encrypted binding and reservation before and after the
  // authenticated actual capture; an echo or process-local grant is not a
  // substitute for the retained record and full common typed prefix.
  const verifyRecords=async()=>{
   const current=await requestRow();
   const actual=await readReservation(operationId),fields=Object.keys(reservation);
   if(current.cipher!==bindingCipher||!eq(current.record,record)||!exact(actual,fields)||!fields.every(k=>actual[k]===reservation[k]))throw fail();
  };
  await verifyRecords();
  const captured=await history.captureMetricRequest(head,request);
  if(!exact(captured,['head','data','decisions','eligible','applicationAck','authorityGranted','productionEligible'])||
    captured.eligible!==false||captured.applicationAck!==false||captured.authorityGranted!==false||captured.productionEligible!==false||
    !eq(captured.head,head)||captured.data.digest!==common.proof.digest||captured.decisions.length!==Number(head.sequence)||
    !eq(captured.decisions.at(-1),common))throw fail();
  await verifyRecords();
 }
 await accepted();
 const nativeAttempt=createNativeOpsMetricAttemptFixture({mode:'fixture',transaction,effectConfig,base,operation:request.operation,
  cipher:record.nativeCipher,reservationId,authorizeMetrics,verifyAccepted:async binding=>{
   if(!eq(binding,nativeBinding))return {binding,verified:false};
   try{await accepted();return {binding,verified:true};}catch{return {binding,verified:false};}
  }});
 return Object.freeze({claim:nativeAttempt.claim,materialize:nativeAttempt.materialize,read:nativeAttempt.read,
  productionEligible:false,authorityGranted:false,applicationAck:false});
}
