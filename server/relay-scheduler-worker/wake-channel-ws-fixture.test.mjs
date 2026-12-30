// Synthetic local Workerd hibernating WebSocket fixture; no hosted bindings.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import WebSocket from 'ws';
import {grantPayload,possessionPayload,controlPayload} from './wake-channel-fixture.mjs';
import defaultWorker from './wake-channel-ws-fixture.mjs';
const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const hex=n=>n.toString(16).padStart(32,'0');
const key=()=>{const k=generateKeyPairSync('ed25519');return {...k,raw:k.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')};};
const sig=(k,p)=>sign(null,p,k.privateKey).toString('hex');
const ENTRY=`import {WakeFixtureSockets} from './wake-channel-ws-fixture.mjs';
export class Harness {
  constructor(ctx,env){this.ctx=ctx;this.boot=crypto.randomUUID();this.transport=new WakeFixtureSockets(ctx,{scope:env.SCOPE,relayPublicKey:env.KEY});}
  async fetch(req){
    const path=new URL(req.url).pathname;
    if(path==='/init')return new Response(null,{status:this.transport.initializeFixture()?201:409});
    if(path==='/inspect')return Response.json({boot:this.boot,count:this.ctx.getWebSockets().length,states:this.ctx.getWebSockets().map(s=>s.readyState)});
    if(path==='/corrupt'){for(const s of this.ctx.getWebSockets())s.serializeAttachment({v:99});return new Response(null,{status:204});}
    const b=path==='/attach'&&req.headers.get('Upgrade')==='websocket'?JSON.parse(atob(req.headers.get('x-fixture-attach'))):await req.json();
    if(path==='/challenge')return Response.json(await this.transport.challenge(b.grant,b.signature));
    if(path==='/attach'){
      const r=await this.transport.attach(b);
      if(r.status==='attached')return new Response(null,{status:101,webSocket:r.socket});
      return Response.json(r);
    }
    if(path==='/control')return Response.json(await this.transport.control(b.control,b.signature));
    return new Response(null,{status:404});
  }
  webSocketMessage(s,m){this.transport.webSocketMessage(s,m);}
  webSocketClose(s,c,r,w){this.transport.webSocketClose(s,c,r,w);}
  webSocketError(s,e){this.transport.webSocketError(s,e);}
}
export default {async fetch(req,env){
  // Ephemeral local-only test driver. The real module's default route is 404.
  if(!['fixture.invalid','127.0.0.1','localhost'].includes(new URL(req.url).hostname))return new Response(null,{status:404});
  return env.WAKE.get(env.WAKE.idFromName('local-socket')).fetch(req);
}};`;
test('actual Workerd hibernation API sockets revalidate attachments and durable replay/revocation', {timeout:100000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ytmr-wake-ws-')),relay=key(),device=key(),other=key(),scope=hex(1),instance=hex(2);
  let mf,n=100;
  const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-wake-ws-local-fixture',modulesRoot:server,
    modules:[{type:'ESModule',path:join(here,'wake-ws-local-entry.mjs'),contents:ENTRY},...['wake-channel-ws-fixture.mjs','wake-channel-do-fixture.mjs','wake-channel-fixture.mjs'].map(f=>({type:'ESModule',path:join(here,f)}))],
    compatibilityDate:'2026-12-25',durableObjects:{WAKE:{className:'Harness',useSQLite:true}},resourcePersistencePath:dir,bindings:{SCOPE:scope,KEY:relay.raw},telemetry:{enabled:false}}));
  const call=(p,b={})=>mf.dispatchFetch('https://fixture.invalid'+p,{method:'POST',body:JSON.stringify(b),headers:{'Content-Type':'application/json'}});
  const json=async(p,b={})=>{const r=await call(p,b);assert.equal(r.status,200);return r.json();};
  const grant=(generation=1)=>({scope,instance,role:'native',publicKey:device.raw,issuedAt:Date.now()-1000,expiresAt:Date.now()+600000,grantId:hex(10+generation),generation});
  const challenge=async g=>(await json('/challenge',{grant:g,signature:sig(relay,grantPayload(g))})).challenge;
  const attachment=async(g,signer=device)=>{const c=await challenge(g);return {v:1,grant:g,signature:sig(relay,grantPayload(g)),challenge:c,proof:sig(signer,possessionPayload(g,c))};};
  const control=(generation=1,action='wake')=>({scope,instance,role:'native',action,nonce:hex(++n),issuedAt:Date.now()-1000,expiresAt:Date.now()+60000,generation});
  const send=(c,signer=relay)=>json('/control',{control:c,signature:sig(signer,controlPayload(c))});
  const sockets=[];
  async function connect(a){
    const url=new URL('/attach',await mf.ready);url.protocol='ws:';
    const ws=new WebSocket(url,{headers:{'x-fixture-attach':Buffer.from(JSON.stringify(a)).toString('base64')}});
    const messages=[],closed=[];ws.on('message',data=>messages.push(JSON.parse(data.toString())));ws.on('close',code=>closed.push(code));
    await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
    const result={ws,messages,closed};sockets.push(result);return result;
  }
  async function waitFor(check){for(let i=0;i<100&&!check();i++)await new Promise(r=>setTimeout(r,20));assert(check());}
  try{
    assert.equal((await defaultWorker.fetch(new Request('https://fixture.invalid/attach'))).status,404);
    mf=start();assert.equal((await call('/init')).status,201);
    const g=grant(),wrong=await attachment(g,other);
    assert.equal((await (await call('/attach',wrong)).json()).status,'denied');
    assert.equal((await (await call('/attach',{...wrong,proof:sig(device,possessionPayload(g,wrong.challenge))})).json()).status,'denied');
    const original=await attachment(g),different={...g,grantId:hex(999)};
    const mismatch={...original,grant:different,signature:sig(relay,grantPayload(different)),proof:sig(device,possessionPayload(different,original.challenge))};
    assert.equal((await (await call('/attach',mismatch)).json()).status,'denied');
    assert.equal((await (await call('/attach',original)).json()).status,'denied','a valid alternate grant cannot reuse the original consumed challenge');
    const a=await attachment(g),one=await connect(a);
    const initial=await json('/inspect');assert.equal(initial.count,1);
    const w=control();assert.equal((await send(w,other)).status,'denied');
    assert.equal((await send(w)).status,'notice_sent');
    await waitFor(()=>one.messages.length===1);assert.deepEqual(one.messages,[{kind:'reconnect',nonce:w.nonce,generation:1,expiresAt:w.expiresAt}]);
    assert.equal((await send(w)).status,'replay');
    const two=await connect(await attachment(g));await waitFor(()=>one.ws.readyState!==WebSocket.OPEN);assert.equal((await json("/inspect")).count,1);
    const w2=control();assert.equal((await send(w2)).status,'notice_sent');await waitFor(()=>two.messages.length===1);assert.equal(one.messages.length,1);
    const beforeIdle=await json('/inspect');
    // No traffic or inspecting while waiting; a changed constructor marker
    // proves actual local object eviction/rehydration, not simulated state.
    await new Promise(r=>setTimeout(r,35000));
    const afterIdle=await json('/inspect');
    assert.equal(afterIdle.count,1);
    assert.notEqual(afterIdle.boot,beforeIdle.boot,'actual object constructor must be recreated after idle while socket survives');
    t.diagnostic('Local constructor re-created after idle; real socket survived');
    const wakeAfterIdle=control();assert.equal((await send(wakeAfterIdle)).status,'notice_sent');await waitFor(()=>two.messages.length===2);
    assert.equal((await send(wakeAfterIdle)).status,'replay');

    assert.equal((await call('/corrupt')).status,204);
    const corrupt=control();assert.equal((await send(corrupt)).status,'offline');await waitFor(()=>two.ws.readyState!==WebSocket.OPEN);
    assert.equal((await send(corrupt)).status,'replay');
    const three=await connect(await attachment(g));
    three.ws.send('arbitrary command');await waitFor(()=>three.ws.readyState!==WebSocket.OPEN);
    const four=await connect(await attachment(g));
    const revoke=control(1,'revoke');assert.equal((await send(revoke)).status,'revoked');await waitFor(()=>four.ws.readyState!==WebSocket.OPEN);
    assert.equal((await send(revoke)).status,'replay');
    assert.equal((await (await call('/attach',await attachment(g))).json()).status,'denied');
    const g2=grant(2);await connect(await attachment(g2));
    const w3=control(2);assert.equal((await send(w3)).status,'notice_sent');
    await mf.dispose();mf=start();
    assert.equal((await json('/inspect')).count,0,'process recreation cannot resurrect actual connections');
    assert.equal((await send(w3)).status,'replay');
    assert.equal((await send(control(2))).status,'offline');
    assert.equal((await (await call('/attach',await attachment(g))).json()).status,'denied');
    const five=await connect(await attachment(g2)),w4=control(2);assert.equal((await send(w4)).status,'notice_sent');await waitFor(()=>five.messages.length===1);
    const short={...grant(3),expiresAt:Date.now()+2500};
    const expiring=await connect(await attachment(short));await waitFor(()=>five.ws.readyState!==WebSocket.OPEN);
    await new Promise(r=>setTimeout(r,2700));
    const expired=control(3);assert.equal((await send(expired)).status,'expired');
    await waitFor(()=>expiring.ws.readyState!==WebSocket.OPEN);assert.deepEqual(expiring.messages,[]);
    assert.equal((await send(expired)).status,'replay');
  }finally{for(const {ws} of sockets)try{ws.close();}catch{}await mf?.dispose();await rm(dir,{recursive:true,force:true});}
});
