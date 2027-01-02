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
  },()=>at,()=>at);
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
  },()=>t,()=>t);
  await assert.rejects(c.configureBudget({...evidence,extra:'invalid'}));assert.equal(calls,0);
  await assert.rejects(c.configureBudget({...evidence,limitHours:20.1}));assert.equal(calls,0);
  const result=await c.configureBudget(evidence);assert.equal(calls,1);assert.equal(result.budget.limitHours,20);assert.equal(result.budget.observedWorkspaceUsedHours,555.82);assert(!Object.hasOwn(result.budget,'credential'));
});

test('externally enabled and disabled schedules reconcile during genuine activity without idle polling',async()=>{
  let at=Date.parse('2026-12-25T10:00:00Z'),enabled=false;
  const calls=[],c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    calls.push(JSON.parse(req.body).action);
    return new Response(JSON.stringify({settings:{...defaults,enabled},state:enabled?'active':'disabled',history:[]}));
  },()=>at,()=>at);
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
  },()=>t,()=>t);
  await assert.rejects(c.configureBudget({...evidence,otherActiveServices:'1'}));assert.equal(calls,0);
  const r=await c.configureBudget(evidence);assert.equal(r.budget.source,'operator_adaptive');assert.equal(r.budget.otherReserveHours,20);
  assert.equal(r.budget.estimatedShortfallHours,0);assert.equal(r.budget.observationFresh,true);assert(!Object.hasOwn(r.budget,'credential'));
  await c.configure({...defaults,override:'preserve'});assert.equal(calls,2);
});

test('concurrent scheduler reports cannot overwrite newer quota/schedule cache with late stale responses',async()=>{
  const t=Date.parse('2027-01-02T08:00:00Z');let requests=[],respondOld,respondNew;
  const old={settings:{...defaults,enabled:true},state:'active',history:[],budget:{estimatedAttemptHours:10,limitHours:220,resetAt:t+86400000,reserved:false}};
  const newer={settings:{...defaults,enabled:false},state:'disabled',history:[],budget:{estimatedAttemptHours:10,limitHours:10,resetAt:t+86400000,reserved:true}};
  const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    const {action}=JSON.parse(req.body);requests.push(action);
    if(action==='status')return new Promise(r=>{respondOld=()=>r(new Response(JSON.stringify(old)));});
    if(action==='configure')return new Promise(r=>{respondNew=()=>r(new Response(JSON.stringify(newer)));});
    throw Error('Unexpected activity');
  },()=>t,()=>t);
  const initial=c.status(true);await new Promise(r=>setImmediate(r));const changed=c.configure({...defaults,enabled:false});
  await new Promise(r=>setImmediate(r));
  // Prior response stays serialized with the next signed operation. Under
  // the old code the config request starts here, and a late status could
  // overwrite its newer verified report.
  assert.deepEqual(requests,['status']);respondOld();assert.equal((await initial).budget.limitHours,220);
  await new Promise(r=>setImmediate(r));assert.deepEqual(requests,['status','configure']);respondNew();assert.equal((await changed).budget.limitHours,10);
  const current=await c.status();assert.equal(current.budget.limitHours,10);assert.equal(current.settings.enabled,false);
  c.activity();await new Promise(r=>setImmediate(r));assert.deepEqual(requests,['status','configure']);
});

test('nighttime authenticated traffic reconciles sleep with fewer status requests and sends suppression shortly before prewake',async()=>{
  let at=Date.parse('2026-12-25T23:00:00Z'),wake=Date.parse('2026-12-26T07:55:00Z');
  const calls=[],c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    calls.push({action:JSON.parse(req.body).action,at});
    return new Response(JSON.stringify({settings:defaults,state:at<wake?'sleep':'active',nextWakeAt:wake,history:[]}));
  },()=>at,()=>at);
  const tick=async()=>{c.activity();await new Promise(r=>setImmediate(r));};
  await tick();
  for(at+=300000;at<wake-300000;at+=300000)await tick();
  assert.equal(calls.filter(x=>x.action==='activity').length,0);
  assert(calls.length<40); // under one-third of former 5-minute action count
  at=wake-300000;await tick();
  assert.equal(calls.at(-1).action,'activity');
  at=wake;await tick();
  assert.equal(calls.at(-1).action,'activity');
});
test('blocked scheduler avoids activity notifications, resumes upon verified status, and does not alter controls',async()=>{
  let at=Date.parse('2026-12-25T10:00:00Z'),state='workspace_paused';
  const calls=[],c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    calls.push(JSON.parse(req.body).action);
    return new Response(JSON.stringify({settings:defaults,state,history:[]}));
  },()=>at,()=>at);
  const tick=async()=>{c.activity();await new Promise(r=>setImmediate(r));};
  await tick();assert.deepEqual(calls,['status']);
  at+=300000;await tick();assert.equal(calls.length,1);
  at+=600000;state='budget_reserved';await tick();assert.deepEqual(calls,['status','status']);
  at+=900000;state='active';await tick();assert.deepEqual(calls,['status','status','status','activity']);
});

test('queued suppression rechecks newer force-pause and sleep state before outgoing request, failure does not wedge controls',async()=>{
  let at=Date.parse('2027-01-02T08:00:00Z'),next='workspace_paused',pending,failStatus=false;
  const calls=[],report=state=>({settings:defaults,state,history:[],nextWakeAt:state==='sleep'?at+8*3600000:null});
  const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
    const {action}=JSON.parse(req.body);calls.push(action);
    if(action==='configure')return new Promise(resolve=>{pending=()=>resolve(new Response(JSON.stringify(report(next))));});
    if(action==='status'&&failStatus)throw Error('synthetic unavailable');
    if(action==='activity')throw Error('unexpected activity while blocked');
    return new Response(JSON.stringify(report('active')));
  },()=>at,()=>at);
  await c.status(true);
  const saving=c.configure(defaults);await new Promise(r=>setImmediate(r));
  c.activity();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['status','configure']);
  pending();await saving;await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['status','configure']);
  assert.equal((await c.status()).state,'workspace_paused');
  failStatus=true;at+=900000;
  assert.equal((await c.status(true)).unavailable,true);
  next='sleep';const sleeping=c.configure(defaults);await new Promise(r=>setImmediate(r));pending();assert.equal((await sleeping).state,'sleep');assert.equal((await c.status()).state,'sleep');
  at+=300000;c.activity();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['status','configure','status','configure']);
});

test('cached active/backoff report cannot send a routine activity notice beyond its known sleep boundary',async()=>{
  for(const initial of ['active','backoff']){
    const sleep=Date.parse('2026-12-26T23:00:00Z'),wake=sleep+9*3600000;
    let at=sleep-300000,extended=false;
    const calls=[],c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
      calls.push(JSON.parse(req.body).action);
      const active=at<sleep||extended;
      return new Response(JSON.stringify({settings:defaults,state:active?initial:'sleep',nextSleepAt:active?(extended?wake:sleep):wake+15*3600000,nextWakeAt:wake,history:[]}));
    },()=>at,()=>at);
    const tick=async()=>{c.activity();await new Promise(r=>setImmediate(r));};
    await tick();assert.deepEqual(calls,['status','activity']);
    at=sleep;await tick();at+=300000;await tick();
    assert.deepEqual(calls,['status','activity'],'known sleep boundary suppresses stale active notices');
    at+=300000;await tick();assert.deepEqual(calls,['status','activity','status'],'existing 15-minute observation still reconciles');
    extended=true;at+=900000;await tick();assert.deepEqual(calls,['status','activity','status','status','activity'],'verified changed schedule restores active suppression notices');
  }
});

test('scheduler cache and genuine activity throttling use elapsed time across wall rollback or frozen wall',async()=>{
 let wall=Date.parse('2027-01-01T08:00:00Z'),elapsed=0,enabled=true;const calls=[],key='a'.repeat(64);
 const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:key},async(_url,req)=>{
   calls.push(JSON.parse(req.body).action);const h=req.headers,hash=crypto.createHash('sha256').update(req.body).digest('hex');
   assert.equal(h['X-Scheduler-Timestamp'],String(wall));assert.equal(h['X-Scheduler-Signature'],crypto.createHmac('sha256',Buffer.from(key,'hex')).update('ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+h['X-Scheduler-Timestamp']+'\n'+h['X-Scheduler-Nonce']+'\n'+hash).digest('hex'));
   return new Response(JSON.stringify({settings:{...defaults,enabled},state:enabled?'active':'disabled',history:[]}));
 },()=>wall,()=>elapsed);
 const tick=async()=>{c.activity();await new Promise(r=>setImmediate(r));};
 await tick();assert.deepEqual(calls,['status','activity']);
 wall-=3600000;enabled=false;assert.equal((await c.status()).state,'disabled');await tick();assert.deepEqual(calls,['status','activity','status']);
 elapsed+=60000;assert.equal((await c.status()).state,'disabled');elapsed+=240000;await tick();assert.deepEqual(calls,['status','activity','status','status']);
 elapsed+=660000;enabled=true;await tick();assert.deepEqual(calls,['status','activity','status','status','status','activity']);
});
test('elapsed cached wake is not stale prewake evidence, real activity reconciles before a suppression notice',async()=>{
 let at=Date.parse('2027-01-01T07:00:00Z'),wake=at+600000;const calls=[];
 const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async(_url,req)=>{
   calls.push(JSON.parse(req.body).action);
   return new Response(JSON.stringify({settings:defaults,state:at<wake?'sleep':'active',nextWakeAt:wake,nextSleepAt:wake+15*3600000,history:[]}));
 },()=>at,()=>at);
 assert.equal((await c.status()).state,'sleep');assert.deepEqual(calls,['status']);at=wake+1;c.activity();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['status','status','activity']);
});


test('clock rollback safety is preserved through report sanitization without a false exhaustion forecast',async()=>{
  const t=Date.parse('2027-01-01T00:00:00Z');
  for(const clockRollback of [true,false,undefined,'true']){
    let requests=0;
    const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.example.workers.dev/',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async()=>{
      requests++;
      return new Response(JSON.stringify({settings:defaults,state:'budget_reserved',history:[],budget:{estimatedAttemptHours:10,limitHours:0,
        clockRollback,observationFresh:false,reserved:true,resetAt:t+3600000,plannedRemainingAttemptHours:100,remainingAttemptBudgetHours:0,estimatedShortfallHours:100,estimatedExhaustAt:t+1000}}));
    },()=>t);
    const view=await c.status();
    assert.equal(view.budget.clockRollback,clockRollback===true);
    for(const [key,value] of Object.entries({plannedRemainingAttemptHours:100,remainingAttemptBudgetHours:0,estimatedShortfallHours:100,estimatedExhaustAt:t+1000}))
      assert.equal(view.budget[key],clockRollback===true?null:value);
    assert.equal(requests,1);
  }
});

test('hidden heartbeat suppression is bounded by fresh confirmed sleep and prewake, without new Worker requests',async()=>{
  let at=Date.parse('2026-12-25T03:00:00Z'),calls=0;
  const report={settings:defaults,state:'sleep',nextWakeAt:at+3600000};
  const c=client({YTM_SCHEDULER_URL:'https://ytmr-relay-scheduler.x.workers.dev',YTM_SCHEDULER_HMAC_KEY:'a'.repeat(64)},async()=>{
    calls++;return Response.json(report);
  },()=>at,()=>at);
  assert.equal(c.quietHeartbeatMs(),0);
  await c.status();
  assert.equal(c.quietHeartbeatMs(),2700000);
  assert.equal(c.continueQuietHeartbeat(),true);
  at+=900000;assert.equal(c.quietHeartbeatMs(),0);
  assert.equal(c.continueQuietHeartbeat(),true); // previously negotiated duration remains bounded
  assert.equal(calls,1);
  report.nextWakeAt=at+30000;
  await c.status(true);assert.equal(c.quietHeartbeatMs(),30000);
  at+=30000;assert.equal(c.quietHeartbeatMs(),0);
  report.nextWakeAt=at+60000;
  for(const state of ['active','workspace_paused','disabled','budget_reserved','unknown']){
    report.state=state;await c.status(true);assert.equal(c.quietHeartbeatMs(),0);assert.equal(c.continueQuietHeartbeat(),false);
  }
  report.state='sleep';
  for(const change of [{enabled:false},{alwaysAwake:true},{resourceSaving:false},{overrideUntil:at+60000}]){
    report.settings={...defaults,...change};await c.status(true);assert.equal(c.quietHeartbeatMs(),0);
  }
});

test('relay silences consenting hidden phones and restores probes for any active peer',async t=>{
  const {once}=require('node:events'),WebSocket=require('ws');
  const scheduler=require('./relay-scheduler-client');
  let stillQuiet=true;
  t.mock.method(scheduler,'client',()=>({...client({}),quietHeartbeatMs:()=>stillQuiet?1200000:0,continueQuietHeartbeat:()=>stillQuiet}));
  const {server,wss}=require('./server');
  t.after(()=>{for(const socket of wss.clients)socket.terminate();wss.close();server.close();});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const open=async role=>{
    const s=new WebSocket('ws://127.0.0.1:'+server.address().port+'/ws?role='+role+'&token=abcdefghijklmnopqrstuvwxyz');
    await once(s,'open');return s;
  };
  const ping=(s,background)=>new Promise(resolve=>{
    const receive=raw=>{const m=JSON.parse(raw);if(m.type==='pong'){s.off('message',receive);resolve(m);}};
    s.on('message',receive);s.send(JSON.stringify({type:'ping',background}));
  });
  const phone=await open('phone');
  assert.equal((await ping(phone,true)).quietMs,1200000);
  const peer=[...wss.clients][0];
  assert.equal(peer.quietHeartbeat(),true);
  stillQuiet=false;assert.equal(peer.quietHeartbeat(),false);
  assert.equal((await ping(phone,true)).quietMs,undefined);
  stillQuiet=true;await ping(phone,true);
  await ping(phone,false);assert.equal(peer.quietHeartbeat,null);
  await ping(phone,true);
  const second=await open('phone');
  await ping(second,false);
  assert.equal(peer.quietHeartbeat(),false);
  assert.equal((await ping(phone,true)).quietMs,undefined);
  assert.equal((await ping(second,true)).quietMs,1200000);
  assert.equal((await ping(phone,true)).quietMs,1200000);
  assert.equal(peer.quietHeartbeat(),true);
  await ping(second,false);
  assert.equal(peer.quietHeartbeat(),false);
  await ping(second,true);
  await ping(phone,true);
  const pc=await open('pc');
  assert.equal((await ping(pc,true)).quietMs,undefined);
  assert.equal(peer.quietHeartbeat(),false);
  assert.equal((await ping(phone,true)).quietMs,undefined);
});
