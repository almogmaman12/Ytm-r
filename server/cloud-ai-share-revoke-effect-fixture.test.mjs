// Disposable local SQL engines. No external calls, live authentication or
// production journal admission. The authorization oracle is synthetic.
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
import {createIsolatedAiShareRevokeEffect,createIsolatedAiShareRevokeMaterializer} from './cloud-ai-share-revoke-effect-fixture.mjs';
import {isolatedTypedEffectNames,isolatedProspectiveTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),foreignScope='e'.repeat(64),fixtureTime=1800000000000;
const shareId='a'.repeat(32),foreignId='b'.repeat(32),secret='1'.repeat(64),foreignSecret='2'.repeat(64),operationId='12345678-1234-4234-8234-123456789abc',table='ytmr_ai_shares_v1',receipts='ytmr_private_config_v1';
const config=id=>JSON.stringify({mode:'document',source:id,retainRevisions:2,configVersion:'f'.repeat(32),title:'Synthetic source'});
function share(id,room,hash){return canonicalRow(table,{id,room,secret_hash:hash,slot:0,config:config(id),history:'[{"private":"Synthetic source retained text"}]',synced:'1650000000000',requests:'3',bytes:'5',full_requests:'2',change_requests:'1',last_access:'1650000000000',failures:'4',streak:2,saved_bytes:'9'});}
const source=share(shareId,scope,secret),other=share(foreignId,foreignScope,foreignSecret);
const name={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'};
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const intent=(patch={})=>{const i={operationId,scope,owner,shareId,expectedShareDigest:sha(JSON.stringify(source)),at:fixtureTime,...patch};return {...i,digest:sha('isolated-ai-share-revoke-v1\0'+JSON.stringify(i))};};
function model(base,cursor){return createIsolatedAiShareRevokeEffect({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:base.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7)});}
function verifyFixture(base,cursor){
 const effect=model(base,cursor),op=intent(),decision=effect.effect(base,op),encrypted=effect.seal(base,op);assert.deepEqual(effect.open(base,op,encrypted),decision);
 assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.equal(decision.effect.after.secret_hash,null);assert.equal(decision.effect.after.slot,null);assert.equal(decision.effect.after.config,'{}');assert.equal(decision.effect.after.history,'[]');assert.equal(decision.effect.after.synced,null);assert.equal(decision.effect.after.requests,'0');
 assert.equal(decision.data.count,base.count+1);assert.equal(decision.proof.cursor,String(BigInt(cursor)+2n));
 assert.deepEqual(decision.data.rows.get(table).get(JSON.stringify({id:foreignId})).value,other);
 assert.doesNotMatch(JSON.stringify([decision.operation,decision.effect.receipt]),/Synthetic source|11111111111111111111111111111111/);assert.doesNotMatch(encrypted,/Synthetic source|11111111111111111111111111111111/);
 for(const invalid of [intent({scope:foreignScope}),intent({owner:'8'.repeat(64)}),intent({at:fixtureTime+1}),intent({shareId:foreignId,expectedShareDigest:sha(JSON.stringify(other))}),intent({expectedShareDigest:'0'.repeat(64)}),{...op,digest:'0'.repeat(64)},{...op,grant:{verified:true}}])assert.throws(()=>effect.effect(base,invalid));
 assert.throws(()=>effect.effect(decision.data,op),/Base changed/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,op),/Conflict/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,intent({operationId:'22345678-1234-4234-8234-123456789abc',expectedShareDigest:sha(JSON.stringify(decision.effect.after))})),/Conflict/);
 assert.equal(isolatedTypedEffectNames.includes('ai-share-revoke'),false);assert.equal(isolatedProspectiveTypedEffectNames.includes('ai-share-revoke'),false);
 return {effect,op,decision};
}
for(const provider of ['postgres','d1','turso'])test(provider+' local exact revoke/tombstone, fresh authorization, atomic receipt and lost-ACK readback',async t=>{
 let tx;
 if(provider==='postgres'){
  const pg=new PGlite();t.after(()=>pg.close());
  const ep=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
  await ep.init();tx=f=>ep.transaction(f);
  await tx(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);for(const row of [source,other]){const x=statements(provider,table).upsert(row);await q(x.sql,x.params);}await postgres.install(q,await postgres.schemaOf(q));});
 }else{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration(undefined,provider))db.exec(sql);
  const q=async (sql,params=[])=>db.prepare(sql).all(...params);
  tx=async f=>{db.exec('BEGIN IMMEDIATE');try{const r=await f(q);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  await tx(async q=>{for(const row of [source,other]){const x=statements(provider,table).upsert(row);await q(x.sql,x.params);}});
 }
 const snap=q=>checkpoint.inventory({provider,run:batch(q)}),base=await tx(snap);
 const cursor=provider==='postgres'?(await tx(q=>postgres.guard(q))).revision:'17';
 const {effect,op,decision}=verifyFixture(base,cursor);
 let dispatches=0,authorization=0,failReceipt=false,loseAck=false,grant,now=fixtureTime;
 const wrapped=async f=>{let changed=false;const r=await tx(q=>f(async (sql,params)=>{
  if(sql.includes('UPDATE ytmr_ai_shares_v1 SET slot=NULL')){dispatches++;changed=true;}
  if(failReceipt&&sql.includes('INSERT INTO ytmr_private_config_v1'))throw Error('fixture receipt failure');
  return q(sql,params);
 }));if(changed&&loseAck)throw Error('synthetic lost commit ACK');return r;};
 const factory=authorize=>createIsolatedAiShareRevokeMaterializer({effect,provider,transaction:wrapped,authorize,now:()=>now});
 const auth=async challenge=>{authorization++;grant={verified:true,challenge};return grant;};
 const rejected=factory(async challenge=>({verified:false,challenge}));
 assert.equal((await rejected.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);
 assert.equal((await rejected.materialize(base,op)).status,'fresh_request_required');
 const expired=factory(async challenge=>{now+=6000;return {verified:true,challenge};});
 assert.equal((await expired.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);now=fixtureTime;
 const cancelled=factory(async()=>{throw Error('authorization cancelled');});
 assert.equal((await cancelled.materialize(base,op)).status,'unconfirmed');assert.equal(dispatches,0);
 const stale=factory(async challenge=>({...await auth(challenge),challenge:{...challenge,owner:'8'.repeat(64)}}));
 assert.equal((await stale.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);
 const replay=factory(async()=>grant);
 assert.equal((await replay.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);
 failReceipt=true;const rollback=factory(auth);
 assert.equal((await rollback.materialize(base,op)).status,'unconfirmed');assert.equal(dispatches,1);
 assert.equal((await rollback.materialize(base,op)).status,'fresh_request_required');
 assert.equal((await tx(snap)).digest,base.digest);
 failReceipt=false;loseAck=true;
 // Distinct fresh user request after a proved local rollback; do not reuse the
 // previous immutable operation ID. This is not a queue replay.
 const nextOp=intent({operationId:'22345678-1234-4234-8234-123456789abc'}),nextDecision=effect.effect(base,nextOp);
 const fresh=factory(auth),committed=await fresh.materialize(base,nextOp);
 assert.deepEqual(committed,{status:'verified_fixture',productionEligible:false,applicationAck:false,authorityGranted:false});
 assert.equal(dispatches,2);assert.equal((await fresh.materialize(base,nextOp)).status,'fresh_request_required');
 assert.equal((await fresh.readback(base,nextOp)).status,'verified_fixture');assert.equal(dispatches,2);
 const reopened=factory(auth);assert.equal((await reopened.materialize(base,nextOp)).status,'conflict');assert.equal(dispatches,2);
 const actual=await tx(snap);assert.deepEqual(actual.rows,nextDecision.data.rows);assert.equal(actual.digest,nextDecision.proof.digest);
 assert.equal(actual.rows.get(receipts).size,base.rows.get(receipts).size+1);
 // Existing named functions cannot look up revoked bearer, rotate or consume
 // the permanently used ID again. New grants require a different share ID.
 await tx(async q=>{const ops=operations.operations(name[provider],batch(q));
  if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  assert.equal(await ops.readShareByHash(secret),null);
  assert.equal(await ops.readShare(scope,shareId),null);
  assert.equal(await ops.rotateShare(scope,shareId,'3'.repeat(64),secret),null);
  assert.equal((await ops.createShare(scope,shareId,'3'.repeat(64),config(shareId))).status,'grant-used');
  assert.equal((await ops.readShareByHash(foreignSecret)).id,foreignId);
 });
 assert.equal(dispatches,2);assert.equal(authorization,3);
});
