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
  if(!env.UPSTASH_EMAIL||!env.UPSTASH_API_KEY)return {...result,reason:'management_credentials_missing'};
  if(typeof databaseId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(databaseId))
    return {...result,reason:'database_identity_missing'};
  try{
    const host=new URL(endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io')).hostname;
    const Authorization='Basic '+Buffer.from(env.UPSTASH_EMAIL+':'+env.UPSTASH_API_KEY).toString('base64');
    async function read(path){
      const r=await fetchImpl('https://api.upstash.com/v2/redis/'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization,'User-Agent':'ytmr-cloud-queue'}});
      if(!r.ok)throw Object.assign(Error('Metadata unavailable'),{code:r.status===401||r.status===403?
        'management_denied':r.status===429?'management_rate_limited':r.status===404?'management_resource_missing':'management_unavailable'});
      return r.json();
    }
    const meta=await read('database/'+databaseId+'?credentials=hide');
    if(meta?.database_id!==databaseId||typeof meta.endpoint!=='string'||![host,host.split('.')[0]].includes(meta.endpoint.toLowerCase()))
      return {...result,reason:'resource_mismatch'};
    // Unknown or contradictory metadata never qualifies. "consistent" is
    // reported as a provider field only; documentation describes async/LWW.
    // Current documented API provides both eviction fields and two plan names.
    // One explicitly reported equivalent field is enough; contradictory fields
    // (or neither field) fail closed. Missing read_regions can be proven by a
    // complete all_members list with only the documented primary region.
    const planFields=['type','database_type'].filter(k=>Object.hasOwn(meta,k)).map(k=>meta[k]);
    const evictionFields=['eviction','db_eviction'].filter(k=>Object.hasOwn(meta,k)).map(k=>meta[k]);
    const primary=meta.primary_region;
    const knownPrimary=typeof primary==='string'&&/^[a-z]{2,12}-[a-z0-9-]+$/.test(primary);
    const members=Object.hasOwn(meta,'all_members')?meta.all_members:null;
    const reads=Object.hasOwn(meta,'read_regions')?meta.read_regions:null;
    const primaries=Object.hasOwn(meta,'primary_members')?meta.primary_members:null;
    const validMembers=Array.isArray(members)&&members.length===1&&members[0]===primary;
    const validReads=Array.isArray(reads)&&reads.length===0;
    const validPrimaries=Array.isArray(primaries)&&primaries.length===1&&primaries[0]===primary;
    const singleRegion=knownPrimary&&(validMembers||validReads&&validPrimaries)&&
      (!Object.hasOwn(meta,'all_members')||validMembers)&&
      (!Object.hasOwn(meta,'read_regions')||validReads)&&
      (!Object.hasOwn(meta,'primary_members')||validPrimaries);
    const evictionDisabled=evictionFields.length>0&&evictionFields.every(v=>v===false);
    const free=planFields.length>0&&planFields.every(v=>v==='free');
    Object.assign(result,{metadataVerified:true,free,evictionDisabled,singleRegion,
      active:meta.state==='active',autoUpgradeDisabled:meta.auto_upgrade===false,
      providerReportsStrongConsistency:typeof meta.consistent==='boolean'?meta.consistent:null});
    if(!free)return {...result,reason:planFields.length?'free_plan_not_verified':'plan_missing'};
    if(!evictionDisabled)return {...result,reason:evictionFields.length?'eviction_not_disabled':'eviction_metadata_missing'};
    if(!singleRegion)return {...result,reason:'single_region_not_verified'};
    if(!result.active)return {...result,reason:'database_not_active'};
    if(!result.autoUpgradeDisabled)return {...result,reason:'auto_upgrade_not_disabled'};
    const stats=await read('stats/'+databaseId+'?period=1h');
    if(!positive(meta.db_request_limit)||meta.db_request_limit>1000000||!positive(meta.db_disk_threshold)||
      !nonnegative(stats.total_monthly_requests)||!nonnegative(stats.current_storage))
      return {...result,reason:'quota_unavailable'};
    const commandsRemaining=Math.max(0,meta.db_request_limit-stats.total_monthly_requests);
    const storageRemainingBytes=Math.max(0,meta.db_disk_threshold-stats.current_storage);
    const enough=commandsRemaining>=RESERVE_COMMANDS+MAX_BILLABLE_COMMANDS&&storageRemainingBytes>=RESERVE_STORAGE_BYTES;
    return {...result,quotaVerified:true,commandsRemaining,storageRemainingBytes,eligibleForProbe:enough,
      reason:enough?'probe_eligible':commandsRemaining<RESERVE_COMMANDS+MAX_BILLABLE_COMMANDS?'command_reserve':'storage_reserve'};
  }catch(e){return {...result,reason:['management_denied','management_rate_limited','management_resource_missing','management_unavailable'].includes(e.code)?e.code:'metadata_unavailable'};}
}

async function probeRedisQueue({explicit=false,env=process.env,databaseId,fetchImpl=globalThis.fetch,budget}={}){
  if(explicit!==true)return {status:'not_requested',durable:false};
  const info=await inspectRedisQueue({env,databaseId,fetchImpl});
  const blocked=reason=>({status:'blocked',reason,durable:false,metadata:info});
  if(!info.eligibleForProbe)return blocked(info.reason);
  if(!env.UPSTASH_REDIS_REST_TOKEN)return blocked('data_token_missing');
  if(!budget?.configured||typeof budget.run!=='function'||typeof budget.info!=='function')return blocked('local_budget_missing');
  const current=budget.info();
  if(!current||current.pressure!=='normal')return blocked('local_budget_pressure');
  if(!nonnegative(current.used)||!positive(current.limit))return blocked('local_budget_unverified');
  if(current.limit-current.used<MAX_BILLABLE_COMMANDS)return blocked('local_command_reserve');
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
