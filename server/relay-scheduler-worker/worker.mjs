// Dedicated scheduler. Never deploy this binding against the application D1
// database or ownership witness. Public calls cannot trigger a relay request.
const MIN=60_000,HOUR=60*MIN,DAY=24*HOUR,LEAD=5*MIN;
const PATH='/internal/schedule',TARGET='https://ytm-r-1.onrender.com/livez';
const CLOCK_SKEW=90_000,NONCE_TTL=5*MIN,MAX_NONCES=256,MAX_BODY=8192;
// Conservative scheduler-only budget, not actual Render workspace usage.
const ATTEMPT_HOURS=0.25,MAX_ATTEMPTS=2600,MAX_HOURS=MAX_ATTEMPTS*ATTEMPT_HOURS;
const DEFAULT_CAP_HOURS=220,WORKSPACE_LIMIT_HOURS=750,RESERVE_HOURS=100,MAX_OBSERVATION_AGE=24*HOUR,MAX_OTHER_SERVICES=32,MAX_ROLLING_ATTEMPT_HOURS=30;
const floorQuarter=x=>Math.floor(Math.max(0,x)/ATTEMPT_HOURS)*ATTEMPT_HOURS;
const ceilQuarter=x=>Math.ceil(Math.max(0,x)/ATTEMPT_HOURS)*ATTEMPT_HOURS;
const intervalCache=new Map();
const FORMATTER=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Jerusalem',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit'
});
const ACTIONS=new Set(['status','configure','activity','budget_configure']);
const encoder=new TextEncoder();
const asHex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const fromHex=s=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));
const json=(data,status=200)=>new Response(JSON.stringify(data),{
  status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
});
const keys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(y=>k.includes(y));
const validTime=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const mins=s=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
const epoch=x=>Date.UTC(x.year,x.month-1,x.day,x.hour||0,x.minute||0);
const minute=x=>Math.floor(x/MIN)*MIN;
const bound=(v,a,b)=>Math.max(a,Math.min(v,b));
export const DEFAULT_SETTINGS=Object.freeze({
  enabled:false,alwaysAwake:false,resourceSaving:true,
  days:Object.freeze(Array.from({length:7},()=>Object.freeze({enabled:true,start:'10:00',end:'01:00'}))),
  overrideUntil:null
});
function localParts(ms){
  const parts=Object.fromEntries(FORMATTER.formatToParts(new Date(ms)).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));
  return {year:parts.year,month:parts.month,day:parts.day,hour:parts.hour,minute:parts.minute};
}
function localDay(ms){const p=localParts(ms);return Date.UTC(p.year,p.month-1,p.day);}
function sameCivil(a,b){return epoch(a)===epoch(b);}
function civil(epochMS){
  const d=new Date(epochMS);
  return {year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate(),hour:d.getUTCHours(),minute:d.getUTCMinutes()};
}
// Resolve the local civil boundary using Intl offsets around that date. During
// autumn overlap choose earlier start and later end; during spring gap choose
// first valid following minute. This preserves a single uninterrupted period.
function instant(civilMS,end=false){
  const offsets=new Set([-36,-12,0,12,36].map(h=>{
    const sample=minute(civilMS+h*HOUR);
    return epoch(localParts(sample))-sample;
  }));
  function candidates(c){
    const local=civil(c);
    return [...offsets].map(o=>c-o).filter(ms=>sameCivil(local,localParts(ms))).sort((a,b)=>a-b);
  }
  let matches=candidates(civilMS);
  if(!matches.length)for(let i=1;i<=180&&!matches.length;i++)matches=candidates(civilMS+i*MIN);
  if(!matches.length)throw Error('Unable to resolve local boundary');
  return end?matches.at(-1):matches[0];
}
function intervals(settings,now,lead=0,daysAhead=9){
  const today=localDay(now),key=JSON.stringify([today,lead,daysAhead,settings.days]),windows=[];
  const cached=intervalCache.get(key);
  if(cached)return cached.map(w=>({...w}));
  for(let i=-2;i<daysAhead;i++){
    const day=today+i*DAY,slot=settings.days[new Date(day).getUTCDay()];
    if(!slot.enabled)continue;
    const s=mins(slot.start),e=mins(slot.end);
    const start=instant(day+s*MIN)-lead,end=instant(day+e*MIN+(e<=s?DAY:0),true);
    if(end>start)windows.push({start,end});
  }
  windows.sort((a,b)=>a.start-b.start);
  const merged=[];
  for(const win of windows){
    const last=merged.at(-1);
    if(last&&last.end>=win.start)last.end=Math.max(last.end,win.end);
    else merged.push({...win});
  }
  intervalCache.set(key,merged.map(w=>({...w})));
  if(intervalCache.size>8)intervalCache.delete(intervalCache.keys().next().value);
  return merged;
}
function withOverride(windows,settings,now){
  if(settings.overrideUntil>now)windows.push({start:now,end:settings.overrideUntil});
  const merged=[];
  for(const w of windows.sort((a,b)=>a.start-b.start)){
    const last=merged.at(-1);
    if(last&&last.end>=w.start)last.end=Math.max(last.end,w.end);
    else merged.push({...w});
  }
  return merged;
}
export function checkedSettings(input,now,previous){
  const fields=['enabled','alwaysAwake','resourceSaving','days','override'];
  if(!keys(input,fields)||typeof input.enabled!=='boolean'||typeof input.alwaysAwake!=='boolean'||
      typeof input.resourceSaving!=='boolean'||!Array.isArray(input.days)||input.days.length!==7)throw Error('Invalid settings');
  const days=input.days.map(s=>{
    if(!keys(s,['enabled','start','end'])||typeof s.enabled!=='boolean'||!validTime(s.start)||!validTime(s.end)||
      (s.enabled&&s.start===s.end))throw Error('Invalid day');
    return {enabled:s.enabled,start:s.start,end:s.end};
  });
  const settings={enabled:input.enabled,alwaysAwake:input.alwaysAwake,resourceSaving:input.resourceSaving,days,overrideUntil:null};
  if(input.override!==undefined&&input.override!==null){
    if(input.override==='preserve'){
      // Preserve only a finite previously persisted unexpired override, never
      // extend it. Disabling the schedule clears it.
      settings.overrideUntil=settings.enabled&&Number.isSafeInteger(previous?.overrideUntil)&&previous.overrideUntil>now?
        previous.overrideUntil:null;
      return settings;
    }
    if(!settings.enabled)throw Error('Disabled override');
    const durations={'30m':30*MIN,'1h':HOUR,'3h':3*HOUR};
    if(typeof input.override==='string'&&Object.hasOwn(durations,input.override))settings.overrideUntil=now+durations[input.override];
    else if(input.override==='nextPeriod'){
      const next=intervals(settings,now).find(w=>w.start>now);
      if(!next)throw Error('No next period');
      settings.overrideUntil=next.start;
    }else throw Error('Invalid override');
  }
  return settings;
}
function freshState(){
  return {settings:structuredClone(DEFAULT_SETTINGS),nonces:{},lastActivityAt:0,lastKeepAliveAt:0,
    nextAttemptAt:0,consecutiveFailures:0,history:[],budgetMonth:null,budgetAttempts:0,budgetPolicy:null,operatorBudgetEnvApplied:null,lastPlannedSleepAt:null};
}
// Operator-only, signed budget action. The reported workspace figure is an
// explicit historical observation supplied by the trusted relay operator,
// not live billing telemetry or measured scheduler usage.
export function checkedBudget(input,now,previous,attemptHours=0){
  const required=['month','limitHours','observedUsedHours','observedAt'];
  const adaptive=!!input&&Object.hasOwn(input,'otherActiveServices');
  const fields=[...required,...(adaptive?['otherActiveServices','otherAllocation']:[])];
  if(!keys(input,fields)||!required.every(k=>Object.hasOwn(input,k))||
     (!adaptive&&Object.keys(input).length!==4)||
     input.month!==new Date(now).toISOString().slice(0,7)||!Number.isFinite(input.limitHours)||input.limitHours<0||
     input.limitHours>MAX_HOURS||!Number.isInteger(input.limitHours/ATTEMPT_HOURS)||
     !Number.isFinite(input.observedUsedHours)||input.observedUsedHours<0||input.observedUsedHours>WORKSPACE_LIMIT_HOURS||
     !Number.isSafeInteger(input.observedAt)||input.observedAt<0||input.observedAt>now||now-input.observedAt>MAX_OBSERVATION_AGE||
     new Date(input.observedAt).toISOString().slice(0,7)!==input.month)throw Error('Invalid budget evidence');
  if(previous?.month>input.month)throw Error('Clock moved before accepted budget month');
  const old=previous?.month===input.month?previous:null;
  const repeated=old?.observedAt===input.observedAt;
  if(old&&(input.observedAt<old.observedAt||input.observedUsedHours<old.observedUsedHours||
      repeated&&(input.observedUsedHours!==old.observedUsedHours||input.limitHours>(old.operatorLimitHours??old.limitHours))))
    throw Error('Stale budget evidence');
  if(!adaptive){
    // Legacy manually observed absolute cap remains valid and unchanged.
    if(input.limitHours>Math.max(0,WORKSPACE_LIMIT_HOURS-RESERVE_HOURS-input.observedUsedHours)||
       repeated&&input.limitHours>old.limitHours)throw Error('Invalid budget evidence');
    return {month:input.month,limitHours:input.limitHours,observedUsedHours:input.observedUsedHours,observedAt:input.observedAt};
  }
  // Only a trusted signed operator observation with explicit knowledge of
  // other running free services can request a calculated increase.
  const n=input.otherActiveServices;
  if(!Number.isSafeInteger(n)||n<0||n>MAX_OTHER_SERVICES||!Number.isFinite(attemptHours)||
    attemptHours<0||attemptHours>MAX_HOURS||!Number.isInteger(attemptHours/ATTEMPT_HOURS))throw Error('Invalid service allocation');
  const d=new Date(now),resetAt=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);
  const remainingHours=(resetAt-now)/HOUR;
  const uncoveredHours=ceilQuarter((now-input.observedAt)/HOUR*(n+1)); // target + other services, worst case during observation lag
  const maxOtherReserve=ceilQuarter(n*remainingHours);
  const freshHorizon=Math.min(resetAt,input.observedAt+MAX_OBSERVATION_AGE);
  const freshHours=Math.max(0,(freshHorizon-now)/HOUR);
  let allocationMode=n?'rolling_24h':'full_month',allocationHorizonAt=n?freshHorizon:resetAt;
  let otherReserveHours=ceilQuarter(n*freshHours),otherReserveBasis=n?'worst_case':'none',otherUsedHours=null;
  const allocation=input.otherAllocation;
  if(allocation!==null&&allocation!==undefined){
    if(!keys(allocation,['observedAt','otherUsedHours','remainingAllocatedHours','basis'])||Object.keys(allocation).length!==4||
       allocation.observedAt!==input.observedAt||allocation.basis!=='verified_per_service'||
       !Number.isFinite(allocation.otherUsedHours)||allocation.otherUsedHours<0||allocation.otherUsedHours>input.observedUsedHours||
       !Number.isFinite(allocation.remainingAllocatedHours)||allocation.remainingAllocatedHours<0||
       allocation.remainingAllocatedHours>maxOtherReserve||!Number.isInteger(allocation.remainingAllocatedHours/ATTEMPT_HOURS))
      throw Error('Invalid verified per-service allocation');
    // This is operator-attested bounded future allocation, NOT measured
    // future usage. Its enforcement by other services is not guaranteed here.
    otherReserveHours=allocation.remainingAllocatedHours;
    otherReserveBasis='operator_verified_per_service_allocation';
    otherUsedHours=allocation.otherUsedHours;
    allocationMode='full_month';allocationHorizonAt=resetAt;
  }
  if(repeated&&(old.mode!=='adaptive'||n!==old.otherActiveServices||otherReserveBasis!==old.otherReserveBasis||
    otherUsedHours!==old.otherUsedHours||otherReserveBasis==='operator_verified_per_service_allocation'&&otherReserveHours<old.otherReserveHours))throw Error('Stale service allocation');
  let availableNewAttemptHours=floorQuarter(WORKSPACE_LIMIT_HOURS-RESERVE_HOURS-input.observedUsedHours-uncoveredHours-otherReserveHours);
  if(allocationMode==='rolling_24h'){
    // Unknown future service usage merits only a bounded short tranche,
    // not a blanket full-month reservation or unlimited forecast. At the
    // 12-min ordinary cadence 24 h corresponds to at most 30 estimated
    // quarter-hour attempt-hours; failure retries are still charged.
    availableNewAttemptHours=Math.min(availableNewAttemptHours,floorQuarter(MAX_ROLLING_ATTEMPT_HOURS*freshHours/24));
  }
  // The historical aggregate already covers pre-observation activity; do
  // not double-charge old scheduler attempts. Uncovered lag reserve covers
  // all active services between observation and acceptance. Preserve the
  // durable absolute cap; repeated evidence cannot increase it.
  let limitHours=Math.min(input.limitHours,MAX_HOURS,attemptHours+availableNewAttemptHours);
  if(repeated)limitHours=Math.min(limitHours,old.limitHours);
  // With no available new allocation, stop future attempts (do not reset the
  // durable baseline/count). Operator cap and hard cap still dominate.
  return {mode:'adaptive',month:input.month,limitHours,operatorLimitHours:input.limitHours,
    observedUsedHours:input.observedUsedHours,observedAt:input.observedAt,acceptedAt:now,
    anchorAttemptHours:attemptHours,otherActiveServices:n,otherReserveHours,otherReserveBasis,otherUsedHours,
    uncoveredHours,availableNewAttemptHours,remainingHoursAtAcceptance:remainingHours,allocationMode,allocationHorizonAt};
}
function budget(state,now){
  const date=new Date(now),month=date.toISOString().slice(0,7),resetAt=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1);
  const attempts=state.budgetMonth===month&&Number.isSafeInteger(state.budgetAttempts)&&state.budgetAttempts>=0?
    Math.min(MAX_ATTEMPTS,state.budgetAttempts):0;
  const policy=state.budgetPolicy?.month===month?state.budgetPolicy:null;
  const configuredLimitHours=policy?policy.limitHours:DEFAULT_CAP_HOURS;
  const adaptive=policy?.mode==='adaptive';
  const clockRollback=(typeof state.budgetMonth==='string'&&state.budgetMonth>month)||(typeof state.budgetPolicy?.month==='string'&&state.budgetPolicy.month>month)||(!!policy&&(now<policy.observedAt||(Number.isSafeInteger(policy.acceptedAt)&&now<policy.acceptedAt)));
  const observationFresh=policy?!clockRollback&&now>=policy.observedAt&&now-policy.observedAt<=MAX_OBSERVATION_AGE:null;
  // An expired adaptive observation cannot indefinitely authorize an
  // increase beyond the default conservative estimate. Preserve tighter
  // historical operator caps and all counted attempts; don't pause if still
  // within the fallback allowance. A new fresh trusted sample can resume.
  let limitHours=configuredLimitHours;
  if(adaptive&&!observationFresh){
    if(policy.allocationMode==='rolling_24h'){
      // Stay within exactly the authorized tranche, never reset upward to
      // the generic 220. Past the reserved horizon, possible additional
      // other-service activity consumes remaining short-tranche headroom.
      const unreservedOther=ceilQuarter(policy.otherActiveServices*Math.max(0,now-policy.allocationHorizonAt)/HOUR);
      limitHours=Math.min(limitHours,policy.anchorAttemptHours+Math.max(0,policy.availableNewAttemptHours-unreservedOther));
    }else limitHours=Math.min(limitHours,DEFAULT_CAP_HOURS);
  }
  if(clockRollback)limitHours=0;
  return {month,attempts,estimatedAttemptHours:attempts*ATTEMPT_HOURS,limitHours,configuredLimitHours,clockRollback,
    freshnessLimited:limitHours<configuredLimitHours,resetAt,
    reserved:clockRollback||attempts*ATTEMPT_HOURS+ATTEMPT_HOURS>limitHours,
    source:adaptive?'operator_adaptive':policy?'operator_observed':'conservative_default',observedWorkspaceUsedHours:policy?.observedUsedHours??null,
    observedWorkspaceLimitHours:policy?WORKSPACE_LIMIT_HOURS:null,observedAt:policy?.observedAt??null,
    observationFresh,observationChannel:policy?.channel==='worker_operator_env'?'worker_operator_env':policy?'signed_operator':null,
    operatorLimitHours:adaptive?policy.operatorLimitHours:policy?.limitHours??null,
    anchorAttemptHours:adaptive?policy.anchorAttemptHours:null,otherActiveServices:adaptive?policy.otherActiveServices:null,
    otherReserveHours:adaptive?policy.otherReserveHours:null,otherReserveBasis:adaptive?policy.otherReserveBasis:null,
    otherUsedHours:adaptive?policy.otherUsedHours:null,uncoveredHours:adaptive?policy.uncoveredHours:null,
    availableNewAttemptHours:adaptive?policy.availableNewAttemptHours:null,
    remainingHoursAtAcceptance:adaptive?policy.remainingHoursAtAcceptance:null,
    allocationMode:adaptive?policy.allocationMode??null:null,allocationHorizonAt:adaptive?policy.allocationHorizonAt??null:null,
    fullMonthFeasibility:adaptive&&policy.allocationMode==='rolling_24h'?'unknown_rolling_observation':'estimate_only',
    note:clockRollback?'Clock precedes durable budget evidence; scheduler attempts suspended':adaptive?'Historical operator aggregate plus conservative scheduler-attempt and service-allocation estimates; not actual billing':
      policy?'Historical operator workspace observation; scheduler attempts estimated separately':'Conservative scheduler attempt estimate only; actual shared workspace usage is unknown'};
}
// Cloudflare operator-managed configuration, not a public HTTP setting.
// A bounded nonsecret exact observation is applied at most once; removed,
// malformed, older, stale or conflicting environment values cannot reset or
// weaken a durable budget. Existing signed operator route still works.
function applyOperatorBudgetEnv(state,env,now){
  if(budget(state,now).clockRollback)return false;
  const raw=env.SCHEDULER_OPERATOR_BUDGET_JSON;
  if(typeof raw!=='string'||raw.length===0||raw.length>2048)return false;
  let input,exact;
  try{
    input=JSON.parse(raw);
    // Canonicalize known JSON value so whitespace/key-order changes do not
    // count as a new observation; checkedBudget validates complete shape.
    const sorted=value=>value&&typeof value==='object'&&!Array.isArray(value)?
      Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])])):value;
    exact=JSON.stringify(sorted(input));
    if(exact===state.operatorBudgetEnvApplied)return false;
    const accepted=checkedBudget(input,now,state.budgetPolicy,budget(state,now).estimatedAttemptHours);
    state.budgetPolicy={...accepted,channel:'worker_operator_env'};
    state.operatorBudgetEnvApplied=exact;
    return true;
  }catch{return false;}
}
function pingInterval(settings){return (settings.resourceSaving?12:10)*MIN;}
export function scheduledState(settings,now){
  if(!settings.enabled)return {active:false,nextWakeAt:null,nextSleepAt:null};
  if(settings.alwaysAwake)return {active:true,nextWakeAt:null,nextSleepAt:null};
  const windows=withOverride(intervals(settings,now,LEAD),settings,now);
  const active=windows.find(w=>w.start<=now&&now<w.end);
  const future=windows.find(w=>w.start>now);
  return {active:!!active,nextWakeAt:future?.start??null,nextSleepAt:active?.end??future?.end??null};
}
export function nextAction(state,now,forcePause=false){
  const schedule=scheduledState(state.settings,now);
  const b=budget(state,now);
  // One control-only alarm while blocked. Never dispatch a relay request
  // from the blocked branch; only observe trusted runtime settings again.
  if(state.settings.enabled&&(schedule.active||schedule.nextWakeAt!==null)&&(forcePause||b.reserved)){
    const boundaries=[now+HOUR,b.resetAt,schedule.nextWakeAt,b.allocationHorizonAt]
      .filter(t=>Number.isFinite(t)&&t>now);
    return {...schedule,budgetReserved:b.reserved,nextAt:Math.min(...boundaries),send:false};
  }
  if(!schedule.active)return {...schedule,nextAt:schedule.nextWakeAt,send:false};
  const due=Math.max(state.lastActivityAt||0,state.lastKeepAliveAt||0)+pingInterval(state.settings);
  const planned=Math.max(due,state.nextAttemptAt||0);
  const send=planned<=now;
  return {...schedule,nextAt:send?now:Math.min(planned,schedule.nextSleepAt??Infinity),send};
}
// Monthly estimate is nominal planned active hours; union overnight spillovers
// across month boundaries to avoid double counting adjacent windows. No claim
// about measured provider runtime, DST adjustment, startup or idle grace.
export function estimatedHoursMonthly(settings,now){
  if(!settings.enabled)return 0;
  const local=localParts(now),monthStart=Date.UTC(local.year,local.month-1,1),
    finish=Date.UTC(local.year,local.month,1);
  if(settings.alwaysAwake)return (finish-monthStart)/HOUR;
  const ranges=[];
  for(let day=monthStart-DAY;day<finish;day+=DAY){
    const slot=settings.days[new Date(day).getUTCDay()];
    if(!slot.enabled)continue;
    const s=mins(slot.start),e=mins(slot.end);
    const a=Math.max(monthStart,day+s*MIN),b=Math.min(finish,day+e*MIN+(e<=s?DAY:0));
    if(b>a)ranges.push({a,b});
  }
  let total=0,first=null,last=null;
  for(const r of ranges.sort((a,b)=>a.a-b.a)){
    if(first===null){first=r.a;last=r.b;}
    else if(r.a<=last)last=Math.max(last,r.b);
    else{total+=last-first;first=r.a;last=r.b;}
  }
  if(first!==null)total+=last-first;
  return Math.round(total/HOUR*100)/100;
}
export function budgetProjection(settings,now,b){
  // The clock precedes durable accounting evidence. Do not calculate a
  // misleading remainder/shortfall from an earlier or future billing cycle.
  if(b.clockRollback===true)return {remainingAttemptBudgetHours:null,plannedRemainingAttemptHours:null,
    estimatedShortfallHours:null,estimatedExhaustAt:null};
  const remainingAttemptBudgetHours=Math.max(0,b.limitHours-b.estimatedAttemptHours);
  let ranges=[];
  if(settings.enabled){
    ranges=settings.alwaysAwake?[{start:now,end:b.resetAt}]:withOverride(intervals(settings,now,LEAD,35),settings,now);
    ranges=ranges.map(w=>({start:Math.max(now,w.start),end:Math.min(b.resetAt,w.end)})).filter(w=>w.end>w.start);
  }
  const interval=pingInterval(settings);
  let count=0,remaining=Math.floor(remainingAttemptBudgetHours/ATTEMPT_HOURS),estimatedExhaustAt=null;
  for(const w of ranges){
    const attempts=Math.ceil((w.end-w.start)/interval);
    count+=attempts;
    if(estimatedExhaustAt===null&&remaining<attempts)estimatedExhaustAt=w.start+remaining*interval;
    remaining=Math.max(0,remaining-attempts);
  }
  const plannedRemainingAttemptHours=count*ATTEMPT_HOURS;
  return {remainingAttemptBudgetHours,plannedRemainingAttemptHours,
    estimatedShortfallHours:Math.max(0,plannedRemainingAttemptHours-remainingAttemptBudgetHours),estimatedExhaustAt};
}
function report(state,now,forcePause=false){
  const plan=nextAction(state,now,forcePause);
  return {settings:state.settings,active:plan.active,state:!state.settings.enabled?'disabled':forcePause?'workspace_paused':plan.budgetReserved?'budget_reserved':!plan.active?'sleep':state.consecutiveFailures?'backoff':'active',nextWakeAt:plan.nextWakeAt,nextSleepAt:plan.nextSleepAt,
    nextCheckAt:plan.nextAt,workspacePaused:forcePause,lastKeepAliveAt:state.lastKeepAliveAt||null,lastActivityAt:state.lastActivityAt||null,
    estimatedHoursMonthly:estimatedHoursMonthly(state.settings,now),budget:{...budget(state,now),...budgetProjection(state.settings,now,budget(state,now))},timeZone:'Asia/Jerusalem',history:state.history,
    estimateBasis:'nominal scheduled hours; excludes prewake, DST, idle grace and unscheduled use'};
}
async function boundedBytes(request){
  const raw=request.headers.get('content-length');
  if(raw!==null&&(!/^\d+$/.test(raw)||Number(raw)>MAX_BODY))throw Error('Large body');
  if(!request.body)throw Error('Missing body');
  const reader=request.body.getReader();let size=0;const chunks=[];
  try{
    for(;;){const r=await reader.read();if(r.done)break;
      size+=r.value.byteLength;if(size>MAX_BODY)throw Error('Large body');chunks.push(r.value);}
    const result=new Uint8Array(size);let n=0;
    for(const chunk of chunks){result.set(chunk,n);n+=chunk.byteLength;}
    return result;
  }finally{try{await reader.cancel();}catch{}}
}
export async function signatureInput(timestamp,nonce,body){
  return 'ytmr-scheduler-v1\nPOST\n'+PATH+'\n'+timestamp+'\n'+nonce+'\n'+
    asHex(await crypto.subtle.digest('SHA-256',body));
}
function configuredSigner(env){
  // Configuration selects the mode; malformed/empty asymmetric configuration
  // is fail-closed even when a valid legacy secret is also present.
  const edMode=env.SCHEDULER_ED25519_PUBLIC_KEY!==undefined;
  const value=edMode?env.SCHEDULER_ED25519_PUBLIC_KEY:env.SCHEDULER_HMAC_KEY;
  if(typeof value!=='string'||!/^[0-9a-f]{64}$/.test(value))return null;
  return {value,algorithm:edMode?{name:'Ed25519'}:{name:'HMAC',hash:'SHA-256'},signature:edMode?/^[0-9a-f]{128}$/:/^[0-9a-f]{64}$/};
}
async function keyFor(signer){return crypto.subtle.importKey('raw',fromHex(signer.value),signer.algorithm,false,['verify']);}
async function authenticate(request,env,now){
  const ts=request.headers.get('x-scheduler-timestamp')||'',nonce=request.headers.get('x-scheduler-nonce')||'',
    sig=request.headers.get('x-scheduler-signature')||'',signer=configuredSigner(env);
  if(!signer||!/^\d{13}$/.test(ts)||Math.abs(Number(ts)-now)>CLOCK_SKEW||!(/^[0-9a-f]{32}$/.test(nonce))||!signer.signature.test(sig))return null;
  let bytes;try{bytes=await boundedBytes(request);}catch{return null;}
  const key=await keyFor(signer);
  if(!await crypto.subtle.verify(signer.algorithm,key,fromHex(sig),encoder.encode(await signatureInput(ts,nonce,bytes))))return null;
  let body;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return null;}
  if(!keys(body,['action','settings','budget'])||!ACTIONS.has(body.action)||
    (body.action==='configure')!==Object.hasOwn(body,'settings')||(body.action==='budget_configure')!==Object.hasOwn(body,'budget'))return null;
  return {body,nonce};
}
function record(state,now,outcome){
  state.history=[{at:now,status:outcome==='ok'?'ok':outcome==='skipped'?'skipped':outcome==='budget_reserved'?'budget_reserved':'failed',reason:outcome},...state.history].slice(0,36);
}
function failureDelay(failures,random){
  return Math.min(12*MIN,MIN*2**Math.min(3,Math.max(0,failures-1)))+Math.floor(bound(random(),0,1)*30_000);
}
async function relayGet(fetchImpl){
  try{
    const res=await fetchImpl(TARGET,{method:'GET',redirect:'error',headers:{'Accept':'text/plain'},signal:AbortSignal.timeout(25_000)});
    // The only accepted health response is exact, tiny /livez text.
    if(res.status!==200){try{await res.body?.cancel();}catch{}return 'http_'+res.status;}
    const r=res.body?.getReader();if(!r)return 'invalid_response';
    let total=0,value='';
    try{
      while(true){const part=await r.read();if(part.done)break;
        total+=part.value.length;if(total>16)return 'invalid_response';
        value+=new TextDecoder().decode(part.value);}
    }finally{try{await r.cancel();}catch{}}
    return value==='ok'?'ok':'invalid_response';
  }catch{return 'network_error';}
}
function exactRoute(request){
  try{const u=new URL(request.url);return request.method==='POST'&&u.pathname===PATH&&!u.search;}catch{return false;}
}
export function createSchedulerClass({clock=Date.now,random=Math.random,fetchImpl=globalThis.fetch,logger=(...args)=>console.log(...args)}={}){
  return class Scheduler {
    constructor(ctx,env){this.ctx=ctx;this.env=env;this.tail=Promise.resolve();}
    serial(work){const next=this.tail.then(work,work);this.tail=next.catch(()=>{});return next;}
    async load(){return await this.ctx.storage.get('state')||freshState();}
    plan(state,now){return nextAction(state,now,this.env.SCHEDULER_FORCE_PAUSE==='1');}
    // Atomically persist state and the sole durable alarm. Do not let a crash
    // between scheduling and recording cause a second in-flight attempt.
    async save(state,alarmAt){
      await this.ctx.storage.transaction(async tx=>{
        await tx.put('state',state);
        if(Number.isFinite(alarmAt))await tx.setAlarm(Math.max(clock()+250,alarmAt));
        else await tx.deleteAlarm();
      });
    }
    async fetch(request){
      if(!exactRoute(request))return json({error:'not_found'},404);
      let auth;try{auth=await authenticate(request,this.env,clock());}catch{return json({error:'unauthorized'},401);}
      if(!auth)return json({error:'unauthorized'},401);
      return this.serial(async()=>{
        const now=clock(),state=await this.load();
        // Authentication occurs before serialization; a queued request must
        // still be fresh by the time it executes.
        const requestedAt=Number(request.headers.get('x-scheduler-timestamp'));
        if(Math.abs(requestedAt-now)>CLOCK_SKEW)return json({error:'expired'},401);
        for(const [nonce,expiry] of Object.entries(state.nonces))if(expiry<=now)delete state.nonces[nonce];
        if(Object.hasOwn(state.nonces,auth.nonce))return json({error:'replay'},409);
        if(Object.keys(state.nonces).length>=MAX_NONCES)return json({error:'rate_limited'},429);
        state.nonces[auth.nonce]=now+NONCE_TTL;
        if(auth.body.action==='status')applyOperatorBudgetEnv(state,this.env,now);
        if(auth.body.action==='configure'){
          try{state.settings=checkedSettings(auth.body.settings,now,state.settings);}
          catch{await this.save(state,this.plan(state,now).nextAt);return json({error:'invalid_settings'},400);}
          // A settings refresh or repeated save must not defeat a pending
          // network backoff or crash-safe preclaim. Preserve both.
        }else if(auth.body.action==='budget_configure'){
          try{const current=budget(state,now);if(current.clockRollback)throw Error('Clock precedes durable budget evidence');state.budgetPolicy=checkedBudget(auth.body.budget,now,state.budgetPolicy,current.estimatedAttemptHours);}
          catch{await this.save(state,this.plan(state,now).nextAt);return json({error:'invalid_budget'},400);}
          // This action changes only the current month's absolute attempt cap.
          // Existing attempts, backoff and preclaim survive both configuration paths.
        }else if(auth.body.action==='activity'){
          state.lastActivityAt=now;state.consecutiveFailures=0;state.nextAttemptAt=0;
        }
        await this.save(state,this.plan(state,now).nextAt);
        return json(report(state,now,this.env.SCHEDULER_FORCE_PAUSE==='1'));
      });
    }
    async alarm(){
      return this.serial(async()=>{
        const now=clock(),state=await this.load();
        // Removing the control secret must also disarm previously scheduled
        // requests. Restore the credential and use an authorized control call.
        const signer=configuredSigner(this.env);
        if(!signer){await this.save(state,null);return;}
        try{await keyFor(signer);}catch{await this.save(state,null);return;}
        applyOperatorBudgetEnv(state,this.env,now);
        const observedPolicy=state.budgetPolicy;
        // One coarse operator-budget acceptance event per durable observation,
        // without aggregate usage, settings, headers, tokens or request data.
        // Works even if a signed status applied the observation earlier.
        if(observedPolicy?.channel==='worker_operator_env'&&Number.isSafeInteger(observedPolicy.observedAt)&&state.lastLoggedBudgetObservationAt!==observedPolicy.observedAt){
          state.lastLoggedBudgetObservationAt=observedPolicy.observedAt;
          try{logger('YTM scheduler budget observation',new Date(observedPolicy.observedAt).toISOString(),observedPolicy.allocationMode==='rolling_24h'?'rolling_24h':'full_or_manual');}catch{}
        }
        const plan=this.plan(state,now);
        // The owner pause remains independent of all accepted budget updates.
        // A control-only alarm may re-observe a new runtime configuration.
        if(this.env.SCHEDULER_FORCE_PAUSE==='1'){await this.save(state,plan.nextAt);return;}
        // Only an observed alarm near the prior scheduled boundary earns a
        // sleep marker; no synthetic status/authorization traffic is logged.
        if(!plan.active&&state.settings.enabled&&!state.settings.alwaysAwake&&
          Number.isSafeInteger(state.lastPlannedSleepAt)&&now>=state.lastPlannedSleepAt&&now-state.lastPlannedSleepAt<=2*MIN){
          try{logger('YTM scheduler scheduled_sleep',new Date(now).toISOString());}catch{}
        }
        state.lastPlannedSleepAt=plan.active?plan.nextSleepAt:null;
        if(!plan.send){
          if(plan.budgetReserved&&!state.history.some(event=>event.status==='budget_reserved'&&new Date(event.at).toISOString().slice(0,7)===budget(state,now).month))record(state,now,'budget_reserved');
          await this.save(state,plan.nextAt);return;
        }
        // Durable preclaim. If the response is lost/process killed after the
        // relay received the request, avoid an immediate duplicate attempt.
        const usage=budget(state,now);
        state.budgetMonth=usage.month;state.budgetAttempts=usage.attempts+1;
        state.nextAttemptAt=now+pingInterval(state.settings);
        await this.save(state,this.plan(state,now).nextAt);
        const result=await relayGet(fetchImpl),finished=clock();
        record(state,finished,result);
        // Fixed timestamp/outcome only; no URLs, identities, secrets, body,
        // provider diagnostics or authorization data.
        try{logger('YTM scheduler liveness',new Date(finished).toISOString(),result);}catch{}
        if(result==='ok'){
          state.lastKeepAliveAt=finished;state.consecutiveFailures=0;state.nextAttemptAt=0;
        }else{
          state.consecutiveFailures=Math.min(12,state.consecutiveFailures+1);
          state.nextAttemptAt=finished+failureDelay(state.consecutiveFailures,random);
        }
        if(budget(state,finished).reserved)record(state,finished,'budget_reserved');
        await this.save(state,this.plan(state,finished).nextAt);
      });
    }
  };
}
export const Scheduler=createSchedulerClass();
export default {
  async fetch(request,env){
    if(!exactRoute(request))return json({error:'not_found'},404);
    if(!env.RELAY_SCHEDULER)return json({error:'scheduler_unavailable'},503);
    // Drop untrusted requests at the edge and never spend DO invocation
    // allowance until bounded signature verification succeeds. The DO still
    // rechecks the signature and persists the nonce atomically.
    let proof;try{proof=await authenticate(request.clone(),env,Date.now());}catch{}
    if(!proof)return json({error:'unauthorized'},401);
    return env.RELAY_SCHEDULER.get(env.RELAY_SCHEDULER.idFromName('relay-scheduler-v1')).fetch(request);
  }
};
