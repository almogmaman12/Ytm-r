import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import {nativeQualificationChecks} from './cloud-native-qualification.mjs';
import {assessD1FuturePlan,d1FuturePlanDigest,d1FutureStepId,d1FuturePlanRequirements as req,d1FutureProtocolManifest,assessD1FutureProtocol} from './cloud-d1-future-plan.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),retryPolicy='never_replay_ambiguous';
function fixture(){
  const scope={namespace:sha('synthetic namespace'),generation:sha('synthetic generation'),scopePin:sha('synthetic exact scope'),rehearsalPlanDigest:sha('synthetic parent rehearsal'),
    claimDigest:'',excludedInventoryDigest:sha('synthetic exclusions')};
  const claim={namespace:scope.namespace,migrationId:sha('synthetic migration'),epoch:'12',transferId:sha('synthetic transfer'),target:'Cloudflare D1',priorEpoch:'11',
    checkpoint:{revision:'10',digest:sha('synthetic exact checkpoint'),schema:portable.schemaVersion,tables:18}};
  scope.claimDigest=sha(JSON.stringify(claim));
  // Deliberately fictional args and assertion digests: this exercises the
  // offline shape/cost constraints, not executable method semantics.
  const steps=req.namedOperations.map((name,i)=>{const args=[],argsDigest=sha(JSON.stringify(args)), assertionDigest=sha('synthetic assertion '+name),ordinal=i+1;return {ordinal,name,scopePin:scope.scopePin,
    operationId:d1FutureStepId(scope.scopePin,ordinal,name,argsDigest,assertionDigest),args,argsDigest,assertionDigest,retryPolicy,
    reservedWorkerRequests:1,reservedNativeBatchUnits:32};});
  const groups=[];for(let i=0;i<steps.length;i+=20){const subset=steps.slice(i,i+20);groups.push({ordinal:groups.length+1,scopePin:scope.scopePin,mode:'separate_authenticated_requests',steps:subset,
    reservedWorkerRequests:subset.length,reservedNativeBatchUnits:subset.length*32});}
  const checks=nativeQualificationChecks.map(name=>{const phase=req.baselineChecks.includes(name)?'baseline_named_or_control':req.independentChecks.includes(name)?'independent_observation':'separate_isolated_fault';
    const extra=phase==='separate_isolated_fault'?2:0;return {name,scopePin:scope.scopePin,phase,procedureDigest:sha('fictional procedure '+name),assertionDigest:sha('fictional assertion '+name),retryPolicy,
      reservedWorkerRequests:extra,reservedNativeBatchUnits:extra*32};});
  const plan={version:1,kind:'future_isolated_d1_plan',scope,claim,retryPolicy,groups,checks,controlReserve:{workerRequests:6,nativeBatchUnits:192}};
  return {plan,args:()=>({plan,reviewedPlanDigest:d1FuturePlanDigest(plan),reviewedScopePin:scope.scopePin})};
}
function repin(step){step.argsDigest=sha(JSON.stringify(step.args));step.operationId=d1FutureStepId(step.scopePin,step.ordinal,step.name,step.argsDigest,step.assertionDigest);}
const fails=(code,mutate)=>{const f=fixture();mutate(f.plan);assert.throws(()=>assessD1FuturePlan(f.args()),e=>e.code===code);};
test('exact fictional 68-operation groups account every operation/control and separate fault reserve; never fit current caps or authorize execution',()=>{
  const f=fixture(),r=assessD1FuturePlan(f.args());assert.equal(r.namedOperations,68);assert.equal(r.plannedChecks,20);
  assert.equal(r.namedWorkerRequests,68);assert.equal(r.controlWorkerRequests,6);assert.equal(r.additionalFaultWorkerRequests,16);
  assert.equal(r.reservedWorkerRequests,90);assert.equal(r.reservedNativeBatchUnits,2880);assert.equal(r.minimumInterRequestSpacingMs,801000);
  assert.equal(r.fitsCurrentDriverRequestBudget,false);assert.equal(r.fitsCurrentDriverNativeBudget,false);assert.equal(r.fitsCurrentWorkerNonceBudget,false);
  assert.equal(r.multiOperationHttpEnvelopeSupported,false);assert.equal(r.operationSemanticTestsVerified,false);assert.equal(r.faultUpperBoundVerified,false);
  assert.equal(r.actualProviderQuotaVerified,false);assert.equal(r.executionAuthorized,false);assert.equal(r.productionEligible,false);assert.equal(r.reservationsArePlanningLowerBoundsOnly,true);
  assert.equal(r.groups.length,4);assert.equal(r.groups[0].workerRequests,20);assert.equal(r.groups[0].nativeBatchUnits,640);
});
test('oversized measured-style appendActivity arguments cannot be automatically truncated or grouped under current Worker limits',()=>{
  fails('operation_args_limit',plan=>{const step=plan.groups.flatMap(g=>g.steps).find(s=>s.name==='appendActivity');
    step.args=[Array.from({length:300},(_,i)=>({id:'synthetic-'+i,room_key:'a'.repeat(64),at_ms:'1700000000000',data:'{"synthetic":true}'}))];repin(step);});
  fails('operation_body_limit',plan=>{const step=plan.groups.flatMap(g=>g.steps).find(s=>s.name==='appendActivity');
    step.args=[Array.from({length:250},(_,i)=>({id:'synthetic-'+i,room_key:'a'.repeat(64),at_ms:'1700000000000',data:JSON.stringify({synthetic:'x'.repeat(100)})}))];repin(step);});
});
test('scope, exact sequence, distinct known operation names, pinned args/assertions and reviewed plan digest are mandatory',()=>{
  fails('scope_unconfirmed',p=>p.claim.epoch='13');
  fails('operation_sequence',p=>p.groups[0].steps[0].name='generic_sql');
  fails('operation_sequence',p=>{p.groups[0].steps[1].name=p.groups[0].steps[0].name;repin(p.groups[0].steps[1]);});
  fails('operation_sequence',p=>p.groups[0].steps[1].ordinal=1);
  fails('operation_sequence',p=>p.groups[0].steps[0].scopePin=sha('wrong scope'));
  fails('operation_pin',p=>p.groups[0].steps[0].args=['changed']);
  fails('operation_pin',p=>p.groups[0].steps[0].assertionDigest=sha('changed assertion'));
  fails('operation_sequence',p=>p.groups[0].steps[0].retryPolicy='retry_on_unknown');
  fails('incomplete_named_coverage',p=>{const g=p.groups.at(-1);g.steps.pop();g.reservedWorkerRequests--;g.reservedNativeBatchUnits-=32;});
  const f=fixture(),args=f.args();f.plan.groups[0].steps[0].args=['changed and repinned'];repin(f.plan.groups[0].steps[0]);
  assert.throws(()=>assessD1FuturePlan(args),e=>e.code==='review_pin');
});
test('no multi-operation HTTP envelope, shared reservations, missing fault checks or understated per-step/native/control reserve',()=>{
  fails('unsupported_group',p=>p.groups[0].mode='multi_operation_http_envelope');
  fails('group_reserve',p=>{p.groups[0].reservedWorkerRequests=1;p.groups[0].reservedNativeBatchUnits=32;});
  fails('operation_reserve',p=>p.groups[0].steps[0].reservedNativeBatchUnits=31);
  fails('control_reserve',p=>p.controlReserve.nativeBatchUnits=160);
  fails('check_inventory',p=>p.checks.pop());
  fails('check_pin',p=>p.checks[0].scopePin=sha('cross scope'));
  fails('check_phase',p=>p.checks.find(c=>c.name==='lostAckNoReplay').phase='baseline_named_or_control');
  fails('fault_reserve',p=>{const c=p.checks.find(c=>c.name==='constraintRollback');c.reservedWorkerRequests=1;c.reservedNativeBatchUnits=32;});
  fails('fault_reserve',p=>p.checks.find(c=>c.name==='lostAckNoReplay').reservedNativeBatchUnits=32);
  fails('check_pin',p=>p.checks.find(c=>c.name==='lostAckNoReplay').retryPolicy='retry');
});
test('redacted full68 protocol manifest binds distinct stable phase/slot identities and cumulative one-scope caps',()=>{
 const f=fixture(),draft=d1FutureProtocolManifest(f.args()),again=d1FutureProtocolManifest(fixture().args());
 assert.equal(draft.manifestDigest,again.manifestDigest);assert.deepEqual(draft,again);
 const r=assessD1FutureProtocol({...f.args(),reviewedManifestDigest:draft.manifestDigest});
 assert.equal(r.status,'offline_protocol_pin_matches');assert.equal(r.requiresLargerAuthorization,true);
 assert.deepEqual(r.minimumRequired,{workerRequests:90,nativeBatchUnits:2880,workerNonceRequests:90,minimumInterRequestSpacingMs:801000,minimumScopeWindowMs:816001});
 assert.deepEqual(r.fitsCurrent,{driverRequests:false,driverNativeUnits:false,workerNonces:false,workflowTime:false,scopeWindow:true});
 const slots=r.phases.flatMap(p=>p.slots),named=r.phases.filter(p=>p.kind==='named_group').flatMap(p=>p.slots),faults=r.phases.filter(p=>p.kind==='fault_reservation_only').flatMap(p=>p.slots);
 assert.equal(slots.length,90);assert.equal(new Set(slots.map(s=>s.slotId)).size,90);assert.equal(new Set(r.phases.map(p=>p.phaseId)).size,r.phases.length);assert.deepEqual(slots.map(s=>s.globalOrdinal),Array.from({length:90},(_,i)=>i+1));
 assert.equal(named.length,68);assert.equal(faults.length,16);assert(faults.every(s=>s.bodyBytes===null));
 const steps=f.plan.groups.flatMap(g=>g.steps);
 for(const [i,s] of named.entries()){const step=steps[i];assert.equal(s.name,step.name);assert.equal(s.sourceId,step.operationId);assert.equal(s.bodyBytes,Buffer.byteLength(JSON.stringify({version:1,op:'invoke',claim:f.plan.claim,name:step.name,args:step.args}),'utf8'));}
 let cumulative=0;for(const phase of r.phases){cumulative+=phase.workerRequests;assert.equal(phase.cumulativeWorkerRequests,cumulative);assert.equal(phase.cumulativeNativeBatchUnits,cumulative*32);assert.equal(phase.cumulativeMinimumSpacingMs,(cumulative-1)*9000);assert(Object.isFrozen(phase.slots));}
 assert.deepEqual(r.phases[0].slots.map(s=>s.name),['inspect','verifySeal','activate','verifyActiveSchema']);assert.deepEqual(r.phases.find(p=>p.kind==='control_after_named').slots.map(s=>s.name),['freeze','inspect']);
 assert.equal(r.executionAuthorized,false);assert.equal(r.productionEligible,false);assert.equal(r.independentReviewVerified,false);assert.equal(r.actualProviderQuotaVerified,false);assert.equal(r.faultBodiesAndUpperBoundsVerified,false);assert.equal(r.phaseOrderIsAccountingOnly,true);assert.equal(r.externalActivationMetadataCleanupNotIncluded,true);
 assert(!JSON.stringify(r).includes(f.plan.claim.migrationId));assert(!JSON.stringify(r).includes(f.plan.scope.namespace));
});
test('protocol pin cannot be reused after valid repinned operation/phase changes or bypass incomplete/oversized budgets',()=>{
 const f=fixture(),pin=d1FutureProtocolManifest(f.args()).manifestDigest;
 assert.throws(()=>assessD1FutureProtocol({...f.args(),reviewedManifestDigest:'0'.repeat(64)}),e=>e.code==='protocol_review_pin');
 assert.throws(()=>assessD1FutureProtocol(f.args()),e=>e.code==='protocol_review_pin');
 const s=f.plan.groups[0].steps[0];s.args=['synthetic secret marker'];repin(s);
 assert.throws(()=>assessD1FutureProtocol({...f.args(),reviewedManifestDigest:pin}),e=>e.code==='protocol_review_pin');
 const revised=d1FutureProtocolManifest(f.args());assert.notEqual(revised.manifestDigest,pin);assert(!JSON.stringify(revised).includes('synthetic secret marker'));
 const check=f.plan.checks.find(c=>c.phase==='separate_isolated_fault');check.reservedWorkerRequests=3;check.reservedNativeBatchUnits=96;
 assert.throws(()=>assessD1FutureProtocol({...f.args(),reviewedManifestDigest:revised.manifestDigest}),e=>e.code==='protocol_review_pin');
 const larger=d1FutureProtocolManifest(f.args());assert.equal(larger.minimumRequired.workerRequests,91);assert.equal(larger.requiresLargerAuthorization,true);
 check.reservedWorkerRequests=1024;check.reservedNativeBatchUnits=32768;
 assert.throws(()=>d1FutureProtocolManifest(f.args()),e=>e.code==='protocol_slot_bound');
 const malformed=fixture();const huge=malformed.plan.groups.flatMap(g=>g.steps).find(x=>x.name==='appendActivity');huge.args=[Array.from({length:300},()=>({id:'fictional'}))];repin(huge);
 assert.throws(()=>d1FutureProtocolManifest(malformed.args()),e=>e.code==='operation_args_limit');
});
