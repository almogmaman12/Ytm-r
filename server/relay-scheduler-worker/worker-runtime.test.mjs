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
  const start=(publicHex,pause='')=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-fixture-ed25519',modules:true,scriptPath:worker,compatibilityDate:'2026-12-25',
    durableObjects:{RELAY_SCHEDULER:{className:'Scheduler',useSQLite:true}},resourcePersistencePath:dir,
    bindings:{SCHEDULER_ED25519_PUBLIC_KEY:publicHex,SCHEDULER_HMAC_KEY:legacy,SCHEDULER_FORCE_PAUSE:pause},telemetry:{enabled:false}}));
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
    await mf.dispose();mf=start('');
    assert.equal((await send({hmac:true})).status,401);
    assert.equal((await send()).status,401);
  }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
