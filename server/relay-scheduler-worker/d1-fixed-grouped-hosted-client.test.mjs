import {groupedUploadBudgetReceipt,checkedGroupedBudgetAnchor} from './d1-fixed-grouped-budget.mjs';
import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {canonicalReviewAuthorization} from './d1-isolated-review-binding.mjs';
import {makeFixedGroupedHostedReviewComment,verifyFixedGroupedHostedReview} from './d1-fixed-grouped-hosted-review.mjs';
import {prepareFullGroupedHostedArtifact} from './d1-fixed-grouped-hosted-bundle.mjs';
import {fixedGroupedSegmentReviewDigest,prepareFixedGroupedAttempt,runFixedGroupedAttempt,groupedSegmentState,createGroupedSegmentCompletion} from './d1-fixed-grouped-hosted-client.mjs';
import {validateGroupedReserve,observeGroupedSegmentQuota} from './d1-fixed-grouped-hosted-quota.mjs';
import {d1V3ResponseCanonical} from '../cloud-d1-v3-fixture-worker.mjs';
import {fullGroupedHostedPath as PATH} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
const h=c=>c.repeat(64),u=c=>c.repeat(8)+'-'+c.repeat(4)+'-'+c.repeat(4)+'-'+c.repeat(4)+'-'+c.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const NOW=1700000000000,account='1'.repeat(32),dbs=[u('1'),u('2'),u('3')],excluded=[u('4')],repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/d1-fixed-grouped-hosted-operator.yml@refs/heads/main',envName='isolated-d1-fixed-full-grouped-v1';
const analytics='fictional-account-analytics-token',github='fictional-github-actions-token',key=h('5');
let artifact,base;
before(async()=>{
 artifact=await prepareFullGroupedHostedArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('c'),sourceProofDigest:h('d'),startAt:NOW-1000,endAt:NOW+1200000});
 const p=artifact.plan,d=artifact.descriptor,inventoryDigest=h('2');
 const proof={version:1,source:'independently_verified_dashboard',complete:true,soleProvisioningVerified:true,accountDigest:sha(account),inventoryDigest,inventoryObservationDigest:h('3'),storageObservationDigest:h('4'),soleProvisioningEvidenceDigest:h('5'),freeDatabaseCountLimit:10,freePerDatabaseBytes:500000000,freeAccountBytes:5000000000,databaseIds:[...dbs,...excluded],isolatedStorageUpperBounds:dbs.map(databaseId=>({databaseId,upperBytes:1000000})),observedAt:NOW-1000,expiresAt:NOW+300000};
 base={groupedHostedVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,readScope:'Individual Workers Content Read-Only',
  artifactDigest:artifact.artifactDigest,planDigest:p.planDigest,reviewDigest:p.pin.reviewDigest,sourceProofDigest:p.pin.sourceProofDigest,claimDigest:p.pin.claimDigest,namespace:p.pin.namespace,generation:p.pin.generation,startAt:p.pin.startAt,endAt:p.pin.endAt,expiresAt:NOW+300000,githubReviewExpiresAt:NOW+300000,
  account,accountDigest:sha(account),workerName:d.worker,workerId:'2'.repeat(32),accountSubdomain:'isolated',url:'https://'+d.worker+'.isolated.workers.dev'+PATH,databaseIds:dbs,excludedDatabaseIds:excluded,deploymentDigest:h('e'),inventoryDigest,routeEvidenceDigest:h('1'),freePlanEvidenceDigest:h('1'),freshScopeEvidenceDigest:h('1'),quarantineCleanupEvidenceDigest:h('1'),setupDigest:d.setupDigest,setupEvidenceDigest:h('1'),setupVerified:true,preflightArchiveDigest:h('1'),preflightRunId:'102',
  analyticsScope:'Account Analytics Read',analyticsScopeVerified:true,quotaPolicy:{version:2,entitlement:'verified_workers_free',quality:'official_billing_and_inventory_upper_bounds',maxAttempts:31,nativeUnitsPerAttempt:32,perAttempt:{RowsRead:10000,RowsWritten:100,StorageBytes:10000},setupAndActivationReserve:{RowsRead:10000,RowsWritten:100,StorageBytes:100000},costBoundVerified:true,costEvidenceDigest:h('4'),inventoryProof:proof,inventoryProofDigest:digest(proof)},
  githubRepository:repo,githubWorkflowRef:wf,githubEnvironmentName:envName,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('9'),githubCredentialNonce:h('8'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubSha:'a'.repeat(40)};
});
async function approve(segmentIndex=0,extra={}){
 const githubAction='segment-'+segmentIndex,qp=extra.quotaPolicy??base.quotaPolicy,obs=qp.version===3?{version:3,storageUpperBound:{unknownCandidateFloor:qp.retiredInventoryProof.priorUnknownDiagnostic.unknownCount,unknownSampleCount:1}}:{version:2},uploadBudgetReceipt=groupedUploadBudgetReceipt({...base,quotaPolicy:qp,githubRunId:'122'},artifact.plan,base.deploymentDigest,obs,obs),raw={...base,segmentIndex,githubAction,predecessor:h('0'),...(segmentIndex===0?{uploadBudgetReceipt,uploadBudgetVerified:true,uploadBudgetReceiptDigest:digest(uploadBudgetReceipt),uploadBudgetArtifactId:97,uploadBudgetArchiveDigest:h('6'),uploadBudgetRunId:'122'}:{}),...extra};
 raw.segmentDigest=fixedGroupedSegmentReviewDigest(raw,artifact.plan);
 const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:raw.githubSha,PHASE:githubAction,YTMR_GROUPED_APPROVAL_NONCE:raw.githubReviewNonce,YTMR_GROUPED_CREDENTIAL_NONCE:raw.githubCredentialNonce,GITHUB_RUN_ID:String(123+segmentIndex)};
 const staticAuthorization=canonicalReviewAuthorization(raw),comment=makeFixedGroupedHostedReviewComment({staticAuthorization,env,now:()=>NOW});
 const fetchImpl=async(url,init)=>{assert.equal(init.method,'GET');return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:envName}],comment}]);};
 const approval=await verifyFixedGroupedHostedReview({staticAuthorization,env,token:github,fetchImpl,now:()=>NOW});
 return {approval,raw};
}
function mock(a,m,{badReceipt=false,wrongQuota=false,lost=false,badArtifact=false,badUploadArtifact=false,unknownSample=false,missingMeter=false,excessMeter=false}={}){
 let posts=0;
 const fetchImpl=async(url,init)=>{
  if(url==='https://api.github.com/repos/'+repo+'/actions/artifacts/97')return Response.json({id:97,name:'ytmr-grouped-scope-receipt-122',expired:false,digest:'sha256:'+h(badUploadArtifact?'8':'6'),workflow_run:{id:122,head_sha:a.githubSha},size_in_bytes:3000});
  if(url==='https://api.github.com/repos/'+repo+'/actions/artifacts/98')return Response.json({id:98,name:'ytmr-grouped-completion-123',expired:false,digest:'sha256:'+h('7'),workflow_run:{id:123,head_sha:a.githubSha},size_in_bytes:6000});
  if(url==='https://api.github.com/repos/'+repo+'/actions/artifacts/99')return Response.json({id:99,name:'ytmr-grouped-attempt-'+a.githubRunId+'-'+m.ordinal,expired:false,digest:'sha256:'+h(badArtifact?'9':'8'),workflow_run:{id:Number(a.githubRunId),head_sha:a.githubSha},size_in_bytes:500});
  if(url==='https://api.cloudflare.com/client/v4/graphql'){assert.equal(init.headers.Authorization,'Bearer '+analytics);assert(JSON.parse(init.body).query.includes('d1StorageAdaptiveGroups'));return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:wrongQuota?4900000:1000,rowsWritten:100}}],d1StorageAdaptiveGroups:[{dimensions:{databaseId:dbs[0]},max:{databaseSizeBytes:5000}},...(unknownSample?[{dimensions:{databaseId:u('9')},max:{databaseSizeBytes:1000}}]:[])]}]}}});}
  assert.equal(url,a.url);assert.equal(init.method,'POST');posts++;if(lost)throw Error('response lost');
  const body=JSON.parse(init.body),p=artifact.plan,phase=p.phases[m.ordinal];
  const anchor=checkedGroupedBudgetAnchor(a,p),caps={budgetDigest:anchor.budgetDigest,maxRowsRead:anchor.immutable.perAttempt.RowsRead,maxRowsWritten:anchor.immutable.perAttempt.RowsWritten,initialStorageUpperBytes:anchor.immutable.initialStorageUpperBytes,setupStorageBytes:anchor.immutable.setupAndActivationReserve.StorageBytes,maxStorageGrowthBytes:anchor.immutable.perAttempt.StorageBytes};
  assert.deepEqual(body,{version:3,op:'fixedFullGroup',planDigest:p.planDigest,ordinal:m.ordinal,predecessor:m.predecessor,...caps});
  let revision=BigInt(artifact.claim.checkpoint.revision)+BigInt(p.phases.slice(0,m.ordinal).flatMap(x=>x.operations).filter(x=>x.mode==='write').length);
  const operations=phase.operations.map(o=>{if(o.mode==='write')revision++;return {ordinal:o.ordinal,operationId:o.operationId,resultDigest:h('3'),revision:String(revision)};});
  const proof={revision:badReceipt?'99999':String(revision),operations};
  if(phase.id==='inspect-frozen')proof.freezeDigest=h('9');
  const nativeMeterPrefix={version:2,...caps,storageLimit:caps.initialStorageUpperBytes+caps.setupStorageBytes+(phase.ordinal+1)*caps.maxStorageGrowthBytes,nativeBatches:3,statements:8,rowsRead:200,rowsWritten:5,chargedRowsRead:500,chargedRowsWritten:42,observedAttemptCount:8,attemptsUnknownStatements:0,sizeAfterUnknownStatements:0,sizeAfterMaxByRole:{app:10000,control:20000,authority:10000}},nativeMeter={...nativeMeterPrefix,nativeBatches:4,statements:11,rowsRead:excessMeter?caps.maxRowsRead+1:250,rowsWritten:7,chargedRowsRead:1012,chargedRowsWritten:84,observedAttemptCount:11};
  const receipt={planDigest:p.planDigest,ordinal:m.ordinal,phase:phase.id,previous:m.predecessor,nonce:m.nonce,proof,nativeMeterPrefix,productionEligible:false,applicationAck:false};
  const text=JSON.stringify({version:1,op:'fixedFullGroup',nonce:m.nonce,result:{...receipt,digest:digest(receipt)},...(missingMeter?{}:{nativeMeter}),productionEligible:false});
  const sig=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3ResponseCanonical(artifact.descriptor.worker,a.namespace,a.generation,m.nonce,sha(text),PATH)).digest('hex');
  return new Response(text,{status:200,headers:{'x-ytmr-response-signature':sig}});
 };
 const readScope=async()=>({verifiedWorkerArtifact:true,scopeAuthorized:true,freePlanVerified:true,noUnrelatedBindings:true,noProductionRoutes:true,noRoutesOrTriggersVerified:true,bundleDigest:artifact.descriptor.bundleDigest,deploymentDigest:a.deploymentDigest,accountDigest:a.accountDigest,url:a.url,databaseIds:a.databaseIds,observedAt:NOW});
 return {fetchImpl,readScope,now:()=>NOW,posts:()=>posts};
}
function run(a,state,m,x){return runFixedGroupedAttempt({artifact,approval:a,state,marker:m,artifactId:'99',artifactDigest:h('8'),githubToken:github,analyticsToken:analytics,key,readScope:x.readScope,claimDispatch:async()=>true,fetchImpl:x.fetchImpl,now:x.now});}
test('full reservation rejects old eight-phase upper bound; actual observations never grant premature execution',async()=>{
 const {approval:a}=await approve();
 assert.throws(()=>validateGroupedReserve({...a,quotaPolicy:{...a.quotaPolicy,perAttempt:{...a.quotaPolicy.perAttempt,RowsRead:250000}}},artifact.plan));
 const m=prepareFixedGroupedAttempt({artifact,approval:a,requestedOrdinal:0}),x=mock(a,m,{wrongQuota:true});
 await assert.rejects(observeGroupedSegmentQuota({approval:a,plan:artifact.plan,analyticsToken:analytics,ordinal:0,fetchImpl:x.fetchImpl,now:x.now}));
 await assert.rejects(run(a,null,m,x));assert.equal(x.posts(),0);
});
test('signed immutable ordered receipts cross segments and reject altered reviewed proof, malformed ACK, replay and lost ACK',async()=>{
 const {approval:a}=await approve();let state=null;
 for(let i=0;i<3;i++){const m=prepareFixedGroupedAttempt({artifact,approval:a,state,requestedOrdinal:i}),x=mock(a,m);const r=await run(a,state,m,x);assert.equal(x.posts(),1);await assert.rejects(run(a,state,m,x));assert.equal(x.posts(),1);state=r.state;}
 const priorSegmentCompletion=createGroupedSegmentCompletion({artifact,approval:a,state});
 const next={predecessor:state.receipts[2].digest,priorSegmentCompletionVerified:true,priorSegmentReceiptDigest:digest(priorSegmentCompletion),priorSegmentCompletion,priorSegmentRunId:'123',priorSegmentArtifactId:98,priorSegmentArchiveDigest:h('7'),syntheticAuthorityReadbackVerified:true,activationDigest:artifact.descriptor.activationDigest,activationEvidenceDigest:h('4')};
 assert.equal(priorSegmentCompletion.budget.budgetDigest,a.uploadBudgetReceipt.budgetDigest);
 assert.equal(priorSegmentCompletion.budget.uploadBudgetReceiptDigest,a.uploadBudgetReceiptDigest);
 for(const q of [{...base.quotaPolicy,perAttempt:{...base.quotaPolicy.perAttempt,RowsRead:9999}},{...base.quotaPolicy,setupAndActivationReserve:{...base.quotaPolicy.setupAndActivationReserve,RowsRead:9999}},{...base.quotaPolicy,costEvidenceDigest:h('3')}])await assert.rejects(approve(1,{...next,quotaPolicy:q}));
 const {approval:b}=await approve(1,next);
 const {approval:wrong}=await approve(1,{...next,predecessor:h('7')});assert.throws(()=>groupedSegmentState(artifact,wrong));
 let m=prepareFixedGroupedAttempt({artifact,approval:b,requestedOrdinal:3}),x=mock(b,m,{badReceipt:true});await assert.rejects(run(b,null,m,x));assert.equal(x.posts(),1);
 m=prepareFixedGroupedAttempt({artifact,approval:b,requestedOrdinal:3});x=mock(b,m,{lost:true});await assert.rejects(run(b,null,m,x));await assert.rejects(run(b,null,m,x));assert.equal(x.posts(),1);
 m=prepareFixedGroupedAttempt({artifact,approval:b,requestedOrdinal:3});x=mock(b,m);state=(await run(b,null,m,x)).state;
 m=prepareFixedGroupedAttempt({artifact,approval:b,state,requestedOrdinal:4});x=mock(b,m);const r=await run(b,state,m,x);assert(r.receipt.proof.operations.length>0);assert.equal(r.hostedQualificationComplete,false);
});

test('upload budget artifact must be authentic; retained V3 floor never decreases on missing fresh samples or later reviews',async()=>{
 const inv=base.quotaPolicy.inventoryProof,p={version:1,source:'independently_verified_dashboard_cleanup',accountDigest:base.accountDigest,inventoryDigest:base.inventoryDigest,inventoryProofDigest:base.quotaPolicy.inventoryProofDigest,currentInventoryObservedAt:inv.observedAt,expiresAt:inv.expiresAt,completeCleanupEvidenceVerified:true,cleanupObservationDigest:h('6'),priorUnknownDiagnostic:{independentlyVerified:true,evidenceDigest:h('7'),observedAt:NOW-4000,unknownCount:1},retired:[{databaseId:u('8'),deletedAndAbsent:true,cleanupEvidenceDigest:h('6'),deletedAt:NOW-3000,absenceObservedAt:NOW-2000}]};
 const quotaPolicy={...base.quotaPolicy,version:3,quality:'official_billing_inventory_and_retired_upper_bounds',retiredInventoryProof:p,retiredInventoryProofDigest:digest(p)};
 const {approval:a}=await approve(0,{quotaPolicy});assert.equal(a.uploadBudgetReceipt.retainedUnknownFloor,2);
 let m=prepareFixedGroupedAttempt({artifact,approval:a,requestedOrdinal:0}),x=mock(a,m,{badUploadArtifact:true});
 await assert.rejects(run(a,null,m,x));assert.equal(x.posts(),0);
 let state=null;
 for(let i=0;i<3;i++){
   m=prepareFixedGroupedAttempt({artifact,approval:a,state,requestedOrdinal:i});x=mock(a,m,{unknownSample:i===0});
   const r=await run(a,state,m,x);assert.equal(r.usageObservation.storageUpperBound.retainedUnknownFloor,2);assert.equal(r.usageObservation.storageUpperBound.accountBytes,3000000000);assert.equal(r.state.retainedUnknownFloor,2);assert.equal(r.state.cumulativeObserved.RowsRead,(i+1)*250);state=r.state;
 }
 const c=createGroupedSegmentCompletion({artifact,approval:a,state});
 const next={predecessor:state.receipts[2].digest,priorSegmentCompletionVerified:true,priorSegmentReceiptDigest:digest(c),priorSegmentCompletion:c,priorSegmentRunId:'123',priorSegmentArtifactId:98,priorSegmentArchiveDigest:h('7'),syntheticAuthorityReadbackVerified:true,activationDigest:artifact.descriptor.activationDigest,activationEvidenceDigest:h('4'),quotaPolicy};
 const smaller={...p,priorUnknownDiagnostic:{...p.priorUnknownDiagnostic,unknownCount:0}};
 await assert.rejects(approve(1,{...next,quotaPolicy:{...quotaPolicy,retiredInventoryProof:smaller,retiredInventoryProofDigest:digest(smaller)}}));
 const {approval:b}=await approve(1,next);
 assert.equal(checkedGroupedBudgetAnchor(b,artifact.plan).retainedUnknownFloor,2);
 m=prepareFixedGroupedAttempt({artifact,approval:b,requestedOrdinal:3});x=mock(b,m);
 const r=await run(b,null,m,x);assert.equal(r.state.retainedUnknownFloor,2);assert.deepEqual(r.state.cumulativeObserved,{RowsRead:1000,RowsWritten:28,ChargedRowsRead:4048,ChargedRowsWritten:336});assert.equal(r.usageObservation.storageUpperBound.accountBytes,3000000000);
});

test('missing or excessive signed native metadata rejects phase ACK and does not retry',async()=>{
 const {approval:a}=await approve();
 for(const opts of [{missingMeter:true},{excessMeter:true}]){
  const m=prepareFixedGroupedAttempt({artifact,approval:a,requestedOrdinal:0}),x=mock(a,m,opts);
  await assert.rejects(run(a,null,m,x));assert.equal(x.posts(),1);
  await assert.rejects(run(a,null,m,x));assert.equal(x.posts(),1);
 }
});
