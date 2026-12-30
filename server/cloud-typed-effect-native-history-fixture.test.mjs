// Actual local PGlite native mixed type materialization. Test-only mocked
// database clock and synthetic local guard; no active production authority,
// hosted durability, operation ACK or replay API. Complete encrypted fixture
// history precedes each native mutation; recovery is to non-electable shadow.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import receipts from './cloud-receipts.js';
import layouts from './phone-layout.js';
import manager from './cloud-manager.js';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64);
const fixedTime=1800000000000,version='9007199254740993';
const layoutId='12345678-1234-4234-8234-123456789abc',alertId='22345678-1234-4234-8234-123456789abc';
const layoutTable='ytmr_phone_layout_v1',prefsTable='ytmr_ops_prefs_v1',receiptTable='ytmr_private_config_v1';
const initialLayout=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
const other='e'.repeat(64);
const otherLayout=canonicalRow(layoutTable,{room:other,layout:'{}',updated:'9007199254740994',lease_until:null});
const initialPrefs=canonicalRow(prefsTable,{scope,data:JSON.stringify({readAt:fixedTime-1,push:true,documents:false,calendar:true,cloud:{quota:false,provider:true,sync:true,routing:false,backup:true}})});
const otherPrefs=canonicalRow(prefsTable,{scope:other,data:JSON.stringify({readAt:7,push:false,documents:true,calendar:true})});
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const pack=d=>({...d,rows:[...d.rows].map(([n,r])=>[n,[...r]])});
const unpack=d=>({...d,rows:new Map(d.rows.map(([n,r])=>[n,new Map(r)]))});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(a,keys)=>a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
const sameProof=(a,b)=>exact(a,Object.keys(b))&&Object.keys(b).every(k=>a[k]===b[k]);
const key=Buffer.alloc(32,8),journalKey=Buffer.alloc(32,9);
const clockFor=sequence=>fixedTime+(sequence-1)*7000;
function intent(type,time){
 if(type==='layout-update'){
  const op={operationId:layoutId,scope,owner,expectedVersion:version,layout:layouts.cleanLayout(input)};
  return {...op,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(op)),expiresAt:time+60000};
 }
 const op={operationId:alertId,scope,owner,expectedDigest:sha(initialPrefs.data),readAt:time};
 return {...op,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(op))};
}
const registry=(head,time)=>createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head,fixtureTime:time,key});
const nextHead=d=>({sequence:d.logicalSequence,decisionDigest:d.decisionDigest,proof:d.proof});
const batch=q=>async list=>{const result=[];for(const {sql,params} of list)result.push(await q(sql,params));return result;};
for(const order of [['layout-update','alert-mark-read'],['alert-mark-read','layout-update']]){
test('mixed native legacy PG order '+order.join(' then ')+' and full non-electable shadow recovery',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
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
 const head={sequence:'0',decisionDigest:sha('synthetic pinned mixed root'),proof:{ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:schemaVersion}};
 // This journal is a local in-memory test database, with encrypted complete
 // seed and encrypted individual typed intent + registry decision before
 // each source transaction. Not a real durable distributed decision.
 const journal=new DatabaseSync(':memory:');t.after(()=>journal.close());const codec=manager.codec(journalKey);
 const rootContext='isolated-mixed-history-root:'+namespace+':'+generation+':'+head.decisionDigest;
 const entryContext=(seq,previous)=>'isolated-mixed-history-entry:'+namespace+':'+generation+':'+seq+':'+previous;
 journal.exec('CREATE TABLE root(id INTEGER PRIMARY KEY CHECK(id=1),cipher TEXT NOT NULL); CREATE TABLE history(seq INTEGER PRIMARY KEY CHECK(seq IN (1,2)),cipher TEXT NOT NULL)');
 journal.prepare('INSERT INTO root VALUES(1,?)').run(codec.seal(JSON.stringify(pack(base)),rootContext));
 function history(expectedCount){
  const root=journal.prepare('SELECT cipher FROM root WHERE id=1').get();if(!root)throw Error('missing root');
  let state=unpack(JSON.parse(codec.open(root.cipher,rootContext).toString())),previous=head;
  if(state.digest!==head.proof.digest)throw Error('root mismatch');
  const rows=journal.prepare('SELECT seq,cipher FROM history ORDER BY seq').all();
  if(rows.length!==expectedCount)throw Error('history length mismatch');
  const decisions=[];
  for(const [i,row] of rows.entries()){
   const sequence=i+1;if(row.seq!==sequence)throw Error('history gap');
   const e=JSON.parse(codec.open(row.cipher,entryContext(sequence,previous.decisionDigest)).toString());
   if(!exact(e,['type','time','operation','decision'])||e.type!==order[i]||e.time!==clockFor(sequence))throw Error('history binding mismatch');
   const d=registry(previous,e.time).open(e.type,state,e.operation,e.decision);
   if(d.logicalSequence!==String(sequence)||d.previousDecisionDigest!==previous.decisionDigest||d.nativeCursor.before!==previous.proof.cursor||
      d.productionEligible!==false||d.applicationAck!==false||d.authorityGranted!==false)throw Error('history proof mismatch');
   decisions.push(d);state=unpack(d.data);previous=nextHead(d);
  }
  return {state,head:previous,decisions};
 }
 function stage(sequence){
  const prior=history(sequence-1),type=order[sequence-1],time=clockFor(sequence),op=intent(type,time);
  const r=registry(prior.head,time),decision=r.seal(type,prior.state,op);
  const cipher=codec.seal(JSON.stringify({type,time,operation:op,decision}),entryContext(sequence,prior.head.decisionDigest));
  journal.prepare('INSERT INTO history VALUES(?,?)').run(sequence,cipher);
  return history(sequence).decisions.at(-1);
 }
 async function materialize(sequence,{failReceipt=false,wrongCursor=false}={}){
  // Only current staged tail is allowed; older operation is historical
  // evidence, not generic replay. Refuse before invoking source.
  const h=history(sequence),d=h.decisions.at(-1),pre=sequence===1?head.proof:h.decisions.at(-2).proof;
  const nativeTime=clockFor(sequence),receipt=statements('postgres',receiptTable).read({name:d.effect.receipt.name});
  const fence=async fn=>src(async q=>{
   const before=await postgres.guard(q);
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
  if(d.type==='layout-update'){
   const api=receipts.layoutReceipts({fenced:fn=>fence(q=>fn(q)),read:(sql,p)=>src(q=>q(sql,p)),authorizeLocked:async(q,p)=>{
    const x=await postgres.guard(q);return p.scope===scope&&p.owner===owner&&x.epoch===1&&x.phase==='active';
   }});
   return api.applyLayoutOnce(d.operation);
  }
  return fence(async(q,duplicate)=>{
   if(duplicate)return d.effect.result;
   await operations.operations('Neon',batch(q)).setOpsPreferences(scope,d.effect.after.data);
   await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
   return d.effect.result;
  });
 }
 for(let sequence=1;sequence<=2;sequence++){
  const before=await src(snapshot),guard=await src(q=>postgres.guard(q));
  const decision=stage(sequence),receiptKey=JSON.stringify({name:decision.effect.receipt.name});
  assert.equal(before.rows.get(receiptTable).has(receiptKey),false);
  assert.equal((await src(snapshot)).rows.get(receiptTable).has(receiptKey),false);
  assert.equal((await src(snapshot)).digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  assert.equal(decision.logicalSequence,String(sequence));
  assert.equal(decision.nativeCursor.before,guard.revision);
  assert.equal(BigInt(decision.nativeCursor.after)-BigInt(guard.revision),decision.type==='layout-update'?2n:3n);
  await assert.rejects(materialize(sequence,{failReceipt:true}),/receipt failure/);
  const failedReceipt=await src(snapshot);assert.equal(failedReceipt.rows.get(receiptTable).has(receiptKey),false);assert.equal(failedReceipt.digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  await assert.rejects(materialize(sequence,{wrongCursor:true}),/full state mismatch/);
  const failedCursor=await src(snapshot);assert.equal(failedCursor.rows.get(receiptTable).has(receiptKey),false);assert.equal(failedCursor.digest,before.digest);assert.deepEqual(await src(q=>postgres.guard(q)),guard);
  assert.equal(await materialize(sequence),'applied_fixture');assert.equal(await materialize(sequence),'duplicate_fixture');
  const after=await src(snapshot),afterGuard=await src(q=>postgres.guard(q));
  assert.deepEqual(after.rows.get(receiptTable).get(receiptKey).value,decision.effect.receipt);
  assert.equal(after.digest,decision.proof.digest);assert.equal(afterGuard.revision,decision.proof.cursor);
 }
 const final=history(2);
 assert.equal(BigInt(final.head.proof.cursor)-BigInt(g.revision),5n);assert.equal(final.head.sequence,'2');
 assert.equal(final.state.rows.get(receiptTable).size,2);
 for(const d of final.decisions)assert.deepEqual(final.state.rows.get(receiptTable).get(JSON.stringify({name:d.effect.receipt.name})).value,d.effect.receipt);
 assert.deepEqual(final.state.rows.get(layoutTable).get(JSON.stringify({room:other})).value,otherLayout);
 assert.deepEqual(final.state.rows.get(prefsTable).get(JSON.stringify({scope:other})).value,otherPrefs);
 assert.deepEqual(JSON.parse(final.state.rows.get(prefsTable).get(JSON.stringify({scope})).value.data),{...JSON.parse(initialPrefs.data),readAt:intent('alert-mark-read',clockFor(order.indexOf('alert-mark-read')+1)).readAt});
 const beforeOld=sourceCalls;await assert.rejects(materialize(1),/history length mismatch/);assert.equal(sourceCalls,beforeOld);
 // Explicit final trusted synthetic pin retained independently of source and
 // of the mutable test journal. No assertion of real hosted authority.
 const pinned=JSON.parse(JSON.stringify(final.head));
 online=false;const atOffline=sourceCalls;
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of [...migration(schemaVersion,'turso'),...checkpoint.provision()])db.exec(m.sql);
 const runAtomic=async list=>{db.exec('BEGIN IMMEDIATE');try{const result=list.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
 const target=recovery.createSqliteRecoveryTarget({provider:'turso',runAtomic,authorize:i=>i.provider==='turso'&&i.eligible===false}).target;
 function archived(){
  const x=history(2);if(!eq(x.head,pinned))throw Error('final pin changed');
  return {proof:x.head.proof,data:x.state};
 }
 const options={capture:async()=>archived(),confirm:async p=>sameProof(p,archived().proof),target,authorizeTarget:i=>i.provider==='turso'&&i.eligible===false,budget:()=>true};
 const prior=await checkpoint.inspect(target),priorDigest=(await checkpoint.inventory(target)).digest;
 const first=journal.prepare('SELECT cipher FROM history WHERE seq=1').get().cipher;
 journal.exec('DELETE FROM history WHERE seq=1');
 await assert.rejects(recovery.recoverPortable(options),/history length mismatch/);
 assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 const altered=Buffer.from(first,'base64');altered[altered.length-1]^=1;
 journal.prepare('INSERT INTO history VALUES(1,?)').run(altered.toString('base64'));
 await assert.rejects(recovery.recoverPortable(options));assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 journal.prepare('UPDATE history SET cipher=? WHERE seq=1').run(first);
 await assert.rejects(recovery.recoverPortable({...options,capture:async()=>{const x=archived();return {...x,proof:{...x.proof,cursor:pinned.sequence}};}}),/Seal changed/);
 assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 const recovered=await recovery.recoverPortable(options);
 assert.equal(recovered.eligible,false);assert.equal(recovered.tables,18);assert.equal(recovered.digest,pinned.proof.digest);
 const all=await checkpoint.inventory(target);assert.equal(all.digest,pinned.proof.digest);assert.deepEqual(all.rows,final.state.rows);
 assert.equal((await recovery.recoverPortable(options)).batches,0);assert.equal(sourceCalls,atOffline);
 assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='ytmr_portable_writer_guard_v1'").get().n,0);
});
}

