'use strict';
// Server-only, gated adapter API. No client-supplied identifiers or SQL.
// All authentication, room ownership and writer fencing remain required
// above these operations. A portable transport cannot elect a primary.
const {statements,encodeValue,schemas,canonicalJson,canonicalRow}=require('./cloud-portable');
const {createAppOps}=require('./cloud-app-ops');
const {createBatchOps}=require('./cloud-batch-ops');
const aggregate=require('./cloud-exact-aggregate');
const dialects=Object.freeze({Neon:'postgres',Supabase:'postgres','Cloudflare D1':'d1',Turso:'turso'});
// On the existing backup schema a scoped DELETE returning no matching row
// is idempotent absence, not an unknown/missing transport response.
function confirmCompanionBackupDeletion(rows,room){
  if(Array.isArray(rows)&&rows.length===0)return true;
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==1||
    !Object.hasOwn(row,'room')||row.room!==room)throw Error('Backup deletion unconfirmed');
  return true;
}
// A notification endpoint is sensitive; return only its exact scoped
// identity and a DB-computed equality proof, never the encryption keys or
// the retained delivery history itself in an acknowledgement.
function pushMutationReturning(provider,action){
  if(!['postgres','d1','turso'].includes(provider)||!['subscribe','unsubscribe','sent'].includes(action))throw Error('Invalid notification mutation');
  const identity='endpoint,room_key,key_id';
  if(action==='unsubscribe')return identity;
  const pg=provider==='postgres',match=action==='subscribe'?
    (pg?'push_keys IS NOT DISTINCT FROM $4::jsonb':'CAST(push_keys AS TEXT) COLLATE BINARY IS ?4'):
    (pg?'sent=$4::jsonb':'CAST(sent AS TEXT) COLLATE BINARY=?4');
  return identity+',CAST(CASE WHEN '+match+' THEN 1 ELSE 0 END AS TEXT) AS applied';
}
function confirmPushMutation(rows,action,endpoint,scope,key){
  if(!['subscribe','unsubscribe','sent'].includes(action))throw Error('Invalid notification mutation');
  if(Array.isArray(rows)&&rows.length===0){
    if(action==='unsubscribe')return true; // definite scoped absence
    if(action==='sent')return false; // stale scope, not a persisted sent marker
    throw Error('Notification registration unconfirmed');
  }
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null,fields=action==='unsubscribe'?['endpoint','room_key','key_id']:['endpoint','room_key','key_id','applied'];
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==fields.length||
    !fields.every(k=>Object.hasOwn(row,k))||row.endpoint!==endpoint||row.room_key!==scope||row.key_id!==key||
    (action!=='unsubscribe'&&row.applied!=='1'))throw Error('Notification mutation unconfirmed');
  return true;
}
// The isolated portable host bootstrap is read-only; key equality must
// be proven in the result, rather than inferred from dispatching a WHERE.
// No legacy mismatch deletion, key activation, push delivery or auth grant.
function confirmHostPushSubscriptionRows(rows,key){
  const validKey=typeof key==='string'&&key.length>0&&key.length<=256;
  if(!validKey||!Array.isArray(rows)||rows.length>1000)throw Error('Host subscription load unconfirmed');
  const fields=['endpoint','room_key','key_id','sent','push_keys'],endpoints=new Set();
  let bytes=0;
  function jsonObject(raw,limit){
    if(typeof raw!=='string'||Buffer.byteLength(raw)>limit||(bytes+=Buffer.byteLength(raw))>16*1024*1024)throw Error();
    if(canonicalJson(raw)[0]!=='{')throw Error();
  }
  try{
    for(const row of rows){
      if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==fields.length||
        !fields.every(k=>Object.hasOwn(row,k))||row.key_id!==key||typeof row.endpoint!=='string'||
        !row.endpoint||row.endpoint.length>500||endpoints.has(row.endpoint)||
        typeof row.room_key!=='string'||!/^[0-9a-f]{64}$/.test(row.room_key))throw Error();
      endpoints.add(row.endpoint);
      jsonObject(row.sent,512*1024);
      if(row.push_keys!==null)jsonObject(row.push_keys,4096);
    }
  }catch{throw Error('Host subscription load unconfirmed');}
  return rows;
}
// Existing opaque backup is versioned by the relay-authenticated receive
// timestamp (not a client payload value). A delayed older UPSERT cannot
// erase a newer confirmed backup. Exact equal-version/equal-envelope retry
// is permitted; an equal-version different envelope is a known conflict.
function backupMonotonicWhere(provider){
  if(!['postgres','d1','turso'].includes(provider))throw Error('Invalid backup provider');
  const collate=provider==='postgres'?'"C"':'BINARY';
  return ' WHERE ytmr_companion_backup_v1.updated<excluded.updated OR (ytmr_companion_backup_v1.updated=excluded.updated AND ytmr_companion_backup_v1.envelope COLLATE '+collate+'=excluded.envelope COLLATE '+collate+')';
}
function confirmCompanionBackupPut(rows,value){
  const expected=canonicalRow('ytmr_companion_backup_v1',value);
  if(BigInt(expected.updated)<0n)throw Error('Invalid backup timestamp');
  if(Array.isArray(rows)&&rows.length===0)return rows; // known stale/conflict
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==3||
    !['room','envelope','updated'].every(k=>Object.hasOwn(row,k))||row.room!==expected.room||
    row.envelope!==expected.envelope||row.updated!==expected.updated)throw Error('Backup write unconfirmed');
  return rows;
}
// Do not let sparse/inherited result rows or incomplete mixed batches
// masquerade as empty calendar/subscription state after startup mutations.
function confirmCalendarRows(rows,fields,message='Calendar load unconfirmed'){
  if(!Array.isArray(rows))throw Error(message);
  for(let i=0;i<rows.length;i++){
    if(!Object.hasOwn(rows,i))throw Error(message);
    const row=rows[i];
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==fields.length||
      !fields.every(k=>Object.hasOwn(row,k)))throw Error(message);
  }
  return rows;
}
function confirmCalendarSave(rows,input){
  const value=canonicalRow('ytmr_calendar_v1',input),error='Calendar snapshot outcome unconfirmed';
  confirmCalendarRows(rows,['room_key','at_ms','data'],error);
  if(rows.length===0)return rows;
  const row=rows.length===1?rows[0]:null;
  if(!row||row.room_key!==value.room_key||row.at_ms!==value.at_ms||typeof row.data!=='string')throw Error(error);
  try{if(canonicalJson(row.data)!==value.data)throw Error();}catch{throw Error(error);}
  return rows;
}
function confirmCalendarLoadBatch(result,fields,message='Calendar load unconfirmed'){
  if(!Array.isArray(result)||result.length!==2||!Object.hasOwn(result,0)||!Object.hasOwn(result,1)||
    !Array.isArray(result[0])||result[0].length!==0)throw Error(message);
  return confirmCalendarRows(result[1],fields,message);
}
function operations(name,runAtomic,options={}){
  if(!Object.hasOwn(dialects,name)||typeof runAtomic!=='function')throw Error('Invalid adapter');
  const provider=dialects[name],pg=provider==='postgres';
  const p=(i,t='text')=>pg?'$'+i+'::'+t:t==='bigint'?'CAST(?'+i+' AS INTEGER)':'?'+i;
  const text=x=>pg?x+'::text':x;
  const stmt=(sql,...params)=>({sql,params});
  const last=async(...ops)=>(await runAtomic(ops)).at(-1);
  async function pushMutation(action,sql,endpoint,scope,key,...params){
    const identity=[endpoint,scope,key].map(value=>encodeValue('text',value));
    const result=await runAtomic([stmt(sql+' RETURNING '+pushMutationReturning(provider,action),...identity,...params)]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Notification mutation unconfirmed');
    confirmPushMutation(result[0],action,endpoint,scope,key);
    return result[0];
  }
  const row=table=>statements(provider,table);
  const config=row('ytmr_private_config_v1'),calendar=row('ytmr_calendar_v1'),backup=row('ytmr_companion_backup_v1');
  const prefs=row('ytmr_ops_prefs_v1'),sessions=row('ytmr_relay_sessions_v1');
  const timestamp=v=>encodeValue('int64',v);
  const json=v=>encodeValue('json',v);
  // PostgreSQL SUM(bigint) promotes to numeric. SQLite SUM(integer)
  // overflows at int64 even when every input is a valid stored int64.
  // Split into integer quotient/remainder, aggregate exactly and combine
  // with BigInt in the named projection. No REAL/TOTAL or extra requests.
  // An out-of-range partial sum still fails closed; never round silently.
  const totalNames=['calls','errors','ms'];
  const sumProjection=pg?totalNames.map(k=>'CAST(sum('+k+') AS TEXT) AS '+k).join(','):
    totalNames.map(k=>aggregate.parts(k,k)).join(',');
  async function totals(key,where,...params){
    const grouped='SELECT '+key+','+sumProjection+' FROM '+(key==='day'?'ytmr_usage_v1':'ytmr_ops_metrics_v1')+
      ' WHERE '+where+' GROUP BY '+key;
    const sql=(pg?grouped:'SELECT '+key+','+totalNames.map(k=>aggregate.projection(k)).join(',')+' FROM ('+grouped+') AS aggregate_rows')+' ORDER BY '+key;
    const rows=await last(stmt(sql,...params));
    return pg?rows:rows.map(row=>aggregate.decode(row,totalNames));
  }
  return Object.freeze({
    ...createAppOps(provider,runAtomic,options),...createBatchOps(provider,runAtomic),
    async loadCalendar(cut){
      return confirmCalendarLoadBatch(await runAtomic([stmt('DELETE FROM ytmr_calendar_v1 WHERE at_ms<='+p(1,'bigint'),timestamp(cut)),
        stmt('SELECT room_key,'+text('data')+' AS data FROM ytmr_calendar_v1 ORDER BY at_ms DESC,room_key LIMIT 100')]),['room_key','data']);
    },
    // Read-only host bootstrap: never execute the legacy pruning or VAPID
    // creation paths while staging an unpublished generation.
    readHostDevices:()=>last(stmt('SELECT id,'+text('data')+' AS data FROM ytmr_devices_v1 ORDER BY id LIMIT 10001')),
    readHostCalendarSnapshots:cut=>last(stmt('SELECT room_key,CAST(at_ms AS TEXT) AS at_ms,'+text('data')+' AS data FROM ytmr_calendar_v1 WHERE at_ms>'+p(1,'bigint')+' ORDER BY at_ms DESC,room_key LIMIT 101',timestamp(cut))),
    async readHostPushSubscriptions(key){
      confirmHostPushSubscriptionRows([],key);
      const result=await runAtomic([stmt('SELECT endpoint,room_key,key_id,'+text('sent')+' AS sent,'+text('push_keys')+' AS push_keys FROM ytmr_push_v1 WHERE key_id='+p(1)+' ORDER BY endpoint LIMIT 1001',key)]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Host subscription load unconfirmed');
      return confirmHostPushSubscriptionRows(result[0],key);
    },
    async saveCalendar(value){
      const expected=canonicalRow('ytmr_calendar_v1',value),op=calendar.upsert(expected);
      // A timestamp is the snapshot identity. Older or conflicting same-time
      // updates must not appear durable; exact same content is an idempotent
      // retry. One atomic statement returns the actual resulting row.
      op.sql+=' WHERE ytmr_calendar_v1.at_ms<excluded.at_ms OR (ytmr_calendar_v1.at_ms=excluded.at_ms AND ytmr_calendar_v1.data=excluded.data) RETURNING room_key,CAST(at_ms AS TEXT) AS at_ms,'+text('data')+' AS data';
      const result=await runAtomic([op]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Calendar snapshot outcome unconfirmed');
      return confirmCalendarSave(result[0],expected);
    },
    async deleteCalendar(room_key,cutoff=undefined){
      const op=cutoff===undefined?calendar.remove({room_key}):
        stmt('DELETE FROM ytmr_calendar_v1 WHERE room_key='+p(1)+' AND at_ms<='+p(2,'bigint'),encodeValue('text',room_key),timestamp(cutoff));
      op.sql+=' RETURNING room_key,CAST(at_ms AS TEXT) AS at_ms';
      const result=await runAtomic([op]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Calendar deletion outcome unconfirmed');
      return result[0];
    },
    async loadNotificationKey(candidate){
      return confirmCalendarLoadBatch(await runAtomic([stmt("INSERT INTO ytmr_private_config_v1(name,data) VALUES ('vapid-v1',"+p(1,'jsonb')+") ON CONFLICT DO NOTHING",json(candidate)),
        config.read({name:'vapid-v1'})]),['name','data'],'Notification key load unconfirmed');
    },
    async loadSubscriptions(key){
      return confirmCalendarLoadBatch(await runAtomic([stmt('DELETE FROM ytmr_push_v1 WHERE key_id<>'+p(1),key),
        stmt('SELECT endpoint,room_key,'+text('sent')+' AS sent,'+text('push_keys')+' AS push_keys FROM ytmr_push_v1 WHERE key_id='+p(1),key)]),
        ['endpoint','room_key','sent','push_keys'],'Notification subscription load unconfirmed');
    },
    subscribe:(endpoint,scope,key,keys)=>pushMutation('subscribe',`INSERT INTO ytmr_push_v1(endpoint,room_key,key_id,push_keys)
      VALUES (${p(1)},${p(2)},${p(3)},${p(4,'jsonb')}) ON CONFLICT(endpoint) DO UPDATE SET
      room_key=excluded.room_key,key_id=excluded.key_id,push_keys=excluded.push_keys,
      sent=CASE WHEN ytmr_push_v1.room_key=excluded.room_key AND ytmr_push_v1.key_id=excluded.key_id
      THEN ytmr_push_v1.sent ELSE '{}' END`,endpoint,scope,key,keys===null?null:json(keys)),
    unsubscribe:(endpoint,scope,key)=>pushMutation('unsubscribe',`DELETE FROM ytmr_push_v1 WHERE endpoint=${p(1)} AND room_key=${p(2)} AND key_id=${p(3)}`,endpoint,scope,key),
    recordNotifications:(endpoint,scope,key,sent)=>pushMutation('sent',`UPDATE ytmr_push_v1 SET sent=${p(4,'jsonb')} WHERE endpoint=${p(1)} AND room_key=${p(2)} AND key_id=${p(3)}`,endpoint,scope,key,json(sent)),
    getCompanionBackup:room=>last(backup.read({room})),
    async putCompanionBackup(value){
      const expected=canonicalRow('ytmr_companion_backup_v1',value);
      confirmCompanionBackupPut([],expected);
      const op=backup.upsert(expected);
      op.sql+=backupMonotonicWhere(provider)+' RETURNING room,envelope,CAST(updated AS TEXT) AS updated';
      const result=await runAtomic([op]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Backup write unconfirmed');
      return confirmCompanionBackupPut(result[0],expected);
    },
    async deleteCompanionBackup(room){
      const op=backup.remove({room});op.sql+=' RETURNING room';
      const result=await runAtomic([op]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Backup deletion unconfirmed');
      confirmCompanionBackupDeletion(result[0],room);
      return result[0];
    },
    async savePreferences(value,markReadOnly=false,typed=undefined){
      if(!(arguments.length===1||arguments.length===2||arguments.length===3&&arguments[1]===false&&typed!==undefined))throw Error('Invalid preference effect arity');
      if(typed!==undefined){
        const x=require('./cloud-native-independent-preference-core').checkNamedPreferenceEffect(value,markReadOnly,typed);
        if(x.base.pin.provider!==name)throw Error('Preference CAS provider mismatch');
        const raw=x.base.expectedRaw,values=raw===null?[value.scope,x.effect]:[value.scope,x.effect,raw];
        const compare=pg?'CAST(data AS TEXT) COLLATE "C"='+p(3):'CAST(data AS TEXT) COLLATE BINARY='+p(3);
        const sql=raw===null?`INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (${p(1)},${p(2,'jsonb')}) ON CONFLICT(scope) DO NOTHING`:
          `UPDATE ytmr_ops_prefs_v1 SET data=${p(2,'jsonb')} WHERE scope=${p(1)} AND ${compare}`;
        const returned=' RETURNING scope,CAST(data AS TEXT) AS data';
        const batch=pg?[stmt('WITH changed AS ('+sql+returned+') SELECT changed.*,1/(CASE WHEN (SELECT COUNT(*) FROM changed)=1 THEN 1 ELSE 0 END) AS cas_ok FROM (SELECT 1) a LEFT JOIN changed ON TRUE',...values)]:
          [stmt(sql+returned,...values),stmt("SELECT CASE WHEN changes()=1 THEN 1 ELSE json_extract('preference cas failed','$') END AS cas_ok")];
        const result=await runAtomic(batch),row=result?.[0]?.length===1?result[0][0]:null;
        if(!Array.isArray(result)||result.length!==batch.length||!row||row.scope!==value.scope||typeof row.data!=='string'||canonicalJson(row.data)!==x.effect||
          (pg?Object.keys(row).length!==3||row.cas_ok!==1:Object.keys(row).length!==2||result[1]?.length!==1||result[1][0]?.cas_ok!==1))throw Error('Independent preference CAS unconfirmed');
        return [{scope:row.scope,data:row.data}];
      }
      if(markReadOnly!==true)return last(prefs.upsert(value));
      // Fixed deterministic monotonic effect. No volatile predecessor or
      // server-clock clamp in the persisted arguments. The owner runtime's
      // authenticated native slot pins the exact write revision.
      if(!value||Object.keys(value).length!==2||typeof value.scope!=='string'||! /^[a-f0-9]{64}$/.test(value.scope)||
        !Number.isSafeInteger(value.readAt)||value.readAt<=0||value.readAt>253402300739999)throw Error('Invalid mark-read intent');
      const base=JSON.stringify({push:false,documents:true,calendar:true,readAt:value.readAt});
      const current=pg?"(ytmr_ops_prefs_v1.data->>'readAt')":"json_extract(ytmr_ops_prefs_v1.data,'$.readAt')";
      const doc=pg?"jsonb_typeof(ytmr_ops_prefs_v1.data)='object' AND COALESCE(jsonb_typeof(ytmr_ops_prefs_v1.data->'cloud'),'null') IN ('null','object')":"json_type(ytmr_ops_prefs_v1.data)='object' AND COALESCE(json_type(ytmr_ops_prefs_v1.data,'$.cloud'),'null') IN ('null','object')";
      const validPrior=pg?`CASE WHEN NOT (ytmr_ops_prefs_v1.data ? 'readAt') THEN true WHEN jsonb_typeof(ytmr_ops_prefs_v1.data->'readAt')='number' AND ${current} ~ '^[0-9]+$' THEN CAST(${current} AS numeric)<=253402300739999 ELSE false END`:`json_type(ytmr_ops_prefs_v1.data,'$.readAt') IS NULL OR (json_type(ytmr_ops_prefs_v1.data,'$.readAt')='integer' AND ${current} BETWEEN 0 AND 253402300739999)`;
      const update=pg?`jsonb_set(ytmr_ops_prefs_v1.data,'{readAt}',to_jsonb(GREATEST(COALESCE(CAST(${current} AS bigint),0),${p(3,'bigint')})))`:`json_set(ytmr_ops_prefs_v1.data,'$.readAt',MAX(COALESCE(${current},0),${p(3,'bigint')}))`;
      const result=await runAtomic([stmt(`INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (${p(1)},${p(2,'jsonb')}) ON CONFLICT(scope) DO UPDATE SET data=${update} WHERE ${doc} AND (${validPrior}) RETURNING scope,${text('data')} AS data`,value.scope,base,String(value.readAt))]);
      const rows=result?.[0];if(!Array.isArray(result)||result.length!==1||!Array.isArray(rows)||rows.length!==1||rows[0]?.scope!==value.scope||typeof rows[0].data!=='string')throw Error('Mark-read effect unconfirmed');
      const docRead=require('./cloud-preference-document').preferenceDocument(rows[0].data),rawReadAt=JSON.parse(docRead.fields.get('readAt'));
      if(!Number.isSafeInteger(rawReadAt)||rawReadAt<value.readAt||rawReadAt>253402300739999)throw Error('Mark-read effect unconfirmed');
      return rows;
    },
    loadPreferences:()=>last(stmt('SELECT scope,'+text('data')+' AS data FROM ytmr_ops_prefs_v1')),
    readRelaySession:id=>last(sessions.read({id})),
    readRelaySessions:cutoff=>last(stmt('SELECT id,CAST(started_ms AS TEXT) AS started_ms,CAST(observed_ms AS TEXT) AS observed_ms,CAST(ended_ms AS TEXT) AS ended_ms FROM ytmr_relay_sessions_v1 WHERE observed_ms>'+p(1,'bigint')+' ORDER BY started_ms DESC,id LIMIT 50',timestamp(cutoff))),
    readUsageTotals:(since,boot)=>totals('day','day>='+p(1)+' AND boot<>'+p(2),encodeValue('date',since),encodeValue('text',boot)),
    readOpsBreakdown:(day,boot)=>totals('name','day='+p(1)+' AND boot<>'+p(2),encodeValue('date',day),encodeValue('text',boot)),
    listListeningSettings:()=>last(stmt('SELECT room,CAST(data AS TEXT) AS data FROM ytmr_listening_settings_v1 ORDER BY room')),
    async measureTableStorage(names){
      if(!Array.isArray(names)||names.length>Object.keys(schemas).length||names.some(n=>!Object.hasOwn(schemas,n)))throw Error('Invalid storage table');
      if(!pg)return {supported:false,tables:[]};
      if(!names.length)return {supported:true,tables:[]};
      // The existing service uses physical PostgreSQL relation bytes; do not
      // infer individual SQLite table bytes from whole-database quotas.
      const result=await last(stmt('SELECT name,CAST(pg_total_relation_size(to_regclass(name)) AS TEXT) AS bytes FROM (VALUES '+names.map((_,i)=>'('+p(i+1)+')').join(',')+') AS t(name)',...names));
      return {supported:true,tables:result};
    },
    pruneActivity:cut=>last(stmt('DELETE FROM ytmr_device_activity_v1 WHERE at_ms<='+p(1,'bigint'),timestamp(cut))),
    readActivity:(scope,cut,id='')=>last(stmt(`SELECT ${text('data')} AS data FROM ytmr_device_activity_v1
      WHERE room_key=${p(1)} AND at_ms>${p(2,'bigint')} AND (${p(3)}='' OR ${pg?"data->>'deviceId'":"json_extract(data,'$.deviceId')"}=${p(3)})
      ORDER BY at_ms DESC,id DESC LIMIT 200`,scope,timestamp(cut),id)),
    readEvents:(scope,cut)=>last(stmt(`SELECT id,kind,CAST(at_ms AS TEXT) AS at_ms FROM ytmr_ops_events_v1
      WHERE scope IN (${p(1)},'*') AND at_ms>${p(2,'bigint')} ORDER BY at_ms DESC,id DESC LIMIT 400`,scope,timestamp(cut))),
    readLatency:(scope,cut)=>last(stmt(`SELECT id,role,CAST(at_ms AS TEXT) AS at_ms,ms FROM ytmr_ops_latency_v1
      WHERE scope=${p(1)} AND at_ms>${p(2,'bigint')} ORDER BY at_ms DESC,id DESC LIMIT 900`,scope,timestamp(cut))),
    readConnections:(scope,cut)=>last(stmt(`SELECT id,kind,CAST(at_ms AS TEXT) AS at_ms FROM ytmr_connections_v1
      WHERE scope IN (${p(1)},'*') AND at_ms>${p(2,'bigint')} ORDER BY at_ms DESC,id DESC LIMIT 200`,scope,timestamp(cut)))
  });
}
module.exports={operations,dialects,confirmCalendarRows,confirmCalendarSave,confirmCalendarLoadBatch,backupMonotonicWhere,confirmCompanionBackupPut,confirmHostPushSubscriptionRows,confirmCompanionBackupDeletion,pushMutationReturning,confirmPushMutation};
