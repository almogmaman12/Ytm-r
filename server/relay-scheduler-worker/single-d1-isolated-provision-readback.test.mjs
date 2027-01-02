import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto';
import {deflateRawSync,crc32} from 'node:zlib';
import {mkdtemp,cp,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {canonical} from './native-do-isolated-qualification-plan.mjs';
import {verifyFunctionalTarget,verifiedReferences} from './single-d1-isolated-scope.mjs';
import {rateRootName,singleD1RateProof} from './single-d1-isolated-rate.mjs';
import {buildSingleD1HostedArtifacts} from './single-d1-qualification-artifacts.mjs';
const h=x=>createHash('sha256').update(x).digest('hex'),at=1800000000000,sha='a'.repeat(40),repo='almogmaman12/Ytm-r';
const uuid=n=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789abc';
const blank=Buffer.from('export default {fetch(){return new Response(null,{status:404})}};');
const target={account:'b'.repeat(32),appName:'ytmr-d1-qualification-synthetic',authorityName:'ytmr-d1-authority-synthetic',appWorkerId:'c'.repeat(32),authorityWorkerId:'d'.repeat(32),accountSubdomain:'fictional',appBlankVersion:uuid(1),authorityBlankVersion:uuid(2),appBlankDeploymentId:uuid(10),authorityBlankDeploymentId:uuid(11),appBlankModuleName:'worker.mjs',authorityBlankModuleName:'worker.mjs',appBlankModuleBytes:blank.length,authorityBlankModuleBytes:blank.length,appBlankModuleDigest:h(blank),authorityBlankModuleDigest:h(blank),databaseId:uuid(3),excludedDatabaseIds:[uuid(4),uuid(5)],reviewerId:123,functionalEnvironmentId:456};
const pin=h(canonical(target)),namespaceId='e'.repeat(32),objectId=h('fictional object'),origin='https://'+target.appName+'.fictional.workers.dev';
const refs=()=>({domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]});
const linkedRefs=()=>({...refs(),durable_objects:[{namespace_id:namespaceId,namespace_name:'fictional class namespace',worker_id:target.appWorkerId,worker_name:target.appName}]});
const syntheticKeys=JSON.stringify({authorityPrivate:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}),floorPrivate:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}),appPrivate:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}),...Object.fromEntries(['journalKey','SINGLE_D1_TOKEN','NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY',rateRootName].map(k=>[k,randomBytes(32).toString('hex')]))});
const wrapKey=randomBytes(32).toString('hex'),githubToken='mock-github-no-access-0000000';
const tokens=Object.fromEntries(['appEditor','authorityEditor','appReader','authorityReader'].map(k=>[k,'mock-no-access-'+k+'-0000000']));
const flags=['isolatedOnly','syntheticOnly','freePlanVerified','fourScopedTokensVerified','blankD1Verified','blankWorkersVerified','noProductionCredentialsVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','cleanupApproved'];
const env=(raw,func=false)=>({GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/single-d1-isolated-'+(func?'hosted-functional':'provision')+'.yml@refs/heads/main',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha,EXPECTED_SOURCE_SHA:sha,EXPECTED_PLAN_DIGEST:h(raw),GITHUB_ACTOR:'github-actions[bot]',GITHUB_TRIGGERING_ACTOR:'github-actions[bot]',GITHUB_RUN_ID:'123'});
function fakeTransport(review,{fault,pairedPrior,functionalReview=false}={}){
 const app={name:target.appName,id:target.appWorkerId,blank:target.appBlankVersion,configured:false,which:'app',versions:new Map()},auth={name:target.authorityName,id:target.authorityWorkerId,blank:target.authorityBlankVersion,configured:false,which:'authority',versions:new Map()};
 for(const w of [app,auth]){w.current=w.blank;w.deployment=uuid(w===app?10:11);w.versions.set(w.blank,{id:w.blank,main_module:'worker.mjs',bindings:[],env:{},modules:[{name:'worker.mjs',content_type:'application/javascript+module',content_base64:blank.toString('base64')}]});}
 const calls=[];let next=20,linked=false,posts=0;
 const shape=w=>({id:w.id,name:w.name,tail_consumers:[],references:w===auth&&linked?linkedRefs():refs(),subdomain:{enabled:w===app&&w.configured,previews_enabled:false,url:origin},logpush:false,observability:{enabled:false}});
 const ok=x=>new Response(JSON.stringify(x),{status:200,headers:{'Content-Type':'application/json'}});
 const cf=x=>ok({success:true,result:x});
 const fetchImpl=async(url,o)=>{
  const u=new URL(url),method=o.method;calls.push({host:u.hostname,path:u.pathname,query:u.search,method});
  if(u.hostname==='api.github.com'){assert.equal(o.headers.Authorization,'Bearer '+githubToken);const p=u.pathname.split('/repos/'+repo+'/')[1];assert.equal(method,'GET');
   if(p.startsWith('environments/')){const f=p.includes('functional'),name=f?'isolated-single-d1-functional':'isolated-single-d1-provisioning',id=f?456:789;
    if(p.endsWith('/deployment-branch-policies'))return ok({total_count:1,branch_policies:[{name:'main',type:'branch'}]});
    return ok({id,name,can_admins_bypass:false,deployment_branch_policy:{protected_branches:false,custom_branch_policies:true},protection_rules:[{type:'required_reviewers',prevent_self_review:true,reviewers:[{type:'User',reviewer:{id:123}}]}]});}
   if(pairedPrior&&p.startsWith('actions/runs/'+pairedPrior.runId))return pairedPrior.reply(p);
   if(p.endsWith('/approvals'))return ok([{state:'approved',user:{id:123},environments:[{id:functionalReview?456:789,name:functionalReview?'isolated-single-d1-functional':'isolated-single-d1-provisioning'}],comment:review}]);
   if(p==='git/ref/heads/main')return ok({ref:'refs/heads/main',object:{type:'commit',sha}});
   if(p==='git/commits/'+sha)return ok({sha,verification:{verified:true,reason:'valid'}});
   throw Error('unrecognized GitHub mock route');
  }
  if(u.origin===origin){assert.equal(method,'POST');assert.equal(u.pathname,'/qualification/single-d1/v1/discover');return ok({version:1,objectId,storageInitialized:false});}
  assert.equal(u.hostname,'api.cloudflare.com');
  const p=u.pathname.split('/accounts/'+target.account+'/workers/')[1];
  const w=[app,auth].find(w=>p===('workers/'+w.id)||p.startsWith('workers/'+w.id+'/')||p==='scripts/'+w.name||p.startsWith('scripts/'+w.name+'/'));assert.ok(w);
  assert.equal(o.headers.Authorization,'Bearer '+tokens[w.which+(method==='GET'?'Reader':'Editor')]);
  if(method==='PATCH'){assert.equal(p,'workers/'+w.id);w.configured=true;return cf(shape(w));}
  if(method==='GET'&&p==='workers/'+w.id){const a=shape(w);if(fault==='foreign-inbound'&&linked&&w===auth)a.references.durable_objects.push({...a.references.durable_objects[0],worker_id:'f'.repeat(32)});
   if(w===auth&&w.current!==w.blank&&!linked){
    if(fault==='authority-self-inbound')a.references.durable_objects.push({namespace_id:namespaceId,namespace_name:'sensitive-fictional-provider-name',worker_id:auth.id,worker_name:auth.name});
    if(fault==='authority-observability')a.observability.enabled=true;
    if(fault==='authority-worker-get')return new Response(null,{status:503});
   }
   return cf(a);}
  if(method==='GET'&&p.endsWith('/schedules'))return cf({schedules:[]});
  if(method==='GET'&&p==='scripts/'+w.name+'/settings')return cf({bindings:[]});
  if(method==='GET'&&p==='scripts/'+w.name){
   assert.equal(fault,'legacy-both');assert.equal(o.headers.Accept,'multipart/form-data');
   const body=new FormData();body.append('worker.mjs',new Blob([blank],{type:'application/javascript+module'}),'worker.mjs');return new Response(body);
  }
  if(method==='GET'&&p.endsWith('/deployments'))return cf({deployments:[{id:w.deployment,versions:[{version_id:w.current,percentage:100}]}]});
  if(method==='PUT'){
   assert.equal(w,auth);assert.equal(p,'scripts/'+auth.name);assert.equal(o.headers['Content-Type'],undefined);assert.ok(o.body instanceof FormData);++posts;
   const v=JSON.parse(await o.body.get('metadata').text());assert.deepEqual(v.migrations,{new_tag:'single-d1-authority-v1',new_sqlite_classes:['SingleD1QualificationAuthority']});assert.equal(v.modules,undefined);assert.equal(v.observability.enabled,false);
   const modules=[];for(const [name,file] of o.body)if(name!=='metadata')modules.push({name,content_type:file.type,content_base64:Buffer.from(await file.arrayBuffer()).toString('base64')});assert.equal(modules.length,1);
   for(const b of v.bindings){if(b.type==='secret_text')delete b.text;if(b.type==='durable_object_namespace')b.namespace_id=namespaceId;}
   if(fault==='ambiguous-upload')throw Error('mock lost response');const id=uuid(next++);w.versions.set(id,{...v,id,modules,migration_tag:'single-d1-authority-v1'});w.current=id;w.deployment=uuid(next++);return cf({id:auth.name,migration_tag:'single-d1-authority-v1'});
  }
  if(method==='POST'&&p.endsWith('/versions')){
   const v=JSON.parse(o.body);++posts;assert.equal(v.migrations,undefined);
   const id=uuid(next++);for(const b of v.bindings){if(b.type==='secret_text')delete b.text;if(b.type==='durable_object_namespace')b.namespace_id=namespaceId;}
   if(w===auth)v.migration_tag='single-d1-authority-v1';
   if(v.bindings.some(b=>b.type==='d1')){assert.equal(w,app);assert.ok(v.bindings.some(b=>b.database_id===target.databaseId));assert.equal(v.bindings.find(b=>b.type==='d1').id,undefined);}
   w.versions.set(id,{...v,id});return cf({id});
  }
  if(method==='POST'&&p.endsWith('/deployments')){w.current=JSON.parse(o.body).versions[0].version_id;w.deployment=uuid(next++);if(w===app)linked=true;return cf({id:w.deployment});}
  if(method==='GET'&&p.includes('/versions/')){const suffix=p.split('/').at(-1),v=structuredClone(w.versions.get(suffix==='latest'?w.current:suffix));assert.ok(v);if(v.id===w.blank){if(fault==='blank-http')return new Response('denied',{status:403});if(fault==='blank-contradictory')return ok({success:true,result:v,errors:[{code:1000}]});if(fault==='legacy-both'){delete v.bindings;delete v.env;delete v.modules;}}if(fault==='blank-drift'&&v.id===w.blank)v.modules[0].content_base64=Buffer.from('wrong').toString('base64');if(fault==='blank-env'&&v.id===w.blank)v.env={unexpected:{type:'plain_text',text:'bad'}};if(fault==='wrong-d1'&&v.bindings.some(b=>b.type==='d1'))v.bindings.find(b=>b.type==='d1').database_id=target.excludedDatabaseIds[0];if(v.id!==w.blank)v.env=Object.fromEntries(v.bindings.map(({name,...b})=>[name,b]));if(fault==='bad-discovery-env'&&w===auth&&v.id!==w.blank)v.env.unknown={type:'plain_text',text:'bad'};return cf(v);}
  throw Error('unrecognized Cloudflare mock route');
 };
 return {fetchImpl,calls};
}
// Temporary exact-source COPY with synthetic digest only, never alter source
// pin or enable default transport. All network attempts go to this in-memory
// fake; no Miniflare, Workerd, SQL, database or provider resource involved.
test('two-worker provisioning completes exact mocked readback and fails closed on drift or ambiguous upload',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'ytmr-d1-provision-mock-'));const server=fileURLToPath(new URL('../',import.meta.url));
 try{
  await cp(server,join(tmp,'server'),{recursive:true,filter:s=>!s.includes('/node_modules')&&!s.includes('/.git')});await symlink(join(server,'relay-scheduler-worker/node_modules'),join(tmp,'server/relay-scheduler-worker/node_modules'),'dir');
  const pinFile=join(tmp,'server/relay-scheduler-worker/single-d1-isolated-target-pin.mjs'),original=await readFile(pinFile,'utf8');assert.ok(original.includes('isolatedTargetDigest=null;'));await writeFile(pinFile,original.replace('isolatedTargetDigest=null;','isolatedTargetDigest='+JSON.stringify(pin)+';'));
  const module=await import(pathToFileURL(join(tmp,'server/relay-scheduler-worker/single-d1-isolated-provision.mjs'))),functional=await import(pathToFileURL(join(tmp,'server/relay-scheduler-worker/single-d1-isolated-hosted-functional.mjs')));
  const artifacts=await buildSingleD1HostedArtifacts();
  const plan={format:'ytmr-single-d1-provision-v3',sourceSha:sha,target,artifactDigests:{app:artifacts.app.digest,authority:artifacts.authority.digest},qualificationId:h('qualification id'),rateKeyProof:singleD1RateProof(JSON.parse(syntheticKeys)[rateRootName],h('qualification id')),operationId:uuid(6),keysDigest:h(syntheticKeys),wrapKeyDigest:h(wrapKey),credentials:Object.fromEntries(Object.entries(tokens).map(([k,v])=>[k,{digest:h(v),issuedAt:at-1000,expiresAt:at+1000000}])),issuedAt:at-100,expiresAt:at+900000,activeIssuedAt:at+600000,quota:{observedAt:at-1000,periodEnd:at+1100000,freePlan:true,remainingReads:400000,remainingWrites:20000,remainingStorageBytes:4194304,remainingWorkerRequests:200,remainingDoRequests:200,remainingDoReads:800000,remainingDoWrites:20000},quotaReceiptDigest:h('quota'),inventoryDigest:h('inventory'),localCrossScriptReviewDigest:h('local'),reviewNonce:h('review'),environmentId:789,...Object.fromEntries(flags.map(k=>[k,true]))};
  const raw=canonical(plan),e=env(raw),review=module.validateProvisionPlan(raw,e,at).review;
  for(const fault of [undefined,'legacy-both','blank-http','blank-contradictory','ambiguous-upload','foreign-inbound','wrong-d1','blank-drift','blank-env','bad-discovery-env','authority-self-inbound','authority-observability','authority-worker-get']){
   const transport=fakeTransport(review,{fault});
   const result=await module.provisionIsolatedSingleD1({staticPlan:raw,env:e,githubToken,tokens,syntheticKeys,wrapKey,fetchImpl:transport.fetchImpl,now:()=>at});
   if(!fault||fault==='legacy-both'){
    assert.equal(result.status,'provisioned_readback_verified_review_pending',result.stage);assert.equal(result.discoveryCalls,1);assert.equal(result.mutations,9);assert.equal(result.metadataGets,fault==='legacy-both'?35:23);assert.equal(transport.calls.filter(c=>c.method==='GET'&&c.host==='api.cloudflare.com'&&[target.appName,target.authorityName].some(n=>c.path.endsWith('/scripts/'+n))).length,fault==='legacy-both'?2:0);
    const pp=JSON.parse(result.functionalPlan);assert.equal(pp.recipeInput.issuedAt,plan.activeIssuedAt);assert.equal(pp.recipeInput.expiresAt-plan.activeIssuedAt,240000);assert.equal(pp.namespaceId,namespaceId);
    assert.throws(()=>functional.validateSingleD1HostedOperatorPlan(result.functionalPlan,env(result.functionalPlan,true),at));
    assert.ok(functional.validateSingleD1HostedOperatorPlan(result.functionalPlan,env(result.functionalPlan,true),plan.activeIssuedAt));
    assert.throws(()=>functional.validateSingleD1HostedOperatorPlan(result.functionalPlan,env(result.functionalPlan,true),plan.activeIssuedAt+120001));
    const bad=structuredClone(pp);bad.recipeInput.databaseId=target.excludedDatabaseIds[0];const rawBad=canonical(bad);assert.throws(()=>functional.validateSingleD1HostedOperatorPlan(rawBad,env(rawBad,true),plan.activeIssuedAt));
    assert.ok(!module.sealProvisionReport({report:result,wrapKey,staticPlan:raw,env:e}).includes(result.functionalPlan));
   }else{
    assert.equal(result.status,'provisioning_incomplete_cleanup_required');assert.ok(result.cleanup.targetDigest===pin);assert.ok(result.mutations<=9);
    if(fault==='ambiguous-upload'){assert.equal(result.stage,'authority_discovery');assert.equal(transport.calls.filter(c=>c.method==='PUT').length,1);}
    if(fault==='foreign-inbound'){assert.equal(result.stage,'active_versions');assert.deepEqual(result.readbackFailure,{step:'active_versions',worker:'authority',field:'references_do_link_count'});}
    const postMigrationFields={'authority-self-inbound':'references_do_unlinked_empty','authority-observability':'worker_observability','authority-worker-get':'worker_get_response'};
    if(Object.hasOwn(postMigrationFields,fault)){
     assert.equal(result.stage,'authority_discovery');assert.equal(result.discoveryCalls,0);assert.equal(result.cleanup.namespaceId,namespaceId);
     assert.deepEqual(result.readbackFailure,{step:'authority_discovery',worker:'authority',field:postMigrationFields[fault]});
     assert.ok(!JSON.stringify(result.readbackFailure).includes('sensitive-fictional-provider-name'));
     assert.equal(transport.calls.filter(c=>c.method==='PUT').length,1);
     assert.equal(transport.calls.filter(c=>c.host==='api.cloudflare.com'&&c.method==='POST').length,0);
    }
    if(fault==='wrong-d1')assert.equal(result.stage,'active_versions');
    if(fault==='bad-discovery-env'){assert.equal(result.stage,'authority_discovery');assert.equal(result.discoveryCalls,0);}
    if(['blank-drift','blank-env','blank-http','blank-contradictory'].includes(fault)){assert.equal(result.stage,'blank_preflight');assert.equal(result.mutations,0);if(['blank-http','blank-contradictory'].includes(fault))assert.equal(transport.calls.filter(c=>c.host==='api.cloudflare.com').length,3);}
   }
   assert.equal(transport.calls.filter(c=>c.host==='api.cloudflare.com'&&c.method==='DELETE').length,0);
  }
 }finally{await rm(tmp,{recursive:true,force:true});}
});
test('functional target and inbound reference proof reject arbitrary resources and extra consumer',()=>{
 const p={target,targetDigest:pin,account:target.account,app:{workerId:target.appWorkerId,versionId:uuid(8),deploymentId:uuid(12)},authority:{workerId:target.authorityWorkerId,versionId:uuid(9),deploymentId:uuid(13)},reviewerId:target.reviewerId,environmentId:target.functionalEnvironmentId,namespaceId,recipeInput:{workerName:target.appName,authorityWorkerName:target.authorityName,origin,databaseId:target.databaseId,excludedDatabaseIds:target.excludedDatabaseIds}};
 assert.equal(verifyFunctionalTarget(p,pin),target);
 for(const change of [x=>x.account='f'.repeat(32),x=>x.app.workerId='f'.repeat(32),x=>x.recipeInput.databaseId=target.excludedDatabaseIds[0],x=>x.recipeInput.origin='https://wrong.example',x=>x.target.authorityWorkerId='f'.repeat(32),x=>x.namespaceId=target.appWorkerId]){const q=structuredClone(p);change(q);assert.throws(()=>verifyFunctionalTarget(q,pin));}
 const a={target,authorityOnly:true,linked:true,namespaceId};assert.match(verifiedReferences(linkedRefs(),a),/^[a-f0-9]{64}$/);assert.throws(()=>verifiedReferences(refs(),a));assert.throws(()=>verifiedReferences(linkedRefs(),{...a,authorityOnly:false}));
 const foreign=linkedRefs();foreign.durable_objects.push({...foreign.durable_objects[0],worker_id:'f'.repeat(32)});assert.throws(()=>verifiedReferences(foreign,a));
});
// Exact paired v4 path: same signed initial target known before Reader; the
// complete target is derived only from authenticated prior actual archive and
// owner-reviewed new dashboard evidence. All HTTP here is in-memory mocking.
function singleZip(receipt){const b=Buffer.from(receipt),name=Buffer.from('readback.enc.json'),d=deflateRawSync(b),crc=crc32(b),l=Buffer.alloc(30),c=Buffer.alloc(46),e=Buffer.alloc(22);l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt16LE(8,8);l.writeUInt32LE(crc,14);l.writeUInt32LE(d.length,18);l.writeUInt32LE(b.length,22);l.writeUInt16LE(name.length,26);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(name.length,28);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(c.length+name.length,12);e.writeUInt32LE(l.length+name.length+d.length,16);return Buffer.concat([l,name,d,c,name,e]);}
test('paired v4 exact preflight and authenticated archive admit same signed initial scope, with no mutation on invalid proof',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'ytmr-d1-paired-setup-mock-')),server=fileURLToPath(new URL('../',import.meta.url));
 try{
 await cp(server,join(tmp,'server'),{recursive:true,filter:s=>!s.includes('/node_modules')&&!s.includes('/.git')});await symlink(join(server,'relay-scheduler-worker/node_modules'),join(tmp,'server/relay-scheduler-worker/node_modules'),'dir');
 const initial=Object.fromEntries(Object.entries(target).filter(([k])=>!/(BlankDeploymentId|BlankModuleName|BlankModuleBytes|BlankModuleDigest)$/.test(k))),initialPin=h(canonical(initial));const pairedFile=join(tmp,'server/relay-scheduler-worker/single-d1-paired-blank-discovery.mjs'),source=await readFile(pairedFile,'utf8');const pinDecl=/initialTargetDigest=(?:null|'[a-f0-9]{64}');/g;assert.equal([...source.matchAll(pinDecl)].length,1);await writeFile(pairedFile,source.replace(pinDecl,'initialTargetDigest='+JSON.stringify(initialPin)+';'));
 const module=await import(pathToFileURL(join(tmp,'server/relay-scheduler-worker/single-d1-isolated-provision.mjs'))),functional=await import(pathToFileURL(join(tmp,'server/relay-scheduler-worker/single-d1-isolated-hosted-functional.mjs'))),paired=await import(pathToFileURL(pairedFile));assert.equal(module.isolatedTargetDigest,null);
 const priorRun='901',priorWorkflow='.github/workflows/single-d1-paired-blank-discovery.yml',priorIssued=at-150000,observed=at-120000,expires=at+900000,readerExpiry=at+1000000,priorWrap=randomBytes(32).toString('hex'),inventoryDigest=h('synthetic inventory'),artId=111;
 const quota=when=>({observedAt:when-1,periodEnd:at+1100000,freePlan:true,remainingReads:400000,remainingWrites:20000,remainingStorageBytes:4194304,remainingWorkerRequests:200,remainingDoRequests:200,remainingDoReads:800000,remainingDoWrites:20000});
 const observation=(when,prior=null)=>{const o={observedAt:when,appInvocations:0,authorityInvocations:0,databaseTableCount:0,inventoryDigest,quota:quota(when)};const x={domain:prior?'YTMR-SINGLE-D1-CURRENT-DASHBOARD-EVIDENCE-V1':'YTMR-SINGLE-D1-INITIAL-DASHBOARD-EVIDENCE-V1',targetDigest:initialPin,appWorkerId:initial.appWorkerId,authorityWorkerId:initial.authorityWorkerId,appVersion:initial.appBlankVersion,authorityVersion:initial.authorityBlankVersion,databaseId:initial.databaseId,excludedDatabaseIds:initial.excludedDatabaseIds,observedAt:when,appInvocations:0,authorityInvocations:0,databaseTableCount:0,inventoryDigest,quota:o.quota,...(prior?{priorReceiptDigest:prior,reviewedCompleteTargetDigest:pin}:{})};return {...o,receiptDigest:h(canonical(x))};};
 const prior={format:'ytmr-single-d1-paired-blank-discovery-v1',sourceSha:sha,target:initial,credentials:{app:{scope:'Individual Workers Content Read-Only',digest:h(tokens.appReader),issuedAt:priorIssued-1000,expiresAt:readerExpiry},authority:{scope:'Individual Workers Content Read-Only',digest:h(tokens.authorityReader),issuedAt:priorIssued-1000,expiresAt:readerExpiry}},wrapKeyDigest:h(priorWrap),issuedAt:priorIssued,expiresAt:expires,reviewNonce:h('paired synthetic review'),environmentId:789,observation:observation(priorIssued-1),...Object.fromEntries(['isolatedOnly','syntheticOnly','freePlanVerified','twoExactContentReadersVerified','soleWriterVerified','noProductionCredentialsVerified','environmentRulesVerified','adminBypassDisabledVerified','cleanupApproved'].map(k=>[k,true]))};
 const priorRaw=canonical(prior),priorDigest=h(priorRaw),pe={...env(priorRaw),GITHUB_WORKFLOW_REF:repo+'/'+priorWorkflow+'@refs/heads/main',GITHUB_RUN_ID:priorRun},priorReview=paired.validatePairedD1BlankDiscoveryPlan(priorRaw,pe,observed).comment;
 const nativePolicy={id:789,name:'isolated-single-d1-provisioning',can_admins_bypass:false,deployment_branch_policy:{protected_branches:false,custom_branch_policies:true},protection_rules:[{type:'required_reviewers',prevent_self_review:true,reviewers:[{type:'User',reviewer:{id:123}}]}]};const ok=x=>new Response(JSON.stringify(x),{status:200,headers:{'Content-Type':'application/json'}});const priorCalls=[];
 const discoverTransport=async(url,o)=>{priorCalls.push({url,method:o.method});assert.equal(o.method,'GET');const U=new URL(url);if(U.hostname==='api.github.com'){const p=U.pathname.split('/repos/'+repo+'/')[1];if(p.startsWith('environments/')&&p.endsWith('/deployment-branch-policies'))return ok({total_count:1,branch_policies:[{name:'main',type:'branch'}]});if(p.startsWith('environments/'))return ok(nativePolicy);if(p.endsWith('/approvals'))return ok([{state:'approved',user:{id:123},environments:[{id:789,name:nativePolicy.name}],comment:priorReview}]);if(p==='git/ref/heads/main')return ok({ref:'refs/heads/main',object:{type:'commit',sha}});if(p==='git/commits/'+sha)return ok({sha,verification:{verified:true,reason:'valid'}});throw Error('unexpected prior mock GH');}const p=U.pathname.split('/accounts/'+initial.account+'/workers/')[1];const w=['app','authority'].find(k=>p.startsWith('workers/'+initial[k+'WorkerId'])||p.startsWith('scripts/'+initial[k+'Name']+'/'));assert.ok(w);assert.equal(o.headers.Authorization,'Bearer '+tokens[w+'Reader']);const id=initial[w+'WorkerId'],name=initial[w+'Name'],v=initial[w+'BlankVersion'],box=result=>ok({success:true,result});if(p==='workers/'+id)return box({id,name,subdomain:{enabled:true,previews_enabled:false,url:'https://'+name+'.'+initial.accountSubdomain+'.workers.dev'},tail_consumers:[],references:refs()});if(p.endsWith('/deployments'))return box({deployments:[{id:target[w+'BlankDeploymentId'],versions:[{version_id:v,percentage:100}]}]});if(p.endsWith('/schedules'))return box({schedules:[]});if(p.includes('/versions/'))return box({id:v,main_module:target[w+'BlankModuleName'],bindings:[],modules:[{name:target[w+'BlankModuleName'],content_type:'application/javascript+module',content_base64:blank.toString('base64')}]});throw Error('unexpected prior mock CF');};
 const discovered=await paired.discoverPairedD1BlankSources({staticPlan:priorRaw,env:pe,githubToken,readers:{app:tokens.appReader,authority:tokens.authorityReader},wrapKey:priorWrap,fetchImpl:discoverTransport,now:()=>observed});assert.equal(discovered.status,'paired_blank_source_review_pending');assert.deepEqual(discovered.counts,{app:4,authority:4});const receipt=paired.sealPairedD1BlankReceipt({report:discovered,staticPlan:priorRaw,env:pe,wrapKey:priorWrap,at:observed}),archive=singleZip(receipt),receiptDigest=h(receipt),artDigest=h(archive),current=observation(at-100,receiptDigest),art=await buildSingleD1HostedArtifacts();
 const plan={format:'ytmr-single-d1-provision-v4',sourceSha:sha,target,pairedBlank:{priorPlan:priorRaw,priorRunId:priorRun,artifactId:artId,artifactDigest:artDigest,receiptDigest,reviewedCompleteTargetDigest:pin,observedAt:observed,currentObservation:current},artifactDigests:{app:art.app.digest,authority:art.authority.digest},qualificationId:h('paired qualification id'),rateKeyProof:singleD1RateProof(JSON.parse(syntheticKeys)[rateRootName],h('paired qualification id')),operationId:uuid(6),keysDigest:h(syntheticKeys),wrapKeyDigest:h(wrapKey),credentials:{appReader:{digest:h(tokens.appReader),issuedAt:prior.credentials.app.issuedAt,expiresAt:readerExpiry},authorityReader:{digest:h(tokens.authorityReader),issuedAt:prior.credentials.authority.issuedAt,expiresAt:readerExpiry},appEditor:{digest:h(tokens.appEditor),issuedAt:at-2000,expiresAt:readerExpiry},authorityEditor:{digest:h(tokens.authorityEditor),issuedAt:at-1000,expiresAt:readerExpiry}},issuedAt:at-1,expiresAt:expires,activeIssuedAt:at+600000,quota:current.quota,quotaReceiptDigest:current.receiptDigest,inventoryDigest,localCrossScriptReviewDigest:h('local'),reviewNonce:h('review'),environmentId:789,...Object.fromEntries(flags.map(k=>[k,true]))};
 const raw=canonical(plan),e=env(raw),c=module.validateProvisionPlan(raw,e,at);assert.equal(c.paired,true);assert.equal(c.targetDigest,pin);const iso=t=>new Date(t).toISOString().replace('.000Z','Z');const priorReply=p=>{if(p.endsWith('/approvals'))return ok([{state:'approved',user:{id:123},environments:[{id:789,name:nativePolicy.name}],comment:priorReview}]);if(p.endsWith('/jobs'))return ok({total_count:1,jobs:[{id:909,run_id:Number(priorRun),run_attempt:1,head_sha:sha,name:'paired-blank-proof',status:'completed',conclusion:'success',started_at:iso(priorIssued),completed_at:iso(observed+1000)}]});if(p.endsWith('/artifacts'))return ok({total_count:1,artifacts:[{id:artId,name:'isolated-single-d1-paired-blank-readback-'+priorRun,expired:false,size_in_bytes:archive.length,digest:'sha256:'+artDigest,created_at:iso(observed)}]});if(p==='actions/runs/'+priorRun)return ok({id:Number(priorRun),head_sha:sha,head_branch:'main',repository:{full_name:repo},head_repository:{full_name:repo},path:priorWorkflow,event:'workflow_dispatch',run_attempt:1,status:'completed',conclusion:'success',actor:{login:'github-actions[bot]',type:'Bot'},triggering_actor:{login:'github-actions[bot]',type:'Bot'},display_title:'Isolated single D1 paired blank discovery '+priorDigest,created_at:iso(priorIssued),run_started_at:iso(priorIssued),updated_at:iso(observed+2000)});throw Error('unexpected prior native path '+p);};const options={pairedPrior:{runId:priorRun,reply:priorReply}};
 let m=fakeTransport(c.review,options);const pre=await module.preflightSingleD1PairedArtifact({staticPlan:raw,env:e,githubToken,fetchImpl:m.fetchImpl,now:()=>at});assert.deepEqual(pre,{artifactId:artId,size:archive.length});assert.ok(m.calls.every(x=>x.host==='api.github.com'&&x.method==='GET'));
 m=fakeTransport(c.review,options);const result=await module.provisionIsolatedSingleD1({staticPlan:raw,env:e,githubToken,tokens,syntheticKeys,wrapKey,priorBlankWrapKey:priorWrap,priorArtifactArchive:archive,fetchImpl:m.fetchImpl,now:()=>at});assert.equal(result.status,'provisioned_readback_verified_review_pending',result.stage);assert.equal(result.mutations,9);assert.ok(result.calls<=64&&result.metadataGets<=35);const fp=JSON.parse(result.functionalPlan);assert.equal(fp.version,4);assert.equal(fp.pairedSetup.initialTargetDigest,initialPin);assert.equal(fp.pairedSetup.setupDigest,c.digest);const fe={...env(result.functionalPlan,true),GITHUB_RUN_ID:'124'};const fc=functional.validateSingleD1HostedOperatorPlan(result.functionalPlan,fe,plan.activeIssuedAt);assert.ok(fc.paired);assert.throws(()=>functional.validateSingleD1HostedOperatorPlan(result.functionalPlan,env(result.functionalPlan,true),plan.activeIssuedAt));const failedFunctional=fakeTransport(fc.reviewComment,{functionalReview:true,pairedPrior:{runId:'123',reply:()=>new Response(JSON.stringify({id:123,conclusion:'failure'}),{status:200})}});const fail=await functional.runSingleD1HostedQualification({staticPlan:result.functionalPlan,env:fe,githubToken,appReadToken:tokens.appReader,authorityReadToken:tokens.authorityReader,syntheticKeys,fetchImpl:failedFunctional.fetchImpl,now:()=>plan.activeIssuedAt});assert.equal(fail.status,'paired_native_setup_unconfirmed');assert.equal(fail.providerCalls,0);assert.equal(fail.workerCalls,0);
 for(const bad of [Buffer.concat([archive,Buffer.from('x')]),archive]){m=fakeTransport(c.review,options);const failure=await module.provisionIsolatedSingleD1({staticPlan:raw,env:e,githubToken,tokens,syntheticKeys,wrapKey,priorBlankWrapKey:bad===archive?wrapKey:priorWrap,priorArtifactArchive:bad,fetchImpl:m.fetchImpl,now:()=>at});assert.equal(failure.status,'provisioning_incomplete_cleanup_required');assert.equal(failure.mutations,0);assert.equal(failure.metadataGets,0);assert.equal(m.calls.filter(x=>x.host==='api.cloudflare.com').length,0);}
 const changed=structuredClone(plan);changed.target.databaseId=initial.excludedDatabaseIds[0];const wrong=canonical(changed);assert.throws(()=>module.validateProvisionPlan(wrong,env(wrong),at));
 }finally{await rm(tmp,{recursive:true,force:true});}
});
