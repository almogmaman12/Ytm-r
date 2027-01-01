'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8');
const start=src.indexOf('const preferenceKeys='),end=src.indexOf('async function ensureAgent(',start);
assert(start>=0&&end>start);
const origin='https://relay.example.com',token='abcdefghijklmnopqrstuvwx_1234',scope=origin+'|'+token;
const state={relayUrl:origin,token,pcCode:'test-code-123',remoteSettings:true,remoteSettingsScope:scope,agent:true,calendar:false,youtube:false,sound:false,reloadShellAtStartup:true};
const calls=[],responses=[],permissions=new Set(['https://calendar.google.com/*','debugger']);
const chrome={storage:{local:{get:async()=>({...state}),set:async patch=>{calls.push(patch);Object.assign(state,patch);}}},permissions:{contains:async p=>[...(p.origins||[]),...(p.permissions||[])].every(x=>permissions.has(x))},runtime:{reload:()=>calls.push('reload')}};
const ws={readyState:1,send:s=>responses.push(JSON.parse(s))};
const run=new Function('chrome','agentWs','agentAuthed','agentScope','CAL','YT','checkForUpdate',src.slice(start,end)+'\nreturn remotePreferenceRequest;')(chrome,ws,true,scope,'https://calendar.google.com/*','https://www.youtube.com/*',async()=>{});
async function request(action,extra={},guarded=true){await run(ws,{id:'a'.repeat(32),action,...extra},origin,guarded);return responses.pop();}
async function agentRetryFixture(source){
  const stopStart=source.indexOf('let agentPing = null;'),stopEnd=source.indexOf('// Chrome can put',stopStart);
  const agentStart=source.indexOf('async function ensureAgent('),agentEnd=source.indexOf('// ---- events ----',agentStart);
  assert(stopStart>=0&&stopEnd>stopStart&&agentStart>=0&&agentEnd>agentStart);
  const context={agentWs:null,agentAuthed:false,agentScope:'',pcCodeNow:'fixture-code',lastCalendarPublish:null};
  const sockets=[],timers=[],intervals=[];let sends=0,wakes=0,caps=0,publishes=0,agent=true,seq=0,configGate=null;
  const set=(list,fn,ms)=>{const task={id:++seq,fn,ms,cancelled:false};list.push(task);return task;};
  const clear=task=>{if(task)task.cancelled=true;};
  const current=()=>timers.filter(t=>!t.cancelled).at(-1);
  class FakeWebSocket{
    constructor(url){this.url=url;this.readyState=0;sockets.push(this);}
    close(){this.readyState=3;this.onclose?.({code:1000});}
    closeFor(code){this.readyState=3;this.onclose({code});}
    async authed(){this.readyState=1;await this.onmessage({data:'{"type":"authed","guarded":true}'});}
    send(){sends++;}
  }
  const vm=require('node:vm');
  const sandbox=vm.createContext({...context,chrome:{storage:{local:{get:async()=>({agent})}}},
    getConfig:async()=>{if(configGate)await configGate;return {relayUrl:origin,token,allowHttp:false};},relayOrigin:x=>x,loadCalendarCache:async()=>{},
    WebSocket:FakeWebSocket,vaultPairCancel:()=>{},sendCaps:()=>caps++,publishCalendar:()=>publishes++,
    openMusicTab:()=>wakes++,setTimeout:(fn,ms)=>set(timers,fn,ms),clearTimeout:clear,
    setInterval:(fn,ms)=>set(intervals,fn,ms),clearInterval:clear});
  vm.runInContext(source.slice(stopStart,stopEnd)+'\n'+source.slice(agentStart,agentEnd),sandbox);
  await sandbox.ensureAgent();assert.equal(sockets.length,1);
  sockets[0].readyState=2;await sandbox.ensureAgent();assert.equal(sockets.length,1,'closing socket must get its close code before reconnect');
  sockets[0].closeFor(4003);let retry=current();assert.equal(retry.ms,600000);
  // Minute alarm, document/calendar update and unrelated events all share
  // this entrypoint. None may open a socket ahead of the auth cooldown.
  await Promise.all([sandbox.ensureAgent(),sandbox.ensureAgent(),sandbox.ensureAgent()]);
  assert.equal(sockets.length,1);assert.equal(current(),retry);
  await retry.fn();assert.equal(sockets.length,2);
  await retry.fn();assert.equal(sockets.length,2,'stale timer is inert');
  const live=sockets[1];await live.authed();
  assert.equal(caps,1);assert.equal(publishes,1);
  assert.equal(intervals.at(-1).ms,20000);
  await sandbox.ensureAgent();assert.equal(sockets.length,2);
  await live.onmessage({data:'{"type":"wake"}'});assert.equal(wakes,1,'normal wake unchanged');
  intervals.at(-1).fn();assert.equal(sends,1,'normal heartbeat unchanged');
  live.closeFor(1006);retry=current();assert.equal(retry.ms,3000);
  await sandbox.ensureAgent();assert.equal(sockets.length,2);
  // Deliberate local setting changes call stopAgent first. Replacement
  // may connect immediately, without reviving the cancelled timer.
  sandbox.stopAgent();assert(retry.cancelled);
  await sandbox.ensureAgent();assert.equal(sockets.length,3);
  await retry.fn();assert.equal(sockets.length,3,'cancelled callback cannot clear replacement');
  await live.authed();assert.equal(caps,1,'stale socket cannot start heartbeat');
  sockets[2].closeFor(4003);const suspended=current();
  agent=false;await sandbox.ensureAgent();assert(suspended.cancelled);
  await suspended.fn();assert.equal(sockets.length,3);
  // An earlier config read must not recreate a socket after a deliberate stop.
  agent=true;let release;configGate=new Promise(resolve=>{release=resolve;});
  const stale=sandbox.ensureAgent();await Promise.resolve();sandbox.stopAgent();release();await stale;configGate=null;
  assert.equal(sockets.length,3);await sandbox.ensureAgent();assert.equal(sockets.length,4);
}
async function agentSessionRestartFixture(source){
  const stopStart=source.indexOf('let agentPing = null;'),stopEnd=source.indexOf('// Chrome can put',stopStart);
  const agentStart=source.indexOf('async function ensureAgent('),agentEnd=source.indexOf('// ---- events ----',agentStart);
  const vm=require('node:vm'),persisted={};let at=1_800_000_000_000,fail=false,failRemove=false,reads=0,sets=0,clears=0;
  const storage={get:async key=>{reads++;if(fail)throw Error('session unavailable');return {[key]:persisted[key]};},set:async patch=>{sets++;if(fail)throw Error('session unavailable');Object.assign(persisted,patch);},remove:async key=>{clears++;if(fail||failRemove)throw Error('session unavailable');delete persisted[key];}};
  function boot(clock=()=>at){
    const sockets=[],timers=[];
    class FakeSocket{constructor(){sockets.push(this);this.readyState=0;}close(){this.readyState=3;}reject(){this.readyState=3;this.onclose({code:4003});}async authed(){this.readyState=1;await this.onmessage({data:'{"type":"authed"}'});}}
    const box=vm.createContext({Date:{now:clock},chrome:{storage:{local:{get:async()=>({agent:true})},session:storage}},agentWs:null,agentAuthed:false,agentScope:'',lastCalendarPublish:null,
      getConfig:async()=>({relayUrl:origin,token,allowHttp:false}),relayOrigin:x=>x,loadCalendarCache:async()=>{},WebSocket:FakeSocket,vaultPairCancel:()=>{},sendCaps:()=>{},publishCalendar:()=>{},
      setTimeout:(fn,ms)=>{const t={fn,ms,cancelled:false};timers.push(t);return t;},clearTimeout:t=>{if(t)t.cancelled=true;},setInterval:()=>({}),clearInterval:()=>{}});
    vm.runInContext(source.slice(stopStart,stopEnd)+'\n'+source.slice(agentStart,agentEnd),box);
    return {box,sockets,timers};
  }
  const key='agentAuthRetryUntilV1',first=boot();
  await first.box.ensureAgent();first.sockets[0].reject();await first.box.agentAuthSession('get');
  assert.deepEqual(persisted,{[key]:at+600000},'only a bounded numeric deadline is stored');
  assert.equal(sets,1);
  at+=60000;const restarted=boot();
  await Promise.all([restarted.box.ensureAgent(),restarted.box.ensureAgent()]);
  assert.equal(restarted.sockets.length,0);assert.equal(restarted.timers.length,1);assert.equal(restarted.timers[0].ms,540000);
  // Repeated alarm does not lengthen the deadline or write storage.
  await restarted.box.ensureAgent();assert.equal(sets,1);assert.equal(persisted[key],at+540000);
  at+=539999;const early=boot();await early.box.ensureAgent();assert.equal(early.sockets.length,0);assert.equal(early.timers[0].ms,1);
  at++;await restarted.timers[0].fn();assert.equal(restarted.sockets.length,1);await restarted.sockets[0].authed();
  await restarted.box.agentAuthSession('get');assert.equal(persisted[key],undefined);
  restarted.sockets[0].reject();await restarted.box.agentAuthSession('get');
  const changed=boot();await changed.box.ensureAgent();assert.equal(changed.sockets.length,0);
  changed.box.stopAgent();await changed.box.ensureAgent();assert.equal(changed.sockets.length,1);assert.equal(persisted[key],undefined);
  // Explicit config invalidation cannot let an old socket overwrite the deadline.
  const stale=changed.sockets[0];changed.box.stopAgent();await changed.box.ensureAgent();
  stale.reject();await changed.box.agentAuthSession('get');assert.equal(persisted[key],undefined);
  assert.equal(changed.sockets.length,2);
  // Clock rollback or malformed/implausibly future values cannot block forever.
  persisted[key]=at+600001;const invalid=boot();await invalid.box.ensureAgent();assert.equal(invalid.sockets.length,1);
  persisted[key]='123';const bad=boot();await bad.box.ensureAgent();assert.equal(bad.sockets.length,1);
  // If the clock rolls back between the storage check and scheduling,
  // do not create a deadline longer than the original ten-minute budget.
  persisted[key]=at+600000;let clockReads=0;
  const rollback=boot(()=>++clockReads===1?at:at-3600000);
  await rollback.box.ensureAgent();assert.equal(rollback.sockets.length,1);assert.equal(rollback.timers.length,0);
  // A temporary remove failure must not keep corrected credentials
  // blocked in the current worker; bounded storage may survive a crash.
  persisted[key]=at+600000;failRemove=true;const corrected=boot();
  await corrected.box.ensureAgent();assert.equal(corrected.sockets.length,0);
  corrected.box.stopAgent();await corrected.box.ensureAgent();assert.equal(corrected.sockets.length,1);
  failRemove=false;
  // Unavailable session API retains existing same-worker retry timer.
  fail=true;const fallback=boot();await fallback.box.ensureAgent();fallback.sockets[0].reject();
  await fallback.box.ensureAgent();assert.equal(fallback.sockets.length,1);assert.equal(fallback.timers[0].ms,600000);
  assert(reads>0&&clears>0);
}
async function agentBrokerWakeFixture(source){
  const vm=require('node:vm'),crypto=require('node:crypto').webcrypto;
  const stopStart=source.indexOf('let agentPing = null;'),stopEnd=source.indexOf('// Chrome can put',stopStart);
  const gateStart=source.indexOf('function createAgentBrokerReconnectReceiver('),gateEnd=source.indexOf('// ---- events ----',gateStart);
  assert(stopStart>=0&&stopEnd>stopStart&&gateStart>=0&&gateEnd>gateStart);
  const at=1_800_000_000_000,room='sample_room_token_1234567890',pc='sample-pc-code',runtimeId='a'.repeat(32);
  const origin='https://relay.example.test',hex=b=>Buffer.from(b).toString('hex'),enc=x=>new TextEncoder().encode(JSON.stringify(x));
  const config={relayUrl:origin,token:room,pcCode:pc,agent:true,allowHttp:false};
  const binding=hex(await crypto.subtle.digest('SHA-256',enc(['YTM_AGENT_WAKE_LOCAL_CONFIG_V1',runtimeId,origin,room,pc])));
  const broker=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const enrollment={scope:'a'.repeat(32),instance:'b'.repeat(32),role:'agent',grantId:'c'.repeat(32),generation:7,issuedAt:at-1000,expiresAt:at+3600000,
    publicKey:hex(await crypto.subtle.exportKey('raw',broker.publicKey))};
  const signed=async(n={})=>{
    const body={kind:'reconnect',scope:enrollment.scope,instance:enrollment.instance,role:enrollment.role,grantId:enrollment.grantId,generation:enrollment.generation,nonce:'d'.repeat(32),issuedAt:at,expiresAt:at+120000,...n};
    const signature=hex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},broker.privateKey,enc(['YTM_WAKE_RECONNECT_P256_V1',body.kind,body.scope,body.instance,body.role,body.grantId,body.generation,body.nonce,body.issuedAt,body.expiresAt])));
    return {...body,signature};
  };
  const first=await signed(),store={active:true,seen:new Set(),high:at-1000};
  // Simulated persistent consent/nonce CAS shared between reconstructed worker
  // contexts. It is a fixture, not a deployed browser consent implementation.
  const boot=({cfg={...config},clockStart=at,accept=store,hook,beforeClaim,storedDeadline=0,failSession=false}={})=>{
    let reads=0,pins=0,claims=0,wakes=0,clockReads=0,now=clockStart,clears=0;
    const sockets=[],timers=[],intervals=[],session={agentAuthRetryUntilV1:storedDeadline};
    let box;
    class Socket{
      constructor(url){this.url=url;this.readyState=0;this.sent=[];this.closed=0;sockets.push(this);}
      close(){this.closed++;this.readyState=3;this.onclose?.({code:1000});}
      send(raw){this.sent.push(raw);}
      async authed(){this.readyState=1;await this.onmessage({data:'{"type":"authed","guarded":true}'});}
    }
    const local={get:async keys=>{reads++;return {...cfg};}};
    box=vm.createContext({crypto,TextEncoder,Uint8Array,hex,Date:{now:()=>now},chrome:{runtime:{id:runtimeId},storage:{local,session:{
      get:async key=>{if(failSession)throw Error('Unknown cooldown');return Object.hasOwn(session,key)?{[key]:session[key]}:{};},set:async patch=>Object.assign(session,patch),remove:async key=>{clears++;delete session[key];}}}},
      agentWs:null,agentAuthed:false,agentScope:'',pcCodeNow:pc,lastCalendarPublish:null,getConfig:async()=>{reads++;box.pcCodeNow=cfg.pcCode;return {...cfg};},
      relayOrigin:raw=>{const u=new URL(raw);if(u.protocol!=='https:')throw Error('https');return u.origin;},loadCalendarCache:async()=>{},
      WebSocket:Socket,vaultPairCancel:()=>{},sendCaps:()=>{},publishCalendar:()=>{},openMusicTab:()=>{wakes++;},
      setTimeout:(fn,ms)=>{const t={fn,ms,cancelled:false};timers.push(t);return t;},clearTimeout:t=>{if(t)t.cancelled=true;},
      setInterval:(fn,ms)=>{const i={fn,ms,cancelled:false};intervals.push(i);return i;},clearInterval:i=>{if(i)i.cancelled=true;}});
    vm.runInContext(source.slice(stopStart,stopEnd)+'\n'+source.slice(gateStart,gateEnd),box);
    const options={clock:()=>{clockReads++;return now;},readCurrentEnrollment:async d=>{pins++;return d===binding?{binding,active:accept.active,enrollment:{...enrollment}}:null;},
      claimDurably:async x=>{
        claims++;
        assert(Object.isFrozen(x)&&Object.isFrozen(x.enrollment));assert.equal(x.binding,binding);
        assert.deepEqual(JSON.parse(JSON.stringify(x.enrollment)),enrollment);
        const body=JSON.stringify(x);assert(!body.includes(room)&&!body.includes(pc)&&!body.includes(origin));
        if(beforeClaim)await beforeClaim({box,cfg,accept});
        if(!accept.active||x.observedAt<accept.high||accept.seen.has(x.nonce)||x.observedAt<x.issuedAt||x.observedAt>=x.expiresAt)return false;
        accept.seen.add(x.nonce);accept.high=x.observedAt;
        if(hook)await hook({box,cfg,setClock:n=>{now=n;},accept});
        return true;
      }};
    return {box,cfg,options,sockets,timers,intervals,session,receiver:box.createAgentBrokerReconnectReceiver({...options,enabled:true}),
      counts:()=>({reads,pins,claims,wakes,clockReads,clears})};
  };
  const disabled=boot(),off=disabled.box.createAgentBrokerReconnectReceiver(disabled.options);
  assert.equal(await off(first),false);assert.deepEqual(disabled.counts(),{reads:0,pins:0,claims:0,wakes:0,clockReads:0,clears:0});
  const x=boot();
  for(const n of [{...first,signature:'0'.repeat(128)},{...first,scope:'e'.repeat(32)},await signed({role:'native'}),await signed({kind:'play'}),
    await signed({generation:8}),await signed({issuedAt:at+1}),await signed({issuedAt:at-1,expiresAt:at}),await signed({expiresAt:at+120001}),{...first,command:'play'}])
    assert.equal(await x.receiver(n),false);
  assert.equal(x.counts().claims,0);assert.equal(x.sockets.length,0);
  assert.equal(await x.receiver(first),true);assert.equal(x.sockets.length,1);
  assert.equal(x.sockets[0].url,'wss://relay.example.test/ws?token='+room+'&role=agent');assert.equal(x.counts().claims,1);assert.equal(x.counts().wakes,0);
  await x.sockets[0].authed();assert.equal(x.intervals.at(-1).ms,20000);x.intervals.at(-1).fn();assert.equal(x.sockets[0].sent.at(-1),'{"type":"ping"}');
  const liveCounts=x.counts();assert.equal(await x.receiver(await signed({nonce:'e'.repeat(32)})),false);
  assert.deepEqual(x.counts(),liveCounts);assert.equal(x.sockets[0].closed,0,'active socket was never detached');
  const reconstructed=boot();assert.equal(await reconstructed.receiver(first),false);assert.equal(reconstructed.sockets.length,0,'persistent nonce prevents replay on reconstructed worker');
  const denied=boot({cfg:{...config,agent:false}});assert.equal(await denied.receiver(await signed({nonce:'f'.repeat(32)})),false);assert.equal(denied.counts().claims,0);
  const altered=boot({cfg:{...config,pcCode:'changed-code'}});assert.equal(await altered.receiver(await signed({nonce:'f'.repeat(32)})),false);assert.equal(altered.counts().claims,0);
  const revoked=boot({accept:{active:false,seen:new Set(),high:at}});assert.equal(await revoked.receiver(await signed({nonce:'f'.repeat(32)})),false);assert.equal(revoked.counts().claims,0);
  const cooldown=boot({storedDeadline:at+300000});assert.equal(await cooldown.receiver(await signed({nonce:'f'.repeat(32)})),false);
  assert.equal(cooldown.sockets.length,0);assert.equal(cooldown.counts().claims,0);assert.equal(cooldown.timers.length,0,'broker must not create a deferred wake without claim');
  await cooldown.box.ensureAgent();assert.equal(cooldown.timers.at(-1).ms,300000,'ordinary auth cooldown unchanged');
  const retryCounts=cooldown.counts();assert.equal(await cooldown.receiver(await signed({nonce:'f'.repeat(32)})),false);assert.deepEqual(cooldown.counts(),retryCounts);
  for(const settings of [{failSession:true},{storedDeadline:'123'},{storedDeadline:at+600001}]){
    const unknown=boot(settings);assert.equal(await unknown.receiver(await signed({nonce:'f'.repeat(32)})),false);
    assert.equal(unknown.sockets.length,0);assert.equal(unknown.counts().claims,0,'unknown cooldown must not consume or dispatch');
  }
  const revokedDuringClaim=boot({accept:{active:true,seen:new Set(),high:at},beforeClaim:async({accept})=>{accept.active=false;}});
  assert.equal(await revokedDuringClaim.receiver(await signed({nonce:'f'.repeat(32)})),false);assert.equal(revokedDuringClaim.sockets.length,0);
  const revokedAfterClaim=boot({accept:{active:true,seen:new Set(),high:at},hook:async({accept})=>{accept.active=false;}});
  const revokedNotice=await signed({nonce:'f'.repeat(32)});
  assert.equal(await revokedAfterClaim.receiver(revokedNotice),false);assert.equal(revokedAfterClaim.sockets.length,0);
  assert.equal(revokedAfterClaim.counts().claims,1,'revoked after durable claim cannot release nonce');
  const concurrentMalformed=boot({accept:{active:true,seen:new Set(),high:at}});
  const unrelatedSocket={closed:0,close(){this.closed++;},readyState:1};
  concurrentMalformed.box.getConfig=async()=>{concurrentMalformed.box.agentWs=unrelatedSocket;return {...config,relayUrl:'bad'};};
  assert.equal(await concurrentMalformed.receiver(await signed({nonce:'f'.repeat(32)})),false);assert.equal(unrelatedSocket.closed,0,'broker invalid-config race must not close an independent live connection');
  const ambiguous=boot({hook:async()=>{throw Error('Lost durable ACK');}});
  const lost=await signed({nonce:'1'.repeat(32)});assert.equal(await ambiguous.receiver(lost),false);assert.equal(ambiguous.sockets.length,0);
  const afterLost=boot();assert.equal(await afterLost.receiver(lost),false);assert.equal(afterLost.sockets.length,0);
  const stale=boot({hook:async({box,cfg})=>{cfg.pcCode='replacement';box.stopAgent();}});
  assert.equal(await stale.receiver(await signed({nonce:'2'.repeat(32)})),false);assert.equal(stale.sockets.length,0);
  // Changes persisted during the durable claim can precede their
  // storage.onChanged callback. Never reconnect the old configured scope.
  for(const patch of [{token:'replacement_room_token_1234567890'},{relayUrl:'https://other.example.test'},{pcCode:'replacement'},{agent:false}]){
    const consent={active:true,seen:new Set(),high:at};
    const changedWithoutEvent=boot({accept:consent,hook:async({cfg})=>Object.assign(cfg,patch)});
    const notice=await signed({nonce:'9'.repeat(32)});
    assert.equal(await changedWithoutEvent.receiver(notice),false);assert.equal(changedWithoutEvent.counts().claims,1);
    assert.equal(changedWithoutEvent.sockets.length,0);assert(consent.seen.has(notice.nonce),'committed nonce is not released on changed settings');
    const afterConfigRace=boot({accept:consent});assert.equal(await afterConfigRace.receiver(notice),false);assert.equal(afterConfigRace.sockets.length,0);
  }
  const expiry=boot({hook:async({setClock})=>setClock(at+120000)});assert.equal(await expiry.receiver(await signed({nonce:'3'.repeat(32)})),false);assert.equal(expiry.sockets.length,0);
  const rewind=boot({clockStart:at+10,hook:async({setClock})=>setClock(at+5)});assert.equal(await rewind.receiver(await signed({nonce:'4'.repeat(32)})),false);assert.equal(rewind.sockets.length,0);
  const competing=boot({accept:{active:true,seen:new Set(),high:at}});
  const concurrent=await Promise.all([competing.receiver(await signed({nonce:'5'.repeat(32)})),competing.receiver(await signed({nonce:'6'.repeat(32)}))]);
  assert.equal(concurrent.filter(Boolean).length,1);assert.equal(competing.sockets.length,1);
  // The staged composition may construct the existing receiver and actual
  // durable store, but there is still exactly one declaration and no caller
  // of the composition. No hosted/production activation is introduced.
  assert.equal(source.match(/createAgentBrokerReconnectReceiver\(/g).length,2,'receiver declaration and staged composition only');
  assert.equal(source.match(/createAgentWakeEnrollmentStore\(/g).length,2,'store declaration and staged composition only');
  assert.equal(source.match(/createQualifiedAgentWakeLocal\(/g).length,1,'no production invocation or activation path');
  const staged=boot();let installs=0,constructs=0,race=false;
  staged.box.createAgentWakeEnrollmentStore=()=>{constructs++;return {installVerified:async()=>{installs++;if(race)staged.cfg.token='changed';return true;},readCurrentEnrollment:async()=>null,claimDurably:async()=>false,revoke:async()=>true};};
  const defaultLocal=staged.box.createQualifiedAgentWakeLocal({enabled:false});assert.equal(await defaultLocal.installFromAuthenticatedRelay({binding}),false);assert.equal(constructs,0);
  const local=staged.box.createQualifiedAgentWakeLocal({enabled:true,verifyCurrentAuthority:async()=>true});
  assert.equal(await local.installFromAuthenticatedRelay({binding}),false);assert.equal(installs,0);
  const disconnectGuard={readyState:1,closed:0,close(){this.closed++;}};
  staged.box.agentWs=disconnectGuard;staged.box.agentAuthed=true;staged.box.agentScope=origin+'|'+room;
  assert.equal(await local.installFromAuthenticatedRelay({binding:'0'.repeat(64)}),false);assert.equal(installs,0);
  assert.equal(await local.installFromAuthenticatedRelay({binding}),true);assert.equal(installs,1);
  race=true;assert.equal(await local.installFromAuthenticatedRelay({binding}),false);assert.equal(installs,2);assert.equal(disconnectGuard.closed,0,'staged enrollment never detaches live session');
}
function calendarRoutineFixture(source){
  const start=source.indexOf('const CAL_TTL='),end=source.indexOf('async function saveCalendarTab(',start);
  assert(start>=0&&end>start);
  let now=1_800_000_000_000,fail=false;
  const frames=[],socket=()=>({readyState:1,send(raw){if(fail)throw Error('fixture send failed');frames.push(JSON.parse(raw));}});
  const first=socket(),tabs=new Map(),vm=require('node:vm');
  const sandbox=vm.createContext({Date:{now:()=>now},calendarTabs:tabs,calendarScope:'fixture',agentScope:'fixture',agentWs:first,
    agentAuthed:true,calendarOn:true,calendarCache:{at:now,items:[{key:'one',title:'Fixture',date:'2027-01-01',start:now,end:null,time:'12:00',allDay:false,seenAt:now}]}});
  vm.runInContext(source.slice(start,end),sandbox);
  const send=(routine=true)=>sandbox.publishCalendar(routine);
  send();send();assert.equal(frames.length,1);assert.equal(frames[0].status,'cached');
  now+=60000;send();assert.equal(frames.length,1);
  sandbox.publishCalendar();assert.equal(frames.length,2,'explicit publish is immediate');
  now+=5*60000-1;send();assert.equal(frames.length,2);
  now++;send();assert.equal(frames.length,3,'bounded retry');
  sandbox.calendarCache.at=now;send();assert.equal(frames.length,4,'timestamp change');
  sandbox.calendarCache.items[0].title='Changed';send();assert.equal(frames.length,5,'content change');
  sandbox.calendarCache.items[0].seenAt=now;tabs.set(1,{at:now,status:'ok',keys:['one']});
  send();assert.equal(frames.length,6);assert.equal(frames.at(-1).items[0].live,true);
  now+=180000;send();assert.equal(frames.length,7);assert.equal(frames.at(-1).status,'cached');assert.equal(frames.at(-1).items[0].live,false);
  sandbox.agentWs=socket();send();assert.equal(frames.length,8,'new socket');
  sandbox.calendarScope=sandbox.agentScope='new-fixture';send();assert.equal(frames.length,9,'new scope');
  sandbox.agentScope='mismatch';send();assert.equal(frames.length,9);sandbox.agentScope='new-fixture';
  sandbox.agentAuthed=false;send();assert.equal(frames.length,9);sandbox.agentAuthed=true;
  sandbox.calendarOn=false;send();send();assert.equal(frames.length,11);assert(frames.slice(-2).every(f=>f.status==='disabled'));
  sandbox.calendarOn=true;send();assert.equal(frames.length,12,'revocation cleared remembered frame');
  now-=1;send();assert.equal(frames.length,13,'wall clock rollback does not suppress');
  sandbox.calendarCache.items[0].title='Send unavailable';fail=true;send();assert.equal(frames.length,13);
  fail=false;send();assert.equal(frames.length,14,'failed send never remembered');
  sandbox.calendarCache=null;send();send();assert.equal(frames.length,15);assert.equal(frames.at(-1).status,'offline');
}
async function calendarTabRemovalFixture(source){
  const vm=require('node:vm');let listener,publishes=0,reconnects=0,queries=0,writes=[];
  const tabs=new Map([[2,{status:'ok'}]]);let openTabs=[{id:7}];
  const box=vm.createContext({calendarWork:Promise.resolve(),calendarTabs:tabs,publishCalendar:()=>{publishes++;},ensureAgent:async()=>{reconnects++;},siteMatches:()=>['https://music.youtube.com/*'],chrome:{tabs:{onRemoved:{addListener:fn=>{listener=fn;}},query:async()=>{queries++;return openTabs;}},storage:{local:{set:async data=>{writes.push(data);}}}}});
  const queue=source.indexOf('function calendarQueue(fn)'),queueEnd=source.indexOf('\n',queue),start=source.indexOf('chrome.tabs.onRemoved.addListener'),end=source.indexOf('chrome.tabs.onUpdated.addListener',start);
  assert(queue>=0&&queueEnd>queue&&start>=0&&end>start);
  vm.runInContext(source.slice(queue,queueEnd)+'\n'+source.slice(start,end),box);
  assert.equal(typeof listener,'function');await listener(7);assert.equal(publishes,0);assert.equal(reconnects,1);
  await listener(2);assert.equal(publishes,1);assert.equal(tabs.has(2),false);assert.equal(reconnects,2);
  await listener(2);assert.equal(publishes,1);assert.equal(reconnects,3);
  let release;const gate=new Promise(resolve=>{release=resolve;});const save=box.calendarQueue(async()=>{await gate;tabs.set(3,{status:'ok'});});
  const close=listener(3);assert.equal(publishes,1);release();await save;await close;assert.equal(publishes,2);assert.equal(tabs.has(3),false);
  openTabs=[];await listener(9);assert.equal(publishes,2);assert.equal(reconnects,5);assert.equal(queries,5);assert.equal(writes.length,1);assert.equal(writes[0].pcStatus.state,'no-tab');
}
(async()=>{
  for(const source of [src,fs.readFileSync(path.join(__dirname,'basic-extension/background.js'),'utf8')]){await agentRetryFixture(source);await agentSessionRestartFixture(source);await agentBrokerWakeFixture(source);calendarRoutineFixture(source);
    await calendarTabRemovalFixture(source);}

  const initial=await request('get');assert(initial.ok&&initial.settings.values.reloadShellAtStartup);assert(!JSON.stringify(initial).includes(token));
  assert((await request('set',{key:'calendar',value:true})).settings.values.calendar);
  assert(state.calendar&&state.remoteSettingsBackup.values.calendar===false);
  assert(!(await request('set',{key:'youtube',value:true})).ok&&!state.youtube);
  for(const key of ['agent','relayUrl','token','pcCode','remoteTabs','remoteBrowserTools','lock','allowHttp','__proto__'])assert(!(await request('set',{key,value:false})).ok);
  assert(!(await request('set',{key:'sound',value:'true'})).ok);
  assert((await request('restore')).ok&&!state.calendar);
  assert((await request('check')).ok);
  assert.equal(await request('get',{},false),undefined);
  state.remoteSettingsScope=origin+'|different';assert(!(await request('get')).ok);
  state.remoteSettingsScope=scope;state.remoteSettings=false;assert(!(await request('get')).ok);
  assert(calls.every(x=>Object.keys(x).every(k=>['calendar','youtube','sound','reloadShellAtStartup','remoteSettingsBackup'].includes(k))));
  console.log('PASS: scoped preference allowlist, local permission requirements, read-back, restore and credential exclusion');
})().catch(e=>{console.error(e);process.exitCode=1;});
