import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';import {makeOperatorFiles,readOperatorWorker,uploadOperatorWorker} from './d1-v3-hosted-operator.mjs';
const account='a'.repeat(32),workerId='b'.repeat(32),dbIds=['1','2','3'].map(x=>x.repeat(8)+'-1111-4111-8111-111111111111'),deployment='44444444-1111-4111-8111-111111111111',version='55555555-1111-4111-8111-111111111111',old='99999999-1111-4111-8111-111111111111';
const startAt=1700000000000,endAt=startAt+600000,token='synthetic-operator-token-placeholder';
async function fixture(){const plan=await prepareD1HostedRehearsal({namespace:'c'.repeat(64),generation:'d'.repeat(64)}),files=await makeOperatorFiles({plan,account,dbIds,excludedDatabaseIds:[old],startAt,endAt,enabled:true}),config=JSON.parse(files.files['wrangler.json']);
 const worker={id:workerId,name:plan.descriptor.worker,subdomain:{url:'https://'+plan.descriptor.worker+'.synthetic.workers.dev',enabled:true,previews_enabled:false},references:Object.fromEntries(['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].map(k=>[k,[]])),logpush:false,observability:{enabled:false},tail_consumers:[]};
 const deploy={deployments:[{id:deployment,versions:[{version_id:version,percentage:100}]}]},v={id:version,main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],modules:[{name:'worker.mjs',content_type:'application/javascript+module',content_base64:Buffer.from(plan.script).toString('base64')}],bindings:[...Object.entries(config.vars).map(([name,text])=>({name,type:'plain_text',text})),...config.d1_databases.map(b=>({name:b.binding,type:'d1',database_id:b.database_id})),{name:'D1_V3_HMAC_KEY',type:'secret_text'}]};
 const calls=[],authorization={authorized:true,isolatedOnly:true,account,workerId,accountSubdomain:'synthetic',planDigest:plan.planDigest,dbIds,excludedDatabaseIds:[old],startAt,endAt,expiresAt:endAt};
 const base='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/';
 const fetchImpl=async(url,req)=>{assert.equal(req.method,'GET');assert.equal(req.redirect,'error');assert.equal(req.headers.Authorization,'Bearer '+token);calls.push(url);let result;if(url===base+'workers/'+workerId)result=worker;else if(url===base+'scripts/'+plan.descriptor.worker+'/deployments?page=1&per_page=1')result=deploy;else if(url===base+'workers/'+workerId+'/versions/'+version+'?include=modules')result=v;else throw Error('unexpected URL');return new Response(JSON.stringify({success:true,result}));};
 return {args:{plan,authorization,token,fetchImpl,now:()=>startAt+1},files,config,worker,deploy,v,calls};}
test('offline operator package is exact no-secret/no-route config and fixed SQL roundtrips only synthetic schema',async()=>{const f=await fixture();assert.equal(f.config.preview_urls,false);assert.equal(f.config.routes,undefined);assert.equal(f.config.vars.D1_V3_HMAC_KEY,undefined);assert.equal(f.files.files['worker.mjs'],f.args.plan.script);assert(!Object.values(f.files.files).some(s=>s.includes(token)));for(const role of ['app','control','authority']){const db=new DatabaseSync(':memory:');try{db.exec(f.files.files[role+'.sql']);if(role==='authority'){db.exec(f.files.files['activate-authority.sql']);assert.equal(JSON.parse(db.prepare('SELECT raw FROM v3_fixture_authority_record').get().raw).phase,'active');}}finally{db.close();}}});
test('scoped GET confirms exact active version code and bindings; no credential or raw payload returned',async()=>{const f=await fixture();const r=await readOperatorWorker(f.args);assert.equal(r.verifiedWorkerArtifact,true);assert.equal(r.productionEligible,false);assert.equal(f.calls.length,5);assert(!JSON.stringify(r).includes(token));assert.equal(r.requiresIndependentDashboardRouteAndTriggerEvidence,true);});
test('unapproved caller, extra bindings, changed module, wrong subdomain, preview and gradual deployment are rejected',async()=>{for(const mutate of [f=>f.args.authorization.authorized=false,f=>f.v.bindings.push({name:'unrelated',type:'service'}),f=>f.v.modules[0].content_base64=Buffer.from('changed').toString('base64'),f=>f.worker.subdomain.url='https://wrong.other.workers.dev',f=>f.worker.subdomain.previews_enabled=true,f=>f.deploy.deployments[0].versions[0].percentage=90,f=>f.deploy.deployments.push(structuredClone(f.deploy.deployments[0])),f=>f.deploy.deployments=[]]){const f=await fixture();mutate(f);await assert.rejects(readOperatorWorker(f.args));if(f.args.authorization.authorized===false)assert.equal(f.calls.length,0);}});
test('one-shot exact Worker upload uses only scoped token, no D1 operations, verifies readback, cannot retry unknown write',async()=>{
  const f=await fixture(),blank='66666666-1111-4111-8111-111111111111',key='f'.repeat(64);
  let uploads=0,claims=0;
  const authorization={...f.args.authorization,freeOnly:true,soleWriterVerified:true,blankWorkerVerified:true,setupQuotaVerified:true,setupQuotaDigest:'e'.repeat(64),noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,expectedBlankVersion:blank};
  const fetchImpl=async(url,req)=>{
    if(req.method==='PUT'){
      uploads++;assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/'+f.args.plan.descriptor.worker);
      const meta=JSON.parse(await req.body.get('metadata').text());assert.equal(meta.bindings.length,10);assert.equal(meta.bindings.find(x=>x.type==='secret_text').text,key);assert.equal(await req.body.get('worker.mjs').text(),f.args.plan.script);return new Response(JSON.stringify({success:true}));
    }
    if(!uploads&&url.endsWith('/deployments?page=1&per_page=1'))return new Response(JSON.stringify({success:true,result:{deployments:[{id:deployment,versions:[{version_id:blank,percentage:100}]}]}}));
    if(url.endsWith('/versions/'+blank))return new Response(JSON.stringify({success:true,result:{id:blank,bindings:[]}}));
    return f.args.fetchImpl(url,req);
  };
  const args={...f.args,authorization,key,fetchImpl,claimUpload:async()=>{claims++;return true;}};
  const r=await uploadOperatorWorker(args);assert.equal(r.verifiedWorkerArtifact,true);assert.equal(uploads,1);assert.equal(claims,1);assert(!JSON.stringify(r).includes(key));
  uploads=0;
  await assert.rejects(uploadOperatorWorker({...args,claimUpload:async()=>false}));assert.equal(uploads,0);
  await assert.rejects(uploadOperatorWorker({...args,fetchImpl:async(url,req)=>{if(req.method==='PUT'){uploads++;throw Error('ambiguous ACK');}return fetchImpl(url,req);}}));assert.equal(uploads,1);
});
test('same deployment cannot authorize upload if Worker isolation changes after durable claim',async()=>{
 const changes=[w=>w.subdomain.previews_enabled=true,w=>w.subdomain.enabled=false,w=>w.logpush=true,w=>w.observability.enabled=true,w=>w.tail_consumers.push({name:'different-tail'}),w=>w.references.domains.push({id:'different-domain'}),w=>delete w.references.queues,w=>w.id='d'.repeat(32)];
 for(const mutate of changes){
  const f=await fixture(),blank='66666666-1111-4111-8111-111111111111';
  const authorization={...f.args.authorization,freeOnly:true,soleWriterVerified:true,blankWorkerVerified:true,setupQuotaVerified:true,setupQuotaDigest:'e'.repeat(64),noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,expectedBlankVersion:blank};
  let uploads=0,claims=0,workerReads=0;
  const fetchImpl=async(url,req)=>{
   if(req.method==='PUT'){uploads++;throw Error('unexpected PUT');}
   if(url.endsWith('/deployments?page=1&per_page=1'))return new Response(JSON.stringify({success:true,result:{deployments:[{id:deployment,versions:[{version_id:blank,percentage:100}]}]}}));
   if(url.endsWith('/versions/'+blank))return new Response(JSON.stringify({success:true,result:{id:blank,bindings:[]}}));
   if(url.endsWith('/workers/'+workerId))workerReads++;
   return f.args.fetchImpl(url,req);
  };
  await assert.rejects(uploadOperatorWorker({...f.args,authorization,key:'f'.repeat(64),fetchImpl,claimUpload:async()=>{claims++;mutate(f.worker);return true;}}));
  assert.equal(claims,1);assert.equal(workerReads,2);assert.equal(uploads,0);
 }
});
test('setup artifact cannot be mistaken for final fixture and fixture replacement is pinned to exact setup deployment',async()=>{
  const f=await fixture(),{buildHostedSetup}=await import('./d1-v3-hosted-setup.mjs'),setup=await buildHostedSetup(f.args.plan);
  f.v.modules[0].content_base64=Buffer.from(setup.source).toString('base64');
  await assert.rejects(readOperatorWorker(f.args));
  const prior=await readOperatorWorker({...f.args,mode:'setup'});
  assert.equal(prior.bundleDigest,setup.sourceDigest);
  let uploads=0,claims=0;
  const setupReceipt={productionEligible:false,setupConfirmed:true,planDigest:f.args.plan.planDigest,setupDigest:f.args.plan.descriptor.setupDigest,deploymentDigest:prior.deploymentDigest,rowsRead:1,rowsWritten:1,storageBytes:4096};
  const key='f'.repeat(64),authorization={...f.args.authorization,soleWriterVerified:true,setupReceipt,setupReceiptDigest:createHash('sha256').update(JSON.stringify(setupReceipt)).digest('hex'),freeOnly:true,replaceSetupVerified:true,setupCompletedVerified:true,expectedSetupDeploymentDigest:prior.deploymentDigest,expectedSetupVersion:version,setupQuotaVerified:true,setupQuotaDigest:'e'.repeat(64),noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true};
  const fetchImpl=async(url,req)=>{
    if(req.method==='PUT'){
      uploads++;assert.equal(await req.body.get('worker.mjs').text(),f.args.plan.script);
      f.v.modules[0].content_base64=Buffer.from(f.args.plan.script).toString('base64');
      return new Response(JSON.stringify({success:true}));
    }
    return f.args.fetchImpl(url,req);
  };
  const args={...f.args,authorization,key,fetchImpl,claimUpload:async()=>{claims++;return true;}};
  await assert.rejects(uploadOperatorWorker({...args,authorization:{...authorization,expectedSetupDeploymentDigest:'1'.repeat(64)}}));
  assert.equal(uploads,0);assert.equal(claims,0);
  const result=await uploadOperatorWorker(args);
  assert.equal(result.bundleDigest,f.args.plan.descriptor.bundleDigest);assert.equal(uploads,1);assert.equal(claims,1);
});
test('setup invocation requires scoped quota, exact signed deployment, and one durable claim before a single POST',async()=>{
  const f=await fixture(),{buildHostedSetup}=await import('./d1-v3-hosted-setup.mjs'),{invokeOperatorSetup}=await import('./d1-v3-hosted-operator.mjs'),setup=await buildHostedSetup(f.args.plan);
  f.v.modules[0].content_base64=Buffer.from(setup.source).toString('base64');
  const prior=await readOperatorWorker({...f.args,mode:'setup'});
  const key='f'.repeat(64),authorization={...f.args.authorization,freeOnly:true,soleWriterVerified:true,blankDatabasesVerified:true,expectedSetupDeploymentDigest:prior.deploymentDigest,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true};
  const quota={actualProviderMetrics:true,planDigest:f.args.plan.planDigest,operationDigest:f.args.plan.descriptor.setupDigest,accountDigest:prior.accountDigest,databaseIds:dbIds,observedAt:startAt,expiresAt:startAt+500000,reservedRowsRead:100,reservedRowsWritten:100,reservedStorageBytes:10000};
  let posts=0,claims=0;
  const fetchImpl=async(url,req)=>{
    if(req.method==='POST'){posts++;assert.equal(url,prior.url);assert.match(req.headers.Authorization,/^Setup [0-9a-f]{64}$/);return new Response(JSON.stringify({ok:true,planDigest:f.args.plan.planDigest,setupDigest:f.args.plan.descriptor.setupDigest,rowsRead:4,rowsWritten:10,storageBytes:8000}));}return f.args.fetchImpl(url,req);
  };
  const args={...f.args,authorization,quota,key,fetchImpl,claimSetup:async()=>{claims++;return true;}};
  await assert.rejects(invokeOperatorSetup({...args,quota:{...quota,actualProviderMetrics:false}}));assert.equal(posts,0);assert.equal(claims,0);
  await assert.rejects(invokeOperatorSetup({...args,claimSetup:async()=>false}));assert.equal(posts,0);
  assert.equal((await invokeOperatorSetup(args)).setupConfirmed,true);assert.equal(posts,1);assert.equal(claims,1);
});
test('inspect blank uses only exact documented GET-by-name and returns immutable identifiers without unrelated listing',async()=>{
 const f=await fixture(),{inspectBlankOperatorWorker}=await import('./d1-v3-hosted-operator.mjs');
 const authorization={...f.args.authorization,freeOnly:true,blankWorkerVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true};delete authorization.workerId;
 const routes=[],fetchImpl=async(url,req)=>{
   assert.equal(req.method,'GET');routes.push(url);
   if(url.endsWith('/workers/'+f.args.plan.descriptor.worker))return new Response(JSON.stringify({success:true,result:f.worker}));
   if(url.endsWith('/versions/'+version))return new Response(JSON.stringify({success:true,result:{id:version,bindings:[]}}));
   return f.args.fetchImpl(url,req);
 };
 const args={...f.args,authorization,fetchImpl};
 const out=await inspectBlankOperatorWorker(args);assert.equal(out.workerId,workerId);assert.equal(out.expectedBlankVersion,version);assert.equal(out.verifiedBlankWorker,true);assert.equal(routes.length,5);assert.ok(routes.every(x=>!x.endsWith('/workers')));
 await assert.rejects(inspectBlankOperatorWorker({...args,authorization:{...authorization,soleWriterVerified:false}}));assert.equal(routes.length,5);
 f.worker.name='other';await assert.rejects(inspectBlankOperatorWorker(args));
});
test('setup PUT requires exact blank deployment digest and sole writer, cannot use replacement approval',async()=>{
 const f=await fixture(),{buildHostedSetup}=await import('./d1-v3-hosted-setup.mjs'),setup=await buildHostedSetup(f.args.plan),blank='66666666-1111-4111-8111-111111111111',key='f'.repeat(64);
 const expectedBlankDeploymentDigest=createHash('sha256').update(JSON.stringify({worker:workerId,deployment,version:blank,bindings:[]})).digest('hex');
 const authorization={...f.args.authorization,freeOnly:true,soleWriterVerified:true,blankWorkerVerified:true,setupQuotaVerified:true,setupQuotaDigest:'e'.repeat(64),noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,expectedBlankVersion:blank,expectedBlankDeploymentDigest};
 let writes=0;
 const fetchImpl=async(url,req)=>{
   if(req.method==='PUT'){writes++;assert.equal(await req.body.get('worker.mjs').text(),setup.source);f.v.modules[0].content_base64=Buffer.from(setup.source).toString('base64');return new Response(JSON.stringify({success:true}));}
   if(!writes&&url.endsWith('/deployments?page=1&per_page=1'))return new Response(JSON.stringify({success:true,result:{deployments:[{id:deployment,versions:[{version_id:blank,percentage:100}]}]}}));
   if(url.endsWith('/versions/'+blank))return new Response(JSON.stringify({success:true,result:{id:blank,bindings:[]}}));
   return f.args.fetchImpl(url,req);
 };
 const args={...f.args,authorization,key,fetchImpl,mode:'setup',claimUpload:async()=>true};
 for(const changed of [{soleWriterVerified:false},{replaceSetupVerified:true},{expectedBlankDeploymentDigest:'0'.repeat(64)}])await assert.rejects(uploadOperatorWorker({...args,authorization:{...authorization,...changed}}));
 assert.equal(writes,0);
 assert.equal((await uploadOperatorWorker(args)).bundleDigest,setup.sourceDigest);assert.equal(writes,1);
});
test('blank diagnostics expose only closed stage/status categories and never retry or return provider values',async()=>{
 const f=await fixture(),{inspectBlankOperatorWorker,blankInspectionDiagnostic}=await import('./d1-v3-hosted-operator.mjs');
 const authorization={...f.args.authorization,freeOnly:true,blankWorkerVerified:true,soleWriterVerified:true,noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true};delete authorization.workerId;
 const good=[f.worker,f.deploy,{id:version,bindings:[]},f.deploy,f.worker];
 const scenarios=[
   [0,()=>new Response('secret provider body',{status:403,statusText:'private status'}),'worker_by_name.http_403'],
   [0,()=>new Response('private',{status:418}),'worker_by_name.http_unexpected'],
   [0,()=>{throw Error('private endpoint token');},'worker_by_name.transport'],
   [0,()=>new Response('not json: secret'),'worker_by_name.json_invalid'],
   [0,()=>new Response(JSON.stringify({success:false,result:{secret:true}})),'worker_by_name.result_invalid'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,id:'private malformed'}})),'worker_by_name.identity_invalid'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,subdomain:null}})),'worker_by_name.subdomain_missing'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,logpush:undefined}})),'worker_by_name.logpush_enabled_or_unknown'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,references:{}}})),'worker_by_name.references_domains_missing'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,observability:{}}})),'worker_by_name.observability_enabled_or_unknown'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,tail_consumers:null}})),'worker_by_name.tail_consumers_missing'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,references:{...f.worker.references,queues:[{secret:true}]}}})),'worker_by_name.references_queues_nonempty'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,subdomain:{...f.worker.subdomain,previews_enabled:undefined}}})),'worker_by_name.previews_enabled_or_unknown'],
   [0,()=>new Response(JSON.stringify({success:true,result:{...f.worker,subdomain:{...f.worker.subdomain,url:'private'}}})),'worker_by_name.subdomain_url_mismatch'],
   [1,()=>new Response(JSON.stringify({success:true,result:{}})),'deploy_initial.deployment_response_invalid'],
   [1,()=>new Response(JSON.stringify({success:true,result:{deployments:[...f.deploy.deployments,...f.deploy.deployments]}})),'deploy_initial.deployment_response_invalid'],
   [1,()=>new Response(JSON.stringify({success:true,result:{deployments:[]}})),'deploy_initial.deployment_response_invalid'],
   [2,()=>new Response(JSON.stringify({success:true,result:{id:version,bindings:[{secret:true}]}})),'version_blank.bindings_nonempty'],
   [1,()=>new Response('secret',{status:401}),'deploy_initial.http_401'],
   [1,()=>new Response(JSON.stringify({success:true,result:{deployments:[{id:deployment,versions:[null]}]}})),'deploy_initial.deployment_invalid'],
   [2,()=>new Response(JSON.stringify({success:true,result:{id:version,bindings:undefined}})),'version_blank.bindings_missing'],
   [2,()=>new Response(JSON.stringify({success:true,result:{id:deployment,bindings:[]}})),'version_blank.version_identity_invalid'],
   [3,()=>new Response(JSON.stringify({success:true,result:{deployments:[{id:version,versions:[{version_id:deployment,percentage:100}]}]}})),'deploy_recheck.pin_mismatch'],
   [4,()=>new Response(JSON.stringify({success:true,result:{...f.worker,id:'d'.repeat(32)}})),'worker_by_id.pin_mismatch']
 ];
 for(const [at,change,expected] of scenarios){
   let calls=0;
   await assert.rejects(inspectBlankOperatorWorker({...f.args,authorization,fetchImpl:async(_url,req)=>{
      assert.equal(req.method,'GET');const step=calls++;return step===at?change():new Response(JSON.stringify({success:true,result:good[step]}));
   }}),error=>{assert.equal(blankInspectionDiagnostic(error),expected);assert.equal(error.message,'Isolated blank Worker inspection unconfirmed');assert(!JSON.stringify(error).includes('secret'));return true;});
   assert.equal(calls,at+1);
 }
 assert.equal(blankInspectionDiagnostic(Object.assign(Error('private'),{diagnostic:'worker_by_name.http_403'})),null);
 let calls=0;const r=await inspectBlankOperatorWorker({...f.args,authorization,fetchImpl:async()=>new Response(JSON.stringify({success:true,result:good[calls++]}))});
 assert.equal(calls,5);assert.equal(r.verifiedBlankWorker,true);
 let clock=startAt+1;calls=0;
 await assert.rejects(inspectBlankOperatorWorker({...f.args,authorization,now:()=>clock,fetchImpl:async()=>{
   const result=good[calls++];if(calls===5)clock=authorization.expiresAt;
   return new Response(JSON.stringify({success:true,result}));
 }}),error=>blankInspectionDiagnostic(error)==='final.expired');
 assert.equal(calls,5);
 // The successful receipt must carry the same time sample that was accepted.
 calls=0;let finalSamples=0;
 const edge=await inspectBlankOperatorWorker({...f.args,authorization,now:()=>calls===5?(finalSamples++===0?authorization.expiresAt-1:authorization.expiresAt):startAt+1,fetchImpl:async()=>new Response(JSON.stringify({success:true,result:good[calls++]}))});
 assert.equal(finalSamples,1);assert.equal(edge.observedAt,authorization.expiresAt-1);
});
test('CLI blank-only local stage labels identify pre-provider failures without secrets or file paths',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawnSync}=await import('node:child_process');
 const d=await mkdtemp(join(tmpdir(),'ytmr-blank-private-'));const p=join(d,'secret-plan.json'),a=join(d,'secret-approval.json'),script=new URL('./d1-v3-hosted-operator-cli.mjs',import.meta.url);
 const run=(args,expected,env={})=>{
   const r=spawnSync(process.execPath,[script.pathname,'inspect-blank',...args],{encoding:'utf8',env:{...process.env,GITHUB_ACTIONS:'false',...env,YTMR_ISOLATED_WORKER_TOKEN:'private-token-not-to-print'}});
   assert.equal(r.status,1);assert.match(r.stderr,new RegExp('Isolated blank inspection: cli\\.'+expected));assert(!r.stderr.includes(d));assert(!r.stderr.includes('private-token'));assert(!r.stderr.includes('secret-plan'));assert.equal(r.stdout,'');
 };
 try{
   run([],'arguments');run([p,a,join(d,'does-not-exist')],'private_directory');
   await writeFile(p,'private invalid JSON');await writeFile(a,'{}');run([p,a,d],'input_parse');
   await writeFile(p,JSON.stringify({planDigest:'a'.repeat(64)}));run([p,a,d],'plan_pin');
   await writeFile(a,JSON.stringify({planDigest:'a'.repeat(64),githubRunId:'1'}));run([p,a,d],'run_pin',{GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'2'});
   await writeFile(a,JSON.stringify({planDigest:'a'.repeat(64),replaceSetupVerified:true}));run([p,a,d],'phase_pin');
 }finally{await rm(d,{recursive:true,force:true});}
});
