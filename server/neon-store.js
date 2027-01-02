'use strict';
// One-time legacy paired-device file migration. The marker is a revocation
// barrier: an existing marker never reimports or inspects missing old IDs.
// First-time import must prove every distinct intended ID exists (existing
// authoritative row wins, no overwrite). The proof is enforced inside the
// SQL transaction, not merely checked after a potentially partial commit.
const marker='paired-devices-file-v1';
function deviceImportStatements(provider,devices){
  if(!['postgres','d1','turso'].includes(provider)||!Array.isArray(devices))throw Error('Invalid device import');
  // Stable first occurrence matches the old ON CONFLICT DO NOTHING behavior.
  // No additional credentials or device data are returned by the proof.
  const distinct=new Map();
  for(const device of devices){
    if(!device||typeof device!=='object'||!Object.hasOwn(device,'id')||typeof device.id!=='string'||!/^[0-9a-f]{16}$/.test(device.id))
      throw Error('Invalid device import identity');
    if(!distinct.has(device.id))distinct.set(device.id,device);
  }
  const payload=JSON.stringify([...distinct.values()]);
  if(provider==='postgres')return [{sql:`WITH migration AS (
    INSERT INTO ytmr_migrations_v1(name) VALUES ('paired-devices-file-v1')
    ON CONFLICT DO NOTHING RETURNING name
  ), intended AS (
    SELECT item->>'id' AS id,item FROM jsonb_array_elements($1::jsonb) AS t(item)
  ), inserted AS (
    INSERT INTO ytmr_devices_v1(id,data)
    SELECT id,item FROM intended
    WHERE EXISTS (SELECT 1 FROM migration WHERE name='paired-devices-file-v1')
    ON CONFLICT(id) DO NOTHING RETURNING id
  ), proof AS (
    SELECT EXISTS(SELECT 1 FROM migration WHERE name='paired-devices-file-v1') AS created,
      EXISTS(SELECT 1 FROM ytmr_migrations_v1 WHERE name='paired-devices-file-v1') AS preexisting,
      CASE WHEN EXISTS(SELECT 1 FROM migration WHERE name='paired-devices-file-v1') THEN
        NOT EXISTS(SELECT 1 FROM intended i
          WHERE NOT EXISTS(SELECT 1 FROM inserted r WHERE r.id=i.id)
          AND NOT EXISTS(SELECT 1 FROM ytmr_devices_v1 d WHERE d.id=i.id))
        ELSE TRUE END AS complete
  )
  SELECT 'paired-devices-file-v1' AS marker,
    CAST(1 / CASE WHEN (created OR preexisting) AND (NOT created OR complete) THEN 1 ELSE 0 END AS TEXT) AS verified
  FROM proof`,params:[payload]}];
  // D1 binding batch / Hrana BEGIN IMMEDIATE is atomic. Use the existing
  // NOT NULL marker constraint to abort if any first-time intended ID is
  // missing; a final SELECT assertion catches a suppressed marker insert.
  // This is one additional bounded SQL assertion in the same provider call,
  // not a separate read, wake, or legacy-import-on-restart.
  return [
    {sql:`INSERT INTO ytmr_devices_v1(id,data)
      SELECT json_extract(item.value,'$.id'),item.value FROM json_each(?1) AS item
      WHERE NOT EXISTS (SELECT 1 FROM ytmr_migrations_v1 WHERE name='paired-devices-file-v1')
      ON CONFLICT(id) DO NOTHING`,params:[payload]},
    {sql:`INSERT INTO ytmr_migrations_v1(name)
      SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM json_each(?1) AS item
        WHERE NOT EXISTS(SELECT 1 FROM ytmr_devices_v1 d WHERE d.id=item.value))
      THEN 'paired-devices-file-v1' ELSE NULL END
      WHERE NOT EXISTS (SELECT 1 FROM ytmr_migrations_v1 WHERE name='paired-devices-file-v1')
      ON CONFLICT(name) DO NOTHING`,params:[JSON.stringify([...distinct.keys()])]},
    {sql:`SELECT 'paired-devices-file-v1' AS marker,
      CASE WHEN EXISTS(SELECT 1 FROM ytmr_migrations_v1 WHERE name='paired-devices-file-v1')
      THEN '1' ELSE json_extract('[]','invalid-assertion-path') END AS verified`,params:[]}
  ];
}
function confirmDeviceImportResults(results,provider){
  const expected=provider==='postgres'?1:['d1','turso'].includes(provider)?3:0;
  if(!expected||!Array.isArray(results)||results.length!==expected)throw Error('Device import outcome unconfirmed');
  for(let i=0;i<expected;i++){
    if(!Object.hasOwn(results,i)||!Array.isArray(results[i])||(i<expected-1&&results[i].length!==0))throw Error('Device import outcome unconfirmed');
  }
  const rows=results[expected-1],row=rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||
    !Object.hasOwn(row,'marker')||!Object.hasOwn(row,'verified')||row.marker!==marker||row.verified!=='1')throw Error('Device import outcome unconfirmed');
}

// Neon SQL-over-HTTPS. No connection is held open while the relay is idle.
// Use a private DATABASE_URL environment variable; never log it or a DB response.
function neonQuery(connectionString, fetchImpl = globalThis.fetch) {
  let parsed;
  try { parsed = new URL(connectionString); } catch { throw new Error('Invalid DATABASE_URL'); }
  if (!['postgresql:', 'postgres:'].includes(parsed.protocol) ||
      !/^[a-z0-9.-]+\.neon\.tech$/i.test(parsed.hostname) ||
      !parsed.username || !parsed.password || parsed.pathname.length < 2 ||
      (parsed.port && parsed.port !== '5432')) throw new Error('DATABASE_URL must be a Neon Postgres connection string');
  const endpoint = 'https://' + parsed.hostname + '/sql';
  // HTTP transport already uses TLS. Direct Postgres negotiation options are
  // not needed by the Neon HTTP proxy (including channel_binding).
  parsed.search = '';
  parsed.hash = '';
  const auth = parsed.toString();
  // Avoid repeated requests during provider outages; never retry ambiguous writes.
  let failures=0,blockedUntil=0;
  return async (query, params = []) => {
    if(Date.now()<blockedUntil)throw new Error('Neon temporarily unavailable; retry later');
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': auth,
          'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'false' },
        body: JSON.stringify({ query, params }),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!Array.isArray(data.rows)) throw new Error('Invalid result');
      failures=0;blockedUntil=0;
      return data.rows;
    } catch {
      failures++;
      if(failures>=3)blockedUntil=Date.now()+Math.min(300000,15000*2**Math.min(failures-3,5));
      throw new Error('Neon database request failed');
    }
  };
}
const validDevice = d => !!d && /^[0-9a-f]{16}$/.test(d.id) &&
  /^[0-9a-f]{64}$/.test(d.hash) && typeof d.token === 'string' &&
  /^[A-Za-z0-9_-]{20,200}$/.test(d.token) && Number.isFinite(d.created) && Number.isFinite(d.lastSeen);
const cleanDevices = rows => (Array.isArray(rows) ? rows : []).filter(validDevice);
 // Validate native primary-key identity before admitting any persisted
 // paired credential. A malformed result is not authoritative absence.
 function confirmDeviceReadRows(rows,requested=undefined){
   if(requested!==undefined&&(typeof requested!=='string'||!/^[0-9a-f]{16}$/.test(requested)))throw Error('Invalid device ID');
   if(!Array.isArray(rows)||(requested!==undefined&&rows.length>1))throw Error('Device read unconfirmed');
   const seen=new Set(),out=[];
   for(let i=0;i<rows.length;i++){
     const row=Object.hasOwn(rows,i)?rows[i]:null;
     if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||!Object.hasOwn(row,'id')||!Object.hasOwn(row,'data')||
       typeof row.id!=='string'||!/^[0-9a-f]{16}$/.test(row.id)||(requested!==undefined&&row.id!==requested)||seen.has(row.id)||typeof row.data!=='string')
       throw Error('Device read unconfirmed');
     let d;
     try{d=JSON.parse(require('./cloud-portable').canonicalJson(row.data));}catch{throw Error('Device read unconfirmed');}
     if(!d||typeof d!=='object'||Array.isArray(d)||!['id','hash','token','created','lastSeen'].every(k=>Object.hasOwn(d,k))||
       d.id!==row.id||typeof d.hash!=='string'||!validDevice(d)||
       (Object.hasOwn(d,'paused')&&typeof d.paused!=='boolean')||
       (Object.hasOwn(d,'calendar')&&typeof d.calendar!=='boolean'))throw Error('Device read unconfirmed');
     // Valid legacy omissions keep their existing defaults. Future profile
     // strings still use profileOf's conservative viewer fallback.
     seen.add(row.id);out.push(d);
   }
   return requested===undefined?out:(out.length===1?out[0]:null);
 }
function deviceMutationScope(token){
  if(token===undefined)return token;
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{20,200}$/.test(token))throw Error('Invalid device scope');
  return token;
}
function confirmedDeviceMutation(rows,id,expected){
  if(Array.isArray(rows)&&rows.length===0)return false;
  const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
  const keys=['id',...Object.keys(expected)];
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==keys.length||
    !keys.every(k=>Object.hasOwn(row,k))||row.id!==id||Object.keys(expected).some(k=>row[k]!==expected[k]))
    throw Error('Device update outcome unconfirmed');
  return true;
}
function createDeviceStore(query,operations=null,{schemaInitializer=null}={}) {
  async function init(existing = []) {
    if(schemaInitializer){if(!operations)throw Error('Provider operations required');await schemaInitializer();}
    else {await query('CREATE TABLE IF NOT EXISTS ytmr_devices_v1 (id text PRIMARY KEY, data jsonb NOT NULL)');
    await query('CREATE TABLE IF NOT EXISTS ytmr_migrations_v1 (name text PRIMARY KEY)');}
    if(operations){await operations.importDevices(existing);return operations.listDevices();}
    // Import the old file once, transactionally. A later restart cannot bring
    // back a revoked device from an old disk file.
    const plan=deviceImportStatements('postgres',cleanDevices(existing));
    confirmDeviceImportResults([await query(plan[0].sql,plan[0].params)],'postgres');
    const rows = await query('SELECT id,data::text AS data FROM ytmr_devices_v1');
    return confirmDeviceReadRows(rows);
  }
  async function initExisting(){
    // The migration has already carried the full canonical data model. A
    // fresh portable boot must never replay a legacy local device-file import.
    if(!schemaInitializer||!operations)throw Error('Verified portable schema required');
    await schemaInitializer();return operations.listDevices();
  }
  async function lookup(id){
    if(operations)return operations.lookupDevice(id);
    if(typeof id!=='string'||!/^[0-9a-f]{16}$/.test(id))throw Error('Invalid device ID');
    return confirmDeviceReadRows(await query('SELECT id,data::text AS data FROM ytmr_devices_v1 WHERE id=$1',[id]),id);
  }
  async function insert(device) {
    if (!validDevice(device)) throw new Error('Invalid device');
    if(operations)return operations.insertDevice(device);
    const rows=await query("INSERT INTO ytmr_devices_v1 (id,data) VALUES ($1,$2::jsonb) RETURNING id,CASE WHEN data=$2::jsonb THEN 'yes' ELSE 'no' END AS applied",
      [device.id,JSON.stringify(device)]);
    // Confirm exact identity and payload inside the database without returning
    // a token, credential hash, or any other personal device field.
    if(confirmedDeviceMutation(rows,device.id,{applied:'yes'})!==true)throw Error('Device insert outcome unconfirmed');
    return true;
  }
  async function remove(id,token=undefined) {
    if(typeof id!=='string'||!/^[0-9a-f]{16}$/.test(id))throw Error('Invalid device ID');
    token=deviceMutationScope(token);
    if(operations)return operations.revokeDevice(id,token);
    const rows=await query("DELETE FROM ytmr_devices_v1 WHERE id=$1"+
      (token===undefined?'':" AND data->>'token'=$2::text")+" RETURNING id",
      [id,...(token===undefined?[]:[token])]);
    // An exact deleted id or a definitive zero-row result confirms absence
    // only in the requested scope. Malformed/lost acknowledgements throw.
    confirmedDeviceMutation(rows,id,{});
    return true;
  }
  async function rename(id, name, lastSeen, token=undefined) {
    token=deviceMutationScope(token);
    if(operations)return operations.renameDevice(id,name,lastSeen,token);
    // Update only existing rows. A delayed rename never resurrects a revoked key.
    const rows=await query("UPDATE ytmr_devices_v1 SET data=data || jsonb_build_object('name',$2::text,'lastSeen',$3::bigint) WHERE id=$1"+
      (token===undefined?'':" AND data->>'token'=$4::text")+" AND NOT (data ? 'nativeNameReceiptProtocol') RETURNING id,data->>'name' AS applied,data->>'lastSeen' AS observed",
      [id,name,String(lastSeen),...(token===undefined?[]:[token])]);
    return confirmedDeviceMutation(rows,id,{applied:name,observed:String(lastSeen)});
  }
  async function setAccess(id, field, enabled, token=undefined) {
    if (!['paused','calendar'].includes(field) || typeof enabled !== 'boolean') throw new Error('Invalid device permission');
    token=deviceMutationScope(token);
    if(operations)return operations.setDeviceAccess(id,field,enabled,token);
    const rows=await query("UPDATE ytmr_devices_v1 SET data=data || jsonb_build_object($2::text,$3::boolean) WHERE id=$1"+
      (token===undefined?'':" AND data->>'token'=$4::text")+" RETURNING id,data->>($2::text) AS applied",
      [id,field,String(enabled),...(token===undefined?[]:[token])]);
    return confirmedDeviceMutation(rows,id,{applied:String(enabled)});
  }
  async function setProfile(id,profile,token=undefined){
    if(!['full','dj','viewer'].includes(profile))throw Error('Invalid device profile');
    token=deviceMutationScope(token);
    if(operations)return operations.setDeviceProfile(id,profile,token);
    const rows=await query("UPDATE ytmr_devices_v1 SET data=data || jsonb_build_object('profile',$2::text) WHERE id=$1"+
      (token===undefined?'':" AND data->>'token'=$3::text")+" RETURNING id,data->>'profile' AS applied",
      [id,profile,...(token===undefined?[]:[token])]);
    return confirmedDeviceMutation(rows,id,{applied:profile});
  }
  return { init, initExisting, lookup, insert, remove, rename, setAccess,setProfile };
}
module.exports = { deviceImportStatements, confirmDeviceImportResults, neonQuery, createDeviceStore, validDevice, cleanDevices, deviceMutationScope, confirmedDeviceMutation, confirmDeviceReadRows };
