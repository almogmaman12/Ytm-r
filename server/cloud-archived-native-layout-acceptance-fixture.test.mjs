// Actual isolated v1 layout native effect plus durable local SQLite voter,
// archive, retained pin and reservation files. No hosted failure-domain
// claim or real runtime authorization; all public flags remain false.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from './cloud-postgres.js';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
import checkpoint from './cloud-checkpoints.js';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {createIsolatedTypedHistorySlot,isolatedTypedHistorySeed} from './cloud-typed-effect-history-fixture.mjs';
import {createIsolatedPersistentDecreeAcceptor,createIsolatedSingleDecree,isolatedTypedDecreeBinding} from './cloud-quorum-single-decree-fixture.mjs';
import {createAcceptedHeadReceiptFixture} from './cloud-accepted-head-receipt-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
import {nativeLayoutAttemptFixtureMigration} from './cloud-native-layout-attempt-fixture.mjs';
import layouts from './phone-layout.js';
import {createArchivedNativeWarningAcceptanceFixture,createArchivedNativeLayoutAcceptanceFixture} from './cloud-archived-native-warning-acceptance-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),other='e'.repeat(64),time=1800000000000;
const operationId='12345678-1234-4234-8234-123456789abc',reservationId='22345678-1234-4234-8234-123456789abc';
const a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const domains=['Cloudflare','Supabase','Turso'],voters=domains.map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
const layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1',shareTable='ytmr_ai_shares_v1';
const version='9007199254740993';
const priorRow=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
const foreignRow=canonicalRow(layoutTable,{room:other,layout:'{}',updated:'9007199254740994',lease_until:null});
const input=layouts.cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
const clockSql="CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE SQL VOLATILE AS $$ SELECT pg_catalog.to_timestamp(pg_catalog.current_setting('ytmr.fixture_clock_ms')::bigint/1000.0) $$";
const unrelatedShare=canonicalRow(shareTable,{id:'1'.repeat(32),room:other,secret_hash:'7'.repeat(64),slot:0,
 config:'{"mode":"document","source":"synthetic-private-document-path"}',history:'[{"content":{"paragraphs":[{"text":"synthetic-private-document-content"}]}}]',synced:String(time-1),
 requests:'0',bytes:'0',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:0,saved_bytes:'0'});
const assertOpaque=r=>assert.doesNotMatch(JSON.stringify(r),/synthetic-private-document|77777777777777777777777777777777|seedCipher|"entries"|"history"|"data"|"effect"|"layout"/);
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
const purpose='archived-native-layout-acceptance-fixture-v1';
for(const type of ['layout-update','layout-create'])test('certified archived '+type+' v1 acceptance bridges native retry after separate durable ACK losses',async t=>{
 const root=mkdtempSync(join(tmpdir(),'ytmr-archive-native-')),nativePath=join(root,'pg');
 let pg=new PGlite(nativePath);let pinDb=null,resDb=null;
 const voteDir=mkdtempSync(join(tmpdir(),'ytmr-decree-')),holders={},archives={};
 t.after(async()=>{await pg.close();for(const h of Object.values(holders))h.close();for(const s of Object.values(archives))s.close();pinDb?.close();resDb?.close();rmSync(voteDir,{recursive:true,force:true});rmSync(root,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 const tx=fn=>ep.transaction(fn),snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await ep.init();await tx(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);for(const [table,row] of [...(type==='layout-update'?[[layoutTable,priorRow]]:[]),[layoutTable,foreignRow],[shareTable,unrelatedShare]]){const x=statements('postgres',table).upsert(row);await q(x.sql,x.params);}await postgres.install(q,await postgres.schemaOf(q));await q(nativeLayoutAttemptFixtureMigration);await q(clockSql);});
 const base=await tx(snap),guard=await tx(q=>postgres.guard(q)),typedConfig={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion},firstTime:time,key:Buffer.alloc(32,8),maxEntries:3,maxBytes:128*1024};
 const seed=isolatedTypedHistorySeed(typedConfig,base),slot=createIsolatedTypedHistorySlot(typedConfig,seed.raw);
 function intent(id){const x={operationId:id,scope,owner,expectedVersion:type==='layout-update'?version:null,layout:input};return {...x,digest:sha((type==='layout-update'?'ytmr-cloud-outbox-intent-v1':'isolated-layout-create-intent-v1')+'\0'+JSON.stringify(x)),expiresAt:time+60000};}
 const op=intent(operationId),candidate=slot.candidate(type,time,op),competing=slot.candidate(type,time,intent('62345678-1234-4234-8234-123456789abc'));
 const slotConfig={typedConfig,previousRaw:seed.raw,voters},decreeBinding=isolatedTypedDecreeBinding(slotConfig);
 let retired=true,captureAllowed=true,nativeAllowed=true,denyCommit=false,pinAllowed=true,reservationAllowed=true;
 function openVotes(mode){for(const domain of domains)holders[domain]=createIsolatedPersistentDecreeAcceptor({...slotConfig,domain,directory:voteDir,mode});}
 function makeDecree(){return createIsolatedSingleDecree({...slotConfig,acceptors:Object.fromEntries(domains.map(d=>[d,holders[d].adapter()])),
  verifyRetired:async()=>retired?{identity:decreeBinding.identity,previousRaw:seed.raw,membershipDigest:decreeBinding.membershipDigest}:{},
  verifyGenesisPin:async()=>({status:'typed_prefix_pinned_fixture',pinDigest:decreeBinding.pinDigest,confirmed:2,required:2,productionEligible:false,authorityGranted:false})});}
 openVotes('initialize');let decree=makeDecree();
 holders.Cloudflare.loseNextAck('accept');holders.Turso.offline(true);
 const certificate=noAck(await decree.propose(candidate,'1'));assert.equal(certificate.status,'decided_fixture');
 // Persist two independent exact local copies with one lost append ACK and
 // one unavailable copy. The immutable certificate is proved by voter readback.
 for(const [i,domain] of domains.entries()){
  const path=join(root,domain+'.sqlite'),key=Buffer.alloc(32,70+i);let db=new DatabaseSync(path),store,offline=false,lose=false,writes=0;
  const opts={mode:'fixture',key,seedRaw:seed.raw,typedConfig};
  store=createAcceptedHeadReceiptFixture({...opts,db,initialize:true});
  const floor=()=>{const {sequence,receipt}=store.read();return{sequence,receipt};};
  archives[domain]={domain,identity:sha('archive-native:'+domain),productionEligible:false,
   read:async()=>{if(offline)throw Error('archive offline');return store.read();},
   accept:async(before,after)=>{if(offline)throw Error('archive offline');writes++;const r=store.accept(before,after);if(lose){lose=false;throw Error('lost copy ACK');}return r;},
   offline:v=>{offline=v;},lose:()=>{lose=true;},writes:()=>writes,floor,
   close:()=>db.close(),reopen(expected){db.close();db=new DatabaseSync(path);store=createAcceptedHeadReceiptFixture({...opts,db,expected});},
   corrupt(){db.exec("UPDATE fixture_accepted_head SET receipt='bad' WHERE seq=1");}
  };
 }
 archives.Cloudflare.lose();archives.Turso.offline(true);
 const copies=createCertifiedReceiptCopiesFixture({mode:'fixture',stores:archives,verifyCertificate:decree.verifyTypedArchiveRequest});
 const accepted=noAck(await copies.replicate({before:seed.raw,after:candidate,certificate}));
 assert.equal(accepted.status,'verified_fixture_copies');assert.equal(accepted.verifiedCopies,2);
 const floors=Object.fromEntries(domains.map(d=>[d,archives[d].floor()]));
 const writeCount=()=>Object.values(archives).reduce((n,s)=>n+s.writes(),0);assert.equal(writeCount(),2);
 // Separate retained accepted-head pin and exact reservation, not inferred
 // from surviving copies. Reopen requires externally retained floor.
 const pinPath=join(root,'retained.sqlite'),pinKey=Buffer.alloc(32,91),pinOpts={mode:'fixture',key:pinKey,seedRaw:seed.raw,typedConfig};
 pinDb=new DatabaseSync(pinPath);let pin=createAcceptedHeadReceiptFixture({...pinOpts,db:pinDb,initialize:true});
 assert.equal(pin.accept(seed.raw,candidate),true);const retained=pin.read(),pinFloor={sequence:retained.sequence,receipt:retained.receipt};
 const decision=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:{sequence:seed.head.sequence,decisionDigest:seed.head.decisionDigest,proof:seed.head.proof},fixtureTime:time,key:typedConfig.key}).derive(type,base,op);
 assert.equal(decision.decisionDigest,retained.head.decisionDigest);
 const expected={type:decision.type,operationId,decisionDigest:decision.decisionDigest,reservationId,epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,
  receiptDigest:sha(JSON.stringify(decision.effect.receipt)),previousDecisionDigest:decision.previousDecisionDigest,bindingDigest:decision.bindingDigest,fixtureTime:time};
 const reservationRow={purpose,binding:expected,recordDigest:retained.head.recordDigest,rawDigest:sha(candidate)};
 const resPath=join(root,'reservation.sqlite');resDb=new DatabaseSync(resPath);
 resDb.exec('CREATE TABLE reservation(op TEXT PRIMARY KEY,record TEXT NOT NULL)');
 assert.equal(resDb.prepare('INSERT INTO reservation VALUES(?,?)').run(operationId,JSON.stringify(reservationRow)).changes,1);
 function restartProofStores(){
  for(const h of Object.values(holders))h.close();openVotes('resume');decree=makeDecree();
  for(const d of domains)archives[d].reopen(floors[d]);
  pinDb.close();pinDb=new DatabaseSync(pinPath);pin=createAcceptedHeadReceiptFixture({...pinOpts,db:pinDb,expected:pinFloor});
  resDb.close();resDb=new DatabaseSync(resPath);
 }
 // Actual crash/reopen of every proof store before native mutation. No old
 // in-memory acceptance callback is reused; each bridge rechecks live files.
 restartProofStores();
 let captureReads=0,resReads=0,pinReads=0;
 const callbacks={
  verifyRetainedHead:async q=>{assertOpaque(q);pinReads++;return {...q,verified:pinAllowed&&q.purpose===purpose&&q.bindingDigest===seed.bindingDigest&&pin.verifyHead(q.head,q.receipt)};},
  verifyCapture:async q=>{assertOpaque(q);captureReads++;return {...q,allowed:captureAllowed&&q.purpose===purpose&&q.phase==='capture-only'&&q.scope===scope&&q.owner===owner};},
  readReservation:async q=>{assertOpaque(q);resReads++;const r=resDb.prepare('SELECT record FROM reservation WHERE op=?').get(q.binding.operationId);return {...q,claimed:reservationAllowed&&!!r&&r.record===JSON.stringify(q)};}
 };
 const options=()=>({mode:'fixture',typedConfig,seedRaw:seed.raw,before:seed.raw,after:candidate,certificate,decree,stores:archives,
  retainedHead:retained.head,retainedReceipt:retained.receipt,reservationId,...callbacks});
 const make=()=>createArchivedNativeLayoutAcceptanceFixture(options());
 assert.throws(()=>createArchivedNativeWarningAcceptanceFixture(options()),/invalid archive certificate/);
 assert.throws(()=>createArchivedNativeLayoutAcceptanceFixture({...options(),mode:'hosted'}),/invalid archived native fixture/);
 assert.throws(()=>createArchivedNativeLayoutAcceptanceFixture({...options(),after:competing}),/invalid archive/);
 assert.throws(()=>createArchivedNativeLayoutAcceptanceFixture({...options(),retainedHead:seed.head}),/invalid archive predecessor/);
 let bridge=make();
 const verified=noAck(await bridge.verifyArchive());assert.equal(verified.status,'verified_fixture_acceptance');assert.deepEqual(verified.binding,expected);assert.equal(Object.hasOwn(verified,'decision'),false);
 assertOpaque(verified);
 for(const patch of [{scope:other},{owner:other},{baseDigest:'0'.repeat(64)},{reservationId:'72345678-1234-4234-8234-123456789abc'},{receiptDigest:'0'.repeat(64)},{fixtureTime:time+1}])assert.equal((await bridge.verifyAccepted({...expected,...patch})).verified,false);
 assert.equal((await bridge.verifyAccepted(expected)).verified,true);
 assert.deepEqual(await bridge.verifyAccepted({...expected,document:'arbitrary private text'}),{binding:null,verified:false});
 async function confirmBase(){assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);}
 // Losing a single available archive (only one of two remains exact), a
 // current voter quorum, retained pin, separate reservation or capture
 // consent all prevent acceptance, rather than grant permission from bytes.
 archives.Cloudflare.offline(true);assert.equal(noAck(await bridge.verifyArchive()).status,'protected');archives.Cloudflare.offline(false);
 holders.Cloudflare.offline(true);holders.Supabase.offline(true);assert.equal(noAck(await bridge.verifyArchive()).status,'protected');holders.Cloudflare.offline(false);holders.Supabase.offline(false);
 for(const which of ['pin','reservation','capture','retired']){
  if(which==='pin')pinAllowed=false;if(which==='reservation')reservationAllowed=false;if(which==='capture')captureAllowed=false;if(which==='retired')retired=false;
  assert.equal(noAck(await bridge.verifyArchive()).status,'protected');
  pinAllowed=reservationAllowed=captureAllowed=retired=true;
 }
 await confirmBase();assert.equal(writeCount(),2);
 // This is still NOT native admission. Even an exact archived decision
 // cannot claim/materialize with the separate native phase grant withdrawn.
 async function native(current){
  const result=noAck(await current.prepareNativeAttempt({mode:'fixture',transaction:tx,
   verifyAdmission:async r=>{assertOpaque(r);return {...r,allowed:nativeAllowed&&!(denyCommit&&r.phase==='commit')&&eq(r.binding,expected)};}}));
  assert.equal(result.status,'verified_fixture_attempt');assert.deepEqual(result.binding,expected);
  assert.equal(Object.hasOwn(result,'decision'),false);assertOpaque(result);
  return result.attempt;
 }
 assert.equal(noAck(await bridge.prepareNativeAttempt({mode:'fixture',transaction:tx})).status,'protected');
 let api=await native(bridge);
 nativeAllowed=false;await assert.rejects(api.claim(null,a),/fixture admission unavailable/);nativeAllowed=true;await confirmBase();
 assert.equal(noAck(await api.claim(null,a)).status,'claimed_fixture');
 // Lost claim ACK and actual reopen of native database and independent
 // accepted archive stores. Reconstruct the decision solely from archive.
 await pg.close();pg=new PGlite(nativePath);restartProofStores();bridge=make();
 const reopened=noAck(await bridge.verifyArchive());assert.equal(reopened.status,'verified_fixture_acceptance');
 api=await native(bridge);assert.equal(noAck(await api.read()).attemptId,a);
 assert.equal(noAck(await api.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await api.materialize(a)).status,'stale');
 reservationAllowed=false;await assert.rejects(api.materialize(b),/acceptance unavailable/);reservationAllowed=true;await confirmBase();
 // This is the existing isolated v1 synthetic-clock model only. An actual
 // unmodified clock is not admitted by the v1 attempt after archive recovery.
 await tx(q=>q('DROP FUNCTION public.clock_timestamp()'));await assert.rejects(api.materialize(b),/fixture clock unavailable/);await confirmBase();
 await tx(q=>q(clockSql));
 denyCommit=true;await assert.rejects(api.materialize(b),/fixture admission unavailable/);denyCommit=false;await confirmBase();
 await assert.rejects(api.materialize(b,{rollback:true}),/synthetic rollback/);await confirmBase();
 assert.equal(noAck(await api.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await api.materialize(b)).status,'stale');
 // Actual commit, discard its return, reopen all stores. Read exact native
 // receipt only; no repeated write, new reservation or archive append.
 await api.materialize(c);await pg.close();pg=new PGlite(nativePath);restartProofStores();bridge=make();
 const recovered=noAck(await bridge.verifyArchive());assert.equal(recovered.status,'verified_fixture_acceptance');
 api=await native(bridge);assert.equal(noAck(await api.read()).status,'committed_fixture');
 const final=await tx(snap),after=await tx(q=>postgres.guard(q));assert.equal(final.digest,decision.proof.digest);assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,decision.effect.after);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:other})).value,foreignRow);
 assert.deepEqual(final.rows.get(shareTable).get(JSON.stringify({id:unrelatedShare.id})).value,unrelatedShare);
 assert.equal(final.rows.get(receiptTable).size,1);
 assert.equal(noAck(await api.materialize(c)).status,'committed_fixture');
 assert.equal((await tx(snap)).digest,final.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),after);
 assert.equal(resDb.prepare('SELECT count(*) AS n FROM reservation').get().n,1);assert.equal(writeCount(),2);
 assert.ok(captureReads>0&&resReads>0&&pinReads>0);
 // Corruption of an exact archive must fail closed, including post-commit
 // receipt confirmation; native data stays committed, no attempt replay.
 archives.Cloudflare.corrupt();assert.equal(noAck(await bridge.verifyArchive()).status,'protected');
 await assert.rejects(api.read(),/acceptance unavailable/);
 assert.equal((await tx(snap)).digest,final.digest);assert.equal(writeCount(),2);
});
