const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/phone/js/connection.js','utf8');
function fixture(){
 const events={document:{},window:{}},intervals=[],timers=new Map(),sockets=[],requests=[],clears=[];
 let seq=0;
 const c={document:{hidden:false,addEventListener:(n,fn)=>events.document[n]=fn},window:{addEventListener:(n,fn)=>events.window[n]=fn},navigator:{onLine:true},location:{protocol:'https:',host:'fixture.invalid'},token:'fictional',phonePaused:false,ws:null,retry:1000,retryTimer:null,phoneConnectTimer:null,phoneProbeTimer:null,lastRx:Date.now(),AbortController,Date,
   fetch:async(_url,opts)=>{requests.push(opts);return {ok:true,headers:{get:()=> 'application/json'},json:async()=>({state:'degraded',retryAfterSeconds:60})};},
   setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},clearTimeout:id=>{timers.delete(id);clears.push(id);},setInterval:(fn,ms)=>intervals.push({fn,ms}),getToken:()=> 'fictional',getDevice:()=>null,
   WebSocket:class{constructor(url){this.url=url;this.readyState=0;this.sent=[];sockets.push(this)}send(v){this.sent.push(v)}close(){this.closed=true;this.readyState=3;}},
   $:()=>({classList:{remove(){},add(){}},style:{}}),localStorage:{getItem:()=> 'test-code'},phoneLocale:'en'};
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
