// YT Music Remote - relay server
// Extension (role=pc) and phone (role=phone) both connect OUTBOUND to /ws
// with the same secret token. The server forwards whitelisted commands
// phone -> pc and state updates pc -> phone. Nothing is stored on disk.

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const push = require('./calendar-push');
const {createCalendarCache,TTL:CAL_CACHE_TTL}=require('./calendar-cache');
const {neonQuery}=require('./neon-store');
const {roomKey,hashKey}=require('./calendar-neon');
const {createApplicationServices,createTelemetryServices}=require('./cloud-service-binding');
const {initializeLegacyRelayServices,closeRelaySockets,replaceCalendarSubscriptions,createRelayWorkDrain}=require('./relay-service-startup');
const {createCloudProbes}=require('./cloud-probes');
const {profiles,profileOf,profileAllows}=require('./device-profiles');
const {createServiceHealth}=require('./service-health');
const {classifyRelayDataRequest,mayRequestRelayDataStartup,dispatchRelayDataRequest}=require('./relay-data-http');
const {pairedDeviceFromKey,pairedPermissionState}=require('./relay-device-auth');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const {readPhoneShell,phoneBuild}=require('./phone-shell');
const PHONE_SHELL=readPhoneShell();
const APP_VERSION=phoneBuild(PHONE_SHELL);
const BASIC_ZIP=require('./basic-package').buildBasicZip();
const RELEASE_NOTES=require('./release-notes.json');
const APP_RELEASE={version:APP_VERSION,notes:RELEASE_NOTES.phone.changes.map(([,summary])=>summary)};
const MIN_TOKEN_LEN = 20;
const ALLOWED_CMDS = new Set([
  'play', 'pause', 'toggle', 'next', 'previous', 'volume', 'seek', 'get_state',
  'search', 'play_video', 'play_next', 'queue_remove', 'yt_jump', 'yt_remove', 'yt_reorder',
  'queue_end', 'queue_clear', 'play_collection', 'collection_next', 'collection_end', 'open', 'library',
  'radio', 'health', 'related', 'suggest', 'block_current', 'block_remove', 'block_list', 'refresh', 'reload_tab', 'queue_restore', 'yt_remove_many', 'yt_move_many',
  'like', 'dislike', 'shuffle', 'repeat', 'speed', 'skip', 'sleep', 'save_playlist', 'skip_ad', 'add_to_playlist', 'boost', 'artist_radio', 'activate_sound',
]);
const MAX_MSG_BYTES = 65536;        // PC -> server (search results can be a few KB)
const MAX_PHONE_MSG_BYTES = 1024;   // phone -> server (commands are tiny)
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;      // albums, playlists, 'LM' (liked songs)
const BROWSE_ID_RE = /^(UC|MPREb_|VL)[A-Za-z0-9_-]{4,60}$/;   // artist / album / playlist pages
const SEARCH_KIND_RE = /^(song|album|artist|playlist)\|/;
const LIBRARY_SECTIONS = new Set(['home', 'playlists', 'albums', 'history']);
const QUEUE_REF_RE = /^\d{1,2}:[A-Za-z0-9_-]{11}$/;
const ID11 = '[A-Za-z0-9_-]{11}';
const QUEUE_MANY_RE = new RegExp(`^\\d{1,2}:${ID11}(,\\d{1,2}:${ID11}){0,39}$`);                       // pos:id,pos:id
const MOVE_MANY_RE = new RegExp(`^(top|bottom);${ID11}(,${ID11}){0,39}$`);                          // top;id,id
const RESTORE_RE = new RegExp(`^\\d{1,2};${ID11}(,${ID11}){0,59}(\\|\\d{1,2};${ID11}(,${ID11}){0,59}){0,39}$`);  // pos;ids|pos;ids
const QUEUE_MOVE_RE = /^\d{1,2}:[A-Za-z0-9_-]{11}:\d{1,2}$/;  // from position : video id : to position   // position in the site queue : video id
// Commands that put songs into the queue are tagged with who sent them ("added by ...").
const TAG_CMDS = new Set(['play_next', 'queue_end', 'collection_next', 'collection_end']);
const MAX_CMDS_PER_SEC = 10;        // per phone
const MAX_PC_MSGS_PER_SEC = 50;     // per PC connection
const MAX_CLIENTS = Number(process.env.MAX_CLIENTS) || 200;
const MAX_PHONES_PER_ROOM = 10;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' https: data: blob:",
    "connect-src 'self' ws: wss:",
    "manifest-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; '),
};

// ---- Over-the-air payload ----
// The browser extension is a small loader. The code that actually runs on music.youtube.com
// lives in public/ota/ and is downloaded from THIS server. Update it by changing those files
// and redeploying (for example git push). public/ota/ota.json lists the files; this server
// adds a SHA-256 fingerprint for each and a version that changes whenever any file changes.
const OTA_DIR = path.join(PUBLIC_DIR, 'ota');
const OTA_CORS = {
  'Access-Control-Allow-Origin': '*',     // payload files are public, not secret
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-store',
};
let otaMemo = { at: 0, body: null };

function buildOtaManifest() {
  const cfg = JSON.parse(fs.readFileSync(path.join(OTA_DIR, 'ota.json'), 'utf8'));
  if (!Array.isArray(cfg.files) || !cfg.files.length || cfg.files.length > 6) throw new Error('ota.json: bad file list');
  const files = [];
  const parts = [];
  for (const f of cfg.files) {
    if (!f || !/^[A-Za-z0-9_.-]+\.js$/.test(f.name) || (f.world !== 'MAIN' && f.world !== 'USER_SCRIPT')) {
      throw new Error('ota.json: bad entry');
    }
    const buf = fs.readFileSync(path.join(OTA_DIR, f.name));
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    if (f.target != null && f.target !== 'calendar' && f.target !== 'music') throw new Error('ota.json: bad target');
    if (f.target === 'calendar' && f.world !== 'USER_SCRIPT') throw new Error('ota.json: bad calendar world');
    const target = f.target || 'music';
    files.push({ name: f.name, world: f.world, target, sha256, size: buf.length });
    parts.push(`${f.name}:${f.world}:${target}:${sha256}`);
  }
  const version = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);
  return { version, requiresShell: Number(cfg.requiresShell) || 1, files };
}

function otaUpdateInfo(){
  try{
    if(!otaMemo.body||Date.now()-otaMemo.at>2000)otaMemo={at:Date.now(),body:JSON.stringify(buildOtaManifest())};
    const m=JSON.parse(otaMemo.body);return {version:m.version,requiresShell:m.requiresShell};
  }catch{return null;}
}
function nativeView(room){
  const state=room.native&&room.nativeState&&Date.now()-room.nativeState.at<150000?room.nativeState:null;
  return {online:!!room.native,state,browserOnline:!!room.agent,browserUpdate:room.agent?room.browserUpdate||null:null,payload:room.pc?text(room.version,20):null,phoneBuild:APP_VERSION,ota:otaUpdateInfo()};
}
function serveOtaManifest(req, res) {
  try {
    if (!otaMemo.body || Date.now() - otaMemo.at > 2000) {
      otaMemo = { at: Date.now(), body: JSON.stringify(buildOtaManifest()) };
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...OTA_CORS });
    res.end(req.method === 'HEAD' ? undefined : otaMemo.body);
  } catch (e) {
    console.error('OTA manifest error:', e.message);
    plain(res, 500, 'OTA payload is misconfigured', OTA_CORS);
  }
}

// ---- Logging: who connected and who sent what ----
// Goes to the server's normal output (Render: the Logs tab). The token itself is never logged,
// only a short fingerprint of it ("room"), so lines from one setup can be matched up.
const LOG_COMMANDS = process.env.LOG_COMMANDS !== '0';           // LOG_COMMANDS=0 turns command lines off
const QUIET_CMDS = new Set(['volume', 'seek', 'get_state', 'suggest']);    // fire constantly; shown only with LOG_ALL=1
const text = (v, n = 80) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '').slice(0, n);   // keeps any language
const clean = (v, n = 60) => String(v == null ? '' : v).replace(/[^\x20-\x7e]/g, '?').slice(0, n);
const roomId = (token) => crypto.createHash('sha256').update(token).digest('hex').slice(0, 6);

function log(room, text) {
  console.log(`${new Date().toISOString()} [room ${room}] ${text}`);
}

// "Android Chrome", "iOS Safari", "Windows Chrome", ...: enough to tell your devices apart.
function deviceLabel(ua = '') {
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : ua ? 'other browser' : 'no user-agent';
  return `${os} ${br}`;
}

// The caller's address. Behind a host's proxy (Render, Fly...) it arrives in X-Forwarded-For.
// Only for the log: it can be faked by a client talking to the server directly.
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = xff || req.socket.remoteAddress || '';
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip.replace(/^::ffff:/, '') : 'unknown';
}

// ---- Access codes ----
// A token alone is not enough when these environment variables are set on the relay (they are
// set in the host's dashboard, never in the repo):
//   ACCESS_CODE  phones must prove they know it
//   PC_CODE      the PC (extension) must prove it too, so nobody can take the PC's place
// Nobody sends the code itself: the relay sends a random challenge and the client answers with
// HMAC-SHA256(code, token|role|challenge). Read at connection time, so it can change on restart.
const accessCode = () => process.env.ACCESS_CODE || '';
const pcCode = () => process.env.PC_CODE || '';
const calendarSecure = () => accessCode().length >= 8 && pcCode().length >= 8;
const codeFor = (role) => (role === 'phone' ? accessCode() : pcCode());   // 'pc' and 'agent' are the PC side
function proofFor(code, token, role, nonce) {
  return crypto.createHmac('sha256', code).update(`${token}|${role}|${nonce}`).digest('hex');
}
function proofOk(code, token, role, nonce, proof) {
  const want = Buffer.from(proofFor(code, token, role, nonce));
  const got = Buffer.from(String(proof || ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const AUTH_TIMEOUT_MS = 8000;
const MAX_BAD_CODES = 5;                  // wrong answers allowed from one address ...
const BAD_CODE_WINDOW_MS = 10 * 60 * 1000;  // ... in this long, before it is blocked
const BLOCK_MS = 15 * 60 * 1000;
const failures = new Map();               // ip -> { n, first, until }
function isBlocked(ip) {
  const f = failures.get(ip);
  return !!f && f.until > Date.now();
}
function noteBadCode(ip) {
  const now = Date.now();
  let f = failures.get(ip);
  if (!f || now - f.first > BAD_CODE_WINDOW_MS) f = { n: 0, first: now, until: 0 };
  f.n++;
  if (f.n >= MAX_BAD_CODES) {if(f.until<=now)ops.emit(null,'blocked');f.until = now + BLOCK_MS;}
  failures.set(ip, f);
  return f;
}
const authPruneTimer=setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of failures) if (f.until < now && now - f.first > BAD_CODE_WINDOW_MS) failures.delete(ip);
}, 60000).unref();
const cleanName = (v) => String(v == null ? '' : v).replace(/[^\p{L}\p{N} ._'’-]/gu, '').trim().slice(0, 24);

// ---- Pairing a second phone with a short code ----
// A phone that is already in (it knows the token) can ask for a one-time code that lasts 2 minutes.
// A new phone types it and gets its own device key; after that it connects with the key alone, with
// no token and no access code. The owner can list those phones and remove any of them. Paired
// phones can use the remote but cannot pair or remove phones. Keys are kept as hashes. The room
// token is stored in the devices file next to them, so protect that file like the environment
// variables. Set DEVICES_FILE to a path on a persistent disk to keep pairings across redeploys.
const DEVICES_FILE = process.env.DEVICES_FILE || path.join(__dirname, 'devices.json');
const PAIR_TTL_MS = 120000;
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I, so it is easy to read out
const MAX_DEVICES_PER_ROOM = 8;
const pairCodes = new Map();      // code -> { token, exp }
const devices = new Map();        // id -> { id, name, hash, token, created, lastSeen }
const stores=require('./cloud-storage').storage(process.env,globalThis.fetch,Date.now);
const cloudProbes=createCloudProbes(process.env,globalThis.fetch,stores);
const hasAuthenticatedClient=()=>[...wss.clients].some(c=>c.joined&&c.readyState===1);
const {isUnconfirmedMutation}=require('./cloud-router');
const {validLayoutExpectedVersion,isLayoutMutationUnconfirmed}=require('./phone-layout');
const databaseRouter=require('./cloud-router').createRouter(process.env,stores,hasAuthenticatedClient);
// Active only on the real existing legacy guarded router. The independent
// journal-required policy cannot be bypassed by this narrower native receipt.
const nativeAlertReceipts=(process.env.YTMR_ALERT_JOURNAL_POLICY||'disabled')==='disabled'?
  require('./cloud-native-alert-receipt').createNativeAlertReceipts({router:databaseRouter,key:process.env.YTMR_NATIVE_ALERT_RECEIPT_KEY}):null;
// Optional separately reviewed native-only share effect; same stable root
// secret, purpose-separated HKDF, same aggregate receipt capacity.
const nativeShareRevokeReceipts=process.env.YTMR_NATIVE_SHARE_REVOKE_RECEIPTS==='1'?
 require('./cloud-native-share-revoke-receipt').createNativeShareRevokeReceipts({router:databaseRouter,key:process.env.YTMR_NATIVE_ALERT_RECEIPT_KEY,allowOrdinaryOnly:true}):null;
// Dormant until a reviewed cap-retention/security-revocation policy exists.
// Dormant until the Companion stable intent and cap-safe policy are qualified.
const nativeBackupDeleteReceipts=process.env.YTMR_NATIVE_BACKUP_DELETE_RECEIPTS==='1'?
 require('./cloud-native-backup-delete-receipt').createNativeBackupDeleteReceipts({router:databaseRouter,key:process.env.YTMR_NATIVE_ALERT_RECEIPT_KEY}):null;
const nativeDeviceRevokeReceipts=process.env.YTMR_NATIVE_DEVICE_REVOKE_RECEIPTS==='1'?
 require('./cloud-native-device-revoke-receipt').createNativeDeviceRevokeReceipts({router:databaseRouter,key:process.env.YTMR_NATIVE_ALERT_RECEIPT_KEY}):null;
// Non-security self name only, behind the existing native legacy journal
// key/policy. A full hot receipt cap leaves the server name unchanged.
const nativeDeviceRenameEnabled=(process.env.YTMR_NATIVE_DEVICE_RENAME_RECEIPTS||'enabled')==='enabled'&&
 (process.env.YTMR_ALERT_JOURNAL_POLICY||'disabled')==='disabled'&&!!databaseRouter;
const nativeDeviceRenameReceipts=nativeDeviceRenameEnabled?
 require('./cloud-native-device-rename-receipt').createNativeDeviceRenameReceipts({router:databaseRouter,key:process.env.YTMR_NATIVE_ALERT_RECEIPT_KEY}):null;
// Separate native layout path, using the existing actual PG lease and key.
const nativeLayoutReceipts=(process.env.YTMR_NATIVE_LAYOUT_RECEIPTS||'enabled')==='enabled'&&
  !!(process.env.UPSTASH_REDIS_REST_URL||process.env.CLOUDFLARE_KV_NAMESPACE_ID||process.env.TURSO_DATABASE_URL||process.env.CLOUDFLARE_D1_DATABASE_ID)?
  require('./cloud-native-layout-receipt').createNativeLayoutReceipts({router:databaseRouter,key:process.env.YTMR_NATIVE_ALERT_RECEIPT_KEY}):null;
// Versioned alert intent boundary. No qualified hosted V3 journal adapter
// ships in this relay generation. Even an explicitly requested policy cannot
// enable writes until the real independent acceptance/authority factory exists.
const ownerAlertJournalRoute=require('./cloud-owner-alert-admission').createOwnerAlertJournalRoute({
  policy:process.env.YTMR_ALERT_JOURNAL_POLICY||'disabled'
});
// Explicit typed archived preference read never falls back to cached or
// legacy data. The production bridge remains unqualified and unattached.
const ownerArchivedPreferenceAdmission=require('./cloud-owner-archived-preference-admission').createOwnerArchivedPreferenceAdmission();
// The separate warning-enable intent can never turn into an ordinary
// preference mutation; no hosted V3 acceptance adapter is attached.
const ownerWarningJournalRoute=require('./cloud-owner-warning-admission').createOwnerWarningJournalRoute({
  policy:process.env.YTMR_WARNING_JOURNAL_POLICY||'disabled'
});
const legacyDatabaseUrl=!databaseRouter?process.env.DATABASE_URL:null;
let legacyTransport;
// Construct no connection and make no catalog request at HTTP bind. Every
// raw legacy query is disabled until the same transport proves cold metadata
// on genuine client demand, even if a service calls it prematurely.
const legacyCatalog=legacyDatabaseUrl?require('./legacy-catalog-gate').createLegacyCatalogGate((sql,params)=>{
  if(!legacyTransport)legacyTransport=neonQuery(legacyDatabaseUrl);
  return legacyTransport(sql,params);
}):null;
let databaseReady=!databaseRouter&&!legacyCatalog;
const {recoveryState,createRecoveryDemand}=require('./relay-recovery');const startup=recoveryState();
const relayScheduler=require('./relay-scheduler-client').client();
const {createTrafficCounters,sampleRoomSessions,sampleClientVersions}=require('./relay-traffic-counters');
const relayTraffic=createTrafficCounters();
const nativeReceiptRuntime=require('./cloud-native-receipt-observation').createNativeReceiptObservation();
const degradedPlayback=require('./degraded-playback').createDegradedPlayback({ownerCode:accessCode,pcCode,proofOk,isBlocked,noteBadCode,onActivity:()=>{requestInitialization();relayScheduler.activity();},observeTraffic:relayTraffic.frame,log:console.log});
let requestInitialization=()=>{};
function relayAvailability(){
  const catalogRouting=legacyCatalog?.status();
  const routing=databaseRouter?.status()||catalogRouting;
  const status=startup.publicStatus(databaseReady&&!databaseRouter?.uncertain(),routing,cloudManager.recoveryQuota());
  // An immutable configuration block is already known before demand. Keep
  // the existing coarse protected status and retry interval, not a fake idle
  // cold-start state or any private configuration detail.
  return databaseRouter?.configurationBlocked||catalogRouting?{...status,state:'degraded'}:status;
}
const rawQuery=databaseRouter?databaseRouter.query:legacyCatalog?.query||null;
const rawNamedOps=databaseRouter?databaseRouter.named():null;
const {ops,system}=createTelemetryServices({query:rawQuery,operations:rawNamedOps,nativeAlertReceipts,onAlert:(scope,event)=>{if(!accessCode())return;for(const [token,room] of rooms){if((scope!=='*'&&roomKey(token)!==scope)||!ops.cloudDeliveryEnabled(roomKey(token),event.kind))continue;for(const p of room.phones)if(p.joined&&!p.dev)send(p,{type:'ops_alert',event});}}});
const cloudQuery=system.query?async(q,p)=>{const at=Date.now();let ok=false;try{const r=await system.query(q,p);ok=true;return r;}finally{ops.measure(q,Date.now()-at,ok);}}:null;
const serviceHealth=createServiceHealth(cloudQuery,{routedStatus:databaseRouter?()=>({...databaseRouter.status(),ready:databaseReady&&!databaseRouter.uncertain()}):null});
// Migrate live application callsites incrementally onto the named operation
// interface. The currently verified runtime remains PostgreSQL only.
const applicationOperations=databaseRouter?databaseRouter.named(async(batch,run)=>{
  const at=Date.now();let ok=false;
  try{const result=await system.track(run);ok=true;return result;}
  finally{ops.measure(batch[0].sql,Date.now()-at,ok);}
}):null;
const {weeklyPrefixOf}=require('./ai-shares');
const {cloudDevices,cloudCalendar,activity,aiShares,companionBackup,phoneLayout:primaryLayout,listening}=createApplicationServices({
  query:cloudQuery,operations:applicationOperations,pcCode,calendarSecure,nativeShareRevokeReceipts,nativeBackupDeleteReceipts,
  leases:!!(process.env.UPSTASH_REDIS_REST_URL||process.env.CLOUDFLARE_KV_NAMESPACE_ID||process.env.TURSO_DATABASE_URL||process.env.CLOUDFLARE_D1_DATABASE_ID),
  isOnline:key=>{
    for(const [token,room] of rooms)if(roomKey(token)===key)return room.native?.readyState===1&&room.nativeState?.filesEnabled===true;
    return false;
  }
});
const cloudManager=require('./cloud-manager').createManager({
  notify:ops.cloudAlert,stores,databaseRouter,optionalActivity:hasAuthenticatedClient,primary:primaryLayout,nativeLayoutReceipts,query:cloudQuery,probes:cloudProbes,serviceHealth
});
const phoneLayout=cloudManager.layout;
function nativeReceiptCapabilities(){
  // Only existing process-local adapter/authority state. No query, key
  // material, account, room, or capability dispatch occurs here.
  const ready=databaseReady&&databaseRouter?.uncertain()===false;
  const markEnabled=(process.env.YTMR_ALERT_JOURNAL_POLICY||'disabled')==='disabled';
  const warningEnabled=markEnabled&&(process.env.YTMR_WARNING_JOURNAL_POLICY||'disabled')==='disabled';
  const layoutEnabled=(process.env.YTMR_NATIVE_LAYOUT_RECEIPTS||'enabled')==='enabled';
  const shareEnabled=process.env.YTMR_NATIVE_SHARE_REVOKE_RECEIPTS==='1';
  const status=(enabled,adapter,callable)=>{
    const configured=enabled&&!!adapter&&callable===true;
    let eligible=false;
    try{eligible=configured&&ready===true&&adapter.available()===true;}catch{}
    return {enabled,configured,eligible};
  };
  return {
    mark_read:status(markEnabled,nativeAlertReceipts,typeof ops.markReadNative==='function'),
    cloud_warning:status(warningEnabled,nativeAlertReceipts,typeof ops.setCloudWarningNative==='function'&&typeof ops.nativeWarningBase==='function'),
    layout:status(layoutEnabled,nativeLayoutReceipts,typeof phoneLayout.prepareNative==='function'&&typeof phoneLayout.saveNative==='function'),
    ai_share_revoke:status(shareEnabled,nativeShareRevokeReceipts,true)
  };
}
const relayStarted=Date.now();
const pendingPairs=new Map();
const deviceAccessPending=new Set();
const deviceNamePending=new Set();
const devicePermissionUnconfirmed=new Map();
try {
  const saved = JSON.parse(fs.readFileSync(DEVICES_FILE, 'utf8'));
  for (const d of Array.isArray(saved) ? saved : []) {
    if (d && /^[0-9a-f]{16}$/.test(d.id) && /^[0-9a-f]{64}$/.test(d.hash) && typeof d.token === 'string') devices.set(d.id, d);
  }
} catch { /* none yet */ }
let devSaveTimer = null;
function saveDevices() {
  if(cloudDevices)return; // never fall back to an ephemeral file in cloud mode
  clearTimeout(devSaveTimer);
  devSaveTimer = setTimeout(() => {
    try {
      const tmp = DEVICES_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify([...devices.values()]), { mode: 0o600 });
      fs.renameSync(tmp, DEVICES_FILE);
    } catch (e) { console.warn('Could not save paired phones:', e.message); }
  }, 300);
}
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
function newPairCode(token) {
  for (const [c, v] of pairCodes) if (v.token === token || v.exp < Date.now()) pairCodes.delete(c);   // one live code per room
  let code = '';
  for (let i = 0; i < 8; i++) code += PAIR_ALPHABET[crypto.randomInt(PAIR_ALPHABET.length)];
  pairCodes.set(code, { token, exp: Date.now() + PAIR_TTL_MS });
  return code;
}
function deviceFromKey(key) { return pairedDeviceFromKey(devices,key); }
const deviceList = (token) => [...devices.values()].filter((d) => d.token === token)
  .map((d) => ({ id:d.id,name:d.name||'Phone',created:d.created,ago:Date.now()-(d.lastSeen||d.created),paused:d.paused===true,calendar:d.calendar===true,profile:profileOf(d),online:[...(rooms.get(token)?.phones||[])].some(p=>p.dev===d&&p.readyState===1) }));
// Sharing calendar data is explicitly granted by an owner, and never works while paused.
function deviceActive(d){return !d||(devices.get(d.id)===d&&!deviceAccessPending.has(d.id)&&!devicePermissionUnconfirmed.has(d.id)&&d.paused!==true);}
// Zero-row or uncertain permission changes cannot leave cached grants
// authoritative for inbound commands or outbound calendar/state broadcasts.
function quarantineDevicePermission(room,d){
  if(devices.get(d.id)!==d)return;
  devicePermissionUnconfirmed.set(d.id,Symbol());
  for(const phone of room.phones){if(phone.dev!==d)continue;room.phones.delete(phone);try{phone.close(1013,'authorization unavailable');}catch{}}
}
function refreshQuarantinedDevice(d,current,mark){
  if(!mark||devicePermissionUnconfirmed.get(d.id)!==mark||!current||current.id!==d.id||current.hash!==d.hash||current.token!==d.token||devices.get(d.id)!==d||deviceAccessPending.has(d.id))return false;
  if(['paused','calendar'].some(k=>!Object.hasOwn(current,k)||typeof current[k]!=='boolean')||!Object.hasOwn(current,'profile')||!profiles.includes(current.profile))return false;
  for(const k of ['paused','calendar','profile'])d[k]=current[k];
  devicePermissionUnconfirmed.delete(d.id);
  return true;
}
// Share the existing permission mutation lock with sign-out/revocation;
// pending or ambiguous deletion cannot leave cached grants usable.
async function removePairedDevice(room,d,token,ownerContext=null){
  if(!d||d.token!==token||devices.get(d.id)!==d)return 'unconfirmed';
  const id=d.id;
  if(deviceAccessPending.has(id))return 'busy';
  deviceAccessPending.add(id);
  if(devicePermissionUnconfirmed.has(id))devicePermissionUnconfirmed.set(id,Symbol());
  try{
    if(cloudDevices&&ownerContext!==null&&process.env.YTMR_NATIVE_DEVICE_REVOKE_RECEIPTS==='1'){
      // The exact owner and cached pairing generation must remain current.
      // Do not fall back to ordinary DELETE after a native receipt attempt.
      const expectedHash=d.hash,expectedCreated=d.created;
      const verifyOwner=()=>ownerContext.verifyOwner()===true&&devices.get(id)===d&&deviceAccessPending.has(id)&&d.token===token&&d.hash===expectedHash&&d.created===expectedCreated;
      const result=await nativeDeviceRevokeReceipts?.apply(token,d,{verifyOwner});
      if(!verifyOwner()||!(result?.status==='confirmed_receipt'&&result.nativeReceipt?.verified===true&&result.nativeReceipt.independentAcceptance===false&&result.nativeReceipt.durableJournalAck===false||
        result?.status==='confirmed_absent'&&result.mutationDispatched===false&&result.nativeReceipt===null)){
        quarantineDevicePermission(room,d);return 'unconfirmed';
      }
    }else if(cloudDevices&&await cloudDevices.remove(id,token)!==true){quarantineDevicePermission(room,d);return 'unconfirmed';}
    if(devices.get(id)!==d)return 'unconfirmed';
    devices.delete(id);devicePermissionUnconfirmed.delete(id);saveDevices();
    for(const phone of room.phones){if(phone.dev!==d)continue;room.phones.delete(phone);try{phone.close(4005,'removed');}catch{}}
    return 'confirmed';
  }catch{quarantineDevicePermission(room,d);return 'unconfirmed';}
  finally{deviceAccessPending.delete(id);}
}
// Explicit pause notification, independent of delivery of a WebSocket close code.
// Remove the socket from room broadcasts before sending anything.
function pauseSocket(ws,room){
  if(room)room.phones.delete(ws);
  if(ws.pauseNotified)return;
  ws.pauseNotified=true;
  send(ws,{type:'device_paused',paused:true});
  const timer=setTimeout(()=>{try{ws.close(4008,'device paused');}catch{}},350);
  timer.unref();
}
function mayReadCalendar(d){return calendarSecure()&&deviceActive(d)&&(!d||d.calendar===true);}
function sendCalendar(room,token){for(const p of room.phones)if(mayReadCalendar(p.dev))send(p,calendarFor(room,token));}
function notifyDeviceOwners(room,token){for(const p of room.phones)if(!p.dev)send(p,{type:'devices',list:deviceList(token)});}
const pairPruneTimer=setInterval(() => { const n = Date.now(); for (const [c, v] of pairCodes) if (v.exp < n) pairCodes.delete(c); }, 30000).unref();

// token -> { pc: ws|null, phones: Set<ws>, lastState: object|null }
const rooms = new Map();
// Durable server cache independent of browser tabs and websocket rooms.
const CALENDAR_CACHE_FILE=process.env.CALENDAR_CACHE_FILE||path.join(path.dirname(DEVICES_FILE),'calendar-cache.json');
const calendarCache=createCalendarCache(CALENDAR_CACHE_FILE,{cloud:cloudCalendar,onStatus:(key,ok)=>ops.emitScope(key,ok?'backup_recovered':'backup_failed')});
// Subscriptions live independently of sockets and rooms. The database never
// needs the raw room token for calendar or reminder data.
const calendarSubscriptions=new Map();
let subscriptionTail=Promise.resolve(),pushKeyId='';
function serializeSubscription(fn){
  const result=subscriptionTail.then(fn);
  subscriptionTail=result.catch(()=>{});
  return result;
}
function subscriptionsFor(token){
  const key=roomKey(token);
  return [...calendarSubscriptions].filter(([,sub])=>sub.roomKey===key);
}
async function changeSubscription(token,url,enabled,keys=null){
  return serializeSubscription(async()=>{
    const key=roomKey(token),old=calendarSubscriptions.get(url);
    const persist=async()=>{
      if(!cloudCalendar)return;
      try{if(await cloudCalendar.subscribe(url,key,pushKeyId,keys)!==true)throw Error('Notification registration unconfirmed');}
      catch(e){
        // An ambiguous endpoint move may already have committed. Never keep
        // sending the old owner's notifications to a possibly reassigned
        // endpoint. A later independent authenticated registration may retry.
        if(old&&calendarSubscriptions.get(url)===old)calendarSubscriptions.delete(url);
        throw e;
      }
    };
    if(enabled){
      if(old?.roomKey===key){
        if(keys&&(old.keys?.p256dh!==keys.p256dh||old.keys?.auth!==keys.auth)){await persist();old.keys=keys;}
        return true;
      }
      if(subscriptionsFor(token).length>=8)return false;
      await persist();
      calendarSubscriptions.set(url,{roomKey:key,sent:new Map(),pending:new Set(),keys});
    }else{
      // A previous ambiguous opt-out may have removed only the local entry.
      // A new explicit owner request still checks the durable scoped delete.
      // Never remove a different owner's local subscription.
      try{if(cloudCalendar&&await cloudCalendar.unsubscribe(url,key,pushKeyId)!==true)throw Error('Notification deletion unconfirmed');}
      finally{if(old?.roomKey===key&&calendarSubscriptions.get(url)===old)calendarSubscriptions.delete(url);}
    }
    return true;
  });
}
async function forgetRejectedSubscription(url,sub){
  if(calendarSubscriptions.get(url)!==sub)return;
  try{if(cloudCalendar&&await cloudCalendar.unsubscribe(url,sub.roomKey,pushKeyId)!==true)throw Error('Notification deletion unconfirmed');}
  finally{if(calendarSubscriptions.get(url)===sub)calendarSubscriptions.delete(url);}
}
function saveReminderResult(url,sub,eventKey,status){
  return serializeSubscription(async()=>{
    if(calendarSubscriptions.get(url)!==sub)return;
    if(status===404||status===410){
      await forgetRejectedSubscription(url,sub);
    }else if(status>=200&&status<300){
      const first=![...calendarSubscriptions.values()].some(s=>s.roomKey===sub.roomKey&&s.sent.has(eventKey));
      sub.sent.set(eventKey,Date.now());
      if(first)ops.emitScope(sub.roomKey,'calendar_reminder');
      if(cloudCalendar){
        const persisted=await cloudCalendar.saveSent(url,sub.roomKey,pushKeyId,Object.fromEntries(sub.sent));
        // A definite zero-row result means this scoped registration no
        // longer exists. On an ambiguous failure the already-delivered sent
        // marker stays in memory, avoiding immediate duplicate notifications.
        if(persisted!==true&&persisted!==false)throw Error('Notification delivery status unconfirmed');
        if(persisted===false&&calendarSubscriptions.get(url)===sub)calendarSubscriptions.delete(url);
      }
    }
  }).catch(()=>console.warn('Could not persist reminder delivery status.')).finally(()=>sub.pending.delete(eventKey));
}
function calendarFor(room,token){
  if(room.calendar?.status==='ok'&&room.agent&&Date.now()-room.calendar.at<180000)return room.calendar;
  return calendarCache.get(token)||(room.calendar&&['unsupported','disabled'].includes(room.calendar.status)?room.calendar:{type:'calendar',status:'offline',items:[]});
}

function getRoom(token) {
  let room = rooms.get(token);
  if (!room) {
    room = { pc: null, native: null, nativeState: null, nativePending: null, tabsPending: null, agent: null, agentYt: false, lastSite: 0, version: '', lastSeen: 0, lastAgent: 0, lastWake: 0, phones: new Set(), lastState: null, lastYtQueue: null };
    room.calendar=calendarCache.get(token);
    rooms.set(token, room);
  }
  return room;
}

// What phones are told about the PC. `wake` means: no tab is connected, but the extension's
// small helper is, so the phone may ask it to reopen YouTube Music.
const pcStatus = (room) => ({
  type: 'pc_status', online: !!room.pc, wake: !room.pc && !!room.agent, version: room.pc ? room.version || '' : '',
  // The helper in the extension can open or switch sites; yt says whether regular YouTube is switched on there.
  helper: !!room.agent, yt: !!room.agent && room.agentYt,
  // How long ago the YouTube Music tab was last connected (ms), or -1 if never since the relay started.
  // Sent as an age, not a timestamp, so phone and relay clocks never need to agree.
  ago: room.pc ? 0 : room.lastSeen ? Date.now() - room.lastSeen : -1,
  // Chrome's helper still connected means Chrome is running and only the tab is gone or asleep.
  why: room.pc ? '' : room.agent ? 'tab' : room.lastSeen || room.lastAgent ? 'chrome' : 'never',
});
const tellPhones = (room) => room.phones.forEach((p) => send(p, pcStatus(room)));

function cleanupRoom(token) {
  const room = rooms.get(token);
  if (room && !room.pc && !room.agent && !room.native && room.phones.size === 0) rooms.delete(token);
}

// Returns a normalised https URL, or '' if it is not a plain https URL.
// (Never truncates: a cut-off URL would be broken, so too-long ones are dropped.)
function safeHttps(u, max = 500) {
  if (typeof u !== 'string' || u.length > 2000) return '';
  try {
    const p = new URL(u);
    if (p.protocol !== 'https:') return '';
    return p.href.length <= max ? p.href : '';
  } catch {
    return '';
  }
}

// Validates and trims a list of tracks coming from the PC before it reaches a phone.
function cleanTracks(list, limit = 20) {
  const out = [];
  for (const r of list) {
    if (out.length >= limit) break;
    if (!r || typeof r !== 'object') continue;
    const kind = ['song', 'album', 'artist', 'playlist'].includes(r.kind) ? r.kind : 'song';
    const item = {
      kind,
      title: String(r.title || '').slice(0, 200),
      subtitle: String(r.subtitle || '').slice(0, 200),
      thumb: safeHttps(r.thumb),
    };
    if (kind === 'song') {
      if (!VIDEO_ID_RE.test(String(r.videoId))) continue;
      item.videoId = String(r.videoId);
    } else if (kind === 'artist') {
      if (!BROWSE_ID_RE.test(String(r.browseId))) continue;
      item.browseId = String(r.browseId);
    } else {
      if (!PLAYLIST_ID_RE.test(String(r.playlistId))) continue;
      item.playlistId = String(r.playlistId);
    }
    if (r.by) item.by = cleanName(r.by);
    if (r.auto) item.auto = true;
    if (r.explicit === true && kind === 'song') item.explicit = true;
    out.push(item);
  }
  return out;
}

function filePublicKey(value){
  if(typeof value!=='string'||value.length!==124||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  try{
    const bytes=Buffer.from(value,'base64');
    if(bytes.toString('base64')!==value)return false;
    const key=crypto.createPublicKey({key:bytes,format:'der',type:'spki'});
    return key.asymmetricKeyType==='ec'&&key.asymmetricKeyDetails.namedCurve==='prime256v1'&&key.export({format:'der',type:'spki'}).equals(bytes);
  }catch{return false;}
}
function send(ws, obj) {
  if(ws?.dev&&(deviceAccessPending.has(ws.dev.id)||devicePermissionUnconfirmed.has(ws.dev.id)))return false;
  if(ws?.dev&&databaseRouter?.uncertain()){
    ws.close(1013,'authorization unavailable');
    return false;
  }
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(obj));
      // The optional third argument is fixed by a verified owner route, not
      // by the client. Count only frames accepted by the outbound socket;
      // never claim they reached the phone or represent unique operations.
      if(arguments[2]!=null)try{nativeReceiptRuntime.returned(arguments[2],obj);}catch{}
      return true;
    } catch { /* socket is going away */ }
  }
}

const passwordVaultRouter=require('./password-vault-router').createPasswordVaultRouter(send);
// Actual wake-owner socket admission boundary. No live independent issuance
// floor/target-pin adapter is qualified yet; the route is intentionally
// constructed without an issuer, even if a runtime key happens to exist.
const wakeOwnerRouter=require('./relay-wake-issuer').createWakeOwnerRouter(send);


// Receipts are ephemeral, scoped to the exact tab and originating phone.
const remoteReceipts=new Map();
function remoteProbe(room,phone,request,kind,out){
  const pc=room.pc,type=kind==='diagnostic'?'connection_check':'command_receipt';
  const reply=data=>send(phone,{type,request,...data});
  if(pc?.readyState!==1)return reply(kind==='diagnostic'?{tab:'offline'}:{status:'not_sent'});
  if(remoteReceipts.size>=256)return reply(kind==='diagnostic'?{tab:'unknown'}:{status:'not_sent'});
  const id=crypto.randomBytes(16).toString('hex');
  const finish=data=>{const p=remoteReceipts.get(id);if(!p)return;remoteReceipts.delete(id);clearTimeout(p.timer);reply(data);};
  const timer=setTimeout(()=>finish(kind==='diagnostic'?{tab:'unknown'}:{status:'unknown'}),5000);timer.unref();
  remoteReceipts.set(id,{pc,room,kind,finish,timer});
  if(!send(pc,kind==='diagnostic'?{type:'connection_probe',id}:{...out,receipt:id}))finish(kind==='diagnostic'?{tab:'offline'}:{status:'not_sent'});
}
function plain(res, code, text, extra) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, ...extra });
  res.end(text);
}

// Coarse in-process evidence for the scheduler. No IP, path parameters,
// headers, room identifiers, storage, or database inspection. At most one
// fixed diagnostic per 10 minutes regardless of public request volume.
let lastLivenessLog=0;
function handleHttp(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });

  const pathname = String(req.url || '/').split('?')[0];
  if(pathname==='/downloads/basic-extension.zip'){res.writeHead(200,{...SECURITY_HEADERS,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="YTM-Remote-Basic.zip"','Cache-Control':'no-cache','Content-Length':BASIC_ZIP.length});return res.end(req.method==='HEAD'?undefined:BASIC_ZIP);}
  if (pathname === '/livez') {
    const now=Date.now();
    if(req.method==='GET'&&(lastLivenessLog===0||now-lastLivenessLog>=600000||now<lastLivenessLog)){
      lastLivenessLog=now;
      console.log('Relay liveness request served; no database operation');
    }
    return plain(res,200,'ok',{'Cache-Control':'no-store'});
  }
  if (pathname === '/relay-status.json') {
    res.writeHead(200,{...SECURITY_HEADERS,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    return res.end(req.method==='HEAD'?undefined:JSON.stringify(relayAvailability()));
  }
  if (pathname === '/healthz') {
    const info=relayAvailability();
    return info.state==='ready'?plain(res,200,'ok',{'Cache-Control':'no-store'}):plain(res,503,info.state,{'Cache-Control':'no-store','Retry-After':String(info.retryAfterSeconds)});
  }
  if(pathname==='/release-notes.json'){res.writeHead(200,{...SECURITY_HEADERS,'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(req.method==='HEAD'?undefined:JSON.stringify({companion:RELEASE_NOTES.companion,extension:RELEASE_NOTES.extension,phone:{version:APP_VERSION,...RELEASE_NOTES.phone}}));}
  if(pathname==='/app-version.json'){res.writeHead(200,{...SECURITY_HEADERS,'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(req.method==='HEAD'?undefined:JSON.stringify(APP_RELEASE));}
  if (pathname === '/ota/manifest.json') return serveOtaManifest(req, res);

  let urlPath;
  try { urlPath = decodeURIComponent(pathname); } catch { return plain(res, 400, 'Bad request'); }
  if (urlPath.includes('\0')) return plain(res, 400, 'Bad request');
  if (urlPath === '/') urlPath = '/index.html';

  const filePath = path.resolve(PUBLIC_DIR, '.' + urlPath);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) return plain(res, 403, 'Forbidden');

  fs.readFile(filePath, (err, data) => {
    if (err) return plain(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ...SECURITY_HEADERS,
      ...(filePath.startsWith(OTA_DIR + path.sep) ? OTA_CORS : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : urlPath==='/index.html'?PHONE_SHELL.replace('__YTM_APP_VERSION__',APP_VERSION):data);
  });
}

const relayWorkDrain=createRelayWorkDrain();
// Independently authorized, short-lived, default-off read-only operator
// diagnostics. No normal owner auth/route changes and no lazy DB startup.
const tursoOperatorMetadata=require('./cloud-turso-operator-metadata-v6');
const tursoMetadataBridge=tursoOperatorMetadata.createTursoOperatorMetadataBridge({
  canOperate:()=>databaseReady===true&&databaseRouter?.uncertain()===false
});
const server = http.createServer((req, res) => {
  try {
    const countHttpTraffic=()=>relayTraffic.http(req.url);
    if(req.url===tursoOperatorMetadata.operatorMetadataPathV6){
      if(!tursoMetadataBridge.enabled||isBlocked(clientIp(req)))
        return plain(res,404,'Not found',{'Cache-Control':'no-store','Connection':'close'});
      void tursoOperatorMetadata.serveOperatorMetadataV6(req,res,tursoMetadataBridge,SECURITY_HEADERS,task=>{
        countHttpTraffic();
        return relayWorkDrain.track('dataHttp',task);
      });return;
    }
    countHttpTraffic();
    const dataRoute=classifyRelayDataRequest(req);
    if((!databaseReady||databaseRouter?.uncertain())&&dataRoute){
      // Shape is not authorization; it only requests lazy database startup.
      if(mayRequestRelayDataStartup(dataRoute,req)&&calendarSecure()&&!isBlocked(clientIp(req)))requestInitialization();
      return plain(res,503,'Temporarily unavailable',{'Cache-Control':'no-store','Retry-After':'30'});
    }
    if(dataRoute){
      void relayWorkDrain.track('dataHttp',()=>dispatchRelayDataRequest({route:dataRoute,req,res,services:{aiShares,companionBackup},
        calendarSecure,notFound:r=>plain(r,404,'Not found')}));return;
    }
    handleHttp(req, res);
  } catch {
    try { plain(res, 500, 'Server error'); } catch { /* already sent */ }
  }
});

function relayIdleSnapshot(room){
  const phones=[...room.phones].filter(c=>c.joined&&c.readyState===1);
  return {observedAt:Date.now(),quietWindowMs:relayScheduler.quietHeartbeatMs(),
    phones:phones.length,suppressed:phones.filter(c=>c.quietHeartbeat?.()===true).length,
    desktopConnected:!!(room.pc||room.agent||room.native||room.nativePending),
    desktopStandbyEnabled:false};
}
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MSG_BYTES });

function rejectUpgrade(socket, code, text) {
  try { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* ignore */ }
  socket.destroy();
}

server.on('upgrade', (req, socket, head) => {
  relayTraffic.upgrade();
  socket.on('error', () => {});
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return rejectUpgrade(socket, 400, 'Bad Request'); }
  if (url.pathname !== '/ws') return rejectUpgrade(socket, 404, 'Not Found');

  const token = url.searchParams.get('token') || '';
  const role = url.searchParams.get('role');
  const pair = String(url.searchParams.get('pair') || '').toUpperCase();
  const devKey = url.searchParams.get('device') || '';
  if (role === 'phone' && (pair || devKey) && !token) {
    // A new phone joining with a short code, or a paired phone using its device key.
    if (isBlocked(clientIp(req))) {ops.emit(null,'blocked_request');return rejectUpgrade(socket, 429, 'Too Many Requests');}
    if (!(pair ? /^[A-Z2-9]{8}$/.test(pair) : /^[0-9a-f]{16}\.[A-Za-z0-9_-]{20,64}$/.test(devKey))) return rejectUpgrade(socket, 400, 'Bad Request');
    requestInitialization();
    if(!databaseReady||databaseRouter?.uncertain())return rejectUpgrade(socket,503,'Service Unavailable');
    if (wss.clients.size >= MAX_CLIENTS) return rejectUpgrade(socket, 503, 'Service Unavailable');
    return wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, { token: '', role, pair, devKey, ip: clientIp(req), device: deviceLabel(String(req.headers['user-agent'] || '')) });
    });
  }
  if (token.length < MIN_TOKEN_LEN || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token) ||
      (role !== 'pc' && role !== 'phone' && role !== 'agent' && role !== 'native')) {
    if (LOG_COMMANDS) console.log(`${new Date().toISOString()} [rejected] bad connection request from ${clientIp(req)} (${deviceLabel(String(req.headers['user-agent'] || ''))})`);
    return rejectUpgrade(socket, 400, 'Bad Request');
  }
  if (role === 'native' && !calendarSecure()) return rejectUpgrade(socket, 403, 'Forbidden');
  if (isBlocked(clientIp(req))) {
    ops.emit(null,'blocked_request');    if (LOG_COMMANDS) console.log(`${new Date().toISOString()} [blocked] ${clientIp(req)} is blocked for too many wrong codes`);
    return rejectUpgrade(socket, 429, 'Too Many Requests');
  }
  requestInitialization();
  if(!databaseReady||databaseRouter?.uncertain()){
    const coldFailure=!databaseReady&&(databaseRouter?.status()?.failure||legacyCatalog?.status()?.failure);
    const direct=(!url.searchParams.has('device')&&!url.searchParams.has('pair')&&url.searchParams.getAll('token').length===1&&
      url.searchParams.getAll('role').length===1&&[...url.searchParams.keys()].every(k=>['role','token','recovery'].includes(k))&&
      (role==='pc'?!url.searchParams.has('recovery'):url.searchParams.getAll('recovery').length===1&&url.searchParams.get('recovery')==='1'));
    const ip=clientIp(req);
    if(coldFailure&&direct&&wss.clients.size<MAX_CLIENTS&&degradedPlayback.canAccept(token,role,ip)){
      return wss.handleUpgrade(req,socket,head,ws=>degradedPlayback.attach(ws,{token,role,ip}));
    }
    return rejectUpgrade(socket,503,'Service Unavailable');
  }
  if (wss.clients.size >= MAX_CLIENTS) return rejectUpgrade(socket, 503, 'Service Unavailable');

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, {
      token, role, ip: clientIp(req), device: deviceLabel(String(req.headers['user-agent'] || '')),
    });
  });
});

wss.on('connection', relayWorkDrain.wrap('connection',async (ws, info) => {
  let { token } = info;
  const { role, ip, device } = info;
  ws.on('error', () => {});
  if(databaseRouter?.uncertain())return ws.close(1013,'authorization unavailable');
  if (info.pair) {
    // Claim a pairing code: hand out a device key, then close. The phone reconnects with the key.
    const entry = pairCodes.get(info.pair);
    if (!entry || entry.exp < Date.now()) {
      const f = noteBadCode(ip);ops.emit(null,'pair_failed');
      console.log(`${new Date().toISOString()} [pairing] wrong or expired code from ${device}, ${ip}  (${f.n} of ${MAX_BAD_CODES}${f.until ? ', now blocked for 15 minutes' : ''})`);
      return ws.close(4006, 'bad pair code');
    }
    pairCodes.delete(info.pair);
    if (deviceList(entry.token).length+(pendingPairs.get(entry.token)||0) >= MAX_DEVICES_PER_ROOM) return ws.close(4007, 'too many paired phones');
    const id = crypto.randomBytes(8).toString('hex');
    if(devices.has(id))return ws.close(1013,'pairing unavailable');
    const secret = crypto.randomBytes(24).toString('base64url');
    const record={id,name:'',hash:sha(secret),token:entry.token,created:Date.now(),lastSeen:Date.now(),paused:false,calendar:false,profile:'full'};
    if(cloudDevices){
      pendingPairs.set(entry.token,(pendingPairs.get(entry.token)||0)+1);
      try{if(await cloudDevices.insert(record)!==true)return ws.close(1013,'registration unconfirmed');}catch{console.warn('Paired phone registration unconfirmed.');return ws.close(1013,'registration unconfirmed');}
      finally{const n=(pendingPairs.get(entry.token)||1)-1;if(n)pendingPairs.set(entry.token,n);else pendingPairs.delete(entry.token);}
    }
    // The code is one-use; never issue a key or replay a registration after
    // an uncertain write, changed authority, or a disconnected claimant.
    if(ws.readyState!==1||databaseRouter?.uncertain()||devices.has(id))return ws.close(1013,'registration unconfirmed');
    devices.set(id,record);saveDevices();activity.record(entry.token,record,'paired');ops.emit(entry.token,'paired');
    log(roomId(entry.token), `phone paired with a code: ${device}, ${ip}`);
    send(ws, { type: 'paired', device: `${id}.${secret}` });
    const r = rooms.get(entry.token);
    if (r) r.phones.forEach((p) => { if (!p.dev) send(p, { type: 'devices', list: deviceList(entry.token) }); });
    return setTimeout(() => ws.close(1000, 'paired'), 200);
  }
  let viaDevice = null;
  let renameBaseName=null,renameGenerationReady=false,nativeRenameNegotiated=false;
  if (info.devKey) {
    viaDevice = deviceFromKey(info.devKey);
    if (!viaDevice) { const f = noteBadCode(ip);ops.emit(null,'device_key_failed'); log('------', `unknown or removed device key from ${device}, ${ip}  (${f.n} of ${MAX_BAD_CODES})`); return ws.close(4005, 'removed'); }
    if(deviceAccessPending.has(viaDevice.id))return ws.close(1013,'authorization unavailable');
    const quarantineMark=devicePermissionUnconfirmed.get(viaDevice.id);
    if(databaseRouter||quarantineMark){
      try{
        const current=await cloudDevices.lookup(viaDevice.id);
        if(ws.readyState!==1)return;
        if(deviceAccessPending.has(viaDevice.id)||devicePermissionUnconfirmed.get(viaDevice.id)!==quarantineMark)return ws.close(1013,'authorization unavailable');
        if(!current||current.id!==viaDevice.id||current.hash!==viaDevice.hash||current.token!==viaDevice.token)return ws.close(4005,'removed');
        if(quarantineMark&&!refreshQuarantinedDevice(viaDevice,current,quarantineMark))return ws.close(1013,'authorization unavailable');
        const result=pairedPermissionState(viaDevice,current,d=>devices.get(d.id)===d&&!devicePermissionUnconfirmed.has(d.id),profileOf);
        if(result==='removed')return ws.close(4005,'removed');
        if(result==='changed')return ws.close(1013,'permissions changed');
        // Exact already authenticated native device row supplies the
        // name-only predecessor; no additional connect-time query.
        if(current.created===viaDevice.created&&Number.isSafeInteger(current.created)){renameGenerationReady=true;renameBaseName=current.name??'';nativeRenameNegotiated=Object.hasOwn(current,'nativeNameReceiptProtocol');}
      }catch{return ws.close(1013,'authorization unavailable');}
    }
    if(viaDevice.paused===true){log(roomId(viaDevice.token),'paused paired device attempted to reconnect');pauseSocket(ws);return;}
    token = viaDevice.token;
    viaDevice.lastSeen = Date.now();
    ws.dev = viaDevice;
  }
  const rid = roomId(token);
  let name = '';
  let who = `${device}, ${ip}`;
  const setName = (n) => { name = cleanName(n); who = name ? `${name} (${device}, ${ip})` : `${device}, ${ip}`; ws.who = who; };
  // Without an error listener, a bad frame or an oversized message would crash the whole server.
  ws.on('error', () => {});

  if (role === 'phone') {
    const existing = rooms.get(token);
    if (existing && existing.phones.size >= MAX_PHONES_PER_ROOM) { log(rid, `phone refused (too many phones): ${who}`); return ws.close(4001, 'too many phones'); }
  }

  const room = getRoom(token);
  ws.isAlive = true;
  ws.on('ping',()=>relayTraffic.frame(role,ws.joined===true&&!ws.pauseNotified&&(!viaDevice||deviceActive(viaDevice)),'ping'));
  ws.on('pong', () => { relayTraffic.frame(role,ws.joined===true&&!ws.pauseNotified&&(!viaDevice||deviceActive(viaDevice)),'pong');ws.isAlive = true;if(ws.joined&&!ws.pauseNotified&&(!viaDevice||deviceActive(viaDevice)))relayScheduler.activity();if(ws.joined&&ws.pingAt&&role!=='native'){ops.sample(token,role==='agent'?'helper':role,Date.now()-ws.pingAt);ws.pingAt=0;} });

  let windowStart = Date.now();
  let count = 0;
  const overLimit = (limit) => {
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    return ++count > limit;
  };

  let authed = false;
  let lastDiag=0,lastActivityRead=0,lastSystemRead=0,lastOpsRead=0;
  const actionLogged=new Map();
  let lastPhoneLayout=0,lastNativeLayout=0,preparedNativeLayout=false,phoneLayoutBusy=false,lastListeningRequest=0,listeningBusy=false,guestAuthInFlight=false;
  const calendarOwner = () => role === 'phone' && !viaDevice && calendarSecure();
  const calendarReader = () => role === 'phone' && mayReadCalendar(viaDevice);
  let authTimer = null;
  let nonce = '';
  const join = () => {
    if(databaseRouter?.uncertain())return ws.close(1013,'authorization unavailable');
    authed = true;
    clearTimeout(authTimer);
    ws.joined = true;relayScheduler.activity();
    if (role === 'native') {
      if (room.native && room.native !== ws) { ws.close(4000, 'native already connected'); return; }
      room.native = ws; room.nativeState = null; room.nativePending = null;
      log(rid, 'Windows companion connected');
    } else if (role === 'agent') {
      if (room.agent && room.agent !== ws) { const sp=room.settingsPending;room.settingsPending=null;if(sp){clearTimeout(sp.timer);send(sp.caller,{type:'extension_settings',request:sp.request,error:'Chrome helper reconnected.'});}const p=room.tabsPending;room.tabsPending=null;if(p){clearTimeout(p.timer);send(p.phone,{type:'chrome_tabs',request:p.request,error:'Chrome helper reconnected.'});}room.agent.close(4000, 'replaced'); }
      room.agent = ws; room.browserUpdate=null;room.browserUpdateObservedAt=null;
      system.transition(token,'helper',true);ops.conn(token,'helper',true);
      ws.who = who;
      log(rid, `PC helper connected: ${who}`);
      tellPhones(room);
    } else if (role === 'pc') {
      if (room.pc && room.pc !== ws) { log(rid, `PC replaced: ${room.pc.who} is out, ${who} is in`); room.pc.close(4000, 'replaced'); }
      listening.suspend(roomKey(token));
      room.pc = ws;
      room.lastStateObservedAt = null; // a previous peer's state is not fresh evidence
      system.transition(token,'pc',true);ops.conn(token,'pc',true);
      ws.who = who;
      log(rid, `PC connected: ${who}`);
      if (room.boost != null) send(ws, { type: 'cmd', cmd: 'boost', value: room.boost });
      tellPhones(room);
    } else {
      room.phones.add(ws);
      if(viaDevice){activity.record(token,viaDevice,'connected');notifyDeviceOwners(room,token);}
      ws.who = who;
      log(rid, `phone connected: ${who}  (${room.phones.size} phone${room.phones.size === 1 ? '' : 's'})`);
      send(ws, pcStatus(room));
      if (room.lastState) send(ws, { type: 'state', state: room.lastState });
      if (room.lastYtQueue) send(ws, room.lastYtQueue);
      if (room.pc) send(room.pc, { type: 'cmd', cmd: 'get_state' });
    }
    let nativeDeviceRename;
    if(viaDevice&&nativeDeviceRenameEnabled){
      nativeDeviceRename={version:1,mode:'unavailable'};
      try{if(renameGenerationReady&&deviceActive(viaDevice)&&nativeDeviceRenameReceipts?.available())nativeDeviceRename=nativeDeviceRenameReceipts.base(viaDevice,token,renameBaseName);}
      catch{/* Unavailable is not a legacy fallback capability. */}
    }
    send(ws, { type: 'authed', serverTime:Date.now(), guarded: !!codeFor(role), calendar: calendarReader(), ...(viaDevice?{profile:profileOf(viaDevice)}:{}), ...(nativeDeviceRename?{nativeDeviceRename}:{}), ...(calendarOwner() ? { pushKey: push.publicKey } : {}) });
    if(calendarReader())send(ws,calendarFor(room,token));
  };

  const code = viaDevice ? '' : codeFor(role);
  if (!code) {
    join();
  } else {
    nonce = crypto.randomBytes(16).toString('hex');
    send(ws, { type: 'challenge', nonce });
    authTimer = setTimeout(() => { log(rid, `${role} did not answer the code challenge: ${who}`); ws.close(4003, 'code required'); }, AUTH_TIMEOUT_MS);
  }

  ws.on('message', relayWorkDrain.wrap('socketMessage',async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { relayTraffic.frame(role,ws.joined===true&&!ws.pauseNotified&&(!viaDevice||deviceActive(viaDevice)),null);return; }
    relayTraffic.frame(role,ws.joined===true&&!ws.pauseNotified&&(!viaDevice||deviceActive(viaDevice)),msg?.type);
    if (!msg || typeof msg !== 'object') return;

    // Never park a PC, Companion, helper or protected playback connection.
    // Any new application frame cancels this socket's voluntary quiet period.
    ws.quietHeartbeat=null;ws.backgroundConsent=null;
    if (msg.type === 'ping') {
      const idlePhone=()=>role==='phone'&&authed&&ws.joined&&!ws.pauseNotified&&
        databaseReady&&!databaseRouter?.uncertain()&&relayScheduler.continueQuietHeartbeat?.()===true&&
        (!viaDevice||deviceActive(viaDevice))&&room.phones.has(ws)&&
        !room.pc&&!room.agent&&!room.native&&!room.nativePending&&!room.tabsPending&&
        !room.settingsPending&&!room.filesPending&&!room.aiSyncPending&&!room.passwordVaultPending?.size&&
        !remoteReceipts.size&&!phoneLayoutBusy&&!listeningBusy&&!guestAuthInFlight;
      // A room can go quiet only when each authenticated phone has
      // independently opted in. A new peer or any foreground frame
      // invalidates the group on the next server heartbeat.
      const allIdle=()=>Array.from(room.phones).every(phone=>phone.backgroundConsent?.()===true);
      if(msg.background===true&&idlePhone()){
        const quietMs=relayScheduler.quietHeartbeatMs();
        if(quietMs>0){
          const until=performance.now()+quietMs;
          ws.backgroundConsent=()=>performance.now()<until&&idlePhone();
          if(!allIdle())return send(ws,{type:'pong'});
          ws.quietHeartbeat=()=>performance.now()<until&&allIdle();
          ws.isAlive=true;
          return send(ws,{type:'pong',quietMs});
        }
      }
      return send(ws,{type:'pong'});
    }

    if (!authed) {
      // The only thing an unverified connection may do is answer the code challenge.
      if (msg.type !== 'auth') return;
      if (proofOk(codeFor(role), token, role, nonce, msg.proof)) {
        setName(msg.name);
        join();
      } else {
        const f = noteBadCode(ip);ops.emit(null,'auth_failed');
        log(rid, `${role} gave a WRONG code: ${who}  (${f.n} of ${MAX_BAD_CODES}${f.until ? ', now blocked for 15 minutes' : ''})`);
        ws.close(4003, 'wrong code');
      }
      return;
    }

    if(viaDevice&&(deviceAccessPending.has(viaDevice.id)||devicePermissionUnconfirmed.has(viaDevice.id))){room.phones.delete(ws);return ws.close(1013,'authorization unavailable');}
    if(viaDevice&&!deviceActive(viaDevice)){if(devices.has(viaDevice.id))return pauseSocket(ws,room);return ws.close(4005,'removed');}
    if(ws.pauseNotified)return;
    relayScheduler.activity();
    if(databaseRouter?.uncertain()&&!require('./cloud-resilience').emergencyAllowed(role,msg,{
      joined:ws.joined,paired:!!viaDevice,secure:calendarSecure(),pcOnline:room.pc?.readyState===1
    })){
      if(viaDevice)return ws.close(1013,'authorization unavailable');
      if(role==='phone'&&msg.type==='cmd'&&!overLimit(MAX_CMDS_PER_SEC)){
        if(typeof msg.receipt==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(msg.receipt))
          send(ws,{type:'command_receipt',request:msg.receipt,status:'not_sent'});
        send(ws,{type:'status',message:'Cloud authorization unavailable. Live playback and connection status only.'});
      }
      return;
    }
    if(msg.type==='password_vault_request'||msg.type==='password_vault_result'){
      if(calendarSecure())passwordVaultRouter.handle(room,ws,role,calendarOwner(),msg,raw.length,overLimit(8));
      return;
    }
    if(msg.type==='wake_target_proof_result'){
      // A fixed third-purpose response is accepted only on the exact
      // already authenticated current target. Production has no qualified
      // target proof router, independent nonce floor or enabled challenge.
      if(databaseReady&&databaseRouter?.uncertain()===false)
        wakeOwnerRouter.handleTarget({room,ws,roleName:role,msg,rawLength:raw.length,limited:overLimit(8),roomScope:roomKey(token)});
      return;
    }
    if(msg.type==='wake_owner_request'){
      // No protected-mode/guest expansion. Exact current owner authorization
      // and normal authenticated target presence must be rechecked across
      // every future issuer/floor operation, not inferred from the message.
      try{await wakeOwnerRouter.handle(room,ws,role,calendarOwner(),msg,raw.length,overLimit(8),{
        roomScope:roomKey(token),verifyOwner:()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&
          databaseReady&&databaseRouter?.uncertain()===false
      });}catch{/* Fail closed; no legacy wake approval or generic signing. */}
      return;
    }
    if((msg.type==='cmd'&&msg.cmd==='ai_share')||msg.type==='ai_share'){
      const v=msg.type==='cmd'?msg.value:msg, request=v?.request;
      if(role!=='phone'||!room.phones.has(ws)||typeof request!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(request))return;
      const failShare=error=>send(ws,{type:'ai_share',request,error});
      if(!calendarOwner())return failShare('Document sharing requires the owner connection.');
      if(raw.length>4096)return failShare('Invalid document sharing scope.');
      if(overLimit(8))return failShare('Too many document sharing requests. Try again shortly.');
      const verifyShareOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
      const nativeRevokeActions=['revoke_native','revoke_ordinary_after_capacity','revoke_ordinary_unavailable','verify_ordinary_revocation'];
      if(databaseRouter?.independentCold&&nativeRevokeActions.includes(v.action)){
        // The legacy receipt/ordinary fallback family is forbidden after
        // independent cutover, including failed or unconfirmed native writes.
        const intent=v.nativeReceiptIntent;
        if(v.action==='revoke_native'&&Object.keys(v).length===5&&v.consent===true&&v.id===intent?.shareId&&
          require('./cloud-native-share-revoke-receipt').validIntent(intent)&&verifyShareOwner()){
          // This private boundary remains closed until hosted qualification.
          // The current phone validates only legacy receipts: do not invent
          // a matching legacy ACK, even if future execution is verified.
          try{await databaseRouter.independentCold.revokeOwnerShare?.({ws,roomScope:roomKey(token),request,intent,stillOwner:verifyShareOwner});}
          catch{/* No retry, ACK, companion action or legacy fallback. */}
        }
        if(!verifyShareOwner())return;
        return send(ws,{type:'ai_share',request,outcome:'pending_confirmation',error:'Independent revocation receipt is unavailable or unconfirmed. Verify the same request.'});
      }
      try{
        // Do not let a frame that carries a native intent enter any
        // ordinary create, sync, rotate or revoke branch.
        if(!nativeRevokeActions.includes(v.action)&&Object.hasOwn(v,'nativeReceiptIntent'))return failShare('Invalid native revocation command.');
        if(v.action==='sync_now'){
          const native=room.native;
          if(native?.readyState!==1)return failShare('Windows companion is offline.');
          if(room.nativeState?.filesEnabled===false)return failShare('File access is disabled on Windows.');
          if(room.nativeState?.aiSyncNow!==true)return failShare('Update the Windows companion to use Sync now.');
          if(room.aiSyncPending||Date.now()-(room.lastAiSync||0)<5000)return failShare('A document sync was just requested. Try again shortly.');
          const dispatch=crypto.randomBytes(16).toString('hex');
          const pending={native,phone:ws,request,dispatch,id:v.id,timer:null};
          room.aiSyncPending=pending;
          room.lastAiSync=Date.now();
          const finish=error=>{
            if(room.aiSyncPending!==pending)return;
            clearTimeout(pending.timer);room.aiSyncPending=null;failShare(error);
          };
          pending.timer=setTimeout(()=>finish('Windows did not finish synchronization in time. Try again.'),30000);
          try{
            const {shares}=await aiShares.sync(roomKey(token),{action:'select',id:v.id});
            if(room.aiSyncPending===pending&&!send(native,{type:'ai_share_sync',manualRequest:dispatch,shares}))
              finish('Windows companion disconnected.');
          }catch(e){finish(e.status?e.message:'AI document storage is unavailable. Try again shortly.');}
          return;
        }
        const result=await aiShares.manage(roomKey(token),v,{verifyOwner:verifyShareOwner});
        if(nativeRevokeActions.includes(v.action)&&!verifyShareOwner())return;
        if(v.action==='list'&&process.env.YTMR_NATIVE_SHARE_REVOKE_RECEIPTS==='1'&&verifyShareOwner())
          result.nativeShareRevokeReceipt={version:1,mode:nativeShareRevokeReceipts?.available()?'native_only':nativeShareRevokeReceipts?.ordinaryUnavailableAvailable?.()?'ordinary_only':'unavailable',scope:roomKey(token)};
        send(ws,{type:'ai_share',request,...result},verifyShareOwner()?
          v.action==='revoke_native'?'ai_share_revoke':v.action==='list'&&result.nativeShareRevokeReceipt?'ai_share_revoke_capability':null:null);
        if(result.revoked&&room.native?.readyState===1)send(room.native,{type:'ai_share_sync',revoked:result.revoked});
      }
      catch(e){
        if(nativeRevokeActions.includes(v.action)){
          const intent=v.nativeReceiptIntent;
          if(v.action==='revoke_native'&&e?.code==='NATIVE_SHARE_REVOKE_RECEIPT_CAPACITY'&&!isUnconfirmedMutation(e)&&verifyShareOwner()&&require('./cloud-native-share-revoke-receipt').validIntent(intent))
            return send(ws,{type:'ai_share',request,outcome:'not_admitted_capacity',nativeReceiptFull:{version:1,scope:roomKey(token),
              operationId:intent.operationId,shareId:intent.shareId,configVersion:intent.configVersion,linkVersion:intent.linkVersion,
              limit:require('./cloud-native-share-revoke-receipt').LIMIT,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false},
              error:'Native receipt journal is full. No change was made.'},'ai_share_revoke');
          return send(ws,{type:'ai_share',request,outcome:'pending_confirmation',error:'Native revocation receipt is unavailable or unconfirmed. Verify the same request.'},v.action==='revoke_native'&&verifyShareOwner()?'ai_share_revoke':null);
        }
        failShare(e.status?e.message:'AI document storage is unavailable. Try again shortly.');
      }
      return;
    }
    if(msg.type==='ai_share_sync'){
      if(role!=='native'||room.native!==ws||!calendarSecure()||room.nativeState?.filesEnabled!==true||overLimit(12))return;
      const request=typeof msg.request==='string'&&/^[A-Za-z0-9_-]{1,32}$/.test(msg.request)?msg.request:undefined;
      if(msg.action==='select')return;
      const pending=room.aiSyncPending;
      const manual=!!request&&pending?.dispatch===request&&pending.native===ws&&pending.id===msg.id;
      const finishManual=(reply)=>{
        if(!manual||room.aiSyncPending!==pending)return;
        clearTimeout(pending.timer);room.aiSyncPending=null;
        send(pending.phone,{type:'ai_share',request:pending.request,...reply});
      };
      if(msg.action==='unavailable'){
        finishManual({error:'Windows no longer authorizes this document for sharing.'});return;
      }
      try{
        const result=await aiShares.sync(roomKey(token),msg);
        if(manual)finishManual(result.failed
          ?{error:Array.isArray(msg.warnings)&&msg.warnings.some(w=>w==='ambiguous_shift'||w==='no_tables')
            ?'No unambiguous shifts could be read from the selected document.'
            :'Windows could not read the selected document. Check that it is available and try again.'}
          :{synced:true,changed:result.changed});
        send(ws,{type:'ai_share_sync',request,...result});
        if(result.changed||result.alert)for(const phone of room.phones)if(phone.joined&&!phone.dev)send(phone,{type:'ai_share_changed',id:result.id,revision:result.revision});
        if(result.alert&&Date.now()-(room.lastDocumentPush||0)>=60000){
          room.lastDocumentPush=Date.now();
          ops.emit(token,result.failed?'ai_document_sync_failed':'ai_schedule_changed');
          for(const [url,sub] of subscriptionsFor(token))if(ops.categoryEnabled(sub.roomKey,'documents'))
            push.sendPush(url,sub.keys,'documents').catch(()=>{});
        }
      }catch(e){finishManual({error:e.status?e.message:'Document synchronization failed.'});send(ws,{type:'ai_share_sync',request,id:typeof msg.id==='string'&&/^[a-f0-9]{32}$/.test(msg.id)?msg.id:undefined,error:e.status?e.message:'Document synchronization failed.'});}
      return;
    }
    if(['direct_offer','direct_answer','direct_close'].includes(msg.type)){
      const id=msg.id,peer=room.directPeer;
      if(!calendarSecure()||typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||raw.length>12000||overLimit(8))return;
      const owner=calendarOwner()&&room.phones.has(ws),currentPC=role==='pc'&&room.pc===ws;
      if(!owner&&!currentPC)return;
      if(msg.type==='direct_close'){
        if(peer?.id===id&&(peer.phone===ws||peer.pc===ws)){room.directPeer=null;send(peer.phone===ws?peer.pc:peer.phone,{type:'direct_close',id});}return;
      }
      const sdp=msg.sdp;
      if(typeof sdp!=='string'||sdp.length>10000||!sdp.startsWith('v=0')||!/^m=application .+webrtc-datachannel\r?$/m.test(sdp)||/^m=(?!application )/m.test(sdp)||sdp.split(/\r?\n/).filter(x=>x.startsWith('a=candidate:')).some(x=>!/ typ host(?: |$)/.test(x)))return;
      if(msg.type==='direct_offer'&&owner&&room.pc?.readyState===1){
        if(peer&&peer.phone!==ws&&peer.phone.readyState===1)return;
        if(Date.now()-(room.lastDirectOffer||0)<5000)return;room.lastDirectOffer=Date.now();
        if(peer)send(peer.pc,{type:'direct_close',id:peer.id});
        room.directPeer={id,phone:ws,pc:room.pc,answered:false};send(room.pc,{type:'direct_offer',id,sdp});return;
      }
      if(msg.type==='direct_answer'&&currentPC&&peer?.pc===ws&&peer.id===id&&!peer.answered&&peer.phone.readyState===1){peer.answered=true;send(peer.phone,{type:'direct_answer',id,sdp});}
      return;
    }
    if(role==='phone'&&msg.type==='name_native'){
      // This is authenticated *self* pairing only, never an owner-selected
      // device or a profile/permission/revocation change.
      const native=require('./cloud-native-device-rename-receipt'),intent=msg.intent,d=viaDevice;
      if(!authed||!d||!renameGenerationReady||!deviceActive(d)||!databaseReady||!ws.joined||!room.phones.has(ws)||ws.readyState!==1||
         Object.keys(msg).length!==2||!native.validIntent(intent))return;
      nativeRenameNegotiated=true;
      const reply=value=>{if(ws.joined&&ws.readyState===1&&room.phones.has(ws)&&deviceActive(d))send(ws,{type:'name_native',...value});};
      if(!nativeDeviceRenameReceipts||deviceNamePending.has(d.id))return reply({outcome:'pending_confirmation'});
      deviceNamePending.add(d.id);const expectedHash=d.hash,expectedCreated=d.created;
      const verifyOwner=()=>authed&&role==='phone'&&viaDevice===d&&devices.get(d.id)===d&&deviceActive(d)&&d.hash===expectedHash&&
        d.created===expectedCreated&&d.token===token&&deviceNamePending.has(d.id)&&ws.joined&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
      try{
        const result=await nativeDeviceRenameReceipts.apply(token,d,intent,{verifyOwner});
        if(!verifyOwner()||result?.status!=='confirmed_receipt'||result.nativeReceipt?.verified!==true||result.nativeReceipt.operationId!==intent.operationId||
           result.nativeReceipt.generationDigest!==intent.generationDigest||result.nativeReceipt.expectedNameDigest!==intent.expectedNameDigest||
           result.nativeReceipt.independentAcceptance!==false||result.nativeReceipt.durableJournalAck!==false||result.requestedName!==intent.name)throw Error('Native name unconfirmed');
        const previous=d.name;d.name=result.currentName;d.nativeNameReceiptProtocol=1;setName(result.currentName);
        if(Number.isSafeInteger(Number(result.currentObserved)))d.lastSeen=Math.max(d.lastSeen,Number(result.currentObserved));
        renameBaseName=result.currentName;saveDevices();
        if(result.committedNow&&previous!==result.currentName)activity.record(token,d,'renamed');
        notifyDeviceOwners(room,token);return reply(result);
      }catch(e){
        if(verifyOwner()&&!isUnconfirmedMutation(e)&&['NATIVE_DEVICE_RENAME_CAPACITY','NATIVE_DEVICE_RENAME_STALE'].includes(e?.code))
          return reply({outcome:e.code==='NATIVE_DEVICE_RENAME_CAPACITY'?'not_admitted_capacity':'not_admitted_stale',nativeNotAdmitted:{version:1,
            operationId:intent.operationId,generationDigest:intent.generationDigest,expectedNameDigest:intent.expectedNameDigest,requestedName:intent.name,
            mutationDispatched:false,independentAcceptance:false,durableJournalAck:false}});
        return reply({outcome:'pending_confirmation'});
      }finally{deviceNamePending.delete(d.id);}
    }
    if (role === 'phone' && msg.type === 'name') {
      if(Object.hasOwn(msg,'intent')||Object.hasOwn(msg,'nativeReceiptIntent'))return;
      const before = who;
      setName(msg.name);
      if (viaDevice && name && viaDevice.name !== name && !nativeRenameNegotiated && !deviceNamePending.has(viaDevice.id) && !Object.hasOwn(viaDevice,'nativeNameReceiptProtocol')) {
        const d=devices.get(viaDevice.id);
        if(d&&d.token===token){
          const wanted=name;
          if(cloudDevices){try{if(await cloudDevices.rename(d.id,wanted,Date.now(),token)!==true)return send(ws,{type:'status',message:'Device name update not confirmed. Refresh before retrying.'});}catch{console.warn('Paired phone name update unconfirmed.');return send(ws,{type:'status',message:'Device name update not confirmed. Refresh before retrying.'});}}
          if(devices.get(d.id)===d){d.name=wanted;saveDevices();activity.record(token,d,'renamed');notifyDeviceOwners(room,token);}
        }
      }
      if (who !== before) log(rid, `phone renamed: ${before} -> ${who}`);
      return;
    }

    // Same narrow preference protocol for the authenticated owner and the local Windows companion.
    // No queue: never execute stale settings changes after a disconnect or relay restart.
    if((role==='phone'&&msg.type==='cmd'&&msg.cmd==='extension_settings')||(role==='native'&&msg.type==='extension_settings')){
      if(role==='phone'?!calendarOwner():room.native!==ws||!calendarSecure())return;
      const v=role==='phone'?msg.value:msg;
      const request=v?.request,action=v?.action,key=v?.key,value=v?.value;
      if(typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
      const reply=error=>send(ws,{type:'extension_settings',request,error});
      if(raw.length>2048||overLimit(8))return reply('Too many settings requests.');
      const keys=['reloadShellAtStartup','calendar','youtube','sound'];
      if(!(['get','check','reload','restore'].includes(action)||action==='set'&&keys.includes(key)&&typeof value==='boolean'))return reply('Unsupported settings request.');
      if(!room.agent)return reply('Chrome helper is offline. Open Chrome and retry.');
      if(room.settingsPending)return reply('Another settings request is in progress.');
      const id=crypto.randomBytes(16).toString('hex');
      const timer=setTimeout(()=>{if(room.settingsPending?.id!==id)return;room.settingsPending=null;reply('No confirmation from Chrome. Refresh before retrying.');},action==='check'?35000:10000);timer.unref();
      room.settingsPending={id,request,caller:ws,agent:room.agent,timer,action,key,value};
      send(room.agent,{type:'extension_settings_request',id,action,...(action==='set'?{key,value}:{})});
      return;
    }
    if (role === 'native') {
      if(msg.type==='files_result'){
        const p=room.filesPending;
        if(room.native!==ws||!calendarSecure()||!p||p.native!==ws||msg.id!==p.id||raw.length>50000||
           !Number.isInteger(msg.total)||msg.total<1||msg.total>101||msg.index!==p.next||
           (p.total!==null&&p.total!==msg.total)||typeof msg.data!=='string'||msg.data.length>40000||! /^[A-Za-z0-9+/]+={0,2}$/.test(msg.data)||
           typeof msg.key!=='string'||typeof msg.iv!=='string'||!/^[A-Za-z0-9+/]{16}$/.test(msg.iv)||
           (p.next===0?!filePublicKey(msg.key):msg.key!==p.key||msg.iv!==p.iv))return;
        if(p.next===0){p.key=msg.key;p.iv=msg.iv;}
        if(p.phone.bufferedAmount>1024*1024){clearTimeout(p.timer);room.filesPending=null;send(p.phone,{type:'pc_files',request:p.request,error:'Connection too slow for this preview.'});return;}
        if(p.phone.readyState!==1||!p.phone.joined||p.phone.dev){clearTimeout(p.timer);room.filesPending=null;return;}
        p.next++;p.total=msg.total;
        send(p.phone,{type:'pc_files',request:p.request,index:msg.index,total:msg.total,key:msg.key,iv:msg.iv,data:msg.data});
        if(p.next===p.total){clearTimeout(p.timer);room.filesPending=null;}
        return;
      }
      if (room.native !== ws || !calendarSecure() || raw.length > 12000 || overLimit(12)) return;
      if(msg.type==='document_changed'){
        if(room.nativeState?.filesEnabled!==true||room.nativeState?.fileWatches!==true||!Number.isInteger(msg.count)||msg.count<1||msg.count>25)return;
        for(const phone of room.phones)if(phone.joined&&!phone.dev)send(phone,{type:'document_changed',count:msg.count});
        // The shared owner push channel contains no file names, paths or content.
        if(Date.now()-(room.lastDocumentPush||0)>=60000){
          room.lastDocumentPush=Date.now();
          ops.emit(token,'document_changed');
          for(const [url,sub] of subscriptionsFor(token))if(ops.categoryEnabled(sub.roomKey,'documents'))push.sendPush(url,sub.keys,'documents').then(status=>{
            if(status===404||status===410)return serializeSubscription(()=>forgetRejectedSubscription(url,sub));
          }).catch(()=>{});
        }
        return;
      }
      if(msg.type==='native_result'){
        const pending=room.nativePending;
        if(!pending||msg.id!==pending.id)return;
        room.nativePending=null;clearTimeout(pending.timer);
        if(pending.phone.readyState===1&&pending.phone.joined&&!pending.phone.dev)send(pending.phone,{type:'native_status',request:pending.request,data:nativeView(room),actionMessage:pending.update?text(msg.message,240):msg.ok===true?text(msg.message,160):'Windows could not complete the requested action.',actionOk:msg.ok===true});
        return;
      }
      if(msg.type!=='native_snapshot')return;
      const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max?v:null;
      const ramTotal=integer(msg.ramTotal,1,16777216),ramAvailable=integer(msg.ramAvailable,0,ramTotal||0);
      const audio=msg.audio&&typeof msg.audio==='object'?msg.audio:null;
      const validId=id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id);
      const controls=msg.controls===true;
      const devices=controls&&audio&&Array.isArray(audio.devices)?audio.devices.slice(0,12).filter(d=>d&&validId(d.id)&&typeof d.name==='string').map(d=>({id:d.id,name:text(d.name,96)})):[];
      const media=controls&&msg.nowPlaying&&typeof msg.nowPlaying==='object'?{title:text(msg.nowPlaying.title,160),artist:text(msg.nowPlaying.artist,160),app:text(msg.nowPlaying.app,120),status:text(msg.nowPlaying.status,24)}:null;
      const nativeAudio=controls&&audio?{volume:integer(audio.volume,0,100),muted:typeof audio.muted==='boolean'?audio.muted:null,device:validId(audio.device)?audio.device:null,devices}:null;
      const u=msg.extensionUpdate, version=v=>typeof v==='string'&&/^\d{1,5}(\.\d{1,5}){1,3}$/.test(v)?v:null;
      const r=u?.review;
      const extensionUpdate=u&&typeof u==='object'?{enabled:controls&&u.enabled===true,current:version(u.current),latest:version(u.latest),status:text(u.status,240),
        automatic:u.automatic===true,maintenance:u.maintenance===true,integrity:text(u.integrity,180),integrityAt:integer(u.integrityAt,0,Date.now()+60000),integrityVersion:version(u.integrityVersion),review:controls&&u.enabled===true&&r&&version(r.installed)&&version(r.version)&&typeof r.hash==='string'&&/^[0-9a-f]{64}$/.test(r.hash)&&typeof r.details==='string'&&r.details.length<=3000?{installed:r.installed,version:r.version,hash:r.hash,details:r.details,rollback:r.rollback===true}:null}:null;
      const cu=msg.companionUpdate, msixVersion=v=>typeof v==='string'&&/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){3}$/.test(v)&&v.split('.').every(n=>Number(n)<=65535)?v:null;
      const companionUpdate=cu&&typeof cu==='object'?{supported:cu.supported===true,enabled:controls&&cu.supported===true&&cu.enabled===true,current:msixVersion(cu.current),latest:msixVersion(cu.latest),status:text(cu.status,240),diagnostics:cu.diagnostics&&typeof cu.diagnostics==="object"?{settingsMirror:cu.diagnostics.settingsMirror===true,preUpdateBackup:cu.diagnostics.preUpdateBackup===true,schema:integer(cu.diagnostics.schema,0,100),recovered:cu.diagnostics.recovered===true,cloudBackupAt:integer(cu.diagnostics.cloudBackupAt,0,Date.now()),cloudStatus:text(cu.diagnostics.cloudStatus,120),crashRecovery:text(cu.diagnostics.crashRecovery,80),crashRecoveryEnabled:cu.diagnostics.crashRecoveryEnabled===true,crashRecoveryLast:text(cu.diagnostics.crashRecoveryLast,200),heartbeatAge:integer(cu.diagnostics.heartbeatAge,0,864000),recoveryRepairs:integer(cu.diagnostics.recoveryRepairs,0,1000000),lastResumeAt:integer(cu.diagnostics.lastResumeAt,0,Date.now()),relayStatus:['Off','Invalid saved credentials','Connecting','Connected','Authentication cooldown','Reconnecting'].includes(cu.diagnostics.relayStatus)?cu.diagnostics.relayStatus:null,restart:text(cu.diagnostics.restart,200),history:Array.isArray(cu.diagnostics.history)?cu.diagnostics.history.slice(0,6).filter(x=>x&&integer(x.at,0,Date.now()+60000)!==null&&typeof x.eventName==="string").map(x=>({at:x.at,eventName:text(x.eventName,80)})):[]}:null}:null;
      const chromeProfiles=controls&&Array.isArray(msg.chromeProfiles)?msg.chromeProfiles.slice(0,24).filter(p=>p&&typeof p.id==='string'&&/^(?:Default|Profile [1-9][0-9]{0,5})$/.test(p.id)&&typeof p.name==='string').map(p=>({id:p.id,name:text(p.name,64)||p.id})):[];
      if(msg.filesEnabled===false&&room.filesPending){const p=room.filesPending;room.filesPending=null;clearTimeout(p.timer);send(p.phone,{type:'pc_files',request:p.request,error:'File access is disabled on Windows.'});}
      room.nativeState={controls,aiSyncNow:msg.aiSyncNow===true,...(typeof msg.filesEnabled==='boolean'?{filesEnabled:msg.filesEnabled}:{}),...(msg.fileFavorites===true?{fileFavorites:true}:{}),...(msg.fileWatches===true?{fileWatches:true}:{}),...(msg.fileEditCopy===true?{fileEditCopy:true}:{}),...(msg.fileLive===true?{fileLive:true,fileLiveUnsaved:msg.fileLiveUnsaved===true}:{}),extensionUpdate,companionUpdate,chromeProfiles,canLaunchChromeMinimized:controls&&msg.canLaunchChromeMinimized===true,startupState:['Enabled','EnabledByPolicy','Disabled','DisabledByUser','DisabledByPolicy','Unknown','Unpackaged'].includes(msg.startupState)?msg.startupState:'Unknown',nowPlaying:media,chromeRunning:typeof msg.chromeRunning==='boolean'?msg.chromeRunning:null,chromeOpen:typeof msg.chromeOpen==='boolean'?msg.chromeOpen:null,audio:nativeAudio,at:Date.now(),version:/^\d{1,5}(\.\d{1,5}){3}$/.test(String(msg.version))?String(msg.version):'',uptime:integer(msg.uptime,0,3155760000),ramTotal,ramAvailable,battery:integer(msg.battery,0,100),power:['ac','battery','unknown'].includes(msg.power)?msg.power:'unknown'};
      return;
    }
    // The helper only keeps the connection alive; it sends nothing else.
    if (role === 'agent') {
      if(msg.type==='extension_settings_result'){
        const pending=room.settingsPending;
        if(room.agent!==ws||!calendarSecure()||!pending||pending.agent!==ws||msg.id!==pending.id||raw.length>4096)return;
        room.settingsPending=null;clearTimeout(pending.timer);
        const caller=pending.caller;
        if(caller.readyState!==1||!caller.joined||caller.dev)return;
        const reply=error=>send(caller,{type:'extension_settings',request:pending.request,error});
        if(msg.ok!==true)return reply(text(msg.error,160)||'Chrome refused the settings request.');
        const data=msg.settings,keys=['reloadShellAtStartup','calendar','youtube','sound'];
        if(!data||!keys.every(k=>typeof data.values?.[k]==='boolean'&&typeof data.permissions?.[k]==='boolean'))return reply('Invalid settings response from Chrome.');
        if(pending.action==='set'&&data.values[pending.key]!==pending.value)return reply('Chrome did not confirm the requested value.');
        const settings={values:Object.fromEntries(keys.map(k=>[k,data.values[k]])),permissions:Object.fromEntries(keys.map(k=>[k,data.permissions[k]])),agent:data.agent===true,remoteTabs:data.remoteTabs===true,remoteBrowserTools:data.remoteBrowserTools===true,backup:data.backup===true};
        return send(caller,{type:'extension_settings',request:pending.request,settings});
      }
      if(msg.type==='chrome_tabs_result'){
        const pending=room.tabsPending;
        if(room.agent!==ws||!calendarSecure()||!pending||msg.id!==pending.id||raw.length>32768)return;
        room.tabsPending=null;clearTimeout(pending.timer);
        if(pending.phone.readyState!==1||!pending.phone.joined||pending.phone.dev)return;
        if(msg.ok!==true)return send(pending.phone,{type:'chrome_tabs',request:pending.request,error:text(msg.error,160)||'Chrome tab request failed.'});
        if(pending.action==='calendar_sync'){
          return send(pending.phone,{type:'chrome_tabs',request:pending.request,synced:msg.synced===true,reused:msg.reused===true});
        }
        if(pending.action==='extensions'){
          const extensions=(Array.isArray(msg.extensions)?msg.extensions:[]).slice(0,80).filter(x=>x&&typeof x.name==='string').map(x=>({name:text(x.name,100),version:text(x.version,32),enabled:x.enabled===true}));
          return send(pending.phone,{type:'chrome_tabs',request:pending.request,extensions,total:Number.isSafeInteger(msg.total)?Math.max(extensions.length,Math.min(msg.total,10000)):extensions.length});
        }
        if(['recent','restore'].includes(pending.action)){
          const recent=(Array.isArray(msg.recent)?msg.recent:[]).slice(0,25).filter(x=>x&&typeof x.sessionId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x.sessionId)).map(x=>({sessionId:x.sessionId,title:text(x.title,120)}));
          return send(pending.phone,{type:'chrome_tabs',request:pending.request,recent,total:recent.length});
        }
        const tabs=(Array.isArray(msg.tabs)?msg.tabs:[]).slice(0,60).filter(t=>t&&Number.isSafeInteger(t.id)&&t.id>=0).map(t=>({id:t.id,title:text(t.title,120),active:t.active===true,audible:t.audible===true,muted:t.muted===true,windowId:Number.isSafeInteger(t.windowId)?t.windowId:0}));
        return send(pending.phone,{type:'chrome_tabs',request:pending.request,tabs,advanced:msg.advanced===true,total:Number.isSafeInteger(msg.total)&&msg.total>=tabs.length?Math.min(msg.total,10000):tabs.length});
      }
      if (msg.type === 'calendar_snapshot' && room.agent === ws && calendarSecure() && !overLimit(5)) {
        const items=(Array.isArray(msg.items)?msg.items:[]).slice(0,80).filter(x=>x&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)).map(x=>({title:text(x.title,160),date:x.date,start:Number.isFinite(x.start)&&Math.abs(x.start-Date.now())<61*86400000?x.start:null,end:Number.isFinite(x.end)&&Number.isFinite(x.start)&&Math.abs(x.start-Date.now())<61*86400000&&x.end>x.start&&x.end-x.start<=7*86400000?x.end:null,time:text(x.time,50),allDay:x.allDay===true,live:x.live!==false&&msg.status==='ok'}));
        const at=Math.min(Date.now(),Number(msg.at)||0);
        if(msg.status==='disabled'){calendarCache.remove(token);room.calendar={type:'calendar',status:'disabled',items:[]};}
        else if((msg.status==='ok'||msg.status==='cached')&&at>0&&Date.now()-at<CAL_CACHE_TTL){
          const snapshot={type:'calendar',status:msg.status,at,items,emptyConfirmed:msg.emptyConfirmed===true};
          room.calendar=calendarCache.put(token,snapshot)?snapshot:calendarCache.get(token);
        }
        else room.calendar=calendarCache.get(token)||{type:'calendar',status:msg.status==='unsupported'?'unsupported':'offline',items:[]};
        sendCalendar(room,token);
        return;
      }
      if (msg.type === 'caps' && room.agent===ws && !overLimit(12)) {
        const yt=!!msg.yt;if(yt!==room.agentYt){room.agentYt=yt;tellPhones(room);}
        if(calendarSecure()){room.browserUpdate={mode:msg.mode==='basic'?'basic':'ota',shellBuild:typeof msg.shellBuild==='string'&&/^\d{1,5}(\.\d{1,5}){1,3}$/.test(msg.shellBuild)?msg.shellBuild:null,shellApi:Number.isSafeInteger(msg.shellApi)&&msg.shellApi>=1&&msg.shellApi<=100?msg.shellApi:null,otaVersion:typeof msg.otaVersion==='string'&&/^[a-f0-9]{6,64}$/.test(msg.otaVersion)?msg.otaVersion:null,otaState:['ok','offline','rejected','restored','needs-shell','not-configured','userscripts-disabled','bad-relay','fetch-failed'].includes(msg.otaState)?msg.otaState:'unknown',reloadNeeded:msg.reloadNeeded===true,userScriptsReady:msg.userScriptsReady===true};room.browserUpdateObservedAt=Date.now();}
      }
      return;
    }

    if (role === 'phone') {
      if (msg.type !== 'cmd') return;
      const editFrame=msg.cmd==='pc_files'&&msg.value?.action==='edit_copy'&&calendarOwner();
      if(raw.length>(editFrame?15000:MAX_PHONE_MSG_BYTES))return;
      const receipt=typeof msg.receipt==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(msg.receipt)?msg.receipt:'';
      const receiptReply=status=>{if(receipt)send(ws,{type:'command_receipt',request:receipt,status});};
      if(receipt&&(!Number.isFinite(msg.expiresAt)||msg.expiresAt<Date.now()||msg.expiresAt>Date.now()+20000))return receiptReply('expired');
      if (overLimit(MAX_CMDS_PER_SEC)) return receiptReply('not_sent');
      // A paired device is a guest, not a durable owner credential. Every
      // accepted guest command rechecks current server-side authority before
      // it can reach the PC. Bound DB work by the existing message limit and
      // a single outstanding lookup per guest socket.
      if(viaDevice&&databaseRouter){
        if(guestAuthInFlight)return receiptReply('not_sent');
        guestAuthInFlight=true;
        try{
          const auth=await require('./cloud-resilience').verifyGuestAuthority(viaDevice,{
            lookup:id=>cloudDevices.lookup(id),active:deviceActive,profile:profileOf,uncertain:()=>databaseRouter.uncertain()
          });
          if(deviceAccessPending.has(viaDevice.id)||devicePermissionUnconfirmed.has(viaDevice.id)){room.phones.delete(ws);return ws.close(1013,'authorization unavailable');}
          if(ws.readyState!==1||auth==='unavailable')return ws.close(1013,'authorization unavailable');
          if(auth==='removed')return ws.close(4005,'removed');
          if(auth!=='verified')return ws.close(1013,'permissions changed');
        }catch{return ws.close(1013,'authorization unavailable');}
        finally{guestAuthInFlight=false;}
        if(receipt&&msg.expiresAt<Date.now())return receiptReply('expired');
      }
      if(!receipt&&msg.expiresAt!==undefined&&['native_action','chrome_tabs'].includes(msg.cmd)&&(!Number.isFinite(msg.expiresAt)||msg.expiresAt<Date.now()||msg.expiresAt>Date.now()+20000)){const request=msg.value?.request;if(typeof request==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(request))return send(ws,{type:msg.cmd==='native_action'?'native_status':msg.cmd,request,error:'Command expired before delivery. Try again.'});return;}
      if(msg.cmd==='connection_check'){
        const request=String(msg.value?.request||'');
        if(!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        const owner=calendarOwner(),state=owner?nativeView(room):null;
        send(ws,{type:'connection_check',request,stage:'snapshot',helper:room.agent?.readyState===1,pc:room.pc?.readyState===1,companion:owner?room.native?.readyState===1:null,companionFresh:owner?!!state.state:null,build:APP_VERSION,browserUpdate:state?.browserUpdate||null,ota:state?.ota||null,windows:state?.state?{version:state.state.version,extensionUpdate:state.state.extensionUpdate,companionUpdate:state.state.companionUpdate}:null});
        return remoteProbe(room,ws,request,'diagnostic');
      }
      if(msg.cmd==='listening_stats'){
        const request=msg.value?.request,action=msg.value?.action;
        if(!calendarSecure()||typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request)||!['settings','configure','read','clear','export'].includes(action))return;
        const reply=data=>{if(ws.joined&&ws.readyState===1&&(!viaDevice||deviceActive(viaDevice)))send(ws,{type:'listening_stats',request,...data});};
        if(viaDevice&&(!listening.prefs(roomKey(token)).allowPaired||!['read','settings'].includes(action)))return reply({error:'Listening statistics are private.'});
        if(!cloudQuery)return reply({error:'Neon is not configured.'});
        if(listeningBusy||Date.now()-lastListeningRequest<500)return reply({error:'Please wait before requesting statistics again.'});
        listeningBusy=true;lastListeningRequest=Date.now();
        try{const result=await listening.request(roomKey(token),action,msg.value,!!viaDevice);if(!viaDevice||listening.prefs(roomKey(token)).allowPaired)reply(result);}
        catch{reply({error:'Listening statistics request failed. Check Neon and try again.'});}
        finally{listeningBusy=false;}
        return;
      }
      if(viaDevice&&!profileAllows(viaDevice,msg.cmd)){receiptReply('denied');return send(ws,{type:'status',message:'Your phone permission profile does not allow this action.'});}
      if(msg.cmd==='phone_layout_native'){
        if(!calendarOwner())return;
        const v=msg.value,request=v?.request,action=v?.action;
        if(typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request)||!['prepare','save'].includes(action))return;
        const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&!ws.dev&&room.phones.has(ws)&&databaseReady;
        const reply=data=>{if(verifyOwner())send(ws,{type:'phone_layout_native',request,...data},action==='prepare'?'layout_capability':'layout');};
        const native=require('./cloud-native-layout-receipt');
        if(!verifyOwner()||!nativeLayoutReceipts||!phoneLayout.prepareNative||!phoneLayout.saveNative||
           Object.keys(v).length!==(action==='prepare'?2:3)||action==='save'&&!native.validLayoutIntent(v.intent))
          return reply({outcome:'pending_confirmation',error:'Native layout receipt unavailable or unconfirmed.'});
        // Only one immediate save following a successful read-only prepare;
        // all other attempts keep the existing per-socket request cooldown.
        const immediate=action==='save'&&preparedNativeLayout;preparedNativeLayout=false;
        if(phoneLayoutBusy||!immediate&&Date.now()-lastNativeLayout<3000)return reply({outcome:'pending_confirmation',error:'Please wait before another cloud layout request.'});
        lastNativeLayout=Date.now();phoneLayoutBusy=true;
        try{
          if(action==='prepare'){
            if(!nativeLayoutReceipts.available())throw Error('Native layout base unavailable');
            const base=await phoneLayout.prepareNative(roomKey(token),verifyOwner);
            if(!verifyOwner())throw Error('Owner access unavailable');
            preparedNativeLayout=true;return reply({nativeLayoutBase:base});
          }
          const result=await phoneLayout.saveNative(roomKey(token),v.intent,verifyOwner);
          if(!verifyOwner())throw Error('Owner access unavailable');
          return reply(result);
        }catch(e){
          const outcomes={NATIVE_LAYOUT_STALE_BASE:'not_admitted_stale_predecessor',NATIVE_LAYOUT_LEASE_BUSY:'not_admitted_lease_busy',NATIVE_LAYOUT_CAPACITY:'not_admitted_capacity'};
          if(action==='save'&&Object.hasOwn(outcomes,e?.code)&&!isUnconfirmedMutation(e)&&verifyOwner())
            return reply({outcome:outcomes[e.code],nativeNotAdmitted:{...native.layoutIntentProof(v.intent),scope:roomKey(token),mutationDispatched:false,independentAcceptance:false,durableJournalAck:false},error:'Native layout save was not admitted.'});
          return reply({outcome:'pending_confirmation',error:'Native layout receipt unavailable or unconfirmed.'});
        }finally{phoneLayoutBusy=false;}
      }
      if(msg.cmd==='phone_layout'){
        if(!calendarOwner())return;
        const request=msg.value?.request,action=msg.value?.action;
        if(typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request)||!['load','save'].includes(action))return;
        const reply=data=>{if(ws.joined&&ws.readyState===1&&!ws.dev)send(ws,{type:'phone_layout',request,...data,expectedVersionSupported:true});};
        const expectedVersion=Object.hasOwn(msg.value,'expectedVersion')?msg.value.expectedVersion:undefined;
        if(Object.hasOwn(msg.value,'expectedVersion')&&(action!=='save'||!validLayoutExpectedVersion(expectedVersion)))return reply({error:'Invalid expected cloud layout version.'});
        if(!cloudQuery&&!databaseRouter?.independentCold)return reply({error:'Neon is not configured. Your layout remains local.'});
        if(phoneLayoutBusy||Date.now()-lastPhoneLayout<3000)return reply({error:'Please wait before another cloud layout request.'});
        lastPhoneLayout=Date.now();phoneLayoutBusy=true;
        try{
          if(databaseRouter?.independentCold){
            // Never fall back to the legacy PG/cloudManager path in explicit
            // independent mode, even for an omitted/failed read capability.
            // Normal sockets are still closed by the private startup gate.
            if(action!=='load')return reply({error:'Independent layout writes are not admitted.'});
            const stillOwner=()=>authed&&calendarOwner()&&ws.joined===true&&ws.readyState===1&&!ws.dev&&room.phones.has(ws)&&databaseReady;
            const delivered=await databaseRouter.independentCold.loadOwnerLayout({ws,roomScope:roomKey(token),request,stillOwner});
            if(!delivered&&stillOwner())reply({error:'Independent layout read unavailable. Local layout is unchanged.'});
            return;
          }
          const result=action==='save'?await phoneLayout.save(roomKey(token),msg.value.layout,expectedVersion):await phoneLayout.load(roomKey(token));reply(result);
        }
        catch(e){reply(action==='save'&&(isUnconfirmedMutation(e)||isLayoutMutationUnconfirmed(e))?{outcome:'pending_confirmation',error:'Cloud layout save is unconfirmed. Do not retry until verified.'}:{error:'Cloud layout request failed. Local layout is unchanged.'});}
        finally{phoneLayoutBusy=false;}
        return;
      }
      if(msg.cmd==='pc_files'){
        if(!calendarOwner())return;
        const v=msg.value,request=v?.request,action=v?.action,entry=v?.entry,page=v?.page,key=v?.key;
        if(typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        const reply=error=>send(ws,{type:'pc_files',request,error});
        const opaque=typeof entry==='string'&&/^[0-9a-f]{32}$/.test(entry);
        const valid=Number.isInteger(page)&&(
          ['roots','favorites','watches','watch_clear'].includes(action)&&entry===''&&page===0||
          ['favorite_add','favorite_remove','watch_add','watch_remove','edit_prepare','edit_copy','ai_authorize'].includes(action)&&opaque&&page===0||
          action==='list'&&page>=0&&page<=30&&(opaque||['desktop','documents','downloads'].includes(entry))||
          ['preview','live'].includes(action)&&opaque&&page>=0&&page<=10000);
        const revision=v?.revision??'';
        const editRevision=v?.editRevision,editIv=v?.editIv,editData=v?.editData;
        let weeklyPrefix='';
        if(action==='ai_authorize'){
          const aliases=v.aliases;
          const validAliases=aliases===undefined||!!aliases&&typeof aliases==='object'&&!Array.isArray(aliases)&&
            Object.keys(aliases).every(k=>['קבלה','טכנאי'].includes(k)&&Array.isArray(aliases[k])&&aliases[k].length<=10&&
              aliases[k].every(a=>typeof a==='string'&&a.trim()&&a.length<=40));
          const validEmployee=v.mode!=='schedule'||typeof v.employee==='string'&&v.employee.trim()&&v.employee.length<=80;
          if(!['document','schedule'].includes(v.mode)||typeof (v.unsaved??v.allowUnsaved)!=='boolean'||v.consent!==true||!validEmployee||!validAliases)
            return reply('Invalid document sharing scope.');
          try{weeklyPrefix=weeklyPrefixOf(v.weeklyPrefix,v.mode,v.unsaved??v.allowUnsaved);}catch(e){return reply(e.message);}
        }
        if(action==='edit_copy'&&!(typeof editRevision==='string'&&/^[0-9a-f]{32}$/.test(editRevision)&&typeof editIv==='string'&&/^[A-Za-z0-9+/]{16}$/.test(editIv)&&typeof editData==='string'&&editData.length>=24&&editData.length<=13360&&/^[A-Za-z0-9+/]+={0,2}$/.test(editData)))return reply('Invalid encrypted edit.');
        if(!valid||!filePublicKey(key)||(action==='live'&&(typeof revision!=='string'||(revision!==''&&!/^[0-9a-f]{32}$/.test(revision)))))return reply('Invalid file request.');
        if(msg.expiresAt!==undefined&&(!Number.isFinite(msg.expiresAt)||msg.expiresAt<Date.now()||msg.expiresAt>Date.now()+20000))return reply('File request expired.');
        if(Date.now()-(room.lastFilesRequest||0)<300)return reply('Please wait before requesting files again.');
        if(room.native?.readyState!==1)return reply('Windows companion is offline.');
        if(room.nativeState?.filesEnabled===false)return reply('File access is disabled on Windows.');
        if(room.nativeState?.filesEnabled!==true)return reply('Update the Windows companion to enable file previews.');
        if(['favorites','favorite_add','favorite_remove'].includes(action)&&room.nativeState?.fileFavorites!==true)return reply('Update the Windows companion to save favorites.');
        if(['watches','watch_add','watch_remove','watch_clear'].includes(action)&&room.nativeState?.fileWatches!==true)return reply('Update the Windows companion for document notifications.');
        if(['edit_prepare','edit_copy'].includes(action)&&room.nativeState?.fileEditCopy!==true)return reply('Update the Windows companion to edit Word copies.');
        if(action==='live'&&room.nativeState?.fileLive!==true)return reply('Update the Windows companion for live document sync.');
        if(room.filesPending)return reply('Another file request is in progress.');
        const id=crypto.randomBytes(16).toString('hex');
        const timer=setTimeout(()=>{if(room.filesPending?.id!==id)return;room.filesPending=null;reply('File request timed out. Check the Windows companion.');},40000);timer.unref();
        room.lastFilesRequest=Date.now();room.filesPending={id,request,phone:ws,native:room.native,timer,next:0,total:null};
        send(room.native,{type:'files_request',id,request,action,entry,page,key,...(action==='live'?{revision}:{}),...(action==='ai_authorize'?{mode:v.mode,unsaved:v.unsaved??v.allowUnsaved,consent:true,employee:v.employee,aliases:v.aliases,weeklyPrefix}:{}),...(action==='edit_copy'?{editRevision,editIv,editData}:{})});return;
      }
      if(msg.cmd==='chrome_tabs'){
        if(!calendarOwner())return;
        const request=msg.value?.request,action=msg.value?.action,tabId=msg.value?.tabId,url=msg.value?.url,sessionId=msg.value?.sessionId;
        if(typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        const reply=error=>send(ws,{type:'chrome_tabs',request,error});
        const tabActions=['activate','close','mute','unmute'];
        let valid=['list','recent','extensions','calendar_sync'].includes(action)||tabActions.includes(action)&&Number.isSafeInteger(tabId)&&tabId>=0;
        if(action==='navigate'&&typeof url==='string'&&url.length<=512&&/^[\x21-\x7e]+$/.test(url)){
          try{const u=new URL(url);valid=['http:','https:'].includes(u.protocol)&&!!u.hostname&&!u.username&&!u.password;}catch{}
        }
        if(action==='restore')valid=typeof sessionId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(sessionId);
        if(!valid)return reply('Invalid browser request.');
        if(!room.agent)return reply('Chrome helper is offline.');
        if(action==='calendar_sync'){
          const build=room.browserUpdate?.shellBuild;
          const parts=String(build||'').split('.').map(Number);
          if(build&&!(parts[0]>2||parts[0]===2&&(parts[1]>4||parts[1]===4&&parts[2]>=10)))return reply('Update Chrome extension to 2.4.10 or newer to sync Calendar.');
        }
        if(room.tabsPending)return reply('A tab request is already in progress.');
        const id=crypto.randomBytes(16).toString('hex');
        const timer=setTimeout(()=>{if(room.tabsPending?.id!==id)return;room.tabsPending=null;reply('Chrome did not respond. Check extension version and permissions.');},action==='calendar_sync'?65000:10000);timer.unref();
        room.tabsPending={id,request,phone:ws,timer,action};
        send(room.agent,{type:'chrome_tabs_request',id,action,...(tabActions.includes(action)?{tabId}:action==='navigate'?{url}:action==='restore'?{sessionId}:{})});
        return;
      }
      if(msg.cmd==='native_action'){
        if(!calendarOwner())return;
        const request=msg.value?.request,action=msg.value?.action,value=msg.value?.value;
        if(typeof request!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        const reply=error=>send(ws,{type:'native_status',request,error});
        const state=room.nativeState;
        if(!room.native||!state||Date.now()-state.at>=150000||state.controls!==true)return reply('Windows controls are offline or disabled in the companion.');
        const companion=action==='companion_check'||action==='companion_update';
        const update=companion||['extension_check','extension_update','extension_rollback_check','extension_rollback','extension_integrity'].includes(action);
        if(companion&&state.companionUpdate?.enabled!==true)return reply('Remote companion updates are disabled.');
        if(update&&!companion&&state.extensionUpdate?.enabled!==true)return reply('Remote extension updates are disabled in the companion.');
        const valid=action==='companion_check'?value===null:
          action==='companion_update'?typeof value==='string'&&value===state.companionUpdate?.latest:
          action==='extension_integrity'?value===null&&state.extensionUpdate?.maintenance===true:
          action==='connection_restart'?value===null&&state.extensionUpdate?.maintenance===true:
          action==='extension_check'?value===null:
          action==='extension_rollback_check'?typeof value==='string'&&/^\d{1,5}(\.\d{1,5}){1,3}$/.test(value):
          ['extension_update','extension_rollback'].includes(action)?typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)&&state.extensionUpdate?.review?.hash===value&&(action==='extension_rollback')===(state.extensionUpdate?.review?.rollback===true):
          action==='chrome_open_minimized'?state.canLaunchChromeMinimized===true&&state.chromeOpen===false&&(value===null||(typeof value==='string'&&state.chromeProfiles?.some(p=>p.id===value))):
          action==='chrome_profile_open'?!!value&&typeof value==='object'&&!Array.isArray(value)&&state.chromeProfiles?.some(p=>p.id===value.profile)&&['chrome','ytm','yt','calendar'].includes(value.site)&&Object.keys(value).length===2:
          action==='volume'?Number.isInteger(value)&&value>=0&&value<=100:
          action==='mute'?typeof value==='boolean':
          action==='output'?typeof value==='string'&&state.audio?.devices.some(d=>d.id===value):
          ['media_toggle','media_next','media_previous','media_stop','chrome_open','chrome_close'].includes(action)&&value===null;
        if(!valid)return reply('Unsupported Windows action or value.');
        if(room.nativePending)return reply('A Windows action is already in progress.');
        const id=crypto.randomBytes(16).toString('hex');
        const timer=setTimeout(()=>{if(room.nativePending?.id!==id)return;room.nativePending=null;reply('No confirmation from Windows. Refresh status before retrying.');},update?330000:10000);
        timer.unref();
        room.nativePending={id,request,phone:ws,timer,update};
        send(room.native,{type:'native_action',id,action,value});
        return;
      }
      if(msg.cmd==='native_status'){
        if(!calendarOwner())return;
        const request=String(msg.value?.request||'');if(!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        if(Date.now()-lastSystemRead<2000)return send(ws,{type:'native_status',request,error:'Please wait before refreshing.'});
        lastSystemRead=Date.now();
        return send(ws,{type:'native_status',request,data:nativeView(room)});
      }
      if(['ops_cloud','ops_coordination_inventory','ops_overview','ops_logs','ops_security','ops_analytics','ops_optimization','ops_report','ops_mark_read','ops_mark_read_native','ops_cloud_warning_native','ops_push','ops_notification_pref','ops_notification_pref_native','ops_notification_pref_ordinary','ops_notification_pref_verify','ops_notification_pref_base'].includes(msg.cmd)){
        if(viaDevice||!accessCode())return;
        const request=String(msg.value?.request||'');if(!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        if(Date.now()-lastOpsRead<(msg.cmd==='ops_cloud'&&msg.value?.action==='preferences'?250:1000))return send(ws,{type:msg.cmd,request,error:'Wait a moment before refreshing.'});
        lastOpsRead=Date.now();
        try{
          let data;
          if(databaseRouter?.independentCold&&['ops_mark_read_native','ops_cloud_warning_native','ops_notification_pref_native','ops_notification_pref_ordinary','ops_notification_pref_verify','ops_notification_pref_base','ops_mark_read','ops_notification_pref','ops_push'].includes(msg.cmd)){
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
            const intent=msg.value?.nativeReceiptIntent;
            if(msg.cmd==='ops_mark_read_native'&&Object.keys(msg.value).length===2&&require('./cloud-native-alert-receipt').validIntent(intent)&&verifyOwner()){
              try{await databaseRouter.independentCold.markOwnerRead?.({ws,roomScope:roomKey(token),request,intent,stillOwner:verifyOwner});}catch{/* No retry or ordinary fallback. */}
            }
            if(['ops_cloud_warning_native','ops_notification_pref_native'].includes(msg.cmd)&&Object.keys(msg.value).length===2&&verifyOwner()){
              const native=require('./cloud-native-preference-toggle-intent');
              if((msg.cmd==='ops_cloud_warning_native'?native.validWarningIntent(intent):native.validNotificationIntent(intent))){
                try{await databaseRouter.independentCold.toggleOwnerPreference?.({ws,roomScope:roomKey(token),request,intent,stillOwner:verifyOwner});}
                catch{/* Original UUID only, no retry, legacy ACK or ordinary fallback. */}
              }
            }
            if(!verifyOwner())return;
            return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Independent preference receipt is unavailable or unconfirmed. Verify the same request.'});
          }
          if(msg.cmd==='ops_overview'&&ownerArchivedPreferenceAdmission.handles(msg.value)){
            const result=await ownerArchivedPreferenceAdmission.dispatch(msg.value,{scope:roomKey(token),
              verifyOwner:()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&
                databaseReady&&databaseRouter?.uncertain()===false});
            // No qualified hosted bridge exists yet; never return synthetic
            // preferences or ordinary cache data for an explicit read.
            return send(ws,{type:msg.cmd,request,error:result.status==='invalid_request'?'Invalid notification preference read.':'Archived preference read requires verified owner access and independent journal availability.'});
          }
          if(msg.cmd==='ops_cloud'&&ownerWarningJournalRoute.handles(msg.value)){
            const result=await ownerWarningJournalRoute.dispatch(msg.value,{scope:roomKey(token),
              verifyOwner:()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&
                databaseReady&&databaseRouter?.uncertain()===false});
            return send(ws,{type:msg.cmd,request,...(result.status==='pending_confirmation'||result.status==='requires_conflict_resolution'?
              {outcome:'pending_confirmation',error:'Cloud preference save is unconfirmed. Do not retry until verified.'}:
              {error:result.status==='invalid_request'?'Invalid notification preference.':'Journaled preference save requires verified owner access and durable journal availability.'})});
          }
          if(msg.cmd==='ops_coordination_inventory'){
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady&&databaseRouter?.uncertain()===false;
            if(!verifyOwner()||typeof databaseRouter?.coordinationInventory!=='function'||!msg.value||Object.keys(msg.value).length!==1||!Object.hasOwn(msg.value,'request'))
              return send(ws,{type:msg.cmd,request,error:'Coordination inventory requires verified owner access.'});
            const inventory=await databaseRouter.coordinationInventory(verifyOwner);
            if(!verifyOwner())return send(ws,{type:msg.cmd,request,error:'Coordination inventory requires verified owner access.'});
            // Do not fall through to cloudManager.report: that report may
            // sample optional providers. This request returns catalog only.
            return send(ws,{type:msg.cmd,request,data:inventory});
          }
          if(msg.cmd==='ops_cloud'){
            const {action,preferences,promotion,scheduler:settings}=msg.value||{};
            let promotionResult,schedulerResult;
            if(action==='scheduler_configure'){
              if(!calendarOwner()||databaseRouter?.uncertain()||!relayScheduler.configured)
                return send(ws,{type:msg.cmd,request,error:'Scheduler configuration requires verified owner access and a deployed scheduler.'});
              try{schedulerResult=await relayScheduler.configure(settings);}
              catch{return send(ws,{type:msg.cmd,request,error:'Scheduler change was not confirmed. Refresh before retrying.'});}
            }
            const cloud=require('./cloud-monitor');
            if(action==='shadow_initialize'&&(msg.value?.confirmation!==true||databaseRouter?.uncertain()))
              return send(ws,{type:msg.cmd,request,error:'Initialization requires owner confirmation and verified database access.'});
            if(action==='promote'){
              if(!promotion||promotion.confirmation!==true||!databaseRouter||databaseRouter.uncertain()||
                !['Neon','Supabase'].includes(promotion.target)||!['Neon','Supabase'].includes(promotion.source)||
                !/^[1-9][0-9]{0,15}$/.test(promotion.epoch||'')||!(/^(0|[1-9][0-9]{0,18})$/.test(promotion.cursor||'')))
                return send(ws,{type:msg.cmd,request,error:'Promotion requires owner confirmation and a verified current checkpoint.'});
              promotionResult=await databaseRouter.requestPromotion(promotion);
            }
            if(action==='preferences'){
              if(!preferences||typeof preferences!=='object'||Array.isArray(preferences)||!Object.keys(preferences).length||
                !Object.entries(preferences).every(([k,v])=>cloud.categories.includes(k)&&typeof v==='boolean'))
                return send(ws,{type:msg.cmd,request,error:'Invalid notification preference.'});
              await ops.setPreference(token,{cloud:preferences});
            }
            // Owner scheduler status is independently bounded and does
            // not depend on optional provider diagnostic report success.
            // Never widen the protected recovery/guest authorization path.
            if(!schedulerResult&&calendarOwner()&&databaseReady&&!databaseRouter?.uncertain()&&relayScheduler.configured)
              schedulerResult=await relayScheduler.status();
            try{
              data={...await cloudManager.report(action),scheduler:schedulerResult||await relayScheduler.status(),notifications:cloud.preferences(ops.preference(token).cloud),...(calendarOwner()&&room.phones.has(ws)&&databaseRouter?.routeObservation?{legacyRouteObservation:databaseRouter.routeObservation()}:{}),...(calendarOwner()&&room.phones.has(ws)?{relayTrafficObservation:relayTraffic.observation()}:{}),...(calendarOwner()&&room.phones.has(ws)?{coordinationInventoryAvailable:typeof databaseRouter?.coordinationInventory==='function'}:{}),...(calendarOwner()&&room.phones.has(ws)?{relayIdle:relayIdleSnapshot(room)}:{}),...(promotionResult?{promotionResult}:{})};
            }catch(error){
              if(!promotionResult&&!schedulerResult?.configured)throw error;
              // A partial report grants no promotion or database management.
              // Independently verified scheduler settings can only be edited
              // by the same authenticated, currently ready owner; all saves
              // repeat the server-side permission and readiness checks.
              const routing=databaseRouter?.status();
              const schedulerWritable=!!(schedulerResult?.settings&&!schedulerResult.unavailable&&calendarOwner()&&databaseReady&&!databaseRouter?.uncertain());
              data={primary:routing?.primary,replication:routing?.replication,promotionResult,scheduler:schedulerResult,schedulerWritable,reportUnavailable:true,partial:true,sampledAt:Date.now()};
            }
          }
          else if(['ops_notification_pref_native','ops_notification_pref_ordinary','ops_notification_pref_verify'].includes(msg.cmd)){
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
            const native=require('./cloud-native-alert-receipt'),intent=msg.value?.nativeReceiptIntent;
            if(process.env.YTMR_NATIVE_NOTIFICATION_RECEIPTS!=='1'||!nativeAlertReceipts||!ops.setNotificationNative||!verifyOwner()||
               Object.keys(msg.value).length!==2||!Object.hasOwn(msg.value,'nativeReceiptIntent')||!native.validNotificationIntent(intent))
              return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Native preference receipt is unavailable or unconfirmed. Do not use a different request.'});
            try{
              // Serialize master-push changes with existing subscription
              // mutations; only new enabling effects require a current
              // subscription. Historical verification must not re-enable.
              const apply=()=>intent.category==='push'?
                (msg.cmd==='ops_notification_pref_native'?ops.setNotificationNative(token,intent,verifyOwner,()=>subscriptionsFor(token).length>0):
                  ops.ordinaryNotificationNative(token,intent,verifyOwner,msg.cmd==='ops_notification_pref_verify',()=>subscriptionsFor(token).length>0)):
                (msg.cmd==='ops_notification_pref_native'?ops.setNotificationNative(token,intent,verifyOwner):
                  ops.ordinaryNotificationNative(token,intent,verifyOwner,msg.cmd==='ops_notification_pref_verify'));
              data=intent.category==='push'?await serializeSubscription(apply):await apply();
              if(!verifyOwner())throw Error('Owner access unavailable');
            }catch(e){
              if((e?.code==='NATIVE_WARNING_STALE_BASE'||e?.code==='NATIVE_PUSH_SUBSCRIPTION_REQUIRED'&&intent.category==='push'&&intent.enabled===true)&&!isUnconfirmedMutation(e)&&verifyOwner())
                return send(ws,{type:msg.cmd,request,outcome:e.code==='NATIVE_PUSH_SUBSCRIPTION_REQUIRED'?'not_admitted_subscription_required':'not_admitted_stale_predecessor',data:{nativeReceiptStale:{version:1,scope:roomKey(token),
                  operationId:intent.operationId,at:intent.at,category:intent.category,enabled:intent.enabled,expectedDigest:intent.expectedDigest,
                  expectedRevision:intent.expectedRevision,expectedEnabled:intent.expectedEnabled,mutationDispatched:false,
                  independentAcceptance:false,durableJournalAck:false}},error:e.code==='NATIVE_PUSH_SUBSCRIPTION_REQUIRED'?'Enable calendar notifications on your owner phone first.':'Cloud preference changed. Refresh and choose again.'});
              if(msg.cmd==='ops_notification_pref_native'&&e?.code==='NATIVE_ALERT_RECEIPT_CAPACITY'&&!isUnconfirmedMutation(e)&&verifyOwner())
                return send(ws,{type:msg.cmd,request,outcome:'not_admitted_capacity',data:{nativeReceiptFull:{version:1,scope:roomKey(token),
                  operationId:intent.operationId,at:intent.at,category:intent.category,enabled:intent.enabled,expectedDigest:intent.expectedDigest,
                  expectedRevision:intent.expectedRevision,expectedEnabled:intent.expectedEnabled,limit:native.LIMIT,
                  mutationDispatched:false,independentAcceptance:false,durableJournalAck:false}},
                  error:'Native receipt journal is full. No change was made.'});
              return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Cloud preference save is unconfirmed. Do not retry until verified.'});
            }
          }
          else if(msg.cmd==='ops_notification_pref_base'){
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
            if(process.env.YTMR_NATIVE_NOTIFICATION_RECEIPTS!=='1'||!ops.nativeNotificationBase||!verifyOwner()||Object.keys(msg.value).length!==1)
              return send(ws,{type:msg.cmd,request,error:'Native notification base unavailable.'});
            const base=await ops.nativeNotificationBase(token,verifyOwner);
            if(!verifyOwner())throw Error('Owner access unavailable');
            data={prefs:base.prefs,nativeNotificationReceipt:{version:1,mode:'native_only',scope:roomKey(token),expectedDigest:base.expectedDigest,expectedRevision:base.expectedRevision}};
            data.nativePushReceiptSupported=true;
          }
          else if(msg.cmd==='ops_cloud_warning_native'){
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
            const native=require('./cloud-native-alert-receipt'),intent=msg.value?.nativeReceiptIntent;
            if((process.env.YTMR_WARNING_JOURNAL_POLICY||'disabled')!=='disabled'||!nativeAlertReceipts||!ops.setCloudWarningNative||!verifyOwner()||
               Object.keys(msg.value).length!==2||!Object.hasOwn(msg.value,'nativeReceiptIntent')||!native.validWarningIntent(intent))
              return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Native preference receipt is unavailable or unconfirmed. Do not use a different request.'},verifyOwner()?'cloud_warning':null);
            try{
              data=await ops.setCloudWarningNative(token,intent,verifyOwner);
              if(!verifyOwner())throw Error('Owner access unavailable');
            }catch(e){
              if(e?.code==='NATIVE_WARNING_STALE_BASE'&&!isUnconfirmedMutation(e)&&verifyOwner())
                return send(ws,{type:msg.cmd,request,outcome:'not_admitted_stale_predecessor',data:{nativeReceiptStale:{version:1,scope:roomKey(token),
                  operationId:intent.operationId,at:intent.at,category:intent.category,enabled:intent.enabled,expectedDigest:intent.expectedDigest,
                  expectedRevision:intent.expectedRevision,expectedEnabled:intent.expectedEnabled,mutationDispatched:false,
                  independentAcceptance:false,durableJournalAck:false}},error:'Cloud preference changed. Refresh and choose again.'},verifyOwner()?'cloud_warning':null);
              if(e?.code==='NATIVE_ALERT_RECEIPT_CAPACITY'&&!isUnconfirmedMutation(e)&&verifyOwner())
                return send(ws,{type:msg.cmd,request,outcome:'not_admitted_capacity',data:{nativeReceiptFull:{version:1,scope:roomKey(token),
                  operationId:intent.operationId,at:intent.at,category:intent.category,enabled:intent.enabled,expectedDigest:intent.expectedDigest,
                  expectedRevision:intent.expectedRevision,expectedEnabled:intent.expectedEnabled,limit:native.LIMIT,
                  mutationDispatched:false,independentAcceptance:false,durableJournalAck:false}},
                  error:'Native receipt journal is full. No change was made.'},verifyOwner()?'cloud_warning':null);
              return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Cloud preference save is unconfirmed. Do not retry until verified.'},verifyOwner()?'cloud_warning':null);
            }
          }
          else if(msg.cmd==='ops_mark_read_native'){
            // Separate command: an older relay ignores it rather than
            // interpreting a stable receipt request as ordinary mark-read.
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
            const intent=msg.value?.nativeReceiptIntent;
            if(!nativeAlertReceipts||!ops.markReadNative||!verifyOwner()||
               Object.keys(msg.value).length!==2||!Object.hasOwn(msg.value,'nativeReceiptIntent')||
               !require('./cloud-native-alert-receipt').validIntent(intent))
              return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Native preference receipt is unavailable or unconfirmed. Do not use a different request.'},verifyOwner()?'mark_read':null);
            try{
              data=await ops.markReadNative(token,intent,verifyOwner);
              if(!verifyOwner())throw Error('Owner access unavailable');
            }catch(e){
              // Only the actual guarded preflight can say capacity without
              // mutation. Never interpret an ambiguous transport error as
              // an unadmitted operation or a reason for legacy fallback.
              if(e?.code==='NATIVE_ALERT_RECEIPT_CAPACITY'&&!isUnconfirmedMutation(e)&&verifyOwner())
                return send(ws,{type:msg.cmd,request,outcome:'not_admitted_capacity',data:{nativeReceiptFull:{version:1,scope:roomKey(token),
                  operationId:intent.operationId,readAt:intent.readAt,limit:require('./cloud-native-alert-receipt').LIMIT,
                  mutationDispatched:false,independentAcceptance:false,durableJournalAck:false}},
                  error:'Native receipt journal is full. No change was made.'},verifyOwner()?'mark_read':null);
              return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Cloud preference save is unconfirmed. Do not retry until verified.'},verifyOwner()?'mark_read':null);
            }
          }
          else if(msg.cmd==='ops_mark_read'){
            // Explicit journal intent or required mode has no legacy fallback,
            // including malformed requests, unavailable authority and lost ACK.
            if(ownerAlertJournalRoute.handles(msg.value)){
              const result=await ownerAlertJournalRoute.dispatch(msg.value,{scope:roomKey(token),
                verifyOwner:()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&
                  databaseReady&&databaseRouter?.uncertain()===false});
              return send(ws,{type:msg.cmd,request,...(result.status==='pending_confirmation'||result.status==='requires_conflict_resolution'?
                {outcome:'pending_confirmation',error:'Cloud preference save is unconfirmed. Do not retry until verified.'}:
                {error:result.status==='invalid_request'?'Invalid notification preference.':'Journaled preference save requires verified owner access and durable journal availability.'})});
            }
            data={prefs:await ops.setPreference(token,{readAt:Date.now()})};
          }
          else if(msg.cmd==='ops_push'){
            if(Object.hasOwn(msg.value,'nativeReceiptIntent'))return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Native push intent cannot use the ordinary route.'});
            if(typeof msg.value.enabled!=='boolean')return;
            if(msg.value.enabled&&!subscriptionsFor(token).length)return send(ws,{type:msg.cmd,request,error:'Enable calendar notifications on your owner phone first.'});
            data={prefs:await ops.setPreference(token,{push:msg.value.enabled})};
          }else if(msg.cmd==='ops_notification_pref'){
            if(Object.hasOwn(msg.value,'nativeReceiptIntent'))return send(ws,{type:msg.cmd,request,outcome:'pending_confirmation',error:'Native preference intent cannot use the ordinary route.'});
            const {category,enabled}=msg.value;
            if(!['calendar','documents'].includes(category)||typeof enabled!=='boolean')return send(ws,{type:msg.cmd,request,error:'Invalid notification preference.'});
            data={prefs:await ops.setPreference(token,{[category]:enabled})};
          }else if(msg.cmd==='ops_optimization')data={usage:await system.usage(),features:await ops.breakdown()};
          else if(msg.cmd==='ops_analytics')data={history:await system.history(token),points:await ops.analytics(token)};
          else if(msg.cmd==='ops_report'){
            const cal=calendarCache.diagnostics(token),results=await Promise.allSettled([system.usage(),ops.breakdown(),ops.list(token)]);
            const [usage,features,events]=results.map(r=>r.status==='fulfilled'?r.value:null);
            const version=String(room.version||'');
            data={generatedAt:Date.now(),appBuild:APP_VERSION,uptime:Date.now()-relayStarted,pc:!!room.pc,helper:!!room.agent,pcVersion:room.pc&&/^(?:\d{1,4}(?:\.\d{1,4}){1,3}|[a-f0-9]{8,16})$/.test(version)?version:'',calendar:cal,subscriptions:subscriptionsFor(token).length,usage,features,events:(events||await ops.list(token,true)).slice(0,40),partial:results.some(r=>r.status==='rejected')};
          }else{
            let events,partial=false;try{events=await ops.list(token,msg.cmd==='ops_logs'&&msg.value.live===true);}catch{events=await ops.list(token,true);partial=true;}
            const prefs=ops.preference(token);
            data={events:msg.cmd==='ops_security'?events.filter(e=>e.category==='security'||e.category==='device'):msg.cmd==='ops_overview'?events.filter(e=>e.alert):events,prefs,mode:partial?'partial':ops.mode,subscriptions:subscriptionsFor(token).length};
            if(msg.cmd==='ops_overview'&&nativeAlertReceipts?.available()&&ops.markReadNative&&calendarOwner()&&
               ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady&&databaseRouter?.uncertain()===false)
              data.nativeAlertReceipt={version:1,mode:'native_only',scope:roomKey(token)};
            if(msg.cmd==='ops_overview'&&process.env.YTMR_NATIVE_NOTIFICATION_RECEIPTS==='1'&&calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)){
              const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
              data.nativeNotificationReceipt={version:1,mode:'unavailable',scope:roomKey(token)};
              data.nativePushReceiptSupported=true;
              try{
                if(!verifyOwner()||databaseRouter?.uncertain()!==false||!nativeAlertReceipts?.available()||!ops.setNotificationNative)throw Error('Native base unavailable');
                const base=await ops.nativeWarningBase(token,verifyOwner);
                if(verifyOwner()){
                  data.prefs=base.prefs;
                  data.nativeNotificationReceipt={version:1,mode:'native_only',scope:roomKey(token),expectedDigest:base.expectedDigest,expectedRevision:base.expectedRevision};
                }
              }catch(e){
                if(e?.code==='WITNESS_PRIMARY_UNCONFIRMED'&&verifyOwner()&&databaseRouter?.uncertain()===false)
                  data.nativeNotificationReceipt={version:1,mode:'base_required',scope:roomKey(token)};
              }
            }

          }
          if(msg.cmd==='ops_cloud'&&calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws))
            data.nativeReceiptRuntimeObservation=nativeReceiptRuntime.snapshot(nativeReceiptCapabilities());
          if(msg.cmd==='ops_cloud'&&(process.env.YTMR_WARNING_JOURNAL_POLICY||'disabled')==='disabled'&&
             nativeAlertReceipts&&ops.setCloudWarningNative&&calendarOwner()&&ws.joined===true&&ws.readyState===1&&
             room.phones.has(ws)){
            data.nativeWarningReceipt={version:1,mode:'unavailable',scope:roomKey(token)};
            // An actual guarded preference+revision read, not a cached
            // guess. If unavailable, do not advertise the native command.
            const verifyOwner=()=>calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady;
            try{
              if(!databaseReady||databaseRouter?.uncertain()!==false||!nativeAlertReceipts.available())throw Error('Native base unavailable');
              const base=await ops.nativeWarningBase(token,verifyOwner);
              if(verifyOwner()){
                data.notifications=require('./cloud-monitor').preferences(base.prefs.cloud);
                data.nativeWarningReceipt={version:1,mode:'native_only',scope:roomKey(token),expectedDigest:base.expectedDigest,expectedRevision:base.expectedRevision};
              }
            }catch(e){
              // Only absence of *optional* primary SELECT metadata permits
              // an explicitly labelled old-path action. No unknown fence,
              // disconnected owner, or native pending operation is downgraded.
              if(e?.code==='WITNESS_PRIMARY_UNCONFIRMED'&&verifyOwner()&&databaseRouter?.uncertain()===false)
                data.nativeWarningReceipt={version:1,mode:'ordinary_explicit',scope:roomKey(token)};
            }
          }
          const nativeObservationKind=calendarOwner()&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady?
            msg.cmd==='ops_mark_read_native'?'mark_read':msg.cmd==='ops_cloud_warning_native'?'cloud_warning':
            msg.cmd==='ops_overview'&&data.nativeAlertReceipt?'mark_read_capability':
            msg.cmd==='ops_cloud'&&data.nativeWarningReceipt?'cloud_warning_capability':null:null;
          return send(ws,{type:msg.cmd,request,data},nativeObservationKind);
        }catch(e){
          const uncertain=(['ops_mark_read','ops_push','ops_notification_pref'].includes(msg.cmd)||msg.cmd==='ops_cloud'&&msg.value?.action==='preferences')&&isUnconfirmedMutation(e);
          return send(ws,{type:msg.cmd,request,...(uncertain?{outcome:'pending_confirmation',error:'Cloud preference save is unconfirmed. Do not retry until verified.'}:{error:'Could not load or save system data. Try again.'})});
        }
      }
      if(msg.cmd==='system_history'||msg.cmd==='system_usage'){
        if(viaDevice||!accessCode())return;
        const request=String(msg.value?.request||'');if(!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        if(Date.now()-lastSystemRead<2000)return send(ws,{type:msg.cmd,request,error:'Please wait a moment before checking again.'});
        lastSystemRead=Date.now();
        try{const data=msg.cmd==='system_history'?await system.history(token):await system.usage();return send(ws,{type:msg.cmd,request,data});}catch{return send(ws,{type:msg.cmd,request,error:'Could not load saved system data. Try again.'});}
      }
      if(msg.cmd==='relay_health'||msg.cmd==='device_activity'){
        if(viaDevice)return;
        const request=String(msg.value?.request||'').slice(0,32);
        if(!/^[a-zA-Z0-9_-]{1,32}$/.test(request))return;
        if(msg.cmd==='relay_health'){
          if(Date.now()-lastDiag<3000)return send(ws,{type:'relay_health',request,error:'Please wait a few seconds before checking again.'});
          lastDiag=Date.now();const services=await serviceHealth.probe();const {status:db,latency,provider:dbProvider,source:dbSource}=services.database;
          if(ws.readyState!==1)return;
          const cal=calendarCache.diagnostics(token),snapshot=calendarFor(room,token);
          return send(ws,{type:'relay_health',request,checkedAt:Date.now(),servicesCheckedAt:services.checkedAt,releaseCheckedAt:services.releaseCheckedAt??services.checkedAt,github:services.release,companion:!!room.native,companionFresh:!!room.native&&!!room.nativeState&&Date.now()-room.nativeState.at<150000,companionVersion:room.nativeState?.version||'',appBuild:APP_VERSION,uptime:Date.now()-relayStarted,db,latency,dbProvider,dbSource,pc:!!room.pc,helper:!!room.agent,version:room.pc?room.version||'':'',calendar:{...cal,status:!calendarSecure()?'locked':snapshot.status},subscriptions:subscriptionsFor(token).length,pushStable:!!cloudCalendar||!!process.env.VAPID_PRIVATE_JWK,devices:deviceList(token).length,activityStorage:activity.mode});
        }
        if(Date.now()-lastActivityRead<2000)return send(ws,{type:'device_activity',request,error:'Please wait a moment before refreshing.'});
        lastActivityRead=Date.now();const filter=String(msg.value?.deviceId||'');if(filter&&!/^[0-9a-f]{16}$/.test(filter))return;
        try{const entries=await activity.list(token,filter);return send(ws,{type:'device_activity',request,entries,storage:activity.mode});}catch{return send(ws,{type:'device_activity',request,error:'Could not load saved activity. Try again.'});}
      }
      if (['calendar_get','calendar_push_sub','calendar_push_unsub','calendar_push_test'].includes(msg.cmd)) {
        if(msg.cmd==='calendar_get'){if(calendarReader())send(ws,calendarFor(room,token));return;}
        if (!calendarOwner()) return;
        const registration=msg.cmd==='calendar_push_sub'&&msg.value&&typeof msg.value==='object'?msg.value:null;
        const keys=registration?push.subscriptionKeys(registration.keys):null;
        const u = push.endpoint(registration?registration.endpoint:msg.value);
        if(registration&&!keys)return send(ws,{type:'calendar_push',ok:false,message:'Invalid notification encryption keys.'});
        if (!u) return send(ws,{type:'calendar_push',ok:false,message:'Unsupported push subscription endpoint.'});
        if(msg.cmd==='calendar_push_sub'||msg.cmd==='calendar_push_unsub'){
          try{
            const enable=msg.cmd==='calendar_push_sub';
            const ok=await changeSubscription(token,u.href,enable,keys);
            return send(ws,{type:'calendar_push',ok,message:!ok?'Too many notification devices.':enable?'Notifications enabled.':'Notifications disabled.'});
          }catch{return send(ws,{type:'calendar_push',ok:false,message:'Could not save notification settings. Try again.'});}
        }
        if(calendarSubscriptions.get(u.href)?.roomKey!==roomKey(token)||Date.now()-(room.lastPushTest||0)<10000)return;
        room.lastPushTest=Date.now();
        push.sendPush(u.href,calendarSubscriptions.get(u.href)?.keys,'test').then(status => send(ws,{type:'calendar_push',ok:status>=200&&status<300,message:status>=200&&status<300?'Test notification sent.':'Push delivery rejected.'})).catch(()=>send(ws,{type:'calendar_push',ok:false,message:'Push delivery failed.'}));
        return;
      }
      if (['pair_start','device_list','device_revoke','device_leave','device_access','device_profile'].includes(msg.cmd)) {
        if (msg.cmd === 'device_leave') {
          if(viaDevice){
            const result=await removePairedDevice(room,viaDevice,token);
            if(result==='confirmed'){activity.record(token,viaDevice,'signed_out');log(rid,`paired phone signed itself out: ${who}`);}
            else if(result==='busy')return send(ws,{type:'status',message:'A device update is already in progress.'});
            else return send(ws,{type:'status',message:'Sign-out not confirmed. Reconnect to verify permissions.'});
          }
          return;
        }
        if (viaDevice) return;                     // paired phones cannot manage other phones
        if (msg.cmd === 'device_list') return send(ws, { type: 'devices', list: deviceList(token) });
        if(msg.cmd==='device_profile'){
          if(!calendarOwner())return send(ws,{type:'status',message:'Strong owner and PC codes are required to manage permission profiles.'});
          const m=/^([0-9a-f]{16}):(full|dj|viewer)$/.exec(String(msg.value||''));
          if(!m)return;const [,id,profile]=m,d=devices.get(id);
          if(!d||d.token!==token||!profiles.includes(profile))return;
          if(deviceAccessPending.has(id))return send(ws,{type:'status',message:'A device update is already in progress.'});
          deviceAccessPending.add(id);
          if(devicePermissionUnconfirmed.has(id))devicePermissionUnconfirmed.set(id,Symbol());
          try{
            if(cloudDevices&&await cloudDevices.setProfile(id,profile,token)!==true){quarantineDevicePermission(room,d);return send(ws,{type:'status',message:'Device profile update not confirmed. Paired phone must reconnect to verify permissions.'});}
            if(devices.get(id)!==d)return;
            d.profile=profile;deviceAccessPending.delete(id);saveDevices();activity.record(token,d,'profile_changed');
            for(const p of room.phones)if(p.dev===d)send(p,{type:'device_profile',profile});
            notifyDeviceOwners(room,token);
          }catch{quarantineDevicePermission(room,d);send(ws,{type:'status',message:'Device profile update not confirmed. Paired phone must reconnect to verify permissions.'});}
          finally{deviceAccessPending.delete(id);}
          return;
        }
        if(msg.cmd==='device_access'){
          const m=/^([0-9a-f]{16}):(paused|calendar):(0|1)$/.exec(String(msg.value||''));
          if(!m)return;const [,id,field,flag]=m,d=devices.get(id),enabled=flag==='1';
          if(!d||d.token!==token)return;
          if(field==='calendar'&&enabled&&!calendarSecure())return send(ws,{type:'status',message:'Set strong access and PC codes before sharing the calendar.'});
          if(deviceAccessPending.has(id))return send(ws,{type:'status',message:'A device update is already in progress.'});
          if(!devicePermissionUnconfirmed.has(id)&&(d[field]===true)===enabled)return send(ws,{type:'devices',list:deviceList(token)});
          deviceAccessPending.add(id);
          if(devicePermissionUnconfirmed.has(id))devicePermissionUnconfirmed.set(id,Symbol());
          try{
            if(cloudDevices&&await cloudDevices.setAccess(id,field,enabled,token)!==true){quarantineDevicePermission(room,d);return send(ws,{type:'status',message:'Device access update not confirmed. Paired phone must reconnect to verify permissions.'});}
            if(devices.get(id)!==d)return;
            d[field]=enabled;deviceAccessPending.delete(id);saveDevices();activity.record(token,d,field==='paused'?(enabled?'paused':'resumed'):(enabled?'calendar_allowed':'calendar_denied'));ops.emit(token,field==='paused'?(enabled?'paused':'resumed'):(enabled?'calendar_allowed':'calendar_denied'));
            for(const p of room.phones){if(!p.dev||p.dev.id!==id)continue;
              if(d.paused===true){pauseSocket(p,room);continue;}
              if(field==='calendar'){const allowed=mayReadCalendar(d);send(p,{type:'calendar_access',calendar:allowed});if(allowed)send(p,calendarFor(room,token));}
            }
            log(rid,'paired device '+(field==='paused'?(enabled?'paused':'resumed'):(enabled?'calendar allowed':'calendar denied'))+': '+(d.name||d.id));
            notifyDeviceOwners(room,token);
          }catch{quarantineDevicePermission(room,d);send(ws,{type:'status',message:'Device access update not confirmed. Paired phone must reconnect to verify permissions.'});}
          finally{deviceAccessPending.delete(id);}
          return;
        }
        if (msg.cmd === 'device_revoke') {
          const id = String(msg.value || '');
          const d = devices.get(id);
          if (d && d.token === token) {
            const result=await removePairedDevice(room,d,token,{verifyOwner:()=>authed&&role==='phone'&&!viaDevice&&ws.joined===true&&ws.readyState===1&&room.phones.has(ws)&&databaseReady});
            if(result!=='confirmed')return send(ws,{type:'status',message:result==='busy'?'A device update is already in progress.':'Phone removal not confirmed. Paired phone must reconnect to verify permissions.'});
            activity.record(token,d,'removed');ops.emit(token,'removed');
            log(rid, `paired phone removed by ${who}: ${d.name || id}`);
          }
          return send(ws, { type: 'devices', list: deviceList(token) });
        }
        // pair_start
        const now = Date.now();
        if (now - (room.lastPair || 0) < 3000) return;
        room.lastPair = now;
        if (deviceList(token).length+(pendingPairs.get(token)||0) >= MAX_DEVICES_PER_ROOM) return send(ws, { type: 'status', message: `You can pair up to ${MAX_DEVICES_PER_ROOM} phones. Remove one first.` });
        log(rid, `pairing code created by ${who}`);
        return send(ws, { type: 'pair_code', code: newPairCode(token), ttl: PAIR_TTL_MS / 1000 });
      }
      if (msg.cmd === 'open_music') {
        // Ask the extension to reopen YouTube Music when no tab is connected. At most once per 10 s.
        const now = Date.now();
        if (room.pc || !room.agent || now - room.lastWake < 10000) return receiptReply('not_sent');
        room.lastWake = now;
        if (LOG_COMMANDS) log(rid, `command open_music  from ${who}`);
        receiptReply(send(room.agent, { type: 'wake' })?'forwarded':'not_sent');
        return;
      }
      if (msg.cmd === 'open_site') {
        // Open or switch between YouTube Music and YouTube on the PC (the helper does it). At most once per 2 s.
        const v = String(msg.value);
        const m = /^(swap_)?(ytm|yt)$/.exec(v);
        const now = Date.now();
        if (!m || !room.agent || now - room.lastSite < 2000) return receiptReply('not_sent');
        room.lastSite = now;
        if (LOG_COMMANDS) log(rid, `command open_site ${v}  from ${who}`);
        receiptReply(send(room.agent, { type: 'site', site: m[2], swap: !!m[1] })?'forwarded':'not_sent');
        return;
      }
      if (!ALLOWED_CMDS.has(msg.cmd)) { if (LOG_COMMANDS) log(rid, `unknown command ${clean(msg.cmd, 30)} refused  from ${who}`); return; }
      if(msg.cmd==='activate_sound') {
        if(!room.pc)return send(ws,{type:'status',message:'Open YouTube Music or YouTube on the PC first.'});
        if(Date.now()-(room.lastManualActivation||0)<3000)return send(ws,{type:'status',message:'Please wait a few seconds before retrying.'});
        room.lastManualActivation=Date.now();
      }
      const out = { type: 'cmd', cmd: msg.cmd };
      if (msg.cmd === 'volume' || msg.cmd === 'seek') {
        const v = Number(msg.value);
        if (!Number.isFinite(v)) return;
        out.value = msg.cmd === 'volume' ? Math.min(100, Math.max(0, v)) : Math.max(0, v);
      } else if (msg.cmd === 'search') {
        const q = String(msg.value || '').trim().slice(0, 110);
        if (!q) return;
        out.value = q;
      } else if (msg.cmd === 'play_collection' || msg.cmd === 'collection_next' || msg.cmd === 'collection_end') {
        if (!PLAYLIST_ID_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'open') {
        if (!BROWSE_ID_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'library') {
        if (!LIBRARY_SECTIONS.has(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'health') {
        out.value = msg.value === 'deep' ? 'deep' : 'quick';
      } else if (msg.cmd === 'block_current') {
        out.value = msg.value === 'artist' ? 'artist' : 'song';
      } else if (msg.cmd === 'block_remove') {
        const v = String(msg.value || '');
        if (!/^(song:[A-Za-z0-9_-]{11}|artist:.{1,90})$/s.test(v)) return;
        out.value = text(v, 96);
      } else if (msg.cmd === 'suggest') {
        const q = String(msg.value || '').trim().slice(0, 60);
        if (!q) return;
        out.value = q;
      } else if (msg.cmd === 'radio' || msg.cmd === 'related') {
        if (msg.value !== 'current' && !VIDEO_ID_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'play_video' || msg.cmd === 'play_next' || msg.cmd === 'queue_end' || msg.cmd === 'queue_remove') {
        if (!VIDEO_ID_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'yt_jump' || msg.cmd === 'yt_remove') {
        if (!QUEUE_REF_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'yt_remove_many') {
        if (!QUEUE_MANY_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'yt_move_many') {
        if (!MOVE_MANY_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'queue_restore') {
        if (!RESTORE_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'yt_reorder') {
        if (!QUEUE_MOVE_RE.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'add_to_playlist') {
        // "PLAYLISTID|VIDEOID", or "PLAYLISTID|current" for the song that is playing
        if (!/^[A-Za-z0-9_-]{2,64}\|([A-Za-z0-9_-]{11}|current)$/.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'save_playlist') {
        const name = text(String(msg.value || '').trim(), 60);
        if (!name) return;
        out.value = name;
      } else if (msg.cmd === 'boost') {
        const v = Number(msg.value);
        if (!Number.isFinite(v) || v < 100 || v > 500) return;
        out.value = Math.round(v);
      } else if (msg.cmd === 'artist_radio') {
        if (msg.value !== 'current' && !/^UC[A-Za-z0-9_-]{4,60}$/.test(String(msg.value))) return;
        out.value = String(msg.value);
      } else if (msg.cmd === 'speed') {
        const v = Number(msg.value);
        if (!Number.isFinite(v) || v < 0.25 || v > 2) return;
        out.value = Math.round(v * 100) / 100;
      } else if (msg.cmd === 'skip') {
        const v = Number(msg.value);
        if (!Number.isFinite(v) || Math.abs(v) > 120) return;
        out.value = Math.round(v);
      } else if (msg.cmd === 'sleep') {
        // minutes (1 to 720), 'end' (after this song) or 'off'
        const v = String(msg.value);
        if (v !== 'end' && v !== 'off' && !(/^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 720)) return;
        out.value = v;
      }
      if (out.cmd === 'boost' && room.pc?.readyState===1) room.boost = out.value;      // remembered here and re-sent to every PC tab that connects
      if (TAG_CMDS.has(out.cmd)) out.by = name || device;
      if (LOG_COMMANDS && (process.env.LOG_ALL === '1' || !QUIET_CMDS.has(out.cmd))) {
        log(rid, `command ${out.cmd}${out.value != null && out.value !== '' ? ' ' + clean(out.value) : ''}  from ${who}${room.pc ? '' : '  (PC offline, not delivered)'}`);
      }
      if(viaDevice&&room.pc?.readyState===1){
        const kind=['play','pause','toggle','next','previous','play_video','play_collection','yt_jump','radio','artist_radio','seek','skip'].includes(out.cmd)?'playback':['play_next','queue_end','queue_remove','yt_remove','yt_reorder','yt_remove_many','yt_move_many','queue_clear','queue_restore','collection_next','collection_end'].includes(out.cmd)?'queue':['volume','boost'].includes(out.cmd)?'volume':['save_playlist','add_to_playlist'].includes(out.cmd)?'playlist':'';
        if(kind&&Date.now()-(actionLogged.get(kind)||0)>=30000){actionLogged.set(kind,Date.now());activity.record(token,viaDevice,kind);}
      }
      if(receipt)return remoteProbe(room,ws,receipt,'command',{...out,expiresAt:msg.expiresAt});
      send(room.pc, out);
      return;
    }

    // From here on the sender is the PC.
    if (overLimit(MAX_PC_MSGS_PER_SEC)) return;
    if(msg.type==='command_receipt'||msg.type==='connection_probe_result'){
      const p=remoteReceipts.get(msg.id);
      if(!p||p.pc!==ws||p.room!==room||room.pc!==ws)return;
      if(msg.type==='command_receipt'&&p.kind==='command')p.finish({status:msg.expired===true?'expired':'received'});
      if(msg.type==='connection_probe_result'&&p.kind==='diagnostic')p.finish({tab:msg.pageReady===true?'ready':'page_unavailable',site:msg.site==='yt'?'yt':'ytm',player:msg.player===true});
      return;
    }
    if (msg.type === 'state' && msg.state && typeof msg.state === 'object') {
      if(room.pc!==ws)return;
      const s = msg.state;
      room.lastState = {
        videoId: typeof s.videoId==='string'&&/^[A-Za-z0-9_-]{11}$/.test(s.videoId)?s.videoId:'',
        title: String(s.title || '').slice(0, 300),
        artist: String(s.artist || '').slice(0, 300),
        playing: !!s.playing,
        volume: Number.isFinite(s.volume) ? s.volume : null,
        position: Number.isFinite(s.position) ? s.position : null,
        duration: Number.isFinite(s.duration) ? s.duration : null,
        art: safeHttps(s.art),
        site: s.site === 'yt' ? 'yt' : 'ytm',
        ad: s.ad === 'ad' || s.ad === 'skip' ? s.ad : '',
        boostPending: s.boostPending === true,
        boost: Number.isFinite(s.boost) ? Math.min(500, Math.max(100, Math.round(s.boost))) : 100,
        speed: Number.isFinite(s.speed) ? Math.min(2, Math.max(0.25, s.speed)) : 1,
        like: s.like === 'like' || s.like === 'dislike' ? s.like : '',
        repeat: s.repeat === 'all' || s.repeat === 'one' ? s.repeat : 'none',
        shuffle: typeof s.shuffle === 'boolean' ? s.shuffle : null,
        sleep: Number.isFinite(s.sleep) ? Math.max(-1, Math.min(43200, Math.round(s.sleep))) : null,   // seconds left, -1 = end of song
      };
      room.lastStateObservedAt=Date.now(); // passive diagnostic only
      if(calendarSecure()&&!databaseRouter?.uncertain())listening.observe(roomKey(token),room.lastState);
      room.phones.forEach((p) => send(p, { type: 'state', state: room.lastState }));
    } else if (msg.type === 'status' && typeof msg.message === 'string') {
      const out = { type: 'status', message: msg.message.slice(0, 300) };
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'queue' && Array.isArray(msg.items)) {
      const out = { type: 'queue', items: cleanTracks(msg.items) };
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'ytqueue' && Array.isArray(msg.items)) {
      // YouTube Music's own queue (the songs after the current one).
      const out = { type: 'ytqueue', items: cleanTracks(msg.items, 50) };
      room.lastYtQueue = out;
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'health' && Array.isArray(msg.checks)) {
      const out = { type: 'health', checks: msg.checks.slice(0, 14).map((c) => ({
        name: clean(c && c.name, 40), ok: !!(c && c.ok), detail: clean(c && c.detail, 140) })) };
      const failed = out.checks.filter((c) => !c.ok).map((c) => c.name);
      log(rid, `health check: ${out.checks.length - failed.length}/${out.checks.length} ok${failed.length ? ' (failed: ' + failed.join(', ') + ')' : ''}`);
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'saved') {
      const out = { type: 'saved', ok: !!msg.ok, title: text(msg.title || '', 60), count: Number.isFinite(msg.count) ? Math.min(500, msg.count) : 0, error: msg.ok ? '' : text(msg.error || '', 160) };
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'version' && typeof msg.version === 'string') {
      room.version = clean(msg.version, 20);
      tellPhones(room);
    } else if (msg.type === 'blocklist' && Array.isArray(msg.items)) {
      const out = { type: 'blocklist', items: msg.items.slice(0, 200).filter((b) => b && (b.kind === 'song' || b.kind === 'artist') && typeof b.id === 'string')
        .map((b) => ({ kind: b.kind, id: text(b.id, 90), title: text(b.title || b.id, 120) })) };
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'suggest' && Array.isArray(msg.items)) {
      const out = { type: 'suggest', query: text(msg.query, 60),
        items: msg.items.filter((x) => typeof x === 'string').slice(0, 10).map((x) => text(x, 80)).filter(Boolean) };
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'library' && Array.isArray(msg.items) && LIBRARY_SECTIONS.has(msg.section)) {
      const out = { type: 'library', section: msg.section, items: cleanTracks(msg.items, 60) };
      if (Array.isArray(msg.shelves)) {
        out.shelves = msg.shelves.slice(0, 12).map((sh) => ({ title: text(sh && sh.title, 70), items: cleanTracks((sh && sh.items) || [], 14) }))
          .filter((sh) => sh.title && sh.items.length);
      }
      if (msg.error) out.error = String(msg.error).slice(0, 200);
      room.phones.forEach((p) => send(p, out));
    } else if (msg.type === 'results' && Array.isArray(msg.results)) {
      const out = {
        type: 'results',
        query: String(msg.query || '').slice(0, 120),
        results: cleanTracks(msg.results),
      };
      if (msg.error) out.error = String(msg.error).slice(0, 200);
      room.phones.forEach((p) => send(p, out));
    }
  }));

  ws.on('close', (code) => {
    clearTimeout(authTimer);
    passwordVaultRouter.disconnect(room,ws);
    wakeOwnerRouter.disconnect(ws);
    const peer=room.directPeer;if(peer&&(peer.phone===ws||peer.pc===ws)){room.directPeer=null;send(peer.phone===ws?peer.pc:peer.phone,{type:'direct_close',id:peer.id});}
    const sync=room.aiSyncPending;
    if(sync&&(sync.native===ws||sync.phone===ws)){
      room.aiSyncPending=null;clearTimeout(sync.timer);
      if(sync.native===ws)send(sync.phone,{type:'ai_share',request:sync.request,error:'Windows companion disconnected.'});
    }
    const fp=room.filesPending;if(fp&&(fp.phone===ws||fp.native===ws)){room.filesPending=null;clearTimeout(fp.timer);if(fp.native===ws)send(fp.phone,{type:'pc_files',request:fp.request,error:'Windows companion disconnected.'});}
    const sp=room.settingsPending;
    if(sp&&(sp.caller===ws||sp.agent===ws)){room.settingsPending=null;clearTimeout(sp.timer);if(sp.agent===ws)send(sp.caller,{type:'extension_settings',request:sp.request,error:'Chrome disconnected. Refresh before retrying.'});}
    if (ws.joined) log(rid, `${role === 'pc' ? 'PC' : role === 'agent' ? 'PC helper' : role === 'native' ? 'Windows companion' : 'phone'} disconnected: ${who}${code === 4000 ? ' (replaced by another PC)' : ''}`);
    if (role === 'native') {
      if (room.native === ws) { room.native=null; room.nativeState=null; const p=room.nativePending;room.nativePending=null;if(p){clearTimeout(p.timer);send(p.phone,{type:'native_status',request:p.request,error:'Windows companion disconnected. Refresh before retrying.'});} }
    } else if (role === 'agent') {
      if (room.agent === ws) { const p=room.tabsPending;room.tabsPending=null;if(p){clearTimeout(p.timer);send(p.phone,{type:'chrome_tabs',request:p.request,error:'Chrome helper disconnected.'});}room.calendar=calendarCache.get(token);room.agent=null;room.browserUpdate=null;room.browserUpdateObservedAt=null;room.agentYt=false;room.lastAgent=Date.now();if(!shuttingDown){system.transition(token,'helper',false);ops.conn(token,'helper',false);}tellPhones(room);sendCalendar(room,token); }
    } else if (role === 'pc') {
      if (room.pc === ws) {
        room.pc = null;
        room.lastStateObservedAt = null;
        listening.suspend(roomKey(token));
        if(!shuttingDown){system.transition(token,'pc',false);ops.conn(token,'pc',false);}
        room.lastSeen = Date.now();
        tellPhones(room);
      }
    } else {
      room.phones.delete(ws);
      if(viaDevice&&ws.joined){if(deviceActive(viaDevice)&&code!==1001){viaDevice.lastSeen=Date.now();activity.record(token,viaDevice,'disconnected');}notifyDeviceOwners(room,token);}
    }
    cleanupRoom(token);
  });
}));

// Remind only from fresh DOM snapshots, once per event/device, 10 minutes before it starts.
const calendarTimer = setInterval(() => {
  if(shuttingDown||!databaseReady||databaseRouter?.uncertain())return;
  calendarCache.sweep();
  if (!calendarSecure()) return;
  const now = Date.now();
  for (const [token,room] of rooms) {
    const cal=room.calendar;
    if(!room.agent||!cal||cal.status!=='ok'||now-cal.at>180000)continue;
    for(const [url,sub] of subscriptionsFor(token)){
      if(!ops.categoryEnabled(sub.roomKey,'calendar'))continue;
      for (const [key, at] of sub.sent) if (at < now-86400000) sub.sent.delete(key);
      for (const event of cal.items) {
        if (event.live===false || !Number.isFinite(event.start) || event.start <= now || event.start-now > 600000) continue;
        const key = crypto.createHash('sha256').update(event.title+'|'+event.start).digest('hex');
        if(sub.sent.has(key)||sub.pending.has(key))continue;
        sub.pending.add(key);
        push.sendPush(url,sub.keys,'calendar').then(status=>saveReminderResult(url,sub,key,status)).catch(()=>sub.pending.delete(key));
        break;
      }
    }
  }
}, 30000); calendarTimer.unref();
wss.on('close', () => clearInterval(calendarTimer));
let shuttingDown=false;
let lastOpsFlush=Date.now();const pushedAt=new Map();const alertStart=Date.now();
function dispatchSystemAlerts(){
  if(databaseRouter?.uncertain()||!accessCode())return;
  const now=Date.now();
  for(const [url,sub] of calendarSubscriptions){
    if(!ops.pushEnabled(sub.roomKey))continue;
    const last=pushedAt.get(url)||alertStart;
    if(now-last<300000||!ops.recentAlerts(sub.roomKey,last).length)continue;
    pushedAt.set(url,now);
    push.sendPush(url,sub.keys,'system').then(status=>{if(status===404||status===410)return serializeSubscription(()=>forgetRejectedSubscription(url,sub));}).catch(()=>{});
  }
  for(const url of pushedAt.keys())if(!calendarSubscriptions.has(url))pushedAt.delete(url);
}
const systemTimer=setInterval(()=>{if(shuttingDown||!databaseReady)return;system.observe([...rooms.values()].some(r=>r.pc||r.agent||r.phones.size));ops.tick();dispatchSystemAlerts();if(!databaseRouter?.uncertain()&&Date.now()-lastOpsFlush>=1800000){lastOpsFlush=Date.now();void system.flush();void ops.flush();}},60000);systemTimer.unref();wss.on('close',()=>clearInterval(systemTimer));
const listeningTimer=setInterval(()=>{if(shuttingDown||!databaseReady||databaseRouter?.uncertain())return;void listening.flush();void listening.prune();},60000);listeningTimer.unref();wss.on('close',()=>clearInterval(listeningTimer));
const activityTimer=setInterval(()=>{if(shuttingDown||!databaseReady||databaseRouter?.uncertain())return;void activity.flush();},15000);activityTimer.unref();wss.on('close',()=>clearInterval(activityTimer));

// Heartbeat: drop dead connections, keep proxies from idling us out.
const heartbeat = setInterval(() => {
  if(shuttingDown)return;
  // Existing timer only; no extra traffic, storage, or empty-window logs.
  // Passive evidence of open sessions and known work; never an idle/sleep gate.
  relayTraffic.observeSessions(sampleRoomSessions(rooms.values(),{
    deviceActive,protectedConnectionPresent:degradedPlayback.active(),knownPendingReceipts:remoteReceipts.size,observedAt:Date.now()
  }));
  const traffic=relayTraffic.report();if(traffic)console.log('Relay traffic aggregate:',JSON.stringify(traffic));
  // Only on the existing completed aggregate window; no extra network I/O.
  if(traffic){const versions=sampleClientVersions(rooms.values(),Date.now());if(versions)console.log('Relay client versions:',JSON.stringify(versions));}
  wss.clients.forEach((ws) => {
    if(ws.quietHeartbeat?.())return;
    ws.quietHeartbeat=null;
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    try { ws.pingAt=Date.now();ws.ping(); } catch { /* socket is going away */ }
  });
}, 25000);
heartbeat.unref();
wss.on('close', () => clearInterval(heartbeat));

if (require.main === module) {
  if (!accessCode()) console.warn('WARNING: ACCESS_CODE is not set. Anyone who learns a token can control playback. Set ACCESS_CODE (and PC_CODE) in your host\'s environment settings.');
  else if (accessCode().length < 8) console.warn('WARNING: ACCESS_CODE is short. Use 10 or more characters (letters and numbers are fine).');
  if (accessCode() && !pcCode()) console.warn('Note: PC_CODE is not set, so anyone with a token could take the PC\'s place. Set PC_CODE too.');
  // A bug or a bad client must never take the relay down.
  process.on('uncaughtException', (e) => console.error('uncaughtException:', e));
  process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));

  // Hosts send SIGTERM on every deploy: close cleanly so clients reconnect right away.
  const shutdown = () => {
    if(shuttingDown)return;
    shuttingDown=true;
    // Stop admitting maintenance work, not in-flight database transactions.
    clearTimeout(retryTimer);retryTimer=null;
    for(const timer of [authPruneTimer,pairPruneTimer,calendarTimer,systemTimer,listeningTimer,activityTimer,heartbeat])clearInterval(timer);
    databaseRouter?.stopBackground?.();
    cloudManager.stopBackground();
    // Observe known pending requests before disconnect handlers remove them.
    // These are aggregate diagnostics only: no proof of idle clients or all
    // background work, no new provider operation or shutdown authority.
    const pending=sampleRoomSessions(rooms.values(),{knownPendingReceipts:remoteReceipts.size,protectedConnectionPresent:degradedPlayback.active()});
    console.log('Relay shutdown observed:',JSON.stringify({pending:relayWorkDrain.snapshot(),
      knownPendingRooms:pending.knownPendingRooms,knownPendingReceipts:pending.knownPendingReceipts,protectedConnectionPresent:pending.protectedConnectionPresent}));
    // Close both listeners before the existing best-effort final flush. A
    // socket can be closed while an already-admitted async handler is awaiting
    // a provider. Give those handlers a small bounded part of the existing
    // deadline *before* the flush; do not cancel, retry or claim their durability.
    const httpClosed=new Promise(resolve=>server.close(resolve));
    const wsClosed=closeRelaySockets(wss);
    void Promise.all([httpClosed,wsClosed]).then(async([,socketsClosed])=>{
      const observed=await relayWorkDrain.waitForSettled();
      console.log('Relay shutdown handler drain:',JSON.stringify({socketsClosed,...observed}));
      const canPersist=()=>databaseReady&&!databaseRouter?.uncertain();
      if(canPersist()){
        await Promise.allSettled([calendarCache.flush(),subscriptionTail,activity.flush(),listening.flush()]);
        if(canPersist())await system.stop();
        if(canPersist()){ops.emit(null,'relay_stopped');await ops.flush();}
      }
      process.exit(0);
    }).catch(()=>{/* The bounded process shutdown deadline still applies. */});
    // Existing hard deadline remains final even with a stalled handler.
    setTimeout(()=>{console.warn('Relay shutdown deadline reached:',JSON.stringify({pending:relayWorkDrain.snapshot()}));process.exit(0);},8000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  let adminQualificationStarted=false;
  function maybeRunIsolatedTursoAdmin(){
    // A one-time explicitly authorized administrative qualification is not a
    // startup dependency. Pure-memory legacy and valid explicit-router opt-ins
    // keep their prior bind-time behavior; raw legacy awaits its catalog proof.
    if(shuttingDown||adminQualificationStarted||databaseRouter?.configurationBlocked||
      !(process.env.CLOUD_TURSO_SYNTHETIC_V2_TEST==='1'||process.env.CLOUD_TURSO_SYNTHETIC_V2_REPORT==='1'||process.env.CLOUD_TURSO_CONFIG_V3_TEST==='1'||process.env.CLOUD_TURSO_CONFIG_V3_REPORT==='1'||process.env.CLOUD_TURSO_SIZE_V4_TEST==='1'||process.env.CLOUD_TURSO_SIZE_V4_REPORT==='1'))return;
    adminQualificationStarted=true;
    if(process.env.CLOUD_TURSO_SIZE_V4_TEST==='1'||process.env.CLOUD_TURSO_SIZE_V4_REPORT==='1'){
      void cloudManager.runIsolatedTursoSizeV4().catch(()=>console.warn('Turso isolated v4 size configuration qualification unconfirmed'));
    }else if(process.env.CLOUD_TURSO_CONFIG_V3_TEST==='1'||process.env.CLOUD_TURSO_CONFIG_V3_REPORT==='1'){
      void cloudManager.runIsolatedTursoConfigV3().catch(()=>console.warn('Turso isolated v3 configuration qualification unconfirmed'));
    }else void cloudManager.runIsolatedTursoV2().catch(()=>console.warn('Turso isolated v2 qualification unconfirmed'));
  }
  async function start(){
    let authorityEstablished=false;
    const check=()=>{
      if(shuttingDown)throw Error('Relay startup stopped');
      if(authorityEstablished&&databaseRouter?.uncertain())throw Error('Relay startup authority unconfirmed');
    };
    check();startup.verifying();
    if(databaseRouter){
      await databaseRouter.init();
      authorityEstablished=true;
      check();startup.initializing();
      await cloudManager.prepare();
    }else if(legacyCatalog){
      await legacyCatalog.verify();
      check();startup.initializing();
    }
    check();await initializeLegacyRelayServices({cloudDevices,cloudCalendar,listening,aiShares,companionBackup,activity,system,ops,phoneLayout:primaryLayout},{
      existingDevices:[...devices.values()],
      shouldContinue:()=>{check();return true;},
      onDevices:saved=>{
        devices.clear();for(const d of saved)devices.set(d.id,d);
        console.log('Neon paired-phone persistence ready ('+devices.size+' devices).');
      },
      onCalendar:async()=>{
        await calendarCache.init();
        check();await push.initPersistent(cloudCalendar);
        check();pushKeyId=hashKey(push.publicKey);
        const rows=await cloudCalendar.loadSubscriptions(pushKeyId);
        check();replaceCalendarSubscriptions(calendarSubscriptions,rows,push);
        console.log('Neon calendar cache and notification persistence ready ('+calendarSubscriptions.size+' subscriptions).');
      },
      onOptionalFailure:service=>console.warn(service==='listening'?'Listening statistics unavailable; playback will continue.':'AI document sharing persistence unavailable; other services will continue.')
    });
    check();console.log('System Center 2.0 ready ('+ops.mode+').');
    console.log('System Center ready ('+(cloudQuery?'Neon':'memory')+').');
    console.log('Device activity history ready ('+activity.mode+').');
    // Do not upgrade privilege of ephemeral sockets; clients reauthenticate
    // against the normal recovered relay with fresh challenges.
    degradedPlayback.closeAll();
    databaseReady=true;
    startup.ready();
    databaseRouter?.start();
    cloudManager.start();
    if(legacyCatalog)maybeRunIsolatedTursoAdmin();
    // Optional provider probe must never block startup or expose credentials.
    void cloudProbes.probe().then(result=>console.log('Optional cloud connectivity:',JSON.stringify(result.providers))).catch(()=>console.warn('Optional cloud connectivity unavailable'));
  }
  let lastRecoveryQuotaAt=0,lastRecoveryMeasurementsAt=0,initFlight=false,retryTimer=null;
  const recoveryDemand=createRecoveryDemand();
  async function startWhenReady(attempt=0){
    if(shuttingDown||databaseReady||initFlight)return;
    if(!recoveryDemand.active()){startup.idle();return;}
    initFlight=true;
    try{await start();}
    catch(e){
      if(shuttingDown)return;
      const catalogRouting=legacyCatalog?.status();
      if(!databaseRouter&&!catalogRouting){console.error('Persistent database initialization failed');process.exit(1);}
      databaseReady=false;
      const wait=startup.failed(databaseRouter?.status()||catalogRouting,attempt,cloudManager.recoveryQuota());
      console.warn('Cloud startup blocked; safe retry in',wait,'ms');
      // Read only provider management telemetry, never optional SQL/replication
      // or any authority mutation while cold-start proof is absent.
      if(databaseRouter&&!databaseRouter.configurationBlocked)void cloudManager.refreshRecovery().then(()=>{
        if(shuttingDown)return;
        const quota=cloudManager.recoveryQuota();
        if(quota&&quota.at!==lastRecoveryQuotaAt){lastRecoveryQuotaAt=quota.at;
          console.log('Cloud recovery verified quota:',quota.provider,quota.metric,'used CUh',quota.used,'provider limit CUh',quota.limit??'unknown','published reference CUh',quota.referenceLimit,'reset',quota.resetAt?new Date(quota.resetAt).toISOString():'unknown');}
        // A bounded private operator snapshot of existing scalar telemetry.
        // It does not perform additional provider calls or reveal identities.
        const at=Date.now();
        if(at-lastRecoveryMeasurementsAt>=3600000){
          lastRecoveryMeasurementsAt=at;
          const measurements=cloudManager.recoveryMeasurements();
          console.log('Cloud recovery resource measurements:',JSON.stringify(measurements));
        }
      }).catch(()=>{});
      retryTimer=setTimeout(()=>{retryTimer=null;if(!shuttingDown)void startWhenReady(attempt+1);},wait);
    }finally{initFlight=false;}
  }
  // Bind immediately. Static shell/status are accessible while all account
  // data and WebSocket upgrades remain fenced by verified database readiness.
  // Even legacy single-database installations may not accept sessions until
  // their persistent authorization data has loaded.
  databaseReady=false;
  startup.idle();
  if(databaseRouter)console.log('Protected playback fallback configured:',degradedPlayback.enabled());
  requestInitialization=()=>{
    if(shuttingDown||databaseReady)return;
    recoveryDemand.note();
    if(!retryTimer&&!initFlight)void startWhenReady();
  };
  server.listen(PORT,()=>{
    console.log('YTM remote relay HTTP listening on :'+PORT);
    // Raw legacy defers the explicit opt-in until real demand and a clear
    // catalog; never use the administrative path to wake a legacy database.
    if(!legacyCatalog)maybeRunIsolatedTursoAdmin();
  });
}

module.exports = { server, wss };
