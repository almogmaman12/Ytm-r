// Actual manual isolated Worker discovery / one-shot initial migration operator.
// Native approval is authenticated inside each invocation before any provider
// request. Discovery alone is read-only. Only an exact pre-existing blank Worker
// can receive one documented direct script deploy; never create Workers.
import {createHash,timingSafeEqual,createCipheriv,randomBytes,createPrivateKey,createPublicKey} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {canonicalWakeReviewPlan} from './wake-isolated-version-operator.mjs';
const REPO='almogmaman12/Ytm-r',WF=REPO+'/.github/workflows/wake-isolated-deploy.yml@refs/heads/main';
const names=['wake-broker-isolated-worker.mjs','wake-enrollment-p256-fixture.mjs','wake-client-reconnect-p256-fixture.mjs','wake-broker-notice-p256-fixture.mjs','wake-owner-approval-fixture.mjs','wake-issued-grant-fixture.mjs'];
const publicVars=['WAKE_QUALIFICATION_ENABLED','WAKE_QUALIFICATION_ID','WAKE_QUALIFICATION_EXPIRES_AT','WAKE_QUALIFICATION_ORIGIN','SCOPE','INSTANCE','ROLE','OWNER','BROKER','ISSUER','OWNER_SCOPE','CREDENTIAL','PASSKEY','OWNER_ORIGIN'];
const secrets=['WAKE_QUALIFICATION_TOKEN','WAKE_QUALIFICATION_ISSUER_PRIVATE','WAKE_QUALIFICATION_BROKER_PRIVATE'];
const sha=x=>createHash('sha256').update(x).digest('hex'),hex=(x,n)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x),empty=x=>Array.isArray(x)&&x.length===0;
const pos=x=>Number.isSafeInteger(x)&&x>0,token=(x,max=512)=>typeof x==='string'&&x.length>=20&&x.length<=max&&/^[\x21-\x7e]+$/.test(x);
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const fail=()=>Error('Isolated wake deploy authorization unconfirmed'),must=x=>{if(x!==true)throw fail();};
const flags=['isolatedOnly','freeOnly','syntheticOnly','scopedTokenVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','blankWorkerVerified','soleWriterVerified'];
const fields=['format','operation','scope','account','workerName','accountSubdomain','issuedAt','expiresAt','sha','environmentId','reviewerId','reviewNonce','receiptKeyDigest',...flags];
function origin(x){try{const u=new URL(x);return u.protocol==='https:'&&u.origin===x&&!u.port&&!u.username&&!u.password;}catch{return false;}}
function plan(raw,env,t){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<=32768&&pos(t));const a=JSON.parse(raw),deploy=a.operation==='deploy';
 must(a?.operation==='discover'||deploy);
 must(exact(a,deploy?[...fields,'workerId','blankVersionId','blankDeploymentId','blankCodeDigest','readbackScope','readbackTokenDigest','vars','modules','secretDigests']:[...fields,'reviewPolicy'])&&raw===canonicalWakeReviewPlan(a)&&a.format==='ytmr-wake-hosted-operator-v1'&&
 flags.every(k=>a[k]===true)&&a.scope===(deploy?'Individual Workers Editor':'Individual Workers Content Read-Only')&&hex(a.account,32)&&typeof a.workerName==='string'&&/^ytmr-wake-qualification-[a-z0-9][a-z0-9-]{0,39}$/.test(a.workerName)&&typeof a.accountSubdomain==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(a.accountSubdomain)&&hex(a.reviewNonce,64)&&hex(a.receiptKeyDigest,64)&&pos(a.issuedAt)&&pos(a.expiresAt)&&a.issuedAt<=t&&t<a.expiresAt&&a.expiresAt-a.issuedAt<=20*60000&&hex(a.sha,40)&&pos(a.environmentId)&&pos(a.reviewerId));
 if(!deploy)must(a.reviewPolicy==='owner-native-read-only'&&env?.GITHUB_ACTOR_ID===String(a.reviewerId));
 if(deploy){
  must(hex(a.workerId,32)&&a.workerId!==a.account&&uuid(a.blankVersionId)&&uuid(a.blankDeploymentId)&&hex(a.blankCodeDigest,64)&&a.readbackScope==='Individual Workers Content Read-Only'&&hex(a.readbackTokenDigest,64)&&exact(a.vars,publicVars)&&Object.values(a.vars).every(x=>typeof x==='string'&&x.length<=2048)&&exact(a.secretDigests,secrets)&&Object.values(a.secretDigests).every(x=>hex(x,64))&&Array.isArray(a.modules)&&a.modules.length===names.length&&names.every((n,i)=>exact(a.modules[i],['name','sha256'])&&a.modules[i].name===n&&hex(a.modules[i].sha256,64)));
  const v=a.vars;must(v.WAKE_QUALIFICATION_ENABLED==='isolated-p256-v1'&&v.WAKE_QUALIFICATION_EXPIRES_AT===String(a.expiresAt)&&v.WAKE_QUALIFICATION_ORIGIN==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'&&origin(v.WAKE_QUALIFICATION_ORIGIN)&&origin(v.OWNER_ORIGIN)&&v.OWNER_ORIGIN!==v.WAKE_QUALIFICATION_ORIGIN&&['native','agent'].includes(v.ROLE)&&[v.WAKE_QUALIFICATION_ID,v.SCOPE,v.INSTANCE,v.OWNER_SCOPE].every(x=>hex(x,32))&&new Set([v.WAKE_QUALIFICATION_ID,v.SCOPE,v.INSTANCE,v.OWNER_SCOPE]).size===4&&[v.OWNER,v.ISSUER,v.BROKER].every(x=>hex(x,130)&&x.startsWith('04'))&&new Set([v.OWNER,v.ISSUER,v.BROKER]).size===3&&/^[A-Za-z0-9_-]{1,1400}$/.test(v.CREDENTIAL)&&/^[A-Za-z0-9_-]{1,512}$/.test(v.PASSKEY));
 }
 must(env?.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===WF&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===a.sha&&env.WAKE_OPERATION===a.operation&&typeof env.GITHUB_RUN_ID==='string'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID));
 const environment=deploy?'isolated-wake-upload':'isolated-wake-discovery';
 const comment='ytmr-wake-host-v1:'+sha(canonicalWakeReviewPlan({domain:'YTM-WAKE-HOSTED-OPERATOR-V1',documentDigest:sha(raw),repo:REPO,workflow:WF,environment,operation:a.operation,run:env.GITHUB_RUN_ID,attempt:'1',sha:a.sha,environmentId:a.environmentId,reviewerId:a.reviewerId,expiry:a.expiresAt,...(!deploy?{reviewPolicy:a.reviewPolicy,actorId:env.GITHUB_ACTOR_ID}:{})}));
 return {a,environment,comment};
}
export function makeWakeHostedReviewComment({staticPlan,env,now=Date.now}={}){try{return plan(staticPlan,env,now()).comment;}catch{throw fail();}}
async function bounded(r,cap){
 const reader=r.body?.getReader();must(!!reader);let n=0;const chunks=[];
 try{for(;;){const{done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=cap);chunks.push(Buffer.from(value));}}
 catch{try{await reader.cancel();}catch{}throw fail();}finally{reader.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
function refsBlank(w,a){const r=w.references;must(hex(w.id,32)&&w.name===a.workerName&&w.id!==a.account&&w.subdomain?.url==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&empty(w.tail_consumers)&&!!r&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>empty(r[k])));}
function current(d){must(Array.isArray(d.deployments)&&d.deployments.length===1);const x=d.deployments[0];must(uuid(x.id)&&Array.isArray(x.versions)&&x.versions.length===1&&x.versions[0]?.percentage===100&&uuid(x.versions[0]?.version_id));return {deploymentId:x.id,versionId:x.versions[0].version_id};}
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const unspecified=v=>v===undefined||v===null;
const noTag=v=>unspecified(v)||v==='';
function blankResourceMetadata(v){
 // Reject positive or malformed resource metadata, even if some other
 // response says no bindings. Explicit empty migration structure is allowed.
 must(plain(v)&&noTag(v.migration_tag)&&unspecified(v.assets)&&(unspecified(v.containers)||empty(v.containers)));
 if(!unspecified(v.exports))must(plain(v.exports)&&Object.values(v.exports).every(x=>plain(x)&&x.type==='worker'&&!Object.hasOwn(x,'storage')&&!Object.hasOwn(x,'state')));
 if(!unspecified(v.migrations)){
  must(plain(v.migrations)&&Object.entries(v.migrations).every(([k,x])=>['old_tag','new_tag'].includes(k)?noTag(x):['steps','deleted_classes','new_classes','new_sqlite_classes','renamed_classes','transferred_classes'].includes(k)&&empty(x)));
 }
 if(!unspecified(v.exports_reconciliation)){
  must(plain(v.exports_reconciliation)&&Object.entries(v.exports_reconciliation).every(([k,x])=>['created','deleted','info','removable_entries','renamed','transfer_pending','transferred','updated','warnings'].includes(k)&&empty(x)));
 }
}
function blankMetadata(v,pin){must(v?.id===pin);blankResourceMetadata(v);}
function explicitEmptyVersionBindings(v){
 // The current Worker Version API documents bindings array and env map.
 // Missing BOTH is not evidence. Any present nonempty, NULL or malformed
 // representation fails, even when the other representation is empty.
 const bindings=Object.hasOwn(v,'bindings'),env=Object.hasOwn(v,'env');
 if(bindings)must(empty(v.bindings));
 if(env)must(v.env!==null&&typeof v.env==='object'&&!Array.isArray(v.env)&&Object.getPrototypeOf(v.env)===Object.prototype&&Object.keys(v.env).length===0);
 return bindings||env;
}
// Bind an independently reviewed immutable blank script, not just empty
// bindings. The discovery sealed receipt supplies its exact digest, and the
// deploying operator verifies both the pinned active and latest bytes again.
function blankCodeDigest(v){
 must(typeof v.main_module==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:js|mjs)$/.test(v.main_module)&&Array.isArray(v.modules)&&v.modules.length===1);
 const m=v.modules[0];must(m?.name===v.main_module&&m.content_type==='application/javascript+module'&&typeof m.content_base64==='string'&&m.content_base64.length<=65536);
 const bytes=Buffer.from(m.content_base64,'base64');must(bytes.length>0&&bytes.toString('base64')===m.content_base64);
 return sha(canonicalWakeReviewPlan({mainModule:v.main_module,moduleSha256:sha(bytes)}));
}
function numericProviderCodes(value){
 if(!Array.isArray(value?.errors))return [];
 return [...new Set(value.errors.slice(0,8).map(e=>e?.code).filter(n=>Number.isSafeInteger(n)&&n>0&&n<=999999))];
}
function protectReceipt(receipt,key,raw){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);cipher.setAAD(Buffer.from('YTM-WAKE-HOSTED-RECEIPT-V1:'+sha(raw)));
 const bytes=Buffer.concat([cipher.update(JSON.stringify(receipt),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64url');
}
function validateSecrets(a,values){
 must(exact(values,secrets)&&Object.entries(values).every(([k,v])=>typeof v==='string'&&v.length<=1024&&sha(v)===a.secretDigests[k])&&hex(values.WAKE_QUALIFICATION_TOKEN,64));
 for(const [key,pin] of [[secrets[1],a.vars.ISSUER],[secrets[2],a.vars.BROKER]]){
  const j=JSON.parse(values[key]);must(j.kty==='EC'&&j.crv==='P-256'&&typeof j.d==='string');
  const p=createPublicKey(createPrivateKey({key:j,format:'jwk'})).export({format:'jwk'});
  must(Buffer.concat([Buffer.from([4]),Buffer.from(p.x,'base64url'),Buffer.from(p.y,'base64url')]).toString('hex')===pin);
 }
}
function verifyUpload(v,a,id){
 must(v.id===id&&v.main_module===names[0]&&v.compatibility_date==='2026-12-25'&&(!Object.hasOwn(v,'compatibility_flags')||empty(v.compatibility_flags))&&Array.isArray(v.modules)&&v.modules.length===names.length&&Array.isArray(v.bindings)&&v.bindings.length===publicVars.length+secrets.length+1&&new Set(v.bindings.map(b=>b.name)).size===v.bindings.length&&!v.assets&&(!v.containers||empty(v.containers)));
 for(const m of a.modules){const x=v.modules.find(x=>x.name===m.name);must(x?.content_type==='application/javascript+module'&&typeof x.content_base64==='string');const raw=Buffer.from(x.content_base64,'base64');must(raw.toString('base64')===x.content_base64&&sha(raw)===m.sha256);}
 for(const k of publicVars){const b=v.bindings.find(b=>b.name===k);must(b?.type==='plain_text'&&b.text===a.vars[k]);}
 for(const k of secrets){const b=v.bindings.find(b=>b.name===k);must(b?.type==='secret_text'&&!Object.hasOwn(b,'text')&&!Object.hasOwn(b,'value'));}
 const d=v.bindings.find(b=>b.name==='WAKE_QUALIFICATION');must(d?.type==='durable_object_namespace'&&d.class_name==='WakeQualification'&&(!d.script_name||d.script_name===a.workerName)&&!d.environment&&!d.dispatch_namespace);
 must(hex(d.namespace_id,32)&&d.namespace_id!==a.workerId&&d.namespace_id!==a.account&&v.migration_tag==='v1');
 // Official version GET may derive an env mirror keyed by binding name.
 // It must match the verified binding payload exactly (without name);
 // unknown/extra/conflicting data or exposed secret values fail closed.
 if(Object.hasOwn(v,'env')){
  must(plain(v.env)&&exact(v.env,v.bindings.map(b=>b.name)));
  for(const {name,...binding} of v.bindings)must(plain(v.env[name])&&canonicalWakeReviewPlan(v.env[name])===canonicalWakeReviewPlan(binding));
 }
 return d.namespace_id;
}
export async function runWakeHostedOperator({staticPlan,env,githubToken,cloudToken,readbackToken,receiptKey,secretValues,fetchImpl,now=Date.now}={}){
 let stage='review_configuration',mutationAttempted=false,calls=0,providerHttpStatus=null,providerErrorCodes=[];
 try{
  must(githubToken!==cloudToken&&hex(receiptKey,64)&&typeof fetchImpl==='function');
  stage='review_github_token';must(token(githubToken,8192));
  stage='review_provider_token';must(token(cloudToken));
  stage='review_plan';const initial=now(),{a,environment,comment}=plan(staticPlan,env,initial);must(sha(receiptKey)===a.receiptKeyDigest);
  stage='review_readback_token';if(a.operation==='deploy')must(token(readbackToken)&&readbackToken!==cloudToken&&readbackToken!==githubToken&&sha(readbackToken)===a.readbackTokenDigest);else must(!readbackToken);
  let last=initial;
  async function request(url,tok,method='GET',body,cap=256*1024){const at=now();must(pos(at)&&at>=last&&at<a.expiresAt&&calls<24);last=at;calls++;
   const ac=new AbortController();let timer;
   const provider=tok===cloudToken||(a.operation==='deploy'&&tok===readbackToken);if(provider){providerHttpStatus=null;providerErrorCodes=[];}
   try{const task=async()=>{
    const multipart=body instanceof FormData;
    const r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+tok,Accept:'application/json',...(tok===githubToken?{'X-GitHub-Api-Version':'2026-03-10'}:{}),...(body&&!multipart?{'Content-Type':'application/json'}:{})},...(body?{body:multipart?body:JSON.stringify(body)}:{}),signal:ac.signal});
    if(provider&&Number.isSafeInteger(r?.status)&&r.status>=100&&r.status<=599)providerHttpStatus=r.status;
    must(r?.redirected!==true&&(r?.url===''||r?.url===url)&&!ac.signal.aborted);
    if(r?.ok!==true||r?.status!==200){
      if(provider){try{providerErrorCodes=numericProviderCodes(await bounded(r,16*1024));}catch{}}
      throw fail();
    }
    const data=await bounded(r,cap);if(provider){providerErrorCodes=numericProviderCodes(data);must(!Object.hasOwn(data,'errors')||(Array.isArray(data.errors)&&data.errors.length===0)||data.success!==true);}return data;
   };
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(fail());},Math.min(10000,a.expiresAt-at));});const out=await Promise.race([task(),deadline]);must(!ac.signal.aborted&&now()>=last&&now()<a.expiresAt);last=now();return out;}
   finally{clearTimeout(timer);ac.abort();}
  }
  stage='review_http';const review=await request('https://api.github.com/repos/'+REPO+'/actions/runs/'+env.GITHUB_RUN_ID+'/approvals',githubToken,'GET',undefined,128*1024);
  stage='review_record';must(Array.isArray(review)&&review.length===1);const r=review[0];
  must(r?.state==='approved'&&r.bypassed!==true&&r.bypass!==true&&r.admin_bypass!==true&&r.user?.id===a.reviewerId&&Array.isArray(r.environments)&&r.environments.length===1&&r.environments[0]?.id===a.environmentId&&r.environments[0]?.name===environment&&typeof r.comment==='string'&&r.comment.length===comment.length&&timingSafeEqual(Buffer.from(r.comment),Buffer.from(comment)));
  // No provider request prior to this point.
  const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
  const cf=async(p,method='GET',body,cap=256*1024)=>{
   must(method==='GET'||(method==='PUT'&&a.operation==='deploy'&&p==='scripts/'+a.workerName));
   // Reader exclusively performs all metadata/content reads; Editor is
   // reserved for the one exact direct mutation. No token is substituted.
   const tok=method==='GET'&&a.operation==='deploy'?readbackToken:cloudToken;
   const r=await request(base+p,tok,method,body,cap);must(r?.success===true&&!!r.result);return r.result;
  };
  const depPath='scripts/'+a.workerName+'/deployments?page=1&per_page=1',cronPath='scripts/'+a.workerName+'/schedules';
  const byName='workers/'+a.workerName;stage='discovery';const w=await cf(byName);refsBlank(w,a);
  const wp='workers/'+w.id;const d=current(await cf(depPath)),version=await cf(wp+'/versions/'+d.versionId+'?include=modules','GET',undefined,256*1024);
  blankMetadata(version,d.versionId);const codeDigest=blankCodeDigest(version);
  if(!explicitEmptyVersionBindings(version)){
   // Deprecated but officially documented scoped read fallback: script and
   // version settings, never unknown=>empty. Settings describe the script,
   // not an immutable version; require the independently reviewed sole-writer
   // gate, same latest ID on either side and same active deployment after.
   const latest=wp+'/versions/latest';
   const before=await cf(latest);blankMetadata(before,d.versionId);explicitEmptyVersionBindings(before);
   const settings=await cf('scripts/'+a.workerName+'/settings');
   blankResourceMetadata(settings);must(empty(settings.bindings));explicitEmptyVersionBindings(settings);
   const after=await cf(latest);blankMetadata(after,d.versionId);explicitEmptyVersionBindings(after);
  }
  must(empty((await cf(cronPath)).schedules));
  const w2=await cf(wp);refsBlank(w2,a);must(w.id===w2.id&&JSON.stringify(current(await cf(depPath)))===JSON.stringify(d));
  if(a.operation==='discover')return {status:'ok',productionEligible:false,sealedReceipt:protectReceipt({workerId:w.id,...d,workerName:a.workerName,blankCodeDigest:codeDigest},receiptKey,staticPlan),requests:calls};
  stage='upload_preflight';must(a.workerId===w.id&&a.blankVersionId===d.versionId&&a.blankDeploymentId===d.deploymentId&&a.blankCodeDigest===codeDigest);validateSecrets(a,secretValues);
  // Cloudflare documents direct script upload as the deployment path for new
  // Durable Object migrations; versions-only uploads cannot apply a migration.
  // The fixed prior resource remains the only destination. Multipart uses
  // independently reviewed module bytes; never construct an arbitrary path.
  const body=new FormData();
  const metadata={main_module:names[0],compatibility_date:'2026-12-25',compatibility_flags:[],bindings:[...publicVars.map(name=>({name,type:'plain_text',text:a.vars[name]})),...secrets.map(name=>({name,type:'secret_text',text:secretValues[name]})),{name:'WAKE_QUALIFICATION',type:'durable_object_namespace',class_name:'WakeQualification'}],migrations:{new_tag:'v1',new_sqlite_classes:['WakeQualification']},logpush:false,observability:{enabled:false},tail_consumers:[]};
  body.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}),'metadata.json');
  for(const m of a.modules){const bytes=await readFile(new URL('./'+m.name,import.meta.url));must(bytes.length<=256*1024&&sha(bytes)===m.sha256);body.append(m.name,new Blob([bytes],{type:'application/javascript+module'}),m.name);}
  // Refuse an unexpected newer not-yet-active version, even if the active
  // deployment still looks blank. Re-check name->immutable ID immediately
  // before the sole name-addressed mutation; the scoped token independently
  // prevents editing another immutable Worker.
  const latest=await cf(wp+'/versions/latest?include=modules', 'GET', undefined,256*1024);blankMetadata(latest,d.versionId);must(blankCodeDigest(latest)===codeDigest&&explicitEmptyVersionBindings(latest));
  const preWriteWorker=await cf(byName);refsBlank(preWriteWorker,a);must(preWriteWorker.id===w.id&&JSON.stringify(current(await cf(depPath)))===JSON.stringify(d)&&empty((await cf(cronPath)).schedules));
  stage='initial_direct_deploy';mutationAttempted=true;const applied=await cf('scripts/'+a.workerName,'PUT',body,256*1024);
  // Official script upload returns a script name and applied migration tag,
  // not an immutable version/deployment ID. Resolve those independently by
  // exact subsequent readback. Never rely on transport ACK alone.
  must(applied?.id===a.workerName&&applied.migration_tag==='v1'&&applied.has_modules===true&&applied.has_assets!==true&&applied.logpush===false&&applied.observability?.enabled===false);
  stage='deployment_readback';const final=current(await cf(depPath));must(final.deploymentId!==d.deploymentId&&final.versionId!==d.versionId);
  const namespaceId=verifyUpload(await cf(wp+'/versions/'+final.versionId+'?include=modules','GET',undefined,2*1024*1024),a,final.versionId);
  const endWorker=await cf(wp);refsBlank(endWorker,a);must(endWorker.id===w.id&&JSON.stringify(current(await cf(depPath)))===JSON.stringify(final)&&empty((await cf(cronPath)).schedules));
  return {status:'ok',productionEligible:false,sealedReceipt:protectReceipt({workerName:a.workerName,workerId:w.id,namespaceId,...final},receiptKey,staticPlan),requests:calls};
 }catch{return {status:stage+'_unconfirmed',productionEligible:false,cleanupRequired:mutationAttempted,requests:calls,...(providerHttpStatus!==null?{providerHttpStatus}:{}),...(providerErrorCodes.length?{providerErrorCodes}: {})};}
}
export const wakeReviewModuleInputs=Object.freeze([...names]);
