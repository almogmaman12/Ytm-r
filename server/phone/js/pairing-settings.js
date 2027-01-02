/* ---------- pairing ---------- */
function chosenChromeProfile(){
  if(!getToken()||!getCode())return '';
  try{const saved=JSON.parse(localStorage.getItem('ytmrChromeProfile')||'null');return saved?.scope===getToken()&&/^(?:Default|Profile [1-9][0-9]{0,5})$/.test(saved.id)?saved.id:'';}catch{return '';}
}
let chromeProfileRequest='',chromeProfileLaunchRequest='',chromeProfileTimer=null,chromeProfileLaunchTimer=null;
function chromeProfileRefresh(){
  $('chromeProfilePanel').hidden=!getToken()||!getCode();
  if($('chromeProfilePanel').hidden||chromeProfileRequest)return;
  $('chromeProfileChoice').disabled=true;$('chromeProfileRefresh').disabled=true;
  $('chromeProfileStatus').textContent='Loading Chrome profiles…';
  chromeProfileRequest=reqId();
  if(!rawCmd('native_status',{request:chromeProfileRequest})){chromeProfileRequest='';$('chromeProfileRefresh').disabled=false;$('chromeProfileStatus').textContent='Relay unavailable.';return;}
  chromeProfileTimer=setTimeout(()=>{chromeProfileRequest='';$('chromeProfileRefresh').disabled=false;$('chromeProfileStatus').textContent='Companion did not respond. Try Refresh.';},10000);
}
function chromeProfileReceive(m){
  if(chromeProfileLaunchRequest&&m.request===chromeProfileLaunchRequest){
    clearTimeout(chromeProfileLaunchTimer);chromeProfileLaunchRequest='';
    toast(m.error||m.actionMessage||'Chrome launch not confirmed.');return true;
  }
  if(!chromeProfileRequest||m.request!==chromeProfileRequest)return false;
  clearTimeout(chromeProfileTimer);chromeProfileRequest='';$('chromeProfileRefresh').disabled=false;
  const select=$('chromeProfileChoice'),saved=chosenChromeProfile(),state=m.data?.state;
  select.replaceChildren(new Option('Chrome default (automatic)',''));
  const profiles=state?.controls===true&&Array.isArray(state.chromeProfiles)?state.chromeProfiles:[];
  for(const p of profiles)select.add(new Option(p.name+' ('+p.id+')',p.id));
  if(saved&&!profiles.some(p=>p.id===saved))select.add(new Option(saved+' (currently unavailable)',saved));
  select.value=saved;
  select.disabled=!state?.controls||!Array.isArray(state.chromeProfiles);
  $('chromeProfileStatus').textContent=m.error||(!state?.controls?'Connect the companion and enable Windows controls.':!Array.isArray(state.chromeProfiles)?'Update the Windows companion to load Chrome profiles.':profiles.length?'Saved on this phone for this connection.':'No standard Chrome profiles found. Open Chrome locally first.');
  return true;
}
$('chromeProfileRefresh').onclick=chromeProfileRefresh;
$('chromeProfileChoice').onchange=()=>{
  if(!getToken()||!getCode())return;
  const id=$('chromeProfileChoice').value;
  try{if(id)localStorage.setItem('ytmrChromeProfile',JSON.stringify({scope:getToken(),id}));else localStorage.removeItem('ytmrChromeProfile');}
  catch{toast('Could not save Chrome profile.');return;}
  $('chromeProfileStatus').textContent=id?'Selected profile saved.':'Chrome default restored.';
  toast('Chrome launch preference saved.');
};
function launchChosenChrome(site){
  const profile=chosenChromeProfile();
  if(!profile||chromeProfileLaunchRequest)return false;
  if(ws?.readyState!==1||!ws.phoneAuthed){commandFailure('chrome_open','not_sent',()=>launchChosenChrome(site));return false;}
  chromeProfileLaunchRequest=reqId();
  if(!rawCmd('native_action',{request:chromeProfileLaunchRequest,action:'chrome_profile_open',value:{profile,site}})){chromeProfileLaunchRequest='';return false;}
  chromeProfileLaunchTimer=setTimeout(()=>{chromeProfileLaunchRequest='';toast('No Chrome launch confirmation.');},15000);
  toast('Opening selected Chrome profile…');return true;
}
function rawCmd(c, value) {   // like cmd(), but works while the PC is offline
  if(c==='native_action'&&value?.action==='chrome_open'&&chosenChromeProfile())value={...value,action:'chrome_profile_open',value:{profile:chosenChromeProfile(),site:'chrome'}};
  if(phonePaused)return false;
  const protectedCheck=ws?.relayDegraded===true&&c==='connection_check'&&!!getToken()&&!!getCode()&&
    phoneContextMatches(ws)&&value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===1&&
    typeof value.request==='string'&&/^[A-Za-z0-9_-]{1,32}$/.test(value.request);
  if(ws?.relayDegraded&&!protectedCheck){toast(phoneLocale==='he'?'הפעולה זמינה רק לאחר התאוששות מסד הנתונים.':'Available after database recovery.');return false;}
  if (!ws || ws.readyState !== 1 || !ws.phoneAuthed) { if(c==='native_action')commandFailure(c,'not_sent',null);else toast('Not connected. Reconnecting…');return false; }
  try{const expiresAt=Date.now()+(ws.serverOffset||0)+10000;ws.send(JSON.stringify({type:'cmd',cmd:c,value,...(protectedCheck||['native_action','chrome_tabs','pc_files'].includes(c)?{expiresAt}:{})}));return true;}catch{if(c==='native_action')commandFailure(c,'not_sent',null);return false;}
}
let pairTimer = null;
function showPairCode(m) {
  clearInterval(pairTimer);
  const code = String(m.code || '');
  $('pairCode').textContent = code.slice(0, 4) + '-' + code.slice(4);
  $('pairShow').hidden = false;
  let left = Number(m.ttl) || 120;
  const tick = () => {
    if (left <= 0) { clearInterval(pairTimer); $('pairShow').hidden = true; return; }
    $('pairHelp').textContent = `On the other phone, open ${location.host}, tap "I have a pairing code" and type this. It works once and expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`;
    left--;
  };
  tick(); pairTimer = setInterval(tick, 1000);
}
function ago(ms) {
  const m = Math.round(ms / 60000);
  return m < 2 ? 'just now' : m < 90 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
}
function showPairedProfile(profile){$('pairedProfile').textContent='Music permissions: '+({full:'Full music control',dj:'DJ controls',viewer:'Read only'}[profile]||'Restricted');}
function renderDevices(list){
  const ul=$('devList');ul.textContent='';
  for(const d of list||[]){
    const li=document.createElement('li');li.className='device-card';
    const head=document.createElement('div'),icon=document.createElement('span'),name=document.createElement('div'),seen=document.createElement('small'),status=document.createElement('span');
    head.className='device-head';icon.className='device-icon';icon.innerHTML='<svg class="i" viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/></svg>';name.className='n';name.textContent=d.name;seen.textContent=d.online?'Connected now':'Last seen '+ago(d.ago);name.append(seen);status.className='device-status'+(d.paused?' is-paused':'');status.textContent=d.paused?'Paused':d.online?'Connected':'Offline';head.append(icon,name,status);li.append(head);
    const access=document.createElement('div'),copy=document.createElement('div'),note=document.createElement('small'),toggle=document.createElement('button');
    access.className='device-access-row';copy.className='device-access-copy';copy.textContent='Calendar access';note.textContent=d.paused?'Saved permission applies when resumed':'Read-only events and schedule';copy.append(note);toggle.type='button';toggle.textContent=d.calendar?'Allowed':'Off';toggle.setAttribute('aria-pressed',String(!!d.calendar));toggle.onclick=()=>{
      const change=()=>{if(rawCmd('device_access',d.id+':calendar:'+(d.calendar?'0':'1')))toast('Updating calendar access…');};
      if(d.calendar)change();else phoneConfirm('Share your calendar?','Allow '+d.name+' to view your calendar events, including event titles and times.','Allow access',change);
    };access.append(copy,toggle);li.append(access);
    const profileRow=sysEl('div','device-access-row'),profileCopy=sysEl('div','device-access-copy','Permission profile'),profileNote=sysEl('small','','Music permissions only · Windows and updates remain owner-only');
    profileCopy.append(profileNote);const profileSelect=sysEl('select');profileSelect.setAttribute('aria-label','Permission profile for '+d.name);
    const choices=[['full','Full music control'],['dj','DJ controls'],['viewer','Read only']];
    for(const [value,label] of choices){const option=sysEl('option','',label);option.value=value;profileSelect.append(option);}
    profileSelect.value=d.profile||'full';profileSelect.onchange=()=>{const selected=profileSelect.value;profileSelect.value=d.profile||'full';phoneConfirm('Change phone permissions?',d.name+' will receive '+choices.find(x=>x[0]===selected)[1]+'. Calendar access remains separate.','Save profile',()=>rawCmd('device_profile',d.id+':'+selected));};
    profileRow.append(profileCopy,profileSelect);li.append(profileRow);
    const actions=document.createElement('div'),pause=document.createElement('button'),remove=document.createElement('button');actions.className='device-actions';pause.type=remove.type='button';pause.className='device-pause';pause.textContent=d.paused?'Resume access':'Pause access';pause.onclick=()=>{if(rawCmd('device_access',d.id+':paused:'+(d.paused?'0':'1')))toast(d.paused?'Resuming device…':'Pausing device…');};
    remove.className='secondary danger';remove.textContent='Remove';remove.onclick=()=>phoneConfirm('Remove device?','Remove '+d.name+' permanently. It will need a new pairing code.','Remove',()=>rawCmd('device_revoke',d.id));
    const history=document.createElement('button');history.type='button';history.className='device-history';history.textContent='Activity history';history.onclick=()=>activityOpen(d.id,d.name);actions.append(pause,remove,history);li.append(actions);ul.append(li);
  }
  if(!list||!list.length){const li=document.createElement('li');li.className='small';li.textContent='No paired phones yet.';ul.append(li);}
}
$('pairNew').onclick = () => rawCmd('pair_start');
$('devLeave').onclick=()=>{if(confirm('Sign out of this phone? You will need a new pairing code.')){if(rawCmd('device_leave'))toast('Signing out…');}};
$('pairToggle').onclick = () => { $('pairBox').hidden = !$('pairBox').hidden; if (!$('pairBox').hidden) setTimeout(() => $('pairInput').focus(), 50); };
$('pairGo').onclick = () => {
  const code = $('pairInput').value.toUpperCase().replace(/[^A-Z2-9]/g, '');
  if (code.length !== 8) return toast('The code has 8 letters and numbers.');
  $('pairGo').disabled = true;
  let ok = false;
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=phone&pair=${code}`);
  sock.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'paired' && m.device) { ok = true; setDevice(m.device); $('pairInput').value = ''; show(); toast('Paired. This phone is connected.'); }
  };
  sock.onclose = (ev) => {
    $('pairGo').disabled = false;
    if (ok) return;
    const consumed=ev.code===1013&&['registration unconfirmed','pairing unavailable'].includes(ev.reason)||ev.code===4007;
    if(consumed){
      // The server consumed this one-use code; do not invite another attempt
      // with it. Avoid erasing a different code entered during the request.
      if($('pairInput').value.toUpperCase().replace(/[^A-Z2-9]/g,'')===code)$('pairInput').value='';
      toast(ev.code===4007?'Too many phones are paired. Remove one, then request a new pairing code.':'Pairing could not be confirmed. Ask the owner for a new pairing code.');
      return;
    }
    toast(ev.code === 4006 ? 'That code is wrong or has expired.' : 'Could not pair. Check the code and your connection.');
  };
  sock.onerror = () => { try { sock.close(); } catch {} };
};
$('pairInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pairGo').click(); });

/* ---------- setup + settings ---------- */
$('saveToken').onclick = () => {
  const t = $('tokenInput').value.trim();
  if (!TOKEN_RE.test(t)) return toast('That token looks wrong. It has 20 or more letters, numbers, - or _ and no spaces.');
  setToken(t); show();
};
$('tokenInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('saveToken').click(); });
$('settingsBtn').onclick = () => { settingsHomeScroll=0;$('settingsSearch').value='';phoneSettingsPage(-1); const paired = !getToken() && !!getDevice(); $('ownerPhones').hidden = paired; $('pairedInfo').hidden = !paired; $('forget').hidden = paired; $('changeCode').hidden = paired; if (!paired) rawCmd('device_list'); $('deviceName').value = getName(); cmd('block_list'); $('settings').showModal(); $('deviceName').blur(); };
$('deviceName').onchange = () => {
  const n = $('deviceName').value.replace(/[^\p{L}\p{N} ._'’-]/gu, '').trim().slice(0, 24);
  $('deviceName').value = n;
  try { n ? localStorage.setItem('deviceName', n) : localStorage.removeItem('deviceName'); } catch {}
  sendName(true);phoneSettingsStatus();
};
$('codeOk').onclick = () => {
  const c = $('codeInput').value;
  if (!c) return;
  setCode(c); needCode = false;
  $('codeDlg').close();
  reconnectNow();
};
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('codeOk').click(); });
$('codeCancel').onclick = () => $('codeDlg').close();
$('changeCode').onclick = () => { $('settings').close(); askCode('Enter the new access code.'); };
$('tapPcBtn').onclick=()=>{if(cmd('activate_sound')){toast('Requesting a tap on the PC…');$('tapPcBtn').disabled=true;setTimeout(()=>{$('tapPcBtn').disabled=false;},3000);}};
$('wakeBtn').onclick = () => {
  if(chosenChromeProfile()){launchChosenChrome('ytm');return;}
  if(cmd('open_music'))toast('Asking your PC to wake YouTube Music…');
};
$('radioBtn').onclick = () => {
  buzz();
  const yt = last && last.site === 'yt';
  pick('Start a radio', [
    { value: 'song', label: 'Song radio', sub: 'Songs like the one playing' },
    { value: 'artist', label: 'Artist radio', sub: yt ? 'Only on YouTube Music' : 'This artist and similar ones', disabled: yt },
  ], null, (v) => { if (cmd(v === 'artist' ? 'artist_radio' : 'radio', 'current')) toast(v === 'artist' ? 'Starting artist radio…' : 'Starting a radio…'); });
};
$('artistRadioBtn').onclick = () => {
  buzz();
  const id = String(lastQuery || '').slice(5);
  if (/^UC/.test(id) && cmd('artist_radio', id)) { toast('Starting artist radio…'); setView('playing'); }
};
$('relatedBtn').onclick=()=>{buzz();browseCache.delete('related:current');openBrowsePage({kind:'related',title:'Similar songs',subtitle:last?.title?'Inspired by '+last.title:'Discover more music',thumb:last?.art||''},'related:current','related','current');};
$('artistBtn').onclick = () => {
  buzz();
  const raw = (last && last.artist) || '';
  // "Artist A, Artist B" or "Artist • Album": take the first name.
  const name = raw.split(/\s*(?:,|&|•|·| feat\.? | ft\.? | x )\s*/i)[0].trim();
  if (!name) return toast('Nothing is playing, so there is no artist to open.');
  browseReset();setView('search');
  searchKind = 'artist';
  document.querySelectorAll('#kinds .chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.kind === 'artist')));
  $('q').value = name;
  autoArtist = name;
  $('searchForm').requestSubmit();
};

/* ---------- do-not-play list ---------- */
/* ---------- force refresh ---------- */
let refreshPending = false, refreshTimer = null;
function forceRefresh() {
  buzz();browseCache.clear();
  for (const k of Object.keys(libCache)) delete libCache[k];
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(LIB_KEY)) localStorage.removeItem(k); } catch {}
  suggested = { query: '', items: [] };
  refreshPending = true;
  toast('Refreshing…');
  reconnectNow();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (refreshPending) { refreshPending = false; toast('Still waiting for your PC. Is YouTube Music open?'); } }, 10000);
}
function finishRefresh() {
  if (!refreshPending) return;
  refreshPending = false;
  clearTimeout(refreshTimer);
  cmd('refresh');
  cmd('block_list');
  if (view === 'library') loadLibrary(true);
  if(view==='search'&&phoneBrowse)browseFetch();
  toast('Refreshed');
}
$('refreshBtn').onclick = forceRefresh;
$('reloadPage').onclick = async () => {
  try { for (const k of await caches.keys()) await caches.delete(k); } catch {}
  try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch {}
  location.reload();
};
$('reloadPc').onclick = () => {
  if (!confirm('Reload YouTube Music on the PC? The music stops for a few seconds.')) return;
  if (cmd('reload_tab')) { $('settings').close(); toast('Reloading YouTube Music on the PC…'); }
};

$('blockBtn').onclick = () => {
  buzz();
  if (!last || !last.title) return toast('Nothing is playing to block.');
  $('blockText').textContent = `“${last.title}”${last.artist ? ' by ' + last.artist : ''} will be skipped whenever it comes up. You can undo it in Settings.`;
  $('blockSong').textContent = 'This song';
  $('blockArtist').textContent = last.artist ? `All of ${last.artist.slice(0, 30)}` : 'This artist';
  $('blockArtist').hidden = !last.artist;
  phoneBlockTrack=phoneTrackKey();$('blockDlg').showModal();
};
let lastBlocked = [], blockBase = null, phoneBlockTrack='';
const blockKey = (b) => b.kind + ':' + b.id;
function askBlock(what) {
  $('blockDlg').close();if(phoneBlockTrack!==phoneTrackKey())return toast('The song changed. Open the menu again.');
  blockBase = new Set(lastBlocked.map(blockKey));
  if (cmd('block_current', what)) toast(what === 'artist' ? 'Artist blocked. Skipping.' : 'Blocked. Skipping it.');
  else blockBase = null;
}
$('blockSong').onclick = () => askBlock('song');
$('blockArtist').onclick = () => askBlock('artist');
$('blockCancel').onclick = () => $('blockDlg').close();
function renderBlocklist(items) {
  lastBlocked = items || [];
  if (blockBase) {
    const fresh = lastBlocked.filter((b) => !blockBase.has(blockKey(b)));
    blockBase = null;
    if (fresh.length) toast(`Blocked “${fresh[0].title}”`, { label: 'Undo', fn: () => cmd('block_remove', blockKey(fresh[0])) });
  }
  const ul = $('blockList');
  ul.textContent = '';
  for (const b of items || []) {
    const li = document.createElement('li');
    const sp = document.createElement('span');
    sp.textContent = b.title;
    const kind = document.createElement('small');
    kind.textContent = b.kind === 'artist' ? ' (artist)' : ' (song)';
    sp.append(kind);
    const rm = document.createElement('button');
    rm.type = 'button'; rm.textContent = 'Allow again';
    rm.onclick = () => cmd('block_remove', `${b.kind}:${b.id}`);
    li.append(sp, rm);
    ul.append(li);
  }
  $('blockNote').textContent = (items || []).length ? 'These are skipped automatically. Songs you pick yourself on the phone still play.' : 'Nothing blocked. Use “Never play…” on the Playing screen.';
}

/* ---------- search suggestions and history ---------- */
const getHistory = () => { try { return JSON.parse(localStorage.getItem('searchHistory') || '[]').filter((x) => typeof x === 'string').slice(0, 10); } catch { return []; } };
function remember(q) {
  const list = [q, ...getHistory().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 10);
  try { localStorage.setItem('searchHistory', JSON.stringify(list)); } catch {}
}
let suggestTimer = null, suggested = { query: '', items: [] };
function drawSuggest() {
  const box = $('suggest');
  const text = $('q').value.trim();
  box.textContent = '';
  if(collectionProtected()){box.hidden=true;return;}
  const hist = getHistory();
  let rows;
  if (!text) rows = hist.map((t) => ({ t, h: true }));
  else {
    const lc = text.toLowerCase();
    const fromHist = hist.filter((x) => x.toLowerCase().startsWith(lc) && x.toLowerCase() !== lc).map((t) => ({ t, h: true }));
    const remote = suggested.query === text ? suggested.items.map((t) => ({ t, h: false })) : [];
    const seen = new Set();
    rows = [...fromHist, ...remote].filter((r) => { const k = r.t.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
  }
  for (const r of rows) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const ic = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); ic.setAttribute('class', 'i');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use'); use.setAttribute('href', r.h ? '#i-clock' : '#i-search');
    ic.append(use);
    const span = document.createElement('span'); span.textContent = r.t;
    b.append(ic, span);
    b.onclick = () => { buzz(); $('q').value = r.t; $('searchForm').requestSubmit(); };
    li.append(b);
    box.append(li);
  }
  if (!text && hist.length) {
    const li = document.createElement('li'); li.className = 'clear';
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Clear search history';
    b.onclick = () => { try { localStorage.removeItem('searchHistory'); } catch {} drawSuggest(); };
    li.append(b); box.append(li);
  }
  box.hidden = !rows.length;
}
function renderSuggest(m) {
  if(collectionProtected()||!collectionCacheIdentity())return;
  suggested = { query: m.query, items: m.items || [] };
  if (document.activeElement === $('q')) drawSuggest();
}
$('q').addEventListener('focus', drawSuggest);
$('q').addEventListener('input', () => {
  drawSuggest();
  clearTimeout(suggestTimer);
  const text = $('q').value.trim();
  if (collectionProtected()||text.length < 2) return;
  suggestTimer = setTimeout(() => cmd('suggest', text), 250);
});
$('q').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('q')) $('suggest').hidden = true; }, 200));

/* ---------- plain-language repair note ---------- */
const BROKEN = {
  'Player': "the player can't be controlled, so play, pause and skip may not work",
  'Volume': 'the volume slider may not work',
  'Page navigation': "tapping a song may change only the audio, not the YouTube Music page",
  'Queue (read)': "the phone can't read YouTube Music's queue",
  'Queue (change access)': 'jumping, removing and reordering in the real queue may not work',
  'Queue entries': "adding songs to the real queue may fail, so they wait on the phone instead",
  'Queue add and remove': 'adding songs to the real queue is not working',
  'Search': 'search is not working',
  'Library (signed in)': "your library won't load (is YouTube Music signed in on the PC?)",
  'Home page': "the Home recommendations won't load",
  'Related songs': 'similar songs and radio suggestions may not work',
};
function showRepair(checks) {
  const box = $('repair');
  const bad = (checks || []).filter((c) => !c.ok);
  box.textContent = '';
  if (!bad.length) { box.classList.remove('on'); return; }
  const head = document.createElement('b');
  head.textContent = bad.length === checks.length ? "Nothing is working right now" : 'Some things are not working';
  const body = document.createElement('div');
  body.textContent = 'YouTube Music may have changed something. ' + bad.map((c) => BROKEN[c.name] || c.name).join('; ') + '. '
    + (bad.length === checks.length ? '' : 'Everything else still works. ') + 'The fix is a code update on your relay.';
  const again = document.createElement('button'); again.type = 'button'; again.textContent = 'Check again';
  again.onclick = () => { box.classList.remove('on'); cmd('health', 'quick'); };
  const hide = document.createElement('button'); hide.type = 'button'; hide.textContent = 'Dismiss';
  hide.onclick = () => box.classList.remove('on');
  box.append(head, body, again, hide);
  box.classList.add('on');
}
let autoTimer = null;
function scheduleAutoCheck() {
  // Once the PC connects, and the version changed or it was a while ago, run the quick check quietly.
  let lastRun = 0, ver = '';
  try { lastRun = Number(localStorage.getItem('autoCheckAt') || 0); ver = localStorage.getItem('autoCheckVer') || ''; } catch {}
  const due = Date.now() - lastRun > 30 * 60 * 1000 || (pcVer && pcVer !== ver);
  if (!due) return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    if (!wasOnline) return;
    try { localStorage.setItem('autoCheckAt', String(Date.now())); localStorage.setItem('autoCheckVer', pcVer); } catch {}
    cmd('health', 'quick');
  }, 6000);
}

/* ---------- connection check ---------- */
let healthTimer = null;
function runHealth(deep) {
  $('maint').open = true;
  $('healthList').textContent = '';
  $('healthNote').textContent = deep ? 'Running the deep check…' : 'Checking…';
  $('healthQuick').disabled = $('healthDeep').disabled = true;
  if (!cmd('health', deep ? 'deep' : 'quick')) { $('healthNote').textContent = 'Not connected to your PC.'; $('healthQuick').disabled = $('healthDeep').disabled = false; return; }
  clearTimeout(healthTimer);
  healthTimer = setTimeout(() => {
    $('healthNote').textContent = 'No answer. Is YouTube Music open on the PC?';
    $('healthQuick').disabled = $('healthDeep').disabled = false;
  }, 30000);
}
function renderHealth(checks) {
  clearTimeout(healthTimer);
  $('healthQuick').disabled = $('healthDeep').disabled = false;
  const list = $('healthList');
  list.textContent = '';
  let bad = 0;
  for (const c of checks) {
    const li = document.createElement('li');
    const mark = document.createElement('span'); mark.className = c.ok ? 'ok' : 'bad'; mark.textContent = c.ok ? '✓' : '✗';
    const box = document.createElement('span');
    box.textContent = c.name;
    const d = document.createElement('span'); d.className = 'd'; d.textContent = c.detail;
    box.append(d);
    li.append(mark, box);
    list.append(li);
    if (!c.ok) bad++;
  }
  showRepair(checks);
  $('healthNote').textContent = bad ? `${bad} of ${checks.length} checks failed. Details are below.` : `All ${checks.length} checks passed.`;
}
$('healthQuick').onclick = () => runHealth(false);
$('healthDeep').onclick = () => runHealth(true);

/* ---------- long-press hints (like Android's own) ---------- */
// Hold a button for about half a second to read what it does. The tap that follows the hold is ignored.
const TIPS = {
  siteBtn: 'Open or switch YouTube and YouTube Music on the PC', refreshBtn: 'Force refresh: reload this page and the PC tab', settingsBtn: 'Settings',
  srcChip: 'Which site is playing. Tap to open or switch', adSkip: 'Skip the ad', prev: 'Previous song', back10: 'Back 10 seconds', toggle: 'Play or pause',
  fwd10: 'Forward 10 seconds', next: 'Next song', wakeBtn: 'Ask the PC to open or wake YouTube Music', tapPcBtn: 'Send a tap to a safe blank spot on the PC tab to unlock sound', likeBtn: 'Like this song', shuffleBtn: 'Shuffle the queue',
  repeatBtn: 'Repeat: off, all or one song', speedBtn: 'Playback speed', sleepBtn: 'Sleep timer: stop the music after a while', radioBtn: 'Start a radio from this song or artist', boostBtn: 'Volume boost: louder than 100%',
  relatedBtn: 'Show similar songs', artistBtn: "Open this artist's page", plBtn: 'Add this song to one of your playlists', blockBtn: 'Never play this song or artist',
  libRefresh: 'Reload this list', clearBtn: 'Clear everything coming up', selectBtn: 'Select several songs at once', editBtn: 'Reorder songs by dragging',
  saveQueue: 'Save the queue as a playlist in YouTube Music', miniToggle: 'Play or pause', miniNext: 'Next song', backBtn: 'Go back',
  selTop: 'Move the selected songs to the top of the queue', selBottom: 'Move the selected songs to the end of the queue', selRemove: 'Remove the selected songs from the queue',
  selDone: 'Finish selecting', healthQuick: 'Check that each part of the site is working', healthDeep: 'Longer check that also tries adding and removing a song',
  reloadPage: 'Reload this phone page', reloadPc: "Reload the PC's YouTube tab", changeCode: 'Change the code this phone uses', forget: 'Forget this PC on this phone',
};
for (const [id, t] of Object.entries(TIPS)) { const el = $(id); if (el) el.dataset.tip = t; }
const NAV_TIPS = { playing: 'Now playing', search: 'Search songs, albums, artists and playlists', library: 'Your playlists, albums and recommendations', queue: 'See and change what plays next' };
document.querySelectorAll('#tabs button').forEach((b) => { b.dataset.tip = NAV_TIPS[b.dataset.view] || ''; });
const KIND_TIPS = { song: 'Search for songs', album: 'Search for albums', artist: 'Search for artists', playlist: 'Search for playlists' };
document.querySelectorAll('#kinds .chip').forEach((b) => { b.dataset.tip = KIND_TIPS[b.dataset.kind] || ''; });
const SECTION_TIPS = { home: 'Recommendations made for you', playlists: 'Your playlists', albums: 'Your saved albums', history: 'Songs you played recently' };
document.querySelectorAll('#libTabs .chip').forEach((b) => { b.dataset.tip = SECTION_TIPS[b.dataset.section] || ''; });

const tipEl = document.createElement('div');
tipEl.id = 'tip'; tipEl.setAttribute('role', 'tooltip');
document.body.append(tipEl);
let tipTimer = null, tipHide = null, pressEl = null, pressAt = null, heldEl = null;
const tipText = (el) => el.dataset.tip || el.getAttribute('aria-label') || el.getAttribute('title') || '';
// Titles that are cut off with "…": hold one to read it in full (title, then artist or details).
const TRUNC_SEL = 'ul.tracks .t, ul.tracks .s, #title, #artist, #miniTitle, #miniArtist, #blockList li span';
const isCut = (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
function fullText(el) {
  const box = el.closest('ul.tracks li') || el.closest('#mini') || el.closest('.meta');
  const pick = (sels) => sels.map((q) => box && box.querySelector(q)).filter(Boolean).map((n) => n.textContent.trim()).filter(Boolean);
  const parts = el.closest('ul.tracks li') ? pick(['.t', '.s']) : el.closest('#mini') ? pick(['#miniTitle', '#miniArtist']) : el.closest('.meta') ? pick(['#title', '#artist']) : [el.textContent.trim()];
  return (parts.length ? parts : [el.textContent.trim()]).join('\n');
}
function hideTip() { clearTimeout(tipHide); tipEl.classList.remove('show'); }
function showTip(el, text) {
  tipEl.textContent = text;
  tipEl.classList.add('show');
  const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  const x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  const y = r.top - h - 10 >= 8 ? r.top - h - 10 : r.bottom + 10;
  tipEl.style.transform = `translate(${x}px, ${y}px)`;
  clearTimeout(tipHide);
  tipHide = setTimeout(hideTip, 2400);
}
function cancelPress() { clearTimeout(tipTimer); pressEl = null; }
document.addEventListener('pointerdown', (e) => {
  hideTip(); heldEl = null; cancelPress();
  let el = e.target.closest && e.target.closest('button, [role="button"], .chip');
  let text = '', holder = null;
  if (el) {
    if (el.disabled || el.dataset.notip) return;
    text = tipText(el); holder = el;
  } else {
    const t = e.target.closest && e.target.closest(TRUNC_SEL);
    if (!t || !isCut(t)) return;
    el = t; text = fullText(t); holder = t.closest('ul.tracks li') || t;   // holding a cut-off title must not play the row
  }
  if (!text) return;
  pressEl = el; pressAt = [e.clientX, e.clientY];
  tipTimer = setTimeout(() => {
    if (pressEl !== el) return;
    heldEl = holder;
    showTip(el, text);
    buzz();
  }, 480);
}, { passive: true });
document.addEventListener('pointermove', (e) => {
  if (pressEl && !heldEl && pressAt && Math.hypot(e.clientX - pressAt[0], e.clientY - pressAt[1]) > 10) cancelPress();
}, { passive: true });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, cancelPress, { passive: true });
window.addEventListener('scroll', () => { cancelPress(); hideTip(); }, { passive: true, capture: true });
// The release after a long press would otherwise count as a tap and do the button's job.
document.addEventListener('click', (e) => {
  if (heldEl && heldEl.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); }
  heldEl = null;
}, true);
document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('button, .chip')) e.preventDefault(); });

/* ---------- save the queue as a playlist ---------- */
let saving = false;
function defaultPlaylistName() {
  const d = new Date();
  return 'Queue ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
$('saveQueue').onclick = () => {
  if(saving)return toast('A playlist is already being saved.');
  const n = new Set(siteItems.map((r) => r.videoId)).size + (last && last.title ? 1 : 0);
  $('saveInfo').textContent = `About ${n} song${n === 1 ? '' : 's'}: the one playing and everything coming up (a song queued twice is saved once). It is saved to your YouTube Music library as a private playlist.`;
  $('saveName').value = defaultPlaylistName();
  $('saveError').hidden=true;$('saveCancel').disabled=false;phoneSaveName();$('saveGo').textContent='Save';
  $('saveDlg').showModal();
  $('saveName').select();
};
$('saveCancel').onclick=()=>{if(!saving)$('saveDlg').close();};
$('saveDlg').addEventListener('cancel',e=>{if(saving)e.preventDefault();});
function phoneSaveName(){$('saveNameCount').textContent=$('saveName').value.length+' / 60';$('saveGo').disabled=saving||!$('saveName').value.trim();}
$('saveName').oninput=phoneSaveName;
$('saveName').addEventListener('keydown',e=>{if(e.key==='Enter'&&!$('saveGo').disabled){e.preventDefault();$('saveGo').click();}});
$('saveGo').onclick = () => {
  if(saving)return;
  const name = $('saveName').value.trim().slice(0, 60);
  if (!name) { $('saveName').focus(); return; }
  if (!cmd('save_playlist', name)) return;
  saving=true;$('saveCancel').disabled=true;$('saveGo').disabled=true;$('saveGo').textContent='Saving…';$('saveError').hidden=true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { if (saving) { saving = false; $('saveDlg').close(); toast('No answer from YouTube Music. The playlist may still have been created.'); } }, 25000);
};
let saveTimer = null;
function savedResult(m) {
  if (!saving) return;
  saving = false; clearTimeout(saveTimer);
  $('saveCancel').disabled=false;$('saveGo').textContent='Save';phoneSaveName();
  if (m.ok) { $('saveDlg').close();delete libCache.playlists;try{localStorage.removeItem(LIB_KEY+'playlists');}catch{} buzz(); toast(`Saved "${m.title}" with ${m.count} song${m.count === 1 ? '' : 's'}. Find it in Library → Playlists.`); }
  else {$('saveError').hidden=false;$('saveError').textContent=m.error||'Could not save the playlist.';}
}

