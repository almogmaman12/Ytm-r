'use strict';
// Transport-neutral closed intent/result slot. No DDL, seed, vote, generic
// SQL, provider I/O, ownership grant or application ACK in this protocol.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable.js');
const domains=['Neon','Supabase','Cloudflare D1','Turso','Cloudflare DO'];
domains.push('SQL quorum');
const owners=domains.slice(0,4),MAX=9223372036854775807n,MAX_RAW=16384,MAX_BODY=8192;
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=MAX;
const pos=x=>dec(x)&&x!=='0';
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const unavailable=()=>Error('Native write log slot unavailable');
const conflict=()=>Object.assign(Error('Native write log slot conflict'),{code:'NATIVE_WRITE_LOG_CONFLICT'});
const slots=new WeakSet(),isNativeWriteLogSlot=x=>slots.has(x);
const bindingFields=['version','deploymentDigest','generation','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','journalDomain','journalResourceDigest','journalKeyDigest','scope','operationId','readAt','acceptedAt'];
const doBindingFields=['version','deploymentDigest','generation','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','journalDomain','journalResourceDigest','journalKeyDigest','operationHandle','operationCommitment'];
const doBaselineFields=['version','kind','namespace','generation','index','authorityDigest','checkpointDigest'];
const headFields=['index','authorityDigest','headDigest','raw'];
const entryFields=['version','kind','namespace','generation','index','authorityDigest','priorHeadDigest','ciphertext'];
const proofFields=['version','kind','subjectDigest','issuedAt','expiresAt'];
const nativeReceiptFields=['version','kind','operationId','readAt','appliedReadAt','receiptDigest','verified','independentAcceptance','durableJournalAck'];
const nativeEvidenceFields=['envelope','provider','epoch','baseRevision','effectRevision','priorDigest','effectDigest'];
function keyBytes(value){
 if(typeof value!=='string')return null;let bytes;
 if(/^[0-9a-f]{64}$/.test(value))bytes=Buffer.from(value,'hex');
 else if(/^[A-Za-z0-9+/]{43}=$/.test(value)){bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value)return null;}
 return bytes?.length===32&&!bytes.equals(Buffer.alloc(32))?bytes:null;
}
function nativeWriteLogKeyDigest(value){const secret=keyBytes(value);if(!secret)throw unavailable();return sha(Buffer.concat([Buffer.from('ytmr-native-write-log-key-identity-v1\0'),secret]));}
function canonical(raw,max=MAX_RAW){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw conflict();
 let v;try{v=JSON.parse(raw);}catch{throw conflict();}
 if(JSON.stringify(v)!==raw)throw conflict();return v;
}
function publicKey(pem,fingerprint){
 if(typeof pem!=='string'||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(pem)||!hex(fingerprint))throw unavailable();
 let key;try{key=crypto.createPublicKey(pem);}catch{throw unavailable();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({format:'pem',type:'spki'})!==pem||sha(key.export({format:'der',type:'spki'}))!==fingerprint)throw unavailable();
 return key;
}
function nativeWriteLogNamespace(deploymentDigest){
 if(!hex(deploymentDigest))throw unavailable();
 return sha('ytmr-native-app-write-log-namespace-v1\0'+deploymentDigest);
}
function bindingOf(input){
 if(!exact(input,bindingFields)||input.version!==1||!['deploymentDigest','generation','authorityDigest','ownerResourceDigest','journalResourceDigest','journalKeyDigest','scope'].every(k=>hex(input[k]))||
    !owners.includes(input.ownerProvider)||!domains.includes(input.journalDomain)||input.ownerProvider===input.journalDomain||input.ownerResourceDigest===input.journalResourceDigest||
    !pos(input.ownerEpoch)||!uuid(input.operationId)||!clock(input.readAt)||!clock(input.acceptedAt)||input.readAt>input.acceptedAt)throw unavailable();
 const namespace=nativeWriteLogNamespace(input.deploymentDigest);
 if(input.generation===namespace)throw unavailable();
 return freeze(Object.fromEntries(bindingFields.map(k=>[k,input[k]])));
}
function headOf(h){
 if(!exact(h,headFields)||!pos(h.index)||!hex(h.authorityDigest)||!hex(h.headDigest)||typeof h.raw!=='string'||Buffer.byteLength(h.raw)>MAX_RAW||sha(h.raw)!==h.headDigest)throw conflict();
 canonical(h.raw);return freeze(Object.fromEntries(headFields.map(k=>[k,h[k]])));
}
// DO-visible identity carries only authority metadata and two separately
// keyed opaque commitments. The same UUID has the same deployment handle
// even if scope, generation, epoch, or content changes; a changed request
// gets a distinct commitment and cannot relabel an accepted operation.
// K and the full binding remain inside the relay/native receipt boundary.
function doBindingOf(input){
 if(!exact(input,doBindingFields)||input.version!==1||
    !['deploymentDigest','generation','authorityDigest','ownerResourceDigest','journalResourceDigest','journalKeyDigest','operationHandle','operationCommitment'].every(k=>hex(input[k]))||
    !owners.includes(input.ownerProvider)||input.journalDomain!=='Cloudflare DO'||input.ownerResourceDigest===input.journalResourceDigest||
    !pos(input.ownerEpoch)||input.generation===nativeWriteLogNamespace(input.deploymentDigest))throw unavailable();
 return freeze(Object.fromEntries(doBindingFields.map(k=>[k,input[k]])));
}
// Named batches use a separate grant and encryption domain. The Worker
// sees only a keyed commitment. Never execute SQL from decrypted history.
function batchOperation(input){
 if(!exact(input,['name','ordinal','baseRevision','statementDigest','parameters'])||
    !/^[a-zA-Z]{1,64}$/.test(input.name)||typeof input.name!=='string'||!dec(input.baseRevision)||BigInt(input.baseRevision)>=MAX||
    !Number.isInteger(input.ordinal)||input.ordinal<0||input.ordinal>=(input.name==='createShare'?20:1)||
    !hex(input.statementDigest)||!Array.isArray(input.parameters)||!input.parameters.length||input.parameters.length>100)throw unavailable();
 const parameters=Array.from(input.parameters,row=>{
  if(!Array.isArray(row)||row.length>100)throw unavailable();
  return Array.from(row,x=>{if(!(x===null||typeof x==='string'||Number.isSafeInteger(x)))throw unavailable();return x;});
 });
 const v={name:input.name,ordinal:input.ordinal,baseRevision:input.baseRevision,statementDigest:input.statementDigest,parameters};
 if(Buffer.byteLength(JSON.stringify(v))>1801000)throw unavailable();
 return freeze(v);
}
function opaqueOperation(binding,key,namedBatch,domain){
 const b=bindingOf(binding),secret=keyBytes(key);
 if(!secret||b.journalDomain!==domain||nativeWriteLogKeyDigest(key)!==b.journalKeyDigest)throw unavailable();
 const salt=Buffer.from(b.deploymentDigest,'hex');
 const h=label=>crypto.hkdfSync('sha256',secret,salt,label,32);
 const handle=crypto.createHmac('sha256',h('ytmr-native-do-operation-handle-v1')).update(b.operationId).digest('hex');
 const commitment=crypto.createHmac('sha256',h('ytmr-native-do-operation-binding-v1')).update(JSON.stringify(namedBatch===null?b:['named-batch-v1',b,batchOperation(namedBatch)])).digest('hex');
 const value={...Object.fromEntries(doBindingFields.slice(0,10).map(k=>[k,b[k]])),operationHandle:handle,operationCommitment:commitment};
 return domain==='Cloudflare DO'?doBindingOf(value):freeze(value);
}
function nativeWriteLogDoBinding(binding,key,namedBatch=null){
 return opaqueOperation(binding,key,namedBatch,'Cloudflare DO');
}
function quorumGrantSubject(binding,key,batch,floor){
 const opaque=opaqueOperation(binding,key,batchOperation(batch),'SQL quorum');
 const namespace=nativeWriteLogNamespace(opaque.deploymentDigest);
 const head=nativeWriteLogDoHead(namespace,opaque.generation,floor);
 return sha(JSON.stringify(['native-named-batch-grant-quorum-v1',opaque,namespace,head.headDigest]));
}
// No arbitrary previous JSON can cross the DO privacy boundary. An
// explicitly prepared baseline contains only fixed digest metadata;
// historical entries contain only the exact encrypted outer record.
function nativeWriteLogDoHead(namespace,generation,input){
 if(!hex(namespace)||!hex(generation)||namespace===generation)throw unavailable();
 const h=headOf(input),v=canonical(h.raw);
 if(v.version!==1||v.namespace!==namespace||v.generation!==generation||v.index!==h.index||v.authorityDigest!==h.authorityDigest)throw conflict();
 if(v.kind==='native-independent-app-log-baseline-v1'){
  if(!exact(v,doBaselineFields)||!hex(v.checkpointDigest))throw conflict();
 }else{
  if(!exact(v,entryFields)||v.kind!=='native-independent-write-entry-v1'||!hex(v.priorHeadDigest)||typeof v.ciphertext!=='string')throw conflict();
  const bytes=Buffer.from(v.ciphertext,'base64');
  if(bytes.length<29||bytes.toString('base64')!==v.ciphertext)throw conflict();
 }
 return h;
}
function nativeWriteLogDoGrantSubject(opaqueBinding,retainedHead){
 const b=doBindingOf(opaqueBinding),namespace=nativeWriteLogNamespace(b.deploymentDigest),h=nativeWriteLogDoHead(namespace,b.generation,retainedHead);
 if(BigInt(h.index)>MAX-2n)throw unavailable();
 return sha(JSON.stringify({kind:'native-alert-write-slot-grant-do-v1',binding:b,namespace,retainedHead:{index:h.index,authorityDigest:h.authorityDigest,headDigest:h.headDigest}}));
}
// This produces a subject to be SIGNED by an independently trusted current
// owner/retained-head verifier. It does not create or authorize a proof.
function nativeWriteLogGrantSubject(binding,retainedHead){
 const b=bindingOf(binding),h=headOf(retainedHead),namespace=nativeWriteLogNamespace(b.deploymentDigest);
 if(!owners.includes(b.journalDomain)||BigInt(h.index)>MAX-2n)throw unavailable();
 return sha(JSON.stringify({kind:'native-alert-write-slot-grant-v1',binding:b,namespace,retainedHead:{index:h.index,authorityDigest:h.authorityDigest,headDigest:h.headDigest}}));
}
function createNativeWriteLogSlot({binding,retainedHead,key,verificationKey,verificationKeyDigest,grantProof,namedBatch=null,now=Date.now}={}){
 const b=bindingOf(binding),floor=headOf(retainedHead),namespace=nativeWriteLogNamespace(b.deploymentDigest),secret=keyBytes(key);
 if(!secret||nativeWriteLogKeyDigest(key)!==b.journalKeyDigest||typeof now!=='function'||BigInt(floor.index)>MAX-2n)throw unavailable();
 const batch=namedBatch===null?null:batchOperation(namedBatch);
 const quorum=b.journalDomain==='SQL quorum';
 if(quorum&&!batch||batch&&!quorum&&b.journalDomain!=='Cloudflare DO')throw unavailable();
 const verifier=publicKey(verificationKey,verificationKeyDigest),opaqueBinding=quorum?opaqueOperation(b,key,batch,b.journalDomain):b.journalDomain==='Cloudflare DO'?nativeWriteLogDoBinding(b,key,batch):null;
 const grantKind=quorum?'native-named-batch-grant-quorum-v1':batch?'native-named-batch-grant-do-v1':opaqueBinding?'native-alert-write-slot-grant-do-v1':'native-alert-write-slot-grant-v1';
 const subject=quorum?quorumGrantSubject(b,key,batch,floor):opaqueBinding?nativeWriteLogDoGrantSubject(opaqueBinding,floor):nativeWriteLogGrantSubject(b,floor);
 if(!exact(grantProof,['body','signature'])||typeof grantProof.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(grantProof.signature))throw unavailable();
 const signed=canonical(grantProof.body,4096),sig=Buffer.from(grantProof.signature,'base64url');
 if(!exact(signed,proofFields)||signed.version!==1||signed.kind!==grantKind||signed.subjectDigest!==subject||
    !clock(signed.issuedAt)||!clock(signed.expiresAt)||signed.expiresAt<=signed.issuedAt||signed.expiresAt-signed.issuedAt>300000||b.acceptedAt<signed.issuedAt||b.acceptedAt>=signed.expiresAt||
    sig.length!==64||sig.toString('base64url')!==grantProof.signature||!crypto.verify(null,Buffer.from(grantProof.body),verifier,sig))throw unavailable();
 // Sticky fail-closed process-local rollback latch. A historical signature
 // is not a safe write clock, and later recovery of wall time cannot
 // re-enable an instance that has observed time moving backwards.
 let lastAt=now(),clockFailed=false;
 if(!clock(lastAt)||lastAt<b.acceptedAt)throw unavailable();
 const observeClock=()=>{const at=now();if(clockFailed||!clock(at)||at<lastAt){clockFailed=true;return null;}lastAt=at;return at;};
 const containsTimestamp=at=>clock(at)&&b.acceptedAt<=at&&signed.issuedAt<=at&&at<signed.expiresAt;
 const current=()=>containsTimestamp(observeClock());
 function latestPinSubject(head){
  const h=opaqueBinding?nativeWriteLogDoHead(namespace,b.generation,head):headOf(head);
  if(![floor.index,String(BigInt(floor.index)+1n),String(BigInt(floor.index)+2n)].includes(h.index)||
     h.index===floor.index&&JSON.stringify(h)!==JSON.stringify(floor))throw conflict();
  return sha(JSON.stringify({kind:'native-write-log-latest-pin-v1',grantSubjectDigest:subject,namespace,generation:b.generation,
    head:{index:h.index,authorityDigest:h.authorityDigest,headDigest:h.headDigest}}));
 }
 function verifyLatestPin(head,envelope){
  const subjectDigest=latestPinSubject(head);
  if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw unavailable();
  const observedAt=observeClock(),v=canonical(envelope.body,4096),bytes=Buffer.from(envelope.signature,'base64url');
  if(!exact(v,proofFields)||v.version!==1||v.kind!=='native-write-log-latest-pin-v1'||v.subjectDigest!==subjectDigest||
     !clock(v.issuedAt)||!clock(v.expiresAt)||v.expiresAt<=v.issuedAt||v.expiresAt-v.issuedAt>300000||(observedAt===null||v.issuedAt>observedAt)||
     bytes.length!==64||bytes.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(envelope.body),verifier,bytes))throw unavailable();
  // Historic signatures authenticate retained evidence; current external
  // latest-pin verification is additionally mandatory at the transport.
  return sha(JSON.stringify(envelope));
 }
 const material=crypto.hkdfSync('sha256',secret,'ytmr-native-independent-app-write-log-v1',batch?'named-batch-intent-result-v1':'typed-alert-intent-result',32);
 const indices=freeze({intent:String(BigInt(floor.index)+1n),result:String(BigInt(floor.index)+2n)});
 const operation=batch?freeze({version:1,type:'named-batch',scope:b.scope,operationId:b.operationId,batch}):freeze({version:1,type:'alert-mark-read',scope:b.scope,operationId:b.operationId,readAt:b.readAt,acceptedAt:b.acceptedAt});
 const operationDigest=sha(JSON.stringify(operation));
 const nativeMaterial=crypto.hkdfSync('sha256',secret,'ytmr-native-alert-independent-receipt-v1','legacy-native-receipts',32);
 // AAD binds exact immutable slot head, namespace, generation and authority.
 const aad=(index,prior)=>JSON.stringify(['ytmr-native-app-write-entry-v1',namespace,b.generation,index,b.authorityDigest,prior]);
 function seal(plain,index,prior){
  if(!current()||!hex(prior))throw unavailable();
  const text=JSON.stringify(plain);if(Buffer.byteLength(text)>MAX_BODY)throw conflict();
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',material,iv);c.setAAD(Buffer.from(aad(index,prior)));
  const ciphertext=Buffer.concat([iv,c.update(text,'utf8'),c.final(),c.getAuthTag()]).toString('base64');
  const raw=JSON.stringify({version:1,kind:'native-independent-write-entry-v1',namespace,generation:b.generation,index,authorityDigest:b.authorityDigest,priorHeadDigest:prior,ciphertext});
  if(Buffer.byteLength(raw)>MAX_RAW)throw conflict();
  return freeze({index,authorityDigest:b.authorityDigest,headDigest:sha(raw),raw});
 }
 function open(head,kind,prior){
  const h=headOf(head),v=canonical(h.raw),index=indices[kind];
  if(!index||!exact(v,entryFields)||v.version!==1||v.kind!=='native-independent-write-entry-v1'||v.namespace!==namespace||v.generation!==b.generation||
    v.index!==index||h.index!==index||v.authorityDigest!==b.authorityDigest||h.authorityDigest!==b.authorityDigest||v.priorHeadDigest!==prior||typeof v.ciphertext!=='string')throw conflict();
  const bytes=Buffer.from(v.ciphertext,'base64');
  if(bytes.length<29||bytes.toString('base64')!==v.ciphertext)throw conflict();
  let plain;try{const d=crypto.createDecipheriv('aes-256-gcm',material,bytes.subarray(0,12));d.setAAD(Buffer.from(aad(index,prior)));d.setAuthTag(bytes.subarray(-16));
   plain=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]));}catch{throw conflict();}
  return canonical(plain,MAX_BODY);
 }
 // Keep large encrypted inputs outside the DO request ceiling. The signed
 // grant binds the entire operation, including order and exact parameters.
 const payload=batch?Buffer.from(JSON.stringify(operation)):null;
 const detached=payload&&payload.length>MAX_BODY-512;
 const chunkBytes=48*1024;
 const descriptor=detached?freeze({version:1,type:'detached-named-batch',bytes:payload.length,
  chunks:Math.ceil(payload.length/chunkBytes),digest:operationDigest}):operation;
 const intentBody=freeze({version:1,kind:'intent',operation:descriptor,operationDigest,grantSubjectDigest:subject});
 async function retainPayload(store){
  if(!detached||!store||!['reserve','putIfAbsent','read','verifyRetained'].every(k=>typeof store[k]==='function'))throw unavailable();
  const root=crypto.hkdfSync('sha256',secret,'ytmr-native-named-payload-v1',subject,32);
  const ids=[];
  for(let i=0;i<descriptor.chunks;i++){
   const part=payload.subarray(i*chunkBytes,(i+1)*chunkBytes);
   const id=crypto.createHmac('sha256',root).update('chunk:'+i).digest('hex');
   const context=Buffer.from(JSON.stringify([subject,operationDigest,i,descriptor.chunks]));
   if(!current()||await store.reserve({requests:2,bytes:2*65576})!==true)throw unavailable();
   const iv=crypto.randomBytes(12),enc=crypto.createCipheriv('aes-256-gcm',root,iv);
   enc.setAAD(context);
   const value=Buffer.concat([iv,enc.update(part),enc.final(),enc.getAuthTag()]).toString('base64');
   await store.putIfAbsent(id,value);
   const actual=await store.read(id);
   if(typeof actual!=='string'||actual.length!==value.length)throw unavailable();
   const data=Buffer.from(actual,'base64');
   if(data.toString('base64')!==actual||data.length!==part.length+28)throw conflict();
   try{
    const dec=crypto.createDecipheriv('aes-256-gcm',root,data.subarray(0,12));
    dec.setAAD(context);dec.setAuthTag(data.subarray(-16));
    if(!Buffer.concat([dec.update(data.subarray(12,-16)),dec.final()]).equals(part))throw conflict();
   }catch{throw conflict();}
   ids.push({id,digest:sha(actual)});
  }
  if(await store.verifyRetained(freeze({subject,ids}))!==true||!current())throw unavailable();
 }
 function intent(head){
  const body=open(head,'intent',floor.headDigest);
  if(JSON.stringify(body)!==JSON.stringify(intentBody))throw conflict();return freeze(body);
 }
 function batchReceipt(intentHead){
  if(!batch)throw unavailable();
  intent(intentHead);
  const revision=String(BigInt(batch.baseRevision)+1n);
  const handle=opaqueBinding.operationHandle;
  const receiptKey=crypto.hkdfSync('sha256',secret,'ytmr-native-named-batch-v1','receipt',32);
  const mac=crypto.createHmac('sha256',receiptKey).update(JSON.stringify([subject,intentHead.headDigest,operationDigest,revision])).digest('base64');
  return freeze({handle,ciphertext:mac,revision});
 }
 function nativeResult(result,intentHead){
  if(batch){
   const expected=batchReceipt(intentHead);
   if(!exact(result,['handle','ciphertext','revision'])||Object.keys(expected).some(k=>result[k]!==expected[k]))throw conflict();
   return expected;
  }
  if(!exact(result,['receipt','evidence']))throw conflict();
  const r=result.receipt,e=result.evidence;
  if(!exact(r,nativeReceiptFields)||r.version!==1||r.kind!=='legacy-native-only'||r.operationId!==b.operationId||r.readAt!==b.readAt||
     !clock(r.appliedReadAt)||r.appliedReadAt<b.readAt||!hex(r.receiptDigest)||r.verified!==true||r.independentAcceptance!==false||r.durableJournalAck!==false||
     !exact(e,nativeEvidenceFields)||typeof e.envelope!=='string'||Buffer.byteLength(e.envelope)>2048||canonicalJson(e.envelope)!==e.envelope||sha(e.envelope)!==r.receiptDigest||
     e.provider!==b.ownerProvider||e.epoch!==b.ownerEpoch||!dec(e.baseRevision)||!dec(e.effectRevision)||BigInt(e.effectRevision)!==BigInt(e.baseRevision)+2n||
     !(e.priorDigest===null||hex(e.priorDigest))||!hex(e.effectDigest))throw conflict();
  // Verify the exact nested native ciphertext, not a caller-supplied
  // digest/boolean. The staged receipt has a distinct AEAD domain and
  // binds the already committed intent head. Ordinary historical native
  // receipts cannot be relabelled as independently preadmitted.
  const envelope=JSON.parse(e.envelope);
  if(!exact(envelope,['version','ciphertext'])||envelope.version!==1||typeof envelope.ciphertext!=='string')throw conflict();
  const bytes=Buffer.from(envelope.ciphertext,'base64');if(bytes.length<29||bytes.toString('base64')!==envelope.ciphertext)throw conflict();
  let body;try{
   const d=crypto.createDecipheriv('aes-256-gcm',nativeMaterial,bytes.subarray(0,12));
   d.setAAD(Buffer.from('native-alert-receipt-v1:independent-alert-v1:'+b.operationId));d.setAuthTag(bytes.subarray(-16));
   body=canonical(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()])),2048);
  }catch{throw conflict();}
  if(!exact(body,['version','kind','scope','operationId','readAt','appliedReadAt','priorDigest','effectDigest','provider','epoch','baseRevision','effectRevision','createdAt','intentHeadDigest','grantSubjectDigest','operationDigest'])||
    body.version!==1||body.kind!=='legacy-native-alert-mark-read-independent-v1'||body.scope!==b.scope||body.operationId!==b.operationId||body.readAt!==b.readAt||
    body.appliedReadAt!==r.appliedReadAt||body.priorDigest!==e.priorDigest||body.effectDigest!==e.effectDigest||body.provider!==e.provider||body.epoch!==e.epoch||
    body.baseRevision!==e.baseRevision||body.effectRevision!==e.effectRevision||!containsTimestamp(body.createdAt)||
    body.intentHeadDigest!==intentHead.headDigest||body.grantSubjectDigest!==subject||body.operationDigest!==operationDigest)throw conflict();
  return freeze({receipt:Object.fromEntries(nativeReceiptFields.map(k=>[k,r[k]])),evidence:Object.fromEntries(nativeEvidenceFields.map(k=>[k,e[k]]))});
 }
 function result(head,intentHead){
  intent(intentHead);
  const body=open(head,'result',intentHead.headDigest);
  if(!exact(body,['version','kind','operationDigest','intentHeadDigest','grantSubjectDigest','nativeResult'])||body.version!==1||body.kind!=='result'||
    body.operationDigest!==operationDigest||body.intentHeadDigest!==intentHead.headDigest||body.grantSubjectDigest!==subject)throw conflict();
  const native=nativeResult(body.nativeResult,intentHead);
  if(JSON.stringify(native)!==JSON.stringify(body.nativeResult))throw conflict();return freeze(body);
 }
 let builtIntent=null,builtResult=null;
 const buildIntent=()=>{if(!current())throw unavailable();return builtIntent??=seal(intentBody,indices.intent,floor.headDigest);};
 function buildResult(intentHead,native){
  if(!current())throw unavailable();
  intent(intentHead);const body={version:1,kind:'result',operationDigest,intentHeadDigest:intentHead.headDigest,grantSubjectDigest:subject,nativeResult:nativeResult(native,intentHead)};
  if(builtResult){if(JSON.stringify(result(builtResult,intentHead))!==JSON.stringify(body))throw conflict();return builtResult;}
  return builtResult=seal(body,indices.result,intentHead.headDigest);
 }
 const api=Object.freeze({binding:b,opaqueBinding,namespace,floor,indices,operation,operationDigest,grantSubjectDigest:subject,grantProof:freeze({...grantProof}),verificationKeyDigest,current,containsTimestamp,latestPinSubject,verifyLatestPin,
   ...(detached?{retainPayload}:{}),...(batch?{batchReceipt}:{}),validateHead:opaqueBinding?h=>nativeWriteLogDoHead(namespace,b.generation,h):headOf,decodeIntent:intent,decodeResult:result,buildIntent,buildResult,productionEligible:false,authorityGranted:false,applicationAck:false});
 slots.add(api);return api;
}
module.exports={quorumGrantSubject,createNativeWriteLogSlot,isNativeWriteLogSlot,nativeWriteLogNamespace,nativeWriteLogGrantSubject,nativeWriteLogKeyDigest,nativeWriteLogDoBinding,nativeWriteLogDoGrantSubject,nativeWriteLogDoHead};
