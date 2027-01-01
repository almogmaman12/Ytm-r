// Disposable local voter/archive/pin/reservation and native PostgreSQL
// fixtures; read-only replay-position inspection, no production grant.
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
import layouts from './phone-layout.js';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
import {createIsolatedTypedHistorySlot,isolatedTypedHistorySeed} from './cloud-typed-effect-history-fixture.mjs';
import {createIsolatedPersistentDecreeAcceptor,createIsolatedSingleDecree,isolatedTypedDecreeBinding} from './cloud-quorum-single-decree-fixture.mjs';
import {createAcceptedHeadReceiptFixture} from './cloud-accepted-head-receipt-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
import {nativeWarningAttemptFixtureMigration,createNativeWarningAttemptFixture} from './cloud-native-warning-attempt-fixture.mjs';
import {nativeLayoutAttemptFixtureMigration,createNativeLayoutAttemptFixture} from './cloud-native-layout-attempt-fixture.mjs';
import {createNativeReplayPositionFixture} from './cloud-native-replay-position-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),other='e'.repeat(64),time=1800000000000,nextTime=time+1000;
const opA='12345678-1234-4234-8234-123456789abc',opB='22345678-1234-4234-8234-123456789abc',
 reserveA='32345678-1234-4234-8234-123456789abc',reserveB='42345678-1234-4234-8234-123456789abc',a='52345678-1234-4234-8234-123456789abc',
 b='62345678-1234-4234-8234-123456789abc',c='72345678-1234-4234-8234-123456789abc';
const domains=['Cloudflare','Supabase','Turso'],voters=domains.map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
const prefsTable='ytmr_ops_prefs_v1',layoutTable='ytmr_phone_layout_v1',receipts='ytmr_private_config_v1',shareTable='ytmr_ai_shares_v1';
const priorRow=canonicalRow(prefsTable,{scope,data:JSON.stringify({readAt:time-1,push:true,documents:false,calendar:true,cloud:{quota:false,provider:true,sync:false,routing:true,backup:false}})});
const foreignRow=canonicalRow(prefsTable,{scope:other,data:'{"privateFuture":9223372036854775807}'});
const unrelatedShare=canonicalRow(shareTable,{id:'1'.repeat(32),room:other,secret_hash:'7'.repeat(64),slot:0,
 config:'{"mode":"document","source":"synthetic-private-document-path"}',history:'[{"content":{"paragraphs":[{"text":"synthetic-private-document-content"}]}}]',synced:String(time-1),
 requests:'0',bytes:'0',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:0,saved_bytes:'0'});
const input=layouts.cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
const clockSql="CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE SQL VOLATILE AS $$ SELECT pg_catalog.to_timestamp(pg_catalog.current_setting('ytmr.fixture_clock_ms')::bigint/1000.0) $$";
const assertOpaque=r=>assert.doesNotMatch(JSON.stringify(r),/privateFuture|9223372036854775807|synthetic-private-document|77777777777777777777777777777777|seedCipher|"entries"|"history"|"data"|"effect"|"layout"/);
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
const purpose='native-replay-position-archive-fixture-v1';
function unpack(data){return {...data,rows:new Map(data.rows.map(([n,r])=>[n,new Map(r)]))};}
test('read-only replay position observes exact native root/A/B and rejects mismatched receipts/guard',async t=>{
 const root=mkdtempSync(join(tmpdir(),'ytmr-native-prefix-')),nativePath=join(root,'pg');
 let pg=new PGlite(nativePath),resDb=null,nativeWrites=0;const pinHandles=[],voteHandles=[],archives={};
 t.after(async()=>{await pg.close();for(const v of voteHandles)v.close();for(const p of pinHandles)p.close();for(const s of Object.values(archives))s.close();resDb?.close();rmSync(root,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(/^(INSERT|UPDATE|DELETE) /i.test(text))nativeWrites++;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 const tx=fn=>ep.transaction(fn),snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await ep.init();await tx(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const [table,row] of [[prefsTable,priorRow],[prefsTable,foreignRow],[shareTable,unrelatedShare]]){const x=statements('postgres',table).upsert(row);await q(x.sql,x.params);}
  await postgres.install(q,await postgres.schemaOf(q));await q(nativeWarningAttemptFixtureMigration);await q(nativeLayoutAttemptFixtureMigration);await q(clockSql);
 });
 const base=await tx(snap),guard=await tx(q=>postgres.guard(q)),typedConfig={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion},firstTime:time,key:Buffer.alloc(32,8),maxEntries:3,maxBytes:128*1024};
 const seed=isolatedTypedHistorySeed(typedConfig,base),slotA=createIsolatedTypedHistorySlot(typedConfig,seed.raw);
 const iA={operationId:opA,scope,owner,expectedDigest:sha(priorRow.data),category:'quota',enabled:true,at:time};
 const operationA={...iA,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(iA))};
 const rawA=slotA.candidate('cloud-warning-enable',time,operationA),headA=slotA.inspect(rawA).head;
 const iB={operationId:opB,scope,owner,expectedVersion:null,layout:input};
 const operationB={...iB,digest:sha('isolated-layout-create-intent-v1\0'+JSON.stringify(iB)),expiresAt:nextTime+60000};
 const slotB=createIsolatedTypedHistorySlot(typedConfig,rawA),rawB=slotB.candidate('layout-create',nextTime,operationB),headB=slotB.inspect(rawB).head;
 function retainedPin(label,byte,steps=[]){
  const path=join(root,label+'.sqlite'),opts={mode:'fixture',key:Buffer.alloc(32,byte),seedRaw:seed.raw,typedConfig};
  let db=new DatabaseSync(path),store=createAcceptedHeadReceiptFixture({...opts,db,initialize:true});
  for(const [before,after] of steps)assert.equal(store.accept(before,after),true);
  const initial=store.read(),floor={sequence:initial.sequence,receipt:initial.receipt};
  const api={initial,floor,verify(head,receipt){return store.verifyHead(head,receipt);},close(){db.close();},
   reopen(){db.close();db=new DatabaseSync(path);store=createAcceptedHeadReceiptFixture({...opts,db,expected:floor});}};
  pinHandles.push(api);return api;
 }
 const pin0=retainedPin('slot0',81);
 function voterSlot(previousRaw,priorHead,prefixPin){
  const directory=mkdtempSync(join(tmpdir(),'ytmr-decree-')),slotConfig={typedConfig,previousRaw,voters},binding=isolatedTypedDecreeBinding(slotConfig),holders={};
  function open(mode){for(const domain of domains)holders[domain]=createIsolatedPersistentDecreeAcceptor({...slotConfig,domain,directory,mode});}
  function shut(){for(const h of Object.values(holders))h.close();}
  open('initialize');
  const proof=()=>prefixPin.verify(priorHead,prefixPin.initial.receipt);
  const api={holders,make:()=>createIsolatedSingleDecree({...slotConfig,acceptors:Object.fromEntries(domains.map(d=>[d,holders[d].adapter()])),
    verifyRetired:async()=>proof()?{identity:binding.identity,previousRaw,membershipDigest:binding.membershipDigest}:{},
    verifyGenesisPin:async()=>proof()?{status:'typed_prefix_pinned_fixture',pinDigest:binding.pinDigest,confirmed:2,required:2,productionEligible:false,authorityGranted:false}:{}}),
   reopen(){shut();open('resume');},close(){shut();rmSync(directory,{recursive:true,force:true});}};
  voteHandles.push(api);return api;
 }
 const vA=voterSlot(seed.raw,seed.head,pin0);vA.holders.Cloudflare.loseNextAck('accept');vA.holders.Turso.offline(true);
 const decreeA=vA.make(),certA=noAck(await decreeA.propose(rawA,'1'));assert.equal(certA.status,'decided_fixture');
 // Independent archives retain A first, then B; an offline provider keeps
 // its known trusted seed floor, never pretending it has caught up.
 for(const [i,domain] of domains.entries()){
  const path=join(root,domain+'.sqlite'),key=Buffer.alloc(32,70+i);let db=new DatabaseSync(path),store,offline=false,lose=false,writes=0;
  const opts={mode:'fixture',key,seedRaw:seed.raw,typedConfig};store=createAcceptedHeadReceiptFixture({...opts,db,initialize:true});
  const floor=()=>{const {sequence,receipt}=store.read();return{sequence,receipt};};
  archives[domain]={domain,identity:sha('archive-prefix-native:'+domain),productionEligible:false,
   read:async()=>{if(offline)throw Error('archive offline');return store.read();},
   accept:async(before,after)=>{if(offline)throw Error('archive offline');writes++;const r=store.accept(before,after);if(lose){lose=false;throw Error('lost copy ACK');}return r;},
   offline:v=>{offline=v;},lose:()=>{lose=true;},writes:()=>writes,floor,
   close:()=>db.close(),reopen(expected){db.close();db=new DatabaseSync(path);store=createAcceptedHeadReceiptFixture({...opts,db,expected});}};
 }
 const copyA=createCertifiedReceiptCopiesFixture({mode:'fixture',stores:archives,verifyCertificate:decreeA.verifyTypedArchiveRequest});
 archives.Turso.offline(true);archives.Cloudflare.lose();
 assert.equal(noAck(await copyA.replicate({before:seed.raw,after:rawA,certificate:certA})).verifiedCopies,2);
 const pinA=retainedPin('slotA',82,[[seed.raw,rawA]]);
 const reg=(head,time)=>createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:{sequence:head.sequence,decisionDigest:head.decisionDigest,proof:head.proof},fixtureTime:time,key:typedConfig.key});
 const decisionA=reg(seed.head,time).derive('cloud-warning-enable',base,operationA);
 assert.equal(decisionA.decisionDigest,headA.decisionDigest);
 const decisionB=reg(headA,nextTime).derive('layout-create',unpack(decisionA.data),operationB);
 assert.equal(decisionB.decisionDigest,headB.decisionDigest);
 function bind(d,pred,reservationId){const common={type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',scope,owner,
  baseCursor:pred.proof.cursor,baseDigest:pred.proof.digest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest};
  return d.type==='cloud-warning-enable'?{...common,category:d.operation.category,at:time}:{...common,fixtureTime:nextTime};}
 const bindingA=bind(decisionA,seed.head,reserveA),bindingB=bind(decisionB,headA,reserveB);
 const rowA={purpose:'archived-native-warning-acceptance-fixture-v1',binding:bindingA,recordDigest:headA.recordDigest,rawDigest:sha(rawA)};
 const rowB={purpose:'archived-native-layout-acceptance-fixture-v1',binding:bindingB,recordDigest:headB.recordDigest,rawDigest:sha(rawB)};
 const resPath=join(root,'reservation.sqlite');resDb=new DatabaseSync(resPath);resDb.exec('CREATE TABLE reservation(op TEXT PRIMARY KEY,record TEXT NOT NULL)');
 // A's immutable reservation is physically retained BEFORE B can decide.
 assert.equal(resDb.prepare('INSERT INTO reservation VALUES(?,?)').run(opA,JSON.stringify(rowA)).changes,1);
 const vB=voterSlot(rawA,headA,pinA);vB.holders.Cloudflare.loseNextAck('accept');vB.holders.Turso.offline(true);
 let decreeB=vB.make();let certB=noAck(await decreeB.propose(rawB,'1'));assert.equal(certB.status,'decided_fixture');
 archives.Cloudflare.lose();const copyB=createCertifiedReceiptCopiesFixture({mode:'fixture',stores:archives,verifyCertificate:decreeB.verifyTypedArchiveRequest});
 assert.equal(noAck(await copyB.replicate({before:rawA,after:rawB,certificate:certB})).verifiedCopies,2);
 const floors=Object.fromEntries(domains.map(d=>[d,archives[d].floor()]));
 const writes=()=>Object.values(archives).reduce((n,s)=>n+s.writes(),0);assert.equal(writes(),4);
 const pinB=retainedPin('current',83,[[seed.raw,rawA],[rawA,rawB]]);
 assert.equal(resDb.prepare('INSERT INTO reservation VALUES(?,?)').run(opB,JSON.stringify(rowB)).changes,1);
 function reopenProofs(){pin0.reopen();pinA.reopen();pinB.reopen();vA.reopen();vB.reopen();decreeB=vB.make();
  for(const d of domains)archives[d].reopen(floors[d]);resDb.close();resDb=new DatabaseSync(resPath);}
 // Process restarts BEFORE any native effect. Both accepted A/B are durable,
 // while the native guard still describes the seed (the crash gap).
 await pg.close();pg=new PGlite(nativePath);reopenProofs();
 let captureAllowed=true,pinAllowed=true,resAllowed=true,planAllowed=true,stalePlan=false,withdrawAfter=false,mismatchedPin=false;
 const challenges=[],nonces=new Set();
 const opts=(id,reservationId)=>({mode:'fixture',typedConfig,seedRaw:seed.raw,before:rawA,after:rawB,certificate:certB,decree:decreeB,stores:archives,
  retainedHead:headB,retainedReceipt:pinB.initial.receipt,targetOperationId:id,reservationId,
  verifyRetainedHead:async q=>{assertOpaque(q);return {...q,...(mismatchedPin?{head:{...q.head,sequence:'3'}}:{}),verified:pinAllowed&&q.purpose===purpose&&q.targetOperationId===id&&pinB.verify(q.head,q.receipt)};},
  verifyCapture:async q=>{assertOpaque(q);return {...q,allowed:captureAllowed&&q.purpose===purpose&&q.operationId===id&&q.scope===scope&&q.owner===owner&&q.phase==='capture-only'};},
  readReservation:async q=>{assertOpaque(q);const row=resDb.prepare('SELECT record FROM reservation WHERE op=?').get(q.binding.operationId);return {...q,claimed:resAllowed&&!!row&&row.record===JSON.stringify(q)};}
 });
 const make=(id,reservation)=>createNativeReplayPositionFixture(opts(id,reservation));
 let inspectorA=make(opA,reserveA),inspectorB=make(opB,reserveB);
 function planAdmission(binding){return async q=>{
  assertOpaque(q);assert.equal(q.purpose,'native-replay-position-read-fixture-v1');
  assert.match(q.nonce,/^[a-f0-9]{64}$/);assert.equal(nonces.has(q.nonce),false);nonces.add(q.nonce);challenges.push(q);
  if(stalePlan)return {...challenges[0],allowed:true};
  if(withdrawAfter&&q.phase==='before')resAllowed=false;
  return {...q,allowed:planAllowed&&eq(q.binding,binding)&&eq(q.currentHead,headB)};
 };}
 async function inspect(inspector,binding,transaction=tx){
  const n=nativeWrites,r=noAck(await inspector.inspectPosition({mode:'fixture',transaction,verifyPlanAdmission:planAdmission(binding)}));
  assert.equal(nativeWrites,n,'position inspection did not issue any INSERT/UPDATE/DELETE');
  assertOpaque(r);assert.equal(Object.hasOwn(r,'decision'),false);assert.equal(Object.hasOwn(r,'operationId'),false);return r;
 }
 function expected(r,relation,native,target,next,proof){
  assert.deepEqual(r,{status:'verified_fixture_replay_position',relation,nativeSequence:String(native),targetSequence:String(target),acceptedSequence:'2',
   nextSequence:next===null?null:String(next),nativeProof:{epoch:'1',cursor:proof.cursor,digest:proof.digest,schema:schemaVersion},
   applicationAck:false,authorityGranted:false,productionEligible:false});
 }
 assert.throws(()=>createNativeReplayPositionFixture({...opts(opA,reserveA),mode:'hosted'}));
 assert.throws(()=>createNativeReplayPositionFixture({...opts(opA,reserveA),after:rawA}));
 const forged=JSON.parse(rawB);forged.entries[0].cipher='AAAA';assert.throws(()=>createNativeReplayPositionFixture({...opts(opA,reserveA),after:JSON.stringify(forged)}));
 assert.deepEqual(Object.keys(inspectorA).sort(),['applicationAck','authorityGranted','inspectPosition','productionEligible']);
 expected(await inspect(inspectorA,bindingA),'is_next',0,1,1,seed.head.proof);
 expected(await inspect(inspectorB,bindingB),'blocked_by_prior',0,2,1,seed.head.proof);
 assert.equal((await inspect(make(opA,'82345678-1234-4234-8234-123456789abc'),bindingA)).status,'protected');
 for(const fault of ['capture','pin','reservation','plan','stale','withdraw','archive']){
  if(fault==='capture')captureAllowed=false;if(fault==='pin')pinAllowed=false;if(fault==='reservation')resAllowed=false;
  if(fault==='plan')planAllowed=false;if(fault==='stale')stalePlan=true;if(fault==='withdraw')withdrawAfter=true;if(fault==='archive')archives.Cloudflare.offline(true);
  assert.equal((await inspect(inspectorA,bindingA)).status,'protected');
  captureAllowed=pinAllowed=resAllowed=planAllowed=true;stalePlan=withdrawAfter=false;archives.Cloudflare.offline(false);
 }
 // An accepted later receipt cannot masquerade as a native replay prefix.
 // Inject only in a disposable transaction which deliberately rolls back.
 await assert.rejects(tx(async q=>{
  await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',[decisionB.effect.receipt.name,decisionB.effect.receipt.data]);
  assert.equal((await inspect(inspectorB,bindingB,fn=>fn(q))).status,'protected');
  throw Error('synthetic rollback');
 }),/synthetic rollback/);
 assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);
 // A supplier is one correlated failure domain, not one vote per service.
 // Model Cloudflare's voter AND archive going offline together. The
 // original two-voter/copy certificate cannot prove recovery on Supabase
 // alone while the PostgreSQL native inventory is still the seed.
 function logicalDomainOffline(domain,value){
  vB.holders[domain].offline(value);archives[domain].offline(value);
 }
 logicalDomainOffline('Cloudflare',true);
 const originalWrites=writes();
 assert.equal((await inspect(inspectorB,bindingB)).status,'protected');
 assert.equal(writes(),originalWrites);
 logicalDomainOffline('Cloudflare',false);
 // Independently warm the third archive as *fixture setup only*, with
 // an exact separately verified predecessor certificate. The other
 // archives have B and cannot be overwritten with old A. This is not
 // an automated repair or an application ACK.
 assert.equal(await vA.make().verifyTypedCertificate(certA),true);
 archives.Turso.offline(false);
 assert.equal(await archives.Turso.accept(seed.raw,rawA),true);
 const catchupCopies=createCertifiedReceiptCopiesFixture({mode:'fixture',stores:archives,verifyCertificate:decreeB.verifyTypedArchiveRequest});
 assert.equal(noAck(await catchupCopies.replicate({before:rawA,after:rawB,certificate:certB})).verifiedCopies,3);
 const warmedWrites=writes();assert.equal(warmedWrites,originalWrites+2);
 floors.Turso=archives.Turso.floor(); // preserve newly verified exact floor on process restart
 // Matching archives alone cannot replace the missing exact voter.
 logicalDomainOffline('Cloudflare',true);
 assert.equal((await inspect(inspectorB,bindingB)).status,'protected');
 logicalDomainOffline('Cloudflare',false);
 // A separate synthetic *write* phase obtains a new same-value ballot
 // with exact current acceptance from all three logical stores; previous
 // read-only observations do not grant this or perform any mutation.
 const originalCertificate=certB;
 certB=noAck(await decreeB.propose(rawB,'2'));assert.equal(certB.status,'decided_fixture');
 assert.equal(certB.value,originalCertificate.value);assert.equal(certB.ballot.round,'2');
 assert.deepEqual([...certB.accepted].sort(),[...domains].sort());
 assert.equal(await decreeB.verifyTypedCertificate(originalCertificate),false);
 const acceptedVoters=Object.fromEntries(await Promise.all(domains.map(async d=>[d,await vB.holders[d].adapter().read()])));
 inspectorA=make(opA,reserveA);inspectorB=make(opB,reserveB);
 logicalDomainOffline('Cloudflare',true);
 expected(await inspect(inspectorB,bindingB),'blocked_by_prior',0,2,1,seed.head.proof);
 expected(await inspect(inspectorA,bindingA),'is_next',0,1,1,seed.head.proof);
 // Supabase and Turso are separate logical stores but correlated in
 // the same corporate supplier group; exact readbacks establish only
 // this fixture's read-only observation, never new supplier-independent
 // authority. Lose Turso first, then its whole group including Supabase.
 // If the retained pin or immutable reservation is itself in the failed domain,
 // lose that prerequisite too: correlated storage is no substitute for
 // independent trusted evidence even with two other current copies.
 logicalDomainOffline('Turso',true);
 assert.equal((await inspect(inspectorB,bindingB)).status,'protected');
 logicalDomainOffline('Supabase',true);
 assert.equal((await inspect(inspectorB,bindingB)).status,'protected');
 logicalDomainOffline('Supabase',false);logicalDomainOffline('Turso',false);
 pinAllowed=false;assert.equal((await inspect(inspectorB,bindingB)).status,'protected');pinAllowed=true;
 resAllowed=false;assert.equal((await inspect(inspectorB,bindingB)).status,'protected');resAllowed=true;
 mismatchedPin=true;assert.equal((await inspect(inspectorA,bindingA)).status,'protected');mismatchedPin=false;
 planAllowed=false;assert.equal((await inspect(inspectorA,bindingA)).status,'protected');planAllowed=true;
 expected(await inspect(inspectorB,bindingB),'blocked_by_prior',0,2,1,seed.head.proof);
 logicalDomainOffline('Cloudflare',false);
 assert.equal(writes(),warmedWrites);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);
 assert.equal((await tx(snap)).digest,base.digest);
 // Existing isolated native wrappers materialize the independently
 // accepted synthetic A/B effects; the inspector exposes no write API.
 // The setup verifier reads current cert/copies, retained current B and
 // original reservation on every phase, with separate synthetic admission.
 function native(d,binding,reservationRow){
  const create=d.type==='cloud-warning-enable'?createNativeWarningAttemptFixture:createNativeLayoutAttemptFixture;
  const currentCopies=createCertifiedReceiptCopiesFixture({mode:'fixture',stores:archives,verifyCertificate:decreeB.verifyTypedArchiveRequest});
  return create({mode:'fixture',transaction:tx,decision:d,reservationId:binding.reservationId,baseDigest:binding.baseDigest,
   verifyAccepted:async q=>{
    const current=await currentCopies.verify({before:rawA,after:rawB,certificate:certB});
    return {binding:q,verified:eq(q,binding)&&current.status==='verified_fixture_copies'&&current.verifiedCopies>=2&&pinB.verify(headB,pinB.initial.receipt)&&
      resDb.prepare('SELECT record FROM reservation WHERE op=?').get(binding.operationId)?.record===JSON.stringify(reservationRow)};
   },verifyAdmission:async q=>({...q,allowed:eq(q.binding,binding)})});
 }
 const configA=native(decisionA,bindingA,rowA);assert.equal(noAck(await configA.claim(null,a)).status,'claimed_fixture');
 await configA.materialize(a); // deliberately discard native ACK
 await pg.close();pg=new PGlite(nativePath);reopenProofs();inspectorA=make(opA,reserveA);inspectorB=make(opB,reserveB);
 expected(await inspect(inspectorA,bindingA),'present_in_native_prefix',1,1,2,decisionA.proof);
 expected(await inspect(inspectorB,bindingB),'is_next',1,2,2,decisionA.proof);
 logicalDomainOffline('Cloudflare',true);
 expected(await inspect(inspectorB,bindingB),'is_next',1,2,2,decisionA.proof);
 logicalDomainOffline('Cloudflare',false);
 assert.equal(noAck(await native(decisionA,bindingA,rowA).read()).status,'committed_fixture');
 const configB=native(decisionB,bindingB,rowB);assert.equal(noAck(await configB.claim(null,c)).status,'claimed_fixture');
 await configB.materialize(c); // separately discard native ACK
 await pg.close();pg=new PGlite(nativePath);reopenProofs();inspectorA=make(opA,reserveA);inspectorB=make(opB,reserveB);
 expected(await inspect(inspectorA,bindingA),'caught_up',2,1,null,decisionB.proof);
 expected(await inspect(inspectorB,bindingB),'caught_up',2,2,null,decisionB.proof);
 const final=await tx(snap),nativeGuard=await tx(q=>postgres.guard(q));assert.equal(final.digest,decisionB.proof.digest);assert.equal(final.rows.get(receipts).size,2);
 assert.deepEqual(final.rows.get(shareTable).get(JSON.stringify({id:unrelatedShare.id})).value,unrelatedShare);
 // Exact earlier receipt tamper and unverified higher native cursor both
 // deny even with valid archive certificate, target reservation and grant.
 for(const fault of ['receipt','cursor'])await assert.rejects(tx(async q=>{
  if(fault==='receipt'){await q("SELECT set_config('ytmr.writer_epoch','1',true)");await q('UPDATE ytmr_private_config_v1 SET data=$2::jsonb WHERE name=$1',[decisionA.effect.receipt.name,'{}']);}
  else await q('UPDATE ytmr_writer_guard SET revision=revision+1 WHERE id=1');
  assert.equal((await inspect(inspectorA,bindingA,fn=>fn(q))).status,'protected');throw Error('synthetic rollback');
 }),/synthetic rollback/);
 assert.equal((await tx(snap)).digest,final.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),nativeGuard);
 assert.equal(resDb.prepare('SELECT count(*) AS n FROM reservation').get().n,2);assert.equal(writes(),warmedWrites);
 expected(await inspect(inspectorB,bindingB),'caught_up',2,2,null,decisionB.proof);
 logicalDomainOffline('Cloudflare',true);
 expected(await inspect(inspectorB,bindingB),'caught_up',2,2,null,decisionB.proof);
 logicalDomainOffline('Cloudflare',false);
 for(const d of domains)assert.equal(await vB.holders[d].adapter().read(),acceptedVoters[d],'read-only recommendation never casts a vote');
 assert.equal(writes(),warmedWrites);assert.deepEqual(await tx(q=>postgres.guard(q)),nativeGuard);
 assert.equal((await tx(snap)).digest,final.digest);
});
