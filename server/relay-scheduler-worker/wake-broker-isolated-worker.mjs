// Separately deployable, single fictional installation qualification entry.
// Not imported by production Worker. No room tokens, real user sessions,
// production routes or command forwarding. Deliberately inactive unless
// the isolated operator supplies every exact pin and a short-lived capability.
const PREFIX='/qualification/wake/v1';
const PATHS=new Set(['/init','/revoke','/owner-begin','/owner-issue','/enroll-challenge','/enroll-finish','/challenge','/attach','/control']);
const SECURITY_HEADERS=Object.freeze({'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'});
const hidden=()=>new Response(null,{status:404,headers:SECURITY_HEADERS});
const json=value=>Response.json(value,{headers:SECURITY_HEADERS});
const HEX32=/^[a-f0-9]{32}$/,PUB=/^04[a-f0-9]{128}$/,CAP=/^[a-f0-9]{64}$/;
function httpsOrigin(v){try{const u=new URL(v);return u.protocol==='https:'&&u.origin===v&&!u.username&&!u.password&&!u.port;}catch{return false;}}
function configured(e,at=Date.now()){
 const expiry=Number(e.WAKE_QUALIFICATION_EXPIRES_AT);
 return e.WAKE_QUALIFICATION_ENABLED==='isolated-p256-v1'&&HEX32.test(e.WAKE_QUALIFICATION_ID||'')&&
 Number.isSafeInteger(expiry)&&String(expiry)===e.WAKE_QUALIFICATION_EXPIRES_AT&&at<expiry&&expiry-at<=86400000&&
 CAP.test(e.WAKE_QUALIFICATION_TOKEN||'')&&httpsOrigin(e.WAKE_QUALIFICATION_ORIGIN)&&httpsOrigin(e.OWNER_ORIGIN)&&e.WAKE_QUALIFICATION_ORIGIN!==e.OWNER_ORIGIN&&
 ['native','agent'].includes(e.ROLE)&&[e.SCOPE,e.INSTANCE,e.OWNER_SCOPE].every(x=>typeof x==='string'&&HEX32.test(x))&&
 [e.OWNER,e.ISSUER,e.BROKER].every(x=>typeof x==='string'&&PUB.test(x))&&new Set([e.OWNER,e.ISSUER,e.BROKER]).size===3&&
 typeof e.CREDENTIAL==='string'&&e.CREDENTIAL.length<=1400&&typeof e.PASSKEY==='string'&&e.PASSKEY.length<=512&&
 [e.WAKE_QUALIFICATION_ISSUER_PRIVATE,e.WAKE_QUALIFICATION_BROKER_PRIVATE].every(x=>typeof x==='string'&&x.length<=1024);
}
function qualifiedRequest(req,e){
 if(!configured(e))return false;
 const url=new URL(req.url),path=url.pathname.slice(PREFIX.length),upgrade=req.headers.get('Upgrade');
 const provided=req.headers.get('Authorization')||'',expected='Bearer '+e.WAKE_QUALIFICATION_TOKEN;
 let delta=provided.length===expected.length?0:1;for(let i=0;i<expected.length;i++)delta|=expected.charCodeAt(i)^(provided.charCodeAt(i)||0);
 return delta===0&&url.origin===e.WAKE_QUALIFICATION_ORIGIN&&!url.search&&url.pathname===PREFIX+path&&PATHS.has(path)&&
  (path==='/attach'?req.method==='GET'&&upgrade?.toLowerCase()==='websocket':req.method==='POST'&&!upgrade&&req.headers.get('Content-Type')==='application/json');
}
async function boundedJson(req){
 const limit=16384;const length=req.headers.get('Content-Length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))return null;
 if(!req.body)return null;
 const reader=req.body.getReader();let size=0,parts=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();return null;}parts.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 return body&&typeof body==='object'&&!Array.isArray(body)?body:null;
}
function boundedAttach(req){
 const value=req.headers.get('x-wake-qualification-attach');
 if(typeof value!=='string'||value.length>512||!/^[A-Za-z0-9_-]+$/.test(value))return null;
 const bytes=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0));
 if(vaultEncode(bytes)!==value)return null;
 const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 return body&&typeof body==='object'&&!Array.isArray(body)?body:null;
}
import {createWakeGrantIssuerFixture,createWakeGrantAdmissionFixture} from './wake-issued-grant-fixture.mjs';
const vaultEncode=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function vaultDecode(s,max=8192){
  if(typeof s!=='string'||s.length>max||!s.length||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid encoded value');
  const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  if(vaultEncode(b)!==s)throw Error('Noncanonical encoding');return b;
}
const vaultRandom=n=>crypto.getRandomValues(new Uint8Array(n));
const vaultBytes=s=>new TextEncoder().encode(s);
const vaultText=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
function vaultEqual(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
function vaultDerSignature(der){
  // ES256 signatures in WebAuthn use DER, while SubtleCrypto expects fixed-width r||s.
  let i=0;
  if(der.length<8||der.length>72||der[i++]!==0x30||der[i++]!==der.length-2)throw Error('Invalid signature');
  const integer=()=>{
    if(der[i++]!==2)throw Error('Invalid signature');
    let len=der[i++];if(!len||len>33||i+len>der.length||der[i]&0x80)throw Error('Invalid signature');
    if(len>1&&der[i]===0){if(!(der[i+1]&0x80))throw Error('Invalid signature');i++;len--;}
    if(len>32)throw Error('Invalid signature');
    const raw=new Uint8Array(32);raw.set(der.subarray(i,i+len),32-len);i+=len;return raw;
  };
  const r=integer(),s=integer();if(i!==der.length)throw Error('Invalid signature');
  const raw=new Uint8Array(64);raw.set(r);raw.set(s,32);return raw;
}
async function vaultVerifyAssertion(assertion,credentialId,publicKey,origin,challenge){
  if(!assertion||typeof assertion!=='object'||Array.isArray(assertion)||Object.keys(assertion).sort().join(',')!=='authenticatorData,clientDataJSON,credentialId,signature'||assertion.credentialId!==credentialId)return false;
  try{
    const id=vaultDecode(credentialId,1400);if(!id.length||id.length>1024)return false;
    const data=vaultDecode(assertion.authenticatorData,2048),client=vaultDecode(assertion.clientDataJSON,4096),sig=vaultDerSignature(vaultDecode(assertion.signature,96));
    // We request no extensions; reject attested credential data or unexpected extension bytes.
    if(data.length!==37||(data[32]&0x05)!==0x05||(data[32]&0xc0)!==0)return false;
    const parsed=JSON.parse(vaultText(client)),u=new URL(origin);
    if(u.protocol!=='https:'||u.origin!==origin||parsed.type!=='webauthn.get'||parsed.challenge!==challenge||parsed.origin!==origin||parsed.crossOrigin===true||Object.hasOwn(parsed,'topOrigin'))return false;
    if(Object.hasOwn(parsed,'crossOrigin')&&parsed.crossOrigin!==false)return false;
    const rpHash=new Uint8Array(await crypto.subtle.digest('SHA-256',vaultBytes(u.hostname)));
    if(!vaultEqual(vaultEncode(data.subarray(0,32)),vaultEncode(rpHash)))return false;
    const key=await crypto.subtle.importKey('spki',vaultDecode(publicKey,512),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    const clientHash=new Uint8Array(await crypto.subtle.digest('SHA-256',client)),input=new Uint8Array(data.length+clientHash.length);
    input.set(data);input.set(clientHash,data.length);
    return crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,sig,input);
  }catch{return false;}
}

import {createWakeBrokerFixture} from './wake-broker-notice-p256-fixture.mjs';
const HEX=/^[a-f0-9]{32}$/,SIG=/^[a-f0-9]{128}$/;
const asHex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const unhex=h=>Uint8Array.from(h.match(/../g),x=>parseInt(x,16));
const nonce=()=>asHex(crypto.getRandomValues(new Uint8Array(16)));
const close=s=>{try{s.close(1008,'wake denied');}catch{}};
const attachPayload=(g,c,e)=>new TextEncoder().encode(JSON.stringify(['YTM_WAKE_SOCKET_P256_LOCAL_V1',g.scope,g.instance,g.role,g.grantId,g.generation,c,e]));
async function verify(key,proof,bytes){try{return typeof proof==='string'&&SIG.test(proof)&&await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},await crypto.subtle.importKey('raw',unhex(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']),unhex(proof),bytes);}catch{return false;}}
async function verifyPinnedSigners(env){
 try{
  for(const [value,pub] of [[env.WAKE_QUALIFICATION_ISSUER_PRIVATE,env.ISSUER],[env.WAKE_QUALIFICATION_BROKER_PRIVATE,env.BROKER]]){
   const jwk=JSON.parse(value);if(jwk.kty!=='EC'||jwk.crv!=='P-256'||typeof jwk.d!=='string'||!jwk.d)return false;
   const message=new TextEncoder().encode('YTM_WAKE_QUALIFICATION_PIN_V1');
   const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
   const proof=asHex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,message));
   if(!await verify(pub,proof,message))return false;
  }
  const key=await crypto.subtle.importKey('spki',vaultDecode(env.PASSKEY,512),{name:'ECDSA',namedCurve:'P-256'},true,['verify']);
  const raw=asHex(await crypto.subtle.exportKey('raw',key));if([env.OWNER,env.BROKER,env.ISSUER].includes(raw))return false;
  const id=vaultDecode(env.CREDENTIAL,1400);return id.length>0&&id.length<=1024;
 }catch{return false;}
}
export class WakeQualification{
 constructor(ctx,env){this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql;}
 one(q,...v){const rows=this.sql.exec(q,...v).toArray();return rows.length===1?rows[0]:null;}
 owner(){return {scope:this.env.OWNER_SCOPE,credentialId:this.env.CREDENTIAL,publicKey:this.env.PASSKEY,origin:this.env.OWNER_ORIGIN};}
 installation(){return {scope:this.env.SCOPE,instance:this.env.INSTANCE,role:this.env.ROLE,brokerPublicKey:this.env.BROKER};}
 binding(){return JSON.stringify([this.owner(),this.installation(),this.env.OWNER,this.env.ISSUER,this.env.WAKE_QUALIFICATION_ORIGIN,this.env.ROLE,this.env.WAKE_QUALIFICATION_EXPIRES_AT,this.env.WAKE_QUALIFICATION_ID]);}
 consent(a){const row=this.one('SELECT * FROM consent WHERE id=1');return !!row&&row.revoked===0&&row.generation===a.generation&&a.scope===this.env.SCOPE&&a.instance===this.env.INSTANCE&&a.role===this.env.ROLE&&a.brokerPublicKey===this.env.BROKER;}
 tx(fn){try{return this.ctx.storage.transactionSync(()=>{
  const m=this.one('SELECT * FROM marker WHERE id=1'),at=Date.now();
  if(!configured(this.env,at)||!m||m.binding!==this.binding()||m.object_id!==this.ctx.id.toString()||!Number.isSafeInteger(m.highwater)||at<m.highwater)return false;
  const r=fn(at);this.sql.exec('UPDATE marker SET highwater=? WHERE id=1',at);return r;
 });}catch{return false;}}
 current(at){const row=this.one('SELECT * FROM grant_slot WHERE id=1');if(!row)return null;
  const g=JSON.parse(row.body),consent=this.one('SELECT * FROM consent WHERE id=1');return row.revoked===0&&consent?.revoked===0&&consent.generation===g.generation&&g.scope===this.env.SCOPE&&g.instance===this.env.INSTANCE&&g.role===this.env.ROLE&&g.publicKey===this.env.BROKER&&g.brokerOrigin===this.env.WAKE_QUALIFICATION_ORIGIN&&g.issuerPublicKey===this.env.ISSUER&&g.issuedAt<=at&&at<g.expiresAt&&g.expiresAt<=Number(this.env.WAKE_QUALIFICATION_EXPIRES_AT)?{...row,g}:null;
 }
 controlMatches(x,at){const row=this.current(at);return !!row&&x.scope===row.g.scope&&x.instance===row.g.instance&&x.role===row.g.role&&x.grantId===row.g.grantId&&x.generation===row.g.generation&&x.brokerPublicKey===row.g.publicKey&&x.grantIssuedAt===row.g.issuedAt&&x.grantExpiresAt===row.g.expiresAt&&at>=x.issuedAt&&at<x.expiresAt;}
 ownerCurrent(p,at){return p.approval.grantExpiresAt<=Number(this.env.WAKE_QUALIFICATION_EXPIRES_AT)&&this.consent(p.approval)&&at>=p.approval.issuedAt&&at<p.expiresAt&&JSON.stringify(p.owner)===JSON.stringify(this.owner())&&JSON.stringify(p.installation)===JSON.stringify(this.installation())&&p.brokerOrigin===this.env.WAKE_QUALIFICATION_ORIGIN;}
 issuanceCurrent(e,at){
  const ticket=this.one('SELECT body FROM owner_tickets WHERE nonce=? AND used=1 AND verified=1',e.ticketNonce);
  if(!ticket||e.ownerScope!==this.env.OWNER_SCOPE||e.issuerPublicKey!==this.env.ISSUER||e.brokerOrigin!==this.env.WAKE_QUALIFICATION_ORIGIN||at>=e.ticketExpiresAt)return false;
  const p=JSON.parse(ticket.body);
  return this.ownerCurrent(p,at)&&p.challenge===e.ticketChallenge&&p.expiresAt===e.ticketExpiresAt&&JSON.stringify(p.approval)===JSON.stringify(e.approval);
 }
 currentEnvelope(e,at){return this.issuanceCurrent(e,at)&&this.one('SELECT envelope FROM issuance WHERE nonce=?',e.ticketNonce)?.envelope===JSON.stringify(e);}
 async signer(jwk,data){return asHex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},await crypto.subtle.importKey('jwk',JSON.parse(jwk),{name:'ECDSA',namedCurve:'P-256'},false,['sign']),data));}
 issuer(){return createWakeGrantIssuerFixture({issuerPublicKey:this.env.ISSUER,ownerOptions:{owner:this.owner(),installation:this.installation(),brokerOrigin:this.env.WAKE_QUALIFICATION_ORIGIN,verifyAssertion:vaultVerifyAssertion,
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
  signApproval:d=>this.signer(this.env.WAKE_QUALIFICATION_ISSUER_PRIVATE,d),
  commitIssuance:e=>this.tx(at=>{
   const {approvalSignature,signature,...b}=e,row=this.one('SELECT body,envelope FROM issuance WHERE nonce=?',e.ticketNonce);
   if(!this.issuanceCurrent(e,at)||!row||row.body!==JSON.stringify(b)||row.envelope!==null)return false;
   this.sql.exec('UPDATE issuance SET envelope=? WHERE nonce=?',JSON.stringify(e),e.ticketNonce);return true;
  })});}
 enroll(){return createWakeGrantAdmissionFixture({ownerScope:this.env.OWNER_SCOPE,brokerOrigin:this.env.WAKE_QUALIFICATION_ORIGIN,issuerPublicKey:this.env.ISSUER,installation:this.installation(),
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
 broker(){return createWakeBrokerFixture({controlPublicKey:this.env.OWNER,brokerPublicKey:this.env.BROKER,
  reserve:x=>this.tx(at=>{
   if(!this.controlMatches(x,at)||this.one('SELECT nonce FROM controls WHERE nonce=?',x.nonce)||this.one('SELECT count(*) AS n FROM controls').n>=64)return false;
   this.sql.exec('INSERT INTO controls VALUES(?,?)',x.nonce,JSON.stringify(x));return true;
  }),
  confirm:x=>this.tx(at=>this.controlMatches(x,at)&&this.one('SELECT body FROM controls WHERE nonce=?',x.nonce)?.body===JSON.stringify(x)),
  signNotice:data=>this.signer(this.env.WAKE_QUALIFICATION_BROKER_PRIVATE,data),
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
   if(!still)return false;matches[0].send(JSON.stringify(notice));return true;
  }});}
 async fetch(req){
  if(!qualifiedRequest(req,this.env))return hidden();
  const p=new URL(req.url).pathname.slice(PREFIX.length);
  if(p==='/init'){
   let body;try{body=await boundedJson(req);}catch{return hidden();}
   if(!body||Object.keys(body).length!==0||!await verifyPinnedSigners(this.env)||!qualifiedRequest(req,this.env))return hidden();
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
   })?201:409,headers:SECURITY_HEADERS});
  }
  if(p==='/revoke'){
   let body;try{body=await boundedJson(req);}catch{return hidden();}
   if(!body||Object.keys(body).length!==0)return hidden();
   const ok=this.tx(()=>{this.sql.exec('UPDATE consent SET revoked=1 WHERE id=1');this.sql.exec('UPDATE grant_slot SET revoked=1 WHERE id=1');return true;});
   if(!ok)return hidden();
   for(const socket of this.ctx.getWebSockets())close(socket);return new Response(null,{status:204,headers:SECURITY_HEADERS});
  }
  let b;try{b=p==='/attach'?boundedAttach(req):await boundedJson(req);}catch{return hidden();}
  if(!b)return hidden();
  if(p==='/owner-begin')return json(await this.issuer().begin(b.approval));
  if(p==='/owner-issue')return json(await this.issuer().issue(b.approval,b.ticket,b.assertion));
  if(p==='/enroll-challenge')return json(await this.enroll().challenge(b.envelope));
  if(p==='/enroll-finish')return json(await this.enroll().complete(b.envelope,b.challenge,b.expiresAt,b.proof));
  if(p==='/challenge')return json(this.challenge());
  if(p==='/attach'){const socket=await this.attach(b);return socket?new Response(null,{status:101,webSocket:socket}):hidden();}
  if(p==='/control')return json(await this.broker().wake(b.control,b.signature));
  return new Response(null,{status:404});
 }
 webSocketMessage(s){close(s);}webSocketClose(s){try{s.close(1000,'closed');}catch{}}webSocketError(s){close(s);}
}
export default {async fetch(req,env){
 if(!qualifiedRequest(req,env)||!env.WAKE_QUALIFICATION)return hidden();
 try{return await env.WAKE_QUALIFICATION.get(env.WAKE_QUALIFICATION.idFromName('isolated:'+env.WAKE_QUALIFICATION_ID)).fetch(req);}catch{return hidden();}
}};
