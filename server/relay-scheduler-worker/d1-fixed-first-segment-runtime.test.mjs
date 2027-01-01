import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import atomic from '../cloud-atomic.js';
import {prepareFirstHostedGroupArtifact} from './d1-fixed-hosted-first-bundle.mjs';
import {canonicalReviewAuthorization,makeFixedFirstSegmentReviewComment,verifyFixedFirstSegmentReview} from './d1-isolated-review-binding.mjs';
import {fixedFirstSegmentReviewDigest,prepareFixedFirstSegmentAttempt,runFixedFirstSegmentAttempt,segmentState} from './d1-fixed-first-segment-client.mjs';
import {firstHostedGroupPath} from '../cloud-d1-fixed-hosted-first-worker.mjs';
const h=c=>c.repeat(64),u=c=>c.repeat(8)+'-'+c.repeat(4)+'-'+c.repeat(4)+'-'+c.repeat(4)+'-'+c.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const dbs=[u('1'),u('2'),u('3')],excluded=[u('4')],account='1'.repeat(32),repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/d1-fixed-hosted-first-segments.yml@refs/heads/main',envName='isolated-d1-fixed-first-segments-v1',analytics='fictional-account-analytics-token',metadata='fictional-d1-metadata-token',github='fictional-github-actions-token',key=h('5');
test('actual persisted Workerd D1 runs 8 native phases under two exact segment reviews, real activation handoff', {timeout:180000},async()=>{
 const startAt=Date.now()-1000,endAt=startAt+600000,artifact=await prepareFirstHostedGroupArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('c'),startAt,endAt});
 const p=artifact.plan,d=artifact.descriptor,dir=await mkdtemp(join(tmpdir(),'ytmr-two-segment-'));
 const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:p.namespace,D1_V3_GENERATION:p.generation,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:d.worker,D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_GROUP_PLAN:p.planDigest};
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-two-segments-runtime',modules:true,script:artifact.script,compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],d1Databases:{D1_V3_APP_DB:dbs[0],D1_V3_CONTROL_DB:dbs[1],D1_V3_AUTHORITY_DB:dbs[2]},resourcePersistencePath:dir,bindings:env,telemetry:{enabled:false}}));
 let mf=start(),requests=0,reviews=0,claims=0;
 const db=async role=>atomic.d1(await mf.getD1Database('D1_V3_'+role.toUpperCase()+'_DB'));
 const base={fixedFirstVersion:2,fixedFirstSegmentVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,artifactDigest:artifact.artifactDigest,planDigest:p.planDigest,reviewDigest:p.reviewDigest,namespace:p.namespace,generation:p.generation,startAt,endAt,expiresAt:endAt,githubReviewExpiresAt:endAt,account,accountDigest:sha(account),workerName:d.worker,accountSubdomain:'isolated',url:'https://'+d.worker+'.isolated.workers.dev'+firstHostedGroupPath,databaseIds:dbs,excludedDatabaseIds:excluded,deploymentDigest:h('d'),analyticsScope:'Account Analytics Read',metadataScope:'D1 Metadata Read',analyticsScopeVerified:true,metadataScopeVerified:true,quotaPolicy:{version:1,entitlement:'verified_workers_free',quality:'official_billing_observations_with_margin',maxAttempts:8,nativeUnitsPerAttempt:32,perAttempt:{RowsRead:10000,RowsWritten:100,StorageBytes:10000},setupAndActivationReserve:{RowsRead:10000,RowsWritten:100,StorageBytes:100000}},githubRepository:repo,githubWorkflowRef:wf,githubEnvironmentName:envName,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('9'),githubCredentialNonce:h('8'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubSha:'a'.repeat(40)};
 const approve=async(segment,extra={})=>{
  const raw={...base,segment,githubAction:segment,predecessor:h('0'),...extra};raw.segmentDigest=fixedFirstSegmentReviewDigest(raw);
  const e={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:raw.githubSha,PHASE:segment,YTMR_SEGMENT_APPROVAL_NONCE:raw.githubReviewNonce,YTMR_D1_CREDENTIAL_NONCE:raw.githubCredentialNonce,GITHUB_RUN_ID:segment==='before-activation'?'123':'124'},staticAuthorization=canonicalReviewAuthorization(raw),comment=makeFixedFirstSegmentReviewComment({staticAuthorization,env:e});
  return verifyFixedFirstSegmentReview({staticAuthorization,env:e,token:github,fetchImpl:async()=>{reviews++;return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:envName}],comment}]);}});
 };
 try{
  for(const role of ['app','control','authority']){
   const binding=await mf.getD1Database('D1_V3_'+role.toUpperCase()+'_DB');assert.equal(typeof binding.withSession,'function');
   const run=atomic.d1(binding);for(let n=0;n<artifact.setup[role].length;n+=25)await run(artifact.setup[role].slice(n,n+25));
  }
  const run=async(a,state,ordinal)=>{
   const marker=prepareFixedFirstSegmentAttempt({artifact,approval:a,state,requestedOrdinal:ordinal});
   const fetchImpl=async(url,init)=>{
    if(url.startsWith('https://api.github.com/repos/'+repo+'/actions/artifacts/'))return Response.json({id:ordinal+100,name:'ytmr-fixed-attempt-'+a.githubRunId+'-'+ordinal,expired:false,digest:'sha256:'+h('8'),workflow_run:{id:Number(a.githubRunId),head_sha:a.githubSha},size_in_bytes:500});
    if(url==='https://api.cloudflare.com/client/v4/graphql')return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:1000,rowsWritten:100}}]}]}}});
    if(url.startsWith('https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database?'))return Response.json({success:true,errors:[],result:[...dbs,...excluded].map(uuid=>({uuid,file_size:5000})),result_info:{page:1,count:4,total_count:4,per_page:100}});
    assert.equal(url,a.url);requests++;return mf.dispatchFetch(url,init);
   };
   const readScope=async()=>({verifiedWorkerArtifact:true,scopeAuthorized:true,freePlanVerified:true,noUnrelatedBindings:true,noProductionRoutes:true,noRoutesOrTriggersVerified:true,bundleDigest:d.bundleDigest,deploymentDigest:a.deploymentDigest,accountDigest:a.accountDigest,url:a.url,databaseIds:dbs,observedAt:Date.now()});
   return runFixedFirstSegmentAttempt({artifact,approval:a,state,marker,artifactId:String(ordinal+100),artifactDigest:h('8'),githubToken:github,analyticsToken:analytics,metadataToken:metadata,key,readScope,claimDispatch:async()=>{claims++;return true},fetchImpl});
  };
  let a=await approve('before-activation'),state=null;
  for(let i=0;i<3;i++){if(i)await new Promise(r=>setTimeout(r,9050));state=(await run(a,state,i)).state;}
  assert(segmentState(a,state).complete);const beforeDigest=digest(state),pre=state.receipts[2].digest;
  const activate=await db('authority');await activate([artifact.activation]);
  await mf.dispose();mf=start();
  a=await approve('after-activation',{predecessor:pre,beforeSegmentCompletionVerified:true,beforeSegmentReceiptDigest:beforeDigest,syntheticAuthorityReadbackVerified:true,activationDigest:d.activationDigest,activationEvidenceDigest:h('4')});state=null;
  for(let i=3;i<8;i++){await new Promise(r=>setTimeout(r,9050));state=(await run(a,state,i)).state;}
  assert(segmentState(a,state).complete);assert.deepEqual(state.receipts.flatMap(x=>x.names),['importDevices','listDevices','insertDevice','readHostDevices']);
  assert.equal(requests,8);assert.equal(claims,8);assert.equal(reviews,2);
  const q=await db('app'),[rows,tickets,guard]=await q([{sql:'SELECT id FROM ytmr_devices_v1 ORDER BY id',params:[]},{sql:'SELECT COUNT(*) AS n FROM ytmr_portable_writer_ticket_v1',params:[]},{sql:'SELECT phase,CAST(revision AS TEXT) AS revision FROM ytmr_portable_writer_guard_v1',params:[]}]);
  assert.deepEqual(rows.map(r=>r.id),['a'.repeat(16),'b'.repeat(16)]);assert.equal(tickets[0].n,0);assert.equal(guard[0].phase,'frozen');assert.equal(guard[0].revision,'12');
 }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
