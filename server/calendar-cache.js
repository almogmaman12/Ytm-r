// Private server-side snapshot store. Never served from public/.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const TTL=14*86400000, MAX_ROOMS=100, DELETE_CONFIRM_TTL=10*60000, MAX_DELETE_CONFIRMATIONS=1000;
function createCalendarCache(file,{now=Date.now,io=fs,warn=()=>console.warn('Calendar cache write failed; retaining memory copy.'),cloud=null,onStatus=()=>{}}={}){
  const data=new Map();
  const key=token=>crypto.createHash('sha256').update('ytmr-calendar-v1\0'+token).digest('hex');
  const valid=c=>c&&Number.isFinite(c.at)&&c.at>0&&now()-c.at<TTL&&c.at<=now()+60000&&Array.isArray(c.items);
  function discard(k,c,expiry){
    if(!data.delete(k))return false;
    // Only time expiry is physical retention cleanup. Memory capacity or
    // invalid/future timestamps never authorize deleting a durable row.
    if(cloud){
      const cutoff=now()-TTL;
      if(expiry&&Number.isSafeInteger(cutoff)&&Number.isFinite(c?.at)&&c.at<=cutoff)expiryDeletes.set(k,cutoff);
      else expiryDeletes.delete(k);
    }
    return true;
  }
  function prune(){let dirty=false;for(const [k,c] of data)if(!valid(c)){discard(k,c,true);dirty=true;}while(data.size>MAX_ROOMS){const k=data.keys().next().value;discard(k,data.get(k),false);dirty=true;}return dirty;}
  if(!cloud)try{const rows=JSON.parse(io.readFileSync(file,'utf8'));for(const row of Array.isArray(rows)?rows:[]){if(!Array.isArray(row))continue;const [k,c]=row;if(/^[0-9a-f]{64}$/.test(k)&&valid(c))data.set(k,{...c,items:c.items.slice(0,80)});}prune();}catch{}
  let lastWriteOk=true;
  const dirty=new Map(),saved=new Map(),failedKeys=new Set(),confirmedDeletes=new Map(),rejected=new Map(),expiryDeletes=new Map();
  const blockedDeletes=new Set();
  let inflight=null;
  // Only write changed content or refresh the durable timestamp every hour.
  // Queue changes per room; retry on failure without falling back to a temporary disk.
  function cloudDirty(){
    // A known rejected snapshot must not be retried on every sweep. Track
    // only exact current in-memory values; a changed snapshot can try again.
    for(const k of rejected.keys())if(!data.has(k)){rejected.delete(k);if(!dirty.has(k))failedKeys.delete(k);}
    for(const [k,c] of data){
      if(rejected.get(k)===c)continue;
      rejected.delete(k);
      const old=saved.get(k);
      if(!old||JSON.stringify([old.items,old.emptyConfirmed])!==JSON.stringify([c.items,c.emptyConfirmed])||c.at-old.at>=3600000)dirty.set(k,c);
      else if(dirty.has(k))dirty.set(k,c);
    }
    for(const k of new Set([...saved.keys(),...dirty.keys(),...expiryDeletes.keys()]))if(!data.has(k)){
      // Pending writes may still have committed. Resolve the exact pending
      // value, never replace it with a deletion based on cache eviction.
      if(dirty.has(k))continue;
      if(saved.has(k)&&expiryDeletes.has(k))dirty.set(k,Object.freeze({expireBefore:expiryDeletes.get(k)}));
      else{saved.delete(k);expiryDeletes.delete(k);}
    }
  }
  function flush(){
    if(!cloud)return Promise.resolve(true);
    if(inflight)return inflight;
    if(!dirty.size)return Promise.resolve(rejected.size===0);
    inflight=(async()=>{
      let allApplied=true;
      while(dirty.size){
        const entry=[...dirty].find(([key])=>!blockedDeletes.has(key));
        if(!entry)break;
        const [k,c]=entry;
        const cutoff=c?.expireBefore,expiry=cutoff!==undefined,explicit=c===null;
        let outcome;
        try{
          outcome=await cloud.writeSnapshot(k,expiry?null:c,cutoff);
          const allowed=expiry?['removed','not_applied']:explicit?['removed','absent']:['persisted','not_applied'];
          if(!outcome||typeof outcome!=='object'||Array.isArray(outcome)||Object.keys(outcome).length!==1||!Object.hasOwn(outcome,'status')||!allowed.includes(outcome.status))throw Error('Calendar snapshot outcome unconfirmed');
        }
        catch{if(expiry||explicit){saved.delete(k);if(dirty.get(k)===c)blockedDeletes.add(k);}
          if(lastWriteOk)warn();lastWriteOk=false;if(!failedKeys.has(k)){failedKeys.add(k);onStatus(k,false);}return false;}
        if(!expiry&&!explicit&&outcome.status==='not_applied'){
          // The authoritative row is not this snapshot. Do not keep an old
          // saved floor or delete an unseen newer row when this cache expires.
          saved.delete(k);allApplied=false;
          if(data.get(k)===c)rejected.set(k,c);
          if(dirty.get(k)===c){dirty.delete(k);expiryDeletes.delete(k);}
          if(!data.has(k)&&!dirty.has(k)){rejected.delete(k);failedKeys.delete(k);}
          else if(!failedKeys.has(k)){failedKeys.add(k);onStatus(k,false);}
          lastWriteOk=true;
          continue;
        }
        rejected.delete(k);
        if(failedKeys.delete(k))onStatus(k,true);
        if(expiry||explicit){
          saved.delete(k);
          if(explicit){
            // Only confirmed *explicit* removal can suppress disabled frames.
            // Conditional retention cleanup may have matched no row.
            confirmedDeletes.delete(k);confirmedDeletes.set(k,now());
            while(confirmedDeletes.size>MAX_DELETE_CONFIRMATIONS)confirmedDeletes.delete(confirmedDeletes.keys().next().value);
          }
        }else{
          if(data.has(k))saved.set(k,c);else saved.delete(k);
          confirmedDeletes.delete(k);
        }
        if(dirty.get(k)===c){
          dirty.delete(k);
          if(!expiry&&!explicit&&!data.has(k)&&expiryDeletes.has(k)){
            dirty.set(k,Object.freeze({expireBefore:expiryDeletes.get(k)}));
          }else if(expiry||explicit||!data.has(k))expiryDeletes.delete(k);
        }
        lastWriteOk=true;
      }
      return allApplied&&rejected.size===0&&dirty.size===0;
    })().finally(()=>{inflight=null;});
    return inflight;
  }
  async function init(){
    if(!cloud)return;
    // Startup retries are full reloads, not merges. Never resurrect a
    // snapshot removed from the database after an earlier startup attempt.
    // Do not discard a pending live update to reload a snapshot.
    if(inflight||dirty.size)throw Error('Calendar cache has pending changes');
    const rows=await cloud.loadSnapshots(now());
    if(!Array.isArray(rows)||inflight||dirty.size)throw Error('Calendar cache reload unconfirmed');
    const next=new Map();
    for(const row of rows){
      if(!Array.isArray(row)||row.length!==2)throw Error('Calendar cache reload unconfirmed');
      const [k,c]=row;
      if(/^[0-9a-f]{64}$/.test(k)&&valid(c))next.set(k,c);
    }
    while(next.size>MAX_ROOMS)next.delete(next.keys().next().value);
    // Load does not itself create a pending write/delete, even when a
    // previous cache contained entries no longer present in the result.
    data.clear();saved.clear();failedKeys.clear();confirmedDeletes.clear();rejected.clear();expiryDeletes.clear();blockedDeletes.clear();
    for(const [k,c] of next){data.set(k,c);saved.set(k,c);}
    lastWriteOk=true;
  }
  function persist(){
    if(cloud){cloudDirty();void flush();return;}
    try{io.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});io.writeFileSync(file+'.tmp',JSON.stringify([...data]),{mode:0o600});io.renameSync(file+'.tmp',file);lastWriteOk=true;}
    catch{if(lastWriteOk)warn();lastWriteOk=false;}
  }
  function get(token){
    const k=key(token),c=data.get(k);
    if(!valid(c)){if(discard(k,c,true))persist();return null;}
    return {...c,type:'calendar',status:'cached',items:c.items.map(x=>({...x,live:false}))};
  }
  function put(token,value){
    const k=key(token),previous=data.get(k);
    if(!valid(value))return false;
    if(valid(previous)&&(previous.at>value.at||(!value.items.length&&previous.items.length&&value.emptyConfirmed!==true)))return false;
    const snapshot={type:'calendar',status:'cached',at:value.at,items:value.items.slice(0,80).map(x=>({...x,live:false})),emptyConfirmed:value.emptyConfirmed===true};
    if(JSON.stringify(previous)===JSON.stringify(snapshot)){if(!lastWriteOk)persist();return true;}
    confirmedDeletes.delete(k);expiryDeletes.delete(k);blockedDeletes.delete(k);data.delete(k);data.set(k,snapshot);prune();persist();return true;
  }
  function remove(token){
    const k=key(token);
    if(cloud){
      const hadData=data.delete(k),confirmed=confirmedDeletes.get(k),at=now();
      rejected.delete(k);expiryDeletes.delete(k);
      if(!hadData&&!saved.has(k)&&!dirty.has(k)&&!failedKeys.has(k)&&confirmed!==undefined&&at>=confirmed&&at-confirmed<DELETE_CONFIRM_TTL)return;
      // A new authenticated disabled frame may explicitly retry an uncertain
      // deletion; background sweeps alone must never blindly replay it.
      blockedDeletes.delete(k);dirty.set(k,null);persist();
    }else if(data.delete(k))persist();
  }
  function sweep(){if(prune()||!lastWriteOk||dirty.size)persist();}
  function diagnostics(token){
    const k=key(token),current=get(token),durable=saved.get(k);
    return {mode:cloud?'neon':'file',at:current?.at||null,count:current?.items.length||0,
      savedAt:cloud?(valid(durable)?durable.at:null):(lastWriteOk?current?.at||null:null),
      pending:!!cloud&&dirty.has(k),writeFailed:cloud?failedKeys.has(k):!lastWriteOk};
  }
  return {get,put,remove,sweep,init,flush,diagnostics};
}
module.exports={createCalendarCache,TTL};
