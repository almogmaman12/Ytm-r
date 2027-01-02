'use strict';
const {createD1}=require('./cloudflare-d1');
const {endpoint}=require('./cloud-probes');
const nativeReceiptHistoryBackupStores=new WeakMap();
const isNativeReceiptHistoryBackupStore=x=>!!x&&typeof x.preserveNativeReceiptHistory==='function'&&typeof x.nativeReceiptHistoryAvailable==='function'&&nativeReceiptHistoryBackupStores.get(x)?.write===x.preserveNativeReceiptHistory&&nativeReceiptHistoryBackupStores.get(x)?.available===x.nativeReceiptHistoryAvailable;
const DAY=86400000;
const HOUR=3600000;

function budget(name,role,limit,configured,now){
  let day=null,firstAt=0,used=0,blockedUntil=0,failures=0,verifiedAt=0,latency=null;
  function reset(at){
    const today=Math.floor(at/DAY);
    // Local counters are process-scoped estimates, but a clock rewind
    // must not hand optional work another reset of this process's allowance.
    if(day===null||today>day){day=today;firstAt=at;used=0;latency=null;}
    return today===day;
  }
  function recordLatency(ms){
    if(Number.isFinite(ms)&&ms>=0){
      latency=latency===null?ms:latency*.8+ms*.2;
    }
  }
  function observe(ms){
    if(!configured)return;
    reset(now());
    used++;
    recordLatency(ms);
  }
  // Optional analytics failures (e.g. a missing billing scope) must not
  // open the data-plane circuit breaker.
  async function meter(fn){
    const status=info();
    if(!configured||status.clockRollback||status.pressure==='critical'||status.used>=limit)throw Error('No analytics budget');
    observe();
    return fn();
  }
  async function run(fn){
    const start=now(),current=reset(start);
    if(!configured||!current||start<blockedUntil||used>=limit)throw Error('Provider paused');
    used++;
    try{
      const value=await fn();
      if(blockedUntil<=now()){failures=0;blockedUntil=0;}
      return value;
    }catch(e){
      blockedUntil=Math.max(blockedUntil,now()+(e.status===429?DAY:Math.min(3600000,60000*2**Math.min(6,failures++))));
      throw Error('Provider unavailable');
    }finally{
      const end=now();
      reset(end);
      if(Math.floor(start/DAY)===day)recordLatency(end-start);
    }
  }
  function info(status){
    const at=now(),current=reset(at);
    // Extrapolate to UTC midnight. A minimum sample window avoids predicting
    // a full day's traffic from the requests immediately after startup.
    const remaining=Math.max(0,(day+1)*DAY-at);
    const forecast=current?Math.ceil(used+used*remaining/Math.max(3*HOUR,at-firstAt)):used;
    const safetyUntil=current?blockedUntil:Math.max(blockedUntil,day*DAY);
    // A clock safety pause is not evidence that the current data provider
    // is critically exhausted. The router consumes 'critical' as a possible
    // quota failover trigger; keep this local accounting fault at watch and
    // block optional transports explicitly instead.
    const pressure=!current?'watch':forecast>=limit||blockedUntil>at?'critical':forecast>=limit*.75?'watch':'normal';
    if(!configured)status='not_configured';
    else if(used>=limit)status='budget_exhausted';
    else if(safetyUntil>at)status='cooldown';
    else if(verifiedAt&&(!status||status==='connected'))status='verified';
    return {name,role,limit,used,forecast,pressure,latency:latency===null?null:Math.round(latency),blockedUntil:safetyUntil,verifiedAt:verifiedAt<=at?verifiedAt:0,clockRollback:!current,status:status||'pending'};
  }
  return {run,meter,info,observe,verify(){verifiedAt=now();},configured};
}

function storage(env,fetchImpl,now){
  const token=env.CLOUDFLARE_API_TOKEN,account=env.CLOUDFLARE_ACCOUNT_ID,ns=env.CLOUDFLARE_KV_NAMESPACE_ID?.trim().replaceAll("-","");
  const redisToken=env.UPSTASH_REDIS_REST_TOKEN,tursoToken=env.TURSO_AUTH_TOKEN;
  const secret=env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_KEY;
  const stores={
    // Essential database traffic is observed after the request. Only calls
    // made through run() are subject to the local hard cap.
    neon:budget('Neon','Primary database',5000,!!env.DATABASE_URL,now),
    redis:budget('Upstash Redis','Layout cache',500,!!(env.UPSTASH_REDIS_REST_URL&&redisToken),now),
    kv:budget('Cloudflare KV','Layout cache',200,!!(token&&account&&ns),now),
    d1:budget('Cloudflare D1','Layout replica',env.SUPABASE_REPLICA_DATABASE_URL?15000:400,!!(token&&account&&env.CLOUDFLARE_D1_DATABASE_ID),now),
    turso:budget('Turso','Layout replica',400,!!(env.TURSO_DATABASE_URL&&tursoToken),now),
    supabase:budget('Supabase','Encrypted snapshots',env.SUPABASE_REPLICA_DATABASE_URL?5000:32,!!((env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL)||env.SUPABASE_URL&&secret),now)
  };
  async function request(url,key,method,body,extra={},allowMissing=false){
    const r=await fetchImpl(url,{method,body,redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...extra}});
    if(allowMissing&&r.status===404)return null;
    if(!r.ok)throw Object.assign(Error('Request failed'),{status:r.status});
    return r;
  }
  const {redis,kv,d1,turso,supabase}=stores;
  // Partial counts only. These are successful operations observed by this
  // relay, never account totals. D1 reports the actual rows in response meta.
  for(const store of [d1,kv]){
    let day,counts;
    store.track=values=>{
      const at=now();
      if(store===d1&&Number.isSafeInteger(values.size_after)&&values.size_after>0&&
        (store.sizeAt===undefined||at>=store.sizeAt)){
        store.bytes=values.size_after;store.sizeAt=at;
      }
      const current=Math.floor(at/DAY);
      if(day===undefined||current>day){counts={};day=current;}
      for(const key of ['rows_read','rows_written','reads','writes']){
        if(Number.isSafeInteger(values[key])&&values[key]>=0)counts[key]=(counts[key]||0)+values[key];
      }
    };
    store.counts=()=>day===Math.floor(now()/DAY)?counts:{};
  }
  let activeMs=0,lastSeen,month;
  stores.neon.activity=()=>{
    const at=now(),current=new Date(at).toISOString().slice(0,7);
    if(current!==month){activeMs=0;lastSeen=undefined;month=current;}
    if(lastSeen!==undefined)activeMs+=Math.min(300000,Math.max(0,at-lastSeen));
    lastSeen=at;
  };
  stores.neon.computeHours=()=>lastSeen===undefined||new Date(now()).toISOString().slice(0,7)!==month?null:
    (activeMs+Math.min(300000,Math.max(0,now()-lastSeen)))*0.25/HOUR;
  redis.size=()=>redis.meter(async()=>{
    const url=endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io');
    const r=await (await request(url,redisToken,'POST',JSON.stringify(['INFO','memory']))).json();
    const match=/^used_memory:(\d+)/m.exec(r.result);
    return match?Number(match[1]):null;
  });
  redis.access=(id,value)=>redis.run(async()=>{
    const url=endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io');
    const key='ytmr:layout:v1:'+id;
    const r=await (await request(url,redisToken,'POST',JSON.stringify(value?['SET',key,value,'EX',3600]:['GET',key]))).json();
    if(r.error||value&&r.result!=='OK')throw Error();
    return r.result;
  });
  kv.access=(id,value)=>kv.run(async()=>{
    if(![account,ns].every(x=>/^[a-f0-9]{32}$/i.test(x)))throw Error();
    const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/storage/kv/namespaces/'+ns+'/values/ytmr-layout-v1-'+id;
    const r=await request(url+(value?'?expiration_ttl=86400':''),token,value?'PUT':'GET',value,{'Content-Type':'text/plain'},!value);
    if(!value){if(r)kv.track({reads:1});return r?r.text():null;}
    if(!(await r.json()).success)throw Error();
    kv.track({writes:1});
  });
  function sqlite(store,execute){
    let ready;
    store.access=async(id,value)=>{
      if(!ready)ready=store.run(()=>execute('CREATE TABLE IF NOT EXISTS ytmr_layout_replica_v1 (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',[]))
        .catch(e=>{ready=null;throw e;});
      await ready;
      return store.run(()=>execute(value?
        'INSERT INTO ytmr_layout_replica_v1(id,payload) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload':
        'SELECT payload FROM ytmr_layout_replica_v1 WHERE id=?',value?[id,value]:[id]));
    };
  }
  sqlite(d1,async(sql,args)=>(await createD1(env,fetchImpl,d1.track)(sql,args))[0]?.payload);
  async function tursoQuery(sql,args){
    const url=endpoint(env.TURSO_DATABASE_URL,'.turso.io',true)+'/v2/pipeline';
    const stmt={sql,args:args.map(value=>({type:'text',value}))};
    const r=await (await request(url,tursoToken,'POST',JSON.stringify({requests:[{type:'execute',stmt},{type:'close'}]}))).json();
    const result=r.results?.[0];
    if(result?.type!=='ok'||result.response?.type!=='execute')throw Error();
    return result.response.result.rows?.[0]?.[0]?.value;
  }
  sqlite(turso,tursoQuery);
  turso.size=()=>turso.meter(async()=>Number(await tursoQuery('SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()',[])));
  const bucket='ytmr-private-backups-v1';
  supabase.save=async(path,value)=>{
    if(typeof path==='string'&&path.startsWith('native-receipt-history-v1:'))throw Error('Immutable receipt history slot');
    if((env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL)){
      await supabase.run(()=>require('./supabase-postgres').savePostgres((env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL),path,value,supabase.run));
      supabase.verify();
      return;
    }
    const base=endpoint(env.SUPABASE_URL,'.supabase.co')+'/storage/v1/';
    const call=(route,method,body,headers,missing)=>supabase.run(()=>request(base+route,secret,method,body,{apikey:secret,...headers},missing));
    const existing=await call('bucket/'+bucket,'GET',undefined,{},true);
    if(!existing)await call('bucket','POST',JSON.stringify({id:bucket,name:bucket,public:false}));
    else if((await existing.json()).public!==false)throw Error('Unsafe bucket');
    await call('object/'+bucket+'/'+path,'POST',value,{'Content-Type':'application/octet-stream','x-upsert':'true'});
    const read=await call('object/authenticated/'+bucket+'/'+path,'GET');
    if(await read.text()!==value)throw Error('Snapshot verification failed');
    supabase.verify();
  };
  // Only the dedicated backup URL in the *same* verified official Supabase
  // usage project as the restricted live replica. No admin/primary URL
  // fallback, new bucket/table, API upload or quota probe.
  function dedicatedHistoryDestination(){
    try{
      const ref=env.SUPABASE_USAGE_PROJECT_REF,backup=new URL(env.SUPABASE_BACKUP_DATABASE_URL),live=new URL(env.SUPABASE_REPLICA_DATABASE_URL);
      if(!/^[a-z0-9]{20}$/.test(ref)||decodeURIComponent(backup.username)!=='ytmr_backup.'+ref||
       decodeURIComponent(live.username)!=='ytmr_live.'+ref||!/^([a-z0-9-]+)\.pooler\.supabase\.com$/.test(live.hostname)||
       backup.hostname!==live.hostname&&backup.hostname!=='db.'+ref+'.supabase.co'||backup.pathname!=='/postgres'||live.pathname!=='/postgres'||
       backup.search||backup.hash||!['','5432','6543'].includes(backup.port)||!backup.password)return null;
      const scoped=require('./supabase-postgres').connection(backup.toString());
      if(scoped.user!=='ytmr_backup.'+ref)return null;
      return backup.toString();
    }catch{return null;}
  }
  const historyUrl=dedicatedHistoryDestination();
  if(historyUrl){
    // Existing management collector and local optional budget are both
    // mandatory. No measured/estimated/provisional metric can authorize.
    const historyBudget=needed=>{const info=supabase.info();return dedicatedHistoryDestination()===historyUrl&&
      supabase.providerPressure?.()==='normal'&&supabase.manualPromotionReady?.()===true&&!supabase.deferOptional&&
      info.pressure==='normal'&&!info.clockRollback&&Number.isFinite(info.limit)&&Number.isFinite(info.used)&&
      info.limit-info.used>=Math.ceil(info.limit*.25)+needed;};
    supabase.nativeReceiptHistoryAvailable=()=>historyBudget(8);
    supabase.preserveNativeReceiptHistory=async(plan,verifyOwner)=>{
      const current=()=>typeof verifyOwner==='function'&&verifyOwner()===true&&historyBudget(1);
      if(!current()||!historyBudget(8))throw Error('Native receipt preservation unavailable');
      const result=await supabase.run(()=>require('./supabase-postgres').preserveNativeReceiptHistoryPostgres(historyUrl,plan,supabase.run,current));
      if(!current())throw Error('Native receipt preservation unconfirmed');supabase.verify();return result;
    };
    nativeReceiptHistoryBackupStores.set(supabase,Object.freeze({write:supabase.preserveNativeReceiptHistory,available:supabase.nativeReceiptHistoryAvailable,identity:require('./supabase-postgres').nativeReceiptHistoryDestinationDigest(historyUrl)}));
  }
  return stores;
}
module.exports={storage,budget,isNativeReceiptHistoryBackupStore,nativeReceiptHistoryBackupIdentity:x=>isNativeReceiptHistoryBackupStore(x)?nativeReceiptHistoryBackupStores.get(x).identity:null};
