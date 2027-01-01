// Real local PostgreSQL/WASM, synthetic scoped connection metadata only.
// No actual connected-device claim, live authority, queue or app ACK.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import calendar from './calendar-neon.js';
import {createIsolatedDeviceConnectedEffect} from './cloud-device-connected-effect-fixture.mjs';
import {createNativeDeviceConnectedAttemptFixture,nativeDeviceConnectedAttemptFixtureMigration} from './cloud-native-device-connected-attempt-fixture.mjs';
const {schemaVersion,canonicalRow,canonicalJson,statements}=portable;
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

const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),cmp=([a],[b])=>a<b?-1:a>b?1:0;
const reservation='22345678-1234-4234-8234-123456789abc',a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);assert.doesNotMatch(JSON.stringify(r),/synthetic-owner-token-fixture|synthetic-foreign-token-fixture|99999999999999999999999999999999|Synthetic phone/);return r;};
async function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-device-connected-'));
 let pg=new PGlite(dir);const writes=[],challenges=[],nonces=new Set();
 t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text,params=typeof sql==='string'?p:sql.values;
  if(text.startsWith('INSERT INTO ytmr_device_activity_v1 ('))writes.push({sql:text,params});
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const tx=fn=>ep.transaction(fn),snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await ep.init();await tx(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const [n,row] of sourceRows){const x=statements('postgres',n).upsert(row);await q(x.sql,x.params);}
  await postgres.install(q,await postgres.schemaOf(q));await q(nativeDeviceConnectedAttemptFixtureMigration);
 });
 const base=await tx(snap),guard=await tx(q=>postgres.guard(q));
 const configFor=(inventory,cursor)=>({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:inventory.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7)});
 const effectConfig=configFor(base,guard.revision),effect=createIsolatedDeviceConnectedEffect(effectConfig),op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);
 const contract='native-device-connected-attempt-fixture-v1';
 const packed={...decision,data:{...decision.data,rows:[...decision.data.rows].sort(cmp).map(([n,m])=>[n,[...m].sort(cmp)])}};
 const binding={contract,version:1,type:'device-connected',operationId,decisionDigest:sha(contract+'\0'+JSON.stringify(packed)),reservationId:reservation,
 epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,receiptDigest:sha(JSON.stringify(decision.effect.receipt)),
 bindingDigest:effect.bindingDigest,cipherDigest:sha(cipher),eventId,deviceId,expectedDeviceDigest:op.expectedDeviceDigest,at:fixtureTime};
 const control={accepted:true,allowed:true,denyCommit:false,replay:false,wrongScope:false,wrongEvent:false,reads:0,denyRead:false};
 const verifyAccepted=async request=>{assert.doesNotMatch(JSON.stringify(request),/synthetic-owner-token-fixture|synthetic-foreign-token-fixture|99999999999999999999999999999999|Synthetic phone/);return{binding:request,verified:control.accepted&&eq(request,binding)};};
 const authorize=async challenge=>{
  assert.doesNotMatch(JSON.stringify(challenge),/synthetic-owner-token-fixture|synthetic-foreign-token-fixture|99999999999999999999999999999999|Synthetic phone|"token"|"hash"/);
  assert.match(challenge.nonce,/^[a-f0-9]{64}$/);assert.equal(nonces.has(challenge.nonce),false);nonces.add(challenge.nonce);
  assert.equal(challenge.expiresAt-challenge.issuedAt,5000);challenges.push(challenge);
  if(control.replay)return {verified:true,challenge:challenges[0]};
  if(control.wrongScope)return {verified:true,challenge:{...challenge,binding:{...challenge.binding,scope:calendar.roomKey(foreignToken)}}};
  if(control.wrongEvent)return {verified:true,challenge:{...challenge,binding:{...challenge.binding,eventId:existing.id}}};
  return {challenge,verified:control.allowed&&eq(challenge.binding,binding)&&!(control.denyCommit&&challenge.phase==='commit')&&!(control.denyRead&&challenge.phase==='read'&&++control.reads>=2)};
 };
 const options={mode:'fixture',transaction:tx,effectConfig,base,operation:op,cipher,reservationId:reservation,verifyAccepted,authorize};
 const reopen=()=>createNativeDeviceConnectedAttemptFixture(options);
 const confirmBase=async()=>{assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);};
 return {tx,snap,base,guard,configFor,effectConfig,effect,op,decision,cipher,binding,control,options,reopen,confirmBase,writes,challenges,restart:async()=>{await pg.close();pg=new PGlite(dir);}};
}
test('isolated native device connected append: immutable encrypted prior, fresh scope, exact event readback and lost ACK',async t=>{
 const env=await setup(t),{tx,snap,base,guard,effectConfig,effect,op,decision,cipher,control,options,reopen,confirmBase,writes,challenges}=env;
 assert.throws(()=>createNativeDeviceConnectedAttemptFixture({...options,mode:'hosted'}),/unqualified/);
 for(const bad of [intent({scope:calendar.roomKey(foreignToken)}),intent({owner:'8'.repeat(64)}),intent({eventId:existing.id}),intent({deviceId:foreignId,expectedDeviceDigest:sha(foreign.data)}),intent({deviceId:pausedId,expectedDeviceDigest:sha(paused.data)}),intent({expectedDeviceDigest:'0'.repeat(64)}),{...op,type:'disconnected'},{...op,token}])
  assert.throws(()=>createNativeDeviceConnectedAttemptFixture({...options,operation:bad}));
 assert.throws(()=>createNativeDeviceConnectedAttemptFixture({...options,effectConfig:{...effectConfig,key:Buffer.alloc(32,9)}}));
 const corrupt=Buffer.from(cipher,'base64');corrupt[corrupt.length-1]^=1;
 assert.throws(()=>createNativeDeviceConnectedAttemptFixture({...options,cipher:corrupt.toString('base64')}));
 const first=reopen();assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 for(const bad of ['replay','wrongScope','wrongEvent']){control[bad]=true;await assert.rejects(first.claim(null,a),/fixture admission unavailable/);control[bad]=false;}
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_device_attempt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_device_attempt BEFORE INSERT ON fixture_device_connected_native_attempt FOR EACH ROW EXECUTE FUNCTION fixture_skip_device_attempt()');});
 await assert.rejects(first.claim(null,a),/attempt outcome unconfirmed/);
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_device_attempt ON fixture_device_connected_native_attempt');await q('DROP FUNCTION fixture_skip_device_attempt()');});
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');await confirmBase();
 for(const patch of [{reservationId:'62345678-1234-4234-8234-123456789abc'},{cipher:effect.seal(base,op)}]){
  const different=createNativeDeviceConnectedAttemptFixture({...options,...patch,verifyAccepted:async request=>({binding:request,verified:true}),authorize:async challenge=>({challenge,verified:true})});
  await assert.rejects(different.claim(null,c),/reservation conflict/);
 }
 await env.restart();
 const fresh=reopen();assert.equal(noAck(await fresh.read()).attemptId,a);
 assert.equal(noAck(await fresh.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.materialize(a)).status,'stale');
 control.accepted=false;await assert.rejects(fresh.read(),/acceptance unavailable/);control.accepted=true;
 control.denyRead=true;control.reads=0;await assert.rejects(fresh.read(),/fixture admission unavailable/);control.denyRead=false;
 control.allowed=false;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);control.allowed=true;
 await confirmBase();
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_device_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_device_event BEFORE INSERT ON ytmr_device_activity_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_device_event()');});
 await assert.rejects(fresh.materialize(b),/Activity outcome unconfirmed/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_device_event ON ytmr_device_activity_v1');await q('DROP FUNCTION fixture_skip_device_event()');});
 control.denyCommit=true;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);control.denyCommit=false;
 await confirmBase();
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();
 const later=reopen();assert.equal(noAck(await later.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.materialize(b)).status,'stale');
 await later.materialize(c);await env.restart();
 const recovered=reopen(),read=noAck(await recovered.read());assert.equal(read.status,'committed_fixture');assert.equal(read.attemptId,c);
 const final=await tx(snap),after=await tx(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.deepEqual(final.rows,decision.data.rows);
 assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 assert.deepEqual(final.rows.get(deviceTable),base.rows.get(deviceTable),'device metadata never modified');
 assert.deepEqual(final.rows.get(activityTable).get(JSON.stringify({id:existing.id})).value,existing);
 assert.deepEqual(final.rows.get(activityTable).get(JSON.stringify({id:eventId})).value,decision.effect.after);
 assert.equal(final.rows.get(receiptTable).size,1);assert.doesNotMatch(decision.effect.receipt.data,/synthetic-owner-token-fixture|synthetic-foreign-token-fixture|99999999999999999999999999999999|Synthetic phone/);
 assert.equal(writes.length,4);
 for(const write of writes){
  assert.match(write.sql,/INSERT INTO ytmr_device_activity_v1 .* ON CONFLICT \(id\) DO NOTHING RETURNING id,room_key,CAST\(at_ms AS TEXT\) AS at_ms,CAST\(data AS TEXT\) AS data$/);
  assert.deepEqual(JSON.parse(write.params[0]),[decision.effect.after]);
 }
 const challengesBefore=challenges.length;
 for(const token of [a,b,c]){const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);}
 assert.ok(challenges.length>challengesBefore,'fresh synthetic proof even for readback');
 assert.deepEqual(await tx(q=>postgres.guard(q)),after);assert.equal((await tx(snap)).digest,final.digest);assert.equal(writes.length,4);
 const records=await tx(q=>q('SELECT attempts,committed FROM fixture_device_connected_native_attempt WHERE op=$1',[operationId]));
 assert.deepEqual(records,[{attempts:JSON.stringify([a,b,c]),committed:true}]);
});
test('prospective device retry rejects nonmonotonic metadata or activity and wrong receipt namespace',async t=>{
 const {tx,snap,configFor,options,writes}=await setup(t);
 async function mutation(fn){return tx(async q=>{await q("SELECT set_config('ytmr.writer_epoch','1',true)");return fn(q);});}
 async function candidate(patch={}){
  const base=await tx(snap),guard=await tx(q=>postgres.guard(q)),effectConfig=configFor(base,guard.revision),effect=createIsolatedDeviceConnectedEffect(effectConfig),op=intent(patch),cipher=effect.seal(base,op);
  return {...options,base,effectConfig,operation:op,cipher};
 }
 const newer=canonicalRow(deviceTable,{...enrolled,data:JSON.stringify({...JSON.parse(enrolled.data),lastSeen:fixtureTime+1})});
 await mutation(q=>q('UPDATE ytmr_devices_v1 SET data=$2::jsonb WHERE id=$1',[deviceId,newer.data]));
 const olderEvent=await candidate({expectedDeviceDigest:sha(newer.data)});
 assert.throws(()=>createNativeDeviceConnectedAttemptFixture(olderEvent),/nonmonotonic device metadata/);
 await mutation(q=>q('UPDATE ytmr_devices_v1 SET data=$2::jsonb WHERE id=$1',[deviceId,enrolled.data]));
 const futureId='1'.repeat(32),future=canonicalRow(activityTable,{id:futureId,room_key:scope,at_ms:String(fixtureTime+1),data:JSON.stringify({id:futureId,at:fixtureTime+1,deviceId,name:'Synthetic phone',type:'connected'})});
 await mutation(q=>operations.operations('Neon',batch(q)).appendActivity([future]));
 const oldEvent=await candidate();assert.throws(()=>createNativeDeviceConnectedAttemptFixture(oldEvent),/nonmonotonic device activity/);
 await mutation(q=>q('DELETE FROM ytmr_device_activity_v1 WHERE id=$1',[futureId]));
 await mutation(q=>q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',['ai-schedule-snapshot-fixture:'+operationId,'{}']));
 const collided=await candidate();assert.throws(()=>createNativeDeviceConnectedAttemptFixture(collided),/operation already seen/);
 assert.equal(writes.length,1,'only the synthetic competing future event was inserted');
});
test('claimed device event never appends after its paired device is paused',async t=>{
 const {tx,snap,guard,reopen,writes}=await setup(t),api=reopen();
 assert.equal(noAck(await api.claim(null,a)).status,'claimed_fixture');
 await tx(async q=>{
  await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  await q('UPDATE ytmr_devices_v1 SET data=$2::jsonb WHERE id=$1',[deviceId,JSON.stringify({...JSON.parse(enrolled.data),paused:true})]);
 });
 const changed=await tx(snap),after=await tx(q=>postgres.guard(q));assert.notEqual(after.revision,guard.revision);
 await assert.rejects(api.materialize(a),/native base conflict/);
 await assert.rejects(reopen().read(),/native base conflict/);
 assert.equal((await tx(snap)).digest,changed.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),after);
 assert.equal(changed.rows.get(receiptTable).size,0);assert.equal(writes.length,0);
 assert.equal(JSON.parse(changed.rows.get(deviceTable).get(JSON.stringify({id:deviceId})).value.data).paused,true);
});
