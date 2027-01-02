// Manual qualification runner source. No default network transport. Requires
// exact signed current-main, independent native GitHub review and two
// Worker-only read tokens. No provider provisioning, mutation or D1 REST SQL.
import {createHash,timingSafeEqual} from 'node:crypto';
import {buildSingleD1HostedArtifacts} from './single-d1-qualification-artifacts.mjs';
import {buildSingleD1SyntheticRecipe} from './single-d1-qualification-recipe.mjs';
import {singleD1QualificationBindings,singleD1AuthorityBindings} from './single-d1-qualification-worker.mjs';

import {rateRootName,singleD1RateIds as qualificationRateIds,singleD1RateProof,validateSingleD1RateProof} from './single-d1-isolated-rate.mjs';
import {canonical} from './native-do-isolated-qualification-plan.mjs';
import {verifyFunctionalTarget,verifiedReferences} from './single-d1-isolated-scope.mjs';
import {isolatedTargetDigest} from './single-d1-isolated-target-pin.mjs';
import {initialTargetDigest,verifyPairedD1CompleteTarget} from './single-d1-paired-blank-discovery.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),raw=JSON.stringify;
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const must=x=>{if(x!==true)throw Error('Single D1 hosted qualification unconfirmed');};
const same=(a,b)=>canonical(a)===canonical(b);
const repo='almogmaman12/Ytm-r',environment='isolated-single-d1-functional',workflow=repo+'/.github/workflows/single-d1-isolated-hosted-functional.yml@refs/heads/main';
const prefix='/qualification/single-d1/v1';
const paths=[prefix+'/seed-do',prefix+'/seed-app',prefix+'/materialize',prefix+'/readback',prefix+'/observe-do',prefix+'/reset-do',prefix+'/close-do','/v1/native-independent-authority','/v1/native-independent-application-log'];
export function validateSingleD1HostedOperatorPlan(staticPlan,env,at=Date.now()){
 must(typeof staticPlan==='string'&&Buffer.byteLength(staticPlan)<=65536);
 const x=JSON.parse(staticPlan),paired=x.version===4;
 must(canonical(x)===staticPlan&&exact(x,['version','sourceSha','recipePlanDigest','recipeInput','account','namespaceId','app','authority','artifactDigests','quotaReceiptDigest','inventoryDigest','reviewNonce','reviewerId','environmentId','localCrossScriptReviewDigest','keysDigest','readerCredentials','targetDigest','target','rateKeyProof',...(paired?['pairedSetup']:[])])&&(x.version===3||paired)&&hex(x.sourceSha,40)&&
  [x.recipePlanDigest,x.quotaReceiptDigest,x.inventoryDigest,x.reviewNonce,x.localCrossScriptReviewDigest,x.keysDigest,x.targetDigest].every(v=>hex(v))&&hex(x.account,32)&&hex(x.namespaceId,32)&&
  Number.isSafeInteger(x.reviewerId)&&x.reviewerId>0&&Number.isSafeInteger(x.environmentId)&&x.environmentId>0&&
  exact(x.artifactDigests,['app','authority'])&&Object.values(x.artifactDigests).every(v=>hex(v))&&x.artifactDigests.app!==x.artifactDigests.authority);
 for(const r of [x.app,x.authority])must(exact(r,['workerId','versionId','deploymentId','referencesDigest'])&&hex(r.workerId,32)&&uuid(r.versionId)&&uuid(r.deploymentId)&&hex(r.referencesDigest));
 must(exact(x.readerCredentials,['app','authority'])&&Object.values(x.readerCredentials).every(v=>exact(v,['digest','issuedAt','expiresAt'])&&hex(v.digest)&&Number.isSafeInteger(v.issuedAt)&&Number.isSafeInteger(v.expiresAt)&&v.expiresAt-v.issuedAt<=1200000&&v.expiresAt>v.issuedAt)&&x.readerCredentials.app.digest!==x.readerCredentials.authority.digest);
 must(x.app.workerId!==x.authority.workerId&&x.app.versionId!==x.authority.versionId&&x.app.deploymentId!==x.authority.deploymentId);
 const p=x.recipeInput;
 must(exact(p,['sourceSha','qualificationId','accountDigest','workerName','authorityWorkerName','origin','databaseId','excludedDatabaseIds','doObjectId','operationId','issuedAt','expiresAt','quota'])&&p.sourceSha===x.sourceSha&&p.accountDigest===sha(x.account)&&
  Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.issuedAt<=at&&p.expiresAt-at>=120000&&p.expiresAt-p.issuedAt===240000&&Object.values(x.readerCredentials).every(c=>c.issuedAt<=p.issuedAt&&c.expiresAt>=p.expiresAt));
 if(paired){const q=x.pairedSetup;must(hex(initialTargetDigest)&&exact(q,['initialTargetDigest','setupRunId','setupDigest','setupEnvironmentId','setupExpiresAt'])&&q.initialTargetDigest===initialTargetDigest&&verifyPairedD1CompleteTarget(x.target).completeDigest===x.targetDigest&&typeof q.setupRunId==='string'&&/^[1-9][0-9]{0,14}$/.test(q.setupRunId)&&Number.isSafeInteger(Number(q.setupRunId))&&q.setupRunId!==env?.GITHUB_RUN_ID&&hex(q.setupDigest)&&Number.isSafeInteger(q.setupEnvironmentId)&&q.setupEnvironmentId>0&&q.setupEnvironmentId!==x.environmentId&&Number.isSafeInteger(q.setupExpiresAt)&&q.setupExpiresAt>=p.expiresAt&&q.setupExpiresAt-p.issuedAt<=1200000);verifyFunctionalTarget(x,x.targetDigest);}else verifyFunctionalTarget(x,isolatedTargetDigest);validateSingleD1RateProof(x.rateKeyProof,p.qualificationId);
 must(env.GITHUB_REPOSITORY===repo&&env.GITHUB_WORKFLOW_REF===workflow&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===x.sourceSha&&env.EXPECTED_SOURCE_SHA===x.sourceSha&&env.EXPECTED_PLAN_DIGEST===sha(staticPlan)&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_ACTOR==='github-actions[bot]'&&env.GITHUB_TRIGGERING_ACTOR==='github-actions[bot]'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID||''));
 const reviewComment='ytmr-single-d1-functional-v'+(paired?'4':'3')+':'+sha(canonical({domain:'YTMR-SINGLE-D1-NATIVE-REVIEW-V'+(paired?'4':'3'),planDigest:sha(staticPlan),repo,workflow,environment,run:env.GITHUB_RUN_ID,attempt:'1',sha:x.sourceSha,environmentId:x.environmentId,reviewerId:x.reviewerId,expiry:p.expiresAt,targetDigest:x.targetDigest}));
 return {plan:x,reviewComment,planDigest:sha(staticPlan),paired};
}
export function verifySingleD1WorkerVersion(v,{metadata,script,vars,secrets,bindings,namespaceId,authorityWorkerName,workerName,appDatabaseId,qualificationId,authorityOnly}){
 must(v?.id===metadata.versionId&&(authorityOnly?v.migration_tag==='single-d1-authority-v1':!v.migration_tag)&&v.main_module==='worker.mjs'&&v.compatibility_date==='2026-12-25'&&same(v.compatibility_flags,['nodejs_compat'])&&Array.isArray(v.modules)&&v.modules.length===1);
 const m=v.modules[0],bytes=Buffer.from(m.content_base64||'','base64');
 must(m.name==='worker.mjs'&&m.content_type==='application/javascript+module'&&bytes.toString('base64')===m.content_base64&&sha(bytes)===script.digest);
 must(Array.isArray(v.bindings)&&v.bindings.length===bindings.length&&new Set(v.bindings.map(x=>x.name)).size===bindings.length&&v.bindings.every(b=>bindings.includes(b.name)));
 for(const [name,text] of Object.entries(vars)){const b=v.bindings.find(y=>y.name===name);must(b?.type==='plain_text'&&b.text===text);}
 for(const name of Object.keys(secrets)){const b=v.bindings.find(y=>y.name===name);must(b?.type==='secret_text'&&!Object.hasOwn(b,'text')&&!Object.hasOwn(b,'value'));}
 const d=v.bindings.find(y=>y.name==='D1_SINGLE_APP');
 if(authorityOnly)must(!d&&v.bindings.every(b=>b.type!=='d1'));
 else must(d?.type==='d1'&&(d.database_id??d.id)===appDatabaseId&&(d.id===undefined||d.id===appDatabaseId)&&(d.database_id===undefined||d.database_id===appDatabaseId)&&v.bindings.filter(b=>b.type==='d1').length===1);
 const n=v.bindings.find(y=>y.name==='NATIVE_AUTHORITY_DO');
 must(n?.type==='durable_object_namespace'&&n.class_name==='SingleD1QualificationAuthority'&&n.namespace_id===namespaceId&&
  (authorityOnly?(!n.script_name||n.script_name===workerName):n.script_name===authorityWorkerName)&&!n.environment&&!n.dispatch_namespace);
 const ids=qualificationRateIds(qualificationId);
 for(const [name,id] of [['NATIVE_AUTHORITY_RATE_LIMITER',ids[0]],['NATIVE_APP_LOG_RATE_LIMITER',ids[1]]]){
  const b=v.bindings.find(y=>y.name===name);must(b?.type==='ratelimit'&&b.namespace_id===id&&b.simple?.limit===100&&b.simple?.period===60&&(exact(b.simple,['limit','period'])||exact(b.simple,['limit','period','mitigation_timeout'])&&b.simple.mitigation_timeout===0));
 }
 if(Object.hasOwn(v,'env')){must(exact(v.env,bindings));for(const {name,...payload} of v.bindings)must(same(v.env[name],payload));}
 must(!v.assets&&(!v.containers||Array.isArray(v.containers)&&v.containers.length===0)&&(!v.usage_model||v.usage_model==='standard'));
}
async function body(r,limit=2*1024*1024){
 const reader=r.body?.getReader();must(!!reader);let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;must(size<=limit);chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
export async function runSingleD1HostedQualification({staticPlan,env,githubToken,appReadToken,authorityReadToken,syntheticKeys,fetchImpl,now=Date.now}={}){
 let stage='plan',providerCalls=0,workerCalls=0,admittedPlan=false;const checks=[];
 try{
  must(typeof fetchImpl==='function'&&[githubToken,appReadToken,authorityReadToken].every(x=>typeof x==='string'&&x.length>=20)&&new Set([githubToken,appReadToken,authorityReadToken]).size===3);
  const context=validateSingleD1HostedOperatorPlan(staticPlan,env,now()),x=context.plan,p=x.recipeInput;admittedPlan=true;
  const keys=JSON.parse(syntheticKeys);must(raw(keys)===syntheticKeys&&sha(syntheticKeys)===x.keysDigest&&sha(appReadToken)===x.readerCredentials.app.digest&&sha(authorityReadToken)===x.readerCredentials.authority.digest);
  const { [rateRootName]:rateRoot,...recipeKeys}=keys;must(same(singleD1RateProof(rateRoot,p.qualificationId),x.rateKeyProof));const recipe=await buildSingleD1SyntheticRecipe({...p,keys:recipeKeys,now});must(recipe.planDigest===x.recipePlanDigest);
  const artifacts=await buildSingleD1HostedArtifacts();must(artifacts.app.digest===x.artifactDigests.app&&artifacts.authority.digest===x.artifactDigests.authority);checks.push('exact_artifacts');
  const started=now();let lastAt=started;
  async function request(url,opts,cap=2*1024*1024){
   const at=now();must(Number.isSafeInteger(at)&&at>=lastAt&&at>=p.issuedAt&&at<p.expiresAt&&at-started<120000);lastAt=at;
   const r=await fetchImpl(url,{...opts,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(8000,p.expiresAt-at,120000-(at-started)))});
   must(r?.redirected!==true&&(!r.url||r.url===url));const b=await body(r,cap);return new Response(b,{status:r.status,headers:r.headers});
  }
  const get=async(url,token,cap=2*1024*1024)=>{const r=await request(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'}},cap);must(r.status===200);return r.json();};
  const gh='https://api.github.com/repos/'+repo+'/';let ghCalls=0; const github=path=>{must(++ghCalls<=10);return get(gh+path,githubToken,512*1024);};
  stage='native_environment_policy';const policy=await github('environments/'+environment);must(policy.id===x.environmentId&&policy.name===environment&&policy.can_admins_bypass===false&&policy.deployment_branch_policy?.protected_branches===false&&policy.deployment_branch_policy?.custom_branch_policies===true&&policy.protection_rules?.length===1);const rr=policy.protection_rules[0];must(rr.type==='required_reviewers'&&rr.prevent_self_review===true&&rr.reviewers?.length===1&&rr.reviewers[0].type==='User'&&rr.reviewers[0].reviewer?.id===x.reviewerId);const branches=await github('environments/'+environment+'/deployment-branch-policies');must(branches.total_count===1&&branches.branch_policies?.length===1&&branches.branch_policies[0].name==='main'&&branches.branch_policies[0].type==='branch');
  stage='native_review';const approvals=await github('actions/runs/'+env.GITHUB_RUN_ID+'/approvals');
  must(Array.isArray(approvals)&&approvals.length===1);const a=approvals[0];
  must(a.state==='approved'&&a.bypass!==true&&a.admin_bypass!==true&&a.bypassed!==true&&a.user?.id===x.reviewerId&&a.environments?.length===1&&a.environments[0].id===x.environmentId&&a.environments[0].name===environment&&typeof a.comment==='string'&&a.comment.length===context.reviewComment.length&&timingSafeEqual(Buffer.from(a.comment),Buffer.from(context.reviewComment)));checks.push('native_independent_review');
  stage='main';const main=await github('git/ref/heads/main');must(main.ref==='refs/heads/main'&&main.object?.type==='commit'&&main.object.sha===x.sourceSha);const commit=await github('git/commits/'+x.sourceSha);must(commit.sha===x.sourceSha&&commit.verification?.verified===true&&commit.verification.reason==='valid');checks.push('exact_current_main');
  if(context.paired){stage='paired_native_setup';const q=x.pairedSetup,prior=await github('actions/runs/'+q.setupRunId),bot=v=>v?.login==='github-actions[bot]'&&v.type==='Bot',setupWorkflow='.github/workflows/single-d1-isolated-provision.yml',setupEnvironment='isolated-single-d1-provisioning';must(String(prior.id)===q.setupRunId&&prior.head_sha===x.sourceSha&&prior.head_branch==='main'&&prior.repository?.full_name===repo&&prior.head_repository?.full_name===repo&&prior.path===setupWorkflow&&prior.event==='workflow_dispatch'&&prior.run_attempt===1&&prior.status==='completed'&&prior.conclusion==='success'&&bot(prior.actor)&&bot(prior.triggering_actor)&&prior.display_title==='Isolated single D1 provision '+q.setupDigest);const expected='ytmr-single-d1-provision-v4:'+sha(canonical({domain:'YTMR-SINGLE-D1-PROVISION-REVIEW-V4',planDigest:q.setupDigest,repo,workflow:setupWorkflow,environment:setupEnvironment,run:q.setupRunId,attempt:'1',sha:x.sourceSha,environmentId:q.setupEnvironmentId,reviewerId:x.reviewerId,expiry:q.setupExpiresAt,targetDigest:x.targetDigest}));const a=await github('actions/runs/'+q.setupRunId+'/approvals');must(Array.isArray(a)&&a.length===1&&a[0].state==='approved'&&a[0].bypass!==true&&a[0].bypassed!==true&&a[0].admin_bypass!==true&&a[0].user?.id===x.reviewerId&&a[0].environments?.length===1&&a[0].environments[0].id===q.setupEnvironmentId&&a[0].environments[0].name===setupEnvironment&&typeof a[0].comment==='string'&&Buffer.byteLength(a[0].comment)===Buffer.byteLength(expected)&&timingSafeEqual(Buffer.from(a[0].comment),Buffer.from(expected)));const j=await github('actions/runs/'+q.setupRunId+'/jobs?per_page=10');must(j?.total_count===1&&Array.isArray(j.jobs)&&j.jobs.length===1&&j.jobs[0].run_id===Number(q.setupRunId)&&j.jobs[0].run_attempt===1&&j.jobs[0].head_sha===x.sourceSha&&j.jobs[0].name==='provision'&&j.jobs[0].status==='completed'&&j.jobs[0].conclusion==='success'&&typeof j.jobs[0].completed_at==='string'&&Number.isSafeInteger(Date.parse(j.jobs[0].completed_at))&&Date.parse(j.jobs[0].completed_at)<=p.issuedAt);checks.push('paired_setup_native_provenance');}
  async function metadata(which){
   const auth=which==='authority',m=x[which],name=auth?p.authorityWorkerName:p.workerName,token=auth?authorityReadToken:appReadToken,base='https://api.cloudflare.com/client/v4/accounts/'+x.account+'/workers/';
   const allowed=['workers/'+m.workerId,'scripts/'+name+'/deployments?page=1&per_page=1','workers/'+m.workerId+'/versions/'+m.versionId+'?include=modules','scripts/'+name+'/schedules'];
   const read=async path=>{must(allowed.includes(path)&&++providerCalls<=16);const r=await get(base+path,token);must(r.success===true&&!!r.result&&(!Object.hasOwn(r,'errors')||Array.isArray(r.errors)&&r.errors.length===0));return r.result;};
   const w=await read(allowed[0]),refs=w.references;
   must(w.id===m.workerId&&w.name===name&&w.subdomain?.enabled===!auth&&w.subdomain?.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&Array.isArray(w.tail_consumers)&&w.tail_consumers.length===0&&refs&&verifiedReferences(refs,{target:x.target,authorityOnly:auth,linked:true,namespaceId:x.namespaceId})===m.referencesDigest);
   if(!auth)must(w.subdomain.url===p.origin);
   const d=await read(allowed[1]);must(d.deployments?.length===1&&d.deployments[0].id===m.deploymentId&&d.deployments[0].versions?.length===1&&d.deployments[0].versions[0].version_id===m.versionId&&d.deployments[0].versions[0].percentage===100);
   verifySingleD1WorkerVersion(await read(allowed[2]),{metadata:m,script:artifacts[which],vars:auth?recipe.authorityVars:recipe.appVars,secrets:{...(auth?recipe.authoritySecrets:recipe.appSecrets),[rateRootName]:rateRoot},bindings:[...(auth?singleD1AuthorityBindings:singleD1QualificationBindings),rateRootName],namespaceId:x.namespaceId,authorityWorkerName:p.authorityWorkerName,workerName:name,appDatabaseId:p.databaseId,qualificationId:p.qualificationId,authorityOnly:auth});
   const s=await read(allowed[3]);must(Array.isArray(s.schedules)&&s.schedules.length===0);
  }
  stage='metadata_before';await metadata('app');await metadata('authority');checks.push('exact_two_versions_one_d1_no_authority_app_db');
  const worker=async(url,o)=>{must(new URL(url).origin===p.origin&&!new URL(url).search&&!new URL(url).hash&&paths.includes(new URL(url).pathname)&&o.method==='POST'&&++workerCalls<=32);const headers=new Headers(o.headers);headers.set('x-qualification-token',keys.SINGLE_D1_TOKEN);return request(url,{...o,headers},262144);};
  const post=async(path,payload)=>worker(p.origin+prefix+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:typeof payload==='string'?payload:raw(payload)});
  stage='seed_do';let response=await post('seed-do',recipe.seedRaw);must(response.status===200);
  must(await recipe.createAuthorityRead(worker).readCommittedAuthority()===recipe.plan.authorityRaw);checks.push('native_committed_d1_owner_read');
  stage='rate_key_proof';const rateObservation=await post('observe-do',{});must(rateObservation.status===200);const rateState=await rateObservation.json();must(rateState.objectId===p.doObjectId&&same(rateState.rateKeyProof,x.rateKeyProof)&&rateState.application?.phase==='baseline'&&rateState.application.digest===recipe.baseline.headDigest);checks.push('private_counter_key_isolation_verified');
  stage='seed_app';response=await post('seed-app',recipe.reqProofs(recipe.baseline));must(response.status===200&&(await response.json()).status==='synthetic_seed_verified');checks.push('18_table_seed_native_digest');
  const s=recipe.slot();let latest=recipe.baseline;
  const observeLatest=async head=>{if(BigInt(head.index)>BigInt(latest.index)){if(head.index===s.indices.intent)s.decodeIntent(head);else if(head.index!==s.indices.result)must(false);latest=head;}return latest;};
  stage='accepted_intent';let log=recipe.openLog({fetchImpl:worker,latest,observeLatest}),accepted=await log.admit();must(accepted.state==='intent');latest=accepted.intentHead;checks.push('independent_do_encrypted_intent');
  stage='materialize';try{await post('materialize',recipe.reqProofs(latest));}catch{/* Never retry. Only exact independent native readback can disambiguate. */}
  stage='readback';response=await post('readback',recipe.reqProofs(latest));must(response.status===200);const native=await response.json();
  must(native.status==='native_commit_readback_verified'&&native.revision==='101'&&native.applicationAck===false&&native.productionEligible===false&&same(s.decodeResult(native.encryptedResult,latest).nativeResult,native.nativeReceipt));checks.push('native_guarded_atomic_effect_encrypted_receipt_readback');
  stage='finalize';log=recipe.openLog({fetchImpl:worker,latest,observeLatest});accepted=await log.admit();must(accepted.state==='intent');const done=await log.finalize(accepted.admission,native.nativeReceipt);
  must(done.state==='result');latest=done.resultHead;checks.push('independent_result_verified');
  stage='do_restart';
  const observed=await post('observe-do',{});must(observed.status===200);const before=await observed.json();
  must(before.objectId===p.doObjectId&&same(before.rateKeyProof,x.rateKeyProof)&&/^[a-f0-9]{32}$/.test(before.boot)&&before.application?.phase==='result'&&before.application.digest===latest.headDigest&&before.resetMarkerPresent===false);
  try{await post('reset-do',{authorityHeadDigest:before.authority.digest,appHeadDigest:latest.headDigest});}catch{/* Expected possible abort response loss. Never retry. */}
  const restarted=await post('observe-do',{});must(restarted.status===200);const after=await restarted.json();
  must(after.objectId===before.objectId&&same(after.rateKeyProof,x.rateKeyProof)&&after.boot!==before.boot&&after.resetMarkerPresent===true&&same(after.authority,before.authority)&&same(after.application,before.application));checks.push('same_do_object_new_constructor_durable_heads');
  stage='repeat_readback';response=await post('readback',recipe.reqProofs(latest));must(response.status===200&&(await response.json()).revision==='101');checks.push('same_native_revision_no_duplicate');
  stage='close';response=await post('close-do',{authorityHeadDigest:after.authority.digest,appHeadDigest:latest.headDigest});
  must(response.status===200&&(await response.json()).closed===true);must((await post('observe-do',{})).status===404);checks.push('isolated_do_closed');
  stage='metadata_after';await metadata('app');await metadata('authority');checks.push('metadata_unchanged');
  // An actual hosted Worker isolate eviction/restart cannot be forced by this
  // API; the separately reviewed local cross-script restart is not hosted
  // evidence. Never imply full 18/68/9 or cleanup solely from this runner.
  return {status:'narrow_native_d1_functional_passed_cleanup_pending',checks,workerCalls,providerCalls,full18_68_9Certified:false,hostedDoRestartVerified:true,hostedRelayColdRestartVerified:false,cleanupRequired:true,productionEligible:false,applicationAck:false};
 }catch{return {status:stage+'_unconfirmed',checks,workerCalls,providerCalls,cleanupRequired:admittedPlan||providerCalls>0||workerCalls>0,full18_68_9Certified:false,hostedColdRestartVerified:false,productionEligible:false,applicationAck:false};}
}
