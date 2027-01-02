import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalReviewAuthorization,makeFixedFirstReviewComment,verifyFixedFirstReview,verifyIsolatedGitHubReview} from './d1-isolated-review-binding.mjs';
import {prepareFirstHostedGroupArtifact} from './d1-fixed-hosted-first-bundle.mjs';
import {regenerateFixedFirstArtifact,readFixedFirstOperator,uploadFixedFirstOperator,fixedFirstDiagnostic} from './d1-fixed-hosted-first-operator.mjs';
import {firstHostedGroupPath} from '../cloud-d1-fixed-hosted-first-worker.mjs';
const h=x=>x.repeat(64),id=x=>x.repeat(32),u=x=>x.repeat(8)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const NOW=1700000000000,now=()=>NOW,account=id('1'),workerId=id('2'),DBS=[u('1'),u('2'),u('3')],excluded=[u('4')];
const readToken='fictional-read-token-for-tests',editorToken='fictional-editor-token-for-tests',gh='fictional-github-test-token';
const REPO='almogmaman12/Ytm-r',workflow=REPO+'/.github/workflows/d1-fixed-hosted-first-operator.yml@refs/heads/main',environment='isolated-d1-fixed-first-v2';
let artifact,base,env;
before(async()=>{
 artifact=await prepareFirstHostedGroupArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('c'),startAt:NOW-1000,endAt:NOW+600000});
 const p=artifact.plan,d=artifact.descriptor;
 base={fixedFirstVersion:2,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,readScope:'Individual Workers Content Read-Only',artifactDigest:artifact.artifactDigest,planDigest:p.planDigest,reviewDigest:p.reviewDigest,namespace:p.namespace,generation:p.generation,startAt:p.startAt,endAt:p.endAt,account,accountDigest:sha(account),workerId,workerName:d.worker,accountSubdomain:'isolated',url:'https://'+d.worker+'.isolated.workers.dev'+firstHostedGroupPath,databaseIds:DBS,excludedDatabaseIds:excluded,expiresAt:NOW+300000,githubReviewExpiresAt:NOW+300000,inventoryDigest:h('d'),routeEvidenceDigest:h('e'),freePlanEvidenceDigest:h('f'),setupEvidenceDigest:h('1'),setupVerified:true,setupDigest:d.setupDigest,actualProviderMetrics:true,githubRepository:REPO,githubWorkflowRef:workflow,githubEnvironmentName:environment,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('9'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:'verify',githubSha:'a'.repeat(40)};
 env={GITHUB_REPOSITORY:REPO,GITHUB_WORKFLOW_REF:workflow,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:base.githubSha,PHASE:'verify',GITHUB_RUN_ID:'123'};
});
async function approval(action='verify',extra={}){
 const raw={...base,...extra,githubAction:action},staticAuthorization=canonicalReviewAuthorization(raw),e={...env,PHASE:action},comment=makeFixedFirstReviewComment({staticAuthorization,env:e,now});
 return verifyFixedFirstReview({staticAuthorization,env:e,token:gh,now,fetchImpl:async(url,init)=>{
  assert.equal(url,'https://api.github.com/repos/'+REPO+'/actions/runs/123/approvals');assert.equal(init.method,'GET');
  return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:environment}],comment}]);
 }});
}
function mocked({blank=false,cron=false,wrongBinding=false,changed=false,denyVersion=false,loseUpload=false,oversizedMetadata=false,oversizedModules=false}={}){
 let installed=!blank,put=0,gets=0,events=[],versionReads=0,deployReads=0;
 const d=artifact.descriptor,p=artifact.plan;
 const worker=()=>({id:workerId,name:d.worker,subdomain:{url:base.url.slice(0,-firstHostedGroupPath.length),enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}});
 const deployment=()=>({deployments:[{id:installed?u('6'):u('5'),versions:[{version_id:installed?u('8'):u('7'),percentage:100}]}]});
 const version=(includeModules=false)=>({id:installed?u('8'):u('7'),main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],...(includeModules?{modules:[{name:'worker.mjs',content_type:'application/javascript+module',content_base64:Buffer.from(artifact.script).toString('base64')}]}:{}),bindings:installed?[
 ...Object.entries({D1_V3_ENABLED:'1',D1_V3_NAMESPACE:p.namespace,D1_V3_GENERATION:p.generation,D1_V3_AUDIENCE:d.worker,D1_V3_START_MS:String(p.startAt),D1_V3_END_MS:String(p.endAt),D1_V3_FIXED_GROUP_PLAN:wrongBinding?h('0'):p.planDigest}).map(([name,text])=>({name,type:'plain_text',text})),
 ...['D1_V3_APP_DB','D1_V3_CONTROL_DB','D1_V3_AUTHORITY_DB'].map((name,i)=>({name,type:'d1',database_id:DBS[i]})),{name:'D1_V3_HMAC_KEY',type:'secret_text'}]:[]});
 const fetchImpl=async(url,init)=>{
  const prefix='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/';assert(url.startsWith(prefix));const path=url.slice(prefix.length);events.push({method:init.method,path,token:init.headers.Authorization});
  if(init.method==='PUT'){
   put++;assert.equal(path,'scripts/'+d.worker);assert.equal(init.headers.Authorization,'Bearer '+editorToken);assert.equal(init.redirect,'error');
   const meta=JSON.parse(await init.body.get('metadata').text());assert.equal(meta.bindings.length,11);assert.equal(meta.bindings.find(x=>x.name==='D1_V3_FIXED_GROUP_PLAN').text,p.planDigest);assert.equal(meta.bindings.find(x=>x.name==='D1_V3_HMAC_KEY').text,h('5'));assert.equal(await init.body.get('worker.mjs').text(),artifact.script);
   if(loseUpload)throw Error('synthetic transport loss');installed=true;return Response.json({success:true,result:{}});
  }
  gets++;assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+readToken);assert.equal(init.redirect,'error');
  if(path==='workers/'+workerId)return Response.json({success:true,result:{...worker(),...(oversizedMetadata?{oversized:'x'.repeat(2*1024*1024)}:{})}});
  if(path==='scripts/'+d.worker+'/schedules')return Response.json({success:true,result:{schedules:cron?[{cron:'* * * * *'}]:[]}});
  if(path==='scripts/'+d.worker+'/deployments?page=1&per_page=1'){deployReads++;const r=deployment();if(changed&&deployReads>1)r.deployments[0].id=u('9');return Response.json({success:true,result:r});}
  if(path.startsWith('workers/'+workerId+'/versions/')){versionReads++;if(denyVersion)return new Response('private error body',{status:403});const includesModules=path.endsWith('?include=modules');return Response.json({success:true,result:{...version(includesModules),...(includesModules&&oversizedModules?{oversized:'x'.repeat(Math.max(2*1024*1024, 4*Math.ceil(Buffer.byteLength(artifact.script)/3)+64*1024))}:{})}});}
  throw Error('Unexpected API');
 };
 return {fetchImpl,metrics:()=>({put,gets,events,versionReads,deployReads})};
}
test('new native review binds fixed workflow, exact scope, run, action and one protected environment; old grant rejected',async()=>{
 const staticAuthorization=canonicalReviewAuthorization(base),comment=makeFixedFirstReviewComment({staticAuthorization,env,now});
 assert.match(comment,/^ytmr-fixed-first-v2:/);let calls=0;
 const fetchImpl=async(url,init)=>{calls++;assert.equal(url,'https://api.github.com/repos/'+REPO+'/actions/runs/123/approvals');assert.equal(init.method,'GET');return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:environment}],comment}]);};
 const a=await verifyFixedFirstReview({staticAuthorization,env,token:gh,fetchImpl,now});assert.equal(a.githubRunId,'123');assert.equal(calls,1);
 assert.equal((await regenerateFixedFirstArtifact(a,{now})).artifactDigest,artifact.artifactDigest);
 await assert.rejects(verifyFixedFirstReview({staticAuthorization,env:{...env,GITHUB_RUN_ATTEMPT:'2'},token:gh,fetchImpl,now}));
 await assert.rejects(verifyIsolatedGitHubReview({staticAuthorization,env,token:gh,fetchImpl,now}));
 await assert.rejects(verifyFixedFirstReview({staticAuthorization:canonicalReviewAuthorization({...base,githubAction:'phase-0'}),env:{...env,PHASE:'phase-0'},token:gh,fetchImpl,now}));
 assert.equal(calls,1);
});
test('exact live artifact readback with separate Content Read-Only token, new binding and actual zero Cron',async()=>{
 const m=mocked();const r=await readFixedFirstOperator({artifact,approval:await approval(),readToken,fetchImpl:m.fetchImpl,now});
 assert(r.verifiedWorkerArtifact);assert(r.noRoutesOrTriggersVerified);assert.equal(r.bundleDigest,artifact.descriptor.bundleDigest);assert.equal(m.metrics().put,0);assert.equal(m.metrics().gets,7);
});
test('wrong binding, Cron, changing deployment, denied version and old scope all fail without provider writes',async()=>{
 for(const opts of [{wrongBinding:true},{cron:true},{changed:true},{denyVersion:true}]){
  const m=mocked(opts);
  await assert.rejects(readFixedFirstOperator({artifact,approval:await approval(),readToken,fetchImpl:m.fetchImpl,now}),e=>{if(opts.denyVersion)assert.equal(fixedFirstDiagnostic(e),'version.http_403');return true;},JSON.stringify(opts));
  assert.equal(m.metrics().put,0);
 }
 const m=mocked();await assert.rejects(readFixedFirstOperator({artifact,approval:{...await approval(),fixedFirstVersion:1},readToken,fetchImpl:m.fetchImpl,now}));assert.equal(m.metrics().gets,0);
 const branded=await approval(),forged=structuredClone(branded);
 await assert.rejects(readFixedFirstOperator({artifact,approval:forged,readToken,fetchImpl:m.fetchImpl,now}));
 await assert.rejects(regenerateFixedFirstArtifact(forged,{now}));
 await assert.rejects(uploadFixedFirstOperator({artifact,approval:forged,readToken,editorToken,key:h('5'),fetchImpl:m.fetchImpl,claimUpload:async()=>true,now}));
 assert.equal(m.metrics().gets,0);assert.equal(m.metrics().put,0);
});
test('one exact blank-to-fixed upload, separate editor and reader, no retries when outcome lost',async()=>{
 for(const loseUpload of [false,true]){
  const m=mocked({blank:true,loseUpload});
  const blank=await readFixedFirstOperator({artifact,approval:await approval('inspect-blank'),readToken,fetchImpl:m.fetchImpl,now,blank:true});
  const uploadQuota={artifactDigest:artifact.artifactDigest,accountDigest:sha(account),databaseIds:DBS,actualProviderMetrics:true,observedAt:NOW,expiresAt:NOW+60000,remainingWorkerRequests:1000,remainingStorageBytes:100000000};
  const a=await approval('upload',{editorScope:'Individual Workers Editor',editorScopedTokenVerified:true,expectedBlankDeploymentDigest:blank.deploymentDigest,expectedBlankVersion:blank.versionId,uploadQuota,uploadQuotaDigest:digest(uploadQuota)});
  let claims=0;const args={artifact,approval:a,readToken,editorToken,key:h('5'),fetchImpl:m.fetchImpl,claimUpload:async()=>{claims++;return true},now};
  if(loseUpload)await assert.rejects(uploadFixedFirstOperator(args));else{const r=await uploadFixedFirstOperator(args);assert(r.verifiedWorkerArtifact);assert.equal(r.versionId,u('8'));}
  assert.equal(m.metrics().put,1);assert.equal(claims,1);
  assert(m.metrics().events.filter(x=>x.method==='GET').every(x=>x.token==='Bearer '+readToken));
 }
});
test('dashboard setup generator fixed exact three role SQL files, activation separate and required proof explicit',async()=>{
 const {makeFixedFirstDashboardFiles}=await import('./d1-fixed-hosted-first-operator.mjs');
 const out=await makeFixedFirstDashboardFiles({draft:{...base,isolationPreparedOnly:true,setupVerified:false}});
 assert.equal(out.productionEligible,false);assert.equal(out.authorizationGranted,false);assert.deepEqual(Object.keys(out.files),['app.sql','control.sql','authority.sql']);
 assert.equal(out.bindings.control.id,DBS[1]);assert(out.files['control.sql'].includes('v3_fixture_group_state'));
 assert.equal(out.activation.requiresIndependentlyConfirmedPhase2,true);assert(out.activation.file.includes('SELECT changes() AS changed;'));
 for(const [k,v] of Object.entries(out.files))assert.equal(out.fileDigests[k],sha(v));
});

test('upload quota freshness is checked after durable claim and long metadata read, before PUT; rollback refused',async()=>{
 for(const delta of [60001,-1]){
  const m=mocked({blank:true});
  const blank=await readFixedFirstOperator({artifact,approval:await approval('inspect-blank'),readToken,fetchImpl:m.fetchImpl,now,blank:true});
  const uploadQuota={artifactDigest:artifact.artifactDigest,accountDigest:sha(account),databaseIds:DBS,actualProviderMetrics:true,observedAt:NOW,expiresAt:NOW+180000,remainingWorkerRequests:1000,remainingStorageBytes:100000000};
  const a=await approval('upload',{editorScope:'Individual Workers Editor',editorScopedTokenVerified:true,expectedBlankDeploymentDigest:blank.deploymentDigest,expectedBlankVersion:blank.versionId,uploadQuota,uploadQuotaDigest:digest(uploadQuota)});
  let at=NOW,claims=0;
  await assert.rejects(uploadFixedFirstOperator({artifact,approval:a,readToken,editorToken,key:h('5'),fetchImpl:m.fetchImpl,claimUpload:async()=>{claims++;at=NOW+delta;return true},now:()=>at}));
  assert.equal(claims,1);assert.equal(m.metrics().put,0);
 }
});

test('only exact module GET may use the bounded base64 envelope; large metadata/module body stops without retry',async()=>{
 const a=await approval();
 for(const [options,stage,gets] of [[{oversizedMetadata:true},'worker.body',1],[{oversizedModules:true},'version.body',4]]){
  const m=mocked(options);await assert.rejects(readFixedFirstOperator({artifact,approval:a,readToken,fetchImpl:m.fetchImpl,now}),e=>fixedFirstDiagnostic(e)===stage);
  assert.equal(m.metrics().gets,gets);assert.equal(m.metrics().put,0);
 }
});
