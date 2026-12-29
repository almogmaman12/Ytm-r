'use strict';
// Read authority status without issuing SQL. An optional active health probe
// must dispatch through the currently verified provider and exact generation.
const providers=new Set(['Neon','Supabase','Cloudflare D1','Turso']);
function authority(status){
  const provider=providers.has(status?.primary)?status.primary:null;
  const epoch=status?.replication?.epoch;
  const validEpoch=(typeof epoch==='string'&&/^[1-9]\d{0,18}$/.test(epoch)&&BigInt(epoch)<=9223372036854775807n)||
    (Number.isSafeInteger(epoch)&&epoch>0);
  const verified=provider!==null&&validEpoch&&status.witness==='verified'&&status.database==='verified';
  return {provider,epoch:validEpoch?String(epoch):null,verified,phase:verified?'verified':provider?'unavailable':'pending'};
}
function createPortableServiceHealth({authorityStatus,probeCurrent,mayProbe=()=>false,
  fetchImpl=globalThis.fetch,now=Date.now}={}){
  if(typeof authorityStatus!=='function'||typeof mayProbe!=='function'||
    (probeCurrent!==undefined&&typeof probeCurrent!=='function'))throw Error('Health authority required');
  let cache=null,flight=null;
  const same=(x,y)=>x.verified===y.verified&&x.provider===y.provider&&x.epoch===y.epoch;
  const observe=async()=>{try{return authority(await authorityStatus());}catch{return authority(null);}};
  const unconfirmed=state=>({provider:state.provider,status:'unconfirmed',latency:null,source:'authority'});
  const frozen=result=>Object.freeze({...result,database:Object.freeze(result.database),release:Object.freeze(result.release)});
  async function probe(){
    const selected=await observe(),age=cache?now()-cache.checkedAt:NaN;
    if(cache&&age>=0&&age<60000&&same(cache.authority,selected))return cache.result;
    if(flight){
      const existing=flight,result=await existing.promise,latest=await observe();
      // In-flight coalescing is generation-aware. Do not display a previous
      // provider's successful probe after the new caller observed a new owner.
      // Also never race a second database probe just to refresh diagnostics.
      if(!same(existing.selected,selected)||!same(latest,selected))return frozen({...result,checkedAt:now(),database:unconfirmed(latest)});
      return result;
    }
    const current={selected,promise:null};flight=current;
    current.promise=(async()=>{
      const start=now();
      let database={provider:selected.provider,status:selected.phase,latency:null,source:'authority'};
      if(selected.verified&&probeCurrent&&mayProbe(selected)===true){
        try{
          // Only an exact, fresh acknowledgement is accepted. The transport
          // owns timing/cancellation, and must verify its fence before reading.
          const result=await probeCurrent(Object.freeze({provider:selected.provider,epoch:selected.epoch}));
          const actual=await observe();
          if(result?.provider===selected.provider&&result?.epoch===selected.epoch&&result?.ok===true&&same(actual,selected))
            database={provider:selected.provider,status:'connected',latency:Math.max(0,now()-start),source:'probe'};
          else database=unconfirmed(actual);
        }catch{database={provider:selected.provider,status:'unavailable',latency:null,source:'probe'};}
      }
      const releaseStart=now();let release;
      try{
        const r=await fetchImpl('https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension-release.json',
          {method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});
        release={status:r.status===200||[301,302,303,307,308].includes(r.status)?'reachable':r.status===429?'rate_limited':'unavailable',latency:Math.max(0,now()-releaseStart)};
      }catch{release={status:'unavailable',latency:null};}
      const latest=await observe();
      if(!same(latest,selected))database=unconfirmed(latest);
      const result=frozen({checkedAt:now(),database,release});
      // Do not cache a result captured across an ownership transition.
      if(same(latest,selected))cache={checkedAt:result.checkedAt,authority:selected,result};
      return result;
    })().finally(()=>{if(flight===current)flight=null;});
    return current.promise;
  }
  return Object.freeze({probe});
}
module.exports={createPortableServiceHealth};
