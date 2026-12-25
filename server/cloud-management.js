'use strict';
// All credentials stay on fixed management origins. Only allowlisted scalar
// fields leave this module. Never pass raw API errors or inventory to callers.
const HOUR=3600000;
const valid=x=>Number.isFinite(x)&&x>=0;
const slug=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const unmatched=()=>Object.assign(Error('Resource unavailable'),{unmatched:true});
function host(value){
  try{return new URL(value).hostname.toLowerCase();}catch{return '';}
}
function management(env,now,json,emit){
  let redisId,redisUntil=0,redisLimit,dbName,orgRetry=0;
  const neonRoot='https://console.neon.tech/api/v2/projects/'+env.NEON_PROJECT_ID;
  const auth='Bearer '+env.NEON_API_KEY;
  const neonHost=host(env.DATABASE_URL).replace(/-pooler\./,'.');
  const neonEnabled=!!env.NEON_API_KEY&&slug(env.NEON_PROJECT_ID);
  async function endpoint(){
    if(!neonEnabled||!neonHost)return;
    const r=await json(neonRoot+'/endpoints',auth);
    const match=r.endpoints?.find(e=>e.host===neonHost&&e.project_id===env.NEON_PROJECT_ID);
    if(!match)throw unmatched();
    const suspendedAt=Date.parse(match.suspended_at);
    return {state:['active','idle'].includes(match.current_state)?match.current_state:undefined,
      lastIdleAt:valid(suspendedAt)&&suspendedAt<=now()?suspendedAt:undefined};
  }
  async function neon(){
    if(!neonEnabled)return 'management_key_missing';
    const {project:p}=await json(neonRoot,auth);
    if(p?.id!==env.NEON_PROJECT_ID)throw unmatched();
    if(!valid(p.compute_time_seconds))return 'no_samples';
    const end=Date.parse(p.consumption_period_end||p.quota_reset_at);
    const start=Date.parse(p.consumption_period_start);
    if((p.consumption_period_end||p.quota_reset_at)&&!(end>now()&&end-now()<35*24*HOUR)||start>now())return 'no_samples';
    const limit=p.settings?.quota?.compute_time_seconds;
    const period=end>now()&&end-now()<35*24*HOUR?{resetAt:end,...(start<=now()&&start<end?{startAt:start}:{})}:{};
    emit('neon','compute',p.compute_time_seconds/3600,'project',{
      ...(valid(limit)&&limit>0?{limit:limit/3600,limitSource:'provider'}:{}),
      ...period
    });
    const transferLimit=p.settings?.quota?.data_transfer_bytes;
    if(valid(p.data_transfer_bytes))emit('neon','transfer',p.data_transfer_bytes/1e6,'project',{
      ...period,...(valid(transferLimit)&&transferLimit>0?{limit:transferLimit/1e6,limitSource:'provider'}:{})
    });
    return 'available';
  }
  async function redis(){
    if(!env.UPSTASH_API_KEY||!env.UPSTASH_EMAIL)return 'management_key_missing';
    const header='Basic '+Buffer.from(env.UPSTASH_EMAIL+':'+env.UPSTASH_API_KEY).toString('base64');
    const base='https://api.upstash.com/v2/redis/';
    if(!redisId||now()>=redisUntil){
      const dbHost=host(env.UPSTASH_REDIS_REST_URL);
      if(!dbHost.endsWith('.upstash.io'))throw unmatched();
      const list=await json(base+'databases',header);
      const matches=list.filter(d=>slug(d.database_id)&&typeof d.endpoint==='string'&&
        [dbHost,dbHost.split('.')[0]].includes(d.endpoint.toLowerCase())&&
        (!env.UPSTASH_DATABASE_ID||env.UPSTASH_DATABASE_ID===d.database_id));
      if(matches.length!==1)throw unmatched();
      redisId=matches[0].database_id;
      redisUntil=now()+24*HOUR;
      // The management API also uses very large sentinel values for
      // uncapped plans. Only compare the documented Free command allowance.
      redisLimit=matches[0].type==='free'&&matches[0].db_request_limit===500000?
        {limit:500000,limitSource:'provider'}:undefined;
    }
    const stats=await json(base+'stats/'+redisId+'?period=1h',header).catch(e=>{if(e.status===404)redisId=null;throw e;});
    if(valid(stats.current_storage))emit('redis','storage',stats.current_storage/1e6,'database');
    if(valid(stats.total_monthly_requests))emit('redis','commands',stats.total_monthly_requests,'database',redisLimit);
    if(valid(stats.daily_net_commands))emit('redis','daily_commands',stats.daily_net_commands,'database');
    return valid(stats.total_monthly_requests)?'available':valid(stats.current_storage)?'partial':'no_samples';
  }
  async function turso(){
    const token=env.TURSO_API_TOKEN||env.TURSO_PLATFORM_TOKEN,org=env.TURSO_ORG_SLUG||env.TURSO_ORGANIZATION;
    if(!token||!slug(org))return 'management_key_missing';
    const url='https://api.turso.tech/v1/organizations/'+org;
    const header='Bearer '+token;
    let stats,scope='account';
    // An organization rollup can be unavailable for group-scoped tokens.
    if(now()>=orgRetry){
      try{stats=(await json(url+'/usage',header)).organization?.usage;}
      catch(e){if(!e.denied&&e.status!==404)throw e;orgRetry=now()+24*HOUR;}
    }
    if(!valid(stats?.rows_read)||!valid(stats?.rows_written)){
      scope='database';
      const hostname=host(env.TURSO_DATABASE_URL);
      const suffix='-'+org.toLowerCase()+'.turso.io';
      if(!dbName&&hostname.endsWith(suffix))dbName=hostname.slice(0,-suffix.length);
      if(!slug(dbName)){
        const list=await json(url+'/databases',header);
        dbName=list.databases?.find(d=>d.Hostname===hostname)?.Name;
      }
      if(!slug(dbName))throw unmatched();
      const to=new Date(now()),from=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),1));
      const params=new URLSearchParams({from:from.toISOString().split('.')[0]+'Z',to:to.toISOString().split('.')[0]+'Z'});
      stats=(await json(url+'/databases/'+dbName+'/usage?'+params,header)).database?.total;
    }
    if(!valid(stats?.rows_read)||!valid(stats?.rows_written))return 'no_samples';
    for(const key of ['rows_read','rows_written'])emit('turso',key,stats[key],scope);
    if(valid(stats.storage_bytes))emit('turso','storage',stats.storage_bytes/1e6,scope);
    return scope==='account'?'available':'partial';
  }
  return {neon,endpoint,redis,turso,redisDatabaseId:()=>redisId};
}
module.exports={management};
