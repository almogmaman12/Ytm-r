'use strict';
// Backend orchestration seam for an explicitly journaled named operation.
// Deliberately separate from the legacy named SQL dispatcher. No caller may
// supply raw SQL, choose a provider, or request an arbitrary effect. The
// current release has NO hosted qualification/adapter, so this factory only
// accepts a staged capability and never returns an application ACK.
// Injected proof and reservation contracts must be independently implemented
// and verified before a production mode can be added. No real authority is
// established by a JavaScript callback or a fixture receipt.
const {createHash,randomUUID}=require('node:crypto');
const {schemaVersion}=require('./cloud-portable');
const supported=Object.freeze(['layout-update','alert-mark-read','layout-create','calendar-refresh','cloud-warning-enable']);
const instances=new WeakSet();
const models=Object.freeze({'layout-update':{model:'legacy-postgres-layout-update',delta:2n},'alert-mark-read':{model:'legacy-postgres-existing-upsert',delta:3n},'layout-create':{model:'legacy-postgres-layout-create',delta:2n},'calendar-refresh':{model:'legacy-postgres-calendar-existing-upsert',delta:3n},'cloud-warning-enable':{model:'legacy-postgres-warning-enable-existing-upsert',delta:3n}});
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=v=>JSON.parse(JSON.stringify(v));
const error=code=>Object.assign(Error(code),{code});
const MAX=1024*1024;
const state=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const validLease=l=>exact(l,['provider','epoch'])&&['Neon','Supabase'].includes(l.provider)&&dec(l.epoch)&&l.epoch!=='0';
const proof=(p,epoch)=>exact(p,['ready','epoch','cursor','digest','schema'])&&p.ready===true&&p.epoch===epoch&&dec(p.cursor)&&hex(p.digest)&&p.schema===schemaVersion;
const headValid=(h,epoch)=>exact(h,['sequence','decisionDigest','proof','recordDigest'])&&dec(h.sequence)&&BigInt(h.sequence)<9223372036854775807n&&hex(h.decisionDigest)&&hex(h.recordDigest)&&proof(h.proof,epoch);
const operationShape={
 'layout-update':['operationId','scope','owner','expectedVersion','layout','digest','expiresAt'],
 'alert-mark-read':['operationId','scope','owner','expectedDigest','readAt','digest'],
 'layout-create':['operationId','scope','owner','expectedVersion','layout','digest','expiresAt'],
 'calendar-refresh':['operationId','scope','owner','expectedVersion','expectedDigest','snapshot','digest'],
 'cloud-warning-enable':['operationId','scope','owner','expectedDigest','category','enabled','at','digest']
};
function requestOf(value,lease){
 if(!exact(value,['type','operation','expectedHead','time'])||typeof value.type!=='string'||!Object.hasOwn(operationShape,value.type)||
 !headValid(value.expectedHead,lease.epoch)||!Number.isSafeInteger(value.time)||value.time<=0||value.time>253402300739999||
 !exact(value.operation,operationShape[value.type]))throw error('invalid_request');
 const op=value.operation;
 if(value.type==='layout-create'&&op.expectedVersion!==null)throw error('invalid_request');
 if(value.type==='calendar-refresh'&&(!dec(op.expectedVersion)||!hex(op.expectedDigest)||BigInt(op.expectedVersion)>=BigInt(value.time)||op.snapshot?.at!==value.time))throw error('invalid_request');
 if(value.type==='cloud-warning-enable'&&(!hex(op.expectedDigest)||!['quota','provider','sync','routing','backup'].includes(op.category)||op.enabled!==true||op.at!==value.time))throw error('invalid_request');
 if(!uuid(op.operationId)||![op.scope,op.owner,op.digest].every(hex))throw error('invalid_request');
 const raw=JSON.stringify(value);if(Buffer.byteLength(raw)>MAX)throw error('invalid_request');
 return JSON.parse(raw);
}
function matchesReply(value,request,field,expected){
 return exact(value,[...Object.keys(request),field])&&value[field]===expected&&Object.keys(request).every(k=>eq(value[k],request[k]));
}
function decisionOf(input,request,lease){
 if(!exact(input,['version','type','bindingDigest','logicalSequence','previousDecisionDigest','operation','nativeCursor','proof','effect','data','applicationAck','authorityGranted','productionEligible','decisionDigest'])||
 input.version!==1||input.type!==request.type||!hex(input.bindingDigest)||!hex(input.decisionDigest)||!eq(input.operation,request.operation)||
 input.logicalSequence!==String(BigInt(request.expectedHead.sequence)+1n)||input.previousDecisionDigest!==request.expectedHead.decisionDigest||
 !exact(input.nativeCursor,['model','before','after'])||input.nativeCursor.model!==models[request.type].model||
 input.nativeCursor.before!==request.expectedHead.proof.cursor||!dec(input.nativeCursor.after)||
 BigInt(input.nativeCursor.after)!==BigInt(input.nativeCursor.before)+models[request.type].delta||
 !proof(input.proof,lease.epoch)||input.proof.cursor!==input.nativeCursor.after||
 !exact(input.effect,['before','after','receipt','result'])||!exact(input.effect.receipt,['name','data'])||
 input.effect.receipt.name!==(request.type==='layout-update'?'layout-receipt:':request.type==='layout-create'?'layout-create-fixture:':request.type==='calendar-refresh'?'calendar-refresh-fixture:':request.type==='cloud-warning-enable'?'cloud-warning-enable-fixture:':'alert-read-fixture:')+request.operation.operationId||
 typeof input.effect.receipt.data!=='string'||!input.data||input.data.digest!==input.proof.digest||
 input.applicationAck!==false||input.authorityGranted!==false||input.productionEligible!==false)throw error('journal_conflict');
 const raw=JSON.stringify(input);if(Buffer.byteLength(raw)>MAX)throw error('journal_conflict');
 const decision=JSON.parse(raw),{decisionDigest,...body}=decision;
 if(sha(JSON.stringify(body))!==decisionDigest)throw error('journal_conflict');
 // Independent journal verification callback must rederive and authenticate
 // the whole canonical effect/history; these checks alone are not authority.
 return decision;
}
// This constructor is intentionally unusable in production mode. Only when
// the actual control evidence, persistent journal, real authorization,
// durable reservation and native writer/receipt verification exist may a
// separately reviewed hosted factory be introduced.
function createJournalOrchestrator({mode,qualify,admit,readDecision,appendDecision,confirmDecision,readReceipt,confirmReceipt,readReservation,reserve,confirmReservation,materialize,nativeAttempt=null,timeoutMs=8000}={}){
 const functions=[qualify,admit,readDecision,appendDecision,confirmDecision,readReceipt,confirmReceipt,readReservation,reserve,confirmReservation,materialize];
 if(mode!=='staged'||functions.some(f=>typeof f!=='function')||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw error('journal_unqualified');
 // Distinct contract binds every new reservation to native-token fencing;
 // legacy claims cannot be reopened by opting in later.
 if(nativeAttempt!==null&&(!exact(nativeAttempt,['contract','read','confirm','rotate','materialize'])||
    nativeAttempt.contract!=='native-attempt-fenced-fixture-v1'||['read','confirm','rotate','materialize'].some(k=>typeof nativeAttempt[k]!=='function')))throw error('journal_unqualified');
 const attempts=nativeAttempt===null?null:Object.freeze({...nativeAttempt});
 // The actual serialization gate is supplied by the named dispatcher;
 // direct concurrent calls refuse rather than race a shared staged adapter.
 let active=false;
 async function execute(initial,input,context,select){
  if(active)return state('busy');
  if(!validLease(initial)||!context||typeof context!=='object'||typeof select!=='function')return state('unavailable_unqualified');
  let request;try{request=requestOf(input,initial);}catch{return state('invalid_request');}
  // Native retry fencing is separately qualified per exact fixture model.
  // Do not inherit the broader one-shot typed journal allowlist.
  if(attempts&&!['alert-mark-read','calendar-refresh','layout-update','layout-create','cloud-warning-enable'].includes(request.type))return state('invalid_request');
  active=true;
  const lease=Object.freeze({...initial}),attemptId=randomUUID(),started=performance.now(),ctl=new AbortController();let timer,uncertain=false;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(error('deadline'));},timeoutMs);});
  async function bounded(fn){
   if(performance.now()-started>=timeoutMs)throw error('deadline');
   const child=new AbortController(),begin=performance.now(),cap=Math.max(10,Math.floor(timeoutMs/10));let alarm;
   const abort=()=>child.abort();ctl.signal.addEventListener('abort',abort,{once:true});
   const lim=new Promise((_,reject)=>{alarm=setTimeout(()=>{child.abort();reject(error('deadline'));},cap);});
   try{const out=await Promise.race([Promise.resolve().then(()=>fn({signal:child.signal})),deadline,lim]);if(performance.now()-started>=timeoutMs||performance.now()-begin>=cap)throw error('deadline');return out;}
   finally{clearTimeout(alarm);ctl.signal.removeEventListener('abort',abort);child.abort();}
  }
  async function stillCurrent(){
   const now=await bounded(()=>select());
   if(!validLease(now)||!eq(now,lease))throw error('authority_changed');
  }
  try{
   await stillCurrent();
   const qualified=await bounded(ctx=>qualify({...lease},ctx));
   if(!exact(qualified,['mode','provider','epoch','qualificationId','eligible'])||qualified.mode!=='staged'||qualified.provider!==lease.provider||
      qualified.epoch!==lease.epoch||!hex(qualified.qualificationId)||qualified.eligible!==false)return state('unavailable_unqualified');
   const binding={mode:'staged',provider:lease.provider,epoch:lease.epoch,qualificationId:qualified.qualificationId,
    type:request.type,scope:request.operation.scope,owner:request.operation.owner,operationId:request.operation.operationId,
    operationDigest:request.operation.digest,requestDigest:sha(JSON.stringify(request)),predecessor:request.expectedHead.recordDigest,...(attempts?{nativeAttemptContract:attempts.contract}:{})};
   // Authorization context remains private to the trusted admission callback;
   // never persist or pass it to the journal/transport. Callers must supply
   // real authenticated session checks in a future hosted implementation.
   async function admitted(phase){
    await stillCurrent();
    if(!eq(await bounded(ctx=>qualify({...lease},ctx)),qualified))throw error('qualification_changed');
    const req={binding:copy(binding),phase};
    const a=await bounded(ctx=>admit(copy(req),context,ctx));
    if(!matchesReply(a,req,'allowed',true))throw error('admission_unconfirmed');
    await stillCurrent();
   }
   await admitted('read');
   async function decisionRead(){
    const v=await bounded(ctx=>readDecision(copy(binding),ctx));
    if(!exact(v,['binding','state','decision'])||!eq(v.binding,binding)||!['absent_verified','accepted','conflict','unknown'].includes(v.state))throw error('journal_unconfirmed');
    if(v.state==='accepted'){
     const decision=decisionOf(v.decision,request,lease);
     const proofReq={binding:copy(binding),state:'accepted',decisionDigest:decision.decisionDigest};
     // Callback must independently verify exact durable acceptance, complete
     // recoverable typed history and decision digest, not just CAS reply.
     const verified=await bounded(ctx=>confirmDecision(copy(proofReq),ctx));
     if(!matchesReply(verified,proofReq,'verified',true))throw error('journal_unconfirmed');
     return {state:v.state,decision};
    }
    if(v.decision!==null)throw error('journal_conflict');
    if(v.state==='absent_verified'){
     const req={binding:copy(binding),state:'absent_verified',decisionDigest:null};
     if(!matchesReply(await bounded(ctx=>confirmDecision(copy(req),ctx)),req,'verified',true))throw error('journal_unconfirmed');
    }
    return {state:v.state,decision:null};
   }
   let decision=await decisionRead();
   if(decision.state==='conflict')return state('requires_conflict_resolution');
   if(decision.state==='unknown')return state('pending_confirmation');
   if(decision.state==='absent_verified'){
    await admitted('journal_append');
    // A journal append is a durable idempotent accepted-decision operation
    // in its own qualified store, never an application mutation. Ignore its
    // transport response; exact independent readback is required.
    uncertain=true;
    try{await bounded(ctx=>appendDecision(copy(binding),copy(request),ctx));}catch{}
    decision=await decisionRead();
    if(decision.state==='conflict')return state('requires_conflict_resolution');
    if(decision.state!=='accepted')return state('pending_confirmation');
   }
   const d=decision.decision,claimBinding={...binding,decisionDigest:d.decisionDigest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),nativeCursor:d.proof.cursor,nativeDigest:d.proof.digest};
   uncertain=true; // accepted journal decision may exist without application commit
   async function receiptRead(){
    const v=await bounded(ctx=>readReceipt(copy(claimBinding),ctx));
    if(!exact(v,['binding','state','nativeProof'])||!eq(v.binding,claimBinding)||!['absent_verified','committed','committed_historical','conflict','unknown'].includes(v.state))throw error('receipt_unconfirmed');
    if(['committed','committed_historical'].includes(v.state)){
     const p=v.nativeProof,historical=v.state==='committed_historical';
     const fields=['provider','epoch','decisionDigest','receiptDigest','cursor','digest','reservationId'];
     if(!exact(p,historical?[...fields,'currentHead']:fields)||
       p.provider!==lease.provider||p.epoch!==lease.epoch||p.decisionDigest!==d.decisionDigest||p.receiptDigest!==claimBinding.receiptDigest||
       p.cursor!==d.proof.cursor||p.digest!==d.proof.digest||!uuid(p.reservationId)||
       (historical&&(!headValid(p.currentHead,lease.epoch)||BigInt(p.currentHead.sequence)<=BigInt(d.logicalSequence)||
        BigInt(p.currentHead.proof.cursor)<=BigInt(d.proof.cursor)||p.currentHead.decisionDigest===d.decisionDigest)))throw error('receipt_conflict');
     // For a historical receipt an independent verifier MUST authenticate the
     // complete accepted prefix through currentHead, confirm that current
     // native inventory/cursor/guard matches that exact head and that the
     // original immutable receipt is retained unchanged. A later cursor or
     // an echo of the request is insufficient. Keep the old operation proof
     // distinct from currentHead so neither can be used as a write grant.
     const req={binding:copy(claimBinding),state:v.state,nativeProof:copy(p)};
     if(!matchesReply(await bounded(ctx=>confirmReceipt(copy(req),ctx)),req,'verified',true))throw error('receipt_unconfirmed');
     return {state:v.state,nativeProof:copy(p)};
    }
    if(v.nativeProof!==null)throw error('receipt_conflict');
    if(v.state==='absent_verified'){
     const req={binding:copy(claimBinding),state:'absent_verified',nativeProof:null};
     if(!matchesReply(await bounded(ctx=>confirmReceipt(copy(req),ctx)),req,'verified',true))throw error('receipt_unconfirmed');
    }
    return {state:v.state,nativeProof:null};
   }
   async function reservationRead(){
    const v=await bounded(ctx=>readReservation(copy(claimBinding),ctx));
    if(!exact(v,['binding','state','reservationId'])||!eq(v.binding,claimBinding)||!['unclaimed_verified','claimed','unknown','conflict'].includes(v.state)||
      (v.state==='claimed'?!uuid(v.reservationId):v.reservationId!==null))throw error('reservation_unconfirmed');
    if(['claimed','unclaimed_verified'].includes(v.state)){
     const req={binding:copy(claimBinding),state:v.state,reservationId:v.reservationId};
     if(!matchesReply(await bounded(ctx=>confirmReservation(copy(req),ctx)),req,'verified',true))throw error('reservation_unconfirmed');
    }
    return v;
   }
   async function attemptRead(stableId){
     const attemptBinding={binding:copy(claimBinding),reservationId:stableId};
     const v=await bounded(ctx=>attempts.read(copy(attemptBinding),copy(d),ctx));
     if(!exact(v,['binding','reservationId','state','attemptId'])||!eq(v.binding,claimBinding)||v.reservationId!==stableId||
        !['unclaimed_verified','claimed','committed','conflict','unknown'].includes(v.state)||
        (['claimed','committed'].includes(v.state)?!uuid(v.attemptId):v.attemptId!==null))throw error('attempt_unconfirmed');
     if(['unclaimed_verified','claimed','committed'].includes(v.state)&&
        !matchesReply(await bounded(ctx=>attempts.confirm(copy(v),copy(d),ctx)),v,'verified',true))throw error('attempt_unconfirmed');
     return v;
   }
   async function terminal(receipt){
    if(receipt.state==='conflict')return state('requires_conflict_resolution');
    if(!['committed','committed_historical'].includes(receipt.state))return state('pending_confirmation');
    // A receipt and exact accepted durable reservation must agree. Native
    // receipt readback alone never establishes journal ownership.
    const r=await reservationRead();
    if(r.state!=='claimed'||r.reservationId!==receipt.nativeProof.reservationId)return state('pending_confirmation');
    const native=attempts?await attemptRead(r.reservationId):null; if(attempts&&native.state!=='committed')return state('pending_confirmation');
    await admitted('deliver');
    const again=await decisionRead();if(again.state!=='accepted'||!eq(again.decision,d))return state('pending_confirmation');
    const final=await receiptRead();if(final.state!==receipt.state||!eq(final.nativeProof,receipt.nativeProof))return state('pending_confirmation');
    const finalReservation=await reservationRead();if(finalReservation.state!=='claimed'||finalReservation.reservationId!==receipt.nativeProof.reservationId)return state('pending_confirmation');
    if(attempts&&!eq(await attemptRead(finalReservation.reservationId),native))return state('pending_confirmation');
    await admitted('deliver');
    return state('committed_fixture_verified',{operationId:binding.operationId,decisionDigest:d.decisionDigest,nativeCursor:d.proof.cursor});
   }
   let receipt=await receiptRead();
   if(receipt.state!=='absent_verified')return await terminal(receipt);
   let reservation=await reservationRead();
   if(reservation.state==='conflict')return state('requires_conflict_resolution');
   if(reservation.state==='unclaimed_verified'){
    await admitted('native_reserve');
    try{await bounded(ctx=>reserve(copy(claimBinding),attemptId,ctx));}catch{}
    reservation=await reservationRead();
    if(reservation.state!=='claimed'||reservation.reservationId!==attemptId)return state('pending_confirmation');
   }else if(!attempts||reservation.state!=='claimed')return state('pending_confirmation');
   if(attempts){
    const stableId=reservation.reservationId;
    const attemptBinding={binding:copy(claimBinding),reservationId:stableId};
    let native=await attemptRead(stableId);
    if(native.state==='conflict')return state('requires_conflict_resolution');
    if(native.state==='committed')return await terminal(await receiptRead());
    if(!['unclaimed_verified','claimed'].includes(native.state))return state('pending_confirmation');
    await admitted('native_rotate');
    const exactDecision=await decisionRead();if(exactDecision.state!=='accepted'||!eq(exactDecision.decision,d))return state('pending_confirmation');
    const exactReceipt=await receiptRead();if(exactReceipt.state!=='absent_verified')return await terminal(exactReceipt);
    const exactReservation=await reservationRead();if(exactReservation.state!=='claimed'||exactReservation.reservationId!==stableId)return state('pending_confirmation');
    await admitted('native_rotate');
    // Native implementation must CAS previous token under writer guard and exact base,
    // check receipt absence; transport ACK ignored.
    try{await bounded(ctx=>attempts.rotate(copy(attemptBinding),copy(d),native.attemptId,attemptId,ctx));}catch{}
    native=await attemptRead(stableId);
    if(native.state==='committed')return await terminal(await receiptRead());
    if(native.state!=='claimed'||native.attemptId!==attemptId)return state('pending_confirmation');
    await admitted('native_dispatch');
    const finalDecision=await decisionRead();if(finalDecision.state!=='accepted'||!eq(finalDecision.decision,d))return state('pending_confirmation');
    receipt=await receiptRead();if(receipt.state!=='absent_verified')return await terminal(receipt);
    const confirmed=await reservationRead();if(confirmed.state!=='claimed'||confirmed.reservationId!==stableId)return state('pending_confirmation');
    const lastAttempt=await attemptRead(stableId);if(lastAttempt.state!=='claimed'||lastAttempt.attemptId!==attemptId)return state('pending_confirmation');
    await admitted('native_dispatch');
    // Materializer MUST verify native token under same lock as effect and receipt.
    try{await bounded(ctx=>attempts.materialize(copy(attemptBinding),copy(d),attemptId,ctx));}catch{}
    return await terminal(await receiptRead());
   }
   // Default contract does not reclaim preexisting reservations.
   await admitted('native_dispatch');
   const finalDecision=await decisionRead();if(finalDecision.state!=='accepted'||!eq(finalDecision.decision,d))return state('pending_confirmation');
   receipt=await receiptRead();if(receipt.state!=='absent_verified')return await terminal(receipt);
   const confirmed=await reservationRead();if(confirmed.state!=='claimed'||confirmed.reservationId!==attemptId)return state('pending_confirmation');
   await admitted('native_dispatch');
   // The actual materializer must hold exact native guard, expected base
   // digest/cursor and atomically insert the receipt with the named mutation.
   // This orchestration cannot establish a native lock or atomic proof+CAS.
   // No retry/fallback after dispatch; timeout does not cancel native work.
   try{await bounded(ctx=>materialize(copy(claimBinding),copy(d),attemptId,ctx));}catch{}
   return await terminal(await receiptRead());
  }catch(e){return state(['journal_conflict','receipt_conflict'].includes(e.code)?'requires_conflict_resolution':uncertain?'pending_confirmation':e.code||'unavailable');}
  finally{clearTimeout(timer);ctl.abort();active=false;}
 }
 const instance=Object.freeze({execute,productionEligible:false});instances.add(instance);return instance;
}
const isJournalOrchestrator=value=>instances.has(value);
module.exports={createJournalOrchestrator,isJournalOrchestrator,supported};


