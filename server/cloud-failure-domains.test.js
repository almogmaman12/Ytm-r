'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {logicalVoters,supplierGroupFor,supplierGroups,coordinationFailureModel:model,coordinationTopology}=require('./cloud-failure-domains');
test('three logical voters are not three independently verified suppliers',()=>{
  assert(Object.isFrozen(logicalVoters));assert(Object.isFrozen(supplierGroupFor));assert(Object.isFrozen(supplierGroups));
  const topology=coordinationTopology();assert(Object.isFrozen(topology));assert.deepEqual(topology.knownSupplierGroups,['Cloudflare','Supabase group']);assert.equal(topology.supplierIndependenceVerified,false);assert.equal(Object.hasOwn(topology,'reachableVoters'),false);
  const all=model();assert.deepEqual(all.reachableVoters,['Cloudflare','Supabase','Turso']);
  assert.deepEqual(all.reachableKnownSupplierGroups,['Cloudflare','Supabase group']);
  assert.equal(all.logicalQuorum,true);assert.equal(all.logicalRequired,2);
  assert.equal(all.supplierIndependenceVerified,false);assert.equal(all.toleratesAnySingleKnownSupplierOutage,false);
  assert.equal(all.productionEligible,false);assert.equal(all.authorityGranted,false);assert.equal(all.applicationAck,false);
});
test('single service outage differs from a whole supplier outage',()=>{
  const service=model({unavailableServices:['Supabase']});
  assert.deepEqual(service.reachableVoters,['Cloudflare','Turso']);assert.equal(service.logicalQuorum,true);
  assert.deepEqual(service.reachableKnownSupplierGroups,['Cloudflare','Supabase group']);
  const shared=model({unavailableSupplierGroups:['Supabase group']});
  assert.deepEqual(shared.reachableVoters,['Cloudflare']);assert.equal(shared.logicalQuorum,false);
  const cloudflare=model({unavailableSupplierGroups:['Cloudflare']});
  assert.deepEqual(cloudflare.reachableVoters,['Supabase','Turso']);assert.equal(cloudflare.logicalQuorum,true);
  assert.deepEqual(cloudflare.reachableKnownSupplierGroups,['Supabase group']);assert.equal(cloudflare.supplierIndependenceVerified,false);
  assert.equal(cloudflare.authorityGranted,false);
  const all=model({unavailableSupplierGroups:['Cloudflare','Supabase group']});
  assert.deepEqual(all.reachableVoters,[]);assert.equal(all.logicalQuorum,false);
  const combined=model({unavailableSupplierGroups:['Cloudflare'],unavailableServices:['Turso']});
  assert.deepEqual(combined.reachableVoters,['Supabase']);assert.equal(combined.logicalQuorum,false);
});
test('unknown or duplicate names cannot create invented suppliers or voter slots',()=>{
  for(const input of [{unavailableServices:['D1']},{unavailableSupplierGroups:['Turso']},{unavailableServices:['Turso','Turso']},{unavailableSupplierGroups:['Cloudflare','Cloudflare']},{unavailableServices:'Supabase'},{unavailableSupplierGroups:[null]},{unavailableServices:new Array(1)}])assert.throws(()=>model(input),/failure domain/);
});
