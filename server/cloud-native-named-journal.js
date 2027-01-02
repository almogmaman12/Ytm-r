'use strict';
// Only locally compiled statements are executable. The caller supplies
// authenticated scope and stable per-batch UUIDs even after a lost response.
const {createHash}=require('node:crypto');
const {createNamedDispatch,methods}=require('./cloud-named-dispatch');
const {isNativeDoWriteLog}=require('./cloud-native-do-write-log');
const reads=new Set([
 'getCompanionBackup','getListeningSettings','getOpsPreferences','listDevices',
 'listListeningSettings','listShares','listeningStats','loadLayout','loadPreferences',
 'lookupDevice','exportListening','measureTableStorage','readActivity','readConnections',
 'readEvents','readHostCalendarSnapshots','readHostDevices','readHostPushSubscriptions',
 'readLatency','readOpsBreakdown','readRelaySession','readRelaySessions','readShare',
 'readShareByHash','readShareForSync','readShareSnapshot','readUsageTotals'
]);
const mutations=Object.freeze(methods.filter(name=>!reads.has(name)));
const fail=()=>Error('Named journal outcome unconfirmed');
function createNativeNamedJournal({serialize,select,providers,authorize,openLog,retention,onRetained=null,now=Date.now,ownerLayoutWrite=null,ownerPreferenceWrite=null,requestIdentity=null}){
 if(![serialize,select,authorize,openLog,now].every(fn=>typeof fn==='function'))throw fail();
 const layoutContract=require('./cloud-native-independent-layout-cas');
 const preferenceContract=require('./cloud-native-independent-preference-core');
 if(ownerPreferenceWrite!==null&&(!preferenceContract.isIndependentPreferenceBaseVerifier(ownerPreferenceWrite)||!require('./cloud-native-request-identity').isDurableRequestIdentity(requestIdentity)))throw fail();
 if(ownerLayoutWrite!==null&&!layoutContract.isIndependentLayoutBaseVerifier(ownerLayoutWrite))throw fail();
 async function invoke(name,args,context={}){
  const {scope,operationIds}=context;
  if(!methods.includes(name)||!Array.isArray(args)||typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))throw fail();
  const input=structuredClone(args);
  // Do not let JavaScript's ignored extra arguments or default parameters
  // downgrade a typed effect into the ordinary named mutation branch.
  if(name==='savePreferences'&&!(input.length===1||input.length===2||input.length===3&&input[1]===false&&input[2]!==undefined)||
     name==='saveLayoutIfCurrent'&&!(input.length===3||input.length===4&&input[3]!==undefined))throw fail();
  const typedLayout=name==='saveLayoutIfCurrent'&&input.length===4?layoutContract.checkNamedLayoutEffect(...input):null;
  const typedPreference=name==='savePreferences'&&input.length===3?preferenceContract.checkNamedPreferenceEffect(...input):null;
  const ids=Array.isArray(operationIds)?[...operationIds]:[];
  let index=0;
  const dispatcher=createNamedDispatch({serialize:fn=>serialize(fn,name),select,atomicShare:true,dispatch:async(current,batch,method)=>{
   const lease=Object.freeze({...await select()});
   if(lease.provider!==current.provider||lease.epoch!==current.epoch||name!==method)throw fail();
   const db=providers[lease.provider],ordinal=index++,operationId=ids[ordinal];
   const check=async(expected=lease)=>{
    if(await authorize({lease:expected,scope,name,ordinal,operationId,args:structuredClone(input)})!==true)throw fail();
   };
   await check();
   if(reads.has(name)){
    if(lease.recoveryOnly)throw fail();
    const rows=await db.read(lease,batch);
    await check();
    return rows;
   }
   if(!operationId||!require('./cloud-native-journal-recovery').isRecoveryRetention(retention))throw fail();
   if(typedPreference&&(!ownerPreferenceWrite||scope!==input[0].scope||
    !require('./cloud-native-request-identity').isPreparedEffectContext(context,{scope,requestId:typedPreference.intent.operationId,name,args:input,identity:requestIdentity})||
    ownerPreferenceWrite.verifyRetained(scope,input[2].intent,input[2].base,input[2].baseProof)!==true))throw fail();
   if(typedLayout&&(!ownerLayoutWrite||scope!==input[0]||ownerLayoutWrite.verifyRetained(scope,input[3].intent,input[3].base,input[3].baseProof)!==true))throw fail();
   // Neither current journal transport proves an independently enforced
   // remote *admission* deadline at the atomic insert. In particular DO
   // validates grant expiry against a sampled transaction-start time and
   // SQL voters have no grant deadline. Local freshness cannot fix that.
   // Reject original-revision admission before even resolving/opening a slot,
   // even with a fresh signed base. Only the exact already terminal next
   // revision may be inspected, with no admit/finalize/native application.
   if(typedLayout){
    const baseRevision=typedLayout.base.pin.revision;
    if(lease.revision!==String(BigInt(baseRevision)+1n))throw fail();
   }
   if(typedPreference){const p=typedPreference.base.pin;if(p.provider!==lease.provider||p.namespace!==lease.namespace||p.resourceDigest!==lease.resourceDigest||p.epoch!==lease.epoch||![p.revision,String(BigInt(p.revision)+1n)].includes(lease.revision))throw fail();}
   const statementDigest=createHash('sha256').update(JSON.stringify(batch.map(s=>s.sql))).digest('hex');
   const describe=baseRevision=>({name,ordinal,baseRevision,statementDigest,parameters:batch.map(s=>[...s.params])});
   const log=await openLog({lease,scope,operationId,namedBatch:describe(lease.revision),...((typedLayout||typedPreference)?{expectedBase:(typedLayout||typedPreference).base.pin}:{})});
   if(!(isNativeDoWriteLog(log)||require('./cloud-native-quorum-log').isQuorumLog(log))||log.authorityNamespace!==lease.namespace)throw fail();
   const slot=log.slot,b=slot.binding;
   if(slot.operation.type!=='named-batch'||b.scope!==scope||b.operationId!==operationId||
      b.ownerProvider!==lease.provider||b.ownerEpoch!==lease.epoch||b.ownerResourceDigest!==lease.resourceDigest)throw fail();
   const original=slot.operation.batch;
   if(JSON.stringify(original)!==JSON.stringify(describe(original.baseRevision)))throw fail();
   if(typedLayout||typedPreference){
    const typed=typedLayout||typedPreference,p=typed.base.pin;
    if(p.provider!==lease.provider||p.namespace!==lease.namespace||p.resourceDigest!==lease.resourceDigest||p.epoch!==lease.epoch||
     p.revision!==original.baseRevision||typed.base.acceptedAt!==b.acceptedAt||p.generation!==b.generation||p.authorityDigest!==b.authorityDigest||
     p.index!==slot.floor.index||p.headDigest!==slot.floor.headDigest)throw fail();
   }
   const next=String(BigInt(original.baseRevision)+1n);
   if(lease.recoveryOnly?lease.revision!==next:![original.baseRevision,next].includes(lease.revision))throw fail();
   await check();
   if(lease.recoveryOnly){
    const prior=await db.readReceipt(lease,slot.opaqueBinding.operationHandle);
    if(!prior||prior.revision!==next)throw fail();
    await check();
   }
   // Keep the admission boundary explicit: a typed layout cannot invoke
   // admit even if an awaited log resolution or authorization crossed the
   // fixed lease, or if a caller supplies a forged/long-lived grant.
   if(typedLayout&&lease.revision!==next)throw fail();
   const terminalOnly=!!typedLayout||!!typedPreference&&lease.revision===next;
   const state=terminalOnly?await log.confirmResult():await log.admit();
   if(terminalOnly&&state.state!=='result')throw fail();
   const receipt=slot.batchReceipt(state.intentHead);
   let rows;
   if(lease.revision===original.baseRevision){
    if(state.state!=='intent'||await db.readReceipt(lease,receipt.handle)!==null)throw fail();
    await check();
    if(!slot.current())throw fail();
    rows=await db.apply(lease,batch,receipt);
   }
   // Only a previously retained authenticated reply can recover a lost response.
   const committed=Object.freeze({...lease,revision:next});
   const actual=await db.readReceipt(committed,receipt.handle);
   if(!actual||Object.keys(receipt).some(k=>actual[k]!==receipt[k]))throw fail();
   const result=state.state==='intent'?await log.finalize(state.admission,receipt):state;
   if(result.state!=='result')throw fail();
   await check(committed);
   const retained=await retention({log,db,lease:committed,state:result,rows,...(terminalOnly?{readOnly:true}:{})});
   if(retained?.headDigest!==result.resultHead.headDigest||retained.revision!==next)throw fail();
   // Retention can span several remote calls. Recheck both the exact
   // pinned head and the native revision before releasing RETURNING rows.
   rows??=retained.rows;
   if(!slot.current())throw fail();
   const final=await log.confirmResult();
   if(final.state!=='result'||final.resultHead.headDigest!==retained.headDigest)throw fail();
   const confirmed=await db.readReceipt(committed,receipt.handle);
   if(!confirmed||Object.keys(receipt).some(k=>confirmed[k]!==receipt[k]))throw fail();
   if(onRetained!==null&&await onRetained(retained)!==true)throw fail();
   await check(committed);
   if(!slot.current())throw fail();
   // A crash before retaining RETURNING rows must not block the certified
   // journal head forever. The durable native receipt and verified post-image
   // prove commitment, not the original application response. Advance the
   // validated head, refuse to ACK this invocation, and never invent rows or
   // repeat its SQL. An independently qualified owner can continue afterwards.
   if(!rows)throw Object.assign(fail(),{code:'NATIVE_COMMITTED_REPLY_UNAVAILABLE'});
   return rows;
  }});
  return dispatcher.invoke(name,structuredClone(input));
 }
 // Resolve credentials inside each service operation. Background jobs
 // cannot inherit a previous caller's scope or fall through to raw queries.
 function bindServices({requestContext,settleContext=null,verifyExistingSchema,pcCode,calendarSecure,
                        leases,now,isOnline,onAlert,onRawQuery,ownerReadOptions=null,ownerReadAuthorized=()=>false,qualifiedLogicalStorageRead=null,ownerLayoutWrite:serviceLayoutWrite=ownerLayoutWrite,ownerPreferenceWrite:servicePreferenceWrite=ownerPreferenceWrite}){
  if(typeof requestContext!=='function'||settleContext!==null&&typeof settleContext!=='function')throw fail();
  if(serviceLayoutWrite!==ownerLayoutWrite||servicePreferenceWrite!==ownerPreferenceWrite)throw fail();
  let ownerReads=null;
  if(ownerReadOptions!==null){
   if(!ownerReadOptions||typeof ownerReadOptions!=='object'||Object.keys(ownerReadOptions).length!==2||typeof ownerReadOptions.shareSnapshotRead!=='boolean'||
    !Object.hasOwn(ownerReadOptions,'relaySessionPin')||typeof ownerReadAuthorized!=='function')throw fail();
   ownerReads=Object.freeze({shareSnapshotRead:ownerReadOptions.shareSnapshotRead,relaySessionPin:ownerReadOptions.relaySessionPin===null?null:
    require('./cloud-native-owner-read-predecessor').relayPin(ownerReadOptions.relaySessionPin)});
  }
  const operations=Object.freeze(Object.fromEntries(methods.map(name=>[name,async(...args)=>{
   const input=structuredClone(args);
   const context=await requestContext(name,structuredClone(input));
   if(!context)throw fail();
   let ok=false;
   try{
    if(name==='saveLayoutIfCurrent'&&input.length===4&&(!ownerLayoutWrite||context.scope!==input[0]||!context.operationIds?.length))throw fail();
    if(name==='readShareSnapshot'&&input.length===3&&(!ownerReads?.shareSnapshotRead||ownerReadAuthorized()!==true||context.scope!==input[0]))throw fail();
    if(name==='readRelaySession'&&ownerReads?.relaySessionPin&&(ownerReadAuthorized()!==true||context.scope!==ownerReads.relaySessionPin.roomScope||input.length!==1||input[0]!==ownerReads.relaySessionPin.boot))throw fail();
    const result=await invoke(name,input,context);ok=true;return result;
   }
   finally{if(settleContext!==null)await settleContext(context,ok);}
  }])));
  return require('./cloud-service-binding').createPortableServices({operations,
   verifyExistingSchema,pcCode,calendarSecure,leases,now,isOnline,onAlert,onRawQuery,ownerReadOptions:ownerReads,ownerLayoutWrite,ownerPreferenceWrite,qualifiedLogicalStorageRead});
 }
 return Object.freeze({invoke,bindServices,productionEligible:false,authorityGranted:false,applicationAck:false});
}
module.exports={createNativeNamedJournal,mutations};
