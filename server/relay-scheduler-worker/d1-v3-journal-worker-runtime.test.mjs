import {test} from 'node:test';
import {createHash,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from '../cloud-sqlite-v3-fixture.mjs';
import {createD1V3FixtureClient} from '../cloud-d1-v3-fixture-client.mjs';
import {d1V3JournalFixturePath,d1V3ControlFixtureDDL,d1V3AuthorityFixtureDDL} from '../cloud-d1-v3-fixture-worker.mjs';
import atomic from '../cloud-atomic.js';
import {journalFixtureName} from '../cloud-d1-v3-journal-fixture-worker.mjs';
import {localJournalStore} from './journal-do-fixture.mjs';
import {wrapWitness,isolatedJournalTransportContract as transport} from '../cloud-witness-journal.mjs';

import {buildD1V3FixtureBundle} from './d1-v3-fixture-bundle.mjs';


const NS='a'.repeat(64),GEN='b'.repeat(64),KEY='c'.repeat(64),MIG='d'.repeat(64),TRANSFER='e'.repeat(64);
const PRIOR='9007199254740993',EPOCH='9007199254740994',AUDIENCE='local-d1-v3-journal-worker';
const WORKER_URL='https://local-v3-journal.example.workers.dev'+d1V3JournalFixturePath;
const DEVICE={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
const GUARD='ytmr_portable_writer_guard_v1',TICKET='ytmr_portable_writer_ticket_v1';
const op=(sql,params=[])=>({sql,params}),raw=JSON.stringify,sha=x=>createHash('sha256').update(x).digest('hex');
const pointer=x=>({index:x.index,epoch:x.epoch,digest:sha(raw(x)),raw:raw(x)});
// Initialization is a LOCAL TEST-ONLY subclass, not a deployable DO route.
const journalEntry=`import {JournalFixture,FIXTURE_DDL} from './relay-scheduler-worker/journal-do-fixture.mjs';import {validateJournalRecord} from './cloud-witness-journal.mjs';
export class LocalOnlyJournal extends JournalFixture {async fetch(req){if(new URL(req.url).pathname!=='/fixture-init')return super.fetch(req);const b=await req.json();validateJournalRecord(b.raw,this.ns);return this.ctx.storage.transactionSync(()=>{if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name IN ('journal_marker','journal_state','journal_nonce')").toArray().length)return new Response(null,{status:409});for(const sql of FIXTURE_DDL)this.sql.exec(sql);this.sql.exec('INSERT INTO journal_marker VALUES(1,?,0)',this.ns);this.sql.exec('INSERT INTO journal_state VALUES(1,?)',b.raw);return new Response(null,{status:201});});}}export default {fetch(){return new Response(null,{status:404});}};`;
test('actual bundled D1 HTTP Worker requires authenticated committed independent DO journal; no fallback or unsafe writes',async()=>{
 const {script:appScript}=await buildD1V3FixtureBundle({journalRequired:true}),{script:journalScript}=await buildD1V3FixtureBundle({localTestEntry:journalEntry});
 const dir=await mkdtemp(join(tmpdir(),'ytmr-d1-v3-journal-http-')),now=Date.now(),rootKey=randomBytes(32).toString('hex'),readKey=randomBytes(32).toString('hex');
 const common={modules:true,compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat']};
 // Separate local workers: the data-plane worker receives ONLY the read key.
 // Local persistence/bindings are independent instances, not provider-level
 // disaster-resilience proof (D1 and DO share Cloudflare failure domain).
 const mf=new Miniflare(convertV4MiniflareOptions({resourcePersistencePath:dir,telemetry:{enabled:false},workers:[
 {...common,name:'d1-journal-app',script:appScript,
 d1Databases:{D1_V3_APP_DB:'journal-app-db',D1_V3_CONTROL_DB:'journal-control-db',D1_V3_AUTHORITY_DB:'journal-authority-db'},
 durableObjects:{D1_V3_JOURNAL:{className:'LocalOnlyJournal',scriptName:'journal-store',useSQLite:true}},
 bindings:{D1_V3_ENABLED:'1',D1_V3_JOURNAL_ENABLED:'1',D1_V3_NAMESPACE:NS,D1_V3_GENERATION:GEN,D1_V3_HMAC_KEY:KEY,D1_V3_AUDIENCE:AUDIENCE,D1_V3_JOURNAL_READ_KEY:readKey,D1_V3_START_MS:String(now-1000),D1_V3_END_MS:String(now+600000)}},
 {...common,name:'journal-store',script:journalScript,durableObjects:{JOURNAL:{className:'LocalOnlyJournal',useSQLite:true}},
 bindings:{JOURNAL_FIXTURE_NAMESPACE:NS,JOURNAL_FIXTURE_KEY:rootKey,JOURNAL_FIXTURE_READ_KEY:readKey}}
 ]}));
 try{
  const appRun=atomic.d1(await mf.getD1Database('D1_V3_APP_DB','d1-journal-app')),controlRun=atomic.d1(await mf.getD1Database('D1_V3_CONTROL_DB','d1-journal-app')),authorityRun=atomic.d1(await mf.getD1Database('D1_V3_AUTHORITY_DB','d1-journal-app'));
  await appRun(sqliteV3FixtureSchema('d1',{generationBound:true}));
  await appRun([op('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)',[NS,'Cloudflare D1']),op('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?)',[NS,GEN]),op('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10',[PRIOR])]);
  await controlRun(d1V3ControlFixtureDDL.map(sql=>op(sql)));await controlRun([op('INSERT INTO v3_fixture_control_identity VALUES(1,?,?,?)',['ytmr-d1-v3-control-fixture',NS,GEN])]);
  await authorityRun(d1V3AuthorityFixtureDDL.map(sql=>op(sql)));await authorityRun([op('INSERT INTO v3_fixture_authority_identity VALUES(1,?,?,?)',['ytmr-d1-v3-authority-fixture',NS,GEN])]);
  const native=sqliteV3Fixture({namespace:NS,provider:'Cloudflare D1',runAtomic:appRun,readAuthority:async()=>null,fixtureGeneration:GEN});
  const {p}=await native.captureFixtureCheckpoint();await appRun([op('UPDATE '+GUARD+' SET digest=?',[p.digest])]);
  const legacyEpoch=String(BigInt(PRIOR)-1n),legacy={migrationId:MIG,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Supabase',epoch:legacyEpoch,checkpoint:p};
  const retirement={namespace:NS,migrationId:MIG,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,
   legacySource:legacy.source,legacyEpoch,retiredEpoch:PRIOR,checkpoint:p,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:PRIOR,phase:'retired_v2:'+MIG,checkpointDigest:p.digest,proofDigest:'4'.repeat(64)}]))};
  const pending={version:3,namespace:NS,index:'2',phase:'pending',epoch:EPOCH,owner:'Cloudflare D1',legacy,retirement,checkpoint:p,
   transfer:{id:TRANSFER,from:null,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:p}},active={...pending,index:'3',phase:'active'};
  const claim={namespace:NS,migrationId:MIG,epoch:EPOCH,transferId:TRANSFER,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:p};
  await authorityRun([op('INSERT INTO v3_fixture_authority_record VALUES(1,?)',[raw(pending)])]);
  const A={namespace:NS,transport,failureDomain:'separate-local-d1-authority',read:async()=>{const [r]=await authorityRun([op('SELECT raw FROM v3_fixture_authority_record WHERE id=1')]);return r[0].raw;},
   cas:async(a,b)=>{const [r]=await authorityRun([op('UPDATE v3_fixture_authority_record SET raw=? WHERE id=1 AND raw=? RETURNING id',[b,a])]);return r.length===1&&r[0].id===1;}};
  const ns=await mf.getDurableObjectNamespace('JOURNAL','journal-store'),id=ns.idFromName(journalFixtureName(NS,GEN)),stub=ns.get(id);
  const J=localJournalStore({namespace:NS,stub,rootKey,nonceFactory:()=>randomBytes(32).toString('hex')});
  const c=createD1V3FixtureClient({url:WORKER_URL,audience:AUDIENCE,namespace:NS,generation:GEN,key:KEY,journalRequired:true,budget:{reserve:async cost=>{assert.deepEqual(cost,{workerRequests:1,nativeBatches:32,journalReads:24});return true;}},fetchImpl:(u,i)=>mf.dispatchFetch(u,i)});
  // Synthetic authority is valid but no journal: no raw fallback.
  await assert.rejects(c.activate(claim));assert.deepEqual((await appRun([op('SELECT phase FROM '+GUARD)]))[0],[{phase:'standby'}]);
  const j0={version:1,namespace:NS,sequence:'1',phase:'committed',committed:pointer(pending),proposal:null};
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:raw(j0)})})).status,201);
  assert.equal(await c.activate(claim),true);
  const witness=wrapWitness({namespace:NS,authorityStore:A,journalStore:J,verifyPending:async()=>false});
  assert.equal(await witness.cas(raw(pending),raw(active)),true);
  assert.equal(await c.verifyActiveSchema(claim),true);
  await c.invoke(claim,'insertDevice',[DEVICE]);assert.deepEqual(await c.invoke(claim,'lookupDevice',[DEVICE.id]),DEVICE);
  // Journal remains active while authority is changed to an exact older tuple.
  await authorityRun([op('UPDATE v3_fixture_authority_record SET raw=?',[raw(pending)])]);
  await assert.rejects(c.invoke(claim,'revokeDevice',[DEVICE.id]));
  await authorityRun([op('UPDATE v3_fixture_authority_record SET raw=?',[raw(active)])]);
  const j=JSON.parse(await J.read()),sealed={...active,index:'4',phase:'sealed',checkpoint:{...p,revision:'11'}};
  const proposal={...j,sequence:String(BigInt(j.sequence)+1n),phase:'pending',proposal:pointer(sealed)};
  assert.equal(await J.cas(raw(j),raw(proposal)),true);
  await assert.rejects(c.invoke(claim,'revokeDevice',[DEVICE.id]));
  await assert.rejects(c.inspect(),'journal-required fixture also gates read-only protocol operations');
  assert.equal(await J.read(),raw(proposal),'no finalization by data worker');
  const [guard,devices,tickets]=await appRun([op('SELECT CAST(revision AS TEXT) AS revision,phase FROM '+GUARD),op('SELECT id FROM ytmr_devices_v1'),op('SELECT count(*) AS n FROM '+TICKET)]);
  assert.deepEqual(guard,[{revision:'11',phase:'active'}]);assert.deepEqual(devices,[{id:DEVICE.id}]);assert.equal(tickets[0].n,0);
  // Exactly eight accepted authenticated operations; never relax native cap.
  const [nonceRows]=await controlRun([op('SELECT count(*) AS n FROM v3_fixture_requests')]);assert.equal(nonceRows[0].n,8);
 }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
