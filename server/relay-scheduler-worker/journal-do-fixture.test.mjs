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
export class LocalOnlyJournal extends JournalFixture {async fetch(req){if(new URL(req.url).pathname!=='/fixture-init')return super.fetch(req);const b=await req.json();validateJournalRecord(b.raw,this.ns);return this.ctx.storage.transactionSync(()=>{if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name IN ('journal_marker','journal_state','journal_nonce')").toArray().length)return new Response(null,{status:409});for(const sql of FIXTURE_DDL)this.sql.exec(sql);this.sql.exec('INSERT INTO journal_marker VALUES(1,?,0)',this.ns);this.sql.exec('INSERT INTO journal_state VALUES(1,?)',b.raw);return new Response(null,{status:201});});}}export default {fetch(){return new Response(null,{status:404});}};`;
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
