// Disposable local SQL engines only: no hosted credentials, live authority,
// application ACK, persistent queue or actual connected-device event.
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
import calendar from './calendar-neon.js';
import {createIsolatedDeviceConnectedEffect} from './cloud-device-connected-effect-fixture.mjs';
import {createIsolatedTypedEffectRegistry,isolatedTypedEffectNames,isolatedProspectiveTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
import {isolatedTypedHistorySeed,createIsolatedTypedHistory,createIsolatedTypedHistorySlot,isolatedTypedHistoryContract} from './cloud-typed-effect-history-fixture.mjs';
import manager from './cloud-manager.js';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const token='synthetic-owner-token-fixture',foreignToken='synthetic-foreign-token-fixture';
const scope=calendar.roomKey(token),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),fixtureTime=1800000000000;
const operationId='12345678-1234-4234-8234-123456789abc',eventId='e'.repeat(32),deviceId='a'.repeat(16),foreignId='b'.repeat(16),pausedId='c'.repeat(16);
const receiptTable='ytmr_private_config_v1',activityTable='ytmr_device_activity_v1',deviceTable='ytmr_devices_v1';
const device=(id,token,paused=false)=>canonicalRow(deviceTable,{id,data:JSON.stringify({id,token,hash:'9'.repeat(64),created:fixtureTime-1000,lastSeen:fixtureTime-1,paused,name:'Synthetic phone',calendar:false,profile:'viewer'})});
const enrolled=device(deviceId,token),foreign=device(foreignId,foreignToken),paused=device(pausedId,token,true);
const existing=canonicalRow(activityTable,{id:'f'.repeat(32),room_key:calendar.roomKey(foreignToken),at_ms:String(fixtureTime-1),data:JSON.stringify({id:'f'.repeat(32),at:fixtureTime-1,deviceId:foreignId,name:'Other phone',type:'connected'})});
const sourceRows=[[deviceTable,enrolled],[deviceTable,foreign],[deviceTable,paused],[activityTable,existing]];
const batch=q=>async list=>{const result=[];for(const {sql,params} of list)result.push(await q(sql,params));return result;};
function intent(patch={}){const op={operationId,scope,owner,eventId,deviceId,expectedDeviceDigest:sha(enrolled.data),at:fixtureTime,...patch};return {...op,digest:sha('isolated-device-connected-v1\0'+JSON.stringify(op))};}
function model(base,cursor){return createIsolatedDeviceConnectedEffect({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:base.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7)});}
function verifyFixture(base,cursor){
 const effect=model(base,cursor),op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);
 assert.deepEqual(effect.open(base,op,cipher),decision);assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.equal(decision.data.count,base.count+2);assert.equal(decision.effect.before,null);assert.equal(decision.effect.after.room_key,scope);
 assert.deepEqual(JSON.parse(decision.effect.after.data),{id:eventId,at:fixtureTime,deviceId,name:'Synthetic phone',type:'connected'});
 assert.equal(decision.proof.cursor,String(BigInt(cursor)+2n));
 assert.doesNotMatch(JSON.stringify([decision.operation,decision.effect.receipt]),/synthetic-owner-token-fixture|synthetic-foreign-token-fixture|99999999999999999999999999999999/);
 assert.doesNotMatch(cipher,/synthetic-owner-token-fixture|Synthetic phone/);
 for(const invalid of [intent({scope:calendar.roomKey(foreignToken)}),intent({owner:'8'.repeat(64)}),intent({at:fixtureTime+1}),intent({eventId:existing.id}),intent({deviceId:foreignId,expectedDeviceDigest:sha(foreign.data)}),intent({deviceId:pausedId,expectedDeviceDigest:sha(paused.data)}),intent({expectedDeviceDigest:'0'.repeat(64)}),intent({deviceId:'1'.repeat(16)}),{...op,digest:'0'.repeat(64)},{...op,type:'disconnected'},{...op,token}])assert.throws(()=>effect.effect(base,invalid));
 assert.throws(()=>effect.open(base,op,cipher+'a'));
 const changed=Buffer.from(cipher,'base64');changed[changed.length-1]^=1;assert.throws(()=>effect.open(base,op,changed.toString('base64')));
 assert.throws(()=>effect.effect(decision.data,op),/Base changed/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,op),/Conflict/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,intent({eventId:'1'.repeat(32)})),/Conflict/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,intent({operationId:'22345678-1234-4234-8234-123456789abc'})),/Conflict/);
 assert.throws(()=>model(base,'9223372036854775806'),/Invalid fixture binding/);
 return decision;
}
test('actual local PostgreSQL fenced appendActivity and receipt match the complete isolated typed effect',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 const endpoint=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 await endpoint.init();
 await endpoint.transaction(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);for(const [n,r] of sourceRows){const x=statements('postgres',n).upsert(r);await q(x.sql,x.params);}await postgres.install(q,await postgres.schemaOf(q));});
 const snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 const before=await endpoint.transaction(snap),guard=await endpoint.transaction(q=>postgres.guard(q)),decision=verifyFixture(before,guard.revision);
 let dispatches=0;
 const apply=async fail=>endpoint.transaction(async q=>{
  const g=await postgres.guard(q);assert.equal(g.epoch,1);assert.equal(g.phase,'active');assert.equal(g.revision,guard.revision);assert.equal((await snap(q)).digest,before.digest);
  await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  dispatches++;await operations.operations('Neon',batch(q)).appendActivity([decision.effect.after]);
  if(fail)throw Error('fixture receipt failure');
  await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[decision.effect.receipt.name,decision.effect.receipt.data]);
  assert.equal((await postgres.guard(q)).revision,decision.proof.cursor);assert.equal((await snap(q)).digest,decision.proof.digest);
 });
 await assert.rejects(apply(true),/fixture receipt failure/);assert.equal((await endpoint.transaction(snap)).digest,before.digest);assert.equal((await endpoint.transaction(q=>postgres.guard(q))).revision,guard.revision);
 await assert.rejects(async()=>{await apply(false);throw Error('synthetic lost native commit acknowledgement');},/lost native commit acknowledgement/);
 assert.equal(dispatches,2,'one rolled-back insert and one committed insert');
 const after=await endpoint.transaction(snap);assert.equal(after.digest,decision.proof.digest);assert.deepEqual(after.rows,decision.data.rows);
 // A lost application acknowledgement is resolved by exact readback only;
 // never dispatch the insert again in this fixture.
 assert.deepEqual(after.rows.get(receiptTable).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
 assert.equal((await endpoint.transaction(q=>postgres.guard(q))).revision,decision.proof.cursor);
 assert.equal(dispatches,2,'lost acknowledgement did not redispatch');
 assert.equal(after.rows.get(activityTable).size,before.rows.get(activityTable).size+1);
 assert.equal(after.rows.get(receiptTable).size,before.rows.get(receiptTable).size+1);
});
for(const provider of ['d1','turso'])test('actual local SQLite '+provider+' named appendActivity parity and receipt rollback (no hosted qualification)',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration(undefined,provider))db.exec(sql);
 const exec=async list=>list.map(({sql,params})=>db.prepare(sql).all(...params));
 for(const [n,r] of sourceRows)await exec([statements(provider,n).upsert(r)]);
 const snap=()=>checkpoint.inventory({provider,run:exec});
 const before=await snap(),decision=verifyFixture(before,'17');
 let dispatches=0;
 const apply=async fail=>{db.exec('BEGIN IMMEDIATE');try{dispatches++;await operations.operations(provider==='d1'?'Cloudflare D1':'Turso',exec).appendActivity([decision.effect.after]);if(fail)throw Error('fixture receipt failure');await exec([{sql:'INSERT INTO ytmr_private_config_v1(name,data) VALUES (?1,?2)',params:[decision.effect.receipt.name,decision.effect.receipt.data]}]);assert.equal((await snap()).digest,decision.proof.digest);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}};
 await assert.rejects(apply(true),/fixture receipt failure/);assert.equal((await snap()).digest,before.digest);
 await assert.rejects(async()=>{await apply(false);throw Error('synthetic lost native commit acknowledgement');},/lost native commit acknowledgement/);
 const after=await snap();assert.equal(after.digest,decision.proof.digest);assert.deepEqual(after.rows,decision.data.rows);
 assert.deepEqual(after.rows.get(receiptTable).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
 assert.equal(dispatches,2,'lost acknowledgement did not redispatch');
 assert.equal(after.rows.get(activityTable).size,before.rows.get(activityTable).size+1);
 assert.equal(after.rows.get(receiptTable).size,before.rows.get(receiptTable).size+1);
});

test('prospective device-connected validation is excluded from history, decree slots and archive admission',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration(undefined,'d1'))db.exec(sql);
 const run=async list=>list.map(({sql,params})=>db.prepare(sql).all(...params));for(const [n,r] of sourceRows)await run([statements('d1',n).upsert(r)]);
 const base=await checkpoint.inventory({provider:'d1',run}),key=Buffer.alloc(32,7),baseProof={ready:true,epoch:'1',cursor:'17',digest:base.digest,schema:schemaVersion};
 const config={namespace,generation,scope,owner,epoch:'1',baseProof,firstTime:fixtureTime,key,maxEntries:2,maxBytes:4*1024*1024};
 const seed=isolatedTypedHistorySeed(config,base),head={sequence:seed.head.sequence,decisionDigest:seed.head.decisionDigest,proof:seed.head.proof};
 const registry=createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch:'1',head,fixtureTime,key});
 const op=intent(),decision=registry.derive('device-connected',base,op),inner=registry.seal('device-connected',base,op);
 assert.deepEqual(registry.open('device-connected',base,op,inner),decision);assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.equal(decision.proof.digest,model(base,'17').effect(base,op).proof.digest);
 assert.deepEqual(isolatedTypedEffectNames,['layout-update','alert-mark-read','layout-create','calendar-refresh','ops-metric-refresh','cloud-warning-enable']);
 assert.deepEqual(isolatedProspectiveTypedEffectNames,['device-connected']);
 const slot=createIsolatedTypedHistorySlot(config,seed.raw);
 assert.throws(()=>slot.candidate('device-connected',fixtureTime,op),/invalid_operation/);
 // A fully encrypted, digest-correct one-step prospective record remains
 // barred by the closed history type list, even with correct predecessor.
 const header={sequence:decision.logicalSequence,previousRecordDigest:seed.head.recordDigest,type:'device-connected',time:fixtureTime,operationId:op.operationId,operationDigest:op.digest};
 const cipher=manager.codec(key).seal(JSON.stringify({operation:decision.operation,decision:inner}),'isolated-typed-history-entry:'+seed.bindingDigest+':'+sha(JSON.stringify(header)));
 const recordDigest=sha(JSON.stringify({...header,cipher}));
 const forged=JSON.stringify({...JSON.parse(seed.raw),entries:[{...header,cipher,recordDigest}],head:{sequence:header.sequence,decisionDigest:decision.decisionDigest,proof:decision.proof,recordDigest}});
 assert.throws(()=>slot.inspect(forged),/invalid_record/);assert.equal(slot.archiveQualified(forged),false);
 let cas=0,reads=0,checks=0;
 const store={transport:isolatedTypedHistoryContract,productionEligible:false,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,read:async()=>{reads++;return seed.raw;},cas:async()=>{cas++;throw Error('Unexpected CAS');}};
 const verify=async()=>{checks++;throw Error('Unexpected proof');};
 const history=createIsolatedTypedHistory({config,seedRaw:seed.raw,store,verifyHead:verify,verifyAdmission:verify,verifyCapture:verify});
 assert.deepEqual(await history.append({expectedHead:seed.head,type:'device-connected',time:fixtureTime,operation:op}),{status:'invalid_operation',applicationAck:false,authorityGranted:false,productionEligible:false});assert.equal(cas+reads+checks,0);
});
