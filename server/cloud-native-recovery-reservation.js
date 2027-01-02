'use strict';
// Exact opaque reservation contract for admission *before* an intent can
// logically commit. A local candidate is not a signed approval or DB proof.
const crypto=require('node:crypto');
const {nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol.js');
const {schemas,schemaVersion}=require('./cloud-portable.js');
const {isNativeAlertRecoverySlot,referenceEffect}=require('./cloud-native-alert-recovery-design.js');
const K='native-app-log-recovery-capacity-reservation-v1',MAX=9223372036854775807n;
const fields=['version','kind','operationHandle','operationCommitment','priorHead','baseCheckpoint','nativePredecessorEvidenceDigest','nativeReceiptCapacityEvidenceDigest','deterministicEffectCommitment','authorizationEvidenceDigest'];
const cpFields=['headIndex','headDigest','revision','digest','schema','tables'],headFields=['index','authorityDigest','headDigest'],proofFields=['version','kind','subjectDigest','issuedAt','expiresAt'];
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=MAX;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pick=(v,k)=>Object.fromEntries(k.map(n=>[n,v[n]]));
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const fail=()=>Error('Native recovery reservation unavailable');
function canonicalCheckpoint(cp,h){
 if(!exact(cp,cpFields)||!exact(h,headFields)||!dec(h.index)||h.index==='0'||!hex(h.authorityDigest)||!hex(h.headDigest)||cp.headIndex!==h.index||cp.headDigest!==h.headDigest||!dec(cp.revision)||!hex(cp.digest)||cp.schema!==schemaVersion||cp.tables!==Object.keys(schemas).length)throw fail();
 return freeze(pick(cp,cpFields));
}
function validateNativeRecoveryReservation(value,slot){
 if(!isNativeAlertRecoverySlot(slot)||!exact(value,fields)||value.version!==1||value.kind!==K||
    value.operationHandle!==slot.opaqueBinding.operationHandle||value.operationCommitment!==slot.opaqueBinding.operationCommitment||
    !['nativePredecessorEvidenceDigest','nativeReceiptCapacityEvidenceDigest','deterministicEffectCommitment','authorizationEvidenceDigest'].every(k=>hex(value[k]))||
    !same(value.priorHead,pick(slot.floor,headFields)))throw fail();
 return freeze({...pick(value,fields),priorHead:pick(value.priorHead,headFields),baseCheckpoint:canonicalCheckpoint(value.baseCheckpoint,value.priorHead)});
}
function nativeRecoveryReservationSubject({appPinDigest,authorityHeadDigest,grantSubjectDigest,reservation,slot}={}){
 if(!hex(appPinDigest)||!hex(authorityHeadDigest)||!isNativeAlertRecoverySlot(slot)||grantSubjectDigest!==slot.grantSubjectDigest)throw fail();
 return sha(JSON.stringify({kind:K,appPinDigest,authorityHeadDigest,grantSubjectDigest,reservation:validateNativeRecoveryReservation(reservation,slot)}));
}
function verifyNativeRecoveryReservationProof({slot,reservation,admissionProof,appPinDigest,authorityHeadDigest,verificationKey,at=Date.now(),historical=false}={}){
 const subject=nativeRecoveryReservationSubject({appPinDigest,authorityHeadDigest,grantSubjectDigest:slot?.grantSubjectDigest,reservation,slot});
 if(!exact(admissionProof,['body','signature'])||typeof admissionProof.body!=='string'||Buffer.byteLength(admissionProof.body)>4096||
    typeof admissionProof.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(admissionProof.signature)||typeof historical!=='boolean')throw fail();
 let body;try{body=JSON.parse(admissionProof.body);}catch{throw fail();}
 if(!exact(body,proofFields)||JSON.stringify(pick(body,proofFields))!==admissionProof.body||body.version!==1||body.kind!==K||body.subjectDigest!==subject||
    ![body.issuedAt,body.expiresAt,at].every(clock)||body.issuedAt>at||body.expiresAt<=body.issuedAt||body.expiresAt-body.issuedAt>300000||!historical&&at>=body.expiresAt)throw fail();
 try{const k=crypto.createPublicKey(verificationKey),sig=Buffer.from(admissionProof.signature,'base64url');
  if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==verificationKey||sha(k.export({type:'spki',format:'der'}))!==slot.verificationKeyDigest||
     sig.length!==64||sig.toString('base64url')!==admissionProof.signature||!crypto.verify(null,Buffer.from(admissionProof.body),k,sig))throw fail();
 }catch{throw fail();}
 return freeze({value:validateNativeRecoveryReservation(reservation,slot),subjectDigest:subject,proofDigest:sha(JSON.stringify(admissionProof))});
}
function secretFor(slot,key,label){
 if(!isNativeAlertRecoverySlot(slot)||nativeWriteLogKeyDigest(key)!==slot.binding.journalKeyDigest)throw fail();
 const secret=/^[0-9a-f]{64}$/.test(key)?Buffer.from(key,'hex'):Buffer.from(key,'base64');
 return crypto.hkdfSync('sha256',secret,Buffer.from(slot.binding.deploymentDigest,'hex'),label,32);
}
function opaque(slot,key,label,value){return crypto.createHmac('sha256',secretFor(slot,key,label)).update(JSON.stringify(value)).digest('hex');}
function nativeRecoveryEffectCommitment({slot,key,baseCheckpoint,priorPreferenceDigest,effectPreferenceDigest,appliedReadAt}={}){
 if(!isNativeAlertRecoverySlot(slot)||!(priorPreferenceDigest===null||hex(priorPreferenceDigest))||!hex(effectPreferenceDigest)||!Number.isSafeInteger(appliedReadAt)||appliedReadAt<slot?.binding.readAt||appliedReadAt>253402300739999)throw fail();
 const cp=canonicalCheckpoint(baseCheckpoint,pick(slot.floor,headFields));
 return opaque(slot,key,'ytmr-native-recovery-effect-commitment-v1',{version:1,operationHandle:slot.opaqueBinding.operationHandle,operationCommitment:slot.opaqueBinding.operationCommitment,
  priorHeadDigest:slot.floor.headDigest,baseCheckpoint:cp,priorPreferenceDigest,effectPreferenceDigest,appliedReadAt});
}
// Private reference computation on a real native observed predecessor.
// Only the qualified adapter calls this with its exact native evidence;
// no public route, boolean admission, signer or provider call.
function buildNativeRecoveryReservation({slot,key,baseCheckpoint,priorRaw,receiptCount,nativeGuardEvidence,authorizationEvidenceDigest}={}){
 if(!isNativeAlertRecoverySlot(slot)||!slot.current()||!Number.isSafeInteger(receiptCount)||receiptCount<0||receiptCount>=512||
    !hex(authorizationEvidenceDigest)||!nativeGuardEvidence||typeof nativeGuardEvidence!=='object')throw fail();
 const cp=canonicalCheckpoint(baseCheckpoint,pick(slot.floor,headFields)),effect=referenceEffect(slot.operation,priorRaw);
 const value={version:1,kind:K,operationHandle:slot.opaqueBinding.operationHandle,operationCommitment:slot.opaqueBinding.operationCommitment,
  priorHead:pick(slot.floor,headFields),baseCheckpoint:cp,
  nativePredecessorEvidenceDigest:opaque(slot,key,'ytmr-native-recovery-predecessor-evidence-v1',{version:1,baseCheckpoint:cp,guard:nativeGuardEvidence,priorPreferenceDigest:effect.priorPreferenceDigest}),
  nativeReceiptCapacityEvidenceDigest:opaque(slot,key,'ytmr-native-recovery-capacity-evidence-v1',{version:1,baseCheckpoint:cp,receiptCount,limit:512,receiptAbsent:true,operationHandle:slot.opaqueBinding.operationHandle}),
  deterministicEffectCommitment:nativeRecoveryEffectCommitment({slot,key,baseCheckpoint:cp,...effect}),authorizationEvidenceDigest};
 return validateNativeRecoveryReservation(value,slot);
}
module.exports={validateNativeRecoveryReservation,nativeRecoveryReservationSubject,verifyNativeRecoveryReservationProof,nativeRecoveryEffectCommitment,buildNativeRecoveryReservation};
