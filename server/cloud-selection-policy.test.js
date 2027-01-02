'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluateSelection,policySettings,PROVIDERS}=require('./cloud-selection-policy');
const now=1700000000000;
function provider(overrides={}){
  return {
    certified:true,connected:true,synchronized:true,observedAt:now,checkpointAt:now,healthySince:now-3600000,
    quota:{complete:true,observedAt:now,remainingFraction:.60,pressure:'normal'},
    forecast:{remainingFraction:.60,observedAt:now},latency:{ms:50,observedAt:now},
    stability:{successFraction:.99,observedAt:now},transferCost:{fraction:.05,observedAt:now},...overrides
  };
}
function input(overrides={}){
  return {now,current:'Supabase',authorityVerified:true,checkpointVerified:true,lastTransferAt:now-3600000,
    providers:{Neon:provider(),Supabase:provider(),D1:provider({certified:false}),Turso:provider({certified:false})},...overrides};
}
function capacity(value){
  return {quota:{complete:true,observedAt:now,remainingFraction:value,pressure:'normal'},forecast:{remainingFraction:value,observedAt:now}};
}
function row(result,name){return result.candidates.find(p=>p.provider===name);}
test('equal evidence retains healthy Supabase, no default preference for Neon',()=>{
  const result=evaluateSelection(input());
  assert.equal(result.recommended,'Supabase');assert.equal(row(result,'Neon').reason,'insufficient_advantage');
});
test('each certified synchronized database can be a materially superior candidate',()=>{
  for(const name of PROVIDERS){
    const current=PROVIDERS.find(p=>p!==name);
    const candidates=Object.fromEntries(PROVIDERS.map(p=>[p,provider(capacity(p===name?.99:.50))]));
    const result=evaluateSelection(input({current,providers:candidates}));
    assert.equal(result.recommended,name);assert.equal(result.advisory,true);
  }
});
test('uncertified D1 and Turso are never recommended despite apparent quota advantage',()=>{
  const p=input();p.providers.D1=provider({...capacity(1),certified:false});p.providers.Turso=provider({...capacity(1),certified:false});
  const result=evaluateSelection(p);
  assert.equal(result.recommended,'Supabase');assert.equal(row(result,'D1').reason,'not_certified');
});
test('incomplete, stale, future or malformed quota is not usable',()=>{
  for(const quota of [
    {complete:false,remainingFraction:1,observedAt:now,pressure:'normal'},
    {complete:true,remainingFraction:1,observedAt:now-7200001,pressure:'normal'},
    {complete:true,remainingFraction:1,observedAt:now+1,pressure:'normal'},
    {complete:true,remainingFraction:Infinity,observedAt:now,pressure:'normal'}
  ]){
    const p=input();p.providers.Neon=provider({quota});
    const result=evaluateSelection(p);assert.equal(row(result,'Neon').reason,'quota_unverified');
    assert.equal(result.recommended,'Supabase');
  }
});
test('existing owner below reserve remains comparable with healthy candidates',()=>{
  const p=input();p.providers.Supabase=provider({...capacity(.10),quota:{complete:true,observedAt:now,remainingFraction:.10,pressure:'critical'}});
  p.providers.Neon=provider(capacity(.90));
  const result=evaluateSelection(p);assert.equal(result.recommended,'Neon');assert.equal(result.advisory,true);
});
test('unknown current data and absent authority evidence fail closed',()=>{
  const p=input();p.providers.Supabase=provider({quota:null});p.providers.Neon=provider(capacity(1));
  assert.equal(evaluateSelection(p).reason,'current_evidence_incomplete');
  for(const field of ['authorityVerified','checkpointVerified']){
    const result=evaluateSelection({...input(),[field]:false});
    assert.equal(result.reason,'authority_unverified');assert.equal(row(result,'Neon').eligible,false);
  }
});
test('unavailable, stale, unsynchronized and unstable candidates excluded',()=>{
  for(const [overrides,reason] of [
    [{connected:false},'health_unverified'],[{observedAt:now-7200001},'stale_health'],
    [{synchronized:false},'checkpoint_unverified'],[{checkpointAt:now+1},'checkpoint_unverified'],
    [{healthySince:now-899999},'stability_window']
  ]){
    const p=input();p.providers.Neon=provider({...capacity(1),...overrides});
    assert.equal(row(evaluateSelection(p),'Neon').reason,reason);
  }
});
test('cooldown and minimum stability cannot be weakened by settings',()=>{
  const p=input({lastTransferAt:now-300001,settings:{cooldownMs:0,stableMs:0}});p.providers.Neon=provider(capacity(1));
  const result=evaluateSelection(p);assert.equal(result.reason,'cooldown');
  assert.equal(result.nextReviewAt,p.lastTransferAt+1800000);
  assert.ok(policySettings({cooldownMs:3600000}).cooldownMs>1800000);
  assert.equal(evaluateSelection({...p,lastTransferAt:now+1}).reason,'transfer_history_unverified');
});
test('hold mode suppresses only advisory elective recommendation',()=>{
  const p=input({settings:{mode:'hold'}});p.providers.Neon=provider(capacity(1));assert.equal(evaluateSelection(p).reason,'policy_hold');
});
test('forecast deficit, transfer cost and small gains prevent churn',()=>{
  const p=input();p.providers.Neon=provider({...capacity(.90),forecast:{remainingFraction:.50,observedAt:now}});
  assert.equal(evaluateSelection(p).recommended,p.current);
  p.providers.Neon=provider({...capacity(.95),transferCost:{fraction:.30,observedAt:now}});
  assert.equal(evaluateSelection(p).recommended,p.current);
  p.providers.Neon=provider(capacity(.79));assert.equal(evaluateSelection(p).recommended,p.current);
});
test('fresh forecast below reserve blocks an apparently high quota',()=>{
  const p=input();p.providers.Neon=provider({...capacity(1),forecast:{remainingFraction:.10,observedAt:now}});
  const result=evaluateSelection(p);assert.equal(result.recommended,'Supabase');assert.equal(row(result,'Neon').reason,'quota_reserved');
});
test('unknown transfer cost blocks an elective recommendation; optional data disclosed',()=>{
  const p=input();p.providers.Neon=provider({...capacity(1),forecast:null,latency:null,stability:null,transferCost:null});
  const c=row(evaluateSelection(p),'Neon');assert.equal(c.reason,'transfer_cost_unverified');
  assert.deepEqual(c.missing,['forecast','latency','stability','transfer_cost']);
});
test('latency and stability adjust paired score, without fabricating missing values',()=>{
  const p=input();p.providers.Neon=provider({...capacity(.80),latency:{ms:10,observedAt:now},stability:{successFraction:1,observedAt:now}});
  assert.equal(evaluateSelection(p).recommended,'Neon');
  p.providers.Neon.latency=null;const result=evaluateSelection(p);assert.equal(result.recommended,p.current);
  assert.deepEqual(row(result,'Neon').missing,['latency']);
});
test('pressure reserves apply independent of large quota values',()=>{
  const p=input();p.providers.Neon=provider({...capacity(1),quota:{complete:true,remainingFraction:1,observedAt:now,pressure:'critical'}});
  assert.equal(row(evaluateSelection(p),'Neon').reason,'quota_pressure');
});
test('deterministic passive evaluation needs no callbacks or clock access',()=>{
  const p=Object.freeze(input());assert.deepEqual(evaluateSelection(p),evaluateSelection(p));
});

test('current retention explains the blocker and distinguishes available evidence from scored factors',()=>{
  const p=input();p.providers.Neon=provider({...capacity(.99),transferCost:null});
  let result=evaluateSelection(p),n=row(result,'Neon');
  assert.equal(result.reason,'retain_current');assert.equal(result.retentionDetail,'transfer_cost_unverified');
  assert.deepEqual(n.availableFactors,['quota','forecast','latency','stability']);
  assert.equal(n.gain,null);assert.equal(n.eligible,false);assert(!n.compared.includes('transfer_cost'));
  p.providers.Supabase=provider({quota:null});
  result=evaluateSelection(p);n=row(result,'Neon');
  assert.equal(result.reason,'current_evidence_incomplete');assert.equal(result.retentionDetail,'quota_unverified');
  assert.deepEqual(n.availableFactors,['forecast','latency','stability']);assert.deepEqual(n.compared,[]);
  assert.equal(n.eligible,false);
  p.providers.Neon.latency={ms:5,observedAt:now+1};p.providers.Neon.stability={successFraction:.99,observedAt:now-7200001};
  assert.deepEqual(row(evaluateSelection(p),'Neon').availableFactors,['forecast']);
});

test('sealed four-provider ranking accounts for exact transfer cost, stale cost, hysteresis and sole survivor',async()=>{
 const {createRecoveryController}=await import('./cloud-authority-recovery.mjs');
 const {isolatedTransportContract:transport}=await import('./cloud-witness-coordinator.mjs');
 async function choose(owner,metrics){
  let time=10000,choice=null;
  const checkpoint={revision:'7',digest:'a'.repeat(64)},epoch='4';
  const adapters=Object.fromEntries(Object.keys(metrics).map(name=>[name,{transport,
   inspect:()=>({...checkpoint,epoch,phase:owner===name?'frozen':'standby'}),verifySeal:()=>true}]));
  const ctrl=createRecoveryController({now:()=>time,cooldownMs:1000,adapters,
   coordinator:{productionEligible:false,inspectAuthority:()=>({owner,phase:'sealed',epoch,checkpoint}),
    startup:()=>assert.fail(),resume:()=>assert.fail(),begin:(name,raw,check)=>{
     assert(check());choice=name;return {status:'pending',owner:name};
    }},witness:{transport,recoverPending:()=>assert.fail()},
   measure:name=>{const [remainingFraction,fraction,revision]=metrics[name];return {provider:name,
    checkedAt:time,quotaSource:'provider',quotaVerified:true,health:'healthy',latencyMs:20,
    remainingFraction,transferCost:{epoch,...checkpoint,observedAt:time,fraction,revision:revision??'7'}};}
  });
  time+=1500;await ctrl.tick();return choice;
 }
 const candidates={Neon:[.95,.55],Supabase:[.9,.01,'6'],'Cloudflare D1':[.97,.79],Turso:[.83,.02]};
 assert.equal(await choose('Neon',candidates),'Turso');
 assert.equal(await choose('Neon',{...candidates,Neon:[.8,.04]}),'Neon');
 for(const provider of Object.keys(candidates))assert.equal(await choose(null,{[provider]:[.8,.01]}),provider);
 assert.equal(await choose(null,{Turso:[.8,.01,'6']}),null);
});
