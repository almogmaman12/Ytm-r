'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resilience,emergencyAllowed}=require('./cloud-resilience');
const {createD1}=require('./cloudflare-d1');
const {usage}=require('./cloud-usage');
test('all 64 availability combinations keep SQLite stores out of writer elections',()=>{
  for(let mask=0;mask<64;mask++){
    const [neon,supabase,witness]=[1,2,4].map(bit=>!!(mask&bit));
    const sealed=neon&&supabase&&witness;
    const report=resilience({primary:'Neon',replication:{ready:sealed,tables:18},witness:witness?'verified':'uncertain',database:neon||supabase?'verified':'uncertain',health:{Neon:neon?'connected':'unavailable',Supabase:supabase?'connected':'unavailable'}});
    assert.equal(report.adapters.filter(a=>a.eligible).length,sealed?2:0);
    assert.equal(report.adapters.some(a=>!['Neon','Supabase'].includes(a.name)&&a.eligible),false);
    if(!witness||!neon&&!supabase)assert.equal(report.mode,'blocked');
    assert.equal(report.queue.enabled,false);
    assert.deepEqual(report.journal,{mode:'staged',active:false});
  }
});
test('provider health and database authorization uncertainty prevent false eligibility',()=>{
  const report=resilience({primary:'Neon',witness:'verified',database:'verified',replication:{ready:true,tables:18},health:{Neon:'connected',Supabase:'unavailable'}});
  assert.deepEqual(report.adapters.filter(a=>a.eligible).map(a=>a.name),['Neon']);
  const blocked=resilience({primary:'Neon',witness:'verified',database:'uncertain',replication:{ready:true,tables:18},health:{Neon:'unavailable',Supabase:'unavailable'}});
  assert.equal(blocked.mode,'blocked');assert.equal(blocked.adapters.some(a=>a.eligible),false);
});
test('emergency operation allowlist excludes paired, new, insecure and privileged requests',()=>{
  const ctx={joined:true,secure:true,paired:false,pcOnline:true};
  const allowed=(cmd,patch={},value)=>emergencyAllowed('phone',{type:'cmd',cmd,value},{...ctx,...patch});
  assert(allowed('play'));assert(allowed('ops_cloud',{}, {action:'sync'}));
  for(const patch of [{joined:false},{secure:false},{paired:true},{pcOnline:false}])assert(!allowed('play',patch));
  for(const cmd of ['phone_layout','pair','ai_share','pc_files','calendar','native_action','password_vault_request','ops_push'])assert(!allowed(cmd));
  assert(!allowed('ops_cloud',{}, {action:'preferences'}));
  assert(!allowed('ops_cloud',{}, {action:'backup'}));
});
test('D1 REST rejects partial or unexpected multi-results; internal reserve protects witness',async()=>{
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'synthetic'};
  const d1=createD1(env,async()=>({ok:true,json:async()=>({success:true,result:[{success:true,results:[]},{success:false}]})}));
  await assert.rejects(d1('SELECT 1'));
  const stores={d1:{}};
  const u=usage({},stores);
  u.describe('d1',{used:80,limit:100});
  assert.equal(stores.d1.deferOptional,true);
});

test('guest command requires live matching authority, including fresh permissions',async()=>{
  const {verifyGuestAuthority}=require('./cloud-resilience');
  const guest={id:'fixture',hash:'a',token:'room',paused:false,calendar:false,profile:'viewer'};
  let down=false,current={...guest},valid=true,calls=0;
  const boundary={lookup:async()=>{calls++;if(down)throw Error('offline');return current;},
    active:()=>valid,profile:g=>g.profile,uncertain:()=>down};
  assert.equal(await verifyGuestAuthority(guest,boundary),'verified');
  current={...guest,calendar:true};assert.equal(await verifyGuestAuthority(guest,boundary),'changed');
  current=null;assert.equal(await verifyGuestAuthority(guest,boundary),'removed');
  current={...guest};valid=false;assert.equal(await verifyGuestAuthority(guest,boundary),'removed');
  down=true;const before=calls;assert.equal(await verifyGuestAuthority(guest,boundary),'unavailable');
  assert.equal(calls,before,'never query guest auth during known authority outage');
  down=false;valid=true;boundary.lookup=async()=>{down=true;return current;};
  assert.equal(await verifyGuestAuthority(guest,boundary),'unavailable','failure during lookup also blocks');
});

test('a real verified historical or matching Turso shadow is reported but never writer eligible',()=>{
  const r=require('./cloud-resilience').resilience;
  const routing={primary:'Supabase',witness:'verified',database:'verified',health:{Neon:'connected',Supabase:'connected'},replication:{ready:true,tables:18}};
  for(const stale of [true,false]){
    const result=r(routing,{enabled:true,phase:'verified',stale,sourceAdvanced:stale});
    const turso=result.adapters.find(x=>x.name==='Turso');
    assert.equal(turso.role,'shadow');assert.equal(turso.eligible,false);assert.equal(turso.reason,stale?'historical_checkpoint':'writer_not_qualified');
    assert.equal(result.queue.enabled,false);assert.equal(result.queue.reason,'durability_unverified');
  }
});

test('degraded owner can refresh live connection/playback status but cannot inspect private tabs or settings',()=>{
  const {emergencyAllowed}=require('./cloud-resilience');
  const owner={joined:true,paired:false,secure:true,pcOnline:true};
  for(const cmd of ['connection_check','get_state'])assert.equal(emergencyAllowed('phone',{type:'cmd',cmd},owner),true);
  assert.equal(emergencyAllowed('phone',{type:'cmd',cmd:'connection_check'},{...owner,pcOnline:false}),true);
  for(const cmd of ['chrome_tabs','native_action','native_status','phone_layout','ai_share','password_vault_request'])assert.equal(emergencyAllowed('phone',{type:'cmd',cmd},owner),false);
  assert.equal(emergencyAllowed('phone',{type:'cmd',cmd:'connection_check'},{...owner,paired:true}),false);
  assert.equal(emergencyAllowed('phone',{type:'cmd',cmd:'connection_check'},{...owner,secure:false}),false);
});

test('verified target quota exhaustion suppresses standby eligibility without changing ownership',()=>{
  const base={primary:'Supabase',witness:'verified',database:'verified',health:{Neon:'connected',Supabase:'connected'},replication:{ready:true,tables:18,target:'Neon'}};
  for(const value of [true,false,null]){
    const report=resilience({...base,replication:{...base.replication,targetQuotaExhausted:value}});
    assert.equal(report.mode,'normal');assert.equal(report.database,'verified');
    const [neon,supabase]=report.adapters;
    assert.equal(neon.eligible,value!==true);
    assert.equal(neon.reason,value===true?'quota_pressure':'verified');
    assert.equal(supabase.eligible,true);
    assert.deepEqual(report.fences,{verified:18,total:18});
  }
});

test('coordination design is topology-only and independent of live health or promotion',()=>{
  const topology=require('./cloud-failure-domains').coordinationTopology();
  for(const routing of [null,{primary:'Supabase',witness:'verified',database:'verified',replication:{ready:true,tables:18},health:{Neon:'connected',Supabase:'connected'}}]){
    const report=resilience(routing);
    assert.equal(report.coordinationDesign,topology);
    assert.equal(topology.logicalVoters.length,3);
    assert.equal(topology.knownSupplierGroups.length,2);
    assert.equal(topology.supplierGroupFor.Supabase,topology.supplierGroupFor.Turso);
    assert.equal(topology.supplierIndependenceVerified,false);
    assert.equal(topology.productionEligible,false);
    assert(!('reachableVoters' in topology));assert(!('logicalQuorum' in topology));assert(!('authorityGranted' in topology));
  }
});
