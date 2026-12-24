'use strict';

const { encodeValue } = require('./cloud-portable');
const { cleanDevices, validDevice } = require('./neon-store');
const { cleanLayout } = require('./phone-layout');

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

// The transport must execute each batch in one atomic write transaction.
// Production SQL routing and provider eligibility remain outside this adapter.
function createAppOps(provider,runAtomic) {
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
  const projection='CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated';
  async function query(sql,params) {
    const [rows]=await runAtomic([{sql,params}]);
    return rows;
  }

  async function importDevices(existing) {
    const payload=JSON.stringify(cleanDevices(existing));
    if (pg) {
      await query(`WITH migration AS (
        INSERT INTO ytmr_migrations_v1(name) VALUES ('paired-devices-file-v1')
        ON CONFLICT DO NOTHING RETURNING name
      )
      INSERT INTO ytmr_devices_v1(id,data)
      SELECT item->>'id',item FROM jsonb_array_elements($1::jsonb) AS t(item)
      WHERE EXISTS (SELECT 1 FROM migration) ON CONFLICT(id) DO NOTHING`,[payload]);
    } else {
      // SQLite cannot return rows from a writable CTE. Taking the write lock
      // for the whole batch keeps the import and its revocation guard atomic.
      await runAtomic([
        {sql:`INSERT INTO ytmr_devices_v1(id,data)
          SELECT json_extract(item.value,'$.id'),item.value FROM json_each(?1) AS item
          WHERE NOT EXISTS (SELECT 1 FROM ytmr_migrations_v1 WHERE name='paired-devices-file-v1')
          ON CONFLICT(id) DO NOTHING`,params:[payload]},
        {sql:`INSERT INTO ytmr_migrations_v1(name) VALUES ('paired-devices-file-v1')
          ON CONFLICT(name) DO NOTHING`,params:[]}
      ]);
    }
  }
  async function listDevices() {
    const rows=await query('SELECT CAST(data AS TEXT) AS data FROM ytmr_devices_v1',[]);
    return cleanDevices(rows.map(row=>JSON.parse(row.data)));
  }
  async function insertDevice(device) {
    if (!validDevice(device)) throw Error('Invalid device');
    await query(`INSERT INTO ytmr_devices_v1(id,data) VALUES (${param(1)},${param(2,'jsonb')})`,
      [deviceId(device.id),JSON.stringify(device)]);
  }
  async function revokeDevice(id) {
    await query(`DELETE FROM ytmr_devices_v1 WHERE id=${param(1)}`,[deviceId(id)]);
  }
  async function setDeviceAccess(id,field,enabled) {
    if (!['paused','calendar'].includes(field)||typeof enabled!=='boolean') throw Error('Invalid device permission');
    const data=pg?"data||jsonb_build_object($2::text,$3::boolean)":"json_set(data,'$.'||?2,json(?3))";
    // An update after revocation may affect zero rows. It cannot reinsert.
    const rows=await query(`UPDATE ytmr_devices_v1 SET data=${data} WHERE id=${param(1)} RETURNING id`,
      [deviceId(id),field,String(enabled)]);
    return rows.length===1;
  }
  async function setDeviceProfile(id,profile) {
    if (!['full','dj','viewer'].includes(profile)) throw Error('Invalid device profile');
    const data=pg?"data||jsonb_build_object('profile',$2::text)":"json_set(data,'$.profile',?2)";
    const rows=await query(`UPDATE ytmr_devices_v1 SET data=${data} WHERE id=${param(1)} RETURNING id`,
      [deviceId(id),profile]);
    return rows.length===1;
  }
  async function renameDevice(id,name,lastSeen) {
    const data=pg?"data||jsonb_build_object('name',$2::text,'lastSeen',$3::bigint)":
      "json_set(data,'$.name',?2,'$.lastSeen',CAST(?3 AS INTEGER))";
    const rows=await query(`UPDATE ytmr_devices_v1 SET data=${data} WHERE id=${param(1)} RETURNING id`,
      [deviceId(id),encodeValue('text',name),natural64(lastSeen)]);
    return rows.length===1;
  }

  async function readLayoutLease(room) {
    const expires=pg?`GREATEST(lease_until,${lease})`:`MAX(COALESCE(lease_until,''),${lease})`;
    const [row]=await query(`UPDATE ytmr_phone_layout_v1 SET lease_until=${expires}
      WHERE room=${param(1)} RETURNING ${projection}`,[scope(room)]);
    return row?{layout:cleanLayout(JSON.parse(row.layout)),updated:natural64(row.updated)}:null;
  }
  async function saveLayoutIfCurrent(room,input,expected) {
    const params=[scope(room),JSON.stringify(cleanLayout(input))];
    const [row]=expected===null?
      await query(`INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until)
        VALUES (${param(1)},${param(2,'jsonb')},${revision},${lease})
        ON CONFLICT(room) DO NOTHING RETURNING CAST(updated AS TEXT) AS updated`,params):
      await query(`UPDATE ytmr_phone_layout_v1 SET layout=${param(2,'jsonb')},
        updated=${later}(${revision},updated+1),lease_until=${lease}
        WHERE room=${param(1)} AND updated=${param(3,'bigint')}
          AND (lease_until IS NULL OR lease_until<=${clock})
        RETURNING CAST(updated AS TEXT) AS updated`,[...params,natural64(expected)]);
    return row?{updated:natural64(row.updated)}:null;
  }

  async function readShareSnapshot(room,id) {
    const [row]=await query(`SELECT CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,
      CAST(synced AS TEXT) AS synced
      FROM ytmr_ai_shares_v1 WHERE room=${param(1)} AND id=${param(2)} AND slot IS NOT NULL`,[scope(room),shareId(id)]);
    return row||null;
  }
  async function saveShareSnapshotIfCurrent(room,id,snapshot) {
    const version=pg?"config->>'configVersion'":"json_extract(config,'$.configVersion')";
    const history=json(snapshot.history);
    if (!Array.isArray(JSON.parse(history))) throw Error('Invalid snapshot history');
    // Compare the stored text returned by readShareSnapshot. This preserves
    // lossless JSON and rejects normalization changes as conflicts.
    const [row]=await query(`UPDATE ytmr_ai_shares_v1 SET history=${param(4,'jsonb')},synced=${param(5,'bigint')},streak=0
      WHERE room=${param(1)} AND id=${param(2)} AND slot IS NOT NULL AND ${version}=${param(3)}
        AND CAST(history AS TEXT)=${param(6)} AND CAST(config AS TEXT)=${param(7)}
      RETURNING id`,[scope(room),shareId(id),configVersion(snapshot.configVersion),history,
      natural64(snapshot.synced),json(snapshot.expectedHistory),json(snapshot.expectedConfig)]);
    return !!row;
  }
  async function revokeShare(room,id) {
    const [row]=await query(`UPDATE ytmr_ai_shares_v1 SET slot=NULL,secret_hash=NULL,
      config='{}',history='[]',synced=NULL,requests=0,bytes=0,full_requests=0,
      change_requests=0,last_access=NULL,failures=0,streak=0,saved_bytes=0
      WHERE room=${param(1)} AND id=${param(2)} RETURNING id`,[scope(room),shareId(id)]);
    return !!row;
  }
  async function recordShareAccess(id,linkHash,access) {
    if (!['full','changes','other'].includes(access.view)) throw Error('Invalid share view');
    const [row]=await query(`UPDATE ytmr_ai_shares_v1 SET requests=requests+1,bytes=bytes+${param(3,'bigint')},
      last_access=${param(4,'bigint')},full_requests=full_requests+${param(5,'bigint')},
      change_requests=change_requests+${param(6,'bigint')},saved_bytes=saved_bytes+${param(7,'bigint')}
      WHERE id=${param(1)} AND secret_hash=${param(2)} AND slot IS NOT NULL
      RETURNING id`,[shareId(id),secretHash(linkHash),natural64(access.bytes),natural64(access.at),
      access.view==='full'?'1':'0',access.view==='changes'?'1':'0',natural64(access.savedBytes)]);
    return !!row;
  }

  return Object.freeze({
    importDevices,listDevices,insertDevice,revokeDevice,setDeviceAccess,setDeviceProfile,renameDevice,
    readLayoutLease,saveLayoutIfCurrent,
    readShareSnapshot,saveShareSnapshotIfCurrent,revokeShare,recordShareAccess
  });
}

module.exports={createAppOps};
