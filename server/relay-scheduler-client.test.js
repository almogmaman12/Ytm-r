'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {client,cleanSettings,endpoint}=require('./relay-scheduler-client');
const defaults={enabled:true,alwaysAwake:false,resourceSaving:true,days:Array.from({length:7},()=>({enabled:true,start:'10:00',end:'01:00'})),override:null};
test('scheduler control only uses a fixed scoped HTTPS worker endpoint and explicit configuration',()=>{
  for(const input of ['http://ytmr-relay-scheduler.x.workers.dev','https://evil.example','https://ytmr-relay-scheduler.x.workers.dev.evil.com','https://ytmr-relay-scheduler.x.workers.dev/path','https://u:p@ytmr-relay-scheduler.x.workers.dev'])assert.equal(endpoint(input),null);
  assert.equal(endpoint('https://ytmr-relay-scheduler.x.workers.dev'),'https://ytmr-relay-scheduler.x.workers.dev/internal/schedule');
  assert.throws(()=>cleanSettings({...defaults,days:[]}));
  assert.throws(()=>cleanSettings({...defaults,override:'arbitrary'}));
  assert.equal(client({}).configured,false);
});
test('signed scheduler activity is coalesced with no room data and owner status is cached',async()=>{
  let at=1798200000000;const calls=[];const key='a'.repeat(64);
  const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:key},async(url,req)=>{
    const body=JSON.parse(req.body);calls.push(body);
    assert.equal(url,'https://ytmr-relay-scheduler.x.workers.dev/internal/schedule');assert.equal(req.redirect,'error');
    const h=req.headers,hash=crypto.createHash('sha256').update(req.body).digest('hex');
    const expect=crypto.createHmac('sha256',Buffer.from(key,'hex')).update('ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+h['X-Scheduler-Timestamp']+'\n'+h['X-Scheduler-Nonce']+'\n'+hash).digest('hex');
    assert.equal(h['X-Scheduler-Signature'],expect);
    return new Response(JSON.stringify({settings:defaults,state:'active',estimatedHoursMonthly:465,history:[],credential:'must not reach phone'}));
  },()=>at);
  c.activity();c.activity();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,[{action:'status'},{action:'activity'}]);
  const status=await c.status();assert.equal(status.estimatedHoursMonthly,465);assert(!Object.hasOwn(status,'credential'));await c.status();assert.equal(calls.length,2);
  const saved=await c.configure(defaults);assert.equal(saved.settings.enabled,true);assert.equal(calls[2].action,'configure');
  at+=300000;c.activity();await new Promise(r=>setImmediate(r));assert.deepEqual(calls[3],{action:'activity'});
});
test('asymmetric relay signing interoperates with public verification and malformed Ed config cannot downgrade',async()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const privateHex=privateKey.export({format:'der',type:'pkcs8'}).toString('hex');
  const legacy='a'.repeat(64),url='https://ytmr-relay-scheduler.x.workers.dev';
  const env={YTM_SCHEDULER_URL:url,YTM_SCHEDULER_HMAC_KEY:legacy,YTM_SCHEDULER_ED25519_PRIVATE_KEY:privateHex};
  let calls=0;
  const c=client(env,async(_url,req)=>{
    calls++;
    const h=req.headers,hash=crypto.createHash('sha256').update(req.body).digest('hex');
    const input='ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+h['X-Scheduler-Timestamp']+'\n'+h['X-Scheduler-Nonce']+'\n'+hash;
    assert.match(h['X-Scheduler-Signature'],/^[0-9a-f]{128}$/);
    assert.equal(crypto.verify(null,Buffer.from(input),publicKey,Buffer.from(h['X-Scheduler-Signature'],'hex')),true);
    assert(!JSON.stringify(req).includes(privateHex));
    return new Response(JSON.stringify({settings:defaults,state:'active',history:[]}));
  });
  assert(c.configured);assert.equal((await c.status()).state,'active');assert.equal(calls,1);
  for(const bad of ['',null,'a'.repeat(96),privateHex+'00',privateHex.toUpperCase()]){
    const disabled=client({...env,YTM_SCHEDULER_ED25519_PRIVATE_KEY:bad},()=>{throw Error('should never send');});
    assert.equal(disabled.configured,false);assert.deepEqual(await disabled.status(),{configured:false});
  }
});

test('internal operator budget action signs exact supplied observation and sanitizes response',async()=>{
  const t=Date.parse('2026-12-25T08:00:00Z'),evidence={month:'2026-12',limitHours:20,observedUsedHours:555.82,observedAt:t};
  let calls=0;const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    calls++;assert.deepEqual(JSON.parse(req.body),{action:'budget_configure',budget:evidence});
    return new Response(JSON.stringify({settings:defaults,state:'active',history:[],budget:{estimatedAttemptHours:0.25,limitHours:20,resetAt:t+6*86400000,reserved:false,source:'operator_observed',observedWorkspaceUsedHours:555.82,observedWorkspaceLimitHours:750,observedAt:t,credential:'redact'}}));
  },()=>t);
  await assert.rejects(c.configureBudget({...evidence,extra:'invalid'}));assert.equal(calls,0);
  await assert.rejects(c.configureBudget({...evidence,limitHours:20.1}));assert.equal(calls,0);
  const result=await c.configureBudget(evidence);assert.equal(calls,1);assert.equal(result.budget.limitHours,20);assert.equal(result.budget.observedWorkspaceUsedHours,555.82);assert(!Object.hasOwn(result.budget,'credential'));
});

test('externally enabled and disabled schedules reconcile during genuine activity without idle polling',async()=>{
  let at=Date.parse('2026-12-25T10:00:00Z'),enabled=false;
  const calls=[],c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    calls.push(JSON.parse(req.body).action);
    return new Response(JSON.stringify({settings:{...defaults,enabled},state:enabled?'active':'disabled',history:[]}));
  },()=>at);
  const tick=async()=>{c.activity();await new Promise(r=>setImmediate(r));};
  await tick();assert.deepEqual(calls,['status']);
  at+=300000;await tick();assert.deepEqual(calls,['status']);
  enabled=true;at+=600000;await tick();assert.deepEqual(calls,['status','status','activity']);
  enabled=false;at+=300000;await tick();assert.deepEqual(calls,['status','status','activity','activity']);
  at+=300000;await tick();assert.equal(calls.length,4);
});

test('adaptive operator telemetry is signed exactly; new estimates sanitized separately; preserve override accepted',async()=>{
  const t=Date.parse('2027-01-02T08:00:00Z'),evidence={month:'2027-01',limitHours:650,observedUsedHours:12,observedAt:t,otherActiveServices:1,
    otherAllocation:{observedAt:t,otherUsedHours:4,remainingAllocatedHours:20,basis:'verified_per_service'}};
  let calls=0;const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    calls++;const payload=JSON.parse(req.body);
    if(payload.action==='budget_configure')assert.deepEqual(payload.budget,evidence);
    else assert.equal(payload.settings.override,'preserve');
    return new Response(JSON.stringify({settings:defaults,state:'active',history:[],budget:{estimatedAttemptHours:12,limitHours:650,resetAt:t+29*86400000,
      reserved:false,source:'operator_adaptive',observationFresh:true,operatorLimitHours:650,anchorAttemptHours:12,
      otherActiveServices:1,otherReserveHours:20,otherReserveBasis:'operator_verified_per_service_allocation',otherUsedHours:4,
      uncoveredHours:0,availableNewAttemptHours:618,remainingHoursAtAcceptance:720,plannedRemainingAttemptHours:500,remainingAttemptBudgetHours:638,
      estimatedShortfallHours:0,estimatedExhaustAt:null,observedWorkspaceUsedHours:12,observedWorkspaceLimitHours:750,observedAt:t,credential:'secret'}}));
  },()=>t);
  await assert.rejects(c.configureBudget({...evidence,otherActiveServices:'1'}));assert.equal(calls,0);
  const r=await c.configureBudget(evidence);assert.equal(r.budget.source,'operator_adaptive');assert.equal(r.budget.otherReserveHours,20);
  assert.equal(r.budget.estimatedShortfallHours,0);assert.equal(r.budget.observationFresh,true);assert(!Object.hasOwn(r.budget,'credential'));
  await c.configure({...defaults,override:'preserve'});assert.equal(calls,2);
});
