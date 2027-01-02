// YT Music Remote - extension shell.
//
// This is the small part you install once. It downloads the real code (the "payload") from
// YOUR relay's /ota/ folder, checks it, and starts it on music.youtube.com using Chrome's
// userScripts API. To update the remote, change the files in server/public/ota/ and redeploy
// your relay (for example git push); the extension picks the new version up by itself.
//
// Safety rules for the downloaded code:
//   - it only comes from the relay address you typed in settings (https, or localhost);
//   - redirects to other addresses are refused;
//   - every file must match the SHA-256 fingerprint in the relay's manifest and start with the
//     payload marker, so an error page or a half-written file is never run;
//   - it only runs on https://music.youtube.com/*, plus https://www.youtube.com/* if (and only if) you
//     switch that on in the settings and approve Chrome's permission prompt; Calendar scripts
//     have their own optional host permission and run on any Calendar tab;
//   - a bad or unreachable download never replaces the copy that already works.

const SHELL_API = 2;            // payloads that need a newer shell are not installed
const SHELL_BUILD = '2.4.18';    // Must match manifest.version in every new shell release.
const SCRIPT_PREFIX = 'ytmr-';
const YTM = 'https://music.youtube.com/*';
const YT = 'https://www.youtube.com/*';          // optional: regular YouTube, off unless enabled in the settings
let ytOn = false, calendarOn = false;
const CAL = 'https://calendar.google.com/*';
const matchesFor = (f) => f.target === 'calendar' ? (calendarOn ? [CAL] : []) : siteMatches();
const siteMatches = () => (ytOn ? [YTM, YT] : [YTM]);
const CHECK_EVERY_MINUTES = 10;
const MAX_FILE_BYTES = 400000;
const MARKER = '// ytmr-payload';

// ---- helpers ----

const userScriptsReady = () => {
  try { return !!(chrome.userScripts && typeof chrome.userScripts.register === 'function'); } catch { return false; }
};

function relayOrigin(raw, allowHttp) {
  const u = new URL(String(raw || '').trim());
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol === 'http:' && (local || allowHttp)) return u.origin;
  throw new Error('Use an https:// address. (http:// is only accepted for localhost.)');
}

async function getConfig() {
  const c = await chrome.storage.local.get(['relayUrl', 'token', 'allowHttp', 'pcCode', 'youtube', 'calendar']);
  pcCodeNow = c.pcCode || '';
  ytOn = !!c.youtube && await chrome.permissions.contains({ origins: [YT] }).catch(() => false);
  calendarOn = !!c.calendar && await chrome.permissions.contains({ origins: [CAL] }).catch(() => false);
  return { relayUrl: c.relayUrl || '', token: c.token || '', allowHttp: !!c.allowHttp };
}

async function fetchBytes(url, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: ctrl.signal });
    if (!res.ok) throw new Error(`The relay answered HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_FILE_BYTES) throw new Error('File is too large');
    return buf;
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('The relay did not answer in time');
    if (e instanceof TypeError) throw new Error("Can't reach the relay (check the address, or it may be waking up)");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

function validateManifest(m) {
  if (!m || typeof m !== 'object') throw new Error('The relay sent an invalid update manifest');
  if (typeof m.version !== 'string' || !/^[0-9a-f]{6,64}$/.test(m.version)) throw new Error('Invalid payload version');
  if (!Number.isInteger(m.requiresShell) || m.requiresShell < 1) throw new Error('Invalid manifest');
  if (!Array.isArray(m.files) || m.files.length < 1 || m.files.length > 6) throw new Error('Invalid file list');
  const names = new Set();
  for (const f of m.files) {
    if (!f || !/^[A-Za-z0-9_.-]+\.js$/.test(f.name) || names.has(f.name)) throw new Error('Invalid file entry');
    if (f.world !== 'MAIN' && f.world !== 'USER_SCRIPT') throw new Error('Invalid file world');
    if (f.target != null && f.target !== 'calendar' && f.target !== 'music') throw new Error('Invalid payload target');
    if (f.target === 'calendar' && f.world !== 'USER_SCRIPT') throw new Error('Calendar must use an isolated script');
    if (!/^[0-9a-f]{64}$/.test(f.sha256)) throw new Error('Invalid fingerprint');
    names.add(f.name);
  }
}

// The optional PC code (see the README) travels to the page script together with the token.
let pcCodeNow = '';
const cfgKey = (origin, token) => `${origin}|${token}|${pcCodeNow}|${ytOn ? 'yt' : ''}|${calendarOn ? 'cal' : ''}`;

async function saveStatus(patch) {
  const { ota = {} } = await chrome.storage.local.get('ota');
  await chrome.storage.local.set({ ota: { ...ota, ...patch, checkedAt: Date.now() } });
}

// ---- registering the payload with Chrome ----

function codeFor(f, origin, token, version) {
  const prefix = f.target === 'calendar' ? '' : f.world === 'USER_SCRIPT'
    ? `globalThis.__YTMR_CONFIG__=${JSON.stringify({ relay: origin, token, version, pcCode: pcCodeNow })};\n`
    : '';
  return prefix + f.code;
}

// MAIN-world files first, so the page helper exists before the content script asks for it.
const ordered = (files) => Object.entries(files).sort((a, b) => (a[1].world === 'MAIN' ? -1 : 1) - (b[1].world === 'MAIN' ? -1 : 1));

async function registerFiles(origin, token, version, files) {
  await chrome.userScripts.configureWorld({ messaging: true });
  const existing = (await chrome.userScripts.getScripts()).filter((s) => s.id.startsWith(SCRIPT_PREFIX)).map((s) => s.id);
  if (existing.length) await chrome.userScripts.unregister({ ids: existing });
  await chrome.userScripts.register(ordered(files).filter(([, f]) => matchesFor(f).length).map(([name, f]) => ({
    id: SCRIPT_PREFIX + name,
    matches: matchesFor(f),
    js: [{ code: codeFor(f, origin, token, version) }],
    runAt: 'document_idle',
    world: f.world,
  })));
}

// Tabs that are already open get the new code straight away. The new copy tells the old one
// to stop, so nothing runs twice and the page does not need to be reloaded.
async function applyToOpenTabs(origin, token, version, files) {
  const tabs = await chrome.tabs.query({ url: [...siteMatches(), ...(calendarOn ? [CAL] : [])] });
  if (!tabs.length) return true;
  if (typeof chrome.userScripts.execute !== 'function') return false;
  let ok = true;
  for (const tab of tabs) {
    for (const [, f] of ordered(files)) {
      if (!matchesFor(f).some(p => (tab.url || '').startsWith(p.slice(0, -1)))) continue;
      try {
        await chrome.userScripts.execute({
          target: { tabId: tab.id },
          world: f.world,
          js: [{ code: codeFor(f, origin, token, version) }],
          injectImmediately: true,
        });
      } catch { ok = false; }
    }
  }
  return ok;
}

// After a browser restart, or if the token changed: make sure what Chrome has registered
// matches the saved copy and current settings.
async function ensureRegistered() {
  if (!userScriptsReady()) return;
  const { ota } = await chrome.storage.local.get('ota');
  if (!ota || !ota.files) return;
  const cfg = await getConfig();
  let origin;
  try { origin = relayOrigin(cfg.relayUrl, cfg.allowHttp); } catch { return; }
  const have = new Set((await chrome.userScripts.getScripts()).map((s) => s.id));
  const wanted = Object.entries(ota.files).filter(([, f]) => matchesFor(f).length).map(([n]) => SCRIPT_PREFIX + n);
  if (ota.cfgKey === cfgKey(origin, cfg.token) && wanted.every((id) => have.has(id))) return;
  await registerFiles(origin, cfg.token, ota.version, ota.files);
  await chrome.storage.local.set({ ota: { ...ota, cfgKey: cfgKey(origin, cfg.token) } });
}

// ---- the update check ----

let running = null;
let rerun = false;

function checkForUpdate(opts) {
  if (running) { rerun = rerun || !!(opts && opts.force); return running; }
  running = doUpdate(opts || {})
    .catch((e) => saveStatus({ state: 'rejected', error: String((e && e.message) || e) }).then(summary))
    .finally(async () => {
      running = null;
      void sendCaps();
      if (rerun) { rerun = false; checkForUpdate({ force: true }); }
    });
  return running;
}

async function doUpdate({ force = false }) {
  const cfg = await getConfig();
  if (!cfg.relayUrl || !cfg.token) { await saveStatus({ state: 'not-configured', error: '' }); return summary(); }

  let origin;
  try { origin = relayOrigin(cfg.relayUrl, cfg.allowHttp); } catch (e) {
    await saveStatus({ state: 'bad-relay', error: e.message });
    return summary();
  }
  if (!userScriptsReady()) { await saveStatus({ state: 'userscripts-disabled', error: '' }); return summary(); }

  const { ota = {} } = await chrome.storage.local.get('ota');

  // 1. Ask the relay what the current payload is.
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(await fetchBytes(`${origin}/ota/manifest.json`)));
    validateManifest(manifest);
  } catch (e) {
    await ensureRegistered().catch(() => {});
getConfig().then(ensureAgent).catch(() => {});
    await saveStatus({ state: ota.version ? 'offline' : 'fetch-failed', error: e.message });
    return summary();
  }

  if (manifest.requiresShell > SHELL_API) {
    await ensureRegistered().catch(() => {});
    await saveStatus({ state: 'needs-shell', latest: manifest.version, error: '' });
    return summary();
  }

  const key = cfgKey(origin, cfg.token);
  if (!force && ota.version === manifest.version && ota.cfgKey === key) {
    await ensureRegistered().catch(() => {});
    await saveStatus({ state: 'ok', latest: manifest.version, error: '' });
    return summary();
  }

  // 2. Download every file and check it.
  const files = {};
  try {
    for (const f of manifest.files) {
      const buf = await fetchBytes(`${origin}/ota/${f.name}`);
      if (hex(await crypto.subtle.digest('SHA-256', buf)) !== f.sha256) throw new Error(`${f.name} does not match its fingerprint`);
      const code = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      if (!code.startsWith(MARKER)) throw new Error(`${f.name} is not a YT Music Remote payload file`);
      files[f.name] = { world: f.world, target: f.target || 'music', sha256: f.sha256, code };
    }
  } catch (e) {
    // Keep whatever already works.
    await ensureRegistered().catch(() => {});
    await saveStatus({ state: 'rejected', error: `Update refused: ${e.message}`, latest: manifest.version });
    return summary();
  }

  // 3. Start it.
  try {
    await registerFiles(origin, cfg.token, manifest.version, files);
  } catch (e) {
    // Registration can remove old scripts before failing. Restore only the prior cached
    // payload for this exact configuration, verified against its saved fingerprints.
    let restored=false;
    if(ota.version&&ota.files&&ota.cfgKey===key){
      try{
        for(const f of Object.values(ota.files)){
          if(typeof f.code!=='string'||!f.code.startsWith(MARKER)||hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(f.code)))!==f.sha256)throw Error('Invalid cached file');
        }
        await registerFiles(origin,cfg.token,ota.version,ota.files);restored=true;
      }catch{}
    }
    await saveStatus({ state: restored?'restored':'rejected', latest:manifest.version,error:restored?'Registration failed; previous payload restored.':'Registration failed; previous payload could not be restored.' });
    return summary();
  }
  const applied = await applyToOpenTabs(origin, cfg.token, manifest.version, files);
  await chrome.storage.local.set({
    ota: {
      version: manifest.version, latest: manifest.version, files, cfgKey: key,
      installedAt: Date.now(), checkedAt: Date.now(), state: 'ok', error: '', reloadNeeded: !applied,
    },
  });
  return summary();
}

async function summary() {
  const { ota = {}, pcStatus = null } = await chrome.storage.local.get(['ota', 'pcStatus']);
  const { files, ...rest } = ota;
  return {
    ...rest,
    pcStatus,
    shellApi: SHELL_API,
    shellBuild: SHELL_BUILD,
    manifestVersion: chrome.runtime.getManifest().version,
    userScriptsReady: userScriptsReady(),
    canApplyLive: userScriptsReady() && typeof chrome.userScripts.execute === 'function',
    extensionId: chrome.runtime.id,
  };
}

// ---- wake-up helper ----
// While no YouTube Music tab is open, keep one small connection to the relay (role "agent", same
// PC code as the tab). If your phone asks, it opens music.youtube.com. It can do nothing else:
// the address is fixed here and the relay sends no other instructions to it.
let agentWs = null, agentAuthed = false;
let calendarCache=null, calendarScope='', agentScope='', calendarWork=Promise.resolve();
const calendarTabs=new Map();
const CAL_TTL=14*86400000;
const CAL_ROUTINE_RESEND_MS=5*60000;
let lastCalendarPublish=null;
function calendarQueue(fn){const p=calendarWork.then(fn);calendarWork=p.catch(()=>{});return p;}
async function loadCalendarCache(cfg,origin){
  const scope=origin+'|'+cfg.token;
  if(calendarScope!==scope){
    calendarScope=scope;calendarTabs.clear();
    const {calendarCacheV2}=await chrome.storage.local.get('calendarCacheV2');
    calendarCache=calendarCacheV2?.scope===scope?calendarCacheV2:null;
  }
  if(calendarCache&&Date.now()-calendarCache.at>=CAL_TTL)calendarCache=null;
}
function publishCalendar(routine=false){
  if(!agentAuthed||!agentWs||agentWs.readyState!==1||calendarScope!==agentScope)return;
  const now=Date.now();
  for(const [id,t] of calendarTabs)if(now-t.at>=180000)calendarTabs.delete(id);
  const live=new Set([...calendarTabs.values()].filter(t=>t.status==='ok').flatMap(t=>t.keys));
  let data;
  if(!calendarOn)data={status:'disabled',items:[]};
  else if(calendarCache&&now-calendarCache.at<CAL_TTL)data={status:[...calendarTabs.values()].some(t=>t.status==='ok')?'ok':'cached',at:calendarCache.at,emptyConfirmed:calendarCache.emptyConfirmed===true,items:calendarCache.items.map(x=>({title:x.title,date:x.date,start:x.start,end:x.end??null,time:x.time,allDay:x.allDay,live:live.has(x.key)&&now-x.seenAt<180000}))};
  else data={status:[...calendarTabs.values()].some(t=>t.status==='unsupported')?'unsupported':'offline',items:[]};
  const ws=agentWs,scope=agentScope;
  let frame;try{frame=JSON.stringify({type:'calendar_snapshot',...data});}catch{lastCalendarPublish=null;return;}
  // Coalesce only routine identical snapshots; a periodic retry bounds
  // delivery ambiguity. Explicit sync, changes and deletion notices retain
  // their existing cadence. Never infer idle or skip a heartbeat here.
  if(data.status==='disabled')lastCalendarPublish=null;
  else if(routine===true&&lastCalendarPublish?.ws===ws&&lastCalendarPublish.scope===scope&&
    lastCalendarPublish.frame===frame&&now>=lastCalendarPublish.at&&now-lastCalendarPublish.at<CAL_ROUTINE_RESEND_MS)return;
  try{
    ws.send(frame);
    if(data.status!=='disabled')lastCalendarPublish={ws,scope,frame,at:now};
  }catch{lastCalendarPublish=null;}
}
async function saveCalendarTab(tabId,source,msg){
  const cfg=await getConfig();if(!calendarOn||!cfg.token)return false;
  await loadCalendarCache(cfg,relayOrigin(cfg.relayUrl,cfg.allowHttp));
  const now=Date.now();
  if(msg.status!=='ok'){calendarTabs.set(tabId,{at:now,status:'unsupported',keys:[]});return true;}
  const items=(Array.isArray(msg.items)?msg.items:[]).slice(0,80).filter(x=>x&&typeof x.title==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&Number.isFinite(Date.parse(x.date))).map(x=>{
    const title=x.title.slice(0,160),start=Number.isFinite(x.start)?x.start:null,time=String(x.time||'').slice(0,50);
    const end=Number.isFinite(x.end)&&start!==null&&x.end>start&&x.end-start<=7*86400000?x.end:null;
    return {title,date:x.date,start,end,time,allDay:x.allDay===true,source,seenAt:now,key:source+'|'+x.date+'|'+title+'|'+(start??time)};
  });
  // Closing or navigating a tab can briefly expose an empty DOM. Require two
  // matching empty scans separated by time before deleting previously observed dates.
  const prior=calendarTabs.get(tabId);
  const emptySig=JSON.stringify((Array.isArray(msg.days)?msg.days:[]).slice(0,62).sort());
  if(!items.length&&calendarCache?.items?.length&&(!prior?.emptySince||prior.emptySig!==emptySig||now-prior.emptySince<15000)){
    calendarTabs.set(tabId,{at:now,status:'unsupported',keys:[],emptySig,emptySince:prior?.emptySig===emptySig&&prior.emptySince?prior.emptySince:now});return true;
  }
  const days=new Set(items.map(x=>x.date));
  for(const d of (Array.isArray(msg.days)?msg.days:[]).slice(0,62))if(typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d)))days.add(d);
  const merged=new Map((calendarCache?.items||[]).filter(x=>!(x.source===source&&days.has(x.date))&&now-x.seenAt<CAL_TTL).map(x=>[x.key,x]));
  for(const x of items){const old=calendarCache?.items?.find(y=>y.key===x.key);if(x.end===null&&old?.end>x.start)x.end=old.end;merged.set(x.key,x);}
  const all=[...merged.values()].filter(x=>Date.parse(x.date)>=now-8*86400000&&Date.parse(x.date)<=now+61*86400000).sort((a,b)=>a.date.localeCompare(b.date)||(a.start??0)-(b.start??0)).slice(0,80);
  calendarTabs.set(tabId,{at:now,status:'ok',keys:items.map(x=>x.key),confirmed:items.length>0||days.size>0});
  calendarCache={scope:calendarScope,at:now,items:all,emptyConfirmed:all.length===0&&days.size>0};
  await chrome.storage.local.set({calendarCacheV2:calendarCache});return true;
}
async function clearCalendarCache(){calendarTabs.clear();calendarCache=null;await chrome.storage.local.remove('calendarCacheV2');publishCalendar();}
let agentPing = null;
let agentRetry = null;
let agentDelay = 3000;
let agentGeneration = 0;
// Session-only, credential-free deadline survives MV3 worker suspension.
// Serialize storage with explicit preference changes; never prolong a
// cooldown on startup or on unrelated minute alarms.
const AGENT_AUTH_COOLDOWN = 10 * 60 * 1000;
const AGENT_AUTH_DEADLINE = 'agentAuthRetryUntilV1';
let agentAuthWork = Promise.resolve(), agentAuthIgnoreStored = false;
function agentAuthSession(action, deadline, strict = false) {
  // A local setting change or authenticated connection invalidates the
  // old deadline in this worker even if session storage removal fails.
  if (action === 'clear') agentAuthIgnoreStored = true;
  if (action === 'set') agentAuthIgnoreStored = false;
  const next = agentAuthWork.then(async () => {
    const session = chrome.storage.session;
    if (!session) return strict?null:0;
    if (action === 'clear') { await session.remove(AGENT_AUTH_DEADLINE); return 0; }
    if (action === 'set') { await session.set({[AGENT_AUTH_DEADLINE]:deadline}); return 0; }
    if (agentAuthIgnoreStored) return 0;
    const result = await session.get(AGENT_AUTH_DEADLINE);
    const until = result?.[AGENT_AUTH_DEADLINE], at = Date.now();
    // Ordinary direct reconnect keeps its established fallback behavior.
    // A future independent wake may not infer cleared auth cooldown from
    // unavailable, malformed or clock-inconsistent session storage.
    if(strict&&(!result||typeof result!=='object'||Array.isArray(result)||!Number.isSafeInteger(at)||at<0||
      (Object.hasOwn(result,AGENT_AUTH_DEADLINE)&&(!Number.isSafeInteger(until)||until<0||until>at+AGENT_AUTH_COOLDOWN))))return null;
    return Number.isSafeInteger(until) && until > at && until <= at + AGENT_AUTH_COOLDOWN ? until : 0;
  }).catch(() => strict?null:0);
  agentAuthWork = next;
  return next;
}
function scheduleAgentRetry(wait) {
  const retry = setTimeout(() => {
    if (agentRetry !== retry) return;
    agentRetry = null;
    return ensureAgent().catch(() => {});
  }, wait);
  agentRetry = retry;
}

function stopAgent() {
  ++agentGeneration;
  void agentAuthSession('clear');
  lastCalendarPublish=null;
  agentAuthed = false;
  clearInterval(agentPing); agentPing = null;
  clearTimeout(agentRetry); agentRetry = null;
  if (agentWs) { const w = agentWs; agentWs = null; try { w.close(); } catch {} }
  vaultPairCancel();
}

// Chrome can put a YouTube Music tab to sleep (discard it, or freeze it) when it has been in the
// background for a while. Ask Chrome not to discard it on its own, every time we see one.
async function pinTabs() {
  const tabs = await chrome.tabs.query({ url: YTM }).catch(() => []);
  for (const t of tabs) {
    if (t.autoDiscardable !== false) chrome.tabs.update(t.id, { autoDiscardable: false }).catch(() => {});
  }
}

// The phone asked for YouTube Music. No tab: open one. A discarded tab: reload it (it has no live
// state left anyway). A tab that is asleep but still loaded: bring it to the front for a moment
// and put you back where you were, which wakes it without losing the page.
async function openMusicTab() {
  const tabs = await chrome.tabs.query({ url: YTM }).catch(() => []);
  if (!tabs.length) {
    const url = 'https://music.youtube.com/';
    try { await chrome.tabs.create({ url, active: false }); }
    catch { await chrome.windows.create({ url, focused: false }).catch(() => {}); }
    return;
  }
  const t = tabs[0];
  if (t.discarded) { await chrome.tabs.reload(t.id).catch(() => {}); return; }
  if (t.active) return;
  const [was] = await chrome.tabs.query({ active: true, windowId: t.windowId }).catch(() => []);
  await chrome.tabs.update(t.id, { active: true }).catch(() => {});
  setTimeout(() => { if (was && was.id !== t.id) chrome.tabs.update(was.id, { active: true }).catch(() => {}); }, 1200);
}

// The phone asked to open or switch the site. "swap" replaces the other site: its tab is reused
// (same window and position, so a full-screen browser on a TV stays full-screen) or closed.
// Tabs opened here are marked so their script connects to the relay at once instead of waiting.
const claimTabs = new Map();   // tab id -> expiry
const SITE_URL = { ytm: 'https://music.youtube.com/', yt: 'https://www.youtube.com/' };
async function openSite(site, swap) {
  if (site !== 'ytm' && site !== 'yt') return;
  await getConfig().catch(() => {});                     // refreshes ytOn
  if (site === 'yt' && !ytOn) return;                    // regular YouTube is off in the settings
  const url = SITE_URL[site];
  const mine = await chrome.tabs.query({ url: site === 'ytm' ? YTM : YT }).catch(() => []);
  const others = swap ? await chrome.tabs.query({ url: site === 'ytm' ? YT : YTM }).catch(() => []) : [];
  const claim = (id) => claimTabs.set(id, Date.now() + 60000);
  let target = mine[0];
  if (target) {
    if (target.discarded) await chrome.tabs.reload(target.id).catch(() => {});
  } else if (others.length) {
    target = others.shift();
    await chrome.tabs.update(target.id, { url }).catch(() => {});
  } else {
    // Selecting a tab is independent of OS window focus. A missing window
    // should be created without stealing focus.
    try { target = await chrome.tabs.create({ url, active: true }); }
    catch { const w = await chrome.windows.create({ url, focused: false }).catch(() => null); target = w && w.tabs && w.tabs[0]; }
  }
  if (target) {
    claim(target.id);
    await chrome.tabs.update(target.id, { active: true }).catch(() => {});
    // Never explicitly focus the Chrome window for a playback command.
  }
  if (swap) for (const t of others) chrome.tabs.remove(t.id).catch(() => {});
}
async function sendCaps() {
  const ws=agentWs,scope=agentScope;
  if(!ws||!agentAuthed||ws.readyState!==1)return;
  try{
    const cfg=await getConfig(),origin=relayOrigin(cfg.relayUrl,cfg.allowHttp);
    const {ota={}}=await chrome.storage.local.get('ota');
    if(ws!==agentWs||scope!==origin+'|'+cfg.token||!agentAuthed||ws.readyState!==1)return;
    const valid=ota.cfgKey===cfgKey(origin,cfg.token);
    ws.send(JSON.stringify({type:'caps',yt:ytOn,shellBuild:SHELL_BUILD,shellApi:SHELL_API,otaVersion:valid?ota.version:null,otaState:valid?ota.state:'not-configured',reloadNeeded:valid&&ota.reloadNeeded===true,userScriptsReady:userScriptsReady()}));
  }catch{}
}

// Browser tab management is explicitly opted in for the configured trusted HTTPS relay.
function ordinaryRemoteTab(t) {
  if (!t || t.incognito || !Number.isInteger(t.id) || typeof t.url !== 'string') return false;
  try { const u=new URL(t.url);return ['https:','http:'].includes(u.protocol); } catch { return false; }
}
// Normal web navigation only: no browser/internal/file URLs, credentials, or injected script.
function remoteWebUrl(value) {
  if(typeof value!=='string'||value.length>512||!/^[\x21-\x7e]+$/.test(value))return null;
  try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&u.hostname&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
function ordinaryClosedTab(t){
  return !!t&&t.incognito===false&&typeof t.sessionId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(t.sessionId)&&!!remoteWebUrl(t.url);
}
async function remoteTabsRequest(ws,m,origin,guarded) {
  if (!guarded || !origin.startsWith('https://') || ws !== agentWs || !agentAuthed || !/^[0-9a-f]{32}$/.test(m.id || '')) return;
  const respond=(data)=>{if(ws===agentWs&&agentAuthed&&ws.readyState===1)ws.send(JSON.stringify({type:'chrome_tabs_result',id:m.id,...data}));};
  const allowed=async(extra=false)=>{
    const c=await chrome.storage.local.get(['remoteTabs','remoteTabsOrigin','remoteBrowserTools','remoteBrowserScope','relayUrl','token','allowHttp']);
    let current;try{current=relayOrigin(c.relayUrl,c.allowHttp);}catch{return false;}
    return ws===agentWs&&agentAuthed&&c.remoteTabs===true&&c.remoteTabsOrigin===origin&&current===origin&&agentScope===origin+'|'+c.token&&await chrome.permissions.contains({permissions:['tabs']})&&
      (!extra||(c.remoteBrowserTools===true&&c.remoteBrowserScope===agentScope&&await chrome.permissions.contains({permissions:['sessions','management']})));
  };
  const recent=async()=> (await chrome.sessions.getRecentlyClosed({maxResults:25})).map(s=>s.tab).filter(ordinaryClosedTab);
  const advanced=['mute','unmute','navigate','recent','restore','extensions'].includes(m.action);
  try {
    if(!await allowed(advanced))return respond({ok:false,error:advanced?'Enable Advanced browser tools locally in extension settings.':'Enable remote tabs in the extension settings and approve Chrome tab access.'});
    if(m.action==='calendar_sync'){
      // The fixed Calendar destination is not a general navigation privilege.
      const calendarAllowed=async()=>await allowed()&&
        (await chrome.storage.local.get('calendar')).calendar===true&&
        await chrome.permissions.contains({origins:[CAL]});
      if(!await calendarAllowed())return respond({ok:false,error:'Enable Calendar and its site permission in Chrome settings.'});
      const windows=(await chrome.windows.getAll({windowTypes:['normal']})).filter(w=>w.incognito===false&&Number.isInteger(w.id));
      const ids=new Set(windows.map(w=>w.id));
      const tabs=(await chrome.tabs.query({url:CAL})).filter(t=>t.incognito===false&&ids.has(t.windowId)&&Number.isInteger(t.id)&&/^https:\/\/calendar\.google\.com\/calendar\//.test(t.url||''));
      const existing=tabs.find(t=>/\/(week|day|month|customday|schedule|agenda)(\/|$)/.test(new URL(t.url).pathname));
      if(!await calendarAllowed())return respond({ok:false,error:'Calendar access is disabled.'});
      const started=Date.now();
      let tab=existing;
      if(!tab){
        const target=windows.find(w=>w.focused)||windows[0];
        const url='https://calendar.google.com/calendar/u/0/r/schedule';
        if(target)tab=await chrome.tabs.create({windowId:target.id,url,active:false});
        else {const w=await chrome.windows.create({url,incognito:false,type:'normal',focused:false});tab=w.tabs?.[0];}
      }
      if(!Number.isInteger(tab?.id))return respond({ok:false,error:'Calendar tab could not be opened.'});
      // A tab opening is not a sync. Wait for a fresh accepted scrape from that tab.
      for(let attempt=0;attempt<50;attempt++){
        if(!await calendarAllowed())return respond({ok:false,error:'Calendar access or connection changed.'});
        const scan=calendarTabs.get(tab.id);
        if(scan?.status==='ok'&&scan.confirmed===true&&scan.at>=started)return respond({ok:true,synced:true,reused:!!existing});
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
      return respond({ok:false,error:'Calendar opened, but no fresh events were confirmed. Check sign-in, Calendar view or user scripts.'});
    }
    if(!['list','activate','close','mute','unmute','navigate','recent','restore','extensions'].includes(m.action))return respond({ok:false,error:'Unsupported tab action.'});
    if(m.action==='extensions'){
      const items=(await chrome.management.getAll()).filter(x=>x.type==='extension');
      if(!await allowed(true))return respond({ok:false,error:'Advanced browser tools disabled.'});
      return respond({ok:true,extensions:items.slice(0,80).map(x=>({name:String(x.name||'Extension').slice(0,100),version:String(x.version||'').slice(0,32),enabled:x.enabled===true})),total:items.length});
    }
    if(m.action==='recent'||m.action==='restore'){
      let items=await recent();
      if(m.action==='restore'){
        if(typeof m.sessionId!=='string'||!items.some(t=>t.sessionId===m.sessionId)||!await allowed(true))return respond({ok:false,error:'Recently closed tab no longer available.'});
        // Chrome's sessions API cannot restore without activation. Restore the
        // previous minimized state when all normal browser windows were minimized.
        const before=(await chrome.windows.getAll({windowTypes:['normal']})).filter(w=>!w.incognito);
        const restored=await chrome.sessions.restore(m.sessionId);
        const id=restored?.tab?.windowId??restored?.window?.id;
        if(Number.isInteger(id)&&(before.some(w=>w.id===id&&w.state==='minimized')||
            (before.length>0&&before.every(w=>w.state==='minimized')))){
          await chrome.windows.update(id,{state:'minimized'});
        }
        items=await recent();
      }
      if(!await allowed(true))return respond({ok:false,error:'Advanced browser tools disabled.'});
      return respond({ok:true,recent:items.map(t=>({sessionId:t.sessionId,title:String(t.title||'Web tab').slice(0,120)})),total:items.length});
    }
    if(m.action==='navigate'){
      const url=remoteWebUrl(m.url);
      if(!url)return respond({ok:false,error:'Enter a normal HTTP or HTTPS URL without credentials.'});
      const windows=(await chrome.windows.getAll({windowTypes:['normal']})).filter(w=>!w.incognito&&Number.isInteger(w.id));
      const target=windows.find(w=>w.focused)||windows[0];
      if(!await allowed(true))return respond({ok:false,error:'Advanced browser tools disabled.'});
      if(target)await chrome.tabs.create({windowId:target.id,url,active:target.state!=='minimized'});
      else await chrome.windows.create({url,incognito:false,type:'normal',focused:false});
    }else if(m.action!=='list'){
      if(!Number.isSafeInteger(m.tabId)||m.tabId<0)return respond({ok:false,error:'Invalid tab.'});
      const t=await chrome.tabs.get(m.tabId);
      if(!ordinaryRemoteTab(t)||!await allowed(advanced))return respond({ok:false,error:'This tab is not available for remote control.'});
      if(m.action==='activate'){
        const windows=await chrome.windows.getAll({windowTypes:['normal']});
        const window=windows.find(w=>w.id===t.windowId&&!w.incognito);
        await chrome.tabs.update(t.id,{active:true});
        if(window&&window.state!=='minimized')await chrome.windows.update(t.windowId,{focused:true});
      }
      else if(m.action==='mute'||m.action==='unmute')await chrome.tabs.update(t.id,{muted:m.action==='mute'});
      else await chrome.tabs.remove(t.id);
    }
    const tabs=(await chrome.tabs.query({})).filter(ordinaryRemoteTab);
    const tools=await allowed(true);
    if(!await allowed(advanced))return respond({ok:false,error:'Remote tabs disabled.'});
    respond({ok:true,advanced:tools,total:tabs.length,tabs:tabs.slice(0,60).map(t=>({id:t.id,title:String(t.title||'Web tab').slice(0,120),active:!!t.active,audible:!!t.audible,muted:t.mutedInfo?.muted===true,windowId:t.windowId}))});
  }catch{respond({ok:false,error:'Chrome could not complete the browser request. Refresh the list.'});}
}
// Remote preferences are a narrow allowlist, separate from browser privileges and credentials.
const preferenceKeys=['reloadShellAtStartup','calendar','youtube','sound'];
const preferencePermissions={calendar:{origins:[CAL]},youtube:{origins:[YT]},sound:{permissions:['debugger']}};
let preferenceWork=Promise.resolve();
async function remotePreferenceRequest(ws,m,origin,guarded){
  if(!guarded||!origin.startsWith('https://')||ws!==agentWs||!agentAuthed||!/^[0-9a-f]{32}$/.test(m.id||''))return;
  const respond=data=>{if(ws===agentWs&&agentAuthed&&ws.readyState===1)ws.send(JSON.stringify({type:'extension_settings_result',id:m.id,...data}));};
  const get=()=>chrome.storage.local.get([...preferenceKeys,'agent','remoteTabs','remoteTabsOrigin','remoteBrowserTools','remoteBrowserScope','remoteSettings','remoteSettingsScope','remoteSettingsBackup','relayUrl','token','pcCode','allowHttp']);
  const allowed=c=>ws===agentWs&&agentAuthed&&ws.readyState===1&&c.remoteSettings===true&&c.remoteSettingsScope===agentScope&&agentScope===origin+'|'+c.token&&c.relayUrl===origin&&typeof c.pcCode==='string'&&c.pcCode.length>=8;
  async function snapshot(c){
    const permissions={};
    for(const k of preferenceKeys)permissions[k]=!preferencePermissions[k]||await chrome.permissions.contains(preferencePermissions[k]).catch(()=>false);
    return {values:Object.fromEntries(preferenceKeys.map(k=>[k,c[k]===true])),permissions,agent:c.agent!==false,remoteTabs:c.remoteTabs===true&&c.remoteTabsOrigin===origin&&await chrome.permissions.contains({permissions:['tabs']}).catch(()=>false),remoteBrowserTools:c.remoteBrowserTools===true&&c.remoteBrowserScope===agentScope&&await chrome.permissions.contains({permissions:['sessions','management']}).catch(()=>false),backup:c.remoteSettingsBackup?.scope===agentScope};
  }
  try{
    let c=await get();
    if(!allowed(c))return respond({ok:false,error:'Enable Remote settings locally in the extension first.'});
    const before=await snapshot(c);
    if(m.action==='get')return respond({ok:true,settings:before});
    if(m.action==='check'){await checkForUpdate({force:false});c=await get();if(!allowed(c))return;return respond({ok:true,settings:await snapshot(c)});}
    if(m.action==='reload'){respond({ok:true,settings:before});setTimeout(async()=>{if(allowed(await get()))chrome.runtime.reload();},500);return;}
    let patch;
    if(m.action==='set'&&preferenceKeys.includes(m.key)&&typeof m.value==='boolean')patch={[m.key]:m.value};
    else if(m.action==='restore'&&c.remoteSettingsBackup?.scope===agentScope){
      const v=c.remoteSettingsBackup.values;
      if(!v||!preferenceKeys.every(k=>typeof v[k]==='boolean'))return respond({ok:false,error:'No valid preferences backup.'});
      patch=Object.fromEntries(preferenceKeys.map(k=>[k,v[k]]));
    }else return respond({ok:false,error:'Unsupported preference action.'});
    for(const [key,value] of Object.entries(patch))if(value&&!before.permissions[key])return respond({ok:false,error:'Chrome permission is missing. Approve it locally first.'});
    c=await get();if(!allowed(c))return;
    // Save only harmless preference booleans, never credentials or permission grants.
    const previous=Object.fromEntries(preferenceKeys.map(k=>[k,c[k]===true]));
    await chrome.storage.local.set({...patch,remoteSettingsBackup:{scope:agentScope,values:previous}});
    c=await get();if(!allowed(c))return;
    if(Object.entries(patch).some(([k,v])=>(c[k]===true)!==v))return respond({ok:false,error:'Read-back failed. Refresh settings.'});
    respond({ok:true,settings:await snapshot(c)});
  }catch{return respond({ok:false,error:'Chrome could not complete the settings request.'});}
}
// Password vaults are separately enrolled by the local owner. The room token,
// relay credentials, and remote-preference permission cannot authorize recovery.
const vaultTarget='extension', vaultProtocol='ytmr-password-v1';
const vaultChallenges=new Map();
let vaultPairing=null;
let vaultWork=Promise.resolve();
const vaultValidPassword=p=>typeof p==='string'&&p.length>=8&&new TextEncoder().encode(p).length<=1024;
const vaultEncode=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function vaultDecode(s,max=8192){
  if(typeof s!=='string'||s.length>max||!s.length||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid encoded value');
  const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  if(vaultEncode(b)!==s)throw Error('Noncanonical encoding');return b;
}
const vaultRandom=n=>crypto.getRandomValues(new Uint8Array(n));
const vaultBytes=s=>new TextEncoder().encode(s);
const vaultText=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
function vaultEqual(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function vaultPasswordHash(password,salt){
  const key=await crypto.subtle.importKey('raw',vaultBytes(password),'PBKDF2',false,['deriveBits']);
  return Array.from(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:310000},key,256)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function vaultCheckPassword(password,lock){
  if(typeof password!=='string'||!password.length||!(/^[0-9a-f]{32}$/.test(lock?.salt||''))||!(/^[0-9a-f]{64}$/.test(lock?.hash||'')))return false;
  const salt=Uint8Array.from(lock.salt.match(/../g),x=>parseInt(x,16));
  return vaultEqual(await vaultPasswordHash(password,salt),lock.hash);
}
async function vaultMakeLock(password){
  const salt=vaultRandom(16);return {salt:Array.from(salt,b=>b.toString(16).padStart(2,'0')).join(''),hash:await vaultPasswordHash(password,salt)};
}
async function vaultDerive(raw,which){
  if(raw.length!==32)throw Error('Invalid recovery key');
  const k=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(32),info:vaultBytes(vaultProtocol+'/'+vaultTarget+'/'+which)},k,256));
}
async function vaultAes(key){return crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);}
async function vaultEncrypt(key,plain,aad){
  const iv=vaultRandom(12);
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:vaultBytes(aad)},await vaultAes(key),plain);
  return {iv:vaultEncode(iv),data:vaultEncode(data)};
}
async function vaultDecrypt(key,iv,data,aad,max=8192){
  const nonce=vaultDecode(iv,16),cipher=vaultDecode(data,max);
  if(nonce.length!==12||cipher.length<16)throw Error('Invalid envelope');
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:vaultBytes(aad)},await vaultAes(key),cipher));
}
const vaultScope=c=>String(c.relayUrl||'')+'|'+String(c.token||'');
const vaultConfigured=c=>typeof c.relayUrl==='string'&&c.relayUrl.startsWith('https://')&&typeof c.token==='string'&&!!c.token&&typeof c.pcCode==='string'&&c.pcCode.length>=8&&c.agent!==false;
function vaultEnrolled(c){
  const v=c.passwordVault;
  return !!v&&v.scope===vaultScope(c)&&/^[0-9a-f]{32}$/.test(c.lock?.salt||'')&&/^[0-9a-f]{64}$/.test(c.lock?.hash||'')&&typeof v.authKey==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v.authKey)&&typeof v.credentialId==='string'&&/^[A-Za-z0-9_-]{1,1400}$/.test(v.credentialId)&&typeof v.publicKey==='string'&&/^[A-Za-z0-9_-]{1,512}$/.test(v.publicKey)&&v.origin===c.relayUrl;
}
function vaultAvailable(c){
  const v=c.passwordVault;
  return vaultEnrolled(c)&&typeof v.copyIv==='string'&&/^[A-Za-z0-9_-]{16}$/.test(v.copyIv)&&typeof v.copyData==='string'&&/^[A-Za-z0-9_-]{22,1400}$/.test(v.copyData);
}
const vaultStorage=()=>chrome.storage.local.get(['relayUrl','token','pcCode','agent','lock','passwordVault']);
const vaultCopyAad=vaultProtocol+'/'+vaultTarget+'/copy';
const vaultAuthFailure=()=>({ok:false,error:'Authentication failed'});
const vaultSameLock=(a,b)=>a?.salt===b?.salt&&a?.hash===b?.hash;
function vaultSamePin(c,v){
  const current=c.passwordVault;
  return vaultEnrolled(c)&&vaultEqual(v.authKey,current.authKey)&&v.credentialId===current.credentialId&&v.publicKey===current.publicKey&&v.origin===current.origin;
}
function vaultDerSignature(der){
  // ES256 signatures in WebAuthn use DER, while SubtleCrypto expects fixed-width r||s.
  let i=0;
  if(der.length<8||der.length>72||der[i++]!==0x30||der[i++]!==der.length-2)throw Error('Invalid signature');
  const integer=()=>{
    if(der[i++]!==2)throw Error('Invalid signature');
    let len=der[i++];if(!len||len>33||i+len>der.length||der[i]&0x80)throw Error('Invalid signature');
    if(len>1&&der[i]===0){if(!(der[i+1]&0x80))throw Error('Invalid signature');i++;len--;}
    if(len>32)throw Error('Invalid signature');
    const raw=new Uint8Array(32);raw.set(der.subarray(i,i+len),32-len);i+=len;return raw;
  };
  const r=integer(),s=integer();if(i!==der.length)throw Error('Invalid signature');
  const raw=new Uint8Array(64);raw.set(r);raw.set(s,32);return raw;
}
async function vaultVerifyAssertion(assertion,credentialId,publicKey,origin,challenge){
  if(!assertion||typeof assertion!=='object'||Array.isArray(assertion)||Object.keys(assertion).sort().join(',')!=='authenticatorData,clientDataJSON,credentialId,signature'||assertion.credentialId!==credentialId)return false;
  try{
    const id=vaultDecode(credentialId,1400);if(!id.length||id.length>1024)return false;
    const data=vaultDecode(assertion.authenticatorData,2048),client=vaultDecode(assertion.clientDataJSON,4096),sig=vaultDerSignature(vaultDecode(assertion.signature,96));
    // We request no extensions; reject attested credential data or unexpected extension bytes.
    if(data.length!==37||(data[32]&0x05)!==0x05||(data[32]&0xc0)!==0)return false;
    const parsed=JSON.parse(vaultText(client)),u=new URL(origin);
    if(u.protocol!=='https:'||u.origin!==origin||parsed.type!=='webauthn.get'||parsed.challenge!==challenge||parsed.origin!==origin||parsed.crossOrigin===true||Object.hasOwn(parsed,'topOrigin'))return false;
    if(Object.hasOwn(parsed,'crossOrigin')&&parsed.crossOrigin!==false)return false;
    const rpHash=new Uint8Array(await crypto.subtle.digest('SHA-256',vaultBytes(u.hostname)));
    if(!vaultEqual(vaultEncode(data.subarray(0,32)),vaultEncode(rpHash)))return false;
    const key=await crypto.subtle.importKey('spki',vaultDecode(publicKey,512),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    const clientHash=new Uint8Array(await crypto.subtle.digest('SHA-256',client)),input=new Uint8Array(data.length+clientHash.length);
    input.set(data);input.set(clientHash,data.length);
    return crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,sig,input);
  }catch{return false;}
}
function vaultPairCancel(){
  const p=vaultPairing;vaultPairing=null;vaultChallenges.clear();
  if(p?.staged)try{p.staged.failure();}catch{}
}
function vaultPairActive(c,now=Date.now()){
  const p=vaultPairing;
  if(p&&(p.expiry<=now||p.started>now||p.socket!==agentWs||!agentAuthed||agentWs?.readyState!==1||p.scope!==vaultScope(c)||!vaultSameLock(p.lock,c.lock)||!vaultConfigured(c)))vaultPairCancel();
  return vaultPairing;
}
function vaultLocalOwner(sender){
  if(!Number.isInteger(sender?.tab?.id)||sender.tab.id<0||typeof sender.documentId!=='string'||!sender.documentId)return null;
  return sender.tab.id+'|'+sender.documentId;
}
async function localPasswordVault(m,sender){
  const c=await vaultStorage(),owner=vaultLocalOwner(sender),p=vaultPairActive(c);
  if(m.action==='status')return {ok:true,available:vaultAvailable(c),enrolled:vaultEnrolled(c)};
  if(m.action==='pair-start'){
    if(!owner||sender.tab.active===false||!vaultConfigured(c)||!agentAuthed||agentWs?.readyState!==1||agentScope!==vaultScope(c)||!c.lock?.hash)return vaultAuthFailure();
    if(p)return {ok:false,error:'Cancel the current pairing session first.'};
    if(vaultEnrolled(c)&&!await vaultCheckPassword(m.currentPassword,c.lock))return {ok:false,error:'A passkey is already paired. Use your owner phone to reset the password, or enter the current settings password to replace the pairing.'};
    const raw=vaultRandom(32);
    try{
      const auth=await vaultDerive(raw,'auth'),time=Date.now();
      vaultChallenges.clear();
      vaultPairing={owner,socket:agentWs,scope:vaultScope(c),lock:c.lock,authKey:vaultEncode(auth),started:time,expiry:time+120000,staged:null};
      return {ok:true,recoveryKey:vaultEncode(raw),expires:vaultPairing.expiry};
    }finally{raw.fill(0);}
  }
  if(m.action==='pair-status')return {ok:true,pairing:!!p&&p.owner===owner,ready:!!p&&p.owner===owner&&!!p.staged,fingerprint:p?.owner===owner?p.staged?.fingerprint||'':'',enrolled:vaultEnrolled(c),available:vaultAvailable(c)};
  if(m.action==='pair-cancel'){
    if(!p||!owner||p.owner!==owner)return vaultAuthFailure();vaultPairCancel();return {ok:true};
  }
  if(m.action==='pair-confirm'){
    if(!p||!owner||p.owner!==owner||sender.tab.active===false||!p.staged)return vaultAuthFailure();
    // Commit only after explicit local confirmation of the phone's verified assertion.
    const staged=p.staged;
    const fresh=await vaultStorage();
    if(vaultPairActive(fresh)!==p||p.staged!==staged)return vaultAuthFailure();
    try{
      await chrome.storage.local.set({passwordVault:staged.pin});
      vaultPairing=null;vaultChallenges.clear();try{staged.respond(staged.reply);}catch{}return {ok:true};
    }catch{vaultPairCancel();return vaultAuthFailure();}
  }
  if(!await vaultCheckPassword(m.currentPassword,c.lock))return vaultAuthFailure();
  if(p)return {ok:false,error:'Cancel the active phone pairing first.'};
  if(m.action==='disable'){
    await chrome.storage.local.set({passwordVault:null});vaultChallenges.clear();return {ok:true};
  }
  if(m.action==='change'){
    if(!vaultValidPassword(m.password)||m.password!==m.confirmation)return {ok:false,error:'Use at least 8 characters and matching confirmation.'};
    // Never leave an old recoverable password or reset key active after local change.
    await chrome.storage.local.set({lock:await vaultMakeLock(m.password),passwordVault:null});
    vaultChallenges.clear();return {ok:true};
  }
  return {ok:false,error:'Unsupported action. Enroll your owner phone with a passkey.'};
}
async function passwordVaultRequest(ws,m,origin,guarded){
  if(!guarded||!origin.startsWith('https://')||ws!==agentWs||!agentAuthed||ws.readyState!==1||m.target!==vaultTarget||!/^[0-9a-f]{32}$/.test(m.request||''))return;
  const respond=data=>{if(ws===agentWs&&agentAuthed&&ws.readyState===1)ws.send(JSON.stringify({type:'password_vault_result',request:m.request,target:vaultTarget,...data}));};
  const failure=()=>respond({error:'Authentication failed'});
  try{
    const c=await vaultStorage();
    if(!vaultConfigured(c)||vaultScope(c)!==agentScope||c.relayUrl!==origin)return failure();
    const p=vaultPairActive(c);
    if(m.action==='status')return respond({available:vaultAvailable(c),enrolled:vaultEnrolled(c),pairing:!!p,connected:true});
    const operation=m.operation,initial=operation==='enroll';
    if(!['enroll','reveal','change','recover','disable'].includes(operation))return failure();
    if(initial?(!p||!!p.staged):!!p||!vaultEnrolled(c)||(operation==='reveal'&&!vaultAvailable(c)))return failure();
    const now=Date.now();for(const [id,v] of vaultChallenges)if(v.expiry<=now||v.socket!==ws)vaultChallenges.delete(id);
    const pin=c.passwordVault,authKey=initial?p.authKey:pin.authKey;
    if(m.action==='challenge'){
      if(vaultChallenges.size>=16)return failure();
      const challenge=vaultEncode(vaultRandom(32));
      vaultChallenges.set(challenge,{operation,socket:ws,expiry:initial?Math.min(p.expiry,now+120000):now+60000,scope:agentScope,authKey,pair:initial?p:null});
      return respond({challenge,origin,...(!initial?{credentialId:pin.credentialId}:{})});
    }
    if(m.action!=='execute'||typeof m.challenge!=='string'||!(/^[A-Za-z0-9_-]{43}$/.test(m.challenge)))return failure();
    const ch=vaultChallenges.get(m.challenge);
    vaultChallenges.delete(m.challenge);
    if(!ch||ch.operation!==operation||ch.socket!==ws||ch.scope!==agentScope||ch.expiry<=now||!vaultEqual(ch.authKey,authKey)||(initial&&ch.pair!==p))return failure();
    const auth=vaultDecode(authKey,43);
    try{
      const aad=direction=>JSON.stringify([vaultProtocol,vaultTarget,operation,m.challenge,direction]);
      const payload=JSON.parse(vaultText(await vaultDecrypt(auth,m.iv,m.data,aad('request'))));
      if(!payload||typeof payload!=='object'||Array.isArray(payload))return failure();
      const credentialId=initial?payload.credentialId:pin.credentialId,publicKey=initial?payload.publicKey:pin.publicKey;
      if(!await vaultVerifyAssertion(payload.assertion,credentialId,publicKey,origin,m.challenge))return failure();
      const latest=await vaultStorage();
      const sameConnection=()=>ws===agentWs&&agentAuthed&&ws.readyState===1;
      if(!sameConnection()||vaultScope(latest)!==agentScope)return failure();
      if(initial){
        if(Object.keys(payload).sort().join(',')!=='assertion,credentialId,publicKey'||vaultPairActive(latest)!==p||p.staged)return failure();
        const envelope=await vaultEncrypt(auth,vaultBytes(JSON.stringify({ok:true})),aad('response'));
        const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',vaultDecode(publicKey,512))).subarray(0,8),x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
        if(vaultPairActive(await vaultStorage())!==p)return failure();
        p.staged={fingerprint,pin:{scope:agentScope,authKey,credentialId,publicKey,origin,copyIv:'',copyData:''},respond,failure,reply:{challenge:m.challenge,...envelope}};
        // Return no success until the locally visible options page confirms the staged pairing.
        return;
      }
      if(!vaultSamePin(latest,pin))return failure();
      let result;
      if(operation==='reveal'){
        if(Object.keys(payload).sort().join(',')!=='assertion'||!vaultAvailable(latest))return failure();
        result={copyIv:latest.passwordVault.copyIv,copyData:latest.passwordVault.copyData};
      }else if(operation==='disable'){
        if(Object.keys(payload).sort().join(',')!=='assertion')return failure();
        await chrome.storage.local.set({passwordVault:null});vaultChallenges.clear();result={ok:true};
      }else{
        if(!vaultValidPassword(payload.password)||Object.keys(payload).sort().join(',')!=='assertion,copyData,copyIv,password')return failure();
        if(!(payload.copyIv===''&&payload.copyData==='')&&(vaultDecode(payload.copyIv,16).length!==12||vaultDecode(payload.copyData,1400).length!==vaultBytes(payload.password).length+16))return failure();
        const lock=await vaultMakeLock(payload.password);
        const fresh=await vaultStorage();
        if(!sameConnection()||vaultScope(fresh)!==agentScope||!vaultSamePin(fresh,pin))return failure();
        await chrome.storage.local.set({lock,passwordVault:{...fresh.passwordVault,copyIv:payload.copyIv,copyData:payload.copyData}});
        vaultChallenges.clear();result={ok:true};
      }
      const envelope=await vaultEncrypt(auth,vaultBytes(JSON.stringify(result)),aad('response'));
      respond({challenge:m.challenge,...envelope});
    }finally{auth.fill(0);}
  }catch{return failure();}
}

// Real staged per-installation durable enrollment/nonce store. The default
// path performs no IO. Only a future independently qualified internal broker
// transport with current owner consent may construct the enabled instance.
// No message handler, URL, token, detachment or new network path is added.
function createAgentWakeEnrollmentStore({enabled=false,verifyCurrentAuthority,clock=Date.now,dbFactory}={}){
  const denied=async()=>false,none=async()=>null;
  if(enabled!==true)return Object.freeze({installVerified:denied,readCurrentEnrollment:none,claimDurably:denied,revoke:denied});
  if(typeof verifyCurrentAuthority!=='function'||typeof clock!=='function')throw Error('Qualified wake authority is required');
  const idb=dbFactory??globalThis.indexedDB;
  if(!idb||typeof idb.open!=='function')throw Error('Durable wake storage unavailable');
  const DB='ytmr-independent-wake-enrollment-v1',STORE='enrollment',CURRENT='current',INITIALIZED='initialized',MAX_NONCES=256;
  const short=/^[a-f0-9]{32}$/,bindingHex=/^[a-f0-9]{64}$/,pub=/^04[a-f0-9]{128}$/;
  const exact=(x,fields)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
  const match=(x,r)=>typeof x==='string'&&r.test(x),time=x=>Number.isSafeInteger(x)&&x>=0,pos=x=>Number.isSafeInteger(x)&&x>0;
  const enrollmentFields=['scope','instance','role','grantId','generation','issuedAt','expiresAt','publicKey'];
  const pinFields=['binding','enrollment','qualificationDigest','qualificationExpiresAt','consentGeneration'];
  const validEnrollment=e=>exact(e,enrollmentFields)&&['scope','instance','grantId'].every(k=>match(e[k],short))&&e.role==='agent'&&pos(e.generation)&&match(e.publicKey,pub)&&time(e.issuedAt)&&time(e.expiresAt)&&e.expiresAt>e.issuedAt&&e.expiresAt-e.issuedAt<=86400000;
  const validPin=p=>exact(p,pinFields)&&match(p.binding,bindingHex)&&validEnrollment(p.enrollment)&&match(p.qualificationDigest,bindingHex)&&time(p.qualificationExpiresAt)&&p.qualificationExpiresAt>=p.enrollment.issuedAt&&pos(p.consentGeneration);
  const sameEnrollment=(a,b)=>validEnrollment(a)&&validEnrollment(b)&&enrollmentFields.every(k=>a[k]===b[k]);
  const samePin=(a,b)=>validPin(a)&&validPin(b)&&a.binding===b.binding&&a.qualificationDigest===b.qualificationDigest&&a.qualificationExpiresAt===b.qualificationExpiresAt&&a.consentGeneration===b.consentGeneration&&sameEnrollment(a.enrollment,b.enrollment);
  const pinOf=s=>({binding:s.binding,enrollment:{...s.enrollment},qualificationDigest:s.qualificationDigest,qualificationExpiresAt:s.qualificationExpiresAt,consentGeneration:s.consentGeneration});
  function validState(s){
    if(!exact(s,['version',...pinFields,'active','clockHigh','nonces'])||s.version!==1||!validPin(pinOf(s))||typeof s.active!=='boolean'||!time(s.clockHigh)||!Array.isArray(s.nonces)||s.nonces.length>MAX_NONCES)return false;
    const seen=new Set();for(const n of s.nonces){if(!exact(n,['nonce','expiresAt'])||!match(n.nonce,short)||!time(n.expiresAt)||n.expiresAt>s.enrollment.expiresAt||seen.has(n.nonce))return false;seen.add(n.nonce);}
    return true;
  }
  const operationClock=()=>{let high=-1;return ()=>{const at=clock();if(!time(at)||at<high)throw Error('wake clock unconfirmed');high=at;return at;};};
  const live=(p,at)=>validPin(p)&&time(at)&&at>=p.enrollment.issuedAt&&at<p.enrollment.expiresAt&&at<p.qualificationExpiresAt;
  async function authority(p,phase){
    // A true response is a trusted internal decision about this exact
    // authenticated local installation, current owner consent and hosted pin;
    // it MUST NOT be derived from a stored grant or availability counters.
    return await verifyCurrentAuthority(Object.freeze({...p,enrollment:Object.freeze({...p.enrollment}),phase}))===true;
  }
  function open(){return new Promise((resolve,reject)=>{
    let done=false;const finish=(value,error)=>{if(done){value?.close();return;}done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const timer=setTimeout(()=>finish(null,Error('wake open unconfirmed')),5000);
    let r;try{r=idb.open(DB,2);}catch{finish(null,Error('wake storage unavailable'));return;}
    r.onupgradeneeded=event=>{
      // Only an entirely new database may establish an unused sentinel.
      // A v1 database lacks independent initialization evidence: neither an
      // empty store nor an existing current record proves its replay floor.
      // Leave it unchanged and fail closed rather than adopt/reseed it.
      if(done||event.oldVersion!==0||r.result.objectStoreNames.length!==0){r.transaction.abort();return;}
      r.result.createObjectStore(STORE).add({version:1,initialized:false},INITIALIZED);
    };
    r.onerror=()=>finish(null,Error('wake storage unavailable'));r.onblocked=()=>finish(null,Error('wake storage blocked'));
    r.onsuccess=()=>{const d=r.result;if(d.objectStoreNames.length!==1||!d.objectStoreNames.contains(STORE)){d.close();finish(null,Error('wake schema invalid'));return;}finish(d);};
  });}
  async function transact(mode,apply){
    const db=await open();
    try{return await new Promise((resolve,reject)=>{
      let result,tx,done=false;
      const finish=(value,error)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{try{tx?.abort();}catch{}finish(null,Error('wake transaction unconfirmed'));},5000);
      try{
        // strict durability requests committed-to-disk semantics; never
        // acknowledge from IDBRequest.onsuccess before the transaction commits.
        tx=db.transaction(STORE,mode,{durability:'strict'});const store=tx.objectStore(STORE);
        tx.onabort=tx.onerror=()=>finish(null,Error('wake transaction unconfirmed'));
        tx.oncomplete=()=>finish(result);
        if(mode==='readwrite'&&tx.durability!=='strict'||store.keyPath!==null||store.autoIncrement!==false||store.indexNames.length!==0){tx.abort();return;}
        const count=store.count();count.onsuccess=()=>{
          if(count.result<1||count.result>2){tx.abort();return;}
          const markerGet=store.get(INITIALIZED);markerGet.onsuccess=()=>{
            const marker=markerGet.result;
            const revokedBeforeInit=exact(marker,['version','initialized','revoked'])&&marker.version===1&&marker.initialized===false&&marker.revoked===true;
            if(!revokedBeforeInit&&(!exact(marker,['version','initialized'])||marker.version!==1||typeof marker.initialized!=='boolean')){tx.abort();return;}
            const get=store.get(CURRENT);get.onsuccess=()=>{
              try{
                const row=get.result;
                if(marker.initialized?(count.result!==2||!validState(row)):(count.result!==1||row!==undefined)){tx.abort();return;}
                const next=apply(row,revokedBeforeInit);result=next.result;
                if(next.revokeUnused===true){
                  if(mode!=='readwrite'||marker.initialized||revokedBeforeInit||next.write!==undefined){tx.abort();return;}
                  store.put({version:1,initialized:false,revoked:true},INITIALIZED);
                }
                if(next.write!==undefined){
                  if(mode!=='readwrite'||revokedBeforeInit||!validState(next.write)){tx.abort();return;}
                  // First installation consumes the unused sentinel atomically.
                  // Subsequent operations may never create a missing enrollment.
                  if(!marker.initialized)store.put({version:1,initialized:true},INITIALIZED);
                  store.put(next.write,CURRENT);
                }
              }catch{tx.abort();}
            };
          };
        };
      }catch{try{tx?.abort();}catch{}finish(null,Error('wake transaction unavailable'));}
    });}finally{db.close();}
  }
  const current=async (p,sample)=>transact('readonly',s=>{const at=sample();return {result:!!(s&&s.active&&samePin(pinOf(s),p)&&live(p,at)&&at>=s.clockHigh)};});
  async function installVerified(input){try{
    if(!validPin(input))return false;
    const pin=structuredClone(input),sample=operationClock(),at=sample();
    if(!live(pin,at)||!await authority(pin,'install')||!live(pin,sample()))return false;
    const stored=await transact('readwrite',(s,revokedBeforeInit)=>{
      const t=sample();if(revokedBeforeInit||!live(pin,t)||t<at||s&&t<s.clockHigh)return {result:false};
      if(s){const old=pinOf(s);if(samePin(old,pin))return {result:false}; // no nonce reset/reinstallation
        if(pin.consentGeneration<old.consentGeneration||pin.binding===old.binding&&pin.enrollment.generation<=old.enrollment.generation||
          pin.binding!==old.binding&&(s.active||pin.consentGeneration<=old.consentGeneration))return {result:false};}
      return {result:true,write:{version:1,...pin,active:true,clockHigh:t,nonces:[]}};
    });
    return stored===true&&await authority(pin,'installed')&&await current(pin,sample);
  }catch{return false;}}
  async function readCurrentEnrollment(binding){try{
    if(!match(binding,bindingHex))return null;
    const sample=operationClock(),pin=await transact('readonly',s=>{const at=sample();return {result:s&&s.active&&s.binding===binding&&live(pinOf(s),at)&&at>=s.clockHigh?pinOf(s):null};});
    if(!pin||!await authority(pin,'read')||!await current(pin,sample))return null;
    return Object.freeze({binding,active:true,enrollment:Object.freeze({...pin.enrollment})});
  }catch{return null;}}
  async function claimDurably(input){try{
    if(!exact(input,['binding','enrollment','nonce','issuedAt','expiresAt','observedAt'])||!match(input.binding,bindingHex)||!validEnrollment(input.enrollment)||!match(input.nonce,short)||
      !time(input.issuedAt)||!time(input.expiresAt)||!time(input.observedAt)||input.expiresAt<=input.issuedAt||input.expiresAt-input.issuedAt>120000||input.issuedAt<input.enrollment.issuedAt||input.expiresAt>input.enrollment.expiresAt||input.observedAt<input.issuedAt||input.observedAt>=input.expiresAt)return false;
    const c=structuredClone(input),sample=operationClock();if(sample()<c.observedAt)return false;
    const pin=await transact('readonly',s=>({result:s&&s.active&&s.binding===c.binding&&sameEnrollment(s.enrollment,c.enrollment)?pinOf(s):null}));
    if(!pin||!await authority(pin,'claim'))return false;
    const marked=await transact('readwrite',s=>{
      const at=sample();
      if(!s||!s.active||!samePin(pinOf(s),pin)||!live(pin,at)||at<s.clockHigh||at<c.observedAt||at<c.issuedAt||at>=c.expiresAt||s.nonces.some(n=>n.nonce===c.nonce))return {result:false};
      const nonces=s.nonces.filter(n=>n.expiresAt>at);if(nonces.length>=MAX_NONCES)return {result:false};
      nonces.push({nonce:c.nonce,expiresAt:c.expiresAt});return {result:true,write:{...s,clockHigh:at,nonces}};
    });
    // An unconfirmed or stale result consumes no reusable authorization. If
    // commit succeeded but consent subsequently changed, nonce stays consumed.
    return marked===true&&await authority(pin,'claimed')&&await current(pin,sample)&&sample()>=c.observedAt&&sample()<c.expiresAt;
  }catch{return false;}}
  async function revoke(){try{return await transact('readwrite',(s,revokedBeforeInit)=>{
    // A concurrent initial install may still be awaiting independent
    // authority. Ack revocation only after a durable unused-state tombstone.
    if(!s)return revokedBeforeInit?{result:true}:{result:true,revokeUnused:true};const at=clock();
    return {result:true,write:{...s,active:false,clockHigh:time(at)?Math.max(at,s.clockHigh):s.clockHigh}};
  })===true;}catch{return false;}}
  return Object.freeze({installVerified,readCurrentEnrollment,claimDurably,revoke});
}

// Staged installation-local device possession key. This is not a broker
// connection, grant issuer, permission prompt or production activation.
// The private key is non-extractable WebCrypto material in extension-origin
// IndexedDB; only the exact enrollment/socket challenge proofs leave here.
function createAgentWakeDeviceKeyStore({enabled=false,verifyCurrentAuthority,clock=Date.now,dbFactory,nonceFloorPublicKey=null}={}){
  const none=async()=>null;
  if(enabled!==true)return Object.freeze({prepare:none,verifyEnrollment:none,signEnrollment:none,signAttachment:none,signTarget:none,revoke:async()=>false});
  if(typeof verifyCurrentAuthority!=='function'||typeof clock!=='function')throw Error('Qualified device authority required');
  const idb=dbFactory??globalThis.indexedDB;
  if(!idb||typeof idb.open!=='function')throw Error('Durable wake key storage unavailable');
  const DB='ytmr-independent-wake-device-key-v1',STORE='identity',CURRENT='current',MARKER='initialized',MAX_NONCES=128;
  const short=/^[a-f0-9]{32}$/,hash=/^[a-f0-9]{64}$/,pub=/^04[a-f0-9]{128}$/,sig=/^[a-f0-9]{128}$/;
  const exact=(v,fields)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
  const match=(v,re)=>typeof v==='string'&&re.test(v),time=v=>Number.isSafeInteger(v)&&v>=0,pos=v=>time(v)&&v>0;
  const enc=v=>new TextEncoder().encode(JSON.stringify(v)),bytes=v=>Uint8Array.from(v.match(/../g),x=>parseInt(x,16));
  const asHex=v=>Array.from(new Uint8Array(v),x=>x.toString(16).padStart(2,'0')).join('');
  const contextFields=['binding','scope','instance','ownerScope','brokerOrigin','issuerPublicKey','brokerPublicKey'];
  const approvalFields=['scope','instance','role','devicePublicKey','brokerPublicKey','generation','grantId','approvalId','issuedAt','expiresAt','grantExpiresAt'];
  const envelopeFields=['ownerScope','brokerOrigin','issuerPublicKey','ticketNonce','ticketChallenge','ticketExpiresAt','approval','approvalSignature','signature'];
  const grantFields=['scope','instance','role','grantId','generation','issuedAt','expiresAt','publicKey','devicePublicKey','brokerOrigin','issuerPublicKey'];
  function origin(v){try{const u=new URL(v);return u.protocol==='https:'&&u.origin===v;}catch{return false;}}
  function validContext(c){return exact(c,contextFields)&&match(c.binding,hash)&&['scope','instance','ownerScope'].every(k=>match(c[k],short))&&origin(c.brokerOrigin)&&
    match(c.issuerPublicKey,pub)&&match(c.brokerPublicKey,pub)&&c.issuerPublicKey!==c.brokerPublicKey;}
  const same=(a,b)=>validContext(a)&&validContext(b)&&contextFields.every(k=>a[k]===b[k]);
  const keyOk=k=>k instanceof CryptoKey&&k.type==='private'&&k.extractable===false&&k.algorithm?.name==='ECDSA'&&k.algorithm?.namedCurve==='P-256'&&k.usages.length===1&&k.usages[0]==='sign';
  function validState(s){
    if(!exact(s,['version','context','publicKey','privateKey','active','clockHigh','nonces'])||s.version!==1||!validContext(s.context)||!match(s.publicKey,pub)||
      s.publicKey===s.context.issuerPublicKey||s.publicKey===s.context.brokerPublicKey||!keyOk(s.privateKey)||typeof s.active!=='boolean'||!time(s.clockHigh)||!Array.isArray(s.nonces)||s.nonces.length>MAX_NONCES)return false;
    const seen=new Set();for(const n of s.nonces){if(!exact(n,['domain','nonce','expiresAt'])||!['enroll','attach','target'].includes(n.domain)||!match(n.nonce,short)||!time(n.expiresAt)||seen.has(n.domain+':'+n.nonce))return false;seen.add(n.domain+':'+n.nonce);}
    return true;
  }
  const sampler=()=>{let high=-1;return ()=>{const at=clock();if(!time(at)||at<high)throw Error('Wake device clock unconfirmed');high=at;return at;};};
  const auth=async (context,phase,proof=null)=>await verifyCurrentAuthority(Object.freeze({context:Object.freeze({...context}),phase,proof:proof?Object.freeze(proof):null}))===true;
  function open(){return new Promise((resolve,reject)=>{
    let done=false;const finish=(value,error)=>{if(done){value?.close();return;}done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const timer=setTimeout(()=>finish(null,Error('Wake device key open unconfirmed')),5000);
    let req;try{req=idb.open(DB,1);}catch{finish(null,Error('Wake device key storage unavailable'));return;}
    req.onupgradeneeded=e=>{
      if(done||e.oldVersion!==0||req.result.objectStoreNames.length!==0){req.transaction.abort();return;}
      req.result.createObjectStore(STORE).add({version:1,state:'unused'},MARKER);
    };
    req.onerror=req.onblocked=()=>finish(null,Error('Wake device key open unconfirmed'));
    req.onsuccess=()=>{const db=req.result;if(db.objectStoreNames.length!==1||!db.objectStoreNames.contains(STORE)){db.close();finish(null,Error('Wake device key schema invalid'));return;}finish(db);};
  });}
  async function transact(mode,apply){
    const db=await open();
    try{return await new Promise((resolve,reject)=>{
      let result,tx,done=false;const finish=(value,error)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{try{tx?.abort();}catch{}finish(null,Error('Wake device transaction unconfirmed'));},5000);
      try{
        tx=db.transaction(STORE,mode,{durability:'strict'});const store=tx.objectStore(STORE);
        tx.onabort=tx.onerror=()=>finish(null,Error('Wake device transaction unconfirmed'));tx.oncomplete=()=>finish(result);
        if(mode==='readwrite'&&tx.durability!=='strict'||store.keyPath!==null||store.autoIncrement!==false||store.indexNames.length!==0){tx.abort();return;}
        const count=store.count();count.onsuccess=()=>{
          if(count.result<1||count.result>2){tx.abort();return;}
          const m=store.get(MARKER);m.onsuccess=()=>{
            const marker=m.result;
            if(!exact(marker,['version','state'])||marker.version!==1||!['unused','initialized','revoked_before_init'].includes(marker.state)){tx.abort();return;}
            const get=store.get(CURRENT);get.onsuccess=()=>{
              try{
                const row=get.result;if(marker.state==='initialized'?(count.result!==2||!validState(row)):(count.result!==1||row!==undefined)){tx.abort();return;}
                const next=apply(row,marker.state);result=next.result;
                if(next.revokeUnused===true){
                  if(mode!=='readwrite'||marker.state!=='unused'||next.write!==undefined){tx.abort();return;}
                  store.put({version:1,state:'revoked_before_init'},MARKER);
                }
                if(next.write!==undefined){
                  if(mode!=='readwrite'||marker.state==='revoked_before_init'||!validState(next.write)){tx.abort();return;}
                  if(marker.state==='unused')store.put({version:1,state:'initialized'},MARKER);
                  store.put(next.write,CURRENT);
                }
              }catch{tx.abort();}
            };
          };
        };
      }catch{try{tx?.abort();}catch{}finish(null,Error('Wake device transaction unavailable'));}
    });}finally{db.close();}
  }
  async function verifyRaw(key,signature,payload){
    try{
      const imported=await crypto.subtle.importKey('raw',bytes(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      return match(signature,sig)&&await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},imported,bytes(signature),payload);
    }catch{return false;}
  }
  async function privateMatches(s){
    if(!validState(s))return false;
    // Prove the persisted non-extractable private key matches the stored
    // uncompressed public point without exporting it or releasing a proof.
    const payload=enc(['YTM_WAKE_LOCAL_DEVICE_KEY_READBACK_V1',asHex(crypto.getRandomValues(new Uint8Array(32)))]);
    return verifyRaw(s.publicKey,asHex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},s.privateKey,payload)),payload);
  }
  function eligible(s,c,sample){const at=sample();return s&&s.active&&same(s.context,c)&&at>=s.clockHigh;}
  const read=(c,sample)=>transact('readonly',s=>({result:eligible(s,c,sample)?s:null}));
  async function prepare(input){try{
    if(!validContext(input))return null;const c=Object.freeze({...input}),sample=sampler();if(!validContext(c))return null;sample();
    // Preparation is separately authorized before key creation, not an
    // enrollment grant. The future caller must prove authenticated current
    // relay session and a non-stale explicit owner preparation authorization.
    if(!await auth(c,'prepare'))return null;sample();
    const first=await transact('readonly',(row,state)=>({result:{row:row??null,state}}));
    if(first.state==='revoked_before_init')return null;
    let s=first.row;
    if(s){
      if(!eligible(s,c,sample)||!await auth(c,'prepare_existing',{publicKey:s.publicKey}))return null;
    }else{
      // An unused marker is not independent proof that a complete local
      // database was never lost. The trusted authority must separately prove
      // a fresh installation identity and non-conflicting issuance floor.
      if(!await auth(c,'prepare_new'))return null;
      const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
      const publicKey=asHex(await crypto.subtle.exportKey('raw',pair.publicKey));
      if(!keyOk(pair.privateKey)||!match(publicKey,pub)||!await auth(c,'prepare_new',{publicKey}))return null;
      s=await transact('readwrite',(old,state)=>{
        const at=sample();
        if(state==='revoked_before_init')return {result:null};
        if(old)return {result:eligible(old,c,sample)?old:null}; // never rotate/reseed on another context or revocation
        const row={version:1,context:c,publicKey,privateKey:pair.privateKey,active:true,clockHigh:at,nonces:[]};
        return {result:row,write:row};
      });
    }
    if(!s||!await privateMatches(s)||!await auth(c,'prepared',{publicKey:s.publicKey}))return null;
    const confirmed=await read(c,sample);
    return confirmed&&confirmed.publicKey===s.publicKey&&await privateMatches(confirmed)?Object.freeze({publicKey:s.publicKey}):null;
  }catch{return null;}}
  function enrollmentEnvelope(e,c,p,at){
    const a=e?.approval;
    return exact(e,envelopeFields)&&exact(a,approvalFields)&&e.ownerScope===c.ownerScope&&e.brokerOrigin===c.brokerOrigin&&e.issuerPublicKey===c.issuerPublicKey&&
      match(e.ticketNonce,short)&&match(e.ticketChallenge,/^[A-Za-z0-9_-]{43}$/)&&time(e.ticketExpiresAt)&&match(e.approvalSignature,sig)&&match(e.signature,sig)&&
      a.scope===c.scope&&a.instance===c.instance&&a.role==='agent'&&a.devicePublicKey===p&&a.brokerPublicKey===c.brokerPublicKey&&
      match(a.grantId,short)&&match(a.approvalId,short)&&pos(a.generation)&&[a.issuedAt,a.expiresAt,a.grantExpiresAt].every(time)&&
      a.issuedAt<=at&&at<e.ticketExpiresAt&&e.ticketExpiresAt-at<=60000&&e.ticketExpiresAt<=a.expiresAt&&
      a.expiresAt>a.issuedAt&&a.expiresAt-a.issuedAt<=120000&&a.grantExpiresAt>=a.expiresAt&&a.grantExpiresAt-a.issuedAt<=86400000;
  }
  async function finishProof(c,domain,nonce,expiresAt,payload,proof,s,sample,live){
    if(!live()||!await auth(c,'sign_'+domain,proof)||!live())return null;
    // Consume the challenge before signing. Unknown durable outcomes do not
    // produce another signature for that nonce, even after restart.
    const marked=await transact('readwrite',row=>{
      if(!eligible(row,c,sample)||row.publicKey!==s.publicKey||!live()||row.nonces.some(n=>n.domain===domain&&n.nonce===nonce))return {result:false};
      const at=sample(),nonces=row.nonces.filter(n=>n.expiresAt>at);if(nonces.length>=MAX_NONCES)return {result:false};
      nonces.push({domain,nonce,expiresAt});return {result:true,write:{...row,clockHigh:at,nonces}};
    });
    if(marked!==true||!live())return null;
    const fresh=await read(c,sample);
    if(!fresh||fresh.publicKey!==s.publicKey||!fresh.nonces.some(n=>n.domain===domain&&n.nonce===nonce&&n.expiresAt===expiresAt)||!live())return null;
    const signature=asHex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},fresh.privateKey,payload));
    if(!live()||!await verifyRaw(s.publicKey,signature,payload)||!await auth(c,'signed_'+domain,proof)||!live())return null;
    const last=await read(c,sample);
    return last&&last.publicKey===s.publicKey&&last.nonces.some(n=>n.domain===domain&&n.nonce===nonce&&n.expiresAt===expiresAt)&&live()?signature:null;
  }
  // Read-only local validation before a qualified broker receives the issuer
  // envelope. The durable signer repeats all checks before consumption.
  async function verifyEnrollment(context,input){try{
    if(!validContext(context))return false;
    const c=Object.freeze({...context}),e=structuredClone(input),sample=sampler(),state=await read(c,sample);
    if(!state||!enrollmentEnvelope(e,c,state.publicKey,sample()))return false;
    const a=e.approval,approval=enc(['YTM_WAKE_ENROLL_P256_V2','owner-approval',...approvalFields.map(k=>a[k])]);
    const envelope=enc(['YTM_WAKE_ISSUER_ENVELOPE_P256_V1',e.ownerScope,e.brokerOrigin,e.issuerPublicKey,e.ticketNonce,e.ticketChallenge,e.ticketExpiresAt,new TextDecoder().decode(approval),e.approvalSignature]);
    return await verifyRaw(c.issuerPublicKey,e.approvalSignature,approval)&&await verifyRaw(c.issuerPublicKey,e.signature,envelope)&&enrollmentEnvelope(e,c,state.publicKey,sample());
  }catch{return false;}}
  async function signEnrollment(context,input,challenge,expiresAt){try{
    if(!validContext(context)||!match(challenge,short)||!time(expiresAt))return null;
    const c=Object.freeze({...context}),e=structuredClone(input);if(!validContext(c)||!e||!e.approval)return null;Object.freeze(e.approval);Object.freeze(e);
    const sample=sampler(),s=await read(c,sample);if(!s)return null;const a=e.approval;
    const live=()=>{const at=sample();return enrollmentEnvelope(e,c,s.publicKey,at)&&at<expiresAt&&expiresAt-at<=30000&&expiresAt<=e.ticketExpiresAt;};
    if(!live())return null;
    const approval=enc(['YTM_WAKE_ENROLL_P256_V2','owner-approval',...approvalFields.map(k=>a[k])]);
    const envelope=enc(['YTM_WAKE_ISSUER_ENVELOPE_P256_V1',e.ownerScope,e.brokerOrigin,e.issuerPublicKey,e.ticketNonce,e.ticketChallenge,e.ticketExpiresAt,new TextDecoder().decode(approval),e.approvalSignature]);
    if(!await verifyRaw(c.issuerPublicKey,e.approvalSignature,approval)||!live()||!await verifyRaw(c.issuerPublicKey,e.signature,envelope)||!live())return null;
    const payload=enc(['YTM_WAKE_ENROLL_P256_V2','device-possession',...approvalFields.map(k=>a[k]),challenge,expiresAt]);
    return await finishProof(c,'enroll',challenge,expiresAt,payload,{envelope:e,challenge,expiresAt},s,sample,live);
  }catch{return null;}}
  // Only a trusted installation pin can select the nonce verifier. The
  // relay challenge never supplies the key or determines local authority.
  async function signTarget(context,localPin,message,{stillCurrent,checkLocalPin}={}){try{
    const fields=['roomScope','scope','instance','role','ownerScope','ownerSessionId','targetSessionId','bindingDigest','headSequence','headDigest','ownerPinDigest','clientOrigin','brokerOrigin','devicePublicKey','brokerPublicKey','issuerPublicKey','consentGeneration','generation','qualificationDigest','nonce','issuedAt','expiresAt'];
    const pins=['roomScope','bindingDigest','headSequence','headDigest','ownerPinDigest','clientOrigin','consentGeneration','generation','qualificationDigest'];
    if(typeof stillCurrent!=='function'||typeof checkLocalPin!=='function'||stillCurrent()!==true||!match(nonceFloorPublicKey,pub)||!validContext(context)||!exact(localPin,[...pins,'nonceFloorPublicKey'])||!exact(message,['type','challenge','reservation'])||message.type!=='wake_target_proof_challenge')return null;
    const c=Object.freeze({...context}),p=Object.freeze({...localPin}),q=Object.freeze({...message.challenge}),r=Object.freeze({...message.reservation});
    if(!exact(q,fields)||!exact(r,['challengeDigest','nonce','phase','previousReceiptDigest','observedAt','expiresAt','signature'])||
      q.role!=='agent'||!pins.every(k=>p[k]===q[k])||!match(p.clientOrigin,/^chrome-extension:\/\/[a-p]{32}$/)||
      !['scope','instance','ownerScope','brokerOrigin','issuerPublicKey','brokerPublicKey'].every(k=>q[k]===c[k])||
      !['roomScope','bindingDigest','headDigest','ownerPinDigest','qualificationDigest'].every(k=>match(q[k],hash))||
      !['ownerSessionId','targetSessionId','nonce'].every(k=>match(q[k],short))||q.ownerSessionId===q.targetSessionId||
      !time(q.headSequence)||!pos(q.consentGeneration)||!time(q.generation)||!time(q.issuedAt)||!time(q.expiresAt)||
      q.expiresAt<=q.issuedAt||q.expiresAt-q.issuedAt>4000||p.nonceFloorPublicKey!==nonceFloorPublicKey||
      new Set([p.nonceFloorPublicKey,q.devicePublicKey,c.brokerPublicKey,c.issuerPublicKey]).size!==4||
      r.phase!=='reserved'||r.previousReceiptDigest!==null||r.nonce!==q.nonce||!time(r.observedAt)||r.observedAt<q.issuedAt||r.expiresAt!==q.expiresAt)return null;
    const sample=sampler(),live=()=>{const at=sample();return stillCurrent()===true&&r.observedAt<=at&&at<q.expiresAt;};
    const payload=enc(['YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1',...fields.map(k=>q[k])]);
    if(!live()||await checkLocalPin(p.ownerPinDigest,p.clientOrigin)!==true||!live()||r.challengeDigest!==asHex(await crypto.subtle.digest('SHA-256',payload)))return null;
    const receipt=enc(['YTM_WAKE_TARGET_PIN_NONCE_FLOOR_V1',r.challengeDigest,r.nonce,r.phase,null,r.observedAt,r.expiresAt]);
    if(!await verifyRaw(p.nonceFloorPublicKey,r.signature,receipt)||!live())return null;
    const s=await read(c,sample);
    if(!s||s.publicKey!==q.devicePublicKey)return null;
    const signature=await finishProof(c,'target',q.nonce,q.expiresAt,payload,{challenge:q,reservation:r,localPin:p},s,sample,live);
    return signature&&live()&&await checkLocalPin(p.ownerPinDigest,p.clientOrigin)===true&&live()?Object.freeze({type:'wake_target_proof_result',nonce:q.nonce,signature}):null;
  }catch{return null;}}
  async function signAttachment(context,grant,challenge,expiresAt){try{
    if(!validContext(context)||!match(challenge,short)||!time(expiresAt)||!exact(grant,grantFields))return null;
    const c=Object.freeze({...context}),g=Object.freeze({...grant}),sample=sampler();if(!validContext(c)||!exact(g,grantFields))return null;const s=await read(c,sample);if(!s)return null;
    const live=()=>{const at=sample();return g.scope===c.scope&&g.instance===c.instance&&g.role==='agent'&&g.publicKey===c.brokerPublicKey&&g.devicePublicKey===s.publicKey&&
      g.brokerOrigin===c.brokerOrigin&&g.issuerPublicKey===c.issuerPublicKey&&match(g.grantId,short)&&pos(g.generation)&&time(g.issuedAt)&&time(g.expiresAt)&&
      g.issuedAt<=at&&at<expiresAt&&expiresAt-at<=30000&&expiresAt<=g.expiresAt&&g.expiresAt-g.issuedAt<=86400000;};
    if(!live())return null;
    const payload=enc(['YTM_WAKE_SOCKET_P256_LOCAL_V1',g.scope,g.instance,g.role,g.grantId,g.generation,challenge,expiresAt]);
    // The trusted callback must prove this exact currently issued and
    // nonrevoked grant and that the challenge came from the pinned broker.
    return await finishProof(c,'attach',challenge,expiresAt,payload,{grant:g,challenge,expiresAt},s,sample,live);
  }catch{return null;}}
  async function revoke(){try{return await transact('readwrite',(s,state)=>{
    // Even revocation racing first preparation must commit a durable
    // tombstone. An uninitialized read alone cannot acknowledge a revoke.
    if(!s)return state==='unused'?{result:true,revokeUnused:true}:{result:true};
    const at=clock();return {result:true,write:{...s,active:false,clockHigh:time(at)?Math.max(at,s.clockHigh):s.clockHigh}};
  })===true;}catch{return false;}}
  return Object.freeze({prepare,verifyEnrollment,signEnrollment,signAttachment,signTarget,revoke});
}

// Read the exact independently paired local PasswordVault pin without
// exporting the auth key, lock hash, local credential digest or PC code.
async function readAgentWakeLocalPin(){
  try{
    const ws=agentWs,generation=agentGeneration;
    const live=()=>ws&&ws===agentWs&&generation===agentGeneration&&agentAuthed===true&&ws.readyState===1;
    if(!live())return null;
    const c=await vaultStorage(),origin=relayOrigin(c.relayUrl,false);
    if(!live()||!vaultConfigured(c)||!vaultEnrolled(c)||vaultPairActive(c)||origin!==c.relayUrl||agentScope!==vaultScope(c)||pcCodeNow!==c.pcCode)return null;
    const p=c.passwordVault;
    const hash=async values=>hex(await crypto.subtle.digest('SHA-256',vaultBytes(JSON.stringify(values))));
    const binding=await hash(['YTM_AGENT_WAKE_LOCAL_CONFIG_V1',chrome.runtime.id,origin,c.token,c.pcCode]),ownerPinDigest=await hash([p.credentialId,p.publicKey,p.origin]);
    const stateDigest=await hash([p.authKey,c.lock.salt,c.lock.hash]);
    return live()?{binding,ownerPinDigest,stateDigest,clientOrigin:'chrome-extension://'+chrome.runtime.id}:null;
  }catch{return null;}
}

// Internal authenticated relay bridge. The qualified host supplies trusted
// pins and broker implementation. No relay frame can choose the URL, key
// or scope. Consent must be current at every outbound side effect, and only
// an independently verified durable readback may be installed.
function createAgentEnrollmentBridge({keys,local,readPins,broker,clientOrigin,readLocalPin=readAgentWakeLocalPin,clock=Date.now}){
  let busy=false,clockHigh=-1;
  const attempted=new Map(),short=/^[a-f0-9]{32}$/,hash=/^[a-f0-9]{64}$/,sig=/^[a-f0-9]{128}$/;
  return async function receive(message,current,send){
    if(busy||!current())return false;
    busy=true;
    try{
      const m=structuredClone(message),first=await readLocalPin(),{context,pin}=structuredClone(await readPins());
      if(!first||!current()||pin.clientOrigin!==clientOrigin||first.clientOrigin!==clientOrigin||first.binding!==context.binding||
         first.ownerPinDigest!==pin.ownerPinDigest||!hash.test(first.stateDigest))return false;
      const checkLocal=async(digest=first.ownerPinDigest,origin=clientOrigin)=>{
        if(!current()||digest!==first.ownerPinDigest||origin!==first.clientOrigin)return false;
        const fresh=await readLocalPin();
        return !!fresh&&current()&&['binding','ownerPinDigest','stateDigest','clientOrigin'].every(k=>fresh[k]===first[k]);
      };
      if(m.type==='wake_target_proof_challenge'){
        const targetFields=['roomScope','bindingDigest','headSequence','headDigest','ownerPinDigest','clientOrigin','consentGeneration','generation','qualificationDigest','nonceFloorPublicKey'];
        const targetPin=Object.fromEntries(targetFields.map(k=>[k,pin[k]]));
        const reply=await keys.signTarget(context,targetPin,m,{stillCurrent:current,checkLocalPin:checkLocal});
        if(!reply||!current()||!await checkLocal()||!current())return false;
        send(reply);return true;
      }
      if(m.type!=='wake_issuer_envelope'||Object.keys(m).length!==2)return false;
      const e=m.envelope,a=e.approval;
      const live=()=>{const now=clock();if(!Number.isSafeInteger(now)||now<clockHigh||now<0)return false;clockHigh=now;
        return current()&&Number.isSafeInteger(e.ticketExpiresAt)&&Number.isSafeInteger(a.issuedAt)&&now>=a.issuedAt&&now<e.ticketExpiresAt&&e.ticketExpiresAt-now<=60000;};
      if(!live()||!Number.isSafeInteger(pin.generation)||pin.generation<0||a.generation!==pin.generation+1||a.role!=='agent'||a.scope!==context.scope||
         a.instance!==context.instance||e.ownerScope!==context.ownerScope||e.brokerOrigin!==context.brokerOrigin||
         e.issuerPublicKey!==context.issuerPublicKey||a.brokerPublicKey!==context.brokerPublicKey||a.approvalId!==e.ticketNonce||!short.test(e.ticketNonce)||
         !Number.isSafeInteger(pin.consentGeneration)||pin.consentGeneration<=0||!hash.test(pin.qualificationDigest)||
         !Number.isSafeInteger(pin.qualificationExpiresAt)||pin.qualificationExpiresAt<a.grantExpiresAt||
         await keys.verifyEnrollment(context,e)!==true||!live())return false;
      // A lost broker result cannot authorize a retry in this session.
      // The broker must also durably reject reused issuances across restart.
      for(const [id,expires] of attempted)if(expires<=clockHigh)attempted.delete(id);
      if(attempted.size>=128||attempted.has(e.ticketNonce))return false;
      attempted.set(e.ticketNonce,e.ticketExpiresAt);
      if(!await checkLocal()||!live()||await broker.verifyIssuance(structuredClone(e))!==true||!live())return false;
      const {challenge,expiresAt}=await broker.challenge({envelope:structuredClone(e)});
      if(!live()||!short.test(challenge)||!Number.isSafeInteger(expiresAt)||expiresAt<=clockHigh||expiresAt-clockHigh>30000||expiresAt>e.ticketExpiresAt)return false;
      if(!await checkLocal()||!live()||clockHigh>=expiresAt)return false;
      const proof=await keys.signEnrollment(context,e,challenge,expiresAt);
      if(!sig.test(proof||'')||!live()||!await checkLocal()||!live()||clockHigh>=expiresAt)return false;
      const committed=await broker.finish({envelope:structuredClone(e),challenge,expiresAt,proof});
      if(!live()||committed!==true)return false;
      const saved=structuredClone(await broker.readVerifiedPin(a.grantId));
      const g=saved.enrollment;
      if(!live()||Object.hasOwn(saved,'binding')||saved.consentGeneration!==pin.consentGeneration||
         saved.qualificationDigest!==pin.qualificationDigest||saved.qualificationExpiresAt!==pin.qualificationExpiresAt||
         g.grantId!==a.grantId||g.generation!==a.generation||g.scope!==a.scope||g.instance!==a.instance||g.role!=='agent'||g.publicKey!==a.brokerPublicKey||
         g.issuedAt!==a.issuedAt||g.expiresAt!==a.grantExpiresAt||await broker.verifyIssuance(structuredClone(e))!==true||!live()||!await checkLocal()||!live())return false;
      // Attach the private local binding only after independent readback.
      return await local.installFromAuthenticatedRelay({...saved,binding:context.binding})===true&&live()&&await checkLocal()&&live();
    }catch{return false;}finally{busy=false;}
  };
}

// Default-off integration seam for a future independent wake transport.
// There is deliberately no message listener, enrollment or broker connection:
// only trusted worker code can construct this receiver. Do not activate until
// the owner-approved pin and strict durable compare-and-claim store are wired.
function createAgentBrokerReconnectReceiver({enabled=false,readCurrentEnrollment,claimDurably,clock=Date.now}={}){
  if(enabled!==true)return async()=>false; // no storage, crypto, clock or network
  if([readCurrentEnrollment,claimDurably,clock].some(x=>typeof x!=='function'))throw Error('Trusted wake consent store required');
  const domain='YTM_WAKE_RECONNECT_P256_V1',short=/^[a-f0-9]{32}$/,key=/^04[a-f0-9]{128}$/,sig=/^[a-f0-9]{128}$/;
  const exact=(x,fields)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
  const valid=(x,r)=>typeof x==='string'&&r.test(x),time=x=>Number.isSafeInteger(x)&&x>=0;
  const bytes=x=>Uint8Array.from(x.match(/../g),s=>parseInt(s,16));
  const fields=['scope','instance','role','grantId','generation','issuedAt','expiresAt','publicKey'];
  const noticeFields=['kind','scope','instance','role','grantId','generation','nonce','issuedAt','expiresAt','signature'];
  const disconnected=g=>g===agentGeneration&&agentWs===null&&agentRetry===null;
  async function current(binding){
    const raw=await readCurrentEnrollment(binding);
    if(!exact(raw,['binding','active','enrollment'])||raw.binding!==binding||raw.active!==true||!exact(raw.enrollment,fields))return null;
    const e={...raw.enrollment};
    if(!['scope','instance','grantId'].every(k=>valid(e[k],short))||e.role!=='agent'||!Number.isSafeInteger(e.generation)||e.generation<=0||
      !valid(e.publicKey,key)||!time(e.issuedAt)||!time(e.expiresAt)||e.expiresAt<=e.issuedAt||e.expiresAt-e.issuedAt>86400000)return null;
    return Object.freeze(e);
  }
  return async input=>{try{
    const generation=agentGeneration;
    if(!disconnected(generation)||!exact(input,noticeFields))return false;
    const n=Object.freeze({...input});
    if(n.kind!=='reconnect'||n.role!=='agent'||!['scope','instance','grantId','nonce'].every(k=>valid(n[k],short))||!valid(n.signature,sig)||
      !Number.isSafeInteger(n.generation)||n.generation<=0||!time(n.issuedAt)||!time(n.expiresAt)||n.expiresAt<=n.issuedAt||n.expiresAt-n.issuedAt>120000)return false;
    let high=-1;
    const live=()=>{const at=clock();if(!disconnected(generation)||!time(at)||at<high||at<n.issuedAt||at>=n.expiresAt)return false;high=at;return true;};
    if(!live())return false;
    // Bind the independent pin to this exact already-configured HTTPS agent.
    // Raw room token and PC code remain local and are never given to the store.
    const cfg=await chrome.storage.local.get(['relayUrl','token','allowHttp','pcCode','agent']);
    const origin=relayOrigin(cfg.relayUrl,false);
    if(!live()||cfg.agent===false||!origin.startsWith('https://')||typeof cfg.token!=='string'||!cfg.token||cfg.token.length>512||
      typeof cfg.pcCode!=='string'||!cfg.pcCode||cfg.pcCode.length>512||typeof chrome.runtime.id!=='string'||!chrome.runtime.id)return false;
    const binding=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['YTM_AGENT_WAKE_LOCAL_CONFIG_V1',chrome.runtime.id,origin,cfg.token,cfg.pcCode]))));
    if(!live())return false;
    const e=await current(binding);
    if(!e||!live()||['scope','instance','role','grantId','generation'].some(k=>e[k]!==n[k])||n.issuedAt<e.issuedAt||n.expiresAt>e.expiresAt)return false;
    const pub=await crypto.subtle.importKey('raw',bytes(e.publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    const payload=new TextEncoder().encode(JSON.stringify([domain,n.kind,n.scope,n.instance,n.role,n.grantId,n.generation,n.nonce,n.issuedAt,n.expiresAt]));
    if(!live()||!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,bytes(n.signature),payload)||!live())return false;
    // MUST atomically compare the current pinned enrollment and explicit
    // owner consent, check durable clock high-water and mark this nonce used.
    // Unknown commit outcomes fail closed, never fall back to an in-memory set.
    const expected=Object.freeze({generation,origin,token:cfg.token,pcCode:cfg.pcCode,
      confirm:async()=>{if(!live())return false;const fresh=await current(binding);return !!fresh&&fields.every(k=>e[k]===fresh[k])&&live();},
      claim:async()=>{if(!live())return false;
        return await claimDurably(Object.freeze({binding,enrollment:e,nonce:n.nonce,issuedAt:n.issuedAt,expiresAt:n.expiresAt,observedAt:high}))===true&&live();},live});
    // A verified notice may only request an ordinary reconnect. Existing
    // authentication, explicit disabled settings, timers and sockets win.
    return await ensureAgentExpected(expected)===true;
  }catch{return false;}};
}

// Staged composition boundary for a future qualified broker client. Enrollment
// is admitted only while this exact normal authenticated relay is still
// current. It cannot open a wake transport or detach a live relay socket.
function createQualifiedAgentWakeLocal({enabled=false,verifyCurrentAuthority,clock=Date.now,dbFactory}={}){
  if(enabled!==true)return Object.freeze({installFromAuthenticatedRelay:async()=>false,receiveNotice:async()=>false,revoke:async()=>false});
  const store=createAgentWakeEnrollmentStore({enabled:true,verifyCurrentAuthority,clock,dbFactory});
  const receiveNotice=createAgentBrokerReconnectReceiver({enabled:true,readCurrentEnrollment:store.readCurrentEnrollment,claimDurably:store.claimDurably,clock});
  async function installFromAuthenticatedRelay(pin){try{
    const generation=agentGeneration,ws=agentWs;
    const current=()=>generation===agentGeneration&&ws&&agentWs===ws&&agentAuthed===true&&ws.readyState===1;
    async function binding(){
      if(!current())return null;
      const cfg=await chrome.storage.local.get(['relayUrl','token','pcCode','agent']);
      const origin=relayOrigin(cfg.relayUrl,false);
      if(!current()||cfg.agent===false||!origin.startsWith('https://')||typeof cfg.token!=='string'||!cfg.token||typeof cfg.pcCode!=='string'||!cfg.pcCode||pcCodeNow!==cfg.pcCode||agentScope!==origin+'|'+cfg.token)return null;
      const key=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['YTM_AGENT_WAKE_LOCAL_CONFIG_V1',chrome.runtime.id,origin,cfg.token,cfg.pcCode]))));
      return current()?key:null;
    }
    const key=await binding();if(!key||pin?.binding!==key||!current()||!await store.installVerified(pin))return false;
    return current()&&await binding()===key&&current();
  }catch{return false;}}
  return Object.freeze({installFromAuthenticatedRelay,receiveNotice,revoke:store.revoke});
}

let agentEnrollmentBridge=null;
async function ensureAgent() { return ensureAgentExpected(null); }

async function ensureAgentExpected(expected) {
  const generation = agentGeneration;
  if(expected&&(expected.generation!==generation||!expected.live()))return;
  const { agent } = await chrome.storage.local.get('agent');
  const cfg = await getConfig();
  if (generation !== agentGeneration) return;
  let origin;
  try { origin = relayOrigin(cfg.relayUrl, cfg.allowHttp); } catch { if(expected)return;return stopAgent(); }
  // Always on (not only when no tab is open): if the tab is asleep, the phone can still wake it.
  if(expected&&(agent===false||expected.origin!==origin||expected.token!==cfg.token||expected.pcCode!==pcCodeNow||!expected.live()))return;
  if (agent === false || !cfg.token) return stopAgent();
  await loadCalendarCache(cfg,origin);
  // The minute alarm and calendar events use this same entrypoint. Honor
  // the existing reconnect timer instead of bypassing its auth cooldown.
  if (generation !== agentGeneration || agentRetry !== null || agentWs) return;
  const until = await agentAuthSession('get',undefined,!!expected);
  if (generation !== agentGeneration || agentRetry !== null || agentWs || (expected&&until===null)) return;
  const remaining = until - Date.now();
  if(expected&&until>0&&remaining>AGENT_AUTH_COOLDOWN)return;
  if (remaining > 0 && remaining <= AGENT_AUTH_COOLDOWN) { if(!expected)scheduleAgentRetry(remaining); return; }
  if(expected){
    // Explicit independent wake is never permitted to connect a changed
    // configuration or use a stale/revoked grant. Only this future gated
    // call path incurs the additional local checks.
    const fresh=await chrome.storage.local.get(['relayUrl','token','pcCode','agent']);
    if(expected.generation!==agentGeneration||agentRetry!==null||agentWs||!expected.live()||fresh.agent===false||
      relayOrigin(fresh.relayUrl,false)!==expected.origin||fresh.token!==expected.token||fresh.pcCode!==expected.pcCode||
      !await expected.claim()||expected.generation!==agentGeneration||agentRetry!==null||agentWs||pcCodeNow!==expected.pcCode||!expected.live())return;
    // A successful durable claim may outlive a local configuration change
    // whose storage.onChanged notification has not reached this worker yet.
    // Re-read after the claim and require the exact scope immediately before
    // local socket dispatch. An already consumed nonce remains consumed.
    // Check both independent stores concurrently and dispatch without an
    // additional await. Their revocation/config transitions are not atomic
    // with a local socket, so this remains an optional ordinary reconnect.
    const [committed,confirmed]=await Promise.all([chrome.storage.local.get(['relayUrl','token','pcCode','agent']),expected.confirm()]);
    if(!confirmed||expected.generation!==agentGeneration||agentRetry!==null||agentWs||!expected.live()||committed.agent===false||
      relayOrigin(committed.relayUrl,false)!==expected.origin||committed.token!==expected.token||committed.pcCode!==expected.pcCode||
      pcCodeNow!==expected.pcCode)return;
  }
  agentScope=origin+'|'+cfg.token;
  const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(cfg.token)}&role=agent`);
  agentWs = ws;
  let guarded=false;
  ws.onmessage = async (ev) => {
    if (agentWs !== ws) return;
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if(m?.type==='wake_target_proof_challenge'||m?.type==='wake_issuer_envelope'){
      const bridge=agentEnrollmentBridge;
      const current=()=>generation===agentGeneration&&agentWs===ws&&agentAuthed===true&&guarded===true&&ws.readyState===1&&agentEnrollmentBridge===bridge;
      if(bridge&&current()&&typeof ev.data==='string'&&new TextEncoder().encode(ev.data).byteLength<=8192)await bridge(m,current,reply=>ws.send(JSON.stringify(reply)));
      return;
    }
    if (m.type === 'challenge') {
      if (!pcCodeNow) return;
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pcCodeNow), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${cfg.token}|agent|${m.nonce}`));
      if (agentWs !== ws || ws.readyState !== 1) return;
      try { ws.send(JSON.stringify({ type: 'auth', proof: hex(sig) })); } catch {}
    } else if (m.type === 'authed') {
      agentAuthed = true;
      guarded=m.guarded===true;
      agentDelay = 3000;
      void agentAuthSession('clear');
      clearTimeout(agentRetry); agentRetry = null;
      clearInterval(agentPing);
      // A message every 20 s also keeps Chrome from stopping this worker.
      agentPing = setInterval(() => { try { ws.send('{"type":"ping"}'); } catch {} }, 20000);
      sendCaps(); publishCalendar();
    } else if (m.type === 'password_vault_request') {
      vaultWork=vaultWork.then(()=>passwordVaultRequest(ws,m,origin,guarded)).catch(()=>{});
    } else if (m.type === 'extension_settings_request') {
      preferenceWork=preferenceWork.then(()=>remotePreferenceRequest(ws,m,origin,guarded)).catch(()=>{});
    } else if (m.type === 'chrome_tabs_request') {
      await remoteTabsRequest(ws,m,origin,guarded);
    } else if (m.type === 'wake') {
      openMusicTab();
    } else if (m.type === 'site') {
      openSite(m.site, !!m.swap).catch(() => {});
    }
  };
  ws.onclose = (ev) => {
    if (agentWs !== ws) return;
    agentWs = null; agentAuthed = false; lastCalendarPublish=null; vaultPairCancel();
    clearInterval(agentPing); agentPing = null;
    const wait = ev.code === 4003 ? AGENT_AUTH_COOLDOWN : agentDelay;
    if (ev.code === 4003) void agentAuthSession('set', Date.now() + wait);
    agentDelay = Math.min(agentDelay * 2, 60000);
    scheduleAgentRetry(wait);
  };
  ws.onerror = () => {};
  // True confirms only local dispatch, NOT authentication or availability.
  return expected?true:undefined;
}

// ---- events ----

chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
  if(msg?.type!=='local-password-vault'||sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL('options.html')||(sender.documentLifecycle&&sender.documentLifecycle!=='active'))return;
  vaultWork=vaultWork.then(()=>localPasswordVault(msg,sender)).then(sendResponse,()=>sendResponse(vaultAuthFailure())).catch(()=>{});
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'ota-check') { checkForUpdate({ force: !!msg.force }).then(sendResponse, () => sendResponse(null)); return true; }
  if (msg.type === 'calendar-open' && sender.url === chrome.runtime.getURL('options.html')) {
    (async () => {
      await getConfig(); if (!calendarOn) return { ok: false };
      await chrome.tabs.create({ url: 'https://calendar.google.com/calendar/u/0/r/agenda', active: true });
      return { ok: true };
    })().then(sendResponse, () => sendResponse({ ok: false })); return true;
  }
  if (msg.type === 'ota-status') { summary().then(sendResponse, () => sendResponse(null)); return true; }
});

const lastActivation = new Map();   // tabId -> time, so one tab gets at most one synthetic click per 30 s
async function giveActivation(tabId, x, y) {
  const now = Date.now();
  if (now - (lastActivation.get(tabId) || 0) < 30000) return false;
  const { sound } = await chrome.storage.local.get('sound');
  if (sound !== true || !chrome.debugger || !(await chrome.permissions.contains({ permissions: ['debugger'] }).catch(() => false))) return false;
  lastActivation.set(tabId, now);
  const target = { tabId };
  try { await chrome.debugger.attach(target, '1.3'); } catch { return false; }   // e.g. DevTools is already open on that tab
  try {
    const send = (method, params) => chrome.debugger.sendCommand(target, method, params);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    return true;
  } catch { return false; }
  finally { chrome.debugger.detach(target).catch(() => {}); }
}
let lastPhoneCheck = 0;
// Optional status messages from the running payload (shown on the settings page).
if (chrome.runtime.onUserScriptMessage) {
  chrome.runtime.onUserScriptMessage.addListener((msg, sender, sendResponse) => {
    if (msg && (msg.type === 'calendar-grab' || msg.type === 'calendar-check')) {
      (async () => {
        const tab = sender.tab;
        const cfg=await chrome.storage.local.get('calendar');
        if(!tab||sender.frameId!==0||!/^https:\/\/calendar\.google\.com\/calendar\//.test(sender.url||'')||!cfg.calendar||!(await chrome.permissions.contains({origins:[CAL]})))return false;
        if(msg.type==='calendar-check')return true;
        const source=(new URL(sender.url).pathname.match(/\/u\/(\d+)\//)||[])[1]||'0';
        const ok=await calendarQueue(()=>saveCalendarTab(tab.id,source,msg));
        if(ok){await ensureAgent();publishCalendar();}return ok;
      })().then(ok => sendResponse({ ok }), () => sendResponse({ ok: false })); return true;
    }
    if (msg && msg.type === 'claim-check') {
      // A YouTube tab waits for a video to play before taking the connection, unless we just opened it for the phone.
      const id = sender && sender.tab && sender.tab.id;
      const until = claimTabs.get(id) || 0;
      if (until > Date.now()) claimTabs.delete(id);
      sendResponse({ claim: until > Date.now() });
      return true;
    }
    if (msg && msg.type === 'activate') {
      // Chrome only lets a tab play sound after a real click or key press in it. A tab opened from the
      // phone has had none, so (only if the person turned this on in settings) send one real click.
      const tab = sender && sender.tab;
      const x = Number(msg.x), y = Number(msg.y);
      if (tab && /^https:\/\/(music|www)\.youtube\.com\//.test(tab.url || '') && Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < 10000 && y < 10000) {
        giveActivation(tab.id, x, y).then((ok) => { try { sendResponse({ ok }); } catch { /* gone */ } });
        return true;
      }
      sendResponse({ ok: false });
      return;
    }
    if (msg && msg.type === 'ota-check') {
      // "Refresh" on the phone: look for an update now (at most every 30 seconds).
      if (Date.now() - lastPhoneCheck > 30000) { lastPhoneCheck = Date.now(); checkForUpdate({ force: false }); }
      return;
    }
    if (msg && msg.type === 'pc-status' && typeof msg.state === 'string') {
      chrome.storage.local.set({ pcStatus: { state: msg.state.slice(0, 20), version: String(msg.version || '').slice(0, 20), at: Date.now() } });
    }
  });
}

chrome.tabs.onRemoved.addListener(async (id) => {
  await calendarQueue(async()=>{if(calendarTabs.delete(id))publishCalendar();});
  const tabs = await chrome.tabs.query({ url: siteMatches() }).catch(() => []);
  if (!tabs.length) chrome.storage.local.set({ pcStatus: { state: 'no-tab', version: '', at: Date.now() } });
  ensureAgent().catch(() => {});
});

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if(info.url&&!info.url.startsWith('https://calendar.google.com/')&&calendarTabs.delete(tabId))publishCalendar();
  if (info.url && info.url.startsWith('https://music.youtube.com/')) { ensureAgent().catch(() => {}); pinTabs(); }
  if (info.status !== 'complete' || !tab.url || !(tab.url.startsWith('https://music.youtube.com/') || (calendarOn&&tab.url.startsWith('https://calendar.google.com/')))) return;
  const { ota = {} } = await chrome.storage.local.get('ota');
  if (Date.now() - (ota.checkedAt || 0) > 120000) checkForUpdate();
});

chrome.permissions.onAdded.addListener(() => { ensureRegistered().catch(() => {}); });
chrome.permissions.onRemoved.addListener(() => { getConfig().then(async () => { if (!calendarOn) await calendarQueue(clearCalendarCache); return ensureRegistered(); }).catch(() => {}); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.calendar) {
    getConfig().then(async()=>{if(!calendarOn)await calendarQueue(clearCalendarCache);else await ensureAgent();publishCalendar();}).catch(()=>{});checkForUpdate({force:true});
  }
  if (area === 'local' && changes.youtube) { checkForUpdate({ force: true }); getConfig().then(sendCaps).catch(() => {}); }
  if (area === 'local' && (changes.relayUrl || changes.token || changes.allowHttp || changes.pcCode)) checkForUpdate({ force: true });
  if (area === 'local' && (changes.relayUrl || changes.token || changes.allowHttp || changes.pcCode || changes.agent)) { if(changes.relayUrl||changes.token||changes.pcCode){vaultChallenges.clear();chrome.storage.local.set({passwordVault:null}).catch(()=>{});} if(changes.relayUrl||changes.token){calendarCache=null;calendarScope='';calendarTabs.clear();} stopAgent(); ensureAgent().catch(() => {}); }
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
  checkForUpdate({ force: true });
});
// A local, owner-enabled startup check for stale workers after an unpacked update.
function newerShellVersion(candidate, running) {
  const valid = v => typeof v === 'string' && /^\d+(\.\d+){1,3}$/.test(v) && v.split('.').every(n => Number(n) <= 65535 && String(Number(n)) === n);
  if (!valid(candidate) || !valid(running)) return false;
  const a = candidate.split('.').map(Number), b = running.split('.').map(Number);
  for (let i=0; i<4; i++) {
    const diff=(a[i]||0)-(b[i]||0);
    if (diff) return diff>0;
  }
  return false;
}
async function reloadStaleShellAtStartup() {
  const saved = await chrome.storage.local.get(['reloadShellAtStartup','shellReloadAttempt']);
  if (saved.reloadShellAtStartup !== true) return false;
  const target = chrome.runtime.getManifest().version;
  if (!newerShellVersion(target,SHELL_BUILD)) return false;
  // One attempt per target version, persisted across worker and browser restarts.
  if (saved.shellReloadAttempt?.target === target) return false;
  await chrome.storage.local.set({shellReloadAttempt:{target,from:SHELL_BUILD,at:Date.now()}});
  chrome.runtime.reload();
  return true;
}
chrome.runtime.onStartup.addListener(async () => {
  try { if (await reloadStaleShellAtStartup()) return; } catch { /* Keep the current shell usable. */ }
  checkForUpdate(); ensureAgent().catch(() => {});
});
chrome.alarms.create('ota-check', { periodInMinutes: CHECK_EVERY_MINUTES, delayInMinutes: 1 });
chrome.alarms.create('agent-check', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'ota-check') checkForUpdate();
  if (a.name === 'agent-check') { ensureAgent().catch(() => {}); pinTabs(); publishCalendar(true); }
});

pinTabs();

// A worker restart only needs to make sure the saved copy is registered; it does not hit the network.
ensureRegistered().catch(() => {});
