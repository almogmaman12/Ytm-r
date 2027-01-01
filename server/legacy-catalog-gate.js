'use strict';
// Cold, fixed read-only metadata observation before allowing the genuine
// older single-database path. These names are reserved writer fences in the
// repository (cloud-postgres.js and cloud-sqlite-fence.js), not cache, backup,
// telemetry, or D1 witness adjuncts. Never inspect rows, secrets or schemas
// from arbitrary application tables. A clear result is point-in-time evidence,
// not an authorization for future migrations or a replacement for an explicit
// sticky CLOUD_REQUIRE_ROUTER=1 deployment marker.
const SQL=`SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pg_catalog.pg_class WHERE relname IN ('ytmr_writer_guard','ytmr_portable_writer_guard_v1','ytmr_portable_writer_ticket_v1'))
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE proname='ytmr_guard_write')
  OR EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname='ytmr_fence')
  THEN 'guard_present' ELSE 'clear' END AS status`;
function createLegacyCatalogGate(raw,{timeoutMs=16000}={}){
  if(typeof raw!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('Invalid legacy catalog gate');
  let state='pending',flight=null;
  const code=()=>state==='guard_present'?'LEGACY_AUTHORITY_PRESENT':'LEGACY_CATALOG_UNCONFIRMED';
  const blocked=()=>Object.assign(Error('Legacy database authority unconfirmed'),{code:code()});
  function status(){return state==='pending'||state==='clear'?null:{witness:'uncertain',database:'uncertain',phase:'degraded',failure:{code:code(),stage:'startup'},
    health:{Neon:'unavailable',Supabase:'unavailable'},history:[],primary:null,replication:{ready:false,state:'blocked',reason:'legacy_authority_unconfirmed'}};}
  function verify(){
    if(state==='clear')return Promise.resolve(true);
    if(state==='guard_present')return Promise.reject(blocked());
    if(flight)return flight.outcome;
    const current={};let timer;
    const read=Promise.resolve().then(()=>raw(SQL,[]));
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Legacy catalog timeout')),timeoutMs);});
    current.outcome=Promise.race([read,deadline]).then(rows=>{
      const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
      if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==1||!Object.hasOwn(row,'status')||!['clear','guard_present'].includes(row.status))throw blocked();
      if(row.status==='guard_present'){state='guard_present';throw blocked();}
      state='clear';return true;
    }).catch(()=>{if(state!=='guard_present')state='unconfirmed';throw blocked();}).finally(()=>clearTimeout(timer));
    flight=current;
    // A local deadline is not transport cancellation. No concurrent metadata
    // dispatch until the original read actually settles; a late reply from a
    // timed-out read can never establish the clear state.
    void Promise.allSettled([read,current.outcome]).then(()=>{if(flight===current)flight=null;});
    return current.outcome;
  }
  return Object.freeze({verify,status,query:async(sql,params=[])=>{if(state!=='clear')throw blocked();return raw(sql,params);}});
}
module.exports={createLegacyCatalogGate};
