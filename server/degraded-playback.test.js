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
