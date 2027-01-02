'use strict';
// A fixed private *qualification* read, never a physical storage/quota
// observation or user-supplied operation. No signer, credentials, provider
// discovery, connection opening, renewal or production registration here.
const c=require('node:crypto'),{argsDigest}=require('./cloud-native-request-identity');
const fail=()=>Error('Qualified logical storage admission unconfirmed');
const sha=v=>c.createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const dec=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const fields=['namespace','deploymentDigest','generation','provider','resourceDigest','authorityDigest','epoch','revision','index','headDigest','digest','qualificationDigest','journalResourceDigest','verificationKeyDigest','journalKeyDigest'];
const names=Object.freeze(['ytmr_devices_v1']),args=Object.freeze([names]);
const verifyKeys=new WeakMap(),claimResources=new WeakMap(),grants=new WeakMap(),results=new WeakMap();
function pinOf(p){
 if(!p||!['Cloudflare D1','Turso'].includes(p.provider)||!fields.filter(k=>!['provider','epoch','revision','index'].includes(k)).every(k=>hex(p[k]))||
 !['epoch','revision','index'].every(k=>dec(p[k]))||p.epoch==='0'||p.index==='0')throw fail();
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,p[k]])));
}
const pinDigest=p=>sha(JSON.stringify(['ytmr-retained-logical-storage-pin-v1',pinOf(p)]));
const scopeOf=(p,plan,namedPlan,admission,requestId)=>sha(JSON.stringify(['ytmr-isolated-logical-storage-scope-v1',pinDigest(p),plan,namedPlan,admission,requestId,argsDigest(args)]));
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
function createLogicalStorageQualificationVerifier({verificationKey,verificationKeyDigest,qualificationPlanDigest,namedPlanDigest,syntheticAdmissionDigest,operationRequestId,claimResourceDigest,claimOnce,readProof,reserve,clock=Date.now,elapsed=()=>performance.now()}={}){
 let key;try{key=c.createPublicKey(verificationKey);}catch{throw fail();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==verificationKey||sha(key.export({type:'spki',format:'der'}))!==verificationKeyDigest||
 !hex(qualificationPlanDigest)||!hex(namedPlanDigest)||!hex(syntheticAdmissionDigest)||!uuid(operationRequestId)||!hex(claimResourceDigest)||![claimOnce,readProof,reserve,clock,elapsed].every(f=>typeof f==='function'))throw fail();
 let high=0,mono=0,closed=false,spent=false;
 const operationKey=sha(JSON.stringify(['ytmr-isolated-logical-storage-once-v1',operationRequestId]));
 const time=()=>{const at=clock(),m=elapsed();if(closed||!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(m)||m<mono){closed=true;throw fail();}high=at;mono=m;return at;};
 async function authorize(input){
  const p=pinOf(input),at=time(),deadline=mono+15000,scope=scopeOf(p,qualificationPlanDigest,namedPlanDigest,syntheticAdmissionDigest,operationRequestId);
  if([p.verificationKeyDigest,p.journalKeyDigest].includes(verificationKeyDigest)||claimResourceDigest===p.resourceDigest||spent)throw fail();
  // The fixed operation UUID is spent for this verifier before any await,
  // across all generations. Across verifier/process restart the separate
  // enrolled durable claim authority must atomically claim the same stable
  // key, independent of pin/provider/nonce, before reserving any meter.
  spent=true;
  const request=Object.freeze({version:1,kind:'ytmr-isolated-retained-logical-storage-read-v1',pinDigest:pinDigest(p),provider:p.provider,resourceDigest:p.resourceDigest,
   qualificationPlanDigest,namedPlanDigest,syntheticAdmissionDigest,hostScope:scope,method:'measureTableStorage',requestId:operationRequestId,argsDigest:argsDigest(args),metric:'sqlite_cast_blob_payload_bytes',
   maxNativeRequests:1,appStatements:1,maxLogicalSampleRows:65,maxControlStatements:10,issuedAt:at,expiresAt:at+15000,nonce:c.randomBytes(32).toString('hex')});
  const valid=()=>{try{return time()<request.expiresAt&&mono<deadline;}catch{return false;}};
  async function bounded(fn){let timer;const ctl=new AbortController();try{return await Promise.race([Promise.resolve().then(()=>fn(ctl.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);}finally{clearTimeout(timer);ctl.abort();}}
  const claimRequest=Object.freeze({version:1,kind:'ytmr-isolated-logical-storage-durable-claim-v1',operationKey,claimResourceDigest,
   requestId:request.requestId,requestDigest:sha(JSON.stringify(request)),requestNonce:request.nonce,issuedAt:request.issuedAt,expiresAt:request.expiresAt});
  // A genuine independently retained atomic put-if-absent must reject
  // already-spent keys, even after restart or transfer. A signature alone
  // cannot make that external durable store real: no such issuer/store is
  // enrolled in production, and absence/unknown/conflict denies before reserve.
  const claimed=await bounded(signal=>claimOnce(claimRequest,{signal}));
  if(!valid()||!exact(claimed,['body','signature'])||typeof claimed.body!=='string'||Buffer.byteLength(claimed.body)>4096||typeof claimed.signature!=='string')throw fail();
  const claim=JSON.parse(claimed.body);
  if(!exact(claim,['request','status','durableClaimReceiptDigest'])||JSON.stringify(claim.request)!==JSON.stringify(claimRequest)||
   claim.status!=='durably_claimed_new' || !hex(claim.durableClaimReceiptDigest)||claimed.body!==JSON.stringify(claim))throw fail();
  const claimSig=Buffer.from(claimed.signature,'base64url');
  if(claimSig.length!==64||claimSig.toString('base64url')!==claimed.signature||!c.verify(null,Buffer.from(claimed.body),key,claimSig))throw fail();
  // Authenticate the exact official provider meter reservation only after
  // independently signed one-shot claim proof. Do not retry on uncertainty.
  const reservedRequest=Object.freeze({...request,operationKey,claimResourceDigest,durableClaimReceiptDigest:claim.durableClaimReceiptDigest});
  const meter=await bounded(signal=>reserve(reservedRequest,{signal}));
  if(!valid()||!exact(meter,['provider','resourceDigest','scope','requestId','source','receiptDigest','noOverage','expiresAt'])||
   meter.provider!==p.provider||meter.resourceDigest!==p.resourceDigest||meter.scope!==scope||meter.requestId!==request.requestId||
   meter.source!=='provider_official'||meter.noOverage!==true||!hex(meter.receiptDigest)||!Number.isSafeInteger(meter.expiresAt)||meter.expiresAt<request.expiresAt)throw fail();
  const challenge=Object.freeze({...reservedRequest,meterReservationReceiptDigest:meter.receiptDigest});
  const proof=await bounded(signal=>readProof(challenge,{signal}));
  if(!valid()||!exact(proof,['body','signature'])||proof.body!==JSON.stringify(challenge)||typeof proof.signature!=='string')throw fail();
  const sig=Buffer.from(proof.signature,'base64url');
  if(sig.length!==64||sig.toString('base64url')!==proof.signature||!c.verify(null,Buffer.from(proof.body),key,sig))throw fail();
  const grant=Object.freeze({scope,valid});
  grants.set(grant,{pin:pinDigest(p),verifier:verificationKeyDigest,used:false,requestId:request.requestId,meterDigest:meter.receiptDigest,claimDigest:claim.durableClaimReceiptDigest,operationKey,expiresAt:request.expiresAt});
  return grant;
 }
 const api=Object.freeze({authorize,productionEligible:false});verifyKeys.set(api,verificationKeyDigest);claimResources.set(api,claimResourceDigest);return api;
}
function consumeLogicalStorageGrant(grant,p,verifier,scope){
 const x=grants.get(grant);
 if(!x||x.used||x.pin!==pinDigest(p)||x.verifier!==verifyKeys.get(verifier)||grant.scope!==scope||grant.valid()!==true)throw fail();
 x.used=true;return Object.freeze({names,requestId:x.requestId,meterReservationReceiptDigest:x.meterDigest,validThrough:x.expiresAt});
}
function markLogicalStorageResult(grant,value,p,verifier){
 const x=grants.get(grant);
 if(!x?.used||x.result!==undefined||x.pin!==pinDigest(p)||x.verifier!==verifyKeys.get(verifier)||grant.valid()!==true||value?.logicalStorage?.provider!==p.provider||
  value.logicalStorage.revision!==p.revision||value.logicalStorage.nativeActionCompleted!==true||value.logicalStorage.hostedActionVerified!==false)throw fail();
 require('./cloud-sqlite-logical-storage-registry').projectLogicalStorageForCloudManager(value);
 x.result=value;results.set(value,{grant,pin:x.pin});return value;
}
function isLogicalStorageResult(value,grant,p){const v=results.get(value);return !!v&&v.grant===grant&&v.pin===pinDigest(p)&&grant.valid()===true;}
// Hash-only local execution trace for the future hosted operator to bind
// into its own actual independently signed evidence. Never a hosted receipt.
function logicalStorageExecutionEvidence(value){
 const r=results.get(value),g=r&&grants.get(r.grant);if(!r||!g||g.result!==value)throw fail();
 return Object.freeze({kind:'retained-logical-storage-local-execution-v1',requestId:g.requestId,pinDigest:r.pin,
  meterReservationReceiptDigest:g.meterDigest,durableClaimReceiptDigest:g.claimDigest,operationKey:g.operationKey,resultDigest:sha(JSON.stringify(value)),nativeReadBatch:true,historicalExecutionOnly:true,hostedActionVerified:false});
}
module.exports={logicalStorageExecutionEvidence,createLogicalStorageQualificationVerifier,logicalStorageVerifierDigest:v=>verifyKeys.get(v)||null,logicalStorageClaimResourceDigest:v=>claimResources.get(v)||null,consumeLogicalStorageGrant,markLogicalStorageResult,isLogicalStorageResult,isLogicalStorageResultForGrant:(value,grant)=>results.get(value)?.grant===grant&&grant?.valid()===true};
