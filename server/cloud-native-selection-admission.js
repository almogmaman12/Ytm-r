'use strict';
// Source-only signed selection evidence gate. Never grants a lease, starts a
// provider, emits an ACK, calls a provider or changes existing transfer fences.
const c=require('node:crypto');
const {evaluateSelection,policySettings}=require('./cloud-selection-policy');
const fail=()=>Error('Native selection unconfirmed');
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const decimal=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const goodTime=x=>Number.isSafeInteger(x)&&x>0;
const fraction=x=>Number.isFinite(x)&&x>=0&&x<=1;
const fresh=(x,at,max=30000)=>goodTime(x)&&x<=at&&at-x<=max;
const names=['Neon','Supabase','Cloudflare D1','Turso'],alias=n=>n==='Cloudflare D1'?'D1':n;
const pinFields=['namespace','deploymentDigest','generation','provider','resourceDigest','authorityDigest','epoch','revision','digest','index','headDigest','qualificationDigest','journalResourceDigest','verificationKeyDigest','journalKeyDigest','uncertaintyMs','commitMarginMs'];
const profileFields=['provider','resourceDigest','qualificationDigest','journalDomain','journalResourceDigest','verificationKeyDigest','journalKeyDigest','custodyDigest','budgetDigest','retentionResourceDigest'];
const configFields=['namespace','deploymentDigest','releaseDigest','hostedEvidenceDigest','legacyRetirementDigest','profiles'];
const meterKeys={
 Neon:{transfer:['project','month','MB'],compute:['project','month','CUh'],storage:['project','storage','MB']},
 Supabase:{storage:['database','storage','MB'],egress:['account','month','MB'],cached_egress:['account','month','MB']},
 'Cloudflare D1':{rows_read:['account','day','rows'],rows_written:['account','day','rows'],storage:['database','storage','MB'],account_storage:['account','storage','MB']},
 Turso:{rows_read:['account','month','rows'],rows_written:['account','month','rows'],storage:['account','storage','MB']}
};
const meterFields=['scope','period','unit','used','limit','source','limitSource','quality','observedAt','startAt','resetAt','inventoryComplete','receiptDigest'];
function pinOf(p){
 if(!exact(p,pinFields)||!names.includes(p.provider)||!pinFields.filter(k=>!['provider','epoch','revision','index','uncertaintyMs','commitMarginMs'].includes(k)).every(k=>hex(p[k]))||
 !['epoch','revision','index'].every(k=>decimal(p[k]))||p.epoch==='0'||p.index==='0'||![p.uncertaintyMs,p.commitMarginMs].every(goodTime)||p.uncertaintyMs+p.commitMarginMs>30000)throw fail();
 return Object.freeze(Object.fromEntries(pinFields.map(k=>[k,p[k]])));
}
const pinDigest=p=>sha(JSON.stringify(['ytmr-native-selection-pin-v1',...pinFields.map(k=>p[k])]));
function configuration(d){
 if(!exact(d,configFields)||!configFields.slice(0,-1).every(k=>hex(d[k]))||!Array.isArray(d.profiles)||d.profiles.length<1||d.profiles.length>4)throw fail();
 const profiles=d.profiles.map(p=>{
  if(!exact(p,profileFields)||!names.includes(p.provider)||!['Cloudflare DO','SQL quorum'].includes(p.journalDomain)||!profileFields.filter(k=>!['provider','journalDomain'].includes(k)).every(k=>hex(p[k])))throw fail();
  return Object.freeze(Object.fromEntries(profileFields.map(k=>[k,p[k]])));
 });
 if(new Set(profiles.map(p=>p.provider)).size!==profiles.length||new Set(profiles.map(p=>p.resourceDigest)).size!==profiles.length)throw fail();
 return Object.freeze({...Object.fromEntries(configFields.slice(0,-1).map(k=>[k,d[k]])),profiles:Object.freeze(profiles)});
}
function quotaOf(provider,meters,at){
 const expected=meterKeys[provider];
 if(!exact(meters,Object.keys(expected)))throw fail();
 let remaining=1,observedAt=at,resetAt=Number.MAX_SAFE_INTEGER;
 for(const [key,[scope,period,unit]] of Object.entries(expected)){
  const m=meters[key];
  if(!exact(m,meterFields)||m.scope!==scope||m.period!==period||m.unit!==unit||!Number.isFinite(m.used)||m.used<0||!Number.isFinite(m.limit)||m.limit<=0||
   m.source!=='provider'||m.limitSource!=='provider'||m.quality!=='verified'||!fresh(m.observedAt,at,2*3600000)||m.inventoryComplete!==true||!hex(m.receiptDigest))throw fail();
  if(period==='storage'){if(m.startAt!==null||m.resetAt!==null)throw fail();}
  else{
   if(!goodTime(m.startAt)||!goodTime(m.resetAt)||m.startAt>m.observedAt||m.observedAt>at||at>=m.resetAt||m.resetAt<=m.startAt)throw fail();
   if(period==='day'&&(m.startAt!==Math.floor(at/86400000)*86400000||m.resetAt!==m.startAt+86400000))throw fail();
   resetAt=Math.min(resetAt,m.resetAt);
  }
  observedAt=Math.min(observedAt,m.observedAt);
  remaining=Math.min(remaining,Math.max(0,1-m.used/m.limit));
 }
 return {complete:true,remainingFraction:remaining,observedAt,pressure:remaining<.25?'critical':remaining<.5?'watch':'normal',resetAt};
}
const observationsFields=['pin','observedAt','healthySince','checkpointAt','checkpointReceiptDigest','meters','forecast','latency','stability','transferCost'];
const branded=new WeakSet();
function createNativeSelectionAdmission({deployment,verificationKey,verificationKeyDigest,readEvidence,settings={},clock=Date.now,elapsed=()=>performance.now()}={}){
 const d=configuration(structuredClone(deployment)),policy=policySettings(settings);
 let key;try{key=c.createPublicKey(verificationKey);}catch{throw fail();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==verificationKey||sha(key.export({type:'spki',format:'der'}))!==verificationKeyDigest||
 ![readEvidence,clock,elapsed].every(f=>typeof f==='function')||d.profiles.some(p=>p.verificationKeyDigest===verificationKeyDigest))throw fail();
 const deploymentBindingDigest=sha(JSON.stringify(d));
 let high=0,mono=0,closed=false,selected=null,flight=false;
 const time=()=>{const at=clock(),m=elapsed();if(closed||!goodTime(at)||at<high||!Number.isFinite(m)||m<mono){closed=true;selected=null;throw fail();}high=at;mono=m;return at;};
 function profile(p){
  const f=d.profiles.find(x=>x.provider===p.provider);
  if(p.namespace!==d.namespace||p.deploymentDigest!==d.deploymentDigest||!f||!['resourceDigest','qualificationDigest','journalResourceDigest','journalKeyDigest','verificationKeyDigest'].every(k=>f[k]===p[k]))throw fail();
  return f;
 }
 function observation(x,source,at,current=false){
  if(!exact(x,observationsFields))throw fail();
  const p=pinOf(x.pin),f=profile(p),old=profile(source);
  if(current?pinDigest(p)!==pinDigest(source):
    p.provider===source.provider||p.epoch!==String(BigInt(source.epoch)+1n)||p.authorityDigest===source.authorityDigest||p.revision!==source.revision||p.digest!==source.digest||
    p.journalKeyDigest!==source.journalKeyDigest||f.journalDomain!==old.journalDomain)throw fail();
  if(!fresh(x.observedAt,at)||!fresh(x.checkpointAt,at)||!goodTime(x.healthySince)||x.healthySince>x.observedAt||!hex(x.checkpointReceiptDigest))throw fail();
  const q=quotaOf(p.provider,x.meters,at),forecast=x.forecast,latency=x.latency,stability=x.stability,cost=x.transferCost;
  if(!exact(forecast,['remainingFraction','observedAt','receiptDigest'])||!fraction(forecast.remainingFraction)||!fresh(forecast.observedAt,at,2*3600000)||!hex(forecast.receiptDigest)||
   !exact(latency,['ms','observedAt','receiptDigest','sampleCount','comparisonDigest'])||!Number.isFinite(latency.ms)||latency.ms<0||latency.ms>120000||!fresh(latency.observedAt,at,2*3600000)||!hex(latency.receiptDigest)||!Number.isSafeInteger(latency.sampleCount)||latency.sampleCount<3||latency.sampleCount>24||!hex(latency.comparisonDigest)||
   !exact(stability,['successFraction','observedAt','receiptDigest','sampleCount','comparisonDigest'])||!fraction(stability.successFraction)||!fresh(stability.observedAt,at,2*3600000)||!hex(stability.receiptDigest)||!Number.isSafeInteger(stability.sampleCount)||stability.sampleCount<3||stability.sampleCount>24||!hex(stability.comparisonDigest))throw fail();
  if(current?cost!==null:!exact(cost,['fraction','observedAt','epoch','revision','digest','receiptDigest','bounded'])||!fraction(cost.fraction)||!fresh(cost.observedAt,at)||cost.epoch!==source.epoch||cost.revision!==source.revision||cost.digest!==source.digest||!hex(cost.receiptDigest)||cost.bounded!==true)throw fail();
  const latest=Math.min(x.observedAt,x.checkpointAt,cost?.observedAt??at,q.observedAt+2*3600000-30000,forecast.observedAt+2*3600000-30000,latency.observedAt+2*3600000-30000,stability.observedAt+2*3600000-30000,q.resetAt-30000);
  return {pin:p,checkedAt:latest,quota:q,policy:{certified:true,connected:true,synchronized:true,observedAt:x.observedAt,checkpointAt:x.checkpointAt,healthySince:x.healthySince,quota:q,forecast,latency,stability,...(cost?{transferCost:cost}:{})},
   measurement:current?null:{provider:p.provider,resourceDigest:p.resourceDigest,health:'healthy',quotaVerified:true,quotaSource:'provider',checkedAt:latest,remainingFraction:q.remainingFraction,latencyMs:latency.ms,transferCost:{...cost}}};
 }
 async function discover(sourceInput,{signal}={}){
  if(flight||signal?.aborted)throw fail();
  selected=null;flight=true;
  try{
   const source=pinOf(sourceInput);profile(source);const at=time(),deadline=mono+30000;
   const request=Object.freeze({version:1,kind:'ytmr-native-selection-admission-v1',deploymentBindingDigest,sourcePinDigest:pinDigest(source),nonce:c.randomBytes(32).toString('hex'),issuedAt:at,expiresAt:at+30000});
   const controller=new AbortController(),abort=()=>controller.abort();
   if(signal)signal.addEventListener('abort',abort,{once:true});let timer;
   try{
    const proof=structuredClone(await Promise.race([Promise.resolve().then(()=>readEvidence(request,{signal:controller.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail());},4000);})]));
    const now=time();
    if(controller.signal.aborted||now>=request.expiresAt||mono>=deadline||!exact(proof,['body','signature'])||typeof proof.body!=='string'||Buffer.byteLength(proof.body)>65536||typeof proof.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(proof.signature))throw fail();
    const bytes=Buffer.from(proof.signature,'base64url');if(bytes.length!==64||bytes.toString('base64url')!==proof.signature||!c.verify(null,Buffer.from(proof.body),key,bytes))throw fail();
    const v=JSON.parse(proof.body);
    if(!exact(v,['request','mode','lastTransferAt','authorityReceiptDigest','source','candidates'])||JSON.stringify(v)!==proof.body||JSON.stringify(v.request)!==JSON.stringify(request)||
      !['elective','sealed_recovery'].includes(v.mode)||!goodTime(v.lastTransferAt)||v.lastTransferAt>now||!hex(v.authorityReceiptDigest)||!Array.isArray(v.candidates)||v.candidates.length>3)throw fail();
    if(v.mode==='sealed_recovery'&&v.source!==null||v.mode==='elective'&&v.source===null)throw fail();
    const incumbent=v.source===null?null:observation(v.source,source,now,true);
    const candidates=v.candidates.map(x=>observation(x,source,now));
    if(incumbent&&candidates.some(x=>x.policy.latency.comparisonDigest!==incumbent.policy.latency.comparisonDigest||x.policy.stability.comparisonDigest!==incumbent.policy.stability.comparisonDigest))throw fail();
    if(new Set(candidates.map(x=>x.pin.provider)).size!==candidates.length)throw fail();
    let chosen;
    if(v.mode==='elective'){
     const result=evaluateSelection({now,current:alias(source.provider),settings:policy,authorityVerified:true,checkpointVerified:true,lastTransferAt:v.lastTransferAt,requireAllFactors:true,
      providers:Object.fromEntries([incumbent,...candidates].map(x=>[alias(x.pin.provider),x.policy]))});
     if(result.reason!=='material_advantage')return [];
     chosen=candidates.find(x=>alias(x.pin.provider)===result.recommended);
    }else{
     // The independent signer must have verified the exact durable sealed
     // authority/exclusion on this source head, NOT inferred from timeout.
     // No ordinary elective policy may be used to force a new election.
     if(now-v.lastTransferAt<policy.cooldownMs)return [];
     const ranked=require('./cloud-native-fleet').rankSuccessors(source,candidates.filter(x=>x.quota.pressure==='normal'&&x.policy.forecast.remainingFraction>=.25&&now-x.policy.healthySince>=policy.stableMs).map(x=>({pin:x.pin,measurement:x.measurement})),now);
     chosen=candidates.find(x=>x.pin===ranked[0]);
    }
    if(!chosen||Math.min(chosen.quota.remainingFraction,chosen.policy.forecast.remainingFraction)-chosen.measurement.transferCost.fraction<.25)return [];
    const option=Object.freeze({pin:chosen.pin,measurement:Object.freeze({...chosen.measurement,transferCost:Object.freeze({...chosen.measurement.transferCost})})});
    // Plan is private, single exact target, with independent source and
    // target evidence ages, meter reset boundaries and monotonic lifetime.
    const validUntil=Math.min(request.expiresAt,chosen.checkedAt+30000,incumbent?incumbent.checkedAt+30000:Number.MAX_SAFE_INTEGER);
    if(now>=validUntil)return [];
    selected=Object.freeze({source:pinDigest(source),target:pinDigest(chosen.pin),option,validUntil,deadline,proofDigest:sha(proof.body)});
    return [option];
   }finally{clearTimeout(timer);controller.abort();signal?.removeEventListener('abort',abort);}
  }finally{flight=false;}
 }
 function verify(source,target,option){
  try{const now=time();return !!selected&&now<selected.validUntil&&mono<selected.deadline&&pinDigest(pinOf(source))===selected.source&&pinDigest(pinOf(target))===selected.target&&
   JSON.stringify(option)===JSON.stringify(selected.option);}catch{return false;}
 }
 const matchesDeployment=input=>{try{return sha(JSON.stringify(configuration(input)))===deploymentBindingDigest;}catch{return false;}};
 const api=Object.freeze({discover,verify,matchesDeployment,verificationKeyDigest,deploymentBindingDigest,productionEligible:false});branded.add(api);return api;
}
module.exports={createNativeSelectionAdmission,isNativeSelectionAdmission:x=>branded.has(x)};
