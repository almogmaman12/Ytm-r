import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareD1GroupedProtocolLocalSuite,runD1GroupedProtocolLocalSuite} from './cloud-d1-grouped-local-suite.mjs';
import {localGroupedProtocolCaps} from './cloud-d1-fixed-group-protocol-fixture.mjs';
import {d1FuturePlanRequirements} from './cloud-d1-future-plan.mjs';
const pin=p=>({reviewedProtocolPlanDigest:p.protocolPlanDigest,reviewedLocalPlanDigest:p.planDigest,reviewedLocalScopePin:p.scopePin});
const failFlags=r=>{
  for(const key of ['productionEligible','applicationAck','hostedQualificationComplete','executionAuthorized'])assert.equal(r[key],false);
};
test('fixed authenticated local protocol pins all 31 phases within unchanged baseline budget but full hosted qualification is blocked before execution',async()=>{
  const p=prepareD1GroupedProtocolLocalSuite();assert.deepEqual(p,prepareD1GroupedProtocolLocalSuite());
  assert(Object.isFrozen(p)&&Object.isFrozen(p.phases)&&Object.isFrozen(p.phases[0]));
  assert.equal(p.phases.length,31);assert.equal(p.phases.filter(x=>x.kind==='control').length,6);
  assert.deepEqual(p.phases.map(x=>x.ordinal),Array.from({length:31},(_,i)=>i+1));
  assert.equal(new Set(p.phases.map(x=>x.id)).size,31);
  const ids=p.phases.flatMap(x=>x.operationIds);assert.equal(ids.length,68);assert.equal(new Set(ids).size,68);
  assert.deepEqual(ids,p.geometry.groups.flatMap(x=>x.operationIds));
  assert.equal(p.baselineReservedNativeUnits,992);assert.equal(p.baselineMinimumSpacingWithMarginMs,285000);
  assert.deepEqual(p.geometry.sourcePinnedWorkerMissingPermits,['readHostDevices']);
  assert.equal(p.currentHostedGroupedProtocolSupported,false);assert.equal(p.fullHostedVerificationAllowed,false);
  assert.equal(p.geometry.allRequestsLowerBound,47);assert.equal(p.geometry.allNativeReservationLowerBound,1504);
  assert.equal(p.geometry.conservativeWorkflowLowerBoundWithMarginMs,429000);
  const current=d1FuturePlanRequirements.currentLimits;
  assert.equal(localGroupedProtocolCaps.requests,current.driverWorkerRequests);
  assert.equal(localGroupedProtocolCaps.nativeUnits,current.driverNativeBatchUnits);
  assert.equal(localGroupedProtocolCaps.perRequestNative,current.workerNativeBatchesPerRequest);
  assert.equal(localGroupedProtocolCaps.bodyBytes,current.requestBodyBytes);
  assert.equal(localGroupedProtocolCaps.spacingMs,current.minRequestSpacingMs);
  assert.equal(localGroupedProtocolCaps.workflowMs,current.workflowTimeoutMs);
  const blocked=await runD1GroupedProtocolLocalSuite({...pin(p),verification:'complete'});
  assert.equal(blocked.status,'blocked_complete_scope_budget');assert.equal(blocked.requestAttempts,0);assert.equal(blocked.nativeBatches,0);failFlags(blocked);
});
test('all 68 fixed real native calls complete with authenticated phase chain, atomic admission/CAS and last-step receipt under 32 native batches',async t=>{
  const p=prepareD1GroupedProtocolLocalSuite();let network=0;const original=globalThis.fetch;
  globalThis.fetch=async()=>{network++;throw Error('Local protocol must never fetch');};
  try{
    const r=await runD1GroupedProtocolLocalSuite(pin(p));
    assert.equal(network,0);assert.equal(r.status,'local_fixed_authenticated_group_protocol_verified');failFlags(r);
    assert.equal(r.namedOperations,68);assert.equal(r.receipts.length,68);assert.equal(r.clientAcceptedPhases,31);assert.equal(r.protocolMessagesAttempted,31);
    assert.equal(r.nativeReservedUnits,992);assert.equal(r.nativeBatches,772);assert.equal(r.maxNativeSteps,29);
    assert.equal(Object.keys(r.independentLocalTableCounts).length,18);assert.equal(r.finalRevision,'51');assert.equal(r.replayAllowed,false);
    assert.equal(r.protocolReceipts.length,31);assert.equal(new Set(r.protocolReceipts.map(x=>x.receiptDigest)).size,31);
    assert.deepEqual(r.protocolReceipts.map(x=>x.phaseId),p.phases.map(x=>x.id));
    for(const [i,receipt] of r.protocolReceipts.entries()){
      assert.equal(receipt.ordinal,i+1);assert.match(receipt.resultDigest,/^[a-f0-9]{64}$/);
      if(i>0)assert.equal(receipt.predecessorDigest,r.protocolReceipts[i-1].receiptDigest);
    }
    assert(r.groups.every(g=>g.actualNativeBatches<=g.reservedNativeBatches&&g.reservedNativeBatches<=32&&g.protocolRequestBytes<32768&&g.protocolResponseBytes<262144));
    assert.equal(Math.max(...r.groups.map(g=>g.actualNativeBatches)),32);
    const body=Math.max(...r.groups.map(g=>g.protocolRequestBytes)),response=Math.max(...r.groups.map(g=>g.protocolResponseBytes));
    assert.equal(body,921);assert.equal(response,1252);
    t.diagnostic(JSON.stringify({nativeBatches:r.nativeBatches,signedLocalRequestEnvelopeBytes:body,signedLocalResponseEnvelopeBytes:response}));
  }finally{globalThis.fetch=original;}
});
test('invalid MAC and correctly MACed substituted phase/scope/predecessor/operation/expired messages are rejected before native admission',async()=>{
  const p=prepareD1GroupedProtocolLocalSuite();
  for(const faultKind of ['tamper_mac','wrong_phase_signed','wrong_scope_signed','wrong_predecessor_signed','extra_operation_signed','expired_signed']){
    const r=await runD1GroupedProtocolLocalSuite({...pin(p),faultPhase:5,faultKind});
    assert.equal(r.status,'local_fixed_group_protocol_unconfirmed');failFlags(r);
    assert.equal(r.protocolMessagesAttempted,5);assert.equal(r.requestAttempts,4);assert.equal(r.nativeBatches,30);
    assert.equal(r.locallyCommittedAdmissions,4);assert.equal(r.locallyCommittedCompletions,4);assert.equal(r.pendingLocalPhase,false);
    assert.equal(r.clientAcceptedPhases,4);assert.equal(r.attemptedOperations,0);assert.equal(r.persistedLocalReceiptRows,0);assert.equal(r.replayAllowed,false);
  }
});
test('replayed nonce and two distinct valid claims for one phase cannot consume second nonce or dispatch any named operation',async()=>{
  const p=prepareD1GroupedProtocolLocalSuite();
  const replay=await runD1GroupedProtocolLocalSuite({...pin(p),faultPhase:5,faultKind:'replay_nonce'});
  failFlags(replay);assert.equal(replay.protocolMessagesAttempted,5);assert.equal(replay.requestAttempts,5);assert.equal(replay.nativeBatches,31);
  assert.equal(replay.locallyCommittedAdmissions,4);assert.equal(replay.locallyCommittedCompletions,4);assert.equal(replay.pendingLocalPhase,false);assert.equal(replay.attemptedOperations,0);
  const race=await runD1GroupedProtocolLocalSuite({...pin(p),faultPhase:5,faultKind:'competing_claim'});
  failFlags(race);assert.equal(race.protocolMessagesAttempted,6);assert.equal(race.locallyCommittedAdmissions,5);assert.equal(race.locallyCommittedCompletions,4);
  assert.equal(race.pendingLocalPhase,true);assert.equal(race.nativeBatches,32);assert.equal(race.clientAcceptedPhases,4);assert.equal(race.attemptedOperations,0);
  assert.equal(race.persistedLocalReceiptRows,0);assert.equal(race.replayAllowed,false);
});
test('interior native/receipt ACK loss retains pending group and prevents later slots or signed success',async()=>{
  const p=prepareD1GroupedProtocolLocalSuite();
  for(const [faultKind,persisted] of [['lost_native_step_ack',0],['lost_step_receipt_ack',1]]){
    const r=await runD1GroupedProtocolLocalSuite({...pin(p),faultPhase:5,faultKind});
    failFlags(r);assert.equal(r.status,'local_fixed_group_protocol_unconfirmed');assert.equal(r.attemptedOperations,1);assert.equal(r.confirmedOperationReceipts,0);
    assert.equal(r.persistedLocalReceiptRows,persisted);assert.equal(r.locallyCommittedAdmissions,5);assert.equal(r.locallyCommittedCompletions,4);
    assert.equal(r.pendingLocalPhase,true);assert.equal(r.clientAcceptedPhases,4);assert.equal(r.replayAllowed,false);
  }
});
test('lost or substituted authenticated group response does not continue despite locally completed group receipt',async()=>{
  const p=prepareD1GroupedProtocolLocalSuite();
  for(const faultKind of ['lost_response','tamper_response']){
    const r=await runD1GroupedProtocolLocalSuite({...pin(p),faultPhase:5,faultKind});
    failFlags(r);assert.equal(r.status,'local_fixed_group_protocol_unconfirmed');assert.equal(r.attemptedOperations,p.phases[4].operationIds.length);
    assert.equal(r.confirmedOperationReceipts,r.attemptedOperations);assert.equal(r.persistedLocalReceiptRows,r.attemptedOperations);
    assert.equal(r.locallyCommittedAdmissions,5);assert.equal(r.locallyCommittedCompletions,5);assert.equal(r.pendingLocalPhase,false);
    assert.equal(r.clientAcceptedPhases,4);assert.equal(r.protocolMessagesAttempted,5);assert.equal(r.replayAllowed,false);
  }
});
test('no injected transport, arbitrary operation, altered plan/scope or unsafe fault slot can start protocol',async()=>{
  const p=prepareD1GroupedProtocolLocalSuite();
  for(const opts of [{...pin(p),reviewedProtocolPlanDigest:'0'.repeat(64)},{...pin(p),reviewedLocalPlanDigest:'0'.repeat(64)},
    {...pin(p),reviewedLocalScopePin:'0'.repeat(64)},{...pin(p),args:[]},{...pin(p),fetchImpl:()=>{}},
    {...pin(p),faultPhase:1,faultKind:'replay_nonce'},{...pin(p),faultPhase:1,faultKind:'lost_native_step_ack'},
    {...pin(p),faultPhase:32,faultKind:'lost_response'}])await assert.rejects(runD1GroupedProtocolLocalSuite(opts));
});
