import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createMigrationChain} from './cloud-migration-chain.mjs';
import {createLegacyMigrationJournal,isolatedLegacyMigrationTransport as transport} from './cloud-legacy-migration-journal.mjs';
import {wrapWitness} from './cloud-witness-journal.mjs';
import postgres from './cloud-postgres.js';
import capture from './cloud-pg-bridge-capture.js';
import recovery from './cloud-portable-recovery.js';
import retirement from './cloud-witness-retirement.js';

const token='synthetic-chain-owner-abcdefghijkl',device={id:'0123456789abcdef',hash:'c'.repeat(64),token,name:'Synthetic migration',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
const namespace='a'.repeat(64),sha=x=>createHash('sha256').update(x).digest('hex'),raw=x=>JSON.stringify(x),ptr=x=>({digest:sha(x),raw:x});
function store(t,domain,initial,persistent=false){
  const dir=persistent?mkdtempSync(join(tmpdir(),'ytmr-terminal-archive-')):null,file=dir?join(dir,'slot.sqlite'):':memory:';
  let db=new DatabaseSync(file);t.after(()=>{db.close();if(dir)rmSync(dir,{recursive:true,force:true});});db.exec('CREATE TABLE singleton(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
  db.prepare('INSERT INTO singleton VALUES(1,?)').run(initial);
  let calls=0,reads=0,offline=false,fail=new Set(),lose=new Set();
  const read=()=>db.prepare('SELECT body FROM singleton WHERE id=1').get()?.body;
  return {namespace,transport,failureDomain:domain,async read(){reads++;if(offline)throw Error('offline');return read();},async cas(a,b){if(offline)throw Error('offline');const n=++calls;if(fail.delete(n))throw Error('before commit');const changed=db.prepare('UPDATE singleton SET body=? WHERE id=1 AND body=?').run(b,a).changes===1;if(lose.delete(n))throw Error('lost ACK');return changed;},
    get raw(){return read();},get calls(){return calls;},get reads(){return reads;},reopen(){assert(dir);db.close();db=new DatabaseSync(file);},fail(n=calls+1){fail.add(n);},lose(n=calls+1){lose.add(n);},restore(x){db.prepare('UPDATE singleton SET body=? WHERE id=1').run(x);},remove(){db.exec('DELETE FROM singleton');},set offline(v){offline=v;}};
}
test('actual v1→v2 durable receipt, both independently retired PG floors and exact v3 genesis on the same row; deny wrong markers, competing proof and cold rollback',async t=>{
  const db={},pgs={};
  for(const name of ['Neon','Supabase']){
    const pg=pgs[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=postgres.endpoint(name,{async connect(){return{release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
    await db[name].init();await db[name].transaction(async q=>{for(const op of recovery.postgresRecoveryMigration())await q(op.sql);});
  }
  const legacy=await db.Neon.transaction(async q=>{
    await q('INSERT INTO ytmr_devices_v1(id,data) VALUES ($1,$2::jsonb)',[device.id,JSON.stringify(device)]);
    const p=await db.Supabase.transaction(target=>postgres.copy(q,target,7,'1000',false));
    await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=7,revision=$1,digest=$2 WHERE id=1",[p.cursor,p.digest]);
    return {source:'Neon',ready:true,epoch:7,cursor:p.cursor,digest:p.digest,tables:18,verifiedAt:123,history:[]};
  });
  const initial=raw(legacy),A=store(t,'authority',initial),L=store(t,'legacy-journal',raw({version:1,namespace,sequence:'1',phase:'legacy',legacy:ptr(initial),proposal:null}));
  const W={namespace,transport,failureDomain:A.failureDomain,loadRaw:A.read,casRaw:A.cas};
  const withSealedPair=capture.createPgBridgeCapture({db,loadLegacy:async()=>JSON.parse(initial)}).withSealedPair;
  const portable=await withSealedPair(legacy,e=>e.Neon.portable,{confirmAuthority:async()=>A.raw===initial});
  const migrationId='b'.repeat(64),v2={version:2,mode:'migration_read_only',source:legacy.source,epoch:'8',ready:false,legacyBody:initial,portable,migrationId,createdAt:124};
  const proposal=raw(v2),consent={confirmation:true,legacyDigest:sha(initial),candidateDigest:sha(proposal)};
  const makeLegacy=()=>createLegacyMigrationJournal({namespace,witness:W,journal:L,withSealedPair});
  // Lost ACK for immutable v1->v2 claim and actual authority write. A final
  // journal crash leaves exact pending, and restart must commit receipt first.
  L.lose(1);A.lose();L.fail(2);
  assert.equal((await makeLegacy().migrate(proposal,consent)).status,'protected');assert.equal(A.raw,proposal);
  const pendingLegacy=L.raw,alternate=raw({...v2,migrationId:'c'.repeat(64)});
  assert.equal((await makeLegacy().recoverPending({...consent,candidateDigest:sha(alternate)})).status,'protected');
  const calls=A.calls;assert.equal((await makeLegacy().recoverPending(consent)).status,'migration_read_only');assert.equal(A.calls,calls);
  const committedLegacy=L.raw;assert.equal(JSON.parse(committedLegacy).proposal.raw,proposal);
  // Precompute marker solely from expected exact retirement proof (no trusted
  // mutation/election); actual retirement independently re-derives and checks it.
  const retired=raw({...v2,mode:'retired_read_only'}),cp={revision:portable.revision,digest:portable.digest,schema:portable.schema,tables:portable.tables};
  const l={migrationId,witnessDigest:sha(initial),migrationWitnessDigest:sha(proposal),retiredWitnessDigest:sha(retired),source:legacy.source,epoch:'7',checkpoint:cp};
  const floors=Object.fromEntries(['Neon','Supabase'].map(name=>{
    const native={epoch:'8',revision:legacy.cursor,phase:'retired_v2:'+migrationId,digest:legacy.digest};
    return [name,{epoch:native.epoch,phase:native.phase,checkpointDigest:cp.digest,proofDigest:sha(raw({namespace,provider:name,retiredWitnessDigest:l.retiredWitnessDigest,native,canonical:cp}))}];
  }));
  const r={namespace,migrationId,legacyWitnessDigest:l.witnessDigest,migrationWitnessDigest:l.migrationWitnessDigest,retiredWitnessDigest:l.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch:'7',retiredEpoch:'8',checkpoint:cp,floors};
  const v3=raw({version:3,namespace,index:'1',phase:'retired_read_only',epoch:'8',owner:null,legacy:l,retirement:r,checkpoint:cp,transfer:null});
  const marker=raw({version:0,namespace,phase:'bootstrap_ready',beforeDigest:sha(retired),afterDigest:sha(v3)});
  const J=store(t,'bootstrap-journal',marker);
  const make=(over={})=>createMigrationChain({namespace,authorityStore:A,legacyJournal:L,bootstrapJournal:J,legacyReceiptDigest:sha(committedLegacy),marker,db,...over});
  const bare=retirement.createWitnessRetirement({witness:W,db,fixtureNamespace:namespace}),p=await bare.inspect();
  const retireConsent={confirmation:true,source:p.source,epoch:p.epoch,migrationId:p.migrationId,portableDigest:p.portableDigest,cursor:p.cursor};
  L.restore(pendingLegacy);await assert.rejects(make().retire(retireConsent),/committed legacy/);assert.equal(A.raw,proposal);
  L.restore(committedLegacy);
  await assert.rejects(make({marker:raw({...JSON.parse(marker),beforeDigest:'0'.repeat(64)})}).retire(retireConsent),/marker mismatch/);
  assert.equal(A.raw,proposal);assert.equal(A.calls,calls);
  // Retirement lost ACK resolved by existing exact floor proof and same-row CAS.
  A.lose();
  assert.equal((await make().retire(retireConsent)).status,'retired_read_only');assert.equal(A.raw,retired);
  assert.deepEqual(await retirement.createWitnessRetirement({witness:W,db,fixtureNamespace:namespace}).deriveV3Fixture(),{before:retired,after:v3,productionEligible:false});
  assert.throws(()=>make({bootstrapJournal:{...J,failureDomain:L.failureDomain}}),/independent/);
  // Different immutable committed predecessor even if structurally valid is
  // rejected before an authority or journal commit.
  const alternateReceipt=raw({...JSON.parse(committedLegacy),proposal:ptr(alternate)});
  L.restore(alternateReceipt);await assert.rejects(make().start(),/committed legacy/);assert.equal(J.calls,0);
  L.restore(committedLegacy);
  // Fail after authority CAS. Legacy receipt and PG proof must both remain
  // valid on cold restart; no re-issue of authority CAS.
  J.lose(1);A.lose();J.fail(2);
  await assert.rejects(make().start(),/unconfirmed/);assert.equal(A.raw,v3);assert.equal(JSON.parse(J.raw).phase,'bootstrap_pending');
  const authorityCalls=A.calls,pending=J.raw;const wrap=()=>wrapWitness({namespace,authorityStore:A,journalStore:J,verifyPending:async()=>false});
  await assert.rejects(wrap().read(),/Journal/);
  await assert.rejects(make().runtimeWitness(async()=>false).read(),/Journal/);
  L.restore(pendingLegacy);await assert.rejects(make().recoverPending(),/committed legacy/);assert.equal(A.calls,authorityCalls);
  L.restore(committedLegacy);L.offline=true;await assert.rejects(make().recoverPending(),/offline/);L.offline=false;
  await db.Supabase.transaction(q=>q("UPDATE ytmr_writer_guard SET digest=$1 WHERE id=1",['0'.repeat(64)]));
  await assert.rejects(make().recoverPending(),/Native seal changed/);assert.equal(A.calls,authorityCalls);
  await db.Supabase.transaction(q=>q("UPDATE ytmr_writer_guard SET digest=$1 WHERE id=1",[legacy.digest]));
  assert.equal((await make().recoverPending()).status,'committed');assert.equal(A.calls,authorityCalls);
  assert.equal(await wrap().read(),v3);
  assert.equal(await make().runtimeReadOnlyWitness().read(),v3);
  L.offline=true;await assert.rejects(make().runtimeReadOnlyWitness().read(),/offline/);L.offline=false;
  const {createIsolatedGenesisPin,isolatedGenesisVoterEmpty,isolatedGenesisVoterContract}=await import('./cloud-quorum-genesis-pin.mjs');
  const generation='d'.repeat(64),voters=['Cloudflare','Supabase','Turso'].map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
  const pinLocal={},pinStores=Object.fromEntries(voters.map(v=>{
    const empty=isolatedGenesisVoterEmpty({namespace,generation,voters,domain:v.domain}),local=store(t,v.domain,empty);
    pinLocal[v.domain]=local;return [v.domain,{...local,namespace,generation,membershipDigest:JSON.parse(empty).membershipDigest,voterId:v.id,
      failureDomain:v.domain,transport:isolatedGenesisVoterContract,productionEligible:false}];
  }));
  const lineageReader=make();
  assert.deepEqual(await lineageReader.readPinnedGenesisFixture(),{genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker});
  const genesisPin=createIsolatedGenesisPin({namespace,generation,voters,stores:pinStores,genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,verifyRetired:()=>lineageReader.readPinnedGenesisFixture()});
  assert.equal((await genesisPin.pin()).status,'genesis_pinned_fixture');
  assert.equal((await genesisPin.verify()).authorityGranted,false);
  L.offline=true;assert.equal((await genesisPin.verify()).status,'blocked');L.offline=false;
  assert.equal(A.calls,authorityCalls,'inert quorum pins do not change actual migrated authority');
  assert.equal(A.raw,v3);
  const committed=J.raw;
  // This diagnostic uses the actual independently committed native migration
  // receipt and committed genesis. It cannot be used as a genesis verifier or
  // runtime witness and never mutates any of the original stores.
  const {createCommittedLineageDiagnosticFixture}=await import('./cloud-committed-lineage-diagnostic-fixture.mjs');
  const {terminalReceiptObserverTransport:terminalTransport,terminalReceiptTransportUnavailable}=await import('./cloud-terminal-receipt-observer-fixture.mjs');
  let terminalOffline=false;
  const terminalOriginal={namespace,transport:terminalTransport,failureDomain:'legacy-original',identity:sha('terminal-original'),productionEligible:false,async read(){
    try{return await L.read();}catch(e){if(terminalOffline&&e.message==='offline')throw Object.assign(Error('fixture unavailable'),{code:terminalReceiptTransportUnavailable});throw e;}}};
  const {terminalArchiveTransport,terminalArchiveEmpty,createTerminalReceiptArchiveFixture}=await import('./cloud-terminal-receipt-archive-fixture.mjs');
  const opts=v=>({namespace,domain:v.domain,identity:sha('terminal-'+v.domain),genesisDigest:sha(v3),legacyReceiptDigest:sha(committedLegacy)});
  const archiveFixtures=Object.fromEntries(voters.map(v=>[v.domain,store(t,'terminal-'+v.domain,terminalArchiveEmpty(opts(v)),true)]));
  const archiveStores=Object.fromEntries(voters.map(v=>[v.domain,{namespace,transport:terminalArchiveTransport,failureDomain:v.domain,identity:opts(v).identity,productionEligible:false,
    async read(){try{return await archiveFixtures[v.domain].read();}catch(e){if(e.message==='offline')throw Object.assign(Error('fixture unavailable'),{code:terminalReceiptTransportUnavailable});throw e;}},
    cas:archiveFixtures[v.domain].cas}]));
  const makeArchive=()=>createTerminalReceiptArchiveFixture({mode:'fixture',namespace,genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,stores:archiveStores,original:terminalOriginal,verifyLineage:()=>lineageReader.readPinnedGenesisFixture()});
  const archival=makeArchive();assert.equal((await archival.verify()).status,'protected');assert(Object.values(archiveFixtures).every(s=>s.calls===0));
  archiveFixtures.Cloudflare.lose();assert.equal((await archival.replicate()).status,'terminal_receipt_archived_fixture');
  assert(Object.values(archiveFixtures).every(s=>s.calls===1));
  for(const s of Object.values(archiveFixtures))s.reopen();
  assert.equal((await makeArchive().replicate()).status,'terminal_receipt_archived_fixture');assert(Object.values(archiveFixtures).every(s=>s.calls===1));
  const validTursoSlot=archiveFixtures.Turso.raw;
  // Timeout before any source proof must not dispatch native CAS or report
  // a successful archival acknowledgment, even if an adapter ignores abort.
  let delayedCalls=0;const deadlineStores=Object.fromEntries(voters.map(v=>[v.domain,{...archiveStores[v.domain],read:async()=>terminalArchiveEmpty(opts(v)),cas:async()=>{delayedCalls++;return true;}}]));
  let releaseLineage;const stalledLineage=new Promise(resolve=>{releaseLineage=resolve;});
  const deadlineArchive=createTerminalReceiptArchiveFixture({mode:'fixture',namespace,genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,stores:deadlineStores,original:terminalOriginal,
    verifyLineage:()=>stalledLineage,timeoutMs:200});
  const timeoutResult=await deadlineArchive.replicate();assert.equal(timeoutResult.status,'protected');assert.equal(timeoutResult.applicationAck,false);assert.equal(delayedCalls,0);
  releaseLineage({genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker});await stalledLineage;await Promise.resolve();assert.equal(delayedCalls,0);
  // An already-issued isolated native CAS can finish after a lost timeout;
  // no success is returned and a cold verifier must observe exact bytes.
  const lateSlots=Object.fromEntries(voters.map(v=>[v.domain,store(t,'late-'+v.domain,terminalArchiveEmpty(opts(v)),true)]));
  let lateDispatched=0,releaseLate,doneLate;const lateGate=new Promise(resolve=>{releaseLate=resolve;}),lateDone=new Promise(resolve=>{doneLate=resolve;});
  const lateStores=Object.fromEntries(voters.map(v=>[v.domain,{...archiveStores[v.domain],read:lateSlots[v.domain].read,
    cas:async(a,b)=>{lateDispatched++;await lateGate;const value=await lateSlots[v.domain].cas(a,b);doneLate();return value;}}]));
  const lateOptions={mode:'fixture',namespace,genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,stores:lateStores,original:terminalOriginal,verifyLineage:()=>lineageReader.readPinnedGenesisFixture(),timeoutMs:500};
  assert.equal((await createTerminalReceiptArchiveFixture(lateOptions).replicate()).status,'protected');
  assert.equal(lateDispatched,1);
  releaseLate();await lateDone;for(const s of Object.values(lateSlots))s.reopen();
  const lateEvidence=await createTerminalReceiptArchiveFixture(lateOptions).verify();assert.equal(lateEvidence.status,'protected');assert.equal(lateEvidence.verifiedCopies,1);assert.equal(lateEvidence.authorityGranted,false);assert.equal(lateDispatched,1);

  assert.throws(()=>createTerminalReceiptArchiveFixture({mode:'fixture',namespace,genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,stores:{...archiveStores,Turso:{...archiveStores.Turso,identity:archiveStores.Cloudflare.identity}},original:terminalOriginal,verifyLineage:()=>lineageReader.readPinnedGenesisFixture()}),/conflict/i);
  // A coherent caller-pinned but internally inconsistent native floor must
  // not be treated as terminal proof merely because its digest is hex.
  const {createTerminalReceiptObserverFixture}=await import('./cloud-terminal-receipt-observer-fixture.mjs');
  for(const provider of ['Neon','Supabase']){
    const forged=JSON.parse(v3);forged.retirement.floors[provider].proofDigest='0'.repeat(64);
    const forgedRaw=raw(forged),forgedMarker=raw({...JSON.parse(marker),afterDigest:sha(forgedRaw)});
    const observer=createTerminalReceiptObserverFixture({mode:'fixture',namespace,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:forgedMarker,genesisRaw:forgedRaw,original:terminalOriginal,archives:makeArchive().archiveViews});
    assert.deepEqual(await observer.observe(),{status:'protected',reason:'receipt_conflict',verifiedCopies:0,productionEligible:false,authorityGranted:false,applicationAck:false});
  }
  const makeDiagnostic=expectedAuthorityDigest=>createCommittedLineageDiagnosticFixture({mode:'fixture',namespace,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,
    genesisRaw:v3,expectedAuthorityDigest,original:terminalOriginal,archives:makeArchive().archiveViews,authorityStore:A,journalStore:J});
  const storedCalls=()=>[A.calls,J.calls,L.calls,...Object.values(archiveFixtures).map(s=>s.calls)];
  const diagnostic=makeDiagnostic(sha(v3)),diagnosticCalls=storedCalls();
  assert.equal((await diagnostic.inspect()).receiptSource,'original');
  terminalOffline=true;L.offline=true;
  assert.equal((await archival.replicate()).status,'protected','cannot replicate without the original and lineage');
  archiveFixtures.Turso.offline=true;
  const archived=await makeArchive().verify();assert.equal(archived.status,'terminal_receipt_archived_fixture');assert.equal(archived.verifiedCopies,2);assert.equal(archived.authorityGranted,false);
  archiveFixtures.Supabase.offline=true;assert.equal((await makeArchive().verify()).status,'protected');
  archiveFixtures.Supabase.offline=false;archiveFixtures.Turso.offline=false;
  const advisory=await diagnostic.inspect();assert.deepEqual(advisory,{status:'committed_lineage_matches_fixture_pin',reason:null,receiptSource:'archive',productionEligible:false,authorityGranted:false,applicationAck:false});
  assert.equal(typeof diagnostic.read,'undefined');assert.equal(typeof diagnostic.cas,'undefined');
  await assert.rejects(lineageReader.runtimeReadOnlyWitness().read(),/offline/);
  await assert.rejects(lineageReader.readPinnedGenesisFixture(),/offline/);
  assert.equal((await genesisPin.verify()).status,'blocked');
  await assert.rejects(make().runtimeWitness(async()=>false).read(),/offline/);
  await assert.rejects(make().runtimeWitness(async()=>false).cas(v3,v3));
  assert.deepEqual(storedCalls(),diagnosticCalls);
  J.restore(pending);assert.equal((await makeDiagnostic(sha(v3)).inspect()).status,'protected');J.restore(committed);
  A.restore(retired);assert.equal((await makeDiagnostic(sha(v3)).inspect()).status,'protected');A.restore(v3);
  archiveFixtures.Turso.restore(raw({...JSON.parse(validTursoSlot),receipt:pendingLegacy}));assert.equal((await makeDiagnostic(sha(v3)).inspect()).status,'protected');archiveFixtures.Turso.restore(validTursoSlot);
  // A warm verifier detects rollback to empty, even if two copies remain.
  const warmed=makeArchive();assert.equal((await warmed.verify()).status,'terminal_receipt_archived_fixture');
  archiveFixtures.Turso.restore(terminalArchiveEmpty(opts(voters[2])));assert.equal((await warmed.verify()).reason,'archive_conflict');archiveFixtures.Turso.restore(validTursoSlot);
  assert.equal((await warmed.verify()).status,'protected');assert.equal((await makeArchive().verify()).status,'terminal_receipt_archived_fixture');
  // An explicitly unpopulated cold archive is not a corrupt original or proof.
  archiveFixtures.Turso.restore(terminalArchiveEmpty(opts(voters[2])));
  assert.equal((await makeDiagnostic(sha(v3)).inspect()).receiptSource,'archive');
  archiveFixtures.Turso.restore(validTursoSlot);
  assert.equal((await makeDiagnostic('0'.repeat(64)).inspect()).status,'protected');
  assert.deepEqual(storedCalls(),diagnosticCalls);
  terminalOffline=false;L.offline=false;
  L.restore(pendingLegacy);await assert.rejects(make().start(),/committed legacy/);await assert.rejects(make().recoverPending(),/committed legacy/);
  L.restore(committedLegacy);A.restore(retired);await assert.rejects(make().recoverPending(),/mismatch/);A.restore(v3);
  J.restore(marker);await assert.rejects(make().start(),/mismatch/);J.restore(committed);
  assert.equal((await make().recoverPending()).status,'committed');assert.equal(A.calls,authorityCalls);
  // Compose the exact real retired legacy seal with a separate actual
  // embedded PostgreSQL standby and the normal, lineage-gated independent
  // journal. There is no Neon adapter or old PG access after this point.
  assert.equal(JSON.parse(A.raw).owner,null);assert.notEqual(pending,committed);
  const {pgV3Fixture}=await import('./cloud-pg-v3-fixture.mjs');
  const {createPendingVerifier}=await import('./cloud-witness-coordinator.mjs');
  const {createPortableRuntime}=await import('./cloud-portable-runtime.mjs');
  let supabase,oldReads=0,lost=null;
  const noLegacy=async()=>{oldReads++;throw Error('Legacy provider offline');};
  // Both the native adapter and assembled runtime derive reads through the
  // same pinned chain; neither is given a raw authority or legacy fallback.
  const nativeWitness=make().runtimeWitness(p=>createPendingVerifier({namespace,adapters:{Supabase:supabase},verifyRetirement:noLegacy})(p));
  supabase=await pgV3Fixture({namespace,provider:'Supabase',priorEpoch:'8',revision:cp.revision,
    seed:{ytmr_devices_v1:[{id:device.id,data:JSON.stringify(device)}]},readAuthority:async()=>JSON.parse(await nativeWitness.read()),
    loseAck:kind=>{if(lost!==kind)return false;lost=null;return true;}});
  t.after(()=>supabase.close());
  assert.equal(await supabase.verifySeal('8',cp),true,'restored native canonical digest must exactly match migrated source');
  db.Neon.transaction=noLegacy;db.Supabase.transaction=noLegacy;
  const {default:calendar}=await import('./calendar-neon.js'),{Readable}=await import('node:stream');
  const room=calendar.roomKey(token),secret='synthetic-chain-secret';
  let rawCalls=0,at=Date.now();
  const chainOptions={namespace,authorityStore:A,legacyJournal:L,bootstrapJournal:J,legacyReceiptDigest:sha(committedLegacy),marker};
  const adapters={Supabase:supabase};
  const makeRuntime=(options={})=>createPortableRuntime({chainOptions,adapters,
    measure:async provider=>({provider,health:'healthy',quotaSource:'provider',quotaVerified:true,checkedAt:at,remainingFraction:.8,latencyMs:1}),
    id:()=> '9'.repeat(64),now:()=>at,cooldownMs:1000,pcCode:()=>secret,calendarSecure:()=>true,isOnline:()=>true,onRawQuery:()=>{rawCalls++;},...options});
  assert.throws(()=>createPortableRuntime({chainOptions,adapters:{Supabase:{...supabase,productionEligible:true}},measure:async()=>{},pcCode:()=>'',calendarSecure:()=>false}),/isolated/);
  const assembled=makeRuntime();assert.equal(assembled.productionEligible,false);
  await assert.rejects(assembled.withServices(()=>assert.fail('unverified registry exposed')),/unavailable/);
  assert.equal((await assembled.tick()).reason,'cooldown');at+=1000;
  assert.equal((await assembled.tick()).reason,'selected_verified_candidate');assert.equal(JSON.parse(A.raw).phase,'pending');
  const pendingActiveRaw=A.raw; // exact synthetic pre-activation fixture state
  await assert.rejects(assembled.withServices(()=>assert.fail('pending registry exposed')),/unavailable/);
  lost='activate';assert.equal((await assembled.tick()).status,'active_fixture_verified');assert.equal(JSON.parse(A.raw).phase,'active');
  // A later active fixture generation is only reportable against a separate
  // exact retained current-generation pin, never by learning a new digest
  // from an outage read. Neither the original PG nor any write is accessed.
  const activeRaw=A.raw,activeJournal=J.raw,activeDiagnostic=makeDiagnostic(sha(activeRaw)),activeCalls=storedCalls(),beforeDiagnosticOld=oldReads;
  const reopenedPin=createIsolatedGenesisPin({namespace,generation,voters,stores:pinStores,genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,
    verifyRetired:()=>lineageReader.readPinnedGenesisFixture(),verifyCommitted:()=>lineageReader.readPinnedGenesisFromCommittedFixture({expectedAuthorityDigest:sha(activeRaw)})});
  const pinCalls=Object.values(pinLocal).map(x=>x.calls);
  assert.deepEqual(await lineageReader.readPinnedGenesisFromCommittedFixture({expectedAuthorityDigest:sha(activeRaw)}),{genesisRaw:v3,legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker});
  const latePin=await reopenedPin.verify();assert.equal(latePin.status,'genesis_pinned_fixture');assert.equal(latePin.authorityGranted,false);assert.equal(latePin.productionEligible,false);
  assert.equal((await genesisPin.verify()).status,'blocked');
  assert.equal((await reopenedPin.pin()).status,'blocked','later evidence cannot authorize a new genesis pin');
  await assert.rejects(lineageReader.readPinnedGenesisFromCommittedFixture(),/retained/);
  await assert.rejects(lineageReader.readPinnedGenesisFromCommittedFixture({expectedAuthorityDigest:'0'.repeat(64)}),/retained/);
  // Startup did write a relay boot and maintenance operations, so the
  // migration checkpoint is no longer the current native data floor.
  // Observe the exact current checkpoint while original authority is
  // still available, then retain it separately BEFORE any outage read.
  const activeState=JSON.parse(activeRaw),activeClaim={namespace,migrationId:activeState.legacy.migrationId,epoch:activeState.epoch,
    transferId:activeState.transfer.id,target:activeState.owner,priorEpoch:activeState.transfer.priorEpoch,checkpoint:activeState.transfer.checkpoint};
  const observedActiveFloor=await supabase.captureActiveFloorFixture(activeClaim,'fixture');
  assert.equal(observedActiveFloor.status,'active_native_floor_observed_fixture');
  assert.equal(observedActiveFloor.productionEligible,false);assert.equal(observedActiveFloor.authorityGranted,false);assert.equal(observedActiveFloor.applicationAck,false);
  const activeNativeFloor=structuredClone(observedActiveFloor.floor);assert.notEqual(activeNativeFloor.revision,cp.revision);
  terminalOffline=true;L.offline=true;
  assert.equal((await supabase.captureActiveFloorFixture(activeClaim,'fixture')).status,'protected');
  assert.equal((await reopenedPin.verify()).status,'blocked','original terminal receipt still required');
  assert.equal((await diagnostic.inspect()).status,'protected');
  assert.equal((await activeDiagnostic.inspect()).status,'committed_lineage_matches_fixture_pin');
  // Separately retained exact active authority AND native full canonical
  // floor, observed before/after independently verified terminal lineage.
  // The original receipt and both legacy PostgreSQL endpoints are offline.
  // This is a read-only continuity observation, never a writer or ACK.
  const {createRetiredNativeOwnerDiagnosticFixture}=await import('./cloud-retired-native-owner-diagnostic-fixture.mjs');
  const makeNativeDiagnostic=(extra={})=>createRetiredNativeOwnerDiagnosticFixture({mode:'fixture',namespace,
    legacyReceiptDigest:sha(committedLegacy),bootstrapMarker:marker,genesisRaw:v3,expectedAuthorityRaw:activeRaw,expectedAuthorityDigest:sha(activeRaw),
    expectedNativeFloor:activeNativeFloor,native:supabase,original:terminalOriginal,archives:makeArchive().archiveViews,authorityStore:A,journalStore:J,...extra});
  const nativeBeforeDiagnostic=await supabase.inspect(),readOnlyDiagnostic=makeNativeDiagnostic();
  assert.deepEqual(await readOnlyDiagnostic.inspect(),{status:'retired_native_owner_matches_fixture_pins',reason:null,owner:'Supabase',
    epoch:JSON.parse(activeRaw).epoch,revision:activeNativeFloor.revision,receiptSource:'archive',productionEligible:false,authorityGranted:false,applicationAck:false});
  assert.equal(typeof readOnlyDiagnostic.read,'undefined');assert.equal(typeof readOnlyDiagnostic.cas,'undefined');
  assert.equal(typeof readOnlyDiagnostic.invoke,'undefined');assert.equal(typeof readOnlyDiagnostic.begin,'undefined');
  // Even an exact retained active claim and a verified archived lineage/
  // native floor do not become writable authority. Attempt a real scoped
  // named mutation against the actual active local PG adapter while the
  // original terminal is unavailable. It must roll back before any effect.
  const exactScopedPreference={scope:sha('isolated-no-write-scope'),data:'{"readAt":1}'};
  await assert.rejects(supabase.invoke(activeClaim,'savePreferences',[exactScopedPreference]),/offline/);
  // Legacy typed effect names/cursor models are not V3 native operations.
  // A decision from the old typed registry cannot be passed through the
  // generic named dispatcher or interpreted as a new V3 materialization.
  await assert.rejects(supabase.invoke(activeClaim,'alert-mark-read',[exactScopedPreference]),/Unknown named operation/);
  await assert.rejects(supabase.verifyActiveDataFloor(activeClaim,activeNativeFloor),/offline/);
  assert.deepEqual(await supabase.inspect(),nativeBeforeDiagnostic);
  assert.equal(await supabase.observeRetiredActiveFloorFixture(activeClaim,activeNativeFloor,'fixture'),true);
  assert.equal((await readOnlyDiagnostic.inspect()).status,'retired_native_owner_matches_fixture_pins');

  assert.throws(()=>makeNativeDiagnostic({expectedAuthorityDigest:'0'.repeat(64)}));
  assert.equal((await makeNativeDiagnostic({expectedNativeFloor:cp}).inspect()).status,'protected');
  // Restore a separate cold local native database to the exact original
  // activation state (including its authentic receipt), without touching
  // the active fixture. It must be rejected against the retained newer
  // native floor even though current authority and archives are intact.
  let oldAuthority=JSON.parse(pendingActiveRaw);
  const restoredOldNative=await pgV3Fixture({namespace,provider:'Supabase',priorEpoch:'8',revision:cp.revision,
    seed:{ytmr_devices_v1:[{id:device.id,data:JSON.stringify(device)}]},readAuthority:async()=>oldAuthority});
  try{
    assert.equal(await restoredOldNative.activate(activeClaim),true);oldAuthority=activeState;
    assert.equal((await restoredOldNative.inspect()).revision,cp.revision);
    assert.equal(await restoredOldNative.observeRetiredActiveFloorFixture(activeClaim,cp,'fixture'),true);
    assert.equal((await makeNativeDiagnostic({native:restoredOldNative}).inspect()).status,'protected');
  }finally{await restoredOldNative.close();}

  assert.equal((await makeNativeDiagnostic({expectedNativeFloor:{...activeNativeFloor,digest:'0'.repeat(64)}}).inspect()).status,'protected');
  assert.equal((await makeNativeDiagnostic({native:{...supabase,observeRetiredActiveFloorFixture:async()=>{throw Error('native unavailable');}}}).inspect()).status,'protected');
  // Whole Cloudflare loss leaves two exact logical archives, not two
  // independent corporate suppliers. Loss of either additional archive
  // blocks even this diagnostic, despite the current native checkpoint.
  archiveFixtures.Cloudflare.offline=true;
  assert.equal((await makeNativeDiagnostic().inspect()).status,'retired_native_owner_matches_fixture_pins');
  archiveFixtures.Turso.offline=true;archiveFixtures.Supabase.offline=true;
  assert.equal((await makeNativeDiagnostic().inspect()).status,'protected');
  archiveFixtures.Cloudflare.offline=false;archiveFixtures.Turso.offline=false;archiveFixtures.Supabase.offline=false;
  // A valid first native observation is not enough if lineage disappears
  // immediately afterwards. Never retain an earlier observation as grant.
  const withdrawn=makeNativeDiagnostic({native:{...supabase,observeRetiredActiveFloorFixture:async(...args)=>{
    const result=await supabase.observeRetiredActiveFloorFixture(...args);archiveFixtures.Turso.offline=true;archiveFixtures.Cloudflare.offline=true;return result;
  }}});
  assert.equal((await withdrawn.inspect()).status,'protected');
  archiveFixtures.Turso.offline=false;archiveFixtures.Cloudflare.offline=false;
  assert.deepEqual(await supabase.inspect(),nativeBeforeDiagnostic);
  A.restore(v3);J.restore(committed);assert.equal((await makeNativeDiagnostic().inspect()).status,'protected');A.restore(activeRaw);J.restore(activeJournal);
  assert.equal((await makeNativeDiagnostic().inspect()).status,'retired_native_owner_matches_fixture_pins');
  // The original lineage-gated runtime remains unavailable; the new
  // diagnostic is not wired into an authority or native operation path.
  await assert.rejects(nativeWitness.read(),/offline/);
  A.restore(v3);J.restore(committed);assert.equal((await makeDiagnostic(sha(activeRaw)).inspect()).status,'protected');A.restore(activeRaw);J.restore(activeJournal);
  assert.deepEqual(storedCalls(),activeCalls);assert.equal(oldReads,beforeDiagnosticOld);
  terminalOffline=false;L.offline=false;
  // Even when both stores are rolled back to their old coherent pair,
  // the independently retained active-generation digest rejects the proof.
  A.restore(v3);J.restore(committed);assert.equal((await reopenedPin.verify()).status,'blocked');
  A.restore(activeRaw);J.restore(activeJournal);
  assert.equal((await reopenedPin.verify()).status,'genesis_pinned_fixture');
  assert.deepEqual(Object.values(pinLocal).map(x=>x.calls),pinCalls);
  assert.deepEqual(storedCalls(),activeCalls);assert.equal(oldReads,beforeDiagnosticOld);
  const {createPortableHost}=await import('./cloud-portable-host.mjs');
  // Fixed, publicly known P-256 point encodings only; no private key or
  // production calendar-push module is loaded or created.
  const publicPoint=Buffer.from('046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5','hex').toString('base64url');
  const oldPublicPoint=Buffer.from('047cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc4766997807775510db8ed040293d9ac69f7430dbba7dade63ce982299e04b79d227873d1','hex').toString('base64url');
  const hostKey=calendar.hashKey(publicPoint),oldHostKey=calendar.hashKey(oldPublicPoint);
  assert.notEqual(hostKey,oldHostKey);
  assert.equal(hostKey,sha(publicPoint));
  const hostSends=[],hostCloses=[],hostSocket={};
  const host=createPortableHost({runtime:assembled,send:(socket,payload)=>{hostSends.push({socket,payload});return true;},closeSocket:socket=>hostCloses.push(socket)});
  t.after(()=>host.close());
  const beforeHost=(await supabase.inspect()).revision;
  assert.equal(await host.refresh(hostKey),true);
  assert.equal(host.status().devices,1);
  assert.equal((await supabase.inspect()).revision,beforeHost,'read-only host bootstrap creates no writes');
  const checks={authenticate:async s=>!!await s.cloudDevices.lookup(device.id),authorize:async s=>!!await s.cloudDevices.lookup(device.id)};
  const ticket=await host.admit(hostSocket,checks);assert.ok(ticket);
  assert.equal(await host.sendVerified(ticket,async s=>(await s.cloudDevices.lookup(device.id)).name),true);
  assert.deepEqual(hostSends,[{socket:hostSocket,payload:device.name}]);
  assert.equal(await host.sendVerified(ticket,()=>{L.offline=true;return 'private fixture';}),false);
  L.offline=false;
  assert.deepEqual(hostCloses,[hostSocket]);assert.equal(hostSends.length,1);
  assert.equal(host.status().status,'protected');
  assert.equal((await assembled.tick()).status,'active_fixture_verified');
  assert.equal(await host.refresh(hostKey),true);
  assert.equal(await host.sendVerified(ticket,()=>assert.fail('stale socket admitted')),false);
  host.close();
  // Real named bootstrap through the independently owned fixture includes
  // valid calendar and subscriptions without deleting a mismatched key.
  const cache={type:'calendar',status:'cached',at,items:[],emptyConfirmed:true};
  const endpoint='https://fcm.googleapis.com/fcm/send/fixture';
  const oldEndpoint='https://fcm.googleapis.com/fcm/send/old-fixture';
  await assembled.withServices(async s=>{
    await s.cloudCalendar.writeSnapshot(room,cache);
    await s.cloudCalendar.subscribe(endpoint,room,hostKey,null);
    await s.cloudCalendar.subscribe(oldEndpoint,room,oldHostKey,null);
  });
  const beforeRead=(await supabase.inspect()).revision;
  // The exact old active authority pin still describes lineage, but it
  // doesn't establish the current native full checkpoint after new writes.
  // No data-derived revision can replace the independently retained floor.
  assert.notEqual(beforeRead,activeNativeFloor.revision);
  terminalOffline=true;L.offline=true;
  assert.equal((await makeNativeDiagnostic().inspect()).status,'protected');
  terminalOffline=false;L.offline=false;
  const currentHost=await assembled.hostBootstrap(hostKey);
  assert.deepEqual(currentHost.snapshot.calendar,[[room,cache]]);
  assert.deepEqual(currentHost.snapshot.subscriptions,[{url:endpoint,roomKey:room,sent:{},keys:null}]);
  assert.deepEqual((await assembled.hostBootstrap(oldHostKey)).snapshot.subscriptions,[{url:oldEndpoint,roomKey:room,sent:{},keys:null}]);
  assert.equal((await supabase.inspect()).revision,beforeRead);
  const stagedHost=createPortableHost({runtime:assembled,send:()=>assert.fail('bootstrap must not deliver'),closeSocket:()=>{}});
  t.after(()=>stagedHost.close());
  assert.equal(await stagedHost.refresh(hostKey),true);
  assert.deepEqual(stagedHost.status(),{status:'verified_fixture',productionEligible:false,devices:1,calendar:1,subscriptions:1,sessions:0});
  assert.equal(await stagedHost.refresh(oldHostKey),true);
  assert.deepEqual(stagedHost.status(),{status:'verified_fixture',productionEligible:false,devices:1,calendar:1,subscriptions:1,sessions:0});
  assert.equal((await supabase.inspect()).revision,beforeRead,'public-identity staging performs no provider writes');
  // Deliberately corrupted future-dated fixture must block host bootstrap
  // and a fresh verified runtime can recover only after correcting fixture.
  await assembled.withServices(s=>s.cloudCalendar.writeSnapshot(room,{...cache,at:at+61000}));
  const beforeInvalid=(await supabase.inspect()).revision;
  assert.equal(await stagedHost.refresh(hostKey),false);
  assert.deepEqual(stagedHost.status(),{status:'protected',productionEligible:false});
  assert.equal((await supabase.inspect()).revision,beforeInvalid,'failed staging performs no provider writes');
  assert.equal((await assembled.tick()).status,'active_fixture_verified');
  await assert.rejects(assembled.hostBootstrap(hostKey),/Host calendar load invalid/);
  assert.equal(assembled.status().status,'protected');
  assert.equal((await assembled.tick()).status,'active_fixture_verified');
  await assembled.withServices(async s=>{await s.cloudCalendar.writeSnapshot(room,null);});
  let escaped;
  await assembled.withServices(async s=>{
    assert.equal(Object.hasOwn(s,'rawQuery'),false);assert.equal(Object.hasOwn(s.system,'query'),false);
    assert.deepEqual(await s.cloudDevices.initExisting(),[device]);escaped=s.cloudDevices;
    await s.cloudDevices.setAccess(device.id,'calendar',true);assert.equal((await s.cloudDevices.lookup(device.id)).calendar,true);
    const snapshot={at:Date.now(),events:[{title:'Synthetic chain'}]};
    await s.cloudCalendar.writeSnapshot(room,snapshot);assert.deepEqual(await s.cloudCalendar.loadSnapshots(),[[room,snapshot]]);
    await s.activity.record(token,{id:'fixture',name:'Synthetic'},'paired');assert.equal(await s.activity.flush(),true);assert.equal((await s.activity.list(token)).length,1);
    const {share}=await s.aiShares.manage(room,{action:'create',source:'0123456789abcdef0123456789abcdef',mode:'document',allowOffline:true,consent:true});
    assert.equal((await s.aiShares.sync(room,{action:'publish',id:share.id,configVersion:share.configVersion,paragraphs:['Synthetic']})).revision,1);
    async function backup(action){
      const body=Buffer.from(JSON.stringify({action,token,...(action==='put'?{envelope:'YWJj'}:{})})),ts=String(Date.now()),nonce=(await import('node:crypto')).randomBytes(16).toString('hex');
      const mac=(await import('node:crypto')).createHmac('sha256',secret).update('companion-backup|'+ts+'|'+nonce+'|'+sha(body)).digest('hex');
      const req=Readable.from([body]);req.method='POST';req.headers={'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':mac};let status,data;
      await s.companionBackup.handle(req,{writeHead(c){status=c;},end(text){data=JSON.parse(text);}});return {status,data};
    }
    assert.equal((await backup('put')).status,200);assert.equal((await backup('get')).data.envelope,'YWJj');
    const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
    await s.phoneLayout.save(room,layout);assert.deepEqual((await s.phoneLayout.load(room)).layout,layout);
    await s.listening.request(room,'configure',{settings:{enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0}});
    assert.equal((await s.listening.request(room,'settings',{})).settings.enabled,true);
    s.system.transition(token,'pc',true);assert.equal(await s.system.flush(),true);assert((await s.system.history(token)).entries.some(x=>x.kind==='pc_connected'));
    await s.ops.setPreference(token,{push:true});assert.equal(await s.ops.flush(),true);
  });
  assert.throws(()=>escaped.lookup(device.id),/closed/);
  // A buffered listening flush triggered by a track change returns a
  // promise to the scoped runtime; its persistence cannot outlive the scope.
  const song=(position,extra={})=>({title:'Fictional song',artist:'Fixture',videoId:'abcdefghijk',duration:180,site:'ytm',playing:true,position,speed:1,...extra});
  const beforeListening=(await supabase.inspect()).revision;
  await assembled.withServices(s=>{s.listening.observe(room,song(0),at);s.listening.observe(room,song(10),at+10000);void s.listening.observe(room,song(0,{videoId:'12345678901'}),at+20000);});
  assert(BigInt((await supabase.inspect()).revision)>BigInt(beforeListening),'buffered flush settled before scope closed');
  // A nested call cannot deadlock the serialized runtime. A delayed call
  // from the closed previous callback cannot join an open subsequent scope.
  let delayed,releaseDelayed;const trigger=new Promise(resolve=>{releaseDelayed=resolve;});
  await assembled.withServices(async s=>{await assert.rejects(assembled.tick(),/Nested portable scope/);delayed=trigger.then(()=>s.cloudDevices.lookup(device.id));delayed.catch(()=>{});});
  await assembled.withServices(async()=>{releaseDelayed();await assert.rejects(delayed,/closed/);});
  // Even if the trusted callback omits an await, a started operation is
  // drained before the runtime returns and cannot escape its authority scope.
  const priorAsync=(await supabase.inspect()).revision;
  assert.equal(await assembled.withServices(s=>{void s.cloudDevices.rename(device.id,'Scoped async',100);return 'done';}),'done');
  assert.equal((await supabase.inspect()).revision,String(BigInt(priorAsync)+1n));
  const beforeLost=(await supabase.inspect()).revision;lost='invoke';let attempted=0;
  await assert.rejects(assembled.withServices(async s=>{attempted++;await s.cloudDevices.rename(device.id,'Lost ACK',123);}),/lost operation ACK/);
  assert.equal(attempted,1);assert.equal((await supabase.inspect()).revision,String(BigInt(beforeLost)+1n));
  await assert.rejects(assembled.withServices(()=>assert.fail('uncertain registry exposed')),/unavailable/);
  // Fresh runtime, full service registry and both old PG stores unavailable:
  // the lost acknowledgement is never replayed; committed data survives.
  const again=makeRuntime();assert.equal((await again.tick()).status,'active_fixture_verified');
  await again.withServices(async s=>{
    assert.deepEqual(await s.cloudDevices.initExisting(),[{...device,name:'Lost ACK',lastSeen:123,calendar:true}]);
    assert.equal((await s.aiShares.manage(room,{action:'list'})).shares.length,1);
    assert.equal((await s.listening.request(room,'settings',{})).settings.enabled,true);
    assert.equal(s.ops.preference(token).push,true);
  });
  assert.equal(rawCalls,0);assert.equal(oldReads,0);
  // A cached result obtained inside the scope is not returned if independent
  // authority fails before the scope completes. Restore the same exact
  // lineage; the next tick must rebuild an authenticated service registry.
  await assert.rejects(again.withServices(s=>{const prefs=s.ops.preference(token);L.offline=true;return prefs;}),/offline/);
  L.offline=false;assert.equal(again.status().status,'protected');
  assert.equal((await again.tick()).status,'active_fixture_verified');
  // Compose the same live fixture runtime with the HTTP response gate; a
  // real final authority failure must suppress a prepared synthetic response.
  const {servePortableHttp}=await import('./cloud-portable-http.mjs'),{EventEmitter}=await import('node:events');
  function responseFixture(){const sent=[];return {sent,req:Object.assign(new EventEmitter(),{method:'GET'}),res:Object.assign(new EventEmitter(),{
    getHeaderNames:()=>[],removeHeader(){},writeHead(status,headers){sent.push({status,headers});},end(body){sent.push({body:String(body??'')});}
  })};}
  const ok=responseFixture();assert.equal((await servePortableHttp({runtime:again,...ok,handle(s,_q,r){r.writeHead(200,{'Content-Type':'application/json'});r.end(JSON.stringify(s.ops.preference(token)));}})).status,'sent');
  assert.equal(JSON.parse(ok.sent[1].body).push,true);
  const denied=responseFixture();assert.equal((await servePortableHttp({runtime:again,...denied,handle(s,_q,r){r.writeHead(200,{'ETag':'synthetic-private'});r.end(JSON.stringify(s.ops.preference(token)));L.offline=true;}})).status,'unavailable');
  L.offline=false;assert.equal(denied.sent[0].status,503);assert.equal(denied.sent[1].body,'Service temporarily unavailable.');assert.equal(denied.sent[0].headers.ETag,undefined);
  assert.equal((await again.tick()).status,'active_fixture_verified');
  // Maintenance uses the existing generation-scoped services without
  // starting its own timers or reading a provider for keepalive/idle traffic.
  await again.withServices(s=>{s.activity.record(token,device,'connected');s.system.transition(token,'pc',true);});
  const beforeIdle=(await supabase.inspect()).revision;
  const idleReads=[A.reads,L.reads,J.reads];
  assert.deepEqual(await again.maintain('activity'),{status:'skipped'});
  assert.deepEqual([A.reads,L.reads,J.reads],idleReads,'idle maintenance makes no authority read');
  assert.equal((await supabase.inspect()).revision,beforeIdle);
  const m1=again.maintain('activity',{genuineActivity:true});
  const m2=again.maintain('activity',{genuineActivity:true});
  assert.equal(m1,m2,'overlapping timer work is coalesced');
  assert.deepEqual(await m1,{status:'verified'});
  assert((await again.withServices(s=>s.activity.list(token))).some(e=>e.type==='connected'));
  assert.deepEqual(await again.maintain('system',{genuineActivity:true}),{status:'verified'});
  assert.deepEqual(await again.maintain('listening',{genuineActivity:true}),{status:'verified'});
  // A lost acknowledgement is not success and the old generation's buffered
  // telemetry is never copied/replayed into a fresh service registry.
  await again.withServices(s=>s.activity.record(token,device,'disconnected'));
  const beforeFlush=(await supabase.inspect()).revision;lost='invoke';
  assert.deepEqual(await again.maintain('activity',{genuineActivity:true}),{status:'unconfirmed'});
  assert.equal(again.status().status,'protected');
  assert.equal((await supabase.inspect()).revision,String(BigInt(beforeFlush)+1n));
  assert.deepEqual(await again.maintain('activity',{genuineActivity:true}),{status:'skipped'});
  assert.equal((await supabase.inspect()).revision,String(BigInt(beforeFlush)+1n));
  assert.equal((await again.tick()).status,'active_fixture_verified');
  assert.equal((await again.withServices(s=>s.activity.list(token))).filter(e=>e.type==='disconnected').length,1);
  // An old queued maintenance callback may not silently run against a rebuilt
  // registry even when the provider and epoch happen to be unchanged.
  let enterOld,releaseOld;const oldEntered=new Promise(r=>{enterOld=r;}),oldGate=new Promise(r=>{releaseOld=r;});
  const oldScope=again.withServices(async()=>{enterOld();await oldGate;throw Error('synthetic scope failure');});
  oldScope.catch(()=>{});await oldEntered;
  const rebuilding=again.tick();
  const staleWork=again.maintain('activity',{genuineActivity:true});
  releaseOld();await assert.rejects(oldScope,/synthetic scope failure/);
  assert.equal((await rebuilding).status,'active_fixture_verified');
  assert.deepEqual(await staleWork,{status:'skipped'});
  // Admission is bounded; closing cannot reselect authority while an admitted
  // operation is still running. The existing operations finish exactly once.
  const bounded=makeRuntime({maxPending:2});assert.equal((await bounded.tick()).status,'active_fixture_verified');
  let entered,release;const started=new Promise(r=>{entered=r;}),gate=new Promise(r=>{release=r;});let runs=0;
  const first=bounded.withServices(async s=>{runs++;entered();await gate;return s.ops.preference(token);});
  await started;
  const second=bounded.withServices(s=>{runs++;return s.ops.preference(token);});
  await assert.rejects(bounded.tick(),/busy/);
  const closed=bounded.close();assert.equal(bounded.close(),closed);assert.equal(bounded.status().reason,'runtime_closing');
  await assert.rejects(bounded.withServices(()=>assert.fail('work after close')),/closing/);
  let finished=false;closed.then(()=>{finished=true;});await new Promise(r=>setImmediate(r));assert.equal(finished,false);
  release();assert.equal((await first).push,true);assert.equal((await second).push,true);assert.equal(runs,2);
  assert.equal((await closed).reason,'runtime_closed');assert.equal(bounded.status().reason,'runtime_closed');
  await assert.rejects(bounded.tick(),/closing/);
  assert.deepEqual(await bounded.maintain('activity',{genuineActivity:true}),{status:'skipped'});
  // Lost pinned lineage blocks the existing registry, even a cached service
  // result. No operation, candidate promotion or old PG fallback can occur.
  const beforeRevision=(await supabase.inspect()).revision;L.remove();let called=false;
  await assert.rejects(again.withServices(s=>{called=true;return s.ops.preference(token);}),/unavailable|receipt/);
  assert.equal(called,false);assert.equal((await again.tick()).status,'protected');
  assert.equal((await supabase.inspect()).revision,beforeRevision);
  assert.equal(JSON.parse(A.raw).owner,'Supabase');assert.equal(supabase.productionEligible,false);assert.equal(oldReads,0);
  // Coherent restoration of all independent copies remains outside the
  // isolated no-restore assumption; never a production qualification.
});
