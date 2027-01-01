'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {preflight,lifecycle,lifecycleV2,preflightV2,MAX_SIZE}=require('./turso-isolated-preflight');
const org='fixture-org',platform='fixture-control-token',original='fixture-live';
const liveHost=original+'-'+org+'.turso.io',liveId='11111111-1111-1111-1111-111111111111';
const testId='22222222-2222-2222-2222-222222222222',groupId='33333333-3333-3333-3333-333333333333';
const suffix='a'.repeat(32),name='ytmr-test-'+suffix,newHost=name+'-'+org+'.turso.io';
const at=Date.UTC(2026,11,24,10);
const env={TURSO_API_TOKEN:platform,TURSO_ORG_SLUG:org,TURSO_DATABASE_URL:'libsql://'+liveHost};
const jwt='e30.'+Buffer.from(JSON.stringify({exp:Math.floor(at/1000)+300})).toString('base64url')+'.synthetic';
const ok=body=>new Response(JSON.stringify(body),{status:200});
const httpError=status=>new Response(JSON.stringify({error:platform}),{status});
const db={Name:original,DbId:liveId,Hostname:liveHost,group:'default',delete_protection:false};
const created={Name:name,DbId:testId,Hostname:newHost,group:'default',delete_protection:false};
const freeCatalog=(id='free',patch={})=>({plans:[{name:id,price:'0',prices:[],
  quotas:{rowsRead:500000000,rowsWritten:10000000,databases:100,locations:1,storage:5000000000,groups:1,bytesSynced:3000000000},
  ...patch}]});
const freeSubscription=(id='free',patch={})=>({subscription:{name:id,plan:id,timeline:'monthly',overages:false,...patch}});
function fixture(options={}){
  let exists=false,claimed=0;const calls=[];
  const candidate={...created,...(options.candidate||{})};
  const fetchImpl=async(address,init)=>{
    const u=new URL(address),path=u.pathname;
    calls.push([init.method,u.host,path+u.search]);
    assert.equal(init.redirect,'error');
    if(u.host===candidate.Hostname){
      assert.equal(init.headers.Authorization,'Bearer '+jwt);
      assert.equal(path,'/v2/pipeline');assert.equal(init.method,'POST');
      assert(exists);
      if(options.dataPlane)return options.dataPlane(JSON.parse(init.body));
      return ok({results:[{type:'ok',response:{type:'batch',result:{rows:[]}}},{type:'ok',response:{type:'close'}}]});
    }
    assert.equal(u.origin,'https://api.turso.tech');
    assert.equal(init.headers.Authorization,'Bearer '+platform);
    assert(path.startsWith('/v1/organizations/'+org));
    if(options.handle){
      const result=await options.handle({u,init,exists,setExists:v=>{exists=v;}});
      if(result)return result;
    }
    const base='/v1/organizations/'+org;
    const rel=path.slice(base.length);
    if(rel===''&&init.method==='GET')return ok({organization:{slug:org,plan_id:'free',plan_timeline:'monthly',platform:'',overages:false,blocked_reads:false,blocked_writes:false}});
    if(rel==='/plans')return ok(freeCatalog());
    if(rel==='/subscription')return ok(freeSubscription());
    if(rel==='/databases'&&init.method==='GET')return ok({databases:exists?[db,candidate]:[db]});
    if(rel==='/usage')return ok({organization:{uuid:'44444444-4444-4444-4444-444444444444',
      usage:{rows_read:20,rows_written:3,databases:exists?2:1,storage_bytes:4096,bytes_synced:0,groups:1,locations:1}}});
    if(rel==='/groups/default')return ok({group:{name:'default',uuid:groupId,locations:['aws-us-east-1']}});
    if(rel==='/groups')return ok({groups:[{name:'default',uuid:groupId,locations:['aws-us-east-1']}]});
    if(rel==='/databases/'+original){assert.equal(init.method,'GET');return ok({database:db});}
    if(rel==='/databases/'+original+'/configuration')return ok({size_limit:'5gb',allow_attach:false,block_reads:false,block_writes:false,delete_protection:true,allowed_ips:['private-ip-fixture']});
    if(rel==='/databases'&&init.method==='POST'){
      assert.deepEqual(JSON.parse(init.body),{name,group:'default',size_limit:String(MAX_SIZE)});
      assert(!exists);exists=true;return ok({database:candidate});
    }
    if(rel==='/databases/'+name&&init.method==='GET')return exists?ok({database:candidate}):httpError(404);
    if(rel==='/databases/'+name+'/configuration')return ok({size_limit:String(MAX_SIZE),allow_attach:false,block_reads:false,block_writes:false,delete_protection:false});
    if(rel==='/databases/'+name+'/auth/tokens'){
      assert.equal(init.method,'POST');assert.equal(u.search,'?expiration=5m&authorization=full-access');return ok({jwt});
    }
    if(rel==='/databases/'+name&&init.method==='DELETE'){
      assert(exists);exists=false;return ok({database:name});
    }
    assert.fail('unexpected operation');
  };
  const claimAttempt=async()=>{claimed++;return claimed===1;};
  const testConfig={fetchImpl,now:()=>at,nonce:()=>suffix,claimAttempt,allowCreate:true,runSynthetic:async({sendBatch})=>{
    const result=await sendBatch({steps:[{stmt:{sql:'SELECT 1'}}]});
    assert.deepEqual(result,{rows:[]});return true;
  }};
  return {calls,fetchImpl,testConfig,exists:()=>exists,claims:()=>claimed};
}
const noMutations=f=>assert(f.calls.every(([method])=>method==='GET'));
test('read-only metadata preflight validates exact free plan, usage and original group without exposing identities',async()=>{
  const f=fixture();
  const result=await preflight(env,f.testConfig);
  assert.equal(result.status,'metadata_verified');
  assert.equal(result.plan,'free');assert.equal(result.overages,'disabled');
  assert.equal(result.usage.rows_written,3);assert.equal(result.visibleDatabases,1);
  assert(result.readyForIsolatedCheck&&!result.eligible);
  noMutations(f);
  for(const value of [org,platform,liveHost,liveId,groupId,original,jwt])assert(!JSON.stringify(result).includes(value));
});
test('free plan, overage, inventory and quota evidence fail closed before create',async()=>{
  const rows=[
    {path:'',body:{organization:{slug:org,plan_id:'developer',overages:false,blocked_reads:false,blocked_writes:false}}},
    {path:'',body:{organization:{slug:org,plan_id:'free',overages:true,blocked_reads:false,blocked_writes:false}}},
    {path:'',body:{organization:{slug:'unmatched',plan_id:'free',plan_timeline:'monthly',platform:'',overages:false,blocked_reads:false,blocked_writes:false}}},
    {path:'/usage',body:{organization:{uuid:groupId,usage:{rows_read:400000000,rows_written:0,databases:1,storage_bytes:1,bytes_synced:0,groups:1,locations:1}}}},
    {path:'/usage',body:{organization:{uuid:groupId,usage:{rows_read:1,rows_written:0,databases:2,storage_bytes:1,bytes_synced:0,groups:1,locations:1}}}},
    {path:'/usage',body:{organization:{uuid:groupId,usage:{rows_read:1,rows_written:0,databases:1,storage_bytes:1,groups:1,locations:1}}}}
  ];
  for(const row of rows){
    const f=fixture({handle:({u})=>u.pathname.endsWith('/organizations/'+org+row.path)?ok(row.body):null});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.status,'blocked');assert(!result.eligible);assert.equal(f.claims(),0);noMutations(f);
  }
  const denied=fixture({handle:({u})=>u.pathname.endsWith('/usage')?httpError(403):null});
  assert.equal((await lifecycle(env,denied.testConfig).validate()).status,'blocked');noMutations(denied);
});
test('explicitly authorized isolated creation verifies identity, short token, and exact cleanup once',async()=>{
  const f=fixture(),runner=lifecycle(env,f.testConfig);
  const results=await Promise.all([runner.validate(),runner.validate()]);
  assert.deepEqual(results[0],results[1]);assert.equal(results[0].status,'verified');
  assert.equal(results[0].cleanup,'verified');assert.equal(results[0].batches,1);assert(!results[0].eligible);
  assert.equal(f.claims(),1);assert(!f.exists());
  const calls=f.calls.length;assert.deepEqual(await runner.validate(),results[0]);assert.equal(f.calls.length,calls);
  for(const value of [platform,jwt,org,testId,newHost])assert(!JSON.stringify(results).includes(value));
});
test('lost creation acknowledgment is not adopted by name, deleted, or retried',async()=>{
  const f=fixture({handle:({u,init,setExists})=>{
    if(u.pathname.endsWith('/databases')&&init.method==='POST'){setExists(true);throw Error(platform);}
  }});
  const runner=lifecycle(env,f.testConfig),result=await runner.validate();
  assert.equal(result.reason,'creation_unconfirmed');assert.equal(result.cleanup,'unconfirmed');assert(f.exists());
  assert.equal(f.calls.filter(([method])=>method==='POST').length,1);
  assert.equal(f.calls.filter(([method])=>method==='DELETE').length,0);
  await runner.validate();assert.equal(f.calls.filter(([method])=>method==='POST').length,1);
});
test('read-only default, denied durable claim, unexpected create identity and token failures fail closed',async()=>{
  const f=fixture();
  assert.equal((await lifecycle(env,{...f.testConfig,allowCreate:false}).validate()).status,'deferred');assert.equal(f.calls.length,0);
  assert.equal((await lifecycle(env,{...f.testConfig,claimAttempt:async()=>false}).validate()).status,'deferred');noMutations(f);
  const replaced=fixture({handle:({u,init})=>u.pathname.endsWith('/databases')&&init.method==='POST'?ok({database:{...created,DbId:liveId}}):null});
  assert.equal((await lifecycle(env,replaced.testConfig).validate()).status,'blocked');
  assert(!replaced.calls.some(([method])=>method==='DELETE'));
  const tokenDenied=fixture({handle:({u})=>u.pathname.endsWith('/auth/tokens')?httpError(403):null});
  const result=await lifecycle(env,tokenDenied.testConfig).validate();assert.equal(result.reason,'ephemeral_token_unconfirmed');
  assert.equal(result.cleanup,'verified');assert(!tokenDenied.exists());
});
test('identity mismatch immediately before cleanup never deletes a changed database',async()=>{
  let lookups=0;
  const f=fixture({handle:({u,init,exists})=>{
    if(exists&&init.method==='GET'&&u.pathname.endsWith('/databases/'+name)&&++lookups>=2)
      return ok({database:{...created,DbId:liveId}});
  }});
  const result=await lifecycle(env,f.testConfig).validate();
  assert.equal(result.status,'blocked');assert.equal(result.cleanup,'unconfirmed');assert(f.exists());
  assert(!f.calls.some(([method])=>method==='DELETE'));
});

test('configuration errors are precise, redacted, and reject invalid paths/credentials before network calls',async()=>{
  const cases=[
    [{TURSO_ORG_SLUG:''},'organization_slug_missing'],
    [{TURSO_ORG_SLUG:'../org'},'organization_slug_invalid'],
    [{TURSO_ORG_SLUG:'x%2fy'},'organization_slug_invalid'],
    [{TURSO_ORG_SLUG:'x?y'},'organization_slug_invalid'],
    [{TURSO_ORG_SLUG:'x'.repeat(101)},'organization_slug_invalid'],
    [{TURSO_API_TOKEN:''},'management_token_missing'],
    [{TURSO_API_TOKEN:'not a credential'},'management_token_invalid'],
    [{TURSO_API_TOKEN:'secret\nsecret'},'management_token_invalid'],
    [{TURSO_DATABASE_URL:''},'live_database_url_missing'],
    ...['https://foo.turso.io.evil.example','https://evil.example/a.turso.io','https://foo.turso.io@evil.example',
      'https://foo.turso.io:0443','https://foo.turso.io/path','https://foo.turso.io/a/..','https://foo.turso.io/?secret=x',
      'https://foo.turso.io/#hash','https://foo.turso.io/%2e','https://foo.turso.io\\@evil.example',
      'https://foo.turso.io\n','http://foo.turso.io','libsql://foo%2eturso.io','https://foo.turso.io.',
      'https://foo.turso.io:8443','https://.turso.io','https://turso.io'].map(url=>[{TURSO_DATABASE_URL:url},'live_database_url_invalid'])
  ];
  for(const [patch,reason] of cases){
    let calls=0;
    const options={fetchImpl:async()=>{calls++;throw Error('unexpected');},now:()=>at,allowCreate:true,runSynthetic:async()=>true};
    const input={...env,...patch};
    const read=await preflight(input,options);
    const write=await lifecycle(input,options).validate();
    assert.equal(read.reason,reason);
    assert.deepEqual(write,read);
    assert.equal(calls,0);assert(!read.eligible&&!read.readyForIsolatedCheck);
    assert(!JSON.stringify(read).includes(platform));
    assert(!JSON.stringify(read).includes(liveHost));
  }
});
test('read-only preflight supports existing aliases, path-safe org casing/underscore and canonical HTTPS or libsql host',async()=>{
  for(const organization of ['FixtureORG','fixture_org']){
    const hostname='existing-'+organization.toLowerCase()+'.turso.io';
    const existing={...db,Name:'existing',Hostname:hostname};
    for(const address of ['LIBSQL://'+hostname.toUpperCase(),'https://'+hostname.toUpperCase()+'/']){
      const calls=[];
      const options={now:()=>at,fetchImpl:async(address,init)=>{
        const u=new URL(address),base='/v1/organizations/'+organization;
        assert.equal(u.origin,'https://api.turso.tech');
        assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+platform);
        assert(u.pathname.startsWith(base));calls.push(u.pathname);
        const rel=u.pathname.slice(base.length);
        if(rel==='')return ok({organization:{slug:organization,plan_id:'free',plan_timeline:'monthly',platform:'',overages:false,blocked_reads:false,blocked_writes:false}});
        if(rel==='/plans')return ok(freeCatalog());
        if(rel==='/subscription')return ok(freeSubscription());
        if(rel==='/databases')return ok({databases:[existing]});
        if(rel==='/usage')return ok({organization:{uuid:groupId,usage:{rows_read:1,rows_written:1,databases:1,
          storage_bytes:4096,bytes_synced:0,groups:1,locations:1}}});
        if(rel==='/databases/existing')return ok({database:existing});
        if(rel==='/databases/existing/configuration')return ok({size_limit:'5gb',allow_attach:false,block_reads:false,block_writes:false,delete_protection:true});
        if(rel==='/groups/default')return ok({group:{name:'default',uuid:groupId,locations:['region']}});
        if(rel==='/groups')return ok({groups:[{name:'default',uuid:groupId,locations:['region']}]});
        assert.fail('unexpected endpoint');
      }};
      const input={TURSO_ORGANIZATION:organization,TURSO_PLATFORM_TOKEN:platform,TURSO_DATABASE_URL:address};
      const result=await preflight(input,options);
      assert.equal(result.status,'metadata_verified');assert.equal(result.liveGroupVerified,true);
      assert(!result.eligible);assert.equal(calls.length,9);
      for(const value of [organization,hostname,platform])assert(!JSON.stringify(result).includes(value));
      if(organization.includes('_')){
        const write=await lifecycle(input,{...options,allowCreate:true,runSynthetic:async()=>true,nonce:()=>suffix}).validate();
        // No guessed host is built even for an unusual existing slug.
        // This read-only fixture does not corroborate a candidate-name 404,
        // therefore no creation is authorized.
        assert.equal(write.reason,'candidate_absence_unconfirmed');
      }
    }
  }
});

test('canonical default port and ASCII outer spaces normalize identically to deployed data-plane endpoint',async()=>{
  const {endpoint}=require('./cloud-probes');
  for(const address of ['https://'+liveHost+':443',' libsql://'+liveHost+':443/ ']){
    const f=fixture();
    assert.equal(endpoint(address.trim(),'.turso.io',true),'https://'+liveHost);
    const result=await preflight({...env,TURSO_DATABASE_URL:address},f.testConfig);
    assert.equal(result.status,'metadata_verified');assert(result.readyForIsolatedCheck);
    noMutations(f);
  }
});
test('nonconventional existing and provider-issued multi-label new hosts require exact successful create and readback, never construction',async()=>{
  const hostname='fixture-live-fixture-org.region-fixture.turso.io';
  const current={...db,Hostname:hostname};
  const candidate={...created,Hostname:'provider-issued-db.region-fixture.turso.io'};
  const f=fixture({candidate,handle:({u,init,exists})=>{
    if(u.pathname.endsWith('/databases')&&init.method==='GET')return ok({databases:exists?[current,candidate]:[current]});
    if(u.pathname.endsWith('/databases/'+original)&&init.method==='GET')return ok({database:current});
  }});
  const input={...env,TURSO_DATABASE_URL:' libsql://'+hostname+':443/ '};
  const result=await preflight(input,f.testConfig);
  assert.equal(result.status,'metadata_verified');assert.equal(result.reason,'');
  assert(result.liveGroupVerified&&result.readyForIsolatedCheck&&!result.eligible);noMutations(f);
  const write=await lifecycle(input,f.testConfig).validate();
  assert.equal(write.status,'verified');assert.equal(write.cleanup,'verified');assert(!write.eligible);
  assert.equal(f.claims(),1);assert(!f.exists());
  assert(f.calls.some(([method,host])=>method==='POST'&&host===candidate.Hostname));
  for(const value of [hostname,candidate.Hostname,testId,platform,jwt])assert(!JSON.stringify(write).includes(value));
});
test('lexical host normalization rejects ambiguous labels, controls, ports and cross-domain hosts before any fetch',async()=>{
  for(const host of ['foo..turso.io','-bad.turso.io','bad-.turso.io','foo.turso.io.evil.example',
    'foo.'+'a'.repeat(64)+'.turso.io',Array(5).fill('a'.repeat(60)).join('.')+'.turso.io',
    'foo.turso.io:444','foo.turso.io:0443','foo.turso.io:443:443','foo\t.turso.io','foo.turso.io/..']){
    let calls=0;
    const result=await preflight({...env,TURSO_DATABASE_URL:'https://'+host},{fetchImpl:async()=>{calls++;throw Error();}});
    assert.equal(result.reason,'live_database_url_invalid');assert.equal(calls,0);assert(!result.eligible);
  }
});

function starterFixture({organization={},catalog=freeCatalog('starter'),subscription=freeSubscription('starter'),usage=null}={}){
  return fixture({handle:({u,init})=>{
    const rel=u.pathname.slice(('/v1/organizations/'+org).length);
    if(rel==='')return ok({organization:{slug:org,plan_id:'starter',plan_timeline:'monthly',platform:'',
      overages:false,blocked_reads:false,blocked_writes:false,...organization}});
    if(rel==='/plans')return catalog instanceof Response?catalog:ok(catalog);
    if(rel==='/subscription')return subscription instanceof Response?subscription:ok(subscription);
    if(rel==='/usage'&&usage)return ok({organization:{uuid:groupId,usage}});
  }});
}
test('historical starter name alone is not billing proof: exact current zero-price provider catalog and subscription are required',async()=>{
  const f=starterFixture();
  const result=await preflight(env,f.testConfig);
  assert.equal(result.status,'metadata_verified');assert.equal(result.plan,'free');
  assert.deepEqual(result.planEvidence,{catalogStatus:'available',subscriptionStatus:'available',verified:true,check:'billing_verified',timelineEvidence:'explicit_agreement'});
  assert.deepEqual(result.accessEvidence,{reads:'allowed',writes:'allowed',management:'direct'});
  assert(result.readyForIsolatedCheck&&!result.eligible);assert.equal(f.calls.length,9);noMutations(f);
  const zeroTimeline=starterFixture({catalog:freeCatalog('starter',{price:'0.00',prices:[{value:'0',timeline:'monthly'}]})});
  assert.equal((await preflight(env,zeroTimeline.testConfig)).plan,'free');
  for(const options of [
    {catalog:httpError(403)},
    {subscription:httpError(403)},
    {catalog:freeCatalog('starter',{price:'9'})},
    {catalog:freeCatalog('starter',{price:'0',prices:[{value:'29',timeline:'monthly'}]})},
    {catalog:freeCatalog('starter',{prices:undefined})},
    {catalog:freeCatalog('starter',{quotas:undefined})},
    {catalog:{plans:[...freeCatalog('starter').plans,...freeCatalog('starter').plans]}},
    {subscription:freeSubscription('developer')},
    {subscription:freeSubscription('starter',{overages:true})},
    {subscription:freeSubscription('starter',{timeline:'yearly'})},
    {organization:{blocked_reads:true}},
    {organization:{blocked_writes:undefined}},
    {organization:{platform:'marketplace'}},
    {organization:{platform:undefined}},
    {organization:{overages:undefined}},
    {organization:{plan_id:'developer'}}
  ]){
    const blocked=starterFixture(options);
    const result=await lifecycle(env,blocked.testConfig).validate();
    assert.equal(result.status,'blocked');
    assert(!result.eligible&&!result.readyForIsolatedCheck);
    assert.equal(blocked.claims(),0);noMutations(blocked);
    for(const secret of [org,platform,liveHost])assert(!JSON.stringify(result).includes(secret));
  }
});
test('provider lower plan-specific quota protects reserve rather than trusting published reference alone',async()=>{
  const catalog=freeCatalog('starter');
  catalog.plans[0].quotas.rowsRead=100;
  const f=starterFixture({catalog,usage:{rows_read:80,rows_written:1,databases:1,storage_bytes:1,bytes_synced:0,groups:1,locations:1}});
  const result=await lifecycle(env,f.testConfig).validate();
  assert.equal(result.reason,'quota_reserved');
  assert.equal(f.claims(),0);noMutations(f);
});

test('live billing blockers distinguish endpoint, identity, permission, price and quota using safe enums only',async()=>{
  const cases=[
    [{catalog:httpError(403)},'billing_endpoint_unconfirmed'],
    [{catalog:{plans:null}},'billing_catalog_shape'],
    [{subscription:freeSubscription('developer')},'billing_subscription_plan'],
    [{subscription:freeSubscription('starter',{overages:true})},'billing_subscription_overages'],
    [{subscription:freeSubscription('starter',{timeline:'yearly'})},'billing_subscription_timeline'],
    [{catalog:{plans:[]}},'billing_catalog_identity'],
    [{catalog:freeCatalog('starter',{price:'29'})},'billing_catalog_price'],
    [{catalog:freeCatalog('starter',{quotas:{}})},'billing_catalog_quota']
  ];
  for(const [fixture,check] of cases){
    const f=starterFixture(fixture);
    const result=await preflight(env,f.testConfig);
    noMutations(f);
    assert.equal(result.planEvidence.check,check);
    assert.equal(result.planEvidence.verified,false);
    assert.equal(result.readyForIsolatedCheck,false);
    assert.equal(result.reason,'free_plan_catalog_or_subscription_unconfirmed');
    assert.equal(JSON.stringify(result).includes('developer'),false);
  }
});

test('verified zero-price subscription permits absent/null/empty timeline without accepting conflicting cycles',async()=>{
  for(const first of [undefined,null,'','monthly','yearly']){
    for(const second of [undefined,null,'','monthly','yearly']){
      const f=starterFixture({organization:{plan_timeline:first},subscription:freeSubscription('starter',{timeline:second})});
      const result=await preflight(env,f.testConfig);
      const absent=value=>value===undefined||value===null||value==='';
      const expected=absent(first)&&absent(second)?'not_applicable':absent(first)||absent(second)?'one_unspecified':
        first===second?'explicit_agreement':'conflict';
      assert.equal(result.planEvidence.timelineEvidence,expected);
      assert.equal(result.planEvidence.verified,expected!=='conflict');
      assert.equal(result.plan,expected==='conflict'?'non_free_or_unknown':'free');
      assert(!result.eligible);noMutations(f);
    }
  }
});
test('unknown timeline string/type and missing or paid billing evidence fail before create',async()=>{
  for(const value of ['arbitrary-private-cycle','annual',' ',true,7,{},[]]){
    for(const options of [
      {organization:{plan_timeline:value},subscription:freeSubscription('starter',{timeline:undefined})},
      {organization:{plan_timeline:undefined},subscription:freeSubscription('starter',{timeline:value})},
      {organization:{plan_timeline:value},subscription:freeSubscription('starter',{timeline:value})}
    ]){
      const f=starterFixture(options);
      const result=await lifecycle(env,f.testConfig).validate();
      assert.equal(result.planEvidence.check,'billing_subscription_timeline');
      assert.equal(result.planEvidence.timelineEvidence,'invalid');
      assert.equal(result.status,'blocked');assert.equal(f.claims(),0);noMutations(f);
      assert(!JSON.stringify(result).includes('arbitrary-private-cycle'));
    }
  }
  for(const options of [
    {catalog:freeCatalog('starter',{price:'9'})},
    {catalog:freeCatalog('starter',{prices:[{value:'29',timeline:'monthly'}]})},
    {catalog:freeCatalog('starter',{prices:undefined})},
    {catalog:{plans:[]}},
    {subscription:freeSubscription('developer',{timeline:null})},
    {subscription:freeSubscription('starter',{timeline:null,overages:true})},
    {organization:{plan_timeline:null,overages:true}}
  ]){
    const f=starterFixture({organization:{plan_timeline:null},subscription:freeSubscription('starter',{timeline:null}),...options});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.status,'blocked');assert(!result.eligible);assert.equal(f.claims(),0);noMutations(f);
  }
});

test('existing group diagnostics distinguish endpoint, database identity, group identity and location count without leaking values',async()=>{
  for(const [path,body,check] of [
    ['/databases/'+original,httpError(403),'group_endpoint_unconfirmed'],
    ['/databases/'+original,ok({database:null}),'database_metadata_invalid'],
    ['/databases/'+original,ok({database:{...db,DbId:testId}}),'database_identity_mismatch'],
    ['/groups/default',httpError(404),'group_endpoint_unconfirmed'],
    ['/groups/default',ok({group:{name:'wrong-private-group',uuid:groupId,locations:['private-region']}}),'group_name_mismatch'],
    ['/groups/default',ok({group:{name:'default',uuid:'wrong-private-uuid',locations:['private-region']}}),'group_uuid_invalid'],
    ['/groups/default',ok({group:{name:'default',uuid:groupId,locations:[]}}),'group_locations_invalid'],
    ['/groups/default',ok({group:{name:'default',uuid:groupId,locations:['private-region','other-region']}}),'selected_group_multi_location']
  ]){
    const f=fixture({handle:({u})=>u.pathname.endsWith('/organizations/'+org+path)?body:null});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.reason,'existing_group_unconfirmed');
    assert.equal(result.groupEvidence.check,check);assert(!result.eligible&&!result.readyForIsolatedCheck);
    assert.equal(f.claims(),0);noMutations(f);
    for(const value of [org,platform,groupId,original,'wrong-private-group','wrong-private-uuid','private-region','other-region'])
      assert(!JSON.stringify(result).includes(value));
  }
});

test('multiple existing groups/locations are accepted only when static plan bounds, complete inventory, and exact selected single-location group agree',async()=>{
  const groups=[{name:'default',uuid:groupId,locations:['aws-us-east-1']},
    {name:'another-group',uuid:'55555555-5555-5555-5555-555555555555',locations:['other-region']}];
  const usage={rows_read:1,rows_written:1,databases:1,storage_bytes:1,bytes_synced:0,groups:2,locations:2};
  const catalog=freeCatalog();
  catalog.plans[0].quotas.groups=2;catalog.plans[0].quotas.locations=2;
  for(const [groupRows,counts,plan,check] of [
    [groups,usage,catalog,'group_verified'],
    [[groups[0]],usage,catalog,'group_verified'],
    [[{...groups[0],uuid:testId},groups[1]],usage,catalog,'group_inventory_usage_mismatch'],
    [[groups[0],{...groups[1],uuid:groupId}],usage,catalog,'group_inventory_ambiguous'],
    [groups,{...usage,locations:3},catalog,'group_plan_quota_exceeded'],
    [groups,{...usage,groups:0,locations:0},catalog,'group_verified'],
    [groups,usage,freeCatalog(),'group_plan_quota_exceeded']
  ]){
    const f=fixture({handle:({u})=>{
      if(u.pathname.endsWith('/plans'))return ok(plan);
      if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:counts}});
      if(u.pathname.endsWith('/groups'))return ok({groups:groupRows});
    }});
    const result=await preflight(env,f.testConfig);
    assert.equal(result.groupEvidence.check,check);
    assert.equal(result.readyForIsolatedCheck,check==='group_verified');assert(!result.eligible);noMutations(f);
  }
});
test('group UUID/locations are reread before create and before token/cleanup; changed group never receives data or cleanup writes',async()=>{
  for(const changeAt of [2,3]){
    let reads=0;
    const f=fixture({handle:({u})=>{
      if(u.pathname.endsWith('/groups/default')&&++reads>=changeAt)
        return ok({group:{name:'default',uuid:testId,locations:['aws-us-east-1']}});
    }});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.reason,'group_identity_changed');assert(!result.eligible);
    assert.equal(result.cleanup,changeAt===2?'not_requested':'unconfirmed');
    assert.equal(f.calls.filter(([method,,path])=>method==='POST'&&path.endsWith('/databases')).length,changeAt===2?0:1);
    assert.equal(f.calls.filter(([method,,path])=>method==='POST'&&path.includes('/auth/tokens')).length,0);
    assert.equal(f.calls.filter(([method])=>method==='DELETE').length,0);
  }
});

test('zero billing-cycle static counters require complete bounded inventory before any isolated action',async()=>{
  const current={name:'default',uuid:groupId,locations:['aws-us-east-1']};
  const base={rows_read:1,rows_written:1,databases:1,storage_bytes:4096,bytes_synced:0,groups:0,locations:0};
  const another={name:'other',uuid:'77777777-7777-7777-7777-777777777777',locations:['another-region']};
  const cases=[
    {data:{groups:[current]},check:'group_verified',counts:[1,1]},
    {data:{groups:[current]},usage:{...base,groups:1},check:'group_verified',counts:[1,1]},
    {data:{groups:[current]},usage:{...base,locations:1},check:'group_verified',counts:[1,1]},
    {data:{groups:[]},check:'group_inventory_unconfirmed'},
    {data:{groups:[current],pagination:{next:'fixture'}},check:'group_inventory_unconfirmed'},
    {data:{groups:[current],truncated:true},check:'group_inventory_unconfirmed'},
    {data:{groups:[current,current]},check:'group_inventory_ambiguous'},
    {data:{groups:[{...current,uuid:testId}]},check:'group_inventory_usage_mismatch'},
    {data:{groups:[{...current,locations:['other-region']}]},check:'group_inventory_usage_mismatch'},
    {data:{groups:[current,another]},check:'group_plan_quota_exceeded'},
    {data:{groups:[current]},usage:{...base,groups:2},check:'group_plan_quota_exceeded'},
    {deny:true,check:'group_inventory_unconfirmed'}
  ];
  for(const row of cases){
    const f=fixture({handle:({u})=>{
      if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:row.usage||base}});
      if(u.pathname.endsWith('/groups'))return row.deny?httpError(403):ok(row.data);
    }});
    const result=await preflight(env,f.testConfig);
    assert.equal(result.groupEvidence.check,row.check);
    assert.equal(result.readyForIsolatedCheck,row.check==='group_verified');
    assert.equal(result.groupEvidence.accountGroups,(row.usage||base).groups);
    assert.equal(result.groupEvidence.accountLocations,(row.usage||base).locations);
    if(row.counts)assert.deepEqual([result.groupEvidence.inventoryGroups,result.groupEvidence.inventoryLocations],row.counts);
    assert(!result.eligible);assert.equal(f.claims(),0);noMutations(f);
    if(row.check!=='group_verified'){
      const failed=await lifecycle(env,f.testConfig).validate();
      assert.equal(failed.status,'blocked');assert.equal(f.claims(),0);noMutations(f);
    }
  }
});
test('zero group counters do not permit undisclosed database memberships, dynamic quota changes, or a positive undercount',async()=>{
  const current={name:'default',uuid:groupId,locations:['aws-us-east-1']};
  const extra={...created,Name:'another-db',Hostname:'another-db-fixture-org.turso.io',group:'unlisted'};
  const base={rows_read:1,rows_written:1,databases:2,storage_bytes:4096,bytes_synced:0,groups:0,locations:0};
  const f=fixture({handle:({u,init})=>{
    if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:base}});
    if(u.pathname.endsWith('/databases')&&init.method==='GET')return ok({databases:[db,extra]});
    if(u.pathname.endsWith('/groups'))return ok({groups:[current]});
  }});
  const blocked=await lifecycle(env,f.testConfig).validate();
  assert.equal(blocked.groupEvidence.check,'group_inventory_usage_mismatch');noMutations(f);
  const catalog=freeCatalog();catalog.plans[0].quotas.groups=3;catalog.plans[0].quotas.locations=3;
  const other=fixture({handle:({u})=>{
    if(u.pathname.endsWith('/plans'))return ok(catalog);
    if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:{...base,databases:1,locations:1}}});
    if(u.pathname.endsWith('/groups'))return ok({groups:[current,{name:'other',uuid:testId,locations:['private-region']}]});
  }});
  assert.equal((await lifecycle(env,other.testConfig).validate()).groupEvidence.check,'group_inventory_usage_mismatch');noMutations(other);
  const dynamic=fixture({handle:({u})=>u.pathname.endsWith('/usage')?ok({organization:{uuid:groupId,
    usage:{...base,databases:1,rows_read:400000000}}}):null});
  assert.equal((await lifecycle(env,dynamic.testConfig).validate()).reason,'quota_reserved');noMutations(dynamic);
});

test('corroborated zero static counters allow only the existing one-shot synthetic lifecycle and exact cleanup',async()=>{
  const f=fixture({handle:({u,exists})=>{
    if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:{
      rows_read:20,rows_written:3,databases:exists?2:1,storage_bytes:4096,bytes_synced:0,groups:0,locations:0}}});
    if(u.pathname.endsWith('/groups'))return ok({groups:[{name:'default',uuid:groupId,locations:['aws-us-east-1']}]});
  }});
  const runner=lifecycle(env,f.testConfig),result=await runner.validate();
  assert.equal(result.status,'verified');assert.equal(result.cleanup,'verified');assert(!result.eligible);
  assert.equal(f.claims(),1);assert(!f.exists());assert.deepEqual(await runner.validate(),result);
  assert.equal(f.calls.filter(([method,,path])=>method==='POST'&&path.endsWith('/databases')).length,1);
  assert.equal(f.calls.filter(([method])=>method==='DELETE').length,1);
});

test('inventory mismatch diagnostics separate every exact comparison without exposing provider identifiers',async()=>{
  const current={name:'default',uuid:groupId,locations:['aws-us-east-1']};
  const base={rows_read:1,rows_written:1,databases:1,storage_bytes:4096,bytes_synced:0,groups:0,locations:0};
  const catalog=freeCatalog();catalog.plans[0].quotas.groups=3;catalog.plans[0].quotas.locations=3;
  for(const [groups,usage,failed] of [
    [[current,{name:'other',uuid:testId,locations:['private-region']}],{...base,groups:1},['groupCount']],
    [[current,{name:'other',uuid:testId,locations:['private-region']}],{...base,locations:1},['locationCount']],
    [[{...current,name:'private-other'}],base,['selectedName','selectedUuid','selectedLocations','databaseMembership']],
    [[{...current,uuid:testId}],base,['selectedUuid']],
    [[{...current,locations:['private-region']}],base,['selectedLocations']]
  ]){
    const f=fixture({handle:({u})=>{
      if(u.pathname.endsWith('/plans'))return ok(catalog);
      if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage}});
      if(u.pathname.endsWith('/groups'))return ok({groups});
    }});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.groupEvidence.check,'group_inventory_usage_mismatch');
    assert.deepEqual(Object.keys(result.groupEvidence.inventoryAgreement).filter(key=>result.groupEvidence.inventoryAgreement[key]===false),failed);
    assert.equal(f.claims(),0);noMutations(f);
    for(const privateValue of ['private-other','private-region','aws-us-east-1',groupId,testId])assert(!JSON.stringify(result).includes(privateValue));
  }
});

test('overreported billing-cycle counts are conservative bounds for the same existing topology, not new capacity',async()=>{
  const current={name:'default',uuid:groupId,locations:['aws-us-east-1']};
  const catalog=freeCatalog();catalog.plans[0].quotas.groups=2;catalog.plans[0].quotas.locations=2;
  for(const usage of [{groups:0,locations:2},{groups:2,locations:2}]){
    const f=fixture({handle:({u,exists})=>{
      if(u.pathname.endsWith('/plans'))return ok(catalog);
      if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:{
        rows_read:20,rows_written:3,databases:exists?2:1,storage_bytes:4096,bytes_synced:0,...usage}}});
      if(u.pathname.endsWith('/groups'))return ok({groups:[current]});
    }});
    const pre=await preflight(env,f.testConfig);
    assert.equal(pre.status,'metadata_verified');assert(pre.readyForIsolatedCheck&&!pre.eligible);noMutations(f);
    assert.deepEqual([pre.groupEvidence.accountGroups,pre.groupEvidence.accountLocations],[usage.groups,usage.locations]);
    assert.deepEqual([pre.groupEvidence.inventoryGroups,pre.groupEvidence.inventoryLocations],[1,1]);
    const runner=lifecycle(env,f.testConfig),result=await runner.validate();
    assert.equal(result.status,'verified');assert.equal(result.cleanup,'verified');assert(!result.eligible);
    assert.equal(f.claims(),1);assert(!f.exists());assert.deepEqual(await runner.validate(),result);
    const managementMutations=f.calls.filter(([method,host])=>method!=='GET'&&host==='api.turso.tech');
    assert.equal(managementMutations.length,3);
    assert(managementMutations.some(([m,,p])=>m==='POST'&&p.endsWith('/databases')));
    assert(managementMutations.some(([m,,p])=>m==='POST'&&p.includes('/auth/tokens')));
    assert(managementMutations.some(([m,,p])=>m==='DELETE'&&p.endsWith('/databases/'+name)));
    assert(!managementMutations.some(([, ,p])=>p.includes('/groups')));
  }
});
test('every billing count combination requires complete inventory, with positive underreporting and over-limit static counts blocked',async()=>{
  const current={name:'default',uuid:groupId,locations:['aws-us-east-1']};
  const extra={name:'other',uuid:testId,locations:['private-region']};
  const catalog=freeCatalog();catalog.plans[0].quotas.groups=2;catalog.plans[0].quotas.locations=2;
  const cases=[
    {groups:[current,extra],g:1,l:1,reason:'group_inventory_usage_mismatch'},
    {groups:[current],g:3,l:1,reason:'group_plan_quota_exceeded'},
    {groups:[current],g:0,l:3,reason:'group_plan_quota_exceeded'},
    {groups:[current,{...extra,locations:['a','b']}],g:0,l:0,reason:'group_plan_quota_exceeded'},
    {groups:null,g:1,l:1,reason:'group_inventory_unconfirmed'},
    {groups:[current],g:1,l:1,partial:true,reason:'group_inventory_unconfirmed'}
  ];
  for(const row of cases){
    const f=fixture({handle:({u})=>{
      if(u.pathname.endsWith('/plans'))return ok(catalog);
      if(u.pathname.endsWith('/usage'))return ok({organization:{uuid:groupId,usage:{
        rows_read:20,rows_written:3,databases:1,storage_bytes:4096,bytes_synced:0,groups:row.g,locations:row.l}}});
      if(u.pathname.endsWith('/groups'))return row.groups===null?httpError(403):ok({groups:row.groups,...(row.partial?{pagination:{next:'unknown'}}:{})});
    }});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.groupEvidence.check,row.reason);assert(!result.eligible&&!result.readyForIsolatedCheck);
    assert.equal(f.claims(),0);noMutations(f);
  }
});

test('provider-issued new host must be strict new provider DNS name and cannot collide with preexisting identity',async()=>{
  const badHosts=[
    liveHost,'other.example','turso.io','evil.turso.io.example','x.turso.io:443','https://x.turso.io','a@x.turso.io',
    'a%2Eb.turso.io','a..turso.io','-a.turso.io','a-.turso.io','x.turso.io/','X.turso.io',
    'a'.repeat(64)+'.turso.io','a.'.repeat(125)+'turso.io'
  ];
  for(const candidate of [
    ...badHosts.map(Hostname=>({...created,Hostname})),
    {...created,DbId:liveId},
    {...created,Name:original}
  ]){
    const f=fixture({candidate});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.status,'blocked');assert.equal(result.reason,'creation_unconfirmed');
    assert.equal(f.claims(),1);assert(!result.eligible);
    assert(!f.calls.some(([method,,path])=>method==='POST'&&path.includes('/auth/tokens')));
    assert(!f.calls.some(([method])=>method==='DELETE'));
    for(const raw of [candidate.Hostname,platform,liveId,testId])assert(!JSON.stringify(result).includes(raw));
  }
});
test('fresh post-create inventory is required before token issuance and ambiguous inventory never authorizes data-plane writes',async()=>{
  for(const mode of ['missing','duplicate','changedPrior','extra','denied']){
    const f=fixture({handle:({u,init,exists})=>{
      if(init.method==='GET'&&u.pathname.endsWith('/databases')&&exists){
        if(mode==='denied')return httpError(403);
        if(mode==='missing')return ok({databases:[db]});
        if(mode==='duplicate')return ok({databases:[db,{...created,DbId:db.DbId}]});
        if(mode==='changedPrior')return ok({databases:[{...db,Hostname:'changed-prior.turso.io'},created]});
        if(mode==='extra')return ok({databases:[db,created,{...created,Name:'unexpected',DbId:'77777777-7777-7777-7777-777777777777',Hostname:'unexpected.turso.io'}]});
      }
    }});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.status,'blocked');assert.equal(result.reason,'created_inventory_unconfirmed');
    // Cleanup is independently exact and does not depend on the stale
    // listing. The untouched existing DB is verified again after deletion.
    assert.equal(result.cleanup,'verified');assert(!f.exists());
    assert(!f.calls.some(([method,,path])=>method==='POST'&&path.includes('/auth/tokens')));
    assert(!f.calls.some(([,host])=>host===newHost));
    assert.equal(f.calls.filter(([m,,p])=>m==='DELETE'&&p.endsWith('/databases/'+name)).length,1);
  }
});
test('a successful creation response cannot authorize a different fresh hostname or redirect',async()=>{
  for(const mode of ['host','id','group','redirect']){
    const f=fixture({handle:({u,init,exists})=>{
      if(u.pathname.endsWith('/databases/'+name)&&init.method==='GET'&&exists){
        if(mode==='redirect')return new Response(null,{status:302,headers:{Location:'https://outside.example/'}});
        if(mode==='host')return ok({database:{...created,Hostname:'different.turso.io'}});
        if(mode==='id')return ok({database:{...created,DbId:liveId}});
        return ok({database:{...created,group:'other'}});
      }
    }});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.status,'blocked');assert.equal(result.reason,'created_identity_unconfirmed');
    assert(!f.calls.some(([m,,p])=>m==='POST'&&p.includes('/auth/tokens')));
    assert(!f.calls.some(([m])=>m==='DELETE'));assert(f.exists());
  }
});

test('path-safe but non-DNS provider metadata permits exact synthetic cleanup only, never a data-plane token',async()=>{
  const candidate={...created,Hostname:'provider_issued-db.region-fixture.turso.io'};
  const f=fixture({candidate});
  const result=await lifecycle(env,f.testConfig).validate();
  assert.equal(result.status,'blocked');assert.equal(result.reason,'candidate_host_unconfirmed');
  assert.equal(result.cleanup,'verified');assert(!f.exists());assert(!result.eligible);
  assert(!f.calls.some(([m,,p])=>m==='POST'&&p.includes('/auth/tokens')));
  assert(!f.calls.some(([,h])=>h===candidate.Hostname));
  assert.equal(f.calls.filter(([m,,p])=>m==='DELETE'&&p.endsWith('/databases/'+name)).length,1);
  assert(!JSON.stringify(result).includes(candidate.Hostname));
});

test('cleanup confirmation requires the entire original inventory unchanged, not just the live database',async()=>{
  const other={...db,Name:'fixture-secondary',DbId:'66666666-6666-6666-6666-666666666666',Hostname:'fixture-secondary.turso.io'};
  let deleted=false;
  const f=fixture({handle:({u,init,exists,setExists})=>{
    const rel=u.pathname.slice(('/v1/organizations/'+org).length);
    if(rel==='/usage')return ok({organization:{uuid:groupId,usage:{rows_read:20,rows_written:3,databases:exists?3:2,
      storage_bytes:4096,bytes_synced:0,groups:1,locations:1}}});
    if(rel==='/databases'&&init.method==='GET')return ok({databases:deleted?[db]:exists?[db,other,created]:[db,other]});
    if(rel==='/databases/'+name&&init.method==='DELETE'){assert(exists);setExists(false);deleted=true;return ok({database:name});}
  }});
  const result=await lifecycle(env,f.testConfig).validate();
  assert.equal(result.status,'blocked');assert.equal(result.cleanup,'unconfirmed');assert(!result.eligible);
  assert.equal(f.calls.filter(([m])=>m==='DELETE').length,1);
  assert(!f.calls.some(([m,,p])=>m==='DELETE'&&!p.endsWith('/databases/'+name)));
});

test('explicitly partial database inventory envelopes fail closed at preflight, post-create and cleanup',async()=>{
  for(const phase of ['pre','post','cleanup']){
    let deleted=false;
    const f=fixture({handle:({u,init,exists,setExists})=>{
      const rel=u.pathname.slice(('/v1/organizations/'+org).length);
      if(rel==='/databases'&&init.method==='GET'){
        if(phase==='pre'&&!exists&&!deleted||phase==='post'&&exists||phase==='cleanup'&&deleted)
          return ok({databases:exists?[db,created]:[db],pagination:{next:'fixture'}});
      }
      if(rel==='/databases/'+name&&init.method==='DELETE'){assert(exists);setExists(false);deleted=true;return ok({database:name});}
    }});
    const result=await lifecycle(env,f.testConfig).validate();
    assert.equal(result.status,'blocked');assert(!result.eligible);
    if(phase==='pre'){assert.equal(result.reason,'invalid_inventory_or_usage');assert.equal(f.claims(),0);noMutations(f);}
    if(phase==='post'){assert.equal(result.reason,'created_inventory_unconfirmed');assert.equal(result.cleanup,'verified');
      assert(!f.calls.some(([m,,p])=>m==='POST'&&p.includes('/auth/tokens')));}
    if(phase==='cleanup'){assert.equal(result.cleanup,'unconfirmed');assert.equal(f.calls.filter(([m])=>m==='DELETE').length,1);}
  }
});

test('read-only existing configuration diagnostics distinguish fixed states and never authorize or disclose raw metadata',async()=>{
  const f=fixture({handle:({u})=>u.pathname.endsWith('/databases/'+original+'/configuration')?ok({
    size_limit:'5gb',allow_attach:null,block_reads:false,block_writes:'malformed-private',delete_protection:true,
    allowed_ips:['private-ip-address'],allowed_aws_vpc_ids:['private-vpc']
  }):null});
  const report=await preflight(env,f.testConfig);
  assert.deepEqual(report.existingConfiguration,{endpointStatus:'available',sizeSyntax:'units',sizeWithinTestLimit:'exceeds',allowAttach:'null',
    blockReads:'false',blockWrites:'invalid',deleteProtection:'true'});
  assert(report.readyForIsolatedCheck&&!report.eligible);noMutations(f);
  for(const value of ['5gb','malformed-private','private-ip-address','private-vpc',platform])assert(!JSON.stringify(report).includes(value));
});
test('candidate size cap accepts documented bounded byte/unit forms only and never relaxes unknown attachment or safety flags',async()=>{
  const base={size_limit:'1048576',allow_attach:false,block_reads:false,block_writes:false,delete_protection:false};
  const cases=[
    [{size_limit:'1mb'},'verified','within'],
    [{size_limit:'1024kb'},'verified','within'],
    [{size_limit:1048576},'verified','within'],
    [{size_limit:'1048577'},'blocked','exceeds'],
    [{size_limit:'2mb'},'blocked','exceeds'],
    [{size_limit:'0'},'blocked','unconfirmed'],
    [{size_limit:'1.0mb'},'blocked','unconfirmed'],
    [{size_limit:'unlimited'},'blocked','unconfirmed'],
    [{size_limit:null},'blocked','unconfirmed'],
    [{allow_attach:undefined},'blocked','within'],
    [{allow_attach:true},'blocked','within'],
    [{allow_attach:null},'blocked','within'],
    [{block_reads:'false'},'blocked','within'],
    [{block_writes:true},'blocked','within'],
    [{delete_protection:true},'blocked','within']
  ];
  for(const [patch,status,bound] of cases){
    const f=fixture({handle:({u})=>u.pathname.endsWith('/databases/'+name+'/configuration')?ok({...base,...patch,
      allowed_ips:['private-address'],allowed_aws_vpc_ids:['private-vpc']}):null});
    const report=await lifecycle(env,f.testConfig).validate();
    assert.equal(report.status,status);assert.equal(report.cleanup,'verified');assert(!f.exists());assert(!report.eligible);
    assert.equal(report.candidateConfiguration.sizeWithinTestLimit,bound);
    assert(!JSON.stringify(report).includes('private-address')&&!JSON.stringify(report).includes('private-vpc'));
    if(status==='blocked'){
      assert.equal(report.reason,'test_database_configuration_unconfirmed');
      assert(!f.calls.some(([m,,p])=>m==='POST'&&p.includes('/auth/tokens')));
      assert(!f.calls.some(([,h])=>h===newHost));
    }
  }
});

test('one bounded disposable configuration repair, fresh identity before and after',async()=>{
  const good={size_limit:String(MAX_SIZE),allow_attach:false,block_reads:false,block_writes:false,delete_protection:false};
  for(const mode of ['safe','success','unsafe_readback','missing_readback','denied','ambiguous','changed_before','changed_after','changed_persistent','group_before','group_after','inventory_before','inventory_after','flags','initial_denied']){
    let confGets=0,patches=0,lookup=0,groups=0,inventories=0;
    const f=fixture({handle:({u,init,exists})=>{
      const rel=u.pathname.slice(('/v1/organizations/'+org).length);
      if(exists&&rel==='/databases/'+name&&init.method==='GET'){
        lookup++;if(mode==='changed_before'&&lookup===2||mode==='changed_after'&&lookup===3||mode==='changed_persistent'&&lookup>=3)return ok({database:{...created,DbId:liveId}});
      }
      if(exists&&rel==='/groups/default'&&init.method==='GET'){
        groups++;if(mode==='group_before'&&groups===2||mode==='group_after'&&groups===3)return ok({group:{name:'default',uuid:liveId,locations:['aws-us-east-1']}});
      }
      if(exists&&rel==='/databases'&&init.method==='GET'){
        inventories++;if(mode==='inventory_before'&&inventories===2||mode==='inventory_after'&&inventories===3)return ok({databases:[db,created,{Name:'extra',DbId:groupId,Hostname:'extra-fixture.turso.io',group:'default'}]});
      }
      if(rel==='/databases/'+name+'/configuration'){
        if(init.method==='PATCH'){
          patches++;assert.deepEqual(JSON.parse(init.body),{size_limit:String(MAX_SIZE),allow_attach:false});
          if(mode==='denied')return httpError(403);
          if(mode==='ambiguous')throw Error(platform);
          return ok(good);
        }
        confGets++;
        if(mode==='safe')return ok(good);
        if(mode==='initial_denied')return httpError(403);
        if(mode==='flags')return ok({...good,allow_attach:true,block_writes:true});
        if(confGets===1)return ok({...good,size_limit:'unlimited',allow_attach:undefined});
        if(mode==='unsafe_readback')return ok({...good,allow_attach:undefined});
        if(mode==='missing_readback')return httpError(404);
        return ok(good);
      }
      if(rel==='/databases/'+original+'/configuration')assert.equal(init.method,'GET');
    }});
    const report=await lifecycle(env,f.testConfig).validate();
    assert.equal(report.status,['safe','success'].includes(mode)?'verified':'blocked',mode);
    assert.equal(patches,['safe','changed_before','group_before','inventory_before','flags','initial_denied'].includes(mode)?0:1,mode);
    const expectedStage={safe:'not_needed',success:'verified',unsafe_readback:'readback_unconfirmed',missing_readback:'readback_unconfirmed',
      denied:'patch_unconfirmed',ambiguous:'patch_unconfirmed',changed_before:'pre_patch_identity_unconfirmed',group_before:'pre_patch_identity_unconfirmed',inventory_before:'pre_patch_identity_unconfirmed',
      changed_after:'post_patch_identity_unconfirmed',changed_persistent:'post_patch_identity_unconfirmed',group_after:'post_patch_identity_unconfirmed',inventory_after:'post_patch_identity_unconfirmed',flags:'ineligible_initial',initial_denied:'ineligible_initial'};
    assert.equal(report.configurationRepair.stage,expectedStage[mode],mode);
    assert.equal(report.configurationRepair.patchStatus,patches?(mode==='denied'?'denied':mode==='ambiguous'?'unknown':'available'):undefined,mode);
    assert.equal(report.configurationRepair.initial.endpointStatus,mode==='initial_denied'?'denied':'available',mode);
    if(mode==='success'){
      assert.equal(report.configurationRepair.initial.sizeSyntax,'invalid');
      assert.equal(report.configurationRepair.initial.allowAttach,'absent');
      assert.equal(report.candidateConfiguration.sizeWithinTestLimit,'within');
      assert.equal(report.candidateConfiguration.allowAttach,'false');
    }
    if(mode==='unsafe_readback')assert.equal(report.candidateConfiguration.allowAttach,'absent');
    if(expectedStage[mode].includes('identity_unconfirmed'))assert.deepEqual(report.candidateConfiguration,report.configurationRepair.initial);
    if(!['safe','success'].includes(mode))assert.equal(report.batches,0,mode);
    assert.equal(f.calls.filter(([m,,p])=>m==='POST'&&p.includes('/auth/tokens')).length,['safe','success'].includes(mode)?1:0,mode);
    assert.equal(report.cleanup,mode==='changed_persistent'?'unconfirmed':'verified',mode);assert.equal(f.exists(),mode==='changed_persistent',mode);assert(!report.eligible);
    if(mode==='changed_persistent')assert.equal(f.calls.filter(([m])=>m==='DELETE').length,0);
    assert(!JSON.stringify(report).includes(platform));
  }
});

function combinedFixture(t){
  const {DatabaseSync}=require('node:sqlite'),sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  let count=0;
  const f=fixture({dataPlane:({requests})=>{
    count++;assert(requests.length===2&&requests[0].type==='batch'&&requests[1].type==='close');
    const batch=requests[0].batch;assert(batch.steps.length<=32);
    const results=[],errors=[];
    const okCondition=c=>!c?true:c.type==='not'?!okCondition(c.cond):!!results[c.step]&&!errors[c.step];
    for(const {condition,stmt} of batch.steps){
      if(!okCondition(condition)){results.push(null);errors.push(null);continue;}
      try{
        const q=sql.prepare(stmt.sql);q.setReadBigInts(true);
        const args=(stmt.args||[]).map(arg=>arg.type==='integer'?BigInt(arg.value):arg.type==='null'?null:arg.value);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(row=>cols.map(({name})=>{const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};}));
        results.push({cols,rows});errors.push(null);
      }catch(e){results.push(null);errors.push({message:e.message});}
    }
    return ok({results:[{type:'ok',response:{type:'batch',result:{step_results:results,step_errors:errors}}},{type:'ok',response:{type:'close'}}]});
  }});
  return {...f,count:()=>count};
}
test('v2 lifecycle executes fixed 36 bounded application+fence batches with exact disposable cleanup, not v1 limit',async t=>{
  const f=combinedFixture(t);
  const denied=await lifecycleV2(env,{...f.testConfig,allowV2:false}).validate();
  assert.equal(denied.reason,'creation_not_authorized');assert.equal(f.claims(),0);assert.equal(f.count(),0);
  const runner=lifecycleV2(env,{...f.testConfig,allowV2:true,permitBatch:()=>true});
  const r=await runner.validate();assert.equal(r.status,'verified');assert.equal(r.cleanup,'verified');
  assert.equal(r.batches,36);assert.equal(r.appBatches,24);assert.equal(r.fenceBatches,12);assert.equal(r.tables,18);
  assert(Object.values(r.fencing).every(Boolean));assert(Object.values(r.checks).every(Boolean));
  assert.equal(f.count(),36);assert.equal(f.claims(),1);assert(!f.exists());assert.equal(r.eligible,false);
  assert.deepEqual(await runner.validate(),r);assert.equal(f.count(),36);
});

test('composed v2 immutable proof and fixed lifecycle qualify only the isolated new synthetic candidate once',async t=>{
  const {DatabaseSync}=require('node:sqlite'),{codec}=require('./cloud-manager');
  const {createAppProof,TABLE}=require('./cloud-turso-app-proof');
  const {createAppProofV2}=require('./cloud-turso-app-proof-v2');
  const proofDb=new DatabaseSync(':memory:');t.after(()=>proofDb.close());
  const run=async batch=>{proofDb.exec('BEGIN IMMEDIATE');try{const rows=batch.map(x=>proofDb.prepare(x.sql).all(...x.params));proofDb.exec('COMMIT');return rows;}catch(e){proofDb.exec('ROLLBACK');throw e;}};
  const opts={run,scope:'a'.repeat(64),codec:codec(Buffer.alloc(32,5)),budget:()=>true,now:()=>at};
  await createAppProof({...opts,makeLifecycle:claim=>({validate:async()=>{
    assert(await claim({operation:'turso-isolated-validation',attemptId:'1'.repeat(32)}));
    return {status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0,eligible:false};
  }})}).check();
  const originalProof=proofDb.prepare('SELECT * FROM '+TABLE).get(),f=combinedFixture(t);
  const make=()=>createAppProofV2({...opts,allowV2:true,makeLifecycle:claimAttempt=>lifecycleV2(env,{...f.testConfig,claimAttempt,allowV2:true,permitBatch:()=>true})});
  const result=await make().check();
  assert.equal(result.status,'verified');assert.equal(result.cleanup,'verified');assert.equal(result.batches,36);assert.equal(result.eligible,false);
  assert.equal(result.configurationRepair.stage,'not_needed');assert.equal(result.configurationRepair.initial.allowAttach,'false');
  assert.equal(f.count(),36);assert(!f.exists());
  assert.deepEqual(await make().check(),result);assert.equal(f.count(),36);
  assert.deepEqual(proofDb.prepare('SELECT * FROM '+TABLE).get(),originalProof);
});

test('v2 row headroom remains reserved and per-batch meter denial stops data-plane work with exact cleanup',async t=>{
  const near=fixture({handle:({u})=>u.pathname.endsWith('/usage')?ok({organization:{uuid:'44444444-4444-4444-4444-444444444444',usage:{rows_read:399950000,rows_written:3,databases:1,storage_bytes:4096,bytes_synced:0,groups:1,locations:1}}}):null});
  assert.equal((await preflightV2(env,near.testConfig)).reason,'quota_reserved');
  assert.equal(near.claims(),0);noMutations(near);
  const f=combinedFixture(t);let permits=0;
  const r=await lifecycleV2(env,{...f.testConfig,allowV2:true,permitBatch:()=>++permits<=3}).validate();
  assert.equal(r.status,'blocked');assert.equal(r.cleanup,'verified');assert.equal(f.count(),3);assert.equal(f.claims(),1);assert(!f.exists());
});

for(const lostAck of [false,true])test('v3 lifecycle real private Hrana HTTP shape + local SQLite: '+(lostAck?'lost committed ACK':'clean verified fixture'),async t=>{
  const {DatabaseSync}=require('node:sqlite');
  const atomic=require('./cloud-atomic');
  const {lifecycleV3}=require('./turso-isolated-preflight');
  const {sqliteV3Fixture,sqliteV3FixtureSchema}=await import('./cloud-sqlite-v3-fixture.mjs');
  const {createTursoV3FixtureTransport}=await import('./cloud-turso-v3-fixture-transport.mjs');
  const local=new DatabaseSync(':memory:');t.after(()=>local.close());
  const runHrana=async payload=>{
    const step_results=[],step_errors=[];
    const check=c=>!c||c.type==='not'?!c||!check(c.cond):!!step_results[c.step]&&!step_errors[c.step];
    for(const {condition,stmt} of payload.steps){
      if(!check(condition)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const q=local.prepare(stmt.sql);q.setReadBigInts(true);
        const args=(stmt.args||[]).map(a=>a.type==='integer'?BigInt(a.value):a.type==='null'?null:a.value);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(row=>cols.map(({name})=>{const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};}));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    return {step_results,step_errors};
  };
  let httpBatches=0,budget=0,escaped,escapedBatch;
  const f=fixture({dataPlane:async payload=>{
    assert.deepEqual(payload.requests.map(x=>x.type),['batch','close']);assert.ok(payload.requests[0].batch.steps.length<=32);
    httpBatches++;const nativeResult=await runHrana(payload.requests[0].batch);
    if(lostAck&&payload.requests[0].batch.steps.some(x=>x.stmt.sql.startsWith('INSERT INTO ytmr_portable_writer_ticket_v1')))throw Error('Synthetic committed HTTP response lost');
    return ok({results:[{type:'ok',response:{type:'batch',result:nativeResult}},{type:'ok',response:{type:'close'}}]});
  }});
  const d=await lifecycleV3(env,{...f.testConfig,allowV3:false,permitBatch:async()=>true,runSynthetic:async()=>true}).validate();assert.equal(d.status,'deferred');assert.equal(f.calls.length,0);
  let claimCount=0;
  const life=lifecycleV3(env,{...f.testConfig,allowV3:true,
    claimAttempt:async value=>{claimCount++;assert.equal(value.operation,'turso-isolated-v3-validation');return f.testConfig.claimAttempt();},
    permitBatch:async scope=>{assert.equal(scope.provider,'Turso');budget++;return true;},
    runSynthetic:async({scope,sendBatch,quarantine,isQuarantined})=>{
      assert.equal(scope.kind,'turso-v3-isolated-disposable');assert.equal(scope.maxBatches,128);assert.ok(Object.isFrozen(scope));
      for(const value of [jwt,platform,newHost,testId])assert.ok(!JSON.stringify(scope).includes(value));
      escapedBatch=sendBatch;
      // Only the simulated local provider DB is pre-seeded in this test.
      // Real hosted provisioning of this exact v3 schema is not implemented.
      for(const x of sqliteV3FixtureSchema('turso',{generationBound:true}))local.prepare(x.sql).run(...x.params);
      local.prepare('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)').run(scope.namespace,'Turso');
      local.prepare('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?,?)').run(scope.namespace,scope.generation,scope.databaseDigest);
      const prior='9007199254740993',epoch='9007199254740994',migrationId='a'.repeat(64),transferId='b'.repeat(64),guard='ytmr_portable_writer_guard_v1';
      local.prepare('UPDATE '+guard+' SET epoch=CAST(? AS INTEGER),revision=10').run(prior);
      const native=sqliteV3Fixture({namespace:scope.namespace,provider:'Turso',fixtureGeneration:scope.generation,fixtureDatabaseDigest:scope.databaseDigest,runAtomic:atomic.turso(runHrana),readAuthority:async()=>null});
      const {p}=await native.captureFixtureCheckpoint();local.prepare('UPDATE '+guard+' SET digest=?').run(p.digest);
      const claim={namespace:scope.namespace,migrationId,epoch,transferId,target:'Turso',priorEpoch:prior,checkpoint:p};
      const legacyEpoch=String(BigInt(prior)-1n),legacy={migrationId,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Supabase',epoch:legacyEpoch,checkpoint:p};
      const retirement={namespace:scope.namespace,migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch,retiredEpoch:prior,checkpoint:p,
        floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:prior,phase:'retired_v2:'+migrationId,checkpointDigest:p.digest,proofDigest:'4'.repeat(64)}]))};
      let phase='pending';
      const authority=()=>JSON.stringify({version:3,namespace:scope.namespace,index:'1',phase,epoch,owner:'Turso',legacy,retirement,checkpoint:p,transfer:{id:transferId,from:null,target:'Turso',priorEpoch:prior,checkpoint:p}});
      escaped=createTursoV3FixtureTransport({scope,sendBatch,now:()=>at,readAuthority:async()=>authority(),reserve:async()=>true,quarantine,isQuarantined});
      assert.equal(await escaped.verifySeal(prior,p),true);assert.equal(await escaped.activate(claim),true);phase='active';
      const device={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
      if(lostAck){await assert.rejects(escaped.invoke(claim,'insertDevice',[device]));assert.equal(escaped.status().state,'uncertain');
        const before=httpBatches;await assert.rejects(escaped.invoke(claim,'insertDevice',[device]));await assert.rejects(escaped.inspect());
        const reconstructed=createTursoV3FixtureTransport({scope,sendBatch,now:()=>at,readAuthority:async()=>authority(),reserve:async()=>true,quarantine,isQuarantined});
        assert.equal(reconstructed.status().state,'uncertain');await assert.rejects(reconstructed.invoke(claim,'insertDevice',[device]));await assert.rejects(reconstructed.inspect());
        await assert.rejects(sendBatch({steps:[{stmt:{sql:'SELECT 1'}}]},{timeoutMs:100,deadlineAt:at+100}));assert.equal(httpBatches,before);assert.equal(local.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,1);await escaped.close();return false;}
      await escaped.invoke(claim,'insertDevice',[device]);assert.deepEqual(await escaped.invoke(claim,'lookupDevice',[device.id]),device);
      assert.equal(await escaped.freeze(claim),true);await escaped.close();return true;
    }});
  const result=await life.validate();assert.equal(result.status,lostAck?'blocked':'verified');assert.equal(result.cleanup,'verified');assert.equal(result.eligible,false);assert.equal(httpBatches,budget);assert.equal(result.batches,httpBatches);assert.equal(claimCount,1);assert.equal(f.exists(),false);
  for(const value of [org,platform,newHost,testId,jwt])assert.ok(!JSON.stringify(result).includes(value));
  const before=f.calls.length;await assert.rejects(escaped.inspect());await assert.rejects(escapedBatch({steps:[{stmt:{sql:'SELECT 1'}}]}));assert.equal(f.calls.length,before);
});

for(const hanging of [false,true])test('v3 delayed or hung permit stops before physical Hrana fetch: '+hanging,async()=>{
  const {lifecycleV3}=require('./turso-isolated-preflight');
  const f=fixture();let clock=at,signal,permits=0;
  const life=lifecycleV3(env,{...f.testConfig,allowV3:true,now:()=>clock,
    permitBatch:async(_scope,context)=>{permits++;signal=context.signal;if(hanging)return new Promise(()=>{});clock=at+101;return true;},
    runSynthetic:async({sendBatch})=>{await assert.rejects(sendBatch({steps:[{stmt:{sql:'SELECT 1'}}]},{timeoutMs:100,deadlineAt:at+100}));return false;}});
  const result=await life.validate();assert.equal(result.status,'blocked');assert.equal(result.cleanup,'verified');assert.equal(permits,1);assert.equal(signal.aborted,true);
  assert.equal(f.calls.filter(([,host])=>host===newHost).length,0);assert.equal(f.exists(),false);
});

test('Turso partial native observer uses one reserved exact read-only metadata GET without inferring capability',async()=>{
 const {createTursoNativeMetadataObserver:make,tursoNativeResourceDigests:digests}=require('./turso-isolated-preflight');
 const database={Name:db.Name,DbId:db.DbId,Hostname:db.Hostname,group:db.group};
 const candidate={provider:'Turso',contract:'hrana-v2:pipeline-begin-immediate-v3',...digests(org,liveId),deploymentDigest:'1'.repeat(64),bindingDigest:'2'.repeat(64),principalScopeDigest:'3'.repeat(64),regionDigest:'4'.repeat(64),adapterDigest:'5'.repeat(64),transportDigest:'6'.repeat(64),schemaDigest:'7'.repeat(64)};
 const excludedLiveResourceDigests=[digests(org,testId).databaseDigest],controller=new AbortController();
 const request={provider:'Turso',candidate,excludedLiveResourceDigests,signal:controller.signal};let calls=0,reserves=0,clock=at,resultRow={...db},allowed=true,http=200,wait=false,unblock;
 const config={org,database,excludedDatabases:[testId],token:platform,reserve:async()=>{reserves++;return allowed;},now:()=>clock,fetchImpl:async(address,init)=>{
  calls++;assert.equal(address,'https://api.turso.tech/v1/organizations/'+org+'/databases/'+original);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.body,undefined);assert.equal(init.headers.Authorization,'Bearer '+platform);assert.equal(init.signal.aborted,false);if(wait)await new Promise(r=>unblock=r);return http===200?ok({database:resultRow}):httpError(http);}};
 const o=make(config);assert.equal(await o.observe(request),null);assert.equal(calls,0);
 assert.deepEqual((await Promise.all([o.reserve(request),o.reserve(request)])).sort(),[false,true]);assert.equal(reserves,1);
 const result=await o.observe(request);assert.equal(calls,1);assert.equal(result.status,'partial');assert.deepEqual(result.descriptor,candidate);for(const k of ['nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified'])assert.equal(result[k],false);for(const v of [org,platform,liveId,liveHost])assert(!JSON.stringify(result).includes(v));assert.equal(await o.observe(request),null);assert.equal(calls,1);
 for(const invalid of [{...db,DbId:testId},{...db,Hostname:newHost},{...db,group:'wrong-group'},{...db,Name:'wrong-name'}]){resultRow=invalid;assert.equal(await o.reserve(request),true);assert.equal(await o.observe(request),null);}
 resultRow={...db};http=403;assert.equal(await o.reserve(request),true);assert.equal(await o.observe(request),null);http=200;
 const before=calls;allowed=false;assert.equal(await o.reserve(request),false);assert.equal(await o.observe(request),null);allowed=true;
 assert.equal(await o.reserve({...request,candidate:{...candidate,extra:'private'}}),false);assert.equal(await o.reserve({...request,candidate:{...candidate,databaseDigest:'8'.repeat(64)}}),false);assert.equal(calls,before);
 wait=true;assert.equal(await o.reserve(request),true);const pending=o.observe(request);assert.equal(typeof unblock,'function');assert.equal(await o.reserve(request),false);unblock();assert.equal((await pending).status,'partial');wait=false;
 assert.equal(await o.reserve(request),true);assert.equal((await o.observe(request)).status,'partial');assert.equal(calls,before+2);
 assert.equal(await o.reserve(request),true);assert.equal(await o.observe({...request,candidate:{...candidate,adapterDigest:'8'.repeat(64)}}),null);assert.equal(await o.observe(request),null);assert.equal(calls,before+2);
 assert.equal(await o.reserve(request),true);controller.abort();assert.equal(await o.observe(request),null);assert.equal(calls,before+2);
 const ids=[testId,groupId];delete ids[1];assert.throws(()=>make({...config,excludedDatabases:ids}),/Candidate metadata scope unavailable/);const proto=Object.create(Array.prototype);proto[1]=groupId;Object.setPrototypeOf(ids,proto);assert.throws(()=>make({...config,excludedDatabases:ids}),/Candidate metadata scope unavailable/);
});

test('separately scoped configuration retry always independently verifies PATCH and never mints a token or dispatches SQL',async()=>{
  const {lifecycleConfigurationV3}=require('./turso-isolated-preflight');
  const good={size_limit:String(MAX_SIZE),allow_attach:false,block_reads:false,block_writes:false,delete_protection:false};
  for(const mode of ['already_safe','repaired','absent','null','denied','too_large']){
    let reads=0,patches=0,claims=0;
    const f=fixture({handle:({u,init})=>{
      if(u.pathname.endsWith('/databases/'+name+'/configuration')){
        if(init.method==='PATCH'){patches++;assert.deepEqual(JSON.parse(init.body),{size_limit:String(MAX_SIZE),allow_attach:false});return mode==='denied'?httpError(403):ok(good);}
        reads++;return ok(reads===1&&mode!=='already_safe'?{...good,size_limit:'unlimited',allow_attach:undefined}:mode==='absent'?{...good,allow_attach:undefined}:mode==='null'?{...good,allow_attach:null}:mode==='too_large'?{...good,size_limit:'2mb'}:good);
      }
    }});
    const options={...f.testConfig,permitMutation:()=>true,claimAttempt:async v=>{claims++;assert.equal(v.operation,'turso-isolated-v3-configuration');return f.testConfig.claimAttempt();}};
    assert.equal((await lifecycleConfigurationV3(env,options).validate()).status,'deferred');assert.equal(f.calls.length,0);
    const report=await lifecycleConfigurationV3(env,{...options,allowConfigurationV3:true}).validate();
    assert.equal(report.status,['already_safe','repaired'].includes(mode)?'verified':'blocked',mode);
    assert.equal(claims,1);assert.equal(patches,1);assert.equal(report.batches,0);assert.equal(report.cleanup,'verified');assert.equal(report.eligible,false);
    assert.equal(f.calls.filter(([m,h,p])=>p.includes('/auth/tokens')||p.includes('/pipeline')).length,0);
  }
});

test('actual config V3 admin, durable proof and real management lifecycle compose into one isolated create/PATCH/GET/delete',async t=>{
  const {DatabaseSync}=require('node:sqlite'),{createHash}=require('node:crypto'),{codec}=require('./cloud-manager');
  const {createAppProof,TABLE}=require('./cloud-turso-app-proof');
  const {createAppProofV2,TABLE_V2}=require('./cloud-turso-app-proof-v2');
  const {createTursoConfigV3Admin}=require('./cloud-turso-config-v3-admin');
  const {lifecycleConfigurationV3}=require('./turso-isolated-preflight');
  const proofDb=new DatabaseSync(':memory:');t.after(()=>proofDb.close());
  const run=async batch=>{proofDb.exec('BEGIN IMMEDIATE');try{const rows=batch.map(x=>proofDb.prepare(x.sql).all(...x.params));proofDb.exec('COMMIT');return rows;}catch(e){proofDb.exec('ROLLBACK');throw e;}};
  const crypt=codec(Buffer.alloc(32,10)),opts={run,scope:createHash('sha256').update(env.TURSO_DATABASE_URL).digest('hex'),codec:crypt,budget:()=>true,now:()=>at};
  const blocker={status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0,eligible:false};
  const bad={endpointStatus:'available',sizeSyntax:'invalid',sizeWithinTestLimit:'unconfirmed',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'false'};
  const good={size_limit:String(MAX_SIZE),allow_attach:false,block_reads:false,block_writes:false,delete_protection:false};
  await createAppProof({...opts,makeLifecycle:claim=>({validate:async()=>{assert(await claim({operation:'turso-isolated-validation',attemptId:'1'.repeat(32)}));return blocker;}})}).check();
  await createAppProofV2({...opts,allowV2:true,makeLifecycle:claim=>({validate:async()=>{assert(await claim({operation:'turso-isolated-validation',attemptId:'2'.repeat(32)}));return {...blocker,candidateConfiguration:bad};}})}).check();
  const old=[TABLE,TABLE_V2].map(k=>proofDb.prepare('SELECT * FROM '+k).get());
  let confGets=0,patches=0,mints=0,sqlCalls=0,used=0,logs=[];
  const f=fixture({handle:({u,init})=>{
    if(u.pathname.endsWith('/databases/'+name+'/configuration')){
      if(init.method==='PATCH'){patches++;assert.deepEqual(JSON.parse(init.body),{size_limit:String(MAX_SIZE),allow_attach:false});return ok(good);}
      return ok(++confGets===1?{...good,size_limit:'unlimited',allow_attach:undefined}:good);
    }
    if(u.pathname.includes('/auth/tokens')){mints++;throw Error('unexpected mint');}
  },dataPlane:()=>{sqlCalls++;throw Error('unexpected candidate SQL');}});
  const store={configured:true,info:()=>({limit:1000,used,blockedUntil:0}),run:async fn=>{used++;return fn();}};
  const activeEnv={...env,CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL:String(at+60000)};
  const adminOpts={env:activeEnv,now:()=>at,store,crypt,makeAtomic:()=>run,metadata:()=>preflightV2(env,f.testConfig),makeLifecycle:(e,o)=>lifecycleConfigurationV3(e,{...f.testConfig,...o}),log:(...args)=>logs.push(args)};
  const r=await createTursoConfigV3Admin(adminOpts).run();
  assert.equal(r.status,'verified');assert.equal(r.cleanup,'verified');assert.equal(r.applicationCertified,false);assert.equal(r.eligible,false);
  assert.equal(patches,1);assert.equal(confGets,2);assert.equal(mints+sqlCalls,0);assert(!f.exists());
  assert.deepEqual([TABLE,TABLE_V2].map(k=>proofDb.prepare('SELECT * FROM '+k).get()),old);
  assert.equal((await createTursoConfigV3Admin(adminOpts).run()).status,'verified');assert.equal(patches,1);
  assert.equal((await createTursoConfigV3Admin({...adminOpts,env:{...env,CLOUD_TURSO_CONFIG_V3_REPORT:'1'}}).run()).status,'verified');assert.equal(patches,1);
  assert.doesNotMatch(JSON.stringify(logs),new RegExp(platform+'|'+name+'|'+liveHost));
});

test('configuration V3 expiry before actual create or patch denies new mutation, exact cleanup remains permitted',async()=>{
 const {lifecycleConfigurationV3}=require('./turso-isolated-preflight');
 const good={size_limit:String(MAX_SIZE),allow_attach:false,block_reads:false,block_writes:false,delete_protection:false};
 for(const mode of ['expired_create','expired_patch','expired_after_patch','exception']){
  let checks=0,perm=true,patches=0,reads=0;
  const f=fixture({handle:({u,init})=>{
    if(u.pathname.endsWith('/databases/'+name+'/configuration')){
      if(init.method==='PATCH'){patches++;if(mode==='expired_after_patch')perm=false;return ok(good);}
      reads++;return ok(reads===1?{...good,size_limit:'unlimited',allow_attach:undefined}:good);
    }
  }});
  const report=await lifecycleConfigurationV3(env,{...f.testConfig,allowConfigurationV3:true,permitMutation:()=>{
    checks++;if(mode==='exception')throw Error('private');
    return perm&&mode!=='expired_create'&&!(mode==='expired_patch'&&checks===2);
  }}).validate();
  if(mode==='expired_after_patch'){assert.equal(report.status,'verified');assert.equal(patches,1);assert.equal(report.cleanup,'verified');}
  else{
    assert.equal(report.status,'blocked',mode);assert.equal(report.reason,'authorization_window_invalid',mode);assert.equal(patches,0);
    assert.equal(report.cleanup,mode==='expired_patch'?'verified':'not_requested',mode);
  }
  const created=f.calls.filter(([m,,p])=>m==='POST'&&p.endsWith('/databases')).length;
  const deleted=f.calls.filter(([m])=>m==='DELETE').length;
  assert.equal(created,mode==='expired_patch'||mode==='expired_after_patch'?1:0,mode);
  assert.equal(deleted,created,mode);assert(!f.exists());assert.equal(report.batches,0);
  assert.equal(f.calls.filter(([m,,p])=>p.includes('/auth/tokens')||p.includes('/pipeline')).length,0);
 }
});

test('V4 documented 1mb create and size-only PATCH never treat missing attachment proof as safe',async()=>{
 const {lifecycleSizeConfigurationV4}=require('./turso-isolated-preflight');
 const good={size_limit:'1mb',allow_attach:false,block_reads:false,block_writes:false,delete_protection:false};
 for(const mode of ['initial_safe','initial_absent_attach','patch_safe','patch_absent_attach','patch_null_attach','patch_over_limit','patch_denied','patch_bad_request','patch_500','patch_bad_json','patch_no_content','patch_network','expired_create','expired_patch']){
  let patches=0,reads=0,checks=0,creates=0;
  const f=fixture({handle:({u,init,exists,setExists})=>{
    if(init.method==='POST'&&u.pathname.endsWith('/databases')){
      creates++;assert.deepEqual(JSON.parse(init.body),{name,group:'default',size_limit:'1mb'});assert(!exists);setExists(true);return ok({database:created});
    }
    if(u.pathname.endsWith('/databases/'+name+'/configuration')){
      if(init.method==='PATCH'){
        patches++;assert.deepEqual(JSON.parse(init.body),{size_limit:'1mb'});
        if(mode==='patch_denied')return httpError(403);
        if(mode==='patch_bad_request')return httpError(400);
        if(mode==='patch_500')return httpError(500);
        if(mode==='patch_bad_json')return new Response('private response',{status:200});
        if(mode==='patch_no_content')return new Response(null,{status:204});
        if(mode==='patch_network')throw Error(platform);
        return ok(good);
      }
      reads++;
      if(mode==='initial_safe')return ok(good);
      if(mode==='initial_absent_attach')return ok({...good,allow_attach:undefined});
      if(reads===1)return ok({...good,size_limit:'unlimited',allow_attach:undefined});
      return ok(mode==='patch_absent_attach'?{...good,allow_attach:undefined}:mode==='patch_null_attach'?{...good,allow_attach:null}:mode==='patch_over_limit'?{...good,size_limit:'2mb'}:good);
    }
  },dataPlane:()=>assert.fail('candidate SQL prohibited')});
  const opts={...f.testConfig,claimAttempt:async v=>{assert.equal(v.operation,'turso-isolated-v4-size-configuration');return f.testConfig.claimAttempt();},
    allowConfigurationV4:true,permitMutation:()=>{checks++;return mode!=='expired_create'&&!(mode==='expired_patch'&&checks===2);}};
  const runner=lifecycleSizeConfigurationV4(env,opts),r=await runner.validate();
  assert.equal(r.status,['initial_safe','patch_safe'].includes(mode)?'verified':'blocked',mode);assert.equal(r.eligible,false);assert.equal(r.batches,0);
  assert.equal(creates,mode==='expired_create'?0:1,mode);assert.equal(patches,mode.startsWith('initial')||mode.startsWith('expired')?0:1,mode);
  assert.equal(r.cleanup,mode==='expired_create'?'not_requested':'verified',mode);assert(!f.exists());
  if(['initial_absent_attach','patch_absent_attach','patch_null_attach'].includes(mode)){assert.equal(r.reason,'attachment_control_unconfirmed');assert.equal(r.candidateConfiguration.sizeWithinTestLimit,'within');assert.notEqual(r.candidateConfiguration.allowAttach,'false');}
  if(mode==='patch_over_limit')assert.equal(r.candidateConfiguration.sizeWithinTestLimit,'exceeds');
  const patchErrors={patch_denied:[403,'http_error'],patch_bad_request:[400,'http_error'],patch_500:[500,'http_error'],patch_bad_json:[200,'invalid_json'],patch_no_content:[204,'missing_body'],patch_network:[null,'network_or_redirect']};
  if(patchErrors[mode]){assert.deepEqual(r.managementEvidence.patch,{httpStatus:patchErrors[mode][0],kind:patchErrors[mode][1]},mode);assert.equal(r.configurationRepair.stage,'patch_unconfirmed',mode);assert.deepEqual(r.managementEvidence.readback,{httpStatus:200,kind:'json'},mode);}
  if(mode==='patch_safe'||mode==='patch_absent_attach')assert.deepEqual(r.managementEvidence.readback,{httpStatus:200,kind:'json'});
  assert.equal(f.calls.filter(([m,,p])=>p.includes('/auth/tokens')||p.includes('/pipeline')).length,0,mode);
  assert(!JSON.stringify(r).includes(platform));assert(!JSON.stringify(r).includes(name));
  const before=f.calls.length;assert.deepEqual(await runner.validate(),r);assert.equal(f.calls.length,before);
 }
});

test('V4 actual admin plus local encrypted historical claims and real management fixture cannot certify absent attach',async t=>{
 const {DatabaseSync}=require('node:sqlite'),{createHash}=require('node:crypto'),{codec}=require('./cloud-manager');
 const {createAppProof,TABLE}=require('./cloud-turso-app-proof'),{createAppProofV2,TABLE_V2}=require('./cloud-turso-app-proof-v2');
 const {createConfigurationProofV3,TABLE_V3}=require('./cloud-turso-config-proof-v3');
 const {createTursoSizeV4Admin}=require('./cloud-turso-size-v4-admin'),{lifecycleSizeConfigurationV4}=require('./turso-isolated-preflight');
 const proofDb=new DatabaseSync(':memory:');t.after(()=>proofDb.close());
 const run=async batch=>{proofDb.exec('BEGIN IMMEDIATE');try{const rows=batch.map(x=>proofDb.prepare(x.sql).all(...x.params));proofDb.exec('COMMIT');return rows;}catch(e){proofDb.exec('ROLLBACK');throw e;}};
 const crypt=codec(Buffer.alloc(32,12)),opts={run,scope:createHash('sha256').update(env.TURSO_DATABASE_URL).digest('hex'),codec:crypt,budget:()=>true,now:()=>at};
 const blocker={status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0,eligible:false};
 const bad={endpointStatus:'available',sizeSyntax:'invalid',sizeWithinTestLimit:'unconfirmed',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'false'};
 await createAppProof({...opts,makeLifecycle:claim=>({validate:async()=>{assert(await claim({operation:'turso-isolated-validation',attemptId:'1'.repeat(32)}));return blocker;}})}).check();
 await createAppProofV2({...opts,allowV2:true,makeLifecycle:claim=>({validate:async()=>{assert(await claim({operation:'turso-isolated-validation',attemptId:'2'.repeat(32)}));return {...blocker,candidateConfiguration:bad};}})}).check();
 await createConfigurationProofV3({...opts,allowConfigurationV3:true,makeLifecycle:claim=>({validate:async()=>{assert(await claim({operation:'turso-isolated-v3-configuration',attemptId:'3'.repeat(32)}));return {...blocker,candidateConfiguration:bad,configurationRepair:{initial:bad,stage:'patch_unconfirmed',patchStatus:'unknown'}};}})}).check();
 const old=[TABLE,TABLE_V2,TABLE_V3].map(k=>proofDb.prepare('SELECT * FROM '+k).get());
 let posts=0,patches=0,reads=0,sql=0,used=0,logs=[];
 const f=fixture({handle:({u,init,setExists})=>{
  if(init.method==='POST'&&u.pathname.endsWith('/databases')){posts++;assert.deepEqual(JSON.parse(init.body),{name,group:'default',size_limit:'1mb'});setExists(true);return ok({database:created});}
  if(u.pathname.endsWith('/databases/'+name+'/configuration')){
    if(init.method==='PATCH'){patches++;assert.deepEqual(JSON.parse(init.body),{size_limit:'1mb'});return ok({status:'ok'});}
    return ok({size_limit:++reads===1?'unlimited':'1mb',block_reads:false,block_writes:false,delete_protection:false});
  }
 },dataPlane:()=>{sql++;throw Error('unexpected candidate SQL');}});
 const store={configured:true,info:()=>({limit:1000,used,blockedUntil:0}),run:async fn=>{used++;return fn();}};
 const activeEnv={...env,CLOUD_TURSO_SIZE_V4_TEST:'1',CLOUD_TURSO_SIZE_V4_AUTHORIZED_UNTIL:String(at+60000)};
 const adminOpts={env:activeEnv,now:()=>at,store,crypt,makeAtomic:()=>run,metadata:()=>preflightV2(env,f.testConfig),makeLifecycle:(e,o)=>lifecycleSizeConfigurationV4(e,{...f.testConfig,...o}),log:(...args)=>logs.push(args)};
 const r=await createTursoSizeV4Admin(adminOpts).run();
 assert.equal(r.status,'blocked');assert.equal(r.reason,'attachment_control_unconfirmed');assert.equal(r.cleanup,'verified');assert(r.sizeCapVerified);assert(!r.attachmentVerified);assert(!r.applicationCertified);assert(!r.eligible);
 assert.equal(posts,1);assert.equal(patches,1);assert.equal(reads,2);assert.equal(sql,0);assert(!f.exists());
 assert.equal(f.calls.filter(([m,,p])=>p.includes('/auth/tokens')||p.includes('/pipeline')).length,0);
 assert.deepEqual([TABLE,TABLE_V2,TABLE_V3].map(k=>proofDb.prepare('SELECT * FROM '+k).get()),old);
 assert.deepEqual(await createTursoSizeV4Admin(adminOpts).run(),r);assert.equal(posts,1);
 assert.deepEqual(await createTursoSizeV4Admin({...adminOpts,env:{...env,CLOUD_TURSO_SIZE_V4_REPORT:'1'}}).run(),r);assert.equal(posts,1);
 assert.doesNotMatch(JSON.stringify(logs),new RegExp(platform+'|'+name+'|'+liveHost));
});
