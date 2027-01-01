import test from 'node:test';
import assert from 'node:assert/strict';
import {elect,supplierElectionFixture,continuation,acknowledge,readPriorCommitted,existingBehavior,protectedResult} from './cloud-owner-continuity-fixture.mjs';
const clock=(now,uncertainty=10)=>({now,uncertainty,verified:true,continuityVerified:true});
const q={verified:true,domains:['Supabase','Turso']};
const l=elect({quorum:q,clock:clock(1000),prior:null,priorHistoryVerified:true,owner:'Supabase',epoch:1}).lease;
const auth={freshIndependentProof:true,expires:3000};
const journal={canonicalDataRecoverable:true,commitTimeFenceVerified:true,durabilityVerified:true};
const operation={id:'a'.repeat(64),payloadDigest:'b'.repeat(64)};
const args={lease:l,clock:clock(1500),owner:'Supabase',epoch:1,nativeFenceVerified:true,dataCurrent:true,authorization:auth,journal,operationMaxMs:100,operationBoundVerified:true,operation};
const receipt={verified:true,durableCanonicalPayload:true,nativeAtomicFence:true,authorizationFreshAtCommit:true,owner:'Supabase',epoch:1,id:operation.id,payloadDigest:operation.payloadDigest,commitClock:clock(1560)};
const ackArgs={receipt,materialized:true};
test('existing pre-issued verified owner can conditionally continue without electing when control quorum unavailable',()=>{
 const permit=continuation(args);assert.equal(permit.status,'commit_check_fixture');assert.equal(permit.authorityGranted,false);
 assert.equal(acknowledge({...ackArgs,permit}).ack,true);
 assert.equal(elect({quorum:null,clock:clock(1500),prior:l,priorHistoryVerified:true,owner:'Turso',epoch:2}).status,'protected');
 assert.equal(elect({quorum:q,clock:clock(1500),prior:l,priorHistoryVerified:true,owner:'Turso',epoch:2}).status,'protected');
});
test('conservative clock uncertainty, lease expiry, unproved post-restart continuity and insufficient operation window deny',()=>{
 assert.equal(continuation({...args,clock:clock(l.end-10)}).status,'protected');
 assert.equal(continuation({...args,clock:clock(l.end-50),operationMaxMs:60}).status,'protected');
 assert.equal(continuation({...args,clock:clock(l.start+5)}).status,'protected');
 assert.equal(continuation({...args,clock:clock(1500,51)}).status,'protected');
 assert.equal(continuation({...args,clock:{...clock(1500),verified:false}}).status,'protected');
 assert.equal(continuation({...args,clock:{...clock(1500),continuityVerified:false}}).status,'protected');
 assert.equal(continuation({...args,epoch:2}).status,'protected');
 assert.equal(continuation({...args,operationBoundVerified:false}).status,'protected');
 assert.equal(continuation({...args,authorization:{...auth,expires:1550}}).status,'protected');
});
test('no overlapping grant: conservative lower bound after exact old expiry plus qualified restored quorum/history',()=>{
 assert.equal(elect({quorum:q,clock:clock(l.end+5),prior:l,priorHistoryVerified:true,owner:'Turso',epoch:2}).status,'protected');
 assert.equal(elect({quorum:q,clock:clock(l.end+50),prior:l,priorHistoryVerified:false,owner:'Turso',epoch:2}).status,'protected');
 assert.equal(elect({quorum:{verified:true,domains:['Cloudflare','Cloudflare']},clock:clock(l.end+50),prior:l,priorHistoryVerified:true,owner:'Turso',epoch:2}).status,'protected');
 assert.equal(elect({quorum:{verified:true,domains:['Supabase','Upstash']},clock:clock(l.end+50),prior:l,priorHistoryVerified:true,owner:'Turso',epoch:2}).status,'protected');
 const r=elect({quorum:q,clock:clock(l.end+50),prior:l,priorHistoryVerified:true,owner:'Turso',epoch:2});
 assert.equal(r.status,'lease_fixture');assert(r.lease.start>=l.end);assert.equal(r.authorityGranted,false);
 assert.equal(continuation({...args,clock:clock(r.lease.start+50)}).status,'protected');
 assert.equal(continuation({...args,lease:r.lease,owner:'Turso',epoch:2,clock:clock(r.lease.start+100),authorization:{...auth,expires:5000}}).status,'commit_check_fixture');
});
test('journal loss, absent data/fence proof or expired independent authorization denies even ongoing verified owner',()=>{
 for(const k of Object.keys(journal))assert.equal(continuation({...args,journal:{...journal,[k]:false}}).status,'protected');
 assert.equal(continuation({...args,nativeFenceVerified:false}).status,'protected');
 assert.equal(continuation({...args,dataCurrent:false}).status,'protected');
 assert.equal(continuation({...args,authorization:{...auth,expires:1505}}).status,'protected');
});
test('late commit, uncertain clock, missing durable receipt or misbound operation can never receive a normal ACK',()=>{
 const permit=continuation(args);
 for(const changed of [{commitClock:clock(l.end-5)},{commitClock:clock(1500)},{commitClock:clock(1600)},{commitClock:{...clock(1560),verified:false}},{durableCanonicalPayload:false},{nativeAtomicFence:false},{authorizationFreshAtCommit:false},{epoch:2},{owner:'Turso'},{id:'c'.repeat(64)},{payloadDigest:'d'.repeat(64)},{verified:false}]){
  assert.equal(acknowledge({...ackArgs,permit,receipt:{...receipt,...changed}}).ack,false);
 }
 assert.deepEqual(acknowledge({...ackArgs,permit,materialized:false}),{status:'journal_decision_fixture',ack:false});
 assert.equal(acknowledge({...ackArgs,permit:protectedResult('journal_unconfirmed')}).ack,false);
});
test('separate existing protected read/control only with fresh independent authorization, no permission expansion',()=>{
 const base={clock:clock(2100),authorization:auth,verifiedSnapshot:true,directProtectedConnection:true,existingAllowlistVerified:true};
 assert.deepEqual(existingBehavior({...base,action:'existing_cached_read'}),{status:'cached_read_fixture',stale:true,authorityGranted:false,productionEligible:false});
 assert.equal(existingBehavior({...base,action:'existing_protected_playback'}).status,'existing_command_fixture');
 assert.equal(existingBehavior({...base,action:'new_native_command'}).status,'protected');
 assert.equal(existingBehavior({...base,action:'existing_protected_playback',directProtectedConnection:false}).status,'protected');
 assert.equal(existingBehavior({...base,action:'existing_cached_read',authorization:{...auth,freshIndependentProof:false}}).status,'protected');
 assert.equal(existingBehavior({...base,clock:clock(2995),action:'existing_cached_read'}).status,'protected');
});

test('exact prior receipt read-back is not a fresh admission, and interval/deadline/identity remain bound',()=>{
 const old=continuation(args);assert.equal(old.status,'commit_check_fixture');
 assert.equal(old.operationDeadline,1590);assert.deepEqual(old.admitted,{lo:1490,hi:1510});
 assert.equal(acknowledge({...ackArgs,permit:old}).ack,true);
 const fresh=continuation({...args,clock:clock(1700)});
 assert.equal(fresh.status,'commit_check_fixture');
 assert.equal(acknowledge({...ackArgs,permit:fresh}).ack,false);
 assert.equal(readPriorCommitted({historicalProof:{verified:true,permit:old},operation,...ackArgs}).status,'prior_committed_readback_fixture');
 assert.equal(readPriorCommitted({historicalProof:{verified:false,permit:old},operation,...ackArgs}).ack,false);
 assert.equal(readPriorCommitted({historicalProof:{verified:true,permit:old},operation:{...operation,payloadDigest:'c'.repeat(64)},...ackArgs}).ack,false);
 assert.equal(continuation({...args,operation:{id:'invalid',payloadDigest:operation.payloadDigest}}).status,'protected');
});


test('hypothetical fixed supplier-group quorum can elect without Neon but not without two qualified groups',()=>{
 const run=supplierElectionFixture({representative:'Supabase',supplierQualificationVerified:true});
 const init={clock:clock(1000),prior:null,priorHistoryVerified:true,owner:'Supabase',epoch:1};
 for(const domains of [['Cloudflare','Supabase'],['Cloudflare','Neon'],['Supabase','Neon']]){
  const got=run({...init,quorum:{verified:true,domains}});assert.equal(got.status,'lease_fixture');assert.equal(got.authorityGranted,false);assert.equal(got.productionEligible,false);
 }
 for(const domains of [['Supabase','Turso'],['Cloudflare','Turso'],['Neon','Turso'],['Cloudflare'],['Neon','Upstash'],['Cloudflare','Cloudflare'],new Array(2)]){
  assert.equal(run({...init,quorum:{verified:true,domains}}).status,'protected');
 }
 const proposed=supplierElectionFixture({representative:'Supabase',supplierQualificationVerified:false});
 assert.equal(proposed({...init,quorum:{verified:true,domains:['Cloudflare','Supabase']}}).status,'protected');
 const alt=supplierElectionFixture({representative:'Turso',supplierQualificationVerified:true});
 assert.equal(alt({...init,quorum:{verified:true,domains:['Cloudflare','Supabase']}}).status,'protected');
 assert.equal(alt({...init,quorum:{verified:true,domains:['Cloudflare','Turso']}}).status,'lease_fixture');
});
test('hypothetical distinct-group quorum cannot replace a live lease, and no-quorum continuation still needs durable journal',()=>{
 const run=supplierElectionFixture({representative:'Supabase',supplierQualificationVerified:true});
 const grant=run({quorum:{verified:true,domains:['Cloudflare','Supabase']},clock:clock(1000),prior:null,priorHistoryVerified:true,owner:'Supabase',epoch:1}).lease;
 const existing={...args,lease:grant};
 assert.equal(continuation(existing).status,'commit_check_fixture');
 assert.equal(continuation({...existing,journal:{...journal,durabilityVerified:false}}).status,'protected');
 assert.equal(continuation({...existing,clock:clock(grant.end+10)}).status,'protected');
 const next={quorum:{verified:true,domains:['Cloudflare','Neon']},prior:grant,priorHistoryVerified:true,owner:'Turso',epoch:2};
 assert.equal(run({...next,clock:clock(grant.end+5)}).status,'protected');
 assert.equal(run({...next,clock:clock(grant.end+50),priorHistoryVerified:false}).status,'protected');
 const elected=run({...next,clock:clock(grant.end+50)});assert.equal(elected.status,'lease_fixture');assert.equal(elected.authorityGranted,false);
 assert.equal(continuation({...existing,lease:elected.lease,owner:'Turso',epoch:2,clock:clock(elected.lease.start+100),authorization:{...auth,expires:5000},dataCurrent:false}).status,'protected');
});
