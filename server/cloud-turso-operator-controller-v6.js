'use strict';
// In-memory external controller. This module is never imported by relay
// startup, never contacts any endpoint, and never writes/prints key material.
// Caller must transport the signed body over the exact existing HTTPS relay,
// inject ONLY publicConfig into approved Render config, and keep this closure
// alive for one boot/phase sequence. An uncertain response is terminal.
const {createHash,generateKeyPairSync,sign,createPublicKey,diffieHellman,hkdfSync,createDecipheriv,randomBytes}=require('node:crypto');
const H=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const must=x=>{if(x!==true)throw Error('Turso operator controller stopped');};
const b64=(v,max,exactSize=null)=>{must(typeof v==='string'&&v.length<=max*2&&/^[A-Za-z0-9_-]+$/.test(v));const b=Buffer.from(v,'base64url');must(b.length<=max&&(exactSize===null||b.length===exactSize)&&b.toString('base64url')===v);return b;};
const digests=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(x=>hex(x))&&new Set(a).size===n;
function createTursoMetadataOperatorControllerV6({purpose,sourceSha,claimDigest=null,accountDigest=null,pairDigest=null,baselineInventoryDigest=null,candidateIdDigests=[],creationAckDigests=[],durationMs=900000,clock=Date.now}={}){
 must(hex(sourceSha,40)&&Number.isSafeInteger(durationMs)&&durationMs>0&&durationMs<=900000);
 if(purpose==='pre')must(claimDigest===null&&accountDigest===null&&pairDigest===null&&baselineInventoryDigest===null&&digests(candidateIdDigests,0)&&digests(creationAckDigests,0));
 else must(purpose==='final'&&hex(claimDigest)&&hex(accountDigest)&&hex(pairDigest)&&hex(baselineInventoryDigest)&&digests(candidateIdDigests,2)&&digests(creationAckDigests,2));
 let requestKeys=generateKeyPairSync('ed25519'),recipientKeys=generateKeyPairSync('x25519');
 const now=clock();must(pos(now));let last=now,bootId=null,pending=null,ended=false,index=0,knownIds=[],knownAcks=[];
 const steps=purpose==='pre'?['before','middle','after']:['final','cleanup'];
 const c={version:1,kind:'ytmr-turso-operator-metadata-v6',activationId:randomBytes(32).toString('hex'),purpose,sourceSha,claimDigest,accountDigest,pairDigest,baselineInventoryDigest,
  candidateIdDigests:[...candidateIdDigests],creationAckDigests:[...creationAckDigests],org:'almogmaman12',candidateNames:['ytmr-scope-a-270102','ytmr-scope-b-270102'],
  notBefore:now,expiresAt:now+durationMs,requestPublicKey:requestKeys.publicKey.export({type:'spki',format:'der'}).toString('base64url'),recipientPublicKey:recipientKeys.publicKey.export({type:'spki',format:'der'}).toString('base64url')};
 const publicConfig=JSON.stringify(c);
 function stop(){ended=true;pending=null;requestKeys=null;recipientKeys=null;}
 function current(){const t=clock();must(!ended&&pos(t)&&t>=last&&t<c.expiresAt);last=t;return t;}
 function request(phase,{ackDigests=[]}={}){
  try{
   const issuedAt=current();must(pending===null);
   const challenge=phase==='challenge';
   if(challenge)must(bootId===null&&index===0&&digests(ackDigests,0));
   else{
    must(hex(bootId)&&phase===steps[index]);
    if(purpose==='pre')must(digests(ackDigests,index)&&same(ackDigests.slice(0,knownAcks.length),knownAcks));
    else must(same(ackDigests,c.creationAckDigests));
   }
   const candidatePins=challenge?[]:purpose==='pre'?[...knownIds]:[...c.candidateIdDigests];
   const payload={version:1,kind:'ytmr-turso-operator-metadata-request-v6',activationId:c.activationId,purpose,sourceSha,claimDigest,accountDigest,pairDigest,configDigest:H(publicConfig),phase,
    bootId:challenge?null:bootId,knownCandidateIds:candidatePins,creationAckDigests:[...ackDigests],issuedAt,nonce:randomBytes(32).toString('hex')};
   const raw=JSON.stringify({request:payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),requestKeys.privateKey).toString('base64url')});
   pending={phase,digest:H(raw),acks:[...ackDigests],issuedAt,nonce:payload.nonce,bootId:payload.bootId,contentLength:Buffer.byteLength(raw),headerUsed:false};return raw;
  }catch{stop();throw Error('Turso operator controller stopped');}
 }
 // A separate header signature authenticates the exact canonical body and
 // its length/phase/boot/nonce before the relay consumes the body. Only one
 // header can be produced for the current pending request.
 function admissionHeader(){
  try{
   current();must(!!pending&&!pending.headerUsed);pending.headerUsed=true;
   const admission={version:1,kind:'ytmr-turso-operator-metadata-http-admission-v6',activationId:c.activationId,configDigest:H(publicConfig),
    requestDigest:pending.digest,contentLength:pending.contentLength,phase:pending.phase,bootId:pending.bootId,issuedAt:pending.issuedAt,nonce:pending.nonce};
   const raw=JSON.stringify({admission,signature:sign(null,Buffer.from(JSON.stringify(admission)),requestKeys.privateKey).toString('base64url')});
   return Buffer.from(raw).toString('base64url');
  }catch{stop();throw Error('Turso operator controller stopped');}
 }
 function accept(sealed){
  try{
   current();must(!!pending&&exact(sealed,['version','kind','requestDigest','ephemeralKey','salt','iv','ciphertext','tag'])&&sealed.version===1&&sealed.kind==='ytmr-turso-operator-metadata-sealed-v6'&&sealed.requestDigest===pending.digest);
   const der=b64(sealed.ephemeralKey,128),eph=createPublicKey({key:der,type:'spki',format:'der'});
   must(eph.asymmetricKeyType==='x25519'&&Buffer.from(eph.export({type:'spki',format:'der'})).equals(der));
   const shared=diffieHellman({privateKey:recipientKeys.privateKey,publicKey:eph});
   const aad=JSON.stringify(['ytmr-turso-operator-metadata-response-v6',c.activationId,purpose,sourceSha,claimDigest,pending.digest,sealed.ephemeralKey]);
   const key=Buffer.from(hkdfSync('sha256',shared,b64(sealed.salt,32,32),aad,32));
   let body;
   try{
    const d=createDecipheriv('aes-256-gcm',key,b64(sealed.iv,12,12));d.setAAD(Buffer.from(aad));d.setAuthTag(b64(sealed.tag,16,16));
    const plaintext=Buffer.concat([d.update(b64(sealed.ciphertext,96*1024)),d.final()]);
    try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plaintext));}finally{plaintext.fill(0);}
   }finally{key.fill(0);shared.fill(0);}
   must(body.version===1&&body.activationId===c.activationId&&body.sourceSha===sourceSha&&hex(body.bootId)&&body.providerPermit===false);
   const received=pending;pending=null;
   if(received.phase==='challenge'){
    must(exact(body,['version','kind','activationId','sourceSha','bootId','expiresAt','providerPermit'])&&body.kind==='ytmr-turso-operator-metadata-challenge-v6'&&body.expiresAt===c.expiresAt&&bootId===null);
    bootId=body.bootId;return body;
   }
   must(exact(body,['version','kind','activationId','sourceSha','bootId','requestDigest','creationAckDigests','observation','providerPermit'])&&body.kind==='ytmr-turso-operator-metadata-receipt-v6'&&
    body.bootId===bootId&&body.requestDigest===received.digest&&same(body.creationAckDigests,received.acks)&&body.observation?.providerPermit===false);
   if(body.observation.status!=='metadata_verified'){stop();return body;}
   const o=body.observation;
   must(o.phase===received.phase&&pos(o.observedAt)&&o.observedAt>=received.issuedAt&&o.observedAt<=current()&&Array.isArray(o.candidates)&&o.candidates.length===(received.phase==='cleanup'?0:purpose==='final'?2:index)&&o.qualification===false);
   const observedIds=o.candidates.map(x=>H(x.id));
   must(digests(observedIds,o.candidates.length)&&(received.phase==='cleanup'||same(observedIds.slice(0,knownIds.length),knownIds)));
   if(purpose==='final'&&received.phase==='final')must(same(observedIds,c.candidateIdDigests)&&H(o.accountUuid)===accountDigest&&H(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v6',o.accountUuid,...o.candidates.map(x=>x.id).sort()]))===pairDigest&&H(JSON.stringify(o.inventory.filter(x=>!observedIds.includes(x.idDigest))))===baselineInventoryDigest);
   else if(received.phase==='cleanup')must(H(o.accountUuid)===accountDigest&&H(JSON.stringify(o.inventory))===baselineInventoryDigest&&observedIds.length===0);
   knownIds=observedIds;knownAcks=received.acks;index++;if(index===steps.length)stop();return body;
  }catch{stop();throw Error('Turso operator controller stopped');}
 }
 return Object.freeze({publicConfig,request,admissionHeader,accept,stop});
}
module.exports={createTursoMetadataOperatorControllerV6};
