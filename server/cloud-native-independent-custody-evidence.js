'use strict';
// Distinct independent-custody named slot evidence. NO append, materialize,
// election, provider call, signer creation, or ACK; no production imports.
// Existing pinned DO/SQL codecs are untouched. Reuse only neutral namespace,
// journal-key fingerprint and structurally validated encrypted head helpers.
const crypto=require('node:crypto');
const {nativeWriteLogNamespace,nativeWriteLogKeyDigest,nativeWriteLogDoHead}=require('./cloud-native-write-log-protocol');
const {mutations}=require('./cloud-native-named-journal');
const DOMAIN='Independent custody',VERSION=1,MAX=9223372036854775807n;
const H=x=>crypto.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const ms=x=>Number.isSafeInteger(x)&&x>0;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const fail=()=>Error('Independent custody log evidence unconfirmed');
const pinFields=['namespace','deploymentDigest','generation','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','journalDomain','journalResourceDigest','journalKeyDigest',
 'releaseDigest','custodyDigest','storageResourceDigest','enrollmentReceiptDigest','qualificationDigest','grantVerifierDigest','durableVerifierDigest','nativeVerifierDigest','floorVerifierDigest','qualificationVerifierDigest'];
const bindingFields=['version','deploymentDigest','generation','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','journalDomain','journalResourceDigest','journalKeyDigest','scope','operationId','readAt','acceptedAt'];
const batchFields=['name','ordinal','baseRevision','statementDigest','parameters'];
const proofFields=['version','kind','subjectDigest','issuedAt','expiresAt'];
const qualificationFields=['version','kind','source','profileDigest','releaseDigest','custodyDigest','storageResourceDigest','enrollmentReceiptDigest','journalResourceDigest',
 'storageKind','appDatabaseBindings','cloudflareBindings','persistenceReceiptDigest','restartReceiptDigest','exclusiveFloorReceiptDigest','replayReceiptDigest','quotaReceiptDigest','issuedAt','expiresAt'];
const durableFields=['version','kind','challengeDigest','profileDigest','grantSubjectDigest','operationHandle','operationCommitment','phase','priorHeadDigest','headDigest','index','committedAt','readbackAt',
 'commitReceiptDigest','readbackReceiptDigest','issuedAt','expiresAt'];
const nativeFields=['version','kind','challengeDigest','profileDigest','grantSubjectDigest','operationDigest','intentHeadDigest','ownerProvider','ownerResourceDigest','ownerEpoch',
 'baseRevision','effectRevision','receiptDigest','nativeCommitReceiptDigest','nativeReadbackReceiptDigest','committedAt','issuedAt','expiresAt'];
const floorFields=['version','kind','challengeDigest','profileDigest','grantSubjectDigest','index','headDigest','authorityDigest','retainedCustodyReceiptDigest','issuedAt','expiresAt'];
const pinKinds=['Neon','Supabase','Cloudflare D1','Turso'];
function keyOf(pem,id){
 const key=crypto.createPublicKey(pem);
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==pem||H(key.export({type:'spki',format:'der'}))!==id)throw fail();
 return key;
}
function canonical(raw,fields,max=32768){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();
 const v=JSON.parse(raw);
 if(!exact(v,fields)||!same(Object.fromEntries(fields.map(k=>[k,v[k]])),v)||JSON.stringify(v)!==raw)throw fail();
 return v;
}
function signed(env,key,fields){
 if(!exact(env,['body','signature'])||typeof env.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(env.signature))throw fail();
 const v=canonical(env.body,fields),sig=Buffer.from(env.signature,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==env.signature||!crypto.verify(null,Buffer.from(env.body),key,sig))throw fail();return v;
}
const fresh=(v,at,max)=>ms(v.issuedAt)&&ms(v.expiresAt)&&v.issuedAt<=at&&at<v.expiresAt&&v.expiresAt-v.issuedAt<=max;
function pinOf(p){
 if(!exact(p,pinFields)||p.journalDomain!==DOMAIN||!pinKinds.includes(p.ownerProvider)||!dec(p.ownerEpoch)||p.ownerEpoch==='0'||
    !pinFields.filter(k=>!['ownerProvider','ownerEpoch','journalDomain'].includes(k)).every(k=>hex(p[k]))||
    p.namespace!==nativeWriteLogNamespace(p.deploymentDigest)||p.generation===p.namespace||
    new Set([p.ownerResourceDigest,p.journalResourceDigest,p.storageResourceDigest,p.custodyDigest,p.enrollmentReceiptDigest]).size!==5||
    new Set(pinFields.filter(k=>k.endsWith('VerifierDigest')).map(k=>p[k])).size!==5)throw fail();
 return freeze(Object.fromEntries(pinFields.map(k=>[k,p[k]])));
}
function derive({pin,binding,namedBatch,floor,key}={}){
 const p=pinOf(pin),b=binding;
 if(!exact(b,bindingFields)||b.version!==1||!bindingFields.filter(k=>!['version','scope','operationId','readAt','acceptedAt'].includes(k)).every(k=>b[k]===p[k])||
    !hex(b.scope)||typeof b.operationId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(b.operationId)||
    !ms(b.readAt)||!ms(b.acceptedAt)||b.readAt>b.acceptedAt||nativeWriteLogKeyDigest(key)!==p.journalKeyDigest)throw fail();
 if(!exact(namedBatch,batchFields)||!mutations.includes(namedBatch.name)||!Number.isInteger(namedBatch.ordinal)||namedBatch.ordinal<0||
    namedBatch.ordinal>=(namedBatch.name==='createShare'?20:1)||!dec(namedBatch.baseRevision)||BigInt(namedBatch.baseRevision)>=MAX||!hex(namedBatch.statementDigest)||
    !Array.isArray(namedBatch.parameters)||!namedBatch.parameters.length||namedBatch.parameters.length>100||
    !Array.from(namedBatch.parameters,row=>Array.isArray(row)&&row.length<=100&&Array.from(row,x=>x===null||typeof x==='string'||Number.isSafeInteger(x)).every(Boolean)).every(Boolean))throw fail();
 const batch=freeze(Object.fromEntries(batchFields.map(k=>[k,structuredClone(namedBatch[k])])));
 const operation=freeze({version:1,type:'named-batch',scope:b.scope,operationId:b.operationId,batch});
 // Detached data requires its own independently durable ciphertext-object
 // proof. This evidence version intentionally refuses larger operations.
 if(Buffer.byteLength(JSON.stringify(operation))>7680)throw fail();
 const f=nativeWriteLogDoHead(p.namespace,p.generation,floor);
 if(BigInt(f.index)>MAX-2n||f.authorityDigest!==p.authorityDigest)throw fail();
 const secret=Buffer.from(key,key.length===64?'hex':'base64');
 try{
  const h=label=>Buffer.from(crypto.hkdfSync('sha256',secret,Buffer.from(p.deploymentDigest,'hex'),label,32));
  const mac=(label,body)=>{const k=h(label);try{return crypto.createHmac('sha256',k).update(body).digest('hex');}finally{k.fill(0);}};
  const operationHandle=mac('ytmr-independent-custody-operation-handle-v1',b.operationId);
  const operationCommitment=mac('ytmr-independent-custody-operation-binding-v1',JSON.stringify(['named-batch-v1',Object.fromEntries(bindingFields.map(k=>[k,b[k]])),batch]));
  const profileDigest=H(JSON.stringify(['ytmr-independent-custody-profile-v1',...pinFields.filter(k=>k!=='qualificationDigest').map(k=>p[k])]));
  const grantSubjectDigest=H(JSON.stringify(['native-named-batch-grant-custody-v1',profileDigest,p.qualificationDigest,operationHandle,operationCommitment,p.namespace,f.headDigest]));
  return {p,b:freeze(structuredClone(b)),operation,operationDigest:mac('ytmr-independent-custody-operation-digest-v1',JSON.stringify(operation)),profileDigest,operationHandle,operationCommitment,grantSubjectDigest,f};
 }finally{secret.fill(0);}
}
// Pure grant commitment helper for a separately trusted issuer; no signer.
function independentCustodyGrantSubject(options){const d=derive(options);return Object.freeze({profileDigest:d.profileDigest,operationHandle:d.operationHandle,operationCommitment:d.operationCommitment,grantSubjectDigest:d.grantSubjectDigest});}
function createIndependentCustodyEvidenceVerifier({pin,binding,namedBatch,floor,key,grantProof,qualificationProof,expectedQualificationProofDigest,
 expectedLatestHead,grantKey,durableKey,nativeKey,floorKey,qualificationKey,clock=Date.now,elapsed=()=>performance.now()}={}){
 const d=derive({pin,binding,namedBatch,floor,key}),{p,b,operation,operationDigest,profileDigest,operationHandle,operationCommitment,grantSubjectDigest,f}=d;
 const g=signed(grantProof,keyOf(grantKey,p.grantVerifierDigest),proofFields);
 if(g.version!==VERSION||g.kind!=='native-named-batch-grant-custody-v1'||g.subjectDigest!==grantSubjectDigest||
    !ms(g.issuedAt)||!ms(g.expiresAt)||g.expiresAt<=g.issuedAt||g.expiresAt-g.issuedAt>300000||b.acceptedAt<g.issuedAt||b.acceptedAt>=g.expiresAt)throw fail();
 const q=signed(qualificationProof,keyOf(qualificationKey,p.qualificationVerifierDigest),qualificationFields);
 if(!hex(expectedQualificationProofDigest)||H(qualificationProof.body)!==expectedQualificationProofDigest||expectedQualificationProofDigest!==p.qualificationDigest||
    q.version!==VERSION||q.kind!=='independent-custody-log-hosted-qualification-v1'||q.source!=='authenticated_hosted_isolated_execution'||
    q.profileDigest!==profileDigest||!['releaseDigest','custodyDigest','storageResourceDigest','enrollmentReceiptDigest','journalResourceDigest'].every(k=>q[k]===p[k])||
    q.storageKind!=='independent-owner-device-durable'||q.appDatabaseBindings!==0||q.cloudflareBindings!==0||
    !['persistenceReceiptDigest','restartReceiptDigest','exclusiveFloorReceiptDigest','replayReceiptDigest','quotaReceiptDigest'].every(k=>hex(q[k]))||
    new Set(['persistenceReceiptDigest','restartReceiptDigest','exclusiveFloorReceiptDigest','replayReceiptDigest','quotaReceiptDigest'].map(k=>q[k])).size!==5)throw fail();
 const durable=keyOf(durableKey,p.durableVerifierDigest),native=keyOf(nativeKey,p.nativeVerifierDigest),externalFloor=keyOf(floorKey,p.floorVerifierDigest);
 const latest=nativeWriteLogDoHead(p.namespace,p.generation,expectedLatestHead);
 if(latest.index!==String(BigInt(f.index)+2n)||latest.authorityDigest!==p.authorityDigest)throw fail();
 const at=clock(),start=elapsed();
 if(!ms(at)||!Number.isFinite(start)||!fresh(q,at,7*86400000))throw fail();
 let high=at,mono=start,used=false;
 const time=()=>{const n=clock(),m=elapsed();if(!ms(n)||n<high||!Number.isFinite(m)||m<mono||n>=at+15000||m>=start+15000||!fresh(q,n,7*86400000))throw fail();high=n;mono=m;return n;};
 const challenge=freeze({version:VERSION,kind:'independent-custody-retained-evidence-read-v1',profileDigest,grantSubjectDigest,operationHandle,operationCommitment,
  latestIndex:latest.index,latestHeadDigest:latest.headDigest,nonce:crypto.randomBytes(32).toString('hex'),issuedAt:at,expiresAt:at+15000});
 const challengeDigest=H(JSON.stringify(challenge));
 const secret=Buffer.from(key,key.length===64?'hex':'base64');
 let material,receiptKey;
 try{
  material=Buffer.from(crypto.hkdfSync('sha256',secret,'ytmr-independent-custody-slot-v1','named-batch-intent-result-v1',32));
  receiptKey=Buffer.from(crypto.hkdfSync('sha256',secret,'ytmr-independent-custody-slot-v1','named-native-receipt-v1',32));
 }finally{secret.fill(0);}
 let timer;const close=()=>{used=true;clearTimeout(timer);material.fill(0);receiptKey.fill(0);};
 timer=setTimeout(close,15000);timer.unref?.();
 function decode(head,prior,index,fields){
  const h=nativeWriteLogDoHead(p.namespace,p.generation,head),v=JSON.parse(h.raw);
  if(h.authorityDigest!==p.authorityDigest||h.index!==index||v.kind!=='native-independent-write-entry-v1'||v.priorHeadDigest!==prior)throw fail();
  const bytes=Buffer.from(v.ciphertext,'base64'),decipher=crypto.createDecipheriv('aes-256-gcm',material,bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(JSON.stringify(['ytmr-independent-custody-slot-entry-v1',profileDigest,grantSubjectDigest,p.namespace,p.generation,index,p.authorityDigest,prior])));
  decipher.setAuthTag(bytes.subarray(-16));let plain;
  try{plain=Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]);return canonical(new TextDecoder('utf-8',{fatal:true}).decode(plain),fields,8192);}
  finally{plain?.fill(0);}
 }
 function verify({intentHead,resultHead,intentReadback,resultReadback,nativeReadback,latestFloorProof}={}){
  if(used)throw fail();
  try{
   const now=time(),intentIndex=String(BigInt(f.index)+1n),resultIndex=String(BigInt(f.index)+2n);
   const intent=nativeWriteLogDoHead(p.namespace,p.generation,intentHead),result=nativeWriteLogDoHead(p.namespace,p.generation,resultHead);
   if(!same(result,latest))throw fail();
   const i=decode(intent,f.headDigest,intentIndex,['version','kind','operation','operationDigest','grantSubjectDigest']);
   if(i.version!==VERSION||i.kind!=='intent'||!same(i.operation,operation)||i.operationDigest!==operationDigest||i.grantSubjectDigest!==grantSubjectDigest)throw fail();
   const r=decode(result,intent.headDigest,resultIndex,['version','kind','operationDigest','intentHeadDigest','grantSubjectDigest','nativeResult']);
   const revision=String(BigInt(operation.batch.baseRevision)+1n),mac=crypto.createHmac('sha256',receiptKey).update(JSON.stringify([grantSubjectDigest,intent.headDigest,operationDigest,revision])).digest('base64');
   const receipt={handle:operationHandle,ciphertext:mac,revision};
   if(r.version!==VERSION||r.kind!=='result'||r.operationDigest!==operationDigest||r.intentHeadDigest!==intent.headDigest||
      r.grantSubjectDigest!==grantSubjectDigest||!same(r.nativeResult,receipt))throw fail();
   const dproof=(env,phase,head,prior)=>{
    const v=signed(env,durable,durableFields);
    if(v.version!==VERSION||v.kind!=='independent-custody-durable-readback-v1'||v.challengeDigest!==challengeDigest||v.profileDigest!==profileDigest||v.grantSubjectDigest!==grantSubjectDigest||
       v.operationHandle!==operationHandle||v.operationCommitment!==operationCommitment||v.phase!==phase||v.priorHeadDigest!==prior||v.headDigest!==head.headDigest||v.index!==head.index||
       !ms(v.committedAt)||v.committedAt<b.acceptedAt||v.committedAt>=g.expiresAt||!ms(v.readbackAt)||v.readbackAt<challenge.issuedAt||v.readbackAt<v.committedAt||v.readbackAt>now||
       ![v.commitReceiptDigest,v.readbackReceiptDigest].every(hex)||v.commitReceiptDigest===v.readbackReceiptDigest||!fresh(v,now,15000)||v.issuedAt<v.readbackAt)throw fail();
    return v;
   };
   const ir=dproof(intentReadback,'intent',intent,f.headDigest),rr=dproof(resultReadback,'result',result,intent.headDigest);
   const n=signed(nativeReadback,native,nativeFields),l=signed(latestFloorProof,externalFloor,floorFields);
   if(n.version!==VERSION||n.kind!=='independent-custody-native-result-readback-v1'||n.challengeDigest!==challengeDigest||n.profileDigest!==profileDigest||n.grantSubjectDigest!==grantSubjectDigest||
      n.operationDigest!==operationDigest||n.intentHeadDigest!==intent.headDigest||!['ownerProvider','ownerResourceDigest','ownerEpoch'].every(k=>n[k]===p[k])||
      n.baseRevision!==operation.batch.baseRevision||n.effectRevision!==revision||n.receiptDigest!==H(JSON.stringify(receipt))||!ms(n.committedAt)||
      n.committedAt<ir.committedAt||n.committedAt>rr.committedAt||![n.nativeCommitReceiptDigest,n.nativeReadbackReceiptDigest].every(hex)||!fresh(n,now,15000)||n.issuedAt<challenge.issuedAt)throw fail();
   if(l.version!==VERSION||l.kind!=='independent-custody-external-latest-floor-v1'||l.challengeDigest!==challengeDigest||l.profileDigest!==profileDigest||
      l.grantSubjectDigest!==grantSubjectDigest||l.index!==latest.index||l.headDigest!==latest.headDigest||l.authorityDigest!==p.authorityDigest||!hex(l.retainedCustodyReceiptDigest)||
      !fresh(l,now,15000)||l.issuedAt<challenge.issuedAt)throw fail();
   const receipts=[ir.commitReceiptDigest,ir.readbackReceiptDigest,rr.commitReceiptDigest,rr.readbackReceiptDigest,n.nativeCommitReceiptDigest,n.nativeReadbackReceiptDigest,l.retainedCustodyReceiptDigest];
   if(new Set(receipts).size!==receipts.length)throw fail();
   time();return Object.freeze({status:'independent_custody_retained_evidence_verified',operationCommitment,latestHeadDigest:latest.headDigest,
    authorityGranted:false,productionEligible:false,applicationAck:false,writeAllowed:false,hostedCertificationGranted:false});
  }finally{close();}
 }
 return Object.freeze({challenge,verify,close,productionEligible:false});
}
module.exports={independentCustodyGrantSubject,createIndependentCustodyEvidenceVerifier};
