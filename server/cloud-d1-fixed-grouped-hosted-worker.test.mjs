import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {prepareD1HostedRehearsal} from './relay-scheduler-worker/d1-v3-hosted-rehearsal.mjs';
import {prepareFullGroupedHostedArtifact} from './relay-scheduler-worker/d1-fixed-grouped-hosted-bundle.mjs';
import {createFixedGroupedHostedPlan} from './cloud-d1-fixed-grouped-hosted-plan.mjs';
import {createFullGroupedHostedWorker,fullGroupedControlSetup,fullGroupedHostedPath as path} from './cloud-d1-fixed-grouped-hosted-worker.mjs';
import {d1V3RequestCanonical,d1V3ResponseCanonical} from './cloud-d1-v3-fixture-worker.mjs';
import portable from './cloud-portable.js';
const caps={budgetDigest:'f'.repeat(64),maxRowsRead:96000,maxRowsWritten:2048,initialStorageUpperBytes:1000000,setupStorageBytes:10000000,maxStorageGrowthBytes:10000000};
const sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x)),h=x=>x.repeat(64);
function binding(db,onCommitted=()=>{}){
 return {withSession(mode){assert.equal(mode,'first-primary');return {
  prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},
  async batch(ops){db.exec('BEGIN IMMEDIATE');try{const result=ops.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params),meta:{rows_read:1,rows_written:0}}));db.exec('COMMIT');onCommitted(ops,result);return result;}catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}}
 };}};
}
test('closed grouped Worker executes 68 native methods, protects ordinal/predecessor/nonce and freezes exact history locally',async()=>{
 const namespace=h('1'),generation=h('2'),key=h('7'),startAt=1798801560000,endAt=startAt+1800000;
 const original=await prepareD1HostedRehearsal({namespace,generation,oneLineDDL:true}),claim=original.claim;
 const plan=createFixedGroupedHostedPlan({namespace,generation,claimDigest:digest(claim),reviewDigest:h('4'),sourceProofDigest:h('5'),startAt,endAt});
 let at=startAt,prev=h('0'),nonce=0;
 const worker=()=>createFullGroupedHostedWorker(plan,claim,{clock:()=>at});
 let w=worker();
 const dbs=Object.fromEntries(['app','control','authority'].map(r=>[r,new DatabaseSync(':memory:')]));
 const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:namespace,D1_V3_GENERATION:generation,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:'synthetic-full-group',D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_FULL_GROUP_PLAN:plan.planDigest,
  D1_V3_APP_DB:binding(dbs.app),D1_V3_CONTROL_DB:binding(dbs.control),D1_V3_AUTHORITY_DB:binding(dbs.authority)};
 const query=(db,sql,p=[])=>db.prepare(sql).all(...p);
 const state=()=>query(dbs.control,'SELECT next,predecessor,pending FROM v3_fixture_full_group_state')[0];
 const req=(ordinal,extra={},n=sha('synthetic nonce '+(++nonce)),stamp=at)=>{
  const body=JSON.stringify({version:3,op:'fixedFullGroup',planDigest:plan.planDigest,ordinal,predecessor:prev,...caps,...extra});
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3RequestCanonical(env.D1_V3_AUDIENCE,namespace,generation,String(stamp),n,sha(body),path)).digest('hex');
  return {nonce:n,request:()=>new Request('https://synthetic.invalid'+path,{method:'POST',headers:{'content-type':'application/json','x-ytmr-timestamp':String(stamp),'x-ytmr-nonce':n,'x-ytmr-signature':signature},body})};
 };
 try{
  for(const role of ['app','control','authority'])for(const {sql,params} of role==='control'?fullGroupedControlSetup(plan,claim):original.setup[role])dbs[role].prepare(sql).all(...params);
  assert.throws(()=>createFullGroupedHostedWorker(plan,{...claim,epoch:'3'}));
  for(const [ordinal,extra,status] of [[0,{names:['arbitrary']},400],[0,{planDigest:h('9')},400],[1,{},409],[0,{predecessor:h('9')},409]]){
    assert.equal((await w.fetch(req(ordinal,extra).request(),env)).status,status);
    assert.deepEqual({...state()},{next:0,predecessor:prev,pending:null});
  }
  const proofs=[];let firstNonce;
  for(const phase of plan.phases){
    const r=req(phase.ordinal);
    const resp=await w.fetch(r.request(),env);
    assert.equal(resp.status,200,'phase '+phase.ordinal+' '+phase.id);
    const raw=await resp.text(),sig=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3ResponseCanonical(env.D1_V3_AUDIENCE,namespace,generation,r.nonce,sha(raw),path)).digest('hex');
    assert.equal(resp.headers.get('x-ytmr-response-signature'),sig);
    const {result}=JSON.parse(raw),{digest:receiptDigest,...body}=result;
    assert.equal(digest(body),receiptDigest);assert.equal(result.previous,prev);assert.equal(result.ordinal,phase.ordinal);assert.equal(result.applicationAck,false);
    proofs.push(result);prev=receiptDigest;
    assert.deepEqual({...state()},{next:phase.ordinal+1,predecessor:prev,pending:null});
    if(phase.ordinal===0){
     firstNonce=r.nonce;
     at+=10000;
     assert.equal((await w.fetch(req(1,{budgetDigest:h('8')}).request(),env)).status,409);
     assert.deepEqual({...state()},{next:1,predecessor:prev,pending:null});
    }
    if(phase.ordinal===2){
      const pending=JSON.parse(query(dbs.authority,'SELECT raw FROM v3_fixture_authority_record WHERE id=1')[0].raw);
      assert.equal(pending.phase,'pending');
      assert.equal(dbs.authority.prepare(original.activation.sql).run(...original.activation.params).changes,1);
      assert.equal(JSON.parse(query(dbs.authority,'SELECT raw FROM v3_fixture_authority_record WHERE id=1')[0].raw).phase,'active');
    }
    at+=10000;
    if(phase.ordinal===4){
      w=worker(); // restart clears no durable state or nonce
      assert.equal((await w.fetch(req(5,{},firstNonce).request(),env)).status,409);
      assert.deepEqual({...state()},{next:5,predecessor:prev,pending:null});
    }
  }
  const ops=proofs.flatMap(r=>r.proof.operations);
  assert.deepEqual(ops.map(r=>r.ordinal),Array.from({length:68},(_,i)=>i+1));
  assert.equal(new Set(ops.map(r=>r.operationId)).size,68);
  assert.equal(query(dbs.control,'SELECT count(*) AS n FROM v3_fixture_full_group_receipts')[0].n,31);
  assert.equal(query(dbs.control,'SELECT count(*) AS n FROM v3_fixture_requests')[0].n,31);
  const final=query(dbs.app,'SELECT phase,CAST(revision AS TEXT) AS revision,digest FROM ytmr_portable_writer_guard_v1')[0];
  assert.equal(final.phase,'frozen');assert.equal(final.revision,proofs.at(-1).proof.revision);assert.equal(final.digest,proofs.at(-1).proof.freezeDigest);
  assert.equal(query(dbs.app,'SELECT count(*) AS n FROM ytmr_portable_writer_ticket_v1')[0].n,0);
  assert.equal(Object.keys(portable.schemas).length,18);for(const name of Object.keys(portable.schemas))assert(query(dbs.app,'SELECT count(*) AS n FROM '+name)[0].n>=0);
 }finally{Object.values(dbs).forEach(db=>db.close());}
});

test('exact offline compiled artifact and lost committed group receipt ACK never admit replay',async()=>{
 const namespace=h('a'),generation=h('b'),key=h('c'),startAt=1798801560000,endAt=startAt+1800000;
 const artifact=await prepareFullGroupedHostedArtifact({namespace,generation,reviewDigest:h('d'),sourceProofDigest:h('e'),startAt,endAt});
 assert.equal(sha(artifact.script),artifact.descriptor.bundleDigest);assert.equal(digest(artifact.setup),artifact.descriptor.setupDigest);assert.equal(digest(artifact.activation),artifact.descriptor.activationDigest);
 assert.equal(artifact.executionAuthorized,false);
 // The complete Worker compiled without generic execution surface.
 const compiled=await import('data:text/javascript;base64,'+Buffer.from(artifact.script).toString('base64'));
 assert.equal(compiled.default.productionEligible,false);
 const {plan,claim}=artifact,dbs=Object.fromEntries(['app','control','authority'].map(r=>[r,new DatabaseSync(':memory:')]));
 let at=startAt,lose=true;
 const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:namespace,D1_V3_GENERATION:generation,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:'synthetic-full-ack',D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_FULL_GROUP_PLAN:plan.planDigest,
  D1_V3_APP_DB:binding(dbs.app),D1_V3_CONTROL_DB:binding(dbs.control,ops=>{
   if(lose&&ops.some(x=>x.sql.startsWith('INSERT INTO v3_fixture_full_group_receipts'))){lose=false;throw Error('synthetic lost receipt ACK');}
  }),D1_V3_AUTHORITY_DB:binding(dbs.authority)};
 const req=(ordinal,nonce,predecessor=h('0'))=>{
  const body=JSON.stringify({version:3,op:'fixedFullGroup',planDigest:plan.planDigest,ordinal,predecessor,...caps});
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3RequestCanonical(env.D1_V3_AUDIENCE,namespace,generation,String(at),nonce,sha(body),path)).digest('hex');
  return new Request('https://synthetic.invalid'+path,{method:'POST',headers:{'content-type':'application/json','x-ytmr-timestamp':String(at),'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body});
 };
 try{
  for(const role of Object.keys(dbs))for(const {sql,params} of artifact.setup[role])dbs[role].prepare(sql).all(...params);
  let w=createFullGroupedHostedWorker(plan,claim,{clock:()=>at});
  const res=await w.fetch(req(0,h('f')),env);assert.equal(res.status,503);
  assert.equal(dbs.control.prepare('SELECT next FROM v3_fixture_full_group_state').get().next,1);
  assert.equal(dbs.control.prepare('SELECT count(*) AS n FROM v3_fixture_full_group_receipts').get().n,1);
  at+=10000;w=createFullGroupedHostedWorker(plan,claim,{clock:()=>at});
  assert.equal((await w.fetch(req(0,h('f')),env)).status,409);
  assert.equal((await w.fetch(req(1,h('1')),env)).status,409,'no successful predecessor receipt delivered');
  assert.equal(dbs.control.prepare('SELECT count(*) AS n FROM v3_fixture_full_group_receipts').get().n,1);
  assert.equal(dbs.control.prepare('SELECT count(*) AS n FROM v3_fixture_requests').get().n,1);
 }finally{Object.values(dbs).forEach(db=>db.close());}
});

test('actual committed synthetic native response missing/excess metadata produces no ACK and never permits replay',async()=>{
 const namespace=h('a'),generation=h('b'),key=h('c'),startAt=1798801560000,endAt=startAt+1800000;
 const artifact=await prepareFullGroupedHostedArtifact({namespace,generation,reviewDigest:h('d'),sourceProofDigest:h('e'),startAt,endAt}),{plan,claim}=artifact;
 for(const fault of ['missing-admission','excess-final']){
  const dbs=Object.fromEntries(['app','control','authority'].map(r=>[r,new DatabaseSync(':memory:')]));
  let at=startAt,mutated=false;
  const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:namespace,D1_V3_GENERATION:generation,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:'synthetic-full-meta-fault',D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_FULL_GROUP_PLAN:plan.planDigest,
   D1_V3_APP_DB:binding(dbs.app),D1_V3_AUTHORITY_DB:binding(dbs.authority),D1_V3_CONTROL_DB:binding(dbs.control,(ops,results)=>{
    if(mutated)return;
    if(fault==='missing-admission'&&ops.some(x=>x.sql.startsWith('INSERT INTO v3_fixture_requests'))){mutated=true;delete results[0].meta;}
    if(fault==='excess-final'&&ops.some(x=>x.sql.startsWith('INSERT INTO v3_fixture_full_group_receipts'))){mutated=true;results[0].meta.rows_read=96001;}
   })};
  try{
   for(const role of Object.keys(dbs))for(const {sql,params} of artifact.setup[role])dbs[role].prepare(sql).all(...params);
   const req=()=>{const nonce=h('f'),body=JSON.stringify({version:3,op:'fixedFullGroup',planDigest:plan.planDigest,ordinal:0,predecessor:h('0'),...caps}),signature=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3RequestCanonical(env.D1_V3_AUDIENCE,namespace,generation,String(at),nonce,sha(body),path)).digest('hex');return new Request('https://synthetic.invalid'+path,{method:'POST',headers:{'content-type':'application/json','x-ytmr-timestamp':String(at),'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body});};
   const first=await createFullGroupedHostedWorker(plan,claim,{clock:()=>at}).fetch(req(),env);assert.equal(first.status,503);assert.equal(first.headers.get('x-ytmr-response-signature'),null);assert(mutated);
   const current=dbs.control.prepare('SELECT next,pending FROM v3_fixture_full_group_state').get();
   assert.equal(current.next,fault==='missing-admission'?0:1);assert.equal(current.pending,fault==='missing-admission'?h('f'):null);
   at+=10000;const replay=await createFullGroupedHostedWorker(plan,claim,{clock:()=>at}).fetch(req(),env);assert.equal(replay.status,409);
   assert.equal(dbs.control.prepare('SELECT count(*) n FROM v3_fixture_requests').get().n,1);
   assert.equal(dbs.control.prepare('SELECT count(*) n FROM v3_fixture_full_group_receipts').get().n,fault==='missing-admission'?0:1);
  }finally{Object.values(dbs).forEach(db=>db.close());}
 }
});

import {groupedNativeMeter,meteredGroupedD1} from './cloud-d1-grouped-native-meter.mjs';
test('native meter rejects invalid per-statement counters and unsafe result scalars; reserves before any native dispatch',async()=>{
 const fake=(result,calls)=>({withSession(mode){assert.equal(mode,'first-primary');return {prepare(){return {bind(){return this;}};},async batch(){calls.n++;return [result];}};}});
 const batch=[{sql:'SELECT 1 AS ok',params:[]}];
 const zeroCalls={n:0},small=groupedNativeMeter({...caps,maxRowsRead:1},{ordinal:0,id:'inspect-standby'});
 await assert.rejects(meteredGroupedD1(fake({success:true,results:[{ok:1}],meta:{rows_read:1,rows_written:0}},zeroCalls),'app',small)(batch));assert.equal(zeroCalls.n,0);
 for(const result of [{success:true,results:[{ok:1}],meta:{rows_read:-1,rows_written:0}},{success:true,results:[{ok:1}],meta:{rows_read:1.5,rows_written:0}},{success:true,results:[{ok:1}],meta:{rows_read:1}},{success:true,results:[{ok:9007199254740992}],meta:{rows_read:1,rows_written:0}},{success:true,results:[{ok:1}],meta:{rows_read:1,rows_written:0,total_attempts:4}},{success:true,results:[{ok:1}],meta:{rows_read:1,rows_written:0,total_attempts:0}},{success:true,results:[{ok:1}],meta:{rows_read:1,rows_written:0,size_after:21000001}},{success:true,results:[{ok:1}],meta:{rows_read:1,rows_written:0,size_after:0}}]){
  const calls={n:0},meter=groupedNativeMeter(caps,{ordinal:0,id:'inspect-standby'}),run=meteredGroupedD1(fake(result,calls),'app',meter);
  await assert.rejects(run(batch));assert.equal(calls.n,1);await assert.rejects(run(batch));assert.equal(calls.n,1);
 }
});

test('known provider attempts and missing retry/size data conservatively charged without invented zeros',async()=>{
 const meter=groupedNativeMeter(caps,{ordinal:0,id:'inspect-standby'}),ops=[{sql:'SELECT 1 AS ok',params:[]}];
 meter.before('app',ops);meter.after('app',1,[{meta:{rows_read:5,rows_written:0,total_attempts:2,size_after:12345}}]);
 assert.equal(meter.snapshot().chargedRowsRead,512);assert.equal(meter.snapshot().observedAttemptCount,2);assert.equal(meter.snapshot().sizeAfterMaxByRole.app,12345);
 meter.before('authority',ops);meter.after('authority',1,[{meta:{rows_read:2,rows_written:0}}]);
 const m=meter.snapshot();assert.equal(m.rowsRead,7);assert.equal(m.chargedRowsRead,512+384);assert.equal(m.attemptsUnknownStatements,1);assert.equal(m.sizeAfterUnknownStatements,1);assert.equal(m.sizeAfterMaxByRole.authority,null);assert.equal(m.observedAttemptCount,2);
});
