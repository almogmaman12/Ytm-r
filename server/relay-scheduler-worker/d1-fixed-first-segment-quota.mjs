// Closed account billing observation, derived from existing cloud-usage.js
// D1 UTC GraphQL query and cloud-management.js metadata-only storage parser.
// Actual provider observations, not a linearizable billing counter. No D1 SQL,
// account mutation, generic query, retries or production credential fallback.
import {createHash} from 'node:crypto';
import {isVerifiedFixedFirstSegmentReview,isVerifiedFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const tokenOK=x=>typeof x==='string'&&x.length>=20&&x.length<=512&&!/\s/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const keys=['RowsRead','RowsWritten','StorageBytes'],integer=x=>Number.isSafeInteger(x)&&x>=0,ensure=x=>{if(!x)throw Error('Isolated billing observation unconfirmed');};
const limits=Object.freeze({RowsRead:5000000,RowsWritten:100000,StorageBytes:5000000000,perDatabaseStorageBytes:500000000});
const bound=Object.freeze({RowsRead:500000,RowsWritten:5000,StorageBytes:50000000});
const QUERY='query($account:string!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){d1AnalyticsAdaptiveGroups(limit:100,filter:{date_geq:$day,date_leq:$day}){sum {rowsRead rowsWritten}}}}}';
export const fixedSegmentQuotaReferences=limits;
export function validateSegmentReserve(a){
 ensure(a?.quotaPolicy?.version===1&&a.quotaPolicy.entitlement==='verified_workers_free'&&a.quotaPolicy.quality==='official_billing_observations_with_margin'&&a.analyticsScope==='Account Analytics Read'&&a.metadataScope==='D1 Metadata Read'&&a.analyticsScopeVerified===true&&a.metadataScopeVerified===true&&a.quotaPolicy.maxAttempts===8&&a.quotaPolicy.nativeUnitsPerAttempt===32);
 const q=a.quotaPolicy;
 ensure(keys.every(k=>integer(q.perAttempt?.[k])&&q.perAttempt[k]>0&&q.perAttempt[k]<=bound[k]&&integer(q.setupAndActivationReserve?.[k])&&q.setupAndActivationReserve[k]>0&&q.setupAndActivationReserve[k]<=bound[k]&&Number.isSafeInteger(q.setupAndActivationReserve[k]+8*q.perAttempt[k])));
 return q;
}
async function bounded(r){
 ensure(r?.ok&&!r.redirected&&r.body);const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;ensure(n<=262144);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw Error('Isolated billing observation unconfirmed');}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function observeFixedQuota({approval,analyticsToken,metadataToken,ordinal,fetchImpl,now=Date.now}={},upload=false){
 ensure(upload?isVerifiedFixedFirstScopeReview(approval)&&approval.githubAction==='upload':isVerifiedFixedFirstSegmentReview(approval));
 const a=approval,q=validateSegmentReserve(a),start=now();
 ensure(integer(start)&&(upload||start>=a.startAt)&&start+25000<=a.expiresAt&&tokenOK(analyticsToken)&&tokenOK(metadataToken)&&analyticsToken!==metadataToken&&/^[a-f0-9]{32}$/.test(a.account)&&typeof fetchImpl==='function'&&Number.isInteger(ordinal)&&ordinal>=0&&ordinal<=7&&(upload?ordinal===0:((a.segment==='before-activation'&&ordinal<=2)||(a.segment==='after-activation'&&ordinal>=3))));
 const date=new Date(start).toISOString().slice(0,10),resetAt=Date.parse(date+'T00:00:00Z')+86400000;
 ensure(resetAt-start>=60000);
 const gql=await bounded(await fetchImpl('https://api.cloudflare.com/client/v4/graphql',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+analyticsToken,'Content-Type':'application/json'},body:JSON.stringify({query:QUERY,variables:{account:a.account,day:date}}),signal:AbortSignal.timeout(7000)}));
 const afterRows=now(),accounts=gql?.data?.viewer?.accounts,rows=accounts?.[0]?.d1AnalyticsAdaptiveGroups;
 ensure(integer(afterRows)&&afterRows>=start&&afterRows<resetAt&&(!gql.errors||Array.isArray(gql.errors)&&gql.errors.length===0)&&Array.isArray(accounts)&&accounts.length===1&&Array.isArray(rows)&&rows.length>0&&rows.length<100&&rows.every(x=>integer(x?.sum?.rowsRead)&&integer(x?.sum?.rowsWritten)));
 const used={RowsRead:rows.reduce((n,r)=>n+r.sum.rowsRead,0),RowsWritten:rows.reduce((n,r)=>n+r.sum.rowsWritten,0)};
 const meta=await bounded(await fetchImpl('https://api.cloudflare.com/client/v4/accounts/'+a.account+'/d1/database?page=1&per_page=100&fields=uuid,file_size',{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+metadataToken,Accept:'application/json'},signal:AbortSignal.timeout(7000)}));
 const end=now(),list=meta?.result,page=meta?.result_info;
 ensure(integer(end)&&end>=afterRows&&end-start<=60000&&end+25000<=a.expiresAt&&end+25000<resetAt&&meta.success===true&&Array.isArray(meta.errors)&&meta.errors.length===0&&Array.isArray(list)&&list.length>0&&list.length<=100&&page?.page===1&&page.count===list.length&&page.total_count===list.length&&integer(page.per_page)&&page.per_page>=list.length&&page.per_page<=100&&list.every(r=>uuid(r.uuid)&&integer(r.file_size)));
 const ids=list.map(r=>r.uuid),expected=[...a.databaseIds,...a.excludedDatabaseIds].sort();
 ensure(new Set(ids).size===ids.length&&new Set(expected).size===expected.length&&JSON.stringify([...ids].sort())===JSON.stringify(expected));
 used.StorageBytes=list.reduce((n,r)=>n+r.file_size,0);
 const biggest=Math.max(...list.filter(r=>a.databaseIds.includes(r.uuid)).map(r=>r.file_size));ensure(keys.every(k=>integer(used[k]))&&integer(biggest));
 // Subtract all independently reviewed prior setup/activation and attempt
 // reserves even if provider analytics already counted them. Conservatively
 // double-counting own costs handles lag, never fabricate an unreported zero.
 const prior=Object.fromEntries(keys.map(k=>[k,q.setupAndActivationReserve[k]+ordinal*q.perAttempt[k]]));
 const remaining=Object.fromEntries(keys.map(k=>[k,limits[k]-used[k]-prior[k]]));
 remaining.StorageBytes=Math.min(remaining.StorageBytes,limits.perDatabaseStorageBytes-biggest-prior.StorageBytes);
 ensure(keys.every(k=>integer(remaining[k])&&remaining[k]>=10*q.perAttempt[k]));
 const receipt={version:1,actualProviderMetrics:true,quality:q.quality,source:'Cloudflare D1 billing GraphQL and metadata inventory',accountDigest:a.accountDigest,artifactDigest:a.artifactDigest,databaseIds:a.databaseIds,ordinal,observedAt:start,receivedAt:end,resetAt,expiresAt:Math.min(a.expiresAt,start+60000,resetAt),limits,used,priorReserve:prior,remaining,reserved:q.perAttempt,maxWorkerRequests:1,maxNativeBatches:32,providerUsageMayLag:true,productionEligible:false};
 return Object.freeze({...receipt,quotaDigest:digest(receipt)});
}

export function observeFixedSegmentQuota(args){return observeFixedQuota(args,false);}
export function observeFixedScopeUploadQuota(args){return observeFixedQuota({...args,ordinal:0},true);}
