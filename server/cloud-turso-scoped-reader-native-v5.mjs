// Source-only manual owner -> exact repository native bot -> independently
// reviewed protected Reader target. No provider management or credentials
// besides the two scoped token values passed to the fixed Reader.
import {createHash,createPublicKey,verify,timingSafeEqual} from 'node:crypto';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import reader from './cloud-turso-scoped-reader-v5.js';
const repo='almogmaman12/Ytm-r',owner='almogmaman12',envName='isolated-turso-scoped-reader-v5';
const dp='.github/workflows/turso-scoped-reader-v5-dispatch.yml',tp='.github/workflows/turso-scoped-reader-v5-hosted.yml';
const df=dp.split('/').at(-1),tf=tp.split('/').at(-1);
const gitBase='https://api.github.com/repos/'+repo+'/';
const fail=()=>Error('Protected Turso native Reader unconfirmed'),must=v=>{if(v!==true)throw fail();};
const h=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const token=x=>typeof x==='string'&&/^[\x21-\x7e]{20,8192}$/.test(x);
const title=(kind,pair,plan)=>'Turso scoped Reader '+kind+' '+pair+' '+plan;
const bot=x=>x?.login==='github-actions[bot]'&&x?.type==='Bot';
const human=x=>x?.login===owner&&x?.type==='User';
const sameRun=(r,path)=>r?.head_branch==='main'&&r?.head_repository?.full_name===repo&&r?.repository?.full_name===repo&&r?.path===path&&r?.event==='workflow_dispatch'&&pos(r.id)&&r.run_attempt===1;
const validTitle=(r,kind)=>typeof r.display_title==='string'&&new RegExp('^Turso scoped Reader '+kind+' [a-f0-9]{64} [a-f0-9]{64}$').test(r.display_title);
const hasPair=(r,kind,pair)=>r.display_title.startsWith('Turso scoped Reader '+kind+' '+pair+' ');
const listPath=filename=>'actions/workflows/'+filename+'/runs?event=workflow_dispatch&per_page=100';
function canonical(raw,max=128*1024){must(typeof raw==='string'&&Buffer.byteLength(raw)<=max);const v=JSON.parse(raw);must(JSON.stringify(v)===raw);return v;}
async function bounded(r,max=512*1024){
 const stream=r.body?.getReader();must(!!stream);let size=0;const chunks=[];
 try{for(;;){const {done,value}=await stream.read();if(done)break;size+=value.byteLength;must(size<=max);chunks.push(Buffer.from(value));}}
 finally{await stream.cancel().catch(()=>{});stream.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
function githubTransport(tokenValue,fetchImpl,{allowPost=false,max=12,deadline=Number.MAX_SAFE_INTEGER,clock=Date.now}={}){
 must(token(tokenValue)&&typeof fetchImpl==='function');let calls=0,posted=false,high=0;
 return async(path,method='GET',payload)=>{
  const at=clock();must(pos(at)&&at>=high&&at<deadline&&++calls<=max);high=at;
  must(['GET','POST'].includes(method)&&(!posted||method==='GET'));
  if(method==='POST'){must(allowPost&&path==='actions/workflows/'+tf+'/dispatches');posted=true;}
  const url=gitBase+path,wait=Math.min(8000,deadline-at);must(pos(wait));
  const r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(wait),
   headers:{Authorization:'Bearer '+tokenValue,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',...(method==='POST'?{'Content-Type':'application/json'}:{})},
   ...(method==='POST'?{body:JSON.stringify(payload)}:{})});
  must(r?.status===200&&!r.redirected&&r.url===url);
  const out=await bounded(r);const after=clock();must(pos(after)&&after>=high&&after<deadline);high=after;return out;
 };
}
async function verifyMain(g,sha){const v=await g('git/ref/heads/main');must(v?.ref==='refs/heads/main'&&v.object?.type==='commit'&&v.object.sha===sha);}
async function signedCompatibility(g,sha){
 await verifyMain(g,sha);
 const c=await g('commits/'+sha);must(c?.sha===sha&&c.commit?.verification?.verified===true&&c.commit.verification.reason==='valid');
 const checks=await g('actions/workflows/installation-compatibility.yml/runs?head_sha='+sha+'&event=push&status=success&per_page=10');
 must(Array.isArray(checks?.workflow_runs)&&checks.total_count===checks.workflow_runs.length&&checks.total_count>0&&checks.total_count<=10);
 const gate=checks.workflow_runs.find(x=>x?.event==='push'&&x.head_sha===sha&&x.head_branch==='main'&&x.repository?.full_name===repo&&x.head_repository?.full_name===repo&&x.path==='.github/workflows/installation-compatibility.yml'&&x.status==='completed'&&x.conclusion==='success'&&pos(x.id)&&pos(x.check_suite_id)&&x.run_attempt===1);
 must(!!gate);
 const suite=await g('check-suites/'+gate.check_suite_id);
 must(suite?.id===gate.check_suite_id&&suite.head_sha===sha&&suite.head_branch==='main'&&suite.status==='completed'&&suite.conclusion==='success'&&suite.repository?.full_name===repo&&suite.app?.id===15368);
 const jobs=await g('actions/runs/'+gate.id+'/jobs?filter=all&per_page=100');must(Array.isArray(jobs?.jobs)&&jobs.total_count===jobs.jobs.length&&jobs.total_count<=100&&jobs.jobs.filter(x=>x?.name==='Compatibility gate'&&x.status==='completed'&&x.conclusion==='success').length===1);
}
function context(env,path,actor){
 const sha=env.EXPECTED_SOURCE_SHA,plan=env.EXPECTED_PLAN_DIGEST,pair=env.EXPECTED_RESOURCE_PAIR_DIGEST,runId=Number(env.GITHUB_RUN_ID);
 must(hex(sha,40)&&hex(plan)&&hex(pair)&&pos(runId)&&String(runId)===env.GITHUB_RUN_ID&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_WORKFLOW_REF===repo+'/'+path+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&
  env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===sha&&env.GITHUB_ACTOR===actor&&env.GITHUB_TRIGGERING_ACTOR===actor);
 return {sha,plan,pair,runId};
}
function history(x,path,kind){
 must(Array.isArray(x?.workflow_runs)&&x.total_count===x.workflow_runs.length&&x.total_count<=100&&x.workflow_runs.every(r=>sameRun(r,path)&&validTitle(r,kind)));
 return x.workflow_runs;
}
export async function dispatchProtectedTursoReader({env,fetchImpl,now=Date.now}={}){
 const q=context(env,dp,owner);
 // Explicit owner-managed repository arming pins, not defaults or inputs
 // copied blindly into configuration. No provider credential here.
 must(env.YTMR_TURSO_DISPATCH_ARMED==='1'&&env.YTMR_TURSO_ARMED_SOURCE_SHA===q.sha&&env.YTMR_TURSO_ARMED_PLAN_DIGEST===q.plan&&env.YTMR_TURSO_ARMED_PAIR_DIGEST===q.pair);
 const g=githubTransport(env.GITHUB_TOKEN,fetchImpl,{allowPost:true,max:10,clock:now});
 await signedCompatibility(g,q.sha);
 // Both *all-head* histories prevent re-dispatch after failed/unknown POST,
 // including another signed source SHA or altered plan nonce. Never page or
 // infer completeness: >100 entries or missing/unexpected run blocks.
 const ds=history(await g(listPath(df)),dp,'dispatch'),self=ds.find(r=>r.id===q.runId);
 must(!!self&&self.head_sha===q.sha&&self.status==='in_progress'&&human(self.actor)&&human(self.triggering_actor)&&self.display_title===title('dispatch',q.pair,q.plan));
 must(ds.filter(r=>r.id!==q.runId).every(r=>r.status==='completed'&&!hasPair(r,'dispatch',q.pair)));
 const ts=history(await g(listPath(tf)),tp,'hosted');must(ts.every(r=>r.status==='completed'&&!hasPair(r,'hosted',q.pair)));
 await verifyMain(g,q.sha);
 const answer=await g('actions/workflows/'+tf+'/dispatches','POST',{ref:'main',return_run_details:true,inputs:{source_sha:q.sha,plan_digest:q.plan,resource_pair_digest:q.pair,dispatcher_run_id:String(q.runId)}});
 must(pos(answer?.workflow_run_id)&&answer.run_url===gitBase+'actions/runs/'+answer.workflow_run_id&&answer.html_url==='https://github.com/'+repo+'/actions/runs/'+answer.workflow_run_id);
 const run=await g('actions/runs/'+answer.workflow_run_id);
 must(run?.id===answer.workflow_run_id&&sameRun(run,tp)&&run.head_sha===q.sha&&bot(run.actor)&&bot(run.triggering_actor)&&run.display_title===title('hosted',q.pair,q.plan)&&['queued','requested','waiting','pending','in_progress'].includes(run.status));
 return Object.freeze({runId:run.id,dispatcherRunId:q.runId,sourceSha:q.sha,planDigest:q.plan,resourcePairDigest:q.pair,nativeOwnerReviewRequired:true,providerCalls:0});
}
const staticFields=['version','kind','sourceSha','readerSourceDigest','wrapperSourceDigest','readerPlanDigest','resourcePairDigest','accountDigest','environmentId','reviewerId','evidenceIssuerDigest','ownerIssuerDigest','issuedAt','expiresAt'];
function keyOf(pem,digest){
 const k=createPublicKey(pem);must(k.type==='public'&&k.asymmetricKeyType==='ed25519'&&k.export({type:'spki',format:'pem'})===pem&&h(k.export({type:'spki',format:'der'}))===digest);return k;
}
function signed(envelope,key,max=65536){
 must(exact(envelope,['body','signature'])&&typeof envelope.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(envelope.signature));
 const value=canonical(envelope.body,max),sig=Buffer.from(envelope.signature,'base64url');
 must(sig.length===64&&sig.toString('base64url')===envelope.signature&&verify(null,Buffer.from(envelope.body),key,sig));return value;
}
const nativeTime=value=>{const n=typeof value==='string'?Date.parse(value):NaN;must(pos(n)&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value));return n;};
const fresh=(v,at,max)=>pos(v.issuedAt)&&pos(v.expiresAt)&&v.issuedAt<=at&&at<v.expiresAt&&v.expiresAt-v.issuedAt<=max;
export function nativeBotScopeDigest({sourceSha,planDigest,resourcePairDigest,runId,dispatcherRunId}){
 must(hex(sourceSha,40)&&hex(planDigest)&&hex(resourcePairDigest)&&pos(runId)&&pos(dispatcherRunId)&&runId!==dispatcherRunId);
 return h(JSON.stringify(['ytmr-turso-protected-native-reader-bot-v5',repo,envName,sourceSha,planDigest,resourcePairDigest,runId,dispatcherRunId]));
}
export function reviewComment({sourceSha,planDigest,resourcePairDigest,runId,dispatcherRunId,evidenceDigest,ownerApprovalDigest,protectionDigest,claimDigest}){
 must([evidenceDigest,ownerApprovalDigest,protectionDigest,claimDigest].every(x=>hex(x)));
 return 'Approve only Turso read-only scoped smoke v5 '+JSON.stringify({sourceSha,planDigest,resourcePairDigest,runId,dispatcherRunId,evidenceDigest,ownerApprovalDigest,protectionDigest,claimDigest});
}
async function bundleContext({bundle,env,now}){
 const q=context(env,tp,'github-actions[bot]'),dispatcherRunId=Number(env.EXPECTED_DISPATCHER_RUN_ID);
 must(pos(dispatcherRunId)&&String(dispatcherRunId)===env.EXPECTED_DISPATCHER_RUN_ID&&dispatcherRunId!==q.runId);
 must(env.YTMR_TURSO_READER_ARMED==='1'&&env.YTMR_TURSO_ARMED_SOURCE_SHA===q.sha&&env.YTMR_TURSO_ARMED_PLAN_DIGEST===q.plan&&env.YTMR_TURSO_ARMED_PAIR_DIGEST===q.pair);
 const b=canonical(bundle,48*1024);
 must(exact(b,['staticPlan','evidenceEnvelope','ownerApprovalEnvelope','protectionEnvelope','claimEnvelope','evidenceVerificationKey','ownerVerificationKey']));
 const p=b.staticPlan,at=now();
 must(exact(p,staticFields)&&p.version===1&&p.kind==='ytmr-turso-protected-reader-dispatch-v5'&&h(JSON.stringify(p))===q.plan&&p.sourceSha===q.sha&&p.resourcePairDigest===q.pair&&
  p.readerPlanDigest===reader.PLAN_DIGEST&&hex(p.readerSourceDigest)&&hex(p.wrapperSourceDigest)&&hex(p.accountDigest)&&pos(p.environmentId)&&pos(p.reviewerId)&&
  hex(p.evidenceIssuerDigest)&&hex(p.ownerIssuerDigest)&&p.evidenceIssuerDigest!==p.ownerIssuerDigest&&fresh(p,at,600000));
 must(h(await readFile(new URL('./cloud-turso-scoped-reader-v5.js',import.meta.url)))===p.readerSourceDigest&&h(await readFile(fileURLToPath(import.meta.url)))===p.wrapperSourceDigest);
 // Independent enrolled public key digests/environment/account pins are
 // protected configuration, not accepted solely from plan content.
 must(env.YTMR_TURSO_ACCOUNT_DIGEST===p.accountDigest&&env.YTMR_TURSO_EVIDENCE_ISSUER_DIGEST===p.evidenceIssuerDigest&&env.YTMR_TURSO_OWNER_ISSUER_DIGEST===p.ownerIssuerDigest&&
  env.YTMR_TURSO_REVIEWER_ID===String(p.reviewerId)&&env.YTMR_TURSO_ENVIRONMENT_ID===String(p.environmentId));
 const ekey=keyOf(b.evidenceVerificationKey,p.evidenceIssuerDigest),okey=keyOf(b.ownerVerificationKey,p.ownerIssuerDigest);
 const ev=signed(b.evidenceEnvelope,ekey),a=signed(b.ownerApprovalEnvelope,okey,4096),pr=signed(b.protectionEnvelope,okey,4096),cl=signed(b.claimEnvelope,okey,4096);
 const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
 must(uuid(ev.accountUuid)&&h(ev.accountUuid)===p.accountDigest&&Array.isArray(ev.candidates)&&ev.candidates.length===2&&ev.candidates.every(x=>uuid(x.id)&&pos(x.createdAt)&&x.createdAt<=p.issuedAt&&pos(x.tokenIssuedAt)&&x.tokenIssuedAt>p.issuedAt)&&ev.candidates[0].id!==ev.candidates[1].id&&
  h(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v5',ev.accountUuid,...ev.candidates.map(x=>x.id).sort()]))===q.pair&&ev.sourceDigest===p.readerSourceDigest&&ev.planDigest===p.readerPlanDigest&&fresh(ev,at,60000));
 const bc={sourceSha:q.sha,planDigest:q.plan,resourcePairDigest:q.pair,runId:q.runId,dispatcherRunId};
 const scope=nativeBotScopeDigest(bc),evidenceDigest=h(b.evidenceEnvelope.body),ownerApprovalDigest=h(b.ownerApprovalEnvelope.body);
 must(a.nativeBotScopeDigest===scope&&a.sourceDigest===p.readerSourceDigest&&a.planDigest===p.readerPlanDigest&&a.evidenceDigest===evidenceDigest&&a.accountDigest===p.accountDigest&&
  a.providerHardCapUnavailableAccepted===true&&a.readOnlyOnly===true&&fresh(a,at,60000)&&a.issuedAt>=ev.issuedAt);
 // Actual independently observed environment policy proof, separately
 // signed by enrolled owner/native issuer. Not a caller boolean; API
 // readback below must agree wherever available. No proof = disarmed.
 const protectionFields=['version','kind','sourceSha','planDigest','environmentId','reviewerId','nativeBotScopeDigest','preventSelfReview','adminBypassDisabled','mainOnly','observationReceiptDigest','enrollmentReceiptDigest','enrollmentBindingDigest','issuedAt','expiresAt'];
 must(exact(pr,protectionFields)&&pr.version===1&&pr.kind==='ytmr-turso-native-protection-attestation-v5'&&pr.sourceSha===q.sha&&pr.planDigest===q.plan&&pr.environmentId===p.environmentId&&
  pr.reviewerId===p.reviewerId&&pr.nativeBotScopeDigest===scope&&pr.preventSelfReview===true&&pr.adminBypassDisabled===true&&pr.mainOnly===true&&hex(pr.observationReceiptDigest)&&hex(pr.enrollmentReceiptDigest)&&pr.enrollmentBindingDigest===h(JSON.stringify(['ytmr-turso-native-enrollment-v5',p.environmentId,p.reviewerId,p.accountDigest,p.evidenceIssuerDigest,p.ownerIssuerDigest]))&&fresh(pr,at,60000));
 // A real independent durable pair claim must exist BEFORE this ephemeral
 // runner. The owner signer attests exact non-reusable pair and native run,
 // not a generic "approved" flag. Do not mint or simulate that signer here.
 const claimFields=['version','kind','sourceSha','planDigest','resourcePairDigest','nativeBotScopeDigest','evidenceDigest','ownerApprovalDigest','durableClaimReceiptDigest','state','issuedAt','expiresAt'];
 must(exact(cl,claimFields)&&cl.version===1&&cl.kind==='ytmr-turso-native-durable-pair-claim-v5'&&cl.sourceSha===q.sha&&cl.planDigest===q.plan&&cl.resourcePairDigest===q.pair&&cl.nativeBotScopeDigest===scope&&
  cl.evidenceDigest===evidenceDigest&&cl.ownerApprovalDigest===ownerApprovalDigest&&hex(cl.durableClaimReceiptDigest)&&cl.state==='claimed_once_no_reissue'&&fresh(cl,at,60000)&&cl.issuedAt>=a.issuedAt);
 const comment=reviewComment({...bc,evidenceDigest,ownerApprovalDigest,protectionDigest:h(b.protectionEnvelope.body),claimDigest:h(b.claimEnvelope.body)});
 return {q,p,b,scope,accountUuid:ev.accountUuid,providerUrls:ev.candidates.map(x=>'https://'+x.host+'/v2/pipeline'),tokenIssuedAt:ev.candidates.map(x=>x.tokenIssuedAt),postQuotaAt:ev.afterQuota?.observedAt,dispatcherRunId,comment,deadline:Math.min(p.expiresAt,ev.expiresAt,a.expiresAt,pr.expiresAt,cl.expiresAt)};
}
async function verifyProtectedNativeRun(g,c){
 const {q,p,dispatcherRunId,comment}=c;
 await signedCompatibility(g,q.sha);
 const dispatch=await g('actions/runs/'+dispatcherRunId);must(dispatch?.id===dispatcherRunId&&sameRun(dispatch,dp)&&dispatch.head_sha===q.sha&&human(dispatch.actor)&&human(dispatch.triggering_actor)&&
  dispatch.display_title===title('dispatch',q.pair,q.plan)&&dispatch.status==='completed'&&dispatch.conclusion==='success');
 const target=await g('actions/runs/'+q.runId);must(target?.id===q.runId&&sameRun(target,tp)&&target.head_sha===q.sha&&bot(target.actor)&&bot(target.triggering_actor)&&target.display_title===title('hosted',q.pair,q.plan)&&target.status==='in_progress');
 const dispatchCreated=nativeTime(dispatch.created_at),targetCreated=nativeTime(target.created_at);
 must(p.issuedAt<=dispatchCreated&&dispatchCreated<=targetCreated&&pos(c.postQuotaAt)&&c.postQuotaAt>=targetCreated&&c.tokenIssuedAt.every(t=>t>targetCreated&&t>c.postQuotaAt));
 const ds=history(await g(listPath(df)),dp,'dispatch');must(ds.filter(x=>hasPair(x,'dispatch',q.pair)).length===1&&ds.some(x=>x.id===dispatcherRunId)&&ds.every(x=>x.status==='completed'));
 const ts=history(await g(listPath(tf)),tp,'hosted');must(ts.filter(x=>hasPair(x,'hosted',q.pair)).length===1&&ts.some(x=>x.id===q.runId)&&ts.filter(x=>x.id!==q.runId).every(x=>x.status==='completed'));
 const approvals=await g('actions/runs/'+q.runId+'/approvals');must(Array.isArray(approvals)&&approvals.length===1);
 const r=approvals[0];must(r?.state==='approved'&&r.bypass!==true&&r.bypassed!==true&&r.admin_bypass!==true&&human(r.user)&&r.user.id===p.reviewerId&&Array.isArray(r.environments)&&r.environments.length===1&&
  r.environments[0].id===p.environmentId&&r.environments[0].name===envName&&typeof r.comment==='string'&&Buffer.byteLength(r.comment)===Buffer.byteLength(comment)&&timingSafeEqual(Buffer.from(r.comment),Buffer.from(comment)));
 const e=await g('environments/'+envName);must(e?.id===p.environmentId&&e.name===envName&&Array.isArray(e.protection_rules)&&
  e.deployment_branch_policy?.protected_branches===false&&e.deployment_branch_policy.custom_branch_policies===true&&(!Object.hasOwn(e,'can_admins_bypass')||e.can_admins_bypass===false));
 const required=e.protection_rules.filter(x=>x.type==='required_reviewers');
 must(required.length===1&&required[0].prevent_self_review===true&&Array.isArray(required[0].reviewers)&&required[0].reviewers.length===1&&required[0].reviewers[0].type==='User'&&
  human(required[0].reviewers[0].reviewer)&&required[0].reviewers[0].reviewer.id===p.reviewerId);
 const branches=await g('environments/'+envName+'/deployment-branch-policies?per_page=100');
 must(branches?.total_count===1&&Array.isArray(branches.branch_policies)&&branches.branch_policies.length===1&&branches.branch_policies[0].name==='main'&&(!Object.hasOwn(branches.branch_policies[0],'type')||branches.branch_policies[0].type==='branch'));
 await verifyMain(g,q.sha);
}
export async function runProtectedTursoReader({bundle,env,tokenA,tokenB,runnerTemp,fetchImpl,now=Date.now,monotonic=()=>performance.now()}={}){
 let stage='plan',tmp=null;
 try{
  must(token(tokenA)&&token(tokenB)&&tokenA!==tokenB&&tokenA!==env.GITHUB_TOKEN&&tokenB!==env.GITHUB_TOKEN&&typeof runnerTemp==='string'&&resolve(runnerTemp)===runnerTemp&&typeof fetchImpl==='function');
  const c=await bundleContext({bundle,env,now});
  stage='native_review';const g=githubTransport(env.GITHUB_TOKEN,fetchImpl,{max:13,deadline:c.deadline,clock:now});
  await verifyProtectedNativeRun(g,c);
  stage='reader';tmp=await mkdtemp(join(runnerTemp,'ytmr-turso-reader-v5-'));
  const readerStart=now(),monoStart=monotonic(),monoDeadline=monoStart+c.deadline-readerStart;
  const readerClock=()=>{const at=now(),m=monotonic();must(pos(at)&&at>=readerStart&&at<c.deadline&&Number.isFinite(m)&&m>=monoStart&&m<monoDeadline);return at;};
  const providerFetch=async(url,req)=>{const at=readerClock();must(c.providerUrls.includes(url)&&req.method==='POST'&&req.redirect==='error'&&req.cache==='no-store'&&
   ['Bearer '+tokenA,'Bearer '+tokenB].includes(req.headers?.Authorization));
   const signal=AbortSignal.any([req.signal,AbortSignal.timeout(Math.min(6000,c.deadline-at))]);
   const r=await fetchImpl(url,{...req,signal});readerClock();return r;};
  // Native run history + exact run-bound signed independent durable claim
  // provide cross-run one-shot; local state is only per-run crash containment.
  const run=await reader.createProtectedScopedTursoReader({evidenceEnvelope:c.b.evidenceEnvelope,ownerApprovalEnvelope:c.b.ownerApprovalEnvelope,evidenceVerificationKey:c.b.evidenceVerificationKey,
   evidenceVerificationKeyDigest:c.p.evidenceIssuerDigest,ownerVerificationKey:c.b.ownerVerificationKey,ownerVerificationKeyDigest:c.p.ownerIssuerDigest,
   accountUuid:c.accountUuid,nativeBotScopeDigest:c.scope,approvedSourceDigest:c.p.readerSourceDigest,tokenA,tokenB,stateDir:tmp,fetchImpl:providerFetch,now:readerClock,monotonic});
  const result=await run.run();return Object.freeze({status:result.status,readerResult:result,nativeRunId:c.q.runId,dispatcherRunId:c.dispatcherRunId,staticPlanDigest:c.q.plan,resourcePairDigest:c.q.pair,
   nativeReviewVerified:true,hostedQualificationComplete:false,cleanupRequired:true,productionEligible:false});
 }catch{return Object.freeze({status:stage+'_unconfirmed',nativeReviewVerified:false,hostedQualificationComplete:false,cleanupRequired:true,productionEligible:false,eligible:false});}
 finally{if(tmp)await rm(tmp,{recursive:true,force:true}).catch(()=>{});}
}
