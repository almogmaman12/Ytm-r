import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';import {makeOperatorFiles,readOperatorWorker,uploadOperatorWorker} from './d1-v3-hosted-operator.mjs';
const account='a'.repeat(32),workerId='b'.repeat(32),dbIds=['1','2','3'].map(x=>x.repeat(8)+'-1111-4111-8111-111111111111'),deployment='44444444-1111-4111-8111-111111111111',version='55555555-1111-4111-8111-111111111111',old='99999999-1111-4111-8111-111111111111';
const startAt=1700000000000,endAt=startAt+600000,token='synthetic-operator-token-placeholder';
async function fixture(){const plan=await prepareD1HostedRehearsal({namespace:'c'.repeat(64),generation:'d'.repeat(64)}),files=await makeOperatorFiles({plan,account,dbIds,excludedDatabaseIds:[old],startAt,endAt,enabled:true}),config=JSON.parse(files.files['wrangler.json']);
 const worker={id:workerId,name:plan.descriptor.worker,subdomain:{url:'https://'+plan.descriptor.worker+'.synthetic.workers.dev',enabled:true,previews_enabled:false},references:Object.fromEntries(['domains','workers','queues','durable_objects','dispatch_namespace_outbounds'].map(k=>[k,[]])),logpush:false,observability:{enabled:false},tail_consumers:[]};
 const deploy={deployments:[{id:deployment,versions:[{version_id:version,percentage:100}]}]},v={id:version,main_module:'worker.mjs',compatibility_date:'2026-12-25',compatibility_flags:['nodejs_compat'],modules:[{name:'worker.mjs',content_type:'application/javascript+module',content_base64:Buffer.from(plan.script).toString('base64')}],bindings:[...Object.entries(config.vars).map(([name,text])=>({name,type:'plain_text',text})),...config.d1_databases.map(b=>({name:b.binding,type:'d1',database_id:b.database_id})),{name:'D1_V3_HMAC_KEY',type:'secret_text'}]};
 const calls=[],authorization={authorized:true,isolatedOnly:true,account,workerId,accountSubdomain:'synthetic',planDigest:plan.planDigest,dbIds,excludedDatabaseIds:[old],startAt,endAt,expiresAt:endAt};
 const base='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/';
 const fetchImpl=async(url,req)=>{assert.equal(req.method,'GET');assert.equal(req.redirect,'error');assert.equal(req.headers.Authorization,'Bearer '+token);calls.push(url);let result;if(url===base+'workers/'+workerId)result=worker;else if(url===base+'scripts/'+plan.descriptor.worker+'/deployments?max_items=1')result=deploy;else if(url===base+'workers/'+workerId+'/versions/'+version+'?include=modules')result=v;else throw Error('unexpected URL');return new Response(JSON.stringify({success:true,result}));};
 return {args:{plan,authorization,token,fetchImpl,now:()=>startAt+1},files,config,worker,deploy,v,calls};}
test('offline operator package is exact no-secret/no-route config and fixed SQL roundtrips only synthetic schema',async()=>{const f=await fixture();assert.equal(f.config.preview_urls,false);assert.equal(f.config.routes,undefined);assert.equal(f.config.vars.D1_V3_HMAC_KEY,undefined);assert.equal(f.files.files['worker.mjs'],f.args.plan.script);assert(!Object.values(f.files.files).some(s=>s.includes(token)));for(const role of ['app','control','authority']){const db=new DatabaseSync(':memory:');try{db.exec(f.files.files[role+'.sql']);if(role==='authority'){db.exec(f.files.files['activate-authority.sql']);assert.equal(JSON.parse(db.prepare('SELECT raw FROM v3_fixture_authority_record').get().raw).phase,'active');}}finally{db.close();}}});
test('scoped GET confirms exact active version code and bindings; no credential or raw payload returned',async()=>{const f=await fixture();const r=await readOperatorWorker(f.args);assert.equal(r.verifiedWorkerArtifact,true);assert.equal(r.productionEligible,false);assert.equal(f.calls.length,5);assert(!JSON.stringify(r).includes(token));assert.equal(r.requiresIndependentDashboardRouteAndTriggerEvidence,true);});
test('unapproved caller, extra bindings, changed module, wrong subdomain, preview and gradual deployment are rejected',async()=>{for(const mutate of [f=>f.args.authorization.authorized=false,f=>f.v.bindings.push({name:'unrelated',type:'service'}),f=>f.v.modules[0].content_base64=Buffer.from('changed').toString('base64'),f=>f.worker.subdomain.url='https://wrong.other.workers.dev',f=>f.worker.subdomain.previews_enabled=true,f=>f.deploy.deployments[0].versions[0].percentage=90]){const f=await fixture();mutate(f);await assert.rejects(readOperatorWorker(f.args));if(f.args.authorization.authorized===false)assert.equal(f.calls.length,0);}});
test('one-shot exact Worker upload uses only scoped token, no D1 operations, verifies readback, cannot retry unknown write',async()=>{
  const f=await fixture(),blank='66666666-1111-4111-8111-111111111111',key='f'.repeat(64);
  let uploads=0,claims=0;
  const authorization={...f.args.authorization,freeOnly:true,soleWriterVerified:true,blankWorkerVerified:true,setupQuotaVerified:true,setupQuotaDigest:'e'.repeat(64),noRoutesOrTriggersVerified:true,workerScopedTokenVerified:true,expectedBlankVersion:blank};
  const fetchImpl=async(url,req)=>{
    if(req.method==='PUT'){
      uploads++;assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/'+f.args.plan.descriptor.worker);
      const meta=JSON.parse(await req.body.get('metadata').text());assert.equal(meta.bindings.length,10);assert.equal(meta.bindings.find(x=>x.type==='secret_text').text,key);assert.equal(await req.body.get('worker.mjs').text(),f.args.plan.script);return new Response(JSON.stringify({success:true}));
    }
    if(!uploads&&url.endsWith('/deployments?max_items=1'))return new Response(JSON.stringify({success:true,result:{deployments:[{id:deployment,versions:[{version_id:blank,percentage:100}]}]}}));
    if(url.endsWith('/versions/'+blank))return new Response(JSON.stringify({success:true,result:{id:blank,bindings:[]}}));
    return f.args.fetchImpl(url,req);
  };
  const args={...f.args,authorization,key,fetchImpl,claimUpload:async()=>{claims++;return true;}};
  const r=await uploadOperatorWorker(args);assert.equal(r.verifiedWorkerArtifact,true);assert.equal(uploads,1);assert.equal(claims,1);assert(!JSON.stringify(r).includes(key));
  uploads=0;
  await assert.rejects(uploadOperatorWorker({...args,claimUpload:async()=>false}));assert.equal(uploads,0);
  await assert.rejects(uploadOperatorWorker({...args,fetchImpl:async(url,req)=>{if(req.method==='PUT'){uploads++;throw Error('ambiguous ACK');}return fetchImpl(url,req);}}));assert.equal(uploads,1);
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
   if(!writes&&url.endsWith('/deployments?max_items=1'))return new Response(JSON.stringify({success:true,result:{deployments:[{id:deployment,versions:[{version_id:blank,percentage:100}]}]}}));
   if(url.endsWith('/versions/'+blank))return new Response(JSON.stringify({success:true,result:{id:blank,bindings:[]}}));
   return f.args.fetchImpl(url,req);
 };
 const args={...f.args,authorization,key,fetchImpl,mode:'setup',claimUpload:async()=>true};
 for(const changed of [{soleWriterVerified:false},{replaceSetupVerified:true},{expectedBlankDeploymentDigest:'0'.repeat(64)}])await assert.rejects(uploadOperatorWorker({...args,authorization:{...authorization,...changed}}));
 assert.equal(writes,0);
 assert.equal((await uploadOperatorWorker(args)).bundleDigest,setup.sourceDigest);assert.equal(writes,1);
});
