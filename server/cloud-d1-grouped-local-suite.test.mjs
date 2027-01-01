import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareD1GroupedLocalSuite,runD1GroupedLocalSuite} from './cloud-d1-grouped-local-suite.mjs';
import {d1FuturePlanRequirements} from './cloud-d1-future-plan.mjs';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const pin=p=>({reviewedLocalPlanDigest:p.planDigest,reviewedLocalScopePin:p.scopePin});
test('immutable fixed grouping lowers baseline but cannot fit current complete fault reserve, no hosted permit or authorization inferred',()=>{
  const p=prepareD1GroupedLocalSuite();
  assert.deepEqual(p,prepareD1GroupedLocalSuite());assert(Object.isFrozen(p)&&Object.isFrozen(p.groups)&&Object.isFrozen(p.groups[0]));
  assert.equal(p.namedOperations,68);assert.equal(p.groupRequests,25);assert.equal(p.controlRequests,6);
  assert.equal(p.baselineRequests,31);assert.equal(p.baselineNativeReservation,992);assert.equal(p.fitsCurrentDriverBaseline,true);
  assert.equal(p.additionalFaultRequestLowerBound,16);assert.equal(p.allRequestsLowerBound,47);assert.equal(p.allNativeReservationLowerBound,1504);
  assert.equal(p.allSpacingLowerBoundMs,414000);assert.equal(p.conservativeWorkflowLowerBoundWithMarginMs,429000);
  assert.equal(p.fitsCurrentDriverAll,false);assert.equal(p.fitsCurrentWorkflowAll,false);assert.equal(p.fitsCurrentWorkerNonceAll,true);
  assert.deepEqual(p.sourcePinnedWorkerMissingPermits,['readHostDevices']);
  for(const flag of ['currentHostedGroupedProtocolSupported','faultUpperBoundVerified','hostedQualificationComplete','actualProviderQuotaVerified','executionAuthorized','productionEligible'])assert.equal(p[flag],false);
  const ordinals=p.groups.flatMap(g=>g.ordinals),ids=p.groups.flatMap(g=>g.operationIds);
  assert.deepEqual(ordinals,Array.from({length:68},(_,i)=>i+1));assert.equal(new Set(ids).size,68);
  assert(p.groups.every(g=>g.reservedNativeBatches<=32&&g.exactLocalBodyBytes<=32768));
  assert(!JSON.stringify(p).includes('synthetic-device-one-token'));assert.match(p.sourceDigest,/^[a-f0-9]{64}$/);
});
test('all 68 exact synthetic names execute through first-primary native batches and separate operation receipts; all18 local tables and freeze verified',async t=>{
  const p=prepareD1GroupedLocalSuite();let network=0;const original=globalThis.fetch;
  globalThis.fetch=async()=>{network++;throw Error('Offline test must never fetch');};
  try{
    const r=await runD1GroupedLocalSuite(pin(p));
    assert.equal(network,0);assert.equal(r.status,'local_fixed_native_operation_suite_verified');
    assert.equal(r.namedOperations,68);assert.equal(r.groups.length,31);assert.equal(r.nativeBatches,766);assert.equal(r.maxNativeSteps,29);
    assert.equal(r.finalRevision,'51');assert.match(r.freezeDigest,/^[a-f0-9]{64}$/);
    assert.equal(Object.keys(r.independentLocalTableCounts).length,18);
    assert.equal(r.groups.reduce((n,g)=>n+g.actualNativeBatches,0),r.nativeBatches);
    assert(r.groups.every(g=>g.actualNativeBatches<=g.reservedNativeBatches&&g.reservedNativeBatches<=32&&g.bodyBytes<=32768&&g.responseBytes<=262144));
    assert.equal(Math.max(...r.groups.map(g=>g.actualNativeBatches)),32);
    assert.equal(Math.max(...r.groups.map(g=>g.bodyBytes)),2160);
    assert(r.receipts.every(rc=>rc.actualNativeBatches<=10));assert.equal(r.receipts.length,68);
    assert.deepEqual(r.receipts.map(rc=>rc.operationId),p.groups.flatMap(g=>g.operationIds));
    let previous='',last=10n;for(const rec of r.receipts){
      const {receiptDigest,actualNativeBatches,...body}=rec;
      assert.equal(rec.previousDigest,previous);assert.equal(hash(body),receiptDigest);previous=receiptDigest;
      assert(['0','1'].includes(String(BigInt(rec.revision)-last)));last=BigInt(rec.revision);
      assert([6,9,10].includes(actualNativeBatches));
    }
    assert.equal(last,51n);assert.equal(r.hostedQualificationComplete,false);assert.equal(r.productionEligible,false);assert.equal(r.applicationAck,false);assert.equal(r.replayAllowed,false);
    assert.equal(r.geometry.localReceiptsNotApplicationDurability,true);assert.equal(r.geometry.representativeInputsOnly,true);
    assert.equal(d1FuturePlanRequirements.namedOperations.length,68);
    t.diagnostic(JSON.stringify({nativeBatches:r.nativeBatches,groups:r.groups.length,maxNativeSteps:r.maxNativeSteps,maxNativeRequestBytes:r.maxNativeRequestBytes,
      maxGroupBody:Math.max(...r.groups.map(g=>g.bodyBytes)),maxGroupResponse:Math.max(...r.groups.map(g=>g.responseBytes))}));
  }finally{globalThis.fetch=original;}
});
test('a lost acknowledgement after a committed native step stops every later step, never borrows next request or replays',async()=>{
  const p=prepareD1GroupedLocalSuite();
  for(const ordinal of [1,9,29]){
    const r=await runD1GroupedLocalSuite({...pin(p),loseAckAfterOrdinal:ordinal});
    assert.equal(r.status,'local_fixture_outcome_unconfirmed');assert.equal(r.attemptedOperations,ordinal);assert.equal(r.confirmedOperationReceipts,ordinal-1);
    assert.equal(r.persistedLocalReceiptRows,ordinal-1);assert.equal(r.replayAllowed,false);assert.equal(r.applicationAck,false);assert.equal(r.productionEligible,false);
  }
});
test('a lost receipt acknowledgement leaves its exact committed local receipt but stops with no application acknowledgement or replay',async()=>{
  const p=prepareD1GroupedLocalSuite();
  const r=await runD1GroupedLocalSuite({...pin(p),loseReceiptAckAfterOrdinal:3});
  assert.equal(r.status,'local_fixture_outcome_unconfirmed');assert.equal(r.attemptedOperations,3);assert.equal(r.confirmedOperationReceipts,2);
  assert.equal(r.persistedLocalReceiptRows,3);assert.equal(r.applicationAck,false);assert.equal(r.replayAllowed,false);
});
test('wrong pins, arbitrary operations, transport injection and ambiguous failure slots cannot run even this isolated suite',async()=>{
  const p=prepareD1GroupedLocalSuite();
  for(const opts of [{...pin(p),reviewedLocalPlanDigest:'0'.repeat(64)},{...pin(p),reviewedLocalScopePin:'0'.repeat(64)},
    {...pin(p),steps:[{name:'generic_sql'}]},{...pin(p),fetchImpl:()=>{}},{...pin(p),loseAckAfterOrdinal:69},
    {...pin(p),loseAckAfterOrdinal:1,loseReceiptAckAfterOrdinal:1}])await assert.rejects(runD1GroupedLocalSuite(opts));
});
