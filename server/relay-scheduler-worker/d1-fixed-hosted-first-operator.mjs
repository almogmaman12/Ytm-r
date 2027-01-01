// Closed provider operator for the separate first-fixed-v2 artifact. No
// production scope, generic management API, routes, cron, database query API,
// resource creation/deletion or automatic invocation. Explicit caller passes
// a freshly verified native review in the CLI below.
import {createHash} from 'node:crypto';
import {prepareFirstHostedGroupArtifact} from './d1-fixed-hosted-first-bundle.mjs';
import {firstHostedGroupPath} from '../cloud-d1-fixed-hosted-first-worker.mjs';
import {isVerifiedFixedFirstReview,isVerifiedFixedFirstSegmentReview,isVerifiedFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
import {observeFixedScopeUploadQuota} from './d1-fixed-first-segment-quota.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x)),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x),sub=x=>typeof x==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x),tokenOK=x=>typeof x==='string'&&x.length>=20&&x.length<=512&&!/\s/.test(x);
const fail=()=>Error('Fixed first hosted operator unconfirmed; quarantine scope; no retry'),must=x=>{if(x!==true)throw fail();};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const names=['D1_V3_APP_DB','D1_V3_CONTROL_DB','D1_V3_AUTHORITY_DB'];
const fields=['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'];
const safeStatus=n=>[401,403,404,405,429,500,502,503,504].includes(n)?'http_'+n:'http_unknown';
const failures=new WeakMap();
export const fixedFirstDiagnostic=e=>failures.get(e)??'unconfirmed';
function error(stage,reason){const e=fail();failures.set(e,stage+'.'+reason);return e;}
async function bounded(res,max){
 const reader=res.body?.getReader();must(!!reader);let bytes=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;must(bytes<=max);chunks.push(Buffer.from(value));}}
 catch{await reader.cancel().catch(()=>{});throw fail();}finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
function validatedApproval(a,p,now){
 const d=p.descriptor,plan=p.plan,t=now();
 must(a?.fixedFirstVersion===2&&a.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.independentReviewVerified===true&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.workerScopedTokenVerified===true&&a.readScope==='Individual Workers Content Read-Only'&&a.artifactDigest===p.artifactDigest&&a.planDigest===plan.planDigest&&a.reviewDigest===plan.reviewDigest&&a.namespace===plan.namespace&&a.generation===plan.generation&&a.startAt===plan.startAt&&a.endAt===plan.endAt&&id(a.account)&&a.accountDigest===hash(a.account)&&id(a.workerId)&&sub(a.accountSubdomain)&&a.workerName===d.worker&&a.url==='https://'+d.worker+'.'+a.accountSubdomain+'.workers.dev'+firstHostedGroupPath);
 must(Array.isArray(a.databaseIds)&&a.databaseIds.length===3&&a.databaseIds.every(uuid)&&new Set(a.databaseIds).size===3&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length>0&&a.excludedDatabaseIds.every(uuid)&&a.databaseIds.every(x=>!a.excludedDatabaseIds.includes(x))&&Number.isSafeInteger(a.expiresAt)&&a.expiresAt===a.githubReviewExpiresAt&&t<a.expiresAt&&a.expiresAt<=plan.endAt&&/^[1-9][0-9]{0,18}$/.test(a.githubRunId)&&a.githubRunAttempt==='1');
 // dashboard ID inventory, exact free-plan account, sole operator, unrelated
 // bindings/routes and seeded setup independently evidenced before execution.
 must(hex(a.inventoryDigest)&&hex(a.routeEvidenceDigest)&&hex(a.freePlanEvidenceDigest)&&hex(a.setupEvidenceDigest)&&a.setupVerified===true&&a.setupDigest===d.setupDigest);
 return freeze(structuredClone(a));
}
async function regenerateFixedFirstArtifactInternal(approval,{now=Date.now}={}){
 const a=freeze(structuredClone(approval));
 const p=await prepareFirstHostedGroupArtifact({namespace:a.namespace,generation:a.generation,startAt:a.startAt,endAt:a.endAt,reviewDigest:a.reviewDigest});
 validatedApproval(a,p,now);
 return freeze(structuredClone(p));
}
export async function regenerateFixedFirstArtifact(approval,{now=Date.now}={}){
 must(isVerifiedFixedFirstReview(approval));
 return regenerateFixedFirstArtifactInternal(approval,{now});
}
function plainVars(p){
 const x=p.plan;return {D1_V3_ENABLED:'1',D1_V3_NAMESPACE:x.namespace,D1_V3_GENERATION:x.generation,D1_V3_AUDIENCE:p.descriptor.worker,D1_V3_START_MS:String(x.startAt),D1_V3_END_MS:String(x.endAt),D1_V3_FIXED_GROUP_PLAN:x.planDigest};
}
// The modern version API may omit bindings. Never interpret omission as
// empty. The documented legacy script/version settings GET can provide an
// explicit binding array with the same individual Content Read scope. Since
// settings is not a version-addressed resource, bracket it with exact latest
// version and active deployment checks; sole-writer review remains mandatory.
function bindingsMatch(v,expected){
 if(v.bindings!==undefined&&(!Array.isArray(v.bindings)||!expected(v.bindings)))return false;
 if(v.env!==undefined){
  if(!v.env||typeof v.env!=='object'||Array.isArray(v.env))return false;
  const entries=Object.entries(v.env);
  if(!entries.every(([name,b])=>b&&typeof b==='object'&&!Array.isArray(b)&&(!Object.hasOwn(b,'name')||b.name===name)))return false;
  if(!expected(entries.map(([name,b])=>({...b,name}))))return false;
 }
 return true;
}
async function explicitVersionBindings({v,version,get,worker,workerId,expected}){
 // A contradictory or malformed primary response is never repaired by a
 // fallback. If primary is explicit no extra requests are necessary.
 if(v.id!==version||!bindingsMatch(v,expected))return false;
 if(Array.isArray(v.bindings))return true;
 const before=await get('latest_before','workers/'+workerId+'/versions/latest');
 if(!before||before.id!==version||!bindingsMatch(before,expected))return false;
 const settings=await get('settings_bindings','scripts/'+worker+'/settings');
 if(!settings||!Array.isArray(settings.bindings)||!bindingsMatch(settings,expected))return false;
 const after=await get('latest_after','workers/'+workerId+'/versions/latest');
 return !!after&&after.id===version&&bindingsMatch(after,expected);
}
function fixedBindings(p,a,bindings){
 const vars=plainVars(p);
 if(bindings.length!==Object.keys(vars).length+4||!bindings.every(b=>b&&typeof b==='object'&&!Array.isArray(b)&&typeof b.name==='string')||new Set(bindings.map(x=>x.name)).size!==bindings.length)return false;
 for(const [name,text] of Object.entries(vars)){const b=bindings.find(x=>x.name===name);if(b?.type!=='plain_text'||b.text!==text)return false;}
 for(let i=0;i<names.length;i++){const b=bindings.find(x=>x.name===names[i]);if(b?.type!=='d1'||(b.database_id??b.id)!==a.databaseIds[i]||(b.id!==undefined&&b.id!==a.databaseIds[i])||(b.database_id!==undefined&&b.database_id!==a.databaseIds[i]))return false;}
 return bindings.find(x=>x.name==='D1_V3_HMAC_KEY')?.type==='secret_text';
}
function newApi(p,a,token,fetchImpl,now){
 must(tokenOK(token)&&typeof fetchImpl==='function');
 const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/',worker=p.descriptor.worker;
 async function get(stage,path){
  if(now()>=a.expiresAt)throw error(stage,'expired');
  let r;try{r=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(10000)});}catch{throw error(stage,'transport');}
  if(!r||r.redirected||!r.ok)throw error(stage,r?.redirected?'redirected':safeStatus(r?.status));
  let j;try{j=JSON.parse(await bounded(r,2*1024*1024));}catch{throw error(stage,'body');}
  if(j?.success!==true||!j.result)throw error(stage,'result');return j.result;
 }
 const workerRead=async()=>{
  const w=await get('worker','workers/'+a.workerId);
  must(w.id===a.workerId&&w.name===worker&&w.subdomain?.url===a.url.slice(0,-firstHostedGroupPath.length)&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&Array.isArray(w.tail_consumers)&&w.tail_consumers.length===0&&w.references&&fields.every(k=>Array.isArray(w.references[k])&&w.references[k].length===0));
  // A fresh actual Cron check, separate from independently approved zone
  // route/domain evidence whose scoped Worker token cannot enumerate zones.
  const schedules=await get('schedules','scripts/'+worker+'/schedules');
  must(Array.isArray(schedules.schedules)&&schedules.schedules.length===0);
  return {workerId:w.id,name:w.name,url:w.subdomain.url};
 };
 const deployment=async()=>{
  const r=await get('deployments','scripts/'+worker+'/deployments?page=1&per_page=1'),d=r.deployments?.[0];
  must(Array.isArray(r.deployments)&&r.deployments.length===1&&uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0].percentage===100&&uuid(d.versions[0].version_id));
  return {id:d.id,version:d.versions[0].version_id};
 };
 return {workerRead,deployment,version:(d,modules)=>get('version','workers/'+a.workerId+'/versions/'+d.version+(modules?'?include=modules':'')),get,base};
}
async function readExact(p,a,token,fetchImpl,now,blank=false){
 const api=newApi(p,a,token,fetchImpl,now),w=await api.workerRead(),deployment=await api.deployment(),v=await api.version(deployment,!blank);
 must(await explicitVersionBindings({v,version:deployment.version,get:api.get,worker:w.name,workerId:w.workerId,expected:blank?b=>b.length===0:b=>fixedBindings(p,a,b)}));
 if(!blank){
  must(v.main_module==='worker.mjs'&&v.compatibility_date==='2026-12-25'&&equal(v.compatibility_flags,['nodejs_compat'])&&Array.isArray(v.modules)&&v.modules.length===1&&v.modules[0].name==='worker.mjs'&&v.modules[0].content_type==='application/javascript+module'&&typeof v.modules[0].content_base64==='string');
  const bytes=Buffer.from(v.modules[0].content_base64,'base64');must(bytes.toString('base64')===v.modules[0].content_base64&&hash(bytes)===p.descriptor.bundleDigest);

 }
 must(equal(await api.workerRead(),w)&&equal(await api.deployment(),deployment)&&now()<a.expiresAt);
 const deploymentDigest=digest({kind:'fixed-first-v2',worker:w.workerId,deployment:deployment.id,version:deployment.version,bundle:blank?null:p.descriptor.bundleDigest,bindings:blank?[]:a.databaseIds,plan:p.plan.planDigest});
 return freeze({productionEligible:false,verifiedBlankWorker:blank,verifiedWorkerArtifact:!blank,scopeAuthorized:true,freePlanVerified:true,quotaReserveVerified:a.actualProviderMetrics===true,noUnrelatedBindings:true,noProductionRoutes:true,noRoutesOrTriggersVerified:true,accountDigest:a.accountDigest,workerName:w.name,workerId:w.workerId,url:a.url,bundleDigest:blank?null:p.descriptor.bundleDigest,deploymentId:deployment.id,versionId:deployment.version,deploymentDigest,databaseIds:a.databaseIds,quotaDigest:a.quotaDigest??null,observedAt:now(),cleanupRequired:true});
}
export async function readFixedFirstOperator({artifact,approval,readToken,fetchImpl,now=Date.now,blank=false}={}){
 must(isVerifiedFixedFirstReview(approval));
 artifact=freeze(structuredClone(artifact));const a=validatedApproval(approval,artifact,now);
 const rebuilt=await regenerateFixedFirstArtifactInternal(a,{now});must(equal(rebuilt,artifact));
 must(['inspect-blank','upload','verify',...Array.from({length:8},(_,i)=>'phase-'+i)].includes(a.githubAction));
 must(blank?a.githubAction==='inspect-blank'||a.githubAction==='upload':a.githubAction!=='inspect-blank');
 return readExact(artifact,a,readToken,fetchImpl,now,blank);
}
// Exact one-shot upload into an already existing, independently verified blank
// disposable Worker. No credentials from the old operator, no general D1 API,
// no retry on unconfirmed upload. Readback uses a different scoped token.
export async function uploadFixedFirstOperator({artifact,approval,readToken,editorToken,key,fetchImpl,claimUpload,now=Date.now}={}){
 must(isVerifiedFixedFirstReview(approval));
 artifact=freeze(structuredClone(artifact));const a=validatedApproval(approval,artifact,now);
 const rebuilt=await regenerateFixedFirstArtifactInternal(a,{now});must(equal(rebuilt,artifact));
 must(a.githubAction==='upload'&&a.editorScope==='Individual Workers Editor'&&a.editorScopedTokenVerified===true&&tokenOK(editorToken)&&tokenOK(readToken)&&editorToken!==readToken&&hex(key)&&key!==artifact.plan.namespace&&key!==artifact.plan.generation&&typeof claimUpload==='function'&&hex(a.expectedBlankDeploymentDigest)&&uuid(a.expectedBlankVersion)&&hex(a.uploadQuotaDigest)&&a.actualProviderMetrics===true);
 const q=a.uploadQuota,quotaNow=now();must(Number.isSafeInteger(quotaNow)&&q?.actualProviderMetrics===true&&digest(q)===a.uploadQuotaDigest&&q.artifactDigest===artifact.artifactDigest&&q.accountDigest===a.accountDigest&&equal(q.databaseIds,a.databaseIds)&&Number.isSafeInteger(q.observedAt)&&q.observedAt<=quotaNow&&quotaNow-q.observedAt<=60000&&Number.isSafeInteger(q.expiresAt)&&q.expiresAt<=a.expiresAt&&q.expiresAt>quotaNow&&Number.isSafeInteger(q.remainingWorkerRequests)&&q.remainingWorkerRequests>=10&&Number.isSafeInteger(q.remainingStorageBytes)&&q.remainingStorageBytes>=10*Buffer.byteLength(artifact.script));
 let latest=quotaNow;
 const freshQuota=()=>{const at=now();must(Number.isSafeInteger(at)&&at>=latest&&at>=q.observedAt&&at-q.observedAt<=60000&&at<q.expiresAt&&at<a.expiresAt);latest=at;return at;};
 freshQuota();
 const read=()=>readExact(artifact,a,readToken,fetchImpl,now,true),prior=await read();freshQuota();
 must(prior.deploymentDigest===a.expectedBlankDeploymentDigest&&prior.versionId===a.expectedBlankVersion);
 must(await claimUpload(freeze({artifactDigest:artifact.artifactDigest,planDigest:artifact.plan.planDigest,blankDeploymentDigest:prior.deploymentDigest,workerId:a.workerId}))===true);
 const again=await read();must(again.deploymentDigest===prior.deploymentDigest&&again.versionId===prior.versionId);freshQuota();
 // Fixed multipart shape: exactly one JS module, specific three D1 IDs
 // and scoped HMAC. No user-supplied arguments or extra bindings.
 const metadata={main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],logpush:false,observability:{enabled:false},bindings:[
  ...Object.entries(plainVars(artifact)).map(([name,text])=>({name,type:'plain_text',text})),
  ...names.map((name,i)=>({name,type:'d1',id:a.databaseIds[i]})),
  {name:'D1_V3_HMAC_KEY',type:'secret_text',text:key}
 ]};
 const fd=new FormData();fd.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));fd.append('worker.mjs',new Blob([artifact.script],{type:'application/javascript+module'}),'worker.mjs');
 const target='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/scripts/'+artifact.descriptor.worker;
 freshQuota();
 let res;try{res=await fetchImpl(target,{method:'PUT',redirect:'error',headers:{Authorization:'Bearer '+editorToken},body:fd,signal:AbortSignal.timeout(10000)});}catch{throw error('upload','transport');}
 if(!res||res.redirected||!res.ok)throw error('upload',res?.redirected?'redirected':safeStatus(res?.status));
 let result;try{result=JSON.parse(await bounded(res,1024*1024));}catch{throw error('upload','body');}
 must(result?.success===true&&now()<a.expiresAt);
 // Do not poll/retry uncertain upload. A single definitive GET cycle has
 // to establish the actual deployed artifact; otherwise quarantine.
 const verified=await readExact(artifact,a,readToken,fetchImpl,now,false);
 must(verified.deploymentDigest!==prior.deploymentDigest&&verified.versionId!==prior.versionId);
 return verified;
}

// Local-only operator preparation for separately authorized dashboard D1 SQL
// console use. No management token or network call, and no caller SQL input.
// Setup and activation scripts are deliberately separated; activation must
// not be applied until the independently verified phase-2 receipt exists.
export async function makeFixedFirstDashboardFiles({draft}={}){
 const a=freeze(structuredClone(draft));
 must(a?.isolationPreparedOnly===true&&Array.isArray(a.databaseIds)&&a.databaseIds.length===3&&a.databaseIds.every(uuid)&&new Set(a.databaseIds).size===3&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length>0&&a.excludedDatabaseIds.every(uuid)&&a.databaseIds.every(x=>!a.excludedDatabaseIds.includes(x)));
 const artifact=await prepareFirstHostedGroupArtifact({namespace:a.namespace,generation:a.generation,startAt:a.startAt,endAt:a.endAt,reviewDigest:a.reviewDigest});
 const render=({sql,params})=>{
  must(typeof sql==='string'&&Array.isArray(params));
  if(!params.length)return sql+';';
  let n=0;const text=sql.replace(/\?/g,()=>{const x=params[n++];if(typeof x==='string')return "'"+x.replaceAll("'","''")+"'";if(Number.isSafeInteger(x))return String(x);if(x===null)return 'NULL';throw fail();});
  must(n===params.length);return text+';';
 };
 const roles=['app','control','authority'],bindings=Object.fromEntries(roles.map((role,i)=>[role,{name:artifact.descriptor.names[role],id:a.databaseIds[i]}]));
 const files=Object.fromEntries(roles.map(role=>[role+'.sql',artifact.setup[role].map(render).join('\n')+'\n']));
 const activation=render(artifact.activation)+'\nSELECT changes() AS changed;\n';
 return freeze({productionEligible:false,preparationOnly:true,authorizationGranted:false,artifactDigest:artifact.artifactDigest,planDigest:artifact.plan.planDigest,descriptor:artifact.descriptor,bindings,files,fileDigests:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,hash(v)])),
   activation:Object.freeze({file:activation,digest:hash(activation),nativeOperationDigest:artifact.descriptor.activationDigest,requiresIndependentlyConfirmedPhase2:true})});
}

// Separate segment capability. Existing per-phase read/upload API keeps its
// original brand/policy; a segment review never authorizes upload or a legacy phase.
export async function regenerateFixedFirstSegmentArtifact(approval,{now=Date.now}={}){
  must(isVerifiedFixedFirstSegmentReview(approval));
  return regenerateFixedFirstArtifactInternal(approval,{now});
}
export async function readFixedFirstSegmentOperator({artifact,approval,readToken,fetchImpl,now=Date.now}={}){
  must(isVerifiedFixedFirstSegmentReview(approval));
  artifact=freeze(structuredClone(artifact));const a=validatedApproval(approval,artifact,now);
  must(a.fixedFirstSegmentVersion===1&&['before-activation','after-activation'].includes(a.githubAction)&&a.segment===a.githubAction);
  const rebuilt=await regenerateFixedFirstArtifactInternal(a,{now});must(equal(rebuilt,artifact));
  const proof=await readExact(artifact,a,readToken,fetchImpl,now,false);
  must(proof.deploymentDigest===a.deploymentDigest);
  return proof;
}

// Bootstrap read only: independently reviewed exact name, not a generic
// discovery/list endpoint, no D1 reads, editor token or HMAC accepted.
export async function discoverBlankFixedFirstScope({approval,readToken,fetchImpl,now=Date.now}={}){
 must(isVerifiedFixedFirstScopeReview(approval));const a=approval;
 must(a.githubAction==='discover-blank'&&a.fixedFirstScopeVersion===1&&a.authorized===true&&a.independentReviewVerified===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.workerScopedTokenVerified===true&&a.readScope==='Individual Workers Content Read-Only'&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.blankWorkerVerified===true&&id(a.account)&&a.accountDigest===hash(a.account)&&sub(a.accountSubdomain)&&a.workerName==='ytmr-v3-test-'+a.generation.slice(0,20)+'-worker'&&a.url==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'+firstHostedGroupPath&&tokenOK(readToken)&&typeof fetchImpl==='function'&&now()<a.expiresAt&&hex(a.inventoryDigest)&&hex(a.routeEvidenceDigest)&&hex(a.freePlanEvidenceDigest));
 must(Array.isArray(a.databaseIds)&&a.databaseIds.length===3&&a.databaseIds.every(uuid)&&new Set(a.databaseIds).size===3&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length>0&&a.excludedDatabaseIds.every(uuid)&&a.databaseIds.every(x=>!a.excludedDatabaseIds.includes(x)));
 const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
 const fetch=async path=>{
  must(now()<a.expiresAt);let res;
  try{res=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+readToken,Accept:'application/json'},signal:AbortSignal.timeout(10000)});}catch{throw error('discovery','transport');}
  if(!res||res.redirected||!res.ok)throw error('discovery',res?.redirected?'redirected':safeStatus(res?.status));
  const j=JSON.parse(await bounded(res,1024*1024));must(j?.success===true&&!!j.result);return j.result;
 };
 const validate=w=>{must(id(w?.id)&&w.name===a.workerName&&w.subdomain?.url===a.url.slice(0,-firstHostedGroupPath.length)&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&Array.isArray(w.tail_consumers)&&w.tail_consumers.length===0&&w.references&&fields.every(k=>Array.isArray(w.references[k])&&w.references[k].length===0));return {workerId:w.id,name:w.name,url:w.subdomain.url};};
 const w=validate(await fetch('workers/'+a.workerName));
 const schedules=async()=>{const r=await fetch('scripts/'+a.workerName+'/schedules');must(Array.isArray(r.schedules)&&r.schedules.length===0);};
 const deploy=async()=>{const r=await fetch('scripts/'+a.workerName+'/deployments?page=1&per_page=1'),d=r.deployments?.[0];must(Array.isArray(r.deployments)&&r.deployments.length===1&&uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0].percentage===100&&uuid(d.versions[0].version_id));return {id:d.id,version:d.versions[0].version_id};};
 await schedules();const d=await deploy(),v=await fetch('workers/'+w.workerId+'/versions/'+d.version);
 must(await explicitVersionBindings({v,version:d.version,get:(_stage,path)=>fetch(path),worker:w.name,workerId:w.workerId,expected:b=>b.length===0}));
 must(equal(validate(await fetch('workers/'+w.workerId)),w)&&equal(await deploy(),d));await schedules();must(now()<a.expiresAt);
 return freeze({productionEligible:false,verifiedBlankWorker:true,workerName:w.name,workerId:w.workerId,blankVersionId:d.version,blankDeploymentId:d.id,blankIdentityDigest:digest({worker:w.workerId,deployment:d.id,version:d.version,bindings:[]}),observedAt:now(),cleanupRequired:true});
}
export async function regenerateFixedFirstScopeUploadArtifact(approval,{now=Date.now}={}){
 must(isVerifiedFixedFirstScopeReview(approval)&&approval.githubAction==='upload');return regenerateFixedFirstArtifactInternal(approval,{now});
}
// Existing blank-worker PUT path, but dynamically collects actual official
// D1 billing/metadata (before and after the one-shot claim). No fabricated
// remaining Worker invocation quota: this PUT is a management request, not
// a Worker runtime invocation. Free-plan evidence and strict script bound
// remain mandatory; current D1 observations separate and conservative.
export async function uploadFixedFirstScopeOperator({artifact,approval,readToken,editorToken,analyticsToken,metadataToken,key,fetchImpl,claimUpload,now=Date.now}={}){
 must(isVerifiedFixedFirstScopeReview(approval));
 artifact=freeze(structuredClone(artifact));const a=validatedApproval(approval,artifact,now),rebuilt=await regenerateFixedFirstArtifactInternal(a,{now});must(equal(rebuilt,artifact));
 must(a.fixedFirstScopeVersion===1&&a.githubAction==='upload'&&a.editorScope==='Individual Workers Editor'&&a.editorScopedTokenVerified===true&&[readToken,editorToken,analyticsToken].every(tokenOK)&&new Set([readToken,editorToken,analyticsToken]).size===3&&([2,3].includes(a.quotaPolicy?.version)?!metadataToken:tokenOK(metadataToken)&&![readToken,editorToken,analyticsToken].includes(metadataToken))&&hex(key)&&key!==artifact.plan.namespace&&key!==artifact.plan.generation&&typeof claimUpload==='function'&&hex(a.expectedBlankDeploymentDigest)&&uuid(a.expectedBlankVersion)&&a.workerFreeScriptLimitVerified===true&&Buffer.byteLength(artifact.script)<=2*1024*1024);
 const read=()=>readExact(artifact,a,readToken,fetchImpl,now,true),prior=await read();
 must(prior.deploymentDigest===a.expectedBlankDeploymentDigest&&prior.versionId===a.expectedBlankVersion);
 const observe=()=>observeFixedScopeUploadQuota({approval,analyticsToken,metadataToken,fetchImpl,now});
 const before=await observe();must(await claimUpload(freeze({artifactDigest:artifact.artifactDigest,planDigest:artifact.plan.planDigest,blankDeploymentDigest:prior.deploymentDigest,workerId:a.workerId,quotaDigest:before.quotaDigest}))===true);
 const again=await read();must(again.deploymentDigest===prior.deploymentDigest&&again.versionId===prior.versionId);
 const q=await observe(),at=now();must(Number.isSafeInteger(at)&&at>=q.receivedAt&&q.observedAt>=before.observedAt&&at-q.observedAt<=60000&&at+25000<=q.expiresAt&&at<a.expiresAt);
 const metadata={main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],logpush:false,observability:{enabled:false},bindings:[
  ...Object.entries(plainVars(artifact)).map(([name,text])=>({name,type:'plain_text',text})),
  ...names.map((name,i)=>({name,type:'d1',id:a.databaseIds[i]})),
  {name:'D1_V3_HMAC_KEY',type:'secret_text',text:key}
 ]};
 const fd=new FormData();fd.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));fd.append('worker.mjs',new Blob([artifact.script],{type:'application/javascript+module'}),'worker.mjs');
 const target='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/scripts/'+artifact.descriptor.worker;
 const sendAt=now();must(Number.isSafeInteger(sendAt)&&sendAt>=at&&sendAt-q.observedAt<=60000&&sendAt+25000<=q.expiresAt&&sendAt<a.expiresAt);
 let res;try{res=await fetchImpl(target,{method:'PUT',redirect:'error',headers:{Authorization:'Bearer '+editorToken},body:fd,signal:AbortSignal.timeout(10000)});}catch{throw error('upload','transport');}
 if(!res||res.redirected||!res.ok)throw error('upload',res?.redirected?'redirected':safeStatus(res?.status));
 let result;try{result=JSON.parse(await bounded(res,1024*1024));}catch{throw error('upload','body');}
 must(result?.success===true&&now()<a.expiresAt);
 const verified=await readExact(artifact,a,readToken,fetchImpl,now,false);
 must(verified.deploymentDigest!==prior.deploymentDigest&&verified.versionId!==prior.versionId);
 return freeze({...verified,quotaDigest:q.quotaDigest});
}

// Separate one-shot READ-ONLY diagnostic permission. Does not authorize
// discover or upload and cannot alter any provider resource. Records only
// expected field presence/type and isolation predicates; no upstream bytes,
// names/URLs, error messages, account/production IDs, credentials or bindings.
export async function diagnoseBlankFixedFirstScope({approval,readToken,fetchImpl,now=Date.now}={}){
 must(isVerifiedFixedFirstScopeReview(approval));const a=approval;
 const type=x=>x===undefined?'missing':x===null?'null':Array.isArray(x)?'array':['boolean','string','number','object'].includes(typeof x)?typeof x:'other';
 const flag=x=>typeof x==='boolean'?x:null,empty=x=>Array.isArray(x)?x.length===0:null;
 const auth={actionMatch:a.githubAction==='diagnose-blank'&&a.fixedFirstScopeVersion===1&&a.diagnosticOnly===true,scopeVerified:a.authorized===true&&a.independentReviewVerified===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.workerScopedTokenVerified===true&&a.readScope==='Individual Workers Content Read-Only'&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.blankWorkerVerified===true,
  identityShape:id(a.account)&&a.accountDigest===hash(a.account)&&sub(a.accountSubdomain)&&a.workerName==='ytmr-v3-test-'+a.generation.slice(0,20)+'-worker'&&a.url==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'+firstHostedGroupPath,
  tokenPresent:typeof readToken==='string'&&readToken.length>0,tokenShape:tokenOK(readToken),transportReady:typeof fetchImpl==='function',unexpired:now()<a.expiresAt,evidenceDigests:hex(a.inventoryDigest)&&hex(a.routeEvidenceDigest)&&hex(a.freePlanEvidenceDigest),
  disposableIds:Array.isArray(a.databaseIds)&&a.databaseIds.length===3&&a.databaseIds.every(uuid)&&new Set(a.databaseIds).size===3&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length>0&&a.excludedDatabaseIds.every(uuid)&&a.databaseIds.every(x=>!a.excludedDatabaseIds.includes(x))};
 const report={version:1,diagnosticOnly:true,productionEligible:false,authorizationGranted:false,verifiedBlankWorker:false,authorization:auth,checks:{}};
 const out=()=>freeze({...report,cleanupRequired:true,observedAt:now()});
 if(!Object.values(auth).every(x=>x===true))return out();
 const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
 const read=async(stage,path)=>{
  if(now()>=a.expiresAt){report.checks[stage]={status:'expired'};return null;}
  let r;try{r=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+readToken,Accept:'application/json'},signal:AbortSignal.timeout(10000)});}catch{report.checks[stage]={status:'transport'};return null;}
  if(!r||r.redirected||!r.ok){report.checks[stage]={status:r?.redirected?'redirected':safeStatus(r?.status)};return null;}
  let j;try{j=JSON.parse(await bounded(r,1024*1024));}catch{report.checks[stage]={status:'body_or_json'};return null;}
  const details={successType:type(j?.success),success:flag(j?.success),resultType:type(j?.result)};
  if(j?.success!==true||!j.result){report.checks[stage]={status:'result_invalid',...details};return null;}
  report.checks[stage]={status:'ok',...details};return j.result;
 };
 const shape=w=>({idType:type(w?.id),idShape:id(w?.id),nameType:type(w?.name),nameMatches:w?.name===a.workerName,subdomainType:type(w?.subdomain),urlType:type(w?.subdomain?.url),urlMatches:w?.subdomain?.url===a.url.slice(0,-firstHostedGroupPath.length),enabledType:type(w?.subdomain?.enabled),enabled:flag(w?.subdomain?.enabled),previewsType:type(w?.subdomain?.previews_enabled),previewsEnabled:flag(w?.subdomain?.previews_enabled),logpushType:type(w?.logpush),logpush:flag(w?.logpush),observabilityType:type(w?.observability),observabilityEnabledType:type(w?.observability?.enabled),observabilityEnabled:flag(w?.observability?.enabled),tailType:type(w?.tail_consumers),tailEmpty:empty(w?.tail_consumers),referencesType:type(w?.references),references:Object.fromEntries(fields.map(k=>[k,{type:type(w?.references?.[k]),empty:empty(w?.references?.[k])}]))});
 const healthy=s=>s.idShape&&s.nameMatches&&s.urlMatches&&s.enabled===true&&s.previewsEnabled===false&&s.logpush===false&&s.observabilityEnabled===false&&s.tailEmpty===true&&fields.every(k=>s.references[k].empty===true);
 const w=await read('worker_by_name','workers/'+a.workerName);if(!w)return out();
 const ws=shape(w);report.checks.worker_by_name.shape=ws;
 // Exact by-name response must identify the approved Worker before following
 // its ID. Never follow a mismatching or malformed identity.
 if(!ws.idShape||!ws.nameMatches)return out();
 const schedules=async stage=>{const r=await read(stage,'scripts/'+a.workerName+'/schedules');if(!r)return false;report.checks[stage].shape={schedulesType:type(r.schedules),empty:empty(r.schedules)};return Array.isArray(r.schedules)&&r.schedules.length===0;};
 const deploy=async stage=>{const r=await read(stage,'scripts/'+a.workerName+'/deployments?page=1&per_page=1');if(!r)return null;const d=r.deployments?.[0],v=d?.versions?.[0],s={deploymentsType:type(r.deployments),singleDeployment:Array.isArray(r.deployments)&&r.deployments.length===1,deploymentIdType:type(d?.id),deploymentIdShape:uuid(d?.id),versionsType:type(d?.versions),singleVersion:Array.isArray(d?.versions)&&d.versions.length===1,percentageType:type(v?.percentage),fullTraffic:v?.percentage===100,versionIdShape:uuid(v?.version_id)};report.checks[stage].shape=s;return s.singleDeployment&&s.deploymentIdShape&&s.singleVersion&&s.fullTraffic&&s.versionIdShape?{id:d.id,version:v.version_id}:null;};
 const cron=await schedules('schedules_initial'),d=await deploy('deployment_initial');if(!d)return out();
 const v=await read('version_blank','workers/'+w.id+'/versions/'+d.version);if(!v)return out();
 const vs={versionIdType:type(v.id),versionMatches:v.id===d.version,bindingsType:type(v.bindings),bindingsEmpty:empty(v.bindings)};report.checks.version_blank.shape=vs;
 // Reuse the strict fallback but report only field shape/equivalence,
 // never actual binding values or latest/version identity when unverified.
 const bindingProof=await explicitVersionBindings({v,version:d.version,worker:a.workerName,workerId:w.id,expected:b=>b.length===0,get:async(stage,path)=>{
  const r=await read(stage,path);if(r)report.checks[stage].shape={...(stage==='settings_bindings'?{}:{versionIdType:type(r.id),versionMatches:r.id===d.version}),bindingsType:type(r.bindings),bindingsEmpty:empty(r.bindings),envType:type(r.env),envEmpty:r.env&&typeof r.env==='object'&&!Array.isArray(r.env)?Object.keys(r.env).length===0:null};return r;
 }});
 const w2=await read('worker_by_id','workers/'+w.id);if(!w2)return out();
 const ws2=shape(w2);ws2.idMatches=w2.id===w.id;report.checks.worker_by_id.shape=ws2;
 const d2=await deploy('deployment_recheck'),cron2=await schedules('schedules_recheck');
 const stable=equal(d,d2);report.checks.deployment_recheck.initialMatches=stable;
 report.verifiedBlankWorker=!!(healthy(ws)&&healthy(ws2)&&ws2.idMatches&&cron&&cron2&&stable&&vs.versionMatches&&bindingProof&&now()<a.expiresAt);
 if(report.verifiedBlankWorker)report.verifiedDisposablePins={workerName:a.workerName,workerId:w.id,blankVersionId:d.version,blankDeploymentId:d.id,blankIdentityDigest:digest({worker:w.id,deployment:d.id,version:d.version,bindings:[]})};
 return out();
}
