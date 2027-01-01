// Operator-only preparation and GET readback. Nothing executes on import;
// no management write, credential storage, generic SQL endpoint or deploy.
// Dashboard owns creation/DDL/activation/cleanup under exact authorized IDs.
import {createHash,createHmac} from 'node:crypto';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';
import {buildHostedSetup, setupPath} from './d1-v3-hosted-setup.mjs';
import {d1V3FixturePath} from '../cloud-d1-v3-fixture-worker.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),accountId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const subdomain=x=>typeof x==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x);
const fail=()=>Error('Isolated operator evidence unconfirmed');const must=x=>{if(x!==true)throw fail();};
async function boundedText(res,max){
 const reader=res.body?.getReader();must(!!reader);let bytes=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>max){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
const roles=['app','control','authority'],bindingNames=['D1_V3_APP_DB','D1_V3_CONTROL_DB','D1_V3_AUTHORITY_DB'];
const main='worker.mjs',date='2026-12-25';
// The REST API documents page/per_page, not the Terraform datasource's
// max_items. The first result is the currently serving deployment.
const deploymentPath=p=>'scripts/'+p.descriptor.worker+'/deployments?page=1&per_page=1';
const singleDeployment=result=>Array.isArray(result?.deployments)&&result.deployments.length===1?result.deployments[0]:null;
const normalize=(plan)=>JSON.stringify(plan); // pinned deterministic artifacts
async function verifiedPlan(plan){const p=await prepareD1HostedRehearsal({namespace:plan?.descriptor?.namespace,generation:plan?.descriptor?.generation});must(normalize(p)===normalize(plan));return p;}
function exactIDs(ids){return Array.isArray(ids)&&ids.length===3&&ids.every(uuid)&&new Set(ids).size===3;}
function renderFixedSQL({sql,params}){
  if(!params.length)return sql+';';
  let n=0;const text=sql.replace(/\?/g,()=>{const v=params[n++];if(typeof v==='string')return "'"+v.replaceAll("'","''")+"'";if(Number.isSafeInteger(v))return String(v);if(v===null)return 'NULL';throw fail();});
  must(n===params.length);return text+';';
}
function vars(p,startAt,endAt,enabled){return {D1_V3_ENABLED:enabled?'1':'0',D1_V3_NAMESPACE:p.descriptor.namespace,D1_V3_GENERATION:p.descriptor.generation,D1_V3_AUDIENCE:p.descriptor.worker,D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt)};}
function validWindow(startAt,endAt){return /^\d{13}$/.test(String(startAt))&&/^\d{13}$/.test(String(endAt))&&Number.isSafeInteger(startAt)&&Number.isSafeInteger(endAt)&&endAt>startAt&&endAt-startAt<=30*60000;}
export async function makeOperatorFiles({plan,account,dbIds,excludedDatabaseIds,startAt,endAt,enabled=false}={}){
  const p=await verifiedPlan(plan);must(accountId(account)&&exactIDs(dbIds)&&Array.isArray(excludedDatabaseIds)&&excludedDatabaseIds.every(uuid)&&dbIds.every(id=>!excludedDatabaseIds.includes(id))&&validWindow(startAt,endAt)&&typeof enabled==='boolean');
  const config={name:p.descriptor.worker,account_id:account,main,compatibility_date:date,compatibility_flags:['nodejs_compat'],workers_dev:true,preview_urls:false,observability:{enabled:false},vars:vars(p,startAt,endAt,enabled),d1_databases:roles.map((role,i)=>({binding:bindingNames[i],database_name:p.descriptor.names[role],database_id:dbIds[i]}))};
  // All generated SQL is from exact reviewed fixture setup or its one fixed
  // synthetic authority CAS. No externally supplied SQL or secrets accepted.
  const files={'worker.mjs':p.script,'wrangler.json':JSON.stringify(config,null,2)+'\n'};
  for(const role of roles)files[role+'.sql']=p.setup[role].map(renderFixedSQL).join('\n')+'\n';
  files['activate-authority.sql']=renderFixedSQL(p.activation)+'\nSELECT changes() AS changed;\n';
  return Object.freeze({productionEligible:false,planDigest:p.planDigest,files:Object.freeze(files),digests:Object.freeze(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,sha(v)])))});
}
// Only the documented scoped Worker GET endpoints. No D1 query permission is
// needed by this reader. Caller independently verifies dashboard D1 IDs,
// baseline/cleanup, no routes or cron, free plan and actual quota evidence.
export async function readOperatorWorker({plan,authorization,token,fetchImpl,now=Date.now,mode='fixture'}={}){
  const p=await verifiedPlan(plan),a=Object.freeze(structuredClone(authorization));
  must(['setup','fixture'].includes(mode));
  const expectedArtifact=mode==='setup'?(await buildHostedSetup(p)).sourceDigest:p.descriptor.bundleDigest;
  must(a?.authorized===true&&a.isolatedOnly===true&&a.planDigest===p.planDigest&&accountId(a.account)&&accountId(a.workerId)&&subdomain(a.accountSubdomain)&&exactIDs(a.dbIds)&&Array.isArray(a.excludedDatabaseIds)&&a.dbIds.every(id=>!a.excludedDatabaseIds.includes(id))&&validWindow(a.startAt,a.endAt)&&Number.isSafeInteger(a.expiresAt)&&now()<a.expiresAt&&a.endAt<=a.expiresAt&&typeof token==='string'&&token.length>=20&&token.length<=512&&!/\s/.test(token)&&typeof fetchImpl==='function');
  const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
  async function get(path){
    must(now()<a.expiresAt);
    const res=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(10000)});
    must(res.ok&&!res.redirected);
    const reader=res.body?.getReader();must(!!reader);let bytes=0;const chunks=[];
    try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2*1024*1024){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
    const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));must(parsed.success===true&&!!parsed.result);return parsed.result;
  }
  const getDeployment=async()=>{const d=singleDeployment(await get(deploymentPath(p)));must(uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0]?.percentage===100&&uuid(d.versions[0].version_id));return {id:d.id,version:d.versions[0].version_id};};
  const getWorker=async()=>{
    const w=await get('workers/'+a.workerId),ref=w.references;
    must(w.id===a.workerId&&w.name===p.descriptor.worker&&w.subdomain?.url==='https://'+p.descriptor.worker+'.'+a.accountSubdomain+'.workers.dev'&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&Array.isArray(w.tail_consumers)&&w.tail_consumers.length===0);
    // Unknown/missing references cannot establish isolation. Dashboard also
    // independently checks absence of any custom route / trigger.
    must(!!ref&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>Array.isArray(ref[k])&&ref[k].length===0));
    return {id:w.id,name:w.name,url:w.subdomain.url};
  };
  const w=await getWorker(),d=await getDeployment();
  const v=await get('workers/'+a.workerId+'/versions/'+d.version+'?include=modules');
  must(v.id===d.version&&v.main_module===main&&v.compatibility_date===date&&JSON.stringify(v.compatibility_flags)===JSON.stringify(['nodejs_compat'])&&Array.isArray(v.modules)&&v.modules.length===1&&v.modules[0].name===main&&v.modules[0].content_type==='application/javascript+module'&&typeof v.modules[0].content_base64==='string');
  const raw=Buffer.from(v.modules[0].content_base64,'base64');must(raw.toString('base64')===v.modules[0].content_base64&&sha(raw)===expectedArtifact);
  const expected=vars(p,a.startAt,a.endAt,true),bindings=v.bindings;
  must(Array.isArray(bindings)&&bindings.length===Object.keys(expected).length+4&&new Set(bindings.map(b=>b.name)).size===bindings.length);
  for(const [name,value] of Object.entries(expected)){const b=bindings.find(b=>b.name===name);must(b?.type==='plain_text'&&b.text===value);}
  for(const [i,name] of bindingNames.entries()){const b=bindings.find(b=>b.name===name);must(b?.type==='d1'&&(b.database_id??b.id)===a.dbIds[i]&&(!b.id||b.id===a.dbIds[i])&&(!b.database_id||b.database_id===a.dbIds[i]));}
  const secret=bindings.find(b=>b.name==='D1_V3_HMAC_KEY');must(secret?.type==='secret_text');
  must(JSON.stringify(await getDeployment())===JSON.stringify(d)&&JSON.stringify(await getWorker())===JSON.stringify(w));
  must(now()<a.expiresAt);
  return Object.freeze({productionEligible:false,verifiedWorkerArtifact:true,accountDigest:sha(a.account),accountSubdomain:a.accountSubdomain,url:w.url+(mode==='setup'?setupPath:d1V3FixturePath),workerName:w.name,workerId:w.id,versionId:d.version,deploymentId:d.id,bundleDigest:expectedArtifact,deploymentDigest:sha(JSON.stringify({worker:w.id,deployment:d.id,version:d.version,bundle:expectedArtifact,bindings:a.dbIds,startAt:a.startAt,endAt:a.endAt})),observedAt:now(),requiresIndependentDashboardRouteAndTriggerEvidence:true});
}

// Optional explicit one-shot upload to an independently observed existing
// blank Worker. This is NOT a deployment workflow and never creates a Worker.
// The operator must provide its Worker-specific Editor token, a durable
// one-shot claim and separately confirmed dashboard route/binding evidence.
// No retry on unknown HTTP outcome; inspect the existing Worker first.
export async function uploadOperatorWorker({plan,authorization,token,key,claimUpload,fetchImpl,now=Date.now,mode='fixture'}={}){
  const p=await verifiedPlan(plan),a=Object.freeze(structuredClone(authorization));
  must(['setup','fixture'].includes(mode));
  const setup=mode==='setup'?await buildHostedSetup(p):null;
  const replacing=mode==='fixture'&&a?.replaceSetupVerified===true;
  must(a?.soleWriterVerified===true&&!(mode==='setup'&&a?.replaceSetupVerified===true));
  if(replacing){const r=a.setupReceipt;must(r?.setupConfirmed===true&&r.productionEligible===false&&r.planDigest===p.planDigest&&r.setupDigest===p.descriptor.setupDigest&&r.deploymentDigest===a.expectedSetupDeploymentDigest&&a.setupReceiptDigest===sha(JSON.stringify(r))&&['rowsRead','rowsWritten','storageBytes'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0));}

  must(a?.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&(replacing?a.setupCompletedVerified===true&&/^[a-f0-9]{64}$/.test(a.expectedSetupDeploymentDigest):a.blankWorkerVerified===true)&&a.setupQuotaVerified===true&&typeof a.setupQuotaDigest==='string'&&/^[a-f0-9]{64}$/.test(a.setupQuotaDigest)&&a.noRoutesOrTriggersVerified===true&&a.workerScopedTokenVerified===true&&a.planDigest===p.planDigest&&accountId(a.account)&&accountId(a.workerId)&&subdomain(a.accountSubdomain)&&uuid(replacing?a.expectedSetupVersion:a.expectedBlankVersion)&&exactIDs(a.dbIds)&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.every(uuid)&&a.dbIds.every(id=>!a.excludedDatabaseIds.includes(id))&&validWindow(a.startAt,a.endAt)&&Number.isSafeInteger(a.expiresAt)&&now()<a.expiresAt&&a.endAt<=a.expiresAt&&typeof token==='string'&&token.length>=20&&token.length<=512&&!/\s/.test(token)&&typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)&&![p.descriptor.namespace,p.descriptor.generation].includes(key)&&typeof claimUpload==='function'&&typeof fetchImpl==='function');
  const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
  async function get(path){const r=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(10000)});must(r.ok&&!r.redirected);const text=await boundedText(r,1024*1024);const j=JSON.parse(text);must(j.success===true&&!!j.result);return j.result;}
  const getWorker=async()=>{
    const w=await get('workers/'+a.workerId);
    must(w.id===a.workerId&&w.name===p.descriptor.worker&&w.subdomain?.url==='https://'+p.descriptor.worker+'.'+a.accountSubdomain+'.workers.dev'&&w.subdomain.enabled===true&&w.subdomain.previews_enabled===false&&w.logpush===false&&w.observability?.enabled===false&&Array.isArray(w.tail_consumers)&&w.tail_consumers.length===0&&!!w.references&&['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].every(k=>Array.isArray(w.references[k])&&w.references[k].length===0));
    return w;
  };
  const w=await getWorker();
  const predecessor=replacing?a.expectedSetupVersion:a.expectedBlankVersion;
  const d=singleDeployment(await get(deploymentPath(p)));must(uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0]?.percentage===100&&d.versions[0].version_id===predecessor);
  if(replacing){const prior=await readOperatorWorker({plan:p,authorization:a,token,fetchImpl,now,mode:'setup'});must(prior.deploymentDigest===a.expectedSetupDeploymentDigest);}
  else{const blank=await get('workers/'+a.workerId+'/versions/'+predecessor);must(blank.id===predecessor&&Array.isArray(blank.bindings)&&blank.bindings.length===0);if(mode==='setup')must(uuid(d.id)&&a.expectedBlankDeploymentDigest===sha(JSON.stringify({worker:w.id,deployment:d.id,version:predecessor,bindings:[]})));}
  must(now()<a.expiresAt&&await claimUpload(Object.freeze({planDigest:p.planDigest,accountDigest:sha(a.account),workerId:a.workerId,blankVersion:predecessor,mode}))===true);
  must(now()<a.expiresAt&&now()<a.endAt);
  // A durable one-shot claim does not pin independently mutable metadata.
  // Reverify isolation before reading the final deployment and sending PUT.
  await getWorker();
  must(now()<a.expiresAt&&now()<a.endAt);
  const final=singleDeployment(await get(deploymentPath(p)));
  must(final?.id===d.id&&Array.isArray(final.versions)&&final.versions.length===1&&final.versions[0]?.percentage===100&&final.versions[0].version_id===predecessor);
  must(now()<a.expiresAt&&now()<a.endAt);
  // Deliberately fixed single module and exact binding shape, no imported
  // services, KV, routes, preview URLs, assets or account-wide privileges.
  const metadata={main_module:main,compatibility_date:date,compatibility_flags:['nodejs_compat'],logpush:false,observability:{enabled:false},bindings:[
    ...Object.entries(vars(p,a.startAt,a.endAt,true)).map(([name,text])=>({name,type:'plain_text',text})),
    ...bindingNames.map((name,i)=>({name,type:'d1',id:a.dbIds[i]})),{name:'D1_V3_HMAC_KEY',type:'secret_text',text:key}]};
  const form=new FormData();form.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));form.append(main,new Blob([setup?setup.source:p.script],{type:'application/javascript+module'}),main);
  const put=await fetchImpl(base+'scripts/'+p.descriptor.worker,{method:'PUT',redirect:'error',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(30000),body:form});
  must(put.ok&&!put.redirected);const text=await boundedText(put,65536);must(JSON.parse(text).success===true);
  // Return only independently retrieved exact deployed version evidence, not
  // the upload response. This cannot certify D1 scope/quota by itself.
  return readOperatorWorker({plan:p,authorization:a,token,fetchImpl,now,mode});
}

// One setup POST only after fresh exact artifact/binding/deployment readback.
// Quota callback is separately authenticated provider evidence; unknown ACK
// cannot be retried and all three disposable DBs require quarantine/cleanup.
export async function invokeOperatorSetup({plan,authorization,token,key,claimSetup,quota,fetchImpl,now=Date.now}={}){
  const p=await verifiedPlan(plan),a=Object.freeze(structuredClone(authorization)),q=Object.freeze(structuredClone(quota));
  must(a?.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.noRoutesOrTriggersVerified===true&&a.workerScopedTokenVerified===true&&a.blankDatabasesVerified===true&&a.soleWriterVerified===true&&/^[a-f0-9]{64}$/.test(a.expectedSetupDeploymentDigest)&&typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)&&![p.descriptor.namespace,p.descriptor.generation].includes(key)&&typeof claimSetup==='function');
  must(q?.actualProviderMetrics===true&&q.planDigest===p.planDigest&&q.operationDigest===p.descriptor.setupDigest&&q.accountDigest===sha(a.account)&&JSON.stringify(q.databaseIds)===JSON.stringify(a.dbIds)&&Number.isSafeInteger(q.observedAt)&&q.observedAt<=now()&&now()-q.observedAt<=60000&&Number.isSafeInteger(q.expiresAt)&&q.expiresAt>now()&&q.expiresAt<=a.expiresAt&&['reservedRowsRead','reservedRowsWritten','reservedStorageBytes'].every(k=>Number.isSafeInteger(q[k])&&q[k]>0)&&q.reservedRowsRead<=500000&&q.reservedRowsWritten<=5000&&q.reservedStorageBytes<=50000000);
  const before=await readOperatorWorker({plan:p,authorization:a,token,fetchImpl,now,mode:'setup'});
  must(before.deploymentDigest===a.expectedSetupDeploymentDigest&&now()>=a.startAt&&now()+30000<a.endAt&&now()+30000<q.expiresAt);
  must(await claimSetup(Object.freeze({mode:'setup-execute',planDigest:p.planDigest,workerId:a.workerId,deploymentDigest:before.deploymentDigest}))===true);
  const after=await readOperatorWorker({plan:p,authorization:a,token,fetchImpl,now,mode:'setup'});
  must(after.deploymentDigest===before.deploymentDigest&&now()+30000<q.expiresAt);
  const mac=createHmac('sha256',Buffer.from(key,'hex')).update([p.planDigest,p.descriptor.setupDigest,setupPath,a.startAt,a.endAt].join('|')).digest('hex');
  const response=await fetchImpl(after.url,{method:'POST',redirect:'error',headers:{Authorization:'Setup '+mac},signal:AbortSignal.timeout(30000)});
  must(response.ok&&!response.redirected);
  const raw=await boundedText(response,2048);const r=JSON.parse(raw);
  must(r.ok===true&&r.planDigest===p.planDigest&&r.setupDigest===p.descriptor.setupDigest&&[['rowsRead','reservedRowsRead'],['rowsWritten','reservedRowsWritten'],['storageBytes','reservedStorageBytes']].every(([k,b])=>Number.isSafeInteger(r[k])&&r[k]>=0&&r[k]<=q[b]));
  return Object.freeze({productionEligible:false,setupConfirmed:true,planDigest:p.planDigest,setupDigest:p.descriptor.setupDigest,deploymentDigest:before.deploymentDigest,rowsRead:r.rowsRead,rowsWritten:r.rowsWritten,storageBytes:r.storageBytes,requiresIndependentProviderQuotaReadback:true});
}

// Discover the immutable ID of the exact dashboard-created disposable Worker
// using the official GET-by-name path (no account listing). This proves the
// metadata and deployed zero-binding version only; it is not permission to
// mutate the Worker, nor proof of API token scope absent independent approval.
// Only locally constructed, closed diagnostic categories can reach CLI logs.
// Never stringify an upstream body, exception, statusText, URL or value.
const blankFailures=new WeakMap();
const blankStages=new Set(['plan','authorization','worker_by_name','deploy_initial','version_blank','deploy_recheck','worker_by_id','final']);
const blankReasons=new Set(['invalid','expired','transport','redirected','http_401','http_403','http_404','http_405','http_429','http_500','http_502','http_503','http_504','http_unexpected','body_unreadable','json_invalid','result_invalid','identity_invalid','subdomain_missing','subdomain_url_mismatch','subdomain_disabled_or_unknown','previews_enabled_or_unknown','logpush_enabled_or_unknown','observability_enabled_or_unknown','tail_consumers_missing','tail_consumers_nonempty','references_missing','references_domains_missing','references_domains_nonempty','references_workers_missing','references_workers_nonempty','references_queues_missing','references_queues_nonempty','references_durable_objects_missing','references_durable_objects_nonempty','references_dispatch_namespace_outbounds_missing','references_dispatch_namespace_outbounds_nonempty','deployment_response_invalid','deployment_invalid','version_identity_invalid','bindings_missing','bindings_nonempty','pin_mismatch']);
function blankError(stage,reason){
  if(!blankStages.has(stage)||!blankReasons.has(reason))throw fail();
  const e=Error('Isolated blank Worker inspection unconfirmed');blankFailures.set(e,stage+'.'+reason);return e;
}
export function blankInspectionDiagnostic(error){return blankFailures.get(error)??null;}
const blankMust=(predicate,stage,reason)=>{if(predicate!==true)throw blankError(stage,reason);};
const blankHttpStatus=n=>[401,403,404,405,429,500,502,503,504].includes(n)?'http_'+n:'http_unexpected';
export async function inspectBlankOperatorWorker({plan,authorization,token,fetchImpl,now=Date.now}={}){
  let p,a;
  try{p=await verifiedPlan(plan);}catch{throw blankError('plan','invalid');}
  try{a=Object.freeze(structuredClone(authorization));}catch{throw blankError('authorization','invalid');}
  blankMust(a?.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.workerScopedTokenVerified===true&&a.noRoutesOrTriggersVerified===true&&a.blankWorkerVerified===true&&a.soleWriterVerified===true&&a.planDigest===p.planDigest&&accountId(a.account)&&subdomain(a.accountSubdomain)&&Number.isSafeInteger(a.expiresAt)&&now()<a.expiresAt&&exactIDs(a.dbIds)&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.every(uuid)&&a.dbIds.every(id=>!a.excludedDatabaseIds.includes(id))&&typeof token==='string'&&token.length>=20&&token.length<=512&&!/\s/.test(token)&&typeof fetchImpl==='function','authorization','invalid');
  const base='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/';
  async function get(stage,path){
    blankMust(now()<a.expiresAt,stage,'expired');
    let res;
    try{res=await fetchImpl(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(10000)});}catch{throw blankError(stage,'transport');}
    blankMust(!!res,stage,'transport');
    blankMust(!res.redirected,stage,'redirected');
    blankMust(res.ok,stage,blankHttpStatus(res.status));
    let raw,r;
    try{raw=await boundedText(res,1024*1024);}catch{throw blankError(stage,'body_unreadable');}
    try{r=JSON.parse(raw);}catch{throw blankError(stage,'json_invalid');}
    blankMust(r?.success===true&&!!r.result,stage,'result_invalid');return r.result;
  }
  const url='https://'+p.descriptor.worker+'.'+a.accountSubdomain+'.workers.dev';
  const validate=(w,stage)=>{
    blankMust(accountId(w?.id)&&w.name===p.descriptor.worker,stage,'identity_invalid');
    blankMust(!!w.subdomain,stage,'subdomain_missing');
    blankMust(w.subdomain.url===url,stage,'subdomain_url_mismatch');
    blankMust(w.subdomain.enabled===true,stage,'subdomain_disabled_or_unknown');
    blankMust(w.subdomain.previews_enabled===false,stage,'previews_enabled_or_unknown');
    blankMust(w.logpush===false,stage,'logpush_enabled_or_unknown');
    blankMust(w.observability?.enabled===false,stage,'observability_enabled_or_unknown');
    blankMust(Array.isArray(w.tail_consumers),stage,'tail_consumers_missing');
    blankMust(w.tail_consumers.length===0,stage,'tail_consumers_nonempty');
    blankMust(!!w.references,stage,'references_missing');
    for(const k of ['domains','workers','queues','durable_objects','dispatch_namespace_outbounds']){
      blankMust(Array.isArray(w.references[k]),stage,'references_'+k+'_missing');
      blankMust(w.references[k].length===0,stage,'references_'+k+'_nonempty');
    }
    return {id:w.id,name:w.name,url};
  };
  const w=validate(await get('worker_by_name','workers/'+p.descriptor.worker),'worker_by_name');
  if(a.workerId!==undefined)blankMust(a.workerId===w.id,'worker_by_name','pin_mismatch');
  const deployment=async stage=>{
    const result=await get(stage,deploymentPath(p));
    const d=singleDeployment(result);
    blankMust(!!d,stage,'deployment_response_invalid');
    blankMust(uuid(d?.id)&&Array.isArray(d.versions)&&d.versions.length===1&&d.versions[0]?.percentage===100&&uuid(d.versions[0].version_id),stage,'deployment_invalid');
    return {id:d.id,version:d.versions[0].version_id};
  };
  const d=await deployment('deploy_initial');
  const v=await get('version_blank','workers/'+w.id+'/versions/'+d.version);
  blankMust(v.id===d.version,'version_blank','version_identity_invalid');
  blankMust(Array.isArray(v.bindings),'version_blank','bindings_missing');
  blankMust(v.bindings.length===0,'version_blank','bindings_nonempty');
  blankMust(JSON.stringify(await deployment('deploy_recheck'))===JSON.stringify(d),'deploy_recheck','pin_mismatch');
  blankMust(JSON.stringify(validate(await get('worker_by_id','workers/'+w.id),'worker_by_id'))===JSON.stringify(w),'worker_by_id','pin_mismatch');
  const observedAt=now();
  blankMust(observedAt<a.expiresAt,'final','expired');
  return Object.freeze({productionEligible:false,verifiedBlankWorker:true,accountDigest:sha(a.account),workerName:w.name,workerId:w.id,expectedBlankVersion:d.version,blankDeploymentId:d.id,blankDeploymentDigest:sha(JSON.stringify({worker:w.id,deployment:d.id,version:d.version,bindings:[]})),observedAt,requiresIndependentDashboardRouteAndTriggerEvidence:true});
}
