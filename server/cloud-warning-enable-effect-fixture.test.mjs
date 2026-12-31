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
import {createIsolatedCloudWarningEnableEffect} from './cloud-warning-enable-effect-fixture.mjs';
import {createPortableWarningEnableDecisionFixture} from './cloud-portable-warning-enable-decision-fixture.mjs';
import fencing from './cloud-sqlite-fence.js';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64);
const fixtureTime=1800000000000,operationId='12345678-1234-4234-8234-123456789abc';
const table='ytmr_ops_prefs_v1',receipts='ytmr_private_config_v1';
const initial=canonicalRow(table,{scope,data:JSON.stringify({readAt:fixtureTime-1000,push:true,documents:false,calendar:true,cloud:{quota:false,provider:true,sync:true,routing:false,backup:true}})});
const other=canonicalRow(table,{scope:'e'.repeat(64),data:JSON.stringify({readAt:7,push:false,documents:true,calendar:true})});
function op(patch={}){
 const i={operationId,scope,owner,expectedDigest:sha(initial.data),category:'quota',enabled:true,at:fixtureTime,...patch};
 return {...i,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(i))};
}
for(const pgProvider of ['Neon','Supabase'])test('typed prospective warning-enable journal effect matches '+pgProvider+' native PG mutation and receipt; recover complete synthetic shadow',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 if(pgProvider==='Supabase')await pg.exec('CREATE SCHEMA ytmr_live');
 const endpoint=postgres.endpoint(pgProvider,{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 const batch=q=>async list=>{const result=[];for(const {sql,params} of list)result.push(await q(sql,params));return result;};
 await endpoint.init();await endpoint.transaction(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const r of [initial,other]){const {sql,params}=statements('postgres',table).upsert(r);await q(sql,params);}
  await postgres.install(q,await postgres.schemaOf(q));
  // Explicit synthetic local fixture admission, not production election.
  if(pgProvider==='Supabase')await q("UPDATE ytmr_writer_guard SET epoch=1,phase='active' WHERE id=1 AND epoch=0 AND phase='standby'");
 });
 let sourceOnline=true,calls=0;
 const src=fn=>{calls++;if(!sourceOnline)throw Error('source offline');return endpoint.transaction(fn);};
 const snapshot=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 const base=await src(snapshot),g=await src(q=>postgres.guard(q));
 const baseProof={ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:schemaVersion};
 const factory=createIsolatedCloudWarningEnableEffect({namespace,generation,scope,owner,epoch:'1',fixtureTime,baseProof,key:Buffer.alloc(32,7)});
 const intent=op(),decision=factory.effect(base,intent);
 const semanticFactory=createPortableWarningEnableDecisionFixture({namespace,generation,scope,owner,epoch:'1',fixtureTime,key:Buffer.alloc(32,7),
   previous:{sequence:'0',decisionDigest:'f'.repeat(64),digest:base.digest}});
 const semantic=semanticFactory.derive(base,intent);
 assert.equal(semantic.semantic.nextDigest,decision.proof.digest);
 assert.equal(Object.hasOwn(semantic.semantic,'cursor'),false);

 assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.deepEqual(JSON.parse(decision.effect.after.data),{...JSON.parse(initial.data),cloud:{...JSON.parse(initial.data).cloud,quota:true}});
 assert.equal(decision.data.rows.get(table).get(JSON.stringify({scope:other.scope})).value.data,other.data);
 assert.equal(decision.proof.cursor,String(BigInt(g.revision)+3n));
 assert.equal(decision.journalSequence,'1');assert.deepEqual(decision.nativeCursor,{model:'legacy-postgres-warning-enable-existing-upsert',before:g.revision,after:decision.proof.cursor});
 assert.throws(()=>factory.effect(base,op({at:fixtureTime-1000})),/Invalid warning-enable/);
 assert.throws(()=>factory.effect(base,op({expectedDigest:'0'.repeat(64)})),/Conflict/);
 assert.throws(()=>factory.effect(base,op({push:false})),/Invalid warning-enable/);
 assert.throws(()=>factory.effect(base,op({scope:other.scope})),/Invalid warning-enable/);
 assert.throws(()=>factory.effect(base,op({enabled:false})),/Invalid warning-enable/);
 assert.throws(()=>factory.effect(base,op({category:'__proto__'})),/Invalid warning-enable/);
 assert.throws(()=>factory.effect(base,op({category:'provider'})),/Warning already enabled/);
 assert.throws(()=>factory.effect(base,op({owner:other.scope})),/Invalid warning-enable/);
 assert.throws(()=>factory.effect(base,op({readAt:fixtureTime})),/Invalid warning-enable/);
 const otherFactory=createIsolatedCloudWarningEnableEffect({namespace,generation,scope:other.scope,owner,epoch:'1',fixtureTime,baseProof,key:Buffer.alloc(32,7)});
 assert.throws(()=>otherFactory.effect(base,op({scope:other.scope,expectedDigest:sha(other.data)})),/Unsupported alert preference schema/);
 // Independent synthetic local journal decision before application mutation.
 // Base inventory separately retained in fixture memory; not hosted durability.
 const journal=new DatabaseSync(':memory:');t.after(()=>journal.close());
 journal.exec('CREATE TABLE slot(id INTEGER PRIMARY KEY CHECK(id=1),cipher TEXT NOT NULL)');
 const cipher=factory.seal(base,intent);journal.prepare('INSERT INTO slot VALUES(1,?)').run(cipher);
 assert.throws(()=>journal.prepare('INSERT INTO slot VALUES(1,?)').run(cipher));
 const lookup=()=>{const r=journal.prepare('SELECT cipher FROM slot WHERE id=1').get();if(!r)throw Error('journal absent');return factory.open(base,intent,r.cipher);};
 assert.deepEqual(lookup(),decision);assert.equal((await src(snapshot)).digest,base.digest);
 assert.throws(()=>factory.open(base,op({operationId:'22345678-1234-4234-8234-123456789abc'}),cipher));
 // Synthetic actual native guarded application mutation. The typed fixture
 // has no native transaction/public route API; only this test calls it.
 // The real named provider operation plus exact receipt share one transaction.
 const receiptRead=statements('postgres',receipts).read({name:decision.effect.receipt.name});
 async function materialize(fail=false,wrongNativeCursor=false){
  const x=lookup();
  return src(async q=>{
   const before=await postgres.guard(q);if(before.epoch!==1||before.phase!=='active')throw Error('fixture fenced');
   const [previous]=await q(receiptRead.sql,receiptRead.params);
   if(previous){if(JSON.stringify(canonicalRow(receipts,previous))!==JSON.stringify(x.effect.receipt)||(await snapshot(q)).digest!==x.proof.digest||before.revision!==x.proof.cursor)throw Error('receipt conflict');return 'duplicate_fixture';}
   if(before.revision!==baseProof.cursor||(await snapshot(q)).digest!==baseProof.digest)throw Error('base mismatch');
   await q("SELECT set_config('ytmr.writer_epoch','1',true)");
   await operations.operations(pgProvider,batch(q)).setOpsPreferences(scope,x.effect.after.data);
   if(fail)throw Error('injected receipt failure');
   await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[x.effect.receipt.name,x.effect.receipt.data]);
   const after=await postgres.guard(q),state=await snapshot(q);
   if(after.revision!==(wrongNativeCursor?String(BigInt(x.proof.cursor)-1n):x.proof.cursor)||state.digest!==x.proof.digest)throw Error('full state mismatch');
   return 'applied_fixture';
  });
 }
 await assert.rejects(materialize(true),/receipt failure/);
 assert.equal((await src(snapshot)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),g);
 await assert.rejects(materialize(false,true),/full state mismatch/);
 assert.equal((await src(snapshot)).digest,base.digest);assert.deepEqual(await src(q=>postgres.guard(q)),g);
 assert.equal(await materialize(),'applied_fixture');assert.equal(await materialize(),'duplicate_fixture');
 assert.equal((await src(snapshot)).digest,decision.proof.digest);assert.equal((await src(q=>postgres.guard(q))).revision,decision.proof.cursor);
 const pgReceipt=semanticFactory.verifyNative(base,intent,semantic.semantic,{provider:pgProvider,
   before:{epoch:'1',cursor:g.revision,digest:base.digest},
   after:{epoch:'1',cursor:decision.proof.cursor,digest:decision.proof.digest},receipt:decision.effect.receipt});
 assert.equal(pgReceipt.model,'pg-statement-fixture');assert.equal(pgReceipt.applicationAck,false);
 for(const provider of ['Cloudflare D1','Turso']){
   const dialect=provider==='Turso'?'turso':'d1',native=new DatabaseSync(':memory:');t.after(()=>native.close());
   for(const m of migration(schemaVersion,dialect))native.exec(m.sql);
   for(const r of [initial,other]){const {sql,params}=statements(dialect,table).upsert(r);native.prepare(sql).run(...params);}
   for(const m of fencing.fenceMigration())native.exec(m.sql);
   native.prepare("UPDATE "+fencing.GUARD+" SET epoch=1,phase='active',revision=19").run();
   let calls=0,lose=false;
   const run=async list=>{calls++;native.exec('BEGIN IMMEDIATE');let rows;
    try{rows=list.map(({sql,params})=>native.prepare(sql).all(...params));native.exec('COMMIT');}
    catch(e){native.exec('ROLLBACK');throw e;}
    if(lose){lose=false;throw Error('simulated missing commit ACK');}return rows;};
   const capture=()=>checkpoint.inventory({provider:dialect,run});
   const readGuard=()=>native.prepare("SELECT CAST(epoch AS TEXT) AS epoch,CAST(revision AS TEXT) AS cursor FROM "+fencing.GUARD+" WHERE id=1").get();
   const baseRead=await capture();assert.equal(baseRead.digest,semantic.semantic.priorDigest);
   const before={...readGuard(),digest:baseRead.digest};
   const getReceipt=()=>native.prepare('SELECT name,data FROM '+receipts+' WHERE name=?').get(semantic.effect.receipt.name);
   const write=(revision,wrong=false)=>operations.operations(provider,async b=>fencing.guardedBatch({epoch:'1',expectedRevision:revision,runAtomic:run})([
      ...b,{sql:'INSERT INTO '+receipts+'(name,data) VALUES (?1,?2)',params:[semantic.effect.receipt.name,wrong?null:semantic.effect.receipt.data]}
   ])).setOpsPreferences(scope,semantic.effect.after.data);
   await assert.rejects(write('18'),/not confirmed/);assert.equal(getReceipt(),undefined);
   await assert.rejects(write('19',true),/not confirmed/);assert.equal((await capture()).digest,baseRead.digest);
   const priorCalls=calls;lose=true;
   await assert.rejects(write('19'),/not confirmed/);assert.equal(calls,priorCalls+1);
   const materialized=await capture(),after={...readGuard(),digest:materialized.digest};
   assert.equal(materialized.digest,semantic.semantic.nextDigest);assert.equal(after.cursor,'20');
   const row=canonicalRow(receipts,getReceipt());
   const verified=semanticFactory.verifyNative(base,intent,semantic.semantic,{provider,before,after,receipt:row});
   assert.equal(verified.model,'sqlite-atomic-ticket-fixture');
   assert.equal(verified.decisionDigest,pgReceipt.decisionDigest);
   assert.equal(verified.receiptDigest,pgReceipt.receiptDigest);
   assert.equal(verified.applicationAck,false);
   assert.throws(()=>semanticFactory.verifyNative(base,intent,semantic.semantic,{provider,before,after:{...after,cursor:'22'},receipt:row}),/unconfirmed/);
   assert.throws(()=>semanticFactory.verifyNative(base,intent,semantic.semantic,{provider,before,after,receipt:{...row,data:'{}'}}),/unconfirmed/);
   await assert.rejects(write('19'),/not confirmed/);
   assert.equal((await capture()).digest,materialized.digest);
   assert.equal(native.prepare('SELECT count(*) AS n FROM '+receipts).get().n,1);
 }

 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of [...migration(schemaVersion,'turso'),...checkpoint.provision()])db.exec(m.sql);
 const runAtomic=async list=>{db.exec('BEGIN IMMEDIATE');try{const result=list.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
 const target=recovery.createSqliteRecoveryTarget({provider:'turso',runAtomic,authorize:i=>i.provider==='turso'&&i.eligible===false}).target;
 const options={capture:async()=>{const d=lookup();return {proof:d.proof,data:d.data};},confirm:async p=>{const proof=lookup().proof;return Object.keys(p).length===Object.keys(proof).length&&Object.keys(proof).every(k=>Object.hasOwn(p,k)&&p[k]===proof[k]);},target,authorizeTarget:i=>i.provider==='turso'&&i.eligible===false,budget:()=>true};
 sourceOnline=false;const sourceCalls=calls,prior=await checkpoint.inspect(target),priorDigest=(await checkpoint.inventory(target)).digest;
 journal.exec('DELETE FROM slot');
 await assert.rejects(recovery.recoverPortable(options),/journal absent/);assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 const b=Buffer.from(cipher,'base64');b[b.length-1]^=1;journal.prepare('INSERT INTO slot VALUES(1,?)').run(b.toString('base64'));
 await assert.rejects(recovery.recoverPortable(options));assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 journal.prepare('UPDATE slot SET cipher=? WHERE id=1').run(cipher);
 await assert.rejects(recovery.recoverPortable({...options,capture:async()=>{const d=lookup();return {proof:{...d.proof,cursor:d.journalSequence},data:d.data};}}),/Seal changed/);assert.deepEqual(await checkpoint.inspect(target),prior);assert.equal((await checkpoint.inventory(target)).digest,priorDigest);
 const result=await recovery.recoverPortable(options);
 assert.equal(result.eligible,false);assert.equal(result.tables,18);assert.equal(result.digest,decision.proof.digest);
 const restored=await checkpoint.inventory(target);assert.equal(restored.digest,decision.proof.digest);
 assert.equal(restored.rows.get(table).get(JSON.stringify({scope:other.scope})).value.data,other.data);
 assert.equal((await recovery.recoverPortable(options)).batches,0);assert.equal(calls,sourceCalls);
 assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='ytmr_portable_writer_guard_v1'").get().n,0);
});

