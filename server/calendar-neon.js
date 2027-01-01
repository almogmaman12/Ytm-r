'use strict';
const crypto=require('node:crypto');
const {TTL}=require('./calendar-cache');
const {canonicalJson,encodeValue}=require('./cloud-portable');
const {pushMutationReturning,confirmPushMutation,confirmCalendarRows,confirmCalendarSave}=require('./cloud-operations');
const roomKey=token=>crypto.createHash('sha256').update('ytmr-calendar-v1\0'+token).digest('hex');
const hashKey=key=>crypto.createHash('sha256').update(key).digest('hex');
function confirmCalendarDeletion(rows,key,cutoff=undefined){
  if(Array.isArray(rows)&&rows.length===0)return Object.freeze({status:cutoff===undefined?'absent':'not_applied'});
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||
    !['room_key','at_ms'].every(k=>Object.hasOwn(row,k))||row.room_key!==key||typeof row.at_ms!=='string')throw Error('Calendar deletion outcome unconfirmed');
  try{const at=BigInt(encodeValue('int64',row.at_ms));if(at<0n||cutoff!==undefined&&at>BigInt(cutoff))throw Error();}catch{throw Error('Calendar deletion outcome unconfirmed');}
  return Object.freeze({status:'removed'});
}
function createCalendarCloud(query,operations=null,{schemaInitializer=null,calendarJournal=null}={}){
  // Separate staged, non-production service. Do not expose ordinary calendar,
  // consent, subscription, notification or read-shaped mutation methods here.
  if(calendarJournal!==null){
    if(!query||!operations||typeof schemaInitializer!=='function'||!require('./cloud-named-dispatch').isStagedCalendarCapability(calendarJournal,operations))
      throw Error('Staged calendar capability unavailable');
    const outcome=status=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false});
    async function writeSnapshotJournaled(scope,snapshot,request,context){
      let data,intent;
      try{
        if(typeof scope!=='string'||!/^[0-9a-f]{64}$/.test(scope)||!context||typeof context!=='object')return outcome('invalid_request');
        const raw=JSON.stringify({snapshot,request});
        if(typeof raw!=='string'||Buffer.byteLength(raw)>1024*1024)return outcome('invalid_request');
        ({snapshot:data,request:intent}=JSON.parse(raw));
        if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(data.items)||!data.items.length||
          !Number.isSafeInteger(data.at)||data.at<=0||!intent||typeof intent!=='object'||Array.isArray(intent)||
          Object.keys(intent).length!==4||!['type','operation','expectedHead','time'].every(k=>Object.hasOwn(intent,k))||
          intent.type!=='calendar-refresh'||intent.time!==data.at||intent.operation?.scope!==scope||
          JSON.stringify(intent.operation.snapshot)!==JSON.stringify(data))return outcome('invalid_request');
      }catch{return outcome('invalid_request');}
      try{if(await schemaInitializer()!==true)return outcome('unavailable_unqualified');}catch{return outcome('unavailable_unqualified');}
      try{
        const result=await calendarJournal.submit(intent,context);
        if(!result||result.applicationAck!==false||result.authorityGranted!==false||result.productionEligible!==false)return outcome('pending_confirmation');
        const safe=['committed_fixture_verified','pending_confirmation','invalid_request','requires_conflict_resolution','unavailable_unqualified','admission_unconfirmed','authority_changed','qualification_changed','busy'];
        return outcome(safe.includes(result.status)?result.status:'pending_confirmation');
      }catch{return outcome('pending_confirmation');}
    }
    return Object.freeze({writeSnapshotJournaled,mode:'staged-calendar-refresh',productionEligible:false});
  }
  async function init(){
    if(schemaInitializer){if(!operations)throw Error('Provider operations required');await schemaInitializer();return;}
    await query('CREATE TABLE IF NOT EXISTS ytmr_calendar_v1 (room_key text PRIMARY KEY, at_ms bigint NOT NULL, data jsonb NOT NULL)');
    await query("CREATE TABLE IF NOT EXISTS ytmr_push_v1 (endpoint text PRIMARY KEY, room_key text NOT NULL, key_id text NOT NULL, sent jsonb NOT NULL DEFAULT '{}'::jsonb)");
    await query("ALTER TABLE ytmr_push_v1 ADD COLUMN IF NOT EXISTS push_keys jsonb");
    await query('CREATE TABLE IF NOT EXISTS ytmr_private_config_v1 (name text PRIMARY KEY, data jsonb NOT NULL)');
  }
  async function loadSnapshots(now=Date.now()){
    let rows;
    if(operations)rows=await operations.loadCalendar(String(now-TTL));
    else{
      await query('DELETE FROM ytmr_calendar_v1 WHERE at_ms <= $1::bigint',[String(now-TTL)]);
      rows=await query('SELECT room_key, data::text AS data FROM ytmr_calendar_v1 ORDER BY at_ms DESC LIMIT 100');
    }
    return confirmCalendarRows(rows,['room_key','data']).map(r=>[r.room_key,JSON.parse(r.data)]).reverse();
  }
  async function writeSnapshot(key,snapshot,cutoff=undefined){
    if(!snapshot){
      if(cutoff!==undefined&&!Number.isSafeInteger(cutoff))throw Error('Invalid calendar expiry cutoff');
      const projection=' RETURNING room_key,CAST(at_ms AS TEXT) AS at_ms';
      const rows=operations?await operations.deleteCalendar(key,cutoff===undefined?undefined:String(cutoff)):
        await (cutoff===undefined?query('DELETE FROM ytmr_calendar_v1 WHERE room_key=$1'+projection,[key]):
          query('DELETE FROM ytmr_calendar_v1 WHERE room_key=$1 AND at_ms<=$2::bigint'+projection,[key,String(cutoff)]));
      return confirmCalendarDeletion(rows,key,cutoff);
    }
    if(cutoff!==undefined)throw Error('Unexpected calendar expiry cutoff');
    const at=String(snapshot.at),data=canonicalJson(JSON.stringify(snapshot));
    const rows=operations?await operations.saveCalendar({room_key:key,at_ms:at,data}):
      await query(`INSERT INTO ytmr_calendar_v1 (room_key,at_ms,data) VALUES ($1,$2::bigint,$3::jsonb)
      ON CONFLICT (room_key) DO UPDATE SET at_ms=EXCLUDED.at_ms,data=EXCLUDED.data
      WHERE ytmr_calendar_v1.at_ms<EXCLUDED.at_ms OR (ytmr_calendar_v1.at_ms=EXCLUDED.at_ms AND ytmr_calendar_v1.data=EXCLUDED.data)
      RETURNING room_key,CAST(at_ms AS TEXT) AS at_ms,data::text AS data`,[key,at,data]);
    // Empty confirmed result is an intentional stale/conflicting no-op,
    // not persisted. Never infer success from transport acknowledgement alone.
    const verified=confirmCalendarSave(rows,{room_key:key,at_ms:at,data});
    if(verified.length===0)return Object.freeze({status:'not_applied'});
    return Object.freeze({status:'persisted'});
  }
  async function vapid(candidate){
    let rows;
    if(operations)rows=await operations.loadNotificationKey(JSON.stringify(candidate));
    else{
      await query("INSERT INTO ytmr_private_config_v1 (name,data) VALUES ('vapid-v1',$1::jsonb) ON CONFLICT DO NOTHING",[JSON.stringify(candidate)]);
      rows=await query("SELECT name,data::text AS data FROM ytmr_private_config_v1 WHERE name='vapid-v1'");
    }
    confirmCalendarRows(rows,['name','data'],'Notification key load unconfirmed');
    if(rows.length!==1||rows[0].name!=='vapid-v1'||typeof rows[0].data!=='string')throw Error('Missing persistent notification key');
    return JSON.parse(rows[0].data);
  }
  async function loadSubscriptions(keyId){
    // Old keys cannot send to existing subscriptions. Drop stale records on key rotation.
    let rows;
    if(operations)rows=await operations.loadSubscriptions(keyId);
    else{
      await query('DELETE FROM ytmr_push_v1 WHERE key_id<>$1',[keyId]);
      rows=await query('SELECT endpoint,room_key,sent::text AS sent,push_keys::text AS push_keys FROM ytmr_push_v1 WHERE key_id=$1',[keyId]);
    }
    return confirmCalendarRows(rows,['endpoint','room_key','sent','push_keys'],'Notification subscription load unconfirmed').map(r=>({url:r.endpoint,roomKey:r.room_key,sent:JSON.parse(r.sent),keys:r.push_keys?JSON.parse(r.push_keys):null}));
  }
  async function subscribe(url,key,keyId,keys){
    try{
      [url,key,keyId].forEach(value=>encodeValue('text',value));
      const data=keys?JSON.stringify(keys):null;
      const rows=operations?await operations.subscribe(url,key,keyId,data):
        await query(`INSERT INTO ytmr_push_v1 (endpoint,room_key,key_id,push_keys) VALUES ($1,$2,$3,$4::jsonb)
        ON CONFLICT (endpoint) DO UPDATE SET room_key=EXCLUDED.room_key,key_id=EXCLUDED.key_id,push_keys=EXCLUDED.push_keys,
        sent=CASE WHEN ytmr_push_v1.room_key=EXCLUDED.room_key AND ytmr_push_v1.key_id=EXCLUDED.key_id THEN ytmr_push_v1.sent ELSE '{}'::jsonb END
        RETURNING ${pushMutationReturning('postgres','subscribe')}`,[url,key,keyId,data]);
      return confirmPushMutation(rows,'subscribe',url,key,keyId);
    }catch{throw Error('Notification registration unconfirmed');}
  }
  async function unsubscribe(url,key,keyId){
    try{
      [url,key,keyId].forEach(value=>encodeValue('text',value));
      const rows=operations?await operations.unsubscribe(url,key,keyId):
        await query('DELETE FROM ytmr_push_v1 WHERE endpoint=$1 AND room_key=$2 AND key_id=$3 RETURNING '+pushMutationReturning('postgres','unsubscribe'),[url,key,keyId]);
      return confirmPushMutation(rows,'unsubscribe',url,key,keyId);
    }catch{throw Error('Notification deletion unconfirmed');}
  }
  async function saveSent(url,key,keyId,sent){
    try{
      [url,key,keyId].forEach(value=>encodeValue('text',value));
      const data=JSON.stringify(sent);
      const rows=operations?await operations.recordNotifications(url,key,keyId,data):
        await query('UPDATE ytmr_push_v1 SET sent=$4::jsonb WHERE endpoint=$1 AND room_key=$2 AND key_id=$3 RETURNING '+pushMutationReturning('postgres','sent'),[url,key,keyId,data]);
      return confirmPushMutation(rows,'sent',url,key,keyId);
    }catch{throw Error('Notification delivery status unconfirmed');}
  }
  return {init,loadSnapshots,writeSnapshot,vapid,loadSubscriptions,subscribe,unsubscribe,saveSent};
}
module.exports={createCalendarCloud,roomKey,hashKey,confirmCalendarDeletion};
