import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkedRetiredStorageProof,classifyRetiredStorage,retiredStorageQuotaQuality} from './d1-fixed-storage-retirement-proof.mjs';
import {validateSegmentReserve} from './d1-fixed-first-segment-quota.mjs';
const h=x=>x.repeat(64),u=x=>x.repeat(8)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(12),d=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const now=Date.parse('2027-01-01T11:30:00Z'),limits={StorageBytes:5000000000,perDatabaseStorageBytes:500000000};
const current=['1','2','3','4','5'].map(u),deleted=['6','7','8'].map(u),unknown=u('9');
const a={accountDigest:h('a'),inventoryDigest:h('b'),databaseIds:current.slice(0,3),excludedDatabaseIds:current.slice(3),expiresAt:now+60000,analyticsScope:'Account Analytics Read',analyticsScopeVerified:true};
const inventory={version:1,source:'independently_verified_dashboard',complete:true,soleProvisioningVerified:true,accountDigest:a.accountDigest,inventoryDigest:a.inventoryDigest,inventoryObservationDigest:h('c'),storageObservationDigest:h('d'),soleProvisioningEvidenceDigest:h('e'),freeDatabaseCountLimit:10,freePerDatabaseBytes:500000000,freeAccountBytes:5000000000,databaseIds:current,isolatedStorageUpperBounds:a.databaseIds.map(databaseId=>({databaseId,upperBytes:1000000})),observedAt:now-60000,expiresAt:now+60000};
const proof={version:1,source:'independently_verified_dashboard_cleanup',accountDigest:a.accountDigest,inventoryDigest:a.inventoryDigest,inventoryProofDigest:d(inventory),currentInventoryObservedAt:inventory.observedAt,expiresAt:now+30000,completeCleanupEvidenceVerified:true,cleanupObservationDigest:h('f'),priorUnknownDiagnostic:{independentlyVerified:true,evidenceDigest:h('e'),observedAt:now-180000,unknownCount:1},retired:deleted.map(databaseId=>({databaseId,deletedAndAbsent:true,cleanupEvidenceDigest:h('a'),deletedAt:now-120000,absenceObservedAt:now-90000}))};
const quota={version:3,entitlement:'verified_workers_free',maxAttempts:8,nativeUnitsPerAttempt:32,quality:retiredStorageQuotaQuality,inventoryProof:inventory,inventoryProofDigest:d(inventory),retiredInventoryProof:proof,retiredInventoryProofDigest:d(proof),perAttempt:{RowsRead:250000,RowsWritten:3000,StorageBytes:10000000},setupAndActivationReserve:{RowsRead:100000,RowsWritten:5000,StorageBytes:10000000}};
const sample=(databaseId,bytes=1000)=>({dimensions:{databaseId},max:{databaseSizeBytes:bytes}}),samples=[...current,...deleted,unknown].map(x=>sample(x));
const check=(q=quota,s=samples,at=now)=>classifyRetiredStorage({approval:a,quota:q,inventory,at,samples:s,limits});
test('actual diagnostic shape current5 retired3 unknown1 conservatively charges seven full DBs including prior unknown floor, no unknown is authorized',()=>{
 assert.equal(validateSegmentReserve({...a,quotaPolicy:quota}),quota);
 const r=check();assert.equal(r.accountStorageCharged,3500000000);assert.equal(r.retirementEvidence.retiredSampleCount,3);assert.equal(r.retirementEvidence.unknownSampleCount,1);assert.equal(r.retirementEvidence.possibleActiveCount,7);assert.deepEqual([...r.observed.keys()],current);
 assert.equal(check(quota,samples.filter(x=>x.dimensions.databaseId!==current[1])).accountStorageCharged,3500000000);
 assert.equal(check(quota,[...samples,sample(u('a'))]).accountStorageCharged,4000000000);
 assert.equal(check(quota,samples.filter(x=>x.dimensions.databaseId!==unknown)).accountStorageCharged,3000000000);
 assert.equal(r.retirementEvidence.unknownCandidateFloor,1);
});
test('unproved, stale, overlapping or tampered retired evidence never waives storage reserve',()=>{
 const reject=p=>assert.throws(()=>check({...quota,retiredInventoryProof:p,retiredInventoryProofDigest:d(p)}));
 for(const change of [{accountDigest:h('b')},{inventoryProofDigest:h('b')},{currentInventoryObservedAt:now},{completeCleanupEvidenceVerified:false},{priorUnknownDiagnostic:null},{priorUnknownDiagnostic:{...proof.priorUnknownDiagnostic,observedAt:now}},{priorUnknownDiagnostic:{...proof.priorUnknownDiagnostic,unknownCount:-1}},{priorUnknownDiagnostic:{...proof.priorUnknownDiagnostic,independentlyVerified:false}},{priorUnknownDiagnostic:{...proof.priorUnknownDiagnostic,observedAt:now-86400000}},{expiresAt:inventory.expiresAt+1},{retired:[{...proof.retired[0],databaseId:current[0]}]},{retired:[{...proof.retired[0],absenceObservedAt:now}]},{retired:[{...proof.retired[0],deletedAt:now-86400000}]},{retired:[{...proof.retired[0],deletedAndAbsent:false}]}])reject({...proof,...change});
 assert.throws(()=>check({...quota,retiredInventoryProofDigest:h('c')}));
 assert.throws(()=>check(quota,samples,now+6000));
});
test('duplicate, invalid, oversized or too many observed candidates fail closed',()=>{
 for(const s of [[...samples,samples[0]],[...samples,sample('bad')],[...samples,sample(u('a'),500000001)],[...samples,...['a','b','c','d'].map(x=>sample(u(x)))]])assert.throws(()=>check(quota,s));
});

import {canonicalReviewAuthorization,makeFixedFirstScopeReviewComment,verifyFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
import {observeFixedScopeUploadQuota} from './d1-fixed-first-segment-quota.mjs';
async function nativeScope(quotaPolicy){
 const repo='almogmaman12/Ytm-r',workflow=repo+'/.github/workflows/d1-fixed-first-scope-operator.yml@refs/heads/main',envName='isolated-d1-fixed-first-segments-v1';
 const raw={...a,quotaPolicy,fixedFirstVersion:2,fixedFirstScopeVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,readScope:'Individual Workers Content Read-Only',namespace:h('1'),generation:h('2'),reviewDigest:h('3'),artifactDigest:h('4'),planDigest:h('5'),startAt:now-1000,endAt:now+60000,account:'1'.repeat(32),workerName:'ytmr-v3-test-'+h('2').slice(0,20)+'-worker',editorScope:'Individual Workers Editor',editorScopedTokenVerified:true,githubRepository:repo,githubWorkflowRef:workflow,githubEnvironmentName:envName,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('6'),githubCredentialNonce:h('7'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:'upload',githubSha:'a'.repeat(40),githubReviewExpiresAt:a.expiresAt};
 const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:workflow,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:raw.githubSha,PHASE:'upload',YTMR_SCOPE_APPROVAL_NONCE:raw.githubReviewNonce,YTMR_D1_CREDENTIAL_NONCE:raw.githubCredentialNonce,GITHUB_RUN_ID:'123'};
 const staticAuthorization=canonicalReviewAuthorization(raw),comment=makeFixedFirstScopeReviewComment({staticAuthorization,env,now:()=>now});
 return verifyFixedFirstScopeReview({staticAuthorization,env,token:'fictional-github-review-token',now:()=>now,fetchImpl:async()=>Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:envName}],comment}])});
}
test('real native review brand and actual quota observer: v3 retains full daily rows, v2 still refuses retired API shape; no metadata/SQL',async()=>{
 const v3=await nativeScope(quota),v2=await nativeScope({...quota,version:2,quality:'official_billing_and_inventory_upper_bounds'});
 let calls=0;
 const fetchImpl=async(url,init)=>{calls++;assert.equal(url,'https://api.cloudflare.com/client/v4/graphql');assert.equal(init.method,'POST');assert.equal(JSON.parse(init.body).variables.day,'2027-01-01');assert(JSON.parse(init.body).query.includes('d1StorageAdaptiveGroups'));return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:3240,rowsWritten:999}}],d1StorageAdaptiveGroups:samples}]}}});};
 const args={analyticsToken:'fictional-analytics-read-token',fetchImpl,now:()=>now};
 const receipt=await observeFixedScopeUploadQuota({approval:v3,...args});
 assert.equal(receipt.version,3);assert.equal(receipt.used.RowsWritten,999);assert.equal(receipt.used.RowsRead,3240);assert.equal(receipt.storageUpperBound.accountBytes,3500000000);assert.equal(receipt.remaining.RowsWritten,94001);assert.equal(receipt.expiresAt,proof.expiresAt);assert.equal(receipt.productionEligible,false);
 await assert.rejects(observeFixedScopeUploadQuota({approval:v2,...args}));assert.equal(calls,2);
 await assert.rejects(observeFixedScopeUploadQuota({approval:structuredClone(v3),...args}));assert.equal(calls,2);
});
