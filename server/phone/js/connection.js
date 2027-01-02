/* ---------- relay availability ---------- */
let downSince=0,wakeHidden=false,relayStatus='unknown',relayProbe=null,relayProbeAt=0,relayProbeDelay=5000;
const relayCopy={
 sleeping:['Relay may be sleeping','The relay has not answered yet. Free hosting may need time to wake.','ייתכן שהשרת במצב שינה','השרת טרם הגיב. להתעוררות בשירות האחסון החינמי עשוי להידרש זמן.'],
 idle:['Relay awake · database idle','The relay is ready to receive your connection. Database access starts only for actual use.','השרת זמין · מסד במנוחה','השרת מוכן לקבל את החיבור שלך. מסד הנתונים יופעל רק בעת שימוש.'],
 starting:['Relay starting','The relay is starting. It will reconnect automatically.','השרת עולה','השרת עולה וינסה להתחבר מחדש אוטומטית.'],
 verifying_authority:['Verifying database authority','Checking which database may safely accept writes. No action is needed.','מאמת הרשאת מסד נתונים','נבדק איזה מסד רשאי לקבל כתיבות בבטחה. אין צורך בפעולה.'],
 provider_quota:['Cloud provider quota reached','Recovery will retry safely. Data protection remains active.','מכסת ספק ענן מוצתה','השחזור ינסה שוב בבטחה. ההגנה על הנתונים נשארת פעילה.'],
 quota_pressure:['Cloud provider quota pressure','A provider refused resource access and verified usage exceeds the published free allowance. Safe retries are spaced out.','מגבלת מכסת ענן','ספק ענן חסם גישה למשאב והשימוש המאומת עולה על המכסה החינמית המפורסמת. הניסיונות הבטוחים מרווחים.'],
 resource_limited:['Cloud provider resource limit','A cloud provider refused a required operation. The specific limit has not been confirmed.','מגבלת משאבים בספק ענן','ספק ענן סירב לפעולה נדרשת. המגבלה המדויקת טרם אומתה.'],
 database_unavailable:['Database unavailable','The relay is online but the database is unavailable. Recovery will retry safely.','מסד הנתונים אינו זמין','השרת מקוון אך מסד הנתונים אינו זמין. השחזור ינסה שוב בבטחה.'],
 failover:['Safe failover in progress','The relay is verifying a safe database transition.','מעבר בטוח בין מסדים','השרת מאמת את בטיחות המעבר בין מסדי הנתונים.'],
 degraded:['Protected recovery mode','The relay is responding, but database operations are blocked until verified.','מצב התאוששות מוגן','השרת מגיב, אך פעולות מסד הנתונים חסומות עד לאימות.'],
 ready:['Relay connected','Waiting for the authenticated phone connection.','השרת מחובר','ממתין לחיבור מאומת של הטלפון.'],
 unknown:['Connecting to your relay','The relay status is not yet available. It will keep trying automatically.','מתחבר לשרת','מצב השרת עדיין אינו זמין. החיבור ינסה שוב אוטומטית.'],
 offline:['No internet connection','Waiting for your phone to get back online.','אין חיבור לאינטרנט','ממתין לחיבור האינטרנט של הטלפון.']
};
function relayStatusText(){const state=navigator.onLine===false?'offline':relayStatus;const copy=relayCopy[Object.hasOwn(relayCopy,state)?state:'unknown'];return phoneLocale==='he'?copy.slice(2):copy.slice(0,2);}
function renderRelayRecovery(){
  const [title,detail]=relayStatusText();
  $('wakeTitle').textContent=title;$('wakeText').textContent=detail;
  $('wakeBar').style.width=relayStatus==='ready'?'100%':'35%';
  $('wakeSecs').textContent=phoneLocale==='he'?'הבדיקות נמשכות אוטומטית':'Checks continue automatically';
  if(!ws?.phoneAuthed&&!needCode&&!phonePaused){$('status').textContent=title;
    if(typeof systemTab!=='undefined'&&systemTab==='cloud'&&!systemId)$('systemStatus').textContent=title+' · '+detail;
  }
}
async function probeAwake(){
  if(document.hidden||relayProbe||!token||needCode||phonePaused||navigator.onLine===false||ws?.phoneAuthed)return;
  const controller=new AbortController(),identity=token;relayProbe=controller;
  const deadline=setTimeout(()=>controller.abort(),10000);
  try{
    const r=await fetch('/relay-status.json',{cache:'no-store',credentials:'omit',signal:controller.signal});
    if(r.ok&&r.headers.get('content-type')?.includes('application/json')){
      const data=await r.json();if(!['idle','starting','verifying_authority','provider_quota','quota_pressure','resource_limited','database_unavailable','failover','degraded','ready'].includes(data.state))throw Error('invalid state');
      if(relayProbe!==controller||document.hidden||identity!==token||needCode||phonePaused||ws?.phoneAuthed)return;
      relayStatus=data.state;relayProbeDelay=Math.max(5000,Math.min(300000,(Number.isFinite(data.retryAfterSeconds)?data.retryAfterSeconds:10)*1000));
      // Public HTTP readiness does not authenticate the client or justify
      // replacing an existing pending socket.
      if(data.state==='ready'&&(!ws||ws.readyState>1)){clearTimeout(retryTimer);retry=1000;connect();}
    }else if(relayProbe===controller&&!document.hidden&&identity===token&&!ws?.phoneAuthed){relayStatus=[502,503,504].includes(r.status)?'sleeping':'unknown';relayProbeDelay=Math.min(60000,relayProbeDelay*2);}
  }catch{if(relayProbe!==controller||document.hidden)return;if(!controller.signal.aborted&&identity===token&&!ws?.phoneAuthed){relayStatus='unknown';relayProbeDelay=Math.min(60000,relayProbeDelay*2);}else if(identity===token&&!ws?.phoneAuthed&&!needCode&&!phonePaused){relayStatus='sleeping';relayProbeDelay=Math.min(60000,relayProbeDelay*2);}}
  finally{clearTimeout(deadline);if(relayProbe===controller){relayProbe=null;relayProbeAt=Date.now()+relayProbeDelay;}}
}
function wakeTick(){
  if(!token||ws?.phoneAuthed||needCode||phonePaused){downSince=0;wakeHidden=false;relayStatus='unknown';relayProbeAt=0;relayProbeDelay=5000;relayProbe?.abort();$('waking').classList.remove('on');return;}
  if(document.hidden)return; // A hidden disconnected phone is not a wake request.
  if(!downSince)downSince=Date.now();
  if(Date.now()>=relayProbeAt&&navigator.onLine!==false)void probeAwake();
  if(Date.now()-downSince<5000)return;
  renderRelayRecovery();
  if(!wakeHidden)$('waking').classList.add('on');
}
setInterval(wakeTick,1000);
$('wakeHide').onclick=()=>{wakeHidden=true;$('waking').classList.remove('on');};

/* ---------- connection ---------- */
let pcVer = '', wasOnline = false;
let seenAt = 0, seenWhy = '';
function ago(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'less than a minute ago';
  if (m < 60) return m === 1 ? '1 minute ago' : `${m} minutes ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
function renderSeen() {
  const el = $('lastSeen');
  if (wasOnline || !seenWhy) { el.textContent = ''; return; }
  const when = seenAt ? `Last connected ${ago(Date.now() - seenAt)}. ` : 'Not connected since the relay started. ';
  el.textContent = when + ({
    tab: 'Chrome is running, but the YouTube Music tab is closed or asleep.',
    chrome: 'Chrome itself is not reachable: the PC may be off, asleep or offline, or Chrome is closed.',
    never: 'Open YouTube Music in Chrome on the PC.',
  }[seenWhy] || '');
}
setInterval(renderSeen, 30000);
let helperOn = false, ytAllowed = false;
// A protected socket's report—not an optimistic UI action or wall-clock
// timestamp—is the only evidence that its playback display is current.
let protectedPlaybackMode=false,protectedPlaybackSeenAt=null;
function protectedPlaybackClear(){
  if(!protectedPlaybackMode)return;
  protectedPlaybackSeenAt=null;
  if(last){
    // Clear title, artwork, position and lock-screen metadata from the old
    // observation. render() also updates the expanded mini-player.
    render({title:'',artist:'',art:'',videoId:'',playing:false,position:null,duration:null,volume:null});
    last=null;lastAt=0;
    renderPlaybackIndicator();
    if(view==='dashboard')dashboardDraw();
  }
}
function protectedPlaybackExpire(){
  if(!protectedPlaybackMode||protectedPlaybackSeenAt===null)return false;
  const elapsed=performance.now()-protectedPlaybackSeenAt;
  if(elapsed>=0&&elapsed<=25000)return false;
  protectedPlaybackClear();return true;
}
function protectedPlaybackReceive(sock,state){
  if(sock!==ws||sock.relayDegraded!==true||sock.phoneAuthed!==true||sock.readyState!==1||phonePaused||
    !getToken()||!getCode()||!phoneContextMatches(sock)||!state||typeof state!=='object'||Array.isArray(state)||typeof state.playing!=='boolean')return;
  protectedPlaybackSeenAt=performance.now();
  render(state);
}
function setPc(online, wake, version, agoMs, why, helper, yt) {
  helperOn = !!helper; ytAllowed = !!yt;if(!online){directStop();protectedPlaybackClear();}
  seenAt = agoMs >= 0 ? Date.now() - agoMs : 0;
  seenWhy = why || '';
  if (online && version && version !== pcVer) {
    let before = '';
    try { before = localStorage.getItem('pcVersion') || ''; localStorage.setItem('pcVersion', version); } catch {}
    pcVer = version;
    if (before && before !== version) toast(`The PC picked up an update: version ${version}`);
    $('verLine').textContent = `Code running on your PC: version ${version}`;
  }
  const cameOnline = online && !wasOnline;
  wasOnline = online;
  $('app').dataset.pc = online ? 'on' : 'off';
  $('app').dataset.wake = !online && (wake||chosenChromeProfile()) ? 'on' : 'off';
  if (cameOnline&&!ws?.relayDegraded) { scheduleAutoCheck(); cmd('block_list'); if(view==='library')loadLibrary(false); }
  if (online) finishRefresh();
  $('status').textContent = ws?.relayDegraded?(phoneLocale==='he'?(online?'מצב ניגון מוגן · מחשב מחובר':'מצב ניגון מוגן · מחשב לא מחובר'):(online?'Protected playback · PC connected':'Protected playback · PC offline')):online ? 'PC connected' : helperOn ? 'Chrome connected · Player offline' : 'Playback disconnected';renderPlaybackIndicator();browseOnline();
  renderSeen();
  if (!last) {
    $('artist').textContent = online ? '' : 'Waiting for your PC. Check that YouTube Music is open in Chrome and the token matches.';
  }
}

/* ---------- access code, device name ---------- */
let needCode = false;
const getCode = () => { try { return localStorage.getItem('code') || ''; } catch { return ''; } };
function setCode(c) { const before=getCode();try { c ? localStorage.setItem('code', c) : localStorage.removeItem('code'); } catch {} if(before!==getCode())collectionCredentialsChanged(); }
const getName = () => { try { return localStorage.getItem('deviceName') || ''; } catch { return ''; } };
// The paired-device self name uses the persisted original operation UUID
// only when an authenticated server negotiates the narrow native receipt
// lane. Owner/local names use the existing ordinary frame unchanged.
const nativeNameHex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const nativeNameUUID=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const nativeNameText=s=>typeof s==='string'&&s.length<=24&&s===s.replace(/[^\p{L}\p{N} ._'’-]/gu,'').trim();
const nativeNameExact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function nativeNameBase(x){return nativeNameExact(x,['version','mode','generationDigest','expectedNameDigest','currentName'])&&x.version===1&&x.mode==='native_only'&&nativeNameHex(x.generationDigest)&&nativeNameHex(x.expectedNameDigest)&&nativeNameText(x.currentName);}
function nativeNameRecord(x){
  if(x?.phase==='observed'){
    if(!nativeNameExact(x,['version','phase','generationDigest','name'])||x.version!==1||!nativeNameHex(x.generationDigest)||!nativeNameText(x.name))throw Error();
  }else{
    const fields=['version','phase','operationId','generationDigest','expectedNameDigest','name',...(x?.phase==='confirmed'?['receiptDigest']:[])];
    if(!nativeNameExact(x,fields)||x.version!==1||!['pending','confirmed','not_admitted_capacity','not_admitted_stale'].includes(x.phase)||!nativeNameUUID(x.operationId)||
       !nativeNameHex(x.generationDigest)||!nativeNameHex(x.expectedNameDigest)||!nativeNameText(x.name)||!x.name||x.phase==='confirmed'&&!nativeNameHex(x.receiptDigest))throw Error();
  }
  return x;
}
function nativeNameStored(scope){
  const marker='ytmr:native-paired-name-ever-v1:'+scope,key='ytmr:native-paired-name-op-v1:'+scope,editKey='ytmr:native-paired-name-edit-v1:'+scope;
  const marked=localStorage.getItem(marker),raw=localStorage.getItem(key),editRaw=localStorage.getItem(editKey);
  if(marked!==null&&marked!=='1'||marked===null&&raw!==null)throw Error();
  const previous=raw===null?null:nativeNameRecord(JSON.parse(raw));if(previous&&JSON.stringify(previous)!==raw)throw Error();
  const edit=editRaw===null?null:JSON.parse(editRaw);
  if(editRaw!==null&&(!nativeNameExact(edit,['version','operationId','name'])||edit.version!==1||!nativeNameUUID(edit.operationId)||!nativeNameText(edit.name)||!edit.name||JSON.stringify(edit)!==editRaw))throw Error();
  return {marker,marked,key,raw,previous,editKey,editRaw,edit};
}
function nativeNameMark(stored){
  localStorage.setItem(stored.marker,'1');
  if(localStorage.getItem(stored.marker)!=='1'||localStorage.getItem(stored.key)!==stored.raw)throw Error();
}
function nativeNamePersist(record,stored){
  const raw=JSON.stringify(nativeNameRecord(record));
  nativeNameMark(stored);
  localStorage.setItem(stored.key,raw);if(localStorage.getItem(stored.key)!==raw)throw Error();
}
function nativeNameOwner(sock){return !!sock&&ws===sock&&sock.readyState===1&&sock.phoneAuthed===true&&!sock.relayDegraded&&!phonePaused&&!getToken()&&!!getDevice()&&phoneContextMatches(sock);}
async function nativeNameCredentialScope(){
  const credential=getDevice();
  if(!credential||getToken())throw Error();
  const hashed=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('ytmr-paired-name-storage-v1:'+credential));
  if(getToken()||getDevice()!==credential)throw Error();
  return Array.from(new Uint8Array(hashed),x=>x.toString(16).padStart(2,'0')).join('');
}
async function nativeNameScope(sock){
  if(!nativeNameOwner(sock))throw Error();
  const scope=await nativeNameCredentialScope();if(!nativeNameOwner(sock))throw Error();return scope;
}
function nativeNameClearEdit(stored){
  if(!stored.edit)return;
  if(localStorage.getItem(stored.editKey)!==stored.editRaw)throw Error();
  localStorage.removeItem(stored.editKey);if(localStorage.getItem(stored.editKey)!==null)throw Error();
}
// Explicit phone setting edit, even while disconnected. The original UUID
// exists before reconnect; no predecessor is guessed while offline. An
// unadmitted queued edit can be superseded by another explicit local edit,
// but an already persisted pending operation is never discarded.
async function nativeNameRecordExplicitEdit(){
  const credential=getDevice(),wanted=getName(),scope=await nativeNameCredentialScope();
  if(!navigator.locks?.request)throw Error();
  await navigator.locks.request('ytmr:native-paired-name:'+scope,{ifAvailable:true},async lock=>{
    if(!lock||getToken()||getDevice()!==credential||getName()!==wanted)throw Error();
    const stored=nativeNameStored(scope);
    if(!wanted){nativeNameClearEdit(stored);return;}
    if(!nativeNameText(wanted))throw Error();
    if(stored.previous?.phase==='pending'&&stored.previous.name===wanted){nativeNameClearEdit(stored);return;}
    if(stored.edit?.name===wanted)return;
    const raw=JSON.stringify({version:1,operationId:crypto.randomUUID(),name:wanted});
    localStorage.setItem(stored.editKey,raw);if(localStorage.getItem(stored.editKey)!==raw)throw Error();
  });
}
async function nativePairedNameSend(sock,explicit){
  try{
    const scope=await nativeNameScope(sock);
    const available=sock.nativeDeviceRename;
    if(!navigator.locks?.request)throw Error();
    await navigator.locks.request('ytmr:native-paired-name:'+scope,{ifAvailable:true},async lock=>{
      if(!lock||!nativeNameOwner(sock))throw Error();
      const stored=nativeNameStored(scope),p=stored.previous,wanted=getName();
      if(available!==undefined)nativeNameMark(stored); // authenticated capability, never downgrade even if unavailable/malformed
      if(!nativeNameBase(available)){
        // An old server can keep plain behavior only before this authenticated
        // pairing has ever negotiated native persistence. Never downgrade.
        if(stored.marked===null&&!p&&available===undefined&&wanted)sock.send(JSON.stringify({type:'name',name:wanted}));
        else if(explicit||p?.phase==='pending')toast('Device name update not confirmed. Refresh before retrying.');
        return;
      }
      if(p&&p.generationDigest!==available.generationDigest)throw Error();
      let edit=stored.edit,record=p;
      if(edit&&p?.operationId===edit.operationId){if(p.name!==edit.name)throw Error();nativeNameClearEdit(stored);edit=null;}
      if(edit&&edit.name!==wanted)throw Error();
      if(p?.phase==='pending'){
        if(sock.nativeNameIntentId===p.operationId)return;
        if(explicit&&wanted!==p.name)toast('Previous device name update is still unconfirmed.');
      }else{
        // Only initial reconciliation or explicit newly edited name may
        // allocate a new UUID. Later reconnects never undo a newer name
        // after an old operation's historical receipt.
        if((p||stored.marked!==null)&&!edit)return;
        if(!wanted||wanted===available.currentName){
          nativeNamePersist({version:1,phase:'observed',generationDigest:available.generationDigest,name:wanted},stored);if(edit)nativeNameClearEdit(stored);return;
        }
        if(!nativeNameText(wanted))throw Error();
        record={version:1,phase:'pending',operationId:edit?.operationId??crypto.randomUUID(),generationDigest:available.generationDigest,expectedNameDigest:available.expectedNameDigest,name:wanted};
        nativeNamePersist(record,stored);if(edit)nativeNameClearEdit(stored);
      }
      if(!nativeNameOwner(sock))throw Error();
      const {phase,...intent}=record;sock.nativeNameIntentId=record.operationId;
      sock.send(JSON.stringify({type:'name_native',intent}));
      setTimeout(()=>{if(nativeNameOwner(sock)&&sock.nativeNameIntentId===record.operationId){sock.nativeNameIntentId=null;toast('Device name update not confirmed. Refresh before retrying.');}},25000);
    });
  }catch{if(nativeNameOwner(sock))toast('Device name update not confirmed. Refresh before retrying.');}
}
async function nativePairedNameReceive(m,sock){
  try{
    const scope=await nativeNameScope(sock);
    await navigator.locks.request('ytmr:native-paired-name:'+scope,{ifAvailable:true},async lock=>{
      if(!lock||!nativeNameOwner(sock))throw Error();
      const stored=nativeNameStored(scope),p=stored.previous;
      if(!p||p.phase!=='pending'||sock.nativeNameIntentId!==p.operationId)return;
      const matches=r=>r&&r.version===1&&r.operationId===p.operationId&&r.generationDigest===p.generationDigest&&r.expectedNameDigest===p.expectedNameDigest&&r.independentAcceptance===false&&r.durableJournalAck===false;
      let next;
      if(['not_admitted_capacity','not_admitted_stale'].includes(m.outcome)){
        const r=m.nativeNotAdmitted;
        if(!nativeNameExact(r,['version','operationId','generationDigest','expectedNameDigest','requestedName','mutationDispatched','independentAcceptance','durableJournalAck'])||!matches(r)||r.requestedName!==p.name||r.mutationDispatched!==false)throw Error();
        next={...p,phase:m.outcome};
        if(m.outcome==='not_admitted_stale')sock.nativeDeviceRename={version:1,mode:'unavailable'};
        toast(m.outcome==='not_admitted_capacity'?'Device name receipt journal full. The server name was not changed.':'Device name changed. Reconnect before another edit.');
      }else{
        const r=m.nativeReceipt,b=m.nativeRenameBase;
        if(m.status!=='confirmed_receipt'||typeof m.committedNow!=='boolean'||!nativeNameExact(r,['version','kind','operationId','generationDigest','expectedNameDigest','desiredNameDigest','receiptDigest','verified','independentAcceptance','durableJournalAck'])||
           !matches(r)||r.kind!=='legacy-native-only-device-rename'||r.verified!==true||!nativeNameHex(r.desiredNameDigest)||!nativeNameHex(r.receiptDigest)||m.requestedName!==p.name||
           !nativeNameBase(b)||b.generationDigest!==p.generationDigest||b.currentName!==m.currentName)throw Error();
        next={...p,phase:'confirmed',receiptDigest:r.receiptDigest};sock.nativeDeviceRename=b;
        // A historical result verifies the original edit, not the current
        // desired local name. Never allocate another edit from this response.
        if(getName()!==p.name)toast('Previous device name update verified. Save the new name again.');
      }
      if(!nativeNameOwner(sock))throw Error();nativeNamePersist(next,stored);sock.nativeNameIntentId=null;
    });
  }catch{if(nativeNameOwner(sock)){sock.nativeNameIntentId=null;toast('Device name update not confirmed. Refresh before retrying.');}}
}
function sendName(explicit=false) {
  const n=getName(),sock=ws;
  if(getToken()||!getDevice()){if(n&&sock?.readyState===1)sock.send(JSON.stringify({type:'name',name:n}));return;}
  if(explicit===true){
    // Persist the actual explicit edit before considering transport, even
    // if this phone is currently disconnected.
    void nativeNameRecordExplicitEdit().then(()=>{if(nativeNameOwner(ws))void nativePairedNameSend(ws,true);}).catch(()=>toast('Device name update not confirmed. Refresh before retrying.'));
    return;
  }
  if(nativeNameOwner(sock))void nativePairedNameSend(sock,false);
}
function phoneConnectionContext(){
  const owner=getToken(),device=owner?'':getDevice(),loginToken=owner|| (device?'paired':null);
  if(!loginToken||token!==loginToken)return null;
  return {owner:owner||'',device:device||'',loginToken,code:getCode()||''};
}
function phoneContextMatches(sock){
  const expected=sock.phoneContext,actual=phoneConnectionContext();
  return !!expected&&!!actual&&expected.owner===actual.owner&&expected.device===actual.device&&expected.loginToken===actual.loginToken&&expected.code===actual.code;
}
async function answerChallenge(sock, nonce) {
  if(!phoneContextMatches(sock))return;
  const {code,loginToken}=sock.phoneContext;
  if (!code) { needCode = true; askCode(''); return; }
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${loginToken}|phone|${nonce}`));
    const proof = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (ws === sock && sock.readyState === 1 && phoneContextMatches(sock)) sock.send(JSON.stringify({ type: 'auth', proof, name: getName() }));
  } catch {
    toast('This page must be opened over https to use an access code.');
  }
}
function askCode(msg) {
  $('codeMsg').textContent = msg || 'This relay asks for an access code before it lets a phone in.';
  $('codeInput').value = '';
  if (!$('codeDlg').open) $('codeDlg').showModal();
  setTimeout(() => $('codeInput').focus(), 50);
}

function connect() {
  if (needCode && !getCode()) return;
  clearTimeout(retryTimer);
  if (document.hidden || !token || navigator.onLine===false) return;
  if (ws && ws.readyState <= 1) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const context=phoneConnectionContext();
  if(!context){collectionInvalidateLibrary();collectionClearSearch();return;}
  const sock = new WebSocket(`${proto}://${location.host}/ws?role=phone&${context.device ? 'device=' + encodeURIComponent(context.device) : 'token=' + encodeURIComponent(context.owner)+'&recovery=1'}`);
  listeningInvalidate(true);
  ws = sock;
  sock.phoneAuthed=false;sock.phoneStarted=Date.now();sock.phoneContext=context;sock.collectionIdentity=(context.owner||context.device)+'|'+context.code;
  clearTimeout(phoneConnectTimer);
  phoneConnectTimer=setTimeout(()=>{if(ws===sock&&!sock.phoneAuthed&&!needCode){try{sock.close();}catch{}}},60000);
  // Each handler ignores sockets we have already replaced, so an old connection can never
  // restart a retry loop or overwrite the status of the current one.
  sock.onopen = () => {
    if (ws !== sock) return;
    lastRx = Date.now();
    if(!phonePaused)$('status').textContent = 'Waiting for PC…';
  };
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    if(!phoneContextMatches(sock)){protectedPlaybackClear();listeningInvalidate(true);collectionInvalidateLibrary();collectionClearSearch();try{sock.close();}catch{}return;}
    lastRx = Date.now();
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if(m.type==='pong'){
      sock.quietUntil=document.hidden&&sock.phoneAuthed&&!sock.relayDegraded&&
        Number.isSafeInteger(m.quietMs)&&m.quietMs>0&&m.quietMs<=2700000?Date.now()+m.quietMs:0;
      return;
    }
    if(m.type==='device_paused'&&m.paused===true){phoneSetPaused(true);return;}
    if(phonePaused&&m.type!=='authed'&&m.type!=='pc_status'&&m.type!=='state'&&m.type!=='ytqueue')return;
    if(m.type==='direct_answer'||m.type==='direct_close')directSignal(m,sock);
    else if(m.type==='name_native')void nativePairedNameReceive(m,sock);
    else if(m.type==='command_receipt')commandReceive(m);
    else if(m.type==='connection_check')connectionCheckReceive(m);
    else if(m.type==='native_status'&&connectionCheckNativeReceive(m))return;
    else if (m.type === 'pc_status') {if(sock.relayDegraded===true)protectedSearchPeerStatus(sock,m);setPc(m.online,m.wake,m.version,m.ago,m.why,m.helper,m.yt);}
    else if (m.type === 'state') {if(sock.relayDegraded===true)protectedPlaybackReceive(sock,m.state);else render(m.state);}
    else if (m.type === 'protected_search_result') {if(sock.relayDegraded===true)receiveProtectedLiveSearch(sock,m);}
    else if (m.type === 'protected_search_play_result') {if(sock.relayDegraded===true)receiveProtectedLivePlay(sock,m);}
    else if (m.type === 'results') renderResults(m);
    else if (m.type === 'library') renderLibrary(m);
    else if (m.type === 'status') toast(m.message);
    else if (m.type === 'queue') renderQueue(m.items);
    else if (m.type === 'ytqueue') renderYtQueue(m.items);
    else if (m.type === 'health') renderHealth(m.checks);
    else if (m.type === 'saved') savedResult(m);
    else if (m.type === 'suggest') renderSuggest(m);
    else if (m.type === 'blocklist') renderBlocklist(m.items);
    else if (m.type === 'pair_code') showPairCode(m);
    else if (m.type === 'devices') renderDevices(m.list);
    else if(m.type==='phone_layout')dashboardCloudReceive(m);
    else if(m.type==='phone_layout_native')dashboardNativeLayoutReceive(m);
    else if(m.type==='listening_stats')listeningReceive(m,sock);
    else if(m.type==='relay_health')relayHealthReceive(m);
    else if(m.type==='native_status'){if(!dashboardReceive(m)&&!calendarSyncReceive(m)&&!chromeProfileReceive(m))nativeReceive(m);}
    else if(m.type==='chrome_tabs'){if(!calendarSyncReceive(m))pcTabsReceive(m);}
    else if(m.type==='extension_settings')pcPreferenceReceive(m);
    else if(m.type==='pc_files')fileReceive(m);
    else if(m.type==='password_vault_result')passwordVaultReceive(m,sock);
    else if(m.type==='ai_share')aiDocsReceive(m);
    else if(m.type==='ai_share_changed'&&$('aiDocs').querySelector('details')?.open)aiDocsRequest('list',{quiet:true});
    else if(m.type==='document_changed'&&getToken()&&getCode()){
      const identity=commandIdentity();
      toast('A watched document has changed.',{label:'Documents',fn:()=>{
        if(identity!==commandIdentity()||!getToken()||!getCode())return;
        if($('settings').open)$('settings').close();
        setView('pc');selectPcSection('files');
        if(fileWatchesSupported&&!filePending&&!fileReaderState)fileRequest('watches');
      }});
    }
    else if(m.type==='system_history'||m.type==='system_usage')systemReceive(m);
    else if(m.type==='ops_alert'){if(getToken()&&getCode()&&m.event?.alert===true){const identity=commandIdentity();if(m.event.kind!=='document_changed')toast((m.event.kind==='calendar_reminder'?'':phoneT('System alert')+': ')+(m.event.provider?m.event.provider+' · ':'')+phoneT(m.event.message),{label:m.event.kind==='calendar_reminder'?'Calendar':'Notifications',fn:()=>{if(identity!==commandIdentity())return;notificationOpen(m.event.kind==='calendar_reminder'?'calendar':'system');}});if(systemTab==='overview'&&opsData&&$('systemSec').open&&$('settings').open&&!systemId){opsData.events=[m.event,...(opsData.events||[]).filter(e=>e.id!==m.event.id)].slice(0,400);opsDraw();}}}
    else if(typeof m.type==='string'&&m.type.startsWith('ops_'))opsReceive(m);
    else if(m.type==='device_activity')activityReceive(m);
    else if (m.type === 'challenge') answerChallenge(sock, m.nonce);
    else if (m.type === 'calendar') renderCalendar(m);
    else if(m.type==='calendar_access'){calendarAuth(m);}
    else if (m.type === 'calendar_push') $('calendarPushStatus').textContent = m.message;
    else if(m.type==='device_profile'){showPairedProfile(m.profile);toast('Your music permission profile changed.');}
    else if (m.type === 'authed') { if(m.profile)showPairedProfile(m.profile);sock.phoneAuthed=true;sock.nativeDeviceRename=m.nativeDeviceRename;sock.relayDegraded=m.degraded===true;sock.directGuarded=m.guarded===true&&m.calendar===true&&!!getToken();sock.serverOffset=Number.isFinite(m.serverTime)?m.serverTime-Date.now():0;clearTimeout(phoneConnectTimer);retry=1000;needCode=false;phoneSetPaused(false);if(sock.relayDegraded){protectedPlaybackMode=true;protectedPlaybackClear();collectionEnterProtected();const saved=calendarEnterProtected();if(view==='pc')pcRequest();if(view==='dashboard')dashboardDraw();toast(phoneLocale==='he'?(saved?'מצב מוגן: ניגון ועותק היומן האחרון זמינים לקריאה.':'מצב מוגן: ניגון בסיסי וגישה ישירה ל-Google Calendar זמינים.'):(saved?'Protected recovery: playback and your previously saved calendar view are available.':'Protected recovery: basic playback and a direct Google Calendar shortcut are available.'));return;}if(protectedPlaybackMode){protectedPlaybackMode=false;protectedPlaybackSeenAt=null;renderPlaybackIndicator();if(last)syncMedia();}collectionLeaveProtected();sendName();calendarAuth(m);notificationRoute();if($('app').dataset.pc==='on')cmd('block_list');if(view==='library')loadLibrary(false);checkAppUpdate(false);dashboardApply();if(view==='pc')pcRequest();if(view==='dashboard'){dashboardDraw();dashboardRequest();} }
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    if(sock.relayDegraded===true)clearProtectedLiveSearch();protectedPlaybackClear();passwordUiLeave();listeningInvalidate(true);
    directStop(false);commandDisconnect();connectionCheckDisconnect();clearTimeout(phoneConnectTimer);clearTimeout(phoneProbeTimer);phoneProbeTimer=null;ws = null;wasOnline=false;dashboardResetConnection();clearTimeout(chromeProfileTimer);clearTimeout(chromeProfileLaunchTimer);chromeProfileRequest='';chromeProfileLaunchRequest='';$('chromeProfileChoice').disabled=true;$('chromeProfileRefresh').disabled=false;relayHealthDisconnected();systemDisconnected();pcClear();
    $('app').dataset.pc = 'off';renderPlaybackIndicator();if(collectionProtected())collectionEnterProtected();else collectionHideLibrary();
    if(ev.code===4008){collectionInvalidateLibrary();phoneSetPaused(true);retryTimer=setTimeout(connect,20000);return;}
    calendarDisconnect(ev.code===4003||ev.code===4005);
    if (ev.code === 4005) {
      // This phone was removed (or signed out): forget the key and go back to the start screen.
      phoneSetPaused(false);if($('settings').open)$('settings').close();
      setDevice(null); phoneClearPins(); token = null; last = null; artUrl = '';
      resetColour(); show();
      toast('This phone was removed. Pair it again to use it.');
      return;
    }
    if (ev.code === 4003) {
      collectionInvalidateLibrary();collectionClearSearch();
      // The relay wants an access code and we have none, or it was wrong. Retrying can't help.
      const wrong = ev.reason === 'wrong code';
      if (wrong) setCode(null);
      needCode = true;
      $('status').textContent = 'Access code needed';
      askCode(wrong ? 'That code was not accepted. Check it and try again.' : '');
      return;
    }
    if(phonePaused){retryTimer=setTimeout(connect,20000);return;}
    $('status').textContent = 'Reconnecting…';
    if(navigator.onLine!==false){const recoveryDelay=['provider_quota','quota_pressure','resource_limited','database_unavailable','degraded'].includes(relayStatus)?Math.max(retry,relayProbeDelay):retry;retryTimer = setTimeout(connect, Math.round(recoveryDelay*(.85+Math.random()*.3)));retry = Math.min(retry * 2, 15000);}
  };
  sock.onerror = () => { try { sock.close(); } catch {} };
}

// Close the current connection without scheduling a retry.
function drop() {
  protectedPlaybackClear();passwordUiLeave();listeningInvalidate(true);
  directStop();commandDisconnect();connectionCheckDisconnect();
  const s = ws;if(s?.relayDegraded===true)clearProtectedLiveSearch();
  if(!s||s.phoneAuthed!==true||!phoneContextMatches(s)){collectionInvalidateLibrary();collectionClearSearch();}
  ws = null;if(collectionProtected())collectionEnterProtected();else collectionHideLibrary();wasOnline=false;dashboardResetConnection();$('app').dataset.pc='off';renderPlaybackIndicator();
  clearTimeout(phoneConnectTimer);clearTimeout(phoneProbeTimer);phoneProbeTimer=null;
  relayHealthDisconnected();systemDisconnected();calendarDisconnect(false);
  clearTimeout(retryTimer);
  try { s && s.close(); } catch {}
}
function reconnectNow() { drop(); retry = 1000; connect(); }

// Detect a connection that looks open but is dead (switching Wi-Fi/mobile data, sleeping phone).
setInterval(() => {
  if (!ws || ws.readyState !== 1) return;
  if(ws.quietUntil){
    const remaining=ws.quietUntil-Date.now();
    if(document.hidden&&remaining>0&&remaining<=2700000)return;
    ws.quietUntil=0;
    // A long silence was negotiated. Test the socket before replacing it.
    if(!document.hidden)probe();
    else try{ws.send(JSON.stringify({type:'ping',background:true}));}catch{}
    return;
  }
  if (Date.now() - lastRx > 45000) { reconnectNow(); return; }
  ws.send(JSON.stringify(document.hidden&&ws.phoneAuthed&&!ws.relayDegraded?{type:'ping',background:true}:{type:'ping'}));
}, 15000);
function probe() {
  if(document.hidden||!token||needCode||navigator.onLine===false||phonePaused)return;
  if(!ws||ws.readyState>1){retry=1000;connect();return;}
  if(ws.readyState!==1||!ws.phoneAuthed||phoneProbeTimer)return;
  const sock=ws,t0=Date.now();
  sock.quietUntil=0;
  try{sock.send(JSON.stringify({type:'ping'}));}catch{reconnectNow();return;}
  phoneProbeTimer=setTimeout(()=>{phoneProbeTimer=null;if(ws===sock&&lastRx<t0&&!document.hidden)reconnectNow();},3000);
}
// Pause only background reconnect/readiness probes; never close a working
// socket or cancel an in-flight authenticated control/document request.
function resumeForegroundConnection(){
  if(document.hidden)return;
  if(collectionProtected())loadLibrary(false);
  if(navigator.onLine===false||!token)return;
  relayProbeAt=0;
  if(phonePaused){clearTimeout(retryTimer);retryTimer=setTimeout(connect,20000);return;}
  probe();
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    clearTimeout(retryTimer);
    const obsoleteProbe=relayProbe;relayProbe=null;obsoleteProbe?.abort();
  }else resumeForegroundConnection();
});
window.addEventListener('pageshow',resumeForegroundConnection);
window.addEventListener('online',resumeForegroundConnection);
window.addEventListener('offline',()=>{if(!token)return;drop();$('status').textContent='No internet connection';});


// Same-tab storage writes do not dispatch a storage event. Credential setters call this too.
function collectionCredentialsChanged(){
  protectedPlaybackClear();listeningInvalidate(true);collectionInvalidateLibrary();collectionClearSearch();if(collectionProtected())collectionEnterProtected();
  if(ws&&!phoneContextMatches(ws)){try{ws.close();}catch{}}
}
window.addEventListener('storage',e=>{if(e.key===null||['token','device','code'].includes(e.key))collectionCredentialsChanged();});

// Called only by a foreground owner action with independently retained
// installation and passkey pins. The relay cannot choose the target keys.
async function approveDesktopWake({socket,binding,stillOwner,confirmTarget}){
  const b=structuredClone(binding),pin=b.ownerPin,target=b.role;
  const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  const fail=()=>Error('Wake enrollment unconfirmed');
  let last=Date.now();
  function check(limit=b.qualificationExpiresAt){
    const now=Date.now();
    if(!isSecureContext||document.hidden||window.top!==window||socket.readyState!==1||location.origin!==pin.origin||
       !['agent','native'].includes(target)||b.active!==true||!Number.isSafeInteger(b.qualificationExpiresAt)||
       now>=b.qualificationExpiresAt||now<last||!Number.isSafeInteger(limit)||now>=limit||stillOwner(socket,structuredClone(b))!==true)throw fail();
    last=now;
  }
  function request(fields){
    check();
    return new Promise((resolve,reject)=>{
      const request=random();
      const finish=result=>{
        clearTimeout(timer);
        socket.removeEventListener('message',receive);socket.removeEventListener('close',cancel);
        if(result&&!result.error)resolve(result);else reject(fail());
      };
      const cancel=()=>finish(null);
      function receive(event){
        let m;try{m=JSON.parse(event.data);}catch{return;}
        if(m?.type==='wake_owner_result'&&m.target===target&&m.request===request)finish(m);
      }
      const timer=setTimeout(cancel,20000);
      socket.addEventListener('message',receive);socket.addEventListener('close',cancel);
      try{socket.send(JSON.stringify({type:'wake_owner_request',target,request,...fields}));}catch{cancel();}
    });
  }
  check();
  const start=await request({action:'begin'}),t=start.ticket;
  check(t.expiresAt);
  if(start.origin!==pin.origin||start.credentialId!==pin.credentialId||start.purpose!=='wake-only-reconnect'||
     ![start.grantId,t.nonce].every(x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x))||
     !Number.isSafeInteger(start.issuedAt)||start.issuedAt>last||t.expiresAt-start.issuedAt>60000||
     !Number.isSafeInteger(start.grantExpiresAt)||start.grantExpiresAt<t.expiresAt||
     start.grantExpiresAt>Math.min(start.issuedAt+86400000,b.qualificationExpiresAt))throw fail();
  const approval=JSON.stringify(['YTM_WAKE_ENROLL_P256_V2','owner-approval',b.scope,b.instance,target,b.devicePublicKey,
    b.brokerPublicKey,b.generation+1,start.grantId,t.nonce,start.issuedAt,t.expiresAt,start.grantExpiresAt]);
  const body=JSON.stringify(['YTM_WAKE_OWNER_WEBAUTHN_V1',b.ownerScope,pin.credentialId,pin.publicKey,pin.origin,b.brokerOrigin,approval,t.nonce,t.expiresAt]);
  const challenge=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
  if(encode(challenge)!==t.challenge||await confirmTarget(structuredClone(b),start.grantExpiresAt)!==true)throw fail();
  check(t.expiresAt);
  const credential=await navigator.credentials.get({publicKey:{rpId:location.hostname,challenge,
    allowCredentials:[{type:'public-key',id:decode(pin.credentialId)}],userVerification:'required',timeout:t.expiresAt-last}});
  check(t.expiresAt);
  if(credential?.type!=='public-key'||encode(credential.rawId)!==pin.credentialId)throw fail();
  const {authenticatorData,clientDataJSON,signature}=credential.response;
  const result=await request({action:'complete',ticketNonce:t.nonce,assertion:{credentialId:pin.credentialId,
    authenticatorData:encode(authenticatorData),clientDataJSON:encode(clientDataJSON),signature:encode(signature)}});
  check(t.expiresAt);
  if(result.status!=='issuer_envelope_forwarded')throw fail();
  return result.status;
}
