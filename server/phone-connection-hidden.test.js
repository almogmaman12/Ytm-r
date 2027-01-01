const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/phone/js/connection.js','utf8');
function fixture(){
 const events={document:{},window:{}},intervals=[],timers=new Map(),sockets=[],requests=[],clears=[];
 let seq=0;
 const c={document:{hidden:false,addEventListener:(n,fn)=>events.document[n]=fn},window:{addEventListener:(n,fn)=>events.window[n]=fn},navigator:{onLine:true},location:{protocol:'https:',host:'fixture.invalid'},token:'fictional',phonePaused:false,ws:null,retry:1000,retryTimer:null,phoneConnectTimer:null,phoneProbeTimer:null,lastRx:Date.now(),AbortController,Date,
   fetch:async(_url,opts)=>{requests.push(opts);return {ok:true,headers:{get:()=> 'application/json'},json:async()=>({state:'degraded',retryAfterSeconds:60})};},
   setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},clearTimeout:id=>{timers.delete(id);clears.push(id);},setInterval:(fn,ms)=>intervals.push({fn,ms}),getToken:()=>c.storedToken,getDevice:()=>c.storedDevice,storedToken:'fictional',storedDevice:null,storedCode:'test-code',commandIdentity:()=> (c.storedToken||c.storedDevice)+'|'+c.storedCode,collectionProtected:()=>false,clearProtectedLiveSearch(){},collectionHideLibrary(){},collectionInvalidateLibrary(){},collectionClearSearch(){},listeningInvalidate(){},
   WebSocket:class{constructor(url){this.url=url;this.readyState=0;this.sent=[];sockets.push(this)}send(v){this.sent.push(v)}close(){this.closed=true;this.readyState=3;}},
   $:()=>({classList:{remove(){},add(){}},style:{},dataset:{}}),localStorage:{
     getItem:k=>k==='code'?c.storedCode:k==='token'?c.storedToken:k==='device'?c.storedDevice:'',
     setItem:(k,v)=>{if(k==='code')c.storedCode=v;if(k==='token')c.storedToken=v;if(k==='device')c.storedDevice=v;},
     removeItem:k=>{if(k==='code')c.storedCode='';if(k==='token')c.storedToken=null;if(k==='device')c.storedDevice=null;}
   },phoneLocale:'en',wasOnline:false,passwordUiLeave(){},directStop(){},commandDisconnect(){},connectionCheckDisconnect(){},dashboardResetConnection(){},renderPlaybackIndicator(){},relayHealthDisconnected(){},systemDisconnected(){},calendarDisconnect(){}};
 vm.createContext(c);vm.runInContext(src,c);return {c,events,intervals,timers,sockets,requests,clears,fn:name=>vm.runInContext(name,c)};
}
test('hidden disconnected PWA performs no new WS, status fetch, wake tick, online retry, or pageshow retry',async()=>{
 const f=fixture();f.c.document.hidden=true;
 f.fn('connect')();f.fn('wakeTick')();await f.fn('probeAwake')();f.fn('probe')();f.events.window.online();f.events.window.pageshow();
 assert.equal(f.sockets.length,0);assert.equal(f.requests.length,0);
 f.c.document.hidden=false;f.events.document.visibilitychange();assert.equal(f.sockets.length,1);
 f.events.window.pageshow();f.events.window.online();assert.equal(f.sockets.length,1,'pending connection retained');
});
test('hidden transition clears only reconnect timer and readiness fetch; authenticated WS and live heartbeat remain',()=>{
 const f=fixture();f.fn('connect')();const socket=f.sockets[0];socket.readyState=1;socket.phoneAuthed=true;f.c.lastRx=Date.now();
 f.c.retryTimer=f.c.setTimeout(()=>assert.fail('retry'),100);
 let aborted=0;f.c.testController={abort(){aborted++}};vm.runInContext('relayProbe=testController',f.c);
 f.c.document.hidden=true;f.events.document.visibilitychange();
 assert.equal(aborted,1);assert(!f.timers.has(f.c.retryTimer));assert(!socket.closed);
 f.intervals.find(x=>x.ms===15000).fn();assert.equal(socket.sent.length,1);
 f.c.document.hidden=false;f.events.document.visibilitychange();assert.equal(socket.sent.length,2);assert(!socket.closed);
});
test('new foreground online connection resumes immediately, paused device retains existing 20-second cooldown',()=>{
 const f=fixture();f.c.document.hidden=true;f.c.navigator.onLine=false;f.events.window.online();assert.equal(f.sockets.length,0);
 f.c.document.hidden=false;f.events.document.visibilitychange();assert.equal(f.sockets.length,0);
 f.c.navigator.onLine=true;f.events.window.online();assert.equal(f.sockets.length,1);
 const g=fixture();g.c.phonePaused=true;g.events.window.online();assert.equal(g.sockets.length,0);
 assert.equal([...g.timers.values()][0].ms,20000);
});
test('foreground disconnected readiness polling still fetches and existing in-flight socket is not closed by hidden event',async()=>{
 const f=fixture();await f.fn('probeAwake')();assert.equal(f.requests.length,1);f.fn('connect')();
 f.c.document.hidden=true;f.events.document.visibilitychange();assert.equal(f.sockets.length,1);assert(!f.sockets[0].closed);
});

test('late aborted readiness response cannot overwrite foreground probe or its retry timing',async()=>{
 const f=fixture();let rejectOld,finishNew;
 f.c.fetch=(_url,opts)=>{f.requests.push(opts);return new Promise((resolve,reject)=>{
  if(f.requests.length===1)rejectOld=reject;else finishNew=resolve;
 });};
 const old=f.fn('probeAwake')();assert.equal(f.requests.length,1);
 f.c.document.hidden=true;f.events.document.visibilitychange();assert(f.requests[0].signal.aborted);
 f.c.document.hidden=false;f.events.document.visibilitychange();
 const fresh=f.fn('probeAwake')();assert.equal(f.requests.length,2);
 rejectOld(Error('aborted'));await old;
 assert.equal(f.fn('relayStatus'),'unknown');assert.equal(f.fn('relayProbeAt'),0);assert(f.fn('relayProbe'));
 finishNew({ok:true,headers:{get:()=> 'application/json'},json:async()=>({state:'degraded',retryAfterSeconds:60})});await fresh;
 assert.equal(f.fn('relayStatus'),'degraded');assert.equal(f.fn('relayProbeDelay'),60000);
});

test('old global token cannot open a socket under a new stored room identity',()=>{
 const f=fixture();f.c.storedToken='different-room';
 f.fn('connect()');assert.equal(f.sockets.length,0);
 f.c.token='different-room';f.fn('connect()');assert.equal(f.sockets.length,1);
 assert.equal(new URL(f.sockets[0].url).searchParams.get('token'),'different-room');
 assert.equal(f.sockets[0].collectionIdentity,'different-room|test-code');
});
test('storage identity changes and late frames cannot update old room collections or relabel the socket',()=>{
 const f=fixture();const cleared=[];const received=[];
 f.c.collectionInvalidateLibrary=()=>cleared.push('library');f.c.collectionClearSearch=()=>cleared.push('search');f.c.renderLibrary=m=>received.push(m);
 f.fn('connect()');const socket=f.sockets[0];socket.readyState=1;socket.phoneAuthed=true;
 socket.onmessage({data:JSON.stringify({type:'library',items:['fixture-A']})});assert.equal(received.length,1);
 f.c.storedToken='different-room';f.events.window.storage({key:'token'});
 assert(socket.closed);assert.deepEqual(cleared,['library','search']);
 socket.onmessage({data:JSON.stringify({type:'library',items:['old fixture']})});assert.equal(received.length,1);
 assert.equal(socket.collectionIdentity,'fictional|test-code');
});
test('challenge proof is bound to exact opened room and access code, and pending proof discarded on context change',async()=>{
 const f=fixture(),encoded=[];let release;
 f.c.TextEncoder=TextEncoder;
 f.c.crypto={subtle:{importKey:async(_kind,bytes)=>{encoded.push(new TextDecoder().decode(bytes));return {}},sign:async(_kind,_key,bytes)=>{encoded.push(new TextDecoder().decode(bytes));return new Promise(resolve=>release=resolve)}}};
 f.fn('connect()');const sock=f.sockets[0];sock.readyState=1;
 const promise=f.fn("answerChallenge(ws,'synthetic-nonce')");
 await new Promise(setImmediate);assert.deepEqual(encoded,['test-code','fictional|phone|synthetic-nonce']);
 f.c.storedCode='different-code';release(new Uint8Array([1,2]));await promise;
 assert.equal(sock.sent.length,0);
});

test('same-tab token, device and code setters invalidate all collection state before reconnect',()=>{
 const core=fs.readFileSync(__dirname+'/phone/js/core.js','utf8');
 const setterSource=core.slice(core.indexOf('function setDevice('),core.indexOf('function pausedDeviceId('))+core.slice(core.indexOf('function setToken('),core.indexOf('function buzz('));
 for(const [change,key,expected] of [["setToken(null)",'storedToken',null],["setToken('changed-room')",'storedToken','changed-room'],["setDevice('changed-device')",'storedDevice','changed-device'],["setCode('changed-code')",'storedCode','changed-code']]){
  const f=fixture(),cleared=[];f.c.collectionInvalidateLibrary=()=>cleared.push('library');f.c.collectionClearSearch=()=>cleared.push('search');
  vm.runInContext(setterSource,f.c);f.fn('connect()');const socket=f.sockets[0];socket.readyState=1;socket.phoneAuthed=true;
  f.fn(change);assert.equal(f.c[key],expected);assert.deepEqual(cleared,['library','search'],change);
  // A dormant device setting is still cleared from UI, but the active owner socket may remain if its exact tuple is unchanged.
  if(key!=='storedDevice')assert(socket.closed,change);
 }
});
test('drop clears collections when socket context differs or is absent, but preserves proven same-context reconnect',()=>{
 for(const [mode,expected] of [['matching',[]],['changed',['library','search']],['missing',['library','search']]]){
  const f=fixture(),cleared=[];f.c.collectionInvalidateLibrary=()=>cleared.push('library');f.c.collectionClearSearch=()=>cleared.push('search');
  if(mode!=='missing'){f.fn('connect()');f.sockets[0].readyState=1;f.sockets[0].phoneAuthed=true;}
  if(mode==='changed')f.c.storedCode='new-code';
  f.fn('drop()');assert.deepEqual(cleared,expected,mode);
 }
});


test('actual listening UI binds paged export, replies and retained display to the open authenticated socket and dialog generation',()=>{
const SRC=fs.readFileSync(__dirname+'/phone/js/listening.js','utf8');
const nodes=new Map(); const make=()=>({open:false,children:[],dataset:{},value:'',hidden:false,checked:false,textContent:'',replaceChildren(){this.children=[]},querySelector(){return null},append(...a){this.children.push(...a)},addEventListener(name,fn){this[name]=fn},close(){this.open=false;this.closeEvent=this['close'];},showModal(){this.open=true}}); const $=(id)=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)}; // avoid close method overwritten by addEventListener
const dlg=$('listeningDlg');dlg.addEventListener=(name,fn)=>{dlg.onClose=fn};dlg.close=()=>{dlg.open=false;dlg.onClose?.()};
let t=0,req=0,ctx='owner1';const timers=new Map(),sent=[],downloads=[]; const socket=()=>({readyState:1,phoneAuthed:true,relayDegraded:false,ctx});const a=socket();const cx=vm.createContext({$,Date,Number,console,ws:a,phonePaused:false,phoneContextMatches:s=>s.ctx===ctx,getToken:()=>ctx==='paired'?null:'tok',getCode:()=> 'code',reqId:()=>String(++req),rawCmd:(c,v)=>{sent.push({sock:cx.ws,c,v});return true},setTimeout:(fn,ms)=>{timers.set(++t,{fn,ms});return t},clearTimeout:id=>timers.delete(id),sysEl:()=>make(),confirm:()=>true,phoneT:v=>v});
vm.runInContext(SRC,cx);const run=s=>vm.runInContext(s,cx);run("listeningDownload=(rows,format)=>deliver(rows,format)");cx.deliver=(r,f)=>downloads.push([r,f]);
const fire=ms=>{for(const [id,v] of [...timers])if(v.ms===ms){timers.delete(id);v.fn()}};
const start=()=>{dlg.open=true;$('listeningCsv').onclick();return sent.at(-1).v.request;};
const page=(request,next,rows,sock=cx.ws)=>{cx.reply={request,next,rows};cx.sourceSock=sock;run('listeningReceive(reply,sourceSock)')};
run('openListening()');assert.equal($('listeningSettings').hidden,true);$('listeningSave').onclick();assert.equal(sent.length,1,'cleared settings must not be saved before readback');run('listeningInvalidate(true)');sent.length=0;
let r=start();page(r,'next',[{title:'a'}]);ctx='owner2';cx.ws=socket();fire(550);assert.equal(sent.length,1);assert.equal(downloads.length,0);assert.equal(run('listeningExport'),null);
run('listeningInvalidate(true)');r=start();page(r,'next',[{title:'b'}]);fire(550);assert.equal(sent.at(-1).v.cursor,'next');page(sent.at(-1).v.request,null,[{title:'c'}]);assert.equal(downloads.length,1);assert.deepEqual(Array.from(downloads[0][0],x=>x.title),['b','c']);
run('listeningInvalidate(true)');r=start();const old=cx.ws;page(r,null,[{title:'wrong'}],a);assert.equal(downloads.length,1);page(r,null,[{title:'right'}],old);assert.equal(downloads.length,2);
run('listeningInvalidate(true)');r=start();page(r,'next',[{title:'x'}]);$('listeningHistory').children=[{text:'private record'}];$('listeningChartDetail').children=[{text:'private chart detail'}];run('listeningInvalidate(true)');dlg.open=true;fire(550);assert.equal(downloads.length,2);assert.equal(run('listeningExport'),null);assert.equal($('listeningHistory').children.length,0);assert.equal($('listeningChartDetail').children.length,0);assert.equal($('listeningSettings').hidden,true);
run('listeningInvalidate(true)');dlg.open=true;ctx='paired';cx.ws=socket();assert.equal(run('listeningRefresh()'),true);assert.equal(sent.at(-1).v.action,'read'); 
});

test('connection lifetime invalidates listening on replacement, credential changes and drop',()=>{
  const f=fixture(),listening=[];
  f.c.listeningInvalidate=close=>listening.push(close);
  f.fn('connect()');assert.deepEqual(listening,[true]);
  const a=f.sockets[0];a.readyState=3;f.fn('connect()');assert.deepEqual(listening,[true,true]);
  const b=f.sockets[1];b.readyState=1;b.phoneAuthed=true;
  a.onclose({code:1006});assert.deepEqual(listening,[true,true],'stale socket cannot invalidate current data');
  f.c.storedCode='new-code';f.events.window.storage({key:'code'});assert.deepEqual(listening,[true,true,true]);
  f.fn('drop()');assert.deepEqual(listening,[true,true,true,true]);
});

test('protected playback accepts only authenticated current owner state, expires monotonic observation and does not optimistically change controls',()=>{
 const p=fs.readFileSync(__dirname+'/phone/js/player.js','utf8'),mini=fs.readFileSync(__dirname+'/phone/js/mini-player.js','utf8'),phoneSettings=fs.readFileSync(__dirname+'/phone/js/phone-settings.js','utf8');
 const section=(source,a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
 const nodes=new Map(),commands=[],renders=[],lifecycle={},intervals=[];
 let clock=1000,wall=100000,identity=true;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{style:{},dataset:{},textContent:'',value:'17',setAttribute(){}});return nodes.get(id);};
 $('app').dataset.pc='on';
 const socket={relayDegraded:true,phoneAuthed:true,readyState:1};
 const mediaSession={metadata:{title:'previous observation'},playbackState:'playing',setPositionState(){this.positionCleared=true;}};
 const silent={paused:false,pause(){this.paused=true;}};
 const context=vm.createContext({$,ws:socket,phonePaused:false,getToken:()=>identity?'fixture-room':'',getCode:()=>identity?'fixture-code':'',phoneContextMatches:s=>identity&&s===socket,
   performance:{now:()=>clock},Date:{now:()=>wall},last:null,lastAt:0,view:'playing',phoneT:x=>x,
   document:{hidden:false,addEventListener:(n,fn)=>lifecycle[n]=fn},window:{addEventListener:(n,fn)=>lifecycle[n]=fn},setInterval:(fn,ms)=>intervals.push({fn,ms}),
   phoneScrub:null,phoneScrubId:null,phoneScrubTrack:'',siteItems:[],miniExpandedTick(){},fmt:n=>String(Math.floor(n)),phoneTrackKey:()=> 'fixture',buzz(){},
   expandedSeeking:true,expandedTrack:'fixture',navigator:{mediaSession},silent,mediaKey:'test-key',
   dashboardDraw(){},cmd:(...a)=>{commands.push(a);return true},render:s=>{context.last=s;context.lastAt=wall;renders.push(s.title);if(!s.title)context.syncMedia();}});
 vm.runInContext(section(src,'let protectedPlaybackMode=false','function setPc(')+
   section(p,'function renderPlaybackIndicator()','function render(s)')+
   section(p,'function skipBy(n)','$(\'back10\').onclick')+
   section(p,'function tick()','let phoneScrub=null')+
   section(p,'function phoneEndScrub(commit)','// BEGIN phone slider gestures')+
   section(p,'function togglePlay()','$(\'toggle\').onclick')+
   section(phoneSettings,'function syncMedia()','document.addEventListener(\'pointerdown\'')+
   section(mini,"$('expandedSeek').onchange=", "for(const event of ['pointerup'"),context);
 const ev=code=>vm.runInContext(code,context);
 ev('protectedPlaybackMode=true');
 context.last={title:'old private title',playing:true,duration:90,position:4};ev('protectedPlaybackClear()');
 assert.equal(context.last,null);assert.equal(renders.at(-1),'');assert.equal($('playingIndicator').textContent,'Waiting for fresh playback');
 context.state={title:'current track',playing:true,duration:90,position:4,speed:1};
 socket.phoneAuthed=false;ev('protectedPlaybackReceive(ws,state)');assert.equal(context.last,null);
 socket.phoneAuthed=true;identity=false;ev('protectedPlaybackReceive(ws,state)');assert.equal(context.last,null);
 identity=true;ev('protectedPlaybackReceive({},state)');assert.equal(context.last,null);
 ev('protectedPlaybackReceive(ws,state)');assert.equal(context.last.title,'current track');assert.equal(ev('protectedPlaybackSeenAt'),1000);
 clock+=3000;wall+=400000;ev('tick()');
 assert.equal($('cur').textContent,'7','monotonic observation controls extrapolation despite wall-clock jump');
 const original=JSON.stringify(context.last),lastAt=context.lastAt;
 ev('togglePlay();skipBy(10);phoneScrub=16;phoneScrubTrack="fixture";phoneEndScrub(true);');
 $('expandedSeek').onchange();
 assert.deepEqual(commands,[['toggle'],['skip',10],['seek',16],['seek',17]]);
 assert.equal(JSON.stringify(context.last),original);assert.equal(context.lastAt,lastAt);assert.equal(ev('protectedPlaybackSeenAt'),1000);
 clock=26001;context.document.hidden=true;mediaSession.metadata={title:'private stale title'};mediaSession.playbackState='playing';silent.paused=false;mediaSession.positionCleared=false;intervals.find(x=>x.ms===500).fn();
 assert.equal(context.last,null);assert.equal(renders.at(-1),'');assert.equal($('playingIndicator').textContent,'Waiting for fresh playback');
 assert.equal(mediaSession.metadata,null);assert.equal(mediaSession.playbackState,'none');assert.equal(silent.paused,true);assert.equal(mediaSession.positionCleared,true);
 // If browser timers are suspended, lifecycle callbacks enforce the same limit.
 ev('protectedPlaybackReceive(ws,state)');assert(context.last);clock+=25001;lifecycle.visibilitychange();assert.equal(context.last,null);
 ev('protectedPlaybackReceive(ws,state)');assert(context.last);clock+=25001;lifecycle.pageshow();assert.equal(context.last,null);
 context.document.hidden=false;ev('protectedPlaybackReceive(ws,state)');assert(context.last);ev('protectedPlaybackClear()');assert.equal(context.last,null);
 // Normal mode retains the existing optimistic interaction behavior.
 ev('protectedPlaybackMode=false');
 context.last={title:'normal track',playing:true,duration:90,position:4};context.lastAt=wall;
 ev('togglePlay()');assert.equal(context.last.playing,false);
});

test('actual protected auth, socket drop, and owner change purge existing visible playback and reject late frames',()=>{
 const f=fixture(),c=f.c,seen=[];
 Object.assign(c,{view:'playing',last:{title:'old normal track',playing:true},lastAt:123,performance:{now:()=>1000},
   render:s=>{c.last=s;seen.push(s.title);},phoneSetPaused:v=>c.phonePaused=v,collectionEnterProtected(){},calendarEnterProtected:()=>false,toast(){}});
 f.fn('connect()');const first=f.sockets[0];first.readyState=1;
 const receive=(sock,m)=>sock.onmessage({data:JSON.stringify(m)});
 receive(first,{type:'authed',degraded:true,serverTime:Date.now()});
 assert.equal(c.last,null);assert.equal(seen.at(-1),'');
 receive(first,{type:'state',state:{title:'protected live track',playing:true}});
 assert.equal(c.last.title,'protected live track');
 f.fn('drop()');assert.equal(c.last,null);assert.equal(seen.at(-1),'');
 receive(first,{type:'state',state:{title:'late old private track',playing:true}});
 assert.equal(c.last,null);
 f.fn('connect()');const second=f.sockets[1];second.readyState=1;
 receive(second,{type:'authed',degraded:true,serverTime:Date.now()});
 receive(second,{type:'state',state:{title:'new current track',playing:true}});
 assert.equal(c.last.title,'new current track');
 c.storedCode='changed-code';f.events.window.storage({key:'code'});
 assert.equal(c.last,null);assert.equal(seen.at(-1),'');assert(second.closed);
 receive(second,{type:'state',state:{title:'late after access code change',playing:true}});
 assert.equal(c.last,null);
 assert(!seen.includes('late old private track'));assert(!seen.includes('late after access code change'));
});

test('hidden phone negotiates quiet pings, keeps the socket and probes immediately on return',()=>{
 const f=fixture();f.fn('connect')();const socket=f.sockets[0];
 socket.readyState=1;socket.phoneAuthed=true;f.c.document.hidden=true;
 const tick=f.intervals.find(x=>x.ms===15000).fn;
 tick();assert.deepEqual(JSON.parse(socket.sent[0]),{type:'ping',background:true});
 socket.onmessage({data:JSON.stringify({type:'pong',quietMs:2700000})});
 f.c.lastRx=Date.now()-60000;tick();tick();
 assert.equal(socket.sent.length,1);assert(!socket.closed);
 f.c.document.hidden=false;f.events.document.visibilitychange();
 assert.equal(socket.quietUntil,0);
 assert.deepEqual(JSON.parse(socket.sent[1]),{type:'ping'});
 assert(!socket.closed);assert.equal(f.requests.length,0);
});
test('malformed and protected connection quiet hints cannot suppress heartbeat',()=>{
 for(const [quietMs,protectedMode] of [[2700001,false],['60000',false],[60000,true]]){
  const f=fixture();f.fn('connect')();const socket=f.sockets[0];
  socket.readyState=1;socket.phoneAuthed=true;socket.relayDegraded=protectedMode;f.c.document.hidden=true;
  socket.onmessage({data:JSON.stringify({type:'pong',quietMs})});
  f.intervals.find(x=>x.ms===15000).fn();
  assert.equal(socket.sent.length,1);
  if(protectedMode)assert.deepEqual(JSON.parse(socket.sent[0]),{type:'ping'});
 }
});
