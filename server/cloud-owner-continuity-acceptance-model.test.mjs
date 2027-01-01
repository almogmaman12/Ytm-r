// Pure conditional lease/continuity acceptance model.
// No actual wall-clock bound, durable lease issuance, remote authorization,
// native commit-time fence, provider independence or production writer grant.
// Booleans below stand for independently verified prerequisites which the
// existing live router has not established. No protected capability expansion.
import test from 'node:test';
import assert from 'node:assert/strict';
const LIMIT=50,MAX_LEASE=1000,DOMAINS=['Cloudflare','Supabase','Turso'];
const valid=x=>Number.isSafeInteger(x)&&x>=0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const operationValid=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===2&&Object.hasOwn(x,'id')&&Object.hasOwn(x,'payloadDigest')&&hex(x.id)&&hex(x.payloadDigest);
const protectedResult=reason=>({status:'protected',reason,authorityGranted:false,productionEligible:false});
function interval(c){
 if(c?.verified!==true||c?.continuityVerified!==true||!valid(c.now)||!valid(c.uncertainty)||c.uncertainty>LIMIT||
    c.now<c.uncertainty||!valid(c.now+c.uncertainty))return null;
 return {lo:c.now-c.uncertainty,hi:c.now+c.uncertainty};
}
function leaseValid(l){
 return l?.verified===true&&typeof l.owner==='string'&&l.owner.length>0&&valid(l.epoch)&&l.epoch>0&&valid(l.start)&&valid(l.end)&&l.end>l.start&&l.end-l.start<=MAX_LEASE;
}
const inside=(l,c)=>{const i=interval(c);return leaseValid(l)&&i!==null&&i.lo>=l.start&&i.hi<l.end;};
// Existing default members are logical service IDs only, not supplier proof.
function exactQuorum(q,members=DOMAINS){
 return q?.verified===true&&Array.isArray(q.domains)&&q.domains.length===2&&new Set(q.domains).size===2&&[...q.domains].every(n=>members.includes(n));
}
// The prior grant must be read from independently verified durable authority,
// not a process-local cache. This function never reconstructs missing history.
function elect({quorum,clock,prior,priorHistoryVerified,owner,epoch,duration=MAX_LEASE},members=DOMAINS){
 if(!exactQuorum(quorum,members)||priorHistoryVerified!==true)return protectedResult('quorum_or_history_unconfirmed');
 const i=interval(clock);if(!i||!valid(duration)||duration<1||duration>MAX_LEASE||!valid(i.hi+duration))return protectedResult('clock_unconfirmed');
 if(prior!==null&&(!leaseValid(prior)||i.lo<prior.end||epoch!==prior.epoch+1))return protectedResult('prior_grant_not_expired_or_epoch_invalid');
 if(prior===null&&epoch!==1)return protectedResult('initial_epoch_invalid');
 if(typeof owner!=='string'||!owner||!valid(epoch))return protectedResult('invalid_grant');
 // Conservative lower bound must establish prior expiry before a new
 // grant. New start is upper bound; any observer may later need to wait.
 return {status:'lease_fixture',lease:Object.freeze({verified:true,owner,epoch,start:i.hi,end:i.hi+duration}),authorityGranted:false,productionEligible:false};
}
// Proposed supplier-group alternative ONLY in this test. Two services under
// one known corporate group cannot be counted twice. Qualification is an
// independently verified prerequisite, not inferred from health or names.
// The representative is pinned for this synthetic configuration; replacing
// it would require a separate verified membership transition/proof.
function supplierElectionFixture(configuration){
 if(!configuration||!['Supabase','Turso'].includes(configuration.representative)||configuration.supplierQualificationVerified!==true||
    Object.keys(configuration).length!==2||!Object.hasOwn(configuration,'representative')||!Object.hasOwn(configuration,'supplierQualificationVerified'))
   return ()=>protectedResult('supplier_qualification_unconfirmed');
 const members=Object.freeze(['Cloudflare',configuration.representative,'Neon']);
 return input=>elect(input,members);
}
function readableAuthorization(auth,c){
 const i=interval(c);
 return i!==null&&auth?.freshIndependentProof===true&&valid(auth.expires)&&i.hi<auth.expires;
}
function continuation({lease,clock,owner,epoch,nativeFenceVerified,dataCurrent,authorization,journal,operationMaxMs,operationBoundVerified,operation}){
 if(!operationValid(operation))return protectedResult('operation_identity_unconfirmed');
 if(!inside(lease,clock)||owner!==lease.owner||epoch!==lease.epoch)return protectedResult('lease_unconfirmed_or_expired');
 if(nativeFenceVerified!==true||dataCurrent!==true||!readableAuthorization(authorization,clock))return protectedResult('local_fence_data_or_auth_unconfirmed');
 // A journal which only has metadata or a potentially stale backup is
 // insufficient. This is a separate independently qualified, current,
 // recoverable canonical payload path, with atomic commit-time expiry check.
 if(journal?.canonicalDataRecoverable!==true||journal?.commitTimeFenceVerified!==true||journal?.durabilityVerified!==true)return protectedResult('journal_unconfirmed');
 const i=interval(clock);
 if(operationBoundVerified!==true||!valid(operationMaxMs)||operationMaxMs===0||!valid(i.hi+operationMaxMs)||i.hi+operationMaxMs>=lease.end||i.hi+operationMaxMs>=authorization.expires||!valid(i.lo+operationMaxMs)||i.lo+operationMaxMs<=i.hi)return protectedResult('operation_window_unconfirmed');
 return Object.freeze({status:'commit_check_fixture',lease,operation:Object.freeze({...operation}),admitted:Object.freeze({...i}),operationDeadline:i.lo+operationMaxMs,authorizationExpires:authorization.expires,authorityGranted:false,productionEligible:false});
}
// Starting within a window never means committed. Require independently
// verified exact receipt, commit-time bounded clock, epoch and active guard;
// the ACK can describe an already completed valid operation, not a new write.
function acknowledge({permit,receipt,materialized}){
 const l=permit?.lease,admitted=permit?.admitted,i=interval(receipt?.commitClock);
 if(permit?.status!=='commit_check_fixture'||!leaseValid(l)||!operationValid(permit.operation)||
    !valid(admitted?.lo)||!valid(admitted?.hi)||admitted.lo>admitted.hi||!valid(permit.operationDeadline)||
    permit.operationDeadline<=admitted.hi||admitted.lo<l.start||permit.operationDeadline>=l.end||!valid(permit.authorizationExpires)||permit.operationDeadline>=permit.authorizationExpires||
    receipt?.verified!==true||receipt?.durableCanonicalPayload!==true||receipt?.nativeAtomicFence!==true||receipt?.authorizationFreshAtCommit!==true||
    receipt.owner!==l.owner||receipt.epoch!==l.epoch||receipt.id!==permit.operation.id||receipt.payloadDigest!==permit.operation.payloadDigest||
    !inside(l,receipt.commitClock)||i.lo<admitted.hi||i.hi>permit.operationDeadline||i.hi>=permit.authorizationExpires)return {status:'pending_confirmation',ack:false};
 if(materialized!==true)return {status:'journal_decision_fixture',ack:false};
 return {status:'committed_fixture',ack:true,authorityGranted:false,productionEligible:false};
}
// Historical exact receipt read-back is a separate non-admission path.
// Independently verified prior admission evidence, exact operation identity
// and exact durable result are prerequisites. It does not reopen the lease,
// authorize a retry or create a new operation.
function readPriorCommitted({historicalProof,operation,receipt,materialized}){
 const permit=historicalProof?.permit;
 if(historicalProof?.verified!==true||!operationValid(operation)||
    permit?.operation?.id!==operation.id||permit?.operation?.payloadDigest!==operation.payloadDigest)
  return {status:'pending_confirmation',ack:false};
 const r=acknowledge({permit,receipt,materialized});
 return r.ack===true?{...r,status:'prior_committed_readback_fixture'}:r;
}
function existingBehavior({action,clock,authorization,verifiedSnapshot,directProtectedConnection,existingAllowlistVerified}){
 if(!readableAuthorization(authorization,clock))return protectedResult('authorization_unconfirmed');
 if(action==='existing_cached_read'&&verifiedSnapshot===true)return {status:'cached_read_fixture',stale:true,authorityGranted:false,productionEligible:false};
 if(action==='existing_protected_playback'&&directProtectedConnection===true&&existingAllowlistVerified===true)
  return {status:'existing_command_fixture',authorityGranted:false,productionEligible:false};
 return protectedResult('not_existing_protected_capability');
}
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
