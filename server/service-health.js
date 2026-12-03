'use strict';
function createServiceHealth(query,{fetchImpl=globalThis.fetch,now=Date.now}={}){
  let cache=null,flight=null;
  async function probe(){
    if(cache&&now()-cache.checkedAt<60000)return cache;
    if(flight)return flight;
    flight=(async()=>{
      const db=async()=>{if(!query)return {status:'not_configured',latency:null};const start=now();try{await query('SELECT 1 AS ok');return {status:'connected',latency:now()-start};}catch{return {status:'unavailable',latency:null};}};
      const github=async()=>{const start=now();try{
        const response=await fetchImpl('https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension-release.json',{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});
        return {status:response.status===200||[301,302,303,307,308].includes(response.status)?'reachable':response.status===429?'rate_limited':'unavailable',latency:now()-start};
      }catch{return {status:'unavailable',latency:null};}};
      const [neon,release]=await Promise.all([db(),github()]);return cache={checkedAt:now(),neon,release};
    })().finally(()=>flight=null);
    return flight;
  }
  return {probe};
}
module.exports={createServiceHealth};
