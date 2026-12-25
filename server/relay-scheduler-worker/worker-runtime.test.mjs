import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('actual workerd SQLite Durable Object persists disabled configuration, nonce and no alarm across restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ytmr-scheduler-runtime-'));
  const key='a'.repeat(64),worker=join(dirname(fileURLToPath(import.meta.url)),'worker.mjs');
  const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-fixture',modules:true,scriptPath:worker,compatibilityDate:'2026-12-25',
    durableObjects:{RELAY_SCHEDULER:{className:'Scheduler',useSQLite:true}},resourcePersistencePath:dir,
    bindings:{SCHEDULER_HMAC_KEY:key},telemetry:{enabled:false}}));
  let mf=start();
  const send=(body,nonce=randomBytes(16).toString('hex'),timestamp=String(Date.now()))=>{
    const raw=JSON.stringify(body),hash=createHash('sha256').update(raw).digest('hex');
    const mac=createHmac('sha256',Buffer.from(key,'hex')).update('ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+timestamp+'\n'+nonce+'\n'+hash).digest('hex');
    return mf.dispatchFetch('https://scheduler.example/internal/schedule',{method:'POST',headers:{'content-type':'application/json','x-scheduler-timestamp':timestamp,'x-scheduler-nonce':nonce,'x-scheduler-signature':mac},body:raw});
  };
  try{
    const bad=await mf.dispatchFetch('https://scheduler.example/internal/schedule',{method:'POST',body:'{}'});assert.equal(bad.status,401);
    const status=await send({action:'status'});assert.equal(status.status,200);assert.equal((await status.json()).state,'disabled');
    const opts={enabled:false,alwaysAwake:false,resourceSaving:true,days:Array.from({length:7},()=>({enabled:true,start:'10:00',end:'01:00'})),override:null};
    opts.days[0].start='09:30';
    const nonce=randomBytes(16).toString('hex'),timestamp=String(Date.now()),body={action:'configure',settings:opts};
    const configured=await send(body,nonce,timestamp);assert.equal(configured.status,200);assert.equal((await configured.json()).settings.days[0].start,'09:30');
    await mf.dispose();mf=start();
    const read=await send({action:'status'});assert.equal(read.status,200);const report=await read.json();assert.equal(report.state,'disabled');assert.equal(report.settings.days[0].start,'09:30');assert.equal(report.nextWakeAt,null);assert.equal(report.lastKeepAliveAt,null);
    const replay=await send(body,nonce,timestamp);assert.equal(replay.status,409);
  }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});

test('actual workerd verifies Ed25519, rejects legacy downgrade and tamper, retains replay across restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ytmr-scheduler-ed25519-'));
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const rawPublic=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex');
  const legacy='b'.repeat(64),worker=join(dirname(fileURLToPath(import.meta.url)),'worker.mjs');
  const start=(publicHex,pause='',operatorBudget='')=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-fixture-ed25519',modules:true,scriptPath:worker,compatibilityDate:'2026-12-25',
    durableObjects:{RELAY_SCHEDULER:{className:'Scheduler',useSQLite:true}},resourcePersistencePath:dir,
    bindings:{SCHEDULER_ED25519_PUBLIC_KEY:publicHex,SCHEDULER_HMAC_KEY:legacy,SCHEDULER_FORCE_PAUSE:pause,SCHEDULER_OPERATOR_BUDGET_JSON:operatorBudget},telemetry:{enabled:false}}));
  let mf=start(rawPublic);
  const send=({body={action:'status'},nonce=randomBytes(16).toString('hex'),timestamp=String(Date.now()),hmac=false,tamper=false,badKey=false}={})=>{
    const raw=JSON.stringify(body),hash=createHash('sha256').update(raw).digest('hex');
    const input='ytmr-scheduler-v1\nPOST\n/internal/schedule\n'+timestamp+'\n'+nonce+'\n'+hash;
    const signature=hmac?createHmac('sha256',Buffer.from(legacy,'hex')).update(input).digest('hex'):sign(null,Buffer.from(input),badKey?generateKeyPairSync('ed25519').privateKey:privateKey).toString('hex');
    return mf.dispatchFetch('https://scheduler.example/internal/schedule',{method:'POST',headers:{'content-type':'application/json','x-scheduler-timestamp':timestamp,'x-scheduler-nonce':nonce,'x-scheduler-signature':signature},body:tamper?JSON.stringify({action:'activity'}):raw});
  };
  try{
    assert.equal((await send({hmac:true})).status,401);
    assert.equal((await send({badKey:true})).status,401);
    assert.equal((await send({tamper:true})).status,401);
    assert.equal((await send({timestamp:String(Date.now()-100000)})).status,401);
    const nonce=randomBytes(16).toString('hex'),timestamp=String(Date.now());
    const ok=await send({nonce,timestamp});assert.equal(ok.status,200);assert.equal((await ok.json()).state,'disabled');
    const observedAt=Date.now(),budget={month:new Date(observedAt).toISOString().slice(0,7),limitHours:20,observedUsedHours:555.82,observedAt};
    const capped=await send({body:{action:'budget_configure',budget}});assert.equal(capped.status,200);assert.equal((await capped.json()).budget.limitHours,20);
    await mf.dispose();mf=start(rawPublic,'1');
    assert.equal((await send({nonce,timestamp})).status,409);
    const persisted=await send();assert.equal(persisted.status,200);const report=await persisted.json();assert.equal(report.budget.limitHours,20);assert.equal(report.budget.observedWorkspaceUsedHours,555.82);assert.equal(report.workspacePaused,true);
    // Disabled scheduling remains disabled during a runtime pause; no alarm
    // or application database is exercised by any of this fixture's requests.
    assert.equal(report.state,'disabled');assert.equal(report.nextCheckAt,null);
    const freshAt=Date.now();
    const adaptive={month:new Date(freshAt).toISOString().slice(0,7),limitHours:20,observedUsedHours:556,observedAt:freshAt,
      otherActiveServices:1,otherAllocation:{observedAt:freshAt,otherUsedHours:100,remainingAllocatedHours:0,basis:'verified_per_service'}};
    const updated=await send({body:{action:'budget_configure',budget:adaptive}});assert.equal(updated.status,200);
    const adaptiveReport=await updated.json();assert.equal(adaptiveReport.budget.source,'operator_adaptive');
    assert.equal(adaptiveReport.budget.limitHours,20);assert.equal(adaptiveReport.budget.otherReserveHours,0);
    assert.equal(adaptiveReport.state,'disabled');assert.equal(adaptiveReport.nextCheckAt,null);
    await mf.dispose();mf=start(rawPublic,'1');
    const adaptivePersisted=await (await send()).json();assert.equal(adaptivePersisted.budget.source,'operator_adaptive');
    assert.equal(adaptivePersisted.budget.limitHours,20);assert.equal(adaptivePersisted.workspacePaused,true);
    const envAt=Date.now(),envBudget={month:new Date(envAt).toISOString().slice(0,7),limitHours:20,observedUsedHours:556.25,observedAt:envAt,otherActiveServices:0};
    await mf.dispose();mf=start(rawPublic,'1',JSON.stringify(envBudget));
    const envReport=await (await send()).json();assert.equal(envReport.budget.observationChannel,'worker_operator_env');
    assert.equal(envReport.budget.limitHours,20);assert.equal(envReport.budget.observedWorkspaceUsedHours,556.25);
    assert.equal(envReport.workspacePaused,true);assert.equal(envReport.nextCheckAt,null);
    await mf.dispose();mf=start(rawPublic,'1',JSON.stringify(envBudget,null,2));
    const envPersisted=await (await send()).json();assert.equal(envPersisted.budget.observedAt,envAt);
    assert.equal(envPersisted.budget.limitHours,20);assert.equal(envPersisted.lastKeepAliveAt,null);
    // Real SQLite DO persists the paused enabled configuration and a
    // finite control-check schedule across restart, with no liveness.
    const on={enabled:true,alwaysAwake:true,resourceSaving:true,days:Array.from({length:7},()=>({enabled:true,start:'10:00',end:'01:00'})),override:null};
    const paused=await (await send({body:{action:'configure',settings:on}})).json();
    assert.equal(paused.state,'workspace_paused');assert(paused.nextCheckAt>Date.now());
    assert(paused.nextCheckAt<=Date.now()+60*60_000);assert.equal(paused.lastKeepAliveAt,null);
    await mf.dispose();mf=start(rawPublic,'1',JSON.stringify(envBudget));
    const stillPaused=await (await send()).json();assert.equal(stillPaused.state,'workspace_paused');
    assert(stillPaused.settings.enabled);assert(stillPaused.nextCheckAt>Date.now());
    assert(stillPaused.nextCheckAt<=Date.now()+60*60_000);assert.equal(stillPaused.lastKeepAliveAt,null);
    await mf.dispose();mf=start('');
    assert.equal((await send({hmac:true})).status,401);
    assert.equal((await send()).status,401);
  }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
