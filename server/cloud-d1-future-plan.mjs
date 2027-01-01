// Offline planning only. Never dispatch, sign, increase a cap, or authorize an
// experiment. These current caps are deliberately pinned to the reviewed
// one-operation-per-request D1 fixture/client/hosted driver contracts.
import {createHash} from 'node:crypto';
import named from './cloud-named-dispatch.js';
import portable from './cloud-portable.js';
import {nativeQualificationChecks} from './cloud-native-qualification.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const dense=(x,max)=>Array.isArray(x)&&x.length<=max&&Object.keys(x).length===x.length&&Array.from({length:x.length},(_,i)=>Object.hasOwn(x,i)).every(Boolean);
const gate=(ok,code)=>{if(ok!==true)throw Object.assign(Error('Offline D1 future plan unconfirmed'),{code});};
const CURRENT=Object.freeze({requestBodyBytes:32768,workerNativeBatchesPerRequest:32,driverWorkerRequests:32,driverNativeBatchUnits:1024,
  workerNonceRequests:64,minRequestSpacingMs:9000,workflowTimeoutMs:300000,windowMs:1800000});
const required=Object.freeze([...named.methods].sort());
const baseline=new Set(['nativeTransport','exactSchema','all18Tables','all9Services','all68Operations','wideIntegerRoundTrip','atomicCommit','freezeSealVerified','ticketCleared']);
const independent=new Set(['isolatedAuthorizedScope','quotaReserveVerified','cleanupVerified']);
const faults=new Set(nativeQualificationChecks.filter(x=>!baseline.has(x)&&!independent.has(x)));
export const d1FuturePlanRequirements=Object.freeze({namedOperations:required,baselineChecks:Object.freeze([...baseline]),
  faultChecks:Object.freeze([...faults]),independentChecks:Object.freeze([...independent]),currentLimits:CURRENT});
const CONTROLS=6,RETRY='never_replay_ambiguous';
function canonical(x,depth=0){
  gate(depth<=24,'depth');
  if(x===null||typeof x==='boolean'||typeof x==='string'||Number.isSafeInteger(x))return JSON.stringify(x);
  if(Array.isArray(x)){gate(dense(x,4096),'invalid_array');return '['+x.map(v=>canonical(v,depth+1)).join(',')+']';}
  gate(!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length<=4096,'invalid_object');
  return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k],depth+1)).join(',')+'}';
}
export const d1FuturePlanDigest=plan=>sha(canonical(plan));
const argsDigest=args=>sha(JSON.stringify(args));
function validArgs(args){
  let nodes=0;
  const valid=(x,depth)=>{
    if(++nodes>4096||depth>16)return false;
    if(x===null||typeof x==='boolean'||typeof x==='number'&&Number.isSafeInteger(x)||typeof x==='string'&&x.length<=32768)return true;
    if(Array.isArray(x))return dense(x,256)&&x.every(y=>valid(y,depth+1));
    return !!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length<=128&&
      Object.keys(x).every(k=>!['__proto__','prototype','constructor'].includes(k)&&valid(x[k],depth+1));
  };
  // Conservative offline subset, no extension of the Worker grammar.
  return dense(args,32)&&valid(args,0);
}
function validClaim(c,scope){
  return exact(c,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpoint'])&&c.namespace===scope.namespace&&hex(c.migrationId)&&
    int(c.epoch)&&int(c.priorEpoch)&&BigInt(c.epoch)===BigInt(c.priorEpoch)+1n&&hex(c.transferId)&&c.target==='Cloudflare D1'&&
    exact(c.checkpoint,['revision','digest','schema','tables'])&&int(c.checkpoint.revision)&&hex(c.checkpoint.digest)&&
    c.checkpoint.schema===portable.schemaVersion&&c.checkpoint.tables===18&&scope.claimDigest===sha(JSON.stringify(c));
}
export function d1FutureStepId(scopePin,ordinal,name,argsHash,assertionDigest){
  return sha(canonical({domain:'d1-future-isolated-step-v1',scopePin,ordinal,name,argsHash,assertionDigest}));
}
// The reviewed plan digest must be pinned by an independent private reviewer;
// this function validates consistency, never proves such review occurred.
export function assessD1FuturePlan({plan,reviewedPlanDigest,reviewedScopePin}={}){
  gate(exact(plan,['version','kind','scope','claim','retryPolicy','groups','checks','controlReserve'])&&plan.version===1&&
    plan.kind==='future_isolated_d1_plan'&&plan.retryPolicy===RETRY&&hex(reviewedPlanDigest)&&hex(reviewedScopePin),'plan_shape');
  const scope=plan.scope;
  gate(exact(scope,['namespace','generation','scopePin','rehearsalPlanDigest','claimDigest','excludedInventoryDigest'])&&Object.values(scope).every(hex)&&
    new Set(Object.values(scope)).size===6&&scope.scopePin===reviewedScopePin&&validClaim(plan.claim,scope),'scope_unconfirmed');
  gate(exact(plan.controlReserve,['workerRequests','nativeBatchUnits'])&&plan.controlReserve.workerRequests===CONTROLS&&
    plan.controlReserve.nativeBatchUnits===CONTROLS*CURRENT.workerNativeBatchesPerRequest,'control_reserve');
  gate(required.length===68&&new Set(required).size===68&&nativeQualificationChecks.length===20&&baseline.size+faults.size+independent.size===20,'inventory_mismatch');
  gate(dense(plan.groups,68)&&plan.groups.length>0,'group_shape');
  let ordinal=0,namedRequests=0,namedNative=0;const seen=new Set(),ids=new Set(),groupReports=[],oversized=[];
  for(const [i,g] of plan.groups.entries()){
    gate(exact(g,['ordinal','scopePin','mode','steps','reservedWorkerRequests','reservedNativeBatchUnits'])&&g.ordinal===i+1&&g.scopePin===scope.scopePin&&
      g.mode==='separate_authenticated_requests'&&dense(g.steps,32)&&g.steps.length>0,'unsupported_group');
    // Grouping describes sequencing only. Reserving one request for multiple
    // named operations is not legal with the current isolated protocol.
    gate(g.reservedWorkerRequests===g.steps.length&&g.reservedNativeBatchUnits===g.steps.length*CURRENT.workerNativeBatchesPerRequest,'group_reserve');
    let maxBody=0;
    for(const step of g.steps){
      ordinal++;
      gate(exact(step,['ordinal','name','scopePin','operationId','args','argsDigest','assertionDigest','retryPolicy','reservedWorkerRequests','reservedNativeBatchUnits'])&&
        step.ordinal===ordinal&&step.scopePin===scope.scopePin&&step.retryPolicy===RETRY&&required.includes(step.name)&&!seen.has(step.name)&&
        hex(step.assertionDigest)&&hex(step.argsDigest)&&hex(step.operationId)&&!ids.has(step.operationId),'operation_sequence');
      // Record both bounded argument grammar and actual full current
      // envelope size, never the argument text. Oversized sample cannot be
      // rewritten or split automatically.
      gate(validArgs(step.args),'operation_args_limit');
      gate(step.argsDigest===argsDigest(step.args)&&step.operationId===d1FutureStepId(scope.scopePin,ordinal,step.name,step.argsDigest,step.assertionDigest),'operation_pin');
      gate(step.reservedWorkerRequests===1&&step.reservedNativeBatchUnits===CURRENT.workerNativeBatchesPerRequest,'operation_reserve');
      const bodyBytes=Buffer.byteLength(JSON.stringify({version:1,op:'invoke',claim:plan.claim,name:step.name,args:step.args}),'utf8');
      if(bodyBytes>CURRENT.requestBodyBytes)oversized.push(step.name);
      maxBody=Math.max(maxBody,bodyBytes);seen.add(step.name);ids.add(step.operationId);
    }
    namedRequests+=g.reservedWorkerRequests;namedNative+=g.reservedNativeBatchUnits;
    groupReports.push({ordinal:g.ordinal,namedOperations:g.steps.length,workerRequests:g.reservedWorkerRequests,nativeBatchUnits:g.reservedNativeBatchUnits,
      largestExactCurrentBodyBytes:maxBody,minimumSpacingMs:(g.steps.length-1)*CURRENT.minRequestSpacingMs});
  }
  gate(oversized.length===0,'operation_body_limit');
  gate(seen.size===required.length&&required.every(k=>seen.has(k)),'incomplete_named_coverage');
  gate(dense(plan.checks,20)&&plan.checks.length===nativeQualificationChecks.length,'check_inventory');
  let faultRequests=0,faultNative=0;const checkSeen=new Set();
  for(const check of plan.checks){
    gate(exact(check,['name','scopePin','phase','procedureDigest','assertionDigest','retryPolicy','reservedWorkerRequests','reservedNativeBatchUnits'])&&
      nativeQualificationChecks.includes(check.name)&&!checkSeen.has(check.name)&&check.scopePin===scope.scopePin&&
      check.retryPolicy===RETRY&&hex(check.procedureDigest)&&hex(check.assertionDigest),'check_pin');
    const phase=baseline.has(check.name)?'baseline_named_or_control':independent.has(check.name)?'independent_observation':'separate_isolated_fault';
    gate(check.phase===phase,'check_phase');
    if(phase==='separate_isolated_fault'){
      // A distinct fault test cannot borrow from the normal operation budget.
      // At least an attempt and independent observation are reserved. The
      // procedure's true upper bound is NOT inferred or verified here.
      gate(positive(check.reservedWorkerRequests)&&check.reservedWorkerRequests>=2&&check.reservedWorkerRequests<=1024&&
        check.reservedNativeBatchUnits===check.reservedWorkerRequests*CURRENT.workerNativeBatchesPerRequest,'fault_reserve');
      faultRequests+=check.reservedWorkerRequests;faultNative+=check.reservedNativeBatchUnits;
    }else gate(check.reservedWorkerRequests===0&&check.reservedNativeBatchUnits===0,'check_reserve');
    checkSeen.add(check.name);
  }
  gate(checkSeen.size===20&&nativeQualificationChecks.every(x=>checkSeen.has(x)),'incomplete_checks');
  gate(d1FuturePlanDigest(plan)===reviewedPlanDigest,'review_pin');
  const reservedWorkerRequests=namedRequests+CONTROLS+faultRequests,reservedNativeBatchUnits=namedNative+plan.controlReserve.nativeBatchUnits+faultNative;
  gate(nonnegative(reservedWorkerRequests)&&nonnegative(reservedNativeBatchUnits),'budget_overflow');
  return Object.freeze({status:'offline_plan_shape_and_accounting_only',scopePin:scope.scopePin,planDigest:reviewedPlanDigest,
    operationSequenceDigest:sha(JSON.stringify([...seen])),namedOperations:seen.size,plannedChecks:checkSeen.size,groups:Object.freeze(groupReports.map(Object.freeze)),
    namedWorkerRequests:namedRequests,controlWorkerRequests:CONTROLS,additionalFaultWorkerRequests:faultRequests,reservedWorkerRequests,reservedNativeBatchUnits,
    minimumInterRequestSpacingMs:(reservedWorkerRequests-1)*CURRENT.minRequestSpacingMs,currentLimits:CURRENT,
    fitsCurrentDriverRequestBudget:reservedWorkerRequests<=CURRENT.driverWorkerRequests,
    fitsCurrentDriverNativeBudget:reservedNativeBatchUnits<=CURRENT.driverNativeBatchUnits,fitsCurrentWorkerNonceBudget:reservedWorkerRequests<=CURRENT.workerNonceRequests,
    reservationsArePlanningLowerBoundsOnly:true,multiOperationHttpEnvelopeSupported:false,operationSemanticTestsVerified:false,faultUpperBoundVerified:false,actualProviderQuotaVerified:false,
    independentReviewVerified:false,executionAuthorized:false,productionEligible:false});
}
// Offline redacted identity/accounting manifest. A phase is NOT a new
// authorization window or an executable replay plan. Fault slots reserve
// distinct space but do not pretend their wire bodies/semantics are known.
export function d1FutureProtocolManifest(input={}){
  gate(exact(input,['plan','reviewedPlanDigest','reviewedScopePin']),'protocol_shape');
  const {plan,reviewedPlanDigest,reviewedScopePin}=input;
  const assessed=assessD1FuturePlan(input),scopePin=assessed.scopePin;
  // Explicit offline memory bound; never increase reviewed driver caps.
  gate(assessed.reservedWorkerRequests<=1024,'protocol_slot_bound');
  const phases=[],phaseIds=new Set(),slotIds=new Set();let requestOrdinal=0;
  const wire=body=>{const bodyBytes=Buffer.byteLength(JSON.stringify(body),'utf8');gate(bodyBytes<=CURRENT.requestBodyBytes,'protocol_body_limit');return {sourceId:sha(JSON.stringify(body)),bodyBytes};};
  const control=(name,fields={})=>({name,...wire({version:1,op:name,...fields})});
  function addPhase(kind,sourceId,requests){
    const ordinal=phases.length+1,phaseId=sha(canonical({domain:'d1-future-protocol-phase-v1',scopePin,reviewedPlanDigest,ordinal,kind,sourceId}));
    gate(!phaseIds.has(phaseId),'protocol_phase_collision');phaseIds.add(phaseId);
    const slots=requests.map(request=>{
      const globalOrdinal=++requestOrdinal;
      const slotId=sha(canonical({domain:'d1-future-protocol-slot-v1',scopePin,reviewedPlanDigest,phaseId,globalOrdinal,sourceId:request.sourceId,bodyBytes:request.bodyBytes}));
      gate(!slotIds.has(slotId),'protocol_slot_collision');slotIds.add(slotId);
      return Object.freeze({globalOrdinal,slotId,name:request.name,sourceId:request.sourceId,bodyBytes:request.bodyBytes,reservedNativeBatchUnits:CURRENT.workerNativeBatchesPerRequest});
    });
    phases.push(Object.freeze({ordinal,phaseId,kind,sourceId,slots:Object.freeze(slots),workerRequests:slots.length,nativeBatchUnits:slots.length*CURRENT.workerNativeBatchesPerRequest,
      cumulativeWorkerRequests:requestOrdinal,cumulativeNativeBatchUnits:requestOrdinal*CURRENT.workerNativeBatchesPerRequest,cumulativeMinimumSpacingMs:(requestOrdinal-1)*CURRENT.minRequestSpacingMs}));
  }
  const claim=plan.claim;
  const pre=[control('inspect'),control('verifySeal',{epoch:claim.priorEpoch,checkpoint:claim.checkpoint}),control('activate',{claim}),control('verifyActiveSchema',{claim})];
  addPhase('control_before_named',sha(canonical(pre)),pre);
  for(const group of plan.groups){
    const slots=group.steps.map(step=>({name:step.name,sourceId:step.operationId,bodyBytes:wire({version:1,op:'invoke',claim,name:step.name,args:step.args}).bodyBytes}));
    addPhase('named_group',sha(canonical({groupOrdinal:group.ordinal,slots})),slots);
  }
  const post=[control('freeze',{claim}),control('inspect')];
  addPhase('control_after_named',sha(canonical(post)),post);
  for(const check of plan.checks.filter(c=>c.phase==='separate_isolated_fault')){
    const sourceId=sha(canonical({name:check.name,procedureDigest:check.procedureDigest,assertionDigest:check.assertionDigest}));
    const slots=Array.from({length:check.reservedWorkerRequests},(_,i)=>({name:check.name,sourceId:sha(canonical({domain:'d1-future-fault-reservation-v1',sourceId,ordinal:i+1})),bodyBytes:null}));
    addPhase('fault_reservation_only',sourceId,slots);
  }
  gate(requestOrdinal===assessed.reservedWorkerRequests&&slotIds.size===requestOrdinal&&requestOrdinal*CURRENT.workerNativeBatchesPerRequest===assessed.reservedNativeBatchUnits,'protocol_accounting');
  const minimumScopeWindowMs=assessed.minimumInterRequestSpacingMs+15001; // existing driver end margin, not actual duration
  const minimumRequired=Object.freeze({workerRequests:requestOrdinal,nativeBatchUnits:assessed.reservedNativeBatchUnits,workerNonceRequests:requestOrdinal,
    minimumInterRequestSpacingMs:assessed.minimumInterRequestSpacingMs,minimumScopeWindowMs});
  const fitsCurrent=Object.freeze({driverRequests:assessed.fitsCurrentDriverRequestBudget,driverNativeUnits:assessed.fitsCurrentDriverNativeBudget,workerNonces:assessed.fitsCurrentWorkerNonceBudget,
    workflowTime:assessed.minimumInterRequestSpacingMs<CURRENT.workflowTimeoutMs,scopeWindow:minimumScopeWindowMs<=CURRENT.windowMs});
  const payload=Object.freeze({version:1,kind:'future_isolated_d1_protocol_manifest',scopePin,planDigest:reviewedPlanDigest,operationSequenceDigest:assessed.operationSequenceDigest,
    phases:Object.freeze(phases),minimumRequired,fitsCurrent,currentLimits:CURRENT,requiresLargerAuthorization:Object.values(fitsCurrent).some(v=>!v),
    phaseOrderIsAccountingOnly:true,externalActivationMetadataCleanupNotIncluded:true,faultBodiesAndUpperBoundsVerified:false,operationSemanticTestsVerified:false,
    actualProviderQuotaVerified:false,independentReviewVerified:false,executionAuthorized:false,productionEligible:false});
  return Object.freeze({...payload,status:'unsigned_protocol_planning_manifest',manifestDigest:sha(canonical(payload))});
}
export function assessD1FutureProtocol(input={}){
  gate(exact(input,['plan','reviewedPlanDigest','reviewedScopePin','reviewedManifestDigest'])&&hex(input.reviewedManifestDigest),'protocol_review_pin');
  const {reviewedManifestDigest,...base}=input,draft=d1FutureProtocolManifest(base);
  gate(draft.manifestDigest===reviewedManifestDigest,'protocol_review_pin');
  return Object.freeze({...draft,status:'offline_protocol_pin_matches',reviewedManifestDigest,independentReviewVerified:false,executionAuthorized:false,productionEligible:false});
}
