/* Owner-only relay diagnostics and private activity history. */
let relayHealthId='',relayHealthTimer=null,activityId='',activityTimer=null,activityDevice='',activityFilter='all',activityRows=[];
const reqId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const dateTime=v=>Number.isFinite(v)?new Date(v).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'Not saved yet';
function relayHealthDisconnected(){
  clearTimeout(relayHealthTimer);relayHealthId='';$('relayHealthRefresh').disabled=false;$('relayHealthRows').textContent='';$('relayHealthStatus').textContent='Not connected to the relay. Reconnect and check again.';
  clearTimeout(activityTimer);activityId='';activityRows=[];$('activityItems').textContent='';$('activityRefresh').disabled=false;$('activityStatus').textContent='Disconnected. Reconnect and refresh history.';
}
function relayHealthRequest(){
  if(!getToken())return;
  clearTimeout(relayHealthTimer);relayHealthId=reqId();$('relayHealthRows').textContent='';$('relayHealthRefresh').disabled=true;$('relayHealthStatus').textContent='Checking live relay and database…';
  if(!rawCmd('relay_health',{request:relayHealthId})){relayHealthDisconnected();return;}
  relayHealthTimer=setTimeout(()=>{relayHealthId='';$('relayHealthRefresh').disabled=false;$('relayHealthStatus').textContent='No response. Try again once the relay is connected.';},20000);
}
// Legacy relay versions omit dbSource/dbProvider. Their SQL probe remains
// labeled as a legacy check; new routed observations never imply live SQL.
function databaseHealthView(m){
  const provider=['Neon','Supabase','Cloudflare D1','Turso'].includes(m.dbProvider)?m.dbProvider:null;
  if(m.dbSource==='authority'){
    const verified=m.db==='verified'&&provider!==null;
    return {title:phoneT('Database authority')+(provider?' · '+provider:''),value:phoneT(verified?'Authority verified':'Unverified'),good:verified,
      detail:phoneT('Observed router authority · no database connection test.')};
  }
  return {title:phoneT('Neon database'),value:phoneT(m.db==='connected'?'Connected':m.db==='not_configured'?'Not configured':'Unavailable'),good:m.db==='connected',
    detail:m.db==='connected'&&Number.isFinite(m.latency)?phoneT('Live SQL check')+' · '+m.latency+' ms':phoneT('Music controls do not require a database query.')};
}
function relayHealthReceive(m){
  if(getToken()&&pcServiceId&&m.request===pcServiceId){clearTimeout(pcServiceTimer);pcServiceId='';pcServiceResult=m;if(view==='pc'&&pcLastData)drawPcDashboard({data:pcLastData});return;}
  if(!getToken()||m.request!==relayHealthId)return;
  clearTimeout(relayHealthTimer);relayHealthId='';$('relayHealthRefresh').disabled=false;
  if(m.error){$('relayHealthStatus').textContent=m.error;return;}
  const rows=$('relayHealthRows');rows.textContent='';
  const add=(title,value,tone,detail)=>{
    const row=document.createElement('div'),dot=document.createElement('span'),copy=document.createElement('div'),sm=document.createElement('small'),v=document.createElement('span');
    row.className='relay-health-row';dot.className='relay-health-dot '+tone;copy.className='health-copy';copy.textContent=title;sm.textContent=detail;copy.append(sm);v.className='health-value';v.textContent=value;row.append(dot,copy,v);rows.append(row);
  };
  const uptime=Math.floor((m.uptime||0)/60000);
  add('Render relay','Connected','good','Uptime '+Math.floor(uptime/60)+'h '+uptime%60+'m');
  add('GitHub release endpoint',m.github?.status||'Unknown',m.github?.status==='reachable'?'good':'warn','HTTP reachability only; package signature is checked separately.');
  add('Windows companion',m.companionFresh?'Connected':m.companion?'Connecting':'Offline',m.companionFresh?'good':'warn',m.companionVersion||'No current snapshot');
  const dbHealth=databaseHealthView(m);add(dbHealth.title,dbHealth.value,dbHealth.good?'good':'warn',dbHealth.detail);
  add('PC playback',m.pc?'Connected':'Offline',m.pc?'good':'warn',m.version?'PC code version '+m.version:'YouTube Music / YouTube tab');
  add('PC helper',m.helper?'Connected':'Offline',m.helper?'good':'warn','Handles wake and calendar synchronization');
  const c=m.calendar||{};
  add('Calendar cache',c.status==='locked'?'Locked':c.at?'Saved':'Empty',c.status==='locked'?'warn':c.at?'good':'warn',c.at?c.count+' events · '+dateTime(c.at):'No readable calendar snapshot');
  add('Calendar backup',c.writeFailed?'Write failed':c.pending?'Saving':c.savedAt?'Saved':'Not saved',c.writeFailed?'bad':c.savedAt&&!c.pending?'good':'warn',(c.mode==='neon'?'Neon':'Local file')+' · '+dateTime(c.savedAt));
  add('Notification subscriptions',String(m.subscriptions||0)+' registered',m.subscriptions?'good':'warn',m.pushStable?'Stable server key · delivery not tested':'Temporary server key');
  add('Device history',m.activityStorage==='neon'?'Persistent':'Session only',m.activityStorage==='neon'?'good':'warn',String(m.devices||0)+' paired devices');
  $('relayHealthStatus').textContent=phoneT('Checked')+' '+dateTime(m.checkedAt)+'. '+phoneT('Service status does not guarantee notification delivery.');
}
$('relayHealthRefresh').onclick=relayHealthRequest;
const activityLabels={paired:['+','Paired'],connected:['↗','Connected'],disconnected:['↙','Disconnected'],renamed:['✎','Renamed'],paused:['Ⅱ','Access paused'],resumed:['▶','Access resumed'],calendar_allowed:['✓','Calendar allowed'],calendar_denied:['×','Calendar disabled'],profile_changed:['✓','Permission profile changed'],removed:['×','Removed'],signed_out:['↩','Signed out'],playback:['♪','Playback request'],queue:['≡','Queue change requested'],volume:['◉','Volume change requested'],playlist:['+','Playlist change requested']};
const musicActivity=new Set(['playback','queue','volume','playlist']);
function activityOpen(id='',name=''){
  if(!getToken())return;
  activityDevice=id;activityFilter='all';activityRows=[];$('activityItems').textContent='';$('activityScope').textContent=id?'History for '+name:'All paired devices, including removed devices';
  document.querySelectorAll('[data-activity]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.activity==='all')));
  if(!$('activityDlg').open)$('activityDlg').showModal();activityRequest();
}
function activityRequest(){
  if(!getToken())return;
  clearTimeout(activityTimer);activityId=reqId();$('activityRefresh').disabled=true;$('activityStatus').textContent='Loading activity…';
  if(!rawCmd('device_activity',{request:activityId,deviceId:activityDevice})){relayHealthDisconnected();return;}
  activityTimer=setTimeout(()=>{activityId='';$('activityRefresh').disabled=false;$('activityStatus').textContent='No response. Refresh to try again.';},20000);
}
function activityReceive(m){
  if(!getToken()||m.request!==activityId||!$('activityDlg').open)return;
  clearTimeout(activityTimer);activityId='';$('activityRefresh').disabled=false;
  if(m.error){$('activityStatus').textContent=m.error;return;}
  activityRows=Array.isArray(m.entries)?m.entries:[];
  $('activityStatus').textContent=(m.storage==='neon'?'Last 30 days · up to 200 entries':'Session only')+' · Repeated music requests grouped over 30 seconds.';
  activityDraw();
}
function activityDraw(){
  const root=$('activityItems');root.textContent='';let prev='';
  const rows=activityRows.filter(r=>activityFilter==='all'||(activityFilter==='remote'?musicActivity.has(r.type):!musicActivity.has(r.type)));
  for(const e of rows){
    const label=activityLabels[e.type];if(!label||!Number.isFinite(e.at))continue;
    const d=new Date(e.at),day=d.toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric',year:'numeric'});
    if(day!==prev){const head=document.createElement('div');head.className='activity-day';head.textContent=day;root.append(head);prev=day;}
    const row=document.createElement('div'),mark=document.createElement('span'),copy=document.createElement('div'),sm=document.createElement('small'),time=document.createElement('span');
    row.className='activity-entry';mark.className='activity-mark';mark.textContent=label[0];copy.className='activity-copy';copy.textContent=label[1];sm.textContent=e.name||'Phone';copy.append(sm);time.className='activity-time';time.textContent=d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});row.append(mark,copy,time);root.append(row);
  }
  if(!root.children.length){const empty=document.createElement('p');empty.className='relay-health-caption';empty.textContent='No matching activity yet.';root.append(empty);}
}
$('activityAll').onclick=()=>activityOpen();$('activityClose').onclick=()=>$('activityDlg').close();$('activityRefresh').onclick=activityRequest;
$('activityDlg').addEventListener('close',()=>{clearTimeout(activityTimer);activityId='';activityRows=[];$('activityItems').textContent='';});
document.querySelectorAll('[data-activity]').forEach(b=>b.onclick=()=>{activityFilter=b.dataset.activity;document.querySelectorAll('[data-activity]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));activityDraw();});
/* System Center: update checks only while the relay is already connected. */
const APP_BUILD='__YTM_APP_VERSION__';
let nextRelease=null,updateBusy=false,lastUpdateCheck=0,dismissedRelease='',appCheckInFlight=false;
let systemTab='',systemId='',systemTimer=null;
let opsData=null,opsSearch='',opsSeverity='all',opsLive=false,opsPendingAction='',opsReport=null;
$('systemVersion').textContent='Installed app build: '+APP_BUILD;
function releaseNote(data){return Array.isArray(data.notes)?data.notes.filter(n=>typeof n==='string').slice(0,5).join(' '):'A new version is available.';}
async function checkAppUpdate(manual=false){
  if(appCheckInFlight)return;
  if(!ws||ws.readyState!==1||phonePaused||document.hidden){if(manual)$('systemUpdateState').textContent='Connect to the relay before checking.';return;}
  if(!manual&&Date.now()-lastUpdateCheck<pollInterval('update'))return;
  appCheckInFlight=true;lastUpdateCheck=Date.now();if(manual)$('systemUpdateState').textContent='Checking…';
  try{
    const r=await fetch('/app-version.json',{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Unavailable');
    const data=await r.json();if(!/^[a-f0-9]{16}$/.test(data.version))throw Error('Invalid build');
    nextRelease=data.version!==APP_BUILD?data:null;
    $('systemApplyUpdate').hidden=!nextRelease;
    $('appUpdateBanner').hidden=!nextRelease||dismissedRelease===data.version;
    $('appUpdateNote').textContent=releaseNote(data);
    $('systemUpdateState').textContent=nextRelease?'New version '+data.version+' available. '+releaseNote(data):'You are using the latest phone app.';
  }catch{if(manual)$('systemUpdateState').textContent='Could not check for updates. Try again.';}
  finally{appCheckInFlight=false;}
}
async function applyAppUpdate(){
  if(updateBusy||!nextRelease)return;
  updateBusy=true;$('appUpdateNow').disabled=$('systemApplyUpdate').disabled=true;
  try{
    const u=new URL('/index.html',location.origin);for(const [k,v] of new URLSearchParams(location.search))if(k!=='app_update')u.searchParams.append(k,v);
    u.searchParams.set('app_update',nextRelease.version);
    const res=await fetch(u,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!res.ok||!(await res.text()).includes("const APP_BUILD='"+nextRelease.version+"'"))throw Error('Build unavailable');
    location.replace(u.href);
  }catch{$('systemUpdateState').textContent='Could not download the new build. Try again.';toast('Update not downloaded. Try again.');updateBusy=false;$('appUpdateNow').disabled=$('systemApplyUpdate').disabled=false;}
}
$('appUpdateLater').onclick=()=>{dismissedRelease=nextRelease?.version||'';$('appUpdateBanner').hidden=true;};
$('appUpdateNow').onclick=$('systemApplyUpdate').onclick=applyAppUpdate;
$('systemCheckUpdate').onclick=()=>checkAppUpdate(true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkAppUpdate(false);});
setInterval(()=>checkAppUpdate(false),60000);
// Read-only checks. Existing companion check actions fetch signed update metadata; no installs.
let connectionCheck=null;
const connectionLabels=['Phone','Relay','Chrome extension','Music tab','Windows companion'];
function connectionRow(index,status,detail){
  const row=$('connectionCheckRows').children[index];if(!row)return;
  row.dataset.state=status;row.querySelector('i').className='relay-health-dot '+(status==='ok'?'good':status==='checking'?'':'warn');
  row.querySelector('small').textContent=phoneT(detail);row.querySelector('span').textContent=phoneT(connectionLabels[index])+' · '+phoneT(status==='ok'?'Passed':status==='failed'?'Failed':status==='unknown'?'Unconfirmed':status==='skipped'?'Optional':'Checking…');
}
function connectionUpdate(title,detail,tone=''){
  sysEvent($('connectionCheckUpdates'),phoneT(title),phoneT(detail),tone);
}
function connectionCheckFinish(){
  if(!connectionCheck)return;
  clearTimeout(connectionCheck.timer);const rows=[...$('connectionCheckRows').children],bad=rows.findIndex(r=>r.dataset.state==='failed'),unknown=rows.some(r=>['checking','unknown'].includes(r.dataset.state));
  $('connectionCheckStatus').textContent=bad>=0?phoneT('First broken link:')+' '+phoneT(connectionLabels[bad]):phoneT(unknown?'Some checks could not be confirmed.':'All available connection checks passed.');
  if(bad>=0){const tips=['Restore Wi-Fi or mobile data on your phone.','Check your relay URL and access code, then reconnect.','Open Chrome and verify the extension helper is enabled.','Open or reload YouTube Music or YouTube on your PC.','Check that Windows companion is running and its relay connection is enabled.'];connectionUpdate('Suggested next step',tips[bad],'warn');}
  $('connectionCheckRun').disabled=false;connectionCheck=null;
}
function connectionCheckDisconnect(){
  if(!connectionCheck)return;
  connectionRow(1,'failed','Relay disconnected during the check.');
  for(let i=2;i<5;i++)if($('connectionCheckRows').children[i]?.dataset.state==='checking')connectionRow(i,'unknown','Not checked.');
  connectionCheckFinish();
}
async function connectionCheckStart(){
  if(connectionCheck)return;
  const request=reqId(),root=$('connectionCheckRows');root.replaceChildren();$('connectionCheckUpdates').replaceChildren();$('connectionCheckRun').disabled=true;
  for(const title of connectionLabels){sysEvent(root,phoneT(title),phoneT('Checking…'));root.lastElementChild.dataset.state='checking';}
  $('connectionCheckStatus').textContent=phoneT('Running connection and update checks…');
  const run=connectionCheck={request,socket:ws,snapshot:null,queue:[],nativeRequest:'',timer:null,protected:ws?.relayDegraded===true};
  const online=navigator.onLine!==false;connectionRow(0,online?'ok':'failed',online?'Phone network is available.':'Phone has no network connection.');
  if(!online||ws?.readyState!==1||!ws.phoneAuthed){connectionRow(1,'failed','Relay is not authenticated or connected.');for(let i=2;i<5;i++)connectionRow(i,'unknown','Not checked.');connectionCheckFinish();return;}
  connectionRow(1,'checking','Waiting for relay response.');
  run.timer=setTimeout(()=>{if(connectionCheck!==run)return;connectionRow(1,'failed','Relay did not answer the diagnostic request.');for(let i=2;i<5;i++)connectionRow(i,'unknown','Not checked.');connectionCheckFinish();},8000);
  if(!rawCmd('connection_check',{request})){connectionCheckDisconnect();return;}
  // The protected diagnostic only checks the existing secure socket.
  if(run.protected)return;
  try{
    const resp=await fetch('/app-version.json',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!resp.ok)throw Error('version');const data=await resp.json();if(!/^[a-f0-9]{16}$/.test(data.version))throw Error('version');
    if(connectionCheck!==run)return;
    connectionUpdate('Phone app',data.version===APP_BUILD?'Up to date.':'Update available: '+data.version,data.version===APP_BUILD?'good':'warn');
    void checkAppUpdate(true);
  }catch{if(connectionCheck===run)connectionUpdate('Phone app','Could not verify the latest version.','warn');}
  finally{if(connectionCheck===run){run.phoneDone=true;connectionCheckMaybeFinish(run);}}
}
function connectionCheckMaybeFinish(run){
  if(connectionCheck===run&&run.phoneDone&&run.tabDone&&run.nativeDone)connectionCheckFinish();
}
function connectionCheckReceive(m){
  const run=connectionCheck;if(!run||m.request!==run.request||run.socket!==ws)return;
  if(run.protected){
    if(m.stage!=='protected_snapshot'||typeof m.pc!=='boolean'||ws?.relayDegraded!==true||
      !getToken()||!getCode()||!phoneContextMatches(ws)||ws.readyState!==1||!ws.phoneAuthed||phonePaused)return;
    clearTimeout(run.timer);
    connectionRow(1,'ok','Authenticated protected relay responded.');
    connectionRow(2,'unknown','Background helper not checked in protected recovery.');
    connectionRow(3,m.pc?'unknown':'failed',m.pc?'Music socket connected; player not checked.':'No connected YouTube Music or YouTube tab.');
    connectionRow(4,'unknown','Windows companion not checked in protected recovery.');
    connectionUpdate('Update checks','Unavailable during protected recovery.','warn');
    connectionCheckFinish();return;
  }
  if(m.stage==='protected_snapshot')return;
  if(m.stage==='snapshot'){
    run.snapshot=m;connectionRow(1,'ok','Authenticated relay responded.');
    connectionRow(2,m.helper?'ok':m.pc?'unknown':'failed',m.helper?'Chrome background helper connected.':m.pc?'Playback connected; background helper unavailable.':'Chrome extension helper is offline.');
    connectionRow(3,m.pc?'checking':'failed',m.pc?'Checking the live music tab.':'No connected YouTube Music or YouTube tab.');
    let optionalCompanion=m.browserUpdate?.mode==='basic';try{optionalCompanion=optionalCompanion||['basic','ota'].includes(localStorage.getItem('phone_setup_mode'));}catch{}
    if(optionalCompanion&&!m.companion)connectionRow(4,'skipped','Optional companion not installed.');else connectionRow(4,m.companion===null?'unknown':m.companionFresh?'ok':m.companion?'unknown':'failed',m.companion===null?'Owner access required.':m.companionFresh?'Fresh Windows status received.':m.companion?'Connected; no fresh Windows snapshot.':'Windows companion is offline.');
    if(m.browserUpdate?.mode==='basic')connectionUpdate('Local bundled code','Manual updates only.','good');
    else if(m.ota&&m.browserUpdate?.otaVersion)connectionUpdate('OTA payload',m.ota.version===m.browserUpdate.otaVersion?'Up to date.':'Available relay version: '+m.ota.version,m.ota.version===m.browserUpdate.otaVersion?'good':'warn');
    else connectionUpdate('OTA payload','Could not verify the installed payload.','warn');
    if(m.browserUpdate&&m.browserUpdate.otaState!=='ok')connectionUpdate('Chrome extension','OTA status: '+m.browserUpdate.otaState,'warn');
    run.queue=[];if(m.windows?.companionUpdate?.enabled)run.queue.push('companion_check');if(m.windows?.extensionUpdate?.enabled)run.queue.push('extension_check');
    if(!run.queue.length){connectionUpdate('Windows and extension updates','Live update checks unavailable or disabled.','warn');run.nativeDone=true;}
    return;
  }
  if(!run.snapshot)return;
  clearTimeout(run.timer);run.tabDone=true;
  connectionRow(3,m.tab==='ready'?'ok':m.tab==='unknown'?'unknown':'failed',m.tab==='ready'?(m.player?'Music tab responded; player found.':'Music tab responded; no active player yet.'):m.tab==='page_unavailable'?'Tab connected but page bridge did not respond.':m.tab==='offline'?'No connected music tab.':'Tab did not confirm the live probe.');
  run.timer=setTimeout(()=>{if(connectionCheck===run){connectionUpdate('Update checks','Update check timed out; refresh status before trying again.','warn');connectionCheckFinish();}},45000);
  connectionCheckNextNative(run);connectionCheckMaybeFinish(run);
}
function connectionCheckNextNative(run){
  if(connectionCheck!==run)return;
  const action=run.queue.shift();if(!action){run.nativeDone=true;connectionCheckMaybeFinish(run);return;}
  run.nativeRequest=reqId();run.nativeAction=action;
  if(!rawCmd('native_action',{request:run.nativeRequest,action,value:null})){connectionUpdate('Update checks','Could not send update check.','warn');run.nativeDone=true;connectionCheckMaybeFinish(run);}
}
function connectionCheckNativeReceive(m){
  const run=connectionCheck;if(!run||!run.nativeRequest||m.request!==run.nativeRequest)return false;
  const companion=run.nativeAction==='companion_check',title=companion?'Windows companion update':'Chrome shell update',u=companion?m.data?.state?.companionUpdate:m.data?.state?.extensionUpdate;
  run.nativeRequest='';
  connectionUpdate(title,m.error|| (m.actionOk===false?'Update check failed.':u?.latest&&u?.current?(u.latest===u.current?'Up to date.':'Installed '+u.current+' · available '+u.latest):m.actionMessage||'Latest version could not be confirmed.'),m.error||m.actionOk===false||!u?.latest||u.latest!==u.current?'warn':'good');
  connectionCheckNextNative(run);return true;
}
$('connectionCheckRun').onclick=connectionCheckStart;
function systemDisconnected(){
  if(typeof nativeNotificationRequestContext!=='undefined'){nativeNotificationRequestContext=null;nativeNotificationContext=null;}
  opsUnconfirmedView=null;
  cloudAlertTarget=null;invalidateCloudPromotion();
  clearTimeout(systemTimer);systemId='';opsPendingAction='';opsData=null;opsReport=null;$('systemRefresh').disabled=false;$('systemResults').textContent='';$('systemStatus').textContent=typeof ws!=='undefined'&&ws?.relayDegraded?(phoneLocale==='he'?'מצב חירום מוגן; נתוני הענן אינם זמינים עד להתאוששות.':'Protected recovery; cloud data unavailable until recovery.'):'Disconnected. Refresh after reconnecting.';
}
let opsUnconfirmedView=null;
const opsUnconfirmedLabel='Cloud change not confirmed. Values shown may be from before the request. Do not repeat until independently verified.';
function opsUnconfirmedHere(){return !!opsUnconfirmedView&&!!getToken()&&!!getCode()&&opsUnconfirmedView.tab===systemTab&&opsUnconfirmedView.identity===commandIdentity();}
function opsMarkUnconfirmed(){
  if(!getToken()||!getCode())return;
  opsUnconfirmedView={tab:systemTab,identity:commandIdentity()};$('systemStatus').textContent=phoneT(opsUnconfirmedLabel);
}
const systemTitles={native:'Windows status',overview:'Notifications',history:'Connection history',analytics:'Connection analytics',usage:'Database usage',optimization:'Neon optimization',cloud:'Cloud Manager',logs:'Live relay logs',security:'Security monitor',report:'Diagnostic report',updates:'App updates'};
let cloudPromotionControl=null;
function invalidateCloudPromotion(){
  if(cloudPromotionControl){cloudPromotionControl.disabled=true;cloudPromotionControl=null;}
}
function systemShowMenu(restore=false){
  if(typeof nativeNotificationRequestContext!=='undefined'){nativeNotificationRequestContext=null;nativeNotificationContext=null;}
  opsUnconfirmedView=null;
  cloudAlertTarget=null;invalidateCloudPromotion();
  clearTimeout(systemTimer);systemId='';opsPendingAction='';opsData=null;opsReport=null;systemTab='';
  $('systemMenu').hidden=false;$('systemOwner').hidden=true;$('systemUpdateCard').hidden=true;
  $('systemResults').textContent='';$('systemRefresh').disabled=false;
  const owner=!!getToken()&&!!getCode();
  document.querySelectorAll('[data-system-owner-group]').forEach(g=>g.hidden=!owner);
  $('systemOwnerNote').hidden=owner;$('settingsHeading').textContent='System Center';$('settingsBreadcrumb').textContent='Settings';$('closeSettings').textContent='Back to settings';settingsBody.scrollTop=restore?settingsSystemScroll:0;
}
function systemOpen(){settingsSystemScroll=0;systemShowMenu();checkAppUpdate(false);}
function systemSelect(tab,alert=null){
  if(!systemTitles[tab]||(tab!=='updates'&&(!getToken()||!getCode())))return;
  if(typeof nativeNotificationRequestContext!=='undefined'){nativeNotificationRequestContext=null;nativeNotificationContext=null;}
  opsUnconfirmedView=null;
  cloudAlertTarget=tab==='cloud'?cloudAlertDestination(alert):null;invalidateCloudPromotion();
  if(!systemTab)settingsSystemScroll=settingsBody.scrollTop;
  clearTimeout(systemTimer);systemId='';opsPendingAction='';opsData=null;opsSearch='';opsSeverity='all';opsReport=null;systemTab=tab;
  $('systemMenu').hidden=true;$('systemOwner').hidden=tab==='updates';$('systemOwner').setAttribute('data-view',tab);$('systemUpdateCard').hidden=tab!=='updates';
  $('settingsHeading').textContent=phoneT(systemTitles[tab]);$('settingsBreadcrumb').textContent=phoneT('Settings / System Center');$('closeSettings').textContent=phoneT('Back to System Center');$('systemViewTitle').textContent=phoneT(tab==='cloud'?'Cloud overview':systemTitles[tab]);settingsBody.scrollTop=0;
  if(tab==='updates')checkAppUpdate(false);else systemRequest();
}
// A future qualified owner reply can explicitly admit one versioned warning
// intent. Keep only non-secret immutable operation metadata across reloads;
// no room token, owner credential, journal record or preference document.
function cloudWarningIntent(preferences,value){
  const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
  if(!exact(value,['version','type','operationId','at','expectedDigest','category'])||value.version!==1||value.type!=='cloud-warning-enable'||
    typeof value.operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.operationId)||
    !Number.isSafeInteger(value.at)||value.at<=0||value.at>253402300739999||typeof value.expectedDigest!=='string'||!/^[0-9a-f]{64}$/.test(value.expectedDigest)||
    !['quota','provider','sync','routing','backup'].includes(value.category)||!exact(preferences,[value.category])||preferences[value.category]!==true)
    throw Error('Invalid warning intent');
  return {version:1,type:value.type,operationId:value.operationId,at:value.at,expectedDigest:value.expectedDigest,category:value.category};
}
async function cloudWarningScope(token){
  const encoded=new TextEncoder().encode('ytmr-calendar-v1\0'+token);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoded)),v=>v.toString(16).padStart(2,'0')).join('');
}
async function sendAdmittedWarningIntent(preferences,grant){
  const token=getToken();
  try{
    if(!token||!getCode()||systemTab!=='cloud'||systemId||!grant||grant.mode!=='required'||
      typeof grant.scope!=='string'||!/^[0-9a-f]{64}$/.test(grant.scope))throw Error();
    const intent=cloudWarningIntent(preferences,grant.intent);
    // Match the relay roomKey derivation; never persist the token itself.
    const scope=await cloudWarningScope(token);
    if(scope!==grant.scope||getToken()!==token||!getCode()||systemTab!=='cloud'||systemId)throw Error();
    const key='ytmr:warning-journal-pending-v1:'+scope,stored=localStorage.getItem(key),raw=JSON.stringify(intent);
    // A different unconfirmed operation must be resolved independently,
    // not overwritten or rebound to a current row. No auto replay/expiry.
    if(stored!==null&&stored!==raw)throw Error();
    // Marker is non-secret and never removed just because response is lost.
    // It also blocks accidental legacy fallback after a page reload if the
    // server's admission capability disappears while this intent is pending.
    localStorage.setItem('ytmr:warning-journal-ever-pending-v1','1');
    if(localStorage.getItem('ytmr:warning-journal-ever-pending-v1')!=='1')throw Error();
    localStorage.setItem(key,raw);
    if(localStorage.getItem(key)!==raw)throw Error();
    if(getToken()!==token||!getCode()||systemTab!=='cloud'||systemId)throw Error();
    systemRequest(false,'preferences',preferences,intent);
  }catch{opsMarkUnconfirmed();} // no legacy fallback even if storage/grant fails
}
function requestCloudWarningPreference(preferences,admission){
  if(admission?.mode==='required'){
    return sendAdmittedWarningIntent(preferences,admission);
  }
  // Absence must be observed, never inferred from inaccessible storage.
  // Derive the exact room key even when the marker is absent: a surviving
  // pending intent must still block fallback if the marker alone disappeared.
  let marker;
  try{marker=localStorage.getItem('ytmr:warning-journal-ever-pending-v1');}
  catch{opsMarkUnconfirmed();return;}
  if(marker!==null&&marker!=='1'){opsMarkUnconfirmed();return;}
  const token=getToken();
  return (async()=>{
    try{
      if(!token||!getCode()||systemTab!=='cloud'||systemId)throw Error();
      const scope=await cloudWarningScope(token);
      if(getToken()!==token||!getCode()||systemTab!=='cloud'||systemId||
        localStorage.getItem('ytmr:warning-journal-pending-v1:'+scope)!==null)throw Error();
      systemRequest(false,'preferences',preferences);
    }catch{opsMarkUnconfirmed();}
  })();
}
function systemRequest(live=false,action,preferences,journalIntent){
  if(!getToken()||!getCode()||!systemTab||systemTab==='updates')return;
  if(systemTab==='cloud'&&systemId)return;
  let warningIntent;
  if(journalIntent!==undefined){
    try{
      if(systemTab!=='cloud'||action!=='preferences'||live!==false)throw Error();
      warningIntent=cloudWarningIntent(preferences,journalIntent);
    }catch{opsMarkUnconfirmed();return;}
  }
  if(systemTab==='cloud')invalidateCloudPromotion();
  opsPendingAction='';opsLive=live===true;
  clearTimeout(systemTimer);systemId=reqId();$('systemRefresh').disabled=true;
  $('systemStatus').textContent=phoneT(action==='promote'?'Checking promotion safety…':action==='preferences'?'Saving…':opsLive?'Refreshing live events…':'Loading…');
  if(!opsLive&&(systemTab!=='cloud'||!opsData))$('systemResults').textContent='';
  const cloudParams=systemTab==='cloud'?{action,...(action==='preferences'?{preferences,...(warningIntent?{journalIntent:warningIntent}:{})}:{}),...(action==='shadow_initialize'?{confirmation:preferences===true}:{}),...(action==='promote'?{promotion:preferences}:{}),...(action==='scheduler_configure'?{scheduler:preferences}:{})}:{};
  if(!rawCmd(systemTab==='native'?'native_status':(['history','usage'].includes(systemTab)?'system_':'ops_')+systemTab,{request:systemId,live:opsLive,...cloudParams})){systemDisconnected();return;}
  systemTimer=setTimeout(()=>{systemId='';$('systemRefresh').disabled=false;if(action==='preferences'){opsMarkUnconfirmed();return;}$('systemStatus').textContent=phoneT(action==='promote'?'Promotion not confirmed. Refresh to verify the active database before trying again.':action==='scheduler_configure'?(phoneLocale==='he'?'שינוי לוח הזמנים לא אומת. רענן לפני ניסיון חוזר.':'Schedule change not confirmed. Refresh to verify before retrying.'):'No response. Try again.');},25000);
}
$('systemRefresh').onclick=()=>systemRequest();
document.querySelectorAll('[data-system-tab]').forEach(b=>b.onclick=()=>{systemSelect(b.dataset.systemTab);buzz();});
function sysEl(tag,cls,txt){const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;}
function sysBytes(n){n=Number(n)||0;return n>=1048576?(n/1048576).toFixed(2)+' MB':(n/1024).toFixed(1)+' KB';}
function sysDuration(ms){const m=Math.max(0,Math.round(ms/60000));return m>=60?Math.floor(m/60)+'h '+m%60+'m':m+' min';}
function sysEvent(root,title,detail,tone=''){
  const row=sysEl('div','system-event'),dot=sysEl('i','relay-health-dot '+tone);row.append(dot,sysEl('span','',title),sysEl('small','',detail));root.append(row);
}
function sysTitle(root,t){root.append(sysEl('h4','system-section-title',phoneT(t)));}
function nativeAction(action,value=null){
  if(systemTab!=='native'||systemId||!getToken()||!getCode())return;
  if(ws?.readyState!==1||!ws.phoneAuthed){commandFailure(action,'not_sent',()=>nativeAction(action,value));return;}
  if(action==='chrome_close'&&!confirm('Close all visible Chrome windows on your PC? Unsaved work or prompts may prevent closure.'))return;
  if(action==='companion_update'&&!confirm('Update the Windows companion? It will temporarily disconnect. Chrome will stay open.'))return;
  if(action==='extension_rollback'&&!confirm('Restore this older signed extension? Automatic extension updates will be paused. Chrome will close and reopen if possible.'))return;
  if(action==='extension_update'&&!confirm('Install this exact signed update? Chrome will close gracefully and reopen if it was open. Review the permissions above first.'))return;
  systemId=reqId();$('systemRefresh').disabled=true;$('systemStatus').textContent='Sending Windows action…';
  if(!rawCmd('native_action',{request:systemId,action,value})){systemDisconnected();return;}
  clearTimeout(systemTimer);systemTimer=setTimeout(()=>{systemId='';$('systemRefresh').disabled=false;$('systemStatus').textContent='No confirmation. Refresh before trying again.';},/^(extension|companion)_/.test(action)?340000:12000);
}
function nativeReceive(m){
  if(pcId&&m.request===pcId){clearTimeout(pcTimer);pcId='';$('pcRefresh').disabled=false;pcNextPollAt=Date.now()+pcPollDelay(m.data?.online&&!!m.data?.state&&!m.error,!!pcPendingAction);pcPendingAction='';if(view==='pc'&&getToken()&&getCode()){drawPcDashboard(m);if(pcCheckQueue.length&&!m.error)pcRequest(pcCheckQueue.shift());else pcCheckQueue=[];}return;}
  if(systemTab!=='native'||!systemId||m.request!==systemId||!getToken()||!getCode())return;
  clearTimeout(systemTimer);systemId='';$('systemRefresh').disabled=false;
  drawNative(m,$('systemResults'),$('systemStatus'),nativeAction);
}
function drawNative(m,root,status,act){
  if(root.querySelector('[data-slider-active]'))return;
  root.textContent='';
  if(m.error){status.textContent=m.error;return;}
  const d=m.data||{},s=d.state;
  if(!d.online){status.textContent='Windows companion offline or not enabled.';root.append(sysEl('p','relay-health-caption','Enable Windows status connection in the companion tray menu. Use your configured HTTPS relay, room token and PC code. Both relay access codes must be at least eight characters.'));return;}
  if(!s){status.textContent='Connected; no fresh status yet. Refresh shortly.';return;}
  status.textContent='Connected · last snapshot '+dateTime(s.at)+(m.actionMessage?' · '+m.actionMessage:'');
  const gib=n=>Number.isFinite(n)?(n/1024).toFixed(1)+' GB':'Unavailable';
  const memory=Number.isFinite(s.ramTotal)&&Number.isFinite(s.ramAvailable)?gib(s.ramTotal-s.ramAvailable)+' / '+gib(s.ramTotal):'Unavailable';
  opsMetric(root,[['Companion version',s.version||'Unknown'],['PC uptime',Number.isFinite(s.uptime)?sysDuration(s.uptime*1000):'Unavailable'],['Memory used',memory],['Battery',Number.isFinite(s.battery)?s.battery+'%':'Not available'],['Power',s.power==='ac'?'Plugged in':s.power==='battery'?'On battery':'Unknown']]);
  sysTitle(root,'Windows companion updates');
  const cu=s.companionUpdate;
  opsMetric(root,[['Installed companion',cu?.current||s.version||'Unknown'],['Latest MSIX release',cu?.latest||'Check for updates']]);
  if(cu?.status)root.append(sysEl('p','relay-health-caption',cu.status));
  if(cu?.enabled){
    const actions=sysEl('div','ops-actions');opsButton(actions,'Check companion update',()=>act('companion_check'));
    const newer=(a,b)=>{if(!a||!b)return false;const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<4;i++)if(x[i]!==y[i])return x[i]>y[i];return false;};
    if(newer(cu.latest,cu.current)){
      const notes=sysEl('a','','View signed release channel');notes.href='https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel';notes.target='_blank';notes.rel='noopener noreferrer';root.append(notes);
      opsButton(actions,'Approve & update companion',()=>act('companion_update',cu.latest));
    }
    root.append(actions);
  }else root.append(sysEl('p','relay-health-caption',cu?.supported?'Enable owner-phone companion updates in Windows status connection settings.':'Requires the signed MSIX installed through its App Installer channel and an updated companion.'));
  sysTitle(root,'Chrome');
  const chrome=s.chromeOpen===true?'Open':s.chromeOpen===false?(s.chromeRunning===true?'Closed (background processes running)':'Closed'):'Unknown';
  opsMetric(root,[['Chrome windows',chrome]]);
  sysTitle(root,'Chrome extension updates');
  const u=s.extensionUpdate;
  opsMetric(root,[['Installed extension',u?.current||'Unknown'],['Latest signed release',u?.latest||'Check for updates']]);
  if(u?.status)root.append(sysEl('p','relay-health-caption',u.status));
  if(u?.enabled){
    const updates=sysEl('div','ops-actions');opsButton(updates,'Check / review update',()=>act('extension_check'));root.append(updates);
    if(u.review){const r=u.review,review=sysEl('div','system-metric');review.append(sysEl('strong','',r.installed+' → '+r.version));
      const details=sysEl('pre','',r.details||'No permission or capability changes.');details.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0';review.append(details);
      const actions=sysEl('div','ops-actions');opsButton(actions,r.rollback?'Approve signed rollback':'Approve & update extension',()=>act(r.rollback?'extension_rollback':'extension_update',r.hash));review.append(actions);root.append(review);}
  }else root.append(sysEl('p','relay-health-caption','Enable owner phone extension updates in the companion tray Windows status connection settings. Older companion builds need an update.'));
  if(s.controls!==true){
    root.append(sysEl('p','relay-health-caption','Remote controls are disabled. Enable the separate Windows controls option in the companion tray settings.'));
  }else{
    const chromeActions=sysEl('div','ops-actions');opsButton(chromeActions,'Launch Chrome',()=>act('chrome_open'));if(s.canLaunchChromeMinimized===true&&s.chromeOpen===false)opsButton(chromeActions,'Launch Chrome minimized',()=>act('chrome_open_minimized',chosenChromeProfile()||null));opsButton(chromeActions,'Close Chrome',()=>act('chrome_close'));root.append(chromeActions);
    sysTitle(root,'Windows audio');
    const a=s.audio;
    if(a&&Number.isFinite(a.volume)){
      const card=sysEl('div','system-metric'),label=sysEl('strong','',a.volume+'%'),range=sysEl('input');
      range.type='range';range.min='0';range.max='100';range.step='1';range.value=String(a.volume);range.style.width='100%';range.setAttribute('aria-label','Windows master volume');
      range.oninput=()=>label.textContent=range.value+'%';range.onchange=()=>act('volume',Number(range.value));
      card.append(sysEl('small','','Master volume'),label,phoneProtectRange(range));root.append(card);
      const actions=sysEl('div','ops-actions');if(typeof a.muted==='boolean')opsButton(actions,a.muted?'Unmute':'Mute',()=>act('mute',!a.muted));root.append(actions);
      if(Array.isArray(a.devices)&&a.devices.length){
        const output=sysEl('select');output.style.cssText='width:100%;padding:12px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:12px';output.setAttribute('aria-label','Default Windows audio output');
        const placeholder=sysEl('option','','Select audio output');placeholder.value='';placeholder.disabled=true;output.append(placeholder);
        for(const dev of a.devices){const opt=sysEl('option','',dev.name||phoneT('Audio device'));opt.value=dev.id;output.append(opt);}output.value=a.devices.some(d=>d.id===a.device)?a.device:'';
        output.onchange=()=>act('output',output.value);root.append(sysEl('p','relay-health-caption','Default playback device'),output);
      }
    }else root.append(sysEl('p','relay-health-caption','No active audio output detected.'));
    sysTitle(root,'Windows Now Playing');
    const np=s.nowPlaying;
    if(np&&(np.title||np.artist)){const card=sysEl('div','system-metric');card.append(sysEl('small','',np.status||'Current Windows session'),sysEl('strong','',np.title||'Unknown title'),sysEl('span','',np.artist||np.app||''));root.append(card);}
    else root.append(sysEl('p','relay-health-caption','No active Windows media session reported.'));
    sysTitle(root,'Windows media controls');
    const media=sysEl('div','ops-actions');
    for(const [label,cmd] of [['Previous','media_previous'],['Play / pause','media_toggle'],['Next','media_next'],['Stop','media_stop']])opsButton(media,label,()=>act(cmd));root.append(media);
    root.append(sysEl('p','relay-health-caption','Media keys target the app selected by Windows. Apps using a fixed output device may not follow a default-device change.'));
  }
  root.append(sysEl('p','relay-health-caption','Live status refreshes every minute and after actions. Only the owner phone can see it. Encrypted preferences backups are optional.'));
}
let pcId='',pcTimer=null,pcTabsId='',pcTabsTimer=null,pcSection='overview',pcNextPollAt=0,pcPendingAction='',pcPreferenceId='',pcPreferenceTimer=null;
function selectPcSection(section){
  pcSection=section;
  document.querySelectorAll('[data-pc-section]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.pcSection===section)));
  document.querySelectorAll('#pcResults .pc-panel').forEach(p=>p.hidden=p.dataset.section!==section);
  $('pcBrowserTabs').hidden=section!=='browser'||pcLastData?.browserOnline!==true;
  $('pcExtensionSettings').hidden=section!=='settings';
  const files=$('pcFiles');const changed=files.hidden!==(section!=='files');files.hidden=section!=='files';if(section==='files'||changed)fileSectionChanged(section);
}
document.querySelectorAll('[data-pc-section]').forEach(b=>b.onclick=()=>selectPcSection(b.dataset.pcSection));
let pcLastData=null,pcCheckQueue=[],pcServiceId='',pcServiceTimer=null,pcServiceResult=null;
function pcServiceCheck(){if(pcServiceId||!getToken()||!getCode())return;pcServiceId=reqId();if(!rawCmd('relay_health',{request:pcServiceId})){pcServiceId='';return;}pcServiceTimer=setTimeout(()=>{pcServiceId='';pcServiceResult={error:'Service check timed out.'};if(view==='pc'&&pcLastData)drawPcDashboard({data:pcLastData});},22000);if(pcLastData)drawPcDashboard({data:pcLastData});}
let pcReleaseCatalog=null,pcReleaseCatalogPending=null;
const pcExpandedNotes=new Map();
function loadPcReleaseNotes(){
  if(pcReleaseCatalog)return Promise.resolve(pcReleaseCatalog);
  if(pcReleaseCatalogPending)return pcReleaseCatalogPending;
  pcReleaseCatalogPending=fetch('/release-notes.json',{cache:'no-store',signal:AbortSignal.timeout(10000)})
    .then(r=>{if(!r.ok)throw Error('Unavailable');return r.json();})
    .then(data=>{pcReleaseCatalog=data;return data;}).finally(()=>{pcReleaseCatalogPending=null;});
  return pcReleaseCatalogPending;
}
function pcRenderReleaseNotes(card,channel,current,target){
  const details=sysEl('details','pc-release-notes'),body=sysEl('div'),heading=sysEl('summary','','What’s new');
  const key=channel+'|'+(current||'')+'|'+(target||'');
  const newer=channel==='phone'?!!target&&target!==current:channel==='ota'?!!target&&target!==current:pcVersionCompare(target,current)>0;
  details.open=pcExpandedNotes.has(key)?pcExpandedNotes.get(key):newer;
  details.ontoggle=()=>pcExpandedNotes.set(key,details.open);
  details.append(heading,body);card.append(details);
  function message(t){body.append(sysEl('p','relay-health-caption',t));}
  if(!target){message('Check for an update to see its release details.');return;}
  body.textContent='Loading release notes…';
  loadPcReleaseNotes().then(catalog=>{
    body.textContent='';
    let versions=[];
    if(channel==='phone'){if(catalog.phone?.version===target)versions=[[target,catalog.phone]];}
    else if(channel==='ota'){if(catalog.ota?.[target])versions=[[target,catalog.ota[target]]];}
    else{
      const known=catalog[channel]||{};
      if(newer&&current)versions=Object.entries(known).filter(([v])=>pcVersionCompare(v,current)>0&&pcVersionCompare(v,target)<=0).sort(([a],[b])=>pcVersionCompare(b,a));
      else if(known[target])versions=[[target,known[target]]];
      if(newer&&!known[target])message('Release notes for the exact target version are not available yet. Earlier documented changes may appear below.');
    }
    if(!versions.length){message('No version-specific release notes have been published for this build.');return;}
    for(const [version,entry] of versions){
      body.append(sysEl('div','pc-release-version',version+' · '+entry.title));
      for(const [kind,description] of entry.changes||[]){const r=sysEl('div','pc-release-change');r.append(sysEl('span','pc-release-type',kind),sysEl('span','',description));body.append(r);}
      if(entry.important)body.append(sysEl('p','pc-release-warning',entry.important));
    }
    if(versions.length>1)message('Documented changes across skipped versions. Earlier undocumented changes may not be listed.');
    if(channel==='companion'||channel==='extension')message('Release notes are informational; signed package verification and approval are separate.');
  }).catch(()=>{body.textContent='';message('Release notes unavailable. Refresh to retry.');});
}

function pcConnection(id,ready,label){const e=$(id);e.dataset.ready=String(ready);e.querySelector('span').textContent=label;}
function pcVersionCompare(a,b){if(!a||!b)return null;const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<4;i++){const q=(x[i]||0)-(y[i]||0);if(q)return Math.sign(q);}return 0;}
function drawPcDashboard(m){
  const root=$('pcResults'),status=$('pcStatusText');
  if(root.querySelector('[data-slider-active]'))return;
  if(m.error){status.textContent=m.error;return;}
  const data=m.data||{},s=data.state,u=s?.extensionUpdate,cu=s?.companionUpdate,bu=data.browserUpdate,ota=data.ota;
  pcLastData=data;
  if(fileReaderState?.liveSource==='unsaved'&&s?.fileLiveUnsaved!==true){fileClosePreview();fileStatus('Unsaved preview disabled on PC.');}
  if(pcSection==='files'){const allowed=data.online&&s?.filesEnabled===true;if(!allowed){if(fileAllowed!==false)fileClear();fileAllowed=false;fileAutoLoaded=true;aiDocsShow();fileStatus(s?.filesEnabled===false?'File access is disabled on Windows.':data.online?'Update the Windows companion to enable file previews.':'Windows companion is offline.');}else if(fileAllowed!==true){fileAllowed=true;fileAutoLoaded=false;}}
  if(pcSection==='files'&&s)aiDocsPermission(s.filesEnabled===true?s.fileLiveUnsaved:false);
  const online=data.online===true,ready=online&&!!s,browser=data.browserOnline===true,controls=ready&&s.controls===true;
  $('pcOnline').dataset.online=String(ready||browser);$('pcOnline').textContent=ready?'Connected':online?'Connecting':browser?'Browser only':'Offline';
  pcConnection('pcWindowsState',ready,ready?'Windows connected':online?'Windows connecting':'Windows offline');
  pcConnection('pcChromeState',browser,browser?'Chrome connected':'Chrome offline');
  status.textContent=(ready?'Updated '+dateTime(s.at):online?'Waiting for Windows status…':browser?'Chrome tools remain available.':'Waiting for PC connection…')+(m.actionMessage?' · '+m.actionMessage:'');
  root.textContent='';
  const panels={};
  for(const key of ['overview','browser','updates','health']){const p=sysEl('div','pc-panel');p.dataset.section=key;root.append(p);panels[key]=p;}
  function card(panel,title,meta=''){const c=sysEl('section','pc-card'),h=sysEl('div','pc-card-head');h.append(sysEl('h3','',phoneT(title)));if(meta)h.append(sysEl('small','',phoneT(meta)));c.append(h);panels[panel].append(c);return c;}
  function note(c,value){c.append(sysEl('p','pc-notice',phoneT(value)));}
  function tiles(c,items,cls='pc-metric-grid'){const g=sysEl('div',cls);for(const [label,value] of items){const tile=sysEl('div','pc-metric-tile');tile.append(sysEl('small','',phoneT(label)),sysEl('strong','',phoneT(String(value))));g.append(tile);}c.append(g);}
  function rows(c,items){for(const [label,value] of items){const r=sysEl('div','pc-detail-row');r.append(sysEl('span','',phoneT(label)),sysEl('strong','',phoneT(String(value))));c.append(r);}}
  function actions(c,items,cls='pc-control-grid'){const a=sysEl('div',cls);for(const [label,fn] of items){const b=opsButton(a,label,fn);if(c.dataset.feature==='shortcuts'){const icons={'Browser tools':'browser','Extension settings':'sliders','Update center':'refresh','Diagnostics':'pulse','Launch Chrome':'browser','Launch Chrome minimized':'browser'};const icon=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');icon.setAttribute('class','i');icon.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+(icons[label]||'monitor'));icon.append(use);const caption=sysEl('span','',label);b.replaceChildren(icon,caption);}}c.append(a);}
  const jump=k=>()=>selectPcSection(k);
  const overview=card('overview','Quick access',controls?'Ready':ready?'Read only':'Limited');overview.dataset.feature='shortcuts';
  const shortcuts=[['Browser tools',jump('browser')],['Extension settings',jump('settings')],['Update center',jump('updates')],['Diagnostics',jump('health')]];
  if(controls&&(s.chromeOpen===false||chosenChromeProfile()))shortcuts.unshift(['Launch Chrome',()=>pcAction('chrome_open')]);
  if(controls&&s.canLaunchChromeMinimized===true&&s.chromeOpen===false)shortcuts.unshift(['Launch Chrome minimized',()=>pcAction('chrome_open_minimized',chosenChromeProfile()||null)]);
  actions(overview,shortcuts);
  if(!ready)note(overview,browser?'Windows controls are unavailable, but Chrome browser tools still work.':'The dashboard will refresh automatically when the companion reconnects.');
  const a=s?.audio;
  if(controls&&a&&Number.isFinite(a.volume)){
    const audio=card('overview','Audio output',a.muted?'Muted':'Windows');audio.dataset.feature='audio';
    const label=sysEl('div','pc-big-value',a.volume+'%'),range=sysEl('input');range.type='range';range.min='0';range.max='100';range.value=String(a.volume);range.style.width='100%';range.setAttribute('aria-label','Windows master volume');
    range.oninput=()=>label.textContent=range.value+'%';range.onchange=()=>pcAction('volume',Number(range.value));audio.append(label,phoneProtectRange(range));
    if(typeof a.muted==='boolean')actions(audio,[[a.muted?'Unmute':'Mute',()=>pcAction('mute',!a.muted)]]);
    if(a.devices?.length){const output=sysEl('select','pc-version-input');output.setAttribute('aria-label','Audio output');const placeholder=sysEl('option','',phoneT('Select output'));placeholder.value='';placeholder.disabled=true;output.append(placeholder);for(const dev of a.devices){const op=sysEl('option','',dev.name||'Audio device');op.value=dev.id;output.append(op);}output.value=a.devices.some(d=>d.id===a.device)?a.device:'';output.onchange=()=>pcAction('output',output.value);audio.append(output);}
  }
  if(controls){
    const np=s.nowPlaying,media=card('overview','Windows media',np?.status||'Media keys');
    media.append(sysEl('div','pc-kicker',phoneT('NOW PLAYING')),sysEl('strong','',np?.title||phoneT('No active media session')));
    if(np?.artist||np?.app)media.append(sysEl('p','relay-health-caption',np.artist||np.app));
    actions(media,[['◀◀',()=>pcAction('media_previous')],['Play / pause',()=>pcAction('media_toggle')],['▶▶',()=>pcAction('media_next')],['Stop',()=>pcAction('media_stop')]],'pc-media-buttons');
  }
  if(s){
    const metrics=card('overview','System at a glance');metrics.dataset.feature='metrics';
    const values=[['Uptime',Number.isFinite(s.uptime)?sysDuration(s.uptime*1000):'Unknown'],['Companion',s.version||'Unknown']];
    if(Number.isFinite(s.ramTotal)&&Number.isFinite(s.ramAvailable)&&s.ramTotal>0)values.unshift(['RAM used',Math.round(100*(s.ramTotal-s.ramAvailable)/s.ramTotal)+'%']);
    if(Number.isFinite(s.battery))values.push(['Battery',s.battery+'%']);
    tiles(metrics,values);
    if(Number.isFinite(s.ramTotal)&&Number.isFinite(s.ramAvailable)&&s.ramTotal>0){const used=Math.round(100*(s.ramTotal-s.ramAvailable)/s.ramTotal),bar=sysEl('div','pc-bar'),fill=sysEl('span');fill.style.width=used+'%';bar.append(fill);metrics.append(bar);}
  }
  const chrome=card('browser','Chrome',browser?'Helper online':'Helper offline');
  rows(chrome,[['Browser windows',s?.chromeOpen===true?'Open':s?.chromeRunning===true?'Background':s?.chromeOpen===false?'Closed':'Unknown'],['Running shell',bu?.shellBuild||'Not reported']]);
  if(controls)actions(chrome,chosenChromeProfile()?[['Launch selected profile',()=>pcAction('chrome_open')],...(s.chromeOpen?[['Close all Chrome windows',()=>pcAction('chrome_close')]]:[])]:[[s.chromeOpen?'Close Chrome':'Launch Chrome',()=>pcAction(s.chromeOpen?'chrome_close':'chrome_open')]]);
  if(controls&&s.canLaunchChromeMinimized===true&&s.chromeOpen===false)actions(chrome,[['Launch Chrome minimized',()=>pcAction('chrome_open_minimized',chosenChromeProfile()||null)]]);
  if(!browser)note(chrome,'Browser tools appear when the Chrome helper connects. Launch Chrome on the PC or use the available Windows control.');
  const update=card('updates','Update center','Four components');
  note(update,'Check versions and review signed updates here. Nothing is installed by Check all.');
  actions(update,[['Check all',()=>{if(pcId)return;pcCheckQueue=[];if(cu?.enabled)pcCheckQueue.push('companion_check');if(u?.enabled)pcCheckQueue.push('extension_check');void checkAppUpdate(true);if(pcCheckQueue.length)pcRequest(pcCheckQueue.shift());else pcRequest();}]]);
  const compatible=card('updates','Compatibility');
  const api=bu?.mode==='basic'?null:bu?.shellApi,required=bu?.mode==='basic'?null:ota?.requiresShell;
  const check=bu?.mode==='basic'?['Not required','Basic uses locally bundled scripts.']:Number.isInteger(api)&&Number.isInteger(required)?api>=required?['Compatible','Live shell API meets payload requirement.']:['Update required','The running shell cannot install the current payload.']:['Unknown','Live shell API or relay manifest not reported. Update to shell 2.4.8+ and connect Chrome.'];
  rows(compatible,[['Shell ↔ OTA',check[0]],['Shell API',api??'Unknown'],['Required API',required??'Unknown'],['Phone ↔ relay',data.phoneBuild?data.phoneBuild===APP_BUILD?'Same build':'Phone update available':'Unknown'],['Installed vs running shell',u?.current&&bu?.shellBuild?u.current===bu.shellBuild?'Match':'Reload / different profile':'Unknown']]);note(compatible,check[1]);
  if(bu&&bu.mode!=='basic'&&bu.userScriptsReady===false)note(compatible,'Chrome userScripts access is disabled. Review the local extension settings.');
  if(bu?.reloadNeeded)note(compatible,'Some tabs need reloading to apply the cached payload.');
  const native=card('updates','Windows companion','Signed MSIX');
  tiles(native,[['Installed',cu?.current||s?.version||'Unknown'],['Latest',cu?.latest||'Not checked']],'pc-version-pair');
  if(cu?.status)note(native,cu.status);
  pcRenderReleaseNotes(native,'companion',cu?.current||s?.version,cu?.latest||cu?.current||s?.version);
  if(cu?.enabled){const buttons=[['Check update',()=>pcAction('companion_check')]];if(pcVersionCompare(cu.latest,cu.current)>0)buttons.push(['Review & install',()=>pcAction('companion_update',cu.latest)]);actions(native,buttons);}else note(native,'Connect the companion and enable owner-phone updates locally.');
  const shell=card('updates','Extension shell','Signed archive');
  tiles(shell,[['Installed',u?.current||'Unknown'],['Latest',u?.latest||'Not checked']],'pc-version-pair');
  if(u?.status)note(shell,u.status);
  pcRenderReleaseNotes(shell,'extension',u?.current,u?.review?.version||u?.latest||u?.current);
  if(u?.enabled){
    actions(shell,[['Check / review',()=>pcAction('extension_check')]]);
    if(u.review){const r=u.review;rows(shell,[['Review',r.installed+' → '+r.version]]);const details=sysEl('pre','',r.details||'No permission changes.');shell.append(details);actions(shell,[[r.rollback?'Approve rollback':'Approve update',()=>pcAction(r.rollback?'extension_rollback':'extension_update',r.hash)]]);}
  }else note(shell,'Remote extension updates must be enabled on the PC.');
  const payload=card('updates',bu?.mode==='basic'?'Local bundled code':'OTA payload',bu?.mode==='basic'?'Manual':'Automatic');
  if(bu?.mode==='basic'){note(payload,'Manual updates only.');rows(payload,[['Running music payload',data.payload||'No live music tab']]);}else{
  tiles(payload,[['Cached',bu?.otaVersion||'Not reported'],['Relay',ota?.version||'Unknown']],'pc-version-pair');
  rows(payload,[['Status',bu?.otaState||'Unknown'],['Running music payload',data.payload||'No live music tab']]);note(payload,'The shell checks and verifies OTA files automatically; a failed registration attempts to restore the previous verified cache.');
  pcRenderReleaseNotes(payload,'ota',bu?.otaVersion,ota?.version);
  }
  const phone=card('updates','Phone app','Web build');
  tiles(phone,[['Installed',APP_BUILD],['Relay',data.phoneBuild||'Unknown']],'pc-version-pair');
  pcRenderReleaseNotes(phone,'phone',APP_BUILD,data.phoneBuild);
  actions(phone,[['Check phone update',async()=>{await checkAppUpdate(true);if(pcLastData)drawPcDashboard({data:pcLastData});}],...(nextRelease?[['Install phone update',()=>applyAppUpdate()]]:[])]);
  if(u?.enabled){
    const rollback=card('updates','Rollback & recovery');note(rollback,'Failed post-install validation restores the previous extension and pauses automatic updates. Manual rollback uses an older signed release.');
    const input=sysEl('input','pc-version-input');input.placeholder='e.g. 2.4.7';input.setAttribute('aria-label','Older extension version');input.inputMode='decimal';rollback.append(input);
    actions(rollback,[['Review signed rollback',()=>{const v=input.value.trim();if(!/^\d{1,5}(\.\d{1,5}){1,3}$/.test(v)){status.textContent='Enter a valid signed version.';return;}pcAction('extension_rollback_check',v);}]]);
    rows(rollback,[['Automatic updates',u.automatic?'On':'Paused or off']]);
  }
  const services=card('health','Service health','On demand');
  rows(services,[['Render relay','Connected'],['Windows companion',ready?'Connected':online?'Connecting':'Offline'],['Chrome helper',browser?'Connected':'Offline'],['Music tab',data.payload?'Connected':'Offline']]);
  const service=pcServiceResult;
  if(service?.error)note(services,service.error);
  else if(service){const dbHealth=databaseHealthView(service);rows(services,[[dbHealth.title,dbHealth.value+(service.dbSource!=='authority'&&service.db==='connected'&&Number.isFinite(service.latency)?' · '+service.latency+' ms':'')],['GitHub releases',service.github?.status||'Unknown'],['External checks',dateTime(service.releaseCheckedAt??service.servicesCheckedAt)]]);note(services,dbHealth.detail);note(services,'GitHub checks release endpoint reachability, not package integrity. External checks are cached for one minute.');}
  else note(services,'Check database and GitHub on demand. No background external requests.');
  actions(services,[[pcServiceId?'Checking…':'Check services',pcServiceCheck]]);
  const connectivity=card('health','Connection');
  rows(connectivity,[['Windows',ready?'Online':'Offline'],['Chrome helper',browser?'Online':'Offline'],['Last snapshot',s?.at?dateTime(s.at):'None']]);
  if(controls&&u?.maintenance)actions(connectivity,[['Restart connection',()=>{if(confirm('Reconnect the companion to the relay? The PC and Chrome stay running.'))pcAction('connection_restart');}]]);
  const integrity=card('health','Extension integrity','Read only');
  note(integrity,u?.integrity||'No integrity result yet.');
  if(u?.integrityAt)rows(integrity,[['Checked',dateTime(u.integrityAt)],['Version checked',u.integrityVersion||'Unknown']]);
  if(u?.enabled&&u.maintenance)actions(integrity,[['Verify signed files',()=>pcAction('extension_integrity')]]);
  note(integrity,'The check compares every installed extension file against its signed release. It does not repair or delete modified files.');
  const backup=card('health','Recovery & backup'),d=cu?.diagnostics;
  if(d){rows(backup,[['Settings mirror',d.settingsMirror?'Present':'Missing'],['Pre-update backup',d.preUpdateBackup?'Present':'Not yet created'],['Schema',d.schema??'Unknown'],['Last cloud backup',d.cloudBackupAt?dateTime(d.cloudBackupAt):'Not checked'],['Cloud status',d.cloudStatus||'Unknown']]);if(d.restart)note(backup,d.restart);}
  else note(backup,'Connect the companion to see backup diagnostics.');
  note(backup,'Extension cleanup keeps the newest three managed copies and all backups under seven days old. Older unmarked backups and recovery settings are never removed.');
  const readiness=card('health','Unattended readiness','Preflight');
  const startState=s?.startupState;
  const startupReady=['Enabled','EnabledByPolicy'].includes(startState);
  rows(readiness,[['Windows sign-in startup',startupReady?'Enabled':startState||'Unknown'],['App Installer update channel',cu?.supported?'Associated':cu?'Not associated':'Unknown'],['Remote Windows controls',controls?'Enabled':s?'Off':'Unknown'],['Remote companion updates',cu?.enabled?'Enabled':cu?'Off':'Unknown'],['Remote extension updates',u?.enabled?'Enabled':u?'Off':'Unknown'],['Automatic crash recovery',d?.crashRecovery==='Armed'?'Armed':d?.crashRecovery||'Unknown'],['Chrome helper',browser?'Online':'Offline']]);
  if(!startupReady)note(readiness,'Enable YTM Remote Companion in Windows Settings > Apps > Startup before leaving the PC. Startup runs after Windows sign-in, not before.');
  note(readiness,'Verify a real reboot, reconnect after a network outage, remote updates and normal Windows/Chrome controls on the destination PC. This preflight does not prove those tests passed.');
  const recovery=card('health','Crash recovery');rows(recovery,[['Enabled',d?.crashRecoveryEnabled?'Yes':'No'],['Watcher',d?.crashRecovery||'Not reported'],['UI heartbeat age',d?.heartbeatAge!=null?d.heartbeatAge+'s (at snapshot)':'Unknown'],['Task repairs',d?.recoveryRepairs??'Unknown'],['Last Windows resume',d?.lastResumeAt?dateTime(d.lastResumeAt):'Not reported'],['Relay state',d?.relayStatus||'Unknown']]);if(d?.crashRecoveryLast)note(recovery,d.crashRecoveryLast);note(recovery,'Enable automatic crash recovery in the password-protected Windows companion Settings. The silent watcher respects intentional Exit and limits retries. Companion 0.1.0.18 adds a one-minute scheduled fallback if the watcher is terminated.');
  const report=card('health','Remote diagnostic report','Read only');
  note(report,'Copy a sanitized report of the latest known state. Does not include tokens, passwords, media titles, browser URLs, local paths or raw logs.');
  actions(report,[['Copy diagnostic report',async()=>{
    const summary={generatedAt:new Date().toISOString(),snapshotAt:s?.at?new Date(s.at).toISOString():null,relayConnected:ws?.readyState===1,windowsOnline:online,chromeHelperOnline:browser,companionVersion:s?.version||null,phoneBuild:data.phoneBuild||null,extensionInstalled:u?.current||null,shellVersion:bu?.shellBuild||null,otaVersion:bu?.otaVersion||null,startup:s?.startupState||null,appInstaller:cu?.supported===true,remoteCompanionUpdates:cu?.enabled===true,remoteExtensionUpdates:u?.enabled===true,integrity:u?.integrityVersion?{version:u.integrityVersion,checkedAt:u.integrityAt||null}:null,settingsMirror:d?.settingsMirror??null,preUpdateBackup:d?.preUpdateBackup??null,settingsSchema:d?.schema??null,settingsRecovered:d?.recovered??null,cloudBackupAt:d?.cloudBackupAt||null,recoveryEnabled:d?.crashRecoveryEnabled??null,watcher:d?.crashRecovery||null,heartbeatAge:d?.heartbeatAge??null,recoveryRepairs:d?.recoveryRepairs??null,lastResumeAt:d?.lastResumeAt||null,relayStatus:d?.relayStatus||null,services:pcServiceResult&&!pcServiceResult.error?{checkedAt:pcServiceResult.servicesCheckedAt,database:{provider:pcServiceResult.dbProvider??null,source:pcServiceResult.dbSource??'legacy',status:pcServiceResult.db},...(pcServiceResult.dbSource!=='authority'?{neon:pcServiceResult.db}:{}),github:pcServiceResult.github?.status}:null};
    try{await navigator.clipboard.writeText(JSON.stringify(summary,null,2));toast('Diagnostic report copied.');}catch{const area=sysEl('textarea','pc-version-input');area.readOnly=true;area.value=JSON.stringify(summary,null,2);report.append(area);area.select();toast('Select and copy the diagnostic report.');}
  }]]);
  if(d?.history?.length){const events=card('health','Recent activity');for(const e of d.history)sysEvent(events,e.eventName,dateTime(e.at));}
  selectPcSection(pcSection);
  $('pcBrowserTabs').hidden=pcSection!=='browser'||!browser;
}
function pcClear(){
  fileClear();
  clearTimeout(pcPreferenceTimer);pcPreferenceId='';$('pcPreferenceList').textContent='';$('pcPreferenceRestore').dataset.available='false';pcPreferenceBusy(false);$('pcPreferenceStatus').textContent='Refresh settings when Chrome is connected.';
  clearTimeout(pcTimer);clearTimeout(pcTabsTimer);pcId='';pcTabsId='';pcPendingAction='';pcNextPollAt=0;pcPollFailures=0;pcLastData=null;pcCheckQueue=[];clearTimeout(pcServiceTimer);pcServiceId='';pcServiceResult=null;pcConnection('pcWindowsState',false,'Windows unavailable');pcConnection('pcChromeState',false,'Chrome unavailable');$('pcBrowserTabs').hidden=true;
  $('pcRefresh').disabled=false;pcBrowserBusy(false);$('pcResults').textContent='';$('pcTabsList').textContent='';
  $('pcOnline').dataset.online='false';$('pcOnline').textContent='Not connected';$('pcStatusText').textContent='Refresh to connect.';$('pcTabsStatus').textContent='Load tabs to view ordinary web tabs.';
}
function pcRequest(action=null,value=null){
  if(view!=='pc'||pcId||!getToken()||!getCode())return;
  if(ws?.relayDegraded){pcNextPollAt=Date.now()+30000;const he=phoneLocale==='he';$('pcOnline').dataset.online='false';$('pcOnline').textContent=he?'מצב מוגן':'Protected recovery';pcConnection('pcWindowsState',false,he?'מצב Companion לא ניתן לאימות':'Companion status unverified');pcConnection('pcChromeState',false,he?'מצב Chrome לא ניתן לאימות':'Chrome status unverified');$('pcStatusText').textContent=he?'פעולות המחשב דורשות אימות הרשאות במסד. הן יחזרו אוטומטית לאחר ההתאוששות.':'PC controls require verified database permissions and will return automatically after recovery.';return;}
  if(ws?.readyState!==1||!ws.phoneAuthed){if(action)commandFailure(action,'not_sent',()=>{if(view!=='pc')return;pcAction(action,value);});return;}
  pcPendingAction=action||'';pcNextPollAt=Date.now()+5000;pcId=reqId();$('pcRefresh').disabled=true;$('pcStatusText').textContent=action?'Sending Windows action…':'Loading PC status…';
  if(!rawCmd(action?'native_action':'native_status',{request:pcId,...(action?{action,value}:{})})){pcClear();return;}
  pcTimer=setTimeout(()=>{pcId='';pcPendingAction='';pcCheckQueue=[];pcNextPollAt=Date.now()+pcPollDelay(false,false);$('pcRefresh').disabled=false;$('pcStatusText').textContent='No response. Checking connection again…';},/^(extension|companion)_/.test(action||'')?340000:15000);
}
function pcAction(action,value=null){if(action==='extension_rollback'&&!confirm('Restore this older signed extension? Automatic extension updates will be paused. Chrome will close and reopen if possible.'))return;if(action==='companion_update'&&!confirm('Update the Windows companion? It will temporarily disconnect. Chrome will stay open.'))return;if(action==='chrome_close'&&!confirm('Close all visible Chrome windows?'))return;if(action==='extension_update'&&!confirm('Install this exact signed update? Chrome will close gracefully and reopen if it was open. Review the permissions above first.'))return;pcRequest(action,value);}
function pcBrowserBusy(busy){for(const id of ['pcTabRefresh','pcRecent','pcExtensions','pcNavigate'])$(id).disabled=busy;}
function pcPreferenceBusy(busy){
  for(const id of ['pcPreferenceRefresh','pcPreferenceCheck','pcPreferenceReload'])$(id).disabled=busy;
  $('pcPreferenceRestore').disabled=busy||$('pcPreferenceRestore').dataset.available!=='true';
  for(const button of $('pcPreferenceList').querySelectorAll('button'))button.disabled=busy||button.dataset.available!=='true';
}
function pcPreferenceRequest(action='get',key=null,value=null){
  if(view!=='pc'||pcPreferenceId||!getToken()||!getCode()||ws?.readyState!==1)return;
  if(action==='reload'&&!confirm('Reload Chrome extension? It may disconnect briefly.'))return;
  if(action==='restore'&&!confirm('Restore previous extension preferences?'))return;
  pcPreferenceId=reqId();pcPreferenceBusy(true);$('pcPreferenceStatus').textContent='Waiting for Chrome confirmation…';
  if(!rawCmd('extension_settings',{request:pcPreferenceId,action,key,value})){pcPreferenceId='';pcPreferenceBusy(false);return;}
  pcPreferenceTimer=setTimeout(()=>{pcPreferenceId='';pcPreferenceBusy(false);$('pcPreferenceStatus').textContent='No confirmation. Refresh before retrying.';},action==='check'?37000:12000);
}
function pcPreferenceReceive(m){
  if(!pcPreferenceId||m.request!==pcPreferenceId||view!=='pc'||!getToken()||!getCode())return;
  clearTimeout(pcPreferenceTimer);pcPreferenceId='';
  if(m.error){$('pcPreferenceStatus').textContent=m.error;pcPreferenceBusy(false);return;}
  const data=m.settings;if(!data){pcPreferenceBusy(false);return;}
  const root=$('pcPreferenceList');root.textContent='';
  for(const [key,label] of [['reloadShellAtStartup','Reload stale shell at startup'],['calendar','Google Calendar'],['youtube','Regular YouTube'],['sound','Automatic sound activation']]){
    const row=sysEl('div','pc-detail-row'),on=data.values[key]===true,granted=data.permissions[key]===true;
    row.append(sysEl('span','',label+(granted?'':' (local approval required)')));
    const b=sysEl('button','secondary',on?'On':'Off');b.type='button';b.dataset.available=String(on||granted);b.onclick=()=>pcPreferenceRequest('set',key,!on);row.append(b);root.append(row);
  }
  for(const [key,label] of [['agent','Background agent'],['remoteTabs','Remote Chrome tabs'],['remoteBrowserTools','Advanced browser tools']]){
    const row=sysEl('div','pc-detail-row');row.append(sysEl('span','',label),sysEl('strong','',(data[key]?'On':'Off')+' · local only'));root.append(row);
  }
  $('pcPreferenceRestore').dataset.available=String(data.backup===true);
  $('pcPreferenceStatus').textContent='Chrome confirmed saved preferences. New permissions and credentials remain local.';
  pcPreferenceBusy(false);
}
$('pcPreferenceRefresh').onclick=()=>pcPreferenceRequest();
$('pcPreferenceCheck').onclick=()=>pcPreferenceRequest('check');
$('pcPreferenceReload').onclick=()=>pcPreferenceRequest('reload');
$('pcPreferenceRestore').onclick=()=>pcPreferenceRequest('restore');
function pcTabsRequest(action='list',value=null){
  if(view!=='pc'||pcTabsId||!getToken()||!getCode())return;
  if(ws?.readyState!==1||!ws.phoneAuthed){if(!['list','extensions','recent'].includes(action))commandFailure(action,'not_sent',()=>pcTabsRequest(action,value));return;}
  if(action==='close'&&!confirm('Close this Chrome tab? Unsaved work may be lost.'))return;
  if(action==='navigate'){
    if(chosenChromeProfile()){ $('pcTabsStatus').textContent='Custom URLs use the connected browser helper; reset the Chrome profile to automatic to use this command.';return; }
    try{const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.href.length>512)throw Error('invalid');value=u.href;}
    catch{$('pcTabsStatus').textContent='Enter a normal HTTP or HTTPS web address.';return;}
  }
  pcTabsId=reqId();pcBrowserBusy(true);$('pcTabsStatus').textContent='Requesting Chrome…';
  const payload=action==='navigate'?{url:value}:action==='restore'?{sessionId:value}:['activate','close','mute','unmute'].includes(action)?{tabId:value}:{};
  if(!rawCmd('chrome_tabs',{request:pcTabsId,action,...payload})){pcClear();return;}
  pcTabsTimer=setTimeout(()=>{pcTabsId='';pcBrowserBusy(false);$('pcTabsStatus').textContent='Chrome did not respond. Check extension settings.';},12000);
}
function pcTabsReceive(m){
  if(!pcTabsId||m.request!==pcTabsId||view!=='pc'||!getToken()||!getCode())return;
  clearTimeout(pcTabsTimer);pcTabsId='';pcBrowserBusy(false);
  if(m.error){$('pcTabsStatus').textContent=m.error;return;}
  const list=$('pcTabsList');list.textContent='';
  if(Array.isArray(m.extensions)){
    $('pcTabsStatus').textContent=m.extensions.length+' of '+(m.total??m.extensions.length)+' installed extensions · read only';
    for(const e of m.extensions){const row=sysEl('div','system-metric');row.append(sysEl('strong','',e.name||'Extension'),sysEl('small','','v'+(e.version||'?')+' · '+(e.enabled?'Enabled':'Disabled')));list.append(row);}
    return;
  }
  if(Array.isArray(m.recent)){
    $('pcTabsStatus').textContent=m.recent.length+' recently closed ordinary tabs';
    for(const t of m.recent){const row=sysEl('div','system-metric');row.append(sysEl('strong','',t.title||'Web tab'));const actions=sysEl('div','ops-actions');opsButton(actions,'Reopen',()=>pcTabsRequest('restore',t.sessionId));row.append(actions);list.append(row);}
    return;
  }
  const tabs=Array.isArray(m.tabs)?m.tabs:[];$('pcTabsStatus').textContent=tabs.length+' of '+(m.total??tabs.length)+' web tabs · private tabs excluded'+(m.advanced?'':' · Advanced tools not enabled');
  for(const t of tabs){const row=sysEl('div','system-metric');row.append(sysEl('strong','',t.title||'Web tab'),sysEl('small','',(t.active?'Active · ':'')+(t.muted?'Muted':t.audible?'Playing audio':'Window '+t.windowId)));const actions=sysEl('div','ops-actions');opsButton(actions,'Switch to',()=>pcTabsRequest('activate',t.id));if(m.advanced)opsButton(actions,t.muted?'Unmute':'Mute',()=>pcTabsRequest(t.muted?'unmute':'mute',t.id));opsButton(actions,'Close',()=>pcTabsRequest('close',t.id));row.append(actions);list.append(row);}
}
$('pcRefresh').onclick=()=>pcRequest();$('pcTabRefresh').onclick=()=>pcTabsRequest();$('pcRecent').onclick=()=>pcTabsRequest('recent');$('pcExtensions').onclick=()=>pcTabsRequest('extensions');$('pcNavigate').onclick=()=>pcTabsRequest('navigate',$('pcNavigateUrl').value.trim());
setInterval(()=>{if(view==='pc'&&!document.hidden&&!phonePaused&&!pcId&&Date.now()>=pcNextPollAt&&getToken()&&getCode()&&!$('pcResults').querySelector('[data-slider-active]')&&!document.activeElement?.matches('#pcResults input,#pcResults select,#pcBrowserTabs input'))pcRequest();},5000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&view==='pc'&&!phonePaused&&!pcId&&Date.now()>=pcNextPollAt)pcRequest();});
function systemReceive(m){
  if(m.request!==systemId||m.type!=='system_'+systemTab||!getToken())return;
  clearTimeout(systemTimer);systemId='';$('systemRefresh').disabled=false;
  if(m.error){$('systemStatus').textContent=m.error;return;}
  const d=m.data||{},root=$('systemResults');root.textContent='';
  if(systemTab==='history'){
    $('systemStatus').textContent='Last 30 days · '+(d.mode==='neon'?'Saved in Neon':d.mode==='partial'?'Database unavailable · recent memory only':'Session only')+'. Relay gaps are not external uptime measurements.';
    sysTitle(root,'Relay sessions');
    const sessions=d.sessions||[];
    sessions.slice(0,15).forEach((s,i)=>{
      const end=s.ended||s.observed;
      sysEvent(root,s.current?'Current session':s.ended?'Stopped normally':'Last observed running',dateTime(s.started)+' · '+sysDuration(end-s.started),s.current?'good':s.ended?'':'warn');
      const older=sessions[i+1];if(older){
        const gap=s.started-(older.ended||older.observed);
        if(gap>0)sysEvent(root,older.ended?'Between relay sessions':'Unobserved interval',sysDuration(gap)+(older.ended?'':' · not confirmed downtime'),'warn');
      }
    });
    sysTitle(root,'Connection events');
    const names={relay_started:'Relay started',relay_stopped:'Relay stopped',pc_connected:'PC playback connected',pc_disconnected:'PC playback disconnected',helper_connected:'PC helper connected',helper_disconnected:'PC helper disconnected',database_error:'Database request failed',database_recovered:'Database responding again'};
    (d.entries||[]).forEach(e=>sysEvent(root,names[e.kind]||'Connection event',dateTime(e.at),/connected$|started|recovered/.test(e.kind)&&!e.kind.endsWith('disconnected')?'good':/error|disconnected/.test(e.kind)?'warn':''));
    if(!d.entries?.length)root.append(sysEl('p','relay-health-caption','No recorded events yet.'));
  }else{
    if(!d.configured){$('systemStatus').textContent='Neon is not configured.';return;}
    $('systemStatus').textContent='Relay-wide application data · UTC days. Excludes telemetry SQL, Neon compute and billing. Counts are best-effort across restarts.';
    const today=(d.week||[]).find(v=>v.day===d.day)||{calls:0,errors:0,ms:0};
    const tables=d.storage?.tables||[],total=tables.reduce((n,r)=>n+(Number(r.bytes)||0),0),grid=sysEl('div','system-metrics');
    for(const [label,val] of [['App table storage',sysBytes(total)],['Requests today',String(today.calls)],['Avg response',today.calls?Math.round(today.ms/today.calls)+' ms':'—'],['Failed requests',String(today.errors)]]){const card=sysEl('div','system-metric');card.append(sysEl('small','',label),sysEl('strong','',val));grid.append(card);}root.append(grid);
    sysTitle(root,'Requests over 7 days');
    const chart=sysEl('div','system-chart'),max=Math.max(1,...(d.week||[]).map(v=>v.calls));
    for(const v of d.week||[]){const col=sysEl('div','system-chart-col'),bar=sysEl('div','system-chart-bar');bar.style.height=Math.max(2,Math.round(75*v.calls/max))+'px';col.append(sysEl('span','',String(v.calls)),bar,sysEl('span','',v.day.slice(5)));chart.append(col);}root.append(chart);
    sysTitle(root,'Storage breakdown');
    for(const t of tables){const item=sysEl('div','system-storage'),track=sysEl('div','system-storage-track'),fill=sysEl('i');fill.style.width=(total?100*t.bytes/total:0)+'%';track.append(fill);item.append(sysEl('div','',t.name+' · '+sysBytes(t.bytes)),track);root.append(item);}
    root.append(sysEl('p','relay-health-caption','Storage includes tables, indexes and allocated database pages. Last measured '+dateTime(d.storage?.at)+'.'));
  }
}
/* System Center 2.0 owner-only views */
function opsMetric(root,pairs){const g=sysEl('div','system-metrics');for(const [label,value] of pairs){const c=sysEl('div','system-metric');c.append(sysEl('small','',phoneT(label)),sysEl('strong','',phoneT(String(value))));g.append(c);}root.append(g);}
function opsButton(root,label,fn){const b=sysEl('button','secondary',phoneT(label));b.type='button';b.onclick=fn;root.append(b);return b;}
// Native-only durable mark-read receipt. Persist one exact operation UUID
// before dispatch, retain it through unknown results, and never issue a
// legacy command after an unresolved receipt attempt. No independent ACK.
let nativeAlertContext=null;
function nativeAlertKeys(scope){return {pending:'ytmr:native-alert-op-v1:'+scope,marker:'ytmr:native-alert-ever-v1:'+scope};}
function nativeAlertRecord(value){
  const validHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||
     typeof value.operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.operationId)||
     !Number.isSafeInteger(value.readAt)||value.readAt<=0||value.readAt>253402300739999||!['pending','confirmed','not_admitted_capacity'].includes(value.phase))throw Error();
  const record={version:1,operationId:value.operationId,readAt:value.readAt,phase:value.phase};
  if(value.phase==='confirmed'){if(!validHash(value.receiptDigest))throw Error();record.receiptDigest=value.receiptDigest;}
  if(Object.keys(value).length!==Object.keys(record).length||Object.keys(record).some(k=>!Object.hasOwn(value,k)))throw Error();
  return record;
}
// localStorage read/compare/write alone is not atomic across tabs. The
// scoped Web Lock covers both allocation+dispatch and receipt confirmation.
function nativeAlertLock(scope,action){
  const locks=typeof navigator!=='undefined'?navigator.locks:null;
  if(!locks||typeof locks.request!=='function')return Promise.resolve().then(()=>action(false));
  return locks.request('ytmr-native-alert-v1:'+scope,{mode:'exclusive',ifAvailable:true},lock=>{
    if(!lock)throw Error();return action(true);
  });
}
function nativeAlertStored(keys){
  const marker=localStorage.getItem(keys.marker),stored=localStorage.getItem(keys.pending);
  if(marker!==null&&marker!=='1'||marker!==null&&stored===null)throw Error();
  const previous=stored===null?null:nativeAlertRecord(JSON.parse(stored));
  if(previous&&JSON.stringify(previous)!==stored)throw Error();
  return {marker,stored,previous};
}
async function requestNativeAlertMarkRead(admission){
  const token=getToken();
  try{
    if(!token||!getCode()||systemTab!=='overview'||systemId)throw Error();
    const scope=await cloudWarningScope(token),keys=nativeAlertKeys(scope);
    await nativeAlertLock(scope,locked=>{
      if(getToken()!==token||!getCode()||systemTab!=='overview'||systemId)throw Error();
      const {stored,previous}=nativeAlertStored(keys);
      if(admission===null&&(!previous||previous.phase==='confirmed')){
        nativeAlertContext=null;opsAction('mark_read');return;
      }
      // A native request cannot be allocated/dispatched without cross-tab
      // serialization; unsupported browsers may use normal legacy only
      // when no unresolved native record and no native grant exist.
      if(!locked)throw Error();
      if(admission!==null&&(!admission||typeof admission!=='object'||Array.isArray(admission)||Object.keys(admission).length!==3||
         admission.version!==1||admission.mode!=='native_only'||admission.scope!==scope))throw Error();
      const offset=typeof ws!=='undefined'&&Number.isFinite(ws?.serverOffset)?Math.round(ws.serverOffset):0;
      const intent=previous&&previous.phase!=='confirmed'?nativeAlertRecord({...previous,phase:'pending'}):
        nativeAlertRecord({version:1,operationId:crypto.randomUUID(),readAt:Date.now()+offset,phase:'pending'});
      const raw=JSON.stringify(intent);
      localStorage.setItem(keys.marker,'1');
      if(localStorage.getItem(keys.marker)!=='1'||localStorage.getItem(keys.pending)!==stored)throw Error();
      localStorage.setItem(keys.pending,raw);
      if(localStorage.getItem(keys.pending)!==raw||getToken()!==token||!getCode()||systemTab!=='overview'||systemId)throw Error();
      nativeAlertContext={token,scope,keys,raw,intent};
      // Same distinct native command even if capability disappeared. Older
      // relays reject it rather than silently performing a legacy write.
      opsAction('mark_read_native',{nativeReceiptIntent:{version:1,operationId:intent.operationId,readAt:intent.readAt}});
    });
  }catch{opsMarkUnconfirmed();}
}
async function confirmNativeAlertReply(m){
  const ctx=nativeAlertContext;nativeAlertContext=null;
  try{
    if(!ctx)return false;
    return await nativeAlertLock(ctx.scope,locked=>{
      if(!locked||getToken()!==ctx.token||!getCode()||systemTab!=='overview'||
         localStorage.getItem(ctx.keys.marker)!=='1'||localStorage.getItem(ctx.keys.pending)!==ctx.raw)throw Error();
      if(m.outcome==='not_admitted_capacity'){
        const r=m.data?.nativeReceiptFull;
        if(!r||Object.keys(r).length!==8||r.version!==1||r.scope!==ctx.scope||
           r.operationId!==ctx.intent.operationId||r.readAt!==ctx.intent.readAt||r.limit!==512||
           r.mutationDispatched!==false||r.independentAcceptance!==false||r.durableJournalAck!==false)throw Error();
        const full=JSON.stringify(nativeAlertRecord({...ctx.intent,phase:'not_admitted_capacity'}));
        localStorage.setItem(ctx.keys.pending,full);
        if(localStorage.getItem(ctx.keys.pending)!==full)throw Error();
        return 'full';
      }
      const r=m.data?.nativeReceipt,p=m.data?.prefs;
      if(m.error||m.outcome!==undefined||!r||r.version!==1||r.kind!=='legacy-native-only'||r.verified!==true||
         r.independentAcceptance!==false||r.durableJournalAck!==false||r.operationId!==ctx.intent.operationId||
         r.readAt!==ctx.intent.readAt||!Number.isSafeInteger(r.appliedReadAt)||r.appliedReadAt<0||
         typeof r.receiptDigest!=='string'||!/^[a-f0-9]{64}$/.test(r.receiptDigest)||!validOpsPrefs(p)||p.readAt<r.appliedReadAt)throw Error();
      const confirmed=JSON.stringify(nativeAlertRecord({...ctx.intent,phase:'confirmed',receiptDigest:r.receiptDigest}));
      localStorage.setItem(ctx.keys.pending,confirmed);
      if(localStorage.getItem(ctx.keys.pending)!==confirmed)throw Error();
      return true;
    });
  }catch{return false;}
}
// The separate button is available only after an exact, guarded definite
// non-admission capacity reply. No fallback on timeout, unavailable key,
// unknown commit, collision or malformed result.
async function requestNativeAlertLegacyAfterFull(){
  const token=getToken();
  try{
    if(!token||!getCode()||systemTab!=='overview'||systemId)throw Error();
    const scope=await cloudWarningScope(token),keys=nativeAlertKeys(scope);
    await nativeAlertLock(scope,locked=>{
      if(!locked||getToken()!==token||!getCode()||systemTab!=='overview'||systemId)throw Error();
      const {marker,previous}=nativeAlertStored(keys);
      if(marker!=='1'||previous?.phase!=='not_admitted_capacity')throw Error();
      nativeAlertContext=null;opsAction('mark_read');
    });
  }catch{opsMarkUnconfirmed();}
}
function nativeAlertCapacityMessage(){
  opsMarkUnconfirmed();
  $('systemStatus').textContent=phoneLocale==='he'?'יומן הקבלות המקומי מלא (512). לא בוצע שינוי. אפשר לבחור סימון ללא קבלה.':'Native receipt journal is full (512). No change was made. You can explicitly mark read without a receipt.';
  const root=$('systemResults');
  if(!root.querySelector('[data-native-alert-fallback]')){
    const b=opsButton(root,phoneLocale==='he'?'סמן כנקרא ללא קבלה':'Mark read without a receipt',requestNativeAlertLegacyAfterFull);
    b.dataset.nativeAlertFallback='1';
  }
}
// A separate scoped durable pending identity for cloud-category mutations.
// Existing independent-journal pending requests keep priority; this path
// never substitutes a native receipt for an independently accepted intent.
let nativeWarningContext=null;
function nativeWarningKeys(scope){return {pending:'ytmr:native-warning-op-v1:'+scope,marker:'ytmr:native-warning-ever-v1:'+scope};}
function nativeWarningRecord(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||
     typeof value.operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.operationId)||
     !Number.isSafeInteger(value.at)||value.at<=0||value.at>253402300739999||
     !['quota','provider','sync','routing','backup'].includes(value.category)||typeof value.enabled!=='boolean'||
     typeof value.expectedDigest!=='string'||!/^[a-f0-9]{64}$/.test(value.expectedDigest)||typeof value.expectedRevision!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(value.expectedRevision)||BigInt(value.expectedRevision)>9223372036854775807n||typeof value.expectedEnabled!=='boolean'||value.expectedEnabled===value.enabled||
     !['pending','confirmed','not_admitted_capacity','not_admitted_stale'].includes(value.phase))throw Error();
  const record={version:1,operationId:value.operationId,at:value.at,category:value.category,enabled:value.enabled,expectedDigest:value.expectedDigest,expectedRevision:value.expectedRevision,expectedEnabled:value.expectedEnabled,phase:value.phase};
  if(value.phase==='confirmed'){if(typeof value.receiptDigest!=='string'||!/^[0-9a-f]{64}$/.test(value.receiptDigest))throw Error();record.receiptDigest=value.receiptDigest;}
  if(Object.keys(value).length!==Object.keys(record).length||Object.keys(record).some(k=>!Object.hasOwn(value,k)))throw Error();
  return record;
}
function nativeWarningStored(scope){
  const keys=nativeWarningKeys(scope),marker=localStorage.getItem(keys.marker),stored=localStorage.getItem(keys.pending);
  if(marker!==null&&marker!=='1'||marker!==null&&stored===null||stored!==null&&marker!=='1')throw Error();
  const previous=stored===null?null:nativeWarningRecord(JSON.parse(stored));
  if(previous&&JSON.stringify(previous)!==stored)throw Error();
  return {keys,marker,stored,previous};
}
async function requestNativeWarning(preferences,admission,independent,options={}){
  const token=getToken(),retry=options?.retry===true,ordinaryExplicit=options?.ordinaryExplicit===true;
  try{
    if(!token||!getCode()||systemTab!=='cloud'||systemId||!options||Object.keys(options).some(k=>!['retry','ordinaryExplicit'].includes(k))||retry&&ordinaryExplicit)throw Error();
    const scope=await cloudWarningScope(token);
    await nativeAlertLock(scope,locked=>{
      if(getToken()!==token||!getCode()||systemTab!=='cloud'||systemId)throw Error();
      const {keys,stored,previous}=nativeWarningStored(scope);
      if(independent?.mode==='required'){
        if(retry||ordinaryExplicit||previous&&previous.phase!=='confirmed')throw Error();
        return requestCloudWarningPreference(preferences,independent);
      }
      const marker=localStorage.getItem('ytmr:warning-journal-ever-pending-v1');
      if(marker!==null&&marker!=='1'||localStorage.getItem('ytmr:warning-journal-pending-v1:'+scope)!==null)throw Error();
      // A fresh, explicit ordinary user choice is allowed only when the
      // current owner report says the optional strict witness read lacked
      // metadata, and there is no unresolved native intent. The old
      // preference command retains its ordinary exact native CAS rules.
      if(ordinaryExplicit){
        if(!locked||!admission||Object.keys(admission).length!==3||admission.version!==1||admission.mode!=='ordinary_explicit'||admission.scope!==scope||
           previous&&previous.phase!=='confirmed'||!preferences||Object.keys(preferences).length!==1||
           !Object.entries(preferences).every(([k,v])=>['quota','provider','sync','routing','backup'].includes(k)&&typeof v==='boolean'))throw Error();
        return requestCloudWarningPreference(preferences,independent);
      }
      if(!retry&&admission===null&&(!previous||previous.phase==='confirmed'))
        return requestCloudWarningPreference(preferences,independent);
      if(!locked)throw Error();
      if(!retry&&admission!==null&&(!admission||Object.keys(admission).length!==5||admission.version!==1||admission.mode!=='native_only'||admission.scope!==scope))throw Error();
      let intent;
      if(previous?.phase==='pending'){
        if(!retry){nativeWarningPendingMessage(previous);return;}
        intent=nativeWarningRecord({...previous,phase:'pending'});
      }else{
        if(retry||!admission||!preferences||Object.keys(preferences).length!==1)throw Error();
        const [category,enabled]=Object.entries(preferences)[0];
        const offset=typeof ws!=='undefined'&&Number.isFinite(ws?.serverOffset)?Math.round(ws.serverOffset):0;
        intent=nativeWarningRecord({version:1,operationId:crypto.randomUUID(),at:Date.now()+offset,category,enabled,expectedDigest:admission.expectedDigest,expectedRevision:admission.expectedRevision,expectedEnabled:!enabled,phase:'pending'});
      }
      const raw=JSON.stringify(intent);
      localStorage.setItem(keys.marker,'1');
      if(localStorage.getItem(keys.marker)!=='1'||localStorage.getItem(keys.pending)!==stored)throw Error();
      localStorage.setItem(keys.pending,raw);
      if(localStorage.getItem(keys.pending)!==raw||getToken()!==token||!getCode()||systemTab!=='cloud'||systemId)throw Error();
      nativeWarningContext={token,scope,keys,raw,intent};
      const {phase,...nativeReceiptIntent}=intent;
      invalidateCloudPromotion();opsAction('cloud_warning_native',{nativeReceiptIntent});
    });
  }catch{opsMarkUnconfirmed();}
}
async function confirmNativeWarningReply(m){
  const ctx=nativeWarningContext;nativeWarningContext=null;
  try{
    if(!ctx)return false;
    return await nativeAlertLock(ctx.scope,locked=>{
      if(!locked||getToken()!==ctx.token||!getCode()||systemTab!=='cloud'||
         localStorage.getItem(ctx.keys.marker)!=='1'||localStorage.getItem(ctx.keys.pending)!==ctx.raw)throw Error();
      const matches=r=>r&&r.version===1&&r.operationId===ctx.intent.operationId&&r.at===ctx.intent.at&&r.category===ctx.intent.category&&r.enabled===ctx.intent.enabled&&r.expectedDigest===ctx.intent.expectedDigest&&r.expectedRevision===ctx.intent.expectedRevision&&r.expectedEnabled===ctx.intent.expectedEnabled&&r.independentAcceptance===false&&r.durableJournalAck===false;
      let result;
      if(m.outcome==='not_admitted_stale_predecessor'){
        const r=m.data?.nativeReceiptStale;
        if(!matches(r)||Object.keys(r).length!==12||r.scope!==ctx.scope||r.mutationDispatched!==false)throw Error();
        result=nativeWarningRecord({...ctx.intent,phase:'not_admitted_stale'});
      }else if(m.outcome==='not_admitted_capacity'){
        const r=m.data?.nativeReceiptFull;
        if(!matches(r)||Object.keys(r).length!==13||r.scope!==ctx.scope||r.limit!==512||r.mutationDispatched!==false)throw Error();
        result=nativeWarningRecord({...ctx.intent,phase:'not_admitted_capacity'});
      }else{
        const r=m.data?.nativeReceipt,p=m.data?.prefs;
        if(m.error||m.outcome!==undefined||!matches(r)||r.scope!==ctx.scope||r.kind!=='legacy-native-only'||r.operation!=='cloud-warning'||r.verified!==true||
           typeof r.receiptDigest!=='string'||!/^[a-f0-9]{64}$/.test(r.receiptDigest)||!validOpsPrefs(p)||
           !p.cloud||!['quota','provider','sync','routing','backup'].every(k=>typeof p.cloud[k]==='boolean')||!m.data.nativeWarningBase||typeof m.data.nativeWarningBase.expectedDigest!=='string'||!/^[a-f0-9]{64}$/.test(m.data.nativeWarningBase.expectedDigest)||typeof m.data.nativeWarningBase.expectedRevision!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(m.data.nativeWarningBase.expectedRevision))throw Error();
        result=nativeWarningRecord({...ctx.intent,phase:'confirmed',receiptDigest:r.receiptDigest});
      }
      const raw=JSON.stringify(result);localStorage.setItem(ctx.keys.pending,raw);
      if(localStorage.getItem(ctx.keys.pending)!==raw)throw Error();
      return result;
    });
  }catch{return false;}
}
function nativeWarningPendingMessage(record){
  if(!record||record.phase==='confirmed')return;
  const root=$('systemResults'),full=record.phase==='not_admitted_capacity',stale=record.phase==='not_admitted_stale';
  opsMarkUnconfirmed();
  if(opsUnconfirmedView)opsUnconfirmedView.warningOperationId=record.operationId;
  $('systemStatus').textContent=full?(phoneLocale==='he'?'יומן הקבלות המקומי מלא (512). הבקשה לא בוצעה. אין כאן שינוי ללא קבלה.':'Native receipt journal full (512). The request was not applied. No change without a receipt is available here.'):(phoneLocale==='he'?'שינוי ההתראה טרם אומת. אפשר לבדוק את אותה בקשה.':'Cloud warning change unconfirmed. You can verify the same request.');
  root.querySelector('[data-native-warning-retry]')?.remove();
  if(stale){$('systemStatus').textContent=phoneLocale==='he'?'ההגדרה השתנתה. הבקשה לא בוצעה; רענן ובחר מחדש.':'Preference changed. The request was not applied; refresh and choose again.';return;}
  if(full)return;
  if(!root.querySelector('[data-native-warning-retry]')){
    const retry=opsButton(root,phoneLocale==='he'?'בדוק את אותה בקשה':'Verify same request',()=>requestNativeWarning(null,opsData?.nativeWarningReceipt??null,opsData?.journalWarningAdmission,{retry:true}));retry.dataset.nativeWarningRetry='1';

  }
}
async function restoreNativeWarningPending(){
  const token=getToken(),code=getCode();
  // A static/localized draw is not an owner session. Never derive a scope
  // or inspect pending storage without the current authenticated context.
  if(!token||!code||systemTab!=='cloud'||systemId)return;
  const current=()=>getToken()===token&&getCode()===code&&systemTab==='cloud'&&!systemId;
  try{
    const scope=await cloudWarningScope(token);
    if(!current())return;
    const {previous}=nativeWarningStored(scope);
    if(previous&&previous.phase!=='confirmed'){
      $('systemResults').querySelectorAll('[data-native-warning-ordinary]').forEach(b=>b.disabled=true);
      nativeWarningPendingMessage(previous);
    }
  }catch{if(current())opsMarkUnconfirmed();}
}
let nativeNotificationContext=null,nativeNotificationRequestContext=null;
const notificationCommands=['notification_pref','notification_pref_native','notification_pref_ordinary','notification_pref_verify','notification_pref_base'];
function nativeNotificationOwner(){
  return {token:getToken(),code:getCode(),socket:typeof ws==='undefined'?null:ws,data:opsData};
}
function nativeNotificationOwnerCurrent(ctx){
  return !!ctx?.token&&!!ctx?.code&&getToken()===ctx.token&&getCode()===ctx.code&&systemTab==='overview'&&opsData===ctx.data&&
    !!ctx.socket&&typeof ws!=='undefined'&&ws===ctx.socket&&ws.readyState===1&&ws.phoneAuthed===true&&phoneContextMatches(ws);
}
function nativeNotificationRequestCurrent(ctx){
  return !!ctx&&nativeNotificationRequestContext===ctx&&nativeNotificationOwnerCurrent(ctx.owner)&&systemId===ctx.request&&opsPendingAction===ctx.action;
}

function nativeNotificationKeys(scope,push=false){const lane=push?'push-master':'notification';return {pending:'ytmr:native-'+lane+'-op-v1:'+scope,marker:'ytmr:native-'+lane+'-ever-v1:'+scope};}
function nativeNotificationRecord(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||
     typeof value.operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.operationId)||
     !Number.isSafeInteger(value.at)||value.at<=0||value.at>253402300739999||
     !['documents','calendar','push'].includes(value.category)||typeof value.enabled!=='boolean'||
     typeof value.expectedDigest!=='string'||!/^[a-f0-9]{64}$/.test(value.expectedDigest)||typeof value.expectedRevision!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(value.expectedRevision)||BigInt(value.expectedRevision)>9223372036854775807n||typeof value.expectedEnabled!=='boolean'||value.expectedEnabled===value.enabled||
     !['pending','confirmed','not_admitted_capacity','not_admitted_stale','not_admitted_subscription','ordinary_pending','ordinary_confirmed'].includes(value.phase)||value.phase==='not_admitted_subscription'&&!(value.category==='push'&&value.enabled===true))throw Error();
  const record={version:1,operationId:value.operationId,at:value.at,category:value.category,enabled:value.enabled,expectedDigest:value.expectedDigest,expectedRevision:value.expectedRevision,expectedEnabled:value.expectedEnabled,phase:value.phase};
  if(value.phase==='confirmed'){if(typeof value.receiptDigest!=='string'||!/^[0-9a-f]{64}$/.test(value.receiptDigest))throw Error();record.receiptDigest=value.receiptDigest;}
  if(Object.keys(value).length!==Object.keys(record).length||Object.keys(record).some(k=>!Object.hasOwn(value,k)))throw Error();
  return record;
}
function nativeNotificationStored(scope,push=false){
  const keys=nativeNotificationKeys(scope,push),marker=localStorage.getItem(keys.marker),stored=localStorage.getItem(keys.pending);
  if(marker!==null&&marker!=='1'||marker!==null&&stored===null||stored!==null&&marker!=='1')throw Error();
  const previous=stored===null?null:nativeNotificationRecord(JSON.parse(stored));
  if(previous&&(JSON.stringify(previous)!==stored||(previous.category==='push')!==push))throw Error();
  return {keys,marker,stored,previous};
}
async function requestNativeNotification(preferences,admission,options={}){
  const owner=nativeNotificationOwner(),token=owner.token,initialRequest=systemId,initialAction=opsPendingAction,
    current=()=>nativeNotificationOwnerCurrent(owner)&&systemId===initialRequest&&opsPendingAction===initialAction,
    retry=options?.retry===true,ordinaryCapacity=options?.ordinaryCapacity===true,push=options?.push===true;
  try{
    if(!current()||systemId||!options||Object.keys(options).some(k=>!['retry','ordinaryCapacity','push'].includes(k))||retry&&ordinaryCapacity)throw Error();
    const scope=await cloudWarningScope(token);
    if(!current())return;
    await nativeAlertLock(scope,locked=>{
      if(!current()||systemId)throw Error();
      const {keys,stored,previous}=nativeNotificationStored(scope,push);
      if(ordinaryCapacity&&(previous?.phase!=='not_admitted_capacity'||!locked||admission?.mode!=='native_only'||!preferences||Object.keys(preferences).length!==1||!Object.hasOwn(preferences,previous.category)))throw Error();
      if(!retry&&admission===null&&(!previous||['confirmed','ordinary_confirmed'].includes(previous.phase))){
        if(!preferences||Object.keys(preferences).length!==1||!Object.entries(preferences).every(([k,v])=>(push?k==='push':['documents','calendar'].includes(k))&&typeof v==='boolean'))throw Error();
        // A previously persisted master intent never silently downgrades.
        if(push){if(previous||opsData?.nativePushReceiptSupported===true)throw Error();return opsAction('push',{enabled:preferences.push});}
        return opsAction('notification_pref',{category:Object.keys(preferences)[0],enabled:Object.values(preferences)[0]});
      }
      if(!locked)throw Error();
      if(!retry&&admission!==null&&(!admission||Object.keys(admission).length!==5||admission.version!==1||admission.mode!=='native_only'||admission.scope!==scope))throw Error();
      let intent;
      if(['pending','ordinary_pending'].includes(previous?.phase)){
        if(!retry){nativeNotificationPendingMessage(previous);return;}
        intent=nativeNotificationRecord({...previous});
      }else{
        if(retry||!admission||!preferences||Object.keys(preferences).length!==1)throw Error();
        const [category,enabled]=Object.entries(preferences)[0];
        if((category==='push')!==push)throw Error();
        const offset=typeof ws!=='undefined'&&Number.isFinite(ws?.serverOffset)?Math.round(ws.serverOffset):0;
        intent=nativeNotificationRecord({version:1,operationId:crypto.randomUUID(),at:Date.now()+offset,category,enabled,expectedDigest:admission.expectedDigest,expectedRevision:admission.expectedRevision,expectedEnabled:!enabled,phase:ordinaryCapacity?'ordinary_pending':'pending'});
      }
      const raw=JSON.stringify(intent);
      localStorage.setItem(keys.marker,'1');
      if(localStorage.getItem(keys.marker)!=='1'||localStorage.getItem(keys.pending)!==stored)throw Error();
      localStorage.setItem(keys.pending,raw);
      if(localStorage.getItem(keys.pending)!==raw||!current()||systemId)throw Error();
      nativeNotificationContext={owner,scope,keys,raw,intent};
      const {phase,...nativeReceiptIntent}=intent;
      opsAction(intent.phase==='ordinary_pending'?(retry?'notification_pref_verify':'notification_pref_ordinary'):'notification_pref_native',{nativeReceiptIntent});
    });
  }catch{if(current())opsMarkUnconfirmed();}
}
async function confirmNativeNotificationReply(m,requestContext){
  const ctx=nativeNotificationContext;
  try{
    if(!ctx||!nativeNotificationOwnerCurrent(ctx.owner)||!nativeNotificationRequestCurrent(requestContext)||m.request!==requestContext.request)return false;
    nativeNotificationContext=null;
    return await nativeAlertLock(ctx.scope,locked=>{
      if(!locked||!nativeNotificationOwnerCurrent(ctx.owner)||!nativeNotificationRequestCurrent(requestContext)||
         localStorage.getItem(ctx.keys.marker)!=='1'||localStorage.getItem(ctx.keys.pending)!==ctx.raw)throw Error();
      const matches=r=>r&&r.version===1&&r.operationId===ctx.intent.operationId&&r.at===ctx.intent.at&&r.category===ctx.intent.category&&r.enabled===ctx.intent.enabled&&r.expectedDigest===ctx.intent.expectedDigest&&r.expectedRevision===ctx.intent.expectedRevision&&r.expectedEnabled===ctx.intent.expectedEnabled&&r.independentAcceptance===false&&r.durableJournalAck===false;
      let result;
      if(ctx.intent.phase==='ordinary_pending'&&m.outcome===undefined&&!m.error){
        const r=m.data?.nativeNotificationOrdinary,p=m.data?.prefs,base=m.data?.nativeNotificationBase;
        if(!matches(r)||r.scope!==ctx.scope||Object.keys(r).length!==17||r.currentStateVerified!==true||r.receiptAbsent!==true||r.nativeReceipt!==false||
           !validOpsPrefs(p)||typeof r.currentEnabled!=='boolean'||p[ctx.intent.category]!==r.currentEnabled||r.currentDigest!==base?.expectedDigest||r.currentRevision!==base?.expectedRevision||
           !/^[a-f0-9]{64}$/.test(r.currentDigest)||!/^(0|[1-9][0-9]{0,18})$/.test(r.currentRevision))throw Error();
        result=nativeNotificationRecord({...ctx.intent,phase:'ordinary_confirmed'});
      }else if(m.outcome==='not_admitted_stale_predecessor'||m.outcome==='not_admitted_subscription_required'){
        const r=m.data?.nativeReceiptStale,subscription=m.outcome==='not_admitted_subscription_required';
        if(!matches(r)||Object.keys(r).length!==12||r.scope!==ctx.scope||r.mutationDispatched!==false||subscription&&!(ctx.intent.category==='push'&&ctx.intent.enabled===true))throw Error();
        result=nativeNotificationRecord({...ctx.intent,phase:subscription?'not_admitted_subscription':'not_admitted_stale'});
      }else if(m.outcome==='not_admitted_capacity'){
        const r=m.data?.nativeReceiptFull;
        if(ctx.intent.phase==='ordinary_pending'||!matches(r)||Object.keys(r).length!==13||r.scope!==ctx.scope||r.limit!==512||r.mutationDispatched!==false)throw Error();
        result=nativeNotificationRecord({...ctx.intent,phase:'not_admitted_capacity'});
      }else{
        const r=m.data?.nativeReceipt,p=m.data?.prefs;
        if(m.error||m.outcome!==undefined||!matches(r)||r.scope!==ctx.scope||r.kind!=='legacy-native-only'||r.operation!=='notification-category'||r.verified!==true||
           typeof r.receiptDigest!=='string'||!/^[a-f0-9]{64}$/.test(r.receiptDigest)||!validOpsPrefs(p)||
           !m.data.nativeNotificationBase||typeof m.data.nativeNotificationBase.expectedDigest!=='string'||!/^[a-f0-9]{64}$/.test(m.data.nativeNotificationBase.expectedDigest)||typeof m.data.nativeNotificationBase.expectedRevision!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(m.data.nativeNotificationBase.expectedRevision))throw Error();
        result=nativeNotificationRecord({...ctx.intent,phase:'confirmed',receiptDigest:r.receiptDigest});
      }
      const raw=JSON.stringify(result);localStorage.setItem(ctx.keys.pending,raw);
      if(localStorage.getItem(ctx.keys.pending)!==raw||!nativeNotificationOwnerCurrent(ctx.owner)||!nativeNotificationRequestCurrent(requestContext))throw Error();
      return result;
    });
  }catch{return false;}
}
function nativeNotificationPendingMessage(record){
  if(!record||['confirmed','ordinary_confirmed'].includes(record.phase))return;
  const root=$('systemResults'),full=record.phase==='not_admitted_capacity',stale=record.phase==='not_admitted_stale';
  opsMarkUnconfirmed();
  if(opsUnconfirmedView)opsUnconfirmedView.notificationOperationId=record.operationId;
  $('systemStatus').textContent=full?(phoneLocale==='he'?'יומן הקבלות המקומי מלא (512). הבקשה לא בוצעה. אחרי רענון אפשר לבחור שינוי מפורש ללא קבלה.':'Native receipt journal full (512). The request was not applied. Refresh before choosing an explicit change without a receipt.'):(phoneLocale==='he'?'שינוי הגדרת ההתראות טרם אומת. אפשר לבדוק את אותה בקשה.':'Notification change unconfirmed. You can verify the same request.');
  root.querySelector('[data-native-notification-retry]')?.remove();
  if(record.phase==='not_admitted_subscription'){$('systemStatus').textContent=phoneT('Enable calendar notifications on your owner phone first.');return;}
  if(stale){$('systemStatus').textContent=phoneLocale==='he'?'ההגדרה השתנתה. הבקשה לא בוצעה; רענן ובחר מחדש.':'Preference changed. The request was not applied; refresh and choose again.';return;}
  if(full){
    const admission=opsData?.nativeNotificationReceipt,p=opsData?.prefs;
    // Require a fresh overview/base after capacity proof; never reuse the
    // prior intent or automatically dispatch the ordinary action.
    if(admission?.mode==='native_only'&&validOpsPrefs(p)){
      const enabled=!p[record.category],label=record.category==='push'?(phoneLocale==='he'?'התראות מערכת':'System push alerts'):record.category==='calendar'?(phoneLocale==='he'?'תזכורות לוח שנה':'Calendar reminders'):(phoneLocale==='he'?'שינויי מסמכים':'Document changes');
      const choice=phoneLocale==='he'?(enabled?'הפעלת ':'כיבוי ')+label+' ללא קבלה':(enabled?'Enable ':'Disable ')+label+' without receipt';
      const owner=nativeNotificationOwner();
      const b=opsButton(root,choice,()=>{
        if(nativeNotificationOwnerCurrent(owner)&&confirm(choice+'?')&&nativeNotificationOwnerCurrent(owner))void requestNativeNotification({[record.category]:enabled},admission,{ordinaryCapacity:true,push:record.category==='push'});
      });b.dataset.nativeNotificationRetry='1';
    }
    return;
  }
  if(!root.querySelector('[data-native-notification-retry]')){
    const retry=opsButton(root,phoneLocale==='he'?'בדוק את אותה בקשה':'Verify same request',()=>requestNativeNotification(null,opsData?.nativeNotificationReceipt??null,{retry:true,push:record.category==='push'}));retry.dataset.nativeNotificationRetry='1';

  }
}
async function restoreNativeNotificationPending(){
  const owner=nativeNotificationOwner(),token=owner.token;
  // A static/localized draw is not an owner session. Never derive a scope
  // or inspect pending storage without the current authenticated context.
  if(!nativeNotificationOwnerCurrent(owner)||systemId)return;
  const current=()=>nativeNotificationOwnerCurrent(owner)&&!systemId;
  try{
    const scope=await cloudWarningScope(token);
    if(!current())return;
    const ordinary=nativeNotificationStored(scope).previous,push=nativeNotificationStored(scope,true).previous;
    const previous=[push,ordinary].find(v=>v&&!['confirmed','ordinary_confirmed'].includes(v.phase));
    if(previous){
      nativeNotificationPendingMessage(previous);
    }
  }catch{if(current())opsMarkUnconfirmed();}
}
function requestCoordinationInventory(){
  if(systemId||systemTab!=='cloud'||!getToken()||!getCode()||opsData?.coordinationInventoryAvailable!==true)return;
  systemId=reqId();opsPendingAction='coordination_inventory';$('systemRefresh').disabled=true;
  $('systemStatus').textContent=phoneT('Checking coordination metadata…');
  if(!rawCmd('ops_coordination_inventory',{request:systemId})){systemDisconnected();return;}
  clearTimeout(systemTimer);systemTimer=setTimeout(()=>{systemId='';opsPendingAction='';$('systemRefresh').disabled=false;$('systemStatus').textContent=phoneT('Coordination metadata was not confirmed.');},35000);
}
function opsAction(command,value={}){
  if(systemId||!getToken()||!getCode())return;
  const notification=notificationCommands.includes(command),owner=notification?nativeNotificationOwner():null;
  if(notification&&!nativeNotificationOwnerCurrent(owner))return;
  systemId=reqId();opsPendingAction=command;
  const requestContext=notification?{owner,request:systemId,action:command}:null;
  if(notification)nativeNotificationRequestContext=requestContext;
  $('systemRefresh').disabled=true;$('systemStatus').textContent='Saving…';
  if(!rawCmd('ops_'+command,{request:systemId,...value})){systemDisconnected();return;}
  clearTimeout(systemTimer);systemTimer=setTimeout(()=>{
    if(notification&&!nativeNotificationRequestCurrent(requestContext))return;
    if(notification)nativeNotificationRequestContext=null;
    systemId='';opsPendingAction='';$('systemRefresh').disabled=false;opsMarkUnconfirmed();
    if(command==='cloud_warning_native')void restoreNativeWarningPending();
    if(['notification_pref_native','notification_pref_ordinary','notification_pref_verify'].includes(command))void restoreNativeNotificationPending();
  },20000);
}
function validOpsPrefs(p){return !!p&&typeof p==='object'&&!Array.isArray(p)&&Number.isSafeInteger(p.readAt)&&p.readAt>=0&&['push','calendar','documents'].every(k=>typeof p[k]==='boolean');}
async function opsReceive(m){
  if(!getToken()||(systemTab==='cloud'&&!getCode())||m.request!==systemId||m.type!=='ops_'+(opsPendingAction||systemTab))return;
  const notificationContext=notificationCommands.includes(opsPendingAction)?nativeNotificationRequestContext:null;
  if(notificationCommands.includes(opsPendingAction)&&!nativeNotificationRequestCurrent(notificationContext))return;
  if(opsPendingAction==='coordination_inventory'){
    clearTimeout(systemTimer);systemId='';opsPendingAction='';$('systemRefresh').disabled=false;
    if(m.error||systemTab!=='cloud'||!opsData||m.data?.productionEligible!==false||m.data?.authorityGranted!==false){
      $('systemStatus').textContent=phoneT(m.error||'Coordination metadata was not confirmed.');return;
    }
    opsData.coordinationInventory=m.data;opsDraw();return;
  }
  if(opsPendingAction==='notification_pref_base'){
    // Keep the original request occupied throughout the asynchronous hash.
    // A same-room code change, socket replacement, new view/request, or
    // new opsData object must not accept metadata or paint an old error.
    const ctx=notificationContext,grant=m.data?.nativeNotificationReceipt;
    let valid=false;
    try{
      if(m.error||!validOpsPrefs(m.data?.prefs)||!grant||grant.mode!=='native_only'||!ctx.owner.data)throw Error();
      const scope=await cloudWarningScope(ctx.owner.token);
      if(!nativeNotificationRequestCurrent(ctx))return;
      valid=grant.scope===scope&&grant.version===1&&Object.keys(grant).length===5&&
        /^[a-f0-9]{64}$/.test(grant.expectedDigest)&&/^(0|[1-9][0-9]{0,18})$/.test(grant.expectedRevision);
    }catch{/* only current request may paint its failure */}
    if(!nativeNotificationRequestCurrent(ctx))return;
    clearTimeout(systemTimer);systemId='';opsPendingAction='';nativeNotificationRequestContext=null;$('systemRefresh').disabled=false;
    if(!valid){opsMarkUnconfirmed();return;}
    opsData.prefs=m.data.prefs;opsData.nativeNotificationReceipt=grant;if(m.data.nativePushReceiptSupported===true)opsData.nativePushReceiptSupported=true;opsDraw();return;
  }
  if(['notification_pref_native','notification_pref_ordinary','notification_pref_verify'].includes(opsPendingAction)){
    const ctx=notificationContext;const result=await confirmNativeNotificationReply(m,ctx);
    if(!nativeNotificationRequestCurrent(ctx)||m.request!==systemId)return;
    clearTimeout(systemTimer);systemId='';opsPendingAction='';nativeNotificationRequestContext=null;$('systemRefresh').disabled=false;
    if(!result){opsMarkUnconfirmed();void restoreNativeNotificationPending();return;}
    if(result.phase==='not_admitted_capacity'||result.phase==='not_admitted_stale'||result.phase==='not_admitted_subscription'){
      if(opsData)opsData.nativeNotificationReceipt={version:1,mode:'unavailable',scope:(m.data.nativeReceiptStale||m.data.nativeReceiptFull).scope};
      nativeNotificationPendingMessage(result);return;
    }
    if(opsUnconfirmedView?.notificationOperationId===result.operationId)opsUnconfirmedView=null;
    if(opsData){opsData.prefs=m.data.prefs;opsData.nativeNotificationReceipt={version:1,mode:'native_only',scope:(m.data.nativeReceipt||m.data.nativeNotificationOrdinary).scope,...m.data.nativeNotificationBase};}
    opsDraw();return;
  }
  if(opsPendingAction==='cloud_warning_native'){
    clearTimeout(systemTimer);const result=await confirmNativeWarningReply(m);
    if(m.request!==systemId||opsPendingAction!=='cloud_warning_native')return;
    systemId='';opsPendingAction='';$('systemRefresh').disabled=false;
    if(!result){opsMarkUnconfirmed();void restoreNativeWarningPending();return;}
    if(result.phase==='not_admitted_capacity'||result.phase==='not_admitted_stale'){if(result.phase==='not_admitted_stale'&&opsData)opsData.nativeWarningReceipt={version:1,mode:'unavailable',scope:m.data.nativeReceiptStale.scope};nativeWarningPendingMessage(result);return;}
    // Readback contains current preferences, not a stale historical effect.
    if(opsUnconfirmedView?.warningOperationId===result.operationId)opsUnconfirmedView=null;
    if(opsData){opsData.notifications=m.data.prefs.cloud;opsData.nativeWarningReceipt={version:1,mode:'native_only',scope:m.data.nativeReceipt.scope,...m.data.nativeWarningBase};}
    opsDraw();return;
  }
  if(opsPendingAction==='mark_read_native'){
    clearTimeout(systemTimer);const confirmed=await confirmNativeAlertReply(m);
    if(m.request!==systemId||opsPendingAction!=='mark_read_native')return;
    if(confirmed!==true){
      systemId='';opsPendingAction='';$('systemRefresh').disabled=false;
      if(confirmed==='full')nativeAlertCapacityMessage();else opsMarkUnconfirmed();
      return;
    }
  }
  if(notificationContext)nativeNotificationRequestContext=null;
  clearTimeout(systemTimer);systemId='';$('systemRefresh').disabled=false;
  if(m.outcome==='pending_confirmation'||(opsPendingAction&&!m.error&&(m.outcome!==undefined||!validOpsPrefs(m.data?.prefs)))){
    if(systemTab==='cloud')invalidateCloudPromotion();opsPendingAction='';opsMarkUnconfirmed();return;
  }
  if(m.error){if(systemTab==='cloud')invalidateCloudPromotion();opsPendingAction='';$('systemStatus').textContent=phoneT(m.error);return;}
  if(opsPendingAction){opsPendingAction='';if(opsData)opsData.prefs=m.data.prefs;opsDraw();return;}
  const data=m.data||{};
  if(systemTab==='logs'&&opsLive&&opsData){data.events=[...new Map([...(opsData.events||[]),...(data.events||[])].map(e=>[e.id,e])).values()].sort((a,b)=>b.at-a.at).slice(0,400);}
  opsData=data;opsDraw();
}
function opsEvents(root,events){
  for(const e of events){const row=sysEl('div','ops-alert-row');row.append(sysEl('strong','',(e.provider?e.provider+' · ':'')+phoneT(e.message)),sysEl('small','',dateTime(e.at)+' · '+e.severity+' · '+e.category));root.append(row);}
  if(!events.length)root.append(sysEl('p','relay-health-caption','No matching events yet.'));
}
let notificationFilter='all';
function notificationCategory(event){return event.kind==='document_changed'?'documents':event.kind==='calendar_reminder'?'calendar':'system';}
let notificationPending='';
function notificationRoute(){if(!notificationPending||!getToken()||!getCode()||!ws?.phoneAuthed)return;const target=notificationPending;notificationPending='';notificationOpen(target);}
function notificationOpen(category){
  if(!getToken()||!getCode())return;
  if(category==='documents'){if($('settings').open)$('settings').close();setView('pc');selectPcSection('files');if(fileWatchesSupported&&!filePending&&!fileReaderState)fileRequest('watches');return;}
  if(category==='calendar'){if($('settings').open)$('settings').close();if(calendarAllowed&&!$('calendarDlg').open)$('calendarBtn').click();return;}
  if(!$('settings').open)$('settingsBtn').click();phoneSettingsPage(6);systemSelect('overview');
}
function opsDraw(){
  const d=opsData||{},root=$('systemResults'),status=$('systemStatus');root.textContent='';
  if(systemTab==='overview'){
    const events=Array.isArray(d.events)?d.events.filter(e=>e&&typeof e==='object'&&Number.isFinite(e.at)):[],p=d.prefs||{},unread=events.filter(e=>e.at>(p.readAt||0)).length;
    status.textContent=unread+' unread · last 30 days · '+(d.mode==='neon'?'Saved in Neon':'Session only');
    opsMetric(root,[['Unread alerts',unread],['System push',p.push?'On':'Off']]);
    if(opsUnconfirmedHere())root.append(sysEl('p','relay-health-caption',phoneT(opsUnconfirmedLabel)));
    const a=sysEl('div','ops-actions');opsButton(a,'Mark all read',()=>requestNativeAlertMarkRead(Object.hasOwn(d,'nativeAlertReceipt')?d.nativeAlertReceipt:null));opsButton(a,p.push?'Disable push alerts':'Enable push alerts',()=>{
      const admission=d.nativePushReceiptSupported===true?d.nativeNotificationReceipt??{mode:'unavailable'}:null;
      if(admission?.mode==='base_required'){opsAction('notification_pref_base');return;}
      void requestNativeNotification({push:!p.push},admission,{push:true});
    });root.append(a);
    sysTitle(root,'Background notification preferences');
    const preferences=sysEl('div','ops-actions');
    for(const [category,label] of [['calendar','Calendar reminders'],['documents','Document changes']]){
      const enabled=p[category]!==false,admission=Object.hasOwn(d,'nativeNotificationReceipt')?d.nativeNotificationReceipt:null,owner=nativeNotificationOwner();
      const button=opsButton(preferences,phoneT(label)+' · '+phoneT(enabled?'On':'Off'),()=>{
        if(!nativeNotificationOwnerCurrent(owner))return;
        if(admission?.mode==='base_required'){opsAction('notification_pref_base');return;}
        void requestNativeNotification({[category]:!enabled},admission);
      });

    }
    root.append(preferences);void restoreNativeNotificationPending();
    root.append(sysEl('p','relay-health-caption',phoneT('Preferences apply to all owner phones. Enable browser notifications in Calendar. Background delivery is best-effort; private details stay off the lock screen.')));
    const filters=sysEl('div','ops-actions');
    for(const [key,label] of [['all','All'],['documents','Documents'],['calendar','Calendar'],['system','System Center']]){
      const subset=events.filter(e=>(key==='all'||notificationCategory(e)===key)&&e.at>(p.readAt||0)).length;
      const btn=sysEl('button','secondary',phoneT(label)+' · '+subset);btn.type='button';btn.setAttribute('aria-pressed',String(notificationFilter===key));btn.onclick=()=>{notificationFilter=key;opsDraw();};filters.append(btn);
    }
    root.append(filters);
    const visible=events.filter(e=>notificationFilter==='all'||notificationCategory(e)===notificationFilter);
    for(const e of visible){const category=notificationCategory(e),row=sysEl('div','ops-alert-row');row.append(sysEl('strong','',(e.provider?e.provider+' · ':'')+phoneT(e.message)),sysEl('small','',dateTime(e.at)+(e.at>(p.readAt||0)?' · '+phoneT('Unread'):'')));if(typeof e.kind==='string'&&e.kind.startsWith('cloud_')){const b=sysEl('button','secondary',phoneT('Cloud Manager'));b.type='button';b.onclick=()=>systemSelect('cloud',e);row.append(b);}else if(category!=='system'){const b=sysEl('button','secondary',phoneT(category==='documents'?'Documents':'Calendar'));b.type='button';b.onclick=()=>notificationOpen(category);row.append(b);}root.append(row);}
    if(!visible.length)root.append(sysEl('p','relay-health-caption',phoneT('No alerts yet.')));
  }else if(systemTab==='logs'||systemTab==='security'){
    const events=d.events||[];
    status.textContent=(d.mode==='partial'?'Database unavailable · recent memory only. ':'')+(systemTab==='logs'?'Sanitized structured events · auto-refresh from relay memory while viewing':'Security events are grouped to limit repeated attempts. Relay-wide failures have no IP addresses or attempted secrets.');
    if(systemTab==='security'){opsMetric(root,[['Rejection groups',events.filter(e=>['auth_failed','pair_failed','device_key_failed'].includes(e.kind)).length],['Block events',events.filter(e=>e.kind==='blocked').length],['Blocked request groups',events.filter(e=>e.kind==='blocked_request').length],['Device events',events.filter(e=>e.category==='device').length]]);}
    const filters=sysEl('div','ops-filters'),input=sysEl('input'),select=sysEl('select');input.placeholder='Search events';input.value=opsSearch;input.setAttribute('aria-label','Search events');for(const k of ['all','info','success','warning','error']){const o=sysEl('option','',k==='all'?'All levels':k);o.value=k;select.append(o);}select.value=opsSeverity;select.setAttribute('aria-label','Severity');filters.append(input,select);root.append(filters);
    const list=sysEl('div');root.append(list);
    const draw=()=>{list.textContent='';opsEvents(list,events.filter(e=>(opsSeverity==='all'||e.severity===opsSeverity)&&[e.message,e.category,e.severity].join(' ').toLowerCase().includes(opsSearch.toLowerCase())));};
    input.oninput=()=>{opsSearch=input.value;draw();};select.onchange=()=>{opsSeverity=select.value;draw();};draw();
  }else if(systemTab==='cloud'){
    cloudDraw(root,status,d);
  }else if(systemTab==='optimization'){
    if(!d.usage?.configured){status.textContent='Neon is not configured.';return;}
    status.textContent='Today (UTC) · measured application requests by feature. System telemetry SQL is excluded.';
    const f=d.features||[],n=f.reduce((a,b)=>a+b.calls,0),err=f.reduce((a,b)=>a+b.errors,0),ms=f.reduce((a,b)=>a+b.ms,0);
    const tables=d.usage.storage?.tables||[],total=tables.reduce((a,b)=>a+b.bytes,0);
    opsMetric(root,[['Measured requests',n],['Failed',err],['Average latency',n?Math.round(ms/n)+' ms':'No samples'],['Allocated storage',sysBytes(total)]]);
    sysTitle(root,'Requests by feature');
    for(const x of f){const row=sysEl('div','system-storage'),track=sysEl('div','system-storage-track'),bar=sysEl('i');bar.style.width=(n?100*x.calls/n:0)+'%';track.append(bar);row.append(sysEl('div','',x.name+' · '+x.calls+' calls · '+x.errors+' failed'),track);root.append(row);}
    sysTitle(root,'Optimization suggestions');
    if(err)root.append(sysEl('p','ops-recommendation','Database errors observed. Check connection diagnostics before changing query frequency.'));
    if(f[0]&&n>=20&&f[0].calls/n>=.5)root.append(sysEl('p','ops-recommendation',f[0].name+' accounts for '+Math.round(100*f[0].calls/n)+'% of measured requests. Review its query cadence and batch writes if practical.'));
    if(n&&ms/n>=500)root.append(sysEl('p','ops-recommendation','Average response is above 500 ms. Cold starts and network delay may contribute; this does not prove SQL inefficiency.'));
    const largest=[...tables].sort((a,b)=>b.bytes-a.bytes)[0];if(largest&&total>0)root.append(sysEl('p','ops-recommendation','Largest allocated table group: '+largest.name+' ('+sysBytes(largest.bytes)+'). PostgreSQL allocation includes indexes and unused pages; size alone does not indicate waste.'));
    root.append(sysEl('p','relay-health-caption','No automatic deletes, SQL tuning or paid changes. Use Neon’s dashboard for actual compute and storage quotas.'));
  }else if(systemTab==='analytics'){
    status.textContent='Last 24 hours of sampled WebSocket round-trip times. History gaps are estimates, not independently monitored downtime.';
    const cutoff=Date.now()-86400000,points=(d.points||[]).filter(p=>p.at>=cutoff&&Number.isFinite(p.ms)),events=(d.history?.entries||[]).filter(e=>e.at>=cutoff),pc=events.filter(e=>e.kind==='pc_connected').length;
    const sorted=points.map(p=>p.ms).sort((a,b)=>a-b),avg=sorted.length?Math.round(sorted.reduce((a,b)=>a+b,0)/sorted.length):null;
    opsMetric(root,[['Avg sampled RTT',avg===null?'No samples':avg+' ms'],['95th percentile',sorted.length?sorted[Math.ceil(sorted.length*.95)-1]+' ms':'No samples'],['PC connects',pc],['Samples',sorted.length]]);
    const sessions=(d.history?.sessions||[]).map(s=>[Math.max(cutoff,s.started),Math.min(Date.now(),s.ended||s.observed)]).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
    let observed=0,end=cutoff;for(const [a,b] of sessions){if(b>end){observed+=b-Math.max(a,end);end=b;}}
    opsMetric(root,[['Estimated observed relay span',sysDuration(observed)],['Unobserved time',sysDuration(Math.max(0,86400000-observed))]]);
    sysTitle(root,'Latency by connection');
    const colors={pc:'#b8a5ff',helper:'#67d4a1',phone:'#edb17b'},max=Math.max(1,...sorted);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 320 145');svg.setAttribute('class','ops-plot');svg.setAttribute('role','img');svg.setAttribute('aria-label','Latency samples over the last 24 hours');
    for(const role of ['pc','helper','phone']){const pp=points.filter(p=>p.role===role);const line=document.createElementNS(svg.namespaceURI,'polyline');line.setAttribute('points',pp.map(p=>(8+304*(p.at-cutoff)/86400000).toFixed(1)+','+(130-120*p.ms/max).toFixed(1)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke',colors[role]);line.setAttribute('stroke-width','2');svg.append(line);for(const p of pp){const dot=document.createElementNS(svg.namespaceURI,'circle');dot.setAttribute('cx',8+304*(p.at-cutoff)/86400000);dot.setAttribute('cy',130-120*p.ms/max);dot.setAttribute('r','2');dot.setAttribute('fill',colors[role]);svg.append(dot);}const v=pp.map(p=>p.ms);sysEvent(root,role==='pc'?'PC playback':role==='helper'?'PC helper':'Phone',v.length?Math.round(v.reduce((a,b)=>a+b,0)/v.length)+' ms average · '+v.length+' samples':'No samples',v.length?'good':'');}
    root.append(svg,sysEl('p','relay-health-caption','Left: 24 hours ago · right: now · vertical scale: 0–'+max+' ms. Purple PC, green helper, orange phone. Connection counts are observed, not proof of outages.'));
  }else if(systemTab==='report'){
    status.textContent='Sanitized report generated '+dateTime(d.generatedAt)+'. '+(d.partial?'Partial: some database information was unavailable. ':'')+'Review before sharing.';
    const report=JSON.stringify(d,null,2);opsReport=report;
    opsMetric(root,[['App build',d.appBuild||'Unknown'],['PC',d.pc?'Connected':'Offline'],['Helper',d.helper?'Connected':'Offline'],['Calendar backup',d.calendar?.savedAt?'Saved':'Not saved']]);
    const a=sysEl('div','ops-actions');opsButton(a,'Download JSON',()=>{const url=URL.createObjectURL(new Blob([report],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='ytmr-diagnostics.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});opsButton(a,'Copy report',async()=>{try{await navigator.clipboard.writeText(report);toast('Diagnostic report copied');}catch{toast('Copy unavailable. Download the report instead.');}});root.append(a,sysEl('pre','ops-report',report));
  }
}
const cloudOpenCards=new Set();
let cloudAlertTarget=null;
// Notifications select only known local panels. They do not carry commands,
// initiate a provider action or grant access to an owner-only screen.
function cloudAlertDestination(event){
  const providers=['Neon','Supabase','Cloudflare D1','Cloudflare KV','Upstash Redis','Turso'];
  const provider=providers.includes(event?.provider)?'provider:'+event.provider:null;
  switch(event?.kind){
    case 'cloud_quota_warning':case 'cloud_quota_critical':
    case 'cloud_provider_down':case 'cloud_provider_up':return provider?[provider,'replication']:['replication'];
    case 'cloud_sync_failed':case 'cloud_sync_recovered':
    case 'cloud_replica_recovered':return ['replication'];
    case 'cloud_failover':case 'cloud_failback':return ['routing','replication'];
    case 'cloud_authority_failed':case 'cloud_authority_recovered':return ['replication'];
    case 'cloud_shadow_failed':case 'cloud_shadow_recovered':return ['topology:shadow',provider,'replication'].filter(Boolean);
    case 'cloud_backup_failed':case 'cloud_backup_verified':return ['backups'];
    case 'cloud_backup_copy_failed':case 'cloud_backup_copy_recovered':
      return ['Supabase','Turso'].includes(event?.provider)?['backupCopy:'+event.provider,'backups']:['backups'];
    default:return null;
  }
}
function cloudDraw(root,status,data){
  const locale=phoneLocale==='he'?'he-IL':'en-US';
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:2});
  const percent=new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1});
  const date=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'});
  const relative=new Intl.RelativeTimeFormat(locale,{numeric:'always',style:'short'});
  const now=Date.now();
  const hasNumber=value=>Number.isFinite(value)&&value>=0;
  const hasDate=value=>hasNumber(value)&&value>0&&value<=8.64e15;
  const count=value=>hasNumber(value)?number.format(value):'—';
  const integerCount=value=>Number.isSafeInteger(value)&&value>=0?count(value):'—';
  const timestamp=value=>hasDate(value)?date.format(value):phoneT('No record yet');
  function resetCountdown(at){
    const minutes=Math.ceil((at-now)/60000);
    if(minutes<=0)return phoneT('Reset time passed');
    if(minutes>=1440)return relative.format(Math.ceil(minutes/1440),'day');
    if(minutes>=60)return relative.format(Math.ceil(minutes/60),'hour');
    return relative.format(minutes,'minute');
  }
  const sequence=value=>typeof value==='string'&&/^\d{1,20}$/.test(value)?value:
    Number.isSafeInteger(value)&&value>=0?String(value):'—';
  const duration=value=>hasNumber(value)?number.format(Math.round(value))+' '+phoneT('ms'):'—';
  // This is the age of the last verified checkpoint, not transfer latency.
  const reportAt=hasDate(data.sampledAt??data.checkedAt)?(data.sampledAt??data.checkedAt):null;
  function checkpointTiming(host,checkpoint){
    row(host,'Last verification',timestamp(checkpoint?.verifiedAt));
    if(reportAt&&hasDate(checkpoint?.verifiedAt)&&checkpoint.verifiedAt<=reportAt){
      const age=Math.floor((reportAt-checkpoint.verifiedAt)/1000);
      const elapsed=age===0?phoneT('Just now'):age>=86400?relative.format(-Math.floor(age/86400),'day'):
        age>=3600?relative.format(-Math.floor(age/3600),'hour'):
        age>=60?relative.format(-Math.floor(age/60),'minute'):relative.format(-age,'second');
      row(host,'Checkpoint age at report',elapsed);
    }else row(host,'Checkpoint age at report',phoneT('Unknown'));
  }
  function replicationDuration(value){
    if(!hasNumber(value)||value<1000)return duration(value);
    const [unit,scale]=value>=3600000?['hour',3600000]:value>=60000?['minute',60000]:['second',1000];
    return new Intl.NumberFormat(locale,{style:'unit',unit,unitDisplay:'short',maximumFractionDigits:1}).format(value/scale);
  }
  function replicationAge(host,checkpoint){
    // The router reports pendingSince age while not ready, not a measured
    // replication delay. Never represent unknown freshness as zero.
    row(host,checkpoint?.ready===true?'Replication lag':'Pending replication age',replicationDuration(checkpoint?.lagMs));
  }

  const replicationLabel=value=>value==='dirty'?phoneT('Waiting to sync'):label(value);
  const label=value=>{
    if(typeof value!=='string'||!value)return phoneT('Unknown');
    const words=value.replace(/_/g,' ');
    return phoneT(words.charAt(0).toUpperCase()+words.slice(1));
  };
  function tagged(tag,cls,text){const result=sysEl(tag,cls,text);result.dir='auto';return result;}
  function note(host,text){host.append(sysEl('p','cloud-note',phoneT(text)));}
  function section(title,groupKey=null,summaryValue='',good=false){
    if(groupKey){
      const body=details(screen,'group:'+groupKey,phoneT(title),summaryValue,good);
      body.parentElement.className+=' cloud-section-disclosure';
      body.className+=' cloud-section-content';
      return body;
    }
    const panel=sysEl('section','cloud-section');
    sysTitle(panel,title);screen.append(panel);
    return panel;
  }
  function row(host,title,value){
    const line=sysEl('div','cloud-data-row');
    line.append(sysEl('span','',phoneT(title)),tagged('strong','',value));
    host.append(line);
  }
  function bar(host,value,limit,caption){
    if(!hasNumber(value)||!hasNumber(limit)||limit===0)return;
    const fraction=value/limit;
    const meter=sysEl('meter','cloud-meter'+(fraction>=.9?' cloud-meter-critical':fraction>=.7?' cloud-meter-watch':''));
    meter.max=limit;meter.value=Math.min(value,limit);
    meter.setAttribute('aria-label',caption);
    meter.setAttribute('aria-valuetext',count(value)+' / '+count(limit));
    host.append(meter);
  }
  function chart(host,history,title){
    if(!Array.isArray(history))return;
    const series=history.filter(p=>p&&hasDate(p.at)&&hasNumber(p.value)).sort((a,b)=>a.at-b.at).slice(-24);
    if(series.length<2)return;
    const peak=Math.max(1,...series.map(p=>p.value));
    const figure=sysEl('figure','cloud-chart');
    figure.append(sysEl('figcaption','cloud-note',phoneT(title)));
    const bars=sysEl('div','cloud-chart-bars');
    bars.dir='ltr';
    bars.setAttribute('role','img');
    bars.setAttribute('aria-label',series.map(p=>timestamp(p.at)+' · '+count(p.value)).join(', '));
    for(const point of series){
      const column=sysEl('span','cloud-chart-column');
      column.title=timestamp(point.at)+' · '+count(point.value);
      column.style.setProperty('--cloud-column-height',Math.max(4,100*point.value/peak)+'%');
      bars.append(column);
    }
    const dates=sysEl('div','cloud-chart-dates');
    dates.dir='ltr';
    dates.append(tagged('small','',timestamp(series[0].at)),tagged('small','',timestamp(series.at(-1).at)));
    figure.append(bars,dates);host.append(figure);
  }
  const detailCards=new Map();
  function details(host,key,name,summaryValue,good){
    const panel=sysEl('details','cloud-card');
    panel.open=cloudOpenCards.has(key);
    panel.ontoggle=()=>{if(panel.open)cloudOpenCards.add(key);else cloudOpenCards.delete(key);};
    const summary=sysEl('summary','cloud-card-summary');
    summary.append(tagged('strong','',name));
    if(summaryValue)summary.append(sysEl('span','cloud-pill '+(good?'cloud-pill-good':'cloud-pill-muted'),summaryValue));
    panel.append(summary);
    const body=sysEl('div','cloud-card-body');
    panel.append(body);host.append(panel);detailCards.set(key,{panel,summary});
    return body;
  }
  // Expand parent disclosures before focusing an alert or cross-link target.
  function openCloudCard(key,focus=true){
    const card=detailCards.get(key);if(!card)return;
    for(let node=card.panel;node&&node!==screen;node=node.parentElement){
      if((node.tagName||node.tag||'').toLowerCase()!=='details')continue;
      node.open=true;
      for(const [id,target] of detailCards)if(target.panel===node)cloudOpenCards.add(id);
    }
    if(focus){card.summary.focus({preventScroll:true});card.panel.scrollIntoView({block:'nearest'});}
  }
  function events(host,entries,empty,render){
    const queue=Array.isArray(entries)?entries.filter(e=>e&&hasDate(e.at)).sort((a,b)=>b.at-a.at).slice(0,12):[];
    if(!queue.length)note(host,empty);
    for(const event of queue){
      const [name,metadata]=render(event);
      row(host,name,[metadata,timestamp(event.at)].filter(Boolean).join(' · '));
    }
  }

  const screen=sysEl('div','cloud-overview');
  screen.dir=phoneLocale==='he'?'rtl':'ltr';
  root.append(screen);
  const replication=data.replication;
  const resilience=data.resilience;
  // Selection is an advisory explanation from already observed telemetry.
  // It does not create a permission, initiate a query or enable any action.
  const selectionNames=['Neon','Supabase','Cloudflare D1','Turso'];
  const selectionName=value=>value==='D1'?'Cloudflare D1':selectionNames.includes(value)?value:null;
  const selectionReasons={retain_current:'Current writer retained',current_unverified:'Current writer not verified',
    authority_unverified:'Write authority not verified',policy_hold:'Selection policy on hold',
    current_evidence_incomplete:'Current provider evidence incomplete',transfer_history_unverified:'Transfer history not verified',
    material_advantage:'Materially better candidate',cooldown:'Waiting for stability window',
    not_certified:'Not certified for primary use',health_unverified:'Health not verified',stale_health:'Health evidence stale',
    checkpoint_unverified:'Checkpoint not verified',quota_unverified:'Quota evidence incomplete',
    quota_pressure:'Quota pressure',quota_reserved:'Capacity reserved',stability_window:'Waiting for stability window',
    eligible:'Meets ranking criteria',selection_evidence_incomplete:'Comparison evidence incomplete',transfer_cost_unverified:'Transfer cost not verified',insufficient_advantage:'No material advantage'};
  const selectionReason=code=>typeof code==='string'&&Object.hasOwn(selectionReasons,code)?phoneT(selectionReasons[code]):phoneT('Unknown');
  const selection=data.selection?.mode==='automatic'&&data.selection.advisory===true&&selectionName(data.selection.current)===selectionName(data.primary)&&
    selectionName(data.primary)?data.selection:null;
  const selectionAuthority=resilience?.witness==='verified'&&resilience?.database==='verified'&&resilience?.mode==='normal';
  const selectionSummary=selection?selectionAuthority?selectionReason(selection.reason):phoneT('Write authority not verified'):phoneT('Unknown');
  const providers=Array.isArray(data.providers)?data.providers.filter(p=>p&&typeof p.name==='string'):[];
  status.textContent=hasDate(data.sampledAt??data.checkedAt)?phoneT('Last refreshed')+' · '+timestamp(data.sampledAt??data.checkedAt):phoneT('Cloud Manager');
  function renderPromotionOutcome(host,outcome){
    if(!outcome||!['promoted','blocked','unconfirmed'].includes(outcome.status))return false;
    const panel=details(host,'manual-promotion-result',phoneT('Manual promotion result'),label(outcome.status),false);
    openCloudCard('manual-promotion-result',false);
    status.textContent=phoneT('Manual promotion result')+' · '+label(outcome.status);

    if(['Neon','Supabase'].includes(outcome.target))row(panel,'Promotion target',outcome.target);
    if(typeof outcome.reason==='string')row(panel,'Reason',label(outcome.reason));
    note(panel,outcome.status==='promoted'?'Writer authority changed and was confirmed. A new synchronized standby checkpoint is still required.':
      outcome.status==='unconfirmed'?'The outcome is unconfirmed. Refresh to verify the active database; do not repeat the promotion.':
      'The promotion was blocked. Refresh before making another request.');
    return true;
  }


  // Report policy and measured authority separately from live application
  // operations. A verified database does not prove a downstream service.
  function drawServiceAvailability(partial=false){
    const blocked=partial!==true&&(resilience?.mode==='blocked'||resilience?.witness==='uncertain'||resilience?.database==='uncertain');
    const verified=partial!==true&&!blocked&&['normal','degraded'].includes(resilience?.mode)&&resilience?.witness==='verified'&&resilience?.database==='verified';
    const gate=phoneT(blocked?'Restricted by cloud authority':verified?'Database prerequisite verified':'Not confirmed');
    const host=section('Service availability','services',gate,verified);
    const conditional=phoneT('Conditional live access');
    const list=sysEl('div','cloud-topology-status');
    list.setAttribute('role','status');
    row(list,'Basic playback',partial?phoneT('Not confirmed'):conditional);
    row(list,'Connection diagnostics',partial?phoneT('Not confirmed'):conditional);
    row(list,'Sign-in and paired devices',gate);
    row(list,'Calendar and reminders',gate);
    row(list,'Phone dashboard layout',gate);
    row(list,'Listening history',gate);
    row(list,'Document links and file access',gate);
    row(list,'Sensitive settings and password recovery',gate);
    row(list,'Companion backup',gate);
    row(list,'Browser and PC controls',gate);
    row(list,'Activity and notifications',gate);
    row(list,'Persistent writes',gate);
    host.append(list);
    if(blocked)note(host,'Only existing secure owner sessions can use basic playback with a connected PC, connection diagnostics, and the allowed recovery checks. Database-dependent services remain restricted.');
    if(verified)note(host,'Verified database access is a prerequisite, not a live test of these individual services. Device connectivity, permissions, and service checks still apply.');
    note(host,'This report does not confirm which content is available in the phone cache or which operations were committed.');
    const recovery=details(host,'service-recovery',phoneT('Synchronization and automatic recovery'),phoneT(partial?'Not confirmed':verified&&replication?.ready===true?'Checkpoint verified':'Recovery not confirmed'),false);
    if(!partial){
      row(recovery,'Ownership witness',label(resilience?.witness));
      row(recovery,'Database authority',label(resilience?.database));
      row(recovery,'Synchronization status',replicationLabel(replication?.state));
      if(replication?.reason)row(recovery,'Reason',label(replication.reason));
      row(recovery,'Pending database operations',integerCount(replication?.pendingOps));
      row(recovery,'Pending layout copies',integerCount(data.pending));
      const recoveryPhase=['starting','verifying_authority','ready','degraded','failover'].includes(data.phase)?data.phase:'unknown';
      row(recovery,'Automatic recovery phase',label(recoveryPhase));
      if(recoveryPhase==='ready'&&!verified)note(recovery,'The reported router phase does not confirm restored database authority.');
      const failure=data.failure;
      if(failure&&typeof failure==='object'){
        row(recovery,'Recovery restriction provider',['Neon','Supabase','D1','Cloudflare D1'].includes(failure.provider)?failure.provider:phoneT('Unknown'));
        const stages=['witness_init','witness_load','witness_cas','guard_open','standby_guard','source_guard','startup','failover_target','checkpoint_source','checkpoint_target','warm_owner_guard','checkpoint_deferred','checkpoint'];
        row(recovery,'Recovery restriction stage',label(stages.includes(failure.stage)?failure.stage:'unknown'));
        const codes=['ECONNREFUSED','ETIMEDOUT','ECONNRESET','ENOTFOUND','WITNESS_INVALID','WITNESS_MISSING','PROVIDER_QUOTA_EXHAUSTED','RATE_LIMIT','AUTHORITY_MISMATCH','blocked'];
        if(typeof failure.code==='string'&&(/^[0-9A-Z]{5}$/.test(failure.code)||codes.includes(failure.code)))row(recovery,'Recovery restriction code',failure.code);
        if(['compute_limit','transfer_limit','storage_limit','connection_limit','resource_limit'].includes(failure.resource))row(recovery,'Resource restriction',label(failure.resource));
      }

      if(resilience?.queue?.enabled===false)note(recovery,'The emergency queue is disabled; rejected operations are not acknowledged as durably queued.');
      if(replication?.ready!==true)note(recovery,'The relay retries recovery when its policy permits; no completion time is verified.');
    }else note(recovery,'A full verified cloud report is required to assess synchronization, pending operations and recovery.');
  }
  if(data.reportUnavailable===true){
    cloudAlertTarget=null;
    const panel=section('Cloud report unavailable');
    if(!renderPromotionOutcome(panel,data.promotionResult))status.textContent=data.scheduler?.configured&&!data.scheduler?.unavailable?(phoneLocale==='he'?'מצב המתזמן אומת; נתוני הענן אינם זמינים כרגע.':'Scheduler status verified; cloud report unavailable.'):phoneT('Cloud report unavailable');
    note(panel,'The full report is unavailable. Refresh Cloud Manager to verify the current database and synchronization before taking another action.');
    drawServiceAvailability(true);
    if(data.scheduler?.configured)drawScheduler(data.schedulerWritable!==true);
    return;
  }


  const hero=sysEl('section','cloud-hero');
  const heroHeading=sysEl('div','cloud-hero-heading');
  const primary=sysEl('div','cloud-primary');
  primary.append(sysEl('small','',phoneT(resilience?.witness==='verified'&&resilience?.database==='verified'?'Primary database':'Reported primary database')),tagged('strong','',data.primary||phoneT('Unknown')));
  heroHeading.append(primary);
  const canPromote=Array.isArray(resilience?.adapters)&&resilience.adapters.some(adapter=>
    adapter?.role==='standby'&&adapter.name===replication?.target&&adapter.eligible===true);
  const readiness=replication?.ready===true&&resilience?.witness==='verified'&&
    resilience?.database==='verified'&&resilience.mode==='normal'&&canPromote;
  const postgresPair=['Neon','Supabase'].includes(replication?.source)&&['Neon','Supabase'].includes(replication?.target)&&replication.source!==replication.target;
  const heroBadges=sysEl('div','cloud-hero-badges');
  heroBadges.append(sysEl('span','cloud-pill '+(readiness?'cloud-pill-good':'cloud-pill-muted'),
    phoneT(postgresPair?(readiness?'PostgreSQL failover ready':'PostgreSQL failover not ready'):(readiness?'Failover ready':'Failover not ready'))));
  if(resilience&&['normal','degraded','blocked','read_only','emergency'].includes(resilience.mode)){
    const modeVerified=resilience.mode==='normal'&&resilience.witness==='verified'&&resilience.database==='verified';
    const restricted=resilience.mode!=='normal'||resilience.witness==='uncertain'||resilience.database==='uncertain';
    heroBadges.append(sysEl('span','cloud-pill '+(modeVerified?'cloud-pill-good':restricted?'cloud-pill-warning':'cloud-pill-muted'),label(resilience.mode)));
  }
  heroHeading.append(heroBadges);
  hero.append(heroHeading);
  if(selection)row(hero,'Automatic selection preview',selectionSummary);
  if(resilience?.mode==='blocked'||resilience?.witness==='uncertain'||resilience?.database==='uncertain')hero.className+=' cloud-hero-restricted';
  if(replication){
    const route=[replication.source,replication.target].filter(Boolean).join(' → ');
    if(route)row(hero,'Replication path',route);
    const facts=sysEl('div','cloud-facts');
    replicationAge(facts,replication);
    row(facts,'Tables in scope',integerCount(Array.isArray(replication.tables)?replication.tables.length:replication.tables));
    row(facts,'Pending layout copies',integerCount(data.pending));
    hero.append(facts);
    row(hero,'Last verified checkpoint',timestamp(replication.verifiedAt));
    if(replication.state==='dirty'&&!readiness)note(hero,'Waiting for a fresh standby checkpoint. Automatic transfer is not yet confirmed.');
  }else note(hero,'Replication status is unavailable.');
  screen.append(hero);
  const quick=sysEl('nav','cloud-quick-nav');quick.setAttribute('aria-label',phoneT('Cloud sections'));
  for(const [title,key,full] of [['Services','group:services','Service availability'],['Sync & recovery','group:replication','Replication and failover'],['Scheduler','group:scheduler','Smart Relay Scheduler']]){
    const link=sysEl('button','cloud-quick-button',phoneT(title));link.type='button';
    link.setAttribute('aria-label',phoneT(full));link.onclick=()=>openCloudCard(key);quick.append(link);
  }
  screen.append(quick);
  const providersSection=section('Providers');
  const providerGrid=sysEl('div','cloud-provider-grid');providersSection.append(providerGrid);
  drawServiceAvailability();
  const replicaSection=section('Replication and failover','replication',replicationLabel(replication?.state),readiness);
  if(selection){
    const panel=details(replicaSection,'database-selection',phoneT('Database selection'),phoneT('Automatic'),false);
    row(panel,'Current writer',selectionName(selection.current));
    row(panel,'Ranking reason',selectionSummary);
    if(selectionAuthority&&['retain_current','current_evidence_incomplete'].includes(selection.reason)&&
      typeof selection.retentionDetail==='string'&&Object.hasOwn(selectionReasons,selection.retentionDetail))
      row(panel,'Specific ranking blocker',selectionReason(selection.retentionDetail));

    const payload=selection.syncPayload;
    const payloadFields=['rowPayloadBytes','deleteKeyPayloadBytes','manifestPayloadBytes'];
    const exactCursor=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v);
    const exactEpoch=v=>Number.isSafeInteger(v)&&v>0||typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v);
    if(selectionAuthority&&replication?.ready===true&&payload?.quality==='logical_payload_only'&&
      selectionName(payload.source)===selectionName(replication.source)&&selectionName(payload.target)===selectionName(replication.target)&&
      selectionName(payload.source)&&selectionName(payload.target)&&exactEpoch(payload.epoch)&&exactEpoch(replication.epoch)&&String(payload.epoch)===String(replication.epoch)&&
      exactCursor(payload.cursor)&&payload.cursor===replication.cursor&&hasDate(payload.observedAt)&&payload.observedAt===replication.verifiedAt&&
      payload.observedAt<=now&&now-payload.observedAt<7200000&&payloadFields.every(k=>Number.isSafeInteger(payload[k])&&payload[k]>=0)){
      row(panel,'Verified sync payload',selectionName(payload.source)+' → '+selectionName(payload.target));
      row(panel,'Copied row JSON',sysBytes(payload.rowPayloadBytes));
      row(panel,'Deleted key JSON',sysBytes(payload.deleteKeyPayloadBytes));
      if(Number.isSafeInteger(payload.sourceLookupKeyPayloadBytes)&&payload.sourceLookupKeyPayloadBytes>=0)row(panel,'Source lookup key JSON',sysBytes(payload.sourceLookupKeyPayloadBytes));
      row(panel,'Comparison manifest JSON',sysBytes(payload.manifestPayloadBytes));
      row(panel,'Sample time',timestamp(payload.observedAt));
      const bytes=payload.transactionBytes;
      if(['Neon','Supabase'].every(k=>Number.isSafeInteger(bytes?.[k])&&bytes[k]>0)){
        for(const k of ['Neon','Supabase'])row(panel,k+' · PostgreSQL RX + TX',sysBytes(bytes[k]));
        const cost=selection.syncCost;
        if(cost?.observedAt===payload.observedAt&&hasNumber(cost.fraction)&&cost.fraction>0&&cost.fraction<=1)
          row(panel,'Transfer cost',new Intl.NumberFormat(locale,{style:'percent',maximumSignificantDigits:3}).format(cost.fraction));
      }else note(panel,'Logical data only. Protocol overhead and billable transfer are not measured.');
    }else note(panel,'Verified sync payload not available.');
    note(panel,'Logical payload alone cannot verify elective transfer cost.');
    if(selection.activePolicy==='legacy')note(panel,'The existing automatic failover policy remains active.');
    else if(selection.activePolicy==='intelligent'){
      note(panel,'Discretionary transfer requires complete comparison evidence and sustained advantage.');
      // Display the actual last gate result as a historical observation,
      // never as a current grant, automatic transition or retry timer.
      const observed=selection.lastElectiveCheck;
      const gateReasons={authority_unverified:'Write authority not verified',comparison_blocked:'Comparison prerequisites not met',
        target_capacity_unverified:'Target capacity not verified',target_reserve_unverified:'Target reserve not verified',
        witness_reserve_unverified:'Coordination reserve not verified',advantage_dwell:'Waiting for sustained advantage',
        advantage_window_met:'Sustained advantage observed'};
      const gateStages={scheduled_evaluation:'Scheduled evaluation',fenced_recheck:'Guarded recheck'};
      const gateTarget=selectionName(observed?.target),source=selectionName(selection.current);
      if(['Neon','Supabase'].includes(source)&&['Neon','Supabase'].includes(gateTarget)&&source!==gateTarget&&
        hasDate(observed?.at)&&observed.at<=now&&now-observed.at<7200000&&
        typeof observed.reason==='string'&&Object.hasOwn(gateReasons,observed.reason)&&
        typeof observed.stage==='string'&&Object.hasOwn(gateStages,observed.stage)){
        row(panel,'Last elective check',timestamp(observed.at)+' · '+gateTarget);
        row(panel,'Check stage',phoneT(gateStages[observed.stage]));
        row(panel,'Observed result',phoneT(gateReasons[observed.reason]));
        note(panel,'Past observation only; not current authorization or a scheduled transfer.');
      }else note(panel,'No recent elective check observation.');
    }
    if(selection.emergencyPolicy==='guarded_postgres_pair')
      note(panel,'Emergency failover follows separate PostgreSQL ownership and checkpoint safeguards. This does not establish readiness.');
    if(selectionAuthority&&hasDate(selection.nextConsiderAt)&&selection.nextConsiderAt>now)
      row(panel,'Earliest reconsideration',timestamp(selection.nextConsiderAt));
    const recommended=selectionName(selection.recommended);
    if(selectionAuthority&&selection.reason==='material_advantage'&&recommended&&recommended!==selectionName(selection.current))
      row(panel,'Ranking preference',recommended);
    const candidates=Array.isArray(selection.providers)?selection.providers:[];
    for(const name of selectionNames){
      // Duplicate/missing rows are unknown. Never treat missing as eligible.
      const matching=candidates.filter(item=>selectionName(item?.name)===name);
      const candidate=matching.length===1?matching[0]:null;
      const certified=candidate?.certified===true;
      const qualification=certified?'Certified for primary use':candidate?.certified===false?'Not certified for primary use':'Certification unknown';
      const eligibility=certified&&selectionAuthority&&candidate?.eligible===true?'Meets ranking criteria':
        candidate===null||candidate.eligible!==true&&candidate.eligible!==false?'Ranking eligibility unknown':'Not currently eligible for ranking';
      const body=details(panel,'selection:'+name,name,phoneT(qualification),certified);
      const incumbent=name===selectionName(selection.current);
      if(incumbent){
        // The verified writer need not meet alternate-selection criteria.
        // A quota/comparison blocker is not the same as lost ownership.
        row(body,'Provider role',phoneT(selectionAuthority?'Current verified writer':'Last reported writer; authority not verified'));
        const comparison=certified&&selectionAuthority&&candidate?.eligible===true?'Ready for comparison':
          candidate===null||candidate.eligible!==true&&candidate.eligible!==false?'Comparison readiness unknown':'Comparison blocked';
        row(body,'Comparison readiness',phoneT(comparison));
      }else row(body,'Ranking eligibility',phoneT(eligibility));
      row(body,'Reason',candidate?selectionReason(candidate.reason):phoneT('Unknown'));
      const remaining=candidate?.remainingFraction;
      if(Array.isArray(candidate?.quotaMissing)&&candidate.quotaMissing.length>0)
        row(body,'Quota headroom',phoneT('Quota evidence incomplete'));
      else if(candidate?.quotaQuality==='hourly_provisional'&&Number.isFinite(candidate.reportedRemainingFraction)&&candidate.reportedRemainingFraction>=0&&candidate.reportedRemainingFraction<=1)
        row(body,'Provisional provider quota',percent.format(candidate.reportedRemainingFraction));
      else if(Number.isFinite(remaining)&&remaining>=0&&remaining<=1&&candidate?.quotaLimitBasis==='provider')
        row(body,'Provider quota headroom',percent.format(remaining));
      else if(Number.isFinite(remaining)&&remaining>=0&&remaining<=1&&candidate?.quotaLimitBasis==='published_reference')
        row(body,'Reference quota headroom',percent.format(remaining));
      else row(body,'Quota headroom',phoneT('Unknown'));
      if(name!==selectionName(selection.current)&&candidate?.certified===true){
        const factorLabels={quota:'Quota',forecast:'Forecast',latency:'Latency',stability:'Stability',transfer_cost:'Transfer cost'};
        const factors=values=>Array.isArray(values)?Object.keys(factorLabels).filter(k=>values.includes(k)).map(k=>phoneT(factorLabels[k])):null;
        const available=factors(candidate.availableFactors),used=factors(Number.isFinite(candidate.score)?candidate.compared:[]);
        if(available!==null){
          row(body,'Comparable evidence available',available.length?available.join(' · '):phoneT('None'));
          const missing=Object.keys(factorLabels).filter(k=>!candidate.availableFactors.includes(k)).map(k=>phoneT(factorLabels[k]));
          if(missing.length)row(body,'Missing comparison evidence',missing.join(' · '));
        }
        if(used!==null&&available!==null&&used.every(v=>available.includes(v)))
          row(body,'Factors used in ranking',used.length?used.join(' · '):phoneT('None'));
      }
      const observed=candidate?.probeEvidence;
      if(observed&&Number.isSafeInteger(observed.samples)&&observed.samples>=3&&observed.samples<=24&&
        hasDate(observed.observedAt)&&observed.observedAt<=now&&now-observed.observedAt<7200000){
        row(body,'Comparable recent checks',integerCount(observed.samples));
        if(hasNumber(observed.latencyMs)&&observed.latencyMs<=120000)row(body,'Median paired check latency',duration(observed.latencyMs));
        if(Number.isFinite(observed.successFraction)&&observed.successFraction>=0&&observed.successFraction<=1)
          row(body,'Recent check success',percent.format(observed.successFraction));
        row(body,'Sample time',timestamp(observed.observedAt));
      }else note(body,'Comparable performance evidence not yet available.');
    }
    note(panel,'Ranking is advisory. A transfer still requires verified ownership, synchronization and durability.');
    note(panel,'Reconsideration is not a scheduled transfer.');
    note(panel,'Automatic selection policy is currently read-only.');
  }

  if(resilience){
    const topology=section('Cloud topology','topology',label(resilience.mode),readiness);
    const modes={normal:'Normal',degraded:'Degraded',blocked:'Blocked',read_only:'Read only',emergency:'Emergency'};
    const witnessStates={verified:'Verified',uncertain:'Ownership uncertain',pending:'Pending'};
    const mode=Object.hasOwn(modes,resilience.mode)?phoneT(modes[resilience.mode]):phoneT('Unknown');
    const witness=Object.hasOwn(witnessStates,resilience.witness)
      ?phoneT(witnessStates[resilience.witness]):phoneT('Unknown');
    const safety=sysEl('div','cloud-topology-status'+(resilience.mode!=='normal'?' cloud-topology-warning':''));
    safety.setAttribute('role','status');
    row(safety,'Resilience mode',mode);
    row(safety,'Ownership witness',witness);
    const fences=resilience.fences;
    if(Number.isSafeInteger(fences?.verified)&&fences.verified>=0&&
      Number.isSafeInteger(fences.total)&&fences.total>0&&fences.verified<=fences.total){
      row(safety,'Verified write fences',count(fences.verified)+' / '+count(fences.total));
    }else{
      row(safety,'Verified write fences',phoneT('Coverage unavailable'));
    }
    if(resilience.witness!=='verified'){
      note(safety,'Automatic failover requires confirmed writer ownership.');
    }
    if(resilience.mode!=='normal'){
      note(safety,'Some functions may be unavailable until safe ownership and database access are restored.');
      note(safety,'Already authenticated owner phones may still use basic playback when the PC is connected, and check connection diagnostics.');
      note(safety,'New sign-ins, guest commands, sensitive settings, documents, browser and PC controls, and persistent writes require verified database access.');
    }
    topology.append(safety);

    const roles={primary:'Primary',standby:'Standby',witness:'Witness',shadow:'Read-only shadow',archive:'Archive'};
    const reasons={
      verified:'Verified',
      verification_required:'Verification required',
      shared_failure_domain:'Shares a failure domain with the witness',
      adapter_disabled:'Adapter disabled',
      quarantined:'Quarantined', stale:'Stale', syncing:'Syncing',
      quota_pressure:'Quota pressure',
      historical_checkpoint:'Verified historical checkpoint',
      writer_not_qualified:'Writer not qualified'

    };
    const adapters=(Array.isArray(resilience.adapters)?resilience.adapters:[])
      .filter(adapter=>adapter&&typeof adapter.name==='string'&&Object.hasOwn(roles,adapter.role));
    const nodes=sysEl('div','cloud-topology-nodes');
    nodes.setAttribute('role','group');
    nodes.setAttribute('aria-label',phoneT('Database roles and failover eligibility'));
    note(topology,'Only eligible synchronized standbys can take over writes. Expand a provider to see its safety evidence.');

    const seen=new Set();
    for(const [role,roleLabel] of Object.entries(roles)){
      for(const adapter of adapters.filter(item=>item.role===role)){
        const key='topology:'+role+':'+adapter.name;
        if(seen.has(key))continue;
        seen.add(key);
        // Writer ownership and the standby's freshness are separate facts.
        const ownerVerified=role==='primary'&&adapter.name===data.primary&&resilience.witness==='verified'&&
          resilience.database==='verified'&&['normal','degraded'].includes(resilience.mode);
        const eligible=role==='primary'?ownerVerified:role==='standby'&&readiness&&
          adapter.name===replication?.target&&adapter.eligible===true;
        const body=details(nodes,key,adapter.name,phoneT(roleLabel),role==='primary'&&eligible);
        body.parentElement.firstElementChild.setAttribute('aria-label',[adapter.name,phoneT(roleLabel),
          phoneT(role==='primary'?(eligible?'Verified':'Unverified'):(eligible?'Eligible':'Ineligible'))].join(' · '));

        if(role==='standby')row(body,'Failover eligibility',phoneT(eligible?'Eligible':'Ineligible'));
        if(role==='primary')row(body,'Writer ownership',phoneT(eligible?'Verified':'Unverified'));
        if(role==='standby'){
          // Only supplement a standby with the exact matching checkpoint;
          // other adapters must never inherit the active pair's proof.
          const checkpoint=adapter.checkpoint&&typeof adapter.checkpoint==='object'?adapter.checkpoint:
            adapter.name===replication?.target?replication:null;
          if(checkpoint){
            row(body,'Replication epoch',sequence(checkpoint.epoch));
            row(body,'Replication cursor',sequence(checkpoint.cursor));
            checkpointTiming(body,checkpoint);
            replicationAge(body,checkpoint);
            row(body,'Tables in scope',integerCount(Array.isArray(checkpoint.tables)?checkpoint.tables.length:checkpoint.tables));
          }else note(body,'No verified checkpoint is available for this adapter.');
        }
        if(role==='archive'||role==='witness')note(body,'Not eligible to become the primary database.');
        if(role==='shadow'){
          row(body,'Failover eligibility',phoneT('Ineligible'));
          note(body,'A verified shadow is a data copy, not an authorized writer.');
        }

        if(Object.hasOwn(reasons,adapter.reason)&&!(ownerVerified&&adapter.reason==='verification_required'))note(body,reasons[adapter.reason]);
        if(providers.some(provider=>provider.name===adapter.name)){
          const actions=sysEl('div','ops-actions cloud-actions');
          opsButton(actions,'Provider details',()=>{
            openCloudCard('provider:'+adapter.name);
          });
          body.append(actions);
        }
      }
    }
    if(seen.size)topology.append(nodes);
    else note(topology,'Adapter topology is unavailable.');

    const queue=details(topology,'topology:queue',phoneT('Emergency queue'),
      phoneT(resilience.queue?.enabled===true?'Enabled':resilience.queue?.enabled===false?'Disabled':'Unknown'),
      resilience.queue?.enabled===true);
    if(resilience.queue?.enabled===true){
      // Legacy pending is not a durability acknowledgment.
      row(queue,'Durably queued',integerCount(resilience.queue.durable));
      row(queue,'Pending confirmation',integerCount(resilience.queue.pending));
      row(queue,'Requires conflict resolution',integerCount(resilience.queue.conflicts));
      row(queue,'Replayed operations',integerCount(resilience.queue.replayed));
      if(Number.isSafeInteger(resilience.queue.capacity)&&resilience.queue.capacity>0){
        row(queue,'Queue capacity',integerCount(resilience.queue.capacity));
        if(Number.isSafeInteger(resilience.queue.durable)&&resilience.queue.durable>=0)
          bar(queue,resilience.queue.durable,resilience.queue.capacity,phoneT('Queue capacity'));
      }
      if(hasDate(resilience.queue.lastReplayAt))row(queue,'Last replay',timestamp(resilience.queue.lastReplayAt));
    }else if(resilience.queue?.enabled===false){
      note(queue,'Emergency operations are currently unavailable.');
    }else note(queue,'Emergency queue status is unavailable.');
    if(resilience.journal?.mode==='staged'&&resilience.journal.active===false)note(queue,'The independent durable write journal is not active in production.');
    if(resilience.queue?.reason==='durability_unverified')
      note(queue,'Emergency queue durability is not verified; operations are not acknowledged as durably queued.');

    const design=resilience.coordinationDesign;
    // Only the explicitly versioned, topology-only model is recognized. Do not
    // render arbitrary supplier strings, live health, or a quorum certificate.
    const modelVoters=['Cloudflare','Supabase','Turso'],modelGroups=['Cloudflare','Supabase group'];
    const exactSet=(xs,allowed)=>Array.isArray(xs)&&xs.length===allowed.length&&new Set(xs).size===allowed.length&&[...xs].every(x=>allowed.includes(x));
    const supplierDesign=design?.model==='isolated-logical-voter-supplier-correlation-v1'&&
      exactSet(design.logicalVoters,modelVoters)&&exactSet(design.knownSupplierGroups,modelGroups)&&
      design.logicalRequired===2&&design.supplierIndependenceVerified===false&&
      design.toleratesAnySingleKnownSupplierOutage===false&&design.productionEligible===false&&
      design.supplierGroupFor&&Object.keys(design.supplierGroupFor).length===modelVoters.length&&
      design.supplierGroupFor.Cloudflare==='Cloudflare'&&design.supplierGroupFor.Supabase==='Supabase group'&&
      design.supplierGroupFor.Turso==='Supabase group';
    const advanced=resilience.providerValidation||resilience.shadow||supplierDesign?section('Advanced provider verification','advanced',phoneT('Safety evidence')):topology;
    if(supplierDesign){
      const body=details(advanced,'topology:supplier-design',phoneT('Coordination supplier groups'),phoneT('Design only'),false);
      note(body,'This is an isolated coordination model, not active production ownership or current provider health.');
      row(body,'Modeled logical voters',integerCount(design.logicalVoters.length));
      row(body,'Known supplier groups',integerCount(design.knownSupplierGroups.length));
      row(body,'Modeled votes required',integerCount(design.logicalRequired));
      for(const group of design.knownSupplierGroups)row(body,group,design.logicalVoters.filter(v=>design.supplierGroupFor[v]===group).join(', '));
      row(body,'Supplier independence',phoneT('Unverified'));
      row(body,'Tolerates any single supplier outage',phoneT('No'));
      note(body,'Supabase and Turso share a supplier group. This does not prove their infrastructure is identical or that different supplier groups are independent.');
    }
    const validation=resilience.providerValidation?.Turso;
    if(validation&&typeof validation==='object'){
      const body=details(advanced,'topology:turso-validation',phoneT('Turso transaction validation'),label(validation.status),validation.status==='verified');
      note(body,'Synthetic provider validation is not permission to become the primary database.');
      row(body,'Last verification',timestamp(validation.checkedAt));
      row(body,'Failover eligibility',phoneT('Ineligible'));
      if(validation.reason)row(body,'Phase',label(validation.reason));
      if(Number.isSafeInteger(validation.batches))row(body,'Validation requests',integerCount(validation.batches));
      for(const [key,title] of Object.entries({i64:'Exact integer storage',rollback:'Transaction rollback',cas:'Atomic compare and swap',freshReadback:'Fresh readback'})){
        if(typeof validation.checks?.[key]==='boolean')row(body,title,phoneT(validation.checks[key]?'Verified':'Unverified'));
      }
      if(typeof validation.cleanup==='string')row(body,'Validation cleanup',label(validation.cleanup));
      const pre=validation.isolatedPreflight;
      if(pre&&typeof pre==='object'){
        const card=sysEl('div','cloud-usage');
        card.append(sysEl('h5','',phoneT('Isolated application preflight')));
        row(card,'Status',label(pre.status));
        row(card,'Last verification',timestamp(pre.checkedAt));
        if(typeof pre.reason==='string')row(card,'Reason',label(pre.reason));
        const plan=pre.plan==='free'&&pre.planEvidence&&pre.planEvidence.verified!==true?'unknown':pre.plan;
        row(card,'Billing plan evidence',label(['free','non_free_or_unknown','unknown'].includes(plan)?plan:'unknown'));
        row(card,'Overages policy',label(['disabled','enabled','unknown'].includes(pre.overages)?pre.overages:'unknown'));
        if(pre.accessEvidence&&typeof pre.accessEvidence==='object'){
          const access=pre.accessEvidence;
          const accessLabel=value=>label(['allowed','blocked','unknown'].includes(value)?value:'unknown');
          row(card,'Organization read access',accessLabel(access.reads));
          row(card,'Organization write access',accessLabel(access.writes));
          row(card,'Organization management',label(['direct','external','unknown'].includes(access.management)?access.management:'unknown'));
          note(card,'Organization access settings are metadata, not verified runtime access.');
        }
        if(pre.planEvidence&&typeof pre.planEvidence==='object'){
          const evidence=pre.planEvidence;
          const statusLabel=value=>label(['available','denied','not_found','rate_limited','conflict','unknown'].includes(value)?value:'unknown');
          row(card,'Plan catalog metadata',statusLabel(evidence.catalogStatus));
          row(card,'Current subscription metadata',statusLabel(evidence.subscriptionStatus));
          row(card,'Free subscription evidence',phoneT(evidence.verified===true?'Verified':evidence.verified===false?'Unverified':'Unknown'));
          const checks=['billing_endpoint_unconfirmed','billing_catalog_shape','billing_subscription_plan','billing_subscription_overages',
            'billing_subscription_timeline','billing_catalog_identity','billing_catalog_price','billing_catalog_quota','billing_verified'];
          if(evidence.check!==undefined)row(card,'Billing verification detail',label(checks.includes(evidence.check)?evidence.check:'unknown'));
          if(evidence.timelineEvidence!==undefined){
            const timeline={explicit_agreement:'Explicit agreement',not_applicable:'Not applicable',one_unspecified:'One unspecified',
              invalid:'Invalid billing cycle',conflict:'Conflicting billing cycles'};
            row(card,'Billing cycle evidence',phoneT(Object.hasOwn(timeline,evidence.timelineEvidence)?timeline[evidence.timelineEvidence]:'Unknown'));
          }
          note(card,'Matching catalog and subscription evidence does not reserve quota or authorize production writes.');
        }

        row(card,'Visible databases',integerCount(pre.visibleDatabases));
        const tri=value=>phoneT(value===true?'Verified':value===false?'Unverified':'Unknown');
        row(card,'Account scope',tri(pre.accountScopeVerified));
        row(card,'Existing live group verified',tri(pre.liveGroupVerified));
        if(pre.groupEvidence&&typeof pre.groupEvidence==='object'){
          const evidence=pre.groupEvidence;
          const known=['available','denied','not_found','rate_limited','conflict','unknown'];
          const checked=value=>label(known.includes(value)?value:'unknown');
          row(card,'Database identity metadata',checked(evidence.databaseStatus));
          row(card,'Existing group metadata',checked(evidence.groupStatus));
          if(evidence.inventoryStatus!==undefined)row(card,'Group inventory metadata',checked(evidence.inventoryStatus));
          row(card,'Billing cycle group count',integerCount(evidence.accountGroups));
          row(card,'Billing cycle location count',integerCount(evidence.accountLocations));
          if(evidence.inventoryGroups!==undefined)row(card,'Verified inventory groups',integerCount(evidence.inventoryGroups));
          if(evidence.inventoryLocations!==undefined)row(card,'Verified inventory locations',integerCount(evidence.inventoryLocations));
          if(evidence.inventoryAgreement&&typeof evidence.inventoryAgreement==='object'){
            for(const [key,title] of [['groupCount','Billing group count compatibility'],['locationCount','Billing location count compatibility'],
              ['selectedName','Selected group name agreement'],['selectedUuid','Selected group identity agreement'],['selectedLocations','Selected group region agreement'],['databaseMembership','Database group membership agreement']])
              row(card,title,tri(evidence.inventoryAgreement[key]));
          }
          row(card,'Selected group locations',integerCount(evidence.selectedLocations));
          const allowed=['unconfirmed','group_endpoint_unconfirmed','database_metadata_invalid','database_identity_mismatch',
            'group_name_mismatch','group_uuid_invalid','group_locations_invalid','selected_group_multi_location',
            'group_usage_count_invalid','group_plan_quota_exceeded','group_inventory_unconfirmed',
            'group_inventory_ambiguous','group_inventory_usage_mismatch','group_verified'];
          if(evidence.check!==undefined)row(card,'Group verification detail',label(allowed.includes(evidence.check)?evidence.check:'unknown'));
        }
        if(pre.existingConfiguration&&typeof pre.existingConfiguration==='object'){
          const c=pre.existingConfiguration;
          row(card,'Existing database configuration',label(c.endpointStatus));
          for(const [key,title] of [['sizeSyntax','Size limit format'],['allowAttach','Database attachment setting'],['blockReads','Read block setting'],['blockWrites','Write block setting'],['deleteProtection','Delete protection setting']])
            row(card,title,label(['bytes','numeric_bytes','units','null','absent','invalid','true','false'].includes(c[key])?c[key]:'unknown'));
          note(card,'Existing database configuration is read-only evidence, not the configuration of a new test database.');
        }
        row(card,'Isolated test prerequisites',tri(pre.readyForIsolatedCheck));
        if(pre.usage&&typeof pre.usage==='object'){
          for(const [keys,title] of [[['databases','databases'],'Database count'],[['rowsRead','rows_read'],'Rows read'],[['rowsWritten','rows_written'],'Rows written'],[['storageBytes','storage_bytes'],'Storage bytes'],[['bytesSynced','bytes_synced'],'Bytes synchronized']]){
            const value=pre.usage[keys[0]]??pre.usage[keys[1]];
            row(card,title,integerCount(value));
          }
          note(card,'Visible usage and billing evidence are not reserved capacity.');
        }
        note(card,'This preflight does not authorize production writer promotion.');
        body.append(card);
      }
      const application=validation.isolatedApplication;
      if(application&&typeof application==='object'){
        const card=sysEl('div','cloud-usage');
        card.append(sysEl('h5','',phoneT('Isolated synthetic application test')));
        row(card,'Status',label(application.status));
        row(card,'Last verification',timestamp(application.checkedAt));
        if(typeof application.reason==='string')row(card,'Reason',label(application.reason));
        if(Number.isSafeInteger(application.batches))row(card,'Validation requests',integerCount(application.batches));
        if(Number.isSafeInteger(application.tables)||Array.isArray(application.tables))
          row(card,'Tables in scope',integerCount(Array.isArray(application.tables)?application.tables.length:application.tables));
        if(typeof application.cleanup==='string')row(card,'Validation cleanup',label(application.cleanup));
        if(application.candidateConfiguration&&typeof application.candidateConfiguration==='object'){
          const c=application.candidateConfiguration;
          row(card,'Candidate configuration',label(c.endpointStatus));
          row(card,'Size limit verification',label(['within','exceeds','unconfirmed'].includes(c.sizeWithinTestLimit)?c.sizeWithinTestLimit:'unknown'));
          for(const [key,title] of [['sizeSyntax','Size limit format'],['allowAttach','Database attachment setting'],['blockReads','Read block setting'],['blockWrites','Write block setting'],['deleteProtection','Delete protection setting']])
            row(card,title,label(['bytes','numeric_bytes','units','null','absent','invalid','true','false'].includes(c[key])?c[key]:'unknown'));
        }
        const repair=application.configurationRepair;
        if(repair&&typeof repair==='object'&&!Array.isArray(repair)){
          const stages={not_needed:'No repair needed',ineligible_initial:'Initial configuration not eligible for repair',
            pre_patch_identity_unconfirmed:'Identity before repair unconfirmed',patch_unconfirmed:'Repair request unconfirmed',
            post_patch_identity_unconfirmed:'Identity after repair unconfirmed',readback_unconfirmed:'Repair readback unconfirmed',
            verified:'Repair readback verified'};
          row(card,'Configuration repair stage',phoneT(typeof repair.stage==='string'&&Object.hasOwn(stages,repair.stage)?stages[repair.stage]:'Unknown'));
          if(Object.hasOwn(repair,'patchStatus'))row(card,'Repair request',label(['available','denied','not_found','conflict','rate_limited','unknown'].includes(repair.patchStatus)?repair.patchStatus:'unknown'));
          if(repair.initial&&typeof repair.initial==='object'){
            row(card,'Initial size limit format',label(['bytes','numeric_bytes','units','null','absent','invalid'].includes(repair.initial.sizeSyntax)?repair.initial.sizeSyntax:'unknown'));
            row(card,'Initial attachment setting',label(['absent','false','true','null','invalid'].includes(repair.initial.allowAttach)?repair.initial.allowAttach:'unknown'));
          }
        }
        for(const [key,title] of Object.entries({schema:'Schema creation',roundTrip:'Table round-trip',rollback:'Transaction rollback',
          paired:'Paired-device data',calendar:'Calendar data',layout:'Layout data',aiShare:'Document sharing data',backup:'Backup data',
          listening:'Listening history data',cleanup:'Synthetic record cleanup'})){
          if(typeof application.checks?.[key]==='boolean')row(card,title,phoneT(application.checks[key]?'Verified':'Unverified'));
        }

        row(card,'Failover eligibility',phoneT('Ineligible'));
        note(card,'Synthetic application results are not evidence that production writes or promotion are safe.');
        body.append(card);
      }

    }
    const d1Validation=resilience.providerValidation?.D1??resilience.providerValidation?.['Cloudflare D1'];
    if(d1Validation&&typeof d1Validation==='object'){
      const body=details(advanced,'topology:d1-validation',phoneT('Cloudflare D1 capability preflight'),label(d1Validation.status),false);
      note(body,'Synthetic provider validation is not permission to become the primary database.');
      row(body,'Failover eligibility',phoneT('Ineligible'));
      row(body,'Last verification',timestamp(d1Validation.checkedAt));
      if(d1Validation.reason)row(body,'Phase',label(d1Validation.reason));
      if(d1Validation.token)row(body,'Token status',label(d1Validation.token.status));
      note(body,'Metadata checks are read-only. No database write, Worker deployment or promotion is verified.');
      if(d1Validation.plan)row(body,'Billing plan evidence',label(d1Validation.plan));
      if(d1Validation.token?.type)row(body,'Token type',label(d1Validation.token.type));

      if(d1Validation.policy)row(body,'Policy visibility',label(d1Validation.policy.status));
      if(d1Validation.billing){
        row(body,'Billing metadata',label(d1Validation.billing.status));
        if(['analytics','primary'].includes(d1Validation.billing.credentialSource))
          row(body,'Billing read credential source',phoneT(d1Validation.billing.credentialSource==='analytics'?'Analytics credential':'Primary credential'));
        if(d1Validation.billing.primaryStatus)row(body,'Primary credential billing read',label(d1Validation.billing.primaryStatus));
        if(d1Validation.billing.analyticsStatus)row(body,'Analytics credential billing read',label(d1Validation.billing.analyticsStatus));
        note(body,'Billing credential checks are read-only evidence, not authorization to deploy.');

        row(body,'Workers subscription evidence',label(d1Validation.billing.workersEvidence));
        row(body,'Visible billing inventory complete',phoneT(d1Validation.billing.completeVisibleInventory===true?'Yes':d1Validation.billing.completeVisibleInventory===false?'No':'Unknown'));
        note(body,'Visible subscriptions are evidence only, not a guarantee of free deployment.');
      }
      if(d1Validation.deploymentPolicy){
        row(body,'Deployment policy declaration',label(d1Validation.deploymentPolicy.status));
        row(body,'Effective deployment permission',phoneT(d1Validation.deploymentPolicy.effectiveVerified===true?'Verified':d1Validation.deploymentPolicy.effectiveVerified===false?'Unverified':'Unknown'));
      }
      if(d1Validation.namespace){
        row(body,'Candidate database namespace',label(d1Validation.namespace.status));
        row(body,'Namespace isolation',phoneT(d1Validation.namespace.isolatedVerified===true?'Verified':d1Validation.namespace.isolatedVerified===false?'Unverified':'Unknown'));
        const size=d1Validation.namespace.candidateStorageBytes;
        row(body,'Candidate database storage bytes',Number.isSafeInteger(size)&&size>=0?integerCount(size):phoneT('Unknown'));
      }

      if(d1Validation.d1){
        row(body,'D1 inventory',label(d1Validation.d1.status));
        row(body,'Visible databases',Number.isSafeInteger(d1Validation.d1.visibleCount)&&d1Validation.d1.visibleCount>=0?integerCount(d1Validation.d1.visibleCount):phoneT('Unknown'));
        if(Number.isSafeInteger(d1Validation.d1.visibleStorageBytes)&&d1Validation.d1.visibleStorageBytes>=0)
          row(body,'Visible database storage bytes',integerCount(d1Validation.d1.visibleStorageBytes));
        else row(body,'Visible database storage bytes',phoneT('Unknown'));
        if(d1Validation.d1.completeVisibleInventory===false)note(body,'Inventory access is incomplete or unverified.');
        else if(d1Validation.d1.completeVisibleInventory===true)note(body,'Visible inventory is complete; account-wide inventory may still be permission-filtered.');
      }
      if(d1Validation.workers){
        row(body,'Worker inventory',label(d1Validation.workers.status));
        row(body,'Visible Workers',Number.isSafeInteger(d1Validation.workers.visibleCount)&&d1Validation.workers.visibleCount>=0?integerCount(d1Validation.workers.visibleCount):phoneT('Unknown'));
        if(d1Validation.workers.countSource)row(body,'Count source',label(d1Validation.workers.countSource));
      }
      if(d1Validation.capacityStatus)row(body,'Capacity assessment',label(d1Validation.capacityStatus));
      if(d1Validation.workerAnalytics)row(body,'Worker analytics',label(d1Validation.workerAnalytics));
      if(d1Validation.dailyStatus){
        row(body,'Daily quota assessment',label(d1Validation.dailyStatus));
        note(body,'Sampled usage is not reserved emergency capacity.');
      }

      for(const [key,title] of Object.entries({rowsRead:'D1 rows read',rowsWritten:'D1 rows written',workerRequests:'Worker requests'})){
        const sample=d1Validation.usage?.[key];
        if(sample?.source==='provider'&&hasNumber(sample.used)){
          row(body,title,count(sample.used)+(sample.estimated===true?' · '+phoneT('Estimated usage'):''));
          row(body,'Sample time',timestamp(sample.checkedAt));
        }else row(body,title,phoneT('Unknown'));
      }
      if(d1Validation.deployReady===false)note(body,'Metadata checks do not establish deployment permission or a verified billing plan.');

      if(Number.isSafeInteger(d1Validation.batches))row(body,'Validation requests',integerCount(d1Validation.batches));
      for(const [key,title] of Object.entries({i64:'Exact integer storage',rollback:'Transaction rollback',cas:'Atomic compare and swap',freshReadback:'Fresh readback',atomicBatch:'Atomic batch',binding:'Worker binding',strongRead:'Strong read'})){
        if(typeof d1Validation.checks?.[key]==='boolean')row(body,title,phoneT(d1Validation.checks[key]?'Verified':'Unverified'));
      }
      if(typeof d1Validation.cleanup==='string')row(body,'Validation cleanup',label(d1Validation.cleanup));
    }
    const redisValidation=resilience.providerValidation?.Redis;
    if(redisValidation&&typeof redisValidation==='object'){
      const body=details(advanced,'topology:redis-validation',phoneT('Redis queue validation'),label(redisValidation.status),false);
      note(body,'Redis capability does not establish durable emergency acknowledgement.');
      row(body,'Last verification',timestamp(redisValidation.checkedAt));
      const reasons=['management_credentials_missing','database_identity_missing','resource_mismatch','free_plan_not_verified','plan_missing','eviction_not_disabled','eviction_metadata_missing','single_region_not_verified','database_not_active','auto_upgrade_not_disabled','quota_unavailable','command_reserve','storage_reserve','management_denied','management_rate_limited','management_resource_missing','management_unavailable','metadata_unavailable','data_token_missing','local_budget_missing','local_budget_pressure','local_budget_unverified','local_command_reserve','not_requested'];
      const outerReason=reasons.includes(redisValidation.reason)?redisValidation.reason:redisValidation.status==='not_requested'?'not_requested':null;
      if(outerReason)row(body,'Queue validation restriction',label(outerReason));
      if(outerReason==='not_requested')note(body,'No durable queue validation was requested; cache connectivity is separate.');
      if(outerReason==='eviction_not_disabled'&&redisValidation.metadata?.reason!=='eviction_not_disabled')note(body,'The provider can evict queue records; durable acknowledgements remain disabled.');
      if(redisValidation.metadata){
        row(body,'Provider configuration',phoneT(redisValidation.metadata.metadataVerified===true?'Verified':'Unverified'));
        row(body,'Queue quota verification',phoneT(redisValidation.metadata.quotaVerified===true?'Verified':'Unverified'));
        if(redisValidation.metadata.reason){
          row(body,'Phase',label(redisValidation.metadata.reason));
          if(redisValidation.metadata.reason==='eviction_not_disabled')note(body,'The provider can evict queue records; durable acknowledgements remain disabled.');
        }
        for(const [key,title] of Object.entries({free:'Free plan confirmed',evictionDisabled:'Eviction disabled',singleRegion:'Single region',active:'Active',autoUpgradeDisabled:'Automatic paid upgrade disabled',providerReportsStrongConsistency:'Provider reports strong consistency'})){
          if(typeof redisValidation.metadata[key]==='boolean')row(body,title,phoneT(redisValidation.metadata[key]?'Yes':'No'));
        }
        if(hasNumber(redisValidation.metadata.commandsRemaining))row(body,'Remaining commands',count(redisValidation.metadata.commandsRemaining));
        if(hasNumber(redisValidation.metadata.storageRemainingBytes))row(body,'Remaining storage bytes',count(redisValidation.metadata.storageRemainingBytes));

      }
      row(body,'Durable queue confirmed',phoneT(redisValidation.durable===true?'Verified':redisValidation.durable===false?'Unverified':'Unknown'));
      if(Number.isSafeInteger(redisValidation.commands))row(body,'Commands executed',integerCount(redisValidation.commands));
      if(Number.isSafeInteger(redisValidation.estimatedMaxBillableCommands))row(body,'Validation command budget',integerCount(redisValidation.estimatedMaxBillableCommands));
      if(typeof redisValidation.cleanup==='string')row(body,'Validation cleanup',label(redisValidation.cleanup));
    }
    const shadow=resilience.shadow;
    if(shadow&&typeof shadow==='object'){
      const historical=shadow.phase==='verified'&&(shadow.sourceAdvanced===true||shadow.reason==='source_advanced');
      const body=details(advanced,'topology:shadow',phoneT('Portable shadow copy'),
        historical?phoneT('Verified historical'):label(shadow.phase),shadow.phase==='verified'&&shadow.stale===false&&!historical);
      row(body,'Provider',shadow.provider==='turso'?'Turso':typeof shadow.provider==='string'?shadow.provider:'—');
      row(body,'Failover eligibility',phoneT('Ineligible'));
      note(body,'A verified shadow is a data copy, not an authorized writer.');
      row(body,'Automatic initialization',phoneT(shadow.automaticBootstrap===true?'Enabled':shadow.automaticBootstrap===false?'Disabled':'Unknown'));
      if(shadow.automaticBootstrap===true)note(body,'Deployment authorization permits automatic initialization only after quota and safety checks. Writer promotion remains disabled.');
      if(hasDate(shadow.lastAttempt))row(body,'Last synchronization attempt',timestamp(shadow.lastAttempt));
      const advisory=shadow.advisory;
      const advisoryLabels={disabled:'Synchronization disabled',adapter_unavailable:'Adapter unavailable',stopped:'Maintenance stopped',authority_unverified:'Current write authority is not verified',primary_replication_blocked:'Primary replication is not ready',shadow_running:'Shadow synchronization running',turso_validation_running:'Turso verification running',turso_validation_unverified:'Turso verification not confirmed',archive_priority:'Archive maintenance has priority',backup_priority:'Backup maintenance has priority',application_validation_priority:'Application verification has priority',maintenance_priority:'Other maintenance has priority',witness_reserve_unconfirmed:'Witness row-budget reserve unconfirmed',target_budget_reserved:'Target request safety reserve',source_not_sealed:'Waiting for a sealed checkpoint',cooldown:'Waiting for retry window',owner_initialization_required:'Owner initialization is required',awaiting_first_attempt:'Waiting for the first attempt',awaiting_scheduler:'Waiting for scheduled maintenance',evidence_unavailable:'Synchronization evidence unavailable'};
      if(advisory&&Object.hasOwn(advisoryLabels,advisory.state)){
        row(body,'Synchronization gate',phoneT(advisoryLabels[advisory.state]));
        if(hasDate(advisory.observedAt))row(body,'Gate observed at',timestamp(advisory.observedAt));
        if(advisory.neverAttempted===true)note(body,'No synchronization attempt has been recorded. A historical archive is not a current shadow copy.');
        if(hasDate(advisory.retryNotBefore))row(body,'Earliest retry time',timestamp(advisory.retryNotBefore));
        note(body,'The gate is an observation, not a schedule or a guarantee that the next attempt will run.');
      }else if(shadow.phase==='pending'&&!hasDate(shadow.lastAttempt))note(body,'No synchronization attempt is reported; the current shadow copy is unverified.');
      if(shadow.progress&&typeof shadow.progress==='object'&&Object.keys(shadow.progress).length){
        const progress=shadow.progress;
        const card=sysEl('div','cloud-usage cloud-shadow-progress');
        card.append(sysEl('h5','',phoneT('Shadow synchronization progress')));
        if(typeof progress.phase==='string')row(card,'Phase',label(progress.phase));
        for(const [key,title] of Object.entries({batches:'Completed batches',inserted:'Rows staged for insertion',removed:'Rows staged for removal',tables:'Tables in scope'}))
          if(Number.isSafeInteger(progress[key])&&progress[key]>=0)row(card,title,integerCount(progress[key]));
        note(card,'Progress counts are not a verified checkpoint or a percentage complete.');
        body.append(card);
      }

      if(shadow.attemptMetrics){
        if(Number.isSafeInteger(shadow.attemptMetrics.targetBatches))row(body,'Target batch requests',integerCount(shadow.attemptMetrics.targetBatches));
        if(Number.isSafeInteger(shadow.attemptMetrics.sourcePages))row(body,'Source inventory pages',integerCount(shadow.attemptMetrics.sourcePages));
      }
      if(shadow.phase==='disabled')note(body,'Portable shadow synchronization is disabled by deployment configuration.');
      if(shadow.reason)row(body,'Phase',label(shadow.reason));
      if(['quota_reserved','source_page_limit','target_batch_limit'].includes(shadow.reason)&&shadow.attemptMetrics){
        note(body,'The relay protects its finite synchronization request budget. This status alone does not mean the provider quota is exhausted.');
        note(body,'PostgreSQL source inventory pages and Turso target batch requests have separate bounded budgets.');
        if(shadow.reason==='source_page_limit')note(body,'The source inventory page limit was reached; the target provider quota may still be available.');
        if(shadow.reason==='target_batch_limit')note(body,'The target batch request limit was reached; the source page budget is separate.');
      }

      if(shadow.sourceAdvanced===true||shadow.reason==='source_advanced')
        note(body,'This immutable historical checkpoint was verified, but the source has advanced. It is not a current standby or eligible writer.');

      if(shadow.checkpoint){
        row(body,'Replication epoch',sequence(shadow.checkpoint.epoch));
        row(body,'Replication cursor',sequence(shadow.checkpoint.cursor));
        row(body,'Tables in scope',integerCount(shadow.checkpoint.tables));
        row(body,'Shadow rows',integerCount(shadow.checkpoint.rows));
        checkpointTiming(body,{verifiedAt:shadow.lastVerified});
        if(shadow.stale===true||shadow.sourceAdvanced===true||shadow.reason==='source_advanced')note(body,'This shadow is behind the current writer checkpoint.');
        else if(shadow.stale!==false)note(body,'Current checkpoint freshness is unconfirmed.');
      }
      if(hasDate(shadow.nextCheck))row(body,'Next scheduled check',timestamp(shadow.nextCheck));
      if(shadow.enabled===true&&shadow.automaticBootstrap!==true&&shadow.phase==='unprovisioned'&&resilience.mode==='normal'){
        const actions=sysEl('div','ops-actions cloud-actions');
        opsButton(actions,'Initialize shadow copy',()=>{
          if(confirm(phoneT('Create a read-only shadow copy in this provider? The existing primary and user data will not be changed.')))
            systemRequest(false,'shadow_initialize',true);
        });
        body.append(actions);
      }
    }
    const recovery=resilience.recovery;
    if(recovery&&typeof recovery==='object'){
      const body=details(topology,'topology:recovery',phoneT('Recovery progress'),label(recovery.state));
      if(typeof recovery.provider==='string')row(body,'Provider',recovery.provider);
      if(typeof recovery.phase==='string')row(body,'Phase',label(recovery.phase));
      if(Number.isSafeInteger(recovery.completed)&&recovery.completed>=0&&
         Number.isSafeInteger(recovery.total)&&recovery.total>0&&recovery.completed<=recovery.total){
        row(body,'Recovery progress',integerCount(recovery.completed)+' / '+integerCount(recovery.total));
        bar(body,recovery.completed,recovery.total,phoneT('Recovery progress'));
      }
      if(hasDate(recovery.updatedAt))row(body,'Last refreshed',timestamp(recovery.updatedAt));
    }
  }else{
    note(section('Cloud topology','topology',phoneT('Unknown')),'Detailed topology is unavailable on this relay version.');
  }

  if(replication){
    const body=details(replicaSection,'replication',phoneT('Replication details'),replicationLabel(replication.state),readiness);
    row(body,postgresPair?'PostgreSQL failover readiness':'Failover readiness',phoneT(readiness?'Ready':'Not ready'));
    row(body,'Replication epoch',sequence(replication.epoch));
    row(body,'Replication cursor',sequence(replication.cursor));
    row(body,'Pending database operations',integerCount(replication.pendingOps));
    checkpointTiming(body,replication);
    if(replication.reason)note(body,label(replication.reason));
    note(body,'Automatic failover requires a verified, synchronized replica.');
  }

  const preparation=data.migrationPreparation;
  if(preparation&&preparation.productionEligible===false){
    const statuses={waiting_for_verified_pair:'Waiting for verified database pair',pair_verified:'Read-only pair verified',pair_historical:'Historical pair verification',pair_unconfirmed:'Pair verification unconfirmed'};
    if(Object.hasOwn(statuses,preparation.status)){
      const panel=details(replicaSection,'migration-preparation',phoneT('Independent authority preparation'),phoneT(statuses[preparation.status]),false);
      if(hasDate(preparation.checkedAt))row(panel,'Last checked',timestamp(preparation.checkedAt));
      if(Number.isSafeInteger(preparation.tables)&&preparation.tables>0)row(panel,'Tables in scope',integerCount(preparation.tables));
      const gates={authority_unverified:'Current write authority is not verified',checkpoint_unsealed:'Waiting for a sealed checkpoint',waiting_for_activity:'Waiting for genuine application activity',provider_unavailable:'Provider connection unavailable',provider_quota_pressure:'Provider quota pressure',provider_quota_unconfirmed:'Provider quota telemetry unconfirmed',provider_reserve_unconfirmed:'Provider safety reserve unconfirmed',witness_reserve_unconfirmed:'Witness row-budget reserve unconfirmed',evidence_unavailable:'Preparation evidence unavailable',ready:'Preparation prerequisites currently observed'};
      const gate=preparation.gate;
      if(gate&&Object.hasOwn(gates,gate.state)){
        const provider=['Neon','Supabase','Cloudflare D1'].includes(gate.provider)?' · '+gate.provider:'';
        row(panel,'Preparation gate',phoneT(gates[gate.state])+provider);
      }
      if(hasDate(preparation.retryNotBefore))row(panel,'Earliest next proof attempt',timestamp(preparation.retryNotBefore));
      note(panel,'A new proof runs only after an ordinary verified checkpoint, not on a timer alone.');
      note(panel,'Read-only preparation never authorizes a new writer. Remote qualification, independent journal, legacy retirement and backup verification are still required.');
    }
  }

  if(data.coordinationInventoryAvailable===true){
    const report=data.coordinationInventory;
    const panel=details(replicaSection,'coordination-inventory',phoneT('Coordination metadata'),phoneT(report?'Read only':'On demand'),false);
    opsButton(panel,'Check coordination metadata',requestCoordinationInventory);
    note(panel,'Metadata only. Never wakes Neon, changes data or elects a writer.');
    if(report?.productionEligible===false&&report.authorityGranted===false){
      if(hasDate(report.checkedAt))row(panel,'Last checked',timestamp(report.checkedAt));
      const statusLabels={observed:'Observed',not_checked:'Not checked.',unconfirmed:'Unconfirmed'};
      const reasons={no_neon_wake:'Neon wake avoided',standby_not_probed:'Standby not probed',reserve_or_readiness_unconfirmed:'Preparation evidence unavailable',recent_activity_or_reserve_unconfirmed:'Recent activity or reserve unconfirmed',metadata_unavailable:'Coordination metadata was not confirmed.',cooldown:'Wait before checking again',owner_or_router_unavailable:'Owner access required.',owner_unavailable:'Owner access required.',native_primary_unconfirmed:'Native primary unconfirmed',readiness_changed:'Readiness changed during the check'};
      const values={absent:'Missing',present:'Present',table_present:'Present',exact_table_present:'Present',conflict:'Conflict',elevated_or_owner_member:'Elevated or owner role',no_elevated_flags_observed:'No elevated role flags observed'};
      for(const provider of ['Neon','Supabase','Cloudflare D1']){
        const p=report.providers?.[provider];if(!p||!Object.hasOwn(statusLabels,p.status))continue;
        row(panel,provider,phoneT(statusLabels[p.status]));
        if(Object.hasOwn(reasons,p.reason))note(panel,reasons[p.reason]);
        if(p.status==='observed'){
          if(Object.hasOwn(values,p.schema))row(panel,'Coordination schema',phoneT(values[p.schema]));
          if(Object.hasOwn(values,p.acceptor))row(panel,'Coordination voter table',phoneT(values[p.acceptor]));
          if(Object.hasOwn(values,p.acceptedHeadLog))row(panel,'Accepted-head log table',phoneT(values[p.acceptedHeadLog]));
          if(Object.hasOwn(values,p.runtimeRole))row(panel,'Runtime role',phoneT(values[p.runtimeRole]));
        }
      }
      note(panel,'Catalog metadata is not hosted voter qualification or production readiness.');
    }
  }

  // Relay-wide process counters are observational, not a journal, and
  // are intentionally excluded from readiness and promotion decisions.
  const observation=data.legacyRouteObservation;
  const observationKinds=[['named','Named route attempts'],['rawQuery','Raw query attempts'],['rawBatch','Raw batch attempts']];
  const validCount=n=>Number.isSafeInteger(n)&&n>=0;
  const validRoute=r=>r&&['attempts','returned','mutationUnconfirmed','otherRejected'].every(k=>validCount(r[k])&&r[k]<=r.attempts)&&
    BigInt(r.returned)+BigInt(r.mutationUnconfirmed)+BigInt(r.otherRejected)<=BigInt(r.attempts);
  if(observation?.mode==='process_local_legacy_observation'&&observation.unit==='route_attempts'&&observation.durableJournalAck===false&&observation.resetOnRestart===true&&observationKinds.every(([key])=>validRoute(observation.routes?.[key]))&&validCount(observation.distinctNamedOperations)&&validCount(observation.totalNamedOperations)&&observation.totalNamedOperations>0&&observation.distinctNamedOperations<=Math.min(observation.totalNamedOperations,observation.routes.named.attempts)){
    const panel=details(replicaSection,'legacy-route-observation',phoneT('Legacy route observations'),phoneT('Since relay start'),false);
    for(const [key,title] of observationKinds)row(panel,title,integerCount(observation.routes[key].attempts));
    row(panel,'Distinct named operations observed',integerCount(observation.distinctNamedOperations)+' / '+integerCount(observation.totalNamedOperations));
    const unconfirmed=observationKinds.reduce((n,[key])=>n+observation.routes[key].mutationUnconfirmed,0);
    if(validCount(unconfirmed))row(panel,'Unconfirmed mutations',integerCount(unconfirmed));
    note(panel,'Relay-wide observations reset after restart. Returned requests are not durable journal acknowledgements.');
  }

  // Fixed process-local native receipt response counters. These are not
  // a database inventory, an independent accepted log, or a provider probe.
  const nativeObserved=data.nativeReceiptRuntimeObservation;
  const nativeOperations=[['mark_read','Mark alerts read','סימון התראות כנקראו'],['cloud_warning','Cloud warnings','התראות ענן'],
    ['layout','Cloud layout','פריסת ענן'],['ai_share_revoke','AI share revocation','ביטול שיתוף AI']];
  const nativeCounts=['verifiedReceiptReturned','capacityNonadmittedReturned','staleNonadmittedReturned','leaseBusyNonadmittedReturned',
    'pendingOrUnavailableReturned','currentStateOnlyReturned','capabilityGrantedReturned','capabilityUnavailableReturned','otherReturned'];
  const nativeValid=r=>r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===nativeCounts.length+3&&
    ['enabled','configured','eligible'].every(k=>typeof r[k]==='boolean')&&(!r.configured||r.enabled)&&(!r.eligible||r.configured)&&
    nativeCounts.every(k=>Number.isSafeInteger(r[k])&&r[k]>=0&&r[k]<=1000000);
  const nativeText=(en,he)=>phoneLocale==='he'?he:en;
  if(nativeObserved?.format==='native_receipt_runtime_v1'&&nativeObserved.mode==='process_local_owner_observation'&&
     nativeObserved.unit==='outbound_relay_frames_accepted'&&nativeObserved.resetOnRestart===true&&
     nativeObserved.globalReceiptCapacity===512&&nativeObserved.occupancyObserved===false&&nativeObserved.uniqueOperationsObserved===false&&
     nativeObserved.independentAcceptance===false&&nativeObserved.durableJournalAck===false&&typeof nativeObserved.saturated==='boolean'&&
     nativeObserved.operations&&Object.keys(nativeObserved.operations).length===nativeOperations.length&&nativeOperations.every(([k])=>nativeValid(nativeObserved.operations[k]))){
    const panel=details(replicaSection,'native-receipt-observation',nativeText('Native write receipts · observations','קבלות כתיבה מקומיות · תצפיות'),
      nativeText('Since relay start','מאז הפעלת השרת'),false);
    row(panel,nativeText('Shared receipt capacity bound','מגבלה משותפת לקבלות'),integerCount(nativeObserved.globalReceiptCapacity)+
      ' · '+nativeText('occupancy not observed','תפוסה לא נמדדה'));
    for(const [key,en,he] of nativeOperations){
      const r=nativeObserved.operations[key],status=!r.enabled?nativeText('Disabled','מושבת'):
        !r.configured?nativeText('Enabled, not configured','מופעל, לא מוגדר'):
        r.eligible?nativeText('Configured, local gate eligible','מוגדר, כשיר לפי בדיקה מקומית'):
          nativeText('Configured, local gate unavailable','מוגדר, בדיקה מקומית לא זמינה');
      row(panel,nativeText(en,he),status);
      row(panel,nativeText('Verified receipt responses','תשובות עם קבלה מאומתת'),integerCount(r.verifiedReceiptReturned));
      row(panel,nativeText('Capacity / stale / lease busy','מכסה / בסיס ישן / נעילה תפוסה'),
        [r.capacityNonadmittedReturned,r.staleNonadmittedReturned,r.leaseBusyNonadmittedReturned].map(integerCount).join(' / '));
      row(panel,nativeText('Pending or unavailable responses','תשובות ממתינות או לא זמינות'),integerCount(r.pendingOrUnavailableReturned));
      row(panel,nativeText('Capability granted / unavailable','יכולת אושרה / לא זמינה'),
        [r.capabilityGrantedReturned,r.capabilityUnavailableReturned].map(integerCount).join(' / '));
      if(r.currentStateOnlyReturned||r.otherReturned)row(panel,nativeText('Current-state-only / other responses','תשובות מצב נוכחי בלבד / אחרות'),
        [r.currentStateOnlyReturned,r.otherReturned].map(integerCount).join(' / '));
    }
    note(panel,nativeText('Counts are outbound relay responses accepted by the socket, not unique operations or phone delivery. They reset on restart. A local eligible gate is not proof of a new durable receipt or independent journal ACK.','המונים מציגים תשובות שהתקבלו בשקע השליחה של השרת, לא פעולות ייחודיות או אישור מסירה לטלפון. הם מתאפסים באתחול. כשירות מקומית אינה הוכחה לקבלה חדשה ועמידה או לאישור יומן עצמאי.'));
    if(nativeObserved.saturated)note(panel,nativeText('A counter reached its observation limit.','אחד המונים הגיע למגבלת התצפית.'));
  }

  const outcome=data.promotionResult;
  renderPromotionOutcome(replicaSection,outcome);
  const promotion=data.manualPromotion;
  if(promotion&&typeof promotion==='object'){
    const panel=details(replicaSection,'manual-promotion',phoneT('Manual PostgreSQL promotion'),
      phoneT('Safety evidence'),false);
    const pair=['Neon','Supabase'];
    const target=pair.includes(promotion.target)?promotion.target:null;
    const source=pair.includes(promotion.source)?promotion.source:null;
    if(target)row(panel,'Promotion target',target);
    if(source)row(panel,'Current writer',source);
    if(typeof promotion.reason==='string')row(panel,'Reason',label(promotion.reason));
    if(hasDate(promotion.nextEligibleAt))row(panel,'Next eligible time',timestamp(promotion.nextEligibleAt));
    if(hasDate(promotion.cooldownUntil))row(panel,'Cooldown until',timestamp(promotion.cooldownUntil));

    // UI gating is advisory only; the authenticated server must recheck
    // ownership, the exact checkpoint, health, budget and cooldown atomically.
    const validEpoch=value=>typeof value==='string'&&/^[1-9][0-9]{0,15}$/.test(value);
    const validCursor=value=>typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value);
    const verified=!outcome&&promotion.eligible===true&&promotion.reason==='verified'&&source&&target&&source!==target&&
      readiness&&resilience?.witness==='verified'&&resilience.mode==='normal'&&canPromote&&
      source===replication?.source&&source===data.primary&&target===replication?.target&&
      validEpoch(promotion.epoch)&&validCursor(promotion.cursor)&&promotion.epoch===sequence(replication.epoch)&&promotion.cursor===sequence(replication.cursor);
    note(panel,'Only Neon and Supabase may be manually promoted; verified safety checks are required again at execution.');
    note(panel,'Automatic failback requires materially greater verified capacity, in addition to ownership and cooldown checks.');
    if(verified){
      row(panel,'Replication epoch',promotion.epoch);
      row(panel,'Replication cursor',promotion.cursor);
      const actions=sysEl('div','ops-actions cloud-actions');
      const button=opsButton(actions,phoneT('Promote {target}').replace('{target}',target),()=>{
        if(button.disabled||systemId||systemTab!=='cloud'||!getToken()||!getCode()||opsData!==data)return;
        if(Date.now()-now>30000||Date.now()<now){
          button.disabled=true;$('systemStatus').textContent=phoneT('Promotion status is stale. Refresh Cloud Manager first.');return;
        }
        if(!confirm(phoneT('Switch the active PostgreSQL database to {target}? Writes may pause briefly. Safety checks will run again.').replace('{target}',target)+'\n\n'+phoneT('Automatic failback requires materially greater verified capacity, in addition to ownership and cooldown checks.')))return;
        if(button.disabled||Date.now()-now>30000||!getToken()||!getCode()||systemTab!=='cloud'||opsData!==data||systemId){
          button.disabled=true;$('systemStatus').textContent=phoneT('Promotion status is stale. Refresh Cloud Manager first.');return;
        }
        button.disabled=true;
        systemRequest(false,'promote',{confirmation:true,target,source,epoch:promotion.epoch,cursor:promotion.cursor});
      });
      if(typeof cloudPromotionControl!=='undefined')cloudPromotionControl=button;
      panel.append(actions);
    }else note(panel,'Manual promotion is unavailable until a fresh eligible checkpoint is confirmed.');
  }
  const replicaActions=sysEl('div','ops-actions cloud-actions');
  if(replication&&replication.state!=='disabled'){
    const sync=opsButton(replicaActions,'Sync now',()=>systemRequest(false,'sync'));
    sync.disabled=replication.state==='syncing';
  }
  if(!data.nextCheck||data.nextCheck<=Date.now())opsButton(replicaActions,'Verify replicas',()=>systemRequest(false,'verify'));
  else note(replicaActions,phoneT('Next replica check available')+' · '+timestamp(data.nextCheck));
  replicaSection.append(replicaActions);

  function drawScheduler(readOnly=false){
  const scheduler=data.scheduler;
  const schedText=(en,he)=>phoneLocale==='he'?he:en;
  const stateNames={disabled:['Disabled','כבוי'],sleep:['Scheduled sleep','שינה מתוזמנת'],active:['Active period','זמן פעילות'],backoff:['Waiting to retry','ממתין לניסיון נוסף'],budget_reserved:['Quota reserve','שמירה על מכסה'],workspace_paused:['Workspace safety pause','השהיית בטיחות של סביבת העבודה'],unknown:['Unknown','לא ידוע']};
  const stateLabel=scheduler?.configured===true&&!scheduler.unavailable&&scheduler.settings?
    scheduler.state==='budget_reserved'&&scheduler.budget?.clockRollback===true?['Clock safety pause','השהיית בטיחות עקב השעון']:
    stateNames[scheduler.state]||stateNames.unknown:stateNames.unknown;
  const schedulerSection=section(schedText('Smart Relay Scheduler','לוח זמני שרת חכם'),'scheduler',schedText(...stateLabel));
  const schedDate=value=>Number.isFinite(value)&&value>0?new Intl.DateTimeFormat(phoneLocale==='he'?'he-IL':'en-GB',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'}).format(new Date(value)):schedText('Unknown','לא ידוע');
  // The Worker reports suppression notices and actual keep-alive responses.
  // This separately displays the relay's recent passive traffic observation.
  // Nothing here proves that a client is idle or safe to disconnect.
  const idle=data.relayIdle;
  if(Number.isSafeInteger(idle?.observedAt)&&idle.observedAt<=Date.now()&&Date.now()-idle.observedAt<60000&&
     Number.isSafeInteger(idle.quietWindowMs)&&idle.quietWindowMs>=0&&idle.quietWindowMs<=2700000&&
     Number.isSafeInteger(idle.phones)&&Number.isSafeInteger(idle.suppressed)&&idle.suppressed>=0&&idle.suppressed<=idle.phones&&
     typeof idle.desktopConnected==='boolean'&&idle.desktopStandbyEnabled===false){
    row(schedulerSection,schedText('Room sampled','זמן דגימת החדר'),schedDate(idle.observedAt));
    row(schedulerSection,schedText('Phone heartbeats paused','אותות טלפונים מושהים'),idle.suppressed+' / '+idle.phones);
    row(schedulerSection,schedText('Quiet window available (seconds)','חלון שקט זמין (שניות)'),integerCount(Math.floor(idle.quietWindowMs/1000)));
    row(schedulerSection,schedText('Desktop standby','המתנת מחשב'),idle.desktopConnected?schedText('Disabled · desktop connected','כבוי · מחשב מחובר'):schedText('Disabled','כבוי'));
  }
  const traffic=data.relayTrafficObservation;
  const roles=[['pc','Music browser','דפדפן מוזיקה'],['agent','Browser helper','תוסף הדפדפן'],['native','Windows Companion','Windows Companion']];
  const validTraffic=x=>x&&['heartbeat','periodic','other'].every(k=>typeof x[k]==='boolean');
  if(traffic?.format==='relay_traffic_window_v1'&&Number.isSafeInteger(traffic.endedAt)&&traffic.endedAt>0&&traffic.endedAt<=Date.now()&&Date.now()-traffic.endedAt<=900000&&Number.isSafeInteger(traffic.windowSeconds)&&traffic.windowSeconds>=600&&traffic.windowSeconds<=86400&&typeof traffic.livenessSeen==='boolean'&&roles.every(([key])=>validTraffic(traffic.roles?.[key]))){
    const panel=details(schedulerSection,'traffic-observation',schedText('Recent relay traffic','תעבורה אחרונה בשרת'),schedText('Observed only','תצפית בלבד'),false);
    row(panel,schedText('Observation ended','התצפית הסתיימה'),schedDate(traffic.endedAt));
    row(panel,schedText('Observation duration (seconds)','משך התצפית (שניות)'),integerCount(traffic.windowSeconds));
    row(panel,schedText('Liveness requests','בקשות זמינות'),traffic.livenessSeen?schedText('Observed','נצפו'):schedText('Not observed','לא נצפו'));
    for(const [key,en,he] of roles){
      const r=traffic.roles[key],observed=[];
      if(r.heartbeat)observed.push(schedText('Heartbeats','אותות חיבור'));
      if(r.periodic)observed.push(schedText('Periodic snapshots','עדכוני מצב תקופתיים'));
      if(r.other)observed.push(schedText('Other or possible active work','תעבורה אחרת או פעילות אפשרית'));
      row(panel,schedText(en,he),observed.length?observed.join(' · '):schedText('Not observed','לא נצפו'));
    }
    note(panel,schedText('Relay-wide observation, not proof of sleep or user inactivity. Liveness requests can come from any caller. Never disconnect a client based on this report.','תצפית כלל השרת, לא הוכחה לשינה או להיעדר פעילות משתמש. בקשות זמינות יכולות להגיע מכל פונה. אין לנתק מכשיר על סמך דוח זה.'));
  }
  if(!scheduler?.configured){
    note(schedulerSection,schedText('The external scheduler is not deployed or verified. Automatic keep-alive is disabled; normal app use still wakes the relay.','מתזמן הענן עדיין לא נפרס או אומת. שמירה אוטומטית על זמינות כבויה; שימוש רגיל עדיין מעיר את השרת.'));
  }else if(scheduler.unavailable||!scheduler.settings){
    note(schedulerSection,schedText('The external scheduler is not responding. Refresh to verify its settings before changing them.','מתזמן הענן אינו מגיב. רענן כדי לאמת את ההגדרות לפני שינוי.'));
  }else{
    const cfg=scheduler.settings;
    row(schedulerSection,schedText('Scheduler state','מצב המתזמן'),schedText(...stateLabel));
    // Show the configured daily period separately from current state, temporary
    // overrides and actual provider idle. Never infer a uniform week.
    const validClock=value=>typeof value==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
    const first=Array.isArray(cfg.days)&&cfg.days.length===7?cfg.days[0]:null;
    if(cfg.enabled===true&&cfg.alwaysAwake===false&&first?.enabled===true&&validClock(first.start)&&validClock(first.end)&&first.start!==first.end&&cfg.days.every(d=>d?.enabled===true&&d.start===first.start&&d.end===first.end)){
      const summary=sysEl('div','scheduler-summary'),clock=(label,value,nextDay)=>{
        const line=sysEl('div','scheduler-summary-clock'),time=sysEl('bdi','',value);time.setAttribute('dir','ltr');
        line.append(sysEl('span','',label),time);
        if(nextDay)line.append(sysEl('span','scheduler-next-day',schedText('Next day','ביום הבא')));
        return line;
      };
      const active=sysEl('div','scheduler-summary-window'),sleep=sysEl('div','scheduler-summary-window');
      active.append(sysEl('strong','',schedText('Daily active schedule','לוח פעילות יומי')),clock(schedText('Active from','פעיל משעה'),first.start,false),clock(schedText('Active to','פעיל עד שעה'),first.end,first.end<first.start));
      sleep.append(sysEl('strong','',schedText('Daily scheduled sleep','חלון שינה מתוזמן יומי')),clock(schedText('Sleep from','שינה משעה'),first.end,false),clock(schedText('Sleep to','שינה עד שעה'),first.start,first.start<first.end));
      summary.append(active,sleep);schedulerSection.append(summary);
      note(schedulerSection,schedText('Configured hours in Israel time. Pre-wake, temporary overrides and current activity may affect actual availability.','שעות מוגדרות לפי שעון ישראל. התעוררות מוקדמת, מצב זמני ופעילות נוכחית עשויים להשפיע על הזמינות בפועל.'));
    }

    row(schedulerSection,schedText('Planned next wake','התעוררות מתוכננת הבאה'),schedDate(scheduler.nextWakeAt));
    row(schedulerSection,schedText('Planned next sleep','שינה מתוכננת הבאה'),schedDate(scheduler.nextSleepAt));
    row(schedulerSection,schedText('Next scheduler check','בדיקת המתזמן הבאה'),schedDate(scheduler.nextCheckAt));
    row(schedulerSection,schedText('Last successful keep-alive','שמירת חיבור אחרונה'),schedDate(scheduler.lastKeepAliveAt));
    row(schedulerSection,schedText('Last authenticated activity notice','עדכון אחרון על תעבורה מאומתת'),schedDate(scheduler.lastActivityAt));
    row(schedulerSection,schedText('Estimated scheduled hours this month','שעות מתוזמנות משוערות בחודש'),Number.isFinite(scheduler.estimatedHoursMonthly)?scheduler.estimatedHoursMonthly.toFixed(1)+' h':schedText('Unknown','לא ידוע'));
    if(scheduler.budget){const b=scheduler.budget,clockRollback=b.clockRollback===true;
      if(clockRollback)note(schedulerSection,schedText('Scheduler clock precedes saved budget evidence. Automatic keep-alive is paused for safety; normal app use can still wake the relay.','שעון המתזמן מוקדם מנתוני התקציב השמורים. שמירת הזמינות האוטומטית מושהית ליתר ביטחון; שימוש רגיל עדיין יכול להעיר את השרת.'));
      else{
        row(schedulerSection,schedText('Conservative keep-alive budget used','תקציב שמירת חיבור שמרני שנוצל'),b.estimatedAttemptHours.toFixed(2)+' / '+b.limitHours+' h');
        row(schedulerSection,schedText('Budget resets','איפוס תקציב'),schedDate(b.resetAt));
        if(b.reserved||scheduler.workspacePaused)note(schedulerSection,schedText('Automatic keep-alive is paused to protect the shared quota. Normal app use can still wake the relay.','שמירת הזמינות האוטומטית מושהית להגנה על המכסה המשותפת. שימוש רגיל עדיין יכול להעיר את השרת.'));
      }
      if(['operator_observed','operator_adaptive'].includes(b.source)&&Number.isFinite(b.observedWorkspaceUsedHours)&&b.observedWorkspaceLimitHours===750){row(schedulerSection,schedText('Observed Render workspace usage','שימוש שנצפה בסביבת העבודה של Render'),b.observedWorkspaceUsedHours.toFixed(2)+' / '+b.observedWorkspaceLimitHours+' h');row(schedulerSection,schedText('Observed at (not live billing)','מועד תצפית (לא חיוב בזמן אמת)'),schedDate(b.observedAt));}
      else note(schedulerSection,clockRollback?schedText('Current Render workspace usage is unknown.','השימוש הנוכחי בסביבת העבודה של Render אינו ידוע.'):
        schedText('The cap is a conservative estimate; current Render workspace usage is unknown.','המכסה היא הערכה שמרנית; השימוש הנוכחי בסביבת העבודה של Render אינו ידוע.'));
      if(!clockRollback&&b.observationFresh===false)note(schedulerSection,schedText('The Render usage observation is older than 24 hours; this is not current billing.','תצפית השימוש של Render ישנה מ־24 שעות; אלה אינם נתוני חיוב עדכניים.'));
      if(!clockRollback&&b.freshnessLimited)note(schedulerSection,schedText('A conservative limit applies until current workspace usage is verified.','מגבלה שמרנית חלה עד לאימות שימוש עדכני בסביבת העבודה.'));
      if(!clockRollback&&b.source==='operator_adaptive'&&Number.isFinite(b.otherReserveHours)){row(schedulerSection,schedText('Reserved for other services (estimate)','שעות שמורות לשירותים אחרים (הערכה)'),b.otherReserveHours.toFixed(2)+' h');note(schedulerSection,b.otherReserveBasis==='operator_verified_per_service_allocation'?schedText('Based on an operator allocation; future other-service usage is not guaranteed.','מבוסס על הקצאה של המפעיל; השימוש העתידי בשירותים האחרים אינו מובטח.'):schedText('Other-service reservation is a conservative upper bound.','השעות השמורות לשירותים האחרים הן חסם עליון שמרני.'));}
      if(!clockRollback&&Number.isFinite(b.plannedRemainingAttemptHours)&&Number.isFinite(b.remainingAttemptBudgetHours)){
        row(schedulerSection,schedText('Estimated remaining scheduled attempts','שעות ניסיונות זמינות מתוכננות שנותרו'),b.plannedRemainingAttemptHours.toFixed(2)+' h');
        row(schedulerSection,schedText('Remaining attempt budget','תקציב ניסיונות שנותר'),b.remainingAttemptBudgetHours.toFixed(2)+' h');
        if(b.allocationMode==='rolling_24h'){
          row(schedulerSection,schedText('Current allocation horizon','תוקף ההקצאה הנוכחית'),schedDate(b.allocationHorizonAt));
          note(schedulerSection,schedText('The allocation is renewed using fresh workspace usage; full-month availability remains unknown.','ההקצאה מתחדשת לפי שימוש עדכני; הזמינות לחודש שלם עדיין אינה ידועה.'));
        }
        if(b.estimatedShortfallHours>0){note(schedulerSection,(b.allocationMode==='rolling_24h'?schedText('Shortfall without further verified allocations: ','מחסור ללא הקצאות נוספות מאומתות: '):schedText('Estimated budget shortfall: ','מחסור משוער בתקציב: '))+b.estimatedShortfallHours.toFixed(2)+' h');if(b.estimatedExhaustAt)row(schedulerSection,schedText('Estimated exhaustion of current allocation','מיצוי משוער של ההקצאה הנוכחית'),schedDate(b.estimatedExhaustAt));}
      }

    }
    note(schedulerSection,schedText('Render Free has 750 shared workspace hours/month. This is a schedule estimate, not billed usage. Active sessions stay connected; databases are not initialized by liveness requests.','ל־Render Free יש 750 שעות משותפות בחודש. זו הערכת תזמון ולא שימוש מחויב. חיבורים פעילים נשארים פעילים; בדיקות זמינות אינן מאתחלות מסדי נתונים.'));
    note(schedulerSection,schedText('Scheduled sleep stops scheduler requests, not the relay itself. Background PC or browser heartbeats may keep Render awake; existing sessions are never forcibly disconnected.','שינה מתוזמנת מפסיקה את בקשות המתזמן, לא את השרת עצמו. אותות רקע מהמחשב או הדפדפן עשויים להשאיר את Render ער; חיבורים קיימים לא מנותקים בכוח.'));
    const form=sysEl('div','scheduler-form');
    const toggle=(label,value)=>{const l=sysEl('label','scheduler-toggle'),i=sysEl('input');i.type='checkbox';i.checked=value===true;l.append(i,sysEl('span','',label));form.append(l);return i;};
    const enabled=toggle(schedText('Enable Smart Relay Scheduler','הפעלת מתזמן שרת חכם'),cfg.enabled);
    const always=toggle(schedText('Always awake (quota warning)','זמין תמיד (אזהרת מכסה)'),cfg.alwaysAwake);
    const resourceSaving=toggle(schedText('Automatic resource saving','חיסכון אוטומטי במשאבים'),cfg.resourceSaving);
    note(form,schedText('Times use Israel time. If the end is earlier than the start, the window continues into the next day.','השעות לפי שעון ישראל. אם שעת הסיום מוקדמת משעת ההתחלה, חלון הפעילות נמשך ליום הבא.'));
    const daysEn=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],daysHe=['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'];
    const inputs=cfg.days.map((day,index)=>{
      const line=sysEl('div','scheduler-day'),name=sysEl('label','scheduler-day-label'),check=sysEl('input'),start=sysEl('input'),end=sysEl('input');
      check.type='checkbox';check.checked=day.enabled;name.append(check,sysEl('span','',schedText(daysEn[index],daysHe[index])));start.type=end.type='time';start.value=day.start;end.value=day.end;
      start.setAttribute('aria-label',schedText(daysEn[index]+' start',daysHe[index]+' התחלה'));end.setAttribute('aria-label',schedText(daysEn[index]+' end',daysHe[index]+' סיום'));
      const startField=sysEl('label','scheduler-time-field'),endField=sysEl('label','scheduler-time-field'),endCaption=sysEl('span','');
      startField.append(sysEl('span','',schedText('Active from','פעיל משעה')),start);
      endField.append(endCaption,end);
      const updateEndCaption=()=>{const next=validClock(start.value)&&validClock(end.value)&&end.value<start.value;endCaption.textContent=schedText('Active to','פעיל עד שעה')+(next?schedText(' (next day)',' (ביום הבא)'):'');end.setAttribute('aria-label',schedText(daysEn[index]+' active to',daysHe[index]+' פעיל עד שעה')+(next?schedText(' (next day)',' (ביום הבא)'):''));};
      start.setAttribute('aria-label',schedText(daysEn[index]+' active from',daysHe[index]+' פעיל משעה'));
      start.oninput=end.oninput=updateEndCaption;updateEndCaption();
      line.append(name,startField,endField);form.append(line);return {check,start,end};
    });
    const label=sysEl('label','scheduler-override',schedText('Temporary keep awake','שמירה זמנית על זמינות')),override=sysEl('select');
    for(const [value,en,he] of [['preserve','Keep current temporary mode','שמירת המצב הזמני הנוכחי'],['','None / cancel temporary override','ללא / ביטול'],['30m','30 minutes','30 דקות'],['1h','1 hour','שעה'],['3h','3 hours','3 שעות'],['nextPeriod','Until next active period','עד לתקופת הפעילות הבאה']]){const option=sysEl('option','',schedText(en,he));option.value=value;override.append(option);}
    override.value=cfg.enabled&&cfg.overrideUntil>now?'preserve':'';
    const updateOverride=()=>{override.disabled=readOnly||!enabled.checked;if(!enabled.checked)override.value='';};
    enabled.onchange=updateOverride;updateOverride();
    label.append(override);form.append(label);
    if(cfg.overrideUntil>now)note(form,schedText('Temporary keep awake until ','זמינות זמנית עד ')+schedDate(cfg.overrideUntil));
    const actions=sysEl('div','ops-actions cloud-actions');
    const save=opsButton(actions,schedText('Save schedule','שמירת לוח זמנים'),()=>{
      if(save.disabled||readOnly||systemId||!getToken()||!getCode()||opsData!==data)return;
      const days=inputs.map(x=>({enabled:x.check.checked,start:x.start.value,end:x.end.value}));
      if(days.some(x=>!x.start||!x.end||x.start===x.end)){toast(schedText('Choose distinct start and end times.','בחר שעות התחלה וסיום שונות.'));return;}
      if(always.checked&&!cfg.alwaysAwake&&!confirm(schedText('Always awake may use almost all shared monthly free hours. Continue?','זמינות רציפה עלולה לצרוך כמעט את כל השעות החינמיות בחודש. להמשיך?')))return;
      save.disabled=true;
      systemRequest(false,'scheduler_configure',{enabled:enabled.checked,alwaysAwake:always.checked,resourceSaving:resourceSaving.checked,days,override:enabled.checked?(override.value||null):null});
    });
    if(readOnly){save.disabled=true;for(const control of [enabled,always,resourceSaving,override,...inputs.flatMap(x=>[x.check,x.start,x.end])])control.disabled=true;note(form,schedText('Refresh to verify the full report before changing settings again.','רענן כדי לאמת את הדוח המלא לפני שינוי נוסף.'));}
    form.append(actions);schedulerSection.append(form);
    if(Array.isArray(scheduler.history)&&scheduler.history.length){
      sysTitle(schedulerSection,schedText('Recent keep-alive history','היסטוריית שמירת חיבור'));
      const captions={ok:['Successful','הצליח'],failed:['Failed','נכשל'],skipped:['Genuine activity','פעילות אמיתית'],budget_reserved:['Quota reserve','שמירת מכסה']};
      for(const entry of scheduler.history.slice(0,10)){const x=captions[entry.status]||['Unknown','לא ידוע'];row(schedulerSection,schedText(...x),schedDate(entry.at));}
    }
  }

  }
  drawScheduler();

  if(!providers.length)note(providersSection,'Provider status is unavailable.');
  const keys={
    transfer:'Network transfer',egress:'Uncached egress',cached_egress:'Cached egress',account_storage:'Account storage',bytes_synced:'Synchronized data',peak_storage:'Peak namespace storage today',compute:'Compute',storage:'Storage',rows_read:'Rows read',rows_written:'Rows written',
    reads:'Reads',writes:'Writes',lists:'Lists',deletes:'Deletes',commands:'Commands',daily_commands:'Daily commands'
  };
  const periods={day:'Daily usage',month:'Monthly usage',storage:'Current storage'};
  const sources={provider:'Provider-reported usage',measured:'Measured resource usage',reference:'Free tier reference',estimate:'Estimated consumption'};
  const scopes={database:'Database scope',account:'Account scope',project:'Project scope',branch:'Branch scope'};
  for(const provider of providers){
    const connected=['connected','verified'].includes(provider.status);
    const body=details(providerGrid,'provider:'+provider.name,provider.name,label(provider.status),connected);
    const panel=body.parentElement;
    panel.className+=' cloud-provider-card';
    if(provider.status==='unavailable')panel.className+=' cloud-provider-unavailable';
    const summary=panel.firstElementChild;
    const brandMarks={Neon:'neon',Supabase:'supabase',Turso:'turso'};
    if(Object.hasOwn(brandMarks,provider.name)){
      const mark=sysEl('span','cloud-provider-icon cloud-brand-mark cloud-logo-'+brandMarks[provider.name]);
      mark.setAttribute('aria-hidden','true');summary.append(mark);
    }else{
      // Use neutral app symbols when third-party mark reuse is not established.
      const iconName=provider.name==='Cloudflare KV'?'i-grip':['Upstash','Upstash Redis'].includes(provider.name)?'i-list':'i-lib';
      const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
      icon.setAttribute('class','i cloud-provider-icon');icon.setAttribute('aria-hidden','true');
      const use=document.createElementNS('http://www.w3.org/2000/svg','use');use.setAttribute('href','#'+iconName);icon.append(use);summary.append(icon);
    }
    const meta=sysEl('span','cloud-provider-meta');
    const role=resilience?.adapters?.find?.(a=>a?.name===provider.name)?.role||provider.role;
    if(typeof role==='string')meta.append(tagged('span','cloud-provider-role',label(role)));
    // Preview only a fresh, comparable provider or measured-storage sample.
    // Published plan references remain explicitly distinguished from provider limits.
    const usagePreview=(Array.isArray(provider.metrics)?provider.metrics:[]).filter(m=>m&&
      (m.source==='provider'||(m.source==='measured'&&m.key==='storage'))&&!m.partialScope&&
      ['database','account','project','branch'].includes(m.scope)&&m.limitScope===m.scope&&
      hasNumber(m.used)&&hasNumber(m.limit)&&m.limit>0&&hasDate(m.at)&&m.at<=now&&now-m.at<=2*3600000&&
      (!hasDate(m.resetAt)||m.resetAt>now)&&(!hasDate(provider.nextRefreshAt)||provider.nextRefreshAt>=now)&&
      provider.deferred!==true&&connected&&Object.hasOwn(keys,m.key))
      .sort((a,b)=>Number(b.limitSource==='provider')-Number(a.limitSource==='provider')||b.used/b.limit-a.used/a.limit)[0];
    if(usagePreview){
      const provisional=usagePreview.quality==='hourly_provisional',reference=usagePreview.limitSource!=='provider',basis=phoneT(provisional?'Provisional provider quota':reference?'Free-tier reference':'Provider limit');
      const caption=phoneT(keys[usagePreview.key])+' · '+percent.format(usagePreview.used/usagePreview.limit);
      const preview=sysEl('small','cloud-provider-quota',caption+' · ');
      preview.append(sysEl('span','cloud-provider-quota-basis',provisional?basis:reference?phoneT('Free-tier ref.'):basis));
      preview.title=basis+' · '+phoneT('Sample time')+' · '+timestamp(usagePreview.at);meta.append(preview);
      bar(meta,usagePreview.used,usagePreview.limit,basis+' · '+phoneT(keys[usagePreview.key]));
    }else if(['watch','critical'].includes(provider.providerPressure)){
      meta.append(sysEl('small','cloud-provider-quota',phoneT('Provider quota pressure')+' · '+label(provider.providerPressure)));
    }else meta.append(sysEl('small','cloud-provider-quota-basis',phoneT('Quota not confirmed')));
    if(meta.children.length)summary.append(meta);
    row(body,'Role',label(provider.role));
    row(body,'Provider health',label(provider.status));
    if(hasDate(provider.healthObservedAt)&&provider.healthObservedAt<=now)row(body,'Last checked',timestamp(provider.healthObservedAt));
    else if(!Object.hasOwn(provider,'healthObservedAt')&&hasDate(data.checkedAt))row(body,'Health probe batch time',timestamp(data.checkedAt));
    note(body,'Provider health does not establish transaction or failover capability.');

    if(provider.deferred)note(body,'Optional checks paused to conserve quota.');
    if(provider.diagnostic)row(body,'Diagnostics',label(provider.diagnostic));
    if(['idle','active'].includes(provider.computeState))row(body,'Compute state',label(provider.computeState));
    if(hasDate(provider.lastIdleAt))row(body,'Last observed idle',timestamp(provider.lastIdleAt));
    if(['normal','watch','critical','unknown'].includes(provider.providerPressure))row(body,'Provider quota pressure',label(provider.providerPressure));
    if(provider.capacity&&typeof provider.capacity==='object'){
      const fraction=provider.capacity.remainingFraction;
      row(body,'Capacity for elective failover',provider.capacity.complete===true&&Number.isFinite(fraction)&&fraction>=0&&fraction<=1?
        Math.round(fraction*100)+'%'+(provider.capacity.quality==='hourly_provisional'?' · '+phoneT('Provisional provider quota'):provider.capacity.limitBasis==='provider'?'':' · '+phoneT('Reference estimate')):phoneT('Incomplete capacity evidence'));
    }
    if(hasDate(provider.lastSuccessAt))row(body,'Last successful usage refresh',timestamp(provider.lastSuccessAt));
    if(hasDate(provider.nextRefreshAt))row(body,'Next usage check',timestamp(provider.nextRefreshAt));
    if(hasNumber(provider.latency))row(body,'Latency',duration(provider.latency));
    if(hasDate(provider.blockedUntil)&&provider.blockedUntil>Date.now())row(body,'Requests paused until',timestamp(provider.blockedUntil));
    if(hasDate(provider.verifiedAt))row(body,'Replica verified',timestamp(provider.verifiedAt));

    const quotaDetails=details(body,'quota:'+provider.name,phoneT('Provider usage'));
    const usage=sysEl('div','cloud-usage');
    const metrics=Array.isArray(provider.metrics)?provider.metrics.filter(m=>m&&Object.hasOwn(keys,m.key)):[];
    if(!metrics.some(m=>hasNumber(m.used)))note(usage,'Provider usage data unavailable');
    if(provider.name==='Neon'){
      const branch=provider.branchStorage;
      const recent=at=>hasDate(at)&&at<=now&&now-at<7200000;
      const group=sysEl('div','cloud-quota');
      group.append(sysEl('strong','',phoneT('Connected branch storage')));
      if(branch?.quality==='observational_only'&&Number.isSafeInteger(branch.usedBytes)&&branch.usedBytes>=0&&recent(branch.observedAt)){
        row(group,'Usage',count(branch.usedBytes/1e6)+' '+phoneT('MB'));
        if(Number.isSafeInteger(branch.limitBytes)&&branch.limitBytes>0&&recent(branch.limitObservedAt)){
          row(group,'Provider quota limit',count(branch.limitBytes/1e6)+' '+phoneT('MB'));
          bar(group,branch.usedBytes/1e6,branch.limitBytes/1e6,phoneT('Connected branch storage'));
          row(group,'Quota sample time',timestamp(branch.limitObservedAt));
        }else note(group,'Branch quota limit not confirmed.');
        row(group,'Sample time',timestamp(branch.observedAt));
        note(group,'Provider-reported logical storage, not billed usage.');
        note(group,'Connected branch only. Project-wide storage and historical branch usage remain unverified.');
      }else note(group,'Branch storage not confirmed.');
      usage.append(group);
    }
    for(const metric of metrics){
      const group=sysEl('div','cloud-quota');
      const unit=typeof metric.unit==='string'?phoneT(metric.unit):'';
      const amount=value=>[count(value),unit].filter(Boolean).join(' ');
      group.append(sysEl('strong','',phoneT(keys[metric.key])));
      const source=Object.hasOwn(sources,metric.source)?sources[metric.source]:'Usage source unavailable';
      const period=metric.key==='peak_storage'?'':Object.hasOwn(periods,metric.period)?phoneT(periods[metric.period]):'';
      const scope=Object.hasOwn(scopes,metric.scope)?phoneT(scopes[metric.scope]):'';
      const description=metric.quality==='account_counter_regressed'?'Account quota observations conflict; remaining capacity unconfirmed':metric.source==='reference'?'Provider usage data unavailable':metric.quality==='hourly_provisional'?'Provisional provider quota':source;
      note(group,[phoneT(description),metric.source==='estimate'?'':period,scope].filter(Boolean).join(' · '));
      if(metric.source==='measured'&&metric.period==='day')note(group,'This relay only, since startup or UTC midnight.');
      if(metric.source==='provider'&&metric.key==='compute'){
        note(group,'Delayed project telemetry. Billed compute may differ.');
      }
      if(metric.source==='estimate'&&metric.key==='compute'){
        note(group,'The estimate uses 0.25 CU and a 5-minute idle window for activity observed since relay start.');
      }
      if(provider.name==='Cloudflare D1'&&['rows_read','rows_written'].includes(metric.key)&&metric.scope==='account')
        note(group,'Account-wide UTC-day row totals, not filtered by current database inventory.');
      if(provider.name==='Cloudflare D1'&&metric.key==='account_storage'&&metric.source==='provider')
        note(group,'Storage covers the currently observed database inventory, not historical row charges.');
      if(metric.quality==='account_counter_regressed'&&hasNumber(metric.providerObservedUsed)&&hasNumber(metric.historicalAccountUsageFloor)){
        row(group,'Latest provider observation',amount(metric.providerObservedUsed));
        row(group,'Retained same-day usage peak',amount(metric.historicalAccountUsageFloor));
        note(group,'Saved usage history is best-effort, not a complete billing ledger.');
      }
      if(hasNumber(metric.used))row(group,'Usage',amount(metric.used));
      const providerLimit=metric.limitSource==='provider';
      if(hasNumber(metric.limit))row(group,providerLimit?'Provider quota limit':'Free tier reference',amount(metric.limit));
      const comparable=metric.source==='provider'||(metric.source==='measured'&&metric.key==='storage');
      if(metric.partialScope&&hasNumber(metric.used))note(group,'Account totals unavailable for this scope.');
      if(!metric.partialScope&&comparable&&hasNumber(metric.used)&&hasNumber(metric.limit)&&metric.limit>0){
        row(group,providerLimit?'Provider quota used':'Free tier reference used',percent.format(metric.used/metric.limit));
        row(group,providerLimit?'Remaining allowance':'Remaining to free tier reference',amount(Math.max(0,metric.limit-metric.used)));
      }
      if(!metric.partialScope)bar(group,metric.used,metric.limit,phoneT(keys[metric.key]));
      if(hasDate(metric.resetAt))row(group,'Quota reset',[timestamp(metric.resetAt),resetCountdown(metric.resetAt)].join(' · '));
      else if(metric.source==='provider'&&metric.period==='month')row(group,'Quota reset',phoneT('Reset time unavailable'));
      if(hasNumber(metric.forecast))row(group,'Estimated usage',amount(metric.forecast));
      if(hasDate(metric.exhaustAt))row(group,'Estimated exhaustion',timestamp(metric.exhaustAt));
      if(hasDate(metric.at))row(group,'Sample time',timestamp(metric.at));
      chart(group,metric.history,'Usage history');
      usage.append(group);
    }
    quotaDetails.append(usage);

    if(hasNumber(provider.limit)&&provider.limit>0){
      const budget=sysEl('div','cloud-usage');
      budget.append(sysEl('h5','',phoneT('Relay request budget')));
      row(budget,'Requests today (UTC)',count(provider.used)+' / '+count(provider.limit));
      bar(budget,provider.used,provider.limit,phoneT('Relay request budget'));
      if(hasNumber(provider.forecast))row(budget,'Projected requests today',count(provider.forecast));
      if(['normal','watch','critical'].includes(provider.pressure))row(budget,'Budget pressure',label(provider.pressure));
      if(hasDate(provider.exhaustAt))row(budget,'Estimated exhaustion',timestamp(provider.exhaustAt));
      chart(budget,provider.history,'Relay request history');
      quotaDetails.append(budget);
    }
  }
  const methodology=details(providersSection,'quota-methodology',phoneT('Quota measurements'));
  note(methodology,'Provider usage and relay request budgets use separate measurements. Free tier limits are shown for reference.');
  note(methodology,'Per-table storage is not reported by Cloud Manager. Missing table totals are not zero.');


  const backupSection=section('Encrypted backup','backup',label(data.backupStatus),data.backupStatus==='verified');
  row(backupSection,'Latest backup',[label(data.backupStatus),data.backupTarget,timestamp(data.backupAt)].filter(Boolean).join(' · '));
  if(data.backupCopies&&typeof data.backupCopies==='object'){
    for(const target of ['Supabase','Turso']){
      const copy=data.backupCopies[target];
      if(!copy)continue;
      const body=details(backupSection,'backupCopy:'+target,target,label(copy.status),copy.status==='verified');
      if(hasDate(copy.at))row(body,'Sample time',timestamp(copy.at));
      if(hasDate(copy.lastVerifiedAt))row(body,target==='Turso'&&copy.format==='v2'?'Last verified archive readback':'Last verification',timestamp(copy.lastVerifiedAt));
      else note(body,'No verified backup has been reported for this provider.');
      if(copy.status!=='verified')note(body,'A previous verification does not certify current availability.');
      if(target==='Turso'&&copy.status==='failed'){
        const reasons=['quota_reserved','older_source','source_conflict','source_changed','integrity_unconfirmed','fence_unconfirmed','missing_source','provider_unavailable','part_unconfirmed','publication_unconfirmed','verification_required'];
        row(body,'Latest archive attempt reason',reasons.includes(copy.reason)?label(copy.reason):phoneT('Unknown'));
      }

      if(target==='Turso'&&copy.format==='v2'){
        row(body,'Backup copy format','V2');
        const bounded=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max?integerCount(value):phoneT('Unknown');
        row(body,'Archive parts',bounded(copy.parts,36));
        row(body,'Archive copy requests',bounded(copy.requests,160));
        row(body,'Encoded archive ciphertext bytes',bounded(copy.archiveBytes,393216*36));
        row(body,'Deduplicated copy',phoneT(copy.deduplicated===true?'Yes':copy.deduplicated===false?'No':'Unknown'));
        note(body,'Archive copy counters describe this verified copy, not billed provider usage.');

        if(typeof copy.sourceSavedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(copy.sourceSavedAt)&&Number.isFinite(Date.parse(copy.sourceSavedAt)))
          row(body,'Copied Supabase commit version (UTC)',copy.sourceSavedAt);
        else row(body,'Copied Supabase commit version (UTC)',phoneT('Unknown'));
        if(hasDate(copy.sourceAt))row(body,'Source backup monitor time',timestamp(copy.sourceAt));
        note(body,'The Supabase commit version identifies the copied archive. The monitor time is not the source database capture time.');
        note(body,'A verified secondary archive confirms copy and readback integrity, not current backup freshness or writer eligibility.');
        if(copy.status!=='verified'){
          note(body,'The version shown is from the previous verified copy, not proof of the latest attempt.');
          note(body,'The archive copy counters also refer to the previous verified attempt, not the failed attempt.');
        }
      }

    }
  }

  if(['scheduled','failed','verified','running'].includes(data.backupStatus)){
    const actions=sysEl('div','ops-actions cloud-actions');
    const backup=opsButton(actions,'Run backup',()=>systemRequest(false,'backup'));
    backup.disabled=data.backupStatus==='running'||data.nextBackup>Date.now();
    if(data.nextBackup>Date.now())note(actions,phoneT('Next backup available')+' · '+timestamp(data.nextBackup));
    backupSection.append(actions);
  }
  events(details(backupSection,'backups',phoneT('Backup history')),data.backups,'No backups recorded.',
    e=>[label(e.status),e.target]);

  const recovery=section('Cache and recovery','history');
  const cache=sysEl('div','cloud-facts');
  row(cache,'Cache hits',count(data.hits));
  row(cache,'Cache misses',count(data.misses));
  row(cache,'Read recoveries',count(data.readRecoveries??data.recoveries));
  recovery.append(cache);
  events(details(recovery,'recoveries',phoneT('Recovery history')),data.recoveryHistory??data.recoveries,'No recovery events recorded.',
    e=>[label(e.kind),e.provider]);
  events(details(recovery,'routing',phoneT('Routing history')),data.history,'No routing events recorded.',
    e=>[label(e.kind),[[e.from,e.to].filter(Boolean).join(' → '),e.reason?label(e.reason):''].filter(Boolean).join(' · ')]);

  const notifications=section('Notification preferences','notifications');
  const options={quota:'Quota warnings',provider:'Provider outages',sync:'Synchronization failures',routing:'Failover and failback',backup:'Backup failures'};
  const notificationBody=details(notifications,'notifications',phoneT('Cloud notifications'));
  if(cloudAlertTarget){
    const key=cloudAlertTarget.find(item=>detailCards.has(item));
    cloudAlertTarget=null;
    if(key)openCloudCard(key);
  }
  if(opsUnconfirmedHere())note(notificationBody,opsUnconfirmedLabel);
  if(!data.notifications){note(notificationBody,'Notification preferences unavailable');return;}
  for(const [key,title] of Object.entries(options)){
    const toggle=sysEl('label','cloud-toggle');
    if(data.nativeWarningReceipt?.mode==='ordinary_explicit'){
      const enabled=data.notifications[key]===false;
      const label=phoneLocale==='he'?(enabled?'הפעל ללא קבלה מקומית':'כבה ללא קבלה מקומית'):(enabled?'Enable without native receipt':'Disable without native receipt');
      toggle.append(sysEl('span','',phoneT(title)));
      const button=opsButton(toggle,label,()=>{
        const prompt=phoneLocale==='he'?('האם '+(enabled?'להפעיל':'לכבות')+' את '+phoneT(title)+' ללא קבלה מקומית?'):((enabled?'Enable ':'Disable ')+phoneT(title)+' without a native receipt?');
        if(confirm(prompt))requestNativeWarning({[key]:enabled},data.nativeWarningReceipt,data.journalWarningAdmission,{ordinaryExplicit:true});
      });
      button.dataset.nativeWarningOrdinary='1';notificationBody.append(toggle);continue;
    }
    const input=sysEl('input');
    input.type='checkbox';input.checked=data.notifications[key]!==false;
    input.onchange=()=>{
      const enabled=input.checked;
      // Keep the setting confirmed by the relay until the save returns.
      input.checked=data.notifications[key]!==false;
      // The current relay never advertises this capability. Once explicitly
      // admitted, preserve the exact stable intent; do not go through legacy.
      requestNativeWarning({[key]:enabled},data.nativeWarningReceipt??null,data.journalWarningAdmission);
    };
    toggle.append(sysEl('span','',phoneT(title)),input);
    notificationBody.append(toggle);
  }
  void restoreNativeWarningPending();
}
setInterval(()=>{if(systemTab==='logs'&&!systemId&&!document.hidden&&$('settings').open&&$('systemSec').open&&!$('systemSec').hidden&&ws?.readyState===1&&getToken()&&getCode()){const active=document.activeElement;if(active&&active.matches('#systemResults input,#systemResults select'))return;systemRequest(true);}},15000);
/* Local-only calendar preferences, upcoming event card and mix builder. */
const CAL_PREFS=[['phoneCalDefault','calDefault','week',['week','month']],['phoneCalLayout','calLayout','timeline',['timeline','cards','compact']],['phoneCalPalette','calPalette','app',['app','ocean','sunset','botanical']],['phoneCalTimed','calTimed','#91b8ff'],['phoneCalAllDay','calAllDay','#d9b3f7'],['phoneCalCurrent','calCurrent','#67d4a1']];
const colorHex=(v,d)=>/^#[0-9a-f]{6}$/i.test(v)?v:d;
function calPref(k,d,allowed){const v=phoneRead(k,d);return allowed?allowed.includes(v)?v:d:colorHex(v,d);}
function applyCalendarPrefs(){
  const el=$('calendarDlg'),layout=calPref('calLayout','timeline',['timeline','cards','compact']);
  el.dataset.calLayout=layout;el.dataset.calPalette=calPref('calPalette','app',['app','ocean','sunset','botanical']);
  const custom=phoneRead('calCustom','0')==='1';
  for(const [v,k,d] of [['--event-timed','calTimed','#91b8ff'],['--event-allday','calAllDay','#d9b3f7'],['--event-current','calCurrent','#67d4a1']]){if(custom)el.style.setProperty(v,calPref(k,d));else el.style.removeProperty(v);}
  document.querySelectorAll('[data-cal-layout]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.calLayout===layout)));
}
function chooseUpcoming(items,now,today,fresh){
  const valid=items.filter(e=>!e.allDay&&Number.isFinite(e.start)&&e.date>=today);
  const active=fresh?valid.filter(e=>e.live!==false&&Number.isFinite(e.end)&&e.end>now&&e.start<=now).sort((a,b)=>a.end-b.end)[0]:null;
  const next=valid.filter(e=>e.start>now).sort((a,b)=>a.start-b.start)[0];
  const all=items.filter(e=>e.allDay&&e.date>=today).sort((a,b)=>a.date.localeCompare(b.date))[0];
  return active?{event:active,ongoing:true}:next?{event:next,ongoing:false}:all?{event:all,ongoing:false}:null;
}
let upcomingDate='';
function drawUpcomingEvent(){
  const card=$('playerCalendarCard');
  const visible=phoneRead('calPlayer','0')==='1'&&calendarAllowed&&!phonePaused&&calendarOwnerToken===calendarIdentity()&&!!calendarOwnerToken;
  const now=Date.now(),fresh=visible&&calendarConnected&&calendarData?.status==='ok'&&Number.isFinite(calendarData.at)&&now-calendarData.at<180000;
  const chosen=visible?chooseUpcoming(calItems(),now,calToday(),fresh):null;
  if(!chosen){card.hidden=true;upcomingDate='';for(const id of ['playerCalendarTitle','playerCalendarTime','playerCalendarLabel'])$(id).textContent='';return;}
  const e=chosen.event,live=fresh&&e.live!==false;upcomingDate=e.date;
  $('playerCalendarLabel').textContent=chosen.ongoing?'Happening now':live?'Upcoming event':'Next saved event';
  $('playerCalendarTitle').textContent=phoneRead('calPrivate','0')==='1'?'Calendar event':e.title||'Untitled event';
  const date=e.date===calToday()?'Today':new Date(e.date+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
  const when=e.allDay?'All day':new Date(e.start).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const detail=chosen.ongoing?' · '+calDuration(e.end-now)+' left':live&&!e.allDay?' · in '+calDuration(e.start-now):'';
  $('playerCalendarTime').textContent=date+' · '+when+detail+(live?'':' · Saved');card.hidden=false;
}
for(const [id,k,d,allowed] of CAL_PREFS){const el=$(id);el.value=calPref(k,d,allowed);el.onchange=()=>{phoneWrite(k,calPrefValue(el.value,d,allowed));applyCalendarPrefs();drawCalendar();drawUpcomingEvent();};}
function calPrefValue(v,d,allowed){return allowed?(allowed.includes(v)?v:d):colorHex(v,d);}
for(const [id,k] of [['phoneCalCustomColors','calCustom'],['phoneCalPlayer','calPlayer'],['phoneCalPrivate','calPrivate']]){const el=$(id);el.checked=phoneRead(k,'0')==='1';el.onchange=()=>{phoneWrite(k,el.checked?'1':'0');applyCalendarPrefs();drawCalendar();drawUpcomingEvent();};}
document.querySelectorAll('[data-cal-layout]').forEach(b=>b.onclick=()=>{phoneWrite('calLayout',b.dataset.calLayout);$('phoneCalLayout').value=b.dataset.calLayout;applyCalendarPrefs();drawCalendar();});
$('playerCalendarCard').onclick=()=>{if(!calendarAllowed||!upcomingDate||$('calendarBtn').hidden)return;const date=upcomingDate;$('calendarBtn').click();calSelectDay(date);};
setInterval(()=>{if(!document.hidden&&view==='playing')drawUpcomingEvent();},30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)drawUpcomingEvent();});
applyCalendarPrefs();

const mixLimit=12;
let mixCandidates=[],mixSelected=new Set(),mixRunning=false,mixCancel=false;
function mixBuild(groups,site='ytm'){
  const map=new Map();
  for(const group of groups)for(const r of Array.isArray(group)?group:[]){
    if(!r||typeof r.title!=='string')continue;
    const collection=['playlist','album'].includes(r.kind),id=collection?r.playlistId:r.videoId;
    if(collection?site==='yt'||typeof id!=='string'||!/^[A-Za-z0-9_-]{2,64}$/.test(id):typeof id!=='string'||!/^[A-Za-z0-9_-]{11}$/.test(id))continue;
    const key=(collection?'c:':'s:')+id;
    if(!map.has(key))map.set(key,{key,id,collection,title:r.title.slice(0,160),subtitle:String(r.artist||r.subtitle||r.kind||'Song').slice(0,100)});
  }
  const rows=[...map.values()],songs=rows.filter(r=>!r.collection),collections=rows.filter(r=>r.collection);
  return [...songs.slice(0,Math.max(80,120-collections.length)),...collections.slice(0,40)].slice(0,120);
}
function mixSources(){
  const groups=[currentResults,phoneBrowse?.items,...[...browseCache.values()].map(x=>x.items)];
  for(const section of ['history','home','playlists','albums']){const m=storedLib(section);if(m){groups.push(m.items);for(const shelf of m.shelves||[])groups.push(shelf.items);}}
  return mixBuild(groups,last?.site==='yt'?'yt':'ytm');
}
function mixVisible(){const source=$('mixSource').value;return mixCandidates.filter(r=>source==='all'||(source==='collections'?r.collection:!r.collection));}
function mixDraw(){
  const root=$('mixItems');root.textContent='';
  $('mixCount').textContent=mixSelected.size+' of '+mixLimit+' selected · '+mixCandidates.length+' available';
  $('mixAppend').disabled=mixRunning||!mixSelected.size;
  for(const r of mixVisible()){
    const row=document.createElement('label'),input=document.createElement('input'),copy=document.createElement('span'),note=document.createElement('small');
    row.className='mix-row';input.type='checkbox';input.checked=mixSelected.has(r.key);input.disabled=mixRunning||(!input.checked&&mixSelected.size>=mixLimit);
    copy.textContent=r.title;note.textContent=r.collection?'Whole collection · '+r.subtitle:r.subtitle;copy.append(note);row.append(input,copy);root.append(row);
    input.onchange=()=>{if(input.checked&&mixSelected.size<mixLimit)mixSelected.add(r.key);else mixSelected.delete(r.key);mixDraw();};
  }
  if(!mixCandidates.length){const p=document.createElement('p');p.className='small';p.textContent='Open Library, search for music or browse a playlist first, then come back.';root.append(p);}
}
function mixOpen(){
  if(collectionProtected()||phonePaused||!token||mixRunning)return;mixCandidates=mixSources();mixSelected.clear();$('mixSource').value='all';$('mixStatus').textContent='';mixDraw();$('mixDlg').showModal();
}
$('libMix').onclick=mixOpen;$('playerMix').onclick=mixOpen;
$('mixSource').onchange=mixDraw;
$('mixRandom').onclick=()=>{if(mixRunning)return;const items=mixVisible().filter(r=>r.collection||(!isQueued(r.id)&&last?.videoId!==r.id));for(let i=items.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}mixSelected=new Set(items.slice(0,5).map(r=>r.key));mixDraw();};
$('mixClear').onclick=()=>{if(!mixRunning){mixSelected.clear();mixDraw();}};
$('mixClose').onclick=()=>$('mixDlg').close();
$('mixDlg').addEventListener('close',()=>{mixCancel=true;mixSelected.clear();mixCandidates=[];$('mixItems').textContent='';});
$('mixAppend').onclick=async()=>{
  if(mixRunning||!ws?.phoneAuthed||$('app').dataset.pc!=='on'||phonePaused){$('mixStatus').textContent='Connect to your PC first.';return;}
  const sock=ws,identity=calendarIdentity(),site=last?.site,selected=[...mixSelected].map(k=>mixCandidates.find(r=>r.key===k)).filter(Boolean);
  if(!selected.length)return;
  mixRunning=true;mixCancel=false;mixDraw();let sent=0,skipped=0;
  $('mixRandom').disabled=$('mixClear').disabled=$('mixSource').disabled=true;
  try{
    for(const r of selected){
      if(mixCancel||!$('mixDlg').open||ws!==sock||!sock.phoneAuthed||sock.readyState!==1||calendarIdentity()!==identity||phonePaused||$('app').dataset.pc!=='on'||last?.site!==site)break;
      if(!r.collection&&(isQueued(r.id)||last?.videoId===r.id)){skipped++;continue;}
      if(r.collection&&site==='yt'){skipped++;continue;}
      if(!cmd(r.collection?'collection_end':'queue_end',r.id))break;
      sent++;$('mixStatus').textContent='Sent '+sent+' of '+selected.length+' queue requests…';
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    if($('mixDlg').open){$('mixStatus').textContent=sent+' requests sent · '+skipped+' duplicates or unsupported items skipped. Check Up next to confirm. '+(sent+skipped<selected.length?'Remaining items were not sent.':'');mixSelected.clear();}
  }finally{mixRunning=false;$('mixRandom').disabled=$('mixClear').disabled=$('mixSource').disabled=false;mixDraw();}
};
function safeLocalBytes(keys){let bytes=0;try{for(const k of keys){const v=localStorage.getItem(k);if(v!=null)bytes+=2*(k.length+v.length);}}catch{}return bytes;}
function jsonSize(v){try{return 2*JSON.stringify(v).length;}catch{return 0;}}
function phoneCacheKeys(){try{return Object.keys(localStorage).filter(k=>k.startsWith(LIB_KEY));}catch{return [];}}
function phoneCacheDraw(){
  const root=$('phoneCacheRows');root.textContent='';
  const rows=[['Saved library',safeLocalBytes(phoneCacheKeys()),'Cached library sections on this phone',()=>{for(const k of Object.keys(libCache))delete libCache[k];try{for(const k of phoneCacheKeys())localStorage.removeItem(k);}catch{}phoneLibSnapshot=null;$('libList').textContent='';$('libRecentItems').textContent='';$('libRecent').hidden=true;$('libCount').textContent='';$('libMsg').textContent='Cache cleared. Refresh to reload.';}],
  ['Browse cache',browseCache.size?jsonSize([...browseCache.values()]):0,'Session-only artist, album and playlist results',()=>{browseCache.clear();browseReset();}],
  ['Search results',currentResults.length?jsonSize(currentResults):0,'Results from the last search, kept in memory',()=>{currentResults=[];lastQuery='';clearTimeout(searchTimer);$('results').textContent='';$('searchMsg').textContent='';drawSuggest();}],
  ['Search history',safeLocalBytes(['searchHistory']),'Recent searches stored on this phone',()=>{try{localStorage.removeItem('searchHistory');}catch{}drawSuggest();}],
  ['Calendar view cache',calendarAllowed&&calendarOwnerToken===calendarIdentity()&&calendarData?jsonSize(calendarData):0,'In-memory snapshot only; not your Neon backup',()=>{forgetSavedCalendar();if($('calendarDlg').open)drawCalendar();}]];
  for(const [label,size,description,clear] of rows){const row=document.createElement('div'),copy=document.createElement('div'),name=document.createElement('strong'),note=document.createElement('small'),button=document.createElement('button');row.className='cache-row';name.textContent=label;note.textContent=sysBytes(size)+' approx. · '+description;copy.append(name,note);button.type='button';button.className='secondary';button.textContent='Clear';button.disabled=!size;button.onclick=()=>phoneConfirm('Clear '+label.toLowerCase()+'?',description+'. Your account and server data will not be changed.','Clear',()=>{clear();$('phoneCacheNote').textContent=label+' cleared on this phone.';phoneCacheDraw();});row.append(copy,button);root.append(row);}
  $('phoneCacheNote').textContent=$('phoneCacheNote').textContent||'Sizes are estimates. The offline app shell and credentials are not included.';
}
$('phoneCacheRefresh').onclick=phoneCacheDraw;

