import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createDecipheriv,generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {canonicalWakeReviewPlan} from './wake-isolated-version-operator.mjs';
import {makeWakeHostedReviewComment,runWakeHostedOperator,preflightWakeBlankArtifactDownload,wakeReviewModuleInputs} from './wake-isolated-deploy-operator.mjs';
const tick=1800000000000,id=n=>String(n).repeat(32),sha=x=>createHash('sha256').update(x).digest('hex'),key='d'.repeat(64);
const flags=Object.fromEntries(['isolatedOnly','freeOnly','syntheticOnly','scopedTokenVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','blankWorkerVerified','soleWriterVerified'].map(x=>[x,true]));
const repo='almogmaman12/Ytm-r',env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/wake-isolated-deploy.yml@refs/heads/main',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'123',GITHUB_ACTOR_ID:'7',GITHUB_SHA:'a'.repeat(40),WAKE_OPERATION:'discover'};
const a={...flags,format:'ytmr-wake-hosted-operator-v1',operation:'discover',reviewPolicy:'owner-native-read-only',scope:'Individual Workers Content Read-Only',account:id(1),workerName:'ytmr-wake-qualification-disposable',accountSubdomain:'fictional',issuedAt:tick-100,expiresAt:tick+600000,sha:env.GITHUB_SHA,environmentId:1,reviewerId:7,reviewNonce:'f'.repeat(64),receiptKeyDigest:sha(key)};
const worker={id:id(2),name:a.workerName,subdomain:{url:'https://'+a.workerName+'.fictional.workers.dev',enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}};
const versionId='12345678-aaaa-bbbb-cccc-123456789012',deploymentId='12345678-aaaa-bbbb-cccc-123456789013',newVersionId='12345678-aaaa-bbbb-cccc-123456789014',newDeploymentId='12345678-aaaa-bbbb-cccc-123456789015';
const deployment={deployments:[{id:deploymentId,versions:[{percentage:100,version_id:versionId}]}]};
const blankSource=Buffer.from('export default {fetch(){return new Response("blank");}}');
const blank={id:versionId,bindings:[],main_module:'blank.js',modules:[{name:'blank.js',content_type:'application/javascript+module',content_base64:blankSource.toString('base64')}]};
const blankCodeDigest=sha(canonicalWakeReviewPlan({mainModule:'blank.js',moduleSha256:sha(blankSource)}));
function pair(){const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});return {privateKey:JSON.stringify(privateKey.export({format:'jwk'})),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex')};}
const issuer=pair(),broker=pair(),owner=pair(),values={WAKE_QUALIFICATION_TOKEN:'e'.repeat(64),WAKE_QUALIFICATION_ISSUER_PRIVATE:issuer.privateKey,WAKE_QUALIFICATION_BROKER_PRIVATE:broker.privateKey};
const modules=await Promise.all(wakeReviewModuleInputs.map(async name=>({name,sha256:sha(await readFile(new URL('./'+name,import.meta.url)))})));
const v={WAKE_QUALIFICATION_ENABLED:'isolated-p256-v1',WAKE_QUALIFICATION_ID:id(4),WAKE_QUALIFICATION_EXPIRES_AT:String(a.expiresAt),WAKE_QUALIFICATION_ORIGIN:worker.subdomain.url,SCOPE:id(5),INSTANCE:id(6),OWNER_SCOPE:id(7),ROLE:'native',OWNER:owner.raw,ISSUER:issuer.raw,BROKER:broker.raw,CREDENTIAL:'abc',PASSKEY:'abc',OWNER_ORIGIN:'https://fictional.invalid'};
const {reviewPolicy:discoveryOnly,...base}=a;
const readerFixture='r'.repeat(24);
const priorEnv={...env,GITHUB_RUN_ID:'122'},readerPlan=canonicalWakeReviewPlan(a),priorComment=makeWakeHostedReviewComment({staticPlan:readerPlan,env:priorEnv,now:()=>tick});
const identityDigest=sha(canonicalWakeReviewPlan({workerName:a.workerName,workerId:worker.id,versionId,deploymentId}));
const blankReceiptFixture=Buffer.concat([Buffer.from(identityDigest,'hex'),Buffer.alloc(61,7)]).toString('base64url');
const deploy={...base,environmentId:2,operation:'deploy',scope:'Individual Workers Editor',workerId:worker.id,blankVersionId:versionId,blankDeploymentId:deploymentId,blankCodeDigest,blankSourceProof:{format:'ytmr-wake-blank-source-proof-v2',runId:'122',sha:env.GITHUB_SHA,receiptDigest:sha(blankReceiptFixture),documentDigest:sha(readerPlan),reviewCommentDigest:sha(priorComment),readerPlan,artifactId:87,artifactDigest:'a'.repeat(64),moduleName:'blank.js',moduleSha256:sha(blankSource),sourceMethod:'immutable_modules'},readbackScope:'Individual Workers Content Read-Only',readbackTokenDigest:sha(readerFixture),vars:v,modules,secretDigests:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,sha(v)]))};
function harness({d=false,mutate=()=>{},lost=false,errorResponse=null,invalidReview=false,legacy=null,versionResponse=null,priorFault=()=>{},githubToken='g'.repeat(24),cloudToken='c'.repeat(24)}={}){
 const p=d?deploy:a,e={...env,WAKE_OPERATION:p.operation},raw=canonicalWakeReviewPlan(p),comment=makeWakeHostedReviewComment({staticPlan:raw,env:e,now:()=>tick}),calls=[];let uploaded=null,active=false;
 const fetchImpl=async(url,opt)=>{calls.push({url,method:opt.method});
  if(url.startsWith('https://api.github.com/')){
   let data;const owner={id:a.reviewerId,login:'almogmaman12'};
   if(url.endsWith('/runs/122'))data={id:122,head_sha:a.sha,head_branch:'main',repository:{full_name:repo},head_repository:{full_name:repo},path:'.github/workflows/wake-isolated-deploy.yml',event:'workflow_dispatch',run_attempt:1,status:'completed',conclusion:'success',actor:owner,triggering_actor:owner,display_title:'Isolated wake owner read-only discovery'};
   else if(url.endsWith('/runs/122/approvals'))data=[{state:'approved',user:owner,environments:[{id:a.environmentId,name:'isolated-wake-discovery'}],comment:priorComment}];
   else if(url.endsWith('/runs/122/artifacts?per_page=10'))data={total_count:1,artifacts:[{id:87,name:'isolated-wake-blank-readback-122',expired:false,size_in_bytes:1234,digest:'sha256:'+deploy.blankSourceProof.artifactDigest}]};
   else data=[{state:'approved',user:{id:a.reviewerId},environments:[{id:p.environmentId,name:d?'isolated-wake-upload':'isolated-wake-discovery'}],comment:invalidReview?'forged':comment}];
   priorFault(data,url);return Response.json(data);
  }
  if(d)assert.equal(opt.headers.Authorization,'Bearer '+(opt.method==='PUT'?cloudToken:readerFixture));
  else assert.equal(opt.headers.Authorization,'Bearer '+cloudToken);
  if(opt.method==='GET'&&url.endsWith('/scripts/'+a.workerName)){
   assert.equal(opt.headers.Accept,'multipart/form-data');
   if(legacy)return legacy();
   return Response.json({success:false,result:null,errors:[{code:10007}]},{status:404});
  }
  if(versionResponse&&url.endsWith('/versions/'+versionId+'?include=modules'))return versionResponse();
  let result;if(opt.method==='PUT'){
    assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/scripts/'+a.workerName);
    assert.ok(opt.body instanceof FormData);assert.equal(Object.hasOwn(opt.headers,'Content-Type'),false);
    const metadata=opt.body.get('metadata');assert.equal(metadata.type,'application/json');uploaded=JSON.parse(await metadata.text());
    assert.equal(uploaded.main_module,wakeReviewModuleInputs[0]);assert.deepEqual(uploaded.compatibility_flags,[]);
    assert.equal(uploaded.logpush,false);assert.deepEqual(uploaded.observability,{enabled:false});
    assert.equal(uploaded.bindings.filter(x=>x.type==='durable_object_namespace').length,1);assert.equal(uploaded.migrations.new_sqlite_classes[0],'WakeQualification');assert.deepEqual(uploaded.tail_consumers,[]);
    assert.equal([...opt.body.keys()].length,wakeReviewModuleInputs.length+1);
    uploaded.modules=await Promise.all(wakeReviewModuleInputs.map(async name=>{const m=opt.body.get(name);assert.equal(m.type,'application/javascript+module');const bytes=Buffer.from(await m.arrayBuffer());assert.equal(sha(bytes),modules.find(x=>x.name===name).sha256);return {name,content_type:m.type,content_base64:bytes.toString('base64')};}));
    if(lost)throw Error('lost');if(errorResponse)return errorResponse();
    active=true;result={id:a.workerName,migration_tag:'v1',has_modules:true,has_assets:false,logpush:false,observability:{enabled:false}};
  }
  else if(url.includes('/versions/'+newVersionId)){result={id:newVersionId,main_module:uploaded.main_module,compatibility_date:'2026-12-25',compatibility_flags:[],modules:uploaded.modules,bindings:uploaded.bindings.map(x=>x.type==='secret_text'?{name:x.name,type:x.type}:x.type==='durable_object_namespace'&&active?{...x,namespace_id:id(3)}:x),migration_tag:'v1'};}
  else if(url.endsWith('/versions/latest'))result={id:versionId};
  else if(url.endsWith('/versions/'+versionId))result={id:versionId,main_module:'blank.js'};
  else if(url.includes('/versions/'))result=blank;
  else if(url.endsWith('/settings'))result={bindings:[]};
  else if(url.includes('/deployments?'))result=active?{deployments:[{id:newDeploymentId,versions:[{percentage:100,version_id:newVersionId}]}]}:deployment;
  else if(url.endsWith('/schedules'))result={schedules:[]};else result=worker;
  result=structuredClone(result);mutate(result,url,opt);return Response.json({success:true,result});
 };
 return {raw,calls,preflight:()=>preflightWakeBlankArtifactDownload({staticPlan:raw,env:e,githubToken,fetchImpl,now:()=>tick}),run:(overrides={})=>runWakeHostedOperator({staticPlan:raw,env:e,githubToken,cloudToken,readbackToken:d?readerFixture:undefined,receiptKey:key,secretValues:values,blankReceipt:d?blankReceiptFixture:undefined,fetchImpl,now:()=>tick,...overrides})};
}
function decrypt(r,raw,context=env){const b=Buffer.from(r.sealedReceipt,'base64url'),identityDigest=b.subarray(0,32).toString('hex'),d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(32,44));d.setAAD(Buffer.from(canonicalWakeReviewPlan({domain:'YTM-WAKE-HOSTED-RECEIPT-V2',documentDigest:sha(raw),run:context.GITHUB_RUN_ID,attempt:'1',sha:context.GITHUB_SHA,identityDigest})));d.setAuthTag(b.subarray(44,60));const result=JSON.parse(Buffer.concat([d.update(b.subarray(60)),d.final()]));assert.equal(identityDigest,sha(canonicalWakeReviewPlan({workerName:result.workerName,workerId:result.workerId,versionId:result.versionId,deploymentId:result.deploymentId})));return result;}
test('exact name discovery requires review, leaves all provider calls read-only, seals exact IDs',async()=>{const h=harness();const r=await h.run();assert.equal(r.status,'ok');const proof=decrypt(r,h.raw);assert.equal(proof.workerId,worker.id);assert.equal(proof.deploymentId,deploymentId);assert.equal(proof.versionId,versionId);assert.equal(proof.workerName,a.workerName);assert.equal(proof.blankCodeDigest,blankCodeDigest);assert.equal(proof.blankSourceProof.format,'ytmr-wake-blank-source-proof-v2');assert.equal(proof.blankSourceProof.moduleContentBase64,blankSource.toString('base64'));assert.equal(proof.blankSourceProof.moduleSha256,sha(blankSource));assert.equal(proof.blankSourceProof.runId,env.GITHUB_RUN_ID);assert.equal(proof.blankSourceProof.sha,env.GITHUB_SHA);assert.equal(proof.blankSourceProof.documentDigest,sha(h.raw));assert(!JSON.stringify(r).includes(blankSource.toString('base64')));assert.throws(()=>decrypt(r,h.raw,{...env,GITHUB_RUN_ID:'999'}));assert(h.calls.every(c=>c.method==='GET'));const bad=harness({invalidReview:true});assert.equal((await bad.run()).status,'review_record_unconfirmed');assert.equal(bad.calls.length,1);});
test('one exact atomic migration deployment after reviewed immutable blank, no forced creation or replay',async()=>{const h=harness({d:true});const r=await h.run();assert.equal(r.status,'ok');assert.deepEqual(decrypt(r,h.raw),{workerName:a.workerName,workerId:worker.id,namespaceId:id(3),deploymentId:newDeploymentId,versionId:newVersionId});assert.equal(h.calls.filter(x=>x.method==='PUT').length,1);
 const lost=harness({d:true,lost:true});const failure=await lost.run();assert.equal(failure.status,'initial_direct_deploy_unconfirmed');assert.equal(failure.cleanupRequired,true);assert.equal(lost.calls.filter(x=>x.method==='PUT').length,1);
 const invalid=harness({d:true,mutate:(r,url)=>{if(url.endsWith('/schedules'))r.schedules.push({cron:'* * * * *'});}});assert.notEqual((await invalid.run()).status,'ok');assert.equal(invalid.calls.filter(x=>x.method!=='GET').length,0);
});

test('name discovery accepts bounded opaque long native GitHub token but not unsafe headers or oversized provider token',async()=>{
 const ok=harness({githubToken:'g'.repeat(8192)});assert.equal((await ok.run()).status,'ok');
 for(const [opts,status] of [[{githubToken:'g'.repeat(8193)},'review_github_token_unconfirmed'],[{githubToken:'g'.repeat(600)+'\n'},'review_github_token_unconfirmed'],[{cloudToken:'c'.repeat(513)},'review_provider_token_unconfirmed']]){
  const h=harness(opts);assert.equal((await h.run()).status,status);assert.equal(h.calls.length,0);
 }
});

test('blank modern binding omission requires explicit scoped settings and stable latest version; no absent-to-empty',async()=>{
 const fallback=harness({mutate:(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))delete r.bindings;}});
 assert.equal((await fallback.run()).status,'ok');assert.equal(fallback.calls.filter(c=>c.url.endsWith('/settings')).length,1);assert.equal(fallback.calls.filter(c=>c.url.endsWith('/versions/latest')).length,2);
 const explicitMap=harness({mutate:(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules')){delete r.bindings;r.env={};}}});
 assert.equal((await explicitMap.run()).status,'ok');assert.equal(explicitMap.calls.filter(c=>c.url.endsWith('/settings')).length,0);
 for(const change of [(r,url)=>{if(url.endsWith('/settings'))delete r.bindings;},(r,url)=>{if(url.endsWith('/settings'))r.bindings=[{name:'bad',type:'d1'}];},(r,url)=>{if(url.endsWith('/versions/latest'))r.id=newVersionId;}]){
  const h=harness({mutate:(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))delete r.bindings;change(r,url);}});assert.notEqual((await h.run()).status,'ok');
  assert(h.calls.every(c=>c.method==='GET'));
 }
 const conflicting=harness({mutate:(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))r.env={bad:{type:'d1'}};}});assert.notEqual((await conflicting.run()).status,'ok');assert(!conflicting.calls.some(c=>c.url.endsWith('/settings')));
});

test('narrow owner-native policy applies only to read-only discovery and binds actual actor',async()=>{
 const h=harness();assert.equal((await h.run({env:{...env,GITHUB_ACTOR_ID:'8'}})).status,'review_plan_unconfirmed');assert.equal(h.calls.length,0);
 const injected=harness({d:true});assert.equal((await injected.run({staticPlan:canonicalWakeReviewPlan({...deploy,reviewPolicy:'owner-native-read-only'})})).status,'review_plan_unconfirmed');assert.equal(injected.calls.length,0);
});

test('blank fallback denies contradictory latest-before/after metadata, even with explicit empty settings',async()=>{
 for(const ordinal of [1,2])for(const bad of [{bindings:[{name:'bad',type:'d1'}]},{bindings:null},{env:{bad:{type:'d1'}}},{env:null},{env:[]},{migration_tag:'v1'},{migration_tag:false},{migrations:{new_sqlite_classes:['Other']}},{assets:{}},{containers:[{}]},{exports:{Other:{type:'durable-object'}}},{exports_reconciliation:{created:['Other']}}]){
  let latest=0;const h=harness({mutate:(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))delete r.bindings;if(url.endsWith('/versions/latest')&&++latest===ordinal)Object.assign(r,bad);}});
  assert.notEqual((await h.run()).status,'ok');assert(h.calls.every(c=>c.method==='GET'));
 }
 const settingsMigration=harness({mutate:(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))delete r.bindings;if(url.endsWith('/settings'))r.migrations={new_tag:'v1'};}});
 assert.notEqual((await settingsMigration.run()).status,'ok');assert(settingsMigration.calls.every(c=>c.method==='GET'));
});

test('prior independently reviewed blank digest and latest exact code required before one mutation',async()=>{
 for(const fault of [
   (r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))r.modules[0].content_base64=Buffer.from('changed').toString('base64');},
   (r,url)=>{if(url.endsWith('/versions/latest'))r.id=newVersionId;},
   (r,url)=>{if(url.endsWith('/versions/latest'))r.bindings=[{name:'bad',type:'d1'}];},
   (r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules'))delete r.modules;},
 ]){const h=harness({d:true,mutate:fault});assert.notEqual((await h.run()).status,'ok');assert(h.calls.every(c=>c.method==='GET'));}
 const h=harness({d:true});assert.equal((await h.run({staticPlan:canonicalWakeReviewPlan({...deploy,blankCodeDigest:'not-a-digest'})})).status,'review_plan_unconfirmed');assert.equal(h.calls.length,0);
});
test('numeric-only provider status and code on rejected mutation, never message/body/secret and no retry',async()=>{
 const sensitive='fixture-secret-no-logging';const h=harness({d:true,errorResponse:()=>Response.json({success:false,result:null,errors:[{code:10211,message:sensitive},{code:10079,message:sensitive},{code:10211},{code:'12345'},{code:-7},{code:1000000},{code:99.5},{code:10021},{code:7003}],untrusted:sensitive},{status:400})});
 const r=await h.run();assert.deepEqual(r,{status:'initial_direct_deploy_unconfirmed',productionEligible:false,cleanupRequired:true,requests:h.calls.length,providerHttpStatus:400,providerErrorCodes:[10211,10079,10021]});
 assert.equal(h.calls.filter(x=>x.method!=='GET').length,1);assert(!JSON.stringify(r).includes(sensitive));
 const malformed=harness({d:true,errorResponse:()=>new Response(sensitive,{status:503})});
 const m=await malformed.run();assert.equal(m.providerHttpStatus,503);assert.equal(Object.hasOwn(m,'providerErrorCodes'),false);assert(!JSON.stringify(m).includes(sensitive));assert.equal(malformed.calls.filter(x=>x.method!=='GET').length,1);
 const envelope=harness({d:true,errorResponse:()=>Response.json({success:false,result:null,errors:[{code:10079,message:sensitive}]})});
 const e=await envelope.run();assert.equal(e.providerHttpStatus,200);assert.deepEqual(e.providerErrorCodes,[10079]);assert(!JSON.stringify(e).includes(sensitive));
 const oversized=harness({d:true,errorResponse:()=>new Response('x'.repeat(17000),{status:429})});const o=await oversized.run();assert.equal(o.providerHttpStatus,429);assert.equal(Object.hasOwn(o,'providerErrorCodes'),false);
});
test('script ACK is not proof: wrong script, migration, unchanged active view or incorrect bytes cannot qualify',async()=>{
 for(const fault of [
   (r,url,opt)=>{if(opt.method==='PUT')r.id='other';},
   (r,url,opt)=>{if(opt.method==='PUT')delete r.migration_tag;},
   (r,url)=>{if(url.includes('/versions/'+newVersionId))r.modules[0].content_base64='YQ==';},
   (r,url)=>{if(url.includes('/versions/'+newVersionId))r.bindings.find(x=>x.type==='durable_object_namespace').namespace_id=null;},
 ]){const h=harness({d:true,mutate:fault});const r=await h.run();assert.notEqual(r.status,'ok');assert.equal(r.cleanupRequired,true);assert.equal(h.calls.filter(c=>c.method!=='GET').length,1);}
});

test('mutation uses independently pinned distinct Reader; Editor never reads',async()=>{
 for(const v of [undefined,'c'.repeat(24),'g'.repeat(24),'z'.repeat(24)]){
  const h=harness({d:true});const r=await h.run({readbackToken:v});assert.equal(r.status,'review_readback_token_unconfirmed');assert.equal(h.calls.length,0);
 }
 const h=harness();assert.equal((await h.run({readbackToken:readerFixture})).status,'review_readback_token_unconfirmed');assert.equal(h.calls.length,0);
 const ok=harness({d:true});assert.equal((await ok.run()).status,'ok');assert.equal(ok.calls.filter(c=>c.method!=='GET').length,1);
});

test('provider exact 200, same URL/cache, no contradictory success or unknown post-deploy env',async()=>{
 const badStatus=harness({d:true,errorResponse:()=>Response.json({success:true,result:{}},{status:201})});assert.equal((await badStatus.run()).status,'initial_direct_deploy_unconfirmed');
 const conflict=harness({d:true,errorResponse:()=>Response.json({success:true,result:{},errors:[{code:10079}]})});assert.equal((await conflict.run()).status,'initial_direct_deploy_unconfirmed');
 for(const fault of [
  (r,url)=>{if(url.includes('/versions/'+newVersionId))r.env={bad:{type:'d1'}};},
  (r,url)=>{if(url.includes('/versions/'+newVersionId))r.bindings.find(x=>x.type==='durable_object_namespace').namespace_id=worker.id;},
  (r,url)=>{if(url.includes('/versions/'+newVersionId))r.bindings.find(x=>x.type==='durable_object_namespace').namespace_id=a.account;},
 ]){const h=harness({d:true,mutate:fault});const r=await h.run();assert.equal(r.status,'deployment_readback_unconfirmed');assert.equal(r.cleanupRequired,true);}
 const base=harness();const result=await base.run({fetchImpl:async(url,opt)=>{assert.equal(opt.cache,'no-store');return Object.defineProperty(Response.json({}), 'url',{value:url+'-wrong'});}});assert.equal(result.status,'review_http_unconfirmed');
});

test('official version env mirror and omitted zero flags accepted; contradictory mirrors and malformed flags rejected',async()=>{
 const mirror=r=>Object.fromEntries(r.bindings.map(({name,...b})=>[name,b]));
 const yes=harness({d:true,mutate:(r,url)=>{if(url.includes('/versions/'+newVersionId)){r.env=mirror(r);delete r.compatibility_flags;}}});assert.equal((await yes.run()).status,'ok');
 for(const change of [r=>{r.env=mirror(r);delete r.env.OWNER;},r=>{r.env=mirror(r);r.env.extra={type:'plain_text',text:'x'};},r=>{r.env=mirror(r);r.env.OWNER={type:'plain_text',text:'bad'};},r=>{r.env=mirror(r);r.env.WAKE_QUALIFICATION_TOKEN={type:'secret_text',text:'leaked'};},r=>{r.env=null;},r=>{r.compatibility_flags=null;},r=>{r.compatibility_flags=['unexpected'];}]){const h=harness({d:true,mutate:(r,url)=>{if(url.includes('/versions/'+newVersionId))change(r);}});const r=await h.run();assert.equal(r.status,'deployment_readback_unconfirmed');assert.equal(r.cleanupRequired,true);}
});

test('bare immutable GET first, omission-only bounded exact multipart and stable deployment; no HTTP error retry',async()=>{
 const omission=(r,url)=>{if(url.endsWith('/versions/'+versionId+'?include=modules')){delete r.modules;delete r.bindings;}};
 const raw=()=>{const f=new FormData();f.append('blank.js',new Blob([blankSource],{type:'application/javascript+module'}),'blank.js');return new Response(f);};
 const h=harness({d:true,mutate:omission,legacy:raw});const r=await h.run();assert.equal(r.status,'ok');assert.equal(h.calls.length,26);assert.equal(h.calls.filter(c=>c.method==='PUT').length,1);assert.equal(h.calls.filter(c=>c.method==='GET'&&c.url.endsWith('/scripts/'+a.workerName)).length,1);
 const read=harness({mutate:omission,legacy:raw});const rd=await read.run();assert.equal(rd.status,'ok');assert.equal(read.calls.length,13);assert.equal(decrypt(rd,read.raw).blankCodeDigest,blankCodeDigest);
 for(const response of [()=>Response.json({success:false,result:null,errors:[{code:10000,message:'private'}]},{status:403}),()=>Response.json({success:true,result:{id:versionId,modules:null}})]){const bad=harness({d:true,versionResponse:response,legacy:raw});const br=await bad.run();assert.notEqual(br.status,'ok');assert.equal(br.cleanupRequired,false);assert(!bad.calls.some(c=>c.url.endsWith('/scripts/'+a.workerName)));}
 for(const response of [()=>new Response(blankSource,{headers:{'Content-Type':'application/javascript'}}),()=>{const f=new FormData();f.append('wrong.js',new Blob([blankSource],{type:'application/javascript+module'}),'wrong.js');return new Response(f);},()=>{const f=new FormData();f.append('blank.js',new Blob([blankSource],{type:'application/javascript+module'}),'blank.js');f.append('blank.js',new Blob([blankSource],{type:'application/javascript+module'}),'blank.js');return new Response(f);},()=>{const f=new FormData();f.append('blank.js',new Blob([Buffer.from('changed')],{type:'application/javascript+module'}),'blank.js');return new Response(f); }]){const bad=harness({d:true,mutate:omission,legacy:response});const br=await bad.run();assert.notEqual(br.status,'ok');assert.equal(br.cleanupRequired,false);assert(!bad.calls.some(c=>c.method==='PUT'));}
});

test('upload native plan requires sealed prior discovery provenance and exact blank module hash',async()=>{
 for(const proof of [{...deploy.blankSourceProof,sha:'f'.repeat(40)},{...deploy.blankSourceProof,runId:env.GITHUB_RUN_ID},{...deploy.blankSourceProof,moduleSha256:'9'.repeat(64)},{...deploy.blankSourceProof,receiptDigest:'x'},{...deploy.blankSourceProof,extra:true}]){const h=harness({d:true});const r=await h.run({staticPlan:canonicalWakeReviewPlan({...deploy,blankSourceProof:proof})});assert.equal(r.status,'review_plan_unconfirmed');assert.equal(h.calls.length,0);}
});

test('exact prior native run/approval/artifact and sealed frame verified before any cloud request',async()=>{
 const h=harness({d:true});assert.equal(await h.preflight(),'122');assert.equal(h.calls.length,4);assert(h.calls.every(c=>c.url.startsWith('https://api.github.com/')));
 for(const f of [(r,u)=>{if(u.endsWith('/runs/122'))r.run_attempt=2;},(r,u)=>{if(u.endsWith('/runs/122'))r.actor={id:8,login:'other'};},(r,u)=>{if(u.endsWith('/runs/122/approvals'))r[0].bypassed=true;},(r,u)=>{if(u.endsWith('/runs/122/artifacts?per_page=10'))r.artifacts[0].digest='sha256:'+'f'.repeat(64);},(r,u)=>{if(u.endsWith('/runs/122/artifacts?per_page=10'))r.total_count=2;}]){const bad=harness({d:true,priorFault:f});const r=await bad.run();assert.equal(r.status,'prior_discovery_provenance_unconfirmed');assert(bad.calls.every(c=>c.url.startsWith('https://api.github.com/')));}
 const bad=harness({d:true});assert.equal((await bad.run({blankReceipt:'forged'})).status,'prior_discovery_receipt_unconfirmed');assert.equal(bad.calls.length,1);
});


test('post-deploy diagnostic is bounded static predicate and path only, original strict denial and single PUT preserved',async()=>{
 const cases=[
  ['version_module_shape',(r,url)=>{if(url.includes('/versions/'+newVersionId))delete r.modules;}],
  ['version_module_digest',(r,url)=>{if(url.includes('/versions/'+newVersionId))r.modules[0].content_base64='YQ==';}],
  ['version_binding_shape',(r,url)=>{if(url.includes('/versions/'+newVersionId))delete r.bindings;}],
  ['version_namespace_shape',(r,url)=>{if(url.includes('/versions/'+newVersionId))r.bindings.find(b=>b.type==='durable_object_namespace').namespace_id=null;}],
  ['version_migration_tag',(r,url)=>{if(url.includes('/versions/'+newVersionId))delete r.migration_tag;}],
  ['version_env_mirror',(r,url)=>{if(url.includes('/versions/'+newVersionId))r.env={unexpected:{text:'never-log-provider-value'}};}],
  ['active_deployment_shape',(r,url)=>{if(url.includes('/deployments?')&&r.deployments[0].id===newDeploymentId)r.deployments.push(deployment.deployments[0]);}],
 ];
 for(const [step,mutate] of cases){const h=harness({d:true,mutate});const r=await h.run();assert.equal(r.status,'deployment_readback_unconfirmed');assert.equal(r.readbackStep,step);assert.equal(r.blankSourceMethod,'immutable_modules');assert.equal(r.cleanupRequired,true);assert.equal(h.calls.filter(x=>x.method==='PUT').length,1);assert(!JSON.stringify(r).includes('never-log-provider-value'));}
 let uploaded=false;const h=harness({d:true,mutate:(r,url,opt)=>{if(opt.method==='PUT')uploaded=true;if(url.endsWith('/versions/'+versionId+'?include=modules'))delete r.bindings;if(uploaded&&url.endsWith('/workers/'+worker.id))r.references.durable_objects=[{worker_name:'never-log-provider-value'}];}});
 const r=await h.run();assert.equal(r.status,'deployment_readback_unconfirmed');assert.equal(r.blankSourceMethod,'immutable_modules_with_settings');assert.equal(r.readbackStep,'worker_references');assert.equal(r.requests,23);assert.equal(h.calls.filter(x=>x.method==='PUT').length,1);assert(!JSON.stringify(r).includes('never-log-provider-value'));
});
