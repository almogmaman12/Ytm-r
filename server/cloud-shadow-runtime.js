'use strict';
// Runtime coordinator for a *non-electable* portable shadow. It never receives
// the router's SQL writer or ownership CAS function. A portable checkpoint is
// evidence of copied rows, not a production promotion authorization.
const {migration,schemaVersion,schemas}=require('./cloud-portable');
const {inventory,mirror,inspect,provision,guardedShadowTarget,unknownShadowTable}=require('./cloud-checkpoints');
const SIX_HOURS=6*60*60*1000,ONE_HOUR=3600000,FIVE_MINUTES=300000,THIRTY_MINUTES=30*60*1000;
const MAX_TARGET_BATCHES_PER_RUN=120,MAX_SOURCE_PAGES_PER_RUN=240,MAX_SOURCE_CAPTURE_MS=30000;
const expectedNames=new Set(Object.keys(schemas).concat(Object.values(schemas).flatMap(t=>Object.keys(t.indexes||{}))));
const marker='ytmr_shadow_checkpoint';
const query=(sql,params=[])=>({sql,params});
const schemaSQL="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger','view') ORDER BY name";
const normalizeDefinition=s=>typeof s==='string'?s.replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /,'CREATE $1 '):s;
const expectedDefinitions=provider=>new Map(migration(schemaVersion,provider).map(op=>{
  const name=/^CREATE (?:TABLE|INDEX) IF NOT EXISTS "([a-z0-9_]+)"/.exec(op.sql)?.[1];
  if(!name)throw Error('Invalid portable migration');
  return [name,normalizeDefinition(op.sql)];
}));

async function schemaState(target){
  if(!['d1','turso'].includes(target?.provider))throw Error('Unsupported shadow provider');
  target=guardedShadowTarget(target);
  const [rows]=await target.run([query(schemaSQL)]);
  if(!Array.isArray(rows))throw Error('Invalid shadow schema');
  if(rows.some(r=>r.type==='table'&&unknownShadowTable(r.name)))throw Error('Shadow schema mismatch');
  const own=rows.filter(r=>expectedNames.has(r.name)),definitions=expectedDefinitions(target.provider);
  const markerRow=rows.find(r=>r.type==='table'&&r.name===marker);
  const marked=!!markerRow;
  if(!marked&&!own.length)return 'empty';
  // Never repair or overwrite unknown schemas on a live provider. Unrelated
  // tables (e.g. existing Turso backup storage) are left entirely untouched.
  if(!marked||normalizeDefinition(markerRow.sql)!==normalizeDefinition(provision()[0].sql)||own.length!==expectedNames.size||own.some(r=>normalizeDefinition(r.sql)!==definitions.get(r.name)))throw Error('Shadow schema mismatch');
  // The same guarded schema snapshot already contains trigger targets.
  // Avoid a second transaction (and repeated dependency guard), while
  // retaining the explicit trigger check and guarded marker inspection.
  if(rows.some(r=>r.type==='trigger'&&(expectedNames.has(r.tbl_name)||r.tbl_name===marker)))throw Error('Shadow trigger mismatch');
  await inspect(target);
  return 'ready';
}

async function provisionEmpty(target){
  target=guardedShadowTarget(target);
  if(await schemaState(target)!=='empty')throw Error('Shadow already exists');
  const [create]=provision();
  // Recheck every table/index name inside the same transaction, so racing
  // initialization or unrelated schema changes fail without overwriting.
  const names=[...expectedNames];
  const gate=query(`INSERT INTO ${marker}(id,token,manifest) VALUES (1,
    CASE WHEN EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN (${names.map((_,i)=>'?'+(i+1)).join(',')}))
      THEN NULL ELSE 'new' END,'{}')`,names);
  await target.run([create,gate,...migration(schemaVersion,target.provider)]);
  if(await schemaState(target)!=='ready')throw Error('Shadow provisioning unverified');
}

// Pure, advisory observation of the existing optional-copy gates. It never
// runs a provider call, advances a retry clock, or grants an election. The
// next scheduler opportunity is not guaranteed even once these gates pass.
function shadowAdvisory({shadow,now,stopped=false,authorityVerified=false,replicaUnavailable=false,
  priority,qualification,qualificationBusy=false,witnessReserve=false,targetReserve=false,
  sourceSealed=false,quietSeal=false,automaticBootstrap=false}={}){
  const observedAt=Number.isSafeInteger(now)&&now>=0?now:null;
  const neverAttempted=shadow?.lastAttempt===null;
  const report=(state,extra={})=>({state,observedAt,neverAttempted,...extra});
  if(!shadow||observedAt===null)return report('evidence_unavailable');
  if(shadow.enabled!==true)return report('disabled');
  if(shadow.reason==='adapter_unavailable')return report('adapter_unavailable');
  if(stopped)return report('stopped');
  if(!authorityVerified)return report('authority_unverified');
  if(replicaUnavailable)return report('primary_replication_blocked');
  if(shadow.busy===true)return report('shadow_running');
  if(['archive_priority','backup_priority','application_validation_priority','maintenance_priority'].includes(priority))return report(priority);
  if(qualification!=='verified')return report(qualificationBusy?'turso_validation_running':'turso_validation_unverified');
  if(!witnessReserve)return report('witness_reserve_unconfirmed');
  if(!targetReserve)return report('target_budget_reserved');
  if(!sourceSealed)return report('source_not_sealed');
  if(shadow.phase==='unprovisioned')return report(automaticBootstrap?'awaiting_scheduler':'owner_initialization_required');
  const due=quietSeal&&shadow.phase==='verified'&&shadow.reason==='source_advanced'&&Number.isSafeInteger(shadow.lastAttempt)?
    shadow.lastAttempt+THIRTY_MINUTES:shadow.nextCheck;
  if(Number.isSafeInteger(due)&&due>now)return report('cooldown',{retryNotBefore:due});
  return report(neverAttempted?'awaiting_first_attempt':'awaiting_scheduler');
}

// Coalesce transient, exact sealed hints into at most one optional
// background callback. No timer/poll of its own; caller owns cancellation.
// Drops a new hint during an admitted attempt (the ordinary schedule remains
// responsible for retries). Rechecking current is pure, not a new authority.
function createCheckpointOpportunity({schedule,current,active,run}={}){
  if([schedule,current,active,run].some(fn=>typeof fn!=='function'))throw Error('Invalid checkpoint opportunity');
  let latest=null,queued=false,running=false,stopped=false;
  function acceptable(proof){try{return !stopped&&!!proof&&active()===true&&current(proof)===true;}catch{return false;}}
  function notify(proof){
    if(running||!acceptable(proof))return false;
    latest=proof;
    if(queued)return true;
    queued=true;
    try{schedule(()=>{
      queued=false;const candidate=latest;latest=null;
      if(running||!acceptable(candidate))return;
      running=true;
      try{void Promise.resolve(run(candidate)).catch(()=>{}).finally(()=>{running=false;});}
      catch{running=false;}
    });}catch{queued=false;latest=null;return false;}
    return true;
  }
  return Object.freeze({notify,stop(){stopped=true;latest=null;queued=false;}});
}
function createShadowRuntime({enabled=false,target,router,budget=()=>false,reserveBudget=()=>true,sourceReady=()=>true,now=Date.now,log=()=>{},mirrorCaptured=opts=>mirror({...opts,sourceInventory:opts.from})}={}){
  let phase=enabled?'pending':'disabled',reason='',lastAttempt=null,preflightRetryAt=null,lastVerified=null,flight=null,progress={},checkpoint,sourceAdvanced=false,attemptMetrics={targetBatches:0,sourcePages:0};
  function defer(cause,preflight=false){
    const changed=phase!=='deferred'||reason!==cause;phase='deferred';reason=cause;
    // A declined automatic preflight is distinct from an actual copy
    // attempt. Respect the existing reason delay even before the first
    // attempt, without incrementing provider/job metrics.
    // A still-dirty observation is not a failed copy attempt. Do not slide
    // the original five-minute source wait on each maintenance sample; an
    // already-due subsequent sealed opportunity should remain eligible.
    if(preflight&&(cause!=='source_not_sealed'||changed||preflightRetryAt===null))preflightRetryAt=now()+delay();
    if(changed)log('Portable shadow deferred:',cause);
  }
  const ready=enabled&&['d1','turso'].includes(target?.provider)&&router&&typeof router.portableSnapshot==='function'&&typeof router.confirmSeal==='function'&&typeof mirrorCaptured==='function';
  if(enabled&&!ready){phase='blocked';reason='adapter_unavailable';}
  function available(){return !!ready&&budget();}
  async function run(provisionRequested=false){
    if(flight)return flight;
    if(!available()){if(ready)defer('quota_reserved',true);return;}
    if(!sourceReady()){defer('source_not_sealed',true);return;}
    // A finite bounded job reserves its entire maximum local request budget
    // up front (retaining the provider's separate verified quota reserve).
    // Burst extrapolation must not interrupt the same reserved job mid-copy;
    // the per-request hard budget and fresh provider pressure still apply.
    if(!reserveBudget(MAX_TARGET_BATCHES_PER_RUN)){defer('quota_reserved',true);return;}
    preflightRetryAt=null;
    const at=now();if(lastAttempt!==null&&at-lastAttempt<Math.min(THIRTY_MINUTES,delay())&&!(provisionRequested&&phase==='unprovisioned'))return;
    lastAttempt=at;
    attemptMetrics={targetBatches:0,sourcePages:0};
    let sourceStarted=null,sourceFinished=false;
    // PostgreSQL capture pages and Turso HTTP batches consume separate
    // services' resources. The Turso reserve must not be spent by a PG read.
    // Both have explicit hard per-attempt caps; source is captured only from
    // the router's independently verified sealed, budget-eligible database.
    const permitTarget=()=>available()&&attemptMetrics.targetBatches<MAX_TARGET_BATCHES_PER_RUN;
    const permitSource=()=>available()&&attemptMetrics.sourcePages<MAX_SOURCE_PAGES_PER_RUN&&
      (sourceStarted===null||now()-sourceStarted<MAX_SOURCE_CAPTURE_MS);
    const bounded={...target,bulk:true,scanPageSize:512,run:async ops=>{
      if(!permitTarget())throw Error('Replica budget reserved');
      attemptMetrics.targetBatches++;return target.run(ops);
    }};
    flight=(async()=>{
      try{
        const existing=await schemaState(bounded);
        if(existing==='empty'){
          if(!provisionRequested){phase='unprovisioned';reason='owner_initialization_required';log('Portable shadow awaiting empty schema authorization');return;}
          await provisionEmpty(bounded);
        }else if(provisionRequested){phase='blocked';reason='already_provisioned';return;}
        if(!permitTarget()){defer('quota_reserved');return;}
        phase='capture';reason='';progress={};sourceStarted=now();
        // Source inventory is captured under a verified sealed guard, and the
        // PostgreSQL transaction ends before any remote SQLite batch runs.
        const capture=await router.portableSnapshot(async q=>inventory({provider:'postgres',scanPageSize:512,run:async ops=>{
          if(!permitSource())throw Error('Replica budget reserved');
          attemptMetrics.sourcePages++;
          const results=[];for(const op of ops)results.push(await q(op.sql,op.params));
          return results;
        }},permitSource));
        sourceFinished=true;
        if(!capture?.proof||!capture.data){defer('source_not_sealed');return;}
        const proof={...capture.proof,ready:true,epoch:String(capture.proof.epoch),cursor:String(capture.proof.cursor),
          schema:schemaVersion,digest:capture.data.digest};
        phase='copying';sourceAdvanced=false;
        const confirm=async()=> {
          if(typeof router.confirmShadowSeal!=='function')return router.confirmSeal(capture.proof);
          const classification=await router.confirmShadowSeal(capture.proof);
          if(classification==='historical'){sourceAdvanced=true;return true;}
          return classification==='current';
        };
        const result=await mirrorCaptured({from:capture.data,target:bounded,proof,
          confirm,budget:permitTarget,progress:v=>{progress={...v};}});
        if(result.eligible!==false||result.digest!==proof.digest)throw Error('Unexpected shadow result');
        checkpoint={epoch:proof.epoch,cursor:proof.cursor,tables:result.tables,rows:capture.data.count};
        lastVerified=now();phase='verified';reason=sourceAdvanced?'source_advanced':'';
        log('Portable shadow checkpoint verified:',target.provider,result.tables,sourceAdvanced?'historical':'current_at_verification','source_pages',attemptMetrics.sourcePages,'target_batches',attemptMetrics.targetBatches,'inserted',result.inserted,'removed',result.removed);
      }catch(e){
        phase='blocked';
        const reasons={'Replica budget reserved':'quota_reserved','Seal changed':'seal_changed','Shadow schema mismatch':'schema_mismatch',
          'Shadow trigger mismatch':'schema_mismatch','Missing shadow checkpoint':'checkpoint_missing','Invalid shadow checkpoint':'checkpoint_invalid',
          'Stale or conflicting seal':'stale_checkpoint','Source mismatch':'source_mismatch','Target mismatch':'target_mismatch',
          'Shadow capacity exceeded':'capacity_exceeded','Row exceeds shadow limit':'row_limit','Unknown portable table':'schema_mismatch',
          'Portable schema mismatch':'schema_mismatch','Invalid portable schema':'schema_mismatch','Unsupported schema':'schema_mismatch'};
        reason=e.message==='Replica budget reserved'&&sourceStarted!==null&&!sourceFinished&&now()-sourceStarted>=MAX_SOURCE_CAPTURE_MS?'source_time_limit':
          e.message==='Replica budget reserved'&&attemptMetrics.sourcePages>=MAX_SOURCE_PAGES_PER_RUN?'source_page_limit':
          e.message==='Replica budget reserved'&&attemptMetrics.targetBatches>=MAX_TARGET_BATCHES_PER_RUN?'target_batch_limit':reasons[e.message]||'verification_required';
        log('Portable shadow blocked:',reason,'source_pages',attemptMetrics.sourcePages,'target_batches',attemptMetrics.targetBatches);
      }finally{flight=null;}
    })();
    return flight;
  }
  function delay(){return reason==='source_not_sealed'?FIVE_MINUTES:['seal_changed','source_advanced','quota_reserved'].includes(reason)?ONE_HOUR:SIX_HOURS;}
  function tick({quietSeal=false}={}){
    // A newly stable source has a better chance of delivering a current
    // non-electable checkpoint. Only shorten the historical-copy retry to
    // the existing 30-minute manual floor; reserve checks still run.
    const dueAfter=quietSeal&&phase==='verified'&&reason==='source_advanced'?THIRTY_MINUTES:delay();
    const at=now();
    if(!enabled||flight||preflightRetryAt!==null&&at<preflightRetryAt||
      lastAttempt!==null&&at-lastAttempt<dueAfter)return;
    return run();
  }
  return {tick,sync:()=>run(),initialize:()=>run(true),status:()=>({provider:target?.provider||'Turso',enabled:!!enabled,eligible:false,
    phase,reason,busy:!!flight,sourceAdvanced,lastAttempt,lastVerified,nextCheck:preflightRetryAt===null&&lastAttempt===null?null:Math.max(preflightRetryAt??0,lastAttempt===null?0:lastAttempt+delay()),
    ...(checkpoint?{checkpoint:{...checkpoint}}:{}),progress:{...progress},attemptMetrics:{...attemptMetrics}})};
}
module.exports={schemaState,provisionEmpty,createShadowRuntime,shadowAdvisory,createCheckpointOpportunity,MAX_TARGET_BATCHES_PER_RUN};
