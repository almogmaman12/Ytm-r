'use strict';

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
    await query(`WITH migration AS (
      INSERT INTO ytmr_migrations_v1 (name) VALUES ('paired-devices-file-v1')
      ON CONFLICT DO NOTHING RETURNING name
    ) INSERT INTO ytmr_devices_v1 (id,data)
      SELECT item->>'id',item FROM jsonb_array_elements($1::jsonb) AS t(item)
      WHERE EXISTS (SELECT 1 FROM migration) ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(cleanDevices(existing))]);
    const rows = await query('SELECT data::text AS data FROM ytmr_devices_v1');
    return cleanDevices(rows.map(row => JSON.parse(row.data)));
  }
  async function initExisting(){
    // The migration has already carried the full canonical data model. A
    // fresh portable boot must never replay a legacy local device-file import.
    if(!schemaInitializer||!operations)throw Error('Verified portable schema required');
    await schemaInitializer();return operations.listDevices();
  }
  async function lookup(id){
    if(operations)return operations.lookupDevice(id);
    const [row]=await query('SELECT data::text AS data FROM ytmr_devices_v1 WHERE id=$1',[id]);
    const d=row&&JSON.parse(row.data);
    return validDevice(d)&&d.id===id?d:null;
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
      (token===undefined?'':" AND data->>'token'=$4::text")+" RETURNING id,data->>'name' AS applied,data->>'lastSeen' AS observed",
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
module.exports = { neonQuery, createDeviceStore, validDevice, cleanDevices, deviceMutationScope, confirmedDeviceMutation };
