// Explicit new isolated plan driver, not wired to old authorization/workflow.
// Caller supplies independently verified live scope and quota receipts,
// including exact temporary IDs and active executable digest.
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {isVerifiedFixedFirstReview} from './d1-isolated-review-binding.mjs';
import {d1V3RequestCanonical,d1V3ResponseCanonical} from '../cloud-d1-v3-fixture-worker.mjs';
import {createFirstHostedPlan,firstHostedGroupPath,firstHostedGroupSteps,firstHostedGroupCaps} from '../cloud-d1-fixed-hosted-first-worker.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex'),json=x=>JSON.stringify(x),digest=x=>hash(json(x)),same=(a,b)=>json(a)===json(b);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const ensure=x=>{if(!x)throw Error('Isolated fixed phase unconfirmed; never retry or advance')};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
export async function runFirstHostedGroupPhase({artifact,approval,key,readScope,reserve,claimPhase,ordinal,predecessor,now=Date.now,fetchImpl=globalThis.fetch}={}){
 ensure(isVerifiedFixedFirstReview(approval));
 const fixed=freeze(structuredClone(artifact)),p=fixed?.plan,d=fixed?.descriptor,a=freeze(structuredClone(approval)),t=now();
 ensure(Number.isSafeInteger(t)&&same(p,createFirstHostedPlan(p)));
 ensure(d?.kind==='isolated-d1-fixed-first-artifact-v2'&&p?.kind==='isolated-d1-fixed-first-v2'&&d.plan===p.planDigest&&fixed.artifactDigest===digest(d)&&hash(fixed.script)===d.bundleDigest&&digest(fixed.setup)===d.setupDigest&&digest(fixed.activation)===d.activationDigest);
 ensure(a?.authorized===true&&a.isolatedOnly===true&&a.freeOnly===true&&a.independentReviewVerified===true&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.actualProviderMetrics===true&&a.artifactDigest===fixed.artifactDigest&&a.planDigest===p.planDigest&&a.reviewDigest===p.reviewDigest&&a.ordinal===ordinal&&a.predecessor===predecessor&&hex(predecessor)&&hex(a.accountDigest)&&hex(a.deploymentDigest)&&hex(a.quotaDigest)&&a.workerName===d.worker&&/^[a-z0-9-]+$/.test(a.accountSubdomain)&&a.url==='https://'+d.worker+'.'+a.accountSubdomain+'.workers.dev'+firstHostedGroupPath);
 ensure(Number.isInteger(ordinal)&&ordinal>=0&&ordinal<firstHostedGroupSteps.length&&Array.isArray(a.databaseIds)&&a.databaseIds.length===3&&a.databaseIds.every(uuid)&&new Set(a.databaseIds).size===3&&Array.isArray(a.excludedDatabaseIds)&&a.excludedDatabaseIds.length>0&&a.excludedDatabaseIds.every(uuid)&&a.databaseIds.every(id=>!a.excludedDatabaseIds.includes(id))&&hex(key)&&key!==p.namespace&&key!==p.generation&&Number.isSafeInteger(a.expiresAt)&&a.expiresAt<=p.endAt&&t>=p.startAt&&t+firstHostedGroupCaps.requestTimeoutMs+firstHostedGroupCaps.marginMs<=a.expiresAt&&[readScope,reserve,claimPhase,fetchImpl].every(fn=>typeof fn==='function'));
 const q=a.quota;
 ensure(q?.actualProviderMetrics===true&&digest(q)===a.quotaDigest&&q.artifactDigest===fixed.artifactDigest&&q.accountDigest===a.accountDigest&&same(q.databaseIds,a.databaseIds)&&q.ordinal===ordinal&&q.maxWorkerRequests===1&&q.maxNativeBatches===firstHostedGroupCaps.perRequest&&Number.isSafeInteger(q.observedAt)&&t>=q.observedAt&&t-q.observedAt<=60000&&Number.isSafeInteger(q.expiresAt)&&q.expiresAt<=a.expiresAt&&t+firstHostedGroupCaps.requestTimeoutMs+firstHostedGroupCaps.marginMs<=q.expiresAt&&
  ['RowsRead','RowsWritten','StorageBytes'].every(k=>Number.isSafeInteger(q['reserved'+k])&&q['reserved'+k]>0&&Number.isSafeInteger(q['remaining'+k])&&q['remaining'+k]>=10*q['reserved'+k])&&q.reservedRowsRead<=500000&&q.reservedRowsWritten<=5000&&q.reservedStorageBytes<=50000000);
 let latest=t;
 const current=()=>{const at=now();ensure(Number.isSafeInteger(at)&&at>=latest&&at>=t&&q.observedAt<=at&&at-q.observedAt<=60000&&at+firstHostedGroupCaps.requestTimeoutMs+firstHostedGroupCaps.marginMs<=q.expiresAt);latest=at;return at;};
 const checkedScope=async()=>{
  const scope=await readScope(),time=current();
  ensure(scope?.verifiedWorkerArtifact===true&&scope.scopeAuthorized===true&&scope.freePlanVerified===true&&scope.quotaReserveVerified===true&&scope.noUnrelatedBindings===true&&scope.noProductionRoutes===true&&scope.noRoutesOrTriggersVerified===true&&scope.bundleDigest===d.bundleDigest&&scope.deploymentDigest===a.deploymentDigest&&scope.accountDigest===a.accountDigest&&scope.url===a.url&&same(scope.databaseIds,a.databaseIds)&&scope.quotaDigest===a.quotaDigest&&Number.isSafeInteger(scope.observedAt)&&scope.observedAt<=time&&scope.observedAt>=time-60000&&time+firstHostedGroupCaps.requestTimeoutMs+firstHostedGroupCaps.marginMs<=q.expiresAt);
 };
 await checkedScope();
 // Never consume a new phase authorization on an ambiguous prior request.
 ensure(await reserve(Object.freeze({artifactDigest:a.artifactDigest,planDigest:p.planDigest,ordinal,predecessor,quotaDigest:a.quotaDigest,workerRequests:1,nativeBatches:firstHostedGroupCaps.perRequest}))===true);
 ensure(await claimPhase(Object.freeze({artifactDigest:a.artifactDigest,planDigest:p.planDigest,ordinal,predecessor,deploymentDigest:a.deploymentDigest}))===true);
 await checkedScope(); // metadata may change while awaiting the one-shot claim
 const stamp=String(current()),nonce=randomBytes(32).toString('hex');
 ensure(Number(stamp)+firstHostedGroupCaps.requestTimeoutMs+firstHostedGroupCaps.marginMs<=a.expiresAt);
 const body=json({version:2,op:'fixedGroup',planDigest:p.planDigest,ordinal,predecessor}),mac=x=>createHmac('sha256',Buffer.from(key,'hex')).update(x).digest('hex');
 const signature=mac(d1V3RequestCanonical(d.worker,p.namespace,p.generation,stamp,nonce,hash(body),firstHostedGroupPath));
 current();
 const res=await fetchImpl(a.url,{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body,signal:AbortSignal.timeout(firstHostedGroupCaps.requestTimeoutMs)});
 ensure(res.ok&&!res.redirected);
 const reader=res.body.getReader();let bytes=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;ensure(bytes<=4096);chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const raw=Buffer.concat(chunks).toString('utf8'),sig=res.headers.get('x-ytmr-response-signature'),expected=mac(d1V3ResponseCanonical(d.worker,p.namespace,p.generation,nonce,hash(raw),firstHostedGroupPath));
 ensure(hex(sig)&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(expected,'hex')));
 const envelope=JSON.parse(raw),r=envelope.result,s=firstHostedGroupSteps[ordinal];
 const receipt={planDigest:p.planDigest,ordinal,phase:s.id,names:s.names,previous:predecessor,nonce,productionEligible:false};
 ensure(same(envelope,{version:1,op:'fixedGroup',nonce,result:{...receipt,digest:digest(receipt)},productionEligible:false}));
 return Object.freeze({fixtureOnly:true,productionEligible:false,hostedQualificationComplete:false,receipt:Object.freeze(r),artifactDigest:a.artifactDigest,deploymentDigest:a.deploymentDigest,cleanupRequired:true});
}
