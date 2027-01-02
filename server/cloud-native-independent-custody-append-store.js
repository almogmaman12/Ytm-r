'use strict';
// Source-only owner-device durable ciphertext append prerequisite. No HTTP
// listener, key generation, proof signer, app DB, election, materialization,
// ACK, or production import. It does not decrypt or decide app operations.
const crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path');
const {nativeWriteLogNamespace,nativeWriteLogDoHead}=require('./cloud-native-write-log-protocol');
const fail=()=>Error('Independent custody append unconfirmed');
const H=v=>crypto.createHash('sha256').update(v).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const ms=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const termFields=['version','kind','namespace','deploymentDigest','generation','authorityDigest','ownerProvider','ownerResourceDigest','ownerEpoch','journalDomain',
 'journalResourceDigest','profileDigest','qualificationDigest','storageResourceDigest','enrollmentReceiptDigest','termId','initialIndex','initialHeadDigest',
 'grantVerifierDigest','nativeVerifierDigest','floorVerifierDigest','notBefore','expiresAt'];
const grantFields=['version','kind','subjectDigest','issuedAt','expiresAt'];
const floorFields=['version','kind','termDigest','profileDigest','index','headDigest','authorityDigest','externalCustodyReceiptDigest','issuedAt','expiresAt'];
const appendFields=['version','kind','termDigest','profileDigest','grantSubjectDigest','operationHandle','operationCommitment','phase','priorIndex','priorHeadDigest','recordIndex','recordHeadDigest',
 'nativeReadbackDigest','nonce','issuedAt','expiresAt'];
const nativeFields=['version','kind','termDigest','profileDigest','grantSubjectDigest','operationHandle','operationCommitment','intentHeadDigest','resultHeadDigest',
 'ownerProvider','ownerResourceDigest','ownerEpoch','effectRevision','nativeReceiptDigest','nativeCommitReceiptDigest','nativeReadbackReceiptDigest','committedAt','issuedAt','expiresAt'];
const schema=Object.freeze([
 'CREATE TABLE custody_log_state(id INTEGER PRIMARY KEY CHECK(id=1),term_digest TEXT NOT NULL,head_raw TEXT NOT NULL)',
 'CREATE TABLE custody_log_slots(handle TEXT PRIMARY KEY,commitment TEXT NOT NULL,grant_subject TEXT NOT NULL,base_head TEXT NOT NULL,intent_head TEXT NOT NULL,result_head TEXT,native_readback_digest TEXT)',
 'CREATE TABLE custody_log_entries(idx TEXT PRIMARY KEY,head_digest TEXT UNIQUE NOT NULL,head_raw TEXT NOT NULL,operation_handle TEXT NOT NULL,phase TEXT NOT NULL,committed_at INTEGER NOT NULL,grant_proof TEXT NOT NULL,append_proof TEXT NOT NULL,floor_proof TEXT NOT NULL,native_proof TEXT)',
 'CREATE TABLE custody_log_nonces(nonce TEXT PRIMARY KEY)'
]);
// Exact source-defined schema (including SQLite autoindexes). Do not
// initialize, repair, or accept a plausible subset with unknown triggers,
// views or constraints. Logical retained byte cap is not physical SQLite
// file-size/overhead or provider quota evidence.
const schemaInventory=Object.freeze([
 ...schema.map(sql=>{const name=/^CREATE TABLE ([a-z_]+)\(/.exec(sql)[1];return {type:'table',name,tbl_name:name,sql};}),
 ...[['custody_log_entries',1],['custody_log_entries',2],['custody_log_nonces',1],['custody_log_slots',1]].map(([table,i])=>({type:'index',name:'sqlite_autoindex_'+table+'_'+i,tbl_name:table,sql:null}))
].sort((a,b)=>a.name.localeCompare(b.name)));
const MAX_ENTRIES=1024,MAX_LOGICAL_BYTES=33554432;
function validateSchema(db){
 const count=db.prepare('SELECT COUNT(*) AS n,COALESCE(MAX(length(CAST(sql AS BLOB))),0) AS bytes,COALESCE(MAX(max(length(CAST(type AS BLOB)),length(CAST(name AS BLOB)),length(CAST(tbl_name AS BLOB)))),0) AS name_bytes FROM sqlite_schema').get();
 if(count.n!==schemaInventory.length||count.bytes>8192||count.name_bytes>128)throw fail();
 const rows=db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY name').all();
 if(!same(rows,schemaInventory))throw fail();
}
function boundedHistory(db){
 // Count/byte/field limits BEFORE any .all(): a corrupt/malicious oversized
 // reservation or nonce table cannot allocate an unbounded JS result.
 const entries=db.prepare(`SELECT COUNT(*) AS n,COUNT(idx) AS key_count,
 COALESCE(SUM(COALESCE(length(CAST(idx AS BLOB)),0)+length(CAST(head_digest AS BLOB))+length(CAST(head_raw AS BLOB))+length(CAST(operation_handle AS BLOB))+length(CAST(phase AS BLOB))+
 length(CAST(grant_proof AS BLOB))+length(CAST(append_proof AS BLOB))+length(CAST(floor_proof AS BLOB))+COALESCE(length(CAST(native_proof AS BLOB)),0)),0) AS bytes,
 COALESCE(MAX(length(CAST(head_raw AS BLOB))),0) AS head_max,
 COALESCE(MAX(max(length(CAST(grant_proof AS BLOB)),length(CAST(append_proof AS BLOB)),length(CAST(floor_proof AS BLOB)),COALESCE(length(CAST(native_proof AS BLOB)),0))),0) AS proof_max,
 COALESCE(MAX(max(length(CAST(idx AS BLOB)),length(CAST(head_digest AS BLOB)),length(CAST(operation_handle AS BLOB)),length(CAST(phase AS BLOB)))),0) AS meta_max
 FROM custody_log_entries`).get();
 const slots=db.prepare(`SELECT COUNT(*) AS n,COUNT(handle) AS key_count,
 COALESCE(SUM(COALESCE(length(CAST(handle AS BLOB)),0)+length(CAST(commitment AS BLOB))+length(CAST(grant_subject AS BLOB))+length(CAST(base_head AS BLOB))+length(CAST(intent_head AS BLOB))+
 COALESCE(length(CAST(result_head AS BLOB)),0)+COALESCE(length(CAST(native_readback_digest AS BLOB)),0)),0) AS bytes,
 COALESCE(MAX(max(length(CAST(base_head AS BLOB)),length(CAST(intent_head AS BLOB)),COALESCE(length(CAST(result_head AS BLOB)),0))),0) AS head_max,
 COALESCE(MAX(max(COALESCE(length(CAST(handle AS BLOB)),0),length(CAST(commitment AS BLOB)),length(CAST(grant_subject AS BLOB)),COALESCE(length(CAST(native_readback_digest AS BLOB)),0))),0) AS meta_max
 FROM custody_log_slots`).get();
 const nonces=db.prepare('SELECT COUNT(*) AS n,COUNT(nonce) AS key_count,COALESCE(SUM(COALESCE(length(CAST(nonce AS BLOB)),0)),0) AS bytes,COALESCE(MAX(length(CAST(nonce AS BLOB))),0) AS nonce_max FROM custody_log_nonces').get();
 const bytes=entries.bytes+slots.bytes+nonces.bytes;
 if(!Number.isSafeInteger(bytes)||bytes>MAX_LOGICAL_BYTES||entries.n>MAX_ENTRIES||slots.n>entries.n||nonces.n!==entries.n||
    entries.key_count!==entries.n||slots.key_count!==slots.n||nonces.key_count!==nonces.n||
    entries.head_max>32768||entries.proof_max>32768||entries.meta_max>64||slots.head_max>32768||slots.meta_max>64||nonces.nonce_max>64)throw fail();
 return {n:entries.n,bytes};
}
function keyOf(pem,digest){
 const key=crypto.createPublicKey(pem);
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==pem||H(key.export({type:'spki',format:'der'}))!==digest)throw fail();return key;
}
function signed(env,key,fields){
 if(!exact(env,['body','signature'])||typeof env.body!=='string'||Buffer.byteLength(env.body)>8192||typeof env.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(env.signature))throw fail();
 const v=JSON.parse(env.body),sig=Buffer.from(env.signature,'base64url');
 if(!exact(v,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,v[k]])))!==env.body||sig.length!==64||sig.toString('base64url')!==env.signature||!crypto.verify(null,Buffer.from(env.body),key,sig))throw fail();
 return v;
}
const fresh=(v,at,max)=>ms(v.issuedAt)&&ms(v.expiresAt)&&v.issuedAt<=at&&at<v.expiresAt&&v.expiresAt-v.issuedAt<=max;
// Same exact non-DO grant subject as alternate evidence codec. The opaque
// handle/commitment are derived from the relay's stable operation UUID and
// secret-bound exact named operation; the storage host never sees these.
function subject(t,handle,commitment,base){
 return H(JSON.stringify(['native-named-batch-grant-custody-v1',t.profileDigest,t.qualificationDigest,handle,commitment,t.namespace,base.headDigest]));
}
function termOf(t){
 if(t.version!==1||t.kind!=='independent-custody-fixed-incumbent-term-v1'||t.journalDomain!=='Independent custody'||
    !['Neon','Supabase','Cloudflare D1','Turso'].includes(t.ownerProvider)||!dec(t.ownerEpoch)||t.ownerEpoch==='0'||!dec(t.initialIndex)||t.initialIndex==='0'||
    !termFields.filter(k=>!['version','kind','journalDomain','ownerProvider','ownerEpoch','initialIndex','notBefore','expiresAt'].includes(k)).every(k=>hex(t[k]))||
    t.namespace!==nativeWriteLogNamespace(t.deploymentDigest)||t.generation===t.namespace||
    new Set([t.ownerResourceDigest,t.journalResourceDigest,t.storageResourceDigest,t.enrollmentReceiptDigest]).size!==4||
    new Set([t.grantVerifierDigest,t.nativeVerifierDigest,t.floorVerifierDigest]).size!==3||
    !ms(t.notBefore)||!ms(t.expiresAt)||t.expiresAt<=t.notBefore||t.expiresAt-t.notBefore>86400000)throw fail();return Object.freeze(t);
}
// POSIX private-file identity guard. No symlink ancestors, untrusted owner,
// writable nonsticky parent, hard link or loose file/dirname permissions.
// Windows ACL and secure persistent service qualification are separate.
function privateFile(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||path.normalize(file)!==file||!Number.isInteger(process.getuid?.())||fs.realpathSync(file)!==file)throw fail();
 const uid=process.getuid(),dirname=path.dirname(file),ancestors=[];
 for(let p=dirname;;p=path.dirname(p)){
  const s=fs.lstatSync(p);
  if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==uid&&s.uid!==0||(s.mode&0o022)!==0&&(s.mode&0o1000)===0||p===dirname&&(s.mode&0o077)!==0)throw fail();
  ancestors.push({p,s});if(path.dirname(p)===p)break;
 }
 const initial=fs.lstatSync(file);
 if(!initial.isFile()||initial.isSymbolicLink()||initial.uid!==uid&&initial.uid!==0||(initial.mode&0o077)!==0||initial.nlink!==1)throw fail();
 return ()=>{
  if(fs.realpathSync(file)!==file)throw fail();
  for(const {p,s} of ancestors){const a=fs.lstatSync(p);if(!a.isDirectory()||a.isSymbolicLink()||['dev','ino','uid','mode'].some(k=>a[k]!==s[k]))throw fail();}
  const current=fs.lstatSync(file);
  if(!current.isFile()||current.isSymbolicLink()||['dev','ino','uid','mode','nlink'].some(k=>current[k]!==initial[k]))throw fail();
 };
}
// The file/schema/initial term must already be provisioned by the trusted
// isolated host. Exact externally retained current head is mandatory on
// startup; no recovery from stale DB/local floor, no file creation/repair.
function openIndependentCustodyAppendStore({file,termEnvelope,expectedTermDigest,expectedHead,grantKey,nativeKey,floorKey,floorVerifierDigest,clock=Date.now,elapsed=()=>performance.now()}={}){
 if(!hex(expectedTermDigest)||!hex(floorVerifierDigest)||typeof file!=='string'||typeof clock!=='function'||typeof elapsed!=='function')throw fail();
 const checkFile=privateFile(file);
 const external=keyOf(floorKey,floorVerifierDigest),t=termOf(signed(termEnvelope,external,termFields));
 if(H(termEnvelope.body)!==expectedTermDigest||t.floorVerifierDigest!==floorVerifierDigest)throw fail();
 const grant=keyOf(grantKey,t.grantVerifierDigest),native=keyOf(nativeKey,t.nativeVerifierDigest);
 const validateHead=h=>{const v=nativeWriteLogDoHead(t.namespace,t.generation,h);if(v.authorityDigest!==t.authorityDigest)throw fail();return v;};
 const parseHead=raw=>{if(typeof raw!=='string'||raw.length>32768)throw fail();const v=validateHead(JSON.parse(raw));if(JSON.stringify(v)!==raw)throw fail();return v;};
 let retained=validateHead(expectedHead),local=retained;
 if(BigInt(retained.index)<BigInt(t.initialIndex)||retained.index===t.initialIndex&&retained.headDigest!==t.initialHeadDigest)throw fail();
 let closed=false,poisoned=false,db,high=0,mono=0,boot=0,bootMono=0,deadline=0;
 function close(){if(!closed){closed=true;db?.close();}}
 function time(){
  const at=clock(),m=elapsed();
  if(closed||poisoned||!ms(at)||at<high||!Number.isFinite(m)||m<mono||boot&&Math.abs((at-boot)-(m-bootMono))>250){poisoned=true;throw fail();}
  high=at;mono=m;return at;
 }
 function live(){checkFile();const at=time();if(at<t.notBefore||at>=t.expiresAt||mono>=deadline)throw fail();return at;}
 function state(){
  const size=db.prepare('SELECT COUNT(*) AS n,COALESCE(MAX(length(CAST(head_raw AS BLOB))),0) AS bytes,COALESCE(MAX(length(CAST(term_digest AS BLOB))),0) AS term_bytes FROM custody_log_state').get();
  if(size.n!==1||size.bytes>32768||size.term_bytes!==64)throw fail();
  const r=db.prepare('SELECT term_digest,head_raw FROM custody_log_state WHERE id=1 AND length(CAST(head_raw AS BLOB))<=32768 AND length(CAST(term_digest AS BLOB))=64').get();
  if(!r||r.term_digest!==expectedTermDigest)throw fail();return parseHead(r.head_raw);
 }
 // Entire bounded term history must be present and authenticated on
 // restart, not just a cursor that can be paired with deleted/relabelled
 // operation-handle reservations. Historical signatures are verified at
 // their original commit times, never treated as fresh append permission.
 function auditHistory(expected){
  validateSchema(db);const counts=boundedHistory(db);
  if(BigInt(counts.n)!==BigInt(expected.index)-BigInt(t.initialIndex))throw fail();
  const rows=db.prepare('SELECT * FROM custody_log_entries ORDER BY CAST(idx AS INTEGER)').all(),handles=new Map(),nonces=new Set();
  let previous=t.initialHeadDigest,index=BigInt(t.initialIndex),active=null,lastCommit=t.notBefore;
  for(const row of rows){
   const h=parseHead(row.head_raw),a=signed(JSON.parse(row.append_proof),grant,appendFields),g=signed(JSON.parse(row.grant_proof),grant,grantFields),f=signed(JSON.parse(row.floor_proof),external,floorFields);
   if(h.index!==String(++index)||row.idx!==h.index||row.head_digest!==h.headDigest||JSON.parse(h.raw).kind!=='native-independent-write-entry-v1'||
      JSON.parse(h.raw).priorHeadDigest!==previous||!ms(row.committed_at)||row.committed_at<lastCommit||row.committed_at>=t.expiresAt||!['intent','result'].includes(row.phase)||!hex(row.operation_handle)||
      a.version!==1||a.kind!=='independent-custody-append-authorization-v1'||a.termDigest!==expectedTermDigest||a.profileDigest!==t.profileDigest||
      a.operationHandle!==row.operation_handle||!hex(a.operationCommitment)||a.phase!==row.phase||a.priorIndex!==String(index-1n)||a.priorHeadDigest!==previous||
      a.recordIndex!==h.index||a.recordHeadDigest!==h.headDigest||!hex(a.nonce)||nonces.has(a.nonce)||!fresh(a,row.committed_at,15000)||
      g.version!==1||g.kind!=='native-named-batch-grant-custody-v1'||g.subjectDigest!==a.grantSubjectDigest||!fresh(g,row.committed_at,300000)||
      a.issuedAt<g.issuedAt||a.expiresAt>g.expiresAt||g.expiresAt>t.expiresAt||
      f.version!==1||f.kind!=='independent-custody-append-external-floor-v1'||f.termDigest!==expectedTermDigest||f.profileDigest!==t.profileDigest||
      f.index!==String(index-1n)||f.headDigest!==previous||f.authorityDigest!==t.authorityDigest||!hex(f.externalCustodyReceiptDigest)||!fresh(f,row.committed_at,15000))throw fail();
   nonces.add(a.nonce);
   if(row.phase==='intent'){
    if(active||handles.has(a.operationHandle)||row.native_proof!==null||a.nativeReadbackDigest!==null||
       a.grantSubjectDigest!==subject(t,a.operationHandle,a.operationCommitment,{headDigest:previous}))throw fail();
    active={handle:a.operationHandle,commitment:a.operationCommitment,grantSubject:a.grantSubjectDigest,baseDigest:previous,intent:h,committedAt:row.committed_at,result:null,nativeDigest:null};
    handles.set(active.handle,active);
   }else{
    if(!active||active.handle!==a.operationHandle||active.commitment!==a.operationCommitment||active.grantSubject!==a.grantSubjectDigest)throw fail();
    const np=JSON.parse(row.native_proof),n=signed(np,native,nativeFields),digest=H(JSON.stringify(np));
    if(a.nativeReadbackDigest!==digest||n.version!==1||n.kind!=='independent-custody-append-native-result-v1'||n.termDigest!==expectedTermDigest||n.profileDigest!==t.profileDigest||
       n.grantSubjectDigest!==a.grantSubjectDigest||n.operationHandle!==a.operationHandle||n.operationCommitment!==a.operationCommitment||n.intentHeadDigest!==active.intent.headDigest||
       n.resultHeadDigest!==h.headDigest||!['ownerProvider','ownerResourceDigest','ownerEpoch'].every(k=>n[k]===t[k])||!dec(n.effectRevision)||n.effectRevision==='0'||
       ![n.nativeReceiptDigest,n.nativeCommitReceiptDigest,n.nativeReadbackReceiptDigest].every(hex)||new Set([n.nativeReceiptDigest,n.nativeCommitReceiptDigest,n.nativeReadbackReceiptDigest]).size!==3||
       !ms(n.committedAt)||n.committedAt<active.committedAt||n.committedAt>n.issuedAt||!fresh(n,row.committed_at,15000)||a.issuedAt<n.issuedAt)throw fail();
    active.result=h;active.nativeDigest=digest;active=null;
   }
   previous=h.headDigest;lastCommit=row.committed_at;
  }
  if(previous!==expected.headDigest||String(index)!==expected.index)throw fail();
  const slots=db.prepare('SELECT * FROM custody_log_slots').all(),savedNonces=db.prepare('SELECT nonce FROM custody_log_nonces').all();
  if(slots.length!==handles.size||savedNonces.length!==nonces.size||savedNonces.some(r=>!nonces.has(r.nonce)))throw fail();
  for(const row of slots){
   const saved=handles.get(row.handle);
   if(!saved||row.commitment!==saved.commitment||row.grant_subject!==saved.grantSubject||
      parseHead(row.base_head).headDigest!==saved.baseDigest||!same(parseHead(row.intent_head),saved.intent)||
      (row.result_head===null)!==(saved.result===null)||row.result_head!==null&&!same(parseHead(row.result_head),saved.result)||row.native_readback_digest!==saved.nativeDigest)throw fail();
  }
 }
 function transaction(fn,beforeCommit=()=>{}){
  db.exec('BEGIN IMMEDIATE');
  try{validateSchema(db);const v=fn();beforeCommit(v);db.exec('COMMIT');return v;}catch{try{db.exec('ROLLBACK');}catch{poisoned=true;}throw fail();}
 }
 try{
  db=new DatabaseSync(file);checkFile();validateSchema(db);db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=0');
  if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='delete'||db.prepare('PRAGMA synchronous').get().synchronous!==2)throw fail();validateSchema(db);
  boot=time();bootMono=mono;deadline=mono+(t.expiresAt-boot);live();
  transaction(()=>{if(!same(state(),retained))throw fail();auditHistory(retained);});
 }catch{close();throw fail();}
 function verifyFloor(proof,expected,at){
  const f=signed(proof,external,floorFields);
  if(f.version!==1||f.kind!=='independent-custody-append-external-floor-v1'||f.termDigest!==expectedTermDigest||f.profileDigest!==t.profileDigest||
     f.index!==expected.index||f.headDigest!==expected.headDigest||f.authorityDigest!==t.authorityDigest||!hex(f.externalCustodyReceiptDigest)||!fresh(f,at,15000))throw fail();
 }
 // After each physical append, advancement is impossible until exact
 // latest ciphertext head is separately retained/authenticated by the
 // independent floor custodian. A crash between commit and external pin
 // update remains protected, never auto-reap or replay. Reconciliation is
 // a separate external authenticated readback task, not an append bypass.
 function confirmLatest(proof){
  try{
   transaction(()=>{const at=live();verifyFloor(proof,local,at);if(!same(state(),local))throw fail();auditHistory(local);},()=>verifyFloor(proof,local,live()));
   if(!same(state(),local))throw fail();verifyFloor(proof,local,live());
   retained=local;return Object.freeze({status:'retained_floor_confirmed',headDigest:retained.headDigest,productionEligible:false,applicationAck:false});
  }
  catch{throw fail();}
 }
 function append({phase,operationHandle,operationCommitment,baseHead,priorHead,record,grantProof,appendProof,latestFloorProof,nativeProof=null}={}){
  try{
   const at=live();
   if(!['intent','result'].includes(phase)||!hex(operationHandle)||!hex(operationCommitment)||!same(local,retained))throw fail();
   const base=validateHead(baseHead),prior=validateHead(priorHead),next=validateHead(record),grantSubjectDigest=subject(t,operationHandle,operationCommitment,base);
   if(!same(prior,retained)||BigInt(next.index)!==BigInt(prior.index)+1n||BigInt(base.index)>9223372036854775805n||
      JSON.parse(next.raw).kind!=='native-independent-write-entry-v1'||JSON.parse(next.raw).priorHeadDigest!==prior.headDigest||
      (phase==='intent'?!same(base,prior):BigInt(prior.index)!==BigInt(base.index)+1n))throw fail();
   verifyFloor(latestFloorProof,prior,at);
   const g=signed(grantProof,grant,grantFields);
   if(g.version!==1||g.kind!=='native-named-batch-grant-custody-v1'||g.subjectDigest!==grantSubjectDigest||!fresh(g,at,300000)||g.expiresAt>t.expiresAt)throw fail();
   const a=signed(appendProof,grant,appendFields);
   if(a.version!==1||a.kind!=='independent-custody-append-authorization-v1'||a.termDigest!==expectedTermDigest||a.profileDigest!==t.profileDigest||
      a.grantSubjectDigest!==grantSubjectDigest||a.operationHandle!==operationHandle||a.operationCommitment!==operationCommitment||a.phase!==phase||
      a.priorIndex!==prior.index||a.priorHeadDigest!==prior.headDigest||a.recordIndex!==next.index||a.recordHeadDigest!==next.headDigest||
      !hex(a.nonce)||!fresh(a,at,15000)||a.issuedAt<g.issuedAt||a.expiresAt>g.expiresAt)throw fail();
   let nativeDigest=null,nativeCommitAt=null,nativeEvidence=null;
   if(phase==='intent'){if(nativeProof!==null||a.nativeReadbackDigest!==null)throw fail();}
   else{
    const n=signed(nativeProof,native,nativeFields);nativeEvidence=n;nativeDigest=H(JSON.stringify(nativeProof));nativeCommitAt=n.committedAt;
    if(a.nativeReadbackDigest!==nativeDigest||n.version!==1||n.kind!=='independent-custody-append-native-result-v1'||n.termDigest!==expectedTermDigest||n.profileDigest!==t.profileDigest||
       n.grantSubjectDigest!==grantSubjectDigest||n.operationHandle!==operationHandle||n.operationCommitment!==operationCommitment||n.intentHeadDigest!==prior.headDigest||
       n.resultHeadDigest!==next.headDigest||!['ownerProvider','ownerResourceDigest','ownerEpoch'].every(k=>n[k]===t[k])||!dec(n.effectRevision)||n.effectRevision==='0'||
       ![n.nativeReceiptDigest,n.nativeCommitReceiptDigest,n.nativeReadbackReceiptDigest].every(hex)||new Set([n.nativeReceiptDigest,n.nativeCommitReceiptDigest,n.nativeReadbackReceiptDigest]).size!==3||
       !ms(n.committedAt)||n.committedAt>n.issuedAt||!fresh(n,at,15000)||a.issuedAt<n.issuedAt)throw fail();
   }
   function validAt(){
    const at=live();
    if(!fresh(g,at,300000)||!fresh(a,at,15000)||nativeEvidence&&!fresh(nativeEvidence,at,15000))throw fail();
    verifyFloor(latestFloorProof,prior,at);return at;
   }
   const observed=transaction(()=>{
    validAt();if(!same(state(),prior))throw fail();
    auditHistory(prior);validAt();
    const counts=boundedHistory(db);
    // Include new entry plus duplicated slot metadata and nonce. Exact
    // post-insert bounded audit below is authoritative; this is a
    // conservative preflight guard before mutation.
    const extra=3*Buffer.byteLength(JSON.stringify(next))+Buffer.byteLength(JSON.stringify(base))+Buffer.byteLength(JSON.stringify(grantProof))+
      Buffer.byteLength(JSON.stringify(appendProof))+Buffer.byteLength(JSON.stringify(latestFloorProof))+(nativeProof?Buffer.byteLength(JSON.stringify(nativeProof)):0)+512;
    if(counts.n>=MAX_ENTRIES||counts.bytes+extra>MAX_LOGICAL_BYTES)throw fail();
    validAt();
    if(db.prepare('INSERT INTO custody_log_nonces(nonce) VALUES (?) ON CONFLICT DO NOTHING').run(a.nonce).changes!==1)throw fail();
    const row=db.prepare('SELECT * FROM custody_log_slots WHERE handle=?').get(operationHandle);
    if(phase==='intent'){
     if(row||db.prepare('SELECT 1 FROM custody_log_slots WHERE result_head IS NULL LIMIT 1').get())throw fail();
     validAt();
     db.prepare('INSERT INTO custody_log_slots(handle,commitment,grant_subject,base_head,intent_head) VALUES (?,?,?,?,?)').run(operationHandle,operationCommitment,grantSubjectDigest,JSON.stringify(base),JSON.stringify(next));
    }else{
     if(!row||row.commitment!==operationCommitment||row.grant_subject!==grantSubjectDigest||row.result_head!==null||
        !same(parseHead(row.base_head),base)||!same(parseHead(row.intent_head),prior))throw fail();
     const committed=db.prepare("SELECT committed_at FROM custody_log_entries WHERE idx=? AND operation_handle=? AND phase='intent'").get(prior.index,operationHandle);
     if(!committed||nativeCommitAt<committed.committed_at||nativeCommitAt>validAt())throw fail();
     if(db.prepare('UPDATE custody_log_slots SET result_head=?,native_readback_digest=? WHERE handle=? AND result_head IS NULL').run(JSON.stringify(next),nativeDigest,operationHandle).changes!==1)throw fail();
    }
    // Persist the immediately observed logical insertion time, not the
    // transaction-start time before an arbitrarily slow history audit.
    const now=validAt();
    db.prepare('INSERT INTO custody_log_entries VALUES (?,?,?,?,?,?,?,?,?,?)').run(next.index,next.headDigest,JSON.stringify(next),operationHandle,phase,now,JSON.stringify(grantProof),JSON.stringify(appendProof),JSON.stringify(latestFloorProof),nativeProof?JSON.stringify(nativeProof):null);
    validAt();
    if(db.prepare('UPDATE custody_log_state SET head_raw=? WHERE id=1 AND term_digest=? AND head_raw=?').run(JSON.stringify(next),expectedTermDigest,JSON.stringify(prior)).changes!==1)throw fail();
    return {now};
   },()=>{
    if(!same(state(),next))throw fail();auditHistory(next);
    // Final bounded proof/term check immediately before SQLite COMMIT.
    // Physical disk commit after this observation is NOT time-proven;
    // if the deadline passes during commit, return no success/ACK.
    validAt();
   });
   // Post-commit independent local readback only; no durable proof signature
   // or app ACK. If a readback fails the store stays poisoned.
   local=next;
   try{
    transaction(()=>{
     if(!same(state(),next))throw fail();auditHistory(next);
     const row=db.prepare('SELECT * FROM custody_log_entries WHERE idx=?').get(next.index);
     if(!row||row.head_digest!==next.headDigest||row.operation_handle!==operationHandle||row.phase!==phase||row.committed_at!==observed.now||
        !same(parseHead(row.head_raw),next))throw fail();
    });
   }catch{poisoned=true;throw fail();}
   validAt();
   return Object.freeze({status:'physical_ciphertext_append_readback',phase,headDigest:next.headDigest,index:next.index,
    committedAt:observed.now,externalFloorConfirmed:false,authorityGranted:false,productionEligible:false,applicationAck:false});
  }catch{throw fail();}
 }
 // Fixed retained slot inspection, requires exact current external floor
 // proof and stored opaque handle; never exposes app payload or receipt key.
 function inspect(operationHandle,proof){
  const output=transaction(()=>{
   const at=live();if(!hex(operationHandle)||!same(local,retained)||!same(state(),retained))throw fail();
   verifyFloor(proof,retained,at);auditHistory(retained);
   const r=db.prepare('SELECT * FROM custody_log_slots WHERE handle=?').get(operationHandle);
   if(!r)throw fail();
   const base=parseHead(r.base_head),intent=parseHead(r.intent_head),result=r.result_head===null?null:parseHead(r.result_head);
   if(r.grant_subject!==subject(t,operationHandle,r.commitment,base))throw fail();
   return Object.freeze({operationHandle,operationCommitment:r.commitment,grantSubjectDigest:r.grant_subject,base,intent,result,nativeReadbackDigest:r.native_readback_digest,productionEligible:false,applicationAck:false});
  },()=>verifyFloor(proof,retained,live()));
  if(!same(state(),retained))throw fail();verifyFloor(proof,retained,live());return output;
 }
 return Object.freeze({append,confirmLatest,inspect,close,productionEligible:false});
}
module.exports={openIndependentCustodyAppendStore,independentCustodyAppendSchema:schema};
