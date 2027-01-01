'use strict';
// Closed warning enable command boundary, separate from alert-read and all
// general preferences. Explicit versioned intent or required policy never
// falls back to legacy; no production qualified V3 provider bridge ships.
const {createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x,'utf8').digest('hex');
const categories=Object.freeze(['quota','provider','sync','routing','backup']);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const safe=status=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false});
const isolatedBridges=new WeakSet();
function intentOf(value){
 const text=JSON.stringify(value);
 if(typeof text!=='string'||Buffer.byteLength(text)>1024)throw Error('Invalid warning intent');
 const v=JSON.parse(text);
 if(!exact(v,['version','type','operationId','at','expectedDigest','category'])||v.version!==1||v.type!=='cloud-warning-enable'||
    !uuid(v.operationId)||!Number.isSafeInteger(v.at)||v.at<=0||v.at>253402300739999||!hex(v.expectedDigest)||!categories.includes(v.category))
   throw Error('Invalid warning intent');
 return Object.freeze(v);
}
async function bounded(fn,timeout=4000){
 const ctrl=new AbortController();let timer;
 try{return await Promise.race([Promise.resolve().then(()=>fn({signal:ctrl.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>{ctrl.abort();reject(Error('Warning admission deadline'));},timeout);})]);}
 finally{clearTimeout(timer);ctrl.abort();}
}
function createOwnerWarningJournalRoute({policy='disabled',mode='relay',bridge=null}={}){
 if(!['disabled','required'].includes(policy))policy='required';
 if(!['relay','isolated'].includes(mode)||bridge!==null&&(mode!=='isolated'||!isolatedBridges.has(bridge)))throw Error('Unqualified warning bridge');
 // In required mode all preference requests are intercepted, including
 // multi-category/disabling/malformed actions. Never reinterpret a broad
 // or unsafe mutation as the narrow enable effect.
 const handles=value=>!!value&&typeof value==='object'&&(Object.hasOwn(value,'journalIntent')||policy==='required'&&value.action==='preferences');
 async function dispatch(value,{scope,verifyOwner}={}){
  if(!handles(value))throw Error('Legacy preference outside warning journal route');
  let intent;
  try{
   if(!exact(value,['request','live','action','preferences','journalIntent'])||typeof value.request!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(value.request)||
      value.live!==false||value.action!=='preferences'||!hex(scope))return safe('invalid_request');
   intent=intentOf(value.journalIntent);
   if(!exact(value.preferences,[intent.category])||value.preferences[intent.category]!==true)return safe('invalid_request');
   if(typeof verifyOwner!=='function'||await verifyOwner()!==true)return safe('admission_unconfirmed');
  }catch{return safe('invalid_request');}
  if(policy!=='required'||!bridge)return safe('unavailable_unqualified');
  try{
   const r=await bridge.submit(intent,{scope,verifyOwner});
   if(!r||r.applicationAck!==false||r.authorityGranted!==false||r.productionEligible!==false)return safe('pending_confirmation');
   // Even a successful isolated receipt cannot be advertised to the phone.
   return safe(['invalid_request','unavailable_unqualified','admission_unconfirmed','requires_conflict_resolution'].includes(r.status)?r.status:'pending_confirmation');
  }catch{return safe('pending_confirmation');}
 }
 return Object.freeze({handles,dispatch,productionEligible:false});
}
// Existing mixed V3 +1 accepted preference codec only. No generic
// preferences, old legacy +3 decisions, or alert-only binding.
function createIsolatedV3AcceptedWarningBridge({mode,journal,readAccepted,readRetainedPin,claimAttempt,native}={}){
 const contract='v3-native-tx-predecided-mixed-preferences-receipt-fixture-v1';
 if(mode!=='isolated'||journal?.productionEligible!==false||journal.binding?.contract!==contract||
    !hex(journal.binding.scope)||!hex(journal.binding.owner)||!hex(journal.bindingDigest)||typeof journal.verify!=='function'||
    ![readAccepted,readRetainedPin,claimAttempt].every(f=>typeof f==='function')||
    native?.productionEligible!==false||typeof native.materializePreferenceFixture!=='function'||typeof native.readPreferenceReceiptFixture!=='function')
   throw Error('Unqualified isolated V3 warning bridge');
 const binding=structuredClone(journal.binding),digest=journal.bindingDigest;
 const verify=journal.verify,materialize=native.materializePreferenceFixture,receipt=native.readPreferenceReceiptFixture;
 let busy=false;
 async function submit(intent,{scope,verifyOwner}){
  if(busy)return safe('pending_confirmation');busy=true;
  try{
   if(scope!==binding.scope||await verifyOwner()!==true)return safe('admission_unconfirmed');
   async function accepted(){
    const pin=structuredClone(await bounded(readRetainedPin));
    if(!exact(pin,['sequence','receipt','recordDigest','decisionDigest'])||!Number.isSafeInteger(pin.sequence)||pin.sequence<1||![pin.receipt,pin.recordDigest,pin.decisionDigest].every(hex))
      throw Error('Accepted warning pin unavailable');
    const d=verify(await bounded(readAccepted),pin),op=d.operation;
    if(!eq(await bounded(readRetainedPin),pin)||!eq(d.claim,binding.claim)||d.contract!==contract||d.bindingDigest!==digest||
       op.type!=='cloud-warning-enable'||op.scope!==scope||op.owner!==binding.owner||op.operationId!==intent.operationId||
       op.category!==intent.category||op.enabled!==true||op.at!==intent.at||op.expectedDigest!==intent.expectedDigest||!uuid(op.reservationId)||
       BigInt(d.proof.revision)!==BigInt(d.base.revision)+1n||d.effect.receiptDigest!==sha(JSON.stringify(d.effect.receipt)))throw Error('Accepted warning mismatch');
    return {pin,d};
   }
   const a=await accepted(),d=a.d;
   if(await verifyOwner()!==true)return safe('admission_unconfirmed');
   const query=()=>receipt(binding.claim,a.pin);
   const matched=(r,status)=>r&&r.status===status&&r.operationId===intent.operationId&&r.applicationAck===false&&r.authorityGranted===false&&r.productionEligible===false;
   const existing=await bounded(query);
   if(matched(existing,'committed_fixture'))return eq(existing.proof,d.proof)&&await verifyOwner()===true?safe('committed_fixture_verified'):safe('pending_confirmation');
   if(!matched(existing,'uncommitted_fixture')||!eq(existing.proof,d.base))return safe('pending_confirmation');
   const claim=Object.freeze({contract,bindingDigest:digest,operationId:intent.operationId,reservationId:d.operation.reservationId,
     decisionDigest:a.pin.decisionDigest,recordDigest:a.pin.recordDigest,scope,category:intent.category,at:intent.at,expectedDigest:intent.expectedDigest});
   const grant=await bounded(ctx=>claimAttempt(claim,ctx));
   if(!exact(grant,['claim','firstAttempt'])||grant.firstAttempt!==true||!eq(grant.claim,claim)||await verifyOwner()!==true||!eq(await accepted(),a))
      return safe('pending_confirmation');
   try{await bounded(()=>materialize(binding.claim,a.pin));}catch{/* unknown commit: read receipt only, never replay */}
   const committed=await bounded(query);
   if(!matched(committed,'committed_fixture')||!eq(committed.proof,d.proof)||!eq(await accepted(),a)||await verifyOwner()!==true)return safe('pending_confirmation');
   return safe('committed_fixture_verified');
  }catch{return safe('pending_confirmation');}
  finally{busy=false;}
 }
 const bridge=Object.freeze({submit,productionEligible:false});isolatedBridges.add(bridge);return bridge;
}
module.exports={createOwnerWarningJournalRoute,createIsolatedV3AcceptedWarningBridge};
