// Manual isolated qualification only. No default transport, no deployment or
// cleanup API mutation. Native GitHub review must be proved before Cloudflare.
import {createHash,createPrivateKey,createPublicKey,sign,randomBytes,randomUUID,createCipheriv,hkdfSync,pbkdf2Sync,timingSafeEqual} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {validateHostedQualificationPlan,canonical,buildQualificationArtifact,bounds,deploymentRules} from './native-do-isolated-qualification-plan.mjs';
import {fictionalDoAuthority} from './native-do-isolated-qualification-fixture.mjs';
import {qualificationBindings,qualificationRateIds,qualificationRateKeyProof} from './native-do-isolated-qualification-worker.mjs';
import protocol from '../cloud-native-write-log-protocol.js';
import {createNativeDoAuthorityClient} from './native-independent-authority-do.mjs';
import {applicationConfig,appMac,appAppendSubject,appDrainSubject,appResourceDigest} from './native-independent-application-log-do.mjs';
const raw=JSON.stringify,sha=x=>createHash('sha256').update(x).digest('hex'),key=()=>randomBytes(32).toString('hex');
const denied=()=>Error('Isolated native DO functional unconfirmed');
const must=x=>{if(x!==true)throw denied();};
const equal=(a,b)=>must(isDeepStrictEqual(a,b));
const exact=(x,fields)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const token=x=>typeof x==='string'&&x.length>=20&&x.length<=8192&&/^[\x21-\x7e]+$/.test(x);
const empty=x=>Array.isArray(x)&&x.length===0;
const REPO='almogmaman12/Ytm-r',authPath='/v1/native-independent-authority',appPath='/v1/native-independent-application-log',admin='/qualification/native-do/v1';
const secretNames=qualificationBindings.nativeSecrets;
export {qualificationRateIds};
const publicNames=[...qualificationBindings.common.filter(k=>!['QUAL_TOKEN','QUAL_RATE_ROOT',...deploymentRules.bindingNames].includes(k)),...qualificationBindings.nativeVars,'QUAL_SEED_DIGEST'];
const keyNames=['authorityPrivate','floorPrivate','appPrivate','journalKey','QUAL_TOKEN','QUAL_RATE_ROOT',...secretNames];
// Commitment to the exact public binding payload, not a password, secret
// credential or native authority hash. Use a versioned, domain-separated KDF
// to make this plan-level commitment robust even if a future mistake exposes
// a lower-entropy field; the allowlist forbids private keys and bearers.
// This runs only in the Node provisioning/functional controllers, not Workers.
export function publicBindingsCommitment(vars,qualificationId){
 must(hex(qualificationId)&&exact(vars,publicNames)&&vars.QUAL_ID===qualificationId&&Object.values(vars).every(v=>typeof v==='string'&&Buffer.byteLength(v)<=8192));
 const payload=canonical(vars),salt='YTM-NATIVE-DO-PUBLIC-BINDINGS-COMMITMENT-V2:'+qualificationId;
 return pbkdf2Sync(payload,salt,600000,32,'sha256').toString('hex');
}

function signer(pem){
 must(typeof pem==='string'&&pem.length<=512);const privateKey=createPrivateKey(pem);must(privateKey.asymmetricKeyType==='ed25519'&&privateKey.export({type:'pkcs8',format:'pem'})===pem);
 const publicKey=createPublicKey(privateKey);return {pem:publicKey.export({type:'spki',format:'pem'}),digest:sha(publicKey.export({type:'spki',format:'der'})),envelope:v=>{const body=raw(v);return {body,signature:sign(null,Buffer.from(body),privateKey).toString('base64url')};}};
}
// Also the local provisioning recipe: deterministic seed from plan-bound
// synthetic key material. No random identifier from any real app/database.
export function buildSyntheticQualification({qualificationId,origin,objectId,issuedAt,expiresAt,keys,requestBudget=48}={}){
 must(exact(keys,keyNames)&&[keys.journalKey,keys.QUAL_TOKEN,keys.QUAL_RATE_ROOT,...secretNames.map(k=>keys[k])].every(hex)&&new Set([keys.journalKey,keys.QUAL_TOKEN,keys.QUAL_RATE_ROOT,...secretNames.map(k=>keys[k])]).size===7&&hex(objectId)&&Number.isSafeInteger(requestBudget)&&requestBudget>=32&&requestBudget<=48);
 const transition=signer(keys.authorityPrivate),floor=signer(keys.floorPrivate),app=signer(keys.appPrivate),f=fictionalDoAuthority(qualificationId);must(new Set([transition.digest,floor.digest,app.digest]).size===3);
 const budget={requests:requestBudget,reads:requestBudget*4096,writes:requestBudget*64};
 const p={namespace:f.namespace,generation:f.generation,deploymentDigest:f.deploymentDigest,objectId,genesisDigest:f.genesisDigest,endpointDigest:sha(origin+authPath),verifierDigest:transition.digest,floorVerifierDigest:floor.digest,budgetDigest:sha(raw(budget))},pinDigest=sha(raw(p));
 const appPin={version:1,authorityPinDigest:pinDigest,namespace:protocol.nativeWriteLogNamespace(f.deploymentDigest),generation:f.generation,journalResourceDigest:appResourceDigest(p),journalKeyDigest:protocol.nativeWriteLogKeyDigest(keys.journalKey),grantVerifierDigest:app.digest,ownerResources:f.ownerResources,authorityReserveRequests:4};
 const proofAt=(before,after,t)=>transition.envelope({version:1,kind:'native-authority-transition-proof-v1',pinDigest,beforeDigest:sha(before),afterDigest:sha(after),evidenceDigest:sha('isolated synthetic exact transition '+qualificationId),issuedAt:t-100,expiresAt:t+60000});
 const baselineRaw=raw({version:1,kind:'native-independent-app-log-baseline-v1',namespace:appPin.namespace,generation:f.generation,index:'8',authorityDigest:sha(raw(f.retired)),checkpointDigest:f.cp.digest});
 const baseline={index:'8',authorityDigest:sha(raw(f.retired)),headDigest:sha(baselineRaw),raw:baselineRaw};
 const journal=f.initial.map((v,i)=>({sequence:String(i+1),raw:v,digest:sha(v),priorDigest:i?sha(f.initial[i-1]):'',proofRaw:i?raw(proofAt(f.initial[i-1],v,issuedAt)):''}));
 const seedRaw=raw({pin:p,appPin,baseline,journal});
 const vars={QUAL_MODE:'active',QUAL_ID:qualificationId,QUAL_ORIGIN:origin,QUAL_ISSUED_AT:String(issuedAt),QUAL_EXPIRES_AT:String(expiresAt),NATIVE_AUTHORITY_ENABLED:'true',NATIVE_AUTHORITY_NAMESPACE:p.namespace,NATIVE_AUTHORITY_GENERATION:p.generation,NATIVE_AUTHORITY_DEPLOYMENT_DIGEST:p.deploymentDigest,NATIVE_AUTHORITY_OBJECT_ID:p.objectId,NATIVE_AUTHORITY_GENESIS_DIGEST:p.genesisDigest,NATIVE_AUTHORITY_ENDPOINT_DIGEST:p.endpointDigest,NATIVE_AUTHORITY_VERIFIER_DIGEST:p.verifierDigest,NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST:p.floorVerifierDigest,NATIVE_AUTHORITY_BUDGET_DIGEST:p.budgetDigest,NATIVE_AUTHORITY_DAILY_REQUESTS:String(budget.requests),NATIVE_AUTHORITY_DAILY_READ_ROWS:String(budget.reads),NATIVE_AUTHORITY_DAILY_WRITE_ROWS:String(budget.writes),NATIVE_AUTHORITY_VERIFICATION_KEY:transition.pem,NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY:floor.pem,NATIVE_APP_LOG_ENABLED:'true',NATIVE_APP_LOG_PIN_RAW:raw(appPin),NATIVE_APP_LOG_PIN_DIGEST:sha(raw(appPin)),NATIVE_APP_LOG_VERIFICATION_KEY:app.pem,QUAL_SEED_DIGEST:sha(seedRaw)};
 must(exact(vars,publicNames));const nativeEnv={...vars,...Object.fromEntries(secretNames.map(k=>[k,keys[k]]))};
 const config=applicationConfig(nativeEnv,p,pinDigest);must(!!config);
 return {vars,p,appPin,config,baseline,seedRaw,fixture:f,transition,floor,app,proofAt,budget};
}
async function bounded(res,cap=256*1024){const reader=res.body?.getReader();must(!!reader);const chunks=[];let n=0;try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=cap);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw denied();}finally{reader.releaseLock();}return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));}
// Transport has a single allowlisted exact destination for each credential,
// request/time budgets, no redirects/retries, bounded response body and clock.
function guardedTransport({plan,origin,env,githubToken,cloudToken,qualToken,fetchImpl,now}){
 let state={metadata:0,worker:0,github:0},last=now(),started=last,workerStarted=null;
 const base='https://api.cloudflare.com/client/v4/accounts/'+plan.resource.account+'/workers/',wp='workers/'+plan.resource.workerId,dp='scripts/'+plan.resource.workerName+'/deployments?page=1&per_page=1',sp='scripts/'+plan.resource.workerName+'/schedules',vp=wp+'/versions/'+plan.resource.versionId+'?include=modules';
 const githubUrl='https://api.github.com/repos/'+REPO+'/actions/runs/'+env.GITHUB_RUN_ID+'/approvals',mainUrl='https://api.github.com/repos/'+REPO+'/git/ref/heads/main',cloudPaths=[wp,dp,sp,vp];
 const checkClock=()=>{const at=now();must(Number.isSafeInteger(at)&&at>=last&&at<plan.expiresAt&&at-started<bounds.maxDoActiveDurationMs+60000);last=at;return at;};
 async function exchange(url,opts,cap){const at=checkClock(),controller=new AbortController(),timeout=Math.min(8000,plan.expiresAt-at);let timer;
  try{const task=async()=>{const r=await fetchImpl(url,{...opts,redirect:'error',cache:'no-store',signal:controller.signal});must(r?.redirected!==true&&(!r.url||r.url===url));const body=r.status===204||r.status===201||r.status===404||r.status===409||r.status===429||r.status===503?(r.body?await bounded(r,cap):''):await bounded(r,cap);return {status:r.status,body,headers:r.headers};};
   const window=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(denied());},timeout);});const r=await Promise.race([task(),window]);checkClock();return r;
  }finally{clearTimeout(timer);controller.abort();}}
 const get=async(url,tok,cap)=>{const r=await exchange(url,{method:'GET',headers:{Authorization:'Bearer '+tok,Accept:'application/json',...(tok===githubToken?{'X-GitHub-Api-Version':'2026-03-10'}:{})}},cap);must(r.status===200);return JSON.parse(r.body);};
 return {state,github:async()=>{must(++state.github===1);return get(githubUrl,githubToken,128*1024);},githubMain:async()=>{must(++state.github===2);return get(mainUrl,githubToken,32*1024);},cloud:async path=>{must(state.github===2&&cloudPaths.includes(path)&&++state.metadata<=bounds.maxProviderMetadataGets);const r=await get(base+path,cloudToken,path===vp?2*1024*1024:256*1024);must(r?.success===true&&!!r.result);return r.result;},paths:{wp,dp,sp,vp},
 worker:async(path,body,headers={})=>{const at=checkClock();if(workerStarted===null)workerStarted=at;must(at-workerStarted<bounds.maxDoActiveDurationMs-8000);must([authPath,appPath,...['seed','observe','reset','close'].map(k=>admin+'/'+k)].includes(path)&&++state.worker<=bounds.maxWorkerRequests-1&&typeof body==='string'&&Buffer.byteLength(body)<=128*1024);const response=await exchange(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...headers,'x-qualification-token':qualToken},body},256*1024);must(checkClock()-workerStarted<bounds.maxDoActiveDurationMs-8000);return response;},checkClock};
}
function verifyReview(list,plan,context){must(Array.isArray(list)&&list.length===1);const r=list[0];must(r?.state==='approved'&&r.bypass!==true&&r.bypassed!==true&&r.admin_bypass!==true&&r.user?.id===plan.reviewerId&&Array.isArray(r.environments)&&r.environments.length===1&&r.environments[0]?.id===plan.environmentId&&r.environments[0]?.name===context.environment&&typeof r.comment==='string'&&r.comment.length===context.reviewComment.length&&timingSafeEqual(Buffer.from(r.comment),Buffer.from(context.reviewComment)));}
// Exact native metadata shape, including strict fail-closed namespace and
// rate limit binding inspection. A missing field is not proof.
export function verifyQualificationVersion(v,plan,artifact,vars){
 const r=plan.resource;must(v?.id===r.versionId&&v.main_module===deploymentRules.mainModule&&v.compatibility_date===deploymentRules.compatibilityDate&&isDeepStrictEqual(v.compatibility_flags,deploymentRules.compatibilityFlags)&&v.migration_tag===deploymentRules.migrationTag&&Array.isArray(v.modules)&&v.modules.length===artifact.modules.length&&new Set(v.modules.map(x=>x.name)).size===v.modules.length);
 must(Array.isArray(v.bindings)&&v.bindings.length===publicNames.length+secretNames.length+2+deploymentRules.bindingNames.length&&new Set(v.bindings.map(x=>x.name)).size===v.bindings.length);
 for(const m of artifact.modules){const x=v.modules.find(x=>x.name===m.name),type=m.type==='ESModule'?'application/javascript+module':'application/javascript';must(x?.content_type===type&&typeof x.content_base64==='string');const b=Buffer.from(x.content_base64,'base64');must(b.toString('base64')===x.content_base64&&b.length===m.bytes&&sha(b)===m.sha256);}
 for(const k of publicNames){const b=v.bindings.find(b=>b.name===k);must(b?.type==='plain_text'&&b.text===vars[k]);}
 for(const k of ['QUAL_TOKEN','QUAL_RATE_ROOT',...secretNames]){const b=v.bindings.find(b=>b.name===k);must(b?.type==='secret_text'&&!Object.hasOwn(b,'text')&&!Object.hasOwn(b,'value'));}
 const d=v.bindings.find(b=>b.name==='NATIVE_AUTHORITY_DO');must(d?.type==='durable_object_namespace'&&d.class_name===deploymentRules.className&&d.namespace_id===r.namespaceId&&(!d.script_name||d.script_name===r.workerName)&&!d.environment&&!d.dispatch_namespace);
 const ids=qualificationRateIds(plan.qualificationId);must(new Set(ids).size===2);
 for(const [name,id] of [['NATIVE_AUTHORITY_RATE_LIMITER',ids[0]],['NATIVE_APP_LOG_RATE_LIMITER',ids[1]]]){const b=v.bindings.find(b=>b.name===name);must(b?.type==='ratelimit'&&b.namespace_id===id&&b.simple?.limit===100&&b.simple?.period===60&&(exact(b.simple,['limit','period'])||exact(b.simple,['limit','period','mitigation_timeout'])&&b.simple.mitigation_timeout===0));}
 must(!v.assets&&(!v.containers||empty(v.containers))&&(!v.usage_model||v.usage_model==='standard'));
}
async function verifyMetadata(t,plan,context,artifact,vars){const r=plan.resource,{wp,dp,sp,vp}=t.paths;const w=await t.cloud(wp),refs=w.references;
 must(w.id===r.workerId&&w.name===r.workerName&&w.subdomain?.url===context.origin&&w.subdomain?.enabled===true&&w.subdomain?.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&empty(w.tail_consumers)&&!!refs&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>empty(refs[k])));
 const d=await t.cloud(dp);must(Array.isArray(d.deployments)&&d.deployments.length===1);const x=d.deployments[0];must(x.id===r.deploymentId&&Array.isArray(x.versions)&&x.versions.length===1&&x.versions[0].percentage===100&&x.versions[0].version_id===r.versionId);
 verifyQualificationVersion(await t.cloud(vp),plan,artifact,vars);must(empty((await t.cloud(sp)).schedules));}
function cryptoNative(k,b,s,intent,createdAt){
 const appliedReadAt=b.readAt,priorDigest=null,effectDigest=sha('synthetic exact effect'),baseRevision='100',effectRevision='102';
 const body={version:1,kind:'legacy-native-alert-mark-read-independent-v1',scope:b.scope,operationId:b.operationId,readAt:b.readAt,appliedReadAt,priorDigest,effectDigest,provider:b.ownerProvider,epoch:b.ownerEpoch,baseRevision,effectRevision,createdAt,intentHeadDigest:intent.headDigest,grantSubjectDigest:s.grantSubjectDigest,operationDigest:s.operationDigest};
 const material=hkdfSync('sha256',Buffer.from(k,'hex'),'ytmr-native-alert-independent-receipt-v1','legacy-native-receipts',32),iv=randomBytes(12),c=createCipheriv('aes-256-gcm',material,iv);c.setAAD(Buffer.from('native-alert-receipt-v1:independent-alert-v1:'+b.operationId));
 const bytes=Buffer.concat([iv,c.update(raw(body),'utf8'),c.final(),c.getAuthTag()]),envelope=raw({ciphertext:bytes.toString('base64'),version:1});
 return {receipt:{version:1,kind:'legacy-native-only',operationId:b.operationId,readAt:b.readAt,appliedReadAt,receiptDigest:sha(envelope),verified:true,independentAcceptance:false,durableJournalAck:false},evidence:{envelope,provider:b.ownerProvider,epoch:b.ownerEpoch,baseRevision,effectRevision,priorDigest,effectDigest}};
}
export async function runHostedNativeDoQualification({staticPlan,env,githubToken,cloudToken,syntheticKeys,serverRoot,fetchImpl,now=Date.now}={}){
 let stage='plan',t,seedDispatched=false,metadataProved=false,closeAttempted=false,closed=false,observed=null,checks=[],tmp;
 const passed=k=>{checks.push(k);};
 try{
  must(typeof fetchImpl==='function'&&typeof now==='function'&&token(githubToken)&&token(cloudToken)&&githubToken!==cloudToken&&typeof syntheticKeys==='string'&&Buffer.byteLength(syntheticKeys)<=8192);
  const context=validateHostedQualificationPlan(staticPlan,env,now()),p0=JSON.parse(staticPlan),keys=JSON.parse(syntheticKeys);must(raw(keys)===syntheticKeys&&exact(keys,keyNames));
  const f=buildSyntheticQualification({qualificationId:p0.qualificationId,origin:context.origin,objectId:p0.resource.objectId,issuedAt:p0.issuedAt,expiresAt:p0.expiresAt,keys});
  const {p,appPin,config,baseline,seedRaw,fixture,transition,floor,app,proofAt,budget,vars}=f,pinDigest=sha(raw(p)),journalKey=keys.journalKey;
  must(sha(seedRaw)===p0.seedDigest&&publicBindingsCommitment(vars,p0.qualificationId)===p0.publicBindingsDigest&&isDeepStrictEqual(qualificationRateKeyProof({...vars,QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT}),p0.rateKeyProof)&&['QUAL_TOKEN','QUAL_RATE_ROOT',...secretNames].every(k=>sha(keys[k])===p0.secretBindingDigests[k]&&githubToken!==keys[k]&&cloudToken!==keys[k]));
  tmp=await mkdtemp(join(tmpdir(),'ytmr-native-do-artifact-'));const built=await buildQualificationArtifact({serverRoot,outputDir:tmp,checkoutSha:p0.sourceSha});must(built.digest===p0.artifactDigest);passed('exact_artifact_digest');
  t=guardedTransport({plan:p0,origin:context.origin,env,githubToken,cloudToken,qualToken:keys.QUAL_TOKEN,fetchImpl,now});
  stage='native_review';verifyReview(await t.github(),p0,context);passed('native_github_review_verified');
  stage='exact_current_main';const currentMain=await t.githubMain();must(currentMain?.ref==='refs/heads/main'&&currentMain.object?.type==='commit'&&currentMain.object.sha===p0.sourceSha&&currentMain.object.sha===env.GITHUB_SHA);passed('exact_current_main_verified');
  stage='metadata_before';await verifyMetadata(t,p0,context,built.artifact,vars);metadataProved=true;passed('exact_worker_active_version_and_modules');passed('exact_single_sqlite_do_two_rate_limit_bindings_no_app_db');passed('zero_cron_routes_logs_or_preview');
  async function observe(){const r=await t.worker(admin+'/observe','{}');must(r.status===200);const x=JSON.parse(r.body);must(exact(x,['version','objectId','boot','authority','appRows','appLatest','rateKeyProof','resetMarkerPresent','opaqueAuditDigest','plainSensitiveKeys','budget'])&&x.version===1&&x.objectId===p.objectId&&/^[a-f0-9]{32}$/.test(x.boot)&&exact(x.authority,['sequence','digest'])&&/^[1-9][0-9]*$/.test(x.authority.sequence)&&hex(x.authority.digest)&&exact(x.appLatest,['index','digest','phase'])&&/^[1-9][0-9]*$/.test(x.appLatest.index)&&hex(x.appLatest.digest)&&['baseline','intent','result'].includes(x.appLatest.phase)&&[1,2,3].includes(x.appRows)&&isDeepStrictEqual(x.rateKeyProof,p0.rateKeyProof)&&typeof x.resetMarkerPresent==='boolean'&&hex(x.opaqueAuditDigest)&&x.plainSensitiveKeys===0&&exact(x.budget,['requests','reads','writes'])&&Number.isSafeInteger(x.budget.requests)&&x.budget.requests>=0&&x.budget.requests<=budget.requests&&x.budget.reads===x.budget.requests*4096&&x.budget.writes===x.budget.requests*64);observed=x;return x;}
  const headCheck=(x,seq,auth,appHead,rows)=>{equal(x.authority,{sequence:String(seq),digest:sha(auth)});equal(x.appLatest,{index:appHead.index,digest:appHead.headDigest,phase:rows===1?'baseline':rows===2?'intent':'result'});must(x.appRows===rows);};
  const audit=(rows,handle)=>sha(raw(rows.map((x,i)=>[x.index,x.headDigest,i===0?'baseline':i===1?'intent':'result',i===0?'':handle,sha(x.raw)])));
  stage='seed';seedDispatched=true;const seed=await t.worker(admin+'/seed',seedRaw);must(seed.status===201);const first=await observe();headCheck(first,5,fixture.initial[4],baseline,1);must(!first.resetMarkerPresent&&first.budget.requests===0&&first.opaqueAuditDigest===audit([baseline],''));passed('exact_synthetic_seed_once');passed('private_counter_key_isolation_proved');
  let authorityFloor={sequence:'5',digest:sha(fixture.initial[4])};
  const floorProof=(anchor=authorityFloor)=>floor.envelope({version:1,kind:'native-authority-external-floor-v1',pinDigest,sequence:anchor.sequence,digest:anchor.digest,restoreControlDigest:sha('isolated synthetic retained floor '+p0.qualificationId),issuedAt:now()-10,expiresAt:now()+30000});
  const signed=(kind,subject,issuedAt=now()-100)=>app.envelope({version:1,kind,subjectDigest:subject,issuedAt,expiresAt:Math.min(now()+180000,p0.expiresAt)});
  const authorityClient=(trace={},anchor=authorityFloor,role='cas')=>createNativeDoAuthorityClient({endpointUrl:context.origin+authPath,pin:p,role,key:keys[role==='cas'?'NATIVE_AUTHORITY_CAS_KEY':'NATIVE_AUTHORITY_READ_KEY'],floor:anchor,reserve:async()=>true,verificationKey:transition.pem,floorVerificationKey:floor.pem,readExternalFloorProof:async()=>floorProof(anchor),now,fetchImpl:async(url,opts)=>{must(url===context.origin+authPath&&opts.method==='POST');const res=await t.worker(authPath,opts.body,opts.headers);trace.status=res.status;return new Response(res.body,{status:res.status,headers:res.headers});}});
  const read=async()=>authorityClient({},authorityFloor,'read').read();
  stage='authority_read';equal(await read(),fixture.initial[4]);passed('signed_authority_read');
  const time=now(),binding={version:1,deploymentDigest:p.deploymentDigest,generation:p.generation,authorityDigest:sha(raw(fixture.active)),ownerProvider:'Supabase',ownerResourceDigest:appPin.ownerResources.Supabase,ownerEpoch:'21',journalDomain:'Cloudflare DO',journalResourceDigest:appPin.journalResourceDigest,journalKeyDigest:appPin.journalKeyDigest,scope:fixture.scope,operationId:randomUUID(),readAt:time-1000,acceptedAt:time};
  const grantProof=signed('native-alert-write-slot-grant-do-v1',protocol.nativeWriteLogDoGrantSubject(protocol.nativeWriteLogDoBinding(binding,journalKey),baseline),time-100);
  const slot=protocol.createNativeWriteLogSlot({binding,retainedHead:baseline,key:journalKey,verificationKey:app.pem,verificationKeyDigest:app.digest,grantProof});
  const latestProof=(s,h)=>signed('native-write-log-latest-pin-v1',s.latestPinSubject(h));
  async function call(op,s,latest,{record:rec,grant=grantProof,discard=false}={}){
   const role=op==='append'?'append':'read',nonce=key(),stamp=String(now()),body={version:1,pinDigest,appPinDigest:config.digest,authorityFloor,authorityFloorProof:floorProof(),op,binding:s.opaqueBinding,retainedHead:s.floor,grantProof:grant,latestHead:latest,latestPinProof:latestProof(s,latest)};
   if(rec)Object.assign(body,{expectedHead:latest,record:rec,appendProof:signed('native-app-log-append-proof-v1',appAppendSubject(s.grantSubjectDigest,authorityFloor.digest,latest,rec))});
   const text=raw(body);must(!text.includes(s.binding.scope)&&!text.includes(s.binding.operationId)&&!Object.hasOwn(body.binding,'readAt')&&!Object.hasOwn(body.binding,'acceptedAt'));
   const r=await t.worker(appPath,text,{'x-app-log-role':role,'x-app-log-timestamp':stamp,'x-app-log-nonce':nonce,'x-app-log-signature':appMac(config,p,role,'request',nonce,stamp,text)});
   if(discard)return null;if(r.status!==200)return {status:r.status};
   const sig=r.headers.get('x-app-log-signature'),expected=appMac(config,p,role,'response',nonce,'200',r.body);must(hex(sig)&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(expected,'hex')));
   const x=JSON.parse(r.body);must(exact(x,['version','pinDigest','appPinDigest','role','op','nonce','authorityFloor','changed','heads','globalHead','latestConfirmed','productionEligible','authorityGranted','applicationAck'])&&x.version===1&&x.pinDigest===pinDigest&&x.appPinDigest===config.digest&&x.role===role&&x.op===op&&x.nonce===nonce&&isDeepStrictEqual(x.authorityFloor,authorityFloor)&&typeof x.changed==='boolean'&&Array.isArray(x.heads)&&x.heads.length<=3&&typeof x.latestConfirmed==='boolean'&&x.productionEligible===false&&x.authorityGranted===false&&x.applicationAck===false);return {status:r.status,...x};
  }
  stage='opaque_intent';const initial=await call('readSlot',slot,baseline);equal(initial.heads,[baseline]);must(initial.latestConfirmed===true);
  const intent=slot.buildIntent();must(intent.index==='9');const accepted=await call('append',slot,baseline,{record:intent});must(accepted.changed===true&&accepted.latestConfirmed===false);headCheck(await observe(),5,fixture.initial[4],intent,2);passed('typed_opaque_intent_append');
  const repeated=await call('append',slot,baseline,{record:intent});must(repeated.changed===false);headCheck(await observe(),5,fixture.initial[4],intent,2);passed('same_uuid_duplicate_no_second_row');
  const otherBinding={...binding,readAt:binding.readAt+1},otherGrant=signed('native-alert-write-slot-grant-do-v1',protocol.nativeWriteLogDoGrantSubject(protocol.nativeWriteLogDoBinding(otherBinding,journalKey),baseline),time-100),other=protocol.createNativeWriteLogSlot({binding:otherBinding,retainedHead:baseline,key:journalKey,verificationKey:app.pem,verificationKeyDigest:app.digest,grantProof:otherGrant});
  must(other.opaqueBinding.operationHandle===slot.opaqueBinding.operationHandle&&other.opaqueBinding.operationCommitment!==slot.opaqueBinding.operationCommitment);must((await call('readSlot',other,baseline,{grant:otherGrant})).status===503);headCheck(await observe(),5,fixture.initial[4],intent,2);passed('same_uuid_different_commitment_denied');
  const drain=h=>({head:h,proof:signed('native-app-log-drain-proof-v1',appDrainSubject(config,authorityFloor.digest,h))});
  const before=fixture.initial[4],preseal=fixture.transfer[0],trace={};
  stage='open_intent';try{await authorityClient(trace).cas(before,preseal,proofAt(before,preseal,now()),drain(intent));throw denied();}catch{must(trace.status===503);}equal(await read(),before);headCheck(await observe(),5,before,intent,2);passed('open_intent_blocks_authority_cas');
  stage='result';const result=slot.buildResult(intent,cryptoNative(journalKey,binding,slot,intent,now()));must(result.index==='10');try{await call('append',slot,intent,{record:result,discard:true});}catch{/* No retry; only exact readback can establish result. */}
  const recovered=await call('readSlot',slot,intent);equal(recovered.heads,[baseline,intent,result]);must(recovered.latestConfirmed===false);must((await call('readSlot',slot,result)).latestConfirmed===true);const complete=await observe();headCheck(complete,5,before,result,3);must(complete.opaqueAuditDigest===audit([baseline,intent,result],slot.opaqueBinding.operationHandle));passed('encrypted_synthetic_result_append');passed('lost_ack_readback_no_duplicate');passed('opaque_metadata_no_plain_scope_uuid_time');
  stage='restart';const resetBody=raw({authorityDigest:complete.authority.digest,appHeadDigest:complete.appLatest.digest});try{await t.worker(admin+'/reset',resetBody);}catch{/* Ambiguous response is expected; no retry, proof below. */}
  const restart=await observe();headCheck(restart,5,before,result,3);must(restart.boot!==complete.boot&&restart.resetMarkerPresent===true&&restart.opaqueAuditDigest===complete.opaqueAuditDigest);equal(restart.budget,complete.budget);equal(await read(),before);must((await call('readSlot',slot,result)).latestConfirmed===true);passed('same_object_abort_observed');passed('different_constructor_boot_same_durable_heads');
  stage='transfer';let previous=before;
  for(const [i,after] of fixture.transfer.entries()){const tr={};must(await authorityClient(tr).cas(previous,after,proofAt(previous,after,now()),drain(result))===true&&tr.status===200);authorityFloor={sequence:String(i+6),digest:sha(after)};previous=after;if(i===0){must((await call('append',slot,intent,{record:result})).status===503);headCheck(await observe(),6,after,result,3);}}
  must((await call('append',slot,intent,{record:result})).status===503);headCheck(await observe(),11,previous,result,3);passed('stale_owner_delayed_result_denied');
  const floor9={sequence:'9',digest:sha(fixture.transfer[3])},suffix=authorityClient({},floor9,'read');equal(await suffix.read(),previous);must(suffix.status().observedFloor.sequence==='11'&&suffix.status().externalFloorConfirmed===false);passed('exact_numeric_suffix_9_10_11');
  stage='quota_guard';let q=await observe();headCheck(q,11,previous,result,3);const fill=budget.requests-appPin.authorityReserveRequests-q.budget.requests;must(Number.isSafeInteger(fill)&&fill>=0&&fill<=32);for(let i=0;i<fill;i++)equal(await read(),previous);
  const reserved=await observe();must(reserved.budget.requests===budget.requests-appPin.authorityReserveRequests);must((await call('readSlot',slot,result)).status===429);const afterDenied=await observe();headCheck(afterDenied,11,previous,result,3);equal(afterDenied.budget,reserved.budget);must(afterDenied.opaqueAuditDigest===complete.opaqueAuditDigest);passed('bounded_private_quota_guard_denial');
  stage='close';closeAttempted=true;must((await t.worker(admin+'/close',raw({authorityDigest:afterDenied.authority.digest,appHeadDigest:afterDenied.appLatest.digest}))).status===204);must((await t.worker(admin+'/observe','{}')).status===404);must((await call('readSlot',slot,result)).status===404);closed=true;passed('qualification_closed');
  stage='metadata_after';await verifyMetadata(t,p0,context,built.artifact,vars);passed('exact_active_metadata_unchanged');
  // Account-level quota and resource cleanup require independently observed
  // provider evidence after this read-only token job, never declared complete.
  return {status:'functional_cases_passed_cleanup_pending',functionalPassed:true,checks,requests:t.state,qualificationClosed:closed,cleanupRequired:true,quotaAfterVerified:false,hostedQualificationComplete:false,productionEligible:false,authorityGranted:false,applicationAck:false,planDigest:context.planDigest,artifactDigest:built.digest};
 }catch{
  // Never retry a mutation. If isolated preflight succeeded and a seed may
  // have been dispatched, a fresh exact observe+one close is safe only when
  // still within the approved window. Otherwise expiry and separately
  // authorized exact-resource cleanup remain mandatory.
  if(metadataProved&&seedDispatched&&!closeAttempted&&t)try{const r=await t.worker(admin+'/observe','{}');if(r.status===200){const x=JSON.parse(r.body);if(x.objectId===JSON.parse(staticPlan).resource.objectId&&hex(x.authority?.digest)&&hex(x.appLatest?.digest)){closeAttempted=true;closed=(await t.worker(admin+'/close',raw({authorityDigest:x.authority.digest,appHeadDigest:x.appLatest.digest}))).status===204;}}}catch{}
  return {status:stage+'_unconfirmed',functionalPassed:false,checks,requests:t?.state??{metadata:0,worker:0,github:0},qualificationClosed:closed,cleanupRequired:true,quotaAfterVerified:false,hostedQualificationComplete:false,productionEligible:false,authorityGranted:false,applicationAck:false};
 }finally{if(tmp)await rm(tmp,{recursive:true,force:true});}
}
