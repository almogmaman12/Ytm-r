// Native isolated sequence acceptance tests. No hosted or live authority.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoints from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import layouts from './phone-layout.js';
import {isolatedLayoutSequenceSeed,createIsolatedLayoutSequence,isolatedLayoutSequenceContract} from './cloud-layout-decision-sequence-fixture.mjs';
const {schemaVersion,canonicalRow,migration,statements}=portable;
const layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const namespace='a'.repeat(64),scope='b'.repeat(64),owner='c'.repeat(64),epoch='1',version='9007199254740993',fixedNow=1800000000000;
const sha=x=>createHash('sha256').update(x).digest('hex'),err=code=>Object.assign(Error(code),{code});
const tx=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
function operation(id='12345678-1234-4234-8234-123456789abc',layout=input,expectedVersion=version,time=fixedNow){
 const intent={operationId:id,scope,owner,expectedVersion,layout:layouts.cleanLayout(layout)};
 return {...intent,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(intent)),expiresAt:time+60000};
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

function fixture(t,base,{maxEntries=3,maxBytes=4*1024*1024}={}){
 const proof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion},config={namespace,generation:'d'.repeat(64),scope,owner,epoch,expectedVersion:version,fixtureTime:fixedNow,baseProof:proof,key:Buffer.alloc(32,8),maxEntries,maxBytes};
 const packed={...base,rows:[...base.rows].map(([n,rows])=>[n,[...rows]])};
 const seed=isolatedLayoutSequenceSeed(config,packed),db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE sequence(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');db.prepare('INSERT INTO sequence VALUES(1,?)').run(seed.raw);
 let externalHead=seed.head,online=true,lose=false,cut=false,headAllowed=true,admissionAllowed=true,captureAllowed=true,calls=0,attempts=0,reads=0;
 const raw=()=>db.prepare('SELECT raw FROM sequence WHERE id=1').get().raw;
 const store={transport:isolatedLayoutSequenceContract,productionEligible:false,bindingDigest:seed.bindingDigest,
  async read(){reads++;if(!online)throw err('journal_offline');return raw();},
  async cas(before,after){if(!online)throw err('journal_offline');attempts++;
   const changed=tx(db,()=>{
    if(raw()!==before)return false;
    const a=JSON.parse(before),b=JSON.parse(after);
    assert.equal(b.entries.length,a.entries.length+1);assert.deepEqual(b.entries.slice(0,-1),a.entries);
    const n=db.prepare('UPDATE sequence SET raw=? WHERE id=1 AND raw=?').run(after,before).changes;
    if(n===1)calls++;return n===1;
   });
   // Synthetic trusted external head oracle for testing, NOT a real atomic
   // control proof or independently replicated consensus implementation.
   if(changed)externalHead=JSON.parse(after).head;
   if(cut){cut=false;online=false;throw err('uncertain');}if(lose){lose=false;throw err('uncertain');}return changed;
  }};
 const make=(options={})=>createIsolatedLayoutSequence({...config,store,
  verifyHead:async proof=>headAllowed&&JSON.stringify(proof.head)===JSON.stringify(externalHead)?{...proof,verified:true}:null,
  verifyAdmission:async proof=>({...proof,allowed:admissionAllowed}),authorizeCapture:async proof=>({...proof,allowed:captureAllowed}),...options});
 return {make,root:seed.head,head:()=>externalHead,lose:()=>lose=true,cut:()=>cut=true,online:v=>online=v,headAllowed:v=>headAllowed=v,admissionAllowed:v=>admissionAllowed=v,captureAllowed:v=>captureAllowed=v,calls:()=>calls,attempts:()=>attempts,reads:()=>reads,
  rollback:()=>db.prepare('UPDATE sequence SET raw=? WHERE id=1').run(seed.raw),
  tamper(){const row=JSON.parse(raw());row.entries[0].operationDigest='0'.repeat(64);db.prepare('UPDATE sequence SET raw=? WHERE id=1').run(JSON.stringify(row));}};
}
const req=(head,op,time)=>({expectedHead:head,operation:op,fixtureTime:time});
test('ordered two exact decisions, expired lease only, lost ACK, duplicate and stale predecessor; final complete shadow',async t=>{
 const source=await shadow(t),target=await shadow(t),base=await checkpoints.inventory(source.target),f=fixture(t,base,{maxEntries:2}),controller=f.make();
 source.offline();const sourceCalls=source.calls(),targetBefore=(await checkpoints.inventory(target.target)).digest;
 const first=req(f.root,operation(),fixedNow),a=await controller.append(first);
 assert.equal(a.status,'decided_fixture');assert.equal(a.applicationAck,false);assert.equal(a.head.sequence,'1');assert.equal(f.calls(),1);
 assert.equal((await controller.append(first)).status,'already_decided_fixture');assert.equal(f.calls(),1);
 const tooEarly=req(a.head,operation('22345678-1234-4234-8234-123456789abc',{...input,density:'normal'},'9007199254740994',fixedNow+5000),fixedNow+5000);
 assert.equal((await controller.append(tooEarly)).status,'conflict');assert.equal(f.calls(),1);
 const second=req(a.head,operation('22345678-1234-4234-8234-123456789abc',{...input,density:'normal'},'9007199254740994',fixedNow+7000),fixedNow+7000);
 f.lose();const b=await controller.append(second);
 assert.equal(b.status,'decided_fixture');assert.equal(b.head.sequence,'2');assert.equal(b.head.proof.cursor,'14');assert.equal(f.calls(),2);
 assert.equal((await controller.append(second)).status,'already_decided_fixture');assert.equal((await controller.append(first)).status,'already_decided_fixture');
 const stale=req(f.root,operation('32345678-1234-4234-8234-123456789abc'),fixedNow);assert.equal((await controller.append(stale)).status,'stale_head');
 const changed={...second,operation:operation(second.operation.operationId,{...input,landing:'playing'},'9007199254740994',fixedNow+7000)};
 assert.equal((await controller.append(changed)).status,'conflict');
 const third=req(b.head,operation('42345678-1234-4234-8234-123456789abc',input,'9007199254740995',fixedNow+14000),fixedNow+14000);
 assert.equal((await controller.append(third)).status,'capacity');assert.equal(f.calls(),2);
 assert.equal((await checkpoints.inventory(target.target)).digest,targetBefore);
 const fresh=f.make();await assert.rejects(fresh.captureHead(a.head),/stale_head/);
 const final=await fresh.captureHead(b.head),r1=await fresh.lookup(first),r2=await fresh.lookup(second);
 assert.equal(r1.effect.after.updated,'9007199254740994');assert.equal(r2.effect.before.updated,'9007199254740994');assert.equal(r2.effect.after.updated,'9007199254740995');
 assert.equal(final.data.rows.size,18);
 const opts={capture:async()=>{const c=await fresh.captureHead(b.head);return {proof:c.proof,data:c.data};},
  confirm:async proof=>{const c=await fresh.captureHead(b.head);return Object.keys(proof).every(k=>proof[k]===c.proof[k]);},target:target.target,authorizeTarget:i=>i.provider==='turso'&&i.eligible===false,budget:()=>true};
 const restored=await recovery.recoverPortable(opts);assert.equal(restored.eligible,false);assert.equal(restored.digest,b.head.proof.digest);
 const [[actual]]=await target.target.run([statements('turso',layoutTable).read({room:scope})]);assert.deepEqual(canonicalRow(layoutTable,actual),r2.effect.after);
 for(const item of [r1,r2]){const [[receipt]]=await target.target.run([statements('turso',receiptTable).read({name:item.effect.receipt.name})]);assert.deepEqual(canonicalRow(receiptTable,receipt),item.effect.receipt);}
 assert.equal((await recovery.recoverPortable(opts)).batches,0);assert.equal(source.calls(),sourceCalls);
});
test('competing append CAS, uncertain ACK and cold exact readback; stale/corrupt history never accepted',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),f=fixture(t,base),a=f.make(),b=f.make();
 const first=req(f.root,operation(),fixedNow),other=req(f.root,operation('22345678-1234-4234-8234-123456789abc'),fixedNow);
 const r=await Promise.all([a.append(first),b.append(other)]);
 assert.equal(r.filter(x=>x.status==='decided_fixture').length,1);assert.equal(f.calls(),1);
 const won=r[0].status==='decided_fixture'?first:other,head=f.head();
 const next=req(head,operation('32345678-1234-4234-8234-123456789abc',input,'9007199254740994',fixedNow+7000),fixedNow+7000);
 f.cut();assert.equal((await f.make().append(next)).status,'pending_confirmation');assert.equal(f.calls(),2);
 f.online(true);const fresh=f.make(),now=f.head();
 assert.equal((await fresh.lookup(next)).head.sequence,'2');assert.equal((await fresh.lookup(won)).head.sequence,'1');
 await fresh.captureHead(now);f.rollback();await assert.rejects(fresh.captureHead(now),/voter_conflict/);assert.equal((await fresh.append(next)).status,'voter_conflict');
 await assert.rejects(f.make().captureHead(now),/stale_head|head_unconfirmed/);
 const g=fixture(t,base);const c=g.make();const firstG=req(g.root,operation(),fixedNow);assert.equal((await c.append(firstG)).status,'decided_fixture');
 g.tamper();await assert.rejects(c.captureHead(g.head()),/voter_conflict/);assert.equal(g.calls(),1);
});
test('independent head/admission verifiers and exact bound scope required before native writes',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),f=fixture(t,base),r=req(f.root,operation(),fixedNow),c=f.make();
 f.headAllowed(false);assert.equal((await c.append(r)).status,'head_unconfirmed');assert.equal(f.attempts(),0);
 f.headAllowed(true);f.admissionAllowed(false);assert.equal((await c.append(r)).status,'admission_unconfirmed');assert.equal(f.attempts(),0);
 f.admissionAllowed(true);assert.equal((await c.append({...r,operation:{...r.operation,scope:'e'.repeat(64)}})).status,'invalid_operation');assert.equal(f.attempts(),0);
 assert.throws(()=>f.make({generation:'e'.repeat(64)}),/invalid_store/);
});

test('byte budget blocks append without deleting earlier history or acknowledging a write',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),f=fixture(t,base,{maxEntries:4,maxBytes:5000}),op=req(f.root,operation(),fixedNow);
 const r=await f.make().append(op);assert.equal(r.status,'capacity');assert.equal(r.applicationAck,false);assert.equal(f.attempts(),0);
 const root=await f.make().captureHead(f.root);assert.equal(root.head.sequence,'0');assert.equal(root.data.digest,base.digest);
});

test('privileged complete capture requires exact separate fixture proof before read and after current head verification',async t=>{
 const source=await shadow(t),base=await checkpoints.inventory(source.target),f=fixture(t,base),op=req(f.root,operation(),fixedNow),c=f.make();
 const decision=await c.append(op);assert.equal(decision.status,'decided_fixture');
 assert.throws(()=>f.make({authorizeCapture:undefined}),/invalid_store/);
 f.captureAllowed(false);const reads=f.reads();
 await assert.rejects(c.captureHead(decision.head),/capture_unauthorized/);assert.equal(f.reads(),reads,'without capture authorization no full state read');
 f.captureAllowed(true);
 const wrong=f.make({authorizeCapture:async proof=>({...proof,purpose:'other',allowed:true})});
 await assert.rejects(wrong.captureHead(decision.head),/capture_unauthorized/);assert.equal(f.reads(),reads);
 let checks=0;
 const revoked=f.make({authorizeCapture:async proof=>({...proof,allowed:++checks===1})});
 await assert.rejects(revoked.captureHead(decision.head),/capture_unauthorized/);assert.equal(checks,2);
 // Named receipt lookup remains separately authorized through admission,
 // not an implicit right to capture every table or a production access grant.
 assert.equal((await c.lookup(op)).effect.result.operationId,op.operation.operationId);
 const ok=await c.captureHead(decision.head);assert.equal(ok.data.rows.size,18);assert.equal(ok.authorityGranted,false);
});

