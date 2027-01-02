'use strict';

const { encodeValue, canonicalJson } = require('./cloud-portable');
const { cleanDevices, validDevice, deviceMutationScope, confirmedDeviceMutation, deviceImportStatements, confirmDeviceImportResults, confirmDeviceReadRows } = require('./neon-store');
const { cleanLayout, LEGACY_LAYOUT_VERSION_MAX, validLayoutExpectedVersion, confirmLayoutSave, layoutMutationUnconfirmed, confirmLayoutRead } = require('./phone-layout');

function identifier(value, pattern, description) {
  if (typeof value !== 'string' || !pattern.test(value)) throw Error('Invalid '+description);
  return value;
}

const deviceId = value => identifier(value, /^[0-9a-f]{16}$/, 'device ID');
const scope = value => identifier(value, /^[0-9a-f]{64}$/, 'room scope');
const shareId = value => identifier(value, /^[0-9a-f]{32}$/, 'share ID');
const configVersion = value => identifier(value, /^[0-9a-f]{32}$/, 'config version');
const secretHash = value => identifier(value, /^[0-9a-f]{64}$/, 'link hash');
const json = value => encodeValue('json',value);

function natural64(value) {
  const exact = encodeValue('int64',typeof value==='number'&&Number.isSafeInteger(value)?String(value):value);
  if (exact.startsWith('-')) throw Error('Expected nonnegative integer');
  return exact;
}

// Parse canonical JSON array boundaries without converting JSON numerals to
// JavaScript Number. The caller can preserve retained history losslessly and
// compare the exact latest snapshot returned by SQL without roundtrip rounding.
function canonicalShareHistoryParts(input){
  const text=canonicalJson(input);
  if(text[0]!=='[')throw Error('Invalid snapshot history');
  const out=[];
  let start=1,depth=0,inString=false;
  for(let i=1;i<text.length;i++){
    const c=text[i];
    if(inString){if(c==='\\')i++;else if(c==='"')inString=false;continue;}
    if(c==='"'){inString=true;continue;}
    if(c==='['||c==='{'){depth++;continue;}
    if(c===']'||c==='}'){
      if(depth>0){depth--;continue;}
      if(i>start)out.push(text.slice(start,i));
      break;
    }
    if(c===','&&depth===0){out.push(text.slice(start,i));start=i+1;}
  }
  return out;
}
// Parameter positions are the existing saveShareSnapshotIfCurrent bindings:
// new history=4, exact expected config=7. Return whole-value equality evidence
// and only the newest JSON element, not the entire retained snapshot history.
function shareSnapshotReturning(provider){
  if(!['postgres','d1','turso'].includes(provider))throw Error('Invalid snapshot provider');
  const pg=provider==='postgres',history=pg?'history=$4::jsonb':'CAST(history AS TEXT) COLLATE BINARY=?4',
    cfg=pg?'config=$7::jsonb':'CAST(config AS TEXT) COLLATE BINARY=?7',
    version=pg?"config->>'configVersion'":"json_extract(config,'$.configVersion')",
    latest=pg?'CAST(history->0 AS TEXT)':"history->'$[0]'";
  return 'id,room,CAST(slot AS TEXT) AS slot,CAST(synced AS TEXT) AS synced,CAST(streak AS TEXT) AS streak,'+version+' AS config_version,'+
    'CAST(CASE WHEN '+history+' THEN 1 ELSE 0 END AS TEXT) AS history_matches,'+
    'CAST(CASE WHEN '+cfg+' THEN 1 ELSE 0 END AS TEXT) AS config_matches,'+latest+' AS latest';
}
function confirmShareSnapshotResult(rows,room,id,input){
  if(Array.isArray(rows)&&rows.length===0)return false;
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  const keys=['id','room','slot','synced','streak','config_version','history_matches','config_matches','latest'];
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==keys.length||
    !keys.every(k=>Object.hasOwn(row,k))||row.id!==id||row.room!==room||typeof row.slot!=='string'||!/^\d$/.test(row.slot)||
    row.synced!==natural64(input.synced)||row.streak!=='0'||row.config_version!==input.configVersion||
    row.history_matches!=='1'||row.config_matches!=='1')throw Error('Share synchronization unconfirmed');
  try{
    const expected=canonicalShareHistoryParts(input.history)[0]??null;
    if(expected===null?row.latest!==null:typeof row.latest!=='string'||canonicalJson(row.latest)!==expected)throw Error();
  }catch{throw Error('Share synchronization unconfirmed');}
  return true;
}

// The transport must execute each batch in one atomic write transaction.
// Production SQL routing and provider eligibility remain outside this adapter.
function confirmPublicShareRow(rows,hash){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!r||typeof r!=='object'||Array.isArray(r)||!['id','room','slot','secret_hash','config','history','synced'].every(k=>Object.hasOwn(r,k))||
    typeof r.id!=='string'||!/^[0-9a-f]{32}$/.test(r.id)||typeof r.room!=='string'||!/^[0-9a-f]{64}$/.test(r.room)||r.secret_hash!==hash||
    !((typeof r.slot==='string'&&/^\d$/.test(r.slot))||(Number.isInteger(r.slot)&&r.slot>=0&&r.slot<=9))||
    typeof r.config!=='string'||typeof r.history!=='string')throw Error('Share access unconfirmed');
  return r;
}
function confirmPublicShareAccess(rows,id,room=null){
  if(Array.isArray(rows)&&rows.length===0)return false;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==2||
    !Object.hasOwn(r,'id')||!Object.hasOwn(r,'room')||r.id!==id||
    typeof r.room!=='string'||!/^[0-9a-f]{64}$/.test(r.room)||(room!==null&&r.room!==room))throw Error('Share access unconfirmed');
  return true;
}
const shareGrantProjection='id,room,CAST(slot AS TEXT) AS slot,CAST(config AS TEXT) AS config';
function confirmShareGrantRows(rows,room,id=null){
  if(!Array.isArray(rows)||rows.length>(id===null?10:1))throw Error('Share grant lookup unconfirmed');
  const ids=new Set(),slots=new Set();
  for(let i=0;i<rows.length;i++){
    const r=Object.hasOwn(rows,i)?rows[i]:null;
    if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==4||
      !['id','room','slot','config'].every(k=>Object.hasOwn(r,k))||r.room!==room||
      typeof r.id!=='string'||!/^[a-f0-9]{32}$/.test(r.id)||(id!==null&&r.id!==id)||ids.has(r.id)||
      typeof r.slot!=='string'||!/^\d$/.test(r.slot)||slots.has(r.slot)||typeof r.config!=='string')throw Error('Share grant lookup unconfirmed');
    let cfg;
    try{cfg=JSON.parse(canonicalJson(r.config));}catch{throw Error('Share grant lookup unconfirmed');}
    if(!cfg||typeof cfg!=='object'||Array.isArray(cfg)||cfg.source!==r.id||!['document','schedule'].includes(cfg.mode)||
      typeof cfg.configVersion!=='string'||!/^[0-9a-f]{32}$/.test(cfg.configVersion))throw Error('Share grant lookup unconfirmed');
    ids.add(r.id);slots.add(r.slot);
  }
  return rows;
}
function confirmShareOwnerRows(rows,room){
  if(!Array.isArray(rows)||rows.length>10)throw Error('Share list unconfirmed');
  const grants=[];
  for(let i=0;i<rows.length;i++){
    const r=Object.hasOwn(rows,i)?rows[i]:null;
    if(!r||typeof r.secret_hash!=='string'||!/^[0-9a-f]{64}$/.test(r.secret_hash)||typeof r.id!=='string')throw Error('Share list unconfirmed');
    confirmShareRotationResult([r],room,r.id,r.secret_hash);
    const fields=['requests','bytes','full_requests','change_requests','failures','streak','saved_bytes'];
    if(!fields.every(k=>Object.hasOwn(r,k))||!Object.hasOwn(r,'last_access'))throw Error('Share list unconfirmed');
    try{for(const key of fields)natural64(r[key]);for(const key of ['synced','last_access'])if(r[key]!==null)natural64(r[key]);}catch{throw Error('Share list unconfirmed');}
    grants.push({id:r.id,room:r.room,slot:String(r.slot),config:r.config});
  }
  confirmShareGrantRows(grants,room);
  return rows;
}
function shareHeartbeatReturning(provider){
  if(!['postgres','d1','turso'].includes(provider))throw Error('Invalid share provider');
  const pg=provider==='postgres',version=pg?"config->>'configVersion'":"json_extract(config,'$.configVersion')",
    revision=pg?"CASE WHEN jsonb_typeof(history->0->'revision')='number' THEN history->0->>'revision' END":"CASE WHEN json_type(history,'$[0].revision')='integer' THEN CAST(json_extract(history,'$[0].revision') AS TEXT) END",
    checksum=pg?"CASE WHEN jsonb_typeof(history->0->'checksum')='string' THEN history->0->>'checksum' END":"CASE WHEN json_type(history,'$[0].checksum')='text' THEN json_extract(history,'$[0].checksum') END";
  return 'id,room,CAST(slot AS TEXT) AS slot,'+version+' AS config_version,CAST(synced AS TEXT) AS synced,CAST(streak AS TEXT) AS streak,'+revision+' AS latest_revision,'+checksum+' AS latest_checksum';
}
function shareHeartbeatSourceProjection(provider){
  const pg=provider==='postgres',arrayCount=pg?'jsonb_array_length(history)':'json_array_length(history)';
  return 'id,room,CAST(slot AS TEXT) AS slot,'+(pg?"config->>'configVersion'":"json_extract(config,'$.configVersion')")+' AS config_version,CAST('+arrayCount+' AS TEXT) AS history_count';
}
function confirmShareHeartbeatSource(rows,room,id,version){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  const keys=['id','room','slot','config_version','history_count'];
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k))||
    r.id!==id||r.room!==room||typeof r.slot!=='string'||!/^\d$/.test(r.slot)||r.config_version!==version||
    typeof r.history_count!=='string'||!/^[0-8]$/.test(r.history_count))throw Error('Share synchronization unconfirmed');
  return r;
}
function confirmShareHeartbeatResult(rows,room,id,version,synced){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  const keys=['id','room','slot','config_version','synced','streak','latest_revision','latest_checksum'];
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k))||
    r.id!==id||r.room!==room||typeof r.slot!=='string'||!/^\d$/.test(r.slot)||r.config_version!==version||
    r.synced!==natural64(synced)||r.streak!=='0'||typeof r.latest_revision!=='string'||!/^[1-9][0-9]{0,15}$/.test(r.latest_revision)||
    !Number.isSafeInteger(Number(r.latest_revision))||typeof r.latest_checksum!=='string'||!/^[a-f0-9]{64}$/.test(r.latest_checksum))throw Error('Share synchronization unconfirmed');
  return r;
}
function shareFailureReturning(provider){
  if(!['postgres','d1','turso'].includes(provider))throw Error('Invalid share provider');
  const version=provider==='postgres'?"config->>'configVersion'":"json_extract(config,'$.configVersion')";
  return 'id,room,CAST(slot AS TEXT) AS slot,'+version+' AS config_version,CAST(streak AS TEXT) AS streak';
}
function confirmShareFailureResult(rows,room,id,version){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  const keys=['id','room','slot','config_version','streak'];
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k))||
    r.id!==id||r.room!==room||typeof r.slot!=='string'||!/^\d$/.test(r.slot)||r.config_version!==version||
    typeof r.streak!=='string'||!/^[1-4]$/.test(r.streak))throw Error('Share failure unconfirmed');
  return Number(r.streak);
}
function canonicalShareObjectParts(raw){
  const text=canonicalJson(raw),out=new Map();
  if(text[0]!=='{')throw Error('Invalid share configuration');
  let start=1,depth=0,inString=false,colon=-1;
  for(let i=1;i<text.length;i++){
    const c=text[i];
    if(inString){if(c==='\\')i++;else if(c==='"')inString=false;continue;}
    if(c==='"'){inString=true;continue;}
    if(c===':'&&depth===0&&colon<0){colon=i;continue;}
    if(c==='['||c==='{'){depth++;continue;}
    if(c===']'||c==='}'){
      if(depth>0){depth--;continue;}
      if(i>start){if(colon<start)throw Error('Invalid share configuration');out.set(JSON.parse(text.slice(start,colon)),text.slice(colon+1,i));}
      break;
    }
    if(c===','&&depth===0){if(colon<start)throw Error('Invalid share configuration');out.set(JSON.parse(text.slice(start,colon)),text.slice(colon+1,i));start=i+1;colon=-1;}
  }
  return out;
}
const shareMutableConfig=['allowOffline','allowIcs','retainRevisions','configVersion'];
function preserveShareConfiguration(raw,changes){
  const fields=canonicalShareObjectParts(raw);
  for(const key of shareMutableConfig)fields.set(key,JSON.stringify(changes[key]));
  return canonicalJson('{'+[...fields].map(([key,value])=>JSON.stringify(key)+':'+value).join(',')+'}');
}
function confirmShareReconfigureResult(rows,room,id,input,expected=null){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!row||typeof row.secret_hash!=='string'||!/^[0-9a-f]{64}$/.test(row.secret_hash))throw Error('Share update unconfirmed');
  const r=confirmShareRotationResult(rows,room,id,expected?expected.secret_hash:row.secret_hash);
  if(canonicalJson(r.config)!==canonicalJson(input.config)||canonicalJson(r.history)!==canonicalJson(input.history)||
    (input.synced===null?r.synced!==null:r.synced===null||natural64(r.synced)!==natural64(input.synced)))throw Error('Share update unconfirmed');
  return r;
}
function confirmShareCreationResult(rows,room,id,hash,config,slot=null){
  const r=confirmShareRotationResult(rows,room,id,hash);
  if(r===null)return null;
  if(slot!==null&&String(r.slot)!==String(slot))throw Error('Share creation unconfirmed');
  const counters=['requests','bytes','full_requests','change_requests','failures','streak','saved_bytes'];
  if(!counters.every(k=>Object.hasOwn(r,k)&&(r[k]===0||r[k]==='0'))||
    !Object.hasOwn(r,'last_access')||r.last_access!==null||r.synced!==null||
    canonicalJson(r.config)!==canonicalJson(config)||canonicalJson(r.history)!=='[]')throw Error('Share creation unconfirmed');
  return r;
}
function confirmShareGrantUsed(rows,id){
  if(Array.isArray(rows)&&rows.length===0)return false;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==1||!Object.hasOwn(r,'id')||r.id!==id)throw Error('Share creation unconfirmed');
  return true;
}
function confirmShareRotationResult(rows,room,id,hash,expected=null){
  const r=confirmPublicShareRow(rows,hash);
  if(r===null)return null;
  if(r.room!==room||r.id!==id||expected&&(r.config!==expected.config||r.history!==expected.history))throw Error('Share rotation unconfirmed');
  try{
    const cfg=JSON.parse(r.config),history=JSON.parse(r.history);
    if(!cfg||typeof cfg!=='object'||Array.isArray(cfg)||cfg.source!==id||!['document','schedule'].includes(cfg.mode)||
      typeof cfg.configVersion!=='string'||!/^[0-9a-f]{32}$/.test(cfg.configVersion)||!Array.isArray(history))throw Error();
  }catch{throw Error('Share rotation unconfirmed');}
  return r;
}
function shareRevocationReturning(provider){
  if(!['postgres','d1','turso'].includes(provider))throw Error('Invalid share provider');
  const empty=provider==='postgres'?"config='{}'::jsonb AND history='[]'::jsonb":"config='{}' AND history='[]'";
  return 'id,room,CAST(CASE WHEN slot IS NULL AND secret_hash IS NULL AND '+empty+
    ' AND synced IS NULL AND requests=0 AND bytes=0 AND full_requests=0 AND change_requests=0 AND last_access IS NULL AND failures=0 AND streak=0 AND saved_bytes=0 THEN 1 ELSE 0 END AS TEXT) AS revoked';
}
function confirmShareRevocationResult(rows,room,id){
  if(Array.isArray(rows)&&rows.length===0)return false;
  const r=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==3||
    !['id','room','revoked'].every(k=>Object.hasOwn(r,k))||r.id!==id||r.room!==room||r.revoked!=='1')throw Error('Share revocation unconfirmed');
  return true;
}
function createAppOps(provider,runAtomic,{atomicShare=false}={}) {
  if (!['postgres','d1','turso'].includes(provider) || typeof runAtomic!=='function') {
    throw Error('Invalid application operation provider');
  }
  const pg=provider==='postgres';
  const param=(index,type='text')=>pg?`$${index}::${type}`:
    type==='bigint'?`CAST(?${index} AS INTEGER)`:`?${index}`;
  const clock=pg?"clock_timestamp()":"(strftime('%Y-%m-%dT%H:%M:%f','now')||'000Z')";
  const lease=pg?"(clock_timestamp()+interval '6 seconds')":"(strftime('%Y-%m-%dT%H:%M:%f','now','+6 seconds')||'000Z')";
  const revision=pg?"floor(extract(epoch from clock_timestamp())*1000)::bigint":
    "(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))";
  const later=pg?'GREATEST':'MAX';
  const projection='room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated';
  async function query(sql,params) {
    const [rows]=await runAtomic([{sql,params}]);
    return rows;
  }

  async function importDevices(existing) {
    const plan=deviceImportStatements(provider,cleanDevices(existing));
    confirmDeviceImportResults(await runAtomic(plan),provider);
  }
  async function readDevices(sql,params,id){
    const result=await runAtomic([{sql,params}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Device read unconfirmed');
    return confirmDeviceReadRows(result[0],id);
  }
  async function listDevices() {
    return readDevices('SELECT id,CAST(data AS TEXT) AS data FROM ytmr_devices_v1',[]);
  }
  async function lookupDevice(id) {
    return readDevices('SELECT id,CAST(data AS TEXT) AS data FROM ytmr_devices_v1 WHERE id='+param(1),[deviceId(id)],id);
  }
  async function insertDevice(device) {
    if (!validDevice(device)) throw Error('Invalid device');
    const rows=await deviceMutationQuery(`INSERT INTO ytmr_devices_v1(id,data) VALUES (${param(1)},${param(2,'jsonb')}) RETURNING id,CASE WHEN data=${param(2,'jsonb')} THEN 'yes' ELSE 'no' END AS applied`,
      [deviceId(device.id),JSON.stringify(device)]);
    if(confirmedDeviceMutation(rows,device.id,{applied:'yes'})!==true)throw Error('Device insert outcome unconfirmed');
    return true;
  }
  async function revokeDevice(id,token=undefined) {
    token=deviceMutationScope(token);
    const rows=await deviceMutationQuery(`DELETE FROM ytmr_devices_v1 WHERE id=${param(1)}${deviceScopePredicate(token,2)} RETURNING id`,
      [deviceId(id),...(token===undefined?[]:[token])]);
    // The scoped row is absent after a confirmed delete or zero-row result.
    // No lookup or retry can convert an ambiguous dispatch into success.
    confirmedDeviceMutation(rows,id,{});
    return true;
  }
  async function deviceMutationQuery(sql,params){
    const result=await runAtomic([{sql,params}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Device update outcome unconfirmed');
    return result[0];
  }
  const deviceScopePredicate=(token,index)=>token===undefined?'':(pg?" AND data->>'token'=":" AND json_extract(data,'$.token')=")+param(index);
  async function setDeviceAccess(id,field,enabled,token=undefined) {
    if (!['paused','calendar'].includes(field)||typeof enabled!=='boolean') throw Error('Invalid device permission');
    token=deviceMutationScope(token);
    const data=pg?"data||jsonb_build_object($2::text,$3::boolean)":"json_set(data,'$.'||?2,json(?3))";
    const applied=pg?'data->>($2::text)':"json_type(data,'$.'||?2)";
    const rows=await deviceMutationQuery(`UPDATE ytmr_devices_v1 SET data=${data} WHERE id=${param(1)}${deviceScopePredicate(token,4)} RETURNING id,${applied} AS applied`,
      [deviceId(id),field,String(enabled),...(token===undefined?[]:[token])]);
    return confirmedDeviceMutation(rows,id,{applied:String(enabled)});
  }
  async function setDeviceProfile(id,profile,token=undefined) {
    if (!['full','dj','viewer'].includes(profile)) throw Error('Invalid device profile');
    token=deviceMutationScope(token);
    const data=pg?"data||jsonb_build_object('profile',$2::text)":"json_set(data,'$.profile',?2)";
    const applied=pg?"data->>'profile'":"json_extract(data,'$.profile')";
    const rows=await deviceMutationQuery(`UPDATE ytmr_devices_v1 SET data=${data} WHERE id=${param(1)}${deviceScopePredicate(token,3)} RETURNING id,${applied} AS applied`,
      [deviceId(id),profile,...(token===undefined?[]:[token])]);
    return confirmedDeviceMutation(rows,id,{applied:profile});
  }
  async function renameDevice(id,name,lastSeen,token=undefined) {
    token=deviceMutationScope(token);
    const data=pg?"data||jsonb_build_object('name',$2::text,'lastSeen',$3::bigint)":
      "json_set(data,'$.name',?2,'$.lastSeen',CAST(?3 AS INTEGER))";
    const projection=pg?"data->>'name' AS applied,data->>'lastSeen' AS observed":
      "json_extract(data,'$.name') AS applied,CAST(json_extract(data,'$.lastSeen') AS TEXT) AS observed";
    const observed=natural64(lastSeen);
    // An ordinary old client may rename only before the durable native
    // protocol marker is installed by the same atomic receipt transaction.
    const ordinary=pg?"NOT (data ? 'nativeNameReceiptProtocol')":"json_type(data,'$.nativeNameReceiptProtocol') IS NULL";
    const rows=await deviceMutationQuery(`UPDATE ytmr_devices_v1 SET data=${data} WHERE id=${param(1)}${deviceScopePredicate(token,4)} AND ${ordinary} RETURNING id,${projection}`,
      [deviceId(id),encodeValue('text',name),observed,...(token===undefined?[]:[token])]);
    return confirmedDeviceMutation(rows,id,{applied:name,observed});
  }

  async function saveLayout(room,input,updated,leases=false,legacyNumeric=false,expectedVersion) {
    if(typeof legacyNumeric!=='boolean')throw Error('Invalid layout version scope');
    const upper=legacyNumeric?LEGACY_LAYOUT_VERSION_MAX:'9223372036854775807';
    const version=natural64(updated);
    if(BigInt(version)>BigInt(upper))throw Error('Layout version unavailable');
    const layout=cleanLayout(input),values=[scope(room),JSON.stringify(layout),version];
    if(expectedVersion!==undefined&&!validLayoutExpectedVersion(expectedVersion))throw Error('Invalid expected layout version');
    const save=async(sql,params)=>{
      const result=await runAtomic([{sql,params}]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw layoutMutationUnconfirmed();
      return confirmLayoutSave(result[0],room,layout,version,expectedVersion,upper);
    };
    let row;
    if(typeof expectedVersion==='string'){
      row=await save(`UPDATE ytmr_phone_layout_v1 SET layout=${param(2,'jsonb')},updated=${later}(${param(3,'bigint')},ytmr_phone_layout_v1.updated+1)${leases?',lease_until='+lease:''}
        WHERE room=${param(1)} AND updated=${param(4,'bigint')} AND ytmr_phone_layout_v1.updated>=0 AND ytmr_phone_layout_v1.updated<${upper}
        ${leases?'AND (ytmr_phone_layout_v1.lease_until IS NULL OR ytmr_phone_layout_v1.lease_until<='+clock+')':''}
        RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated`,[...values,expectedVersion]);
    }else if(expectedVersion===null){
      row=await save(`INSERT INTO ytmr_phone_layout_v1(room,layout,updated${leases?',lease_until':''})
        VALUES (${param(1)},${param(2,'jsonb')},${param(3,'bigint')}${leases?','+lease:''})
        ON CONFLICT(room) DO NOTHING RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated`,values);
    }else row=await save(`INSERT INTO ytmr_phone_layout_v1(room,layout,updated${leases?',lease_until':''})
      VALUES (${param(1)},${param(2,'jsonb')},${param(3,'bigint')}${leases?','+lease:''})
      ON CONFLICT(room) DO UPDATE SET layout=excluded.layout,updated=${later}(excluded.updated,ytmr_phone_layout_v1.updated+1)${leases?',lease_until='+lease:''}
      WHERE ytmr_phone_layout_v1.updated>=0 AND ytmr_phone_layout_v1.updated<${upper}
      ${leases?'AND (ytmr_phone_layout_v1.lease_until IS NULL OR ytmr_phone_layout_v1.lease_until<='+clock+')':''}
      RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated`,values);
    return row;
  }
  async function loadLayout(room) {
    const result=await runAtomic([{sql:`SELECT ${projection} FROM ytmr_phone_layout_v1 WHERE room=${param(1)}`,params:[scope(room)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Layout read outcome unconfirmed');
    return confirmLayoutRead(result[0],room);
  }
  async function readLayoutLease(room) {
    const expires=pg?`GREATEST(lease_until,${lease})`:`MAX(COALESCE(lease_until,''),${lease})`;
    const valid=pg?"lease_until>=statement_timestamp()+interval '6 seconds'":`julianday(lease_until) IS NOT NULL AND lease_until>=${lease}`;
    const result=await runAtomic([{sql:`UPDATE ytmr_phone_layout_v1 SET lease_until=${expires}
      WHERE room=${param(1)} RETURNING ${projection},CAST(CASE WHEN ${valid} THEN 1 ELSE 0 END AS TEXT) AS lease_valid`,params:[scope(room)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Layout read outcome unconfirmed');
    return confirmLayoutRead(result[0],room,true);
  }
  async function saveLayoutIfCurrent(room,input,expected,typed=undefined) {
    if(!(arguments.length===3||arguments.length===4&&typed!==undefined))throw Error('Invalid layout effect arity');
    if(typed!==undefined){
      // Strict independent named effect: same immutable signed predecessor,
      // version and deterministic accepted clock on every dispatch. Native
      // zero-row CAS aborts the entire transaction (receipt + guard included).
      const r=scope(room),x=require('./cloud-native-independent-layout-core').checkNamedLayoutEffect(r,input,expected,typed);
      if(pg?!['Neon','Supabase'].includes(x.base.pin.provider):x.base.pin.provider!==(provider==='d1'?'Cloudflare D1':'Turso'))throw Error('Layout CAS provider mismatch');
      const values=[r,JSON.stringify(x.layout),x.applied,x.leaseUntil,x.base.expectedRaw,x.base.expectedVersion,x.base.expectedLease];
      const rawEqual=pg?'CAST(layout AS TEXT) COLLATE "C"='+param(5):'CAST(layout AS TEXT) COLLATE BINARY='+param(5);
      const newLease=pg?param(4,'timestamptz'):param(4);
      const priorLease=pg?'lease_until IS NOT DISTINCT FROM '+param(7,'timestamptz'):'lease_until IS '+param(7);
      const newValid=pg?newLease+'>clock_timestamp()':newLease+'>'+clock;
      const before=expected===null?
       'INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until) SELECT '+param(1)+','+param(2,'jsonb')+','+param(3,'bigint')+','+newLease+' WHERE '+param(5)+' IS NULL AND '+param(6)+' IS NULL AND '+param(7)+' IS NULL AND '+newValid+' ON CONFLICT(room) DO NOTHING':
       'UPDATE ytmr_phone_layout_v1 SET layout='+param(2,'jsonb')+',updated='+param(3,'bigint')+',lease_until='+newLease+' WHERE room='+param(1)+' AND updated='+param(6,'bigint')+' AND '+rawEqual+' AND '+priorLease+' AND (lease_until IS NULL OR lease_until<='+clock+') AND '+newValid;
      const returned=' RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated';
      const ops=pg?[{sql:'WITH changed AS ('+before+returned+') SELECT changed.*,1/(CASE WHEN (SELECT COUNT(*) FROM changed)=1 THEN 1 ELSE 0 END) AS cas_ok FROM (SELECT 1) a LEFT JOIN changed ON TRUE',params:values}]:
       [{sql:before+returned,params:values},{sql:"SELECT CASE WHEN changes()=1 THEN 1 ELSE json_extract('layout cas failed','$') END AS cas_ok",params:[]}];
      const result=await runAtomic(ops),row=result?.[0]?.length===1?result[0][0]:null;
      if(!Array.isArray(result)||result.length!==ops.length||!row||row.room!==r||row.updated!==x.applied||typeof row.layout!=='string'||canonicalJson(row.layout)!==canonicalJson(JSON.stringify(x.layout))||
       (pg?Object.keys(row).length!==4||row.cas_ok!==1:Object.keys(row).length!==3||result[1]?.length!==1||result[1][0]?.cas_ok!==1))throw Error('Independent layout CAS unconfirmed');
      return {updated:row.updated};
    }
    const params=[scope(room),JSON.stringify(cleanLayout(input))];
    const [row]=expected===null?
      await query(`INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until)
        VALUES (${param(1)},${param(2,'jsonb')},${revision},${lease})
        ON CONFLICT(room) DO NOTHING RETURNING CAST(updated AS TEXT) AS updated`,params):
      await query(`UPDATE ytmr_phone_layout_v1 SET layout=${param(2,'jsonb')},
        updated=${later}(${revision},updated+1),lease_until=${lease}
        WHERE room=${param(1)} AND updated=${param(3,'bigint')} AND updated>=0 AND updated<9223372036854775807
          AND (lease_until IS NULL OR lease_until<=${clock})
        RETURNING CAST(updated AS TEXT) AS updated`,[...params,natural64(expected)]);
    return row?{updated:natural64(row.updated)}:null;
  }

  // Owner room/grant authorization is performed by the service before calling
  // this adapter. IDs and link hashes are not authority by themselves.
  const shareTable='ytmr_ai_shares_v1';
  const versionSql=pg?"config->>'configVersion'":"json_extract(config,'$.configVersion')";
  const shareColumns=['id','room','secret_hash','slot','config','history','synced','requests','bytes',
    'full_requests','change_requests','last_access','failures','streak','saved_bytes'];
  const shareProjection=shareColumns.map(field=>['id','room','secret_hash','slot','streak'].includes(field)?
    field:'CAST('+field+' AS TEXT) AS '+field).join(',');
  const casPredicate=(cfg,history)=>'CAST(config AS TEXT)='+param(cfg)+' AND CAST(history AS TEXT)='+param(history);
  function configInput(input,id){
    const raw=json(input),data=JSON.parse(raw);
    if(!data||typeof data!=='object'||Array.isArray(data)||data.source!==id||
      !['document','schedule'].includes(data.mode)||
      !Number.isInteger(data.retainRevisions)||data.retainRevisions<1||data.retainRevisions>8)throw Error('Invalid share config');
    configVersion(data.configVersion);
    return {raw,data};
  }
  function historyInput(input){
    const raw=json(input);
    if(!Array.isArray(JSON.parse(raw)))throw Error('Invalid snapshot history');
    return raw;
  }
  async function listShares(room,grantOnly=false){
    const result=await runAtomic([{sql:'SELECT '+(grantOnly?shareGrantProjection:shareProjection)+' FROM '+shareTable+' WHERE room='+param(1)+' AND slot IS NOT NULL ORDER BY id LIMIT 10',params:[scope(room)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share list unconfirmed');
    return grantOnly?confirmShareGrantRows(result[0],room):confirmShareOwnerRows(result[0],room);
  }
  async function readShare(room,id,grantOnly=false){
    const result=await runAtomic([{sql:'SELECT '+(grantOnly?shareGrantProjection:shareProjection)+' FROM '+shareTable+' WHERE room='+param(1)+' AND id='+param(2)+' AND slot IS NOT NULL',params:[scope(room),shareId(id)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0)||!Array.isArray(result[0]))throw Error('Share lookup unconfirmed');
    const rows=result[0];
    if(grantOnly)return confirmShareGrantRows(rows,room,id)[0]??null;
    if(rows.length===0)return null;
    const row=rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
    if(!row||typeof row.secret_hash!=='string'||!/^[0-9a-f]{64}$/.test(row.secret_hash))throw Error('Share lookup unconfirmed');
    return confirmShareRotationResult(rows,room,id,row.secret_hash);
  }
  async function readShareForSync(room,id,version,heartbeatOnly=false){
    const result=await runAtomic([{sql:'SELECT '+(heartbeatOnly?shareHeartbeatSourceProjection(provider):shareProjection)+' FROM '+shareTable+' WHERE room='+param(1)+' AND id='+param(2)+' AND slot IS NOT NULL AND '+versionSql+'='+param(3),params:[scope(room),shareId(id),configVersion(version)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0)||!Array.isArray(result[0]))throw Error('Share synchronization unconfirmed');
    const rows=result[0];
    if(heartbeatOnly)return confirmShareHeartbeatSource(rows,room,id,version);
    if(rows.length===0)return null;
    const r=rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
    if(!r||typeof r!=='object'||Array.isArray(r)||!['id','room','slot','config','history'].every(k=>Object.hasOwn(r,k))||
      r.id!==id||r.room!==room||!((typeof r.slot==='string'&&/^\d$/.test(r.slot))||(Number.isInteger(r.slot)&&r.slot>=0&&r.slot<=9))||
      typeof r.config!=='string'||typeof r.history!=='string')throw Error('Share synchronization unconfirmed');
    return r;
  }
  async function readShareByHash(hash){
    const result=await runAtomic([{sql:'SELECT '+shareProjection+' FROM '+shareTable+' WHERE secret_hash='+param(1)+' AND slot IS NOT NULL',params:[secretHash(hash)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share access unconfirmed');
    return confirmPublicShareRow(result[0],hash);
  }
  async function createShare(room,id,hash,config){
    const inputs=[shareId(id),scope(room),secretHash(hash),configInput(config,id).raw];
    if(atomicShare){
      // A single fenced journal slot must include both allocation and
      // tombstone detection. The writer guard serializes competing IDs.
      const slots=Array.from({length:10},(_,i)=>'SELECT '+i+' AS n').join(' UNION ALL ');
      const result=await runAtomic([{
        sql:'INSERT INTO '+shareTable+'(id,room,secret_hash,config,slot) SELECT '+
          [param(1),param(2),param(3),param(4,'jsonb'),'candidate.n'].join(',')+
          ' FROM ('+slots+') AS candidate WHERE NOT EXISTS (SELECT 1 FROM '+shareTable+
          ' WHERE room='+param(2)+' AND slot=candidate.n) ORDER BY candidate.n LIMIT 1 ON CONFLICT DO NOTHING RETURNING '+shareProjection,
        params:inputs
      },{sql:'SELECT id FROM '+shareTable+' WHERE room='+param(1)+' AND id='+param(2),params:[inputs[1],inputs[0]]}]);
      if(!Array.isArray(result)||result.length!==2||!Object.hasOwn(result,0)||!Object.hasOwn(result,1))throw Error('Share creation unconfirmed');
      const row=confirmShareCreationResult(result[0],room,id,hash,inputs[3]);
      const used=confirmShareGrantUsed(result[1],id);
      if(row!==null){
        if(!used)throw Error('Share creation unconfirmed');
        return {status:'created',share:row};
      }
      return {status:used?'grant-used':'unavailable'};
    }
    // Unique id, hash and (room,slot) prevent parallel calls assigning one
    // slot twice. Tombstoned ids remain consumed permanently.
    for(let slot=0;slot<10;slot++){
      const inserted=await runAtomic([{sql:'INSERT INTO '+shareTable+'(id,room,secret_hash,config,slot) VALUES ('+
        [param(1),param(2),param(3),param(4,'jsonb'),param(5,'smallint')].join(',')+
        ') ON CONFLICT DO NOTHING RETURNING '+shareProjection,params:[...inputs,slot]}]);
      if(!Array.isArray(inserted)||inserted.length!==1||!Object.hasOwn(inserted,0))throw Error('Share creation unconfirmed');
      const row=confirmShareCreationResult(inserted[0],room,id,hash,inputs[3],slot);
      if(row!==null)return {status:'created',share:row};
      const used=await runAtomic([{sql:'SELECT id FROM '+shareTable+' WHERE room='+param(1)+' AND id='+param(2),params:[inputs[1],inputs[0]]}]);
      if(!Array.isArray(used)||used.length!==1||!Object.hasOwn(used,0))throw Error('Share creation unconfirmed');
      if(confirmShareGrantUsed(used[0],id))return {status:'grant-used'};
    }
    return {status:'unavailable'};
  }
  async function reconfigureShare(room,id,{config,history,synced,expectedConfig,expectedHistory,expectedRow=null}){
    const before=configInput(expectedConfig,id),after=configInput(config,id);
    // Only the document service can authorize source/employee/role/unsaved
    // settings. A normal reconfiguration may never alter these grant fields.
    const priorFields=canonicalShareObjectParts(before.raw),nextFields=canonicalShareObjectParts(after.raw);
    for(const key of new Set([...priorFields.keys(),...nextFields.keys()])){
      if(!shareMutableConfig.includes(key)&&priorFields.get(key)!==nextFields.get(key))throw Error('Share grant fields are immutable');
    }
    if(before.data.configVersion===after.data.configVersion)throw Error('Expected fresh share configuration version');
    const retained=historyInput(history);
    if(JSON.parse(retained).length>after.data.retainRevisions)throw Error('Too many retained revisions');
    const collation=pg?'"C"':'BINARY';
    if(expectedRow)confirmShareRotationResult([expectedRow],room,id,expectedRow.secret_hash);
    const extra=expectedRow?' AND secret_hash='+param(8)+' AND '+(expectedRow.synced===null?'synced IS NULL':'CAST(synced AS TEXT)='+param(9)):'';
    const expectedValues=expectedRow?[secretHash(expectedRow.secret_hash),...(expectedRow.synced===null?[]:[natural64(expectedRow.synced)])]:[];
    const result=await runAtomic([{sql:'UPDATE '+shareTable+' SET config='+param(3,'jsonb')+',history='+param(4,'jsonb')+',synced='+param(5,'bigint')+
      ' WHERE room='+param(1)+' AND id='+param(2)+' AND slot IS NOT NULL AND CAST(config AS TEXT) COLLATE '+collation+'='+param(6)+' AND CAST(history AS TEXT) COLLATE '+collation+'='+param(7)+extra+' RETURNING '+shareProjection,
      params:[scope(room),shareId(id),after.raw,retained,synced===null?null:natural64(synced),before.raw,historyInput(expectedHistory),...expectedValues]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share update unconfirmed');
    return confirmShareReconfigureResult(result[0],room,id,{config:after.raw,history:retained,synced},expectedRow);
  }
  async function rotateShare(room,id,newHash,expectedHash,expected=null){
    if(expected)confirmShareRotationResult([expected],room,id,expectedHash);
    const collation=pg?'"C"':'BINARY';
    const match=expected?' AND CAST(config AS TEXT) COLLATE '+collation+'='+param(5)+' AND CAST(history AS TEXT) COLLATE '+collation+'='+param(6):'';
    const compare=expected?[configInput(expected.config,id).raw,historyInput(expected.history)]:[];
    const result=await runAtomic([{sql:'UPDATE '+shareTable+' SET secret_hash='+param(3)+' WHERE room='+param(1)+' AND id='+param(2)+
      ' AND secret_hash='+param(4)+' AND slot IS NOT NULL'+match+' RETURNING '+shareProjection,
      params:[scope(room),shareId(id),secretHash(newHash),secretHash(expectedHash),...compare]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share rotation unconfirmed');
    return confirmShareRotationResult(result[0],room,id,newHash,expected);
  }
  async function heartbeatShare(room,id,version,synced){
    const arrayCount=pg?'jsonb_array_length(history)':'json_array_length(history)';
    const result=await runAtomic([{sql:'UPDATE '+shareTable+' SET synced='+param(4,'bigint')+',streak=0 WHERE room='+param(1)+' AND id='+param(2)+
      ' AND slot IS NOT NULL AND '+versionSql+'='+param(3)+' AND '+arrayCount+'>0 RETURNING '+shareHeartbeatReturning(provider),
      params:[scope(room),shareId(id),configVersion(version),natural64(synced)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share synchronization unconfirmed');
    return confirmShareHeartbeatResult(result[0],room,id,version,synced);
  }
  async function failShareSync(room,id,version){
    const capped=pg?'LEAST':'MIN';
    const result=await runAtomic([{sql:'UPDATE '+shareTable+' SET failures=failures+1,streak='+capped+'(streak+1,4) WHERE room='+param(1)+
      ' AND id='+param(2)+' AND slot IS NOT NULL AND '+versionSql+'='+param(3)+' RETURNING '+shareFailureReturning(provider),
      params:[scope(room),shareId(id),configVersion(version)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share failure unconfirmed');
    return confirmShareFailureResult(result[0],room,id,version);
  }
  async function readShareSnapshot(room,id,expectedVersion=undefined) {
    // Existing two-argument fixture/legacy semantics remain unchanged.
    // An independently authorized owner predecessor requires exact selected
    // row identity/active slot/config revision in the result, not merely a
    // WHERE that was sent to the transport. No secret hash is selected.
    if(expectedVersion!==undefined){
      const version=configVersion(expectedVersion),r=scope(room),sid=shareId(id);
      const result=await runAtomic([{sql:'SELECT id,room,CAST(slot AS TEXT) AS slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,CAST(synced AS TEXT) AS synced FROM '+shareTable+' WHERE room='+param(1)+' AND id='+param(2)+' AND slot IS NOT NULL AND '+versionSql+'='+param(3),params:[r,sid,version]}]);
      if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0)||!Array.isArray(result[0])||result[0].length>1)throw Error('Share snapshot predecessor unconfirmed');
      if(!result[0].length)return null;
      const row=result[0][0];
      if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==6||!['id','room','slot','config','history','synced'].every(k=>Object.hasOwn(row,k))||
        row.id!==sid||row.room!==r||typeof row.slot!=='string'||!/^\d$/.test(row.slot)||typeof row.config!=='string'||typeof row.history!=='string'||
        (row.synced!==null&&natural64(row.synced)!==row.synced))throw Error('Share snapshot predecessor unconfirmed');
      const cfg=JSON.parse(canonicalJson(row.config));
      if(cfg?.source!==sid||cfg.configVersion!==version)throw Error('Share snapshot predecessor unconfirmed');
      return {config:row.config,history:row.history,synced:row.synced};
    }
    const [row]=await query(`SELECT CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,
      CAST(synced AS TEXT) AS synced
      FROM ytmr_ai_shares_v1 WHERE room=${param(1)} AND id=${param(2)} AND slot IS NOT NULL`,[scope(room),shareId(id)]);
    return row||null;
  }
  async function saveShareSnapshotIfCurrent(room,id,snapshot) {
    const version=pg?"config->>'configVersion'":"json_extract(config,'$.configVersion')";
    const history=json(snapshot.history);
    canonicalShareHistoryParts(history);
    // The exact raw predecessor is the native readback, not normalized JS
    // data. One guarded mutation returns compact proof of all retained data.
    const collation=pg?'"C"':'BINARY';
    const result=await runAtomic([{sql:`UPDATE ytmr_ai_shares_v1 SET history=${param(4,'jsonb')},synced=${param(5,'bigint')},streak=0
      WHERE room=${param(1)} AND id=${param(2)} AND slot IS NOT NULL AND ${version}=${param(3)}
        AND CAST(history AS TEXT) COLLATE ${collation}=${param(6)} AND CAST(config AS TEXT) COLLATE ${collation}=${param(7)}
      RETURNING ${shareSnapshotReturning(provider)}`,params:[scope(room),shareId(id),configVersion(snapshot.configVersion),history,
      natural64(snapshot.synced),json(snapshot.expectedHistory),json(snapshot.expectedConfig)]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share synchronization unconfirmed');
    return confirmShareSnapshotResult(result[0],room,id,snapshot);
  }
  async function revokeShare(room,id,expected=null) {
    // Versioned owner intent uses one native CAS, never a pre-read followed by
    // an unconditional revoke. The ordinary two-argument path is unchanged.
    let guard='',versions=[];
    if(expected!==null){
      if(!expected||typeof expected!=='object'||Array.isArray(expected)||Object.keys(expected).length!==2||
        !Object.hasOwn(expected,'configVersion')||!Object.hasOwn(expected,'linkVersion'))throw Error('Invalid revocation versions');
      versions=[configVersion(expected.configVersion),identifier(expected.linkVersion,/^[0-9a-f]{24}$/,'link version')];
      guard=` AND slot IS NOT NULL AND ${versionSql}=${param(3)} AND ${pg?'left(secret_hash,24)':'substr(secret_hash,1,24)'}=${param(4)}`;
    }
    const result=await runAtomic([{sql:`UPDATE ytmr_ai_shares_v1 SET slot=NULL,secret_hash=NULL,
      config='{}',history='[]',synced=NULL,requests=0,bytes=0,full_requests=0,
      change_requests=0,last_access=NULL,failures=0,streak=0,saved_bytes=0
      WHERE room=${param(1)} AND id=${param(2)}${guard} RETURNING ${shareRevocationReturning(provider)}`,params:[scope(room),shareId(id),...versions]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share revocation unconfirmed');
    return confirmShareRevocationResult(result[0],room,id);
  }
  async function confirmShareAccess(id,linkHash,access,expected){
    if(!expected)throw Error('Missing authorized share snapshot');
    return recordShareAccess(id,linkHash,access,expected);
  }
  async function recordShareAccess(id,linkHash,access,expected=null) {
    if (!['full','changes','other'].includes(access.view)) throw Error('Invalid share view');
    const collation=pg?'"C"':'BINARY';
    const match=expected?' AND room='+param(10)+' AND CAST(config AS TEXT) COLLATE '+collation+'='+param(8)+' AND CAST(history AS TEXT) COLLATE '+collation+'='+param(9):'';
    if(expected&&confirmPublicShareRow([expected],linkHash).id!==id)throw Error('Share access unconfirmed');
    const compare=expected?[json(expected.config),historyInput(expected.history),scope(expected.room)]:[];
    const result=await runAtomic([{sql:`UPDATE ytmr_ai_shares_v1 SET requests=requests+1,bytes=bytes+${param(3,'bigint')},
      last_access=${param(4,'bigint')},full_requests=full_requests+${param(5,'bigint')},
      change_requests=change_requests+${param(6,'bigint')},saved_bytes=saved_bytes+${param(7,'bigint')}
      WHERE id=${param(1)} AND secret_hash=${param(2)} AND slot IS NOT NULL${match}
      RETURNING id,room`,params:[shareId(id),secretHash(linkHash),natural64(access.bytes),natural64(access.at),
      access.view==='full'?'1':'0',access.view==='changes'?'1':'0',natural64(access.savedBytes),...compare]}]);
    if(!Array.isArray(result)||result.length!==1||!Object.hasOwn(result,0))throw Error('Share access unconfirmed');
    return confirmPublicShareAccess(result[0],id,expected?.room??null);
  }

  return Object.freeze({
    importDevices,listDevices,lookupDevice,insertDevice,revokeDevice,setDeviceAccess,setDeviceProfile,renameDevice,
    readLayoutLease,saveLayoutIfCurrent,saveLayout,loadLayout,
    listShares,readShare,readShareForSync,readShareByHash,createShare,reconfigureShare,rotateShare,heartbeatShare,failShareSync,
    readShareSnapshot,saveShareSnapshotIfCurrent,revokeShare,recordShareAccess,confirmShareAccess
  });
}

module.exports={createAppOps,canonicalShareHistoryParts,shareSnapshotReturning,confirmShareSnapshotResult,shareGrantProjection,confirmShareGrantRows,confirmShareOwnerRows,shareHeartbeatReturning,confirmShareHeartbeatResult,shareHeartbeatSourceProjection,confirmShareHeartbeatSource,shareFailureReturning,confirmShareFailureResult,canonicalShareObjectParts,preserveShareConfiguration,confirmShareReconfigureResult,confirmShareCreationResult,confirmShareGrantUsed,confirmShareRotationResult,shareRevocationReturning,confirmShareRevocationResult,confirmPublicShareRow,confirmPublicShareAccess};
