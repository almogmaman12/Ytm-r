// Source-only recovery-transfer record contract. NOT a provisioned transport,
// signer, native fence, authority grant, replay runner or application ACK.
// Existing v3 authority readers must reject these version-2 journal records.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {validateJournalRecord} from './cloud-witness-journal.mjs';
const MAX=9223372036854775807n,MAX_RAW=65536;
const OWNERS=['Neon','Supabase','Cloudflare D1','Turso'];
const PHASES=['recovery_frozen','recovery_target_ready','recovery_active','recovery_result_committed','recovery_verified'];
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const pos=x=>dec(x)&&x!=='0';
const fail=()=>Error('Native recovery transfer unconfirmed');
const H=x=>createHash('sha256').update(x).digest('hex'),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pick=(x,fields)=>Object.fromEntries(fields.map(k=>[k,x[k]]));
const appNamespace=d=>H('ytmr-native-app-write-log-namespace-v1\0'+d);
const inc=x=>{if(!pos(x)||BigInt(x)>=MAX)throw fail();return String(BigInt(x)+1n);};
const canonical=(raw,max=MAX_RAW)=>{if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let o;try{o=JSON.parse(raw);}catch{throw fail();}if(JSON.stringify(o)!==raw)throw fail();return o;};
const pinFields=['namespace','deploymentDigest','generation','journalResourceDigest','journalKeyDigest','ownerResources'];
const headFields=['index','authorityDigest','headDigest'];
const checkpointFields=['headIndex','headDigest','revision','digest','schema','tables'];
const originalFields=['authorityJournalDigest','authorityRaw','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','priorHead','intentHead','operationHandle','operationCommitment','originalGrantSubjectDigest','intentCiphertextDigest','baseCheckpoint'];
const attemptFields=['number','recoveryId','from','target','oldFenceEvidenceDigest','transitionEvidenceDigest'];
const fromFields=['kind','provider','resourceDigest','epoch','authorityDigest','authorityHeadDigest','recoveryMarkerDigest'];
const targetFields=['provider','resourceDigest','epoch'];
const recordFields=['version','kind','namespace','sequence','phase','priorAuthorityHistoryDigest','original','attempt','ready','active','result','verified'];
const projection=c=>({revision:c.revision,digest:c.digest,schema:c.schema,tables:c.tables});
function pinOK(p){if(!exact(p,pinFields)||!pinFields.slice(0,5).every(k=>hex(p[k]))||!exact(p.ownerResources,OWNERS)||!OWNERS.every(n=>hex(p.ownerResources[n])&&p.ownerResources[n]!==p.journalResourceDigest)||new Set(Object.values(p.ownerResources)).size!==4||p.generation===appNamespace(p.deploymentDigest))throw fail();return p;}
function head(h){if(!exact(h,headFields)||!pos(h.index)||!hex(h.authorityDigest)||!hex(h.headDigest))throw fail();return h;}
function checkpoint(c,h){if(!exact(c,checkpointFields)||c.headIndex!==h.index||c.headDigest!==h.headDigest||!dec(c.revision)||!hex(c.digest)||c.schema!==1||c.tables!==18)throw fail();return c;}
function owner(p,x){return OWNERS.includes(x?.provider)&&x.resourceDigest===p.ownerResources[x.provider]&&pos(x.epoch);}
function oldAuthority(raw,p){
 const value=canonical(raw,16384);
 if(value.version!==3||value.namespace!==p.namespace||value.phase!=='active'||!pos(value.index)||!pos(value.epoch)||!OWNERS.includes(value.owner))throw fail();
 // Reuse existing strict v3 authority validator, not a new authority proof.
 const pair=JSON.stringify({version:1,namespace:p.namespace,sequence:'1',phase:'committed',committed:{index:value.index,epoch:value.epoch,digest:H(raw),raw},proposal:null});
 validateJournalRecord(pair,p.namespace);
 return value;
}
function original(o,p){
 if(!exact(o,originalFields)||!['authorityJournalDigest','authorityDigest','ownerResourceDigest','operationHandle','operationCommitment','originalGrantSubjectDigest','intentCiphertextDigest'].every(k=>hex(o[k]))||!pos(o.ownerEpoch)||o.ownerResourceDigest!==p.ownerResources[o.ownerProvider])throw fail();
 const old=oldAuthority(o.authorityRaw,p);
 if(H(o.authorityRaw)!==o.authorityDigest||old.owner!==o.ownerProvider||old.epoch!==o.ownerEpoch||head(o.intentHead).authorityDigest!==o.authorityDigest||BigInt(o.intentHead.index)>=MAX||BigInt(o.intentHead.index)!==BigInt(head(o.priorHead).index)+1n||o.priorHead.headDigest===o.intentHead.headDigest)throw fail();
 checkpoint(o.baseCheckpoint,o.priorHead);if(BigInt(o.baseCheckpoint.revision)<BigInt(old.checkpoint.revision)||o.baseCheckpoint.revision===old.checkpoint.revision&&o.baseCheckpoint.digest!==old.checkpoint.digest)throw fail();
 return old;
}
function attempt(a,p){
 if(!exact(a,attemptFields)||!pos(a.number)||!['recoveryId','oldFenceEvidenceDigest','transitionEvidenceDigest'].every(k=>hex(a[k]))||!exact(a.from,fromFields)||!['normal_active','recovery_ready_or_active','recovery_unready_reserved'].includes(a.from.kind)||!owner(p,a.from)||![a.from.authorityDigest,a.from.authorityHeadDigest].every(hex)||!(a.from.recoveryMarkerDigest===null||hex(a.from.recoveryMarkerDigest))||!exact(a.target,targetFields)||!owner(p,a.target)||a.target.provider===a.from.provider||a.target.epoch!==inc(a.from.epoch))throw fail();
 if(a.from.kind==='normal_active'){if(a.from.recoveryMarkerDigest!==null)throw fail();}
 else if(!hex(a.from.recoveryMarkerDigest)||a.from.kind==='recovery_unready_reserved'&&(a.from.authorityHeadDigest!==a.from.recoveryMarkerDigest||a.from.authorityDigest!==nativeRecoveryUnreadyReservationId(a.from.recoveryMarkerDigest,a.from))||a.from.kind==='recovery_ready_or_active'&&a.from.authorityDigest!==nativeRecoveryAuthorityId(a.from.recoveryMarkerDigest,a.from))throw fail();
 return a;
}
export function nativeRecoveryAuthorityId(readyDigest,target){if(!hex(readyDigest)||!OWNERS.includes(target?.provider)||!hex(target.resourceDigest)||!pos(target.epoch))throw fail();return H(JSON.stringify(['ytmr-native-recovery-authority-v1',readyDigest,target.provider,target.resourceDigest,target.epoch]));}
export function nativeRecoveryUnreadyReservationId(frozenDigest,target){if(!hex(frozenDigest)||!OWNERS.includes(target?.provider)||!hex(target.resourceDigest)||!pos(target.epoch))throw fail();return H(JSON.stringify(['ytmr-native-recovery-unready-reservation-v1',frozenDigest,target.provider,target.resourceDigest,target.epoch]));}
function sourceOK(s,p,r){
 if(!exact(s,['provider','resourceDigest','checkpoint','guardEvidenceDigest'])||s.provider!==r.attempt.target.provider||s.resourceDigest!==r.attempt.target.resourceDigest||!hex(s.guardEvidenceDigest)||!same(s.checkpoint,r.original.baseCheckpoint))throw fail();
 checkpoint(s.checkpoint,r.original.priorHead);return s;
}
function grantBindingFromReady(raw,p,r){
 if(r.phase!=='recovery_target_ready')throw fail();
 const marker=H(raw),o=r.original,a=r.attempt;
 return {
  version:1,deploymentDigest:p.deploymentDigest,generation:p.generation,journalResourceDigest:p.journalResourceDigest,journalKeyDigest:p.journalKeyDigest,
  operationHandle:o.operationHandle,operationCommitment:o.operationCommitment,originalGrantSubjectDigest:o.originalGrantSubjectDigest,
  originalAuthorityDigest:o.authorityDigest,originalOwnerProvider:o.ownerProvider,originalOwnerResourceDigest:o.ownerResourceDigest,originalOwnerEpoch:o.ownerEpoch,
  priorHead:pick(o.priorHead,headFields),intentHead:pick(o.intentHead,headFields),from:pick(a.from,fromFields),
  source:{provider:r.ready.source.provider,resourceDigest:r.ready.source.resourceDigest,checkpoint:pick(r.ready.source.checkpoint,checkpointFields),guardEvidenceDigest:r.ready.source.guardEvidenceDigest},
  target:{...pick(a.target,targetFields),authorityDigest:nativeRecoveryAuthorityId(marker,a.target)},oldFenceEvidenceDigest:a.oldFenceEvidenceDigest,
  transitionEvidenceDigest:a.transitionEvidenceDigest,recoveryMarkerDigest:marker
 };
}
export function nativeRecoveryGrantBinding(readyRaw,pin){const p=pinOK(pin),r=validateNativeRecoveryRecord(readyRaw,p);return Object.freeze(grantBindingFromReady(readyRaw,p,r));}
export function nativeRecoveryGrantSubject(readyRaw,pin){return H(JSON.stringify({kind:'native-alert-write-recovery-grant-v1',binding:nativeRecoveryGrantBinding(readyRaw,pin)}));}
export function verifyNativeRecoveryGrant(readyRaw,pin,envelope,verificationKey,keyDigest,at){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)||!hex(keyDigest)||!Number.isSafeInteger(at))throw fail();
 const v=canonical(envelope.body,4096),sig=Buffer.from(envelope.signature,'base64url');
 let key;try{key=createPublicKey(verificationKey);}catch{throw fail();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({format:'pem',type:'spki'})!==verificationKey||H(key.export({format:'der',type:'spki'}))!==keyDigest||
 !exact(v,['version','kind','subjectDigest','issuedAt','expiresAt'])||v.version!==1||v.kind!=='native-alert-write-recovery-grant-v1'||v.subjectDigest!==nativeRecoveryGrantSubject(readyRaw,pin)||
 ![v.issuedAt,v.expiresAt].every(Number.isSafeInteger)||v.issuedAt<=0||at<v.issuedAt||at>=v.expiresAt||v.expiresAt-v.issuedAt>300000||
 sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig))throw fail();
 return Object.freeze({subjectDigest:v.subjectDigest,grantProofDigest:H(JSON.stringify(envelope)),expiresAt:v.expiresAt,authorityGranted:false,applicationAck:false});
}
export function nativeRecoveryResultAppendSubject(activeRaw,pin,expectedHead,record){
 const p=pinOK(pin),r=validateNativeRecoveryRecord(activeRaw,p);
 if(r.phase!=='recovery_active'||!exact(expectedHead,[...headFields,'raw'])||!exact(record,[...headFields,'raw'])||!same(pick(expectedHead,headFields),pick(r.original.intentHead,headFields))||
    typeof expectedHead.raw!=='string'||typeof record.raw!=='string'||H(expectedHead.raw)!==expectedHead.headDigest||H(record.raw)!==record.headDigest)throw fail();
 const expected=canonical(expectedHead.raw,16384),v=canonical(record.raw,16384),ns=appNamespace(p.deploymentDigest);
 if(!exact(expected,['version','kind','namespace','generation','index','authorityDigest','priorHeadDigest','ciphertext'])||expected.version!==1||expected.kind!=='native-independent-write-entry-v1'||expected.namespace!==ns||expected.generation!==p.generation||expected.index!==expectedHead.index||expected.authorityDigest!==expectedHead.authorityDigest||expected.priorHeadDigest!==r.original.priorHead.headDigest||typeof expected.ciphertext!=='string'||H(expected.ciphertext)!==r.original.intentCiphertextDigest)throw fail();
 const originalBytes=Buffer.from(expected.ciphertext,'base64');if(originalBytes.length<29||originalBytes.toString('base64')!==expected.ciphertext)throw fail();
 if(!exact(v,['version','kind','namespace','generation','index','authorityDigest','priorHeadDigest','recoverySubjectDigest','ciphertext'])||v.version!==1||v.kind!=='native-independent-write-recovery-result-v1'||v.namespace!==ns||v.generation!==p.generation||v.index!==record.index||BigInt(v.index)!==BigInt(expectedHead.index)+1n||v.authorityDigest!==record.authorityDigest||v.authorityDigest!==r.active.targetAuthorityDigest||v.priorHeadDigest!==expectedHead.headDigest||v.recoverySubjectDigest!==r.active.grantSubjectDigest||typeof v.ciphertext!=='string')throw fail();
 const bytes=Buffer.from(v.ciphertext,'base64');if(bytes.length<29||bytes.toString('base64')!==v.ciphertext)throw fail();
 return H(JSON.stringify({kind:'native-app-log-recovery-append-proof-v1',originalGrantSubjectDigest:r.original.originalGrantSubjectDigest,recoverySubjectDigest:r.active.grantSubjectDigest,authorityHeadDigest:H(activeRaw),expectedHead:pick(expectedHead,headFields),record:pick(record,headFields)}));
}
function normalAuthority(r,p){
 const old=oldAuthority(r.original.authorityRaw,p),a=r.attempt,revision=r.result.postCheckpoint;
 const next=BigInt(old.index)+BigInt(a.number)+2n;if(next>MAX)throw fail();
 return JSON.stringify({version:3,namespace:p.namespace,index:String(next),phase:'active',epoch:a.target.epoch,owner:a.target.provider,
 legacy:old.legacy,retirement:old.retirement,checkpoint:projection(revision),
 transfer:{id:a.recoveryId,from:a.from.provider,target:a.target.provider,priorEpoch:a.from.epoch,checkpoint:projection(revision)}});
}
export function nativeRecoverySuccessorAuthority(resultRaw,pin){const p=pinOK(pin),r=validateNativeRecoveryRecord(resultRaw,p);if(!['recovery_result_committed','recovery_verified'].includes(r.phase))throw fail();return normalAuthority(r,p);}
export function validateNativeRecoveryRecord(raw,pin){
 const p=pinOK(pin),r=canonical(raw);
 if(!exact(r,recordFields)||r.version!==2||r.kind!=='native-independent-recovery-transfer-v1'||r.namespace!==p.namespace||!pos(r.sequence)||!PHASES.includes(r.phase)||!hex(r.priorAuthorityHistoryDigest))throw fail();
 original(r.original,p);attempt(r.attempt,p);const phase=PHASES.indexOf(r.phase);
 const a=r.attempt,o=r.original;
 if(BigInt(a.target.epoch)!==BigInt(o.ownerEpoch)+BigInt(a.number))throw fail();
 if(a.number==='1'){
  if(!same(a.from,{kind:'normal_active',provider:o.ownerProvider,resourceDigest:o.ownerResourceDigest,epoch:o.ownerEpoch,authorityDigest:o.authorityDigest,authorityHeadDigest:o.authorityJournalDigest,recoveryMarkerDigest:null}))throw fail();
 }else if(a.from.kind==='normal_active'||!hex(a.from.recoveryMarkerDigest)||BigInt(a.from.epoch)<=BigInt(o.ownerEpoch))throw fail();
 for(const [i,k] of ['ready','active','result','verified'].entries())if((phase>i)!==(r[k]!==null))throw fail();
 if(r.ready!==null){
  if(!exact(r.ready,['source','targetQualificationDigest','baseCheckpointProofDigest'])||!hex(r.ready.targetQualificationDigest)||!hex(r.ready.baseCheckpointProofDigest))throw fail();sourceOK(r.ready.source,p,r);
 }
 if(r.active!==null){
  if(!exact(r.active,['recoveryMarkerDigest','targetAuthorityDigest','grantSubjectDigest','grantProofDigest','expiresAt'])||!['recoveryMarkerDigest','targetAuthorityDigest','grantSubjectDigest','grantProofDigest'].every(k=>hex(r.active[k]))||r.active.targetAuthorityDigest!==nativeRecoveryAuthorityId(r.active.recoveryMarkerDigest,a.target)||!Number.isSafeInteger(r.active.expiresAt)||r.active.expiresAt<=0)throw fail();
 }
 if(r.result!==null){
  if(!exact(r.result,['head','priorHeadDigest','appendProofDigest','nativeResultEvidenceDigest','postCheckpoint'])||!['priorHeadDigest','appendProofDigest','nativeResultEvidenceDigest'].every(k=>hex(r.result[k]))||
  head(r.result.head).authorityDigest!==r.active.targetAuthorityDigest||BigInt(r.result.head.index)!==BigInt(o.intentHead.index)+1n||r.result.priorHeadDigest!==o.intentHead.headDigest)throw fail();
  checkpoint(r.result.postCheckpoint,r.result.head);const step=['Neon','Supabase'].includes(a.target.provider)?2n:1n;
  if(BigInt(r.result.postCheckpoint.revision)!==BigInt(o.baseCheckpoint.revision)+step)throw fail();
 }
 if(r.verified!==null){
  if(!exact(r.verified,['targetPostReadbackDigest','acceptedAppFloorProofDigest','externalAuthorityFloorProofDigest','ordinaryActiveDigest'])||!Object.values(r.verified).every(hex)||r.verified.ordinaryActiveDigest!==H(normalAuthority(r,p)))throw fail();
 }
 return r;
}
export function checkNativeRecoveryTransition(beforeRaw,afterRaw,pin){
 const p=pinOK(pin),before=canonical(beforeRaw),after=canonical(afterRaw),beforeDigest=H(beforeRaw);
 if(before.version===1){
  const j=validateJournalRecord(beforeRaw,p.namespace);
  if(j.phase!=='committed')throw fail();oldAuthority(j.committed.raw,p);
  const n=validateNativeRecoveryRecord(afterRaw,p);
  if(n.phase!=='recovery_frozen'||n.sequence!==inc(j.sequence)||n.priorAuthorityHistoryDigest!==beforeDigest||n.original.authorityJournalDigest!==beforeDigest||n.original.authorityRaw!==j.committed.raw||n.attempt.number!=='1')throw fail();
  return Object.freeze({kind:'freeze',productionEligible:false,authorityGranted:false,applicationAck:false});
 }
 const old=validateNativeRecoveryRecord(beforeRaw,p);
 if(after.version===1){
  if(old.phase!=='recovery_verified')throw fail();
  const j=validateJournalRecord(afterRaw,p.namespace),expected=normalAuthority(old,p);
  if(j.sequence!==inc(old.sequence)||j.phase!=='committed'||j.committed.raw!==expected||j.committed.digest!==old.verified.ordinaryActiveDigest)throw fail();
  return Object.freeze({kind:'normal_active_successor',productionEligible:false,authorityGranted:false,applicationAck:false});
 }
 const n=validateNativeRecoveryRecord(afterRaw,p);
 if(n.sequence!==inc(old.sequence)||n.priorAuthorityHistoryDigest!==beforeDigest||!same(n.original,old.original))throw fail();
 if(n.phase==='recovery_frozen'){
  if(!['recovery_frozen','recovery_target_ready','recovery_active'].includes(old.phase)||n.attempt.number!==inc(old.attempt.number)||n.attempt.recoveryId===old.attempt.recoveryId)throw fail();
  const priorTarget=old.attempt.target,unready=old.phase==='recovery_frozen',marker=old.active?.recoveryMarkerDigest??beforeDigest,expected={kind:unready?'recovery_unready_reserved':'recovery_ready_or_active',...pick(priorTarget,targetFields),authorityDigest:unready?nativeRecoveryUnreadyReservationId(marker,priorTarget):nativeRecoveryAuthorityId(marker,priorTarget),authorityHeadDigest:beforeDigest,recoveryMarkerDigest:marker};
  if(!same(n.attempt.from,expected))throw fail();
  return Object.freeze({kind:unready?'retarget_unready_reservation':'retarget',productionEligible:false,authorityGranted:false,applicationAck:false});
 }
 const index=PHASES.indexOf(old.phase);if(PHASES.indexOf(n.phase)!==index+1||!same(n.attempt,old.attempt))throw fail();
 const steps=['ready','active','result','verified'];for(let i=0;i<index;i++)if(!same(n[steps[i]],old[steps[i]]))throw fail();
 if(n.phase==='recovery_active'&&(n.active.recoveryMarkerDigest!==beforeDigest||n.active.grantSubjectDigest!==nativeRecoveryGrantSubject(beforeRaw,p)))throw fail();
 return Object.freeze({kind:n.phase,productionEligible:false,authorityGranted:false,applicationAck:false});
}
