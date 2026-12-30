'use strict';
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
        db.exec('BEGIN');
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
    const step_results=[],step_errors=[];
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
async function postgres(t){
  const db=new PGlite();
  t.after(()=>db.close());
  const query=async(sql,params)=>(await db.query(sql,params)).rows;
  await require('./calendar-neon').createCalendarCloud(query).init();
  await require('./companion-backup').createCompanionBackup(query).init();
  await require('./device-activity').createActivity(query).init();
  await require('./system-center').createSystem(query,{now:()=>50}).init();
  await require('./system-ops').createOps(query).init();
  await require('./listening-stats').createListeningStore(query).init();
  const run=atomic.postgres(fn=>db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows)));
  return run;
}

test('named calendar, push, companion and activity operations across PostgreSQL and SQLite',async t=>{
  const variants=[['Neon',await postgres(t)],['Supabase',await postgres(t)]];
  if(DatabaseSync){
    const d1=memoryDb(),turso=memoryDb();
    t.after(()=>{d1.close();turso.close();});
    variants.push(['Cloudflare D1',atomic.d1(worker(d1))],['Turso',atomic.turso(hrana(turso))]);
  }
  for(const [provider,run] of variants){
    const api=operations(provider,run);
    const cutoff='9223372036854775805',latest='9223372036854775807';
    await api.saveCalendar({room_key:room,at_ms:latest,data:snapshot});
    await api.saveCalendar({room_key:room,at_ms:cutoff,data:'{"stale": true}'});
    await api.saveCalendar({room_key:other,at_ms:cutoff,data:'{"other": true}'});
    assert.deepEqual((await api.readHostCalendarSnapshots(cutoff)).map(r=>({...r,data:canonicalJson(r.data)})),[{room_key:room,at_ms:latest,data:canonicalJson(snapshot)}],provider);
    assert.equal((await run([op("SELECT room_key FROM ytmr_calendar_v1")]))[0].length,2,'read-only bootstrap does not prune');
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

    await api.putCompanionBackup({room,envelope:'opaque',updated:latest});
    assert.deepEqual((await api.getCompanionBackup(room)).map(r=>({...r})),[{room,envelope:'opaque',updated:latest}]);
    assert.deepEqual(await api.getCompanionBackup(other),[]);
    await api.deleteCompanionBackup(room);
    assert.deepEqual(await api.getCompanionBackup(room),[]);
    await api.savePreferences({scope:room,data:'{"readAt": 1}'});
    assert.equal(canonicalJson((await api.loadPreferences()).find(row=>row.scope===room).data),canonicalJson('{"readAt": 1}'));
    await api.startRelay('portable-relay',latest);
    assert.equal((await api.readRelaySession('portable-relay'))[0].observed_ms,latest);
    assert.equal((await api.readRelaySessions(cutoff))[0].observed_ms,latest);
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
    await api.appendActivity([{id:'new',room_key:room,at_ms:latest,data:'{"deviceId": "replay"}'}]);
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
