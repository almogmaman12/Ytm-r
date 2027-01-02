'use strict';
const nativeCoverage=require('./cloud-native-coverage-fixture');
// Test-only ledger for successful local named invocations. It does not certify
// hosts, authorize operations, enable replay, or change the application API.
const assert=require('node:assert/strict');
const {AsyncLocalStorage}=require('node:async_hooks');
const exactGroups=Object.freeze({
  appCore:Object.freeze(['importDevices','listDevices','lookupDevice','readLayoutLease','readShareSnapshot','recordShareAccess','renameDevice','revokeDevice','revokeShare','saveLayoutIfCurrent','saveShareSnapshotIfCurrent','setDeviceAccess','setDeviceProfile']),
  shareLifecycle:Object.freeze(['confirmShareAccess','createShare','failShareSync','heartbeatShare','listShares','readShare','readShareByHash','readShareForSync','readShareSnapshot','reconfigureShare','revokeShare','rotateShare','saveShareSnapshotIfCurrent']),
  batches:Object.freeze(['clearListening','exportListening','flushOps','flushSystem','getListeningSettings','getOpsPreferences','listeningStats','pruneListening','pruneOps','pruneSystem','setListeningSettings','setOpsPreferences','startRelay','upsertListening']),
  operations:Object.freeze(['appendActivity','deleteCalendar','deleteCompanionBackup','flushOps','flushSystem','getCompanionBackup','insertDevice','listListeningSettings','loadCalendar','loadLayout','loadNotificationKey','loadPreferences','loadSubscriptions','measureTableStorage','pruneActivity','putCompanionBackup','readActivity','readConnections','readEvents','readHostCalendarSnapshots','readHostDevices','readHostPushSubscriptions','readLatency','readOpsBreakdown','readRelaySession','readRelaySessions','readUsageTotals','recordNotifications','saveCalendar','saveLayout','savePreferences','setListeningSettings','startRelay','subscribe','unsubscribe'])
});
// Test-only optional cost trace at the real named adapter batch boundary.
// Bytes are exact UTF-8 serialized logical [{sql,params},...] JSON, not
// network transfer, provider row/storage usage or a future worst-case bound.
// No SQL, parameters, result data or credentials leave the fixture.
const costTracePrefix='YTMR_LOCAL_NAMED_COST_V1 ';
const dialects=Object.freeze({postgres:'postgres',Neon:'postgres',Supabase:'postgres',d1:'d1','Cloudflare D1':'d1',turso:'turso',Turso:'turso'});
const nativeContext=new AsyncLocalStorage();
function noteFixtureNativeBatch(executionKind){
  const r=nativeContext.getStore();if(!r)return;
  assert.equal(r.closed,false);assert.equal(r.executionKind,executionKind);r.fixtureNativeBatchCalls++;
}
const executionKinds=new Set(['local_postgres_transaction','local_sqlite_transaction','local_mock_d1_primary_batch','local_mock_turso_hrana_pipeline']);
function createOperationTrace(provider,group,run,executionKind,{enabled=process.env.YTMR_LOCAL_NAMED_COST_TRACE==='1',emit=line=>console.log(line)}={}){
  assert(Object.hasOwn(dialects,provider)&&Object.hasOwn(exactGroups,group)&&typeof run==='function'&&executionKinds.has(executionKind));
  if(!enabled)return Object.freeze({run,invoke:(_name,fn,_args)=>fn(),verify:()=>{}});
  const records=new Map();
  const empty=()=>({invocations:0,zeroBatchInvocations:0,atomicBatches:0,completedBatches:0,rejectedBatches:0,fixtureNativeBatchCalls:0,statements:0,logicalBytes:0,namedArgsLogicalBytes:0,unserializableArgsInvocations:0,
    maxAtomicBatchesPerInvocation:0,maxFixtureNativeBatchCallsPerInvocation:0,maxStatementsPerInvocation:0,maxLogicalBytesPerInvocation:0,maxNamedArgsLogicalBytesPerInvocation:0,maxD1InvokeEnvelopeLowerBoundBytes:0,maxStatementsPerBatch:0,maxLogicalBytesPerBatch:0});
  const checked=(batch)=>{
    assert(Array.isArray(batch)&&batch.length>0);
    for(const item of batch)assert(item&&typeof item.sql==='string'&&Array.isArray(item.params));
    return Buffer.byteLength(JSON.stringify(batch),'utf8');
  };
  async function tracedRun(batch,...rest){
    const r=nativeContext.getStore();
    if(!r)return run(batch,...rest); // setup or independent readback, not named-call cost
    assert.equal(r.closed,false,'late named operation batch');
    const bytes=checked(batch);r.atomicBatches++;r.statements+=batch.length;r.logicalBytes+=bytes;
    r.maxStatementsPerBatch=Math.max(r.maxStatementsPerBatch,batch.length);r.maxLogicalBytesPerBatch=Math.max(r.maxLogicalBytesPerBatch,bytes);
    try{const result=await run(batch,...rest);r.completedBatches++;return result;}catch(e){r.rejectedBatches++;throw e;}
  }
  const add=(name,outcome,r)=>{
    const entry=records.get(name)||{returned:empty(),rejected:empty()};records.set(name,entry);const sum=entry[outcome];
    sum.invocations++;if(!r.atomicBatches)sum.zeroBatchInvocations++;
    for(const key of ['atomicBatches','completedBatches','rejectedBatches','fixtureNativeBatchCalls','statements','logicalBytes','namedArgsLogicalBytes','unserializableArgsInvocations'])sum[key]+=r[key];
    for(const [key,value] of Object.entries({maxAtomicBatchesPerInvocation:r.atomicBatches,maxFixtureNativeBatchCallsPerInvocation:r.fixtureNativeBatchCalls,maxStatementsPerInvocation:r.statements,maxLogicalBytesPerInvocation:r.logicalBytes,maxNamedArgsLogicalBytesPerInvocation:r.namedArgsLogicalBytes,maxD1InvokeEnvelopeLowerBoundBytes:r.maxD1InvokeEnvelopeLowerBoundBytes,
      maxStatementsPerBatch:r.maxStatementsPerBatch,maxLogicalBytesPerBatch:r.maxLogicalBytesPerBatch}))sum[key]=Math.max(sum[key],value);
  };
  async function invoke(name,fn,args){
    assert(exactGroups[group].includes(name));const r={closed:false,executionKind,...empty()};
    // The actual named D1 Worker request also contains its exact claim,
    // scope and other protocol data. This measures only the serialization
    // of known public protocol fields + synthetic args as a LOWER bound.
    try{r.namedArgsLogicalBytes=Buffer.byteLength(JSON.stringify(args),'utf8');
      r.maxD1InvokeEnvelopeLowerBoundBytes=Buffer.byteLength(JSON.stringify({version:1,op:'invoke',name,args}),'utf8');}
    catch{r.unserializableArgsInvocations=1;r.namedArgsLogicalBytes=0;r.maxD1InvokeEnvelopeLowerBoundBytes=0;}
    return nativeContext.run(r,async()=>{let outcome='rejected';try{const result=await fn();outcome='returned';return result;}
      finally{r.closed=true;add(name,outcome,r);}});
  }
  function verify(){
    const entries=Object.fromEntries([...records.entries()].sort(([a],[b])=>a.localeCompare(b)));
    assert.deepEqual(Object.keys(entries).sort(),[...exactGroups[group]].sort());
    assert(Object.values(entries).every(r=>r.returned.invocations>0));
    emit(costTracePrefix+JSON.stringify({quality:'local_fixture_logical_batch_measurement_only',provider,dialect:dialects[provider],group,executionKind,operations:entries}));
  }
  return Object.freeze({run:tracedRun,invoke,verify});
}
function trackSuccessful(api,group,trace=null){
  assert(Object.hasOwn(exactGroups,group));
  const expected=exactGroups[group],seen=new Set(),wrapped=Object.create(null);
  for(const method of expected)assert.equal(typeof api[method],'function',method);
  for(const [method,fn] of Object.entries(api)){
    wrapped[method]=async(...args)=>{
      const call=()=>trace?trace.invoke(method,()=>fn(...args),args):fn(...args);
      const result=await (nativeCoverage.enabled?nativeCoverage.context.run(method,call):call());seen.add(method);return result;
    };
  }
  return Object.freeze({api:Object.freeze(wrapped),verify(){assert.deepEqual([...seen].sort(),[...expected].sort(),group+' successful named operation coverage');trace?.verify();}});
}
module.exports={exactGroups,trackSuccessful,createOperationTrace,noteFixtureNativeBatch,costTracePrefix};
