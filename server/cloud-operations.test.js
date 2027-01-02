'use strict';
const nativeCoverage=require('./cloud-native-coverage-fixture');
const {trackSuccessful,createOperationTrace,noteFixtureNativeBatch}=require('./cloud-operation-coverage-fixture');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {migration,canonicalJson}=require('./cloud-portable');
const {operations}=require('./cloud-operations');
const atomic=require('./cloud-atomic');

let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}
const op=(sql,...params)=>({sql,params});
const snapshot='{"wide": 9223372036854775807}';
const room='0'.repeat(64),other='1'.repeat(64);
function memoryDb(){
  const db=new DatabaseSync(':memory:');
  for(const {sql} of migration()) db.exec(sql);
  return db;
}
function worker(db){
  return {withSession(mode){
    assert.equal(mode,'first-primary');
    return {
      prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},
      async batch(commands){
        noteFixtureNativeBatch('local_mock_d1_primary_batch');db.exec('BEGIN');
        try{
          const result=commands.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params)}));
          db.exec('COMMIT');
          return result;
        }catch{
          db.exec('ROLLBACK');
          throw Error('D1 transaction rolled back');
        }
      }
    };
  }};
}
function hrana(db){
  function passed(condition,results,errors){
    if(!condition)return true;
    if(condition.type==='not')return !passed(condition.cond,results,errors);
    assert.equal(condition.type,'ok');
    return !!results[condition.step]&&!errors[condition.step];
  }
  return async ({steps})=>{
    noteFixtureNativeBatch('local_mock_turso_hrana_pipeline');const step_results=[],step_errors=[];
    for(const {condition,stmt} of steps){
      if(!passed(condition,step_results,step_errors)){
        step_results.push(null);step_errors.push(null);
        continue;
      }
      try{
        const args=(stmt.args||[]).map(arg=>arg.type==='integer'?BigInt(arg.value):arg.type==='null'?null:arg.value);
        const sql=db.prepare(stmt.sql);
        sql.setReadBigInts(true);
        const rows=sql.all(...args);
        const cols=sql.columns().map(({name})=>({name}));
        step_results.push({cols,rows:rows.map(row=>cols.map(({name})=>{
          const value=row[name];
          return value===null?{type:'null'}:typeof value==='bigint'?{type:'integer',value:String(value)}:{type:'text',value};
        }))});
        step_errors.push(null);
      }catch(e){
        step_results.push(null);step_errors.push({message:e.message});
      }
    }
    return {step_results,step_errors};
  };
}
async function postgres(t,label){
  const db=new PGlite();
  t.after(()=>db.close());
  const query=async(sql,params)=>(await db.query(sql,params)).rows;
  await require('./calendar-neon').createCalendarCloud(query).init();
  await require('./companion-backup').createCompanionBackup(query).init();
  await require('./device-activity').createActivity(query).init();
  await require('./system-center').createSystem(query,{now:()=>50}).init();
  await require('./system-ops').createOps(query).init();
  await require('./listening-stats').createListeningStore(query).init();
  const run=atomic.postgres(fn=>{noteFixtureNativeBatch('local_postgres_transaction');return db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows));});
  if(nativeCoverage.enabled){
    const guarded=await nativeCoverage.nativeRun(db,label);
    return batch=>nativeCoverage.context.getStore()?guarded(batch):run(batch);
  }
  return run;
}

test('named calendar, push, companion and activity operations across PostgreSQL and SQLite',async t=>{
  const variants=[['Neon',await postgres(t,'Neon')],['Supabase',await postgres(t,'Supabase')]];
  if(DatabaseSync){
    const d1=memoryDb(),turso=memoryDb();
    t.after(()=>{d1.close();turso.close();});
    if(nativeCoverage.enabled)variants.push(['Cloudflare D1',await nativeCoverage.nativeRun(d1,'Cloudflare D1')],['Turso',await nativeCoverage.nativeRun(turso,'Turso')]);
    else variants.push(['Cloudflare D1',atomic.d1(worker(d1))],['Turso',atomic.turso(hrana(turso))]);
  }
  for(const [provider,run] of variants){
    const trace=createOperationTrace(provider,'operations',run,provider==='Cloudflare D1'?'local_mock_d1_primary_batch':provider==='Turso'?'local_mock_turso_hrana_pipeline':'local_postgres_transaction');
    const tracked=trackSuccessful(operations(provider,trace.run),'operations',trace),api=tracked.api;
    const cutoff='9223372036854775805',latest='9223372036854775807';
    const accepted=await api.saveCalendar({room_key:room,at_ms:latest,data:snapshot});
    assert.deepEqual(accepted.map(r=>({...r,data:canonicalJson(r.data)})),[{room_key:room,at_ms:latest,data:canonicalJson(snapshot)}],provider);
    assert.deepEqual(await api.saveCalendar({room_key:room,at_ms:cutoff,data:'{"stale": true}'}),[],provider);
    assert.deepEqual(await api.saveCalendar({room_key:room,at_ms:latest,data:'{"conflicting":true}'}),[],provider);
    assert.deepEqual((await api.saveCalendar({room_key:room,at_ms:latest,data:snapshot})).map(r=>({...r,data:canonicalJson(r.data)})),[{room_key:room,at_ms:latest,data:canonicalJson(snapshot)}],provider);
    await api.saveCalendar({room_key:other,at_ms:cutoff,data:'{"other": true}'});
    assert.deepEqual((await api.readHostCalendarSnapshots(cutoff)).map(r=>({...r,data:canonicalJson(r.data)})),[{room_key:room,at_ms:latest,data:canonicalJson(snapshot)}],provider);
    assert.equal((await run([op("SELECT room_key FROM ytmr_calendar_v1")]))[0].length,2,'read-only bootstrap does not prune');
    await api.deleteCalendar(room,cutoff);
    assert.equal((await run([op("SELECT room_key FROM ytmr_calendar_v1")]))[0].length,2,'conditional expiry leaves newer authoritative snapshot');
    await api.deleteCalendar(other,cutoff);
    assert.equal((await run([op("SELECT room_key FROM ytmr_calendar_v1")]))[0].length,1,'conditional expiry removes only eligible row');
    await api.saveCalendar({room_key:other,at_ms:cutoff,data:'{"other": true}'});
    assert.deepEqual((await api.loadCalendar(cutoff)).map(r=>({...r,data:canonicalJson(r.data)})),[{room_key:room,data:canonicalJson(snapshot)}],provider);
    await api.deleteCalendar(other);
    assert.equal((await api.loadCalendar(cutoff)).length,1);

    const put=await api.loadNotificationKey('{"version": 1}');
    assert.equal(canonicalJson(put[0].data),canonicalJson('{"version": 1}'));
    assert.equal(canonicalJson((await api.loadNotificationKey('{"version": 2}'))[0].data),canonicalJson('{"version": 1}'));
    const endpoint='https://example.invalid/push';
    await api.subscribe(endpoint,room,'key-a','{"p256dh": "example"}');
    await api.recordNotifications(endpoint,room,'key-a','{"delivered": true}');
    await api.subscribe(endpoint,room,'key-a','{"p256dh": "updated"}');
    assert.equal(canonicalJson((await api.loadSubscriptions('key-a'))[0].sent),canonicalJson('{"delivered": true}'));
    await api.subscribe(endpoint,other,'key-a',null);
    await api.recordNotifications(endpoint,room,'key-a','{"stale": true}');
    await api.unsubscribe(endpoint,room,'key-a');
    const [sub]=await api.loadSubscriptions('key-a');
    assert.equal(sub.room_key,other);
    assert.equal(sub.push_keys,null);
    assert.equal(sub.sent,'{}');
    await api.subscribe('https://example.invalid/stale',room,'stale-key','{}');
    assert.equal((await api.readHostPushSubscriptions('key-a')).length,1,provider);
    assert.equal((await run([op("SELECT endpoint FROM ytmr_push_v1 WHERE key_id='stale-key'")]))[0].length,1,'read-only bootstrap does not delete mismatched key');
    assert.equal((await api.loadSubscriptions('key-a')).length,1);
    assert.equal((await run([op("SELECT endpoint FROM ytmr_push_v1 WHERE key_id='stale-key'")]))[0].length,0);

    assert.deepEqual((await api.putCompanionBackup({room,envelope:'opaque',updated:latest})).map(r=>({...r})),[{room,envelope:'opaque',updated:latest}],provider);
    assert.deepEqual((await api.getCompanionBackup(room)).map(r=>({...r})),[{room,envelope:'opaque',updated:latest}]);
    assert.deepEqual(await api.getCompanionBackup(other),[]);
    await api.deleteCompanionBackup(room);
    assert.deepEqual(await api.getCompanionBackup(room),[]);
    await api.savePreferences({scope:room,data:'{"readAt": 1}'});
    assert.equal(canonicalJson((await api.loadPreferences()).find(row=>row.scope===room).data),canonicalJson('{"readAt": 1}'));
    await api.startRelay('portable-relay',latest);
    assert.equal((await api.readRelaySession('portable-relay'))[0].observed_ms,latest);
    assert.equal((await api.readRelaySessions(cutoff))[0].observed_ms,latest);
    await api.startRelay('idle-current','100');
    await api.startRelay('expired-previous','100');
    // pruneSystem coverage already belongs to the service suite; exercise
    // this extra retention case independently of the fixed coverage ledger.
    await operations(provider,run).pruneSystem('100','1970-01-01','idle-current');
    assert.equal((await api.readRelaySession('idle-current')).length,1,provider);
    assert.deepEqual(await api.readRelaySession('expired-previous'),[],provider);
    assert.deepEqual(await api.flushSystem({boot:'idle-current',checkpoint:{observed:'101',ended:null}}),
      {id:'idle-current',observed_ms:'101',ended_ms:null},provider);
    assert.deepEqual(await api.flushSystem({boot:'idle-current',checkpoint:{observed:'100',ended:'100'}}),
      {id:'idle-current',observed_ms:'101',ended_ms:'100'},provider);
    await assert.rejects(api.flushSystem({boot:'missing-relay',checkpoint:{observed:'101',ended:null}}),/checkpoint outcome unconfirmed/,provider);

    const day='2026-12-24';
    const exact='9007199254740993';
    await run([
      op("INSERT INTO ytmr_usage_v1(boot,day,calls,errors,ms) VALUES ('named-read-test','2026-12-24',9007199254740993,0,1)"),
      op("INSERT INTO ytmr_ops_metrics_v1(boot,day,name,calls,errors,ms) VALUES ('named-read-test','2026-12-24','read',9007199254740993,0,1)")
    ]);
    assert.equal((await api.readUsageTotals(day,'different-boot'))[0].calls,exact);
    assert.equal((await api.readOpsBreakdown(day,'different-boot'))[0].calls,exact);
    assert.deepEqual(await api.readUsageTotals(day,'named-read-test'),[]);
    assert.deepEqual(await api.readOpsBreakdown(day,'named-read-test'),[]);
    const wideDay='2026-12-25';
    await run([
      op("INSERT INTO ytmr_usage_v1(boot,day,calls,errors,ms) VALUES ('wide-a','2026-12-25',9223372036854775807,-9223372036854775808,1000000001)"),
      op("INSERT INTO ytmr_usage_v1(boot,day,calls,errors,ms) VALUES ('wide-b','2026-12-25',1,-1,-1000000000)"),
      op("INSERT INTO ytmr_ops_metrics_v1(boot,day,name,calls,errors,ms) VALUES ('wide-a','2026-12-25','read',9223372036854775807,-9223372036854775808,1000000001)"),
      op("INSERT INTO ytmr_ops_metrics_v1(boot,day,name,calls,errors,ms) VALUES ('wide-b','2026-12-25','read',1,-1,-1000000000)")
    ]);
    const wideTotals={calls:'9223372036854775808',errors:'-9223372036854775809',ms:'1'};
    assert.deepEqual(await api.readUsageTotals(wideDay,'different-boot'),[{day:wideDay,...wideTotals}],provider);
    assert.deepEqual(await api.readOpsBreakdown(wideDay,'different-boot'),[{name:'read',...wideTotals}],provider);

    const measured=await api.measureTableStorage(['ytmr_devices_v1']);
    assert.equal(measured.supported,['Neon','Supabase'].includes(provider));
    if(!measured.supported)assert.deepEqual(measured.tables,[]);
    else assert.equal(measured.tables[0].bytes,null,'missing table is not fabricated as zero');
    await assert.rejects(api.measureTableStorage(['arbitrary.secret']),/Invalid storage table/);

    await api.setListeningSettings(room,'{"enabled":true}');
    assert.equal(canonicalJson((await api.listListeningSettings()).find(row=>row.room===room).data),'{"enabled":true}');
    await api.appendActivity([
      {id:'new',room_key:room,at_ms:latest,data:'{"deviceId": "phone-a"}'},
      {id:'old',room_key:room,at_ms:cutoff,data:'{"deviceId": "phone-b"}'},
      {id:'other',room_key:other,at_ms:latest,data:'{"deviceId": "phone-a"}'}
    ]);
    await assert.rejects(api.appendActivity([{id:'new',room_key:room,at_ms:latest,data:'{"deviceId": "replay"}'}]),/unconfirmed/);
    assert.equal((await api.readActivity(room,'0')).length,2);
    assert.equal(canonicalJson((await api.readActivity(room,cutoff,'phone-a'))[0].data),canonicalJson('{"deviceId": "phone-a"}'));
    assert.deepEqual(await api.readActivity(room,cutoff,'phone-b'),[]);
    await api.pruneActivity(cutoff);
    assert.equal((await api.readActivity(room,'0')).length,1);
    assert.equal((await api.readActivity(other,'0')).length,1);
    assert.deepEqual(await api.appendActivity([]),[]);
    const imported='2'.repeat(64);
    await api.appendActivity(Array.from({length:300},(_,i)=>({
      id:'imported-'+i,room_key:imported,at_ms:String(i+1),data:'{"source": "import"}'
    })));
    assert.equal((await api.readActivity(imported,'0')).length,200);
    await api.flushSystem({boot:'portable-relay',events:[
      {id:'global-connection',scope:'*',kind:'relay_started',at:120},
      {id:'private-connection',scope:room,kind:'pc_connected',at:121},
      {id:'other-connection',scope:other,kind:'pc_connected',at:122}
    ]});
    assert.deepEqual((await api.readConnections(room,'100')).map(row=>row.id),['private-connection','global-connection']);
    // Explicit named projections previously exercised only through service
    // paths: verify their exact results in each dialect.
    if(['Neon','Supabase'].includes(provider)){
      await require('./neon-store').createDeviceStore(async(sql,params)=>(await run([{sql,params:params||[]}]))[0]).init();
      await require('./phone-layout').createPhoneLayoutStore(async(sql,params)=>(await run([{sql,params:params||[]}]))[0],{leases:true}).init();
    }
    const device={id:'a'.repeat(16),name:'Synthetic',hash:'b'.repeat(64),token:'fixture-device-abcdefghijkl',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
    await api.insertDevice(device);
    const host=(await api.readHostDevices()).find(r=>r.id===device.id);
    assert.deepEqual(JSON.parse(host.data),device);
    const layout=require('./phone-layout').cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
    assert.deepEqual(await api.saveLayout(room,layout,'9223372036854775807'),{updated:'9223372036854775807'});
    assert.deepEqual(await api.loadLayout(room),{layout,updated:'9223372036854775807'});
    assert.equal(await api.loadLayout(other),null);
    // Full int64 remains supported, but no successor beyond the cap can
    // accidentally turn SQLite integer arithmetic into a floating value.
    assert.equal(await api.saveLayout(room,layout,'1'),null);
    assert.deepEqual(await api.loadLayout(room),{layout,updated:'9223372036854775807'});
    const legacy='c'.repeat(64);
    assert.deepEqual(await api.saveLayout(legacy,layout,'1000',false,true),{updated:'1000'});
    assert.deepEqual(await api.saveLayout(legacy,layout,'1000',false,true),{updated:'1001'});
    assert.deepEqual(await api.saveLayout(legacy,layout,'999',false,true),{updated:'1002'});
    assert.deepEqual(await api.loadLayout(legacy),{layout,updated:'1002'});
    await assert.rejects(api.saveLayout(legacy,layout,'9223372036854775807',false,true),/version unavailable/);
    assert.equal(await api.saveLayout(room,layout,'100',false,true),null);

    await api.flushOps({boot:'synthetic-ops',events:[{id:'global-op',scope:'*',kind:'relay_started',at:120},
      {id:'private-op',scope:room,kind:'pc_connected',at:121},{id:'foreign-op',scope:other,kind:'pc_connected',at:122}],
      points:[{id:'private-latency',scope:room,role:'pc',ms:12,at:121},{id:'foreign-latency',scope:other,role:'pc',ms:18,at:122}]});
    assert.deepEqual((await api.readEvents(room,'100')).map(r=>r.id).filter(id=>['private-op','global-op','foreign-op'].includes(id)),['private-op','global-op']);
    assert.deepEqual((await api.readLatency(room,'100')).map(r=>({...r})),[{id:'private-latency',role:'pc',ms:12,at_ms:'121'}]);
    tracked.verify();

  }
});

test('D1 requires a primary Worker session, rejects incomplete results and rolls back failures', {skip:!DatabaseSync},async t=>{
  const db=memoryDb();
  t.after(()=>db.close());
  const run=atomic.d1(worker(db));
  assert.throws(()=>atomic.d1({batch:()=>[]}),/D1 binding required/);
  await assert.rejects(run([op("INSERT INTO ytmr_devices_v1 VALUES ('one','{}')"),op('INSERT INTO missing VALUES (1)')]),/rolled back/);
  assert.equal((await run([op('SELECT id FROM ytmr_devices_v1')]))[0].length,0);
  let batches=0;
  const partial=atomic.d1({withSession(){return {prepare(){return {bind(){return {};}};},async batch(){batches++;return [];}};}});
  await assert.rejects(partial([op('SELECT 1')]),/D1 outcome unknown/);
  assert.equal(batches,1);
});

test('Turso rolls back errors and rejects unsafe integers and missing commit acknowledgements', {skip:!DatabaseSync},async t=>{
  const db=memoryDb();
  t.after(()=>db.close());
  const send=hrana(db);
  const turso=atomic.turso(send);
  await assert.rejects(turso([op("INSERT INTO ytmr_devices_v1 VALUES ('one','{}')"),op('INSERT INTO missing VALUES (1)')]),/not confirmed/);
  assert.equal((await turso([op('SELECT id FROM ytmr_devices_v1')]))[0].length,0);
  await assert.rejects(turso([op('SELECT 9223372036854775807 AS wide')]),/project wide integers as text/);
  assert.equal((await turso([op('SELECT CAST(9223372036854775807 AS TEXT) AS wide')]))[0][0].wide,'9223372036854775807');
  let calls=0;
  const lost=atomic.turso(async batch=>{
    calls++;
    const response=await send(batch);
    response.step_results[batch.steps.length-2]=null;
    return response;
  });
  await assert.rejects(lost([op("INSERT INTO ytmr_devices_v1 VALUES ('uncertain','{}')")]),/not confirmed/);
  assert.equal(calls,1,'the driver never retries a possibly committed batch');
  assert.deepEqual((await turso([op('SELECT id FROM ytmr_devices_v1')]))[0],[{id:'uncertain'}]);
});

test('optional Turso response size guard rejects an excessive response without exposing it',async()=>{
  const env={TURSO_DATABASE_URL:'libsql://fictional.turso.io',TURSO_AUTH_TOKEN:'fixture-only'};
  const run=atomic.tursoHTTP(env,async()=>new Response('x'.repeat(4096),{status:200}),{maxResponseBytes:1024});
  await assert.rejects(run([op('SELECT 1')]),/Turso outcome unknown/);
});


test('D1 result boundary never accepts a rounded wide number or malformed row; no retry',async()=>{
  let calls=0,results=[{wide:Number('9223372036854775807')}];
  const run=atomic.d1({withSession(){return {prepare(){return {};},async batch(){calls++;return [{success:true,results}];}};}});
  await assert.rejects(run([op('SELECT 1')]),/D1 outcome unknown; project wide integers as text/);
  assert.equal(calls,1);
  results=[{wide:'9223372036854775807',small:42,nothing:null,fraction:1.5}];
  assert.deepEqual(await run([op('SELECT 1')]),[results]);
  for(const malformed of [[null],[[1]],[{wide:Infinity}],[{wide:{nested:1}}]]){
    results=malformed;const before=calls;
    await assert.rejects(run([op('SELECT 1')]),/D1 outcome unknown/);assert.equal(calls,before+1);
  }
});
test('Turso rejects duplicate projected columns and unsafe numeric wire forms',async()=>{
  let calls=0,row=[{type:'integer',value:'01'}],cols=[{name:'wide'}];
  const run=atomic.turso(async()=>{calls++;return {step_errors:[null,null,null,null],step_results:[{}, {cols,rows:[row]}, {}, null]};});
  for(const value of [{type:'integer',value:'01'},{type:'integer',value:1},{type:'float',value:9007199254740992}]){
    row=[value];await assert.rejects(run([op('SELECT 1')]),/project wide integers as text/);
  }
  row=[{type:'text',value:'9223372036854775807'}];
  assert.deepEqual(await run([op('SELECT 1')]),[[{wide:'9223372036854775807'}]]);
  cols=[{name:'wide'},{name:'wide'}];row=[{type:'integer',value:'1'},{type:'integer',value:'2'}];
  await assert.rejects(run([op('SELECT 1')]),/Invalid Turso result/);
  assert.equal(calls,5);
});

test('exact split aggregate rejects malformed or out-of-range native partials',()=>{
  const aggregate=require('./cloud-exact-aggregate');
  assert.deepEqual(aggregate.decode({ms_hi:'9223372036',ms_lo:'854775808'},['ms']),{ms:'9223372036854775808'});
  for(const value of ['9223372036854775808','-9223372036854775809','0'.repeat(400),'01','-0',9,null]){
    assert.throws(()=>aggregate.decode({ms_hi:value,ms_lo:'0'},['ms']),/aggregate unconfirmed/);
    assert.throws(()=>aggregate.decode({ms_hi:'0',ms_lo:value},['ms']),/aggregate unconfirmed/);
  }
});

test('calendar cloud marks exact confirmed persistence, refuses stale and conflicting writes, and rejects malformed return rows',async t=>{
 const {createCalendarCloud}=require('./calendar-neon');
 const db=new PGlite();t.after(()=>db.close());
 const query=async(sql,params)=>(await db.query(sql,params)).rows;
 const cache=createCalendarCloud(query);await cache.init();
 const value={at:1700000000000,items:[{title:'Synthetic'}]},stale={...value,at:value.at-1},conflicting={...value,items:[]};
 assert.deepEqual(await cache.writeSnapshot(room,value),{status:'persisted'});
 assert.deepEqual(await cache.writeSnapshot(room,stale),{status:'not_applied'});
 assert.deepEqual(await cache.writeSnapshot(room,conflicting),{status:'not_applied'});
 assert.deepEqual(await cache.writeSnapshot(room,value),{status:'persisted'});
 const api=operations('Neon',atomic.postgres(fn=>db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows))));
 const named=createCalendarCloud(query,api);
 assert.deepEqual(await named.writeSnapshot(room,conflicting),{status:'not_applied'});
 assert.deepEqual(await named.writeSnapshot(room,{...value,at:value.at+1}),{status:'persisted'});
 await cache.writeSnapshot(room,null,value.at);
 assert.deepEqual(await named.writeSnapshot(room,value),{status:'not_applied'},'raw PG conditional expiry preserves newer row');
 await named.writeSnapshot(room,null,value.at);
 assert.equal((await query('SELECT room_key FROM ytmr_calendar_v1')).length,1);
 await cache.writeSnapshot(room,null,value.at+1);
 assert.equal((await query('SELECT room_key FROM ytmr_calendar_v1')).length,0);
 assert.deepEqual(await named.writeSnapshot(room,value),{status:'persisted'});
 await named.writeSnapshot(room,null,value.at);
 assert.equal((await query('SELECT room_key FROM ytmr_calendar_v1')).length,0);
 let simulate=0; const malformed=createCalendarCloud(async()=>{simulate++;return [{room_key:room,at_ms:String(value.at),data:'{}'}];});
 await assert.rejects(malformed.writeSnapshot(room,value),/outcome unconfirmed/);
 assert.equal(simulate,1);
});

test('relay session checkpoints require exact committed return evidence and retain pending across missing or ambiguous results',async t=>{
 const {createSystem}=require('./system-center');
 for(const mode of ['raw','named']){
  const db=new PGlite();t.after(()=>db.close());
  const started=1700000000000,boot='current-'+mode;let now=started,id=0,malform=false,attempts=0;
  const raw=async(sql,params)=>(await db.query(sql,params)).rows;
  const query=async(sql,params)=>{
    const rows=await raw(sql,params);
    if(mode==='raw'&&sql.includes('session_checkpoint AS')&&params[5]==='true'){
      attempts++;if(malform==='lost')throw Error('synthetic lost ACK');if(malform==='wrong')return rows.map(row=>({...row,checkpoint:JSON.stringify(JSON.parse(row.checkpoint).map(v=>({...v,id:'wrong-boot'})))}));
    }
    return rows;
  };
  const direct=operations('Neon',atomic.postgres(fn=>db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows))));
  const named={...direct,async flushSystem(value){
    const result=await direct.flushSystem(value);
    if(value.checkpoint){attempts++;if(malform==='lost')throw Error('synthetic lost ACK');if(malform==='wrong')return {...result,checkpoint:{...result.checkpoint,id:'wrong-boot'}};}
    return result;
  }};
  const sys=createSystem(query,{operations:mode==='named'?named:null,now:()=>now,id:()=>id++===0?boot:'event-'+mode+'-'+id,warn:()=>{}});
  assert.equal(await sys.init(),true);
  await raw('INSERT INTO ytmr_relay_sessions_v1(id,started_ms,observed_ms) VALUES ($1,$2::bigint,$2::bigint)',['expired-'+mode,String(started)]);
  now+=31*86400000;
  assert.equal(await sys.flush(),true,'retention must preserve this exact current boot');
  assert.deepEqual((await raw('SELECT id FROM ytmr_relay_sessions_v1 ORDER BY id')).map(r=>r.id),[boot]);
  // Simulate a missing row inside the isolated fixture. No automatic
  // recreation or false checkpoint confirmation is allowed.
  await raw('DELETE FROM ytmr_relay_sessions_v1 WHERE id=$1',[boot]);
  sys.observe(true);assert.equal(await sys.flush(),false,mode);
  assert.equal((await raw('SELECT id FROM ytmr_relay_sessions_v1')).length,0);
  await raw('INSERT INTO ytmr_relay_sessions_v1(id,started_ms,observed_ms) VALUES ($1,$2::bigint,$2::bigint)',[boot,String(started)]);
  malform='lost';assert.equal(await sys.flush(),false,mode);
  assert.equal((await raw('SELECT CAST(observed_ms AS TEXT) AS observed FROM ytmr_relay_sessions_v1'))[0].observed,String(now));
  malform='wrong';assert.equal(await sys.flush(),false,mode);
  // The lost/malformed readback followed an actual commit. Retry must recheck
  // the same pending observation without inventing a later timestamp.
  assert.equal((await raw('SELECT CAST(observed_ms AS TEXT) AS observed FROM ytmr_relay_sessions_v1'))[0].observed,String(now));
  malform=false;const before=attempts;assert.equal(await sys.flush(),true,mode);assert.equal(attempts,before+1);
  assert.equal(await sys.flush(),true,mode);assert.equal(attempts,before+1,'confirmed checkpoint no longer pending');
  assert.equal((await raw('SELECT CAST(observed_ms AS TEXT) AS observed FROM ytmr_relay_sessions_v1'))[0].observed,String(now));
 }
});
