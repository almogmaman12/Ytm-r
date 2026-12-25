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
  async function probe(){
    const selected=authority(await authorityStatus());
    if(cache&&now()-cache.checkedAt<60000&&same(cache.authority,selected))return cache.result;
    if(flight)return flight;
    flight=(async()=>{
      const start=now();
      let database={provider:selected.provider,status:selected.phase,latency:null,source:'authority'};
      if(selected.verified&&probeCurrent&&mayProbe(selected)===true){
        try{
          // Only an exact, fresh acknowledgement is accepted. The transport
          // owns timing/cancellation, and must verify its fence before reading.
          const result=await probeCurrent(Object.freeze({provider:selected.provider,epoch:selected.epoch}));
          const actual=authority(await authorityStatus());
          if(result?.provider===selected.provider&&result?.epoch===selected.epoch&&result?.ok===true&&same(actual,selected))
            database={provider:selected.provider,status:'connected',latency:Math.max(0,now()-start),source:'probe'};
          else database={provider:actual.provider,status:'unconfirmed',latency:null,source:'authority'};
        }catch{database={provider:selected.provider,status:'unavailable',latency:null,source:'probe'};}
      }
      const releaseStart=now();let release;
      try{
        const r=await fetchImpl('https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension-release.json',
          {method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});
        release={status:r.status===200||[301,302,303,307,308].includes(r.status)?'reachable':r.status===429?'rate_limited':'unavailable',latency:Math.max(0,now()-releaseStart)};
      }catch{release={status:'unavailable',latency:null};}
      const latest=authority(await authorityStatus());
      if(!same(latest,selected))database={provider:latest.provider,status:'unconfirmed',latency:null,source:'authority'};
      const result={checkedAt:now(),database,release};
      // Do not cache a result captured across an ownership transition.
      if(same(latest,selected))cache={checkedAt:result.checkedAt,authority:selected,result};
      return result;
    })().finally(()=>{flight=null;});
    return flight;
  }
  return Object.freeze({probe});
}
module.exports={createPortableServiceHealth};
