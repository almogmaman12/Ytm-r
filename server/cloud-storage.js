'use strict';
const {createD1}=require('./cloudflare-d1');
const {endpoint}=require('./cloud-probes');
const DAY=86400000;

function budget(name,role,limit,configured,now){
  let day=-1,used=0,blockedUntil=0,failures=0,verifiedAt=0;
  function reset(){
    const today=Math.floor(now()/DAY);
    if(today!==day){day=today;used=0;}
  }
  async function run(fn){
    reset();
    if(!configured||now()<blockedUntil||used>=limit)throw Error('Provider paused');
    used++;
    try{
      const value=await fn();
      if(blockedUntil<=now()){failures=0;blockedUntil=0;}
      return value;
    }catch(e){
      blockedUntil=Math.max(blockedUntil,now()+(e.status===429?DAY:Math.min(3600000,60000*2**Math.min(6,failures++))));
      throw Error('Provider unavailable');
    }
  }
  function info(status){
    reset();
    if(!configured)status='not_configured';
    else if(used>=limit)status='budget_exhausted';
    else if(blockedUntil>now())status='cooldown';
    else if(verifiedAt)status='verified';
    return {name,role,limit,used,blockedUntil,verifiedAt,status:status||'pending'};
  }
  return {run,info,verify(){verifiedAt=now();},configured};
}

function storage(env,fetchImpl,now){
  const token=env.CLOUDFLARE_API_TOKEN,account=env.CLOUDFLARE_ACCOUNT_ID,ns=env.CLOUDFLARE_KV_NAMESPACE_ID?.trim().replaceAll("-","");
  const redisToken=env.UPSTASH_REDIS_REST_TOKEN,tursoToken=env.TURSO_AUTH_TOKEN;
  const secret=env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_KEY;
  const stores={
    redis:budget('Upstash Redis','Layout cache',500,!!(env.UPSTASH_REDIS_REST_URL&&redisToken),now),
    kv:budget('Cloudflare KV','Layout cache',200,!!(token&&account&&ns),now),
    d1:budget('Cloudflare D1','Layout replica',400,!!(token&&account&&env.CLOUDFLARE_D1_DATABASE_ID),now),
    turso:budget('Turso','Layout replica',400,!!(env.TURSO_DATABASE_URL&&tursoToken),now),
    supabase:budget('Supabase','Encrypted snapshots',32,!!((env.SUPABASE_BACKUP_DATABASE_URL||env.SUPABASE_DATABASE_URL)||env.SUPABASE_URL&&secret),now)
  };
  async function request(url,key,method,body,extra={},allowMissing=false){
    const r=await fetchImpl(url,{method,body,redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...extra}});
    if(allowMissing&&r.status===404)return null;
    if(!r.ok)throw Object.assign(Error('Request failed'),{status:r.status});
    return r;
  }
  const {redis,kv,d1,turso,supabase}=stores;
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
    if(!value)return r?r.text():null;
    if(!(await r.json()).success)throw Error();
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
  sqlite(d1,async(sql,args)=>(await createD1(env,fetchImpl)(sql,args))[0]?.payload);
  sqlite(turso,async(sql,args)=>{
    const url=endpoint(env.TURSO_DATABASE_URL,'.turso.io',true)+'/v2/pipeline';
    const stmt={sql,args:args.map(value=>({type:'text',value}))};
    const r=await (await request(url,tursoToken,'POST',JSON.stringify({requests:[{type:'execute',stmt},{type:'close'}]}))).json();
    const result=r.results?.[0];
    if(result?.type!=='ok'||result.response?.type!=='execute')throw Error();
    return result.response.result.rows?.[0]?.[0]?.value;
  });
  const bucket='ytmr-private-backups-v1';
  supabase.save=async(path,value)=>{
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
  return stores;
}
module.exports={storage,budget};
