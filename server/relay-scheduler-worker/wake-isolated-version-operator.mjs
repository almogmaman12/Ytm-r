// Isolated Worker readback only. No default transport, no cloud mutation,
// no caller-supplied preverified approval. The actual GitHub native review
// is authenticated in the same invocation before any Cloudflare request.
import {createHash,timingSafeEqual} from 'node:crypto';
const REPO='almogmaman12/Ytm-r',WF=REPO+'/.github/workflows/wake-isolated-version-readback.yml@refs/heads/main',ENV='isolated-wake-version-readback';
const FUNCTION_WF=REPO+'/.github/workflows/wake-isolated-functional.yml@refs/heads/main',FUNCTION_ENV='isolated-wake-functional';
const hex=(x,n)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const name=x=>typeof x==='string'&&/^ytmr-wake-qualification-[a-z0-9][a-z0-9-]{0,39}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const token=(x,max=512)=>typeof x==='string'&&x.length>=20&&x.length<=max&&/^[\x21-\x7e]+$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const deny=()=>Error('Isolated wake readback unconfirmed');
const must=x=>{if(x!==true)throw deny();};
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const publicVars=['WAKE_QUALIFICATION_ENABLED','WAKE_QUALIFICATION_ID','WAKE_QUALIFICATION_EXPIRES_AT','WAKE_QUALIFICATION_ORIGIN','SCOPE','INSTANCE','ROLE','OWNER','BROKER','ISSUER','OWNER_SCOPE','CREDENTIAL','PASSKEY','OWNER_ORIGIN'];
const secretNames=['WAKE_QUALIFICATION_TOKEN','WAKE_QUALIFICATION_ISSUER_PRIVATE','WAKE_QUALIFICATION_BROKER_PRIVATE'];
const fields=['format','isolatedOnly','freeOnly','syntheticOnly','scopedTokenVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','reviewNonce','scope','account','workerId','workerName','namespaceId','accountSubdomain','versionId','deploymentId','mainModule','modules','vars','issuedAt','expiresAt','sha','environmentId','reviewerId'];
function canonical(x,depth=0){
 must(depth<=12);
 if(x===null||typeof x==='string'||typeof x==='boolean')return JSON.stringify(x);
 if(typeof x==='number'){must(Number.isSafeInteger(x)&&!Object.is(x,-0));return JSON.stringify(x);}
 if(Array.isArray(x)){must(x.length<=64);return '['+x.map(v=>canonical(v,depth+1)).join(',')+']';}
 must(x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length<=64);
 return '{'+Object.keys(x).sort().map(k=>{must(!['__proto__','constructor','prototype'].includes(k));return JSON.stringify(k)+':'+canonical(x[k],depth+1);}).join(',')+'}';
}
export const canonicalWakeReviewPlan=canonical;
function secureOrigin(x){try{const u=new URL(x);return u.protocol==='https:'&&u.origin===x&&!u.username&&!u.password&&!u.port;}catch{return false;}}
function plan(raw,env,t){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<=32768&&positive(t));
 const a=JSON.parse(raw),functional=env?.GITHUB_WORKFLOW_REF===FUNCTION_WF,workflow=functional?FUNCTION_WF:WF,environment=functional?FUNCTION_ENV:ENV;
 must(exact(a,functional?[...fields,'soleWriterVerified']:fields)&&(!functional||a.soleWriterVerified===true)&&raw===canonical(a)&&a.format==='ytmr-wake-version-readback-v1'&&a.scope==='Individual Workers Content Read-Only'&&
 ['isolatedOnly','freeOnly','syntheticOnly','scopedTokenVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified'].every(k=>a[k]===true)&&
 hex(a.reviewNonce,64)&&[a.account,a.workerId,a.namespaceId].every(x=>hex(x,32))&&new Set([a.account,a.workerId,a.namespaceId]).size===3&&
 name(a.workerName)&&typeof a.accountSubdomain==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(a.accountSubdomain)&&uuid(a.versionId)&&uuid(a.deploymentId)&&
 positive(a.issuedAt)&&positive(a.expiresAt)&&a.issuedAt<=t&&t<a.expiresAt&&a.expiresAt-a.issuedAt<=20*60000&&hex(a.sha,40)&&positive(a.environmentId)&&positive(a.reviewerId));
 must(exact(a.vars,publicVars)&&Object.values(a.vars).every(v=>typeof v==='string'&&v.length<=2048));
 const v=a.vars,expiry=Number(v.WAKE_QUALIFICATION_EXPIRES_AT),origin='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev';
 must(v.WAKE_QUALIFICATION_ENABLED==='isolated-p256-v1'&&String(expiry)===v.WAKE_QUALIFICATION_EXPIRES_AT&&expiry===a.expiresAt&&v.WAKE_QUALIFICATION_ORIGIN===origin&&secureOrigin(origin)&&secureOrigin(v.OWNER_ORIGIN)&&v.OWNER_ORIGIN!==origin&&
 ['native','agent'].includes(v.ROLE)&&[v.WAKE_QUALIFICATION_ID,v.SCOPE,v.INSTANCE,v.OWNER_SCOPE].every(x=>hex(x,32))&&new Set([v.WAKE_QUALIFICATION_ID,v.SCOPE,v.INSTANCE,v.OWNER_SCOPE]).size===4&&
 [v.OWNER,v.BROKER,v.ISSUER].every(x=>hex(x,130)&&x.startsWith('04'))&&new Set([v.OWNER,v.BROKER,v.ISSUER]).size===3&&
 /^[A-Za-z0-9_-]{1,1400}$/.test(v.CREDENTIAL)&&/^[A-Za-z0-9_-]{1,512}$/.test(v.PASSKEY));
 must(Array.isArray(a.modules)&&a.modules.length>=1&&a.modules.length<=12&&a.modules.every(m=>exact(m,['name','sha256'])&&typeof m.name==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:js|mjs)$/.test(m.name)&&hex(m.sha256,64))&&new Set(a.modules.map(m=>m.name)).size===a.modules.length&&a.modules.some(m=>m.name===a.mainModule));
 must(env?.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===workflow&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===a.sha&&typeof env.GITHUB_RUN_ID==='string'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID));
 const comment='ytmr-wake-v1:'+sha(canonical({domain:functional?'YTM-WAKE-FUNCTIONAL-REVIEW-V1':'YTM-WAKE-ISOLATED-REVIEW-V1',documentDigest:sha(raw),repo:REPO,workflow,environment,run:env.GITHUB_RUN_ID,attempt:'1',sha:a.sha,environmentId:a.environmentId,reviewerId:a.reviewerId,expiry:a.expiresAt}));
 return {a,comment,environment};
}
export function makeWakeVersionReviewComment({staticPlan,env,now=Date.now}={}){
 try{return plan(staticPlan,env,now()).comment;}catch{throw deny();}
}
async function bounded(res,cap){
 const reader=res.body?.getReader();must(!!reader);let n=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=cap);chunks.push(Buffer.from(value));}}
 catch{try{await reader.cancel();}catch{}throw deny();}
 finally{reader.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
const empty=x=>Array.isArray(x)&&x.length===0;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const unspecified=x=>x===undefined||x===null;
function workerOk(w,a){
 const r=w.references;
 must(w.id===a.workerId&&w.name===a.workerName&&w.subdomain?.url===a.vars.WAKE_QUALIFICATION_ORIGIN&&w.subdomain?.enabled===true&&w.subdomain?.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&empty(w.tail_consumers)&&
 !!r&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>empty(r[k]))); // no external/inbound DO references
}
function deploymentOk(d,a){
 must(Array.isArray(d.deployments)&&d.deployments.length===1);
 const x=d.deployments[0];must(x.id===a.deploymentId&&Array.isArray(x.versions)&&x.versions.length===1&&x.versions[0]?.percentage===100&&x.versions[0]?.version_id===a.versionId);
}
function versionOk(v,a){
 must(v.id===a.versionId&&v.main_module===a.mainModule&&v.compatibility_date==='2026-12-25'&&(!Object.hasOwn(v,'compatibility_flags')||empty(v.compatibility_flags))&&v.migration_tag==='v1'&&Array.isArray(v.modules)&&v.modules.length===a.modules.length&&
 Array.isArray(v.bindings)&&v.bindings.length===publicVars.length+secretNames.length+1&&new Set(v.bindings.map(b=>b.name)).size===v.bindings.length);
 for(const m of a.modules){const x=v.modules.find(x=>x.name===m.name);must(x?.content_type==='application/javascript+module'&&typeof x.content_base64==='string');const raw=Buffer.from(x.content_base64,'base64');must(raw.toString('base64')===x.content_base64&&sha(raw)===m.sha256);}
 for(const k of publicVars){const b=v.bindings.find(b=>b.name===k);must(b?.type==='plain_text'&&b.text===a.vars[k]);}
 for(const k of secretNames){const b=v.bindings.find(b=>b.name===k);must(b?.type==='secret_text'&&!Object.hasOwn(b,'text')&&!Object.hasOwn(b,'value'));}
 const d=v.bindings.find(b=>b.name==='WAKE_QUALIFICATION');
 must(d?.type==='durable_object_namespace'&&d.class_name==='WakeQualification'&&d.namespace_id===a.namespaceId&&(!d.script_name||d.script_name===a.workerName)&&!d.environment&&!d.dispatch_namespace);
 // If version API omits physical namespace ID we cannot prove it; fail closed.
 must(unspecified(v.assets)&&(unspecified(v.containers)||empty(v.containers))&&(!Object.hasOwn(v,'usage_model')||v.usage_model==='standard'));
 // The official version GET may omit the empty compatibility flag list
 // and derive env from bindings. If env is present it must exactly mirror
 // the verified payload, with no additional binding or secret value.
 if(Object.hasOwn(v,'env')){
  must(plain(v.env)&&exact(v.env,v.bindings.map(b=>b.name)));
  for(const {name,...binding} of v.bindings)must(plain(v.env[name])&&canonical(v.env[name])===canonical(binding));
 }
}
export async function verifyWakeIsolatedVersion({staticPlan,env,githubToken,cloudToken,fetchImpl,now=Date.now,timeoutMs=10000}={}){
 let stage='review_configuration';try{
  must(typeof fetchImpl==='function'&&githubToken!==cloudToken&&positive(timeoutMs)&&timeoutMs<=10000);
  stage='review_github_token';must(token(githubToken,8192));
  stage='review_provider_token';must(token(cloudToken));
  stage='review_plan';const initial=now(),{a,comment,environment}=plan(staticPlan,env,initial);let last=initial;
  async function get(url,tok,cap){
   const at=now();must(positive(at)&&at>=last&&at<a.expiresAt);last=at;
   const ac=new AbortController();let timer;
   try{
    const task=async()=>{const res=await fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+tok,Accept:'application/json',...(tok===githubToken?{'X-GitHub-Api-Version':'2026-03-10'}:{})},signal:ac.signal});must(res?.ok===true&&res.status===200&&res.redirected!==true&&(res.url===''||res.url===url));const data=await bounded(res,cap);must(!ac.signal.aborted);return data;};
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(deny());},Math.min(timeoutMs,a.expiresAt-at));});
    const r=await Promise.race([task(),deadline]);const end=now();must(positive(end)&&end>=last&&end<a.expiresAt);last=end;return r;
   }finally{clearTimeout(timer);ac.abort();}
  }
  stage='review_http';const review=await get('https://api.github.com/repos/'+REPO+'/actions/runs/'+env.GITHUB_RUN_ID+'/approvals',githubToken,128*1024);
  stage='review_record';must(Array.isArray(review)&&review.length===1);
  const record=review[0];must(record?.state==='approved'&&record.bypass!==true&&record.bypassed!==true&&record.admin_bypass!==true&&record.user?.id===a.reviewerId&&Array.isArray(record.environments)&&record.environments.length===1&&record.environments[0]?.id===a.environmentId&&record.environments[0]?.name===environment&&typeof record.comment==='string'&&record.comment.length===comment.length&&timingSafeEqual(Buffer.from(record.comment),Buffer.from(comment)));
  // This is the first point at which the provider token is used.
  const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
  const cf=async(p,cap=256*1024)=>{const r=await get(base+p,cloudToken,cap);must(r?.success===true&&!!r.result&&(!Object.hasOwn(r,'errors')||empty(r.errors)));return r.result;};
  const workerPath='workers/'+a.workerId,deployPath='scripts/'+a.workerName+'/deployments?page=1&per_page=1',schedulePath='scripts/'+a.workerName+'/schedules';
  stage='worker';workerOk(await cf(workerPath),a);
  stage='deployment';deploymentOk(await cf(deployPath),a);
  stage='version';versionOk(await cf(workerPath+'/versions/'+a.versionId+'?include=modules',2*1024*1024),a);
  stage='cron';must(empty((await cf(schedulePath)).schedules));
  stage='repeat';workerOk(await cf(workerPath),a);deploymentOk(await cf(deployPath),a);must(empty((await cf(schedulePath)).schedules));
  return Object.freeze({status:'ok',verifiedVersion:true,verifiedIsolatedBinding:true,verifiedZeroCron:true,verifiedActiveDeployment:true,productionEligible:false,hostedWakeVerified:false});
 }catch{return Object.freeze({status:stage+'_unconfirmed',verifiedVersion:false,verifiedIsolatedBinding:false,verifiedZeroCron:false,verifiedActiveDeployment:false,productionEligible:false,hostedWakeVerified:false});}
}
