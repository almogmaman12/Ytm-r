'use strict';
// Reference contract shared only by the staged native recovery adapter.
// Not imported by any live router, DO, or production entry. Structural/signed grant validation and deterministic
// mark-read reference plan are NOT checkpoint, fence, native commit or ACK
// evidence. Do not use this module to activate or materialize an owner.
const crypto=require('node:crypto');
const {canonicalJson,schemas,schemaVersion}=require('./cloud-portable.js');
const {isNativeWriteLogSlot,nativeWriteLogDoHead,nativeWriteLogNamespace}=require('./cloud-native-write-log-protocol.js');
const owners=['Neon','Supabase','Cloudflare D1','Turso'],MAX=9223372036854775807n,MAX_PREF=65536;
const fields=['version','deploymentDigest','generation','journalResourceDigest','journalKeyDigest','operationHandle','operationCommitment','originalGrantSubjectDigest','originalAuthorityDigest','originalOwnerProvider','originalOwnerResourceDigest','originalOwnerEpoch','priorHead','intentHead','from','source','target','oldFenceEvidenceDigest','transitionEvidenceDigest','recoveryMarkerDigest'];
const headFields=['index','authorityDigest','headDigest'];
const fromFields=['kind','provider','resourceDigest','epoch','authorityDigest','authorityHeadDigest','recoveryMarkerDigest'];
const sourceFields=['provider','resourceDigest','checkpoint','guardEvidenceDigest'];
const checkpointFields=['headIndex','headDigest','revision','digest','schema','tables'];
const targetFields=['provider','resourceDigest','epoch','authorityDigest'];
const proofFields=['version','kind','subjectDigest','issuedAt','expiresAt'];
const outerFields=['version','kind','namespace','generation','index','authorityDigest','priorHeadDigest','recoverySubjectDigest','ciphertext'];
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const pos=x=>dec(x)&&x!=='0';
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=()=>Error('Native recovery reference unconfirmed');
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const pick=(v,k)=>Object.fromEntries(k.map(n=>[n,v[n]]));
const meta=h=>pick(h,headFields);
// Named batches and SQL-quorum slots now share the public slot brand, but
// the prior alert-only recovery grant and receipt domain must never accept
// them. Restrict all native admission boundaries before touching providers.
const isNativeAlertRecoverySlot=slot=>isNativeWriteLogSlot(slot)&&!!slot.opaqueBinding&&
 slot.binding.journalDomain==='Cloudflare DO'&&slot.operation.version===1&&slot.operation.type==='alert-mark-read';
const safeMeta=x=>{if(!exact(x,headFields)||!pos(x.index)||!hex(x.authorityDigest)||!hex(x.headDigest))throw fail();return meta(x);};
const safeOwner=(x,keys)=>exact(x,keys)&&owners.includes(x.provider)&&hex(x.resourceDigest)&&pos(x.epoch)&&hex(x.authorityDigest);
// A marker is the retained target_ready authority history record, not the
// later active wrapper containing the signed grant (no circular hash).
function nativeRecoveryAuthorityDigest(marker,target){
 if(!hex(marker)||!target||!owners.includes(target.provider)||!hex(target.resourceDigest)||!pos(target.epoch))throw fail();
 return sha(JSON.stringify(['ytmr-native-recovery-authority-v1',marker,target.provider,target.resourceDigest,target.epoch]));
}
// A frozen, not-yet-ready target only reserves an epoch. It has no
// authority grant and no target-ready marker. The reserved ID cannot be
// confused with an ACTIVE/recovery-ready authority ID.
function nativeRecoveryUnreadyReservationId(frozenDigest,target){
 if(!hex(frozenDigest)||!target||!owners.includes(target.provider)||!hex(target.resourceDigest)||!pos(target.epoch))throw fail();
 return sha(JSON.stringify(['ytmr-native-recovery-unready-reservation-v1',frozenDigest,target.provider,target.resourceDigest,target.epoch]));
}
function nativeRecoveryBinding(input){
 if(!exact(input,fields)||input.version!==1||!['deploymentDigest','generation','journalResourceDigest','journalKeyDigest','operationHandle','operationCommitment','originalGrantSubjectDigest','originalAuthorityDigest','originalOwnerResourceDigest','oldFenceEvidenceDigest','transitionEvidenceDigest','recoveryMarkerDigest'].every(k=>hex(input[k]))||
    !owners.includes(input.originalOwnerProvider)||!pos(input.originalOwnerEpoch)||
    nativeWriteLogNamespace(input.deploymentDigest)===input.generation)throw fail();
 const prior=safeMeta(input.priorHead),intent=safeMeta(input.intentHead),from=input.from,source=input.source,target=input.target;
 if(BigInt(intent.index)!==BigInt(prior.index)+1n||BigInt(intent.index)>=MAX||intent.authorityDigest!==input.originalAuthorityDigest||
    !safeOwner(from,fromFields)||!['normal_active','recovery_ready_or_active','recovery_unready_reserved'].includes(from.kind)||!hex(from.authorityHeadDigest)||!safeOwner(target,targetFields)||!exact(source,sourceFields)||!owners.includes(source.provider)||!hex(source.resourceDigest)||!hex(source.guardEvidenceDigest)||!exact(source.checkpoint,checkpointFields))throw fail();
 const c=source.checkpoint;
 if(c.headIndex!==prior.index||c.headDigest!==prior.headDigest||!dec(c.revision)||!hex(c.digest)||c.schema!==schemaVersion||c.tables!==Object.keys(schemas).length||
    source.provider!==target.provider||source.resourceDigest!==target.resourceDigest||
    target.provider===from.provider||target.resourceDigest===from.resourceDigest||target.resourceDigest===input.journalResourceDigest||
    from.resourceDigest===input.journalResourceDigest||input.originalOwnerResourceDigest===input.journalResourceDigest||
    BigInt(target.epoch)!==BigInt(from.epoch)+1n||BigInt(from.epoch)<BigInt(input.originalOwnerEpoch)||
    target.authorityDigest===from.authorityDigest||target.authorityDigest!==nativeRecoveryAuthorityDigest(input.recoveryMarkerDigest,target))throw fail();
 if(from.kind==='normal_active'){
  if(from.recoveryMarkerDigest!==null||from.provider!==input.originalOwnerProvider||from.resourceDigest!==input.originalOwnerResourceDigest||from.epoch!==input.originalOwnerEpoch||from.authorityDigest!==input.originalAuthorityDigest)throw fail();
 }else{
  if(!hex(from.recoveryMarkerDigest)||from.recoveryMarkerDigest===input.recoveryMarkerDigest||BigInt(from.epoch)<=BigInt(input.originalOwnerEpoch))throw fail();
  if(from.kind==='recovery_ready_or_active'){
   if(from.authorityDigest!==nativeRecoveryAuthorityDigest(from.recoveryMarkerDigest,from))throw fail();
  }else if(from.authorityHeadDigest!==from.recoveryMarkerDigest||
           from.authorityDigest!==nativeRecoveryUnreadyReservationId(from.recoveryMarkerDigest,from))throw fail();
 }
 return freeze({...pick(input,fields),priorHead:prior,intentHead:intent,from:pick(from,fromFields),
  source:{provider:source.provider,resourceDigest:source.resourceDigest,checkpoint:pick(c,checkpointFields),guardEvidenceDigest:source.guardEvidenceDigest},
  target:pick(target,targetFields)});
}
function nativeWriteLogRecoveryGrantSubject(input){
 const b=nativeRecoveryBinding(input);
 return sha(JSON.stringify({kind:'native-alert-write-recovery-grant-v1',binding:b}));
}
function canonical(raw,max=16384){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let v;try{v=JSON.parse(raw);}catch{throw fail();}
 if(JSON.stringify(v)!==raw)throw fail();return v;
}
function verifiedRecoveryGrant(envelope,verificationKey,digest,subject,acceptedAt,at){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)||!hex(digest))throw fail();
 const v=canonical(envelope.body,4096),sig=Buffer.from(envelope.signature,'base64url');
 if(!exact(v,proofFields)||JSON.stringify(pick(v,proofFields))!==envelope.body||v.version!==1||v.kind!=='native-alert-write-recovery-grant-v1'||v.subjectDigest!==subject||
    ![v.issuedAt,v.expiresAt,at].every(clock)||v.issuedAt<acceptedAt||v.issuedAt>at||at>=v.expiresAt||v.expiresAt-v.issuedAt>300000)throw fail();
 try{const key=crypto.createPublicKey(verificationKey);
  if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==verificationKey||sha(key.export({type:'spki',format:'der'}))!==digest||
     sig.length!==64||sig.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(envelope.body),key,sig))throw fail();
 }catch{throw fail();}
 return freeze(v);
}
// The historic original intent is verified, not rewritten. Its grant may be
// expired, but it cannot be used to authorize a new native execution.
function originalIntent(originalSlot,intentHead,recoveryBinding){
 if(!isNativeAlertRecoverySlot(originalSlot))throw fail();
 const b=nativeRecoveryBinding(recoveryBinding),old=originalSlot.opaqueBinding,head=originalSlot.validateHead(intentHead),intent=originalSlot.decodeIntent(head);
 if(!['deploymentDigest','generation','journalResourceDigest','journalKeyDigest','operationHandle','operationCommitment'].every(k=>b[k]===old[k])||
    b.originalAuthorityDigest!==old.authorityDigest||b.originalOwnerProvider!==old.ownerProvider||b.originalOwnerResourceDigest!==old.ownerResourceDigest||b.originalOwnerEpoch!==old.ownerEpoch||
    b.originalGrantSubjectDigest!==originalSlot.grantSubjectDigest||!same(b.priorHead,meta(originalSlot.floor))||!same(b.intentHead,meta(head)))throw fail();
 return {b,head,intent};
}
function parsePreference(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_PREF)throw fail();
 const {fields}=require('./cloud-preference-document.js').preferenceDocument(raw);
 const readAt=fields.has('readAt')?JSON.parse(fields.get('readAt')):0;
 if(!clock(readAt))throw fail();return {fields,readAt};
}
// Reference effect matches existing deterministic semantics under a verified
// predecessor: original readAt <= acceptedAt <= recovery grant issue time,
// so there is no time-dependent clamp to a new wall clock.
function referenceEffect(operation,priorRaw){
 if(!exact(operation,['version','type','scope','operationId','readAt','acceptedAt'])||
    operation.version!==1||operation.type!=='alert-mark-read'||!hex(operation.scope)||
    typeof operation.operationId!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(operation.operationId)||
    !clock(operation.readAt)||!clock(operation.acceptedAt)||operation.readAt>operation.acceptedAt)throw fail();
 const p=priorRaw===null?{fields:new Map([['push','false'],['documents','true'],['calendar','true']]),readAt:0}:parsePreference(priorRaw);
 const appliedReadAt=Math.max(p.readAt,operation.readAt);
 p.fields.set('readAt',JSON.stringify(appliedReadAt));
 const canonical=canonicalJson('{'+[...p.fields].map(([k,v])=>JSON.stringify(k)+':'+v).join(',')+'}');
 if(Buffer.byteLength(canonical)>MAX_PREF||parsePreference(canonical).readAt!==appliedReadAt)throw fail();
 return freeze({canonical,appliedReadAt,priorPreferenceDigest:priorRaw===null?null:sha(canonicalJson(priorRaw)),effectPreferenceDigest:sha(canonical)});
}
// No private key, encryption, native SQL or write admission is returned.
// A future qualified adapter must independently verify all18 checkpoint,
// guard, absence of this UUID receipt, exact row and commit readback INSIDE
// its actual transaction. Caller-supplied priorRaw is not such evidence.
function createNativeAlertRecoveryReference({originalSlot,intentHead,recoveryBinding,recoveryGrantProof,verificationKey,priorRaw,now=Date.now}={}){
 if(typeof now!=='function')throw fail();const {b,intent}=originalIntent(originalSlot,intentHead,recoveryBinding),subject=nativeWriteLogRecoveryGrantSubject(b);
 const op=intent.operation,at=now(),grant=verifiedRecoveryGrant(recoveryGrantProof,verificationKey,originalSlot.verificationKeyDigest,subject,op.acceptedAt,at);
 const effect=referenceEffect(op,priorRaw);
 let latest=at,poison=false;
 const current=()=>{const t=now();if(poison||!clock(t)||t<latest){poison=true;return false;}latest=t;return t>=grant.issuedAt&&t<grant.expiresAt;};
 const referenceReceipt=({baseRevision,effectRevision,revisionModel,createdAt}={})=>{
  const model=['Neon','Supabase'].includes(b.target.provider)?'pg-row-trigger-v1':'sqlite-fenced-batch-v1';
  const delta=model==='pg-row-trigger-v1'?2n:1n;
  if(!current()||revisionModel!==model||baseRevision!==b.source.checkpoint.revision||!dec(baseRevision)||!dec(effectRevision)||
     BigInt(effectRevision)!==BigInt(baseRevision)+delta||!clock(createdAt)||createdAt<grant.issuedAt||createdAt>=grant.expiresAt||createdAt>latest)throw fail();
  return freeze({version:1,kind:'native-alert-mark-read-recovered-v1',scope:op.scope,operationId:op.operationId,readAt:op.readAt,acceptedAt:op.acceptedAt,
   appliedReadAt:effect.appliedReadAt,priorPreferenceDigest:effect.priorPreferenceDigest,effectPreferenceDigest:effect.effectPreferenceDigest,
   provider:b.target.provider,resourceDigest:b.target.resourceDigest,epoch:b.target.epoch,targetAuthorityDigest:b.target.authorityDigest,
   baseRevision,effectRevision,revisionModel,createdAt,originalIntentHeadDigest:b.intentHead.headDigest,originalGrantSubjectDigest:b.originalGrantSubjectDigest,
   operationDigest:originalSlot.operationDigest,recoverySubjectDigest:subject,sourceCheckpointDigest:b.source.checkpoint.digest,sourceCheckpointHeadDigest:b.source.checkpoint.headDigest});
 };
 return freeze({binding:b,recoverySubjectDigest:subject,effect,current,referenceReceipt,sourceCheckpointVerified:false,nativeFenceVerified:false,nativeCommitVerified:false,authorityGranted:false,applicationAck:false,productionEligible:false});
}
// Structural outer record only. No decryption or acceptance is inferred.
// The future app signer/relay must verify authenticated plaintext and exact
// new-native receipt; the DO sees only this ciphertext and opaque subject.
function nativeRecoveryResultHead(binding,record){
 const b=nativeRecoveryBinding(binding),namespace=nativeWriteLogNamespace(b.deploymentDigest),subject=nativeWriteLogRecoveryGrantSubject(b);
 if(!exact(record,['index','authorityDigest','headDigest','raw'])||!pos(record.index)||!hex(record.authorityDigest)||!hex(record.headDigest)||typeof record.raw!=='string'||sha(record.raw)!==record.headDigest)throw fail();
 const x=canonical(record.raw);
 if(!exact(x,outerFields)||x.version!==1||x.kind!=='native-independent-write-recovery-result-v1'||x.namespace!==namespace||x.generation!==b.generation||
    x.index!==record.index||BigInt(x.index)!==BigInt(b.intentHead.index)+1n||x.authorityDigest!==record.authorityDigest||x.authorityDigest!==b.target.authorityDigest||
    x.priorHeadDigest!==b.intentHead.headDigest||x.recoverySubjectDigest!==subject||typeof x.ciphertext!=='string')throw fail();
 const bytes=Buffer.from(x.ciphertext,'base64');if(bytes.length<29||bytes.toString('base64')!==x.ciphertext)throw fail();
 return freeze(pick(record,['index','authorityDigest','headDigest','raw']));
}
function nativeRecoveryAppendSubject(binding,authorityHeadDigest,expectedHead,record){
 const b=nativeRecoveryBinding(binding),namespace=nativeWriteLogNamespace(b.deploymentDigest),expected=nativeWriteLogDoHead(namespace,b.generation,expectedHead),result=nativeRecoveryResultHead(b,record);
 if(!hex(authorityHeadDigest)||!same(meta(expected),b.intentHead))throw fail();
 return sha(JSON.stringify({kind:'native-app-log-recovery-append-proof-v1',originalGrantSubjectDigest:b.originalGrantSubjectDigest,
  recoverySubjectDigest:nativeWriteLogRecoveryGrantSubject(b),authorityHeadDigest,expectedHead:meta(expected),record:meta(result)}));
}
module.exports={isNativeAlertRecoverySlot,nativeRecoveryAuthorityDigest,nativeRecoveryUnreadyReservationId,nativeRecoveryBinding,nativeWriteLogRecoveryGrantSubject,referenceEffect,createNativeAlertRecoveryReference,nativeRecoveryResultHead,nativeRecoveryAppendSubject};
