/* ---------- colour from album art ---------- */
function resetColour() {
  root.style.setProperty('--tint', 'hsl(235 50% 30%)');
  root.style.setProperty('--accent', 'hsl(235 85% 72%)');
  root.style.setProperty('--accent-ink', 'hsl(235 40% 10%)');
}
function applyColour(url) {
  if (url === artUrl) return;
  artUrl = url;
  if (!url) { resetColour(); return; }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (url !== artUrl) return;
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data;
      let sx = 0, sy = 0, sw = 0, ss = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, ch = mx - mn;
        if (ch < 0.08 || l < 0.1 || l > 0.92) continue;
        const s = ch / (1 - Math.abs(2 * l - 1));
        let h = mx === r ? ((g - b) / ch) % 6 : mx === g ? (b - r) / ch + 2 : (r - g) / ch + 4;
        h *= Math.PI / 3;
        const w = s * ch;
        sx += Math.cos(h) * w; sy += Math.sin(h) * w; sw += w; ss += s * w;
      }
      if (sw < 0.5) { resetColour(); return; }       // greyscale or very dark cover
      let h = Math.atan2(sy, sx) * 180 / Math.PI; if (h < 0) h += 360;
      const sat = Math.min(90, Math.max(55, Math.round((ss / sw) * 100)));
      root.style.setProperty('--tint', `hsl(${h.toFixed(0)} ${Math.min(sat, 70)}% 32%)`);
      root.style.setProperty('--accent', `hsl(${h.toFixed(0)} ${sat}% 72%)`);
      root.style.setProperty('--accent-ink', `hsl(${h.toFixed(0)} 45% 10%)`);
    } catch { resetColour(); }                        // canvas blocked by CORS: keep default colours
  };
  img.onerror = resetColour;
  img.src = url;
}

/* ---------- now playing ---------- */
function renderPlaybackIndicator(){
  const online=$('app').dataset.pc==='on';
  $('playingIndicator').textContent=online&&protectedPlaybackMode&&protectedPlaybackSeenAt===null?phoneT('Waiting for fresh playback'):online?(last?.title?(last.playing?'Playing':'Paused'):'Ready'):(last?.title?'Last known playback':'Playback offline');
}
function render(s) {
  if(phoneScrub!==null&&phoneTrackKey(s)!==phoneScrubTrack)phoneEndScrub(false);
  last = s; lastAt = Date.now();
  $('app').dataset.site = s.site === 'yt' ? 'yt' : 'ytm';
  const isYt = s.site === 'yt';
  $('app').dataset.has = s.title ? '1' : '';
  $('srcName').textContent = isYt ? 'YouTube' : 'YouTube Music';
  $('srcIcon').setAttribute('href', isYt ? '#i-srcyt' : '#i-srcytm');
  $('art').setAttribute('aria-label', 'Album art, playing on ' + (isYt ? 'YouTube' : 'YouTube Music'));
  const title = s.title || phoneT('Nothing playing');
  $('title').textContent = title;
  $('artist').textContent = s.artist || '';
  renderPlaybackIndicator();
  $('queueNow').hidden=!s.title;$('queueNowTitle').textContent=title;$('queueNowArtist').textContent=s.artist||'';
  $('miniTitle').textContent = title;
  $('miniArtist').textContent = (s.site === 'yt' ? 'YouTube' : 'YT Music') + (s.artist ? ' · ' + s.artist : '');
  const icon = s.playing ? '#i-pause' : '#i-play';
  $('toggleIcon').setAttribute('href', icon);
  $('miniToggleIcon').setAttribute('href', icon);
  $('toggle').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
  const bg = s.art ? cssUrl(s.art) : '';
  $('art').style.backgroundImage = bg;
  $('v-playing').querySelector('.player-atmosphere').style.backgroundImage = bg;
  $('miniArt').style.backgroundImage = bg;
  $('queueNowArt').style.backgroundImage = bg;
  applyColour(s.art || '');
  if (s.volume != null && !volDragging) $('vol').value = Math.min(s.volume, Number($('vol').max) || 100);
  phoneVolume();
  renderExtras(s);
  miniExpandedDraw();
  $('adBar').classList.toggle('on', s.ad === 'ad' || s.ad === 'skip');
  $('adSkip').hidden = s.ad !== 'skip';
  syncMedia();
  tick();
}

/* ---------- like, shuffle, repeat, speed, sleep ---------- */
const setPressed = (id, on) => $(id).setAttribute('aria-pressed', String(!!on));
function renderExtras(s) {
  setPressed('likeBtn', s.like === 'like');
  $('likeLbl').textContent = s.like === 'like' ? 'Liked' : 'Like';
  setPressed('shuffleBtn', s.shuffle === true);
  setPressed('repeatBtn', s.repeat && s.repeat !== 'none');
  $('repeatLbl').textContent = s.repeat === 'one' ? 'Repeat 1' : s.repeat === 'all' ? 'Repeat all' : 'Repeat';
  const sp = s.speed || 1;
  $('speedLbl').textContent = (Math.round(sp * 100) / 100) + 'x';
  setPressed('speedBtn', sp !== 1);
  const bo = s.boost || 100;
  $('boostLbl').textContent = bo > 100 ? bo + '%' + (s.boostPending ? '…' : '') : 'Boost';
  setPressed('boostBtn', bo > 100 && !s.boostPending);
  renderSleep();if($('studioDlg').open||studioPending)studioSync();
}
function sleepLeft() {
  if (!last || last.sleep == null) return null;
  if (last.sleep < 0) return -1;
  return Math.max(0, last.sleep - (Date.now() - lastAt) / 1000);
}
function renderSleep() {
  const left = sleepLeft();
  if($('studioDlg').open&&(studioMode==='sleep'||studioPending?.mode==='sleep'))studioSync();
  if($('picker').open&&phonePickType==='Sleep timer')phonePickContext();
  setPressed('sleepBtn', left !== null);
  if (left === null) $('sleepLbl').textContent = 'Sleep';
  else if (left < 0) $('sleepLbl').textContent = 'End of song';
  else { const m = Math.floor(left / 60), sec = Math.floor(left % 60); $('sleepLbl').textContent = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(sec).padStart(2, '0')}`; }
}
setInterval(renderSleep, 1000);
let phonePickType='';
function pick(title,opts,cur,done){
  if($('picker').open)$('picker').close();
  phonePickType=title;$('pickTitle').textContent=title;
  const icon=title==='Sleep timer'?'i-moon':title==='Playback speed'?'i-speed':title==='Volume boost'?'i-boost':title==='Start a radio'?'i-radio':title==='Add this song to…'?'i-lib':'i-swap';
  $('pickIcon').setAttribute('href','#'+icon);phonePickContext();
  const list=$('pickList');list.textContent='';
  for(const o of opts){
    const b=document.createElement('button'),copy=document.createElement('span'),label=document.createElement('strong'),mark=document.createElement('span');
    b.type='button';b.className='secondary pickOpt';b.disabled=!!o.disabled;b.setAttribute('aria-pressed',String(o.value===cur));
    if(o.thumb){const art=document.createElement('span');art.className='pick-thumb';art.style.backgroundImage=cssUrl(o.thumb);b.append(art);}
    copy.className='pick-copy';label.textContent=o.label;label.dir='auto';copy.append(label);
    if(o.sub||o.disabled){const sm=document.createElement('small');sm.textContent=(o.sub||'')+(o.disabled?(o.sub?' · ':'')+'Unavailable':'');copy.append(sm);}
    mark.className='pick-mark';mark.setAttribute('aria-hidden','true');mark.textContent=o.value===cur?'✓':'›';b.append(copy,mark);
    b.onclick=()=>{if(o.disabled)return;$('picker').close();buzz();done(o.value);};list.append(b);
  }
  $('picker').showModal();
}
function phonePickContext(){
  const el=$('pickContext');let msg='';
  if(phonePickType==='Sleep timer'){const left=sleepLeft();msg=left===null?'Timer is off. Choose when to stop playback.':left<0?'Stops after the current song.':'Stops in '+fmt(left)+' (PC-reported timer).';}
  else if(phonePickType==='Playback speed')msg='Current speed: '+((last&&last.speed)||1)+'×';
  else if(phonePickType==='Volume boost')msg='Current boost: '+((last&&last.boost)||100)+'%. High boost can distort audio.';
  else if(phonePickType==='Add this song to…')msg=last&&last.title?'Adding: '+last.title:'Choose a playlist.';
  el.hidden=!msg;if(el.textContent!==msg)el.textContent=msg;
}
$('pickClose').onclick=()=>$('picker').close();
$('picker').addEventListener('close',()=>{if(!$('picker').open){phonePickType='';$('pickList').textContent='';$('pickContext').textContent='';}});
/* ---------- open or switch YouTube and YouTube Music on the PC ---------- */
function openSiteSheet() {
  if(chosenChromeProfile()){
    // A profile-specific Windows launch cannot replace tabs in Chrome. Switch through
    // the connected helper, whose profile may differ from the selected launch profile.
    const cur=last?.site;
    const opts=[];
    if(cur!=='ytm')opts.push({value:'swap_ytm',label:'Switch to YouTube Music',sub:'Replaces YouTube in the connected browser',disabled:!helperOn});
    if(cur!=='yt')opts.push({value:'swap_yt',label:'Switch to YouTube',sub:'Replaces YouTube Music in the connected browser',disabled:!helperOn||!ytAllowed});
    opts.push(
      {value:'ytm',label:cur==='yt'?'Open YouTube Music as well':'Open YouTube Music',sub:'Selected Chrome profile'},
      {value:'yt',label:cur==='ytm'?'Open YouTube as well':'Open YouTube',sub:'Selected Chrome profile'}
    );
    pick('Playback on the PC',opts,null,v=>{
      if(v.startsWith('swap_')){
        if(cmd('open_site',v))toast('Switching playback in the connected browser…');
      }else launchChosenChrome(v);
    });return;
  }
  if (!helperOn) {
    toast("The extension's helper isn't connected. Turn on “Let my phone wake YouTube Music…” in its options and reload the extension (version 2.2 or newer).");
    return;
  }
  const cur = last && last.title ? last.site : '';
  const name = { ytm: 'YouTube Music', yt: 'YouTube' };
  const opts = [];
  const add = (value, label, sub, site) => opts.push({ value, label, sub, disabled: site === 'yt' && !ytAllowed });
  if (cur === 'ytm') {
    add('swap_yt', 'Switch to YouTube', 'Replaces the YouTube Music tab', 'yt');
    add('yt', 'Open YouTube as well', 'Keeps YouTube Music open', 'yt');
  } else if (cur === 'yt') {
    add('swap_ytm', 'Switch to YouTube Music', 'Replaces the YouTube tab', 'ytm');
    add('ytm', 'Open YouTube Music as well', 'Keeps YouTube open', 'ytm');
  } else {
    add('ytm', 'Open YouTube Music', 'On the PC', 'ytm');
    add('yt', 'Open YouTube', 'On the PC', 'yt');
    add('swap_ytm', 'Switch to YouTube Music', 'Closes YouTube if it is open', 'ytm');
    add('swap_yt', 'Switch to YouTube', 'Closes YouTube Music if it is open', 'yt');
  }
  pick(cur ? `Playing on ${name[cur]}` : 'Open on the PC', opts, null, (v) => {
    const site = v.replace('swap_', '');
    if (site === 'yt' && !ytAllowed) { toast('Regular YouTube is off. Tick “Also control regular YouTube” in the extension’s Advanced options.'); return; }
    if (cmd('open_site', v)) toast((v.startsWith('swap_') ? 'Switching to ' : 'Opening ') + name[site] + ' on the PC…');
  });
}
$('siteBtn').onclick = () => { buzz(); openSiteSheet(); };
$('srcChip').onclick = () => { buzz(); openSiteSheet(); };

let wantPlaylist = false, phonePlaylistTarget=null;
function openPlaylistPick(target=null) {
  if(collectionProtected())return;
  if(target)phonePlaylistTarget=target;
  const lib = storedLib('playlists');
  if (!lib) {
    if (!cmd('library', 'playlists')) {phonePlaylistTarget=null;return;}
    wantPlaylist = true; toast('Loading your playlists…');
    return;
  }
  const items = (lib.items || []).filter((r) => r.kind === 'playlist' && r.playlistId && !['LM', 'SE'].includes(r.playlistId));
  if (!items.length) { phonePlaylistTarget=null;toast('No playlists found in your library.');return; }
  const selectedTarget=phonePlaylistTarget;phonePlaylistTarget=null;
  const track=phoneTrackKey();
  pick('Add this song to…',items.map(r=>({value:r.playlistId,label:r.title,sub:r.subtitle,thumb:r.thumb})),null,id=>{
    if(!selectedTarget&&track!==phoneTrackKey())return toast('The song changed. Open the playlist menu again.');
    const it = items.find((r) => r.playlistId === id);
    if (cmd('add_to_playlist', id + '|'+(selectedTarget?.videoId||'current'))) toast(`Adding to “${it ? it.title : 'playlist'}”…`);
  });
  if(selectedTarget)$('pickContext').textContent='Adding: '+selectedTarget.title;
}
$('plBtn').onclick = () => { buzz();phonePlaylistTarget=null;openPlaylistPick(); };
$('adSkip').onclick = () => { buzz(); cmd('skip_ad'); };
$('likeBtn').onclick = () => { buzz(); cmd('like'); };
$('shuffleBtn').onclick = () => { buzz(); cmd('shuffle'); };
$('repeatBtn').onclick = () => { buzz(); cmd('repeat'); };
$('boostBtn').onclick=()=>openStudio('boost');
$('speedBtn').onclick=()=>openStudio('speed');
$('sleepBtn').onclick=()=>openStudio('sleep');
function skipBy(n) {
  if(!last||!last.duration||!cmd('skip',n))return;
  if(!protectedPlaybackMode){last.position=Math.min(last.duration,Math.max(0,(last.position||0)+(last.playing?(Date.now()-lastAt)/1000*(Number(last.speed)||1):0)+n));lastAt=Date.now();}tick();buzz();
}
$('back10').onclick = () => skipBy(-10);
$('fwd10').onclick = () => skipBy(10);

function tick() {
  if(protectedPlaybackExpire())return;
  if (!last || !last.duration) { miniExpandedTick(0,0); $('fill').style.width='0%';$('miniProgressFill').style.width='0%';$('cur').textContent='0:00';$('dur').textContent='0:00';$('queueEta').hidden=true;return; }
  let pos = last.position || 0;
  // Glide between updates, but not while the PC is offline.
  if (last.playing && $('app').dataset.pc === 'on') pos += (protectedPlaybackMode?(protectedPlaybackSeenAt===null?0:Math.max(0,performance.now()-protectedPlaybackSeenAt)):Date.now()-lastAt) / 1000*(Number(last.speed)||1);
  if(phoneScrub!==null)pos=phoneScrub;
  pos = Math.max(0,Math.min(pos, last.duration));
  const pct=(pos/last.duration*100)+'%';$('fill').style.width=pct;$('miniProgressFill').style.width=pct;
  const eta=$('queueEta');eta.hidden=!(last.playing&&$('app').dataset.pc==='on'&&siteItems.length&&!last.ad);if(!eta.hidden)eta.textContent='Track ends in '+fmt((last.duration-pos)/(Number(last.speed)||1));
  $('cur').textContent = fmt(pos);
  $('dur').textContent = fmt(last.duration);
  $('seek').setAttribute('aria-valuenow', Math.round(pos / last.duration * 100));
  miniExpandedTick(pos,last.duration);
}
// The existing timer also expires protected observations in the background,
// because lock-screen metadata can outlive the visible playback page. Browser
// suspension may delay timers; expire immediately on the next lifecycle event.
setInterval(()=>{if(!protectedPlaybackExpire()&&!document.hidden)tick();},500);
document.addEventListener('visibilitychange',()=>{if(!protectedPlaybackExpire()&&!document.hidden)tick();});
window.addEventListener('pageshow',()=>{protectedPlaybackExpire();});

let phoneScrub=null,phoneScrubId=null,phoneScrubTrack='';
function phoneSeekPosition(clientX){const r=$('seek').getBoundingClientRect();return Math.round(Math.min(1,Math.max(0,(clientX-r.left)/Math.max(1,r.width)))*last.duration);}
function phoneEndScrub(commit){
  const value=phoneScrub,key=phoneScrubTrack;phoneScrub=null;phoneScrubId=null;$('seek').dataset.scrubbing='false';
  if(commit&&value!==null&&last&&key===phoneTrackKey()&&cmd('seek',value)){if(!protectedPlaybackMode){last.position=value;lastAt=Date.now();}buzz();}tick();
}
// BEGIN phone slider gestures
// Native range controls can change value on touch-down before a scroll is recognized.
// The touch hit surface defers input until a tap or intentional horizontal drag.
function phoneSliderDirection(dx,dy){
  const x=Math.abs(dx),y=Math.abs(dy);
  if(Math.max(x,y)<8)return 'pending';
  if(x>y*1.25)return 'horizontal';
  if(y>=x||Math.max(x,y)>=16)return 'vertical';
  return 'pending';
}
function phoneSliderGesture(el,handlers){
  let g=null;
  const finish=(e,cancelled)=>{
    if(!g||g.id!==e.pointerId)return;
    const p=g;g=null;delete el.dataset.sliderActive;
    if(cancelled||p.mode==='vertical'){if(p.mode==='horizontal')handlers.cancel?.();return;}
    if(p.mode==='pending'){
      const dir=phoneSliderDirection(e.clientX-p.x,e.clientY-p.y);
      if(dir==='vertical'||(dir==='pending'&&Math.max(Math.abs(e.clientX-p.x),Math.abs(e.clientY-p.y))>=8)||!handlers.enabled())return;
      if(handlers.start(e)===false)return;
    }
    handlers.end(e);
  };
  el.addEventListener('pointerdown',e=>{
    if(g||!e.isPrimary||e.button!==0||!handlers.enabled())return;
    g={id:e.pointerId,x:e.clientX,y:e.clientY,mode:'pending'};
    el.dataset.sliderActive='true';handlers.prepare?.();
    try{el.setPointerCapture(e.pointerId);}catch{}
    if(e.pointerType==='mouse'){
      e.preventDefault();g.mode='horizontal';
      if(handlers.start(e)===false){g=null;delete el.dataset.sliderActive;}
    }
  });
  el.addEventListener('pointermove',e=>{
    if(!g||g.id!==e.pointerId||g.mode==='vertical')return;
    if(g.mode==='pending'){
      const dir=phoneSliderDirection(e.clientX-g.x,e.clientY-g.y);
      if(dir==='pending')return;
      g.mode=dir;
      if(dir==='vertical'){delete el.dataset.sliderActive;return;}
      if(!handlers.enabled()||handlers.start(e)===false){g.mode='vertical';delete el.dataset.sliderActive;return;}
      buzz();
    }
    handlers.move(e);
  });
  el.addEventListener('pointerup',e=>finish(e,false));
  el.addEventListener('pointercancel',e=>finish(e,true));
  el.addEventListener('lostpointercapture',e=>finish(e,true));
}
function phoneProtectRange(range){
  const wrap=document.createElement('span'),hit=document.createElement('span');
  wrap.className='phone-range';hit.className='phone-range-hit';hit.setAttribute('aria-hidden','true');
  if(range.id==='volMax'||range.style.width==='100%')wrap.style.width='100%';
  if(range.parentNode)range.replaceWith(wrap);
  wrap.append(range,hit);
  let initial='';
  const update=e=>{
    if(range.disabled||!range.isConnected)return;
    const rect=range.getBoundingClientRect(),min=range.min===''?0:Number(range.min),max=range.max===''?100:Number(range.max);
    const inset=Math.min(11,rect.width/2),width=Math.max(1,rect.width-inset*2);
    let fraction=Math.max(0,Math.min(1,(e.clientX-rect.left-inset)/width));
    if(getComputedStyle(range).direction==='rtl')fraction=1-fraction;
    const old=range.value;range.value=String(min+(max-min)*fraction);
    if(range.value!==old)range.dispatchEvent(new Event('input',{bubbles:true}));
  };
  phoneSliderGesture(hit,{
    enabled:()=>!range.disabled&&range.isConnected,
    start:e=>{initial=range.value;if(e.pointerType==='mouse')range.focus({preventScroll:true});update(e);},
    move:update,
    end:e=>{update(e);if(range.value!==initial&&range.isConnected)range.dispatchEvent(new Event('change',{bubbles:true}));},
    cancel:()=>{if(range.isConnected&&range.value!==initial){range.value=initial;range.dispatchEvent(new Event('input',{bubbles:true}));}}
  });
  return wrap;
}
// END phone slider gestures
for(const id of ['vol','volMax','studioSlider','expandedVolume','expandedSeek'])phoneProtectRange($(id));
let phoneSeekGestureTrack='';
phoneSliderGesture($('seek'),{
  enabled:()=>!!(last&&last.duration&&$('app').dataset.pc==='on'),
  prepare:()=>{phoneSeekGestureTrack=phoneTrackKey();},
  start:e=>{if(phoneSeekGestureTrack!==phoneTrackKey())return false;phoneScrubId=e.pointerId;phoneScrubTrack=phoneSeekGestureTrack;phoneScrub=phoneSeekPosition(e.clientX);$('seek').dataset.scrubbing='true';tick();},
  move:e=>{if(phoneScrubId===e.pointerId&&last&&phoneTrackKey()===phoneScrubTrack){phoneScrub=phoneSeekPosition(e.clientX);tick();}},
  end:e=>{if(phoneScrubId===e.pointerId){if(last&&phoneTrackKey()===phoneScrubTrack)phoneScrub=phoneSeekPosition(e.clientX);phoneEndScrub(true);}},
  cancel:()=>phoneEndScrub(false)
});
function togglePlay() {
  buzz();
  if (!cmd('toggle')) return;
  // Show the change at once; the PC's real state arrives a moment later and wins.
  if (!protectedPlaybackMode && last && last.title) { last.position = (last.position || 0) + (last.playing ? (Date.now() - lastAt) / 1000*(Number(last.speed)||1) : 0); lastAt = Date.now(); last.playing = !last.playing; render(last); }
}
$('toggle').onclick = togglePlay;
$('miniToggle').onclick = togglePlay;
$('next').onclick = () => { buzz(); cmd('next'); };
$('miniNext').onclick = () => { buzz(); cmd('next'); };
$('prev').onclick = () => { buzz(); cmd('previous'); };
$('vol').oninput = (e) => {
  volDragging = true;
  clearTimeout(volTimer);
  const value = Math.min(Number(e.target.value), getVolMax());
  phoneVolume();
  const send = () => { volSentAt = Date.now(); cmd('volume', value); };
  // At most about 8 updates a second while dragging, plus a final one when you stop.
  if (Date.now() - volSentAt >= 120) send(); else volTimer = setTimeout(send, 120);
  clearTimeout($('vol')._done);
  $('vol')._done = setTimeout(() => { volDragging = false; }, 2000);
};

