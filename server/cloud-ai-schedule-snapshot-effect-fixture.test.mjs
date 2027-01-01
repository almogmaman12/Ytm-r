// Disposable real local SQL engines. No actual companion/owner auth,
// runtime journal admission, cloud credentials or public links.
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
import shares from './ai-shares.js';
import {createIsolatedAiScheduleSnapshotEffect,createIsolatedAiScheduleSnapshotMaterializer} from './cloud-ai-schedule-snapshot-effect-fixture.mjs';
import {isolatedTypedEffectNames,isolatedProspectiveTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalJson,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64),foreignScope='e'.repeat(64),fixtureTime=1800000000000;
const shareId='a'.repeat(32),foreignId='b'.repeat(32),revokedId='c'.repeat(32),emptyId='d'.repeat(32),corruptId='e'.repeat(32),wrongPersonId='1'.repeat(32),configVersion='f'.repeat(32),secret='1'.repeat(64),otherSecret='2'.repeat(64),operationId='12345678-1234-4234-8234-123456789abc',table='ytmr_ai_shares_v1',receipts='ytmr_private_config_v1';
const config=id=>({source:id,mode:'schedule',employee:'Synthetic Employee',aliases:{'קבלה':[],'טכנאי':[]},weeklyPrefix:'',retainRevisions:2,allowOffline:true,allowIcs:false,allowUnsaved:false,configVersion});
const shift=(date,start,end,role)=>({date,start,end,role});
const shifts=[shift('2027-01-13','17:00','01:00','טכנאי'),shift('2027-01-13','10:00','14:00','קבלה')];
const old=[shift('2027-01-11','10:00','18:00','קבלה')],older=[shift('2027-01-10','10:00','18:00','טכנאי')];
function revision(cfg,shifts,revision,at){const content=shares.snapshot(cfg,{schedule:{shifts}});return {checksum:sha(JSON.stringify(content)),revision,content,at};}
function row(id,room,hash,slot,cfg,history,synced){return canonicalRow(table,{id,room,secret_hash:hash,slot,config:JSON.stringify(cfg),history:JSON.stringify(history),synced,requests:'3',bytes:'5',full_requests:'2',change_requests:'1',last_access:'1650000000000',failures:'4',streak:2,saved_bytes:'9'});}
const cfg=config(shareId),history=[revision(cfg,old,5,fixtureTime-1000),revision(cfg,older,4,fixtureTime-2000)];
const source=row(shareId,scope,secret,0,cfg,history,String(fixtureTime-1000));
const foreign=row(foreignId,foreignScope,otherSecret,0,{mode:'document',source:foreignId},[{content:{paragraphs:[{id:'x',text:'Unrelated synthetic document'}]}}],String(fixtureTime-1000));
const revoked=canonicalRow(table,{id:revokedId,room:scope,secret_hash:null,slot:null,config:'{}',history:'[]',synced:null,requests:'0',bytes:'0',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:0,saved_bytes:'0'});
const empty=row(emptyId,scope,'3'.repeat(64),1,config(emptyId),[],null);
const corrupted=row(corruptId,scope,'4'.repeat(64),2,config(corruptId),[{...revision(config(corruptId),old,5,fixtureTime-1000),checksum:'0'.repeat(64)}],String(fixtureTime-1000));
const wrongContent={...revision(config(wrongPersonId),old,5,fixtureTime-1000).content,name:'Other Synthetic Employee'};
const wrongPerson=row(wrongPersonId,scope,'5'.repeat(64),3,config(wrongPersonId),[{checksum:sha(JSON.stringify(wrongContent)),revision:5,content:wrongContent,at:fixtureTime-1000}],String(fixtureTime-1000));
const names={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'};
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const intent=(patch={})=>{const i={operationId,scope,owner,shareId,configVersion,expectedRevision:5,expectedShareDigest:sha(JSON.stringify(source)),shifts,at:fixtureTime,...patch};return {...i,digest:sha('isolated-ai-schedule-snapshot-v1\0'+JSON.stringify(i))};};
function model(base,cursor,id=shareId,version=configVersion,at=fixtureTime){return createIsolatedAiScheduleSnapshotEffect({namespace,generation,scope,owner,epoch:'1',baseProof:{ready:true,epoch:'1',cursor,digest:base.digest,schema:schemaVersion},authorizedShareId:id,authorizedConfigVersion:version,fixtureTime:at,key:Buffer.alloc(32,7)});}
function verifyFixture(base,cursor){
 const effect=model(base,cursor),op=intent(),decision=effect.effect(base,op),encrypted=effect.seal(base,op);assert.deepEqual(effect.open(base,op,encrypted),decision);
 assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(decision.productionEligible,false);
 const after=decision.effect.after,retained=JSON.parse(after.history),expected=revision(cfg,shifts,6,fixtureTime);
 assert.equal(after.secret_hash,secret);assert.equal(after.slot,0);assert.equal(after.config,source.config);assert.equal(after.streak,0);
 assert.equal(after.synced,String(fixtureTime));assert.equal(after.requests,source.requests);
 assert.equal(retained.length,2);assert.deepEqual(retained[0],expected);assert.deepEqual(retained[1],history[0]);assert.equal(expected.content.name,'Synthetic Employee');
 assert.equal(expected.content.shifts.find(x=>x.role==='טכנאי').durationMinutes,480);
 assert.equal(decision.effect.result.revision,6);assert.equal(decision.effect.result.checksum,expected.checksum);
 assert.equal(decision.data.count,base.count+1);assert.equal(decision.proof.cursor,String(BigInt(cursor)+2n));
 for(const r of [foreign,revoked,empty,corrupted,wrongPerson])assert.deepEqual(decision.data.rows.get(table).get(JSON.stringify({id:r.id})).value,r);
 assert.doesNotMatch(JSON.stringify([decision.operation,decision.effect.receipt]),/Unrelated synthetic document|11111111111111111111111111111111|22222222222222222222222222222222/);
 assert.doesNotMatch(encrypted,/Unrelated synthetic document|Synthetic Employee|11111111111111111111111111111111/);
 for(const invalid of [intent({scope:foreignScope}),intent({owner:'8'.repeat(64)}),intent({at:fixtureTime+1}),intent({shareId:foreignId,expectedShareDigest:sha(JSON.stringify(foreign))}),intent({configVersion:'8'.repeat(32)}),intent({expectedRevision:4}),intent({expectedShareDigest:'0'.repeat(64)}),intent({shifts:[{...shifts[0],employee:'Other employee'}]}),intent({shifts:[...shifts,{...shifts[0]}]}),intent({shifts:old}),{...op,digest:'0'.repeat(64)},{...op,paragraphs:['Other employee']}])assert.throws(()=>effect.effect(base,invalid));
 assert.throws(()=>model(base,cursor,revokedId).effect(base,intent({shareId:revokedId,expectedRevision:0,expectedShareDigest:sha(JSON.stringify(revoked))})),/Conflict/);
 assert.throws(()=>model(base,cursor,corruptId).effect(base,intent({shareId:corruptId,expectedShareDigest:sha(JSON.stringify(corrupted))})),/checksum/);
 assert.throws(()=>model(base,cursor,wrongPersonId).effect(base,intent({shareId:wrongPersonId,expectedShareDigest:sha(JSON.stringify(wrongPerson))})),/projection/);
 assert.throws(()=>effect.effect(decision.data,op),/Base changed/);
 assert.throws(()=>model(decision.data,decision.proof.cursor).effect(decision.data,op),/Conflict/);
 assert.equal(isolatedTypedEffectNames.includes('ai-schedule-snapshot'),false);assert.equal(isolatedProspectiveTypedEffectNames.includes('ai-schedule-snapshot'),false);
 return {effect,op,decision};
}
for(const provider of ['postgres','d1','turso'])test(provider+' local scoped snapshot append, retained revision truncation, fresh synthetic permission and lost ACK',async t=>{
 let tx;
 if(provider==='postgres'){
  const pg=new PGlite();t.after(()=>pg.close());
  const ep=postgres.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
  await ep.init();tx=f=>ep.transaction(f);
  await tx(async q=>{for(const m of recovery.postgresRecoveryMigration())await q(m.sql);for(const r of [source,foreign,revoked,empty,corrupted,wrongPerson]){const x=statements(provider,table).upsert(r);await q(x.sql,x.params);}await postgres.install(q,await postgres.schemaOf(q));});
 }else{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration(undefined,provider))db.exec(sql);
  const q=async (sql,params=[])=>db.prepare(sql).all(...params);
  tx=async f=>{db.exec('BEGIN IMMEDIATE');try{const r=await f(q);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  await tx(async q=>{for(const r of [source,foreign,revoked,empty,corrupted,wrongPerson]){const x=statements(provider,table).upsert(r);await q(x.sql,x.params);}});
 }
 const snap=q=>checkpoint.inventory({provider,run:batch(q)}),base=await tx(snap);
 const cursor=provider==='postgres'?(await tx(q=>postgres.guard(q))).revision:'17';
 const {effect,op,decision}=verifyFixture(base,cursor);
 let dispatches=0,failReceipt=false,loseAck=false,previousGrant;
 const wrapped=async f=>{let changed=false;const r=await tx(q=>f(async (sql,params)=>{
  if(sql.includes('UPDATE ytmr_ai_shares_v1 SET history=')){dispatches++;changed=true;}
  if(failReceipt&&sql.includes('INSERT INTO ytmr_private_config_v1'))throw Error('fixture receipt failure');
  return q(sql,params);
 }));if(changed&&loseAck)throw Error('synthetic lost COMMIT ACK');return r;};
 const auth=async challenge=>{previousGrant={verified:true,challenge};return previousGrant;};
 const factory=(e=effect,authorize=auth)=>createIsolatedAiScheduleSnapshotMaterializer({effect:e,provider,transaction:wrapped,authorize,now:()=>fixtureTime});
 const rejected=factory(effect,async challenge=>({verified:false,challenge}));
 assert.equal((await rejected.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);
 const bad=factory(effect,async challenge=>{await auth(challenge);return {verified:true,challenge:{...challenge,configVersion:'8'.repeat(32)}};});
 assert.equal((await bad.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);
 const replay=factory(effect,async()=>previousGrant);assert.equal((await replay.materialize(base,op)).status,'authorization_required');assert.equal(dispatches,0);
 failReceipt=true;const rollback=factory();
 assert.equal((await rollback.materialize(base,op)).status,'unconfirmed');assert.equal(dispatches,1);
 assert.equal((await rollback.materialize(base,op)).status,'fresh_request_required');assert.equal((await tx(snap)).digest,base.digest);
 failReceipt=false;loseAck=true;
 const nextOp=intent({operationId:'22345678-1234-4234-8234-123456789abc'}),nextDecision=effect.effect(base,nextOp);
 const fresh=factory();assert.deepEqual(await fresh.materialize(base,nextOp),{status:'verified_fixture',productionEligible:false,applicationAck:false,authorityGranted:false});
 assert.equal(dispatches,2);assert.equal((await fresh.readback(base,nextOp)).status,'verified_fixture');assert.equal(dispatches,2);
 assert.equal((await fresh.materialize(base,nextOp)).status,'fresh_request_required');
 assert.equal((await factory().materialize(base,nextOp)).status,'conflict');assert.equal(dispatches,2);
 const actual=await tx(snap);assert.deepEqual(actual.rows,nextDecision.data.rows);assert.equal(actual.digest,nextDecision.proof.digest);
 // First publish of a previously authorized active empty share, never a
 // creation/reconfiguration. Same fixture exact grant and zero revision.
 loseAck=false;
 const emptyEffect=model(actual,nextDecision.proof.cursor,emptyId),firstOp=intent({operationId:'32345678-1234-4234-8234-123456789abc',shareId:emptyId,expectedRevision:0,expectedShareDigest:sha(JSON.stringify(empty))});
 const firstDecision=emptyEffect.effect(actual,firstOp);assert.equal(firstDecision.effect.result.revision,1);
 assert.equal((await factory(emptyEffect).materialize(actual,firstOp)).status,'verified_fixture');assert.equal(dispatches,3);
 const afterFirst=await tx(snap);assert.deepEqual(afterFirst.rows,firstDecision.data.rows);
 // An existing share revoked after the pinned base cannot be resurrected.
 const laterTime=fixtureTime+1000,newEffect=model(afterFirst,firstDecision.proof.cursor,shareId,configVersion,laterTime);
 const afterRow=afterFirst.rows.get(table).get(JSON.stringify({id:shareId})).value;
 const staleOp=intent({operationId:'42345678-1234-4234-8234-123456789abc',expectedRevision:6,expectedShareDigest:sha(JSON.stringify(afterRow)),shifts:old,at:laterTime});
 assert.equal(newEffect.effect(afterFirst,staleOp).effect.result.revision,7);
 await tx(async q=>{if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");assert.equal((await operations.operations(names[provider],batch(q)).rotateShare(scope,shareId,'6'.repeat(64),secret)).id,shareId);});
 const rejectedAfterRotate=createIsolatedAiScheduleSnapshotMaterializer({effect:newEffect,provider,transaction:wrapped,authorize:auth,now:()=>laterTime});
 assert.equal((await rejectedAfterRotate.materialize(afterFirst,staleOp)).status,'conflict');assert.equal(dispatches,3);
 await tx(async q=>{if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");assert.equal(await operations.operations(names[provider],batch(q)).revokeShare(scope,shareId),true);});
 const rejectedAfterRevoke=createIsolatedAiScheduleSnapshotMaterializer({effect:newEffect,provider,transaction:wrapped,authorize:auth,now:()=>laterTime});
 assert.equal((await rejectedAfterRevoke.materialize(afterFirst,staleOp)).status,'conflict');assert.equal(dispatches,3);
 const revokedAfter=(await tx(snap)).rows.get(table).get(JSON.stringify({id:shareId})).value;
 assert.equal(revokedAfter.slot,null);assert.equal(revokedAfter.secret_hash,null);assert.equal(revokedAfter.history,'[]');
});
