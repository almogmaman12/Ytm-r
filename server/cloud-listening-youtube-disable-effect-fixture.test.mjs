// Disposable SQL fixtures only. No service route, queue, or provider I/O.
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
import {createIsolatedListeningYoutubeDisableEffect} from './cloud-listening-youtube-disable-effect-fixture.mjs';
import {isolatedTypedEffectNames,isolatedProspectiveTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalRow,canonicalJson,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),foreignScope='e'.repeat(64),fixtureTime=1800000000000;
const operationId='12345678-1234-4234-8234-123456789abc',table='ytmr_listening_settings_v1',receipts='ytmr_private_config_v1';
const input='{"enabled":true,"includeYoutube":true,"allowPaired":false,"retentionDays":90,"extra":{"includeYoutube":true,"wide":9223372036854775807,"negative":-9223372036854775808,"exact":0.00000000000000000000000000001,"text":"string \\"includeYoutube\\":true"},"arr":[{"includeYoutube":true}]}';
const expected=canonicalJson(input.replace('"includeYoutube":true','"includeYoutube":false'));
const source=canonicalRow(table,{room:scope,data:input}),other=canonicalRow(table,{room:foreignScope,data:input});
const sessionTable='ytmr_listening_sessions_v1';
const existingSession=canonicalRow(sessionTable,{room:scope,id:'67890123-4567-4234-8234-123456789abc',day:'2026-12-31',track:'synthetic',title:'Synthetic history',artist:'Fixture',site:'yt',video_id:'',duration:180,started:'1800000000000',ended:'1800000001000',listened:'1000',plays:0,short:1,art:''});
const sourceRows=[[table,source],[table,other],[sessionTable,existingSession]];
const name={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'};
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const intent=(patch={})=>{const i={operationId,scope,owner,expectedSettingsDigest:sha(JSON.stringify(source)),at:fixtureTime,...patch};return {...i,digest:sha('isolated-listening-youtube-disable-v1\0'+JSON.stringify(i))};};
function model(base,cursor){return createIsolatedListeningYoutubeDisableEffect({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:base.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7)});}
function verifyFixture(base,cursor){
 const effect=model(base,cursor),op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);assert.deepEqual(effect.open(base,op,cipher),decision);
 assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.equal(decision.effect.after.data,expected);assert.match(decision.effect.after.data,/9223372036854775807/);
 assert.equal(decision.data.count,base.count+1);assert.equal(decision.proof.cursor,String(BigInt(cursor)+2n));
 assert.deepEqual(decision.data.rows.get(table).get(JSON.stringify({room:foreignScope})).value,other);
 assert.deepEqual(decision.data.rows.get(sessionTable),base.rows.get(sessionTable));
 for(const invalid of [intent({scope:foreignScope}),intent({owner:'8'.repeat(64)}),intent({at:fixtureTime+1}),intent({expectedSettingsDigest:'0'.repeat(64)}),{...op,digest:'0'.repeat(64)},{...op,field:'allowPaired'}])assert.throws(()=>effect.effect(base,invalid));
 assert.throws(()=>effect.effect(decision.data,op),/Base changed/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,intent({operationId:'22345678-1234-4234-8234-123456789abc',expectedSettingsDigest:sha(JSON.stringify(decision.effect.after))})),/Unsupported predecessor/);
 assert.equal(isolatedTypedEffectNames.includes('listening-youtube-disable'),false);assert.equal(isolatedProspectiveTypedEffectNames.includes('listening-youtube-disable'),false);
 return {effect,op,decision};
}
for(const provider of ['postgres','d1','turso'])test(provider+' local existing settings CAS + exact unknown fields + receipt rollback and lost ACK readback',async t=>{
 let tx;
 if(provider==='postgres'){
  const pg=new PGlite();t.after(()=>pg.close());
  const ep=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
  await ep.init();tx=f=>ep.transaction(f);
  await tx(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);for(const [n,row] of sourceRows){const x=statements(provider,n).upsert(row);await q(x.sql,x.params);}await postgres.install(q,await postgres.schemaOf(q));});
 }else{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration(undefined,provider))db.exec(sql);
  const q=async (sql,params=[])=>db.prepare(sql).all(...params);
  tx=async f=>{db.exec('BEGIN IMMEDIATE');try{const r=await f(q);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  await tx(async q=>{for(const [n,row] of sourceRows){const x=statements(provider,n).upsert(row);await q(x.sql,x.params);}});
 }
 const snap=q=>checkpoint.inventory({provider,run:batch(q)}),base=await tx(snap);
 const cursor=provider==='postgres'?(await tx(q=>postgres.guard(q))).revision:'17';
 const {decision}=verifyFixture(base,cursor);
 let dispatches=0;
 const apply=async fail=>tx(async q=>{
  if(provider==='postgres'){const g=await postgres.guard(q);assert.equal(g.epoch,1);assert.equal(g.revision,cursor);assert.equal(g.phase,'active');}
  assert.equal((await snap(q)).digest,base.digest);
  const ops=operations.operations(name[provider],batch(q)),raw=await ops.getListeningSettings(scope);
  assert.equal(canonicalJson(raw),decision.effect.before.data);
  if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  dispatches++;
  const saved=await ops.setListeningSettings(scope,decision.effect.after.data,raw);
  assert.equal(canonicalJson(saved),expected);assert.equal(await ops.getListeningSettings(scope),saved);
  if(fail)throw Error('receipt failed');
  const receipt=decision.effect.receipt;
  await q(provider==='postgres'?'INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)':'INSERT INTO ytmr_private_config_v1(name,data) VALUES (?1,?2)',[receipt.name,receipt.data]);
  if(provider==='postgres')assert.equal((await postgres.guard(q)).revision,decision.proof.cursor);
  assert.equal((await snap(q)).digest,decision.proof.digest);
 });
 await assert.rejects(apply(true),/receipt failed/);assert.equal((await tx(snap)).digest,base.digest);
 await assert.rejects(async()=>{await apply(false);throw Error('synthetic lost commit ACK');},/lost commit ACK/);
 const actual=await tx(snap);assert.deepEqual(actual.rows,decision.data.rows);assert.equal(actual.digest,decision.proof.digest);
 assert.deepEqual(actual.rows.get(receipts).get(JSON.stringify({name:decision.effect.receipt.name})).value,decision.effect.receipt);
 if(provider==='postgres')assert.equal((await tx(q=>postgres.guard(q))).revision,decision.proof.cursor);
 assert.equal(dispatches,2); // exact readback, no additional attempt
 // Conditional stale or missing rows do not silently upsert. PG's existing
 // statement fence counts the attempted SQL statement, not its row effect.
 await tx(async q=>{
  if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  const ops=operations.operations(name[provider],batch(q));
  assert.equal(await ops.setListeningSettings(scope,input,input),null); // stale predecessor
  assert.equal(await ops.setListeningSettings('8'.repeat(64),input,input),null);
  assert.equal(await ops.getListeningSettings('8'.repeat(64)),null);
  assert.equal(canonicalJson(await ops.getListeningSettings(scope)),expected);
  assert.equal(canonicalJson(await ops.getListeningSettings(foreignScope)),source.data);
  // Old callers continue ordinary legacy upsert semantics and return shape.
  assert.equal(await ops.setListeningSettings('8'.repeat(64),input),undefined);
  assert.equal(canonicalJson(await ops.getListeningSettings('8'.repeat(64))),source.data);
 });
});
test('named listening CAS rejects malformed and unconfirmed returned rows, no redispatch',async()=>{
 const next=canonicalJson(input),results=[[{room:scope,data:next},{room:scope,data:next}],[{room:foreignScope,data:next}],[{room:scope,data:'{}'}],[{room:scope,data:next,extra:1}],[{room:scope,data:{}}]];
 for(const rows of results){let calls=0;const ops=operations.operations('Neon',async()=>{calls++;return [rows];});await assert.rejects(ops.setListeningSettings(scope,next,next),/unconfirmed/);assert.equal(calls,1);}
 let calls=0;const unavailable=operations.operations('Neon',async()=>{calls++;throw Error('lost ACK');});await assert.rejects(unavailable.setListeningSettings(scope,next,next),/lost ACK/);assert.equal(calls,1);
 await assert.rejects(unavailable.setListeningSettings(scope,next,false),/Invalid/);
 await assert.rejects(unavailable.setListeningSettings(scope,next,'{"x":1,"x":2}'));assert.equal(calls,1);
});
