import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {validatePreTokenEvidenceV6,validateStaticPlanV6,validateFinalEvidenceV6,verifyNativeChronologyV6,resourceIdentityV6,readerPlanDigestV6,scopedTokenCommitmentV6,fixedReaderPlanV6,supplementalHistoryProtectionV6,preexistingRulesetsV6,expectedMainRuleIdsV6} from './cloud-turso-native-evidence-v6.mjs';
import {parseNativeClaimV6,validateFirstParentClaimSnapshots,verifyNativeClaimAuthorizationV6,nativeClaimV6Enabled,dispatchNativeTursoV6,nativeClaimProvenanceV6,nativeOwnerReviewCommentV6,verifySyntheticNativeClaimContractV6} from './cloud-turso-native-claim-v6.mjs';
import {runProtectedTursoReaderV6,verifyScopedResponseV6,verifySyntheticFixedProbeContractV6} from './cloud-turso-scoped-reader-v6.mjs';
const h=x=>createHash('sha256').update(x).digest('hex'),raw=x=>JSON.stringify(x),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const at=1800000000000;
const realTypes={
 25779293:['deletion','non_fast_forward','required_signatures','required_status_checks'],
 28782399:['deletion','non_fast_forward','required_status_checks'],
 31095657:['deletion','non_fast_forward']
};
function observedRules(receipt){
 return expectedMainRuleIdsV6.map(id=>{
  const supplemental=id===supplementalHistoryProtectionV6.id,expected=supplemental?supplementalHistoryProtectionV6:preexistingRulesetsV6.find(r=>r.id===id);
  const rules=realTypes[id].map(type=>type==='required_status_checks'?{type,parameters:{strict_required_status_checks_policy:id===28782399,do_not_enforce_on_create:false,
      required_status_checks:id===28782399?[{context:'Compatibility gate',integration_id:15368}]:[]}}:{type});
  return {id,name:expected.name,target:'branch',enforcement:'active',sourceType:'Repository',source:'almogmaman12/Ytm-r',createdAt:expected.createdAt,updatedAt:expected.updatedAt,
   bypassActors:supplemental?[]:expected.bypassActors,activeRuleTypes:realTypes[id],conditions:{ref_name:{include:supplemental?['refs/heads/main']:id===25779293?['~DEFAULT_BRANCH','~ALL']:['~DEFAULT_BRANCH'],exclude:[]}},rules,observationReceiptDigest:receipt()};
 });
}
function observedSuite({id,beforeSha,afterSha,pushedAt,rules,receipt}){
 return {id,beforeSha,afterSha,ref:'refs/heads/main',actorId:182154130,actorName:'almogmaman12',repositoryId:1430753147,repositoryName:'Ytm-r',pushedAt,result:'pass',
  evaluations:rules.flatMap(r=>r.activeRuleTypes.map(ruleType=>({rulesetId:r.id,rulesetName:r.name,enforcement:'active',result:'pass',ruleType}))),observationReceiptDigest:receipt()};
}
function fixture({exactNames=false,claimForRun=0}={}){
 let i=0;const receipt=()=>h('synthetic receipt '+(++i));
 const accountUuid=id(1),groupUuid=id(2),sourceSha='a'.repeat(40),claimMainSha='b'.repeat(40);let claimDigest=h('claim fixture'),claimRaw=null;
 const candidates=['A','B'].map((role,i)=>({role,name:'ytmr-scope-'+role.toLowerCase()+(exactNames?'-270102':'-fixture'),id:id(4+i),host:'scope-'+role.toLowerCase()+'.turso.io',groupUuid,createdAt:at-120000+i*10000,creationReceiptDigest:receipt()}));
 const before=[resourceIdentityV6(accountUuid,{id:id(3),name:'existing',host:'existing.turso.io',groupUuid})];
 const middle=[...before,resourceIdentityV6(accountUuid,candidates[0])],after=[...middle,resourceIdentityV6(accountUuid,candidates[1])];
 const quota=(count,observedAt)=>({accountUuid,source:'authenticated_provider_account',limitSource:'authenticated_provider_plan',observedAt,plan:'free',catalogZeroPrice:true,organizationOverages:false,subscriptionOverages:false,inventoryComplete:true,
  usage:{databases:count,storage_bytes:1000,rows_read:100,rows_written:1,bytes_synced:100},limits:{databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000},
  receiptDigest:receipt(),groupCount:1,locationCount:1,groupLimit:1,locationLimit:1});
 const preRaw=raw({version:1,kind:'ytmr-turso-dashboard-pretoken-evidence-v6',accountUuid,groupUuid,groupLocations:['aws-ue1'],before,middle,after,
  beforeQuota:quota(1,at-121000),middleQuota:quota(2,at-115000),afterQuota:quota(3,at-109000),candidates,inventoryReceiptDigest:receipt(),groupReceiptDigest:receipt(),issuedAt:at-108000});
 const pre=validatePreTokenEvidenceV6(preRaw);
 const planRaw=raw({version:1,kind:'ytmr-turso-native-reader-static-plan-v6',sourceSha,claimSourceDigest:h('claim source'),evidenceSourceDigest:h('evidence source'),readerSourceDigest:h('reader source'),
  readerPlanDigest:readerPlanDigestV6,accountDigest:pre.accountDigest,resourcePairDigest:pre.resourcePairDigest,preTokenEvidenceDigest:pre.preTokenEvidenceDigest,supplementalRuleId:supplementalHistoryProtectionV6.id,activationAnchorSha:supplementalHistoryProtectionV6.anchorSha,environmentId:32967450417,reviewerId:182154130});
 const plan=validateStaticPlanV6(planRaw,pre);
 if(claimForRun){claimRaw=raw({version:1,kind:'ytmr-turso-read-only-one-shot-claim-v6',sourceSha,staticPlanDigest:plan.staticPlanDigest,resourcePairDigest:pre.resourcePairDigest,preTokenEvidenceDigest:pre.preTokenEvidenceDigest,
  dispatcherRunId:1,targetRunId:claimForRun,targetAttempt:1,environmentId:32967450417,reviewerId:182154130});claimDigest=parseNativeClaimV6(claimRaw).digest;}
 const rulesets=observedRules(receipt),sourceSuite=observedSuite({id:40,beforeSha:supplementalHistoryProtectionV6.anchorSha,afterSha:sourceSha,pushedAt:at-102000,rules:rulesets,receipt}),
  claimSuite=observedSuite({id:41,beforeSha:sourceSha,afterSha:claimMainSha,pushedAt:at-13000,rules:rulesets,receipt});
 const protectionRaw=raw({version:1,kind:'ytmr-turso-native-main-protection-observation-v6',sourceSha,claimMainSha,resourcePairDigest:pre.resourcePairDigest,
  observationReceiptDigest:receipt(),mainRuleIds:expectedMainRuleIdsV6,rulesets,supplementalRuleId:supplementalHistoryProtectionV6.id,activationAnchorSha:supplementalHistoryProtectionV6.anchorSha,
  explicitEmptySupplementalBypassActors:true,existingBypassActorsPreserved:true,sourceSuite,claimSuite,deletionBlocked:true,nonFastForwardBlocked:true,observedAt:at-4000});
 const tokenExpiresAt=at+120000;
 // Synthetic token strings only: no provider credential or signature.
 const token=i=>'eyJhbGciOiJub25lIn0.'+Buffer.from(raw({exp:tokenExpiresAt/1000,synthetic:i})).toString('base64url')+'.fixture';
 const tokens=[token(0),token(1)];
 const final={version:1,kind:'ytmr-turso-dashboard-final-evidence-v6',sourceSha,claimMainSha,claimDigest,staticPlanDigest:plan.staticPlanDigest,
  preTokenEvidenceDigest:pre.preTokenEvidenceDigest,resourcePairDigest:pre.resourcePairDigest,accountUuid,groupUuid,after,
  quota:quota(3,at-6000),tokens:candidates.map((c,i)=>{const {resourceDigest}=resourceIdentityV6(accountUuid,c);return {role:c.role,resourceDigest,tokenDigest:scopedTokenCommitmentV6(tokens[i],{claimDigest,resourceDigest}),
    tokenIssuedAt:at-5000+i,tokenExpiresAt,issuanceReceiptDigest:receipt(),authorization:'read-only',scope:'database'};}),
  inventoryReceiptDigest:receipt(),groupReceiptDigest:receipt(),protectionEvidenceDigest:h(protectionRaw),issuedAt:at-3000,expiresAt:at+25000};
 const args={pre,plan,finalRaw:raw(final),protectionRaw,tokenA:tokens[0],tokenB:tokens[1],at};
 const claim={sourceSha,digest:claimDigest,staticPlanDigest:plan.staticPlanDigest,resourcePairDigest:pre.resourcePairDigest,preTokenEvidenceDigest:pre.preTokenEvidenceDigest};
 const chronology={pre,claim,targetCreatedAt:at-90000,dispatcherCreatedAt:at-100000,sourcePushCompletedAt:at-101000,claimPushCompletedAt:at-12000,mainRuleIds:expectedMainRuleIdsV6};
 return {preRaw,pre,planRaw,plan,final,args,chronology,protectionRaw,claimRaw};
}
test('canonical pre-token exact pair and final fresh quota + scoped token commitment, genuine native chronology required',()=>{
 const f=fixture(),final=validateFinalEvidenceV6(f.args);
 for(const change of [{environmentId:1},{reviewerId:1},{resourcePairDigest:h('wrong pair')},{activationAnchorSha:'c'.repeat(40)}])assert.throws(()=>validateStaticPlanV6(raw({...f.plan.record,...change}),f.pre));
 assert.equal(verifyNativeChronologyV6({...f.chronology,final}),true);
 for(const altered of [
  {claimPushCompletedAt:at-1000},{targetCreatedAt:at-10000},{mainRuleIds:[]},{dispatcherCreatedAt:at-110000},
  {claim:{...f.chronology.claim,preTokenEvidenceDigest:h('wrong claim')}}
 ])assert.throws(()=>verifyNativeChronologyV6({...f.chronology,final,...altered}));
 for(const edit of [
  x=>x.beforeQuota.organizationOverages=true,x=>x.afterQuota.usage.databases=2,x=>x.candidates[1].host=x.candidates[0].host,
  x=>x.after.push(x.before[0]),x=>x.groupLocations.push('other'),x=>x.middleQuota.observedAt=x.issuedAt+1
 ]){const v=JSON.parse(f.preRaw);edit(v);assert.throws(()=>validatePreTokenEvidenceV6(raw(v)));}
 for(const edit of [
  x=>x.quota.subscriptionOverages=true,x=>x.tokens[0].scope='group',x=>x.tokens[0].authorization='full-access',
  x=>x.tokens[0].tokenIssuedAt=x.quota.observedAt,x=>x.tokens[0].tokenExpiresAt+=300000,
  x=>x.tokens[1].issuanceReceiptDigest=x.tokens[0].issuanceReceiptDigest,x=>x.after=x.after.slice(1)
 ]){const x=structuredClone(f.final);edit(x);assert.throws(()=>validateFinalEvidenceV6({...f.args,finalRaw:raw(x)}));}
 const p=JSON.parse(f.protectionRaw);delete p.explicitEmptySupplementalBypassActors;
 assert.throws(()=>validateFinalEvidenceV6({...f.args,protectionRaw:raw(p),finalRaw:raw({...f.final,protectionEvidenceDigest:h(raw(p))})}));
 assert.throws(()=>validateFinalEvidenceV6({...f.args,tokenA:f.args.tokenB}));
});
test('v6 fixed five-call response contract and reviewed source eligibility never permits missing runtime pins or injected transport',async()=>{
 assert.deepEqual(fixedReaderPlanV6.sequence,['ownA','ownB','crossAB','crossBA','attachAB']);assert.equal(fixedReaderPlanV6.maxRequests,5);
 const close={type:'ok',response:{type:'close'}},good={results:[{type:'ok',response:{type:'execute',result:{affected_row_count:0,cols:[{name:'probe'}],rows:[[{type:'integer',value:'7391'}]],rows_read:1,rows_written:0}}},close]};
 assert.equal(verifyScopedResponseV6('own',200,good),true);assert.equal(verifyScopedResponseV6('cross',403,null),true);assert.equal(verifyScopedResponseV6('cross',200,good),false);
 assert.equal(verifyScopedResponseV6('attach',200,{results:[{type:'error',error:{code:'SQLITE_AUTH',message:'denied'}},close]}),true);
 assert.equal(verifyScopedResponseV6('attach',200,good),false);assert.equal(verifyScopedResponseV6('own',200,{results:[{type:'error',error:{code:'x',message:'m'}},close]}),false);
 const forbidden=()=>assert.fail('unarmed native v6 attempted I/O');
 assert.equal(nativeClaimV6Enabled,true);
 await assert.rejects(dispatchNativeTursoV6({cwd:process.cwd(),env:process.env}));
 await assert.rejects(verifyNativeClaimAuthorizationV6({cwd:process.cwd(),env:process.env}));
 assert.equal((await runProtectedTursoReaderV6({cwd:process.cwd(),env:process.env,runnerTemp:process.env.RUNNER_TEMP})).requests,0);
 await assert.rejects(dispatchNativeTursoV6({fetchImpl:forbidden}));
 await assert.rejects(verifyNativeClaimAuthorizationV6({fetchImpl:forbidden}));
 assert.equal((await runProtectedTursoReaderV6({fetchImpl:forbidden})).requests,0);
 assert.equal(nativeClaimProvenanceV6({providerPermit:true}),null);
 const f=fixture(),c={version:1,kind:'ytmr-turso-read-only-one-shot-claim-v6',sourceSha:f.plan.record.sourceSha,staticPlanDigest:f.plan.staticPlanDigest,
  resourcePairDigest:f.pre.resourcePairDigest,preTokenEvidenceDigest:f.pre.preTokenEvidenceDigest,dispatcherRunId:1,targetRunId:2,targetAttempt:1,environmentId:32967450417,reviewerId:182154130};
 assert.throws(()=>parseNativeClaimV6(raw({...c,targetAttempt:2})));
 const comment=nativeOwnerReviewCommentV6({claimRaw:raw(c),claimMainSha:'b'.repeat(40),finalEvidenceDigest:h('final'),protectionEvidenceDigest:h('protection')});
 assert.match(comment,/dashboardEvidenceReviewed":true/);assert.match(comment,/ownerRulesetInspectionReviewed":true/);assert.match(comment,/providerHardCapUnavailableAccepted":true/);
 assert(!comment.includes(f.pre.record.accountUuid)&&!comment.includes(f.args.tokenA));

 const b='b'.repeat(40),a=c.sourceSha,z='c'.repeat(40),blob='d'.repeat(40);
 assert.throws(()=>validateFirstParentClaimSnapshots({history:[[b,a],[a,z],[z]],snapshots:[blob,null,blob],sourceSha:a,mainSha:b,claimBlob:blob}));
});

test('isolated full native GET transport verifies real local first-parent claim object and exact synthetic owner approval, no reusable native brand',async t=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process');
 const dir=await mkdtemp(join(tmpdir(),'ytmr-v6-native-claim-fixture-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const git=args=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git(['init','-q','--initial-branch=main']);git(['config','user.name','Synthetic']);git(['config','user.email','synthetic@example.invalid']);
 await writeFile(join(dir,'base.txt'),'synthetic anchor');git(['add','base.txt']);git(['commit','-q','--no-gpg-sign','-m','synthetic activation anchor']);
 const activationAnchorSha=git(['rev-parse','HEAD']);git(['checkout','-q','-b','fixture-source']);await writeFile(join(dir,'base.txt'),'synthetic tested source');git(['add','base.txt']);git(['commit','-q','--no-gpg-sign','-m','synthetic source PR head']);
 const sourceHead=git(['rev-parse','HEAD']);git(['checkout','-q','main']);git(['merge','-q','--no-ff','--no-gpg-sign','-m','synthetic source PR','fixture-source']);
 const sourceSha=git(['rev-parse','HEAD']),staticPlanDigest=h('fixture plan'),resourcePairDigest=h('fixture pair'),preTokenEvidenceDigest=h('fixture pre');
 const claimRaw=raw({version:1,kind:'ytmr-turso-read-only-one-shot-claim-v6',sourceSha,staticPlanDigest,resourcePairDigest,preTokenEvidenceDigest,dispatcherRunId:1,targetRunId:2,targetAttempt:1,environmentId:32967450417,reviewerId:182154130});
 const claim=parseNativeClaimV6(claimRaw);git(['checkout','-q','-b','fixture-claim']);await writeFile(join(dir,claim.path),claimRaw);git(['add',claim.path]);git(['commit','-q','--no-gpg-sign','-m','synthetic claim only']);const claimHead=git(['rev-parse','HEAD']);
 git(['checkout','-q','main']);git(['merge','-q','--no-ff','--no-gpg-sign','-m','synthetic claim PR','fixture-claim']);
 const mainSha=git(['rev-parse','HEAD']);git(['update-ref','refs/remotes/origin/main',mainSha]);git(['checkout','-q','--detach',sourceSha]);
 const ruleReceipt=(()=>{let n=0;return ()=>h('synthetic rule receipt '+(++n));})(),rulesets=observedRules(ruleReceipt);
 const sourceSuite=observedSuite({id:40,beforeSha:activationAnchorSha,afterSha:sourceSha,pushedAt:at-101000,rules:rulesets,receipt:ruleReceipt});
 const claimSuite=observedSuite({id:41,beforeSha:sourceSha,afterSha:mainSha,pushedAt:at-13000,rules:rulesets,receipt:ruleReceipt});
 const finalEvidenceDigest=h('fixture final'),protectionRaw=raw({version:1,kind:'ytmr-turso-native-main-protection-observation-v6',sourceSha,claimMainSha:mainSha,resourcePairDigest,
  observationReceiptDigest:ruleReceipt(),mainRuleIds:expectedMainRuleIdsV6,rulesets,supplementalRuleId:supplementalHistoryProtectionV6.id,activationAnchorSha,
  explicitEmptySupplementalBypassActors:true,existingBypassActorsPreserved:true,sourceSuite,claimSuite,deletionBlocked:true,nonFastForwardBlocked:true,observedAt:at-4000}),
  protectionEvidenceDigest=h(protectionRaw),repo='almogmaman12/Ytm-r',envName='isolated-turso-scoped-reader-v6',
  dispatcher='.github/workflows/turso-scoped-reader-v6-dispatch.yml',target='.github/workflows/turso-scoped-reader-v6-hosted.yml',compat='.github/workflows/installation-compatibility.yml';
 const env={EXPECTED_SOURCE_SHA:sourceSha,YTMR_TURSO_V6_CLAIM_MAIN_SHA:mainSha,EXPECTED_RESOURCE_PAIR_DIGEST:resourcePairDigest,YTMR_TURSO_V6_FINAL_EVIDENCE_DIGEST:finalEvidenceDigest,
  GITHUB_TOKEN:'ytmr-synthetic-fixture-token-only',YTMR_TURSO_V6_CLAIM_DIGEST:claim.digest,GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/'+target+'@refs/heads/main',
  GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTOR:'github-actions[bot]',GITHUB_TRIGGERING_ACTOR:'github-actions[bot]',
  GITHUB_SHA:sourceSha,GITHUB_RUN_ID:'2',EXPECTED_PLAN_DIGEST:staticPlanDigest,EXPECTED_DISPATCHER_RUN_ID:'1',YTMR_TURSO_V6_ARMED_TARGET_RUN_ID:'2',YTMR_TURSO_V6_ENVIRONMENT_ID:'32967450417',YTMR_TURSO_V6_REVIEWER_ID:'182154130'};
 const owner={login:'almogmaman12',type:'User',id:182154130},bot={login:'github-actions[bot]',type:'Bot'},repository={full_name:repo,id:1430753147};
 const iso=n=>new Date(n).toISOString(),stamp={source:at-100000,dispatcher:at-90000,target:at-80000,claim:at-12000};
 const comment=nativeOwnerReviewCommentV6({claimRaw,claimMainSha:mainSha,finalEvidenceDigest,protectionEvidenceDigest});
 let altered='',calls=[];
 const fake=async(url,o)=>{
  assert.equal(o.method,'GET');assert.equal(o.redirect,'error');if(/\/commits\/[a-f0-9]{40}\/pulls\?|\/pulls\/[0-9]+$/.test(url))assert.equal(o.headers.Authorization,undefined);else assert.equal(o.headers.Authorization,'Bearer ytmr-synthetic-fixture-token-only');
  const prefix='https://api.github.com/repos/'+repo+'/';assert(url.startsWith(prefix));const p=url.slice(prefix.length);calls.push(p);let v;
  if(p==='git/ref/heads/main')v={ref:'refs/heads/main',object:{type:'commit',sha:mainSha}};
  else if(p==='rules/branches/main')v=rulesets.flatMap(r=>r.activeRuleTypes.map(type=>({type,ruleset_id:r.id,ruleset_source_type:'Repository',ruleset_source:altered==='wrong-origin'?'other/repo':repo})));
  else if(p.startsWith('rulesets/rule-suites/')){
   const s=p.endsWith('/40')?sourceSuite:claimSuite;
   if(altered==='suite-omitted'){const response=new Response('{}',{status:403});Object.defineProperty(response,'url',{value:url});return response;}
   v={id:s.id,before_sha:s.beforeSha,after_sha:s.afterSha,ref:s.ref,actor_id:s.actorId,actor_name:s.actorName,repository_id:s.repositoryId,repository_name:s.repositoryName,pushed_at:iso(s.pushedAt),
    result:altered==='suite-bypass'?'bypass':'pass',rule_evaluations:s.evaluations.map(e=>({rule_source:{type:'ruleset',id:e.rulesetId,name:e.rulesetName},enforcement:e.enforcement,result:e.result,rule_type:e.ruleType}))};
  }else if(/^rulesets\/[0-9]+$/.test(p)){
   const r=rulesets.find(x=>x.id===Number(p.split('/')[1]));assert(r);
   v={id:r.id,target:r.target,enforcement:r.enforcement,source_type:r.sourceType,source:r.source,name:altered==='wrong-rule-name'?'changed rule':r.name,created_at:r.createdAt,updated_at:r.updatedAt,
    conditions:r.conditions,rules:r.rules,...(['omitted-bypass','omitted-wrong-comment'].includes(altered)?{}:{bypass_actors:altered==='nonempty-bypass'&&r.id===supplementalHistoryProtectionV6.id?[{actor_id:7,actor_type:'RepositoryRole',bypass_mode:'always'}]:r.bypassActors})};
  }else if(p.endsWith('/pulls?per_page=100')){
   const first=p.includes(sourceSha);v=[{number:first?51:52,merge_commit_sha:first?sourceSha:mainSha,state:'closed',base:{ref:'main',repo:repository}}];
  }else if(p==='pulls/51'||p==='pulls/52'){
   const first=p==='pulls/51';v={number:first?51:52,state:'closed',merged:altered==='bad-pr'?false:true,merge_commit_sha:first?sourceSha:mainSha,base:{ref:'main',repo:repository,sha:first?activationAnchorSha:sourceSha},
    head:{sha:first?sourceHead:claimHead,repo:repository},merged_by:owner,merged_at:iso(first?stamp.source-1000:stamp.claim-1000)};
  }
  else if(p.startsWith('git/commits/'))v={sha:p.slice(12),verification:{verified:true,reason:'valid'}};
  else if(p.startsWith('actions/workflows/installation-compatibility.yml/runs?')){
   const sha=p.split('head_sha=')[1].split('&')[0],first=sha===sourceSha;assert(first||sha===mainSha);
   v={total_count:1,workflow_runs:[{event:'push',head_sha:sha,head_branch:'main',repository,head_repository:repository,path:compat,status:'completed',conclusion:'success',
    id:first?21:22,check_suite_id:first?31:32,run_attempt:1,updated_at:iso((first?stamp.source:stamp.claim)+1000)}]};
  }else if(p==='check-suites/31'||p==='check-suites/32'){const first=p.endsWith('31');v={id:first?31:32,head_sha:first?sourceSha:mainSha,head_branch:'main',repository,status:'completed',conclusion:'success',app:{id:15368}};}
  else if(p.startsWith('actions/runs/21/jobs')||p.startsWith('actions/runs/22/jobs')){const first=p.includes('/21/');v={total_count:1,jobs:[{name:'Compatibility gate',status:'completed',conclusion:'success',head_sha:first?sourceSha:mainSha,run_id:first?21:22,completed_at:iso(first?stamp.source:stamp.claim)}]};}
  else if(p==='actions/runs/1'||p==='actions/runs/2'){
   const first=p.endsWith('/1');v={id:first?1:2,head_sha:sourceSha,head_branch:'main',repository,head_repository:repository,path:first?dispatcher:target,event:'workflow_dispatch',run_attempt:1,
    actor:first?owner:bot,triggering_actor:first?owner:bot,status:first?'completed':'in_progress',...(first?{conclusion:'success'}:{}),
    display_title:'Turso scoped Reader v6 '+(first?'dispatch':'hosted')+' '+resourcePairDigest+' '+staticPlanDigest,created_at:iso(first?stamp.dispatcher:stamp.target)};
  }else if(p==='actions/runs/2/jobs?per_page=10')v={total_count:1,jobs:[{name:'read',status:'in_progress',run_attempt:1,head_sha:sourceSha,run_id:2}]};
  else if(p==='environments/'+envName){
   const reviewer={id:79180994,node_id:'GA_kwDOVUePe84EuDTC',type:'required_reviewers',prevent_self_review:altered!=='self-review-allowed',reviewers:[{type:'User',reviewer:owner}]},branch={id:79180995,node_id:'GA_kwDOVUePe84EuDTD',type:'branch_policy'};
   let protection_rules=[reviewer,branch];
   if(altered==='missing-branch-marker')protection_rules=[reviewer];
   if(altered==='duplicate-branch-marker')protection_rules=[branch,branch];
   if(altered==='extra-protection')protection_rules.push({type:'wait_timer'});
   if(altered==='unknown-protection')protection_rules=[reviewer,{type:'unknown'}];
   if(altered==='malformed-branch-marker')protection_rules=[reviewer,{...branch,node_id:null}];
   if(altered==='wrong-branch-marker-id')protection_rules=[reviewer,{...branch,id:1}];
   if(altered==='wrong-reviewer-marker-id')protection_rules=[{...reviewer,id:1},branch];
   v={id:altered==='wrong-env'?3:32967450417,name:envName,can_admins_bypass:altered==='admin-bypass',deployment_branch_policy:{protected_branches:false,custom_branch_policies:true},protection_rules};
  }
  else if(p==='environments/'+envName+'/deployment-branch-policies?per_page=100')v={total_count:1,branch_policies:[{id:altered==='wrong-branch-rule'?1:73753441,name:'main',type:'branch'}]};
  else if(p==='actions/runs/2/approvals')v=[{state:'approved',user:owner,environments:[{id:32967450417,name:envName}],comment:['wrong-comment','omitted-wrong-comment'].includes(altered)?'not exact':comment}];
  else assert.fail('unplanned GitHub request');
  const response=new Response(raw(v),{status:200});Object.defineProperty(response,'url',{value:url});return response;
 };
 const args={cwd:dir,env,fetchImpl:fake,clock:()=>at,finalEvidenceDigest,protectionEvidenceDigest,protectionRaw,activationAnchorSha};
 const v=await verifySyntheticNativeClaimContractV6(args);
 assert.equal(v.status,'synthetic_native_claim_contract_verified');assert.equal(v.claimPushCompletedAt,stamp.claim);assert.equal(v.providerPermit,false);assert.equal(nativeClaimProvenanceV6(v),null);assert(calls.length<=72);
 altered='omitted-bypass';const reviewed=await verifySyntheticNativeClaimContractV6(args);
 assert.deepEqual(reviewed.ownerObservedOmittedBypassRuleIds,expectedMainRuleIdsV6);assert.equal(reviewed.providerPermit,false);assert.equal(nativeClaimProvenanceV6(reviewed),null);
 await assert.rejects(verifySyntheticNativeClaimContractV6({...args,protectionRaw:undefined}));
 for(const change of [{YTMR_TURSO_V6_ENVIRONMENT_ID:'1'},{YTMR_TURSO_V6_REVIEWER_ID:'1'},{EXPECTED_RESOURCE_PAIR_DIGEST:h('wrong pair')},{YTMR_TURSO_V6_ARMED_TARGET_RUN_ID:'999'}])await assert.rejects(verifySyntheticNativeClaimContractV6({...args,env:{...env,...change}}));
 for(const mode of ['wrong-comment','omitted-wrong-comment','nonempty-bypass','wrong-origin','wrong-rule-name','suite-bypass','bad-pr','wrong-env','admin-bypass','wrong-branch-rule','missing-branch-marker','duplicate-branch-marker','extra-protection','unknown-protection','malformed-branch-marker','wrong-branch-marker-id','wrong-reviewer-marker-id','self-review-allowed']){
  altered=mode;await assert.rejects(verifySyntheticNativeClaimContractV6(args));
 }
 altered='omitted-bypass';
 for(const edit of [p=>delete p.rulesets[2].bypassActors,p=>p.rulesets[2].bypassActors=[{actorId:7}],p=>p.explicitEmptySupplementalBypassActors=false,p=>p.rulesets[0].name='not current',p=>p.observedAt=at-60001,p=>p.claimSuite.result='bypass',p=>p.sourceSuite.evaluations=p.sourceSuite.evaluations.filter(e=>e.ruleType!=='deletion')]){
  const p=JSON.parse(protectionRaw);edit(p);const changed=raw(p);await assert.rejects(verifySyntheticNativeClaimContractV6({...args,protectionRaw:changed,protectionEvidenceDigest:h(changed)}));
 }
 altered='suite-omitted';const suiteReviewed=await verifySyntheticNativeClaimContractV6(args);assert.deepEqual(suiteReviewed.ownerObservedRuleSuiteIds,[40,41]);assert.equal(suiteReviewed.providerPermit,false);
 altered='';git(['update-ref','refs/remotes/origin/main',sourceSha]);calls=[];
 await assert.rejects(verifySyntheticNativeClaimContractV6(args));assert.deepEqual(calls,[]);
});

test('isolated exact five-request transport accepts aggregate 4096 only and rejects unknown or excess rows before further calls',async()=>{
 const {verifySyntheticFixedProbeContractV6}=await import('./cloud-turso-scoped-reader-v6.mjs');
 let count=0;const records=[];
 function synthetic(reads,omit=false){
  return async(url,o)=>{
   const i=count++;assert(url.endsWith('.turso.invalid/v2/pipeline'));assert.equal(o.method,'POST');assert.equal(o.redirect,'error');
   const b=JSON.parse(o.body);assert.equal(b.requests.length,2);assert.equal(b.requests[1].type,'close');records.push(b.requests[0].stmt.sql);
   let status=200,body={results:[]};const close={type:'ok',response:{type:'close'}};
   if(i<2){const row={affected_row_count:0,cols:[{name:'probe'}],rows:[[{type:'integer',value:'7391'}]],rows_written:0,...(omit?{}:{rows_read:reads[i]})};body.results=[{type:'ok',response:{type:'execute',result:row}},close];}
   else if(i<4)status=403;
   else body.results=[{type:'error',error:{code:'SQLITE_AUTH',message:'ATTACH denied'}},close];
   const r=new Response(raw(body),{status});Object.defineProperty(r,'url',{value:url});return r;
  };
 }
 let out=await verifySyntheticFixedProbeContractV6(synthetic([2048,2048]));
 assert.equal(out.status,'synthetic_fixed_probe_contract_verified');assert.equal(out.requests,5);assert.equal(out.meteredOwnRowsRead,4096);assert.equal(out.providerPermit,false);
 assert.deepEqual(records.slice(0,4),Array(4).fill('SELECT 7391 AS probe'));assert.match(records[4],/^ATTACH "[a-f0-9-]+" AS ytmr_scope_probe$/);
 count=0;out=await verifySyntheticFixedProbeContractV6(synthetic([2048,2049]));assert.equal(out.status,'synthetic_fixed_probe_contract_blocked');assert.equal(out.requests,2);
 count=0;out=await verifySyntheticFixedProbeContractV6(synthetic([1,1],true));assert.equal(out.status,'synthetic_fixed_probe_contract_blocked');assert.equal(out.requests,1);
 const close={type:'ok',response:{type:'close'}};
 assert.equal(verifyScopedResponseV6('attach',200,{results:[{type:'error',error:{code:'SQLITE_AUTH',message:'x'.repeat(513)}},close]}),false);
 assert.equal(verifyScopedResponseV6('attach',200,{results:[{type:'error',error:{code:'UNKNOWN',message:'ATTACH not supported'}},close]}),false);
});

test('same-boot owner prior + runner final: exactly two metadata-only phases, short-lived one-shot protected bundle',async()=>{
 const {createTursoOperatorMetadataBridge}=await import('./cloud-turso-operator-metadata-v6.js');
 const {createRunnerFinalOperatorV6}=await import('./cloud-turso-runner-final-operator-v6.mjs');
 const {validatePriorRunnerOwnerEvidenceV6,validateRunnerFreshnessBindingV6,openRunnerFinalMetadataV6}=await import('./cloud-turso-runner-freshness-v6.mjs');
 const {nativeRunnerFreshMetadataV6Enabled,verifyNativeRunnerFreshAuthorizationV6}=await import('./cloud-turso-native-claim-v6.mjs');
 const f=fixture({exactNames:true,claimForRun:81}),pre=f.pre,plan=f.plan,claim=parseNativeClaimV6(f.claimRaw);
 let wall=at-10000,mono=0,gets=0;
 const operator=createRunnerFinalOperatorV6({preTokenRaw:f.preRaw,staticPlanRaw:f.planRaw,claimRaw:f.claimRaw,claimMainSha:f.final.claimMainSha,clock:()=>wall,elapsed:()=>mono});
 assert(!operator.publicConfig.includes('private')&&!operator.publicConfig.includes(f.args.tokenA));
 const cfg=JSON.parse(operator.publicConfig),configRaw=operator.publicConfig;
 const oldPrior=validateFinalEvidenceV6(f.args);
 const group={name:'default',uuid:pre.record.groupUuid,locations:pre.record.groupLocations};
 const prod={Name:'existing',DbId:id(3),Hostname:'existing.turso.io',group:'default',parent:null,delete_protection:false,block_reads:false,block_writes:false};
 const candidates=pre.record.candidates.map(c=>({...prod,Name:c.name,DbId:c.id,Hostname:c.host})),rows=[prod,...candidates];
 const fake=async(url,o)=>{
  gets++;assert.equal(o.method,'GET');assert.equal(o.headers.Authorization,'Bearer fixture-never-real');
  const p=url.slice('https://api.turso.tech/v1/organizations/almogmaman12'.length),quota=oldPrior.record.quota;
  const values={'':{organization:{slug:'almogmaman12',plan_id:'free',overages:false,blocked_reads:false,blocked_writes:false,platform:''}},
   '/plans':{plans:[{name:'free',price:0,prices:[{value:0}],quotas:{databases:100,storage:5000000000,rowsRead:500000000,rowsWritten:10000000,bytesSynced:3000000000,groups:1,locations:1}}]},
   '/subscription':{subscription:{plan:'free',overages:false}},'/groups':{groups:[group]},'/groups/default':{group},'/databases':{databases:rows},
   '/usage':{organization:{uuid:pre.record.accountUuid,usage:{...quota.usage,groups:1,locations:1},databases:rows.map(d=>({uuid:d.DbId}))}}};
  if(p.startsWith('/databases/'))values[p]={database:candidates.find(d=>d.Name===p.slice(11))};
  assert(values[p]);return {status:200,url,redirected:false,body:new Response(raw(values[p])).body};
 };

 const env={YTMR_TURSO_V6_METADATA_OWNER_READ:'1',TURSO_ORG_SLUG:'almogmaman12',TURSO_API_TOKEN:'fixture-never-real',TURSO_DATABASE_URL:'libsql://'+prod.Hostname,
  RENDER_GIT_COMMIT:cfg.claimMainSha,YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG:configRaw};
 const open=extra=>createTursoOperatorMetadataBridge({env:{...env,...extra},clock:()=>wall,elapsed:()=>mono,fetchImpl:fake,canOperate:()=>true});
 assert.equal(open({}).enabled,false);assert.equal(open({YTMR_TURSO_V6_METADATA_RUNNER_FINAL_READ:'1',RENDER_GIT_COMMIT:cfg.sourceSha}).enabled,false);assert.equal(gets,0);
 const bridge=open({YTMR_TURSO_V6_METADATA_RUNNER_FINAL_READ:'1'});assert.equal(bridge.enabled,true);
 async function send(msg){const permit=bridge.admitHeader(msg.admissionBase64,Buffer.byteLength(msg.requestRaw));return permit?bridge.handleAdmitted(permit,msg.requestRaw):null;}
 const challenge=operator.challenge(),sealedChallenge=await send(challenge);
 assert(sealedChallenge);assert.equal(gets,0);assert.equal(operator.acceptChallenge(sealedChallenge).providerPermit,false);
 function advance(t){mono+=t-wall;wall=t;}
 advance(at-6000);const priorRequest=operator.prior(),sealedPrior=await send(priorRequest);assert(sealedPrior);assert.equal(gets,9);
 const observed=operator.acceptPrior(sealedPrior);assert.equal(observed.observation.phase,'prior');assert.equal(observed.providerPermit,false);
 assert.equal(await send(priorRequest),null);assert.equal(gets,9);
 const finalRaw=raw({...f.final,quota:observed.observation.quota,after:observed.observation.inventory,
  inventoryReceiptDigest:observed.observation.inventoryReceiptDigest,groupReceiptDigest:observed.observation.groupReceiptDigest});
 advance(at);const review=operator.prepare({finalRaw,protectionRaw:f.args.protectionRaw,tokenA:f.args.tokenA,tokenB:f.args.tokenB});
 assert.match(review.nativeReviewComment,/runnerFinalMetadataOnly\":true/);assert.equal(review.priorReceiptDigest,observed.priorReceiptDigest);
 assert(!raw(review).includes('recipientPrivateKey')&&!raw(review).includes('requestRaw')&&!raw(review).includes(f.args.tokenA));
 const bundle=JSON.parse(operator.takeProtectedBundle(review.proofDigest));assert.equal(Object.keys(bundle).length,6);
 assert(bundle.recipientPrivateKey&&bundle.freshnessRaw&&!raw(bundle).includes('requestPrivateKey'));assert(!raw(bundle).includes(f.args.tokenA));
 assert.throws(()=>operator.takeProtectedBundle(review.proofDigest));assert.throws(()=>operator.challenge());
 const now=at+70000,args={...f.args,finalRaw};
 assert.throws(()=>validateFinalEvidenceV6({...args,at:now}));
 const prior=validatePriorRunnerOwnerEvidenceV6({...args,at:now});
 const binding=validateRunnerFreshnessBindingV6({raw:bundle.freshnessRaw,pre,plan,prior,claim,at:now});
 assert.equal(binding.proofDigest,review.proofDigest);assert.equal(binding.priorReceiptDigest,observed.priorReceiptDigest);
 assert.throws(()=>validateRunnerFreshnessBindingV6({raw:bundle.freshnessRaw,pre,plan,prior,claim:{...claim,targetRunId:82},at:now}));
 assert.throws(()=>validateRunnerFreshnessBindingV6({raw:bundle.freshnessRaw,pre,plan,prior,claim,at:binding.expiresAt}));
 const altered=JSON.parse(bundle.freshnessRaw),pr=JSON.parse(altered.priorReceiptRaw);pr.observation.quota.usage.rows_read++;altered.priorReceiptRaw=raw(pr);
 assert.throws(()=>validateRunnerFreshnessBindingV6({raw:raw(altered),pre,plan,prior,claim,at:now}));
 assert.equal(nativeRunnerFreshMetadataV6Enabled,true);let forbidden=0;
 await assert.rejects(verifyNativeRunnerFreshAuthorizationV6({binding,env:{},fetchImpl:()=>{forbidden++;throw Error('must not');}}));assert.equal(forbidden,0);
 advance(now);const message={requestRaw:binding.requestRaw,admissionBase64:binding.admissionBase64},sealed=await send(message);
 assert(sealed);assert.equal(gets,18);
 const fresh=openRunnerFinalMetadataV6({binding,recipientPrivateKey:bundle.recipientPrivateKey,sealed,pre,prior,requestStartedAt:now,receivedAt:now});
 assert.equal(fresh.observedAt,now);assert.equal(fresh.providerPermit,false);
 assert.throws(()=>openRunnerFinalMetadataV6({binding,recipientPrivateKey:generateKeyPairSync('x25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),sealed,pre,prior,requestStartedAt:now,receivedAt:now}));
 assert.throws(()=>openRunnerFinalMetadataV6({binding,recipientPrivateKey:bundle.recipientPrivateKey,sealed:{...sealed,tag:Buffer.alloc(16).toString('base64url')},pre,prior,requestStartedAt:now,receivedAt:now}));
 assert.equal(await send(message),null);assert.equal(gets,18); // no sixth cleanup phase or retry
});
test('native job start accepts only actual whole-second precision ambiguity, rejects earlier second and late evidence',async()=>{
 const {verifyRunnerNativeJobStartV6}=await import('./cloud-turso-native-claim-v6.mjs');
 const base=Date.parse('2027-01-02T15:00:01Z');
 assert.equal(verifyRunnerNativeJobStartV6('2027-01-02T15:00:01Z',base+100,base+999,base+1000),true);
 assert.equal(verifyRunnerNativeJobStartV6('2027-01-02T15:00:01.999Z',base+100,base+999,base+1000),true);
 assert.throws(()=>verifyRunnerNativeJobStartV6('2027-01-02T15:00:01Z',base+1000,base+999,base+2000));
 assert.throws(()=>verifyRunnerNativeJobStartV6('2027-01-02T15:00:01.000Z',base+1,base+999,base+2000));
 assert.throws(()=>verifyRunnerNativeJobStartV6('2027-01-02T15:00:01Z',base+100,base+999,base+998));
 assert.throws(()=>verifyRunnerNativeJobStartV6('2027-01-02T15:00:02Z',base+100,base+999,base+999));
});
