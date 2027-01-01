// Real local SQLite independent voter/archive/pin/reservation files and
// disk-backed PGlite effects; no real provider, lease or user data.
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
import {nativeWarningAttemptFixtureMigration} from './cloud-native-warning-attempt-fixture.mjs';
import {nativeLayoutAttemptFixtureMigration} from './cloud-native-layout-attempt-fixture.mjs';
import {createArchivedNativeOrderedPrefixFixture} from './cloud-archived-native-ordered-prefix-fixture.mjs';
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
const purpose='archived-native-ordered-prefix-fixture-v1';
function unpack(data){return {...data,rows:new Map(data.rows.map(([n,r])=>[n,new Map(r)]))};}
test('current certified A→B archive replays native prefix strictly in original reservation order',async t=>{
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
  const path=join(root,domain+'.sqlite'),key=Buffer.alloc(32,70+i);let db=new DatabaseSync(path),store,offline=false,lose=false,writes=0,reads=0;
  const opts={mode:'fixture',key,seedRaw:seed.raw,typedConfig};store=createAcceptedHeadReceiptFixture({...opts,db,initialize:true});
  const floor=()=>{const {sequence,receipt}=store.read();return{sequence,receipt};};
  archives[domain]={domain,identity:sha('archive-prefix-native:'+domain),productionEligible:false,
   read:async()=>{reads++;if(offline)throw Error('archive offline');return store.read();},
   accept:async(before,after)=>{if(offline)throw Error('archive offline');writes++;const r=store.accept(before,after);if(lose){lose=false;throw Error('lost copy ACK');}return r;},
   offline:v=>{offline=v;},lose:()=>{lose=true;},writes:()=>writes,reads:()=>reads,floor,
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
 let decreeB=vB.make();const certB=noAck(await decreeB.propose(rawB,'1'));assert.equal(certB.status,'decided_fixture');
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
 let captureAllowed=true,pinAllowed=true,nativeAllowed=true,resAllowed=true,denyCommit=false,resReads=0;
 const opts=(id,reservationId)=>({mode:'fixture',typedConfig,seedRaw:seed.raw,before:rawA,after:rawB,certificate:certB,decree:decreeB,stores:archives,
  retainedHead:headB,retainedReceipt:pinB.initial.receipt,targetOperationId:id,reservationId,
  verifyRetainedHead:async q=>{assertOpaque(q);return {...q,verified:pinAllowed&&q.purpose===purpose&&q.recordDigest===undefined&&q.targetOperationId===id&&pinB.verify(q.head,q.receipt)};},
  verifyCapture:async q=>{assertOpaque(q);return {...q,allowed:captureAllowed&&q.purpose===purpose&&q.operationId===id&&q.scope===scope&&q.owner===owner&&q.phase==='capture-only'};},
  readReservation:async q=>{assertOpaque(q);resReads++;const row=resDb.prepare('SELECT record FROM reservation WHERE op=?').get(q.binding.operationId);return {...q,claimed:resAllowed&&!!row&&row.record===JSON.stringify(q)};}
 });
 const make=(id,reserve)=>createArchivedNativeOrderedPrefixFixture(opts(id,reserve));
 let bridgeA=make(opA,reserveA),bridgeB=make(opB,reserveB);
 let receiptAllowed=true,receiptReplay=false,receiptWrongHead=false,receiptAfterFault=null;const receiptChallenges=[],receiptNonces=new Set();
 async function historical(bridge){
  const result=noAck(await bridge.verifyHistoricalNativeCommit({mode:'fixture',transaction:tx,verifyReceiptAdmission:async r=>{
   assertOpaque(r);assert.equal(r.purpose,'historical-native-receipt-read-fixture-v1');
   assert.match(r.nonce,/^[a-f0-9]{64}$/);assert.equal(receiptNonces.has(r.nonce),false);receiptNonces.add(r.nonce);
   assert.equal(r.expiresAt-r.issuedAt,5000);receiptChallenges.push(r);
   if(receiptReplay)return {...receiptChallenges[0],allowed:true};
   if(receiptWrongHead)return {...r,currentHead:headA,allowed:true};
   // Withdraw one evidence source AFTER the initial full archived capture
   // but BEFORE native proof finishes; fresh under-guard revalidation
   // must reject even though the earlier immutable bytes were valid.
   if(r.phase==='before'){
    if(receiptAfterFault==='reservation')resAllowed=false;
    if(receiptAfterFault==='pin')pinAllowed=false;
    if(receiptAfterFault==='capture')captureAllowed=false;
    if(receiptAfterFault==='archive')archives.Cloudflare.offline(true);
   }
   return {...r,allowed:receiptAllowed&&eq(r.binding,bindingA)&&eq(r.currentHead,headB)&&!(receiptAfterFault==='admission'&&r.phase==='after')};
  }}));
  assertOpaque(result);assert.equal(Object.hasOwn(result,'decision'),false);return result;
 }
 for(const [bridge,binding] of [[bridgeA,bindingA],[bridgeB,bindingB]]){const x=noAck(await bridge.verifyArchive());assert.equal(x.status,'verified_fixture_acceptance');assert.deepEqual(x.binding,binding);assertOpaque(x);assert.equal(Object.hasOwn(x,'decision'),false);}
 assert.throws(()=>createArchivedNativeOrderedPrefixFixture({...opts(opA,reserveA),after:rawA}),/invalid archive|history_conflict/);
 const tampered=JSON.parse(rawB);tampered.entries[0].cipher='AAAA';
 assert.throws(()=>createArchivedNativeOrderedPrefixFixture({...opts(opA,reserveA),after:JSON.stringify(tampered)}));
 assert.equal(noAck(await make(opA,'82345678-1234-4234-8234-123456789abc').verifyArchive()).status,'protected');
 // A reservation must never be rewritten to the newer B raw digest.
 resDb.prepare('UPDATE reservation SET record=? WHERE op=?').run(JSON.stringify({...rowA,rawDigest:sha(rawB)}),opA);
 assert.equal(noAck(await bridgeA.verifyArchive()).status,'protected');
 resDb.prepare('UPDATE reservation SET record=? WHERE op=?').run(JSON.stringify(rowA),opA);
 // Reusing immutable typed derivation never reuses current acceptance.
 // Every positive phase still reads both exact archive copies repeatedly
 // and reloads the original reservation; subsequent outages deny below.
 const archiveReads=()=>Object.values(archives).reduce((n,s)=>n+s.reads(),0),beforeReads=archiveReads(),beforeReservationReads=resReads;
 assert.equal((await bridgeA.verifyAccepted(bindingA)).verified,true);
 assert.ok(archiveReads()-beforeReads>=6);assert.ok(resReads-beforeReservationReads>=3);
 assert.deepEqual(await bridgeA.verifyAccepted({...bindingA,document:'arbitrary private text'}),{binding:null,verified:false});
 assert.equal((await bridgeA.verifyAccepted({...bindingA,baseDigest:bindingB.baseDigest})).verified,false);
 for(const fault of ['capture','pin','reservation']){
  if(fault==='capture')captureAllowed=false;if(fault==='pin')pinAllowed=false;if(fault==='reservation')resAllowed=false;
  assert.equal(noAck(await bridgeA.verifyArchive()).status,'protected');captureAllowed=pinAllowed=resAllowed=true;
 }
 archives.Cloudflare.offline(true);assert.equal(noAck(await bridgeA.verifyArchive()).status,'protected');archives.Cloudflare.offline(false);
 async function prepared(bridge,binding){
  const result=noAck(await bridge.prepareNativeAttempt({mode:'fixture',transaction:tx,verifyAdmission:async r=>{assertOpaque(r);return {...r,allowed:nativeAllowed&&!(denyCommit&&r.phase==='commit')&&eq(r.binding,binding)};}}));
  assert.equal(result.status,'verified_fixture_attempt');assert.deepEqual(result.binding,binding);assertOpaque(result);return result.attempt;
 }
 let nativeA=await prepared(bridgeA,bindingA),nativeB=await prepared(bridgeB,bindingB);
 // Verified B certificate/floor and B's valid reservation cannot authorize
 // skipping native A. No write or attempt record while seed is current.
 await assert.rejects(nativeB.claim(null,c),/native base conflict/);
 assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);
 assert.equal((await tx(q=>q('SELECT count(*)::text AS n FROM fixture_layout_native_attempt')))[0].n,'0');
 nativeAllowed=false;await assert.rejects(nativeA.claim(null,a),/fixture admission unavailable/);nativeAllowed=true;
 assert.equal(noAck(await nativeA.claim(null,a)).status,'claimed_fixture');
 assert.equal((await historical(bridgeA)).status,'protected','no native A yet');
 // Lost claim response; restart everything and recover A under B's latest
 // certified archive, not A's obsolete head/pin.
 await pg.close();pg=new PGlite(nativePath);reopenProofs();bridgeA=make(opA,reserveA);bridgeB=make(opB,reserveB);
 nativeA=await prepared(bridgeA,bindingA);
 assert.equal(noAck(await nativeA.read()).attemptId,a);assert.equal(noAck(await nativeA.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await nativeA.materialize(a)).status,'stale');
 denyCommit=true;await assert.rejects(nativeA.materialize(b),/fixture admission unavailable/);denyCommit=false;
 assert.equal((await tx(snap)).digest,base.digest);
 await assert.rejects(nativeA.materialize(b,{rollback:true}),/synthetic rollback/);assert.equal((await tx(snap)).digest,base.digest);
 await nativeA.materialize(b); // lost native ACK
 await pg.close();pg=new PGlite(nativePath);reopenProofs();bridgeA=make(opA,reserveA);bridgeB=make(opB,reserveB);
 nativeA=await prepared(bridgeA,bindingA);nativeB=await prepared(bridgeB,bindingB);
 assert.equal(noAck(await nativeA.read()).status,'committed_fixture');
 // Accepted B has not materialized; A is current-native, not historical.
 const firstHistoricalWrites=nativeWrites;assert.equal((await historical(bridgeA)).status,'protected');assert.equal(nativeWrites,firstHistoricalWrites);
 const afterA=await tx(snap),guardA=await tx(q=>postgres.guard(q));assert.equal(afterA.digest,decisionA.proof.digest);assert.equal(guardA.revision,decisionA.proof.cursor);
 assert.equal(noAck(await nativeB.claim(null,c)).status,'claimed_fixture');
 await nativeB.materialize(c); // separately lost ACK
 await pg.close();pg=new PGlite(nativePath);reopenProofs();bridgeA=make(opA,reserveA);bridgeB=make(opB,reserveB);
 nativeA=await prepared(bridgeA,bindingA);nativeB=await prepared(bridgeB,bindingB);
 assert.equal(noAck(await nativeB.read()).status,'committed_fixture');assert.equal(noAck(await nativeB.materialize(c)).status,'committed_fixture');
 // This wrapper verifies ONLY current native inventory; A is now a
 // historical receipt. It cannot falsely claim A is the current head or
 // redispatch it. Historical ACK proof remains a separate contract.
 await assert.rejects(nativeA.materialize(b),/receipt conflict/);
 // New read-only historical contract proves A only against *current* fully
 // materialized B inventory and exact original A reservation/attempt.
 // It cannot return an application ACK or call any native mutation.
 const historicalWrites=nativeWrites;
 assert.equal(noAck(await bridgeA.verifyHistoricalNativeCommit({mode:'fixture',transaction:tx})).status,'protected');
 assert.equal((await historical(bridgeB)).status,'protected','B is current, not historical');
 for(const fault of ['allowed','replay','wrongHead']){
  if(fault==='allowed')receiptAllowed=false;if(fault==='replay')receiptReplay=true;if(fault==='wrongHead')receiptWrongHead=true;
  assert.equal((await historical(bridgeA)).status,'protected');receiptAllowed=true;receiptReplay=receiptWrongHead=false;
 }
 for(const fault of ['reservation','pin','capture','archive','admission']){
  receiptAfterFault=fault;assert.equal((await historical(bridgeA)).status,'protected');
  receiptAfterFault=null;resAllowed=pinAllowed=captureAllowed=true;archives.Cloudflare.offline(false);
 }
 const historicalA=await historical(bridgeA);assert.equal(historicalA.status,'verified_fixture_historical_receipt');assert.deepEqual(historicalA.binding,bindingA);
 assert.deepEqual(historicalA.currentHead,headB);assert.equal(historicalA.receiptDigest,bindingA.receiptDigest);assert.equal(Object.hasOwn(historicalA,'attemptId'),false);
 assert.equal(nativeWrites,historicalWrites);
 // Native attempt evidence is distinct from receipt/inventory: corrupting
 // its commit flag or immutable retry history without changing any app
 // table still prevents a historical confirmation.
 const attemptBefore=(await tx(q=>q('SELECT op,binding,reservation,attempts,committed FROM fixture_warning_native_attempt WHERE op=$1',[opA])))[0];
 await tx(q=>q('UPDATE fixture_warning_native_attempt SET committed=false WHERE op=$1',[opA]));
 assert.equal((await historical(bridgeA)).status,'protected');
 await tx(q=>q('UPDATE fixture_warning_native_attempt SET committed=true,attempts=$2 WHERE op=$1',[opA,JSON.stringify([a,a])]));
 assert.equal((await historical(bridgeA)).status,'protected');
 // A coherently changed but structurally valid local retry token is not
 // independently authenticated by the accepted application receipt.
 // Historical proof remains receipt-only and must not expose any token.
 await tx(q=>q('UPDATE fixture_warning_native_attempt SET attempts=$2 WHERE op=$1',[opA,JSON.stringify([c])]));
 const observedOnly=await historical(bridgeA);assert.equal(observedOnly.status,'verified_fixture_historical_receipt');assert.equal(Object.hasOwn(observedOnly,'attemptId'),false);
 await tx(q=>q('UPDATE fixture_warning_native_attempt SET attempts=$2 WHERE op=$1',[opA,attemptBefore.attempts]));
 assert.equal((await historical(bridgeA)).status,'verified_fixture_historical_receipt');
 archives.Cloudflare.offline(true);assert.equal((await historical(bridgeA)).status,'protected');archives.Cloudflare.offline(false);
 const final=await tx(snap),after=await tx(q=>postgres.guard(q));
 assert.equal(final.digest,decisionB.proof.digest);assert.equal(after.revision,decisionB.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),5n);
 assert.deepEqual(final.rows.get(prefsTable).get(JSON.stringify({scope})).value,decisionA.effect.after);
 assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,decisionB.effect.after);
 assert.deepEqual(final.rows.get(shareTable).get(JSON.stringify({id:unrelatedShare.id})).value,unrelatedShare);
 assert.equal(final.rows.get(receipts).size,2);
 assert.equal(resDb.prepare('SELECT record FROM reservation WHERE op=?').get(opA).record,JSON.stringify(rowA));
 assert.equal(resDb.prepare('SELECT record FROM reservation WHERE op=?').get(opB).record,JSON.stringify(rowB));
 assert.equal(resDb.prepare('SELECT count(*) AS n FROM reservation').get().n,2);assert.equal(writes(),4);assert.ok(resReads>0);
 // A later B receipt/inventory change invalidates historical A proof too:
 // no cached confirmation, no hidden repair or replay to recover it.
 await tx(async q=>{await q("SELECT set_config('ytmr.writer_epoch','1',true)");await q('UPDATE ytmr_private_config_v1 SET data=$2::jsonb WHERE name=$1',[decisionB.effect.receipt.name,'{}']);});
 const corrupted=await tx(snap),corruptGuard=await tx(q=>postgres.guard(q)),afterTamperWrites=nativeWrites;
 assert.notEqual(corrupted.digest,final.digest);assert.equal((await historical(bridgeA)).status,'protected');
 assert.equal(nativeWrites,afterTamperWrites);assert.equal((await tx(snap)).digest,corrupted.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),corruptGuard);
});
