// Independent native review profile for full grouped D1 synthetic scope.
// Old first-group credentials/comments never confer this brand. No provider API.
import {createHash,timingSafeEqual} from 'node:crypto';
import {canonicalReviewAuthorization,nativeGitHubTokenHeaderSafe} from './d1-isolated-review-binding.mjs';
import {fullGroupedHostedPath} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
const REPO='almogmaman12/Ytm-r',WORKFLOW=REPO+'/.github/workflows/d1-fixed-grouped-hosted-operator.yml@refs/heads/main',ENV='isolated-d1-fixed-full-grouped-v1';
const sha=x=>createHash('sha256').update(x).digest('hex'),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64),id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>0,fail=()=>Error('Independent grouped native review unconfirmed'),must=x=>{if(x!==true)throw fail();};
const actions=new Set(['discover-blank','upload',...Array.from({length:5},(_,i)=>'segment-'+i)]);
const branded=new WeakSet(),freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
export const isVerifiedFixedGroupedHostedReview=a=>branded.has(a);
function scope(raw,env,now){
 must(typeof raw==='string'&&Buffer.byteLength(raw)>0&&Buffer.byteLength(raw)<=48*1024&&integer(now));
 let v,a;try{v=JSON.parse(raw);a=JSON.parse(v.authorizationJson);}catch{throw fail();}
 must(v?.format==='ytmr-native-review-authorization-v1'&&typeof v.authorizationJson==='string'&&JSON.stringify(a)===v.authorizationJson&&canonicalReviewAuthorization(a)===raw&&!Object.hasOwn(a,'githubRunId'));
 must(a?.groupedHostedVersion===1&&a.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.independentReviewVerified===true&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.workerScopedTokenVerified===true&&a.readScope==='Individual Workers Content Read-Only'&&a.githubEnvironmentRulesVerified===true&&a.githubAdminBypassDisabledVerified===true);
 must(a.githubRepository===REPO&&a.githubWorkflowRef===WORKFLOW&&a.githubEnvironmentName===ENV&&integer(a.githubEnvironmentId)&&integer(a.githubReviewerId)&&a.githubRunAttempt==='1'&&a.githubEventName==='workflow_dispatch'&&typeof a.githubSha==='string'&&/^[a-f0-9]{40}$/.test(a.githubSha)&&actions.has(a.githubAction)&&integer(a.expiresAt)&&a.expiresAt===a.githubReviewExpiresAt&&a.expiresAt>now&&a.expiresAt-now<=1800000);
 must(hex(a.githubReviewNonce)&&hex(a.namespace)&&hex(a.generation)&&new Set([a.githubReviewNonce,a.namespace,a.generation]).size===3&&id(a.account)&&a.accountDigest===sha(a.account)&&typeof a.accountSubdomain==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(a.accountSubdomain)&&a.workerName==='ytmr-v3-test-'+a.generation.slice(0,20)+'-worker'&&a.url==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'+fullGroupedHostedPath);
 must(Array.isArray(a.databaseIds)&&a.databaseIds.length===3&&new Set(a.databaseIds).size===3&&a.databaseIds.every(uuid)&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length>0&&new Set(a.excludedDatabaseIds).size===a.excludedDatabaseIds.length&&a.excludedDatabaseIds.every(uuid)&&a.databaseIds.every(x=>!a.excludedDatabaseIds.includes(x))&&hex(a.inventoryDigest)&&hex(a.routeEvidenceDigest)&&hex(a.freePlanEvidenceDigest)&&hex(a.freshScopeEvidenceDigest)&&hex(a.quarantineCleanupEvidenceDigest));
 const disc=a.githubAction==='discover-blank';
 if(disc){
  must(a.blankWorkerVerified===true&&!['githubCredentialNonce','workerId','artifactDigest','planDigest','sourceProofDigest','segmentIndex','editorScope','quotaPolicy'].some(k=>Object.hasOwn(a,k))&&!env.YTMR_GROUPED_CREDENTIAL_NONCE);
 }else{
  must(hex(a.githubCredentialNonce)&&hex(a.artifactDigest)&&hex(a.planDigest)&&hex(a.reviewDigest)&&hex(a.sourceProofDigest)&&hex(a.claimDigest)&&new Set([a.githubCredentialNonce,a.githubReviewNonce,a.namespace,a.generation,a.reviewDigest,a.sourceProofDigest,a.claimDigest]).size===7&&id(a.workerId)&&hex(a.setupDigest)&&hex(a.setupEvidenceDigest)&&a.setupVerified===true&&hex(a.preflightArchiveDigest)&&/^[1-9][0-9]{0,18}$/.test(a.preflightRunId)&&integer(a.startAt)&&integer(a.endAt)&&a.endAt>a.startAt&&a.endAt-a.startAt<=1800000&&a.expiresAt<=a.endAt&&env.YTMR_GROUPED_CREDENTIAL_NONCE===a.githubCredentialNonce);
  must(a.analyticsScope==='Account Analytics Read'&&a.analyticsScopeVerified===true&&!Object.hasOwn(a,'metadataScope')&&!Object.hasOwn(a,'metadataScopeVerified')&&[2,3].includes(a.quotaPolicy?.version)&&a.quotaPolicy.maxAttempts===31&&a.quotaPolicy.nativeUnitsPerAttempt===32);
  if(a.githubAction==='upload')must(a.editorScope==='Individual Workers Editor'&&a.editorScopedTokenVerified===true&&a.workerFreeScriptLimitVerified===true&&uuid(a.expectedBlankVersion)&&hex(a.expectedBlankDeploymentDigest)&&!Object.hasOwn(a,'segmentIndex')&&!Object.hasOwn(a,'predecessor'));
  else{
   const i=Number(a.githubAction.slice(8));must(a.segmentIndex===i&&hex(a.segmentDigest)&&hex(a.deploymentDigest)&&!Object.hasOwn(a,'editorScope')&&!Object.hasOwn(a,'expectedBlankVersion')&&!Object.hasOwn(a,'expectedBlankDeploymentDigest'));
   if(i===0)must(a.predecessor==='0'.repeat(64)&&!Object.hasOwn(a,'priorSegmentCompletion')&&a.uploadBudgetVerified===true&&hex(a.uploadBudgetReceiptDigest)&&hex(a.uploadBudgetArchiveDigest)&&integer(a.uploadBudgetArtifactId)&&/^[1-9][0-9]{0,18}$/.test(a.uploadBudgetRunId??'')&&a.uploadBudgetReceipt&&typeof a.uploadBudgetReceipt==='object');
   else must(hex(a.predecessor)&&a.priorSegmentCompletionVerified===true&&hex(a.priorSegmentReceiptDigest)&&/^[1-9][0-9]{0,18}$/.test(a.priorSegmentRunId??'')&&integer(a.priorSegmentArtifactId)&&hex(a.priorSegmentArchiveDigest)&&a.priorSegmentCompletion&&typeof a.priorSegmentCompletion==='object');
   if(i>=1)must(a.syntheticAuthorityReadbackVerified===true&&hex(a.activationEvidenceDigest)&&hex(a.activationDigest));
  }
 }
 must(env?.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===WORKFLOW&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===a.githubSha&&env.PHASE===a.githubAction&&env.YTMR_GROUPED_APPROVAL_NONCE===a.githubReviewNonce&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID??''));
 const payload={domain:'YTMR-D1-FULL-GROUPED-NATIVE-REVIEW-V1',documentDigest:sha(raw),repository:REPO,workflowRef:WORKFLOW,runId:env.GITHUB_RUN_ID,attempt:'1',event:'workflow_dispatch',ref:'refs/heads/main',sha:a.githubSha,phase:a.githubAction,environmentId:a.githubEnvironmentId,reviewerId:a.githubReviewerId,expiry:a.expiresAt};
 return {a,comment:'ytmr-fixed-full-grouped-v1:'+sha(JSON.stringify(payload))};
}
export function makeFixedGroupedHostedReviewComment({staticAuthorization,env,now=Date.now}={}){return scope(staticAuthorization,env,now()).comment;}
async function bounded(res){
 const reader=res?.body?.getReader();must(!!reader);let bytes=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;must(bytes<=128*1024);chunks.push(Buffer.from(value));}}
 catch{await reader.cancel().catch(()=>{});throw fail();}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function verifyFixedGroupedHostedReview({staticAuthorization,env,token,fetchImpl,now=Date.now}={}){
 try{
  must(nativeGitHubTokenHeaderSafe(token)&&typeof fetchImpl==='function');
  const {a,comment}=scope(staticAuthorization,env,now()),runId=env.GITHUB_RUN_ID;
  const res=await fetchImpl('https://api.github.com/repos/'+REPO+'/actions/runs/'+runId+'/approvals',{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'},signal:AbortSignal.timeout(10000)});
  must(res?.ok&&res.status===200&&!res.redirected);
  const r=await bounded(res);must(Array.isArray(r)&&r.length===1);const v=r[0];
  must(v?.state==='approved'&&v?.bypassed!==true&&v?.bypass!==true&&v?.admin_bypass!==true&&v?.user?.id===a.githubReviewerId&&Array.isArray(v.environments)&&v.environments.length===1&&v.environments[0]?.id===a.githubEnvironmentId&&v.environments[0]?.name===ENV&&typeof v.comment==='string'&&v.comment.length===comment.length&&/^ytmr-fixed-full-grouped-v1:[a-f0-9]{64}$/.test(v.comment)&&timingSafeEqual(Buffer.from(v.comment),Buffer.from(comment))&&now()<a.expiresAt);
  const out=freeze({...a,githubRunId:runId});branded.add(out);return out;
 }catch{throw fail();}
}
