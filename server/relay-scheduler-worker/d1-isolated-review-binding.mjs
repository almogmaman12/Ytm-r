// Standalone local helper. No default transport, workflow integration, cloud
// resource provisioning or mutation. The future caller must independently
// verify the protected environment rules (including disabled admin bypass).
import {createHash,timingSafeEqual} from 'node:crypto';
const REPO='almogmaman12/Ytm-r',WORKFLOW=REPO+'/.github/workflows/d1-isolated-operator.yml@refs/heads/main',ENVIRONMENT='isolated-d1-v3-temporary';
const phases=new Set(['verify-review-only','inspect-blank','upload-setup','verify-setup','execute-setup','replace-setup','verify','prepare-rehearsal','complete-rehearsal']);
const FIRST_WORKFLOW=REPO+'/.github/workflows/d1-fixed-hosted-first-operator.yml@refs/heads/main',FIRST_ENV='isolated-d1-fixed-first-v2';
const SCOPE_WORKFLOW=REPO+'/.github/workflows/d1-fixed-first-scope-operator.yml@refs/heads/main';
const SEGMENT_WORKFLOW=REPO+'/.github/workflows/d1-fixed-hosted-first-segments.yml@refs/heads/main',SEGMENT_ENV='isolated-d1-fixed-first-segments-v1';
const SEGMENT_ACTIONS=new Set(['before-activation','after-activation']);
const FIRST_ACTIONS=new Set(['inspect-blank','upload','verify',...Array.from({length:8},(_,i)=>'phase-'+i)]);
const VERSION_WORKFLOW=REPO+'/.github/workflows/d1-isolated-version-readback.yml@refs/heads/main',VERSION_ENV='isolated-d1-version-readback';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),sha=x=>createHash('sha256').update(x).digest('hex');
const nativeReviewFailures=new WeakMap();
const fail=(code='unconfirmed')=>{const e=Error('Isolated GitHub review authorization unconfirmed');nativeReviewFailures.set(e,code);return e;};
const must=(x,code='unconfirmed')=>{if(x!==true)throw fail(code);};
// GitHub began issuing stateless ghs_APPID_JWT installation tokens in
// April 2026. Do not assume legacy short token lengths. This is still a
// bounded, header-safe opaque credential; only GitHub validates it.
export function nativeGitHubTokenClass(token){
  if(typeof token!=='string'||token.length===0)return 'missing';
  if(token.length<20)return 'too_short';
  if(token.length>8192)return 'too_long';
  if(!/^[\x21-\x7e]+$/.test(token))return 'header_unsafe';
  return token.length>512?'extended_bound':'legacy_bound';
}
export const nativeGitHubTokenHeaderSafe=token=>['legacy_bound','extended_bound'].includes(nativeGitHubTokenClass(token));
export function nativeReviewDiagnostic(error){return nativeReviewFailures.get(error)??'unconfirmed';}

const integer=x=>Number.isSafeInteger(x)&&x>0;
const freezeDeep=x=>{if(x!==null&&typeof x==='object'){Object.values(x).forEach(freezeDeep);Object.freeze(x);}return x;};
// GitHub environment secrets are capped at 48 KiB; the complete envelope
// must fit before dispatch, including exact ordered receipt bytes.
const sourceLimit=48*1024,responseLimit=128*1024;
function canonical(x,depth=0){
  must(depth<=20);
  if(x===null||typeof x==='boolean'||typeof x==='string')return JSON.stringify(x);
  if(typeof x==='number'){must(Number.isSafeInteger(x)&&!Object.is(x,-0));return JSON.stringify(x);}
  if(Array.isArray(x)){must(x.length<=1024);return '['+x.map(v=>canonical(v,depth+1)).join(',')+']';}
  must(x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length<=1024);
  return '{'+Object.keys(x).sort().map(k=>{
    must(!['__proto__','prototype','constructor'].includes(k));
    return JSON.stringify(k)+':'+canonical(x[k],depth+1);
  }).join(',')+'}';
}
// The outer envelope is canonical, but the inner authorization retains
// exact ordinary JSON.stringify bytes and property insertion order. Existing
// phase receipt digests hash JSON.stringify(receipt), so sorting nested keys
// would invalidate previously verified evidence. Validate the safe tree
// independently without using its sorted representation as the receipt.
const FORMAT='ytmr-native-review-authorization-v1';
export function canonicalReviewAuthorization(doc){
  must(doc!==null&&typeof doc==='object'&&!Array.isArray(doc));
  canonical(doc); // validate bounded safe tree, discard sorted representation
  const inner=JSON.stringify(doc);
  const raw=canonical({format:FORMAT,authorizationJson:inner});
  must(Buffer.byteLength(raw)<=sourceLimit);
  return raw;
}
function approvedContext(raw,env,now,profile=false){
  const versionOnly=profile===true,fixedFirst=profile==='first-fixed',fixedSegment=profile==='first-segment',fixedScope=profile==='first-scope';
  must(typeof raw==='string'&&raw.length>0&&Buffer.byteLength(raw)<=sourceLimit,'static_missing_or_size');
  let envelope,a;
  try{envelope=JSON.parse(raw);}catch{throw fail('static_outer_json');}
  must(envelope!==null&&typeof envelope==='object'&&!Array.isArray(envelope)&&Object.keys(envelope).length===2&&envelope.format===FORMAT&&typeof envelope.authorizationJson==='string'&&raw===canonical(envelope),'static_outer_canonical');
  try{a=JSON.parse(envelope.authorizationJson);}catch{throw fail('static_inner_json');}
  // Strict inner roundtrip also rejects duplicate keys, noncanonical numbers,
  // whitespace and altered escapes, while preserving retained evidence order.
  must(a!==null&&typeof a==='object'&&!Array.isArray(a)&&JSON.stringify(a)===envelope.authorizationJson&&!Object.hasOwn(a,'githubRunId'),'static_inner_canonical_or_run_id');
  canonical(a); // validate safe tree without reordering it
  must(a.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.githubEnvironmentRulesVerified===true&&a.githubAdminBypassDisabledVerified===true&&hex(a.githubReviewNonce),'authorization_flags_or_nonce');
  if(versionOnly){
    // Version readback never needs a D1 plan or app database identifiers.
    must(a.versionReadOnly===true&&a.workerScopedTokenVerified===true&&a.blankWorkerVerified===true&&a.noRoutesOrTriggersVerified===true&&typeof a.account==='string'&&/^[a-f0-9]{32}$/.test(a.account)&&typeof a.workerId==='string'&&/^[a-f0-9]{32}$/.test(a.workerId)&&typeof a.versionId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(a.versionId)&&typeof a.workerName==='string'&&/^ytmr-d1-readback-[a-z0-9][a-z0-9-]{0,39}$/.test(a.workerName)&&a.scope==='Individual Workers Content Read-Only'&&integer(a.issuedAt)&&a.issuedAt<=now&&a.expiresAt-a.issuedAt<=30*60000&&a.githubReviewExpiresAt===a.expiresAt);
    must(!['planDigest','namespace','generation','dbIds','excludedDatabaseIds'].some(k=>Object.hasOwn(a,k)));
  }else if(!fixedScope||a.githubAction==='upload')must(hex(a.planDigest)&&hex(a.namespace)&&hex(a.generation)&&new Set([a.githubReviewNonce,a.namespace,a.generation]).size===3,'scope_plan_pins');
  if(fixedFirst){
    must(a.fixedFirstVersion===2&&hex(a.artifactDigest)&&hex(a.reviewDigest)&&a.githubReviewNonce!==a.reviewDigest&&integer(a.startAt)&&integer(a.endAt)&&a.endAt>a.startAt&&a.endAt-a.startAt<=30*60000&&a.expiresAt<=a.endAt&&a.githubReviewExpiresAt===a.expiresAt&&typeof a.githubAction==='string'&&FIRST_ACTIONS.has(a.githubAction));
    if(a.githubAction.startsWith('phase-'))must(a.ordinal===Number(a.githubAction.slice(6))&&hex(a.predecessor));
    else must(!Object.hasOwn(a,'ordinal')&&!Object.hasOwn(a,'predecessor'));
  }
  if(fixedSegment){
    must(a.fixedFirstVersion===2&&a.fixedFirstSegmentVersion===1&&hex(a.artifactDigest)&&hex(a.reviewDigest)&&a.githubReviewNonce!==a.reviewDigest&&hex(a.segmentDigest)&&integer(a.startAt)&&integer(a.endAt)&&a.endAt>a.startAt&&a.endAt-a.startAt<=30*60000&&a.expiresAt<=a.endAt&&a.githubReviewExpiresAt===a.expiresAt&&SEGMENT_ACTIONS.has(a.githubAction)&&a.segment===a.githubAction&&hex(a.predecessor)&&!Object.hasOwn(a,'ordinal')&&!Object.hasOwn(a,'quota'));
  }
  if(fixedScope){
    const discovery=['discover-blank','diagnose-blank','diagnose-native-review','diagnose-quota'].includes(a.githubAction);
    must((discovery||a.githubAction==='upload')&&a.fixedFirstVersion===2&&a.fixedFirstScopeVersion===1,'scope_action_version');
    must(hex(a.namespace)&&hex(a.generation)&&new Set([a.githubReviewNonce,a.namespace,a.generation]).size===3,'scope_namespace_generation');
    must(a.workerName==='ytmr-v3-test-'+a.generation.slice(0,20)+'-worker','scope_exact_name');
    must(a.githubReviewExpiresAt===a.expiresAt,'scope_expiry_alignment');
    must(a.noRoutesOrTriggersVerified===true&&a.soleWriterVerified===true,'scope_readonly_evidence');
    if(a.githubAction==='diagnose-quota'){
      must(a.analyticsScope==='Account Analytics Read'&&a.analyticsScopeVerified===true&&a.quotaDiagnostic?.version===1&&a.quotaDiagnostic.completeInventoryVerified===true&&a.quotaDiagnostic.deletedInventoryVerified===true&&!Object.hasOwn(a,'readScope')&&!Object.hasOwn(a,'editorScope')&&!Object.hasOwn(a,'metadataScope'),'scope_quota_diagnostic_evidence');
    }else must(a.workerScopedTokenVerified===true&&a.readScope==='Individual Workers Content Read-Only','scope_readonly_evidence');
    must(!discovery||!['workerId','planDigest','artifactDigest','quotaPolicy','expectedBlankVersion','expectedBlankDeploymentDigest'].some(k=>Object.hasOwn(a,k)),'scope_discovery_fields');
    if(['diagnose-blank','diagnose-native-review','diagnose-quota'].includes(a.githubAction))must(a.diagnosticOnly===true,'scope_diagnostic_flag');
    else must(!Object.hasOwn(a,'diagnosticOnly'));
    if(!discovery)must(hex(a.artifactDigest)&&hex(a.reviewDigest)&&integer(a.startAt)&&integer(a.endAt)&&a.endAt>a.startAt&&a.endAt-a.startAt<=30*60000&&a.expiresAt<=a.endAt&&a.editorScope==='Individual Workers Editor'&&a.editorScopedTokenVerified===true);
  }
  const workflow=fixedScope?SCOPE_WORKFLOW:fixedSegment?SEGMENT_WORKFLOW:fixedFirst?FIRST_WORKFLOW:versionOnly?VERSION_WORKFLOW:WORKFLOW,environment=fixedScope?SEGMENT_ENV:fixedSegment?SEGMENT_ENV:fixedFirst?FIRST_ENV:versionOnly?VERSION_ENV:ENVIRONMENT;
  must(a.githubRepository===REPO,'static_repository');
  must(a.githubWorkflowRef===workflow,'static_workflow_ref');
  must(a.githubEnvironmentName===environment&&integer(a.githubEnvironmentId),'static_environment');
  must(integer(a.githubReviewerId),'static_reviewer');
  must(a.githubRunAttempt==='1'&&a.githubEventName==='workflow_dispatch','static_run_event_attempt');
  must((fixedScope?['discover-blank','diagnose-blank','diagnose-native-review','diagnose-quota','upload'].includes(a.githubAction):fixedSegment?SEGMENT_ACTIONS.has(a.githubAction):fixedFirst?FIRST_ACTIONS.has(a.githubAction):versionOnly?a.githubAction==='version-readback':phases.has(a.githubAction)),'static_action');
  must(typeof a.githubSha==='string'&&/^[a-f0-9]{40}$/.test(a.githubSha),'static_sha');
  must(integer(now)&&integer(a.githubReviewExpiresAt)&&integer(a.expiresAt)&&a.githubReviewExpiresAt>now&&a.githubReviewExpiresAt<=a.expiresAt&&a.githubReviewExpiresAt-now<=30*60000,'approval_expiry');
  must(env?.GITHUB_REPOSITORY===REPO,'env_repository');
  must(env.GITHUB_WORKFLOW_REF===workflow,'env_workflow_ref');
  must(env.GITHUB_EVENT_NAME==='workflow_dispatch','env_event');
  must(env.GITHUB_REF==='refs/heads/main','env_ref');
  must(env.GITHUB_RUN_ATTEMPT==='1','env_attempt');
  must(env.GITHUB_SHA===a.githubSha,'env_sha');
  must(env.PHASE===a.githubAction,'env_phase');
  // Exact per-run immutable secret lookup. No fallback to a previously
  // edited or retained approval environment secret.
  if(fixedScope)must(hex(env.YTMR_SCOPE_APPROVAL_NONCE)&&env.YTMR_SCOPE_APPROVAL_NONCE===a.githubReviewNonce,'env_approval_nonce');
  if(fixedSegment)must(hex(env.YTMR_SEGMENT_APPROVAL_NONCE)&&env.YTMR_SEGMENT_APPROVAL_NONCE===a.githubReviewNonce,'env_approval_nonce');
  if(fixedSegment||(fixedScope&&a.githubAction==='upload')){
    // A separate immutable generation credential family carries the exact
    // synthetic HMAC across upload and both segments; each review is fresh.
    must(hex(a.githubCredentialNonce)&&new Set([a.githubCredentialNonce,a.githubReviewNonce,a.namespace,a.generation,a.reviewDigest]).size===5,'credential_scope_nonce');
    must(hex(env.YTMR_D1_CREDENTIAL_NONCE)&&env.YTMR_D1_CREDENTIAL_NONCE===a.githubCredentialNonce,'env_credential_nonce');
  }else if(fixedScope&&a.githubAction==='diagnose-quota'){
    must(hex(a.githubCredentialNonce)&&new Set([a.githubCredentialNonce,a.githubReviewNonce,a.namespace,a.generation]).size===4&&env.YTMR_D1_CREDENTIAL_NONCE===a.githubCredentialNonce,'env_quota_diagnostic_nonce');
  }else if(fixedScope)must(!Object.hasOwn(a,'githubCredentialNonce')&&!env.YTMR_D1_CREDENTIAL_NONCE,'unexpected_credential_scope');
  must(typeof env.GITHUB_RUN_ID==='string'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID),'env_run_id');
  const payload={domain:fixedScope?'YTM-ISOLATED-FIXED-FIRST-SCOPE-V1':fixedSegment?'YTM-ISOLATED-FIXED-FIRST-SEGMENT-V1':fixedFirst?'YTM-ISOLATED-FIXED-FIRST-REVIEW-V2':versionOnly?'YTM-ISOLATED-VERSION-REVIEW-V1':'YTM-ISOLATED-GITHUB-REVIEW-V1',documentDigest:sha(raw),repository:REPO,runId:env.GITHUB_RUN_ID,attempt:'1',event:'workflow_dispatch',ref:'refs/heads/main',workflowRef:workflow,sha:a.githubSha,phase:a.githubAction,environmentId:a.githubEnvironmentId,reviewerId:a.githubReviewerId,expiry:a.githubReviewExpiresAt};
  return {a,comment:(fixedScope?'ytmr-fixed-scope-v1:':fixedSegment?'ytmr-fixed-segment-v1:':fixedFirst?'ytmr-fixed-first-v2:':versionOnly?'ytmr-version-v1:':'ytmr-isolated-v1:')+sha(canonical(payload))};
}
// Calculate only the non-secret commitment after independently observing the
// exact queued run. The public approval comment is never an authorization
// credential by itself; the authenticated review record is required.
export function makeIsolatedReviewComment({staticAuthorization,env,now=Date.now}={}){
  try{return approvedContext(staticAuthorization,env,now()).comment;}catch{throw fail();}
}
async function readBounded(res,max){
  const reader=res.body?.getReader();must(!!reader);let size=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;must(size<=max);chunks.push(Buffer.from(value));}}
  catch{try{await reader.cancel();}catch{}throw fail();}
  finally{reader.releaseLock();}
  return Buffer.concat(chunks).toString('utf8');
}
function verifyRecord(records,a,expected){
  // This workflow uses one exact protected environment. No other approval,
  // rejection, additional environment, admin bypass marker or duplicate is
  // necessary or accepted. The official API has no explicit mandatory
  // bypass flag, hence independent disabled-bypass check remains essential.
  must(Array.isArray(records)&&records.length===1,'review_count');
  const r=records[0];
  must(r?.state==='approved','review_state');
  must(r?.bypassed!==true&&r?.bypass!==true&&r?.admin_bypass!==true,'review_bypass');
  must(r?.user?.id===a.githubReviewerId,'reviewer_identity');
  must(Array.isArray(r.environments)&&r.environments.length===1&&r.environments[0]?.id===a.githubEnvironmentId&&r.environments[0]?.name===a.githubEnvironmentName,'review_environment');
  must(typeof r.comment==='string'&&r.comment.length===expected.length&&/^ytmr-(?:(?:isolated|version|fixed-segment|fixed-scope)-v1|fixed-first-v2):[a-f0-9]{64}$/.test(r.comment)&&timingSafeEqual(Buffer.from(r.comment),Buffer.from(expected)),'review_comment');
}
async function verifyReview({staticAuthorization,env,token,fetchImpl,now=Date.now,timeoutMs=10000}={},versionOnly=false){
  let timer;const ac=new AbortController();
  try{
    must(typeof fetchImpl==='function'&&integer(timeoutMs)&&timeoutMs<=10000,'review_transport_config');
    const tokenClass=nativeGitHubTokenClass(token);must(nativeGitHubTokenHeaderSafe(token),'github_token_'+tokenClass);
    const {a,comment}=approvedContext(staticAuthorization,env,now(),versionOnly);
    const pin=String(env.GITHUB_RUN_ID);
    // Only one exact documented GET; only built-in GITHUB_TOKEN Actions:read
    // is required in a hypothetical future workflow. No PAT, list, write,
    // custom GitHub App, fallback destination or authentication retry.
    const request=async()=>{
      let res;try{res=await fetchImpl('https://api.github.com/repos/'+REPO+'/actions/runs/'+pin+'/approvals',{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'},signal:ac.signal});}catch{throw fail('github_http_transport');}
      const status=[400,401,403,404,405,409,422,429,500,502,503,504].includes(res?.status)?'github_http_'+res.status:'github_http_unexpected';
      must(!!res&&!res.redirected,'github_http_redirect_or_missing');
      must(res.status===200&&res.ok,status);
      let rr;try{rr=JSON.parse(await readBounded(res,responseLimit));}catch{throw fail('github_response_body_or_json');}verifyRecord(rr,a,comment);
      must(now()<a.githubReviewExpiresAt&&!ac.signal.aborted,'review_expired_after_read');
      const verified=freezeDeep({...a,githubRunId:pin});
      return verified;
    };
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(fail('github_http_timeout'));},timeoutMs);});
    return await Promise.race([request(),deadline]);
  }catch(e){throw fail(nativeReviewDiagnostic(e));}
  finally{clearTimeout(timer);ac.abort();}
}

export function verifyIsolatedGitHubReview(args){return verifyReview(args,false);}
// A distinct closed profile, not a caller-selectable environment or phase.
export function makeVersionReadbackReviewComment({staticAuthorization,env,now=Date.now}={}){
  try{return approvedContext(staticAuthorization,env,now(),true).comment;}catch{throw fail();}
}
export function verifyVersionReadbackReview(args){return verifyReview(args,true);}
export function makeFixedFirstReviewComment({staticAuthorization,env,now=Date.now}={}){
  try{return approvedContext(staticAuthorization,env,now(),'first-fixed').comment;}catch{throw fail();}
}
const fixedFirstReviewBrands=new WeakSet();
export async function verifyFixedFirstReview(args){
  const verified=await verifyReview(args,'first-fixed');
  fixedFirstReviewBrands.add(verified);
  return verified;
}
// No caller-supplied flags can confer this brand. Require the exact immutable
// verifier result object before cloning/using any provider-stage callbacks.
export function isVerifiedFixedFirstReview(approval){return fixedFirstReviewBrands.has(approval);}


const fixedSegmentReviewBrands=new WeakSet();
export function makeFixedFirstSegmentReviewComment({staticAuthorization,env,now=Date.now}={}){
  try{return approvedContext(staticAuthorization,env,now(),'first-segment').comment;}catch{throw fail();}
}
export async function verifyFixedFirstSegmentReview(args){
  const verified=await verifyReview(args,'first-segment');fixedSegmentReviewBrands.add(verified);return verified;
}
export function isVerifiedFixedFirstSegmentReview(approval){return fixedSegmentReviewBrands.has(approval);}

const fixedScopeReviewBrands=new WeakSet();
export function makeFixedFirstScopeReviewComment({staticAuthorization,env,now=Date.now}={}){
  try{return approvedContext(staticAuthorization,env,now(),'first-scope').comment;}catch{throw fail();}
}
export async function verifyFixedFirstScopeReview(args){
  const verified=await verifyReview(args,'first-scope');fixedScopeReviewBrands.add(verified);return verified;
}
export function isVerifiedFixedFirstScopeReview(approval){return fixedScopeReviewBrands.has(approval);}
