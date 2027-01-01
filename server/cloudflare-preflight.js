'use strict';
// Metadata-only preflight. This module never deploys, queries D1 SQL, creates
// resources, changes a token, or authorizes a promotion. Raw provider responses
// stay inside this function and are never logged or returned.
const ROOT='https://api.cloudflare.com/client/v4';
const id=/^[a-f0-9]{32}$/i, uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_BYTES=1024*1024, PAGE=20, MAX_PAGES=3, HOUR=3600000, DAY=86400000;
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const validId=(value,pattern)=>typeof value==='string'&&pattern.test(value);
// Official published free-tier references, not the account's actual plan:
// https://developers.cloudflare.com/d1/platform/limits/
// https://developers.cloudflare.com/d1/platform/pricing/
// https://developers.cloudflare.com/workers/platform/limits/
const references=Object.freeze({databases:10,databaseBytes:500000000,accountBytes:5000000000,workers:100,
  d1RowsReadDaily:5000000,d1RowsWrittenDaily:100000,workerRequestsDaily:100000});
const groups=new Map([
  ['Billing Read','billing_read'],['Billing Write','billing_write'],
  ['D1 Metadata Read','d1_metadata_read'],['D1 Read','d1_read'],['D1 Write','d1_write'],['D1 Edit','d1_write'],
  ['Workers Scripts Read','workers_scripts_read'],['Workers Scripts Write','workers_scripts_write'],
  ['Workers Admin','workers_admin'],['Workers Editor','workers_editor'],
  ['Workers Content Read-Only','workers_content_read'],['Workers Metadata Read-Only','workers_metadata_read'],
  ['Individual Workers Admin','individual_workers_admin'],['Individual Workers Editor','individual_workers_editor'],
  ['Individual Workers Content Read-Only','individual_workers_content_read'],['Individual Workers Metadata Read-Only','individual_workers_metadata_read']
]);
async function jsonBounded(response){
  const reader=response.body?.getReader?.();
  if(!reader)throw Error('Invalid response');
  const parts=[];let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BYTES){await reader.cancel();throw Error('Response limit');}
      parts.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
function policySummary(policies,account){
  if(!Array.isArray(policies)||policies.length>128)return {status:'unavailable',scopes:[]};
  const summary=new Map();let unknown=0;
  const exact='com.cloudflare.api.account.'+account;
  for(const policy of policies){
    if(!policy||!['allow','deny'].includes(policy.effect)||!policy.resources||
      typeof policy.resources!=='object'||Array.isArray(policy.resources)||
      !Array.isArray(policy.permission_groups)||policy.permission_groups.length>128){
      return {status:'unavailable',scopes:[]};
    }
    const scope=policy.resources[exact]==='*'?'this_account':
      policy.resources['com.cloudflare.api.account.*']==='*'?'all_accounts':
      'resource_specific_or_other';
    for(const group of policy.permission_groups){
      const name=groups.get(group?.name);
      if(!name){unknown++;continue;}
      const entry={group:name,effect:policy.effect,scope};
      summary.set(JSON.stringify(entry),entry);
    }
  }
  // Report declared policy evidence, not a computed permission decision.
  // A deny, condition, individual-resource scope or service policy may
  // reduce effective rights. No action has been tested.
  return {status:'declared_only',scopes:[...summary.values()],unknownGroups:unknown};
}
// Product-level Admin can create a Worker, Editor can change an existing
// Worker only. Legacy Scripts Write is also accepted by the upload endpoint.
// These are declared policy indicators, never effective permission proofs:
// https://developers.cloudflare.com/workers/authorization/workers/
function deploymentPolicy(policy){
  const accountScope=x=>['this_account','all_accounts'].includes(x.scope);
  const writeGroups=new Set(['workers_admin','workers_scripts_write','workers_editor',
    'individual_workers_admin','individual_workers_editor']);
  const relevant=policy.status==='declared_only'?policy.scopes.filter(x=>writeGroups.has(x.group)): [];
  const create=relevant.some(x=>x.effect==='allow'&&accountScope(x)&&['workers_admin','workers_scripts_write'].includes(x.group));
  const edit=relevant.some(x=>x.effect==='allow');
  const conflicting=relevant.some(x=>x.effect==='deny');
  return {status:policy.status==='declared_only'?(conflicting?'conflicting_declarations':create?'account_create_declared':edit?'existing_only_or_specific_declared':'no_write_declaration'):'unconfirmed',
    effectiveVerified:false};
}
const paidPlanIds=new Set(['WORKERS_PAID','PARTNERS_WORKERS_ENT','PARTNERS_WORKERS_SS','PARTNERS_WORKERS_BASIC']);
function workersSubscription(row,at){
  // Scope must explicitly be account-level. A Free DNS zone, generic
  // account item or unrelated $0 product says nothing about Workers.
  const plan=row?.rate_plan;
  if(!plan||plan.scope!=='account')return null;
  const name=typeof plan.public_name==='string'?plan.public_name.trim().toLowerCase():'';
  const planId=typeof plan.id==='string'?plan.id.toUpperCase():'';
  const workers=name==='workers free'||name==='workers paid'||name==='workers standard'||name==='workers enterprise'||paidPlanIds.has(planId);
  if(!workers)return null;
  const start=Date.parse(row.current_period_start),end=Date.parse(row.current_period_end);
  const knownPeriod=Number.isFinite(start)&&Number.isFinite(end)&&start<=at&&at<end;
  if(['Cancelled','Failed','Expired'].includes(row.state))return 'inactive';
  if(knownPeriod&&['Provisioned','Paid','Trial','AwaitingPayment'].includes(row.state)&&
     (paidPlanIds.has(planId)||name!=='workers free'||plan.is_contract===true||Number.isFinite(row.price)&&row.price>0))return 'paid_or_contract';
  if(knownPeriod&&['Provisioned','Paid'].includes(row.state)&&name==='workers free'&&row.price===0&&
     plan.is_contract===false&&plan.externally_managed===false&&!paidPlanIds.has(planId))return 'explicit_free';
  // Unknown billing windows/trials/external management cannot establish a
  // free entitlement. A contradictory paid signal blocks even if expired
  // metadata has not been corroborated.
  return 'ambiguous';
}
function freshMetric(metrics,key,at){
  const rows=(Array.isArray(metrics)?metrics:[]).filter(m=>m?.key===key&&m.source==='provider'&&
    m.scope==='account'&&m.partialScope!==true&&m.limitScope==='account'&&natural(m.used)&&natural(m.at)&&m.at<=at&&at-m.at<=2*HOUR&&
    m.at>=Math.floor(at/DAY)*DAY&&m.resetAt===(Math.floor(at/DAY)+1)*DAY);
  if(rows.length!==1)return null;
  return {used:rows[0].used,checkedAt:rows[0].at,resetAt:rows[0].resetAt,source:'provider',...(rows[0].estimated===true?{estimated:true}:{})};
}
async function preflight(env,{fetchImpl=globalThis.fetch,now=Date.now,tokenKind='auto',metrics=[],candidateDatabaseId=null}={}){
  const account=env?.CLOUDFLARE_ACCOUNT_ID,token=env?.CLOUDFLARE_API_TOKEN;
  const base={mode:'metadata_only',eligible:false,writeVerified:false,deployReady:false,plan:'unknown',referencePlan:'published_free',
    references,token:{status:'unavailable',type:'unknown'},policy:{status:'unavailable',scopes:[]},
    billing:{status:'unavailable',completeVisibleInventory:false,workersEvidence:'none'},
    deploymentPolicy:{status:'unconfirmed',effectiveVerified:false},namespace:{status:'not_selected',isolatedVerified:false},
    d1:{status:'unavailable',visibleCount:null,visibleStorageBytes:null,completeVisibleInventory:false},
    workers:{status:'unavailable',visibleCount:null,countSource:'unknown'}};
  if(!validId(account,id)||typeof token!=='string'||!token.length||token.length>4096||
     /[\r\n\0]/.test(token)||!['auto','account','user'].includes(tokenKind))return {...base,status:'not_configured'};
  const accountPath='/accounts/'+account;
  async function get(path,credential=token){
    try{
      const response=await fetchImpl(ROOT+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{Authorization:'Bearer '+credential,'Accept':'application/json'}});
      if(response.redirected)return {status:'unavailable'};
      if(!response.ok)return {status:response.status===401||response.status===403?'denied':
        response.status===404?'not_found':response.status===429?'rate_limited':'unavailable'};
      const body=await jsonBounded(response);
      if(body?.success!==true)return {status:'unavailable'};
      return {status:'available',body};
    }catch{return {status:'unavailable'};}
  }
  async function tokenMetadata(){
    const variants=tokenKind==='auto'?['account','user']:[tokenKind];
    let last={status:'unavailable',type:'unknown'};
    for(const type of variants){
      const prefix=type==='account'?accountPath+'/tokens':'/user/tokens';
      const result=await get(prefix+'/verify');
      last={status:result.status,type};
      if(result.status!=='available'){
        if(!['denied','not_found'].includes(result.status))return {token:last};
        continue;
      }
      const proof=result.body.result;
      if(proof?.status!=='active'||!validId(proof?.id,id))return {token:{status:'inactive_or_unconfirmed',type}};
      const detail=await get(prefix+'/'+proof.id);
      const policy=detail.status==='available'&&detail.body.result?.id===proof.id&&detail.body.result.status==='active'
        ?policySummary(detail.body.result.policies,account):{status:detail.status==='available'?'unavailable':detail.status,scopes:[]};
      return {token:{status:'active',type},policy};
    }
    return {token:last};
  }
  async function billingInventory(at,credential){
    // Billing Read is sufficient for this read-only endpoint. The provider
    // may omit the default Free plan or restrict subscription visibility.
    // https://developers.cloudflare.com/api/accounts/subscriptions/methods/get/
    const seen=new Set(),evidence=new Set();let complete=false,status='available',total;
    for(let page=1;page<=MAX_PAGES;page++){
      const result=await get(accountPath+'/subscriptions?page='+page+'&per_page='+PAGE,credential);
      if(result.status!=='available'){status=result.status;break;}
      const rows=result.body.result,info=result.body.result_info;
      if(!Array.isArray(rows)||rows.length>PAGE||!natural(info?.page)||info.page!==page||
         !natural(info?.per_page)||info.per_page<1||info.per_page>PAGE||rows.length>info.per_page||
         !natural(info?.count)||info.count!==rows.length||!natural(info?.total_count)||
         (total!==undefined&&total!==info.total_count)){status='incomplete';break;}
      total=info.total_count;
      let malformed=false;
      for(const row of rows){
        if(!validId(row?.id,id)||seen.has(row.id.toLowerCase())){malformed=true;break;}
        seen.add(row.id.toLowerCase());
        const kind=workersSubscription(row,at);
        if(kind&&kind!=='inactive')evidence.add(kind);
      }
      if(malformed||seen.size>total){status='incomplete';break;}
      if(seen.size===total){complete=true;break;}
      if(rows.length<info.per_page){status='incomplete';break;}
    }
    const workersEvidence=evidence.has('paid_or_contract')?'paid_or_contract':
      evidence.has('ambiguous')?'ambiguous':complete&&evidence.has('explicit_free')?'explicit_free':'none';
    return {status,completeVisibleInventory:complete,workersEvidence,firstRequestDenied:status==='denied'&&total===undefined};
  }
  async function billingMetadata(at){
    // Only this exact account's bounded subscription GET may use the
    // separately configured analytics credential, and only when the first
    // primary request was explicitly denied (HTTP 401/403). Do not switch
    // credentials on rate limiting, transport failure, empty/partial data,
    // or after any primary page succeeded. Never combine inventory pages.
    // Cloudflare account type, DNS plan, or absent paid subscription do not
    // establish the Workers billing entitlement. See the billing FAQ:
    // https://developers.cloudflare.com/billing/understand/faq/
    const {firstRequestDenied,...primary}=await billingInventory(at,token);
    const analytics=env?.CLOUDFLARE_ANALYTICS_TOKEN;
    if(!firstRequestDenied||typeof analytics!=='string'||!analytics.length||
      analytics.length>4096||/[\r\n\0]/.test(analytics)||analytics===token)return primary;
    const {firstRequestDenied:unused,...fallback}=await billingInventory(at,analytics);
    // Status is permission evidence from the actual GET, not a token role
    // declaration. Primary policy and deployment evidence remain untouched.
    return {...fallback,credentialSource:'analytics',primaryStatus:primary.status,analyticsStatus:fallback.status};
  }
  async function d1Metadata(){
    const seen=new Set();let storage=0,sizeKnown=true,complete=false,maxStorage=0,candidateStorage=null;
    let status='available',total;
    const target=validId(candidateDatabaseId,uuid)?candidateDatabaseId.toLowerCase():null;
    const witness=validId(env.CLOUDFLARE_D1_DATABASE_ID,uuid)?env.CLOUDFLARE_D1_DATABASE_ID.toLowerCase():null;
    for(let page=1;page<=MAX_PAGES;page++){
      const result=await get(accountPath+'/d1/database?page='+page+'&per_page='+PAGE+'&fields=uuid,file_size');
      if(result.status!=='available'){status=result.status;break;}
      const items=result.body.result, info=result.body.result_info;
      if(!Array.isArray(items)||items.length>PAGE||info?.page!==undefined&&info.page!==page||
         natural(info?.count)&&info.count!==items.length||natural(info?.total_count)&&total!==undefined&&info.total_count!==total){status='unavailable';break;}
      if(natural(info?.total_count))total=info.total_count;
      let malformed=false;
      for(const row of items){
        if(!validId(row?.uuid,uuid)||seen.has(row.uuid.toLowerCase())){malformed=true;break;}
        const rowId=row.uuid.toLowerCase();seen.add(rowId);
        if(!natural(row.file_size)||storage+row.file_size>Number.MAX_SAFE_INTEGER)sizeKnown=false;
        else {storage+=row.file_size;maxStorage=Math.max(maxStorage,row.file_size);if(rowId===target)candidateStorage=row.file_size;}
      }
      if(malformed){status='incomplete';break;}
      // The response can be permission-filtered. Pagination completion
      // proves only a count of visible databases, not account-wide access.
      if(natural(info?.total_count)&&info.total_count===seen.size||
        (items.length===0||items.length<(natural(info?.per_page)&&info.per_page>0?info.per_page:PAGE))&&
        (!natural(info?.total_count)||info.total_count===seen.size)){complete=true;break;}
    }
    const namespaceStatus=candidateDatabaseId===null?'not_selected':!target?'invalid_candidate':
      !witness?'witness_unknown':target===witness?'production_witness_not_isolated':
      seen.has(target)?'distinct_visible_unverified':'candidate_not_visible';
    return {d1:{status,visibleCount:seen.size||status==='available'?seen.size:null,
      visibleStorageBytes:sizeKnown&&(complete||seen.size>0)?storage:null,completeVisibleInventory:complete},
      storageLowerBound:maxStorage, namespace:{status:namespaceStatus,isolatedVerified:false,
        candidateStorageBytes:namespaceStatus==='distinct_visible_unverified'?candidateStorage:null}};

  }
  async function workerMetadata(){
    // Modern metadata list, one page only. Provider reports the count; the
    // scope may be filtered, and nothing about individual scripts is retained.
    const result=await get(accountPath+'/workers/workers?page=1&per_page=1');
    if(result.status!=='available')return {status:result.status,visibleCount:null,countSource:'unknown'};
    const items=result.body.result,info=result.body.result_info;
    if(!Array.isArray(items)||items.length>1)return {status:'unavailable',visibleCount:null,countSource:'unknown'};
    return {status:'available',visibleCount:natural(info?.total_count)&&info.total_count>=items.length?
      info.total_count:items.length,countSource:natural(info?.total_count)&&info.total_count>=items.length?'provider_reported_visible':'observed_lower_bound'};
  }
  const auth=await tokenMetadata();
  // Explicit inactive token is not used further. Permission metadata may be
  // unavailable even where a read-only resource list is allowed.
  const at=now();
  const [metadata,workers,billing]=auth.token.status==='inactive_or_unconfirmed'?
    [{d1:base.d1,storageLowerBound:0,namespace:base.namespace},base.workers,base.billing]:
    await Promise.all([d1Metadata(),workerMetadata(),billingMetadata(at)]);
  const {d1,namespace,storageLowerBound}=metadata;
  const plan=billing.workersEvidence==='paid_or_contract'?'paid_or_contract_evidence':
    billing.workersEvidence==='explicit_free'?'explicit_free_evidence':'unknown';
  const usage={rowsRead:freshMetric(metrics,'rows_read',at),rowsWritten:freshMetric(metrics,'rows_written',at),
    workerRequests:freshMetric(metrics,'worker_requests',at)};
  const capacityWarning=d1.visibleCount!==null&&d1.visibleCount>=.8*references.databases||
    workers.visibleCount!==null&&workers.visibleCount>=.8*references.workers||
    storageLowerBound>=.8*references.databaseBytes||
    d1.visibleStorageBytes!==null&&d1.visibleStorageBytes>=.8*references.accountBytes||
    [[usage.rowsRead,references.d1RowsReadDaily],[usage.rowsWritten,references.d1RowsWrittenDaily],
      [usage.workerRequests,references.workerRequestsDaily]].some(([sample,limit])=>sample&&sample.used>=.8*limit);
  // A sampled daily budget is a momentary observed allowance, not a
  // reservation or evidence that billing/namespace/permissions are safe.
  const dailyWarning=[[usage.rowsRead,references.d1RowsReadDaily],[usage.rowsWritten,references.d1RowsWrittenDaily],
    [usage.workerRequests,references.workerRequestsDaily]].some(([sample,limit])=>sample&&sample.used>=.8*limit);
  const dailyStatus=dailyWarning?'reserve_or_limit_reached':Object.values(usage).every(Boolean)?
    'below_published_reserve_at_sample':'unconfirmed';
  return {...base,...auth,d1,workers,usage,billing,plan,namespace,dailyStatus,
    deploymentPolicy:deploymentPolicy(auth.policy||base.policy),status:'metadata_checked',checkedAt:at,
    capacityStatus:capacityWarning?'reserve_or_limit_reached':'unconfirmed',
    // Even explicit subscription/policy declarations cannot guarantee billing plan,
    // complete visibility, all other usage, or successful deployment writes.
    deployReady:false};
}

// Narrow exact-resource candidate visibility adapter for the future native
// assessment. It deliberately cannot prove Worker binding/deployment,
// effective principal isolation, account-wide inventory or free entitlement
// from this GET, so its observation remains partial and cannot qualify a
// candidate. No default credential, resource selection, SQL, or writes.
function d1NativeResourceDigests(account,database){
  if(!validId(account,id)||!validId(database,uuid))throw Error('Invalid candidate identity');
  const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
  return {accountDigest:hash('ytmr-native-d1-account-v1\0'+account.toLowerCase()),
    databaseDigest:hash('ytmr-native-d1-database-v1\0'+account.toLowerCase()+'\0'+database.toLowerCase())};
}
function createD1NativeMetadataObserver({account,database,excludedDatabases,token,reserve,fetchImpl=globalThis.fetch,now=Date.now}={}){
  const digests=d1NativeResourceDigests(account,database),{accountDigest,databaseDigest}=digests;
  account=account.toLowerCase();database=database.toLowerCase();
  if(!Array.isArray(excludedDatabases)||excludedDatabases.length<1||excludedDatabases.length>60||
     !Array.from({length:excludedDatabases.length},(_,i)=>Object.hasOwn(excludedDatabases,i)&&validId(excludedDatabases[i],uuid)).every(Boolean)||new Set(excludedDatabases.map(x=>x.toLowerCase())).size!==excludedDatabases.length||
     excludedDatabases.some(x=>x.toLowerCase()===database)||typeof token!=='string'||!token.length||token.length>4096||/[\r\n\0]/.test(token)||
     typeof reserve!=='function'||typeof fetchImpl!=='function'||typeof now!=='function')throw Error('Candidate metadata scope unavailable');
  const excluded=Object.freeze(excludedDatabases.map(x=>d1NativeResourceDigests(account,x).databaseDigest));
  const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
  const descriptorFields=['provider','contract','accountDigest','databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'];
  const valid=({provider,candidate,signal}={})=>provider==='Cloudflare D1'&&candidate?.provider===provider&&candidate.contract==='d1-worker:first-primary-atomic-batch-v3'&&Object.keys(candidate).length===descriptorFields.length&&descriptorFields.every(k=>Object.hasOwn(candidate,k))&&descriptorFields.slice(2).every(k=>typeof candidate[k]==='string'&&/^[a-f0-9]{64}$/.test(candidate[k]))&&candidate.accountDigest===accountDigest&&candidate.databaseDigest===databaseDigest&&signal instanceof AbortSignal&&!signal.aborted;
  const reserved=new WeakMap(),reserving=new WeakSet(),observing=new WeakSet();
  const descriptorPin=candidate=>JSON.stringify(descriptorFields.map(k=>candidate[k]));
  return Object.freeze({
    async reserve(request){
      if(!valid(request)||reserved.has(request.signal)||reserving.has(request.signal)||observing.has(request.signal))return false;
      const signal=request.signal,pin=descriptorPin(request.candidate);reserving.add(signal);
      try{if(await reserve(request)!==true||!valid(request)||request.signal!==signal||descriptorPin(request.candidate)!==pin)return false;reserved.set(signal,pin);return true;}catch{return false;}finally{reserving.delete(signal);}
    },
    async observe(request){
      if(!valid(request))return null;
      const {signal}=request,pin=reserved.get(signal);reserved.delete(signal);
      if(!pin||!Array.isArray(request.excludedLiveResourceDigests)||!excluded.every(x=>request.excludedLiveResourceDigests.includes(x)))return null;
      const candidate=Object.freeze({...request.candidate}),started=now();
      if(!valid({provider:request.provider,candidate,signal})||descriptorPin(candidate)!==pin||!Number.isSafeInteger(started)||started<=0)return null;
      observing.add(signal);try{
        // Official exact D1 database metadata GET. Shares preflight's fixed
        // API origin, strict ID/token validation, bounded decoder and redirect
        // denial. No query endpoint or arbitrary URL accepted.
        const response=await fetchImpl(ROOT+'/accounts/'+account+'/d1/database/'+database,{method:'GET',redirect:'error',
          signal:AbortSignal.any([signal,AbortSignal.timeout(6000)]),headers:{Authorization:'Bearer '+token,'Accept':'application/json'}});
        if(response.redirected||!response.ok||signal.aborted)return null;
        const body=await jsonBounded(response),row=body?.result,at=now();
        if(body?.success!==true||!validId(row?.uuid,uuid)||row.uuid.toLowerCase()!==database||
           typeof row.name!=='string'||!row.name.length||row.name.length>128||!Number.isSafeInteger(at)||at<started||signal.aborted)return null;
        // The candidate is visible under an authenticated precise GET. Echo
        // the expected descriptor only as an unverified comparison context.
        // Do not infer any missing full-scope proof from this single GET.
        return {status:'partial',source:'authenticated_provider_metadata',observedAt:at,descriptor:{...candidate},
          metadataDigest:hash(JSON.stringify({accountDigest,databaseDigest,name:row.name})),inventoryDigest:hash('unconfirmed-d1-inventory'),
          nativeBindingVerified:false,principalScopeVerified:false,noUnrelatedAccess:false,freePlanVerified:false};
      }catch{return null;}finally{observing.delete(signal);}
    }
  });
}

module.exports={preflight,references,policySummary,d1NativeResourceDigests,createD1NativeMetadataObserver};
