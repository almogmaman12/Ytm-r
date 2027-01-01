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
  dashboardCloudBase=version===undefined?null:{sock:job.sock,identity:job.identity,code:job.code,version};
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
function dashboardCloudUI(){dashboardCloudObserved();const hadConflict=!!dashboardCloudConflict,conflicted=dashboardCloudHasConflict(),hadUncertain=!!dashboardCloudUncertain,uncertain=dashboardCloudHasUncertain(),protectedMode=dashboardProtected(),disabled=!dashboardOwner()||!dashboardReady()||!!ws?.relayDegraded||!!dashboardCloudJob;$('dashCloudSave').disabled=disabled;$('dashCloudLoad').disabled=disabled;
  const status=$('dashCloudStatus');if(hadUncertain&&!uncertain||hadConflict&&!conflicted)status.textContent='';if(protectedMode){status.dataset.protected='true';status.textContent=dashRecoveryText('Cloud layout is unavailable during recovery. Local customization still works.','פריסת הענן אינה זמינה במהלך ההתאוששות. ההתאמה המקומית עדיין פועלת.');}else if(status.dataset.protected==='true'){delete status.dataset.protected;status.textContent='';}
  if(!protectedMode&&!dashboardCloudJob&&!status.textContent){if(conflicted)dashboardCloudStatus(dashboardCloudConflictWarning());else if(uncertain)status.textContent=dashboardCloudPriorWarning();}
}
function dashboardCloudReset(disconnected=false){if(disconnected){dashboardCloudMarkUncertain(dashboardCloudJob);dashboardCloudBase=null;}clearTimeout(dashboardCloudTimer);dashboardCloudJob=null;$('dashCloudStatus').textContent='';dashboardCloudUI();}
function dashboardCloudRequest(action){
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
$('dashCloudSave').onclick=()=>dashboardCloudRequest('save');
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

