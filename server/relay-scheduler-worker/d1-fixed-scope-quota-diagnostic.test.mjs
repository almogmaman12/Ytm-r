import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalReviewAuthorization,makeFixedFirstScopeReviewComment,verifyFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
import {fixedScopeQuotaDiagnosticQuery} from './d1-fixed-first-segment-quota.mjs';
import {diagnoseFixedScopeQuota} from './d1-fixed-scope-quota-diagnostic.mjs';
const h=x=>x.repeat(64),u=x=>x.repeat(8)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const NOW=1700000000000,now=()=>NOW,account='1'.repeat(32),dbs=[u('1'),u('2'),u('3')],excluded=[u('4'),u('5')],deleted=[u('6'),u('7'),u('8')],unknown=u('9'),repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/d1-fixed-first-scope-operator.yml@refs/heads/main',environment='isolated-d1-fixed-first-segments-v1';
const token='fictional-analytics-read-only-token',github='fictional-github-native-token';
const p={version:1,completeInventoryVerified:true,deletedInventoryVerified:true,accountDigest:sha(account),inventoryDigest:h('1'),inventoryEvidenceDigest:h('2'),deletedEvidenceDigest:h('3'),currentDatabaseIds:[...dbs,...excluded],verifiedDeletedDatabaseIds:deleted,observedAt:NOW-1000,expiresAt:NOW+60000};
const a={fixedFirstVersion:2,fixedFirstScopeVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,analyticsScope:'Account Analytics Read',analyticsScopeVerified:true,diagnosticOnly:true,quotaDiagnostic:p,quotaDiagnosticDigest:digest(p),namespace:h('a'),generation:h('b'),account,accountDigest:sha(account),workerName:'ytmr-v3-test-'+h('b').slice(0,20)+'-worker',databaseIds:dbs,excludedDatabaseIds:excluded,inventoryDigest:h('1'),githubRepository:repo,githubWorkflowRef:wf,githubEnvironmentName:environment,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('9'),githubCredentialNonce:h('8'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:'diagnose-quota',githubSha:'a'.repeat(40),expiresAt:NOW+60000,githubReviewExpiresAt:NOW+60000};
const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:a.githubSha,PHASE:a.githubAction,GITHUB_RUN_ID:'123',YTMR_SCOPE_APPROVAL_NONCE:a.githubReviewNonce,YTMR_D1_CREDENTIAL_NONCE:a.githubCredentialNonce};
async function approve(raw=a){
 const staticAuthorization=canonicalReviewAuthorization(raw),comment=makeFixedFirstScopeReviewComment({staticAuthorization,env,now});
 return verifyFixedFirstScopeReview({staticAuthorization,env,token:github,now,fetchImpl:async(url,init)=>{assert.equal(url,'https://api.github.com/repos/'+repo+'/actions/runs/123/approvals');assert.equal(init.method,'GET');return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:environment}],comment}]);}});
}
test('actual GraphQL shape is identical; current/known retired/unknown counts never disclose IDs, token or provider diagnostic payload',async()=>{
 const approval=await approve();let calls=0;
 const s=id=>({dimensions:{databaseId:id},max:{databaseSizeBytes:5000}});
 const fetchImpl=async(url,init)=>{calls++;assert.equal(url,'https://api.cloudflare.com/client/v4/graphql');assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Bearer '+token);assert.deepEqual(JSON.parse(init.body),{query:fixedScopeQuotaDiagnosticQuery,variables:{account,day:new Date(NOW).toISOString().slice(0,10)}});return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:1000,rowsWritten:55}}],d1StorageAdaptiveGroups:[s(dbs[0]),s(deleted[0]),s(unknown),s(dbs[0])]}]}}});};
 const r=await diagnoseFixedScopeQuota({approval,analyticsToken:token,fetchImpl,now});
 assert.equal(calls,1);assert.deepEqual(r.checks.storage,{type:'array',count:4,currentCount:2,verifiedDeletedCount:1,unknownCount:1,invalidIdCount:0,duplicateIdCount:1,invalidSizeCount:0,missingCurrentCount:4});assert.equal(r.checks.existingGateWouldRejectStorage,true);
 const log=JSON.stringify(r);for(const secret of [token,account,...dbs,...excluded,...deleted,unknown])assert(!log.includes(secret));assert.equal(r.quotaAuthorized,false);
 await assert.rejects(diagnoseFixedScopeQuota({approval:structuredClone(approval),analyticsToken:token,fetchImpl,now}));assert.equal(calls,1);
});
test('HTTP/GraphQL errors and missing shape classified without raw message; known deleted proofs must be disjoint and native nonce exact',async()=>{
 const approval=await approve();
 const r=await diagnoseFixedScopeQuota({approval,analyticsToken:token,now,fetchImpl:async()=>Response.json({errors:[{message:'Permission denied private-token '+token,extensions:{code:'FORBIDDEN'}}]},{status:403})});
 assert.equal(r.checks.http.status,403);assert.deepEqual(r.checks.graphql.errorCategories,['authorization']);assert(!JSON.stringify(r).includes(token));
 const missing=await diagnoseFixedScopeQuota({approval,analyticsToken:token,now,fetchImpl:async()=>Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[]}]}}})});assert.equal(missing.checks.storage.type,'missing');assert.equal(missing.checks.existingGateWouldRejectStorage,true);
 const overlap={...p,verifiedDeletedDatabaseIds:[dbs[0]]},bad=await approve({...a,quotaDiagnostic:overlap,quotaDiagnosticDigest:digest(overlap)});
 await assert.rejects(diagnoseFixedScopeQuota({approval:bad,analyticsToken:token,now,fetchImpl:async()=>{throw Error('must not fetch')}}));
 const raw=canonicalReviewAuthorization(a);await assert.rejects(verifyFixedFirstScopeReview({staticAuthorization:raw,env:{...env,YTMR_D1_CREDENTIAL_NONCE:'bad'},token:github,now,fetchImpl:async()=>{throw Error('must not fetch')}}));
});
