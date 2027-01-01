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
import {createIsolatedCompanionBackupRefreshEffect,createIsolatedCompanionBackupRefreshMaterializer} from './cloud-companion-backup-refresh-effect-fixture.mjs';
import {isolatedTypedEffectNames,isolatedProspectiveTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),foreignScope='e'.repeat(64),fixtureTime=1800000000000;
const operationId='12345678-1234-4234-8234-123456789abc',table='ytmr_companion_backup_v1',receipts='ytmr_private_config_v1';
// Fixed purely synthetic opaque bytes, never a real backup or encryption key.
const oldEnvelope=Buffer.alloc(96,17).toString('base64'),nextEnvelope=Buffer.alloc(96,41).toString('base64'),foreignEnvelope=Buffer.alloc(80,91).toString('base64');
const source=canonicalRow(table,{room:scope,envelope:oldEnvelope,updated:String(fixtureTime-1000)}),other=canonicalRow(table,{room:foreignScope,envelope:foreignEnvelope,updated:String(fixtureTime-1000)});
const name={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'};
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const intent=(patch={})=>{const i={operationId,scope,owner,expectedBackupDigest:sha(JSON.stringify(source)),nextEnvelopeDigest:sha(nextEnvelope),at:fixtureTime,...patch};return {...i,digest:sha('isolated-companion-backup-refresh-v1\0'+JSON.stringify(i))};};
function model(base,cursor,patch={}){return createIsolatedCompanionBackupRefreshEffect({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:base.digest,schema:schemaVersion},fixtureTime,key:Buffer.alloc(32,7),syntheticNextEnvelope:nextEnvelope,...patch});}
function verifyFixture(base,cursor){
 const effect=model(base,cursor),op=intent(),decision=effect.effect(base,op),cipher=effect.seal(base,op);
 assert.deepEqual(effect.open(base,op,cipher),decision);
 assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 assert.deepEqual(decision.effect.after,{room:scope,envelope:nextEnvelope,updated:String(fixtureTime)});
 assert.equal(decision.data.count,base.count+1);assert.equal(decision.proof.cursor,String(BigInt(cursor)+3n));
 assert.deepEqual(decision.data.rows.get(table).get(JSON.stringify({room:foreignScope})).value,other);
 for(const envelope of [oldEnvelope,nextEnvelope,foreignEnvelope]){
  assert.ok(!JSON.stringify([decision.operation,decision.effect.receipt]).includes(envelope));assert.ok(!cipher.includes(envelope));
 }
 for(const invalid of [intent({scope:foreignScope}),intent({owner:'8'.repeat(64)}),intent({at:fixtureTime+1}),intent({expectedBackupDigest:'0'.repeat(64)}),intent({nextEnvelopeDigest:sha(foreignEnvelope)}),{...op,digest:'0'.repeat(64)},{...op,envelope:nextEnvelope}])assert.throws(()=>effect.effect(base,invalid));
 for(const malformed of [null,'not valid!','YWJj',nextEnvelope+'=',Buffer.alloc(257).toString('base64')])assert.throws(()=>model(base,cursor,{syntheticNextEnvelope:malformed}),/Invalid synthetic envelope/);
 assert.throws(()=>effect.open(base,op,cipher+'='));assert.throws(()=>effect.effect(decision.data,op),/Base changed/);
 assert.throws(()=>model(base,cursor,{fixtureTime:fixtureTime-1000}).effect(base,intent({at:fixtureTime-1000})),/Non-increasing/);
 assert.throws(()=>model(base,cursor,{syntheticNextEnvelope:oldEnvelope}).effect(base,intent({nextEnvelopeDigest:sha(oldEnvelope)})),/unchanged backup/);
 assert.equal(isolatedTypedEffectNames.includes('companion-backup-refresh'),false);assert.equal(isolatedProspectiveTypedEffectNames.includes('companion-backup-refresh'),false);
 return {effect,op,decision,cipher};
}
for(const provider of ['postgres','d1','turso'])test(provider+' synthetic encrypted backup refresh: exact bound base, revoked grant rollback, lost ACK and no replay',async t=>{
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
 const {effect,op,cipher}=verifyFixture(base,cursor);
 let dispatches=0,failReceipt=false,loseAck=false,failReturned=false,now=fixtureTime,priorGrant,authorizedPurposes=[];
 const wrapped=async f=>{let changed=false;const r=await tx(q=>f(async (sql,params)=>{
   const write=sql.includes('INSERT INTO "ytmr_companion_backup_v1"')||sql.includes('INSERT INTO ytmr_companion_backup_v1');
   if(write){dispatches++;changed=true;}
   if(failReceipt&&sql.includes('INSERT INTO ytmr_private_config_v1'))throw Error('fixture receipt failure');
   const result=await q(sql,params);
   if(write&&failReturned)return result.map(row=>({...row,room:foreignScope}));
   return result;
 }));if(changed&&loseAck)throw Error('synthetic lost commit ACK');return r;};
 const factory=(authorize,mode='isolated-local')=>createIsolatedCompanionBackupRefreshMaterializer({effect,provider,transaction:wrapped,authorize,now:()=>now,mode});
 const auth=async challenge=>{authorizedPurposes.push(challenge.purpose);priorGrant={verified:true,challenge};return priorGrant;};
 assert.throws(()=>factory(auth,'hosted'));
 assert.throws(()=>createIsolatedCompanionBackupRefreshMaterializer({effect:{...effect},provider,transaction:wrapped,authorize:auth,mode:'isolated-local'}));
 const rejected=factory(async challenge=>({verified:false,challenge}));
 assert.equal((await rejected.materialize(base,op,cipher)).status,'authorization_required');assert.equal(dispatches,0);
 assert.equal((await rejected.materialize(base,op,cipher)).status,'fresh_request_required');
 const expired=factory(async challenge=>{now+=6000;return {verified:true,challenge};});
 assert.equal((await expired.materialize(base,op,cipher)).status,'authorization_required');now=fixtureTime;assert.equal(dispatches,0);
 const wrongOwner=factory(async challenge=>({verified:true,challenge:{...challenge,owner:foreignScope}}));
 assert.equal((await wrongOwner.materialize(base,op,cipher)).status,'authorization_required');
 const prior=factory(async challenge=>{priorGrant={verified:false,challenge};return priorGrant;});
 await prior.materialize(base,op,cipher);
 const replay=factory(async()=>({...priorGrant,verified:true}));
 assert.equal((await replay.materialize(base,op,cipher)).status,'authorization_required');assert.equal(dispatches,0);
 assert.equal((await factory(auth).materialize(base,op,cipher+'=')).status,'unconfirmed');assert.equal(dispatches,0);
 // Real native update rolled back when fresh commit grant is revoked.
 const revoked=factory(async challenge=>({verified:challenge.purpose==='materialize',challenge}));
 const denial=await revoked.materialize(base,op,cipher);assert.equal(denial.status,'authorization_required');
 assert.equal(dispatches,1);assert.equal((await tx(snap)).digest,base.digest);
 assert.equal((await revoked.materialize(base,op,cipher)).status,'fresh_request_required');
 const retryOp=intent({operationId:'22345678-1234-4234-8234-123456789abc'}),retryCipher=effect.seal(base,retryOp);
 failReturned=true;
 const malformed=factory(auth);assert.equal((await malformed.materialize(base,retryOp,retryCipher)).status,'unconfirmed');
 assert.equal(dispatches,2);assert.equal((await tx(snap)).digest,base.digest);failReturned=false;
 const receiptOp=intent({operationId:'32345678-1234-4234-8234-123456789abc'}),receiptCipher=effect.seal(base,receiptOp);
 failReceipt=true;
 const rollback=factory(auth);assert.equal((await rollback.materialize(base,receiptOp,receiptCipher)).status,'unconfirmed');
 assert.equal(dispatches,3);assert.equal((await tx(snap)).digest,base.digest);failReceipt=false;
 // Separate immutable request after proven local rollback. Simulate lost
 // acknowledgement after actual commit; re-read only, no extra mutation.
 const nextOp=intent({operationId:'42345678-1234-4234-8234-123456789abc'}),nextDecision=effect.effect(base,nextOp),nextCipher=effect.seal(base,nextOp);
 loseAck=true;const fresh=factory(auth),committed=await fresh.materialize(base,nextOp,nextCipher);
 assert.deepEqual(committed,{status:'verified_fixture',productionEligible:false,applicationAck:false,authorityGranted:false});
 assert.equal(dispatches,4);assert.equal((await fresh.materialize(base,nextOp,nextCipher)).status,'fresh_request_required');
 assert.equal((await fresh.readback(base,nextOp,nextCipher)).status,'verified_fixture');assert.equal(dispatches,4);
 assert.equal((await factory(async challenge=>({verified:false,challenge})).readback(base,nextOp,nextCipher)).status,'authorization_required');
 assert.equal((await factory(auth).materialize(base,nextOp,nextCipher)).status,'conflict');assert.equal(dispatches,4);
 const actual=await tx(snap);assert.deepEqual(actual.rows,nextDecision.data.rows);assert.equal(actual.digest,nextDecision.proof.digest);
 assert.deepEqual(actual.rows.get(table).get(JSON.stringify({room:foreignScope})).value,other);
 assert.ok(authorizedPurposes.includes('materialize'));assert.ok(authorizedPurposes.includes('commit'));assert.ok(authorizedPurposes.includes('readback'));
 // Even a fully canonical inventory with malformed prior opaque bytes
 // cannot authorize materialization. Build it in this disposable DB only.
 const malformedPrior=canonicalRow(table,{room:scope,envelope:'not base64',updated:String(fixtureTime-1)});
 await tx(async q=>{
  if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
  const write=statements(provider,table).upsert(malformedPrior);await q(write.sql,write.params);
 });
 const malformedBase=await tx(snap),malformedCursor=provider==='postgres'?(await tx(q=>postgres.guard(q))).revision:'22';
 assert.throws(()=>model(malformedBase,malformedCursor).effect(malformedBase,intent({operationId:'52345678-1234-4234-8234-123456789abc',expectedBackupDigest:sha(JSON.stringify(malformedPrior))})),/Invalid synthetic envelope/);
});
