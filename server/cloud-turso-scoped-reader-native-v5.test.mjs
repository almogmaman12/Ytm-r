import {test} from 'node:test';
import assert from 'node:assert/strict';
import c from 'node:crypto';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {dispatchProtectedTursoReader,runProtectedTursoReader,nativeBotScopeDigest,reviewComment} from './cloud-turso-scoped-reader-native-v5.mjs';
import reader from './cloud-turso-scoped-reader-v5.js';
const h=x=>c.createHash('sha256').update(x).digest('hex'),at=Date.UTC(2027,0,2,12);
const repo='almogmaman12/Ytm-r',owner='almogmaman12',bot='github-actions[bot]',environment='isolated-turso-scoped-reader-v5';
const dp='.github/workflows/turso-scoped-reader-v5-dispatch.yml',tp='.github/workflows/turso-scoped-reader-v5-hosted.yml',df=dp.split('/').at(-1),tf=tp.split('/').at(-1),base='https://api.github.com/repos/'+repo+'/';
const sourceSha='a'.repeat(40),account='11111111-1111-1111-1111-111111111111',group='22222222-2222-2222-2222-222222222222',reviewerId=123,environmentId=456,did=3001,rid=3002,gate=3003,suiteId=3004;
const human={login:owner,type:'User',id:reviewerId},native={login:bot,type:'Bot',id:99};
const tokenA='e30.'+Buffer.from(JSON.stringify({exp:Math.floor(at/1000)+240,fixture:'A'})).toString('base64url')+'.synthetic',tokenB='e30.'+Buffer.from(JSON.stringify({exp:Math.floor(at/1000)+240,fixture:'B'})).toString('base64url')+'.synthetic',gitToken='synthetic-github-token-12345';
const signer=()=>{const k=c.generateKeyPairSync('ed25519');return {pem:k.publicKey.export({type:'spki',format:'pem'}),digest:h(k.publicKey.export({type:'spki',format:'der'})),sign:v=>{const body=JSON.stringify(v);return {body,signature:c.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};}};};
const dashboard=signer(),nativeOwner=signer(),outsider=signer();
const readerSourceDigest=h(await readFile(new URL('./cloud-turso-scoped-reader-v5.js',import.meta.url))),wrapperSourceDigest=h(await readFile(new URL('./cloud-turso-scoped-reader-native-v5.mjs',import.meta.url)));
const a={role:'A',name:'ytmr-scope-a-fixture',id:'33333333-3333-3333-3333-333333333333',host:'ytmr-scope-a-fixture.turso.io',groupUuid:group,createdAt:at-20000,creationReceiptDigest:h('create A'),tokenDigest:h(tokenA),tokenIssuedAt:at-4000,tokenExpiresAt:at+240000,issuanceReceiptDigest:h('issue A'),authorization:'read-only',scope:'database'};
const b={...a,role:'B',name:'ytmr-scope-b-fixture',id:'44444444-4444-4444-4444-444444444444',host:'ytmr-scope-b-fixture.turso.io',createdAt:at-15000,creationReceiptDigest:h('create B'),tokenDigest:h(tokenB),issuanceReceiptDigest:h('issue B')};
const pair=h(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v5',account,...[a.id,b.id].sort()]));
const identity=db=>({idDigest:h(db.id),hostDigest:h(db.host),resourceDigest:h(JSON.stringify(['ytmr-turso-db-identity-v5',account,db.id,db.host,db.name,db.groupUuid])),groupDigest:h(db.groupUuid)});
const before=[{idDigest:h('old-id'),hostDigest:h('old-host'),resourceDigest:h('old-db'),groupDigest:h(group)}];
const quota=(n,observedAt)=>({accountUuid:account,source:'authenticated_provider_account',limitSource:'authenticated_provider_plan',observedAt,plan:'free',catalogZeroPrice:true,organizationOverages:false,subscriptionOverages:false,inventoryComplete:true,usage:{databases:n,storage_bytes:4096,rows_read:10,rows_written:0,bytes_synced:0},
 limits:{databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000},receiptDigest:h('quota'+n),groupCount:1,locationCount:1,groupLimit:1,locationLimit:1});
function fixture(opts={}){
 const staticPlan={version:1,kind:'ytmr-turso-protected-reader-dispatch-v5',sourceSha,readerSourceDigest,wrapperSourceDigest,readerPlanDigest:reader.PLAN_DIGEST,resourcePairDigest:pair,accountDigest:h(account),environmentId,reviewerId,evidenceIssuerDigest:dashboard.digest,ownerIssuerDigest:nativeOwner.digest,issuedAt:at-14000,expiresAt:at+300000};
 const plan=h(JSON.stringify(staticPlan)),scope=nativeBotScopeDigest({sourceSha,planDigest:plan,resourcePairDigest:pair,runId:rid,dispatcherRunId:did});
 const evidence={version:1,kind:'ytmr-turso-dashboard-scoped-evidence-v5',sourceDigest:readerSourceDigest,planDigest:reader.PLAN_DIGEST,accountUuid:account,groupUuid:group,groupLocations:['aws-us-east-1'],before:structuredClone(before),middle:[...before,identity(a)],after:[...before,identity(a),identity(b)],beforeQuota:quota(1,at-25000),middleQuota:quota(2,at-18000),afterQuota:quota(3,at-5000),candidates:[{...a},{...b}],inventoryReceiptDigest:h('inventory'),groupReceiptDigest:h('group receipt'),issuedAt:at-1000,expiresAt:at+50000,nonce:h('evidence')};
 const evidenceEnvelope=(opts.evidenceSigner||dashboard).sign(opts.evidenceChange?opts.evidenceChange(evidence):evidence),evidenceDigest=h(evidenceEnvelope.body);
 const approval={version:1,kind:'ytmr-turso-native-reader-owner-approval-v5',sourceDigest:readerSourceDigest,planDigest:reader.PLAN_DIGEST,evidenceDigest,accountDigest:h(account),approvalDigest:h('owner approval'),nonce:h('owner nonce'),issuedAt:at-500,expiresAt:at+40000,providerHardCapUnavailableAccepted:true,readOnlyOnly:true,nativeBotScopeDigest:scope};
 const ownerApprovalEnvelope=nativeOwner.sign(opts.approvalChange?opts.approvalChange(approval):approval),ownerApprovalDigest=h(ownerApprovalEnvelope.body);
 const protection={version:1,kind:'ytmr-turso-native-protection-attestation-v5',sourceSha,planDigest:plan,environmentId,reviewerId,nativeBotScopeDigest:scope,preventSelfReview:true,adminBypassDisabled:true,mainOnly:true,observationReceiptDigest:h('actual native rule fixture'),enrollmentReceiptDigest:h('native enrollment readback fixture'),enrollmentBindingDigest:h(JSON.stringify(['ytmr-turso-native-enrollment-v5',environmentId,reviewerId,h(account),dashboard.digest,nativeOwner.digest])),issuedAt:at-400,expiresAt:at+35000};
 const protectionEnvelope=nativeOwner.sign(opts.protectionChange?opts.protectionChange(protection):protection);
 const claim={version:1,kind:'ytmr-turso-native-durable-pair-claim-v5',sourceSha,planDigest:plan,resourcePairDigest:pair,nativeBotScopeDigest:scope,evidenceDigest,ownerApprovalDigest,durableClaimReceiptDigest:h('external durable claim fixture'),state:'claimed_once_no_reissue',issuedAt:at-300,expiresAt:at+35000};
 const claimEnvelope=nativeOwner.sign(opts.claimChange?opts.claimChange(claim):claim);
 const bundle=JSON.stringify({staticPlan,evidenceEnvelope,ownerApprovalEnvelope,protectionEnvelope,claimEnvelope,evidenceVerificationKey:dashboard.pem,ownerVerificationKey:nativeOwner.pem});
 const comment=reviewComment({sourceSha,planDigest:plan,resourcePairDigest:pair,runId:rid,dispatcherRunId:did,evidenceDigest,ownerApprovalDigest,protectionDigest:h(protectionEnvelope.body),claimDigest:h(claimEnvelope.body)});
 const common={GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sourceSha,GITHUB_TOKEN:gitToken,EXPECTED_SOURCE_SHA:sourceSha,EXPECTED_PLAN_DIGEST:plan,EXPECTED_RESOURCE_PAIR_DIGEST:pair,
  YTMR_TURSO_ARMED_SOURCE_SHA:sourceSha,YTMR_TURSO_ARMED_PLAN_DIGEST:plan,YTMR_TURSO_ARMED_PAIR_DIGEST:pair};
 const dispatchEnv={...common,GITHUB_WORKFLOW_REF:repo+'/'+dp+'@refs/heads/main',GITHUB_RUN_ID:String(did),GITHUB_ACTOR:owner,GITHUB_TRIGGERING_ACTOR:owner,YTMR_TURSO_DISPATCH_ARMED:'1'};
 const targetEnv={...common,GITHUB_WORKFLOW_REF:repo+'/'+tp+'@refs/heads/main',GITHUB_RUN_ID:String(rid),GITHUB_ACTOR:bot,GITHUB_TRIGGERING_ACTOR:bot,EXPECTED_DISPATCHER_RUN_ID:String(did),YTMR_TURSO_READER_ARMED:'1',YTMR_TURSO_ACCOUNT_DIGEST:h(account),YTMR_TURSO_EVIDENCE_ISSUER_DIGEST:dashboard.digest,YTMR_TURSO_OWNER_ISSUER_DIGEST:nativeOwner.digest,YTMR_TURSO_REVIEWER_ID:String(reviewerId),YTMR_TURSO_ENVIRONMENT_ID:String(environmentId)};
 let dispatchMode=true,wall=at,mono=0,posted=false;const calls=[],provider=[];
 const advance=ms=>{wall+=ms;mono+=ms;};
 const run=(path,id,actor,status,kind,pairDigest=pair,sha=sourceSha)=>({id,path,head_branch:'main',head_sha:sha,head_repository:{full_name:repo},repository:{full_name:repo},event:'workflow_dispatch',created_at:new Date(id===did?at-12000:id===rid?at-8000:at-30000).toISOString(),run_attempt:1,actor,triggering_actor:actor,status,conclusion:status==='completed'?'success':null,display_title:'Turso scoped Reader '+kind+' '+pairDigest+' '+plan});
 const dispatchRun=()=>run(dp,did,human,dispatchMode?'in_progress':'completed','dispatch');
 const targetRun=()=>run(tp,rid,native,dispatchMode?'waiting':'in_progress','hosted');
 const response=(url,status,value)=>{const r=Response.json(value,{status});Object.defineProperty(r,'url',{value:url});return r;};
 const fetchImpl=async(url,init)=>{
  assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
  if(!url.startsWith(base)){
   assert.equal(init.method,'POST');assert([a.host,b.host].includes(new URL(url).host));const body=JSON.parse(init.body),sql=body.requests[0].stmt.sql;provider.push({url,sql});
   assert(['Bearer '+tokenA,'Bearer '+tokenB].includes(init.headers.Authorization));
   if((new URL(url).host===a.host)!==(init.headers.Authorization==='Bearer '+tokenA))return response(url,403,{error:'fixture'});
   if(sql.startsWith('ATTACH'))return response(url,200,{results:[{type:'error',error:{code:'SQLITE_ERROR',message:'ATTACH not supported'}},{type:'ok',response:{type:'close'}}]});
   return response(url,200,{results:[{type:'ok',response:{type:'execute',result:{cols:[{name:'probe'}],rows:[[{type:'integer',value:'7391'}]],affected_row_count:0}}},{type:'ok',response:{type:'close'}}]});
  }
  assert.equal(init.headers.Authorization,'Bearer '+gitToken);const rel=url.slice(base.length);calls.push([init.method,rel]);const custom=opts.github?.({rel,init,dispatchMode,run,dispatchRun,targetRun,response,url,comment,advance});if(custom)return custom;
  if(rel==='git/ref/heads/main')return response(url,200,{ref:'refs/heads/main',object:{type:'commit',sha:sourceSha}});
  if(rel==='commits/'+sourceSha)return response(url,200,{sha:sourceSha,commit:{verification:{verified:true,reason:'valid'}}});
  if(rel.startsWith('actions/workflows/installation-compatibility.yml/runs')){assert(rel.includes('&event=push&status=success&'));return response(url,200,{total_count:1,workflow_runs:[{...run('.github/workflows/installation-compatibility.yml',gate,human,'completed','dispatch'),path:'.github/workflows/installation-compatibility.yml',event:'push',check_suite_id:suiteId}]});}
  if(rel==='check-suites/'+suiteId)return response(url,200,{id:suiteId,head_sha:sourceSha,head_branch:'main',status:'completed',conclusion:'success',repository:{full_name:repo},app:{id:15368}});
  if(rel.startsWith('actions/runs/'+gate+'/jobs'))return response(url,200,{total_count:1,jobs:[{name:'Compatibility gate',status:'completed',conclusion:'success'}]});
  if(rel.startsWith('actions/workflows/'+df+'/runs'))return response(url,200,{total_count:1,workflow_runs:[dispatchRun()]});
  if(rel.startsWith('actions/workflows/'+tf+'/runs'))return response(url,200,{total_count:dispatchMode?0:1,workflow_runs:dispatchMode?[]:[targetRun()]});
  if(rel==='actions/workflows/'+tf+'/dispatches'){assert.equal(init.method,'POST');assert.equal(posted,false);posted=true;assert.deepEqual(JSON.parse(init.body),{ref:'main',return_run_details:true,inputs:{source_sha:sourceSha,plan_digest:plan,resource_pair_digest:pair,dispatcher_run_id:String(did)}});return response(url,200,{workflow_run_id:rid,run_url:base+'actions/runs/'+rid,html_url:'https://github.com/'+repo+'/actions/runs/'+rid});}
  if(rel==='actions/runs/'+did)return response(url,200,dispatchRun());
  if(rel==='actions/runs/'+rid)return response(url,200,targetRun());
  if(rel==='actions/runs/'+rid+'/approvals')return response(url,200,[{state:'approved',user:human,environments:[{id:environmentId,name:environment}],comment}]);
  if(rel==='environments/'+environment)return response(url,200,{id:environmentId,name:environment,protection_rules:[{type:'required_reviewers',prevent_self_review:true,reviewers:[{type:'User',reviewer:human}]}],deployment_branch_policy:{protected_branches:false,custom_branch_policies:true}});
  if(rel.startsWith('environments/'+environment+'/deployment-branch-policies'))return response(url,200,{total_count:1,branch_policies:[{name:'main',type:'branch'}]});
  assert.fail('unexpected GitHub request');
 };
 return {dispatchEnv,targetEnv,bundle,calls,provider,fetchImpl,advance,clock:()=>wall,monotonic:()=>mono,target:()=>{dispatchMode=false;}};
}
test('manual owner exact signed main/Compatibility/all-head history -> one native bot dispatch; disarmed or prior failed dispatcher/target pair stops',async()=>{
 const f=fixture();const r=await dispatchProtectedTursoReader({env:f.dispatchEnv,fetchImpl:f.fetchImpl,now:f.clock});assert.equal(r.runId,rid);assert.equal(f.provider.length,0);assert.equal(f.calls.filter(x=>x[0]==='POST').length,1);
 const off=fixture();await assert.rejects(dispatchProtectedTursoReader({env:{...off.dispatchEnv,YTMR_TURSO_DISPATCH_ARMED:''},fetchImpl:off.fetchImpl,now:off.clock}));assert.equal(off.calls.length,0);
 for(const filename of [df,tf]){
  const bad=fixture({github:({rel,url,response,dispatchRun,run})=>rel.startsWith('actions/workflows/'+filename+'/runs')?response(url,200,{total_count:filename===df?2:1,workflow_runs:[...(filename===df?[dispatchRun()]:[]),{...run(filename===df?dp:tp,9000,filename===df?human:native,'completed',filename===df?'dispatch':'hosted',pair,'b'.repeat(40)),conclusion:'failure'}]}):null});
  await assert.rejects(dispatchProtectedTursoReader({env:bad.dispatchEnv,fetchImpl:bad.fetchImpl,now:bad.clock}));assert(!bad.calls.some(x=>x[0]==='POST'));
 }
});
test('exact native approved bot target verifies current signed main + real reviewer/protection, then only five fixed provider requests and redacted pending-cleanup result',async t=>{
 const f=fixture();f.target();const dir=await mkdtemp(join(tmpdir(),'ytmr-native-reader-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const result=await runProtectedTursoReader({bundle:f.bundle,env:f.targetEnv,tokenA,tokenB,runnerTemp:dir,fetchImpl:f.fetchImpl,now:f.clock,monotonic:f.monotonic});
 assert.equal(result.status,'read_only_scope_verified_pending_dashboard_cleanup');assert.equal(result.nativeReviewVerified,true);assert.equal(result.readerResult.requests,5);assert.equal(result.hostedQualificationComplete,false);
 assert.equal(f.calls.length,13);assert(f.calls.every(x=>x[0]==='GET'));assert.equal(f.provider.length,5);for(const x of [tokenA,tokenB,a.host,b.host,a.id,b.id,account])assert(!JSON.stringify(result).includes(x));
});
test('wrong signer, missing exact claim/owner scope, early token chronology, native bypass/reviewer mismatch, stale main/expiry and direct actor all stop before provider',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-native-reader-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const cases=[
  [{evidenceSigner:outsider},null], [{approvalChange:v=>({...v,nativeBotScopeDigest:h('other run')})},null],
  [{claimChange:v=>({...v,state:'unclaimed'})},null], [{protectionChange:v=>({...v,adminBypassDisabled:false})},null],
  [{protectionChange:v=>({...v,enrollmentReceiptDigest:null})},null],
  [{evidenceChange:v=>({...v,afterQuota:{...v.afterQuota,observedAt:at-9000}})},null],
  [{evidenceChange:v=>({...v,candidates:[{...v.candidates[0],tokenIssuedAt:v.afterQuota.observedAt},v.candidates[1]]})},null],
  [{github:({rel,response,url,comment})=>rel.endsWith('/approvals')?response(url,200,[{state:'approved',bypass:true,user:human,environments:[{id:environmentId,name:environment}],comment}]):null},null],
  [{github:({rel,response,url})=>rel==='git/ref/heads/main'?response(url,200,{ref:'refs/heads/main',object:{type:'commit',sha:'b'.repeat(40)}}):null},null],
  [{github:({rel,response,url,advance,comment})=>rel.endsWith('/approvals')?(advance(36000),response(url,200,[{state:'approved',user:human,environments:[{id:environmentId,name:environment}],comment}])):null},null],
  [{},e=>({...e,GITHUB_ACTOR:owner,GITHUB_TRIGGERING_ACTOR:owner})]
 ];
 for(const [options,changeEnv] of cases){
  const f=fixture(options);f.target();const result=await runProtectedTursoReader({bundle:f.bundle,env:changeEnv?changeEnv(f.targetEnv):f.targetEnv,tokenA,tokenB,runnerTemp:dir,fetchImpl:f.fetchImpl,now:f.clock,monotonic:f.monotonic});
  assert.notEqual(result.status,'read_only_scope_verified_pending_dashboard_cleanup');assert.equal(f.provider.length,0);
 }
});
test('Compatibility cannot be substituted by manual/tag/fork or foreign native app check; no dispatch POST or provider request',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-native-gate-denial-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const scenarios=[
  ({rel,response,url,run})=>rel.startsWith('actions/workflows/installation-compatibility.yml/runs')?response(url,200,{total_count:1,workflow_runs:[{...run('.github/workflows/installation-compatibility.yml',gate,human,'completed','dispatch'),event:'workflow_dispatch',check_suite_id:suiteId}]}):null,
  ({rel,response,url,run})=>rel.startsWith('actions/workflows/installation-compatibility.yml/runs')?response(url,200,{total_count:1,workflow_runs:[{...run('.github/workflows/installation-compatibility.yml',gate,human,'completed','dispatch'),event:'push',head_branch:'release-tag',check_suite_id:suiteId}]}):null,
  ({rel,response,url,run})=>rel.startsWith('actions/workflows/installation-compatibility.yml/runs')?response(url,200,{total_count:1,workflow_runs:[{...run('.github/workflows/installation-compatibility.yml',gate,human,'completed','dispatch'),event:'push',head_repository:{full_name:'fork/repo'},check_suite_id:suiteId}]}):null,
  ({rel,response,url})=>rel==='check-suites/'+suiteId?response(url,200,{id:suiteId,head_sha:sourceSha,head_branch:'main',status:'completed',conclusion:'success',repository:{full_name:repo},app:{id:1}}):null,
  ({rel,response,url})=>rel==='check-suites/'+suiteId?response(url,200,{id:suiteId,head_sha:'f'.repeat(40),head_branch:'main',status:'completed',conclusion:'success',repository:{full_name:repo},app:{id:15368}}):null
 ];
 for(const github of scenarios){
  const dispatch=fixture({github});await assert.rejects(dispatchProtectedTursoReader({env:dispatch.dispatchEnv,fetchImpl:dispatch.fetchImpl,now:dispatch.clock}));assert(!dispatch.calls.some(x=>x[0]==='POST'));assert.equal(dispatch.provider.length,0);
  const f=fixture({github});f.target();const result=await runProtectedTursoReader({bundle:f.bundle,env:f.targetEnv,tokenA,tokenB,runnerTemp:dir,fetchImpl:f.fetchImpl,now:f.clock,monotonic:f.monotonic});assert.notEqual(result.status,'read_only_scope_verified_pending_dashboard_cleanup');assert.equal(f.provider.length,0);
 }
});
test('both workflow checkout guards reject actual dirty tracked and staged state before credentials; exact clean main file passes',async t=>{
 const {execFileSync}=await import('node:child_process'),{writeFile}=await import('node:fs/promises');
 const dir=await mkdtemp(join(tmpdir(),'ytmr-native-clean-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:dir,stdio:['ignore','pipe','ignore']}).toString().trim();
 git('init','-q');git('config','user.name','fixture');git('config','user.email','fixture@example.invalid');
 await writeFile(join(dir,'tracked.txt'),'original\n');git('add','tracked.txt');git('commit','-qm','synthetic');const sha=git('rev-parse','HEAD');
 for(const filename of ['turso-scoped-reader-v5-dispatch.yml','turso-scoped-reader-v5-hosted.yml']){
  const yaml=await readFile(new URL('../.github/workflows/'+filename,import.meta.url),'utf8');
  assert.match(yaml,/checks: read/);
  const blocks=[...yaml.matchAll(/          set -eu\n          test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"\n          test "\$GITHUB_SHA" = "\$EXPECTED_SOURCE_SHA"\n          git diff --quiet HEAD --\n          git diff --cached --quiet HEAD --/g)];
  assert.equal(blocks.length,2,'pre-secret and immediate execution guards both present');
  assert(yaml.indexOf('Verify immutable clean checkout before credentials')<yaml.indexOf('secrets.GITHUB_TOKEN'));
  const script=blocks[0][0].split('\n').map(x=>x.trim()).join('\n');
  const check=(expected=sha)=>execFileSync('/bin/sh',['-c',script],{cwd:dir,env:{...process.env,GITHUB_SHA:sha,EXPECTED_SOURCE_SHA:expected},stdio:['ignore','pipe','ignore']});
  check();assert.throws(()=>check('b'.repeat(40)));
  await writeFile(join(dir,'tracked.txt'),'dirty\n');assert.throws(()=>check());git('restore','tracked.txt');
  await writeFile(join(dir,'tracked.txt'),'staged\n');git('add','tracked.txt');assert.throws(()=>check());git('reset','-q','HEAD','tracked.txt');git('restore','tracked.txt');check();
 }
});
