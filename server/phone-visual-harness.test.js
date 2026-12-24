'use strict';
// Synthetic test of the actual visual harness's CDP transport. No browser or
// production service is required; the full Chromium suite remains independent.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {EventEmitter}=require('node:events');
const vm=require('node:vm');
const source=readFileSync(join(__dirname,'phone-visual.test.js'),'utf8');
const start=source.indexOf('async function connect(){'),end=source.indexOf('const rawPhone=',start);
assert(start>=0&&end>start,'Visual CDP transport source must exist');

class FixtureSocket extends EventEmitter{
  static OPEN=1;
  readyState=0;
  constructor(){super();queueMicrotask(()=>{this.readyState=1;this.emit('open');});}
  send(raw,callback){
    const request=JSON.parse(raw);
    if(request.method==='send_failure'){callback(Error('synthetic send failure'));return;}
    callback();
    if(request.method==='no_reply')return;
    if(request.method==='socket_error'){queueMicrotask(()=>this.emit('error',Error('synthetic socket error')));return;}
    if(request.method==='socket_close'){queueMicrotask(()=>this.terminate());return;}
    if(request.method==='invalid_message'){queueMicrotask(()=>this.emit('message','not JSON'));return;}
    queueMicrotask(()=>this.emit('message',JSON.stringify({id:request.id,result:{method:request.method}})));
  }
  terminate(){if(this.readyState===3)return;this.readyState=3;this.emit('close',1000);}
}
function fixture(){
  const connect=vm.runInNewContext(source.slice(start,end)+'\nconnect',{
    assert,fs:{readFileSync:()=> '12345\n'},path:require('node:path'),profile:'/synthetic',
    chromeStartError:null,chromeErrors:'',hasExited:()=>false,activeStep:'fixture startup',
    fetch:async()=>({ok:true,json:async()=>[{type:'page',webSocketDebuggerUrl:'ws://fixture.invalid'}]}),
    AbortSignal,WebSocket:FixtureSocket,setTimeout,clearTimeout,delay:ms=>new Promise(r=>setTimeout(r,ms)),
    CDP_TIMEOUT:30,CDP_AWAIT_PROMISE_TIMEOUT:240
  });
  return connect();
}
(async()=>{
  const transport=await fixture();
  assert.equal((await transport.send('fixture_ok')).method,'fixture_ok');
  await assert.rejects(transport.send('no_reply',{},5),/no_reply: timed out after 5ms/);
  assert.equal((await transport.send('after_timeout')).method,'after_timeout');
  await assert.rejects(transport.send('send_failure'),/send_failure: synthetic send failure/);
  const pending=transport.send('no_reply',{},1000);
  transport.socket.terminate();
  await assert.rejects(pending,/no_reply: DevTools WebSocket closed/);
  await assert.rejects(transport.send('after_close'),/DevTools WebSocket not open/);
  const errored=await fixture();
  await assert.rejects(errored.send('socket_error'),/socket_error: DevTools WebSocket error/);
  errored.socket.terminate();
  const malformed=await fixture();
  await assert.rejects(malformed.send('invalid_message'),/invalid_message: Invalid DevTools message/);
  assert.equal(malformed.socket.readyState,3);
  console.log('PASS: bounded visual CDP transport replies, deadlines, send failure, socket errors, close and malformed message');
})().catch(error=>{console.error(error);process.exitCode=1;});
