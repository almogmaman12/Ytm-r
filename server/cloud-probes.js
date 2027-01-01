'use strict';
// Read-only connectivity probes. No automatic writes or cross-provider failover.
const PROBE_INTERVAL=30*60*1000;
function createCloudProbes(env=process.env,fetchImpl=globalThis.fetch,stores={}){
 const {createD1}=require('./cloudflare-d1');
 function rejectRateLimit(response){
  if(response.status!==429)return;
  const header=response.headers?.get('retry-after');
  const delay=header&&/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now();
  throw Object.assign(Error('Probe rate limited'),{status:429,retryDelay:delay});
 }
 async function request(url,token,body){
  const r=await fetchImpl(url,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  rejectRateLimit(r);
  if(!r.ok)throw Error('Provider unavailable');return r.json();
 }
 const supa=env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_KEY;
 const providers={
  supabase:[(env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL)||env.SUPABASE_URL,async()=>{
   if((env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL)){
    try{return await require('./supabase-postgres').withSupabase((env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL),async c=>(await c.query('SELECT 1 AS ok')).rows[0].ok===1);}
    catch(e){
     if(/tenant or user not found/i.test(e.message))return 'unknown_tenant';
     if(/circuit breaker|too many authentication/i.test(e.message))return 'auth_cooldown';
     if(/authentication|password|sasl|scram|invalid credentials/i.test(e.message))return 'authentication_failed';
     if(/tenant|project|user not found/i.test(e.message))return 'tenant_unavailable';
     if(/pool_size|pool size|client connections/i.test(e.message))return 'pool_limit';
     if(/connect|econn|nxdomain/i.test(e.message))return 'upstream_connection_failed';
     if(/timeout/i.test(e.message))return 'timeout';
     if(/certificate|hostname/i.test(e.message))return 'certificate_error';
     if(/invalid supabase endpoint/i.test(e.message))return 'invalid_endpoint';
     if(/^[0-9A-Z]{5}$/.test(e.code||''))return 'sql_'+e.code;
     return ['ENETUNREACH','ENOTFOUND','ECONNREFUSED','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','28P01'].includes(e.code)?e.code:'unavailable';}
   }
   if(!supa)throw Error();
   const r=await fetchImpl(endpoint(env.SUPABASE_URL,'.supabase.co')+'/storage/v1/bucket',{redirect:'error',signal:AbortSignal.timeout(5000),headers:{apikey:supa,Authorization:'Bearer '+supa}});
   rejectRateLimit(r);
   return r.ok&&Array.isArray(await r.json());
  }],
  d1:[env.CLOUDFLARE_D1_DATABASE_ID,async()=>{const q=createD1(env,fetchImpl,stores.d1?.track);return Number((await q('SELECT 1 AS ok'))[0]?.ok)===1;}],
  kv:[env.CLOUDFLARE_KV_NAMESPACE_ID,async()=>{
   const ns=env.CLOUDFLARE_KV_NAMESPACE_ID.trim().replaceAll('-','');
   if(!/^[a-f0-9]{32}$/i.test(ns))return 'invalid_namespace';
   if(!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID))return 'invalid_account';
   const r=await fetchImpl('https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/storage/kv/namespaces/'+ns+'/keys?limit=10',{redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN}});
   rejectRateLimit(r);
   if(!r.ok){const code=(await r.json().catch(()=>({}))).errors?.[0]?.code;return 'http_'+r.status+(Number.isInteger(code)?'_code_'+code:'');}
   return (await r.json()).success===true;
  }],
  redis:[env.UPSTASH_REDIS_REST_URL,async()=>{const r=await request(endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io'),env.UPSTASH_REDIS_REST_TOKEN,['PING']);return r.result==='PONG';}],
  turso:[env.TURSO_DATABASE_URL,async()=>{const r=await request(endpoint(env.TURSO_DATABASE_URL,'.turso.io',true)+'/v2/pipeline',env.TURSO_AUTH_TOKEN,{requests:[{type:'execute',stmt:{sql:'SELECT 1'}},{type:'close'}]});return r.results?.[0]?.type==='ok';}]
 };
 const cooldowns=new Map();
 // Wall-clock rollback is not freshness evidence. Retain the previous
 // request floor and pause optional checks until that clock is reached.
 let latestClock=-Infinity;
 async function probeProvider(name,[configured,check]){
  if(!configured)return 'not_configured';
  const store=stores[name];
  if(store?.deferOptional||store?.info?.().pressure==='critical'||Date.now()<(cooldowns.get(name)||0))return 'pending';
  let started=false;
  const run=()=>{
   started=true;
   return check();
  };
  try{
   const result=await (store?.meter?store.meter(run):run());
   return typeof result==='string'?result:result?'connected':'unavailable';
  }catch(e){
   if(e.status===429){
    const delay=Number.isFinite(e.retryDelay)?Math.max(PROBE_INTERVAL,e.retryDelay):2*PROBE_INTERVAL;
    cooldowns.set(name,Math.max(Date.now(),latestClock)+delay);
    return 'pending';
   }
   // The meter can reject an optional check if its budget changed recently.
   return started?'unavailable':'pending';
  }
 }
 let cache=null,cacheAt=-Infinity,flight=null,flightRewound=false;
 const unknown=()=>({at:null,providers:Object.fromEntries(Object.entries(providers).map(([name,[configured]])=>[name,configured?'pending':'not_configured']))});
 async function probe(){
  const at=Date.now();
  if(at<latestClock){if(flight)flightRewound=true;return unknown();}
  latestClock=at;
  if(cache&&at-cacheAt<PROBE_INTERVAL)return cache;
  if(flight)return flight;
  flightRewound=false;
  flight=Promise.all(Object.entries(providers).map(async([name,provider])=>[name,await probeProvider(name,provider)]))
   .then(entries=>{
    const ended=Date.now();
    if(flightRewound||ended<latestClock){
     // A response crossing a clock rewind has no trustworthy observation
     // timestamp. Do not retry the already spent request at catch-up.
     latestClock=cacheAt=Math.max(latestClock,ended);return cache=unknown();
    }
    latestClock=cacheAt=ended;
    return cache={at:ended,providers:Object.fromEntries(entries)};
   })
   .finally(()=>flight=null);
  return flight;
 }
 return {probe};
}
 function endpoint(value,suffix,libsql=false){
  const u=new URL(libsql?value.replace(/^libsql:/,'https:'):value);
  if(u.protocol!=='https:'||!u.hostname.endsWith(suffix)||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/')throw Error('Invalid provider endpoint');
  return u.origin;
 }
module.exports={createCloudProbes,endpoint};
