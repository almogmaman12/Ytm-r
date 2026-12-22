const $ = (id) => document.getElementById(id);

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function ago(ts) {
  if (!ts) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function say(text, cls) {
  const el = $('msg');
  el.textContent = text;
  el.className = cls || '';
}

function setRow(id, text, cls) {
  const el = $(id);
  el.textContent = text;
  el.className = cls || '';
}

const PC = {
  connected: ['Connected to your relay', 'ok'],
  connecting: ['Connecting…', 'warn'],
  disconnected: ['Lost the connection, retrying…', 'warn'],
  replaced: ['Another tab or computer took over this token', 'warn'],
  'no-tab': ['No YouTube Music tab is open', 'warn'],
  refused: ['The relay refused the PC code. Check it in the box above', 'bad'],
  'needs-code': ['Your relay needs a PC code. Enter it above', 'bad'],
};

function render(s) {
  if (!s) return;
  setRow('s-us', s.userScriptsReady ? 'Local scripts ready' : 'Local scripts unavailable', s.userScriptsReady ? 'ok' : 'bad');
  $('us-help').hidden = true;
  const shell = s.shellBuild || 'Unknown';
  const manifest = s.manifestVersion || chrome.runtime.getManifest().version;
  setRow('s-shell', `${shell} (API ${s.shellApi ?? '?'}) · installed manifest ${manifest}`, shell === manifest ? 'ok' : 'warn');
  $('shell-help').hidden = s.state !== 'needs-shell';
  $('reload-help').hidden = !(s.reloadNeeded && s.state === 'ok');

  let text;
  let cls = '';
  switch (s.state) {
    case 'ok': text = `Bundled version ${s.version} · manual updates`; cls = 'ok'; break;
    case 'offline': text = `Using saved version ${s.version}. ${s.error || "Can't reach the relay"} (checked ${ago(s.checkedAt)})`; cls = 'warn'; break;
    case 'needs-shell': text = `Using version ${s.version}. A newer version is waiting (needs a newer extension)`; cls = 'warn'; break;
    case 'rejected': text = s.error || 'The update was refused'; cls = 'bad'; break;
    case 'fetch-failed': text = s.error || "Can't reach the relay"; cls = 'bad'; break;
    case 'bad-relay': text = s.error || 'The relay address is not valid'; cls = 'bad'; break;
    case 'userscripts-disabled': text = 'Waiting for the Chrome setting'; cls = 'warn'; break;
    case 'not-configured': text = 'Enter your relay address and token, then save'; break;
    default: text = '—';
  }
  setRow('s-ota', text, cls);

  const pc = s.pcStatus && PC[s.pcStatus.state];
  setRow('s-pc', pc ? pc[0] : 'Waiting for a YouTube Music tab', pc ? pc[1] : '');
}

async function refresh() {
  try { render(await chrome.runtime.sendMessage({ type: 'ota-status' })); } catch { /* worker is starting */ }
}

let savedTabRelay = '', savedTabCode = '', savedTabToken = '';
async function load() {
  const c = await chrome.storage.local.get(['relayUrl', 'token', 'allowHttp', 'pcCode', 'agent', 'youtube', 'sound', 'calendar', 'reloadShellAtStartup', 'remoteTabs', 'remoteTabsOrigin','remoteBrowserTools','remoteBrowserScope','remoteSettings','remoteSettingsScope']);
  savedTabRelay=c.relayUrl||'';savedTabCode=c.pcCode||'';savedTabToken=c.token||'';
  $('agent').checked = c.agent !== false;
  $('remoteSettings').checked=c.remoteSettings===true&&c.remoteSettingsScope===savedTabRelay+'|'+savedTabToken;
  $('shellAutoReload').checked = c.reloadShellAtStartup === true;
  $('remoteTabs').checked = c.remoteTabs === true && c.remoteTabsOrigin === c.relayUrl && await chrome.permissions.contains({permissions:['tabs']}).catch(()=>false);
  $('remoteBrowserTools').checked = $('remoteTabs').checked && c.remoteBrowserTools===true && c.remoteBrowserScope===savedTabRelay+'|'+savedTabToken && await chrome.permissions.contains({permissions:['sessions','management']}).catch(()=>false);
  $('calendar').checked = !!c.calendar && await chrome.permissions.contains({ origins: ['https://calendar.google.com/*'] }).catch(() => false);
  const soundAvailable = await chrome.permissions.contains({ permissions: ['debugger'] }).catch(() => false);
  $('sound').checked = !!c.sound && soundAvailable;
  $('sound').disabled = !soundAvailable;
  $('soundHelp').textContent = soundAvailable ? 'Chrome debugging permission is available. Automatic activation is off unless you enable it here.' : 'Reload or re-enable the updated extension in chrome://extensions to approve its debugging permission.';
  $('youtube').checked = !!c.youtube && await chrome.permissions.contains({ origins: ['https://www.youtube.com/*'] }).catch(() => false);
  $('pccode').value = c.pcCode || '';
  if (c.pcCode) $('pcdetails').open = true;
  $('url').value = c.relayUrl || '';
  $('token').value = c.token || '';
  $('allowHttp').checked = !!c.allowHttp;
  refresh();
}

$('remoteSettings').onchange=async()=>{
  if(!unlocked)return;
  const enabled=$('remoteSettings').checked;
  if(enabled&&(!savedTabRelay.startsWith('https://')||!savedTabToken||savedTabCode.length<8||!$('agent').checked||!confirm('Allow your authenticated owner phone and Windows companion to change approved extension preferences? Credentials, agent and browser security permissions stay local.'))){$('remoteSettings').checked=false;return;}
  await chrome.storage.local.set({remoteSettings:enabled,remoteSettingsScope:enabled?savedTabRelay+'|'+savedTabToken:'',...(!enabled?{remoteSettingsBackup:null}:{})});
  say(enabled?'Remote settings enabled.':'Remote settings disabled.','ok');
};
$('remoteTabs').onchange = async () => {
  if(!unlocked)return;
  if($('remoteTabs').checked){
    if(!savedTabRelay.startsWith('https://')||savedTabCode.length<8){$('remoteTabs').checked=false;return say('Save a trusted HTTPS relay and strong PC code before enabling remote tabs.','warn');}
    if(!confirm('Allow authenticated owner phones on '+savedTabRelay+' to list, switch and close ordinary tabs?')){$('remoteTabs').checked=false;return;}
    const ok=await chrome.permissions.request({permissions:['tabs']}).catch(()=>false);
    $('remoteTabs').checked=ok;await chrome.storage.local.set({remoteTabs:ok,remoteTabsOrigin:ok?savedTabRelay:''});say(ok?'Remote tabs enabled for your configured relay.':'Tab permission denied.',ok?'ok':'warn');
  }else{await chrome.storage.local.set({remoteTabs:false,remoteTabsOrigin:'',remoteBrowserTools:false,remoteBrowserScope:''});$('remoteBrowserTools').checked=false;await chrome.permissions.remove({permissions:['tabs','sessions','management']}).catch(()=>{});say('Remote tabs disabled.','ok');}
};
$('remoteBrowserTools').onchange=async()=>{
  if(!unlocked)return;
  if($('remoteBrowserTools').checked){
    if(!$('remoteTabs').checked||!savedTabRelay.startsWith('https://')||!savedTabToken||savedTabCode.length<8){$('remoteBrowserTools').checked=false;return say('Save your HTTPS relay and enable remote tabs first.','warn');}
    if(!confirm('Allow your authenticated owner phone to mute tabs, open web URLs, view and restore recently closed ordinary tabs, and list extensions? Chrome will request sessions and management permissions. Extensions cannot be changed remotely.')){$('remoteBrowserTools').checked=false;return;}
    const ok=await chrome.permissions.request({permissions:['sessions','management']}).catch(()=>false);
    $('remoteBrowserTools').checked=ok;
    await chrome.storage.local.set({remoteBrowserTools:ok,remoteBrowserScope:ok?savedTabRelay+'|'+savedTabToken:''});
    say(ok?'Advanced browser tools enabled.':'Browser permissions declined.',ok?'ok':'warn');
  }else{
    await chrome.storage.local.set({remoteBrowserTools:false,remoteBrowserScope:''});
    await chrome.permissions.remove({permissions:['sessions','management']}).catch(()=>{});
    say('Advanced browser tools disabled.','ok');
  }
};
$('shellAutoReload').onchange = async () => {
  if (!unlocked) return;
  const enabled = $('shellAutoReload').checked;
  try {
    await chrome.storage.local.set({reloadShellAtStartup: enabled});
    say(enabled ? 'Startup shell reload enabled.' : 'Startup shell reload disabled.', 'ok');
  } catch { $('shellAutoReload').checked = !enabled; say('Could not save startup reload setting.', 'bad'); }
};
$('shellReload').onclick = () => {
  if (!unlocked || !confirm('Reload this extension now? Your settings will be kept. Playback controls may reconnect briefly.')) return;
  chrome.runtime.reload();
};
$('calendar').onchange = async () => {
  const origins = ['https://calendar.google.com/*'];
  if ($('calendar').checked) {
    const ok = await chrome.permissions.request({ origins }).catch(() => false);
    $('calendar').checked = ok; await chrome.storage.local.set({ calendar: ok });
    say(ok ? 'Calendar access enabled. Open any Google Calendar tab.' : 'Calendar access denied.', ok ? 'ok' : 'warn');
  } else {
    await chrome.storage.local.set({ calendar: false });
    await chrome.storage.local.remove(['calendarTab','calendarCacheV2']);
    await chrome.permissions.remove({ origins }).catch(() => {});
    say('Calendar sharing stopped.', 'ok');
  }
};
$('calendarOpen').onclick = async () => {
  const res = await chrome.runtime.sendMessage({ type: 'calendar-open' }).catch(() => null);
  if (!res?.ok) say('Enable Calendar access first.', 'warn');
};
$('sound').onchange = async () => {
  const input = $('sound');
  const enabled = input.checked;
  input.disabled = true;
  try {
    const available = await chrome.permissions.contains({ permissions: ['debugger'] });
    if (!available) { input.checked = false; say('Chrome has not granted the debugging permission. Reload or re-enable the extension.', 'warn'); return; }
    await chrome.storage.local.set({ sound: enabled });
    say(enabled ? 'Automatic sound activation enabled.' : 'Automatic sound activation disabled.', 'ok');
  } catch (error) {
    input.checked = !enabled;
    say('Could not save sound setting: ' + (error.message || 'Unknown error'), 'bad');
  } finally { input.disabled = false; }
};
$('youtube').onchange = async () => {
  const origins = ['https://www.youtube.com/*'];
  if ($('youtube').checked) {
    const ok = await chrome.permissions.request({ origins }).catch(() => false);
    $('youtube').checked = ok;
    await chrome.storage.local.set({ youtube: ok });
    say(ok ? 'Regular YouTube is on. Reload any open YouTube tab once.' : 'Chrome did not give the permission, so YouTube stays off.', ok ? 'ok' : 'warn');
  } else {
    await chrome.storage.local.set({ youtube: false });
    await chrome.permissions.remove({ origins }).catch(() => {});
    say('Regular YouTube is off.', 'ok');
  }
};
$('gen').onclick = () => { $('token').value = randomToken(); say('New token. Save it, then enter the same token on your phone.'); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('token').value.trim()); say('Token copied.', 'ok'); } catch { say('Could not copy. Select the token and copy it by hand.', 'bad'); }
};

$('save').onclick = async () => {
  const allowHttp = $('allowHttp').checked;
  let relayUrl;
  try {
    const u = new URL($('url').value.trim());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (local || allowHttp))) throw new Error('scheme');
    relayUrl = u.origin; // drops any pasted path, query or trailing slash
  } catch {
    return say('Enter the relay address, starting with https:// (for example https://your-relay.onrender.com).', 'bad');
  }
  const token = $('token').value.trim();
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) {
    return say('The token needs 20 or more characters: letters, numbers, - and _ only.', 'bad');
  }
  $('url').value = relayUrl;
  $('save').disabled = true;
  say('Saving…');
  const pcCode = $('pccode').value.trim();
  if (pcCode && !/^\S{6,100}$/.test(pcCode)) { $('save').disabled = false; return say('The PC code needs 6 or more characters and no spaces (or leave it empty).', 'bad'); }
  const previous=await chrome.storage.local.get(['relayUrl','token','pcCode']);
  const changed=previous.relayUrl!==relayUrl||previous.token!==token;
  await chrome.storage.local.set({ relayUrl, token, allowHttp, pcCode, agent: $('agent').checked, ...(changed?{remoteTabs:false,remoteTabsOrigin:'',remoteBrowserTools:false,remoteBrowserScope:''}:{}),...(changed||previous.pcCode!==pcCode||!$('agent').checked?{remoteSettings:false,remoteSettingsScope:'',remoteSettingsBackup:null}:{}) });
  if(changed||previous.pcCode!==pcCode||!$('agent').checked)$('remoteSettings').checked=false;
  savedTabRelay=relayUrl;savedTabCode=pcCode;savedTabToken=token;
  if(changed){$('remoteTabs').checked=false;$('remoteBrowserTools').checked=false;await chrome.permissions.remove({permissions:['tabs','sessions','management']}).catch(()=>{});}
  const r = await chrome.runtime.sendMessage({ type: 'ota-check', force: true }).catch(() => null);
  $('save').disabled = false;
  render(r);
  if (r && r.state === 'ok') say('Saved. The remote code is loaded.', 'ok');
  else if (r && r.state === 'userscripts-disabled') say('Saved. Turn on the Chrome setting below to finish.', 'warn');
  else say('Saved, but there is a problem. See the status below.', 'bad');
};

$('check').onclick = async () => {
  $('check').disabled = true;
  say('Checking…');
  const r = await chrome.runtime.sendMessage({ type: 'ota-check', force: false }).catch(() => null);
  $('check').disabled = false;
  render(r);
  say(r && r.state === 'ok' ? 'Up to date.' : '', 'ok');
};

$('open-ext').onclick = () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

chrome.storage.onChanged.addListener((changes, area) => { if (unlocked && area === 'local') {if(changes.ota||changes.pcStatus)refresh();for(const [key,id] of [['reloadShellAtStartup','shellAutoReload'],['calendar','calendar'],['youtube','youtube'],['sound','sound']])if(changes[key])$(id).checked=changes[key].newValue===true;} });
setInterval(() => { if (unlocked) refresh(); }, 3000);

/* ---------- settings password ----------
   A salted PBKDF2 hash is kept in storage.local. The page shows nothing until the password is
   entered, and locks again after it has been in the background for a minute. This keeps casual
   visitors out of the settings; it does not encrypt what is stored (the extension must be able to
   connect on its own), so it is not protection against someone with full control of the PC. */
let unlocked = false;
let fails = 0;
let pairTimer=null,localVaultBusy=false,pairGeneration=0;
async function localVault(action,extra={}){return chrome.runtime.sendMessage({type:'local-password-vault',action,...extra});}
async function drawLocalVault(){
  try{
    const r=await localVault('status');
    $('vaultStatus').textContent=r?.available?'Owner phone passkey is paired; encrypted password copy available.':r?.enrolled?'Owner phone passkey is paired; no recoverable password copy.':'Owner phone passkey is not paired. You can pair locally even if you forget the password.';
    $('recoverStatus').textContent=r?.enrolled?'A passkey is already paired. Open Settings → Passwords & Recovery → Browser extension on your owner phone and reset your password. To replace the pairing, unlock settings and re-enter your current password.':'On your owner phone, open Settings → Passwords & Recovery → Browser extension. Start pairing here, then verify the phone passkey and confirm locally. No old password is needed.';
  }catch{$('vaultStatus').textContent='Recovery status unavailable.';}
}
function closePairUi(){
  pairGeneration++;clearInterval(pairTimer);pairTimer=null;$('vaultKey').value='';$('pairConfirm').disabled=true;
  if($('pairDialog').open)$('pairDialog').close();
}
async function cancelPair(){
  closePairUi();
  try{await localVault('pair-cancel');}catch{}
}
async function startPair(){
  if(document.hidden||$('pairDialog').open||localVaultBusy)return;
  if(!confirm('Pair your own phone locally? An existing recovery enrollment and encrypted copy will be replaced only when you confirm the new verified passkey.'))return;
  localVaultBusy=true;
  try{
    const currentPassword=unlocked?$('vaultCurrent').value:'';
    $('vaultCurrent').value='';
    const r=await localVault('pair-start',{currentPassword});
    if(!r?.ok){const message=r?.error==='Authentication failed'?'The guarded HTTPS owner connection must be available. Connect your owner phone and try again.':r?.error||'Pairing is unavailable.';if(unlocked)say(message,'bad');else $('lockMsg').textContent=message;return;}
    if(document.hidden){await cancelPair();return;}
    const generation=++pairGeneration;
    $('vaultKey').value=r.recoveryKey;$('pairMessage').textContent='Waiting for your owner phone to verify its passkey…';$('pairConfirm').disabled=true;
    $('pairDialog').showModal();
    let polling=false;
    pairTimer=setInterval(async()=>{
      if(polling||generation!==pairGeneration)return;
      if(document.hidden||Date.now()>=r.expires){await cancelPair();return;}
      polling=true;
      try{
        const status=await localVault('pair-status');
        if(generation!==pairGeneration)return;
        if(!status?.pairing){closePairUi();return;}
        const ready=status.ready===true&&/^[0-9A-F]{16}$/.test(status.fingerprint||'');
        $('pairConfirm').disabled=!ready;
        $('pairMessage').textContent=ready?'Phone passkey verified. Compare this fingerprint with your phone before confirming: '+status.fingerprint:'Waiting for your owner phone to verify its passkey…';
      }catch{if(generation===pairGeneration){$('pairConfirm').disabled=true;$('pairMessage').textContent='Cannot verify pairing status. Try again.';}}
      finally{polling=false;}
    },800);
  }catch{if(unlocked)say('Pairing could not be started.','bad');else $('lockMsg').textContent='Pairing could not be started.';}
  finally{localVaultBusy=false;}
}
$('pairConfirm').onclick=async()=>{
  if(document.hidden||localVaultBusy||$('pairConfirm').disabled)return;
  localVaultBusy=true;$('pairConfirm').disabled=true;
  try{
    const r=await localVault('pair-confirm');
    if(!r?.ok){$('pairMessage').textContent='Pairing confirmation failed. Cancel and try again.';return;}
    closePairUi();await drawLocalVault();
    const message='Owner phone paired. You can now securely manage or reset this password from your phone.';
    if(unlocked)say(message,'ok');else $('lockMsg').textContent=message;
  }catch{$('pairMessage').textContent='Pairing confirmation failed. Cancel and try again.';}
  finally{localVaultBusy=false;}
};
$('pairCancel').onclick=cancelPair;
$('pairDialog').addEventListener('cancel',e=>{e.preventDefault();cancelPair();});
let hiddenAt = 0;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((x) => parseInt(x, 16)));
async function derive(pw, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 }, key, 256));
}
async function makeLock(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: hex(salt), hash: await derive(pw, salt) };
}
function showLock(mode) {
  unlocked = false;
  $('app').hidden = true;
  $('lock').hidden = false;
  const first = mode === 'set';
  $('lockTitle').textContent = first ? 'Set a password' : 'Locked';
  $('lockText').textContent = first
    ? 'Choose a password for this extension\'s settings. You will need it every time you open them.'
    : 'Enter the password to open the settings.';
  $('pw1Label').textContent = first ? 'New password (8 or more characters)' : 'Password';
  $('pw1').autocomplete = first ? 'new-password' : 'current-password';
  $('pw2Wrap').hidden = !first;
  $('lockGo').textContent = first ? 'Set password' : 'Unlock';
  $('lockHint').textContent = first ? 'Password hashes cannot be decrypted. After setup, pair your owner phone to enable secure passkey recovery.' : 'Existing password hashes cannot be decrypted. Use your paired owner phone or pair it locally to reset the password.';
  $('recoverToggle').hidden=first;$('recoverPanel').hidden=true;
  if($('pairDialog').open)cancelPair();clearVaultFields();
  if(!first)drawLocalVault();
  $('pw1').value = ''; $('pw2').value = ''; $('lockMsg').textContent = '';
  setTimeout(() => $('pw1').focus(), 50);
}
function open_() {
  unlocked = true;
  $('lock').hidden = true;
  $('app').hidden = false;
  $('pw1').value = ''; $('pw2').value = '';
  load();drawLocalVault();
}
async function gate() {
  const { lock } = await chrome.storage.local.get('lock');
  if (!lock || !lock.hash) showLock('set'); else showLock('enter');
}
$('lockGo').onclick = async () => {
  const { lock } = await chrome.storage.local.get('lock');
  const pw = $('pw1').value;
  const msg = $('lockMsg');
  msg.className = 'msg bad';
  if (!lock || !lock.hash) {
    if (pw.length < 8) return (msg.textContent = 'Use 8 or more characters.');
    if (pw !== $('pw2').value) return (msg.textContent = 'The two passwords do not match.');
    $('lockGo').disabled = true;
    await chrome.storage.local.set({ lock: await makeLock(pw) });
    $('lockGo').disabled = false;
    return open_();
  }
  $('lockGo').disabled = true;
  const ok = (await derive(pw, unhex(lock.salt))) === lock.hash;
  const latest=(await chrome.storage.local.get('lock')).lock;
  if (ok && latest?.hash===lock.hash && latest?.salt===lock.salt) { fails = 0; $('lockGo').disabled = false; return open_(); }
  fails++;
  msg.textContent = 'Wrong password.';
  $('pw1').value = '';
  // Slow repeated guessing down: 1s after the first miss, doubling up to 30s.
  const wait = Math.min(30, 2 ** (fails - 1));
  setTimeout(() => { $('lockGo').disabled = false; }, wait * 1000);
};
for (const id of ['pw1', 'pw2']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lockGo').click(); });
function clearVaultFields(){for(const id of ['vaultCurrent','newpw','confirmNewpw'])$(id).value='';}
async function runLocalVault(action,extra={}) {
  if(localVaultBusy||!unlocked)return;
  localVaultBusy=true;
  try{
    const result=await localVault(action,{currentPassword:$('vaultCurrent').value,...extra});
    if(!result?.ok)return say(result?.error||'Password operation failed.','bad');
    if(action==='disable'){say('Phone recovery disabled.','ok');}
    else {say('Password changed. Unlock with your new password. Pair your phone again to enable recovery.','ok');await gate();}
    await drawLocalVault();
  }catch{say('Password operation failed.','bad');}
  finally{clearVaultFields();localVaultBusy=false;}
}
$('changepw').onclick=()=>{if(!unlocked||!confirm('Set the new password and disable any previously paired phone?'))return;runLocalVault('change',{password:$('newpw').value,confirmation:$('confirmNewpw').value});};
$('vaultEnroll').onclick=()=>{if(unlocked)startPair();};
$('vaultDisable').onclick=()=>{if(!unlocked||!confirm('Delete the encrypted copy and revoke phone recovery?'))return;runLocalVault('disable');};
$('recoverToggle').onclick=()=>{$('recoverPanel').hidden=!$('recoverPanel').hidden;if(!$('recoverPanel').hidden)drawLocalVault();};
$('recoverGo').onclick=()=>{if(!unlocked)startPair();};
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&changes.lock?.oldValue?.hash&&!localVaultBusy){if(unlocked)gate().then(()=>{$('lockMsg').textContent='Password changed. Unlock with your new password.';});else $('lockMsg').textContent='Password changed. Unlock with your new password.';}
  if(area==='local'&&changes.passwordVault)drawLocalVault();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {hiddenAt = Date.now();if($('pairDialog').open)cancelPair();clearVaultFields();}
  else if (unlocked && hiddenAt && Date.now() - hiddenAt > 60000) gate();
});
window.addEventListener('pagehide',()=>{if($('pairDialog').open)cancelPair();});

gate();
