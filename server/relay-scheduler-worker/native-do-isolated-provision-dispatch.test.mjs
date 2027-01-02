import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dispatchIsolatedNativeDoProvision} from './native-do-isolated-provision-dispatch.mjs';
const repo='almogmaman12/Ytm-r',sha='1'.repeat(40),digest='2'.repeat(64),functional='.github/workflows/native-do-isolated-provision.yml',file=functional.split('/').at(-1);
const host='https://api.github.com/repos/'+repo+'/';
const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/native-do-isolated-provision-dispatch.yml@refs/heads/main',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha,GITHUB_ACTOR:'almogmaman12',GITHUB_TRIGGERING_ACTOR:'almogmaman12',GITHUB_TOKEN:'synthetic-only-no-real-credential',EXPECTED_SOURCE_SHA:sha,EXPECTED_PLAN_DIGEST:digest};
const same={head_sha:sha,head_branch:'main',head_repository:{full_name:repo},repository:{full_name:repo},path:functional,event:'workflow_dispatch'};
const who={login:'github-actions[bot]',type:'Bot'},title='Isolated native DO provision '+digest;
function fixture(change={},envOverride={}){
 const e={...env,...envOverride},seen=[];let mainReads=0;
 const response=(x,status=200)=>new Response(JSON.stringify(x),{status});
 async function fetchImpl(url,opt){
  assert.ok(url.startsWith(host));
  const p=url.slice(host.length);seen.push([opt.method,p]);assert.equal(opt.redirect,'error');assert.equal(opt.headers.Authorization,'Bearer '+e.GITHUB_TOKEN);
  if(p==='git/ref/heads/main')return response({ref:'refs/heads/main',object:{type:'commit',sha:++mainReads===2&&change.advance?'3'.repeat(40):sha}});
  if(p==='git/commits/'+sha)return response(change.nested?{sha,commit:{verification:{verified:true,reason:'valid'}}}:{sha,verification:{verified:!change.unsigned,reason:change.unsigned?'unsigned':'valid'}});
  if(p.startsWith('actions/workflows/installation-compatibility.yml/runs?')){
   const rs=[{...same,path:'.github/workflows/installation-compatibility.yml',event:change.manualGate?'workflow_dispatch':'push',status:'completed',conclusion:'success',id:88,run_attempt:1}];return response({total_count:rs.length,workflow_runs:rs});
  }
  if(p==='actions/runs/88/jobs?filter=all&per_page=100')return response({total_count:1,jobs:[{name:'Compatibility gate',status:'completed',conclusion:change.failedGate?'failure':'success'}]});
  if(p.startsWith('actions/workflows/'+file+'/runs?')){
   const rs=change.duplicate?[{...same,display_title:title,status:'completed'}]:change.pending?[{...same,display_title:'other',status:'waiting'}]:[];return response({total_count:rs.length,workflow_runs:rs});
  }
  if(p==='actions/workflows/'+file+'/dispatches'){
   assert.equal(opt.method,'POST');assert.deepEqual(JSON.parse(opt.body),{ref:'main',inputs:{source_sha:sha,plan_digest:digest}});
   if(change.ambiguous)throw Error('lost response');
   return response({workflow_run_id:123,run_url:host+'actions/runs/123',html_url:'https://github.com/'+repo+'/actions/runs/123'});
  }
  if(p==='actions/runs/123')return response({...same,id:123,run_attempt:1,actor:change.wrongActor?{login:'almogmaman12',type:'User'}:who,triggering_actor:who,display_title:title,status:'waiting'});
  throw Error('Unexpected outbound');
 }
 return {run:()=>dispatchIsolatedNativeDoProvision({env:e,fetchImpl}),seen};
}
test('one exact manually requested bot dispatch returns native pending review and no provider route',async()=>{
 const f=fixture(),r=await f.run();assert.deepEqual(r,{runId:123,planDigest:digest,sourceSha:sha,independentOwnerReviewRequired:true,providerCalls:0});assert.equal(f.seen.length,8);assert.equal(f.seen.filter(x=>x[0]==='POST').length,1);
});
test('rejects incorrect actor, rerun or source before any request',async()=>{
 for(const change of [{GITHUB_ACTOR:'other'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_SHA:'3'.repeat(40)},{EXPECTED_PLAN_DIGEST:'unbound'}]){const f=fixture({},change);await assert.rejects(f.run());assert.equal(f.seen.length,0);}
});
test('unsigned commit, failed gate, active or repeated plan, and advanced main never dispatch',async()=>{
 for(const change of [{unsigned:true},{nested:true},{failedGate:true},{manualGate:true},{duplicate:true},{pending:true},{advance:true}]){const f=fixture(change);await assert.rejects(f.run());assert.equal(f.seen.filter(x=>x[0]==='POST').length,0);}
});
test('ambiguous POST or unverified resulting bot actor stops after one dispatch, without retry',async()=>{
 for(const change of [{ambiguous:true},{wrongActor:true}]){const f=fixture(change);await assert.rejects(f.run());assert.equal(f.seen.filter(x=>x[0]==='POST').length,1);}
});
