'use strict';
const crypto=require('node:crypto');
const {TTL}=require('./calendar-cache');
const roomKey=token=>crypto.createHash('sha256').update('ytmr-calendar-v1\0'+token).digest('hex');
const hashKey=key=>crypto.createHash('sha256').update(key).digest('hex');
function createCalendarCloud(query,operations=null,{schemaInitializer=null}={}){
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
    return rows.map(r=>[r.room_key,JSON.parse(r.data)]).reverse();
  }
  async function writeSnapshot(key,snapshot){
    if(operations){
      if(!snapshot)return operations.deleteCalendar(key);
      return operations.saveCalendar({room_key:key,at_ms:String(snapshot.at),data:JSON.stringify(snapshot)});
    }
    if(!snapshot)return query('DELETE FROM ytmr_calendar_v1 WHERE room_key=$1',[key]);
    return query(`INSERT INTO ytmr_calendar_v1 (room_key,at_ms,data) VALUES ($1,$2::bigint,$3::jsonb)
      ON CONFLICT (room_key) DO UPDATE SET at_ms=EXCLUDED.at_ms,data=EXCLUDED.data
      WHERE ytmr_calendar_v1.at_ms<=EXCLUDED.at_ms`,[key,String(snapshot.at),JSON.stringify(snapshot)]);
  }
  async function vapid(candidate){
    let rows;
    if(operations)rows=await operations.loadNotificationKey(JSON.stringify(candidate));
    else{
      await query("INSERT INTO ytmr_private_config_v1 (name,data) VALUES ('vapid-v1',$1::jsonb) ON CONFLICT DO NOTHING",[JSON.stringify(candidate)]);
      rows=await query("SELECT data::text AS data FROM ytmr_private_config_v1 WHERE name='vapid-v1'");
    }
    if(rows.length!==1)throw Error('Missing persistent notification key');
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
    return rows.map(r=>({url:r.endpoint,roomKey:r.room_key,sent:JSON.parse(r.sent),keys:r.push_keys?JSON.parse(r.push_keys):null}));
  }
  async function subscribe(url,key,keyId,keys){
    if(operations)return operations.subscribe(url,key,keyId,keys?JSON.stringify(keys):null);
    await query(`INSERT INTO ytmr_push_v1 (endpoint,room_key,key_id,push_keys) VALUES ($1,$2,$3,$4::jsonb)
      ON CONFLICT (endpoint) DO UPDATE SET room_key=EXCLUDED.room_key,key_id=EXCLUDED.key_id,push_keys=EXCLUDED.push_keys,
      sent=CASE WHEN ytmr_push_v1.room_key=EXCLUDED.room_key AND ytmr_push_v1.key_id=EXCLUDED.key_id THEN ytmr_push_v1.sent ELSE '{}'::jsonb END`,[url,key,keyId,keys?JSON.stringify(keys):null]);
  }
  async function unsubscribe(url,key,keyId){
    if(operations)return operations.unsubscribe(url,key,keyId);
    await query('DELETE FROM ytmr_push_v1 WHERE endpoint=$1 AND room_key=$2 AND key_id=$3',[url,key,keyId]);
  }
  async function saveSent(url,key,keyId,sent){
    if(operations)return operations.recordNotifications(url,key,keyId,JSON.stringify(sent));
    await query('UPDATE ytmr_push_v1 SET sent=$4::jsonb WHERE endpoint=$1 AND room_key=$2 AND key_id=$3',[url,key,keyId,JSON.stringify(sent)]);
  }
  return {init,loadSnapshots,writeSnapshot,vapid,loadSubscriptions,subscribe,unsubscribe,saveSent};
}
module.exports={createCalendarCloud,roomKey,hashKey};
