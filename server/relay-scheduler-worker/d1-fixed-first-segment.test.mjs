import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {canonicalReviewAuthorization,makeFixedFirstSegmentReviewComment,verifyFixedFirstSegmentReview,verifyFixedFirstReview} from './d1-isolated-review-binding.mjs';
import {prepareFirstHostedGroupArtifact} from './d1-fixed-hosted-first-bundle.mjs';
import {fixedFirstSegmentReviewDigest,prepareFixedFirstSegmentAttempt,runFixedFirstSegmentAttempt,segmentState} from './d1-fixed-first-segment-client.mjs';
import {observeFixedSegmentQuota} from './d1-fixed-first-segment-quota.mjs';
import {d1V3ResponseCanonical} from '../cloud-d1-v3-fixture-worker.mjs';
import {firstHostedGroupPath,firstHostedGroupSteps} from '../cloud-d1-fixed-hosted-first-worker.mjs';
const h=c=>c.repeat(64),u=c=>c.repeat(8)+'-'+c.repeat(4)+'-'+c.repeat(4)+'-'+c.repeat(4)+'-'+c.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const NOW=1700000000000,account='1'.repeat(32),dbs=[u('1'),u('2'),u('3')],excluded=[u('4')],repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/d1-fixed-hosted-first-segments.yml@refs/heads/main',envName='isolated-d1-fixed-first-segments-v1';
const analytics='fictional-account-analytics-token',metadata='fictional-d1-metadata-token',github='fictional-github-actions-token',key=h('5');
let artifact,base;
before(async()=>{
 artifact=await prepareFirstHostedGroupArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('c'),startAt:NOW-1000,endAt:NOW+600000});
 const p=artifact.plan,d=artifact.descriptor;
 base={fixedFirstVersion:2,fixedFirstSegmentVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,
   artifactDigest:artifact.artifactDigest,planDigest:p.planDigest,reviewDigest:p.reviewDigest,namespace:p.namespace,generation:p.generation,startAt:p.startAt,endAt:p.endAt,expiresAt:NOW+300000,githubReviewExpiresAt:NOW+300000,
   account,accountDigest:sha(account),workerName:d.worker,accountSubdomain:'isolated',url:'https://'+d.worker+'.isolated.workers.dev'+firstHostedGroupPath,databaseIds:dbs,excludedDatabaseIds:excluded,deploymentDigest:h('d'),
   analyticsScope:'Account Analytics Read',metadataScope:'D1 Metadata Read',analyticsScopeVerified:true,metadataScopeVerified:true,quotaPolicy:{version:1,entitlement:'verified_workers_free',quality:'official_billing_observations_with_margin',maxAttempts:8,nativeUnitsPerAttempt:32,perAttempt:{RowsRead:10000,RowsWritten:100,StorageBytes:10000},setupAndActivationReserve:{RowsRead:10000,RowsWritten:100,StorageBytes:100000}},
   githubRepository:repo,githubWorkflowRef:wf,githubEnvironmentName:envName,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('9'),githubCredentialNonce:h('8'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubSha:'a'.repeat(40)};
});
async function approve(segment='before-activation',extra={}){
 const raw={...base,segment,githubAction:segment,predecessor:h('0'),...extra};if(raw.quotaPolicy.version===2){delete raw.metadataScope;delete raw.metadataScopeVerified;}raw.segmentDigest=fixedFirstSegmentReviewDigest(raw);
 const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:raw.githubSha,PHASE:segment,YTMR_SEGMENT_APPROVAL_NONCE:raw.githubReviewNonce,YTMR_D1_CREDENTIAL_NONCE:raw.githubCredentialNonce,GITHUB_RUN_ID:segment==='before-activation'?'123':'124'};
 const staticAuthorization=canonicalReviewAuthorization(raw),comment=makeFixedFirstSegmentReviewComment({staticAuthorization,env,now:()=>NOW});
 const fetchImpl=async(url,init)=>{assert.equal(init.method,'GET');return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:envName}],comment}]);};
 const approval=await verifyFixedFirstSegmentReview({staticAuthorization,env,token:github,fetchImpl,now:()=>NOW});
 return {approval,raw,env,staticAuthorization,fetchImpl};
}
function mock(a,m,{badArtifact=false,badRows=false,badStorage=false,lost=false,quotaDelay=0}={}){
 let requests=[],clock=NOW,posts=0;
 const fetchImpl=async(url,init)=>{
  requests.push([url,init.method]);
  if(url==='https://api.github.com/repos/'+repo+'/actions/artifacts/99')return Response.json({id:99,name:'ytmr-fixed-attempt-'+a.githubRunId+'-'+m.ordinal,expired:false,digest:'sha256:'+h(badArtifact?'9':'8'),workflow_run:{id:Number(a.githubRunId),head_sha:a.githubSha},size_in_bytes:500});
  if(url==='https://api.cloudflare.com/client/v4/graphql'){assert.equal(init.headers.Authorization,'Bearer '+analytics);const req=JSON.parse(init.body);assert.equal(req.variables.account,account);if(a.quotaPolicy.version===2)assert(req.query.includes('d1StorageAdaptiveGroups'));assert.equal(req.variables.day,new Date(NOW).toISOString().slice(0,10));return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:badRows?[]:[{sum:{rowsRead:1000,rowsWritten:100}}],...(a.quotaPolicy.version===2?{d1StorageAdaptiveGroups:[{dimensions:{databaseId:badStorage?u('9'):dbs[0]},max:{databaseSizeBytes:5000}}]}:{})}]}}});}
  if(url==='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database?page=1&per_page=100&fields=uuid,file_size'){
   assert.equal(init.headers.Authorization,'Bearer '+metadata);clock+=quotaDelay;const list=[...dbs,...excluded].map(uuid=>({uuid,file_size:5000}));
   return Response.json({success:true,errors:[],result:badStorage?list.slice(0,3):list,result_info:{page:1,count:4,total_count:4,per_page:100}});
  }
  assert.equal(url,a.url);assert.equal(init.method,'POST');posts++;if(lost)throw Error('response lost');
  const body=JSON.parse(init.body);assert.equal(body.ordinal,m.ordinal);assert.equal(body.predecessor,m.predecessor);assert.equal(init.headers['x-ytmr-nonce'],m.nonce);
  const s=firstHostedGroupSteps[m.ordinal],receipt={planDigest:a.planDigest,ordinal:m.ordinal,phase:s.id,names:s.names,previous:m.predecessor,nonce:m.nonce,productionEligible:false};
  const text=JSON.stringify({version:1,op:'fixedGroup',nonce:m.nonce,result:{...receipt,digest:digest(receipt)},productionEligible:false});
  const sig=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3ResponseCanonical(artifact.descriptor.worker,a.namespace,a.generation,m.nonce,sha(text),firstHostedGroupPath)).digest('hex');
  return new Response(text,{status:200,headers:{'x-ytmr-response-signature':sig}});
 };
 const readScope=async()=>({verifiedWorkerArtifact:true,scopeAuthorized:true,freePlanVerified:true,noUnrelatedBindings:true,noProductionRoutes:true,noRoutesOrTriggersVerified:true,bundleDigest:artifact.descriptor.bundleDigest,deploymentDigest:a.deploymentDigest,accountDigest:a.accountDigest,url:a.url,databaseIds:a.databaseIds,observedAt:clock});
 return {fetchImpl,readScope,now:()=>clock,posts:()=>posts,requests};
}
function run(a,state,m,x,extra={}){return runFixedFirstSegmentAttempt({artifact,approval:a,state,marker:m,artifactId:'99',artifactDigest:h('8'),githubToken:github,analyticsToken:analytics,metadataToken:metadata,key,readScope:x.readScope,claimDispatch:async()=>true,fetchImpl:x.fetchImpl,now:x.now,...extra});}
test('separate exact segment native review, fixed order/anchors and old grant denied',async()=>{
 const a=await approve();
 for(const fields of [{YTMR_SEGMENT_APPROVAL_NONCE:'0'.repeat(64)},{YTMR_D1_CREDENTIAL_NONCE:'0'.repeat(64)},{YTMR_D1_CREDENTIAL_NONCE:undefined}]){
  await assert.rejects(verifyFixedFirstSegmentReview({staticAuthorization:a.staticAuthorization,env:{...a.env,...fields},token:github,fetchImpl:async()=>{throw Error('must not fetch')},now:()=>NOW}));
 }
 await assert.rejects(verifyFixedFirstReview({staticAuthorization:a.staticAuthorization,env:a.env,token:github,fetchImpl:a.fetchImpl,now:()=>NOW}));
 assert.throws(()=>prepareFixedFirstSegmentAttempt({artifact,approval:structuredClone(a.approval),requestedOrdinal:0}));
 assert.throws(()=>prepareFixedFirstSegmentAttempt({artifact,approval:a.approval,requestedOrdinal:1}));
 assert.throws(()=>fixedFirstSegmentReviewDigest({...a.raw,githubAction:'after-activation',segment:'after-activation'}));
 const m=prepareFixedFirstSegmentAttempt({artifact,approval:a.approval,requestedOrdinal:0});assert.equal(m.predecessor,h('0'));
 const x=mock(a.approval,m);const r=await run(a.approval,null,m,x);assert.equal(x.posts(),1);assert.equal(r.state.receipts.length,1);assert.equal(segmentState(a.approval,r.state).ordinal,1);assert.equal(r.usageObservation.providerUsageMayLag,true);
 await assert.rejects(run(a.approval,null,m,x));assert.equal(x.posts(),1);
});
test('fresh official billing and full storage inventory; prior reserves charged even when analytics lag',async()=>{
 const {approval:a}=await approve('after-activation',{predecessor:h('7'),beforeSegmentCompletionVerified:true,beforeSegmentReceiptDigest:h('6'),syntheticAuthorityReadbackVerified:true,activationDigest:artifact.descriptor.activationDigest,activationEvidenceDigest:h('4')});
 const m=prepareFixedFirstSegmentAttempt({artifact,approval:a,requestedOrdinal:3}),x=mock(a,m);
 const q=await observeFixedSegmentQuota({approval:a,analyticsToken:analytics,metadataToken:metadata,ordinal:3,fetchImpl:x.fetchImpl,now:x.now});
 assert.equal(q.used.RowsRead,1000);assert.equal(q.priorReserve.RowsRead,40000);assert.equal(q.remaining.RowsRead,4959000);
 assert.equal(x.posts(),0);assert.equal(q.quality,'official_billing_observations_with_margin');assert.equal(q.productionEligible,false);
 assert.throws(()=>prepareFixedFirstSegmentAttempt({artifact,approval:a,requestedOrdinal:4}));
});
test('failed artifact, missing billing rows, incomplete inventory, stale receipt and lost acknowledgement fail without retry',async()=>{
 const {approval:a}=await approve();
 for(const options of [{badArtifact:true},{badRows:true},{badStorage:true},{quotaDelay:60001},{lost:true}]){
  const m=prepareFixedFirstSegmentAttempt({artifact,approval:a,requestedOrdinal:0}),x=mock(a,m,options);
  await assert.rejects(run(a,null,m,x));assert.equal(x.posts(),options.lost?1:0);
  if(options.lost){await assert.rejects(run(a,null,m,x));assert.equal(x.posts(),1);}
 }
});

test('Analytics-only storage policy: complete independently reviewed dashboard inventory; missing samples unknown, physical cap upper bound, no Metadata token/SQL',async()=>{
 const inventoryDigest=h('2'),proof={version:1,source:'independently_verified_dashboard',complete:true,soleProvisioningVerified:true,accountDigest:sha(account),inventoryDigest,inventoryObservationDigest:h('3'),storageObservationDigest:h('4'),soleProvisioningEvidenceDigest:h('5'),freeDatabaseCountLimit:10,freePerDatabaseBytes:500000000,freeAccountBytes:5000000000,databaseIds:[...dbs,...excluded],isolatedStorageUpperBounds:dbs.map(databaseId=>({databaseId,upperBytes:1000000})),observedAt:NOW-1000,expiresAt:NOW+300000};
 const quotaPolicy={...base.quotaPolicy,version:2,quality:'official_billing_and_inventory_upper_bounds',inventoryProof:proof,inventoryProofDigest:digest(proof)};
 const {approval:a}=await approve('before-activation',{inventoryDigest,quotaPolicy});
 const m=prepareFixedFirstSegmentAttempt({artifact,approval:a,requestedOrdinal:0}),x=mock(a,m);
 const q=await observeFixedSegmentQuota({approval:a,analyticsToken:analytics,ordinal:0,fetchImpl:x.fetchImpl,now:x.now});
 assert.equal(q.version,2);assert.equal(q.used.StorageBytes,undefined);assert.equal(q.storageUpperBound.accountBytes,2000000000);
 assert.equal(q.storageObservations[dbs[0]],5000);assert.equal(q.storageObservations[dbs[1]],null);assert.equal(q.missingStorageIds.length,3);
 assert.equal(q.storageUpperBound.largestIsolatedInitialOrObservedBytes,1000000);assert.equal(x.requests.length,1);assert.equal(x.posts(),0);
 const unexpected=mock(a,m,{badStorage:true});await assert.rejects(observeFixedSegmentQuota({approval:a,analyticsToken:analytics,ordinal:0,fetchImpl:unexpected.fetchImpl,now:unexpected.now}));
 await assert.rejects(observeFixedSegmentQuota({approval:a,analyticsToken:analytics,metadataToken:metadata,ordinal:0,fetchImpl:x.fetchImpl,now:x.now}));
 const incomplete={...proof,databaseIds:[...dbs]},badPolicy={...quotaPolicy,inventoryProof:incomplete,inventoryProofDigest:digest(incomplete)};
 await assert.rejects(approve('before-activation',{inventoryDigest,quotaPolicy:badPolicy}));
});
