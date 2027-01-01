'use strict';
// Bounded passive relay-wide observation. Retain only finite operation and
// outcome classes, never IDs, scopes, digests, payloads, credentials or logs.
const OPERATIONS=Object.freeze(['mark_read','cloud_warning','layout','ai_share_revoke']);
const OUTCOMES=Object.freeze(['verifiedReceiptReturned','capacityNonadmittedReturned','staleNonadmittedReturned','leaseBusyNonadmittedReturned',
 'pendingOrUnavailableReturned','currentStateOnlyReturned','capabilityGrantedReturned','capabilityUnavailableReturned','otherReturned']);
const LIMIT=1000000,GLOBAL_CAPACITY=512;
const exactTrue=value=>value===true;
const nativeProof=p=>p&&typeof p==='object'&&p.version===1&&p.independentAcceptance===false&&p.durableJournalAck===false;
const noDispatch=p=>nativeProof(p)&&p.mutationDispatched===false;
const hash=p=>typeof p==='string'&&/^[a-f0-9]{64}$/.test(p);
// Classify only a server-generated response which its existing authenticated
// route chose to send. This classifier makes no new receipt/authority proof.
function classify(kind,response){
 if(!response||typeof response!=='object')return null;
 const capability=kind.endsWith('_capability'),operation=capability?kind.slice(0,-11):kind;
 if(!OPERATIONS.includes(operation))return null;
 const data=response.data&&typeof response.data==='object'?response.data:response;
 if(capability){
  const grant=operation==='mark_read'?data.nativeAlertReceipt:operation==='cloud_warning'?data.nativeWarningReceipt:
   operation==='layout'?data.nativeLayoutBase:response.nativeShareRevokeReceipt;
  if(grant?.version===1&&grant.mode==='native_only')return [operation,'capabilityGrantedReturned'];
  if(grant?.version===1&&['unavailable','ordinary_explicit','ordinary_only'].includes(grant.mode)||
     operation==='layout'&&response.outcome==='pending_confirmation')return [operation,'capabilityUnavailableReturned'];
  return null;
 }
 const receipt=data.nativeReceipt;
 const matchesKind=operation==='ai_share_revoke'?receipt?.kind==='legacy-native-only-ai-share-revoke':
  receipt?.kind==='legacy-native-only'&&(operation==='mark_read'?!Object.hasOwn(receipt,'operation'):
   receipt.operation===(operation==='cloud_warning'?'cloud-warning':'phone-layout'));
 if(!response.error&&response.outcome===undefined&&nativeProof(receipt)&&receipt.verified===true&&matchesKind&&hash(receipt.receiptDigest))
  return [operation,'verifiedReceiptReturned'];
 if(response.outcome==='not_admitted_capacity'&&noDispatch(operation==='layout'?data.nativeNotAdmitted:data.nativeReceiptFull))
  return [operation,'capacityNonadmittedReturned'];
 if(['cloud_warning','layout'].includes(operation)&&response.outcome==='not_admitted_stale_predecessor'&&noDispatch(operation==='layout'?data.nativeNotAdmitted:data.nativeReceiptStale)||
    operation==='ai_share_revoke'&&response.outcome==='not_admitted_stale'&&noDispatch(data.nativeRevocationState)&&data.nativeRevocationState.receiptAbsent===true)
  return [operation,'staleNonadmittedReturned'];
 if(operation==='layout'&&response.outcome==='not_admitted_lease_busy'&&noDispatch(data.nativeNotAdmitted))
  return [operation,'leaseBusyNonadmittedReturned'];
 if(operation==='ai_share_revoke'&&response.outcome==='current_revoked'&&noDispatch(data.nativeRevocationState)&&
    data.nativeRevocationState.receiptAbsent===true&&data.nativeRevocationState.currentState==='revoked')
  return [operation,'currentStateOnlyReturned'];
 if(response.outcome==='pending_confirmation'&&!receipt)return [operation,'pendingOrUnavailableReturned'];
 return [operation,'otherReturned'];
}
function createNativeReceiptObservation(){
 const counters=Object.fromEntries(OPERATIONS.map(k=>[k,Object.fromEntries(OUTCOMES.map(v=>[v,0]))]));
 let saturated=false;
 function returned(kind,response){
  if(typeof kind!=='string')return;
  const observed=classify(kind,response);
  if(!observed)return;
  const [operation,outcome]=observed,row=counters[operation];
  if(row[outcome]>=LIMIT){saturated=true;return;}row[outcome]++;
 }
 function snapshot(capabilities={}){
  const operations=Object.fromEntries(OPERATIONS.map(operation=>{
   const c=capabilities?.[operation],enabled=exactTrue(c?.enabled),configured=enabled&&exactTrue(c?.configured),eligible=configured&&exactTrue(c?.eligible);
   return [operation,{enabled,configured,eligible,...counters[operation]}];
  }));
  return {format:'native_receipt_runtime_v1',mode:'process_local_owner_observation',unit:'outbound_relay_frames_accepted',
   resetOnRestart:true,globalReceiptCapacity:GLOBAL_CAPACITY,occupancyObserved:false,uniqueOperationsObserved:false,
   independentAcceptance:false,durableJournalAck:false,saturated,operations};
 }
 return Object.freeze({returned,snapshot});
}
module.exports={createNativeReceiptObservation};
