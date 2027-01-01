import {nativeQualification,nativeQualificationSchemaDigest,nativeQualificationOperationInventoryDigest,nativeQualificationContracts as CONTRACT,nativeQualificationChecks as CHECKS} from './cloud-native-qualification.mjs';
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>x===null?'null':typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const DIGESTS=['accountDigest','databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'];
const resources=['databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest'];
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
const pair=generateKeyPairSync('ed25519'),pub=pair.publicKey.export({type:'spki',format:'pem'}),pin=hash(pair.publicKey.export({type:'spki',format:'der'}));
const fake=(label)=>hash('synthetic-only:'+label);
const NOW=1700000000000;
function fixture(provider='Turso'){
  const candidate={provider,contract:CONTRACT[provider],...Object.fromEntries(DIGESTS.map(k=>[k,fake('candidate:'+k)])),schemaDigest:nativeQualificationSchemaDigest(provider)};
  const disposable={...candidate,...Object.fromEntries(resources.map(k=>[k,fake('disposable:'+k)]))};
  const excluded=[...resources.map(k=>candidate[k]),fake('other-live-resource')];
  const inventoryDigest=hash(JSON.stringify([...excluded].sort()));
  const r={version:2,kind:'native_transport_qualification',source:'authenticated_hosted_isolated_execution',status:'verified',provider,attemptId:fake('attempt'),
    candidate,fixture:disposable,startedAt:NOW-60000,completedAt:NOW-50000,cleanedAt:NOW-40000,issuedAt:NOW-30000,expiresAt:NOW+60000,
    authorizationDigest:fake('approval'),setupInventoryDigest:fake('setup'),candidateInventoryDigest:inventoryDigest,operationInventoryDigest:nativeQualificationOperationInventoryDigest(),candidateMetadataDigest:fake('metadata'),hostedReportDigest:fake('report'),
    providerObservationDigest:fake('provider-response'),cleanupObservationDigest:fake('cleanup'),checks:Object.fromEntries(CHECKS.map(k=>[k,true]))};
  // Entirely synthetic signed records exercise verifier semantics, never
  // represent provider attestations or yield production eligibility.
  const envelope=(value=r,key=pair.privateKey)=>{const body=canonical(value);return {body,signature:sign(null,Buffer.from(body),key).toString('base64url')};};
  const observe=()=>({status:'verified',source:'authenticated_provider_metadata',observedAt:NOW,descriptor:{...candidate},metadataDigest:fake('metadata'),inventoryDigest,
    nativeBindingVerified:true,principalScopeVerified:true,noUnrelatedAccess:true,freePlanVerified:true});
  let reads=0,observes=0;
  const make=opts=>nativeQualification({candidate,excludedLiveResourceDigests:excluded,verificationKey:pub,verificationKeyDigest:pin,now:()=>NOW,
    readEvidence:async()=>{reads++;return envelope();},observeCandidate:async()=>{observes++;return observe();},...opts});
  return {r,candidate,disposable,excluded,envelope,observe,make,counts:()=>({reads,observes})};
}
for(const p of ['Cloudflare D1','Turso'])test(p+' exact reviewed schema / hosted-shaped signed synthetic evidence confirms capability only, never production',async()=>{
  const f=fixture(p),g=f.make(),result=await g.assess();
  assert.deepEqual(result,{provider:p,status:'capability_confirmed',reason:null,checkedAt:NOW,expiresAt:f.r.expiresAt,capabilityConfirmed:true,productionEligible:false});
  assert.equal(g.productionEligible,false);assert.equal(Object.keys(g).sort().join(','),'assess,productionEligible');assert.deepEqual(f.counts(),{reads:1,observes:2});
  assert.equal(result.schemaDigest,undefined);assert.equal(result.attemptId,undefined);
});
test('actual existing v1 capability/log-shaped results and local Workerd proof cannot satisfy boundary even when signed',async()=>{
  for(const value of [{status:'verified',cleanup:'verified',eligible:false,checks:{i64:true,rollback:true,cas:true,freshReadback:true}},
    {status:'verified',eligible:false,tables:18,appBatches:24,fenceBatches:12,batches:36,fencing:{staleRejected:true},cleanup:'verified'},
    {verified:true,isolated:true,primarySession:true,atomicCommit:true,atomicRollback:true,cleanup:true,productionEligible:false}]){
    const f=fixture(),result=await f.make({readEvidence:async()=>f.envelope(value)}).assess();assert.equal(result.reason,'hosted_proof_required');assert.equal(result.capabilityConfirmed,false);
  }
  const f=fixture('Cloudflare D1'),result=await f.make({readEvidence:async()=>f.envelope({...f.r,source:'local_workerd'})}).assess();
  assert.equal(result.reason,'hosted_proof_required');assert.equal(f.counts().observes,0);
});
test('wrong verifier, tampered signatures, duplicate keys and oversized body denied before observe',async()=>{
  const f=fixture();assert.throws(()=>f.make({verificationKeyDigest:fake('wrong-pin')}),/Untrusted/);
  const other=generateKeyPairSync('ed25519');
  const good=f.envelope(),dupe=good.body.replace('{','{"version":1,');
  for(const e of [f.envelope(f.r,other.privateKey),{...good,body:good.body+' '},{body:dupe,signature:sign(null,Buffer.from(dupe),pair.privateKey).toString('base64url')},
    {body:'x'.repeat(16385),signature:good.signature}]){
    const r=await f.make({readEvidence:async()=>e}).assess();assert.equal(r.reason,'evidence_signature_unconfirmed');
  }
  assert.equal(f.counts().observes,0);
});
test('every required native test must be present, boolean true, and no unknown check',async()=>{
  const f=fixture();for(const k of CHECKS){
    const missing={...f.r.checks};delete missing[k];
    for(const checks of [missing,{...f.r.checks,[k]:false}])assert.equal((await f.make({readEvidence:async()=>f.envelope({...f.r,checks})}).assess()).reason,'required_checks_unconfirmed');
  }
  assert.equal((await f.make({readEvidence:async()=>f.envelope({...f.r,checks:{...f.r.checks,extra:true}})}).assess()).reason,'required_checks_unconfirmed');
  assert.equal(f.counts().observes,0);
});
test('no promotion from wrong schema, old build, changed candidate token scope, reused live resource or different provider',async()=>{
  const f=fixture();assert.throws(()=>f.make({candidate:{...f.candidate,schemaDigest:fake('wrong-schema')}}),/configuration/);
  for(const patch of [{fixture:{...f.disposable,adapterDigest:fake('old-native-build')}},{fixture:{...f.disposable,databaseDigest:fake('other-live-resource')}},
    {fixture:{...f.disposable,deploymentDigest:f.candidate.deploymentDigest}},{candidate:{...f.candidate,principalScopeDigest:fake('old-credential-scope')}},
    {fixture:{...f.disposable,contract:'d1-rest-query'}},{candidateInventoryDigest:fake('old-inventory')}])assert.equal((await f.make({readEvidence:async()=>f.envelope({...f.r,...patch})}).assess()).reason,'scope_or_build_mismatch');
  assert.equal(f.counts().observes,0);
});
test('expired/future/out-of-order receipt or cleanup is rejected',async()=>{
  const f=fixture();for(const patch of [{expiresAt:NOW},{issuedAt:NOW+1},{cleanedAt:f.r.completedAt-1},{expiresAt:NOW+8*86400000},
    {startedAt:NOW-7200000},{completedAt:NOW+1},{cleanedAt:0}]){
    assert.equal((await f.make({readEvidence:async()=>f.envelope({...f.r,...patch})}).assess()).reason,'evidence_expired_or_unconfirmed');
  }
  assert.equal(f.counts().observes,0);
});
test('authenticated current metadata must match and stay stable across verification',async()=>{
  const f=fixture();for(const patch of [{observedAt:NOW-1},{observedAt:NOW-300001},{source:'local_fixture'},{nativeBindingVerified:false},{principalScopeVerified:false},{noUnrelatedAccess:false},{freePlanVerified:false},{inventoryDigest:fake('different-inventory')},{descriptor:{...f.candidate,bindingDigest:fake('rebound')}}]){
    assert.equal((await f.make({observeCandidate:async()=>({...f.observe(),...patch})}).assess()).reason,'candidate_metadata_unconfirmed');
  }
  const sameChanged=await f.make({observeCandidate:async()=>({...f.observe(),metadataDigest:fake('consistently-changed-metadata')})}).assess();
  assert.equal(sameChanged.reason,'candidate_metadata_unconfirmed');assert.equal(sameChanged.capabilityConfirmed,false);
  let n=0;const mutable=f.observe();const r=await f.make({observeCandidate:async()=>{if(++n===2)mutable.metadataDigest=fake('changed');return mutable;}}).assess();
  assert.equal(r.reason,'candidate_metadata_changed');
  n=0;assert.equal((await f.make({observeCandidate:async()=>({...f.observe(),observedAt:NOW-(++n===1?0:1)})}).assess()).reason,'candidate_metadata_changed');
});
test('read error, deadline, shared concurrent assessment do not retry or expose private evidence',async()=>{
  const f=fixture;const x=f();let count=0,returnedSignal;
  const g=x.make({timeoutMs:30,readEvidence:({signal})=>{count++;returnedSignal=signal;return new Promise(()=>{});}});
  const a=g.assess(),b=g.assess();assert.deepEqual(await a,await b);assert.equal(count,1);assert.equal(returnedSignal.aborted,true);assert.equal((await a).reason,'read_unconfirmed');
  const clock=f();assert.equal((await clock.make({now:()=>{throw Error('clock');}}).assess()).reason,'clock_unconfirmed');assert.deepEqual(clock.counts(),{reads:0,observes:0});
  const y=f();const r=await y.make({readEvidence:async()=>{throw Error('sensitive-source-detail');}}).assess();assert.equal(r.reason,'read_unconfirmed');assert.ok(!JSON.stringify(r).includes('sensitive'));
});


test('sparse or inherited excluded-resource inventory is rejected before any evidence or metadata read',()=>{
 for(const p of ['Cloudflare D1','Turso']){
   const f=fixture(p),sparse=f.excluded.slice(),index=sparse.length-1;delete sparse[index];
   assert.throws(()=>f.make({excludedLiveResourceDigests:sparse}),/configuration/);
   const proto=Object.create(Array.prototype);proto[index]=f.excluded[index];Object.setPrototypeOf(sparse,proto);
   assert.throws(()=>f.make({excludedLiveResourceDigests:sparse}),/configuration/);
   assert.deepEqual(f.counts(),{reads:0,observes:0});
 }
});

test('V2 complete named inventory is mandatory even for independently signed report',async()=>{
 const f=fixture();const v1={...f.r,version:1,checks:{...f.r.checks}};delete v1.operationInventoryDigest;delete v1.checks.all68Operations;
 const missing={...f.r};delete missing.operationInventoryDigest;
 for(const r of [v1,missing,{...f.r,version:1}])assert.equal((await f.make({readEvidence:async()=>f.envelope(r)}).assess()).reason,'hosted_proof_required');
 assert.equal((await f.make({readEvidence:async()=>f.envelope({...f.r,operationInventoryDigest:fake('partial-or-old-registry')})}).assess()).reason,'scope_or_build_mismatch');
 assert.equal(f.counts().observes,0);
});

test('independent verifier pin accepts only exact canonical public-only Ed25519 PEM, never private material',()=>{
 const f=fixture(),secret=pair.privateKey.export({format:'pem',type:'pkcs8'});
 for(const verificationKey of [secret,pair.privateKey,pair.publicKey,pub+secret,pub+pub,pub+'\n',pub.replace(/\n/g,'\r\n'),pub.replace(/[A-Za-z0-9+/]{59}=/,'A'.repeat(59)+'='),null])
  assert.throws(()=>f.make({verificationKey}),/Untrusted evidence verifier/);
 assert.deepEqual(f.counts(),{reads:0,observes:0});
});
