// Exact separately reviewed full grouped synthetic Worker operator.
// No generic Cloudflare API, runtime operation arguments, routes, Cron,
// production scope, resource provisioning/deletion or automatic retry.
import {groupedUploadBudgetReceipt,groupedReviewedBudget,groupedBudgetObservation} from './d1-fixed-grouped-budget.mjs';
import {createHash} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import {prepareFullGroupedHostedArtifact} from './d1-fixed-grouped-hosted-bundle.mjs';
import {exactSourceProof} from './d1-fixed-grouped-artifact-preflight.mjs';
import {verifyFixedGroupedHostedPlan} from '../cloud-d1-fixed-grouped-hosted-plan.mjs';
import {fullGroupedHostedPath} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
import {isVerifiedFixedGroupedHostedReview} from './d1-fixed-grouped-hosted-review.mjs';
import {validateGroupedReserve,observeGroupedScopeUploadQuota} from './d1-fixed-grouped-hosted-quota.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x),tokenOK=x=>typeof x==='string'&&x.length>=20&&x.length<=512&&!/\s/.test(x);
const must=x=>{if(x!==true)throw Error('Grouped hosted scope unconfirmed; quarantine exact disposable scope; no retry');};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const brands=new WeakSet(),roles=['D1_V3_APP_DB','D1_V3_CONTROL_DB','D1_V3_AUTHORITY_DB'],refs=['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'];
async function bounded(r,max){must(!!r?.body);const reader=r.body.getReader(),chunks=[];let n=0;try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=max);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw Error('Grouped provider body unconfirmed');}finally{reader.releaseLock();}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
function artifactMatches(a,f,now){
 const p=verifyFixedGroupedHostedPlan(f.plan),d=f.descriptor,k=p.pin;
 must(f.executionAuthorized===false&&d.kind==='isolated-d1-fixed-full-grouped-artifact-v1'&&d.schemaProfile==='d1-grouped-one-line-exact-v1'&&d.nativeMeterProfile==='d1-native-meta-retry-v2'&&d.productionEligible===false&&d.plan===p.planDigest&&d.worker===a.workerName&&d.sourceProofDigest===a.sourceProofDigest&&k.sourceProofDigest===a.sourceProofDigest&&digest(d)===f.artifactDigest&&sha(f.script)===d.bundleDigest&&digest(f.setup)===d.setupDigest&&digest(f.claim)===k.claimDigest&&digest(f.activation)===d.activationDigest);
 must(a.artifactDigest===f.artifactDigest&&a.planDigest===p.planDigest&&a.claimDigest===k.claimDigest&&a.namespace===k.namespace&&a.generation===k.generation&&a.reviewDigest===k.reviewDigest&&a.startAt===k.startAt&&a.endAt===k.endAt&&a.setupDigest===d.setupDigest&&a.expiresAt<=k.endAt&&now()<a.expiresAt&&p.requestReservation===31&&p.nativeReservation<=1024&&p.segments.length===5);
 validateGroupedReserve(a,p);
 return f;
}
export async function regenerateFixedGroupedHostedArtifact(approval,{root=process.cwd(),now=Date.now}={}){
 must(isVerifiedFixedGroupedHostedReview(approval)&&approval.githubAction!=='discover-blank');
 const a=approval,r=await realpath(root),before=await exactSourceProof(r,a.githubSha);
 must(before.sourceProofDigest===a.sourceProofDigest);
 const f=await prepareFullGroupedHostedArtifact({namespace:a.namespace,generation:a.generation,reviewDigest:a.reviewDigest,sourceProofDigest:a.sourceProofDigest,startAt:a.startAt,endAt:a.endAt});
 const after=await exactSourceProof(r,a.githubSha);must(before.sourceProofDigest===after.sourceProofDigest);
 const out=freeze(structuredClone(artifactMatches(a,f,now)));brands.add(out);return out;
}
function vars(p){const k=p.pin;return {D1_V3_ENABLED:'1',D1_V3_NAMESPACE:k.namespace,D1_V3_GENERATION:k.generation,D1_V3_AUDIENCE:'ytmr-v3-test-'+k.generation.slice(0,20)+'-worker',D1_V3_START_MS:String(k.startAt),D1_V3_END_MS:String(k.endAt),D1_V3_FIXED_FULL_GROUP_PLAN:p.planDigest};}
function expectedBindings(a,p,b){
 const v=vars(p);if(!Array.isArray(b)||b.length!==Object.keys(v).length+4||!b.every(x=>x&&typeof x==='object'&&typeof x.name==='string')||new Set(b.map(x=>x.name)).size!==b.length)return false;
 for(const [name,text] of Object.entries(v)){const x=b.find(y=>y.name===name);if(x?.type!=='plain_text'||x.text!==text)return false;}
 for(const [i,name] of roles.entries()){const x=b.find(y=>y.name===name);if(x?.type!=='d1'||(x.database_id??x.id)!==a.databaseIds[i]||(x.id!==undefined&&x.id!==a.databaseIds[i])||(x.database_id!==undefined&&x.database_id!==a.databaseIds[i]))return false;}
 return b.find(x=>x.name==='D1_V3_HMAC_KEY')?.type==='secret_text';
}
function bindingsMatch(v,expected){
 if(v.bindings!==undefined&&(!Array.isArray(v.bindings)||!expected(v.bindings)))return false;
 if(v.env!==undefined){if(!v.env||typeof v.env!=='object'||Array.isArray(v.env))return false;const es=Object.entries(v.env);if(!es.every(([name,b])=>b&&typeof b==='object'&&!Array.isArray(b)&&(!Object.hasOwn(b,'name')||b.name===name))||!expected(es.map(([name,b])=>({...b,name}))))return false;}
 return true;
}
function api(a,readToken,fetchImpl,now){
 must(tokenOK(readToken)&&typeof fetchImpl==='function');const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/',worker=a.workerName;
 const get=async path=>{must(now()<a.expiresAt);const r=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+readToken,Accept:'application/json'},signal:AbortSignal.timeout(10000)});must(r?.ok&&!r.redirected);const j=await bounded(r,2*1024*1024);must(j?.success===true&&!!j.result);return j.result;};
 const identify=w=>{must(id(w?.id)&&w.name===worker&&w.subdomain?.url===a.url.slice(0,-fullGroupedHostedPath.length)&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&Array.isArray(w.tail_consumers)&&w.tail_consumers.length===0&&w.references&&refs.every(k=>Array.isArray(w.references[k])&&w.references[k].length===0));return {id:w.id,name:w.name,url:w.subdomain.url};};
 const schedules=async()=>{const s=await get('scripts/'+worker+'/schedules');must(Array.isArray(s.schedules)&&s.schedules.length===0);};
 const deployment=async()=>{const r=await get('scripts/'+worker+'/deployments?page=1&per_page=1'),d=r.deployments?.[0];must(Array.isArray(r.deployments)&&r.deployments.length===1&&uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0].percentage===100&&uuid(d.versions[0].version_id));return {id:d.id,version:d.versions[0].version_id};};
 return {base,get,identify,schedules,deployment,worker};
}
async function readExact(a,f,readToken,fetchImpl,now,blank){
 const k=api(a,readToken,fetchImpl,now),w=k.identify(await k.get('workers/'+(a.workerId??a.workerName)));must(!a.workerId||w.id===a.workerId);await k.schedules();
 const d=await k.deployment(),v=await k.get('workers/'+w.id+'/versions/'+d.version+(blank?'':'?include=modules')),expected=blank?b=>b.length===0:b=>expectedBindings(a,f.plan,b);
 must(v.id===d.version&&bindingsMatch(v,expected));
 if(!Array.isArray(v.bindings)){
  const before=await k.get('workers/'+w.id+'/versions/latest');must(before.id===d.version&&bindingsMatch(before,expected));
  const settings=await k.get('scripts/'+k.worker+'/settings');must(Array.isArray(settings.bindings)&&bindingsMatch(settings,expected));
  const after=await k.get('workers/'+w.id+'/versions/latest');must(after.id===d.version&&bindingsMatch(after,expected));
 }
 if(!blank){
  must(v.main_module==='worker.mjs'&&v.compatibility_date==='2026-12-25'&&same(v.compatibility_flags,['nodejs_compat'])&&Array.isArray(v.modules)&&v.modules.length===1&&v.modules[0]?.name==='worker.mjs'&&v.modules[0]?.content_type==='application/javascript+module'&&typeof v.modules[0].content_base64==='string');
  const bytes=Buffer.from(v.modules[0].content_base64,'base64');must(bytes.toString('base64')===v.modules[0].content_base64&&sha(bytes)===f.descriptor.bundleDigest);
 }
 must(same(k.identify(await k.get('workers/'+w.id)),w)&&same(await k.deployment(),d));await k.schedules();must(now()<a.expiresAt);
 return {w,d};
}
function deploymentDigest(w,d,f,blank){return digest({kind:'fixed-full-grouped-v1',worker:w.id,deployment:d.id,version:d.version,bundle:blank?null:f.descriptor.bundleDigest,bindings:blank?[]:f.databaseIds,plan:f.plan.planDigest});}
export async function discoverBlankFixedGroupedScope({approval,readToken,fetchImpl,now=Date.now}={}){
 must(isVerifiedFixedGroupedHostedReview(approval)&&approval.githubAction==='discover-blank');const a=approval,{w,d}=await readExact(a,null,readToken,fetchImpl,now,true);
 return freeze({productionEligible:false,verifiedBlankWorker:true,workerName:w.name,workerId:w.id,blankVersionId:d.version,blankDeploymentId:d.id,blankIdentityDigest:digest({worker:w.id,deployment:d.id,version:d.version,bindings:[]}),observedAt:now(),cleanupRequired:true});
}
function proof(a,f,w,d,blank,now){return freeze({productionEligible:false,verifiedBlankWorker:blank,verifiedWorkerArtifact:!blank,scopeAuthorized:true,freePlanVerified:true,noUnrelatedBindings:true,noProductionRoutes:true,noRoutesOrTriggersVerified:true,accountDigest:a.accountDigest,workerName:w.name,workerId:w.id,url:a.url,bundleDigest:blank?null:f.descriptor.bundleDigest,deploymentId:d.id,versionId:d.version,deploymentDigest:deploymentDigest(w,d,{...f,databaseIds:a.databaseIds},blank),databaseIds:a.databaseIds,observedAt:now(),cleanupRequired:true});}
export async function readFixedGroupedHostedOperator({artifact,approval,readToken,fetchImpl,now=Date.now}={}){
 must(isVerifiedFixedGroupedHostedReview(approval)&&brands.has(artifact)&&approval.githubAction.startsWith('segment-'));const a=approval,f=artifactMatches(a,artifact,now);
 const {w,d}=await readExact(a,f,readToken,fetchImpl,now,false),out=proof(a,f,w,d,false,now);must(out.deploymentDigest===a.deploymentDigest);return out;
}
export async function uploadFixedGroupedHostedOperator({artifact,approval,readToken,editorToken,analyticsToken,key,fetchImpl,claimUpload,now=Date.now}={}){
 must(isVerifiedFixedGroupedHostedReview(approval)&&brands.has(artifact)&&approval.githubAction==='upload');
 const a=approval,f=artifactMatches(a,artifact,now);
 must([readToken,editorToken,analyticsToken].every(tokenOK)&&new Set([readToken,editorToken,analyticsToken]).size===3&&hex(key)&&![a.namespace,a.generation,a.githubCredentialNonce,a.githubReviewNonce].includes(key)&&typeof claimUpload==='function'&&Buffer.byteLength(f.script)<=2*1024*1024);
 const read=async blank=>{const {w,d}=await readExact(a,f,readToken,fetchImpl,now,blank);return proof(a,f,w,d,blank,now);},prior=await read(true);
 must(prior.deploymentDigest===a.expectedBlankDeploymentDigest&&prior.versionId===a.expectedBlankVersion);
 const reviewed=groupedReviewedBudget(a,f.plan),observe=retainedUnknownFloor=>observeGroupedScopeUploadQuota({approval:a,plan:f.plan,analyticsToken,retainedUnknownFloor,fetchImpl,now});
 const q0=await observe();must(await claimUpload(freeze({artifactDigest:f.artifactDigest,planDigest:f.plan.planDigest,blankDeploymentDigest:prior.deploymentDigest,workerId:a.workerId,quotaDigest:q0.quotaDigest}))===true);
 const again=await read(true);must(again.deploymentDigest===prior.deploymentDigest&&again.versionId===prior.versionId);
 const q=await observe(groupedBudgetObservation(reviewed,q0)),at=now();must(Number.isSafeInteger(at)&&at>=q.receivedAt&&q.observedAt>=q0.observedAt&&at-q.observedAt<=60000&&at+25000<=q.expiresAt&&at<a.expiresAt);
 const metadata={main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],logpush:false,observability:{enabled:false},bindings:[...Object.entries(vars(f.plan)).map(([name,text])=>({name,type:'plain_text',text})),...roles.map((name,i)=>({name,type:'d1',id:a.databaseIds[i]})),{name:'D1_V3_HMAC_KEY',type:'secret_text',text:key}]};
 const form=new FormData();form.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));form.append('worker.mjs',new Blob([f.script],{type:'application/javascript+module'}),'worker.mjs');
 const sendAt=now();must(Number.isSafeInteger(sendAt)&&sendAt>=at&&sendAt-q.observedAt<=60000&&sendAt+25000<=q.expiresAt&&sendAt<a.expiresAt);
 const r=await fetchImpl('https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/scripts/'+a.workerName,{method:'PUT',redirect:'error',headers:{Authorization:'Bearer '+editorToken},body:form,signal:AbortSignal.timeout(10000)});
 must(r?.ok&&!r.redirected);const j=await bounded(r,1024*1024);must(j?.success===true&&now()<a.expiresAt);
 const verified=await read(false);must(verified.deploymentDigest!==prior.deploymentDigest&&verified.versionId!==prior.versionId);
 return freeze({...verified,budgetReceipt:groupedUploadBudgetReceipt(a,f.plan,verified.deploymentDigest,q0,q),quotaDigest:q.quotaDigest,productionEligible:false});
}
