'use strict';
// Provider-reported adaptive analytics, NOT a billing counter or a reservation.
// https://developers.cloudflare.com/workers/observability/metrics-and-analytics/
// Do not infer zero from missing/empty rows or use sampled counts to authorize
// a deployment. This helper has no mutation/deployment capability.
const LIMIT=100000,DAY=86400000;
const query='query($accountTag:string!,$start:Time!,$end:Time!){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$start,datetime_lt:$end}){sum{requests}}}}}';
async function readBounded(r){
  const reader=r.body?.getReader?.();if(!reader)throw Error();
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function workerUsage(env,{fetchImpl=globalThis.fetch,now=Date.now}={}){
  const account=env?.CLOUDFLARE_ACCOUNT_ID,token=env?.CLOUDFLARE_ANALYTICS_TOKEN||env?.CLOUDFLARE_API_TOKEN;
  if(!/^[a-f0-9]{32}$/i.test(account||'')||typeof token!=='string'||!token||token.length>4096||/[\r\n\0]/.test(token))return {status:'not_configured'};
  const at=now(),start=Math.floor(at/DAY)*DAY,resetAt=start+DAY;
  if(at===start)return {status:'no_samples'};
  try{
    const r=await fetchImpl('https://api.cloudflare.com/client/v4/graphql',{method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({query,variables:{accountTag:account,start:new Date(start).toISOString(),end:new Date(at).toISOString()}})});
    if(r.status===401||r.status===403)return {status:'denied'};if(r.status===429)return {status:'rate_limited'};if(!r.ok||r.redirected)return {status:'unavailable'};
    const body=await readBounded(r),accounts=body?.data?.viewer?.accounts;
    if(body.errors?.length||!Array.isArray(accounts)||accounts.length!==1)return {status:'unavailable'};
    const rows=accounts[0]?.workersInvocationsAdaptive;
    if(!Array.isArray(rows)||rows.length!==1)return {status:'no_samples'};
    const used=rows[0]?.sum?.requests;
    if(!Number.isSafeInteger(used)||used<0)return {status:'unavailable'};
    return {status:'available',sample:{key:'worker_requests',used,at,resetAt,scope:'account',limitScope:'account',limit:LIMIT,source:'provider',estimated:true,period:'day'}};
  }catch{return {status:'unavailable'};}
}
module.exports={workerUsage};
