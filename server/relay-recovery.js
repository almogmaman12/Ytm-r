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
    failed(routing,attempt){
      state=classify(routing);
      const delay=Math.min(300000,5000*2**Math.min(Math.max(0,attempt),6));
      retryAt=now()+delay;
      return delay;
    },
    publicStatus(ready,routing,quota){
      let visible=routing?.phase==='failover'?'failover':ready?'ready':state==='ready'?classify(routing):state;
      if(!ready&&quota?.exhausted===true&&routing?.failure?.provider===quota.provider&&resourceCodes.has(routing.failure.code))visible='provider_quota';
      // Do not signal a login/session, database identity, or internal epoch.
      return {state:visible,retryAfterSeconds:retryAt?Math.max(5,Math.min(300,Math.ceil((retryAt-now())/1000))):visible==='ready'?5:10};
    }
  };
}
module.exports={recoveryState,classify};
