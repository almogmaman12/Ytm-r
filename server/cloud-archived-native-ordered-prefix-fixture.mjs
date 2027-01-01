// Test-only ordered native catch-up from CURRENT independently certified
// archived prefix, not acceptance of a stale terminal or a new authority.
// Only existing separately admitted v1 warning/layout native models are
// supported. Original per-operation reservation identity is preserved.
import {createHash} from 'node:crypto';
import {createIsolatedTypedHistoryInspector,createIsolatedTypedHistorySlot,createIsolatedTypedHistory,isolatedTypedHistoryContract} from './cloud-typed-effect-history-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
import {createNativeWarningAttemptFixture} from './cloud-native-warning-attempt-fixture.mjs';
import {createNativeLayoutAttemptFixture} from './cloud-native-layout-attempt-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const outcome=(status,extra={})=>Object.freeze({status,...extra,applicationAck:false,authorityGranted:false,productionEligible:false});
const MAX=4*1024*1024,purpose='archived-native-ordered-prefix-fixture-v1';
const models=Object.freeze({'cloud-warning-enable':'legacy-postgres-warning-enable-existing-upsert','layout-create':'legacy-postgres-layout-create','layout-update':'legacy-postgres-layout-update'});
export function createArchivedNativeOrderedPrefixFixture({mode,typedConfig,seedRaw,before,after,certificate,decree,stores,
 retainedHead,retainedReceipt,targetOperationId,reservationId,verifyRetainedHead,verifyCapture,readReservation}={}){
 if(mode!=='fixture'||decree?.productionEligible!==false||decree.authorityGranted!==false||
 typeof decree.verifyTypedArchiveRequest!=='function'||!hex(retainedReceipt)||!uuid(reservationId)||!uuid(targetOperationId)||
 ![verifyRetainedHead,verifyCapture,readReservation].every(f=>typeof f==='function')||
 ![seedRaw,before,after].every(x=>typeof x==='string'&&Buffer.byteLength(x)<=MAX)||!Buffer.isBuffer(typedConfig?.key))throw Error('invalid archived native prefix fixture');
 // Capture the codec binding only once; later asynchronous proof cannot
 // substitute an owner, initial proof, or encryption key.
 const config={...typedConfig,key:Buffer.from(typedConfig.key),baseProof:copy(typedConfig.baseProof)};
 const inspector=createIsolatedTypedHistoryInspector(config,seedRaw),slot=createIsolatedTypedHistorySlot(config,before);
 const prior=inspector.inspect(before),inspected=slot.inspect(after),head=inspector.inspect(after);
 if(!eq(head,retainedHead)||!eq(head,inspected.head)||!slot.archiveQualified(after)||slot.identity.bindingDigest!==inspector.bindingDigest||
    slot.identity.predecessorRawDigest!==sha(before)||slot.identity.predecessorRecordDigest!==prior.recordDigest||
    BigInt(head.sequence)!==BigInt(prior.sequence)+1n)throw Error('invalid archive predecessor');
 const proofRaw=JSON.stringify(certificate);
 if(typeof proofRaw!=='string'||Buffer.byteLength(proofRaw)>MAX*2)throw Error('invalid archive certificate');
 const proof=JSON.parse(proofRaw),row=JSON.parse(after),entries=row.entries,terminal=entries.at(-1);
 const targetIndex=entries.findIndex(e=>e.operationId===targetOperationId),target=entries[targetIndex];
 // The ENTIRE prefix must be one of the closed separately-authorized native
 // effects. No telemetry, security, prospective AI/device/listening type,
 // or real-clock/CAS v2 decision is silently admitted by a later head.
 if(entries.length<2||targetIndex<0||!entries.every(e=>Object.hasOwn(models,e.type)&&uuid(e.operationId)&&hex(e.operationDigest))||
    proof.value!==after||!eq(proof.certificate,inspected)||proof.applicationAck!==false||
    proof.authorityGranted!==false||proof.productionEligible!==false)throw Error('invalid archive certificate');
 const warning=target.type==='cloud-warning-enable',reservationPurpose=warning?'archived-native-warning-acceptance-fixture-v1':'archived-native-layout-acceptance-fixture-v1';
 const scope=config.scope,owner=config.owner,pinned=copy(head),bindingDigest=inspector.bindingDigest,
 rawDigest=sha(after),recordDigest=terminal.recordDigest,operationId=target.operationId,targetRecordDigest=target.recordDigest;
 // Use the actual existing certificate/replica verifier, read-only. Copies
 // and accepted decision identity are checked afresh, never from cache.
 const copies=createCertifiedReceiptCopiesFixture({mode:'fixture',stores,verifyCertificate:decree.verifyTypedArchiveRequest,timeoutMs:1000});
 async function archiveExact(){
  const r=await copies.verify({before,after,certificate:JSON.parse(proofRaw)});
  if(r.status!=='verified_fixture_copies'||!Number.isSafeInteger(r.verifiedCopies)||r.verifiedCopies<2||r.verifiedCopies>3||
     r.applicationAck!==false||r.authorityGranted!==false||r.productionEligible!==false)throw Error('archive unconfirmed');
 }
 // Final independent readbacks are bounded too. No callback can append
 // or reserve; late results are discarded, never interpreted as proof.
 async function limited(fn){
  const ctl=new AbortController();let timer;
  try{return await Promise.race([Promise.resolve().then(()=>fn({signal:ctl.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(Error('archive proof deadline'));},1000);})]);}
  finally{clearTimeout(timer);ctl.abort();}
 }
 async function retained(){
  const request={purpose,bindingDigest,head:copy(pinned),receipt:retainedReceipt,targetOperationId:operationId,targetRecordDigest};
  const r=await limited(ctx=>verifyRetainedHead(copy(request),ctx));
  return exact(r,[...Object.keys(request),'verified'])&&r.verified===true&&Object.keys(request).every(k=>eq(r[k],request[k]));
 }
 async function allowed(request){
  const q={purpose,bindingDigest,head:copy(pinned),scope,owner,recordDigest,operationId,targetRecordDigest,phase:'capture-only'};
  const r=await limited(ctx=>verifyCapture(copy(q),ctx));
  return exact(r,[...Object.keys(q),'allowed'])&&r.allowed===true&&Object.keys(q).every(k=>eq(r[k],q[k]))&&eq(request.head,pinned);
 }
 // Explicit fixture transport outage is the only route into the existing
 // read-only archive fallback. No arbitrary successful archive read can
 // stand in for an authoritative primary, and no CAS/write callback exists.
 const history=createIsolatedTypedHistory({config,seedRaw,timeoutMs:10000,
  store:{transport:isolatedTypedHistoryContract,productionEligible:false,bindingDigest,seedDigest:sha(seedRaw),
   async read(){throw Object.assign(Error('fixture journal transport unavailable'),{code:'JOURNAL_TRANSPORT_UNAVAILABLE'});},
   async cas(){throw Error('read-only archive bridge');}},
  verifyHead:async q=>({...q,accepted:q.bindingDigest===bindingDigest&&q.purpose==='capture'&&eq(q.head,pinned)&&await retained()}),
  verifyAdmission:async q=>({...q,allowed:false}),
  verifyCapture:async q=>({...q,allowed:q.bindingDigest===bindingDigest&&q.purpose==='capture'&&await allowed(q)}),
  readUnavailableArchive:async q=>{
   if(q.bindingDigest!==bindingDigest||q.scope!==scope||q.owner!==owner||q.purpose!=='capture'||!eq(q.head,pinned))throw Error('archive unconfirmed');
   await archiveExact();return {...q,raw:after};
  },
  verifyWarningArchive:async q=>{
   if(q.bindingDigest!==bindingDigest||q.scope!==scope||q.owner!==owner||q.purpose!=='capture'||q.rawDigest!==rawDigest||!eq(q.head,pinned))throw Error('archive unconfirmed');
   await archiveExact();return {...q,allowed:true};
  }
 });
 function nativeBinding(d,pred){
  const common={type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',scope:d.operation.scope,owner:d.operation.owner,
   baseCursor:d.nativeCursor.before,baseDigest:pred.proof.digest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),
   previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest};
  return warning?{...common,category:d.operation.category,at:d.operation.at}:{...common,fixtureTime:d.operation.expiresAt-60000};
 }
 async function recoverNativeDecision(){
  try{
   const s=await history.capture(pinned);
   if(s.productionEligible!==false||s.authorityGranted!==false||s.applicationAck!==false||s.eligible!==false||!eq(s.head,pinned)||s.data.digest!==pinned.proof.digest||
      !Array.isArray(s.decisions)||s.decisions.length!==entries.length)throw Error('native archive mismatch');
   // The capture's authenticated typed decoder has already recomputed
   // every decision from the exact encrypted predecessor. Independently
   // reconstruct canonical historical prefixes WITHOUT resealing anything.
   // Their bytes identify the original reservation of that operation.
   const root=inspector.inspect(seedRaw);
   function prefix(count){
    if(count===0)return {raw:seedRaw,head:root};
    const d=s.decisions[count-1],entry=entries[count-1];
    const h={sequence:d.logicalSequence,decisionDigest:d.decisionDigest,proof:d.proof,recordDigest:entry.recordDigest};
    const raw=JSON.stringify({...row,entries:entries.slice(0,count),head:h});
    if(!eq(inspector.inspect(raw),h))throw Error('historical prefix mismatch');
    return {raw,head:h};
   }
   const previous=prefix(targetIndex),selected=prefix(targetIndex+1),pred=previous.head,selectedHead=selected.head,d=s.decisions[targetIndex];
   const selectedSlot=createIsolatedTypedHistorySlot(config,previous.raw),selectedInspection=selectedSlot.inspect(selected.raw);
   if(!eq(selectedInspection.head,selectedHead)||selectedInspection.recordDigest!==targetRecordDigest||
     selectedSlot.identity.predecessorRecordDigest!==target.previousRecordDigest||
     !d||d.version!==1||d.type!==target.type||!Object.hasOwn(models,d.type)||d.logicalSequence!==selectedHead.sequence||d.decisionDigest!==selectedHead.decisionDigest||
     d.previousDecisionDigest!==pred.decisionDigest||!eq(d.proof,selectedHead.proof)||d.nativeCursor.model!==models[d.type]||
     d.nativeCursor.before!==pred.proof.cursor||d.nativeCursor.after!==selectedHead.proof.cursor||BigInt(d.nativeCursor.after)-BigInt(d.nativeCursor.before)!==(warning?3n:2n)||
     (!warning&&(!Number.isSafeInteger(target.time)||d.operation.expiresAt!==target.time+60000))||d.operation.operationId!==operationId||
     d.operation.digest!==target.operationDigest||d.operation.scope!==scope||d.operation.owner!==owner||
     d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false)throw Error('native archive mismatch');
   const binding=nativeBinding(d,pred);
   // Reservation is exactly the original single-slot reservation, NOT a
   // rounded or rebased record tied to the latest accepted head. A new B
   // certificate never authorizes replacing A's raw prefix digest.
   const request={purpose:reservationPurpose,binding,recordDigest:targetRecordDigest,rawDigest:sha(selected.raw)};
   const r=await limited(ctx=>readReservation(copy(request),ctx));
   if(!exact(r,[...Object.keys(request),'claimed'])||r.claimed!==true||!Object.keys(request).every(k=>eq(r[k],request[k]))||
      !await retained()||!await allowed({head:pinned}))throw Error('reservation or pin unconfirmed');
   await archiveExact();
   if(!await retained()||!await allowed({head:pinned}))throw Error('pin unconfirmed');
   // Complete decoded decision stays private to this bridge closure. No
   // caller, callback or status receives its inventory or plaintext.
   return outcome('verified_fixture_decision',{binding:copy(binding),decision:copy(d)});
  }catch{return outcome('protected');}
 }
 async function verifyAccepted(input){
  // Do not echo arbitrary caller-supplied fields or plaintext. The only
  // accepted input shape is the existing native wrapper's opaque binding.
  const keys=['type','operationId','decisionDigest','reservationId','epoch','scope','owner','baseCursor','baseDigest','receiptDigest','previousDecisionDigest','bindingDigest',...(warning?['category','at']:['fixtureTime'])];
  if(!exact(input,keys))return {binding:null,verified:false};
  let b;try{b=copy(input);}catch{return {binding:null,verified:false};}
  if(b.type!==target.type||b.operationId!==operationId||!hex(b.decisionDigest)||b.reservationId!==reservationId||
     b.epoch!=='1'||b.scope!==scope||b.owner!==owner||typeof b.baseCursor!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(b.baseCursor)||!hex(b.baseDigest)||
     !hex(b.previousDecisionDigest)||!hex(b.receiptDigest)||!hex(b.bindingDigest)||
     (warning?(!['quota','provider','sync','routing','backup'].includes(b.category)||!Number.isSafeInteger(b.at)):b.fixtureTime!==target.time))return {binding:null,verified:false};
  const r=await recoverNativeDecision();
  return {binding:b,verified:r.status==='verified_fixture_decision'&&eq(r.binding,b)};
 }
 async function verifyArchive(){
  const r=await recoverNativeDecision();
  return r.status==='verified_fixture_decision'?outcome('verified_fixture_acceptance',{binding:copy(r.binding)}):outcome('protected');
 }
 async function prepareNativeAttempt({mode,transaction,verifyAdmission}={}){
  if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAdmission!=='function')return outcome('protected');
  const r=await recoverNativeDecision();
  if(r.status!=='verified_fixture_decision')return outcome('protected');
  try{
   // Decoded full inventory is passed only to the existing isolated native
   // wrapper; archive/retained receipt never substitute for its separate
   // phase-specific synthetic authorization. No raw decision is exported.
   const createNative=warning?createNativeWarningAttemptFixture:createNativeLayoutAttemptFixture;
   const attempt=createNative({mode,transaction,decision:r.decision,reservationId,baseDigest:r.binding.baseDigest,verifyAccepted,verifyAdmission});
   return outcome('verified_fixture_attempt',{binding:copy(r.binding),attempt});
  }catch{return outcome('protected');}
 }
 return Object.freeze({verifyArchive,verifyAccepted,prepareNativeAttempt,productionEligible:false,authorityGranted:false});
}
