// Offline only: mocked provider HTTP + local Workerd DO, all outbound blocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {buildSyntheticQualification,runHostedNativeDoQualification,qualificationRateIds,publicBindingsCommitment} from './native-do-isolated-hosted-functional.mjs';
import {qualificationRateKeyProof,isolatedQualificationRateLimiter,qualificationRateKeyPolicy} from './native-do-isolated-qualification-worker.mjs';
import {buildQualificationArtifact,canonical,validateHostedQualificationPlan,deploymentRules} from './native-do-isolated-qualification-plan.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),h=x=>sha(x),raw=JSON.stringify,here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const priv=()=>generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'});
const qid=h('local fixture qualification id'),wname='ytmr-do-qualification-local',sub='fixture',origin=`https://${wname}.${sub}.workers.dev`;
const authNames=['NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'];
const keys={authorityPrivate:priv(),floorPrivate:priv(),appPrivate:priv(),journalKey:h('fictional journal key'),QUAL_TOKEN:h('fictional wrapper bearer'),QUAL_RATE_ROOT:h('fictional independent private rate root'),...Object.fromEntries(authNames.map(n=>[n,h('fictional '+n)]))};
const issuedAt=Date.now()-1000,expiresAt=issuedAt+15*60000;
const ids=qualificationRateIds(qid),resource={account:h('account').slice(0,32),workerId:h('worker').slice(0,32),workerName:wname,accountSubdomain:sub,namespaceId:h('namespace').slice(0,32),objectId:h('unavailable'),versionId:'12345678-1234-1234-1234-123456789abc',deploymentId:'23456789-1234-1234-1234-123456789abc'};
const env={GITHUB_REPOSITORY:'almogmaman12/Ytm-r',GITHUB_WORKFLOW_REF:'almogmaman12/Ytm-r/.github/workflows/native-do-isolated-hosted-functional.yml@refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:h('fixture exact main').slice(0,40),GITHUB_RUN_ID:'123456'};
const common={QUAL_MODE:'discover',QUAL_ID:qid,QUAL_ORIGIN:origin,QUAL_ISSUED_AT:String(issuedAt),QUAL_EXPIRES_AT:String(expiresAt),QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT};
const githubToken='fictional-github-token-only',cloudToken='fictional-cloud-token-only';
const packet=x=>Response.json({success:true,result:x});
const tags=['isolatedOnly','syntheticOnly','freePlanVerified','scopedTokenVerified','zeroApplicationDatabaseBindingsVerified','noProductionCredentialsVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','soleWriterVerified','cleanupPlanApproved'];
async function testSetup(){const dir=await mkdtemp(join(tmpdir(),'ytmr-hosted-do-offline-')),artifactDir=join(dir,'artifact');const artifact=await buildQualificationArtifact({serverRoot:server,outputDir:artifactDir,checkoutSha:env.GITHUB_SHA});let mf,outbound=0;
 const start=bindings=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-native-do-isolated-local',modulesRoot:server,modules:artifact.artifact.modules.map(m=>({type:m.type,path:join(server,m.name)})),compatibilityDate:deploymentRules.compatibilityDate,compatibilityFlags:['nodejs_compat'],cf:false,outboundService:()=>{outbound++;return new Response('No outbound',{status:502});},durableObjects:{NATIVE_AUTHORITY_DO:{className:deploymentRules.className,useSQLite:true}},resourcePersistencePath:join(dir,'state'),ratelimits:{NATIVE_AUTHORITY_RATE_LIMITER:{namespace_id:ids[0],simple:{limit:100,period:60}},NATIVE_APP_LOG_RATE_LIMITER:{namespace_id:ids[1],simple:{limit:100,period:60}}},bindings,telemetry:{enabled:false}}));
 mf=start(common);const discovery=await mf.dispatchFetch(origin+'/qualification/native-do/v1/discover',{method:'POST',headers:{'x-qualification-token':keys.QUAL_TOKEN},body:'{}'});assert.equal(discovery.status,200);const x=await discovery.json();assert.equal(x.storageInitialized,false);assert.deepEqual(x.rateKeyProof,qualificationRateKeyProof(common));resource.objectId=x.objectId;await mf.dispose();
 const f=buildSyntheticQualification({qualificationId:qid,origin,objectId:x.objectId,issuedAt,expiresAt,keys});mf=start({...f.vars,QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT,...Object.fromEntries(authNames.map(n=>[n,keys[n]]))});
 const plan={format:'ytmr-native-do-isolated-functional-plan-v3',artifactDigest:artifact.digest,sourceSha:env.GITHUB_SHA,scope:'Individual Workers Content Read-Only',qualificationId:qid,issuedAt,expiresAt,seedDigest:sha(f.seedRaw),publicBindingsDigest:publicBindingsCommitment(f.vars,qid),secretBindingDigests:Object.fromEntries(['QUAL_TOKEN','QUAL_RATE_ROOT',...authNames].map(n=>[n,sha(keys[n])])),resource:{...resource},quota:{remainingWorkerRequests:10000,remainingDoRequests:10000,remainingDoReadRows:5000000,remainingDoWriteRows:10000,remainingStorageBytes:100000000,remainingDurationMs:1000000,periodResetAt:expiresAt+60000,observedAt:issuedAt,receiptDigest:h('fictional quota observation')},reviewNonce:h('fictional review nonce'),environmentId:42,reviewerId:43,rateKeyProof:qualificationRateKeyProof({...f.vars,QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT}),...Object.fromEntries(tags.map(n=>[n,true]))};
 const staticPlan=canonical(plan),context=validateHostedQualificationPlan(staticPlan,env),modules=await Promise.all(artifact.artifact.modules.map(async m=>({name:m.name,content_type:m.type==='ESModule'?'application/javascript+module':'application/javascript',content_base64:(await readFile(join(server,m.name))).toString('base64')})));
 const version={id:resource.versionId,main_module:deploymentRules.mainModule,compatibility_date:deploymentRules.compatibilityDate,compatibility_flags:['nodejs_compat'],migration_tag:'v1',modules,bindings:[...Object.entries(f.vars).map(([name,text])=>({name,text,type:'plain_text'})),...['QUAL_TOKEN','QUAL_RATE_ROOT',...authNames].map(name=>({name,type:'secret_text'})),{name:'NATIVE_AUTHORITY_DO',type:'durable_object_namespace',class_name:deploymentRules.className,namespace_id:resource.namespaceId},{name:'NATIVE_AUTHORITY_RATE_LIMITER',type:'ratelimit',namespace_id:ids[0],simple:{limit:100,period:60}},{name:'NATIVE_APP_LOG_RATE_LIMITER',type:'ratelimit',namespace_id:ids[1],simple:{limit:100,period:60}}]};
 const counts={github:0,cloud:0,worker:0},calls=[];let wrongReview=false,wrongMain=false,wrongModule=false;
 const mock=async(url,o)=>{calls.push(url);if(url.startsWith('https://api.github.com/')){counts.github++;assert.equal(o.headers.Authorization,'Bearer '+githubToken);if(url.endsWith('/git/ref/heads/main'))return Response.json({ref:'refs/heads/main',object:{type:'commit',sha:wrongMain?h('advanced main').slice(0,40):env.GITHUB_SHA}});assert(url.endsWith('/approvals'));return Response.json([{state:'approved',user:{id:plan.reviewerId},environments:[{id:plan.environmentId,name:context.environment}],comment:wrongReview?'bad':context.reviewComment}]);}
  if(url.startsWith('https://api.cloudflare.com/')){counts.cloud++;assert.equal(o.headers.Authorization,'Bearer '+cloudToken);const p=new URL(url).pathname;if(p.endsWith('/versions/'+resource.versionId))return packet(wrongModule?{...version,modules:[]}:version);if(p.endsWith('/deployments'))return packet({deployments:[{id:resource.deploymentId,versions:[{version_id:resource.versionId,percentage:100}]}]});if(p.endsWith('/schedules'))return packet({schedules:[]});assert(p.endsWith('/workers/'+resource.workerId));return packet({id:resource.workerId,name:wname,subdomain:{url:origin,enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:Object.fromEntries(['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].map(k=>[k,[]]))});}
  assert(url.startsWith(origin+'/'));counts.worker++;assert.equal(o.headers['x-qualification-token'],keys.QUAL_TOKEN);return mf.dispatchFetch(url,{method:o.method,headers:o.headers,body:o.body});};
 const run=(override=staticPlan)=>runHostedNativeDoQualification({staticPlan:override,env,githubToken,cloudToken,syntheticKeys:raw(keys),serverRoot:server,fetchImpl:mock});
 const invalidPlans=[canonical({...plan,format:'ytmr-native-do-isolated-functional-plan-v2'}),canonical({...plan,rateKeyProof:{...plan.rateKeyProof,commitments:{...plan.rateKeyProof.commitments,admin:'a'.repeat(64)}}}),canonical({...plan,publicBindingsDigest:'a'.repeat(64)})];
 return {run,invalidPlans,counts,calls,setWrongReview:()=>{wrongReview=true;},setWrongMain:()=>{wrongReview=false;wrongMain=true;},setWrongModule:()=>{wrongReview=false;wrongMain=false;wrongModule=true;},dispose:async()=>{await mf.dispose();await rm(dir,{recursive:true,force:true});assert.equal(outbound,0);}};
}
test('exact source rejects unknown review and module mismatch before any hosted mutation, then exercises actual isolated SQLite DO with local-only transport',{timeout:120000},async()=>{
 const f=await testSetup();try{for(const bad of f.invalidPlans){const rejected=await f.run(bad);assert.equal(rejected.status,'plan_unconfirmed');assert.deepEqual(f.counts,{github:0,cloud:0,worker:0});}f.setWrongReview();let r=await f.run();assert.equal(r.status,'native_review_unconfirmed');assert.deepEqual(f.counts,{github:1,cloud:0,worker:0});f.setWrongMain();r=await f.run();assert.equal(r.status,'exact_current_main_unconfirmed');assert.deepEqual(f.counts,{github:3,cloud:0,worker:0});f.setWrongModule();r=await f.run();assert.equal(r.status,'metadata_before_unconfirmed');assert.equal(f.counts.worker,0); // exact artifact/module guard
 }finally{await f.dispose();}
});
test('actual hosted qualification runner, mock metadata + local-only Workerd, durable abort and same native opaque journal proof',{timeout:120000},async()=>{
 const f=await testSetup();try{const r=await f.run();assert.equal(r.status,'functional_cases_passed_cleanup_pending',JSON.stringify(r));assert.equal(r.functionalPassed,true);assert.equal(r.qualificationClosed,true);assert.equal(r.hostedQualificationComplete,false);assert.equal(r.applicationAck,false);assert.equal(r.cleanupRequired,true);assert.equal(r.requests.metadata,8);assert.equal(r.requests.github,2);assert(r.checks.includes('exact_current_main_verified'));assert(r.checks.includes('private_counter_key_isolation_proved'));assert(r.requests.worker<=80);assert(r.checks.includes('different_constructor_boot_same_durable_heads'));assert(r.checks.includes('bounded_private_quota_guard_denial'));}finally{await f.dispose();}
});

test('private rate-key facade isolates every channel, qualifier and root even with shared counter namespace; raw/request keys never forwarded',async()=>{
 const cfg=buildSyntheticQualification({qualificationId:qid,origin,objectId:h('rate-only fictional object'),issuedAt,expiresAt,keys});
 const oldAdmin='isolated-qualification:'+qid, oldAuthority='native-authority:'+sha(JSON.stringify(cfg.p)),oldApp='native-app-log:'+cfg.vars.NATIVE_APP_LOG_PIN_DIGEST;
 const counters=new Map([[oldAdmin,99],[oldAuthority,99],[oldApp,99]]),seen=[];
 // Simulate identical numeric namespace/location for both bindings and an
 // unrelated legacy worker. Only exact key equality can share a counter.
 const provider={async limit(x){assert.deepEqual(Object.keys(x),['key']);seen.push(x.key);const count=(counters.get(x.key)||0)+1;counters.set(x.key,count);return {success:count<100};}};
 const active={...cfg.vars,QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT,NATIVE_AUTHORITY_RATE_LIMITER:provider,NATIVE_APP_LOG_RATE_LIMITER:provider};
 const discovery={...common,NATIVE_AUTHORITY_RATE_LIMITER:provider,NATIVE_APP_LOG_RATE_LIMITER:provider};
 const pairs=[['admin',oldAdmin],['authority',oldAuthority],['application',oldApp]];
 assert.equal((await isolatedQualificationRateLimiter(discovery,'admin').limit({key:oldAdmin})).success,true);
 for(const [channel,key] of pairs){const gate=isolatedQualificationRateLimiter(active,channel);assert.equal((await gate.limit({key})).success,true);await assert.rejects(gate.limit({key:'attacker-controlled'}));await assert.rejects(gate.limit({key,delta:100}));}
 assert.equal(seen.length,4);assert.equal(seen[0],seen[1]);assert.equal(new Set(seen).size,3);
 for(const key of seen)assert.match(key,/^ytmr-isolated-do-rate-v2:[a-f0-9]{64}$/);
 for(const [_,rawKey] of pairs)assert.equal(counters.get(rawKey),99);
 assert.equal(qualificationRateKeyProof(active).commitments.admin,qualificationRateKeyProof(discovery).commitments.admin);
 assert.equal(new Set(Object.values(qualificationRateKeyProof(active).commitments)).size,3);
 const alternateRoot={...active,QUAL_RATE_ROOT:h('independent other rate root')};await isolatedQualificationRateLimiter(alternateRoot,'admin').limit({key:oldAdmin});assert.notEqual(seen.at(-1),seen[0]);
 const otherId=h('different isolated qualifier'),other={...discovery,QUAL_ID:otherId};await isolatedQualificationRateLimiter(other,'admin').limit({key:'isolated-qualification:'+otherId});assert.notEqual(seen.at(-1),seen[0]);
 await assert.rejects(isolatedQualificationRateLimiter(discovery,'authority').limit({key:oldAuthority}));
 await assert.rejects(isolatedQualificationRateLimiter({...active,QUAL_RATE_ROOT:keys.QUAL_TOKEN},'admin').limit({key:oldAdmin}));
 const proof=JSON.stringify(qualificationRateKeyProof(active));for(const rawKey of seen)assert.equal(proof.includes(rawKey),false);assert.equal(proof.includes(keys.QUAL_RATE_ROOT),false);assert.equal(qualificationRateKeyPolicy.limit,100);assert.equal(qualificationRateKeyPolicy.period,60);
});
