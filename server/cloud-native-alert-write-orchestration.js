'use strict';
// Real staged integration seam through the existing actual legacy native
// alert adapter and actual append-only PG mirror or native DO application
// log transport. No production v3 materialization adapter or absolute
// physical commit deadline is established here. This file is NOT attached to server.js,
// does not create/seed resources, elect or authorize an owner, or ACK users.
const {isNativeAlertReceipts}=require('./cloud-native-alert-receipt');
const {isNativePgWriteLog,nativePgWriteLogAdmission}=require('./cloud-pg-native-write-log');
const {isNativeDoWriteLog,nativeDoWriteLogAdmission}=require('./cloud-native-do-write-log');
const unavailable=()=>Error('Native staged alert journal unavailable');
function createNativeAlertWriteOrchestration({log,nativeAlertReceipts}={}){
 const doLog=isNativeDoWriteLog(log);
 if(!(doLog||isNativePgWriteLog(log))||!isNativeAlertReceipts(nativeAlertReceipts))throw unavailable();
 const slot=log.slot;
 let tail=Promise.resolve();
 const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 const outcome=(status,extra={})=>Object.freeze({status,mode:doLog?'staged_native_do_app_log':'staged_native_pg_mirror_only',...extra,
   productionEligible:false,authorityGranted:false,applicationAck:false,independentAuthorityActivated:false,independentDurableLogConfirmed:false});
 // The result is evidence only. No raw preferences, scope, operation
 // payload, receipt ciphertext or key escapes to a public route.
 async function submit({verifyOwner}={}){
  if(typeof verifyOwner!=='function')return outcome('unavailable');
  return serial(async()=>{
   try{
    if(await verifyOwner()!==true)return outcome('unavailable');
    const admitted=await log.admit();
    if(await verifyOwner()!==true)return outcome('unavailable');
    if(admitted.state==='result'){
     slot.decodeResult(admitted.resultHead,admitted.intentHead);
     return outcome(doLog?'historical_do_result_verified':'historical_mirror_result_verified',{intentHeadDigest:admitted.intentHead.headDigest,resultHeadDigest:admitted.resultHead.headDigest});
    }
    const a=doLog?nativeDoWriteLogAdmission(admitted.admission):nativePgWriteLogAdmission(admitted.admission);
    if(!a||(doLog?a.log:a.mirror)!==log||a.slot!==slot||!slot.current())return outcome('unavailable');
    // This method checks the exact staged receipt domain, resource, owner
    // epoch and signed grant before native mutation, and on native readback.
    // A normal older receipt with the UUID can never be relabelled.
    const native=await nativeAlertReceipts.applyRetainedIntent(admitted.admission,{verifyOwner});
    if(await verifyOwner()!==true||!slot.current())return outcome('pending_confirmation',{intentHeadDigest:admitted.intentHead.headDigest});
    const committed=await log.finalize(admitted.admission,{receipt:native.nativeReceipt,evidence:native.nativeEvidence});
    slot.decodeResult(committed.resultHead,committed.intentHead);
    if(await verifyOwner()!==true)return outcome('pending_confirmation');
    return outcome(doLog?'staged_do_intent_and_native_result_verified':'staged_mirror_intent_and_native_result_verified',{intentHeadDigest:committed.intentHead.headDigest,resultHeadDigest:committed.resultHead.headDigest});
   }catch{return outcome('pending_confirmation');}
  });
 }
 return Object.freeze({submit,productionEligible:false,authorityGranted:false,applicationAck:false});
}
module.exports={createNativeAlertWriteOrchestration};
