'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createTursoConfigV3Admin,safeReport}=require('./cloud-turso-config-v3-admin');
const {allowedProofBatch,TABLE_V3,DDL_V3}=require('./cloud-turso-config-proof-v3');
const at=1700000000000;
function fixture(options={}){
 let reads=0,atomic=0,metadata=0,proofs=0,life=0,used=0,limit=100,clock=at,logs=[];
 const env={TURSO_DATABASE_URL:'synthetic',CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL:String(at+60000)};
 const store={configured:true,info:()=>({limit,used,blockedUntil:0}),run:async fn=>{used++;return fn();}};
 const opts={env,store,crypt:{seal(){},open(){}},now:()=>clock,metadata:async()=>{metadata++;return {readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:clock};},makeAtomic:()=>{atomic++;return async()=>{reads++;return [];};},
 makeProof:o=>({check:async()=>{proofs++;const l=o.makeLifecycle(async()=>true);assert(l.allowConfigurationV3);assert(await l.claimAttempt({}));return {status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0};},stored:async()=>{proofs++;return {status:'not_run'};}}),makeLifecycle:(env,o)=>{life++;return o;},log:(...args)=>logs.push(args),...options};
 return {run:createTursoConfigV3Admin(opts).run,opts,log:logs,counts:()=>({metadata,atomic,proofs,life,reads,used}),limit:n=>limit=n,clock:n=>clock=n};
}
test('default off, mode overlap, expired/excessive authorizations block before any provider or data query',async()=>{
 const inactive={metadata:0,atomic:0,proofs:0,life:0,reads:0,used:0};
 for(const [flags,reason] of [[{},'disabled'],[{CLOUD_TURSO_CONFIG_V3_TEST:'true'},'disabled'],[{CLOUD_TURSO_CONFIG_V3_TEST:'1'},'authorization_window_invalid'],[{CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL:String(at)},'authorization_window_invalid'],[{CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL:String(at+1800001)},'authorization_window_invalid'],[{CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_CONFIG_V3_REPORT:'1'},'ambiguous_admin_mode'],[{CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'},'legacy_probe_enabled'],[{CLOUD_TURSO_CONFIG_V3_REPORT:'1',CLOUD_TURSO_SYNTHETIC_TEST:'1'},'legacy_probe_enabled']]){
  const f=fixture({env:{TURSO_DATABASE_URL:'synthetic',...flags}});assert.equal((await f.run()).reason,reason);assert.deepEqual(f.counts(),inactive);
 }
});
test('fresh metadata, free quota reserve, and one-shot coalescing remain mandatory',async()=>{
 const f=fixture();const r=await Promise.all([f.run(),f.run()]);assert.deepEqual(r[0],r[1]);assert.equal(f.counts().life,1);assert.equal((await f.run()).reason,'already_checked');
 const g=fixture();g.limit(12);assert.equal((await g.run()).reason,'quota_or_proof_store_unavailable');assert.equal(g.counts().metadata,0);
 const h=fixture({metadata:async()=>({readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:at-60001})});assert.equal((await h.run()).reason,'metadata_stale');assert.equal(h.counts().atomic,0);
});
test('expiry at durable claim prevents a candidate mutation',async()=>{
 let claimCalls=0,f;
 f=fixture({makeProof:o=>({check:async()=>{const l=o.makeLifecycle(()=>{claimCalls++;return true;});f.clock(at+60000);assert.equal(await l.claimAttempt({}),false);return {status:'deferred',reason:'durable_attempt_unavailable'};}})});
 assert.equal((await f.run()).reason,'durable_attempt_unavailable');assert.equal(claimCalls,0);
});
test('admin SQL confinement denies unknown reads, other writes, mixed queries, and direct marker reset',async()=>{
 for(const b of [[{sql:'SELECT * FROM ytmr_devices_v1',params:[]}],[{sql:DDL_V3,params:[]}],[{sql:'DELETE FROM '+TABLE_V3,params:[]}],[{sql:'SELECT 1; DROP TABLE '+TABLE_V3,params:[]}],[{sql:'UPDATE '+TABLE_V3+' SET state=?',params:['running']}]]){
  assert.equal(allowedProofBatch(b,false),false);assert.equal(allowedProofBatch(b,true),false);
  const f=fixture({makeProof:o=>({check:async()=>{await assert.rejects(async()=>o.run(b));return {status:'blocked',reason:'proof_unconfirmed'};}})});
  assert.equal((await f.run()).status,'blocked');assert.equal(f.counts().reads,0);assert.equal(f.counts().used,0);
 }
 const hostile=safeReport({status:'blocked',reason:'raw-secret',candidateConfiguration:{endpointStatus:'raw-secret'},configurationRepair:{initial:{sizeSyntax:'raw-secret'},stage:'raw-secret'},metadataFailure:{plan:'raw-secret'},raw:'raw-secret'});
 assert.doesNotMatch(JSON.stringify(hostile),/raw-secret/);assert.equal(hostile.applicationCertified,false);assert.equal(hostile.eligible,false);
});
test('actual startup entry stays default off and never runs config admin on blocked/shutdown/raw legacy; old exact V2 flags remain',()=>{
 const src=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const a=src.indexOf('  let adminQualificationStarted=false;'),b=src.indexOf('  async function start(){',a);
 assert(a>=0&&b>a);
 const make=new Function('deps',`const {databaseRouter,shuttingDown,process,console,cloudManager}=deps;${src.slice(a,b)}return maybeRunIsolatedTursoAdmin;`);
 for(const [env,route] of [[{},null],[{CLOUD_TURSO_CONFIG_V3_TEST:'true'},null],[{CLOUD_TURSO_CONFIG_V3_TEST:'1'},'v3'],[{CLOUD_TURSO_CONFIG_V3_REPORT:'1'},'v3'],[{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'},'v2'],[{CLOUD_TURSO_SYNTHETIC_V2_REPORT:'1',CLOUD_TURSO_CONFIG_V3_TEST:'1'},'v3']]){
  for(const blocked of [false,true]){let calls=[];const f=make({databaseRouter:{configurationBlocked:blocked},shuttingDown:false,process:{env},console:{warn(){}},cloudManager:{runIsolatedTursoV2:async()=>calls.push('v2'),runIsolatedTursoConfigV3:async()=>calls.push('v3')}});f();f();assert.deepEqual(calls,route&&!blocked?[route]:[]);}
 }
});

test('monotonic elapsed expiry and backwards wall clock permanently revoke mutation permission after claim',async()=>{
 for(const mode of ['monotonic_expiry','clock_regression','monotonic_regression','changed_authorization']){
  let mono=5000,f,claims=0;
  f=fixture({monotonicNow:()=>mono,makeProof:o=>({check:async()=>{
    const lifecycle=o.makeLifecycle(async()=>{claims++;return true;});
    assert(await lifecycle.claimAttempt({}));assert(lifecycle.permitMutation());
    if(mode==='monotonic_expiry')mono+=60000;
    if(mode==='clock_regression')f.clock(at-1);
    if(mode==='monotonic_regression')mono-=1;
    if(mode==='changed_authorization')f.opts.env.CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL=String(at+120000);
    assert.equal(lifecycle.permitMutation(),false,mode);
    mono=5001;f.clock(at+1);f.opts.env.CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL=String(at+60000);
    assert.equal(lifecycle.permitMutation(),false,mode);
    return {status:'blocked',reason:'authorization_window_invalid'};
  }})});
  assert.equal((await f.run()).reason,'authorization_window_invalid');assert.equal(claims,1);
 }
});
