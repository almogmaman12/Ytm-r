'use strict';
const crypto=require('node:crypto');
const safeTime=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
function cleanSettings(s){
  if(!s||typeof s!=='object'||typeof s.enabled!=='boolean'||typeof s.alwaysAwake!=='boolean'||typeof s.resourceSaving!=='boolean'||
     !Array.isArray(s.days)||s.days.length!==7||!s.days.every(d=>d&&typeof d.enabled==='boolean'&&time(d.start)&&time(d.end)&&d.start!==d.end)||
     !(s.override===null||['30m','1h','3h','nextPeriod'].includes(s.override)))throw Error('Invalid scheduler settings');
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
    nextWakeAt:safeTime(data.nextWakeAt),nextSleepAt:safeTime(data.nextSleepAt),lastKeepAliveAt:safeTime(data.lastKeepAliveAt),
    lastActivityAt:safeTime(data.lastActivityAt),estimatedHoursMonthly:typeof data.estimatedHoursMonthly==='number'&&Number.isFinite(data.estimatedHoursMonthly)&&data.estimatedHoursMonthly>=0&&data.estimatedHoursMonthly<=800?data.estimatedHoursMonthly:null,
    budget:data.budget&&Number.isFinite(data.budget.estimatedAttemptHours)&&Number.isFinite(data.budget.limitHours)?{estimatedAttemptHours:Math.max(0,data.budget.estimatedAttemptHours),limitHours:Math.max(0,data.budget.limitHours),resetAt:safeTime(data.budget.resetAt),reserved:data.budget.reserved===true}:null,
    state:['disabled','sleep','active','backoff','budget_reserved','unknown'].includes(data.state)?data.state:'unknown',
    history:Array.isArray(data.history)?data.history.slice(0,20).map(x=>({at:safeTime(x?.at),status:['ok','failed','skipped','budget_reserved'].includes(x?.status)?x.status:'unknown'})).filter(x=>x.at!==null):[]};
}
function client(env=process.env,fetchImpl=globalThis.fetch,now=Date.now){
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
  const configured=!!(url&&key);let cached,checkedAt=0,statusFlight=null,activityFlight=null,lastActivity=0;
  async function call(action,settings){
    if(!configured)throw Error('Scheduler not configured');
    const body=JSON.stringify({action,...(settings?{settings}: {})}),ts=String(now()),nonce=crypto.randomBytes(16).toString('hex');
    const hash=crypto.createHash('sha256').update(body).digest('hex');
    const input='ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+ts+'\n'+nonce+'\n'+hash;
    const signature=edMode?crypto.sign(null,Buffer.from(input,'utf8'),key).toString('hex'):crypto.createHmac('sha256',key).update(input).digest('hex');
    const res=await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','X-Scheduler-Timestamp':ts,'X-Scheduler-Nonce':nonce,'X-Scheduler-Signature':signature},body});
    if(!res.ok)throw Error('Scheduler request not confirmed');
    const raw=await res.text();if(raw.length>16384)throw Error('Scheduler report too large');
    return JSON.parse(raw);
  }
  async function status(force=false){
    if(!configured)return {configured:false};
    if(!force&&cached&&now()-checkedAt<60000)return cached;
    if(statusFlight)return statusFlight;
    statusFlight=call('status').then(x=>{cached=sanitized(x);checkedAt=now();return cached;}).catch(()=>({configured:true,unavailable:true})).finally(()=>{statusFlight=null;});
    return statusFlight;
  }
  async function configure(settings){
    const clean=cleanSettings(settings);
    const result=sanitized(await call('configure',clean));cached=result;checkedAt=now();return result;
  }
  function activity(){
    // Only authenticated real socket activity calls this; no room/token or
    // message data leaves the relay. One attempt in five minutes at most.
    if(!configured||activityFlight||cached?.settings?.enabled===false||lastActivity&&now()-lastActivity<300000)return;
    lastActivity=now();activityFlight=(async()=>{
      // A disabled scheduler needs no heartbeat traffic after one verified
      // control-plane read. Its explicit owner configuration refreshes cache.
      if(!cached){const current=await status();if(current.settings?.enabled!==true)return;}
      if(cached?.settings?.enabled===true)await call('activity');
    })().catch(()=>{}).finally(()=>{activityFlight=null;});
  }
  return {configured,status,configure,activity};
}
module.exports={client,cleanSettings,endpoint};
