'use strict';
// Conservative supplier-outage model for the EXISTING isolated three-voter
// fixture. Logical service identity is not a proof of independent hosting,
// control plane, cloud region or operator. In particular, Turso is part of
// Supabase (official announcement: https://supabase.com/blog/turso;
// https://turso.tech/what-is-turso). Treat the shared supplier as a correlated
// failure scenario without assuming the two services' infrastructure is
// identical. Cloudflare D1/KV/DO similarly share a supplier.
//
// This function is diagnostics/test-only. It does not establish a quorum
// certificate, authorize a writer, choose a provider, or acknowledge a write.
const logicalVoters=Object.freeze(['Cloudflare','Supabase','Turso']);
const supplierGroupFor=Object.freeze({Cloudflare:'Cloudflare',Supabase:'Supabase group',Turso:'Supabase group'});
const supplierGroups=Object.freeze(['Cloudflare','Supabase group']);
function exactSubset(values,allowed){
  if(!Array.isArray(values)||values.length>allowed.length||new Set(values).size!==values.length||[...values].some(x=>typeof x!=='string'||!allowed.includes(x)))throw Error('Unknown or duplicate failure domain');
  return new Set(values);
}
function coordinationFailureModel({unavailableServices=[],unavailableSupplierGroups=[]}={}){
  const serviceFailures=exactSubset(unavailableServices,logicalVoters);
  const supplierFailures=exactSubset(unavailableSupplierGroups,supplierGroups);
  const reachableVoters=logicalVoters.filter(v=>!serviceFailures.has(v)&&!supplierFailures.has(supplierGroupFor[v]));
  const reachableKnownSupplierGroups=supplierGroups.filter(group=>reachableVoters.some(v=>supplierGroupFor[v]===group));
  return Object.freeze({
    model:'isolated-logical-voter-supplier-correlation-v1',
    reachableVoters:Object.freeze(reachableVoters),
    reachableKnownSupplierGroups:Object.freeze(reachableKnownSupplierGroups),
    logicalQuorum:reachableVoters.length>=2,logicalRequired:2,
    // Even two different supplier labels cannot prove independent regions,
    // infrastructure, accounts, storage durability or administration.
    supplierIndependenceVerified:false,
    toleratesAnySingleKnownSupplierOutage:false,
    productionEligible:false,authorityGranted:false,applicationAck:false
  });
}
const topology=Object.freeze({
  model:'isolated-logical-voter-supplier-correlation-v1',
  logicalVoters,knownSupplierGroups:supplierGroups,supplierGroupFor,
  logicalRequired:2,supplierIndependenceVerified:false,
  toleratesAnySingleKnownSupplierOutage:false,productionEligible:false
});
const coordinationTopology=()=>topology;
module.exports=Object.freeze({logicalVoters,supplierGroupFor,supplierGroups,coordinationFailureModel,coordinationTopology});
