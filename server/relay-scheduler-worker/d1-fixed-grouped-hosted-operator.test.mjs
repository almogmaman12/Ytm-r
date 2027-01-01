import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalReviewAuthorization,verifyFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
import {makeFixedGroupedHostedReviewComment,verifyFixedGroupedHostedReview} from './d1-fixed-grouped-hosted-review.mjs';
import {discoverBlankFixedGroupedScope} from './d1-fixed-grouped-hosted-operator.mjs';
const h=x=>x.repeat(64),id=x=>x.repeat(32),u=x=>x.repeat(8)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(4)+'-'+x.repeat(12),sha=x=>createHash('sha256').update(x).digest('hex'),repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/d1-fixed-grouped-hosted-operator.yml@refs/heads/main',environment='isolated-d1-fixed-full-grouped-v1',NOW=1700000000000,now=()=>NOW,key='fictional-scoped-content-reader';
const generation=h('b'),workerName='ytmr-v3-test-'+generation.slice(0,20)+'-worker',account=id('1'),workerId=id('2');
const a={groupedHostedVersion:1,authorized:true,isolatedOnly:true,freeOnly:true,independentReviewVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,readScope:'Individual Workers Content Read-Only',blankWorkerVerified:true,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubRepository:repo,githubWorkflowRef:wf,githubEnvironmentName:environment,githubEnvironmentId:1,githubReviewerId:2,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubSha:'a'.repeat(40),githubAction:'discover-blank',expiresAt:NOW+60000,githubReviewExpiresAt:NOW+60000,githubReviewNonce:h('9'),namespace:h('a'),generation,account,accountDigest:sha(account),accountSubdomain:'synthetic',workerName,url:'https://'+workerName+'.synthetic.workers.dev/v3/isolated-d1-fixed-grouped',databaseIds:[u('1'),u('2'),u('3')],excludedDatabaseIds:[u('4')],inventoryDigest:h('5'),routeEvidenceDigest:h('6'),freePlanEvidenceDigest:h('7'),freshScopeEvidenceDigest:h('8'),quarantineCleanupEvidenceDigest:h('1')};
const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:a.githubSha,PHASE:a.githubAction,YTMR_GROUPED_APPROVAL_NONCE:a.githubReviewNonce,GITHUB_RUN_ID:'123'};
test('independently branded grouped discovery requires explicit blank bindings and stable exact active version; no provider write',async()=>{
 const staticAuthorization=canonicalReviewAuthorization(a),comment=makeFixedGroupedHostedReviewComment({staticAuthorization,env,now}),reviewFetch=async(url,init)=>{assert.equal(init.method,'GET');assert.equal(url,'https://api.github.com/repos/'+repo+'/actions/runs/123/approvals');return Response.json([{state:'approved',user:{id:2},environments:[{id:1,name:environment}],comment}]);};
 const args={staticAuthorization,env,token:'fictional-github-actions-token',fetchImpl:reviewFetch,now};
 await assert.rejects(verifyFixedFirstScopeReview(args));await assert.rejects(verifyFixedGroupedHostedReview({...args,env:{...env,YTMR_GROUPED_APPROVAL_NONCE:h('8')},fetchImpl:async()=>{throw Error('must not access network')}}));
 const approved=await verifyFixedGroupedHostedReview(args);
 await assert.rejects(discoverBlankFixedGroupedScope({approval:structuredClone(approved),readToken:key,fetchImpl:async()=>{throw Error('forged brand')},now}));
 for(const [fault,ok] of [[null,true],['missing',false],['bound',false],['latest',false],['changed',false]]){
  let calls=0,deploys=0;
  const fetchImpl=async(url,init)=>{calls++;assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+key);
   const path=url.slice(('https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/').length),w={id:workerId,name:workerName,subdomain:{url:'https://'+workerName+'.synthetic.workers.dev',enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}};
   let result;if(path==='workers/'+workerName||path==='workers/'+workerId)result=w;
   else if(path==='scripts/'+workerName+'/schedules')result={schedules:[]};
   else if(path==='scripts/'+workerName+'/deployments?page=1&per_page=1')result={deployments:[{id:fault==='changed'&&++deploys>1?u('8'):u('5'),versions:[{version_id:u('6'),percentage:100}]}]};
   else if(path==='workers/'+workerId+'/versions/'+u('6')||path==='workers/'+workerId+'/versions/latest')result={id:fault==='latest'&&path.endsWith('/latest')?u('7'):u('6')};
   else if(path==='scripts/'+workerName+'/settings')result=fault==='missing'?{}:{bindings:fault==='bound'?[{name:'not-blank',type:'plain_text'}]:[]};
   else throw Error('Unexpected provider endpoint');
   return Response.json({success:true,result});
  };
  const r=()=>discoverBlankFixedGroupedScope({approval:approved,readToken:key,fetchImpl,now});
  if(ok){const x=await r();assert.equal(x.verifiedBlankWorker,true);assert.equal(x.blankVersionId,u('6'));assert.equal(calls,10);}else await assert.rejects(r());
 }
});
