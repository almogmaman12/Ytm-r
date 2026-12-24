'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {workerUsage}=require('./cloud-worker-usage');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_ANALYTICS_TOKEN:'synthetic-only'},at=Date.parse('2026-12-24T14:00:00Z');
const wrap=rows=>({data:{viewer:{accounts:[{workersInvocationsAdaptive:rows}]}}});
test('official account adaptive sample is described as estimate and never logs account identity',async()=>{
  const result=await workerUsage(env,{now:()=>at,fetchImpl:async(url,init)=>{
    assert.equal(url,'https://api.cloudflare.com/client/v4/graphql');assert.equal(init.method,'POST');
    const body=JSON.parse(init.body);assert.match(body.query,/workersInvocationsAdaptive/);assert.match(body.query,/sum\{requests\}/);
    assert.equal(body.variables.start,'2026-12-24T00:00:00.000Z');assert.equal(body.variables.end,'2026-12-24T14:00:00.000Z');
    return Response.json(wrap([{sum:{requests:1234}}]));
  }});
  assert.equal(result.status,'available');assert.equal(result.sample.used,1234);assert.equal(result.sample.estimated,true);
  assert.equal(result.sample.resetAt,Date.parse('2026-12-25T00:00:00Z'));
  assert(!JSON.stringify(result).includes(env.CLOUDFLARE_ACCOUNT_ID));assert(!JSON.stringify(result).includes(env.CLOUDFLARE_ANALYTICS_TOKEN));
});
test('empty provider sample is unknown, truncated/errors/permission fail closed',async()=>{
  for(const [r,want] of [[Response.json(wrap([])),'no_samples'],[Response.json(wrap([{sum:{requests:NaN}}])),'unavailable'],[new Response('{}',{status:403}),'denied'],[new Response('x'.repeat(66000)),'unavailable']]){
    const result=await workerUsage(env,{now:()=>at,fetchImpl:async()=>r});assert.equal(result.status,want);assert(!result.sample);
  }
});
