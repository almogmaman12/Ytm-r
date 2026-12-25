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
