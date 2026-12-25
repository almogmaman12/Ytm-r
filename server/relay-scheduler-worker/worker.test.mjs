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
  let state,alarm,at=time,claims=0,calls=[];
  const ctx={storage:{
    get:async key=>{assert.equal(key,'state');return state&&structuredClone(state);},
    transaction:async fn=>{
      let next=state,nextAlarm=alarm;
      await fn({put:async(k,v)=>{assert.equal(k,'state');next=structuredClone(v);},setAlarm:async v=>{nextAlarm=v;},deleteAlarm:async()=>{nextAlarm=undefined;}});
      state=next;alarm=nextAlarm;claims++;
    }
  }};
  const Class=createSchedulerClass({clock:()=>at,random:()=>0.5,fetchImpl:async (target,opts)=>{
    calls.push({target,opts});
    const result=results.shift()||'ok';
    if(result==='network_error')throw Error('synthetic');
    return new Response(result==='ok'?'ok':'synthetic',{status:result==='ok'?200:503});
  }});
  const env={SCHEDULER_HMAC_KEY:key};
  let scheduler=new Class(ctx,env);
  return {get state(){return state},get alarm(){return alarm},get calls(){return calls},get claims(){return claims},
    get time(){return at},advance(ms){at+=ms},set(ms){at=ms},restart(){scheduler=new Class(ctx,env)},pause(){env.SCHEDULER_FORCE_PAUSE='1'},resume(){delete env.SCHEDULER_FORCE_PAUSE},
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
  assert.equal(f.alarm,now('2027-01-01T00:00:00Z'));
  f.restart();
  const result=await f.request({action:'configure',settings:{...base(),alwaysAwake:true}});
  const status=await result.json();
  assert.equal(status.state,'budget_reserved');
  assert.equal(status.budget.estimatedAttemptHours,220);
  assert.equal(status.budget.attempts,880);
  await f.alarmNow();assert.equal(f.calls.length,1);assert.equal(f.alarm,now('2027-01-01T00:00:00Z'));
  f.set(f.alarm);await f.alarmNow();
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
  f.pause();await f.alarmNow();assert.equal(f.calls.length,0);assert.equal(f.alarm,undefined);
  const report=await (await f.request({action:'status'})).json();assert.equal(report.state,'workspace_paused');assert.equal(report.settings.alwaysAwake,true);assert.equal(report.workspacePaused,true);assert.equal(report.nextCheckAt,null);
  const r=await (await f.request({action:'configure',settings:{...base(),alwaysAwake:true,override:'3h'}})).json();assert.equal(r.state,'workspace_paused');assert.equal(f.alarm,undefined);assert.equal(f.state.settings.overrideUntil,f.time+3*HOUR);
  f.restart();await f.alarmNow();assert.equal(f.calls.length,0);assert.equal(f.alarm,undefined);
  f.resume();const resumed=await (await f.request({action:'status'})).json();assert.equal(resumed.state,'active');assert.equal(resumed.workspacePaused,false);assert(Number.isFinite(f.alarm));
});
