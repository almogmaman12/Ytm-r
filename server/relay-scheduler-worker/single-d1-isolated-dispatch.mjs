import {initialTargetDigest} from './single-d1-paired-blank-discovery.mjs';
import {isolatedTargetDigest} from './single-d1-isolated-target-pin.mjs';
// Explicit owner-started dispatch only. Built-in repo Actions token can perform
// one exact workflow_dispatch as its own native bot identity. This is not an
// environment approval, provider authorization, or substitute human review.
// No provider API, application secret, or arbitrary URL/operation accepted.
const repo='almogmaman12/Ytm-r',owner='almogmaman12';
const dispatcher='.github/workflows/single-d1-isolated-dispatch.yml';
const functional='.github/workflows/single-d1-isolated-hosted-functional.yml';
const filename=functional.split('/').at(-1);
const host='https://api.github.com/repos/'+repo+'/';
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v)&&v!=='0'.repeat(n);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const must=v=>{if(v!==true)throw Error('Isolated single D1 bot dispatch unconfirmed');};
const sameRun=(x,sha)=>x?.head_sha===sha&&x?.head_branch==='main'&&x?.head_repository?.full_name===repo&&x?.repository?.full_name===repo&&x?.path===functional&&x?.event==='workflow_dispatch';
const bot=x=>x?.login==='github-actions[bot]'&&x?.type==='Bot';
const title=digest=>'Isolated single D1 functional '+digest;
async function body(res,cap=512*1024){
 const r=res.body?.getReader();must(!!r);let length=0;const chunks=[];
 try{for(;;){const {done,value}=await r.read();if(done)break;length+=value.byteLength;must(length<=cap);chunks.push(Buffer.from(value));}}
 finally{await r.cancel().catch(()=>{});r.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
export async function dispatchIsolatedSingleD1({env,fetchImpl}={}){
 const sha=env?.EXPECTED_SOURCE_SHA,digest=env?.EXPECTED_PLAN_DIGEST,token=env?.GITHUB_TOKEN;
 must((hex(initialTargetDigest,64)||hex(isolatedTargetDigest,64))&&typeof fetchImpl==='function'&&hex(sha,40)&&hex(digest,64)&&typeof token==='string'&&/^[\x21-\x7e]{20,8192}$/.test(token));
 must(env.GITHUB_REPOSITORY===repo&&env.GITHUB_WORKFLOW_REF===repo+'/'+dispatcher+'@refs/heads/main'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===sha&&env.GITHUB_ACTOR===owner&&env.GITHUB_TRIGGERING_ACTOR===owner);
 let calls=0,posted=false;
 async function request(path,method='GET',payload){
  must(++calls<=8&&['GET','POST'].includes(method)&&(!posted||method==='GET'));
  if(method==='POST'){must(path==='actions/workflows/'+filename+'/dispatches');posted=true;}
  const url=host+path;
  const r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
   headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10',...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:JSON.stringify(payload)}:{})});
  must(r?.status===200&&r.redirected!==true&&(!r.url||r.url===url));return body(r);
 }
 async function verifyMain(){
  const main=await request('git/ref/heads/main');must(main?.ref==='refs/heads/main'&&main?.object?.sha===sha&&main?.object?.type==='commit');
 }
 await verifyMain();
 const c=await request('git/commits/'+sha);must(c?.sha===sha&&c?.verification?.verified===true&&c.verification.reason==='valid');
 // Qualifying check must have completed on this actual immutable SHA. Do not
 // require a separate tag or branch. One successful main run is required.
 const gates=await request('actions/workflows/installation-compatibility.yml/runs?head_sha='+sha+'&event=push&status=success&per_page=10');
 must(Array.isArray(gates?.workflow_runs)&&gates.total_count===gates.workflow_runs.length&&gates.total_count>0&&gates.total_count<=10);
 const gate=gates.workflow_runs.find(x=>x?.event==='push'&&x?.head_sha===sha&&x?.head_branch==='main'&&x?.repository?.full_name===repo&&x?.head_repository?.full_name===repo&&x?.path==='.github/workflows/installation-compatibility.yml'&&x?.status==='completed'&&x?.conclusion==='success'&&positive(x?.id)&&x?.run_attempt===1);
 must(!!gate);
 const jobs=await request('actions/runs/'+gate.id+'/jobs?filter=all&per_page=100');
 must(Array.isArray(jobs?.jobs)&&jobs.total_count===jobs.jobs.length&&jobs.total_count<=100&&jobs.jobs.filter(j=>j?.name==='Compatibility gate'&&j?.status==='completed'&&j?.conclusion==='success').length===1);
 // Dedupe exact plan; also stop if any current-head functional attempt is
 // still active. No automatic cancellation or re-run. Dispatcher concurrency
 // serializes all approved invocations across this repository.
 const previous=await request('actions/workflows/'+filename+'/runs?head_sha='+sha+'&event=workflow_dispatch&per_page=100');
 must(Array.isArray(previous?.workflow_runs)&&previous.total_count===previous.workflow_runs.length&&previous.total_count<=100&&previous.workflow_runs.every(x=>sameRun(x,sha)&&x.status==='completed'&&x.display_title!==title(digest)));
 await verifyMain();
 const answer=await request('actions/workflows/'+filename+'/dispatches','POST',{ref:'main',inputs:{source_sha:sha,plan_digest:digest}});
 must(positive(answer?.workflow_run_id)&&answer.run_url===host+'actions/runs/'+answer.workflow_run_id&&answer.html_url==='https://github.com/'+repo+'/actions/runs/'+answer.workflow_run_id);
 const run=await request('actions/runs/'+answer.workflow_run_id);
 must(run?.id===answer.workflow_run_id&&sameRun(run,sha)&&run.run_attempt===1&&bot(run.actor)&&bot(run.triggering_actor)&&run.display_title===title(digest)&&['queued','requested','waiting','pending','in_progress'].includes(run.status));
 return Object.freeze({runId:run.id,planDigest:digest,sourceSha:sha,independentOwnerReviewRequired:true,providerCalls:0});
}
