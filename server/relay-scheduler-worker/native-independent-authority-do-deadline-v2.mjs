// Separate native SQLite Durable Object authority/journal transport.
// Unbound and disabled: no public worker route or auto initialization.
// Exact committed/pending authority only; NOT per-operation acceptance,
// lease issuance, election grant, application ACK or hosted qualification.
import {createHash,createHmac,hkdfSync,timingSafeEqual,randomBytes,createPublicKey,verify} from 'node:crypto';
import {validateJournalRecord,checkJournalCas} from '../cloud-witness-journal.mjs';
import {APP_PATH,APP_SCHEMA,applicationConfig,appMac,appAuthenticated,validateApplicationRequest,applicationTransaction,assertApplicationDrain,validateApplicationDrain} from './native-independent-application-log-do-deadline-v2.mjs';
const PATH='/v1/native-independent-authority',MAX_BODY=224*1024,MAX_RAW=65536,MAX_NONCES=256,READ_NONCES=192,WINDOW=30000,TTL=90000,MAX_HISTORY=8192,MAX_SUFFIX=16;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const seq=x=>typeof x==='string'&&/^[1-9][0-9]{0,3}$/.test(x)&&Number(x)<=MAX_HISTORY;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hash=x=>createHash('sha256').update(x).digest('hex');
const deny=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const fail=()=>Error('Native independent authority unconfirmed');
async function boundedCallback(fn,input){const ctl=new AbortController();let timer;try{return await Promise.race([Promise.resolve().then(()=>fn(Object.freeze({...input,signal:ctl.signal}))),new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(fail());},5000);})]);}finally{clearTimeout(timer);}}
const pinFields=['namespace','generation','deploymentDigest','objectId','genesisDigest','endpointDigest','verifierDigest','floorVerifierDigest','budgetDigest'];
const COST=Object.freeze({requests:1,reads:4096,writes:64});
const day=at=>new Date(at).toISOString().slice(0,10);
const budgetOK=b=>exact(b,['requests','reads','writes'])&&[b.requests,b.reads,b.writes].every(Number.isSafeInteger)&&b.requests>=1&&b.requests<=2000&&b.reads>=COST.reads&&b.reads<=2000000&&b.writes>=COST.writes&&b.writes<=20000;
function envBudget(env){const values=[env.NATIVE_AUTHORITY_DAILY_REQUESTS,env.NATIVE_AUTHORITY_DAILY_READ_ROWS,env.NATIVE_AUTHORITY_DAILY_WRITE_ROWS];if(!values.every(x=>typeof x==='string'&&/^[1-9][0-9]{0,6}$/.test(x)))throw fail();const b={requests:Number(values[0]),reads:Number(values[1]),writes:Number(values[2])};if(!budgetOK(b))throw fail();return b;}
const floorFields=['sequence','digest'];
const floorProofFields=['version','kind','pinDigest','sequence','digest','restoreControlDigest','issuedAt','expiresAt'];
const proofFields=['version','kind','pinDigest','beforeDigest','afterDigest','evidenceDigest','issuedAt','expiresAt'];
const pinOK=p=>exact(p,pinFields)&&pinFields.every(k=>hex(p[k]));
const floorOK=f=>exact(f,floorFields)&&seq(f.sequence)&&hex(f.digest);
const canonical=(raw,max)=>{if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();let x;try{x=JSON.parse(raw);}catch{throw fail();}if(JSON.stringify(x)!==raw)throw fail();return x;};
function verifierKey(pem,p,which='verifierDigest'){try{const k=createPublicKey(pem);if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({format:'pem',type:'spki'})!==pem||hash(k.export({format:'der',type:'spki'}))!==p[which])throw fail();return k;}catch{throw fail();}}
function checkedFloorProof(envelope,p,key,at){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const v=canonical(envelope.body,4096),sig=Buffer.from(envelope.signature,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig)||!exact(v,floorProofFields)||JSON.stringify(Object.fromEntries(floorProofFields.map(k=>[k,v[k]])))!==envelope.body||v.version!==1||v.kind!=='native-authority-external-floor-v1'||v.pinDigest!==hash(pinRaw(p))||!floorOK({sequence:v.sequence,digest:v.digest})||!hex(v.restoreControlDigest)||![v.issuedAt,v.expiresAt,at].every(Number.isSafeInteger)||v.issuedAt<=0||at<v.issuedAt||at>=v.expiresAt||v.expiresAt-v.issuedAt>60000)throw fail();
 return {sequence:v.sequence,digest:v.digest};
}
function transitionProof(envelope,p,key,beforeDigest,afterDigest,at,fresh=true){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
 const v=canonical(envelope.body,4096),sig=Buffer.from(envelope.signature,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==envelope.signature||!verify(null,Buffer.from(envelope.body),key,sig)||!exact(v,proofFields)||JSON.stringify(Object.fromEntries(proofFields.map(k=>[k,v[k]])))!==envelope.body||v.version!==1||v.kind!=='native-authority-transition-proof-v1'||v.pinDigest!==hash(pinRaw(p))||v.beforeDigest!==beforeDigest||v.afterDigest!==afterDigest||!hex(v.evidenceDigest)||![v.issuedAt,v.expiresAt,at].every(Number.isSafeInteger)||v.issuedAt<=0||at<v.issuedAt||v.expiresAt<=v.issuedAt||fresh&&at>=v.expiresAt||v.expiresAt-v.issuedAt>300000)throw fail();
}
const equalMac=(a,b)=>hex(a)&&hex(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const pinRaw=p=>JSON.stringify(Object.fromEntries(pinFields.map(k=>[k,p[k]])));
const key=(root,p,label)=>Buffer.from(hkdfSync('sha256',Buffer.from(root,'hex'),Buffer.from(p.namespace,'hex'),label+'\n'+hash(pinRaw(p)),32));
const mac=(k,parts)=>createHmac('sha256',k).update(parts.join('\n')).digest('hex');
const label=(role,kind)=>'ytmr-native-independent-authority-'+role+'-'+kind+'-v1';
const parts=(p,role,kind,nonce,stamp,body)=>[label(role,kind),hash(pinRaw(p)),'POST',PATH,nonce,stamp,hash(body)];
const SCHEMA=Object.freeze({
 authority_marker:'CREATE TABLE authority_marker(id INTEGER PRIMARY KEY CHECK(id=1),pin_raw TEXT NOT NULL,last_at INTEGER NOT NULL,budget_day TEXT NOT NULL,used_requests INTEGER NOT NULL,reserved_reads INTEGER NOT NULL,reserved_writes INTEGER NOT NULL)',
 authority_history:'CREATE TABLE authority_history(sequence INTEGER PRIMARY KEY CHECK(sequence>=1),record_raw TEXT NOT NULL,record_digest TEXT NOT NULL,prior_digest TEXT NOT NULL,proof_raw TEXT NOT NULL)',
 authority_nonce:'CREATE TABLE authority_nonce(nonce TEXT PRIMARY KEY,expires_at INTEGER NOT NULL)'
});
// Exact approved DDL contract only; no runtime call executes it.
export const NATIVE_AUTHORITY_DO_DDL=Object.freeze(Object.values(SCHEMA));
async function bounded(req,max){
 const reader=req.body?.getReader();if(!reader)throw fail();let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
function record(raw,p){const v=validateJournalRecord(raw,p.namespace);if(!seq(v.sequence)||Buffer.byteLength(raw)>MAX_RAW)throw fail();return v;}
function row(rows,p,verifier,at){if(rows.length!==1)throw fail();const r=rows[0];if(!exact(r,['sequence','raw','digest','priorDigest','proofRaw'])||!seq(r.sequence)||!hex(r.digest)||typeof r.raw!=='string'||hash(r.raw)!==r.digest||record(r.raw,p).sequence!==r.sequence)throw fail();if(r.sequence==='1'){if(r.priorDigest!==''||r.proofRaw!==''||r.digest!==p.genesisDigest)throw fail();}else{if(!hex(r.priorDigest))throw fail();transitionProof(canonical(r.proofRaw,8192),p,verifier,r.priorDigest,r.digest,at,false);}return r;}
// The projected sequence is decimal TEXT for lossless transport. ORDER BY
// must qualify the native INTEGER column, not its same-name text alias.
const select='SELECT CAST(sequence AS TEXT) AS sequence,CASE WHEN length(CAST(record_raw AS BLOB))<='+MAX_RAW+' THEN record_raw END AS raw,record_digest AS digest,prior_digest AS priorDigest,CASE WHEN length(CAST(proof_raw AS BLOB))<=8192 THEN proof_raw END AS proofRaw FROM authority_history';
function genesis(r,p){const v=record(r.raw,p),s=canonical(v.committed.raw,16384);if(r.sequence!=='1'||r.digest!==p.genesisDigest||v.phase!=='committed'||s.phase!=='retired_read_only'||s.index!=='1')throw fail();}
function envPin(env){return {namespace:env.NATIVE_AUTHORITY_NAMESPACE,generation:env.NATIVE_AUTHORITY_GENERATION,deploymentDigest:env.NATIVE_AUTHORITY_DEPLOYMENT_DIGEST,objectId:env.NATIVE_AUTHORITY_OBJECT_ID,genesisDigest:env.NATIVE_AUTHORITY_GENESIS_DIGEST,endpointDigest:env.NATIVE_AUTHORITY_ENDPOINT_DIGEST,verifierDigest:env.NATIVE_AUTHORITY_VERIFIER_DIGEST,floorVerifierDigest:env.NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST,budgetDigest:env.NATIVE_AUTHORITY_BUDGET_DIGEST};}
function validatedRequest(raw,p,role,verificationKey,floorVerificationKey,at){
 if(p.verifierDigest===p.floorVerifierDigest)throw fail();
 const verifier=verifierKey(verificationKey,p),floorVerifier=verifierKey(floorVerificationKey,p,'floorVerifierDigest'),b=canonical(raw,MAX_BODY);
 if(b.version!==1||b.pinDigest!==hash(pinRaw(p))||!floorOK(b.floor)||!(b.op==='read'&&exact(b,['version','pinDigest','floor','floorProof','op'])||b.op==='cas'&&(exact(b,['version','pinDigest','floor','floorProof','op','before','after','proof'])||exact(b,['version','pinDigest','floor','floorProof','op','before','after','proof','appDrain']))))throw fail();
 const floor=checkedFloorProof(b.floorProof,p,floorVerifier,at);
 if(floor.sequence!==b.floor.sequence||floor.digest!==b.floor.digest)throw fail();
 if(b.op==='cas'){if(role!=='cas')throw fail();record(b.before,p);record(b.after,p);checkJournalCas(b.before,b.after,p.namespace);transitionProof(b.proof,p,verifier,hash(b.before),hash(b.after),at);if(hash(b.before)!==floor.digest||record(b.before,p).sequence!==floor.sequence)throw fail();}
 return {b,verifier,floorVerifier};
}
function nativeAdmission(ctx,p,budget,app,application,role,nonce,stamp,at){return ctx.storage.transactionSync(()=>{
   const sql=ctx.storage.sql,defs=sql.exec("SELECT name,type,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name LIMIT 6").toArray();
   const schema=app?{...SCHEMA,...APP_SCHEMA}:SCHEMA;
   if(defs.length!==Object.keys(schema).length||defs.some(x=>x.type!=='table'||x.tbl_name!==x.name||schema[x.name]!==x.sql))throw fail();
   const marker=sql.exec('SELECT id,pin_raw,last_at,budget_day,used_requests,reserved_reads,reserved_writes FROM authority_marker LIMIT 2').toArray();
   if(marker.length!==1||marker[0].id!==1||marker[0].pin_raw!==pinRaw(p)||!Number.isSafeInteger(marker[0].last_at)||marker[0].last_at<0)throw fail();
   const now=Date.now();if(now<at||now<marker[0].last_at||Math.abs(now-Number(stamp))>WINDOW)throw fail();
   const d=day(now),m=marker[0];
   if(typeof m.budget_day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(m.budget_day)||m.budget_day>d||![m.used_requests,m.reserved_reads,m.reserved_writes].every(x=>Number.isSafeInteger(x)&&x>=0)||m.reserved_reads!==m.used_requests*COST.reads||m.reserved_writes!==m.used_requests*COST.writes)throw fail();
   const used=m.budget_day===d?{requests:m.used_requests,reads:m.reserved_reads,writes:m.reserved_writes}:{requests:0,reads:0,writes:0};
   const nextBudget={requests:used.requests+COST.requests,reads:used.reads+COST.reads,writes:used.writes+COST.writes};
   if(Object.keys(nextBudget).some(k=>nextBudget[k]+(application?app.pin.authorityReserveRequests*COST[k]:0)>budget[k]))return {status:429};
   sql.exec('UPDATE authority_marker SET last_at=?,budget_day=?,used_requests=?,reserved_reads=?,reserved_writes=? WHERE id=1',now,d,nextBudget.requests,nextBudget.reads,nextBudget.writes);
   const ct=()=>sql.exec('SELECT count(*) AS n FROM (SELECT nonce FROM authority_nonce LIMIT 257)').toArray()[0]?.n;
   const existing=ct();if(!Number.isSafeInteger(existing)||existing<0||existing>MAX_NONCES)return {status:503};
   if(sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',nonce).toArray().length)return {status:409};
   sql.exec('DELETE FROM authority_nonce WHERE nonce IN (SELECT nonce FROM authority_nonce WHERE expires_at<=? ORDER BY expires_at,nonce LIMIT 16)',now);
   const n=ct();if(!Number.isSafeInteger(n)||n<0||n>=(role==='read'||application?READ_NONCES:MAX_NONCES))return {status:429};
   sql.exec('INSERT INTO authority_nonce VALUES(?,?)',nonce,now+TTL);return {status:200,now};
 });}
export class NativeIndependentAuthority {
 constructor(ctx,env){this.ctx=ctx;this.sql=ctx.storage.sql;this.pin=Object.freeze(envPin(env));this.readKey=env.NATIVE_AUTHORITY_READ_KEY;this.casKey=env.NATIVE_AUTHORITY_CAS_KEY;this.enabled=env.NATIVE_AUTHORITY_ENABLED==='true'&&env.NATIVE_APP_DEADLINE_V2_ISOLATED_ONLY==='true';this.verificationKey=env.NATIVE_AUTHORITY_VERIFICATION_KEY;this.floorVerificationKey=env.NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY;this.env=env;}
 async fetch(req){
  const p=this.pin,url=new URL(req.url);
  if(url.pathname===APP_PATH)return this.fetchApplication(req);
  if(url.pathname!==PATH||url.search||url.hash||req.method!=='POST')return deny(404);
  if(!this.enabled||!pinOK(p)||p.objectId!==this.ctx.id.toString()||p.endpointDigest!==hash(url.href)||!hex(this.readKey)||!hex(this.casKey)||this.readKey===this.casKey||Object.values(p).includes(this.readKey)||Object.values(p).includes(this.casKey))return deny(503);
  const role=req.headers.get('x-authority-role'),nonce=req.headers.get('x-authority-nonce'),stamp=req.headers.get('x-authority-timestamp'),sig=req.headers.get('x-authority-signature');
  let at=Date.now();if(!['read','cas'].includes(role)||!hex(nonce)||!/^\d{13}$/.test(stamp||'')||!hex(sig)||Math.abs(at-Number(stamp))>WINDOW)return deny(401);
  let raw;try{raw=await bounded(req,MAX_BODY);}catch{return deny(413);}
  const root=role==='read'?this.readKey:this.casKey,reqKey=key(root,p,label(role,'request')),resKey=key(root,p,label(role,'response'));
  if(!equalMac(sig,mac(reqKey,parts(p,role,'request',nonce,stamp,raw))))return deny(401);
  let b,verifier,floorVerifier,budget;
  try{budget=envBudget(this.env);if(hash(JSON.stringify(budget))!==p.budgetDigest)throw fail();({b,verifier,floorVerifier}=validatedRequest(raw,p,role,this.verificationKey,this.floorVerificationKey,at));}
  catch{return deny(400);}
  // Reserve before any history/floor lookup. Controlled replay/cap/invalid
  // nonce denials commit the conservative reservation, not a retry loop.
  let admission,app;
  try{app=applicationConfig(this.env,p,hash(pinRaw(p)));if(b.op==='cas'){if(app)validateApplicationDrain(app,b.appDrain,b.floor.digest,at);else if(Object.hasOwn(b,'appDrain'))throw fail();}admission=nativeAdmission(this.ctx,p,budget,app,false,role,nonce,stamp,at);}catch{return deny(503);}
  if(admission.status!==200)return deny(admission.status);
  let result;
  try{result=this.ctx.storage.transactionSync(()=>{
   const sql=this.sql,now=Date.now();if(now<admission.now||Math.abs(now-Number(stamp))>WINDOW)throw fail();
   checkedFloorProof(b.floorProof,p,floorVerifier,now);
   if(b.op==='cas')transitionProof(b.proof,p,verifier,hash(b.before),hash(b.after),now);
   const latest=row(sql.exec(select+' ORDER BY authority_history.sequence DESC LIMIT 1').toArray(),p,verifier,now);
   genesis(row(sql.exec(select+' WHERE sequence=1').toArray(),p,verifier,now),p);
   const distance=Number(latest.sequence)-Number(b.floor.sequence);
   if(distance<0||distance>MAX_SUFFIX)throw fail();
   const suffix=sql.exec(select+' WHERE sequence>=CAST(? AS INTEGER) AND sequence<=CAST(? AS INTEGER) ORDER BY authority_history.sequence LIMIT '+(MAX_SUFFIX+1),b.floor.sequence,latest.sequence).toArray();
   if(suffix.length!==distance+1)throw fail();let prior=null;
   for(const entry of suffix){const next=row([entry],p,verifier,now);if(prior){if(Number(next.sequence)!==Number(prior.sequence)+1||next.priorDigest!==prior.digest)throw fail();checkJournalCas(prior.raw,next.raw,p.namespace);}else if(next.sequence!==b.floor.sequence||next.digest!==b.floor.digest)throw fail();prior=next;}
   if(prior.digest!==latest.digest)throw fail();
   const floorConfirmed=distance===0;
   if(b.op==='read')return {changed:false,head:latest,floorConfirmed};
   if(!floorConfirmed||latest.raw!==b.before)return {changed:false,head:latest,floorConfirmed};
   if(app)assertApplicationDrain(sql,app,now,b.appDrain,b.floor.digest);
   const next=record(b.after,p),digest=hash(b.after);
   const inserted=sql.exec('INSERT INTO authority_history(sequence,record_raw,record_digest,prior_digest,proof_raw) VALUES(CAST(? AS INTEGER),?,?,?,?) RETURNING CAST(sequence AS TEXT) AS sequence',next.sequence,b.after,digest,latest.digest,JSON.stringify(b.proof)).toArray();
   if(inserted.length!==1||inserted[0].sequence!==next.sequence)throw fail();
   return {changed:true,head:row(sql.exec(select+' WHERE sequence=CAST(? AS INTEGER)',next.sequence).toArray(),p,verifier,now),floorConfirmed:false};
  });}catch{return deny(503);}
  const body=JSON.stringify({version:1,pinDigest:hash(pinRaw(p)),role,op:b.op,nonce,floor:b.floor,changed:result.changed,head:result.head,floorConfirmed:result.floorConfirmed,productionEligible:false,authorityGranted:false,applicationAck:false});
  if(Buffer.byteLength(body)>MAX_BODY)return deny(503);
  // Default DO output gate waits for native storage commit before response.
  return new Response(body,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-authority-signature':mac(resKey,parts(p,role,'response',nonce,'200',body))}});
 }
 async fetchApplication(req){
  const p=this.pin,url=new URL(req.url);
  if(req.method!=='POST'||url.search||url.hash||!this.enabled||!pinOK(p)||p.objectId!==this.ctx.id.toString())return deny(404);
  // Existing authority HTTPS digest binds the origin; app route is fixed.
  const authorityUrl=new URL(url.href);authorityUrl.pathname=PATH;
  if(p.endpointDigest!==hash(authorityUrl.href))return deny(503);
  let app,budget,verifier,floorVerifier;try{app=applicationConfig(this.env,p,hash(pinRaw(p)));budget=envBudget(this.env);if(!app||hash(JSON.stringify(budget))!==p.budgetDigest)throw fail();verifier=verifierKey(this.verificationKey,p);floorVerifier=verifierKey(this.floorVerificationKey,p,'floorVerifierDigest');}catch{return deny(503);}
  const role=req.headers.get('x-app-log-role'),nonce=req.headers.get('x-app-log-nonce'),stamp=req.headers.get('x-app-log-timestamp'),sig=req.headers.get('x-app-log-signature'),at=Date.now();
  if(!['read','append'].includes(role)||!hex(nonce)||!/^\d{13}$/.test(stamp||'')||Math.abs(at-Number(stamp))>WINDOW)return deny(401);
  let raw;try{raw=await bounded(req,MAX_BODY);}catch{return deny(413);}
  if(!appAuthenticated(app,p,role,nonce,stamp,raw,sig))return deny(401);
  const checkFloor=(floor,proof,now)=>{if(!floorOK(floor))throw fail();const v=checkedFloorProof(proof,p,floorVerifier,now);if(!floorOK(v)||v.sequence!==floor.sequence||v.digest!==floor.digest)throw fail();};
  let request;try{request=validateApplicationRequest(raw,p,app,role,at,checkFloor);}catch{return deny(400);}
  let admission;try{admission=nativeAdmission(this.ctx,p,budget,app,true,role,nonce,stamp,at);}catch{return deny(503);}
  if(admission.status!==200)return deny(admission.status);
  let result;
  try{result=this.ctx.storage.transactionSync(()=>{
   const sql=this.sql,now=Date.now();if(now<admission.now||Math.abs(now-Number(stamp))>WINDOW)throw fail();
   const checked=validateApplicationRequest(raw,p,app,role,now,checkFloor);
   const latest=row(sql.exec(select+' ORDER BY authority_history.sequence DESC LIMIT 1').toArray(),p,verifier,now);
   genesis(row(sql.exec(select+' WHERE sequence=1').toArray(),p,verifier,now),p);
   if(latest.sequence!==checked.x.authorityFloor.sequence||latest.digest!==checked.x.authorityFloor.digest)throw fail();
   if(latest.sequence!=='1'){const prior=row(sql.exec(select+' WHERE sequence=CAST(? AS INTEGER)',String(Number(latest.sequence)-1)).toArray(),p,verifier,now);if(latest.priorDigest!==prior.digest)throw fail();checkJournalCas(prior.raw,latest.raw,p.namespace);}
   const j=record(latest.raw,p);if(j.phase!=='committed')throw fail();const active=canonical(j.committed.raw,16384);
   return applicationTransaction(sql,p,app,checked,{phase:active.phase,owner:active.owner,epoch:active.epoch,digest:j.committed.digest},now);
  });}catch{return deny(503);}
  if(request.admittedDeadline&&result.changed){const after=Date.now();if(!Number.isSafeInteger(result.acceptedClockFloor)||after<result.acceptedClockFloor||after>=request.admittedDeadline.deadline)return deny(503);}
  const body=JSON.stringify({version:1,pinDigest:hash(pinRaw(p)),appPinDigest:app.digest,role,op:request.x.op,nonce,authorityFloor:request.x.authorityFloor,changed:result.changed,heads:result.heads,globalHead:result.globalHead,latestConfirmed:result.latestConfirmed,productionEligible:false,authorityGranted:false,applicationAck:false});
  if(Buffer.byteLength(body)>MAX_BODY)return deny(503);
  return new Response(body,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-app-log-signature':appMac(app,p,role,'response',nonce,'200',body)}});
 }

}
// Optional separate Worker entry. Existing scheduler never imports/binds it.
// Authenticate before forwarding to the sole pinned object; no app DB
// bindings, generic route, implicit startup or fallback.
async function forwardApplication(req,env,p,url){
 const base=new URL(url.href);base.pathname=PATH;if(!pinOK(p)||p.endpointDigest!==hash(base.href))return deny(503);
 let app,floorVerifier;try{app=applicationConfig(env,p,hash(pinRaw(p)));if(!app||hash(JSON.stringify(envBudget(env)))!==p.budgetDigest)throw fail();floorVerifier=verifierKey(env.NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY,p,'floorVerifierDigest');}catch{return deny(503);}
 const role=req.headers.get('x-app-log-role'),nonce=req.headers.get('x-app-log-nonce'),stamp=req.headers.get('x-app-log-timestamp'),sig=req.headers.get('x-app-log-signature'),at=Date.now();
 if(!['read','append'].includes(role)||!hex(nonce)||!/^\d{13}$/.test(stamp||'')||Math.abs(at-Number(stamp))>WINDOW)return deny(401);
 let raw;try{raw=await bounded(req,MAX_BODY);}catch{return deny(413);}
 if(!appAuthenticated(app,p,role,nonce,stamp,raw,sig))return deny(401);
 const checkFloor=(floor,proof,now)=>{if(!floorOK(floor))throw fail();const v=checkedFloorProof(proof,p,floorVerifier,now);if(v.sequence!==floor.sequence||v.digest!==floor.digest)throw fail();};
 try{validateApplicationRequest(raw,p,app,role,at,checkFloor);}catch{return deny(400);}
 try{const gate=await env.NATIVE_APP_LOG_RATE_LIMITER.limit({key:'native-app-log:'+app.digest});if(gate?.success!==true)return deny(429);const ns=env.NATIVE_AUTHORITY_DO,id=ns.idFromString(p.objectId);if(id.toString()!==p.objectId)throw fail();return await ns.get(id).fetch(new Request(url.href,{method:'POST',headers:req.headers,body:raw}));}catch{return deny(503);}
}
export default {async fetch(req,env){
 const p=envPin(env),url=new URL(req.url);
 if(env.NATIVE_AUTHORITY_ENABLED!=='true'||env.NATIVE_APP_DEADLINE_V2_ISOLATED_ONLY!=='true'||url.search||url.hash||req.method!=='POST')return deny(404);
 if(url.pathname===APP_PATH)return forwardApplication(req,env,p,url);
 if(url.pathname!==PATH)return deny(404);
 if(!pinOK(p)||p.endpointDigest!==hash(url.href)||!hex(env.NATIVE_AUTHORITY_READ_KEY)||!hex(env.NATIVE_AUTHORITY_CAS_KEY)||env.NATIVE_AUTHORITY_READ_KEY===env.NATIVE_AUTHORITY_CAS_KEY||Object.values(p).includes(env.NATIVE_AUTHORITY_READ_KEY)||Object.values(p).includes(env.NATIVE_AUTHORITY_CAS_KEY))return deny(503);
 try{if(hash(JSON.stringify(envBudget(env)))!==p.budgetDigest)throw fail();}catch{return deny(503);}
 const role=req.headers.get('x-authority-role'),nonce=req.headers.get('x-authority-nonce'),stamp=req.headers.get('x-authority-timestamp'),sig=req.headers.get('x-authority-signature');
 if(!['read','cas'].includes(role)||!hex(nonce)||!/^\d{13}$/.test(stamp||'')||!hex(sig)||Math.abs(Date.now()-Number(stamp))>WINDOW)return deny(401);
 let raw;try{raw=await bounded(req,MAX_BODY);}catch{return deny(413);}
 const root=role==='read'?env.NATIVE_AUTHORITY_READ_KEY:env.NATIVE_AUTHORITY_CAS_KEY;
 if(!equalMac(sig,mac(key(root,p,label(role,'request')),parts(p,role,'request',nonce,stamp,raw))))return deny(401);
 try{const at=Date.now(),{b}=validatedRequest(raw,p,role,env.NATIVE_AUTHORITY_VERIFICATION_KEY,env.NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY,at),app=applicationConfig(env,p,hash(pinRaw(p)));if(b.op==='cas'){if(app)validateApplicationDrain(app,b.appDrain,b.floor.digest,at);else if(Object.hasOwn(b,'appDrain'))throw fail();}}catch{return deny(400);}
 try{
  const gate=await env.NATIVE_AUTHORITY_RATE_LIMITER.limit({key:'native-authority:'+hash(pinRaw(p))});
  if(gate?.success!==true)return deny(429);
  const ns=env.NATIVE_AUTHORITY_DO,id=ns.idFromString(p.objectId);
  if(id.toString()!==p.objectId)throw fail();
  return await ns.get(id).fetch(new Request(url.href,{method:'POST',headers:req.headers,body:raw}));
 }catch{return deny(503);}
}};
export function createNativeDoAuthorityClient({endpointUrl,pin,role,key:root,floor,reserve,verificationKey,floorVerificationKey,readExternalFloorProof,fetchImpl=globalThis.fetch,now=Date.now,nonceFactory=()=>randomBytes(32).toString('hex')}={}){
 let url;try{url=new URL(endpointUrl);}catch{throw fail();}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!==PATH||url.search||url.hash||url.href!==endpointUrl||!pinOK(pin)||pin.endpointDigest!==hash(url.href)||!['read','cas'].includes(role)||!hex(root)||Object.values(pin).includes(root)||!floorOK(floor)||typeof reserve!=='function'||typeof readExternalFloorProof!=='function'||pin.floorVerifierDigest===pin.verifierDigest||typeof fetchImpl!=='function'||typeof now!=='function'||typeof nonceFactory!=='function')throw fail();
 const p=Object.freeze({...pin}),initial=Object.freeze({...floor}),reqKey=key(root,p,label(role,'request')),resKey=key(root,p,label(role,'response'));
 const verifier=verifierKey(verificationKey,p),floorVerifier=verifierKey(floorVerificationKey,p,'floorVerifierDigest');
 let seen=initial,external=initial,externalConfirmed=false,confirmedUntil=0,confirmedAt=0,poison=false,uncertain=false,tail=Promise.resolve();
 const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 async function send(op,fields={}){
  if(poison||op==='cas'&&(role!=='cas'||uncertain))throw fail();
  externalConfirmed=false;confirmedUntil=0;confirmedAt=0;
  const floorProof=structuredClone(await boundedCallback(readExternalFloorProof,{pinDigest:hash(pinRaw(p)),minimumFloor:{...external},observedFloor:{...seen}}));
  const anchor=Object.freeze(checkedFloorProof(floorProof,p,floorVerifier,now()));
  if(Number(anchor.sequence)<Number(external.sequence)||anchor.sequence===external.sequence&&anchor.digest!==external.digest||anchor.sequence===seen.sequence&&anchor.digest!==seen.digest){poison=true;throw fail();}
  if(op==='cas'&&(anchor.sequence!==record(fields.before,p).sequence||anchor.digest!==hash(fields.before)||Number(anchor.sequence)<Number(seen.sequence)))throw fail();
  external=anchor;externalConfirmed=false;
  const nonce=nonceFactory(),stamp=String(now());
  const raw=JSON.stringify({version:1,pinDigest:hash(pinRaw(p)),floor:anchor,floorProof,op,...fields});
  if(!hex(nonce)||!/^\d{13}$/.test(stamp)||Buffer.byteLength(raw)>MAX_BODY)throw fail();
  // Conservative reservation, not measured provider billed-row proof. Reads
  // persist a nonce, and pruning up to 16 old nonces is a bounded write.
  if(await boundedCallback(reserve,{kind:op,provider:'Cloudflare DO',objectDigest:hash(p.objectId),maxRequests:COST.requests,maxReadRows:COST.reads,maxWriteRows:COST.writes,maxRequestBytes:MAX_BODY,maxDurationMs:5000})!==true)throw fail();
  let r;
  try{
   r=await fetchImpl(url.href,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json','x-authority-role':role,'x-authority-timestamp':stamp,'x-authority-nonce':nonce,'x-authority-signature':mac(reqKey,parts(p,role,'request',nonce,stamp,raw))},body:raw});
   if(r.status!==200||r.redirected)throw fail();const body=await bounded(r,MAX_BODY);
   if(!equalMac(r.headers.get('x-authority-signature'),mac(resKey,parts(p,role,'response',nonce,'200',body))))throw fail();
   const v=canonical(body,MAX_BODY);
   if(!exact(v,['version','pinDigest','role','op','nonce','floor','changed','head','floorConfirmed','productionEligible','authorityGranted','applicationAck'])||v.version!==1||v.pinDigest!==hash(pinRaw(p))||v.role!==role||v.op!==op||v.nonce!==nonce||!floorOK(v.floor)||v.floor.sequence!==anchor.sequence||v.floor.digest!==anchor.digest||typeof v.changed!=='boolean'||typeof v.floorConfirmed!=='boolean'||v.productionEligible!==false||v.authorityGranted!==false||v.applicationAck!==false)throw fail();
   checkedFloorProof(floorProof,p,floorVerifier,now());
   const head=row([v.head],p,verifier,now());if(head.sequence==='1')genesis(head,p);
   if(Number(head.sequence)<Number(anchor.sequence)||Number(head.sequence)<Number(seen.sequence)||head.sequence===anchor.sequence&&head.digest!==anchor.digest||head.sequence===seen.sequence&&head.digest!==seen.digest){poison=true;throw fail();}
   if(op==='read'&&v.changed||op==='cas'&&v.changed&&head.raw!==fields.after||v.floorConfirmed!==(head.sequence===anchor.sequence&&head.digest===anchor.digest))throw fail();
   seen=Object.freeze({sequence:head.sequence,digest:head.digest});externalConfirmed=v.floorConfirmed;confirmedUntil=externalConfirmed?canonical(floorProof.body,4096).expiresAt:0;confirmedAt=externalConfirmed?now():0;
   return {head,changed:v.changed,floorConfirmed:v.floorConfirmed};
  }catch(e){if(op==='cas')uncertain=true;throw fail();}
 }
 function read(){return serial(async()=>{const r=await send('read');return r.head.raw;});}
 function readCommittedAuthority(){return serial(async()=>{const r=await send('read'),j=record(r.head.raw,p);if(!r.floorConfirmed||j.phase!=='committed')throw fail();return j.committed.raw;});}
 const api={read,readCommittedAuthority,status:()=>{const at=now();return Object.freeze({uncertainCas:uncertain,retainedFloor:{...external},observedFloor:{...seen},externalFloorConfirmed:externalConfirmed&&Number.isSafeInteger(at)&&at>=confirmedAt&&at<confirmedUntil,productionEligible:false,authorityGranted:false,applicationAck:false});}};
 if(role==='cas')api.cas=(before,after,proof,appDrain)=>{const signed=structuredClone(proof),drain=appDrain===undefined?null:structuredClone(appDrain);return serial(async()=>{record(before,p);record(after,p);checkJournalCas(before,after,p.namespace);transitionProof(signed,p,verifier,hash(before),hash(after),now());return (await send('cas',{before,after,proof:signed,...(drain?{appDrain:drain}:{})})).changed;});};
 return Object.freeze(api);
}
