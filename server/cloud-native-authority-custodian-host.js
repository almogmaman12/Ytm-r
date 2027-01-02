'use strict';
// Existing-incumbent read-only signer. Source-only: no production import,
// automatic enrollment, term issuance, transfer, or new key generation.
const crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite'),fs=require('node:fs');
const fail=()=>Error('Independent custodian state unconfirmed');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const counter=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const ms=x=>Number.isSafeInteger(x)&&x>0;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const exact=(o,k)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(n=>Object.hasOwn(o,n));
const stateFields=['version','kind','mode','signerDigest','endpointDigest','scopeDigest','termId','sequence','priorStateDigest','notBefore','expiresAt','binding'];
const leaseFields=['kind','subject','nonce','issuedAt','expiresAt'];
const admissionFields=['version','kind','deploymentBindingDigest','pinDigest','profileDigest','validatorSetDigest','nonce','issuedAt','expiresAt'];
const leaseBinding=['subject','revision','digest','index','headDigest'];
const admissionBinding=['deploymentBindingDigest','pinDigest','profileDigest','validatorSetDigest'];
const paths={lease:'/v1/ytmr/native-authority/lease-read',admission:'/v1/ytmr/native-authority/admission-read'};
const schema=[
 'CREATE TABLE custodian_state(id INTEGER PRIMARY KEY CHECK(id=1), envelope TEXT NOT NULL, state_digest TEXT NOT NULL)',
 'CREATE TABLE custodian_nonce(nonce TEXT PRIMARY KEY, issued_at INTEGER NOT NULL)'
];
function readCanonical(raw,fields){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>8192)throw fail();
 const o=JSON.parse(raw);
 if(!exact(o,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,o[k]])))!==raw)throw fail();
 return o;
}
function fingerprint(key){return hash(key.export({type:'spki',format:'der'}));}
function verifyEnvelope(raw,verificationKey,expected){
 const env=readCanonical(raw,['body','signature']);
 if(hash(raw)!==expected||typeof env.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(env.signature))throw fail();
 const sig=Buffer.from(env.signature,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==env.signature||!crypto.verify(null,Buffer.from(env.body),verificationKey,sig))throw fail();
 return readCanonical(env.body,stateFields);
}
function validateState(s,identity){
 if(s.version!==2||s.kind!=='ytmr-custodian-incumbent-floor-v2'||s.mode!==identity.mode||
  !['signerDigest','endpointDigest','scopeDigest'].every(k=>s[k]===identity[k])||!hex(s.termId)||
  !counter(s.sequence)||!hex(s.priorStateDigest)||!ms(s.notBefore)||!ms(s.expiresAt)||s.expiresAt<=s.notBefore||s.expiresAt-s.notBefore>86400000)throw fail();
 const b=s.binding,fields=s.mode==='lease'?leaseBinding:admissionBinding;
 if(!exact(b,fields)||JSON.stringify(b)!==JSON.stringify(Object.fromEntries(fields.map(k=>[k,b[k]]))))throw fail();
 if(s.mode==='lease'){
  if(![b.subject,b.digest,b.headDigest].every(hex)||!counter(b.revision)||!counter(b.index)||b.index==='0')throw fail();
 }else if(!fields.every(k=>hex(b[k])))throw fail();
 return s;
}
// Local durable storage prerequisite only. Caller must provision schema,
// exact signed floor and independently retained latest envelope digest on
// a qualified durable host. Missing file is refused; never auto-create,
// recover from untrusted DB state, or treat an ephemeral Render file as durable.
function openCustodianHost({file,mode,url,scopeDigest,endpointDigest,authenticationKey,authenticationKeyDigest,
 signerPrivateKey,signerDigest,authorityPublicKey,authoritySignerDigest,expectedStateDigest,clock=Date.now,elapsed=()=>performance.now()}={}){
 if(!Object.hasOwn(paths,mode)||![scopeDigest,endpointDigest,authenticationKey,authenticationKeyDigest,signerDigest,authoritySignerDigest,expectedStateDigest].every(hex)||
  signerDigest===authoritySignerDigest||typeof file!=='string'||!fs.statSync(file).isFile()||typeof clock!=='function'||typeof elapsed!=='function')throw fail();
 const u=new URL(url);
 if(u.href!==url||u.protocol!=='https:'||u.pathname!==paths[mode]||u.port||u.username||u.password||u.search||u.hash)throw fail();
 const signing=crypto.createPrivateKey(signerPrivateKey),signer=crypto.createPublicKey(signing),authority=crypto.createPublicKey(authorityPublicKey);
 if(signing.asymmetricKeyType!=='ed25519'||authority.asymmetricKeyType!=='ed25519'||fingerprint(signer)!==signerDigest||fingerprint(authority)!==authoritySignerDigest)throw fail();
 const auth=Buffer.from(authenticationKey,'hex');let derived,db,closed=false;
 const identity={mode,signerDigest,endpointDigest,scopeDigest};
 let pin=expectedStateDigest,high=0,mono=0,boot=0,bootMono=0,termDeadline=0,poisoned=false;
 function close(){if(!closed){closed=true;auth.fill(0);db?.close();}}
 function time(){
  const at=clock(),m=elapsed();
  if(closed||poisoned||!ms(at)||at<high||!Number.isFinite(m)||m<mono||
     boot!==0&&Math.abs((at-boot)-(m-bootMono))>250){poisoned=true;throw fail();}
  high=at;mono=m;return at;
 }
 function state(){
  const row=db.prepare('SELECT envelope,state_digest FROM custodian_state WHERE id=1').get();
  if(!row||row.state_digest!==pin)throw fail();
  return validateState(verifyEnvelope(row.envelope,authority,pin),identity);
 }
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const v=fn();db.exec('COMMIT');return v;}catch{try{db.exec('ROLLBACK');}catch{close();}throw fail();}
 }
 try{
  derived=crypto.pbkdf2Sync(auth,JSON.stringify(['ytmr-native-authority-custodian-pins-v2',mode,url,scopeDigest,signerDigest]),600000,64,'sha256');
  if(!crypto.timingSafeEqual(derived.subarray(0,32),Buffer.from(authenticationKeyDigest,'hex'))||
     !crypto.timingSafeEqual(derived.subarray(32),Buffer.from(endpointDigest,'hex')))throw fail();
  db=new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=0');
  boot=time();bootMono=mono;const initial=state();
  if(boot<initial.notBefore||boot>=initial.expiresAt)throw fail();
  termDeadline=mono+(initial.expiresAt-boot);
 }catch{close();throw fail();}finally{derived?.fill(0);}
 // Trusted host-only CAS. The new digest has to be independently retained
 // before calling this function. No request can set it. If CAS fails after
 // external advancement/restart the signer stays protected. Never change
 // membership, term, or window through this path.
 function advance(nextEnvelope,nextPin){
  if(!hex(nextPin)||mode!=='lease')throw fail();
  try{
   transaction(()=>{
    const prior=state(),next=validateState(verifyEnvelope(nextEnvelope,authority,nextPin),identity),at=time();
    if(next.termId!==prior.termId||next.notBefore!==prior.notBefore||next.expiresAt!==prior.expiresAt||at>=prior.expiresAt||mono>=termDeadline||
     next.priorStateDigest!==pin||BigInt(next.sequence)!==BigInt(prior.sequence)+1n||next.binding.subject!==prior.binding.subject||
     BigInt(next.binding.revision)<=BigInt(prior.binding.revision)||
     BigInt(next.binding.index)-BigInt(prior.binding.index)!==2n*(BigInt(next.binding.revision)-BigInt(prior.binding.revision)))throw fail();
    if(db.prepare('UPDATE custodian_state SET envelope=?,state_digest=? WHERE id=1 AND state_digest=?').run(nextEnvelope,nextPin,pin).changes!==1)throw fail();
   });
   pin=nextPin;
  }catch{close();throw fail();}
 }
 // Framework-neutral HTTPS adapter. TLS termination and size/time-limited
 // input streaming are host prerequisites. This accepts only the exact URL
 // and authenticated canonical request; no HTTP-provided authority pin.
 function handle({method,path,scope,mac,body}={}){
  const denied=()=>Object.freeze({status:403,body:'{}'});
  if(closed||poisoned||method!=='POST'||path!==u.pathname||scope!==scopeDigest||!hex(mac)||typeof body!=='string'||Buffer.byteLength(body)>8192)return denied();
  try{
   const actual=crypto.createHmac('sha256',auth).update(JSON.stringify(['ytmr-native-authority-custodian-read-v2',endpointDigest,scopeDigest,body])).digest();
   if(!crypto.timingSafeEqual(actual,Buffer.from(mac,'hex')))return denied();
   const r=readCanonical(body,mode==='lease'?leaseFields:admissionFields);
   if(!hex(r.nonce)||!ms(r.issuedAt)||!ms(r.expiresAt)||r.expiresAt-r.issuedAt>(mode==='lease'?60000:30000))return denied();
   const result=transaction(()=>{
    const now=time(),s=state(),b=s.binding;
    // A restart retains no monotonic deadline: require a request issued
    // strictly after this boot's trusted wall floor, and enforce live term.
    if(now<s.notBefore||now>=s.expiresAt||mono>=termDeadline||r.issuedAt<=boot||r.issuedAt<s.notBefore||r.issuedAt>now||
       now-r.issuedAt>4000||r.expiresAt<=now||r.expiresAt>s.expiresAt)throw fail();
    if(mode==='lease'){
     if(r.kind!=='ytmr-owner-lease-v1'||r.subject!==b.subject)throw fail();
    }else if(r.kind!=='ytmr-native-host-admission-v1'||r.version!==1||!admissionBinding.every(k=>r[k]===b[k]))throw fail();
    if(db.prepare('SELECT COUNT(*) AS n FROM custodian_nonce').get().n>=8192)throw fail();
    if(db.prepare('INSERT INTO custodian_nonce(nonce,issued_at) VALUES (?,?) ON CONFLICT(nonce) DO NOTHING').run(r.nonce,r.issuedAt).changes!==1)throw fail();
    const msg=mode==='lease'?JSON.stringify([r,b.revision,b.digest,b.index,b.headDigest]):body;
    const signature=crypto.sign(null,Buffer.from(msg),signing).toString('base64url');
    return mode==='lease'?{revision:b.revision,digest:b.digest,index:b.index,headDigest:b.headDigest,signature}:{body,signature};
   });
   // No signature leaves the process until nonce insertion has committed.
   if(time()>=r.expiresAt||mono>=termDeadline)throw fail();
   return Object.freeze({status:200,body:JSON.stringify(result)});
  }catch{return denied();}
 }
 return Object.freeze({handle,advance,close,productionEligible:false});
}
module.exports={openCustodianHost,custodianHostSchema:Object.freeze(schema)};
