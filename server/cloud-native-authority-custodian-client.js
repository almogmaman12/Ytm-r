'use strict';
// Real, tightly scoped read-only HTTPS client for independently provisioned
// authority custodians. It cannot mint a lease, access any app DB, elect a
// writer, acknowledge a write, or provision a signer. No production import.
const crypto=require('node:crypto');
const fail=()=>Object.assign(Error('Independent authority custodian unavailable'),{code:'INDEPENDENT_CUSTODIAN_UNCONFIRMED'});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const counter=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const leaseFields=['kind','subject','nonce','issuedAt','expiresAt'];
const admissionFields=['version','kind','deploymentBindingDigest','pinDigest','profileDigest','validatorSetDigest','nonce','issuedAt','expiresAt'];
const paths={lease:'/v1/ytmr/native-authority/lease-read',admission:'/v1/ytmr/native-authority/admission-read'};
const maxResponse=8192,brand=new WeakMap(),hostBrands=new WeakMap();
function keyOf(pem,id){
 let key;try{key=crypto.createPublicKey(pem);}catch{throw fail();}
 if(!hex(id)||key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==pem||sha(key.export({type:'spki',format:'der'}))!==id)throw fail();
 return key;
}
// Versioned, context-bound credential commitment. The 32-byte key remains
// a CSPRNG device secret for HMAC; the two independently derived public
// pins are never usable as credentials. Derive only at host construction,
// not per request. The fixed salt includes the unique scoped endpoint and
// signer identity; old v1 SHA commitments are intentionally not accepted.
function endpointOf(s,mode,signerDigest){
 if(!exact(s,['url','scopeDigest','endpointDigest','authenticationKey','authenticationKeyDigest'])||
    ![s.scopeDigest,s.endpointDigest,s.authenticationKey,s.authenticationKeyDigest].every(hex))throw fail();
 let u;try{u=new URL(s.url);}catch{throw fail();}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.pathname!==paths[mode]||u.href!==s.url)throw fail();
 const auth=Buffer.from(s.authenticationKey,'hex');
 let derived,matched=false;
 try{
  const salt=Buffer.from(JSON.stringify(['ytmr-native-authority-custodian-pins-v2',mode,s.url,s.scopeDigest,signerDigest]));
  derived=crypto.pbkdf2Sync(auth,salt,600000,64,'sha256');
  if(!crypto.timingSafeEqual(derived.subarray(0,32),Buffer.from(s.authenticationKeyDigest,'hex'))||
     !crypto.timingSafeEqual(derived.subarray(32,64),Buffer.from(s.endpointDigest,'hex')))throw fail();
  matched=true;
  return Object.freeze({url:s.url,origin:u.origin,scopeDigest:s.scopeDigest,endpointDigest:s.endpointDigest,authenticationKeyDigest:s.authenticationKeyDigest,auth});
 }finally{derived?.fill(0);if(!matched)auth.fill(0);}
}
function signature(value,key,body){
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(value))throw fail();
 const bytes=Buffer.from(value,'base64url');
 if(bytes.length!==64||bytes.toString('base64url')!==value||!crypto.verify(null,Buffer.from(body),key,bytes))throw fail();
}
async function bodyOf(r){
 if(!r.body?.getReader)throw fail();
 const reader=r.body.getReader(),chunks=[];let length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   length+=value.byteLength;
   if(length>maxResponse){await reader.cancel();throw fail();}
   chunks.push(Buffer.from(value));
  }
 }finally{reader.releaseLock();}
 const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
 const parsed=JSON.parse(text);
 if(JSON.stringify(parsed)!==text)throw fail();
 return parsed;
}
function createNativeAuthorityCustodianClient({mode,signerPublicKey,signerDigest,endpoints,leaseSubject,admissionPin,reserve,
 fetchImpl=globalThis.fetch,clock=Date.now,elapsed=()=>performance.now()}={}){
 if(!Object.hasOwn(paths,mode)||!Array.isArray(endpoints)||endpoints.length<1||endpoints.length>2||
   ![reserve,fetchImpl,clock,elapsed].every(x=>typeof x==='function'))throw fail();
 const key=keyOf(signerPublicKey,signerDigest);
 let admission;
 if(mode==='lease'){
  if(!hex(leaseSubject)||admissionPin!==undefined)throw fail();
 }else{
  if(leaseSubject!==undefined||!exact(admissionPin,['deploymentBindingDigest','validatorSetDigest','profileDigests'])||
    ![admissionPin.deploymentBindingDigest,admissionPin.validatorSetDigest].every(hex)||
    !Array.isArray(admissionPin.profileDigests)||admissionPin.profileDigests.length<1||admissionPin.profileDigests.length>4||
    !admissionPin.profileDigests.every(hex)||new Set(admissionPin.profileDigests).size!==admissionPin.profileDigests.length)throw fail();
  admission=Object.freeze({...admissionPin,profileDigests:Object.freeze([...admissionPin.profileDigests])});
 }
 const bindings=[];
 try{
  for(const s of endpoints)bindings.push(endpointOf(s,mode,signerDigest));
  // Context-bound commitments differ even for reused credentials. Enforce
  // actual credential separation with a timing-safe comparison, never log
  // or expose the underlying key. Routes of one signer are still one vote.
  if(new Set(bindings.map(b=>b.origin)).size!==bindings.length||
     new Set(bindings.map(b=>b.authenticationKeyDigest)).size!==bindings.length||
     new Set(bindings.map(b=>b.scopeDigest)).size!==bindings.length||
     bindings.length===2&&crypto.timingSafeEqual(bindings[0].auth,bindings[1].auth))throw fail();
 }catch{for(const b of bindings)b.auth.fill(0);throw fail();}
 let high=0,mono=0,closed=false,busy=false;
 function time(){
  const at=clock(),m=elapsed();
  if(closed||!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(m)||m<mono){close();throw fail();}
  high=at;mono=m;return at;
 }
 function close(){closed=true;for(const b of bindings)b.auth.fill(0);}
 function validate(request){
  const fields=mode==='lease'?leaseFields:admissionFields;
  if(!exact(request,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,request[k]])))!==JSON.stringify(request)||
    !hex(request.nonce)||!Number.isSafeInteger(request.issuedAt)||!Number.isSafeInteger(request.expiresAt)||
    request.issuedAt<=0||request.issuedAt>time()||request.expiresAt<=high||
    request.expiresAt-request.issuedAt>(mode==='lease'?60000:30000))throw fail();
  if(mode==='lease'){
   if(request.kind!=='ytmr-owner-lease-v1'||request.subject!==leaseSubject)throw fail();
  }else if(request.version!==1||request.kind!=='ytmr-native-host-admission-v1'||request.deploymentBindingDigest!==admission.deploymentBindingDigest||
    request.validatorSetDigest!==admission.validatorSetDigest||!admission.profileDigests.includes(request.profileDigest)||!hex(request.pinDigest))throw fail();
  return Object.freeze(structuredClone(request));
 }
 function verify(response,request){
  if(mode==='admission'){
   if(!exact(response,['body','signature'])||response.body!==JSON.stringify(request))throw fail();
   signature(response.signature,key,response.body);
  }else{
   if(!exact(response,['revision','digest','index','headDigest','signature'])||
    !counter(response.revision)||!counter(response.index)||![response.digest,response.headDigest].every(hex))throw fail();
   signature(response.signature,key,JSON.stringify([request,response.revision,response.digest,response.index,response.headDigest]));
  }
  return Object.freeze(response);
 }
 async function read(input,{signal}={}){
  if(busy||signal?.aborted)throw fail();
  busy=true;
  try{
   const request=validate(input),body=JSON.stringify(request),deadline=mono+Math.min(4000,request.expiresAt-high);
   const valid=()=>{if(signal?.aborted||time()>=request.expiresAt||mono>=deadline)throw fail();};
   for(const b of bindings){
    valid();
    if(await reserve(Object.freeze({mode,endpointDigest:b.endpointDigest,scopeDigest:b.scopeDigest,requests:1,maxResponseBytes:maxResponse}))!==true)throw fail();
    valid();
    const mac=crypto.createHmac('sha256',b.auth).update(JSON.stringify(['ytmr-native-authority-custodian-read-v2',b.endpointDigest,b.scopeDigest,body])).digest('hex');
    const ctl=new AbortController();let timer,r;
    const abort=()=>ctl.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)ctl.abort();
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(fail());},Math.max(1,deadline-mono));});
    try{
     try{
      r=await Promise.race([fetchImpl(b.url,{method:'POST',redirect:'manual',credentials:'omit',cache:'no-store',signal:ctl.signal,
       headers:{'content-type':'application/json','accept':'application/json','x-ytmr-custodian-scope':b.scopeDigest,'x-ytmr-custodian-auth':mac},body}),timeout]);
     }catch{
      // Only a missing transport response can try the alternate pinned
      // endpoint of this SAME signer. A received denial, redirect or bad
      // proof is terminal, not a reason to choose another authority.
      valid();continue;
     }
     valid();
     if(r.status!==200||r.redirected===true||r.url!==b.url||
       !/^application\/json(?:\s*;|$)/i.test(r.headers?.get('content-type')||''))throw fail();
     const response=await Promise.race([bodyOf(r),timeout]);valid();
     return verify(response,request);
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);ctl.abort();}
   }
   throw fail();
  }catch{throw fail();}finally{busy=false;}
 }
 const api=mode==='lease'?Object.freeze({publicKey:signerPublicKey,read,transfer:async()=>{throw fail();},close,productionEligible:false}):
  Object.freeze({readAdmission:read,close,productionEligible:false});
 brand.set(api,Object.freeze({mode,signerDigest,signerPublicKey,leaseSubject,admissionPin:admission,endpointDigests:Object.freeze(bindings.map(b=>b.endpointDigest))}));
 return api;
}
// Actual private composition into the existing native fleet admission
// boundary. No fixture or unknown callback can substitute for these clients.
// This composition deliberately does not discover or transfer owners; the
// current trusted deployment must separately provide a native data/journal
// configuration and real qualified signer/retention resources.
function createCustodianBoundNativeFleetAdmission({deployment,initial,leaseCustodians,admissionCustodian,configuration,
 serviceOptions,requestIdentity=null,hostDeviceBootstrap=null,clock=Date.now,elapsed=()=>performance.now()}={}){
 if(!Array.isArray(leaseCustodians)||leaseCustodians.length!==3||typeof configuration!=='function')throw fail();
 const leases=leaseCustodians.map(c=>brand.get(c)),admit=brand.get(admissionCustodian);
 if(leases.some(x=>x?.mode!=='lease')||admit?.mode!=='admission'||new Set(leases.map(x=>x.signerDigest)).size!==3||
    leases.some(x=>x.signerDigest===admit.signerDigest))throw fail();
 const ids=leases.map(x=>x.signerDigest).sort();
 const fields=['namespace','generation','authorityDigest','resourceDigest','qualificationDigest','journalResourceDigest','deploymentDigest','verificationKeyDigest','journalKeyDigest'];
 if(!initial||!fields.every(k=>hex(initial[k])))throw fail();
 const subject=sha(JSON.stringify(['ytmr-lease-membership-v1',...fields.map(k=>initial[k]),initial.provider,initial.epoch,
  initial.uncertaintyMs,initial.commitMarginMs,ids]));
 if(leases.some(v=>v.leaseSubject!==subject)||admit.admissionPin.validatorSetDigest!==sha(JSON.stringify(ids)))throw fail();
 // Existing admission independently recomputes the deployment and profile
 // pins and verifies signatures. A mismatched admission endpoint rejects
 // the actual signed challenge before any native pool is built.
 const host=require('./cloud-native-fleet-admission').createNativeFleetAdmission({deployment,initial,validators:leaseCustodians,
  admissionVerificationKey:admit.signerPublicKey,admissionVerificationKeyDigest:admit.signerDigest,
  readAdmission:admissionCustodian.readAdmission,configuration,discover:async()=>[],serviceOptions,requestIdentity,hostDeviceBootstrap,clock,elapsed});
 // Preserve exact provenance for private startup composition. This proves
 // construction from real branded HTTPS clients, not hosted qualification.
 const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
 hostBrands.set(host,freeze({deployment:structuredClone(deployment),initial:structuredClone(initial),
  custodians:[...leases.map(x=>({mode:x.mode,signerDigest:x.signerDigest,endpointDigests:[...x.endpointDigests]})),
   {mode:admit.mode,signerDigest:admit.signerDigest,endpointDigests:[...admit.endpointDigests]}],
  hostBootstrapVerifierDigest:require('./cloud-native-host-device-bootstrap').hostDeviceBootstrapVerifierDigest(hostDeviceBootstrap)}));
 return host;
}
module.exports={createNativeAuthorityCustodianClient,createCustodianBoundNativeFleetAdmission,custodianClientIdentity:client=>brand.get(client)||null,custodianHostIdentity:host=>hostBrands.get(host)||null};
