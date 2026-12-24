'use strict';
// Metadata-only preflight. This module never deploys, queries D1 SQL, creates
// resources, changes a token, or authorizes a promotion. Raw provider responses
// stay inside this function and are never logged or returned.
const ROOT='https://api.cloudflare.com/client/v4';
const id=/^[a-f0-9]{32}$/i, uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_BYTES=1024*1024, PAGE=20, MAX_PAGES=3, HOUR=3600000, DAY=86400000;
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const references=Object.freeze({databases:10,databaseBytes:500000000,accountBytes:5000000000,
  d1RowsReadDaily:5000000,d1RowsWrittenDaily:100000,workerRequestsDaily:100000});
const groups=new Map([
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
function freshMetric(metrics,key,at){
  const rows=(Array.isArray(metrics)?metrics:[]).filter(m=>m?.key===key&&m.source==='provider'&&
    m.scope==='account'&&m.partialScope!==true&&m.limitScope==='account'&&natural(m.used)&&natural(m.at)&&m.at<=at&&at-m.at<=2*HOUR&&
    m.at>=Math.floor(at/DAY)*DAY&&m.resetAt===(Math.floor(at/DAY)+1)*DAY);
  if(rows.length!==1)return null;
  return {used:rows[0].used,checkedAt:rows[0].at,resetAt:rows[0].resetAt,source:'provider'};
}
async function preflight(env,{fetchImpl=globalThis.fetch,now=Date.now,tokenKind='auto',metrics=[]}={}){
  const account=env?.CLOUDFLARE_ACCOUNT_ID,token=env?.CLOUDFLARE_API_TOKEN;
  const base={mode:'metadata_only',eligible:false,writeVerified:false,plan:'unknown',referencePlan:'published_free',
    references,token:{status:'unavailable',type:'unknown'},policy:{status:'unavailable',scopes:[]},
    d1:{status:'unavailable',visibleCount:null,visibleStorageBytes:null,completeVisibleInventory:false},
    workers:{status:'unavailable',visibleCount:null,countSource:'unknown'}};
  if(!id.test(account||'')||typeof token!=='string'||!token.length||token.length>4096||
     /[\r\n\0]/.test(token)||!['auto','account','user'].includes(tokenKind))return {...base,status:'not_configured'};
  const accountPath='/accounts/'+account;
  async function get(path){
    try{
      const response=await fetchImpl(ROOT+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{Authorization:'Bearer '+token,'Accept':'application/json'}});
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
      if(proof?.status!=='active'||!id.test(proof?.id||''))return {token:{status:'inactive_or_unconfirmed',type}};
      const detail=await get(prefix+'/'+proof.id);
      const policy=detail.status==='available'&&detail.body.result?.id===proof.id&&detail.body.result.status==='active'
        ?policySummary(detail.body.result.policies,account):{status:detail.status==='available'?'unavailable':detail.status,scopes:[]};
      return {token:{status:'active',type},policy};
    }
    return {token:last};
  }
  async function d1Metadata(){
    const seen=new Set();let storage=0,sizeKnown=true,complete=false;
    let status='available';
    for(let page=1;page<=MAX_PAGES;page++){
      const result=await get(accountPath+'/d1/database?page='+page+'&per_page='+PAGE+'&fields=uuid,file_size');
      if(result.status!=='available'){status=result.status;break;}
      const items=result.body.result, info=result.body.result_info;
      if(!Array.isArray(items)||items.length>PAGE||info?.page!==undefined&&info.page!==page||
         natural(info?.count)&&info.count!==items.length){status='unavailable';break;}
      let malformed=false;
      for(const row of items){
        if(!uuid.test(row?.uuid||'')||seen.has(row.uuid)){malformed=true;break;}
        seen.add(row.uuid);
        if(!natural(row.file_size)||storage+row.file_size>Number.MAX_SAFE_INTEGER)sizeKnown=false;
        else storage+=row.file_size;
      }
      if(malformed){status='incomplete';break;}
      // The response can be permission-filtered. Pagination completion
      // proves only a count of visible databases, not account-wide access.
      if(natural(info?.total_count)&&info.total_count===seen.size||
        (items.length===0||items.length<(natural(info?.per_page)&&info.per_page>0?info.per_page:PAGE))&&
        (!natural(info?.total_count)||info.total_count===seen.size)){complete=true;break;}
    }
    return {status,visibleCount:seen.size||status==='available'?seen.size:null,
      visibleStorageBytes:sizeKnown&&(complete||seen.size>0)?storage:null,completeVisibleInventory:complete};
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
  const [d1,workers]=auth.token.status==='inactive_or_unconfirmed'?[base.d1,base.workers]:
    await Promise.all([d1Metadata(),workerMetadata()]);
  const at=now();
  const usage={rowsRead:freshMetric(metrics,'rows_read',at),rowsWritten:freshMetric(metrics,'rows_written',at),
    workerRequests:freshMetric(metrics,'worker_requests',at)};
  const capacityWarning=d1.visibleCount!==null&&d1.visibleCount>=references.databases||
    d1.visibleStorageBytes!==null&&d1.visibleStorageBytes>=.8*references.accountBytes||
    [[usage.rowsRead,references.d1RowsReadDaily],[usage.rowsWritten,references.d1RowsWrittenDaily],
      [usage.workerRequests,references.workerRequestsDaily]].some(([sample,limit])=>sample&&sample.used>=.8*limit);
  return {...base,...auth,d1,workers,usage,status:'metadata_checked',checkedAt:at,
    capacityStatus:capacityWarning?'reserve_or_limit_reached':'unconfirmed',
    // Even explicit policy declarations cannot verify account billing plan,
    // complete visibility, all other usage, or successful deployment writes.
    deployReady:false};
}
module.exports={preflight,references,policySummary};
