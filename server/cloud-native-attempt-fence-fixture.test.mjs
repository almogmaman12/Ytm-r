import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import checkpoints from './cloud-checkpoints.js';
import {createNativeAttemptFixture,nativeAttemptFixtureMigration} from './cloud-native-attempt-fence-fixture.mjs';
import {createIsolatedTypedEffectRegistry} from './cloud-typed-effect-registry-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),time=1800000000000;
const opid='12345678-1234-4234-8234-123456789abc',reservationId='22345678-1234-4234-8234-123456789abc';
const a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const calendarTable='ytmr_calendar_v1';
const calendarSnapshot=at=>({type:'calendar',status:'cached',at,items:[{title:'Synthetic appointment',date:'2027-01-15',start:at+60000,end:at+120000,time:'Synthetic',allDay:false,live:false}],emptyConfirmed:false});
for(const type of ['alert-mark-read','calendar-refresh'])test('same-epoch '+type+' native attempt rotation survives engine reopen, delayed old invocation, rollback and lost ACK',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-native-attempt-'));
 let pg=new PGlite(dir);t.after(async()=>{await pg.close();await rm(dir,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 await ep.init();
 const calendar=type==='calendar-refresh',table=calendar?calendarTable:'ytmr_ops_prefs_v1';
 const initial=calendar?portable.canonicalRow(table,{room_key:scope,at_ms:String(time-1000),data:JSON.stringify(calendarSnapshot(time-1000))}):portable.canonicalRow(table,{scope,data:JSON.stringify({readAt:time-1000,push:true,documents:false,calendar:true})});
 const foreign=calendar?portable.canonicalRow(calendarTable,{room_key:'e'.repeat(64),at_ms:String(time-500),data:JSON.stringify(calendarSnapshot(time-500))}):null;
 await ep.transaction(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
 for(const row of foreign?[initial,foreign]:[initial]){const {sql,params}=portable.statements('postgres',table).upsert(row);await q(sql,params);}
 await postgres.install(q,await postgres.schemaOf(q));await q(nativeAttemptFixtureMigration);});
 const inv=q=>checkpoints.inventory({provider:'postgres',run:batch(q)});
 const base=await ep.transaction(inv),g=await ep.transaction(q=>postgres.guard(q));
 const proof={ready:true,epoch:'1',cursor:g.revision,digest:base.digest,schema:portable.schemaVersion};
 const r=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head:{sequence:'0',decisionDigest:'f'.repeat(64),proof},fixtureTime:time,key:Buffer.alloc(32,8)});
 const body=calendar?{operationId:opid,scope,owner,expectedVersion:initial.at_ms,expectedDigest:sha(initial.data),snapshot:calendarSnapshot(time)}:{operationId:opid,scope,owner,expectedDigest:sha(initial.data),readAt:time};
 const operation={...body,digest:sha((calendar?'isolated-calendar-refresh-v1':'isolated-alert-mark-read-v1')+String.fromCharCode(0)+JSON.stringify(body))};
 const decision=r.derive(type,base,operation);
 let authorized=true,ackLost=false;
 const transaction=async fn=>{const out=await ep.transaction(fn);if(ackLost){ackLost=false;throw Error('lost ACK');}return out;};
 const expectedBinding={operationId:opid,decisionDigest:decision.decisionDigest,reservationId,epoch:'1',scope,owner,baseCursor:proof.cursor,baseDigest:base.digest,receiptDigest:sha(JSON.stringify(decision.effect.receipt))};
 const config={mode:'fixture',transaction,decision,reservationId,baseDigest:base.digest,verifyAccepted:async binding=>({binding,verified:authorized&&JSON.stringify(binding)===JSON.stringify(expectedBinding)})};
 const make=()=>createNativeAttemptFixture(config),old=make();
 assert.throws(()=>createNativeAttemptFixture({...config,mode:'production'}),/unqualified fixture/);
 if(calendar){
   for(const mutate of [x=>{x.effect.before.room_key='e'.repeat(64);},x=>{x.effect.after.room_key='e'.repeat(64);},x=>{x.operation.expectedVersion=String(time-2000);},x=>{x.effect.after.at_ms=String(time+1);}]){
    const altered=JSON.parse(JSON.stringify(decision));mutate(altered);const {decisionDigest,...body}=altered;altered.decisionDigest=sha(JSON.stringify(body));
    assert.throws(()=>createNativeAttemptFixture({...config,decision:altered}),/unqualified calendar fixture/);
   }
   // Even a coherently re-digested but false predecessor cannot claim a
   // native token when the actual locked inventory contains another row.
   const falsePrior=JSON.parse(JSON.stringify(decision)),before=portable.canonicalRow(calendarTable,{room_key:scope,at_ms:String(time-2000),data:JSON.stringify(calendarSnapshot(time-2000))});
   falsePrior.effect.before=before;falsePrior.operation.expectedVersion=before.at_ms;falsePrior.operation.expectedDigest=sha(before.data);
   const {digest,...falseIntent}=falsePrior.operation;falsePrior.operation.digest=sha('isolated-calendar-refresh-v1'+String.fromCharCode(0)+JSON.stringify(falseIntent));
   Object.assign(falsePrior.effect.result,{digest:falsePrior.operation.digest,expectedVersion:before.at_ms,expectedDigest:falsePrior.operation.expectedDigest});
   falsePrior.effect.receipt=portable.canonicalRow('ytmr_private_config_v1',{name:decision.effect.receipt.name,data:JSON.stringify(falsePrior.effect.result)});
   const {decisionDigest,...falseBody}=falsePrior;falsePrior.decisionDigest=sha(JSON.stringify(falseBody));
   const falseAdapter=createNativeAttemptFixture({...config,decision:falsePrior,verifyAccepted:async binding=>({binding,verified:true})});
   await assert.rejects(falseAdapter.claim(null,a),/calendar predecessor conflict/);
   assert.equal((await ep.transaction(inv)).digest,base.digest);assert.deepEqual(await ep.transaction(q=>postgres.guard(q)),g);
 }
 ackLost=true;await assert.rejects(old.claim(null,a),/lost ACK/);
 // Stop and reopen the persistent synthetic native engine, not merely the wrapper.
 await pg.close();pg=new PGlite(dir);
 const fresh=make();assert.equal((await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal((await old.materialize(a)).status,'stale');
 assert.equal((await fresh.claim(a,a)).status,'stale');
 assert.equal((await fresh.claim(b,a)).status,'stale');
 assert.equal((await fresh.claim(b,b)).status,'claimed_fixture');
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 const unchanged=await ep.transaction(inv);assert.equal(unchanged.digest,base.digest);
 assert.deepEqual(await ep.transaction(q=>postgres.guard(q)),g);
 authorized=false;await assert.rejects(make().claim(b,c),/acceptance unavailable/);authorized=true;
 const wrong=createNativeAttemptFixture({...config,reservationId:'62345678-1234-4234-8234-123456789abc',verifyAccepted:async binding=>({binding,verified:true})});
 await assert.rejects(wrong.claim(b,c),/reservation conflict/);
 const wrongBase=createNativeAttemptFixture({...config,baseDigest:'f'.repeat(64)});
 await assert.rejects(wrongBase.claim(b,c),/acceptance unavailable/);
 const next=make();assert.equal((await next.claim(b,c)).status,'claimed_fixture');
 assert.equal((await fresh.materialize(b)).status,'stale');
 ackLost=true;await assert.rejects(next.materialize(c),/lost ACK/);
 await pg.close();pg=new PGlite(dir);
 const done=await make().materialize(a);assert.equal(done.status,'committed_fixture');assert.equal(done.attemptId,c);
 assert.equal(done.applicationAck,false);assert.equal(done.productionEligible,false);
 assert.equal((await make().claim(c,b)).status,'committed_fixture');
 const final=await ep.transaction(inv),guard=await ep.transaction(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.equal(guard.revision,decision.proof.cursor);
 assert.equal(final.rows.get('ytmr_private_config_v1').size,1);
 if(calendar){assert.deepEqual(final.rows.get(calendarTable).get(JSON.stringify({room_key:scope})).value,decision.effect.after);assert.deepEqual(final.rows.get(calendarTable).get(JSON.stringify({room_key:foreign.room_key})).value,foreign);assert.equal(BigInt(guard.revision)-BigInt(g.revision),3n);}
 assert.equal(final.rows.size,18);
 assert.equal((await ep.transaction(q=>postgres.schemaOf(q))).length,18);
});
