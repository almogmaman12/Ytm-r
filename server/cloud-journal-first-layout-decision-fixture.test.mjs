// Isolated one-operation journal-first canonical decision fixture.
// Synthetic exact base and layout admission only. No production owner,
// real authorization, wall-clock claim, generic replay or cross-owner
// mutation. Native local transaction + AEAD; no hosted/process durability.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoints from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import layouts from './phone-layout.js';
import {isolatedLayoutDecisionSeed,createIsolatedLayoutDecision,isolatedLayoutDecisionContract} from './cloud-journal-first-layout-decision-fixture.mjs';
const {schemaVersion,canonicalRow,migration,statements}=portable;
const layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const namespace='a'.repeat(64),scope='b'.repeat(64),owner='c'.repeat(64),epoch='1',version='9007199254740993';
const fixedNow=1800000000000,MAX_BYTES=1024*1024;
const sha=x=>createHash('sha256').update(x).digest('hex');
const err=code=>Object.assign(Error(code),{code});
const tx=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
function operation(id='12345678-1234-4234-8234-123456789abc',layout=input,expectedVersion=version){
 const intent={operationId:id,scope,owner,expectedVersion,layout:layouts.cleanLayout(layout)};
 return {...intent,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(intent)),expiresAt:fixedNow+60000};
}
async function shadow(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const op of [...migration(schemaVersion,'turso'),...checkpoints.provision()])db.exec(op.sql);
 const initial=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
 const insert=statements('turso',layoutTable).upsert(initial);db.prepare(insert.sql).run(...insert.params);
 let online=true,calls=0;
 const runAtomic=async batch=>{calls++;if(!online)throw err('source_offline');return tx(db,()=>batch.map(({sql,params})=>db.prepare(sql).all(...params)));};
 const target=recovery.createSqliteRecoveryTarget({provider:'turso',runAtomic,authorize:i=>i.provider==='turso'&&i.eligible===false});
 return {db,target:target.target,initial,offline:()=>online=false,calls:()=>calls};
}

function journal(t,base,baseProof,{maxDecisionBytes=MAX_BYTES}={}){
 const config={namespace,generation:'d'.repeat(64),scope,owner,epoch,expectedVersion:version,fixtureTime:fixedNow,baseProof,key:Buffer.alloc(32,7)};
 const seed=isolatedLayoutDecisionSeed(config,base),db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE decision(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');db.prepare('INSERT INTO decision VALUES(1,?)').run(seed.raw);
 let online=true,lose=false,cut=false,calls=0,attempts=0,baseAllowed=true,admissionAllowed=true,delay=false,releaseDelayed;
 const raw=()=>db.prepare('SELECT raw FROM decision WHERE id=1').get().raw;
 const store={transport:isolatedLayoutDecisionContract,productionEligible:false,bindingDigest:seed.bindingDigest,
  async read(){if(!online)throw err('journal_offline');return raw();},
  async cas(before,after){
   if(!online)throw err('journal_offline');attempts++;if(delay){delay=false;await new Promise(r=>releaseDelayed=r);}
   const changed=tx(db,()=>{
    if(raw()!==before)return false;
    assert.equal(JSON.parse(before).phase,'empty');assert.equal(JSON.parse(after).phase,'decided');
    const n=db.prepare('UPDATE decision SET raw=? WHERE id=1 AND raw=?').run(after,before).changes;
    if(n===1)calls++;return n===1;
   });
   if(cut){cut=false;online=false;throw err('uncertain');}
   if(lose){lose=false;throw err('uncertain');}
   return changed;
  }};
 const make=(options={})=>createIsolatedLayoutDecision({...config,store,maxDecisionBytes,
  verifyBase:async()=>baseAllowed?seed.binding:null,
  verifyAdmission:async({operation,phase})=>({operationId:operation.operationId,digest:operation.digest,scope:operation.scope,owner:operation.owner,phase,bindingDigest:seed.bindingDigest,allowed:admissionAllowed}),...options});
 const instance=make();
 return {decide:instance.decide,lookup:instance.lookup,make,online:v=>online=v,lose:()=>lose=true,cut:()=>cut=true,calls:()=>calls,
  baseAllowed:v=>baseAllowed=v,admissionAllowed:v=>admissionAllowed=v,
  phase:()=>JSON.parse(raw()).phase,attempts:()=>attempts,delay:()=>delay=true,release:()=>releaseDelayed?.(),binding:seed.binding,bindingDigest:seed.bindingDigest,
  rollback:()=>db.prepare('UPDATE decision SET raw=? WHERE id=1').run(seed.raw),
  tamper(){const r=JSON.parse(raw()),b=Buffer.from(r.cipher,'base64');b[b.length-1]^=1;r.cipher=b.toString('base64');db.prepare('UPDATE decision SET raw=? WHERE id=1').run(JSON.stringify(r));}
 };
}
function options(j,target,op){
 return {capture:async()=>{const found=await j.lookup(op);if(!found)throw err('decision_unconfirmed');return {proof:found.proof,data:found.data};},
  confirm:async proof=>{const found=await j.lookup(op);return !!found&&Object.keys(proof).length===Object.keys(found.proof).length&&Object.keys(proof).every(k=>Object.hasOwn(found.proof,k)&&proof[k]===found.proof[k]);},
  target,authorizeTarget:i=>i.provider==='turso'&&i.eligible===false,budget:()=>true};
}
test('journal-first exact canonical layout/receipt decision exists before target writes, then materializes through guarded shadow recovery',async t=>{
 const source=await shadow(t),target=await shadow(t);
 const base=await checkpoints.inventory(source.target),baseProof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion};
 const j=journal(t,base,baseProof),op=operation(),before=await checkpoints.inspect(target.target),beforeDigest=(await checkpoints.inventory(target.target)).digest;
 // The source is no longer consulted after capturing the complete synthetic
 // base. Decisions consume only the separately retained native journal.
 source.offline();const sourceCalls=source.calls();
 j.lose();const decision=await j.decide(op);assert.equal(decision.status,'decided_fixture');assert.equal(decision.applicationAck,false);assert.equal(decision.authorityGranted,false);assert.equal(j.calls(),1);
 assert.equal(j.phase(),'decided');assert.deepEqual(await checkpoints.inspect(target.target),before);assert.equal((await checkpoints.inventory(target.target)).digest,beforeDigest);
 assert.equal((await target.target.run([statements('turso',receiptTable).read({name:'layout-receipt:'+op.operationId})]))[0].length,0);
 const exact=await j.lookup(op);assert.equal(exact.effect.before.updated,version);assert.equal(exact.effect.after.updated,'9007199254740994');
 assert.deepEqual(JSON.parse(exact.effect.receipt.data),exact.effect.result);
 assert.equal(exact.effect.result.digest,op.digest);assert.equal(exact.proof.cursor,'12');
 assert.equal((await j.decide(op)).status,'decided_fixture');assert.equal(j.calls(),1);
 assert.equal((await j.decide(operation('22345678-1234-4234-8234-123456789abc'))).status,'conflict');assert.equal(j.calls(),1);
 assert.equal((await j.decide(operation(op.operationId,{...input,density:'normal'}))).status,'conflict');assert.equal(j.calls(),1);
 assert.equal((await j.decide({...op,digest:'0'.repeat(64)})).status,'invalid_operation');
 j.online(false);await assert.rejects(recovery.recoverPortable(options(j,target.target,op)),/journal_offline/);
 assert.deepEqual(await checkpoints.inspect(target.target),before);assert.equal((await checkpoints.inventory(target.target)).digest,beforeDigest);j.online(true);
 const restored=await recovery.recoverPortable(options(j,target.target,op));
 assert.equal(restored.eligible,false);assert.equal(restored.tables,18);assert.equal(restored.digest,exact.proof.digest);
 const [[layout]]=await target.target.run([statements('turso',layoutTable).read({room:scope})]);
 const [[receipt]]=await target.target.run([statements('turso',receiptTable).read({name:'layout-receipt:'+op.operationId})]);
 assert.deepEqual(canonicalRow(layoutTable,layout),exact.effect.after);assert.deepEqual(canonicalRow(receiptTable,receipt),exact.effect.receipt);
 assert.equal((await recovery.recoverPortable(options(j,target.target,op))).batches,0);
 assert.equal(target.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='ytmr_portable_writer_guard_v1'").get().n,0);
 assert.equal(source.calls(),sourceCalls);
});
test('uncertain journal readback, capacity and tamper cannot falsely acknowledge or authorize target writes',async t=>{
 const source=await shadow(t),target=await shadow(t),base=await checkpoints.inventory(source.target);
 const proof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion},op=operation(),before=await checkpoints.inspect(target.target),beforeDigest=(await checkpoints.inventory(target.target)).digest;
 const denied=journal(t,base,proof,{maxDecisionBytes:128});
 const deniedResult=await denied.decide(op);assert.equal(deniedResult.status,'capacity');assert.equal(deniedResult.applicationAck,false);assert.equal(denied.calls(),0);assert.equal(denied.phase(),'empty');
 const j=journal(t,base,proof);j.cut();
 const uncertain=await j.decide(op);assert.equal(uncertain.status,'pending_confirmation');assert.equal(uncertain.applicationAck,false);assert.equal(j.calls(),1);
 await assert.rejects(recovery.recoverPortable(options(j,target.target,op)),/journal_offline/);
 assert.deepEqual(await checkpoints.inspect(target.target),before);assert.equal((await checkpoints.inventory(target.target)).digest,beforeDigest);
 j.online(true);assert.equal((await j.lookup(op)).effect.result.status,'applied');assert.equal(j.calls(),1);
 j.tamper();await assert.rejects(recovery.recoverPortable(options(j,target.target,op)));
 assert.deepEqual(await checkpoints.inspect(target.target),before);assert.equal((await checkpoints.inventory(target.target)).digest,beforeDigest);
});


test('independent binding/admission verifiers are required; a lost final proof cannot report a new decision',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),proof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion},op=operation();
 const j=journal(t,base,proof);j.baseAllowed(false);
 assert.equal((await j.decide(op)).status,'base_unconfirmed');assert.equal(j.attempts(),0);
 await assert.rejects(j.lookup(op),/base_unconfirmed/);j.baseAllowed(true);j.admissionAllowed(false);
 assert.equal((await j.decide(op)).status,'admission_unconfirmed');assert.equal(j.attempts(),0);j.admissionAllowed(true);
 const mismatched=j.make({verifyAdmission:async({operation})=>({operationId:operation.operationId,digest:operation.digest,scope,owner,phase:'read',bindingDigest:j.bindingDigest,allowed:true})});
 assert.equal((await mismatched.decide(op)).status,'admission_unconfirmed');assert.equal(j.attempts(),0);
 assert.throws(()=>j.make({generation:'e'.repeat(64)}),/invalid_store/);
 let n=0;const interrupted=j.make({verifyBase:async()=>++n===3?null:j.binding});
 const r=await interrupted.decide(op);assert.equal(r.status,'base_unconfirmed');assert.equal(r.applicationAck,false);assert.equal(j.calls(),1);
 assert.equal((await j.make().lookup(op)).effect.result.status,'applied');assert.equal(j.calls(),1);
});
test('concurrent fixture proposers cannot commit different layout decisions; observed rollback is sticky',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),proof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion};
 const j=journal(t,base,proof),a=j.make(),b=j.make(),first=operation(),second=operation('22345678-1234-4234-8234-123456789abc');
 const r=await Promise.all([a.decide(first),b.decide(second)]);
 assert.equal(r.filter(x=>x.status==='decided_fixture').length,1);assert.equal(j.calls(),1);
 const winner=r[0].status==='decided_fixture'?{controller:a,op:first}:{controller:b,op:second};
 assert.equal((await j.make().lookup(winner.op)).effect.result.operationId,winner.op.operationId);
 j.rollback();await assert.rejects(winner.controller.lookup(winner.op),/voter_conflict/);
 j.online(false);assert.equal((await winner.controller.decide(winner.op)).status,'voter_conflict');assert.equal(j.calls(),1);
});
test('timed-out native CAS may commit later; one instance cannot redispatch or report premature decision',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),proof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion};
 const j=journal(t,base,proof),c=j.make({timeoutMs:400}),op=operation();
 j.delay();assert.equal((await c.decide(op)).status,'pending_confirmation');assert.equal(j.attempts(),1);assert.equal(j.calls(),0);
 assert.equal((await c.decide(op)).status,'pending_confirmation');assert.equal(j.attempts(),1);
 j.release();await Promise.resolve();await Promise.resolve();
 assert.equal((await c.lookup(op)).effect.result.operationId,op.operationId);assert.equal(j.calls(),1);
});

