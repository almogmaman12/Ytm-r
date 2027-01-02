'use strict';
// Exact owner-passkey -> retained issuance -> issuer envelope boundary.
// The live relay currently supplies no qualified independent floor adapter or
// trusted installation binding; the socket route stays closed. No generic
// signing, DB write fallback, owner/role inference, or broker call.
const {createHash,createPrivateKey,createPublicKey,randomBytes,sign,verify}=require('node:crypto');
const DOMAIN='YTM_WAKE_RELAY_ISSUER_FLOOR_V1',MAX=Number.MAX_SAFE_INTEGER;
const HEX=/^[a-f0-9]{32}$/,HASH=/^[a-f0-9]{64}$/,KEY=/^04[a-f0-9]{128}$/,SIG=/^[a-f0-9]{128}$/;
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const is=(x,re)=>typeof x==='string'&&re.test(x),time=x=>Number.isSafeInteger(x)&&x>=0,pos=x=>time(x)&&x>0;
const digest=x=>createHash('sha256').update(x).digest('hex'),wire=x=>Buffer.from(JSON.stringify(x),'utf8'),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const nonce=()=>randomBytes(16).toString('hex');
// Provider results and socket assertion values are detached before checks or
// awaits. A buggy adapter must not mutate signed evidence after verification.
function snapshot(value){
 const copy=structuredClone(value);
 const freeze=x=>{if(x&&typeof x==='object'){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;};
 return freeze(copy);
}
const role=x=>x==='agent'||x==='native';
function secureOrigin(x){try{const u=new URL(x);return u.protocol==='https:'&&u.origin===x&&!u.username&&!u.password;}catch{return false;}}
function checkedClientOrigin(x,r){return r==='agent'?typeof x==='string'&&/^chrome-extension:\/\/[a-p]{32}$/.test(x):secureOrigin(x);}
function decode(v,max){
 if(typeof v!=='string'||!v.length||v.length>Math.ceil(max*4/3)+2||!/^[A-Za-z0-9_-]+$/.test(v))throw Error('Invalid passkey encoding');
 const b=Buffer.from(v,'base64url');if(!b.length||b.length>max||b.toString('base64url')!==v)throw Error('Noncanonical passkey encoding');
 return b;
}
function rawPublic(k){
 const j=k.export({format:'jwk'});if(j.kty!=='EC'||j.crv!=='P-256')throw Error('Wrong issuer key');
 const x=Buffer.from(j.x,'base64url'),y=Buffer.from(j.y,'base64url');if(x.length!==32||y.length!==32)throw Error('Invalid issuer public point');
 return Buffer.concat([Buffer.from([4]),x,y]).toString('hex');
}
function point(k){
 if(!is(k,KEY))throw Error('Invalid public point');const raw=Buffer.from(k,'hex');
 return createPublicKey({key:{kty:'EC',crv:'P-256',x:raw.subarray(1,33).toString('base64url'),y:raw.subarray(33,65).toString('base64url')},format:'jwk'});
}
function verifyPoint(pub,sig,payload){try{return is(sig,SIG)&&verify('sha256',payload,{key:point(pub),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'hex'));}catch{return false;}}
function issuerSigner(raw){
 // A dedicated exact DER PKCS8 key; existing release, room, scheduler,
 // broker or passkey credentials are never accepted as a substitute.
 if(typeof raw!=='string'||raw.length<128||raw.length>1024||raw.length%2||!/^[a-f0-9]+$/.test(raw))throw Error('Dedicated issuer key required');
 const b=Buffer.from(raw,'hex');
 try{
  const k=createPrivateKey({key:b,format:'der',type:'pkcs8'}),canonical=k.export({format:'der',type:'pkcs8'});
  try{if(!Buffer.from(canonical).equals(b)||k.asymmetricKeyType!=='ec'||k.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw Error('Invalid issuer key');}
  finally{canonical.fill(0);}
  const publicKey=rawPublic(createPublicKey(k));
  return Object.freeze({publicKey,sign:payload=>sign('sha256',payload,{key:k,dsaEncoding:'ieee-p1363'}).toString('hex')});
 }finally{b.fill(0);}
}
function strictDerSignature(der){
 let i=0;if(der.length<8||der.length>72||der[i++]!==0x30||der[i++]!==der.length-2)throw Error('Invalid passkey signature');
 function integer(){
  if(der[i++]!==2)throw Error('Invalid passkey signature');
  let count=der[i++];if(!count||count>33||i+count>der.length||der[i]&0x80)throw Error('Invalid passkey signature');
  if(count>1&&der[i]===0){if(!(der[i+1]&0x80))throw Error('Nonminimal passkey signature');i++;count--;}
  if(count>32)throw Error('Invalid passkey signature');const out=Buffer.alloc(32);der.copy(out,32-count,i,i+count);i+=count;return out;
 }
 const r=integer(),s=integer();if(i!==der.length)throw Error('Invalid passkey signature');return Buffer.concat([r,s]);
}
function validOwnerPin(pin){
 try{
  if(!exact(pin,['credentialId','publicKey','origin'])||!secureOrigin(pin.origin)||decode(pin.credentialId,1024).length<16)return false;
  const b=decode(pin.publicKey,512),k=createPublicKey({key:b,format:'der',type:'spki'});
  return k.asymmetricKeyType==='ec'&&k.asymmetricKeyDetails?.namedCurve==='prime256v1'&&k.export({format:'der',type:'spki'}).equals(b);
 }catch{return false;}
}
function verifyOwnerAssertion(assertion,pin,challenge){
 try{
  if(!validOwnerPin(pin)||!exact(assertion,['credentialId','authenticatorData','clientDataJSON','signature'])||assertion.credentialId!==pin.credentialId||decode(challenge,32).length!==32)return false;
  const auth=decode(assertion.authenticatorData,1024),client=decode(assertion.clientDataJSON,4096),signature=strictDerSignature(decode(assertion.signature,72));
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(client)),u=new URL(pin.origin);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||parsed.type!=='webauthn.get'||parsed.challenge!==challenge||parsed.origin!==pin.origin||(Object.hasOwn(parsed,'crossOrigin')&&parsed.crossOrigin!==false)||Object.hasOwn(parsed,'topOrigin')||
    auth.length!==37||(auth[32]&5)!==5||(auth[32]&0xc0)!==0||!auth.subarray(0,32).equals(createHash('sha256').update(u.hostname).digest()))return false;
  const pub=createPublicKey({key:decode(pin.publicKey,512),format:'der',type:'spki'});
  return verify('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),{key:pub,dsaEncoding:'ieee-p1363'},signature);
 }catch{return false;}
}
const bindingFields=['roomScope','scope','instance','role','ownerScope','ownerPin','devicePublicKey','brokerOrigin','brokerPublicKey','clientOrigin','issuerPublicKey','qualificationDigest','qualificationExpiresAt','consentGeneration','generation','active'];
const headFields=['sequence','digest'];
function validHead(h){return exact(h,headFields)&&time(h.sequence)&&is(h.digest,HASH);}
const headEqual=(a,b)=>validHead(a)&&validHead(b)&&a.sequence===b.sequence&&a.digest===b.digest;
function validBinding(b,issuer,floorKey,retainedKey,at){
 if(!exact(b,bindingFields)||!is(b.roomScope,HASH)||!['scope','instance','ownerScope'].every(k=>is(b[k],HEX))||
  !role(b.role)||!validOwnerPin(b.ownerPin)||!is(b.devicePublicKey,KEY)||!is(b.brokerPublicKey,KEY)||b.issuerPublicKey!==issuer||
  !secureOrigin(b.brokerOrigin)||b.ownerPin.origin===b.brokerOrigin||!checkedClientOrigin(b.clientOrigin,b.role)||b.clientOrigin===b.ownerPin.origin||b.clientOrigin===b.brokerOrigin||
  !is(b.qualificationDigest,HASH)||!time(b.qualificationExpiresAt)||at>=b.qualificationExpiresAt||!pos(b.consentGeneration)||!time(b.generation)||b.generation>=MAX||b.active!==true)return false;
 const owner=rawPublic(createPublicKey({key:decode(b.ownerPin.publicKey,512),format:'der',type:'spki'}));
 return new Set([owner,b.devicePublicKey,b.brokerPublicKey,issuer,floorKey,retainedKey]).size===6;
}
const approvalFields=['scope','instance','role','devicePublicKey','brokerPublicKey','generation','grantId','approvalId','issuedAt','expiresAt','grantExpiresAt'];
const approvalPayload=a=>wire(['YTM_WAKE_ENROLL_P256_V2','owner-approval',...approvalFields.map(k=>a[k])]);
const issuerEnvelopePayload=e=>wire(['YTM_WAKE_ISSUER_ENVELOPE_P256_V1',e.ownerScope,e.brokerOrigin,e.issuerPublicKey,e.ticketNonce,e.ticketChallenge,e.ticketExpiresAt,approvalPayload(e.approval).toString('utf8'),e.approvalSignature]);
const bindingDigest=b=>digest(wire(bindingFields.map(k=>k==='ownerPin'?[b[k].credentialId,b[k].publicKey,b[k].origin]:b[k])));
const roster=x=>Object.freeze({roomScope:x.roomScope,role:x.role,ownerSessionId:x.ownerSessionId,targetSessionId:x.targetSessionId});
function validSession(x){return exact(x,['roomScope','role','ownerSessionId','targetSessionId'])&&is(x.roomScope,HASH)&&role(x.role)&&is(x.ownerSessionId,HEX)&&is(x.targetSessionId,HEX)&&x.ownerSessionId!==x.targetSessionId;}
function boundChallenge(b,a,n,e){
 return createHash('sha256').update(wire(['YTM_WAKE_OWNER_WEBAUTHN_V1',b.ownerScope,b.ownerPin.credentialId,b.ownerPin.publicKey,b.ownerPin.origin,b.brokerOrigin,approvalPayload(a).toString('utf8'),n,e])).digest('base64url');
}
// Independent floor signatures are purpose-bound to the exact current
// canonical binding/head or step. Distinct public keys identify separately
// retained floor and head observers; actual provider independence is still a
// mandatory qualification prerequisite, not inferred from two keys.
const bindingReceiptPayload=r=>wire([DOMAIN,'binding',r.roomScope,r.role,r.bindingDigest,r.head.sequence,r.head.digest,r.observedAt,r.expiresAt]);
const headReceiptPayload=r=>wire([DOMAIN,'retained-head',r.roomScope,r.role,r.head.sequence,r.head.digest,r.observedAt,r.expiresAt]);
const stepDigest=r=>digest(wire([DOMAIN,'step',r.roomScope,r.role,r.sessionDigest,r.bindingDigest,r.step,r.priorHead.sequence,r.priorHead.digest,r.operationDigest]));
const nextHead=r=>({sequence:r.priorHead.sequence+1,digest:digest(wire([DOMAIN,'next-head',r.priorHead.digest,r.priorHead.sequence+1,stepDigest(r)]))});
const stepReceiptPayload=r=>wire([DOMAIN,'committed-step',r.requestDigest,r.head.sequence,r.head.digest,r.observedAt,r.expiresAt]);
const committedReceiptPayload=r=>wire([DOMAIN,'committed-issuance',r.roomScope,r.role,r.envelopeDigest,r.head.sequence,r.head.digest,r.observedAt,r.expiresAt]);
function freshReceipt(r,at){return time(r.observedAt)&&time(r.expiresAt)&&r.observedAt<=at&&at-r.observedAt<=15000&&at<r.expiresAt&&r.expiresAt-r.observedAt<=15000;}
const instances=new WeakSet(),targetVerifiers=new WeakMap();
function createRelayWakeIssuer({issuerPkcs8Hex,floorPublicKey,retainedHeadPublicKey,readBinding,readRetainedHead,commitStep,readCommitted,verifyTargetIdentity,clock=Date.now}={}){
 if(![readBinding,readRetainedHead,commitStep,readCommitted,verifyTargetIdentity,clock].every(x=>typeof x==='function')||!is(floorPublicKey,KEY)||!is(retainedHeadPublicKey,KEY)||floorPublicKey===retainedHeadPublicKey)throw Error('Qualified independent wake floor required');
 const signer=issuerSigner(issuerPkcs8Hex);if([floorPublicKey,retainedHeadPublicKey].includes(signer.publicKey))throw Error('Independent issuer key required');
 const pending=new Map(),MAX_PENDING=32,ttl=60000;
 const fail=()=>null;
 function sample(){let high=-1;return ()=>{const at=clock();if(!time(at)||at<high)throw Error('Wake issuer clock unconfirmed');high=at;return at;};}
 async function bounded(fn){let timer;const controller=new AbortController();try{return await Promise.race([Promise.resolve().then(()=>fn({signal:controller.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Wake floor timeout'));},4000);})]);}finally{clearTimeout(timer);controller.abort();}}
 async function retained(session,head,at){
  const r=snapshot(await bounded(ctx=>readRetainedHead({roomScope:session.roomScope,role:session.role},ctx))),when=at();
  return exact(r,['roomScope','role','head','observedAt','expiresAt','signature'])&&r.roomScope===session.roomScope&&r.role===session.role&&validHead(r.head)&&headEqual(r.head,head)&&freshReceipt(r,when)&&verifyPoint(retainedHeadPublicKey,r.signature,headReceiptPayload(r));
 }
 async function current(session,stillCurrent,at){
  if(!stillCurrent())return null;
  const r=snapshot(await bounded(ctx=>readBinding({roomScope:session.roomScope,role:session.role},ctx))),when=at();
  if(!exact(r,['roomScope','role','binding','bindingDigest','head','observedAt','expiresAt','signature'])||r.roomScope!==session.roomScope||r.role!==session.role||!validHead(r.head)||
    !validBinding(r.binding,signer.publicKey,floorPublicKey,retainedHeadPublicKey,when)||r.binding.roomScope!==session.roomScope||r.binding.role!==session.role||
    r.bindingDigest!==bindingDigest(r.binding)||!freshReceipt(r,when)||!verifyPoint(floorPublicKey,r.signature,bindingReceiptPayload(r))||
    !stillCurrent()||!await retained(session,r.head,at)||!stillCurrent()||
    await bounded(ctx=>verifyTargetIdentity({session,binding:r.binding,bindingDigest:r.bindingDigest,head:r.head,bindingReceipt:r},ctx))!==true||
    !await retained(session,r.head,at)||!stillCurrent()||!freshReceipt(r,at())||!validBinding(r.binding,signer.publicKey,floorPublicKey,retainedHeadPublicKey,at()))return null;
  return {binding:structuredClone(r.binding),bindingDigest:r.bindingDigest,head:structuredClone(r.head)};
 }
 function prune(at){for(const [n,p] of pending)if(p.ticket.expiresAt<=at||at<p.started)pending.delete(n);}
 async function step(p,kind,operation,stillCurrent,at){
  if(!stillCurrent()||at()>=p.ticket.expiresAt||p.head.sequence>=MAX)return false;
  const c=await current(p.session,stillCurrent,at);
  if(!c||c.bindingDigest!==p.bindingDigest||!headEqual(c.head,p.head)||!stillCurrent())return false;
  const req=Object.freeze({roomScope:p.session.roomScope,role:p.session.role,sessionDigest:p.sessionDigest,bindingDigest:p.bindingDigest,step:kind,
    priorHead:Object.freeze({...p.head}),operationDigest:digest(wire(operation))});
  const expected=nextHead(req);
  // Adapter MUST atomically append exact canonical operation, enforce the
  // prior head, consent/generation and one-use ticket rules, and return a
  // signed receipt only after durable commit. No retry after ambiguous ACK.
  const r=snapshot(await bounded(ctx=>commitStep(req,structuredClone(operation),ctx))),when=at();
  if(!exact(r,['requestDigest','head','observedAt','expiresAt','signature'])||r.requestDigest!==stepDigest(req)||!validHead(r.head)||!headEqual(r.head,expected)||
    !freshReceipt(r,when)||!verifyPoint(floorPublicKey,r.signature,stepReceiptPayload(r))||!await retained(p.session,expected,at)||!stillCurrent()||!freshReceipt(r,at())||at()>=p.ticket.expiresAt)return false;
  p.head=expected;return true;
 }
 async function begin(rawSession,stillCurrent){
  try{
   if(!validSession(rawSession)||typeof stillCurrent!=='function'||!stillCurrent())return fail();
   const session=roster(rawSession),at=sample(),started=at();prune(started);
   if(!time(started+ttl)||pending.size>=MAX_PENDING||[...pending.values()].some(x=>x.session.roomScope===session.roomScope&&x.session.role===session.role))return fail();
   // Reserve the in-process slot before any asynchronous work, so the same
   // room/target cannot start overlapping ticket reservations.
   const reservationId=nonce(),sentinel={session,ticket:{expiresAt:started+ttl},started};pending.set(reservationId,sentinel);
   let delivered=false;
   try{
    const c=await current(session,stillCurrent,at);if(!c||!stillCurrent()||pending.get(reservationId)!==sentinel||at()>=sentinel.ticket.expiresAt)return fail();
    const b=c.binding,now=at(),expiresAt=Math.min(now+ttl,b.qualificationExpiresAt),grantExpiresAt=Math.min(now+86400000,b.qualificationExpiresAt);
    if(expiresAt-now<1000||grantExpiresAt<expiresAt)return fail();
    const approval=Object.freeze({scope:b.scope,instance:b.instance,role:b.role,devicePublicKey:b.devicePublicKey,brokerPublicKey:b.brokerPublicKey,generation:b.generation+1,
      grantId:nonce(),approvalId:reservationId,issuedAt:now,expiresAt,grantExpiresAt});
    const ticket=Object.freeze({nonce:reservationId,expiresAt,challenge:boundChallenge(b,approval,reservationId,expiresAt)});
    const p={session,sessionDigest:digest(wire([session.roomScope,session.role,session.ownerSessionId,session.targetSessionId])),binding:b,bindingDigest:c.bindingDigest,head:c.head,approval,ticket,started,busy:true};
    pending.set(reservationId,p);
    if(!await step(p,'reserve-ticket',{approval,ticket},stillCurrent,at))return fail();
    p.busy=false;delivered=true;
    return Object.freeze({ticket,credentialId:b.ownerPin.credentialId,origin:b.ownerPin.origin,role:b.role,purpose:'wake-only-reconnect',grantId:approval.grantId,issuedAt:approval.issuedAt,grantExpiresAt});
   }finally{if(!delivered)pending.delete(reservationId);}
  }catch{return fail();}
 }
 async function complete(rawSession,ticketNonce,assertion,stillCurrent){
  if(!validSession(rawSession)||!is(ticketNonce,HEX)||typeof stillCurrent!=='function')return fail();
  const p=pending.get(ticketNonce);if(!p||p.busy||!same(p.session,roster(rawSession)))return fail();
  p.busy=true;
  // Any completion, even bad/cancelled input, closes this process-local
  // attempt. The independent floor is consumed before verification.
  try{
   const at=sample();let proof=null;try{proof=snapshot(assertion);}catch{}if(!stillCurrent()||at()>=p.ticket.expiresAt)return fail();
   if(!await step(p,'consume-ticket',{approval:p.approval,ticket:p.ticket},stillCurrent,at))return fail();
   if(!verifyOwnerAssertion(proof,p.binding.ownerPin,p.ticket.challenge)||!stillCurrent()||at()>=p.ticket.expiresAt)return fail();
   const assertionDigest=digest(wire([proof.credentialId,proof.authenticatorData,proof.clientDataJSON,proof.signature]));
   if(!await step(p,'reserve-issuance',{approval:p.approval,ticket:p.ticket,assertionDigest},stillCurrent,at))return fail();
   const approvalSignature=signer.sign(approvalPayload(p.approval));
   const unsigned=Object.freeze({ownerScope:p.binding.ownerScope,brokerOrigin:p.binding.brokerOrigin,issuerPublicKey:signer.publicKey,ticketNonce:p.ticket.nonce,ticketChallenge:p.ticket.challenge,ticketExpiresAt:p.ticket.expiresAt,approval:p.approval,approvalSignature});
   const envelope=Object.freeze({...unsigned,signature:signer.sign(issuerEnvelopePayload(unsigned))});
   const envelopeDigest=digest(wire(envelope));
   if(!verifyPoint(signer.publicKey,approvalSignature,approvalPayload(p.approval))||!verifyPoint(signer.publicKey,envelope.signature,issuerEnvelopePayload(envelope))||
    !await step(p,'commit-issuance',{approval:p.approval,ticket:p.ticket,assertionDigest,envelope},stillCurrent,at))return fail();
   // No release based solely on the CAS/transport response or the server's
   // signing key. Exact durable issuance readback plus independent current
   // retained head and actual owner+target session are required.
   const r=snapshot(await bounded(ctx=>readCommitted({roomScope:p.session.roomScope,role:p.session.role,envelopeDigest},ctx))),when=at();
   if(!exact(r,['roomScope','role','envelopeDigest','head','observedAt','expiresAt','signature'])||r.roomScope!==p.session.roomScope||r.role!==p.session.role||r.envelopeDigest!==envelopeDigest||
    !validHead(r.head)||!headEqual(r.head,p.head)||!freshReceipt(r,when)||!verifyPoint(floorPublicKey,r.signature,committedReceiptPayload(r))||
    !await retained(p.session,p.head,at)||!stillCurrent()||at()>=p.ticket.expiresAt)return fail();
   const after=await current(p.session,stillCurrent,at);
   if(!after||!headEqual(after.head,p.head)||after.binding.generation!==p.approval.generation||
    bindingDigest({...after.binding,generation:p.binding.generation})!==p.bindingDigest||!stillCurrent()||!freshReceipt(r,at())||at()>=p.ticket.expiresAt)return fail();
   return envelope;
  }catch{return fail();}
  finally{pending.delete(ticketNonce);}
 }
 function cancelSession(id){if(!is(id,HEX))return;for(const [n,p] of pending)if(p.session.ownerSessionId===id||p.session.targetSessionId===id)pending.delete(n);}
 const issuer=Object.freeze({begin,complete,cancelSession});instances.add(issuer);targetVerifiers.set(issuer,verifyTargetIdentity);return issuer;
}
// Real relay boundary: no wire request can choose a key, role outside the
// two current targets, scope, arbitrary payload, external origin or floor.
// Current production supplies no issuer; this handles the reserved command
// with a scoped unavailable response and touches no provider.
function createWakeOwnerRouter(send,{issuer=null,targetProof=null}={}){
 if(typeof send!=='function'||issuer!==null&&!instances.has(issuer)||targetProof!==null&&
   (!issuer||!require('./relay-wake-target-proof').isWakeTargetProof(targetProof)||targetVerifiers.get(issuer)!==targetProof.verifyTargetIdentity))throw Error('Unqualified wake owner route');
 const sessionIds=new WeakMap(),closed=new WeakSet(),idFor=ws=>{if(!sessionIds.has(ws))sessionIds.set(ws,nonce());return sessionIds.get(ws);};
 async function handle(room,ws,roleName,owner,msg,rawLength,limited,{roomScope,verifyOwner}={}){
  if(msg?.type!=='wake_owner_request')return false;
  if(roleName!=='phone'||owner!==true||!room?.phones?.has(ws)||ws?.joined!==true||ws.readyState!==1||!is(roomScope,HASH)||typeof verifyOwner!=='function'||verifyOwner()!==true||!time(rawLength)||rawLength>12288||limited)return true;
  const action=msg.action,reply=fields=>send(ws,{type:'wake_owner_result',request:msg.request,target:msg.target,...fields});
  if(!is(msg.request,HEX)||!role(msg.target)||!['begin','complete'].includes(action)||
    !exact(msg,action==='begin'?['type','request','target','action']:['type','request','target','action','ticketNonce','assertion']))return true;
  const peer=msg.target==='agent'?room.agent:room.native;
  const current=()=>!closed.has(ws)&&!closed.has(peer)&&verifyOwner()===true&&room.phones.has(ws)&&ws.joined===true&&ws.readyState===1&&peer?.joined===true&&peer.readyState===1&&(msg.target==='agent'?room.agent:room.native)===peer;
  if(!current())return true;
  if(!issuer){reply({error:'Wake enrollment unavailable until verified independent authority is ready.'});return true;}
  const s=roster({roomScope,role:msg.target,ownerSessionId:idFor(ws),targetSessionId:idFor(peer)});
  const release=targetProof?.bindSession(s,{owner:ws,target:peer,stillCurrent:current});
  if(targetProof&&!release){reply({error:'Wake enrollment target unavailable.'});return true;}
  let result;
  try{result=action==='begin'?await issuer.begin(s,current):await issuer.complete(s,msg.ticketNonce,msg.assertion,current);}
  finally{release?.();}
  if(!current())return true;
  if(!result)return reply({error:'Wake enrollment unconfirmed.'}),true;
  // Envelope goes only to the exact authenticated target, never the phone,
  // and only after independent durable commit; no detach or command.
  if(action==='complete'){
   if(!send(peer,{type:'wake_issuer_envelope',envelope:result}))reply({error:'Wake enrollment delivery unconfirmed.'});
   else reply({status:'issuer_envelope_forwarded'}); // socket send is not target acceptance
  }else reply(result);
  return true;
 }
 function handleTarget(input){if(input?.msg?.type!=='wake_target_proof_result')return false;
  return targetProof?targetProof.receive(input):true;
 }
 function disconnect(ws){if(!ws)return;closed.add(ws);targetProof?.disconnect(ws);const sid=sessionIds.get(ws);if(sid)issuer?.cancelSession(sid);}
 return Object.freeze({handle,handleTarget,disconnect});
}
module.exports={createRelayWakeIssuer,createWakeOwnerRouter,verifyOwnerAssertion,approvalPayload,issuerEnvelopePayload,bindingDigest,bindingReceiptPayload,headReceiptPayload,stepDigest,nextHead,stepReceiptPayload,committedReceiptPayload};
