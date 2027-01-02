import {readBlankWorkerSource} from './native-blank-source-readback.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,createDecipheriv,pbkdf2Sync} from 'node:crypto';
import {mkdtemp,rm,mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {qualificationRateKeyProof} from './native-do-isolated-qualification-worker.mjs';
import {buildSyntheticQualification,publicBindingsCommitment} from './native-do-isolated-hosted-functional.mjs';
import {canonical,buildQualificationArtifact} from './native-do-isolated-qualification-plan.mjs';
import {isolatedTargetDigest,validateProvisionPlan as productionValidator} from './native-do-isolated-provision.mjs';
import {dispatchIsolatedNativeDoProvision} from './native-do-isolated-provision-dispatch.mjs';
import {dispatchIsolatedNativeDoBlankProof} from './native-do-isolated-blank-proof-dispatch.mjs';
import {blankTargetEnabled,blankTargetDigest as actualBlankTargetDigest,blankWorkflow,blankEnvironment} from './native-do-isolated-blank-proof.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),t=Date.now(),source='a'.repeat(40),serverRoot=dirname(dirname(fileURLToPath(import.meta.url)));
// Unit-only fixture uses a different immutable tuple and substituted pin in a
// temporary copy. Production module remains untouched and rejects this tuple.
const isolatedTarget={account:'b'.repeat(32),workerName:'ytmr-do-qualification-synthetic',accountSubdomain:'synthetic',blankVersion:'98765432-1234-4321-8123-987654321234',functionalEnvironmentId:4444,reviewerId:3333};
const fixtureRoot=await mkdtemp(join(tmpdir(),'ytmr-provision-pin-fixture-'));const workerRoot=join(fixtureRoot,'relay-scheduler-worker');await mkdir(workerRoot);
after(async()=>rm(fixtureRoot,{recursive:true,force:true}));
for(const name of ['native-blank-source-readback.mjs','native-do-isolated-qualification-plan.mjs','native-do-isolated-hosted-functional.mjs','native-do-isolated-qualification-worker.mjs','native-do-isolated-qualification-fixture.mjs','native-independent-authority-do.mjs','native-independent-application-log-do.mjs'])await copyFile(join(serverRoot,'relay-scheduler-worker',name),join(workerRoot,name));
for(const name of ['cloud-witness-journal.mjs','cloud-native-write-log-protocol.js','cloud-portable.js'])await copyFile(join(serverRoot,name),join(fixtureRoot,name));
const opPath=join(workerRoot,'native-do-isolated-provision.mjs'),opSource=await readFile(join(serverRoot,'relay-scheduler-worker','native-do-isolated-provision.mjs'),'utf8');assert.equal(opSource.split(isolatedTargetDigest).length,2);
await writeFile(opPath,opSource.replace(isolatedTargetDigest,sha(canonical(isolatedTarget))));
const blankOpPath=join(workerRoot,'native-do-isolated-blank-proof.mjs'),blankOpSource=await readFile(join(serverRoot,'relay-scheduler-worker','native-do-isolated-blank-proof.mjs'),'utf8');assert.equal(actualBlankTargetDigest,isolatedTargetDigest);assert.equal(blankOpSource.split(actualBlankTargetDigest).length,2);assert.equal(blankTargetEnabled,true);assert.equal(blankOpSource.split('export const blankTargetEnabled=true;').length,2);const disabledBlankOpPath=join(workerRoot,'disabled-blank-proof.mjs');await writeFile(disabledBlankOpPath,blankOpSource.replace(actualBlankTargetDigest,sha(canonical(isolatedTarget))).replace('export const blankTargetEnabled=true;','export const blankTargetEnabled=false;'));await writeFile(blankOpPath,blankOpSource.replace(actualBlankTargetDigest,sha(canonical(isolatedTarget))));
const disabledProvisionPath=join(workerRoot,'disabled-provision.mjs');await writeFile(disabledProvisionPath,opSource.replace(isolatedTargetDigest,sha(canonical(isolatedTarget))).replace('./native-do-isolated-blank-proof.mjs','./disabled-blank-proof.mjs'));
const {validateBlankProofPlan,proveIsolatedBlankSource,sealBlankProof}=await import(pathToFileURL(blankOpPath));
const {validateProvisionPlan,provisionIsolatedNativeDo,sealProvisionReport,preflightBlankArtifactDownload}=await import(pathToFileURL(opPath));
const wrapKey='f'.repeat(64);
const blankCode=Buffer.from('export default {fetch(){return new Response(\"synthetic blank\")}};\n');
const blankPin={name:'index.js',bytes:blankCode.length,sha256:sha(blankCode),observedAt:t-3000};
const proofRunId='41',blankWrap='c'.repeat(64),artifactDigest='a'.repeat(64),artifactId=44444;
const owner=isolatedTarget.reviewerId,envId=55555,repo='almogmaman12/Ytm-r',origin='https://'+isolatedTarget.workerName+'.'+isolatedTarget.accountSubdomain+'.workers.dev',workerId='2'.repeat(32),ns='3'.repeat(32),oid='e'.repeat(64),d1='1'.repeat(8)+'-1111-4111-8111-'+'1'.repeat(12),d2='2'.repeat(8)+'-2222-4222-8222-'+'2'.repeat(12),v1='3'.repeat(8)+'-3333-4333-8333-'+'3'.repeat(12),v2='4'.repeat(8)+'-4444-4444-8444-'+'4'.repeat(12),d0='5'.repeat(8)+'-5555-4555-8555-'+'5'.repeat(12);
const flags=['isolatedOnly','syntheticOnly','freePlanVerified','scopedTokenVerified','zeroApplicationDatabaseBindingsVerified','noProductionCredentialsVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','soleWriterVerified','cleanupPlanApproved'];
const pem=()=>generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'});
const keys={authorityPrivate:pem(),floorPrivate:pem(),appPrivate:pem(),journalKey:'1'.repeat(64),QUAL_TOKEN:'2'.repeat(64),QUAL_RATE_ROOT:'d'.repeat(64),NATIVE_AUTHORITY_READ_KEY:'3'.repeat(64),NATIVE_AUTHORITY_CAS_KEY:'4'.repeat(64),NATIVE_APP_LOG_READ_KEY:'5'.repeat(64),NATIVE_APP_LOG_APPEND_KEY:'6'.repeat(64)};
const syntheticKeys=JSON.stringify(keys),githubToken='github-token-'.repeat(3),editorToken='editor-token-'.repeat(3),readerToken='reader-token-'.repeat(3);
async function readerFixture(historical=false){
 const observedAt=historical?t-15*60000-2000:t-4000,trafficEvidence={observedAt,invocations:0,receiptDigest:sha(canonical({domain:'YTM-NATIVE-DO-BLANK-TRAFFIC-EVIDENCE-V1',targetDigest:sha(canonical(isolatedTarget)),versionId:isolatedTarget.blankVersion,observedAt,invocations:0}))};
 const p={format:'ytmr-native-do-isolated-blank-proof-v2',sourceSha:source,target:isolatedTarget,scope:'Individual Workers Content Read-Only',readerTokenDigest:sha(readerToken),wrapKeyDigest:sha(blankWrap),readerIssuedAt:historical?t-180000:t-5000,readerExpiresAt:t+900000,issuedAt:historical?t-179000:t-4000,expiresAt:t+900000,reviewNonce:'b'.repeat(64),environmentId:envId,trafficEvidence,...Object.fromEntries(['isolatedOnly','freePlanVerified','scopedTokenVerified','soleWriterVerified','environmentRulesVerified','adminBypassDisabledVerified','cleanupPlanApproved'].map(k=>[k,true]))};
 const staticPlan=canonical(p),env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/'+blankWorkflow+'@refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:source,GITHUB_RUN_ID:proofRunId,EXPECTED_SOURCE_SHA:source,EXPECTED_PLAN_DIGEST:sha(staticPlan),GITHUB_ACTOR:'github-actions[bot]',GITHUB_TRIGGERING_ACTOR:'github-actions[bot]'};
 const context=validateBlankProofPlan(staticPlan,env,historical?t-170000:t);return {staticPlan,env,context};
}
async function fixture(historical=false){
 const rf=await readerFixture(historical),pin={...blankPin,observedAt:historical?t-170000:blankPin.observedAt},blankReceipt=sealBlankProof({report:{status:'blank_source_readback_review_pending',state:{providerGets:5,sourceMethod:'immutable_modules',stage:'native_main_recheck'},source:{...pin,contentBase64:blankCode.toString('base64'),workerId,versionId:isolatedTarget.blankVersion,deploymentId:d0},planDigest:rf.context.digest,productionEligible:false},wrapKey:blankWrap,staticPlan:rf.staticPlan,env:rf.env});
 const proof={...pin,workerId,deploymentId:d0,readerRunId:proofRunId,readerPlan:rf.staticPlan,artifactId,artifactDigest,receiptDigest:sha(blankReceipt)};
 const blankSource={...proof,evidenceDigest:sha(canonical({domain:'YTM-NATIVE-DO-BLANK-SOURCE-EVIDENCE-V2',targetDigest:sha(canonical(isolatedTarget)),versionId:isolatedTarget.blankVersion,...pin,readerRunId:proofRunId,readerPlanDigest:rf.context.digest,artifactId,artifactDigest,receiptDigest:proof.receiptDigest,workerId,deploymentId:d0}))};
 const currentTrafficEvidence={observedAt:t-1000,invocations:0,receiptDigest:sha(canonical({domain:'YTM-NATIVE-DO-CURRENT-BLANK-TRAFFIC-EVIDENCE-V1',targetDigest:sha(canonical(isolatedTarget)),workerId,versionId:isolatedTarget.blankVersion,deploymentId:d0,sourceSha256:pin.sha256,observedAt:t-1000,invocations:0}))};
 const tmp=await mkdtemp(join(tmpdir(),'ytmr-provision-test-'));let artifact;try{artifact=await buildQualificationArtifact({serverRoot,outputDir:tmp,checkoutSha:source});}finally{await rm(tmp,{recursive:true,force:true});}
 const plan={format:'ytmr-native-do-isolated-provision-v5',sourceSha:source,artifactDigest:artifact.digest,qualificationId:'7'.repeat(64),target:isolatedTarget,blankSource,currentTrafficEvidence,keysDigest:sha(syntheticKeys),wrapKeyDigest:sha(wrapKey),editorTokenDigest:sha(editorToken),readerTokenDigest:sha(readerToken),editorIssuedAt:t-2000,readerIssuedAt:rf.context.p.readerIssuedAt,editorExpiresAt:t+900000,readerExpiresAt:t+900000,issuedAt:t-1000,expiresAt:t+900000,quota:{remainingWorkerRequests:99999,remainingDoRequests:99999,remainingDoReadRows:4999999,remainingDoWriteRows:99999,remainingStorageBytes:4999999999,remainingDurationMs:999999,periodResetAt:t+86400000,observedAt:t-1000,receiptDigest:'9'.repeat(64)},reviewNonce:'8'.repeat(64),environmentId:envId,scope:'Individual Workers Editor and Content Read-Only',rateKeyProof:qualificationRateKeyProof({QUAL_MODE:'discover',QUAL_ID:'7'.repeat(64),QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT}),...Object.fromEntries(flags.map(k=>[k,true]))};
 const staticPlan=canonical(plan),env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/native-do-isolated-provision.yml@refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:source,GITHUB_RUN_ID:'42',EXPECTED_SOURCE_SHA:source,EXPECTED_PLAN_DIGEST:sha(staticPlan),GITHUB_ACTOR:'github-actions[bot]',GITHUB_TRIGGERING_ACTOR:'github-actions[bot]'};
 const context=validateProvisionPlan(staticPlan,env,t);return {staticPlan,env,context,rf,blankReceipt};
}
function mock(fx,{badReview=false,badBlank=false,badNamespace=false,unknownUpload=false,advance=false,badRateProof=false,badInitialDeployment=false,initialProviderError=false,badInitialReadback=false,badBlankCode=false,badBlankName=false,badPriorRun=false,badPriorReview=false,badPriorArtifact=false,badPriorJob=false,badArtifactTime=false,badBlankEnv=undefined,blankLegacy=false,blankDrift=false,discoveryWorkerFault=null}={}){
 let active=isolatedTarget.blankVersion,deployment=d0,uploads=0,patch=false,blankDeployRead=0;const versions=new Map(),calls=[],mutations=[];
 const response=x=>new Response(JSON.stringify(x),{status:200});
 const iso=x=>new Date(Math.floor(x/1000)*1000).toISOString().replace('.000Z','Z'),obs=fx.context.p.blankSource.observedAt;
 const cf=x=>response({success:true,result:x});
 const w=()=>({id:workerId,name:isolatedTarget.workerName,subdomain:{url:origin,enabled:true,previews_enabled:false},logpush:false,observability:{enabled:!patch},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}});
 const fetchImpl=async(url,opts)=>{
 calls.push({url,method:opts.method});assert.equal(opts.redirect,'error');
 if(url.startsWith('https://api.github.com/')){
 assert.equal(opts.headers.Authorization,'Bearer '+githubToken);
 if(url.endsWith('/actions/runs/'+proofRunId))return response({id:Number(proofRunId),head_sha:source,head_branch:'main',head_repository:{full_name:repo},repository:{full_name:repo},path:blankWorkflow,event:'workflow_dispatch',run_attempt:1,status:'completed',conclusion:badPriorRun?'failure':'success',actor:{login:'github-actions[bot]',type:'Bot'},triggering_actor:{login:'github-actions[bot]',type:'Bot'},display_title:'Isolated native DO blank proof '+fx.rf.context.digest,created_at:iso(obs-400),run_started_at:iso(obs-300),updated_at:iso(obs+700)});
 if(url.endsWith('/actions/runs/'+proofRunId+'/approvals'))return response([{state:'approved',user:{id:owner},environments:[{id:envId,name:blankEnvironment}],comment:badPriorReview?'wrong':fx.rf.context.review}]);
 if(url.endsWith('/actions/runs/'+proofRunId+'/jobs?per_page=10'))return response({total_count:1,jobs:[{id:9999,run_id:Number(proofRunId),run_attempt:1,head_sha:source,name:'blank-proof',status:'completed',conclusion:'success',started_at:iso(badPriorJob?obs+2000:obs-100),completed_at:iso(obs+600)}]});
 if(url.endsWith('/actions/runs/'+proofRunId+'/artifacts?per_page=10'))return response({total_count:1,artifacts:[{id:artifactId,name:'isolated-native-do-blank-readback-'+proofRunId,expired:false,size_in_bytes:1000,created_at:iso(badArtifactTime?obs-10000:obs+300),digest:'sha256:'+(badPriorArtifact?'0'.repeat(64):artifactDigest)}]});
 if(url.endsWith('/approvals'))return response([{state:'approved',user:{id:owner},environments:[{id:envId,name:'isolated-native-do-provisioning'}],comment:badReview?'wrong':fx.context.review}]);
 if(url.endsWith('/git/ref/heads/main'))return response({ref:'refs/heads/main',object:{type:'commit',sha:advance?'b'.repeat(40):source}});
 if(url.endsWith('/git/commits/'+source))return response({sha:source,verification:{verified:true,reason:'valid'}});
 }else if(url.startsWith('https://api.cloudflare.com/')){
 const path=url.split('/workers/').slice(1).join('/workers/'); // strip account workers prefix only
 if(opts.method==='GET'){
 assert.equal(opts.headers.Authorization,'Bearer '+readerToken);
 if(path==='workers/'+isolatedTarget.workerName||path==='workers/'+workerId){const r=w();if(uploads===1&&discoveryWorkerFault)discoveryWorkerFault(r);return cf(r);}
 if(path.endsWith('/deployments?page=1&per_page=1'))return cf({deployments:[{id:blankDrift&&++blankDeployRead===2?d1:deployment,versions:[{version_id:badBlank?'6'.repeat(36):(badInitialDeployment&&uploads===1?isolatedTarget.blankVersion:active),percentage:100}]}]});
 if(path.endsWith('/schedules'))return cf({schedules:[]});
 if(path.endsWith('/versions/latest'))return cf({id:isolatedTarget.blankVersion});
 if(path===('scripts/'+isolatedTarget.workerName+'/settings'))return cf({bindings:[]});
 if(blankLegacy&&path===('scripts/'+isolatedTarget.workerName)){const f=new FormData();f.append('index.js',new Blob([blankCode],{type:'application/javascript+module'}),'index.js');return new Response(f);}
 if(blankLegacy&&path.includes('/versions/'+isolatedTarget.blankVersion))return cf({id:isolatedTarget.blankVersion,main_module:'index.js'});
 if(path.includes('/versions/'+isolatedTarget.blankVersion))return cf({id:isolatedTarget.blankVersion,main_module:'index.js',bindings:[],...(badBlankEnv===undefined?{}:{env:badBlankEnv}),modules:[{name:badBlankName?'wrong.js':'index.js',content_type:'application/javascript+module',content_base64:(badBlankCode?Buffer.from('x'.repeat(blankCode.length)):blankCode).toString('base64')}]});
 if(path.includes('/versions/')){const v=versions.get(path.split('/versions/')[1].split('?')[0]);return cf(badInitialReadback&&uploads===1?{...v,migration_tag:'wrong'}:v);}
 }else{
 assert.equal(opts.headers.Authorization,'Bearer '+editorToken);
 if(opts.method==='PUT'){
  assert.equal(path,'scripts/'+isolatedTarget.workerName);assert.equal(opts.headers['Content-Type'],undefined);assert(opts.body instanceof FormData);
  uploads++;assert.equal(uploads,1);const metadata=JSON.parse(await opts.body.get('metadata').text());mutations.push({path,method:'PUT'});
  assert.deepEqual(metadata.migrations,{new_tag:'v1',new_sqlite_classes:['IsolatedQualificationAuthority']});assert.equal(metadata.main_module,'relay-scheduler-worker/native-do-isolated-qualification-worker.mjs');assert.equal(metadata.observability.enabled,false);assert.equal(metadata.logpush,false);assert.deepEqual(metadata.tail_consumers,[]);assert.equal(metadata.modules,undefined);
  const modules=[];for(const [name,file] of opts.body){if(name==='metadata')continue;const bytes=Buffer.from(await file.arrayBuffer());assert.deepEqual(bytes,await readFile(join(serverRoot,name)));modules.push({name,content_type:file.type,content_base64:bytes.toString('base64')});}
  assert.equal(modules.length,7);if(unknownUpload)throw Error('unknown mocked result');if(initialProviderError)return new Response(JSON.stringify({success:false,errors:[{code:10211,message:keys.QUAL_TOKEN}]}),{status:400});
  const safe=metadata.bindings.map(b=>b.type==='secret_text'?{type:b.type,name:b.name}:b.type==='durable_object_namespace'?{...b,namespace_id:ns}:b);
  versions.set(v1,{...metadata,modules,bindings:safe,id:v1,migration_tag:'v1'});active=v1;deployment=d1;return cf({id:isolatedTarget.workerName,migration_tag:'v1'});
 }
 const body=JSON.parse(opts.body);mutations.push({path,method:opts.method,body});
 if(opts.method==='PATCH'){assert.equal(path,'workers/'+workerId);patch=true;assert.equal(body.observability.enabled,false);return cf(w());}
 if(path==='workers/'+workerId+'/versions'){
 uploads++;assert.equal(uploads,2);const id=v2;assert.equal(body.modules.length,7);assert.equal(body.migrations,undefined);
 const safe=body.bindings.map(b=>b.type==='secret_text'?{type:b.type,name:b.name}:b.type==='durable_object_namespace'?{...b,namespace_id:badNamespace&&uploads===2?'9'.repeat(32):ns}:b);
 versions.set(id,{...body,bindings:safe,id,migration_tag:'v1'});return cf({id});
 }
 if(path==='scripts/'+isolatedTarget.workerName+'/deployments'){
 assert.equal(uploads,2);assert.deepEqual(body.versions,[{version_id:v2,percentage:100}]);assert.equal(body.strategy,'percentage');active=v2;deployment=d2;return cf({id:d2});
 }
 }
 }else if(url===origin+'/qualification/native-do/v1/discover'){
 assert.equal(opts.method,'POST');assert.equal(opts.headers['x-qualification-token'],keys.QUAL_TOKEN);assert.equal(active,v1);return response({version:1,objectId:oid,storageInitialized:false,rateKeyProof:badRateProof?{...fx.context.p.rateKeyProof,commitments:{admin:'9'.repeat(64)}}:fx.context.p.rateKeyProof});
 }
 throw Error('unexpected mock call');
 };
 return {fetchImpl,calls,mutations};
}
async function run(fx,m){return provisionIsolatedNativeDo({...fx,serverRoot,githubToken,editorToken,readerToken,syntheticKeys,wrapKey,priorBlankWrapKey:blankWrap,fetchImpl:m.fetchImpl,now:()=>t});}
test('provision one isolated discovery + active version, native review and exact provider readback only, no plaintext in evidence',async()=>{
 const f=await fixture(),m=mock(f),r=await run(f,m);assert.equal(r.status,'provisioned_readback_verified_review_pending',JSON.stringify(r.state));assert.equal(r.state.versionsUploaded,2);assert.equal(r.state.deploymentsCreated,2);assert.equal(r.state.workerRequests,1);assert.equal(r.state.metadataGets,16);assert.equal(m.mutations.length,4);assert.deepEqual(m.mutations.map(x=>x.method),['PATCH','PUT','POST','POST']);assert.equal(r.productionEligible,false);assert.equal(r.hostedQualificationComplete,false);const p=JSON.parse(r.functionalPlan);assert.equal(p.resource.workerId,workerId);assert.equal(p.resource.namespaceId,ns);assert.equal(p.resource.objectId,oid);assert.equal(p.resource.versionId,v2);assert.equal(p.resource.deploymentId,d2);assert.equal(p.rateKeyProof.commitments.admin,f.context.p.rateKeyProof.commitments.admin);assert.equal(Object.keys(p.rateKeyProof.commitments).length,3);assert.equal(sha(r.functionalPlan),r.planDigest);
 const json=JSON.stringify(r);for(const secret of [githubToken,editorToken,readerToken,keys.authorityPrivate,keys.floorPrivate,keys.appPrivate,keys.QUAL_TOKEN,keys.QUAL_RATE_ROOT,keys.NATIVE_AUTHORITY_READ_KEY,keys.NATIVE_AUTHORITY_CAS_KEY,keys.NATIVE_APP_LOG_READ_KEY,keys.NATIVE_APP_LOG_APPEND_KEY,keys.journalKey])assert.equal(json.includes(secret),false);
});
test('bad native review or advanced main does not contact Cloudflare',async()=>{for(const options of [{badReview:true},{advance:true}]){const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.some(c=>!c.url.startsWith('https://api.github.com/')),false);assert.equal(m.mutations.length,0);}});
test('blank version drift prevents mutation; unknown upload never retried; active namespace mismatch fails closed',async()=>{for(const options of [{badBlank:true},{unknownUpload:true},{badNamespace:true}]){const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.functionalPlan,undefined);assert.equal(options.badBlank===true?m.mutations.length===0:options.unknownUpload===true?r.state.versionsUploaded===1:r.state.versionsUploaded===2,true);}});
test('wrong plan digest/self-review actor cannot get any request',async()=>{const f=await fixture(),m=mock(f);f.env.GITHUB_ACTOR='almogmaman12';const r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.length,0);});
test('provision dispatcher rejects nonowner before network',async()=>{let calls=0;await assert.rejects(dispatchIsolatedNativeDoProvision({env:{GITHUB_TOKEN:githubToken,EXPECTED_SOURCE_SHA:source,EXPECTED_PLAN_DIGEST:'3'.repeat(64)},fetchImpl:async()=>{calls++;throw Error('unexpected');}}));assert.equal(calls,0);});
test('provider credential substitution stops before GitHub or Cloudflare; lifetime cannot exceed twenty minutes',async()=>{
 const f=await fixture(),m=mock(f);const report=await provisionIsolatedNativeDo({...f,serverRoot,githubToken,editorToken:'wrong-editor-token-'.repeat(3),readerToken,syntheticKeys,wrapKey,priorBlankWrapKey:blankWrap,fetchImpl:m.fetchImpl,now:()=>t});assert.equal(report.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.length,0);
 const bad=JSON.parse(f.staticPlan);bad.editorIssuedAt=t-600000;const raw=canonical(bad);assert.throws(()=>validateProvisionPlan(raw,{...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},t));
});

test('production immutable target rejects fixture tuple; encrypted report authenticates header and contains no account, Worker, key or functional plan plaintext',async()=>{
 const f=await fixture();assert.throws(()=>productionValidator(f.staticPlan,f.env,t));
 const r=await run(f,mock(f));assert.equal(r.status,'provisioned_readback_verified_review_pending');
 const sealed=sealProvisionReport({report:r,wrapKey,staticPlan:f.staticPlan,env:f.env}),e=JSON.parse(sealed);
 for(const v of [isolatedTarget.account,isolatedTarget.workerName,isolatedTarget.blankVersion,workerId,ns,oid,r.functionalPlan,wrapKey,keys.journalKey,editorToken,readerToken])assert.equal(sealed.includes(v),false);
 function open(header,key=wrapKey){const dec=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),Buffer.from(e.iv,'base64'));dec.setAAD(Buffer.from(canonical(header)));dec.setAuthTag(Buffer.from(e.tag,'base64'));return JSON.parse(Buffer.concat([dec.update(Buffer.from(e.ciphertext,'base64')),dec.final()]));}
 assert.deepEqual(open(e.aad),r);assert.throws(()=>open({...e.aad,runId:'43'}));assert.throws(()=>open(e.aad,'0'.repeat(64)));
});

test('public commitment exact domain/KDF, salt binding, no secret field, and native seed wire digest unchanged',async()=>{
 const f=await fixture(),m=mock(f),r=await run(f,m);assert.equal(r.status,'provisioned_readback_verified_review_pending');const p=JSON.parse(r.functionalPlan);
 assert.equal(p.format,'ytmr-native-do-isolated-functional-plan-v3');
 const builtSeed=buildSyntheticQualification({qualificationId:p.qualificationId,origin,objectId:p.resource.objectId,issuedAt:p.issuedAt,expiresAt:p.expiresAt,keys});
 assert.equal(p.seedDigest,builtSeed.vars.QUAL_SEED_DIGEST);
 const expected=pbkdf2Sync(canonical(builtSeed.vars),'YTM-NATIVE-DO-PUBLIC-BINDINGS-COMMITMENT-V2:'+p.qualificationId,600000,32,'sha256').toString('hex');
 assert.equal(p.publicBindingsDigest,expected);assert.equal(publicBindingsCommitment(builtSeed.vars,p.qualificationId),expected);
 assert.notEqual(expected,publicBindingsCommitment({...builtSeed.vars,NATIVE_AUTHORITY_DAILY_REQUESTS:'47'},p.qualificationId));
 assert.throws(()=>publicBindingsCommitment(builtSeed.vars,'8'.repeat(64)));assert.throws(()=>publicBindingsCommitment({...builtSeed.vars,QUAL_TOKEN:keys.QUAL_TOKEN},p.qualificationId));
});

test('setup validates exact versioned rate-key proof and rejects stale or mismatched actual discovery before second upload',async()=>{
 const f=await fixture(),m=mock(f,{badRateProof:true}),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.state.versionsUploaded,1);assert.equal(r.state.workerRequests,1);assert.equal(r.functionalPlan,undefined);
 const legacy=JSON.parse(f.staticPlan);delete legacy.rateKeyProof;legacy.isolatedRateNamespacesVerified=true;const raw=canonical(legacy);assert.throws(()=>validateProvisionPlan(raw,{...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},t));
});

test('initial migration is one exact direct upload; ambiguous/rejected upload or wrong readback never retries or reaches synthetic runtime',async()=>{
 for(const options of [{unknownUpload:true},{initialProviderError:true},{badInitialDeployment:true},{badInitialReadback:true}]){
  const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.functionalPlan,undefined);assert.equal(r.state.versionsUploaded,1);assert.equal(r.state.deploymentsCreated,1);assert.equal(r.state.workerRequests,0);assert.deepEqual(m.mutations.map(x=>x.method),['PATCH','PUT']);
  if(options.initialProviderError)assert.deepEqual(r.state.providerFailure,{httpStatus:400,cloudflareCode:10211});
  if(options.unknownUpload)assert.deepEqual(r.state.providerFailure,{httpStatus:null,cloudflareCode:null});
  assert.equal(JSON.stringify(r).includes(keys.QUAL_TOKEN),false);
 }
});

test('independently reviewed exact blank module digest is mandatory before configuration patch or PUT',async()=>{
 for(const options of [{badBlankCode:true},{badBlankName:true},{badBlankEnv:null},{badBlankEnv:[]},{badBlankEnv:{unexpected:{type:'secret_text'}}}]){const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.mutations.length,0);assert.equal(r.state.workerRequests,0);}
 const f=await fixture();for(const mutate of [p=>{delete p.blankSource;},p=>{p.blankSource.evidenceDigest='f'.repeat(64);},p=>{p.blankSource.observedAt=t-20*60000;},p=>{p.format='ytmr-native-do-isolated-provision-v2';}]){const p=JSON.parse(f.staticPlan);mutate(p);const raw=canonical(p);assert.throws(()=>validateProvisionPlan(raw,{...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},t));}
});

test('Reader-only prior proof obtains exact bytes with five GETs, sealed evidence, no provider mutation or runtime',async()=>{
 const f=await readerFixture(),calls=[];const response=x=>new Response(JSON.stringify(x),{status:200});
 const fetchImpl=async(url,opts)=>{calls.push({url,method:opts.method});assert.equal(opts.method,'GET');if(url.startsWith('https://api.github.com/')){assert.equal(opts.headers.Authorization,'Bearer '+githubToken);if(url.endsWith('/approvals'))return response([{state:'approved',user:{id:owner},environments:[{id:envId,name:blankEnvironment}],comment:f.context.review}]);if(url.endsWith('/git/ref/heads/main'))return response({ref:'refs/heads/main',object:{type:'commit',sha:source}});if(url.endsWith('/git/commits/'+source))return response({sha:source,verification:{verified:true,reason:'valid'}});}
 else{assert(url.startsWith('https://api.cloudflare.com/'));assert.equal(opts.headers.Authorization,'Bearer '+readerToken);const path=url.split('/workers/').slice(1).join('/workers/');const cf=x=>response({success:true,result:x});if(path==='workers/'+isolatedTarget.workerName)return cf({id:workerId,name:isolatedTarget.workerName,subdomain:{url:origin,enabled:true},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}});if(path.endsWith('/deployments?page=1&per_page=1'))return cf({deployments:[{id:d0,versions:[{version_id:isolatedTarget.blankVersion,percentage:100}]}]});if(path.endsWith('/versions/'+isolatedTarget.blankVersion))return cf({id:isolatedTarget.blankVersion,main_module:'index.js',bindings:[]});if(path.endsWith('?include=modules'))return cf({id:isolatedTarget.blankVersion,main_module:'index.js',bindings:[],modules:[{name:'index.js',content_type:'application/javascript+module',content_base64:blankCode.toString('base64')}]});if(path.endsWith('/schedules'))return cf({schedules:[]});}throw Error('unexpected');};
 const r=await proveIsolatedBlankSource({...f,githubToken,readerToken,wrapKey:blankWrap,fetchImpl,now:()=>t});assert.equal(r.status,'blank_source_readback_review_pending');assert.equal(r.state.providerGets,5);assert.equal(r.source.contentBase64,blankCode.toString('base64'));assert.equal(r.source.sha256,sha(blankCode));assert(calls.every(c=>c.method==='GET'));assert(calls.some(c=>c.url.endsWith('/git/commits/'+source)));assert(!calls.some(c=>c.url==='https://api.github.com/repos/'+repo+'/commits/'+source));const sealed=sealBlankProof({report:r,wrapKey:blankWrap,staticPlan:f.staticPlan,env:f.env});for(const value of [blankCode.toString('base64'),readerToken,blankWrap,isolatedTarget.account,workerId])assert.equal(sealed.includes(value),false);const e=JSON.parse(sealed),dec=createDecipheriv('aes-256-gcm',Buffer.from(blankWrap,'hex'),Buffer.from(e.iv,'base64'));dec.setAAD(Buffer.from(canonical(e.aad)));dec.setAuthTag(Buffer.from(e.tag,'base64'));assert.deepEqual(JSON.parse(Buffer.concat([dec.update(Buffer.from(e.ciphertext,'base64')),dec.final()])),r);
 for(const invalidEnv of [null,[],{unexpected:{type:'secret_text'}}]){const bad=await proveIsolatedBlankSource({...f,githubToken,readerToken,wrapKey:blankWrap,now:()=>t,fetchImpl:async(url,opts)=>{const res=await fetchImpl(url,opts);if(url.includes('?include=modules')){const obj=await res.json();obj.result.env=invalidEnv;return response(obj);}return res;}});assert.equal(bad.status,'blank_source_unconfirmed');assert.equal(bad.state.providerGets,4);}
 for(const [status,code] of [[403,1000],[429,1015],[200,1001]]){const bad=await proveIsolatedBlankSource({...f,githubToken,readerToken,wrapKey:blankWrap,now:()=>t,fetchImpl:async(url,opts)=>url.includes('?include=modules')?new Response(JSON.stringify({success:false,errors:[{code,message:'private arbitrary provider text'}]}),{status}):fetchImpl(url,opts)});assert.equal(bad.status,'blank_source_unconfirmed');assert.equal(bad.state.providerGets,4);assert.equal(bad.state.providerFailure.httpStatus,status);assert.equal(bad.state.providerFailure.cloudflareCode,code);assert(!JSON.stringify(bad).includes('private arbitrary provider text'));}
 for(const errors of [[{code:10211,message:'private arbitrary text'}],null,{},'malformed']){const bad=await proveIsolatedBlankSource({...f,githubToken,readerToken,wrapKey:blankWrap,now:()=>t,fetchImpl:async(url,opts)=>url.includes('?include=modules')?new Response(JSON.stringify({success:true,result:{id:isolatedTarget.blankVersion,main_module:'index.js'},errors}),{status:200}):fetchImpl(url,opts)});assert.equal(bad.status,'blank_source_unconfirmed');assert.equal(bad.state.providerGets,4);assert.equal(bad.state.providerFailure.kind,'api');assert.equal(bad.state.providerFailure.cloudflareCode,Array.isArray(errors)?10211:null);assert(!JSON.stringify(bad).includes('private arbitrary text'));}
 let attempted=0;const invalid=await proveIsolatedBlankSource({...f,githubToken,readerToken:'wrong-reader-token-'.repeat(3),wrapKey:blankWrap,fetchImpl:async()=>{attempted++;throw Error();},now:()=>t});assert.equal(invalid.status,'blank_source_unconfirmed');assert.equal(attempted,0);await assert.rejects(dispatchIsolatedNativeDoBlankProof({env:{GITHUB_TOKEN:githubToken,EXPECTED_SOURCE_SHA:source,EXPECTED_PLAN_DIGEST:'3'.repeat(64)},fetchImpl:async()=>{attempted++;throw Error();}}));assert.equal(attempted,0);
});
test('setup rejects altered prior Reader run, native review, artifact hash or sealed receipt before provider contact',async()=>{
 for(const options of [{badPriorRun:true},{badPriorReview:true},{badPriorArtifact:true},{badReceipt:true}]){const f=await fixture(),m=mock(f,options);if(options.badReceipt)f.blankReceipt+=' ';const r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.some(c=>!c.url.startsWith('https://api.github.com/')),false);assert.equal(m.mutations.length,0);}
});

test('blank proof dispatcher is owner-started, exact signed native-main gated, one fixed bot dispatch only',async()=>{
 const f=await readerFixture(),digest=f.context.digest,run=Number(proofRunId),host='https://api.github.com/repos/'+repo+'/',calls=[];
 const env={...f.env,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/native-do-isolated-blank-proof-dispatch.yml@refs/heads/main',GITHUB_ACTOR:'almogmaman12',GITHUB_TRIGGERING_ACTOR:'almogmaman12',GITHUB_TOKEN:githubToken};
 const out=await dispatchIsolatedNativeDoBlankProof({env,fetchImpl:async(url,opts)=>{assert(url.startsWith(host));const path=url.slice(host.length);calls.push({path,method:opts.method});assert.equal(opts.headers.Authorization,'Bearer '+githubToken);let x;
 if(path==='git/ref/heads/main')x={ref:'refs/heads/main',object:{sha:source,type:'commit'}};
 else if(path==='git/commits/'+source)x={sha:source,verification:{verified:true,reason:'valid'}};
 else if(path.startsWith('actions/workflows/installation-compatibility.yml/runs?'))x={total_count:1,workflow_runs:[{head_sha:source,head_branch:'main',event:'push',repository:{full_name:repo},head_repository:{full_name:repo},path:'.github/workflows/installation-compatibility.yml',status:'completed',conclusion:'success',id:100,run_attempt:1}]};
 else if(path==='actions/runs/100/jobs?filter=all&per_page=100')x={total_count:1,jobs:[{name:'Compatibility gate',status:'completed',conclusion:'success'}]};
 else if(path.startsWith('actions/workflows/native-do-isolated-blank-proof.yml/runs?'))x={total_count:0,workflow_runs:[]};
 else if(path==='actions/workflows/native-do-isolated-blank-proof.yml/dispatches'){assert.equal(opts.method,'POST');assert.deepEqual(JSON.parse(opts.body),{ref:'main',inputs:{source_sha:source,plan_digest:digest}});x={workflow_run_id:run,run_url:host+'actions/runs/'+run,html_url:'https://github.com/'+repo+'/actions/runs/'+run};}
 else if(path==='actions/runs/'+run)x={id:run,head_sha:source,head_branch:'main',head_repository:{full_name:repo},repository:{full_name:repo},path:blankWorkflow,event:'workflow_dispatch',run_attempt:1,actor:{login:'github-actions[bot]',type:'Bot'},triggering_actor:{login:'github-actions[bot]',type:'Bot'},display_title:'Isolated native DO blank proof '+digest,status:'waiting'};else throw Error('unexpected path');
 return new Response(JSON.stringify(x),{status:200});}});
 assert.equal(out.runId,run);assert.equal(out.independentOwnerReviewRequired,true);assert.equal(out.providerCalls,0);assert.equal(calls.length,8);assert.equal(calls.filter(c=>c.method==='POST').length,1);assert(calls.some(c=>c.path==='git/commits/'+source));assert(!calls.some(c=>c.path==='commits/'+source));
});

test('Editor is strictly post-Reader source observation, at least ten minutes remain, and wrapping digests differ',async()=>{
 const f=await fixture();for(const change of [p=>{p.editorIssuedAt=p.blankSource.observedAt;},p=>{p.editorIssuedAt=p.blankSource.observedAt-1;},p=>{p.readerExpiresAt=t+550000;p.expiresAt=t+500000;p.editorExpiresAt=t+550000;const r=JSON.parse(p.blankSource.readerPlan);r.readerExpiresAt=p.readerExpiresAt;r.expiresAt=p.expiresAt;p.blankSource.readerPlan=canonical(r);},p=>{p.wrapKeyDigest=JSON.parse(p.blankSource.readerPlan).wrapKeyDigest;}]){const p=JSON.parse(f.staticPlan);change(p);const raw=canonical(p);assert.throws(()=>validateProvisionPlan(raw,{...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},t));}
});
test('prior artifact download preflight verifies canonical setup plan, native owner review, exact signed main, prior Reader run and artifact before returning fixed ID',async()=>{
 const f=await fixture(),m=mock(f);assert.equal(await preflightBlankArtifactDownload({staticPlan:f.staticPlan,env:f.env,githubToken,fetchImpl:m.fetchImpl,now:()=>t}),proofRunId);assert.equal(m.calls.length,8);assert(m.calls.every(c=>c.method==='GET'&&c.url.startsWith('https://api.github.com/')));
 for(const options of [{badReview:true},{advance:true},{badPriorRun:true},{badPriorReview:true},{badPriorArtifact:true}]){const bad=mock(f,options);await assert.rejects(preflightBlankArtifactDownload({staticPlan:f.staticPlan,env:f.env,githubToken,fetchImpl:bad.fetchImpl,now:()=>t}));assert(bad.calls.every(c=>c.method==='GET'&&c.url.startsWith('https://api.github.com/')));}
 for(const env of [{...f.env,EXPECTED_PLAN_DIGEST:'f'.repeat(64)},{...f.env,GITHUB_SHA:'b'.repeat(40)}]){const bad=mock(f);await assert.rejects(preflightBlankArtifactDownload({staticPlan:f.staticPlan,env,githubToken,fetchImpl:bad.fetchImpl,now:()=>t}));assert.equal(bad.calls.length,0);}
});

test('blank immutable optional fields use one exact settings and deployment bracket; never accept contradiction or drift',async()=>{
 const path='workers/'+workerId+'/versions/',script='scripts/'+isolatedTarget.workerName;
 const base={id:isolatedTarget.blankVersion,main_module:'index.js'},module={name:'index.js',content_type:'application/javascript+module',content_base64:blankCode.toString('base64')};
 async function trial({legacy=false,fault='',rawFault=false}={}){
  const calls=[];let latest=0;const fd=new FormData();fd.append('index.js',new Blob([blankCode],{type:'application/javascript+module'}),rawFault?'wrong.js':'index.js');const payload=new Response(fd),raw={bytes:Buffer.from(await payload.arrayBuffer()),contentType:payload.headers.get('content-type')};
  const get=async p=>{calls.push(p);
   if(p===path+isolatedTarget.blankVersion)return {...base,...(fault==='contradiction'?{bindings:[{name:'X'}]}:{})};
   if(p===path+isolatedTarget.blankVersion+'?include=modules'){if(fault==='http')throw Error('transport');return {...base,...(legacy?{}:{modules:[module]}),...(fault==='null_modules'?{modules:null}:{}),...(fault==='malformed_env'?{env:[]}:{})};}
   if(p===path+'latest')return {id:++latest===2&&fault==='changed_latest'?v1:isolatedTarget.blankVersion};
   if(p===script+'/settings')return {bindings:fault==='nonempty_settings'?[{name:'X'}]:fault==='missing_settings'?undefined:[]};
   if(p===script+'/deployments?page=1&per_page=1')return {deployments:[{id:fault==='changed_deployment'?d1:d0,versions:[{version_id:isolatedTarget.blankVersion,percentage:100}]}]};
   throw Error('unexpected');
  };
  let result;try{result=await readBlankWorkerSource({workerId,workerName:isolatedTarget.workerName,versionId:isolatedTarget.blankVersion,deploymentId:d0,get,rawGet:async p=>{calls.push(p);assert.equal(p,script);return raw;}});}catch{}
  return {result,calls};
 }
 const a=await trial();assert.equal(a.result.method,'immutable_modules_with_settings');assert.equal(a.result.name,'index.js');assert(a.result.bytes.equals(blankCode));assert.equal(a.calls.length,6);
 const b=await trial({legacy:true});assert.equal(b.result.method,'bracketed_legacy');assert(b.result.bytes.equals(blankCode));assert.equal(b.calls.length,7);
 for(const fault of ['contradiction','http','null_modules','malformed_env','nonempty_settings','missing_settings','changed_latest','changed_deployment']){const r=await trial({fault});assert.equal(r.result,undefined,fault);assert(!r.calls.includes(script));if(['http','null_modules','malformed_env'].includes(fault))assert.equal(r.calls.length,2);if(fault==='contradiction')assert.equal(r.calls.length,1);}
 assert.equal((await trial({legacy:true,rawFault:true})).result,undefined);
});

test('setup re-proves omitted original source and bindings with scoped Reader before Editor; changed deployment cannot mutate',async()=>{
 const f=await fixture(),m=mock(f,{blankLegacy:true}),r=await run(f,m);
 assert.equal(r.status,'provisioned_readback_verified_review_pending',JSON.stringify(r.state));assert.equal(r.state.metadataGets,18);assert.equal(r.state.blankSourceMethod,'bracketed_legacy');
 const denied=mock(f,{blankLegacy:true,blankDrift:true}),d=await run(f,denied);assert.equal(d.status,'provisioning_incomplete_cleanup_required');assert.equal(denied.mutations.length,0);assert.equal(d.state.workerRequests,0);
});

test('contradictory success/error envelopes stop setup readback and mutation without fallback or retry',async()=>{
 for(const errors of [[{code:10211,message:'sensitive fake text'}],null,{}]){
  const f=await fixture(),m=mock(f,{blankLegacy:true}),orig=m.fetchImpl;
  m.fetchImpl=async(url,opts)=>url.endsWith('/versions/'+isolatedTarget.blankVersion)?new Response(JSON.stringify({success:true,result:{id:isolatedTarget.blankVersion},errors}),{status:200}):orig(url,opts);
  const r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.state.metadataGets,3);assert.equal(m.mutations.length,0);assert.equal(r.state.providerFailure.cloudflareCode,Array.isArray(errors)?10211:null);assert(!JSON.stringify(r).includes('sensitive fake text'));
 }
 const f=await fixture(),m=mock(f),orig=m.fetchImpl;
 m.fetchImpl=async(url,opts)=>{const r=await orig(url,opts);if(opts.method==='PUT'){const value=await r.json();return new Response(JSON.stringify({...value,errors:[{code:10211,message:'sensitive fake text'}]}),{status:200});}return r;};
 const r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.state.versionsUploaded,1);assert.equal(r.state.workerRequests,0);assert.deepEqual(m.mutations.map(x=>x.method),['PATCH','PUT']);assert.equal(r.state.providerFailure.cloudflareCode,10211);
});

test('retired live target flag denies even exact synthetic plan before any credential or provider call',async()=>{
 const f=await readerFixture(),disabled=await import(pathToFileURL(disabledBlankOpPath));assert.equal(disabled.blankTargetEnabled,false);assert.throws(()=>disabled.validateBlankProofPlan(f.staticPlan,f.env,t));
 let calls=0;const result=await disabled.proveIsolatedBlankSource({...f,githubToken,readerToken,wrapKey:blankWrap,now:()=>t,fetchImpl:async()=>{calls++;throw Error('unexpected');}});assert.equal(result.status,'blank_source_unconfirmed');assert.equal(result.state.stage,'plan');assert.equal(calls,0);
 const setup=await fixture(),disabledSetup=await import(pathToFileURL(disabledProvisionPath));assert.throws(()=>disabledSetup.validateProvisionPlan(setup.staticPlan,setup.env,t));const setupResult=await disabledSetup.provisionIsolatedNativeDo({...setup,githubToken,readerToken,editorToken,syntheticKeys,wrapKey,serverRoot,now:()=>t,fetchImpl:async()=>{calls++;throw Error('unexpected');}});assert.equal(setupResult.status,'provisioning_incomplete_cleanup_required');assert.equal(setupResult.state.stage,'plan');assert.equal(calls,0);
});

test('historical Reader traffic may expire before setup only with fresh current signed proof and actual native job chronology',async()=>{
 const f=await fixture(true),p=f.context.p;
 assert(t-JSON.parse(p.blankSource.readerPlan).trafficEvidence.observedAt>15*60000);
 assert(p.blankSource.observedAt-JSON.parse(p.blankSource.readerPlan).trafficEvidence.observedAt<15*60000);
 assert(p.currentTrafficEvidence.observedAt>p.blankSource.observedAt);
 const m=mock(f),r=await run(f,m);assert.equal(r.status,'provisioned_readback_verified_review_pending',JSON.stringify(r.state));assert.equal(r.state.metadataGets,16);assert.equal(r.state.blankSourceMethod,'immutable_modules_with_settings');
 for(const options of [{badPriorJob:true},{badArtifactTime:true}]){const bad=mock(f,options),r=await run(f,bad);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(bad.calls.some(c=>!c.url.startsWith('https://api.github.com/')),false);assert.equal(bad.mutations.length,0);await assert.rejects(preflightBlankArtifactDownload({staticPlan:f.staticPlan,env:f.env,githubToken,fetchImpl:mock(f,options).fetchImpl,now:()=>t}));}
});
test('current traffic proof must be new and exact; stale, absent, changed identity or nonzero claims stop before any request',async()=>{
 const f=await fixture(true);
 const reseal=(p)=>{const q=p.currentTrafficEvidence,b=p.blankSource;q.receiptDigest=sha(canonical({domain:'YTM-NATIVE-DO-CURRENT-BLANK-TRAFFIC-EVIDENCE-V1',targetDigest:sha(canonical(isolatedTarget)),workerId:b.workerId,versionId:isolatedTarget.blankVersion,deploymentId:b.deploymentId,sourceSha256:b.sha256,observedAt:q.observedAt,invocations:0}));};
 for(const change of [p=>{p.currentTrafficEvidence.observedAt=t-16*60000;reseal(p);},p=>{p.currentTrafficEvidence.observedAt=p.blankSource.observedAt;reseal(p);},p=>{p.currentTrafficEvidence.invocations=1;},p=>{delete p.currentTrafficEvidence;},p=>{p.currentTrafficEvidence.receiptDigest='8'.repeat(64);}]){
  const p=JSON.parse(f.staticPlan);change(p);const raw=canonical(p),env={...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},m=mock(f),r=await run({...f,staticPlan:raw,env},m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.length,0);assert.equal(m.mutations.length,0);
 }
});
test('exact authenticated prior receipt must bind every historical source field; wrong wrap, tampered sealed content and matched-hash different timestamp deny before provider',async()=>{
 const f=await fixture(true);
 for(const priorBlankWrapKey of ['a'.repeat(64),wrapKey,undefined]){const m=mock(f),r=await provisionIsolatedNativeDo({...f,serverRoot,githubToken,editorToken,readerToken,syntheticKeys,wrapKey,priorBlankWrapKey,fetchImpl:m.fetchImpl,now:()=>t});assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.some(c=>!c.url.startsWith('https://api.github.com/')),false);}
 // A native reviewer can approve an exact plan digest, but a timestamp in
 // that plan cannot override the independently authenticated prior source.
 const p=JSON.parse(f.staticPlan),b=p.blankSource;
 const wrong=sealBlankProof({report:{status:'blank_source_readback_review_pending',state:{providerGets:5,sourceMethod:'immutable_modules',stage:'native_main_recheck'},source:{name:b.name,bytes:b.bytes,sha256:b.sha256,contentBase64:blankCode.toString('base64'),observedAt:b.observedAt-1,workerId:b.workerId,versionId:isolatedTarget.blankVersion,deploymentId:b.deploymentId},planDigest:f.rf.context.digest,productionEligible:false},wrapKey:blankWrap,staticPlan:f.rf.staticPlan,env:f.rf.env});
 b.receiptDigest=sha(wrong);b.evidenceDigest=sha(canonical({domain:'YTM-NATIVE-DO-BLANK-SOURCE-EVIDENCE-V2',targetDigest:sha(canonical(isolatedTarget)),versionId:isolatedTarget.blankVersion,name:b.name,bytes:b.bytes,sha256:b.sha256,observedAt:b.observedAt,readerRunId:b.readerRunId,readerPlanDigest:f.rf.context.digest,artifactId:b.artifactId,artifactDigest:b.artifactDigest,receiptDigest:b.receiptDigest,workerId:b.workerId,deploymentId:b.deploymentId}));
 const raw=canonical(p),env={...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},context=validateProvisionPlan(raw,env,t),m=mock({...f,context}),r=await run({...f,staticPlan:raw,env,context,blankReceipt:wrong},m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.state.stage,'blank_source_provenance');assert.equal(m.calls.some(c=>!c.url.startsWith('https://api.cloudflare.com/')),true);assert.equal(m.calls.some(c=>c.url.startsWith('https://api.cloudflare.com/')),false);assert.equal(m.mutations.length,0);
});

test('prior artifact wrap cannot be reused as any synthetic secret, even with a matching reviewed key bundle digest',async()=>{
 const f=await fixture(),p=JSON.parse(f.staticPlan),reused=JSON.stringify({...keys,journalKey:blankWrap});p.keysDigest=sha(reused);const raw=canonical(p),env={...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},m=mock(f);
 const r=await provisionIsolatedNativeDo({...f,staticPlan:raw,env,serverRoot,githubToken,editorToken,readerToken,syntheticKeys:reused,wrapKey,priorBlankWrapKey:blankWrap,fetchImpl:m.fetchImpl,now:()=>t});
 assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.state.stage,'plan');assert.equal(m.calls.length,0);
});


test('native setup signature gate uses lightweight Git Data for large signed main commits in both preflight and full review',async()=>{
 const f=await fixture(),gh='https://api.github.com/repos/'+repo+'/',heavyPath=gh+'commits/'+source,lightPath=gh+'git/commits/'+source;
 // The observed failure shape was a signed 49-file merge commit with >256KiB
 // in file patches, below preflight's 512KiB cap. Never request that payload.
 const heavy={sha:source,commit:{verification:{verified:true,reason:'valid'}},files:Array.from({length:49},(_,i)=>({filename:'fixture-'+i,patch:'x'.repeat(7611)}))};
 assert(Buffer.byteLength(JSON.stringify(heavy))>256*1024);assert(Buffer.byteLength(JSON.stringify(heavy))<512*1024);
 const valid={sha:source,verification:{verified:true,reason:'valid'},tree:{sha:'b'.repeat(40)},parents:[{sha:'c'.repeat(40)}]};
 function scoped(m,light){const original=m.fetchImpl;let heavyCalls=0,lightCalls=0;m.fetchImpl=async(url,opts)=>{
   if(url===heavyPath){heavyCalls++;return new Response(JSON.stringify(heavy),{status:200});}
   if(url===lightPath){lightCalls++;return new Response(JSON.stringify(light),{status:200});}
   return original(url,opts);
  };return ()=>({heavyCalls,lightCalls});}
 const pre=mock(f),preCounts=scoped(pre,valid);assert.equal(await preflightBlankArtifactDownload({staticPlan:f.staticPlan,env:f.env,githubToken,fetchImpl:pre.fetchImpl,now:()=>t}),proofRunId);assert.deepEqual(preCounts(),{heavyCalls:0,lightCalls:1});
 const full=mock(f,{badPriorRun:true}),fullCounts=scoped(full,valid),r=await run(f,full);
 assert.equal(r.state.stage,'blank_source_provenance');assert.equal(r.state.metadataGets,0);assert.equal(r.state.workerRequests,0);assert.equal(r.state.mutationAttempted,false);assert.deepEqual(fullCounts(),{heavyCalls:0,lightCalls:1});
 for(const malformed of [{sha:'b'.repeat(40),verification:valid.verification},{sha:source},{sha:source,verification:{verified:false,reason:'valid'}},{sha:source,verification:{verified:true,reason:'invalid'}},{sha:source,commit:{verification:valid.verification}}, {...valid,unexpected:'x'.repeat(256*1024)}]){
  const m=mock(f),counts=scoped(m,malformed),result=await run(f,m);assert.equal(result.state.stage,'native_review');assert.equal(result.state.metadataGets,0);assert.equal(result.state.workerRequests,0);assert.equal(result.state.mutationAttempted,false);assert.deepEqual(counts(),{heavyCalls:0,lightCalls:1});
  if(Buffer.byteLength(JSON.stringify(malformed))<=256*1024){const missing=mock(f),nc=scoped(missing,malformed);await assert.rejects(preflightBlankArtifactDownload({staticPlan:f.staticPlan,env:f.env,githubToken,fetchImpl:missing.fetchImpl,now:()=>t}));assert.deepEqual(nc(),{heavyCalls:0,lightCalls:1});}
 }
});


test('discovery post-deploy diagnostic identifies exact static Worker predicate, no runtime or extra mutation',async()=>{
 for(const [step,fault] of [
  ['worker_identity',w=>{w.name='never-log-provider-value';}],
  ['worker_origin',w=>{w.subdomain.url='https://never-log-provider-value.invalid';}],
  ['worker_tail_consumers',w=>{w.tail_consumers=[{}];}],
  ['worker_references',w=>{w.references.durable_objects=[{worker_name:'never-log-provider-value'}];}],
  ['worker_observability',w=>{w.observability.enabled=true;}],
 ]){const f=await fixture(),m=mock(f,{discoveryWorkerFault:fault}),r=await run(f,m);
  assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.state.stage,'discovery_upload');assert.equal(r.state.discoveryReadbackStep,step);
  assert.equal(r.cleanup.namespaceId,ns);assert.equal(r.cleanup.discoveryVersion,v1);assert.equal(r.cleanup.activeVersion,null);assert.equal(r.state.workerRequests,0);
  assert.equal(r.state.versionsUploaded,1);assert.deepEqual(m.mutations.map(x=>x.method),['PATCH','PUT']);assert(!JSON.stringify(r.state).includes('never-log-provider-value'));
 }
});
