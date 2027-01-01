'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const http=require('node:http');
const {WebSocket,WebSocketServer}=require('ws');
const {createDegradedPlayback,command,stateOf}=require('./degraded-playback');
const TOKEN='fictional-room-token-01234567890',OTHER='fictional-other-token-01234567890';
const OWNER='synthetic-owner-code',PC='synthetic-pc-code';
const proof=(code,token,role,nonce)=>crypto.createHmac('sha256',code).update(token+'|'+role+'|'+nonce).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(messages,predicate){for(let i=0;i<100;i++){const found=messages.find(predicate);if(found)return found;await sleep(10);}throw Error('Expected message was not delivered');}
test('allowlist rejects all sensitive commands and validates bounded playback fields',()=>{
  for(const cmd of ['pc_files','calendar_get','password_vault_request','open_site','native_action','queue_clear','ops_cloud','play_video','save_playlist'])assert.equal(command({type:'cmd',cmd}),null);
  assert.equal(command({type:'cmd',cmd:'volume',value:101}),null);assert.equal(command({type:'cmd',cmd:'seek',value:-1}),null);
  assert.deepEqual(command({type:'cmd',cmd:'skip',value:15}),{type:'cmd',cmd:'skip',value:15});
  assert.equal(stateOf({art:'https://user:pass@example.com/image',title:'private live title'}).art,'');
});
test('ephemeral owner/PC real WebSockets require fresh independent challenges, isolate rooms, deny sensitive requests, and reconnect on recovery',async t=>{
  const gate=createDegradedPlayback({ownerCode:()=>OWNER,pcCode:()=>PC,
    proofOk:(code,token,role,nonce,value)=>{const want=Buffer.from(proof(code,token,role,nonce)),got=Buffer.from(value);return want.length===got.length&&crypto.timingSafeEqual(want,got);}});
  assert.equal(gate.canAccept(TOKEN,'native','fixture'),false);assert.equal(gate.canAccept(TOKEN,'agent','fixture'),false);
  assert.equal(createDegradedPlayback({ownerCode:()=>OWNER,pcCode:()=>OWNER,proofOk:()=>true}).enabled(),false);
  const server=http.createServer(),wss=new WebSocketServer({noServer:true});
  server.on('upgrade',(req,socket,head)=>{const u=new URL(req.url,'http://localhost'),role=u.searchParams.get('role'),token=u.searchParams.get('token');wss.handleUpgrade(req,socket,head,ws=>gate.attach(ws,{token,role,ip:'fixture'}));});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const clients=[];
  t.after(()=>{for(const s of clients)s.terminate();wss.close();server.close();});
  async function open(role,token=TOKEN){const s=new WebSocket('ws://127.0.0.1:'+server.address().port+'/?role='+role+'&token='+token),messages=[];clients.push(s);s.on('message',x=>messages.push(JSON.parse(String(x))));await new Promise((r,j)=>{s.once('open',r);s.once('error',j);});const challenge=await wait(messages,m=>m.type==='challenge');return {s,messages,nonce:challenge.nonce};}
  function auth(c,role,codec,token=TOKEN){c.s.send(JSON.stringify({type:'auth',proof:proof(codec,token,role,c.nonce)}));}
  const pc=await open('pc'),phone=await open('phone'),bad=await open('phone');
  // Before authentication no state or privileged action is accepted.
  phone.s.send(JSON.stringify({type:'cmd',cmd:'play'}));auth(pc,'pc',PC);auth(phone,'phone',OWNER);auth(bad,'phone',PC);
  await wait(pc.messages,m=>m.type==='authed');const authMsg=await wait(phone.messages,m=>m.type==='authed');assert.equal(authMsg.degraded,true);assert.equal(authMsg.calendar,false);
  await new Promise(r=>{if(bad.s.readyState===3)r();else bad.s.once('close',code=>{assert.equal(code,4003);r();});});assert.equal(bad.messages.some(m=>m.type==='state'),false);
  const other=await open('phone',OTHER);auth(other,'phone',OWNER,OTHER);await wait(other.messages,m=>m.type==='authed');
  pc.s.send(JSON.stringify({type:'state',state:{title:'live fixture',playing:true,volume:42}}));await wait(phone.messages,m=>m.type==='state'&&m.state.title==='live fixture');
  assert.equal(other.messages.some(m=>m.type==='state'),false);
  const send=(c,cmd,value,request)=>c.s.send(JSON.stringify({type:'cmd',cmd,value,receipt:request,expiresAt:Date.now()+10000}));
  send(phone,'pc_files',{action:'list'},'forbidden');await wait(phone.messages,m=>m.request==='forbidden'&&m.status==='not_sent');
  send(phone,'volume',999,'invalid');await wait(phone.messages,m=>m.request==='invalid'&&m.status==='not_sent');
  send(other,'play',null,'wrong-room');await wait(other.messages,m=>m.request==='wrong-room'&&m.status==='not_sent');
  send(phone,'volume',42,'good');const forwarded=await wait(pc.messages,m=>m.type==='cmd'&&m.cmd==='volume');assert.equal(forwarded.value,42);
  pc.s.send(JSON.stringify({type:'command_receipt',id:forwarded.receipt,expired:false}));await wait(phone.messages,m=>m.request==='good'&&m.status==='received');
  send(phone,'volume',42,'good');await wait(phone.messages,m=>m.request==='good'&&m.status==='unknown');assert.equal(pc.messages.filter(m=>m.type==='cmd'&&m.cmd==='volume').length,1);
  assert(!pc.messages.some(m=>m.cmd==='pc_files'||m.cmd==='play'||m.value===999));
  const replay=await open('phone');replay.s.send(JSON.stringify({type:'auth',proof:proof(OWNER,TOKEN,'phone',phone.nonce)}));
  await new Promise(r=>{if(replay.s.readyState===3)r();else replay.s.once('close',code=>{assert.equal(code,4003);r();});});assert(!replay.messages.some(m=>m.type==='authed'));
  const closed=Promise.all([pc,phone,other].map(c=>new Promise(r=>c.s.once('close',code=>{assert.equal(code,1012);r();}))));
  gate.closeAll();await closed;assert.equal(gate.canAccept(TOKEN,'pc','fixture'),false);
});

test('protected diagnostic is authenticated same-room socket status only and never initializes or forwards',async t=>{
  let activity=0;
  const gate=createDegradedPlayback({ownerCode:()=>OWNER,pcCode:()=>PC,onActivity:()=>activity++,
    proofOk:(code,token,role,nonce,value)=>proof(code,token,role,nonce)===value});
  const server=http.createServer(),wss=new WebSocketServer({noServer:true});
  server.on('upgrade',(req,socket,head)=>{const u=new URL(req.url,'http://localhost');wss.handleUpgrade(req,socket,head,ws=>gate.attach(ws,{token:u.searchParams.get('token'),role:u.searchParams.get('role'),ip:'fixture'}));});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const clients=[];
  t.after(()=>{for(const s of clients)s.terminate();wss.close();server.close();});
  async function open(role,token=TOKEN){const s=new WebSocket('ws://127.0.0.1:'+server.address().port+'/?role='+role+'&token='+token),messages=[];clients.push(s);s.on('message',x=>messages.push(JSON.parse(String(x))));await new Promise((r,j)=>{s.once('open',r);s.once('error',j);});const challenge=await wait(messages,m=>m.type==='challenge');return {s,messages,nonce:challenge.nonce,role,token};}
  const auth=async c=>{c.s.send(JSON.stringify({type:'auth',proof:proof(c.role==='pc'?PC:OWNER,c.token,c.role,c.nonce)}));await wait(c.messages,m=>m.type==='authed');};
  const diag=(request,extra={})=>({type:'cmd',cmd:'connection_check',value:{request},expiresAt:Date.now()+10000,...extra});
  const send=(c,m)=>c.s.send(JSON.stringify(m));
  const pc=await open('pc'),phone=await open('phone'),other=await open('phone',OTHER);
  send(phone,diag('unauth'));await auth(pc);await auth(phone);await auth(other);
  await wait(pc.messages,m=>m.cmd==='get_state');await wait(phone.messages,m=>m.type==='pc_status'&&m.online===true);await wait(other.messages,m=>m.type==='pc_status');
  assert(!phone.messages.some(m=>m.type==='connection_check'));
  const before=activity,pcBefore=pc.messages.length;
  send(phone,diag('local'));
  assert.deepEqual(await wait(phone.messages,m=>m.type==='connection_check'&&m.request==='local'),{type:'connection_check',request:'local',stage:'protected_snapshot',pc:true});
  send(other,diag('other'));
  assert.deepEqual(await wait(other.messages,m=>m.type==='connection_check'&&m.request==='other'),{type:'connection_check',request:'other',stage:'protected_snapshot',pc:false});
  const malformed=[diag('receipt',{receipt:'extra'}),diag('late',{expiresAt:Date.now()-10}),
    diag('extra',{value:{request:'extra',private:true}}),diag('bad/request'),diag('outer',{other:1})];
  for(const m of malformed)send(phone,m);
  await sleep(100);
  assert.equal(activity,before,'diagnostics do not schedule initialization or relay activity');
  assert.equal(pc.messages.length,pcBefore,'diagnostics never probe or forward to a PC');
  assert.deepEqual(phone.messages.filter(m=>m.type==='connection_check').map(m=>m.request),['local']);
  assert.deepEqual(other.messages.filter(m=>m.type==='connection_check').map(m=>m.request),['other']);
});

test('new protected owner never receives cached state, requests current PC at most once per two seconds and only receives fresh reports',async t=>{
  let clock=Date.now();
  const gate=createDegradedPlayback({ownerCode:()=>OWNER,pcCode:()=>PC,now:()=>clock,
    proofOk:(code,token,role,nonce,value)=>proof(code,token,role,nonce)===value});
  const server=http.createServer(),wss=new WebSocketServer({noServer:true});
  server.on('upgrade',(req,socket,head)=>{const u=new URL(req.url,'http://localhost');wss.handleUpgrade(req,socket,head,ws=>gate.attach(ws,{token:u.searchParams.get('token'),role:u.searchParams.get('role'),ip:'fixture'}));});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const clients=[];
  t.after(()=>{for(const s of clients)s.terminate();wss.close();server.close();});
  async function open(role,token=TOKEN){
    const s=new WebSocket('ws://127.0.0.1:'+server.address().port+'/?role='+role+'&token='+token),messages=[];
    clients.push(s);s.on('message',x=>messages.push(JSON.parse(String(x))));
    await new Promise((r,j)=>{s.once('open',r);s.once('error',j);});
    const challenge=await wait(messages,m=>m.type==='challenge');
    return {s,messages,nonce:challenge.nonce,role,token};
  }
  async function login(c){
    c.s.send(JSON.stringify({type:'auth',proof:proof(c.role==='pc'?PC:OWNER,c.token,c.role,c.nonce)}));
    await wait(c.messages,m=>m.type==='authed');
  }
  const pc=await open('pc');await login(pc);
  const probes=()=>pc.messages.filter(m=>m.type==='cmd'&&m.cmd==='get_state').length;
  await wait(pc.messages,m=>m.cmd==='get_state');
  const first=await open('phone');await login(first);
  pc.s.send(JSON.stringify({type:'state',state:{title:'old observation',position:2,playing:true}}));
  await wait(first.messages,m=>m.type==='state'&&m.state.title==='old observation');
  const second=await open('phone');await login(second);
  await wait(second.messages,m=>m.type==='pc_status');
  await sleep(50);
  assert.equal(probes(),1,'nearby reconnects share initial probe');
  assert(!second.messages.some(m=>m.type==='state'),'no cached report even within probe window');
  clock+=60000;
  const third=await open('phone');await login(third);
  await wait(third.messages,m=>m.type==='pc_status');
  for(let i=0;i<50&&probes()<2;i++)await sleep(10);
  assert.equal(probes(),2,'later genuine owner connection asks same-room PC for current state');
  assert(!third.messages.some(m=>m.type==='state'),'an old report is never treated as current');
  const other=await open('phone',OTHER);await login(other);
  await wait(other.messages,m=>m.type==='pc_status');
  assert.equal(other.messages.find(m=>m.type==='pc_status').online,false);
  const unauth=await open('phone');
  unauth.s.send(JSON.stringify({type:'cmd',cmd:'get_state'}));
  await sleep(50);
  assert.equal(probes(),2,'different room and unauthenticated sockets cannot request this PC');
  assert(!unauth.messages.some(m=>m.type==='state'));
  pc.s.send(JSON.stringify({type:'state',state:{title:'new observation',position:9,playing:false}}));
  for(const phone of [first,second,third])await wait(phone.messages,m=>m.type==='state'&&m.state.title==='new observation');
  assert.deepEqual(second.messages.filter(m=>m.type==='state').map(m=>m.state.title),['new observation']);
  assert.deepEqual(third.messages.filter(m=>m.type==='state').map(m=>m.state.title),['new observation']);
  assert(!other.messages.some(m=>m.type==='state'));
});

test('protected search requires current authenticated owner and capable PC, binds nonce and query, strips metadata and never broadcasts',async t=>{
  let clock=Date.now(),activity=0;
  const gate=createDegradedPlayback({ownerCode:()=>OWNER,pcCode:()=>PC,now:()=>clock,onActivity:()=>activity++,
    proofOk:(code,token,role,nonce,value)=>proof(code,token,role,nonce)===value});
  const server=http.createServer(),wss=new WebSocketServer({noServer:true});
  server.on('upgrade',(req,socket,head)=>{const u=new URL(req.url,'http://localhost');wss.handleUpgrade(req,socket,head,ws=>gate.attach(ws,{token:u.searchParams.get('token'),role:u.searchParams.get('role'),ip:'fixture'}));});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const clients=[];
  t.after(()=>{gate.closeAll();for(const s of clients)s.terminate();wss.close();server.close();});
  async function open(role,token=TOKEN){
    const s=new WebSocket('ws://127.0.0.1:'+server.address().port+'/?role='+role+'&token='+token),messages=[];
    clients.push(s);s.on('message',x=>messages.push(JSON.parse(String(x))));await new Promise((r,j)=>{s.once('open',r);s.once('error',j);});
    const challenge=await wait(messages,m=>m.type==='challenge');return {s,messages,nonce:challenge.nonce,role,token};
  }
  const send=(c,m)=>c.s.send(JSON.stringify(m));
  async function login(c){send(c,{type:'auth',proof:proof(c.role==='pc'?PC:OWNER,c.token,c.role,c.nonce)});await wait(c.messages,m=>m.type==='authed');}
  const pc=await open('pc'),one=await open('phone'),two=await open('phone'),other=await open('phone',OTHER);
  const request=(id,q='fictional song')=>({type:'protected_search_request',request:id.repeat(32),query:q,expiresAt:clock+20000});
  send(one,request('0'));await login(pc);await login(one);await login(two);await login(other);
  await wait(one.messages,m=>m.type==='pc_status');assert(!one.messages.some(m=>m.type==='protected_search_result'));
  send(one,request('1'));assert.equal((await wait(one.messages,m=>m.request==='1'.repeat(32))).ok,false);
  assert(!pc.messages.some(m=>m.type==='protected_search_request'));
  send(pc,{type:'protected_search_capability',available:true});await wait(one.messages,m=>m.type==='pc_status'&&m.protectedSearch===true);
  const before=activity;
  send(other,request('2'));assert.equal((await wait(other.messages,m=>m.request==='2'.repeat(32))).ok,false);
  send(one,request('3'));const forwarded=await wait(pc.messages,m=>m.type==='protected_search_request');
  assert.match(forwarded.id,/^[a-f0-9]{32}$/);assert.notEqual(forwarded.id,'3'.repeat(32));assert.equal(forwarded.query,'fictional song');
  send(two,request('4'));assert.equal((await wait(two.messages,m=>m.request==='4'.repeat(32))).ok,false);
  const result={type:'protected_search_result',id:forwarded.id,query:forwarded.query,ok:true,results:[
    {videoId:'ABCDEFGHIJK',title:' Synthetic title ',subtitle:'Artist',thumb:'https://private.invalid',owner:'private'},
    {videoId:'ABCDEFGHIJK',title:'Duplicate',subtitle:''}, {videoId:'invalid',title:'Malformed',subtitle:''}]};
  send(pc,{...result,query:'wrong query'});send(pc,{...result,id:'a'.repeat(32)});
  send(pc,{type:'results',query:forwarded.query,results:[{title:'legacy broadcast must not leak'}]});
  await sleep(30);assert(!one.messages.some(m=>m.request==='3'.repeat(32)));
  // Legacy packet is still denied; it may count as ordinary legacy activity,
  // but the dedicated protocol itself never calls activity or DB startup.
  const afterLegacy=activity;
  send(pc,result);assert.deepEqual(await wait(one.messages,m=>m.request==='3'.repeat(32)),{
    type:'protected_search_result',request:'3'.repeat(32),query:'fictional song',ok:true,results:[{title:'Synthetic title',subtitle:'Artist'}]});
  send(pc,result);send(one,request('3'));await sleep(30);
  assert.equal(one.messages.filter(m=>m.request==='3'.repeat(32)).length,1);
  assert(!two.messages.some(m=>m.request==='3'.repeat(32)||JSON.stringify(m).includes('Synthetic title')));
  assert(!other.messages.some(m=>m.request==='3'.repeat(32)||JSON.stringify(m).includes('Synthetic title')));
  assert.equal(activity,afterLegacy);assert.equal(afterLegacy,before+1);
  clock+=3000;send(one,request('5'));let next;
  for(let i=0;i<100;i++){next=pc.messages.filter(m=>m.type==='protected_search_request').at(-1);if(next?.id!==forwarded.id)break;await sleep(10);}
  assert(next&&next.id!==forwarded.id);
  clock+=21000;send(pc,{...result,id:next.id,query:next.query});assert.equal((await wait(one.messages,m=>m.request==='5'.repeat(32))).ok,false);
  assert.equal(pc.messages.filter(m=>m.type==='protected_search_request').length,2);
});

test('selected protected song is an opaque one-shot capability scoped to requesting owner and current music PC',async t=>{
  let clock=Date.now();
  const gate=createDegradedPlayback({ownerCode:()=>OWNER,pcCode:()=>PC,now:()=>clock,
    proofOk:(code,token,role,nonce,value)=>proof(code,token,role,nonce)===value});
  const server=http.createServer(),wss=new WebSocketServer({noServer:true});
  server.on('upgrade',(req,socket,head)=>{const u=new URL(req.url,'http://localhost');wss.handleUpgrade(req,socket,head,ws=>gate.attach(ws,{token:u.searchParams.get('token'),role:u.searchParams.get('role'),ip:'fixture'}));});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const clients=[];
  t.after(()=>{gate.closeAll();for(const s of clients)s.terminate();wss.close();server.close();});
  async function open(role,token=TOKEN){
    const s=new WebSocket('ws://127.0.0.1:'+server.address().port+'/?role='+role+'&token='+token),messages=[];
    clients.push(s);s.on('message',x=>messages.push(JSON.parse(String(x))));await new Promise((r,j)=>{s.once('open',r);s.once('error',j);});
    const challenge=await wait(messages,m=>m.type==='challenge');return {s,messages,nonce:challenge.nonce,role,token};
  }
  const send=(c,m)=>c.s.send(JSON.stringify(m));
  async function login(c){send(c,{type:'auth',proof:proof(c.role==='pc'?PC:OWNER,c.token,c.role,c.nonce)});await wait(c.messages,m=>m.type==='authed');}
  const pc=await open('pc'),one=await open('phone'),two=await open('phone'),other=await open('phone',OTHER);
  for(const c of [pc,one,two,other])await login(c);
  send(pc,{type:'protected_search_capability',available:true});send(pc,{type:'protected_search_play_capability',available:true});
  await wait(one.messages,m=>m.type==='pc_status'&&m.protectedSearchPlay===true);
  async function query(request){
    const count=pc.messages.filter(m=>m.type==='protected_search_request').length;
    send(one,{type:'protected_search_request',request,query:'fixture song',expiresAt:clock+20000});
    for(let i=0;i<100&&pc.messages.filter(m=>m.type==='protected_search_request').length===count;i++)await sleep(10);
    const p=pc.messages.filter(m=>m.type==='protected_search_request').at(-1);
    send(pc,{type:'protected_search_result',id:p.id,query:p.query,ok:true,results:[{videoId:'ABCDEFGHIJK',title:'one',subtitle:''},{videoId:'12345678901',title:'two',subtitle:''}]});
    return wait(one.messages,m=>m.type==='protected_search_result'&&m.request===request);
  }
  const result=await query('1'.repeat(32));const selector=result.results[0].selector;
  assert.match(selector,/^[a-f0-9]{32}$/);assert(!JSON.stringify(result).includes('ABCDEFGHIJK'));
  const select=(id,sel=selector,request=result.request)=>({type:'protected_search_play',request,selector:sel,selectionId:id.repeat(32),expiresAt:clock+10000});
  const plays=()=>pc.messages.filter(m=>m.type==='protected_search_play');
  send(two,select('2'));send(other,select('3'));send(one,select('4','f'.repeat(32)));
  for(const [c,k] of [[two,'2'],[other,'3'],[one,'4']])assert.equal((await wait(c.messages,m=>m.selectionId===k.repeat(32))).status,'not_sent');
  assert.equal(plays().length,0);
  send(one,{...select('5'),videoId:'12345678901'});await sleep(20);assert.equal(plays().length,0);
  send(one,select('6'));const play=await wait(pc.messages,m=>m.type==='protected_search_play');
  assert.equal(play.videoId,'ABCDEFGHIJK');assert.match(play.id,/^[a-f0-9]{32}$/);assert.notEqual(play.id,'6'.repeat(32));
  send(one,select('6'));send(one,select('7',result.results[1].selector));
  assert.equal((await wait(one.messages,m=>m.selectionId==='7'.repeat(32))).status,'not_sent');
  assert(!one.messages.some(m=>m.selectionId==='6'.repeat(32)),'replayed ID never creates false not_sent');
  send(pc,{type:'protected_search_play_result',id:play.id,videoId:'12345678901',observed:true});await sleep(20);
  assert(!one.messages.some(m=>m.selectionId==='6'.repeat(32)));
  send(pc,{type:'protected_search_play_result',id:play.id,videoId:play.videoId,observed:true});
  assert.deepEqual(await wait(one.messages,m=>m.selectionId==='6'.repeat(32)),{type:'protected_search_play_result',request:result.request,selectionId:'6'.repeat(32),status:'unconfirmed',peerReported:true});
  assert.equal(plays().length,1);assert(!two.messages.some(m=>m.selectionId==='6'.repeat(32)));
  clock+=3000;const expired=await query('8'.repeat(32));clock+=31000;send(one,select('9',expired.results[0].selector,expired.request));
  assert.equal((await wait(one.messages,m=>m.selectionId==='9'.repeat(32))).status,'not_sent');assert.equal(plays().length,1);
  const old=await query('a'.repeat(32)),beforeRevoke=one.messages.length;send(pc,{type:'protected_search_play_capability',available:false});for(let i=0;i<100&&!one.messages.slice(beforeRevoke).some(m=>m.type==='pc_status'&&m.protectedSearchPlay===false&&m.protectedSearch===true);i++)await sleep(10);assert(one.messages.slice(beforeRevoke).some(m=>m.type==='pc_status'&&m.protectedSearchPlay===false&&m.protectedSearch===true));
  send(one,select('b',old.results[0].selector,old.request));assert.equal((await wait(one.messages,m=>m.selectionId==='b'.repeat(32))).status,'not_sent');
  clock+=3000;const readOnly=await query('c'.repeat(32));assert(!Object.hasOwn(readOnly.results[0],'selector'));assert.equal(plays().length,1);
});
