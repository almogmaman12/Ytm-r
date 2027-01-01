'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {exactGroups,trackSuccessful,createOperationTrace,noteFixtureNativeBatch,costTracePrefix}=require('./cloud-operation-coverage-fixture');
const {summarizeLocalNamedCost}=require('./cloud-operation-cost-trace-summary');
const kind=(d,g)=>d==='postgres'?'local_postgres_transaction':g==='operations'?(d==='d1'?'local_mock_d1_primary_batch':'local_mock_turso_hrana_pipeline'):'local_sqlite_transaction';

async function report({provider='d1',group='appCore',fail=false}={}){
  const d=['Neon','Supabase','postgres'].includes(provider)?'postgres':['d1','Cloudflare D1'].includes(provider)?'d1':'turso';
  let lines=[],calls=0;
  const executionKind=kind(d,group);
  const trace=createOperationTrace(provider,group,async(_batch,shouldFail)=>{calls++;noteFixtureNativeBatch(executionKind);if(shouldFail)throw Error('fixture failure');return [[]];},executionKind,
    {enabled:true,emit:v=>lines.push(v)});
  const api=Object.fromEntries(exactGroups[group].map(name=>[name,async value=>{
    await trace.run([{sql:'SELECT ? /*synthetic-private-sql*/',params:['synthetic-private-param']}],value==='fail');return value;
  }]));
  const tracked=trackSuccessful(api,group,trace);
  if(fail)await assert.rejects(tracked.api[exactGroups[group][0]]('fail'),/fixture failure/);
  await Promise.all(exactGroups[group].map(name=>tracked.api[name]('explicit-synthetic-args')));
  tracked.verify();assert.equal(calls,exactGroups[group].length+(fail?1:0));assert.equal(lines.length,1);
  assert.doesNotMatch(lines[0],/synthetic-private|explicit-synthetic-args/);
  return lines[0];
}

test('trace records actual local transaction callback and exact UTF-8 logical bytes in concurrent operation contexts without values',async()=>{
  const line=await report({fail:true}),record=JSON.parse(line.slice(costTracePrefix.length));
  const row=record.operations[exactGroups.appCore[0]];
  for(const sample of [row.returned,row.rejected]){
    assert.equal(sample.invocations,1);assert.equal(sample.fixtureNativeBatchCalls,1);assert.equal(sample.atomicBatches,1);assert.equal(sample.statements,1);
    assert.equal(sample.logicalBytes,Buffer.byteLength(JSON.stringify([{sql:'SELECT ? /*synthetic-private-sql*/',params:['synthetic-private-param']}])));
  }
  assert.equal(row.returned.completedBatches,1);assert.equal(row.rejected.rejectedBatches,1);
  assert.equal(row.returned.maxNamedArgsLogicalBytesPerInvocation,Buffer.byteLength(JSON.stringify(['explicit-synthetic-args'])));
  assert.equal(row.returned.maxD1InvokeEnvelopeLowerBoundBytes,Buffer.byteLength(JSON.stringify({version:1,op:'invoke',name:exactGroups.appCore[0],args:['explicit-synthetic-args']})));
});

test('offline summary requires exact complete four-group trace for each dialect and rejects malformed or duplicate entries',async()=>{
  const records=[];
  for(const d of ['postgres','d1','turso'])for(const group of Object.keys(exactGroups)){
    const names=group==='operations'?(d==='postgres'?['Neon','Supabase']:d==='d1'?['Cloudflare D1']:['Turso']):d==='postgres'&&group==='batches'?[d,d]:[d];
    for(const provider of names)records.push(await report({provider,group}));
  }
  const joined=records.join('\n'),output=summarizeLocalNamedCost(joined);
  assert.equal(output.records,14);assert.equal(output.namedOperations,68);assert.equal(output.productionEligible,false);assert.equal(output.providerBilledQuotaMeasured,false);
  for(const v of Object.values(output.providers))assert.equal(Object.keys(v.operations).length,68);
  assert.throws(()=>summarizeLocalNamedCost(records.slice(1).join('\n')));
  assert.throws(()=>summarizeLocalNamedCost([...records,records[0]].join('\n')));
  const spoof=JSON.parse(records[0].slice(costTracePrefix.length));spoof.operations[exactGroups.appCore[0]].returned.fixtureNativeBatchCalls=2;
  assert.throws(()=>summarizeLocalNamedCost([costTracePrefix+JSON.stringify(spoof),...records.slice(1)].join('\n')));
  spoof.operations[exactGroups.appCore[0]].returned.fixtureNativeBatchCalls=1;spoof.executionKind='hosted_provider';
  assert.throws(()=>summarizeLocalNamedCost([costTracePrefix+JSON.stringify(spoof),...records.slice(1)].join('\n')));
});
