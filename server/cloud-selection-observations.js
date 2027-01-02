'use strict';
// Passive, paired latency and reliability evidence from the router's normal
// SELECT 1 checks. Never initiate traffic, infer quotas or grant ownership.
const NAMES=Object.freeze(['Neon','Supabase']);
const MAX_AGE=2*3600000,MAX_PAIRS=24,MIN_PAIRS=3;
const validTime=n=>Number.isSafeInteger(n)&&n>0;
const validMetric=x=>x&&typeof x.ok==='boolean'&&(x.ok?Number.isFinite(x.ms)&&x.ms>=0&&x.ms<=120000:x.ms===null);
function createSelectionObservations(){
  let samples=[],context=null;
  function record(at,pair,ownerContext=null){
    if(!validTime(at)||!pair||!NAMES.every(name=>validMetric(pair[name]))||
      (ownerContext!==null&&typeof ownerContext!=='string'))return false;
    if(context!==ownerContext){samples=[];context=ownerContext;}
    if(samples.length&&at<=samples.at(-1).at)return false;
    samples=samples.filter(s=>at-s.at<MAX_AGE).slice(-(MAX_PAIRS-1));
    samples.push({at,...Object.fromEntries(NAMES.map(name=>[name,{ok:pair[name].ok,ms:pair[name].ms}]))});
    return true;
  }
  function read(name,at,ownerContext=null){
    if(!NAMES.includes(name)||!validTime(at)||context!==ownerContext)return {};
    const recent=samples.filter(s=>s.at<=at&&at-s.at<MAX_AGE);
    if(recent.length<MIN_PAIRS)return {};
    const observedAt=recent[0].at; // Age of complete comparison window, not last attempt.
    const healthy=recent.filter(s=>s[name].ok),count=recent.length;
    const stability={successFraction:healthy.length/count,observedAt};
    // Compare only the same successful paired samples, never a mix of
    // startup, metering, failing calls, or unrelated query workloads.
    const paired=recent.filter(s=>NAMES.every(n=>s[n].ok));
    const ms=paired.map(s=>s[name].ms).sort((a,b)=>a-b);
    const latency=ms.length>=MIN_PAIRS?{ms:ms[Math.floor(ms.length/2)],observedAt:paired[0].at}:undefined;
    return {stability,...(latency?{latency}:{}),sampleCount:count,latencySampleCount:paired.length};
  }
  function clear(){samples=[];context=null;}
  return Object.freeze({record,read,clear});
}
// Conservative scoring penalty for repeating the most recent sealed sync.
// Charge both PG directions against each provider's own transfer entitlement.
// This measures application protocol traffic, not an account billing total.
function checkpointCost(copy,capacity){
  if(!copy||!NAMES.includes(copy.source)||!NAMES.includes(copy.target)||copy.source===copy.target||
      !validTime(copy.observedAt))return null;
  let fraction=0;
  for(const name of NAMES){
    const c=capacity?.[name],bytes=copy.transactionBytes?.[name];
    if(c?.electionReady!==true||c.complete!==true||c.limitBasis!=='provider'||
        !validTime(c.transferLimitBytes)||!validTime(bytes))return null;
    fraction+=bytes/c.transferLimitBytes;
  }
  return {fraction:Math.min(1,fraction),observedAt:copy.observedAt};
}
// Observational transfer burden per provider for the exact already-sealed
// checkpoint. Stream counters include both directions; they are not egress,
// an account billing delta, a transfer forecast, or a safe upper bound.
function checkpointTransferEvidence(copy,capacity,at){
  if(!copy||!NAMES.includes(copy.source)||!NAMES.includes(copy.target)||copy.source===copy.target||
      !validTime(at)||!validTime(copy.observedAt)||copy.observedAt>at||at-copy.observedAt>=MAX_AGE)return null;
  const providers={};
  for(const name of NAMES){
    const bytes=copy.transactionBytes?.[name],m=capacity?.[name]?.transferEvidence;
    if(!validTime(bytes))continue;
    const good=m&&validTime(m.limitBytes)&&validTime(m.observedAt)&&m.observedAt<=at&&at-m.observedAt<MAX_AGE&&
      m.metric===(name==='Neon'?'transfer':'egress')&&m.scope===(name==='Neon'?'project':'account')&&
      ['provider_observation','hourly_provisional'].includes(m.quality)&&Number.isFinite(m.reportedUsedFraction)&&m.reportedUsedFraction>=0;
    providers[name]={transactionBytes:bytes,...(good?{observedQuota:{metric:m.metric,scope:m.scope,quality:m.quality,
      observedAt:m.observedAt,limitBytes:m.limitBytes,reportedUsedFraction:m.reportedUsedFraction,
      transactionToAllowanceFraction:bytes/m.limitBytes}}:{})};
  }
  return Object.keys(providers).length?{observedAt:copy.observedAt,source:copy.source,target:copy.target,
    basis:'stream_bytes_vs_reported_transfer_allowance',electionEvidence:false,billedEgress:false,providers}:null;
}
module.exports={createSelectionObservations,checkpointCost,checkpointTransferEvidence};
