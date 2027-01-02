'use strict';
// Actual relay route, Node WebAuthn cryptography and two durable local SQLite
// files exercise the exact retained-head/step admission contract. These files
// model separate durable observers, not hosted/cloud independence.
const test=require('node:test'),assert=require('node:assert/strict');
const {generateKeyPairSync,sign,verify,createHash,randomBytes}=require('node:crypto');
const {mkdtempSync,rmSync,readFileSync}=require('node:fs'),{tmpdir}=require('node:os'),{join}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const issuer=require('./relay-wake-issuer'),targetModule=require('./relay-wake-target-proof');
const sha=x=>createHash('sha256').update(x).digest('hex'),id=()=>randomBytes(16).toString('hex'),wire=x=>Buffer.from(JSON.stringify(x));
function key(){const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {privateKey,publicKey,pkcs8:privateKey.export({type:'pkcs8',format:'der'}).toString('hex'),spki:publicKey.export({type:'spki',format:'der'}).toString('base64url'),
 raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),
 sign:p=>sign('sha256',p,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};}
function assertion(pin,ticket,passkey,{origin=pin.origin,flags=5,challenge=ticket.challenge,authLength=37}={}){
 const auth=Buffer.alloc(authLength);createHash('sha256').update(new URL(origin).hostname).digest().copy(auth);auth[32]=flags;
 const client=wire({type:'webauthn.get',origin,challenge,crossOrigin:false});
 return {credentialId:pin.credentialId,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),passkey.privateKey).toString('base64url')};
}
function harness({fault=null,roundtrip=false,roundtripFault=null}={}){
 const folder=mkdtempSync(join(tmpdir(),'ytmr-relay-wake-floor-')),floorFile=join(folder,'floor.sqlite'),retainedFile=join(folder,'retained.sqlite');
 const floor=new DatabaseSync(floorFile),retained=new DatabaseSync(retainedFile);
 for(const db of [floor,retained])db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL');
 const passkey=key(),device=key(),broker=key(),issuerKey=key(),floorKey=key(),retainedKey=key(),nonceKey=key();let at=1800000000000;
 const binding={roomScope:sha('synthetic-room'),scope:id(),instance:id(),role:'agent',ownerScope:id(),ownerPin:{credentialId:randomBytes(32).toString('base64url'),publicKey:passkey.spki,origin:'https://owner.fixture.invalid'},devicePublicKey:device.raw,brokerOrigin:'https://broker.fixture.invalid',brokerPublicKey:broker.raw,clientOrigin:'chrome-extension://'+'a'.repeat(32),issuerPublicKey:issuerKey.raw,qualificationDigest:sha('fictional-qualified'),qualificationExpiresAt:at+900000,consentGeneration:2,generation:0,active:true};
 const head={sequence:0,digest:sha('retained-genesis')};
 floor.exec('CREATE TABLE state(id INTEGER PRIMARY KEY,binding TEXT NOT NULL,head TEXT NOT NULL);CREATE TABLE tickets(nonce TEXT PRIMARY KEY,approval TEXT NOT NULL,ticket TEXT NOT NULL,session TEXT NOT NULL,phase TEXT NOT NULL,assertion TEXT,envelope TEXT);CREATE TABLE steps(sequence INTEGER PRIMARY KEY,digest TEXT NOT NULL,request TEXT NOT NULL,operation TEXT NOT NULL)');
 retained.exec('CREATE TABLE retained(id INTEGER PRIMARY KEY,head TEXT NOT NULL)');
 floor.prepare('INSERT INTO state VALUES(1,?,?)').run(JSON.stringify(binding),JSON.stringify(head));retained.prepare('INSERT INTO retained VALUES(1,?)').run(JSON.stringify(head));
 const signed=(body,k,payload)=>({...body,signature:k.sign(payload(body))}),live=()=>{const x=floor.prepare('SELECT * FROM state WHERE id=1').get();return {binding:JSON.parse(x.binding),head:JSON.parse(x.head)};};
 const lookup=t=>floor.prepare('SELECT * FROM tickets WHERE nonce=?').get(t);
 let calls=0,ownerAllowed=true,targetAllowed=true,hook=null;
 const callbacks={issuerPkcs8Hex:issuerKey.pkcs8,floorPublicKey:floorKey.raw,retainedHeadPublicKey:retainedKey.raw,clock:()=>at,
  readBinding:async q=>{calls++;const s=live(),body={roomScope:q.roomScope,role:q.role,binding:s.binding,bindingDigest:issuer.bindingDigest(s.binding),head:s.head,observedAt:at,expiresAt:at+10000};return signed(body,floorKey,issuer.bindingReceiptPayload);},
  readRetainedHead:async q=>{calls++;const h=JSON.parse(retained.prepare('SELECT head FROM retained WHERE id=1').get().head),body={...q,head:h,observedAt:at,expiresAt:at+10000};return signed(body,retainedKey,issuer.headReceiptPayload);},
  verifyTargetIdentity:async ({session,binding:observed,bindingDigest})=>{calls++;
   if(fault==='mutate_signed_binding')observed.scope=id();
   return targetAllowed&&session.roomScope===binding.roomScope&&session.role===binding.role&&observed.devicePublicKey===binding.devicePublicKey&&observed.ownerPin.publicKey===binding.ownerPin.publicKey&&issuer.bindingDigest(observed)===bindingDigest;},
  commitStep:async(req,op)=>{
   calls++;assert.equal(req.operationDigest,sha(wire(op)));const after=issuer.nextHead(req);floor.exec('BEGIN IMMEDIATE');
   try{
    const s=live();assert.deepEqual(s.head,req.priorHead);assert.equal(issuer.bindingDigest(s.binding),req.bindingDigest);assert.equal(op.approval.generation,s.binding.generation+1);
    const {approval:a,ticket:t}=op;let row=lookup(t.nonce);
    const sameTicket=()=>{assert(row);assert.equal(row.approval,JSON.stringify(a));assert.equal(row.ticket,JSON.stringify(t));assert.equal(row.session,req.sessionDigest);};
    if(req.step==='reserve-ticket'){assert(!row);floor.prepare('INSERT INTO tickets VALUES(?,?,?,?,?,?,?)').run(t.nonce,JSON.stringify(a),JSON.stringify(t),req.sessionDigest,'ticket',null,null);}
    else if(req.step==='consume-ticket'){sameTicket();assert.equal(row.phase,'ticket');floor.prepare('UPDATE tickets SET phase=? WHERE nonce=?').run('consumed',t.nonce);}
    else if(req.step==='reserve-issuance'){sameTicket();assert.equal(row.phase,'consumed');assert.match(op.assertionDigest,/^[a-f0-9]{64}$/);floor.prepare('UPDATE tickets SET phase=?,assertion=? WHERE nonce=?').run('reserved',op.assertionDigest,t.nonce);}
    else if(req.step==='commit-issuance'){
     sameTicket();assert.equal(row.phase,'reserved');assert.equal(row.assertion,op.assertionDigest);
     floor.prepare('UPDATE tickets SET phase=?,envelope=? WHERE nonce=?').run('committed',JSON.stringify(op.envelope),t.nonce);s.binding.generation=a.generation;
    }else throw Error('Unexpected step');
    floor.prepare('INSERT INTO steps VALUES(?,?,?,?)').run(after.sequence,after.digest,JSON.stringify(req),JSON.stringify(op));
    floor.prepare('UPDATE state SET binding=?,head=? WHERE id=1').run(JSON.stringify(s.binding),JSON.stringify(after));floor.exec('COMMIT');
   }catch(e){floor.exec('ROLLBACK');throw e;}
   if(fault==='stale_retained'&&req.step==='commit-issuance'){}else retained.prepare('UPDATE retained SET head=? WHERE id=1').run(JSON.stringify(after));
   if(hook)hook(req.step);
   if(fault==='lost_commit'&&req.step==='commit-issuance')throw Error('Lost synthetic commit acknowledgment');
   return signed({requestDigest:issuer.stepDigest(req),head:after,observedAt:at,expiresAt:at+10000},floorKey,issuer.stepReceiptPayload);
  },
  readCommitted:async q=>{
   calls++;const rows=floor.prepare("SELECT envelope FROM tickets WHERE phase='committed'").all();
   if(!rows.some(x=>sha(x.envelope)===q.envelopeDigest))return null;
   return signed({...q,head:live().head,observedAt:at,expiresAt:at+10000},floorKey,issuer.committedReceiptPayload);
  }};
 const phone={joined:true,readyState:1},peer={joined:true,readyState:1},room={phones:new Set([phone]),agent:peer,native:null},messages=[];
 const nonceFile=join(folder,'target-nonce.sqlite'),nonceDb=roundtrip?new DatabaseSync(nonceFile):null;
 if(nonceDb)nonceDb.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;CREATE TABLE nonce(nonce TEXT PRIMARY KEY,digest TEXT NOT NULL,phase TEXT NOT NULL,receipt TEXT NOT NULL)');
 let router,consumes=0,reserves=0,targetProof=null;
 const replyTarget=(ws,msg)=>router.handleTarget({room,ws,roleName:'agent',msg,rawLength:1024,limited:false,roomScope:binding.roomScope});
 const send=(ws,data)=>{
   messages.push({ws,data});
   if(data.type==='wake_target_proof_challenge'){
     assert.equal(ws,peer);const c=data.challenge,r=data.reservation;
     assert.equal(r.challengeDigest,targetModule.challengeDigest(c));assert.equal(c.ownerPinDigest,sha(wire([binding.ownerPin.credentialId,binding.ownerPin.publicKey,binding.ownerPin.origin])));
     assert.equal(c.clientOrigin,binding.clientOrigin);assert.equal(c.headDigest,live().head.digest);
     const response={type:'wake_target_proof_result',nonce:c.nonce,signature:device.sign(targetModule.payload(c))};
     if(roundtripFault==='wrong_domain')response.signature=device.sign(wire(['YTM_WAKE_ENROLL_P256_V2','device-possession',c.nonce]));
     if(roundtripFault==='wrong_socket'){replyTarget({joined:true,readyState:1},response);at=c.expiresAt+1;}
     if(roundtripFault==='replaced'){room.agent={joined:true,readyState:1};replyTarget(peer,response);router.disconnect(peer);return true;}
     replyTarget(peer,response);replyTarget(peer,response); // exact replay must not consume again
   }
   return true;
 };
 if(roundtrip){
   const issue=(c,phase,previous)=>signed({challengeDigest:targetModule.challengeDigest(c),nonce:c.nonce,phase,previousReceiptDigest:previous,observedAt:at,expiresAt:c.expiresAt},nonceKey,targetModule.receiptPayload);
   const lookupNonce=n=>nonceDb.prepare('SELECT * FROM nonce WHERE nonce=?').get(n);
   targetProof=targetModule.createWakeTargetProof({send,floorPublicKey:floorKey.raw,retainedHeadPublicKey:retainedKey.raw,nonceFloorPublicKey:nonceKey.raw,readRetainedHead:callbacks.readRetainedHead,clock:()=>at,
     reserveChallenge:async c=>{
       reserves++;const r=issue(c,'reserved',null);nonceDb.exec('BEGIN IMMEDIATE');try{assert(!lookupNonce(c.nonce));nonceDb.prepare('INSERT INTO nonce VALUES(?,?,?,?)').run(c.nonce,r.challengeDigest,'reserved',JSON.stringify(r));nonceDb.exec('COMMIT');}catch(e){nonceDb.exec('ROLLBACK');throw e;}
       assert.equal(lookupNonce(c.nonce).receipt,JSON.stringify(r));return r;
     },
     consumeChallenge:async(c,r)=>{
       consumes++;const out=issue(c,'consumed',targetModule.receiptDigest(r));nonceDb.exec('BEGIN IMMEDIATE');try{
         assert.equal(lookupNonce(c.nonce)?.receipt,JSON.stringify(r));
         assert.equal(nonceDb.prepare("UPDATE nonce SET phase='consumed',receipt=? WHERE nonce=? AND digest=? AND phase='reserved'").run(JSON.stringify(out),c.nonce,out.challengeDigest).changes,1);nonceDb.exec('COMMIT');
       }catch(e){nonceDb.exec('ROLLBACK');throw e;}
       assert.equal(lookupNonce(c.nonce).receipt,JSON.stringify(out));
       if(roundtripFault==='retained_drift')retained.prepare('UPDATE retained SET head=? WHERE id=1').run(JSON.stringify({sequence:999,digest:sha('drift')}));
       if(roundtripFault==='lost_consume')throw Error('Synthetic lost durable consume ACK');
       return out;
     }});
   callbacks.verifyTargetIdentity=targetProof.verifyTargetIdentity;
 }
 const cap=issuer.createRelayWakeIssuer(callbacks);router=issuer.createWakeOwnerRouter(send,{issuer:cap,...(targetProof?{targetProof}:{})});
 const opts={roomScope:binding.roomScope,verifyOwner:()=>ownerAllowed};
 const handle=(msg,ws=phone,role='phone',owner=true)=>router.handle(room,ws,role,owner,{type:'wake_owner_request',request:id(),target:'agent',...msg},1024,false,opts);
 const begin=async()=>{await handle({action:'begin'});return messages.at(-1)?.data;};
 const complete=(ticket,proof=assertion(binding.ownerPin,ticket,passkey))=>handle({action:'complete',ticketNonce:ticket.nonce,assertion:proof});
 const close=()=>{floor.close();retained.close();nonceDb?.close();rmSync(folder,{recursive:true,force:true});};
 return {binding,issuerKey,passkey,room,phone,peer,messages,begin,complete,handle,router,close,live,lookup,opts,nonceFile,replyTarget,nonceRows:()=>nonceDb?.prepare('SELECT * FROM nonce').all(),get reserves(){return reserves;},get consumes(){return consumes;},get calls(){return calls;},set hook(fn){hook=fn;},set ownerAllowed(v){ownerAllowed=v;},set targetAllowed(v){targetAllowed=v;}};
}
test('real owner relay boundary + durable signed independent head + exact WebAuthn/issuer envelope, one-use and target only',async()=>{
 const h=harness();
 try{
  const start=await h.begin();assert(start.ticket);assert.equal(start.credentialId,h.binding.ownerPin.credentialId);assert.equal(h.lookup(start.ticket.nonce).phase,'ticket');
  await h.complete(start.ticket);
  const delivered=h.messages.find(x=>x.data.type==='wake_issuer_envelope');assert(delivered);assert.equal(delivered.ws,h.peer);
  assert.equal(h.messages.at(-1).data.status,'issuer_envelope_forwarded');assert(!h.messages.some(x=>x.ws===h.phone&&x.data.envelope));
  const e=delivered.data.envelope;assert.equal(e.approval.generation,1);assert.equal(h.live().binding.generation,1);assert.equal(h.live().head.sequence,4);
  assert.equal(h.lookup(start.ticket.nonce).phase,'committed');
  const ownerProof=await import('./relay-scheduler-worker/wake-owner-approval-fixture.mjs');
  const fixture=ownerProof.createWakeOwnerApprovalFixture({owner:{scope:h.binding.ownerScope,...h.binding.ownerPin},
    installation:{scope:h.binding.scope,instance:h.binding.instance,role:h.binding.role,brokerPublicKey:h.binding.brokerPublicKey},brokerOrigin:h.binding.brokerOrigin,
    reserve:async()=>true,consume:async()=>true,confirm:async()=>true,verifyAssertion:async()=>true,clock:()=>e.approval.issuedAt,nonce:()=>start.ticket.nonce});
  assert.deepEqual(await fixture.begin(e.approval),start.ticket,'existing exact purpose-bound owner challenge wire');
  const p=await import('./relay-scheduler-worker/wake-enrollment-p256-fixture.mjs'),q=await import('./relay-scheduler-worker/wake-issued-grant-fixture.mjs');
  assert.deepEqual(issuer.approvalPayload(e.approval),Buffer.from(p.ownerApprovalPayload(e.approval)));
  assert.deepEqual(issuer.issuerEnvelopePayload(e),Buffer.from(q.wakeIssuerEnvelopePayload(e)));
  assert(verify('sha256',issuer.approvalPayload(e.approval),{key:h.issuerKey.publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(e.approvalSignature,'hex')));
  assert(verify('sha256',issuer.issuerEnvelopePayload(e),{key:h.issuerKey.publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(e.signature,'hex')));
  const count=h.calls;await h.complete(start.ticket);assert.equal(h.calls,count);assert.equal(h.messages.filter(x=>x.data.type==='wake_issuer_envelope').length,1);
 }finally{h.close();}
});
test('bad passkey consumes durable ticket; retained head drift, lost commit ACK or session replacement release no issuer envelope',async()=>{
 const bad=harness();try{
  const first=await bad.begin();await bad.complete(first.ticket,assertion(bad.binding.ownerPin,first.ticket,bad.passkey,{flags:1}));
  assert.equal(bad.lookup(first.ticket.nonce).phase,'consumed');assert.equal(bad.live().binding.generation,0);
  await bad.complete(first.ticket);assert(!bad.messages.some(x=>x.data.type==='wake_issuer_envelope'));
 }finally{bad.close();}
 for(const fault of ['stale_retained','lost_commit']){
  const h=harness({fault});try{const first=await h.begin();await h.complete(first.ticket);assert.equal(h.lookup(first.ticket.nonce).phase,'committed');assert.equal(h.live().binding.generation,1);assert(!h.messages.some(x=>x.data.type==='wake_issuer_envelope'));}finally{h.close();}
 }
 const h=harness();try{const first=await h.begin();h.hook=step=>{if(step==='reserve-issuance')h.room.agent={joined:true,readyState:1};};await h.complete(first.ticket);assert.equal(h.lookup(first.ticket.nonce).phase,'reserved');assert(!h.messages.some(x=>x.data.type==='wake_issuer_envelope'));}finally{h.close();}
 const disconnected=harness();try{const first=await disconnected.begin();disconnected.router.disconnect(disconnected.peer);const count=disconnected.calls;await disconnected.complete(first.ticket);assert.equal(disconnected.calls,count);assert.equal(disconnected.lookup(first.ticket.nonce).phase,'ticket');assert(!disconnected.messages.some(x=>x.data.type==='wake_issuer_envelope'));}finally{disconnected.close();}

});
test('actual relay default closed, guests and wire-selected keys cannot reach issuance floor',async()=>{
 const h=harness();try{
  const disabled=issuer.createWakeOwnerRouter((ws,data)=>{h.messages.push({ws,data});return true;});
  await disabled.handle(h.room,h.phone,'phone',true,{type:'wake_owner_request',request:id(),target:'agent',action:'begin'},512,false,h.opts);
  assert.match(h.messages.at(-1).data.error,/unavailable/);assert.equal(h.calls,0);
  await h.handle({action:'begin'},h.phone,'phone',false);assert.equal(h.calls,0);
  await h.handle({action:'begin',ownerPin:h.binding.ownerPin});assert.equal(h.calls,0);
  h.targetAllowed=false;await h.begin();assert(!h.messages.at(-1).data.ticket);assert(!h.messages.some(x=>x.data.type==='wake_issuer_envelope'));
  const source=readFileSync(join(__dirname,'server.js'),'utf8');assert(source.includes("createWakeOwnerRouter(send)")&&source.includes("if(msg.type==='wake_owner_request')")&&source.includes('databaseReady&&databaseRouter?.uncertain()===false'));
 }finally{h.close();}
});

test('owner assertion rejects unexpected attestation/extensions and trailing authenticator bytes',async()=>{
 for(const opts of [{flags:0x45},{flags:0x85},{authLength:38}]){
  const h=harness();try{const start=await h.begin();assert(start.ticket);
   const bad=assertion(h.binding.ownerPin,start.ticket,h.passkey,opts);
   assert.equal(issuer.verifyOwnerAssertion(bad,h.binding.ownerPin,start.ticket.challenge),false);
   await h.complete(start.ticket,bad);assert(!h.messages.some(x=>x.data.type==='wake_issuer_envelope'));assert.equal(h.lookup(start.ticket.nonce).phase,'consumed');
  }finally{h.close();}
 }
});

test('a target adapter cannot mutate an independently signed binding during asynchronous verification',async()=>{
 const h=harness({fault:'mutate_signed_binding'});try{const result=await h.begin();assert(!result?.ticket);assert.equal(h.live().head.sequence,0);assert(!h.messages.some(x=>x.data.type==='wake_issuer_envelope'));}finally{h.close();}
});

test('actual issuer owner route performs third-purpose same-target proof before durable enrollment; replay and reopen exact nonce',async()=>{
 const h=harness({roundtrip:true});try{const start=await h.begin();assert(start.ticket);await h.complete(start.ticket);assert(h.messages.some(x=>x.data.type==='wake_issuer_envelope'&&x.ws===h.peer));
  const challenges=h.messages.filter(x=>x.data.type==='wake_target_proof_challenge');assert(challenges.length>=3);assert(challenges.every(x=>x.ws===h.peer));assert.equal(h.reserves,h.consumes);assert.equal(h.reserves,challenges.length);
  const old=h.consumes;h.replyTarget(h.peer,{type:'wake_target_proof_result',nonce:challenges[0].data.challenge.nonce,signature:'0'.repeat(128)});assert.equal(h.consumes,old);
  const reopened=new DatabaseSync(h.nonceFile);try{const rows=reopened.prepare('SELECT phase FROM nonce').all();assert.equal(rows.length,old);assert(rows.every(x=>x.phase==='consumed'));}finally{reopened.close();}
 }finally{h.close();}
});
test('wrong-purpose proof, wrong socket/expired response, replaced target and stale or ambiguous durable floor never produce owner ticket',async()=>{
 for(const fault of ['wrong_domain','wrong_socket','replaced','retained_drift','lost_consume']){const h=harness({roundtrip:true,roundtripFault:fault});try{const start=await h.begin();assert(!start?.ticket,fault);assert(!h.messages.some(x=>x.data.type==='wake_issuer_envelope'),fault);assert.equal(h.live().head.sequence,0);assert.equal(h.reserves,1);
  const shouldConsume=['wrong_domain','retained_drift','lost_consume'].includes(fault);assert.equal(h.consumes,shouldConsume?1:0,fault);assert.equal(h.nonceRows()[0].phase,shouldConsume?'consumed':'reserved',fault);
 }finally{h.close();}}
});
test('production default target-proof result route is closed even on a current authenticated target',()=>{
 const disabled=issuer.createWakeOwnerRouter(()=>{throw Error('Unexpected send');});assert.equal(disabled.handleTarget({msg:{type:'wake_target_proof_result',nonce:id(),signature:'0'.repeat(128)},roleName:'agent'}),true);
});

test('phone reconstructs exact installation approval before prompting for a passkey',async()=>{
 const source=require('node:fs').readFileSync(__dirname+'/phone/js/connection.js','utf8');
 for(const mismatch of [true,false]){
  const h=harness({roundtrip:true});
  try{
   const b=structuredClone(h.binding),events=new EventTarget();
   if(mismatch)b.devicePublicKey=key().raw;
   let prompts=0;
   const socket=Object.assign(events,{readyState:1,send:async text=>{
    await h.handle(JSON.parse(text));
    events.dispatchEvent(Object.assign(new Event('message'),{data:JSON.stringify(h.messages.at(-1).data)}));
   }});
   const window={};window.top=window;
   const approve=require('node:vm').runInNewContext(source.slice(source.indexOf('async function approveDesktopWake'))+'\napproveDesktopWake',{
    crypto:globalThis.crypto,structuredClone,TextEncoder,atob,btoa,setTimeout,clearTimeout,
    location:new URL(b.ownerPin.origin),Date:{now:()=>1800000000000},isSecureContext:true,document:{hidden:false},window,
    navigator:{credentials:{get:async({publicKey})=>{
     prompts++;assert.equal(publicKey.userVerification,'required');
     const a=assertion(b.ownerPin,{challenge:Buffer.from(publicKey.challenge).toString('base64url')},h.passkey);
     return {type:'public-key',rawId:publicKey.allowCredentials[0].id,response:Object.fromEntries(Object.entries(a).map(([k,v])=>[k,Buffer.from(v,'base64url')]))};
    }}}
   });
   const pending=approve({socket,binding:b,stillOwner:()=>true,confirmTarget:()=>true});
   if(mismatch){await assert.rejects(pending);assert.equal(prompts,0);}
   else{assert.equal(await pending,'issuer_envelope_forwarded');assert.equal(prompts,1);}
  }finally{h.close();}
 }
});
