'use strict';
const providers=new Set(['Neon','Supabase','Cloudflare D1','Turso']);
function createServiceHealth(query,{fetchImpl=globalThis.fetch,now=Date.now,routedStatus=null}={}){
  if(routedStatus!==null&&typeof routedStatus!=='function')throw Error('Invalid routed status callback');
  let cache=null,flight=null;
  const github=async()=>{const start=now();try{
    const response=await fetchImpl('https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension-release.json',{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});
    return {status:response.status===200||[301,302,303,307,308].includes(response.status)?'reachable':response.status===429?'rate_limited':'unavailable',latency:now()-start};
  }catch{return {status:'unavailable',latency:null};}};
  // A routed relay must never issue SQL merely to identify its own current
  // authority. This is an observation, not a new connection or a health proof.
  function observedDatabase(){
    try{
      const s=routedStatus();
      const provider=providers.has(s?.primary)?s.primary:null;
      const verified=provider!==null&&s?.ready===true&&s?.database==='verified'&&s?.witness==='verified';
      return {provider,status:verified?'verified':'unavailable',latency:null,source:'authority'};
    }catch{return {provider:null,status:'unavailable',latency:null,source:'authority'};}
  }
  async function cachedRelease(){
    if(cache&&now()>=cache.checkedAt&&now()-cache.checkedAt<60000)return cache;
    if(flight)return flight;
    flight=(async()=>{const release=await github();return cache={checkedAt:now(),release};})().finally(()=>flight=null);
    return flight;
  }
  async function probe(){
    if(routedStatus){
      const {release,checkedAt:releaseCheckedAt}=await cachedRelease();
      // Read the authority AFTER the asynchronous release check. Never reuse
      // an observed owner, health, or generation from the previous request.
      const database=observedDatabase();
      return {checkedAt:now(),releaseCheckedAt,database,neon:{status:database.status,latency:null},release};
    }
    // Preserve the legacy stand-alone SQL probe and its cached identity.
    if(cache&&now()-cache.checkedAt<60000)return cache;
    if(flight)return flight;
    flight=(async()=>{
      const db=async()=>{if(!query)return {status:'not_configured',latency:null};const start=now();try{await query('SELECT 1 AS ok');return {status:'connected',latency:now()-start};}catch{return {status:'unavailable',latency:null};}};
      const [neon,release]=await Promise.all([db(),github()]);
      return cache={checkedAt:now(),neon,database:{...neon,provider:query?'Neon':null,source:'sql'},release};
    })().finally(()=>flight=null);
    return flight;
  }
  return {probe};
}
module.exports={createServiceHealth};
