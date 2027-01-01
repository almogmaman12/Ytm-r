'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createTursoV2Admin,safeReport}=require('./cloud-turso-v2-admin');
const {unknownShadowTable,guardedShadowTarget,provision}=require('./cloud-checkpoints');
const {TABLE_V2,DDL_V2}=require('./cloud-turso-app-proof-v2');
const {migration}=require('./cloud-portable');
const {DatabaseSync}=require('node:sqlite');
const {schemaState}=require('./cloud-shadow-runtime');
const at=Date.UTC(2026,11,25,12);
function fixture(overrides={}){
  let used=0,meta=0,proofs=0,atomic=0,logs=[],limit=400;
  const env={TURSO_DATABASE_URL:'libsql://synthetic.turso.io',CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'};
  const store={configured:true,info:()=>({limit,used,blockedUntil:0}),observe:()=>used++,run:async f=>{used++;return f();}};
  const opts={env,store,crypt:{seal(){},open(){}},now:()=>at,
    metadata:async()=>{meta++;return {readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:at};},
    makeAtomic:()=>{atomic++;return async()=>[];},
    makeLifecycle:(e,o)=>o,
    makeProof:o=>({check:async()=>{proofs++;assert(o.budget(40));await o.run([]);const l=o.makeLifecycle(async()=>true);assert(await l.claimAttempt({}));for(let i=0;i<36;i++)assert(await l.permitBatch());return {status:'verified',cleanup:'verified',tables:18,batches:36,fencing:{staleRejected:true,unfencedRejected:true,rollbackVerified:true,singleWinner:true,ticketCleared:true}};}}),
    log:(...a)=>logs.push(a)};
  const runner=createTursoV2Admin({...opts,...overrides});
  return {runner,env,store,meta:()=>meta,proofs:()=>proofs,atomic:()=>atomic,used:()=>used,logs,limit:v=>limit=v};
}
test('default off, legacy test overlap, and unconfirmed metadata never open a data-plane connection',async()=>{
  for(const flag of [undefined,'0','true']){
    const f=fixture({env:{CLOUD_TURSO_SYNTHETIC_V2_TEST:flag}});
    assert.equal((await f.runner.run()).reason,'disabled');assert.equal(f.atomic(),0);assert.equal(f.meta(),0);
  }
  const both=fixture({env:{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1',CLOUD_TURSO_SYNTHETIC_TEST:'1'}});
  assert.equal((await both.runner.run()).reason,'legacy_probe_enabled');assert.equal(both.atomic(),0);
  const stale=fixture({metadata:async()=>({readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:at-61000})});
  assert.equal((await stale.runner.run()).reason,'metadata_stale');assert.equal(stale.atomic(),0);
});
test('one admin attempt is coalesced, bounded and logs only fixed sanitized fields',async()=>{
  const f=fixture(),p=f.runner.run();assert(f.runner.active());const r=await Promise.all([p,f.runner.run()]);
  assert.deepEqual(r[0],r[1]);assert.equal(r[0].fenceVerified,true);assert.equal(r[0].eligible,false);
  assert.equal(f.meta(),1);assert.equal(f.proofs(),1);assert.equal(f.atomic(),1);assert.equal(f.used(),37);
  assert(!f.runner.active());assert.equal((await f.runner.run()).reason,'already_checked');
  const safe=safeReport({status:'blocked',reason:'credential-here',cleanup:'private-host',token:'secret'});
  assert.equal(safe.reason,'other_blocked');assert.equal(safe.cleanup,'not_requested');assert(!JSON.stringify(safe).includes('secret'));
});
test('local reserve before proof and before each remote batch is enforced',async()=>{
  const f=fixture();f.limit(50);assert.equal((await f.runner.run()).reason,'quota_or_proof_store_unavailable');assert.equal(f.atomic(),0);
  const g=fixture({makeProof:o=>({check:async()=>{const l=o.makeLifecycle(async()=>true);assert(await l.claimAttempt({}));for(let i=0;i<64;i++)assert(await l.permitBatch());assert.equal(await l.permitBatch(),false);return {status:'blocked',reason:'synthetic_test_unconfirmed',cleanup:'verified'};}})});
  await g.runner.run();assert.equal(g.used(),64);
});
test('new isolated proof metadata never expands or blocks exact application schema, unknown app tables still fail guard',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const {sql} of [...provision(),...migration()])db.exec(sql);
  db.exec(DDL_V2);
  const run=async batch=>{db.exec('BEGIN IMMEDIATE');try{const r=batch.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  const target={provider:'turso',run};
  assert.equal(unknownShadowTable(TABLE_V2),false);
  assert.equal(await schemaState(target),'ready');
  const guarded=guardedShadowTarget(target);
  await guarded.run([{sql:'SELECT 1 AS n',params:[]}]);
  db.exec('CREATE TABLE ytmr_unrecognized_v2(id INTEGER PRIMARY KEY)');
  assert.equal(unknownShadowTable('ytmr_unrecognized_v2'),true);
  await assert.rejects(guarded.run([{sql:'SELECT 1 AS n',params:[]}]));
});

test('explicit stored evidence mode cannot create or modify a proof; logs only enum diagnostics',async()=>{
  const f=fixture({env:{TURSO_DATABASE_URL:'libsql://synthetic.turso.io',CLOUD_TURSO_SYNTHETIC_V2_REPORT:'1'},
    makeProof:o=>({check:()=>{assert.fail('test invoked from stored mode');},stored:async()=>{
      assert.equal(o.allowV2,false);assert.equal(o.budget(9),false);
      await assert.rejects(async()=>o.run([{sql:'UPDATE marker SET value=1'}]),/quota reserved/);
      assert.throws(()=>o.makeLifecycle(()=>true),/stored evidence only/);
      await o.run([{sql:'SELECT 1'}]);
      return {status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0,candidateConfiguration:{endpointStatus:'available',sizeSyntax:'null',sizeWithinTestLimit:'unconfirmed',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'false',raw:'not logged'},configurationRepair:{stage:'post_patch_identity_unconfirmed',patchStatus:'available',initial:{endpointStatus:'available',sizeSyntax:'invalid',sizeWithinTestLimit:'unconfirmed',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'false',raw:'not logged'},raw:'not logged'}};
    }})});
  const result=await f.runner.run();assert.equal(result.candidateConfiguration.allowAttach,'absent');assert.equal(result.candidateConfiguration.sizeSyntax,'null');
  assert.equal(result.configurationRepair.stage,'post_patch_identity_unconfirmed');assert.equal(result.configurationRepair.patchStatus,'available');
  assert.equal(result.configurationRepair.initial.allowAttach,'absent');
  const hostile=safeReport({configurationRepair:{stage:'private-stage',patchStatus:'private-token',initial:{raw:'private-body',allowAttach:'private-flag'}}});
  assert.equal(hostile.configurationRepair.stage,'unknown');assert.equal(hostile.configurationRepair.patchStatus,'unknown');
  assert.equal(hostile.configurationRepair.initial.allowAttach,'unknown');assert(!JSON.stringify(hostile).includes('private'));
  assert.equal(result.cleanup,'verified');assert.equal(f.used(),1);assert(!JSON.stringify(f.logs).includes('not logged'));assert.equal(f.logs[0][0],'Turso isolated v2 stored evidence');
});

test('actual local preflight configuration errors and organization denial pass through fixed codes without proof/data-plane access or retries',async()=>{
  const {preflightV2}=require('./turso-isolated-preflight');
  const valid={TURSO_DATABASE_URL:'libsql://synthetic.turso.io',TURSO_ORG_SLUG:'synthetic',TURSO_API_TOKEN:'synthetic-token',CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'};
  for(const [changes,reason] of [
    [{TURSO_DATABASE_URL:''},'live_database_url_missing'],[{TURSO_DATABASE_URL:'https://secret.invalid'},'live_database_url_invalid'],
    [{TURSO_ORG_SLUG:''},'organization_slug_missing'],[{TURSO_ORG_SLUG:'synthetic/private'},'organization_slug_invalid'],
    [{TURSO_API_TOKEN:''},'management_token_missing'],[{TURSO_API_TOKEN:'secret token'},'management_token_invalid']
  ]){
    const env={...valid,...changes};let requests=0;
    const f=fixture({env,metadata:()=>preflightV2(env,{now:()=>at,fetchImpl:()=>{requests++;throw Error('unexpected provider call');}})});
    const report=await f.runner.run();assert.equal(report.reason,reason);assert.equal(report.eligible,false);
    assert.equal(requests+f.atomic()+f.proofs()+f.used(),0);assert.equal((await f.runner.run()).reason,'already_checked');
    assert.doesNotMatch(JSON.stringify(f.logs),/secret|synthetic-token|synthetic\.turso|synthetic\/private/);
  }
  let calls=0;const f=fixture({env:valid,metadata:()=>preflightV2(valid,{now:()=>at,fetchImpl:async()=>{calls++;return new Response('private provider body',{status:403});}})});
  const report=await f.runner.run();assert.equal(report.reason,'organization_denied');assert.equal(calls,1);
  assert.equal(f.atomic()+f.proofs()+f.used(),0);assert.equal((await f.runner.run()).reason,'already_checked');
  assert.equal(calls,1);assert.doesNotMatch(JSON.stringify(f.logs),/private provider body|synthetic-token|synthetic\.turso/);
});
test('blocked metadata preserves only billing and group enum subchecks; no unrelated provider contents or resume authority',async()=>{
  const base={readyForIsolatedCheck:false,plan:'free',overages:'disabled',accountScopeVerified:true,liveGroupVerified:false,checkedAt:at,
    planEvidence:{catalogStatus:'available',subscriptionStatus:'available',verified:true,check:'billing_verified',timelineEvidence:'not_applicable',raw:'secret-body'},
    groupEvidence:{databaseStatus:'available',groupStatus:'available',inventoryStatus:'denied',check:'group_inventory_unconfirmed',groupName:'secret-group',inventoryGroups:99}};
  for(const reason of ['existing_group_unconfirmed','free_plan_catalog_or_subscription_unconfirmed','ambiguous_inventory','candidate_name_unconfirmed','candidate_absence_unconfirmed','invalid_nonce']){
    const f=fixture({metadata:async()=>({...base,reason})});
    const result=await f.runner.run();assert.equal(result.reason,reason);assert.equal(result.metadataFailure.billing.check,'billing_verified');
    assert.equal(result.metadataFailure.group.check,'group_inventory_unconfirmed');assert.equal(result.metadataFailure.group.inventoryStatus,'denied');
    assert.equal(result.metadataFailure.accountScopeVerified,'yes');assert.equal(result.metadataFailure.liveGroupVerified,'no');
    assert.equal(f.atomic()+f.proofs()+f.used(),0);assert.equal(result.eligible,false);
    assert.doesNotMatch(JSON.stringify(f.logs),/secret|inventoryGroups|99/);
    assert.equal((await f.runner.run()).reason,'already_checked');
  }
  const unsafe=safeReport({status:'blocked',reason:'secret-private',metadataFailure:{plan:'private-plan',overages:'private',accountScopeVerified:1,liveGroupVerified:'yes',
    planEvidence:{catalogStatus:'secret',subscriptionStatus:'secret',verified:'yes',check:'private',timelineEvidence:'private'},
    groupEvidence:{databaseStatus:'secret',groupStatus:'private',check:'private',inventoryStatus:'private'}}});
  assert.equal(unsafe.reason,'other_blocked');assert.equal(unsafe.metadataFailure.billing.check,'unknown');assert.equal(unsafe.metadataFailure.group.check,'unknown');
  assert.equal(unsafe.metadataFailure.accountScopeVerified,'unknown');assert.doesNotMatch(JSON.stringify(unsafe),/private|secret/);
  assert.equal(safeReport({status:'verified',metadataFailure:base}).metadataFailure,undefined);
});
