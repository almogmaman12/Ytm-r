// Actual manual isolated Worker discovery / one-shot initial migration operator.
// Native approval is authenticated inside each invocation before any provider
// request. Discovery alone is read-only. Only an exact pre-existing blank Worker
// can receive one documented direct script deploy; never create Workers.
import {createHash,timingSafeEqual,createCipheriv,randomBytes,createPrivateKey,createPublicKey} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {canonicalWakeReviewPlan} from './wake-isolated-version-operator.mjs';
import {readBlankWorkerSource} from './native-blank-source-readback.mjs';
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
 must(exact(a,deploy?[...fields,'workerId','blankVersionId','blankDeploymentId','blankCodeDigest','blankSourceProof','readbackScope','readbackTokenDigest','vars','modules','secretDigests']:[...fields,'reviewPolicy'])&&raw===canonicalWakeReviewPlan(a)&&a.format==='ytmr-wake-hosted-operator-v1'&&
 flags.every(k=>a[k]===true)&&a.scope===(deploy?'Individual Workers Editor':'Individual Workers Content Read-Only')&&hex(a.account,32)&&typeof a.workerName==='string'&&/^ytmr-wake-qualification-[a-z0-9][a-z0-9-]{0,39}$/.test(a.workerName)&&typeof a.accountSubdomain==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(a.accountSubdomain)&&hex(a.reviewNonce,64)&&hex(a.receiptKeyDigest,64)&&pos(a.issuedAt)&&pos(a.expiresAt)&&a.issuedAt<=t&&t<a.expiresAt&&a.expiresAt-a.issuedAt<=20*60000&&hex(a.sha,40)&&pos(a.environmentId)&&pos(a.reviewerId));
 if(!deploy)must(a.reviewPolicy==='owner-native-read-only'&&env?.GITHUB_ACTOR_ID===String(a.reviewerId));
 if(deploy){
  must(hex(a.workerId,32)&&a.workerId!==a.account&&uuid(a.blankVersionId)&&uuid(a.blankDeploymentId)&&hex(a.blankCodeDigest,64)&&a.readbackScope==='Individual Workers Content Read-Only'&&hex(a.readbackTokenDigest,64)&&exact(a.vars,publicVars)&&Object.values(a.vars).every(x=>typeof x==='string'&&x.length<=2048)&&exact(a.secretDigests,secrets)&&Object.values(a.secretDigests).every(x=>hex(x,64))&&Array.isArray(a.modules)&&a.modules.length===names.length&&names.every((n,i)=>exact(a.modules[i],['name','sha256'])&&a.modules[i].name===n&&hex(a.modules[i].sha256,64)));
  const proof=a.blankSourceProof;must(exact(proof,['format','runId','sha','receiptDigest','documentDigest','reviewCommentDigest','readerPlan','artifactId','artifactDigest','moduleName','moduleSha256','sourceMethod'])&&proof.format==='ytmr-wake-blank-source-proof-v2'&&typeof proof.runId==='string'&&/^[1-9][0-9]{0,18}$/.test(proof.runId)&&proof.runId!==env.GITHUB_RUN_ID&&proof.sha===a.sha&&typeof proof.readerPlan==='string'&&sha(proof.readerPlan)===proof.documentDigest&&pos(proof.artifactId)&&[proof.artifactDigest,proof.receiptDigest,proof.documentDigest,proof.reviewCommentDigest,proof.moduleSha256].every(x=>hex(x,64))&&typeof proof.moduleName==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:js|mjs)$/.test(proof.moduleName)&&['immutable_modules','immutable_modules_with_settings','bracketed_legacy'].includes(proof.sourceMethod)&&sha(canonicalWakeReviewPlan({mainModule:proof.moduleName,moduleSha256:proof.moduleSha256}))===a.blankCodeDigest);
  const v=a.vars;must(v.WAKE_QUALIFICATION_ENABLED==='isolated-p256-v1'&&v.WAKE_QUALIFICATION_EXPIRES_AT===String(a.expiresAt)&&v.WAKE_QUALIFICATION_ORIGIN==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'&&origin(v.WAKE_QUALIFICATION_ORIGIN)&&origin(v.OWNER_ORIGIN)&&v.OWNER_ORIGIN!==v.WAKE_QUALIFICATION_ORIGIN&&['native','agent'].includes(v.ROLE)&&[v.WAKE_QUALIFICATION_ID,v.SCOPE,v.INSTANCE,v.OWNER_SCOPE].every(x=>hex(x,32))&&new Set([v.WAKE_QUALIFICATION_ID,v.SCOPE,v.INSTANCE,v.OWNER_SCOPE]).size===4&&[v.OWNER,v.ISSUER,v.BROKER].every(x=>hex(x,130)&&x.startsWith('04'))&&new Set([v.OWNER,v.ISSUER,v.BROKER]).size===3&&/^[A-Za-z0-9_-]{1,1400}$/.test(v.CREDENTIAL)&&/^[A-Za-z0-9_-]{1,512}$/.test(v.PASSKEY));
 }
 must(env?.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===WF&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_SHA===a.sha&&env.WAKE_OPERATION===a.operation&&typeof env.GITHUB_RUN_ID==='string'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID));
 const environment=deploy?'isolated-wake-upload':'isolated-wake-discovery';
 const comment='ytmr-wake-host-v1:'+sha(canonicalWakeReviewPlan({domain:'YTM-WAKE-HOSTED-OPERATOR-V1',documentDigest:sha(raw),repo:REPO,workflow:WF,environment,operation:a.operation,run:env.GITHUB_RUN_ID,attempt:'1',sha:a.sha,environmentId:a.environmentId,reviewerId:a.reviewerId,expiry:a.expiresAt,...(!deploy?{reviewPolicy:a.reviewPolicy,actorId:env.GITHUB_ACTOR_ID}:{})}));
 return {a,environment,comment};
}
export function makeWakeHostedReviewComment({staticPlan,env,now=Date.now}={}){try{return plan(staticPlan,env,now()).comment;}catch{throw fail();}}
function verifyNativeReview(review,a,environment,comment){
 must(Array.isArray(review)&&review.length===1);const r=review[0];
 must(r?.state==='approved'&&r.bypassed!==true&&r.bypass!==true&&r.admin_bypass!==true&&r.user?.id===a.reviewerId&&Array.isArray(r.environments)&&r.environments.length===1&&r.environments[0]?.id===a.environmentId&&r.environments[0]?.name===environment&&typeof r.comment==='string'&&r.comment.length===comment.length&&timingSafeEqual(Buffer.from(r.comment),Buffer.from(comment)));
}
async function verifyPriorDiscovery({a,env,github,now}){
 const p=a.blankSourceProof,prior=await github('actions/runs/'+p.runId);
 const owner=x=>x?.id===a.reviewerId&&x.login==='almogmaman12';
 must(String(prior?.id)===p.runId&&prior.head_sha===a.sha&&prior.head_branch==='main'&&prior.repository?.full_name===REPO&&prior.head_repository?.full_name===REPO&&prior.path==='.github/workflows/wake-isolated-deploy.yml'&&prior.event==='workflow_dispatch'&&prior.run_attempt===1&&prior.status==='completed'&&prior.conclusion==='success'&&owner(prior.actor)&&owner(prior.triggering_actor)&&prior.display_title==='Isolated wake owner read-only discovery');
 const readerEnv={...env,GITHUB_RUN_ID:p.runId,GITHUB_ACTOR_ID:String(prior.actor.id),WAKE_OPERATION:'discover'};
 const proved=plan(p.readerPlan,readerEnv,now());
 must(proved.a.operation==='discover'&&proved.a.account===a.account&&proved.a.workerName===a.workerName&&proved.a.accountSubdomain===a.accountSubdomain&&proved.a.reviewerId===a.reviewerId&&proved.a.sha===a.sha&&proved.a.expiresAt>=a.expiresAt&&proved.a.issuedAt<=a.issuedAt&&proved.a.environmentId!==a.environmentId&&sha(proved.comment)===p.reviewCommentDigest);
 verifyNativeReview(await github('actions/runs/'+p.runId+'/approvals'),proved.a,proved.environment,proved.comment);
 const listed=await github('actions/runs/'+p.runId+'/artifacts?per_page=10');
 must(listed?.total_count===1&&Array.isArray(listed.artifacts)&&listed.artifacts.length===1);const art=listed.artifacts[0];
 must(art.id===p.artifactId&&art.name==='isolated-wake-blank-readback-'+p.runId&&art.expired===false&&pos(art.size_in_bytes)&&art.size_in_bytes<=256*1024&&art.digest==='sha256:'+p.artifactDigest);
 return p.runId;
}
function verifyPriorReceipt(a,receipt){
 const p=a.blankSourceProof;must(typeof receipt==='string'&&Buffer.byteLength(receipt)<=256*1024&&sha(receipt)===p.receiptDigest&&/^[A-Za-z0-9_-]+$/.test(receipt));
 const bytes=Buffer.from(receipt,'base64url');must(bytes.length>60&&bytes.toString('base64url')===receipt);
 const identity=sha(canonicalWakeReviewPlan({workerName:a.workerName,workerId:a.workerId,versionId:a.blankVersionId,deploymentId:a.blankDeploymentId}));must(bytes.subarray(0,32).toString('hex')===identity);
}
// GitHub-only preflight before the fixed artifact fetch. No provider token or
// request is available here; the full operator repeats these independent guards.
export async function preflightWakeBlankArtifactDownload({staticPlan,env,githubToken,fetchImpl,now=Date.now}={}){
 must(token(githubToken,8192)&&typeof fetchImpl==='function');const {a,environment,comment}=plan(staticPlan,env,now());must(a.operation==='deploy');let calls=0;
 const github=async path=>{must(calls++<4&&now()<a.expiresAt);const url='https://api.github.com/repos/'+REPO+'/'+path;const ac=new AbortController();let timer;try{const task=async()=>{const r=await fetchImpl(url,{method:'GET',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+githubToken,Accept:'application/json','X-GitHub-Api-Version':'2026-03-10'},signal:ac.signal});must(r?.ok===true&&r.status===200&&r.redirected!==true&&(r.url===''||r.url===url)&&!ac.signal.aborted);return bounded(r,128*1024);};const v=await Promise.race([task(),new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(fail());},Math.min(10000,a.expiresAt-now()));})]);must(!ac.signal.aborted&&now()<a.expiresAt);return v;}finally{clearTimeout(timer);ac.abort();}};
 verifyNativeReview(await github('actions/runs/'+env.GITHUB_RUN_ID+'/approvals'),a,environment,comment);return verifyPriorDiscovery({a,env,github,now});
}
async function boundedBytes(r,cap){
 const reader=r.body?.getReader();must(!!reader);let n=0;const chunks=[];
 try{for(;;){const{done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=cap);chunks.push(Buffer.from(value));}}
 catch{try{await reader.cancel();}catch{}throw fail();}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
const bounded=async(r,cap)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBytes(r,cap)));
function refsBlank(w,a,mark=()=>{}){const r=w.references;
 mark('worker_identity');must(hex(w.id,32)&&w.name===a.workerName&&w.id!==a.account);
 mark('worker_origin');must(w.subdomain?.url==='https://'+a.workerName+'.'+a.accountSubdomain+'.workers.dev'&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false);
 mark('worker_observability');must(w.logpush===false&&w.observability?.enabled===false&&empty(w.tail_consumers));
 mark('worker_references');must(!!r&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>empty(r[k])));}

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
function blankCodeDigest({name,bytes}){
 must(typeof name==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:js|mjs)$/.test(name)&&Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=64*1024);
 return sha(canonicalWakeReviewPlan({mainModule:name,moduleSha256:sha(bytes)}));
}
function numericProviderCodes(value){
 if(!Array.isArray(value?.errors))return [];
 return [...new Set(value.errors.slice(0,8).map(e=>e?.code).filter(n=>Number.isSafeInteger(n)&&n>0&&n<=999999))];
}
function protectReceipt(receipt,key,raw,env){
 // Versioned frame exposes only a one-way digest of exact immutable IDs.
 // Run, signed source, plan and resource/version identity are all AEAD-bound.
 const identityDigest=sha(canonicalWakeReviewPlan({workerName:receipt.workerName,workerId:receipt.workerId,versionId:receipt.versionId,deploymentId:receipt.deploymentId}));
 const aad=canonicalWakeReviewPlan({domain:'YTM-WAKE-HOSTED-RECEIPT-V2',documentDigest:sha(raw),run:env.GITHUB_RUN_ID,attempt:'1',sha:env.GITHUB_SHA,identityDigest});
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);cipher.setAAD(Buffer.from(aad));
 const bytes=Buffer.concat([cipher.update(JSON.stringify(receipt),'utf8'),cipher.final()]);
 return Buffer.concat([Buffer.from(identityDigest,'hex'),iv,cipher.getAuthTag(),bytes]).toString('base64url');
}
function validateSecrets(a,values){
 must(exact(values,secrets)&&Object.entries(values).every(([k,v])=>typeof v==='string'&&v.length<=1024&&sha(v)===a.secretDigests[k])&&hex(values.WAKE_QUALIFICATION_TOKEN,64));
 for(const [key,pin] of [[secrets[1],a.vars.ISSUER],[secrets[2],a.vars.BROKER]]){
  const j=JSON.parse(values[key]);must(j.kty==='EC'&&j.crv==='P-256'&&typeof j.d==='string');
  const p=createPublicKey(createPrivateKey({key:j,format:'jwk'})).export({format:'jwk'});
  must(Buffer.concat([Buffer.from([4]),Buffer.from(p.x,'base64url'),Buffer.from(p.y,'base64url')]).toString('hex')===pin);
 }
}
function verifyUpload(v,a,id,mark=()=>{}){
 mark('version_identity');must(v.id===id&&v.main_module===names[0]&&v.compatibility_date==='2026-12-25'&&(!Object.hasOwn(v,'compatibility_flags')||empty(v.compatibility_flags)));
 mark('version_module_shape');must(Array.isArray(v.modules)&&v.modules.length===names.length);
 mark('version_binding_shape');must(Array.isArray(v.bindings)&&v.bindings.length===publicVars.length+secrets.length+1&&new Set(v.bindings.map(b=>b.name)).size===v.bindings.length);
 mark('version_resource_shape');must(!v.assets&&(!v.containers||empty(v.containers)));
 mark('version_module_digest');
 for(const m of a.modules){const x=v.modules.find(x=>x.name===m.name);must(x?.content_type==='application/javascript+module'&&typeof x.content_base64==='string');const raw=Buffer.from(x.content_base64,'base64');must(raw.toString('base64')===x.content_base64&&sha(raw)===m.sha256);}
 mark('version_public_binding');for(const k of publicVars){const b=v.bindings.find(b=>b.name===k);must(b?.type==='plain_text'&&b.text===a.vars[k]);}
 mark('version_secret_shape');for(const k of secrets){const b=v.bindings.find(b=>b.name===k);must(b?.type==='secret_text'&&!Object.hasOwn(b,'text')&&!Object.hasOwn(b,'value'));}
 mark('version_namespace_shape');const d=v.bindings.find(b=>b.name==='WAKE_QUALIFICATION');must(d?.type==='durable_object_namespace'&&d.class_name==='WakeQualification'&&(!d.script_name||d.script_name===a.workerName)&&!d.environment&&!d.dispatch_namespace);
 must(hex(d.namespace_id,32)&&d.namespace_id!==a.workerId&&d.namespace_id!==a.account);
 mark('version_migration_tag');must(v.migration_tag==='v1');
 // Official version GET may derive an env mirror keyed by binding name.
 // It must match the verified binding payload exactly (without name);
 // unknown/extra/conflicting data or exposed secret values fail closed.
 mark('version_env_mirror');if(Object.hasOwn(v,'env')){
  must(plain(v.env)&&exact(v.env,v.bindings.map(b=>b.name)));
  for(const {name,...binding} of v.bindings)must(plain(v.env[name])&&canonicalWakeReviewPlan(v.env[name])===canonicalWakeReviewPlan(binding));
 }
 return d.namespace_id;
}
export async function runWakeHostedOperator({staticPlan,env,githubToken,cloudToken,readbackToken,receiptKey,secretValues,blankReceipt,fetchImpl,now=Date.now}={}){
 let stage='review_configuration',mutationAttempted=false,calls=0,providerHttpStatus=null,providerErrorCodes=[],readbackStep=null,blankSourceMethod=null;
 const markReadback=step=>{readbackStep=step;};
 try{
  must(githubToken!==cloudToken&&hex(receiptKey,64)&&typeof fetchImpl==='function');
  stage='review_github_token';must(token(githubToken,8192));
  stage='review_provider_token';must(token(cloudToken));
  stage='review_plan';const initial=now(),{a,environment,comment}=plan(staticPlan,env,initial);must(sha(receiptKey)===a.receiptKeyDigest);
  stage='review_readback_token';if(a.operation==='deploy')must(token(readbackToken)&&readbackToken!==cloudToken&&readbackToken!==githubToken&&sha(readbackToken)===a.readbackTokenDigest);else must(!readbackToken);
  let last=initial;
  async function request(url,tok,method='GET',body,cap=256*1024,rawResponse=false){const at=now();must(pos(at)&&at>=last&&at<a.expiresAt&&calls<(a.operation==='discover'?13:26));last=at;calls++;
   const ac=new AbortController();let timer;
   const provider=tok===cloudToken||(a.operation==='deploy'&&tok===readbackToken);if(provider){providerHttpStatus=null;providerErrorCodes=[];}
   try{const task=async()=>{
    const multipart=body instanceof FormData;
    const r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+tok,Accept:rawResponse?'multipart/form-data':'application/json',...(tok===githubToken?{'X-GitHub-Api-Version':'2026-03-10'}:{}),...(body&&!multipart?{'Content-Type':'application/json'}:{})},...(body?{body:multipart?body:JSON.stringify(body)}:{}),signal:ac.signal});
    if(provider&&Number.isSafeInteger(r?.status)&&r.status>=100&&r.status<=599)providerHttpStatus=r.status;
    must(r?.redirected!==true&&(r?.url===''||r?.url===url)&&!ac.signal.aborted);
    if(r?.ok!==true||r?.status!==200){
      if(provider){try{providerErrorCodes=numericProviderCodes(await bounded(r,16*1024));}catch{}}
      throw fail();
    }
    if(rawResponse)return {bytes:await boundedBytes(r,cap),contentType:r.headers?.get('content-type')||''};
    const data=await bounded(r,cap);if(provider){providerErrorCodes=numericProviderCodes(data);must(!Object.hasOwn(data,'errors')||(Array.isArray(data.errors)&&data.errors.length===0)||data.success!==true);}return data;
   };
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(fail());},Math.min(10000,a.expiresAt-at));});const out=await Promise.race([task(),deadline]);must(!ac.signal.aborted&&now()>=last&&now()<a.expiresAt);last=now();return out;}
   finally{clearTimeout(timer);ac.abort();}
  }
  stage='review_http';const review=await request('https://api.github.com/repos/'+REPO+'/actions/runs/'+env.GITHUB_RUN_ID+'/approvals',githubToken,'GET',undefined,128*1024);
  stage='review_record';verifyNativeReview(review,a,environment,comment);
  if(a.operation==='deploy'){stage='prior_discovery_receipt';verifyPriorReceipt(a,blankReceipt);stage='prior_discovery_provenance';await verifyPriorDiscovery({a,env,now,github:path=>request('https://api.github.com/repos/'+REPO+'/'+path,githubToken,'GET',undefined,128*1024)});}
  // No provider request prior to this point.
  const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
  const cf=async(p,method='GET',body,cap=256*1024)=>{
   must(method==='GET'||(method==='PUT'&&a.operation==='deploy'&&p==='scripts/'+a.workerName));
   // Reader exclusively performs all metadata/content reads; Editor is
   // reserved for the one exact direct mutation. No token is substituted.
   const tok=method==='GET'&&a.operation==='deploy'?readbackToken:cloudToken;
   const r=await request(base+p,tok,method,body,cap);must(r?.success===true&&!!r.result);return r.result;
  };
  const rawGet=async(p,cap)=>{must(p==='scripts/'+a.workerName);return request(base+p,a.operation==='deploy'?readbackToken:cloudToken,'GET',undefined,cap,true);};
  const depPath='scripts/'+a.workerName+'/deployments?page=1&per_page=1',cronPath='scripts/'+a.workerName+'/schedules';
  const byName='workers/'+a.workerName;stage='discovery';const w=await cf(byName);refsBlank(w,a);
  const wp='workers/'+w.id;const d=current(await cf(depPath));
  // Read exact immutable metadata first. Only a documented omission in a
  // successful response may reach the version-bracketed settings/source
  // path; no permission/HTTP/malformed response is retried or bypassed.
  const source=await readBlankWorkerSource({workerId:w.id,workerName:a.workerName,versionId:d.versionId,deploymentId:d.deploymentId,rawGet,mark:s=>{stage=s;},get:async(p,cap)=>{
   const v=await cf(p,'GET',undefined,cap);
   // Preserve all existing strict Wake blank resource checks, including
   // contradictory migrations, reconciliation, env and binding metadata.
   if(p.startsWith(wp+'/versions/')){blankMetadata(v,d.versionId);explicitEmptyVersionBindings(v);}
   else if(p==='scripts/'+a.workerName+'/settings'){blankResourceMetadata(v);must(empty(v.bindings));explicitEmptyVersionBindings(v);}
   return v;
  }});
  blankSourceMethod=source.method;const codeDigest=blankCodeDigest(source);stage='discovery';
  must(empty((await cf(cronPath)).schedules));
  const w2=await cf(wp);refsBlank(w2,a);must(w.id===w2.id&&JSON.stringify(current(await cf(depPath)))===JSON.stringify(d));
  if(a.operation==='discover')return {status:'ok',productionEligible:false,sealedReceipt:protectReceipt({workerId:w.id,...d,workerName:a.workerName,blankCodeDigest:codeDigest,blankSourceProof:{format:'ytmr-wake-blank-source-proof-v2',runId:env.GITHUB_RUN_ID,sha:env.GITHUB_SHA,documentDigest:sha(staticPlan),reviewCommentDigest:sha(comment),moduleName:source.name,moduleSha256:sha(source.bytes),sourceMethod:source.method,moduleContentBase64:source.bytes.toString('base64')}},receiptKey,staticPlan,env),requests:calls};
  stage='upload_preflight';must(a.workerId===w.id&&a.blankVersionId===d.versionId&&a.blankDeploymentId===d.deploymentId&&a.blankCodeDigest===codeDigest&&a.blankSourceProof.moduleName===source.name&&a.blankSourceProof.moduleSha256===sha(source.bytes));validateSecrets(a,secretValues);
  // Cloudflare documents direct script upload as the deployment path for new
  // Durable Object migrations; versions-only uploads cannot apply a migration.
  // The fixed prior resource remains the only destination. Multipart uses
  // independently reviewed module bytes; never construct an arbitrary path.
  const body=new FormData();
  const metadata={main_module:names[0],compatibility_date:'2026-12-25',compatibility_flags:[],bindings:[...publicVars.map(name=>({name,type:'plain_text',text:a.vars[name]})),...secrets.map(name=>({name,type:'secret_text',text:secretValues[name]})),{name:'WAKE_QUALIFICATION',type:'durable_object_namespace',class_name:'WakeQualification'}],migrations:{new_tag:'v1',new_sqlite_classes:['WakeQualification']},logpush:false,observability:{enabled:false},tail_consumers:[]};
  body.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}),'metadata.json');
  for(const m of a.modules){const bytes=await readFile(new URL('./'+m.name,import.meta.url));must(bytes.length<=256*1024&&sha(bytes)===m.sha256);body.append(m.name,new Blob([bytes],{type:'application/javascript+module'}),m.name);}
  // The immutable version ID already binds proven source bytes. Require
  // latest still identifies exactly that source/version, not a second
  // content read; explicitly present blank metadata must still agree.
  // Re-check name->immutable ID before the sole scoped mutation.
  const latest=await cf(wp+'/versions/latest');blankMetadata(latest,d.versionId);explicitEmptyVersionBindings(latest);
  const preWriteWorker=await cf(byName);refsBlank(preWriteWorker,a);must(preWriteWorker.id===w.id&&JSON.stringify(current(await cf(depPath)))===JSON.stringify(d)&&empty((await cf(cronPath)).schedules));
  stage='initial_direct_deploy';mutationAttempted=true;const applied=await cf('scripts/'+a.workerName,'PUT',body,256*1024);
  // Official script upload returns a script name and applied migration tag,
  // not an immutable version/deployment ID. Resolve those independently by
  // exact subsequent readback. Never rely on transport ACK alone.
  must(applied?.id===a.workerName&&applied.migration_tag==='v1'&&applied.has_modules===true&&applied.has_assets!==true&&applied.logpush===false&&applied.observability?.enabled===false);
  stage='deployment_readback';markReadback('active_deployment_get');const activeDeployment=await cf(depPath);
  markReadback('active_deployment_shape');const final=current(activeDeployment);must(final.deploymentId!==d.deploymentId&&final.versionId!==d.versionId);
  markReadback('version_get');const namespaceId=verifyUpload(await cf(wp+'/versions/'+final.versionId+'?include=modules','GET',undefined,2*1024*1024),a,final.versionId,markReadback);
  markReadback('final_worker_get');const endWorker=await cf(wp);refsBlank(endWorker,a,markReadback);
  markReadback('final_worker_identity');must(endWorker.id===w.id);
  markReadback('final_deployment_get');const endDeployment=await cf(depPath);markReadback('final_deployment_shape');must(JSON.stringify(current(endDeployment))===JSON.stringify(final));
  markReadback('final_schedules_get');const endSchedules=await cf(cronPath);markReadback('final_schedules_shape');must(empty(endSchedules.schedules));
  return {status:'ok',productionEligible:false,sealedReceipt:protectReceipt({workerName:a.workerName,workerId:w.id,namespaceId,...final},receiptKey,staticPlan,env),requests:calls};
 }catch{return {status:stage+'_unconfirmed',productionEligible:false,cleanupRequired:mutationAttempted,requests:calls,...(stage==='deployment_readback'?{readbackStep,blankSourceMethod}:{}),...(providerHttpStatus!==null?{providerHttpStatus}:{}),...(providerErrorCodes.length?{providerErrorCodes}: {})};}
}
export const wakeReviewModuleInputs=Object.freeze([...names]);
