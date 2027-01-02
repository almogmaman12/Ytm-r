'use strict';
const crypto=require('node:crypto');
const {promisify}=require('node:util');
const {recover,recoverWithLineage,readTurso}=require('./cloud-recovery');
const gzip=promisify(require('node:zlib').gzip);
const {storage}=require('./cloud-storage');
const {createBackgroundTimers}=require('./cloud-background-timers');
const {cleanLayout}=require('./phone-layout');
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');

const {codec}=require('./cloud-archive-codec');

// A single SELECT gives every table the same PostgreSQL snapshot. Keep the
// JSON text intact so bigint values survive export without JS rounding.
async function snapshot(query){
  const tables=await query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND tablename ~ '^ytmr_[a-z0-9_]+_v[0-9]+$' ORDER BY tablename");
  if(!tables.length||tables.some(t=>!/^ytmr_[a-z0-9_]+_v[0-9]+$/.test(t.tablename)))throw Error('Missing schema');
  const fields=tables.map(({tablename:t})=>"'"+t+"',(SELECT coalesce(json_agg(r),'[]'::json) FROM "+t+" r)");
  const [row]=await query('SELECT json_build_object('+fields.join(',')+')::text AS payload');
  if(!row?.payload||Buffer.byteLength(row.payload)>10*1024*1024)throw Error('Snapshot size');
  return gzip(row.payload);
}

// Encrypted archive replication is independently authenticated. An unavailable
// optional application shadow must not prevent otherwise eligible backups.
function secondaryArchiveDue({configured,primary,secondary,busy,now,lastAttempt,budget}){
  if(!configured||busy||primary?.status!=='verified'||!(/^[0-6]$/.test(primary.slot||'')))return false;
  if(secondary?.status==='verified'&&secondary.format==='v2'&&secondary.slot===primary.slot&&
    secondary.sourceAt===primary.at&&now-(secondary.lastVerifiedAt||0)<21600000)return false;
  if(lastAttempt!==null&&now-lastAttempt<3600000)return false;
  return budget()===true;
}

function createManager({notify=()=>{},databaseRouter,primary,query,nativeLayoutReceipts=null,probes,serviceHealth,optionalActivity=()=>true,
  // This is only the archive acquisition boundary, not an authority or
  // application-router switch. No environment flag enables it.
  archiveMode='legacy',portableArchiveSource,nativeEvidenceConfiguration,nativeMetadataObservers,env=process.env,now=Date.now,stores=storage(env,globalThis.fetch,now),backgroundClock}){
  const background=createBackgroundTimers(backgroundClock);
  const nativeEvidence=require('./cloud-native-evidence-assessment').createNativeEvidenceAssessment({
    configuration:nativeEvidenceConfiguration,observers:nativeMetadataObservers,now,
    canObserve:()=>!background.stopped()&&!deferReplicaWork()
  });
  if(!['legacy','portable'].includes(archiveMode)||archiveMode==='legacy'&&portableArchiveSource!==undefined)throw Error('Explicit archive mode required');
  const portableArchive=archiveMode==='portable';
  const portableArchiveConfigured=portableArchive&&!!portableArchiveSource&&
    ['withSealedSource','budget','confirmCurrent'].every(k=>typeof portableArchiveSource[k]==='function')&&
    typeof databaseRouter?.status==='function'&&typeof databaseRouter?.uncertain==='function';
  const secret=env.CLOUD_BACKUP_KEY||env.DATABASE_URL;
  const crypt=secret?codec(secret):null;
  const v2Admin=require('./cloud-turso-v2-admin').createTursoV2Admin({env,store:stores.turso,crypt,now});
  const configV3Admin=require('./cloud-turso-config-v3-admin').createTursoConfigV3Admin({env,store:stores.turso,crypt,now});
  const sizeV4Admin=require('./cloud-turso-size-v4-admin').createTursoSizeV4Admin({env,store:stores.turso,crypt,now});
  const isolatedTursoAdminActive=()=>v2Admin.active()||configV3Admin.active()||sizeV4Admin.active();
  const usage=require('./cloud-usage').usage(env,stores,now);
  const shadowEnabled=env.CLOUD_PORTABLE_SHADOW_TURSO==='1';
  const shadowBootstrap=shadowEnabled&&env.CLOUD_PORTABLE_SHADOW_BOOTSTRAP==='1';
  let shadowTarget,capability,validationFlight,lastValidationAttempt=null;
  const appProbeEnabled=env.CLOUD_TURSO_SYNTHETIC_TEST==='1'&&env.CLOUD_TURSO_CONFIG_V3_TEST!=='1'&&env.CLOUD_TURSO_CONFIG_V3_REPORT!=='1'&&env.CLOUD_TURSO_SIZE_V4_TEST!=='1'&&env.CLOUD_TURSO_SIZE_V4_REPORT!=='1';
  const archiveV2Enabled=env.CLOUD_TURSO_ARCHIVE_V2==='1';
  let archiveCopier,secondaryArchiveFlight,lastSecondaryArchive=null;
  let appProof,appFlight,lastAppAttempt=null,planFlight,lastPlanAttempt=null;
  let isolatedPreflight={status:'not_run',eligible:false},isolatedApplication={status:appProbeEnabled?'not_run':'disabled',eligible:false};
  let validationReport={status:'not_run',eligible:false};
  const tursoBudget=(count=1,boundedJob=false)=>{
    const info=stores.turso.info();
    return !stores.turso.deferOptional&&stores.turso.providerPressure?.()==='normal'&&
      (boundedJob?info.blockedUntil<=now()&&info.used<info.limit:info.pressure==='normal')&&
      info.limit-info.used>=count+Math.ceil(info.limit*.25);
  };
  // Real capability checks use only a unique synthetic table, never an
  // application table or a database outage. Pre-reserve all eleven requests
  // (including cleanup); an expected rollback must not open the normal
  // data-plane circuit breaker or prevent cleanup.
  if(env.CLOUD_VALIDATE_TURSO!=='0'&&stores.turso.configured&&databaseRouter){
    try{
      const atomic=require('./cloud-atomic').tursoHTTP(env);
      capability=require('./cloud-provider-proof').createTursoProof({run:atomic,now,codec:crypt,scope:digest(env.TURSO_DATABASE_URL),budget:count=>{
        if(!tursoBudget(count))return false;
        for(let i=0;i<count;i++)stores.turso.observe();
        return true;
      }});
      if(shadowEnabled){const shadowAtomic=require('./cloud-atomic').tursoHTTP(env,globalThis.fetch,{maxResponseBytes:8*1024*1024});
        shadowTarget={provider:'turso',run:batch=>stores.turso.run(()=>shadowAtomic(batch))};}
      if(archiveV2Enabled&&crypt&&(env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL)){
        const recovery=require('./cloud-recovery');
        const archiveAtomic=require('./cloud-atomic').tursoHTTP(env,globalThis.fetch,{maxResponseBytes:2*1024*1024});
        archiveCopier=require('./cloud-archive-copy').createArchiveCopy({
          runAtomic:batch=>stores.turso.run(()=>archiveAtomic(batch)),crypt,
          readSource:path=>stores.supabase.meter(()=>recovery.readSupabaseArchive(path,env)),
          confirmSource:proof=>stores.supabase.meter(()=>recovery.confirmSupabaseArchive(proof,env)),
          validateArchive:recovery.recover,budget:()=>tursoBudget(1,true),
          reserve:count=>tursoBudget(count,true)
        });
      }
      if(crypt)appProof=require('./cloud-turso-app-proof').createAppProof({
        run:batch=>stores.turso.run(()=>atomic(batch)),scope:digest(env.TURSO_DATABASE_URL),codec:crypt,now,
        budget:count=>tursoBudget(count,true),makeLifecycle:claimAttempt=>{
          let smokeReport;
          const lifecycle=require('./turso-isolated-preflight').lifecycle(env,{allowCreate:appProbeEnabled,claimAttempt,now,runSynthetic:async({sendBatch})=>{
            smokeReport=await require('./cloud-turso-app-smoke').runTursoAppSmoke({sendBatch:async batch=>{
              if(!tursoBudget(1,true))throw Error('Synthetic application quota reserved');
              stores.turso.observe();return sendBatch(batch);
            }});
            return smokeReport.status==='verified'&&smokeReport.tables===18&&smokeReport.eligible===false;
          }});
          return {validate:async()=>{
            const result=await lifecycle.validate();
            return {...result,...(result.status==='verified'&&smokeReport?{tables:smokeReport.tables,checks:smokeReport.checks}:{} )};
          }};
        }
      });
    }catch{validationReport={status:'blocked',reason:'adapter_unavailable',eligible:false};}
  }
  function validateTurso(manual=false){
    if(background.stopped())return;
    if(isolatedTursoAdminActive()||!capability||validationFlight||validationReport.cleanup==='unconfirmed'||validationReport.cleanup==='ownership_unconfirmed')return validationFlight;
    if(lastValidationAttempt!==null&&now()-lastValidationAttempt<3600000)return;
    if(!manual&&validationReport.checkedAt)return; // at most one real automatic run per start
    lastValidationAttempt=now();
    validationFlight=capability.check(manual).then(result=>{
      validationReport=result;
      if(result.checkedAt)console.log('Turso isolated capability validation:',result.status,result.cleanup,result.batches);
      if(result.status==='verified')void maintainShadow();
    }).catch(()=>{validationReport={status:'blocked',reason:'validation_unconfirmed',eligible:false,checkedAt:now()};})
      .finally(()=>{validationFlight=null;});
    return validationFlight;
  }
  function validateTursoPlan(manual=false){
    if(background.stopped())return;
    if(!query||!stores.turso.configured||planFlight)return;
    if(lastPlanAttempt!==null&&now()-lastPlanAttempt<(manual?3600000:12*3600000))return;
    lastPlanAttempt=now();
    planFlight=require('./turso-isolated-preflight').preflight(env,{now}).then(result=>{
      isolatedPreflight=result;
      console.log('Turso isolated application metadata:',result.status,result.reason||'none',result.plan||'unknown',result.overages||'unknown',result.readyForIsolatedCheck===true,result.planEvidence?.catalogStatus||'not_requested',result.planEvidence?.subscriptionStatus||'not_requested',result.planEvidence?.check||'not_requested',result.planEvidence?.timelineEvidence||'not_requested',result.groupEvidence?.databaseStatus||'not_requested',result.groupEvidence?.groupStatus||'not_requested',result.groupEvidence?.inventoryStatus||'not_requested',result.groupEvidence?.check||'not_requested',
        Number.isSafeInteger(result.groupEvidence?.accountGroups)?result.groupEvidence.accountGroups:'unknown',
        Number.isSafeInteger(result.groupEvidence?.accountLocations)?result.groupEvidence.accountLocations:'unknown',
        Number.isSafeInteger(result.groupEvidence?.inventoryGroups)?result.groupEvidence.inventoryGroups:'unknown',
        Number.isSafeInteger(result.groupEvidence?.inventoryLocations)?result.groupEvidence.inventoryLocations:'unknown',
        ...['groupCount','locationCount','selectedName','selectedUuid','selectedLocations','databaseMembership'].map(key=>
          result.groupEvidence?.inventoryAgreement?.[key]===true?
            ((key==='groupCount'&&result.groupEvidence.accountGroups===0)||(key==='locationCount'&&result.groupEvidence.accountLocations===0)?'compatible_zero':
              (key==='groupCount'&&result.groupEvidence.accountGroups>result.groupEvidence.inventoryGroups)||(key==='locationCount'&&result.groupEvidence.accountLocations>result.groupEvidence.inventoryLocations)?'billing_covers_inventory':'match'):
            result.groupEvidence?.inventoryAgreement?.[key]===false?'mismatch':'unknown'));
      if(result.existingConfiguration){
        const c=result.existingConfiguration;
        console.log('Turso existing configuration metadata:',c.endpointStatus,c.sizeSyntax,c.sizeWithinTestLimit,c.allowAttach,c.blockReads,c.blockWrites,c.deleteProtection);
      }
    }).catch(()=>{isolatedPreflight={status:'blocked',reason:'metadata_unconfirmed',eligible:false};})
      .finally(()=>{planFlight=null;});
  }
  function validateTursoApplication(){
    if(background.stopped())return;
    if(isolatedTursoAdminActive())return;
    if(!appProbeEnabled){
      if(!appProof||appFlight||lastAppAttempt!==null||validationReport.status!=='verified'||!tursoBudget(2,true))return;
      lastAppAttempt=now();
      // A prior proof remains visible after the one-shot creation gate is
      // disabled. This read cannot create a database or a claim marker.
      appFlight=appProof.stored().then(result=>{
        if(!['not_run','deferred'].includes(result.status))isolatedApplication=result;
      }).catch(()=>{}).finally(()=>{appFlight=null;});
      return;
    }
    if(!appProof||appFlight||secondaryArchiveFlight||backupFlight||!isolatedPreflight.readyForIsolatedCheck||
      validationReport.status!=='verified'||(isolatedApplication.status==='verified'||isolatedApplication.status==='blocked'&&isolatedApplication.attempted!==false))return;
    const copy=shadow.status();
    // Keep the initial shadow copy ahead of an expensive synthetic exercise.
    // Don't start a remote test while the next scheduled copy is due.
    if(shadowEnabled&&(copy.busy||copy.phase!=='verified'||!copy.nextCheck||now()>=copy.nextCheck))return;
    if(lastAppAttempt!==null&&now()-lastAppAttempt<3600000||!tursoBudget(32,true))return;
    lastAppAttempt=now();
    appFlight=appProof.check().then(result=>{
      isolatedApplication=result;
      console.log('Turso isolated application validation:',result.status,result.reason||'none',result.cleanup||'not_requested',result.tables||0,result.batches||0);
      if(result.candidateConfiguration){
        const c=result.candidateConfiguration;
        console.log('Turso isolated candidate configuration:',c.endpointStatus,c.sizeSyntax,c.sizeWithinTestLimit,c.allowAttach,c.blockReads,c.blockWrites,c.deleteProtection);
      }
    }).catch(()=>{isolatedApplication={status:'blocked',reason:'proof_unconfirmed',eligible:false};})
      .finally(()=>{appFlight=null;});
  }
  let redisValidation={status:'not_run',durable:false},redisValidationFlight,lastRedisValidation=null;
  function validateRedis(manual=false){
    if(background.stopped())return;
    const id=usage.redisDatabaseId()||env.UPSTASH_DATABASE_ID;
    const info=stores.redis.info();
    if(!query||!stores.redis.configured||!id||stores.redis.deferOptional||info.pressure!=='normal'||redisValidationFlight)return;
    if(lastRedisValidation!==null&&now()-lastRedisValidation<3600000)return;
    if(!manual&&lastRedisValidation!==null)return;
    lastRedisValidation=now();
    const {probeRedisQueue,MAX_BILLABLE_COMMANDS}=require('./cloud-outbox-redis-probe');
    let reserved=false;
    const budget={configured:true,info:stores.redis.info,run:async fn=>{
      if(!reserved){for(let i=0;i<MAX_BILLABLE_COMMANDS;i++)stores.redis.observe();reserved=true;}
      return fn();
    }};
    redisValidationFlight=probeRedisQueue({explicit:true,env,databaseId:id,budget}).then(result=>{
      redisValidation={...result,checkedAt:now()};
      console.log('Redis isolated capability validation:',result.status,result.cleanup||'not_requested',result.reason||result.metadata?.reason||result.status);
    }).catch(()=>{redisValidation={status:'blocked',durable:false,checkedAt:now()};})
      .finally(()=>{redisValidationFlight=null;});
    return redisValidationFlight;
  }
  let d1Validation={status:'not_run',eligible:false},d1ValidationFlight,lastD1Validation=null;
  function validateD1(metrics=[],manual=false){
    if(background.stopped())return;
    if(!query||d1ValidationFlight||!stores.d1.configured)return;
    const interval=manual?3600000:12*3600000;
    if(lastD1Validation!==null&&now()-lastD1Validation<interval)return;
    lastD1Validation=now();
    d1ValidationFlight=(async()=>{
      const analytics=await require('./cloud-worker-usage').workerUsage(env,{now});
      const result=await require('./cloudflare-preflight').preflight(env,{now,metrics:[...metrics,...(analytics.sample?[analytics.sample]:[])]});
      return {...result,workerAnalytics:analytics.status};
    })().then(result=>{
      d1Validation=result;
      console.log('D1 isolated metadata preflight:',result.status,result.token?.status,result.d1?.status,result.workers?.status,result.capacityStatus||'unconfirmed',result.plan||'unknown',result.billing?.status||'unavailable',result.deploymentPolicy?.status||'unconfirmed',result.dailyStatus||'unconfirmed',result.namespace?.status||'not_configured',result.workerAnalytics||'unavailable',result.billing?.credentialSource||'unknown',result.billing?.analyticsStatus||'not_requested');
    }).catch(()=>{d1Validation={status:'blocked',eligible:false,checkedAt:now()};})
      .finally(()=>{d1ValidationFlight=null;});
  }
  const shadowWitnessBudget=()=>{
    return stores.d1.witnessRowsReserveReady?.()===true;
  };
  const {createShadowRuntime,shadowAdvisory,createCheckpointOpportunity,MAX_TARGET_BATCHES_PER_RUN}=require('./cloud-shadow-runtime');
  const shadow=createShadowRuntime({enabled:shadowEnabled,target:shadowTarget,router:databaseRouter,now,
    budget:()=>validationReport.status==='verified'&&shadowWitnessBudget()&&tursoBudget(1,true),
    reserveBudget:count=>validationReport.status==='verified'&&shadowWitnessBudget()&&tursoBudget(count,true),sourceReady:()=>databaseRouter?.status()?.replication?.ready===true,log:(...args)=>console.log(...args)});
  let quietSealKey='',quietSealSince=null;
  function sourceQuiet(){
    const live=databaseRouter?.status()?.replication;
    if(!live?.ready){quietSealKey='';quietSealSince=null;return false;}
    const key=String(live.epoch)+':'+String(live.cursor);
    if(key!==quietSealKey||quietSealSince===null){quietSealKey=key;quietSealSince=now();return false;}
    return now()-quietSealSince>=120000;
  }
  const deferReplicaWork=()=>databaseRouter?.uncertain?.()===true||databaseRouter?.status()?.replication?.reason==='replica_unavailable';
  // Optional scheduling hint only: avoid starting any other maintenance
  // from a seal callback. A due archive keeps the existing timer path and
  // priority, without spending provider requests from this observer.
  const checkpointOpportunity=createCheckpointOpportunity({
    active:()=>background.active()&&shadowEnabled,
    current:proof=>databaseRouter?.isVerifiedCheckpointCurrent?.(proof)===true,
    schedule:fn=>background.timeout(fn,0),
    run:proof=>maintainShadow(proof)
  });
  let removeCheckpointObserver=null;
  async function maintainShadow(checkpointHint=null){
    if(background.stopped()||deferReplicaWork())return;
    if(isolatedTursoAdminActive()||secondaryArchiveFlight||appFlight||backupFlight)return;
    if(checkpointHint){
      if(!background.active()||databaseRouter?.isVerifiedCheckpointCurrent?.(checkpointHint)!==true||
        validationFlight||validationReport.status!=='verified'||shadow.status().phase==='unprovisioned'||
        primaryBackupDue()||secondaryArchiveReady())return;
    }else{
      // Give a due archive one bounded attempt before another optional
      // shadow copy. Its hourly retry floor leaves the next cycle available.
      if(ensureSecondaryArchive())return;
    }
    // The explicit deployment bootstrap gate expresses the owner's existing
    // authorization to make a copy. It never provisions a mixed schema and
    // never grants election rights. Live provider validation and quota reserve
    // remain mandatory for every attempt.
    await shadow.tick({quietSeal:sourceQuiet()});
    if(!checkpointHint&&!background.stopped()&&!deferReplicaWork()&&shadowBootstrap&&shadow.status().phase==='unprovisioned')await shadow.initialize();
  }
  const monitor=require('./cloud-monitor').monitor({env,crypt,stores,now,notify,usage});
  const replicas=['redis','kv','d1','turso'].map(k=>stores[k]).filter(s=>s.configured);
  const records=new Map(),locks=new Map();
  let hits=0,misses=0,recoveries=0,backupAt=0,backupFlight;
  let backupTarget='',lastAttempt=-Infinity;
  const backupCopies={Supabase:{status:'unknown'},Turso:{status:'unknown'}};
  let backupStatus=(portableArchive?portableArchiveConfigured:!!query)&&crypt&&(stores.supabase.configured||stores.turso.configured)?'scheduled':'not_configured';

  // Status is the already observed authority, not a fresh provider query.
  // Do not coerce an unsafe Number into an exact portable generation.
  const exactSequence=x=>typeof x==='string'?x:Number.isSafeInteger(x)?String(x):null;
  function portableReady(proof){
    try{
      if(!portableArchiveConfigured||databaseRouter.uncertain()!==false)return false;
      const s=databaseRouter.status(),r=s?.replication;
      return s?.witness==='verified'&&s?.database==='verified'&&r?.ready===true&&r.reason!=='replica_unavailable'&&
        (!proof||(s.primary===proof.provider&&exactSequence(r.epoch)===proof.epoch&&
          exactSequence(r.cursor)===proof.revision&&r.tables===proof.tables));
    }catch{return false;}
  }
  const portableBudget=()=>{try{return portableReady()&&portableArchiveSource.budget()===true;}catch{return false;}};
  async function confirmPortableArchive(proof){
    if(!portableReady(proof)||!portableBudget()||await portableArchiveSource.confirmCurrent(proof)!==true||!portableReady(proof))
      throw Error('Portable archive authority unconfirmed');
  }
  async function portableSnapshot(){
    if(!portableBudget())throw Error('Portable archive budget or authority unavailable');
    // Only the canonical exporter may produce bytes. In particular, never
    // accept arbitrary compressed bytes supplied by an injected adapter.
    const result=await require('./cloud-portable-backup').exportPortableBackup({
      budget:portableBudget,
      withSealedSource:cb=>portableArchiveSource.withSealedSource(async source=>{
        if(!source||typeof source.confirm!=='function'||!portableReady(source.proof)||!portableBudget())
          throw Error('Portable archive seal unconfirmed');
        return cb({...source,confirm:async proof=>portableReady(proof)&&portableBudget()&&
          await source.confirm(proof)===true&&portableReady(proof)});
      })
    });
    await confirmPortableArchive(result.proof);
    return result;
  }

  // Serialize primary operations per room. Forget the proof BEFORE a write,
  // including when the response is lost. Never queue or retry a Neon write.
  function serial(room,fn){
    const p=(locks.get(room)||Promise.resolve()).catch(()=>{}).then(fn);
    locks.set(room,p);
    return p.finally(()=>{if(locks.get(room)===p)locks.delete(room);});
  }
  async function replicate(room,r){
    if(background.stopped()||deferReplicaWork()||r.busy||records.get(room)!==r)return;
    r.busy=true;
    await Promise.all([...r.pending].map(async store=>{
      if(store.deferOptional||store.info().pressure==='critical')return;
      try{
        await store.access(r.id,r.value);
        if(await store.access(r.id)===r.value){store.verify();r.pending.delete(store);}
      }catch{/* bounded retry on the next maintenance pass */}
    }));
    r.busy=false;
  }
  function remember(room,data,at){
    if(!crypt||!replicas.length||!data.layout){records.delete(room);return;}
    const id=digest('layout:'+room);
    const raw=JSON.stringify(data),prev=records.get(room);
    if(prev?.hash===digest(raw)){prev.at=at;return;}
    const r={id,at,hash:digest(raw),value:crypt.seal(raw,id),pending:new Set(replicas)};
    if(records.size>=128)records.delete(records.keys().next().value);
    records.set(room,r);
    void replicate(room,r);
  }
  async function read(r,choices){
    // Never let a secondary consume the phone's entire request timeout.
    let timer;
    try{
      return await Promise.race([lookup(r,choices),new Promise(resolve=>{
        timer=setTimeout(resolve,Math.max(0,Math.min(1250,5000-(now()-r.at))));
      })]);
    }finally{clearTimeout(timer);}
  }
  async function lookup(r,choices){
    for(const store of [...choices].sort((a,b)=>{
      const cost=s=>{const i=s.info();return (i.pressure==='critical'?10000:i.pressure==='watch'?1000:0)+(i.latency||0);};
      return cost(a)-cost(b);
    })){
      if(store.deferOptional||r.pending.has(store)||store.info().pressure==='critical')continue;
      try{
        const value=await store.access(r.id);
        if(value!==r.value){r.pending.add(store);continue;}
        const raw=crypt.open(value,r.id).toString();
        if(digest(raw)===r.hash)return JSON.parse(raw);
      }catch{/* continue with another verified copy */}
    }
  }
  const layout={
    save:(room,input,expectedVersion)=>serial(room,async()=>{
      const layout=cleanLayout(input);
      records.delete(room);
      const at=now();
      const result=await primary.save(room,layout,expectedVersion);
      if(result?.outcome==='conflict')return result;
      remember(room,{layout,updated:result.updated},at);
      return result;
    }),
    load:room=>serial(room,async()=>{
      // A staged mutation may finish after its local response timeout.
      // Never cache an intermediate read or return an old replica in this
      // explicitly staged service: the actual legacy path is unchanged.
      if(typeof primary?.saveJournaled==='function'){records.delete(room);return primary.load(room);}
      const r=records.get(room);
      if(r&&now()>=r.at&&now()-r.at<5000){
        const cached=await read(r,[stores.redis,stores.kv]);
        if(cached&&now()>=r.at&&now()-r.at<5000){hits++;return cached;}
      }
      misses++;
      try{
        const at=now();
        const data=await primary.load(room);
        remember(room,data,at);
        return data;
      }catch(e){
        if(r&&now()>=r.at&&now()-r.at<5000){
          const verified=await read(r,replicas);
          if(verified&&now()>=r.at&&now()-r.at<5000){recoveries++;monitor.event("read_recovery","",false);return verified;}
        }
        throw e;
      }
    })
  };
  if(nativeLayoutReceipts!==null){
    if(!require('./cloud-native-layout-receipt').isNativeLayoutReceipts(nativeLayoutReceipts))throw Error('Native layout receipt adapter unavailable');
    layout.prepareNative=(room,verifyOwner)=>serial(room,()=>nativeLayoutReceipts.prepare(room,verifyOwner));
    layout.saveNative=(room,intent,verifyOwner)=>serial(room,async()=>{
      // Serialize with the existing load/save replica cache. Never let
      // a possibly committed native write serve a previous cached layout.
      records.delete(room);
      const at=now(),result=await nativeLayoutReceipts.apply(room,intent,{verifyOwner});
      if(result.committedNow)remember(room,{layout:result.layout,updated:result.updated},at);
      return {updated:result.updated,nativeReceipt:result.nativeReceipt};
    });
  }
  // Explicit staged service path only. Existing phone_layout callers still
  // use save(room,input). Invalidate verified replica cache before a staged
  // attempt and NEVER publish its non-ACK status as confirmed layout data.
  // A pending/failed staged attempt cannot fall back to a legacy write.
  if(typeof primary?.saveJournaled==='function')layout.saveJournaled=(room,input,request,context)=>serial(room,async()=>{
    const value=cleanLayout(input);
    records.delete(room);
    return primary.saveJournaled(room,value,request,context);
  });
  async function saveChunks(path,value){
    const store=stores.turso;
    const manifestKey=digest('archive-manifest:'+path);
    const old=await store.access(manifestKey);
    const bank=old?.startsWith('a:')?'b':'a';
    const chunks=[];
    for(let i=0;i<value.length;i+=393216)chunks.push(value.slice(i,i+393216));
    if(!chunks.length||chunks.length>36)throw Error('Archive limit');
    // Write the inactive bank first. A failed upload leaves the previous
    // manifest intact. The authenticated archive binds all parts to the slot.
    for(const [i,chunk] of chunks.entries()){
      const key=digest('archive:'+path+':'+bank+':'+i);
      await store.access(key,chunk);
      if(await store.access(key)!==chunk)throw Error('Archive mismatch');
    }
    const manifest=[bank,chunks.length,digest(value)].join(':');
    await store.access(manifestKey,manifest);
    if(await store.access(manifestKey)!==manifest)throw Error('Manifest mismatch');
    // Verify the published manifest AND every referenced chunk after publication.
    // A competing uploader or storage fault cannot be reported as a good copy.
    if(await readTurso(store,path)!==value)throw Error('Archive mismatch');
  }
  // Copy the already verified encrypted Supabase archive, not another
  // live application snapshot. The v2 path is independent of the legacy
  // alternating banks and never overwrites a newer authenticated generation.
  async function archiveCopy(path,slot){
    if(!archiveCopier||!tursoBudget(4,true))throw Error('Archive copy budget reserved');
    const result=await archiveCopier.copy(path);
    if(result.status!=='verified'||result.eligible!==false)throw Error('Archive copy unconfirmed');
    console.log('Verified secondary Turso archive:',result.parts,result.calls,result.deduplicated?'deduplicated':'copied','archive_bytes',result.bytes);
    return {status:'verified',at:now(),slot,lastVerifiedAt:now(),lastVerifiedSlot:slot,format:'v2',sourceSavedAt:result.savedAt,
      parts:result.parts,requests:result.calls,archiveBytes:result.bytes,deduplicated:result.deduplicated===true};
  }
  function secondaryArchiveReady(){
    if(background.stopped()||deferReplicaWork())return false;
    return secondaryArchiveDue({configured:!!archiveCopier,primary:backupCopies.Supabase,secondary:backupCopies.Turso,
      busy:!!(isolatedTursoAdminActive()||backupFlight||secondaryArchiveFlight||appFlight||shadow.status().busy),now:now(),lastAttempt:lastSecondaryArchive,
      budget:()=>tursoBudget(4,true)});
  }
  function ensureSecondaryArchive(){
    if(!secondaryArchiveReady())return;
    const slot=backupCopies.Supabase.slot;
    lastSecondaryArchive=now();
    const sourceAt=backupCopies.Supabase.at,path='snapshot-'+slot+'.gz.enc';
    secondaryArchiveFlight=archiveCopy(path,slot).then(result=>{
      backupCopies.Turso={...result,sourceAt};
      monitor.backupCopy('Turso','verified');
    }).catch(error=>{
      const reasons={'Archive copy budget reserved':'quota_reserved','Older source archive':'older_source',
        'Conflicting source archive':'source_conflict','Source archive changed':'source_changed','Archive digest mismatch':'integrity_unconfirmed',
        'Archive fence unconfirmed':'fence_unconfirmed','Missing verified backup source':'missing_source','Provider unavailable':'provider_unavailable',
        'Archive part unconfirmed':'part_unconfirmed','Archive publication unconfirmed':'publication_unconfirmed'};
      const failure=reasons[error?.message]||'verification_required';
      const {historicalSealReceipt,...previous}=backupCopies.Turso;
      backupCopies.Turso={...previous,status:'failed',at:now(),slot,reason:failure};
      monitor.backupCopy('Turso','failed');console.log('Secondary Turso archive: not verified',failure);
    })
      .finally(()=>{secondaryArchiveFlight=null;});
    return secondaryArchiveFlight;
  }
  function primaryBackupDue(manual=false){
    if(portableArchive&&!portableArchiveConfigured)return false;
    if(background.stopped()||deferReplicaWork())return false;
    if(isolatedTursoAdminActive()||backupStatus==='not_configured'||backupFlight||secondaryArchiveFlight||appFlight||shadow.status().busy||now()-lastAttempt<1800000)return false;
    if(!manual&&backupAt&&now()-backupAt<86400000&&(backupTarget==='Supabase'||!stores.supabase.configured||now()-backupAt<21600000))return false;
    return true;
  }
  function backup(manual=false){
    if(!primaryBackupDue(manual))return backupFlight;
    const usable=s=>s.configured&&!['budget_exhausted','cooldown'].includes(s.info().status);
    lastAttempt=now();
    if(!usable(stores.supabase)&&!usable(stores.turso)){
      backupStatus='failed';
      monitor.backup(backupStatus,'');
      return;
    }
    const previousBackupStatus=backupStatus;
    backupStatus='running';
    let stage='snapshot',deferred=false;
    backupFlight=(async()=>{
      const attemptedAt=now(),slot=String(Math.floor(attemptedAt/86400000)%7);
      const path='snapshot-'+slot+'.gz.enc';
      let bytes,portableProof,lineage,verifiedLineage=false;
      if(portableArchive){
        // Failure is terminal for this attempt. Never call the legacy standby
        // or PostgreSQL snapshot implementation on a portable path.
        const result=await portableSnapshot();bytes=result.compressed;portableProof=result.proof;
      }else{
        const standby=await databaseRouter?.standbySnapshot?.(snapshot,true).catch(()=>null);
        if(deferReplicaWork()){deferred=true;backupStatus=previousBackupStatus;return;}
        if(standby){
          // Older/test routers may still return the original Buffer.
          bytes=Buffer.isBuffer(standby)?standby:standby.bytes;lineage=standby.lineage;
        }else{
          // Already sealed current Supabase: the same two existing snapshot
          // SELECTs in one transaction. No extra provider work or election.
          // Dirty/otherwise ineligible state retains the ordinary backup path.
          const captured=await databaseRouter?.sealedOwnerArchiveSnapshot?.(snapshot);
          if(captured){bytes=captured.bytes;lineage=captured.lineage;}
          else bytes=await snapshot(query);
        }
        if(lineage)bytes=(await require('./cloud-archive-lineage').attach(bytes,lineage)).compressed;
      }
      if(deferReplicaWork()){deferred=true;backupStatus=previousBackupStatus;return;}
      stage='encryption';
      const value=crypt.seal(bytes,path);
      // Check recoverability before a rotating slot can be overwritten.
      stage='restore';
      const verified=await recoverWithLineage(crypt,path,value);
      // This verifies metadata on the same ciphertext being uploaded, not
      // current authority, a journal entry, or a provider promotion point.
      verifiedLineage=!!verified.lineage;
      if(deferReplicaWork()){deferred=true;backupStatus=previousBackupStatus;return;}
      stage='supabase_upload';
      const copy=async(name,write)=>{
        try{
          await write();
          backupCopies[name]={status:'verified',at:attemptedAt,slot,lastVerifiedAt:attemptedAt,lastVerifiedSlot:slot,...(verifiedLineage?{historicalSealReceipt:true}:{})};
          monitor.backupCopy(name,'verified');
          return true;
        }catch{
          // Receipt status is for this verified copy, never an earlier slot.
          const {historicalSealReceipt,...previous}=backupCopies[name];
          backupCopies[name]={...previous,status:'failed',at:attemptedAt,slot};
          monitor.backupCopy(name,'failed');
          return false;
        }
      };
      // Reconfirm the exact portable seal after crypto/decompression and
      // immediately before initiating a destination write. Archives remain
      // historical data, never election evidence.
      let primaryOK=false;
      if(usable(stores.supabase)){
        if(portableArchive)await confirmPortableArchive(portableProof);
        primaryOK=await copy('Supabase',()=>stores.supabase.save(path,value));
      }
      // Only use extra backup capacity when verified provider telemetry and
      // the local request budget both leave reserve. This is never a writer
      // election or a proof that a backup can become primary.
      const chunks=Math.ceil(value.length/393216),tursoInfo=stores.turso.info();
      const reserve=Math.ceil((tursoInfo.limit||0)*.25);
      const extraCapacity=stores.turso.providerPressure?.()==='normal'&&tursoInfo.pressure==='normal'&&
        Number.isFinite(tursoInfo.limit)&&Number.isFinite(tursoInfo.used)&&
        tursoInfo.limit-tursoInfo.used>=3*chunks+5+reserve;
      stage='turso_upload';
      let secondaryOK=false;
      if(!deferReplicaWork()&&usable(stores.turso)&&(!primaryOK||extraCapacity)){
        // A verified primary archive schedules v2 via ensureSecondaryArchive
        // after the shadow and isolated probe are idle. Avoid competing
        // reserve consumption during an ordinary backup. Preserve the
        // existing legacy fallback when the primary archive is unavailable.
        if(!(primaryOK&&archiveCopier)){
          let current=true;
          if(portableArchive)try{await confirmPortableArchive(portableProof);}catch{current=false;}
          // A later authority change may defer the redundant copy but cannot
          // invalidate a successful encrypted historical readback.
          if(current)secondaryOK=await copy('Turso',()=>saveChunks(path,value));
        }
      }
      if(!primaryOK&&!secondaryOK)throw Error('Backup unavailable');
      backupTarget=primaryOK?'Supabase':'Turso';
      // A secondary failure does not erase a successful verified primary copy.
      // Its separate status remains visible, including older verified copies.
      backupAt=now();backupStatus='verified';
      if(verifiedLineage)console.log('Historical archive seal receipt: retained',backupTarget);
    })().catch(e=>{backupStatus='failed';console.warn('Encrypted cloud snapshot stage:',stage,['Snapshot size','Missing schema','Archive mismatch','Manifest mismatch','Archive limit','Neon database request failed'].includes(e.message)?e.message:'unavailable');}).finally(()=>{if(!deferred){monitor.backup(backupStatus,backupStatus==='verified'?backupTarget:'');console.log('Encrypted cloud snapshot:',backupStatus,backupTarget);}backupFlight=null;});
    return backupFlight;
  }
  let lastCheck=-Infinity;
  async function verify(){
    if(background.stopped()||deferReplicaWork()||isolatedTursoAdminActive()||!crypt||now()-lastCheck<1800000)return;
    lastCheck=now();
    const id=digest('ytmr-replica-check-v1');
    const value=crypt.seal(crypto.randomBytes(32),id);
    const results=await Promise.all(replicas.map(async s=>{
      const name=s.info().name;
      if(s.deferOptional||s.info().pressure==='critical')return [name,'deferred'];
      try{
        await s.access(id,value);
        if(await s.access(id)===value){s.verify();return [name,'verified'];}
        return [name,'readback_pending'];
      }catch{return [name,'unavailable'];}
    }));
    console.log('Cloud replica verification:',JSON.stringify(Object.fromEntries(results)));
  }
  function start(){
    if(!query||!background.begin())return;
    if(shadowEnabled&&typeof databaseRouter?.observeVerifiedCheckpoint==='function'){
      try{removeCheckpointObserver=databaseRouter.observeVerifiedCheckpoint(checkpointOpportunity.notify);}catch{/* optional scheduling hint */}
    }
    const tick=()=>{
      for(const [room,r] of records){
        if(now()-r.at>=3600000)records.delete(room);
        else if(r.pending.size)void replicate(room,r);
      }
    };
    void monitor.init().then(async()=>{
      if(!background.active())return;
      const latest=monitor.view().backups[0];
      if(backupStatus!=='scheduled'||latest?.status!=='verified'||latest.target!=='Supabase'||
        latest.at>now()||now()-latest.at>=86400000||!env.SUPABASE_BACKUP_DATABASE_URL)return;
      // A restart may reuse a recent backup only after authenticating and
      // decompressing the stored bytes with the current key.
      const slot=String(Math.floor(latest.at/86400000)%7);
      const restored=await stores.supabase.meter(()=>require('./cloud-recovery').verifySlot('supabase',slot,env,{withLineage:true}));
      if(!background.active()||backupStatus!=='scheduled')return;
      backupAt=latest.at;backupTarget=latest.target;backupStatus='verified';
      backupCopies.Supabase={status:'verified',at:latest.at,slot,lastVerifiedAt:latest.at,lastVerifiedSlot:slot,...(restored?.lineage?{historicalSealReceipt:true}:{})};
      console.log('Encrypted cloud snapshot: verified Supabase readback');
    }).catch(()=>{/* A missing or invalid archive leaves the scheduled backup due. */}).finally(()=>{
      if(!background.active())return;
      void usage.refresh(!optionalActivity()).then(()=>background.active()&&optionalActivity()?sample():null).then(result=>{
        if(!background.active()||!result)return;const {providers}=result;
        // Capability audit only. Never log credentials, resource IDs, amounts or API payloads.
        console.log('Cloud usage sources:',JSON.stringify(providers.map(p=>[
          p.name,p.diagnostic,p.metrics.filter(m=>m.used!=null).map(m=>
            m.key+'='+m.source+(m.scope?'/'+m.scope:'')+(m.limitSource==='provider'?'/limit':'')),
          p.computeState||'',!!p.lastIdleAt,p.metrics.some(m=>m.resetAt),
          ...(p.name==='Supabase'&&p.managementDenial?[p.managementDenial]:[])
        ])));
      }).catch(()=>{});
      background.interval(()=>void usage.refresh(!optionalActivity()).then(()=>background.active()&&optionalActivity()?sample():null).catch(()=>{}),60000);
    });
    background.interval(tick,60000);
    background.interval(backup,3600000);
    background.interval(()=>void maintainShadow(),3600000);
    background.timeout(backup,30000);
    background.timeout(()=>{if(optionalActivity())void verify();},15000);
  }
  async function report(action){
    if(background.stopped())throw Error('Cloud background work stopped');
    if(action==='sync')void Promise.resolve(databaseRouter?.tick(true)).then(()=>background.stopped()||deferReplicaWork()?null:shadow.sync()).catch(()=>{});
    if(action==='shadow_initialize'&&!deferReplicaWork()&&!databaseRouter?.uncertain())void shadow.initialize();
    if(action==='verify'&&!deferReplicaWork()){void verify();void validateTurso(true);void validateRedis(true);void validateD1([],true);void validateTursoPlan(true);}
    // Explicit owner verify only. No provider request without separately configured evidence.
    if(action==='verify'&&query&&!deferReplicaWork())void nativeEvidence.refresh().catch(()=>{});
    if(action==='backup')void backup(true);
    if(action==='verify')void usage.refresh().catch(()=>{});
    return sample();
  }
  async function sample(){
    if(background.stopped())throw Error('Cloud background work stopped');
    const checks=await probes.probe();
    if(background.stopped())throw Error('Cloud background work stopped');
    const health=databaseRouter?null:await serviceHealth.probe();
    if(background.stopped())throw Error('Cloud background work stopped');
    const snapshot=databaseRouter?.status();
    // A backup API probe and a live PostgreSQL transaction may use different
    // endpoints. Keep each observation's own clock and age out both success
    // and failure without issuing another probe or changing the real router.
    const observed=now();
    const fresh=at=>Number.isSafeInteger(at)&&at>0&&at<=observed&&observed-at<2*3600000;
    const routing=snapshot&&{...snapshot,health:{...snapshot.health}};
    if(routing?.healthAt)for(const key of Object.keys(routing.health)){
      if(!fresh(routing.healthAt[key]))routing.health[key]='pending';
    }
    const providers=Object.entries(stores).map(([name,s])=>{
      const info=s.info(name==='neon'?health?.neon.status:checks.providers[name]);
      if(routing&&['neon','supabase'].includes(name)){
        info.role=info.name===routing.primary?'Primary database':'PostgreSQL replica';
        if(name==='supabase')info.role+=' · Encrypted snapshots';
        info.healthObservedAt=fresh(routing.healthAt?.[info.name])?routing.healthAt[info.name]:null;
        info.status=routing.health[info.name]||'pending';
      }else if(name!=='neon'){
        info.healthObservedAt=fresh(checks.at)&&!['pending','not_configured'].includes(checks.providers[name])&&
          checks.providers[name]?checks.at:null;
        if(!info.healthObservedAt&&!['not_configured','disabled'].includes(info.status))info.status='pending';
      }
      if(name==='d1'&&routing)info.role='Writer election · Layout replica';
      return usage.describe(name,info);
    });
    // Provider pressure is refreshed by describe() first. No requests are
    // sent when the observed budget is unknown or reserved.
    if(query&&!deferReplicaWork()){void validateTurso();void validateRedis();void validateTursoPlan();void ensureSecondaryArchive();if(validationReport.status==='verified')void maintainShadow();void validateTursoApplication();void validateD1(providers.find(p=>p.name==='Cloudflare D1')?.metrics||[]);}
    const shadowReport={...shadow.status(),automaticBootstrap:shadowBootstrap};
    const liveCheckpoint=routing?.replication;
    // Observe the same in-memory gates as maintainShadow / shadow.tick. Do
    // not invoke maintainShadow, sourceQuiet, ensureSecondaryArchive, a
    // provider probe, or any new maintenance from this status calculation.
    const observedAt=now();
    try{
      shadowReport.advisory=shadowAdvisory({shadow:shadowReport,now:observedAt,stopped:background.stopped(),
        authorityVerified:!!routing&&databaseRouter?.uncertain?.()===false,
        replicaUnavailable:liveCheckpoint?.reason==='replica_unavailable',
        priority:isolatedTursoAdminActive()?'maintenance_priority':secondaryArchiveFlight?'archive_priority':appFlight?'application_validation_priority':backupFlight?'backup_priority':null,
        qualification:validationReport.status,qualificationBusy:!!validationFlight,
        witnessReserve:shadowEnabled&&shadowWitnessBudget(),targetReserve:shadowEnabled&&tursoBudget(MAX_TARGET_BATCHES_PER_RUN,true),
        sourceSealed:liveCheckpoint?.ready===true,automaticBootstrap:shadowBootstrap,
        quietSeal:liveCheckpoint?.ready===true&&quietSealKey===String(liveCheckpoint.epoch)+':'+String(liveCheckpoint.cursor)&&quietSealSince!==null&&observedAt-quietSealSince>=120000});
    }catch{shadowReport.advisory=shadowAdvisory({now:observedAt});}
    if(shadowReport.checkpoint)shadowReport.stale=shadowReport.sourceAdvanced||!liveCheckpoint?.ready||String(liveCheckpoint.epoch)!==shadowReport.checkpoint.epoch||String(liveCheckpoint.cursor)!==shadowReport.checkpoint.cursor;
    const pending=[...records.values()].reduce((n,r)=>n+r.pending.size,0);
    monitor.inspect(providers,routing,shadowReport);
    return {...monitor.view(),resilience:{...require('./cloud-resilience').resilience(routing,shadowReport),shadow:shadowReport,nativeQualification:nativeEvidence.view(),providerValidation:{D1:{...d1Validation,...(d1ValidationFlight?{status:'running'}:{})},Turso:{...validationReport,...(validationFlight?{status:'running'}:{}),isolatedPreflight:{...isolatedPreflight,...(planFlight?{status:'running'}:{})},isolatedApplication:{...isolatedApplication,...(appFlight?{status:'running'}:{})}},Redis:{...redisValidation,...(redisValidationFlight?{status:'running'}:{})}}},sampledAt:now(),providers,hits,misses,recoveries,pending,backupAt,backupTarget,backupStatus,backupCopies:structuredClone(backupCopies),nextBackup:lastAttempt+1800000,nextCheck:lastCheck+1800000,primary:query?'Neon':'Local',checkedAt:checks.at,...routing};
  }
  function stopBackground(){
    checkpointOpportunity.stop();
    try{if(typeof removeCheckpointObserver==='function')removeCheckpointObserver();}catch{/* optional scheduling hint */}
    removeCheckpointObserver=null;background.stop();
  }
  // Private explicit maintenance only; never scheduled by backup/report or
  // selected by a public request. Existing rotating backup flow unchanged.
  const nativeReceiptHistory=portableArchive?null:require('./cloud-native-receipt-history-preservation').createLegacyReceiptHistoryPreserver({
    router:databaseRouter,store:stores.supabase,receiptKey:env.YTMR_NATIVE_ALERT_RECEIPT_KEY,
    available:()=>!background.stopped()&&!deferReplicaWork()&&!isolatedTursoAdminActive()&&!backupFlight&&!secondaryArchiveFlight&&!appFlight&&!validationFlight&&!planFlight});
  return {layout,report,start,stopBackground,backup,...(nativeReceiptHistory?{preserveNativeReceiptHistory:(names,verifyOwner)=>nativeReceiptHistory.preserve(names,verifyOwner)}:{}),runIsolatedTursoV2:()=>v2Admin.run(),runIsolatedTursoConfigV3:()=>configV3Admin.run(),runIsolatedTursoSizeV4:()=>sizeV4Admin.run(),refreshRecovery:()=>background.stopped()?Promise.resolve():usage.refresh(true),recoveryQuota:()=>usage.recoveryQuota(),recoveryMeasurements:()=>usage.recoveryMeasurements(),prepare:()=>primary.init()};
}
module.exports={createManager,codec,snapshot,secondaryArchiveDue};
