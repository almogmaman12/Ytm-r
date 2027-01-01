'use strict';

// Advisory policy only. These scores are dimensionless and are not grants,
// certificates, liveness probes, or evidence of authority. All inputs must
// be observations already collected by the ordinary application work.
const PROVIDERS=Object.freeze(['Neon','Supabase','D1','Turso']);
const DEFAULTS=Object.freeze({
  mode:'automatic',cooldownMs:30*60*1000,stableMs:15*60*1000,
  evidenceMaxAgeMs:2*60*60*1000,minHeadroom:.25,minGain:.20
});
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const fraction=v=>finite(v)&&v>=0&&v<=1;
const age=(at,now,max)=>finite(at)&&at>0&&at<=now&&now-at<=max;
function bounded(value,fallback,min,max){
  return finite(value)?Math.min(max,Math.max(min,Math.round(value))):fallback;
}
function policySettings(settings={}){
  return {
    mode:settings?.mode==='hold'?'hold':'automatic',
    // Preferences may make elective moves more conservative, never lower
    // the safety floors. Emergency failover is independent of this policy.
    cooldownMs:bounded(settings?.cooldownMs,DEFAULTS.cooldownMs,DEFAULTS.cooldownMs,24*60*60*1000),
    stableMs:bounded(settings?.stableMs,DEFAULTS.stableMs,DEFAULTS.stableMs,24*60*60*1000),
    evidenceMaxAgeMs:DEFAULTS.evidenceMaxAgeMs,minHeadroom:DEFAULTS.minHeadroom,minGain:DEFAULTS.minGain
  };
}
function evidenceReason(p,now,policy,current=false){
  if(!p||p.certified!==true)return 'not_certified';
  if(p.connected!==true)return 'health_unverified';
  if(!age(p.observedAt,now,policy.evidenceMaxAgeMs))return 'stale_health';
  if(p.synchronized!==true||!age(p.checkpointAt,now,policy.evidenceMaxAgeMs))return 'checkpoint_unverified';
  if(p.quota?.complete!==true||!age(p.quota.observedAt,now,policy.evidenceMaxAgeMs)||
      !fraction(p.quota.remainingFraction))return 'quota_unverified';
  if(!['normal','watch','critical'].includes(p.quota.pressure))return 'quota_unverified';
  // A verified existing owner with depleted quota remains valid evidence
  // for comparison; reserve and continuous health windows constrain targets.
  if(current)return 'eligible';
  if(p.quota.pressure!=='normal')return 'quota_pressure';
  if(p.quota.remainingFraction<policy.minHeadroom||
      age(p.forecast?.observedAt,now,policy.evidenceMaxAgeMs)&&fraction(p.forecast?.remainingFraction)&&
      p.forecast.remainingFraction<policy.minHeadroom)return 'quota_reserved';
  if(!finite(p.healthySince)||p.healthySince<=0||p.healthySince>now||now-p.healthySince<policy.stableMs)return 'stability_window';
  return 'eligible';
}
// Evidence availability is reported even if a global safety gate prevents
// scoring. It never changes candidate eligibility or contributes to gain.
function availableFactors(current,candidate,now,maxAge){
  if(!current||!candidate)return [];
  const quota=p=>p.quota?.complete===true&&fraction(p.quota.remainingFraction)&&age(p.quota.observedAt,now,maxAge)&&['normal','watch','critical'].includes(p.quota.pressure);
  const forecast=p=>fraction(p.forecast?.remainingFraction)&&age(p.forecast.observedAt,now,maxAge);
  const latency=p=>finite(p.latency?.ms)&&p.latency.ms>=0&&age(p.latency.observedAt,now,maxAge);
  const stability=p=>fraction(p.stability?.successFraction)&&age(p.stability.observedAt,now,maxAge);
  const result=[];
  for(const [name,valid] of [['quota',quota],['forecast',forecast],['latency',latency],['stability',stability]])
    if(valid(current)&&valid(candidate))result.push(name);
  const cost=candidate.transferCost;
  if(fraction(cost?.fraction)&&age(cost.observedAt,now,maxAge))result.push('transfer_cost');
  return result;
}
function pairScore(current,candidate,now,maxAge){
  // Compare only equally observed optional factors. Missing observations
  // are separately disclosed and never converted into a favorable value.
  let gain=candidate.quota.remainingFraction-current.quota.remainingFraction;
  const compared=['quota'],missing=[];
  const forecastOk=p=>fraction(p.forecast?.remainingFraction)&&age(p.forecast.observedAt,now,maxAge);
  if(forecastOk(current)&&forecastOk(candidate)){
    // Forecast is a second independent constraint: give extra margin only
    // to a sustained advantage, and penalize an expected deficit.
    gain=Math.min(gain,candidate.forecast.remainingFraction-current.forecast.remainingFraction);
    compared.push('forecast');
  }else missing.push('forecast');
  const latencyOk=p=>finite(p.latency?.ms)&&p.latency.ms>=0&&age(p.latency.observedAt,now,maxAge);
  if(latencyOk(current)&&latencyOk(candidate)){
    const total=Math.max(1,current.latency.ms,candidate.latency.ms);
    gain+=.10*(current.latency.ms-candidate.latency.ms)/total;
    compared.push('latency');
  }else missing.push('latency');
  const stabilityOk=p=>fraction(p.stability?.successFraction)&&age(p.stability.observedAt,now,maxAge);
  if(stabilityOk(current)&&stabilityOk(candidate)){
    gain+=.10*(candidate.stability.successFraction-current.stability.successFraction);
    compared.push('stability');
  }else missing.push('stability');
  // The estimate must be in the same normalized headroom units as gain,
  // formed from measured transfer/sync burden by the caller. Do not
  // assume a cost of zero when the estimate is unavailable.
  const cost=candidate.transferCost;
  if(!fraction(cost?.fraction)||!age(cost.observedAt,now,maxAge))return {gain:null,compared,missing:[...missing,'transfer_cost']};
  gain-=cost.fraction;
  compared.push('transfer_cost');
  return {gain,compared,missing};
}
function evaluateSelection(input={}){
  const now=input.now,policy=policySettings(input.settings);
  const current=PROVIDERS.includes(input.current)?input.current:null;
  const base={advisory:true,mode:policy.mode,current,recommended:current,reason:'retain_current',nextReviewAt:null,nextConsiderAt:null,candidates:[],providers:[]};
  if(!finite(now)||now<=0||!current)return {...base,reason:'current_unverified'};
  const observations=input.providers&&typeof input.providers==='object'?input.providers:{};
  const source=observations[current];
  const candidateRows=PROVIDERS.map(provider=>{
    const observation=observations[provider],quota=observation?.quota;
    const reason=evidenceReason(observation,now,policy,provider===current);
    const validQuota=quota?.complete===true&&age(quota.observedAt,now,policy.evidenceMaxAgeMs)&&fraction(quota.remainingFraction);
    return {provider,name:provider,current:provider===current,certified:observation?.certified===true,
      eligible:reason==='eligible',reason,remainingFraction:validQuota?quota.remainingFraction:null,
      gain:null,score:null,compared:[],missing:[],
      availableFactors:provider===current?[]:availableFactors(source,observation,now,policy.evidenceMaxAgeMs)};
  });
  const result={...base,candidates:candidateRows,providers:candidateRows};
  // An eligible row is advisory only and must not imply even a proposed
  // elective move when a global prerequisite failed.
  function blocked(reason){
    for(const row of candidateRows)if(row.eligible&&!row.current){row.eligible=false;row.reason=reason;}
    return {...result,reason};
  }
  if(input.authorityVerified!==true||input.checkpointVerified!==true)return blocked('authority_unverified');
  if(policy.mode==='hold')return blocked('policy_hold');
  const currentRow=candidateRows.find(p=>p.current);
  // A current owner under pressure may still be the only safe owner.
  // Never infer automatic authority loss or emergency transfer from scores.
  if(currentRow.reason!=='eligible')return {...blocked('current_evidence_incomplete'),retentionDetail:currentRow.reason};
  if(!finite(input.lastTransferAt)||input.lastTransferAt<=0||input.lastTransferAt>now)return blocked('transfer_history_unverified');
  const nextReviewAt=input.lastTransferAt+policy.cooldownMs;
  const cooldown=now<nextReviewAt;
  for(const row of candidateRows){
    if(row.current||row.reason!=='eligible')continue;
    const score=pairScore(source,observations[row.provider],now,policy.evidenceMaxAgeMs);
    Object.assign(row,score,{score:score.gain});
    if(row.gain===null){row.reason='transfer_cost_unverified';row.eligible=false;}
    else if(input.requireAllFactors===true&&row.missing.length){row.gain=null;row.score=null;row.reason='selection_evidence_incomplete';row.eligible=false;}
    else if(row.gain<policy.minGain){row.reason='insufficient_advantage';row.eligible=false;}
    else if(cooldown){row.reason='cooldown';row.eligible=false;}
    else row.reason='material_advantage';
  }
  const better=candidateRows.filter(p=>p.reason==='material_advantage')
    .sort((a,b)=>b.gain-a.gain||PROVIDERS.indexOf(a.provider)-PROVIDERS.indexOf(b.provider))[0];
  if(better)return {...result,recommended:better.provider,reason:'material_advantage'};
  if(candidateRows.some(p=>p.reason==='cooldown'))return {...result,reason:'cooldown',nextReviewAt,nextConsiderAt:nextReviewAt};
  // If every certified alternative has a known specific blocker, expose
  // that reason instead of suggesting that the active provider won a score.
  const alternatives=candidateRows.filter(row=>!row.current&&row.certified);
  const reasons=[...new Set(alternatives.map(row=>row.reason))];
  const retentionDetail=reasons.length===1?reasons[0]:reasons.length===0?'not_certified':null;
  return {...result,retentionDetail};
}
module.exports={evaluateSelection,policySettings,PROVIDERS};
