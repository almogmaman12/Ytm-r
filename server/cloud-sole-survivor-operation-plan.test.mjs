import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import portable from './cloud-portable.js';
import native from './cloud-native-provider.js';
import wire from './cloud-local-named-wire-fixture.js';
import fence from './cloud-sqlite-fence.js';
import registry from './cloud-operations.js';
import logicalRegistry from './cloud-sqlite-logical-storage-registry.js';
import {createSoleSurvivorNamedPlan,fixedNamedStep,createSoleSurvivorNamedTraceVerifier} from './cloud-sole-survivor-operation-plan.mjs';
import {singleSurvivorAcceptanceManifest as manifest,singleSurvivorManifestDigest,singleSurvivorRecordDigest,canonicalSingleSurvivorRecord} from './cloud-single-survivor-certification.mjs';
const h=x=>crypto.createHash('sha256').update(x).digest('hex'),now=1800000000000;
function fixture(provider='Neon'){
 let n=0;const d=()=>h('synthetic plan '+(++n)),meters=a=>[...a].sort().map(meter=>({meter,maxConsumption:100}));
 const plan={version:1,kind:'fixed_four_hosted_single_survivor_plan',manifestDigest:singleSurvivorManifestDigest,mainCommit:'a'.repeat(40),
  sourceTreeDigest:d(),workflowDigest:d(),entrypointDigest:d(),authorizationDigest:d(),excludedResourceDigests:[d(),d()].sort(),windowStart:now-1000,windowEnd:now+45000,
  scenarios:manifest.scenarios.map(s=>({provider:s.provider,resources:Object.fromEntries(['appDatabase','appDeployment','nativeBinding','appPrincipal','doNamespace','doObject','doDeployment','doPrincipal'].map(k=>[k,d()])),
   custodyScopeDigest:d(),custodyKind:'independent_encrypted_custody',transferFault:{oldProvider:s.deniedProviders[0],oldDatabase:d(),oldDeployment:d(),oldPrincipal:d(),authorizationDigest:d(),
    quota:meters(manifest.scenarios.find(x=>x.provider===s.deniedProviders[0]).minimumQuotaMeters)},appQuota:meters(s.minimumQuotaMeters),authorityQuota:meters(manifest.authorityMeters)}))};
 const pins={expectedPlanDigest:singleSurvivorRecordDigest(plan),currentMainCommit:plan.mainCommit,currentSourceTreeDigest:plan.sourceTreeDigest,currentWorkflowDigest:plan.workflowDigest,currentEntrypointDigest:plan.entrypointDigest};
 const initial={namespace:d(),generation:d(),authorityDigest:d(),epoch:'9',revision:'9007199254740993',index:'17',headDigest:d(),digest:d()};
 const options={plan,pins,provider,initial,syntheticAdmissionDigest:d()},p=createSoleSurvivorNamedPlan(options);
 const key=crypto.generateKeyPairSync('ed25519'),other=crypto.generateKeyPairSync('ed25519');
 const verificationKey=key.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=h(key.publicKey.export({type:'spki',format:'der'}));
 const v=createSoleSurvivorNamedTraceVerifier({plan:p,expectedPlanDigest:p.planDigest,verificationKey,verificationKeyDigest,clock:()=>now+100});
 // Only synthetic shape evidence, never a legitimate hosted proof.
 const report={version:1,kind:'isolated-sole-survivor-named-trace-v1',source:'authenticated_hosted_independent_reviewer',planDigest:p.planDigest,provider,resourceDigest:p.binding.resourceDigest,
  authorityResourceDigest:p.binding.authorityResourceDigest,runId:'12345',runAttempt:1,startedAt:now,completedAt:now+10,issuedAt:now+12,expiresAt:now+1000,scopeEvidenceDigest:d(),steps:[]};
 let prior=Object.fromEntries(['revision','index','headDigest','digest'].map(k=>[k,initial[k]])),sequence=0;
 for(const s of p.steps.slice(0,4)){
  const write=s.effect==='write',before=prior,after=write?{...s.expectedAfter,headDigest:d(),digest:d()}:{...before};
  report.steps.push({ordinal:s.ordinal,name:s.name,requestId:s.requestId,effectId:write?crypto.randomUUID():null,serviceFamily:s.serviceFamily,source:'actual_relay_service_named_dispatch',entrypoint:manifest.entrypoint,
   argsDigest:s.argsDigest,assertionDigest:s.assertionDigest,scopeReceiptDigest:d(),nativeReceiptDigest:d(),applicationReceiptDigest:d(),journalReceiptDigest:write?d():null,nativeBatches:1,
   intentSequence:write?++sequence:null,nativeSequence:++sequence,terminalSequence:write?++sequence:null,applicationSequence:++sequence,before,after});
  prior=after;
 }
 const sign=(r,k=key)=>{const body=canonicalSingleSurvivorRecord(r);return {body,signature:crypto.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
 return {p,options,v,report,sign,other};
}
test('reuse all 68 exact fixed typed steps; stable request UUIDs and cumulative wide-integer revision/journal positions; distinguish PG physical storage from approved SQLite bounded native logical storage',()=>{
 for(const provider of ['Neon','Supabase','Cloudflare D1','Turso']){
  const {p,options}=fixture(provider),same=createSoleSurvivorNamedPlan(options);
  assert.deepEqual(same,p);assert.equal(p.plannedOperations,68);assert.equal(p.exercisedOperations,0);assert.equal(p.steps.filter(s=>s.effect==='write').length,41);
  assert.equal(p.steps.filter(s=>s.effect==='read').length,27);assert.equal(p.steps.at(-1).expectedAfter.revision,'9007199254741034');assert.equal(p.steps.at(-1).expectedAfter.index,'99');
  assert.equal(p.plannedNativeOperations,68);assert.equal(p.steps[67].tableStorageMeasurement.physicalCapabilityAvailable,['Neon','Supabase'].includes(provider));assert.equal(p.unconfirmedIngressOperations.length,7);
  assert.equal(new Set(p.steps.map(s=>s.requestId)).size,68);assert(p.steps.every(s=>s.requestId.match(/^[a-f0-9-]{36}$/)));
  const importStep=fixedNamedStep(p,1);assert.equal(importStep.name,'importDevices');assert.equal(importStep.verifyResult(undefined),p.steps[0].assertionDigest);
  assert.throws(()=>fixedNamedStep({...p},1));
  const storage=fixedNamedStep(p,68);
  if(['Neon','Supabase'].includes(provider)){assert.equal(storage.verifyResult({supported:true,tables:[{name:'ytmr_devices_v1',bytes:'123'}]}),p.steps[67].assertionDigest);assert.throws(()=>storage.verifyResult({supported:false,tables:[]}));}
  else{
   const r={supported:false,tables:[],physicalBytes:null,productionEligible:false,applicationAck:false,logicalStorage:{
    status:'completed_logical_only',metric:'sqlite_cast_blob_payload_bytes',provider,source:'isolated_native_bounded_read',observedAt:now,checkpointDigest:null,revision:'9007199254741034',
    nativeActionCompleted:true,physicalCapabilityAvailable:false,physicalBytes:null,quotaSource:false,hostedActionVerified:false,
    tables:[{name:'ytmr_devices_v1',logicalBytes:'123',quality:'exact_bounded_logical',rowCount:1,physicalBytes:null}]}};
   assert.equal(storage.verifyResult(r),p.steps[67].assertionDigest);
   assert.throws(()=>storage.verifyResult({supported:false,tables:[]}));
   assert.throws(()=>storage.verifyResult({...r,logicalStorage:{...r.logicalStorage,source:'authenticated_retained_snapshot',nativeActionCompleted:false}}));
   assert.throws(()=>storage.verifyResult({...r,logicalStorage:{...r.logicalStorage,quotaSource:true}}));
   assert.throws(()=>storage.verifyResult({...r,logicalStorage:{...r.logicalStorage,physicalBytes:'123'}}));
  }
  const changed=createSoleSurvivorNamedPlan({...options,initial:{...options.initial,generation:h('other generation')}});
  assert.notEqual(changed.steps[0].argsDigest,p.steps[0].argsDigest);assert.notEqual(changed.steps[0].requestId,p.steps[0].requestId);
 }
});
test('independent signed prefix must exactly chain native revision and intent/native/terminal/application sequence; missing ingress cannot be counted',()=>{
 const {p,v,report,sign,other}=fixture();
 const prefix={...report,steps:report.steps.slice(0,3)};
 const r=v.assess(sign(prefix));
 assert.equal(r.status,'partial_named_trace');assert.equal(r.coveredOperations,3);assert.equal(r.coveredWrites,2);assert.equal(r.coveredReads,1);assert.equal(r.next.name,'readHostDevices');assert.equal(r.hostedSingleSurvivorCertified,false);
 assert.equal(v.assess(sign(report)).status,'blocked');
 assert.equal(v.assess(sign(prefix,other)).status,'blocked');
 assert.equal(v.assess(sign({...prefix,source:'local_fixture'})).status,'blocked');
 const bad=patch=>{const x=structuredClone(prefix);Object.assign(x.steps[0],patch);assert.equal(v.assess(sign(x)).status,'blocked');};
 bad({requestId:p.steps[1].requestId});bad({argsDigest:h('different')});bad({assertionDigest:h('different')});bad({source:'native_direct_fixture'});
 bad({journalReceiptDigest:null});bad({applicationSequence:1});bad({terminalSequence:1});bad({nativeBatches:0});bad({scopeReceiptDigest:prefix.scopeEvidenceDigest});
 bad({before:{...prefix.steps[0].before,headDigest:h('different')}});bad({after:{...prefix.steps[0].after,revision:'1'}});
 const readChanged=structuredClone(prefix);readChanged.steps[1].after.digest=h('changed');assert.equal(v.assess(sign(readChanged)).status,'blocked');
 assert.equal(v.assess(sign({...prefix,resourceDigest:h('wrong resource')})).status,'blocked');
 assert.equal(v.assess(sign({...prefix,steps:[prefix.steps[1]]})).status,'blocked');
});

test('actual local fenced SQLite logical named capability result satisfies approved exact step; passive/legacy unavailable cannot substitute',async t=>{
 const {options}=fixture('Cloudflare D1'),at=Date.now();
 options.plan.windowStart=at-1000;options.plan.windowEnd=at+45000;options.pins.expectedPlanDigest=singleSurvivorRecordDigest(options.plan);
 const plan=createSoleSurvivorNamedPlan(options),step=plan.steps.at(-1),db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const {sql} of portable.migration(undefined,'d1'))db.exec(sql);
 db.prepare('INSERT INTO ytmr_devices_v1 VALUES (?,?)').run('synthetic',JSON.stringify({he:'בדיקה'}));
 for(const {sql} of native.nativeProviderMigration('Cloudflare D1'))db.exec(sql);
 db.prepare('INSERT INTO ytmr_native_owner_binding VALUES(1,?,?,?)').run(options.initial.namespace,'Cloudflare D1',plan.binding.resourceDigest);
 db.prepare('UPDATE '+fence.GUARD+" SET phase='active',epoch=CAST(? AS INTEGER),revision=CAST(? AS INTEGER)").run(options.initial.epoch,step.expectedBefore.revision);
 const key=crypto.generateKeyPairSync('ed25519'),pem=key.publicKey.export({type:'spki',format:'pem'}),local=wire.localWireTransport('d1',db);
 const pin={provider:'Cloudflare D1',namespace:options.initial.namespace,generation:options.initial.generation,authorityDigest:options.initial.authorityDigest,resourceDigest:plan.binding.resourceDigest,
  qualificationPlanDigest:plan.binding.qualificationPlanDigest,exclusionInventoryDigest:h('exclusions'),schemaDigest:h('schema'),admissionDigest:plan.binding.syntheticAdmissionDigest,
  epoch:options.initial.epoch,revision:step.expectedBefore.revision,validFrom:at-1000,validThrough:at+45000};
 let batches=0;
 const stage=logicalRegistry.createStagedLogicalStorageRegistry({provider:'Cloudflare D1',operations:registry.operations('Cloudflare D1',()=>assert.fail('ordinary backend forbidden')),mode:'isolated_native_v1',
  nativeConfig:{pin,verificationKey:pem,verificationKeyDigest:h(key.publicKey.export({type:'spki',format:'der'})),readAdmission:r=>{const body=JSON.stringify(r);return {body,signature:crypto.sign(null,Buffer.from(body),key.privateKey).toString('base64url')};},
   reserve:()=>true,openTransport:()=>({provider:'Cloudflare D1',resourceDigest:pin.resourceDigest,binding:{withSession(m){const s=local.withSession(m);return {...s,batch:x=>{batches++;return s.batch(x);}};}}})}});
 const fixed=fixedNamedStep(plan,68),r=await stage.measureLogical(...fixed.args);
 assert.equal(fixed.verifyResult(r),step.assertionDigest);assert.equal(batches,1);assert.equal(r.logicalStorage.hostedActionVerified,false);
 assert.throws(()=>fixed.verifyResult({...r,logicalStorage:{...r.logicalStorage,revision:'1'}}));
});
