'use strict';
const crypto=require('node:crypto');
const safeTime=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const safeHours=(v,max=25_000)=>Number.isFinite(v)&&v>=0&&v<=max?v:null;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
function cleanSettings(s){
  if(!s||typeof s!=='object'||typeof s.enabled!=='boolean'||typeof s.alwaysAwake!=='boolean'||typeof s.resourceSaving!=='boolean'||
     !Array.isArray(s.days)||s.days.length!==7||!s.days.every(d=>d&&typeof d.enabled==='boolean'&&time(d.start)&&time(d.end)&&d.start!==d.end)||
     !(s.override===null||['30m','1h','3h','nextPeriod','preserve'].includes(s.override)))throw Error('Invalid scheduler settings');
  return {enabled:s.enabled,alwaysAwake:s.alwaysAwake,resourceSaving:s.resourceSaving,days:s.days.map(d=>({enabled:d.enabled,start:d.start,end:d.end})),override:s.override};
}
function endpoint(raw){
  try{const u=new URL(raw);if(u.protocol==='https:'&&/^ytmr-relay-scheduler(?:-[a-z0-9-]+)?\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname)&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash)return u.origin+'/internal/schedule';}catch{}
  return null;
}
function sanitized(data){
  if(!data||typeof data!=='object'||!data.settings)throw Error('Invalid scheduler report');
  const s=cleanSettings({...data.settings,override:data.settings.override??null});
  return {configured:true,settings:{...s,overrideUntil:safeTime(data.settings.overrideUntil)},
    nextWakeAt:safeTime(data.nextWakeAt),nextSleepAt:safeTime(data.nextSleepAt),nextCheckAt:safeTime(data.nextCheckAt),lastKeepAliveAt:safeTime(data.lastKeepAliveAt),
    lastActivityAt:safeTime(data.lastActivityAt),estimatedHoursMonthly:typeof data.estimatedHoursMonthly==='number'&&Number.isFinite(data.estimatedHoursMonthly)&&data.estimatedHoursMonthly>=0&&data.estimatedHoursMonthly<=800?data.estimatedHoursMonthly:null,
    budget:data.budget&&Number.isFinite(data.budget.estimatedAttemptHours)&&Number.isFinite(data.budget.limitHours)?{estimatedAttemptHours:Math.max(0,data.budget.estimatedAttemptHours),limitHours:Math.max(0,data.budget.limitHours),resetAt:safeTime(data.budget.resetAt),reserved:data.budget.reserved===true,
      source:['operator_observed','operator_adaptive','conservative_default'].includes(data.budget.source)?data.budget.source:'unknown',
      observationFresh:typeof data.budget.observationFresh==='boolean'?data.budget.observationFresh:null,
      clockRollback:data.budget.clockRollback===true,
      observationChannel:['worker_operator_env','signed_operator'].includes(data.budget.observationChannel)?data.budget.observationChannel:null,
      configuredLimitHours:safeHours(data.budget.configuredLimitHours,650),freshnessLimited:data.budget.freshnessLimited===true,
      operatorLimitHours:safeHours(data.budget.operatorLimitHours,650),anchorAttemptHours:safeHours(data.budget.anchorAttemptHours,650),
      otherActiveServices:Number.isSafeInteger(data.budget.otherActiveServices)&&data.budget.otherActiveServices>=0&&data.budget.otherActiveServices<=32?data.budget.otherActiveServices:null,
      otherReserveHours:safeHours(data.budget.otherReserveHours),otherReserveBasis:['worst_case','operator_verified_per_service_allocation','none'].includes(data.budget.otherReserveBasis)?data.budget.otherReserveBasis:null,
      otherUsedHours:safeHours(data.budget.otherUsedHours,750),uncoveredHours:safeHours(data.budget.uncoveredHours),
      availableNewAttemptHours:safeHours(data.budget.availableNewAttemptHours,650),remainingHoursAtAcceptance:safeHours(data.budget.remainingHoursAtAcceptance,744),
      plannedRemainingAttemptHours:data.budget.clockRollback===true?null:safeHours(data.budget.plannedRemainingAttemptHours),remainingAttemptBudgetHours:data.budget.clockRollback===true?null:safeHours(data.budget.remainingAttemptBudgetHours,650),
      allocationMode:['rolling_24h','full_month'].includes(data.budget.allocationMode)?data.budget.allocationMode:null,allocationHorizonAt:safeTime(data.budget.allocationHorizonAt),
      fullMonthFeasibility:['unknown_rolling_observation','estimate_only'].includes(data.budget.fullMonthFeasibility)?data.budget.fullMonthFeasibility:null,
      estimatedShortfallHours:data.budget.clockRollback===true?null:safeHours(data.budget.estimatedShortfallHours),estimatedExhaustAt:data.budget.clockRollback===true?null:safeTime(data.budget.estimatedExhaustAt),
      observedWorkspaceUsedHours:Number.isFinite(data.budget.observedWorkspaceUsedHours)&&data.budget.observedWorkspaceUsedHours>=0&&data.budget.observedWorkspaceUsedHours<=750?data.budget.observedWorkspaceUsedHours:null,
      observedWorkspaceLimitHours:data.budget.observedWorkspaceLimitHours===750?750:null,observedAt:safeTime(data.budget.observedAt)}:null,
    state:['disabled','sleep','active','backoff','budget_reserved','workspace_paused','unknown'].includes(data.state)?data.state:'unknown',workspacePaused:data.workspacePaused===true,
    history:Array.isArray(data.history)?data.history.slice(0,20).map(x=>({at:safeTime(x?.at),status:['ok','failed','skipped','budget_reserved'].includes(x?.status)?x.status:'unknown'})).filter(x=>x.at!==null):[]};
}
function client(env=process.env,fetchImpl=globalThis.fetch,now=Date.now,elapsedNow=()=>performance.now()){
  const url=endpoint(env.YTM_SCHEDULER_URL);
  // Presence of the asymmetric configuration selects it, even if malformed;
  // a configured asymmetric deployment never downgrades to a legacy HMAC.
  const edMode=env.YTM_SCHEDULER_ED25519_PRIVATE_KEY!==undefined;
  let key=null;
  if(edMode){
    const raw=env.YTM_SCHEDULER_ED25519_PRIVATE_KEY;
    // A canonical RFC 8410 Ed25519 PKCS#8 encoding is exactly 48 bytes.
    if(typeof raw==='string'&&/^302e020100300506032b657004220420[0-9a-f]{64}$/.test(raw)){
      try{const candidate=crypto.createPrivateKey({key:Buffer.from(raw,'hex'),format:'der',type:'pkcs8'});if(candidate.asymmetricKeyType==='ed25519')key=candidate;}catch{}
    }
  }else if(typeof env.YTM_SCHEDULER_HMAC_KEY==='string'&&/^[a-f0-9]{64}$/i.test(env.YTM_SCHEDULER_HMAC_KEY))key=Buffer.from(env.YTM_SCHEDULER_HMAC_KEY,'hex');
  const configured=!!(url&&key);let cached,checkedAt=null,checkedElapsed=null,statusFlight=null,activityFlight=null,lastActivity=null,requestTail=Promise.resolve();
  const within=(at,since,limit)=>Number.isFinite(at)&&Number.isFinite(since)&&at>=since&&at-since<limit;
  function cachedAt(at){if(cached&&(!Number.isSafeInteger(at)||!Number.isSafeInteger(checkedAt)||at<checkedAt)){cached=undefined;checkedAt=null;checkedElapsed=null;}return cached;}
  async function call(action,settings,budget){
    if(!configured)throw Error('Scheduler not configured');
    const body=JSON.stringify({action,...(settings?{settings}: {}),...(budget?{budget}: {})}),ts=String(now()),nonce=crypto.randomBytes(16).toString('hex');
    const hash=crypto.createHash('sha256').update(body).digest('hex');
    const input='ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+ts+'\n'+nonce+'\n'+hash;
    const signature=edMode?crypto.sign(null,Buffer.from(input,'utf8'),key).toString('hex'):crypto.createHmac('sha256',key).update(input).digest('hex');
    const res=await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','X-Scheduler-Timestamp':ts,'X-Scheduler-Nonce':nonce,'X-Scheduler-Signature':signature},body});
    if(!res.ok)throw Error('Scheduler request not confirmed');
    const raw=await res.text();if(raw.length>16384)throw Error('Scheduler report too large');
    return JSON.parse(raw);
  }
  // Cache reports in the same order as the signed control operations are
  // issued. Otherwise a slow status/activity response can overwrite a newer
  // confirmed budget change or schedule disable, even though the Worker state
  // itself is serialized. Keep retries/timeouts local to each request; a
  // failure must not block a subsequent control operation.
  function orderedCall(action,settings,budget){
    const task=requestTail.then(async()=>{
      if(action==='activity'){const at=now();if(!usefulActivity(cachedAt(at),at))return cached;}
      const result=sanitized(await call(action,settings,budget));
      cached=result;checkedAt=now();checkedElapsed=elapsedNow();return result;
    });
    requestTail=task.catch(()=>{});
    return task;
  }
  async function status(force=false){
    if(!configured)return {configured:false};
    if(!force&&cachedAt(now())&&within(elapsedNow(),checkedElapsed,60000))return cached;
    if(statusFlight)return statusFlight;
    statusFlight=orderedCall('status').catch(()=>({configured:true,unavailable:true})).finally(()=>{statusFlight=null;});
    return statusFlight;
  }
  async function configure(settings){
    const clean=cleanSettings(settings);
    return orderedCall('configure',clean);
  }
  // Intentionally not wired to ordinary phone schedule controls. The trusted
  // operator supplies the observed workspace usage via a signed internal call.
  async function configureBudget(input){
    const fields=['month','limitHours','observedUsedHours','observedAt'];
    if(!input||typeof input!=='object'||Array.isArray(input)||!fields.every(k=>Object.hasOwn(input,k)))throw Error('Invalid scheduler budget');
    const adaptive=Object.hasOwn(input,'otherActiveServices');
    if(Object.keys(input).some(k=>!fields.includes(k)&&!(adaptive&&['otherActiveServices','otherAllocation'].includes(k)))||
       !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.month)||!Number.isFinite(input.limitHours)||input.limitHours<0||input.limitHours>650||
       !Number.isInteger(input.limitHours*4)||!Number.isFinite(input.observedUsedHours)||input.observedUsedHours<0||input.observedUsedHours>750||
       !Number.isSafeInteger(input.observedAt)||input.observedAt<0||input.observedAt>now())throw Error('Invalid scheduler budget');
    const budget={month:input.month,limitHours:input.limitHours,observedUsedHours:input.observedUsedHours,observedAt:input.observedAt};
    if(adaptive){
      if(!Number.isSafeInteger(input.otherActiveServices)||input.otherActiveServices<0||input.otherActiveServices>32)throw Error('Invalid scheduler service count');
      budget.otherActiveServices=input.otherActiveServices;
      if(input.otherAllocation!==undefined&&input.otherAllocation!==null){
        const a=input.otherAllocation,keys=['observedAt','otherUsedHours','remainingAllocatedHours','basis'];
        if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).length!==4||!keys.every(k=>Object.hasOwn(a,k))||
           a.observedAt!==input.observedAt||a.basis!=='verified_per_service'||!Number.isFinite(a.otherUsedHours)||
           a.otherUsedHours<0||a.otherUsedHours>input.observedUsedHours||!Number.isFinite(a.remainingAllocatedHours)||
           a.remainingAllocatedHours<0||a.remainingAllocatedHours>25_000||!Number.isInteger(a.remainingAllocatedHours*4))throw Error('Invalid scheduler service allocation');
        budget.otherAllocation={observedAt:a.observedAt,otherUsedHours:a.otherUsedHours,remainingAllocatedHours:a.remainingAllocatedHours,basis:a.basis};
      }
    }
    return orderedCall('budget_configure',null,budget);
  }
  function usefulActivity(report,at){
    if(report?.settings?.enabled!==true)return false;
    if(['active','backoff'].includes(report.state)){
      // The cached report may outlive an observed active window. A socket
      // heartbeat after that boundary is not a reason to post another signed
      // suppression notice during scheduled sleep. The existing 15-minute
      // status reconciliation still observes changed operator settings.
      return report.settings.alwaysAwake===true||!Number.isSafeInteger(report.nextSleepAt)||
        report.nextSleepAt<=0||at<report.nextSleepAt;
    }
    // One notice shortly before prewake allows the alarm to avoid a probe
    // when the relay is already receiving authenticated client traffic.
    return report.state==='sleep'&&Number.isSafeInteger(report.nextWakeAt)&&report.nextWakeAt>=at&&report.nextWakeAt-at<=300000;
  }
  function activity(){
    // Only authenticated real socket activity calls this; never initiate
    // a periodic request on an idle relay. Live sockets are unchanged.
    const current=now(),elapsed=elapsedNow();
    if(!configured||activityFlight||within(elapsed,lastActivity,300000))return;
    const report=cachedAt(current);
    // A disabled, sleeping, or protected scheduler has no use for routine
    // suppression notices. Reconcile its state occasionally on existing
    // activity, because an operator may have changed the worker controls.
    const wakePassed=report?.state==='sleep'&&Number.isSafeInteger(report.nextWakeAt)&&report.nextWakeAt<current;
    if(report&&!wakePassed&&!usefulActivity(report,current)&&within(elapsed,checkedElapsed,900000))return;
    lastActivity=elapsed;activityFlight=(async()=>{
      if(!usefulActivity(report,current)){
        const state=await status(true);const at=now();if(state!==cachedAt(at)||!usefulActivity(state,at))return;
      }
      await orderedCall('activity');
    })().catch(()=>{}).finally(()=>{activityFlight=null;});
  }
  // A cached, confirmed quiet period can suppress nonessential pings.
  // Never fetch the Worker just to decide whether to send a heartbeat.
  function quietReport(at){
    const report=cachedAt(at);
    if(report?.state!=='sleep'||!report.settings.enabled||report.settings.alwaysAwake||
       !report.settings.resourceSaving||report.workspacePaused||report.settings.overrideUntil>at||
       !Number.isSafeInteger(report.nextWakeAt)||report.nextWakeAt<=at)return null;
    return report;
  }
  function quietHeartbeatMs(){
    const at=now(),report=quietReport(at);
    if(!report||!within(at,checkedAt,900000)||!within(elapsedNow(),checkedElapsed,900000))return 0;
    return Math.min(2700000,report.nextWakeAt-at);
  }
  // A prior negotiated permit is bounded separately by monotonic elapsed
  // time. Do not poll just to renew it, but invalidate it immediately when
  // a newer confirmed scheduler report contradicts sleep or prewake passes.
  function continueQuietHeartbeat(){return quietReport(now())!==null;}

  return {configured,status,configure,configureBudget,activity,quietHeartbeatMs,continueQuietHeartbeat};
}
module.exports={client,cleanSettings,endpoint};
