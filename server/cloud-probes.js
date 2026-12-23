'use strict';
// Read-only connectivity probes. No automatic writes or cross-provider failover.
function createCloudProbes(env=process.env,fetchImpl=globalThis.fetch){
 const {createD1}=require('./cloudflare-d1');
 async function request(url,token,body){
  const r=await fetchImpl(url,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!r.ok)throw Error('Provider unavailable');return r.json();
 }
 function endpoint(value,suffix,libsql=false){
  const u=new URL(libsql?value.replace(/^libsql:/,'https:'):value);
  if(u.protocol!=='https:'||!u.hostname.endsWith(suffix)||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/')throw Error('Invalid provider endpoint');
  return u.origin;
 }
 const providers={
  d1:[env.CLOUDFLARE_D1_DATABASE_ID,async()=>{const q=createD1(env,fetchImpl);return Number((await q('SELECT 1 AS ok'))[0]?.ok)===1;}],
  kv:[env.CLOUDFLARE_KV_NAMESPACE_ID,async()=>{if(!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID)||!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_KV_NAMESPACE_ID))throw Error();const r=await request('https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/storage/kv/namespaces/'+env.CLOUDFLARE_KV_NAMESPACE_ID+'/keys?limit=1',env.CLOUDFLARE_API_TOKEN);return r.success===true;}],
  redis:[env.UPSTASH_REDIS_REST_URL,async()=>{const r=await request(endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io'),env.UPSTASH_REDIS_REST_TOKEN,['PING']);return r.result==='PONG';}],
  turso:[env.TURSO_DATABASE_URL,async()=>{const r=await request(endpoint(env.TURSO_DATABASE_URL,'.turso.io',true)+'/v2/pipeline',env.TURSO_AUTH_TOKEN,{requests:[{type:'execute',stmt:{sql:'SELECT 1'}},{type:'close'}]});return r.results?.[0]?.type==='ok';}]
 };
 let cache=null,flight=null;
 async function probe(){if(cache&&Date.now()-cache.at<1800000)return cache;if(flight)return flight;
 flight=Promise.all(Object.entries(providers).map(async([name,[configured,check]])=>{if(!configured)return [name,'not_configured'];try{return [name,await check()?'connected':'unavailable'];}catch{return [name,'unavailable'];}})).then(entries=>cache={at:Date.now(),providers:Object.fromEntries(entries)}).finally(()=>flight=null);return flight;}
 return {probe};
}
module.exports={createCloudProbes};
