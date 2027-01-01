'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createTrafficCounters,MAX,WINDOW_MS}=require('./relay-traffic-counters');
test('fixed incoming HTTP, socket roles and classes; no raw URL or caller data retained',()=>{
 let t=0;const c=createTrafficCounters(()=>t);
 for(const p of ['/livez','/healthz','/relay-status.json','/ota/manifest.json','/','/ai/v1/SECRET_IDENTIFIER?secret=PRIVATE','/companion-backup/v1','/other/private-room-identifier'])c.http(p);
 c.upgrade();c.frame('phone',false,'ping');c.frame('phone',true,'ping');c.frame('pc',true,'pong');c.frame('native',true,'cmd');c.frame('agent',true,'SECRET_IDENTIFIER');c.frame('private-role-id',true,'ping');c.frame('phone',true,null);
 assert.equal(c.report(),null);t=WINDOW_MS;const r=c.report();
 assert.deepEqual(r.http,{liveness:1,readiness:2,ota:1,shell:1,document:1,backup:1,other:1});
 assert.equal(r.upgrade,1);assert.equal(r.ws.phone.heartbeat,1);assert.equal(r.ws.phone.unknown,1);assert.equal(r.ws.pc.heartbeat,1);assert.equal(r.ws.native.control,1);assert.equal(r.ws.agent.other,1);assert.equal(r.ws.unknown.unknown,2);
 assert.equal(r.windowSeconds,600);assert.equal(r.saturated,false);
 const json=JSON.stringify(r);for(const v of ['SECRET_IDENTIFIER','PRIVATE','private-room','private-role','/ai/v1','/ota/manifest'])assert(!json.includes(v));
 t+=WINDOW_MS;assert.equal(c.report(),null,'empty windows do not log');
 c.http('/livez');t+=WINDOW_MS;assert.equal(c.report().http.liveness,1,'counters reset');
});
test('bounded counts and cardinality under high volume, unknown classes never become keys',()=>{
 let t=0;const c=createTrafficCounters(()=>t);
 for(let i=0;i<=MAX;i++)c.frame('unknown-'+i,true,'message-'+i);
 t=WINDOW_MS;const r=c.report();assert.equal(r.ws.unknown.unknown,MAX);assert.equal(r.saturated,true);
 assert.equal(Object.keys(r.ws).length,5);assert.equal(Object.keys(r.ws.unknown).length,4);assert(JSON.stringify(r).length<1400);
});
test('clock rollback discards stale interval; no persisted state',()=>{
 let t=10000;const c=createTrafficCounters(()=>t);c.http('/livez');t=0;assert.equal(c.report(),null);
 t=WINDOW_MS;assert.equal(c.report(),null);
 c.http('/livez');t+=WINDOW_MS;assert.equal(c.report().http.liveness,1);
});
test('diagnostic is confined to existing request handlers and existing heartbeat timer; no DB/network or new endpoints',()=>{
 const source=fs.readFileSync(__dirname+'/relay-traffic-counters.js','utf8'),server=fs.readFileSync(__dirname+'/server.js','utf8'),degraded=fs.readFileSync(__dirname+'/degraded-playback.js','utf8');
 assert(!/\b(fetch|setInterval|setTimeout|writeFile|process\.env|require)\s*\(/.test(source));
 assert(server.includes("const traffic=relayTraffic.report();if(traffic)console.log('Relay traffic aggregate:',JSON.stringify(traffic));"));
 assert.equal((server.match(/relayTraffic\.http\(/g)||[]).length,1);assert.equal((server.match(/relayTraffic\.upgrade\(/g)||[]).length,1);
 assert(degraded.includes("observeTraffic=()=>{}"));
});

test('routine frames are reported independently without calling possible user work idle',()=>{
 let t=0;const c=createTrafficCounters(()=>t);
 for(const [role,type] of [['native','ping'],['native','native_snapshot'],['native','ai_share_sync'],['native','document_changed'],['agent','caps'],['agent','calendar_snapshot'],['pc','state'],['pc','ytqueue'],['pc','command_receipt'],['phone','cmd'],['phone','ping']])c.frame(role,true,type);
 c.frame('native',false,'native_snapshot');
 t=WINDOW_MS;const r=c.report();
 assert.deepEqual(r.authenticatedTraffic.native,{heartbeat:1,periodic_snapshot:1,other_or_possible_work:2});
 assert.deepEqual(r.authenticatedTraffic.agent,{heartbeat:0,periodic_snapshot:1,other_or_possible_work:1});
 assert.deepEqual(r.authenticatedTraffic.pc,{heartbeat:0,periodic_snapshot:2,other_or_possible_work:1});
 assert.deepEqual(r.authenticatedTraffic.phone,{heartbeat:1,periodic_snapshot:0,other_or_possible_work:1});
 assert.equal(r.ws.unknown.unknown,1);
});

test('session sampling is fixed-size, excludes unjoined/paused/revoked sockets and never retains identifiers',()=>{
 const {sampleRoomSessions}=require('./relay-traffic-counters');
 const joined={readyState:1,joined:true,secret:'PRIVATE_SESSION_SECRET'};
 const rooms=new Map([
  ['PRIVATE_ROOM_TOKEN',{pc:joined,agent:joined,native:joined,lastState:{playing:true,title:'PRIVATE_TRACK_TITLE'},nativePending:{id:'PRIVATE_PENDING_ID'},
     phones:new Set([joined,{...joined,dev:{active:true,token:'PRIVATE_DEVICE_TOKEN'}},{...joined,dev:{active:false}},{...joined,pauseNotified:true},{...joined,joined:false},{...joined,readyState:3}])}],
  ['SECOND_PRIVATE_ROOM',{pc:joined,phones:new Set(),settingsPending:{id:'PRIVATE_REQUEST_ID'}}],
  ['CLOSED_PRIVATE_ROOM',{pc:{...joined,readyState:3},lastState:{playing:true},phones:new Set()}]
 ]);
 const report=sampleRoomSessions(rooms.values(),{deviceActive:dev=>dev.active===true,protectedConnectionPresent:true,knownPendingReceipts:3});
 assert.deepEqual(report,{phone:2,pc:2,agent:1,native:1,pcPlayingReported:1,pcStateMissing:1,pcRecentPlayingReported:0,pcRecentNonplayingReported:0,pcStateFreshnessUnknown:2,knownPendingRooms:2,knownPendingReceipts:3,protectedConnectionPresent:1});
 let t=0;const c=createTrafficCounters(()=>t);c.observeSessions({...report,private:'PRIVATE_EXTRA_FIELD'});
 c.observeSessions(sampleRoomSessions([]));t=WINDOW_MS;const r=c.report();
 assert.equal(r.sessionSamples.count,2);
 assert.deepEqual(r.sessionSamples.peak,report);
 assert.equal(r.sessionSamples.latest.phone,0);
 assert(!JSON.stringify(r).includes('PRIVATE'));
 t+=WINDOW_MS;c.observeSessions(sampleRoomSessions([]));assert.equal(c.report(),null,'empty session samples do not generate log entries');
});
test('observed sample peaks do not assert inactivity, and malformed or oversized input stays safe',()=>{
 const {sampleRoomSessions}=require('./relay-traffic-counters');let t=0;const c=createTrafficCounters(()=>t);
 c.observeSessions({phone:1}); // missing fixed fields
 c.observeSessions({...sampleRoomSessions([]),phone:MAX+1});
 c.observeSessions({...sampleRoomSessions([]),native:-1});
 t=WINDOW_MS;const r=c.report();
 assert.equal(r.sessionSamples.count,1);assert.equal(r.sessionSamples.peak.phone,MAX);assert.equal(r.saturated,true);
 assert(!Object.hasOwn(r.sessionSamples,'idle'));
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 assert.equal((source.match(/relayTraffic\.observeSessions\(/g)||[]).length,1,'one observation in existing heartbeat');
 assert.match(source,/Passive evidence of open sessions and known work; never an idle\/sleep gate/);
});
test('owner observation is minimal detached recent completed evidence, never idle proof',()=>{
 let t=12345;const c=createTrafficCounters(()=>t);
 assert.equal(c.observation(),null);
 c.http('/livez');c.http('/ai/v1/PRIVATE');
 c.frame('pc',true,'pong');c.frame('agent',true,'caps');c.frame('native',true,'document_changed');
 c.frame('phone',true,'cmd');c.frame('native',false,'ping');
 assert.equal(c.observation(),null,'partial window is not exposed');
 t+=WINDOW_MS;const report=c.report();assert.equal(report.http.document,1);
 const data=c.observation();
 assert.deepEqual(data,{format:'relay_traffic_window_v1',endedAt:t,windowSeconds:600,livenessSeen:true,
   roles:{pc:{heartbeat:true,periodic:false,other:false},agent:{heartbeat:false,periodic:true,other:false},native:{heartbeat:false,periodic:false,other:true}}});
 const text=JSON.stringify(data);assert.doesNotMatch(text,/phone|PRIVATE|document|pending|idle|playing|session|room/i);
 data.roles.pc.heartbeat=false;assert.equal(c.observation().roles.pc.heartbeat,true);
 t+=WINDOW_MS;assert.equal(c.report(),null);assert.equal(c.observation(),null,'completed empty window invalidates prior evidence');
 c.frame('pc',true,'ping');t+=WINDOW_MS;c.report();assert(c.observation());
 t+=900001;assert.equal(c.observation(),null,'stale evidence withheld');
 c.frame('pc',true,'ping');c.report();assert(c.observation());t-=1;
 assert.equal(c.observation(),null,'clock rollback invalidates previous evidence');
});
test('traffic observation remains restricted to full authenticated direct owner report',()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 assert.equal((source.match(/relayTraffic\.observation\(\)/g)||[]).length,1);
 assert(source.includes('...(calendarOwner()&&room.phones.has(ws)?{relayTrafficObservation:relayTraffic.observation()}:{}),'));
});
test('omitted categories alone do not reveal an observation, including sampled sessions',()=>{
 const {sampleRoomSessions}=require('./relay-traffic-counters');let t=0;const c=createTrafficCounters(()=>t);
 c.frame('phone',true,'cmd');t+=WINDOW_MS;assert(c.report());assert.equal(c.observation(),null);
 c.http('/ai/v1/PRIVATE');c.frame('native',false,'ping');c.observeSessions({...sampleRoomSessions([]),phone:1,knownPendingRooms:1});
 t+=WINDOW_MS;assert(c.report());assert.equal(c.observation(),null);
 c.http('/livez');t+=WINDOW_MS;c.report();assert(c.observation()?.livenessSeen);
});

test('recent playback counts distinguish current observations from older, absent or future state and include broad known pending work',()=>{
 const {sampleRoomSessions}=require('./relay-traffic-counters');const pc={readyState:1,joined:true},observedAt=100000;
 const report=sampleRoomSessions([{pc,lastState:{playing:true},lastStateObservedAt:observedAt-35000,passwordVaultPending:new Map([['synthetic',{private:'REDACT_ME'}]])},{pc,lastState:{playing:false},lastStateObservedAt:observedAt},{pc,lastState:{playing:true},lastStateObservedAt:observedAt-35001},{pc,lastState:{playing:false},lastStateObservedAt:observedAt+1},{pc,lastState:{playing:true},lastStateObservedAt:null,passwordVaultPending:new Map()},{pc,lastState:{},lastStateObservedAt:observedAt},{pc:{readyState:3},lastState:{playing:true},lastStateObservedAt:observedAt}],{observedAt});
 assert.equal(report.pc,6);assert.equal(report.pcRecentPlayingReported,1);assert.equal(report.pcRecentNonplayingReported,1);assert.equal(report.pcStateFreshnessUnknown,4);assert.equal(report.pcPlayingReported,3);assert.equal(report.knownPendingRooms,1);assert(!JSON.stringify(report).includes('REDACT_ME'));let t=0;const c=createTrafficCounters(()=>t);c.observeSessions(report);t+=WINDOW_MS;const result=c.report();assert(result);assert.equal(c.observation(),null,'only operator aggregate, never owner/public report');
 const maxify=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==='number'?MAX:v&&typeof v==='object'?maxify(v):v]));assert(JSON.stringify(maxify(result)).length<1700);
 const source=fs.readFileSync(__dirname+'/server.js','utf8');assert.match(source,/room\.pc = ws;\s*room\.lastStateObservedAt = null;/);assert.match(source,/room\.pc = null;\s*room\.lastStateObservedAt = null;/);assert.equal((source.match(/room\.lastStateObservedAt=Date\.now\(\)/g)||[]).length,1);
});

test('routine duplicate PC state only coalesces one hidden paused snapshot and preserves all explicit/changed/active sends',()=>{const vm=require('node:vm');for(const src of [fs.readFileSync(__dirname+'/public/ota/content.js','utf8'),fs.readFileSync(__dirname+'/basic-extension/content.js','utf8')]){const a=src.indexOf("  let lastKey = ''"),b=src.indexOf('  let reportTimer',a);assert(a>=0&&b>a);let at=0,hidden=true,paused=true,fail=false,state={videoId:'abc',title:'t',artist:'a',art:'',playing:false,volume:50,duration:100,speed:1,like:'',repeat:'none',shuffle:false,ad:'',sleep:null,position:3},sent=[];const socket={};const doc={get hidden(){return hidden}};const box=vm.createContext({Date:{now:()=>at},performance:{now:()=>at},document:doc,video:()=>paused===null?null:{paused},sock:socket,getState:()=>({...state}),sendWs:x=>{if(fail)return false;sent.push(JSON.stringify(x));return true}});vm.runInContext(src.slice(a,b),box);const report=(force,routine=false)=>box.report(force,routine);report(true);assert.equal(sent.length,1);at=10000;report(true,true);assert.equal(sent.length,1);at=20000;report(true,true);assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);at=25000;report(true);assert.equal(sent.length,3);at=30000;report(true,true);assert.equal(sent.length,3);at=40000;report(true,true);assert.equal(sent.length,4);at=41000;report(false);assert.equal(sent.length,4);state.position=9;report(false);assert.equal(sent.length,5);state.title='new';at=42000;report(false);assert.equal(sent.length,6);hidden=false;at=43000;report(true,true);assert.equal(sent.length,7);hidden=true;paused=false;state.playing=true;at=44000;report(true,true);assert.equal(sent.length,8);at=54000;report(true,true);assert.equal(sent.length,9);paused=null;state.playing=false;at=55000;report(true,true);assert.equal(sent.length,10);paused=true;at=56000;report(true);assert.equal(sent.length,11);box.sock={};at=57000;report(true,true);assert.equal(sent.length,12);fail=true;at=58000;report(true);assert.equal(sent.length,12);fail=false;at=59000;report(true,true);assert.equal(sent.length,13);at=58000;report(true,true);assert.equal(sent.length,14);assert(src.includes('every(() => report(true, true), 10000)'));}});

test('hidden paused resume retains an existing reconnect cooldown without delaying real foreground or playing demand',()=>{const vm=require('node:vm');for(const src of [fs.readFileSync(__dirname+'/public/ota/content.js','utf8'),fs.readFileSync(__dirname+'/basic-extension/content.js','utf8')]){
 const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);};
 let at=100000,hidden=true,paused=true,next=0,attempts=0,sent=[],pending=new Map();
 class Socket{static OPEN=1;constructor(){attempts++;this.readyState=0;}close(){this.readyState=3;}}
 const box=vm.createContext({Date:{now:()=>at},CFG:{token:'synthetic'},active:true,refused:false,replaced:false,sock:null,reconnectTimer:null,backoff:1000,playWish:0,lastRx:0,WebSocket:Socket,wsBase:()=> 'wss://fixture.invalid',document:{get hidden(){return hidden}},video:()=>paused===null?null:{paused},note:()=>{},closeDirect:()=>{},clearProtectedSearch:()=>{},clearProtectedPlay:()=>{},sendWs:v=>{sent.push(v.type);return true;},setTimeout:(fn,ms)=>{const id=++next;pending.set(id,{fn,ms});return id;},clearTimeout:id=>pending.delete(id)});
 vm.runInContext(slice('  function scheduleReconnect() {','  // The relay may ask')+slice('  function connect() {','  function reclaim(delay) {')+slice('  const wakeCheck =','  document.addEventListener(\'resume\''),box);
 const resume=()=>vm.runInContext("wakeCheck({type:'resume'})",box),foreground=()=>vm.runInContext("wakeCheck({type:'visibilitychange'})",box);
 const runTimer=id=>{const timer=pending.get(id);assert(timer);pending.delete(id);timer.fn();};
 box.scheduleReconnect();const first=box.reconnectTimer;assert.equal(pending.get(first).ms,1000);assert.equal(box.backoff,2000);
 resume();resume();assert.equal(box.reconnectTimer,first);assert.equal(attempts,0);
 runTimer(first);assert.equal(box.reconnectTimer,null);assert.equal(attempts,1);box.sock.onclose({code:1006});const second=box.reconnectTimer;assert.equal(pending.get(second).ms,2000);assert.equal(box.backoff,4000);resume();assert.equal(box.reconnectTimer,second);
 hidden=false;foreground();assert.equal(attempts,2);assert.equal(box.reconnectTimer,null);assert(!pending.has(second));assert.equal(box.backoff,1000);
 const retry=()=>{box.sock.onclose({code:1006});return box.reconnectTimer;};
 hidden=true;paused=false;let id=retry();resume();assert.equal(attempts,3);assert(!pending.has(id));
 paused=null;id=retry();resume();assert.equal(attempts,4);assert(!pending.has(id));
 paused=true;box.playWish=at;id=retry();resume();assert.equal(attempts,5);assert(!pending.has(id));
 box.playWish=0;box.sock.readyState=1;resume();assert.deepEqual(sent,['ping']);assert.equal(attempts,5);
 const timeout=[...pending.keys()][0];box.lastRx=at;runTimer(timeout);assert.equal(box.sock.readyState,1);
 box.sock.onclose({code:4003});resume();assert.equal(attempts,5);assert.equal(box.reconnectTimer,null);
 }});

test('current authenticated client versions are finite, fresh, aggregate and never identify an installation',()=>{
 const {sampleClientVersions}=require('./relay-traffic-counters'),now=200000;
 const joined={readyState:1,joined:true,token:'PRIVATE_TOKEN'};
 const nativeState={version:'0.1.0.40',at:now-100,companionUpdate:{current:'0.1.0.40',latest:'0.1.0.99',status:'PRIVATE_STATUS'},extensionUpdate:{current:'2.4.17',latest:'2.4.99',review:{hash:'PRIVATE_HASH'}}};
 const browserUpdate={shellBuild:'2.4.17',otaVersion:'PRIVATE_OTA'};
 const samples=[
  {native:joined,agent:joined,nativeState,browserUpdate,browserUpdateObservedAt:now-150000,secret:'PRIVATE_ROOM'},
  {native:joined,agent:joined,nativeState:{...nativeState,at:now-150001},browserUpdate:{shellBuild:'2.4.18'},browserUpdateObservedAt:now+1},
  {native:{...joined,pauseNotified:true},agent:{...joined,joined:false},nativeState,browserUpdate,browserUpdateObservedAt:now},
  {native:joined,nativeState:{...nativeState,version:'0001.2.3.4',companionUpdate:{current:'65536.1.0.40'},extensionUpdate:{current:'2.4.17'}}}
 ];
 const r=sampleClientVersions(samples,now);
 assert.equal(r.nativeConnected,3);assert.equal(r.agentConnected,2);assert.equal(r.freshnessSeconds,150);
 assert.deepEqual(r.fields.companionRunning,{unknown:2,overflow:false,versions:[{version:'0.1.0.40',count:1}]});
 assert.deepEqual(r.fields.companionInstalled,{unknown:2,overflow:false,versions:[{version:'0.1.0.40',count:1}]});
 assert.deepEqual(r.fields.extensionInstalled,{unknown:1,overflow:false,versions:[{version:'2.4.17',count:2}]});
 assert.deepEqual(r.fields.extensionRunning,{unknown:1,overflow:false,versions:[{version:'2.4.17',count:1}]});
 assert.doesNotMatch(JSON.stringify(r),/PRIVATE|2.4.99|0.1.0.99|2.4.18|signature|room|token/i);
 assert.equal(sampleClientVersions([],now),null);assert.equal(sampleClientVersions(samples,-1),null);
 const many=Array.from({length:20},(_,i)=>({agent:joined,browserUpdate:{shellBuild:'2.4.'+i},browserUpdateObservedAt:now}));
 assert.deepEqual(sampleClientVersions(many,now).fields.extensionRunning,{unknown:0,overflow:true,versions:[]});
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 assert.match(source,/if\(traffic\)\{const versions=sampleClientVersions\(rooms.values\(\),Date.now\(\)\);if\(versions\)console.log\('Relay client versions:'/);
 assert.equal((source.match(/sampleClientVersions\(/g)||[]).length,1);
 assert.equal((source.match(/room\.browserUpdateObservedAt=null/g)||[]).length,2);
 assert.equal((source.match(/room\.browserUpdateObservedAt=Date\.now\(\)/g)||[]).length,1);
});
