import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {wrapWitness,isolatedJournalTransportContract as transport} from '../cloud-witness-journal.mjs';
const namespace='a'.repeat(64),migrationId='b'.repeat(64),legacyWitnessDigest='c'.repeat(64),migrationWitnessDigest='d'.repeat(64),retiredWitnessDigest='9'.repeat(64);
const cp={revision:'100',digest:'e'.repeat(64),schema:1,tables:18};
const initial={
  version:3,namespace,index:'1',phase:'migration_read_only',epoch:'20',owner:null,
  legacy:{migrationId,witnessDigest:legacyWitnessDigest,migrationWitnessDigest,retiredWitnessDigest,source:'Supabase',epoch:'19',checkpoint:cp},
  retirement:null,checkpoint:cp,transfer:null
};
const mkFloor=name=>({epoch:'20',phase:'retired_v2:'+migrationId,checkpointDigest:cp.digest,proofDigest:createHash('sha256').update(name).digest('hex')});
const retired={...initial,index:'2',phase:'retired_read_only',retirement:{namespace,migrationId,legacyWitnessDigest,migrationWitnessDigest,retiredWitnessDigest,legacySource:'Supabase',
  legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:{Neon:mkFloor('Neon'),Supabase:mkFloor('Supabase')}}};
const pending=(target,nonce)=>({...retired,index:'3',phase:'pending',epoch:'21',owner:target,transfer:{id:nonce.repeat(64),from:null,target,priorEpoch:'20',checkpoint:cp}});
const raw=x=>JSON.stringify(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
const pointer=x=>({index:x.index,epoch:x.epoch,digest:digest(raw(x)),raw:raw(x)});
const initialJournal={version:1,namespace,sequence:'1',phase:'committed',committed:pointer(initial),proposal:null};

import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {localJournalStore} from './journal-do-fixture.mjs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
// Test-only entry explicitly provisions fixture state; real JournalFixture
// has no seeding or public route. All auth keys are random synthetic values.
const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const entry=`import {JournalFixture,FIXTURE_DDL} from './journal-do-fixture.mjs';import {validateJournalRecord} from '../cloud-witness-journal.mjs';
export class LocalOnlyJournal extends JournalFixture {async fetch(req){const p=new URL(req.url).pathname;
if(p==='/fixture-inject-trigger'){this.sql.exec("CREATE TRIGGER unexpected_trigger AFTER INSERT ON journal_nonce BEGIN UPDATE journal_state SET raw='corrupt'; END");return new Response(null,{status:201});}
if(p==='/fixture-state')return Response.json(this.sql.exec('SELECT raw FROM journal_state').toArray()[0].raw);
if(p==='/fixture-seed-nonces'){const b=await req.json();return this.ctx.storage.transactionSync(()=>{for(let i=0;i<b.count;i++)this.sql.exec('INSERT INTO journal_nonce VALUES(?,?)',i.toString(16).padStart(64,'0'),Date.now()+b.delta);return new Response(null,{status:201});});}if(new URL(req.url).pathname!=='/fixture-init')return super.fetch(req);const b=await req.json();validateJournalRecord(b.raw,this.ns);return this.ctx.storage.transactionSync(()=>{if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name IN ('journal_marker','journal_state','journal_nonce')").toArray().length)return new Response(null,{status:409});for(const sql of FIXTURE_DDL)this.sql.exec(sql);this.sql.exec('INSERT INTO journal_marker VALUES(1,?,0)',this.ns);this.sql.exec('INSERT INTO journal_state VALUES(1,?)',b.raw);return new Response(null,{status:201});});}}export default {fetch(){return new Response(null,{status:404});}};`;
test('authenticated exact local DO journal survives restart and only one preclaim can win',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-auth-journal-')),adir=await mkdtemp(join(tmpdir(),'ytmr-auth-authority-')),rootKey=randomBytes(32).toString('hex');
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-journal-auth-test',modulesRoot:server,modules:[
  {type:'ESModule',path:join(here,'journal-local-test-entry.mjs'),contents:entry},
  {type:'ESModule',path:join(here,'journal-do-fixture.mjs')},
  {type:'ESModule',path:join(server,'cloud-witness-journal.mjs')},
  {type:'CommonJS',path:join(server,'cloud-portable.js')}],compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],
  durableObjects:{JOURNAL:{className:'LocalOnlyJournal',useSQLite:true}},resourcePersistencePath:dir,bindings:{JOURNAL_FIXTURE_NAMESPACE:namespace,JOURNAL_FIXTURE_KEY:rootKey},telemetry:{enabled:false}}));
 let mf=start(),stub,db=new DatabaseSync(join(adir,'authority.sqlite'));
 db.exec('CREATE TABLE authority(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');db.prepare('INSERT INTO authority VALUES(1,?)').run(raw(initial));
 const bind=async()=>{const ns=await mf.getDurableObjectNamespace('JOURNAL');stub=ns.get(ns.idFromName('fixture-journal'));};
 const good=(nonceFactory=()=>randomBytes(32).toString('hex'),key=rootKey,target=stub,now=Date.now)=>localJournalStore({stub:target,namespace,rootKey:key,nonceFactory,now});
 let failBefore=false;
 const A={namespace,transport,failureDomain:'separate-local-sqlite-authority',read:async()=>db.prepare('SELECT raw FROM authority WHERE id=1').get().raw,cas:async(a,b)=>{
  if(failBefore){failBefore=false;throw Error('synthetic lost before commit');}
  return db.prepare('UPDATE authority SET raw=? WHERE id=1 AND raw=?').run(b,a).changes===1;
 }};
 const make=(allow=false,journal=good())=>wrapWitness({namespace,authorityStore:A,journalStore:journal,verifyPending:async()=>allow});
 try{
  await bind();await assert.rejects(good().read(),/unconfirmed/);
  assert.equal((await mf.dispatchFetch('https://fixture.invalid/v1/journal-fixture',{method:'POST',body:'{}'})).status,404);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:raw(initialJournal)})})).status,201);
  const invalidNonce='2'.repeat(64);
  await assert.rejects(good(()=>invalidNonce,'f'.repeat(64)).read(),/unconfirmed/);
  assert.equal(await good(()=>invalidNonce).read(),raw(initialJournal),'invalid auth does not consume nonce');
  const nonce='1'.repeat(64),replay=good(()=>nonce);
  assert.equal(await replay.read(),raw(initialJournal));await assert.rejects(replay.read(),/unconfirmed/);
  await assert.rejects(good(undefined,rootKey,stub,()=>Date.now()-60000).read(),/unconfirmed/);
  const tampered={fetch:async(...a)=>{const r=await stub.fetch(...a),s=await r.text();return new Response(s.replace('"productionEligible":false','"productionEligible":true'),{status:r.status,headers:r.headers});}};
  await assert.rejects(good(undefined,rootKey,tampered).read(),/unauthenticated/);
  assert.equal(await make().cas(raw(initial),raw(retired)),true);
  const a=pending('Turso','1'),b=pending('Cloudflare D1','2');
  const result=await Promise.allSettled([make().cas(raw(retired),raw(a)),make().cas(raw(retired),raw(b))]);
  assert.equal(result.filter(v=>v.status==='fulfilled'&&v.value===true).length,1);
  const winner=await A.read(),journal=JSON.parse(await good().read());
  assert.equal(journal.committed.raw,winner);assert.equal(journal.phase,'committed');
  await assert.rejects(good().cas(raw(journal),raw({...journal,sequence:'1'})),/sequence|rollback/i);
  await mf.dispose();db.close();mf=start();db=new DatabaseSync(join(adir,'authority.sqlite'));await bind();
  assert.equal(await make().read(),winner);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:raw(initialJournal)})})).status,409);
  await assert.rejects(good(()=>nonce).read(),/unconfirmed/);
  const state=JSON.parse(winner),active={...state,index:'4',phase:'active'};
  failBefore=true;await assert.rejects(make().cas(winner,raw(active)),/unconfirmed/);
  assert.equal(await A.read(),winner);
  await assert.rejects(make().recoverPending(),/unverified/);
  assert.equal((await make(true).recoverPending()).status,'confirmed');
  assert.equal(await make().read(),raw(active));
  const isolated=(await mf.getDurableObjectNamespace('JOURNAL')).get((await mf.getDurableObjectNamespace('JOURNAL')).idFromName('nonce-capacity'));
  assert.equal((await isolated.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:raw(initialJournal)})})).status,201);
  const capped=good(undefined,rootKey,isolated);
  // Actual SQLite nonce count is bounded under concurrent local calls, and
  // the journal pointer is unchanged by all authenticated reads.
  const cappedResults=await Promise.allSettled(Array.from({length:257},()=>capped.read()));
  assert.equal(cappedResults.filter(r=>r.status==='fulfilled'&&r.value===raw(initialJournal)).length,256);
  assert.equal(cappedResults.filter(r=>r.status==='rejected').length,1);
  assert.equal(await A.read(),raw(active));
 }finally{await mf.dispose();db.close();await Promise.all([rm(dir,{recursive:true,force:true}),rm(adir,{recursive:true,force:true})]);}
});

// Actual local Workerd durable-object journal + separate D1 native app and
// authority DB. The read key never has CAS or owner credential access.
test('actual local DO read-only journal gates native D1 activation and writes, rejects pending and mismatched authority',async()=>{
 const {createReadOnlyWitness,checkJournalCas}=await import('../cloud-witness-journal.mjs');
 const {localJournalReader}=await import('./journal-do-fixture.mjs');
 const {sqliteV3Fixture,sqliteV3FixtureSchema}=await import('../cloud-sqlite-v3-fixture.mjs');
 const {default:atomic}=await import('../cloud-atomic.js');
 const dir=await mkdtemp(join(tmpdir(),'ytmr-readonly-journal-d1-')),rootKey=randomBytes(32).toString('hex'),readKey=randomBytes(32).toString('hex'),generation=randomBytes(32).toString('hex');
 const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-local-readonly-journal-native-d1',modulesRoot:server,modules:[
 {type:'ESModule',path:join(here,'journal-local-test-entry.mjs'),contents:entry},
 {type:'ESModule',path:join(here,'journal-do-fixture.mjs')},
 {type:'ESModule',path:join(server,'cloud-witness-journal.mjs')},
 {type:'CommonJS',path:join(server,'cloud-portable.js')}],compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],
 durableObjects:{JOURNAL:{className:'LocalOnlyJournal',useSQLite:true}},d1Databases:{APP:'isolated-native-app',AUTHORITY:'isolated-authority'},
 resourcePersistencePath:dir,bindings:{JOURNAL_FIXTURE_NAMESPACE:namespace,JOURNAL_FIXTURE_KEY:rootKey,JOURNAL_FIXTURE_READ_KEY:readKey},telemetry:{enabled:false}}));
 const op=(sql,params=[])=>({sql,params});
 try{
  const appRun=atomic.d1(await mf.getD1Database('APP')),authorityRun=atomic.d1(await mf.getD1Database('AUTHORITY'));
  await appRun(sqliteV3FixtureSchema('d1',{generationBound:true}));
  await appRun([op('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)',[namespace,'Cloudflare D1']),
   op('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?)',[namespace,generation]),op('UPDATE ytmr_portable_writer_guard_v1 SET epoch=20,revision=10')]);
  const seed=sqliteV3Fixture({namespace,provider:'Cloudflare D1',fixtureGeneration:generation,runAtomic:appRun,readAuthority:async()=>null});
  const {p}=await seed.captureFixtureCheckpoint();await appRun([op('UPDATE ytmr_portable_writer_guard_v1 SET digest=?',[p.digest])]);
  const genesis={...retired,legacy:{...retired.legacy,checkpoint:p},retirement:{...retired.retirement,checkpoint:p,floors:Object.fromEntries(Object.entries(retired.retirement.floors).map(([name,f])=>[name,{...f,checkpointDigest:p.digest}]))},checkpoint:p};
  const next={...genesis,index:'3',phase:'pending',epoch:'21',owner:'Cloudflare D1',transfer:{id:'1'.repeat(64),from:null,target:'Cloudflare D1',priorEpoch:'20',checkpoint:p}};
  const claim={namespace,migrationId,epoch:'21',transferId:next.transfer.id,target:next.owner,priorEpoch:'20',checkpoint:p};
  const active={...next,index:'4',phase:'active'};
  await authorityRun([op('CREATE TABLE authority(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)'),op('INSERT INTO authority VALUES(1,?)',[raw(genesis)])]);
  let authorityReads=0;
  const A={namespace,transport,failureDomain:'separate-local-d1-authority',read:async()=>{authorityReads++;const [rows]=await authorityRun([op('SELECT raw FROM authority WHERE id=1')]);return rows[0].raw;},
    cas:async(before,after)=>{const [rows]=await authorityRun([op('UPDATE authority SET raw=? WHERE id=1 AND raw=? RETURNING id',[after,before])]);return rows.length===1&&rows[0].id===1;}};
  const ns=await mf.getDurableObjectNamespace('JOURNAL'),id=ns.idFromName('native-v3-read-journal'),stub=ns.get(id),objectId=id.toString();
  const initJournal={version:1,namespace,sequence:'1',phase:'committed',committed:pointer(genesis),proposal:null};
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:raw(initJournal)})})).status,201);
  const nonceFactory=()=>randomBytes(32).toString('hex');
  const J=localJournalStore({stub,namespace,rootKey,nonceFactory});
  const JR=localJournalReader({stub,namespace,readKey,objectId,nonceFactory});
  assert.equal(Object.hasOwn(JR,'cas'),false);
  const falseWriter=localJournalStore({stub,namespace,rootKey:readKey,nonceFactory});
  const claimJournal={...initJournal,sequence:'2',phase:'pending',proposal:pointer(next)};
  checkJournalCas(raw(initJournal),raw(claimJournal),namespace);
  await assert.rejects(falseWriter.cas(raw(initJournal),raw(claimJournal)),/unconfirmed/);
  await assert.rejects(localJournalReader({stub,namespace:'f'.repeat(64),readKey,objectId,nonceFactory}).read(),/unconfirmed/);
  await assert.rejects(localJournalReader({stub,namespace,readKey,objectId:ns.idFromName('another-object').toString(),nonceFactory}).read(),/unconfirmed/);
  const {createHmac,hkdfSync}=await import('node:crypto');
  const requestKey=Buffer.from(hkdfSync('sha256',Buffer.from(readKey,'hex'),Buffer.from(namespace,'hex'),'ytmr-journal-fixture-read-request-v1',32));
  const deniedNonce=nonceFactory(),stamp=String(Date.now()),payload=JSON.stringify({namespace,op:'cas',before:raw(initJournal),after:raw(claimJournal)});
  const signature=createHmac('sha256',requestKey).update(['ytmr-journal-fixture-read-request-v1',namespace,objectId,'POST','/v1/journal-fixture',stamp,deniedNonce,digest(payload)].join('\n')).digest('hex');
  assert.equal((await stub.fetch('https://fixture.invalid/v1/journal-fixture',{method:'POST',headers:{'x-journal-timestamp':stamp,'x-journal-nonce':deniedNonce,'x-journal-signature':signature},body:payload})).status,403);
  assert.equal(await localJournalReader({stub,namespace,readKey,objectId,nonceFactory:()=>deniedNonce}).read(),raw(initJournal),'denied CAS does not consume nonce');
  assert.equal(await JR.read(),raw(initJournal));
  const read=createReadOnlyWitness({namespace,authorityStore:A,journalStore:JR});
  assert.equal(Object.hasOwn(read,'cas'),false);
  assert.throws(()=>createReadOnlyWitness({namespace,authorityStore:A,journalStore:{...JR,failureDomain:A.failureDomain}}),/Independent/);
  assert.equal(await read.read(),raw(genesis));
  const writer=wrapWitness({namespace,authorityStore:A,journalStore:J,verifyPending:async()=>false});
  assert.equal(await writer.cas(raw(genesis),raw(next)),true);
  const adapter=sqliteV3Fixture({namespace,provider:'Cloudflare D1',fixtureGeneration:generation,runAtomic:appRun,readAuthority:async()=>JSON.parse(await read.read())});
  assert.equal(await adapter.activate(claim),true);
  assert.equal(await writer.cas(raw(next),raw(active)),true);
  const device={id:'a'.repeat(16),hash:'b'.repeat(64),token:'synthetic-journal-device-12345',created:1,lastSeen:2};
  await adapter.invoke(claim,'insertDevice',[device]);assert.deepEqual(await adapter.invoke(claim,'lookupDevice',[device.id]),device);
  // Authority rollback/mismatch is rejected before any application mutation.
  await authorityRun([op('UPDATE authority SET raw=?',[raw(next)])]);
  await assert.rejects(adapter.invoke(claim,'revokeDevice',[device.id]));
  await authorityRun([op('UPDATE authority SET raw=?',[raw(active)])]);
  const committed=JSON.parse(await JR.read()),sealed={...active,index:'5',phase:'sealed',checkpoint:{...p,revision:'11'}};
  const pendingSeal={...committed,sequence:String(BigInt(committed.sequence)+1n),phase:'pending',proposal:pointer(sealed)};
  assert.equal(await J.cas(raw(committed),raw(pendingSeal)),true);
  const before=authorityReads;
  await assert.rejects(read.read(),/pending/);assert.equal(authorityReads,before,'pending journal never reads or mutates authority');
  await assert.rejects(adapter.invoke(claim,'revokeDevice',[device.id]));
  assert.equal(await JR.read(),raw(pendingSeal),'read-only gate never finalizes pending journal');
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-inject-trigger',{method:'POST'})).status,201);
  await assert.rejects(JR.read(),/unconfirmed/);
  assert.equal(await (await stub.fetch('https://fixture.invalid/fixture-state')).json(),raw(pendingSeal),'unexpected trigger must not change ownership');
  for(const [label,count,delta,ownerOK] of [['owner-reserve',192,90000,true],['oversize-before-prune',257,-1000,false]]){
    const otherId=ns.idFromName(label),other=ns.get(otherId);
    assert.equal((await other.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:raw(initJournal)})})).status,201);
    assert.equal((await other.fetch('https://fixture.invalid/fixture-seed-nonces',{method:'POST',body:JSON.stringify({count,delta})})).status,201);
    const reader=localJournalReader({stub:other,namespace,readKey,objectId:otherId.toString(),nonceFactory});
    const owner=localJournalStore({stub:other,namespace,rootKey,nonceFactory});
    await assert.rejects(reader.read(),/unconfirmed/);
    if(ownerOK)assert.equal(await owner.read(),raw(initJournal));else await assert.rejects(owner.read(),/unconfirmed/);
  }

  const [guard,devices,tickets]=await appRun([op('SELECT CAST(revision AS TEXT) AS revision FROM ytmr_portable_writer_guard_v1'),op('SELECT id FROM ytmr_devices_v1'),op('SELECT count(*) AS n FROM ytmr_portable_writer_ticket_v1')]);
  assert.deepEqual(guard,[{revision:'11'}]);assert.deepEqual(devices,[{id:device.id}]);assert.equal(tickets[0].n,0);
 }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
