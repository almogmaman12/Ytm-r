// Closed account billing observation, derived from existing cloud-usage.js
// D1 UTC GraphQL query and cloud-management.js metadata-only storage parser.
// Actual provider observations, not a linearizable billing counter. No D1 SQL,
// account mutation, generic query, retries or production credential fallback.
import {createHash} from 'node:crypto';
import {checkedRetiredStorageProof,classifyRetiredStorage,retiredStorageQuotaQuality} from './d1-fixed-storage-retirement-proof.mjs';
import {isVerifiedFixedGroupedHostedReview} from './d1-fixed-grouped-hosted-review.mjs';
import {verifyFixedGroupedHostedPlan} from '../cloud-d1-fixed-grouped-hosted-plan.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const tokenOK=x=>typeof x==='string'&&x.length>=20&&x.length<=512&&!/\s/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const keys=['RowsRead','RowsWritten','StorageBytes'],integer=x=>Number.isSafeInteger(x)&&x>=0,ensure=x=>{if(!x)throw Error('Isolated billing observation unconfirmed');};
const limits=Object.freeze({RowsRead:5000000,RowsWritten:100000,StorageBytes:5000000000,perDatabaseStorageBytes:500000000});
const bound=Object.freeze({RowsRead:500000,RowsWritten:5000,StorageBytes:50000000});
const STORAGE_QUERY=' d1StorageAdaptiveGroups(limit:100,filter:{date_geq:$day,date_leq:$day}){dimensions {databaseId} max {databaseSizeBytes}}';
const QUERY='query($account:string!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){d1AnalyticsAdaptiveGroups(limit:100,filter:{date_geq:$day,date_leq:$day}){sum {rowsRead rowsWritten}}}}}';
const QUERY_WITH_STORAGE=QUERY.replace('sum {rowsRead rowsWritten}}','sum {rowsRead rowsWritten}}'+STORAGE_QUERY);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const groupedQuotaReferences=limits;
function checkedInventory(a,q,at){
 const p=q.inventoryProof,expected=[...a.databaseIds,...a.excludedDatabaseIds].sort();
 ensure(p?.version===1&&p.source==='independently_verified_dashboard'&&p.complete===true&&p.soleProvisioningVerified===true&&p.accountDigest===a.accountDigest&&p.inventoryDigest===a.inventoryDigest&&hex(p.inventoryObservationDigest)&&hex(p.storageObservationDigest)&&hex(p.soleProvisioningEvidenceDigest)&&q.inventoryProofDigest===digest(p)&&p.freeDatabaseCountLimit===10&&p.freePerDatabaseBytes===limits.perDatabaseStorageBytes&&p.freeAccountBytes===limits.StorageBytes&&Array.isArray(p.databaseIds)&&p.databaseIds.every(uuid)&&p.databaseIds.length>0&&p.databaseIds.length<10&&new Set(expected).size===expected.length&&same([...p.databaseIds].sort(),expected)&&Array.isArray(p.isolatedStorageUpperBounds)&&p.isolatedStorageUpperBounds.length===3&&new Set(p.isolatedStorageUpperBounds.map(x=>x.databaseId)).size===3&&p.isolatedStorageUpperBounds.every(x=>a.databaseIds.includes(x.databaseId)&&integer(x.upperBytes)&&x.upperBytes>0&&x.upperBytes<=limits.perDatabaseStorageBytes)&&integer(p.observedAt)&&integer(p.expiresAt)&&p.expiresAt<=a.expiresAt&&p.expiresAt>p.observedAt&&p.expiresAt-p.observedAt<=1800000);
 if(at!==undefined)ensure(integer(at)&&p.observedAt<=at&&at-p.observedAt<=1800000&&at+25000<=p.expiresAt);
 return p;
}
export function validateGroupedReserve(a,rawPlan){
 const plan=verifyFixedGroupedHostedPlan(rawPlan),q=a?.quotaPolicy,n=plan.requestReservation;
 ensure((q?.version===2||q?.version===3)&&q.entitlement==='verified_workers_free'&&a.analyticsScope==='Account Analytics Read'&&a.analyticsScopeVerified===true&&q.maxAttempts===n&&q.nativeUnitsPerAttempt===32&&q.quality===(q.version===3?retiredStorageQuotaQuality:'official_billing_and_inventory_upper_bounds')&&!Object.hasOwn(a,'metadataScope')&&!Object.hasOwn(a,'metadataScopeVerified')&&q.costBoundVerified===true&&hex(q.costEvidenceDigest));
 const inventory=checkedInventory(a,q);if(q.version===3)checkedRetiredStorageProof(a,q,inventory);
 ensure(keys.every(k=>integer(q.perAttempt?.[k])&&q.perAttempt[k]>0&&q.perAttempt[k]<=bound[k]&&integer(q.setupAndActivationReserve?.[k])&&q.setupAndActivationReserve[k]>0&&q.setupAndActivationReserve[k]<=bound[k]&&Number.isSafeInteger(q.setupAndActivationReserve[k]+(n+2)*q.perAttempt[k])));
 // No under-budget execution even when first phase fits: reserve all fixed
 // requests and two further attempts worth of margin before any upload.
 ensure(q.setupAndActivationReserve.RowsRead+(n+2)*q.perAttempt.RowsRead<=limits.RowsRead&&q.setupAndActivationReserve.RowsWritten+(n+2)*q.perAttempt.RowsWritten<=limits.RowsWritten&&q.setupAndActivationReserve.StorageBytes+(n+2)*q.perAttempt.StorageBytes<=limits.perDatabaseStorageBytes);
 return q;
}
async function bounded(r){
 ensure(r?.ok&&!r.redirected&&r.body);const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;ensure(n<=262144);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw Error('Isolated billing observation unconfirmed');}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function observeGroupedQuota({approval,plan:rawPlan,analyticsToken,metadataToken,ordinal,retainedUnknownFloor=0,fetchImpl,now=Date.now}={},upload=false){
 ensure(isVerifiedFixedGroupedHostedReview(approval));
 const a=approval,plan=verifyFixedGroupedHostedPlan(rawPlan),q=validateGroupedReserve(a,plan),start=now();
 const segment=plan.segments.find(x=>a.githubAction==='segment-'+x.index);
 ensure(a.planDigest===plan.planDigest&&a.sourceProofDigest===plan.pin.sourceProofDigest&&a.claimDigest===plan.pin.claimDigest&&a.namespace===plan.pin.namespace&&a.generation===plan.pin.generation&&!metadataToken&&integer(retainedUnknownFloor)&&retainedUnknownFloor<10&&(q.version===3||retainedUnknownFloor===0)&&integer(start)&&(upload||start>=plan.pin.startAt)&&start+25000<=a.expiresAt&&tokenOK(analyticsToken)&&/^[a-f0-9]{32}$/.test(a.account)&&typeof fetchImpl==='function'&&Number.isInteger(ordinal)&&ordinal>=0&&ordinal<plan.requestReservation&&(upload?a.githubAction==='upload'&&ordinal===0:segment?.ordinals.includes(ordinal)));
 const inventory=checkedInventory(a,q,start);if(q.version===3)checkedRetiredStorageProof(a,q,inventory,start);
 const date=new Date(start).toISOString().slice(0,10),resetAt=Date.parse(date+'T00:00:00Z')+86400000;
 ensure(resetAt-start>=60000&&plan.pin.endAt+25000<resetAt);
 const gql=await bounded(await fetchImpl('https://api.cloudflare.com/client/v4/graphql',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+analyticsToken,'Content-Type':'application/json'},body:JSON.stringify({query:QUERY_WITH_STORAGE,variables:{account:a.account,day:date}}),signal:AbortSignal.timeout(7000)}));
 const afterRows=now(),accounts=gql?.data?.viewer?.accounts,rows=accounts?.[0]?.d1AnalyticsAdaptiveGroups;
 ensure(integer(afterRows)&&afterRows>=start&&afterRows<resetAt&&(!gql.errors||Array.isArray(gql.errors)&&gql.errors.length===0)&&Array.isArray(accounts)&&accounts.length===1&&Array.isArray(rows)&&rows.length>0&&rows.length<100&&rows.every(x=>integer(x?.sum?.rowsRead)&&integer(x?.sum?.rowsWritten)));
 const used={RowsRead:rows.reduce((n,r)=>n+r.sum.rowsRead,0),RowsWritten:rows.reduce((n,r)=>n+r.sum.rowsWritten,0)};
 let end,biggest,storageUpperBound=null,storageObservations=null,missingStorageIds=null,accountStorageCharged,source;
 {
  end=now();checkedInventory(a,q,end);ensure(integer(end)&&end>=afterRows&&end-start<=60000&&end+25000<=a.expiresAt&&end+25000<resetAt);
  const samples=accounts[0].d1StorageAdaptiveGroups,expected=inventory.databaseIds;
  let retirement=null;
  if(q.version===3)retirement=classifyRetiredStorage({approval:a,quota:q,inventory,at:end,samples,limits});
  else ensure(Array.isArray(samples)&&samples.length<100&&samples.every(x=>expected.includes(x?.dimensions?.databaseId)&&integer(x?.max?.databaseSizeBytes)&&x.max.databaseSizeBytes<=limits.perDatabaseStorageBytes)&&new Set(samples.map(x=>x.dimensions.databaseId)).size===samples.length);
  const observed=retirement?.observed??new Map(samples.map(x=>[x.dimensions.databaseId,x.max.databaseSizeBytes]));
  missingStorageIds=expected.filter(x=>!observed.has(x));
  storageObservations=Object.fromEntries(expected.map(x=>[x,observed.has(x)?observed.get(x):null]));
  // All existing DBs could reach the independently verified Free per-DB
  // cap. Never sum incomplete adaptive groups as actual account storage.
  // External data growth within these existing DBs cannot exceed the cap;
  // independently verified sole provisioning is the necessary premise.
  if(retirement){
   // Keep the maximum conservative unknown charge observed in the immutable
   // chain. A temporarily omitted analytics group never releases capacity.
   const r=retirement.retirementEvidence;
   const retained=Math.max(retainedUnknownFloor,r.unknownCandidateFloor+r.unknownSampleCount);
   const possible=expected.length+retained;
   ensure(possible<inventory.freeDatabaseCountLimit);
   retirement.accountStorageCharged=possible*limits.perDatabaseStorageBytes;
   retirement.retirementEvidence={...r,possibleActiveCount:possible,retainedUnknownFloor:retained};
  }
  accountStorageCharged=retirement?.accountStorageCharged??expected.length*limits.perDatabaseStorageBytes;
  biggest=Math.max(...inventory.isolatedStorageUpperBounds.map(x=>Math.max(x.upperBytes,observed.get(x.databaseId)??x.upperBytes)));
  storageUpperBound={accountBytes:accountStorageCharged,largestIsolatedInitialOrObservedBytes:biggest,accountInventoryCount:expected.length,missingStorageSampleCount:missingStorageIds.length,inventoryProofDigest:q.inventoryProofDigest,assumesNoNewProvisioning:true,...(retirement?retirement.retirementEvidence:{})};
  source=q.version===3?'Cloudflare D1 billing GraphQL + reviewed current and retired inventory upper bounds':'Cloudflare D1 billing GraphQL + reviewed dashboard inventory upper bounds';
 }
 ensure(integer(used.RowsRead)&&integer(used.RowsWritten)&&integer(accountStorageCharged)&&integer(biggest));
 // Subtract all independently reviewed prior setup/activation and attempt
 // reserves even if provider analytics already counted them. Conservatively
 // double-counting own costs handles lag, never fabricate an unreported zero.
 const prior=Object.fromEntries(keys.map(k=>[k,q.setupAndActivationReserve[k]+ordinal*q.perAttempt[k]]));
 const remaining=Object.fromEntries(keys.map(k=>[k,limits[k]-(k==='StorageBytes'?accountStorageCharged:used[k])-prior[k]]));
 remaining.StorageBytes=Math.min(remaining.StorageBytes,limits.perDatabaseStorageBytes-biggest-prior.StorageBytes);
 ensure(keys.every(k=>integer(remaining[k])&&remaining[k]>=Math.max(10,plan.requestReservation-ordinal+2)*q.perAttempt[k]));
 const receipt={version:q.version,actualProviderMetrics:true,quality:q.quality,source,accountDigest:a.accountDigest,artifactDigest:a.artifactDigest,databaseIds:a.databaseIds,ordinal,observedAt:start,receivedAt:end,resetAt,expiresAt:Math.min(a.expiresAt,start+60000,resetAt,inventory?.expiresAt??Infinity,q.version===3?q.retiredInventoryProof.expiresAt:Infinity),limits,used,...(inventory?{storageUpperBound,storageObservations,missingStorageIds}:{}),priorReserve:prior,remaining,reserved:q.perAttempt,maxWorkerRequests:1,maxNativeBatches:32,fullPlanRequests:plan.requestReservation,remainingPlanRequests:plan.requestReservation-ordinal,requiredReserveAttempts:Math.max(10,plan.requestReservation-ordinal+2),providerUsageMayLag:true,productionEligible:false};
 return Object.freeze({...receipt,quotaDigest:digest(receipt)});
}

export function observeGroupedSegmentQuota(args){return observeGroupedQuota(args,false);}
export function observeGroupedScopeUploadQuota(args){return observeGroupedQuota({...args,ordinal:0},true);}
