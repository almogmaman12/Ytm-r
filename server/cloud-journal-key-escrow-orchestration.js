'use strict';
// Private source-only orchestration, default OFF. No environment reads,
// production route, actual key provisioning, rotation, deletion or export.
const crypto=require('node:crypto');
const {sealJournalKey,createJournalKeyEscrow}=require('./cloud-journal-key-escrow');
const {journalStoreIdentity}=require('./cloud-native-journal-store');
const fail=()=>Error('Journal escrow orchestration unconfirmed');
const H=v=>crypto.createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const epoch=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const enrollFields=['version','kind','namespace','deploymentDigest','journalKeyDigest','custodyKeyDigest','custodyEpoch','resources','eligible','issuedAt','prepareUntil'];
const candidateFields=['version','kind','namespace','enrollmentDigest','manifestBody','ciphertext'];
const manifestFields=['version','kind','deploymentDigest','journalKeyDigest','custodyKeyDigest','custodyEpoch','envelopeDigest','resources'];
function keyOf(pem,id,type){
 const k=crypto.createPublicKey(pem);
 if(k.type!=='public'||k.asymmetricKeyType!==type||k.export({type:'spki',format:'pem'})!==pem||H(k.export({type:'spki',format:'der'}))!==id)throw fail();
 return k;
}
function verify(envelope,key,expected){
 if(!exact(envelope,['body','signature'])||envelope.body!==expected||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const v=Buffer.from(envelope.signature,'base64url');
 if(v.length!==64||v.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(expected),key,v))throw fail();
}
function canonical(body,fields,max=8192){
 if(typeof body!=='string'||Buffer.byteLength(body)>max)throw fail();
 const v=JSON.parse(body);
 if(!exact(v,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,v[k]])))!==body)throw fail();
 return v;
}
// On startup these pins must be supplied from independently secured
// enrollment/configuration, NEVER selected from the reachable database.
// The manifest signer must actually authenticate current custody and
// eligibility. No boolean, local fixture or caller wire token grants.
function createEscrowOrchestration({enabled=false,enrollmentEnvelope,expectedEnrollmentDigest,expectedNamespace,expectedDeploymentDigest,
 expectedJournalKeyDigest,expectedCustodyKeyDigest,expectedCustodyEpoch,custodyPublicKey,
 verificationKey,verificationKeyDigest,unwrapVerificationKey,unwrapVerificationKeyDigest,
 readCurrentAuthorization,readUnwrapAuthorization,clock=Date.now,elapsed=()=>performance.now()}={}){
 if(enabled!==true||![expectedEnrollmentDigest,expectedNamespace,expectedDeploymentDigest,expectedJournalKeyDigest,expectedCustodyKeyDigest,
   verificationKeyDigest,unwrapVerificationKeyDigest].every(hex)||verificationKeyDigest===unwrapVerificationKeyDigest||
   !epoch(expectedCustodyEpoch)||![readCurrentAuthorization,readUnwrapAuthorization,clock,elapsed].every(x=>typeof x==='function'))throw fail();
 const verifier=keyOf(verificationKey,verificationKeyDigest,'ed25519'),unwrapVerifier=keyOf(unwrapVerificationKey,unwrapVerificationKeyDigest,'ed25519');
 keyOf(custodyPublicKey,expectedCustodyKeyDigest,'x25519');
 const e=canonical(enrollmentEnvelope?.body,enrollFields);
 if(H(enrollmentEnvelope.body)!==expectedEnrollmentDigest)throw fail();verify(enrollmentEnvelope,verifier,enrollmentEnvelope.body);
 if(e.version!==1||e.kind!=='ytmr-journal-key-escrow-enrollment-v1'||e.namespace!==expectedNamespace||
    e.deploymentDigest!==expectedDeploymentDigest||e.journalKeyDigest!==expectedJournalKeyDigest||e.custodyKeyDigest!==expectedCustodyKeyDigest||
    e.custodyEpoch!==expectedCustodyEpoch||!Array.isArray(e.resources)||e.resources.length!==4||
    e.resources.some((r,i)=>!exact(r,['provider','resourceDigest'])||JSON.stringify(r)!==JSON.stringify({provider:r.provider,resourceDigest:r.resourceDigest})||
     r.provider!==names[i]||!hex(r.resourceDigest))||new Set(e.resources.map(r=>r.resourceDigest)).size!==4||
    !Array.isArray(e.eligible)||!e.eligible.length||e.eligible.some(n=>!names.includes(n))||new Set(e.eligible).size!==e.eligible.length||
    !Number.isSafeInteger(e.issuedAt)||e.issuedAt<=0||!Number.isSafeInteger(e.prepareUntil)||e.prepareUntil<=e.issuedAt||e.prepareUntil-e.issuedAt>300000)throw fail();
 let high=0,mono=0,closed=false,prepared=false;
 function time(){const at=clock(),m=elapsed();if(closed||!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(m)||m<mono){closed=true;throw fail();}high=at;mono=m;return at;}
 const resource=store=>{
  const id=journalStoreIdentity(store);
  if(!id||!e.eligible.includes(id.provider)||!e.resources.some(r=>r.provider===id.provider&&r.resourceDigest===id.resourceDigest))throw fail();
  return id;
 };
 function manifest(ciphertext){
  if(typeof ciphertext!=='string'||ciphertext.length>4096)throw fail();
  return JSON.stringify({version:1,kind:'ytmr-journal-key-escrow-v1',deploymentDigest:e.deploymentDigest,journalKeyDigest:e.journalKeyDigest,
   custodyKeyDigest:e.custodyKeyDigest,custodyEpoch:e.custodyEpoch,envelopeDigest:H(ciphertext),resources:e.resources});
 }
 // One private in-process preparation only. Return ciphertext + unsigned
 // manifest proposal, never the key. Trusted custody must retain this exact
 // candidate and authenticate/sign its manifest before any store write.
 // Restart/retry uses resume, NOT another randomized seal for the same epoch.
 function prepareConfiguredKey(key){
  const at=time();
  if(prepared||at<e.issuedAt||at>=e.prepareUntil)throw fail();
  prepared=true;
  const ciphertext=sealJournalKey({key,deploymentDigest:e.deploymentDigest,custodyPublicKey,custodyKeyDigest:e.custodyKeyDigest,custodyEpoch:e.custodyEpoch});
  const enveloped=JSON.parse(Buffer.from(ciphertext,'base64').toString('utf8'));
  if(enveloped.journalKeyDigest!==e.journalKeyDigest||time()>=e.prepareUntil)throw fail();
  return Object.freeze({version:1,kind:'ytmr-journal-key-escrow-candidate-v1',namespace:e.namespace,enrollmentDigest:expectedEnrollmentDigest,
   manifestBody:manifest(ciphertext),ciphertext});
 }
 function verifyManifest(manifestEnvelope,expectedManifestDigest){
  time();
  const m=canonical(manifestEnvelope?.body,manifestFields);
  if(!hex(expectedManifestDigest)||H(manifestEnvelope.body)!==expectedManifestDigest||m.version!==1||m.kind!=='ytmr-journal-key-escrow-v1'||
     m.deploymentDigest!==e.deploymentDigest||m.journalKeyDigest!==e.journalKeyDigest||m.custodyKeyDigest!==e.custodyKeyDigest||
     m.custodyEpoch!==e.custodyEpoch||!hex(m.envelopeDigest)||JSON.stringify(m.resources)!==JSON.stringify(e.resources))throw fail();
  verify(manifestEnvelope,verifier,manifestEnvelope.body);
  return Object.freeze({...manifestEnvelope});
 }
 function open(signed,expectedManifestDigest,getRecoveryPrivateKey){
  return createJournalKeyEscrow({manifestEnvelope:signed,expectedManifestDigest,verificationKey,verificationKeyDigest,
   expectedDeploymentDigest,expectedJournalKeyDigest,expectedCustodyKeyDigest,expectedCustodyEpoch,readCurrentAuthorization,
   getRecoveryPrivateKey,clock:time,elapsed});
 }
 function resume({candidate,manifestEnvelope,expectedManifestDigest}={}){
  const signed=verifyManifest(manifestEnvelope,expectedManifestDigest);
  if(!exact(candidate,candidateFields)||candidate.version!==1||candidate.kind!=='ytmr-journal-key-escrow-candidate-v1'||
     candidate.namespace!==e.namespace||candidate.enrollmentDigest!==expectedEnrollmentDigest||candidate.manifestBody!==manifest(candidate.ciphertext)||
     candidate.manifestBody!==signed.body)throw fail();
  prepared=true;
  const binding=Object.freeze({...candidate});
  // Deliberately single-provider invocation, no discovered fallback or wake
  // of the other three. Core escrow mandates fresh current signed approval,
  // immutable put-if-absent and exact readback; no key accessible here.
  async function publishTo(store){
   time();resource(store);
   return open(signed,expectedManifestDigest,()=>{throw fail();}).publish(store,binding.ciphertext);
  }
  return Object.freeze({publishTo,productionEligible:false});
 }
 // Recovery needs only the independently retained signed manifest/pins,
 // not another copy of its ciphertext. The one surviving eligible store
 // supplies ciphertext and the core verifies its digest and identity.
 function openRecovery({manifestEnvelope,expectedManifestDigest}={}){
  const signed=verifyManifest(manifestEnvelope,expectedManifestDigest);
  prepared=true;
  // Recover only from the explicitly selected verified copy. Independently
  // enrolled local/private custody must be available; no private key export
  // to a caller or network. An additional distinct signer must authenticate
  // recovery workload and exact same fresh restore proof before local unwrap.
  async function restoreFrom(store,{recipientPrivateKey,consume}={}){
   time();resource(store);
   if(recipientPrivateKey?.type!=='private'||recipientPrivateKey.asymmetricKeyType!=='x25519'||
      H(crypto.createPublicKey(recipientPrivateKey).export({type:'spki',format:'der'}))!==expectedCustodyKeyDigest||typeof consume!=='function')throw fail();
   return open(signed,expectedManifestDigest,async ({request,proof},context)=>{
    const at=time();
    if(request.action!=='restore'||request.manifestDigest!==expectedManifestDigest||request.expiresAt<=at)throw fail();
    verify(proof,verifier,JSON.stringify(request));
    const challenge=Object.freeze({version:1,kind:'ytmr-journal-key-independent-unwrap-v1',namespace:e.namespace,
     enrollmentDigest:expectedEnrollmentDigest,manifestDigest:expectedManifestDigest,custodyKeyDigest:e.custodyKeyDigest,custodyEpoch:e.custodyEpoch,
     restoreAuthorizationDigest:H(JSON.stringify(proof)),nonce:request.nonce,issuedAt:request.issuedAt,expiresAt:request.expiresAt});
    const approval=await readUnwrapAuthorization(challenge,context);
    if(time()>=request.expiresAt)throw fail();verify(approval,unwrapVerifier,JSON.stringify(challenge));
    return recipientPrivateKey;
   }).restore(store,consume);
  }
  return Object.freeze({restoreFrom,productionEligible:false});
 }
 return Object.freeze({prepareConfiguredKey,resume,openRecovery,close:()=>{closed=true;},productionEligible:false});
}
module.exports={createEscrowOrchestration};
