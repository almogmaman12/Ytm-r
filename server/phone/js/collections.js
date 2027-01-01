/* ---------- lists ---------- */
function trackRow(r, button, onTap) {
  const li = document.createElement('li');
  const th = document.createElement('div'); th.className = 'th';
  if (r.thumb) th.style.backgroundImage = cssUrl(r.thumb);
  const txt = document.createElement('div'); txt.className = 'txt';
  const t = document.createElement('div'); t.className = 't'; t.textContent = r.title;
  const s = document.createElement('div'); s.className = 's';
  s.textContent = r.by ? (r.subtitle ? r.subtitle + ' · ' : '') + 'added by ' + r.by : r.subtitle;
  if (r.explicit) { const e = document.createElement('span'); e.className = 'ex'; e.textContent = 'E'; e.title = 'Explicit'; e.setAttribute('aria-label', 'Explicit'); s.prepend(e); }
  txt.append(t, s);
  li.append(th, txt);
  if (button) li.append(button);
  if (onTap) { li.classList.add('tap'); li.onclick = onTap; }
  return li;
}
function actionButton(icon, label, handler) {
  const b = document.createElement('button');
  b.className = 'act'; b.setAttribute('aria-label', label); b.title = label;
  b.innerHTML = `<svg class="i"><use href="#${icon}"/></svg>`;
  b.onclick = (e) => { e.stopPropagation(); buzz(); handler(); };
  return b;
}

let waitingItems = [], siteItems = [];
let editing = false, dragging = false, pendingSite = null;
let selecting = false;
const selected = new Set();
function toggleSel(id) {
  buzz();
  if (selected.has(id)) selected.delete(id);
  else if (selected.size >= 40) { toast('Select up to 40 songs at a time.'); return; }
  else selected.add(id);
  drawQueue();
}
function removeSong(r, k) {
  if (!cmd('yt_remove', `${k}:${r.videoId}`)) return;
  toast('Removed “' + r.title + '”', { label: 'Undo', fn: () => cmd('queue_restore', `${k};${r.videoId}`) });
}
function moveSong(k, r, to) {
  if (to === k) return;
  if(!cmd('yt_reorder', `${k}:${r.videoId}:${to}`))return;
  const moved = siteItems.splice(k, 1)[0];
  siteItems.splice(to, 0, moved);
  pendingSite = null;
  drawQueue();
}
function endSelect() { selecting = false; selected.clear(); drawQueue(); }
$('selectBtn').onclick = () => { buzz(); selecting = !selecting; if (selecting) editing = false; selected.clear(); drawQueue(); };
$('selDone').onclick = () => { buzz(); endSelect(); };
$('selTop').onclick = () => {
  const ids = siteItems.filter((x) => selected.has(x.videoId)).map((x) => x.videoId);
  if (ids.length && cmd('yt_move_many', 'top;' + ids.join(','))) { toast(`Moved ${ids.length} to the top`); endSelect(); }
};
$('selBottom').onclick = () => {
  const ids = siteItems.filter((x) => selected.has(x.videoId)).map((x) => x.videoId);
  if (ids.length && cmd('yt_move_many', 'bottom;' + ids.join(','))) { toast(`Moved ${ids.length} to the bottom`); endSelect(); }
};
$('selRemove').onclick = () => {
  const picked = siteItems.map((r, k) => ({ r, k })).filter((x) => selected.has(x.r.videoId));
  if (!picked.length) return;
  if (!cmd('yt_remove_many', picked.map((x) => `${x.k}:${x.r.videoId}`).join(','))) return;
  const back = picked.map((x) => `${x.k};${x.r.videoId}`).join('|');
  toast(`Removed ${picked.length} song${picked.length === 1 ? '' : 's'}`, { label: 'Undo', fn: () => cmd('queue_restore', back) });
  endSelect();
};
function renderQueue(items) { waitingItems = items; drawQueue(); }
let autoItems = [];
function renderYtQueue(items) {
  const all = items || [];
  const real = all.filter((r) => !r.auto);
  autoItems = all.filter((r) => r.auto);
  if (dragging) { pendingSite = real; return; }   // don't pull rows from under a finger
  siteItems = real; drawQueue();
}
function drawQueue() {
  miniExpandedNext();
  const site = $('ytqueue'), list = $('queue');
  site.textContent = '';
  list.textContent = '';
  site.classList.toggle('editing', editing);
  const total = siteItems.length + waitingItems.length;
  $('queueSummary').hidden=!total&&!autoItems.length;$('queueCount').textContent=total;$('autoCount').textContent=autoItems.length;
  $('queueEmpty').hidden = total > 0 || autoItems.length > 0;
  $('autoHead').hidden = $('autoNote').hidden = autoItems.length === 0;
  const autoList = $('autoqueue');
  autoList.textContent = '';
  for (const r of autoItems) {
    autoList.append(trackRow(r, null, () => {
      buzz();
      cmd('play_video', r.videoId);
      toast('Starting ' + r.title);
      setView('playing');
    }));
  }
  $('waitingHead').hidden = waitingItems.length === 0 || siteItems.length === 0;
  $('badge').hidden = total === 0;
  $('badge').textContent = total > 99 ? '99+' : total;
  if (siteItems.length === 0 && editing) { editing = false; site.classList.remove('editing'); }
  $('editBtn').hidden = siteItems.length < 2 || selecting;
  if (selecting && siteItems.length === 0) selecting = false;
  for (const id of [...selected]) if (!siteItems.some((x) => x.videoId === id)) selected.delete(id);
  $('selectBtn').hidden = siteItems.length < 1;
  $('selectBtn').textContent = selecting ? 'Done' : 'Select';
  $('selBar').classList.toggle('on', selecting);
  $('selCount').textContent = selected.size + ' selected';
  $('selTop').disabled = $('selBottom').disabled = $('selRemove').disabled = selected.size === 0;
  $('clearBtn').hidden = total === 0;
  $('saveQueue').hidden = siteItems.length === 0 || editing || selecting;
  $('editBtn').textContent = editing ? 'Done' : 'Edit';
  $('editBtn').setAttribute('aria-pressed', editing);
  siteItems.forEach((r, k) => {
    const ref = `${k}:${r.videoId}`;
    if (selecting) {
      const li = trackRow(r, null, () => toggleSel(r.videoId));
      const chk = document.createElement('div'); chk.className = 'chk'; chk.setAttribute('aria-hidden', 'true');
      li.prepend(chk);
      li.classList.toggle('sel', selected.has(r.videoId));
      li.setAttribute('aria-selected', selected.has(r.videoId));
      site.append(li);
    } else if (editing) {
      const grip = document.createElement('div');
      grip.className = 'grip'; grip.setAttribute('aria-label', 'Drag to reorder'); grip.title = 'Drag to reorder';
      grip.innerHTML = '<svg class="i"><use href="#i-grip"/></svg>';
      const box = document.createElement('div');
      box.className = 'queue-edit-actions'; box.style.cssText = 'display:flex;align-items:center;flex:none';
      const last = siteItems.length - 1;
      if (k > 0) box.append(actionButton('i-top', 'Move to top', () => moveSong(k, r, 0)));
      if (k < last) box.append(actionButton('i-bottom', 'Move to bottom', () => moveSong(k, r, last)));
      box.append(actionButton('i-x', 'Remove from YouTube Music queue', () => removeSong(r, k)), grip);
      const li = trackRow(r, box);
      li.dataset.k = k;
      attachDrag(li, grip, k);
      site.append(li);
    } else {
      const row=trackRow(r, actionButton('i-x', 'Remove from YouTube Music queue', () => removeSong(r, k)), () => {
        buzz();
        if (cmd('yt_jump', ref)) { toast('Jumping to ' + r.title); setView('playing'); }
      });
      const n=document.createElement('span');n.className='queue-index';n.textContent=String(k+1);row.prepend(n);attachPhoneSwipe(row,dir=>{if(dir==='left'&&siteItems[k]?.videoId===r.videoId)removeSong(r,k);},true);site.append(row);
    }
  });
  for (const r of waitingItems) {
    list.append(trackRow(r, actionButton('i-x', 'Remove from Up next', () => cmd('queue_remove', r.videoId))));
  }
}
$('clearBtn').onclick=()=>phoneConfirm('Clear the queue?','Remove '+(siteItems.length+waitingItems.length)+' queued songs. Autoplay may still add more.','Clear queue',clearQueueConfirmed);
function clearQueueConfirmed(){
  const ids = siteItems.map((x) => x.videoId).slice(0, 60);
  const n = siteItems.length;
  buzz();
  if(cmd('queue_clear')){editing=false;selecting=false;selected.clear();
    siteItems = []; waitingItems = []; drawQueue();
    if (ids.length) toast(`Cleared ${n} song${n === 1 ? '' : 's'}${n > ids.length ? ` (Undo brings back the first ${ids.length})` : ''}`, { label: 'Undo', fn: () => cmd('queue_restore', `0;${ids.join(',')}`) });
  }
}
$('editBtn').onclick = () => { buzz(); editing = !editing; if (editing) { selecting = false; selected.clear(); } drawQueue(); };

// Drag a row by its handle. Other rows slide out of the way; on release the new place is sent.
function attachDrag(li, grip, from) {
  grip.dataset.notip = '1';
  grip.onpointerdown = (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    const rows = [...$('ytqueue').children];
    const h = rows.length>1?Math.abs(rows[1].offsetTop-rows[0].offsetTop)||li.offsetHeight:li.offsetHeight;
    const startY = e.clientY;
    const startScroll = window.scrollY;
    let to = from, lastY = e.clientY;
    dragging = true;
    li.classList.add('dragging');
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    buzz();

    const place = () => {
      const dy = lastY - startY + (window.scrollY - startScroll);
      li.style.transform = `translateY(${dy}px)`;
      to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
      rows.forEach((row, i) => {
        if (row === li) return;
        const shift = from < to && i > from && i <= to ? -h : from > to && i >= to && i < from ? h : 0;
        row.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    let raf = 0;
    const edgeScroll = () => {
      const m = 70;
      const dy = lastY < m ? -12 : lastY > window.innerHeight - m ? 12 : 0;
      if (dy) { window.scrollBy(0, dy); place(); }
      raf = requestAnimationFrame(edgeScroll);
    };
    raf = requestAnimationFrame(edgeScroll);
    grip.onpointermove = (ev) => { lastY = ev.clientY; place(); };
    const finish = (ev, cancelled) => {
      cancelAnimationFrame(raf);
      grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
      dragging = false;
      if (!cancelled && to !== from && siteItems[from] && cmd('yt_reorder', `${from}:${siteItems[from].videoId}:${to}`)) {
        const moved = siteItems.splice(from, 1)[0];
        siteItems.splice(to, 0, moved);
        pendingSite = null;                    // our own order is the newest truth for now
      } else if (pendingSite) {
        siteItems = pendingSite; pendingSite = null;
      }
      drawQueue();
    };
    grip.onpointerup = (ev) => finish(ev, false);
    grip.onpointercancel = (ev) => finish(ev, true);
  };
}

// Adding a song that is already coming up: say so first, and let it through if it was on purpose.
const isQueued = (id) => siteItems.some((x) => x.videoId === id) || waitingItems.some((x) => x.videoId === id);
function addSong(c, r) {
  if (isQueued(r.videoId)) {
    toast('“' + r.title + '” is already in the queue', { label: 'Add anyway', fn: () => cmd(c, r.videoId) });
    return;
  }
  cmd(c, r.videoId);
}

// One row for a song, album, playlist or artist, with the right buttons and tap action.
function itemRow(r) {
  if (r.kind === 'artist') {
    return trackRow(r,actionButton('i-radio','Start artist radio',()=>{if(cmd('artist_radio',r.browseId)){toast('Starting artist radio…');setView('playing');}}),()=>{buzz();openArtist(r);});
  }
  if (r.kind === 'album' || r.kind === 'playlist') {
    const box = document.createElement('div');
    box.style.cssText = 'display:flex;align-items:center;flex:none';
    box.className = 'acts3';
    box.append(
      actionButton('i-queue', 'Play next', () => cmd('collection_next', r.playlistId)),
      actionButton('i-end', 'Add to end of queue', () => cmd('collection_end', r.playlistId)));
    if (r.playlistId) {
      box.append(actionButton('i-play','Play collection now',()=>{if(cmd('play_collection',r.playlistId)){toast('Starting '+r.title);setView('playing');}}));
    }
    return trackRow(r, box, () => {
      buzz();
      openArtist(r);
    });
  }
  const box = document.createElement('div');
  box.className = 'acts3';
  box.classList.add('song-actions');
  box.append(
    actionButton('i-queue', 'Play next', () => addSong('play_next', r)),
    actionButton('i-more', 'More song actions', () => openTrackActions(r)));
  return trackRow(r, box, () => {
    buzz();
    if(cmd('play_video',r.videoId)){toast('Starting '+r.title);setView('playing');}
  });
}

let searchKind = 'song', currentResults = [], prevSearch = null, autoArtist = '';
const queryText = (q) => String(q).replace(/^(song|album|artist|playlist)\|/, '');

function renderResults(m) {
  if(collectionProtected()||!collectionCacheIdentity())return;
  if(phoneBrowse&&m.query===phoneBrowse.query){browseReceive(m);return;}
  if(String(m.query).startsWith('open:'))return;
  if (m.query !== lastQuery) return;   // an answer to an older search
  clearTimeout(searchTimer);
  const list = $('results');
  list.textContent = '';
  currentResults = m.results || [];
  $('searchResultCount').textContent=currentResults.length+' '+(currentResults.length===1?'result':'results');
  $('searchEmpty').hidden = true;
  $('backBtn').hidden = !prevSearch;
  $('artistRadioBtn').hidden = !(m.query.startsWith('open:UC') && !m.error && (m.results || []).length);
  if (m.error) { autoArtist = ''; $('searchMsg').textContent = 'Search failed: ' + m.error; return; }
  if (autoArtist && m.query === lastQuery) {
    const want = autoArtist.toLowerCase();
    autoArtist = '';
    const artists = currentResults.filter((r) => r.kind === 'artist');
    const hit = artists.find((r) => r.title.toLowerCase() === want) || artists[0];
    if (hit) { openArtist(hit); return; }
  }
  if (!currentResults.length) {
    $('searchMsg').textContent = m.query.startsWith('open:') || m.query.startsWith('related:') ? 'Nothing to show here.' : `No results for “${queryText(m.query)}”. Try different words.`;
    return;
  }
  $('searchMsg').textContent = '';
  for (const r of currentResults) list.append(itemRow(r));
}

let phoneBrowse=null,browseStack=[],browseOrigin='search',browseOriginScroll=0,browseTimer=null;
const browseCache=new Map();
function browseRemember(query,items){browseCache.delete(query);browseCache.set(query,{items,at:Date.now()});if(browseCache.size>20)browseCache.delete(browseCache.keys().next().value);}
function browseReset(){clearTimeout(browseTimer);phoneBrowse=null;browseStack=[];$('v-search').dataset.browse='off';$('browsePage').hidden=true;$('browseResults').textContent='';$('browseTitle').textContent='';$('browseArt').style.backgroundImage='';$('browseBackdrop').style.backgroundImage='';}
function browseBack(){
  if(browseStack.length){clearTimeout(browseTimer);const old=browseStack.pop();phoneBrowse=old;browseDraw();window.scrollTo(0,old.scroll||0);if(old.loading)browseFetch();return;}
  const origin=browseOrigin,scroll=browseOriginScroll;browseReset();if(origin!=='search')setView(origin);window.scrollTo(0,scroll);if(origin==='search')phoneScroll.search=scroll;
}
function openArtist(r){
  const collection=['album','playlist'].includes(r.kind),id=collection?'VL'+r.playlistId:r.browseId;
  const kind=collection?r.kind:'artist';
  openBrowsePage({...r,kind,browseId:id},'open:'+id,'open',id,/^(UC|MPREb_|VL)[A-Za-z0-9_-]{4,60}$/.test(id||''));
}
function openBrowsePage(r,query,command,value,supported=true){
  if(collectionProtected())return;
  if(phoneBrowse&&view==='search'){
    if(phoneBrowse.query===query){if(command==='related')browseFetch();return;}
    phoneBrowse.scroll=window.scrollY;browseStack.push(phoneBrowse);if(browseStack.length>15)browseStack.shift();
  }else{browseStack=[];browseOrigin=view==='library'?'library':view==='playing'?'playing':'search';browseOriginScroll=window.scrollY;}
  clearTimeout(browseTimer);
  const cached=browseCache.get(query);
  phoneBrowse={r,query,command,value,supported,items:cached?.items||[],loaded:!!cached,loading:false,filter:'all',error:'',cached:!!cached,scroll:0};
  setView('search');$('v-search').dataset.browse='on';$('browsePage').hidden=false;browseDraw();window.scrollTo(0,0);browseFetch();
}
function browseFetch(){
  if(collectionProtected())return;
  const p=phoneBrowse;if(!p)return;clearTimeout(browseTimer);
  if(!p.supported){p.error='This collection can be played but its tracks cannot be opened by the current connection.';p.loading=false;browseDraw();return;}
  if(p.command==='related'){p.r.subtitle=last?.title?'Inspired by '+last.title:'Discover more music';p.r.thumb=last?.art||'';p.sourceKey=phoneTrackKey();p.items=[];p.loaded=false;p.cached=false;}
  p.error='';p.loading=true;browseDraw();
  if(!cmd(p.command,p.value)){p.loading=false;p.error=p.loaded?'Showing saved results. PC offline.':'Connect to your PC to load this page.';browseDraw();return;}
  browseTimer=setTimeout(()=>{if(phoneBrowse===p){p.loading=false;p.error=p.loaded?'Showing saved results. Refresh timed out.':'No response from your PC. Try refresh.';browseDraw();}},14000);
}
function browseReceive(m){
  const p=phoneBrowse;if(!p||m.query!==p.query)return;clearTimeout(browseTimer);p.loading=false;
  if(p.command==='related'&&p.sourceKey!==phoneTrackKey()){p.error='The playing song changed while loading. Refresh for similar songs.';browseDraw();return;}
  if(m.error){p.error=p.loaded?'Showing saved results. Refresh failed.':'Could not open this page: '+m.error;}
  else{p.items=m.results||[];p.error='';p.loaded=true;p.cached=false;if(p.command==='open')browseRemember(p.query,p.items);}
  browseDraw();
}
function browseDraw(){
  const p=phoneBrowse;if(!p)return;const r=p.r,collection=['album','playlist'].includes(r.kind),artist=r.kind==='artist',related=r.kind==='related';
  $('browseCrumb').textContent=browseStack.length?browseStack[browseStack.length-1].r.title:(browseOrigin==='library'?'Library':browseOrigin==='playing'?'Now playing':'Search');
  $('browseTitle').textContent=r.title||'Music';$('browseSubtitle').textContent=r.subtitle||'';$('browseSubtitle').hidden=!r.subtitle;
  $('browseKind').textContent=artist?'Artist':related?'Discover':r.kind==='album'?'Album':'Playlist';
  const art=r.thumb?cssUrl(r.thumb):'';$('browseArt').style.backgroundImage=art;$('browseBackdrop').style.backgroundImage=art;$('browseArt').dataset.kind=r.kind;$('browseFallback').hidden=!!art;$('browseFallbackIcon').setAttribute('href',artist?'#i-user':related?'#i-radio':'#i-lib');
  const songs=p.items.filter(x=>x.kind==='song'),others=p.items.length-songs.length;
  $('browseMeta').textContent=p.loaded?(songs.length?songs.length+' tracks shown':'')+(others?(songs.length?' · ':'')+others+' other results':'')||'No items returned':'';
  $('browsePlay').hidden=!collection&&!artist&&!related;$('browsePlayLabel').textContent=artist?'Artist radio':related?'Play first song':'Play collection';$('browsePlayIcon').setAttribute('href',artist?'#i-radio':'#i-play');
  $('browseNext').hidden=$('browseEnd').hidden=$('browsePin').hidden=!collection;
  $('browsePin').setAttribute('aria-pressed',String(phonePins.has(r.playlistId)));$('browsePin').setAttribute('aria-label',phonePins.has(r.playlistId)?'Unpin collection':'Pin collection');
  browseOnline();
  $('browseStatus').textContent=p.error||(p.loading?(p.loaded?'Showing saved results · refreshing…':'Loading from your PC…'):p.cached?'Saved results from this session':p.loaded?'Showing available results from your PC':'');
  $('browseRetry').disabled=p.loading;$('browseRetry').hidden=!p.supported;$('browseLoading').hidden=!p.loading||p.loaded;
  const groups=[['song','Tracks'],['album','Albums'],['playlist','Playlists'],['artist','Artists']].map(([kind,label])=>({kind,label,items:p.items.filter(x=>x.kind===kind)})).filter(g=>g.items.length);
  if(!groups.some(g=>g.kind===p.filter))p.filter='all';
  const filters=$('browseFilters');filters.textContent='';filters.hidden=groups.length<2;
  for(const g of [{kind:'all',label:'All',items:p.items},...groups]){const btn=document.createElement('button');btn.type='button';btn.textContent=g.label+' · '+g.items.length;btn.setAttribute('aria-pressed',String(p.filter===g.kind));btn.onclick=()=>{p.filter=g.kind;browseDraw();};filters.append(btn);}
  const out=$('browseResults');out.textContent='';
  for(const g of groups){
    if(p.filter!=='all'&&p.filter!==g.kind)continue;
    const section=document.createElement('section'),title=document.createElement('h3'),list=document.createElement('ul');section.className='browse-section';title.textContent=g.label;list.className='tracks '+(g.kind==='song'?'browse-indexed':'browse-grid');
    g.items.forEach((item,i)=>{const row=itemRow(item);if(g.kind==='song'){const index=document.createElement('span');index.className='browse-index';index.textContent=String(i+1);row.prepend(index);row.dataset.browseVideo=item.videoId;}list.append(row);});
    section.append(title,list);out.append(section);
  }
  if(p.loaded&&!p.items.length&&!p.loading){const empty=document.createElement('div');empty.className='browse-empty';empty.textContent='No items were returned for this page.';out.append(empty);}
}
function browseOnline(){if(!phoneBrowse)return;const online=$('app').dataset.pc==='on';$('browsePlay').disabled=!online||(phoneBrowse.r.kind==='related'&&!phoneBrowse.items.some(x=>x.kind==='song'));$('browseNext').disabled=$('browseEnd').disabled=!online;}
$('browseBack').onclick=browseBack;$('browseSearch').onclick=()=>{browseReset();window.scrollTo(0,0);$('q').focus();};$('browseRetry').onclick=browseFetch;
$('browsePlay').onclick=()=>{const p=phoneBrowse;if(!p)return;const r=p.r;let ok=false;if(r.kind==='artist')ok=cmd('artist_radio',r.browseId);else if(r.kind==='related'){const song=p.items.find(x=>x.kind==='song');if(song)ok=cmd('play_video',song.videoId);}else ok=cmd('play_collection',r.playlistId);if(ok){toast('Starting playback…');setView('playing');}};
$('browseNext').onclick=()=>{if(phoneBrowse&&cmd('collection_next',phoneBrowse.r.playlistId))toast('Requested play next');};
$('browseEnd').onclick=()=>{if(phoneBrowse&&cmd('collection_end',phoneBrowse.r.playlistId))toast('Requested add to queue');};
$('browsePin').onclick=()=>{const id=phoneBrowse?.r.playlistId;if(!id)return;if(phonePins.has(id))phonePins.delete(id);else if(phonePins.size<80)phonePins.add(id);phoneWrite('pins',JSON.stringify([...phonePins]));browseDraw();};
$('backBtn').onclick=browseBack;

document.querySelectorAll('#kinds .chip').forEach((b) => {
  b.onclick = () => {
    buzz();
    searchKind = b.dataset.kind;
    document.querySelectorAll('#kinds .chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    if ($('q').value.trim()) $('searchForm').requestSubmit();
  };
});

/* ---------- library ---------- */
let libSection = 'home';
const libCache = {};
let libTimer = null;
// Recovery can only display an already authorized, fresh owner snapshot in this page.
// Never trust legacy persistent cache entries as proof of a room's authorization.
const LIB_RECOVERY_TTL=10*60000,libraryAuthorization=new WeakMap();
let collectionProtecting=false,libraryRecoveryTimer=null,recoverySearchQuery='',protectedLiveSearch=null,protectedLivePlay=null;
function collectionProtected(){return collectionProtecting||ws?.relayDegraded===true;}
function collectionCacheIdentity(){return !phonePaused&&(getToken()||getDevice())&&ws?.phoneAuthed===true&&ws.readyState===1&&ws.collectionIdentity===commandIdentity()&&phoneContextMatches(ws)?ws.collectionIdentity:'';}
function collectionOwnerIdentity(){return getToken()&&getCode()&&!getDevice()?collectionCacheIdentity():'';}
// BEGIN protected live search phone
function protectedSearchAvailable(){
  return ws?.relayDegraded===true&&ws.protectedSearchAvailable===true&&!!collectionOwnerIdentity();
}
function protectedSearchText(en,he){return phoneLocale==='he'?he:en;}
function protectedLiveSearchCurrent(item){
  return !!item&&item.socket===ws&&protectedSearchAvailable()&&$('q').value.trim().slice(0,100)===item.query&&performance.now()<=item.deadline&&Date.now()>=item.startedWall&&Date.now()<=item.deadlineWall;
}
function clearProtectedLiveSearch(){
  clearProtectedLivePlay();
  if(!protectedLiveSearch)return;
  clearTimeout(protectedLiveSearch.timer);protectedLiveSearch=null;
  $('results').textContent='';$('searchResultCount').textContent='';$('searchEmpty').hidden=true;
  $('searchMsg').textContent=collectionUnavailable('search');
}
function protectedSearchPeerStatus(sock,m){
  if(sock!==ws||sock.relayDegraded!==true||sock.phoneAuthed!==true||!phoneContextMatches(sock))return;
  const hadPlay=sock.protectedSearchPlayAvailable===true;
  sock.protectedSearchAvailable=m.online===true&&m.protectedSearch===true;
  sock.protectedSearchPlayAvailable=sock.protectedSearchAvailable&&m.protectedSearchPlay===true;
  if(!protectedSearchAvailable()||hadPlay&&!sock.protectedSearchPlayAvailable)clearProtectedLiveSearch();
  if(!protectedLiveSearch&&!protectedLivePlay&&!recoverySearchQuery&&collectionProtected())$('searchMsg').textContent=collectionUnavailable('search');
}
function startProtectedLiveSearch(query){
  if(!protectedSearchAvailable())return false;
  clearProtectedLiveSearch();clearRecoverySearch();
  if(searchKind!=='song'){
    $('searchMsg').textContent=protectedSearchText('Protected live search supports songs only.','חיפוש חי במצב מוגן תומך בשירים בלבד.');return true;
  }
  if(!query||query.length>100||query!==query.trim()||/[\x00-\x1f\x7f-\x9f]/.test(query))return false;
  let request;try{request=[...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');}catch{return false;}
  const socket=ws,startedWall=Date.now(),expiresAt=startedWall+(socket.serverOffset||0)+20000,item={socket,request,query,deadline:performance.now()+20000,startedWall,deadlineWall:startedWall+20000,phase:'pending'};
  protectedLiveSearch=item;
  $('results').textContent='';$('searchResultCount').textContent='';$('searchEmpty').hidden=true;
  $('searchMsg').textContent=protectedSearchText('Searching live on your PC…','מחפש בזמן אמת במחשב…');
  const fail=()=>{if(protectedLiveSearch!==item)return;clearProtectedLiveSearch();$('searchMsg').textContent=protectedSearchText('Live search could not complete. Try again.','החיפוש החי לא הושלם. נסו שוב.');};
  item.timer=setTimeout(fail,20000);
  try{socket.send(JSON.stringify({type:'protected_search_request',request,query,expiresAt}));}catch{fail();}
  return true;
}
function receiveProtectedLiveSearch(sock,m){
  const item=protectedLiveSearch;
  if(!protectedLiveSearchCurrent(item)||sock!==item.socket||item.phase!=='pending'||m.request!==item.request||m.query!==item.query||
    typeof m.ok!=='boolean'||!Array.isArray(m.results)||m.results.length>20)return;
  clearTimeout(item.timer);
  if(!m.ok){clearProtectedLiveSearch();$('searchMsg').textContent=protectedSearchText('Live search could not complete. Try again.','החיפוש החי לא הושלם. נסו שוב.');return;}
  const list=$('results');list.textContent='';
  const rows=m.results.filter(r=>r&&typeof r.title==='string'&&r.title.length>0&&r.title.length<=160&&typeof r.subtitle==='string'&&r.subtitle.length<=160);
  $('searchResultCount').textContent=String(rows.length);
  item.selectors=new Set();
  for(const r of rows){
    const selectable=ws?.protectedSearchPlayAvailable===true&&typeof r.selector==='string'&&/^[a-f0-9]{32}$/.test(r.selector)&&!item.selectors.has(r.selector);
    if(selectable)item.selectors.add(r.selector);
    const selector=r.selector;
    list.append(trackRow({title:r.title,subtitle:r.subtitle},null,selectable?()=>selectProtectedLiveSong(item,selector):null));
  }
  $('searchMsg').textContent=item.selectors.size?protectedSearchText('Live PC results · tap a song to request playback','תוצאות חיות מהמחשב · לחצו על שיר לבקשת ניגון'):protectedSearchText('Live PC results · songs only · read only','תוצאות חיות מהמחשב · שירים בלבד · לקריאה בלבד');
  item.phase='display';item.deadline=performance.now()+30000;item.startedWall=Date.now();item.deadlineWall=item.startedWall+30000;
  item.timer=setTimeout(()=>{if(protectedLiveSearch===item)clearProtectedLiveSearch();},30000);
}
function clearProtectedLivePlay(){
  if(!protectedLivePlay)return;
  clearTimeout(protectedLivePlay.timer);protectedLivePlay=null;
  $('searchMsg').textContent=collectionUnavailable('search');
}
function protectedPlayCurrent(item){
  return !!item&&item.socket===ws&&protectedSearchAvailable()&&ws.protectedSearchPlayAvailable===true&&
    $('q').value.trim().slice(0,100)===item.query&&performance.now()<=item.deadline&&Date.now()>=item.startedWall&&Date.now()<=item.deadlineWall;
}
function protectedPlayUnconfirmed(item){
  if(protectedLivePlay!==item)return;
  clearProtectedLivePlay();
  $('searchMsg').textContent=protectedSearchText('Playback request unconfirmed. Check Now playing before trying again.','בקשת הניגון לא אומתה. בדקו את הנגן לפני ניסיון נוסף.');
}
function selectProtectedLiveSong(search,selector){
  if(protectedLiveSearch!==search||search.phase!=='display'||!protectedLiveSearchCurrent(search)||
    ws?.protectedSearchPlayAvailable!==true||!search.selectors?.has(selector)||protectedLivePlay)return;
  let selectionId;try{selectionId=[...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');}catch{return;}
  const socket=ws,startedWall=Date.now(),item={socket,request:search.request,query:search.query,selectionId,
    deadline:performance.now()+10000,startedWall,deadlineWall:startedWall+10000};
  // Remove all actions before dispatch; a lost acknowledgement cannot cause an
  // automatic retry or allow a second tap to resend the same selection.
  clearProtectedLiveSearch();protectedLivePlay=item;
  $('searchMsg').textContent=protectedSearchText('Requesting selected song on your PC…','מבקש לנגן את השיר שנבחר במחשב…');
  item.timer=setTimeout(()=>protectedPlayUnconfirmed(item),10000);
  try{socket.send(JSON.stringify({type:'protected_search_play',request:item.request,selector,selectionId,
    expiresAt:startedWall+(socket.serverOffset||0)+10000}));}catch{protectedPlayUnconfirmed(item);}
}
function receiveProtectedLivePlay(sock,m){
  const item=protectedLivePlay;if(!protectedPlayCurrent(item)||sock!==item.socket||m.request!==item.request||m.selectionId!==item.selectionId||
    !['not_sent','unconfirmed'].includes(m.status)||typeof m.peerReported!=='boolean')return;
  clearProtectedLivePlay();
  $('searchMsg').textContent=m.status==='not_sent'?protectedSearchText('Selected song request was not sent. Search again.','בקשת השיר לא נשלחה. חפשו שוב.'):
    m.peerReported?protectedSearchText('PC reported the selected song playing; not independently verified.','המחשב דיווח שהשיר שנבחר מתנגן; לא אומת באופן עצמאי.'):
    protectedSearchText('Playback request unconfirmed. Check Now playing before trying again.','בקשת הניגון לא אומתה. בדקו את הנגן לפני ניסיון נוסף.');
}
// END protected live search phone
function authorizedRecoveryLibrary(m){
  const identity=collectionOwnerIdentity(),now=Date.now();
  return !!identity&&ws?.relayDegraded===true&&!!m&&libraryAuthorization.get(m)===identity&&Number.isFinite(m.at)&&m.at<=now&&now-m.at<LIB_RECOVERY_TTL;
}
// Filter only in-page snapshots already authorized for protected display.
// Never retain a separate index, send a query, or show track actions here.
function recoveryLibraryMatches(query,snapshots,allowed){
  const q=String(query||'').trim().slice(0,100).toLocaleLowerCase(),out=[],seen=new Set();let n=0;
  if(!q)return out;
  for(const m of snapshots.slice(0,8)){
    if(!allowed(m)||m.error)continue;
    const groups=[m.items,...(Array.isArray(m.shelves)?m.shelves.slice(0,12).map(s=>s?.items):[])];
    for(const rows of groups){if(!Array.isArray(rows))continue;for(const r of rows.slice(0,160)){
      if(++n>1200||out.length>=80)return out;
      if(typeof r?.title!=='string')continue;
      const title=r.title.slice(0,160),subtitle=typeof r.subtitle==='string'?r.subtitle.slice(0,160):'',key=JSON.stringify([title,subtitle]);
      if((title+' '+subtitle).toLocaleLowerCase().includes(q)&&!seen.has(key)){seen.add(key);out.push({title,subtitle});}
    }}
  }
  return out;
}
function clearRecoverySearch(){
  if(!recoverySearchQuery)return;
  recoverySearchQuery='';$('results').textContent='';$('searchResultCount').textContent='';
  $('searchEmpty').hidden=true;$('searchMsg').textContent=collectionProtected()?collectionUnavailable('search'):'';
}
function drawRecoverySearch(){
  if(!collectionProtected()||!recoverySearchQuery)return;
  const saved=Object.values(libCache).filter(authorizedRecoveryLibrary);
  if(!saved.length){clearRecoverySearch();return;}
  const rows=recoveryLibraryMatches(recoverySearchQuery,saved,authorizedRecoveryLibrary),list=$('results');
  list.textContent='';$('searchResultCount').textContent=String(rows.length);
  $('searchEmpty').hidden=true;$('searchMsg').textContent=phoneLocale==='he'?'חיפוש בספרייה השמורה בלבד · לא חי · ייתכן שחלק מהתוצאות חסרות או פגו':'Saved library only · not live · results may be incomplete or expired';
  for(const row of rows)list.append(trackRow(row,null,null));
}
function collectionPruneRecovery(){
  if(protectedLiveSearch&&!protectedLiveSearchCurrent(protectedLiveSearch))clearProtectedLiveSearch();
  if(protectedLivePlay&&!protectedPlayCurrent(protectedLivePlay))clearProtectedLivePlay();
  clearTimeout(libraryRecoveryTimer);
  for(const section of Object.keys(libCache))if(!authorizedRecoveryLibrary(libCache[section]))delete libCache[section];
  const expiry=Math.min(...Object.values(libCache).map(m=>m.at+LIB_RECOVERY_TTL));
  if(Number.isFinite(expiry))libraryRecoveryTimer=setTimeout(()=>{if(collectionProtected())loadLibrary(false);},Math.max(1,expiry-Date.now()));
  if(recoverySearchQuery)drawRecoverySearch();
}
function collectionUnavailable(kind,cached=false){
  if(collectionProtected()){
    if(kind==='search')return protectedSearchAvailable()?protectedSearchText('Live song search available · read only','חיפוש חי של שירים זמין · לקריאה בלבד'):(phoneLocale==='he'?'החיפוש אינו זמין במצב ניגון מוגן.':'Search is unavailable in protected playback.');
    return cached?(phoneLocale==='he'?'מציג את הספרייה השמורה · לקריאה בלבד · רענון לאחר התאוששות':'Showing saved library · read only · refresh after recovery'):(phoneLocale==='he'?'הספרייה אינה זמינה במצב ניגון מוגן.':'Library is unavailable in protected playback.');
  }
  return cached?'Showing saved library · PC offline':'Not connected to your PC yet.';
}
function collectionLeaveProtected(){
  const hadLive=!!protectedLiveSearch||!!protectedLivePlay;collectionProtecting=false;clearTimeout(libraryRecoveryTimer);clearProtectedLiveSearch();clearRecoverySearch();$('libMix').disabled=false;
  const label=phoneLocale==='he'?'החיפוש אינו זמין במצב ניגון מוגן.':'Search is unavailable in protected playback.';
  if(hadLive||$('searchMsg').textContent===label)$('searchMsg').textContent='';
}
function collectionInvalidateLibrary(){for(const section of Object.keys(libCache))delete libCache[section];clearRecoverySearch();collectionHideLibrary();}
function collectionHideLibrary(){
  clearTimeout(libTimer);phoneLibSnapshot=null;
  for(const id of ['libList','libCount','libRecentItems'])$(id).textContent='';
  $('libRecent').hidden=true;$('libMsg').textContent=collectionUnavailable('library');
}
function collectionClearSearch(){
  clearProtectedLiveSearch();clearRecoverySearch();clearTimeout(searchTimer);clearTimeout(suggestTimer);
  browseReset();browseCache.clear();currentResults=[];lastQuery='';prevSearch=null;autoArtist='';suggested={query:'',items:[]};
    for(const id of ['results','searchResultCount','suggest'])$(id).textContent='';
    for(const id of ['suggest','backBtn','artistRadioBtn','searchEmpty'])$(id).hidden=true;
    wantPlaylist=false;phonePlaylistTarget=null;mixCancel=true;mixCandidates=[];mixSelected.clear();
    if($('mixDlg').open)$('mixDlg').close();
    if($('picker').open&&phonePickType==='Add this song to…')$('picker').close();
    if($('trackActions').open)$('trackActions').close();
}
function collectionEnterProtected(){
  const entering=!collectionProtecting;collectionProtecting=true;
  clearTimeout(searchTimer);clearTimeout(libTimer);clearTimeout(suggestTimer);
  if(entering)collectionClearSearch();
  if(protectedLiveSearch&&!protectedLiveSearchCurrent(protectedLiveSearch))clearProtectedLiveSearch();
  if(!recoverySearchQuery&&!protectedLiveSearch&&!protectedLivePlay)$('searchMsg').textContent=collectionUnavailable('search');$('libMix').disabled=true;
  loadLibrary(false);
}
const LIB_KEY = 'lib_';
function storedLib(section) {
  // Historical unscoped storage cannot prove which room supplied a cache.
  // Keep it untouched for existing settings/data; only return bound in-page snapshots.
  const m=libCache[section],identity=collectionCacheIdentity();
  if(collectionProtected())return authorizedRecoveryLibrary(m)?m:null;
  return identity&&m&&libraryAuthorization.get(m)===identity&&Number.isFinite(m.at)&&m.at<=Date.now()&&Date.now()-m.at<LIB_RECOVERY_TTL?m:null;
}
// Shows what was loaded last time at once and refreshes it quietly in the background, so the
// Library feels instant even while the relay or the PC is slow to answer.
function loadLibrary(force) {
  clearTimeout(libTimer);
  const section = libSection;
  if(collectionProtected()){
    collectionPruneRecovery();
    const snapshot=libCache[section];
    if(snapshot){drawLibrary(snapshot);$('libMsg').textContent=collectionUnavailable('library',true);}
    else{collectionHideLibrary();$('libMsg').textContent=collectionUnavailable('library');}
    return;
  }
  const stale = force ? null : storedLib(section);
  if (stale) {
    drawLibrary(stale);
    const fresh = libCache[section] && Date.now() - (libCache[section].at || 0) < 10 * 60000 && section !== 'history' && section !== 'home';
    if (fresh) {$('libMsg').textContent=phoneLocale==='he'?'מציג ספרייה שנשמרה בהפעלה זו':'Showing saved library from this session';return;}
    if(cmd('library',section))$('libMsg').textContent='Showing saved library · refreshing…';else $('libMsg').textContent=collectionUnavailable('library',true);
    return;
  }
  $('libList').textContent = '';$('libCount').textContent='';phoneLibSnapshot=null;phoneDrawRecent(section);
  $('libMsg').textContent = 'Loading…';
  if (!cmd('library', section)) { $('libMsg').textContent = collectionUnavailable('library'); return; }
  // A command can be lost while the PC reconnects, so ask once more before giving up.
  libTimer = setTimeout(() => {
    if (libSection !== section||collectionProtected()||!collectionCacheIdentity()) return;
    if (!cmd('library', section)) { $('libMsg').textContent = collectionUnavailable('library'); return; }
    libTimer = setTimeout(() => { $('libMsg').textContent = ws?.relayDegraded?collectionUnavailable('library'):'No response. Check that YouTube Music is open on the PC.'; }, 12000);
  }, 5000);
}
function renderLibrary(m) {
  if(collectionProtected()||!collectionCacheIdentity())return;
  m.at=Date.now();libraryAuthorization.set(m,collectionCacheIdentity());
  if (!m.error) {
    libCache[m.section] = m;
    // No new unscoped persistent library snapshots.
  }
  if (wantPlaylist && m.section === 'playlists') { wantPlaylist = false; if (!m.error) openPlaylistPick(); else {phonePlaylistTarget=null;toast("Couldn't load your playlists: " + m.error);} }
  if (m.section !== libSection) { if(libSection==='home'&&m.section==='history')phoneDrawRecent('home');return; }
  clearTimeout(libTimer);
  if (m.error && storedLib(m.section)) { $('libMsg').textContent='Showing saved library · refresh failed';return; }   // keep showing the old list if a quiet refresh fails
  drawLibrary(m);
}
function drawLibrary(m) {
  if(collectionProtected()?!authorizedRecoveryLibrary(m):!collectionCacheIdentity()||libraryAuthorization.get(m)!==collectionCacheIdentity()||!Number.isFinite(m.at)||m.at>Date.now()||Date.now()-m.at>=LIB_RECOVERY_TTL)return;
  phoneLibSnapshot=m;phoneDrawRecent(m.section,m);
  // A saved-only protected view never loads external artwork or attaches
  // any track/navigation action. Keep the original snapshot in its existing
  // scoped cache so normal recovery can restore the ordinary rows.
  const protectedRow=r=>trackRow({title:typeof r?.title==='string'?r.title.slice(0,160):'',
    subtitle:typeof r?.subtitle==='string'?r.subtitle.slice(0,160):''},null,null);
  const list = $('libList');$('libCount').textContent=!m.error&&m.items?.length?m.items.length+' items':'';list.classList.toggle('grid-library',phoneLibraryGrid);
  list.textContent = '';
  if (m.error) { $('libMsg').textContent = "Couldn't load your library: " + m.error; return; }
  if (!m.items.length) { $('libMsg').textContent = 'Nothing here yet.'; return; }
  $('libMsg').textContent = '';
  if (m.shelves && m.shelves.length) {
    for (const sh of m.shelves) {
      const li = document.createElement('li');
      li.className = 'shelf';
      li.setAttribute('role', 'presentation');
      li.textContent = sh.title;
      list.append(li);
      for (const r of phonePinnedOrder(sh.items)) list.append(collectionProtected()?protectedRow(r):phoneLibraryRow(r));
    }
    return;
  }
  for (const r of phonePinnedOrder(m.items)) list.append(collectionProtected()?protectedRow(r):phoneLibraryRow(r));
}
document.querySelectorAll('#libTabs .chip').forEach((b) => {
  b.onclick = () => {
    buzz();
    libSection = b.dataset.section;
    document.querySelectorAll('#libTabs .chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    loadLibrary(false);
  };
});
$('libRefresh').onclick = () => { buzz(); if(collectionProtected()){loadLibrary(false);return;} delete libCache[libSection]; loadLibrary(true); };

$('q').addEventListener('input',()=>{if(recoverySearchQuery&&$('q').value.trim().slice(0,100)!==recoverySearchQuery)clearRecoverySearch();if(protectedLiveSearch&&!protectedLiveSearchCurrent(protectedLiveSearch))clearProtectedLiveSearch();if(protectedLivePlay&&!protectedPlayCurrent(protectedLivePlay))clearProtectedLivePlay();});
// Resume may have delayed a result-expiry timer; never show an expired live result as current.
function protectedSearchResume(){if(protectedLiveSearch&&!protectedLiveSearchCurrent(protectedLiveSearch))clearProtectedLiveSearch();if(protectedLivePlay&&!protectedPlayCurrent(protectedLivePlay))clearProtectedLivePlay();}
document.addEventListener('visibilitychange',protectedSearchResume);window.addEventListener('pageshow',protectedSearchResume);
$('searchForm').onsubmit = (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  clearTimeout(searchTimer);
  if(collectionProtected()){if(startProtectedLiveSearch(q.slice(0,100)))return;clearProtectedLiveSearch();recoverySearchQuery=q.slice(0,100);collectionPruneRecovery();return;}
  if(phoneBrowse)browseReset();
  $('q').blur();$('musicSearchClear').hidden=false;
  remember(q);
  $('suggest').hidden = true;
  lastQuery = `${searchKind}|${q}`;
  prevSearch = null;
  $('backBtn').hidden = true;
  $('artistRadioBtn').hidden = true;
  $('results').textContent = '';
  $('searchEmpty').hidden = true;
  $('searchMsg').textContent = 'Searching…';
  if (!cmd('search', lastQuery)) { $('searchMsg').textContent = collectionUnavailable('search'); return; }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    $('searchMsg').textContent = ws?.relayDegraded?collectionUnavailable('search'):'No response. Check that YouTube Music is open on the PC.';
  }, 10000);
};

