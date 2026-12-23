'use strict';
const crypto=require('node:crypto');
const {promisify}=require('node:util');
const gzip=promisify(require('node:zlib').gzip);
const {storage}=require('./cloud-storage');
const {cleanLayout}=require('./phone-layout');
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');

function codec(secret){
  const key=crypto.hkdfSync('sha256',secret,'ytmr-cloud-v1','storage',32);
  function seal(data,context){
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(context));
    const body=Buffer.concat([cipher.update(data),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
  }
  function open(value,context){
    const bytes=Buffer.from(value,'base64');
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
  }
  return {seal,open};
}

// A single SELECT gives every table the same PostgreSQL snapshot. Keep the
// JSON text intact so bigint values survive export without JS rounding.
async function snapshot(query){
  const tables=await query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename ~ '^ytmr_[a-z0-9_]+_v[0-9]+$' ORDER BY tablename");
  if(!tables.length||tables.some(t=>!/^ytmr_[a-z0-9_]+_v[0-9]+$/.test(t.tablename)))throw Error('Missing schema');
  const fields=tables.map(({tablename:t})=>"'"+t+"',(SELECT coalesce(json_agg(r),'[]'::json) FROM public."+t+" r)");
  const [row]=await query('SELECT json_build_object('+fields.join(',')+')::text AS payload');
  if(!row?.payload||Buffer.byteLength(row.payload)>4*1024*1024)throw Error('Snapshot size');
  return gzip(row.payload);
}

function createManager({primary,query,probes,serviceHealth,env=process.env,now=Date.now,stores=storage(env,globalThis.fetch,now)}){
  const secret=env.CLOUD_BACKUP_KEY||env.DATABASE_URL;
  const crypt=secret?codec(secret):null;
  const replicas=['redis','kv','d1','turso'].map(k=>stores[k]).filter(s=>s.configured);
  const records=new Map(),locks=new Map();
  let hits=0,misses=0,recoveries=0,backupAt=0,backupFlight;
  let backupStatus=query&&crypt&&stores.supabase.configured?'scheduled':'not_configured';

  // Serialize primary operations per room. Forget the proof BEFORE a write,
  // including when the response is lost. Never queue or retry a Neon write.
  function serial(room,fn){
    const p=(locks.get(room)||Promise.resolve()).catch(()=>{}).then(fn);
    locks.set(room,p);
    return p.finally(()=>{if(locks.get(room)===p)locks.delete(room);});
  }
  async function replicate(room,r){
    if(r.busy||records.get(room)!==r)return;
    r.busy=true;
    await Promise.all([...r.pending].map(async store=>{
      try{
        await store.access(r.id,r.value);
        if(await store.access(r.id)===r.value){store.verify();r.pending.delete(store);}
      }catch{/* bounded retry on the next maintenance pass */}
    }));
    r.busy=false;
  }
  function remember(room,data,at){
    if(!crypt||!replicas.length||!data.layout){records.delete(room);return;}
    const id=digest('layout:'+room);
    const raw=JSON.stringify(data),prev=records.get(room);
    if(prev?.hash===digest(raw)){prev.at=at;return;}
    const r={id,at,hash:digest(raw),value:crypt.seal(raw,id),pending:new Set(replicas)};
    if(records.size>=128)records.delete(records.keys().next().value);
    records.set(room,r);
    void replicate(room,r);
  }
  async function read(r,choices){
    for(const store of choices){
      if(r.pending.has(store))continue;
      try{
        const value=await store.access(r.id);
        if(value!==r.value){r.pending.add(store);continue;}
        const raw=crypt.open(value,r.id).toString();
        if(digest(raw)===r.hash)return JSON.parse(raw);
      }catch{/* continue with another verified copy */}
    }
  }
  const layout={
    save:(room,input)=>serial(room,async()=>{
      const layout=cleanLayout(input);
      records.delete(room);
      const at=now();
      const result=await primary.save(room,layout);
      remember(room,{layout,updated:result.updated},at);
      return result;
    }),
    load:room=>serial(room,async()=>{
      const r=records.get(room);
      if(r&&now()>=r.at&&now()-r.at<5000){
        const cached=await read(r,[stores.redis,stores.kv]);
        if(cached&&now()>=r.at&&now()-r.at<5000){hits++;return cached;}
      }
      misses++;
      try{
        const at=now();
        const data=await primary.load(room);
        remember(room,data,at);
        return data;
      }catch(e){
        if(r&&now()>=r.at&&now()-r.at<5000){
          const verified=await read(r,replicas);
          if(verified&&now()>=r.at&&now()-r.at<5000){recoveries++;return verified;}
        }
        throw e;
      }
    })
  };
  function backup(){
    if(backupStatus==='not_configured'||backupFlight||now()-backupAt<86400000&&backupAt)return backupFlight;
    if(['budget_exhausted','cooldown'].includes(stores.supabase.info().status))return;
    backupStatus='running';
    backupFlight=(async()=>{
      const path='snapshot-'+Math.floor(now()/86400000)%7+'.gz.enc';
      const value=crypt.seal(await snapshot(query),path);
      await stores.supabase.save(path,value);
      backupAt=now();backupStatus='verified';
    })().catch(()=>{backupStatus='failed';}).finally(()=>{console.log('Encrypted cloud snapshot:',backupStatus);backupFlight=null;});
    return backupFlight;
  }
  function start(){
    if(!query)return;
    const tick=()=>{
      for(const [room,r] of records){
        if(now()-r.at>=3600000)records.delete(room);
        else if(r.pending.size)void replicate(room,r);
      }
    };
    setInterval(tick,60000).unref();
    setInterval(backup,3600000).unref();
    setTimeout(backup,30000).unref();
  }
  async function report(){
    const [checks,health]=await Promise.all([probes.probe(),serviceHealth.probe()]);
    const providers=[{name:'Neon',role:'Primary database',status:health.neon.status},
      ...Object.entries(stores).map(([name,s])=>s.info(checks.providers[name]))];
    const pending=[...records.values()].reduce((n,r)=>n+r.pending.size,0);
    return {providers,hits,misses,recoveries,pending,backupAt,backupStatus,primary:query?'Neon':'Local',checkedAt:checks.at};
  }
  return {layout,report,start,backup};
}
module.exports={createManager,codec,snapshot};
