import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import portable from './cloud-portable.js';
import fencing from './cloud-sqlite-fence.js';
import atomic from './cloud-atomic.js';
const {migration,schemaVersion,statements}=portable,{GUARD,TICKET}=fencing;
const ID='ytmr_v3_fixture_identity',RECEIPT='ytmr_v3_fixture_receipt',ns='a'.repeat(64),scope='b'.repeat(64),prior='9007199254740993';
function native(t,provider,authority,{seed={ytmr_ops_prefs_v1:[{scope,data:'{"old":true}'}]},priorEpoch=prior,revision='10'}={}){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const dialect=provider==='Turso'?'turso':'d1';
  const ddl=sqliteV3FixtureSchema(dialect);
  // Seed real application schema before mutation trigger installation.
  for(const x of migration(schemaVersion,dialect))db.exec(x.sql);
  for(const [table,rows] of Object.entries(seed))for(const row of rows){const x=statements(dialect,table).upsert(row);db.prepare(x.sql).run(...x.params);}
  for(const x of ddl.slice(migration(schemaVersion,dialect).length))db.exec(x.sql);
  db.prepare('INSERT INTO '+ID+' VALUES(1,?,?)').run(ns,provider);
  db.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=CAST(? AS INTEGER)').run(priorEpoch,revision);
  let loss=false,lossWhen=null,hook=null,count=0,offline=false;
  const emulate=async batch=>{
    count++;if(offline)throw Error('Synthetic source transport offline');if(hook){const fn=hook;hook=null;await fn(batch);}
    db.exec('BEGIN IMMEDIATE');let rows;
    try{rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
    if(loss||lossWhen?.(batch)){loss=false;lossWhen=null;throw Error('Synthetic lost batch ACK');}return rows;
  };
  const binding={withSession(kind){assert.equal(kind,'first-primary');return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(batch){return (await emulate(batch)).map(results=>({success:true,results}));}};}};
  async function hrana(payload){
    count++;if(offline)throw Error('Synthetic source transport offline');if(hook){const fn=hook;hook=null;await fn(payload);}
    const step_results=[],step_errors=[];
    const ok=c=>!c||c.type==='not'?!c||!ok(c.cond):!!step_results[c.step]&&!step_errors[c.step];
    for(const {condition,stmt} of payload.steps){
      if(!ok(condition)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);
        const args=(stmt.args||[]).map(a=>a.type==='integer'?BigInt(a.value):a.type==='null'?null:a.value);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(row=>cols.map(({name})=>{const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};}));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    if(loss||lossWhen?.(payload.steps.map(x=>x.stmt))){loss=false;lossWhen=null;throw Error('Synthetic lost batch ACK');}return {step_results,step_errors};
  }
  const runAtomic=provider==='Turso'?atomic.turso(hrana):atomic.d1(binding);
  const make=()=>sqliteV3Fixture({namespace:ns,provider,runAtomic,readAuthority:authority});
  return {db,make,adapter:make(),runAtomic,offline:v=>offline=v,lose:()=>loss=true,loseWhen:fn=>lossWhen=fn,hook:fn=>hook=fn,count:()=>count};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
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
function store(t,domain,initial){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE singleton(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
  db.prepare('INSERT INTO singleton VALUES(1,?)').run(initial);
  let calls=0,reads=0,offline=false,fail=new Set(),lose=new Set();
  const read=()=>db.prepare('SELECT body FROM singleton WHERE id=1').get()?.body;
  return {namespace,transport,failureDomain:domain,async read(){reads++;if(offline)throw Error('offline');return read();},async cas(a,b){if(offline)throw Error('offline');const n=++calls;if(fail.delete(n))throw Error('before commit');const changed=db.prepare('UPDATE singleton SET body=? WHERE id=1 AND body=?').run(b,a).changes===1;if(lose.delete(n))throw Error('lost ACK');return changed;},
    get raw(){return read();},get calls(){return calls;},get reads(){return reads;},fail(n=calls+1){fail.add(n);},lose(n=calls+1){lose.add(n);},restore(x){db.prepare('UPDATE singleton SET body=? WHERE id=1').run(x);},remove(){db.exec('DELETE FROM singleton');},set offline(v){offline=v;}};
}
for(const selected of ['Neon','Supabase','Cloudflare D1','Turso'])test('full isolated single-survivor migration chain, 18 canonical tables and nine services on '+selected,async t=>{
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
  const committed=J.raw;
  L.restore(pendingLegacy);await assert.rejects(make().start(),/committed legacy/);await assert.rejects(make().recoverPending(),/committed legacy/);
  L.restore(committedLegacy);A.restore(retired);await assert.rejects(make().recoverPending(),/mismatch/);A.restore(v3);
  J.restore(marker);await assert.rejects(make().start(),/mismatch/);J.restore(committed);
  assert.equal((await make().recoverPending()).status,'committed');assert.equal(A.calls,authorityCalls);
  // Compose the exact real retired legacy seal with a separate actual
  // embedded PostgreSQL standby and the normal, lineage-gated independent
  // journal. There is no Neon adapter or old PG access after this point.
  assert.equal(JSON.parse(A.raw).owner,null);assert.notEqual(pending,committed);
  const {createPendingVerifier,createCoordinator}=await import('./cloud-witness-coordinator.mjs');
  const {createPortableRuntime}=await import('./cloud-portable-runtime.mjs');
  let supabase,oldReads=0,lost=null;
  const noLegacy=async()=>{oldReads++;throw Error('Legacy provider offline');};
  const nativeWitness=make().runtimeWitness(p=>createPendingVerifier({namespace,adapters:{[selected]:supabase},verifyRetirement:noLegacy})(p));
  const nativeOptions={priorEpoch:'8',revision:cp.revision,seed:{ytmr_devices_v1:[{id:device.id,data:JSON.stringify(device)}]}};
  const authority=async()=>JSON.parse(await nativeWitness.read());
  const pgSelected=selected==='Neon'||selected==='Supabase';
  let f;
  if(pgSelected){
    const {pgV3Fixture}=await import('./cloud-pg-v3-fixture.mjs');
    supabase=await pgV3Fixture({...nativeOptions,namespace,provider:selected,readAuthority:authority,
      loseAck:kind=>{if(lost!==kind)return false;lost=null;return true;}});
    t.after(()=>supabase.close());
  }else{
    f=native(t,selected,authority,nativeOptions);supabase=f.adapter;
    const restored=await supabase.captureFixtureCheckpoint();assert.deepEqual(restored.p,cp);f.db.prepare('UPDATE '+GUARD+' SET digest=?').run(cp.digest);
  }
  assert.equal(cp.tables,18);
  assert.equal(await supabase.verifySeal('8',cp),true,'restored native canonical digest must exactly match migrated source');
  db.Neon.transaction=noLegacy;db.Supabase.transaction=noLegacy;
  const {default:calendar}=await import('./calendar-neon.js'),{Readable}=await import('node:stream');
  const room=calendar.roomKey(token),secret='synthetic-chain-secret';
  let rawCalls=0,at=Date.now();
  const chainOptions={namespace,authorityStore:A,legacyJournal:L,bootstrapJournal:J,legacyReceiptDigest:sha(committedLegacy),marker};
  // Every non-survivor has an explicitly unavailable transport boundary;
  // the selected adapter is the actual native local fixture. No hosted
  // service or production adapter is involved.
  const names=['Neon','Supabase','Cloudflare D1','Turso'];
  const methods=['inspect','verifySeal','activate','freeze','invoke','verifyActiveSchema'];
  let survivorOnline=true,offlineDispatches=0;
  const adapters=Object.fromEntries(names.map(name=>[name,Object.freeze({transport:supabase.transport,productionEligible:false,
    ...Object.fromEntries(methods.map(method=>[method,(...args)=>{
      if(name!==selected||!survivorOnline){offlineDispatches++;throw Error('Synthetic provider offline');}
      return supabase[method](...args);
    }]))})]));
  const makeRuntime=(options={})=>createPortableRuntime({chainOptions,adapters,
    measure:async provider=>({provider,health:provider===selected&&survivorOnline?'healthy':'offline',quotaSource:'provider',quotaVerified:true,checkedAt:at,remainingFraction:.8,latencyMs:1}),
    id:()=> '9'.repeat(64),now:()=>at,cooldownMs:1000,pcCode:()=>secret,calendarSecure:()=>true,isOnline:()=>true,onRawQuery:()=>{rawCalls++;},...options});
  assert.throws(()=>createPortableRuntime({chainOptions,adapters:{[selected]:{...supabase,productionEligible:true}},measure:async()=>{},pcCode:()=>'',calendarSecure:()=>false}),/isolated/);
  const assembled=makeRuntime();assert.equal(assembled.productionEligible,false);
  await assert.rejects(assembled.withServices(()=>assert.fail('unverified registry exposed')),/unavailable/);
  assert.equal((await assembled.tick()).reason,'cooldown');at+=1000;
  assert.equal((await assembled.tick()).reason,'selected_verified_candidate');assert.equal(JSON.parse(A.raw).phase,'pending');
  await assert.rejects(assembled.withServices(()=>assert.fail('pending registry exposed')),/unavailable/);
  if(pgSelected)lost='activate';else f.loseWhen(batch=>batch.some(x=>x.sql.startsWith('INSERT INTO '+RECEIPT)));assert.equal((await assembled.tick()).status,'active_fixture_verified');assert.equal(JSON.parse(A.raw).phase,'active');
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
  assert.equal(oldReads,0);assert.equal(rawCalls,0);
  await assembled.close();const cold=makeRuntime();assert.equal((await cold.tick()).status,'active_fixture_verified');
  await cold.withServices(async s=>{assert.equal((await s.cloudDevices.lookup(device.id)).calendar,true);assert.equal((await s.phoneLayout.load(room)).layout.landing,'dashboard');});
  const beforeOutage=await supabase.inspect(),beforeAuthority=A.raw,beforeJournal=J.raw;
  survivorOnline=false;
  assert.equal((await cold.tick()).status,'protected');
  for(const service of ['cloudDevices','cloudCalendar','activity','aiShares','companionBackup','phoneLayout','listening','system','ops'])
    await assert.rejects(cold.withServices(s=>assert.fail(service+' exposed during full data outage')),/unavailable/);
  await cold.close();
  const afterRestart=makeRuntime();assert.equal((await afterRestart.tick()).status,'protected');
  await assert.rejects(afterRestart.withServices(()=>assert.fail('cold full outage exposes registry')),/unavailable/);
  assert.equal(A.raw,beforeAuthority);assert.equal(J.raw,beforeJournal);assert(offlineDispatches>0);
  survivorOnline=true;at+=1000;
  assert.deepEqual(await supabase.inspect(),beforeOutage);
  assert.equal((await afterRestart.tick()).status,'active_fixture_verified');
  await afterRestart.withServices(async s=>{assert.equal((await s.cloudDevices.lookup(device.id)).calendar,true);assert.equal((await s.phoneLayout.load(room)).layout.landing,'dashboard');});
  await afterRestart.close();
  // Verify a final canonical seal again after the same nine-service scenario;
  // capture checks the actual complete portable schema, not synthetic rows
  // standing in for tables. Empty real tables are part of the digest.
  const coordinator=createCoordinator({namespace,witness:nativeWitness,adapters,verifyRetirement:noLegacy});
  assert.equal((await coordinator.seal()).status,'sealed');
  const final=JSON.parse(await nativeWitness.read());
  assert.equal(final.phase,'sealed');assert.equal(final.owner,selected);assert.equal(final.checkpoint.tables,18);
  assert.equal(await supabase.verifySeal(final.epoch,final.checkpoint),true);
  // Independent canonical snapshot rehearsal, not an election: a native
  // SQLite v3 owner seals after actual named service writes; capture through
  // the existing source fence and current independent committed witness.
  // A separate synthetic SQLite archive retains the complete canonical
  // checkpoint while the original native source transport is unavailable.
  // The destination remains a separately authorized non-electable shadow.
  if(!pgSelected){
    const checkpoints=(await import('./cloud-checkpoints.js')).default;
    const sealedRaw=await make().runtimeReadOnlyWitness().read();assert.equal(sealedRaw,JSON.stringify(final));
    const proof={ready:true,epoch:final.epoch,cursor:final.checkpoint.revision,digest:final.checkpoint.digest,schema:final.checkpoint.schema};
    const confirm=async supplied=>{
      if(!supplied||Object.keys(supplied).length!==Object.keys(proof).length||!Object.keys(proof).every(k=>Object.hasOwn(supplied,k)&&supplied[k]===proof[k]))return false;
      return await make().runtimeReadOnlyWitness().read()===sealedRaw;
    };
    const sourceDialect=selected==='Turso'?'turso':'d1';
    const saved=await recovery.captureSqliteSealed({provider:sourceDialect,runAtomic:f.runAtomic,proof,confirmSeal:confirm,budget:()=>true});
    assert.equal(saved.data.rows.size,18);assert.equal(saved.data.digest,final.checkpoint.digest);
    // Independently held local fixture archive, not real cloud storage.
    // Serialize canonical row text without parsing embedded JSON or int64.
    const archive=new DatabaseSync(':memory:');t.after(()=>archive.close());
    archive.exec('CREATE TABLE snapshot(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,digest TEXT NOT NULL)');
    const body=JSON.stringify({proof:saved.proof,data:{...saved.data,rows:[...saved.data.rows].map(([name,rows])=>[name,[...rows]])}});
    assert(Buffer.byteLength(body)<1024*1024);
    archive.prepare('INSERT INTO snapshot VALUES(1,?,?)').run(body,sha(body));
    function readArchive(){
      const entry=archive.prepare('SELECT body,digest FROM snapshot WHERE id=1').get();
      if(!entry||sha(entry.body)!==entry.digest)throw Error('Fixture archive digest mismatch');
      const value=JSON.parse(entry.body);
      value.data.rows=new Map(value.data.rows.map(([name,rows])=>[name,new Map(rows)]));
      return value;
    }
    // A different provider's local SQLite shadow with a stale initial row.
    const destinationDialect=selected==='Turso'?'d1':'turso';
    const targetDb=new DatabaseSync(':memory:');t.after(()=>targetDb.close());
    for(const x of [...migration(schemaVersion,destinationDialect),...checkpoints.provision()])targetDb.exec(x.sql);
    const seed=statements(destinationDialect,'ytmr_devices_v1').upsert({id:device.id,data:JSON.stringify(device)});
    targetDb.prepare(seed.sql).run(...seed.params);
    const targetAtomic=async batch=>{
      targetDb.exec('BEGIN IMMEDIATE');try{const result=batch.map(({sql,params})=>targetDb.prepare(sql).all(...params));targetDb.exec('COMMIT');return result;}
      catch(e){targetDb.exec('ROLLBACK');throw e;}
    };
    const target=recovery.createSqliteRecoveryTarget({provider:destinationDialect,runAtomic:targetAtomic,authorize:identity=>identity.provider===destinationDialect&&identity.eligible===false});
    const options={capture:async()=>readArchive(),confirm,target:target.target,authorizeTarget:identity=>identity.provider===destinationDialect&&identity.eligible===false,budget:()=>true};
    const before=await checkpoints.inspect(target.target),beforeInventory=(await checkpoints.inventory(target.target)).digest;
    survivorOnline=false;f.offline(true);
    await assert.rejects(supabase.inspect(),/offline/);
    const sourceCalls=f.count(),authorityBefore=A.raw,journalBefore=J.raw;
    // Local archive integrity or independently committed authority loss
    // blocks even this non-electable restoration; no alternate proof.
    archive.prepare('UPDATE snapshot SET body=?').run(body+' ');
    await assert.rejects(recovery.recoverPortable(options),/archive digest mismatch/);
    archive.prepare('UPDATE snapshot SET body=?').run(body);
    L.offline=true;
    await assert.rejects(recovery.recoverPortable(options),/offline/);
    L.offline=false;
    assert.deepEqual(await checkpoints.inspect(target.target),before);assert.equal((await checkpoints.inventory(target.target)).digest,beforeInventory);
    assert.equal(f.count(),sourceCalls);
    const recovered=await recovery.recoverPortable(options);
    assert.equal(recovered.eligible,false);assert.equal(recovered.mode,'shadow_recovery');
    assert.equal(recovered.tables,18);assert.equal(recovered.digest,final.checkpoint.digest);
    assert.equal((await checkpoints.inspect(target.target)).manifest.phase,'verified');
    assert.equal((await checkpoints.inventory(target.target)).digest,final.checkpoint.digest);
    const [[restoredDevice]]=await target.target.run([statements(destinationDialect,'ytmr_devices_v1').read({id:device.id})]);
    assert.equal(JSON.parse(restoredDevice.data).calendar,true);
    const [[restoredLayout]]=await target.target.run([statements(destinationDialect,'ytmr_phone_layout_v1').read({room})]);
    assert.equal(JSON.parse(restoredLayout.layout).landing,'dashboard');
    assert.equal((await recovery.recoverPortable(options)).batches,0);
    assert.equal(f.count(),sourceCalls,'complete canonical restore performs no source transport access');
    assert.equal(A.raw,authorityBefore);assert.equal(J.raw,journalBefore);
    assert.equal(targetDb.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name=?").get(GUARD).n,0,'shadow never receives writer guard');
  }

  assert.equal(oldReads,0);assert.equal(rawCalls,0);
});

