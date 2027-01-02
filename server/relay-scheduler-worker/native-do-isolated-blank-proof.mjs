// Read-only protected proof of the exact disposable Worker's original bytes.
// No Editor, upload, deployment, provider runtime request or token creation.
import {createHash,createCipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {readBlankWorkerSource} from './native-blank-source-readback.mjs';
import {canonical} from './native-do-isolated-qualification-plan.mjs';
// Retired exact disposable c target after verified cleanup; a new exact approved pin and signed source change is required.
export const blankTargetEnabled=false;
export const blankTargetDigest='a84f0e9c8a820d971dd7dcdf64d79acf4f25ec64b3fe23031eebd0e488d46717';
export const blankWorkflow='.github/workflows/native-do-isolated-blank-proof.yml',blankEnvironment='isolated-native-do-provisioning';
const repo='almogmaman12/Ytm-r',gh='https://api.github.com/repos/'+repo+'/';
const sha=v=>createHash('sha256').update(v).digest('hex'),hex=(v,n=64)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v)&&v!=='0'.repeat(n),positive=v=>Number.isSafeInteger(v)&&v>0;
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v),runId=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v),exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n)),empty=x=>Array.isArray(x)&&x.length===0;
const token=v=>typeof v==='string'&&/^[\x21-\x7e]{20,8192}$/.test(v),must=v=>{if(v!==true)throw Error('Isolated blank source proof unconfirmed');};
const targetFields=['account','workerName','accountSubdomain','blankVersion','functionalEnvironmentId','reviewerId'];
const flags=['isolatedOnly','freePlanVerified','scopedTokenVerified','soleWriterVerified','environmentRulesVerified','adminBypassDisabledVerified','cleanupPlanApproved'];
const fields=['format','sourceSha','target','scope','readerTokenDigest','wrapKeyDigest','readerIssuedAt','readerExpiresAt','issuedAt','expiresAt','reviewNonce','environmentId','trafficEvidence',...flags];
export function validateBlankProofPlan(raw,env,now=Date.now()){
 must(blankTargetEnabled===true);must(typeof raw==='string'&&Buffer.byteLength(raw)<=16384&&positive(now));const p=JSON.parse(raw),digest=sha(raw),target=p.target;
 must(exact(p,fields)&&raw===canonical(p)&&p.format==='ytmr-native-do-isolated-blank-proof-v2'&&p.scope==='Individual Workers Content Read-Only'&&flags.every(k=>p[k]===true)&&hex(p.sourceSha,40)&&hex(p.readerTokenDigest)&&hex(p.wrapKeyDigest)&&hex(p.reviewNonce)&&positive(p.environmentId));
 must(exact(target,targetFields)&&sha(canonical(target))===blankTargetDigest&&hex(target.account,32)&&/^ytmr-do-qualification-[a-z0-9][a-z0-9-]{0,32}$/.test(target.workerName)&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(target.accountSubdomain)&&uuid(target.blankVersion)&&positive(target.functionalEnvironmentId)&&positive(target.reviewerId)&&p.environmentId!==target.functionalEnvironmentId);
 must([p.issuedAt,p.expiresAt,p.readerIssuedAt,p.readerExpiresAt].every(positive)&&p.readerIssuedAt<=p.issuedAt&&p.issuedAt<=now&&p.expiresAt-now>=60000&&p.readerExpiresAt>=p.expiresAt&&p.readerExpiresAt-p.readerIssuedAt<=1200000&&p.expiresAt-p.issuedAt<=1200000);
 const traffic=p.trafficEvidence;must(exact(traffic,['observedAt','invocations','receiptDigest'])&&positive(traffic.observedAt)&&traffic.observedAt<=p.issuedAt&&now-traffic.observedAt<=15*60000&&traffic.invocations===0&&hex(traffic.receiptDigest));
 must(traffic.receiptDigest===sha(canonical({domain:'YTM-NATIVE-DO-BLANK-TRAFFIC-EVIDENCE-V1',targetDigest:blankTargetDigest,versionId:target.blankVersion,observedAt:traffic.observedAt,invocations:0})));
 must(env?.GITHUB_REPOSITORY===repo&&env.GITHUB_WORKFLOW_REF===repo+'/'+blankWorkflow+'@refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===p.sourceSha&&env.EXPECTED_SOURCE_SHA===p.sourceSha&&env.EXPECTED_PLAN_DIGEST===digest&&env.GITHUB_ACTOR==='github-actions[bot]'&&env.GITHUB_TRIGGERING_ACTOR==='github-actions[bot]'&&runId(env.GITHUB_RUN_ID));
 const review='ytmr-native-do-blank-proof-v2:'+sha(canonical({domain:'YTM-NATIVE-DO-BLANK-PROOF-REVIEW-V2',planDigest:digest,repo,workflow:blankWorkflow,environment:blankEnvironment,run:env.GITHUB_RUN_ID,attempt:'1',sha:p.sourceSha,environmentId:p.environmentId,reviewerId:target.reviewerId,expiry:p.expiresAt,targetDigest:blankTargetDigest}));
 return {p,digest,review,target};
}
async function boundedBytes(r,cap){const reader=r.body?.getReader();must(!!reader);let n=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=cap);chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}return Buffer.concat(chunks);}
async function boundedJSON(r,cap){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBytes(r,cap)));}
export function blankProofAAD(sourceSha,planDigest,run,versionId){return {domain:'YTM-NATIVE-DO-BLANK-PROOF-ENVELOPE-V2',sourceSha,planDigest,runId:run,targetDigest:blankTargetDigest,versionId};}
export async function proveIsolatedBlankSource({staticPlan,env,githubToken,readerToken,wrapKey,fetchImpl,now=Date.now}={}){
 const state={providerGets:0,stage:'plan'};try{
 const {p,digest,review,target}=validateBlankProofPlan(staticPlan,env,now());must(typeof fetchImpl==='function'&&token(githubToken)&&token(readerToken)&&githubToken!==readerToken&&sha(readerToken)===p.readerTokenDigest&&hex(wrapKey)&&sha(wrapKey)===p.wrapKeyDigest);
 let last=now();const clock=()=>{const at=now();must(positive(at)&&at>=last&&at<p.expiresAt&&at<p.readerExpiresAt);last=at;return at;};
 async function get(url,credential,cap,raw=false){
  const at=clock(),provider=!url.startsWith(gh);let r;
  const fail=(kind,value)=>{if(provider){const status=r?.status,code=value?.errors?.[0]?.code;state.providerFailure={kind,httpStatus:Number.isSafeInteger(status)&&status>=100&&status<=599?status:null,cloudflareCode:Number.isSafeInteger(code)&&code>0&&code<=999999?code:null};}};
  try{r=await fetchImpl(url,{method:'GET',headers:{Authorization:'Bearer '+credential,Accept:raw?'multipart/form-data, application/javascript+module':'application/json',...(provider?{}:{'X-GitHub-Api-Version':'2026-03-10'})},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(8000,p.expiresAt-at))});}catch(e){fail('transport');throw e;}
  if(r?.status!==200||r.redirected===true||(r.url&&r.url!==url)){let value;if(provider&&r?.redirected!==true&&(!r?.url||r.url===url)){try{value=await boundedJSON(r,16*1024);}catch{}}fail('http',value);must(false);}
  try{const value=raw?{bytes:await boundedBytes(r,cap),contentType:r.headers.get('content-type')}:await boundedJSON(r,cap);if(provider&&!raw&&(value?.success!==true||(Object.hasOwn(value,'errors')&&!empty(value.errors)))){fail('api',value);must(false);}clock();return value;}catch(e){if(!state.providerFailure)fail('response_shape');throw e;}
 }
 const github=path=>get(gh+path,githubToken,512*1024),cf='https://api.cloudflare.com/client/v4/accounts/'+target.account+'/workers/';
 const cloud=async(path,cap=256*1024)=>{must(++state.providerGets<=10);const r=await get(cf+path,readerToken,cap);if(!r?.result){state.providerFailure={kind:'missing_result',httpStatus:200,cloudflareCode:null};must(false);}return r.result;};
 const rawGet=async(path,cap)=>{must(path==='scripts/'+target.workerName&&++state.providerGets<=10);return get(cf+path,readerToken,cap,true);};
 state.stage='native_review';const a=await github('actions/runs/'+env.GITHUB_RUN_ID+'/approvals');must(Array.isArray(a)&&a.length===1);const approval=a[0];must(approval?.state==='approved'&&approval.bypass!==true&&approval.bypassed!==true&&approval.admin_bypass!==true&&approval.user?.id===target.reviewerId&&approval.environments?.length===1&&approval.environments[0]?.id===p.environmentId&&approval.environments[0]?.name===blankEnvironment&&typeof approval.comment==='string'&&approval.comment.length===review.length&&timingSafeEqual(Buffer.from(approval.comment),Buffer.from(review)));
 const main=async()=>{const m=await github('git/ref/heads/main');must(m?.ref==='refs/heads/main'&&m.object?.type==='commit'&&m.object.sha===p.sourceSha);};await main();const c=await github('commits/'+p.sourceSha);must(c?.sha===p.sourceSha&&c.commit?.verification?.verified===true&&c.commit.verification.reason==='valid');
 state.stage='blank_worker_metadata';const w=await cloud('workers/'+target.workerName),id=w.id,origin='https://'+target.workerName+'.'+target.accountSubdomain+'.workers.dev';must(hex(id,32)&&id!==target.account&&w.name===target.workerName&&w.subdomain?.url===origin&&w.subdomain.enabled===true&&empty(w.tail_consumers)&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>empty(w.references?.[k])));
 state.stage='blank_deployment';const d=await cloud('scripts/'+target.workerName+'/deployments?page=1&per_page=1');must(Array.isArray(d.deployments)&&d.deployments.length===1);const active=d.deployments[0];must(uuid(active.id)&&Array.isArray(active.versions)&&active.versions.length===1&&active.versions[0].version_id===target.blankVersion&&active.versions[0].percentage===100);
 const m=await readBlankWorkerSource({workerId:id,workerName:target.workerName,versionId:target.blankVersion,deploymentId:active.id,get:cloud,rawGet,mark:stage=>{state.stage=stage;}});
 state.sourceMethod=m.method;state.stage='blank_schedules';must(empty((await cloud('scripts/'+target.workerName+'/schedules')).schedules));state.stage='native_main_recheck';await main();const observedAt=clock();
 return {status:'blank_source_readback_review_pending',state,source:{name:m.name,bytes:m.bytes.length,sha256:sha(m.bytes),contentBase64:m.bytes.toString('base64'),observedAt,workerId:id,versionId:target.blankVersion,deploymentId:active.id},planDigest:digest,productionEligible:false};
 }catch{if(!state.providerFailure&&state.stage.startsWith('blank_'))state.providerFailure={kind:'exact_shape',httpStatus:200,cloudflareCode:null};return {status:'blank_source_unconfirmed',state,productionEligible:false};}
}
export function sealBlankProof({report,wrapKey,staticPlan,env}={}){
 const p=JSON.parse(staticPlan),digest=sha(staticPlan);must(hex(wrapKey)&&sha(wrapKey)===p.wrapKeyDigest&&digest===env.EXPECTED_PLAN_DIGEST&&env.GITHUB_SHA===p.sourceSha&&runId(env.GITHUB_RUN_ID));
 const aad=blankProofAAD(p.sourceSha,digest,env.GITHUB_RUN_ID,p.target.blankVersion),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(wrapKey,'hex'),iv);cipher.setAAD(Buffer.from(canonical(aad)));const ciphertext=Buffer.concat([cipher.update(canonical(report),'utf8'),cipher.final()]);return canonical({aad,iv:iv.toString('base64'),ciphertext:ciphertext.toString('base64'),tag:cipher.getAuthTag().toString('base64')});
}
