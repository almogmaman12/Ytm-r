import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import atomic from '../cloud-atomic.js';
import {createHash} from 'node:crypto';
import {createFirstHostedPlan,firstHostedGroupPath,firstHostedGroupCaps} from '../cloud-d1-fixed-hosted-first-worker.mjs';
import {prepareFirstHostedGroupArtifact} from './d1-fixed-hosted-first-bundle.mjs';
import {runFirstHostedGroupPhase} from './d1-fixed-hosted-first-client.mjs';
import {canonicalReviewAuthorization,makeFixedFirstReviewComment,verifyFixedFirstReview} from './d1-isolated-review-binding.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms)),h=c=>c.repeat(64);
const dbIds=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
test('actual Workerd bundled fixed hosted scope; four named operations including readHostDevices, restart and native phase chain', {timeout:180000},async()=>{
 const startAt=Date.now()-1000,endAt=startAt+600000;
 const artifact=await prepareFirstHostedGroupArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('d'),startAt,endAt});
 const p=artifact.plan,d=artifact.descriptor,dir=await mkdtemp(join(tmpdir(),'ytmr-fixed-first-'));
 assert.throws(()=>createFirstHostedPlan({...p,endAt:startAt+1000}));
 const again=await prepareFirstHostedGroupArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('d'),startAt,endAt});assert.equal(again.artifactDigest,artifact.artifactDigest);assert.equal(again.script,artifact.script);
 const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:p.namespace,D1_V3_GENERATION:p.generation,D1_V3_HMAC_KEY:h('c'),D1_V3_AUDIENCE:d.worker,D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_FIXED_GROUP_PLAN:p.planDigest};
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-fixed-first-runtime',modules:true,script:artifact.script,compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],d1Databases:{D1_V3_APP_DB:dbIds[0],D1_V3_CONTROL_DB:dbIds[1],D1_V3_AUTHORITY_DB:dbIds[2]},resourcePersistencePath:dir,bindings:env,telemetry:{enabled:false}}));
 let mf=start(),lastRequest,prev=h('0');
 const db=async role=>atomic.d1(await mf.getD1Database('D1_V3_'+role.toUpperCase()+'_DB'));
 const url='https://'+d.worker+'.isolated.workers.dev'+firstHostedGroupPath;
 let calls=0,reservations=0,claims=0,isolatedReplayAttempts=0;
 try{
  for(const role of ['app','control','authority']){
   const binding=await mf.getD1Database('D1_V3_'+role.toUpperCase()+'_DB');assert.equal(typeof binding.withSession,'function');
   // Exact source-generated schema rather than generic hosted SQL endpoint.
   const run=atomic.d1(binding);for(let n=0;n<artifact.setup[role].length;n+=25)await run(artifact.setup[role].slice(n,n+25));
  }
  const base={authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,actualProviderMetrics:true,
    artifactDigest:artifact.artifactDigest,planDigest:p.planDigest,reviewDigest:p.reviewDigest,accountDigest:h('e'),deploymentDigest:h('f'),quotaDigest:h('1'),workerName:d.worker,accountSubdomain:'isolated',url,databaseIds:dbIds,excludedDatabaseIds:['44444444-4444-4444-8444-444444444444'],expiresAt:endAt};
  let quotaDigest;
  const readScope=async()=>({verifiedWorkerArtifact:true,scopeAuthorized:true,freePlanVerified:true,quotaReserveVerified:true,noUnrelatedBindings:true,noProductionRoutes:true,noRoutesOrTriggersVerified:true,bundleDigest:d.bundleDigest,deploymentDigest:base.deploymentDigest,accountDigest:base.accountDigest,url,databaseIds:dbIds,quotaDigest,observedAt:Date.now()});
  const repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/d1-fixed-hosted-first-operator.yml@refs/heads/main',ghEnv='isolated-d1-fixed-first-v2';
  const verified=async(ordinal,quota,qDigest)=>{
    const action='phase-'+ordinal,raw={...base,fixedFirstVersion:2,namespace:p.namespace,generation:p.generation,startAt:p.startAt,endAt:p.endAt,quota,quotaDigest:qDigest,ordinal,predecessor:prev,
      githubReviewExpiresAt:endAt,githubReviewNonce:h('9'),githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubRepository:repo,githubWorkflowRef:wf,githubEnvironmentName:ghEnv,githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:action,githubSha:'a'.repeat(40)};
    const e={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:raw.githubSha,PHASE:action,GITHUB_RUN_ID:String(ordinal+1)};
    const staticAuthorization=canonicalReviewAuthorization(raw),comment=makeFixedFirstReviewComment({staticAuthorization,env:e});
    return verifyFixedFirstReview({staticAuthorization,env:e,token:'fictional-runtime-review-token',fetchImpl:async(url,init)=>{assert.equal(init.method,'GET');assert.match(url,/api.github.com/);return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:ghEnv}],comment}]);}});
  };
  const run=async(ordinal,overrides={})=>{const quota={artifactDigest:artifact.artifactDigest,accountDigest:base.accountDigest,databaseIds:dbIds,ordinal,maxWorkerRequests:1,maxNativeBatches:32,actualProviderMetrics:true,observedAt:Date.now(),expiresAt:endAt,reservedRowsRead:5000,reservedRowsWritten:500,reservedStorageBytes:500000,remainingRowsRead:50000,remainingRowsWritten:5000,remainingStorageBytes:5000000};quotaDigest=createHash('sha256').update(JSON.stringify(quota)).digest('hex');const approval=await verified(ordinal,quota,quotaDigest);return runFirstHostedGroupPhase({artifact,approval,key:h('c'),readScope,reserve:async()=>{reservations++;return true},claimPhase:async()=>{claims++;return true},ordinal,predecessor:prev,fetchImpl:async(u,init)=>{++calls;lastRequest={method:init.method,headers:init.headers,body:init.body};return mf.dispatchFetch(u,init);},...overrides});};
  const receipts=[];
  // Alter a nested plan without recomputing the plan digest. It must fail
  // before readScope, quota reservation or provider dispatch.
  const tampered=structuredClone(artifact);tampered.plan.generation=h('9');
  let preflightCalls=0;
  await assert.rejects(run(0,{artifact:tampered,readScope:async()=>{preflightCalls++;},reserve:async()=>{preflightCalls++;},claimPhase:async()=>{preflightCalls++;},fetchImpl:async()=>{preflightCalls++;}}));
  assert.equal(preflightCalls,0);
  for(const invalid of [{noRoutesOrTriggersVerified:false},{observedAt:Date.now()+0.5}]){
    let checks=0,claims=0,dispatches=0;
    await assert.rejects(run(0,{readScope:async()=>({...await readScope(),...(++checks===2?invalid:{})}),reserve:async()=>true,claimPhase:async()=>{claims++;return true},fetchImpl:async()=>{dispatches++;}}));
    assert.equal(checks,2);assert.equal(claims,1);assert.equal(dispatches,0);
  }
  for(const advance of [60001,-1000]){
    let drift=0,claims=0,network=0;
    await assert.rejects(run(0,{now:()=>Date.now()+drift,claimPhase:async()=>{claims++;drift=advance;return true},reserve:async()=>true,fetchImpl:async()=>{network++;}}));
    assert.equal(claims,1);assert.equal(network,0);
  }
  assert.equal((await mf.dispatchFetch(url.replace(firstHostedGroupPath,'/v1/native-v3-fixture'),{method:'POST'})).status,404);
  for(let ordinal=0;ordinal<8;ordinal++){
   if(ordinal)await pause(firstHostedGroupCaps.spacingMs+20);
   const r=await run(ordinal);receipts.push(r.receipt);prev=r.receipt.digest;
   if(ordinal===2){const query=await db('authority');await query([artifact.activation]);}
   if(ordinal===4){const original=lastRequest;await mf.dispose();mf=start();isolatedReplayAttempts++;assert.equal((await mf.dispatchFetch(url,original)).status,409);}
  }
  assert.equal(calls,8);assert.equal(reservations,8);assert.equal(claims,8);assert.equal(isolatedReplayAttempts,1);assert.equal(calls+isolatedReplayAttempts,9);
  assert.deepEqual(receipts.flatMap(x=>x.names),['importDevices','listDevices','insertDevice','readHostDevices']);
  const q=await db('app'),[rows,tickets,guard]=await q([{sql:'SELECT id FROM ytmr_devices_v1 ORDER BY id',params:[]},{sql:'SELECT COUNT(*) AS n FROM ytmr_portable_writer_ticket_v1',params:[]},{sql:'SELECT phase,CAST(revision AS TEXT) AS revision FROM ytmr_portable_writer_guard_v1',params:[]}]);
  assert.deepEqual(rows.map(r=>r.id),['a'.repeat(16),'b'.repeat(16)]);assert.equal(tickets[0].n,0);assert.equal(guard[0].phase,'frozen');assert.equal(guard[0].revision,'12');
  const c=await db('control'),[state]=await c([{sql:'SELECT next,pending,predecessor FROM v3_fixture_group_state',params:[]}]);assert.deepEqual(state,[{next:8,pending:null,predecessor:prev}]);
 }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
