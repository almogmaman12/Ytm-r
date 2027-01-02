'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {nativeWriteLogNamespace,nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const {independentCustodyGrantSubject,createIndependentCustodyEvidenceVerifier}=require('./cloud-native-independent-custody-evidence');
const H=v=>crypto.createHash('sha256').update(v).digest('hex');
const keys=()=>{const p=crypto.generateKeyPairSync('ed25519');return {...p,pem:p.publicKey.export({type:'spki',format:'pem'}),id:H(p.publicKey.export({type:'spki',format:'der'}))};};
const sign=(k,v)=>{const body=JSON.stringify(v);return {body,signature:crypto.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
const head=v=>{const raw=JSON.stringify(v);return {index:v.index,authorityDigest:v.authorityDigest,headDigest:H(raw),raw};};
function fixture(){
 const grant=keys(),durable=keys(),native=keys(),floorSigner=keys(),qual=keys(),key=crypto.randomBytes(32).toString('hex');
 let at=1800000000000,elapsed=1000;
 const deploymentDigest=H('deployment'),namespace=nativeWriteLogNamespace(deploymentDigest);
 const pin={namespace,deploymentDigest,generation:H('generation'),authorityDigest:H('authority'),ownerProvider:'Turso',ownerResourceDigest:H('app'),ownerEpoch:'2',
  journalDomain:'Independent custody',journalResourceDigest:H('journal'),journalKeyDigest:nativeWriteLogKeyDigest(key),releaseDigest:H('release'),custodyDigest:H('custody'),
  storageResourceDigest:H('storage'),enrollmentReceiptDigest:H('enrollment'),qualificationDigest:H('pending qualifier'),grantVerifierDigest:grant.id,durableVerifierDigest:durable.id,
  nativeVerifierDigest:native.id,floorVerifierDigest:floorSigner.id,qualificationVerifierDigest:qual.id};
 const namedBatch={name:'revokeShare',ordinal:0,baseRevision:'7',statementDigest:H('statement'),parameters:[['opaque synthetic arg']]};
 const binding={version:1,deploymentDigest,generation:pin.generation,authorityDigest:pin.authorityDigest,ownerProvider:pin.ownerProvider,ownerResourceDigest:pin.ownerResourceDigest,
  ownerEpoch:pin.ownerEpoch,journalDomain:pin.journalDomain,journalResourceDigest:pin.journalResourceDigest,journalKeyDigest:pin.journalKeyDigest,scope:H('room'),operationId:crypto.randomUUID(),readAt:at-1000,acceptedAt:at-900};
 const floor=head({version:1,kind:'native-independent-app-log-baseline-v1',namespace,generation:pin.generation,index:'15',authorityDigest:pin.authorityDigest,checkpointDigest:H('baseline')});
 const base={pin,binding,namedBatch,floor,key},pre=independentCustodyGrantSubject(base);
 const q={version:1,kind:'independent-custody-log-hosted-qualification-v1',source:'authenticated_hosted_isolated_execution',profileDigest:pre.profileDigest,
  releaseDigest:pin.releaseDigest,custodyDigest:pin.custodyDigest,storageResourceDigest:pin.storageResourceDigest,enrollmentReceiptDigest:pin.enrollmentReceiptDigest,journalResourceDigest:pin.journalResourceDigest,
  storageKind:'independent-owner-device-durable',appDatabaseBindings:0,cloudflareBindings:0,persistenceReceiptDigest:H('persistence'),restartReceiptDigest:H('restart'),
  exclusiveFloorReceiptDigest:H('fence'),replayReceiptDigest:H('replay'),quotaReceiptDigest:H('quota'),issuedAt:at-10000,expiresAt:at+60000};
 const qualificationProof=sign(qual,q);pin.qualificationDigest=H(qualificationProof.body);
 const {profileDigest,operationHandle,operationCommitment,grantSubjectDigest}=independentCustodyGrantSubject(base);
 assert.equal(profileDigest,pre.profileDigest);
 const g={version:1,kind:'native-named-batch-grant-custody-v1',subjectDigest:grantSubjectDigest,issuedAt:at-1500,expiresAt:at+10000};
 const grantProof=sign(grant,g),operation={version:1,type:'named-batch',scope:binding.scope,operationId:binding.operationId,batch:namedBatch};
 const digestKey=Buffer.from(crypto.hkdfSync('sha256',Buffer.from(key,'hex'),Buffer.from(deploymentDigest,'hex'),'ytmr-independent-custody-operation-digest-v1',32));
 const operationDigest=crypto.createHmac('sha256',digestKey).update(JSON.stringify(operation)).digest('hex');digestKey.fill(0);
 assert.notEqual(operationDigest,operationCommitment);assert.notEqual(operationDigest,operationHandle);
 const material=crypto.hkdfSync('sha256',Buffer.from(key,'hex'),'ytmr-independent-custody-slot-v1','named-batch-intent-result-v1',32);
 const receiptKey=crypto.hkdfSync('sha256',Buffer.from(key,'hex'),'ytmr-independent-custody-slot-v1','named-native-receipt-v1',32);
 const seal=(v,index,prior)=>{
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',material,iv);
  c.setAAD(Buffer.from(JSON.stringify(['ytmr-independent-custody-slot-entry-v1',profileDigest,grantSubjectDigest,namespace,pin.generation,index,pin.authorityDigest,prior])));
  const ciphertext=Buffer.concat([iv,c.update(JSON.stringify(v),'utf8'),c.final(),c.getAuthTag()]).toString('base64');
  return head({version:1,kind:'native-independent-write-entry-v1',namespace,generation:pin.generation,index,authorityDigest:pin.authorityDigest,priorHeadDigest:prior,ciphertext});
 };
 const intentHead=seal({version:1,kind:'intent',operation,operationDigest,grantSubjectDigest},'16',floor.headDigest);
 const revision='8',receipt={handle:operationHandle,ciphertext:crypto.createHmac('sha256',receiptKey).update(JSON.stringify([grantSubjectDigest,intentHead.headDigest,operationDigest,revision])).digest('base64'),revision};
 const resultHead=seal({version:1,kind:'result',operationDigest,intentHeadDigest:intentHead.headDigest,grantSubjectDigest,nativeResult:receipt},'17',intentHead.headDigest);
 const options={...base,grantProof,qualificationProof,expectedQualificationProofDigest:pin.qualificationDigest,expectedLatestHead:resultHead,grantKey:grant.pem,durableKey:durable.pem,nativeKey:native.pem,floorKey:floorSigner.pem,qualificationKey:qual.pem,clock:()=>at,elapsed:()=>elapsed};
 function proofs(v){
  const challengeDigest=H(JSON.stringify(v.challenge));
  const dq=(phase,h,prior,committedAt)=>({version:1,kind:'independent-custody-durable-readback-v1',challengeDigest,profileDigest,grantSubjectDigest,operationHandle,operationCommitment,phase,priorHeadDigest:prior,headDigest:h.headDigest,index:h.index,committedAt,readbackAt:at,commitReceiptDigest:H(phase+' commit'),readbackReceiptDigest:H(phase+' readback'),issuedAt:at,expiresAt:at+5000});
  const i=dq('intent',intentHead,floor.headDigest,at-800),r=dq('result',resultHead,intentHead.headDigest,at-100);
  const n={version:1,kind:'independent-custody-native-result-readback-v1',challengeDigest,profileDigest,grantSubjectDigest,operationDigest,intentHeadDigest:intentHead.headDigest,
   ownerProvider:pin.ownerProvider,ownerResourceDigest:pin.ownerResourceDigest,ownerEpoch:pin.ownerEpoch,baseRevision:'7',effectRevision:revision,receiptDigest:H(JSON.stringify(receipt)),nativeCommitReceiptDigest:H('native committed'),nativeReadbackReceiptDigest:H('native readback'),committedAt:at-400,issuedAt:at,expiresAt:at+5000};
  const l={version:1,kind:'independent-custody-external-latest-floor-v1',challengeDigest,profileDigest,grantSubjectDigest,index:resultHead.index,headDigest:resultHead.headDigest,authorityDigest:pin.authorityDigest,
   retainedCustodyReceiptDigest:H('external retained'),issuedAt:at,expiresAt:at+5000};
  const proof={intentHead,resultHead,intentReadback:sign(durable,i),resultReadback:sign(durable,r),nativeReadback:sign(native,n),latestFloorProof:sign(floorSigner,l)};
  return {proof,i,r,n,l};
 }
 return {options,grant,durable,native,floorSigner,qual,g,q,proofs,advance:n=>{at+=n;elapsed+=n;},advanceElapsed:n=>elapsed+=n};
}
test('distinct custody slot encrypted semantics, independently signed durable/native/latest readback; evidence only, no hosted certification or ACK',()=>{
 const f=fixture(),v=createIndependentCustodyEvidenceVerifier(f.options),{proof}=f.proofs(v),result=v.verify(proof);
 assert.equal(result.status,'independent_custody_retained_evidence_verified');assert.equal(result.latestHeadDigest,proof.resultHead.headDigest);
 assert.equal(result.productionEligible,false);assert.equal(result.authorityGranted,false);assert.equal(result.applicationAck,false);assert.equal(result.writeAllowed,false);assert.equal(result.hostedCertificationGranted,false);
 assert.throws(()=>v.verify(proof));
 // A fresh challenge cannot reuse otherwise correctly signed readback.
 const another=createIndependentCustodyEvidenceVerifier(f.options);assert.throws(()=>another.verify(proof));
 for(const domain of ['Cloudflare DO','SQL quorum'])assert.throws(()=>createIndependentCustodyEvidenceVerifier({...f.options,pin:{...f.options.pin,journalDomain:domain}}));
 assert.throws(()=>createIndependentCustodyEvidenceVerifier({...f.options,grantProof:sign(f.grant,{...f.g,kind:'native-named-batch-grant-do-v1'})}));
 assert.throws(()=>createIndependentCustodyEvidenceVerifier({...f.options,expectedLatestHead:proof.intentHead}));
 assert.throws(()=>createIndependentCustodyEvidenceVerifier({...f.options,key:crypto.randomBytes(32).toString('hex')}));
 assert.throws(()=>createIndependentCustodyEvidenceVerifier({...f.options,namedBatch:{...f.options.namedBatch,parameters:[['changed sensitive arg']]}}));
 // Even a separately signed native proof must use the exact keyed
 // operation digest domain, not another valid digest/handle.
 const wrongPurpose=createIndependentCustodyEvidenceVerifier(f.options),e=f.proofs(wrongPurpose);
 e.proof.nativeReadback=sign(f.native,{...e.n,operationDigest:wrongPurpose.challenge.operationCommitment});
 assert.throws(()=>wrongPurpose.verify(e.proof));
});
test('rejects missing/conflicting custody, stale floor/nonce, mismatched native commit, local/DO qualification and elapsed expiry',()=>{
 const f=fixture();
 for(const modify of [
  ({proof})=>delete proof.intentReadback,
  ({proof,l})=>proof.latestFloorProof=sign(f.floorSigner,{...l,index:'16'}),
  ({proof,l})=>proof.latestFloorProof=sign(f.durable,l),
  ({proof,n})=>proof.nativeReadback=sign(f.native,{...n,effectRevision:'9'}),
  ({proof,r})=>proof.resultReadback=sign(f.durable,{...r,committedAt:r.committedAt-1000}),
  ({proof})=>proof.resultHead=proof.intentHead
 ]){
  const v=createIndependentCustodyEvidenceVerifier(f.options),e=f.proofs(v);modify(e);assert.throws(()=>v.verify(e.proof));
 }
 for(const q of [{...f.q,source:'local_fixture'},{...f.q,cloudflareBindings:1},{...f.q,appDatabaseBindings:1}]){
  const qualificationProof=sign(f.qual,q),digest=H(qualificationProof.body);
  const altered={...f.options,qualificationProof,expectedQualificationProofDigest:digest,pin:{...f.options.pin,qualificationDigest:digest}};
  const subjectDigest=independentCustodyGrantSubject(altered).grantSubjectDigest;
  // Re-sign the exact altered grant so rejection exercises the qualification
  // contract itself, not merely a mismatch with the previous grant.
  assert.throws(()=>createIndependentCustodyEvidenceVerifier({...altered,grantProof:sign(f.grant,{...f.g,subjectDigest})}));
 }
 const v=createIndependentCustodyEvidenceVerifier(f.options),e=f.proofs(v);f.advanceElapsed(15001);assert.throws(()=>v.verify(e.proof));
});
