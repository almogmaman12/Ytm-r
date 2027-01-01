'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createManager,codec,snapshot}=require('./cloud-manager');
const {budget,storage}=require('./cloud-storage');
const {gunzipSync}=require('node:zlib');
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('confirmed cache, outage recovery, mismatched and ambiguous replicas',async()=>{
  let now=100000000,reads=0,writes=0,fail=false;
  const stores={};
  for(const key of ['redis','kv','d1','turso','supabase']){
    const s=stores[key]=budget(key,key,10,true,()=>now);
    s.access=async(id,value)=>value?s.value=value:s.value;
  }
  const primary={save:async()=>{writes++;if(fail)throw Error('ambiguous');return {updated:now};},
    load:async()=>{reads++;throw Error('offline');}};
  const m=createManager({primary,env:{DATABASE_URL:'secret'},now:()=>now,stores,
    probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
  await m.layout.save('room',layout);await flush();
  assert.equal((await m.report()).pending,0);
  assert(!stores.redis.value.includes('dashboard'));
  assert.deepEqual((await m.layout.load('room')).layout,layout);
  assert.equal(reads,0);
  now+=1000;
  stores.redis.value=stores.kv.value='stale';
  assert.deepEqual((await m.layout.load('room')).layout,layout);
  assert.equal((await m.report()).recoveries,1);
  stores.d1.value=stores.turso.value='stale';
  await assert.rejects(m.layout.load('room'),/offline/);
  await m.layout.save('room',layout);await flush();
  fail=true;
  await assert.rejects(m.layout.save('room',layout),/ambiguous/);
  await assert.rejects(m.layout.load('room'),/offline/);
  assert.equal(writes,3);
});
test('UTC budget and cooldown',async()=>{
  let now=1;
  const s=budget('x','x',2,true,()=>now);
  await assert.rejects(s.run(async()=>{throw Error();}));
  await assert.rejects(s.run(async()=>true));
  assert.equal(s.info().used,1);
  now+=61000;await s.run(async()=>true);
  await assert.rejects(s.run(async()=>true));
  now+=86400000;await s.run(async()=>true);
  assert.equal(s.info().used,1);
});
test('Postgres snapshot preserves bigint, authenticates context and rejects corruption',async()=>{
  const {PGlite}=require('@electric-sql/pglite');
  const db=new PGlite();
  try{
    await db.exec('CREATE TABLE ytmr_example_v1 (id bigint); INSERT INTO ytmr_example_v1 VALUES (9223372036854775807); CREATE TABLE unrelated(id int)');
    const bytes=await snapshot(async sql=>(await db.query(sql)).rows);
    const c=codec('test'),value=c.seal(bytes,'a');
    assert.equal(gunzipSync(c.open(value,'a')).toString().replace(/\s/g,''),'{"ytmr_example_v1":[{"id":9223372036854775807}]}');
    assert.throws(()=>c.open(value,'b'));
    assert.throws(()=>c.open(value.slice(4),'a'));
  }finally{await db.close();}
});
test('private storage requires matching readback and rejects untrusted hosts',async()=>{
  let calls=0;
  const env={SUPABASE_URL:'https://demo.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'test',UPSTASH_REDIS_REST_URL:'https://x.upstash.io.attacker.example',UPSTASH_REDIS_REST_TOKEN:'test'};
  const s=storage(env,async url=>{
    calls++;
    return new Response(url.includes('/bucket/')?'{"public":false}':'bad');
  },Date.now);
  await assert.rejects(s.redis.access('key'));
  assert.equal(calls,0);
  await assert.rejects(s.supabase.save('test','expected'),/verification/);
  assert.equal(s.supabase.info().verifiedAt,0);
});

test('overlapping relays cannot overwrite a layout while its read lease is active',async()=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {createPhoneLayoutStore}=require('./phone-layout');
  const db=new PGlite(),room='b'.repeat(64);
  try{
    const q=async(sql,p)=>(await db.query(sql,p)).rows;
    const first=createPhoneLayoutStore(q,{leases:true});
    let blocked=false;
    const second=createPhoneLayoutStore(async(sql,p)=>{
      const rows=await q(sql,p);
      if(sql.startsWith('INSERT')&&!rows.length){
        blocked=true;
        throw Error('Lease held');
      }
      return rows;
    },{leases:true});
    await first.save(room,layout);
    await assert.rejects(second.save(room,{...layout,density:'normal'}),/Lease held/);
    assert(blocked);
    assert.equal((await first.load(room)).layout.density,'compact');
    await db.exec("UPDATE ytmr_phone_layout_v1 SET lease_until=now()-interval '1 second'");
    await second.save(room,{...layout,density:'normal'});
    assert.equal((await first.load(room)).layout.density,'normal');
  }finally{await db.close();}
});

test('Turso failover verifies a multi-part archive before publishing the manifest',async()=>{
  let time=100000000;
  const now=()=>time,map=new Map(),stores=storage({TURSO_DATABASE_URL:'libsql://test.turso.io',TURSO_AUTH_TOKEN:'test'},null,now);
  const data=require('node:crypto').randomBytes(400000).toString('base64');
  stores.turso.access=async(k,v)=>{if(v)map.set(k,v);return map.get(k);};
  const m=createManager({env:{DATABASE_URL:'test'},stores,now,
    query:async q=>q.includes('pg_tables')?[{tablename:'ytmr_test_v1'}]:[{payload:JSON.stringify({ytmr_test_v1:[{data}]})}],
    probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
  await m.backup();
  const report=await m.report();
  assert.equal(report.backupStatus,'verified');
  assert.equal(report.backupTarget,'Turso');
  assert.equal(map.size,3);
  const {readTurso,recover}=require('./cloud-recovery');
  const path='snapshot-1.gz.enc';
  const ciphertext=await readTurso(stores.turso,path);
  assert.equal(JSON.parse((await recover(codec('test'),path,ciphertext)).toString()).ytmr_test_v1[0].data,data);
  map.delete(map.keys().next().value);
  await assert.rejects(readTurso(stores.turso,path),/Missing archive part/);
  assert([...map.values()].some(v=>v.startsWith('a:2:')));
  assert(!JSON.stringify(report).includes(data));
});

test('verified session endpoint preserves the encoded database password and enforces TLS',()=>{
  const {connection}=require('./supabase-postgres');
  const source='postgresql://postgres:abc%23%40@db.example.supabase.co/postgres';
  const endpoint='postgresql://postgres.abcdefghijklmnopqrst@aws-0-eu-central-1.pooler.supabase.com:5432/postgres';
  const config=connection(source,endpoint);
  const restricted=connection(endpoint.replace('postgres.','ytmr_backup.').replace('@',':test@'),endpoint);
  assert.equal(restricted.user,'ytmr_backup.abcdefghijklmnopqrst');
  assert.equal(config.password,'abc#@');
  assert.equal(config.ssl.rejectUnauthorized,true);
  assert.equal(config.user,'postgres.abcdefghijklmnopqrst');
  assert.throws(()=>connection(source,endpoint.replace('.com:','.com.invalid:')));
});

test('blocked backup destinations alert without querying the primary',async()=>{
  const at=100000000,seen=[];
  const stores=storage({SUPABASE_DATABASE_URL:'configured',TURSO_DATABASE_URL:'libsql://test.turso.io',TURSO_AUTH_TOKEN:'test'},null,()=>at);
  stores.supabase.info=()=>({name:'Supabase',status:'budget_exhausted'});
  stores.turso.info=()=>({name:'Turso',status:'cooldown'});
  let queries=0;
  const m=createManager({env:{DATABASE_URL:'secret'},stores,now:()=>at,notify:(...v)=>seen.push(v),
    query:async()=>{queries++;throw Error('must not query');},
    probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
  await m.backup();
  const result=await m.report();
  assert.equal(queries,0);
  assert.equal(result.backupStatus,'failed');
  assert(seen.some(([kind])=>kind==='cloud_backup_failed'));
});

test('malformed backup payload is rejected before overwriting a slot',async()=>{
  const at=100000000;
  const stores=storage({SUPABASE_DATABASE_URL:'configured'},null,()=>at);
  let writes=0;
  stores.supabase.save=async()=>{writes++;};
  const m=createManager({env:{DATABASE_URL:'secret'},stores,now:()=>at,
    query:async sql=>sql.includes('pg_tables')?[{tablename:'ytmr_test_v1'}]:[{payload:'{"ytmr_test_v1":{}}'}],
    probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
  await m.backup();
  assert.equal((await m.report()).backupStatus,'failed');
  assert.equal(writes,0);
});

test('verified spare capacity writes independent backup copies, unknown capacity keeps one',async()=>{
  let time=100000000,pressure='unknown',primaryWrites=0,queryCount=0;
  const map=new Map(),now=()=>time;
  const stores=storage({SUPABASE_BACKUP_DATABASE_URL:'configured',TURSO_DATABASE_URL:'libsql://test.turso.io',TURSO_AUTH_TOKEN:'fixture'},null,now);
  stores.turso.providerPressure=()=>pressure;
  stores.turso.access=async(k,v)=>v===undefined?map.get(k):map.set(k,v);
  stores.supabase.save=async()=>{primaryWrites++;};
  const m=createManager({env:{DATABASE_URL:'fixture'},stores,now,
    query:async sql=>{queryCount++;return sql.includes('pg_tables')?[{tablename:'ytmr_test_v1'}]:[{payload:'{"ytmr_test_v1":[{"id":"one"}]}'}];},
    probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
  stores.turso.providerPressure=()=>pressure;
  await m.backup();let report=await m.report();
  assert.equal(primaryWrites,1);
  assert.equal(map.size,0,'unknown quota must not spend on redundant copy');
  assert.equal(report.backupCopies.Supabase.status,'verified');
  assert.equal(report.backupCopies.Turso.status,'unknown');
  time+=86400000;pressure='normal';
  await m.backup();report=await m.report();
  assert.equal(primaryWrites,2);assert.equal(queryCount,4);
  assert.equal(report.backupCopies.Supabase.status,'verified');
  assert.equal(report.backupCopies.Turso.status,'verified');
  assert.equal(report.backupCopies.Turso.at,time);
  const path='snapshot-'+(Math.floor(time/86400000)%7)+'.gz.enc';
  const {readTurso,recover}=require('./cloud-recovery');
  assert.deepEqual(JSON.parse((await recover(codec('fixture'),path,await readTurso(stores.turso,path))).toString()),{ytmr_test_v1:[{id:'one'}]});
});

test('secondary backup readback failure preserves verified primary status',async()=>{
  const at=100000000,now=()=>at;
  const stores=storage({SUPABASE_BACKUP_DATABASE_URL:'configured',TURSO_DATABASE_URL:'libsql://test.turso.io',TURSO_AUTH_TOKEN:'fixture'},null,now);
  stores.turso.providerPressure=()=> 'normal';
  stores.turso.access=async()=>{throw Error('secondary unavailable');};
  stores.supabase.save=async()=>{};
  const m=createManager({env:{DATABASE_URL:'fixture'},stores,now,
    query:async sql=>sql.includes('pg_tables')?[{tablename:'ytmr_test_v1'}]:[{payload:'{"ytmr_test_v1":[]}'}],
    probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
  stores.turso.providerPressure=()=> 'normal';
  await m.backup();const report=await m.report();
  assert.equal(report.backupStatus,'verified');
  assert.equal(report.backupCopies.Supabase.status,'verified');
  assert.equal(report.backupCopies.Turso.status,'failed');
});

test('independent encrypted archive is not starved by an unverified/blocked shadow, and respects reservation and retry floors',()=>{
  const {secondaryArchiveDue}=require('./cloud-manager');
  const at=50000000,primary={status:'verified',slot:'1',at:at-1000};
  let checks=0;
  const base={configured:true,primary,secondary:{status:'unknown'},busy:false,now:at,lastAttempt:null,budget:()=>{checks++;return true;}};
  for(const phase of ['deferred','blocked','unprovisioned','verified']){
    assert.equal(secondaryArchiveDue({...base,shadow:{phase}}),true);
  }
  assert.equal(checks,4);
  for(const change of [{busy:true},{configured:false},{primary:{...primary,status:'failed'}},{primary:{...primary,slot:'7'}},{lastAttempt:at-1000},
    {secondary:{status:'verified',format:'v2',slot:'1',sourceAt:primary.at,lastVerifiedAt:at-1000}}]){
    assert.equal(secondaryArchiveDue({...base,...change}),false);
  }
  assert.equal(checks,4); // skipped attempts cannot spend quota
  assert.equal(secondaryArchiveDue({...base,budget:()=>false}),false);
  assert.equal(secondaryArchiveDue({...base,lastAttempt:at-3600000}),true);
  assert.equal(secondaryArchiveDue({...base,secondary:{status:'verified',format:'v2',slot:'1',sourceAt:primary.at-1,lastVerifiedAt:at-1000}}),true);
});

test('warm replica outage and uncertain authority defer optional backups without erasing previous status',async()=>{
  let time=100000000,reason='',uncertain=false,queries=0,writes=0;
  const now=()=>time;
  const stores=storage({SUPABASE_BACKUP_DATABASE_URL:'configured'},null,now);
  stores.supabase.save=async()=>{writes++;};
  const databaseRouter={uncertain:()=>uncertain,status:()=>({primary:'Supabase',health:{Neon:'unavailable',Supabase:'connected'},replication:{reason,ready:!reason&&!uncertain}})};
  const m=createManager({env:{DATABASE_URL:'fixture'},stores,now,databaseRouter,
    query:async sql=>{queries++;return sql.includes('pg_tables')?[{tablename:'ytmr_test_v1'}]:[{payload:'{"ytmr_test_v1":[{"id":"one"}]}'}];},
    probes:{probe:async()=>({providers:{}})}});
  await m.backup();assert.equal(writes,1);assert.equal(queries,2);
  time+=86400000;reason='replica_unavailable';
  await m.backup(true);assert.equal(writes,1);assert.equal(queries,2);
  assert.equal((await m.report()).backupStatus,'verified');
  reason='verification_failed';uncertain=true;
  await m.backup(true);assert.equal(writes,1);assert.equal(queries,2);
  assert.equal((await m.report()).backupStatus,'verified');
});

test('optional background timers are idempotent, terminal, and cannot resurrect after deferred monitor initialization',async()=>{
  const {createBackgroundTimers}=require('./cloud-background-timers'),{router}=require('./cloud-router');
  const controlled=()=>{
    const active=new Set(),callbacks=[];
    function add(fn,ms){const h={fn,ms,unref(){}};active.add(h);callbacks.push(h);return h;}
    return {active,callbacks,setTimeout:add,setInterval:add,clearTimeout:h=>active.delete(h),clearInterval:h=>active.delete(h)};
  };
  const clock=controlled(),background=createBackgroundTimers(clock);let calls=0;
  assert.equal(background.begin(),true);assert.equal(background.begin(),false);
  background.timeout(()=>calls++,1);background.interval(()=>calls++,2);
  const [once,repeat]=clock.callbacks;once.fn();repeat.fn();assert.equal(calls,2);
  background.stop();background.stop();assert(!clock.active.has(repeat));repeat.fn();assert.equal(calls,2);
  background.interval(()=>calls++,1);assert.equal(background.begin(),false);assert.equal(clock.callbacks.length,2);
  const routeClock=controlled();
  const route=router({db:{},stores:{},witness:{},backgroundClock:routeClock});
  route.start();route.start();assert.deepEqual(routeClock.callbacks.map(h=>h.ms),[12000,30000]);
  route.stopBackground();route.stopBackground();route.start();assert.equal(routeClock.active.size,0);
  for(const h of routeClock.callbacks)h.fn();

  // Replace only constructor-time factories, then immediately restore them.
  // The manager itself runs real start/stop code; no provider credentials or
  // network are involved. Deferred monitor and usage results model races.
  const monitorModule=require('./cloud-monitor'),usageModule=require('./cloud-usage');
  const realMonitor=monitorModule.monitor,realUsage=usageModule.usage;
  let probeCalls=0,refreshCalls=0,initCalls=0;
  function fixture(){
    const timer=controlled();let finishInit,finishRefresh;
    const monitorInit=new Promise(r=>{finishInit=r;}),refresh=new Promise(r=>{finishRefresh=r;});
    monitorModule.monitor=()=>({init:()=>{initCalls++;return monitorInit;},view:()=>({backups:[]})});
    usageModule.usage=()=>({refresh:()=>{refreshCalls++;return refresh;}});
    try{
      const manager=createManager({primary:{},query:async()=>{throw Error('unexpected query');},env:{},backgroundClock:timer,
        probes:{probe:async()=>{probeCalls++;throw Error('unexpected probe');}}});
      return {manager,timer,finishInit,finishRefresh};
    }finally{monitorModule.monitor=realMonitor;usageModule.usage=realUsage;}
  }
  const first=fixture();
  first.manager.start();first.manager.start();
  assert.equal(initCalls,1);assert.equal(first.timer.active.size,5);
  first.manager.stopBackground();first.manager.stopBackground();first.finishInit();
  await flush();assert.equal(first.timer.active.size,0);assert.equal(refreshCalls,0);
  first.manager.start();for(const h of first.timer.callbacks)h.fn();
  await flush();assert.equal(initCalls,1);assert.equal(refreshCalls,0);
  await assert.rejects(first.manager.report('verify'),/background work stopped/);

  const second=fixture();
  second.manager.start();second.finishInit();await flush();
  assert.equal(second.timer.active.size,6);assert.equal(refreshCalls,1);
  second.manager.stopBackground();second.finishRefresh();await flush();
  for(const h of second.timer.callbacks)h.fn();
  assert.equal(second.timer.active.size,0);assert.equal(refreshCalls,1);assert.equal(probeCalls,0);
});

test('shadow advisory is included in existing status without attempting unavailable/disabled copy or provider request',async()=>{
  const now=123456789;let probes=0,accesses=0;
  for(const enabled of [false,true]){
    const stores={};
    for(const key of ['redis','kv','d1','turso','supabase']){
      const s=stores[key]=budget(key,key,100,false,()=>now);
      s.access=async()=>{accesses++;throw Error('Unexpected provider access');};
    }
    const manager=createManager({primary:{init:async()=>{},load:async()=>null},env:enabled?{CLOUD_PORTABLE_SHADOW_TURSO:'1'}:{},now:()=>now,stores,
      probes:{probe:async()=>{probes++;return {providers:{}};}},serviceHealth:{probe:async()=>({neon:{status:'not_configured'}})}});
    const report=(await manager.report()).resilience;
    const result=report.shadow;
    assert.deepEqual(result.advisory,{state:enabled?'adapter_unavailable':'disabled',observedAt:now,neverAttempted:true});
    assert.equal(result.eligible,false);
    assert.equal(report.nativeQualification['Cloudflare D1'].status,'not_configured');
    assert.equal(report.nativeQualification.Turso.reason,'candidate_not_configured');
    assert.equal(report.nativeQualification.Turso.productionEligible,false);
  }
  assert.equal(probes,2,'same normal existing report health observation');
  assert.equal(accesses,0);
});

test('manager seal notification registers only when configured, coalesces and cannot start blocked optional work or survive stop',async()=>{
  const monitorModule=require('./cloud-monitor'),usageModule=require('./cloud-usage'),realMonitor=monitorModule.monitor,realUsage=usageModule.usage;
  const now=()=>123456789;let io=0,subscribed=0,unsubscribed=0,receiver,current;
  function make(enabled){
    const handles=[];const active=new Set(),add=(fn,ms)=>{const h={fn,ms,unref(){}};handles.push(h);active.add(h);return h;};
    const clock={setTimeout:add,setInterval:add,clearTimeout:h=>active.delete(h),clearInterval:h=>active.delete(h)};
    const stores={};for(const key of ['redis','kv','d1','turso','supabase']){
      const st=stores[key]=budget(key,key,100,false,now);st.access=async()=>{io++;throw Error('Unexpected provider request');};
    }
    const databaseRouter={observeVerifiedCheckpoint(fn){subscribed++;receiver=fn;return ()=>{unsubscribed++;};},
      isVerifiedCheckpointCurrent:proof=>proof===current,uncertain:()=>false,status:()=>({replication:{ready:true}})};
    monitorModule.monitor=()=>({init:()=>new Promise(()=>{}),view:()=>({backups:[]})});
    usageModule.usage=()=>({refresh:async()=>{io++;throw Error('Unexpected provider request');}});
    let manager;
    try{manager=createManager({primary:{},query:async()=>{io++;throw Error('Unexpected provider request');},databaseRouter,
      env:enabled?{CLOUD_PORTABLE_SHADOW_TURSO:'1'}:{},now,stores,backgroundClock:clock,
      probes:{probe:async()=>{io++;throw Error('Unexpected provider request');}}});}
    finally{monitorModule.monitor=realMonitor;usageModule.usage=realUsage;}
    return {manager,handles,active};
  }
  const disabled=make(false);disabled.manager.start();assert.equal(subscribed,0);disabled.manager.stopBackground();
  const enabled=make(true);enabled.manager.start();enabled.manager.start();assert.equal(subscribed,1);
  const a={},b={};current=a;assert.equal(receiver(a),true);current=b;assert.equal(receiver(b),true);
  assert.equal(enabled.handles.filter(h=>h.ms===0).length,1);const scheduled=enabled.handles.find(h=>h.ms===0);enabled.active.delete(scheduled);scheduled.fn();await flush();
  assert.equal(io,0,'unqualified target cannot trigger archive, backup, validation, or shadow provider work');
  current={};assert.equal(receiver(current),true);const queued=enabled.handles.filter(h=>h.ms===0).at(-1);
  enabled.manager.stopBackground();enabled.manager.stopBackground();assert.equal(unsubscribed,1);assert.equal(enabled.active.size,0);
  queued.fn();assert.equal(receiver(current),false);await flush();assert.equal(io,0);
});
test('cloud health ages independently from backup probes and never grants stale standby eligibility',async()=>{
  let at=1700000000000;
  const now=()=>at,stores=storage({DATABASE_URL:'configured',SUPABASE_BACKUP_DATABASE_URL:'configured'},null,now);
  const snapshot={primary:'Neon',health:{Neon:'connected',Supabase:'connected'},healthAt:{Neon:at,Supabase:at-7200000},
    database:'verified',witness:'verified',replication:{ready:true,target:'Supabase'}};
  const databaseRouter={uncertain:()=>false,status:()=>snapshot};
  const m=createManager({env:{},stores,now,databaseRouter,probes:{probe:async()=>({at,providers:{supabase:'connected'}})}});
  const report=await m.report();
  const peer=report.providers.find(p=>p.name==='Supabase');
  assert.equal(peer.status,'pending');assert.equal(peer.healthObservedAt,null);
  assert.equal(report.providers.find(p=>p.name==='Neon').healthObservedAt,at);
  assert.equal(report.resilience.adapters.find(p=>p.name==='Supabase').eligible,false);
  assert.equal(snapshot.health.Supabase,'connected');
  at--;assert.equal((await m.report()).health.Neon,'pending');
});
