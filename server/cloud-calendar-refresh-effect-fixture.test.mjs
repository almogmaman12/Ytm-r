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
import {createIsolatedCalendarSnapshotEffect} from './cloud-calendar-refresh-effect-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64);
const fixtureTime=1800000000000,operationId='12345678-1234-4234-8234-123456789abc';
const table='ytmr_calendar_v1',receipts='ytmr_private_config_v1';
const snap=(at,title='Synthetic appointment')=>({type:'calendar',status:'cached',at,items:[{title,date:'2027-01-15',start:at+60000,end:at+120000,time:'Synthetic',allDay:false,live:false}],emptyConfirmed:false});
const initial=canonicalRow(table,{room_key:scope,at_ms:String(fixtureTime-1000),data:JSON.stringify(snap(fixtureTime-1000))});
const other=canonicalRow(table,{room_key:'e'.repeat(64),at_ms:String(fixtureTime-2000),data:JSON.stringify(snap(fixtureTime-2000,'Unrelated synthetic'))});
function op(patch={}){
 const i={operationId,scope,owner,expectedVersion:initial.at_ms,expectedDigest:sha(initial.data),snapshot:snap(fixtureTime),...patch};
 return {...i,digest:sha('isolated-calendar-refresh-v1\0'+JSON.stringify(i))};
}
test('typed prospective calendar refresh journal effect matches real named native PG mutation and receipt; recover complete synthetic shadow',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 const endpoint=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 const batch=q=>async list=>{const result=[];for(const {sql,params} of list)result.push(await q(sql,params));return result;};
 await endpoint.init();await endpoint.transaction(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const r of [initial,other]){const {sql,params}=statements('postgres',table).upsert(r);await q(sql,params);}
  await postgres.install(q,await postgres.schemaOf(q));
 });
 let sourceOnline=true,calls=0;
 const src=fn=>{calls++;if(!sourceOnline)throw Error('source offline');return endpoint.transaction(fn);};
 const snapshot=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 const base=await src(snapshot),g=await src(q=>postgres.guard(q));
 const baseProof={ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:schemaVersion};
 const factory=createIsolatedCalendarSnapshotEffect({namespace,generation,scope,owner,epoch:'1',fixtureTime,baseProof,key:Buffer.alloc(32,7)});
 const intent=op(),decision=factory.effect(base,intent);
 assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.deepEqual(JSON.parse(decision.effect.after.data),JSON.parse(portable.canonicalJson(JSON.stringify(snap(fixtureTime)))));
 assert.equal(decision.data.rows.get(table).get(JSON.stringify({room_key:other.room_key})).value.data,other.data);
 assert.equal(decision.proof.cursor,String(BigInt(g.revision)+3n));
 assert.equal(decision.journalSequence,'1');assert.deepEqual(decision.nativeCursor,{model:'legacy-postgres-calendar-existing-upsert',before:g.revision,after:decision.proof.cursor});
 assert.throws(()=>factory.effect(base,op({snapshot:snap(fixtureTime-1000)})),/Unsupported calendar snapshot/);
 assert.throws(()=>factory.effect(base,op({expectedDigest:'0'.repeat(64)})),/Conflict/);
 assert.throws(()=>factory.effect(base,op({expectedVersion:String(fixtureTime-2000)})),/Conflict/);
 assert.throws(()=>factory.effect(base,op({owner:other.room_key})),/Invalid calendar refresh intent/);
 assert.throws(()=>factory.effect(base,op({snapshot:{...snap(fixtureTime),emptyConfirmed:true}})),/Unsupported calendar snapshot/);
 assert.throws(()=>factory.effect(base,op({snapshot:{...snap(fixtureTime),items:[{...snap(fixtureTime).items[0],live:true}]}})),/Invalid calendar item/);
 assert.throws(()=>factory.effect(base,op({snapshot:{...snap(fixtureTime),items:[]}})),/Unsupported calendar snapshot/);
 assert.throws(()=>factory.effect(base,op({snapshot:{...snap(fixtureTime),items:[{...snap(fixtureTime).items[0],date:'2026-02-30'}]}})),/Invalid calendar item/);
 assert.throws(()=>factory.effect(base,op({scope:other.room_key})),/Invalid calendar refresh intent/);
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
   await operations.operations('Neon',batch(q)).saveCalendar(x.effect.after);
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
 assert.equal(restored.rows.get(table).get(JSON.stringify({room_key:other.room_key})).value.data,other.data);
 assert.equal((await recovery.recoverPortable(options)).batches,0);assert.equal(calls,sourceCalls);
 assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='ytmr_portable_writer_guard_v1'").get().n,0);
});

