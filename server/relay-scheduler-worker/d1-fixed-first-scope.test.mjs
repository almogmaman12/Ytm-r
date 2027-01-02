import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import portablePreferences from '../cloud-preference-document.js';
import hostPreferences from '../system-ops.js';
import {canonicalReviewAuthorization,makeFixedFirstScopeReviewComment,verifyFixedFirstScopeReview,verifyFixedFirstReview} from './d1-isolated-review-binding.mjs';
import {prepareFirstHostedGroupArtifact} from './d1-fixed-hosted-first-bundle.mjs';
import {regenerateFixedFirstScopeUploadArtifact,diagnoseBlankFixedFirstScope,discoverBlankFixedFirstScope,uploadFixedFirstScopeOperator,fixedFirstDiagnostic} from './d1-fixed-hosted-first-operator.mjs';
import {firstHostedGroupPath} from '../cloud-d1-fixed-hosted-first-worker.mjs';
const h=x=>x.repeat(64),id=x=>x.repeat(32),u=x=>x.repeat(8)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const NOW=1700000000000,now=()=>NOW,account=id('1'),workerId=id('2'),DBS=[u('1'),u('2'),u('3')],excluded=[u('4')];
const analyticsToken='fictional-account-analytics-token',metadataToken='fictional-d1-metadata-token';
const readToken='fictional-read-token-for-tests',editorToken='fictional-editor-token-for-tests',gh='fictional-github-test-token';
const REPO='almogmaman12/Ytm-r',workflow=REPO+'/.github/workflows/d1-fixed-first-scope-operator.yml@refs/heads/main',environment='isolated-d1-fixed-first-segments-v1';
let artifact,base,env;
before(async()=>{
 artifact=await prepareFirstHostedGroupArtifact({namespace:h('a'),generation:h('b'),reviewDigest:h('c'),startAt:NOW-1000,endAt:NOW+600000});
 const p=artifact.plan,d=artifact.descriptor;
 base={fixedFirstVersion:2,fixedFirstScopeVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,readScope:'Individual Workers Content Read-Only',artifactDigest:artifact.artifactDigest,planDigest:p.planDigest,reviewDigest:p.reviewDigest,namespace:p.namespace,generation:p.generation,startAt:p.startAt,endAt:p.endAt,account,accountDigest:sha(account),workerId,workerName:d.worker,accountSubdomain:'isolated',url:'https://'+d.worker+'.isolated.workers.dev'+firstHostedGroupPath,databaseIds:DBS,excludedDatabaseIds:excluded,expiresAt:NOW+300000,githubReviewExpiresAt:NOW+300000,inventoryDigest:h('d'),routeEvidenceDigest:h('e'),freePlanEvidenceDigest:h('f'),setupEvidenceDigest:h('1'),setupVerified:true,setupDigest:d.setupDigest,actualProviderMetrics:true,githubRepository:REPO,githubWorkflowRef:workflow,githubEnvironmentName:environment,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:h('9'),githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:'upload',githubSha:'a'.repeat(40)};
 env={GITHUB_REPOSITORY:REPO,GITHUB_WORKFLOW_REF:workflow,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:base.githubSha,PHASE:'upload',GITHUB_RUN_ID:'123'};
});
async function approval(action='upload',extra={}){
 const raw={...base,...extra,githubAction:action,...(action==='upload'?{githubCredentialNonce:h('8')}:{})};if(raw.quotaPolicy?.version===2){delete raw.metadataScope;delete raw.metadataScopeVerified;}
 if(action==='discover-blank'||action==='diagnose-blank')for(const k of ['workerId','planDigest','artifactDigest','quotaPolicy','expectedBlankVersion','expectedBlankDeploymentDigest'])delete raw[k];
 const staticAuthorization=canonicalReviewAuthorization(raw),e={...env,PHASE:action,YTMR_SCOPE_APPROVAL_NONCE:raw.githubReviewNonce,...(action==='upload'?{YTMR_D1_CREDENTIAL_NONCE:raw.githubCredentialNonce}:{})},comment=makeFixedFirstScopeReviewComment({staticAuthorization,env:e,now});
 return verifyFixedFirstScopeReview({staticAuthorization,env:e,token:gh,now,fetchImpl:async(url,init)=>{
  assert.equal(url,'https://api.github.com/repos/'+REPO+'/actions/runs/123/approvals');assert.equal(init.method,'GET');
  return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:environment}],comment}]);
 }});
}
function mocked({blank=false,cron=false,wrongBinding=false,changed=false,denyVersion=false,loseUpload=false,diagnosticShapeFailure=false,omitBindings=false,settingsMissing=false,settingsWrong=false,latestMismatch=false,envContradiction=false, oversizedDiscovery=false}={}){
 let installed=!blank,put=0,gets=0,events=[],versionReads=0,deployReads=0,quotaCalls=0;
 const d=artifact.descriptor,p=artifact.plan;
 const worker=()=>({id:workerId,name:d.worker,subdomain:{url:base.url.slice(0,-firstHostedGroupPath.length),enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},...(diagnosticShapeFailure?{}:{tail_consumers:[]}),references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}});
 const deployment=()=>({deployments:[{id:installed?u('6'):u('5'),versions:[{version_id:installed?u('8'):u('7'),percentage:100}]}]});
 const version=(includeModules=false)=>({id:installed?u('8'):u('7'),main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],...(includeModules?{modules:[{name:'worker.mjs',content_type:'application/javascript+module',content_base64:Buffer.from(artifact.script).toString('base64')}]}:{}),bindings:installed?[
 ...Object.entries({D1_V3_ENABLED:'1',D1_V3_NAMESPACE:p.namespace,D1_V3_GENERATION:p.generation,D1_V3_AUDIENCE:d.worker,D1_V3_START_MS:String(p.startAt),D1_V3_END_MS:String(p.endAt),D1_V3_FIXED_GROUP_PLAN:wrongBinding?h('0'):p.planDigest}).map(([name,text])=>({name,type:'plain_text',text})),
 ...['D1_V3_APP_DB','D1_V3_CONTROL_DB','D1_V3_AUTHORITY_DB'].map((name,i)=>({name,type:'d1',database_id:DBS[i]})),{name:'D1_V3_HMAC_KEY',type:'secret_text'}]:[]});
 const fetchImpl=async(url,init)=>{
  if(url==='https://api.cloudflare.com/client/v4/graphql'){quotaCalls++;assert.equal(init.headers.Authorization,'Bearer '+analyticsToken);const query=JSON.parse(init.body).query;return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:1000,rowsWritten:50}}],...(query.includes('d1StorageAdaptiveGroups')?{d1StorageAdaptiveGroups:[]}:{})}]}}});}
  if(url==='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database?page=1&per_page=100&fields=uuid,file_size'){quotaCalls++;assert.equal(init.headers.Authorization,'Bearer '+metadataToken);return Response.json({success:true,errors:[],result:[...DBS,...excluded].map(uuid=>({uuid,file_size:5000})),result_info:{page:1,count:4,total_count:4,per_page:100}});}
  const prefix='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/';assert(url.startsWith(prefix));const path=url.slice(prefix.length);events.push({method:init.method,path,token:init.headers.Authorization});
  if(init.method==='PUT'){
   put++;assert.equal(path,'scripts/'+d.worker);assert.equal(init.headers.Authorization,'Bearer '+editorToken);assert.equal(init.redirect,'error');
   const meta=JSON.parse(await init.body.get('metadata').text());assert.equal(meta.bindings.length,11);assert.equal(meta.bindings.find(x=>x.name==='D1_V3_FIXED_GROUP_PLAN').text,p.planDigest);assert.equal(meta.bindings.find(x=>x.name==='D1_V3_HMAC_KEY').text,h('5'));assert.equal(await init.body.get('worker.mjs').text(),artifact.script);
   if(loseUpload)throw Error('synthetic transport loss');installed=true;return Response.json({success:true,result:{}});
  }
  gets++;assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+readToken);assert.equal(init.redirect,'error');
  if(path==='workers/'+workerId||path==='workers/'+d.worker)return Response.json({success:true,result:{...worker(),...(oversizedDiscovery?{oversized:'x'.repeat(1024*1024)}:{})}});
  if(path==='scripts/'+d.worker+'/schedules')return Response.json({success:true,result:{schedules:cron?[{cron:'* * * * *'}]:[]}});
  if(path==='scripts/'+d.worker+'/deployments?page=1&per_page=1'){deployReads++;const r=deployment();if(changed&&deployReads>1)r.deployments[0].id=u('9');return Response.json({success:true,result:r});}
  if(path==='scripts/'+d.worker+'/settings'){
   const r=version();if(settingsWrong)r.bindings=[{name:'unexpected',type:'plain_text',text:'private'}];if(settingsMissing)delete r.bindings;
   return Response.json({success:true,result:r});
  }
  if(path.startsWith('workers/'+workerId+'/versions/')){versionReads++;if(denyVersion)return new Response('private error body',{status:403});const r=version(path.endsWith('?include=modules'));if(omitBindings)delete r.bindings;if(envContradiction)r.env={unexpected:{type:'plain_text',text:'private'}};if(latestMismatch&&path.endsWith('/latest'))r.id=u('9');return Response.json({success:true,result:r});}
  throw Error('Unexpected API');
 };
 return {fetchImpl,metrics:()=>({put,gets,events,versionReads,deployReads,quotaCalls})};
}
test('separately reviewed exact-name blank discovery returns full UUIDs, no artifact/worker-ID circularity, old review denied',async()=>{
 const a=await approval('discover-blank',{blankWorkerVerified:true}),m=mocked({blank:true});
 assert.equal(a.workerId,undefined);assert.equal(a.planDigest,undefined);
 const r=await discoverBlankFixedFirstScope({approval:a,readToken,fetchImpl:m.fetchImpl,now});
 assert.equal(r.workerId,workerId);assert.equal(r.blankVersionId,u('7'));assert.equal(r.blankDeploymentId,u('5'));assert.equal(m.metrics().put,0);assert.equal(m.metrics().gets,7);
 assert.equal(m.metrics().events[0].path,'workers/'+artifact.descriptor.worker);
 const raw={...a};delete raw.githubRunId;const staticAuthorization=canonicalReviewAuthorization(raw),e={...env,PHASE:'discover-blank',YTMR_SCOPE_APPROVAL_NONCE:raw.githubReviewNonce};
 await assert.rejects(verifyFixedFirstReview({staticAuthorization,env:e,token:gh,fetchImpl:async()=>{throw Error('should not fetch')},now}));
 const forged=structuredClone(a);await assert.rejects(discoverBlankFixedFirstScope({approval:forged,readToken,fetchImpl:m.fetchImpl,now}));assert.equal(m.metrics().gets,7);
});
test('exact dynamically quota checked upload, pre/post claim observations, separate scopes; lost PUT no retry',async()=>{
 for(const loseUpload of [false,true]){
  const m=mocked({blank:true,loseUpload,omitBindings:true}),disc=await approval('discover-blank',{blankWorkerVerified:true});
  const blank=await discoverBlankFixedFirstScope({approval:disc,readToken,fetchImpl:m.fetchImpl,now});
  const expectedBlankDeploymentDigest=digest({kind:'fixed-first-v2',worker:workerId,deployment:blank.blankDeploymentId,version:blank.blankVersionId,bundle:null,bindings:[],plan:artifact.plan.planDigest});
  const quotaPolicy={version:1,entitlement:'verified_workers_free',quality:'official_billing_observations_with_margin',maxAttempts:8,nativeUnitsPerAttempt:32,perAttempt:{RowsRead:10000,RowsWritten:100,StorageBytes:10000},setupAndActivationReserve:{RowsRead:10000,RowsWritten:100,StorageBytes:100000}};
  const a=await approval('upload',{editorScope:'Individual Workers Editor',editorScopedTokenVerified:true,workerFreeScriptLimitVerified:true,expectedBlankDeploymentDigest,expectedBlankVersion:blank.blankVersionId,analyticsScope:'Account Analytics Read',metadataScope:'D1 Metadata Read',analyticsScopeVerified:true,metadataScopeVerified:true,quotaPolicy});
  assert.equal((await regenerateFixedFirstScopeUploadArtifact(a,{now})).artifactDigest,artifact.artifactDigest);
  let claims=0;const args={artifact,approval:a,readToken,editorToken,analyticsToken,metadataToken,key:h('5'),fetchImpl:m.fetchImpl,claimUpload:async()=>{claims++;return true},now};
  if(loseUpload)await assert.rejects(uploadFixedFirstScopeOperator(args));else{const r=await uploadFixedFirstScopeOperator(args);assert(r.verifiedWorkerArtifact);assert.equal(r.versionId,u('8'));assert.match(r.quotaDigest,/^[a-f0-9]{64}$/);}
  assert.equal(m.metrics().quotaCalls,4);assert.equal(m.metrics().put,1);assert.equal(claims,1);
 }
});

test('actual scope upload supports only Analytics Read when metadata scope absent; incomplete analytics storage stays unknown under reviewed physical caps',async()=>{
 const m=mocked({blank:true}),disc=await approval('discover-blank',{blankWorkerVerified:true});
 const blank=await discoverBlankFixedFirstScope({approval:disc,readToken,fetchImpl:m.fetchImpl,now});
 const expectedBlankDeploymentDigest=digest({kind:'fixed-first-v2',worker:workerId,deployment:blank.blankDeploymentId,version:blank.blankVersionId,bundle:null,bindings:[],plan:artifact.plan.planDigest});
 const inventoryDigest=h('2'),proof={version:1,source:'independently_verified_dashboard',complete:true,soleProvisioningVerified:true,accountDigest:sha(account),inventoryDigest,inventoryObservationDigest:h('3'),storageObservationDigest:h('4'),soleProvisioningEvidenceDigest:h('5'),freeDatabaseCountLimit:10,freePerDatabaseBytes:500000000,freeAccountBytes:5000000000,databaseIds:[...DBS,...excluded],isolatedStorageUpperBounds:DBS.map(databaseId=>({databaseId,upperBytes:1000000})),observedAt:NOW-1000,expiresAt:NOW+300000};
 const quotaPolicy={version:2,entitlement:'verified_workers_free',quality:'official_billing_and_inventory_upper_bounds',maxAttempts:8,nativeUnitsPerAttempt:32,perAttempt:{RowsRead:10000,RowsWritten:100,StorageBytes:10000},setupAndActivationReserve:{RowsRead:10000,RowsWritten:100,StorageBytes:100000},inventoryProof:proof,inventoryProofDigest:digest(proof)};
 const a=await approval('upload',{inventoryDigest,editorScope:'Individual Workers Editor',editorScopedTokenVerified:true,workerFreeScriptLimitVerified:true,expectedBlankDeploymentDigest,expectedBlankVersion:blank.blankVersionId,analyticsScope:'Account Analytics Read',analyticsScopeVerified:true,quotaPolicy});
 const r=await uploadFixedFirstScopeOperator({artifact,approval:a,readToken,editorToken,analyticsToken,key:h('5'),fetchImpl:m.fetchImpl,claimUpload:async()=>true,now});
 assert(r.verifiedWorkerArtifact);assert.equal(m.metrics().put,1);assert.equal(m.metrics().quotaCalls,2);
});

test('separately approved read-only diagnostic reports closed shape booleans, never raw values or unverified disposable IDs',async()=>{
 for(const shapeFailure of [true,false]){
  const a=await approval('diagnose-blank',{blankWorkerVerified:true,diagnosticOnly:true}),m=mocked({blank:true,diagnosticShapeFailure:shapeFailure});
  const r=await diagnoseBlankFixedFirstScope({approval:a,readToken,fetchImpl:m.fetchImpl,now});
  assert.equal(r.diagnosticOnly,true);assert.equal(r.authorizationGranted,false);assert.equal(r.verifiedBlankWorker,!shapeFailure);
  assert.equal(r.checks.worker_by_name.shape.tailType,shapeFailure?'missing':'array');assert.equal(r.checks.worker_by_name.shape.tailEmpty,shapeFailure?null:true);
  assert.equal(r.checks.worker_by_name.shape.nameMatches,true);assert.equal(r.checks.worker_by_name.shape.urlMatches,true);
  const log=JSON.stringify(r);assert(!log.includes(readToken));assert(!log.includes(account));
  if(shapeFailure){assert(!r.verifiedDisposablePins);assert(!log.includes(workerId));}
  else assert.equal(r.verifiedDisposablePins.workerId,workerId);
  const n=m.metrics().gets;await assert.rejects(discoverBlankFixedFirstScope({approval:a,readToken,fetchImpl:m.fetchImpl,now}));assert.equal(m.metrics().gets,n);assert.equal(m.metrics().put,0);
 }
});

test('missing modern binding array requires explicit authoritative settings, same latest and active version, and no contradictory env',async()=>{
 const disc=await approval('discover-blank',{blankWorkerVerified:true}),diag=await approval('diagnose-blank',{blankWorkerVerified:true,diagnosticOnly:true});
 for(const [options,ok] of [[{},true],[{settingsMissing:true},false],[{settingsWrong:true},false],[{latestMismatch:true},false],[{envContradiction:true},false],[{changed:true},false]]){
  const m=mocked({blank:true,omitBindings:true,...options});
  const args={approval:disc,readToken,fetchImpl:m.fetchImpl,now};
  if(ok){const r=await discoverBlankFixedFirstScope(args);assert.equal(r.blankVersionId,u('7'));assert.equal(m.metrics().gets,10);}
  else await assert.rejects(discoverBlankFixedFirstScope(args));
  const d=mocked({blank:true,omitBindings:true,...options});const report=await diagnoseBlankFixedFirstScope({approval:diag,readToken,fetchImpl:d.fetchImpl,now});
  assert.equal(report.verifiedBlankWorker,ok);assert.equal(!!report.verifiedDisposablePins,ok);assert(!JSON.stringify(report).includes('private'));
  assert.equal(m.metrics().put,0);assert.equal(d.metrics().put,0);
 }
});

test('blank metadata read remains strictly bounded at 1MiB; oversized response stops after one GET',async()=>{
 const m=mocked({blank:true,oversizedDiscovery:true}),a=await approval('discover-blank',{blankWorkerVerified:true});
 await assert.rejects(discoverBlankFixedFirstScope({approval:a,readToken,fetchImpl:m.fetchImpl,now}));
 assert.equal(m.metrics().gets,1);assert.equal(m.metrics().put,0);
});

test('isolated source includes only the shared lossless preference parser, never host routing or services',()=>{
 assert.equal(portablePreferences.preferenceDocument,hostPreferences.preferenceDocument);
 const d=portablePreferences.preferenceDocument('{"cloud":{"future":9007199254740993},"readAt":1700000000000,"future":1.234567890123456789}');
 assert.equal(d.fields.get('readAt'),'1700000000000');
 assert.equal(d.fields.get('future'),'1.234567890123456789');
 assert.equal(d.cloud.get('future'),'9007199254740993');
 assert.throws(()=>portablePreferences.preferenceDocument('{"cloud":{"future":1,"future":2}}'));
 assert.throws(()=>portablePreferences.preferenceDocument('{"cloud":[]}'));
 assert(artifact.script.includes('// ../cloud-preference-document.js'));
 for(const forbidden of ['system-ops.js','cloud-router.js','cloud-postgres.js','cloud-native-alert-receipt.js','ai-shares.js'])assert(!artifact.script.includes('// ../'+forbidden),forbidden);
 // Exact code may be large, but metadata-only readbacks never carry it. The
 // original 2MiB code-readback envelope remains ample for this reviewed artifact.
 assert(Buffer.byteLength(JSON.stringify({result:{modules:[{content_base64:Buffer.from(artifact.script).toString('base64')}]}}))<2*1024*1024);
});
