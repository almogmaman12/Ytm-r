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
function createNativeNamedJournal({serialize,select,providers,authorize,openLog}){
 if(![serialize,select,authorize,openLog].every(fn=>typeof fn==='function'))throw fail();
 async function invoke(name,args,{scope,operationIds}={}){
  if(!methods.includes(name)||!Array.isArray(args)||typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))throw fail();
  const ids=Array.isArray(operationIds)?[...operationIds]:[];
  let index=0;
  const dispatcher=createNamedDispatch({serialize,select,dispatch:async(current,batch,method)=>{
   const lease=Object.freeze({...await select()});
   if(lease.provider!==current.provider||lease.epoch!==current.epoch||name!==method)throw fail();
   const db=providers[lease.provider],ordinal=index++,operationId=ids[ordinal];
   const check=async()=>{
    if(await authorize({lease,scope,name,ordinal,operationId})!==true)throw fail();
   };
   await check();
   if(reads.has(name)){
    const rows=await db.read(lease,batch);
    await check();
    return rows;
   }
   if(!operationId)throw fail();
   const statementDigest=createHash('sha256').update(JSON.stringify(batch.map(s=>s.sql))).digest('hex');
   const describe=baseRevision=>({name,ordinal,baseRevision,statementDigest,parameters:batch.map(s=>[...s.params])});
   const log=await openLog({lease,scope,operationId,namedBatch:describe(lease.revision)});
   if(!isNativeDoWriteLog(log)||log.authorityNamespace!==lease.namespace)throw fail();
   const slot=log.slot,b=slot.binding;
   if(slot.operation.type!=='named-batch'||b.scope!==scope||b.operationId!==operationId||
      b.ownerProvider!==lease.provider||b.ownerEpoch!==lease.epoch||b.ownerResourceDigest!==lease.resourceDigest)throw fail();
   const original=slot.operation.batch;
   if(JSON.stringify(original)!==JSON.stringify(describe(original.baseRevision)))throw fail();
   const next=String(BigInt(original.baseRevision)+1n);
   if(![original.baseRevision,next].includes(lease.revision))throw fail();
   await check();
   const state=await log.admit();
   const receipt=slot.batchReceipt(state.intentHead);
   let rows;
   if(lease.revision===original.baseRevision){
    if(state.state!=='intent'||await db.readReceipt(lease,receipt.handle)!==null)throw fail();
    await check();
    if(!slot.current())throw fail();
    rows=await db.apply(lease,batch,receipt);
   }
   // Lost RETURNING rows cannot be reconstructed from a commit receipt.
   // Drain the slot, but withhold an ambiguous application response.
   const actual=await db.readReceipt({...lease,revision:next},receipt.handle);
   if(!actual||Object.keys(receipt).some(k=>actual[k]!==receipt[k]))throw fail();
   if(state.state==='intent')await log.finalize(state.admission,receipt);
   else if(state.state!=='result')throw fail();
   await check();
   if(!rows||!slot.current())throw fail();
   return rows;
  }});
  return dispatcher.invoke(name,structuredClone(args));
 }
 // Resolve credentials inside each service operation. Background jobs
 // cannot inherit a previous caller's scope or fall through to raw queries.
 function bindServices({requestContext,verifyExistingSchema,pcCode,calendarSecure,
                        leases,now,isOnline,onAlert,onRawQuery}){
  if(typeof requestContext!=='function')throw fail();
  const operations=Object.freeze(Object.fromEntries(methods.map(name=>[name,async(...args)=>{
   const input=structuredClone(args);
   const context=await requestContext(name,structuredClone(input));
   if(!context)throw fail();
   return invoke(name,input,context);
  }])));
  return require('./cloud-service-binding').createPortableServices({operations,
   verifyExistingSchema,pcCode,calendarSecure,leases,now,isOnline,onAlert,onRawQuery});
 }
 return Object.freeze({invoke,bindServices,productionEligible:false,authorityGranted:false,applicationAck:false});
}
module.exports={createNativeNamedJournal,mutations};
