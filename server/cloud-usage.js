'use strict';
// Published Free references, never the user's plan or a billing guarantee.
// https://neon.com/docs/introduction/plans  https://supabase.com/pricing
// https://developers.cloudflare.com/{d1,kv}/platform/pricing/
// https://upstash.com/pricing/redis  https://turso.tech/pricing
const HOUR=3600000,DAY=24*HOUR;
const references={
  neon:{transfer:[5000,'MB','month'],compute:[100,'CUh','month'],storage:[1000,'MB','storage']},
  supabase:{storage:[500,'MB','storage'],egress:[5000,'MB','month'],cached_egress:[5000,'MB','month']},
  d1:{rows_read:[5000000,'rows','day'],rows_written:[100000,'rows','day'],storage:[500,'MB','storage'],account_storage:[5000,'MB','storage']},
  kv:{lists:[1000,'requests','day'],deletes:[1000,'requests','day'],peak_storage:[1000,'MB','storage'],reads:[100000,'requests','day'],writes:[1000,'requests','day']},
  redis:{daily_commands:[null,'commands','day'],commands:[500000,'commands','month'],storage:[250,'MB','storage'],bandwidth:[10000,'MB','month']},
  turso:{rows_read:[500000000,'rows','month'],rows_written:[10000000,'rows','month'],storage:[5000,'MB','storage'],bytes_synced:[null,'MB','month']}
};
const valid=n=>Number.isFinite(n)&&n>=0;
// Published allowances have distinct scopes; a lower-bound metric can warn,
// but never establishes safe remaining account-wide capacity.
const metricScope=(name,key)=>name==='neon'?'project':name==='d1'?(key==='storage'?'database':'account'):
  name==='supabase'?(key==='storage'?'database':'account'):name==='kv'?'account':name==='turso'?'account':'database';
const futureProvider=(item,at)=>item?.source==='provider'&&
  (valid(item.at)&&item.at>at||valid(item.receivedAt)&&item.receivedAt>at);
function currentSample(item,at,period){
  // The provider's reporting interval and local receipt are separate.
  // A rollback between them must not turn future receipt evidence into
  // current capacity. Older imported observations may lack receivedAt.
  return item&&valid(item.at)&&item.at<=at&&
    (item.receivedAt===undefined||valid(item.receivedAt)&&item.receivedAt>=item.at&&item.receivedAt<=at)&&
    (period==='storage'||(item.resetAt?at<item.resetAt:item.at>=bounds(at,period)[0]));
}
// D1 row quotas belong to the entire UTC account day, including work
// already charged on databases no longer in the live inventory. Adaptive
// analytics can lag/revise lower. Retain the highest observed same-day
// cumulative counter for conservation, not as a new verified billing sample.
const d1Rows=(name,key)=>name==='d1'&&['rows_read','rows_written'].includes(key);
const rowCounter=n=>Number.isSafeInteger(n)&&n>=0;
function d1StoredFloor(m){
  if(m?.source!=='provider'||m.scope!=='account'||!rowCounter(m.used)||!valid(m.at)||
      (m.receivedAt!==undefined&&(!valid(m.receivedAt)||m.receivedAt<m.at)))return null;
  const [start]=bounds(m.at,'day');
  const prior=rowCounter(m.accountDayHighWater)&&valid(m.accountDayHighWaterAt)&&m.accountDayHighWaterAt>=start&&m.accountDayHighWaterAt<=m.at?m.accountDayHighWater:0;
  // Recover the retained floor from existing durable metric history even
  // for earlier releases which did not yet persist a dedicated watermark.
  const history=Array.isArray(m.history)?m.history.filter(p=>rowCounter(p?.value)&&valid(p.at)&&p.at>=start&&p.at<=m.at).map(p=>p.value):[];
  return Math.max(m.used,prior,...history);
}
function d1AccountFloor(name,key,m,at){
  if(!d1Rows(name,key)||!currentSample(m,at,'day')||bounds(m.at,'day')[0]!==bounds(at,'day')[0])return null;
  return d1StoredFloor(m);
}
function d1CounterRegressed(name,key,m,at){const floor=d1AccountFloor(name,key,m,at);return floor!==null&&(floor>m.used||m.accountCounterConflict===true);}
function bounds(at,period){
  if(period==='day'){const start=Math.floor(at/DAY)*DAY;return [start,start+DAY];}
  const d=new Date(at),y=d.getUTCFullYear(),m=d.getUTCMonth();
  return [Date.UTC(y,m),Date.UTC(y,m+1)];
}
// Provider-period forecasts require an observed complete billing window,
// or the documented UTC day used by D1/KV. A monthly quantity without
// a reset/start date is still an observation, not a calendar-month forecast.
function forecastWindow(name,period,m,at){
  if(valid(m?.startAt)&&valid(m?.resetAt)&&m.startAt<=m.at&&m.at<=at&&m.resetAt>at&&m.startAt<m.resetAt)
    return [m.startAt,m.resetAt];
  if(period==='day'&&['d1','kv'].includes(name)&&currentSample(m,at,period))return bounds(m.at,period);
  return null;
}
// Forecasts need observations of the same meter and billing evidence,
// not just the same provider/scope. An entitlement, window or quality
// change invalidates trend comparison even if old timestamps overlap.
function providerHistoryBasis(name,key,sample){
  const period=references[name]?.[key]?.[2];
  return JSON.stringify([sample.scope??null,sample.limit??null,sample.limitSource??null,sample.quality??null,
    sample.startAt??null,sample.resetAt??null,period==='day'&&['d1','kv'].includes(name)?bounds(sample.at,period)[0]:null]);
}
function forecastHistory(name,key,sample){
  if(!Array.isArray(sample?.history))return [];
  if(sample.source==='provider'&&sample.historyBasis!==providerHistoryBasis(name,key,sample))return [];
  return sample.history;
}
function addPoint(list,at,value){
  if(!valid(value))return;
  const point={at,value};
  if(Math.floor(list.at(-1)?.at/1800000)===Math.floor(at/1800000))list.pop();
  list.push(point);
  if(list.length>48)list.shift();
}
function project(used,limit,points,at,period,window){
  if(!valid(used)||!limit)return {};
  if(used>=limit)return {exhaustAt:at};
  const [start,end]=window||bounds(at,period);
  // A counter can reset mid-month. Discard pre-reset history and use a
  // median of recent slopes so one startup burst cannot dominate a day.
  const slopes=[];
  let next=used;
  for(let i=points.length-1;i>=0;i--){
    const p=points[i];
    if(p.at>=at)continue;
    if(period!=='storage'&&(p.at<start||p.value>next))break;
    next=p.value;
    if(at-p.at>900000)slopes.push((used-p.value)/(at-p.at));
    if(slopes.length>=12&&period==='day')break;
  }
  if(!slopes.length)return {};
  slopes.sort((a,b)=>a-b);
  const rate=slopes[Math.floor((slopes.length-1)/2)];
  if(!(rate>0))return {};
  const exhaustAt=at+Math.ceil((limit-used)/rate);
  if(period==='storage')return exhaustAt<at+365*DAY?{exhaustAt}:{};
  return {forecast:Math.round((used+rate*(end-at))*100)/100,...(exhaustAt<=end?{exhaustAt}:{})};
}
function usage(env,stores,now=Date.now,fetchImpl=globalThis.fetch){
  const samples={},diagnostics={},local={},due={},failures={},success={},refreshStarted={};
  let computeState,lastIdleAt,stateAt=0,matched=false,supabaseDenial=null,neonBranchId=null,neonBranchSample=null;
  const emit=(name,key,value,scope,extra={})=>{
    const {sampleAt,...metadata}=extra,at=now();
    if(sampleAt!==undefined&&(!valid(sampleAt)||sampleAt>at))return;
    record(name,key,value,'provider',sampleAt??at,{scope,...metadata,receivedAt:at});
  };
  const {management,supabaseDenialStages}=require('./cloud-management');
  const api=management(env,now,json,emit);
  const freshSupabaseStorage=(name,m,at)=>name==='supabase'&&m?.source==='provider'&&m.scope==='database'&&
    currentSample(m,at,'storage')&&at-m.at<2*HOUR&&valid(m.used)&&m.limitSource==='provider'&&valid(m.limit)&&m.limit>0;
  // No cached or estimated metric can authorize a quota transfer. Require
  // an endpoint belonging to the supplied project and a fresh live sample.
  if(stores.neon)stores.neon.providerPressure=(after=0)=>{
    const item=samples['neon.compute'],at=now();
    if(!matched||diagnostics.neon!=='available'||!success.neon||success.neon>at||item?.source!=='provider'||item.scope!=='project'||item.at<=after||item.at>at||
      at-item.at>=2*HOUR||!valid(item.resetAt)||item.resetAt<=at||stateAt>at||at-stateAt>2*HOUR||!currentSample(item,at,'month'))return 'unknown';
    const transfer=samples['neon.transfer'],storage=samples['neon.storage'];
    const fresh=(m,key)=>m?.source==='provider'&&m.scope==='project'&&m.at>after&&
      at-m.at<2*HOUR&&currentSample(m,at,references.neon[key][2])&&
      (key==='storage'||m.resetAt===item.resetAt);
    const knownTransfer=fresh(transfer,'transfer'),knownStorage=fresh(storage,'storage');
    // A single database measurement is only a lower bound on project storage.
    const measured=stores.neon,measuredFresh=valid(measured.bytes)&&measured.sizeAt>after&&
      measured.sizeAt<=at&&at-measured.sizeAt<2*HOUR;
    const ratio=Math.max(item.used/(item.limit||references.neon.compute[0]),
      knownTransfer?transfer.used/(transfer.limit||references.neon.transfer[0]):0,
      knownStorage?storage.used/(storage.limit||references.neon.storage[0]):0,
      measuredFresh?measured.bytes/1e6/references.neon.storage[0]:0);
    if(ratio>=.95)return 'critical';
    if(ratio>=.8)return 'watch';
    return knownTransfer&&knownStorage?'normal':'unknown';
  };
  // For non-Neon providers, current correctly scoped provider metrics and
  // measured per-database storage can establish pressure. Unknown or partial
  // usage never implies normal capacity, and stale samples cannot release
  // an ownership quota hold.
  for(const name of Object.keys(references).filter(n=>n!=='neon'))if(stores[name])stores[name].providerPressure=(after=0)=>{
    const at=now(),known=[];
    for(const [key,[limit,,period]] of Object.entries(references[name])){
      if(!limit)continue;
      let m=samples[name+'.'+key];
      const measuredBytes=stores[name].bytes;
      if(key==='storage'&&valid(measuredBytes)&&stores[name].sizeAt>(m?.at??0)){
        const sizeAt=stores[name].sizeAt;
        if(freshSupabaseStorage(name,m,at)){
          if(sizeAt>after&&sizeAt<=at&&at-sizeAt<2*HOUR)known.push({key,ratio:measuredBytes/1e6/m.limit,provider:false});
        }else m={at:sizeAt,used:measuredBytes/1e6,source:'measured',scope:'database'};
      }
      if(!currentSample(m,at,period)||m.at<=after||at-m.at>=2*HOUR||m.scope!==metricScope(name,key)||
        (m.source!=='provider'&&!(m.source==='measured'&&key==='storage'&&m.scope==='database')))continue;
      const capacity=m.limit||limit;
      if(valid(capacity)&&capacity>0)known.push({key,ratio:Math.max(m.used,d1AccountFloor(name,key,m,at)??0)/capacity,provider:m.source==='provider'&&m.quality!=='hourly_provisional'&&!d1CounterRegressed(name,key,m,at)});
    }
    if(known.some(m=>m.ratio>=.95))return 'critical';
    if(known.some(m=>m.ratio>=.8))return 'watch';
    const required=Object.entries(references[name]).filter(([,value])=>value[0]>0).map(([key])=>key);
    return diagnostics[name]==='available'&&success[name]>after&&success[name]<=at&&required.every(key=>known.some(m=>m.key===key&&m.provider))?'normal':'unknown';
  };
  // Optional owner-requested promotion is stricter than emergency failover.
  // An unknown or partial metric must not authorize discretionary switching.
  // These predicates only consume the existing fresh account telemetry.
  function strictHeadroom(name,key){
    const [published,,period]=references[name][key],at=now(),m=samples[name+'.'+key];
    if(!published||!currentSample(m,at,period)||at-m.at>=2*HOUR||m.scope!==metricScope(name,key)||(m.quality==='hourly_provisional'||d1CounterRegressed(name,key,m,at)))return false;
    if(m.source!=='provider'&&!(key==='storage'&&m.source==='measured'&&m.scope==='database'))return false;
    const limit=m.limit||published;
    return valid(m.used)&&valid(limit)&&limit>0&&m.used<limit*.8;
  }
  const freshProvider=name=>{const at=now();return diagnostics[name]==='available'&&success[name]>0&&success[name]<=at&&at-success[name]<2*HOUR;};
  for(const name of ['neon','supabase'])if(stores[name])stores[name].manualPromotionReady=()=>freshProvider(name)&&
    Object.entries(references[name]).filter(([,entry])=>entry[0]>0).every(([key])=>strictHeadroom(name,key));
  if(stores.d1){
    stores.d1.witnessRowsReserveReady=()=>{
      const info=stores.d1.info?.();
      return !!info&&freshProvider('d1')&&!stores.d1.deferOptional&&info.blockedUntil<=now()&&
        info.used<info.limit*.8&&['rows_read','rows_written'].every(key=>strictHeadroom('d1',key));
    };
    stores.d1.witnessReserveReady=()=>stores.d1.witnessRowsReserveReady()&&strictHeadroom('d1','storage');
  }
  // Advisory capacity ranking from already collected telemetry. A partial
  // lower bound can warn but cannot authorize an elective ownership change.
  for(const name of ['neon','supabase','d1','turso'])if(stores[name])stores[name].providerCapacity=()=>{
    const at=now(),ratios=[],missing=[],missingReasons={},unverifiedLimits=[],observations=[],forecasts=[],forecastMissing=[];let referenceUsed=false,provisional=false;
    const fraction=(used,limit)=>Math.max(0,Math.min(1,1-used/limit));
    for(const [key,[reference,,period]] of Object.entries(references[name])){
      if(!reference)continue;
      let m=samples[name+'.'+key];
      if(name!=='neon'&&key==='storage'&&valid(stores[name].bytes)&&stores[name].sizeAt>(m?.at??0)&&!freshSupabaseStorage(name,m,at))
        m={at:stores[name].sizeAt,used:stores[name].bytes/1e6,scope:'database',source:'measured'};
      const allowed=m?.source==='provider'||key==='storage'&&m?.source==='measured'&&metricScope(name,key)==='database';
      let reason;
      if(!m)reason=name==='supabase'?'management_evidence_unavailable':name==='neon'&&key==='storage'?'project_storage_unverified':'missing_sample';
      else if(m.scope!==metricScope(name,key))reason='scope_mismatch';
      else if(!allowed)reason='sample_not_provider';
      else if(!currentSample(m,at,period))reason='period_unknown_or_expired';
      else if(at-m.at>=2*HOUR)reason='stale';
      else if(d1CounterRegressed(name,key,m,at))reason='account_counter_regressed';
      else if(!valid(m.used)||!valid(m.limit||reference)||(m.limit||reference)<=0)reason='invalid_sample';
      if(reason){missing.push(key);missingReasons[key]=reason;continue;}
      const limit=m.limit||reference,official=m.limitSource==='provider'&&valid(m.limit)&&m.limit>0;
      if(!official){referenceUsed=true;unverifiedLimits.push(key);}
      provisional||=m.quality==='hourly_provisional';
      const measured=freshSupabaseStorage(name,m,at)&&valid(stores[name].bytes)&&stores[name].sizeAt>m.at&&stores[name].sizeAt<=at&&at-stores[name].sizeAt<2*HOUR?stores[name].bytes/1e6:0;
      ratios.push(fraction(Math.max(m.used,measured),limit));observations.push(m.at);
      if(period==='storage')continue;
      // Forecast is advisory: exact entitlement, a known billing window,
      // two recent pre-sample observations and monotonic sample timestamps.
      const window=forecastWindow(name,period,m,at);
      const points=forecastHistory(name,key,m).filter(p=>valid(p?.at)&&valid(p?.value));
      const prior=window?points.filter(p=>p.at>=window[0]&&m.at-p.at>900000):[];
      const increasing=points.every((p,i)=>!i||p.at>points[i-1].at);
      const projected=official&&m.source==='provider'&&window&&increasing&&prior.length>=2?project(m.used,limit,points,m.at,period,window):{};
      if(valid(projected.forecast))forecasts.push(fraction(projected.forecast,limit));
      else if(official&&m.used>=limit)forecasts.push(0);
      else forecastMissing.push(key);
    }
    const complete=missing.length===0&&freshProvider(name)&&(name!=='neon'||matched&&stateAt<=at&&at-stateAt<2*HOUR);
    const observedAt=complete?Math.min(...observations,success[name],...(name==='neon'?[stateAt]:[])):null;
    const forecastComplete=complete&&!unverifiedLimits.length&&!forecastMissing.length&&forecasts.length>0;
    // Alpha billing meter lacks a documented completeness watermark. Its
    // observations are useful in the UI and to protect against high usage,
    // but they must not authorize an elective ownership change.
    const transferKey=name==='neon'?'transfer':name==='supabase'?'egress':null;
    // Separate exact transfer-meter evidence is useful even if an unrelated
    // storage/compute gauge is missing. Never equate provisional reported
    // consumption or a stream byte count with billable egress/headroom.
    const m=transferKey?samples[name+'.'+transferKey]:null;
    const freshTransfer=m&&freshProvider(name)&&valid(refreshStarted[name])&&
      valid(m.receivedAt)&&m.receivedAt>=refreshStarted[name]&&m.receivedAt<=success[name]&&
      currentSample(m,at,'month')&&at-m.at<2*HOUR&&m.scope===metricScope(name,transferKey)&&
      m.source==='provider'&&m.limitSource==='provider'&&valid(m.used)&&valid(m.limit)&&m.limit>0&&Number.isFinite(m.used/m.limit)&&
      Number.isSafeInteger(Math.floor(m.limit*1e6))&&Math.floor(m.limit*1e6)>0&&
      (name!=='neon'||matched&&stateAt<=at&&at-stateAt<2*HOUR);
    // A successful refresh that omitted the transfer meter cannot reuse
    // its cached entitlement as present-cycle elective proof. Other provider
    // gates and all emergency/manual behavior remain unchanged.
    const electionReady=complete&&!referenceUsed&&!provisional&&(!transferKey||!!freshTransfer);
    const allowance=electionReady&&transferKey?Math.floor(m.limit*1e6):null;
    const transferEvidence=freshTransfer?{metric:transferKey,scope:m.scope,observedAt:m.at,
      limitBytes:Math.floor(m.limit*1e6),reportedUsedFraction:m.used/m.limit,
      quality:m.quality==='hourly_provisional'?'hourly_provisional':'provider_observation',
      electionReady}:null;
    return {complete,electionReady,transferEvidence,
      ...(Number.isSafeInteger(allowance)&&allowance>0?{transferLimitBytes:allowance}:{}),
      quality:provisional?'hourly_provisional':complete&&!referenceUsed?'verified':'incomplete',
      remainingFraction:ratios.length?Math.min(...ratios):null,missing,missingReasons,unverifiedLimits,
      limitBasis:ratios.length?(referenceUsed?'published_reference':'provider'):'unknown',observedAt,
      forecastRemainingFraction:forecastComplete?Math.min(...ratios,...forecasts):null,
      forecastObservedAt:forecastComplete?observedAt:null,forecastMissing,managementDiagnostic:diagnostics[name]||'measured_only',...(name==='d1'?{storageDiagnostic:diagnostics.d1Storage||'measured_only'}:{})};
  };
  let flight;
  function record(name,key,value,source='measured',at=now(),extra={}){
    if(!valid(value)||!references[name]?.[key])return;
    const id=name+'.'+key,prev=samples[id],basis=source==='provider'?providerHistoryBasis(name,key,{...extra,at}):null;
    const compatible=prev?.source===source&&prev.scope===extra.scope&&Array.isArray(prev.history)&&
      (source!=='provider'||prev.historyBasis===basis);
    const dailyAccount=d1Rows(name,key)&&source==='provider'&&extra.scope==='account';
    if(dailyAccount&&!rowCounter(value))return;
    // A rollback of our observation clock cannot erase a retained same-day
    // provider floor. Leave prior evidence quarantined until clock catches up.
    if(dailyAccount&&futureProvider(prev,extra.receivedAt??at))return;
    const previousFloor=dailyAccount?d1AccountFloor(name,key,prev,extra.receivedAt??at):null;
    const history=compatible?prev.history:[];
    addPoint(history,at,value);
    const floor=dailyAccount?Math.max(value,previousFloor??0):null;
    samples[id]={at,used:value,source,history,...extra,...(source==='provider'?{historyBasis:basis}:{}),
      ...(dailyAccount?{accountDayHighWater:floor,accountDayHighWaterAt:floor>value?prev.at:at}:{})};
  }
  function describe(name,info){
    const at=now(),history=local[name]??=[];
    if(valid(stores[name]?.bytes)&&stores[name].sizeAt>(samples[name+'.storage']?.at??0)&&!freshSupabaseStorage(name,samples[name+'.storage'],at)&&!futureProvider(samples[name+'.storage'],at))record(name,'storage',stores[name].bytes/1e6,'measured',stores[name].sizeAt,{scope:'database'});
    addPoint(history,at,info.used);
    const metrics=Object.entries(references[name]||{}).map(([key,[limit,unit,period]])=>{
      const stored=samples[name+'.'+key];
      let item=currentSample(stored,at,period)?stored:null;
      const measured=stores[name]?.counts?.()?.[key];
      if(valid(measured)&&period==='day'&&(!item||item.source!=='provider')){
        // Display an explicitly local lower-bound counter without replacing
        // a provider observation made future by the clock rollback. Its
        // conservative high reserve must survive repeated status draws.
        if(futureProvider(stored,at))item={at,used:measured,source:'measured',scope:'relay',history:[]};
        else{record(name,key,measured,'measured',at,{scope:'relay'});item=samples[name+'.'+key];}
      }
      if(key==='storage'&&!item&&futureProvider(stored,at)&&valid(stores[name]?.bytes)&&
        valid(stores[name].sizeAt)&&stores[name].sizeAt<=at){
        item={at:stores[name].sizeAt,used:stores[name].bytes/1e6,source:'measured',scope:'database',history:[]};
      }
      if(name==='neon'&&key==='compute'&&!item&&valid(stores.neon?.computeHours?.())){
        const estimate=stores.neon.computeHours();
        if(futureProvider(stored,at))item={at,used:estimate,source:'estimate',history:[]};
        else{record(name,key,estimate,'estimate');item=samples[name+'.'+key];}
      }else if(item?.source==='estimate'){
        record(name,key,stores.neon.computeHours(),'estimate');item=samples[name+'.'+key];
      }
      const m={key,limit,unit,period,limitScope:metricScope(name,key),source:'reference',used:null,history:[],...item};
      // A group-scoped database cannot establish the remaining account quota.
      // Neon compute_time_seconds is compute-size-weighted, not elapsed wall or CPU core time.
      if((m.scope&&m.scope!==m.limitScope)||key==='peak_storage'){
        m.partialScope=true;
        return m;
      }
      if(period==='day'&&['kv','d1'].includes(name))m.resetAt=bounds(at,'day')[1];
      if(d1CounterRegressed(name,key,item,at)){
        // Latest provider observation and the earlier retained charge are
        // both real observations, but current remaining capacity is unknown.
        // Do not draw a fake progress bar or a forecast from the lower value.
        return {...m,source:'reference',used:null,quality:'account_counter_regressed',
          providerObservedUsed:item.used,historicalAccountUsageFloor:d1AccountFloor(name,key,item,at)};
      }
      if(item&&at-item.at<=6*HOUR&&item.source!=='estimate'){
        const window=forecastWindow(name,period,item,at);
        if(period==='storage'||window)Object.assign(m,project(item.used,m.limit,forecastHistory(name,key,item),item.at,period,window));
      }
      return m;
    });
    const providerPressure=stores[name]?.providerPressure?.()||'unknown';
    // D1 election requests bypass optional budgets. Preserve at least the
    // final fifth of both row budgets and the internal operation allowance.
    const reserve=name==='d1' ? .8 : .9;
    // An old high provider reading is not a current-period total. But when
    // no valid reset date was ever observed, crossing midnight on the first
    // cannot by itself clear a conservative optional-work reserve. A new
    // valid low reading or an observed reset can replace this evidence.
    const d1HistoricalReserve=name==='d1'&&['rows_read','rows_written'].some(key=>{const m=samples['d1.'+key],floor=d1AccountFloor(name,key,m,at);return floor!==null&&floor>=(m?.limit||references.d1[key][0])*reserve;});
    const conservativeHigh=Object.entries(references[name]||{}).some(([key,[reference,,period]])=>{
      const item=samples[name+'.'+key],limit=item?.limit||reference;
      // A clock rollback cannot clear a known high optional-work hold
      // merely because the receipt or sample now appears in the future.
      const clockRollback=valid(item?.at)&&item.at>at||valid(item?.receivedAt)&&item.receivedAt>at;
      const unknownCycle=period==='month'&&(!valid(item?.resetAt)||item.resetAt<=item.at);
      return item?.source==='provider'&&valid(item.at)&&(clockRollback||unknownCycle)&&
        valid(item.used)&&valid(limit)&&limit>0&&Math.max(item.used,d1Rows(name,key)&&rowCounter(item.accountDayHighWater)?item.accountDayHighWater:0)>=reserve*limit;
    });
    if(stores[name])stores[name].deferOptional=d1HistoricalReserve||conservativeHigh||(name==='d1'&&info.limit>0&&info.used>=reserve*info.limit)||metrics.some(m=>m.limit>0&&m.used!==null&&
      (m.source==='provider'||m.source==='measured')&&
      // Partial/relay observations are lower bounds. A crossing is useful
      // for conservation, but cannot be presented as an actual quota total.
      (m.used>=reserve*m.limit||(!m.partialScope&&at-m.at<=6*HOUR&&m.forecast>=m.limit)))||
      (freshSupabaseStorage(name,samples[name+'.storage'],at)&&valid(stores[name].bytes)&&stores[name].sizeAt<=at&&
        at-stores[name].sizeAt<2*HOUR&&stores[name].bytes/1e6>=reserve*samples[name+'.storage'].limit);
    const diagnostic=success[name]>at||metrics.some(m=>m.at&&at-m.at>6*HOUR)?'stale':diagnostics[name]||'measured_only';
    const {exhaustAt}=project(info.used,info.limit,history,at,'day');
    const lastSuccessAt=success[name]>at?null:success[name]||Math.max(0,...metrics.filter(m=>m.source==='provider'||m.key==='storage'&&m.source==='measured').map(m=>m.at));
    return {...info,metrics,diagnostic,history,exhaustAt,providerPressure,capacity:stores[name]?.providerCapacity?.(),lastSuccessAt,nextRefreshAt:due[name],
      ...(name==='neon'?{computeState:stateAt<=at&&at-stateAt<=2*HOUR?computeState:undefined,lastIdleAt:lastIdleAt<=at?lastIdleAt:undefined,branchStorage:describeNeonBranch(at)}:{}),
      ...(name==='supabase'?{managementDenial:supabaseDenial?{...supabaseDenial}:null}:{}),deferred:!!stores[name]?.deferOptional};
  }
  // Connected branch storage is deliberately outside the project quota
  // metrics. It cannot change routing, alerts, optional-work reserves or
  // persistent usage history, and no resource identity is exposed.
  function describeNeonBranch(at){
    if(!matched||stateAt>at||at-stateAt>=2*HOUR||!neonBranchId||
      neonBranchSample?.id!==neonBranchId||neonBranchSample.at>at||at-neonBranchSample.at>=2*HOUR)return null;
    const limit=api.neonBranchStorageLimit();
    return {quality:'observational_only',usedBytes:neonBranchSample.usedBytes,
      observedAt:neonBranchSample.at,limitBytes:limit?.limitBytes??null,limitObservedAt:limit?.at??null};
  }
  async function json(url,authorization,body){
    const r=await fetchImpl(url,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{Authorization:authorization,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok){
      const header=r.headers?.get?.('retry-after');
      const retry=header&&/^\d+$/.test(header)?1000*Number(header):Date.parse(header)-now();
      throw Object.assign(Error('Usage unavailable'),{status:r.status,denied:r.status===401||r.status===403,retry});
    }
    return r.json();
  }
  async function cloudflare(name){
    const account=env.CLOUDFLARE_ACCOUNT_ID,token=env.CLOUDFLARE_ANALYTICS_TOKEN||env.CLOUDFLARE_API_TOKEN;
    if(!/^[0-9a-f]{32}$/i.test(account)||!token)throw Error();
    const requestedAt=now(),date=new Date(requestedAt).toISOString().slice(0,10),d1=name==='d1';
    const dataset=d1?'d1AnalyticsAdaptiveGroups':'kvOperationsAdaptiveGroups';
    const fields=d1?'sum {rowsRead rowsWritten}':'sum {requests} dimensions {actionType}';
    const ns=env.CLOUDFLARE_KV_NAMESPACE_ID?.replaceAll('-','');
    const storage=!d1&&/^[a-f0-9]{32}$/i.test(ns)?' kvStorageAdaptiveGroups(limit:1,filter:{namespaceId:"'+ns+'",date_geq:$day,date_leq:$day}){max{byteCount}}':'';
    const query='query($account:string!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){'+dataset+
      '(limit:100,filter:{date_geq:$day,date_leq:$day}){'+fields+'}'+storage+'}}}';
    const r=await json('https://api.cloudflare.com/client/v4/graphql','Bearer '+token,{query,variables:{account,day:date}});
    // The query is explicitly scoped to a UTC calendar day. Never stamp
    // yesterday's response as today's usage if the request spans midnight,
    // or publish it after a local clock rollback. Ordinary refresh/backoff
    // continues without issuing a second request here.
    const receivedAt=now();
    if(receivedAt<requestedAt||new Date(receivedAt).toISOString().slice(0,10)!==date)return 'partial';
    const accounts=r.data?.viewer?.accounts;
    if(d1&&(r.errors!==undefined&&!Array.isArray(r.errors)||!r.errors?.length&&(!Array.isArray(accounts)||accounts.length!==1)))throw Error('Usage unavailable');
    const result=accounts?.[0],rows=result?.[dataset];
    const bytes=result?.kvStorageAdaptiveGroups?.[0]?.max?.byteCount;
    if(valid(bytes))emit('kv','peak_storage',bytes/1e6,'database',{sampleAt:requestedAt});
    if(!r.errors?.length&&Array.isArray(rows)&&!rows.length)return valid(bytes)?'partial':'no_samples';
    if(r.errors?.length||!Array.isArray(rows)||rows.length>=100){
      const denied=Array.isArray(r.errors)&&r.errors.some(e=>/permission|not authori[sz]ed|forbidden|access denied|does not have access|authentication/i.test(e?.message));
      throw Object.assign(Error('Usage unavailable'),{denied});
    }
    if(d1){
      const totals=[['rowsRead','rows_read'],['rowsWritten','rows_written']].map(([field,key])=>{
        if(!rows.every(row=>rowCounter(row.sum?.[field])))throw Error();
        const value=rows.reduce((n,row)=>n+row.sum[field],0);
        if(!rowCounter(value))throw Error();
        return [key,value];
      });
      // Both row dimensions must validate before either replaces observed
      // evidence. A malformed half-response cannot become a new sample.
      for(const [key,value] of totals)emit(name,key,value,'account',{sampleAt:requestedAt});
      if(totals.some(([key])=>d1CounterRegressed(name,key,samples[name+'.'+key],receivedAt)))return 'partial';
    }else{
      let found=false;
      for(const [action,key] of [['read','reads'],['write','writes'],['list','lists'],['delete','deletes']]){
        const group=rows.filter(x=>String(x.dimensions?.actionType).toLowerCase()===action);
        if(group.length&&group.every(x=>valid(x.sum?.requests))){
          emit(name,key,group.reduce((n,x)=>n+x.sum.requests,0),'account',{sampleAt:requestedAt});found=true;
        }
      }
      if(!found)return 'no_samples';
    }
  }
  function backoff(name,e){
    const attempts=failures[name]=Math.min(6,(failures[name]||0)+1);
    const delay=Math.max(e.denied?6*HOUR:0,Math.min(12*HOUR,2**attempts*HOUR),valid(e.retry)?e.retry:0);
    due[name]=now()+delay;
    return e.denied?'analytics_access_denied':e.status===429?'rate_limited':e.unmatched?'resource_unmatched':'analytics_unavailable';
  }
  async function observeEndpoint(){
    const name='endpoint',at=now(),store=stores.neon;
    if(!store?.configured||!env.NEON_PROJECT_ID||!env.NEON_API_KEY||!env.DATABASE_URL||at<(due[name]||0))return;
    try{
      const observation=await api.endpoint();
      if(!observation)throw Error('Missing endpoint');
      matched=true;stateAt=now();failures[name]=0;
      const previous=computeState;
      computeState=observation.state;
      lastIdleAt=computeState==='idle'?stateAt:observation.lastIdleAt||lastIdleAt;
      if(previous!==computeState)console.log('Cloud compute state:',computeState||'unknown','idle observed',!!lastIdleAt);
      due[name]=stateAt+(computeState==='active'?6*60000:HOUR);
      const branchId=stateAt>=at?observation.branchId||null:null;
      if(neonBranchId!==branchId){neonBranchId=branchId;neonBranchSample=null;}
      return true;
    }catch(e){matched=false;neonBranchId=null;neonBranchSample=null;backoff(name,e);}
  }
  async function observeNeonBranch(){
    // At most one targeted control-plane GET/hour, never a SQL query or
    // a new liveness check. The ordinary endpoint observation is required.
    const name='neonBranch',at=now(),id=neonBranchId;
    if(!matched||!id||stateAt>at||at-stateAt>=2*HOUR||at<(due[name]||0))return;
    try{
      const sample=await api.neonBranchStorage(id);
      neonBranchSample=sample&&neonBranchId===id&&sample.at>=at&&sample.at<=now()?{...sample,id}:null;
      failures[name]=0;due[name]=now()+HOUR;
    }catch(e){neonBranchSample=null;backoff(name,e);}
  }
  async function load(name,managementOnly=false){
    const store=stores[name];
    if(!store?.configured||now()<(due[name]||0))return;
    const started=now();refreshStarted[name]=started;
    try{
      const status=api[name]?await api[name]():await store.meter(()=>cloudflare(name));
      diagnostics[name]=status||'available';
      if(name==='supabase')supabaseDenial=null;
      failures[name]=0;
      if(['available','partial'].includes(diagnostics[name]))success[name]=now();
      const high=Object.keys(references[name]).some(key=>{
        const m=samples[name+'.'+key],limit=m?.limit||references[name][key][0];
        return limit&&m?.source==='provider'&&(m.receivedAt??m.at)>=started&&Math.max(m.used,d1AccountFloor(name,key,m,now())??0)>=.8*limit;
      });
      due[name]=now()+(high?HOUR/4:HOUR);
    }catch(e){
      diagnostics[name]=backoff(name,e);
      if(name==='supabase')supabaseDenial=e?.denied===true&&[401,403].includes(e.status)&&
        supabaseDenialStages.includes(e.managementStage)&&typeof e.managementPartial==='boolean'
        ?{stage:e.managementStage,partial:e.managementPartial}:null;
    }
    if(name==='supabase')return; // never wake it for metering
    if(!managementOnly&&store.size&&!store.deferOptional&&!(samples[name+'.storage']?.at>=started)){
      try{
        const bytes=await store.size();
        if(valid(bytes))record(name,'storage',bytes/1e6,'measured',now(),{scope:'database'});
      }catch{/* Optional SQL/INFO visibility is independent of the management API. */}
    }
  }
  async function loadD1Storage(){
    const name='d1Storage';if(!stores.d1?.configured||now()<(due[name]||0))return;
    try{diagnostics[name]=await api.d1Storage();failures[name]=0;due[name]=now()+HOUR;}
    catch(e){diagnostics[name]=backoff(name,e);}
  }
  function refresh(managementOnly=false){
    if(!flight)flight=Promise.all([...Object.keys(references).map(name=>load(name,managementOnly)),observeEndpoint().then(observed=>observed?observeNeonBranch():undefined),loadD1Storage()]).finally(()=>{flight=null;});
    return flight;
  }
  function importHistory(data){
    for(const [id,item] of Object.entries(data||{})){
      const [name,key]=id.split('.');
      if((item.source==='measured'&&key!=='storage')||!Object.hasOwn(references,name)||!Object.hasOwn(references[name],key)||item.source==='estimate'||!valid(item.used)||!Array.isArray(item.history))continue;
      const incoming={...item,history:item.history.slice(-48)};
      if(d1Rows(name,key)){
        // Existing monitor history is best-effort, not a durable commit log:
        // persistence is intentionally deferred under high quota pressure.
        // On restart only the surviving authenticated snapshot can preserve
        // an earlier floor; never add a persistence write or wake D1 solely
        // for this meter. Missing history initially grants no reserve.
        const importedFloor=d1StoredFloor(incoming);if(importedFloor===null)continue;
        const current=samples[id],activeFloor=d1StoredFloor(current);
        if(activeFloor===null){
          // A current-day relay-local counter is not authoritative, but a
          // previous UTC day's imported row sample may not replace it.
          if(valid(current?.at)&&bounds(current.at,'day')[0]>bounds(incoming.at,'day')[0])continue;
          samples[id]={...incoming,accountDayHighWater:importedFloor,accountDayHighWaterAt:incoming.at};
          diagnostics.d1='partial';delete success.d1;continue;
        }
        const asDay=bounds(current.at,'day')[0],isDay=bounds(incoming.at,'day')[0];
        if(isDay<asDay)continue; // documented UTC reset, no old-day carry
        const later=incoming.at>current.at||incoming.at===current.at&&(incoming.receivedAt??incoming.at)>(current.receivedAt??current.at);
        const chosen=later?incoming:current;
        if(isDay>asDay){
          samples[id]={...incoming,accountDayHighWater:importedFloor,accountDayHighWaterAt:incoming.at};
          diagnostics.d1='partial';delete success.d1;continue;
        }
        const sameTime=incoming.at===current.at&&(incoming.receivedAt??incoming.at)===(current.receivedAt??current.at);
        const conflict=!!chosen.accountCounterConflict||sameTime&&incoming.used!==current.used;
        // A delayed import must not overwrite a fresher live sample or
        // lower a retained peak in the same account billing interval.
        samples[id]={...chosen,accountDayHighWater:Math.max(activeFloor,importedFloor),accountDayHighWaterAt:chosen.at,
          ...(conflict?{accountCounterConflict:true}:{})};
        // A stored observation (even one newer than the local clock) is not
        // fresh live-account evidence from this process. Any regression or
        // equal-time contradiction is also explicitly unqualified.
        if(later||d1CounterRegressed(name,key,samples[id],now())){
          diagnostics.d1='partial';delete success.d1;
        }
        continue;
      }
      samples[id]=incoming;
    }
  }
  function recoveryQuota(){
    // Only fresh, matched, official project data and an explicit provider
    // limit count as evidence of an exhausted quota.
    const m=samples['neon.compute'];
    const at=now();
    if(!matched||diagnostics.neon!=='available'||stateAt>at||success.neon>at||!m||m.source!=='provider'||
      !valid(m.used)||at-m.at>=2*HOUR||!currentSample(m,at,'month'))return null;
    const officialLimit=m.limitSource==='provider'&&valid(m.limit)&&m.limit>0?m.limit:null;
    const resetAt=valid(m.resetAt)&&m.resetAt>now()?m.resetAt:null;
    return {provider:'Neon',metric:'compute',used:m.used,limit:officialLimit,
      referenceLimit:references.neon.compute[0],resetAt,at:m.at,
      exhausted:officialLimit!==null&&resetAt!==null&&m.used>=officialLimit};
  }
  // Recovery diagnostics consume existing management samples only. This does
  // not call describe(), which records local estimates and mutates budgets;
  // nor does it query a sleeping provider. Fixed metric/provider names and
  // scalar allowlisted fields are safe for private service logs.
  function recoveryMeasurements(){
    const at=now(),result={};
    for(const [name,metrics] of Object.entries(references)){
      result[name]={};
      for(const [key,[referenceLimit,unit,period]] of Object.entries(metrics)){
        let m=samples[name+'.'+key];
        if(key==='storage'&&valid(stores[name]?.bytes)&&valid(stores[name]?.sizeAt)&&stores[name].sizeAt>(m?.at??0)&&!freshSupabaseStorage(name,m,at))
          m={at:stores[name].sizeAt,used:stores[name].bytes/1e6,source:'measured',scope:'database'};
        const supported=m&&currentSample(m,at,period)&&valid(m.used)&&
          ['provider','measured'].includes(m.source)&&['account','project','database','relay'].includes(m.scope)&&
          (m.source==='provider'||key==='storage');
        const observed=supported&&m.at>0;
        const expectedScope=metricScope(name,key),scopeMatches=!!observed&&m.scope===expectedScope;
        // A provider's preliminary meter, lower-bound scope, or stale sample
        // may be informative to an operator but never evidence of complete
        // capacity. Use a closed vocabulary, without leaking API payloads.
        const regressed=!!observed&&d1CounterRegressed(name,key,m,at);
        const fresh=!!observed&&!regressed&&at-m.at<2*HOUR;
        const quality=regressed?'account_counter_regressed':!observed?'unknown':m.source==='measured'?'local_measurement':
          m.quality==='hourly_provisional'?'hourly_provisional':'provider_reported';
        const limit=scopeMatches&&m.limitSource==='provider'&&valid(m.limit)&&m.limit>0?m.limit:null;
        result[name][key]={used:observed&&!regressed?m.used:null,unit,scope:observed?m.scope:expectedScope,limitScope:expectedScope,
          partialScope:!!observed&&!scopeMatches,source:observed&&!regressed?m.source:'unknown',quality,observedAt:observed?m.at:null,
          fresh,providerLimit:limit,referenceLimit,
          ...(regressed?{providerObservedUsed:m.used,historicalAccountUsageFloor:d1AccountFloor(name,key,m,at)}:{}),
          ...(observed&&valid(m.resetAt)&&m.resetAt>at?{resetAt:m.resetAt}:{})};
      }
    }
    return result;
  }
  if(stores.neon)stores.neon.providerExhausted=()=>recoveryQuota()?.exhausted===true;
  return {refresh,recoveryQuota,recoveryMeasurements,describe,record,importHistory,exportHistory:()=>samples,redisDatabaseId:()=>api.redisDatabaseId()};
}
module.exports={usage,project,addPoint};
