// Read-only synthetic native replay-position inspection. It compares actual
// native epoch/revision/full canonical inventory against an exact currently
// certified archived typed prefix, and observes receipts in the same guard.
// No mutation, operation replay API, eligibility, application ACK or live grant.
import {createHash,randomBytes} from 'node:crypto';
import postgres from './cloud-postgres.js';
import checkpoints from './cloud-checkpoints.js';
import {createIsolatedTypedHistoryInspector,createIsolatedTypedHistorySlot,createIsolatedTypedHistory,isolatedTypedHistoryContract} from './cloud-typed-effect-history-fixture.mjs';
import {createCertifiedReceiptCopiesFixture} from './cloud-certified-receipt-copies-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const outcome=(status,extra={})=>Object.freeze({status,...extra,applicationAck:false,authorityGranted:false,productionEligible:false});
const MAX=4*1024*1024,purpose='native-replay-position-archive-fixture-v1';
const planPurpose='native-replay-position-read-fixture-v1';
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const models=Object.freeze({'cloud-warning-enable':'legacy-postgres-warning-enable-existing-upsert','layout-create':'legacy-postgres-layout-create','layout-update':'legacy-postgres-layout-update'});
export function createNativeReplayPositionFixture({mode,typedConfig,seedRaw,before,after,certificate,decree,stores,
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
 async function reservationExact(request){
  const r=await limited(ctx=>readReservation(copy(request),ctx));
  return exact(r,[...Object.keys(request),'claimed'])&&r.claimed===true&&Object.keys(request).every(k=>eq(r[k],request[k]));
 }
 function nativeBinding(d,pred){
  const common={type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',scope:d.operation.scope,owner:d.operation.owner,
   baseCursor:d.nativeCursor.before,baseDigest:pred.proof.digest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),
   previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest};
  return warning?{...common,category:d.operation.category,at:d.operation.at}:{...common,fixtureTime:d.operation.expiresAt-60000};
 }
 // Cache ONLY immutable pure cryptographic derivation of the exact
 // closure-pinned raw and certificate bytes. No authority, current
 // copy/voter reads, capture consent, reservation or admission is cached.
 const certificateDigest=sha(proofRaw);
 let pure=null;
 async function derivePure(){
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
   // Complete decoded decision stays private to this bridge closure. No
   // caller, callback or status receives its inventory or plaintext.
   // Only opaque root/prefix proofs and receipt names/digests remain in
   // this pure cache; never retain the decoded decision or inventory.
   const prefixProofs=[{sequence:root.sequence,proof:copy(root.proof),receipt:null},
    ...s.decisions.map(x=>({sequence:x.logicalSequence,proof:copy(x.proof),receipt:{name:x.effect.receipt.name,digest:sha(JSON.stringify(x.effect.receipt))}}))];
   return Object.freeze({rawDigest,certificateDigest,binding:copy(binding),prefixProofs:copy(prefixProofs),reservationRequest:copy(request)});
 }
 async function recoverNativeDecision(){
  try{
   if(pure===null)pure=await derivePure();
   if(pure.rawDigest!==rawDigest||sha(after)!==rawDigest||pure.certificateDigest!==certificateDigest||sha(proofRaw)!==certificateDigest)throw Error('immutable derivation mismatch');
   // Every invocation independently checks the SAME exact immutable
   // certificate and current two authenticated archive copies TWICE.
   // The retained latest floor, original reservation and capture consent
   // are read before, between and after them, even for historical receipt
   // or a native attempt already known from earlier calls.
   const current=async()=>await retained()&&await allowed({head:pinned})&&await reservationExact(pure.reservationRequest);
   if(!await current())throw Error('reservation or pin unconfirmed');
   await archiveExact();
   if(!await current())throw Error('reservation or pin unconfirmed');
   await archiveExact();
   if(!await current())throw Error('reservation or pin unconfirmed');
   return outcome('verified_fixture_prefix',{binding:copy(pure.binding),prefixProofs:copy(pure.prefixProofs),reservationRequest:copy(pure.reservationRequest)});
  }catch{return outcome('protected');}
 }
 async function inspectPosition({mode,transaction,verifyPlanAdmission}={}){
  if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyPlanAdmission!=='function')return outcome('protected');
  const proveAdmission=async(binding,phase)=>{
   const issuedAt=Date.now(),started=performance.now();
   if(!Number.isSafeInteger(issuedAt)||!Number.isSafeInteger(issuedAt+5000))return false;
   const request={purpose:planPurpose,binding:copy(binding),currentHead:copy(pinned),phase,nonce:randomBytes(32).toString('hex'),issuedAt,expiresAt:issuedAt+5000};
   const r=await limited(ctx=>verifyPlanAdmission(copy(request),ctx)),now=Date.now();
   return exact(r,[...Object.keys(request),'allowed'])&&r.allowed===true&&Object.keys(request).every(k=>eq(r[k],request[k]))&&
    Number.isSafeInteger(now)&&now>=issuedAt&&now<=request.expiresAt&&performance.now()-started<=5000;
  };
  try{
   const accepted=await recoverNativeDecision();
   if(accepted.status!=='verified_fixture_prefix'||!await proveAdmission(accepted.binding,'before'))return outcome('protected');
   return await transaction(async q=>{
    const guard=await postgres.guard(q);
    if(guard.epoch!==1||guard.phase!=='active')return outcome('protected');
    const inventory=await checkpoints.inventory({provider:'postgres',run:batch(q)});
    const proofs=accepted.prefixProofs;
    if(!Array.isArray(proofs)||proofs.length!==entries.length+1)return outcome('protected');
    // A native revision alone, or a higher accepted cursor, is NEVER a
    // replay position. Match the exact full native state to ONE immutable
    // rederived root/prefix and its ready epoch/schema.
    const matches=proofs.filter(p=>p.proof.ready===true&&p.proof.epoch==='1'&&p.proof.schema===pinned.proof.schema&&
     p.proof.cursor===guard.revision&&p.proof.digest===inventory.digest);
    if(matches.length!==1)return outcome('protected');
    const position=Number(matches[0].sequence);
    if(!Number.isSafeInteger(position)||position<0||position>entries.length||proofs[position]!==matches[0])return outcome('protected');
    const receipts=inventory.rows.get('ytmr_private_config_v1');
    // Independently inspect every selected chain receipt: preceding
    // effects must have their exact receipt, and accepted future effects
    // must not have a receipt yet. No speculative write is attempted.
    for(const [i,p] of proofs.entries()){
     if(i===0){if(p.receipt!==null)return outcome('protected');continue;}
     if(!p.receipt||p.sequence!==String(i))return outcome('protected');
     const row=receipts.get(JSON.stringify({name:p.receipt.name}))?.value;
     if(i<=position){if(!row||sha(JSON.stringify(row))!==p.receipt.digest)return outcome('protected');}
     else if(row!==undefined)return outcome('protected');
    }
    // Fresh current evidence under the same native guard. Cached typed
    // proof is pure immutable metadata; no cached current authority or
    // reservation is allowed to establish this observation.
    const fresh=await recoverNativeDecision();
    if(fresh.status!=='verified_fixture_prefix'||!eq(fresh.binding,accepted.binding)||!eq(fresh.prefixProofs,proofs)||
       !await proveAdmission(accepted.binding,'after')||!eq(await postgres.guard(q),guard))return outcome('protected');
    const targetSequence=targetIndex+1,relation=position===entries.length?'caught_up':
      targetSequence<=position?'present_in_native_prefix':targetSequence===position+1?'is_next':'blocked_by_prior';
    // Target-specific read-only metadata only. No next unrelated operation
    // ID, decoded document, retry token or executable operation is exposed.
    return outcome('verified_fixture_replay_position',{relation,nativeSequence:String(position),targetSequence:String(targetSequence),
     acceptedSequence:String(entries.length),nextSequence:position===entries.length?null:String(position+1),
     nativeProof:{epoch:'1',cursor:guard.revision,digest:inventory.digest,schema:pinned.proof.schema}});
   });
  }catch{return outcome('protected');}
 }
 return Object.freeze({inspectPosition,productionEligible:false,authorityGranted:false,applicationAck:false});
}
