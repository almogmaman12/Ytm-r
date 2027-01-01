'use strict';
// Read-only owner-report assessment, never a writer or experiment launcher.
// Configuration and independently authenticated GET-only metadata observers
// are trusted server-side dependencies, not environment/UI request values.
// No defaults read provider credentials, fetch, inspect a DB, or load evidence.
const providers=Object.freeze(['Cloudflare D1','Turso']);
const fields=['provider','contract','accountDigest','databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'];
const observedFields=['status','source','observedAt','descriptor','metadataDigest','inventoryDigest','nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const validTime=x=>Number.isSafeInteger(x)&&x>0;
const descriptor=(x,p)=>exact(x,fields)&&x.provider===p&&typeof x.contract==='string'&&x.contract.length<128&&fields.slice(2).every(k=>hex(x[k]));
const reasons=new Set(['clock_unconfirmed','evidence_unconfirmed','evidence_signature_unconfirmed','hosted_proof_required','scope_or_build_mismatch','evidence_expired_or_unconfirmed','required_checks_unconfirmed','candidate_metadata_unconfirmed','candidate_metadata_changed','read_unconfirmed']);
const REFRESH=300000;
const status=(provider,state,reason,checkedAt=null)=>({provider,status:state,reason,checkedAt,capabilityConfirmed:false,productionEligible:false});
function boundedObservation(x,provider){
 if(!exact(x,observedFields)||!descriptor(x.descriptor,provider)||!hex(x.metadataDigest)||!hex(x.inventoryDigest)||!validTime(x.observedAt)||
    typeof x.status!=='string'||x.status.length>32||typeof x.source!=='string'||x.source.length>64||
    ['nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified'].some(k=>typeof x[k]!=='boolean'))return null;
 return {...x,descriptor:{...x.descriptor}};
}
function createNativeEvidenceAssessment({configuration,observers,now=Date.now,canObserve=()=>true}={}){
 const clock=()=>{try{const at=now();return validTime(at)?at:null;}catch{return null;}};
 const slots=providers.map(provider=>{
  const blocked=(state,reason)=>({provider,current:status(provider,state,reason),flight:null,lastAttempt:null});
  if(!configuration||!Object.hasOwn(configuration,provider))return blocked('not_configured','candidate_not_configured');
  const c=configuration[provider],observer=observers&&Object.hasOwn(observers,provider)?observers[provider]:null;
  if(!c||!exact(c,['candidate','excludedLiveResourceDigests','verificationKey','verificationKeyDigest','evidence']))return blocked('blocked','configuration_unconfirmed');
  if(!c.candidate)return blocked('not_configured','candidate_not_configured');
  if(!descriptor(c.candidate,provider)||!Array.isArray(c.excludedLiveResourceDigests)||c.excludedLiveResourceDigests.length<1||c.excludedLiveResourceDigests.length>4096||
     !Array.from({length:c.excludedLiveResourceDigests.length},(_,i)=>Object.hasOwn(c.excludedLiveResourceDigests,i)&&hex(c.excludedLiveResourceDigests[i])).every(Boolean)||new Set(c.excludedLiveResourceDigests).size!==c.excludedLiveResourceDigests.length)
   return blocked('blocked','configuration_unconfirmed');
  if(!c.verificationKey||!c.verificationKeyDigest)return blocked('blocked','trusted_verifier_unavailable');
  if(typeof c.verificationKey!=='string'||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(c.verificationKey)||!hex(c.verificationKeyDigest))
   return blocked('blocked','configuration_unconfirmed');
  if(!c.evidence)return blocked('blocked','signed_evidence_unavailable');
  if(!exact(c.evidence,['body','signature'])||typeof c.evidence.body!=='string'||Buffer.byteLength(c.evidence.body)>16384||typeof c.evidence.signature!=='string'||c.evidence.signature.length>128)
   return blocked('blocked','evidence_unconfirmed');
  if(!exact(observer,['observe','reserve'])||typeof observer.observe!=='function'||typeof observer.reserve!=='function')return blocked('blocked','trusted_observer_unavailable');
  const observe=observer.observe.bind(observer),reserve=observer.reserve.bind(observer);
  const candidate=Object.freeze({...c.candidate}),excludedLiveResourceDigests=Object.freeze([...c.excludedLiveResourceDigests]),
   evidence=Object.freeze({...c.evidence}),verificationKey=c.verificationKey,verificationKeyDigest=c.verificationKeyDigest;
  // The observer must perform a fresh real provider-authenticated metadata
  // GET for this invocation and separately verify exact binding, principal
  // scope, absence of unrelated access and free entitlement. Preflight
  // visibility, cached responses or declarations alone are not evidence.
  const observeCandidate=async({signal})=>{
   const permitted=()=>!signal.aborted&&typeof canObserve==='function'&&canObserve()===true;
   if(!permitted())return null;
   // Reserve from already observed provider budgets; reserve is a trusted
   // in-memory admission hook, not another provider request. The observer
   // itself must account for its bounded GET set and honor cancellation.
   if(await reserve({provider,candidate,signal})!==true||!permitted())return null;
   return boundedObservation(await observe({provider,candidate,excludedLiveResourceDigests,signal}),provider);
  };
  return {provider,current:status(provider,'not_run','explicit_verification_required'),flight:null,lastAttempt:null,
    options:{candidate,excludedLiveResourceDigests,verificationKey,verificationKeyDigest,readEvidence:async()=>evidence,observeCandidate,now}};
 });
 function view(){
  const at=clock();
  return Object.fromEntries(slots.map(s=>{
   let r=s.current;
   if(s.options){
    if(at===null||s.lastAttempt!==null&&at<s.lastAttempt)r=status(s.provider,'blocked','clock_unconfirmed');
    else if(s.flight)r=status(s.provider,'running','verification_in_progress',s.lastAttempt);
    else if(r.capabilityConfirmed&&(at<r.checkedAt||at>=r.expiresAt||at-r.checkedAt>=REFRESH))
     r=status(s.provider,'stale','refresh_required',r.checkedAt);
   }
   return [s.provider,{...r}];
  }));
 }
 function run(s){
  if(!s.options)return Promise.resolve();
  if(s.flight)return s.flight;
  const at=clock();
  if(at===null||s.lastAttempt!==null&&at<s.lastAttempt)return Promise.resolve();
  if(s.lastAttempt!==null&&at-s.lastAttempt<REFRESH)return Promise.resolve();
  s.lastAttempt=at;
  s.flight=(async()=>{
   try{
    const {nativeQualification}=await import('./cloud-native-qualification.mjs');
    const assessor=nativeQualification({...s.options,timeoutMs:15000});
    const r=await assessor.assess();
    if(r?.provider===s.provider&&r.status==='capability_confirmed'&&r.capabilityConfirmed===true&&r.productionEligible===false&&validTime(r.checkedAt)&&validTime(r.expiresAt)&&r.expiresAt>r.checkedAt)
     s.current={...status(s.provider,'capability_confirmed',null,r.checkedAt),expiresAt:r.expiresAt,capabilityConfirmed:true};
    else s.current=status(s.provider,'blocked',reasons.has(r?.reason)?r.reason:'verification_unconfirmed',validTime(r?.checkedAt)?r.checkedAt:null);
   }catch{s.current=status(s.provider,'blocked','configuration_unconfirmed',at);}
  })().finally(()=>{s.flight=null;});
  return s.flight;
 }
 // Called only from the existing authenticated owner manual verification
 // path. No startup/background scheduling; view() never sends requests.
 async function refresh(){await Promise.all(slots.map(run));return view();}
 return Object.freeze({view,refresh,productionEligible:false});
}
module.exports={createNativeEvidenceAssessment};
