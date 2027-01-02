// LOCAL SYNTHETIC TEST SOURCE ONLY. No real fetch, Workerd, provider account,
// old endpoint or external signer. Root executes only after source review.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import postgres from './cloud-postgres.js';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
import protocol from './cloud-native-write-log-protocol.js';
import reservation from './cloud-native-recovery-reservation.js';
import {nativeRecoveryGrantBinding,nativeRecoveryGrantSubject,nativeRecoveryAuthorityId,validateNativeRecoveryRecord,checkNativeRecoveryTransition} from './cloud-native-recovery-transfer-contract.mjs';
import {createNativeDoRecoveryReader} from './cloud-native-do-recovery-reader.mjs';
import {createNativePgAlertRecovery,inspectNativePgRecoveryPredecessor,prepareNativePgRecoveryReservation,NATIVE_PG_RECOVERY_GRANT_DDL} from './cloud-native-pg-alert-recovery.mjs';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),raw=JSON.stringify;
const {canonicalRow,schemas,schemaVersion}=portable,{createNativeWriteLogSlot,nativeWriteLogNamespace,nativeWriteLogDoBinding,nativeWriteLogDoGrantSubject,nativeWriteLogKeyDigest}=protocol;
const {buildNativeRecoveryReservation,nativeRecoveryReservationSubject}=reservation;
const signer=()=>{const s=crypto.generateKeyPairSync('ed25519');return {pem:s.publicKey.export({type:'spki',format:'pem'}),digest:sha(s.publicKey.export({type:'spki',format:'der'})),sign(v){const body=raw(v);return {body,signature:crypto.sign(null,Buffer.from(body),s.privateKey).toString('base64url')};}};};
test('native recovery-only PG target verifies exact 18-table predecessor, preaccept capacity and new encrypted receipt; no old endpoint, no ACK',{timeout:180000},async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 const pool=postgres.poolFor('Supabase',{SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:unused@aws-0-test.pooler.supabase.com:5432/postgres'});t.after(()=>pool.end());
 let tail=Promise.resolve(),runtime=false,loseCommit=false,nativeEffects=0,nativeCalls=0;
 pool.connect=async()=>{let release;const prior=tail;tail=new Promise(r=>{release=r;});await prior;let mutated=false;return {release,async query(sql,p){
  nativeCalls++;if(typeof sql==='object')return pg.query(sql.text,sql.values);
  if(sql.startsWith('BEGIN;')){await pg.exec(sql);if(runtime)await pg.exec('SET LOCAL ROLE recovery_runtime');return {rows:[]};}
  if(sql.startsWith('WITH changed AS (')){nativeEffects++;mutated=true;}
  const out=await pg.query(sql,p);if(sql==='COMMIT'&&mutated&&loseCommit){loseCommit=false;throw Error('lost native COMMIT response');}return out;
 }};};
 const endpoint=postgres.endpoint('Supabase',pool,()=>{},null);
 await pg.exec('CREATE SCHEMA ytmr_live');await endpoint.init();
 const scope=sha('synthetic private room'),preference='{"readAt":7,"documents":false,"push":true,"future":9007199254740993123}';
 await endpoint.transaction(async q=>{
  for(const x of recovery.postgresRecoveryMigration())await q(x.sql);
  await postgres.install(q,await postgres.schemaOf(q));await q("UPDATE ytmr_writer_guard SET phase='copying' WHERE id=1");
  await q('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES($1,$2::jsonb)',[scope,preference]);
  await q("UPDATE ytmr_writer_guard SET epoch=71,phase='standby',revision=100,digest=$1 WHERE id=1",[sha('isolated native guard')]);
 });
 await pg.exec('CREATE SCHEMA ytmr_coordination_private; '+NATIVE_PG_RECOVERY_GRANT_DDL+'; CREATE ROLE recovery_runtime NOLOGIN; GRANT USAGE ON SCHEMA ytmr_live,ytmr_coordination_private TO recovery_runtime; GRANT SELECT ON ALL TABLES IN SCHEMA ytmr_live TO recovery_runtime; GRANT UPDATE ON ytmr_live.ytmr_writer_guard TO recovery_runtime; GRANT INSERT,UPDATE ON ytmr_live.ytmr_ops_prefs_v1 TO recovery_runtime; GRANT INSERT ON ytmr_live.ytmr_private_config_v1 TO recovery_runtime; GRANT SELECT ON ytmr_coordination_private.native_alert_recovery_grant TO recovery_runtime');
 const names=Object.keys(schemas).sort(),digests={};
 for(const n of names){const rows=n==='ytmr_ops_prefs_v1'?[{scope,data:preference}]:[],records=rows.map(r=>{const v=canonicalRow(n,r);return [raw(Object.fromEntries(schemas[n].keys.map(k=>[k,v[k]]))),sha(raw(v))];});digests[n]=sha(raw(records));}
 const namespace=sha('synthetic authority namespace'),generation=sha('generation'),deploymentDigest=sha('deployment'),objectId=sha('object'),stableKey='ab'.repeat(32);
 const authorityUrl='https://fixture.invalid/v1/native-independent-authority',endpointUrl='https://fixture.invalid/v1/native-independent-recovery-transfer';
 const authoritySigner=signer(),floorSigner=signer(),appSigner=signer(),readKey='cd'.repeat(32);
 const appNamespace=nativeWriteLogNamespace(deploymentDigest),priorRaw=raw({version:1,kind:'native-independent-app-log-baseline-v1',namespace:appNamespace,generation,index:'1',authorityDigest:sha('prior authority'),checkpointDigest:sha('prior checkpoint')});
 const floor={index:'1',authorityDigest:sha('prior authority'),headDigest:sha(priorRaw),raw:priorRaw};
 const cp={headIndex:floor.index,headDigest:floor.headDigest,revision:'100',digest:sha(raw([schemaVersion,digests])),schema:schemaVersion,tables:names.length};
 const ownerResource=sha('unavailable old Neon resource'),targetResource=postgres.endpointResourceDigest(endpoint),journalResourceDigest=sha(raw(['ytmr-native-do-app-log-resource-v1',objectId,generation,deploymentDigest]));
 const authorityPin={namespace,generation,deploymentDigest,objectId,genesisDigest:sha('genesis'),endpointDigest:sha(authorityUrl),verifierDigest:authoritySigner.digest,floorVerifierDigest:floorSigner.digest,budgetDigest:sha('budget')},pinDigest=sha(raw(authorityPin));
 const ownerResources={Neon:ownerResource,Supabase:targetResource,'Cloudflare D1':sha('d1'),Turso:sha('turso')};
 const appPin={version:1,authorityPinDigest:pinDigest,namespace:appNamespace,generation,journalResourceDigest,journalKeyDigest:nativeWriteLogKeyDigest(stableKey),grantVerifierDigest:appSigner.digest,ownerResources,authorityReserveRequests:16},appPinDigest=sha(raw(appPin));
 const recoveryPin={namespace,deploymentDigest,generation,journalResourceDigest,journalKeyDigest:appPin.journalKeyDigest,ownerResources},recoveryPinDigest=sha(raw({version:1,authorityPinDigest:pinDigest,appPinDigest,protocol:'native-independent-recovery-transfer-v1',recoveryPin}));
 const projection={revision:cp.revision,digest:cp.digest,schema:cp.schema,tables:cp.tables};
 const legacy={migrationId:sha('migration'),witnessDigest:sha('old witness'),migrationWitnessDigest:sha('migration witness'),retiredWitnessDigest:sha('retired witness'),source:'Neon',epoch:'70',checkpoint:projection};
 const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Neon',legacyEpoch:'70',retiredEpoch:'71',checkpoint:projection,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'71',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:sha(n)}]))};
 const old={version:3,namespace,index:'3',phase:'active',epoch:'72',owner:'Neon',legacy,retirement,checkpoint:projection,transfer:{id:sha('transfer'),from:null,target:'Neon',priorEpoch:'71',checkpoint:projection}},oldRaw=raw(old),oldDigest=sha(oldRaw);
 const oldJournal=raw({version:1,namespace,sequence:'5',phase:'committed',committed:{index:old.index,epoch:old.epoch,digest:oldDigest,raw:oldRaw},proposal:null}),oldJournalDigest=sha(oldJournal);
 const at=Date.now(),binding={version:1,deploymentDigest,generation,authorityDigest:oldDigest,ownerProvider:'Neon',ownerResourceDigest:ownerResource,ownerEpoch:'72',journalDomain:'Cloudflare DO',journalResourceDigest,journalKeyDigest:appPin.journalKeyDigest,scope,operationId:crypto.randomUUID(),readAt:at-100,acceptedAt:at};
 const grant=(b)=>appSigner.sign({version:1,kind:'native-alert-write-slot-grant-do-v1',subjectDigest:nativeWriteLogDoGrantSubject(nativeWriteLogDoBinding(b,stableKey),floor),issuedAt:at-1,expiresAt:at+240000});
 const slot=createNativeWriteLogSlot({binding,retainedHead:floor,key:stableKey,verificationKey:appSigner.pem,verificationKeyDigest:appSigner.digest,grantProof:grant(binding)});
 const intent=slot.buildIntent(),opaque=slot.opaqueBinding;
 // Actual target can also perform original preaccept capacity observation
 // in an independent synthetic local role. No DO write is issued here.
 await pg.exec("UPDATE ytmr_live.ytmr_writer_guard SET phase='active',epoch=72,digest='' WHERE id=1");
 runtime=true;
 const localBinding={...binding,ownerProvider:'Supabase',ownerResourceDigest:targetResource,authorityDigest:sha('separate synthetic original authority')},localSlot=createNativeWriteLogSlot({binding:localBinding,retainedHead:floor,key:stableKey,verificationKey:appSigner.pem,verificationKeyDigest:appSigner.digest,grantProof:grant(localBinding)});
 const reserveLocal=()=>prepareNativePgRecoveryReservation({endpoint,slot:localSlot,key:stableKey,baseCheckpoint:cp,authorizationEvidenceDigest:sha('local synthetic authorization'),reserve:async()=>true});
 // Latest handoff adds a separately signed named-batch slot. This is a
 // real branded slot with its own valid independent grant, but must not be
 // interpreted by the older alert-only recovery protocol (even its UUID,
 // scope, predecessor and owner match). No native call or quota read.
 const makeNamedSlot=b=>{
  const namedBatch={name:'markRead',ordinal:0,baseRevision:cp.revision,statementDigest:sha('fixture named statement'),parameters:[[scope,String(binding.readAt)]]};
  const proof=appSigner.sign({version:1,kind:'native-named-batch-grant-do-v1',subjectDigest:nativeWriteLogDoGrantSubject(nativeWriteLogDoBinding(b,stableKey,namedBatch),floor),issuedAt:at-1,expiresAt:at+240000});
  return createNativeWriteLogSlot({binding:b,retainedHead:floor,key:stableKey,verificationKey:appSigner.pem,verificationKeyDigest:appSigner.digest,grantProof:proof,namedBatch});
 };
 const namedLocal=makeNamedSlot(localBinding),namedOriginal=makeNamedSlot(binding);
 const beforeWrongSlot=nativeCalls;let invalidReserve=0;
 await assert.rejects(prepareNativePgRecoveryReservation({endpoint,slot:namedLocal,key:stableKey,baseCheckpoint:cp,authorizationEvidenceDigest:sha('local synthetic authorization'),reserve:async()=>{invalidReserve++;return true;}}));
 assert.equal(nativeCalls,beforeWrongSlot);assert.equal(invalidReserve,0);
 assert.throws(()=>buildNativeRecoveryReservation({slot:namedOriginal,key:stableKey,baseCheckpoint:cp,priorRaw:preference,receiptCount:0,nativeGuardEvidence:{synthetic:true},authorizationEvidenceDigest:sha('synthetic original authorization')}));
 const reservedLocal=await reserveLocal();
 assert.equal(reservedLocal.authorityGranted,false);assert.equal(nativeEffects,0);
 // A valid unused fence function cannot authorize an attached alternate.
 runtime=false;await pg.exec("CREATE FUNCTION ytmr_live.alternate_recovery_fence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$; DROP TRIGGER ytmr_fence ON ytmr_live.ytmr_ops_prefs_v1; CREATE TRIGGER ytmr_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ytmr_live.ytmr_ops_prefs_v1 FOR EACH STATEMENT EXECUTE FUNCTION ytmr_live.alternate_recovery_fence()");
 runtime=true;await assert.rejects(reserveLocal());assert.equal(nativeEffects,0);
 runtime=false;await pg.exec("DROP TRIGGER ytmr_fence ON ytmr_live.ytmr_ops_prefs_v1; CREATE TRIGGER ytmr_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ytmr_live.ytmr_ops_prefs_v1 FOR EACH STATEMENT WHEN (false) EXECUTE FUNCTION ytmr_live.ytmr_guard_write(); DROP FUNCTION ytmr_live.alternate_recovery_fence()");
 // The exact genuine function and attachment still fail if WHEN suppresses
 // the statement fence; this is a read-only preaccept refusal.
 runtime=true;await assert.rejects(reserveLocal());assert.equal(nativeEffects,0);
 runtime=false;await pg.exec("DROP TRIGGER ytmr_fence ON ytmr_live.ytmr_ops_prefs_v1; CREATE TRIGGER ytmr_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ytmr_live.ytmr_ops_prefs_v1 FOR EACH STATEMENT EXECUTE FUNCTION ytmr_live.ytmr_guard_write()");
 // Exact unchanged body is not enough if security mode or config changes.
 await pg.exec("ALTER FUNCTION ytmr_live.ytmr_guard_write() SECURITY DEFINER");runtime=true;await assert.rejects(reserveLocal());assert.equal(nativeEffects,0);
 runtime=false;await pg.exec("ALTER FUNCTION ytmr_live.ytmr_guard_write() SECURITY INVOKER; ALTER FUNCTION ytmr_live.ytmr_guard_write() SET search_path TO ytmr_live, pg_catalog, pg_temp");runtime=true;await assert.rejects(reserveLocal());assert.equal(nativeEffects,0);
 runtime=false;await pg.exec("ALTER FUNCTION ytmr_live.ytmr_guard_write() SET search_path TO ytmr_live, pg_catalog");runtime=true;
 // Exact full checkpoint at the immutable native cap: no reservation
 // even though the requested UUID is absent and predecessor is valid.
 runtime=false;
 await pg.exec("UPDATE ytmr_live.ytmr_writer_guard SET phase='copying' WHERE id=1; INSERT INTO ytmr_live.ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:00000000-0000-4000-8000-'||lpad(n::text,12,'0'),'{}'::jsonb FROM generate_series(1,512) n; UPDATE ytmr_live.ytmr_writer_guard SET phase='active' WHERE id=1");
 const capRecords=Array.from({length:512},(_,i)=>{const v=canonicalRow('ytmr_private_config_v1',{name:'native-alert-receipt-v1:00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),data:'{}'});return [raw({name:v.name}),sha(raw(v))];});
 const capCheckpoint={...cp,digest:sha(raw([schemaVersion,{...digests,ytmr_private_config_v1:sha(raw(capRecords))}]))};
 runtime=true;await assert.rejects(prepareNativePgRecoveryReservation({endpoint,slot:localSlot,key:stableKey,baseCheckpoint:capCheckpoint,authorizationEvidenceDigest:sha('local synthetic authorization'),reserve:async()=>true}),{code:'NATIVE_RECOVERY_CAPACITY'});assert.equal(nativeEffects,0);
 // Remove only these isolated synthetic fixture rows, never production.
 runtime=false;await pg.exec("UPDATE ytmr_live.ytmr_writer_guard SET phase='copying' WHERE id=1; DELETE FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:00000000-0000-4000-8000-%'; UPDATE ytmr_live.ytmr_writer_guard SET phase='standby',epoch=71,digest='"+sha('isolated native guard')+"' WHERE id=1");runtime=true;
 const source=await inspectNativePgRecoveryPredecessor({endpoint,expectedCheckpoint:cp,reserve:async()=>true});
 assert.deepEqual(source.checkpoint,cp);assert.equal(source.authorityGranted,false);
 await assert.rejects(inspectNativePgRecoveryPredecessor({endpoint,expectedCheckpoint:{...cp,digest:sha('wrong snapshot')},reserve:async()=>true}));
 // Fixture signer represents unavailable original owner preaccept evidence;
 // there is deliberately no Neon endpoint or provider call in recovery.
 const originalReservation=buildNativeRecoveryReservation({slot,key:stableKey,baseCheckpoint:cp,priorRaw:preference,receiptCount:0,nativeGuardEvidence:{synthetic:true},authorizationEvidenceDigest:sha('synthetic original authorization')});
 const admissionProof=appSigner.sign({version:1,kind:'native-app-log-recovery-capacity-reservation-v1',subjectDigest:nativeRecoveryReservationSubject({appPinDigest,authorityHeadDigest:oldJournalDigest,grantSubjectDigest:slot.grantSubjectDigest,reservation:originalReservation,slot}),issuedAt:at-1,expiresAt:at+240000});
 const meta=h=>({index:h.index,authorityDigest:h.authorityDigest,headDigest:h.headDigest});
 const original={authorityJournalDigest:oldJournalDigest,authorityRaw:oldRaw,authorityDigest:oldDigest,ownerProvider:'Neon',ownerResourceDigest:ownerResource,ownerEpoch:'72',priorHead:meta(floor),intentHead:meta(intent),operationHandle:opaque.operationHandle,operationCommitment:opaque.operationCommitment,originalGrantSubjectDigest:slot.grantSubjectDigest,intentCiphertextDigest:sha(JSON.parse(intent.raw).ciphertext),baseCheckpoint:cp};
 const attempt={number:'1',recoveryId:sha('synthetic recovery'),from:{kind:'normal_active',provider:'Neon',resourceDigest:ownerResource,epoch:'72',authorityDigest:oldDigest,authorityHeadDigest:oldJournalDigest,recoveryMarkerDigest:null},target:{provider:'Supabase',resourceDigest:targetResource,epoch:'73'},oldFenceEvidenceDigest:sha('synthetic logical freeze'),transitionEvidenceDigest:sha('synthetic transition')};
 const frozen={version:2,kind:'native-independent-recovery-transfer-v1',namespace,sequence:'6',phase:'recovery_frozen',priorAuthorityHistoryDigest:oldJournalDigest,original,attempt,ready:null,active:null,result:null,verified:null};
 const ready={...frozen,sequence:'7',phase:'recovery_target_ready',priorAuthorityHistoryDigest:sha(raw(frozen)),ready:{source:{provider:'Supabase',resourceDigest:targetResource,checkpoint:cp,guardEvidenceDigest:source.guardEvidenceDigest},targetQualificationDigest:sha('synthetic qualification'),baseCheckpointProofDigest:sha('synthetic predecessor proof')}};
 const readyRaw=raw(ready),recoverySubject=nativeRecoveryGrantSubject(readyRaw,recoveryPin),grantProof=appSigner.sign({version:1,kind:'native-alert-write-recovery-grant-v1',subjectDigest:recoverySubject,issuedAt:Date.now()-1,expiresAt:Date.now()+180000});
 const active={...ready,sequence:'8',phase:'recovery_active',priorAuthorityHistoryDigest:sha(readyRaw),active:{recoveryMarkerDigest:sha(readyRaw),targetAuthorityDigest:nativeRecoveryAuthorityId(sha(readyRaw),attempt.target),grantSubjectDigest:recoverySubject,grantProofDigest:sha(raw(grantProof)),expiresAt:JSON.parse(grantProof.body).expiresAt}};
 const activeRaw=raw(active),activeDigest=sha(activeRaw),authorityFloor={sequence:'8',digest:activeDigest};
 validateNativeRecoveryRecord(activeRaw,recoveryPin);checkNativeRecoveryTransition(readyRaw,activeRaw,recoveryPin);
 const transition=(before,after)=>authoritySigner.sign({version:1,kind:'native-authority-transition-proof-v1',pinDigest,beforeDigest:sha(before),afterDigest:sha(after),evidenceDigest:sha('synthetic reviewed transition'),issuedAt:Date.now()-10,expiresAt:Date.now()+120000});
 const row=(r,before,g)=>({sequence:r.sequence,raw:raw(r),digest:sha(raw(r)),priorDigest:r.priorAuthorityHistoryDigest,proofRaw:raw({version:1,kind:'native-recovery-transition-evidence-v1',transitionProof:transition(before,raw(r)),recoveryGrantProof:g})});
 const activeHead=row(active,readyRaw,grantProof),readyHead=row(ready,raw(frozen),null);
 const recoveryBinding=nativeRecoveryGrantBinding(readyRaw,recoveryPin);
 runtime=false;
 await pg.query("UPDATE ytmr_live.ytmr_writer_guard SET phase='active',epoch=73,digest='' WHERE id=1");
 await pg.query('INSERT INTO ytmr_coordination_private.native_alert_recovery_grant VALUES($1,$2,$3,$4,$5,$6,$7,false,$8)',[namespace,generation,recoveryBinding.recoveryMarkerDigest,activeDigest,'73',targetResource,raw(grantProof),raw(source.guardEvidence)]);runtime=true;
 let allowCurrent=true,calls=0;
 const label=kind=>'ytmr-native-recovery-transfer-read-'+kind+'-v1';
 const mac=(kind,nonce,stamp,body)=>crypto.createHmac('sha256',crypto.hkdfSync('sha256',Buffer.from(readKey,'hex'),Buffer.from(namespace,'hex'),label(kind)+'\n'+pinDigest+'\n'+appPinDigest+'\n'+recoveryPinDigest,32)).update([label(kind),pinDigest,appPinDigest,recoveryPinDigest,'POST','/v1/native-independent-recovery-transfer',nonce,stamp,sha(body)].join('\n')).digest('hex');
 const readerOptions={originalSlot:slot,endpointUrl,authorityPin,appPin,readKey,authorityFloor,retainedIntentHead:intent,
  authorityVerificationKey:authoritySigner.pem,floorVerificationKey:floorSigner.pem,appVerificationKey:appSigner.pem,
  readExternalAuthorityFloorProof:async()=>floorSigner.sign({version:1,kind:'native-authority-external-floor-v1',pinDigest,...authorityFloor,restoreControlDigest:sha('synthetic retained floor'),issuedAt:Date.now()-1,expiresAt:Date.now()+30000}),
  readLatestPinProof:async()=>({head:intent,proof:appSigner.sign({version:1,kind:'native-write-log-latest-pin-v1',subjectDigest:slot.latestPinSubject(intent),issuedAt:Date.now()-1,expiresAt:Date.now()+30000})}),reserve:async()=>true,
  fetchImpl:async(url,options)=>{assert.equal(url,endpointUrl);calls++;const b=JSON.parse(options.body),nonce=options.headers['x-recovery-nonce'];assert.equal(options.headers['x-recovery-signature'],mac('request',nonce,options.headers['x-recovery-timestamp'],options.body));assert(!options.body.includes(scope));assert(!options.body.includes(binding.operationId));if(!allowCurrent)return new Response(null,{status:503});
   const body=raw({version:1,pinDigest,appPinDigest,recoveryPinDigest,role:'read',op:'read',nonce,floor:b.floor,changed:false,head:activeHead,floorConfirmed:true,application:{head:intent,priorHead:floor,intentHead:intent,originalGrantProof:slot.grantProof,reservation:originalReservation,admissionProof,readyHead},productionEligible:false,authorityGranted:false,applicationAck:false});return new Response(body,{status:200,headers:{'x-recovery-signature':mac('response',nonce,'200',body)}});}
 };
 assert.throws(()=>createNativeDoRecoveryReader({...readerOptions,originalSlot:namedOriginal,retainedIntentHead:namedOriginal.buildIntent()}));assert.equal(calls,0);
 const reader=createNativeDoRecoveryReader(readerOptions);
 const adapter=createNativePgAlertRecovery({endpoint,reader,key:stableKey,reserve:async()=>true});
 const beforeFake=nativeCalls;await assert.rejects(adapter.materialize({mode:'staged_recovery_only_native_admission'}));assert.equal(nativeCalls,beforeFake);
 const admission=await reader.admit();allowCurrent=false;const beforeDenied=nativeCalls;await assert.rejects(adapter.materialize(admission));assert.equal(nativeCalls,beforeDenied);allowCurrent=true;
 // The runtime cannot acquire extra effective roles or PG17 MAINTAIN on
 // the private recovery grant marker, even without direct row DML grants.
 runtime=false;await pg.exec('CREATE ROLE recovery_extra NOLOGIN; GRANT recovery_extra TO recovery_runtime');runtime=true;
 await assert.rejects(adapter.materialize(admission));assert.equal(nativeEffects,0);
 runtime=false;await pg.exec('REVOKE recovery_extra FROM recovery_runtime; DROP ROLE recovery_extra');
 const version=Number((await pg.query("SELECT current_setting('server_version_num') AS n")).rows[0].n);
 if(version>=170000){
  await pg.exec('GRANT MAINTAIN ON ytmr_coordination_private.native_alert_recovery_grant TO recovery_runtime');runtime=true;
  await assert.rejects(adapter.materialize(admission));assert.equal(nativeEffects,0);
  runtime=false;await pg.exec('REVOKE MAINTAIN ON ytmr_coordination_private.native_alert_recovery_grant FROM recovery_runtime');
 }
 runtime=true;loseCommit=true;await assert.rejects(adapter.materialize(admission));assert.equal(nativeEffects,1);
 const observed=(await pg.query('SELECT data::text AS data FROM ytmr_live.ytmr_ops_prefs_v1 WHERE scope=$1',[scope])).rows[0].data;
 assert.equal(JSON.parse(observed).readAt,binding.readAt);assert(observed.includes('9007199254740993123'));
 const receipt=(await pg.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',['native-alert-receipt-v1:'+binding.operationId])).rows[0].data;
 assert(!receipt.includes(scope));assert(!receipt.includes(binding.operationId));
 const result=await adapter.materialize(admission);assert.equal(nativeEffects,1);assert.equal(result.postCheckpoint.revision,'102');assert.equal(result.postCheckpoint.tables,18);assert.equal(result.authorityGranted,false);assert.equal(result.applicationAck,false);assert.equal(result.commitTimeFenceVerified,false);
 assert.equal(result.resultHead.authorityDigest,recoveryBinding.target.authorityDigest);assert.equal(JSON.parse(result.resultHead.raw).kind,'native-independent-write-recovery-result-v1');assert(!result.resultHead.raw.includes(scope));
 const repeat=await adapter.materialize(admission);assert.equal(repeat.resultHead.raw,result.resultHead.raw);assert.equal(nativeEffects,1);assert(calls>0);
});
