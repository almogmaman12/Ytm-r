// Local-only Workerd P256 integration. No hosted bindings or deployable entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import WebSocket from 'ws';
import {devicePossessionPayload} from './wake-enrollment-p256-fixture.mjs';
import {wakeBrokerControlPayload} from './wake-broker-notice-p256-fixture.mjs';
import {acceptSignedWakeReconnect} from './wake-client-reconnect-p256-fixture.mjs';
const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const hex=n=>n.toString(16).padStart(32,'0');
function pair(){const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {privateKey,spki:publicKey.export({type:'spki',format:'der'}).toString('base64url'),jwk:privateKey.export({format:'jwk'}),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),sign:p=>sign('sha256',Buffer.from(p),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};}
const attachPayload=(g,c,expiresAt)=>new TextEncoder().encode(JSON.stringify(['YTM_WAKE_SOCKET_P256_LOCAL_V1',g.scope,g.instance,g.role,g.grantId,g.generation,c,expiresAt]));
const trustedSource=readFileSync(new URL('../../extension/background.js',import.meta.url),'utf8');
const section=(a,b)=>{const i=trustedSource.indexOf(a),j=trustedSource.indexOf(b,i+1);assert(i>=0&&j>i);return trustedSource.slice(i,j);};
const verifierSource=section('const vaultEncode=','async function vaultPasswordHash(')+section('function vaultDerSignature(','function vaultPairCancel(');
const ENTRY=`import {createWakeGrantIssuerFixture,createWakeGrantAdmissionFixture} from './wake-issued-grant-fixture.mjs';
${verifierSource}
import {createWakeBrokerFixture} from './wake-broker-notice-p256-fixture.mjs';
const HEX=/^[a-f0-9]{32}$/,SIG=/^[a-f0-9]{128}$/;
const asHex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const unhex=h=>Uint8Array.from(h.match(/../g),x=>parseInt(x,16));
const nonce=()=>asHex(crypto.getRandomValues(new Uint8Array(16)));
const close=s=>{try{s.close(1008,'fixture denied');}catch{}};
const attachPayload=(g,c,e)=>new TextEncoder().encode(JSON.stringify(['YTM_WAKE_SOCKET_P256_LOCAL_V1',g.scope,g.instance,g.role,g.grantId,g.generation,c,e]));
async function verify(key,proof,bytes){try{return typeof proof==='string'&&SIG.test(proof)&&await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},await crypto.subtle.importKey('raw',unhex(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']),unhex(proof),bytes);}catch{return false;}}
export class Harness{
 constructor(ctx,env){this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql;this.boot=crypto.randomUUID();}
 one(q,...v){const rows=this.sql.exec(q,...v).toArray();return rows.length===1?rows[0]:null;}
 owner(){return {scope:this.env.OWNER_SCOPE,credentialId:this.env.CREDENTIAL,publicKey:this.env.PASSKEY,origin:this.env.OWNER_ORIGIN};}
 installation(){return {scope:this.env.SCOPE,instance:this.env.INSTANCE,role:'agent',brokerPublicKey:this.env.BROKER};}
 binding(){return JSON.stringify([this.owner(),this.installation(),this.env.OWNER,this.env.ISSUER,this.env.BROKER_ORIGIN]);}
 consent(a){const row=this.one('SELECT * FROM consent WHERE id=1');return !!row&&row.revoked===0&&row.generation===a.generation&&a.scope===this.env.SCOPE&&a.instance===this.env.INSTANCE&&a.role==='agent'&&a.brokerPublicKey===this.env.BROKER;}
 tx(fn){try{return this.ctx.storage.transactionSync(()=>{
  const m=this.one('SELECT * FROM marker WHERE id=1'),at=Date.now();
  if(!m||m.binding!==this.binding()||m.object_id!==this.ctx.id.toString()||!Number.isSafeInteger(m.highwater)||at<m.highwater)return false;
  const r=fn(at);this.sql.exec('UPDATE marker SET highwater=? WHERE id=1',at);return r;
 });}catch{return false;}}
 current(at){const row=this.one('SELECT * FROM grant_slot WHERE id=1');if(!row)return null;
  const g=JSON.parse(row.body),consent=this.one('SELECT * FROM consent WHERE id=1');return row.revoked===0&&consent?.revoked===0&&consent.generation===g.generation&&g.scope===this.env.SCOPE&&g.instance===this.env.INSTANCE&&g.role==='agent'&&g.publicKey===this.env.BROKER&&g.brokerOrigin===this.env.BROKER_ORIGIN&&g.issuerPublicKey===this.env.ISSUER&&g.issuedAt<=at&&at<g.expiresAt?{...row,g}:null;
 }
 controlMatches(x,at){const row=this.current(at);return !!row&&x.scope===row.g.scope&&x.instance===row.g.instance&&x.role===row.g.role&&x.grantId===row.g.grantId&&x.generation===row.g.generation&&x.brokerPublicKey===row.g.publicKey&&x.grantIssuedAt===row.g.issuedAt&&x.grantExpiresAt===row.g.expiresAt&&at>=x.issuedAt&&at<x.expiresAt;}
 ownerCurrent(p,at){return this.consent(p.approval)&&at>=p.approval.issuedAt&&at<p.expiresAt&&JSON.stringify(p.owner)===JSON.stringify(this.owner())&&JSON.stringify(p.installation)===JSON.stringify(this.installation())&&p.brokerOrigin===this.env.BROKER_ORIGIN;}
 issuanceCurrent(e,at){
  const ticket=this.one('SELECT body FROM owner_tickets WHERE nonce=? AND used=1 AND verified=1',e.ticketNonce);
  if(!ticket||e.ownerScope!==this.env.OWNER_SCOPE||e.issuerPublicKey!==this.env.ISSUER||e.brokerOrigin!==this.env.BROKER_ORIGIN||at>=e.ticketExpiresAt)return false;
  const p=JSON.parse(ticket.body);
  return this.ownerCurrent(p,at)&&p.challenge===e.ticketChallenge&&p.expiresAt===e.ticketExpiresAt&&JSON.stringify(p.approval)===JSON.stringify(e.approval);
 }
 currentEnvelope(e,at){return this.issuanceCurrent(e,at)&&this.one('SELECT envelope FROM issuance WHERE nonce=?',e.ticketNonce)?.envelope===JSON.stringify(e);}
 async signer(jwk,data){return asHex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},await crypto.subtle.importKey('jwk',JSON.parse(jwk),{name:'ECDSA',namedCurve:'P-256'},false,['sign']),data));}
 issuer(){return createWakeGrantIssuerFixture({issuerPublicKey:this.env.ISSUER,ownerOptions:{owner:this.owner(),installation:this.installation(),brokerOrigin:this.env.BROKER_ORIGIN,verifyAssertion:vaultVerifyAssertion,
  reserve:p=>this.tx(at=>{
   if(!this.ownerCurrent(p,at)||this.one('SELECT nonce FROM owner_tickets WHERE nonce=?',p.nonce)||this.one('SELECT count(*) AS n FROM owner_tickets').n>=16)return false;
   this.sql.exec('INSERT INTO owner_tickets VALUES(?,?,0,0)',p.nonce,JSON.stringify(p));return true;
  }),
  consume:p=>this.tx(at=>{
   const row=this.one('SELECT body,used FROM owner_tickets WHERE nonce=?',p.nonce);
   if(!this.ownerCurrent(p,at)||!row||row.body!==JSON.stringify(p)||row.used!==0)return false;
   this.sql.exec('UPDATE owner_tickets SET used=1 WHERE nonce=?',p.nonce);return true;
  }),
  confirm:p=>this.tx(at=>{
   const row=this.one('SELECT * FROM owner_tickets WHERE nonce=?',p.nonce);
   if(!this.ownerCurrent(p,at)||!row||row.body!==JSON.stringify(p)||row.used!==1||row.verified!==0)return false;
   this.sql.exec('UPDATE owner_tickets SET verified=1 WHERE nonce=?',p.nonce);return true;
  })},
  reserveIssuance:e=>this.tx(at=>{
   if(!this.issuanceCurrent(e,at)||this.one('SELECT nonce FROM issuance WHERE nonce=? OR generation=? OR approval_id=? OR grant_id=? LIMIT 1',e.ticketNonce,e.approval.generation,e.approval.approvalId,e.approval.grantId)||this.one('SELECT count(*) AS n FROM issuance').n>=16)return false;
   this.sql.exec('INSERT INTO issuance VALUES(?,?,?,?,?,NULL)',e.ticketNonce,e.approval.approvalId,e.approval.grantId,e.approval.generation,JSON.stringify(e));return true;
  }),
  signApproval:d=>this.signer(this.env.SYNTHETIC_ISSUER_PRIVATE,d),
  commitIssuance:e=>this.tx(at=>{
   const {approvalSignature,signature,...b}=e,row=this.one('SELECT body,envelope FROM issuance WHERE nonce=?',e.ticketNonce);
   if(!this.issuanceCurrent(e,at)||!row||row.body!==JSON.stringify(b)||row.envelope!==null)return false;
   this.sql.exec('UPDATE issuance SET envelope=? WHERE nonce=?',JSON.stringify(e),e.ticketNonce);return true;
  })});}
 enroll(){return createWakeGrantAdmissionFixture({ownerScope:this.env.OWNER_SCOPE,brokerOrigin:this.env.BROKER_ORIGIN,issuerPublicKey:this.env.ISSUER,installation:this.installation(),
  currentIssuance:e=>this.tx(at=>this.currentEnvelope(e,at)),
  reserveEnrollment:p=>this.tx(at=>{
   const e=p.envelope,x=p.enrollment;
   if(!this.currentEnvelope(e,at)||at>=x.challengeExpiresAt||this.one('SELECT id FROM approvals WHERE id=?',x.approvalId)||this.one('SELECT count(*) AS n FROM approvals').n>=16)return false;
   this.sql.exec('INSERT INTO approvals VALUES(?,?,0)',x.approvalId,JSON.stringify(p));return true;
  }),
  finishEnrollment:p=>this.tx(at=>{
   const e=p.envelope,x=p.enrollment,{deviceProof,...body}=x,old=this.one('SELECT body FROM grant_slot WHERE id=1');
   if(!this.currentEnvelope(e,at)||at>=x.challengeExpiresAt||old&&JSON.parse(old.body).generation>=x.generation)return false;
   const a=this.one('SELECT body,used FROM approvals WHERE id=?',x.approvalId);
   if(!a||a.used!==0||a.body!==JSON.stringify({envelope:e,enrollment:body}))return false;
   const g={scope:x.scope,instance:x.instance,role:x.role,grantId:x.grantId,generation:x.generation,issuedAt:x.issuedAt,expiresAt:x.grantExpiresAt,publicKey:x.brokerPublicKey,devicePublicKey:x.devicePublicKey,brokerOrigin:e.brokerOrigin,issuerPublicKey:e.issuerPublicKey};
   this.sql.exec('UPDATE approvals SET used=1 WHERE id=?',x.approvalId);
   this.sql.exec('INSERT INTO grant_slot VALUES(1,?,0,NULL) ON CONFLICT(id) DO UPDATE SET body=excluded.body,revoked=0,socket_body=NULL',JSON.stringify(g));return true;
  })});}
 challenge(){return this.tx(at=>{
  const row=this.current(at);if(!row||this.one('SELECT count(*) AS n FROM socket_challenges').n>=32)return false;
  const challenge=nonce(),expiresAt=Math.min(at+30000,row.g.expiresAt);
  this.sql.exec('INSERT INTO socket_challenges VALUES(?,?,?,0)',challenge,row.body,expiresAt);return {challenge,expiresAt};
 });}
 async attach(a){
  if(!a||Object.keys(a).length!==2||typeof a.challenge!=='string'||!HEX.test(a.challenge)||typeof a.proof!=='string'||!SIG.test(a.proof))return null;
  const record=this.tx(at=>{
   const row=this.current(at),ch=this.one('SELECT * FROM socket_challenges WHERE challenge=?',a.challenge);
   if(!row||!ch||ch.used!==0||ch.grant_body!==row.body||at>=ch.expires)return false;
   // Consume even failed proofs, exactly once.
   this.sql.exec('UPDATE socket_challenges SET used=1 WHERE challenge=?',a.challenge);return {g:row.g,body:row.body,expiresAt:ch.expires};
  });
  if(!record||!await verify(record.g.devicePublicKey,a.proof,attachPayload(record.g,a.challenge,record.expiresAt)))return null;
  const attachment={v:2,grantId:record.g.grantId,generation:record.g.generation,challenge:a.challenge,expiresAt:record.expiresAt,proof:a.proof};
  const won=this.tx(at=>{
   const row=this.current(at);if(!row||row.body!==record.body||at>=record.expiresAt)return false;
   this.sql.exec('UPDATE grant_slot SET socket_body=? WHERE id=1',JSON.stringify(attachment));return true;
  });if(!won)return null;
  for(const s of this.ctx.getWebSockets())close(s);
  const pair=new WebSocketPair();this.ctx.acceptWebSocket(pair[1]);pair[1].serializeAttachment(attachment);return pair[0];
 }
 broker(lost=false){return createWakeBrokerFixture({controlPublicKey:this.env.OWNER,brokerPublicKey:this.env.BROKER,
  reserve:x=>this.tx(at=>{
   if(!this.controlMatches(x,at)||this.one('SELECT nonce FROM controls WHERE nonce=?',x.nonce)||this.one('SELECT count(*) AS n FROM controls').n>=64)return false;
   this.sql.exec('INSERT INTO controls VALUES(?,?)',x.nonce,JSON.stringify(x));return true;
  }),
  confirm:x=>this.tx(at=>this.controlMatches(x,at)&&this.one('SELECT body FROM controls WHERE nonce=?',x.nonce)?.body===JSON.stringify(x)),
  signNotice:data=>this.signer(this.env.SYNTHETIC_BROKER_PRIVATE,data),
  deliver:async notice=>{
   const row=this.tx(at=>this.current(at));if(!row||notice.grantId!==row.g.grantId||notice.generation!==row.g.generation)return false;
   const matches=[];for(const socket of this.ctx.getWebSockets()){
    if(socket.readyState!==1)continue;let a;try{a=socket.deserializeAttachment();}catch{}
    // Attachments cannot be trusted solely because they survived eviction.
    if(!a||JSON.stringify(a)!==row.socket_body||!await verify(row.g.devicePublicKey,a.proof,attachPayload(row.g,a.challenge,a.expiresAt))){close(socket);continue;}
    matches.push(socket);
   }
   if(matches.length!==1){for(const socket of matches)close(socket);return false;}
   const still=this.tx(at=>{const now=this.current(at);return !!now&&now.body===row.body&&now.socket_body===row.socket_body&&at<notice.expiresAt;});
   if(!still)return false;matches[0].send(JSON.stringify(notice));if(lost)throw Error('synthetic lost delivery ACK');return true;
  }});}
 async fetch(req){
  const p=new URL(req.url).pathname;
  if(p==='/init'){
   return new Response(null,{status:this.ctx.storage.transactionSync(()=>{
    if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").toArray().length)return false;
    this.sql.exec('CREATE TABLE marker(id INTEGER PRIMARY KEY,binding TEXT NOT NULL,object_id TEXT NOT NULL,highwater INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE consent(id INTEGER PRIMARY KEY,generation INTEGER NOT NULL,revoked INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE owner_tickets(nonce TEXT PRIMARY KEY,body TEXT NOT NULL,used INTEGER NOT NULL,verified INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE issuance(nonce TEXT PRIMARY KEY,approval_id TEXT UNIQUE NOT NULL,grant_id TEXT UNIQUE NOT NULL,generation INTEGER UNIQUE NOT NULL,body TEXT NOT NULL,envelope TEXT)');
    this.sql.exec('CREATE TABLE approvals(id TEXT PRIMARY KEY,body TEXT NOT NULL,used INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE grant_slot(id INTEGER PRIMARY KEY,body TEXT NOT NULL,revoked INTEGER NOT NULL,socket_body TEXT)');
    this.sql.exec('CREATE TABLE socket_challenges(challenge TEXT PRIMARY KEY,grant_body TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE controls(nonce TEXT PRIMARY KEY,body TEXT NOT NULL)');
    this.sql.exec('INSERT INTO marker VALUES(1,?,?,?)',this.binding(),this.ctx.id.toString(),Date.now());this.sql.exec('INSERT INTO consent VALUES(1,1,0)');return true;
   })?201:409});
  }
  if(p==='/inspect')return Response.json({boot:this.boot,count:this.ctx.getWebSockets().length});
  if(p==='/fixture-revoke'){this.tx(()=>{this.sql.exec('UPDATE consent SET revoked=1 WHERE id=1');this.sql.exec('UPDATE grant_slot SET revoked=1 WHERE id=1');return true;});for(const socket of this.ctx.getWebSockets())close(socket);return new Response(null,{status:204});}
  if(p==='/fixture-corrupt'){for(const s of this.ctx.getWebSockets())s.serializeAttachment({v:99});return new Response(null,{status:204});}
  const b=p==='/attach'&&req.headers.get('Upgrade')==='websocket'?JSON.parse(atob(req.headers.get('x-fixture-attach'))):await req.json();
  if(p==='/fixture-generation')return Response.json(this.tx(()=>{const old=this.one('SELECT generation FROM consent WHERE id=1');if(!old||!Number.isSafeInteger(b.generation)||b.generation!==old.generation+1)return false;this.sql.exec('UPDATE consent SET generation=?,revoked=0 WHERE id=1',b.generation);return true;}));
  if(p==='/owner-begin')return Response.json(await this.issuer().begin(b.approval));
  if(p==='/owner-issue')return Response.json(await this.issuer().issue(b.approval,b.ticket,b.assertion));
  if(p==='/enroll-challenge')return Response.json(await this.enroll().challenge(b.envelope));
  if(p==='/enroll-finish')return Response.json(await this.enroll().complete(b.envelope,b.challenge,b.expiresAt,b.proof));
  if(p==='/challenge')return Response.json(this.challenge());
  if(p==='/attach'){const socket=await this.attach(b);return socket?new Response(null,{status:101,webSocket:socket}):Response.json({status:'denied'});}
  if(p==='/control')return Response.json(await this.broker(b.lost===true).wake(b.control,b.signature));
  return new Response(null,{status:404});
 }
 webSocketMessage(s){close(s);}webSocketClose(s){try{s.close(1000,'closed');}catch{}}webSocketError(s){close(s);}
}
export default {async fetch(req,env){
 if(!['fixture.invalid','127.0.0.1','localhost'].includes(new URL(req.url).hostname))return new Response(null,{status:404});
 return env.WAKE.get(env.WAKE.idFromName('p256-local-fixture')).fetch(req);
}};`;
test('actual local Workerd P256 hibernating transport preserves authenticated full wake tuple, replays and revocation', {timeout:110000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-p256-ws-')),owner=pair(),passkey=pair(),issuer=pair(),device=pair(),broker=pair(),attacker=pair(),scope=hex(1),instance=hex(2),ownerScope=hex(3),credentialId=Buffer.alloc(32,7).toString('base64url'),ownerOrigin='https://relay.fixture.invalid',brokerOrigin='https://broker.fixture.invalid';let mf,n=100,ownerTicketExpiresAt=0;
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-wake-p256-local-fixture',modulesRoot:server,
  modules:[{type:'ESModule',path:join(here,'wake-p256-local-entry.mjs'),contents:ENTRY},...['wake-enrollment-p256-fixture.mjs','wake-client-reconnect-p256-fixture.mjs','wake-broker-notice-p256-fixture.mjs','wake-owner-approval-fixture.mjs','wake-issued-grant-fixture.mjs'].map(f=>({type:'ESModule',path:join(here,f)}))],
  compatibilityDate:'2026-12-25',durableObjects:{WAKE:{className:'Harness',useSQLite:true}},resourcePersistencePath:dir,
  bindings:{SCOPE:scope,INSTANCE:instance,OWNER:owner.raw,BROKER:broker.raw,ISSUER:issuer.raw,OWNER_SCOPE:ownerScope,CREDENTIAL:credentialId,PASSKEY:passkey.spki,OWNER_ORIGIN:ownerOrigin,BROKER_ORIGIN:brokerOrigin,SYNTHETIC_ISSUER_PRIVATE:JSON.stringify(issuer.jwk),SYNTHETIC_BROKER_PRIVATE:JSON.stringify(broker.jwk)},telemetry:{enabled:false}}));
 const call=(p,b={})=>mf.dispatchFetch('https://fixture.invalid'+p,{method:'POST',body:JSON.stringify(b),headers:{'Content-Type':'application/json'}});
 const json=async(p,b={})=>{const r=await call(p,b);assert.equal(r.status,200);return r.json();};
 const pinFor=a=>({scope:a.scope,instance:a.instance,role:a.role,grantId:a.grantId,generation:a.generation,issuedAt:a.issuedAt,expiresAt:a.grantExpiresAt,publicKey:a.brokerPublicKey});
 function assertion(ticket,signer=passkey){
  const auth=Buffer.alloc(37);createHash('sha256').update(new URL(ownerOrigin).hostname).digest().copy(auth);auth[32]=5;
  const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:ownerOrigin,challenge:ticket.challenge,crossOrigin:false}));
  return {credentialId,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),signer.privateKey).toString('base64url')};
 }
 async function enroll(generation){
  if(generation>1)assert.equal(await json('/fixture-generation',{generation}),true);
  const now=Date.now(),a={scope,instance,role:'agent',devicePublicKey:device.raw,brokerPublicKey:broker.raw,generation,grantId:hex(++n),approvalId:hex(++n),issuedAt:now-1000,expiresAt:now+20000,grantExpiresAt:now+600000};
  // Owner proof expires before idle/hibernation; only enrolled grant may remain.
  const ticket=await json('/owner-begin',{approval:a});assert(ticket?.challenge&&ticket.expiresAt===a.expiresAt);
  const envelope=await json('/owner-issue',{approval:a,ticket,assertion:assertion(ticket)});assert(envelope?.signature);
  assert.equal(await json('/owner-issue',{approval:a,ticket,assertion:assertion(ticket)}),null);
  assert.equal(await json('/enroll-challenge',{approval:a,signature:envelope.approvalSignature}),null,'no standalone raw v2 proof');
  assert.equal(await json('/enroll-challenge',{envelope:{...envelope,brokerOrigin:'https://other.fixture.invalid'}}),null);
  const c=await json('/enroll-challenge',{envelope});assert(c?.challenge);
  assert.equal(await json('/enroll-finish',{envelope,challenge:c.challenge,expiresAt:c.expiresAt,proof:device.sign(devicePossessionPayload(a,c.challenge,c.expiresAt))}),true);
  ownerTicketExpiresAt=ticket.expiresAt;return pinFor(a);
 }
 const attachment=async(g,signer=device)=>{const c=await json('/challenge');assert(c?.challenge);return {challenge:c.challenge,proof:signer.sign(attachPayload(g,c.challenge,c.expiresAt)),expiresAt:c.expiresAt};};
 const attachBody=a=>({challenge:a.challenge,proof:a.proof});
 const request=(g,fields={})=>{const at=Date.now();return {action:'wake',scope:g.scope,instance:g.instance,role:g.role,grantId:g.grantId,generation:g.generation,brokerPublicKey:g.publicKey,
  grantIssuedAt:g.issuedAt,grantExpiresAt:g.expiresAt,nonce:hex(++n),issuedAt:at-1000,expiresAt:at+60000,...fields};};
 const send=(r,signer=owner,lost=false)=>json('/control',{control:r,signature:signer.sign(wakeBrokerControlPayload(r)),lost});
 const sockets=[];async function connect(a){
  const url=new URL('/attach',await mf.ready);url.protocol='ws:';
  const ws=new WebSocket(url,{headers:{'x-fixture-attach':Buffer.from(JSON.stringify(attachBody(a))).toString('base64')}});
  const messages=[];ws.on('message',data=>messages.push(JSON.parse(data.toString())));
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});const r={ws,messages};sockets.push(r);return r;
 }
 async function waitFor(fn){for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,20));assert(fn());}
 // Independent client verifier in Node; the separate durable client claim
 // mechanism is exercised in wake-broker-notice-p256-fixture.test.mjs.
 let pinned=null,revoked=false;const seen=new Set();
 const clientClaim=x=>{if(revoked||!pinned||seen.has(x.nonce)||JSON.stringify(pinned)!==JSON.stringify({
  scope:x.scope,instance:x.instance,role:x.role,grantId:x.grantId,generation:x.generation,issuedAt:x.grantIssuedAt,expiresAt:x.grantExpiresAt,publicKey:x.publicKey}))return false;seen.add(x.nonce);return true;};
 const accepted=notice=>acceptSignedWakeReconnect(notice,pinned,clientClaim);
 try{
  mf=start();assert.equal((await call('/init')).status,201);assert.equal((await call('/init')).status,409);
  const g=pinned=await enroll(1),bad=await attachment(g,attacker);
  assert.equal((await json('/attach',attachBody(bad))).status,'denied');
  assert.equal((await json('/attach',{challenge:bad.challenge,proof:device.sign(attachPayload(g,bad.challenge,bad.expiresAt))})).status,'denied');
  const one=await connect(await attachment(g)),first=request(g);
  assert.equal((await send(first,attacker)).status,'denied');
  assert.equal((await send(request(g,{brokerPublicKey:attacker.raw}))).status,'denied');
  assert.equal((await send(first)).status,'notice_sent');await waitFor(()=>one.messages.length===1);
  assert(await accepted(one.messages[0]));assert.equal(await accepted(one.messages[0]),false);
  assert.equal((await send(first)).status,'denied');
  assert.equal(await accepted({kind:'reconnect',nonce:first.nonce,generation:first.generation,expiresAt:first.expiresAt}),false);
  const before=await json('/inspect');assert.equal(before.count,1);
  // Real Workerd constructor recreation after idle; no traffic during this wait.
  await new Promise(r=>setTimeout(r,35000));const after=await json('/inspect');
  assert.equal(after.count,1);assert.notEqual(before.boot,after.boot,'object eviction/rehydration must be observed');
  assert(Date.now()>ownerTicketExpiresAt,'enrolled grant survives expired owner ticket');
  const wake=request(g);assert.equal((await send(wake)).status,'notice_sent');await waitFor(()=>one.messages.length===2);assert(await accepted(one.messages[1]));assert.equal((await send(wake)).status,'denied');
  const loss=request(g);assert.equal((await send(loss,owner,true)).status,'delivery_unknown');await waitFor(()=>one.messages.length===3);assert(await accepted(one.messages[2]));assert.equal((await send(loss)).status,'denied');
  const g2=pinned=await enroll(2);assert.equal((await send(request(g))).status,'denied');
  const two=await connect(await attachment(g2));await waitFor(()=>one.ws.readyState!==WebSocket.OPEN);
  const rotated=request(g2);assert.equal((await send(rotated)).status,'notice_sent');await waitFor(()=>two.messages.length===1);assert(await accepted(two.messages[0]));
  await mf.dispose();mf=start();assert.equal((await json('/inspect')).count,0);
  assert.equal((await send(rotated)).status,'denied');
  const offline=request(g2);assert.equal((await send(offline)).status,'delivery_unknown');assert.equal((await send(offline)).status,'denied');
  const three=await connect(await attachment(g2)),fresh=request(g2);assert.equal((await send(fresh)).status,'notice_sent');await waitFor(()=>three.messages.length===1);assert(await accepted(three.messages[0]));
  assert.equal((await call('/fixture-corrupt')).status,204);const corrupt=request(g2);
  assert.equal((await send(corrupt)).status,'delivery_unknown');await waitFor(()=>three.ws.readyState!==WebSocket.OPEN);assert.equal((await send(corrupt)).status,'denied');
  const four=await connect(await attachment(g2));assert.equal((await call('/fixture-revoke')).status,204);revoked=true;
  await waitFor(()=>four.ws.readyState!==WebSocket.OPEN);assert.equal((await send(request(g2))).status,'denied');assert.equal(await json('/challenge'),false);
  await mf.dispose();mf=start();assert.equal((await send(request(g2))).status,'denied');
  t.diagnostic('Local hibernation observed; broker signed full scoped P256 envelope; no real reconnect/detach');
 }finally{for(const {ws} of sockets)try{ws.close();}catch{}await mf?.dispose();await rm(dir,{recursive:true,force:true});}
});
