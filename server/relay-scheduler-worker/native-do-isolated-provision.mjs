// One-use isolated Cloudflare editor operator. Never accepts a configurable
// account, Worker, endpoint, migration class, operation or production key.
import {createHash, timingSafeEqual, createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {canonical,buildQualificationArtifact,validateHostedQualificationPlan,validateQualificationRateKeyProof,deploymentRules,bounds} from './native-do-isolated-qualification-plan.mjs';
import {readBlankWorkerSource} from './native-blank-source-readback.mjs';
import {blankTargetEnabled,blankTargetDigest,blankWorkflow,blankEnvironment,blankProofAAD,validateBlankProofPlan} from './native-do-isolated-blank-proof.mjs';
import {qualificationRateKeyProof} from './native-do-isolated-qualification-worker.mjs';
import {buildSyntheticQualification,qualificationRateIds,verifyQualificationVersion,publicBindingsCommitment} from './native-do-isolated-hosted-functional.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex'),hex=(v,n=64)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v)&&v!=='0'.repeat(n);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n)),empty=x=>Array.isArray(x)&&x.length===0,positive=x=>Number.isSafeInteger(x)&&x>0;
const must=x=>{if(x!==true)throw Error('Isolated DO provisioning not confirmed');};
const REPO='almogmaman12/Ytm-r',PATH='.github/workflows/native-do-isolated-provision.yml',ENV='isolated-native-do-provisioning',FUNCTIONAL='.github/workflows/native-do-isolated-hosted-functional.yml';
export const isolatedTargetDigest='470b6a8619d1d6566fa5f862bb4f4219aaa38188456a6cb5673562294716df07';
const targetFields=['account','workerName','accountSubdomain','blankVersion','functionalEnvironmentId','reviewerId'];
function validatedTarget(x){
 must(blankTargetEnabled===true);must(exact(x,targetFields)&&sha(canonical(x))===isolatedTargetDigest&&hex(x.account,32)&&/^ytmr-do-qualification-[a-z0-9][a-z0-9-]{0,32}$/.test(x.workerName)&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(x.accountSubdomain)&&uuid(x.blankVersion)&&positive(x.functionalEnvironmentId)&&positive(x.reviewerId));return x;
}
const gh='https://api.github.com/repos/'+REPO+'/';
const secretNames=['QUAL_TOKEN','QUAL_RATE_ROOT','NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'];
const fixedKeyNames=['authorityPrivate','floorPrivate','appPrivate','journalKey',...secretNames];
const flags=['isolatedOnly','syntheticOnly','freePlanVerified','scopedTokenVerified','zeroApplicationDatabaseBindingsVerified','noProductionCredentialsVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','soleWriterVerified','cleanupPlanApproved'];
const quotaFields=['remainingWorkerRequests','remainingDoRequests','remainingDoReadRows','remainingDoWriteRows','remainingStorageBytes','remainingDurationMs','periodResetAt','observedAt','receiptDigest'];
const fields=['format','sourceSha','artifactDigest','qualificationId','target','blankSource','currentTrafficEvidence','keysDigest','wrapKeyDigest','editorTokenDigest','readerTokenDigest','editorIssuedAt','readerIssuedAt','editorExpiresAt','readerExpiresAt','issuedAt','expiresAt','quota','reviewNonce','environmentId','scope','rateKeyProof',...flags];
const token=v=>typeof v==='string'&&/^[\x21-\x7e]{20,8192}$/.test(v);
function checkQuota(q,now,expiry){
 must(exact(q,quotaFields)&&hex(q.receiptDigest)&&positive(q.observedAt)&&q.observedAt<=now&&now-q.observedAt<=15*60000&&positive(q.periodResetAt)&&q.periodResetAt>expiry);
 must(q.remainingWorkerRequests>=bounds.maxWorkerRequests*2&&q.remainingDoRequests>=bounds.maxWorkerRequests*2&&q.remainingDoReadRows>=bounds.maxAuthorityReservedReads*2&&q.remainingDoWriteRows>=bounds.maxAuthorityReservedWrites*2&&q.remainingStorageBytes>=bounds.maxStorageBytes*2&&q.remainingDurationMs>=bounds.maxDoActiveDurationMs*2&&quotaFields.slice(0,6).every(k=>positive(q[k])));
}
// Current zero-traffic evidence is a new authenticated owner-dashboard
// observation, locked by exact canonical plan and native separate review.
// It never substitutes for the prior sealed source proof or live settings.
function checkCurrentTraffic(p,target,now){
 const q=p.currentTrafficEvidence,b=p.blankSource;
 must(exact(q,['observedAt','invocations','receiptDigest'])&&positive(q.observedAt)&&q.observedAt>b.observedAt&&q.observedAt<=p.issuedAt&&q.observedAt<=now&&now-q.observedAt<=15*60000&&q.invocations===0&&hex(q.receiptDigest));
 must(q.receiptDigest===sha(canonical({domain:'YTM-NATIVE-DO-CURRENT-BLANK-TRAFFIC-EVIDENCE-V1',targetDigest:isolatedTargetDigest,workerId:b.workerId,versionId:target.blankVersion,deploymentId:b.deploymentId,sourceSha256:b.sha256,observedAt:q.observedAt,invocations:0})));
}
export function validateProvisionPlan(raw,env,now=Date.now()){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<16384&&positive(now));const p=JSON.parse(raw),digest=sha(raw),target=validatedTarget(p.target);
 must(exact(p,fields)&&raw===canonical(p)&&p.format==='ytmr-native-do-isolated-provision-v5'&&p.scope==='Individual Workers Editor and Content Read-Only'&&flags.every(k=>p[k]===true)&&hex(p.sourceSha,40)&&hex(p.artifactDigest)&&hex(p.qualificationId)&&hex(p.keysDigest)&&hex(p.wrapKeyDigest)&&hex(p.editorTokenDigest)&&hex(p.readerTokenDigest)&&p.editorTokenDigest!==p.readerTokenDigest&&hex(p.reviewNonce)&&positive(p.environmentId)&&p.environmentId!==target.functionalEnvironmentId);
 must(positive(p.issuedAt)&&positive(p.expiresAt)&&p.issuedAt<=now&&p.expiresAt-now>=300000&&p.expiresAt-p.issuedAt<=bounds.maxWindowMs);
 for(const [i,e] of [[p.editorIssuedAt,p.editorExpiresAt],[p.readerIssuedAt,p.readerExpiresAt]])must(positive(i)&&positive(e)&&i<=p.issuedAt&&e>=p.expiresAt&&e-i<=bounds.maxWindowMs);
 const blank=p.blankSource;must(blankTargetDigest===isolatedTargetDigest&&exact(blank,['name','bytes','sha256','observedAt','evidenceDigest','readerRunId','readerPlan','artifactId','artifactDigest','receiptDigest','workerId','deploymentId'])&&hex(blank.workerId,32)&&blank.workerId!==target.account&&uuid(blank.deploymentId)&&typeof blank.name==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(blank.name)&&blank.name.split('/').every(part=>part!=='.'&&part!=='..'&&part!=='')&&positive(blank.bytes)&&blank.bytes<=64*1024&&hex(blank.sha256)&&positive(blank.observedAt)&&blank.observedAt<=p.issuedAt&&now-blank.observedAt<=15*60000&&hex(blank.evidenceDigest)&&typeof blank.readerRunId==='string'&&/^[1-9][0-9]{0,18}$/.test(blank.readerRunId)&&typeof blank.readerPlan==='string'&&positive(blank.artifactId)&&hex(blank.artifactDigest)&&hex(blank.receiptDigest));
 const readerEnv={...env,GITHUB_WORKFLOW_REF:REPO+'/'+blankWorkflow+'@refs/heads/main',GITHUB_RUN_ID:blank.readerRunId,EXPECTED_PLAN_DIGEST:sha(blank.readerPlan)};
 // Prior Reader is historical evidence, validated at its actual authenticated observation, not at the later setup clock. The scoped token itself and current evidence still have live deadlines.
 const reader=validateBlankProofPlan(blank.readerPlan,readerEnv,blank.observedAt);must(reader.p.sourceSha===p.sourceSha&&isDeepStrictEqual(reader.target,target)&&reader.p.environmentId===p.environmentId&&reader.p.readerTokenDigest===p.readerTokenDigest&&reader.p.readerIssuedAt===p.readerIssuedAt&&reader.p.readerExpiresAt===p.readerExpiresAt&&reader.p.expiresAt>=p.expiresAt&&blank.observedAt>=reader.p.issuedAt&&p.editorIssuedAt>blank.observedAt&&p.readerExpiresAt-p.editorIssuedAt>=600000&&reader.p.wrapKeyDigest!==p.wrapKeyDigest);
 // Exact source evidence is reviewed independently after decrypting the
 // prior Reader-only job's artifact. The setup verifies GitHub provenance
 // and receipt bytes, then repeats actual immutable source hash validation.
 must(blank.evidenceDigest===sha(canonical({domain:'YTM-NATIVE-DO-BLANK-SOURCE-EVIDENCE-V2',targetDigest:isolatedTargetDigest,versionId:target.blankVersion,name:blank.name,bytes:blank.bytes,sha256:blank.sha256,observedAt:blank.observedAt,readerRunId:blank.readerRunId,readerPlanDigest:reader.digest,artifactId:blank.artifactId,artifactDigest:blank.artifactDigest,receiptDigest:blank.receiptDigest,workerId:blank.workerId,deploymentId:blank.deploymentId})));
 checkCurrentTraffic(p,target,now);validateQualificationRateKeyProof(p.rateKeyProof,p.qualificationId,false);checkQuota(p.quota,now,p.expiresAt);
 must(env?.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===REPO+'/'+PATH+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===p.sourceSha&&env.EXPECTED_SOURCE_SHA===p.sourceSha&&env.EXPECTED_PLAN_DIGEST===digest&&env.GITHUB_ACTOR==='github-actions[bot]'&&env.GITHUB_TRIGGERING_ACTOR==='github-actions[bot]'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID||''));
 const review='ytmr-native-do-provision-v1:'+sha(canonical({domain:'YTM-NATIVE-DO-PROVISION-REVIEW-V1',planDigest:digest,repo:REPO,workflow:PATH,environment:ENV,run:env.GITHUB_RUN_ID,attempt:'1',sha:p.sourceSha,environmentId:p.environmentId,reviewerId:target.reviewerId,expiry:p.expiresAt,targetDigest:isolatedTargetDigest}));
 return {p,digest,review,target,reader};
}
async function responseBytes(r,cap){
 const reader=r.body?.getReader();must(!!reader);let n=0;const out=[];try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=cap);out.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return Buffer.concat(out);
}
async function responseJSON(r,cap){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await responseBytes(r,cap)));}
async function verifyNativeSetupReview({p,target,review,env,github}){
 // Native review + branch identity proof precede even provider metadata.
 const approvals=await github('actions/runs/'+env.GITHUB_RUN_ID+'/approvals');must(Array.isArray(approvals)&&approvals.length===1);const a=approvals[0];
 must(a?.state==='approved'&&a.bypass!==true&&a.bypassed!==true&&a.admin_bypass!==true&&a.user?.id===target.reviewerId&&a.environments?.length===1&&a.environments[0]?.id===p.environmentId&&a.environments[0]?.name===ENV&&typeof a.comment==='string'&&a.comment.length===review.length&&timingSafeEqual(Buffer.from(a.comment),Buffer.from(review)));
 async function proveMain(){const m=await github('git/ref/heads/main');must(m?.ref==='refs/heads/main'&&m.object?.type==='commit'&&m.object.sha===p.sourceSha);}
 // Git Data returns the signed commit object without the per-file patch
 // payload of the REST commit-diff endpoint. Both preflight and full setup
 // use the same exact SHA/signature gate under their existing response caps.
 await proveMain();const c=await github('git/commits/'+p.sourceSha);must(c?.sha===p.sourceSha&&c.verification?.verified===true&&c.verification.reason==='valid');
 return proveMain;
}
// GitHub timestamps are seconds precision. The authenticated receipt has
// milliseconds; permit only the same or preceding API timestamp second.
const githubTime=x=>{must(typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(x));const t=Date.parse(x);must(positive(t)&&new Date(t).toISOString()===x.replace('Z','.000Z'));return t;};
function verifyPriorReceipt({p,target,reader,blankReceipt,priorBlankWrapKey}){
 const b=p.blankSource;must(hex(priorBlankWrapKey)&&timingSafeEqual(Buffer.from(sha(priorBlankWrapKey),'hex'),Buffer.from(reader.p.wrapKeyDigest,'hex'))&&!timingSafeEqual(Buffer.from(reader.p.wrapKeyDigest,'hex'),Buffer.from(p.wrapKeyDigest,'hex')));
 must(typeof blankReceipt==='string'&&Buffer.byteLength(blankReceipt)<=256*1024&&sha(blankReceipt)===b.receiptDigest);const envelope=JSON.parse(blankReceipt);
 must(blankReceipt===canonical(envelope)&&exact(envelope,['aad','iv','ciphertext','tag'])&&isDeepStrictEqual(envelope.aad,blankProofAAD(p.sourceSha,reader.digest,b.readerRunId,target.blankVersion)));
 for(const [value,bytes] of [[envelope.iv,12],[envelope.tag,16]])must(typeof value==='string'&&Buffer.from(value,'base64').length===bytes&&Buffer.from(value,'base64').toString('base64')===value);
 must(typeof envelope.ciphertext==='string'&&envelope.ciphertext.length>0&&Buffer.from(envelope.ciphertext,'base64').toString('base64')===envelope.ciphertext);
 const decipher=createDecipheriv('aes-256-gcm',Buffer.from(priorBlankWrapKey,'hex'),Buffer.from(envelope.iv,'base64'));decipher.setAAD(Buffer.from(canonical(envelope.aad)));decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
 const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()])),report=JSON.parse(raw);
 must(raw===canonical(report)&&exact(report,['status','state','source','planDigest','productionEligible'])&&report.status==='blank_source_readback_review_pending'&&report.planDigest===reader.digest&&report.productionEligible===false);
 const st=report.state,counts={immutable_modules:[4,5],immutable_modules_with_settings:[8,9],bracketed_legacy:[10]};must(exact(st,['providerGets','stage','sourceMethod'])&&st.stage==='native_main_recheck'&&Object.hasOwn(counts,st.sourceMethod)&&counts[st.sourceMethod].includes(st.providerGets));
 const src=report.source;must(exact(src,['name','bytes','sha256','contentBase64','observedAt','workerId','versionId','deploymentId'])&&src.versionId===target.blankVersion&&['name','bytes','sha256','observedAt','workerId','deploymentId'].every(k=>src[k]===b[k]));
 must(typeof src.contentBase64==='string'&&src.contentBase64.length===4*Math.ceil(b.bytes/3));const bytes=Buffer.from(src.contentBase64,'base64');must(bytes.length===b.bytes&&bytes.toString('base64')===src.contentBase64&&sha(bytes)===b.sha256);
}
async function verifyPriorBlankArtifact({p,target,reader,github}){
 const proof=p.blankSource;must(positive(Number(proof.readerRunId))&&String(Number(proof.readerRunId))===proof.readerRunId);
 const prior=await github('actions/runs/'+proof.readerRunId);
 const bot=x=>x?.login==='github-actions[bot]'&&x?.type==='Bot';
 must(String(prior?.id)===proof.readerRunId&&prior.head_sha===p.sourceSha&&prior.head_branch==='main'&&prior.head_repository?.full_name===REPO&&prior.repository?.full_name===REPO&&prior.path===blankWorkflow&&prior.event==='workflow_dispatch'&&prior.run_attempt===1&&prior.status==='completed'&&prior.conclusion==='success'&&bot(prior.actor)&&bot(prior.triggering_actor)&&prior.display_title==='Isolated native DO blank proof '+reader.digest);
 const reviews=await github('actions/runs/'+proof.readerRunId+'/approvals');must(Array.isArray(reviews)&&reviews.length===1);const r0=reviews[0];must(r0?.state==='approved'&&r0.bypass!==true&&r0.bypassed!==true&&r0.admin_bypass!==true&&r0.user?.id===target.reviewerId&&r0.environments?.length===1&&r0.environments[0]?.id===p.environmentId&&r0.environments[0]?.name===blankEnvironment&&typeof r0.comment==='string'&&r0.comment.length===reader.review.length&&timingSafeEqual(Buffer.from(r0.comment),Buffer.from(reader.review)));
 // The GitHub-protected Reader job can start only after native approval.
 const jobs=await github('actions/runs/'+proof.readerRunId+'/jobs?per_page=10');must(jobs?.total_count===1&&Array.isArray(jobs.jobs)&&jobs.jobs.length===1);const job=jobs.jobs[0];
 must(positive(job.id)&&job.run_id===Number(proof.readerRunId)&&job.run_attempt===1&&job.head_sha===p.sourceSha&&job.name==='blank-proof'&&job.status==='completed'&&job.conclusion==='success');
 const created=githubTime(prior.created_at),started=githubTime(prior.run_started_at),jobStart=githubTime(job.started_at),jobEnd=githubTime(job.completed_at),updated=githubTime(prior.updated_at);
 must(created>=reader.p.issuedAt-999&&created<=started&&started<=jobStart&&jobStart<=proof.observedAt&&proof.observedAt<=jobEnd+999&&jobEnd<=updated&&jobEnd<=p.editorIssuedAt&&proof.observedAt<reader.p.expiresAt);
 const artifactList=await github('actions/runs/'+proof.readerRunId+'/artifacts?per_page=10');must(artifactList?.total_count===1&&Array.isArray(artifactList.artifacts)&&artifactList.artifacts.length===1);const art=artifactList.artifacts[0];must(art.id===proof.artifactId&&art.name==='isolated-native-do-blank-readback-'+proof.readerRunId&&art.expired===false&&positive(art.size_in_bytes)&&art.size_in_bytes<=256*1024&&art.digest==='sha256:'+proof.artifactDigest);const artifactCreated=githubTime(art.created_at);must(artifactCreated>=jobStart&&artifactCreated+999>=proof.observedAt&&artifactCreated<=jobEnd+999&&artifactCreated<=p.editorIssuedAt);
 return proof.readerRunId;
}
// Read-only GitHub provenance must be complete BEFORE the job retrieves any
// artifact. The full provider operator repeats the identical guards.
export async function preflightBlankArtifactDownload({staticPlan,env,githubToken,fetchImpl,now=Date.now}={}){
 const context=validateProvisionPlan(staticPlan,env,now());must(token(githubToken)&&typeof fetchImpl==='function');
 let calls=0,last=now();const clock=()=>{const at=now();must(positive(at)&&at>=last&&at<context.p.expiresAt);last=at;return at;};
 const github=async path=>{must(++calls<=8);const at=clock(),url=gh+path,r=await fetchImpl(url,{method:'GET',headers:{Authorization:'Bearer '+githubToken,Accept:'application/json','X-GitHub-Api-Version':'2026-03-10'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(8000,context.p.expiresAt-at))});must(r?.status===200&&r.redirected!==true&&(!r.url||r.url===url));const value=await responseJSON(r,512*1024);clock();return value;};
 const proveMain=await verifyNativeSetupReview({...context,env,github});const id=await verifyPriorBlankArtifact({...context,github});await proveMain();return id;
}
const refKeys=['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'];
function verifyWorker(w,id,disabled,target,origin,mark=()=>{}){
 mark('worker_identity');must(w?.id===id&&hex(id,32)&&id!==target.account&&w.name===target.workerName);
 mark('worker_origin');must(w.subdomain?.url===origin&&w.subdomain?.enabled===true);
 mark('worker_tail_consumers');must(empty(w.tail_consumers));
 mark('worker_references');must(refKeys.every(k=>empty(w.references?.[k])));
 if(disabled){mark('worker_observability');must(w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false);}
}
function verifyDeployment(r,version,expected){
 must(Array.isArray(r?.deployments)&&r.deployments.length===1);const d=r.deployments[0];
 must(uuid(d?.id)&&(!expected||d.id===expected)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0].version_id===version&&d.versions[0].percentage===100);return d.id;
}
function verifyModules(v,artifact){
 must(v?.main_module===deploymentRules.mainModule&&v.compatibility_date===deploymentRules.compatibilityDate&&isDeepStrictEqual(v.compatibility_flags,deploymentRules.compatibilityFlags)&&v.migration_tag===deploymentRules.migrationTag&&Array.isArray(v.modules)&&v.modules.length===artifact.modules.length&&new Set(v.modules.map(x=>x.name)).size===artifact.modules.length);
 for(const m of artifact.modules){const x=v.modules.find(x=>x.name===m.name),releaseType=m.type==='ESModule'?'application/javascript+module':'application/javascript';must(x?.content_type===releaseType&&typeof x.content_base64==='string');const b=Buffer.from(x.content_base64,'base64');must(b.toString('base64')===x.content_base64&&b.length===m.bytes&&sha(b)===m.sha256);}
 must(!v.assets&&(!v.containers||empty(v.containers))&&(!v.usage_model||v.usage_model==='standard'));
}
function namespace(v,target){
 const d=v.bindings?.find(b=>b.name==='NATIVE_AUTHORITY_DO');
 must(d?.type==='durable_object_namespace'&&d.class_name===deploymentRules.className&&hex(d.namespace_id,32)&&d.namespace_id!==target.account&&(!d.script_name||d.script_name===target.workerName)&&!d.environment&&!d.dispatch_namespace);return d.namespace_id;
}
function bindings(vars,keys,p,ns,active){
 const ids=qualificationRateIds(p.qualificationId);must(new Set(ids).size===2);
 return [...Object.entries(vars).map(([name,text])=>({type:'plain_text',name,text})),...((active?secretNames:secretNames.slice(0,2)).map(name=>({type:'secret_text',name,text:keys[name]}))),
 {type:'durable_object_namespace',name:'NATIVE_AUTHORITY_DO',class_name:deploymentRules.className,...(ns?{namespace_id:ns}:{})},
 ...['NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER'].map((name,i)=>({type:'ratelimit',name,namespace_id:ids[i],simple:{limit:100,period:60}}))];
}
function verifyDiscovery(v,artifact,vars,p,version,target){
 verifyModules(v,artifact);must(v.id===version&&Array.isArray(v.bindings)&&v.bindings.length===Object.keys(vars).length+5&&new Set(v.bindings.map(x=>x.name)).size===v.bindings.length);
 for(const [name,text] of Object.entries(vars)){const b=v.bindings.find(x=>x.name===name);must(b?.type==='plain_text'&&b.text===text);}
 for(const name of secretNames.slice(0,2)){const secret=v.bindings.find(b=>b.name===name);must(secret?.type==='secret_text'&&!Object.hasOwn(secret,'text')&&!Object.hasOwn(secret,'value'));}
 const ids=qualificationRateIds(p.qualificationId);for(const [i,name] of ['NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER'].entries()){const b=v.bindings.find(x=>x.name===name);must(b?.type==='ratelimit'&&b.namespace_id===ids[i]&&b.simple?.limit===100&&b.simple?.period===60&&(exact(b.simple,['limit','period'])||exact(b.simple,['limit','period','mitigation_timeout'])&&b.simple.mitigation_timeout===0));}
 return namespace(v,target);
}
export async function provisionIsolatedNativeDo({staticPlan,env,githubToken,editorToken,readerToken,syntheticKeys,wrapKey,blankReceipt,priorBlankWrapKey,serverRoot,fetchImpl,now=Date.now}={}){
 const state={metadataGets:0,versionsUploaded:0,deploymentsCreated:0,workerRequests:0,workerConfigPatched:false,mutationAttempted:false,stage:'plan'};
 let tmp,cleanup={targetDigest:isolatedTargetDigest,workerId:null,namespaceId:null,discoveryVersion:null,activeVersion:null,opaqueObjectId:null,expiresAt:null};
 try{
 must(blankTargetEnabled===true);must(typeof now==='function'&&typeof fetchImpl==='function'&&[githubToken,editorToken,readerToken].every(token)&&new Set([githubToken,editorToken,readerToken]).size===3&&typeof syntheticKeys==='string'&&Buffer.byteLength(syntheticKeys)<8192);
 const {p,digest,review,target,reader}=validateProvisionPlan(staticPlan,env,now()),keys=JSON.parse(syntheticKeys);cleanup.expiresAt=p.expiresAt;cleanup.target=target;const origin='https://'+target.workerName+'.'+target.accountSubdomain+'.workers.dev',cf='https://api.cloudflare.com/client/v4/accounts/'+target.account+'/workers/';
 must(hex(priorBlankWrapKey)&&[wrapKey,keys.journalKey,...secretNames.map(k=>keys[k])].every(x=>hex(x)&&!timingSafeEqual(Buffer.from(sha(x),'hex'),Buffer.from(sha(priorBlankWrapKey),'hex'))));
 must(JSON.stringify(keys)===syntheticKeys&&exact(keys,fixedKeyNames)&&sha(syntheticKeys)===p.keysDigest&&hex(wrapKey)&&sha(wrapKey)===p.wrapKeyDigest&&![keys.journalKey,...secretNames.map(k=>keys[k])].includes(wrapKey)&&sha(editorToken)===p.editorTokenDigest&&sha(readerToken)===p.readerTokenDigest&&[keys.journalKey,...secretNames.map(k=>keys[k])].every(x=>hex(x))&&new Set([keys.journalKey,...secretNames.map(k=>keys[k])]).size===7);
 // Validate key derivation before any cloud call with an inert fictional object ID.
 buildSyntheticQualification({qualificationId:p.qualificationId,origin,objectId:'1'.repeat(64),issuedAt:p.issuedAt,expiresAt:p.expiresAt,keys});
 must(isDeepStrictEqual(qualificationRateKeyProof({QUAL_MODE:'discover',QUAL_ID:p.qualificationId,QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT}),p.rateKeyProof));
 tmp=await mkdtemp(join(tmpdir(),'ytmr-do-provision-'));const built=await buildQualificationArtifact({serverRoot,outputDir:tmp,checkoutSha:p.sourceSha});must(built.digest===p.artifactDigest);
 const modules=await Promise.all(built.artifact.modules.map(async m=>({name:m.name,content_type:m.type==='ESModule'?'application/javascript+module':'application/javascript',content_base64:(await readFile(join(tmp,m.name))).toString('base64')})));
 const start=now();let last=start;
 const clock=()=>{const n=now();must(positive(n)&&n>=last&&n<p.expiresAt&&n-start<150000);last=n;return n;};
 async function call(url,method,credential,body,cap=256*1024,raw=false){
  const at=clock(),multipart=body instanceof FormData,isProvider=url.startsWith(cf);let r;
  try{r=await fetchImpl(url,{method,headers:{Authorization:'Bearer '+credential,Accept:raw?'multipart/form-data, application/javascript+module':'application/json',...(url.startsWith(gh)?{'X-GitHub-Api-Version':'2026-03-10'}:{}),...(body&&!multipart?{'Content-Type':'application/json'}:{})},...(body?{body:multipart?body:JSON.stringify(body)}:{}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(8000,p.expiresAt-at))});}
  catch(e){if(isProvider)state.providerFailure={httpStatus:null,cloudflareCode:null};throw e;}
  const status=Number.isSafeInteger(r?.status)&&r.status>=100&&r.status<=599?r.status:null;
  // Never record arbitrary error body/text/headers. Only one bounded numeric
  // provider code and status, in the encrypted setup evidence, are retained.
  const recordFailure=value=>{if(isProvider){const code=value?.errors?.[0]?.code;state.providerFailure={httpStatus:status,cloudflareCode:Number.isSafeInteger(code)&&code>0&&code<=999999?code:null};}};
  if(r?.status!==200||r.redirected===true||(r.url&&r.url!==url)){
   if(isProvider&&r?.redirected!==true&&(!r?.url||r.url===url)){let value;try{value=await responseJSON(r,16*1024);}catch{}recordFailure(value);}else recordFailure();must(false);
  }
  let value;try{value=raw?{bytes:await responseBytes(r,cap),contentType:r.headers.get('content-type')}:await responseJSON(r,cap);}catch(e){recordFailure();throw e;}
  if(isProvider&&!raw&&(value?.success!==true||(Object.hasOwn(value,'errors')&&!empty(value.errors)))){recordFailure(value);must(false);}clock();return value;
 }
 async function github(path){return call(gh+path,'GET',githubToken);}
 state.stage='native_review';const proveMain=await verifyNativeSetupReview({p,target,review,env,github});
 // Decrypt the exact authenticated prior envelope before provider contact.
 // The prior independent wrap is available only in this protected job and
 // must be removed with setup secrets; it is never the provision wrap.
 state.stage='blank_source_provenance';verifyPriorReceipt({p,target,reader,blankReceipt,priorBlankWrapKey});
 await verifyPriorBlankArtifact({p,target,reader,github});
 await proveMain();
 const script='scripts/'+target.workerName,metadata=script+'/deployments?page=1&per_page=1',schedules=script+'/schedules',workerByName='workers/'+target.workerName;
 // GET using separately scoped Content Read-Only; never write via it.
 const get=async(path,cap)=>{must(++state.metadataGets<=18);const r=await call(cf+path,'GET',readerToken,undefined,cap);must(r?.success===true&&!!r.result);return r.result;};
 async function mutate(path,method,body){state.mutationAttempted=true;const r=await call(cf+path,method,editorToken,body);must(r?.success===true&&!!r.result);return r.result;}
 state.stage='blank_preflight';const w=await get(workerByName);const id=w?.id;verifyWorker(w,id,false,target,origin);must(id===p.blankSource.workerId);cleanup.workerId=id;const wp='workers/'+id,versions=wp+'/versions';
 const vpath=v=>versions+'/'+v+'?include=modules';
 const blankDeployment=verifyDeployment(await get(metadata),target.blankVersion,p.blankSource.deploymentId);
 const rawGet=async(path,cap)=>{must(path===script&&++state.metadataGets<=18);return call(cf+path,'GET',readerToken,undefined,cap,true);};
 const blank=await readBlankWorkerSource({workerId:id,workerName:target.workerName,versionId:target.blankVersion,deploymentId:blankDeployment,get,rawGet,requireCurrentBracket:true,mark:stage=>{state.stage=stage;}}),expectedBlank=p.blankSource;
 must(blank.name===expectedBlank.name&&blank.bytes.length===expectedBlank.bytes&&sha(blank.bytes)===expectedBlank.sha256);
 state.blankSourceMethod=blank.method;state.stage='blank_schedules';
 must(empty((await get(schedules)).schedules));await proveMain();checkQuota(p.quota,now(),p.expiresAt);checkCurrentTraffic(p,target,now());
 state.stage='disable_observability';state.workerConfigPatched=true;verifyWorker(await mutate(wp,'PATCH',{subdomain:{enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[]}),id,true,target,origin);
 verifyWorker(await get(wp),id,true,target,origin);
 const config={main_module:deploymentRules.mainModule,compatibility_date:deploymentRules.compatibilityDate,compatibility_flags:deploymentRules.compatibilityFlags,modules};
 const discover={QUAL_MODE:'discover',QUAL_ID:p.qualificationId,QUAL_ORIGIN:origin,QUAL_ISSUED_AT:String(p.issuedAt),QUAL_EXPIRES_AT:String(p.expiresAt)};
 async function upload(body){must(++state.versionsUploaded<=2);const result=await mutate(versions,'POST',body);must(uuid(result.id));return result.id;}
 async function activate(version){must(++state.deploymentsCreated<=2);const d=await mutate(script+'/deployments','POST',{strategy:'percentage',versions:[{version_id:version,percentage:100}],code_update_strategy:{mode:'immediate'}});must(uuid(d.id));return d.id;}
 // A first SQLite class migration must be applied together with deployment.
 // The documented direct-upload endpoint performs one atomic PUT of code,
 // migration and bindings; a separate modern initial version upload can fail
 // before its migration exists. Name scope is pinned by the exact Worker ID,
 // immutable blank version and the provider-managed per-Worker Editor token.
 const initial=new FormData(),{modules:initialModules,...initialConfig}=config;
 initial.append('metadata',new Blob([JSON.stringify({...initialConfig,migrations:{new_tag:deploymentRules.migrationTag,new_sqlite_classes:[deploymentRules.className]},bindings:bindings(discover,keys,p,null,false),logpush:false,observability:{enabled:false},tail_consumers:[]})],{type:'application/json'}));
 for(const m of initialModules)initial.append(m.name,new Blob([Buffer.from(m.content_base64,'base64')],{type:m.content_type}),m.name);
 state.stage='discovery_upload';must(++state.versionsUploaded===1&&++state.deploymentsCreated===1);
 const receipt=await mutate(script,'PUT',initial);must((receipt.id===target.workerName||receipt.id===id)&&receipt.migration_tag===deploymentRules.migrationTag);
 // Do not infer a version/deployment from the legacy upload response. Read
 // back the new exact single active version and verify its source, bindings,
 // migration, namespace and disabled telemetry before any runtime request.
 // Static diagnostics only, carried in the existing encrypted receipt.
 const markDiscovery=step=>{state.discoveryReadbackStep=step;};
 markDiscovery('active_deployment_get');const discoveryActive=await get(metadata),discoveryVersion=discoveryActive?.deployments?.[0]?.versions?.[0]?.version_id;
 markDiscovery('active_deployment_shape');must(uuid(discoveryVersion)&&discoveryVersion!==target.blankVersion);
 const discoveryDeployment=verifyDeployment(discoveryActive,discoveryVersion);must(discoveryDeployment!==blankDeployment);
 cleanup.discoveryVersion=discoveryVersion;
 markDiscovery('version_get');const dv=await get(vpath(cleanup.discoveryVersion),2*1024*1024);
 markDiscovery('version_exact_proof');cleanup.namespaceId=verifyDiscovery(dv,built.artifact,discover,p,cleanup.discoveryVersion,target);
 markDiscovery('namespace_distinct');must(cleanup.namespaceId!==id);
 markDiscovery('final_worker_get');verifyWorker(await get(wp),id,true,target,origin,markDiscovery);
 delete state.discoveryReadbackStep;
 state.stage='discovery_request';must(++state.workerRequests===1);const at=clock(),url=origin+'/qualification/native-do/v1/discover';
 const res=await fetchImpl(url,{method:'POST',headers:{'Content-Type':'application/json','x-qualification-token':keys.QUAL_TOKEN},body:'{}',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(Math.min(8000,p.expiresAt-at))});
 must(res?.status===200&&res.redirected!==true&&(!res.url||res.url===url));const discovered=await responseJSON(res,4096);must(exact(discovered,['version','objectId','storageInitialized','rateKeyProof'])&&discovered.version===1&&discovered.storageInitialized===false&&isDeepStrictEqual(discovered.rateKeyProof,p.rateKeyProof)&&hex(discovered.objectId));cleanup.opaqueObjectId=discovered.objectId;clock();
 const f=buildSyntheticQualification({qualificationId:p.qualificationId,origin,objectId:discovered.objectId,issuedAt:p.issuedAt,expiresAt:p.expiresAt,keys});
 state.stage='active_upload';await proveMain();cleanup.activeVersion=await upload({...config,bindings:bindings(f.vars,keys,p,cleanup.namespaceId,true)});must(new Set([target.blankVersion,cleanup.discoveryVersion,cleanup.activeVersion]).size===3);
 const deploymentId=await activate(cleanup.activeVersion);const v=await get(vpath(cleanup.activeVersion),2*1024*1024);
 const resource={account:target.account,workerId:id,workerName:target.workerName,accountSubdomain:target.accountSubdomain,namespaceId:cleanup.namespaceId,objectId:cleanup.opaqueObjectId,versionId:cleanup.activeVersion,deploymentId};
 const plan={format:'ytmr-native-do-isolated-functional-plan-v3',artifactDigest:p.artifactDigest,sourceSha:p.sourceSha,scope:'Individual Workers Content Read-Only',qualificationId:p.qualificationId,issuedAt:p.issuedAt,expiresAt:p.expiresAt,seedDigest:f.vars.QUAL_SEED_DIGEST,publicBindingsDigest:publicBindingsCommitment(f.vars,p.qualificationId),secretBindingDigests:Object.fromEntries(secretNames.map(k=>[k,sha(keys[k])])),resource,quota:p.quota,reviewNonce:p.reviewNonce,environmentId:target.functionalEnvironmentId,reviewerId:target.reviewerId,rateKeyProof:qualificationRateKeyProof({...f.vars,QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT}),...Object.fromEntries(flags.map(k=>[k,true]))};
 state.stage='final_readback';verifyQualificationVersion(v,plan,built.artifact,f.vars);verifyDeployment(await get(metadata),cleanup.activeVersion,deploymentId);verifyWorker(await get(wp),id,true,target,origin);must(empty((await get(schedules)).schedules));await proveMain();checkQuota(p.quota,now(),p.expiresAt);
 const functionalPlan=canonical(plan);must(p.expiresAt-now()>=240000);
 // Validate the canonical functional plan against its actual constraints using
 // dummy run id only as format check; actual native review remains mandatory.
 validateHostedQualificationPlan(functionalPlan,{GITHUB_REPOSITORY:REPO,GITHUB_WORKFLOW_REF:REPO+'/'+FUNCTIONAL+'@refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:p.sourceSha,GITHUB_RUN_ID:'1'},now());
 return {status:'provisioned_readback_verified_review_pending',planDigest:sha(functionalPlan),functionalPlan,setupDigest:digest,cleanup,state,productionEligible:false,hostedQualificationComplete:false};
 }catch{return {status:'provisioning_incomplete_cleanup_required',cleanup,state,productionEligible:false,hostedQualificationComplete:false};}
 finally{if(tmp)await rm(tmp,{recursive:true,force:true});}
}

// Only ciphertext leaves the protected job. Source/run/setup/target are AAD;
// browser operator retains its independent key in memory and decrypts directly
// into functional environment secret. No key derived from a provider bearer.
export function sealProvisionReport({report,wrapKey,staticPlan,env}={}){
 must(hex(wrapKey)&&typeof staticPlan==='string'&&typeof report==='object'&&report!==null);
 const p=JSON.parse(staticPlan);must(sha(wrapKey)===p.wrapKeyDigest&&hex(env?.GITHUB_SHA,40)&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID||'')&&hex(env?.EXPECTED_PLAN_DIGEST)&&env.EXPECTED_PLAN_DIGEST===sha(staticPlan));
 const aad={domain:'YTM-NATIVE-DO-PROVISION-ENVELOPE-V1',sourceSha:env.GITHUB_SHA,setupDigest:env.EXPECTED_PLAN_DIGEST,runId:env.GITHUB_RUN_ID,targetDigest:isolatedTargetDigest};
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(wrapKey,'hex'),iv);cipher.setAAD(Buffer.from(canonical(aad)));
 const ciphertext=Buffer.concat([cipher.update(canonical(report),'utf8'),cipher.final()]),tag=cipher.getAuthTag();
 return canonical({aad,iv:iv.toString('base64'),ciphertext:ciphertext.toString('base64'),tag:tag.toString('base64')});
}
