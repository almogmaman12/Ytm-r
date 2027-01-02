'use strict';
// Dormant, diagnostic-only metadata collector for the separately authorized
// Turso v6 two-blank-database Reader. No token issuance, provider mutation,
// SQL, eligibility grant, arbitrary URL, periodic timer, or background wake.
const {createHash,randomBytes}=require('node:crypto');
const ORG='almogmaman12',ROOT='https://api.turso.tech/v1/organizations/'+ORG;
const NAMES=Object.freeze(['ytmr-scope-a-270102','ytmr-scope-b-270102']);
const PHASES=Object.freeze(['before','middle','after','prior','final','cleanup']);
const PLAN_KEYS=Object.freeze({databases:'databases',storage_bytes:'storage',rows_read:'rowsRead',rows_written:'rowsWritten',bytes_synced:'bytesSynced'});
const REFERENCE=Object.freeze({databases:100,storage_bytes:5000000000,rows_read:500000000,rows_written:10000000,bytes_synced:3000000000});
const STORAGE_RESERVE=64*1024*1024,READ_RESERVE=4096,MAX_BODY=1024*1024,MAX_MS=15000;
const H=x=>createHash('sha256').update(x).digest('hex');
const natural=x=>Number.isSafeInteger(x)&&x>=0,positive=x=>natural(x)&&x>0;
const plain=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const slug=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,99}$/.test(x);
const host=x=>typeof x==='string'&&x.length<=253&&x.endsWith('.turso.io')&&x.slice(0,-9).split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const must=(x,code='metadata_unconfirmed')=>{if(x!==true)throw Object.assign(Error('Turso owner metadata unconfirmed'),{fixedCode:code});};
const zero=x=>x===0||typeof x==='string'&&/^0(?:\.0+)?$/.test(x);
const knownAbsent=x=>x===undefined||x===null||x==='';
function timeline(a,b){return [a,b].every(v=>knownAbsent(v)||v==='monthly'||v==='yearly')&&(knownAbsent(a)||knownAbsent(b)||a===b);}
function liveHost(raw){
 if(typeof raw!=='string'||raw.length>4096||!/^(?:https|libsql):\/\/[A-Za-z0-9.-]+(?::443)?\/?$/i.test(raw))return null;
 try{const h=new URL(raw.replace(/^libsql:/i,'https:')).hostname;return host(h)?h:null;}catch{return null;}
}
function db(row){
 must(plain(row)&&slug(row.Name)&&uuid(row.DbId)&&host(row.Hostname)&&row.group==='default','inventory_shape');
 return {name:row.Name,id:row.DbId,host:row.Hostname,group:row.group};
}
function group(row){
 must(plain(row)&&row.name==='default'&&uuid(row.uuid)&&Array.isArray(row.locations)&&row.locations.length===1&&slug(row.locations[0]),'group_shape');
 return {name:row.name,uuid:row.uuid,locations:[...row.locations]};
}
function identity(accountUuid,groupUuid,d){
 return {idDigest:H(d.id),hostDigest:H(d.host),resourceDigest:H(JSON.stringify(['ytmr-turso-db-identity-v6',accountUuid,d.id,d.host,d.name,groupUuid])),groupDigest:H(groupUuid)};
}
async function readBody(r){
 const reader=r.body?.getReader?.();must(!!reader,'response_shape');
 let n=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=MAX_BODY,'response_limit');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 must(plain(body),'response_shape');return body;
}
function createOwnerTursoMetadataCollector({env=process.env,clock=Date.now,elapsed=()=>performance.now(),fetchImpl=globalThis.fetch,allowRunnerPrior=false}={}){
 // Capture the exact source gate once. No caller-supplied credential or slug.
 const enabled=env.YTMR_TURSO_V6_METADATA_OWNER_READ==='1',org=enabled?env.TURSO_ORG_SLUG:null,token=enabled?env.TURSO_API_TOKEN:null;
 const productionHost=enabled?liveHost(env.TURSO_DATABASE_URL):null;
 const configured=enabled&&org===ORG&&typeof token==='string'&&token.length>0&&token.length<=8192&&!/\s/.test(token)&&!!productionHost;
 const attempted=new Set();let failed=false,flight=false,lastWall=null,prior=null;
 const deny=reason=>Object.freeze({status:'blocked',reason,providerPermit:false,qualification:false});
 // The caller's live owner gate is mandatory and must be rechecked throughout
 // the bounded GET sequence and immediately before returning a private receipt.
 async function observe({phase,stillOwner}={}){
  const authorized=()=>{try{return typeof stillOwner==='function'&&stillOwner()===true;}catch{return false;}};
  if(!configured)return deny('not_enabled_or_configured');
  if(!authorized())return deny('owner_required');
  if(failed||flight||phase==='prior'&&!(allowRunnerPrior===true&&env.YTMR_TURSO_V6_METADATA_RUNNER_FINAL_READ==='1')||!PHASES.includes(phase)||attempted.has(phase)||prior&&PHASES.indexOf(phase)<=PHASES.indexOf(prior.phase))return deny('phase_unavailable');
  // One attempt per phase per process, no retry on unknown outcome.
  // A deploy can replace the process; exact cross-process phase chronology,
  // identity preservation and no-replay still require v6 signed evidence. No state
  // mutation beyond this local diagnostic attempt counter. v6's signed-main
  // spent claim remains mandatory for any eventual hosted data-plane request.
  attempted.add(phase);flight=true;let calls=0;
  try{
   const start=clock(),mono=elapsed();must(positive(start)&&Number.isFinite(mono)&&(lastWall===null||start>=lastWall),'clock_invalid');
   let high=start,highMono=mono;
   const check=()=>{const t=clock(),m=elapsed();must(authorized()&&positive(t)&&t>=high&&Number.isFinite(m)&&m>=highMono&&m-mono<MAX_MS&&t-start<MAX_MS,'owner_or_deadline');high=t;highMono=m;return t;};
   const fixed=new Set(['','/plans','/subscription','/groups','/groups/default','/databases','/usage',...NAMES.map(n=>'/databases/'+n)]);
   const seen=new Set();
   async function get(path,allowAbsent=false){
    check();must(fixed.has(path)&&!seen.has(path)&&calls<9,'request_budget');seen.add(path);calls++;
    const url=ROOT+path;
    const r=await fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000),headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
    check();must(r?.redirected===false&&r.url===url,'response_origin');
    if(r.status===404&&allowAbsent){await r.body?.cancel();return null;}
    if(r.status!==200){await r.body?.cancel();must(false,[401,403].includes(r.status)?'metadata_denied':'metadata_http_unconfirmed');}
    const body=await readBody(r);check();return body;
   }
   // Abort sibling consideration on failure only after all currently in-flight
   // bounded GETs settle; do not launch any new request after a failed phase.
   const settled=await Promise.allSettled([get(''),get('/plans'),get('/subscription'),get('/groups'),get('/groups/default'),get('/databases'),get('/usage')]);
   for(const x of settled)if(x.status!=='fulfilled')throw x.reason;
   const [o,p,s,gs,g,l,u]=settled.map(x=>x.value);
   const account=o.organization,subscription=s.subscription;
   must(plain(account)&&account.slug===ORG&&['free','starter'].includes(account.plan_id)&&account.overages===false&&account.blocked_reads===false&&account.blocked_writes===false&&account.platform==='','organization_unconfirmed');
   must(plain(subscription)&&subscription.plan===account.plan_id&&subscription.overages===false&&timeline(account.plan_timeline,subscription.timeline),'subscription_unconfirmed');
   must(Array.isArray(p.plans)&&p.plans.length<=100,'plan_shape');
   const matching=p.plans.filter(x=>x?.name===account.plan_id);
   must(matching.length===1,'plan_unconfirmed');const plan=matching[0];
   must(zero(plan.price)&&Array.isArray(plan.prices)&&plan.prices.length<=24&&plan.prices.every(x=>zero(x?.value))&&plain(plan.quotas),'plan_unconfirmed');
   const limits={};for(const [k,label] of Object.entries(PLAN_KEYS)){must(positive(plan.quotas[label]),'plan_quota_unconfirmed');limits[k]=plan.quotas[label];}
   must(positive(plan.quotas.groups)&&positive(plan.quotas.locations),'plan_quota_unconfirmed');
   must(exact(gs,['groups'])&&Array.isArray(gs.groups)&&gs.groups.length===1&&exact(g,['group']),'group_inventory_unconfirmed');
   const existing=group(gs.groups[0]),detail=group(g.group);
   must(equal(existing,detail),'group_inventory_unconfirmed');
   must(exact(l,['databases'])&&Array.isArray(l.databases)&&l.databases.length>=1&&l.databases.length<=100,'inventory_shape');
   const rows=l.databases.map(db);
   must(['name','id','host'].every(k=>new Set(rows.map(x=>x[k])).size===rows.length),'inventory_shape');
   must(rows.filter(x=>x.host===productionHost).length===1&&rows.every(x=>!NAMES.includes(x.name)||x.host!==productionHost),'production_scope');
   const usageAccount=u.organization,usageRaw=usageAccount?.usage,rollup=usageAccount?.databases;
   must(uuid(usageAccount?.uuid)&&plain(usageRaw)&&Array.isArray(rollup)&&rollup.length===rows.length&&rollup.every(x=>uuid(x?.uuid))&&new Set(rollup.map(x=>x.uuid)).size===rows.length&&rows.every(x=>rollup.some(y=>y.uuid===x.id)),'usage_inventory_unconfirmed');
   const accountUuid=usageAccount.uuid,groupUuid=existing.uuid,usage={};
   for(const k of Object.keys(PLAN_KEYS)){must(natural(usageRaw[k]),'usage_unconfirmed');usage[k]=usageRaw[k];}
   must(usage.databases===rows.length&&natural(usageRaw.groups)&&natural(usageRaw.locations)&&usageRaw.groups<=plan.quotas.groups&&usageRaw.locations<=plan.quotas.locations&&
    (usageRaw.groups===0||usageRaw.groups>=1)&&(usageRaw.locations===0||usageRaw.locations>=1),'usage_inventory_unconfirmed');
   const count=phase==='before'||phase==='cleanup'?0:phase==='middle'?1:2;
   const candidates=rows.filter(d=>NAMES.includes(d.name));
   must(candidates.length===count&&NAMES.slice(0,count).every(n=>candidates.some(d=>d.name===n)),'candidate_phase_unconfirmed');
   for(const k of Object.keys(PLAN_KEYS)){
    const reserve=k==='databases'?2-count:k==='storage_bytes'?STORAGE_RESERVE:k==='rows_read'?READ_RESERVE:0;
    must(usage[k]+reserve<Math.min(REFERENCE[k],limits[k])*.8,'quota_reserved');
   }
   // Exact candidate readbacks only, never GET arbitrary DB names or any real
   // database configuration. The complete inventory proves production identity.
   const checked=await Promise.allSettled(NAMES.map(n=>get('/databases/'+n,true)));
   for(const x of checked)if(x.status!=='fulfilled')throw x.reason;
   const candidateObservations=[];
   for(let i=0;i<NAMES.length;i++){
    const record=checked[i].value;
    if(i>=count){must(record===null,'candidate_absence_unconfirmed');continue;}
    must(exact(record,['database']),'candidate_readback_unconfirmed');
    const raw=record.database,expected=candidates.find(x=>x.name===NAMES[i]),actual=db(raw);
    must(equal(actual,expected)&&(raw.parent===undefined||raw.parent===null)&&raw.delete_protection===false&&raw.block_reads===false&&raw.block_writes===false,'candidate_readback_unconfirmed');
    candidateObservations.push({role:['A','B'][i],name:actual.name,id:actual.id,host:actual.host,groupUuid});
   }
   const allInventory=rows.map(d=>identity(accountUuid,groupUuid,d)).sort((a,b)=>a.resourceDigest.localeCompare(b.resourceDigest));
   const originalInventory=rows.filter(d=>!NAMES.includes(d.name)).map(d=>identity(accountUuid,groupUuid,d)).sort((a,b)=>a.resourceDigest.localeCompare(b.resourceDigest));
   if(prior)must(prior.accountUuid===accountUuid&&prior.groupUuid===groupUuid&&equal(prior.groupLocations,existing.locations)&&equal(prior.originalInventory,originalInventory)&&
      (phase==='cleanup'||prior.candidates.every(d=>candidateObservations.some(x=>equal(d,x)))),'inventory_changed');
   const completedAt=check(),observedAt=start,receiptNonce=randomBytes(16).toString('hex');
   const receipt=(kind,facts)=>H(JSON.stringify(['ytmr-turso-authenticated-owner-metadata-v6',kind,phase,observedAt,completedAt,receiptNonce,facts]));
   const quota={accountUuid,source:'authenticated_provider_account',limitSource:'authenticated_provider_plan',observedAt,
    plan:account.plan_id,catalogZeroPrice:true,organizationOverages:false,subscriptionOverages:false,inventoryComplete:true,usage,limits,
    receiptDigest:receipt('quota',{accountUuid,usage,limits,plan:account.plan_id,organizationOverages:false,subscriptionOverages:false,groupLimit:plan.quotas.groups,locationLimit:plan.quotas.locations,billingGroupCount:usageRaw.groups,billingLocationCount:usageRaw.locations}),
    groupCount:1,locationCount:1,groupLimit:plan.quotas.groups,locationLimit:plan.quotas.locations};
   const result={status:'metadata_verified',version:1,kind:'ytmr-turso-owner-metadata-observation-v6',phase,observedAt,completedAt,accountUuid,groupUuid,groupLocations:existing.locations,
    inventory:allInventory,quota,candidates:candidateObservations.map(d=>({...d,observationReceiptDigest:receipt('candidate',d)})),
    inventoryReceiptDigest:receipt('inventory',allInventory),groupReceiptDigest:receipt('group',existing),billingInfrastructure:{groups:usageRaw.groups,locations:usageRaw.locations},
    calls,providerPermit:false,qualification:false};
   // Store only the hashed baseline and disposable identity; never actual
   // production DB name, host, API token, raw response, or user data.
   check();lastWall=observedAt;
   prior={phase,accountUuid,groupUuid,groupLocations:existing.locations,originalInventory,candidates:candidateObservations};
   return Object.freeze(result);
  }catch(e){failed=true;return deny(['metadata_unconfirmed','inventory_shape','group_shape','response_shape','response_limit','clock_invalid','owner_or_deadline','request_budget','response_origin','metadata_denied','metadata_http_unconfirmed','organization_unconfirmed','subscription_unconfirmed','plan_shape','plan_unconfirmed','plan_quota_unconfirmed','group_inventory_unconfirmed','production_scope','usage_inventory_unconfirmed','usage_unconfirmed','candidate_phase_unconfirmed','quota_reserved','candidate_absence_unconfirmed','candidate_readback_unconfirmed','inventory_changed'].includes(e?.fixedCode)?e.fixedCode:'metadata_unconfirmed');}
  finally{flight=false;}
 }
 return Object.freeze({observe});
}
module.exports={createOwnerTursoMetadataCollector};
