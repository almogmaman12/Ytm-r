'use strict';
const {ledger,transition,NEXT}=require('./cloud-ledger');
const {createBackgroundTimers}=require('./cloud-background-timers');
const {evaluateSelection,PROVIDERS}=require('./cloud-selection-policy');
const {createSelectionObservations,checkpointCost,checkpointTransferEvidence}=require('./cloud-selection-observations');
const {endpoint,poolFor,guard,verify,copy,originOf,failedBeforeCallback,endpointResourceDigest}=require('./cloud-postgres');
const rawTypes={getTypeParser:()=>v=>v};
const readOnly=sql=>/^\s*SELECT\b/i.test(sql)&&!/(\bINTO\b|\bFOR\s+UPDATE\b|;)/i.test(sql);
// Internal outcome classification; never authorize retry or expose provider errors.
const uncertainMutations=new WeakSet();
const nativeAlertSources=new WeakMap();
const nativeLayoutSources=new WeakMap();
const isNativeLayoutReceiptSource=x=>!!x&&typeof x.writeNativeLayoutReceipt==='function'&&nativeLayoutSources.get(x)===x.writeNativeLayoutReceipt;
const nativeShareRevokeSources=new WeakMap();
const nativeDeviceRevokeSources=new WeakMap();
const nativeDeviceRenameSources=new WeakMap();
const isNativeDeviceRenameReceiptSource=x=>!!x&&typeof x.writeNativeDeviceRenameReceipt==='function'&&nativeDeviceRenameSources.get(x)===x.writeNativeDeviceRenameReceipt;
const nativeBackupDeleteSources=new WeakMap();
const nativeReceiptHistorySources=new WeakMap();
const isNativeReceiptHistorySource=x=>!!x&&typeof x.captureNativeReceiptHistory==='function'&&nativeReceiptHistorySources.get(x)===x.captureNativeReceiptHistory;
const isNativeBackupDeleteReceiptSource=x=>!!x&&typeof x.writeNativeBackupDeleteReceipt==='function'&&nativeBackupDeleteSources.get(x)===x.writeNativeBackupDeleteReceipt;
const isNativeDeviceRevokeReceiptSource=x=>!!x&&typeof x.writeNativeDeviceRevokeReceipt==='function'&&nativeDeviceRevokeSources.get(x)===x.writeNativeDeviceRevokeReceipt;
const isNativeShareRevokeReceiptSource=x=>!!x&&typeof x.writeNativeShareRevokeReceipt==='function'&&nativeShareRevokeSources.get(x)===x.writeNativeShareRevokeReceipt;
const isNativeAlertReceiptSource=x=>!!x&&typeof x.writeNativeAlertReceipt==='function'&&nativeAlertSources.get(x)===x.writeNativeAlertReceipt;
function markUnconfirmedMutation(e){
  const error=e&&(typeof e==='object'||typeof e==='function')?e:Error('Mutation outcome unconfirmed');
  uncertainMutations.add(error);return error;
}
const isUnconfirmedMutation=e=>!!e&&(typeof e==='object'||typeof e==='function')&&uncertainMutations.has(e);
function router({witness:authority,db,stores,now=Date.now,log=console.log,isActive=null,requireCapacityRanking=false,migrationPreflight=false,backgroundClock,intelligentSelection=false,selectionEvidence=null,coordinationD1=null}){
  const background=createBackgroundTimers(backgroundClock);
  const selectionObservations=createSelectionObservations();
  let state,tail=Promise.resolve(),syncing=false,reason='',lastSync=0,lastHealth=0,lastAudit=0;
  let pendingSince=0,healthySince=0,reads=0,lastWork=0,failures=0,nextRetry=0;
  let electiveCandidate=null,electiveContext=null,electiveSince=0,lastVerifiedCopy=null,lastElectiveCheck=null;
  let witnessStatus='pending',databaseStatus='pending',failure=null,phase='starting';
  // A failed cold-start proof must not leave an internal query path usable.
  // Set only after both legacy durable guards have been independently checked.
  let coldVerified=false;
  // One optional, process-local scheduling observer. This is a hint only;
  // no provider call, export authority, writer capability or persistence.
  let checkpointObserver=null,pendingCheckpointNotice=null,lastCheckpointNotice=null;
  function observeVerifiedCheckpoint(onCheckpoint){
    if(typeof onCheckpoint!=='function'||checkpointObserver||background.stopped())return null;
    checkpointObserver=onCheckpoint;
    return ()=>{if(checkpointObserver===onCheckpoint){checkpointObserver=null;lastCheckpointNotice=null;}};
  }
  function isVerifiedCheckpointCurrent(proof){
    return !!proof&&proof===lastCheckpointNotice&&background.active()&&!syncing&&coldVerified&&
      !reason&&witnessStatus==='verified'&&databaseStatus==='verified'&&sameSeal(state,proof);
  }
  function publishCheckpointNotice(){
    const proof=pendingCheckpointNotice;pendingCheckpointNotice=null;
    if(!proof||!checkpointObserver)return;
    lastCheckpointNotice=proof;
    if(!isVerifiedCheckpointCurrent(proof)){lastCheckpointNotice=null;return;}
    // Not inside the router's serialization callback; never await optional
    // work (which needs serial() itself) or propagate an observer failure.
    try{void Promise.resolve(checkpointObserver(proof)).catch(()=>{});}catch{}
  }
  // Observational, relay-wide and bounded. No payloads, timestamps, room
  // identities, permission changes, persistence or durable acknowledgements.
  const routeNames=new Set(require('./cloud-named-dispatch').methods);
  const freshRoute=()=>({attempts:0,returned:0,mutationUnconfirmed:0,otherRejected:0});
  const routeCounts={named:freshRoute(),rawQuery:freshRoute(),rawBatch:freshRoute()};
  const namedSeen=new Set();
  const increment=(row,key)=>{if(row[key]<Number.MAX_SAFE_INTEGER)row[key]++;};
  async function observeRoute(kind,name,run){
    const row=routeCounts[kind];
    if(kind==='named'&&routeNames.has(name))namedSeen.add(name);
    increment(row,'attempts');
    try{const result=await run();increment(row,'returned');return result;}
    catch(e){increment(row,isUnconfirmedMutation(e)?'mutationUnconfirmed':'otherRejected');throw e;}
  }
  function routeObservation(){
    return {mode:'process_local_legacy_observation',unit:'route_attempts',durableJournalAck:false,resetOnRestart:true,
      routes:Object.fromEntries(Object.entries(routeCounts).map(([key,row])=>[key,{...row}])),
      distinctNamedOperations:namedSeen.size,totalNamedOperations:routeNames.size};
  }
  // Only acknowledged source observations advance this process-local floor.
  // It is deliberately not a substitute for cold proof or an external journal.
  let revisionFloor=0n;
  const checkFloor=row=>{if(BigInt(row.revision)<revisionFloor)throw Error('Observed revision rollback');};
  const observeRevision=revision=>{const n=BigInt(revision);if(n>revisionFloor)revisionFloor=n;};
  const failureOrigins=new WeakMap();
  const codeOf=e=>/^[0-9A-Z]{5}$/.test(e?.code||'')?e.code:
    ['ECONNREFUSED','ETIMEDOUT','ECONNRESET','ENOTFOUND','WITNESS_INVALID','WITNESS_MISSING','PROVIDER_QUOTA_EXHAUSTED'].includes(e?.code)?e.code:
    e?.status===429?'RATE_LIMIT':['Conflicting database fence','Startup fence mismatch','Startup standby mismatch','Startup revision rollback','Observed revision rollback','Startup witness changed','Witness rollback','Verification failed'].includes(e?.message)?'AUTHORITY_MISMATCH':'blocked';
  function resourceKind(e){
    if(!['53000','53100','53200','53300','53400'].includes(e?.code))return undefined;
    const text=typeof e?.message==='string'?e.message.toLowerCase().slice(0,2048):'';
    if(!/quota|limit|exhausted|exceeded/.test(text))return undefined;
    if(/compute(?:[ -]time|[ -]hours?)?|cu[ -]hours?/.test(text))return 'compute_limit';
    if(/transfer|egress|bandwidth/.test(text))return 'transfer_limit';
    if(/storage|disk/.test(text))return 'storage_limit';
    if(/connection/.test(text))return 'connection_limit';
    return 'resource_limit';
  }
  async function atProvider(provider,stage,fn){
    try{
      if(failure?.provider===provider&&['53000','53100','53200','53300','53400','RATE_LIMIT','PROVIDER_QUOTA_EXHAUSTED'].includes(failure.code)&&
        stores[provider.toLowerCase()]?.providerExhausted?.()===true)
        throw Object.assign(Error('Verified provider quota exhausted'),{code:'PROVIDER_QUOTA_EXHAUSTED'});
      return await fn();
    }
    catch(e){
      if(e&&typeof e==='object'&&!failureOrigins.has(e))failureOrigins.set(e,{provider:originOf(e)||provider,stage,code:codeOf(e),...(resourceKind(e)?{resource:resourceKind(e)}:{})});
      throw e;
    }
  }
  function rememberFailure(e,stage){
    failure=(e&&typeof e==='object'&&failureOrigins.get(e))||{provider:'unknown',stage,code:codeOf(e)};
    log('Cloud authority blocked:',failure.provider,failure.stage,failure.code,...(failure.resource?[failure.resource]:[]));
  }
  async function witnessed(method,...args){
    try{
      const live=await atProvider('D1','witness_'+method,()=>authority[method](...args));
      if(state&&(live.epoch<state.epoch||live.epoch===state.epoch&&(
        live.source!==state.source||state.ready&&(!live.ready||live.digest!==state.digest||live.cursor!==state.cursor))))
        throw Error('Witness rollback');
      witnessStatus='verified';
      return live;
    }catch(e){
      // The optional read-only capability may be unavailable solely
      // because a successful D1 SELECT omitted primary metadata. This
      // says nothing new about existing ordinary legacy authority.
      if(method!=='loadReadOnly'||e?.code!=='WITNESS_PRIMARY_UNCONFIRMED')witnessStatus='uncertain';
      throw e;
    }
  }
  const witness={init:()=>witnessed('init'),load:()=>witnessed('load'),
    loadReadOnly:()=>typeof authority.loadReadOnly==='function'?witnessed('loadReadOnly'):
      Promise.reject(Object.assign(Error('Primary witness read unconfirmed'),{code:'WITNESS_PRIMARY_UNCONFIRMED'})),
    cas:(a,b)=>witnessed('cas',a,b)};
  const health={Neon:'pending',Supabase:'pending'},healthAt={Neon:null,Supabase:null};
  function recordHealth(name,status){
    health[name]=status;healthAt[name]=now();
  }
  const initialized=new Set();
  let standbyAudit;
  function serial(fn){
    const p=tail.then(fn);
    tail=p.catch(()=>{});
    return p;
  }
  async function prepare(name){
    if(!initialized.has(name)){await atProvider(name,'guard_open',()=>db[name].init());initialized.add(name);}
  }
  function providerPressure(name,after){return stores[name.toLowerCase()]?.providerPressure?.(after)||'unknown';}
  function pressure(name){
    const internal=stores[name.toLowerCase()]?.info().pressure;
    const provider=providerPressure(name);
    if(internal==='critical'||provider==='critical')return 'critical';
    return internal==='watch'||provider==='watch'?'watch':'normal';
  }
  function quotaHold(){
    if(state?.source!=='Supabase')return undefined;
    const transfer=state.history?.find(e=>e.kind==='failover'||e.kind==='failback');
    return state.neonQuotaHoldAt??(transfer?.reason==='provider_quota'?transfer.at:undefined);
  }
  function canRouteTo(name){
    if(pressure(name)!=='normal')return false;
    const hold=name==='Neon'?quotaHold():undefined;
    return hold===undefined||providerPressure(name,hold)==='normal';
  }
  // The old default eagerly returned to Neon after five minutes, even
  // when the current verified owner was healthy. Elective failback now
  // requires complete fresh telemetry and materially more headroom.
  function preferRecovered(target,current){
    if(!canRouteTo(target))return false;
    // Elective legacy failback must preserve the same target quota and
    // witness reserves as explicit/staged elective transfers. These read
    // cached evidence only and are rechecked inside the existing guarded
    // CAS path. Emergency failover does not use this predicate.
    if(requireCapacityRanking&&(providerPressure(target)!=='normal'||
      stores[target.toLowerCase()]?.manualPromotionReady?.()!==true||
      stores.d1?.witnessReserveReady?.()!==true))return false;
    const targetCapacity=stores[target.toLowerCase()]?.providerCapacity;
    const currentCapacity=stores[current.toLowerCase()]?.providerCapacity;
    // Legacy isolated router fixtures do not install the production usage
    // manager. In production both functions are wired by cloud-usage.
    if(!targetCapacity&&!currentCapacity)return !requireCapacityRanking;
    if(typeof targetCapacity!=='function'||typeof currentCapacity!=='function')return false;
    const a=targetCapacity(),b=currentCapacity();
    return a?.complete===true&&b?.complete===true&&a.electionReady!==false&&b.electionReady!==false&&Number.isFinite(a.remainingFraction)&&
      Number.isFinite(b.remainingFraction)&&a.remainingFraction>=.25&&a.remainingFraction<=1&&
      b.remainingFraction>=0&&b.remainingFraction<=1&&a.remainingFraction-b.remainingFraction>=.20;
  }
  function lastOwnershipTransfer(){return state?.history?.find(e=>['failover','failback'].includes(e.kind))?.at||0;}
  // Paired probes are workload-context observations. Ordinary writes and
  // seals keep the same lineage; a physical ownership transition (even an
  // away-and-back sequence) invalidates old comparison/dwell evidence.
  function selectionContext(s=state){
    return s?JSON.stringify([s.source,(s.history||[]).filter(e=>['failover','failback'].includes(e.kind))]):null;
  }
  function manualPromotionStatus(){
    const source=state?.source,target=NEXT[source],epoch=state?String(state.epoch):null,cursor=state?.cursor||null;
    const result={eligible:false,source,target,epoch,cursor,reason:'checkpoint_unverified'};
    if(!state?.ready||reason||syncing||witnessStatus!=='verified'||databaseStatus!=='verified'||!target)return result;
    if(health[target]!=='connected')return {...result,reason:'target_unhealthy'};
    if(providerPressure(target)!=='normal')return {...result,reason:providerPressure(target)==='unknown'?'quota_unverified':'quota_reserved'};
    if(!canRouteTo(target))return {...result,reason:'quota_reserved'};
    if(stores[target.toLowerCase()]?.manualPromotionReady?.()!==true||stores.d1?.witnessReserveReady?.()!==true)return {...result,reason:'quota_unverified'};
    const last=lastOwnershipTransfer();
    if(!healthySince||now()-healthySince<300000||last&&now()-last<300000)return {...result,reason:'cooldown'};
    return {...result,eligible:true,reason:'verified'};
  }
  // Do not run a second scheduler or wake databases just for migration.
  // Only spend the bounded read-only pair proof immediately following an
  // ordinary healthy checkpoint, with real authenticated activity.
  // Explain the same existing gate without probing either database. All inputs
  // here are already observed in memory; reporting is advisory, never a grant.
  function migrationPreparationGate(){
    try{
      if(!coldVerified||databaseStatus!=='verified'||witnessStatus!=='verified'||reason)return {state:'authority_unverified'};
      if(state?.ready!==true)return {state:'checkpoint_unsealed'};
      if(isActive?.()!==true)return {state:'waiting_for_activity'};
      for(const provider of ['Neon','Supabase'])if(health[provider]!=='connected')return {state:'provider_unavailable',provider};
      for(const provider of ['Neon','Supabase']){
        const store=stores[provider.toLowerCase()];
        if(pressure(provider)!=='normal')return {state:'provider_quota_pressure',provider};
        if(providerPressure(provider)!=='normal')return {state:'provider_quota_unconfirmed',provider};
        if(store?.manualPromotionReady?.()!==true||store?.deferOptional===true)return {state:'provider_reserve_unconfirmed',provider};
      }
      if(stores.d1?.witnessRowsReserveReady?.()!==true)return {state:'witness_reserve_unconfirmed',provider:'Cloudflare D1'};
      return {state:'ready'};
    }catch{return {state:'evidence_unavailable'};}
  }
  const migration=migrationPreflight?require('./cloud-migration-preparation').createMigrationPreparation({
    db,loadLegacy:()=>witness.load(),
    observedLegacyDigest:legacy=>authority.observedSealedDigest?.(legacy)??null,
    now,budget:()=>migrationPreparationGate().state==='ready'
  }):null;
  // Explicit owner metadata inventory only. No schedule, no standby/Neon
  // query, no witness CAS, no production authority status changes.
  const coordinationInventoryProbe=require('./cloud-coordination-inventory').createCoordinationInventory({
    db,d1:coordinationD1,now,meterD1:fn=>stores.d1.meter(fn),
    admit:(provider,owner)=>{
      if(background.stopped()||!coldVerified||databaseStatus!=='verified'||witnessStatus!=='verified'||reason||syncing||state?.ready!==true||state.source!==owner||isActive?.()!==true)return false;
      if(provider==='Supabase')return owner==='Supabase'&&initialized.has('Supabase')&&health.Supabase==='connected'&&pressure('Supabase')==='normal'&&providerPressure('Supabase')==='normal'&&stores.supabase?.manualPromotionReady?.()===true&&stores.supabase?.deferOptional!==true;
      return provider==='Cloudflare D1'&&stores.d1?.info?.().pressure==='normal'&&stores.d1?.providerPressure?.()==='normal'&&stores.d1?.witnessRowsReserveReady?.()===true&&stores.d1?.deferOptional!==true;
    }
  });
  function coordinationInventory(verifyOwner){
    // Pure optional catalog query; never hold the ordinary writer serial
    // queue while a remote metadata response is pending. Admission is
    // rechecked by the probe before and after each provider call.
    return coordinationInventoryProbe.inspect(state?.source,verifyOwner);
  }
  let lastPreparationReported=null;
  async function prepareMigration(){
    if(!migration)return true;
    const r=await migration.prepare(state);
    if(r.checkedAt&&r.checkedAt!==lastPreparationReported){
      lastPreparationReported=r.checkedAt;log('Cloud migration preparation:',r.status,r.tables||0);
    }
    // A real witness read failure is authority uncertainty, distinct from
    // an ordinary optional catalog/scan failure. Do not then elect.
    if(witnessStatus!=='verified'){databaseStatus='uncertain';reason='verification_failed';return false;}
    return true;
  }
  // Cached advisory evidence only: never probe a provider, renew a lease,
  // advance a checkpoint or select a new writer merely to explain routing.
  // Observations are from the existing guarded PostgreSQL pair; shadow
  // verification alone cannot make a portable database a certified primary.
  function selectionStatus(ready){
    const at=now(),observations={},capacity={};
    for(const name of PROVIDERS){
      const store=stores[name.toLowerCase()];
      const certified=Object.hasOwn(NEXT,name);
      let c={},p='unknown';
      try{c=store?.providerCapacity?.()||{};p=providerPressure(name,name==='Neon'?quotaHold():undefined);}catch{/* unavailable evidence */}
      capacity[name]=c;
      observations[name]={certified,connected:certified&&health[name]==='connected',
        synchronized:certified&&ready,checkpointAt:certified&&ready?state.verifiedAt:null,
        observedAt:certified&&health[name]==='connected'&&healthAt[name]<=at?Math.min(lastHealth,healthAt[name]):null,
        healthySince:certified?healthySince:null,
        quota:{complete:c.complete===true&&(intelligentSelection?c.electionReady===true:c.electionReady!==false)&&c.limitBasis==='provider',observedAt:c.observedAt,remainingFraction:c.remainingFraction,pressure:p},
        forecast:{remainingFraction:c.forecastRemainingFraction,observedAt:c.forecastObservedAt}};
      // The optional source is a trusted, passive internal observation
      // adapter, never the phone or a caller-supplied promotion payload.
      // Do not reuse aggregate request latency as comparable workload data.
      try{
        const observed=selectionObservations.read(name,at,selectionContext());
        observations[name].latency=observed.latency;observations[name].stability=observed.stability;
        observations[name].probeCount=observed.sampleCount;
        const extra=selectionEvidence?.(name);
        if(extra){if(extra.latency)observations[name].latency=extra.latency;if(extra.stability)observations[name].stability=extra.stability;observations[name].transferCost=extra.transferCost;}
      }catch{/* optional evidence unavailable */}
    }
    // Logical payload metrics from a completed, independently sealed copy.
    // They are advisory, never a wire/billing upper bound or an election grant.
    const copy=lastVerifiedCopy;
    const freshCopy=copy&&copy.source===state?.source&&copy.target===NEXT[state?.source]&&copy.epoch===state?.epoch&&copy.cursor===state?.cursor&&copy.observedAt===state?.verifiedAt&&
      ready&&at>=copy.observedAt&&at-copy.observedAt<2*3600000?structuredClone(copy):null;
    const syncCost=freshCopy&&!selectionEvidence&&intelligentSelection?checkpointCost(freshCopy,capacity):null;
    if(syncCost)observations[freshCopy.target].transferCost=syncCost;
    const assessment=evaluateSelection({now:at,current:state?.source,authorityVerified:coldVerified&&
      witnessStatus==='verified'&&databaseStatus==='verified',checkpointVerified:ready,
      lastTransferAt:lastOwnershipTransfer()||healthySince||null,providers:observations,requireAllFactors:intelligentSelection});
    for(const row of assessment.providers){
      const c=capacity[row.name]||{};
      row.connected=observations[row.name].connected;
      row.synchronized=observations[row.name].synchronized;
      const observed=observations[row.name];
      if(Number.isSafeInteger(observed.probeCount)&&observed.probeCount>=3){
        row.probeEvidence={samples:observed.probeCount,latencyMs:observed.latency?.ms??null,successFraction:observed.stability?.successFraction??null,observedAt:observed.stability?.observedAt??null};
      }
      row.quotaMissing=Array.isArray(c.missing)?c.missing.filter(key=>['compute','transfer','storage','egress','cached_egress','rows_read','rows_written','account_storage'].includes(key)):[];
      row.quotaLimitBasis=['provider','published_reference'].includes(c.limitBasis)?c.limitBasis:'unknown';
      row.quotaQuality=['hourly_provisional','verified','incomplete'].includes(c.quality)?c.quality:'unknown';
      row.reportedRemainingFraction=c.complete===true&&Number.isFinite(c.remainingFraction)&&
        c.remainingFraction>=0&&c.remainingFraction<=1?c.remainingFraction:null;
    }
    // This is the last actual elective gate observation, not another
    // evaluation of live reserves or a future execution promise. Never
    // attach a result observed for another generation or process lifetime.
    const observed=lastElectiveCheck;
    const lastCheck=observed&&observed.epoch===state?.epoch&&observed.cursor===state?.cursor&&
      observed.source===state?.source&&at>=observed.at&&at-observed.at<2*3600000
      ?{at:observed.at,target:observed.target,stage:observed.stage,reason:observed.reason}:null;
    return {...assessment,activePolicy:intelligentSelection?'intelligent':'legacy',syncPayload:freshCopy,syncCost,syncTransferEvidence:checkpointTransferEvidence(freshCopy,capacity,at),
      lastElectiveCheck:lastCheck,emergencyPolicy:'guarded_postgres_pair'};
  }
  // Elective selection is only an additional gate on the existing
  // independently verified PostgreSQL transition. No new owner authority.
  // Missing any required comparison factor blocks discretionary transfer.
  // Missing transaction counters or exact quota entitlements block scoring.
  function electiveTarget(observe=false){
    // Record only the outcome of existing checks. In particular do not
    // invoke reserve callbacks from status(), or invoke one twice here.
    function record(outcome){
      if(state)lastElectiveCheck={epoch:state.epoch,cursor:state.cursor,source:state.source,
        target:NEXT[state.source],at:now(),stage:observe?'scheduled_evaluation':'fenced_recheck',reason:outcome};
    }
    function blocked(outcome){
      record(outcome);
      electiveCandidate=null;electiveContext=null;electiveSince=0;
      return null;
    }
    if(!intelligentSelection||!coldVerified||!state?.ready||reason||
      witnessStatus!=='verified'||databaseStatus!=='verified')return blocked('authority_unverified');
    const current=state.source,target=NEXT[current],decision=selectionStatus(true);
    if(decision.reason!=='material_advantage'||decision.recommended!==target)return blocked('comparison_blocked');
    if(!canRouteTo(target)||providerPressure(target)!=='normal')return blocked('target_capacity_unverified');
    if(stores[target.toLowerCase()]?.manualPromotionReady?.()!==true)return blocked('target_reserve_unverified');
    if(stores.d1?.witnessReserveReady?.()!==true)return blocked('witness_reserve_unverified');
    // Independent cooldown on the same candidate's sustained advantage.
    // Reset after restart, poor evidence or any ownership transition.
    const context=selectionContext();
    if(observe&&(electiveCandidate!==target||electiveContext!==context)){electiveCandidate=target;electiveContext=context;electiveSince=now();}
    const ready=electiveCandidate===target&&electiveContext===context&&electiveSince>0&&now()-electiveSince>=15*60000;
    record(ready?'advantage_window_met':'advantage_dwell');
    return ready?target:null;
  }
  function status(){
    const target=NEXT[state?.source],ready=!!state?.ready&&!reason&&!syncing&&witnessStatus==='verified'&&databaseStatus==='verified';
    // This callback observes cached, verified quota evidence only. Unknown is not a quota clearance.
    let targetQuotaExhausted=null;
    try{if(target&&stores[target.toLowerCase()]?.providerExhausted?.()===true)targetQuotaExhausted=true;}catch{/* no verified quota evidence */}
    return {witness:witnessStatus,database:databaseStatus,phase,failure,migrationPreparation:migration?{...migration.status(state),gate:migrationPreparationGate()}:undefined,manualPromotion:manualPromotionStatus(),selection:selectionStatus(ready),quotaHold:quotaHold()!==undefined,primary:state?.source,health:{...health},healthAt:{...healthAt},history:state?.history||[],
      replication:{source:state?.source,target,ready,reason,targetQuotaExhausted,
        state:syncing?'syncing':reason||witnessStatus==='uncertain'||databaseStatus==='uncertain'?'blocked':ready?'ready':'dirty',
        epoch:state?.epoch,cursor:state?.cursor,verifiedAt:state?.verifiedAt,tables:state?.tables,
        lagMs:ready?0:pendingSince?Math.max(0,now()-pendingSince):null}};
  }
  async function init(){
    coldVerified=false;databaseStatus='pending';phase='verifying_authority';
    lastVerifiedCopy=null;lastElectiveCheck=null;lastHealth=0;
    for(const name of Object.keys(health)){health[name]='pending';healthAt[name]=null;}
    selectionObservations.clear();electiveCandidate=null;electiveContext=null;electiveSince=0;healthySince=0;
    try{
      state=await witness.init();
      const prior=state,peer=NEXT[prior.source];
      log('Cloud startup witness verified:',prior.source,'epoch',prior.epoch,prior.ready?'sealed':'dirty','tables',prior.tables);
      // On a cold start there is no trusted in-memory high-water mark. Both
      // durable guards must be observable: either unreachable peer may hold
      // a generation newer than a restored witness. Do not bootstrap or
      // promote from a single guard. Running relays retain safe failover.
      await prepare(prior.source);
      await prepare(peer);
      const other=await atProvider(peer,'standby_guard',()=>db[peer].transaction(guard));
      if(other.epoch>prior.epoch||!['standby','frozen'].includes(other.phase)||other.phase==='frozen'&&other.epoch===prior.epoch)throw Error('Conflicting database fence');
      const sourceRevision=await atProvider(prior.source,'source_guard',()=>db[prior.source].transaction(async q=>{
        const row=await guard(q);checkFloor(row);
        if(prior.ready){
          if(!matches(row,prior)||row.phase!=='frozen')throw Error('Startup fence mismatch');
          if(!matches(other,prior)||other.phase!=='standby')throw Error('Startup standby mismatch');
          await verify(q,prior);
        }else if(row.phase==='active'&&row.epoch===prior.epoch){
          if(BigInt(row.revision)<BigInt(prior.cursor))throw Error('Startup revision rollback');
        }else if(!matches(row,{...prior,epoch:prior.epoch-1})&&
          !(row.phase==='frozen'&&row.epoch===prior.epoch&&BigInt(row.revision)>=BigInt(prior.cursor))){
          throw Error('Startup fence mismatch');
        }
        const current=await witness.load();
        if(JSON.stringify(current)!==JSON.stringify(prior))throw Error('Startup witness changed');
        return row.revision;
      }));
      observeRevision(sourceRevision);
      recordHealth(prior.source,'connected');recordHealth(peer,'connected');
      coldVerified=true;databaseStatus='verified';phase='ready';failure=null;
    }catch(e){databaseStatus='uncertain';phase='degraded';rememberFailure(e,'startup');throw e;}
    if(!state.ready)pendingSince=now();
  }
  function matches(r,s){
    return r.epoch===s.epoch&&r.digest===s.digest&&r.revision===s.cursor&&['standby','frozen'].includes(r.phase);
  }
  async function activate(q,r,s,verified=false){
    if(r.phase==='active'&&r.epoch===s.epoch)return;
    // A lost CAS acknowledgement may leave the elected writer frozen. Only
    // the exact previous sealed generation can finish that election.
    if(s.ready||!matches(r,{...s,epoch:s.epoch-1}))throw Error('Fenced');
    if(!verified)await verify(q,s);
    await q("UPDATE ytmr_writer_guard SET epoch=$1,phase='active' WHERE id=1",[s.epoch]);
  }
  async function checkSealed(name,prior,phase){
    return db[name].transaction(async q=>{
      const row=await guard(q);
      if(!matches(row,prior)||row.phase!==phase)throw Error('Stale generation');
      checkFloor(row);
      await verify(q,prior);
    });
  }
  async function audit(){
    const prior=state,name=prior.source,other=NEXT[name];
    await checkSealed(name,prior,'frozen');
    try{await checkSealed(other,prior,'standby');}
    catch(e){
      // Only a proven data mismatch can trigger repair. Never interpret a
      // timeout as permission to overwrite data or to elect another owner.
      if(e.message!=='Verification failed')throw e;
      await db[name].transaction(async q=>{
        const row=await guard(q);
        if(!matches(row,prior)||row.phase!=='frozen')throw Error('Source fenced');
        await verify(q,prior);
        const next=transition(prior,name,'verification_failed',now());
        next.history=[{at:now(),kind:'repair',from:name,to:other,reason:'verification_failed'},...next.history].slice(0,24);
        state=await witness.cas(prior,next);
        await activate(q,row,state,true);
      });
      pendingSince=now();
      await synchronize();
    }
  }
  async function verifyStandby(q,prior){
    try{await verify(q,prior);}
    catch(e){if(e.message==='Verification failed')reason='verification_failed';throw e;}
  }
  async function switchTo(name,why){
    const prior=state;
    if(!prior.ready||NEXT[prior.source]!==name)throw Error('Not synchronized');
    if(stores[name.toLowerCase()]?.providerExhausted?.()===true)throw Error('Target quota exhausted');
    phase='failover';
    try{
    await prepare(name);
    await atProvider(name,'failover_target',()=>db[name].transaction(async q=>{
      const row=await guard(q);
      if(!matches(row,prior)||row.phase!=='standby')throw Error('Standby mismatch');
      checkFloor(row);
      try{await verify(q,prior);}catch(e){reason='verification_failed';throw e;}
      // A telemetry refresh can land during verification. Recheck before the CAS.
      if(why!=='source_unavailable'&&!canRouteTo(name))return;
      if(why==='recovered'&&!preferRecovered(name,prior.source))return;
      if(why==='intelligent_selection'&&electiveTarget()!==name)return;
      if(why==='source_unavailable'&&stores[name.toLowerCase()]?.providerExhausted?.()===true)throw Error('Target quota exhausted');
      if(why==='owner_requested'&&(providerPressure(name)!=='normal'||stores[name.toLowerCase()]?.manualPromotionReady?.()!==true||stores.d1?.witnessReserveReady?.()!==true))return;
      if(why==='provider_quota'&&providerPressure(prior.source)!=='critical')return;
      if(why==='quota_pressure'&&pressure(prior.source)!=='critical')return;
      const next=transition(prior,name,why,now());
      if(why==='provider_quota'&&prior.source==='Neon')next.neonQuotaHoldAt=next.history[0].at;
      if(name==='Neon')delete next.neonQuotaHoldAt;
      state=await witness.cas(prior,next);
      await activate(q,row,state,true);
    }));
    if(state===prior)return;
    pendingSince=now();healthySince=0;electiveCandidate=null;electiveContext=null;electiveSince=0;reason='';databaseStatus='verified';
    log('Cloud ownership changed:',name,state.epoch,why);
    }finally{phase='ready';}
  }
  // Restricted owner management action. The phone explicitly confirms the
  // exact observed source/target/epoch/cursor; stale UI cannot elect a writer.
  // Never performed automatically by a report or health check.
  async function requestPromotion(input){
    return serial(async()=>{
      if(!input||input.confirmation!==true)return {status:'blocked',reason:'owner_confirmation_required'};
      if(!['Neon','Supabase'].includes(input.target)||!['Neon','Supabase'].includes(input.source)||input.target===input.source||
        typeof input.epoch!=='string'||typeof input.cursor!=='string')return {status:'blocked',reason:'invalid_target'};
      const expected=manualPromotionStatus();
      if(input.target!==expected.target||input.source!==expected.source||input.epoch!==expected.epoch||input.cursor!==expected.cursor)
        return {status:'blocked',reason:'stale_checkpoint'};
      if(!expected.eligible)return {status:'blocked',reason:expected.reason};
      try{
        const prior=state,live=await witness.load();
        if(!live.ready||live.source!==prior.source||live.epoch!==prior.epoch||live.cursor!==prior.cursor||live.digest!==prior.digest||
          live.verifiedAt!==prior.verifiedAt||live.tables!==prior.tables){
          state=live;healthySince=0;databaseStatus='uncertain';reason='ownership_changed';
          if(!state.ready)pendingSince=now();
          return {status:'blocked',reason:'stale_checkpoint'};
        }
        // Same guarded CAS and verification as automatic failover. A failed
        // target verification or quota refresh cannot consume the seal.
        await switchTo(input.target,'owner_requested');
        if(state===prior)return {status:'blocked',reason:'quota_reserved'};
        if(state.source!==input.target)return {status:'unconfirmed',reason:'ownership_unconfirmed'};
        return {status:'promoted',reason:'checkpoint_pending',target:state.source};
      }catch{
        reason='verification_failed';databaseStatus='uncertain';
        return {status:'unconfirmed',reason:'ownership_unconfirmed'};
      }
    });
  }
  async function execute(sql,params,batch=null){
    if(!coldVerified)throw Error('Cold authority proof required');
    const statements=batch||[{sql,params}];
    const read=statements.every(item=>readOnly(item.sql));
    let sent=false;
    for(let attempt=0;attempt<2;attempt++){
      const current=state;
      // Only identical sealed generations may serve reads outside the owner.
      const balance=statements.length===1&&!reason&&read&&/\bFROM\s+ytmr_[a-z0-9_]+_v[0-9]+\b/i.test(sql)&&!/(pg_|to_regclass|current_schema)/i.test(sql)&&current.ready&&!attempt&&health[NEXT[current.source]]==='connected'&&
        canRouteTo(NEXT[current.source])&&(!requireCapacityRanking||NEXT[current.source]!=='Neon'||providerPressure('Neon')==='normal')&&(pressure(current.source)!=='normal'||(current.source==='Neon'&&now()-lastWork>=240000)||++reads%3===0);
      const name=balance?NEXT[current.source]:current.source;
      // Sparse, sealed reads can stay on the standby without extending the
      // Neon activity window. A failed standby check retries the owner.
      if(name==='Neon')lastWork=now();
      try{
        await prepare(name);
        let committedRevision;
        const rows=await db[name].transaction(async(q,c)=>{
          const row=await guard(q);
          checkFloor(row);
          if(current.ready){
            if(!matches(row,current)||row.phase!==(balance?'standby':'frozen'))throw Error('Fenced');
            if(read){
              if(balance&&now()-current.verifiedAt>=1800000&&
                (standbyAudit?.epoch!==current.epoch||now()-standbyAudit.at>=1800000)){
                await verifyStandby(q,current);
                standbyAudit={epoch:current.epoch,at:now()};
              }
              const live=await witness.load();
              if(!live.ready||live.epoch!==current.epoch||live.source!==current.source||live.digest!==current.digest||live.cursor!==current.cursor)throw Error('Stale generation');
            }else{
              await verify(q,current);
              state=await witness.cas(current,transition(current,name,'write_pending',now()));
              pendingSince=now();
              await activate(q,row,state,true);
            }
          }else{
            // Even a dirty writer needs current authorization. Keep the row
            // locked so no contender can seal or replace it during the check.
            const live=await witness.load();
            if(live.ready||live.source!==current.source||live.epoch!==current.epoch||
               live.digest!==current.digest||live.cursor!==current.cursor)throw Error('Stale generation');
            await activate(q,row,current);
          }
          if(!read)await q("SELECT set_config('ytmr.writer_epoch',$1,true)",[String(state.epoch)]);
          sent=true;
          const results=[];
          for(const item of statements){
            const result=await c.query({text:item.sql,values:item.params,types:rawTypes});
            results.push(result.rows);
          }
          const observed=read?row:await guard(q);
          checkFloor(observed);committedRevision=observed.revision;
          return batch?results:results[0];
        });
        recordHealth(name,'connected');
        observeRevision(committedRevision);
        databaseStatus='verified';
        return rows;
      }catch(e){
        databaseStatus='uncertain';
        if(sent||attempt)throw sent&&!read?markUnconfirmedMutation(e):e; // never replay a possibly committed statement
        state=await witness.load();
        if(balance||state.epoch!==current.epoch||state.ready!==current.ready)continue;
        if(!state.ready){reason='write_pending';throw e;}
        // Only promote after an independent failed primary check. A local
        // verification or witness error cannot initiate a switch.
        if(await probe(name)){reason='verification_failed';throw e;}
        try{await switchTo(NEXT[name],'source_unavailable');}
        catch(error){recordHealth(NEXT[name],'unavailable');reason='source_unavailable';throw error;}
      }
    }
  }
  // One real owner operation, not a general mutation callback. A branded
  // fixed native receipt attempt is prepared under the same existing PG
  // guard BEFORE changing the witness/owner state; absence, collision,
  // capacity, or invalid preference cannot dispatch a mutation.
  function nativeAlertReceiptAvailable(){
    return !background.stopped()&&coldVerified&&!!state&&witnessStatus==='verified'&&databaseStatus==='verified'&&
      (!reason||reason==='replica_unavailable')&&health[state.source]==='connected'&&pressure(state.source)!=='critical';
  }
  async function writeNativeAlertReceipt(attempt){
    if(!require('./cloud-native-alert-receipt').isNativeAlertReceiptAttempt(attempt))throw Error('Native receipt unavailable');
    return writeNativeReceipt(attempt,require('./cloud-native-alert-receipt').isExplicitNotificationRecovery(attempt));
  }
  async function writeNativeShareRevokeReceipt(attempt){
    if(!require('./cloud-native-share-revoke-receipt').isNativeShareRevokeReceiptAttempt(attempt))throw Error('Native receipt unavailable');
    // Explicit owner security recovery may use the bounded legacy primary
    // confirmation (including a no-op D1 witness UPDATE if metadata is
    // absent). Alert/warning and overview observations stay strict; only
    // the separately branded explicit notification verification may also
    // use this bounded primary confirmation.
    return writeNativeReceipt(attempt,true);
  }
  async function writeNativeDeviceRenameReceipt(attempt){
    if(!require('./cloud-native-device-rename-receipt').isNativeDeviceRenameReceiptAttempt(attempt))throw Error('Native receipt unavailable');
    return writeNativeReceipt(attempt);
  }
  async function writeNativeDeviceRevokeReceipt(attempt){
    if(!require('./cloud-native-device-revoke-receipt').isNativeDeviceRevokeReceiptAttempt(attempt))throw Error('Native receipt unavailable');
    return writeNativeReceipt(attempt);
  }
  async function writeNativeBackupDeleteReceipt(attempt){
    if(!require('./cloud-native-backup-delete-receipt').isNativeBackupDeleteReceiptAttempt(attempt))throw Error('Native receipt unavailable');
    return writeNativeReceipt(attempt);
  }
  async function writeNativeLayoutReceipt(attempt){
    if(!require('./cloud-native-layout-receipt').isNativeLayoutReceiptAttempt(attempt))throw Error('Native layout receipt unavailable');
    return writeNativeReceipt(attempt);
  }
  async function writeNativeReceipt(attempt,explicitOwnerRecovery=false){
    return serial(async()=>{
      const prior=state;
      if(background.stopped()||!coldVerified||!prior||(reason&&reason!=='replica_unavailable')||health[prior.source]!=='connected'||pressure(prior.source)==='critical')throw Error('Native receipt unavailable');
      // An uncertain previous ACK may be resolved by exact current-guard
      // receipt readback; an unverified state never admits a NEW operation.
      const admitNew=nativeAlertReceiptAvailable();
      const name=prior.source;
      // Optional closed staged grant binds the exact native resource and
      // owner epoch before even reading it. Ordinary receipt attempts have
      // no such field and retain the original current-owner path.
      if(attempt.verifyNativeResource&&attempt.verifyNativeResource(name,endpointResourceDigest(db[name]),String(prior.epoch),prior.ready)!==true)
        throw Error('Native receipt resource unconfirmed');
      let sent=false,transitionAttempted=false;
      async function checkedOwner(q,current){
        const row=await guard(q);checkFloor(row);
        // Never reopen a dirty/frozen generation in this optional path.
        // The ordinary router owns any lost-CAS repair.
        if(current.ready?row.phase!=='frozen'||!matches(row,current):
           row.phase!=='active'||row.epoch!==current.epoch||BigInt(row.revision)<BigInt(current.cursor))
          throw Error('Native receipt authority unconfirmed');
        const live=await (attempt.readOnly===true&&!explicitOwnerRecovery?witness.loadReadOnly():witness.load());
        if(JSON.stringify(live)!==JSON.stringify(current))throw Error('Native receipt authority changed');
        return row;
      }
      try{
        if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
        const outcome=await db[name].transaction(async q=>{
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          const row=await checkedOwner(q,prior),observed=await observeRoute('rawQuery',null,()=>attempt.read(q));
          if(attempt.readOnly===true){
            if(!admitNew||await attempt.verifyOwner()!==true||JSON.stringify(await (explicitOwnerRecovery?witness.load():witness.loadReadOnly()))!==JSON.stringify(prior))throw Error('Native preference base unavailable');
            const confirmed=attempt.confirmed(observed,row.revision);
            if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
            return {confirmed,revision:row.revision};
          }
          if(observed.name!==null){
            const confirmed=attempt.confirmed(observed,row.revision);
            if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
            return {confirmed,revision:row.revision};
          }
          // Preflight detects a full journal, bad row or malformed request
          // before any witness transition or native writer epoch mutation.
          if(!admitNew)throw Error('Native receipt authority unavailable');
          if(attempt.preflightConfirmed){
            const confirmed=attempt.preflightConfirmed(observed,row.revision);
            if(confirmed){
              if(await attempt.verifyOwner()!==true||JSON.stringify(await (explicitOwnerRecovery?witness.load():witness.loadReadOnly()))!==JSON.stringify(prior)||await attempt.verifyOwner()!==true)throw Error('Native receipt authority changed');
              return {confirmed,revision:row.revision};
            }
          }
          const futureEpoch=String(prior.epoch+(prior.ready?1:0));
          const plan=attempt.plan(observed,{provider:name,epoch:futureEpoch,revision:row.revision});
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          if(prior.ready){
            await verify(q,prior);
            if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
            transitionAttempted=true;
            state=await witness.cas(prior,transition(prior,name,'write_pending',now()));
            pendingSince=now();
            if(String(state.epoch)!==futureEpoch)throw Error('Native receipt epoch unconfirmed');
            await activate(q,row,state,true);
          }else if(JSON.stringify(await witness.load())!==JSON.stringify(prior)){
            throw Error('Native receipt authority changed');
          }
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          await q("SELECT set_config('ytmr.writer_epoch',$1,true)",[futureEpoch]);
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          attempt.onMutation();sent=true;
          // Explicitly MUTATING CTE via the retained guard. Any result or
          // revision mismatch throws inside this transaction, so the receipt
          // and preference cannot commit separately.
          await observeRoute('rawBatch',null,()=>attempt.commit(q,plan));
          const after=await guard(q);checkFloor(after);
          if(after.phase!=='active'||String(after.epoch)!==futureEpoch||after.revision!==plan.body.effectRevision)
            throw Error('Native receipt effect unconfirmed');
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          return {plan,revision:after.revision};
        });
        observeRevision(outcome.revision);
        if(outcome.confirmed){
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          recordHealth(name,'connected');databaseStatus='verified';return outcome.confirmed;
        }
        // Read exact committed receipt and current own row in a new guarded
        // transaction; no alternate provider, retry, or inferred ACK.
        if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
        const current=state;
        if(current?.source!==name||current.ready||String(current.epoch)!==outcome.plan.body.epoch)
          throw Error('Native receipt authority changed');
        const readback=await db[name].transaction(async q=>{
          const row=await checkedOwner(q,current);
          if(BigInt(row.revision)<BigInt(outcome.revision))throw Error('Native receipt revision rollback');
          if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
          const confirmed=attempt.confirmed(await observeRoute('rawQuery',null,()=>attempt.read(q)),row.revision,outcome.plan);
          return {confirmed,revision:row.revision};
        });
        observeRevision(readback.revision);recordHealth(name,'connected');databaseStatus='verified';
        if(await attempt.verifyOwner()!==true)throw Error('Owner access unavailable');
        return readback.confirmed;
      }catch(e){
        // A lost commit or uncertain transition is never reissued or
        // redirected. Existing guarded recovery/readback decides later.
        if(sent||transitionAttempted){databaseStatus='uncertain';throw markUnconfirmedMutation(e);}
        throw e;
      }
    });
  }
  const unavailableCode=e=>['53000','53100','53200','53300','53400','ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','RATE_LIMIT','PROVIDER_QUOTA_EXHAUSTED'].includes(codeOf(e));
  const preMutationCheckpointFailures=new WeakSet();
  async function probe(name,recordFailure=()=>{},observe=null){
    try{
      await prepare(name);
      const started=performance.now();
      await db[name].transaction(async q=>{await q('SELECT 1');});
      if(observe)observe[name]={ok:true,ms:performance.now()-started};
      recordHealth(name,'connected');return true;
    }catch(e){if(observe)observe[name]={ok:false,ms:null};recordFailure(e);recordHealth(name,'unavailable');return false;}
  }
  async function synchronize(){
    const old=state,source=old.source,target=NEXT[source];
    await prepare(target);
    const stats={},transactionBytes={};
    const proof=await atProvider(source,'checkpoint_source',()=>db[source].transaction(async q=>{
      let r=await guard(q),activation=false;
      if(r.epoch===old.epoch-1){activation=true;await activate(q,r,old);r=await guard(q);}
      if(r.epoch!==old.epoch||!['active','frozen'].includes(r.phase))throw Error('Source fenced');
      checkFloor(r);
      let evidence;
      try{evidence=await atProvider(target,'checkpoint_target',()=>db[target].transaction(async t=>{
        const other=await guard(t);
        if(other.epoch>old.epoch||!['standby','frozen'].includes(other.phase)||other.phase==='frozen'&&other.epoch===old.epoch)throw Error('Target is not fenced');
        return copy(q,t,old.epoch,r.revision,target==='Supabase',stats);
      },bytes=>{transactionBytes[target]=bytes;}));}catch(e){
        // A failed target connection/BEGIN hasn't reached the copy callback.
        // Never retain after target copy/commit or local source activation.
        preMutationCheckpointFailures.delete(e);
        if(!activation&&failedBeforeCallback(e)&&unavailableCode(e)&&originOf(e)===target)
          preMutationCheckpointFailures.add(e);
        throw e;
      }
      await q("UPDATE ytmr_writer_guard SET phase='frozen',digest=$1 WHERE id=1",[evidence.digest]);
      return evidence;
    },bytes=>{transactionBytes[source]=bytes;}));
    // Both PostgreSQL commits must be acknowledged before readiness is published.
    state=await witness.cas(old,{...old,...proof,ready:true,verifiedAt:now()});
    if([stats.rowPayloadBytes,stats.deleteKeyPayloadBytes,stats.manifestPayloadBytes,stats.sourceLookupKeyPayloadBytes].every(n=>Number.isSafeInteger(n)&&n>=0)){
      lastVerifiedCopy={source,target,transactionBytes,epoch:state.epoch,cursor:state.cursor,observedAt:state.verifiedAt,
        rowPayloadBytes:stats.rowPayloadBytes,deleteKeyPayloadBytes:stats.deleteKeyPayloadBytes,manifestPayloadBytes:stats.manifestPayloadBytes,sourceLookupKeyPayloadBytes:stats.sourceLookupKeyPayloadBytes,
        quality:'logical_payload_only'};
    }else lastVerifiedCopy=null;
    observeRevision(proof.cursor);
    pendingSince=0;reason='';databaseStatus='verified';
    pendingCheckpointNotice=sealToken(state);
    log('Cloud checkpoint verified:',state.epoch,state.tables,'incremental',stats.incremental,'full',stats.full);
  }
  // A previously verified running relay need not attempt a checkpoint into a
  // standby with *verified* exhausted quota. No target transaction, copy,
  // CAS, activation or promotion is attempted by this path. Confirm the
  // exact unchanged witness and currently locked owner (including every
  // acknowledged local revision); do not reopen an uncertain or cold relay.
  async function retainWarmOwner(previous,code='PROVIDER_QUOTA_EXHAUSTED'){
    if(!coldVerified||databaseStatus!=='verified'||(reason&&reason!=='replica_unavailable')||
      JSON.stringify(previous)!==JSON.stringify(state))return false;
    const unchanged=live=>JSON.stringify(live)===JSON.stringify(previous);
    const revision=await atProvider(previous.source,'warm_owner_guard',()=>db[previous.source].transaction(async q=>{
      if(!unchanged(await witness.load()))throw Error('Startup witness changed');
      const row=await guard(q);checkFloor(row);
      if(previous.ready){
        if(row.phase!=='frozen'||!matches(row,previous))throw Error('Conflicting database fence');
        await verify(q,previous);
      }else if(row.phase!=='active'||row.epoch!==previous.epoch||BigInt(row.revision)<BigInt(previous.cursor)){
        throw Error('Conflicting database fence');
      }
      if(!unchanged(await witness.load()))throw Error('Startup witness changed');
      return row.revision;
    }));
    observeRevision(revision);
    recordHealth(previous.source,'connected');recordHealth(NEXT[previous.source],'unavailable');
    healthySince=0;reason='replica_unavailable';lastHealth=now();
    failure={provider:NEXT[previous.source],stage:'checkpoint_deferred',code};
    return true;
  }
  async function tick(force=false){
    if(!coldVerified||syncing||!state||now()-lastSync<10000)return;
    if(!force){
      if(now()<nextRetry)return;
      // Ordinary persistent activity can otherwise reseal all tables every
      // 30 seconds. Bound the batching window to 60 seconds (120 only under
      // watch pressure) and do not delay urgent/source-failure recovery.
      const intervalDirty=pressure(NEXT[state.source])==='watch'?120000:60000;
      if(!state.ready&&!reason&&databaseStatus==='verified'&&pressure(state.source)!=='critical'&&
        pendingSince&&now()-pendingSince<intervalDirty)return;
      const quiet=now()-lastWork>240000;
      // A sealed, idle primary can scale to zero. Foreground requests still
      // check the witness and probe immediately on failure. Keep a shorter
      // recovery cadence while Supabase is serving writes.
      const idle=isActive&&!isActive();
      const interval=idle?21600000:state.source==='Supabase'?(canRouteTo('Neon')?300000:1800000):quiet?21600000:900000;
      const redistribute=pressure(state.source)==='critical'&&canRouteTo(NEXT[state.source]);
      if(witnessStatus==='verified'&&databaseStatus==='verified'&&state.ready&&!reason&&!redistribute&&now()-lastHealth<interval)return;
    }
    syncing=true;lastSync=now();
    try{
      await serial(async()=>{
        try{
        const previous=state;state=await witness.load();
        if(selectionContext(previous)!==selectionContext(state)){healthySince=0;electiveCandidate=null;electiveContext=null;electiveSince=0;}
        const name=state.source,other=NEXT[name];
        if(stores[other.toLowerCase()]?.providerExhausted?.()===true&&databaseStatus==='verified'&&
          (!reason||reason==='replica_unavailable')){
          if(await retainWarmOwner(previous))return;
          databaseStatus='uncertain';reason='verification_failed';return;
        }
        // A normal checkpoint already contacts both databases. Only probe
        // separately for scheduled health checks or to diagnose a failure.
        const copying=!state.ready&&!reason;
        if(copying){
          try{await synchronize();}
          catch(e){
            if(preMutationCheckpointFailures.delete(e)&&await retainWarmOwner(previous,codeOf(e)))return;
            throw e;
          }
          recordHealth(name,'connected');recordHealth(other,'connected');lastHealth=now();
          healthySince||=now();
          if(!await prepareMigration())return;
        }
        let peerFailure;const paired={};
        const [up,available]=copying?
          [true,true]:await Promise.all([probe(name,undefined,paired),probe(other,e=>{peerFailure=e;},paired)]);
        lastHealth=now();
        if(!copying)selectionObservations.record(lastHealth,paired,selectionContext());
        if(!up){
          databaseStatus='uncertain';healthySince=0;
          if(state.ready&&available)await switchTo(other,'source_unavailable');
          else reason='source_unavailable';
          return;
        }

        if(!available){
          healthySince=0;
          if(unavailableCode(peerFailure)&&await retainWarmOwner(previous,codeOf(peerFailure)))return;
          reason='replica_unavailable';databaseStatus='uncertain';return;
        }
        healthySince||=now();
        if(!state.ready){
          await synchronize();
          if(!await prepareMigration())return;
        }
        else if(!copying&&(force||reason||databaseStatus!=='verified'||now()-Math.max(state.verifiedAt,lastAudit)>=1800000)){
          await audit();
          lastAudit=now();
          databaseStatus='verified';
          if(!reason&&!await prepareMigration())return;
        }
        reason='';
        if(pressure(name)==='critical'&&canRouteTo(other)){
          await switchTo(other,name==='Neon'&&providerPressure(name)==='critical'?'provider_quota':'quota_pressure');
        }else if(intelligentSelection){
          const target=electiveTarget(true);
          if(target)await switchTo(target,'intelligent_selection');
        }else if(name==='Supabase'&&preferRecovered('Neon',name)&&now()-healthySince>=300000&&now()-lastOwnershipTransfer()>=300000){
          await switchTo('Neon','recovered');
        }
        }catch(e){reason='verification_failed';databaseStatus='uncertain';throw e;}
      });
    }catch(e){
      reason='verification_failed';databaseStatus='uncertain';rememberFailure(e,'checkpoint');
      const code=/^[A-Z0-9_]{4,30}$/.test(e.code||'')?e.code:'blocked';
      const detail=['Source fenced','Target is not fenced','Unsupported schema','Schema mismatch','Verification failed','Missing original table','Copy limit','Lost ownership race'].includes(e.message)?e.message:'check';
      log('Cloud checkpoint blocked:',code,detail);
    }finally{
      if(reason){electiveCandidate=null;electiveContext=null;electiveSince=0;failures++;nextRetry=now()+Math.min(900000,30000*2**Math.min(failures-1,5));}
      else{failures=0;nextRetry=0;failure=null;}
      syncing=false;
      publishCheckpointNotice();
    }
  }
  // Read a backup from a sealed standby while holding its database fence.
  // Recheck the witness after the export. If ownership changed, discard it.
  async function standbySnapshot(exporter,withLineage=false){
    return serial(async()=>{
      const prior=state;
      if(witnessStatus!=='verified'||databaseStatus!=='verified'||!prior?.ready||reason||prior.source!=='Neon'||pressure('Supabase')==='critical')return null;
      return db.Supabase.transaction(async q=>{
        const row=await guard(q);
        if(row.phase!=='standby'||!matches(row,prior))return null;
        await verifyStandby(q,prior);
        const bytes=await exporter(q);
        const current=await witness.load();
        if(!current.ready||current.epoch!==prior.epoch||current.digest!==prior.digest)return null;
        return withLineage?{bytes,lineage:archiveLineage(prior,current,'Supabase')}:bytes;
      });
    });
  }
  // This exact read-only metadata is only an observed historical seal. It
  // never exposes user rows/raw witness bodies or authorizes a writer.
  function archiveLineage(prior,observed,readProvider){
    try{
      if(!sameSeal(observed,sealToken(prior)))return null;
      const rawWitnessDigest=authority.observedSealedDigest?.(observed);
      if(typeof rawWitnessDigest!=='string'||!/^[a-f0-9]{64}$/.test(rawWitnessDigest))return null;
      return Object.freeze({source:prior.source,readProvider,epoch:String(prior.epoch),cursor:prior.cursor,
        nativeDigest:prior.digest,rawWitnessDigest,verifiedAt:prior.verifiedAt,tables:prior.tables});
    }catch{return null;}
  }
  // Supabase's normal two-query archive previously used two separate
  // guarded PG transactions and two primary witness reads. When its current
  // owner is already sealed/connected, run those SAME two SELECTs inside
  // one held native guard, with the same two existing primary witness reads.
  // No extra scan, provider wake, election or forced checkpoint. Existing
  // witness reads can use the legacy no-op UPDATE fallback if necessary.
  // Missing exact raw evidence with an unchanged seal is ordinary backup;
  // any observed semantic authority drift aborts this entire capture.
  async function sealedOwnerArchiveSnapshot(exporter){
    if(typeof exporter!=='function')throw Error('Archive exporter required');
    return serial(async()=>{
      const prior=state;
      if(!coldVerified||witnessStatus!=='verified'||databaseStatus!=='verified'||!prior?.ready||reason||
         prior.source!=='Supabase'||health.Supabase!=='connected'||pressure('Supabase')==='critical')return null;
      const name=prior.source;
      let revision;
      const result=await db[name].transaction(async q=>{
        const row=await guard(q);checkFloor(row);
        if(row.phase!=='frozen'||!matches(row,prior))throw Error('Archive native guard unconfirmed');
        const first=await witness.load();
        if(!sameSeal(first,sealToken(prior)))throw Error('Archive authority changed');
        const observed=archiveLineage(prior,first,name);
        let reads=0;
        const bytes=await exporter((sql,p=[])=>{
          if(++reads>2||!readOnly(sql))throw Error('Unexpected archive read');
          return observeRoute('rawQuery',null,()=>q(sql,p));
        });
        if(reads!==2)throw Error('Incomplete archive capture');
        const final=await witness.load();
        if(!sameSeal(final,sealToken(prior)))throw Error('Archive authority changed');
        const last=archiveLineage(prior,final,name);
        revision=row.revision;
        return {bytes,lineage:observed&&last&&observed.rawWitnessDigest===last.rawWitnessDigest?last:null};
      });
      if(revision!==undefined)observeRevision(revision);
      return result;
    });
  }
  // Explicit private historical read, never an election or live data write.
  // Only already active, currently sealed, quota-verified native owner.
  async function captureNativeReceiptHistory(attempt){
    return serial(async()=>{
      const a=require('./cloud-native-receipt-history-preservation').consumeCaptureAttempt(attempt);
      const prior=state,name=prior?.source;
      const reserve=(store,needed)=>{
        const v=store?.info?.();return !!v&&v.pressure==='normal'&&!v.clockRollback&&!store.deferOptional&&
          Number.isFinite(v.limit)&&Number.isFinite(v.used)&&v.limit-v.used>=needed+Math.ceil(v.limit*.25);
      };
      const budget=()=>!background.stopped()&&coldVerified&&state===prior&&prior?.ready===true&&!reason&&!syncing&&
        witnessStatus==='verified'&&databaseStatus==='verified'&&isActive?.()===true&&a.verifyOwner()===true&&
        initialized.has(name)&&health[name]==='connected'&&health.Supabase==='connected'&&pressure(name)==='normal'&&
        providerPressure(name)==='normal'&&stores[name.toLowerCase()]?.manualPromotionReady?.()===true&&reserve(stores[name.toLowerCase()],2)&&
        stores.d1?.providerPressure?.()==='normal'&&stores.d1?.witnessRowsReserveReady?.()===true&&reserve(stores.d1,2);
      if(!budget())throw Error('Native receipt preservation unavailable');
      const proof=sealToken(prior);
      const extraction=require('./cloud-native-receipt-history-extraction');
      const captured=await db[name].transaction(async q=>extraction.captureGuardedNativeReceiptHistory({
        endpoint:db[name],query:q,expectedSeal:proof,isCurrentSeal:p=>p===proof&&state===prior&&budget(),
        readWitnessReadOnly:witness.loadReadOnly,observedSealedDigest:live=>authority.observedSealedDigest?.(live)??null,
        budget,receiptKey:a.receiptKey,archiveKey:a.archiveKey,namespace:a.namespace,names:a.names}));
      // Postcapture local guard only: exact same state object and observed
      // raw witness seal. An intervening local write, promotion, uncertain
      // witness or revoked guard fails closed without another provider read.
      // This cannot certify global latest-state during another DB commit.
      const capturedCurrent=()=>!background.stopped()&&coldVerified&&state===prior&&sameSeal(state,proof)&&
        witnessStatus==='verified'&&databaseStatus==='verified'&&!reason&&!syncing&&isActive?.()===true&&
        health[name]==='connected'&&health.Supabase==='connected'&&pressure(name)==='normal'&&providerPressure(name)==='normal'&&
        stores[name.toLowerCase()]?.manualPromotionReady?.()===true&&stores.d1?.providerPressure?.()==='normal'&&stores.d1?.witnessRowsReserveReady?.()===true&&
        authority.observedSealedDigest?.(prior)===captured.checkpoint.authorityDigest&&endpointResourceDigest(db[name])===captured.checkpoint.resourceDigest;
      return extraction.bindGuardedNativeReceiptCurrent(captured,capturedCurrent);
    });
  }
  const issuedShadowProofs=new WeakSet();
  const sealToken=prior=>Object.freeze({source:prior.source,epoch:String(prior.epoch),
    cursor:prior.cursor,digest:prior.digest,verifiedAt:prior.verifiedAt,tables:prior.tables});
  const sameSeal=(live,proof)=>!!live?.ready&&live.source===proof?.source&&String(live.epoch)===proof.epoch&&
    live.cursor===proof.cursor&&live.digest===proof.digest&&live.verifiedAt===proof.verifiedAt&&live.tables===proof.tables;
  // Export a portable, read-only snapshot inside the exact sealed PostgreSQL
  // guard. The caller may copy it to an isolated shadow but must not use the
  // returned token to authorize a writer. Revalidate the witness after export.
  async function portableSnapshot(exporter){
    if(typeof exporter!=='function')throw Error('Snapshot exporter required');
    return serial(async()=>{
      const prior=state;
      if(witnessStatus!=='verified'||databaseStatus!=='verified'||!prior?.ready||reason)return null;
      const proof=sealToken(prior);
      const preferred=health.Supabase==='connected'&&canRouteTo('Supabase')?'Supabase':prior.source;
      const candidates=[...new Set([preferred,prior.source])];
      for(const name of candidates){
        if(!canRouteTo(name)||health[name]!=='connected')continue;
        if(name==='Neon'&&now()-lastWork>=240000)continue; // never wake idle Neon for optional replication
        let sent=false;
        try{
          const result=await db[name].transaction(async q=>{
            const row=await guard(q);
            if(!matches(row,prior)||row.phase!==(name===prior.source?'frozen':'standby'))return null;
            await verify(q,prior);
            if(!sameSeal(await witness.load(),proof))return null;
            sent=true;
            const read=async(sql,params)=>{if(typeof sql!=='string'||!readOnly(sql))throw Error('Read-only snapshot export');return q(sql,params);};
            const data=await exporter(read,proof);
            if(!sameSeal(await witness.load(),proof))return null;
            return {proof,data};
          });
          if(result)issuedShadowProofs.add(proof);
          return result;
        }catch(e){
          // An exporter/verification failure or uncertain authority never
          // causes a second copy, a provider promotion, or a retry on Neon.
          if(sent||witnessStatus!=='verified'||e.message==='Verification failed'){
            if(e.message==='Verification failed')reason='verification_failed';
            throw e;
          }
          recordHealth(name,'unavailable');
        }
      }
      return null;
    });
  }
  async function confirmSeal(proof){
    return serial(async()=>{
      if(!proof||databaseStatus!=='verified'||reason)return false;
      try{return sameSeal(await witness.load(),proof);}
      catch{return false;}
    });
  }
  // A captured snapshot is immutable and may finish as a verified historical
  // shadow if live traffic advances the witness. It must never authorize a
  // writer or serve live data. Only this exact in-process issued capture can
  // use the relaxed historical-copy classification. Missing/rolled-back
  // authority, mismatched tables, or uncertain database state fail closed.
  async function confirmShadowSeal(proof){
    return serial(async()=>{
      if(!proof||!issuedShadowProofs.has(proof)||witnessStatus!=='verified'||databaseStatus!=='verified'||reason)return false;
      try{
        const live=await witness.load();
        if(sameSeal(live,proof))return 'current';
        if(BigInt(live.epoch)>BigInt(proof.epoch)&&BigInt(live.cursor)>=BigInt(proof.cursor)&&
          live.verifiedAt>=proof.verifiedAt&&live.tables===proof.tables)return 'historical';
        return false;
      }catch{return false;}
    });
  }
  // Choose a dialect inside the existing authority serialization boundary.
  // The current live router only admits the two PostgreSQL providers. Even
  // after a safe between-PG failover, the compiled SQL dialect is unchanged.
  // No remote SQLite provider is selectable until a separate verified
  // authority migration and its transaction/fence adapter are implemented.
  function named(track=(_batch,run)=>run()){
    return require('./cloud-named-dispatch').createNamedDispatch({
      serialize:serial,select:()=>coldVerified&&state?{provider:state.source,epoch:String(state.epoch)}:null,
      dispatch:async(lease,batch,name)=>{
        if(!['Neon','Supabase'].includes(lease.provider)||state?.source!==lease.provider||String(state.epoch)!==lease.epoch)throw Error('Named authority changed before dispatch');
        return observeRoute('named',name,async()=>{
          let invoked=false;
          const result=await track(batch,async()=>{if(invoked)throw Error('Named batch already dispatched');invoked=true;return execute(batch[0].sql,batch[0].params,batch);});
          if(!invoked)throw Error('Named batch was not dispatched');return result;
        });
      }
    }).api;
  }
  function start(){
    if(!background.begin())return;
    background.timeout(()=>void tick(true),12000);
    background.interval(()=>void tick(),30000);
  }
  // Stop scheduling only; admitted transactions and final validated service
  // flushes still use the original serial/fenced database APIs.
  const api={init,start,stopBackground:()=>{background.stop();checkpointObserver=null;pendingCheckpointNotice=null;lastCheckpointNotice=null;},
    observeVerifiedCheckpoint,isVerifiedCheckpointCurrent,status,routeObservation,coordinationInventory,tick,named,requestPromotion,standbySnapshot,sealedOwnerArchiveSnapshot,captureNativeReceiptHistory,nativeAlertReceiptAvailable,writeNativeAlertReceipt,writeNativeShareRevokeReceipt,writeNativeDeviceRevokeReceipt,writeNativeDeviceRenameReceipt,writeNativeBackupDeleteReceipt,writeNativeLayoutReceipt,portableSnapshot,confirmSeal,confirmShadowSeal,uncertain:()=>witnessStatus!=='verified'||databaseStatus!=='verified',query:(sql,p=[])=>serial(()=>observeRoute('rawQuery',null,()=>execute(sql,p))),
    // Private server-side operation batches share one confirmed writer fence
    // and one PostgreSQL transaction. No client input may supply SQL.
    batch:ops=>{const batch=require('./cloud-atomic').checked(ops).map(item=>({sql:item.sql,params:[...item.params]}));return serial(()=>observeRoute('rawBatch',null,()=>execute(batch[0].sql,batch[0].params,batch)));}};
  nativeAlertSources.set(api,writeNativeAlertReceipt);
  nativeShareRevokeSources.set(api,writeNativeShareRevokeReceipt);
  nativeDeviceRevokeSources.set(api,writeNativeDeviceRevokeReceipt);
  nativeDeviceRenameSources.set(api,writeNativeDeviceRenameReceipt);
  nativeBackupDeleteSources.set(api,writeNativeBackupDeleteReceipt);
  nativeReceiptHistorySources.set(api,captureNativeReceiptHistory);
  nativeLayoutSources.set(api,writeNativeLayoutReceipt);
  return api;
}
// Distinguish an explicitly configured writer router from older single-Neon
// installations which may use D1, KV, Redis, Turso or Supabase only as caches
// or backups. SUPABASE_USAGE_PROJECT_REF is intentionally a router marker:
// the management collector binds that setting exclusively to the matching
// restricted ytmr_live.<project> replica connection (not a backup URL).
// No credential or identifier is emitted by this classification.
function routerRequired(env){
  return Object.hasOwn(env,'SUPABASE_REPLICA_DATABASE_URL')||env.CLOUD_REQUIRE_ROUTER==='1'||
    Boolean(env.SUPABASE_USAGE_PROJECT_REF)||env.CLOUD_PORTABLE_SHADOW_TURSO==='1'||env.CLOUD_PORTABLE_SHADOW_BOOTSTRAP==='1';
}
function blockedRouter(reason){
  const code=reason==='independent_authority_unqualified'?'INDEPENDENT_AUTHORITY_UNQUALIFIED':reason==='configuration_incomplete'?'ROUTER_CONFIGURATION_INCOMPLETE':'ROUTER_CONFIGURATION_INVALID';
  const blocked=()=>Object.assign(Error('Cloud router configuration unavailable'),{code});
  const methods=require('./cloud-named-dispatch').methods;
  const names=new Set(),fresh=()=>({attempts:0,returned:0,mutationUnconfirmed:0,otherRejected:0});
  const routes={rawQuery:fresh(),rawBatch:fresh(),named:fresh()};
  const reject=async(kind,name)=>{routes[kind].attempts++;routes[kind].otherRejected++;if(name)names.add(name);throw blocked();};
  // Do not even compile/dispatch a named SQL operation or invoke tracking
  // callbacks: the configuration block precedes every data-plane boundary.
  const named=Object.freeze(Object.fromEntries(methods.map(name=>[name,()=>reject('named',name)])));
  const status=()=>({witness:'uncertain',database:'uncertain',phase:'degraded',failure:{code,stage:'startup'},
    health:{Neon:'unavailable',Supabase:'unavailable'},history:[],primary:null,quotaHold:false,
    manualPromotion:{eligible:false,epoch:null,cursor:null,reason},
    replication:{ready:false,state:'blocked',reason,targetQuotaExhausted:null,lagMs:null}});
  return Object.freeze({configurationBlocked:true,uncertain:()=>true,status,
    init:async()=>{throw blocked();},start:()=>{},stopBackground:()=>{},tick:async()=>{},
    query:()=>reject('rawQuery'),batch:()=>reject('rawBatch'),named:()=>named,
    requestPromotion:async()=>({status:'blocked',reason}),standbySnapshot:async()=>null,portableSnapshot:async()=>null,
    confirmSeal:async()=>false,confirmShadowSeal:async()=>false,
    routeObservation:()=>({mode:'process_local_legacy_observation',unit:'route_attempts',durableJournalAck:false,resetOnRestart:true,
      routes:Object.fromEntries(Object.entries(routes).map(([k,v])=>[k,{...v}])),distinctNamedOperations:names.size,totalNamedOperations:methods.length})});
}
function createRouter(env,stores,isActive){
  // Explicit deployment cutover boundary, deliberately OFF by default. Once
  // an independently retained terminal retirement has been verified, the
  // future qualified runtime must use independent_required, never reconstruct
  // a legacy writer from the old credentials/witness on restart. No qualified
  // production independent factory currently ships. Preserve HTTP/protected
  // behavior by returning a blocked router rather than null or constructing
  // the two old Postgres pools/D1 witness.
  if(Object.hasOwn(env,'CLOUD_AUTHORITY_MODE')){
    if(env.CLOUD_AUTHORITY_MODE==='independent_required'){
      const blocked=blockedRouter('independent_authority_unqualified');
      const independentCold=require('./cloud-independent-cold-entry').createProductionIndependentColdEntry();
      // The independent startup gate always fails closed in this release.
      // Preserve the blocked router's query/named rejection and safe retry;
      // neither legacy credentials nor a test capability can select a writer.
      return Object.freeze({...blocked,init:independentCold.startup,independentCold});
    }
    if(env.CLOUD_AUTHORITY_MODE!=='legacy')return blockedRouter('configuration_invalid');
  }
  if(!routerRequired(env))return null;
  if(!env.DATABASE_URL||!env.SUPABASE_REPLICA_DATABASE_URL||!env.CLOUDFLARE_ACCOUNT_ID||!env.CLOUDFLARE_D1_DATABASE_ID||!env.CLOUDFLARE_API_TOKEN)
    return blockedRouter('configuration_incomplete');
  const observe=(name,ms)=>stores[name]?.observe?.(ms);
  try{
    return router({stores,isActive,requireCapacityRanking:true,migrationPreflight:true,intelligentSelection:true,witness:ledger(env,observe,stores.d1.track),coordinationD1:require('./cloudflare-d1').createD1(env,globalThis.fetch,stores.d1.track),db:Object.fromEntries(
      Object.keys(NEXT).map(name=>[name,endpoint(name,poolFor(name,env),observe,stores[name.toLowerCase()],{existing:true})]))});
  }catch{
    // Invalid explicit configuration must never crash before HTTP bind or
    // return null (which would select the unfenced legacy raw SQL path).
    return blockedRouter('configuration_invalid');
  }
}
module.exports={router,createRouter,isUnconfirmedMutation,isNativeAlertReceiptSource,isNativeShareRevokeReceiptSource,isNativeDeviceRevokeReceiptSource,isNativeDeviceRenameReceiptSource,isNativeBackupDeleteReceiptSource,isNativeLayoutReceiptSource,isNativeReceiptHistorySource};
