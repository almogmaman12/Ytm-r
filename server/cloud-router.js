'use strict';
const {ledger,transition,NEXT}=require('./cloud-ledger');
const {endpoint,poolFor,guard,verify,copy}=require('./cloud-postgres');
const rawTypes={getTypeParser:()=>v=>v};
const readOnly=sql=>/^\s*SELECT\b/i.test(sql)&&!/(\bINTO\b|\bFOR\s+UPDATE\b|;)/i.test(sql);
function router({witness,db,stores,now=Date.now,log=console.log}){
  let state,tail=Promise.resolve(),syncing=false,reason='',lastSync=0,lastHealth=0,lastAudit=0;
  let pendingSince=0,healthySince=0,reads=0,lastWork=0,failures=0,nextRetry=0;
  const health={Neon:'pending',Supabase:'pending'};
  const initialized=new Set();
  let standbyAudit;
  function serial(fn){
    const p=tail.then(fn);
    tail=p.catch(()=>{});
    return p;
  }
  async function prepare(name){
    if(!initialized.has(name)){await db[name].init();initialized.add(name);}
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
  function status(){
    const target=NEXT[state?.source],ready=!!state?.ready&&!reason&&!syncing;
    return {primary:state?.source,health:{...health},history:state?.history||[],
      replication:{source:state?.source,target,ready,reason,
        state:syncing?'syncing':reason?'blocked':ready?'ready':'dirty',
        epoch:state?.epoch,cursor:state?.cursor,verifiedAt:state?.verifiedAt,tables:state?.tables,
        lagMs:ready?0:pendingSince?Math.max(0,now()-pendingSince):null}};
  }
  async function init(){
    state=await witness.init();
    try{await prepare(state.source);}
    catch(e){
      if(!state.ready)throw e;
      await switchTo(NEXT[state.source],'source_unavailable');
    }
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
    await prepare(name);
    await db[name].transaction(async q=>{
      const row=await guard(q);
      if(!matches(row,prior)||row.phase!=='standby')throw Error('Standby mismatch');
      try{await verify(q,prior);}catch(e){reason='verification_failed';throw e;}
      // A telemetry refresh can land during verification. Recheck before the CAS.
      if(why!=='source_unavailable'&&!canRouteTo(name))return;
      if(why==='provider_quota'&&providerPressure(prior.source)!=='critical')return;
      if(why==='quota_pressure'&&pressure(prior.source)!=='critical')return;
      const next=transition(prior,name,why,now());
      if(why==='provider_quota'&&prior.source==='Neon')next.neonQuotaHoldAt=next.history[0].at;
      if(name==='Neon')delete next.neonQuotaHoldAt;
      state=await witness.cas(prior,next);
      await activate(q,row,state,true);
    });
    if(state===prior)return;
    pendingSince=now();healthySince=0;reason='';
    log('Cloud ownership changed:',name,state.epoch,why);
  }
  async function execute(sql,params){
    const read=readOnly(sql);
    let sent=false;
    for(let attempt=0;attempt<2;attempt++){
      const current=state;
      // Only identical sealed generations may serve reads outside the owner.
      const balance=!reason&&read&&/\bFROM\s+ytmr_[a-z0-9_]+_v[0-9]+\b/i.test(sql)&&!/(pg_|to_regclass|current_schema)/i.test(sql)&&current.ready&&!attempt&&health[NEXT[current.source]]==='connected'&&
        canRouteTo(NEXT[current.source])&&(pressure(current.source)!=='normal'||(current.source==='Neon'&&now()-lastWork>=240000)||++reads%3===0);
      const name=balance?NEXT[current.source]:current.source;
      // Sparse, sealed reads can stay on the standby without extending the
      // Neon activity window. A failed standby check retries the owner.
      if(name==='Neon')lastWork=now();
      try{
        await prepare(name);
        return await db[name].transaction(async(q,c)=>{
          const row=await guard(q);
          if(current.ready){
            if(!matches(row,current)||row.phase!==(balance?'standby':'frozen'))throw Error('Fenced');
            if(read){
              if(balance&&now()-current.verifiedAt>=1800000&&
                (standbyAudit?.epoch!==current.epoch||now()-standbyAudit.at>=1800000)){
                await verifyStandby(q,current);
                standbyAudit={epoch:current.epoch,at:now()};
              }
              const live=await witness.load();
              if(!live.ready||live.epoch!==current.epoch||live.digest!==current.digest)throw Error('Stale generation');
            }else{
              await verify(q,current);
              state=await witness.cas(current,transition(current,name,'write_pending',now()));
              pendingSince=now();
              await activate(q,row,state,true);
            }
          }else await activate(q,row,current);
          if(!read)await q("SELECT set_config('ytmr.writer_epoch',$1,true)",[String(state.epoch)]);
          sent=true;
          const result=await c.query({text:sql,values:params,types:rawTypes});
          health[name]='connected';
          return result.rows;
        });
      }catch(e){
        if(sent||attempt)throw e; // never replay a possibly committed statement
        state=await witness.load();
        if(balance||state.epoch!==current.epoch||state.ready!==current.ready)continue;
        if(!state.ready){reason='write_pending';throw e;}
        // Only promote after an independent failed primary check. A local
        // verification or witness error cannot initiate a switch.
        if(await probe(name)){reason='verification_failed';throw e;}
        await switchTo(NEXT[name],'source_unavailable');
      }
    }
  }
  async function probe(name){
    try{
      await prepare(name);
      await db[name].transaction(async q=>{await q('SELECT 1');});
      health[name]='connected';return true;
    }catch{health[name]='unavailable';return false;}
  }
  async function synchronize(){
    const old=state,source=old.source,target=NEXT[source];
    await prepare(target);
    const stats={};
    const proof=await db[source].transaction(async q=>{
      let r=await guard(q);
      if(r.epoch===old.epoch-1){await activate(q,r,old);r=await guard(q);}
      if(r.epoch!==old.epoch||!['active','frozen'].includes(r.phase))throw Error('Source fenced');
      const evidence=await db[target].transaction(async t=>{
        const other=await guard(t);
        if(other.epoch>old.epoch||other.phase==='active')throw Error('Target is not fenced');
        return copy(q,t,old.epoch,r.revision,target==='Supabase',stats);
      });
      await q("UPDATE ytmr_writer_guard SET phase='frozen',digest=$1 WHERE id=1",[evidence.digest]);
      return evidence;
    });
    // Both PostgreSQL commits must be acknowledged before readiness is published.
    state=await witness.cas(old,{...old,...proof,ready:true,verifiedAt:now()});
    pendingSince=0;reason='';
    log('Cloud checkpoint verified:',state.epoch,state.tables,'incremental',stats.incremental,'full',stats.full);
  }
  async function tick(force=false){
    if(syncing||!state||now()-lastSync<10000)return;
    if(!force){
      if(now()<nextRetry)return;
      const quiet=now()-lastWork>240000;
      // A sealed, idle primary can scale to zero. Foreground requests still
      // check the witness and probe immediately on failure. Keep a shorter
      // recovery cadence while Supabase is serving writes.
      const interval=state.source==='Supabase'?(canRouteTo('Neon')?300000:1800000):quiet?21600000:900000;
      const redistribute=pressure(state.source)==='critical'&&canRouteTo(NEXT[state.source]);
      if(state.ready&&!reason&&!redistribute&&now()-lastHealth<interval)return;
    }
    syncing=true;lastSync=now();
    try{
      await serial(async()=>{
        state=await witness.load();
        const name=state.source,other=NEXT[name];
        // A normal checkpoint already contacts both databases. Only probe
        // separately for scheduled health checks or to diagnose a failure.
        const copying=!state.ready&&!reason;
        if(copying){
          await synchronize();
          health[name]=health[other]='connected';lastHealth=now();
          healthySince||=now();
        }
        const [up,available]=copying?
          [true,true]:await Promise.all([probe(name),probe(other)]);
        lastHealth=now();
        if(!up){
          healthySince=0;
          if(state.ready&&available)await switchTo(other,'source_unavailable');
          else reason='source_unavailable';
          return;
        }

        if(!available){healthySince=0;reason='replica_unavailable';return;}
        healthySince||=now();
        if(!state.ready)await synchronize();
        else if(!copying&&(force||reason||now()-Math.max(state.verifiedAt,lastAudit)>=1800000)){
          await audit();
          lastAudit=now();
        }
        reason='';
        if(pressure(name)==='critical'&&canRouteTo(other)){
          await switchTo(other,name==='Neon'&&providerPressure(name)==='critical'?'provider_quota':'quota_pressure');
        }else if(name==='Supabase'&&canRouteTo('Neon')&&now()-healthySince>=300000){
          await switchTo('Neon','recovered');
        }
      });
    }catch(e){
      reason='verification_failed';
      const code=/^[A-Z0-9_]{4,30}$/.test(e.code||'')?e.code:'blocked';
      const detail=['Source fenced','Target is not fenced','Unsupported schema','Schema mismatch','Verification failed','Missing original table','Copy limit','Lost ownership race'].includes(e.message)?e.message:'check';
      log('Cloud checkpoint blocked:',code,detail);
    }finally{
      if(reason){failures++;nextRetry=now()+Math.min(900000,30000*2**Math.min(failures-1,5));}
      else{failures=0;nextRetry=0;}
      syncing=false;
    }
  }
  // Read a backup from a sealed standby while holding its database fence.
  // Recheck the witness after the export. If ownership changed, discard it.
  async function standbySnapshot(exporter){
    return serial(async()=>{
      const prior=state;
      if(!prior?.ready||reason||prior.source!=='Neon'||pressure('Supabase')==='critical')return null;
      return db.Supabase.transaction(async q=>{
        const row=await guard(q);
        if(row.phase!=='standby'||!matches(row,prior))return null;
        await verifyStandby(q,prior);
        const bytes=await exporter(q);
        const current=await witness.load();
        if(!current.ready||current.epoch!==prior.epoch||current.digest!==prior.digest)return null;
        return bytes;
      });
    });
  }
  function start(){
    setTimeout(()=>void tick(true),12000).unref();
    setInterval(()=>void tick(),30000).unref();
  }
  return {init,start,status,tick,standbySnapshot,query:(sql,p=[])=>serial(()=>execute(sql,p))};
}
function createRouter(env,stores){
  if(!env.DATABASE_URL||!env.SUPABASE_REPLICA_DATABASE_URL)return null;
  const observe=(name,ms)=>stores[name]?.observe?.(ms);
  return router({stores,witness:ledger(env,observe,stores.d1.track),db:Object.fromEntries(
    Object.keys(NEXT).map(name=>[name,endpoint(name,poolFor(name,env),observe,stores[name.toLowerCase()])]))});
}
module.exports={router,createRouter};
