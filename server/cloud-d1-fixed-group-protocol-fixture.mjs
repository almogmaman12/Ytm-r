// Local synthetic protocol contract only. No fetch, provider credential,
// production route or remote execution API. Neither a signed local group
// message nor its receipt can authorize a hosted run or application ACK.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const HEX=/^[a-f0-9]{64}$/,hex=x=>typeof x==='string'&&HEX.test(x);
const integer=(x,min=0)=>Number.isSafeInteger(x)&&x>=min;
const exact=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const stable=x=>JSON.stringify(x),hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(stable(x));
const frozen=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(frozen);Object.freeze(x);}return x;};
const fail=()=>Error('Fixed local D1 group protocol unconfirmed');
const required=(ok)=>{if(ok!==true)throw fail();};
const DOMAIN='YTM_D1_FIXED_GROUPED_LOCAL_V1',PATH='/isolated-local-fixed-group-v1';
const REQUEST_CAP=32,NATIVE_CAP=1024,PER_REQUEST_NATIVE=32,MAX_BODY=32768,SPACING=9000,WORKFLOW=300000,MARGIN=15000,MAX_REPLY=262144;
export const localGroupedProtocolFaults=Object.freeze(['tamper_mac','wrong_phase_signed','wrong_predecessor_signed','wrong_scope_signed','extra_operation_signed','expired_signed','replay_nonce','competing_claim','lost_native_step_ack','lost_step_receipt_ack','lost_response','tamper_response']);
export const localGroupedProtocolCaps=Object.freeze({requests:REQUEST_CAP,nativeUnits:NATIVE_CAP,perRequestNative:PER_REQUEST_NATIVE,bodyBytes:MAX_BODY,spacingMs:SPACING,workflowMs:WORKFLOW,safetyMarginMs:MARGIN});
// Manifest inputs belong exclusively to the fixed offline runner. This
// function has no capability to invoke a named operation or SQL.
export function createLocalFixedGroupProtocol({scopePin,localPlanDigest,protocolPlanDigest,phases,startAt}={}){
  required([scopePin,localPlanDigest,protocolPlanDigest].every(hex)&&integer(startAt,1)&&/^\d{13}$/.test(String(startAt)));
  required(Array.isArray(phases)&&phases.length>0&&phases.length<=REQUEST_CAP&&Object.keys(phases).length===phases.length&&
    phases.length*PER_REQUEST_NATIVE<=NATIVE_CAP&&(phases.length-1)*SPACING+MARGIN<WORKFLOW);
  const pinned=frozen(structuredClone(phases)),phaseIds=new Set();
  for(const [i,p] of pinned.entries()){
    required(exact(p,['ordinal','id','phaseDigest','kind','nativeLimit','operationIds'])&&p.ordinal===i+1&&hex(p.id)&&!phaseIds.has(p.id)&&hex(p.phaseDigest)&&
      ['control','named_group'].includes(p.kind)&&integer(p.nativeLimit,1)&&p.nativeLimit<=PER_REQUEST_NATIVE&&Array.isArray(p.operationIds)&&
      Object.keys(p.operationIds).length===p.operationIds.length&&p.operationIds.every(hex)&&new Set(p.operationIds).size===p.operationIds.length&&
      (p.kind==='control'?p.operationIds.length===0:p.operationIds.length>0));
    phaseIds.add(p.id);
  }
  const operationIds=pinned.flatMap(p=>p.operationIds);
  required(operationIds.length===68&&new Set(operationIds).size===68);
  const key=randomBytes(32),attemptId=randomBytes(32).toString('hex'),endAt=startAt+WORKFLOW;
  const genesis=digest([DOMAIN,'genesis',scopePin,localPlanDigest,protocolPlanDigest,attemptId,pinned]);
  let next=1,last=genesis,lastNonce=null,lastStamp=null,pending=null;
  const mac=(kind,stamp,nonce,raw)=>createHmac('sha256',key).update([DOMAIN,kind,'POST',PATH,attemptId,scopePin,protocolPlanDigest,String(stamp),nonce,hash(raw)].join('\n')).digest('hex');
  const signed=(kind,stamp,nonce,raw)=>frozen({stamp,nonce,raw,signature:mac(kind,stamp,nonce,raw)});
  function signature(kind,envelope){
    required(exact(envelope,['stamp','nonce','raw','signature'])&&integer(envelope.stamp,1)&&hex(envelope.nonce)&&typeof envelope.raw==='string'&&
      Buffer.byteLength(envelope.raw)<=(kind==='request'?MAX_BODY:MAX_REPLY)&&hex(envelope.signature)&&
      timingSafeEqual(Buffer.from(envelope.signature,'hex'),Buffer.from(mac(kind,envelope.stamp,envelope.nonce,envelope.raw),'hex')));
  }
  const bodyFor=(phase,previous)=>({version:1,kind:'fixed_local_group_request',attemptId,scopePin,localPlanDigest,protocolPlanDigest,
    ordinal:phase.ordinal,phaseId:phase.id,phaseDigest:phase.phaseDigest,predecessorDigest:previous,reservation:{workerRequests:1,nativeBatchUnits:PER_REQUEST_NATIVE}});
  function makeRequest(phaseId,now,fault=null){
    required(pending===null&&pinned[next-1]?.id===phaseId&&integer(now,1)&&now>=startAt&&now<endAt-MARGIN&&
      (lastStamp===null||now-lastStamp>=SPACING)&&(!fault||localGroupedProtocolFaults.includes(fault)));
    let nonce=randomBytes(32).toString('hex'),stamp=now;
    const body=bodyFor(pinned[next-1],last);
    if(fault==='wrong_phase_signed')body.phaseId=digest(['unexpected phase',phaseId]);
    if(fault==='wrong_predecessor_signed')body.predecessorDigest=digest(['unexpected predecessor',last]);
    if(fault==='wrong_scope_signed')body.scopePin=digest(['unexpected scope',scopePin]);
    if(fault==='extra_operation_signed')body.operations=[{name:'not-authorized',args:[]}];
    if(fault==='expired_signed')stamp=startAt-1;
    if(fault==='replay_nonce'){required(lastNonce!==null);nonce=lastNonce;}
    const request=signed('request',stamp,nonce,stable(body));
    return fault==='tamper_mac'?frozen({...request,signature:'0'.repeat(64)}):request;
  }
  function verifyRequest(envelope,phaseId,now){
    required(pending===null&&integer(now,1)&&now>=startAt&&now<endAt-MARGIN&&pinned[next-1]?.id===phaseId);
    signature('request',envelope);
    required(envelope.stamp===now&&envelope.stamp>=startAt&&envelope.stamp<endAt-MARGIN&&(lastStamp===null||envelope.stamp-lastStamp>=SPACING));
    const parsed=JSON.parse(envelope.raw),expected=bodyFor(pinned[next-1],last);
    // Exact canonical body also rejects duplicate fields, alternate key order,
    // caller-selected names/args/SQL, extra steps, substituted claim or caps.
    required(stable(parsed)===envelope.raw&&stable(expected)===envelope.raw);
    return frozen({stamp:envelope.stamp,nonce:envelope.nonce,body:expected,phase:pinned[next-1]});
  }
  // The durable control fixture must perform exact nonce+predecessor+phase
  // compare/claim atomically before this in-memory protocol advances. This
  // local state alone is NOT an ownership or replay fence.
  function confirmClaim(request){
    required(pending===null&&request.body.ordinal===next&&request.body.predecessorDigest===last&&request.body.phaseId===pinned[next-1]?.id);
    pending=request;
  }
  function completion(request,resultDigest){
    required(pending===request&&hex(resultDigest));
    const body={version:1,kind:'fixed_local_group_receipt',attemptId,scopePin,localPlanDigest,protocolPlanDigest,ordinal:request.body.ordinal,
      phaseId:request.body.phaseId,phaseDigest:request.body.phaseDigest,requestNonce:request.nonce,predecessorDigest:request.body.predecessorDigest,resultDigest,
      status:'verified_local_fixture_only',productionEligible:false,applicationAck:false,hostedQualificationComplete:false};
    return frozen({...body,receiptDigest:digest([DOMAIN,'receipt',body])});
  }
  // Called only AFTER exact SQL completion readback. A lost or malformed
  // response cannot be converted into advancing or replaying a phase.
  function response(request,receipt,fault=null){
    required(pending===request&&stable(completion(request,receipt.resultDigest))===stable(receipt));
    const out=signed('response',request.stamp,request.nonce,stable(receipt));
    return fault==='tamper_response'?frozen({...out,signature:'0'.repeat(64)}):out;
  }
  function acceptResponse(envelope,request,expectedResultDigest){
    required(pending===request&&envelope?.stamp===request.stamp&&envelope?.nonce===request.nonce&&hex(expectedResultDigest));
    signature('response',envelope);
    const parsed=JSON.parse(envelope.raw),expected=completion(request,expectedResultDigest);
    required(stable(parsed)===envelope.raw&&stable(expected)===envelope.raw);
    next++;last=parsed.receiptDigest;lastNonce=request.nonce;lastStamp=request.stamp;pending=null;
    return parsed;
  }
  return Object.freeze({attemptId,startAt,endAt,genesis,makeRequest,verifyRequest,confirmClaim,completion,response,acceptResponse,
    state:()=>Object.freeze({acceptedResponses:next-1,predecessorDigest:last,pending:pending!==null}),productionEligible:false});
}
