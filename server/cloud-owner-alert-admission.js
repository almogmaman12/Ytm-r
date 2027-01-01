'use strict';
// Actual relay request boundary for the closed mark-read operation.
// No automatic retry, raw SQL, provider selection, or legacy fallback once a
// request opts into the versioned journal protocol. No production V3
// authority/durable acceptance factory ships yet: enabled-without-capability
// remains unavailable. The separate isolated bridge exercises the existing
// V3 encrypted journal/native +1 receipt contract, never a live writer grant.
const {createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x,'utf8').digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const safe=status=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false});
const plain=x=>{const raw=JSON.stringify(x);if(typeof raw!=='string'||Buffer.byteLength(raw)>4096)throw Error('Invalid intent');return JSON.parse(raw);};
const isolatedBridges=new WeakSet();
function intentOf(value){
 const v=plain(value);
 if(!exact(v,['version','operationId','readAt','expectedDigest'])||v.version!==1||!uuid(v.operationId)||
    !Number.isSafeInteger(v.readAt)||v.readAt<=0||v.readAt>253402300739999||!hex(v.expectedDigest))throw Error('Invalid intent');
 return Object.freeze({version:1,operationId:v.operationId,readAt:v.readAt,expectedDigest:v.expectedDigest});
}
async function bounded(read,timeout=4000){
 let timer;const ctrl=new AbortController();
 try{return await Promise.race([Promise.resolve().then(()=>read({signal:ctrl.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>{ctrl.abort();reject(Error('Admission deadline'));},timeout);})]);}
 finally{clearTimeout(timer);ctrl.abort();}
}
function createOwnerAlertJournalRoute({policy='disabled',mode='relay',bridge=null}={}){
 // Any invalid non-default configuration fails closed rather than reverting
 // to legacy. Isolated adapters cannot be attached to the relay route.
 if(!['disabled','required'].includes(policy))policy='required';
 if(!['relay','isolated'].includes(mode)||bridge!==null&&(mode!=='isolated'||!isolatedBridges.has(bridge)))throw Error('Unqualified alert journal bridge');
 const handles=value=>policy==='required'||!!value&&typeof value==='object'&&Object.hasOwn(value,'journalIntent');
 async function dispatch(value,{scope,verifyOwner}={}){
  if(!handles(value))throw Error('Legacy intent outside journal route');
  let intent;
  try{
   if(!exact(value,['request','journalIntent'])||typeof value.request!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(value.request)||!hex(scope))return safe('invalid_request');
   intent=intentOf(value.journalIntent);
   if(typeof verifyOwner!=='function'||await verifyOwner()!==true)return safe('admission_unconfirmed');
  }catch{return safe('invalid_request');}
  if(policy!=='required'||!bridge)return safe('unavailable_unqualified');
  try{
   const result=await bridge.submit(intent,{scope,verifyOwner});
   // The current bridge is isolated; even a verified native fixture receipt
   // is only pending from the application's perspective. Never send prefs or
   // pretend a write was acknowledged to the phone.
   if(!result||result.applicationAck!==false||result.authorityGranted!==false||result.productionEligible!==false)return safe('pending_confirmation');
   return safe(['unavailable_unqualified','admission_unconfirmed','invalid_request','requires_conflict_resolution'].includes(result.status)?result.status:'pending_confirmation');
  }catch{return safe('pending_confirmation');}
 }
 return Object.freeze({handles,dispatch,productionEligible:false});
}
// Bind the exact accepted request to the existing V3 +1 encrypted journal
// codec. This is deliberately NOT cloud-journal-orchestration's old +3 model.
// The local fixture bridge needs an independently retained head callback and
// an explicit one-shot native attempt claim. It never appends a decision,
// changes a head, synthesizes acceptance, or clears an uncertain claim.
function createIsolatedV3AcceptedAlertBridge({mode,journal,readAccepted,readRetainedPin,claimAttempt,native}={}){
 if(mode!=='isolated'||journal?.productionEligible!==false||typeof journal.verify!=='function'||
    ![readAccepted,readRetainedPin,claimAttempt].every(f=>typeof f==='function')||
    native?.productionEligible!==false||typeof native.materializePreferenceFixture!=='function'||typeof native.readPreferenceReceiptFixture!=='function')
     throw Error('Unqualified isolated V3 alert bridge');
 const contract='v3-native-tx-predecided-alert-read-receipt-fixture-v1';
 if(journal.binding?.contract!==contract||!hex(journal.binding.scope)||!hex(journal.binding.owner)||!hex(journal.bindingDigest))throw Error('Invalid V3 binding');
 const binding=structuredClone(journal.binding),bindingDigest=journal.bindingDigest;
 const verify=journal.verify,materialize=native.materializePreferenceFixture,receipt=native.readPreferenceReceiptFixture;
 let busy=false;
 async function submit(intent,{scope,verifyOwner}){
  if(busy)return safe('pending_confirmation');busy=true;
  try{
   if(scope!==binding.scope||await verifyOwner()!==true)return safe('admission_unconfirmed');
   async function accepted(){
    const pin=structuredClone(await bounded(readRetainedPin));
    if(!exact(pin,['sequence','receipt','recordDigest','decisionDigest'])||!Number.isSafeInteger(pin.sequence)||pin.sequence<1||
       ![pin.receipt,pin.recordDigest,pin.decisionDigest].every(hex))throw Error('Accepted pin unavailable');
    const entries=await bounded(readAccepted),decision=verify(entries,pin);
    if(!eq(await bounded(readRetainedPin),pin)||!eq(decision.claim,binding.claim)||decision.contract!==contract||decision.bindingDigest!==bindingDigest||
       decision.operation.scope!==scope||decision.operation.owner!==binding.owner||
       decision.operation.operationId!==intent.operationId||decision.operation.readAt!==intent.readAt||
       decision.operation.expectedDigest!==intent.expectedDigest||!uuid(decision.operation.reservationId)||
       BigInt(decision.proof.revision)!==BigInt(decision.base.revision)+1n||
       decision.effect.receiptDigest!==sha(JSON.stringify(decision.effect.receipt)))throw Error('Accepted intent mismatch');
    return {pin,decision};
   }
   const a=await accepted(),d=a.decision;
   if(await verifyOwner()!==true)return safe('admission_unconfirmed');
   // A successful exact existing receipt is read back only. If the native
   // state is uncertain, never create a new request or send another effect.
   const query=()=>receipt(binding.claim,a.pin);
   const exactResult=(r,status)=>r&&r.status===status&&r.operationId===intent.operationId&&
      r.applicationAck===false&&r.authorityGranted===false&&r.productionEligible===false;
   const existing=await bounded(query);
   if(exactResult(existing,'committed_fixture'))return eq(existing.proof,d.proof)&&await verifyOwner()===true?safe('committed_fixture_verified'):safe('pending_confirmation');
   if(!exactResult(existing,'uncommitted_fixture')||!eq(existing.proof,d.base))return safe('pending_confirmation');
   // This callback stands for the separate durable one-use reservation.
   // Its exact reply is bound to the independently verified physical head.
   // It is a synthetic dependency here, not production durability.
   const claim=Object.freeze({contract,bindingDigest,operationId:intent.operationId,reservationId:d.operation.reservationId,
     decisionDigest:a.pin.decisionDigest,recordDigest:a.pin.recordDigest,scope,readAt:intent.readAt,expectedDigest:intent.expectedDigest});
   const grant=await bounded(ctx=>claimAttempt(claim,ctx));
   if(!exact(grant,['claim','firstAttempt'])||grant.firstAttempt!==true||!eq(grant.claim,claim))return safe('pending_confirmation');
   if(await verifyOwner()!==true||!eq(await accepted(),a))return safe('pending_confirmation');
   try{await bounded(()=>materialize(binding.claim,a.pin));}catch{/* may have committed: read receipt only */}
   const committed=await bounded(query);
   if(!exactResult(committed,'committed_fixture')||!eq(committed.proof,d.proof)||!eq(await accepted(),a)||await verifyOwner()!==true)return safe('pending_confirmation');
   return safe('committed_fixture_verified');
  }catch{return safe('pending_confirmation');}
  finally{busy=false;}
 }
 const bridge=Object.freeze({submit,productionEligible:false});isolatedBridges.add(bridge);return bridge;
}
module.exports={createOwnerAlertJournalRoute,createIsolatedV3AcceptedAlertBridge};
