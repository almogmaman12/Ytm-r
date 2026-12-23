'use strict';
// Read-only connectivity probes. No automatic writes or cross-provider failover.
function createCloudProbes(env=process.env,fetchImpl=globalThis.fetch){
 const {createD1}=require('./cloudflare-d1');
 async function request(url,token,body){
  const r=await fetchImpl(url,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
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
   return r.ok&&Array.isArray(await r.json());
  }],
  d1:[env.CLOUDFLARE_D1_DATABASE_ID,async()=>{const q=createD1(env,fetchImpl);return Number((await q('SELECT 1 AS ok'))[0]?.ok)===1;}],
  kv:[env.CLOUDFLARE_KV_NAMESPACE_ID,async()=>{
   const ns=env.CLOUDFLARE_KV_NAMESPACE_ID.trim().replaceAll('-','');
   if(!/^[a-f0-9]{32}$/i.test(ns))return 'invalid_namespace';
   if(!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID))return 'invalid_account';
   const r=await fetchImpl('https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/storage/kv/namespaces/'+ns+'/keys?limit=10',{redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN}});
   if(!r.ok){const code=(await r.json().catch(()=>({}))).errors?.[0]?.code;return 'http_'+r.status+(Number.isInteger(code)?'_code_'+code:'');}
   return (await r.json()).success===true;
  }],
  redis:[env.UPSTASH_REDIS_REST_URL,async()=>{const r=await request(endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io'),env.UPSTASH_REDIS_REST_TOKEN,['PING']);return r.result==='PONG';}],
  turso:[env.TURSO_DATABASE_URL,async()=>{const r=await request(endpoint(env.TURSO_DATABASE_URL,'.turso.io',true)+'/v2/pipeline',env.TURSO_AUTH_TOKEN,{requests:[{type:'execute',stmt:{sql:'SELECT 1'}},{type:'close'}]});return r.results?.[0]?.type==='ok';}]
 };
 let cache=null,flight=null;
 async function probe(){if(cache&&Date.now()-cache.at<1800000)return cache;if(flight)return flight;
 flight=Promise.all(Object.entries(providers).map(async([name,[configured,check]])=>{if(!configured)return [name,'not_configured'];try{const result=await check();return [name,typeof result==='string'?result:result?'connected':'unavailable'];}catch{return [name,'unavailable'];}})).then(entries=>cache={at:Date.now(),providers:Object.fromEntries(entries)}).finally(()=>flight=null);return flight;}
 return {probe};
}
 function endpoint(value,suffix,libsql=false){
  const u=new URL(libsql?value.replace(/^libsql:/,'https:'):value);
  if(u.protocol!=='https:'||!u.hostname.endsWith(suffix)||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/')throw Error('Invalid provider endpoint');
  return u.origin;
 }
module.exports={createCloudProbes,endpoint};
