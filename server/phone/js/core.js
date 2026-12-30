const $ = (id) => document.getElementById(id);
const root = document.documentElement;
let ws = null, token = null, retry = 1000, retryTimer = null, lastRx = 0;
let phoneConnectTimer=null,phoneProbeTimer=null;
let phonePaused=false;
let volTimer = null, volDragging = false, volSentAt = 0;
let last = null, lastAt = 0, artUrl = '', searchTimer = null, toastTimer = null, view = 'playing', lastQuery = '';
const TOKEN_RE = /^[A-Za-z0-9_-]{20,}$/;

/* ---------- helpers ---------- */
function getToken() {
  try {
    const t = localStorage.getItem('token');
    return t && TOKEN_RE.test(t) ? t : null;
  } catch { return null; }
}
// Safe to put inside a CSS url("...") even if the address contains quotes or brackets.
function cssUrl(u) {
  return 'url("' + String(u).replace(/["\\\n\r()]/g, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')) + '")';
}
const getDevice = () => { try { const d = localStorage.getItem('device'); return d && /^[0-9a-f]{16}\.[A-Za-z0-9_-]{20,64}$/.test(d) ? d : ''; } catch { return ''; } };
function setDevice(d) { const before=getDevice();try { if(d!==before)localStorage.removeItem('paused_device');d ? localStorage.setItem('device', d) : localStorage.removeItem('device'); } catch {} if(before!==getDevice())collectionCredentialsChanged(); }
function pausedDeviceId(){return !getToken()&&getDevice()?getDevice().split('.')[0]:'';}
function rememberedPause(){try{const id=pausedDeviceId();return !!id&&localStorage.getItem('paused_device')===id;}catch{return false;}}
function rememberPause(paused){try{const id=pausedDeviceId();if(paused&&id)localStorage.setItem('paused_device',id);else localStorage.removeItem('paused_device');}catch{}}
function setToken(t) { const before=getToken();try { t ? localStorage.setItem('token', t) : localStorage.removeItem('token'); } catch {} if(before!==getToken())collectionCredentialsChanged(); }
function buzz() { try { if (localStorage.getItem('phone_haptics')!=='0' && navigator.vibrate) navigator.vibrate(8); } catch {} }
function fmt(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function toast(msg, action) {
  msg=phoneT(msg);
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('hasAct', !!action);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toastAct'; b.textContent = phoneT(action.label);
    b.onclick = () => { t.classList.remove('show'); buzz(); action.fn(); };
    t.append(b);
  }
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 7000 : 3500);
}
// Never replay on reconnect. Retry is a short-lived explicit user action.
const commandPending=new Map(),commandQuiet=new Set(['get_state','block_list','suggest','library','health','refresh']);
let commandRetryFn=null,commandRetryTimer=null,commandFeedbackSequence=0;
const commandNames={toggle:'Play / pause',next:'Next track',previous:'Previous track',volume:'Volume',seek:'Seek',open_music:'Wake YouTube Music on the PC',open_site:'Open music / YouTube',play_video:'Play',chrome_open:'Launch Chrome',chrome_close:'Close Chrome',media_toggle:'Play / pause',media_next:'Next track',media_previous:'Previous track'};
function commandIdentity(){return (getToken()||getDevice()||'')+'|'+(getCode()||'');}
function commandFailure(c,status,retry){
  if(phonePaused)return;
  const box=$('commandFeedback'),seq=++commandFeedbackSequence,identity=commandIdentity();
  clearTimeout(commandRetryTimer);commandRetryFn=null;
  $('commandFeedbackTitle').textContent=phoneT(status==='unknown'?'Delivery not confirmed':'Command not delivered')+' · '+phoneT(commandNames[c]||c.replaceAll('_',' '));
  $('commandFeedbackText').textContent=phoneT(status==='unknown'?'The PC may already have received this command. Check its state before repeating.':status==='denied'?'Your phone does not have permission for this action.':status==='expired'?'The command expired before delivery.':'The connection is unavailable or the command was refused. Nothing was queued.');
  $('commandRetry').hidden=!retry||status==='unknown'||status==='denied';
  if(!$('commandRetry').hidden){commandRetryFn=()=>{if(seq!==commandFeedbackSequence||identity!==commandIdentity())return;commandRetryFn=null;clearTimeout(commandRetryTimer);box.hidden=true;retry();};commandRetryTimer=setTimeout(()=>{commandRetryFn=null;$('commandRetry').hidden=true;},30000);}
  box.hidden=false;
  // Keep the retry tappable even when a native dialog is in the top layer.
  const dialog=[...document.querySelectorAll('dialog[open]')].at(-1);
  if(dialog&&box.parentElement!==dialog){dialog.append(box);dialog.addEventListener('close',()=>{if(box.parentElement===dialog)document.body.append(box);},{once:true});}
  else if(!dialog&&box.parentElement!==document.body)document.body.append(box);
}
function commandClearFeedback(){clearTimeout(commandRetryTimer);commandRetryFn=null;const box=$('commandFeedback');box.hidden=true;if(box.parentElement!==document.body)document.body.append(box);}
$('commandRetry').onclick=()=>commandRetryFn?.();
$('commandDismiss').onclick=commandClearFeedback;
$('commandDiagnose').onclick=()=>{commandClearFeedback();document.querySelectorAll('dialog[open]').forEach(d=>{if(d.id!=='settings')d.close();});if(!$('settings').open)$('settingsBtn').click();phoneSettingsPage(6);connectionCheckStart();};
function commandReceive(m){
  const p=commandPending.get(m.request);if(!p)return;clearTimeout(p.timer);commandPending.delete(m.request);
  if(!['received','forwarded'].includes(m.status))commandFailure(p.c,m.status,p.retry);
}
function commandDisconnect(){
  for(const [id,p] of commandPending){clearTimeout(p.timer);commandPending.delete(id);commandFailure(p.c,'unknown',null);}
}
function cmd(c,value){
  if(phonePaused)return false;
  if(ws?.relayDegraded&&!['get_state','play','pause','toggle','next','previous','volume','seek','skip'].includes(c)){toast(phoneLocale==='he'?'הפעולה זמינה רק לאחר התאוששות מסד הנתונים.':'Available after database recovery.');return false;}
  const track=!commandQuiet.has(c),helper=c==='open_site'||c==='open_music',trackKey=['seek','like','dislike','skip_ad'].includes(c)?phoneTrackKey():null,retry=()=>{if(trackKey!==null&&trackKey!==phoneTrackKey()){commandFailure(c,'expired',null);return;}cmd(c,value);};
  if(track&&!$('commandFeedback').hidden)commandClearFeedback();
  const ready=ws?.readyState===1&&ws.phoneAuthed&&navigator.onLine!==false&&ws.bufferedAmount<65536;
  if(!ready||(!helper&&$('app').dataset.pc!=='on')||(helper&&!helperOn)){
    if(track)commandFailure(c,'not_sent',retry);else if(!['get_state','block_list','suggest','library'].includes(c))toast('Not connected to your PC.');return false;
  }
  if(!track){try{ws.send(JSON.stringify({type:'cmd',cmd:c,value}));return true;}catch{return false;}}
  if(commandPending.size>=32){commandFailure(c,'not_sent',retry);return false;}
  const request=reqId(),expiresAt=Date.now()+(ws.serverOffset||0)+10000;
  const timer=setTimeout(()=>{if(commandPending.delete(request))commandFailure(c,'unknown',null);},6500);
  commandPending.set(request,{c,retry,timer});
  if(directSend(c,value,request,expiresAt))return true;
  try{ws.send(JSON.stringify({type:'cmd',cmd:c,value,receipt:request,expiresAt}));return true;}
  catch{clearTimeout(timer);commandPending.delete(request);commandFailure(c,'not_sent',retry);return false;}
}

/* ---------- views ---------- */
const phoneScroll={};
function setView(name) {
  if (!['dashboard','playing','search','library','queue','pc'].includes(name)||name==='pc'&&(!getToken()||!getCode())) return;
  const changed=view!==name;if(changed)phoneScroll[view]=window.scrollY;
  view = name;
  document.body.dataset.view = name;
  for (const v of ['dashboard','playing', 'search', 'library', 'queue','pc']) $('v-' + v).hidden = v !== name;
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === name)));
  $('mini').hidden = name === 'playing'||name==='pc';
  if(name==='pc')pcRequest();else if(changed)pcClear();
  if(changed)window.scrollTo(0,phoneScroll[name]||0);
  if (name === 'library') loadLibrary(false);
  if (name === 'playing') drawUpcomingEvent();
  if (name === 'dashboard') { dashboardDraw(); dashboardRequest(); }
  if(name==='search'){$('musicSearchClear').hidden=!$('q').value;if(ws?.relayDegraded)collectionEnterProtected();else if(!phoneBrowse&&!$('q').value&&!$('results').children.length)drawSuggest();}
}
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => { buzz(); setView(b.dataset.view); }; });
$('miniCard').onclick = (e) => { if (!e.target.closest('button')&&Date.now()>=miniSuppressClick) openMiniExpanded(); };

function show() {
  if($('listeningDlg').open)$('listeningDlg').close();closeMiniExpanded(true);
  token = getToken() || (getDevice() ? 'paired' : null);
  $('setup').hidden = !!token;
  $('app').hidden = !token;
  $('glow').hidden = !token;
  $('pcNav').hidden=!getToken()||!getCode();
  pcClear();
  if(!token){$('queueNow').hidden=true;$('miniProgressFill').style.width='0%';$('libRecent').hidden=true;$('libRecentItems').textContent='';}
  if (token) {
    dashboardResetConnection();dashboardApply();
    setView(dashboardPrefs.landing);
    const want = new URLSearchParams(location.search).get('view');
    if (['dashboard','playing','search', 'library', 'queue','pc'].includes(want)) setView(want);
    if(rememberedPause())phoneSetPaused(true);
    connect();
  }
}

