'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {preflight,policySummary}=require('./cloudflare-preflight');
const account='a'.repeat(32),token='fixture-secret-not-real',tokenId='b'.repeat(32);
const env={CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token},at=Date.UTC(2026,11,24,10);
const dbId=i=>'00000000-0000-0000-0000-'+i.toString(16).padStart(12,'0');
const workerId='c'.repeat(32);
const ok=(result,result_info)=>new Response(JSON.stringify({success:true,result,result_info}));
const refused=status=>new Response(JSON.stringify({success:false,errors:[{message:tokenId}]}),{status});
function fixture(overrides={}){
  const calls=[];
  const fetchImpl=async (address,init)=>{
    const url=new URL(address),path=url.pathname;
    assert.equal(url.origin,'https://api.cloudflare.com');
    assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer '+token);
    assert.equal(init.body,undefined);
    calls.push(path+url.search);
    if(overrides.handle){const response=overrides.handle(url);if(response)return response;}
    if(path.endsWith('/tokens/verify'))return ok({id:tokenId,status:'active'});
    if(path.endsWith('/tokens/'+tokenId))return ok({id:tokenId,status:'active',name:'private-name',
      token_prefix:'secret-prefix',policies:[{effect:'allow',resources:{['com.cloudflare.api.account.'+account]:'*'},
        permission_groups:[{name:'D1 Metadata Read'},{name:'Workers Metadata Read-Only'},{name:'unknown confidential policy'}]}]});
    if(path.endsWith('/subscriptions'))return refused(403);
    if(path.endsWith('/d1/database'))return ok([{uuid:dbId(1),name:'private-db',file_size:1024},{uuid:dbId(2),file_size:4096}],
      {page:1,count:2,per_page:20,total_count:2});
    if(path.endsWith('/workers/workers'))return ok([{id:workerId,name:'private-worker',previews_base_config:{env:{private:'sensitive-preview-value'}}}],
      {page:1,count:1,total_count:3,per_page:1,total_pages:3});
    assert.fail('Unexpected API path');
  };
  return {calls,fetchImpl};
}
const samples=(read,write,workers)=>[
  {key:'rows_read',used:read},{key:'rows_written',used:write},{key:'worker_requests',used:workers}
].map(row=>({...row,at:at-1000,resetAt:Date.UTC(2026,11,25),source:'provider',scope:'account',limitScope:'account'}));
test('metadata preflight counts visible resources and redacts all credentials and identifiers',async()=>{
  const f=fixture();
  const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at,metrics:samples(500,99,44)});
  assert.equal(result.status,'metadata_checked');
  assert.deepEqual(result.token,{status:'active',type:'account'});
  assert.equal(result.policy.status,'declared_only');
  assert.deepEqual(result.policy.scopes,[{group:'d1_metadata_read',effect:'allow',scope:'this_account'},
    {group:'workers_metadata_read',effect:'allow',scope:'this_account'}]);
  assert.equal(result.policy.unknownGroups,1);
  assert.deepEqual(result.d1,{status:'available',visibleCount:2,visibleStorageBytes:5120,completeVisibleInventory:true});
  assert.deepEqual(result.workers,{status:'available',visibleCount:3,countSource:'provider_reported_visible'});
  assert.equal(result.usage.rowsRead.used,500);
  assert.equal(result.capacityStatus,'unconfirmed');assert.equal(result.plan,'unknown');
  assert(!result.writeVerified&&!result.deployReady&&!result.eligible);
  for(const secret of [account,token,tokenId,workerId,dbId(1),'private-name','private-db','private-worker','secret-prefix','sensitive-preview-value','unknown confidential policy'])assert(!JSON.stringify(result).includes(secret));
  assert.equal(f.calls.length,5);
  assert.equal(result.billing.status,'denied');
  assert.equal(result.deploymentPolicy.status,'no_write_declaration');
  assert.equal(result.dailyStatus,'below_published_reserve_at_sample');
});
test('resource list availability never implies edit or deploy permission, and user token fallback is read-only',async()=>{
  const f=fixture({handle:url=>{
    if(url.pathname.includes('/accounts/')&&url.pathname.endsWith('/tokens/verify'))return refused(403);
    if(url.pathname==='/client/v4/user/tokens/verify')return ok({id:tokenId,status:'active'});
    if(url.pathname==='/client/v4/user/tokens/'+tokenId)return refused(403);
  }});
  const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at});
  assert.deepEqual(result.token,{status:'active',type:'user'});
  assert.equal(result.policy.status,'denied');assert.equal(result.d1.status,'available');
  assert.equal(result.workers.status,'available');assert.equal(result.writeVerified,false);
  assert.equal(result.deployReady,false);assert.equal(result.usage.rowsRead,null);
});
test('declared write groups and deny conditions never authorize writes or infer resource-specific scope',async()=>{
  const summary=policySummary([
    {effect:'allow',resources:{['com.cloudflare.api.account.'+account]:'*'},permission_groups:[{name:'D1 Write'},{name:'Workers Admin'}]},
    {effect:'deny',resources:{'com.cloudflare.api.account.*':'*'},permission_groups:[{name:'Workers Admin'}]},
    {effect:'allow',resources:{['com.cloudflare.api.account.worker.'+workerId]:'*'},permission_groups:[{name:'Individual Workers Editor'}]}
  ],account);
  assert.deepEqual(summary.scopes,[{group:'d1_write',effect:'allow',scope:'this_account'},
    {group:'workers_admin',effect:'allow',scope:'this_account'},{group:'workers_admin',effect:'deny',scope:'all_accounts'},
    {group:'individual_workers_editor',effect:'allow',scope:'resource_specific_or_other'}]);
  assert(!JSON.stringify(summary).includes(account));assert(!JSON.stringify(summary).includes(workerId));
});
test('bounded D1 pagination never infers full storage from partial sizes or incomplete inventory',async()=>{
  const f=fixture({handle:url=>{
    if(!url.pathname.endsWith('/d1/database'))return;
    const page=Number(url.searchParams.get('page'));
    if(page===1)return ok(Array.from({length:20},(_,i)=>({uuid:dbId(i+1),file_size:1024})),{page,per_page:20,count:20,total_count:21});
    return ok([{uuid:dbId(21)}],{page,per_page:20,count:1,total_count:21});
  }});
  const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at});
  assert.equal(result.d1.visibleCount,21);assert.equal(result.d1.visibleStorageBytes,null);
  assert.equal(result.d1.completeVisibleInventory,true);assert.equal(result.capacityStatus,'reserve_or_limit_reached');
  const cut=fixture({handle:url=>{
    if(!url.pathname.endsWith('/d1/database'))return;
    const page=Number(url.searchParams.get('page'));
    if(page===1)return ok(Array.from({length:20},(_,i)=>({uuid:dbId(i+1),file_size:1024})),{page,per_page:20,count:20,total_count:80});
    return refused(429);
  }});
  const limited=await preflight(env,{fetchImpl:cut.fetchImpl,now:()=>at});
  assert.deepEqual(limited.d1,{status:'rate_limited',visibleCount:20,visibleStorageBytes:20480,completeVisibleInventory:false});
});
test('verified account metrics warn at reserve boundary, stale or partial estimates are unknown',async()=>{
  const f=fixture();
  const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at,metrics:samples(4000000,2,3)});
  assert.equal(result.capacityStatus,'reserve_or_limit_reached');
  const metrics=samples(5000000,100000,100000);
  metrics[0].source='estimate';metrics[1].partialScope=true;metrics[2].at=at-3*3600000;
  const rejected=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at,metrics});
  assert.deepEqual(rejected.usage,{rowsRead:null,rowsWritten:null,workerRequests:null});
  assert.equal(rejected.capacityStatus,'unconfirmed');
});
test('inactive config or token failures never emit diagnostics containing secret/provider payload',async()=>{
  let calls=0;
  const missing=await preflight({...env,CLOUDFLARE_ACCOUNT_ID:'bad/path'},{fetchImpl:async()=>{calls++;throw Error();}});
  assert.equal(missing.status,'not_configured');assert.equal(calls,0);
  const inactive=fixture({handle:url=>url.pathname.endsWith('/tokens/verify')?ok({id:tokenId,status:'disabled'}):undefined});
  assert.equal((await preflight(env,{fetchImpl:inactive.fetchImpl,now:()=>at})).token.status,'inactive_or_unconfirmed');
  assert.equal(inactive.calls.length,1);
  const failed=await preflight(env,{fetchImpl:async()=>{throw Error(token+account);},now:()=>at});
  assert(!JSON.stringify(failed).includes(token));assert(!JSON.stringify(failed).includes(account));
  assert.equal(failed.d1.status,'unavailable');assert.equal(failed.workers.status,'unavailable');
});

const subscription=(patch={})=>({
  id:'1'.repeat(32),state:'Provisioned',price:0,
  current_period_start:'2026-12-01T00:00:00Z',current_period_end:'2027-01-01T00:00:00Z',
  rate_plan:{id:'free',scope:'account',public_name:'Workers Free',is_contract:false,externally_managed:false},
  ...patch
});
const subscriptionList=rows=>ok(rows,{page:1,per_page:20,count:rows.length,total_count:rows.length});
test('explicit current Workers subscription evidence is distinguished from DNS Free and paid plans',async()=>{
  const explicit=fixture({handle:url=>url.pathname.endsWith('/subscriptions')?
    subscriptionList([subscription()]):undefined});
  const free=await preflight(env,{fetchImpl:explicit.fetchImpl,now:()=>at});
  assert.equal(free.plan,'explicit_free_evidence');
  assert.deepEqual(free.billing,{status:'available',completeVisibleInventory:true,workersEvidence:'explicit_free'});
  assert(!free.deployReady&&!free.eligible&&!free.writeVerified);
  const paid=fixture({handle:url=>url.pathname.endsWith('/subscriptions')?
    subscriptionList([subscription(),subscription({id:'2'.repeat(32),price:5,state:'Paid',
      rate_plan:{id:'WORKERS_PAID',scope:'account',public_name:'Workers Paid',is_contract:false}})]):undefined});
  const conflict=await preflight(env,{fetchImpl:paid.fetchImpl,now:()=>at});
  assert.equal(conflict.plan,'paid_or_contract_evidence');
  assert(!conflict.deployReady);
  assert(!JSON.stringify(conflict).includes('2'.repeat(32)));
  for(const rows of [[],[subscription({rate_plan:{scope:'zone',public_name:'Workers Free',id:'free'}})],
    [subscription({state:'Trial'})],[subscription({current_period_end:'2026-12-20T00:00:00Z'})],
    [subscription({price:0,rate_plan:{scope:'account',public_name:'Workers Free',externally_managed:true,is_contract:false}})]]){
    const f=fixture({handle:url=>url.pathname.endsWith('/subscriptions')?subscriptionList(rows):undefined});
    const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at});
    assert.equal(result.plan,'unknown');assert(!result.deployReady);
  }
});
test('subscription pagination never infers free evidence from a partial or inconsistent list',async()=>{
  const f=fixture({handle:url=>{
    if(!url.pathname.endsWith('/subscriptions'))return;
    const page=Number(url.searchParams.get('page'));
    if(page===1)return ok(Array.from({length:20},(_,i)=>subscription({id:i.toString(16).padStart(32,'0')})),{page,count:20,per_page:20,total_count:21});
    return refused(429);
  }});
  const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at});
  assert.equal(result.billing.status,'rate_limited');
  assert.equal(result.billing.completeVisibleInventory,false);
  assert.equal(result.plan,'unknown');
});
test('declared account Worker create and distinct database metadata never imply deployment or isolation',async()=>{
  const f=fixture({handle:url=>{
    if(url.pathname.endsWith('/tokens/'+tokenId))return ok({id:tokenId,status:'active',policies:[
      {effect:'allow',resources:{['com.cloudflare.api.account.'+account]:'*'},
        permission_groups:[{name:'Workers Admin'},{name:'D1 Write'},{name:'Billing Read'}]}
    ]});
  }});
  const scoped={...env,CLOUDFLARE_D1_DATABASE_ID:dbId(1)};
  const distinct=await preflight(scoped,{fetchImpl:f.fetchImpl,now:()=>at,candidateDatabaseId:dbId(2)});
  assert.equal(distinct.deploymentPolicy.status,'account_create_declared');
  assert.equal(distinct.deploymentPolicy.effectiveVerified,false);
  assert.deepEqual(distinct.namespace,{status:'distinct_visible_unverified',isolatedVerified:false,candidateStorageBytes:4096});
  assert(!distinct.deployReady&&!distinct.eligible);
  assert(!JSON.stringify(distinct).includes(dbId(2)));
  const same=await preflight(scoped,{fetchImpl:f.fetchImpl,now:()=>at,candidateDatabaseId:dbId(1)});
  assert.deepEqual(same.namespace,{status:'production_witness_not_isolated',isolatedVerified:false,candidateStorageBytes:null});
});
test('visible worker count and per-database storage warn conservatively without account-wide budget claims',async()=>{
  const f=fixture({handle:url=>{
    if(url.pathname.endsWith('/workers/workers'))return ok([{id:workerId}],{page:1,count:1,total_count:80,per_page:1});
    if(url.pathname.endsWith('/d1/database'))return ok([{uuid:dbId(1),file_size:400000000}],{page:1,count:1,per_page:20,total_count:1});
  }});
  const result=await preflight(env,{fetchImpl:f.fetchImpl,now:()=>at});
  assert.equal(result.capacityStatus,'reserve_or_limit_reached');
  assert.equal(result.dailyStatus,'unconfirmed');
  assert(!result.deployReady);
});

const analyticsToken='distinct-analytics-fixture-not-real';
const analyticsEnv={...env,CLOUDFLARE_ANALYTICS_TOKEN:analyticsToken};
function billingFallbackFixture(primaryHandler,analyticsHandler){
  const f=fixture({handle:url=>url.pathname.endsWith('/subscriptions')?primaryHandler(url):undefined});
  const analyticsCalls=[];
  return {calls:f.calls,analyticsCalls,fetchImpl:async(address,init)=>{
    if(init.headers.Authorization!=='Bearer '+analyticsToken)return f.fetchImpl(address,init);
    const url=new URL(address);
    // The second credential must never reach another endpoint, account, a
    // redirect, a write request, token introspection or deployment.
    assert.equal(url.origin,'https://api.cloudflare.com');
    assert.equal(url.pathname,'/client/v4/accounts/'+account+'/subscriptions');
    assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.body,undefined);
    analyticsCalls.push(Number(url.searchParams.get('page')));
    return analyticsHandler(url);
  }};
}
test('explicit primary billing denial permits bounded exact-account analytics read fallback only',async()=>{
  for(const status of [401,403]){
    const f=billingFallbackFixture(()=>refused(status),()=>subscriptionList([subscription()]));
    const result=await preflight(analyticsEnv,{fetchImpl:f.fetchImpl,now:()=>at});
    assert.equal(result.plan,'explicit_free_evidence');
    assert.deepEqual(result.billing,{status:'available',completeVisibleInventory:true,workersEvidence:'explicit_free',
      credentialSource:'analytics',primaryStatus:'denied',analyticsStatus:'available'});
    assert.equal(result.policy.status,'declared_only');
    assert.equal(result.deploymentPolicy.status,'no_write_declaration');
    assert.deepEqual(f.analyticsCalls,[1]);assert.equal(f.calls.length,5);
    assert(!result.deployReady&&!result.writeVerified&&!result.eligible);
    for(const secret of [analyticsToken,token,tokenId,account])assert(!JSON.stringify(result).includes(secret));
  }
});
test('analytics fallback denial, missing evidence and partial inventory remain unknown and ineligible',async()=>{
  for(const [handler,expectedStatus,expectedCalls] of [
    [()=>refused(403),'denied',[1]],
    [()=>subscriptionList([]),'available',[1]],
    [url=>Number(url.searchParams.get('page'))===1?
      ok(Array.from({length:20},(_,i)=>subscription({id:i.toString(16).padStart(32,'0')})),
        {page:1,per_page:20,count:20,total_count:21}):refused(429),'rate_limited',[1,2]],
    [()=>{throw Error(analyticsToken);},'unavailable',[1]]
  ]){
    const f=billingFallbackFixture(()=>refused(403),handler);
    const result=await preflight(analyticsEnv,{fetchImpl:f.fetchImpl,now:()=>at});
    assert.equal(result.billing.primaryStatus,'denied');
    assert.equal(result.billing.analyticsStatus,expectedStatus);
    assert.equal(result.plan,'unknown');assert.deepEqual(f.analyticsCalls,expectedCalls);
    assert(!result.deployReady&&!result.eligible&&!JSON.stringify(result).includes(analyticsToken));
  }
});
test('no analytics credential on success, missing data, transport errors, rate-limit, late denial or malformed token',async()=>{
  const lateDenial=url=>Number(url.searchParams.get('page'))===1?
    ok(Array.from({length:20},(_,i)=>subscription({id:i.toString(16).padStart(32,'0')})),
      {page:1,per_page:20,count:20,total_count:21}):refused(403);
  for(const primary of [()=>subscriptionList([]),()=>refused(429),()=>refused(500),
    ()=>{throw Error(token);},lateDenial,()=>ok([])]){
    const f=billingFallbackFixture(primary,()=>{assert.fail('Fallback forbidden');});
    const result=await preflight(analyticsEnv,{fetchImpl:f.fetchImpl,now:()=>at});
    assert.equal(result.plan,'unknown');assert.deepEqual(f.analyticsCalls,[]);
    assert.equal(result.billing.credentialSource,undefined);
  }
  for(const candidate of ['',token,'x\ny','x'.repeat(4097),undefined]){
    const f=billingFallbackFixture(()=>refused(403),()=>{assert.fail('Fallback forbidden');});
    const result=await preflight({...env,CLOUDFLARE_ANALYTICS_TOKEN:candidate},{fetchImpl:f.fetchImpl,now:()=>at});
    assert.equal(result.billing.status,'denied');assert.deepEqual(f.analyticsCalls,[]);
    assert.equal(result.plan,'unknown');
  }
});
