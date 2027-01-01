'use strict';
const crypto=require('node:crypto');
const {roomKey}=require('./calendar-neon');
const {activityExpectedRows,activityMissingRows,confirmActivityBatch,activityLookup,activityReturning}=require('./cloud-batch-ops');
const TTL=30*86400000, LIMIT=200;
const TYPES=new Set(['paired','connected','disconnected','renamed','paused','resumed','calendar_allowed','calendar_denied','profile_changed','removed','signed_out','playback','queue','volume','playlist']);
function createActivity(query,{operations=null,schemaInitializer=null,now=Date.now,id=()=>crypto.randomBytes(16).toString('hex'),warn=()=>console.warn('Device activity could not be saved; will retry.')}={}){
  if(operations&&['pruneActivity','readActivity','appendActivity'].some(name=>typeof operations[name]!=='function'))throw Error('Invalid activity operation adapter');
  let pending=[],memory=[],flight=null,lastPrune=0,failed=false;
  async function init(){
    if(!query)return;
    if(schemaInitializer){if(!operations)throw Error('Provider operations required');await schemaInitializer();}
    else {await query('CREATE TABLE IF NOT EXISTS ytmr_device_activity_v1 (id text PRIMARY KEY,room_key text NOT NULL,at_ms bigint NOT NULL,data jsonb NOT NULL)');
    await query('CREATE INDEX IF NOT EXISTS ytmr_activity_room_at_v1 ON ytmr_device_activity_v1 (room_key,at_ms DESC)');}
    if(operations)await operations.pruneActivity(String(now()-TTL));else await query('DELETE FROM ytmr_device_activity_v1 WHERE at_ms <= $1::bigint',[String(now()-TTL)]);
    lastPrune=now();
  }
  function record(token,device,type){
    if(!device||!TYPES.has(type))return;
    const row={id:id(),room_key:roomKey(token),at:now(),deviceId:device.id,name:String(device.name||'Phone').slice(0,24),type};
    if(query){pending.push(row);if(pending.length>1000){pending.shift();if(!failed)warn();failed=true;}}
    else{memory.push(row);memory=memory.filter(r=>r.at>now()-TTL).slice(-1000);}
  }
  async function flush(){
    if(!query)return true;
    if(flight)return flight;
    if(!pending.length&&now()-lastPrune<86400000)return true;
    flight=(async()=>{
      const batch=pending.slice();
      try{
        if(batch.length){
          const expected=activityExpectedRows(batch.map(({room_key,...row})=>({id:row.id,room_key,at_ms:String(row.at),data:JSON.stringify(row)})));
          let confirmed;
          if(operations)confirmed=await operations.appendActivity(expected);
          else{
            const result=await query(`INSERT INTO ytmr_device_activity_v1 (id,room_key,at_ms,data)
              SELECT x->>'id',x->>'room_key',(x->>'at')::bigint,x - 'room_key' FROM jsonb_array_elements($1::jsonb) AS t(x)
              ON CONFLICT (id) DO NOTHING RETURNING `+activityReturning,[JSON.stringify(batch)]);
            const missing=activityMissingRows(result,expected);
            confirmed=result;
            if(missing.length){
              const lookup=activityLookup('postgres',missing);
              const recovered=await query(lookup.sql,lookup.params);
              confirmed=[...result,...confirmActivityBatch(recovered,missing)];
            }
          }
          confirmActivityBatch(confirmed,expected);
          const done=new Set(batch);pending=pending.filter(r=>!done.has(r));
        }
        if(now()-lastPrune>=86400000){
          if(operations)await operations.pruneActivity(String(now()-TTL));else await query('DELETE FROM ytmr_device_activity_v1 WHERE at_ms <= $1::bigint',[String(now()-TTL)]);lastPrune=now();
        }
        failed=false;return true;
      }catch{if(!failed)warn();failed=true;return false;}
    })().finally(()=>{flight=null;});
    return flight;
  }
  async function list(token,deviceId=''){
    const key=roomKey(token),cutoff=now()-TTL;
    let rows=[];
    const before=query?pending.slice():[];
    if(query){
      const result=operations?await operations.readActivity(key,String(cutoff),deviceId):await query("SELECT data::text AS data FROM ytmr_device_activity_v1 WHERE room_key=$1 AND at_ms>$2::bigint AND ($3::text='' OR data->>'deviceId'=$3) ORDER BY at_ms DESC,id DESC LIMIT 200",[key,String(cutoff),deviceId]);
      rows=result.map(r=>JSON.parse(r.data));
    }
    for(const row of (query?[...before,...pending]:memory))if(row.room_key===key&&row.at>cutoff&&(!deviceId||row.deviceId===deviceId))rows.push(row);
    const unique=new Map(rows.map(r=>[r.id,r]));
    return [...unique.values()].sort((a,b)=>b.at-a.at).slice(0,LIMIT).map(({id,at,deviceId,name,type})=>({id,at,deviceId,name,type}));
  }
  return {init,record,flush,list,mode:query?'neon':'memory',pending:()=>pending.length};
}
module.exports={createActivity};
