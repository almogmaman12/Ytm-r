import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dispatchIsolatedWake,guardWakeBotTarget as productionGuard} from './wake-isolated-dispatch.mjs';
const repo='almogmaman12/Ytm-r',base='https://api.github.com/repos/'+repo+'/',sha='a'.repeat(40),digest='b'.repeat(64),at=1700000000000,expires=at+600000,ownerId=182154130;
const files={deploy:'wake-isolated-deploy.yml',readback:'wake-isolated-version-readback.yml',functional:'wake-isolated-functional.yml'};
const environments={deploy:'isolated-wake-upload',readback:'isolated-wake-version-readback',functional:'isolated-wake-functional'};
const bot={login:'github-actions[bot]',type:'Bot'};
// The production pin cannot be overridden by caller arguments or environment.
// Positive-path tests load a synthetic source copy in memory with only the
// single immutable digest replaced, never a production account identifier.
const syntheticTuple=['a'.repeat(32),'ytmr-wake-qualification-test-local','b'.repeat(32),'fictional-test-subdomain',ownerId];
const source=readFileSync(new URL('./wake-isolated-dispatch.mjs',import.meta.url),'utf8');
const pinPattern=/const isolatedResourcePin='[a-f0-9]{64}';/g;
assert.equal((source.match(pinPattern)||[]).length,1);
const fixtureDigest=createHash('sha256').update(JSON.stringify(syntheticTuple)).digest('hex');
assert.ok(!source.includes(fixtureDigest));
const fixtureSource=source.replace(pinPattern,"const isolatedResourcePin='"+fixtureDigest+"';");
const {guardWakeBotTarget}=await import('data:text/javascript;base64,'+Buffer.from(fixtureSource).toString('base64'));
const env=(op='deploy')=>({GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/wake-isolated-dispatch.yml@refs/heads/main',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha,GITHUB_ACTOR:'almogmaman12',GITHUB_TRIGGERING_ACTOR:'almogmaman12',GITHUB_ACTOR_ID:String(ownerId),EXPECTED_SOURCE_SHA:sha,EXPECTED_PLAN_DIGEST:digest,EXPECTED_EXPIRES_AT:String(expires),WAKE_DISPATCH_OPERATION:op,GITHUB_TOKEN:'test-secret-not-a-real-token'});
const json=x=>new Response(JSON.stringify(x),{status:200});
const main={ref:'refs/heads/main',object:{sha,type:'commit'}};
const targetRun=(op)=>({id:77,head_sha:sha,head_branch:'main',head_repository:{full_name:repo},repository:{full_name:repo},path:'.github/workflows/'+files[op],event:'workflow_dispatch',run_attempt:1,actor:bot,triggering_actor:bot,display_title:'Isolated wake '+op+' '+digest,status:'waiting'});
function setup(op='deploy',fault={}){
 const calls=[];let mainReads=0;
 const f=async(url,opts)=>{
  assert.ok(url.startsWith(base));assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);
  const p=url.slice(base.length);calls.push({p,method:opts.method,payload:opts.body&&JSON.parse(opts.body)});
  if(p==='git/ref/heads/main')return json(++mainReads===2&&fault.mainRace?{...main,object:{sha:'c'.repeat(40),type:'commit'}}:main);
  if(p==='git/commits/'+sha)return json(fault.nestedVerification?{sha,commit:{verification:{verified:true,reason:'valid'}}}:{sha:fault.wrongCommitSha?'c'.repeat(40):sha,verification:{verified:!fault.unsigned,reason:fault.invalidReason?'unknown_key':'valid'}});
  if(p==='commits/'+sha)return json({sha,commit:{verification:{verified:true,reason:'valid'}},files:[{patch:'x'.repeat(600*1024)}]});
  if(p.startsWith('actions/workflows/installation-compatibility')){assert.ok(p.includes('&event=push&status=success&'));return json({total_count:1,workflow_runs:[{...targetRun(op),id:4,path:'.github/workflows/installation-compatibility.yml',event:fault.manualGate?'workflow_dispatch':'push',status:'completed',conclusion:'success'}]});}
  if(p.startsWith('actions/runs/4/jobs'))return json({total_count:1,jobs:[{name:'Compatibility gate',status:'completed',conclusion:fault.badGate?'failure':'success'}]});
  if(p.startsWith('actions/workflows/'+files[op]+'/runs?'))return json(fault.duplicate?{total_count:1,workflow_runs:[{...targetRun(op),status:'completed'}]}:fault.active?{total_count:1,workflow_runs:[{...targetRun(op),display_title:'different'}]}:{total_count:0,workflow_runs:[]});
  if(p==='actions/workflows/'+files[op]+'/dispatches'){if(fault.postUnknown)throw Error('ambiguous');return json({workflow_run_id:77,run_url:base+'actions/runs/77',html_url:'https://github.com/'+repo+'/actions/runs/77'});}
  if(p==='actions/runs/77')return json({...targetRun(op),...(fault.wrongBot?{actor:{login:'almogmaman12',type:'User'}}:{})});
  throw Error('Unexpected URL: '+p);
 };
 return {calls,f};
}
for(const op of Object.keys(files))test('one exact '+op+' bot dispatch, no provider call',async()=>{
 const {calls,f}=setup(op),result=await dispatchIsolatedWake({env:env(op),now:()=>at,fetchImpl:f});
 assert.equal(result.runId,77);assert.equal(result.independentOwnerReviewRequired,true);assert.equal(result.providerCalls,0);
 assert.deepEqual(calls.filter(x=>x.method==='POST'),[{p:'actions/workflows/'+files[op]+'/dispatches',method:'POST',payload:{ref:'main',inputs:{source_sha:sha,plan_digest:digest,expires_at:String(expires),...(op==='deploy'?{operation:'deploy'}:{})}}}]);
});
for(const [fault,posted] of [['unsigned',false],['badGate',false],['manualGate',false],['mainRace',false],['duplicate',false],['active',false],['postUnknown',true],['wrongBot',true]])test('fails closed '+fault+' with no automatic retry',async()=>{
 const {calls,f}=setup('deploy',{[fault]:true});
 await assert.rejects(dispatchIsolatedWake({env:env(),now:()=>at,fetchImpl:f}));
 assert.equal(calls.filter(x=>x.method==='POST').length,posted?1:0);
});
for(const [field,value] of [['WAKE_DISPATCH_OPERATION','discover'],['WAKE_DISPATCH_OPERATION','__proto__'],['GITHUB_ACTOR','github-actions[bot]'],['GITHUB_TRIGGERING_ACTOR','other'],['GITHUB_ACTOR_ID','3'],['GITHUB_SHA','c'.repeat(40)],['GITHUB_RUN_ATTEMPT','2'],['EXPECTED_EXPIRES_AT',String(at)],['EXPECTED_EXPIRES_AT',String(at+1200001)]])test('invalid dispatcher '+field+' before any request',async()=>{
 const {calls,f}=setup();await assert.rejects(dispatchIsolatedWake({env:{...env(),[field]:value},now:()=>at,fetchImpl:f}));assert.equal(calls.length,0);
});
const plan=(op)=>({account:syntheticTuple[0],workerName:syntheticTuple[1],workerId:syntheticTuple[2],accountSubdomain:syntheticTuple[3],reviewerId:ownerId,sha,expiresAt:expires,issuedAt:at,environmentId:432,scope:op==='deploy'?'Individual Workers Editor':'Individual Workers Content Read-Only',operation:op==='deploy'?'deploy':undefined,format:op==='deploy'?'ytmr-wake-hosted-operator-v1':'ytmr-wake-version-readback-v1'});
function guardFixture(op='deploy',fault={}){
 const raw=JSON.stringify({...plan(op),...fault.plan}),input={...env(op),GITHUB_WORKFLOW_REF:repo+'/.github/workflows/'+files[op]+'@refs/heads/main',GITHUB_ACTOR:bot.login,GITHUB_TRIGGERING_ACTOR:bot.login,EXPECTED_PLAN_DIGEST:createHash('sha256').update(raw).digest('hex'),...fault.env};
 const calls=[];
 const f=async (url,opts)=>{assert.equal(opts.method,'GET');assert.ok(url.startsWith(base));calls.push(url);
 if(url.endsWith('git/ref/heads/main'))return json(fault.main?{...main,object:{sha:'c'.repeat(40)}}:main);
 if(url.endsWith('environments/'+environments[op]))return json({id:432,name:environments[op],deployment_branch_policy:{protected_branches:false,custom_branch_policies:true},protection_rules:[{type:'required_reviewers',prevent_self_review:!fault.allowSelf,reviewers:[{type:'User',reviewer:{login:'almogmaman12',id:ownerId}}]}],...fault.envResponse});
 if(url.includes('/deployment-branch-policies?'))return json({total_count:1,branch_policies:[{name: fault.branch?'*':'main',type:'branch'}]});
 throw Error('unexpected');};
 return {input,raw,calls,f};
}
for(const op of Object.keys(files))test('target '+op+' exact plan, bot, protected environment and main',async()=>{
 const q=guardFixture(op);assert.equal(await guardWakeBotTarget({env:q.input,staticPlan:q.raw,operation:op,now:()=>at,fetchImpl:q.f}),true);assert.equal(q.calls.length,3);
});
for(const [label,fault,requests] of [
 ['wrong resource',{plan:{workerId:'1'.repeat(32)}},0],['wrong account',{plan:{account:'2'.repeat(32)}},0],['wrong reviewer',{plan:{reviewerId:12}},0],['wrong actor',{env:{GITHUB_ACTOR:'almogmaman12'}},0],['wrong digest',{env:{EXPECTED_PLAN_DIGEST:digest}},0],['wrong expiration',{plan:{expiresAt:expires-1}},0],['new main',{main:true},1],['self review',{allowSelf:true},2],['admin bypass explicitly reported',{envResponse:{can_admins_bypass:true}},2],['wrong protected env id',{envResponse:{id:987}},2],['unrestricted branch',{branch:true},3]
])test('target rejects '+label,async()=>{
 const q=guardFixture('deploy',fault);await assert.rejects(guardWakeBotTarget({env:q.input,staticPlan:q.raw,operation:'deploy',now:()=>at,fetchImpl:q.f}));assert.equal(q.calls.length,requests);
});
test('production guard cannot be redirected even with fixture hash supplied',async()=>{
 const q=guardFixture('deploy',{env:{ISOLATED_RESOURCE_PIN:fixtureDigest}});
 await assert.rejects(productionGuard({env:q.input,staticPlan:q.raw,operation:'deploy',now:()=>at,fetchImpl:q.f,resourcePin:fixtureDigest}));
 assert.equal(q.calls.length,0);
});
test('workflows source contracts preserve genuine native review and discovery',()=>{
 const read=f=>readFileSync(new URL('../../.github/workflows/'+f,import.meta.url),'utf8');
 // File path from server/relay-scheduler-worker to repository root.
 const dispatch=read('wake-isolated-dispatch.yml');assert.match(dispatch,/actions: write/);assert.doesNotMatch(dispatch,/YTMR_WAKE_|environment:|schedule:|pull_request:|pending_deployments/);
 for(const f of ['wake-isolated-dispatch.yml',...Object.values(files)]){
  const s=read(f);assert.match(s,/uses: actions\/checkout@11d5960a326750d5838078e36cf38b85af677262/);
  assert.match(s,/uses: actions\/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020/);
  assert.match(s,/ref: \$\{\{ github\.sha \}\}/);assert.doesNotMatch(s,/uses: actions\/(checkout|setup-node)@v[0-9]/);
  assert.ok(s.indexOf('Verify exact checked-out source')<s.indexOf('GITHUB_TOKEN:'));
  assert.match(s,/test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
 }
 for(const [op,f] of Object.entries(files)){
  const s=read(f);assert.match(s,/github.actor == 'github-actions\[bot\]'/);assert.match(s,/github.triggering_actor == 'github-actions\[bot\]'/);assert.match(s,/guardWakeBotTarget/);assert.doesNotMatch(s,/actions: write|continue-on-error/);assert.match(s,/EXPECTED_PLAN_DIGEST: /);
  if(op==='deploy'){assert.match(s,/inputs.operation == 'discover' && github.actor == 'almogmaman12'/);assert.match(s,/if\(process.env.WAKE_OPERATION==='deploy'\)await guardWakeBotTarget/);}
  else assert.ok(s.includes('environment: '+environments[op]));
 }
});

test('compact signed commit endpoint excludes file-patch response and preserves one-shot gate',async()=>{
 const {calls,f}=setup();const result=await dispatchIsolatedWake({env:env(),now:()=>at,fetchImpl:f});
 assert.equal(result.runId,77);assert.equal(calls.length,8);
 assert.deepEqual(calls.filter(x=>x.p.includes('commits/')).map(x=>x.p),['git/commits/'+sha]);
 for(const fault of ['unsigned','nestedVerification','wrongCommitSha','invalidReason']){
  const q=setup('deploy',{[fault]:true});
  await assert.rejects(dispatchIsolatedWake({env:env(),now:()=>at,fetchImpl:q.f}));
  assert.equal(q.calls.length,2);assert.equal(q.calls.filter(x=>x.method==='POST').length,0);
 }
});
