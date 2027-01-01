'use strict';
// Offline parser for opt-in synthetic-operation trace logs. No provider,
// data values or SQL content. The output is a local sample, not a quota plan.
const assert=require('node:assert/strict');
const {exactGroups,costTracePrefix}=require('./cloud-operation-coverage-fixture');
const {methods}=require('./cloud-named-dispatch');
const dialects=['postgres','d1','turso'],groups=Object.keys(exactGroups);
const totals=['invocations','zeroBatchInvocations','atomicBatches','completedBatches','rejectedBatches','fixtureNativeBatchCalls','statements','logicalBytes','namedArgsLogicalBytes','unserializableArgsInvocations'];
const maxima=['maxAtomicBatchesPerInvocation','maxFixtureNativeBatchCallsPerInvocation','maxStatementsPerInvocation','maxLogicalBytesPerInvocation','maxNamedArgsLogicalBytesPerInvocation','maxD1InvokeEnvelopeLowerBoundBytes','maxStatementsPerBatch','maxLogicalBytesPerBatch'];
const fields=[...totals,...maxima];
const fixed=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const count=v=>Number.isSafeInteger(v)&&v>=0;
const empty=()=>Object.fromEntries(fields.map(k=>[k,0]));
function add(target,source){
  for(const key of totals){target[key]+=source[key];assert(count(target[key]));}
  for(const key of maxima)target[key]=Math.max(target[key],source[key]);
}
function verifySample(v){
  assert(fixed(v,fields)&&fields.every(k=>count(v[k])));
  assert(v.zeroBatchInvocations<=v.invocations&&v.completedBatches+v.rejectedBatches===v.atomicBatches&&v.fixtureNativeBatchCalls<=v.atomicBatches&&
    v.maxFixtureNativeBatchCallsPerInvocation<=v.maxAtomicBatchesPerInvocation&&v.maxAtomicBatchesPerInvocation<=v.atomicBatches&&
    v.maxStatementsPerInvocation<=v.statements&&v.maxLogicalBytesPerInvocation<=v.logicalBytes&&v.unserializableArgsInvocations<=v.invocations&&
    v.maxNamedArgsLogicalBytesPerInvocation<=v.namedArgsLogicalBytes&&
    v.maxStatementsPerBatch<=v.maxStatementsPerInvocation&&v.maxLogicalBytesPerBatch<=v.maxLogicalBytesPerInvocation);
}
function summarizeLocalNamedCost(raw){
  assert(typeof raw==='string'&&Buffer.byteLength(raw)<=4*1024*1024);
  const records=raw.split(/\r?\n/).filter(line=>line.includes(costTracePrefix)).map(line=>JSON.parse(line.slice(line.indexOf(costTracePrefix)+costTracePrefix.length)));
  const expected=Object.fromEntries(dialects.map(d=>[d,Object.fromEntries(groups.map(g=>[g,d==='postgres'&&['batches','operations'].includes(g)?2:1]))]));
  const seen=Object.fromEntries(dialects.map(d=>[d,Object.fromEntries(groups.map(g=>[g,0]))]));
  const seenExecution=new Set();
  const providers=Object.fromEntries(dialects.map(d=>[d,{operations:Object.fromEntries([...methods].sort().map(name=>[name,{returned:empty(),rejected:empty(),executionKinds:new Set()}]))}]));
  assert.equal(methods.length,68);assert.deepEqual([...new Set(groups.flatMap(g=>exactGroups[g]))].sort(),[...methods].sort());
  for(const record of records){
    assert(fixed(record,['quality','provider','dialect','group','executionKind','operations'])&&record.quality==='local_fixture_logical_batch_measurement_only'&&dialects.includes(record.dialect)&&groups.includes(record.group));
    const {dialect,group,provider,executionKind,operations}=record;
    const expectedKind=dialect==='postgres'?'local_postgres_transaction':group==='operations'?(dialect==='d1'?'local_mock_d1_primary_batch':'local_mock_turso_hrana_pipeline'):'local_sqlite_transaction';
    const expectedProvider=group==='operations'?(dialect==='postgres'?['Neon','Supabase']:dialect==='d1'?['Cloudflare D1']:['Turso']):[dialect];
    assert.equal(executionKind,expectedKind);assert(expectedProvider.includes(provider));
    if(group==='operations'){const slot=dialect+'|'+group+'|'+provider;assert(!seenExecution.has(slot));seenExecution.add(slot);}
    assert(++seen[dialect][group]<=expected[dialect][group]);assert(fixed(operations,exactGroups[group]));
    for(const [name,value] of Object.entries(operations)){
      assert(fixed(value,['returned','rejected']));verifySample(value.returned);verifySample(value.rejected);assert(value.returned.invocations>0);
      const entry=providers[dialect].operations[name];add(entry.returned,value.returned);add(entry.rejected,value.rejected);entry.executionKinds.add(executionKind);
    }
  }
  assert.deepEqual(seen,expected,'complete fixture group trace required for every dialect');
  for(const provider of Object.values(providers)){
    const summary={allReturned:empty(),allRejected:empty(),sumOneObservedMaxReturned:{atomicBatches:0,fixtureNativeBatchCalls:0,statements:0,logicalBytes:0}};
    for(const entry of Object.values(provider.operations)){
      assert(entry.returned.invocations>0);
      add(summary.allReturned,entry.returned);add(summary.allRejected,entry.rejected);
      const m=entry.returned;summary.sumOneObservedMaxReturned.atomicBatches+=m.maxAtomicBatchesPerInvocation;
      summary.sumOneObservedMaxReturned.fixtureNativeBatchCalls+=m.maxFixtureNativeBatchCallsPerInvocation;
      summary.sumOneObservedMaxReturned.statements+=m.maxStatementsPerInvocation;summary.sumOneObservedMaxReturned.logicalBytes+=m.maxLogicalBytesPerInvocation;
      entry.executionKinds=[...entry.executionKinds].sort();
    }
    assert(Object.values(summary.sumOneObservedMaxReturned).every(count));
    provider.summary=summary;
    provider.currentD1InvokeBodyLimit=32768;
    provider.observedReturnedInvokeLowerBoundsExceedingD1BodyLimit=Object.entries(provider.operations)
      .filter(([,entry])=>entry.returned.maxD1InvokeEnvelopeLowerBoundBytes>provider.currentD1InvokeBodyLimit).map(([name,entry])=>({name,bytes:entry.returned.maxD1InvokeEnvelopeLowerBoundBytes}));
  }
  return {quality:'local_fixture_logical_batch_measurement_only',namedOperations:68,records:records.length,providers,
    productionEligible:false,hostedCertification:false,providerBilledQuotaMeasured:false,
    exclusions:['worker replay and authority/fencing overhead not represented','fixture setup and independent readback outside named operations not measured','SQL JSON not transport wire bytes','named D1 invocation bytes exclude claim and scope; only a request-body lower bound','observed sample maxima not production bounds']};
}
if(require.main===module){let raw='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{raw+=chunk;if(Buffer.byteLength(raw)>4*1024*1024){console.error('Local trace limit exceeded');process.exit(1);}});process.stdin.on('end',()=>{try{console.log(JSON.stringify(summarizeLocalNamedCost(raw),null,2));}catch{console.error('Local fixture trace incomplete or invalid');process.exitCode=1;}});}
module.exports={summarizeLocalNamedCost};
