'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const postgres=require('./cloud-postgres'),{postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {roomKey}=require('./calendar-neon'),{canonicalJson}=require('./cloud-portable');
const {createNativeAlertReceipts,receiptName}=require('./cloud-native-alert-receipt');
const {createNativeWriteLogSlot,nativeWriteLogNamespace,nativeWriteLogGrantSubject,nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const {createNativePgWriteLog}=require('./cloud-pg-native-write-log');
const {createNativeAlertWriteOrchestration}=require('./cloud-native-alert-write-orchestration');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const env={DATABASE_URL:'postgresql://synthetic:unused@synthetic.neon.tech:5432/synthetic',SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:unused@aws-0-test.pooler.supabase.com:5432/postgres'};
const d1env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
const stableKey='ab'.repeat(32),token='synthetic-independent-alert-owner',scope=roomKey(token);
let at=1710000000000;const now=()=>at;
const signer=crypto.generateKeyPairSync('ed25519'),verificationKey=signer.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=sha(signer.publicKey.export({type:'spki',format:'der'}));
function proof(binding,floor,{expired=false}={}){
 const body=JSON.stringify({version:1,kind:'native-alert-write-slot-grant-v1',subjectDigest:nativeWriteLogGrantSubject(binding,floor),issuedAt:binding.acceptedAt-1,expiresAt:binding.acceptedAt+60000});
 return {body,signature:crypto.sign(null,Buffer.from(body),signer.privateKey).toString('base64url')};
}
test('actual PG mirror admits encrypted intent before actual fenced native receipt, retains exact result and recovers lost ACK without quorum or app ACK',{timeout:120000},async t=>{
 const db={},engines={},pools=[],sqls=[],events=[];let nativeCtes=0,loseNativeAck=false,mirrorOffline=false,loseIntentAck=false,loseResultAck=false,mirrorInserts=0,mirrorReads=0;
 function holder(name,pg,{mirror=false}={}){
  const pool=postgres.poolFor(name,env);pools.push(pool);let tail=Promise.resolve();
  pool.connect=async()=>{
   if(mirror&&mirrorOffline)throw Error('Mirror unavailable');
   let release;const prior=tail;tail=new Promise(r=>{release=r;});await prior;
   let logInsert=false,nativeEffect=false,kind=null;
   return {release,async query(sql,p){
    if(typeof sql==='object')return pg.query(sql.text,sql.values);
    sqls.push({name,mirror,sql});
    if(sql.startsWith('BEGIN;')){await pg.exec(sql);if(mirror)await pg.exec('SET LOCAL ROLE coordination_log_runtime');return {rows:[]};}
    if(mirror&&sql.startsWith('SELECT idx::text'))mirrorReads++;
    if(mirror&&sql.startsWith('INSERT INTO ytmr_coordination_private.accepted_head_log')){logInsert=true;kind=p[2];mirrorInserts++;}
    if(!mirror&&sql.startsWith('WITH changed AS (')){nativeEffect=true;nativeCtes++;events.push('native-effect');}
    const result=await pg.query(sql,p);
    if(sql==='COMMIT'&&logInsert){events.push('mirror-commit-'+kind);if(kind==='2'&&loseIntentAck){loseIntentAck=false;throw Error('lost intent commit ACK');}if(kind==='3'&&loseResultAck){loseResultAck=false;throw Error('lost result commit ACK');}}
    if(sql==='COMMIT'&&nativeEffect&&loseNativeAck){loseNativeAck=false;throw Error('lost native commit ACK');}
    return result;
   }};
  };
  return postgres.endpoint(name,pool,()=>{},null,{existing:mirror});
 }
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=holder(name,pg);await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 t.after(async()=>{await Promise.all(pools.map(p=>p.end()));});
 const initial=await db.Supabase.transaction(async q=>{
  await q('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES($1,$2::jsonb)',[scope,'{"readAt":7,"documents":false,"push":true,"future":9007199254740993123}']);
  const cp=await db.Neon.transaction(target=>postgres.copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:at-1000,tables:18,history:[]};
 });
 const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 let witnessWrites=0;
 const witness=ledger(d1env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);if(!sql.startsWith('SELECT'))witnessWrites++;return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:{served_by_primary:true}}]})};});
 const r=router({db,witness,stores:{neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)},now,log:()=>{}});
 await r.init();
 const nativeAlertReceipts=createNativeAlertReceipts({router:r,key:stableKey,now});assert(nativeAlertReceipts);
 const mirrorDb=engines.Neon;await mirrorDb.exec('CREATE SCHEMA ytmr_coordination_private; CREATE TABLE ytmr_coordination_private.accepted_head_log(namespace TEXT NOT NULL,generation TEXT NOT NULL,idx BIGINT NOT NULL,authority_digest TEXT NOT NULL,head_digest TEXT NOT NULL,record_raw TEXT NOT NULL,PRIMARY KEY(namespace,generation,idx)); CREATE ROLE coordination_log_runtime NOLOGIN; GRANT USAGE ON SCHEMA ytmr_coordination_private TO coordination_log_runtime; GRANT SELECT,INSERT ON ytmr_coordination_private.accepted_head_log TO coordination_log_runtime;');
 const mirror=holder('Neon',mirrorDb,{mirror:true});
 await assert.rejects(mirror.transaction(q=>q("UPDATE ytmr_coordination_private.accepted_head_log SET record_raw='no'")),/permission denied/);
 await assert.rejects(mirror.transaction(q=>q('DELETE FROM ytmr_coordination_private.accepted_head_log')),/permission denied/);
 const binding={version:1,deploymentDigest:sha('synthetic deployment'),generation:sha('synthetic generation'),authorityDigest:sha('synthetic independent owner grant'),ownerProvider:'Supabase',
  ownerResourceDigest:postgres.endpointResourceDigest(db.Supabase),ownerEpoch:'72',journalDomain:'Neon',journalResourceDigest:postgres.endpointResourceDigest(mirror),
  journalKeyDigest:nativeWriteLogKeyDigest(stableKey),scope,operationId:crypto.randomUUID(),readAt:at-100,acceptedAt:at};
 const namespace=nativeWriteLogNamespace(binding.deploymentDigest),floorRaw=JSON.stringify({kind:'synthetic externally retained terminal predecessor',priorAuthorityDigest:sha('prior grant')});
 const floor={index:'1',authorityDigest:sha('prior grant'),headDigest:sha(floorRaw),raw:floorRaw};
 // External TEST predecessor only. Production adapter has no seed/DDL.
 await mirrorDb.query('INSERT INTO ytmr_coordination_private.accepted_head_log VALUES($1,$2,$3,$4,$5,$6)',[namespace,binding.generation,floor.index,floor.authorityDigest,floor.headDigest,floor.raw]);
 let externalLatest=floor,allowFloor=true,owner=true;
 const grantProof=proof(binding,floor),slotOptions={binding,retainedHead:floor,key:stableKey,verificationKey,verificationKeyDigest,grantProof,now};
 const slot=createNativeWriteLogSlot(slotOptions);
 const pinProof=(s,h)=>{const body=JSON.stringify({version:1,kind:'native-write-log-latest-pin-v1',subjectDigest:s.latestPinSubject(h),issuedAt:at-1,expiresAt:at+60000});return {body,signature:crypto.sign(null,Buffer.from(body),signer.privateKey).toString('base64url')};};
 const make=({useSlot=slot,pin=externalLatest}={})=>createNativePgWriteLog({slot:useSlot,endpoint:mirror,retainedLatestHead:pin,retainedLatestProof:pinProof(useSlot,pin),
  verifyRetainedFloor:async req=>allowFloor&&req.retainedHead.headDigest===floor.headDigest&&req.retainedLatestHead.headDigest===externalLatest.headDigest,
  reserve:async req=>req.maxTransactions<=2&&req.maxInsertRows<=1});
 const run=log=>createNativeAlertWriteOrchestration({log,nativeAlertReceipts}).submit({verifyOwner:()=>owner});
 const count=async()=>Number((await mirrorDb.query('SELECT count(*)::int AS n FROM ytmr_coordination_private.accepted_head_log WHERE namespace=$1',[namespace])).rows[0].n);
 const nativeRow=async()=> (await engines.Supabase.query('SELECT data::text AS data FROM ytmr_live.ytmr_ops_prefs_v1 WHERE scope=$1',[scope])).rows[0].data;
 const nativeReceipt=async()=> (await engines.Supabase.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[receiptName(binding.operationId)])).rows[0]?.data;
 const before=await nativeRow(),beforeSql=sqls.length;
 // Invalid key, proof, endpoint, fake admission and unauthorized owner fail
 // before any native application call or mirror append.
 assert.throws(()=>createNativeWriteLogSlot({...slotOptions,key:'cd'.repeat(32)}),/unavailable/);
 assert.throws(()=>createNativeWriteLogSlot({...slotOptions,binding:{...binding,readAt:binding.readAt+1}}),/unavailable/);
 assert.throws(()=>createNativeWriteLogSlot({...slotOptions,grantProof:{...grantProof,signature:'A'.repeat(86)}}),/unavailable/);
 assert.throws(()=>createNativePgWriteLog({slot,endpoint:db.Supabase,retainedLatestHead:floor,verifyRetainedFloor:()=>true,reserve:()=>true}),/unavailable/);
 assert.throws(()=>createNativePgWriteLog({slot,endpoint:mirror,retainedLatestHead:floor,retainedLatestProof:{...pinProof(slot,floor),signature:'A'.repeat(86)},verifyRetainedFloor:()=>true,reserve:()=>true}),/unavailable/);
 await assert.rejects(nativeAlertReceipts.applyRetainedIntent({intentHeadDigest:sha('fake')},{verifyOwner:()=>true}));
 assert.equal(sqls.length,beforeSql);assert.equal(nativeCtes,0);
 owner=false;assert.equal((await run(make())).status,'unavailable');owner=true;
 allowFloor=false;assert.equal((await run(make())).status,'pending_confirmation');allowFloor=true;assert.equal(mirrorInserts,0);
 mirrorOffline=true;assert.equal((await run(make())).status,'pending_confirmation');mirrorOffline=false;
 assert.equal(nativeCtes,0);assert.equal(await nativeRow(),before);assert.equal(await count(),1);
 // Commit of the encrypted independent mirror INTENT loses its ACK. No
 // app mutation until exact durable intent readback from this same slot.
 const first=make();loseIntentAck=true;assert.equal((await run(first)).status,'pending_confirmation');
 assert.equal(await count(),2);assert.equal(nativeCtes,0);assert.equal(await nativeReceipt(),undefined);
 const intentRead=await first.readSlot();assert.equal(intentRead.state,'intent');externalLatest=intentRead.intentHead;
 assert.equal(slot.decodeIntent(intentRead.intentHead).operation.operationId,binding.operationId);
 // Actual native adapter cannot cross an awaited owner-verification
 // deadline, even when the owner callback eventually returns true.
 let callbackAt=at;
 const deadlineSlot=createNativeWriteLogSlot({...slotOptions,now:()=>callbackAt}),deadlineLog=make({useSlot:deadlineSlot});
 const deadlineAdmission=await deadlineLog.admit(),deadlineSql=sqls.length,deadlineWitness=witnessWrites;
 await assert.rejects(nativeAlertReceipts.applyRetainedIntent(deadlineAdmission.admission,{verifyOwner:async()=>{
  await Promise.resolve();callbackAt=binding.acceptedAt+60000;return true;
 }}));
 assert.equal(sqls.length,deadlineSql);assert.equal(witnessWrites,deadlineWitness);assert.equal(nativeCtes,0);
 // A within-grant clock reversal is sticky, even after wall time returns.
 let rollbackAt=at+10;
 const rollbackSlot=createNativeWriteLogSlot({...slotOptions,now:()=>rollbackAt});
 assert.equal(rollbackSlot.current(),true);rollbackAt-=1;assert.equal(rollbackSlot.current(),false);
 rollbackAt=at+20;assert.equal(rollbackSlot.current(),false);
 assert.throws(()=>rollbackSlot.buildIntent(),/unavailable/);
 assert.throws(()=>rollbackSlot.verifyLatestPin(floor,pinProof(rollbackSlot,floor)),/unavailable/);
 const oldPin=make({pin:floor});assert.equal((await run(oldPin)).status,'pending_confirmation');assert.equal(nativeCtes,0);
 // New process exact retained pin sees intent already durable and performs
 // the actual native side effect + distinct staged receipt atomically.
 const renewed=createNativeWriteLogSlot(slotOptions),second=make({useSlot:renewed});loseNativeAck=true;
 assert.equal((await run(second)).status,'pending_confirmation');assert.equal(nativeCtes,1);assert.equal(await count(),2);
 const encryptedNative=await nativeReceipt();assert(encryptedNative);assert(!encryptedNative.includes(scope));assert((await nativeRow()).includes('9007199254740993123'));
 assert.equal(JSON.parse(await nativeRow()).readAt,binding.readAt);
 assert(events.indexOf('mirror-commit-2')<events.indexOf('native-effect'));
 // Earlier ordinary reader cannot relabel the staged ciphertext or write
 // a duplicate using this same physical UUID.
 await assert.rejects(nativeAlertReceipts.apply(scope,{version:1,operationId:binding.operationId,readAt:binding.readAt},{verifyOwner:()=>true}));
 assert.equal(nativeCtes,1);
 // Native lost ACK recovers the same receipt, then mirror result commit
 // loses its ACK. Result row still contains exact encrypted native evidence.
 loseResultAck=true;assert.equal((await run(second)).status,'pending_confirmation');assert.equal(await count(),3);assert.equal(nativeCtes,1);
 const resultRead=await second.readSlot();assert.equal(resultRead.state,'result');externalLatest=resultRead.resultHead;
 const result=renewed.decodeResult(resultRead.resultHead,resultRead.intentHead);
 assert.equal(result.nativeResult.evidence.envelope,canonicalJson(encryptedNative));assert.equal(result.nativeResult.receipt.receiptDigest,sha(canonicalJson(encryptedNative)));
 assert.equal(result.nativeResult.evidence.provider,'Supabase');assert.equal(result.nativeResult.evidence.epoch,'72');
 assert.equal(result.nativeResult.receipt.independentAcceptance,false);assert.equal(result.nativeResult.receipt.durableJournalAck,false);
 // Independently authenticated nested ciphertext with a timestamp at
 // the exclusive expiry (or after) is still an invalid result.
 const receiptMaterial=crypto.hkdfSync('sha256',Buffer.from(stableKey,'hex'),'ytmr-native-alert-independent-receipt-v1','legacy-native-receipts',32);
 const receiptAAD=Buffer.from('native-alert-receipt-v1:independent-alert-v1:'+binding.operationId);
 const bytes=Buffer.from(JSON.parse(result.nativeResult.evidence.envelope).ciphertext,'base64');
 const decipher=crypto.createDecipheriv('aes-256-gcm',receiptMaterial,bytes.subarray(0,12));decipher.setAAD(receiptAAD);decipher.setAuthTag(bytes.subarray(-16));
 const body=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString('utf8'));
 function forgedResult(createdAt){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',receiptMaterial,iv);cipher.setAAD(receiptAAD);
  const ciphertext=Buffer.concat([iv,cipher.update(JSON.stringify({...body,createdAt}),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
  const envelope=canonicalJson(JSON.stringify({version:1,ciphertext}));
  return {receipt:{...result.nativeResult.receipt,receiptDigest:sha(envelope)},evidence:{...result.nativeResult.evidence,envelope}};
 }
 const syntheticResultSlot=createNativeWriteLogSlot(slotOptions);
 for(const createdAt of [binding.acceptedAt-1,binding.acceptedAt+60000,binding.acceptedAt+60001])
  assert.throws(()=>syntheticResultSlot.buildResult(resultRead.intentHead,forgedResult(createdAt)),{code:'NATIVE_WRITE_LOG_CONFLICT'});
 assert.doesNotThrow(()=>syntheticResultSlot.buildResult(resultRead.intentHead,forgedResult(binding.acceptedAt+59999)));
 const rows=(await mirrorDb.query('SELECT record_raw FROM ytmr_coordination_private.accepted_head_log ORDER BY idx')).rows;
 assert(!rows[1].record_raw.includes(scope));assert(!rows[2].record_raw.includes(binding.operationId));assert(!rows[2].record_raw.includes(encryptedNative));
 const nativeCount=nativeCtes,insertCount=mirrorInserts;
 const reopened=make({useSlot:createNativeWriteLogSlot(slotOptions)}),done=await run(reopened);
 assert.equal(done.status,'historical_mirror_result_verified');assert.equal(done.applicationAck,false);assert.equal(done.productionEligible,false);assert.equal(done.independentDurableLogConfirmed,false);
 assert.equal(nativeCtes,nativeCount);assert.equal(mirrorInserts,insertCount);
 // Expired signed slot remains historical read evidence only, cannot make
 // new writes. External retained current head is still mandatory.
 at+=61000;const expiredSlot=createNativeWriteLogSlot(slotOptions);assert.equal(expiredSlot.current(),false);
 assert.throws(()=>expiredSlot.buildIntent(),/unavailable/);
 const expired=make({useSlot:expiredSlot});assert.equal((await run(expired)).status,'historical_mirror_result_verified');assert.equal(nativeCtes,nativeCount);
 // Cold restoration to a stale mirror omitting the externally known result
 // fails closed. Missing history is never inserted/seeded or inferred.
 await mirrorDb.query('DELETE FROM ytmr_coordination_private.accepted_head_log WHERE idx=3');
 const cold=make({useSlot:createNativeWriteLogSlot(slotOptions)});await assert.rejects(cold.readSlot(),{code:'NATIVE_WRITE_LOG_CONFLICT'});
 assert.equal((await run(cold)).status,'pending_confirmation');assert.equal(await count(),2);assert.equal(nativeCtes,nativeCount);assert.equal(mirrorInserts,insertCount);
 // Fresh closed synthetic namespaces: the signed expected owner resource
 // and epoch must also match the actual native endpoint/fence, not just
 // the log. A normal historical native receipt cannot be relabelled.
 async function deniedBinding(label,patch){
  const b={...binding,deploymentDigest:sha('synthetic '+label),generation:sha('synthetic generation '+label),authorityDigest:sha('synthetic grant '+label),
   operationId:crypto.randomUUID(),readAt:at-1,acceptedAt:at,...patch};
  const ns=nativeWriteLogNamespace(b.deploymentDigest),raw=JSON.stringify({kind:'synthetic retained floor '+label});
  const f={index:'1',authorityDigest:sha('synthetic floor authority '+label),headDigest:sha(raw),raw};
  await mirrorDb.query('INSERT INTO ytmr_coordination_private.accepted_head_log VALUES($1,$2,$3,$4,$5,$6)',[ns,b.generation,f.index,f.authorityDigest,f.headDigest,f.raw]);
  const s=createNativeWriteLogSlot({binding:b,retainedHead:f,key:stableKey,verificationKey,verificationKeyDigest,grantProof:proof(b,f),now});
  const log=createNativePgWriteLog({slot:s,endpoint:mirror,retainedLatestHead:f,retainedLatestProof:pinProof(s,f),verifyRetainedFloor:async req=>req.retainedLatestHead.headDigest===f.headDigest,reserve:async()=>true});
  const c=nativeCtes,w=witnessWrites;
  assert.equal((await run(log)).status,'pending_confirmation');
  assert.equal(nativeCtes,c);assert.equal(witnessWrites,w);
  assert.equal((await log.readSlot()).state,'intent'); // never a fake result
 }
 await deniedBinding('wrong-resource',{ownerResourceDigest:sha('wrong actual endpoint')});
 await deniedBinding('wrong-epoch',{ownerEpoch:'999'});
 const oldOperation={version:1,operationId:crypto.randomUUID(),readAt:at-10};
 const oldOrdinary=await nativeAlertReceipts.apply(roomKey('ordinary-history'),oldOperation,{verifyOwner:()=>true});
 assert.equal(oldOrdinary.nativeReceipt.verified,true);assert.equal(oldOrdinary.nativeEvidence,undefined);
 await deniedBinding('ordinary-history',{scope:roomKey('ordinary-history'),operationId:oldOperation.operationId,readAt:oldOperation.readAt});
 assert(sqls.filter(x=>x.mirror).every(x=>!/^\s*(CREATE|ALTER|DROP|DELETE|UPDATE)\b/i.test(x.sql)||x.sql.includes("record_raw='no'")||x.sql==='DELETE FROM ytmr_coordination_private.accepted_head_log'));
});
