'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {openIndependentCustodyAppendStore,independentCustodyAppendSchema}=require('./cloud-native-independent-custody-append-store');
const {independentCustodyGrantSubject}=require('./cloud-native-independent-custody-evidence');
const {nativeWriteLogNamespace,nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const H=x=>crypto.createHash('sha256').update(x).digest('hex');
const keys=()=>{const p=crypto.generateKeyPairSync('ed25519');return {...p,pem:p.publicKey.export({type:'spki',format:'pem'}),id:H(p.publicKey.export({type:'spki',format:'der'}))};};
const sign=(k,v)=>{const body=JSON.stringify(v);return {body,signature:crypto.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
const head=v=>{const raw=JSON.stringify(v);return {index:v.index,authorityDigest:v.authorityDigest,headDigest:H(raw),raw};};
test('actual durable independent ciphertext append CAS, stable v2 opaque handle, no result before native and independently retained floor; restart rollback/replay denied',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-custody-append-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'existing.sqlite'),grant=keys(),native=keys(),external=keys(),key=crypto.randomBytes(32).toString('hex');
 let now=1800000000000,elapsed=1000,clockCalls=0,expireAtCall=null,expireAdvance=6000;
 const deploymentDigest=H('dep'),namespace=nativeWriteLogNamespace(deploymentDigest),authorityDigest=H('authority'),generation=H('gen');
 const pin={namespace,deploymentDigest,generation,authorityDigest,ownerProvider:'Neon',ownerResourceDigest:H('owner'),ownerEpoch:'7',journalDomain:'Independent custody',
  journalResourceDigest:H('journal'),journalKeyDigest:nativeWriteLogKeyDigest(key),releaseDigest:H('release'),custodyDigest:H('custody'),storageResourceDigest:H('storage'),
  enrollmentReceiptDigest:H('enrollment'),qualificationDigest:H('qualified fixture'),grantVerifierDigest:grant.id,durableVerifierDigest:keys().id,nativeVerifierDigest:native.id,
  floorVerifierDigest:external.id,qualificationVerifierDigest:keys().id};
 const binding={version:1,deploymentDigest,generation,authorityDigest,ownerProvider:pin.ownerProvider,ownerResourceDigest:pin.ownerResourceDigest,ownerEpoch:pin.ownerEpoch,
  journalDomain:pin.journalDomain,journalResourceDigest:pin.journalResourceDigest,journalKeyDigest:pin.journalKeyDigest,scope:H('room'),operationId:crypto.randomUUID(),readAt:now-100,acceptedAt:now};
 const namedBatch={name:'revokeShare',ordinal:0,baseRevision:'4',statementDigest:H('statement'),parameters:[['synthetic']]};
 const floor=head({version:1,kind:'native-independent-app-log-baseline-v1',namespace,generation,index:'1',authorityDigest,checkpointDigest:H('initial')});
 const op=(base,b=binding,batch=namedBatch)=>independentCustodyGrantSubject({pin,binding:b,namedBatch:batch,floor:base,key});
 const identity=op(floor),term={version:1,kind:'independent-custody-fixed-incumbent-term-v1',namespace,deploymentDigest,generation,authorityDigest,
  ownerProvider:pin.ownerProvider,ownerResourceDigest:pin.ownerResourceDigest,ownerEpoch:pin.ownerEpoch,journalDomain:pin.journalDomain,journalResourceDigest:pin.journalResourceDigest,
  profileDigest:identity.profileDigest,qualificationDigest:pin.qualificationDigest,storageResourceDigest:pin.storageResourceDigest,enrollmentReceiptDigest:pin.enrollmentReceiptDigest,
  termId:H('term'),initialIndex:floor.index,initialHeadDigest:floor.headDigest,grantVerifierDigest:grant.id,nativeVerifierDigest:native.id,floorVerifierDigest:external.id,
  notBefore:now-1000,expiresAt:now+120000};
 const termEnvelope=sign(external,term),termDigest=H(termEnvelope.body),db=new DatabaseSync(file);
 for(const sql of independentCustodyAppendSchema)db.exec(sql);
 db.prepare('INSERT INTO custody_log_state VALUES(1,?,?)').run(termDigest,JSON.stringify(floor));db.close();fs.chmodSync(file,0o600);
 const opts={file,termEnvelope,expectedTermDigest:termDigest,grantKey:grant.pem,nativeKey:native.pem,floorKey:external.pem,floorVerifierDigest:external.id,clock:()=>{if(++clockCalls===expireAtCall){now+=expireAdvance;elapsed+=expireAdvance;expireAtCall=null;}return now;},elapsed:()=>elapsed};
 const make=h=>openIndependentCustodyAppendStore({...opts,expectedHead:h});
 let store=make(floor);t.after(()=>store.close());
 const tick=()=>{now+=10;elapsed+=10;};
 const next=prior=>head({version:1,kind:'native-independent-write-entry-v1',namespace,generation,index:String(BigInt(prior.index)+1n),authorityDigest,
  priorHeadDigest:prior.headDigest,ciphertext:crypto.randomBytes(64).toString('base64')});
 // This storage host intentionally has no journal key or plaintext. The
 // independently trusted grant/append signer must have verified exact
 // v2 encrypted contents before issuing the signed head authorization.
 const intent=next(floor),result=next(intent),floorProof=h=>sign(external,{version:1,kind:'independent-custody-append-external-floor-v1',termDigest,profileDigest:identity.profileDigest,
  index:h.index,headDigest:h.headDigest,authorityDigest,externalCustodyReceiptDigest:H('retained '+h.headDigest),issuedAt:now,expiresAt:now+10000});
 const g=id=>sign(grant,{version:1,kind:'native-named-batch-grant-custody-v1',subjectDigest:id.grantSubjectDigest,issuedAt:now-10,expiresAt:now+10000});
 const request=(phase,base,prior,record,id,nativeProof=null)=>{
  const grantProof=g(id),appendProof=sign(grant,{version:1,kind:'independent-custody-append-authorization-v1',termDigest,profileDigest:identity.profileDigest,
   grantSubjectDigest:id.grantSubjectDigest,operationHandle:id.operationHandle,operationCommitment:id.operationCommitment,phase,priorIndex:prior.index,priorHeadDigest:prior.headDigest,
   recordIndex:record.index,recordHeadDigest:record.headDigest,nativeReadbackDigest:nativeProof?H(JSON.stringify(nativeProof)):null,nonce:H(crypto.randomUUID()),issuedAt:now,expiresAt:now+5000});
  return {phase,operationHandle:id.operationHandle,operationCommitment:id.operationCommitment,baseHead:base,priorHead:prior,record,grantProof,appendProof,latestFloorProof:floorProof(prior),nativeProof};
 };
 // Force the exact final pre-COMMIT observation to pass the append
 // authorization deadline after all SQL mutations and history audit.
 // The transaction must roll back entries, slots and nonce together.
 expireAtCall=clockCalls+8;
 assert.throws(()=>store.append(request('intent',floor,floor,intent,identity)));
 assert.equal(expireAtCall,null);
 const rollbackCheck=new DatabaseSync(file);
 for(const table of ['custody_log_entries','custody_log_slots','custody_log_nonces'])assert.equal(rollbackCheck.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0);
 assert.equal(rollbackCheck.prepare('SELECT head_raw FROM custody_log_state').get().head_raw,JSON.stringify(floor));rollbackCheck.close();
 const intentReq=request('intent',floor,floor,intent,identity);
 const first=store.append(intentReq);assert.equal(first.status,'physical_ciphertext_append_readback');assert.equal(first.externalFloorConfirmed,false);assert.equal(first.applicationAck,false);
 assert.throws(()=>store.append(intentReq));assert.throws(()=>store.confirmLatest(floorProof(floor)));
 // Another owner operation cannot begin while the prior intent awaits a
 // native result, even after a valid independently retained intent floor.
 // Current external proof expires while audit is running. It must not
 // confirm a retained floor merely because it was fresh before the audit.
 expireAdvance=11000;expireAtCall=clockCalls+2;
 assert.throws(()=>store.confirmLatest(floorProof(intent)));assert.equal(expireAtCall,null);
 store.confirmLatest(floorProof(intent));
 const competing=op(intent,{...binding,operationId:crypto.randomUUID()});tick();
 assert.throws(()=>store.append(request('intent',intent,intent,next(intent),competing)));
 assert.throws(()=>store.append(request('result',floor,intent,result,identity)));
 store.close();assert.throws(()=>make(floor));store=make(intent);
 assert.equal(store.inspect(identity.operationHandle,floorProof(intent)).result,null);
 tick();
 const n={version:1,kind:'independent-custody-append-native-result-v1',termDigest,profileDigest:identity.profileDigest,grantSubjectDigest:identity.grantSubjectDigest,
  operationHandle:identity.operationHandle,operationCommitment:identity.operationCommitment,intentHeadDigest:intent.headDigest,resultHeadDigest:result.headDigest,ownerProvider:pin.ownerProvider,
  ownerResourceDigest:pin.ownerResourceDigest,ownerEpoch:pin.ownerEpoch,effectRevision:'5',nativeReceiptDigest:H('native receipt'),nativeCommitReceiptDigest:H('native commit'),nativeReadbackReceiptDigest:H('native readback'),
  committedAt:now-5,issuedAt:now,expiresAt:now+5000};
 assert.throws(()=>store.append(request('result',floor,intent,result,identity,sign(grant,n))));
 assert.throws(()=>store.append(request('result',floor,intent,result,identity,sign(native,{...n,ownerEpoch:'8'}))));
 // Isolate native-proof expiry at final commit boundary while the
 // append, grant, floor and term windows remain valid.
 const nativeExpires={...n,expiresAt:now+100};
 expireAdvance=200;expireAtCall=clockCalls+8;
 assert.throws(()=>store.append(request('result',floor,intent,result,identity,sign(native,nativeExpires))));
 assert.equal(expireAtCall,null);
 const resultRollback=new DatabaseSync(file);
 assert.equal(resultRollback.prepare('SELECT COUNT(*) AS n FROM custody_log_entries').get().n,1);
 assert.equal(resultRollback.prepare('SELECT result_head FROM custody_log_slots WHERE handle=?').get(identity.operationHandle).result_head,null);
 resultRollback.close();
 const resultReq=request('result',floor,intent,result,identity,sign(native,n));assert.equal(store.append(resultReq).applicationAck,false);
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 store.confirmLatest(floorProof(result));store.close();store=make(result);
 assert.deepEqual(store.inspect(identity.operationHandle,floorProof(result)).result,result);
 expireAdvance=11000;expireAtCall=clockCalls+2;
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));assert.equal(expireAtCall,null);
 assert.deepEqual(store.inspect(identity.operationHandle,floorProof(result)).result,result);
 // The same durable UUID remains the same opaque handle, even after a
 // changed batch and different predecessor; it cannot reserve again.
 const changed=op(result,binding,{...namedBatch,parameters:[['different']]});
 assert.equal(changed.operationHandle,identity.operationHandle);assert.notEqual(changed.operationCommitment,identity.operationCommitment);
 tick();assert.throws(()=>store.append(request('intent',result,result,next(result),changed)));
 // Exact schema verification is before journal_mode changes: unexpected
 // triggers/views/tables cannot become part of an otherwise valid log.
 store.close();
 const altered=new DatabaseSync(file);altered.exec('PRAGMA journal_mode=WAL; CREATE TRIGGER corrupt_append AFTER INSERT ON custody_log_entries BEGIN DELETE FROM custody_log_slots; END;');altered.close();
 assert.throws(()=>make(result));
 const verifySchema=new DatabaseSync(file);
 assert.equal(verifySchema.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
 assert.equal(verifySchema.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name='corrupt_append'").get().n,1);
 verifySchema.exec('DROP TRIGGER corrupt_append; CREATE TABLE unexpected_extra(x TEXT);');verifySchema.close();
 assert.throws(()=>make(result));
 const repairFixture=new DatabaseSync(file);repairFixture.exec('DROP TABLE unexpected_extra;');repairFixture.close();store=make(result);
 // Corrupted reservation cardinality and oversized metadata deny before
 // loading the result rows, despite valid unchanged current head.
 const oversized=new DatabaseSync(file);oversized.exec('BEGIN');
 const insert=oversized.prepare('INSERT INTO custody_log_slots(handle,commitment,grant_subject,base_head,intent_head) VALUES (?,?,?,?,?)');
 for(let i=0;i<1025;i++)insert.run(H('extra '+i),identity.operationCommitment,identity.grantSubjectDigest,JSON.stringify(floor),JSON.stringify(intent));
 oversized.exec('COMMIT');assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 oversized.prepare('DELETE FROM custody_log_slots WHERE handle<>?').run(identity.operationHandle);
 oversized.prepare('UPDATE custody_log_slots SET base_head=? WHERE handle=?').run('x'.repeat(32769),identity.operationHandle);
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 oversized.prepare('UPDATE custody_log_slots SET base_head=? WHERE handle=?').run(JSON.stringify(floor),identity.operationHandle);
 // SQLite permits NULL in non-INTEGER PRIMARY KEY unless explicitly
 // declared NOT NULL. A corrupted key must not turn the whole length
 // expression NULL and undercount the row before materialization.
 oversized.prepare('UPDATE custody_log_slots SET handle=NULL WHERE handle=?').run(identity.operationHandle);
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 oversized.prepare('UPDATE custody_log_slots SET handle=? WHERE handle IS NULL').run(identity.operationHandle);
 const nonce=oversized.prepare('SELECT nonce FROM custody_log_nonces LIMIT 1').get().nonce;
 oversized.prepare('UPDATE custody_log_nonces SET nonce=NULL WHERE nonce=?').run(nonce);
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 oversized.prepare('UPDATE custody_log_nonces SET nonce=? WHERE nonce IS NULL').run(nonce);
 oversized.prepare("UPDATE custody_log_entries SET idx=NULL WHERE idx='2'").run();
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 oversized.prepare("UPDATE custody_log_entries SET idx='2' WHERE idx IS NULL").run();
 oversized.prepare('UPDATE custody_log_state SET head_raw=? WHERE id=1').run('x'.repeat(32769));
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 oversized.prepare('UPDATE custody_log_state SET head_raw=? WHERE id=1').run(JSON.stringify(result));

 oversized.close();
 // Deleting reservations while keeping the cursor/head intact is detected
 // by authenticated historical chain audit on restart.
 const tamper=new DatabaseSync(file);tamper.prepare('DELETE FROM custody_log_slots WHERE handle=?').run(identity.operationHandle);tamper.close();
 assert.throws(()=>store.inspect(identity.operationHandle,floorProof(result)));
 store.close();assert.throws(()=>make(result));
});
