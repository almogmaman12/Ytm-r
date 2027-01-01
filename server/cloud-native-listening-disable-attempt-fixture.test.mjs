// Actual local PostgreSQL/WASM native retry fixture. No provider I/O,
// runtime route, queue or recorded listening history deletion.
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
import {createIsolatedListeningYoutubeDisableEffect} from './cloud-listening-youtube-disable-effect-fixture.mjs';
import {createNativeListeningDisableAttemptFixture,nativeListeningDisableAttemptFixtureMigration} from './cloud-native-listening-disable-attempt-fixture.mjs';
const {schemaVersion,canonicalRow,canonicalJson,statements}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),foreignScope='e'.repeat(64),fixtureTime=1800000000000;
const operationId='12345678-1234-4234-8234-123456789abc',table='ytmr_listening_settings_v1',receipts='ytmr_private_config_v1';
const input='{"enabled":true,"includeYoutube":true,"allowPaired":false,"retentionDays":90,"extra":{"includeYoutube":true,"wide":9223372036854775807,"negative":-9223372036854775808,"exact":0.00000000000000000000000000001,"text":"string \\"includeYoutube\\":true"},"arr":[{"includeYoutube":true}]}';
const expected=canonicalJson(input.replace('"includeYoutube":true','"includeYoutube":false'));
const source=canonicalRow(table,{room:scope,data:input}),other=canonicalRow(table,{room:foreignScope,data:input});
const sessionTable='ytmr_listening_sessions_v1';
const existingSession=canonicalRow(sessionTable,{room:scope,id:'67890123-4567-4234-8234-123456789abc',day:'2026-12-31',track:'synthetic',title:'Synthetic history',artist:'Fixture',site:'yt',video_id:'',duration:180,started:'1800000000000',ended:'1800000001000',listened:'1000',plays:0,short:1,art:''});
const sourceRows=[[table,source],[table,other],[sessionTable,existingSession]];
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const intent=(patch={})=>{const i={operationId,scope,owner,expectedSettingsDigest:sha(JSON.stringify(source)),at:fixtureTime,...patch};return {...i,digest:sha('isolated-listening-youtube-disable-v1\0'+JSON.stringify(i))};};

const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),cmp=([a],[b])=>a<b?-1:a>b?1:0;
const reservation='22345678-1234-4234-8234-123456789abc',a='32345678-1234-4234-8234-123456789abc',b='42345678-1234-4234-8234-123456789abc',c='52345678-1234-4234-8234-123456789abc';
const noAck=r=>{assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
test('isolated listening disable native attempt: encrypted exact prior, raw CAS, rollback and lost ACK/reopen',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'ytmr-native-listening-disable-'));
 let pg=new PGlite(dir);const updates=[];
 t.after(async()=>{await pg.close();rmSync(dir,{recursive:true,force:true});});
 const ep=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){
  const text=typeof sql==='string'?sql:sql.text,params=typeof sql==='string'?p:sql.values;
  if(text.startsWith('UPDATE ytmr_listening_settings_v1 SET data='))updates.push({sql:text,params});
  if(text.startsWith('BEGIN;'))return pg.exec(text);
  return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);
 }};}},()=>{});
 const tx=fn=>ep.transaction(fn),snap=q=>checkpoint.inventory({provider:'postgres',run:batch(q)});
 await ep.init();await tx(async q=>{
  for(const m of recovery.postgresRecoveryMigration())await q(m.sql);
  for(const [n,row] of sourceRows){const x=statements('postgres',n).upsert(row);await q(x.sql,x.params);}
  await postgres.install(q,await postgres.schemaOf(q));await q(nativeListeningDisableAttemptFixtureMigration);
 });
 const base=await tx(snap),guard=await tx(q=>postgres.guard(q));
 const effectConfig={namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor:guard.revision,digest:base.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7)};
 const effect=createIsolatedListeningYoutubeDisableEffect(effectConfig),op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);
 const initialRaw=await tx(q=>operations.operations('Neon',batch(q)).getListeningSettings(scope));
 assert.equal(canonicalJson(initialRaw),source.data);
 assert.notEqual(initialRaw,source.data,'PG provider text and portable canonical text are intentionally distinct');
 const contract='native-listening-youtube-disable-attempt-fixture-v1';
 const packed={...decision,data:{...decision.data,rows:[...decision.data.rows].sort(cmp).map(([n,m])=>[n,[...m].sort(cmp)])}};
 const binding={contract,version:1,type:'listening-youtube-disable',operationId,decisionDigest:sha(contract+'\0'+JSON.stringify(packed)),reservationId:reservation,
 epoch:'1',scope,owner,baseCursor:guard.revision,baseDigest:base.digest,receiptDigest:sha(JSON.stringify(decision.effect.receipt)),
 bindingDigest:effect.bindingDigest,cipherDigest:sha(cipher),expectedSettingsDigest:op.expectedSettingsDigest,at:fixtureTime};
 let accepted=true,allowed=true,denyCommit=false,denyRead=false,reads=0;
 const verifyAccepted=async request=>({binding:request,verified:accepted&&eq(request,binding)});
 const verifyAdmission=async request=>({...request,allowed:allowed&&eq(request.binding,binding)&&!(denyCommit&&request.phase==='commit')&&!(denyRead&&request.phase==='read'&&++reads>=2)});
 const options={mode:'fixture',transaction:tx,effectConfig,base,operation:op,cipher,reservationId:reservation,verifyAccepted,verifyAdmission};
 const reopen=()=>createNativeListeningDisableAttemptFixture(options);
 const confirmBase=async()=>{assert.equal((await tx(snap)).digest,base.digest);assert.deepEqual(await tx(q=>postgres.guard(q)),guard);};
 assert.throws(()=>createNativeListeningDisableAttemptFixture({...options,mode:'hosted'}),/unqualified/);
 for(const bad of [intent({scope:foreignScope}),intent({owner:'8'.repeat(64)}),intent({expectedSettingsDigest:'0'.repeat(64)}),{...op,includeYoutube:true},{...op,field:'allowPaired'},{...op,digest:'0'.repeat(64)}])
  assert.throws(()=>createNativeListeningDisableAttemptFixture({...options,operation:bad}));
 assert.throws(()=>createNativeListeningDisableAttemptFixture({...options,effectConfig:{...effectConfig,key:Buffer.alloc(32,9)}}));
 const corrupt=Buffer.from(cipher,'base64');corrupt[corrupt.length-1]^=1;
 assert.throws(()=>createNativeListeningDisableAttemptFixture({...options,cipher:corrupt.toString('base64')}));
 assert.throws(()=>createNativeListeningDisableAttemptFixture({...options,base:{...base,digest:'0'.repeat(64)}}));
 const first=reopen();assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 // Missing RETURNING from suppressed attempt insertion cannot be a claim.
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_listening_attempt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_listening_attempt BEFORE INSERT ON fixture_listening_disable_native_attempt FOR EACH ROW EXECUTE FUNCTION fixture_skip_listening_attempt()');});
 await assert.rejects(first.claim(null,a),/attempt outcome unconfirmed/);
 assert.equal(noAck(await first.read()).status,'unclaimed_fixture');
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_listening_attempt ON fixture_listening_disable_native_attempt');await q('DROP FUNCTION fixture_skip_listening_attempt()');});
 assert.equal(noAck(await first.claim(null,a)).status,'claimed_fixture');await confirmBase();
 // Exact reservation and ciphertext are durable. A new encryption with the
 // same plaintext is not the accepted immutable request.
 for(const patch of [{reservationId:'62345678-1234-4234-8234-123456789abc'},{cipher:effect.seal(base,op)}]){
  const different=createNativeListeningDisableAttemptFixture({...options,...patch,verifyAccepted:async request=>({binding:request,verified:true}),verifyAdmission:async request=>({...request,allowed:true})});
  await assert.rejects(different.claim(null,c),/reservation conflict/);
 }
 await pg.close();pg=new PGlite(dir);
 const fresh=reopen();assert.equal(noAck(await fresh.read()).attemptId,a);
 assert.equal(noAck(await fresh.claim(null,a)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.claim(a,b)).status,'claimed_fixture');
 assert.equal(noAck(await first.materialize(a)).status,'stale');
 accepted=false;await assert.rejects(fresh.read(),/acceptance unavailable/);accepted=true;
 denyRead=true;reads=0;await assert.rejects(fresh.read(),/fixture admission unavailable/);denyRead=false;
 allowed=false;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);allowed=true;
 await confirmBase();
 // A zero-row conditional update must not commit the revision-trigger tick,
 // receipt, attempt or preference; exact RETURNING is required.
 await tx(async q=>{await q("CREATE FUNCTION fixture_skip_listening_pref() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
  await q('CREATE TRIGGER fixture_skip_listening_pref BEFORE UPDATE ON ytmr_listening_settings_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_listening_pref()');});
 await assert.rejects(fresh.materialize(b),/settings write unconfirmed/);
 await confirmBase();assert.equal(noAck(await fresh.read()).attemptId,b);
 await tx(async q=>{await q('DROP TRIGGER fixture_skip_listening_pref ON ytmr_listening_settings_v1');await q('DROP FUNCTION fixture_skip_listening_pref()');});
 denyCommit=true;await assert.rejects(fresh.materialize(b),/fixture admission unavailable/);denyCommit=false;
 await confirmBase();
 await assert.rejects(fresh.materialize(b,{rollback:true}),/synthetic rollback/);
 await confirmBase();
 const later=reopen();assert.equal(noAck(await later.claim(b,c)).status,'claimed_fixture');
 assert.equal(noAck(await fresh.materialize(b)).status,'stale');
 // Drop the successful result and reopen the actual disk-backed engine.
 await later.materialize(c);await pg.close();pg=new PGlite(dir);
 const recovered=reopen(),read=noAck(await recovered.read());assert.equal(read.status,'committed_fixture');assert.equal(read.attemptId,c);
 const final=await tx(snap),after=await tx(q=>postgres.guard(q));
 assert.equal(final.digest,decision.proof.digest);assert.deepEqual(final.rows,decision.data.rows);
 assert.equal(after.revision,decision.proof.cursor);assert.equal(BigInt(after.revision)-BigInt(guard.revision),2n);
 assert.equal(final.rows.get(table).get(JSON.stringify({room:scope})).value.data,expected);
 assert.deepEqual(final.rows.get(table).get(JSON.stringify({room:foreignScope})).value,other);
 assert.deepEqual(final.rows.get(sessionTable),base.rows.get(sessionTable));
 assert.equal(final.rows.get(receipts).size,1);
 assert.match(expected,/9223372036854775807/);assert.match(expected,/-9223372036854775808/);
 assert.equal(updates.length,4);
 for(const update of updates){
  assert.match(update.sql,/^UPDATE ytmr_listening_settings_v1 SET data=\$2::jsonb WHERE room=\$1 AND CAST\(data AS TEXT\) COLLATE "C"=\$3 RETURNING room,CAST\(data AS TEXT\) AS data$/);
  assert.deepEqual(update.params,[scope,expected,initialRaw]);
 }
 for(const token of [a,b,c]){const duplicate=noAck(await recovered.materialize(token));assert.equal(duplicate.status,'committed_fixture');assert.equal(duplicate.attemptId,c);}
 assert.deepEqual(await tx(q=>postgres.guard(q)),after);assert.equal((await tx(snap)).digest,final.digest);assert.equal(updates.length,4);
 const records=await tx(q=>q('SELECT attempts,committed FROM fixture_listening_disable_native_attempt WHERE op=$1',[operationId]));
 assert.deepEqual(records,[{attempts:JSON.stringify([a,b,c]),committed:true}]);
});
