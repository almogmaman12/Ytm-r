// Read-only, fixture-only bridge from an independently certified and
// archived *existing* typed warning/layout v1 decision to its exact native attempt.
// It does not elect, grant native admission, reserve, append, replay, or
// acknowledge application writes. Actual hosted independence not proved.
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
const MAX=4*1024*1024;
// Keep separate public fixture entry points and receipt purpose domains.
// Neither can infer qualification for any other typed effect or v2 model.
export function createArchivedNativeWarningAcceptanceFixture(options){return createArchivedNativeAcceptanceFixture('warning',options);}
export function createArchivedNativeLayoutAcceptanceFixture(options){return createArchivedNativeAcceptanceFixture('layout',options);}
function createArchivedNativeAcceptanceFixture(kind,{mode,typedConfig,seedRaw,before,after,certificate,decree,stores,
 retainedHead,retainedReceipt,reservationId,verifyRetainedHead,verifyCapture,readReservation}={}){
 const warning=kind==='warning',purpose=warning?'archived-native-warning-acceptance-fixture-v1':'archived-native-layout-acceptance-fixture-v1';
 const models=warning?{'cloud-warning-enable':'legacy-postgres-warning-enable-existing-upsert'}:{'layout-create':'legacy-postgres-layout-create','layout-update':'legacy-postgres-layout-update'};
 if(mode!=='fixture'||decree?.productionEligible!==false||decree.authorityGranted!==false||
 typeof decree.verifyTypedArchiveRequest!=='function'||!hex(retainedReceipt)||!uuid(reservationId)||
 ![verifyRetainedHead,verifyCapture,readReservation].every(f=>typeof f==='function')||
 ![seedRaw,before,after].every(x=>typeof x==='string'&&Buffer.byteLength(x)<=MAX))throw Error('invalid archived native fixture');
 const inspector=createIsolatedTypedHistoryInspector(typedConfig,seedRaw),slot=createIsolatedTypedHistorySlot(typedConfig,before);
 const prior=inspector.inspect(before),inspected=slot.inspect(after),head=inspector.inspect(after);
 if(!eq(head,retainedHead)||!eq(head,inspected.head)||!slot.archiveQualified(after)||slot.identity.bindingDigest!==inspector.bindingDigest||
    slot.identity.predecessorRawDigest!==sha(before)||slot.identity.predecessorRecordDigest!==prior.recordDigest||
    BigInt(head.sequence)!==BigInt(prior.sequence)+1n)throw Error('invalid archive predecessor');
 const proofRaw=JSON.stringify(certificate);
 if(typeof proofRaw!=='string'||Buffer.byteLength(proofRaw)>MAX*2)throw Error('invalid archive certificate');
 const proof=JSON.parse(proofRaw),terminal=JSON.parse(after).entries.at(-1);
 // Do not qualify other typed models merely because they share encrypted
 // history. In particular real-clock layout v2, warning CAS v2, metrics
 // and security effects are not these existing v1 native models.
 if(!Object.hasOwn(models,terminal?.type)||!uuid(terminal.operationId)||!hex(terminal.operationDigest)||
    proof.value!==after||!eq(proof.certificate,inspected)||proof.applicationAck!==false||
    proof.authorityGranted!==false||proof.productionEligible!==false)throw Error('invalid archive certificate');
 const scope=typedConfig.scope,owner=typedConfig.owner,pinned=copy(head),pred=copy(prior),bindingDigest=inspector.bindingDigest,
 rawDigest=sha(after),recordDigest=terminal.recordDigest,operationId=terminal.operationId;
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
  const request={purpose,bindingDigest,head:copy(pinned),receipt:retainedReceipt};
  const r=await limited(ctx=>verifyRetainedHead(copy(request),ctx));
  return exact(r,[...Object.keys(request),'verified'])&&r.verified===true&&Object.keys(request).every(k=>eq(r[k],request[k]));
 }
 async function allowed(request){
  const q={purpose,bindingDigest,head:copy(pinned),scope,owner,recordDigest,operationId,phase:'capture-only'};
  const r=await limited(ctx=>verifyCapture(copy(q),ctx));
  return exact(r,[...Object.keys(q),'allowed'])&&r.allowed===true&&Object.keys(q).every(k=>eq(r[k],q[k]))&&eq(request.head,pinned);
 }
 // Explicit fixture transport outage is the only route into the existing
 // read-only archive fallback. No arbitrary successful archive read can
 // stand in for an authoritative primary, and no CAS/write callback exists.
 const history=createIsolatedTypedHistory({config:typedConfig,seedRaw,timeoutMs:10000,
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
 function nativeBinding(d){
  const common={type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',scope:d.operation.scope,owner:d.operation.owner,
   baseCursor:d.nativeCursor.before,baseDigest:pred.proof.digest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),
   previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest};
  return warning?{...common,category:d.operation.category,at:d.operation.at}:{...common,fixtureTime:d.operation.expiresAt-60000};
 }
 async function recoverNativeDecision(){
  try{
   const s=await history.capture(pinned),d=s.decisions.at(-1);
   if(s.productionEligible!==false||s.authorityGranted!==false||s.applicationAck!==false||s.eligible!==false||!eq(s.head,pinned)||s.data.digest!==pinned.proof.digest||
     !d||d.version!==1||d.type!==terminal.type||!Object.hasOwn(models,d.type)||d.logicalSequence!==pinned.sequence||d.decisionDigest!==pinned.decisionDigest||
     d.previousDecisionDigest!==pred.decisionDigest||!eq(d.proof,pinned.proof)||d.nativeCursor.model!==models[d.type]||
     d.nativeCursor.before!==pred.proof.cursor||d.nativeCursor.after!==pinned.proof.cursor||BigInt(d.nativeCursor.after)-BigInt(d.nativeCursor.before)!==(warning?3n:2n)||
     (!warning&&(!Number.isSafeInteger(terminal.time)||d.operation.expiresAt!==terminal.time+60000))||d.operation.operationId!==operationId||
     d.operation.digest!==terminal.operationDigest||d.operation.scope!==scope||d.operation.owner!==owner||
     d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false)throw Error('native archive mismatch');
   const binding=nativeBinding(d),request={purpose,binding,recordDigest,rawDigest};
   // Reservation is independently retained. The bridge cannot create or
   // rebind it, even if the archive itself remains completely verified.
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
  if(b.type!==terminal.type||b.operationId!==operationId||b.decisionDigest!==pinned.decisionDigest||b.reservationId!==reservationId||
     b.epoch!=='1'||b.scope!==scope||b.owner!==owner||b.baseCursor!==pred.proof.cursor||b.baseDigest!==pred.proof.digest||
     b.previousDecisionDigest!==pred.decisionDigest||!hex(b.receiptDigest)||!hex(b.bindingDigest)||
     (warning?(!['quota','provider','sync','routing','backup'].includes(b.category)||!Number.isSafeInteger(b.at)):b.fixtureTime!==terminal.time))return {binding:null,verified:false};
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
   const attempt=createNative({mode,transaction,decision:r.decision,reservationId,baseDigest:pred.proof.digest,verifyAccepted,verifyAdmission});
   return outcome('verified_fixture_attempt',{binding:copy(r.binding),attempt});
  }catch{return outcome('protected');}
 }
 return Object.freeze({verifyArchive,verifyAccepted,prepareNativeAttempt,productionEligible:false,authorityGranted:false});
}
