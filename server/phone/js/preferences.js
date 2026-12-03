/* Portable, non-secret phone preferences and transactional onboarding. */
const phonePrefAllowed={theme:['dark','black','midnight','forest','plum','warm'],accent:['auto','purple','blue','green','rose','amber','teal'],density:['normal','compact'],polling:['adaptive','standard','economy'],haptics:['0','1'],gestures:['0','1'],grid:['0','1']};
const phonePrefDefaults={theme:'dark',accent:'auto',density:'normal',polling:'adaptive',haptics:'1',gestures:'1',grid:'0'};
function portablePhonePrefs(){const out={};for(const k of Object.keys(phonePrefAllowed)){const v=phoneRead(k,phonePrefDefaults[k]);out[k]=phonePrefAllowed[k].includes(v)?v:phonePrefDefaults[k];}return {version:1,preferences:out,layout:dashboardNormalize(dashboardPrefs)};}
function normalizePortablePhonePrefs(data){
  if(!data||data.version!==1||!data.preferences||typeof data.preferences!=='object'||Array.isArray(data.preferences)||!data.layout||typeof data.layout!=='object'||Array.isArray(data.layout))throw Error('Unsupported phone preferences file.');
  const preferences={};for(const k of Object.keys(phonePrefAllowed)){const v=data.preferences[k];if(!phonePrefAllowed[k].includes(v))throw Error('Invalid preference: '+k);preferences[k]=v;}
  return {version:1,preferences,layout:dashboardNormalize(data.layout)};
}
function applyPortablePhonePrefs(data){
  const clean=normalizePortablePhonePrefs(data);
  for(const [k,v] of Object.entries(clean.preferences)){phoneWrite(k,v);phoneAppearanceAppliers[k]?.(v);}
  $('phoneHaptics').checked=clean.preferences.haptics==='1';$('phoneGestures').checked=clean.preferences.gestures==='1';phoneLibraryGrid=clean.preferences.grid==='1';phoneLayout();
  dashboardPrefs=clean.layout;dashboardSave();pollPolicyRefresh();
}
let onboardPage=0,onboardOriginal=null;
function openOnboarding(){
  if($('settings').open)$('settings').close();
  onboardOriginal=portablePhonePrefs();const p=onboardOriginal.preferences;
  $('onboardTheme').value=p.theme;$('onboardAccent').value=p.accent;$('onboardDensity').value=p.density;$('onboardLanding').value=onboardOriginal.layout.landing;$('onboardHaptics').checked=p.haptics==='1';$('onboardGestures').checked=p.gestures==='1';$('onboardPolling').value=p.polling;
  onboardPage=0;drawOnboarding();$('onboardDlg').showModal();
}
function drawOnboarding(){
  const d=$('onboardDlg');d.dataset.previewTheme=$('onboardTheme').value;d.dataset.previewAccent=$('onboardAccent').value;
  $('onboardStep').textContent='Step '+(onboardPage+1)+' of 3';$('onboardHeading').textContent=['Make it yours','Choose your layout','Review & apply'][onboardPage];
  d.querySelectorAll('[data-onboard-step]').forEach(el=>el.hidden=Number(el.dataset.onboardStep)!==onboardPage);
  $('onboardBack').textContent=onboardPage?'Back':'Cancel';$('onboardNext').textContent=onboardPage===2?'Apply preferences':'Next';
  $('onboardLayoutPreview').textContent=($('onboardLanding').value==='dashboard'?'Home dashboard':'Now playing')+' · '+$('onboardDensity').selectedOptions[0].textContent;
  $('onboardReview').textContent='Theme: '+$('onboardTheme').selectedOptions[0].textContent+' · Accent: '+$('onboardAccent').selectedOptions[0].textContent+' · '+$('onboardLayoutPreview').textContent+' · '+$('onboardPolling').selectedOptions[0].textContent+' polling.';
}
for(const id of ['onboardTheme','onboardAccent','onboardDensity','onboardLanding','onboardHaptics','onboardGestures','onboardPolling'])$(id).onchange=drawOnboarding;
$('onboardBack').onclick=()=>{if(onboardPage){onboardPage--;drawOnboarding();}else $('onboardDlg').close();};
$('onboardClose').onclick=()=>$('onboardDlg').close();
$('onboardNext').onclick=()=>{if(onboardPage<2){onboardPage++;drawOnboarding();return;}const draft=portablePhonePrefs();Object.assign(draft.preferences,{theme:$('onboardTheme').value,accent:$('onboardAccent').value,density:$('onboardDensity').value,polling:$('onboardPolling').value,haptics:$('onboardHaptics').checked?'1':'0',gestures:$('onboardGestures').checked?'1':'0'});draft.layout.landing=$('onboardLanding').value;applyPortablePhonePrefs(draft);$('onboardDlg').close();toast('Preferences applied.');};
$('setupPreview').onclick=$('appearanceWizard').onclick=openOnboarding;
function trustedRelayOrigin(value){try{const u=new URL(String(value).trim());if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||u.origin===location.origin)return '';return u.origin;}catch{return '';}}
function migrationDraw(){const origin=trustedRelayOrigin($('migrationUrl').value);$('migrationSecretExport').disabled=!origin||!credentialOwner();$('migrationStatus').textContent=origin?'Destination: '+origin:'Enter a different HTTPS relay origin without a path or credentials.';$('migrationOpenNew').disabled=!origin||!$('migrationDeploy').checked||!$('migrationBackup').checked||!$('migrationConfigured').checked;}
$('relayMigrationOpen').onclick=()=>{if(!credentialOwner()){toast('Connected owner access required.');return;}$('settings').close();$('migrationUrl').value='';for(const id of ['migrationDeploy','migrationBackup','migrationConfigured','migrationVerify'])$(id).checked=false;migrationDraw();$('migrationDlg').showModal();};
$('migrationClose').onclick=()=>$('migrationDlg').close();$('migrationUrl').oninput=migrationDraw;for(const id of ['migrationDeploy','migrationBackup','migrationConfigured','migrationVerify'])$(id).onchange=migrationDraw;
$('migrationExport').onclick=()=>{const blob=new Blob([JSON.stringify(portablePhonePrefs(),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ytm-remote-preferences.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Preferences export requested. Confirm the file was saved.');};
$('migrationOpenNew').onclick=()=>{const origin=trustedRelayOrigin($('migrationUrl').value);if(!origin||$('migrationOpenNew').disabled)return;if(confirm('Open '+origin+'? Verify that you own and trust this relay before entering any credentials.'))window.open(origin,'_blank','noopener,noreferrer');};
$('relayImport').onclick=$('setupImport').onclick=()=>$('phonePrefsFile').click();
$('phonePrefsFile').onchange=async()=>{const input=$('phonePrefsFile'),file=input.files?.[0];input.value='';if(!file)return;try{if(file.size>65536)throw Error('File too large.');const data=normalizePortablePhonePrefs(JSON.parse(await file.text()));if(!confirm('Apply appearance, interaction, refresh and dashboard preferences from this file? Connection credentials will not change.'))return;applyPortablePhonePrefs(data);toast('Phone preferences imported.');}catch(e){toast(e.message||'Invalid preferences file.');}};
/* Adapt optional status polling without changing WebSocket keepalive or command timing. */
let pcPollFailures=0;
function pollMode(){const v=phoneRead('polling','adaptive');return phonePrefAllowed.polling.includes(v)?v:'adaptive';}
function pollInterval(kind){
  const mode=pollMode();
  if(kind==='update')return mode==='standard'?180000:mode==='economy'?900000:600000;
  if(kind==='dashboard')return mode==='standard'?30000:mode==='economy'?60000:dashboardNative?.online&&dashboardNative?.state?45000:30000;
  return mode==='economy'?90000:60000;
}
function pcPollDelay(ready,action){if(ready)pcPollFailures=0;else pcPollFailures=Math.min(4,pcPollFailures+1);if(action)return 5000;if(ready)return pollInterval('pc');if(pollMode()==='standard')return 5000;return Math.min(pollMode()==='economy'?60000:30000,5000*Math.pow(2,Math.max(0,pcPollFailures-1)));}
function pollPolicyRefresh(){$('pollMode').value=pollMode();$('pollNote').textContent=({adaptive:'Stable dashboards refresh less often. Offline PC checks back off from 5 to 30 seconds.',standard:'Standard status intervals; offline PC checks every 5 seconds.',economy:'Fewer automatic status and update checks. Offline PC checks back off up to 60 seconds.'})[pollMode()]+' Manual refresh and heartbeat are unchanged.';pcNextPollAt=0;dashboardLastRequest=0;}
$('pollMode').onchange=()=>{phoneWrite('polling',$('pollMode').value);pollPolicyRefresh();};
pollPolicyRefresh();

/* Owner credential tools. The relay never returns deployment environment variables. */
function credentialOwner(){return !!getToken()&&!!getCode()&&ws?.phoneAuthed===true&&ws.readyState===1&&!phonePaused;}
let credentialTimer=null;
function credentialHide(){clearTimeout(credentialTimer);$('credentialValues').hidden=true;for(const id of ['credentialUnlock','credentialToken','credentialCode'])$(id).value='';$('credentialNote').textContent='';}
$('ownerCredentialOpen').onclick=()=>{if(!credentialOwner()){toast('Connected owner access required.');return;}$('settings').close();credentialHide();$('credentialDlg').showModal();};
$('credentialClose').onclick=()=>$('credentialDlg').close();$('credentialDlg').addEventListener('close',credentialHide);
new MutationObserver(()=>{if($('credentialDlg').open&&!credentialOwner())credentialHide();}).observe($('status'),{childList:true,subtree:true,characterData:true});
$('credentialReveal').onclick=()=>{if(!credentialOwner()||$('credentialUnlock').value!==getCode()){$('credentialNote').textContent='Owner authentication required. Check the access code.';$('credentialUnlock').value='';return;}$('credentialUnlock').value='';$('credentialToken').value=getToken();$('credentialCode').value=getCode();$('credentialValues').hidden=false;clearTimeout(credentialTimer);credentialTimer=setTimeout(credentialHide,60000);};
async function copyOwnerCredential(id){if(!credentialOwner()||$('credentialValues').hidden)return;try{await navigator.clipboard.writeText($(id).value);toast('Copied. Clear your clipboard when finished.');}catch{toast('Clipboard unavailable. Select the value to copy manually.');}}
$('credentialCopyToken').onclick=()=>copyOwnerCredential('credentialToken');$('credentialCopyCode').onclick=()=>copyOwnerCredential('credentialCode');
const MIGRATION_ROUNDS=600000;
const migrationEncode=new TextEncoder(),migrationDecode=new TextDecoder();
function migrationB64(bytes){let text='';for(const byte of new Uint8Array(bytes))text+=String.fromCharCode(byte);return btoa(text);}
function migrationUnb64(value,max){if(typeof value!=='string'||value.length>max*2||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error('Invalid encrypted package.');const out=Uint8Array.from(atob(value),c=>c.charCodeAt(0));if(out.length>max)throw Error('Package too large.');return out;}
async function migrationKey(password,salt){const raw=await crypto.subtle.importKey('raw',migrationEncode.encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:MIGRATION_ROUNDS},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
function migrationOrigin(value){const u=new URL(value);if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)throw Error('Invalid relay origin.');return u.origin;}
async function sealMigration(data,password){
  if(typeof password!=='string'||password.length<12||password.length>512)throw Error('Use a package password of 12–512 characters.');
  const destination=migrationOrigin(data.destination),salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await migrationKey(password,salt),aad=migrationEncode.encode('ytmr-migration-v1|'+destination);
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,migrationEncode.encode(JSON.stringify(data)));
  return {format:'ytmr-migration-v1',destination,salt:migrationB64(salt),iv:migrationB64(iv),ciphertext:migrationB64(ciphertext)};
}
async function openMigration(envelope,password,origin){
  if(!envelope||envelope.format!=='ytmr-migration-v1'||migrationOrigin(envelope.destination)!==origin)throw Error('Package is for a different relay. Open its exact trusted HTTPS origin.');
  if(typeof password!=='string'||password.length<12||password.length>512)throw Error('Enter the package password.');
  const salt=migrationUnb64(envelope.salt,16),iv=migrationUnb64(envelope.iv,12),ciphertext=migrationUnb64(envelope.ciphertext,65536);
  if(salt.length!==16||iv.length!==12||ciphertext.length<17)throw Error('Invalid encrypted package.');
  let data;try{const key=await migrationKey(password,salt);data=JSON.parse(migrationDecode.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:migrationEncode.encode('ytmr-migration-v1|'+origin)},key,ciphertext)));}catch{throw Error('Incorrect password or damaged package.');}
  if(data?.version!==1||data.destination!==origin||!TOKEN_RE.test(data.token)||typeof data.token!=='string'||data.token.length>256||typeof data.accessCode!=='string'||!data.accessCode||data.accessCode.length>1024)throw Error('Invalid connection details.');
  const secrets={};for(const key of ['PC_CODE','DATABASE_URL','VAPID_PRIVATE_JWK','notes']){const v=data.secrets?.[key];if(typeof v==='string'&&v.length<=8192)secrets[key]=v;}
  return {version:1,destination:origin,token:data.token,accessCode:data.accessCode,secrets,prefs:normalizePortablePhonePrefs(data.prefs)};
}
let secureMigrationMode='',secureMigrationTarget='',secureMigrationData=null,secureMigrationEpoch=0,secureMigrationTimer=null;
function secureMigrationClear(){secureMigrationEpoch++;clearTimeout(secureMigrationTimer);secureMigrationData=null;for(const id of ['secureMigrationCode','secureMigrationPC','secureMigrationDB','secureMigrationPush','secureMigrationOther','secureMigrationPassword','secureMigrationConfirm','secureMigrationFile','secureMigrationValues'])$(id).value='';$('secureMigrationReview').hidden=true;$('secureMigrationRun').disabled=false;$('secureMigrationRun').hidden=false;$('secureMigrationStatus').textContent='';}
function secureMigrationOpen(mode,target=''){
  secureMigrationClear();secureMigrationMode=mode;secureMigrationTarget=target;
  $('secureMigrationExportFields').hidden=mode!=='export';$('secureMigrationImportFields').hidden=mode!=='import';$('secureMigrationConfirmWrap').hidden=mode!=='export';$('secureMigrationBack').hidden=mode!=='export';$('secureMigrationRun').textContent=mode==='export'?'Encrypt & download':'Decrypt & review';
  $('secureMigrationIntro').textContent=mode==='export'?'Destination: '+target+'. Your room token and phone access code are included. Optional deployment secrets are encrypted locally with AES-GCM. Keep the password separate.':'Restore only on the exact trusted destination. The file is decrypted on this phone, and hosting credentials are not transmitted.';
  $('secureMigrationDlg').showModal();
}
$('migrationSecretExport').onclick=()=>{const target=trustedRelayOrigin($('migrationUrl').value);if(!credentialOwner()||!target)return;$('migrationDlg').close();secureMigrationOpen('export',target);};
$('setupCredentialImport').onclick=()=>{if(getToken()||getDevice()){toast('Restore only on an unconnected destination phone.');return;}secureMigrationOpen('import');};
$('secureMigrationBack').onclick=()=>{$('secureMigrationDlg').close();if(credentialOwner()){migrationDraw();$('migrationDlg').showModal();}};
$('secureMigrationClose').onclick=()=>$('secureMigrationDlg').close();$('secureMigrationDlg').addEventListener('close',secureMigrationClear);
$('secureMigrationRun').onclick=async()=>{
  const epoch=secureMigrationEpoch,mode=secureMigrationMode,password=$('secureMigrationPassword').value;
  $('secureMigrationRun').disabled=true;$('secureMigrationStatus').textContent='Processing locally…';
  try{
    if(!crypto.subtle)throw Error('HTTPS is required for encrypted migration.');
    if(mode==='export'){
      if(!credentialOwner()||$('secureMigrationCode').value!==getCode())throw Error('Re-enter the current owner access code.');
      if(password!==$('secureMigrationConfirm').value)throw Error('Package passwords do not match.');
      const data={version:1,destination:secureMigrationTarget,token:getToken(),accessCode:getCode(),prefs:portablePhonePrefs(),secrets:{PC_CODE:$('secureMigrationPC').value,DATABASE_URL:$('secureMigrationDB').value,VAPID_PRIVATE_JWK:$('secureMigrationPush').value,notes:$('secureMigrationOther').value}};
      if(data.token.length>256||data.accessCode.length>1024||Object.values(data.secrets).some(v=>v.length>8192))throw Error('Credential field too large.');
      const envelope=await sealMigration(data,password);
      if(epoch!==secureMigrationEpoch||!$('secureMigrationDlg').open||!credentialOwner())return;
      const blob=new Blob([JSON.stringify(envelope)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ytm-remote-migration.encrypted.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      secureMigrationClear();$('secureMigrationStatus').textContent='Encrypted package download requested. Keep it and its password safe. Return to the checklist and confirm the file was saved. The old relay is unchanged.';
    }else{
      if(getToken()||getDevice())throw Error('Restore on a fresh, unconnected destination.');
      const file=$('secureMigrationFile').files?.[0];if(!file||file.size>131072)throw Error('Choose a valid encrypted file (up to 128 KB).');
      const data=await openMigration(JSON.parse(await file.text()),password,location.origin);
      if(epoch!==secureMigrationEpoch||!$('secureMigrationDlg').open)return;
      secureMigrationData=data;$('secureMigrationPassword').value='';$('secureMigrationFile').value='';
      $('secureMigrationValues').value=JSON.stringify({ROOM_TOKEN:data.token,ACCESS_CODE:data.accessCode,...data.secrets},null,2);
      $('secureMigrationReview').hidden=false;$('secureMigrationRun').hidden=true;$('secureMigrationStatus').textContent='Verified. Secrets are visible for 60 seconds. Restore only after configuring the destination.';
      secureMigrationTimer=setTimeout(()=>{secureMigrationClear();$('secureMigrationStatus').textContent='Review expired. Decrypt the package again.';},60000);
    }
  }catch(e){if(epoch===secureMigrationEpoch)$('secureMigrationStatus').textContent=e.message||'Migration failed.';}
  finally{if(epoch===secureMigrationEpoch)$('secureMigrationRun').disabled=false;}
};
$('secureMigrationApply').onclick=()=>{
  const data=secureMigrationData;if(!data||data.destination!==location.origin||getToken()||getDevice())return;
  if(!confirm('Restore the owner phone on '+location.origin+' and authenticate using the imported room token and access code?'))return;
  applyPortablePhonePrefs(data.prefs);setToken(data.token);setCode(data.accessCode);$('secureMigrationDlg').close();secureMigrationClear();show();
};
document.addEventListener('visibilitychange',()=>{if(document.hidden){credentialHide();if($('secureMigrationDlg').open){secureMigrationClear();$('secureMigrationStatus').textContent='Sensitive values cleared while app was hidden.';}}});
/* Bounded self-healing. Keep local watchdog recovery separate from phone repair. */
let healFault='',healSince=0,healAttempts=0,healNext=0,healPending=false,healHistory=[];
function healRecord(text){healHistory.unshift({at:Date.now(),text});healHistory=healHistory.slice(0,12);healDraw();}
function healDraw(){
  $('healEnabled').checked=phoneRead('healEnabled','0')==='1';$('healWake').checked=phoneRead('healWake','0')==='1';$('healWake').disabled=!$('healEnabled').checked;
  $('healState').textContent=healPending?'Recovery requested; checking for reconnection.':healFault?(healFault==='relay'?'Relay connection unavailable.':healFault==='internet'?'Phone is offline; waiting for internet.':healFault==='music'?'Music tab unavailable; Chrome helper connected.':'PC or Chrome helper unavailable, or automatic music wake disabled; local watchdog handles recovery.'):'No fault observed on this phone.';
  const root=$('healLog');root.replaceChildren();for(const item of healHistory){const li=document.createElement('li');li.textContent=new Date(item.at).toLocaleTimeString()+' · '+item.text;root.append(li);}
}
function healDecision({online,authed,music,helper,wake,why,autoWake}){if(!online)return 'internet';if(!authed)return 'relay';if(music)return '';if(helper&&wake&&why==='tab'&&autoWake)return 'music';return 'pc';}
function healTick(manual=false){
  if(document.hidden||phonePaused||!getToken()||!getCode()||needCode||$('migrationDlg').open||$('secureMigrationDlg').open||$('credentialDlg').open||pcPendingAction||appCheckInFlight||updateBusy)return;
  if(!manual&&phoneRead('healEnabled','0')!=='1')return;
  const now=Date.now(),fault=healDecision({online:navigator.onLine!==false,authed:ws?.phoneAuthed===true&&ws.readyState===1,music:$('app').dataset.pc==='on',helper:helperOn,wake:$('app').dataset.wake==='on',why:seenWhy,autoWake:phoneRead('healEnabled','0')==='1'&&phoneRead('healWake','0')==='1'});
  if(fault!==healFault){if(healPending){healPending=false;healRecord(fault?'Previous repair ended; current fault changed.':'Verified recovery: connection restored.');}healFault=fault;healSince=now;healAttempts=0;healNext=0;}
  if(!fault){if(manual)healRecord('Check complete: relay and music connected.');healDraw();return;}
  if(fault==='internet'||fault==='pc'){if(manual)healRecord(fault==='internet'?'Phone offline; waiting for internet.':'PC/helper offline or music wake not authorized; no disruptive action taken.');healDraw();return;}
  if(healAttempts>=3&&now>=healNext&&healPending){healPending=false;healRecord('Recovery limit reached. Check the PC or relay manually.');}
  if(manual){healRecord('Diagnosis: '+fault+'; automatic repair is '+(phoneRead('healEnabled','0')==='1'?'enabled.':'disabled.'));return;}
  if(now-healSince<45000||now<healNext||healAttempts>=3){healDraw();return;}
  // Do not interrupt an existing authentication attempt or a pending update/control action.
  if(fault==='relay'&&ws&&ws.readyState<=1){healDraw();return;}
  healAttempts++;healNext=now+Math.min(300000,60000*Math.pow(2,healAttempts-1));healPending=true;
  if(fault==='relay'){healRecord('Requesting phone relay reconnect (attempt '+healAttempts+').');probe();}
  else if(credentialOwner()&&helperOn&&$('app').dataset.wake==='on'){healRecord('Requesting approved music-tab recovery (attempt '+healAttempts+').');rawCmd('open_music');}
  healDraw();
}
$('healEnabled').onchange=()=>{phoneWrite('healEnabled',$('healEnabled').checked?'1':'0');healFault='';healPending=false;healAttempts=0;healDraw();};
$('healWake').onchange=()=>{if($('healWake').checked&&!confirm('Allow automatic reopening of a missing YouTube Music tab after a sustained outage?'))$('healWake').checked=false;phoneWrite('healWake',$('healWake').checked?'1':'0');healDraw();};
$('healCheck').onclick=()=>healTick(true);$('healClear').onclick=()=>{healHistory=[];healDraw();};
setInterval(()=>healTick(),15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)healTick();});healDraw();


