// Actual restricted read-only recovery admission transport. No advance
// key, transfer, grant issuer, seed, provider selection or application ACK.
import {createHash,createHmac,hkdfSync,timingSafeEqual,randomBytes,createPublicKey,verify} from 'node:crypto';
import protocol from './cloud-native-write-log-protocol.js';
import reservation from './cloud-native-recovery-reservation.js';
import reference from './cloud-native-alert-recovery-design.js';
import {validateNativeRecoveryRecord,checkNativeRecoveryTransition,nativeRecoveryGrantBinding,verifyNativeRecoveryGrant} from './cloud-native-recovery-transfer-contract.mjs';
const PATH='/v1/native-independent-recovery-transfer',MAX_BODY=224*1024;
const {nativeWriteLogKeyDigest}=protocol,{verifyNativeRecoveryReservationProof}=reservation,{isNativeAlertRecoverySlot,nativeWriteLogRecoveryGrantSubject}=reference;
const sha=x=>createHash('sha256').update(x).digest('hex'),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const seq=x=>typeof x==='string'&&/^[1-9][0-9]{0,3}$/.test(x)&&Number(x)<=8192;
const pick=(v,k)=>Object.fromEntries(k.map(n=>[n,v[n]]));
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const fail=()=>Error('Native recovery admission unconfirmed');
const authFields=['namespace','generation','deploymentDigest','objectId','genesisDigest','endpointDigest','verifierDigest','floorVerifierDigest','budgetDigest'];
const appFields=['version','authorityPinDigest','namespace','generation','journalResourceDigest','journalKeyDigest','grantVerifierDigest','ownerResources','authorityReserveRequests'];
const owners=['Neon','Supabase','Cloudflare D1','Turso'];
const admissions=new WeakMap(),readers=new WeakSet();
export const isNativeDoRecoveryReader=x=>readers.has(x),nativeDoRecoveryAdmission=x=>admissions.get(x)??null;
function canonical(raw,max=MAX_BODY){if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let v;try{v=JSON.parse(raw);}catch{throw fail();}if(JSON.stringify(v)!==raw)throw fail();return v;}
function verifier(pem,digest){try{const k=createPublicKey(pem);if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==pem||sha(k.export({type:'spki',format:'der'}))!==digest)throw fail();return k;}catch{throw fail();}}
function signature(envelope,key,fields){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const v=canonical(envelope.body,4096),sig=Buffer.from(envelope.signature,'base64url');
 if(!exact(v,fields)||JSON.stringify(pick(v,fields))!==envelope.body||sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig))throw fail();return v;
}
const interval=(v,now,max,fresh=true)=>[v.issuedAt,v.expiresAt,now].every(Number.isSafeInteger)&&v.issuedAt>0&&v.issuedAt<=now&&v.expiresAt>v.issuedAt&&v.expiresAt-v.issuedAt<=max&&(!fresh||now<v.expiresAt);
const boundedCall=async(fn,args)=>{const ctl=new AbortController();let timer;try{return await Promise.race([Promise.resolve().then(()=>fn(Object.freeze({...args,signal:ctl.signal}))),new Promise((_,rej)=>{timer=setTimeout(()=>{ctl.abort();rej(fail());},5000);})]);}finally{clearTimeout(timer);}};
async function readBody(r){const reader=r.body?.getReader();if(!reader)throw fail();const out=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw fail();}out.push(Buffer.from(value));}}finally{reader.releaseLock();}return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(out));}
export function createNativeDoRecoveryReader({originalSlot,endpointUrl,authorityPin,appPin,readKey,authorityFloor,retainedIntentHead,authorityVerificationKey,floorVerificationKey,appVerificationKey,readExternalAuthorityFloorProof,readLatestPinProof,reserve,fetchImpl=globalThis.fetch,now=Date.now,nonceFactory=()=>randomBytes(32).toString('hex')}={}){
 let url;try{url=new URL(endpointUrl);}catch{throw fail();}
 if(!isNativeAlertRecoverySlot(originalSlot)||url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!==PATH||url.search||url.hash||url.href!==endpointUrl||
    !exact(authorityPin,authFields)||!authFields.every(k=>hex(authorityPin[k]))||!exact(appPin,appFields)||appPin.version!==1||!appFields.filter(k=>!['version','ownerResources','authorityReserveRequests'].includes(k)).every(k=>hex(appPin[k]))||
    !exact(appPin.ownerResources,owners)||!owners.every(k=>hex(appPin.ownerResources[k])&&appPin.ownerResources[k]!==appPin.journalResourceDigest)||new Set(Object.values(appPin.ownerResources)).size!==4||
    !Number.isSafeInteger(appPin.authorityReserveRequests)||appPin.authorityReserveRequests<16||appPin.authorityReserveRequests>100||!hex(readKey)||
    !exact(authorityFloor,['sequence','digest'])||!seq(authorityFloor.sequence)||!hex(authorityFloor.digest)||
    ![readExternalAuthorityFloorProof,readLatestPinProof,reserve,fetchImpl,now,nonceFactory].every(f=>typeof f==='function'))throw fail();
 const p=freeze(pick(authorityPin,authFields)),pinDigest=sha(JSON.stringify(p)),a=freeze({...pick(appPin,appFields),ownerResources:pick(appPin.ownerResources,owners)}),appPinDigest=sha(JSON.stringify(a)),b=originalSlot.opaqueBinding;
 const authUrl=new URL(url.href);authUrl.pathname='/v1/native-independent-authority';
 if(p.endpointDigest!==sha(authUrl.href)||a.authorityPinDigest!==pinDigest||a.namespace!==originalSlot.namespace||a.generation!==b.generation||p.generation!==b.generation||p.deploymentDigest!==b.deploymentDigest||
    a.journalKeyDigest!==b.journalKeyDigest||a.journalResourceDigest!==b.journalResourceDigest||a.journalResourceDigest!==sha(JSON.stringify(['ytmr-native-do-app-log-resource-v1',p.objectId,p.generation,p.deploymentDigest]))||
    a.ownerResources[b.ownerProvider]!==b.ownerResourceDigest||a.grantVerifierDigest!==originalSlot.verificationKeyDigest||new Set([a.grantVerifierDigest,p.verifierDigest,p.floorVerifierDigest]).size!==3||
    [p.namespace,a.namespace,a.journalKeyDigest,a.grantVerifierDigest,...Object.values(p),...Object.values(a.ownerResources)].includes(readKey)||nativeWriteLogKeyDigest(readKey)===a.journalKeyDigest)throw fail();
 const recoveryPin=freeze({namespace:p.namespace,deploymentDigest:p.deploymentDigest,generation:p.generation,journalResourceDigest:a.journalResourceDigest,journalKeyDigest:a.journalKeyDigest,ownerResources:a.ownerResources});
 const recoveryPinDigest=sha(JSON.stringify({version:1,authorityPinDigest:pinDigest,appPinDigest,protocol:'native-independent-recovery-transfer-v1',recoveryPin}));
 const ak=verifier(authorityVerificationKey,p.verifierDigest),fk=verifier(floorVerificationKey,p.floorVerifierDigest);verifier(appVerificationKey,a.grantVerifierDigest);
 const fixed=freeze({sequence:authorityFloor.sequence,digest:authorityFloor.digest}),intent=originalSlot.validateHead(retainedIntentHead);originalSlot.decodeIntent(intent);
 let lastAt=now(),poison=false,tail=Promise.resolve();
 if(!Number.isSafeInteger(lastAt)||lastAt<=0)throw fail();
 const time=()=>{const t=now();if(poison||!Number.isSafeInteger(t)||t<lastAt){poison=true;throw fail();}lastAt=t;return t;};
 const label=kind=>'ytmr-native-recovery-transfer-read-'+kind+'-v1';
 const key=kind=>hkdfSync('sha256',Buffer.from(readKey,'hex'),Buffer.from(p.namespace,'hex'),label(kind)+'\n'+pinDigest+'\n'+appPinDigest+'\n'+recoveryPinDigest,32);
 const mac=(kind,nonce,stamp,raw)=>createHmac('sha256',key(kind)).update([label(kind),pinDigest,appPinDigest,recoveryPinDigest,'POST',PATH,nonce,stamp,sha(raw)].join('\n')).digest('hex');
 function floorProof(proof,at){
  const v=signature(proof,fk,['version','kind','pinDigest','sequence','digest','restoreControlDigest','issuedAt','expiresAt']);
  if(v.version!==1||v.kind!=='native-authority-external-floor-v1'||v.pinDigest!==pinDigest||!same({sequence:v.sequence,digest:v.digest},fixed)||!hex(v.restoreControlDigest)||!interval(v,at,60000))throw fail();
 }
 function transition(envelope,before,after,at,fresh=false){
  const v=signature(envelope,ak,['version','kind','pinDigest','beforeDigest','afterDigest','evidenceDigest','issuedAt','expiresAt']);
  if(v.version!==1||v.kind!=='native-authority-transition-proof-v1'||v.pinDigest!==pinDigest||v.beforeDigest!==before||v.afterDigest!==after||!hex(v.evidenceDigest)||!interval(v,at,300000,fresh))throw fail();
 }
 function row(x,at){
  if(!exact(x,['sequence','raw','digest','priorDigest','proofRaw'])||!seq(x.sequence)||!hex(x.digest)||!hex(x.priorDigest)||typeof x.raw!=='string'||sha(x.raw)!==x.digest)throw fail();
  const record=validateNativeRecoveryRecord(x.raw,recoveryPin);
  if(record.sequence!==x.sequence||record.priorAuthorityHistoryDigest!==x.priorDigest)throw fail();
  const proof=canonical(x.proofRaw,32768);
  if(!exact(proof,['version','kind','transitionProof','recoveryGrantProof'])||proof.version!==1||proof.kind!=='native-recovery-transition-evidence-v1')throw fail();
  transition(proof.transitionProof,x.priorDigest,x.digest,at);
  return {record,proof};
 }
 async function read(){
  const fp=structuredClone(await boundedCall(readExternalAuthorityFloorProof,{pinDigest,appPinDigest,recoveryPinDigest,minimumFloor:fixed}));
  floorProof(fp,time());
  const lp=structuredClone(await boundedCall(readLatestPinProof,{namespace:originalSlot.namespace,generation:b.generation,grantSubjectDigest:originalSlot.grantSubjectDigest,minimumHead:intent,observedHead:intent,appPinDigest}));
  if(!exact(lp,['head','proof'])||!same(originalSlot.validateHead(lp.head),intent))throw fail();
  originalSlot.verifyLatestPin(intent,lp.proof);if(!interval(canonical(lp.proof.body,4096),time(),300000))throw fail();
  if(await boundedCall(reserve,{kind:'recovery_read',provider:'Cloudflare DO',resourceDigest:b.journalResourceDigest,maxRequests:1,maxReadRows:4096,maxWriteRows:64,maxRequestBytes:MAX_BODY,maxDurationMs:5000})!==true)throw fail();
  const nonce=nonceFactory(),stamp=String(time());if(!hex(nonce)||!/^\d{13}$/.test(stamp))throw fail();
  const raw=JSON.stringify({version:1,pinDigest,appPinDigest,recoveryPinDigest,floor:fixed,floorProof:fp,op:'read'});
  const response=await fetchImpl(endpointUrl,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json','x-recovery-role':'read','x-recovery-timestamp':stamp,'x-recovery-nonce':nonce,'x-recovery-signature':mac('request',nonce,stamp,raw)},body:raw});
  if(response.status!==200||response.redirected)throw fail();const body=await readBody(response),sig=response.headers.get('x-recovery-signature');
  if(!hex(sig)||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(mac('response',nonce,'200',body),'hex')))throw fail();
  const v=canonical(body),at=time();floorProof(fp,at);if(!interval(canonical(lp.proof.body,4096),at,300000))throw fail();
  if(!exact(v,['version','pinDigest','appPinDigest','recoveryPinDigest','role','op','nonce','floor','changed','head','floorConfirmed','application','productionEligible','authorityGranted','applicationAck'])||
    v.version!==1||v.pinDigest!==pinDigest||v.appPinDigest!==appPinDigest||v.recoveryPinDigest!==recoveryPinDigest||v.role!=='read'||v.op!=='read'||v.nonce!==nonce||!same(v.floor,fixed)||v.changed!==false||v.floorConfirmed!==true||
    v.productionEligible!==false||v.authorityGranted!==false||v.applicationAck!==false||v.head?.sequence!==fixed.sequence||v.head?.digest!==fixed.digest)throw fail();
  const active=row(v.head,at),app=v.application;
  if(active.record.phase!=='recovery_active'||!exact(app,['head','priorHead','intentHead','originalGrantProof','reservation','admissionProof','readyHead'])||
     !same(originalSlot.validateHead(app.head),intent)||!same(originalSlot.validateHead(app.intentHead),intent)||!same(originalSlot.validateHead(app.priorHead),originalSlot.floor)||!same(app.originalGrantProof,originalSlot.grantProof))throw fail();
  const ready=row(app.readyHead,at);
  if(ready.record.phase!=='recovery_target_ready'||ready.proof.recoveryGrantProof!==null||app.readyHead.digest!==v.head.priorDigest||Number(app.readyHead.sequence)+1!==Number(v.head.sequence))throw fail();
  checkNativeRecoveryTransition(app.readyHead.raw,v.head.raw,recoveryPin);
  const binding=nativeRecoveryGrantBinding(app.readyHead.raw,recoveryPin),proof=active.proof.recoveryGrantProof;
  const verified=verifyNativeRecoveryGrant(app.readyHead.raw,recoveryPin,proof,appVerificationKey,a.grantVerifierDigest,at);
  const o=active.record.original;
  if(active.record.active.grantSubjectDigest!==verified.subjectDigest||active.record.active.grantProofDigest!==verified.grantProofDigest||active.record.active.expiresAt!==verified.expiresAt||
     verified.subjectDigest!==nativeWriteLogRecoveryGrantSubject(binding)||o.originalGrantSubjectDigest!==originalSlot.grantSubjectDigest||o.operationHandle!==b.operationHandle||o.operationCommitment!==b.operationCommitment||
     o.authorityDigest!==b.authorityDigest||o.ownerProvider!==b.ownerProvider||o.ownerResourceDigest!==b.ownerResourceDigest||o.ownerEpoch!==b.ownerEpoch||
     o.intentCiphertextDigest!==sha(JSON.parse(intent.raw).ciphertext))throw fail();
  const reserved=verifyNativeRecoveryReservationProof({slot:originalSlot,reservation:app.reservation,admissionProof:app.admissionProof,appPinDigest,authorityHeadDigest:o.authorityJournalDigest,verificationKey:appVerificationKey,at,historical:true});
  if(!same(reserved.value.baseCheckpoint,o.baseCheckpoint)||!same(reserved.value.baseCheckpoint,binding.source.checkpoint))throw fail();
  const evidence=freeze({reader:api,originalSlot,intentHead:intent,recoveryBinding:binding,recoveryGrantProof:proof,authorityHeadDigest:fixed.digest,authorityRaw:v.head.raw,
   appPinDigest,recoveryPin,reservation:reserved.value,admissionProof:app.admissionProof,appVerificationKey,verifiedGrantDigest:verified.grantProofDigest,expiresAt:verified.expiresAt});
  const admission=Object.freeze({mode:'staged_recovery_only_native_admission',authorityHeadDigest:fixed.digest,intentHeadDigest:intent.headDigest,recoverySubjectDigest:verified.subjectDigest,
   productionEligible:false,authorityGranted:false,applicationAck:false});
  admissions.set(admission,evidence);return admission;
 }
 const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 const api=Object.freeze({admit:()=>serial(read),verifyCurrent:admitted=>serial(async()=>{
  const old=nativeDoRecoveryAdmission(admitted);if(!old||old.reader!==api||time()>=old.expiresAt)return false;
  const next=nativeDoRecoveryAdmission(await read());
  return next.reader===api&&next.authorityHeadDigest===old.authorityHeadDigest&&next.verifiedGrantDigest===old.verifiedGrantDigest&&same(next.recoveryBinding,old.recoveryBinding)&&same(next.reservation,old.reservation);
 }),productionEligible:false,authorityGranted:false,applicationAck:false});
 readers.add(api);return api;
}
