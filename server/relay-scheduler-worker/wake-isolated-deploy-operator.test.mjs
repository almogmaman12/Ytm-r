import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createDecipheriv,generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {canonicalWakeReviewPlan} from './wake-isolated-version-operator.mjs';
import {makeWakeHostedReviewComment,runWakeHostedOperator,wakeReviewModuleInputs} from './wake-isolated-deploy-operator.mjs';
const tick=1800000000000,id=n=>String(n).repeat(32),sha=x=>createHash('sha256').update(x).digest('hex'),key='d'.repeat(64);
const flags=Object.fromEntries(['isolatedOnly','freeOnly','syntheticOnly','scopedTokenVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','blankWorkerVerified','soleWriterVerified'].map(x=>[x,true]));
const repo='almogmaman12/Ytm-r',env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/wake-isolated-deploy.yml@refs/heads/main',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'123',GITHUB_SHA:'a'.repeat(40),WAKE_OPERATION:'discover'};
const a={...flags,format:'ytmr-wake-hosted-operator-v1',operation:'discover',scope:'Individual Workers Content Read-Only',account:id(1),workerName:'ytmr-wake-qualification-disposable',accountSubdomain:'fictional',issuedAt:tick-100,expiresAt:tick+600000,sha:env.GITHUB_SHA,environmentId:1,reviewerId:7,reviewNonce:'f'.repeat(64),receiptKeyDigest:sha(key)};
const worker={id:id(2),name:a.workerName,subdomain:{url:'https://'+a.workerName+'.fictional.workers.dev',enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}};
const versionId='12345678-aaaa-bbbb-cccc-123456789012',deploymentId='12345678-aaaa-bbbb-cccc-123456789013',newVersionId='12345678-aaaa-bbbb-cccc-123456789014',newDeploymentId='12345678-aaaa-bbbb-cccc-123456789015';
const deployment={deployments:[{id:deploymentId,versions:[{percentage:100,version_id:versionId}]}]};
const blank={id:versionId,bindings:[]};
function pair(){const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});return {privateKey:JSON.stringify(privateKey.export({format:'jwk'})),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex')};}
const issuer=pair(),broker=pair(),owner=pair(),values={WAKE_QUALIFICATION_TOKEN:'e'.repeat(64),WAKE_QUALIFICATION_ISSUER_PRIVATE:issuer.privateKey,WAKE_QUALIFICATION_BROKER_PRIVATE:broker.privateKey};
const modules=await Promise.all(wakeReviewModuleInputs.map(async name=>({name,sha256:sha(await readFile(new URL('./'+name,import.meta.url)))})));
const v={WAKE_QUALIFICATION_ENABLED:'isolated-p256-v1',WAKE_QUALIFICATION_ID:id(4),WAKE_QUALIFICATION_EXPIRES_AT:String(a.expiresAt),WAKE_QUALIFICATION_ORIGIN:worker.subdomain.url,SCOPE:id(5),INSTANCE:id(6),OWNER_SCOPE:id(7),ROLE:'native',OWNER:owner.raw,ISSUER:issuer.raw,BROKER:broker.raw,CREDENTIAL:'abc',PASSKEY:'abc',OWNER_ORIGIN:'https://fictional.invalid'};
const deploy={...a,operation:'deploy',scope:'Individual Workers Editor',workerId:worker.id,blankVersionId:versionId,blankDeploymentId:deploymentId,vars:v,modules,secretDigests:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,sha(v)]))};
function harness({d=false,mutate=()=>{},lost=false,invalidReview=false,githubToken='g'.repeat(24),cloudToken='c'.repeat(24)}={}){
 const p=d?deploy:a,e={...env,WAKE_OPERATION:p.operation},raw=canonicalWakeReviewPlan(p),comment=makeWakeHostedReviewComment({staticPlan:raw,env:e,now:()=>tick}),calls=[];let uploaded=null,active=false;
 const fetchImpl=async(url,opt)=>{calls.push({url,method:opt.method});
  if(url.startsWith('https://api.github.com/'))return Response.json([{state:'approved',user:{id:a.reviewerId},environments:[{id:a.environmentId,name:d?'isolated-wake-upload':'isolated-wake-discovery'}],comment:invalidReview?'forged':comment}]);
  let result;if(opt.method==='POST'&&url.includes('/versions?')){uploaded=JSON.parse(opt.body);assert.equal(uploaded.bindings.filter(x=>x.type==='durable_object_namespace').length,1);assert.equal(uploaded.migrations.new_sqlite_classes[0],'WakeQualification');if(lost)throw Error('lost');result={id:newVersionId};}
  else if(opt.method==='POST'&&url.endsWith('/deployments')){active=true;assert.deepEqual(JSON.parse(opt.body),{strategy:'percentage',versions:[{percentage:100,version_id:newVersionId}]});result={id:newDeploymentId,versions:[{percentage:100,version_id:newVersionId}]};}
  else if(url.includes('/versions/'+newVersionId)){result={id:newVersionId,main_module:uploaded.main_module,compatibility_date:'2026-12-25',compatibility_flags:[],modules:uploaded.modules,bindings:uploaded.bindings.map(x=>x.type==='secret_text'?{name:x.name,type:x.type}:x.type==='durable_object_namespace'&&active?{...x,namespace_id:id(3)}:x),...(active?{migration_tag:'v1'}:{migrations:uploaded.migrations})};}
  else if(url.includes('/versions/'))result=blank;
  else if(url.includes('/deployments?'))result=active?{deployments:[{id:newDeploymentId,versions:[{percentage:100,version_id:newVersionId}]}]}:deployment;
  else if(url.endsWith('/schedules'))result={schedules:[]};else result=worker;
  result=structuredClone(result);mutate(result,url,opt);return Response.json({success:true,result});
 };
 return {raw,calls,run:()=>runWakeHostedOperator({staticPlan:raw,env:e,githubToken,cloudToken,receiptKey:key,secretValues:values,fetchImpl,now:()=>tick})};
}
function decrypt(r,raw){const b=Buffer.from(r.sealedReceipt,'base64url'),d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(0,12));d.setAAD(Buffer.from('YTM-WAKE-HOSTED-RECEIPT-V1:'+sha(raw)));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]));}
test('exact name discovery requires review, leaves all provider calls read-only, seals exact IDs',async()=>{const h=harness();const r=await h.run();assert.equal(r.status,'ok');assert.deepEqual(decrypt(r,h.raw),{workerId:worker.id,deploymentId,versionId,workerName:a.workerName});assert(h.calls.every(c=>c.method==='GET'));const bad=harness({invalidReview:true});assert.equal((await bad.run()).status,'review_record_unconfirmed');assert.equal(bad.calls.length,1);});
test('initial upload + one exact deployment only after verified blank, no forced creation or replay',async()=>{const h=harness({d:true});const r=await h.run();assert.equal(r.status,'ok');assert.deepEqual(decrypt(r,h.raw),{workerName:a.workerName,workerId:worker.id,namespaceId:id(3),deploymentId:newDeploymentId,versionId:newVersionId});assert.equal(h.calls.filter(x=>x.method==='POST').length,2);
 const lost=harness({d:true,lost:true});const failure=await lost.run();assert.equal(failure.status,'upload_unconfirmed');assert.equal(failure.cleanupRequired,true);assert.equal(lost.calls.filter(x=>x.method==='POST').length,1);
 const invalid=harness({d:true,mutate:(r,url)=>{if(url.endsWith('/schedules'))r.schedules.push({cron:'* * * * *'});}});assert.notEqual((await invalid.run()).status,'ok');assert.equal(invalid.calls.filter(x=>x.method==='POST').length,0);
});

test('name discovery accepts bounded opaque long native GitHub token but not unsafe headers or oversized provider token',async()=>{
 const ok=harness({githubToken:'g'.repeat(8192)});assert.equal((await ok.run()).status,'ok');
 for(const [opts,status] of [[{githubToken:'g'.repeat(8193)},'review_github_token_unconfirmed'],[{githubToken:'g'.repeat(600)+'\n'},'review_github_token_unconfirmed'],[{cloudToken:'c'.repeat(513)},'review_provider_token_unconfirmed']]){
  const h=harness(opts);assert.equal((await h.run()).status,status);assert.equal(h.calls.length,0);
 }
});
