'use strict';
// Published Free references, never the user's plan or a billing guarantee.
// https://neon.com/docs/introduction/plans  https://supabase.com/pricing
// https://developers.cloudflare.com/{d1,kv}/platform/pricing/
// https://upstash.com/pricing/redis  https://turso.tech/pricing
const HOUR=3600000,DAY=24*HOUR;
const references={
  neon:{compute:[100,'CUh','month'],storage:[1000,'MB','storage']},
  supabase:{storage:[500,'MB','storage']},
  d1:{rows_read:[5000000,'rows','day'],rows_written:[100000,'rows','day'],storage:[500,'MB','storage']},
  kv:{reads:[100000,'requests','day'],writes:[1000,'requests','day']},
  redis:{commands:[500000,'commands','month'],storage:[250,'MB','storage']},
  turso:{rows_read:[500000000,'rows','month'],rows_written:[10000000,'rows','month'],storage:[5000,'MB','storage']}
};
const valid=n=>Number.isFinite(n)&&n>=0;
const slug=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x);
function bounds(at,period){
  if(period==='day'){const start=Math.floor(at/DAY)*DAY;return [start,start+DAY];}
  const d=new Date(at),y=d.getUTCFullYear(),m=d.getUTCMonth();
  return [Date.UTC(y,m),Date.UTC(y,m+1)];
}
function addPoint(list,at,value){
  if(!valid(value))return;
  const point={at,value};
  if(Math.floor(list.at(-1)?.at/1800000)===Math.floor(at/1800000))list.pop();
  list.push(point);
  if(list.length>48)list.shift();
}
function project(used,limit,points,at,period){
  if(!valid(used)||!limit)return {};
  if(used>=limit)return {exhaustAt:at};
  const [start,end]=bounds(at,period);
  // A counter can reset mid-month. Discard pre-reset history and use a
  // median of recent slopes so one startup burst cannot dominate a day.
  const slopes=[];
  let next=used;
  for(let i=points.length-1;i>=0;i--){
    const p=points[i];
    if(p.at>=at)continue;
    if(period!=='storage'&&(p.at<start||p.value>next))break;
    next=p.value;
    if(at-p.at>900000)slopes.push((used-p.value)/(at-p.at));
    if(slopes.length>=12&&period==='day')break;
  }
  if(!slopes.length)return {};
  slopes.sort((a,b)=>a-b);
  const rate=slopes[Math.floor((slopes.length-1)/2)];
  if(!(rate>0))return {};
  const exhaustAt=at+Math.ceil((limit-used)/rate);
  if(period==='storage')return exhaustAt<at+365*DAY?{exhaustAt}:{};
  return {forecast:Math.round((used+rate*(end-at))*100)/100,...(exhaustAt<=end?{exhaustAt}:{})};
}
function usage(env,stores,now=Date.now,fetchImpl=globalThis.fetch){
  const samples={},diagnostics={},local={},last={},disabled={};
  let flight;
  function record(name,key,value,source='measured',at=now()){
    if(!valid(value)||!references[name]?.[key])return;
    const id=name+'.'+key,prev=samples[id];
    const history=prev?.source===source?prev.history:[];
    addPoint(history,at,value);
    samples[id]={at,used:value,source,history};
  }
  function describe(name,info){
    const at=now(),history=local[name]??=[];
    if(valid(stores[name]?.bytes)&&stores[name].sizeAt>(samples[name+'.storage']?.at??0))record(name,'storage',stores[name].bytes/1e6,'measured',stores[name].sizeAt);
    addPoint(history,at,info.used);
    const metrics=Object.entries(references[name]||{}).map(([key,[limit,unit,period]])=>{
      let item=samples[name+'.'+key];
      if(item&&period!=='storage'&&item.at<bounds(at,period)[0])item=null;
      const measured=stores[name]?.counts?.()?.[key];
      if(valid(measured)&&(!item||item.source!=='provider'||item.at<bounds(at,'day')[0])){
        record(name,key,measured);item=samples[name+'.'+key];
      }
      if(name==='neon'&&key==='compute'&&!item&&valid(stores.neon?.computeHours?.())){
        record(name,key,stores.neon.computeHours(),'estimate');item=samples[name+'.'+key];
      }else if(item?.source==='estimate'){
        record(name,key,stores.neon.computeHours(),'estimate');item=samples[name+'.'+key];
      }
      const m={key,limit,unit,period,source:'reference',used:null,history:[],...item};
      if(item&&at-item.at<=6*HOUR&&item.source!=='estimate')Object.assign(m,project(item.used,limit,item.history,item.at,period));
      return m;
    });
    // Only reduce optional replica work. Telemetry never grants ownership.
    if(stores[name])stores[name].deferOptional=metrics.some(m=>(m.source==='provider'||(m.source==='measured'&&m.period==='day'))&&at-m.at<=6*HOUR&&
      (m.used>=.9*m.limit||m.forecast>=m.limit));
    const diagnostic=metrics.some(m=>m.at&&at-m.at>6*HOUR)?'stale':diagnostics[name]||'measured_only';
    const {exhaustAt}=project(info.used,info.limit,history,at,'day');
    return {...info,metrics,diagnostic,history,exhaustAt,deferred:!!stores[name]?.deferOptional};
  }
  async function json(url,authorization,body){
    const r=await fetchImpl(url,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{Authorization:authorization,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok)throw Object.assign(Error('Usage unavailable'),{denied:r.status===401||r.status===403});
    return r.json();
  }
  async function cloudflare(name){
    const account=env.CLOUDFLARE_ACCOUNT_ID,token=env.CLOUDFLARE_ANALYTICS_TOKEN||env.CLOUDFLARE_API_TOKEN;
    if(!/^[0-9a-f]{32}$/i.test(account)||!token)throw Error();
    const date=new Date(now()).toISOString().slice(0,10),d1=name==='d1';
    const dataset=d1?'d1AnalyticsAdaptiveGroups':'kvOperationsAdaptiveGroups';
    const fields=d1?'sum {rowsRead rowsWritten}':'sum {requests} dimensions {actionType}';
    const query='query($account:string!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){'+dataset+
      '(limit:100,filter:{date_geq:$day,date_leq:$day}){'+fields+'}}}}';
    const r=await json('https://api.cloudflare.com/client/v4/graphql','Bearer '+token,{query,variables:{account,day:date}});
    const rows=r.data?.viewer?.accounts?.[0]?.[dataset];
    if(r.errors?.length||!Array.isArray(rows)||!rows.length){
      const denied=Array.isArray(r.errors)&&r.errors.some(e=>/permission|not authori[sz]ed|forbidden|access denied|does not have access|authentication/i.test(e?.message));
      throw Object.assign(Error('Usage unavailable'),{denied});
    }
    if(d1){
      for(const [field,key] of [['rowsRead','rows_read'],['rowsWritten','rows_written']]){
        if(!rows.every(row=>valid(row.sum?.[field])))throw Error();
        record(name,key,rows.reduce((n,row)=>n+row.sum[field],0),'provider');
      }
    }else{
      let found=false;
      for(const [action,key] of [['read','reads'],['write','writes']]){
        const group=rows.filter(x=>String(x.dimensions?.actionType).toLowerCase()===action);
        if(group.length&&group.every(x=>valid(x.sum?.requests))){
          record(name,key,group.reduce((n,x)=>n+x.sum.requests,0),'provider');found=true;
        }
      }
      if(!found)throw Error();
    }
  }
  async function load(name){
    const store=stores[name];
    if(!store?.configured||now()<(disabled[name]||0)||now()-(last[name]??-Infinity)<HOUR)return;
    last[name]=now();
    if(name==='supabase')return; // PostgreSQL size is piggybacked on existing work.
    try{
      if(name==='neon'){
        if(!env.NEON_API_KEY||!slug(env.NEON_PROJECT_ID)){diagnostics[name]='management_key_missing';return;}
        // Project telemetry is delayed and expressly not invoice data.
        const {project:p}=await json('https://console.neon.tech/api/v2/projects/'+env.NEON_PROJECT_ID,'Bearer '+env.NEON_API_KEY);
        if(p?.id!==env.NEON_PROJECT_ID||!valid(p.compute_time_seconds))throw Error();
        record(name,'compute',p.compute_time_seconds/3600,'provider');
      }else if(name==='kv'||name==='d1'){
        await store.meter(()=>cloudflare(name));
      }else if(name==='redis'){
        if(env.UPSTASH_API_KEY&&env.UPSTASH_EMAIL&&slug(env.UPSTASH_DATABASE_ID)){
          const r=await store.meter(()=>json('https://api.upstash.com/v2/redis/stats/'+env.UPSTASH_DATABASE_ID+'?period=1h',
            'Basic '+Buffer.from(env.UPSTASH_EMAIL+':'+env.UPSTASH_API_KEY).toString('base64')));
          if(!valid(r.total_monthly_requests))throw Error();
          record(name,'commands',r.total_monthly_requests,'provider');
        }else diagnostics[name]='management_key_missing';
        const bytes=await store.size?.();
        if(valid(bytes))record(name,'storage',bytes/1e6);
        if(!env.UPSTASH_API_KEY||!env.UPSTASH_EMAIL||!slug(env.UPSTASH_DATABASE_ID))return;
      }else if(name==='turso'){
        if(env.TURSO_PLATFORM_TOKEN&&slug(env.TURSO_ORGANIZATION)&&slug(env.TURSO_DATABASE_NAME)){
          const r=await store.meter(()=>json('https://api.turso.tech/v1/organizations/'+env.TURSO_ORGANIZATION+'/databases/'+env.TURSO_DATABASE_NAME+'/usage','Bearer '+env.TURSO_PLATFORM_TOKEN));
          const stats=r.database?.total;
          if(!valid(stats?.rows_read)||!valid(stats?.rows_written))throw Error();
          for(const key of ['rows_read','rows_written'])record(name,key,stats[key],'provider');
          if(valid(stats.storage_bytes))record(name,'storage',stats.storage_bytes/1e6,'provider');
        }else{
          diagnostics[name]='management_key_missing';
          const bytes=await store.size?.();
          if(valid(bytes))record(name,'storage',bytes/1e6);
          return;
        }
      }
      diagnostics[name]='available';
    }catch(e){
      diagnostics[name]=e?.denied?'analytics_access_denied':'analytics_unavailable';
      disabled[name]=now()+6*HOUR;
    }
  }
  function refresh(){
    if(!flight)flight=Promise.all(Object.keys(references).map(load)).finally(()=>{flight=null;});
    return flight;
  }
  function importHistory(data){
    for(const [id,item] of Object.entries(data||{})){
      const [name,key]=id.split('.');
      if((item.source==='measured'&&key!=='storage')||!Object.hasOwn(references,name)||!Object.hasOwn(references[name],key)||item.source==='estimate'||!valid(item.used)||!Array.isArray(item.history))continue;
      samples[id]={...item,history:item.history.slice(-48)};
    }
  }
  return {refresh,describe,record,importHistory,exportHistory:()=>samples};
}
module.exports={usage,project,addPoint};
