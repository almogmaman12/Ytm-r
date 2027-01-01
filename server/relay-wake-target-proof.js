'use strict';
// A third narrow possession purpose. No grant, wake command, transport
// detachment, device bootstrap or generic signing. The only live relay
// caller constructs no enabled instance. All reserve/consume operations
// require a separately qualified fixed-purpose durable nonce authority.
const {createHash,createPublicKey,randomBytes,verify}=require('node:crypto');
const DOMAIN='YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1',RECEIPT='YTM_WAKE_TARGET_PIN_NONCE_FLOOR_V1';
const fields=['roomScope','scope','instance','role','ownerScope','ownerSessionId','targetSessionId','bindingDigest','headSequence','headDigest','ownerPinDigest','clientOrigin','brokerOrigin','devicePublicKey','brokerPublicKey','issuerPublicKey','consentGeneration','generation','qualificationDigest','nonce','issuedAt','expiresAt'];
const sf=['roomScope','role','ownerSessionId','targetSessionId'];
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const m=(x,r)=>typeof x==='string'&&r.test(x),short=/^[a-f0-9]{32}$/,hash=/^[a-f0-9]{64}$/,point=/^04[a-f0-9]{128}$/,sig=/^[a-f0-9]{128}$/;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const digest=x=>createHash('sha256').update(x).digest('hex'),wire=x=>Buffer.from(JSON.stringify(x)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validSession=s=>exact(s,sf)&&m(s.roomScope,hash)&&['agent','native'].includes(s.role)&&m(s.ownerSessionId,short)&&m(s.targetSessionId,short)&&s.ownerSessionId!==s.targetSessionId;
const sessionKey=s=>digest(wire(sf.map(k=>s[k])));
const ownerPinDigest=p=>digest(wire([p.credentialId,p.publicKey,p.origin]));
const payload=c=>wire([DOMAIN,...fields.map(k=>c[k])]);
const challengeDigest=c=>digest(payload(c));
const receiptPayload=r=>wire([RECEIPT,r.challengeDigest,r.nonce,r.phase,r.previousReceiptDigest,r.observedAt,r.expiresAt]);
const receiptDigest=r=>digest(wire([receiptPayload(r).toString('utf8'),r.signature]));
function ownerPublicPoint(pin){try{
 const key=createPublicKey({key:Buffer.from(pin.publicKey,'base64url'),format:'der',type:'spki'}),j=key.export({format:'jwk'});
 if(j.kty!=='EC'||j.crv!=='P-256')return null;
 return '04'+Buffer.from(j.x,'base64url').toString('hex')+Buffer.from(j.y,'base64url').toString('hex');
}catch{return null;}}
function verifyPoint(p,s,bytes){try{
 if(!m(p,point)||!m(s,sig))return false;const q=Buffer.from(p,'hex'),k=createPublicKey({key:{kty:'EC',crv:'P-256',x:q.subarray(1,33).toString('base64url'),y:q.subarray(33,65).toString('base64url')},format:'jwk'});
 return verify('sha256',bytes,{key:k,dsaEncoding:'ieee-p1363'},Buffer.from(s,'hex'));
}catch{return false;}}
const secure=x=>{try{const u=new URL(x);return u.protocol==='https:'&&u.origin===x&&!u.username&&!u.password;}catch{return false;}};
function validChallenge(c,at){
 return exact(c,fields)&&['roomScope','bindingDigest','headDigest','ownerPinDigest','qualificationDigest'].every(k=>m(c[k],hash))&&
   ['scope','instance','ownerScope','ownerSessionId','targetSessionId','nonce'].every(k=>m(c[k],short))&&c.ownerSessionId!==c.targetSessionId&&
   ['agent','native'].includes(c.role)&&secure(c.brokerOrigin)&&
   (c.role==='agent'?m(c.clientOrigin,/^chrome-extension:\/\/[a-p]{32}$/):secure(c.clientOrigin))&&c.clientOrigin!==c.brokerOrigin&&
   ['devicePublicKey','brokerPublicKey','issuerPublicKey'].every(k=>m(c[k],point))&&new Set([c.devicePublicKey,c.brokerPublicKey,c.issuerPublicKey]).size===3&&
   time(c.headSequence)&&time(c.consentGeneration)&&c.consentGeneration>0&&time(c.generation)&&time(c.issuedAt)&&time(c.expiresAt)&&
   time(at)&&c.issuedAt<=at&&at<c.expiresAt&&c.expiresAt-c.issuedAt<=4000;
}
const clone=x=>{const c=structuredClone(x);const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};return freeze(c);};
const instances=new WeakSet();
function createWakeTargetProof({send,floorPublicKey,retainedHeadPublicKey,nonceFloorPublicKey,readRetainedHead,reserveChallenge,consumeChallenge,clock=Date.now,ttlMs=3500}={}){
 if(![send,readRetainedHead,reserveChallenge,consumeChallenge,clock].every(x=>typeof x==='function')||
   ![floorPublicKey,retainedHeadPublicKey,nonceFloorPublicKey].every(x=>m(x,point))||
   new Set([floorPublicKey,retainedHeadPublicKey,nonceFloorPublicKey]).size!==3||!Number.isSafeInteger(ttlMs)||ttlMs<500||ttlMs>3500)throw Error('Qualified target possession floor required');
 const issuer=require('./relay-wake-issuer'); // lazy: shared exact issuer payloads
 const sessions=new Map(),pending=new Map(),MAX=32;
 const closed=new WeakSet();
 const live=s=>{try{return !closed.has(s.owner)&&!closed.has(s.target)&&s.current()===true&&s.owner.joined===true&&s.target.joined===true&&s.owner.readyState===1&&s.target.readyState===1&&sessions.get(s.key)===s;}catch{return false;}};
 function finish(p,value){if(p.done)return;p.done=true;if(pending.get(p.challenge.nonce)===p)pending.delete(p.challenge.nonce);clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);p.resolve(value);}
 function remove(s){if(sessions.get(s.key)!==s)return;sessions.delete(s.key);for(const p of pending.values())if(p.session===s)finish(p,null);}
 function bindSession(session,{owner,target,stillCurrent}={}){
   try{
     if(!validSession(session)||!owner||!target||owner===target||typeof stillCurrent!=='function'||sessions.size>=MAX)return null;
     const key=sessionKey(session);if(sessions.has(key))return null;
     const s={key,session:clone(session),owner,target,current:stillCurrent};sessions.set(key,s);
     if(!live(s)){remove(s);return null;}return ()=>remove(s);
   }catch{return null;}
 }
 function validHead(h){return exact(h,['sequence','digest'])&&time(h.sequence)&&m(h.digest,hash);}
 function fresh(r,at){return time(r.observedAt)&&time(r.expiresAt)&&r.observedAt<=at&&at-r.observedAt<=15000&&at<r.expiresAt&&r.expiresAt-r.observedAt<=15000;}
 function validReceipt(r,c,phase,previous,at){
   return exact(r,['challengeDigest','nonce','phase','previousReceiptDigest','observedAt','expiresAt','signature'])&&
     r.challengeDigest===challengeDigest(c)&&r.nonce===c.nonce&&r.phase===phase&&r.previousReceiptDigest===previous&&fresh(r,at)&&
     r.expiresAt===c.expiresAt&&r.observedAt>=c.issuedAt&&verifyPoint(nonceFloorPublicKey,r.signature,receiptPayload(r));
 }
 async function retained(c,signal,at){
   const r=clone(await readRetainedHead({roomScope:c.roomScope,role:c.role},{signal})),when=at();
   return !signal?.aborted&&exact(r,['roomScope','role','head','observedAt','expiresAt','signature'])&&
     r.roomScope===c.roomScope&&r.role===c.role&&validHead(r.head)&&r.head.sequence===c.headSequence&&r.head.digest===c.headDigest&&fresh(r,when)&&
     verifyPoint(retainedHeadPublicKey,r.signature,issuer.headReceiptPayload(r));
 }
 async function verifyInternal(raw,signal){
   let s,p,busy=false;
   try{
     const q=clone(raw),session=q.session,b=q.binding,r=q.bindingReceipt;
     if(!validSession(session)||!exact(q,['session','binding','bindingDigest','head','bindingReceipt'])||
       !validHead(q.head)||!b||b.roomScope!==session.roomScope||b.role!==session.role||b.active!==true||
       q.bindingDigest!==issuer.bindingDigest(b)||!exact(r,['roomScope','role','binding','bindingDigest','head','observedAt','expiresAt','signature'])||
       r.roomScope!==session.roomScope||r.role!==session.role||r.bindingDigest!==q.bindingDigest||!same(r.binding,b)||!same(r.head,q.head)||
       !verifyPoint(floorPublicKey,r.signature,issuer.bindingReceiptPayload(r))||pending.size>=MAX||
       new Set([b.devicePublicKey,b.brokerPublicKey,b.issuerPublicKey,floorPublicKey,retainedHeadPublicKey,nonceFloorPublicKey,ownerPublicPoint(b.ownerPin)]).size!==7||
       !ownerPublicPoint(b.ownerPin)||!b.ownerPin||!secure(b.ownerPin.origin)||b.ownerPin.origin===b.clientOrigin||b.ownerPin.origin===b.brokerOrigin)return false;
     s=sessions.get(sessionKey(session));if(!s||!live(s)||signal?.aborted||s.busy||[...pending.values()].some(x=>x.session===s))return false;s.busy=true;busy=true;
     let high=-1;const at=()=>{const n=clock();if(!time(n)||n<high)throw Error('Wake target proof clock unconfirmed');high=n;return n;};
     const issuedAt=at(),expiresAt=Math.min(issuedAt+ttlMs,r.expiresAt,b.qualificationExpiresAt);
     const c=clone({roomScope:b.roomScope,scope:b.scope,instance:b.instance,role:b.role,ownerScope:b.ownerScope,ownerSessionId:session.ownerSessionId,targetSessionId:session.targetSessionId,
       bindingDigest:q.bindingDigest,headSequence:q.head.sequence,headDigest:q.head.digest,ownerPinDigest:ownerPinDigest(b.ownerPin),clientOrigin:b.clientOrigin,brokerOrigin:b.brokerOrigin,
       devicePublicKey:b.devicePublicKey,brokerPublicKey:b.brokerPublicKey,issuerPublicKey:b.issuerPublicKey,consentGeneration:b.consentGeneration,generation:b.generation,qualificationDigest:b.qualificationDigest,nonce:randomBytes(16).toString('hex'),issuedAt,expiresAt});
     const current=()=>!signal?.aborted&&live(s)&&validChallenge(c,at())&&fresh(r,at());
     if(expiresAt-issuedAt<500||!current()||!await retained(c,signal,at)||!current())return false;
     // Reserve exact immutable challenge before any wire output. Adapter must
     // reject reused nonce and independently confirm durable one-use record.
     const reserved=clone(await reserveChallenge(c,{signal}));if(!current()||!validReceipt(reserved,c,'reserved',null,at()))return false;
     const response=await new Promise(resolve=>{
       p={challenge:c,session:s,signal,resolve,done:false};
       p.abort=()=>finish(p,null);p.timer=setTimeout(()=>finish(p,null),Math.max(1,c.expiresAt-at()));
       pending.set(c.nonce,p);signal?.addEventListener('abort',p.abort,{once:true});
       if(!current()||!send(s.target,{type:'wake_target_proof_challenge',challenge:c,reservation:reserved}))finish(p,null);
     });
     if(!response||!current())return false;
     // Once the exact current target answers, durably consume before
     // checking signature, including invalid signature attempts. No retry
     // after ambiguous commit; duplicate/late socket frames cannot reopen it.
     const used=clone(await consumeChallenge(c,reserved,{signal}));
     if(!current()||!validReceipt(used,c,'consumed',receiptDigest(reserved),at())||
       !exact(response,['type','nonce','signature'])||response.type!=='wake_target_proof_result'||response.nonce!==c.nonce||
       !verifyPoint(c.devicePublicKey,response.signature,payload(c)))return false;
     return await retained(c,signal,at)&&current();
   }catch{return false;}
   finally{if(p)finish(p,null);if(busy&&s)s.busy=false;}
 }
 async function verifyTargetIdentity(raw,{signal}={}){
   const controller=new AbortController(),abort=()=>controller.abort();
   let timer;
   if(signal?.aborted)return false;
   signal?.addEventListener('abort',abort,{once:true});
   try{return await Promise.race([verifyInternal(raw,controller.signal),new Promise(resolve=>{
     timer=setTimeout(()=>{controller.abort();resolve(false);},4000);
     controller.signal.addEventListener('abort',()=>resolve(false),{once:true});
   })]);}finally{clearTimeout(timer);controller.abort();signal?.removeEventListener('abort',abort);}
 }
 function receive({room,ws,roleName,msg,rawLength,limited,roomScope}={}){
   if(msg?.type!=='wake_target_proof_result')return false;
   if(!['agent','native'].includes(roleName)||!m(msg.nonce,short)||!time(rawLength)||rawLength>4096||limited)return true;
   const p=pending.get(msg.nonce);
   if(!p||p.session.target!==ws||p.challenge.role!==roleName||p.challenge.roomScope!==roomScope||
     (roleName==='agent'?room?.agent:room?.native)!==ws||!live(p.session))return true;
   // Consume a single response from exactly the still authenticated target;
   // the continuation performs durable nonce consumption before proof use.
   try{finish(p,clone(msg));}catch{finish(p,null);}return true;
 }
 function disconnect(ws){if(!ws)return;closed.add(ws);for(const s of sessions.values())if(s.owner===ws||s.target===ws)remove(s);}
 const api=Object.freeze({bindSession,verifyTargetIdentity,receive,disconnect});instances.add(api);return api;
}
module.exports={createWakeTargetProof,isWakeTargetProof:v=>instances.has(v),validChallenge,payload,challengeDigest,receiptPayload,receiptDigest};
