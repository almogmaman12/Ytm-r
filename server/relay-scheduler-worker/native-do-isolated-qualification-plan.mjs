// Exact source/artifact and hosted evidence plan. Pure validation + local
// file packaging only. No provider call, credentials, resource creation,
// deployment, hosted dispatch, or production activation in this module.
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {qualificationRateKeyPolicyDigest,qualificationRateIds} from './native-do-isolated-qualification-worker.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const fail=()=>Error('Isolated native DO qualification plan unconfirmed');
const must=x=>{if(x!==true)throw fail();};
const REPO='almogmaman12/Ytm-r',WORKFLOW=REPO+'/.github/workflows/native-do-isolated-hosted-functional.yml@refs/heads/main',ENV='isolated-native-do-functional';
export const baseSourceCommit='c183b29497fc0a6cdcd047404e69b0b72e663610';
const sourceFiles=Object.freeze([
 ['relay-scheduler-worker/native-do-isolated-qualification-worker.mjs','ESModule',null],
 ['relay-scheduler-worker/native-do-isolated-qualification-fixture.mjs','ESModule',null],
 ['relay-scheduler-worker/native-independent-authority-do.mjs','ESModule','6e3a0027199fdc8671be69681732035890e6065578e4cb51e89248f7d5ecdfb3'],
 ['relay-scheduler-worker/native-independent-application-log-do.mjs','ESModule','dc5af878c1ae67e3bf6b8c383b8d9205837e743cde51d4a1b1a1b22a40c02109'],
 ['cloud-witness-journal.mjs','ESModule','c616e971e5a99bbe9255590831375d457d356b27d5e2e0219b1ff3163eba8740'],
 ['cloud-native-write-log-protocol.js','CommonJS','15963ddc503aa5e03124be569350d17c9023896a0977a933db12c2151acd19b0'],
 ['cloud-portable.js','CommonJS','3f28ea62f076eadb8235cd63bd1c76788fb9b1b192a4d824b1169a34991cc327']
]);
export const mainModule=sourceFiles[0][0];
export const deploymentRules=Object.freeze({compatibilityDate:'2026-12-25',compatibilityFlags:Object.freeze(['nodejs_compat']),mainModule,
 className:'IsolatedQualificationAuthority',migrationTag:'v1',namespaceType:'sqlite',applicationDatabases:0,cron:0,routes:0,previewUrls:false,logpush:false,observability:false,
 bindingNames:Object.freeze(['NATIVE_AUTHORITY_DO','NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER']),noBundle:true,rateKeyPolicyDigest:qualificationRateKeyPolicyDigest()});
export const bounds=Object.freeze({maxWindowMs:20*60000,maxWorkerRequests:80,maxAuthorityChargedRequests:48,maxAuthorityReservedReads:48*4096,maxAuthorityReservedWrites:48*64,
 maxStorageBytes:1024*1024,maxDoActiveDurationMs:120000,maxProviderMetadataGets:12,maxResetAttempts:1,maxSeedAttempts:1,maxCloseAttempts:1,maxVersionDeployments:2});
export function canonical(x,depth=0){
 must(depth<=18);
 if(x===null||typeof x==='string'||typeof x==='boolean')return JSON.stringify(x);
 if(typeof x==='number'){must(Number.isSafeInteger(x)&&!Object.is(x,-0));return JSON.stringify(x);}
 if(Array.isArray(x)){must(x.length<=128&&Object.keys(x).length===x.length&&Array.from({length:x.length},(_,i)=>Object.hasOwn(x,i)).every(Boolean));return '['+x.map(v=>canonical(v,depth+1)).join(',')+']';}
 must(x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length<=128);
 return '{'+Object.keys(x).sort().map(k=>{must(!['__proto__','constructor','prototype'].includes(k));return JSON.stringify(k)+':'+canonical(x[k],depth+1);}).join(',')+'}';
}
export async function buildQualificationArtifact({serverRoot,outputDir,checkoutSha}={}){
 must(typeof serverRoot==='string'&&typeof outputDir==='string'&&hex(checkoutSha,40));
 const root=resolve(serverRoot),out=resolve(outputDir);must(root!==out&&!out.startsWith(root+'/'));
 const modules=[];await mkdir(out,{recursive:true});
 for(const [path,type,pin] of sourceFiles){const bytes=await readFile(join(root,path));must(bytes.length<=256*1024&&(!pin||sha(bytes)===pin));const dst=join(out,path);await mkdir(dirname(dst),{recursive:true});await writeFile(dst,bytes);modules.push({name:path,type,bytes:bytes.length,sha256:sha(bytes)});}
 const artifact={format:'ytmr-native-do-isolated-artifact-v1',checkoutSha,baseSourceCommit,modules,rules:deploymentRules,bounds,productionEligible:false,authorityGranted:false,applicationAck:false,hostedQualificationComplete:false};
 const raw=canonical(artifact),digest=sha(raw);await writeFile(join(out,'artifact-manifest.json'),raw+'\n');await writeFile(join(out,'artifact-manifest.sha256'),digest+'\n');
 return Object.freeze({digest,modules:modules.length,artifact,hostedQualificationComplete:false});
}
// Actual functional workflow requires a separately reviewed future operator.
// This canonical plan binds the exact future run and native approval comment.
const flags=['isolatedOnly','syntheticOnly','freePlanVerified','scopedTokenVerified','zeroApplicationDatabaseBindingsVerified','noProductionCredentialsVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','soleWriterVerified','cleanupPlanApproved'];
const resourceFields=['account','workerId','workerName','accountSubdomain','namespaceId','objectId','versionId','deploymentId'];
const planFields=['format','artifactDigest','sourceSha','scope','qualificationId','issuedAt','expiresAt','seedDigest','publicBindingsDigest','secretBindingDigests','resource','quota','reviewNonce','environmentId','reviewerId','rateKeyProof',...flags];
const secretNames=['QUAL_TOKEN','QUAL_RATE_ROOT','NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'];
const quotaFields=['remainingWorkerRequests','remainingDoRequests','remainingDoReadRows','remainingDoWriteRows','remainingStorageBytes','remainingDurationMs','periodResetAt','observedAt','receiptDigest'];
export function validateQualificationRateKeyProof(proof,qualificationId,active){
 const ids=qualificationRateIds(qualificationId),channels=active?['admin','authority','application']:['admin'];
 must(new Set(ids).size===2&&exact(proof,['format','policyDigest','namespaceIds','commitments'])&&proof.format==='ytmr-isolated-do-rate-key-proof-v2'&&proof.policyDigest===qualificationRateKeyPolicyDigest()&&exact(proof.namespaceIds,['authority','application'])&&proof.namespaceIds.authority===ids[0]&&proof.namespaceIds.application===ids[1]&&exact(proof.commitments,channels)&&Object.values(proof.commitments).every(x=>hex(x))&&new Set(Object.values(proof.commitments)).size===channels.length);return proof;
}
export function validateHostedQualificationPlan(staticPlan,env,now=Date.now()){
 must(typeof staticPlan==='string'&&Buffer.byteLength(staticPlan)<=16384&&positive(now));const p=JSON.parse(staticPlan);
 must(exact(p,planFields)&&staticPlan===canonical(p)&&p.format==='ytmr-native-do-isolated-functional-plan-v3'&&flags.every(k=>p[k]===true)&&
  hex(p.artifactDigest)&&hex(p.sourceSha,40)&&p.scope==='Individual Workers Content Read-Only'&&hex(p.qualificationId)&&hex(p.seedDigest)&&hex(p.publicBindingsDigest)&&hex(p.reviewNonce)&&positive(p.environmentId)&&positive(p.reviewerId)&&
  positive(p.issuedAt)&&positive(p.expiresAt)&&p.issuedAt<=now&&now<p.expiresAt&&p.expiresAt-p.issuedAt<=bounds.maxWindowMs&&p.expiresAt-now>=120000);
 validateQualificationRateKeyProof(p.rateKeyProof,p.qualificationId,true);
 const r=p.resource;must(exact(r,resourceFields)&&[r.account,r.workerId,r.namespaceId].every(x=>hex(x,32))&&new Set([r.account,r.workerId,r.namespaceId]).size===3&&hex(r.objectId)&&uuid(r.versionId)&&uuid(r.deploymentId)&&
  /^ytmr-do-qualification-[a-z0-9][a-z0-9-]{0,32}$/.test(r.workerName)&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(r.accountSubdomain));
 must(exact(p.secretBindingDigests,secretNames)&&Object.values(p.secretBindingDigests).every(x=>hex(x))&&new Set(Object.values(p.secretBindingDigests)).size===secretNames.length);
 const q=p.quota;must(exact(q,quotaFields)&&hex(q.receiptDigest)&&positive(q.observedAt)&&q.observedAt<=now&&now-q.observedAt<=15*60000&&positive(q.periodResetAt)&&q.periodResetAt>p.expiresAt&&
  positive(q.remainingWorkerRequests)&&q.remainingWorkerRequests>=bounds.maxWorkerRequests*2&&positive(q.remainingDoRequests)&&q.remainingDoRequests>=bounds.maxWorkerRequests*2&&
  positive(q.remainingDoReadRows)&&q.remainingDoReadRows>=bounds.maxAuthorityReservedReads*2&&positive(q.remainingDoWriteRows)&&q.remainingDoWriteRows>=bounds.maxAuthorityReservedWrites*2&&
  positive(q.remainingStorageBytes)&&q.remainingStorageBytes>=bounds.maxStorageBytes*2&&positive(q.remainingDurationMs)&&q.remainingDurationMs>=bounds.maxDoActiveDurationMs*2);
 must(env?.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===WORKFLOW&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===p.sourceSha&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID||''));
 const comment='ytmr-native-do-functional-v1:'+sha(canonical({domain:'YTM-NATIVE-DO-FUNCTIONAL-NATIVE-REVIEW-V1',planDigest:sha(staticPlan),repo:REPO,workflow:WORKFLOW,environment:ENV,run:env.GITHUB_RUN_ID,attempt:'1',sha:p.sourceSha,environmentId:p.environmentId,reviewerId:p.reviewerId,expiry:p.expiresAt}));
 return Object.freeze({planDigest:sha(staticPlan),reviewComment:comment,origin:'https://'+r.workerName+'.'+r.accountSubdomain+'.workers.dev',environment:ENV,expiresAt:p.expiresAt,providerCallsAuthorized:false});
}
// A complete later hosted run must provide all these observed conditions;
// this is an acceptance checklist, not a signature or claim of execution.
export const requiredEvidenceSteps=Object.freeze([
 'native_github_review_verified','exact_current_main_verified','exact_worker_active_version_and_modules','exact_single_sqlite_do_two_rate_limit_bindings_no_app_db','private_counter_key_isolation_proved','zero_cron_routes_logs_or_preview','free_quota_headroom_before','exact_synthetic_seed_once','signed_authority_read','typed_opaque_intent_append','same_uuid_duplicate_no_second_row','same_uuid_different_commitment_denied','open_intent_blocks_authority_cas','encrypted_synthetic_result_append','lost_ack_readback_no_duplicate','same_object_abort_observed','different_constructor_boot_same_durable_heads','stale_owner_delayed_result_denied','exact_numeric_suffix_9_10_11','bounded_private_quota_guard_denial','opaque_metadata_no_plain_scope_uuid_time','free_quota_headroom_after','qualification_closed','cleanup_worker_namespace_and_token_verified']);
