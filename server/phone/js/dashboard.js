/* Dashboard preferences: layout only, no credentials, titles or connection data. */
const DASH_CARDS={music:'Now playing',pc:'Windows PC',chrome:'Chrome',calendar:'Calendar',health:'Connection health'};
const DASH_ACTIONS={toggle:'Play / pause',next:'Next track',previous:'Previous track',site:'Open music / YouTube',calendar:'Open calendar',sync:'Sync calendar',pc:'PC controls',health:'System Center',settings:'Settings'};
const DASH_NAV={dashboard:'Home',playing:'Playing',search:'Search',library:'Library',queue:'Up next',pc:'PC'};
function dashboardDefaults(){return {landing:'playing',density:'normal',cards:Object.keys(DASH_CARDS).map(id=>({id,show:true,wide:id==='music'||id==='calendar'})),actions:['toggle','next','calendar','pc','health','settings'],nav:Object.keys(DASH_NAV).map(id=>({id,show:true}))};}
function dashboardNormalize(input){
  const d=dashboardDefaults(),v=input&&typeof input==='object'?input:{};
  function rows(source,base,wide=false){const seen=new Set(),out=[];for(const r of Array.isArray(source)?source:[]){const item=base.find(x=>x.id===r?.id);if(!item||seen.has(item.id))continue;seen.add(item.id);out.push({id:item.id,show:item.id==='dashboard'||item.id==='playing'||r.show!==false,...(wide?{wide:typeof r.wide==='boolean'?r.wide:item.wide}:{})});}return [...out,...base.filter(x=>!seen.has(x.id))];}
  return {landing:v.landing==='dashboard'?'dashboard':'playing',density:v.density==='compact'?'compact':'normal',cards:rows(v.cards,d.cards,true),actions:Array.isArray(v.actions)?[...new Set(v.actions.filter(x=>typeof x==='string'&&Object.hasOwn(DASH_ACTIONS,x)))]:d.actions,nav:rows(v.nav,d.nav)};
}
let dashboardPrefs;try{dashboardPrefs=dashboardNormalize(JSON.parse(phoneRead('dashboardLayout','null')));}catch{dashboardPrefs=dashboardDefaults();}
let dashboardId='',dashboardTimer=null,dashboardNative=null,dashboardSocket=null,dashboardLastRequest=0,dashboardNotice='';
const dashboardOwner=()=>!!getToken()&&!!getCode();
const dashboardReady=()=>!!ws?.phoneAuthed&&ws.readyState===1&&!phonePaused;
const dashboardProtected=()=>dashboardReady()&&ws?.relayDegraded===true;
const dashboardCalendar=()=>!phonePaused&&!ws?.relayDegraded&&calendarAllowed&&!!calendarOwnerToken&&calendarOwnerToken===calendarIdentity();
// A protected snapshot is only the existing authorized, same-page read-only view.
// Do not extract or render its event data in the dashboard or grant any new access.
function dashboardRecoveryCalendar(){
  if(!dashboardProtected()||!dashboardOwner())return '';
  if(calendarProtectedSnapshot&&calendarCanDisplay()&&!$('calendarBtn').hidden)return 'saved';
  return !$('recoveryCalendarBtn').hidden?'direct':'';
}
const dashRecoveryText=(english,hebrew)=>phoneLocale==='he'?hebrew:english;
function dashboardResetConnection(){clearTimeout(dashboardTimer);dashboardId='';dashboardNative=null;dashboardSocket=null;dashboardLastRequest=0;dashboardNotice='';dashboardCloudReset(true);}
function dashboardRequest(){
  if(view!=='dashboard'||document.hidden||!dashboardOwner()||!dashboardReady()||ws?.relayDegraded||dashboardId||Date.now()-dashboardLastRequest<pollInterval('dashboard'))return;
  dashboardLastRequest=Date.now();dashboardSocket=ws;dashboardId=reqId();
  if(!rawCmd('native_status',{request:dashboardId})){dashboardId='';return;}
  dashboardTimer=setTimeout(()=>{dashboardId='';dashboardNative=null;dashboardNotice='Windows status did not respond.';dashboardDraw();},12000);
}
function dashboardReceive(m){
  if(!dashboardId||m.request!==dashboardId)return false;
  clearTimeout(dashboardTimer);dashboardId='';
  if(dashboardSocket!==ws||!dashboardOwner()||!dashboardReady()||ws?.relayDegraded)return true;
  dashboardNative=m.error?null:m.data||null;dashboardNotice=m.error?'Windows status unavailable.':'';dashboardDraw();return true;
}
function dashboardRun(id){
  if(phonePaused)return;
  if(['toggle','next','previous'].includes(id)){cmd(id);return;}
  if(id==='site'){if(!ws?.relayDegraded)$('siteBtn').click();return;}
  if(id==='calendar'||id==='sync'){
    if(ws?.relayDegraded){
      if(id==='calendar'){
        const mode=dashboardRecoveryCalendar();
        if(mode==='saved')$('calendarBtn').click();
        else if(mode==='direct')$('recoveryCalendarBtn').click();
      }
      return;
    }
    if(!dashboardCalendar()||$('calendarBtn').hidden)return;
    $('calendarBtn').click();if(id==='sync'&&dashboardOwner()&&dashboardReady())calendarSyncStart();return;
  }
  if(id==='pc'&&dashboardOwner()){setView('pc');return;}
  if(id==='health'&&dashboardOwner()){$('settingsBtn').click();phoneSettingsPage(6);return;}
  if(id==='settings')$('settingsBtn').click();
}
const dashboardCardNodes=new Map(),dashboardActionNodes=new Map();
const DASH_VISUAL_ICONS={music:'bars',pc:'monitor',chrome:'browser',calendar:'calendar',health:'pulse',toggle:'play',next:'next',previous:'prev',site:'swap',sync:'refresh',settings:'sliders'};
function dashboardIcon(id){
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');
  icon.setAttribute('class','i');icon.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+(DASH_VISUAL_ICONS[id]||'bars'));icon.append(use);return icon;
}
for(const [id,label] of Object.entries(DASH_CARDS)){
  const b=document.createElement('button'),name=document.createElement('span'),value=document.createElement('strong'),detail=document.createElement('small');
  b.type='button';b.className='dash-card';b.dataset.card=id;name.className='dash-label';name.textContent=phoneT(label);value.className='dash-state';
  const visual=document.createElement('div'),copy=document.createElement('div'),arrow=document.createElement('span');
  visual.className='dash-visual';visual.append(dashboardIcon(id));copy.className='dash-copy';copy.append(name,value,detail);arrow.className='dash-arrow';arrow.textContent='›';arrow.setAttribute('aria-hidden','true');b.append(visual,copy,arrow);
  b.onclick=()=>{if(id==='music')setView('playing');else if(id==='calendar')dashboardRun('calendar');else if(id==='health'){if(dashboardOwner())dashboardRun('health');else dashboardRun('settings');}else dashboardRun('pc');};
  dashboardCardNodes.set(id,{b,value,detail,visual});$('dashCards').append(b);
}
for(const [id,label] of Object.entries(DASH_ACTIONS)){const b=document.createElement('button');b.type='button';b.className='secondary dash-action';b.dataset.action=id;const text=document.createElement('span');text.textContent=phoneT(label);b.append(dashboardIcon(id),text);b.onclick=()=>dashboardRun(id);dashboardActionNodes.set(id,b);}
function dashboardApply(){
  for(const r of dashboardPrefs.cards){const {b}=dashboardCardNodes.get(r.id);b.dataset.wide=String(r.wide);$('dashCards').append(b);}
  for(const r of dashboardPrefs.nav){const b=$('tabs').querySelector('[data-view="'+r.id+'"]');if(!b)continue;b.hidden=!r.show||r.id==='pc'&&!dashboardOwner();$('tabs').append(b);}
  $('dashActions').replaceChildren(...dashboardPrefs.actions.map(id=>dashboardActionNodes.get(id)));
  $('v-dashboard').dataset.density=dashboardPrefs.density;$('dashCloud').hidden=!dashboardOwner();dashboardCloudUI();dashboardDraw();
}
function dashboardDraw(){
  const relay=dashboardReady(),protectedMode=dashboardProtected(),owner=dashboardOwner(),play=relay&&$('app').dataset.pc==='on',cal=dashboardCalendar(),recoveryCalendar=dashboardRecoveryCalendar(),native=owner&&relay&&!protectedMode&&dashboardSocket===ws?dashboardNative:null;
  const s=native?.online&&native.state&&Number.isFinite(native.state.at)&&Date.now()-native.state.at<90000?native.state:null;
  const freshMusic=play&&last&&Date.now()-lastAt<90000;
  $('dashSummary').textContent=protectedMode?(dashRecoveryText('Protected recovery','התאוששות מוגנת')+' · '+(play?dashRecoveryText('Playback connected','ניגון מחובר'):dashRecoveryText('Playback offline','ניגון לא מחובר'))):relay?'Relay connected · '+(play?'Music connected':'Music offline'):'Relay not connected';$('dashSummary').parentElement.dataset.ready=String(relay&&play);
  $('dashUpdated').textContent=protectedMode?dashRecoveryText('Playback and local preferences remain available. Companion and cloud operations await verified permissions.','ניגון והעדפות מקומיות זמינים. Companion ופעולות ענן ממתינים לאימות הרשאות.'):dashboardNotice|| (s?'Windows snapshot: '+new Date(s.at).toLocaleTimeString():'Live status when connected. Windows data may be unavailable.');
  function card(id,value,detail,good,allowed=true){const node=dashboardCardNodes.get(id);node.b.hidden=!allowed||!dashboardPrefs.cards.find(r=>r.id===id).show;node.value.textContent=id==='music'&&freshMusic&&last.title||id==='calendar'?value:phoneT(value);node.detail.textContent=id==='music'&&freshMusic?(last.artist||'')+' · '+phoneT(last.playing?'Playing':'Paused'):phoneT(detail);node.b.dataset.good=String(good);}
  card('music',freshMusic?(last.title||'No track'):play?'Connected':'Offline',freshMusic?((last.artist||'')+(last.playing?' · Playing':' · Paused')):'Open Now playing',play);
  const musicVisual=dashboardCardNodes.get('music').visual, musicArt=freshMusic&&last.art?cssUrl(last.art):'';
  musicVisual.style.backgroundImage=musicArt;musicVisual.dataset.art=musicArt?'true':'false';dashboardCardNodes.get('music').b.style.setProperty('--dash-cover',musicArt||'none');dashboardCardNodes.get('music').b.dataset.art=musicArt?'true':'false';dashboardCardNodes.get('music').b.dataset.playing=String(!!(freshMusic&&last.playing));
  card('pc',protectedMode?dashRecoveryText('Protected recovery','מצב מוגן'):s?'Connected':native?.online?'Waiting for fresh status':relay?'Unknown / offline':'Unavailable',protectedMode?dashRecoveryText('Companion status unverified','מצב Companion לא ניתן לאימות'):s?'Companion '+(s.version||'connected'):'Open PC controls',!!s,owner);
  card('chrome',protectedMode?dashRecoveryText('Unverified','לא מאומת'):s?s.chromeOpen===true?'Open':s.chromeOpen===false?'Closed':'Unknown':relay&&helperOn?'Helper connected':'Unknown',protectedMode?dashRecoveryText('Browser tools unavailable until recovery','כלי הדפדפן אינם זמינים עד להתאוששות'):s?.chromeRunning===true&&s.chromeOpen===false?'Background processes running':s?'Windows snapshot':'Window state not confirmed',s?.chromeOpen===true,owner);
  const event=cal?chooseUpcoming(calItems(),Date.now(),calToday(),relay&&calendarConnected&&calendarData?.status==='ok'&&Date.now()-calendarData.at<180000):null;
  if(protectedMode)card('calendar',recoveryCalendar==='saved'?dashRecoveryText('Saved calendar','יומן שמור'):dashRecoveryText('Google Calendar','Google Calendar'),recoveryCalendar==='saved'?dashRecoveryText('Read-only · may be out of date','לקריאה בלבד · ייתכן שאינו מעודכן'):dashRecoveryText('Open with your Google account','פתיחה דרך חשבון Google שלך'),false,!!recoveryCalendar);
  else card('calendar',event?(phoneRead('calPrivate','0')==='1'?'Calendar event':event.event.title||'Calendar event'):cal?'No upcoming event':'Unavailable',event?(event.event.allDay?'All day':new Date(event.event.start).toLocaleString())+' · '+(calendarConnected&&relay?'Calendar snapshot':'Saved'):'Open calendar',cal&&calendarConnected&&relay,cal);
  card('health',protectedMode?dashRecoveryText('Protected recovery','התאוששות מוגנת'):relay?'Relay connected':'Relay offline',protectedMode?dashRecoveryText('Database permissions not verified','הרשאות מסד הנתונים טרם אומתו'):relay?(play?'Playback connected':'Playback offline')+' · '+(helperOn?'Helper connected':'Helper offline'):'Reconnect for live status',relay&&!protectedMode);
  for(const [id,b] of dashboardActionNodes){if(id==='toggle'){const playing=!!(freshMusic&&last.playing);b.querySelector('use').setAttribute('href',playing?'#i-pause':'#i-play');b.querySelector('span').textContent=phoneT(playing?'Pause':'Play');}b.hidden=(['pc','health','sync'].includes(id)&&!owner)||(id==='calendar'&&!cal&&!recoveryCalendar)||(id==='sync'&&!cal&&!recoveryCalendar);b.disabled=phonePaused||(['toggle','next','previous'].includes(id)&&!play)||(id==='sync'&&(!relay||!cal||protectedMode))||(id==='site'&&protectedMode);b.title=protectedMode&&['site','sync'].includes(id)?dashRecoveryText('Available after database recovery.','הפעולה זמינה לאחר התאוששות מסד הנתונים.'):'';}
}
function dashboardSave(){dashboardPrefs=dashboardNormalize(dashboardPrefs);phoneWrite('dashboardLayout',JSON.stringify(dashboardPrefs));dashboardApply();dashboardEditDraw();}
function dashboardEditDraw(){
  $('dashLanding').value=dashboardPrefs.landing;$('dashDensity').value=dashboardPrefs.density;
  function editRows(root,rows,labels,cards){root.replaceChildren();rows.forEach((r,i)=>{
    const line=document.createElement('div'),label=document.createElement('label'),check=document.createElement('input');line.className='dash-edit-row';check.type='checkbox';check.checked=r.show;check.disabled=!cards&&['dashboard','playing'].includes(r.id);
    check.onchange=()=>{r.show=check.checked;dashboardSave();};label.append(check,document.createTextNode(phoneT(labels[r.id])));line.append(label);
    if(cards){const size=document.createElement('select');size.setAttribute('aria-label',labels[r.id]+' width');size.add(new Option(phoneT('Half'),'half'));size.add(new Option(phoneT('Full'),'full'));size.value=r.wide?'full':'half';size.onchange=()=>{r.wide=size.value==='full';dashboardSave();};line.append(size);}
    for(const [delta,txt] of [[-1,'↑'],[1,'↓']]){const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=txt;b.setAttribute('aria-label','Move '+labels[r.id]+(delta<0?' up':' down'));b.disabled=i+delta<0||i+delta>=rows.length;b.onclick=()=>{[rows[i],rows[i+delta]]=[rows[i+delta],rows[i]];dashboardSave();};line.append(b);}
    root.append(line);
  });}
  editRows($('dashCardEditor'),dashboardPrefs.cards,DASH_CARDS,true);editRows($('dashNavEditor'),dashboardPrefs.nav,DASH_NAV,false);
  const root=$('dashActionEditor');root.replaceChildren();
  for(const [id,label] of Object.entries(DASH_ACTIONS)){const row=document.createElement('label'),box=document.createElement('input');row.className='dash-edit-row';box.type='checkbox';box.checked=dashboardPrefs.actions.includes(id);box.onchange=()=>{dashboardPrefs.actions=box.checked?[...dashboardPrefs.actions,id]:dashboardPrefs.actions.filter(x=>x!==id);dashboardSave();};row.append(box,document.createTextNode(label));root.append(row);}
}
let dashboardCloudJob=null,dashboardCloudTimer=null,dashboardCloudUncertain=null,dashboardCloudBase=null,dashboardCloudConflict=null;
// The base is only a previously observed cloud version, never proof of
// current authority. Keep it in memory, scoped to this authenticated socket.
function dashboardCloudObserved(){
  if(dashboardCloudBase&&(!dashboardOwner()||!dashboardReady()||ws?.relayDegraded||dashboardCloudBase.sock!==ws||dashboardCloudBase.identity!==getToken()||dashboardCloudBase.code!==getCode()))dashboardCloudBase=null;
  return dashboardCloudBase;
}
function dashboardCloudHasConflict(){
  if(dashboardCloudConflict&&(!dashboardOwner()||dashboardCloudConflict.identity!==getToken()||dashboardCloudConflict.code!==getCode()))dashboardCloudConflict=null;
  return !!dashboardCloudConflict;
}
function dashboardCloudVersion(m,action){
  if(m.expectedVersionSupported!==true)return undefined;
  if(action==='load'&&m.layout===null)return m.updated===undefined&&m.version===undefined?null:undefined;
  if(m.version===undefined&&Number.isSafeInteger(m.updated)&&m.updated>=0&&m.updated<=8640000000000000)return String(m.updated);
  if(action==='load'&&m.updated===null&&typeof m.version==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(m.version)&&BigInt(m.version)>8640000000000000n&&BigInt(m.version)<=9223372036854775807n)return m.version;
  return undefined;
}
function dashboardCloudObserve(job,m){
  const version=dashboardCloudVersion(m,job.action);
  dashboardCloudBase=version===undefined?null:{sock:job.sock,identity:job.identity,code:job.code,version,observedAction:job.action,observedAt:Date.now()};
  dashboardCloudConflict=null;
}
function dashboardCloudConflictWarning(){
  return dashRecoveryText('Cloud layout changed or is busy. Local layout is unchanged. Load the cloud layout, or explicitly replace it with your local layout.','פריסת הענן השתנתה או תפוסה. הפריסה המקומית לא שונתה. אפשר לטעון את פריסת הענן או לבחור במפורש להחליף אותה בפריסה המקומית.');
}
// In-page warning only: no durable operation identity, queue, retry or storage.
function dashboardCloudHasUncertain(){
  if(dashboardCloudUncertain&&(!dashboardOwner()||dashboardCloudUncertain.identity!==getToken()||dashboardCloudUncertain.code!==getCode()))dashboardCloudUncertain=null;
  return !!dashboardCloudUncertain;
}
function dashboardCloudMarkUncertain(job){
  if(job?.action==='save'&&dashboardOwner()&&job.identity===getToken()&&job.code===getCode()){dashboardCloudUncertain={identity:job.identity,code:job.code};dashboardCloudBase=null;}
}
function dashboardCloudPriorWarning(){
  return dashRecoveryText('An earlier cloud save remains unconfirmed. It may have succeeded. Refreshing or loading cannot prove its outcome.','שמירת ענן קודמת טרם אומתה וייתכן שהצליחה. רענון או טעינה אינם מוכיחים מה קרה לה.');
}
function dashboardCloudStatus(message){
  $('dashCloudStatus').textContent=message+(dashboardCloudHasUncertain()?' '+dashboardCloudPriorWarning():'');
}
function dashboardCloudUI(){dashboardCloudObserved();const hadConflict=!!dashboardCloudConflict,conflicted=dashboardCloudHasConflict(),hadUncertain=!!dashboardCloudUncertain,uncertain=dashboardCloudHasUncertain(),protectedMode=dashboardProtected(),disabled=!dashboardOwner()||!dashboardReady()||!!ws?.relayDegraded||!!dashboardCloudJob;$('dashCloudSave').disabled=disabled;$('dashCloudSave').textContent=dashRecoveryText('Save without receipt','שמירה ללא קבלה');$('dashCloudLoad').disabled=disabled;$('dashCloudNativeSave').disabled=disabled;$('dashCloudNativeSave').textContent=dashRecoveryText('Save with receipt','שמירה עם קבלה');
  const status=$('dashCloudStatus');if(hadUncertain&&!uncertain||hadConflict&&!conflicted)status.textContent='';if(protectedMode){status.dataset.protected='true';status.textContent=dashRecoveryText('Cloud layout is unavailable during recovery. Local customization still works.','פריסת הענן אינה זמינה במהלך ההתאוששות. ההתאמה המקומית עדיין פועלת.');}else if(status.dataset.protected==='true'){delete status.dataset.protected;status.textContent='';}
  if(!protectedMode&&!dashboardCloudJob&&!status.textContent){if(conflicted)dashboardCloudStatus(dashboardCloudConflictWarning());else if(uncertain)status.textContent=dashboardCloudPriorWarning();}
}
function dashboardCloudReset(disconnected=false){if(disconnected){dashboardCloudMarkUncertain(dashboardCloudJob);dashboardCloudBase=null;}clearTimeout(dashboardCloudTimer);dashboardCloudJob=null;$('dashCloudStatus').textContent='';dashboardCloudUI();}
function dashboardCloudRequest(action){
  if(!dashboardOwner()||!dashboardReady()||ws?.relayDegraded||dashboardCloudJob)return;
  return dashboardNativeGuardLegacy(action,()=>dashboardCloudRequestLegacy(action));
}
function dashboardCloudRequestLegacy(action){
  if(!dashboardOwner()||!dashboardReady()||ws?.relayDegraded||dashboardCloudJob)return;
  if(action==='save'&&dashboardCloudHasUncertain()&&!confirm(dashRecoveryText('An earlier cloud save may already have succeeded. Continue with a new replacement, not a retry?','שמירת ענן קודמת אולי כבר הצליחה. לבצע החלפה חדשה ולא ניסיון חוזר?')))return;
  const conflicted=dashboardCloudHasConflict(),observed=dashboardCloudObserved();
  if(action==='save'&&conflicted&&!confirm(dashRecoveryText('The cloud layout changed or is busy. Deliberately overwrite the latest cloud layout with your local layout, without checking its current version?','פריסת הענן השתנתה או תפוסה. להחליף במפורש את הפריסה העדכנית בענן בפריסה המקומית, בלי לבדוק את גרסתה הנוכחית?')))return;
  if(action==='save'&&!conflicted&&!confirm('Save this layout to the cloud? This replaces the previous cloud layout, not other phones’ local layouts.'))return;
  if(action==='load'&&!confirm('Load the saved cloud layout? This will replace the dashboard layout on this phone.'))return;
  const request=reqId(),sock=ws,identity=getToken(),before=JSON.stringify(dashboardPrefs);
  const conditional=action==='save'&&!conflicted&&!!observed;
  dashboardCloudJob={request,sock,identity,code:getCode(),action,before,conditional,expectedVersion:conditional?observed.version:undefined};const job=dashboardCloudJob;dashboardCloudUI();$('dashCloudStatus').textContent='Contacting cloud…';
  if(!rawCmd('phone_layout',{request,action,...(action==='save'?{layout:dashboardPrefs,...(conditional?{expectedVersion:observed.version}:{})}:{})})){dashboardCloudReset();dashboardCloudStatus('Relay unavailable.');return;}
  dashboardCloudTimer=setTimeout(()=>{if(dashboardCloudJob!==job)return;if(!dashboardOwner()||job.identity!==getToken()||job.code!==getCode()){dashboardCloudReset();return;}dashboardCloudMarkUncertain(job);dashboardCloudReset();if(action==='save')$('dashCloudStatus').textContent=dashboardCloudUnconfirmed(action);else dashboardCloudStatus(dashboardCloudUnconfirmed(action));},25000);
}
function dashboardCloudUnconfirmed(action){
  return action==='save'?dashRecoveryText('Cloud save not confirmed. Your local layout is unchanged by this response; cloud may have changed. Do not repeat until independently verified.','שמירת הענן לא אומתה. הפריסה המקומית לא שונתה על ידי תשובה זו; ייתכן שהענן השתנה. אין לחזור על הפעולה עד לאימות עצמאי.'):dashRecoveryText('Cloud load not confirmed. Local layout unchanged.','טעינת הענן לא אומתה. הפריסה המקומית לא שונתה.');
}
function dashboardCloudReceive(m){
  const job=dashboardCloudJob;if(!job||m.request!==job.request)return;
  if(job.sock!==ws||job.identity!==getToken()||job.code!==getCode()||!dashboardOwner()||!dashboardReady()||ws?.relayDegraded)return;
  if(job.action==='ordinary_fallback_save'){void dashboardNativeOrdinaryReceive(job,m);return;}
  if(job.conditional&&m.expectedVersionSupported===true&&m.outcome==='conflict'&&typeof m.error==='string'&&m.error){
    dashboardCloudBase=null;dashboardCloudConflict={identity:job.identity,code:job.code};dashboardCloudReset();dashboardCloudStatus(dashboardCloudConflictWarning());return;
  }
  if(m.outcome==='pending_confirmation'||job.conditional&&m.expectedVersionSupported!==true||job.action==='save'&&(!m.error&&(m.outcome!==undefined||!Number.isSafeInteger(m.updated)||m.updated<=0||job.conditional&&(dashboardCloudVersion(m,job.action)===undefined||job.expectedVersion!==null&&BigInt(String(m.updated))<=BigInt(job.expectedVersion)))||job.conditional&&m.outcome==='conflict')){
    dashboardCloudMarkUncertain(job);dashboardCloudReset();
    if(job.action==='save')$('dashCloudStatus').textContent=dashboardCloudUnconfirmed(job.action);else dashboardCloudStatus(dashboardCloudUnconfirmed(job.action));
    return;
  }
  dashboardCloudReset();
  if(m.error){dashboardCloudStatus(m.error);return;}
  if(job.action==='load'){
    if(!m.layout){if(m.layout===null)dashboardCloudObserve(job,m);dashboardCloudStatus('No saved cloud layout yet.');return;}
    if(job.before!==JSON.stringify(dashboardPrefs)){ dashboardCloudStatus('Local layout changed while loading. Load again if you want to replace it.');return;}
    dashboardPrefs=dashboardNormalize(m.layout);dashboardSave();
  }
  dashboardCloudObserve(job,m);
  if(job.action==='save'&&job.before!==JSON.stringify(dashboardPrefs)){
    dashboardCloudStatus(dashRecoveryText('Earlier layout saved to cloud; local layout changed since request.','הפריסה הקודמת נשמרה בענן; הפריסה המקומית השתנתה מאז הבקשה.'));return;
  }
  dashboardCloudStatus((job.action==='save'?'Saved to cloud':'Cloud layout loaded')+(Number.isFinite(m.updated)?' · '+new Date(m.updated).toLocaleString():'')+'.');
}
// Explicit native save path. Ordinary save remains available before any
// unresolved native intent; no timeout/rollback may silently downgrade.
const DASH_NATIVE_EVER='ytmr:native-layout-ever-v1';
const dashboardNativeHash=value=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)).then(bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join(''));
const dashboardNativeScope=token=>dashboardNativeHash('ytmr-calendar-v1\0'+token);
const dashboardNativeKeys=scope=>({marker:'ytmr:native-layout-marker-v1:'+scope,pending:'ytmr:native-layout-op-v1:'+scope});
const dashboardNativeExact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const dashboardNativeHashValid=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const dashboardNativeVersion=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(x)&&BigInt(x)<=8640000000000000n;
const dashboardNativeLease=x=>x===null||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(x)&&Number.isFinite(Date.parse(x));
const dashboardNativeBaseValid=x=>x.expectedVersion===null?x.expectedDigest===null&&x.expectedLease===null:dashboardNativeVersion(x.expectedVersion)&&dashboardNativeHashValid(x.expectedDigest)&&dashboardNativeLease(x.expectedLease);
function dashboardNativeCanonical(v){
  if(Array.isArray(v))return '['+v.map(dashboardNativeCanonical).join(',')+']';
  if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+dashboardNativeCanonical(v[k])).join(',')+'}';
  return JSON.stringify(v);
}
function dashboardNativeIntent(v){
  if(!dashboardNativeExact(v,['version','operationId','at','expectedVersion','expectedDigest','expectedLease','layout'])||v.version!==1||
     typeof v.operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v.operationId)||
     !Number.isSafeInteger(v.at)||v.at<=0||v.at>253402300739999||!dashboardNativeBaseValid(v))throw Error();
  const layout=dashboardNormalize(v.layout);
  if(dashboardNativeCanonical(v.layout)!==dashboardNativeCanonical(layout))throw Error();
  return {version:1,operationId:v.operationId,at:v.at,expectedVersion:v.expectedVersion,expectedDigest:v.expectedDigest,expectedLease:v.expectedLease,layout};
}
function dashboardNativeRecord(v){
  const confirmed=v?.phase==='confirmed',timed=['stale','capacity','ordinary_pending','ordinary_unadmitted'].includes(v?.phase);
  if(!dashboardNativeExact(v,confirmed?['intent','phase','receiptDigest']:timed?['intent','phase','stateAt']:['intent','phase'])||
    !['pending','lease_busy','stale','capacity','confirmed','ordinary_pending','ordinary_unadmitted','ordinary_confirmed'].includes(v.phase)||confirmed&&!dashboardNativeHashValid(v.receiptDigest)||timed&&(!Number.isSafeInteger(v.stateAt)||v.stateAt<=0))throw Error();
  return {intent:dashboardNativeIntent(v.intent),phase:v.phase,...(confirmed?{receiptDigest:v.receiptDigest}:timed?{stateAt:v.stateAt}:{})};
}
function dashboardNativeStored(scope){
  const keys=dashboardNativeKeys(scope),ever=localStorage.getItem(DASH_NATIVE_EVER),marker=localStorage.getItem(keys.marker),raw=localStorage.getItem(keys.pending);
  if(ever!==null&&ever!=='1'||marker!==null&&marker!=='1'||(marker===null)!==(raw===null)||marker!==null&&ever!=='1')throw Error();
  const previous=raw===null?null:dashboardNativeRecord(JSON.parse(raw));
  if(previous&&JSON.stringify(previous)!==raw)throw Error();
  return {keys,raw,previous};
}
function dashboardNativePersist(keys,record,prior){
  const timed=['stale','capacity','ordinary_pending','ordinary_unadmitted'].includes(record.phase);
  const raw=JSON.stringify(dashboardNativeRecord({...record,...(timed?{stateAt:Date.now()}:{} )}));
  localStorage.setItem(DASH_NATIVE_EVER,'1');localStorage.setItem(keys.marker,'1');
  if(localStorage.getItem(DASH_NATIVE_EVER)!=='1'||localStorage.getItem(keys.marker)!=='1'||localStorage.getItem(keys.pending)!==prior)throw Error();
  localStorage.setItem(keys.pending,raw);if(localStorage.getItem(keys.pending)!==raw)throw Error();return raw;
}
function dashboardNativeLock(scope,run){
  const locks=typeof navigator!=='undefined'?navigator.locks:null;
  if(!locks||typeof locks.request!=='function')throw Error();
  return locks.request('ytmr-native-layout-v1:'+scope,{mode:'exclusive',ifAvailable:true},lock=>{if(!lock)throw Error();return run();});
}
function dashboardNativeContext(){return {identity:getToken(),code:getCode(),sock:ws};}
function dashboardNativeCurrent(ctx){return dashboardOwner()&&dashboardReady()&&!ws?.relayDegraded&&ctx.identity===getToken()&&ctx.code===getCode()&&ctx.sock===ws;}
function dashboardNativeUnknown(){dashboardCloudStatus(dashRecoveryText('Native layout save is unconfirmed. Verify the same request with Save with receipt. Do not use ordinary save.','שמירת הפריסה עם קבלה טרם אומתה. בחר שוב שמירה עם קבלה כדי לבדוק את אותה בקשה. אין להשתמש בשמירה רגילה.'));}
function dashboardNativeSend(ctx,action,extra={}){
  const job=dashboardCloudJob={...ctx,request:reqId(),action,...extra};
  dashboardCloudUI();$('dashCloudStatus').textContent=dashRecoveryText('Checking native layout…','בודק פריסת ענן…');
  const payload=action==='native_save'?{request:job.request,action:'save',intent:job.intent}:{request:job.request,action:'prepare'};
  if(!rawCmd('phone_layout_native',payload)){dashboardCloudReset();if(action==='native_save')dashboardNativeUnknown();else dashboardCloudStatus('Native layout service unavailable.');return;}
  dashboardCloudTimer=setTimeout(()=>{if(dashboardCloudJob!==job)return;dashboardCloudReset();if(!dashboardNativeCurrent(ctx))return;if(action==='native_save')dashboardNativeUnknown();else dashboardCloudStatus(action==='ordinary_fallback_prepare'?dashRecoveryText('Could not verify a fresh base. Load the cloud layout and choose a new ordinary save.','לא ניתן לאמת בסיס עדכני. טען את פריסת הענן ובחר שמירה רגילה חדשה.'):'Native layout preparation unavailable.');},25000);
}
async function dashboardNativeLayoutRequest(){
  if(!dashboardOwner()||!dashboardReady()||ws?.relayDegraded||dashboardCloudJob)return;
  const ctx=dashboardNativeContext();
  try{
    const scope=await dashboardNativeScope(ctx.identity);
    await dashboardNativeLock(scope,()=>{
      if(!dashboardNativeCurrent(ctx)||dashboardCloudJob)throw Error();
      const {keys,raw,previous}=dashboardNativeStored(scope);
      if(previous?.phase==='ordinary_pending'){dashboardNativeOrdinaryUnknown();return;}
      if(previous&&['pending','lease_busy'].includes(previous.phase)){
        if(!confirm(dashRecoveryText('Verify the exact earlier layout request? Local edits made since then will not be included.','לבדוק את בקשת הפריסה הקודמת בדיוק? שינויים מקומיים מאז לא ייכללו.')))return;
        const next=dashboardNativePersist(keys,{intent:previous.intent,phase:'pending'},raw);
        dashboardNativeSend(ctx,'native_save',{scope,keys,raw:next,intent:previous.intent});return;
      }
      if(!confirm(dashRecoveryText('Check the current cloud layout before saving your local layout with a native receipt?','לבדוק את פריסת הענן הנוכחית לפני שמירת הפריסה המקומית עם קבלה?')))return;
      dashboardNativeSend(ctx,'native_prepare',{scope,before:JSON.stringify(dashboardPrefs)});
    });
  }catch{if(dashboardNativeCurrent(ctx))dashboardNativeUnknown();}
}
async function dashboardNativeLayoutReceive(m){
  const job=dashboardCloudJob;
  if(!job||!['native_prepare','native_save','ordinary_fallback_prepare'].includes(job.action)||m.request!==job.request||!dashboardNativeCurrent(job))return;
  clearTimeout(dashboardCloudTimer);
  try{
    await dashboardNativeLock(job.scope,async()=>{
      if(dashboardCloudJob!==job||!dashboardNativeCurrent(job))throw Error();
      const {keys,raw,previous}=dashboardNativeStored(job.scope);
      if(job.action==='native_prepare'||job.action==='ordinary_fallback_prepare'){
        const base=m.nativeLayoutBase;
        if(m.error||m.outcome!==undefined||!dashboardNativeExact(base,['version','mode','scope','expectedVersion','expectedDigest','expectedLease','leaseReady'])||
          base.version!==1||base.mode!=='native_only'||base.scope!==job.scope||!dashboardNativeBaseValid(base)||typeof base.leaseReady!=='boolean')throw Error();
        if(previous&&['pending','lease_busy','ordinary_pending'].includes(previous.phase))throw Error();
        if(job.action==='ordinary_fallback_prepare'&&(!previous||!['stale','capacity','ordinary_unadmitted'].includes(previous.phase)||raw!==job.raw))throw Error();
        if(job.before!==JSON.stringify(dashboardPrefs)){dashboardCloudReset();dashboardCloudStatus('Local layout changed. Prepare again.');return;}
        if(!base.leaseReady){dashboardCloudReset();dashboardCloudStatus(dashRecoveryText('Cloud layout has an active lease. Wait six seconds and try again.','פריסת הענן תפוסה. המתן שש שניות ונסה שוב.'));return;}
        if(job.action==='ordinary_fallback_prepare'){
          dashboardNativeOrdinaryDispatch(job,job.scope,keys,raw,previous,base.expectedVersion,job.before);return;
        }
        if(!confirm(dashRecoveryText('Save this exact local layout against the verified cloud version? This replaces the saved cloud layout.','לשמור את הפריסה המקומית המדויקת מול גרסת הענן שאומתה? פעולה זו מחליפה את פריסת הענן השמורה.'))){dashboardCloudReset();return;}
        const offset=Number.isFinite(ws?.serverOffset)?Math.round(ws.serverOffset):0,intent=dashboardNativeIntent({version:1,operationId:crypto.randomUUID(),at:Date.now()+offset,expectedVersion:base.expectedVersion,expectedDigest:base.expectedDigest,expectedLease:base.expectedLease,layout:JSON.parse(job.before)});
        const next=dashboardNativePersist(keys,{intent,phase:'pending'},raw);
        dashboardNativeSend(job,'native_save',{scope:job.scope,keys,raw:next,intent});return;
      }
      if(!previous||previous.phase!=='pending'||raw!==job.raw)throw Error();
      const intent=job.intent,digest=await dashboardNativeHash(dashboardNativeCanonical(intent.layout));
      if(dashboardCloudJob!==job||!dashboardNativeCurrent(job)||localStorage.getItem(keys.pending)!==raw)throw Error();
      const matches=r=>r&&r.version===1&&r.scope===job.scope&&r.operationId===intent.operationId&&r.at===intent.at&&r.expectedVersion===intent.expectedVersion&&r.expectedDigest===intent.expectedDigest&&r.expectedLease===intent.expectedLease&&r.layoutDigest===digest&&r.independentAcceptance===false&&r.durableJournalAck===false;
      const terminal={not_admitted_stale_predecessor:'stale',not_admitted_lease_busy:'lease_busy',not_admitted_capacity:'capacity'}[m.outcome];
      if(terminal){
        const r=m.nativeNotAdmitted;if(!dashboardNativeExact(r,['version','scope','operationId','at','expectedVersion','expectedDigest','expectedLease','layoutDigest','mutationDispatched','independentAcceptance','durableJournalAck'])||!matches(r)||r.mutationDispatched!==false||typeof m.error!=='string'||!m.error)throw Error();
        dashboardNativePersist(keys,{intent,phase:terminal},raw);dashboardCloudReset();dashboardCloudBase=null;
        dashboardCloudStatus(terminal==='lease_busy'?dashRecoveryText('Cloud layout lease is busy. Wait six seconds and verify the same request.','פריסת הענן תפוסה. המתן שש שניות ובדוק שוב את אותה בקשה.'):terminal==='capacity'?dashRecoveryText('Native receipt journal is full; no layout was saved. You may explicitly prepare a fresh Save without receipt.','יומן הקבלות מלא; לא נשמרה פריסה. אפשר להכין במפורש שמירה חדשה ללא קבלה.'):dashRecoveryText('Cloud layout changed; this request was not applied. Prepare a fresh save with or without receipt.','פריסת הענן השתנתה; הבקשה לא בוצעה. הכן שמירה חדשה עם קבלה או בלעדיה.'));
        return;
      }
      const r=m.nativeReceipt;
      if(m.error||m.outcome!==undefined||!dashboardNativeExact(r,['version','kind','operation','scope','operationId','at','expectedVersion','expectedDigest','expectedLease','layoutDigest','appliedVersion','receiptDigest','verified','independentAcceptance','durableJournalAck'])||!matches(r)||r.kind!=='legacy-native-only'||r.operation!=='phone-layout'||r.verified!==true||
        !dashboardNativeVersion(r.appliedVersion)||intent.expectedVersion!==null&&BigInt(r.appliedVersion)<=BigInt(intent.expectedVersion)||!dashboardNativeHashValid(r.receiptDigest)||
        !Number.isSafeInteger(m.updated)||m.updated<Number(r.appliedVersion)||m.updated>8640000000000000)throw Error();
      dashboardNativePersist(keys,{intent,phase:'confirmed',receiptDigest:r.receiptDigest},raw);dashboardCloudReset();dashboardCloudBase=null;
      dashboardCloudStatus(m.updated>Number(r.appliedVersion)?dashRecoveryText('Earlier native receipt verified; cloud layout has since changed.','הקבלה הקודמת אומתה; פריסת הענן השתנתה מאז.'):dashRecoveryText('Layout saved with verified native receipt.','הפריסה נשמרה עם קבלה מקומית מאומתת.'));
    });
  }catch{if(dashboardCloudJob===job){dashboardCloudReset();if(dashboardNativeCurrent(job))job.action==='native_save'?dashboardNativeUnknown():dashboardCloudStatus(job.action==='ordinary_fallback_prepare'?dashRecoveryText('Could not verify a fresh base. Load the cloud layout and explicitly choose a new ordinary save.','לא ניתן לאמת בסיס עדכני. טען את פריסת הענן ובחר במפורש שמירה רגילה חדשה.'):'Native layout preparation unavailable.');}}
}
function dashboardNativeOrdinaryUnknown(){
  dashboardCloudStatus(dashRecoveryText('The ordinary save has no verified receipt and may have succeeded. Load the current cloud layout before choosing a new save; do not repeat the earlier request.','השמירה הרגילה לא אומתה וייתכן שהצליחה. טען את פריסת הענן הנוכחית לפני בחירת שמירה חדשה; אין לחזור על הבקשה הקודמת.'));
}
function dashboardNativeOrdinaryDispatch(ctx,scope,keys,raw,previous,expectedVersion,before){
  if(!dashboardNativeCurrent(ctx)||!previous||!['stale','capacity','ordinary_unadmitted','ordinary_pending'].includes(previous.phase)||
     !(expectedVersion===null||dashboardNativeVersion(expectedVersion))||before!==JSON.stringify(dashboardPrefs))throw Error();
  const unknown=previous.phase==='ordinary_pending';
  if(!confirm(unknown?dashRecoveryText('The prior ordinary save may have succeeded. You loaded the current layout. Create a new conditional replacement WITHOUT a receipt, not a retry?','ייתכן שהשמירה הרגילה הקודמת הצליחה. טענת את הפריסה הנוכחית. ליצור החלפה מותנית חדשה ללא קבלה, לא ניסיון חוזר?'):
    dashRecoveryText('The prior native request was not admitted. Save this exact local layout WITHOUT a receipt against the freshly verified cloud version?','הבקשה הקודמת עם קבלה לא בוצעה. לשמור את הפריסה המקומית המדויקת ללא קבלה, מול גרסת הענן שאומתה כעת?'))){
    dashboardCloudReset();return;
  }
  // No implicit downgrade: fresh owner click/confirmation and exact
  // version CAS on the ordinary route, preserving its six-second lease.
  // Persist uncertainty before dispatch, even though this path has no
  // durable native receipt to prove the ordinary ACK on reconnect.
  const stored=dashboardNativePersist(keys,{intent:previous.intent,phase:'ordinary_pending'},raw);
  dashboardCloudBase=null;dashboardCloudConflict=null;
  const job=dashboardCloudJob={...ctx,request:reqId(),action:'ordinary_fallback_save',scope,keys,raw:stored,expectedVersion,conditional:true,before};
  dashboardCloudUI();$('dashCloudStatus').textContent=dashRecoveryText('Saving without receipt…','שומר ללא קבלה…');
  if(!rawCmd('phone_layout',{request:job.request,action:'save',layout:JSON.parse(before),expectedVersion})){
    dashboardCloudReset();dashboardNativeOrdinaryUnknown();return;
  }
  dashboardCloudTimer=setTimeout(()=>{if(dashboardCloudJob!==job)return;dashboardCloudReset();if(dashboardNativeCurrent(job))dashboardNativeOrdinaryUnknown();},25000);
}
async function dashboardNativeOrdinaryReceive(job,m){
  clearTimeout(dashboardCloudTimer);
  try{
    await dashboardNativeLock(job.scope,()=>{
      if(dashboardCloudJob!==job||!dashboardNativeCurrent(job))throw Error();
      const {keys,raw,previous}=dashboardNativeStored(job.scope);
      if(!previous||previous.phase!=='ordinary_pending'||raw!==job.raw)throw Error();
      const conflict=m.expectedVersionSupported===true&&m.outcome==='conflict'&&typeof m.error==='string'&&m.error;
      const success=m.expectedVersionSupported===true&&m.outcome===undefined&&!m.error&&Number.isSafeInteger(m.updated)&&m.updated>0&&
        m.updated<=8640000000000000&&(job.expectedVersion===null||BigInt(String(m.updated))>BigInt(job.expectedVersion));
      if(!conflict&&!success)throw Error();
      dashboardNativePersist(keys,{intent:previous.intent,phase:conflict?'ordinary_unadmitted':'ordinary_confirmed'},raw);
      dashboardCloudReset();dashboardCloudBase=null;
      if(conflict)dashboardCloudStatus(dashRecoveryText('Cloud layout changed or is busy. No ordinary save was admitted. Prepare a fresh choice.','פריסת הענן השתנתה או תפוסה. לא בוצעה שמירה רגילה. הכן בחירה חדשה.'));
      else dashboardCloudStatus(dashRecoveryText('Layout saved without a native receipt.','הפריסה נשמרה ללא קבלה מקומית.'));
    });
  }catch{if(dashboardCloudJob===job){dashboardCloudReset();if(dashboardNativeCurrent(job))dashboardNativeOrdinaryUnknown();}}
}
// Legacy entrypoint: while any unresolved native record exists for this
// scope, even a separate old-style Save button cannot downgrade it. The
// Web Lock covers the storage check and the ordinary dispatch.
function dashboardNativeGuardLegacy(action,run){
  if(action!=='save')return run();
  const ctx=dashboardNativeContext();
  const fail=()=>{if(dashboardNativeCurrent(ctx))dashboardNativeUnknown();};
  try{
    const marker=localStorage.getItem(DASH_NATIVE_EVER),locks=typeof navigator!=='undefined'?navigator.locks:null;
    if(marker!==null&&marker!=='1')throw Error();
    if(!locks||typeof locks.request!=='function'){
      if(marker!==null)throw Error();
      // Verify no surviving scoped record if crypto exists. No native
      // operation can be allocated by this browser without Web Locks.
      if(typeof crypto!=='undefined'&&crypto.subtle)
        return dashboardNativeScope(ctx.identity).then(scope=>{if(!dashboardNativeCurrent(ctx)||dashboardCloudJob)throw Error();if(dashboardNativeStored(scope).previous)throw Error();return run();}).catch(fail);
      return run();
    }
    return dashboardNativeScope(ctx.identity).then(scope=>dashboardNativeLock(scope,()=>{
      if(!dashboardNativeCurrent(ctx)||dashboardCloudJob)throw Error();
      const {keys,raw,previous}=dashboardNativeStored(scope);
      if(!previous||['confirmed','ordinary_confirmed'].includes(previous.phase))return run();
      if(['pending','lease_busy'].includes(previous.phase))throw Error();
      const observed=dashboardCloudObserved();
      // A deliberate load after the terminal/unknown result is an
      // alternate fresh base when strict optional read is unavailable.
      // The current version is still compared by the actual legacy write.
      if(observed?.observedAction==='load'&&Number.isSafeInteger(observed.observedAt)&&observed.observedAt>previous.stateAt){
        return dashboardNativeOrdinaryDispatch(ctx,scope,keys,raw,previous,observed.version,JSON.stringify(dashboardPrefs));
      }
      if(previous.phase==='ordinary_pending'){dashboardNativeOrdinaryUnknown();return;}
      if(!['stale','capacity','ordinary_unadmitted'].includes(previous.phase))throw Error();
      if(!confirm(dashRecoveryText('The native request was not admitted. Check the current cloud layout before choosing an ordinary save without receipt?','הבקשה עם קבלה לא בוצעה. לבדוק את פריסת הענן הנוכחית לפני בחירת שמירה רגילה ללא קבלה?')))return;
      dashboardNativeSend(ctx,'ordinary_fallback_prepare',{scope,raw,before:JSON.stringify(dashboardPrefs)});
      return;
    })).catch(fail);
  }catch{fail();}
}
$('dashCloudSave').onclick=()=>dashboardCloudRequest('save');
$('dashCloudNativeSave').onclick=()=>dashboardNativeLayoutRequest();
$('dashCloudLoad').onclick=()=>dashboardCloudRequest('load');
function dashboardEditOpen(){dashboardEditDraw();dashboardCloudUI();$('dashboardEditor').showModal();}
$('dashEdit').onclick=dashboardEditOpen;
$('dashSettingsLink').onclick=()=>{$('settings').close();dashboardEditOpen();};
$('dashDone').onclick=()=>$('dashboardEditor').close();
$('dashLanding').onchange=()=>{dashboardPrefs.landing=$('dashLanding').value;dashboardSave();};
$('dashDensity').onchange=()=>{dashboardPrefs.density=$('dashDensity').value;dashboardSave();};
$('dashReset').onclick=()=>{dashboardPrefs=dashboardDefaults();dashboardSave();};
setInterval(()=>{if(view==='dashboard'&&!document.hidden&&!phonePaused){dashboardDraw();dashboardRequest();}if($('dashboardEditor').open)dashboardCloudUI();},2000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&view==='dashboard'){dashboardDraw();dashboardRequest();}});
dashboardApply();
/* End dashboard preferences */

