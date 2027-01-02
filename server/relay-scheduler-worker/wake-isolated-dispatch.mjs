// Explicit owner-started qualified main dispatch, without cloud credentials.
// Each selected target receives one bot dispatch and still requires authentic
// independent native owner review; never rerun/approve or call a provider.
import {createHash} from 'node:crypto';
const repo='almogmaman12/Ytm-r',owner='almogmaman12',ownerId=182154130;
const dispatcher='.github/workflows/wake-isolated-dispatch.yml';
// SHA256(JSON.stringify([account, workerName, workerId, accountSubdomain, reviewerId])).
// This audited isolated-resource pin is deliberately not configurable at runtime.
const isolatedResourcePin='e3da83dcd1ec426681c53223471763e108c527a24e8a3c5e69108bc5ecfa9654';
const targets=Object.freeze({deploy:{file:'wake-isolated-deploy.yml',environment:'isolated-wake-upload'},
 readback:{file:'wake-isolated-version-readback.yml',environment:'isolated-wake-version-readback'},
 functional:{file:'wake-isolated-functional.yml',environment:'isolated-wake-functional'}});
const host='https://api.github.com/repos/'+repo+'/';
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v)&&v!=='0'.repeat(n);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const must=v=>{if(v!==true)throw Error('Isolated wake dispatch not confirmed');};
const targetFor=v=>Object.hasOwn(targets,v)?targets[v]:null;
const title=(op,digest)=>'Isolated wake '+op+' '+digest;
const bot=x=>x?.login==='github-actions[bot]'&&x?.type==='Bot';
const pathIs=(value,file)=>[file,file+'@main',file+'@refs/heads/main'].includes(value);
const sameRun=(x,sha,t)=>x?.head_sha===sha&&x?.head_branch==='main'&&x?.head_repository?.full_name===repo&&x?.repository?.full_name===repo&&pathIs(x?.path,'.github/workflows/'+t.file)&&x?.event==='workflow_dispatch';
const digestOf=x=>createHash('sha256').update(x).digest('hex');
function expiry(v,at){const n=Number(v);must(typeof v==='string'&&String(n)===v&&positive(n)&&positive(at)&&at<n&&n-at<=20*60000);return n;}
function dispatchContext(env,op,sha){
 const t=targetFor(op);must(!!t&&hex(sha,40)&&env?.GITHUB_REPOSITORY===repo&&env.GITHUB_WORKFLOW_REF===repo+'/.github/workflows/'+t.file+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===sha&&env.GITHUB_ACTOR==='github-actions[bot]'&&env.GITHUB_TRIGGERING_ACTOR==='github-actions[bot]');return t;
}
export async function guardWakeBotTarget({env,operation,staticPlan,now=Date.now,fetchImpl}={}){
 const sha=env?.EXPECTED_SOURCE_SHA,expected=env?.EXPECTED_PLAN_DIGEST,t=dispatchContext(env,operation,sha);
 const deadline=expiry(env.EXPECTED_EXPIRES_AT,now());
 must(hex(expected,64)&&typeof staticPlan==='string'&&Buffer.byteLength(staticPlan)<=32768&&digestOf(staticPlan)===expected);
 const a=JSON.parse(staticPlan);
 // These pins are from the authenticated blank discovery, never a production
 // Worker or another account. Exact version/module/namespace checks remain in
 // the existing native operators and are not replaced by this routing gate.
 must(digestOf(JSON.stringify([a?.account,a?.workerName,a?.workerId,a?.accountSubdomain,a?.reviewerId]))===isolatedResourcePin&&a?.reviewerId===ownerId&&a?.sha===sha&&a?.expiresAt===deadline&&positive(a?.issuedAt)&&a.issuedAt<=now()&&deadline-a.issuedAt<=20*60000&&positive(a.environmentId));
 must(operation==='deploy'?a.operation==='deploy'&&a.scope==='Individual Workers Editor':a.format==='ytmr-wake-version-readback-v1'&&a.scope==='Individual Workers Content Read-Only');
 const token=env.GITHUB_TOKEN;must(typeof fetchImpl==='function'&&typeof token==='string'&&/^[\x21-\x7e]{20,8192}$/.test(token));
 // Verify the actually protected environment and current main in the same
 // invocation. This cannot be asserted by a caller-provided flag alone.
 const get=async path=>{
  const url=host+path,r=await fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'}});
  must(r?.status===200&&r.redirected!==true&&(!r.url||r.url===url)&&now()<deadline);return body(r);
 };
 const main=await get('git/ref/heads/main');must(main?.ref==='refs/heads/main'&&main?.object?.type==='commit'&&main.object.sha===sha);
 // GitHub REST does not publish the admin-bypass toggle; the operator
 // must independently verify it OFF in the dashboard before depositing any
 // secrets/approving the exact native review. An exposed positive toggle
 // is a hard rejection, not a substitute for that dashboard verification.
 const e=await get('environments/'+t.environment);
 must(e?.id===a.environmentId&&e?.name===t.environment&&(e?.can_admins_bypass===undefined||e.can_admins_bypass===false)&&e?.deployment_branch_policy?.custom_branch_policies===true&&e.deployment_branch_policy.protected_branches===false&&Array.isArray(e.protection_rules));
 const reviewers=e.protection_rules.filter(x=>x?.type==='required_reviewers');
 must(reviewers.length===1&&reviewers[0].prevent_self_review===true&&Array.isArray(reviewers[0].reviewers)&&reviewers[0].reviewers.length===1&&reviewers[0].reviewers[0]?.type==='User'&&reviewers[0].reviewers[0]?.reviewer?.id===ownerId&&reviewers[0].reviewers[0].reviewer.login===owner);
 const policies=await get('environments/'+t.environment+'/deployment-branch-policies?per_page=100');
 must(policies.total_count===1&&Array.isArray(policies.branch_policies)&&policies.branch_policies.length===1&&policies.branch_policies[0]?.name==='main'&&policies.branch_policies[0].type==='branch');
 return true;
}
async function body(res,cap=512*1024){
 const r=res.body?.getReader();must(!!r);let length=0;const chunks=[];
 try{for(;;){const {done,value}=await r.read();if(done)break;length+=value.byteLength;must(length<=cap);chunks.push(Buffer.from(value));}}
 finally{await r.cancel().catch(()=>{});r.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
export async function dispatchIsolatedWake({env,fetchImpl,now=Date.now}={}){
 const sha=env?.EXPECTED_SOURCE_SHA,digest=env?.EXPECTED_PLAN_DIGEST,op=env?.WAKE_DISPATCH_OPERATION,t=targetFor(op),token=env?.GITHUB_TOKEN;
 const deadline=expiry(env?.EXPECTED_EXPIRES_AT,now());
 must(!!t&&typeof fetchImpl==='function'&&hex(sha,40)&&hex(digest,64)&&typeof token==='string'&&/^[\x21-\x7e]{20,8192}$/.test(token));
 must(env.GITHUB_REPOSITORY===repo&&env.GITHUB_WORKFLOW_REF===repo+'/'+dispatcher+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===sha&&env.GITHUB_ACTOR===owner&&env.GITHUB_TRIGGERING_ACTOR===owner&&env.GITHUB_ACTOR_ID===String(ownerId));
 let calls=0,posted=false;
 async function request(path,method='GET',payload){
  must(++calls<=8&&now()<deadline&&['GET','POST'].includes(method)&&(!posted||method==='GET'));
  if(method==='POST'){must(path==='actions/workflows/'+t.file+'/dispatches');posted=true;}
  const url=host+path;
  const r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
   headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(payload)}:{})});
  must(r?.status===200&&r.redirected!==true&&(!r.url||r.url===url)&&now()<deadline);return body(r);
 }
 async function verifyMain(){const main=await request('git/ref/heads/main');must(main?.ref==='refs/heads/main'&&main?.object?.sha===sha&&main?.object?.type==='commit');}
 await verifyMain();
 // Git Data returns the same signed commit verification without the
 // potentially huge file-patch array of the general commits endpoint.
 const c=await request('git/commits/'+sha);must(c?.sha===sha&&c?.verification?.verified===true&&c.verification.reason==='valid');
 const gates=await request('actions/workflows/installation-compatibility.yml/runs?head_sha='+sha+'&event=push&status=success&per_page=10');
 must(Array.isArray(gates?.workflow_runs)&&gates.total_count===gates.workflow_runs.length&&gates.total_count>0&&gates.total_count<=10);
 const gate=gates.workflow_runs.find(x=>x?.head_sha===sha&&x?.head_branch==='main'&&x?.event==='push'&&x?.repository?.full_name===repo&&x?.head_repository?.full_name===repo&&pathIs(x?.path,'.github/workflows/installation-compatibility.yml')&&x?.status==='completed'&&x?.conclusion==='success'&&positive(x?.id)&&x?.run_attempt===1);
 must(!!gate);
 const jobs=await request('actions/runs/'+gate.id+'/jobs?filter=all&per_page=100');
 must(Array.isArray(jobs?.jobs)&&jobs.total_count===jobs.jobs.length&&jobs.total_count<=100&&jobs.jobs.filter(j=>j?.name==='Compatibility gate'&&j?.status==='completed'&&j?.conclusion==='success').length===1);
 const previous=await request('actions/workflows/'+t.file+'/runs?head_sha='+sha+'&event=workflow_dispatch&per_page=100');
 must(Array.isArray(previous?.workflow_runs)&&previous.total_count===previous.workflow_runs.length&&previous.total_count<=100&&previous.workflow_runs.every(x=>sameRun(x,sha,t)&&x.status==='completed'&&x.display_title!==title(op,digest)));
 await verifyMain();
 const payload={ref:'main',inputs:{source_sha:sha,plan_digest:digest,expires_at:String(deadline),...(op==='deploy'?{operation:'deploy'}:{})}};
 const answer=await request('actions/workflows/'+t.file+'/dispatches','POST',payload);
 must(positive(answer?.workflow_run_id)&&answer.run_url===host+'actions/runs/'+answer.workflow_run_id&&answer.html_url==='https://github.com/'+repo+'/actions/runs/'+answer.workflow_run_id);
 const run=await request('actions/runs/'+answer.workflow_run_id);
 must(run?.id===answer.workflow_run_id&&sameRun(run,sha,t)&&run.run_attempt===1&&bot(run.actor)&&bot(run.triggering_actor)&&run.display_title===title(op,digest)&&['queued','requested','waiting','pending','in_progress'].includes(run.status));
 return Object.freeze({runId:run.id,operation:op,planDigest:digest,sourceSha:sha,independentOwnerReviewRequired:true,providerCalls:0});
}
