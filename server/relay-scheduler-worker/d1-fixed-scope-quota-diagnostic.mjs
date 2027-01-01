// Independently reviewed read-only diagnostic of the EXACT existing analytics
// query. No Worker access, metadata token, SQL, quotas granted or mutation.
// Never return IDs, response values, upstream error text, headers or token.
import {createHash} from 'node:crypto';
import {isVerifiedFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
import {fixedScopeQuotaDiagnosticQuery} from './d1-fixed-first-segment-quota.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const must=x=>{if(!x)throw Error('Read-only quota diagnostic unconfirmed');};
const type=x=>x===undefined?'missing':x===null?'null':Array.isArray(x)?'array':['object','number','boolean','string'].includes(typeof x)?typeof x:'other';
const unique=a=>Array.isArray(a)&&a.every(uuid)&&new Set(a).size===a.length;
const sameSet=(a,b)=>unique(a)&&unique(b)&&a.length===b.length&&[...a].sort().join(',')===[...b].sort().join(',');
function category(e){
 const s=[e?.message,e?.extensions?.code,e?.code].filter(v=>typeof v==='string').join(' ').slice(0,1024);
 return /authenticat|unauthenticat|invalid.token/i.test(s)?'authentication':/permission|forbidden|authoriz|access.denied/i.test(s)?'authorization':/rate.limit|throttl|quota/i.test(s)?'rate_or_quota':/cannot.query|unknown.field|validation|syntax|argument|variable|not.exist/i.test(s)?'schema_or_query':/internal|timeout|unavailable/i.test(s)?'provider_failure':'other';
}
async function body(res){
 const reader=res?.body?.getReader();must(!!reader);const chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;must(n<=262144);chunks.push(Buffer.from(value));}}
 catch{await reader.cancel().catch(()=>{});throw Error('Bounded diagnostic response unconfirmed');}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function diagnoseFixedScopeQuota({approval,analyticsToken,fetchImpl,now=Date.now}={}){
 must(isVerifiedFixedFirstScopeReview(approval)&&approval.githubAction==='diagnose-quota'&&approval.diagnosticOnly===true&&approval.analyticsScope==='Account Analytics Read'&&approval.analyticsScopeVerified===true);
 const a=approval,p=a.quotaDiagnostic,start=now(),expected=[...a.databaseIds,...a.excludedDatabaseIds];
 must(a.isolatedOnly===true&&a.freeOnly===true&&a.noRoutesOrTriggersVerified===true&&a.soleWriterVerified===true&&typeof a.account==='string'&&/^[a-f0-9]{32}$/.test(a.account)&&a.accountDigest===hash(a.account)&&unique(a.databaseIds)&&a.databaseIds.length===3&&unique(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length===2&&unique(expected)&&hex(a.inventoryDigest)&&p?.version===1&&p.completeInventoryVerified===true&&p.deletedInventoryVerified===true&&p.accountDigest===a.accountDigest&&p.inventoryDigest===a.inventoryDigest&&hex(p.inventoryEvidenceDigest)&&hex(p.deletedEvidenceDigest)&&sameSet(p.currentDatabaseIds,expected)&&unique(p.verifiedDeletedDatabaseIds)&&p.verifiedDeletedDatabaseIds.length===3&&p.verifiedDeletedDatabaseIds.every(x=>!expected.includes(x))&&hex(a.quotaDiagnosticDigest)&&a.quotaDiagnosticDigest===digest(p)&&int(start)&&int(p.observedAt)&&int(p.expiresAt)&&p.observedAt<=start&&start<Math.min(p.expiresAt,a.expiresAt)&&p.expiresAt<=a.expiresAt&&p.expiresAt-p.observedAt<=1800000);
 must(typeof analyticsToken==='string'&&analyticsToken.length>=20&&analyticsToken.length<=512&&!/\s/.test(analyticsToken)&&typeof fetchImpl==='function');
 const date=new Date(start).toISOString().slice(0,10);must(new Date(p.observedAt).toISOString().slice(0,10)===date);const r={version:1,diagnosticOnly:true,productionEligible:false,quotaAuthorized:false,providerAccess:'account_analytics_read_only',queryMatchesExisting:true,checks:{}};
 const finish=()=>{const at=now();return {...r,observedAt:at,observationCompletedWithinReview:int(at)&&at>=start&&at<Math.min(p.expiresAt,a.expiresAt)&&new Date(at).toISOString().slice(0,10)===date};};
 let response;try{response=await fetchImpl('https://api.cloudflare.com/client/v4/graphql',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+analyticsToken,'Content-Type':'application/json'},body:JSON.stringify({query:fixedScopeQuotaDiagnosticQuery,variables:{account:a.account,day:date}}),signal:AbortSignal.timeout(7000)});}catch{r.checks.transport='unconfirmed';return finish();}
 r.checks.http={status:Number.isInteger(response?.status)&&response.status>=100&&response.status<=599?response.status:null,ok:response?.ok===true,redirected:response?.redirected===true};
 if(!response||response.redirected)return finish();
 let j;try{j=await body(response);}catch{r.checks.response='invalid_or_too_large';return finish();}
 r.checks.graphql={errorsType:type(j?.errors),errorCount:Array.isArray(j?.errors)?j.errors.length:null,errorCategories:Array.isArray(j?.errors)?[...new Set(j.errors.slice(0,128).map(category))].sort():[],dataType:type(j?.data)};
 const accounts=j?.data?.viewer?.accounts;
 r.checks.accounts={type:type(accounts),count:Array.isArray(accounts)?accounts.length:null,exactOne:Array.isArray(accounts)&&accounts.length===1};
 if(!r.checks.accounts.exactOne)return finish();
 const rows=accounts[0]?.d1AnalyticsAdaptiveGroups,storage=accounts[0]?.d1StorageAdaptiveGroups;
 r.checks.rows={type:type(rows),count:Array.isArray(rows)?rows.length:null,allNonnegativeSafeIntegers:Array.isArray(rows)&&rows.every(x=>int(x?.sum?.rowsRead)&&int(x?.sum?.rowsWritten))};
 const s={type:type(storage),count:Array.isArray(storage)?storage.length:null,currentCount:null,verifiedDeletedCount:null,unknownCount:null,invalidIdCount:null,duplicateIdCount:null,invalidSizeCount:null,missingCurrentCount:null};
 if(Array.isArray(storage)){
  let current=0,deleted=0,unknown=0,invalid=0,dups=0,badSize=0;const seen=new Set(),present=new Set();
  for(const row of storage){const id=row?.dimensions?.databaseId;if(!uuid(id)){invalid++;}else{if(seen.has(id))dups++;seen.add(id);if(expected.includes(id)){current++;present.add(id);}else if(p.verifiedDeletedDatabaseIds.includes(id))deleted++;else unknown++;}if(!int(row?.max?.databaseSizeBytes)||row.max.databaseSizeBytes>500000000)badSize++;}
  Object.assign(s,{currentCount:current,verifiedDeletedCount:deleted,unknownCount:unknown,invalidIdCount:invalid,duplicateIdCount:dups,invalidSizeCount:badSize,missingCurrentCount:expected.length-present.size});
 }
 r.checks.storage=s;r.checks.existingGateWouldRejectStorage=Array.isArray(storage)?storage.length>=100||s.verifiedDeletedCount>0||s.unknownCount>0||s.invalidIdCount>0||s.duplicateIdCount>0||s.invalidSizeCount>0:true;
 return finish();
}
