// Local-only hibernating transport fixture. Never imported by deployed Worker.
import {WakeFixture,grantPayload,possessionPayload,controlPayload} from './wake-channel-fixture.mjs';
import {createWakeFixtureSqlStore} from './wake-channel-do-fixture.mjs';
const HEX=/^[a-f0-9]{32}$/, KEY=/^[a-f0-9]{64}$/, SIG=/^[a-f0-9]{128}$/;
const hex=(s,p)=>typeof s==='string'&&p.test(s);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const time=x=>Number.isSafeInteger(x)&&x>=0;
const unhex=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
async function verify(key,signature,payload){
  if(!hex(key,KEY)||!hex(signature,SIG))return false;
  try{return await crypto.subtle.verify('Ed25519',await crypto.subtle.importKey('raw',unhex(key),'Ed25519',false,['verify']),unhex(signature),payload);}catch{return false;}
}
function grantValid(g,scope,now){
  return exact(g,['scope','instance','role','publicKey','issuedAt','expiresAt','grantId','generation'])&&g.scope===scope&&hex(g.instance,HEX)&&
    ['native','agent'].includes(g.role)&&hex(g.publicKey,KEY)&&hex(g.grantId,HEX)&&time(g.generation)&&g.generation>0&&
    time(g.issuedAt)&&time(g.expiresAt)&&g.issuedAt<=now&&g.expiresAt>now&&g.expiresAt-g.issuedAt<=86400000;
}
function close(socket){try{socket.close(1008,'fixture denied');}catch{}}
function equal(a,b){return JSON.stringify(a)===JSON.stringify(b);}

/** A DO-local fixture; no network fetches, no real clients, no command route.
 * The only outgoing frame is the existing reconnect notice after the durable
 * nonce is committed. Attachments are not authorization: each use independently
 * revalidates the signed grant, possession and exact persisted lease.
 */
export class WakeFixtureSockets {
  constructor(ctx,{scope,relayPublicKey,clock=Date.now}){
    this.ctx=ctx;this.scope=scope;this.relayPublicKey=relayPublicKey;this.clock=clock;
    this.store=createWakeFixtureSqlStore(ctx,{scope,relayPublicKey,clock});
    this.protocol=new WakeFixture({scope,relayPublicKey,store:this.store,clock});
    this.tail=Promise.resolve();
  }
  serial(work){const run=this.tail.then(work,work);this.tail=run.catch(()=>{});return run;}
  initializeFixture(){return this.store.initializeFixture();}
  challenge(grant,signature){return this.serial(()=>this.protocol.challenge(grant,signature));}
  async verifyAttachment(a){
    const now=this.clock();
    if(!exact(a,['v','grant','signature','challenge','proof'])||a.v!==1||!grantValid(a.grant,this.scope,now)||!hex(a.challenge,HEX))return false;
    return await verify(this.relayPublicKey,a.signature,grantPayload(a.grant))&&await verify(a.grant.publicKey,a.proof,possessionPayload(a.grant,a.challenge));
  }
  attach(a){return this.serial(async()=>{
    if(!await this.verifyAttachment(a)){if(hex(a?.challenge,HEX))this.protocol.challenges.delete(a.challenge);return {status:'denied'};}
    // Match the wrapper's signed grant exactly to the protocol's volatile
    // challenge. Never reconstruct a challenge from an attachment/restart.
    const issued=this.protocol.challenges.get(a.challenge);
    if(!issued||!equal(issued.grant,a.grant)){this.protocol.challenges.delete(a.challenge);return {status:'denied'};}
    const pair=new WebSocketPair();
    const client=pair[0],server=pair[1];
    const result=await this.protocol.attach(a.challenge,a.proof,()=>{});
    this.protocol.sinks.clear();
    if(result.status!=='attached')return result;
    try{
      // Supersede the previous socket for this instance, even for the same
      // generation. All future sends still validate the durable lease.
      for(const socket of this.ctx.getWebSockets()){
        let old;try{old=socket.deserializeAttachment();}catch{}
        if(old?.grant?.instance===a.grant.instance)close(socket);
      }
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(a);
      return {status:'attached',socket:client};
    }catch{close(server);return {status:'unavailable'};}
  });}
  async restore(){
    const candidates=new Map(),duplicates=new Set();
    this.protocol.sinks.clear();
    for(const socket of this.ctx.getWebSockets()){
      if(socket.readyState!==1)continue;
      let a;
      try{a=socket.deserializeAttachment();if(!await this.verifyAttachment(a)){close(socket);continue;}}catch{close(socket);continue;}
      const g=a.grant;
      let authorized=false;
      try{authorized=await this.store.transact(this.scope,state=>{
        const lease=state.leases[g.instance];
        return !!lease&&!lease.revoked&&g.expiresAt>this.clock()&&lease.role===g.role&&lease.generation===g.generation&&
          lease.grantId===g.grantId&&lease.publicKey===g.publicKey&&lease.expiresAt===g.expiresAt;
      });}catch{}
      if(!authorized){close(socket);continue;}
      if(candidates.has(g.instance)){duplicates.add(g.instance);close(socket);close(candidates.get(g.instance).socket);continue;}
      candidates.set(g.instance,{socket,g});
    }
    for(const [id,{socket,g}] of candidates){
      if(duplicates.has(id))continue;
      this.protocol.sinks.set(id,{generation:g.generation,grantId:g.grantId,expiresAt:g.expiresAt,
        sink:notice=>socket.send(JSON.stringify(notice))});
    }
  }
  control(c,signature){return this.serial(async()=>{
    // Reject unauthenticated control before examining or closing sockets.
    if(!exact(c,['scope','action','instance','role','nonce','issuedAt','expiresAt','generation'])||c.scope!==this.scope||
      !await verify(this.relayPublicKey,signature,controlPayload(c)))return {status:'denied'};
    await this.restore();
    const decision=await this.protocol.control(c,signature);
    this.protocol.sinks.clear();
    if(decision.status==='revoked'){
      for(const socket of this.ctx.getWebSockets()){
        let a;try{a=socket.deserializeAttachment();}catch{}
        if(a?.grant?.instance===c.instance)close(socket);
      }
    }
    return decision;
  });}
  // Incoming frames never control or wake anything. Client reconnect delivery
  // has no acknowledgement/replay semantics. No incoming app data is parsed.
  webSocketMessage(socket){close(socket);}
  webSocketClose(socket){try{socket.close(1000,'closed');}catch{}}
  webSocketError(socket){close(socket);}
}
export default {fetch(){return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});}};
