'use strict';
// Coarse, credential-free public state. A resource SQLSTATE is not evidence
// of an exhausted quota; never expose raw provider errors or identifiers.
const resourceCodes=new Set(['53000','53100','53200','53300','53400','RATE_LIMIT','PROVIDER_QUOTA_EXHAUSTED']);
function classify(routing){
  const code=routing?.failure?.code;
  if(resourceCodes.has(code))return 'resource_limited';
  if(routing?.witness==='uncertain'||routing?.failure?.stage==='startup'||code==='AUTHORITY_MISMATCH')return 'degraded';
  if(routing?.database==='uncertain')return 'database_unavailable';
  return 'degraded';
}
function recoveryState(now=Date.now){
  let state='starting',retryAt=0;
  return {
    idle(){state='idle';retryAt=0;},
    verifying(){state='verifying_authority';retryAt=0;},
    initializing(){state='starting';retryAt=0;},
    ready(){state='ready';retryAt=0;},
    failed(routing,attempt,quota){
      state=classify(routing);
      // An observed resource failure plus fresh management usage above the
      // published plan reference justifies a slower retry, not a promotion
      // or a claim that an unreported provider-specific quota is verified.
      const aboveReference=resourceCodes.has(routing?.failure?.code)&&quota?.provider===routing?.failure?.provider&&
        Number.isFinite(quota?.used)&&Number.isFinite(quota?.referenceLimit)&&quota.used>=quota.referenceLimit&&quota.resetAt>now();
      if(aboveReference&&state==='resource_limited')state='quota_pressure';
      const cap=aboveReference?1800000:300000;
      const exponential=5000*2**Math.min(Math.max(0,attempt),9);
      // Once the provider management sample confirms sustained resource
      // pressure through the upcoming reset, don't make another rapid
      // connection attempt merely because this relay process restarted.
      const backoff=Math.min(cap,aboveReference?Math.max(300000,exponential):exponential);
      const delay=aboveReference?Math.min(backoff,Math.max(5000,quota.resetAt-now()+5000)):backoff;
      retryAt=now()+delay;
      return delay;
    },
    publicStatus(ready,routing,quota){
      let visible=routing?.phase==='failover'?'failover':ready?'ready':state==='ready'?classify(routing):state;
      if(!ready&&quota?.exhausted===true&&routing?.failure?.provider===quota.provider&&resourceCodes.has(routing.failure.code))visible='provider_quota';
      // Do not signal a login/session, database identity, or internal epoch.
      return {state:visible,retryAfterSeconds:retryAt?Math.max(5,Math.min(1800,Math.ceil((retryAt-now())/1000))):visible==='ready'?5:10};
    }
  };
}
// Genuine demand is process-local elapsed time, never extended by wall-clock adjustments.
function createRecoveryDemand(now=()=>performance.now()){let last=null;return {note(){const at=now();last=Number.isFinite(at)&&at>=0?at:null;},active(){const at=now();return last!==null&&Number.isFinite(at)&&at>=last&&at-last<=900000;}};}
module.exports={recoveryState,classify,createRecoveryDemand};
