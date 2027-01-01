// Actual local PGlite native mixed type materialization. Test-only mocked
// database clock and synthetic local guard; no active production authority,
// hosted durability, operation ACK or replay API. Complete encrypted fixture
// history precedes each native mutation; recovery is to non-electable shadow.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAcceptedHeadReceiptFixture} from './cloud-accepted-head-receipt-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
import {createIsolatedPersistentDecreeAcceptor,createIsolatedSingleDecree,isolatedTypedDecreeBinding} from './cloud-quorum-single-decree-fixture.mjs';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import receipts from './cloud-receipts.js';
import layouts from './phone-layout.js';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {createIsolatedTypedHistory,isolatedTypedHistorySeed,isolatedTypedHistoryContract} from './cloud-typed-effect-history-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64);
const fixedTime=1800000000000,version='9007199254740993';
const layoutId='12345678-1234-4234-8234-123456789abc',alertId='22345678-1234-4234-8234-123456789abc',warningId='32345678-1234-4234-8234-123456789abc';
const layoutTable='ytmr_phone_layout_v1',prefsTable='ytmr_ops_prefs_v1',receiptTable='ytmr_private_config_v1';
const initialLayout=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
const other='e'.repeat(64);
const otherLayout=canonicalRow(layoutTable,{room:other,layout:'{}',updated:'9007199254740994',lease_until:null});
const initialPrefs=canonicalRow(prefsTable,{scope,data:JSON.stringify({readAt:fixedTime-1,push:true,documents:false,calendar:true,cloud:{quota:false,provider:true,sync:true,routing:false,backup:true}})});
const otherPrefs=canonicalRow(prefsTable,{scope:other,data:JSON.stringify({readAt:7,push:false,documents:true,calendar:true})});
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(a,keys)=>a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
const sameProof=(a,b)=>exact(a,Object.keys(b))&&Object.keys(b).every(k=>a[k]===b[k]);
const key=Buffer.alloc(32,8);
const clockFor=sequence=>fixedTime+(sequence-1)*7000;
function intent(type,time){
 if(type==='layout-update'){
  const op={operationId:layoutId,scope,owner,expectedVersion:version,layout:layouts.cleanLayout(input)};
  return {...op,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(op)),expiresAt:time+60000};
 }
 if(type==='cloud-warning-enable'){
  const op={operationId:warningId,scope,owner,expectedDigest:sha(initialPrefs.data),category:'quota',enabled:true,at:time};
  return {...op,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(op))};
 }
 const op={operationId:alertId,scope,owner,expectedDigest:sha(initialPrefs.data),readAt:time};
 return {...op,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(op))};
}
const registry=(head,time)=>createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head,fixtureTime:time,key});
const semantic=h=>({sequence:h.sequence,decisionDigest:h.decisionDigest,proof:h.proof});
const batch=q=>async list=>{const result=[];for(const {sql,params} of list)result.push(await q(sql,params));return result;};
for(const order of [['layout-update','alert-mark-read'],['alert-mark-read','layout-update'],['layout-update','cloud-warning-enable']]){
test('mixed native legacy PG order '+order.join(' then ')+' and full non-electable shadow recovery',async t=>{
 const pgDir=mkdtempSync(join(tmpdir(),'ytmr-native-history-'));
 let pg=new PGlite(pgDir);t.after(async()=>{await pg.close();rmSync(pgDir,{recursive:true,force:true});});
 const endpoint=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 await endpoint.init();
 await endpoint.transaction(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const [n,r] of [[layoutTable,initialLayout],[layoutTable,otherLayout],[prefsTable,initialPrefs],[prefsTable,otherPrefs]]){const {sql,params}=statements('postgres',n).upsert(r);await q(sql,params);}
  await postgres.install(q,await postgres.schemaOf(q));
  // A private synthetic database clock function, only in this disposable
  // PGlite database. Explicit search_path in the test transaction resolves
  // this function, not the actual host clock. The real product SQL is
  // unchanged; native SQL's timestamp/lease semantics are exercised with
  // deterministic time. Fail if clock binding was not actually used.
  await q(`CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE SQL VOLATILE AS $$
   SELECT pg_catalog.to_timestamp(pg_catalog.current_setting('ytmr.fixture_clock_ms')::bigint/1000.0) $$`);
 });
 let online=true,sourceCalls=0;
 const src=fn=>{sourceCalls++;if(!online)throw Error('source offline');return endpoint.transaction(fn);};
 const snapshot=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 const base=await src(snapshot),g=await src(q=>postgres.guard(q));
 const baseProof={ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:schemaVersion};
 const config={namespace,generation,scope,owner,epoch:'1',baseProof,firstTime:fixedTime,key,maxEntries:2,maxBytes:4*1024*1024};
 const seed=isolatedTypedHistorySeed(config,base),head=seed.head;
 const pinDir=mkdtempSync(join(tmpdir(),'ytmr-pin-fixture-')),pinPath=join(pinDir,'pin.sqlite');
 let pinDb=new DatabaseSync(pinPath);t.after(()=>{pinDb.close();rmSync(pinDir,{recursive:true,force:true});});
 const pinKey=Buffer.alloc(32,9);
 const pinFloor=({sequence,receipt})=>({sequence,receipt});
 const makePin=(initialize=false,expected)=>createAcceptedHeadReceiptFixture({mode:'fixture',db:pinDb,key:pinKey,seedRaw:seed.raw,typedConfig:config,initialize,expected});
 let pinStore=makePin(true);
 assert.throws(()=>makePin(),/accepted history unconfirmed/);
 // Three distinct local copy files; exact votes are independently read
 // from a separate persistent per-slot acceptor fixture.
 const copyDomains=['Cloudflare','Supabase','Turso'],replicas={};
 for(const [i,domain] of copyDomains.entries()){
   const path=join(pinDir,'copy-'+i+'.sqlite'),key=Buffer.alloc(32,20+i);
   let db=new DatabaseSync(path),store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key,seedRaw:seed.raw,typedConfig:config,initialize:true});
   let online=true,lose=false,malformed=false,appendCalls=0;
   t.after(()=>db.close());
   replicas[domain]={domain,identity:sha('copy-fixture-'+domain),productionEligible:false,
     async read(){if(!online)throw Error('copy offline');const row=store.read();return malformed?{...row,raw:'{'}:row;},
     async accept(a,b){if(!online)throw Error('copy offline');appendCalls++;const done=store.accept(a,b);if(lose){lose=false;throw Error('copy ack lost');}return done;},
     calls:()=>appendCalls,offline:value=>online=!value,malform:value=>malformed=value,loseAck:()=>lose=true,
     reopen(){const expected=pinFloor(store.read());db.close();db=new DatabaseSync(path);
       store=createAcceptedHeadReceiptFixture({mode:'fixture',db,key,seedRaw:seed.raw,typedConfig:config,expected});}
   };
 }
 let certificateEnabled=true;
 const certified=new Map();
 const archive=()=>createCertifiedReceiptCopiesFixture({mode:'fixture',stores:replicas,
   verifyCertificate:async (request,evidence)=>{
    const slot=certified.get(request.sequence);
    if(!certificateEnabled||!slot)return {...request,verified:false};
    return slot.make().verifyTypedArchiveRequest(request,evidence);
   }});
 function voterFixture(predecessor){
  const directory=mkdtempSync(join(tmpdir(),'ytmr-decree-')),holders={};
  const slotConfig={typedConfig:config,previousRaw:predecessor.raw,voters:copyDomains.map((domain,i)=>({domain,id:String(i+1).repeat(64)}))};
  const binding=isolatedTypedDecreeBinding(slotConfig),floor=pinFloor(predecessor);
  const open=mode=>{for(const domain of copyDomains)holders[domain]=createIsolatedPersistentDecreeAcceptor({...slotConfig,domain,directory,mode});};
  const close=()=>Object.values(holders).forEach(v=>v.close());
  open('initialize');t.after(()=>{close();rmSync(directory,{recursive:true,force:true});});
  const make=()=>createIsolatedSingleDecree({...slotConfig,acceptors:Object.fromEntries(copyDomains.map(d=>[d,holders[d].adapter()])),
   verifyRetired:async()=>{
    // read validates the entire append-only HMAC chain and retained floor.
    // The exact historical predecessor must still exist in that chain.
    pinStore.read();const old=pinDb.prepare('SELECT raw,receipt FROM fixture_accepted_head WHERE seq=?').get(floor.sequence);
    return old?.raw===predecessor.raw&&old.receipt===floor.receipt?{identity:binding.identity,previousRaw:predecessor.raw,membershipDigest:binding.membershipDigest}:{};
   },
   verifyGenesisPin:async()=>({status:'typed_prefix_pinned_fixture',pinDigest:binding.pinDigest,confirmed:2,required:2,productionEligible:false,authorityGranted:false})});
  return {holders,make,reopen(){close();open('resume');}};
 }
 let archiveCopies=archive();


 // Reusable typed history; distinct fixture-only raw CAS interface. This
 // local SQLite instance is not a real independent durable voter.
 const journal=new DatabaseSync(':memory:');t.after(()=>journal.close());
 journal.exec('CREATE TABLE slot(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
 journal.prepare('INSERT INTO slot VALUES(1,?)').run(seed.raw);
 const raw=()=>journal.prepare('SELECT raw FROM slot WHERE id=1').get()?.raw??null;
 let pin=JSON.parse(JSON.stringify(seed.head)),candidatePin=null,planned=null,attempts=0,loseAck=false,deferCommit=false,lateCommit=null,captureAllowed=true,admissionAllowed=true;
 let journalFailure=null,archiveCalls=0,archiveFault=null;
 const store={transport:isolatedTypedHistoryContract,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,productionEligible:false,
  async read(){if(journalFailure)throw Object.assign(Error('fixture journal read unavailable'),{code:journalFailure});return raw();},async cas(before,after){
   attempts++;
   // The test oracle independently computes expected semantic proof via
   // the registry; it is not hosted consensus, and no accepted pin is
   // advanced by merely reading/receiving the journal candidate.
   assert(planned);const candidate=JSON.parse(after).head;
   assert.deepEqual(semantic(candidate),planned);
   const apply=()=>{const changed=journal.prepare('UPDATE slot SET raw=? WHERE id=1 AND raw=?').run(after,before).changes===1;
    if(changed)candidatePin=JSON.parse(JSON.stringify(candidate));return changed;};
   if(deferCommit){deferCommit=false;loseAck=false;lateCommit=apply;throw Error('synthetic uncertain late CAS');}
   const changed=apply();
   if(loseAck){loseAck=false;throw Error('synthetic lost CAS ACK');}
   return changed;
  }};
 const make=()=>createIsolatedTypedHistory({config,seedRaw:seed.raw,store,
  verifyHead:async request=>({...request,accepted:request.bindingDigest===seed.bindingDigest&&pinStore.verifyHead(request.head)}),
  verifyAdmission:async request=>({...request,allowed:admissionAllowed&&request.bindingDigest===seed.bindingDigest&&request.scope===scope&&request.owner===owner}),
  verifyCapture:async request=>({...request,allowed:captureAllowed&&pinStore.verifyHead(request.head)}),
  readUnavailableArchive:async request=>{
   archiveCalls++;
   const slot=certified.get(request.head.sequence);
   if(!slot||!captureAllowed||!admissionAllowed||request.bindingDigest!==seed.bindingDigest||request.scope!==scope||request.owner!==owner||!pinStore.verifyHead(request.head))throw Error('archive unconfirmed');
   const proof=await archiveCopies.verify(slot.copyInput);
   if(proof.status!=='verified_fixture_copies'||proof.verifiedCopies<2||proof.applicationAck!==false||!pinStore.verifyHead(request.head)||!captureAllowed||!admissionAllowed)throw Error('archive unconfirmed');
   if(archiveFault==='revoke_capture')captureAllowed=false;
   return {...request,...(archiveFault==='wrong_scope'?{scope:other}:{}),raw:slot.copyInput.certificate.value};
  },verifyWarningArchive:async q=>{
   const slot=certified.get(q.head.sequence);
   const allowed=!!slot&&q.bindingDigest===seed.bindingDigest&&q.scope===scope&&q.owner===owner&&q.purpose==='capture'&&q.rawDigest===sha(slot.copyInput.certificate.value)&&pinStore.verifyHead(q.head)&&captureAllowed&&admissionAllowed;
   if(!allowed)return {...q,allowed:false};
   const p=await archiveCopies.verify(slot.copyInput);
   return {...q,allowed:p.status==='verified_fixture_copies'&&p.verifiedCopies>=2&&p.applicationAck===false&&p.authorityGranted===false&&p.productionEligible===false&&pinStore.verifyHead(q.head)&&captureAllowed&&admissionAllowed};
  }});
 let journalApi=make();
 async function history(expectedCount){
  if(pin.sequence!==String(expectedCount))throw Error('history length mismatch');
  const x=await journalApi.capture(pin);
  return {state:x.data,head:x.head,decisions:x.decisions};
 }
 async function stage(sequence){
  const prior=await history(sequence-1),type=order[sequence-1],time=clockFor(sequence),op=intent(type,time),r=registry(semantic(prior.head),time);
  const expected=r.derive(type,prior.state,op);
  planned={sequence:expected.logicalSequence,decisionDigest:expected.decisionDigest,proof:expected.proof};
  const request={expectedHead:prior.head,type,time,operation:op},beforeAttempts=attempts;
  // Denied admission never dispatches. The first step models a late
  // physical CAS after uncertain response; the second loses ACK after
  // committing. No accepted-head proof yet; application stays unchanged.
  admissionAllowed=false;assert.equal((await journalApi.append(request)).status,'admission_unconfirmed');assert.equal(attempts,beforeAttempts);admissionAllowed=true;
  deferCommit=sequence===1;loseAck=true;
  assert.equal((await journalApi.append(request)).status,'pending_confirmation');
  assert.equal(attempts,beforeAttempts+1);
  if(sequence===1){
   assert.equal(candidatePin,null);assert(lateCommit);
   assert.equal((await journalApi.append(request)).status,'pending_confirmation');assert.equal(attempts,beforeAttempts+1);
   assert.equal(lateCommit(),true);lateCommit=null;
  }
  assert(candidatePin);
  assert.equal((await journalApi.append(request)).status,'pending_confirmation');assert.equal(attempts,beforeAttempts+1);
  await assert.rejects(journalApi.capture(candidatePin),/head_unconfirmed/);
  // The synthetic local pin advances only after native exact votes.
  // The previous independently retained pin is NOT a vote.
  const predecessor=pinStore.read();
  const slot=voterFixture(predecessor);certified.set(String(sequence),slot);
  const copyInput={before:predecessor.raw,after:raw(),certificate:{synthetic:true}};
  const initialCopyCalls=copyDomains.map(d=>replicas[d].calls());
  assert.equal((await archiveCopies.replicate(copyInput)).status,'protected');
  assert.deepEqual(copyDomains.map(d=>replicas[d].calls()),initialCopyCalls);
  assert.equal(pinStore.verifyHead(candidatePin),false);
  slot.holders.Cloudflare.loseNextAck('accept');slot.holders.Turso.offline(true);
  const proof=await slot.make().propose(raw(),'1');
  assert.equal(proof.status,'decided_fixture');assert.equal(proof.value,raw());assert.equal(proof.applicationAck,false);
  slot.reopen();assert.equal(await slot.make().verifyTypedCertificate(proof),true);
  copyInput.certificate=proof;slot.copyInput=copyInput;
  // A well-shaped counterfeit with the right predecessor and digest
  // linkage previously received a durable HMAC; it is not decryptable.
  const bad=JSON.parse(proof.value);bad.entries.at(-1).cipher='not authenticated ciphertext';
  assert.throws(()=>pinStore.accept(predecessor.raw,JSON.stringify(bad)),/accepted history unconfirmed/);
  assert.deepEqual(pinStore.read(),predecessor,'malformed candidate must not advance receipt floor');
  assert.equal(pinStore.accept(predecessor.raw,proof.value),true);
  const acceptedPin=pinStore.read();
  assert.equal(pinStore.accept(predecessor.raw,raw()),false,'same predecessor cannot accept twice');
  // Simulate a lost caller ACK and reopen the separate file using the last
  // independently retained floor; the exact next receipt can be observed.
  pinDb.close();pinDb=new DatabaseSync(pinPath);
  pinStore=makePin(false,pinFloor(predecessor));
  assert(pinStore.verifyHead(candidatePin,acceptedPin.receipt));
  assert.equal(pinStore.read().raw,raw());pin=pinStore.read().head;candidatePin=null;
  if(sequence===1){replicas.Cloudflare.offline(true);replicas.Supabase.loseAck();}
  const stored=await archiveCopies.replicate(copyInput);
  assert.equal(stored.status,'verified_fixture_copies');assert.equal(stored.applicationAck,false);
  assert.equal(stored.verifiedCopies,sequence===1?2:3);
  if(sequence===1){
   assert.deepEqual(copyDomains.map(d=>replicas[d].calls()),[0,1,1]);
   replicas.Supabase.reopen();replicas.Turso.reopen();archiveCopies=archive();
   assert.equal((await archiveCopies.verify(copyInput)).verifiedCopies,2);
   replicas.Supabase.offline(true);
   assert.equal((await archiveCopies.verify(copyInput)).status,'protected');
   replicas.Cloudflare.offline(false);replicas.Supabase.offline(false);
   assert.equal((await archiveCopies.replicate(copyInput)).verifiedCopies,3);
   assert.deepEqual(copyDomains.map(d=>replicas[d].calls()),[1,1,1],'only exact stale predecessor is copied');
   replicas.Cloudflare.malform(true);
   assert.equal((await archiveCopies.verify(copyInput)).reason,'copy_conflict');
   assert.equal((await archiveCopies.replicate(copyInput)).reason,'copy_conflict');
   assert.deepEqual(copyDomains.map(d=>replicas[d].calls()),[1,1,1]);
   replicas.Cloudflare.malform(false);

  }
  certificateEnabled=false;
  assert.equal((await archiveCopies.verify(copyInput)).reason,'certificate_unconfirmed');
  certificateEnabled=true;

  const accepted=await journalApi.append(request);
  assert.equal(accepted.status,'decided_fixture');assert.equal(accepted.applicationAck,false);assert.equal(attempts,beforeAttempts+1);
  assert.deepEqual(accepted.head,pin);
  captureAllowed=false;await assert.rejects(journalApi.capture(pin),/admission_unconfirmed/);captureAllowed=true;
  const h=await history(sequence);
  assert.deepEqual(h.decisions.at(-1),expected);
  if(sequence===1){
   const conflictType=order[1],conflictTime=clockFor(2),o=intent(conflictType,conflictTime);
   // A cross-type ID collision is refused even before candidate dispatch.
   const oldCount=attempts;
   assert.equal((await journalApi.append({expectedHead:pin,type:conflictType,time:conflictTime,operation:{...o,operationId:op.operationId}})).status,'conflict');
   assert.equal(attempts,oldCount);
  }
  return h.decisions.at(-1);
 }
 async function materialize(sequence,{failReceipt=false,wrongCursor=false,loseNativeAck=false,revokeBeforeFence=false}={}){
  // Only current staged tail is allowed; older operation is historical
  // evidence, not generic replay. Refuse before invoking source.
  if(pin.sequence!==String(sequence))throw Error('history length mismatch');
  const slot=certified.get(String(sequence));
  const evidence=async()=>{
   const result=await archiveCopies.verify(slot.copyInput);
   return result.status==='verified_fixture_copies'&&result.verifiedCopies>=2&&result.applicationAck===false&&result.authorityGranted===false&&result.productionEligible===false&&pinStore.verifyHead(pin)&&pinStore.read().raw===slot.copyInput.certificate.value&&admissionAllowed&&captureAllowed;
  };
  if(!await evidence())throw Error('materialization proof unconfirmed');
  // Read only the exact accepted ciphertext from current native votes and
  // archives. No candidate generation or mutation of the journal is allowed.
  const chosen=slot.copyInput.certificate.value,warningTail=order[sequence-1]==='cloud-warning-enable';
  let materializeArchiveReads=0;
  const reader=createIsolatedTypedHistory({config,seedRaw:seed.raw,store:{transport:isolatedTypedHistoryContract,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,productionEligible:false,
    read:async()=>{if(warningTail)throw Object.assign(Error('isolated original unavailable'),{code:'JOURNAL_TRANSPORT_UNAVAILABLE'});return chosen;},cas:async()=>{throw Error('read-only certified capture');}},
   verifyHead:async req=>({...req,accepted:eq(req.head,pin)&&await evidence()}),
   verifyAdmission:async req=>({...req,allowed:false}),verifyCapture:async req=>({...req,allowed:captureAllowed&&eq(req.head,pin)&&admissionAllowed}),
   readUnavailableArchive:async q=>{if(!warningTail||q.scope!==scope||q.owner!==owner||q.bindingDigest!==seed.bindingDigest||q.purpose!=='capture'||!eq(q.head,pin)||!await evidence())throw Error('materialization proof unconfirmed');materializeArchiveReads++;return {...q,raw:chosen};},
   verifyWarningArchive:async q=>({...q,allowed:warningTail&&q.scope===scope&&q.owner===owner&&q.bindingDigest===seed.bindingDigest&&q.purpose==='capture'&&q.rawDigest===sha(chosen)&&eq(q.head,pin)&&await evidence()})});
  const h=await reader.capture(pin),d=h.decisions.at(-1),pre=sequence===1?head.proof:h.decisions.at(-2).proof;
  assert.equal(materializeArchiveReads,warningTail?2:0,'only warning-tail uses two independent archive reads');
  assert.equal(d.operation.scope,scope);assert.equal(d.operation.owner,owner);assert.equal(d.operation.digest,intent(order[sequence-1],clockFor(sequence)).digest);
  assert.deepEqual(h.head,slot.copyInput.certificate.certificate.head);
  const nativeTime=clockFor(sequence),receipt=statements('postgres',receiptTable).read({name:d.effect.receipt.name});
  const fence=async fn=>{const committed=await src(async q=>{
   const before=await postgres.guard(q);
   if(revokeBeforeFence)captureAllowed=false;
   if(!await evidence())throw Error('fixture authorization withdrawn');
   if(before.epoch!==1||before.phase!=='active')throw Error('fixture fenced');
   const initial=await snapshot(q),[previous]=await q(receipt.sql,receipt.params);
   if(previous){
    if(!eq(canonicalRow(receiptTable,previous),d.effect.receipt)||initial.digest!==d.proof.digest||before.revision!==d.proof.cursor)throw Error('receipt conflict');
    const actual=await fn(q,true),after=await postgres.guard(q);
    if(!eq(before,after)||(await snapshot(q)).digest!==d.proof.digest)throw Error('duplicate mutation');
    assert.deepEqual(actual,d.effect.result);return 'duplicate_fixture';
   }
   if(before.revision!==pre.cursor||initial.digest!==pre.digest)throw Error('base mismatch');
   await q("SELECT set_config('ytmr.writer_epoch','1',true)");
   await q("SELECT set_config('ytmr.fixture_clock_ms',$1,true)",[String(nativeTime)]);
   await q('SET LOCAL search_path=public,pg_catalog');
   const [clock]=await q('SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint::text AS ms');
   assert.equal(clock.ms,String(nativeTime),'actual local deterministic DB clock was selected');
   const actual=await fn((sql,p)=>{
    if(failReceipt&&sql.startsWith('INSERT INTO ytmr_private_config_v1'))throw Error('injected receipt failure');
    return q(sql,p);
   },false);
   assert.deepEqual(actual,d.effect.result);
   const after=await postgres.guard(q),state=await snapshot(q);
   if(after.revision!==(wrongCursor?String(BigInt(d.proof.cursor)-1n):d.proof.cursor)||state.digest!==d.proof.digest)throw Error('full state mismatch');
   assert.deepEqual(state.rows.get(receiptTable).get(JSON.stringify({name:d.effect.receipt.name})).value,d.effect.receipt);
   return 'applied_fixture';
  });
   if(loseNativeAck)throw Error('lost native commit ACK');return committed;
  };
  if(d.type==='layout-update'){
   const api=receipts.layoutReceipts({fenced:fn=>fence(q=>fn(q)),read:(sql,p)=>src(q=>q(sql,p)),authorizeLocked:async(q,p)=>{
    const x=await postgres.guard(q);return p.scope===scope&&p.owner===owner&&x.epoch===1&&x.phase==='active';
   }});
   return api.applyLayoutOnce(d.operation);
  }
  assert.ok(['alert-mark-read','cloud-warning-enable'].includes(d.type),'only exact typed preference effects');
  return fence(async(q,duplicate)=>{
   if(duplicate)return d.effect.result;
   await operations.operations('Neon',batch(q)).setOpsPreferences(scope,d.effect.after.data);
   await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
   return d.effect.result;
  });
 }
 for(let sequence=1;sequence<=2;sequence++){
  const before=await src(snapshot),guard=await src(q=>postgres.guard(q));
  const decision=await stage(sequence),receiptKey=JSON.stringify({name:decision.effect.receipt.name});
  assert.equal(before.rows.get(receiptTable).has(receiptKey),false);
  assert.equal((await src(snapshot)).rows.get(receiptTable).has(receiptKey),false);
  assert.equal((await src(snapshot)).digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  assert.equal(decision.logicalSequence,String(sequence));
  assert.equal(decision.nativeCursor.before,guard.revision);
  assert.equal(BigInt(decision.nativeCursor.after)-BigInt(guard.revision),decision.type==='layout-update'?2n:3n);
  const slot=certified.get(String(sequence)),beforeDenied=sourceCalls;
  slot.holders.Cloudflare.offline(true);slot.holders.Supabase.offline(true);
  await assert.rejects(materialize(sequence),/materialization proof unconfirmed/);assert.equal(sourceCalls,beforeDenied);
  slot.holders.Cloudflare.offline(false);slot.holders.Supabase.offline(false);
  replicas.Cloudflare.offline(true);replicas.Supabase.offline(true);
  await assert.rejects(materialize(sequence),/materialization proof unconfirmed/);assert.equal(sourceCalls,beforeDenied);
  replicas.Cloudflare.offline(false);replicas.Supabase.offline(false);
  admissionAllowed=false;await assert.rejects(materialize(sequence),/materialization proof unconfirmed/);assert.equal(sourceCalls,beforeDenied);admissionAllowed=true;
  captureAllowed=false;await assert.rejects(materialize(sequence),/materialization proof unconfirmed/);assert.equal(sourceCalls,beforeDenied);captureAllowed=true;
  try{await assert.rejects(materialize(sequence,{revokeBeforeFence:true}),/fixture authorization withdrawn/);}finally{captureAllowed=true;}
  assert.equal((await src(snapshot)).digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  await assert.rejects(materialize(sequence,{failReceipt:true}),/receipt failure/);
  const failedReceipt=await src(snapshot);assert.equal(failedReceipt.rows.get(receiptTable).has(receiptKey),false);assert.equal(failedReceipt.digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  await assert.rejects(materialize(sequence,{wrongCursor:true}),/full state mismatch/);
  const failedCursor=await src(snapshot);assert.equal(failedCursor.rows.get(receiptTable).has(receiptKey),false);assert.equal(failedCursor.digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  await assert.rejects(materialize(sequence,{loseNativeAck:true}),/lost native commit ACK/);
  // Native source actually closes/reopens from its own persistent directory;
  // both voting and independent copy stores reopen without reseeding.
  await pg.close();pg=new PGlite(pgDir);slot.reopen();
  for(const domain of copyDomains)replicas[domain].reopen();archiveCopies=archive();
  const committedBeforeRetry=await src(q=>postgres.guard(q));
  assert.equal(committedBeforeRetry.revision,decision.proof.cursor);
  const beforeDuplicate=sourceCalls;admissionAllowed=false;
  await assert.rejects(materialize(sequence),/materialization proof unconfirmed/);assert.equal(sourceCalls,beforeDuplicate);admissionAllowed=true;
  assert.equal(await materialize(sequence),'duplicate_fixture');
  assert.deepEqual(await src(q=>postgres.guard(q)),committedBeforeRetry);
  const after=await src(snapshot),afterGuard=await src(q=>postgres.guard(q));
  assert.deepEqual(after.rows.get(receiptTable).get(receiptKey).value,decision.effect.receipt);
  assert.equal(after.digest,decision.proof.digest);assert.equal(afterGuard.revision,decision.proof.cursor);
 }
 const final=await history(2);
 assert.equal(BigInt(final.head.proof.cursor)-BigInt(g.revision),5n);assert.equal(final.head.sequence,'2');
 assert.equal(final.state.rows.get(receiptTable).size,2);
 for(const d of final.decisions)assert.deepEqual(final.state.rows.get(receiptTable).get(JSON.stringify({name:d.effect.receipt.name})).value,d.effect.receipt);
 assert.deepEqual(final.state.rows.get(layoutTable).get(JSON.stringify({room:other})).value,otherLayout);
 assert.deepEqual(final.state.rows.get(prefsTable).get(JSON.stringify({scope:other})).value,otherPrefs);
 const initial=JSON.parse(initialPrefs.data);
 const expectedPrefs=order.includes('cloud-warning-enable')?{...initial,cloud:{...initial.cloud,quota:true}}:{...initial,readAt:intent('alert-mark-read',clockFor(order.indexOf('alert-mark-read')+1)).readAt};
 assert.deepEqual(JSON.parse(final.state.rows.get(prefsTable).get(JSON.stringify({scope})).value.data),expectedPrefs);
 const beforeOld=sourceCalls;await assert.rejects(materialize(1),/history length mismatch/);assert.equal(sourceCalls,beforeOld);
 // Explicit final trusted synthetic pin retained independently of source and
 // of the mutable test journal. No assertion of real hosted authority.
 const pinned=JSON.parse(JSON.stringify(final.head));
 online=false;const atOffline=sourceCalls;
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of [...migration(schemaVersion,'turso'),...checkpoint.provision()])db.exec(m.sql);
 const runAtomic=async list=>{db.exec('BEGIN IMMEDIATE');try{const result=list.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
 const target=recovery.createSqliteRecoveryTarget({provider:'turso',runAtomic,authorize:i=>i.provider==='turso'&&i.eligible===false}).target;
 async function archived(){
  const x=await history(2);if(!eq(x.head,pinned))throw Error('final pin changed');
  if((await archiveCopies.verify(certified.get('2').copyInput)).status!=='verified_fixture_copies')throw Error('archive unconfirmed');
  return {proof:x.head.proof,data:x.state};
 }
 const options={capture:async()=>archived(),confirm:async p=>sameProof(p,(await archived()).proof),target,authorizeTarget:i=>i.provider==='turso'&&i.eligible===false,budget:()=>true};
 const prior=await checkpoint.inspect(target),priorDigest=(await checkpoint.inventory(target)).digest;
 const finalRaw=raw();
 const trusted=pinStore.read();
 assert.equal(trusted.raw,finalRaw);
 const latestRow=pinDb.prepare('SELECT * FROM fixture_accepted_head WHERE seq=2').get();
 pinDb.prepare('UPDATE fixture_accepted_head SET receipt=? WHERE seq=2').run('0'.repeat(64));
 assert.throws(()=>pinStore.read(),/accepted history unconfirmed/);
 pinDb.prepare('UPDATE fixture_accepted_head SET receipt=? WHERE seq=2').run(latestRow.receipt);
 pinDb.prepare('DELETE FROM fixture_accepted_head WHERE seq=2').run();
 assert.throws(()=>pinStore.read(),/accepted history unconfirmed/);
 pinDb.close();pinDb=new DatabaseSync(pinPath);
 assert.throws(()=>makePin(false,pinFloor(trusted)),/accepted history unconfirmed/);
 assert.throws(()=>makePin(),/accepted history unconfirmed/);
 pinDb.prepare('INSERT INTO fixture_accepted_head VALUES(?,?,?,?)').run(latestRow.seq,latestRow.raw,latestRow.previous,latestRow.receipt);
 pinStore=makePin(false,pinFloor(trusted));assert(pinStore.verifyHead(trusted.head,trusted.receipt));
 assert.equal(pinStore.read().raw,finalRaw);

 // A coherent older prefix is rollback, not a safe current history.
 journal.prepare('UPDATE slot SET raw=? WHERE id=1').run(seed.raw);
 await assert.rejects(recovery.recoverPortable(options),/history_conflict/);
 const beforePoison=archiveCalls;journalFailure='JOURNAL_TRANSPORT_UNAVAILABLE';
 await assert.rejects(recovery.recoverPortable(options),/history_conflict/);assert.equal(archiveCalls,beforePoison);journalFailure=null;
 assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 journal.prepare('UPDATE slot SET raw=? WHERE id=1').run(finalRaw);
 await assert.rejects(history(2),/history_conflict/); // sticky observed rollback
 journalApi=make(); // new fixture instance needs exact immutable seed + accepted pin
 const modified=JSON.parse(finalRaw),first=modified.entries[0];
 const altered=Buffer.from(first.cipher,'base64');altered[altered.length-1]^=1;first.cipher=altered.toString('base64');
 journal.prepare('UPDATE slot SET raw=? WHERE id=1').run(JSON.stringify(modified));
 await assert.rejects(recovery.recoverPortable(options),/history_conflict/);assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 journal.prepare('UPDATE slot SET raw=? WHERE id=1').run(finalRaw);
 await assert.rejects(history(2),/history_conflict/);
 journalApi=make();
 await assert.rejects(recovery.recoverPortable({...options,capture:async()=>{const x=await archived();return {...x,proof:{...x.proof,cursor:pinned.sequence}};}}),/Seal changed/);
 assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 // A generic error cannot be silently converted into a certified read.
 journalFailure='GENERIC_FAILURE';const beforeFallback=archiveCalls;
 await assert.rejects(recovery.recoverPortable(options),/fixture journal read unavailable/);assert.equal(archiveCalls,beforeFallback);
 journalFailure='deadline';await assert.rejects(recovery.recoverPortable(options),/fixture journal read unavailable/);assert.equal(archiveCalls,beforeFallback);
 journalFailure='JOURNAL_TRANSPORT_UNAVAILABLE';
 await assert.rejects(journalApi.capture(head),/head_unconfirmed/);assert.equal(archiveCalls,beforeFallback);
 // No capture/read permission, missing voter quorum, or missing verified
 // copies each denies recovery and leaves the shadow entirely untouched.
 captureAllowed=false;await assert.rejects(recovery.recoverPortable(options),/admission_unconfirmed/);assert.equal(archiveCalls,beforeFallback);captureAllowed=true;
 const slot=certified.get('2');slot.holders.Cloudflare.offline(true);slot.holders.Supabase.offline(true);
 await assert.rejects(recovery.recoverPortable(options),/archive unconfirmed/);
 slot.holders.Cloudflare.offline(false);slot.holders.Supabase.offline(false);
 replicas.Cloudflare.offline(true);replicas.Supabase.offline(true);
 await assert.rejects(recovery.recoverPortable(options),/archive unconfirmed/);
 replicas.Cloudflare.offline(false);replicas.Supabase.offline(false);
 replicas.Turso.malform(true);await assert.rejects(recovery.recoverPortable(options),/archive unconfirmed/);replicas.Turso.malform(false);
 admissionAllowed=false;await assert.rejects(recovery.recoverPortable(options),/archive unconfirmed/);admissionAllowed=true;
 archiveFault='wrong_scope';await assert.rejects(recovery.recoverPortable(options),/archive_unconfirmed/);archiveFault=null;
 archiveFault='revoke_capture';await assert.rejects(recovery.recoverPortable(options),/admission_unconfirmed/);captureAllowed=true;archiveFault=null;
 assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 const beforeRecovery=archiveCalls,priorAttempts=attempts,copyWrites=copyDomains.map(d=>replicas[d].calls());
 const unappended=await journalApi.append({expectedHead:pinned,type:order[1],time:clockFor(2),operation:intent(order[1],clockFor(2))});
 assert.equal(unappended.applicationAck,false);assert.equal(archiveCalls,beforeRecovery);assert.equal(attempts,priorAttempts);
 const recovered=await recovery.recoverPortable(options);
 assert(archiveCalls>beforeRecovery);assert.equal(attempts,priorAttempts);assert.deepEqual(copyDomains.map(d=>replicas[d].calls()),copyWrites);
 assert.equal(recovered.eligible,false);assert.equal(recovered.tables,18);assert.equal(recovered.digest,pinned.proof.digest);
 const all=await checkpoint.inventory(target);assert.equal(all.digest,pinned.proof.digest);assert.deepEqual(all.rows,final.state.rows);
 assert.equal((await recovery.recoverPortable(options)).batches,0);assert.equal(sourceCalls,atOffline);
 // A returning stale primary journal is corruption, not an invitation to
 // select a second data source. Sticky rejection remains after it fails.
 journalFailure=null;journal.prepare('UPDATE slot SET raw=? WHERE id=1').run(seed.raw);
 const afterRecovery=archiveCalls;await assert.rejects(history(2),/history_conflict/);
 journalFailure='JOURNAL_TRANSPORT_UNAVAILABLE';await assert.rejects(history(2),/history_conflict/);assert.equal(archiveCalls,afterRecovery);
 assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='ytmr_portable_writer_guard_v1'").get().n,0);
});
}



test('existing prospective terminal namespaces consume the same UUID without expanding typed admission',()=>{
 const names=Object.keys(portable.schemas).sort();
 const makeBase=(prefix,operationId=warningId)=>{
  const rows=new Map(names.map(name=>[name,new Map()]));
  const add=(name,value)=>{const r=canonicalRow(name,value),k=JSON.stringify(Object.fromEntries(portable.schemas[name].keys.map(key=>[key,r[key]])));rows.get(name).set(k,{value:r,digest:sha(JSON.stringify(r))});};
  add(prefsTable,initialPrefs);
  if(prefix)add(receiptTable,{name:prefix+operationId,data:'{}'});
  const digests=Object.fromEntries(names.map(name=>[name,sha(JSON.stringify([...rows.get(name)].map(([id,r])=>[id,r.digest]).sort(([a],[b])=>a<b?-1:a>b?1:0)))]));
  return {rows,digests,digest:sha(JSON.stringify([schemaVersion,digests])),count:prefix?2:1};
 };
 const op=intent('cloud-warning-enable',fixedTime),makeRegistry=base=>registry({sequence:'0',decisionDigest:sha('receipt namespace collision fixture genesis'),proof:{ready:true,epoch:'1',cursor:'10',digest:base.digest,schema:schemaVersion}},fixedTime);
 const assertValid=base=>{const r=makeRegistry(base).derive('cloud-warning-enable',base,op);assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);assert.equal(r.nativeCursor.after,'13');};
 assertValid(makeBase());
 for(const prefix of ['ai-share-revoke-fixture:','listening-youtube-disable-fixture:','ai-schedule-snapshot-fixture:','companion-backup-refresh-fixture:']){
  const base=makeBase(prefix),before=base.digest;
  assert.throws(()=>makeRegistry(base).derive('cloud-warning-enable',base,op),e=>e.code==='operation_id_seen');
  assert.equal(base.digest,before);assert.equal(base.rows.get(receiptTable).size,1);
  assertValid(makeBase(prefix,alertId)); // unrelated UUID remains usable
 }
 const base=makeBase(),r=makeRegistry(base);
 for(const type of ['ai-share-revoke','listening-youtube-disable','ai-schedule-snapshot','companion-backup-refresh'])assert.throws(()=>r.derive(type,base,op),e=>e.code==='unsupported_type');
});
