import test from 'node:test';
import assert from 'node:assert/strict';
import {createFixedSyntheticOperations} from './cloud-d1-fixed-synthetic-operations.mjs';
import {createFixedGroupedHostedPlan,verifyFixedGroupedHostedPlan,fixedGroupedHostedCaps as caps} from './cloud-d1-fixed-grouped-hosted-plan.mjs';
import named from './cloud-named-dispatch.js';
const pin={namespace:'1'.repeat(64),generation:'2'.repeat(64),claimDigest:'3'.repeat(64),reviewDigest:'4'.repeat(64),sourceProofDigest:'5'.repeat(64),startAt:1798801560000,endAt:1798803360000};
const fixed=(scope=pin)=>createFixedSyntheticOperations({namespace:scope.namespace,generation:scope.generation});
test('pure scoped closed 68-operation definitions preserve order and isolate synthetic credentials',()=>{
 const a=fixed(),b=fixed({...pin,generation:'6'.repeat(64)});
 assert.equal(a.steps.length,68);assert.deepEqual(a.steps.map(s=>s.name).sort(),[...named.methods].sort());
 assert.deepEqual(a.steps.map(s=>s.name),b.steps.map(s=>s.name));
 assert.notEqual(a.fixture.room,b.fixture.room);assert.notEqual(a.fixture.device.id,b.fixture.device.id);
 assert.notEqual(a.fixture.device.hash,b.fixture.device.hash);assert.notEqual(a.fixture.device.token,b.fixture.device.token);
 assert.equal(a.steps[0].name,'importDevices');assert.deepEqual(a.steps[0].args,[[a.fixture.device]]);
 assert.doesNotThrow(()=>a.steps[1].check([a.fixture.device]));assert.throws(()=>a.steps[1].check([b.fixture.device]));
 assert(Object.isFrozen(a.steps)&&Object.isFrozen(a.steps[0].args[0][0])&&Object.isFrozen(a.fixture));
 assert.equal(a.productionEligible,false);assert.equal(a.executionAuthorized,false);
 assert.throws(()=>createFixedSyntheticOperations({namespace:pin.namespace,generation:pin.namespace}));
 assert.throws(()=>createFixedSyntheticOperations({...pin}));
 assert.throws(()=>createFixedSyntheticOperations({namespace:pin.namespace,generation:pin.generation,legacyLocal:true}));
});
test('full grouped plan partitions 31 exact phases into 5 bounded segments around separate activation',()=>{
 const p=createFixedGroupedHostedPlan(pin);
 assert.equal(p.namedOperations,68);assert.equal(p.requestReservation,31);assert.equal(p.nativeReservation,992);
 assert.deepEqual(p.segments.map(s=>s.ordinals.length),[3,8,8,8,4]);
 assert.deepEqual(p.segments.map(s=>s.predecessorOrdinal),[-1,2,10,18,26]);
 assert.deepEqual(p.segments.map(s=>s.requiresAuthorityActivation),[false,true,false,false,false]);
 assert.deepEqual(p.segments.flatMap(s=>s.ordinals),Array.from({length:31},(_,i)=>i));
 assert(p.segments.every(s=>s.nativeReservation<=8*32&&s.minimumMs<=158000));
 assert.equal(p.phases[2].id,'activate');assert.equal(p.phases[3].id,'verify-active');
 assert.equal(p.phases.at(-2).id,'freeze');assert.equal(p.phases.at(-1).id,'inspect-frozen');
 assert(p.phases.every(s=>s.nativeLimit<=caps.nativePerRequest));
 assert.deepEqual(p.phases.flatMap(s=>s.operations.map(x=>x.ordinal)),Array.from({length:68},(_,i)=>i+1));
 assert.equal(new Set(p.phases.flatMap(s=>s.operations.map(x=>x.operationId))).size,68);
 assert(!JSON.stringify(p).includes('synthetic-device-one'));assert.equal(p.productionEligible,false);assert.equal(p.executionAuthorized,false);assert.equal(p.hostedQualificationComplete,false);
 assert.deepEqual(verifyFixedGroupedHostedPlan(JSON.parse(JSON.stringify(p))),p);
 assert.equal(createFixedGroupedHostedPlan(pin).planDigest,p.planDigest);
 assert.notEqual(createFixedGroupedHostedPlan({...pin,generation:'6'.repeat(64)}).planDigest,p.planDigest);
 for(const bad of [
   {...pin,endAt:pin.startAt+p.minimumMs-1},{...pin,claimDigest:pin.namespace},{...pin,extra:1}
 ])assert.throws(()=>createFixedGroupedHostedPlan(bad));
 const tampered=JSON.parse(JSON.stringify(p));tampered.phases[4].operations[0].name='arbitrary';
 assert.throws(()=>verifyFixedGroupedHostedPlan(tampered));
 const rebased=JSON.parse(JSON.stringify(p));rebased.segments[1].predecessorOrdinal=1;
 assert.throws(()=>verifyFixedGroupedHostedPlan(rebased));
});
test('compiled Worker-compatible plan reproduces exact precompile plan bytes',async()=>{
 const {buildD1V3FixtureBundle}=await import('./relay-scheduler-worker/d1-v3-fixture-bundle.mjs');
 const bundle=await buildD1V3FixtureBundle({localTestEntry:"export {createFixedGroupedHostedPlan} from './cloud-d1-fixed-grouped-hosted-plan.mjs';"});
 const compiled=await import('data:text/javascript;base64,'+Buffer.from(bundle.script).toString('base64'));
 assert.equal(JSON.stringify(compiled.createFixedGroupedHostedPlan(pin)),JSON.stringify(createFixedGroupedHostedPlan(pin)));
});
