'use strict';
// Management check and optional explicit, tightly bounded capability probe.
// See https://upstash.com/docs/devops/developer-api/redis/get_database
// and https://upstash.com/docs/redis/features/consistency
// No output contains account identifiers, endpoints, tokens or payloads.
const {randomUUID}=require('node:crypto');
const {endpoint}=require('./cloud-probes');
const {SCRIPT}=require('./cloud-outbox-redis');
const MAX_COMMANDS=7; // REST requests
// Billing also counts every nested redis.call; upper bound for this probe.
const MAX_BILLABLE_COMMANDS=64;
const RESERVE_COMMANDS=1000;
const RESERVE_STORAGE_BYTES=1024*1024;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const nonnegative=n=>Number.isSafeInteger(n)&&n>=0;
const PROBE_INIT=`
if redis.call('EXISTS',KEYS[1])~=0 then return redis.error_reply('probe key already exists') end
redis.call('HSET',KEYS[1],'schema','1','active','0','completed','0')
redis.call('PEXPIRE',KEYS[1],300000)
return 1`;
const PROBE_CLEAN=`
if redis.call('HGET',KEYS[1],'schema')~='1' or redis.call('PTTL',KEYS[1])<=0 then
  return redis.error_reply('unexpected probe key')
end
return redis.call('DEL',KEYS[1])`;

async function inspectRedisQueue({env=process.env,databaseId=env.UPSTASH_DATABASE_ID,fetchImpl=globalThis.fetch}={}){
  const result={metadataVerified:false,quotaVerified:false,eligibleForProbe:false,durable:false};
  if(!env.UPSTASH_EMAIL||!env.UPSTASH_API_KEY||typeof databaseId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(databaseId))
    return {...result,reason:'metadata_unavailable'};
  try{
    const host=new URL(endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io')).hostname;
    const Authorization='Basic '+Buffer.from(env.UPSTASH_EMAIL+':'+env.UPSTASH_API_KEY).toString('base64');
    async function read(path){
      const r=await fetchImpl('https://api.upstash.com/v2/redis/'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization,'User-Agent':'ytmr-cloud-queue'}});
      if(!r.ok)throw Error('Metadata unavailable');
      return r.json();
    }
    const meta=await read('database/'+databaseId+'?credentials=hide');
    if(meta?.database_id!==databaseId||typeof meta.endpoint!=='string'||![host,host.split('.')[0]].includes(meta.endpoint.toLowerCase()))
      return {...result,reason:'resource_mismatch'};
    // Unknown or contradictory metadata never qualifies. "consistent" is
    // reported as a provider field only; documentation describes async/LWW.
    const singleRegion=typeof meta.primary_region==='string'&&Array.isArray(meta.all_members)&&
      meta.all_members.length===1&&meta.all_members[0]===meta.primary_region&&Array.isArray(meta.read_regions)&&meta.read_regions.length===0;
    const evictionDisabled=meta.eviction===false&&meta.db_eviction===false;
    const free=meta.type==='free';
    Object.assign(result,{metadataVerified:true,free,evictionDisabled,singleRegion,
      active:meta.state==='active',autoUpgradeDisabled:meta.auto_upgrade===false,
      providerReportsStrongConsistency:typeof meta.consistent==='boolean'?meta.consistent:null});
    if(!free||!evictionDisabled||!singleRegion||!result.active||!result.autoUpgradeDisabled)
      return {...result,reason:'configuration_not_verified'};
    const stats=await read('stats/'+databaseId+'?period=1h');
    if(!positive(meta.db_request_limit)||meta.db_request_limit>1000000||!positive(meta.db_disk_threshold)||
      !nonnegative(stats.total_monthly_requests)||!nonnegative(stats.current_storage))
      return {...result,reason:'quota_unavailable'};
    const commandsRemaining=Math.max(0,meta.db_request_limit-stats.total_monthly_requests);
    const storageRemainingBytes=Math.max(0,meta.db_disk_threshold-stats.current_storage);
    const enough=commandsRemaining>=RESERVE_COMMANDS+MAX_BILLABLE_COMMANDS&&storageRemainingBytes>=RESERVE_STORAGE_BYTES;
    return {...result,quotaVerified:true,commandsRemaining,storageRemainingBytes,eligibleForProbe:enough,
      reason:enough?'probe_eligible':'quota_reserve'};
  }catch{return {...result,reason:'metadata_unavailable'};}
}

async function probeRedisQueue({explicit=false,env=process.env,databaseId,fetchImpl=globalThis.fetch,budget}={}){
  if(explicit!==true)return {status:'not_requested',durable:false};
  const info=await inspectRedisQueue({env,databaseId,fetchImpl});
  if(!info.eligibleForProbe||!env.UPSTASH_REDIS_REST_TOKEN||!budget?.configured||typeof budget.run!=='function'||
      typeof budget.info!=='function')return {status:'blocked',durable:false,metadata:info};
  const current=budget.info();
  if(current.pressure!=='normal'||!nonnegative(current.used)||!positive(current.limit)||current.limit-current.used<MAX_BILLABLE_COMMANDS)
    return {status:'blocked',durable:false,metadata:info};
  const key='ytmr:queue-probe:'+randomUUID(),id=randomUUID(),payload='synthetic-only';
  const expiresAt=Date.now()+60000;
  let commands=0,initialized=false,verified=false,cleaned=false;
  async function execute(script,...args){
    if(++commands>MAX_COMMANDS)throw Error('Probe budget exhausted');
    return budget.run(async()=>{
      const r=await fetchImpl(endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io'),{method:'POST',
        headers:{Authorization:'Bearer '+env.UPSTASH_REDIS_REST_TOKEN,'Content-Type':'application/json','User-Agent':'ytmr-cloud-queue'},
        redirect:'error',signal:AbortSignal.timeout(5000),body:JSON.stringify(['EVAL',script,'1',key,...args])});
      if(!r.ok)throw Object.assign(Error('Probe unavailable'),{status:r.status});
      const v=await r.json();
      if(!v||v.error||!Object.hasOwn(v,'result'))throw Error('Probe unavailable');return v.result;
    });
  }
  try{
    if(await execute(PROBE_INIT)!==1)throw Error();initialized=true;
    const record=JSON.stringify({id,expiresAt,ciphertext:payload,status:'queued'});
    if(await execute(SCRIPT,'put',id,record,'1')!=='inserted')throw Error();
    const raw=await execute(SCRIPT,'get',id);
    if(raw!==record)throw Error();
    if(await execute(SCRIPT,'claim',id,payload,String(expiresAt-1))!==1)throw Error();
    if(await execute(SCRIPT,'claim',id,payload,String(expiresAt-1))!==0)throw Error();
    if(await execute(SCRIPT,'settle',id,payload,'applied')!==1)throw Error();
    verified=true;
  }catch{/* Unknown outcomes are never retried; key has an atomic bounded TTL. */}
  finally{if(initialized){try{cleaned=await execute(PROBE_CLEAN)===1;}catch{/* TTL remains. */}}}
  return {status:verified&&cleaned?'capability_verified':verified?'cleanup_pending':'unverified',
    commands,estimatedMaxBillableCommands:MAX_BILLABLE_COMMANDS,cleanup:cleaned?'verified':'ttl_or_not_created',durable:false,metadata:info};
}
module.exports={inspectRedisQueue,probeRedisQueue,MAX_COMMANDS,MAX_BILLABLE_COMMANDS};
