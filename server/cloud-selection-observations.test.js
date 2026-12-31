'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSelectionObservations}=require('./cloud-selection-observations');
const {evaluateSelection}=require('./cloud-selection-policy');
const base=1700000000000,HOUR=3600000;
const pair=(n=20,s=40)=>({Neon:{ok:true,ms:n},Supabase:{ok:true,ms:s}});
test('passive observations require fresh comparable paired samples without additional provider calls',()=>{
 const evidence=createSelectionObservations();
 assert.deepEqual(evidence.read('Neon',base),{});
 assert.equal(evidence.record(base,pair()),true);
 assert.equal(evidence.record(base,pair(1,2)),false);
 assert.equal(evidence.record(base+1,{Neon:{ok:true,ms:3}}),false);
 evidence.record(base+HOUR/6,pair(10,50));assert.deepEqual(evidence.read('Neon',base+HOUR/6),{});
 evidence.record(base+HOUR/3,pair(30,60));
 assert.deepEqual(evidence.read('Neon',base+HOUR/3),{stability:{successFraction:1,observedAt:base},latency:{ms:20,observedAt:base},sampleCount:3,latencySampleCount:3});
 assert.equal(evidence.read('Supabase',base+HOUR/3).latency.ms,50);
 evidence.record(base+HOUR/2,{Neon:{ok:false,ms:null},Supabase:{ok:true,ms:80000}});
 const a=evidence.read('Neon',base+HOUR/2),b=evidence.read('Supabase',base+HOUR/2);
 assert.equal(a.stability.successFraction,.75);assert.equal(b.stability.successFraction,1);assert.equal(b.latency.ms,50);
 assert.deepEqual(evidence.read('Turso',base+HOUR/2),{});
 assert.deepEqual(evidence.read('Neon',base+3*HOUR),{});
});
test('observations are bounded and never synthesize transfer cost or unlock elective ownership',()=>{
 const evidence=createSelectionObservations();
 for(let i=0;i<50;i++)assert(evidence.record(base+i*1000,pair(10,50)));
 const now=base+49000,obs=evidence.read('Neon',now);
 assert.equal(obs.sampleCount,24);assert.equal(obs.latencySampleCount,24);
 assert.equal(obs.transferCost,undefined);
 const health={certified:true,connected:true,synchronized:true,observedAt:now,checkpointAt:now,healthySince:now-2*HOUR};
 const result=evaluateSelection({current:'Supabase',now,authorityVerified:true,checkpointVerified:true,lastTransferAt:now-2*HOUR,providers:{
  Neon:{...health,...obs,quota:{complete:true,remainingFraction:.9,observedAt:now,pressure:'normal'}},
  Supabase:{...health,...evidence.read('Supabase',now),quota:{complete:true,remainingFraction:.4,observedAt:now,pressure:'normal'}}
 }});
 assert.equal(result.recommended,'Supabase');assert.equal(result.candidates.find(p=>p.name==='Neon').reason,'transfer_cost_unverified');
});
