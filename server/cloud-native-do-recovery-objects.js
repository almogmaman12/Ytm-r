'use strict';
// Source-only v1 private object protocol. No Worker route, production schema,
// signer, resource creation or activation. Each instance is one externally
// admitted terminal named slot/floor. The existing journal recovery AEAD is
// still mandatory; this transport authenticates opaque bytes, not plaintext.
const c=require('node:crypto');
const MAX=196608,MAX_OBJECTS=128,MAX_CALLS=2048,TTL=15000;
const fail=()=>Object.assign(Error('Independent recovery object unconfirmed'),{code:'DO_RECOVERY_OBJECT_UNCONFIRMED'});
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const fields=['namespace','generation','authorityDigest','journalResourceDigest','journalKeyDigest','ownerResourceDigest','slotDigest','epoch','index','revision','headDigest','digest'];
function binding(v){
 if(!exact(v,fields)||!fields.filter(k=>!['epoch','index','revision'].includes(k)).every(k=>hex(v[k]))||
 !['epoch','index','revision'].every(k=>dec(v[k]))||v.epoch==='0'||v.index==='0'||v.journalResourceDigest===v.ownerResourceDigest)throw fail();
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,v[k]])));
}
const pinDigest=v=>sha(JSON.stringify(['ytmr-do-recovery-objects-v1',binding(v)]));
const objectId=(p,label)=>{if(!hex(label))throw fail();return sha(JSON.stringify(['ytmr-do-recovery-object-v1',pinDigest(p),label]));};
function bytes(data){if(typeof data!=='string'||data.length<40||data.length>MAX||Buffer.from(data,'base64').toString('base64')!==data)throw fail();return data;}
function key(pem,digest){try{const k=c.createPublicKey(pem);if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==pem||sha(k.export({type:'spki',format:'der'}))!==digest)throw fail();return k;}catch{throw fail();}}
function responseKey(v,verifierDigest,journalKeyDigest){if(typeof v!=='string'||!hex(v)||sha(Buffer.from(v,'hex'))===verifierDigest||sha(Buffer.concat([Buffer.from('ytmr-native-write-log-key-identity-v1\0'),Buffer.from(v,'hex')]))===journalKeyDigest)throw fail();return Buffer.from(v,'hex');}
const clients=new WeakMap();
const authFields=['version','kind','pinDigest','op','id','digest','nonce','issuedAt','expiresAt'];
function verifyAuth(envelope,publicKey,pd,at){
 if(!exact(envelope,['body','signature'])||typeof envelope.body!=='string'||envelope.body.length>2048||typeof envelope.signature!=='string')throw fail();
 const sig=Buffer.from(envelope.signature,'base64url');if(sig.length!==64||sig.toString('base64url')!==envelope.signature||!c.verify(null,Buffer.from(envelope.body),publicKey,sig))throw fail();
 let a;try{a=JSON.parse(envelope.body);}catch{throw fail();}
 if(!exact(a,authFields)||JSON.stringify(Object.fromEntries(authFields.map(k=>[k,a[k]])))!==envelope.body||a.version!==1||a.kind!=='ytmr-do-recovery-object-authorization-v1'||a.pinDigest!==pd||
 !['put','read'].includes(a.op)||![a.id,a.digest,a.nonce].every(hex)||![a.issuedAt,a.expiresAt,at].every(Number.isSafeInteger)||a.issuedAt<=0||a.issuedAt>at||a.expiresAt<=at||a.expiresAt-a.issuedAt>TTL)throw fail();
 return Object.freeze(a);
}
const mac=(secret,raw)=>c.createHmac('sha256',secret).update('ytmr-do-recovery-object-response-v1\n').update(raw).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const DDL=Object.freeze([
 'CREATE TABLE recovery_object_v1 (id TEXT PRIMARY KEY NOT NULL,pin TEXT NOT NULL,digest TEXT NOT NULL,body TEXT NOT NULL CHECK(length(body)<=196608))',
 'CREATE TABLE recovery_nonce_v1 (nonce TEXT PRIMARY KEY NOT NULL)'
]);
// Private native handler; atomic must be a native durable SQLite transaction
// with synchronous SQL executor. readFloor MUST read exact retained current
// terminal pin inside that transaction, not an input flag or remote callback.
// The two tables are a separate versioned future artifact, NEVER migrated here.
function createDoRecoveryObjectHandler({pin,verificationKey,verificationKeyDigest,transportResponseKey,atomic,readFloor,clock=Date.now}={}){
 const p=binding(pin),pd=pinDigest(p),pub=key(verificationKey,verificationKeyDigest),secret=responseKey(transportResponseKey,verificationKeyDigest,p.journalKeyDigest);
 if(![atomic,readFloor,clock].every(f=>typeof f==='function'))throw fail();
 let high=0;function time(){const at=clock();if(!Number.isSafeInteger(at)||at<high)throw fail();high=at;return at;}
 function handle(message){
  try{
   if(!exact(message,['proof','ciphertext']))throw fail();
   const a=verifyAuth(message.proof,pub,pd,time()),value=message.ciphertext;
   if(a.op==='put'?(sha(bytes(value))!==a.digest):value!==null)throw fail();
   return atomic(q=>{
    const now=time();verifyAuth(message.proof,pub,pd,now);
    if(!same(binding(readFloor(q)),p))throw fail();
    const [count]=q('SELECT count(*) AS n FROM recovery_nonce_v1',[]);
    if(!count||!Number.isSafeInteger(Number(count.n))||Number(count.n)>=MAX_CALLS)throw fail();
    q('INSERT INTO recovery_nonce_v1(nonce) VALUES (?)',[a.nonce]);
    let rows=q('SELECT id,pin,digest,body FROM recovery_object_v1 WHERE id=?',[a.id]);
    if(!Array.isArray(rows)||rows.length>1)throw fail();
    if(!rows.length&&a.op==='put'){
     const [n]=q('SELECT count(*) AS n FROM recovery_object_v1',[]);
     if(!n||!Number.isSafeInteger(Number(n.n))||Number(n.n)>=MAX_OBJECTS)throw fail();
     q('INSERT INTO recovery_object_v1(id,pin,digest,body) VALUES (?,?,?,?)',[a.id,pd,a.digest,value]);
     rows=q('SELECT id,pin,digest,body FROM recovery_object_v1 WHERE id=?',[a.id]);
    }
    if(rows.length!==1)throw fail();
    const r=rows[0];
    // Exact existing bytes only; conflicting random reseal never overwrites.
    if(!exact(r,['id','pin','digest','body'])||r.id!==a.id||r.pin!==pd||r.digest!==a.digest||sha(bytes(r.body))!==a.digest||a.op==='put'&&r.body!==value)throw fail();
    if(!same(binding(readFloor(q)),p)||time()>=a.expiresAt)throw fail();
    const raw=JSON.stringify({version:1,kind:'ytmr-do-recovery-object-response-v1',pinDigest:pd,op:a.op,id:a.id,digest:a.digest,nonce:a.nonce,ciphertext:r.body});
    return Object.freeze({raw,mac:mac(secret,raw)});
   });
  }catch{throw fail();}
 }
 return Object.freeze({handle,productionEligible:false});
}
// Trusted relay client; the independent signer must derive authorized digest
// from its durable slot/object ledger. A read requests no caller-chosen digest;
// signer returns the exact previously retained digest. No unsigned fallback.
function createDoRecoveryObjectClient({pin,verificationKey,verificationKeyDigest,transportResponseKey,readAuthorization,transport,reserve,clock=Date.now}={}){
 const p=binding(pin),pd=pinDigest(p),pub=key(verificationKey,verificationKeyDigest),secret=responseKey(transportResponseKey,verificationKeyDigest,p.journalKeyDigest);
 if(![readAuthorization,transport,reserve,clock].every(f=>typeof f==='function'))throw fail();
 let high=0,closed=false,calls=0,busy=false;
 const bounded=async fn=>{let timer;try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);}finally{clearTimeout(timer);}};
 function time(){const at=clock();if(closed||!Number.isSafeInteger(at)||at<high){closed=true;throw fail();}high=at;return at;}
 async function access(op,label,ciphertext){
  if(busy||++calls>MAX_CALLS)throw fail();busy=true;
  try{
   const issuedAt=time(),id=objectId(p,label),digest=op==='put'?sha(bytes(ciphertext)):null,nonce=c.randomBytes(32).toString('hex');
   const challenge=Object.freeze({version:1,kind:'ytmr-do-recovery-object-authorization-v1',pinDigest:pd,op,id,digest,nonce,issuedAt,expiresAt:issuedAt+TTL});
   if(await bounded(()=>reserve({provider:'Cloudflare DO',resourceDigest:p.journalResourceDigest,requests:1,maxReadRows:6,maxWriteRows:op==='put'?2:1,maxReadBytes:MAX,maxWriteBytes:op==='put'?MAX:0}))!==true)throw fail();
   const proof=await bounded(()=>readAuthorization(challenge));
   const a=verifyAuth(proof,pub,pd,time());
   // The independent ledger may resolve a put retry to an already retained
   // exact read. This is NOT a fallback after unknown absence or a failed put.
   // The client never writes in response to read authorization.
   if((a.op!==op&&!(op==='put'&&a.op==='read'))||a.id!==id||a.nonce!==nonce||a.issuedAt!==issuedAt||a.expiresAt!==challenge.expiresAt||a.op==='put'&&a.digest!==digest)throw fail();
   const r=await bounded(()=>transport({proof,ciphertext:a.op==='put'?ciphertext:null}));
   if(time()>=a.expiresAt||!exact(r,['raw','mac'])||typeof r.raw!=='string'||r.raw.length>MAX+1024||!hex(r.mac)||!c.timingSafeEqual(Buffer.from(mac(secret,r.raw),'hex'),Buffer.from(r.mac,'hex')))throw fail();
   const v=JSON.parse(r.raw),k=['version','kind','pinDigest','op','id','digest','nonce','ciphertext'];
   if(!exact(v,k)||JSON.stringify(Object.fromEntries(k.map(x=>[x,v[x]])))!==r.raw||v.version!==1||v.kind!=='ytmr-do-recovery-object-response-v1'||v.pinDigest!==pd||v.op!==a.op||
    v.id!==id||v.digest!==a.digest||v.nonce!==nonce||sha(bytes(v.ciphertext))!==a.digest||a.op==='put'&&v.ciphertext!==ciphertext)throw fail();
   return Object.freeze({id,digest:a.digest,ciphertext:v.ciphertext});
  }catch{throw fail();}finally{busy=false;}
 }
 const api=Object.freeze({putIfAbsent:(label,value)=>access('put',label,value),read:label=>access('read',label,null),close:()=>{closed=true;},productionEligible:false});
 clients.set(api,p);return api;
}
// Adapter for existing createRecoveryRetention: exactly one bounded post-image
// from the terminal named slot. No hosted admission brand is installed yet.
// The existing AEAD verifier independently checks the retained bytes and
// original native result before returning any rows.
function createBoundedDoRecoveryImageStore(client){
 const p=clients.get(client);if(!p)throw fail();
 const expected=Object.freeze({namespace:p.namespace,generation:p.generation,headDigest:p.headDigest,authorityDigest:p.authorityDigest,index:p.index,epoch:p.epoch,revision:p.revision,digest:p.digest});
 const imageLabel=sha(JSON.stringify(['ytmr-do-recovery-image-v1',expected]));
 function check(v){if(!exact(v,Object.keys(expected))||Object.keys(expected).some(k=>v[k]!==expected[k]))throw fail();}
 return Object.freeze({
  async putIfAbsent(to,entry){check(to);if(!exact(entry,['to','ciphertext']))throw fail();check(entry.to);await client.putIfAbsent(imageLabel,entry.ciphertext);},
  async read(to){check(to);const r=await client.read(imageLabel);return Object.freeze({to:expected,ciphertext:r.ciphertext});},
  productionEligible:false
 });
}
module.exports={createBoundedDoRecoveryImageStore,createDoRecoveryObjectHandler,createDoRecoveryObjectClient,doRecoveryObjectDDL:DDL,doRecoveryObjectId:objectId,doRecoveryObjectPinDigest:pinDigest};
