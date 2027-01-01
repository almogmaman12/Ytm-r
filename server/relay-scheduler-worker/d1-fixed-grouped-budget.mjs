// Fixed synthetic hosted budget commitments. Not authority or production ACK.
import {createHash} from 'node:crypto';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64),integer=x=>Number.isSafeInteger(x)&&x>=0;
const keys=['RowsRead','RowsWritten','StorageBytes'],exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const ensure=x=>{if(!x)throw Error('Grouped budget commitment unconfirmed; no retry');};
const freeze=x=>{if(x&&typeof x==='object'&&!Object.isFrozen(x)){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
export function groupedReviewedBudget(a,plan){
 const q=a.quotaPolicy,normalized=o=>Object.fromEntries(keys.map(k=>[k,o[k]]));
 ensure([2,3].includes(q?.version)&&q.maxAttempts===plan.requestReservation&&q.nativeUnitsPerAttempt===32&&q.costBoundVerified===true&&hex(q.costEvidenceDigest)&&keys.every(k=>integer(q.perAttempt?.[k])&&q.perAttempt[k]>0&&integer(q.setupAndActivationReserve?.[k])&&q.setupAndActivationReserve[k]>0));
 const floor=q.version===3?q.retiredInventoryProof?.priorUnknownDiagnostic?.unknownCount:0;
 ensure(integer(floor)&&floor<10);
 const initialStorageUpperBytes=Math.max(...q.inventoryProof.isolatedStorageUpperBounds.map(x=>x.upperBytes));
 ensure(integer(initialStorageUpperBytes)&&initialStorageUpperBytes>0&&initialStorageUpperBytes<=500000000);
 const immutable={version:2,kind:'isolated-d1-grouped-fixed-budget',artifactDigest:a.artifactDigest,planDigest:plan.planDigest,accountDigest:a.accountDigest,namespace:a.namespace,generation:a.generation,quotaPolicyVersion:q.version,maxAttempts:q.maxAttempts,nativeUnitsPerAttempt:q.nativeUnitsPerAttempt,perAttempt:normalized(q.perAttempt),setupAndActivationReserve:normalized(q.setupAndActivationReserve),initialStorageUpperBytes,costEvidenceDigest:q.costEvidenceDigest};
 ensure([immutable.artifactDigest,immutable.planDigest,immutable.accountDigest,immutable.namespace,immutable.generation].every(hex));
 return freeze({immutable,budgetDigest:digest(immutable),reviewedUnknownFloor:floor});
}
export function groupedBudgetObservation(review,quota,retained=0){
 ensure(integer(retained)&&retained<10&&quota?.version===review.immutable.quotaPolicyVersion);
 const observed=quota.version===3?quota.storageUpperBound?.unknownSampleCount:0;
 const charged=quota.version===3?quota.storageUpperBound?.unknownCandidateFloor:0;
 ensure(integer(observed)&&integer(charged)&&charged>=review.reviewedUnknownFloor&&charged+observed<10);
 return Math.max(retained,charged+observed);
}
export function groupedUploadBudgetReceipt(a,plan,deploymentDigest,quota1,quota2){
 const r=groupedReviewedBudget(a,plan),floor=groupedBudgetObservation(r,quota2,groupedBudgetObservation(r,quota1));
 ensure(hex(deploymentDigest)&&/^[1-9][0-9]{0,18}$/.test(a.githubRunId));
 return freeze({version:1,kind:'isolated-d1-grouped-upload-budget',budget:r.immutable,budgetDigest:r.budgetDigest,reviewedUnknownFloor:r.reviewedUnknownFloor,retainedUnknownFloor:floor,deploymentDigest,runId:a.githubRunId,productionEligible:false});
}
export function checkedGroupedBudgetAnchor(a,plan){
 const r=groupedReviewedBudget(a,plan),prior=a.segmentIndex===0?a.uploadBudgetReceipt:a.priorSegmentCompletion?.budget;
 ensure(prior&&prior.budgetDigest===r.budgetDigest&&digest(prior.budget)===r.budgetDigest&&JSON.stringify(prior.budget)===JSON.stringify(r.immutable)&&integer(prior.reviewedUnknownFloor)&&integer(prior.retainedUnknownFloor)&&prior.retainedUnknownFloor>=prior.reviewedUnknownFloor&&prior.retainedUnknownFloor<10&&r.reviewedUnknownFloor>=prior.reviewedUnknownFloor);
 if(a.segmentIndex===0)ensure(exact(prior,['version','kind','budget','budgetDigest','reviewedUnknownFloor','retainedUnknownFloor','deploymentDigest','runId','productionEligible'])&&prior.version===1&&prior.kind==='isolated-d1-grouped-upload-budget'&&prior.productionEligible===false&&prior.deploymentDigest===a.deploymentDigest&&prior.runId===a.uploadBudgetRunId&&a.uploadBudgetVerified===true&&hex(a.uploadBudgetReceiptDigest)&&digest(prior)===a.uploadBudgetReceiptDigest&&hex(a.uploadBudgetArchiveDigest)&&Number.isSafeInteger(a.uploadBudgetArtifactId)&&a.uploadBudgetArtifactId>0&&/^[1-9][0-9]{0,18}$/.test(a.uploadBudgetRunId));
 else ensure(exact(prior,['budget','budgetDigest','reviewedUnknownFloor','retainedUnknownFloor','uploadBudgetReceiptDigest'])&&hex(prior.uploadBudgetReceiptDigest));
 return freeze({...r,retainedUnknownFloor:Math.max(r.reviewedUnknownFloor,prior.retainedUnknownFloor),uploadBudgetReceiptDigest:a.segmentIndex===0?a.uploadBudgetReceiptDigest:prior.uploadBudgetReceiptDigest});
}
export function groupedCompletionBudget(anchor,retainedUnknownFloor){
 ensure(integer(retainedUnknownFloor)&&retainedUnknownFloor>=anchor.retainedUnknownFloor&&retainedUnknownFloor<10);
 return freeze({budget:anchor.immutable,budgetDigest:anchor.budgetDigest,reviewedUnknownFloor:anchor.reviewedUnknownFloor,retainedUnknownFloor,uploadBudgetReceiptDigest:anchor.uploadBudgetReceiptDigest});
}
