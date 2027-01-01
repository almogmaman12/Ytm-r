'use strict';
// Server-side opt-in test helper. No production routing or promotion authority.
// All provider payloads and credentials are private; public summaries are fixed
// enums and bounded aggregate counts only.
const {randomBytes,createHash}=require('node:crypto');
const {endpoint}=require('./cloud-probes');
const ROOT='https://api.turso.tech/v1';
const references=Object.freeze({databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000});
const MAX_BODY=1024*1024,MAX_BATCH_BYTES=256*1024,MAX_BATCHES=24,MAX_V3_BATCHES=128,MAX_SIZE=1048576,TTL_SECONDS=300;
// Match the existing management client's bounded path-segment alphabet.
// Exact provider identity checks below are still mandatory.
const slug=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const natural=x=>Number.isSafeInteger(x)&&x>=0;
const secret=x=>typeof x==='string'&&x.length>0&&x.length<=8192&&!/[\r\n\0]/.test(x);
// A newly issued data-plane host must be a strict provider DNS name, not
// an inferred naming convention, URL, or permissive existing metadata host.
const host=x=>typeof x==='string'&&x.length<=253&&x.endsWith('.turso.io')&&
  x.slice(0,-'.turso.io'.length).split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
const fingerprint=db=>db&&[db.Name,db.DbId,db.Hostname,db.group].join('|');
const databaseList=body=>body&&typeof body==='object'&&!Array.isArray(body)&&
  Object.keys(body).length===1&&Object.hasOwn(body,'databases')&&Array.isArray(body.databases)?body.databases:null;
// Read-only metadata may use the provider's path-safe existing organization
// names and hostname spelling. Creation still requires the strict DNS
// candidate hostname and exact new DB identity; no live SQL is sent here.
const inventoryHost=x=>typeof x==='string'&&x.length<=253&&
  x.endsWith('.turso.io')&&x.slice(0,-'.turso.io'.length).split('.').every(label=>/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(label));
function liveHostname(raw){
  // Use the same endpoint canonicalizer as the live data-plane probe, but
  // check the raw origin grammar first. The URL parser otherwise silently
  // normalizes traversal, encoded host characters and control characters.
  if(typeof raw!=='string'||raw.length>4096)return null;
  const source=raw.replace(/^ +| +$/g,'');
  if(!/^(?:https|libsql):\/\/[A-Za-z0-9_.-]+(?::443)?\/?$/i.test(source))return null;
  try{const normalized=source.replace(/^libsql:/i,'https:').replace(/^https:/i,'https:');
    const hostname=new URL(endpoint(normalized,'.turso.io',true)).hostname;
    return inventoryHost(hostname)?hostname:null;
  }catch{return null;}
}
async function bounded(response){
  const reader=response.body?.getReader?.();if(!reader)throw Error('Missing response');
  const parts=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>MAX_BODY){await reader.cancel();throw Error('Response limit');}parts.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
function safeDb(row){
  if(!row||!slug(row.Name)||!uuid(row.DbId)||!inventoryHost(row.Hostname)||!slug(row.group))return null;
  return {Name:row.Name,DbId:row.DbId,Hostname:row.Hostname,group:row.group,
    parent:row.parent??null,deleteProtection:row.delete_protection===false};
}
function matchesNew(row,expected){
  const db=safeDb(row);
  return !!db&&fingerprint(db)===fingerprint(expected)&&db.parent===null&&db.deleteProtection;
}
function config(env){
  const org=env?.TURSO_ORG_SLUG||env?.TURSO_ORGANIZATION;
  const platform=env?.TURSO_API_TOKEN||env?.TURSO_PLATFORM_TOKEN;
  const raw=env?.TURSO_DATABASE_URL;
  const missing=value=>value===undefined||value===null||value==='';
  if(missing(org))return {reason:'organization_slug_missing'};
  if(!slug(org))return {reason:'organization_slug_invalid'};
  if(missing(platform))return {reason:'management_token_missing'};
  if(!secret(platform)||/\s/.test(platform))return {reason:'management_token_invalid'};
  if(missing(raw))return {reason:'live_database_url_missing'};
  const live=liveHostname(raw);
  if(!live)return {reason:'live_database_url_invalid'};
  return {org,platform,live};
}
// The diagnostics mode is only used by the separately-authorized V4 probe.
// It preserves fixed transport classifications and status integers, never
// provider body text, response headers, identifiers or credentials.
function client(c,fetchImpl,diagnostics=false){
  const base=ROOT+'/organizations/'+c.org;
  return async(method,path,body)=>{
    const signal=AbortSignal.timeout(6000);
    let httpStatus=null;
    const output=(status,kind,payload)=>({status,...(payload===undefined?{}:{body:payload}),...(diagnostics?{diagnostic:{httpStatus,kind}}:{})});
    try{
      const response=await fetchImpl(base+path,{method,redirect:'error',signal,
        headers:{Authorization:'Bearer '+c.platform,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{})});
      if(Number.isSafeInteger(response.status)&&response.status>=100&&response.status<=599)httpStatus=response.status;
      if(response.redirected)return output('unknown','redirect');
      if(response.status===404)return output('not_found','http_error');
      if([401,403].includes(response.status))return output('denied','http_error');
      if(response.status===409)return output('conflict','http_error');
      if(response.status===429)return output('rate_limited','http_error');
      if(!response.ok)return output('unknown','http_error');
      try{return output('available','json',await bounded(response));}
      catch(error){return output('unknown',signal.aborted?'timeout':error instanceof SyntaxError?'invalid_json':error?.message==='Response limit'?'body_limit':error?.message==='Missing response'?'missing_body':'body_unconfirmed');}
    }catch{return output('unknown',signal.aborted?'timeout':'network_or_redirect');}
  };
}
// Provider account catalog corroborates exact subscribed plan ID and price.
// https://docs.turso.tech/api-reference/organizations/plans
// https://docs.turso.tech/api-reference/organizations/subscription
// Neither marketing names nor Stripe provisioning aliases prove billing.
const freePlanIds=new Set(['free','starter']);
const zeroPrice=value=>value===0||typeof value==='string'&&/^0(?:\.0+)?$/.test(value);
// Turso defines plan_timeline as the paid plan billing cycle, if any:
// https://docs.turso.tech/api-reference/organizations/list
function freeTimeline(a,b){
  const absent=value=>value===undefined||value===null||value==='';
  const explicit=value=>value==='monthly'||value==='yearly';
  if(!absent(a)&&!explicit(a)||!absent(b)&&!explicit(b))return 'invalid';
  if(absent(a)&&absent(b))return 'not_applicable';
  if(absent(a)||absent(b))return 'one_unspecified';
  return a===b?'explicit_agreement':'conflict';
}
const quotaKeys=Object.freeze({databases:'databases',storage_bytes:'storage',rows_read:'rowsRead',rows_written:'rowsWritten',bytes_synced:'bytesSynced'});
async function planEvidence(org,request){
  const [catalog,current]=await Promise.all([request('GET','/plans'),request('GET','/subscription')]);
  const planStatus=catalog.status,subscriptionStatus=current.status;
  const result={planStatus,subscriptionStatus,verified:false};
  const incomplete=check=>({...result,check});
  if(planStatus!=='available'||subscriptionStatus!=='available')return incomplete('billing_endpoint_unconfirmed');
  const plans=catalog.body?.plans,subscription=current.body?.subscription;
  // The catalog may include legacy price and billing-cycle prices. A paid
  // price, missing price-schedule field or inconsistent active subscription is
  // ambiguous, even when a known historical free name has price zero.
  if(!Array.isArray(plans)||plans.length>100)return incomplete('billing_catalog_shape');
  if(subscription?.plan!==org.plan_id)return incomplete('billing_subscription_plan');
  if(subscription.overages!==false)return incomplete('billing_subscription_overages');
  const matches=plans.filter(plan=>plan?.name===org.plan_id);
  if(matches.length!==1)return incomplete('billing_catalog_identity');
  const plan=matches[0];
  if(!zeroPrice(plan.price)||!Array.isArray(plan.prices)||plan.prices.length>24||
    !plan.prices.every(row=>zeroPrice(row?.value)))return incomplete('billing_catalog_price');
  // A missing billing cycle is only acceptable after exact plan identity,
  // zero prices and both overage flags have been independently confirmed.
  const timeline=freeTimeline(org.plan_timeline,subscription.timeline);
  if(timeline==='invalid'||timeline==='conflict')return {...incomplete('billing_subscription_timeline'),timelineEvidence:timeline};
  // Clamp published reference allowances to the provider's plan-specific
  // quotas; missing or contradictory quota dimensions cannot authorize a
  // test which could consume capacity not included in this subscription.
  const limits={};
  for(const [key,providerKey] of Object.entries(quotaKeys)){
    const value=plan.quotas?.[providerKey];
    if(!natural(value)||value<1)return incomplete('billing_catalog_quota');
    limits[key]=Math.min(references[key],value);
  }
  if(!natural(plan.quotas?.groups)||plan.quotas.groups<1||
     !natural(plan.quotas?.locations)||plan.quotas.locations<1)return incomplete('billing_catalog_quota');
  return {...result,verified:true,check:'billing_verified',timelineEvidence:timeline,limits,groupLimits:{groups:plan.quotas.groups,locations:plan.quotas.locations}};
}
// Existing infrastructure metadata only. Creation never provisions another
// group or location. The selected group remains single-location because
// replicated synthetic DB storage/write costs are not yet measured.
// https://docs.turso.tech/api-reference/groups/retrieve
// https://docs.turso.tech/api-reference/groups/list
// Provider docs distinguish byte strings and unit-suffixed size limits:
// https://docs.turso.tech/api-reference/databases/configuration
// Use an upper bound (binary units, never interpret zero as finite). Never
// emit any raw configuration values, IP allowlists, or VPC identifiers.
function configurationEvidence(response){
  const obj=response?.status==='available'&&response.body&&typeof response.body==='object'&&!Array.isArray(response.body)?response.body:null;
  const bool=key=>!obj||!Object.hasOwn(obj,key)?'absent':obj[key]===false?'false':obj[key]===true?'true':obj[key]===null?'null':'invalid';
  let sizeSyntax='absent',sizeWithinTestLimit='unconfirmed';
  if(obj&&Object.hasOwn(obj,'size_limit')){
    const value=obj.size_limit;
    if(value===null)sizeSyntax='null';
    else if(typeof value==='string'){
      const m=/^([1-9][0-9]{0,15})(kb|mb|gb)?$/.exec(value);
      if(m){
        sizeSyntax=m[2]?'units':'bytes';
        const scale=m[2]==='gb'?1073741824n:m[2]==='mb'?1048576n:m[2]==='kb'?1024n:1n;
        sizeWithinTestLimit=BigInt(m[1])*scale<=BigInt(MAX_SIZE)?'within':'exceeds';
      }else sizeSyntax='invalid';
    }else if(natural(value)&&value>0){
      sizeSyntax='numeric_bytes';sizeWithinTestLimit=value<=MAX_SIZE?'within':'exceeds';
    }else sizeSyntax='invalid';
  }
  return {endpointStatus:response?.status||'unknown',sizeSyntax,sizeWithinTestLimit,
    allowAttach:bool('allow_attach'),blockReads:bool('block_reads'),blockWrites:bool('block_writes'),deleteProtection:bool('delete_protection')};
}
function safeTestConfiguration(evidence){
  return evidence.endpointStatus==='available'&&evidence.sizeWithinTestLimit==='within'&&
    ['allowAttach','blockReads','blockWrites','deleteProtection'].every(key=>evidence[key]==='false');
}
function safeGroup(row){
  if(!row||!slug(row.name)||!uuid(row.uuid)||!Array.isArray(row.locations)||
    row.locations.length===0||row.locations.length>100||row.locations.some(x=>!slug(x))||
    new Set(row.locations).size!==row.locations.length)return null;
  return {name:row.name,uuid:row.uuid,locations:[...row.locations].sort()};
}
const sameGroup=(a,b)=>!!a&&!!b&&a.name===b.name&&a.uuid===b.uuid&&JSON.stringify(a.locations)===JSON.stringify(b.locations);
async function inspect(c,request,now,reserveRows=0){
  const report={status:'blocked',reason:'metadata_unconfirmed',plan:'unknown',overages:'unknown',
    visibleDatabases:null,usage:null,accountScopeVerified:false,liveGroupVerified:false,readyForIsolatedCheck:false,
    eligible:false,checkedAt:now()};
  const blocked=reason=>({report:{...report,reason}});
  const orgResult=await request('GET','');
  if(orgResult.status!=='available')return blocked('organization_'+orgResult.status);
  const org=orgResult.body?.organization;
  if(org?.slug!==c.org)return blocked('organization_mismatch');
  report.plan=typeof org.plan_id==='string'?'non_free_or_unknown':'unknown';
  report.overages=org.overages===false?'disabled':org.overages===true?'enabled':'unknown';
  report.accessEvidence={reads:org.blocked_reads===false?'allowed':org.blocked_reads===true?'blocked':'unknown',
    writes:org.blocked_writes===false?'allowed':org.blocked_writes===true?'blocked':'unknown',
    management:org.platform===''?'direct':typeof org.platform==='string'?'external':'unknown'};
  if(!freePlanIds.has(org.plan_id)||report.overages!=='disabled'||org.blocked_reads!==false||org.blocked_writes!==false||org.platform!=='')
    return blocked('free_plan_or_access_unconfirmed');
  const evidence=await planEvidence(org,request);
  report.planEvidence={catalogStatus:evidence.planStatus,subscriptionStatus:evidence.subscriptionStatus,verified:evidence.verified,check:evidence.check,...(evidence.timelineEvidence?{timelineEvidence:evidence.timelineEvidence}:{})};
  if(!evidence.verified)return blocked('free_plan_catalog_or_subscription_unconfirmed');
  report.plan='free';
  const [listResult,usageResult]=await Promise.all([request('GET','/databases'),request('GET','/usage')]);
  if(listResult.status!=='available'||usageResult.status!=='available')return blocked('inventory_or_usage_unconfirmed');
  const source=databaseList(listResult.body),u=usageResult.body?.organization;
  const usage=u?.usage;
  if(!Array.isArray(source)||source.length>references.databases||!uuid(u?.uuid)||!usage||
    !Object.keys(references).every(key=>natural(usage[key]))||!natural(usage.groups)||!natural(usage.locations))
    return blocked('invalid_inventory_or_usage');
  const dbs=source.map(safeDb);
  if(dbs.some(x=>!x)||new Set(dbs.map(x=>x.Name)).size!==dbs.length||
    new Set(dbs.map(x=>x.DbId)).size!==dbs.length||new Set(dbs.map(x=>x.Hostname)).size!==dbs.length)
    return blocked('ambiguous_inventory');
  report.visibleDatabases=dbs.length;
  report.usage=Object.fromEntries(Object.keys(references).map(key=>[key,usage[key]]));
  if(usage.databases!==dbs.length)return blocked('partial_inventory');
  report.accountScopeVerified=true;
  // Keep 20% of every published allowance reserved; do not treat this sample
  // as a hard reservation or exact quota reset timestamp.
  if(Object.entries(evidence.limits).some(([key,limit])=>usage[key]+(key==='databases'?1:key==='storage_bytes'?MAX_SIZE:['rows_read','rows_written'].includes(key)?reserveRows:0)>=limit*.8))
    return blocked('quota_reserved');
  const live=dbs.filter(db=>db.Hostname===c.live);
  if(live.length!==1)return blocked('live_database_unmatched');
  const db=live[0];
  // Verify actual current live metadata and existing group before creating
  // anything; no automatic group creation or region selection.
  const [exact,group]=await Promise.all([request('GET','/databases/'+db.Name),request('GET','/groups/'+db.group)]);
  const existing=safeDb(exact.body?.database),g=safeGroup(group.body?.group);
  report.groupEvidence={databaseStatus:exact.status,groupStatus:group.status,
    accountGroups:usage.groups,accountLocations:usage.locations,
    selectedLocations:g?.locations.length??null,check:'unconfirmed'};
  const groupBlocked=check=>{report.groupEvidence.check=check;return blocked('existing_group_unconfirmed');};
  if(exact.status!=='available'||group.status!=='available')return groupBlocked('group_endpoint_unconfirmed');
  if(!existing)return groupBlocked('database_metadata_invalid');
  if(fingerprint(existing)!==fingerprint(db))return groupBlocked('database_identity_mismatch');
  const rawGroup=group.body?.group;
  if(rawGroup?.name!==db.group)return groupBlocked('group_name_mismatch');
  if(!uuid(rawGroup?.uuid))return groupBlocked('group_uuid_invalid');
  if(!g)return groupBlocked('group_locations_invalid');
  if(g.locations.length!==1)return groupBlocked('selected_group_multi_location');
  // /usage reports the billing-cycle counters, not a current inventory:
  // https://docs.turso.tech/api-reference/organizations/usage
  // Zero in either static counter does not mean no allocated infrastructure.
  // A database created inside an existing single-location group requests no
  // extra group or location. Always confirm the complete actual inventory.
  // Keep both sources separately and bound both by verified plan quotas.
  // A positive billing-cycle total can exceed the current static inventory
  // without reducing reserved capacity; never infer that the difference is
  // an actual current resource or a refund. A positive undercount still
  // blocks. Dynamic database/storage/row reserves are unchanged.
  if(usage.groups>evidence.groupLimits.groups||usage.locations>evidence.groupLimits.locations)
    return groupBlocked('group_plan_quota_exceeded');
  {
    const listed=await request('GET','/groups');
    report.groupEvidence.inventoryStatus=listed.status;
    const rows=listed.body?.groups;
    // The documented endpoint is a complete, non-paginated inventory;
    // an unknown envelope or continuation marker does not prove completeness.
    if(listed.status!=='available'||!listed.body||Object.keys(listed.body).some(key=>key!=='groups')||
      !Array.isArray(rows)||rows.length<1||rows.length>100)
      return groupBlocked('group_inventory_unconfirmed');
    const groups=rows.map(safeGroup);
    if(groups.some(x=>!x)||new Set(groups.map(x=>x.name)).size!==groups.length||
      new Set(groups.map(x=>x.uuid)).size!==groups.length)return groupBlocked('group_inventory_ambiguous');
    const currentGroups=groups.length,currentLocations=groups.reduce((sum,row)=>sum+row.locations.length,0);
    report.groupEvidence.inventoryGroups=currentGroups;
    report.groupEvidence.inventoryLocations=currentLocations;
    if(currentGroups>evidence.groupLimits.groups||currentLocations>evidence.groupLimits.locations)
      return groupBlocked('group_plan_quota_exceeded');
    const selected=groups.filter(row=>row.name===g.name);
    report.groupEvidence.inventoryAgreement={
      groupCount:usage.groups===0||usage.groups>=currentGroups,
      locationCount:usage.locations===0||usage.locations>=currentLocations,
      selectedName:selected.length===1,
      selectedUuid:selected.length===1&&selected[0].uuid===g.uuid,
      selectedLocations:selected.length===1&&JSON.stringify(selected[0].locations)===JSON.stringify(g.locations),
      databaseMembership:dbs.every(row=>groups.some(group=>group.name===row.group))
    };
    if(Object.values(report.groupEvidence.inventoryAgreement).some(value=>value!==true))
      return groupBlocked('group_inventory_usage_mismatch');
  }
  report.groupEvidence.check='group_verified';
  report.liveGroupVerified=true;report.status='metadata_verified';
  // Read only the exact existing provider configuration for diagnostics.
  // Its values are not used to authorize the newly created candidate.
  report.existingConfiguration=configurationEvidence(await request('GET','/databases/'+db.Name+'/configuration'));
  // The authenticated create API returns the new host with the new identity.
  // Do not guess a hostname for this organization. Read-only metadata cannot
  // itself authorize data-plane access; the one-shot lifecycle must obtain
  // a successful create acknowledgement plus exact independent readbacks.
  report.readyForIsolatedCheck=true;
  report.reason='';
  return {report,dbs,live:db,group:g};
}
async function preflight(env,{fetchImpl=globalThis.fetch,now=Date.now}={}){
  const c=config(env);
  if(c.reason)return {status:'blocked',reason:c.reason,plan:'unknown',overages:'unknown',eligible:false,readyForIsolatedCheck:false};
  return (await inspect(c,client(c,fetchImpl),now)).report;
}
async function preflightV2(env,{fetchImpl=globalThis.fetch,now=Date.now}={}){
  const c=config(env);if(c.reason)return {status:'blocked',reason:c.reason,eligible:false,readyForIsolatedCheck:false};
  return (await inspect(c,client(c,fetchImpl),now,100000)).report;
}
function validToken(token,at){
  // The provider issues a database-scoped JWT at the specific database
  // endpoint. Verify expiration syntax and short lifetime before use; the
  // data plane validates the actual signature and authorization.
  try{
    if(!secret(token)||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return false;
    const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
    const current=Math.floor(at/1000);
    return natural(claims.exp)&&claims.exp>current&&claims.exp<=current+TTL_SECONDS+30;
  }catch{return false;}
}
// Construct once per worker; claimAttempt MUST be durable and one-shot across
// restarts. The invoking service must authorize the action and control
// deployment/signing separately. No management token reaches the test module.
function buildLifecycle(env,{fetchImpl=globalThis.fetch,now=Date.now,nonce=()=>randomBytes(16).toString('hex'),
  claimAttempt=async()=>false,allowCreate=false,runSynthetic,scopeMode='legacy',permitMutation}={},batchLimit=MAX_BATCHES){
  const c=config(env);let flight=null,spent=false,report={status:'not_run',eligible:false};
  const permitted=()=>{if(!['configuration','size_configuration'].includes(scopeMode))return true;try{return permitMutation?.()===true;}catch{return false;}};
  const status=()=>structuredClone(report);
  async function validate(){
    if(flight){await flight;return status();}
    if(spent)return status();
    flight=(async()=>{
      if(!allowCreate||typeof runSynthetic!=='function'){
        report={status:'deferred',reason:'creation_not_authorized',eligible:false};return status();
      }
      if(c.reason){report={status:'blocked',reason:c.reason,plan:'unknown',overages:'unknown',eligible:false,readyForIsolatedCheck:false};return status();}
      const request=client(c,fetchImpl,scopeMode==='size_configuration'),snapshot=await inspect(c,request,now,scopeMode==='v3'?300000:batchLimit===36?100000:0);
      if(!snapshot.report.readyForIsolatedCheck){report=snapshot.report;return status();}
      const suffix=nonce();
      if(typeof suffix!=='string'||!/^[0-9a-f]{32}$/.test(suffix)){report={status:'blocked',reason:'invalid_nonce',eligible:false};return status();}
      // The random candidate name is absent in both the complete inventory
      // and an independent exact-name request. Never precompute a new host.
      const name='ytmr-test-'+suffix;
      if(snapshot.dbs.some(db=>db.Name===name)){
        report={status:'blocked',reason:'candidate_name_unconfirmed',eligible:false};return status();
      }
      const path='/databases/'+name,absent=await request('GET',path);
      if(absent.status!=='not_found'){report={status:'blocked',reason:'candidate_absence_unconfirmed',eligible:false};return status();}
      let claimed=false;
      try{claimed=await claimAttempt({operation:scopeMode==='size_configuration'?"turso-isolated-v4-size-configuration":scopeMode==='configuration'?"turso-isolated-v3-configuration":scopeMode==='v3'?"turso-isolated-v3-validation":"turso-isolated-validation",attemptId:suffix})===true;}catch{}
      if(!claimed){report={status:'deferred',reason:'durable_attempt_unavailable',eligible:false};return status();}
      spent=true;
      if(now()<snapshot.report.checkedAt||now()-snapshot.report.checkedAt>60000){
        report={status:'blocked',reason:'metadata_stale',eligible:false};return status();
      }
      let expected=null,cleanup='unconfirmed',reason='creation_unconfirmed',batches=0,open=false,batchOutcomeUnknown=false,candidateConfiguration,configurationRepair;
      const managementEvidence=scopeMode==='size_configuration'?{}:null;
      const observe=(kind,response)=>{if(managementEvidence)managementEvidence[kind]=response.diagnostic;return response;};
      const pending=new Set();
      try{
        const groupBefore=await request('GET','/groups/'+snapshot.live.group);
        if(groupBefore.status!=='available'||!sameGroup(safeGroup(groupBefore.body?.group),snapshot.group)){
          reason='group_identity_changed';cleanup='not_requested';return;
        }
        // Precisely one create request. No seed, branch, new group or paid
        // configuration. An ambiguous response is never retried/adopted.
        if(!permitted()){reason='authorization_window_invalid';cleanup='not_requested';return;}
        const created=observe('create',await request('POST','/databases',{name,group:snapshot.live.group,size_limit:scopeMode==='size_configuration'?'1mb':String(MAX_SIZE)}));
        if(created.status!=='available'){
          reason=created.status==='denied'?'creation_denied':created.status==='conflict'?'creation_conflict':'creation_unconfirmed';
          return;
        }
        const body=created.body?.database;
        // Trust only the provider-issued host in the successful create
        // acknowledgement. It must be a new strict provider DNS hostname,
        // exact random name, and unique ID unrelated to all prior databases.
        // A timeout/conflict/unknown outcome is never adopted by a GET.
        if(body?.Name!==name||!uuid(body.DbId)||!inventoryHost(body.Hostname)||
          snapshot.dbs.some(db=>db.DbId===body.DbId||db.Hostname===body.Hostname))return;
        expected={Name:name,DbId:body.DbId,Hostname:body.Hostname,group:snapshot.live.group};
        const current=await request('GET',path);
        if(current.status!=='available'||!matchesNew(current.body?.database,expected)){reason='created_identity_unconfirmed';return;}
        const groupAfter=await request('GET','/groups/'+snapshot.live.group);
        if(groupAfter.status!=='available'||!sameGroup(safeGroup(groupAfter.body?.group),snapshot.group)){
          reason='group_identity_changed';return;
        }
        // An independent complete post-create inventory must contain exactly
        // the new acknowledged database plus every prior identity unchanged.
        // Unexpected additions, duplicate IDs/hosts/names or a stale listing
        // cannot receive an access token. Cleanup still uses its own guarded
        // exact lookup and never touches any previously listed identity.
        const updated=await request('GET','/databases');
        const rawUpdated=databaseList(updated.body);
        const updatedDbs=Array.isArray(rawUpdated)&&rawUpdated.length===snapshot.dbs.length+1?
          rawUpdated.map(safeDb):[];
        if(updated.status!=='available'||updatedDbs.length!==snapshot.dbs.length+1||updatedDbs.some(x=>!x)||
          new Set(updatedDbs.map(x=>x.Name)).size!==updatedDbs.length||
          new Set(updatedDbs.map(x=>x.DbId)).size!==updatedDbs.length||
          new Set(updatedDbs.map(x=>x.Hostname)).size!==updatedDbs.length||
          !rawUpdated.some(row=>matchesNew(row,expected))||
          !snapshot.dbs.every(prior=>updatedDbs.some(db=>fingerprint(db)===fingerprint(prior)))){
          reason='created_inventory_unconfirmed';return;
        }
        // A provider-issued, path-safe metadata hostname can still be
        // outside the stricter DNS grammar required for a new data-plane
        // connection. Never request a token for it. Exact management cleanup
        // remains possible using the successful create identity/readbacks.
        if(!host(expected.Hostname)){reason='candidate_host_unconfirmed';return;}
        // Verify the server accepted the size bound and did not enable
        // ATTACH (a database token must never reach unrelated databases).
        const cfg=observe('initialConfiguration',await request('GET',path+'/configuration'));
        candidateConfiguration=configurationEvidence(cfg);
        // Preserve closed, sanitized observations from each already-required
        // step. The final report must distinguish a rejected repair from
        // a successful PATCH whose independent verification failed.
        configurationRepair={initial:candidateConfiguration,stage:'not_needed'};
        if(scopeMode==='configuration'||(scopeMode==='size_configuration'?candidateConfiguration.sizeWithinTestLimit!=='within':!safeTestConfiguration(candidateConfiguration))){
          reason='test_database_configuration_unconfirmed';
          configurationRepair.stage='ineligible_initial';
          // Only an exact fresh disposable identity may receive the bounded
          // documented configuration repair. Never alter access-blocking
          // or delete-protection flags, or trust a PATCH response as readback.
          if(candidateConfiguration.endpointStatus!=='available'||!['blockReads','blockWrites','deleteProtection'].every(k=>candidateConfiguration[k]==='false'))return;
          const exactCandidate=async()=>{
            const fresh=await request('GET',path),group=await request('GET','/groups/'+snapshot.live.group),inventory=await request('GET','/databases');
            const raw=databaseList(inventory.body),dbs=Array.isArray(raw)&&raw.length===snapshot.dbs.length+1?raw.map(safeDb):[];
            return fresh.status==='available'&&matchesNew(fresh.body?.database,expected)&&group.status==='available'&&sameGroup(safeGroup(group.body?.group),snapshot.group)&&inventory.status==='available'&&dbs.length===snapshot.dbs.length+1&&dbs.every(Boolean)&&new Set(dbs.map(x=>x.Name)).size===dbs.length&&new Set(dbs.map(x=>x.DbId)).size===dbs.length&&new Set(dbs.map(x=>x.Hostname)).size===dbs.length&&raw.some(row=>matchesNew(row,expected))&&snapshot.dbs.every(prior=>dbs.some(db=>fingerprint(db)===fingerprint(prior)));
          };
          configurationRepair.stage='pre_patch_identity_unconfirmed';
          if(!await exactCandidate())return;
          if(!permitted()){reason='authorization_window_invalid';return;}
          configurationRepair.stage='patch_unconfirmed';
          const repaired=observe('patch',await request('PATCH',path+'/configuration',scopeMode==='size_configuration'?{size_limit:'1mb'}:{size_limit:String(MAX_SIZE),allow_attach:false}));
          configurationRepair.patchStatus=repaired.status;
          if(repaired.status!=='available'&&scopeMode!=='size_configuration')return;
          // For V4 only, one independently identity-checked readback after
          // an ambiguous/denied PATCH is diagnostic evidence, never a retry
          // or verified settlement. No further cloud mutation except cleanup.
          if(repaired.status==='available')configurationRepair.stage='post_patch_identity_unconfirmed';
          if(!await exactCandidate())return;
          if(repaired.status==='available')configurationRepair.stage='readback_unconfirmed';
          candidateConfiguration=configurationEvidence(observe('readback',await request('GET',path+'/configuration')));
          if(repaired.status!=='available')return;
          if(scopeMode==='size_configuration'?candidateConfiguration.sizeWithinTestLimit!=='within':!safeTestConfiguration(candidateConfiguration))return;
          configurationRepair.stage='verified';
        }
        if(scopeMode==='size_configuration'){
          reason=safeTestConfiguration(candidateConfiguration)?'':candidateConfiguration.sizeWithinTestLimit==='within'&&candidateConfiguration.allowAttach!=='false'?'attachment_control_unconfirmed':'test_database_configuration_unconfirmed';
          return;
        }
        if(scopeMode==='configuration'){reason='';return;}
        const token=await request('POST',path+'/auth/tokens?expiration=5m&authorization=full-access');
        const jwt=token.body?.jwt;
        if(token.status!=='available'||!validToken(jwt,now())){reason='ephemeral_token_unconfirmed';return;}
        const expiry=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url').toString('utf8')).exp*1000;
        const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
        // Metadata only. The data-plane bearer and provider endpoint remain
        // confined to this exact independently verified lifecycle closure.
        // principalScopeDigest is metadata-derived from the verified issuance endpoint and expiry, not a JWT claims proof.
        const scope=scopeMode==='v3'?Object.freeze({version:1,kind:'turso-v3-isolated-disposable',provider:'Turso',
          attemptId:digest(['attempt',suffix]),databaseDigest:digest(['database',fingerprint(expected)]),groupDigest:digest(['group',snapshot.group]),
          inventoryDigest:digest(['inventory',...snapshot.dbs.map(fingerprint).sort()]),principalScopeDigest:digest(['database-full-access',expected.DbId,'5m',expiry]),
          namespace:randomBytes(32).toString('hex'),generation:randomBytes(32).toString('hex'),issuedAt:now(),expiresAt:expiry,maxBatches:batchLimit}):null;
        open=true;
        const sendBatch=(batch,options={})=>{
          const requestedTimeout=options.timeoutMs??12000,deadlineAt=options.deadlineAt,checkedAt=now();
          if(scopeMode==='v3'&&(!Number.isSafeInteger(deadlineAt)||deadlineAt<=checkedAt||deadlineAt>expiry||deadlineAt-checkedAt>10000))return Promise.reject(Error('Synthetic v3 deadline'));
          const availableMs=Math.min(expiry-checkedAt,scopeMode==='v3'?deadlineAt-checkedAt:Infinity),timeoutMs=Math.min(requestedTimeout,availableMs);
          if(!Number.isSafeInteger(requestedTimeout)||requestedTimeout<1||requestedTimeout>12000||!Number.isSafeInteger(timeoutMs)||timeoutMs<1)return Promise.reject(Error('Synthetic batch deadline'));
          if(!open||scopeMode==='v3'&&batchOutcomeUnknown||++batches>batchLimit||!batch||!Array.isArray(batch.steps)||batch.steps.length<1||batch.steps.length>32)
            return Promise.reject(Error('Synthetic batch limit'));
          const payload=JSON.stringify({requests:[{type:'batch',batch},{type:'close'}]});
          if(Buffer.byteLength(payload)>MAX_BATCH_BYTES)return Promise.reject(Error('Synthetic batch limit'));
          const task=(async()=>{
            try{
              // Permit/serialization may have taken time. Clamp from the
              // absolute deadline immediately before actual HTTP dispatch.
              const dispatchAt=now(),remaining=Math.min(timeoutMs,expiry-dispatchAt,scopeMode==='v3'?deadlineAt-dispatchAt:Infinity);
              if(!Number.isSafeInteger(remaining)||remaining<1)throw Error('Synthetic batch deadline');
              const result=await fetchImpl('https://'+expected.Hostname+'/v2/pipeline',{method:'POST',redirect:'error',
                signal:AbortSignal.timeout(remaining),headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json'},body:payload});
              if(!result.ok||result.redirected)throw Error();
              const {results}=await bounded(result);
              if(results?.length!==2||results[0].type!=='ok'||results[0].response.type!=='batch'||results[1].type!=='ok')throw Error();
              return results[0].response.result;
            }catch{batchOutcomeUnknown=true;throw Error('Synthetic batch outcome unknown');}
          })();
          pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));return task;
        };
        try{
          // Trusted, reviewed fixed synthetic test code only. Return a boolean
          // so neither exception text nor provider credentials enter reports.
          reason=await runSynthetic(scope?{sendBatch,scope,quarantine:()=>{batchOutcomeUnknown=true;},isQuarantined:()=>batchOutcomeUnknown}:{sendBatch})===true&&batches>0&&batches<=batchLimit?'':'synthetic_test_unconfirmed';
        }catch{reason='synthetic_test_unconfirmed';}
      }finally{
        open=false;
        // Every submitted batch settles before touching the synthetic DB.
        await Promise.allSettled([...pending]);
        if(batchOutcomeUnknown&&!reason)reason='synthetic_batch_unconfirmed';
        if(expected){
          try{
            const fresh=await request('GET',path);
            const cleanupGroup=await request('GET','/groups/'+snapshot.live.group);
            if(fresh.status==='available'&&matchesNew(fresh.body?.database,expected)&&cleanupGroup.status==='available'&&
              sameGroup(safeGroup(cleanupGroup.body?.group),snapshot.group)){
              const removed=await request('DELETE',path);
              if(removed.status==='available'&&removed.body?.database===name&&
                (await request('GET',path)).status==='not_found'){
                const remaining=await request('GET','/databases');
                const inventoryAfter=databaseList(remaining.body);
                const after=Array.isArray(inventoryAfter)&&inventoryAfter.length===snapshot.dbs.length?inventoryAfter.map(safeDb):[];
                if(remaining.status==='available'&&after.length===snapshot.dbs.length&&
                  after.every(row=>row&&row.DbId!==expected.DbId&&row.Name!==name&&row.Hostname!==expected.Hostname)&&
                  new Set(after.map(row=>row.Name)).size===after.length&&new Set(after.map(row=>row.DbId)).size===after.length&&
                  new Set(after.map(row=>row.Hostname)).size===after.length&&
                  snapshot.dbs.every(prior=>after.some(row=>fingerprint(row)===fingerprint(prior))))
                  cleanup='verified';
              }
            }else if(fresh.status==='not_found')cleanup='absence_unconfirmed';
          }catch{}
        }
        // Create denial/conflict is not proof that a database is absent or
        // owned by this run. Never attempt cleanup based solely on name.
        report={status:!reason&&cleanup==='verified'?'verified':'blocked',
          reason:cleanup==='verified'?reason||undefined:reason||'cleanup_unconfirmed',cleanup,
          batches,...(candidateConfiguration?{candidateConfiguration}:{}),...(configurationRepair?{configurationRepair}:{}),...(managementEvidence?{managementEvidence}:{}),checkedAt:now(),eligible:false};
      }
    })();
    try{await flight;return status();}finally{flight=null;}
  }
  return {validate,status};
}
function lifecycle(env,options){return buildLifecycle(env,{...options,scopeMode:'legacy'},MAX_BATCHES);}
// Not connected to the live cloud manager. A future explicitly authorized
// v2 proof supplies its exact durable claim; this wrapper only runs the
// fixed combined application+fence test in a newly verified disposable DB.
function lifecycleV2(env,{fetchImpl,now,nonce,claimAttempt,allowV2=false,permitBatch}={}){
  let proof=null;
  const inner=buildLifecycle(env,{fetchImpl,now,nonce,claimAttempt,
    allowCreate:allowV2===true&&typeof claimAttempt==='function'&&typeof permitBatch==='function',
    runSynthetic:async({sendBatch})=>{
      proof=await require('./cloud-turso-fence-smoke').runTursoCombinedSmoke({sendBatch:async batch=>{if(await permitBatch()!==true)throw Error('Synthetic v2 quota reserved');return sendBatch(batch);}});
      return proof.status==='verified'&&proof.eligible===false&&proof.tables===18&&proof.batches===36;
    }},36);
  const joined=result=>result.status==='verified'&&result.cleanup==='verified'&&proof?
    {...result,tables:proof.tables,appBatches:proof.appBatches,fenceBatches:proof.fenceBatches,checks:proof.checks,fencing:proof.fencing,steps:proof.steps,bytes:proof.bytes}:result;
  return {validate:async()=>joined(await inner.validate()),status:()=>joined(inner.status())};
}
// Inactive v3 experiment entry; never imported by live manager. A separately
// authorized durable attempt and caller-side quota reserve are mandatory.
// Configuration-only one-shot. Never mints a token or dispatches a database batch.
function lifecycleConfigurationV3(env,{fetchImpl,now,nonce,claimAttempt,permitMutation,allowConfigurationV3=false}={}){
  return buildLifecycle(env,{fetchImpl,now,nonce,claimAttempt,permitMutation,scopeMode:'configuration',
    allowCreate:allowConfigurationV3===true&&typeof claimAttempt==='function'&&typeof permitMutation==='function',
    runSynthetic:async()=>{throw Error('Configuration-only qualification cannot run SQL');}},0);
}
// One separately authorized size-only request path. No deprecated attachment
// mutation; an explicit false attachment flag is still required to verify
// complete configuration. No candidate token or SQL can run in this mode.
function lifecycleSizeConfigurationV4(env,{fetchImpl,now,nonce,claimAttempt,permitMutation,allowConfigurationV4=false}={}){
  return buildLifecycle(env,{fetchImpl,now,nonce,claimAttempt,permitMutation,scopeMode:'size_configuration',
    allowCreate:allowConfigurationV4===true&&typeof claimAttempt==='function'&&typeof permitMutation==='function',
    runSynthetic:async()=>{throw Error('Size configuration-only qualification cannot run SQL');}},0);
}
function lifecycleV3(env,{fetchImpl,now=Date.now,nonce,claimAttempt,allowV3=false,permitBatch,runSynthetic}={}){
  return buildLifecycle(env,{fetchImpl,now,nonce,claimAttempt,scopeMode:'v3',
    allowCreate:allowV3===true&&typeof claimAttempt==='function'&&typeof permitBatch==='function'&&typeof runSynthetic==='function',
    runSynthetic:async({sendBatch,scope,quarantine,isQuarantined})=>{
      let active=true,busy=false;
      try{return await runSynthetic({scope,quarantine,isQuarantined,sendBatch:async(batch,options)=>{
        const deadlineAt=options?.deadlineAt,at=now(),left=deadlineAt-at;
        if(!active||busy||isQuarantined()||!Number.isSafeInteger(deadlineAt)||!Number.isSafeInteger(left)||left<1||left>10000||deadlineAt>scope.expiresAt)throw Error('Synthetic v3 quota or deadline unconfirmed');
        busy=true;const ctl=new AbortController();let timer;
        const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(Error('Synthetic v3 permit deadline'));},left);});
        try{
          const ok=await Promise.race([Promise.resolve().then(()=>permitBatch(scope,{signal:ctl.signal,deadlineAt})),timeout]);
          const current=now();if(ok!==true||!active||isQuarantined()||current<at||current>=deadlineAt)throw Error('Synthetic v3 quota reserved or closed');
          return await sendBatch(batch,options);
        }finally{clearTimeout(timer);ctl.abort();busy=false;}
      }});}
      finally{active=false;}
    }},MAX_V3_BATCHES);
}
// Partial authenticated management identity only, not transport/scope proof.
// No production caller, default credential, SQL or arbitrary URL.
function tursoNativeResourceDigests(org,database){
  if(!slug(org)||!uuid(database))throw Error('Invalid candidate identity');
  const hash=x=>createHash('sha256').update(x).digest('hex');
  return {accountDigest:hash('ytmr-native-turso-account-v1\0'+org),databaseDigest:hash('ytmr-native-turso-database-v1\0'+org+'\0'+database)};
}
function createTursoNativeMetadataObserver({org,database,excludedDatabases,token,reserve,fetchImpl=globalThis.fetch,now=Date.now}={}){
  if(!database||typeof database!=='object'||Array.isArray(database)||Object.keys(database).length!==4||!['Name','DbId','Hostname','group'].every(k=>Object.hasOwn(database,k))||!safeDb(database)||!slug(org)||
     !Array.isArray(excludedDatabases)||excludedDatabases.length<1||excludedDatabases.length>100||!Array.from({length:excludedDatabases.length},(_,i)=>Object.hasOwn(excludedDatabases,i)&&uuid(excludedDatabases[i])).every(Boolean)||new Set(excludedDatabases).size!==excludedDatabases.length||excludedDatabases.includes(database.DbId)||!secret(token)||/\s/.test(token)||typeof reserve!=='function'||typeof fetchImpl!=='function'||typeof now!=='function')throw Error('Candidate metadata scope unavailable');
  const expected=Object.freeze({...database}),{accountDigest,databaseDigest}=tursoNativeResourceDigests(org,expected.DbId);
  const excluded=Object.freeze(excludedDatabases.map(x=>tursoNativeResourceDigests(org,x).databaseDigest));
  const hash=x=>createHash('sha256').update(x).digest('hex');
  const descriptorFields=['provider','contract','accountDigest','databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'];
  const valid=({provider,candidate,signal}={})=>provider==='Turso'&&candidate?.provider===provider&&candidate.contract==='hrana-v2:pipeline-begin-immediate-v3'&&Object.keys(candidate).length===descriptorFields.length&&descriptorFields.every(k=>Object.hasOwn(candidate,k))&&descriptorFields.slice(2).every(k=>typeof candidate[k]==='string'&&/^[a-f0-9]{64}$/.test(candidate[k]))&&candidate.accountDigest===accountDigest&&candidate.databaseDigest===databaseDigest&&signal instanceof AbortSignal&&!signal.aborted;
  const reserved=new WeakMap(),reserving=new WeakSet(),observing=new WeakSet();
  const descriptorPin=candidate=>JSON.stringify(descriptorFields.map(k=>candidate[k]));
  return Object.freeze({
    async reserve(request){
      if(!valid(request)||reserved.has(request.signal)||reserving.has(request.signal)||observing.has(request.signal))return false;
      const signal=request.signal,pin=descriptorPin(request.candidate);reserving.add(signal);
      try{if(await reserve(request)!==true||!valid(request)||request.signal!==signal||descriptorPin(request.candidate)!==pin)return false;reserved.set(signal,pin);return true;}
      catch{return false;}finally{reserving.delete(signal);}
    },
    async observe(request){
      if(!valid(request))return null;
      const {signal}=request,pin=reserved.get(signal);reserved.delete(signal);
      if(!pin||!Array.isArray(request.excludedLiveResourceDigests)||!excluded.every(x=>request.excludedLiveResourceDigests.includes(x)))return null;
      const candidate=Object.freeze({...request.candidate}),started=now();
      if(!valid({provider:request.provider,candidate,signal})||descriptorPin(candidate)!==pin||!Number.isSafeInteger(started)||started<=0)return null;
      observing.add(signal);try{
        const response=await fetchImpl(ROOT+'/organizations/'+org+'/databases/'+expected.Name,{method:'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(6000)]),headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
        if(response.redirected||!response.ok||signal.aborted)return null;
        const body=await bounded(response),row=safeDb(body?.database),at=now();
        if(!row||fingerprint(row)!==fingerprint(expected)||!Number.isSafeInteger(at)||at<started||signal.aborted)return null;
        return {status:'partial',source:'authenticated_provider_metadata',observedAt:at,descriptor:{...candidate},metadataDigest:hash(JSON.stringify({accountDigest,databaseDigest,identity:fingerprint(row)})),inventoryDigest:hash('unconfirmed-turso-inventory'),nativeBindingVerified:false,principalScopeVerified:false,noUnrelatedAccess:false,freePlanVerified:false};
      }catch{return null;}finally{observing.delete(signal);}
    }
  });
}
module.exports={preflight,preflightV2,lifecycle,lifecycleV2,lifecycleV3,lifecycleConfigurationV3,lifecycleSizeConfigurationV4,references,MAX_BATCHES,MAX_SIZE,tursoNativeResourceDigests,createTursoNativeMetadataObserver};
