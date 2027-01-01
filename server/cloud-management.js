'use strict';
// All credentials stay on fixed management origins. Only allowlisted scalar
// fields leave this module. Never pass raw API errors or inventory to callers.
const HOUR=3600000;
const supabaseDenialStages=Object.freeze(['membership','billing','catalog','egress_usage','storage_usage']);
const valid=x=>Number.isFinite(x)&&x>=0;
const slug=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const unmatched=()=>Object.assign(Error('Resource unavailable'),{unmatched:true});
function host(value){
  try{return new URL(value).hostname.toLowerCase();}catch{return '';}
}
function management(env,now,json,emit){
  let redisId,redisUntil=0,redisLimit,tursoIdentity,tursoIdentityUntil=0,orgRetry=0,neonBranchLimit=null;
  const neonRoot='https://console.neon.tech/api/v2/projects/'+env.NEON_PROJECT_ID;
  const auth='Bearer '+env.NEON_API_KEY;
  const neonHost=host(env.DATABASE_URL).replace(/-pooler\./,'.');
  const neonEnabled=!!env.NEON_API_KEY&&slug(env.NEON_PROJECT_ID);
  async function endpoint(){
    if(!neonEnabled||!neonHost)return;
    const r=await json(neonRoot+'/endpoints',auth);
    const exact=e=>e?.host===neonHost&&e.project_id===env.NEON_PROJECT_ID;
    const match=r.endpoints?.find(exact);
    if(!match)throw unmatched();
    const suspendedAt=Date.parse(match.suspended_at);
    // Separate branch observation only: require an unambiguous match to the
    // configured writable endpoint. No endpoint identity leaves the server.
    const branchId=r.endpoints.length<=1000&&r.endpoints.filter(exact).length===1&&match.type==='read_write'&&typeof match.branch_id==='string'&&
      /^br-[a-z0-9-]{1,100}$/.test(match.branch_id)?match.branch_id:null;
    return {state:['active','idle'].includes(match.current_state)?match.current_state:undefined,
      lastIdleAt:valid(suspendedAt)&&suspendedAt<=now()?suspendedAt:undefined,branchId};
  }
  async function neon(){
    if(!neonEnabled)return 'management_key_missing';
    // Failed or contradictory new management evidence must not keep a
    // previously observed cap looking current. An explicit byte field is
    // preferred over undocumented unit conversion of the legacy field.
    neonBranchLimit=null;
    const started=now();
    const {project:p}=await json(neonRoot,auth);
    if(p?.id!==env.NEON_PROJECT_ID)throw unmatched();
    const limitBytes=p.branch_logical_size_limit_bytes,custom=p.settings?.quota?.logical_size_bytes;
    if(now()>=started&&Number.isSafeInteger(limitBytes)&&limitBytes>0&&
      (custom===undefined||custom===null||custom===0||custom===limitBytes))
      neonBranchLimit={limitBytes,at:started};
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
  async function neonBranchStorage(branchId){
    if(!neonEnabled||typeof branchId!=='string'||!/^br-[a-z0-9-]{1,100}$/.test(branchId))throw unmatched();
    const at=now(),{branch:b}=await json(neonRoot+'/branches/'+branchId,auth);
    if(b?.id!==branchId||b.project_id!==env.NEON_PROJECT_ID)throw unmatched();
    if(b.current_state!=='ready'||!Number.isSafeInteger(b.logical_size)||b.logical_size<0||now()<at)
      return null;
    return {usedBytes:b.logical_size,at};
  }
  function neonBranchStorageLimit(){
    const at=now();
    return neonBranchLimit&&neonBranchLimit.at<=at&&at-neonBranchLimit.at<2*HOUR?{...neonBranchLimit}:null;
  }
  // Optional, separately scoped management authorization only. The SQL
  // credential never leaves its original data-plane connection.
  async function supabase(){
    const token=env.SUPABASE_USAGE_MANAGEMENT_TOKEN,org=env.SUPABASE_USAGE_ORG_SLUG,ref=env.SUPABASE_USAGE_PROJECT_REF;
    if(!token||!org||!ref)return 'management_key_missing';
    if(!slug(org)||!/^[a-z0-9]{20}$/.test(ref)||typeof token!=='string'||token.length>4096||/\s/.test(token))throw unmatched();
    let live;
    try{live=new URL(env.SUPABASE_REPLICA_DATABASE_URL);}catch{throw unmatched();}
    if(!['postgres:','postgresql:'].includes(live.protocol)||!/^([a-z0-9-]+)\.pooler\.supabase\.com$/.test(live.hostname)||
      decodeURIComponent(live.username)!=='ytmr_live.'+ref||!['','5432','6543'].includes(live.port))throw unmatched();
    const base='https://api.supabase.com',header='Bearer '+token,orgPath=base+'/v2/organizations/'+org;
    let emitted=0;
    // Stage is selected only by these fixed management paths. A denied
    // response must not disclose its body, URL, credential or error text.
    // Preserve the generic failure/backoff classification and any earlier
    // validated partial measurements, without granting election evidence.
    async function scopedRead(stage,url){
      try{return await json(url,header);}
      catch(e){
        if(e?.denied!==true||![401,403].includes(e.status))throw e;
        throw Object.assign(Error('Usage unavailable'),{status:e.status,denied:true,retry:e.retry,
          managementStage:stage,managementPartial:emitted>0});
      }
    }
    const membership=await scopedRead('membership',base+'/v1/organizations/'+org+'/projects?offset=0&limit=100');
    if(!Array.isArray(membership?.projects)||membership.projects.length>100)throw unmatched();
    const matches=membership.projects.filter(p=>p?.ref===ref&&p.is_branch===false);
    if(matches.length!==1)throw unmatched();
    const subscription=(await scopedRead('billing',orgPath+'/billing/subscription'))?.data;
    if(subscription?.type!=='billing_subscription'||subscription.id!==org)throw unmatched();
    const sub=subscription.attributes;
    const at=now(),start=Date.parse(sub?.billing_cycle?.start),end=Date.parse(sub?.billing_cycle?.end),sampleAt=Math.floor(at/HOUR)*HOUR;
    if(sub?.plan?.id!=='free'||!valid(start)||!valid(end)||start%HOUR!==0||start>=sampleAt||at>=end||end-start>35*24*HOUR||
      !Array.isArray(sub.rates)||sub.rates.length>1000)return 'no_samples';
    const rate=(meter,variant,scope)=>{
      const all=sub.rates.filter(r=>r?.meter===meter&&r.variant===variant);
      if(all.length!==1)return null;
      const r=all[0],expiry=r.effective_to===null?Infinity:Date.parse(r.effective_to);
      const begins=r.effective_from===undefined||r.effective_from===null?-Infinity:Date.parse(r.effective_from);
      const byteUnits={B:1,MB:1e6,GB:1e9,MiB:2**20,GiB:2**30};
      return r.included?.scope===scope&&Number.isSafeInteger(r.included.quantity)&&r.included.quantity>0&&
        Object.hasOwn(byteUnits,r.unit?.name)&&byteUnits[r.unit.name]===r.unit.base_units&&begins<=start&&expiry>=end?r.included.quantity:null;
    };
    const catalogue=(await scopedRead('catalog',base+'/v2/public/usage-meter-catalog'))?.data;
    if(!Array.isArray(catalogue)||catalogue.length>2000)return 'no_samples';
    const definition=meter=>{
      const all=catalogue.filter(d=>d?.type==='usage_meter'&&d.id===meter);
      const a=all.length===1?all[0].attributes:null;
      return a?.unit==='byte'&&a.status==='active'?a:null;
    };
    async function sample(stage,meter,from,aggregation,project){
      const params=new URLSearchParams({start_at:new Date(from).toISOString(),end_at:new Date(sampleAt).toISOString()});
      if(project)params.set('project_refs',project);
      const resource=(await scopedRead(stage,orgPath+'/usage/meters/'+meter+'?'+params))?.data;
      const a=resource?.attributes;
      if(resource?.type!=='organization_usage_meter'||resource.id!==meter||Date.parse(a?.start_at)!==from||Date.parse(a?.end_at)!==sampleAt||
        a.aggregation!==aggregation||!Number.isSafeInteger(a.summary?.quantity)||a.summary.quantity<0)return null;
      return a;
    }
    const egress=definition('egress'),uncachedLimit=rate('egress','uncached','organization'),cachedLimit=rate('egress','cached','organization');
    if(egress?.kind==='counter'&&egress.display_aggregation==='sum'&&Array.isArray(egress.variants)&&egress.variants.length===2&&
      ['uncached','cached'].every(v=>egress.variants.filter(x=>x?.id===v&&x.status==='active').length===1)&&uncachedLimit&&cachedLimit){
      const a=await sample('egress_usage','egress',start,'sum');
      const variants=a?.summary?.variants;
      if(Array.isArray(variants)&&variants.length===2&&['uncached','cached'].every(v=>variants.filter(x=>x?.variant===v&&Number.isSafeInteger(x.quantity)&&x.quantity>=0).length===1)&&
        variants.reduce((n,x)=>n+x.quantity,0)===a.summary.quantity){
        for(const [variant,key,limit] of [['uncached','egress',uncachedLimit],['cached','cached_egress',cachedLimit]]){
          emit('supabase',key,variants.find(x=>x.variant===variant).quantity/1e6,'account',{limit:limit/1e6,limitSource:'provider',startAt:start,resetAt:end,sampleAt,quality:'hourly_provisional'});emitted++;
        }
      }
    }
    const dbs=matches[0].databases,dbSize=definition('database_size'),dbLimit=rate('database_size',null,'project');
    if(Array.isArray(dbs)&&dbs.length===1&&dbs[0]?.type==='PRIMARY'&&dbSize?.resource_type==='database'&&
      ['gauge_max','gauge_last'].includes(dbSize.kind)&&['max','last'].includes(dbSize.display_aggregation)&&
      Array.isArray(dbSize.variants)&&dbSize.variants.length===0&&dbLimit&&sampleAt-HOUR>=start){
      const a=await sample('storage_usage','database_size',sampleAt-HOUR,dbSize.display_aggregation,ref),b=a?.buckets;
      if(Array.isArray(b)&&b.length===1&&Date.parse(b[0].start_at)===sampleAt-HOUR&&Date.parse(b[0].end_at)===sampleAt&&b[0].quantity===a.summary.quantity){
        emit('supabase','storage',a.summary.quantity/1e6,'database',{limit:dbLimit/1e6,limitSource:'provider',sampleAt,quality:'hourly_provisional'});emitted++;
      }
    }
    return emitted===3?'available':emitted?'partial':'no_samples';
  }
  async function d1Storage(){
    const token=env.CLOUDFLARE_D1_USAGE_METADATA_TOKEN,account=env.CLOUDFLARE_ACCOUNT_ID,configured=env.CLOUDFLARE_D1_DATABASE_ID;
    if(!token)return 'management_key_missing';
    const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
    if(typeof token!=='string'||token.length>4096||/\s/.test(token)||!/^[0-9a-f]{32}$/i.test(account)||!uuid(configured))throw unmatched();
    const result=await json('https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database?page=1&per_page=100&fields=uuid,file_size','Bearer '+token);
    const rows=result?.result,page=result?.result_info;
    if(result?.success!==true||!Array.isArray(result.errors)||result.errors.length||!Array.isArray(rows)||rows.length===0||rows.length>100||
      page?.page!==1||page.count!==rows.length||page.total_count!==rows.length||!Number.isSafeInteger(page.per_page)||page.per_page<rows.length||page.per_page>100||
      !rows.every(r=>uuid(r?.uuid)&&Number.isSafeInteger(r.file_size)&&r.file_size>=0))return 'no_samples';
    const ids=rows.map(r=>r.uuid.toLowerCase()),i=ids.indexOf(configured.toLowerCase()),sum=rows.reduce((n,r)=>n+r.file_size,0);
    if(new Set(ids).size!==rows.length||i<0||!Number.isSafeInteger(sum))throw unmatched();
    emit('d1','storage',rows[i].file_size/1e6,'database');emit('d1','account_storage',sum/1e6,'account');return 'available';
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
    // The usage organization must contain the actual configured data-plane
    // database. Never infer its name from a hostname, or trust an unrelated
    // organization's counters. The documented inventory has no pagination.
    const raw=env.TURSO_DATABASE_URL,hostname=host(raw);
    const validHost=h=>typeof h==='string'&&h.length<=253&&h.endsWith('.turso.io')&&
      h.slice(0,-'.turso.io'.length).split('.').every(part=>/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(part));
    const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
    if(typeof raw!=='string'||raw.length>4096||!/^(?:https|libsql):\/\/[A-Za-z0-9_.-]+(?::443)?\/?$/i.test(raw)||!validHost(hostname))throw unmatched();
    if(!tursoIdentity||now()>=tursoIdentityUntil||tursoIdentity.hostname!==hostname||tursoIdentity.org!==org){
      tursoIdentity=null;tursoIdentityUntil=0;
      const list=await json(url+'/databases',header);
      const rows=list?.databases;
      if(!list||Object.keys(list).length!==1||!Array.isArray(rows)||!rows.length||rows.length>1000||
        !rows.every(d=>slug(d?.Name)&&uuid(d.DbId)&&validHost(d.Hostname)))throw unmatched();
      if(new Set(rows.map(d=>d.Name)).size!==rows.length||new Set(rows.map(d=>d.DbId.toLowerCase())).size!==rows.length||
        new Set(rows.map(d=>d.Hostname)).size!==rows.length)throw unmatched();
      const d=rows.find(d=>d.Hostname===hostname);
      if(!d)throw unmatched();
      tursoIdentity={org,hostname,name:d.Name,id:d.DbId.toLowerCase(),count:rows.length,ids:new Set(rows.map(row=>row.DbId.toLowerCase()))};tursoIdentityUntil=now()+HOUR;
    }
    let stats,scope='account';
    // Organization totals represent the billing cycle and may include deleted
    // databases. If the inventory and account report do not corroborate the
    // configured DB, use scoped database data only, never account headroom.
    if(now()>=orgRetry){
      try{
        const result=(await json(url+'/usage',header))?.organization,rows=result?.databases;
        const ids=Array.isArray(rows)&&rows.length<=1000&&rows.every(d=>uuid(d?.uuid))?rows.map(d=>d.uuid.toLowerCase()):null;
        if(uuid(result?.uuid)&&ids&&new Set(ids).size===ids.length&&ids.includes(tursoIdentity.id)&&
          Number.isSafeInteger(result.usage?.databases)&&result.usage.databases===tursoIdentity.count&&
          ids.length===tursoIdentity.count&&ids.every(id=>tursoIdentity.ids.has(id)))
          stats=result.usage;
      }
      catch(e){if(!e.denied&&e.status!==404)throw e;orgRetry=now()+24*HOUR;}
    }
    if(!valid(stats?.rows_read)||!valid(stats?.rows_written)){
      scope='database';
      // Uses the verified inventory name, including nonconventional hosts.
      const to=new Date(now()),from=new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth(),1));
      const params=new URLSearchParams({from:from.toISOString().split('.')[0]+'Z',to:to.toISOString().split('.')[0]+'Z'});
      try{const database=(await json(url+'/databases/'+tursoIdentity.name+'/usage?'+params,header)).database;
        if(!uuid(database?.uuid)||database.uuid.toLowerCase()!==tursoIdentity.id){tursoIdentity=null;tursoIdentityUntil=0;throw unmatched();}
        stats=database.total;}
      catch(e){if(e.denied||e.status===404){tursoIdentity=null;tursoIdentityUntil=0;}throw e;}
    }
    if(!valid(stats?.rows_read)||!valid(stats?.rows_written))return 'no_samples';
    for(const key of ['rows_read','rows_written'])emit('turso',key,stats[key],scope);
    if(valid(stats.storage_bytes))emit('turso','storage',stats.storage_bytes/1e6,scope);
    if(valid(stats.bytes_synced))emit('turso','bytes_synced',stats.bytes_synced/1e6,scope);
    return scope==='account'&&valid(stats.storage_bytes)?'available':'partial';
  }
  return {neon,endpoint,neonBranchStorage,neonBranchStorageLimit,supabase,d1Storage,redis,turso,redisDatabaseId:()=>redisId};
}
module.exports={management,supabaseDenialStages};
