'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {PGlite}=require('@electric-sql/pglite');
const {Readable}=require('node:stream');
const crypto=require('node:crypto');
const {createPortableServices}=require('./cloud-service-binding');
const {initializeLegacyRelayServices,initializePortableRelayServices}=require('./relay-service-startup');
const {operations}=require('./cloud-operations');
const {migration}=require('./cloud-portable');
const {inventory}=require('./cloud-checkpoints');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {roomKey}=require('./calendar-neon');
const token='synthetic-owner-abcdefghijkl',scope=roomKey(token),foreign='b'.repeat(64),secret='synthetic-fixture-secret';
const device={id:'0123456789abcdef',hash:'c'.repeat(64),token,name:'Synthetic',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
async function backup(service,message){
  const body=Buffer.from(JSON.stringify(message)),ts=String(Date.now()),nonce=crypto.randomBytes(16).toString('hex');
  const hash=crypto.createHash('sha256').update(body).digest('hex');
  const proof=crypto.createHmac('sha256',secret).update('companion-backup|'+ts+'|'+nonce+'|'+hash).digest('hex');
  const req=Readable.from([body]);req.method='POST';req.headers={'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof};
  let status,data;
  await service.handle(req,{writeHead(code){status=code;},end(text){data=JSON.parse(text);}});
  return {status,data};
}
async function fixture(name,t){
  const pg=['Neon','Supabase'].includes(name),db=pg?new PGlite():new DatabaseSync(':memory:');
  t.after(()=>db.close());
  // Provision explicitly in the disposable fixture before binding services.
  // Service initialization may never issue DDL through rawQuery.
  const run=async batch=>{
    if(pg)return db.transaction(async tx=>{const rows=[];for(const {sql,params} of batch)rows.push((await tx.query(sql,params)).rows);return rows;});
    db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}
    catch(e){db.exec('ROLLBACK');throw e;}
  };
  await run(pg?postgresRecoveryMigration():migration(undefined,name==='Cloudflare D1'?'d1':'turso'));
  let raw=0,checks=0,rejectSchema=false;
  const coverage=require('./cloud-native-coverage-fixture');
  const backend=coverage.enabled?await coverage.nativeRun(db,name):run;
  const api=operations(name,backend);
  const named=coverage.enabled?Object.fromEntries(Object.entries(api).map(([method,fn])=>
    [method,(...args)=>coverage.context.run(method,()=>fn(...args))])):api;
  const config={operations:named,pcCode:()=>secret,calendarSecure:()=>true,leases:true,isOnline:()=>true,
    onRawQuery:()=>{raw++;},verifyExistingSchema:async()=>{
      checks++;if(rejectSchema)return false;
      const state=await inventory({provider:pg?'postgres':name==='Cloudflare D1'?'d1':'turso',run});
      return Object.keys(state.digests).length===18;
    }};
  return {config,raw:()=>raw,checks:()=>checks,failSchema:()=>{rejectSchema=true;},named};
}
const startup=initializePortableRelayServices;
for(const name of ['Neon','Supabase','Cloudflare D1','Turso'])test('all portable service constructors and operations on '+name,async t=>{
  const f=await fixture(name,t),s=createPortableServices(f.config);
  await f.named.insertDevice(device); // synthetic fixture setup, not startup
  assert.deepEqual(await startup(s),[device]);
  assert.equal(f.checks(),9);
  assert.deepEqual(await s.cloudDevices.lookup(device.id),device);
  await s.cloudDevices.setAccess(device.id,'calendar',true);
  assert.equal((await s.cloudDevices.lookup(device.id)).calendar,true);
  const snapshot={at:Date.now(),events:[{title:'Synthetic'}]};
  await s.cloudCalendar.writeSnapshot(scope,snapshot);
  assert.deepEqual(await s.cloudCalendar.loadSnapshots(),[[scope,snapshot]]);
  assert.deepEqual(await s.cloudCalendar.vapid({synthetic:'key'}),{synthetic:'key'});
  await s.cloudCalendar.subscribe('https://example.invalid/synthetic',scope,'test-key',{auth:'fake'});
  assert.equal((await s.cloudCalendar.loadSubscriptions('test-key'))[0].roomKey,scope);
  await s.activity.record(token,{id:'test',name:'Synthetic'},'paired');
  assert.equal(await s.activity.flush(),true);
  assert.equal((await s.activity.list(token)).length,1);
  assert.equal((await s.activity.list('foreign-owner')).length,0);
  const {share}=await s.aiShares.manage(scope,{action:'create',source:'0123456789abcdef0123456789abcdef',mode:'document',allowOffline:true,consent:true});
  assert.equal((await s.aiShares.sync(scope,{action:'publish',id:share.id,configVersion:share.configVersion,paragraphs:['Synthetic content']})).revision,1);
  assert.equal((await s.aiShares.manage(foreign,{action:'list'})).shares.length,0);
  assert.equal((await backup(s.companionBackup,{action:'put',token,envelope:'YWJj'})).status,200);
  assert.equal((await backup(s.companionBackup,{action:'get',token})).data.envelope,'YWJj');
  assert.equal((await backup(s.companionBackup,{action:'get',token:'other-synthetic-abcdefghijkl'})).status,404);
  await s.phoneLayout.save(scope,layout);assert.deepEqual((await s.phoneLayout.load(scope)).layout,layout);
  await s.listening.request(scope,'configure',{settings:{enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0}});
  assert.equal((await s.listening.request(scope,'settings',{})).settings.enabled,true);
  s.system.transition(token,'pc',true);assert.equal(await s.system.flush(),true);
  assert((await s.system.history(token)).entries.some(e=>e.kind==='pc_connected'));
  assert.equal((await s.system.usage()).configured,true);
  await s.ops.setPreference(token,{push:true});
  assert.equal(s.ops.preference(token).push,true);
  assert.equal(await s.ops.flush(),true);
  const restarted=createPortableServices(f.config);
  assert.deepEqual(await startup(restarted),[{...device,calendar:true}]);
  assert.equal((await restarted.aiShares.manage(scope,{action:'list'})).shares.length,1);
  assert.equal((await restarted.listening.request(scope,'settings',{})).settings.enabled,true);
  assert.equal(restarted.ops.preference(token).push,true);
  assert.equal(f.raw(),0,'no constructor or runtime operation used raw SQL');
  f.failSchema();
  await assert.rejects(createPortableServices(f.config).cloudDevices.init([]),/schema not verified/);
  assert.equal(f.raw(),0);
});
test('missing named adapter, missing schema verifier, and unconfirmed verification fail closed',async()=>{
  assert.throws(()=>createPortableServices(),/adapter/);
  const operationsStub=Object.fromEntries(require('./cloud-named-dispatch').methods.map(name=>[name,async()=>{throw Error('must not dispatch');}]));
  assert.throws(()=>createPortableServices({operations:operationsStub}),/dependencies/);
  const service=createPortableServices({operations:operationsStub,pcCode:()=>'',calendarSecure:()=>false,verifyExistingSchema:async()=>undefined});
  await assert.rejects(service.cloudDevices.init([]),/schema not verified/);
});
test('legacy registry retains local-only constructor mode without a database',async()=>{
  const {createApplicationServices,createTelemetryServices}=require('./cloud-service-binding');
  const services=createApplicationServices({query:null,pcCode:()=>'',calendarSecure:()=>false});
  assert.equal(services.cloudDevices,null);
  assert.equal(services.cloudCalendar,null);
  assert.equal(await services.listening.init(),false);
  const telemetry=createTelemetryServices({query:null});
  assert.equal(telemetry.system.query,null);
  assert.equal(telemetry.ops.mode,'memory');
});


test('shared startup preserves legacy ordering and optional failure policy; portable init is strict and never imports files',async()=>{
  const order=[],mark=(name,value)=>async()=>{order.push(name);return value;};
  const services={cloudDevices:{init:async rows=>{order.push('legacy import');assert.equal(rows[0].id,'fixture');return rows;},initExisting:mark('existing devices',[])},cloudCalendar:{init:mark('calendar')},
    phoneLayout:{init:mark('layout')},listening:{init:async()=>{order.push('listening');throw Error('fixture');}},aiShares:{init:mark('AI')},companionBackup:{init:mark('backup')},activity:{init:mark('activity')},system:{init:mark('system',true)},ops:{init:mark('ops',true)}};
  await initializeLegacyRelayServices(services,{existingDevices:[{id:'fixture'}],onDevices:()=>order.push('devices callback'),onCalendar:()=>order.push('calendar callback'),onOptionalFailure:x=>order.push('optional '+x)});
  assert.deepEqual(order,['legacy import','devices callback','calendar','calendar callback','listening','optional listening','AI','backup','activity','system','ops']);
  order.length=0;await assert.rejects(initializePortableRelayServices(services),/fixture/);
  assert.deepEqual(order,['layout','existing devices','calendar','listening']);
  services.listening.init=mark('listening',true);services.system.init=mark('system',false);order.length=0;
  await assert.rejects(initializePortableRelayServices(services),/System initialization unconfirmed/);assert(!order.includes('ops'));assert(!order.includes('legacy import'));
  assert.throws(()=>initializePortableRelayServices(services,{existingDevices:[{id:'fixture'}]}),/verified services only/);
  services.system.init=mark('system',true);services.ops.init=mark('ops',false);order.length=0;
  await assert.rejects(initializePortableRelayServices(services),/Operations initialization unconfirmed/);
  assert(!order.includes('legacy import'));
  order.length=0;await initializeLegacyRelayServices({...services,cloudDevices:null,cloudCalendar:null},{onDevices:()=>{throw Error('unexpected callback');},onCalendar:()=>{throw Error('unexpected callback');}});
  assert.deepEqual(order,['listening','AI','backup','activity','system','ops']);
  const legacyDeviceStore=require('./neon-store').createDeviceStore(()=>{throw Error('unexpected query');});
  await assert.rejects(legacyDeviceStore.initExisting(),/Verified portable schema required/);
});

test('legacy shutdown during an admitted startup step does not cancel the step or admit later work',async()=>{
  let finish,stopping=false,started=false;
  const delayed=new Promise(resolve=>{finish=resolve;});
  const forbidden=async()=>{throw Error('later startup work entered');};
  const services={cloudDevices:{init:async()=>{started=true;await delayed;return [];}},
    cloudCalendar:{init:forbidden},listening:{init:forbidden},aiShares:{init:forbidden},companionBackup:{init:forbidden},
    activity:{init:forbidden},system:{init:forbidden},ops:{init:forbidden}};
  const work=initializeLegacyRelayServices(services,{shouldContinue:()=>!stopping,onDevices:forbidden,onCalendar:forbidden});
  assert(started);stopping=true;finish();
  await assert.rejects(work,/Relay startup stopped/);
  started=false;
  await assert.rejects(initializeLegacyRelayServices(services,{shouldContinue:()=>false}),/Relay startup stopped/);
  assert.equal(started,false);
});

test('shutdown WebSocket drain keeps a bounded persistence window, with no graceful-client termination',async()=>{
  const {closeRelaySockets}=require('./relay-service-startup');
  for(const graceful of [true,false]){
    let timeout,cleared=0,termination=0,onClose,closeArgs=[];
    const clock={setTimeout(fn,ms){assert.equal(ms,500);timeout=fn;return fn;},clearTimeout(fn){assert.equal(fn,timeout);cleared++;}};
    const client={close(...args){closeArgs=args;},terminate(){termination++;}};
    const wss={clients:new Set([client]),close(fn){onClose=fn;}};
    const drain=closeRelaySockets(wss,{clock});
    assert.deepEqual(closeArgs,[1001,'server restarting']);
    if(graceful){wss.clients.delete(client);onClose();}else timeout();
    assert.equal(await drain,graceful);assert.equal(cleared,1);
    assert.equal(termination,graceful?0:1);
    if(!graceful)onClose(); // Late callback cannot repeat termination.
    assert.equal(termination,graceful?0:1);
  }
});

test('shutdown WebSocket close callback error cannot be reported as graceful',async()=>{
  const {closeRelaySockets}=require('./relay-service-startup');
  let terminated=0;
  const client={close(){},terminate(){terminated++;}};
  const wss={clients:new Set([client]),close(fn){fn(Error('unconfirmed close'));}};
  assert.equal(await closeRelaySockets(wss),false);assert.equal(terminated,1);
});

test('relay shutdown tracks admitted async work without retaining payloads, defers bounded flush, and never cancels or replays',async()=>{
  const {createRelayWorkDrain}=require('./relay-service-startup');
  const timers=new Map();let next=0;
  const clock={setTimeout(fn,ms){assert(ms<=1200);timers.set(++next,fn);return next;},clearTimeout(id){timers.delete(id);}};
  const drain=createRelayWorkDrain({clock}),zero={connection:0,socketMessage:0,dataHttp:0};
  assert.deepEqual(await drain.waitForSettled(),{settled:true,pending:zero});assert.equal(timers.size,0);
  const marker='private synthetic request content';
  assert.equal(drain.track('dataHttp',()=>marker),marker);
  assert.throws(()=>drain.track('dataHttp',()=>{throw Error(marker);}),/private synthetic/);
  assert.deepEqual(drain.snapshot(),zero);
  let accept,finish,fail;
  const conn=drain.track('connection',()=>new Promise(r=>accept=r));
  const emitter={secret:marker,handle:drain.wrap('socketMessage',async function(value){assert.equal(this.secret,marker);assert.equal(value,marker);return new Promise((r,j)=>{finish=r;fail=j;});})};
  let handled=0;
  const msg=emitter.handle(marker);const rejected=assert.rejects(msg,/private synthetic/);
  const http=drain.track('dataHttp',async()=>{handled++;return await conn;});
  assert.deepEqual(drain.snapshot(),{connection:1,socketMessage:1,dataHttp:1});
  const bounded=drain.waitForSettled();assert.equal(timers.size,1);
  [...timers.values()][0]();
  assert.deepEqual(await bounded,{settled:false,pending:{connection:1,socketMessage:1,dataHttp:1}});
  assert.equal(timers.size,0);assert.equal(handled,1);assert(!JSON.stringify(drain.snapshot()).includes(marker));
  const later=drain.waitForSettled();
  accept(17);assert.equal(await http,17);assert.equal(await conn,17);assert.equal(timers.size,1);
  fail(Error(marker));await rejected;
  assert.deepEqual(await later,{settled:true,pending:zero});assert.equal(timers.size,0);assert.equal(handled,1);
  assert.equal(typeof finish,'function');assert.throws(()=>drain.track('arbitrary',()=>{}),/Invalid relay drain/);
  assert.throws(()=>drain.waitForSettled(1201),/timeout/);
});

test('wake local-work fence rejects ABA drain, in-flight work and foreign/forged tokens without cancelling any callback',async()=>{
  const {createRelayWorkDrain}=require('./relay-service-startup');
  const drain=createRelayWorkDrain(),other=createRelayWorkDrain();
  const first=drain.captureIdleFence();
  assert.ok(first);assert.equal(drain.isIdleFenceCurrent(first),true);
  assert.equal(other.isIdleFenceCurrent(first),false);assert.equal(drain.isIdleFenceCurrent(Object.freeze(Object.create(null))),false);
  assert.equal(drain.isIdleFenceCurrent(JSON.parse(JSON.stringify(first))),false);
  let executed=0;
  assert.equal(drain.track('socketMessage',()=>++executed),1);
  assert.equal(drain.isIdleFenceCurrent(first),false,'completed work invalidates even when both snapshots are zero');
  const second=drain.captureIdleFence();assert.notEqual(first,second);
  let finish;
  const pending=drain.track('dataHttp',()=>new Promise(r=>{finish=r}));
  assert.equal(drain.captureIdleFence(),null);
  assert.equal(drain.isIdleFenceCurrent(second),false);
  assert.equal(drain.isIdleFenceCurrent(null),false);
  finish('payload');assert.equal(await pending,'payload');
  const third=drain.captureIdleFence();assert.ok(third);assert.notEqual(second,third);
  assert.throws(()=>drain.track('connection',()=>{throw Error('callback failed');}),/callback failed/);
  assert.equal(drain.isIdleFenceCurrent(third),false);
  const fourth=drain.captureIdleFence();
  await assert.rejects(drain.track('connection',async()=>{throw Error('async callback failed');}),/async callback failed/);
  assert.equal(drain.isIdleFenceCurrent(fourth),false);
  assert.equal(drain.isIdleFenceCurrent(drain.captureIdleFence()),true);
  assert.deepEqual(drain.snapshot(),{connection:0,socketMessage:0,dataHttp:0});
  assert.equal(executed,1);
});

test('calendar subscription startup retry replaces a revoked endpoint and never publishes an incomplete load',()=>{
  const {replaceCalendarSubscriptions}=require('./relay-service-startup');
  const push=require('./calendar-push'),now=1700000000000,scope='a'.repeat(64);
  const removed='https://fcm.googleapis.com/fcm/send/old-fixture',kept='https://fcm.googleapis.com/fcm/send/new-fixture';
  const marker='c'.repeat(64),target=new Map();
  replaceCalendarSubscriptions(target,[{url:removed,roomKey:scope},{url:kept,roomKey:scope,sent:{[marker]:now}}],push,()=>now);
  assert.equal(target.size,2);assert.equal(target.get(kept).sent.get(marker),now);
  assert.throws(()=>replaceCalendarSubscriptions(target,null,push),/unconfirmed/);
  assert.equal(target.size,2);
  replaceCalendarSubscriptions(target,[{url:kept,roomKey:scope,sent:{[marker]:now}}],push,()=>now);
  assert.equal(target.size,1);assert(!target.has(removed));
  assert.equal(target.get(kept).sent.get(marker),now);
  replaceCalendarSubscriptions(target,[],push,()=>now);assert.equal(target.size,0);
});

test('calendar cache startup retry re-reads authoritative snapshots without reviving missing data or writing deletes',async()=>{
  const {createCalendarCache}=require('./calendar-cache'),{roomKey}=require('./calendar-neon');
  const now=1700000000000,first='fixture-one',second='fixture-two';
  let rows=[[roomKey(first),{at:now,items:[{title:'Old'}]}],[roomKey(second),{at:now,items:[{title:'Kept'}]}]],fail=false,writes=0;
  const cloud={loadSnapshots:async()=>{if(fail)throw Error('fixture unavailable');return structuredClone(rows);},
    writeSnapshot:async()=>{writes++;throw Error('unexpected reload write');}};
  const cache=createCalendarCache('unused',{cloud,now:()=>now});
  await cache.init();assert.equal(cache.get(first).items[0].title,'Old');
  fail=true;await assert.rejects(cache.init(),/unavailable/);assert.equal(cache.get(first).items[0].title,'Old');
  fail=false;rows=[rows[1]];await cache.init();
  assert.equal(cache.get(first),null);assert.equal(cache.get(second).items[0].title,'Kept');
  await cache.flush();assert.equal(writes,0);
  cache.put(second,{at:now+1,items:[{title:'Pending'}]});
  await cache.flush();await assert.rejects(cache.init(),/pending changes/);
  assert.equal(cache.get(second).items[0].title,'Pending');assert.equal(writes,1);
});

test('calendar cache never reports a known rejected snapshot saved, does not retry it, and accepts subsequent fresh snapshots',async()=>{
 const {createCalendarCache,TTL}=require('./calendar-cache'),{roomKey}=require('./calendar-neon');
 const token='synthetic-room',other='synthetic-other',calls=[],status=[];let now=1700000000000,mode='reject';
 const cloud={loadSnapshots:async()=>[[roomKey(token),{at:now-1,items:[{title:'Previously confirmed'}]}]],
  writeSnapshot:async(key,value)=>{calls.push({key,value});if(!value)return {status:'absent'};if(mode==='lost')throw Error('unconfirmed');
    return {status:mode==='reject'?'not_applied':'persisted'};}};
 const cache=createCalendarCache('unused',{cloud,now:()=>now,onStatus:(k,ok)=>status.push([k,ok]),warn:()=>{}});
 await cache.init();assert.equal(cache.diagnostics(token).savedAt,now-1);
 const rejected={at:now,items:[{title:'Known rejected'}]};
 cache.put(token,rejected);assert.equal(await cache.flush(),false);
 assert.deepEqual(cache.diagnostics(token),{mode:'neon',at:now,count:1,savedAt:null,pending:false,writeFailed:true});
 for(let i=0;i<10;i++){cache.sweep();cache.put(token,rejected);assert.equal(await cache.flush(),false);}
 assert.equal(calls.length,1);assert.deepEqual(status,[[roomKey(token),false]]);
 // A new actual snapshot is not blocked by the previous no-op.
 mode='accept';now++;
 cache.put(token,{at:now,items:[{title:'Fresh'}]});assert.equal(await cache.flush(),true);
 assert.equal(cache.diagnostics(token).savedAt,now);assert.equal(cache.diagnostics(token).writeFailed,false);
 assert.equal(calls.length,2);assert.deepEqual(status,[[roomKey(token),false],[roomKey(token),true]]);
 // A rejected cache can expire without accidentally deleting an unseen
 // authoritative snapshot which caused its rejection.
 mode='reject';cache.put(other,{at:now,items:[{title:'Other'}]});assert.equal(await cache.flush(),false);
 now+=TTL+1;cache.get(other);await cache.flush();
 assert.equal(calls.filter(x=>x.key===roomKey(other)).length,1);
 assert.equal(cache.diagnostics(other).at,null);
 // Confirmed removal remains explicit and may delete the authoritative row.
 cache.remove(other);await cache.flush();assert.equal(calls.at(-1).key,roomKey(other));assert.equal(calls.at(-1).value,null);
 // An ambiguous transport failure is not converted to known rejection.
 mode='lost';cache.put(other,{at:now,items:[{title:'Ambiguous'}]});assert.equal(await cache.flush(),false);
 assert.equal(cache.diagnostics(other).pending,true);assert.equal(cache.diagnostics(other).savedAt,null);
});

test('calendar cache distinguishes implicit expiry from explicit removal while rejected write is in flight',async()=>{
 const {createCalendarCache,TTL}=require('./calendar-cache'),{roomKey}=require('./calendar-neon');
 for(const explicit of [false,true]){
   let now=1700000000000,resolveWrite;const token='synthetic-room',calls=[];
   const cloud={loadSnapshots:async()=>[],writeSnapshot:(key,value)=>{
     calls.push({key,value});
     if(value)return new Promise(resolve=>{resolveWrite=resolve;});
     return Promise.resolve({status:'absent'});
   }};
   const cache=createCalendarCache('unused',{cloud,now:()=>now,warn:()=>{}});
   await cache.init();cache.put(token,{at:now,items:[{title:'Deferred write'}]});
   const pending=cache.flush();assert.equal(calls.length,1);
   if(explicit)cache.remove(token);
   else{now+=TTL+1;assert.equal(cache.get(token),null);}
   resolveWrite({status:'not_applied'});
   assert.equal(await pending,false);
   assert.equal(calls.length,explicit?2:1,'only an explicit removal may delete an unseen authoritative row');
   if(explicit)assert.deepEqual(calls[1],{key:roomKey(token),value:null});
   cache.sweep();await cache.flush();
   assert.equal(calls.length,explicit?2:1,'no implicit retry after resolution');
 }
});

test('calendar cache flush remains incomplete when an unrelated snapshot succeeds while a rejection remains',async()=>{
 const {createCalendarCache}=require('./calendar-cache'),{roomKey}=require('./calendar-neon');
 const now=1700000000000;
 const cloud={loadSnapshots:async()=>[],writeSnapshot:async(key)=>({status:key===roomKey('rejected')?'not_applied':'persisted'})};
 const cache=createCalendarCache('unused',{cloud,now:()=>now,warn:()=>{}});
 await cache.init();cache.put('rejected',{at:now,items:[{title:'Rejected'}]});assert.equal(await cache.flush(),false);
 cache.put('accepted',{at:now,items:[{title:'Accepted'}]});
 assert.equal(await cache.flush(),false,'global completeness cannot ignore an unrelated rejection');
 assert.equal(cache.diagnostics('accepted').savedAt,now);
 assert.equal(cache.diagnostics('rejected').savedAt,null);
});

test('ambiguous calendar write at expiry stays pending until resolved, then uses a conditional cutoff only',async()=>{
 const {createCalendarCache,TTL}=require('./calendar-cache'),{roomKey}=require('./calendar-neon');
 let now=1700000000000,rejectWrite,resolveRetry;const token='synthetic',calls=[];
 const cloud={loadSnapshots:async()=>[],writeSnapshot:(key,value,cutoff)=>{
   calls.push({key,value,cutoff});
   if(calls.length===1)return new Promise((_,reject)=>{rejectWrite=reject;});
   if(calls.length===2)return new Promise(resolve=>{resolveRetry=resolve;});
   return Promise.resolve({status:cutoff===undefined?'absent':'not_applied'});
 }};
 const cache=createCalendarCache('unused',{cloud,now:()=>now,warn:()=>{}});
 await cache.init();cache.put(token,{at:now,items:[{title:'Deferred'}]});const first=cache.flush();
 now+=TTL+1;assert.equal(cache.get(token),null);rejectWrite(Error('ambiguous acknowledgement'));
 assert.equal(await first,false);assert.equal(cache.diagnostics(token).pending,true);
 assert.equal(calls.length,1);
 cache.sweep();const second=cache.flush();assert.equal(calls.length,2);
 assert.deepEqual(calls[1],calls[0],'retry resolves exact pending snapshot, not deletion');
 resolveRetry({status:'persisted'});assert.equal(await second,true);
 assert.deepEqual(calls[2],{key:roomKey(token),value:null,cutoff:now-TTL});
 // Conditional cleanup is never a confirmed explicit deletion.
 cache.remove(token);assert.equal(await cache.flush(),true);
 assert.deepEqual(calls[3],{key:roomKey(token),value:null,cutoff:undefined});
});
test('explicit calendar removal survives an in-flight conditional expiry and capped eviction does not delete durable rows',async()=>{
 const {createCalendarCache,TTL}=require('./calendar-cache'),{roomKey}=require('./calendar-neon');
 let now=1700000000000,resolveExpiry;const token='synthetic',calls=[];
 const cloud={loadSnapshots:async()=>[[roomKey(token),{at:now,items:[{title:'Previously confirmed'}]}]],writeSnapshot:(key,value,cutoff)=>{
   calls.push({key,value,cutoff});
   if(calls.length===1)return new Promise(resolve=>{resolveExpiry=resolve;});
   return Promise.resolve({status:'absent'});
 }};
 const cache=createCalendarCache('unused',{cloud,now:()=>now,warn:()=>{}});
 await cache.init();now+=TTL+1;assert.equal(cache.get(token),null);const pending=cache.flush();
 assert.deepEqual(calls[0],{key:roomKey(token),value:null,cutoff:now-TTL});
 cache.remove(token);resolveExpiry({status:'not_applied'});assert.equal(await pending,true);
 assert.deepEqual(calls[1],{key:roomKey(token),value:null,cutoff:undefined});
 cache.remove(token);await cache.flush();assert.equal(calls.length,2);
 const capCalls=[],capCloud={loadSnapshots:async()=>Array.from({length:100},(_,i)=>[roomKey('cap-'+i),{at:now,items:[{title:'Cache'}]}]),
  writeSnapshot:async(key,value,cutoff)=>{capCalls.push({key,value,cutoff});return {status:'persisted'};}};
 const capped=createCalendarCache('unused',{cloud:capCloud,now:()=>now,warn:()=>{}});
 await capped.init();capped.put('cap-new',{at:now,items:[{title:'New'}]});assert.equal(await capped.flush(),true);
 assert.equal(capped.get('cap-0'),null);
 assert.equal(capCalls.length,1);assert.equal(capCalls[0].key,roomKey('cap-new'));
});
