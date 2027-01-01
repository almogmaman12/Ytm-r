import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {DEFAULT_SETTINGS,checkedSettings,scheduledState,nextAction,estimatedHoursMonthly,signatureInput,createSchedulerClass} from './worker.mjs';
const MIN=60_000,HOUR=60*MIN;
const now=iso=>Date.parse(iso);
const base=()=>{const {overrideUntil,...settings}=structuredClone(DEFAULT_SETTINGS);return {...settings,enabled:true,override:null};};
const key='42'.repeat(32),url='https://scheduler.test/internal/schedule';
let n=0;
async function signed(body,time,{secret=key,nonce=(++n).toString(16).padStart(32,'0'),path=url}={}){
  const bytes=new TextEncoder().encode(JSON.stringify(body));
  const signature=createHmac('sha256',Buffer.from(secret,'hex')).update(await signatureInput(String(time),nonce,bytes)).digest('hex');
  return new Request(path,{method:'POST',body:bytes,headers:{'x-scheduler-timestamp':String(time),'x-scheduler-nonce':nonce,'x-scheduler-signature':signature}});
}
function fixture(time,results=[]){
  let state,alarm,at=time,claims=0,calls=[],logs=[];
  const ctx={storage:{
    get:async key=>{assert.equal(key,'state');return state&&structuredClone(state);},
    transaction:async fn=>{
      let next=state,nextAlarm=alarm;
      await fn({put:async(k,v)=>{assert.equal(k,'state');next=structuredClone(v);},setAlarm:async v=>{nextAlarm=v;},deleteAlarm:async()=>{nextAlarm=undefined;}});
      state=next;alarm=nextAlarm;claims++;
    }
  }};
  const Class=createSchedulerClass({clock:()=>at,random:()=>0.5,logger:(...args)=>logs.push(args),fetchImpl:async (target,opts)=>{
    calls.push({target,opts});
    const result=results.shift()||'ok';
    if(result==='network_error')throw Error('synthetic');
    return new Response(result==='ok'?'ok':'synthetic',{status:result==='ok'?200:503});
  }});
  const env={SCHEDULER_HMAC_KEY:key};
  let scheduler=new Class(ctx,env);
  return {get state(){return state},get alarm(){return alarm},get calls(){return calls},get claims(){return claims},get logs(){return logs},
    get time(){return at},advance(ms){at+=ms},set(ms){at=ms},restart(){scheduler=new Class(ctx,env)},pause(){env.SCHEDULER_FORCE_PAUSE='1'},resume(){delete env.SCHEDULER_FORCE_PAUSE},removeSigner(){delete env.SCHEDULER_HMAC_KEY},envBudget(value){if(value===undefined)delete env.SCHEDULER_OPERATOR_BUDGET_JSON;else env.SCHEDULER_OPERATOR_BUDGET_JSON=typeof value==='string'?value:JSON.stringify(value);},
    alarmNow:()=>scheduler.alarm(),request:async (body,opt)=>scheduler.fetch(await signed(body,at,opt)),
    raw:r=>scheduler.fetch(r)};
}
test('Israel overnight default and prewake, monthly planned hours, no disabled schedule',()=>{
  const t=now('2026-12-25T07:54:00Z'),s=checkedSettings(base(),t);
  assert.equal(scheduledState(s,t).active,false);
  assert.equal(scheduledState(s,t).nextWakeAt,now('2026-12-25T07:55:00Z'));
  assert.equal(scheduledState(s,t+MIN).active,true);
  assert.equal(scheduledState(s,now('2026-12-25T22:59:00Z')).active,true);
  assert.equal(scheduledState(s,now('2026-12-25T23:00:00Z')).active,false); // Sat 01:00
  assert.equal(estimatedHoursMonthly(s,t),465);
  assert.equal(estimatedHoursMonthly(s,now('2026-04-15T10:00:00Z')),450);
  assert.equal(estimatedHoursMonthly(DEFAULT_SETTINGS,t),0);
});
test('weekday override: Sunday late tail is Monday and per-day controls are independent',()=>{
  const t=now('2026-12-20T20:00:00Z');
  const input=base();input.days.forEach(x=>x.enabled=false);input.days[0].enabled=true;
  const s=checkedSettings(input,t);
  assert.equal(scheduledState(s,now('2026-12-20T22:45:00Z')).active,true);
  assert.equal(scheduledState(s,now('2026-12-21T08:00:00Z')).active,false);
  assert.equal(scheduledState(s,now('2026-12-21T08:00:00Z')).nextWakeAt,now('2026-12-27T07:55:00Z'));
  const o=checkedSettings({...input,override:'nextPeriod'},now('2026-12-21T10:00:00Z'));
  assert.equal(o.overrideUntil,now('2026-12-27T08:00:00Z'));
  assert.equal(scheduledState(o,now('2026-12-22T10:00:00Z')).active,true);
});
test('spring gap resolves to first valid minute; autumn fold period is contiguous',()=>{
  const input=base();input.days.forEach(x=>x.enabled=false);
  input.days[5]={enabled:true,start:'02:30',end:'04:00'}; // Fri DST starts
  const s=checkedSettings(input,now('2026-03-27T00:00:00Z'));
  assert.equal(scheduledState(s,now('2026-03-26T23:54:00Z')).active,false);
  assert.equal(scheduledState(s,now('2026-03-26T23:55:00Z')).active,true);
  assert.equal(scheduledState(s,now('2026-03-27T01:00:00Z')).active,false);
  input.days.forEach(x=>x.enabled=false);input.days[0]={enabled:true,start:'01:15',end:'01:45'};
  const fall=checkedSettings(input,now('2026-10-24T22:30:00Z'));
  assert.equal(scheduledState(fall,now('2026-10-24T22:10:00Z')).active,true); // first 01:15, prewake
  assert.equal(scheduledState(fall,now('2026-10-24T22:50:00Z')).active,true); // first 01:50, contiguous fold
  assert.equal(scheduledState(fall,now('2026-10-24T23:44:00Z')).active,true);
  assert.equal(scheduledState(fall,now('2026-10-24T23:45:00Z')).active,false);
});
test('reject malformed schedule fields and equal endpoints; overrides bounded',()=>{
  const t=now('2026-12-25T07:54:00Z');
  assert.throws(()=>checkedSettings({...base(),override:'__proto__'},t));
  assert.throws(()=>checkedSettings({...base(),ignored:'value'},t));
  assert.throws(()=>checkedSettings({...base(),days:Array(7).fill({enabled:true,start:'01:00',end:'01:00'})},t));
  assert.equal(checkedSettings({...base(),override:'30m'},t).overrideUntil,t+30*MIN);
  assert.equal(checkedSettings({...base(),override:'1h'},t).overrideUntil,t+HOUR);
  assert.equal(checkedSettings({...base(),override:'3h'},t).overrideUntil,t+3*HOUR);
  assert.throws(()=>checkedSettings({...base(),enabled:false,override:'3h'},t));
});
test('public/incorrect signatures, expired calls, durable replay rejected before scheduling',async()=>{
  const f=fixture(now('2026-12-25T07:55:00Z'));
  assert.equal((await f.raw(new Request(url))).status,404);
  assert.equal((await f.request({action:'configure',settings:base()},{secret:'41'.repeat(32)})).status,401);
  assert.equal((await f.raw(await signed({action:'status'},f.time-91_000))).status,401);
  const nonce='c'.repeat(32);
  assert.equal((await f.request({action:'status'},{nonce})).status,200);
  assert.equal(f.state.settings.enabled,false);
  assert.equal(f.alarm,undefined); assert.equal(f.calls.length,0);
  f.restart();
  assert.equal((await f.request({action:'status'},{nonce})).status,409);
  assert.equal(f.calls.length,0);
});
test('single alarm independent of PC; activity defers known redundant request and duplicate alarm sends once',async()=>{
  const f=fixture(now('2026-12-25T07:54:00Z'));
  assert.equal((await f.request({action:'configure',settings:base()})).status,200);
  assert.equal(f.alarm,now('2026-12-25T07:55:00Z'));
  f.set(f.alarm);
  await Promise.all([f.alarmNow(),f.alarmNow()]);
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].target,'https://ytm-r-1.onrender.com/livez');
  assert.equal(f.calls[0].opts.method,'GET');assert.equal(f.calls[0].opts.redirect,'error');
  assert.deepEqual(Object.keys(f.calls[0].opts.headers),['Accept']);
  assert.equal(f.alarm,f.time+12*MIN);
  f.advance(6*MIN);
  assert.equal((await f.request({action:'activity'})).status,200);
  assert.equal(f.alarm,f.time+12*MIN);
  f.advance(6*MIN);await f.alarmNow();assert.equal(f.calls.length,1);
  f.restart();f.set(f.alarm);await f.alarmNow();assert.equal(f.calls.length,2);
});
test('bounded failure retry, durable restart, sleep boundary never sends a new request',async()=>{
  const f=fixture(now('2026-12-25T22:55:00Z'),['network_error','bad','ok']);
  await f.request({action:'configure',settings:base()});await f.alarmNow();
  assert.equal(f.state.history[0].reason,'network_error');
  assert.equal(f.alarm,f.time+75_000);
  f.restart();f.set(f.alarm);await f.alarmNow();
  assert.equal(f.state.history[0].reason,'http_503');assert.equal(f.alarm,f.time+135_000);
  f.set(now('2026-12-25T23:00:00Z'));await f.alarmNow();
  assert.equal(f.calls.length,2);assert.equal(f.alarm,now('2026-12-26T07:55:00Z'));
});

test('conservative shared-workspace reserve survives restart/configuration and resets only at next UTC month',async()=>{
  const f=fixture(now('2026-12-25T07:55:00Z'));
  await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});
  f.state.budgetMonth='2026-12';f.state.budgetAttempts=879;
  await f.alarmNow();
  assert.equal(f.calls.length,1);
  assert.equal(f.state.budgetAttempts,880);
  assert.equal(f.state.history[0].status,'budget_reserved');
  assert.equal(f.alarm,f.time+HOUR);
  f.restart();
  const result=await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});
  const status=await result.json();
  assert.equal(status.state,'budget_reserved');
  assert.equal(status.budget.estimatedAttemptHours,220);
  assert.equal(status.budget.attempts,880);
  await f.alarmNow();assert.equal(f.calls.length,1);assert.equal(f.alarm,f.time+HOUR);
  f.set(now('2027-01-01T00:00:00Z'));await f.alarmNow();
  assert.equal(f.calls.length,2);assert.equal(f.state.budgetMonth,'2027-01');assert.equal(f.state.budgetAttempts,1);
});

test('unauthenticated public edge request does not invoke Durable Object',async()=>{
  const {default:worker}=await import('./worker.mjs');let called=0;
  const response=await worker.fetch(new Request('https://scheduler.example/internal/schedule',{method:'POST',body:JSON.stringify({action:'status'})}),{SCHEDULER_HMAC_KEY:'a'.repeat(64),RELAY_SCHEDULER:{idFromName(){called++;throw Error('must not invoke');}}});
  assert.equal(response.status,401);assert.equal(called,0);
});

test('signed monthly absolute cap retains prior attempts, blocks cap bypass and resets only at next month',async()=>{
  const f=fixture(now('2026-12-25T08:00:00Z'));
  const evidence={month:'2026-12',limitHours:20,observedUsedHours:555.82,observedAt:f.time};
  await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});
  f.state.budgetMonth='2026-12';f.state.budgetAttempts=1; // already counted before cap
  const config=await f.request({action:'budget_configure',budget:evidence});assert.equal(config.status,200);
  const report=await config.json();assert.equal(report.budget.estimatedAttemptHours,0.25);assert.equal(report.budget.limitHours,20);
  assert.equal(report.budget.source,'operator_observed');assert.equal(report.budget.observedWorkspaceUsedHours,555.82);assert.equal(report.budget.observedAt,f.time);
  const request=(budget)=>f.request({action:'budget_configure',budget});
  assert.equal((await request({...evidence,limitHours:95})).status,400); // would violate reserve
  assert.equal((await request({...evidence,limitHours:21})).status,400); // same observation cannot inflate cap
  assert.equal((await request({...evidence,observedAt:f.time-1,limitHours:19})).status,400);
  assert.equal((await request({...evidence,observedAt:f.time+1})).status,400);
  assert.equal((await request({...evidence,observedUsedHours:751})).status,400);
  assert.equal((await request({...evidence,month:'2027-01'})).status,400);
  assert.equal((await request({...evidence,observedAt:f.time-86400001})).status,400);
  assert.equal((await f.request({action:'configure',settings:{...base(),alwaysAwake:true},budget:{...evidence,limitHours:200}})).status,401);
  f.state.budgetAttempts=79;await f.alarmNow();assert.equal(f.state.budgetAttempts,80);assert.equal(f.calls.length,1);
  f.restart();const r=await f.request({action:'configure',settings:{...base(),alwaysAwake:true,override:'3h'}});const b=await r.json();assert.equal(b.state,'budget_reserved');assert.equal(b.budget.limitHours,20);assert.equal(b.budget.estimatedAttemptHours,20);
  await f.alarmNow();assert.equal(f.calls.length,1);
  f.set(now('2027-01-01T00:00:00Z'));await f.alarmNow();assert.equal(f.calls.length,2);assert.equal(f.state.budgetAttempts,1);
  const fresh=await (await f.request({action:'status'})).json();assert.equal(fresh.budget.limitHours,220);assert.equal(fresh.budget.source,'conservative_default');assert.equal(fresh.budget.observedWorkspaceUsedHours,null);
});

test('workspace emergency pause is independent of enabled/override state and preserves authenticated control',async()=>{
  const f=fixture(now('2026-12-25T08:00:00Z'));
  await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});
  f.pause();await f.alarmNow();assert.equal(f.calls.length,0);assert.equal(f.alarm,f.time+HOUR);
  const report=await (await f.request({action:'status'})).json();assert.equal(report.state,'workspace_paused');assert.equal(report.settings.alwaysAwake,true);assert.equal(report.workspacePaused,true);assert.equal(report.nextCheckAt,f.time+HOUR);
  const r=await (await f.request({action:'configure',settings:{...base(),alwaysAwake:true,override:'3h'}})).json();assert.equal(r.state,'workspace_paused');assert.equal(f.alarm,f.time+HOUR);assert.equal(f.state.settings.overrideUntil,f.time+3*HOUR);
  f.restart();f.set(f.alarm);await f.alarmNow();assert.equal(f.calls.length,0);assert.equal(f.alarm,f.time+HOUR);
  f.resume();f.restart();f.set(f.alarm);await f.alarmNow();assert.equal(f.calls.length,1);assert.equal(f.alarm,f.time+12*MIN);
});

test('January 31-day schedule: fresh aggregate with no other active services fits nominal conservative plan',async()=>{
  const f=fixture(now('2027-01-01T00:00:00Z'));
  await f.request({action:'configure',settings:base()});
  let status=await (await f.request({action:'status'})).json();
  assert.equal(status.budget.limitHours,220);
  assert(status.budget.estimatedShortfallHours>300);
  assert(status.budget.estimatedExhaustAt>f.time&&status.budget.estimatedExhaustAt<now('2027-01-15T00:00:00Z'));
  const evidence={month:'2027-01',limitHours:650,observedUsedHours:0,observedAt:f.time,otherActiveServices:0};
  status=await (await f.request({action:'budget_configure',budget:evidence})).json();
  assert.equal(status.budget.source,'operator_adaptive');assert.equal(status.budget.limitHours,650);
  assert.equal(status.budget.otherReserveHours,0);
  assert.equal(status.budget.observationFresh,true);
  assert.equal(status.budget.estimatedShortfallHours,0);
  assert.equal(status.budget.estimatedExhaustAt,null);
  assert.equal(status.estimatedHoursMonthly,465);
  assert(status.budget.plannedRemainingAttemptHours>465&&status.budget.plannedRemainingAttemptHours<650);
});
test('unknown future other-service usage grants bounded rolling tranche; verified idle allocation can extend it with fresh evidence',async()=>{
  const f=fixture(now('2027-01-01T08:00:00Z'));
  await f.request({action:'configure',settings:base()});
  const observation={month:'2027-01',limitHours:650,observedUsedHours:10,observedAt:f.time,otherActiveServices:1};
  let report=await (await f.request({action:'budget_configure',budget:observation})).json();
  assert.equal(report.state,'active');assert.equal(report.budget.limitHours,30);
  assert.equal(report.budget.otherReserveBasis,'worst_case');assert.equal(report.budget.otherReserveHours,24);
  assert.equal(report.budget.allocationMode,'rolling_24h');
  assert.equal(report.budget.fullMonthFeasibility,'unknown_rolling_observation');
  f.state.budgetMonth='2027-01';f.state.budgetAttempts=120;
  report=await (await f.request({action:'status'})).json();assert.equal(report.state,'budget_reserved');
  // Same timestamp cannot claim new narrower allocation or higher cap.
  assert.equal((await f.request({action:'budget_configure',budget:{...observation,otherAllocation:{
    observedAt:f.time,otherUsedHours:1,remainingAllocatedHours:20,basis:'verified_per_service'}}})).status,400);
  f.advance(MIN);
  const fresh={...observation,observedUsedHours:10.25,observedAt:f.time,otherAllocation:{
    observedAt:f.time,otherUsedHours:1,remainingAllocatedHours:20,basis:'verified_per_service'}};
  report=await (await f.request({action:'budget_configure',budget:fresh})).json();
  assert.equal(report.state,'active');assert.equal(report.budget.otherReserveBasis,'operator_verified_per_service_allocation');
  assert.equal(report.budget.otherReserveHours,20);assert.equal(report.budget.limitHours,649.75);
  assert.equal(report.budget.estimatedShortfallHours,0);assert(Number.isFinite(f.alarm));
  assert(f.alarm<now('2027-02-01T00:00:00Z'));
  f.restart();assert.equal((await (await f.request({action:'status'})).json()).budget.limitHours,649.75);
  f.set(now('2027-02-01T08:00:00Z'));
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.source,'conservative_default');assert.equal(report.budget.limitHours,220);
});
test('adaptive historical aggregate does not double-charge prior attempts; stale and repeated evidence cannot inflate',async()=>{
  const f=fixture(now('2027-01-15T09:00:00Z'));
  await f.request({action:'configure',settings:base()});
  f.state.budgetMonth='2027-01';f.state.budgetAttempts=800; // 200h conservative attempted occupancy
  const observation={month:'2027-01',limitHours:650,observedUsedHours:300,observedAt:f.time-HOUR,otherActiveServices:0};
  let report=await (await f.request({action:'budget_configure',budget:observation})).json();
  assert.equal(report.budget.anchorAttemptHours,200);
  assert.equal(report.budget.uncoveredHours,1);
  assert.equal(report.budget.availableNewAttemptHours,349);
  assert.equal(report.budget.limitHours,549); // 200 prior + 349 new, not 349 absolute
  f.state.budgetAttempts=804;f.advance(MIN);
  report=await (await f.request({action:'budget_configure',budget:observation})).json();
  assert(report.budget.limitHours<=549);
  assert.equal((await f.request({action:'budget_configure',budget:{...observation,observedAt:f.time,observedUsedHours:299}})).status,400);
  assert.equal((await f.request({action:'budget_configure',budget:{...observation,observedAt:f.time,otherActiveServices:-1}})).status,400);
  f.advance(24*HOUR);
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.observationFresh,false);
  assert(report.budget.limitHours<=549);
  assert.equal((await f.request({action:'budget_configure',budget:observation})).status,400);
});
test('preserve an existing override across unrelated configuration, expire or disable without extending',async()=>{
  const f=fixture(now('2027-01-10T08:00:00Z'));
  let report=await (await f.request({action:'configure',settings:{...base(),override:'3h'}})).json();
  const deadline=f.time+3*HOUR;assert.equal(report.settings.overrideUntil,deadline);
  f.advance(HOUR);
  report=await (await f.request({action:'configure',settings:{...base(),resourceSaving:false,override:'preserve'}})).json();
  assert.equal(report.settings.overrideUntil,deadline);
  f.set(deadline);
  report=await (await f.request({action:'configure',settings:{...base(),override:'preserve'}})).json();
  assert.equal(report.settings.overrideUntil,null);
  await f.request({action:'configure',settings:{...base(),override:'1h'}});
  report=await (await f.request({action:'configure',settings:{...base(),enabled:false,override:'preserve'}})).json();
  assert.equal(report.settings.overrideUntil,null);assert.equal(report.state,'disabled');
});

test('trusted environment observation applied on signed status and alarms once; invalid/repeated/removal cannot inflate or clear cap',async()=>{
  const f=fixture(now('2027-01-01T08:00:00Z'));
  await f.request({action:'configure',settings:base()});
  const low={month:'2027-01',limitHours:0,observedUsedHours:12,observedAt:f.time,otherActiveServices:1};
  f.envBudget(low);
  // No untrusted public request can apply environment settings by itself.
  const unauthorized=await f.raw(new Request(url,{method:'POST',body:'{}'}));assert.equal(unauthorized.status,401);
  assert.equal(f.state.budgetPolicy,null);
  let report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.observationChannel,'worker_operator_env');assert.equal(report.budget.limitHours,0);
  assert.equal(report.state,'budget_reserved');
  const accepted=f.state.budgetPolicy.acceptedAt;
  f.advance(MIN);f.envBudget(JSON.stringify(low,null,2));f.restart();
  await f.request({action:'status'});assert.equal(f.state.budgetPolicy.acceptedAt,accepted);
  f.envBudget('{invalid');await f.request({action:'status'});assert.equal(f.state.budgetPolicy.limitHours,0);
  f.envBudget(undefined);await f.request({action:'status'});assert.equal(f.state.budgetPolicy.limitHours,0);
  const fresh={...low,limitHours:650,observedAt:f.time,observedUsedHours:12.25,
    otherAllocation:{observedAt:f.time,otherUsedHours:2,remainingAllocatedHours:20,basis:'verified_per_service'}};
  f.envBudget(fresh);
  f.pause();await f.alarmNow();assert.equal(f.calls.length,0);assert.equal(f.alarm,f.time+HOUR);
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.workspacePaused,true);assert.equal(report.budget.limitHours,617.75);
  f.resume();report=await (await f.request({action:'status'})).json();assert.equal(report.state,'active');
  await f.alarmNow();assert.equal(f.calls.length,1);
  // A new invalid or older env value cannot undo the new durable policy.
  f.envBudget({...low,limitHours:650});await f.request({action:'status'});
  assert.equal(f.state.budgetPolicy.limitHours,617.75);
});
test('stale adaptive increase drops to conservative fallback without pause until spent; fresh env resumes',async()=>{
  const f=fixture(now('2027-01-01T08:00:00Z'));
  await f.request({action:'configure',settings:base()});
  f.envBudget({month:'2027-01',limitHours:650,observedUsedHours:10,observedAt:f.time,otherActiveServices:0});
  let report=await (await f.request({action:'status'})).json();assert.equal(report.budget.limitHours,640);
  f.advance(25*HOUR);
  f.state.budgetMonth='2027-01';f.state.budgetAttempts=400;
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.observationFresh,false);assert.equal(report.budget.freshnessLimited,true);
  assert.equal(report.budget.configuredLimitHours,640);assert.equal(report.budget.limitHours,220);
  assert.notEqual(report.state,'budget_reserved');
  f.state.budgetAttempts=880;
  await f.alarmNow();assert.equal(f.calls.length,0);
  report=await (await f.request({action:'status'})).json();assert.equal(report.state,'budget_reserved');
  f.envBudget({month:'2027-01',limitHours:650,observedUsedHours:200,observedAt:f.time,otherActiveServices:0});
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.state,'active');assert.equal(report.budget.limitHours,650);
  assert.equal(report.budget.estimatedAttemptHours,220);
  assert.equal(report.budget.freshnessLimited,false);
  await f.alarmNow();assert.equal(f.calls.length,1);
});
test('only actual alarm completion logs fixed outcome, and at most one scheduled sleep boundary marker',async()=>{
  const f=fixture(now('2027-01-01T22:55:00Z'));
  await f.request({action:'configure',settings:base()});
  await f.request({action:'status'});assert.equal(f.logs.length,0);
  await f.alarmNow();assert.deepEqual(f.logs,[['YTM scheduler liveness',new Date(f.time).toISOString(),'ok']]);
  f.set(now('2027-01-01T23:00:00Z'));await f.alarmNow();await f.alarmNow();
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.logs.at(-1),['YTM scheduler scheduled_sleep',new Date(f.time).toISOString()]);
  assert.equal(f.logs.filter(x=>x[0]==='YTM scheduler scheduled_sleep').length,1);
});

test('rolling unknown-other allocation advances only on fresh aggregate, stale cannot reset upward and constant consumption remains bounded',async()=>{
  const f=fixture(now('2027-01-01T08:00:00Z'));
  await f.request({action:'configure',settings:base()});
  const obs=()=>({month:'2027-01',limitHours:650,observedUsedHours:100,observedAt:f.time,otherActiveServices:1});
  f.envBudget(obs());
  let report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.limitHours,30);assert.equal(report.budget.allocationHorizonAt,f.time+24*HOUR);
  f.state.budgetMonth='2027-01';f.state.budgetAttempts=120; // entire first tranche
  await f.alarmNow();assert.equal(f.calls.length,0);
  f.advance(24*HOUR);f.envBudget({...obs(),observedUsedHours:139}); // verified combined use, includes other service's 24h
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.anchorAttemptHours,30);assert.equal(report.budget.limitHours,60);
  assert.equal(report.budget.allocationMode,'rolling_24h');assert.equal(report.state,'active');
  f.state.budgetAttempts=220; // 55h total, below current tranche limit60
  f.advance(25*HOUR);
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.observationFresh,false);assert.equal(report.budget.configuredLimitHours,60);
  assert.equal(report.budget.limitHours,59);assert.notEqual(report.state,'budget_reserved');
  f.advance(4*HOUR); // five unreserved hours consume remaining headroom
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.limitHours,55);assert.equal(report.state,'budget_reserved');
  await f.alarmNow();assert.equal(f.calls.length,0);
});
test('late-month rolling allowance respects aggregate emergency reserve and remaining UTC horizon',async()=>{
  const f=fixture(now('2027-01-31T22:00:00Z'));
  await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});
  f.state.budgetMonth='2027-01';f.state.budgetAttempts=1600;
  f.envBudget({month:'2027-01',limitHours:650,observedUsedHours:640,observedAt:f.time,otherActiveServices:1});
  let report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.otherReserveHours,2);assert.equal(report.budget.availableNewAttemptHours,2.5);
  assert.equal(report.budget.limitHours,402.5);assert.equal(report.budget.allocationHorizonAt,now('2027-02-01T00:00:00Z'));
  f.advance(MIN);
  f.envBudget({month:'2027-01',limitHours:650,observedUsedHours:649,observedAt:f.time,otherActiveServices:1});
  report=await (await f.request({action:'status'})).json();
  assert.equal(report.budget.availableNewAttemptHours,0);
  assert.equal(report.budget.limitHours,400);assert.equal(report.state,'budget_reserved');await f.alarmNow();assert.equal(f.calls.length,0);
});

test('reserved control-only alarms resume autonomously after a trusted environment update',async()=>{
  const f=fixture(now('2027-01-01T07:40:00Z'));
  await f.request({action:'configure',settings:base()});
  const observation={month:'2027-01',limitHours:0,observedUsedHours:10,observedAt:f.time,otherActiveServices:1};
  f.envBudget(observation);
  await f.alarmNow();assert.equal(f.calls.length,0);
  // Planned wake takes precedence over the hourly check.
  assert.equal(f.alarm,now('2027-01-01T07:55:00Z'));
  f.set(f.alarm);f.restart();await f.alarmNow();assert.equal(f.calls.length,0);
  assert.equal(f.alarm,f.time+HOUR);
  f.envBudget({...observation,observedAt:f.time+MIN,observedUsedHours:10.25,limitHours:650});
  f.restart();f.set(f.alarm);await f.alarmNow();assert.equal(f.calls.length,1);
  assert.equal(f.state.budgetPolicy.channel,'worker_operator_env');
  assert.equal(f.alarm,f.time+12*MIN);
});
test('paused scheduled wake rechecks control only; removing signer disarms existing alarm',async()=>{
  const f=fixture(now('2027-01-01T07:40:00Z'));
  await f.request({action:'configure',settings:base()});
  f.pause();await f.alarmNow();assert.equal(f.calls.length,0);
  assert.equal(f.alarm,now('2027-01-01T07:55:00Z'));
  f.set(f.alarm);f.restart();await f.alarmNow();assert.equal(f.calls.length,0);
  assert.equal(f.alarm,f.time+HOUR);
  f.removeSigner();f.restart();f.set(f.alarm);await f.alarmNow();
  assert.equal(f.alarm,undefined);assert.equal(f.calls.length,0);
});

test('operator observation emits only fixed passive alarm evidence once even after restart',async()=>{
  const f=fixture(now('2027-01-01T08:00:00Z'));
  await f.request({action:'configure',settings:base()});
  const observedAt=f.time;
  f.envBudget({month:'2027-01',limitHours:650,observedUsedHours:32,observedAt,otherActiveServices:1});
  await f.request({action:'status'});assert.equal(f.logs.length,0);
  await f.alarmNow();
  assert.deepEqual(f.logs.filter(x=>x[0]==='YTM scheduler budget observation'),[['YTM scheduler budget observation',new Date(observedAt).toISOString(),'rolling_24h']]);
  f.restart();f.advance(12*MIN);await f.alarmNow();
  assert.equal(f.logs.filter(x=>x[0]==='YTM scheduler budget observation').length,1);
});

test('UTC month rollback cannot overwrite charged attempts or older operator evidence',async()=>{const f=fixture(now('2027-01-01T02:00:00Z'));await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});f.state.budgetMonth='2027-01';f.state.budgetAttempts=880;const jan={month:'2027-01',limitHours:650,observedUsedHours:10,observedAt:f.time,otherActiveServices:0};assert.equal((await f.request({action:'budget_configure',budget:jan})).status,200);const old={month:'2026-12',limitHours:650,observedUsedHours:0,observedAt:now('2026-12-31T23:59:00Z'),otherActiveServices:0};f.set(old.observedAt);f.envBudget(old);f.restart();await f.alarmNow();assert.equal(f.calls.length,0);assert.equal(f.state.budgetMonth,'2027-01');assert.equal(f.state.budgetAttempts,880);assert.equal(f.state.budgetPolicy.month,'2027-01');const blocked=await(await f.request({action:'status'})).json();assert.equal(blocked.budget.clockRollback,true);assert.equal(blocked.budget.reserved,true);assert.equal(blocked.budget.plannedRemainingAttemptHours,null);assert.equal(blocked.budget.remainingAttemptBudgetHours,null);assert.equal(blocked.budget.estimatedExhaustAt,null);assert.equal(blocked.budget.estimatedShortfallHours,null);assert.equal((await f.request({action:'budget_configure',budget:old})).status,400);f.set(jan.observedAt-60000);await f.alarmNow();assert.equal(f.calls.length,0);const future=await(await f.request({action:'status'})).json();assert.equal(future.budget.clockRollback,true);assert.equal(future.budget.observationFresh,false);f.set(jan.observedAt);await f.alarmNow();assert.equal(f.calls.length,1);assert.equal(f.state.budgetMonth,'2027-01');assert.equal(f.state.budgetAttempts,881);});

test('2027 default Israel DST nights preserve contiguous overnight cutoff, on-demand activity and restart-safe prewake',async()=>{
  for(const [name,before,firstCut,cut,preWake] of [
    ['spring','2027-03-25T22:59:00Z','2027-03-25T23:00:00Z','2027-03-25T23:00:00Z','2027-03-26T06:55:00Z'],
    ['autumn','2027-10-30T21:59:00Z','2027-10-30T22:00:00Z','2027-10-30T23:00:00Z','2027-10-31T07:55:00Z']
  ]){
    const f=fixture(now(before)),wake=now(preWake);
    assert.equal((await f.request({action:'configure',settings:base()})).status,200);
    await f.alarmNow();assert.equal(f.calls.length,1);
    f.set(now(firstCut));const end=await(await f.request({action:'status'})).json();
    // On a repeated 01:00, end on the later occurrence (the existing
    // contiguous fold policy); never create a second start.
    assert.equal(end.active,name==='autumn');assert.equal(end.nextWakeAt,wake);
    if(name==='autumn'){await f.alarmNow();assert.equal(f.calls.length,1);}
    f.set(now(cut));f.restart();await f.alarmNow();
    assert.equal(f.calls.length,1);assert.equal(f.alarm,wake);
    assert.equal((await(await f.request({action:'status'})).json()).state,'sleep');
    f.set(wake-5*MIN);assert.equal((await f.request({action:'activity'})).status,200);assert.equal(f.alarm,wake);
    f.restart();await f.alarmNow();assert.equal(f.calls.length,1);
    f.set(wake);await Promise.all([f.alarmNow(),f.alarmNow()]);
    assert.equal(f.calls.length,1,'genuine recently observed activity avoids redundant scheduled wake');
    assert.equal(f.alarm,wake+7*MIN);f.restart();f.set(f.alarm);
    await Promise.all([f.alarmNow(),f.alarmNow()]);assert.equal(f.calls.length,2);
    assert.equal(f.state.budgetAttempts,2);
  }
});
