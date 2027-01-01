// Actual backend dispatcher seam with existing typed registry/history and
// isolated native PG alert mutation + atomic receipt. All proof callbacks
// represent local synthetic fixture evidence, not hosted qualification.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoints from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import layoutReceipts from './cloud-receipts.js';
import layouts from './phone-layout.js';
import named from './cloud-named-dispatch.js';
import serviceBinding from './cloud-service-binding.js';
import cloudManager from './cloud-manager.js';
import cloudStorage from './cloud-storage.js';
import orchestration from './cloud-journal-orchestration.js';
import {isolatedRequestBindingCodec} from './cloud-journal-request-binding-fixture.mjs';
import {createNativeAttemptFixture,nativeAttemptFixtureMigration} from './cloud-native-attempt-fence-fixture.mjs';
import {createNativeLayoutAttemptFixture,nativeLayoutAttemptFixtureMigration} from './cloud-native-layout-attempt-fixture.mjs';
import {createNativeWarningAttemptFixture,nativeWarningAttemptFixtureMigration} from './cloud-native-warning-attempt-fixture.mjs';
import {createIsolatedTypedEffectRegistry,isolatedTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
import {createIsolatedTypedHistory,isolatedTypedHistorySeed,isolatedTypedHistoryContract} from './cloud-typed-effect-history-fixture.mjs';
const {schemaVersion,canonicalRow,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),copy=v=>JSON.parse(JSON.stringify(v));
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),fixedTime=1800000000000;
const first='12345678-1234-4234-8234-123456789abc',second='22345678-1234-4234-8234-123456789abc';
const calendarTable='ytmr_calendar_v1';
const calendarSnapshot=at=>({type:'calendar',status:'cached',at,items:[{title:'Synthetic appointment',date:'2027-01-15',start:at+60000,end:at+120000,time:'Synthetic',allDay:false,live:false}],emptyConfirmed:false});
const initialCalendar=canonicalRow(calendarTable,{room_key:scope,at_ms:String(fixedTime-1000),data:JSON.stringify(calendarSnapshot(fixedTime-1000))});
const otherCalendar=canonicalRow(calendarTable,{room_key:'e'.repeat(64),at_ms:String(fixedTime-500),data:JSON.stringify(calendarSnapshot(fixedTime-500))});
const table='ytmr_ops_prefs_v1',receipts='ytmr_private_config_v1',layoutTable='ytmr_phone_layout_v1';
const version='9007199254740993';
const otherLayout=canonicalRow(layoutTable,{room:'e'.repeat(64),layout:'{}',updated:'7',lease_until:null});
const layoutInput={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const initialLayout=canonicalRow(layoutTable,{room:scope,layout:JSON.stringify({...layoutInput,density:'normal'}),updated:version,lease_until:null});
const initial=canonicalRow(table,{scope,data:JSON.stringify({readAt:fixedTime-1000,push:true,documents:false,calendar:true})});
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const terminalAck=x=>{assert.equal(x.applicationAck,false);assert.equal(x.authorityGranted,false);assert.equal(x.productionEligible,false);};
const semantic=h=>({sequence:h.sequence,decisionDigest:h.decisionDigest,proof:h.proof});
function intent(id,time,expectedDigest){const op={operationId:id,scope,owner,expectedDigest,readAt:time};return {...op,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(op))};}
function layoutIntent(id,time){const op={operationId:id,scope,owner,expectedVersion:version,layout:layouts.cleanLayout(layoutInput)};return {...op,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(op)),expiresAt:time+60000};}
function createLayoutIntent(id,time){const op={operationId:id,scope,owner,expectedVersion:null,layout:layouts.cleanLayout(layoutInput)};return {...op,digest:sha('isolated-layout-create-intent-v1\0'+JSON.stringify(op)),expiresAt:time+60000};}
function warningIntent(id,time,expectedDigest,patch={}){
 const op={operationId:id,scope,owner,expectedDigest,category:'quota',enabled:true,at:time,...patch};
 return {...op,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(op))};
}
function calendarIntent(id,time,patch={}){const op={operationId:id,scope,owner,expectedVersion:initialCalendar.at_ms,expectedDigest:sha(initialCalendar.data),snapshot:calendarSnapshot(time),...patch};return {...op,digest:sha('isolated-calendar-refresh-v1\0'+JSON.stringify(op))};}
for(const scenario of ['unknown-alert','delayed-layout','layout-create','native-retry','native-calendar-retry','native-layout-update','native-layout-create','native-warning-retry','native-orphan','native-race','calendar-refresh','cloud-warning-enable']){
 const nativeLayoutUpdate=scenario==='native-layout-update',nativeLayoutCreate=scenario==='native-layout-create',nativeLayout=nativeLayoutUpdate||nativeLayoutCreate;
 const nativeWarning=scenario==='native-warning-retry',nativeCalendar=scenario==='native-calendar-retry',warningEnable=scenario==='cloud-warning-enable'||nativeWarning,calendarRefresh=scenario==='calendar-refresh'||nativeCalendar,delayedLayout=scenario==='delayed-layout',createLayout=scenario==='layout-create'||nativeLayoutCreate,nativeOrphan=scenario==='native-orphan',nativeRace=scenario==='native-race',nativeRetry=scenario==='native-retry'||nativeCalendar||nativeLayout||nativeWarning||nativeOrphan||nativeRace;
test('real named backend staged journal verifies accepted history and native receipt; '+(nativeWarning?'native warning enable exact existing preference, stable reservation, rollback, rotation and lost ACK':warningEnable?'warning enable exact existing preference, independent lost ACK readback':nativeCalendar?'native calendar refresh exact predecessor, stable reservation, rollback, rotation and lost ACK':nativeLayout?'native layout '+(nativeLayoutCreate?'create':'update')+' exact clock, stable reservation, rollback, rotation and lost ACK':calendarRefresh?'calendar refresh exact existing row, delayed native ACK and encrypted request binding':nativeOrphan?'atomic request index collision cannot accept a journal decision':nativeRace?'independent staged orchestrators race after lost native ACK':nativeRetry?'native restart with stable reservation and lost ACK':createLayout?'initial layout exact absence creation and receipt':delayedLayout?'delayed layout completion after timeout cannot replay':'unknown alert rollback cannot replay'),async t=>{
 assert.deepEqual(orchestration.supported,isolatedTypedEffectNames.filter(type=>type!=='ops-metric-refresh')); // global metrics require independent system admission
 assert.throws(()=>orchestration.createJournalOrchestrator({mode:'hosted'}),/journal_unqualified/);
 const initialPrefs=warningEnable?canonicalRow(table,{scope,data:JSON.stringify({...JSON.parse(initial.data),cloud:{quota:false,provider:false,sync:true,routing:false,backup:true}})}):initial;
 const otherPrefs=canonicalRow(table,{scope:'e'.repeat(64),data:initialPrefs.data});
 const pg=new PGlite();t.after(()=>pg.close());
 const endpoint=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 await endpoint.init();await endpoint.transaction(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const [n,row] of createLayout?[[table,initialPrefs],[layoutTable,otherLayout]]:[[table,initialPrefs],[layoutTable,initialLayout],[layoutTable,otherLayout]]){const {sql,params}=statements('postgres',n).upsert(row);await q(sql,params);}
  if(warningEnable){const {sql,params}=statements('postgres',table).upsert(otherPrefs);await q(sql,params);}
  if(calendarRefresh)for(const row of [initialCalendar,otherCalendar]){const {sql,params}=statements('postgres',calendarTable).upsert(row);await q(sql,params);}
  await postgres.install(q,await postgres.schemaOf(q));
  if(nativeRetry)await q(nativeAttemptFixtureMigration);
  if(nativeLayout)await q(nativeLayoutAttemptFixtureMigration);
  if(nativeWarning)await q(nativeWarningAttemptFixtureMigration);
  // Disposable PGlite-only deterministic clock, never production SQL. The
  // native layout path really uses this exact clock/lease value.
  await q(`CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE SQL VOLATILE AS $$ SELECT pg_catalog.to_timestamp(pg_catalog.current_setting('ytmr.fixture_clock_ms')::bigint/1000.0) $$`);
 });
 const src=fn=>endpoint.transaction(fn),inventory=q=>checkpoints.inventory({provider:'postgres',run:batch(q)});
 const base=await src(inventory),g=await src(q=>postgres.guard(q));
 const config={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:schemaVersion},firstTime:fixedTime,key:Buffer.alloc(32,8),maxEntries:2,maxBytes:4*1024*1024};
 const seed=isolatedTypedHistorySeed(config,base),dir=nativeRetry?mkdtempSync(join(tmpdir(),'ytmr-binding-fixture-')):null,dbPath=dir?join(dir,'journal.sqlite'):':memory:';
 let db=new DatabaseSync(dbPath);t.after(()=>{db.close();if(dir)rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE slot(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL);CREATE TABLE reservation(op TEXT PRIMARY KEY,binding TEXT NOT NULL,id TEXT NOT NULL);CREATE TABLE request_binding(id TEXT PRIMARY KEY,cipher TEXT NOT NULL)');
 db.prepare('INSERT INTO slot VALUES(1,?)').run(seed.raw);
 const raw=()=>db.prepare('SELECT raw FROM slot WHERE id=1').get().raw;
 let pin=copy(seed.head),planned=null,plannedRecord=null,journalWrites=0,reserveWrites=0,nativeWrites=0,legacyBatches=0,failNative=false,admissionDenied=false,changeAuthority=false,failLegacyLoad=false,lease={provider:'Neon',epoch:'1'};
 let gateRelease=null,gate=null,lateSignal=null,lateDoneResolve=null,lateDoneReject=null,lateDone=null;
 let delayNative=false,historyProofFault=null,blockRotate=false,blockDispatch=false,denyAttemptProof=false,denyNativeLayoutAdmission=false,denyNativeWarningAdmission=false,rotateCount=0,lastNative=null;
 let tail=Promise.resolve();const serialize=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 const bindingCodec=()=>isolatedRequestBindingCodec({mode:'fixture',key:config.key,historyBinding:seed.bindingDigest,scope,owner});
 function lookupRequest(operationId){
  const codec=bindingCodec(),row=db.prepare('SELECT cipher FROM request_binding WHERE id=?').get(codec.lookup(operationId));
  return row?codec.open(operationId,row.cipher):null;
 }
 const store={transport:isolatedTypedHistoryContract,productionEligible:false,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,
  async read(){return raw();},async cas(before,after){
   const h=JSON.parse(after).head;assert.deepEqual(semantic(h),planned);
   assert(plannedRecord);assert.equal(plannedRecord.decisionDigest,h.decisionDigest);
   const entry=JSON.parse(after).entries.at(-1);
   assert.equal(entry.operationId,plannedRecord.binding.operationId);
   assert.equal(entry.previousRecordDigest,plannedRecord.binding.predecessor);
   const encrypted=bindingCodec().seal(plannedRecord);
   let changed=false;
   db.exec('BEGIN IMMEDIATE');
   try{
    changed=db.prepare('UPDATE slot SET raw=? WHERE id=1 AND raw=?').run(after,before).changes===1;
    if(changed)db.prepare('INSERT INTO request_binding VALUES(?,?)').run(encrypted.id,encrypted.cipher);
    db.exec('COMMIT');
   }catch(e){db.exec('ROLLBACK');throw e;}
   if(changed){journalWrites++;pin=copy(h);} // synthetic acceptance oracle, not independent hosted proof
   throw Error('journal ACK lost');
  }};
 const history=createIsolatedTypedHistory({config,seedRaw:seed.raw,store,
  verifyHead:async r=>({...r,accepted:eq(r.head,pin)}),
  verifyAdmission:async r=>({...r,allowed:r.scope===scope&&r.owner===owner}),
  verifyCapture:async r=>({...r,allowed:eq(r.head,pin)})});
 const context=Object.freeze({syntheticOwner:true});
 async function decisionRead(binding){
  const h=await history.capture(pin),match=h.decisions.find(d=>d.operation.operationId===binding.operationId);
  if(!match)return {binding,state:'absent_verified',decision:null};
  let req;try{req=lookupRequest(binding.operationId);}catch{return {binding,state:'conflict',decision:null};}
  if(!req||req.decisionDigest!==match.decisionDigest||!eq(req.binding,binding))return {binding,state:'conflict',decision:null};
  return {binding,state:'accepted',decision:match};
 }
 async function reservationRead(binding){
  const r=db.prepare('SELECT binding,id FROM reservation WHERE op=?').get(binding.operationId);
  if(!r)return {binding,state:'unclaimed_verified',reservationId:null};
  return eq(JSON.parse(r.binding),binding)?{binding,state:'claimed',reservationId:r.id}:{binding,state:'conflict',reservationId:null};
 }
 async function receiptRead(binding){
  return src(async q=>{
   const s=await inventory(q),guard=await postgres.guard(q);
   const row=s.rows.get(receipts).get(JSON.stringify({name:(binding.type==='layout-update'?'layout-receipt:':binding.type==='layout-create'?'layout-create-fixture:':binding.type==='calendar-refresh'?'calendar-refresh-fixture:':binding.type==='cloud-warning-enable'?'cloud-warning-enable-fixture:':'alert-read-fixture:')+binding.operationId}))?.value;
   if(!row)return {binding,state:'absent_verified',nativeProof:null};
   const r=await reservationRead(binding);
   if(r.state!=='claimed'||sha(JSON.stringify(row))!==binding.receiptDigest||String(guard.epoch)!==binding.epoch||guard.phase!=='active')return {binding,state:'conflict',nativeProof:null};
   const nativeProof={provider:binding.provider,epoch:binding.epoch,decisionDigest:binding.decisionDigest,receiptDigest:binding.receiptDigest,cursor:binding.nativeCursor,digest:binding.nativeDigest,reservationId:r.reservationId};
   if(guard.revision===binding.nativeCursor&&s.digest===binding.nativeDigest)return {binding,state:'committed',nativeProof};
   if(BigInt(guard.revision)<=BigInt(binding.nativeCursor))return {binding,state:'conflict',nativeProof:null};
   // Full authenticated typed replay from the accepted pinned root derives
   // every intervening state; a higher SQL revision alone isn't evidence.
   const latest=await history.capture(pin),original=latest.decisions.find(d=>d.operation.operationId===binding.operationId);
   if(!original||original.decisionDigest!==binding.decisionDigest||original.proof.cursor!==binding.nativeCursor||original.proof.digest!==binding.nativeDigest||
     sha(JSON.stringify(original.effect.receipt))!==binding.receiptDigest)return {binding,state:'conflict',nativeProof:null};
   // A later accepted but not yet materialized instruction cannot prove the
   // native prefix at the current head.
   if(latest.head.proof.cursor!==guard.revision||latest.head.proof.digest!==s.digest||latest.data.digest!==s.digest)return {binding,state:'unknown',nativeProof:null};
   const currentHead=copy(latest.head);
   if(historyProofFault==='stale_head')currentHead.sequence=original.logicalSequence;
   if(historyProofFault==='wrong_epoch')currentHead.proof.epoch='2';
   return {binding,state:'committed_historical',nativeProof:{...nativeProof,currentHead}};
  });
 }
 const verify=(read,fields)=>async r=>{const x=await read(r.binding);return {...r,verified:x.state===r.state&&fields.every(k=>eq(x[k],r[k]))};};
 function attemptAdapter(a,d){
  const accepted=lookupRequest(a.binding.operationId);
  assert(accepted);const baseDigest=accepted.request.expectedHead.proof.digest;
  const common={mode:'fixture',transaction:src,decision:d,reservationId:a.reservationId,baseDigest,
    verifyAccepted:async b=>{
      const verified=await decisionRead(accepted.binding),reservation=await reservationRead(a.binding);
      return {binding:b,verified:verified.state==='accepted'&&eq(verified.decision,d)&&reservation.state==='claimed'&&reservation.reservationId===a.reservationId&&b.baseDigest===baseDigest&&b.decisionDigest===d.decisionDigest};
    }};
  if(['layout-update','layout-create'].includes(d.type))return createNativeLayoutAttemptFixture({...common,verifyAdmission:async r=>({...r,
    allowed:!admissionDenied&&!denyNativeLayoutAdmission&&lease.provider==='Neon'&&lease.epoch==='1'&&r.binding.scope===scope&&r.binding.owner===owner&&
      r.binding.type===d.type&&r.binding.operationId===d.operation.operationId&&r.binding.decisionDigest===d.decisionDigest&&r.binding.reservationId===a.reservationId})});
  if(d.type==='cloud-warning-enable')return createNativeWarningAttemptFixture({...common,verifyAdmission:async r=>({...r,
    allowed:!admissionDenied&&!denyNativeWarningAdmission&&lease.provider==='Neon'&&lease.epoch==='1'&&r.binding.scope===scope&&r.binding.owner===owner&&
      r.binding.type===d.type&&r.binding.operationId===d.operation.operationId&&r.binding.decisionDigest===d.decisionDigest&&r.binding.reservationId===a.reservationId})});
  return createNativeAttemptFixture(common);
 }
 const nativeRead=async(a,d)=>{
  const v=await attemptAdapter(a,d).read(),states={unclaimed_fixture:'unclaimed_verified',claimed_fixture:'claimed',committed_fixture:'committed'};
  return {binding:a.binding,reservationId:a.reservationId,state:states[v.status],attemptId:v.attemptId};
 };
 const nativeContract={contract:'native-attempt-fenced-fixture-v1',read:nativeRead,
  confirm:async(v,d)=>({...v,verified:!denyAttemptProof&&eq(await nativeRead({binding:v.binding,reservationId:v.reservationId},d),v)}),
  rotate:async(a,d,previous,next)=>{rotateCount++;await attemptAdapter(a,d).claim(previous,next);lastNative={a:copy(a),d:copy(d),attemptId:next};throw Error('rotation ACK lost');},
  materialize:async(a,d,id)=>{nativeWrites++;await attemptAdapter(a,d).materialize(id,{rollback:failNative});throw Error('effect ACK lost');}};
 const orchestratorOptions={mode:'staged',...(nativeRetry?{nativeAttempt:nativeContract}:{}),
  qualify:async l=>({mode:'staged',provider:l.provider,epoch:l.epoch,qualificationId:'f'.repeat(64),eligible:false}),
  admit:async(r,a)=>{if(changeAuthority&&r.phase==='journal_append')lease={provider:'Neon',epoch:'2'};return {...r,allowed:!admissionDenied&&!(blockRotate&&r.phase==='native_rotate')&&!(blockDispatch&&r.phase==='native_dispatch')&&a===context&&r.binding.scope===scope&&r.binding.owner===owner};},
  readDecision:decisionRead,confirmDecision:async r=>{const x=await decisionRead(r.binding);return {...r,verified:x.state===r.state&&(x.decision?.decisionDigest??null)===r.decisionDigest};},
  appendDecision:async(binding,request)=>{
   const prior=await history.capture(pin),r=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:semantic(prior.head),fixtureTime:request.time,key:config.key});
   const expected=r.derive(request.type,prior.data,request.operation);
   planned={sequence:expected.logicalSequence,decisionDigest:expected.decisionDigest,proof:expected.proof};
   plannedRecord={binding:copy(binding),request:copy(request),decisionDigest:expected.decisionDigest};
   try{const out=await history.append(request);assert.equal(out.status,'decided_fixture');}
   finally{plannedRecord=null;planned=null;}
   throw Error('outer journal ACK lost');
  },
  readReceipt:receiptRead,confirmReceipt:async request=>historyProofFault==='unconfirmed'?{...request,verified:false}:verify(receiptRead,['nativeProof'])(request),
  readReservation:reservationRead,confirmReservation:verify(reservationRead,['reservationId']),
  reserve:async(binding,id)=>{
   db.prepare('INSERT INTO reservation VALUES(?,?,?)').run(binding.operationId,JSON.stringify(binding),id);reserveWrites++;
   throw Error('reservation ACK lost');
  },
  materialize:async(binding,d,reservationId,ctx)=>{
   assert.equal(nativeRetry,false,'legacy native dispatch forbidden');nativeWrites++;
   const r=await reservationRead(binding);assert.equal(r.state,'claimed');assert.equal(r.reservationId,reservationId);
   const prep=lookupRequest(binding.operationId).request;
   const delaying=delayNative;
   if(delaying){delayNative=false;lateSignal=ctx.signal;await gate;assert.equal(ctx.signal.aborted,true,'local timeout signalled abort but did not cancel ignored callback');}
   try{await src(async q=>{
    const guard=await postgres.guard(q),before=await inventory(q);
    assert.equal(guard.epoch,1);assert.equal(guard.phase,'active');
    assert.equal(guard.revision,prep.expectedHead.proof.cursor);assert.equal(before.digest,prep.expectedHead.proof.digest);
    await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    if(d.type==='alert-mark-read'){
     await operations.operations('Neon',batch(q)).setOpsPreferences(scope,d.effect.after.data);
     if(failNative)throw Error('native transaction rolled back, reply uncertain');
     await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
    }else if(d.type==='cloud-warning-enable'){
     assert.equal(d.operation.scope,scope);assert.equal(d.operation.owner,owner);assert.equal(d.effect.before.scope,scope);
     assert.equal(sha(d.effect.before.data),d.operation.expectedDigest);
     assert.deepEqual(before.rows.get(table).get(JSON.stringify({scope})).value,d.effect.before);
     const prefs=JSON.parse(d.effect.before.data);assert.equal(prefs.cloud[d.operation.category],false);
     assert.deepEqual(JSON.parse(d.effect.after.data),{...prefs,cloud:{...prefs.cloud,[d.operation.category]:true}});
     await operations.operations('Neon',batch(q)).setOpsPreferences(scope,d.effect.after.data);
     if(failNative)throw Error('native warning transaction rolled back');
     await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
    }else if(d.type==='calendar-refresh'){
     assert.equal(d.effect.before.room_key,scope);assert.equal(d.effect.before.at_ms,d.operation.expectedVersion);assert.equal(sha(d.effect.before.data),d.operation.expectedDigest);
     await operations.operations('Neon',batch(q)).saveCalendar(d.effect.after);
     if(failNative)throw Error('native calendar transaction rolled back');
     await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
    }else{
     assert(['layout-update','layout-create'].includes(d.type));
     await q("SELECT set_config('ytmr.fixture_clock_ms',$1,true)",[String(prep.time)]);
     await q('SET LOCAL search_path=public,pg_catalog');
     const [clock]=await q('SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint::text AS ms');assert.equal(clock.ms,String(prep.time));
     if(d.type==='layout-create'){
      assert.equal(before.rows.get(layoutTable).has(JSON.stringify({room:scope})),false);
      assert.equal(d.effect.before,null);assert.equal(d.operation.expectedVersion,null);
      assert(prep.time<d.operation.expiresAt); // synthetic deterministic admission only
      const created=await operations.operations('Neon',batch(q)).saveLayoutIfCurrent(scope,d.operation.layout,null);
      assert.deepEqual(created,{updated:d.effect.result.version});
      await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
     }else{
      const api=layoutReceipts.layoutReceipts({fenced:fn=>fn(q),read:(sql,p)=>q(sql,p),authorizeLocked:async(q,p)=>{const x=await postgres.guard(q);return p.scope===scope&&p.owner===owner&&x.epoch===1&&x.phase==='active';}});
      assert.deepEqual(await api.applyLayoutOnce(d.operation),d.effect.result);
     }
    }
    const after=await postgres.guard(q);assert.equal(after.revision,d.proof.cursor);assert.equal((await inventory(q)).digest,d.proof.digest);
   });}catch(e){if(delaying)lateDoneReject(e);throw e;}
   if(delaying)lateDoneResolve();
   throw Error('native commit ACK lost');
  }};
 const orchestrator=orchestration.createJournalOrchestrator(orchestratorOptions);
 const options={serialize,select:()=>lease,dispatch:async(l,b,name)=>{legacyBatches++;if(failLegacyLoad&&name==='loadLayout')throw Error('synthetic primary unavailable');return src(q=>batch(q)(b));}};
 const legacy=named.createNamedDispatch(options),service=named.createNamedDispatch({...options,journal:orchestrator});
 assert.deepEqual(Object.keys(service.api),Object.keys(legacy.api));assert.equal(service.api.invokeJournaled,undefined);assert.equal(legacy.layoutJournal,undefined);assert.equal(legacy.alertJournal,undefined);assert.equal(legacy.calendarJournal,undefined);assert.equal(legacy.warningJournal,undefined);
 const noRaw=async()=>{throw Error('unexpected raw query');};
 const schemaInitializer=()=>src(async q=>{const guard=await postgres.guard(q);return guard.epoch===1&&guard.phase==='active'&&(await inventory(q)).rows.size===18;});
 const appConfig={query:noRaw,operations:service.api,schemaInitializer,pcCode:()=>null,calendarSecure:()=>true,leases:false};
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,layoutJournal:{submit:async()=>({})}}),/Staged layout capability unavailable/);
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,leases:true,layoutJournal:service.layoutJournal}),/Staged layout capability unavailable/);
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,operations:legacy.api,layoutJournal:service.layoutJournal}),/Staged layout capability unavailable/);
 const telemetryConfig={query:noRaw,operations:service.api,schemaInitializer,now:()=>fixedTime};
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,alertJournal:{submit:async()=>({})}}),/Staged alert capability unavailable/);
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,alertJournal:service.alertJournal,operations:legacy.api}),/Staged alert capability unavailable/);
 assert.equal(serviceBinding.createTelemetryServices(telemetryConfig).ops.markReadJournaled,undefined);
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,alertJournal:service.layoutJournal}),/Staged alert capability unavailable/);
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,warningJournal:{submit:async()=>({})}}),/Staged warning capability unavailable/);
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,warningJournal:service.warningJournal,operations:legacy.api}),/Staged warning capability unavailable/);
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,warningJournal:service.alertJournal}),/Staged warning capability unavailable/);
 assert.throws(()=>serviceBinding.createTelemetryServices({...telemetryConfig,warningJournal:service.warningJournal,alertJournal:service.alertJournal}),/must remain separate/);
 const stagedWarningServices=serviceBinding.createTelemetryServices({...telemetryConfig,warningJournal:service.warningJournal});
 assert.deepEqual(Object.keys(stagedWarningServices),['ops']);
 const stagedWarnings=stagedWarningServices.ops;
 assert.deepEqual(Object.keys(stagedWarnings).sort(),['enableCloudWarningJournaled','mode','productionEligible']);
 const unverifiedWarnings=serviceBinding.createTelemetryServices({...telemetryConfig,warningJournal:service.warningJournal,schemaInitializer:()=>false}).ops;
 const defaultTelemetry=serviceBinding.createTelemetryServices(telemetryConfig);
 assert.equal(typeof defaultTelemetry.system.flush,'function');
 assert.equal(defaultTelemetry.ops.enableCloudWarningJournaled,undefined);
 const stagedTelemetry=serviceBinding.createTelemetryServices({...telemetryConfig,alertJournal:service.alertJournal});
 assert.deepEqual(Object.keys(stagedTelemetry),['ops']);
 const stagedAlerts=stagedTelemetry.ops;
 assert.deepEqual(Object.keys(stagedAlerts).sort(),['markReadJournaled','mode','productionEligible']);
 const unverifiedAlerts=serviceBinding.createTelemetryServices({...telemetryConfig,alertJournal:service.alertJournal,schemaInitializer:()=>false}).ops;
 const defaultPrimary=serviceBinding.createApplicationServices(appConfig).phoneLayout;
 assert.equal(defaultPrimary.saveJournaled,undefined);
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,calendarJournal:{submit:async()=>({})}}),/Staged calendar capability unavailable/);
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,calendarJournal:service.calendarJournal,operations:legacy.api}),/Staged calendar capability unavailable/);
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,calendarJournal:service.alertJournal}),/Staged calendar capability unavailable/);
 assert.throws(()=>serviceBinding.createApplicationServices({...appConfig,calendarJournal:service.calendarJournal,layoutJournal:service.layoutJournal}),/must remain separate/);
 const stagedCalendarServices=serviceBinding.createApplicationServices({...appConfig,calendarJournal:service.calendarJournal});
 assert.deepEqual(Object.keys(stagedCalendarServices),['cloudCalendar']);
 const stagedCalendar=stagedCalendarServices.cloudCalendar;
 assert.deepEqual(Object.keys(stagedCalendar).sort(),['mode','productionEligible','writeSnapshotJournaled']);
 const unverifiedCalendar=serviceBinding.createApplicationServices({...appConfig,calendarJournal:service.calendarJournal,schemaInitializer:()=>false}).cloudCalendar;
 const stagedApplication=serviceBinding.createApplicationServices({...appConfig,layoutJournal:service.layoutJournal});
 assert.deepEqual(Object.keys(stagedApplication),['phoneLayout']);
 const stagedPrimary=stagedApplication.phoneLayout;
 assert.equal(typeof stagedPrimary.saveJournaled,'function');
 let replicaCalls=0;
 const stores={};for(const key of ['redis','kv','d1','turso','supabase']){
  const s=stores[key]=cloudStorage.budget(key,key,100,true,()=>fixedTime);
  s.access=async()=>{replicaCalls++;throw Error('staged cache forbidden');};
 }
 const manager=cloudManager.createManager({primary:stagedPrimary,query:noRaw,env:{CLOUD_BACKUP_KEY:'synthetic-layout-test'},now:()=>fixedTime,stores});
 const ordinaryManager=cloudManager.createManager({primary:defaultPrimary,query:noRaw,env:{},now:()=>fixedTime,stores});
 assert.equal(ordinaryManager.layout.saveJournaled,undefined);
 await assert.rejects(manager.layout.save(scope,layoutInput),/Legacy layout save disabled/);
 assert.equal(journalWrites,0);assert.equal(nativeWrites,0);assert.equal(legacyBatches,0);
 const request={type:'alert-mark-read',operation:intent(first,fixedTime,sha(initialPrefs.data)),expectedHead:copy(pin),time:fixedTime};
 const off=await legacy.invokeJournaled(request,context);assert.equal(off.status,'unavailable_unqualified');terminalAck(off);
 assert.equal((await service.api.loadPreferences()).length,warningEnable?2:1);assert.equal(legacyBatches,1);assert.equal(journalWrites,0);
 // Every other legacy method, including read-shaped writes, is denied
 // before any raw/native dispatch. No generic mixed write escape exists on
 // this staged instance; a separate legacy instance remains legacy-only.
 for(const name of named.methods.filter(n=>!['loadLayout','loadPreferences'].includes(n))){
   await assert.rejects(service.invoke(name,[]),/Legacy named operation disabled/);
   await assert.rejects(service.api[name](),/Legacy named operation disabled/);
 }
 assert.equal(legacyBatches,1);assert.equal(journalWrites,0);assert.equal(nativeWrites,0);

 for(const prohibited of ['setOpsPreferences','ops-metric-refresh','cloud-warning-enable']){const refused=await service.invokeJournaled({...request,type:prohibited},context);assert.equal(refused.status,'invalid_request');terminalAck(refused);}
 assert.equal((await service.invokeJournaled(request,{})).status,'admission_unconfirmed');assert.equal(journalWrites,0);
 admissionDenied=true;assert.equal((await service.invokeJournaled(request,context)).status,'admission_unconfirmed');admissionDenied=false;
 changeAuthority=true;const changed=await service.invokeJournaled(request,context);assert.equal(changed.status,'authority_changed');terminalAck(changed);assert.equal(journalWrites,0);
 changeAuthority=false;lease={provider:'Neon',epoch:'1'};
 const alertIntent=(r=request,auth=context)=>stagedAlerts.markReadJournaled(scope,r.operation.readAt,r,auth);
 assert.equal((await stagedAlerts.markReadJournaled('e'.repeat(64),fixedTime,request,context)).status,'invalid_request');
 assert.equal((await stagedAlerts.markReadJournaled(scope,fixedTime+1,request,context)).status,'invalid_request');
 assert.equal((await stagedAlerts.markReadJournaled(scope,fixedTime,{...request,toJSON:()=>({...request,operation:{...request.operation,scope:'e'.repeat(64)}})},context)).status,'invalid_request');
 assert.equal((await alertIntent({...request,operation:{...request.operation,expectedDigest:'bad'}})).status,'invalid_request');
 assert.equal((await unverifiedAlerts.markReadJournaled(scope,fixedTime,request,context)).status,'unavailable_unqualified');
 const wrongCapability=await service.alertJournal.submit({type:'layout-create'},context);assert.equal(wrongCapability.status,'invalid_request');terminalAck(wrongCapability);
 const crossType=await service.layoutJournal.submit({type:'layout-update',toJSON:()=>request},context);
 assert.equal(crossType.status,'invalid_request');terminalAck(crossType);
 const crossAlert=await service.alertJournal.submit({...request,toJSON:()=>({...request,type:'layout-update'})},context);
 assert.equal(crossAlert.status,'invalid_request');terminalAck(crossAlert);
 assert.equal(journalWrites,0);assert.equal(nativeWrites,0);

 assert.equal((await alertIntent(request,{})).status,'admission_unconfirmed');
 assert.equal(journalWrites,0);assert.equal(nativeWrites,0);assert.equal(legacyBatches,1);
 if(nativeRetry){
  if(nativeRace){
    // The two orchestrators have independent JS process-local gates. The
    // only shared arbitration is the durable reservation/native token fixture.
    const ownGate=()=>{let pending=Promise.resolve();return fn=>{const p=pending.then(fn);pending=p.catch(()=>{});return p;};};
    let enteredResolve,releaseOld,lateResolve,lateReject,secondEnteredResolve,releaseNew,newDoneResolve,newDoneReject;
    const entered=new Promise(r=>{enteredResolve=r;}),hold=new Promise(r=>{releaseOld=r;}),late=new Promise((r,j)=>{lateResolve=r;lateReject=j;});
    void late.catch(()=>{});
    const secondEntered=new Promise(r=>{secondEnteredResolve=r;}),holdNew=new Promise(r=>{releaseNew=r;});
    const newDone=new Promise((r,j)=>{newDoneResolve=r;newDoneReject=j;});void newDone.catch(()=>{});
    let oldBinding,newBinding,secondRun;
    const oldContract={...nativeContract,materialize:async(a,d,id,ctx)=>{
      nativeWrites++;oldBinding={a:copy(a),d:copy(d),id};enteredResolve();await hold;
      try{assert.equal(ctx.signal.aborted,true);const result=await attemptAdapter(a,d).materialize(id);lateResolve(result);return result;}
      catch(e){lateReject(e);throw e;}
    }};
    const newContract={...nativeContract,materialize:async(a,d,id)=>{
      nativeWrites++;newBinding={a:copy(a),d:copy(d),id};secondEnteredResolve();await holdNew;
      try{newDoneResolve(await attemptAdapter(a,d).materialize(id));}catch(e){newDoneReject(e);throw e;}
      throw Error('synthetic second effect ACK lost');
    }};
    const firstDispatcher=named.createNamedDispatch({...options,serialize:ownGate(),journal:orchestration.createJournalOrchestrator({...orchestratorOptions,nativeAttempt:oldContract})});
    const secondDispatcher=named.createNamedDispatch({...options,serialize:ownGate(),journal:orchestration.createJournalOrchestrator({...orchestratorOptions,nativeAttempt:newContract})});
    const firstRun=firstDispatcher.invokeJournaled(request,context);
    try{
      await Promise.race([entered,firstRun.then(()=>{if(!oldBinding)throw Error('first attempt never reached materializer');})]);
      const pending=await firstRun;terminalAck(pending);assert.equal(pending.status,'pending_confirmation');
      assert(oldBinding);assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(rotateCount,1);assert.equal(nativeWrites,1);
      assert.equal((await src(inventory)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),g);
      const stable=await reservationRead(oldBinding.a.binding);assert.equal(stable.reservationId,oldBinding.a.reservationId);
      secondRun=secondDispatcher.invokeJournaled(request,context);
      await Promise.race([secondEntered,secondRun.then(()=>{if(!newBinding)throw Error('second attempt never reached materializer');})]);
      assert.notEqual(newBinding.id,oldBinding.id);assert.equal(newBinding.a.reservationId,stable.reservationId);
      // Hold the new materializer after token rotation but before committing;
      // the superseded original cannot write, even if its transport resumes.
      releaseOld();assert.equal((await late).status,'stale');
      assert.equal((await src(inventory)).digest,base.digest);
      releaseNew();
      const observed=await secondRun;terminalAck(observed);
      assert(['pending_confirmation','committed_fixture_verified'].includes(observed.status));
      assert.equal((await newDone).status,'committed_fixture');
      // A lost second ACK can be classified only with independent readback.
      const committed=await secondDispatcher.invokeJournaled(request,context);terminalAck(committed);
      assert.equal(committed.status,'committed_fixture_verified');
      assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(rotateCount,2);assert.equal(nativeWrites,2);
      const final=await src(inventory),finalGuard=await src(q=>postgres.guard(q));assert.equal(final.digest,pin.proof.digest);assert.equal(finalGuard.revision,pin.proof.cursor);assert.equal(BigInt(finalGuard.revision)-BigInt(g.revision),3n);assert.equal(final.rows.get(receipts).size,1);
      const receipt=await receiptRead(oldBinding.a.binding);assert.equal(receipt.state,'committed');assert.equal(receipt.nativeProof.reservationId,stable.reservationId);
      const duplicate=await firstDispatcher.invokeJournaled(request,context);terminalAck(duplicate);assert.equal(duplicate.status,'committed_fixture_verified');assert.equal(nativeWrites,2);
    }finally{releaseOld();releaseNew();await Promise.allSettled([firstRun,...(oldBinding?[late]:[]),...(secondRun?[secondRun]:[]),...(newBinding?[newDone]:[])]);}
    return;
  }
  const restart=()=>named.createNamedDispatch({...options,journal:orchestration.createJournalOrchestrator(orchestratorOptions)});
  const retryRequest=nativeCalendar?{type:'calendar-refresh',operation:calendarIntent(first,fixedTime),expectedHead:copy(pin),time:fixedTime}:
    nativeLayout?{type:nativeLayoutCreate?'layout-create':'layout-update',operation:nativeLayoutCreate?createLayoutIntent(first,fixedTime):layoutIntent(first,fixedTime),expectedHead:copy(pin),time:fixedTime}:
    nativeWarning?{type:'cloud-warning-enable',operation:warningIntent(first,fixedTime,sha(initialPrefs.data)),expectedHead:copy(pin),time:fixedTime}:request;
  const execute=async()=>{
    const dispatcher=restart();
    let out;
    if(nativeCalendar)out=await serviceBinding.createApplicationServices({...appConfig,operations:dispatcher.api,calendarJournal:dispatcher.calendarJournal}).cloudCalendar.writeSnapshotJournaled(scope,retryRequest.operation.snapshot,retryRequest,context);
    else if(nativeLayout)out=await serviceBinding.createApplicationServices({...appConfig,operations:dispatcher.api,layoutJournal:dispatcher.layoutJournal}).phoneLayout.saveJournaled(scope,layoutInput,retryRequest,context);
    else if(nativeWarning)out=await serviceBinding.createTelemetryServices({...telemetryConfig,operations:dispatcher.api,warningJournal:dispatcher.warningJournal}).ops.enableCloudWarningJournaled(scope,retryRequest.operation.category,retryRequest.time,retryRequest,context);
    else out=await dispatcher.invokeJournaled(retryRequest,context);
    terminalAck(out);return out;
  };
  if(nativeCalendar){
    assert.equal((await stagedCalendar.writeSnapshotJournaled('e'.repeat(64),retryRequest.operation.snapshot,retryRequest,context)).status,'invalid_request');
    assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,calendarSnapshot(fixedTime+1000),retryRequest,context)).status,'invalid_request');
    assert.equal((await unverifiedCalendar.writeSnapshotJournaled(scope,retryRequest.operation.snapshot,retryRequest,context)).status,'unavailable_unqualified');
    for(const unsupported of [
      {type:'ops-metric-refresh',operation:retryRequest.operation},
      {type:'device-connected',operation:retryRequest.operation},
      {type:'ai-share-revoke',operation:retryRequest.operation}
    ])assert.equal((await restart().invokeJournaled({...unsupported,expectedHead:copy(pin),time:fixedTime},context)).status,'invalid_request');
    assert.equal(journalWrites+reserveWrites+rotateCount+nativeWrites,0);
  }
  if(nativeLayout){
    assert.equal((await stagedPrimary.saveJournaled('e'.repeat(64),layoutInput,retryRequest,context)).status,'invalid_request');
    assert.equal((await stagedPrimary.saveJournaled(scope,{...layoutInput,density:'normal'},retryRequest,context)).status,'invalid_request');
    assert.equal((await stagedPrimary.saveJournaled(scope,layoutInput,retryRequest,{})).status,'admission_unconfirmed');
    for(const unsupported of [
      {type:'ops-metric-refresh',operation:retryRequest.operation},
      {type:'device-connected',operation:retryRequest.operation},
      {type:'ai-share-revoke',operation:retryRequest.operation}
    ])assert.equal((await restart().invokeJournaled({...retryRequest,...unsupported},context)).status,'invalid_request');
    assert.equal(journalWrites+reserveWrites+rotateCount+nativeWrites,0);
  }
  if(nativeWarning){
    const attemptWarning=(candidate=retryRequest,auth=context,category=candidate.operation.category,time=candidate.time)=>stagedWarnings.enableCloudWarningJournaled(scope,category,time,candidate,auth);
    assert.equal((await attemptWarning(retryRequest,{})).status,'admission_unconfirmed');
    assert.equal((await stagedWarnings.enableCloudWarningJournaled('e'.repeat(64),'quota',fixedTime,retryRequest,context)).status,'invalid_request');
    assert.equal((await attemptWarning(retryRequest,context,'provider')).status,'invalid_request');
    assert.equal((await attemptWarning(retryRequest,context,'quota',fixedTime+1)).status,'invalid_request');
    for(const patch of [{enabled:false},{category:'__proto__'},{at:fixedTime+1},{scope:'e'.repeat(64)}])
      assert.equal((await attemptWarning({...retryRequest,operation:warningIntent(first,fixedTime,sha(initialPrefs.data),patch)})).status,'invalid_request');
    assert.equal((await attemptWarning({...retryRequest,operation:warningIntent(first,fixedTime,sha(initialPrefs.data),{owner:'e'.repeat(64)})})).status,'admission_unconfirmed');
    assert.equal((await unverifiedWarnings.enableCloudWarningJournaled(scope,'quota',fixedTime,retryRequest,context)).status,'unavailable_unqualified');
    // Validly shaped but stale predecessor or already enabled category is
    // not accepted. No reservation or native attempt can be created.
    const wrongBase={...retryRequest,operation:warningIntent(first,fixedTime,'0'.repeat(64))};
    assert.equal((await attemptWarning(wrongBase)).status,'pending_confirmation');
    const already={...retryRequest,operation:warningIntent(first,fixedTime,sha(initialPrefs.data),{category:'sync'})};
    assert.equal((await attemptWarning(already)).status,'pending_confirmation');
    assert.equal((await src(inventory)).digest,base.digest);
    for(const type of ['ops-metric-refresh','device-connected','ai-share-revoke'])assert.equal((await restart().invokeJournaled({...retryRequest,type},context)).status,'invalid_request');
    assert.equal(journalWrites+reserveWrites+rotateCount+nativeWrites,0);
  }
  // Simulate an orphan/collision in the request index. If its insert fails,
  // the history CAS must roll back with it; no accepted decision or effect.
  if(nativeOrphan){
   const orphan=bindingCodec().lookup(first),beforeRaw=raw();
   db.prepare('INSERT INTO request_binding VALUES(?,?)').run(orphan,'invalid-synthetic-cipher');
   assert.equal((await execute()).status,'pending_confirmation');
   assert.equal(raw(),beforeRaw);assert.equal(journalWrites,0);assert.equal(reserveWrites,0);
   assert.equal(nativeWrites,0);assert.equal(rotateCount,0);
   db.prepare('DELETE FROM request_binding WHERE id=?').run(orphan);
   // An independently verified retry protocol would be needed after a
   // failed CAS response. Never reopen this predecessor blindly.
   assert.equal((await execute()).status,'pending_confirmation');
   assert.equal(raw(),beforeRaw);assert.equal(journalWrites,0);assert.equal(reserveWrites,0);
   assert.equal(nativeWrites,0);assert.equal(rotateCount,0);
   return;
  }
  blockRotate=true;assert.equal((await execute()).status,'pending_confirmation');blockRotate=false;
  assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(nativeWrites,0);assert.equal(rotateCount,0);
  assert(db.prepare('SELECT cipher FROM request_binding WHERE id=?').get(bindingCodec().lookup(first))?.cipher,'request binding accepted before reopen');
  // Reopen the actual persistent fixture database. The independent acceptance
  // pin is still a synthetic test oracle, not a provider durability proof.
  db.close();db=new DatabaseSync(dbPath);
  const stored=db.prepare('SELECT id,cipher FROM request_binding').get(),decoded=lookupRequest(first);
  assert.equal(stored.id,bindingCodec().lookup(first));assert.notEqual(stored.id,first);
  assert(!stored.cipher.includes(first));assert(!stored.cipher.includes(scope));
  assert.deepEqual(decoded.request,retryRequest);assert.equal(decoded.decisionDigest,pin.decisionDigest);
  if(nativeCalendar||nativeLayout||nativeWarning){
    for(const unsupported of [{type:'ops-metric-refresh',operation:retryRequest.operation},
      {type:'device-connected',operation:retryRequest.operation},{type:'ai-share-revoke',operation:retryRequest.operation}]){
      const request={...retryRequest,...unsupported},binding={...decoded.binding,type:request.type,operationDigest:request.operation.digest,requestDigest:sha(JSON.stringify(request))};
      assert.throws(()=>bindingCodec().seal({binding,request,decisionDigest:decoded.decisionDigest}),/invalid request record/);
    }
    const different={...decoded.request,type:decoded.request.type==='layout-create'?'layout-update':'layout-create'};
    assert.throws(()=>bindingCodec().seal({...decoded,request:different}),/invalid request record/);
  }
  const corrupted=Buffer.from(stored.cipher,'base64');corrupted[20]^=1;
  db.prepare('UPDATE request_binding SET cipher=? WHERE id=?').run(corrupted.toString('base64'),stored.id);
  assert.equal((await execute()).status,'requires_conflict_resolution');
  db.prepare('DELETE FROM request_binding WHERE id=?').run(stored.id);
  assert.equal((await execute()).status,'requires_conflict_resolution');
  const mismatch=bindingCodec().seal({...decoded,binding:{...decoded.binding,qualificationId:'e'.repeat(64)}});
  db.prepare('INSERT INTO request_binding VALUES(?,?)').run(mismatch.id,mismatch.cipher);
  assert.equal((await execute()).status,'requires_conflict_resolution');
  db.prepare('UPDATE request_binding SET cipher=? WHERE id=?').run(stored.cipher,stored.id);
  assert.throws(()=>bindingCodec().open(second,stored.cipher),/./);
  const otherCodec=isolatedRequestBindingCodec({mode:'fixture',key:config.key,historyBinding:'e'.repeat(64),scope,owner});
  assert.throws(()=>otherCodec.open(first,stored.cipher),/./);
  const wrongKey=isolatedRequestBindingCodec({mode:'fixture',key:Buffer.alloc(32,9),historyBinding:seed.bindingDigest,scope,owner});
  assert.throws(()=>wrongKey.open(first,stored.cipher),/./);
  assert.throws(()=>bindingCodec().seal({...decoded,request:{...decoded.request,time:decoded.request.time+1}}),/invalid request record/);
  assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(nativeWrites,0);assert.equal(rotateCount,0);
  denyAttemptProof=true;assert.equal((await execute()).status,'pending_confirmation');denyAttemptProof=false;
  if(nativeLayout){denyNativeLayoutAdmission=true;assert.equal((await execute()).status,'pending_confirmation');denyNativeLayoutAdmission=false;}
  if(nativeWarning){denyNativeWarningAdmission=true;assert.equal((await execute()).status,'pending_confirmation');denyNativeWarningAdmission=false;}
  assert.equal(rotateCount,0);assert.equal(nativeWrites,0);
  blockDispatch=true;assert.equal((await execute()).status,'pending_confirmation');blockDispatch=false;
  assert.equal(rotateCount,1);assert.equal(nativeWrites,0);
  const old=lastNative;
  failNative=true;assert.equal((await execute()).status,'pending_confirmation');failNative=false;
  assert.equal(rotateCount,2);assert.equal(nativeWrites,1);
  assert.equal((await attemptAdapter(old.a,old.d).materialize(old.attemptId)).status,'stale');
  assert.equal((await src(inventory)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),g);
  const completed=await execute();assert.equal(completed.status,'committed_fixture_verified');
  assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(rotateCount,3);assert.equal(nativeWrites,2);
  assert.equal((await src(inventory)).digest,pin.proof.digest);
  denyAttemptProof=true;assert.equal((await execute()).status,'pending_confirmation');denyAttemptProof=false;
  assert.equal((await execute()).status,'committed_fixture_verified');
  const oldContract=named.createNamedDispatch({...options,journal:orchestration.createJournalOrchestrator({...orchestratorOptions,nativeAttempt:null})});
  assert.equal((await oldContract.invokeJournaled(retryRequest,context)).status,'requires_conflict_resolution');
  assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(rotateCount,3);assert.equal(nativeWrites,2);
  if(nativeCalendar){
    const final=await src(inventory),guard=await src(q=>postgres.guard(q)),verified=await history.capture(pin),decision=verified.decisions[0];
    assert.equal(decision.type,'calendar-refresh');assert.equal(final.digest,decision.proof.digest);assert.equal(guard.revision,decision.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(g.revision),3n);
    assert.deepEqual(final.rows.get(calendarTable).get(JSON.stringify({room_key:scope})).value,decision.effect.after);
    assert.deepEqual(final.rows.get(calendarTable).get(JSON.stringify({room_key:otherCalendar.room_key})).value,otherCalendar);
    assert.deepEqual(final.rows.get(receipts).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
    assert.equal(final.rows.get(receipts).size,1);assert.equal(final.rows.size,18);
  }
  if(nativeLayout){
    const final=await src(inventory),guard=await src(q=>postgres.guard(q)),verified=await history.capture(pin),decision=verified.decisions[0];
    assert.equal(decision.type,retryRequest.type);assert.equal(final.digest,decision.proof.digest);assert.equal(guard.revision,decision.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(g.revision),2n);
    assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,decision.effect.after);
    assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:otherLayout.room})).value,otherLayout);
    assert.deepEqual(final.rows.get(table).get(JSON.stringify({scope})).value,initialPrefs);
    assert.deepEqual(final.rows.get(receipts).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
    assert.equal(final.rows.get(receipts).size,1);assert.equal(final.rows.size,18);
  }
  if(nativeWarning){
    const final=await src(inventory),guard=await src(q=>postgres.guard(q)),verified=await history.capture(pin),decision=verified.decisions[0];
    assert.equal(decision.type,'cloud-warning-enable');assert.equal(final.digest,decision.proof.digest);assert.equal(guard.revision,decision.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(g.revision),3n);
    const before=JSON.parse(initialPrefs.data);
    assert.deepEqual(final.rows.get(table).get(JSON.stringify({scope})).value,decision.effect.after);
    assert.deepEqual(JSON.parse(decision.effect.after.data),{...before,cloud:{...before.cloud,quota:true}});
    assert.deepEqual(final.rows.get(table).get(JSON.stringify({scope:otherPrefs.scope})).value,otherPrefs);
    assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,initialLayout);
    assert.deepEqual(final.rows.get(receipts).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
    assert.equal(final.rows.get(receipts).size,1);assert.equal(final.rows.size,18);assert.equal(final.rows.get('ytmr_ops_metrics_v1').size,0);
  }
  return;
 }
 const committed=await alertIntent();
 assert.equal(committed.status,'committed_fixture_verified');terminalAck(committed);
 assert.equal(journalWrites,1);assert.equal(reserveWrites,1);assert.equal(nativeWrites,1);assert.equal(legacyBatches,1);
 const after=await src(inventory),afterGuard=await src(q=>postgres.guard(q));
 assert.equal(after.digest,pin.proof.digest);assert.equal(afterGuard.revision,pin.proof.cursor);assert.equal(BigInt(afterGuard.revision)-BigInt(g.revision),3n);
 assert.deepEqual(JSON.parse(after.rows.get(table).get(JSON.stringify({scope})).value.data),{...JSON.parse(initialPrefs.data),readAt:fixedTime});
 assert.equal(after.rows.get(receipts).size,1);
 const duplicate=await alertIntent();assert.equal(duplicate.status,'committed_fixture_verified');terminalAck(duplicate);
 assert.equal(nativeWrites,1);assert.equal(reserveWrites,1);assert.equal(journalWrites,1);
 if(delayedLayout||createLayout){const loaded=await manager.layout.load(scope);assert.equal(replicaCalls,0);if(delayedLayout){assert.equal(loaded.updated,version);assert.equal(loaded.layout.density,'normal');}else assert.equal(loaded.layout,null);}
 const legacyBeforeNext=legacyBatches;
 const nextTime=fixedTime+7000,next={type:warningEnable?'cloud-warning-enable':calendarRefresh?'calendar-refresh':createLayout?'layout-create':delayedLayout?'layout-update':'alert-mark-read',operation:warningEnable?warningIntent(second,nextTime,sha(after.rows.get(table).get(JSON.stringify({scope})).value.data)):calendarRefresh?calendarIntent(second,nextTime):createLayout?createLayoutIntent(second,nextTime):delayedLayout?layoutIntent(second,nextTime):intent(second,nextTime,sha(after.rows.get(table).get(JSON.stringify({scope})).value.data)),expectedHead:copy(pin),time:nextTime};
 const invokeNext=(request=next,auth=context)=>warningEnable?stagedWarnings.enableCloudWarningJournaled(scope,request.operation.category,request.time,request,auth):calendarRefresh?stagedCalendar.writeSnapshotJournaled(scope,request.operation.snapshot,request,auth):delayedLayout||createLayout?manager.layout.saveJournaled(scope,layoutInput,request,auth):alertIntent(request,auth);
 if(delayedLayout||createLayout){
  const wrongScope=await manager.layout.saveJournaled('e'.repeat(64),layoutInput,next,context);assert.equal(wrongScope.status,'invalid_request');
  const wrongLayout=await manager.layout.saveJournaled(scope,{...layoutInput,density:'normal'},next,context);assert.equal(wrongLayout.status,'invalid_request');
  const projectedScope=await manager.layout.saveJournaled(scope,layoutInput,{...next,toJSON:()=>({...next,operation:{...next.operation,scope:'e'.repeat(64)}})},context);
  assert.equal(projectedScope.status,'invalid_request');

  const noAuth=await invokeNext(next,{});assert.equal(noAuth.status,'admission_unconfirmed');
  assert.equal(nativeWrites,1);assert.equal(journalWrites,1);assert.equal(reserveWrites,1);
 }
 if(warningEnable){
  const previous=after.rows.get(table).get(JSON.stringify({scope})).value,expectedDigest=sha(previous.data);
  for(const patch of [{enabled:false},{category:'__proto__'},{at:nextTime+1}])assert.equal((await invokeNext({...next,operation:warningIntent(second,nextTime,expectedDigest,patch)})).status,'invalid_request');
  assert.equal((await invokeNext(next,{})).status,'admission_unconfirmed');
  assert.equal((await invokeNext({...next,operation:warningIntent(second,nextTime,expectedDigest,{scope:'e'.repeat(64)})})).status,'invalid_request');
  assert.equal((await stagedWarnings.enableCloudWarningJournaled('e'.repeat(64),'quota',nextTime,next,context)).status,'invalid_request');
  const foreign={...next,operation:warningIntent(second,nextTime,expectedDigest,{scope:'e'.repeat(64)})};
  assert.equal((await stagedWarnings.enableCloudWarningJournaled('e'.repeat(64),'quota',nextTime,foreign,context)).status,'admission_unconfirmed');
  assert.equal((await invokeNext({...next,operation:warningIntent(second,nextTime,'not-a-digest')})).status,'invalid_request');
  assert.equal((await stagedWarnings.enableCloudWarningJournaled(scope,'provider',nextTime,next,context)).status,'invalid_request');
  assert.equal((await stagedWarnings.enableCloudWarningJournaled(scope,'quota',nextTime+1,next,context)).status,'invalid_request');
  assert.equal((await stagedWarnings.enableCloudWarningJournaled(scope,'quota',nextTime,{...next,toJSON:()=>({...next,type:'alert-mark-read'})},context)).status,'invalid_request');
  assert.equal((await stagedWarnings.enableCloudWarningJournaled(scope,'quota',nextTime,{...next,toJSON:()=>({...next,operation:{...next.operation,scope:'e'.repeat(64)}})},context)).status,'invalid_request');
  assert.equal((await unverifiedWarnings.enableCloudWarningJournaled(scope,'quota',nextTime,next,context)).status,'unavailable_unqualified');
  assert.equal((await service.warningJournal.submit({...next,toJSON:()=>({...next,type:'alert-mark-read'})},context)).status,'invalid_request');
  assert.equal((await invokeNext({...next,operation:warningIntent(second,nextTime,expectedDigest,{owner:'e'.repeat(64)})})).status,'admission_unconfirmed');
  const wrongBase=await invokeNext({...next,operation:warningIntent(second,nextTime,'0'.repeat(64))});assert.equal(wrongBase.status,'pending_confirmation');terminalAck(wrongBase);
  assert.equal(journalWrites,1);assert.equal(nativeWrites,1);assert.equal(reserveWrites,1);
  const valid={...next,operation:warningIntent('32345678-1234-4234-8234-123456789abc',nextTime,expectedDigest)};
  gate=new Promise(resolve=>{gateRelease=resolve;});lateDone=new Promise((resolve,reject)=>{lateDoneResolve=resolve;lateDoneReject=reject;});void lateDone.catch(()=>{});
  try{
   delayNative=true;
   const pending=await invokeNext(valid);assert.equal(pending.status,'pending_confirmation');terminalAck(pending);
   assert.equal(journalWrites,2);assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);
   assert.equal((await src(inventory)).digest,after.digest);assert.deepEqual(await src(q=>postgres.guard(q)),afterGuard);
   assert.equal((await invokeNext(valid)).status,'pending_confirmation');assert.equal(nativeWrites,2);
  }finally{gateRelease();}
  await lateDone;
  const confirmed=await invokeNext(valid);assert.equal(confirmed.status,'committed_fixture_verified');terminalAck(confirmed);
  assert.deepEqual(lookupRequest(valid.operation.operationId).request,valid);
  const final=await src(inventory),guard=await src(q=>postgres.guard(q)),beforePrefs=JSON.parse(previous.data);
  assert.equal(final.digest,pin.proof.digest);assert.equal(guard.revision,pin.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(afterGuard.revision),3n);
  assert.deepEqual(JSON.parse(final.rows.get(table).get(JSON.stringify({scope})).value.data),{...beforePrefs,cloud:{...beforePrefs.cloud,quota:true}});
  assert.deepEqual(final.rows.get(table).get(JSON.stringify({scope:otherPrefs.scope})).value,otherPrefs);
  assert.equal(final.rows.get(receipts).size,2);
  const row=final.rows.get(receipts).get(JSON.stringify({name:'cloud-warning-enable-fixture:'+valid.operation.operationId})).value;
  assert.equal(JSON.parse(row.data).expectedDigest,expectedDigest);
  assert.equal((await invokeNext(valid)).status,'committed_fixture_verified');assert.equal(journalWrites,2);assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);
 }else if(calendarRefresh){
  assert.equal((await invokeNext({...next,operation:calendarIntent(second,nextTime,{expectedVersion:String(nextTime)})})).status,'invalid_request');
  assert.equal((await invokeNext(next,{})).status,'admission_unconfirmed');
  const unauthorized=await invokeNext({...next,operation:calendarIntent(second,nextTime,{scope:'e'.repeat(64)})});assert.equal(unauthorized.status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled('e'.repeat(64),next.operation.snapshot,next,context)).status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,null,next,context)).status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,{...next.operation.snapshot,items:[]},next,context)).status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,{...next.operation.snapshot,at:nextTime+1},next,context)).status,'invalid_request');
  const changedSnapshot={...next.operation.snapshot,items:[{...next.operation.snapshot.items[0],title:'Different synthetic appointment'}]};
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,changedSnapshot,next,context)).status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,next.operation.snapshot,{...next,toJSON:()=>({...next,operation:{...next.operation,snapshot:changedSnapshot}})},context)).status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,next.operation.snapshot,{...next,toJSON:()=>({...next,operation:{...next.operation,scope:'e'.repeat(64)}})},context)).status,'invalid_request');
  assert.equal((await stagedCalendar.writeSnapshotJournaled(scope,next.operation.snapshot,{...next,toJSON:()=>({...next,type:'layout-update'})},context)).status,'invalid_request');
  assert.equal((await service.calendarJournal.submit({...next,toJSON:()=>({...next,type:'layout-update'})},context)).status,'invalid_request');
  assert.equal((await unverifiedCalendar.writeSnapshotJournaled(scope,next.operation.snapshot,next,context)).status,'unavailable_unqualified');
  assert.equal(journalWrites,1);assert.equal(nativeWrites,1);assert.equal(reserveWrites,1);
  const wrongBase=await invokeNext({...next,operation:calendarIntent(second,nextTime,{expectedDigest:'0'.repeat(64)})});assert.equal(wrongBase.status,'pending_confirmation');terminalAck(wrongBase);
  assert.equal(journalWrites,1);assert.equal(nativeWrites,1);assert.equal(reserveWrites,1);
  // Use a distinct exact operation ID after failed synthetic candidate derivation.
  const valid={...next,operation:calendarIntent('32345678-1234-4234-8234-123456789abc',nextTime)};
  gate=new Promise(resolve=>{gateRelease=resolve;});lateDone=new Promise((resolve,reject)=>{lateDoneResolve=resolve;lateDoneReject=reject;});
  delayNative=true;
  const pending=await invokeNext(valid);assert.equal(pending.status,'pending_confirmation');terminalAck(pending);
  assert.equal(journalWrites,2);assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);
  assert.equal((await src(inventory)).digest,after.digest);assert.deepEqual(await src(q=>postgres.guard(q)),afterGuard);
  assert.equal((await invokeNext(valid)).status,'pending_confirmation');assert.equal(nativeWrites,2);
  gateRelease();await lateDone;
  const confirmed=await invokeNext(valid);assert.equal(confirmed.status,'committed_fixture_verified');terminalAck(confirmed);
  const binding=lookupRequest(valid.operation.operationId);assert.deepEqual(binding.request,valid);
  const final=await src(inventory),guard=await src(q=>postgres.guard(q));
  assert.equal(final.digest,pin.proof.digest);assert.equal(guard.revision,pin.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(afterGuard.revision),3n);
  assert.deepEqual(final.rows.get(calendarTable).get(JSON.stringify({room_key:'e'.repeat(64)})).value,otherCalendar);
  assert.deepEqual(final.rows.get(calendarTable).get(JSON.stringify({room_key:scope})).value,canonicalRow(calendarTable,{room_key:scope,at_ms:String(nextTime),data:JSON.stringify(calendarSnapshot(nextTime))}));
  assert.equal(final.rows.get(receipts).size,2);assert.equal((await invokeNext(valid)).status,'committed_fixture_verified');
  assert.equal(journalWrites,2);assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);
 }else if(createLayout){
  assert.equal(after.rows.get(layoutTable).has(JSON.stringify({room:scope})),false);
  // A once-valid historical head cannot authorize new layout creation even
  // if the layout row remains absent in both inventories.
  const stale={...next,operation:createLayoutIntent('32345678-1234-4234-8234-123456789abc',nextTime),expectedHead:request.expectedHead};
  const staleResult=await service.invokeJournaled(stale,context);assert.equal(staleResult.status,'pending_confirmation');terminalAck(staleResult);
  assert.equal(nativeWrites,1);assert.equal(journalWrites,1);assert.equal(reserveWrites,1);
  assert.equal((await src(inventory)).digest,after.digest);
  assert.deepEqual(await src(q=>postgres.guard(q)),afterGuard);
  const invalid={...next,operation:{...next.operation,expectedVersion:version}};
  assert.equal((await invokeNext(invalid)).status,'invalid_request');assert.equal(nativeWrites,1);
  const cross=await invokeNext({...next,operation:createLayoutIntent(first,nextTime)});assert.equal(cross.status,'requires_conflict_resolution');terminalAck(cross);assert.equal(nativeWrites,1);assert.equal(journalWrites,1);
  const completed=await invokeNext();assert.equal(completed.status,'committed_fixture_verified');terminalAck(completed);assert.equal(Object.hasOwn(completed,'updated'),false);assert.equal(Object.hasOwn(completed,'layout'),false);
  const final=await src(inventory),guard=await src(q=>postgres.guard(q));
  assert.equal(final.digest,pin.proof.digest);assert.equal(guard.revision,pin.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(afterGuard.revision),2n);
  const layout=final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value;
  assert.equal(layout.updated,String(nextTime));assert.deepEqual(JSON.parse(layout.layout),layouts.cleanLayout(layoutInput));
  assert.deepEqual(final.rows.get(layoutTable).get(JSON.stringify({room:otherLayout.room})).value,otherLayout);
  assert.equal(final.rows.get(receipts).size,2);assert.equal(nativeWrites,2);assert.equal(journalWrites,2);assert.equal(reserveWrites,2);
  const duplicate=await invokeNext();assert.equal(duplicate.status,'committed_fixture_verified');terminalAck(duplicate);assert.equal(nativeWrites,2);
  const latest=await history.capture(pin),r=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:semantic(latest.head),fixtureTime:nextTime+7000,key:config.key});
  assert.throws(()=>r.derive('layout-create',latest.data,createLayoutIntent('32345678-1234-4234-8234-123456789abc',nextTime+7000)),/conflict/);
 }else{
 if(delayedLayout){
  // Ignore the child abort intentionally, as a native network/DB callback
  // may complete after its local response deadline. A separate test gate
  // makes the late write deterministic instead of relying on sleeps.
  gate=new Promise(resolve=>{gateRelease=resolve;});
  lateDone=new Promise((resolve,reject)=>{lateDoneResolve=resolve;lateDoneReject=reject;});
  delayNative=true;
 }else failNative=true;
 const uncertain=await invokeNext();assert.equal(uncertain.status,'pending_confirmation');terminalAck(uncertain);assert.equal(Object.hasOwn(uncertain,'updated'),false);
 assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);assert.equal(journalWrites,2);
 assert.equal((await src(inventory)).digest,after.digest);assert.deepEqual(await src(q=>postgres.guard(q)),afterGuard);
 failNative=false;
 // The old native callback has not completed, but the named serial gate
 // was released. A new invocation must not reserve/dispatch again.
 const stillPending=await invokeNext();assert.equal(stillPending.status,'pending_confirmation');terminalAck(stillPending);
 assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);assert.equal(journalWrites,2);assert.equal(legacyBatches,legacyBeforeNext);
 if(!delayedLayout){
  const upgraded=named.createNamedDispatch({...options,journal:orchestration.createJournalOrchestrator({...orchestratorOptions,nativeAttempt:nativeContract})});
  const rejectLegacy=await upgraded.invokeJournaled(next,context);
  assert.equal(rejectLegacy.status,'requires_conflict_resolution');terminalAck(rejectLegacy);
  assert.equal(rotateCount,0);assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);assert.equal(journalWrites,2);
 }
 if(delayedLayout){
  // A pending native callback cannot poison or repopulate replica cache.
  failLegacyLoad=true;await assert.rejects(manager.layout.load(scope),/synthetic primary unavailable/);failLegacyLoad=false;
  assert.equal(replicaCalls,0);assert.equal(legacyBatches,legacyBeforeNext+1);
  assert.equal(lateSignal?.aborted,true);
  gateRelease();await lateDone;
  const completed=await invokeNext();
  assert.equal(completed.status,'committed_fixture_verified');terminalAck(completed);
  const final=await src(inventory),guard=await src(q=>postgres.guard(q));
  assert.equal(final.digest,pin.proof.digest);assert.equal(guard.revision,pin.proof.cursor);assert.equal(BigInt(guard.revision)-BigInt(afterGuard.revision),2n);
  assert.deepEqual(final.rows.get(table).get(JSON.stringify({scope})).value,after.rows.get(table).get(JSON.stringify({scope})).value);
  const layout=final.rows.get(layoutTable).get(JSON.stringify({room:scope})).value;
  assert.deepEqual(JSON.parse(layout.layout),layouts.cleanLayout(layoutInput));assert.equal(layout.updated,'9007199254740994');
  assert.equal(final.rows.get(receipts).size,2);
  assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);assert.equal(journalWrites,2);
 }

 }
 if(delayedLayout||createLayout||calendarRefresh||warningEnable){
  // A delayed retry of the first already committed operation after a second
  // materialized decision must not be called a conflicting write. No native
  // mutation, reservation or append occurs: actual PG inventory + guard
  // and exact receipt are checked against the full accepted history.
  const current=await src(inventory),currentGuard=await src(q=>postgres.guard(q));
  for(const [fault,status] of [['stale_head','requires_conflict_resolution'],['wrong_epoch','requires_conflict_resolution'],['unconfirmed','pending_confirmation'],[null,'committed_fixture_verified']]){
   historyProofFault=fault;
   const historical=await alertIntent(request);
   assert.equal(historical.status,status);terminalAck(historical);
   if(fault===null){
    assert.equal(Object.hasOwn(historical,'operationId'),false,'service result does not expose proof');
    const internal=await service.invokeJournaled(request,context);terminalAck(internal);
    assert.equal(internal.status,'committed_fixture_verified');assert.equal(internal.operationId,first);assert.equal(internal.nativeCursor,afterGuard.revision);
   }
   assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);assert.equal(journalWrites,2);
   assert.equal((await src(inventory)).digest,current.digest);assert.deepEqual(await src(q=>postgres.guard(q)),currentGuard);
  }
 }
 // A different provider/dialect is not eligible for these measured PG
 // cursor models, even if the legacy dispatcher can compile its SQL.
 lease={provider:'Turso',epoch:'1'};const unavailable=await invokeNext();assert.equal(unavailable.status,'unavailable_unqualified');terminalAck(unavailable);
 assert.equal(nativeWrites,2);assert.equal(reserveWrites,2);assert.equal(journalWrites,2);
});
}



