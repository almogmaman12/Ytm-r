// Pure conditional lease/continuity acceptance model.
// No actual wall-clock bound, durable lease issuance, remote authorization,
// native commit-time fence, provider independence or production writer grant.
// Booleans below stand for independently verified prerequisites which the
// existing live router has not established. No protected capability expansion.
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
export {elect,supplierElectionFixture,continuation,acknowledge,readPriorCommitted,existingBehavior,protectedResult};
