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
const sha=x=>createHash('sha256').update(x).digest('hex'),t=Date.now(),source='a'.repeat(40),serverRoot=dirname(dirname(fileURLToPath(import.meta.url)));
// Unit-only fixture uses a different immutable tuple and substituted pin in a
// temporary copy. Production module remains untouched and rejects this tuple.
const isolatedTarget={account:'b'.repeat(32),workerName:'ytmr-do-qualification-synthetic',accountSubdomain:'synthetic',blankVersion:'98765432-1234-4321-8123-987654321234',functionalEnvironmentId:4444,reviewerId:3333};
const fixtureRoot=await mkdtemp(join(tmpdir(),'ytmr-provision-pin-fixture-'));const workerRoot=join(fixtureRoot,'relay-scheduler-worker');await mkdir(workerRoot);
after(async()=>rm(fixtureRoot,{recursive:true,force:true}));
for(const name of ['native-do-isolated-qualification-plan.mjs','native-do-isolated-hosted-functional.mjs','native-do-isolated-qualification-worker.mjs','native-do-isolated-qualification-fixture.mjs','native-independent-authority-do.mjs','native-independent-application-log-do.mjs'])await copyFile(join(serverRoot,'relay-scheduler-worker',name),join(workerRoot,name));
for(const name of ['cloud-witness-journal.mjs','cloud-native-write-log-protocol.js','cloud-portable.js'])await copyFile(join(serverRoot,name),join(fixtureRoot,name));
const opPath=join(workerRoot,'native-do-isolated-provision.mjs'),opSource=await readFile(join(serverRoot,'relay-scheduler-worker','native-do-isolated-provision.mjs'),'utf8');assert.equal(opSource.split(isolatedTargetDigest).length,2);
await writeFile(opPath,opSource.replace(isolatedTargetDigest,sha(canonical(isolatedTarget))));
const {validateProvisionPlan,provisionIsolatedNativeDo,sealProvisionReport}=await import(pathToFileURL(opPath));
const wrapKey='f'.repeat(64);
const blankCode=Buffer.from('export default {fetch(){return new Response(\"synthetic blank\")}};\n');
const blankPin={name:'index.js',bytes:blankCode.length,sha256:sha(blankCode),observedAt:t-3000};
const blankSource={...blankPin,evidenceDigest:sha(canonical({domain:'YTM-NATIVE-DO-BLANK-SOURCE-EVIDENCE-V1',source:'authenticated-cloudflare-dashboard-exact-source',targetDigest:sha(canonical(isolatedTarget)),versionId:isolatedTarget.blankVersion,...blankPin}))};
const owner=isolatedTarget.reviewerId,envId=55555,repo='almogmaman12/Ytm-r',origin='https://'+isolatedTarget.workerName+'.'+isolatedTarget.accountSubdomain+'.workers.dev',workerId='2'.repeat(32),ns='3'.repeat(32),oid='e'.repeat(64),d1='1'.repeat(8)+'-1111-4111-8111-'+'1'.repeat(12),d2='2'.repeat(8)+'-2222-4222-8222-'+'2'.repeat(12),v1='3'.repeat(8)+'-3333-4333-8333-'+'3'.repeat(12),v2='4'.repeat(8)+'-4444-4444-8444-'+'4'.repeat(12),d0='5'.repeat(8)+'-5555-4555-8555-'+'5'.repeat(12);
const flags=['isolatedOnly','syntheticOnly','freePlanVerified','scopedTokenVerified','zeroApplicationDatabaseBindingsVerified','noProductionCredentialsVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','soleWriterVerified','cleanupPlanApproved'];
const pem=()=>generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'});
const keys={authorityPrivate:pem(),floorPrivate:pem(),appPrivate:pem(),journalKey:'1'.repeat(64),QUAL_TOKEN:'2'.repeat(64),QUAL_RATE_ROOT:'d'.repeat(64),NATIVE_AUTHORITY_READ_KEY:'3'.repeat(64),NATIVE_AUTHORITY_CAS_KEY:'4'.repeat(64),NATIVE_APP_LOG_READ_KEY:'5'.repeat(64),NATIVE_APP_LOG_APPEND_KEY:'6'.repeat(64)};
const syntheticKeys=JSON.stringify(keys),githubToken='github-token-'.repeat(3),editorToken='editor-token-'.repeat(3),readerToken='reader-token-'.repeat(3);
async function fixture(){
 const tmp=await mkdtemp(join(tmpdir(),'ytmr-provision-test-'));let artifact;try{artifact=await buildQualificationArtifact({serverRoot,outputDir:tmp,checkoutSha:source});}finally{await rm(tmp,{recursive:true,force:true});}
 const plan={format:'ytmr-native-do-isolated-provision-v3',sourceSha:source,artifactDigest:artifact.digest,qualificationId:'7'.repeat(64),target:isolatedTarget,blankSource,keysDigest:sha(syntheticKeys),wrapKeyDigest:sha(wrapKey),editorTokenDigest:sha(editorToken),readerTokenDigest:sha(readerToken),editorIssuedAt:t-2000,readerIssuedAt:t-2000,editorExpiresAt:t+900000,readerExpiresAt:t+900000,issuedAt:t-1000,expiresAt:t+900000,quota:{remainingWorkerRequests:99999,remainingDoRequests:99999,remainingDoReadRows:4999999,remainingDoWriteRows:99999,remainingStorageBytes:4999999999,remainingDurationMs:999999,periodResetAt:t+86400000,observedAt:t-1000,receiptDigest:'9'.repeat(64)},reviewNonce:'8'.repeat(64),environmentId:envId,scope:'Individual Workers Editor and Content Read-Only',rateKeyProof:qualificationRateKeyProof({QUAL_MODE:'discover',QUAL_ID:'7'.repeat(64),QUAL_TOKEN:keys.QUAL_TOKEN,QUAL_RATE_ROOT:keys.QUAL_RATE_ROOT}),...Object.fromEntries(flags.map(k=>[k,true]))};
 const staticPlan=canonical(plan),env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/native-do-isolated-provision.yml@refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:source,GITHUB_RUN_ID:'42',EXPECTED_SOURCE_SHA:source,EXPECTED_PLAN_DIGEST:sha(staticPlan),GITHUB_ACTOR:'github-actions[bot]',GITHUB_TRIGGERING_ACTOR:'github-actions[bot]'};
 const context=validateProvisionPlan(staticPlan,env,t);return {staticPlan,env,context};
}
function mock(fx,{badReview=false,badBlank=false,badNamespace=false,unknownUpload=false,advance=false,badRateProof=false,badInitialDeployment=false,initialProviderError=false,badInitialReadback=false,badBlankCode=false,badBlankName=false}={}){
 let active=isolatedTarget.blankVersion,deployment=d0,uploads=0,patch=false;const versions=new Map(),calls=[],mutations=[];
 const response=x=>new Response(JSON.stringify(x),{status:200});
 const cf=x=>response({success:true,result:x});
 const w=()=>({id:workerId,name:isolatedTarget.workerName,subdomain:{url:origin,enabled:true,previews_enabled:false},logpush:false,observability:{enabled:!patch},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}});
 const fetchImpl=async(url,opts)=>{
 calls.push({url,method:opts.method});assert.equal(opts.redirect,'error');
 if(url.startsWith('https://api.github.com/')){
 assert.equal(opts.headers.Authorization,'Bearer '+githubToken);
 if(url.endsWith('/approvals'))return response([{state:'approved',user:{id:owner},environments:[{id:envId,name:'isolated-native-do-provisioning'}],comment:badReview?'wrong':fx.context.review}]);
 if(url.endsWith('/git/ref/heads/main'))return response({ref:'refs/heads/main',object:{type:'commit',sha:advance?'b'.repeat(40):source}});
 if(url.endsWith('/commits/'+source))return response({sha:source,commit:{verification:{verified:true,reason:'valid'}}});
 }else if(url.startsWith('https://api.cloudflare.com/')){
 const path=url.split('/workers/').slice(1).join('/workers/'); // strip account workers prefix only
 if(opts.method==='GET'){
 assert.equal(opts.headers.Authorization,'Bearer '+readerToken);
 if(path==='workers/'+isolatedTarget.workerName||path==='workers/'+workerId)return cf(w());
 if(path.endsWith('/deployments?page=1&per_page=1'))return cf({deployments:[{id:deployment,versions:[{version_id:badBlank?'6'.repeat(36):(badInitialDeployment&&uploads===1?isolatedTarget.blankVersion:active),percentage:100}]}]});
 if(path.endsWith('/schedules'))return cf({schedules:[]});
 if(path.includes('/versions/'+isolatedTarget.blankVersion))return cf({id:isolatedTarget.blankVersion,main_module:'index.js',bindings:[],modules:[{name:badBlankName?'wrong.js':'index.js',content_type:'application/javascript+module',content_base64:(badBlankCode?Buffer.from('x'.repeat(blankCode.length)):blankCode).toString('base64')}]});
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
async function run(fx,m){return provisionIsolatedNativeDo({...fx,serverRoot,githubToken,editorToken,readerToken,syntheticKeys,wrapKey,fetchImpl:m.fetchImpl,now:()=>t});}
test('provision one isolated discovery + active version, native review and exact provider readback only, no plaintext in evidence',async()=>{
 const f=await fixture(),m=mock(f),r=await run(f,m);assert.equal(r.status,'provisioned_readback_verified_review_pending',JSON.stringify(r.state));assert.equal(r.state.versionsUploaded,2);assert.equal(r.state.deploymentsCreated,2);assert.equal(r.state.workerRequests,1);assert.equal(r.state.metadataGets,12);assert.equal(m.mutations.length,4);assert.deepEqual(m.mutations.map(x=>x.method),['PATCH','PUT','POST','POST']);assert.equal(r.productionEligible,false);assert.equal(r.hostedQualificationComplete,false);const p=JSON.parse(r.functionalPlan);assert.equal(p.resource.workerId,workerId);assert.equal(p.resource.namespaceId,ns);assert.equal(p.resource.objectId,oid);assert.equal(p.resource.versionId,v2);assert.equal(p.resource.deploymentId,d2);assert.equal(p.rateKeyProof.commitments.admin,f.context.p.rateKeyProof.commitments.admin);assert.equal(Object.keys(p.rateKeyProof.commitments).length,3);assert.equal(sha(r.functionalPlan),r.planDigest);
 const json=JSON.stringify(r);for(const secret of [githubToken,editorToken,readerToken,keys.authorityPrivate,keys.floorPrivate,keys.appPrivate,keys.QUAL_TOKEN,keys.QUAL_RATE_ROOT,keys.NATIVE_AUTHORITY_READ_KEY,keys.NATIVE_AUTHORITY_CAS_KEY,keys.NATIVE_APP_LOG_READ_KEY,keys.NATIVE_APP_LOG_APPEND_KEY,keys.journalKey])assert.equal(json.includes(secret),false);
});
test('bad native review or advanced main does not contact Cloudflare',async()=>{for(const options of [{badReview:true},{advance:true}]){const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.some(c=>!c.url.startsWith('https://api.github.com/')),false);assert.equal(m.mutations.length,0);}});
test('blank version drift prevents mutation; unknown upload never retried; active namespace mismatch fails closed',async()=>{for(const options of [{badBlank:true},{unknownUpload:true},{badNamespace:true}]){const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(r.functionalPlan,undefined);assert.equal(options.badBlank===true?m.mutations.length===0:options.unknownUpload===true?r.state.versionsUploaded===1:r.state.versionsUploaded===2,true);}});
test('wrong plan digest/self-review actor cannot get any request',async()=>{const f=await fixture(),m=mock(f);f.env.GITHUB_ACTOR='almogmaman12';const r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.length,0);});
test('provision dispatcher rejects nonowner before network',async()=>{let calls=0;await assert.rejects(dispatchIsolatedNativeDoProvision({env:{GITHUB_TOKEN:githubToken,EXPECTED_SOURCE_SHA:source,EXPECTED_PLAN_DIGEST:'3'.repeat(64)},fetchImpl:async()=>{calls++;throw Error('unexpected');}}));assert.equal(calls,0);});
test('provider credential substitution stops before GitHub or Cloudflare; lifetime cannot exceed twenty minutes',async()=>{
 const f=await fixture(),m=mock(f);const report=await provisionIsolatedNativeDo({...f,serverRoot,githubToken,editorToken:'wrong-editor-token-'.repeat(3),readerToken,syntheticKeys,wrapKey,fetchImpl:m.fetchImpl,now:()=>t});assert.equal(report.status,'provisioning_incomplete_cleanup_required');assert.equal(m.calls.length,0);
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
 for(const options of [{badBlankCode:true},{badBlankName:true}]){const f=await fixture(),m=mock(f,options),r=await run(f,m);assert.equal(r.status,'provisioning_incomplete_cleanup_required');assert.equal(m.mutations.length,0);assert.equal(r.state.workerRequests,0);}
 const f=await fixture();for(const mutate of [p=>{delete p.blankSource;},p=>{p.blankSource.evidenceDigest='f'.repeat(64);},p=>{p.blankSource.observedAt=t-20*60000;},p=>{p.format='ytmr-native-do-isolated-provision-v2';}]){const p=JSON.parse(f.staticPlan);mutate(p);const raw=canonical(p);assert.throws(()=>validateProvisionPlan(raw,{...f.env,EXPECTED_PLAN_DIGEST:sha(raw)},t));}
});
