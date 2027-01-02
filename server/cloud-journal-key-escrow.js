'use strict';
// Private journal key custody contract. No environment read, provider
// provisioning, key rotation, public route, or production activation here.
// The host must already possess separately authenticated custody, immutable
// deployment pins and independent current-manifest authorization.
const crypto=require('node:crypto');
const {journalStoreIdentity}=require('./cloud-native-journal-store');
const fail=()=>Object.assign(Error('Journal key custody unavailable'),{code:'JOURNAL_KEY_CUSTODY_UNCONFIRMED'});
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const digestKey=k=>{
 if(!Buffer.isBuffer(k)||k.length!==32||k.equals(Buffer.alloc(32)))throw fail();
 return crypto.createHash('sha256').update('ytmr-native-write-log-key-identity-v1\0').update(k).digest('hex');
};
const b64=(v,n)=>{if(typeof v!=='string')throw fail();const b=Buffer.from(v,'base64');if(b.length!==n||b.toString('base64')!==v)throw fail();return b;};
function pub(pem,type,id){
 let k;try{k=crypto.createPublicKey(pem);}catch{throw fail();}
 if(k.type!=='public'||k.asymmetricKeyType!==type||k.export({type:'spki',format:'pem'})!==pem||
    sha(k.export({type:'spki',format:'der'}))!==id)throw fail();
 return k;
}
const meta=['version','kind','deploymentDigest','journalKeyDigest','custodyKeyDigest','custodyEpoch'];
const envelopeFields=[...meta,'ephemeralPublicKey','nonce','ciphertext','tag'];
const custodyEpoch=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const metadata=x=>Object.fromEntries(meta.map(k=>[k,x[k]]));
function validateMeta(x){return x.version===1&&x.kind==='ytmr-journal-key-escrow-v1'&&['deploymentDigest','journalKeyDigest','custodyKeyDigest'].every(k=>hex(x[k]))&&custodyEpoch(x.custodyEpoch);}
function derive(privateKey,publicKey,m){
 let shared;try{
  shared=crypto.diffieHellman({privateKey,publicKey});
  return Buffer.from(crypto.hkdfSync('sha256',shared,Buffer.from(m.deploymentDigest,'hex'),JSON.stringify(metadata(m)),32));
 }finally{shared?.fill(0);}
}
// The caller supplies the existing 32-byte key in its private process. It is
// not changed, generated, logged or returned. The output is ONLY ciphertext.
function sealJournalKey({key,deploymentDigest,custodyPublicKey,custodyKeyDigest,custodyEpoch:epoch}={}){
 const recipient=pub(custodyPublicKey,'x25519',custodyKeyDigest);
 const m={version:1,kind:'ytmr-journal-key-escrow-v1',deploymentDigest,journalKeyDigest:digestKey(key),custodyKeyDigest,custodyEpoch:epoch};
 if(!validateMeta(m))throw fail();
 const ephemeral=crypto.generateKeyPairSync('x25519'),ephemeralPublicKey=ephemeral.publicKey.export({type:'spki',format:'der'}).toString('base64');
 const nonce=crypto.randomBytes(12),aes=derive(ephemeral.privateKey,recipient,m);
 try{
  const cipher=crypto.createCipheriv('aes-256-gcm',aes,nonce);
  cipher.setAAD(Buffer.from(JSON.stringify({...m,ephemeralPublicKey})));
  const ciphertext=Buffer.concat([cipher.update(key),cipher.final()]);
  return Buffer.from(JSON.stringify({...m,ephemeralPublicKey,nonce:nonce.toString('base64'),ciphertext:ciphertext.toString('base64'),tag:cipher.getAuthTag().toString('base64')})).toString('base64');
 }finally{aes.fill(0);}
}
function decodeEnvelope(encoded){
 if(typeof encoded!=='string'||encoded.length>4096)throw fail();
 const bytes=Buffer.from(encoded,'base64');
 if(bytes.toString('base64')!==encoded)throw fail();
 const raw=bytes.toString('utf8'),e=JSON.parse(raw);
 if(!exact(e,envelopeFields)||!validateMeta(e)||JSON.stringify(Object.fromEntries(envelopeFields.map(k=>[k,e[k]])))!==raw)throw fail();
 b64(e.ephemeralPublicKey,44);b64(e.nonce,12);b64(e.ciphertext,32);b64(e.tag,16);
 return e;
}
function unwrap(encoded,privateKey,m){
 const e=decodeEnvelope(encoded);
 if(privateKey?.type!=='private'||privateKey.asymmetricKeyType!=='x25519'||
    sha(crypto.createPublicKey(privateKey).export({type:'spki',format:'der'}))!==e.custodyKeyDigest||
    JSON.stringify(metadata(e))!==JSON.stringify(metadata(m)))throw fail();
 const ephemeral=crypto.createPublicKey({key:b64(e.ephemeralPublicKey,44),type:'spki',format:'der'});
 if(ephemeral.asymmetricKeyType!=='x25519')throw fail();
 const aes=derive(privateKey,ephemeral,e);
 let part,key;
 try{
  const decipher=crypto.createDecipheriv('aes-256-gcm',aes,b64(e.nonce,12));
  decipher.setAAD(Buffer.from(JSON.stringify({...metadata(e),ephemeralPublicKey:e.ephemeralPublicKey})));
  decipher.setAuthTag(b64(e.tag,16));
  part=decipher.update(b64(e.ciphertext,32));
  key=Buffer.concat([part,decipher.final()]);
  if(digestKey(key)!==m.journalKeyDigest)throw fail();
  return key;
 }catch{key?.fill(0);throw fail();}
 finally{part?.fill(0);aes.fill(0);}
}
function verifyEnvelope(envelope,key,expectedBody){
 if(!exact(envelope,['body','signature'])||envelope.body!==expectedBody||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const bytes=Buffer.from(envelope.signature,'base64url');
 if(bytes.length!==64||bytes.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(expectedBody),key,bytes))throw fail();
}
const manifestFields=[...meta,'envelopeDigest','resources'];
function createJournalKeyEscrow({manifestEnvelope,expectedManifestDigest,verificationKey,verificationKeyDigest,
  expectedDeploymentDigest,expectedJournalKeyDigest,expectedCustodyKeyDigest,expectedCustodyEpoch,readCurrentAuthorization,getRecoveryPrivateKey,
  clock=Date.now,elapsed=()=>performance.now()}={}){
 // Expected digest, deployment, journal key and custody pin MUST survive the
 // Render settings loss out of band. Never take them from a database copy.
 const key=pub(verificationKey,'ed25519',verificationKeyDigest);
 if(![expectedManifestDigest,expectedDeploymentDigest,expectedJournalKeyDigest,expectedCustodyKeyDigest].every(hex)||
    !custodyEpoch(expectedCustodyEpoch)||![readCurrentAuthorization,getRecoveryPrivateKey,clock,elapsed].every(x=>typeof x==='function')||
    typeof manifestEnvelope?.body!=='string'||Buffer.byteLength(manifestEnvelope.body)>8192||sha(manifestEnvelope.body)!==expectedManifestDigest)throw fail();
 verifyEnvelope(manifestEnvelope,key,manifestEnvelope.body);
 const m=JSON.parse(manifestEnvelope.body);
 if(!exact(m,manifestFields)||!validateMeta(m)||m.deploymentDigest!==expectedDeploymentDigest||m.journalKeyDigest!==expectedJournalKeyDigest||
    m.custodyKeyDigest!==expectedCustodyKeyDigest||m.custodyEpoch!==expectedCustodyEpoch||!hex(m.envelopeDigest)||!Array.isArray(m.resources)||m.resources.length!==4||
    m.resources.some((r,i)=>!exact(r,['provider','resourceDigest'])||r.provider!==names[i]||!hex(r.resourceDigest))||
    new Set(m.resources.map(r=>r.resourceDigest)).size!==4||
    JSON.stringify(Object.fromEntries(manifestFields.map(k=>[k,m[k]])))!==manifestEnvelope.body)throw fail();
 const storageId=sha(JSON.stringify(['ytmr-journal-key-escrow-copy-v1',expectedManifestDigest,m.envelopeDigest]));
 let high=0,mono=0,closed=false;
 function now(){const at=clock(),t=elapsed();if(closed||!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(t)||t<mono){closed=true;throw fail();}high=at;mono=t;return at;}
 function select(store){
  const id=journalStoreIdentity(store),expected=m.resources.find(x=>x.provider===id?.provider);
  if(!expected||expected.resourceDigest!==id.resourceDigest)throw fail();
  return expected;
 }
 async function bounded(fn){
  let timer;const controller=new AbortController();
  try{return await Promise.race([Promise.resolve().then(()=>fn({signal:controller.signal})),
   new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail());},4000);})]);}
  finally{clearTimeout(timer);controller.abort();}
 }
 async function authorize(store,action){
  const resource=select(store),issuedAt=now(),end=mono+30000;
  const request=Object.freeze({version:1,kind:'ytmr-journal-key-escrow-authorization-v1',action,manifestDigest:expectedManifestDigest,
   envelopeDigest:m.envelopeDigest,provider:resource.provider,resourceDigest:resource.resourceDigest,storageId,
   nonce:crypto.randomBytes(32).toString('hex'),issuedAt,expiresAt:issuedAt+30000});
  const valid=()=>{if(now()>=request.expiresAt||mono>=end)throw fail();};
  const proof=await bounded(context=>readCurrentAuthorization(request,context));
  valid();verifyEnvelope(proof,key,JSON.stringify(request));
  return {request,proof:Object.freeze({...proof}),valid};
 }
 function checkCopy(encoded){
  if(typeof encoded!=='string'||encoded.length>4096||sha(encoded)!==m.envelopeDigest||JSON.stringify(metadata(decodeEnvelope(encoded)))!==JSON.stringify(metadata(m)))throw fail();
 }
 // Explicitly authorized additive writes only, never overwrite a key/copy.
 // Invoke independently for each pinned database; no quorum requirement.
 async function publish(store,encoded){
  checkCopy(encoded);
  const a=await authorize(store,'publish');a.valid();
  await store.payloadStore.putIfAbsent(storageId,encoded);
  a.valid();
  const actual=await store.payloadStore.read(storageId);a.valid();
  checkCopy(actual);
  if(actual!==encoded)throw fail();
  return Object.freeze({status:'encrypted_copy_verified',provider:select(store).provider,productionEligible:false});
 }
 // The caller must select a single reachable eligible database. Both the
 // current manifest authorization and independently secured private custody
 // must be available; a database cannot authorize its own stale escrow.
 async function restore(store,consume){
  if(typeof consume!=='function')throw fail();
  const a=await authorize(store,'restore');a.valid();
  const encoded=await store.payloadStore.read(storageId);a.valid();checkCopy(encoded);
  let material;
  try{
   // Custodian MUST independently verify this challenge/proof and authenticate
   // the recovery workload before releasing access to the private key.
   const custody=await bounded(context=>getRecoveryPrivateKey(Object.freeze({request:a.request,proof:a.proof}),context));
   a.valid();material=unwrap(encoded,custody,m);a.valid();
   // Private process-only consumption; never return the plaintext key.
   if(await consume(material)!==true)throw fail();
   a.valid();return Object.freeze({status:'key_identity_verified',provider:select(store).provider,authorityGranted:false,productionEligible:false});
  }catch{throw fail();}finally{material?.fill(0);}
 }
 return Object.freeze({publish,restore,productionEligible:false});
}
module.exports={sealJournalKey,createJournalKeyEscrow};
