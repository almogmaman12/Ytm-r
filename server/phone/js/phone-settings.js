/* ---------- options on this phone ---------- */
const getOpt = (k) => { try { return localStorage.getItem('opt_' + k) === '1'; } catch { return false; } };
const setOpt = (k, on) => { try { on ? localStorage.setItem('opt_' + k, '1') : localStorage.removeItem('opt_' + k); } catch {} };

function getVolMax() { try { return Math.min(100, Math.max(20, Number(localStorage.getItem('volMax')) || 100)); } catch { return 100; } }
function applyVolMax() {
  const m = getVolMax();
  $('vol').max = m; $('volMax').value = m;
  $('volMaxLbl').textContent = m >= 100 ? 'No limit' : m + '%';
  if (last && last.volume != null && !volDragging) $('vol').value = Math.min(last.volume, m);
  phoneVolume();
}
$('volMax').oninput = (e) => { try { localStorage.setItem('volMax', e.target.value); } catch {} applyVolMax(); };

// Keep the screen on
let wakeLock = null;
async function syncWake() {
  try {
    if (getOpt('keepOn') && document.visibilityState === 'visible' && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!getOpt('keepOn') && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
document.addEventListener('visibilitychange', syncWake);
$('optKeepOn').onchange = (e) => { setOpt('keepOn', e.target.checked); syncWake(); };

// Lock-screen / notification controls: Android shows them for a page that is playing sound, so a
// silent loop plays while this is on. The buttons then drive the PC.
let silent = null, mediaKey = '';
function silentWav() {
  const n = 8000, buf = new ArrayBuffer(44 + n), dv = new DataView(buf);
  const w = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true);
  dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, 'data'); dv.setUint32(40, n, true);
  new Uint8Array(buf, 44).fill(128);   // 8-bit silence
  return new Blob([buf], { type: 'audio/wav' });
}
function setupMedia() {
  const ms = navigator.mediaSession;
  const on = (name, fn) => { try { ms.setActionHandler(name, fn); } catch {} };
  on('play', () => cmd('play'));
  on('pause', () => cmd('pause'));
  on('previoustrack', () => cmd('previous'));
  on('nexttrack', () => cmd('next'));
  on('seekbackward', () => cmd('skip', -10));
  on('seekforward', () => cmd('skip', 10));
  on('seekto', (d) => { if (d && isFinite(d.seekTime)) cmd('seek', Math.round(d.seekTime)); });
}
function syncMedia() {
  if (!('mediaSession' in navigator)) return;
  if(protectedPlaybackMode&&protectedPlaybackSeenAt===null){if(silent&&!silent.paused)silent.pause();mediaKey='';try{navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState='none';navigator.mediaSession.setPositionState();}catch{}return;}
  if(phonePaused){if(silent&&!silent.paused)silent.pause();return;}
  if (!getOpt('media')) { if (silent && !silent.paused) silent.pause(); return; }
  if (!silent) { silent = new Audio(URL.createObjectURL(silentWav())); silent.loop = true; setupMedia(); }
  if (last && last.title && silent.paused) silent.play().catch(() => {});   // needs a tap first after a reload
  if (!last) return;
  const ms = navigator.mediaSession;
  const key = [last.title, last.artist, last.art].join('|');
  if (key !== mediaKey) {
    mediaKey = key;
    try { ms.metadata = new MediaMetadata({ title: last.title || 'Nothing playing', artist: last.artist || '', artwork: last.art ? [{ src: last.art, sizes: '512x512' }] : [] }); } catch {}
  }
  ms.playbackState = last.playing ? 'playing' : 'paused';
  try { if (last.duration) ms.setPositionState({ duration: last.duration, position: Math.min(last.position || 0, last.duration), playbackRate: last.speed || 1 }); } catch {}
}
document.addEventListener('pointerdown', () => { if (!phonePaused && getOpt('media') && silent && silent.paused && last && last.title) silent.play().catch(() => {}); }, { passive: true });
$('optMedia').onchange = (e) => { setOpt('media', e.target.checked); syncMedia(); if (e.target.checked && !('mediaSession' in navigator)) toast('This browser has no lock-screen controls.'); };

$('optMedia').checked = getOpt('media');
$('optKeepOn').checked = getOpt('keepOn');
applyVolMax();
syncWake();

$('closeSettings').onclick = () => $('settings').close();
$('forget').onclick = () => {
  $('settings').close();
  setToken(null);
  drop();
  token = null; last = null; artUrl = '';
  resetColour();
  show();
};

/* ---------- phone-only presentation and interactions ---------- */
function phoneRead(k,d){try{return localStorage.getItem('phone_'+k)??d;}catch{return d;}}
function phoneWrite(k,v){try{localStorage.setItem('phone_'+k,String(v));}catch{}}
function phoneVolume(){const el=$('vol'),n=Number(el.value)||0;$('volumeValue').textContent=n+'%';el.style.setProperty('--vol-pct',100*n/(Number(el.max)||100)+'%');const mini=$('expandedVolume');mini.max=el.max;if(!mini.closest('.phone-range')?.querySelector('[data-slider-active]'))mini.value=el.value;$('expandedVolumeLabel').textContent=n+'%';mini.style.setProperty('--mini-pct',100*Number(mini.value)/Math.max(1,Number(mini.max))+'%');}
const phoneAppearanceAppliers={};
function phoneAppearance(key,selector,allowed,fallback){
  const buttons=Array.from(document.querySelectorAll(selector+' button'));
  const apply=v=>{if(!allowed.includes(v))v=fallback;root.dataset['phone'+key[0].toUpperCase()+key.slice(1)]=v;buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset[key]===v)));};
  phoneAppearanceAppliers[key]=apply;apply(phoneRead(key,fallback));buttons.forEach(b=>b.onclick=()=>{phoneWrite(key,b.dataset[key]);apply(b.dataset[key]);buzz();});
}
phoneAppearance('theme','#phoneThemes',['dark','black','midnight','forest','plum','warm'],'dark');
phoneAppearance('accent','#phoneAccents',['auto','purple','blue','green','rose','amber','teal'],'auto');
phoneAppearance('density','#phoneDensities',['normal','compact'],'normal');
for(const [id,key] of [['phoneHaptics','haptics'],['phoneGestures','gestures']]){$(id).checked=phoneRead(key,'1')!=='0';$(id).onchange=()=>phoneWrite(key,$(id).checked?'1':'0');}
function attachPhoneSwipe(el,action,queue=false){
  let start=null,suppress=0;
  el.classList.add('queue-swipe');
  el.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'||!e.isPrimary||e.target.closest('button')||phoneRead('gestures','1')==='0')return;start={id:e.pointerId,x:e.clientX,y:e.clientY};},{passive:true});
  el.addEventListener('pointercancel',()=>{start=null;},{passive:true});
  el.addEventListener('pointerup',e=>{if(!start||start.id!==e.pointerId)return;const dx=e.clientX-start.x,dy=e.clientY-start.y;start=null;let dir='';if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.5)dir=dx<0?'left':'right';else if(!queue&&dy<-65&&Math.abs(dy)>Math.abs(dx)*1.5)dir='up';if(!dir||(queue&&dir!=='left'))return;suppress=Date.now()+400;action(dir);},{passive:true});
  el.addEventListener('click',e=>{if(Date.now()<suppress){e.preventDefault();e.stopImmediatePropagation();}},true);
}
attachPhoneSwipe($('art'),dir=>{if(dir!=='up'){buzz();cmd(dir==='left'?'next':'previous');}});
// Mini player uses its own drag-aware gesture below.
$('queueNowOpen').onclick=()=>setView('playing');
$('seek').addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();skipBy(e.key==='ArrowLeft'?-5:5);}});
$('musicSearchClear').onclick=()=>{$('q').value='';$('q').dispatchEvent(new Event('input',{bubbles:true}));$('q').focus();};
$('q').addEventListener('input',()=>{$('musicSearchClear').hidden=!$('q').value;});
function phoneLoading(msg,loader,pattern){const apply=()=>{$(loader).hidden=!(pattern.test($(msg).textContent)||/^(מחפש|טוען|פותח|מוצא).*…$/.test($(msg).textContent));};new MutationObserver(apply).observe($(msg),{childList:true,characterData:true,subtree:true});apply();}
phoneLoading('searchMsg','searchLoading',/^(Searching|Opening|Finding).*…$/);
phoneLoading('libMsg','libLoading',/^Loading…$/);
let phoneLibraryGrid=phoneRead('grid','0')==='1',phoneLibSnapshot=null;
function phoneLayout(){const el=$('libLayout');el.textContent=phoneLibraryGrid?'List view':'Grid view';el.setAttribute('aria-pressed',String(phoneLibraryGrid));$('libList').classList.toggle('grid-library',phoneLibraryGrid);}
$('libLayout').onclick=()=>{phoneLibraryGrid=!phoneLibraryGrid;phoneWrite('grid',phoneLibraryGrid?'1':'0');phoneLayout();};
phoneLayout();
// Pins store only collection IDs on this phone, not titles or tokens. They are cleared on account changes.
let phonePins=new Set();try{const a=JSON.parse(phoneRead('pins','[]'));if(Array.isArray(a))phonePins=new Set(a.filter(x=>typeof x==='string').slice(0,80));}catch{}
function phoneDrawRecent(section,m){
  const wrap=$('libRecent'),list=$('libRecentItems');list.textContent='';wrap.hidden=true;
  // The cached library itself offers a text-only recovery view. Do not
  // construct image URLs or playback handlers for protected recent cards.
  if(collectionProtected()||section!=='home'&&section!=='history')return;
  const source=section==='history'?m:storedLib('history');
  const tracks=(source?.items||[]).filter(r=>r.kind==='song'&&r.videoId).slice(0,12);if(!tracks.length)return;
  wrap.hidden=false;
  for(const r of tracks){const b=document.createElement('button'),art=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('small');b.className='recent-card';b.type='button';art.className='th';if(r.thumb)art.style.backgroundImage=cssUrl(r.thumb);title.textContent=r.title;sub.textContent=r.subtitle||'';b.append(art,title,sub);b.disabled=collectionProtected();b.onclick=()=>{buzz();if(cmd('play_video',r.videoId)){toast('Starting '+r.title);setView('playing');}};list.append(b);}
}
function phonePinnedOrder(items){return [...items].sort((a,b)=>Number(phonePins.has(b.playlistId))-Number(phonePins.has(a.playlistId)));}
function phoneLibraryRow(r){const li=itemRow(r);if(!r.playlistId||!['playlist','album'].includes(r.kind))return li;const pin=actionButton('i-pin','Pin collection on this phone',()=>{if(phonePins.has(r.playlistId))phonePins.delete(r.playlistId);else if(phonePins.size<80)phonePins.add(r.playlistId);phoneWrite('pins',JSON.stringify([...phonePins]));if(phoneLibSnapshot)drawLibrary(phoneLibSnapshot);});pin.classList.add('pin-btn');pin.setAttribute('aria-pressed',String(phonePins.has(r.playlistId)));pin.setAttribute('aria-label',phonePins.has(r.playlistId)?'Unpin collection':'Pin collection');li.append(pin);return li;}
function phoneClearPins(){browseReset();browseCache.clear();phonePins.clear();phoneWrite('pins','[]');phoneLibSnapshot=null;for(const k of Object.keys(phoneScroll))delete phoneScroll[k];for(const k of Object.keys(libCache))delete libCache[k];try{for(const k of phoneCacheKeys())localStorage.removeItem(k);}catch{}currentResults=[];lastQuery='';clearTimeout(searchTimer);clearTimeout(libTimer);$('results').textContent='';$('libList').textContent='';$('libRecentItems').textContent='';$('libRecent').hidden=true;mixCancel=true;mixSelected.clear();mixCandidates=[];if($('mixDlg').open)$('mixDlg').close();}
$('forget').addEventListener('click',phoneClearPins);

/* Phone-only submenu navigation and confirmations. */
function phoneTrackKey(s=last){return JSON.stringify([s?.videoId||'',s?.title||'',s?.artist||'',s?.art||'',s?.site||'']);}
const phoneSettingsMeta=[['Appearance & feel','Theme, colors, density and gestures','i-sliders','theme accent dark amoled haptic gestures'],['Do-not-play list','Manage blocked songs and artists','i-block','blocked blacklist music'],['On this phone','Device name, lock screen, display and volume limit','i-vol-hi','rename profile name screen volume media'],['Connection & diagnostics','Chrome profile, relay and PC health, repair tools','i-swap','chrome user browser profile health database check reload troubleshoot'],['Paired phones','Pair, pause, resume and view activity','i-user','devices guest calendar permission history'],['Security','Change access code or connection token','i-block','password authentication token'],['System Center','Notifications, analytics, Neon, logs, security and updates','i-swap','alerts report update database usage optimization log latency'],['Calendar appearance','Timeline, event colors and Now Playing preview','i-sliders','calendar agenda color event upcoming month week timeline privacy'],['Cache manager','View and clear data saved on this phone','i-lib','cache storage clear local library history'],['Passwords & Recovery','Manage passkeys and encrypted password copies','i-block','password recovery reveal copy reset vault']];
const phoneSettingsSections=Array.from($('settings').querySelectorAll('.sheetBody > details'));
const settingsBody=$('settings').querySelector('.sheetBody');
let settingsIndex=-1,settingsHomeScroll=0,settingsSystemScroll=0;
function phoneSettingsStatus(){
  const connected=$('app').dataset.pc==='on',relay=ws?.readyState===1&&!phonePaused;
  $('settingsPcStatus').textContent=connected?'PC connected':relay?'PC offline':$('status').textContent||'Connecting…';
  $('settingsPcNote').textContent=connected?'Ready for playback':relay?'Relay connected · PC unavailable':'Remote connection · tap to check';
  $('settingsConnectionDot').className='settings-dot '+(connected?'good':relay?'warn':'');
  $('settingsRole').textContent=getToken()?'Owner device':'Paired device';
  $('settingsDeviceTitle').textContent=getName()||'This phone';
}
function phoneSettingsFilter(){
  const q=$('settingsSearch').value.trim().toLowerCase();let count=0;
  $('settingsSearchClear').hidden=!q;
  for(const group of $('settingsGroups').querySelectorAll('.settings-group')){
    let visible=0;
    for(const row of group.querySelectorAll('[data-settings-index]')){
      const index=Number(row.dataset.settingsIndex),allowed=index===9?(!!getToken()&&!getDevice()):index!==5||!!getToken();
      const words=q.split(/\s+/).filter(Boolean);const hay=(phoneSettingsMeta[index].join(' ')+' '+phoneSettingsMeta[index].map(phoneT).join(' ')+' '+Array.from(phoneSettingsSections[index]?.querySelectorAll('label,button,summary,option,[aria-label]')||[]).map(el=>el.textContent+' '+(el.getAttribute('aria-label')||'')).join(' ')).toLowerCase();
      row.hidden=!allowed||!words.every(word=>hay.includes(word));
      if(!row.hidden){visible++;count++;}
    }
    group.hidden=!visible;
  }
  $('settingsEmpty').hidden=!!count;
}
function phoneSettingsPage(index){
  if(index===9&&(!getToken()||getDevice()))index=-1;
  if(settingsIndex===9&&index!==9)passwordUiLeave();
  if(settingsIndex===-1&&index>=0)settingsHomeScroll=settingsBody.scrollTop;
  settingsIndex=index;const detail=phoneSettingsSections[index];$('settings').dataset.page=detail?'sub':'home';
  $('settingsHome').hidden=!!detail;$('settingsBack').hidden=!detail;$('settingsHeading').textContent=detail?phoneSettingsMeta[index][0]:'Settings';$('settingsBreadcrumb').textContent=detail?'Settings':'YTM Remote';$('closeSettings').textContent=detail?'Back to settings':'Close';
  phoneSettingsSections.forEach((d,i)=>{d.hidden=i!==index;d.open=i===index;});
  settingsBody.scrollTop=detail?0:settingsHomeScroll;phoneSettingsStatus();phoneSettingsFilter();
  if(index===3){$('healCard').hidden=!getToken()||!getCode();$('migrationCard').hidden=!getToken()||!getCode();$('relayHealthCard').hidden=!getToken();$('chromeProfilePanel').hidden=!getToken()||!getCode();if(getToken()){relayHealthRequest();chromeProfileRefresh();}}
  if(index===6)systemOpen();
  if(index===8)phoneCacheDraw();
  if(index===9)passwordUiOpen();
}
function phoneSettingsBack(){
  if(settingsIndex===6&&systemTab){systemShowMenu(true);return;}
  phoneSettingsPage(-1);
}
for(const [title,indices] of [['Personalize',[0,2,7]],['Music',[1]],['Devices & access',[4,5,9]],['Support & system',[3,6,8]]]){
  const section=document.createElement('section'),heading=document.createElement('h3'),body=document.createElement('div');section.className='settings-group';heading.textContent=title;body.className='settings-group-body';
  for(const i of indices){const [name,sub,icon]=phoneSettingsMeta[i],button=document.createElement('button'),badge=document.createElement('span'),copy=document.createElement('span'),strong=document.createElement('strong'),desc=document.createElement('small'),arrow=document.createElement('span');button.type='button';button.className='settings-nav-row';button.dataset.settingsIndex=i;badge.className='settings-section-icon';badge.innerHTML='<svg class="i"><use href="#'+icon+'"/></svg>';copy.className='settings-section-copy';strong.textContent=name;desc.textContent=sub;copy.append(strong,desc);arrow.className='settings-section-arrow';arrow.textContent='›';button.append(badge,copy,arrow);button.onclick=()=>{phoneSettingsPage(i);buzz();};body.append(button);}
  section.append(heading,body);$('settingsGroups').append(section);
}
$('settingsSearch').oninput=phoneSettingsFilter;
$('settingsSearchClear').onclick=()=>{$('settingsSearch').value='';phoneSettingsFilter();$('settingsSearch').focus();};
$('settingsEditDevice').onclick=()=>phoneSettingsPage(2);
$('settingsConnectionLink').onclick=()=>phoneSettingsPage(3);
$('settingsSystemQuick').onclick=()=>phoneSettingsPage(6);
$('settingsBack').onclick=phoneSettingsBack;$('settingsCloseTop').onclick=()=>$('settings').close();
$('closeSettings').onclick=()=>{if(settingsIndex>=0)phoneSettingsBack();else $('settings').close();};
$('settings').addEventListener('cancel',e=>{if(settingsIndex>=0){e.preventDefault();phoneSettingsBack();}});
new MutationObserver(phoneSettingsStatus).observe($('status'),{childList:true,subtree:true,characterData:true});phoneSettingsPage(-1);
let phoneConfirmAction=null;
function phoneConfirm(title,description,label,action){$('phoneConfirmTitle').textContent=phoneT(title);$('phoneConfirmText').textContent=phoneT(description);$('phoneConfirmYes').textContent=phoneT(label);phoneConfirmAction=action;$('phoneConfirm').showModal();}
$('phoneConfirmNo').onclick=()=>$('phoneConfirm').close();
$('phoneConfirmYes').onclick=()=>{const action=phoneConfirmAction;phoneConfirmAction=null;$('phoneConfirm').close();if(action)action();};
$('phoneConfirm').addEventListener('close',()=>{if(!$('phoneConfirm').open)phoneConfirmAction=null;});
/* Playback studio. Every command is already supported by the relay. */
let studioMode='speed',studioDraft=1,studioPending=null,studioTimeout=null;
const studioSpecs={
 speed:{min:.25,max:2,step:.05,presets:[.75,1,1.25,1.5,1.75,2],label:v=>Number(v.toFixed(2))+'×'},
 boost:{min:100,max:500,step:5,presets:[100,125,150,200,300,500],label:v=>v+'%'},
 sleep:{min:1,max:720,step:1,presets:[15,30,45,60,90,120],label:v=>v>=60?Math.floor(v/60)+'h'+(v%60?' '+v%60+'m':''):v+'m'}
};
function studioActual(mode){return mode==='speed'?(last?.speed||1):mode==='boost'?(last?.boost||100):sleepLeft();}
function studioClamp(mode,v){const s=studioSpecs[mode];return Math.min(s.max,Math.max(s.min,Math.round((Number(v)-s.min)/s.step)*s.step+s.min));}
function studioSelect(mode){
  studioMode=mode;const s=studioSpecs[mode],actual=studioActual(mode);
  studioDraft=studioClamp(mode,mode==='sleep'?(actual>0?Math.ceil(actual/60):30):actual);
  const slider=$('studioSlider');slider.min=s.min;slider.max=s.max;slider.step=s.step;slider.setAttribute('aria-label',mode==='sleep'?'Timer minutes':mode==='boost'?'Volume boost':'Playback speed');
  document.querySelectorAll('#studioTabs button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.studio===mode)));
  $('studioMin').textContent=s.label(s.min);$('studioMax').textContent=s.label(s.max);
  $('studioSleepActions').hidden=mode!=='sleep';
  const presets=$('studioPresets');presets.textContent='';for(const value of s.presets){const b=document.createElement('button');b.type='button';b.dataset.value=value;b.textContent=s.label(value);b.onclick=()=>{studioDraft=value;studioDraw();buzz();};presets.append(b);}
  studioDraw();
}
function studioDraw(){
  const s=studioSpecs[studioMode];$('studioSlider').value=studioDraft;$('studioValue').textContent=s.label(studioDraft);
  $('studioLabel').textContent=studioMode==='speed'?'Playback rate':studioMode==='boost'?'Amplification above normal volume':'Stop playback after';
  $('studioMinus').disabled=studioDraft<=s.min;$('studioPlus').disabled=studioDraft>=s.max;
  Array.from($('studioPresets').children).forEach(b=>b.setAttribute('aria-pressed',String(Math.abs(Number(b.dataset.value)-studioDraft)<.0001)));
  studioSync();
}
function studioSync(){
  if(!$('studioDlg').open&&!studioPending)return;
  $('studioTitle').textContent=last?.title||phoneT('Nothing playing');$('studioArtist').textContent=last?.artist||'';$('studioArt').style.backgroundImage=last?.art?cssUrl(last.art):'';
  const actual=studioActual(studioMode),online=$('app').dataset.pc==='on';
  if(studioPending){
    const {mode,value:target}=studioPending,reported=studioActual(mode);
    const ok=mode==='sleep'?(target==='off'?reported===null:target==='end'?reported===-1:reported!==null&&reported>=Number(target)*60-15&&reported<=Number(target)*60+5):Math.abs(reported-Number(target))<.011&&(mode!=='boost'||!last?.boostPending);
    if(ok){studioPending=null;clearTimeout(studioTimeout);}
  }
  const busy=!!studioPending;
  $('studioApply').disabled=!online||!!studioPending;$('studioApply').textContent=busy?'Waiting for PC…':studioMode==='sleep'?'Start timer':'Apply '+studioSpecs[studioMode].label(studioDraft);
  $('studioSleepEnd').disabled=!online||!!studioPending;$('studioSleepOff').disabled=!online||actual===null||!!studioPending;
  const status=studioMode==='sleep'?(actual===null?'Timer off':actual<0?'Stops at end of song':'Time left: '+fmt(actual)): 'PC reports '+studioSpecs[studioMode].label(actual);
  $('studioNote').textContent=!online?'PC offline · controls are unavailable.':busy?'Request sent. Waiting for the PC to report the new value.':status+(studioMode==='boost'&&studioDraft>100?' · Reduce speaker volume if audio distorts.':'');
}
function studioSend(value){
  if(studioPending)return;const mode=studioMode;
  if(!cmd(mode,value))return;
  studioPending={mode,value};clearTimeout(studioTimeout);studioTimeout=setTimeout(()=>{studioPending=null;studioSync();if($('studioDlg').open)$('studioNote').textContent='No confirmation from the PC. Check its connection before trying again.';},8000);studioSync();buzz();
}
function openStudio(mode){if(!$('studioDlg').open)$('studioDlg').showModal();studioSelect(mode);}
$('studioClose').onclick=()=>$('studioDlg').close();
document.querySelectorAll('#studioTabs button').forEach(b=>b.onclick=()=>studioSelect(b.dataset.studio));
$('studioSlider').oninput=()=>{studioDraft=studioClamp(studioMode,$('studioSlider').value);studioDraw();};
$('studioMinus').onclick=()=>{studioDraft=studioClamp(studioMode,studioDraft-studioSpecs[studioMode].step);studioDraw();};
$('studioPlus').onclick=()=>{studioDraft=studioClamp(studioMode,studioDraft+studioSpecs[studioMode].step);studioDraw();};
$('studioApply').onclick=()=>studioSend(studioMode==='sleep'?String(Math.round(studioDraft)):Number(studioDraft.toFixed(2)));
$('studioSleepEnd').onclick=()=>studioSend('end');$('studioSleepOff').onclick=()=>studioSend('off');
$('settingsStudio').onclick=()=>{$('settings').close();openStudio('speed');};
$('settingsCalendar').onclick=()=>{if($('calendarBtn').hidden)return;$('settings').close();$('calendarBtn').click();};
function openTrackActions(r){
  const dlg=$('trackActions'),grid=$('trackActionGrid');$('trackActionTitle').textContent=r.title;$('trackActionArtist').textContent=r.subtitle||'';$('trackActionArt').style.backgroundImage=r.thumb?cssUrl(r.thumb):'';grid.textContent='';
  const add=(icon,label,fn)=>{const b=document.createElement('button');b.type='button';b.innerHTML='<svg class="i"><use href="#'+icon+'"/></svg>';const span=document.createElement('span');span.textContent=label;b.append(span);b.onclick=()=>{dlg.close();buzz();fn();};grid.append(b);};
  add('i-play','Play now',()=>{if(cmd('play_video',r.videoId)){toast('Starting '+r.title);setView('playing');}});
  add('i-queue','Play next',()=>addSong('play_next',r));add('i-end','Add to queue',()=>addSong('queue_end',r));
  add('i-radio','Start song radio',()=>{if(cmd('radio',r.videoId)){toast('Starting a radio…');setView('playing');}});
  if(last?.site!=='yt')add('i-lib','Add to playlist',()=>openPlaylistPick(r));
  dlg.showModal();
}
$('trackActionClose').onclick=()=>$('trackActions').close();
$('trackActions').addEventListener('close',()=>{if(!$('trackActions').open){$('trackActionGrid').textContent='';$('trackActionTitle').textContent='';$('trackActionArtist').textContent='';$('trackActionArt').style.backgroundImage='';}});
new MutationObserver(()=>{if($('studioDlg').open)studioSync();$('settingsCalendar').hidden=$('calendarBtn').hidden;}).observe($('app'),{attributes:true,attributeFilter:['data-pc']});
new MutationObserver(()=>{$('settingsCalendar').hidden=$('calendarBtn').hidden;}).observe($('calendarBtn'),{attributes:true,attributeFilter:['hidden']});
$('settingsCalendar').hidden=$('calendarBtn').hidden;
function phoneSetPaused(paused){
  if(paused){collectionInvalidateLibrary();commandDisconnect();commandClearFeedback();connectionCheckDisconnect();listeningInvalidate(true);closeMiniExpanded(true);}
  if(paused){
    phonePaused=true;rememberPause(true);$('status').textContent='Device paused';$('waking').classList.remove('on');
    $('app').hidden=true;$('glow').hidden=true;
    document.querySelectorAll('dialog[open]').forEach(d=>{if(d.id!=='devicePausedDlg')d.close();});
    if(!$('devicePausedDlg').open)$('devicePausedDlg').showModal();
    calendarDisconnect(true);
    if(silent&&!silent.paused)silent.pause();
    try{if(navigator.mediaSession){navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState='none';mediaKey='';}}catch{}
  }else{
    rememberPause(false);
    if(phonePaused){phonePaused=false;if($('devicePausedDlg').open)$('devicePausedDlg').close();$('app').hidden=!token;$('glow').hidden=!token;syncMedia();}
  }
}
$('devicePausedDlg').addEventListener('cancel',e=>e.preventDefault());
$('devicePausedRetry').onclick=()=>{if(phonePaused)reconnectNow();};
