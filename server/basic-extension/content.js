// Generated isolated bootstrap. Never put credentials into the page world.
(async()=>{
  const c=await chrome.storage.local.get(['relayUrl','token','allowHttp','pcCode','youtube']);
  if(!c.token||!c.relayUrl||location.hostname==='www.youtube.com'&&!c.youtube)return;
  let u;try{u=new URL(c.relayUrl);}catch{return;}
  if(u.protocol!=='https:'&&!(u.protocol==='http:'&&(c.allowHttp||['localhost','127.0.0.1','[::1]'].includes(u.hostname))))return;
  globalThis.__YTMR_CONFIG__={relay:u.origin,token:c.token,pcCode:c.pcCode||'',version:"2.4.16"};
  try{
// ytmr-payload content.js
// Runs in Chrome's "user script" world on music.youtube.com. It holds this PC's connection to
// your relay, reports what is playing, and carries out commands from the phone.
// The browser extension only downloads and starts this file; everything in it (and in page.js)
// updates over the air from your own relay server.

(() => {
  const CFG = globalThis.__YTMR_CONFIG__ || {};
  if (!CFG.relay || !CFG.token) return;
  // Regular YouTube (only if the owner turned it on in the extension's settings). YouTube Music is the main target.
  const IS_YT = location.hostname === 'www.youtube.com';
  const PROTECTED_SEARCH_SITE=location.hostname==='music.youtube.com';

  // ---- Lifecycle: exactly one live copy per tab ----
  // A newer copy (an update applied to an open tab) tells the older one to stop.
  const ac = new AbortController();
  const timers = [];
  let active = true;
  let sock = null;
  let reconnectTimer = null;
  let directPeer=null;
  let protectedSearchPending=null,pageProtectedSearch=false,protectedPlayPending=null,pageProtectedSearchPlay=false;

  function shutdown() {
    active = false;
    closeDirect(false);clearProtectedSearch();clearProtectedPlay();
    ac.abort();
    timers.forEach(clearInterval);
    clearTimeout(reconnectTimer);
    const s = sock;
    sock = null;
    if (s) { s.onclose = null; try { s.close(); } catch { /* ignore */ } }
    if (releaseLock) { try { releaseLock(); } catch { /* ignore */ } releaseLock = null; }
  }

  const myId = Math.random().toString(36).slice(2);
  document.documentElement.dataset.ytmrOwner = myId;
  document.dispatchEvent(new CustomEvent('ytmr-takeover'));
  document.addEventListener('ytmr-takeover', () => {
    if (document.documentElement.dataset.ytmrOwner !== myId) shutdown();
  }, { signal: ac.signal });

  const every = (fn, ms) => timers.push(setInterval(fn, ms));

  // Chrome doesn't freeze a page that holds a Web Lock, so this tab keeps its connection when it is
  // in the background. (Released when this copy stops.)
  let releaseLock = null;
  try {
    navigator.locks.request('ytmr-keepalive', () => new Promise((resolve) => { releaseLock = resolve; })).catch(() => {});
  } catch { /* not available */ }

  // Lets the extension's settings page show what this tab is doing (optional; ignored if unavailable).
  function note(state) {
    try {
      const p = chrome.runtime.sendMessage({ type: 'pc-status', state, version: CFG.version });
      if (p && p.catch) p.catch(() => {});
    } catch { /* messaging is not available */ }
  }

  // ---- Connection to the relay ----
  let backoff = 1000;
  let lastRx = 0;
  let replaced = false;
  let playWish = 0;   // when the phone last asked for play
  let refused = false;
  let lastReclaim = 0;

  const wsBase = () => {
    const u = new URL(CFG.relay);
    return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`;
  };

  function sendWs(obj) {
    if (sock && sock.readyState === WebSocket.OPEN) {
      try { sock.send(JSON.stringify(obj)); return true; } catch { /* closing */ }
    }
    return false;
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30000);
  }

  // The relay may ask for the PC code (PC_CODE on the relay). The code itself is never sent:
  // we answer with HMAC-SHA256(code, token|pc|challenge).
  async function answerChallenge(s, nonce) {
    if (!CFG.pcCode) { try { s.close(); } catch { /* ignore */ } refused = true; note('needs-code'); return; }
    try {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey('raw', enc.encode(CFG.pcCode), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${CFG.token}|pc|${nonce}`));
      const proof = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
      if (sock === s) s.send(JSON.stringify({ type: 'auth', proof }));
    } catch { try { s.close(); } catch { /* ignore */ } }
  }

  // Owner-opted, authenticated, host-only WebRTC playback channel.
  function closeDirect(notify=true){
    const p=directPeer;directPeer=null;if(!p)return;
    clearTimeout(p.timer);try{p.pc.close();}catch{}
    if(notify&&p.socket===sock)sendWs({type:'direct_close',id:p.id});
  }
  function gatherDirect(pc){
    return new Promise(resolve=>{
      if(pc.iceGatheringState==='complete')return resolve();
      const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve();};
      const check=()=>{if(pc.iceGatheringState==='complete')finish();};
      const timer=setTimeout(finish,4500);pc.addEventListener('icegatheringstatechange',check);
    });
  }
  async function directOffer(msg,s){
    if(!s.directGuarded||sock!==s||!active||typeof RTCPeerConnection!=='function'||!/^[a-f0-9]{32}$/.test(msg.id||'')||typeof msg.sdp!=='string'||msg.sdp.length>10000)return;
    closeDirect(false);
    let pc;try{pc=new RTCPeerConnection({iceServers:[]});}catch{return;}
    const p={pc,id:msg.id,socket:s,channel:null,seen:new Set(),timer:null,at:0,count:0};directPeer=p;
    const current=()=>active&&directPeer===p&&sock===s&&s.readyState===1&&s.directGuarded&&Date.now()-lastRx<65000;
    const fail=()=>{if(directPeer===p)closeDirect();};
    p.timer=setTimeout(()=>{if(p.channel?.readyState!=='open')fail();},15000);
    pc.onconnectionstatechange=()=>{if(['failed','closed','disconnected'].includes(pc.connectionState))fail();};
    pc.ondatachannel=({channel})=>{
      if(!current()||p.channel||channel.label!=='ytmr-playback-v1'){channel.close();return;}
      p.channel=channel;channel.onclose=fail;channel.onerror=fail;channel.onopen=()=>clearTimeout(p.timer);
      channel.onmessage=ev=>{
        if(!current()||pc.connectionState!=='connected'||typeof ev.data!=='string'||ev.data.length>512)return;
        let v;try{v=JSON.parse(ev.data);}catch{return;}
        if(v?.type!=='cmd'||typeof v.receipt!=='string'||!/^[a-zA-Z0-9_-]{1,32}$/.test(v.receipt)||p.seen.has(v.receipt)||!['play','pause','toggle','next','previous','volume','seek'].includes(v.cmd))return;
        const now=Date.now()+(s.serverOffset||0);if(!Number.isFinite(v.expiresAt)||v.expiresAt<now||v.expiresAt>now+20000)return;
        if(v.cmd==='volume'&&(!Number.isFinite(v.value)||v.value<0||v.value>100)||v.cmd==='seek'&&(!Number.isFinite(v.value)||v.value<0||v.value>864000))return;
        const t=Date.now();if(t-p.at>=1000){p.at=t;p.count=0;}if(++p.count>12)return;
        if(p.seen.size>=512){fail();return;}p.seen.add(v.receipt);
        try{channel.send(JSON.stringify({type:'command_receipt',request:v.receipt,status:'received'}));}catch{return;}
        run(v.cmd,v.value).catch(()=>{});
      };
    };
    try{await pc.setRemoteDescription({type:'offer',sdp:msg.sdp});await pc.setLocalDescription(await pc.createAnswer());await gatherDirect(pc);if(!current()||!sendWs({type:'direct_answer',id:p.id,sdp:pc.localDescription.sdp}))fail();}catch{fail();}
  }
  function connect() {
    clearTimeout(reconnectTimer); reconnectTimer = null;
    if (!active || replaced || refused) return;
    if (sock && sock.readyState <= WebSocket.OPEN) return;

    let s;
    try {
      s = new WebSocket(`${wsBase()}/ws?role=pc&token=${encodeURIComponent(CFG.token)}`);
    } catch {
      scheduleReconnect();
      return;
    }
    sock = s;
    note('connecting');

    s.onopen = () => {
      if (sock !== s) { try { s.close(); } catch { /* ignore */ } return; }
      backoff = 1000;
      lastRx = Date.now();
      note('connected');
      report(true);
      sendWs({ type: 'version', version: String(CFG.version || '') });
      toPage('get_state'); // republish the Up next list
    };
    s.onmessage = (ev) => {
      if (sock !== s) return;
      lastRx = Date.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg && msg.type === 'challenge') { answerChallenge(s, msg.nonce); return; }
      if (msg && msg.type === 'authed') { s.directGuarded=msg.guarded===true;s.serverOffset=Number.isFinite(msg.serverTime)?msg.serverTime-Date.now():0;s.protectedSearchAuthed=msg.degraded===true;announceProtectedSearch();report(true); sendWs({ type: 'version', version: String(CFG.version || '') }); toPage('get_state'); return; }  // the relay accepted our code
      if(msg?.type==='protected_search_request'){startProtectedSearch(msg,s);return;}
      if(msg?.type==='protected_search_play'){startProtectedPlay(msg,s);return;}
      if(msg?.type==='direct_offer'){directOffer(msg,s).catch(()=>{});return;}
      if(msg?.type==='direct_close'){if(directPeer?.id===msg.id)closeDirect(false);return;}
      if(msg?.type==='connection_probe'&&/^[a-f0-9]{32}$/.test(msg.id||'')){
        pageIsReady=false;pageReady().then(ready=>{if(sock===s)sendWs({type:'connection_probe_result',id:msg.id,pageReady:ready,site:IS_YT?'yt':'ytm',player:!!video()});}).catch(()=>{});return;
      }
      if (msg && msg.type === 'cmd') {
        if(/^[a-f0-9]{32}$/.test(msg.receipt||'')){const expired=Number.isFinite(msg.expiresAt)&&msg.expiresAt<Date.now()+(s.serverOffset||0);sendWs({type:'command_receipt',id:msg.receipt,expired});if(expired)return;}
        run(msg.cmd, msg.value, msg.by).catch(() => {});
      }
    };
    s.onclose = (ev) => {
      if (sock !== s) return;
      closeDirect(false);clearProtectedSearch();clearProtectedPlay();sock = null;
      if (ev.code === 4000) {
        // Another tab or computer connected with the same token.
        replaced = true;
        note('replaced');
        // If this tab is the one playing music, take the connection back once;
        // otherwise wait until music starts here.
        const v = video();
        if (v && !v.paused && Date.now() - lastReclaim > 60000) reclaim(2000);
        return;
      }
      if (ev.code === 4003) {
        // The relay wants a PC code and ours is missing or wrong. Trying again would not help;
        // saving a new code in the settings starts a fresh copy of this script.
        refused = true;
        note(CFG.pcCode ? 'refused' : 'needs-code');
        return;
      }
      note('disconnected');
      scheduleReconnect();
    };
    s.onerror = () => { try { s.close(); } catch { /* ignore */ } };
  }

  function reclaim(delay) {
    lastReclaim = Date.now();
    setTimeout(() => {
      if (!active) return;
      replaced = false;
      backoff = 1000;
      connect();
    }, delay || 0);
  }

  // If Chrome froze this page and it wakes up, the connection is probably dead: check it right away.
  const wakeCheck = (event) => {
    if (!active || refused) return;
    if (!sock || sock.readyState !== WebSocket.OPEN) {
      if (!replaced) {
        // A background resume of a paused player is not an explicit reconnect request.
        // Keep an already scheduled retry; visible/playing/unknown state wakes as before.
        if (event?.type === 'resume' && document.hidden === true && video()?.paused === true &&
            (!playWish || Date.now() - playWish >= 90000) && reconnectTimer !== null) return;
        backoff = 1000; connect();
      }
      return;
    }
    const asked = Date.now(); const s = sock;
    sendWs({ type: 'ping' });
    // No answer within 5 seconds: the connection died while the page slept. Replace it.
    setTimeout(() => {
      if (!active || sock !== s || lastRx >= asked) return;
      closeDirect(false);clearProtectedSearch();clearProtectedPlay();sock = null; try { s.close(); } catch { /* ignore */ }
      note('disconnected'); scheduleReconnect();
    }, 5000);
  };
  document.addEventListener('resume', wakeCheck, { signal: ac.signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wakeCheck(); }, { signal: ac.signal });

  // Traffic every 20s: keeps the link alive and shows quickly when it has died.
  every(() => {
    if (!sock || sock.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastRx > 150000) {
      const s = sock;
      closeDirect(false);clearProtectedSearch();clearProtectedPlay();sock = null;
      try { s.close(); } catch { /* ignore */ }
      note('disconnected');
      scheduleReconnect();
      return;
    }
    if(directPeer&&Date.now()-lastRx>=65000)closeDirect();
    sendWs({ type: 'ping' });
  }, 20000);

  // ---- Reading the player ----
  // ---- Site selectors (updatable without a new payload) ----
  // The page elements this script reads and presses. The values below are the built-in ones. The
  // relay's /ota/selectors.json can replace any of them while the tab is open: when the site
  // changes its markup, fixing it is a one-line edit there, no code release and no reload.
  // Each value is one CSS selector or a list tried in order.
  const SEL = {
    likeRoot: 'ytmusic-player-bar ytmusic-like-button-renderer',
    like: ['#button-shape-like button', '#like-button button', 'button.like', '.like', '[aria-label="Like"]'],
    dislike: ['#button-shape-dislike button', '#dislike-button button', 'button.dislike', '.dislike', '[aria-label="Dislike"]'],
    ytLike: ['like-button-view-model button', '#segmented-like-button button'],
    ytDislike: ['dislike-button-view-model button', '#segmented-dislike-button button'],
    shuffle: ['ytmusic-player-bar .shuffle', 'ytmusic-player-queue .shuffle', '#queue-header .shuffle'],
    repeat: ['ytmusic-player-bar .repeat'],
    adSkip: ['.ytp-skip-ad-button', '.ytp-ad-skip-button', '.ytp-ad-skip-button-modern', '.ytp-skip-ad'],
    ytmTitle: ['.title'],
    ytmByline: ['.byline'],
    ytmArt: ['img#img', '.image'],
    ytTitle: ['h1.ytd-watch-metadata'],
    ytChannel: ['ytd-watch-metadata ytd-channel-name a', '#owner ytd-channel-name a'],
    playPause: ['#play-pause-button'],
  };
  const selList = (k) => (Array.isArray(SEL[k]) ? SEL[k] : [SEL[k]]);
  function applySelectors(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return 0;
    let n = 0;
    for (const [k, v] of Object.entries(o)) {
      if (!Object.prototype.hasOwnProperty.call(SEL, k)) continue;
      const list = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && x.trim() && x.length <= 200).slice(0, 12);
      if (!list.length || list.length !== (Array.isArray(v) ? v : [v]).length) continue;
      try { list.forEach((x) => document.createDocumentFragment().querySelector(x)); } catch { continue; }   // not a valid selector
      SEL[k] = k === 'likeRoot' ? list[0] : list;
      n++;
    }
    return n;
  }
  let selVersion = '';
  async function loadSelectors() {
    try {
      const r = await fetch(`${CFG.relay}/ota/selectors.json`, { cache: 'no-store', credentials: 'omit' });
      if (!r.ok) return;
      const j = await r.json();
      const body = j && (j.selectors || j);
      const tag = String((j && j.version) || '') + JSON.stringify(body).length;
      if (tag === selVersion) return;
      selVersion = tag;
      if (applySelectors(body)) reportSoon();
    } catch { /* offline or blocked: the built-in selectors stay */ }
  }
  // Tries each selector of a key in order (optionally inside a root element); a bad one is skipped.
  function qk(key, root) {
    for (const sel of selList(key)) {
      try { const el = (root || document).querySelector(sel); if (el) return el; } catch { /* skip */ }
    }
    return null;
  }
  const q = (sel) => { try { return document.querySelector(sel); } catch { return null; } };
  const bar = () => q('ytmusic-player-bar');
  const video = () => q('video');

  // ---- Extras: like, shuffle, repeat, speed, skip and the sleep timer ----
  // These read and press the site's own buttons, so they are best effort: if the site changes its
  // markup, the matching control simply does nothing (and says so on the phone).
    const likeBtn = (which) => {
    if (IS_YT) return qk(which === 'like' ? 'ytLike' : 'ytDislike');
    const root = q(SEL.likeRoot);
    return root ? qk(which === 'like' ? 'like' : 'dislike', root) : null;
  };
  const press = (el) => el.click();   // one plain click: extra pointer events could toggle twice
  function likeStatus() {
    if (IS_YT) return likeBtn('like')?.getAttribute('aria-pressed') === 'true' ? 'like' : likeBtn('dislike')?.getAttribute('aria-pressed') === 'true' ? 'dislike' : '';
    const r = q(SEL.likeRoot);
    const st = String(r?.getAttribute('like-status') || r?.likeStatus || '').toUpperCase();
    if (st === 'LIKE' || st === 'DISLIKE') return st.toLowerCase();
    if (likeBtn('like')?.getAttribute('aria-pressed') === 'true') return 'like';
    if (likeBtn('dislike')?.getAttribute('aria-pressed') === 'true') return 'dislike';
    return '';
  }
  function repeatMode() {
    if (IS_YT) return video()?.loop ? 'one' : 'none';
    const b = bar();
    const m = String((b && (b.getAttribute('repeat-mode_') || b.repeatMode_)) || '').toUpperCase();
    return m === 'ALL' ? 'all' : m === 'ONE' ? 'one' : 'none';
  }
  function shuffleOn() {
    if (IS_YT) return null;
    const b = qk('shuffle');
    if (!b) return null;
    return b.getAttribute('aria-pressed') === 'true' || b.hasAttribute('active') || b.classList.contains('active');
  }

  let sleepAt = 0, sleepEnd = false, sleepVol = null;
  const sleepLeft = () => (sleepEnd ? -1 : sleepAt ? Math.max(0, Math.round((sleepAt - Date.now()) / 1000)) : null);
  const curVol = () => (pageVolume != null ? pageVolume : video() ? Math.round(video().volume * 100) : 50);
  async function setVol(n) {
    n = Math.round(Math.min(100, Math.max(0, n)));
    if (await pageReady()) toPage('volume', n); else if (video()) video().volume = n / 100;
  }
  function endSleep(restore) {
    const was = sleepVol;
    sleepAt = 0; sleepEnd = false; sleepVol = null;
    if (restore && was != null) setVol(was);
  }
  every(() => {
    if (!sleepAt && !sleepEnd) return;
    const v = video();
    if (!v) return;
    const remain = sleepEnd ? (isFinite(v.duration) ? v.duration - v.currentTime : 999) : (sleepAt - Date.now()) / 1000;
    const fade = sleepEnd ? 6 : 20;
    if (remain <= fade && !v.paused) {
      if (sleepVol == null) sleepVol = curVol();
      setVol(sleepVol * Math.max(0, remain) / fade);
    }
    if (remain <= (sleepEnd ? 0.9 : 0)) {
      if (!v.paused) { if (IS_YT) v.pause(); else (qk('playPause', bar())?.click()); }
      setTimeout(() => endSleep(true), 800);   // bring the volume back once it has stopped
      sleepAt = 0; sleepEnd = false;
      report(true);
    }
  }, 500);

  function adState() {
    const pl = q('#movie_player');
    if (!pl || !(pl.classList.contains('ad-showing') || pl.classList.contains('ad-interrupting'))) return '';
    return qk('adSkip') ? 'skip' : 'ad';
  }
  // ---- Volume boost: more than 100% ----
  // The site's own volume stops at 100. A boost runs the sound through a Web Audio gain stage with a
  // limiter behind it (so loud parts are squashed instead of crackling). The audio graph is only
  // built when the sound context is really running: once a video element is connected to a graph
  // it cannot be disconnected, and a suspended context would mute it.
  // BOOST-CHAIN-START
  // Loud modern recordings already peak near full scale, so plain gain plus a limiter adds almost no
  // loudness: the extra level is just cut off again. A real boost makes the quiet parts louder too:
  // gain, then a compressor that evens out the level, then make-up gain and a soft clipper, then a hard limiter at -2 dB
  // so nothing clips. The stronger the boost, the stronger the compression.
  function buildBoostChain(ctx, g) {
    const pre = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    const makeup = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    const limiter = ctx.createDynamicsCompressor();
    comp.attack.value = 0.003; comp.release.value = 0.15; comp.knee.value = 12;
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.001; limiter.release.value = 0.1;
    pre.connect(comp); comp.connect(makeup); makeup.connect(shaper); shaper.connect(limiter);
    const chain = { input: pre, pre, comp, makeup, shaper, limiter, output: limiter };
    setBoostChain(chain, g);
    return chain;
  }
  function setBoostChain(chain, g) {
    const over = Math.max(0, g - 1);
    chain.pre.gain.value = g;
    chain.comp.threshold.value = g <= 1 ? 0 : Math.max(-45, -12 - 10 * over);
    chain.comp.ratio.value = g <= 1 ? 1 : Math.min(20, 3 + 3 * over);
    chain.makeup.gain.value = g <= 1 ? 1 : 1 + 0.8 * over;
    // Soft clipping rounds off the peaks so the whole signal can be pushed louder; it adds some warmth, then distortion.
    const k = g <= 1 ? 0 : Math.min(5, 1 + 1.5 * over);
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) { const x = (i / 512) - 1; curve[i] = k === 0 ? x : Math.tanh(k * x) / Math.tanh(k); }
    chain.shaper.curve = curve;
  }
  // BOOST-CHAIN-END
  let boost = 100, boostCtx = null, boostGain = null, boostChain = null, boostEl = null, boostBusy = false;
  try { const b = Number(localStorage.getItem('ytmr_boost')); if (b >= 100 && b <= 500) boost = b; } catch { /* ignore */ }
  async function applyBoost() {
    if (boostBusy) return;
    boostBusy = true;
    try {
      const v = video();
      if (!v) return;
      if (boostGain && boostEl === v && boostCtx && boostCtx.state === 'running') { setBoostChain(boostChain, boost / 100); return; }
      if (boost <= 100 && !boostGain) return;                     // nothing to do, and nothing was ever connected
      if (!boostCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) { sendWs({ type: 'status', message: 'Volume boost is not supported by this browser.' }); boost = 100; return; }
        boostCtx = new AC();
      }
      if (boostCtx.state !== 'running') { try { await boostCtx.resume(); } catch { /* ignore */ } }
      if (boostCtx.state !== 'running') return;     // the browser has not allowed sound effects yet; retried every 2 s and on any click or key
      if (boostEl !== v) {
        if (boostEl) return;                                       // the video element was swapped; keep the old graph untouched
        const src = boostCtx.createMediaElementSource(v);
        boostChain = buildBoostChain(boostCtx, boost / 100);
        boostGain = boostChain.pre;
        src.connect(boostChain.input); boostChain.output.connect(boostCtx.destination);
        boostEl = v;
      }
      setBoostChain(boostChain, boost / 100);
    } catch (e) {
      boost = 100;
      sendWs({ type: 'status', message: 'Volume boost could not start: ' + String((e && e.message) || e).slice(0, 100) });
    } finally { boostBusy = false; }
  }
  const boostLive = () => !!(boostGain && boostCtx && boostCtx.state === 'running' && boostEl === video());
  function setBoost(n) {
    boost = Math.min(500, Math.max(100, Math.round(Number(n) || 100)));
    try { localStorage.setItem('ytmr_boost', String(boost)); } catch { /* ignore */ }
    applyBoost().then(reportSoon);
  }
  // Keeps the boost alive across songs; if the sound context stops, say so instead of staying silent.
  every(() => { if (boost > 100 || boostGain) applyBoost(); }, 2000);
  for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, () => { if (boost > 100 && !boostLive()) applyBoost(); }, { capture: true, passive: true });

  function extras() {
    const v = video();
    return {
      ad: adState(),
      boost,
      boostPending: boost > 100 && !boostLive(),
      speed: v && isFinite(v.playbackRate) ? Math.round(v.playbackRate * 100) / 100 : 1,
      like: likeStatus(),
      repeat: repeatMode(),
      shuffle: shuffleOn(),
      sleep: sleepLeft(),
    };
  }

  // Returns true when the command was one of the extras (so the caller stops there).
  function runExtra(cmd, value) {
    const v = video();
    const missing = (what) => sendWs({ type: 'status', message: `${what} isn't available on this page right now.` });
    switch (cmd) {
      case 'boost': setBoost(value); break;
      case 'like': case 'dislike': {
        const b = likeBtn(cmd);
        if (b) { press(b); setTimeout(reportSoon, 400); setTimeout(reportSoon, 1200); } else missing(cmd === 'like' ? 'Like' : 'Dislike');
        break;
      }
      case 'shuffle': {
        if (IS_YT) { sendWs({ type: 'status', message: 'Shuffle only works on YouTube Music.' }); break; }
        const b = qk('shuffle');
        if (b) b.click(); else missing('Shuffle');
        break;
      }
      case 'repeat': {
        if (IS_YT) { if (v) v.loop = !v.loop; break; }
        const b = qk('repeat');
        if (b) b.click(); else missing('Repeat');
        break;
      }
      case 'speed': {
        const n = Number(value);
        if (v && isFinite(n) && n >= 0.25 && n <= 2) v.playbackRate = n;
        break;
      }
      case 'skip': {
        const n = Number(value);
        if (v && isFinite(n) && isFinite(v.duration)) v.currentTime = Math.min(v.duration - 0.5, Math.max(0, v.currentTime + n));
        break;
      }
      case 'skip_ad': {
        const b = qk('adSkip');
        if (b) b.click();
        break;
      }
      case 'sleep': {
        if (value === 'off') endSleep(true);
        else if (value === 'end') { sleepAt = 0; sleepEnd = true; }
        else { const m = Number(value); if (isFinite(m) && m >= 1 && m <= 720) { sleepEnd = false; sleepAt = Date.now() + m * 60000; } }
        break;
      }
      default: return false;
    }
    report(true);
    setTimeout(() => report(true), 300);
    return true;
  }

  // Regular YouTube: the video page's own title and channel.
  function getYtState() {
    const v = video();
    const id = new URLSearchParams(location.search).get('v') || '';
    if (!v || !/^[A-Za-z0-9_-]{11}$/.test(id) || !isFinite(v.duration)) return null;
    const title = qk('ytTitle')?.textContent?.trim() || document.title.replace(/\s*-\s*YouTube\s*$/, '').replace(/^\(\d+\)\s*/, '');
    const channel = qk('ytChannel')?.textContent?.trim() || '';
    return {
      site: 'yt', videoId:id, title, artist: channel,
      ...extras(),
      playing: !v.paused,
      volume: pageVolume != null ? pageVolume : Math.round(v.volume * 100),
      position: isFinite(v.currentTime) ? Math.floor(v.currentTime) : null,
      duration: Math.floor(v.duration),
      art: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }

  let playingIdentity={videoId:'',title:''};
  function getState() {
    if (IS_YT) return getYtState();
    const b = bar();
    const v = video();
    if (!b) return null;
    const title = qk('ytmTitle', b)?.textContent?.trim() || '';
    const byline = qk('ytmByline', b)?.textContent?.trim() || '';
    const img=qk('ytmArt', b);const art=img?.currentSrc||img?.src||'';
    const currentId=playingIdentity.title.trim().toLowerCase()===title.trim().toLowerCase()?playingIdentity.videoId:'';
    return {
      site: 'ytm',
      videoId: currentId,
      ...extras(),
      title,
      artist: byline.split('•')[0].trim(),
      playing: v ? !v.paused : false,
      // The player's own volume comes from page.js; the site's slider can't be read from here.
      volume: pageVolume != null ? pageVolume : v ? Math.round(v.volume * 100) : null,
      position: v && isFinite(v.currentTime) ? Math.floor(v.currentTime) : null,
      duration: v && isFinite(v.duration) ? Math.floor(v.duration) : null,
      art: art.startsWith('https://') ? art : '',
    };
  }

  // Report when something visible changes, when playback jumps (a seek, on the PC or from the
  // phone), and at least every 10 seconds.
  let lastKey = '';
  let lastPos = null;
  let lastPosAt = 0;
  let lastPlaying = false;
  // Only one routine duplicate may be coalesced after a confirmed local
  // send; the next ordinary 10s tick still republishes even if unchanged.
  // No inference of overall idleness or change to connection heartbeats.
  let lastWireState = null;

  function report(force, routine=false) {
    const s = getState();
    if (!s) return;
    const key = JSON.stringify([s.videoId, s.title, s.artist, s.art, s.playing, s.volume, s.duration, s.speed, s.like, s.repeat, s.shuffle, s.ad, s.sleep == null ? null : s.sleep < 0 ? -1 : Math.ceil(s.sleep / 60)]);
    let jumped = false;
    if (lastPos !== null && s.position !== null) {
      const expected = lastPos + (lastPlaying ? (Date.now() - lastPosAt) / 1000 : 0);
      jumped = Math.abs(s.position - expected) > 2.5;
    }
    if (!force && key === lastKey && !jumped) return;
    let wire; try { wire = JSON.stringify(s); } catch { wire = null; } const at = performance.now(), currentSocket = sock; if (routine === true && force && document.hidden === true && s.playing === false && video()?.paused === true && wire !== null && lastWireState && lastWireState.socket === currentSocket && !lastWireState.skipped && lastWireState.wire === wire && Number.isFinite(at) && Number.isFinite(lastWireState.at) && at >= lastWireState.at && at-lastWireState.at < 20000) {lastWireState.skipped = true; return;}
    lastKey = key;
    lastPos = s.position;
    lastPosAt = Date.now();
    lastPlaying = s.playing;
    if (sendWs({ type: 'state', state: s })) lastWireState = {socket:currentSocket,wire,at,skipped:false}; else lastWireState = null;
  }

  let reportTimer = null;
  const reportSoon = () => {
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => report(false), 150);
  };
  for (const ev of ['pause', 'seeked', 'loadedmetadata', 'durationchange', 'volumechange']) {
    document.addEventListener(ev, reportSoon, { capture: true, signal: ac.signal });
  }
  document.addEventListener('play', () => {
    reportSoon();
    // Music started in this tab while another tab or computer holds the connection: take it over.
    if (replaced && Date.now() - lastReclaim > 60000) reclaim(0);
  }, { capture: true, signal: ac.signal });
  every(() => report(false), 1000);
  every(() => report(true, true), 10000);

  // ---- Talking to page.js (runs in the page's own JS world) ----
  let pageIsReady = false;
  let pageVolume = null;
  const toPage = (cmd, value, by) => window.postMessage(
    { source: 'ytmr-ext', cmd, value: value == null ? '' : String(value), by: by ? String(by) : '' }, location.origin);

  // BEGIN protected search content bridge
  function clearProtectedSearch(){
    if(protectedSearchPending)clearTimeout(protectedSearchPending.timer);
    protectedSearchPending=null;
  }
  function announceProtectedSearch(){
    const s=sock;
    if(!s||s.protectedSearchAuthed!==true)return;
    const available=PROTECTED_SEARCH_SITE&&pageProtectedSearch===true;
    if(s.protectedSearchAnnounced!==available){
      if(!sendWs({type:'protected_search_capability',available}))return;
      s.protectedSearchAnnounced=available;if(!available)clearProtectedSearch();
    }
    const play=available&&pageProtectedSearchPlay===true;
    if((s.protectedSearchPlayAnnounced===true)!==play&&sendWs({type:'protected_search_play_capability',available:play})){
      s.protectedSearchPlayAnnounced=play;if(!play)clearProtectedPlay();
    }
  }
  function startProtectedSearch(m,s){
    if(!active||!PROTECTED_SEARCH_SITE||s!==sock||s.protectedSearchAuthed!==true||s.protectedSearchAnnounced!==true||!pageProtectedSearch||protectedSearchPending||
      Object.keys(m).length!==4||typeof m.id!=='string'||!/^[a-f0-9]{32}$/.test(m.id)||typeof m.query!=='string'||
      !m.query||m.query.length>100||m.query!==m.query.trim()||/[\x00-\x1f\x7f-\x9f]/.test(m.query))return;
    const remaining=m.expiresAt-Date.now()-(s.serverOffset||0);
    if(typeof m.expiresAt!=='number'||!Number.isFinite(remaining)||remaining<=0||remaining>20000)return;
    const item={socket:s,id:m.id,query:m.query,deadline:performance.now()+remaining,expiresAt:m.expiresAt};
    protectedSearchPending=item;item.timer=setTimeout(()=>{if(protectedSearchPending===item)clearProtectedSearch();},remaining);
    window.postMessage({source:'ytmr-ext',cmd:'protected_search',id:item.id,query:item.query},location.origin);
  }
  function finishProtectedSearch(d,origin){
    const item=protectedSearchPending;
    if(!item||!PROTECTED_SEARCH_SITE||origin!==location.origin||item.socket!==sock||sock?.protectedSearchAuthed!==true||
      !active||d.id!==item.id||d.query!==item.query||typeof d.ok!=='boolean'||!Array.isArray(d.results)||d.results.length>20)return;
    if(performance.now()>item.deadline||Date.now()+(sock.serverOffset||0)>item.expiresAt){clearProtectedSearch();return;}
    const results=d.results.filter(r=>typeof r?.videoId==='string'&&/^[A-Za-z0-9_-]{11}$/.test(r.videoId)).map(r=>({videoId:r.videoId,
      title:typeof r?.title==='string'?r.title.slice(0,160):'',subtitle:typeof r?.subtitle==='string'?r.subtitle.slice(0,160):''}));
    clearProtectedSearch();
    sendWs({type:'protected_search_result',id:item.id,query:item.query,ok:d.ok,results:d.ok?results:[]});
  }
  // END protected search content bridge
  // BEGIN selected protected play content bridge
  function clearProtectedPlay(){
    if(protectedPlayPending)clearTimeout(protectedPlayPending.timer);
    protectedPlayPending=null;
  }
  function startProtectedPlay(m,s){
    if(!active||!PROTECTED_SEARCH_SITE||s!==sock||s.protectedSearchAuthed!==true||s.protectedSearchPlayAnnounced!==true||
      pageProtectedSearchPlay!==true||protectedPlayPending||Object.keys(m).length!==4||
      typeof m.id!=='string'||!/^[a-f0-9]{32}$/.test(m.id)||typeof m.videoId!=='string'||!/^[A-Za-z0-9_-]{11}$/.test(m.videoId))return;
    const remaining=m.expiresAt-Date.now()-(s.serverOffset||0);
    if(typeof m.expiresAt!=='number'||!Number.isFinite(remaining)||remaining<=0||remaining>20000)return;
    const item={socket:s,id:m.id,videoId:m.videoId,deadline:performance.now()+remaining,expiresAt:m.expiresAt};
    protectedPlayPending=item;item.timer=setTimeout(()=>{if(protectedPlayPending===item)clearProtectedPlay();},remaining);
    window.postMessage({source:'ytmr-ext',cmd:'protected_search_play',id:item.id,videoId:item.videoId,deadline:Date.now()+remaining},location.origin);
  }
  function finishProtectedPlay(d,origin){
    const item=protectedPlayPending;
    if(!item||!PROTECTED_SEARCH_SITE||origin!==location.origin||item.socket!==sock||sock?.protectedSearchPlayAnnounced!==true||
      !active||d.id!==item.id||d.videoId!==item.videoId||typeof d.observed!=='boolean')return;
    if(performance.now()>item.deadline||Date.now()+(sock.serverOffset||0)>item.expiresAt){clearProtectedPlay();return;}
    clearProtectedPlay();
    sendWs({type:'protected_search_play_result',id:item.id,videoId:item.videoId,observed:d.observed});
  }
  // END selected protected play content bridge
  function pageReady() {
    if (pageIsReady) return Promise.resolve(true);
    toPage('ping');
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (pageIsReady) { clearInterval(iv); resolve(true); }
        else if (Date.now() - t0 > 800) { clearInterval(iv); resolve(false); }
      }, 50);
    });
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.source !== 'ytmr-page') return;
    const d = ev.data;
    if (d.type === 'hello') {pageIsReady=true;if(ev.origin===location.origin){pageProtectedSearch=PROTECTED_SEARCH_SITE&&d.protectedSearch===true;pageProtectedSearchPlay=pageProtectedSearch&&d.protectedSearchPlay===true;announceProtectedSearch();}}
    else if(d.type==='protected_search_result')finishProtectedSearch(d,ev.origin);
    else if(d.type==='protected_search_play_result')finishProtectedPlay(d,ev.origin);
    else if(d.type==='playing_identity'){playingIdentity={videoId:/^[A-Za-z0-9_-]{11}$/.test(d.videoId||'')?d.videoId:'',title:typeof d.title==='string'?d.title.slice(0,300):''};reportSoon();}
    else if (d.type === 'volume') { if (isFinite(d.value)) { pageVolume = Number(d.value); reportSoon(); } }
    else if (d.type === 'queue') sendWs({ type: 'queue', items: Array.isArray(d.items) ? d.items : [] });
    else if (d.type === 'health') sendWs({ type: 'health', checks: Array.isArray(d.checks) ? d.checks : [] });
    else if (d.type === 'saved') sendWs({ type: 'saved', ok: !!d.ok, title: String(d.title || ''), count: Number(d.count) || 0, error: d.error ? String(d.error) : '' });
    else if (d.type === 'library') sendWs({ type: 'library', section: d.section, items: Array.isArray(d.items) ? d.items : [], shelves: Array.isArray(d.shelves) ? d.shelves : undefined, error: d.error });
    else if (d.type === 'blocklist') sendWs({ type: 'blocklist', items: Array.isArray(d.items) ? d.items : [] });
    else if (d.type === 'suggest') sendWs({ type: 'suggest', query: String(d.query || ''), items: Array.isArray(d.items) ? d.items : [] });
    else if (d.type === 'ytqueue') sendWs({ type: 'ytqueue', items: Array.isArray(d.items) ? d.items : [] });
    else if (d.type === 'status') sendWs({ type: 'status', message: String(d.message || '') });
    else if (d.type === 'results') {
      sendWs({
        type: 'results',
        query: d.query,
        results: Array.isArray(d.results) ? d.results : [],
        error: d.error,
      });
    }
  }, { signal: ac.signal });
  toPage('ping'); // find out whether page.js is already running
  loadSelectors();
  every(loadSelectors, 10 * 60 * 1000);

  // ---- Commands from the phone ----
  function click(sel) {
    const el = bar()?.querySelector(sel);
    if (el) el.click();
  }

  // Regular YouTube has no bar like YouTube Music: control the video itself.
  async function runYt(cmd, value, by) {
    if (runExtra(cmd, value)) return;
    const v = video();
    const ytBtn = (sel) => { const el = q('#movie_player ' + sel); if (el && el.offsetParent !== null) { el.click(); return true; } return false; };
    switch (cmd) {
      case 'play': playWish = Date.now(); if (v && v.paused) v.play().catch(() => {}); break;
      case 'pause': if (v && !v.paused) v.pause(); break;
      case 'toggle': if (v) { if (v.paused) playWish = Date.now(); v.paused ? v.play().catch(() => {}) : v.pause(); } break;
      case 'previous': if (!ytBtn('.ytp-prev-button') && v) v.currentTime = 0; break;
      case 'next': if (await pageReady()) { toPage('next'); return; } ytBtn('.ytp-next-button'); break;
      case 'seek': { const n = Number(value); if (v && isFinite(n)) v.currentTime = n; break; }
      case 'volume': {
        const n = Number(value);
        if (!isFinite(n)) return;
        if (await pageReady()) toPage('volume', n); else if (v) v.volume = Math.min(1, Math.max(0, n / 100));
        break;
      }
      case 'play_video': case 'play_next': case 'queue_end': case 'yt_jump': case 'yt_remove': case 'yt_remove_many': case 'yt_reorder':
      case 'yt_move_many': case 'queue_clear': case 'queue_restore': case 'radio': case 'related':
        if (await pageReady()) { toPage(cmd, value, by); return; }
        if (cmd === 'play_video' && /^[A-Za-z0-9_-]{11}$/.test(String(value))) { location.assign('/watch?v=' + value); return; }
        if (cmd === 'related') sendWs({ type: 'results', query: `related:${value}`, results: [], error: 'Reload the YouTube tab on the PC' });
        else sendWs({ type: 'status', message: 'Reload the YouTube tab on the PC, then try again.' });
        return;
      case 'artist_radio': sendWs({ type: 'status', message: 'Artist radio only works on YouTube Music. Use Radio to play videos like this one.' }); return;
      case 'search': case 'health': case 'suggest':
        if (!(await pageReady())) { sendWs({ type: 'status', message: 'Reload the YouTube tab on the PC, then try again.' }); return; }
        toPage(cmd, value);
        return;
      case 'library': sendWs({ type: 'library', section: value, items: [], error: 'The library is only available on YouTube Music' }); return;
      case 'open': sendWs({ type: 'results', query: `open:${value}`, results: [], error: 'Only available on YouTube Music' }); return;
      case 'get_state': case 'refresh': break;
      case 'reload_tab': setTimeout(() => location.reload(), 300); return;
      default:
        sendWs({ type: 'status', message: 'That only works on YouTube Music. This tab is regular YouTube.' });
        return;
    }
    report(true);
    setTimeout(() => report(true), 250);
  }

  async function run(cmd, value, by) {
    if (cmd === 'activate_sound') { await wantActivation(true); return; }
    if (IS_YT) return runYt(cmd, value, by);
    if (runExtra(cmd, value)) return;
    const v = video();
    switch (cmd) {
      case 'play': playWish = Date.now(); if (v && v.paused) (qk('playPause', bar())?.click()); break;
      case 'pause': if (v && !v.paused) (qk('playPause', bar())?.click()); break;
      case 'toggle': if (v && v.paused) playWish = Date.now(); (qk('playPause', bar())?.click()); break;
      case 'previous': click('.previous-button'); break;
      case 'volume': {
        const n = Number(value);
        if (!isFinite(n)) return;
        // Only the page's own player can change the volume the way the site does.
        if (await pageReady()) toPage('volume', n);
        else if (v) v.volume = Math.min(1, Math.max(0, n / 100));
        break;
      }
      case 'seek': {
        const n = Number(value);
        if (v && isFinite(n)) v.currentTime = n;
        break;
      }
      case 'next':
        // page.js owns the "Up next" list; without it, just press the site's own Next button.
        if (await pageReady()) toPage('next'); else click('.next-button');
        break;
      case 'search':
      case 'play_video':
      case 'play_next':
      case 'queue_remove':
      case 'yt_jump':
      case 'yt_remove':
      case 'yt_reorder':
      case 'queue_end':
      case 'queue_clear':
      case 'play_collection':
      case 'collection_next':
      case 'collection_end':
      case 'open':
      case 'library':
      case 'radio':
      case 'artist_radio':
      case 'health':
      case 'related':
      case 'suggest':
      case 'block_current':
      case 'block_remove':
      case 'block_list':
      case 'queue_restore':
      case 'yt_remove_many':
      case 'yt_move_many':
      case 'add_to_playlist':
      case 'save_playlist':
        if (!(await pageReady())) {
          sendWs({ type: 'status', message: 'Reload the YouTube Music tab on the PC, then try again.' });
          if (cmd === 'search') {
            sendWs({ type: 'results', query: value, results: [], error: 'Reload the YouTube Music tab on the PC' });
          } else if (cmd === 'open') {
            sendWs({ type: 'results', query: `open:${value}`, results: [], error: 'Reload the YouTube Music tab on the PC' });
          } else if (cmd === 'library') {
            sendWs({ type: 'library', section: value, items: [], error: 'Reload the YouTube Music tab on the PC' });
          } else if (cmd === 'save_playlist') {
            sendWs({ type: 'saved', ok: false, error: 'Reload the YouTube Music tab on the PC' });
          } else if (cmd === 'related') {
            sendWs({ type: 'results', query: `related:${value}`, results: [], error: 'Reload the YouTube Music tab on the PC' });
          }
          return;
        }
        toPage(cmd, value, by);
        if (cmd === 'search' || cmd === 'open' || cmd === 'library' || cmd === 'related' || cmd === 'suggest') return; // answers come back asynchronously
        break;
      case 'refresh':
        // Everything again: version, state, queue, volume, block list. And ask the extension to look for an update.
        try { const p = chrome.runtime.sendMessage({ type: 'ota-check' }); if (p && p.catch) p.catch(() => {}); } catch { /* messaging unavailable */ }
        sendWs({ type: 'version', version: String(CFG.version || '') });
        loadSelectors();   // also pick up new site selectors now
        if (await pageReady()) { toPage('get_state'); toPage('refresh'); }
        break;
      case 'reload_tab':
        sendWs({ type: 'status', message: 'Reloading YouTube Music on the PC…' });
        setTimeout(() => location.reload(), 300);
        return;
      case 'get_state':
        if (await pageReady()) toPage('get_state');
        break;
      default:
        return;
    }
    // Report straight away, and again once the page has settled. (Background tabs delay timers.)
    report(true);
    setTimeout(() => report(true), 250);
  }

  // ---- Sound in a tab nobody has clicked ----
  // Chrome keeps a tab silent until it has had a real click or key press. For a tab the phone opened,
  // ask the extension (if the person allowed it in settings) to send one real click to a spot that is
  // not a button, link or the player. The extension limits this to once per 30 s per tab.
  const hasActivation = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  function safePoint() {
    const W = innerWidth, H = innerHeight;
    const bad = 'a,button,input,textarea,select,video,audio,[role=button],[role=link],[role=slider],[role=menuitem],[tabindex],ytmusic-player,ytmusic-player-bar,ytmusic-player-page,ytd-player,#movie_player,.html5-video-player,ytmusic-menu-popup-renderer,tp-yt-paper-dialog';
    for (const fy of [0.5, 0.35, 0.65, 0.2, 0.8, 0.12, 0.9]) {
      for (const fx of [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95]) {
        const x = Math.round(W * fx), y = Math.round(H * fy);
        let el = document.elementFromPoint(x, y);
        if (!el) continue;
        let ok = !el.closest(bad);
        for (let n = el; ok && n && n !== document.documentElement; n = n.parentElement) if (getComputedStyle(n).cursor === 'pointer') ok = false;
        if (ok) return { x, y };
      }
    }
    return null;
  }
  let actTries = 0, actBusy = false;
  async function wantActivation(manual = false) {
    const tell = message => { if(manual)sendWs({type:'status',message}); };
    if (!active || replaced || !(sock && sock.readyState === WebSocket.OPEN)) return;
    if (actBusy) { tell('Sound activation is already in progress.'); return; }
    if (!manual && (hasActivation() || actTries >= 6)) return;
    const p = safePoint();
    if (!p) { tell('No safe blank spot found on the PC tab. Close any open menus or dialogs and retry.'); return; }
    if(!manual)actTries++;
    actBusy=true;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'activate', x: p.x, y: p.y });
      if (!r?.ok) { tell('Tap could not be sent. Enable Let my phone start sound in PC extension settings, close DevTools, or retry after 30 seconds.'); return; }
      await new Promise(resolve => setTimeout(resolve, 400));
      if (playWish && Date.now() - playWish < 90000) {
        const v = video();
        if(v && v.paused) { if(IS_YT) await v.play().catch(()=>{}); else qk('playPause',bar())?.click(); }
      }
      tell('Tap sent to the PC. If playback is still paused, press Play.');
      reportSoon();
    } catch { tell('Could not reach the PC extension. Check that it is enabled and up to date.'); }
    finally { actBusy=false; }
  }
  every(wantActivation, 3000);

  if (IS_YT) {
    // Don't take the connection from a YouTube Music tab just by being open: wait until a video plays here.
    // The exception is a tab the phone just opened or switched to: the extension says so (claim-check).
    replaced = true;
    const askClaim = async () => {
      if (!active || !replaced || document.hidden) return;
      try {
        const r = await chrome.runtime.sendMessage({ type: 'claim-check' });
        if (r && r.claim) reclaim(0);
      } catch { /* messaging unavailable (older extension): wait for a video instead */ }
    };
    askClaim();
    every(askClaim, 3000);
  } else {
    connect();
  }
})();

window.__ytmrMarker = 2;

  }finally{delete globalThis.__YTMR_CONFIG__;}
})().catch(()=>{});
