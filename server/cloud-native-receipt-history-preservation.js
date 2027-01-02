'use strict';
// Explicit private current-epoch receipt preservation only. Existing hot
// records remain the only live dedupe keys. No independent publication,
// historical cross-epoch reconstruction, compaction, quota or app ACK.
const c=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {createNativeReceiptArchiveCodec,HOT_PREFIX,SEGMENT_PREFIX,MAX_ENTRIES,MAX_SEGMENT}=require('./cloud-native-receipt-archive-codec');
const {prepareReceiptHistory}=require('./cloud-native-receipt-history-candidate');
const fail=()=>Error('Native receipt preservation unconfirmed');
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const nameOK=x=>typeof x==='string'&&x.startsWith(HOT_PREFIX)&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.slice(HOT_PREFIX.length));
const equal=(a,b)=>canonicalJson(JSON.stringify(a))===canonicalJson(JSON.stringify(b));
const attempts=new WeakMap(),plans=new WeakMap();
const SLOT_PREFIX='native-receipt-history-v1:',MAX_SLOTS=16;
function namesOf(names){
 if(!Array.isArray(names)||!names.length||names.length>MAX_ENTRIES||Object.keys(names).length!==names.length||!Array.from(names).every(nameOK)||new Set(names).size!==names.length)throw fail();
 return Object.freeze([...names].sort());
}
function keys(receiptKey){
 if(typeof receiptKey!=='string')return null;
 const root=/^[a-f0-9]{64}$/.test(receiptKey)?Buffer.from(receiptKey,'hex'):/^[A-Za-z0-9+/]{43}=$/.test(receiptKey)?Buffer.from(receiptKey,'base64'):null;
 if(!root||root.length!==32||root.every(x=>x===0)||receiptKey!==root.toString('hex')&&receiptKey!==root.toString('base64'))return null;
 const namespace=c.createHmac('sha256',root).update('ytmr-legacy-native-receipt-history-namespace-v1').digest('hex');
 return Object.freeze({receiptKey,namespace,archiveKey:Buffer.from(c.hkdfSync('sha256',root,namespace,'ytmr-legacy-native-receipt-history-key-v1',32))});
}
function consumeCaptureAttempt(attempt){
 const a=attempts.get(attempt);if(!a||a.used||a.verifyOwner()!==true)throw fail();a.used=true;return a;
}
function planFor(captured,material,destinationDigest){
 if(!hex(destinationDigest)||!require('./cloud-native-receipt-history-extraction').isGuardedNativeReceiptHistory(captured))throw fail();
 const {candidate,checkpoint}=captured,s=candidate.segment,codec=createNativeReceiptArchiveCodec({key:material.archiveKey,namespace:material.namespace});
 const original=codec.openSegment(s.name,s.raw);
 if(!equal(original.checkpoint,checkpoint)||original.entriesDigest!==s.entriesDigest||original.pointerSetDigest!==s.pointerSetDigest||
  !equal(prepareReceiptHistory({...material,checkpoint,entries:original.entries}).evidence,candidate.evidence))throw fail();
 // The same exact source checkpoint and authenticated receipt plaintext
 // always name the same already existing backup slot, independent of a
 // fresh random AEAD nonce. Never replace an existing ciphertext.
 const slot=SLOT_PREFIX+sha(JSON.stringify([material.namespace,checkpoint,original.entriesDigest]));
 function verifyPayload(payload){
  if(typeof payload!=='string'||Buffer.byteLength(payload)>MAX_SEGMENT)throw fail();
  const raw=canonicalJson(payload);if(raw!==payload)throw fail();const segmentName=SEGMENT_PREFIX+sha(raw),opened=codec.openSegment(segmentName,raw);
  if(!equal(opened.checkpoint,checkpoint)||opened.entriesDigest!==original.entriesDigest||!equal(opened.entries,original.entries))throw fail();
  const inspected=prepareReceiptHistory({...material,checkpoint,entries:opened.entries});
  if(!equal(inspected.evidence,candidate.evidence))throw fail();
  return Object.freeze({segmentName,segmentDigest:sha(raw),receiptCount:opened.entries.length});
 }
 const plan=Object.freeze({slot,destinationDigest,payload:s.raw,verifyPayload});plans.set(plan,{checkpoint});return plan;
}
function isNativeReceiptPreservationPlan(plan){return plans.has(plan);}
function createLegacyReceiptHistoryPreserver({router,store,receiptKey,available=()=>false}={}){
 const material=keys(receiptKey),destinationDigest=require('./cloud-storage').nativeReceiptHistoryBackupIdentity(store);
 if(!material||!hex(destinationDigest)||!require('./cloud-router').isNativeReceiptHistorySource(router)||typeof available!=='function')return null;
 let flight=false;
 async function preserve(names,verifyOwner){
  if(flight||typeof verifyOwner!=='function'||verifyOwner()!==true||available()!==true||store.nativeReceiptHistoryAvailable()!==true)return Promise.reject(fail());
  const selected=namesOf(names);flight=true;
  try{
   const current=()=>verifyOwner()===true&&available()===true;
   const attempt=Object.freeze({});attempts.set(attempt,{...material,names:selected,verifyOwner:()=>current()&&store.nativeReceiptHistoryAvailable()===true,used:false});
   const captured=await router.captureNativeReceiptHistory(attempt);
   const sourceCurrent=()=>current()&&require('./cloud-native-receipt-history-extraction').isGuardedNativeReceiptCurrent(captured);
   if(!sourceCurrent())throw fail();
   const plan=planFor(captured,material,destinationDigest);
   const retained=await store.preserveNativeReceiptHistory(plan,sourceCurrent);
   if(!sourceCurrent()||!retained||retained.verified!==true||retained.slot!==plan.slot||!hex(retained.segmentDigest))throw fail();
   // The bytes are exact receipts from the verified capture epoch, not
   // a claim that the same epoch remains globally latest when the backup
   // commits. Even a successful copy may only be used as historical data.
   return Object.freeze({status:'encrypted_historical_capture_preserved',destination:'Supabase',receiptCount:retained.receiptCount,segmentDigest:retained.segmentDigest,
    preservedCopyVerified:true,historicalCaptureOnly:true,currentAtCaptureVerified:true,currentlyLatestVerified:false,
    independentRetentionVerified:false,publicationAuthorized:false,pruneAllowed:false,applicationAck:false,productionEligible:false});
  }catch{throw fail();}finally{flight=false;}
 }
 return Object.freeze({preserve,productionEligible:false});
}
module.exports={createLegacyReceiptHistoryPreserver,consumeCaptureAttempt,isNativeReceiptPreservationPlan,SLOT_PREFIX,MAX_SLOTS};
