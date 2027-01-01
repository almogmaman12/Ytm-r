'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createSystem}=require('./system-center');
const {createOps}=require('./system-ops');

test('Telemetry flushes batch related writes and replay a lost acknowledgement safely',async()=>{
  const db=new PGlite();
  let now=Date.parse('2026-12-23T12:00Z'),calls=0,dropAck=false;
  const query=async(sql,args)=>{
    calls++;
    const result=await db.query(sql,args);
    if(dropAck){
      dropAck=false;
      throw Error('Connection closed after commit');
    }
    return result.rows;
  };
  const options={now:()=>now,warn:()=>{}};
  const system=createSystem(query,options),ops=createOps(query,options);
  try{
    await system.init();
    await ops.init();
    now+=1800000;
    system.transition('room','pc',true);
    system.observe(true);
    await system.query('SELECT 1');
    calls=0;
    dropAck=true;
    assert.equal(await system.flush(),false);
    assert.equal(await system.flush(),true);
    assert.equal(await system.flush(),true);
    assert.equal(calls,2);
    assert.equal((await query("SELECT count(*)::int AS n FROM ytmr_connections_v1 WHERE kind='pc_connected'"))[0].n,1);
    assert.equal(Number((await query('SELECT calls FROM ytmr_usage_v1'))[0].calls),1);
    assert.equal(Number((await query('SELECT observed_ms FROM ytmr_relay_sessions_v1'))[0].observed_ms),now);

    ops.emit('room','document_changed');
    ops.sample('room','pc',43);
    ops.measure('SELECT * FROM ytmr_calendar_v1',12,true);
    calls=0;
    dropAck=true;
    assert.equal(await ops.flush(),false);
    ops.measure('SELECT * FROM ytmr_calendar_v1',15,false);
    assert.equal(await ops.flush(),true);
    assert.equal(await ops.flush(),true);
    assert.equal(calls,2);
    assert.equal((await query("SELECT count(*)::int AS n FROM ytmr_ops_events_v1 WHERE kind='document_changed'"))[0].n,1);
    assert.equal((await query('SELECT ms FROM ytmr_ops_latency_v1'))[0].ms,43);
    const [counts]=await query('SELECT calls,errors,ms FROM ytmr_ops_metrics_v1');
    assert.deepEqual([counts.calls,counts.errors,counts.ms].map(Number),[2,1,27]);

    // This process still owns its original relay-session identity. Retain
    // that row even across a long idle period while pruning prior boots.
    const current=(await query('SELECT id,CAST(observed_ms AS TEXT) AS observed_ms FROM ytmr_relay_sessions_v1'))[0];
    assert.equal(current.observed_ms,String(now));
    await query('INSERT INTO ytmr_relay_sessions_v1(id,started_ms,observed_ms) VALUES ($1,$2::bigint,$2::bigint)',['expired-previous-boot',String(now)]);
    now+=31*86400000;
    calls=0;
    assert.equal(await system.flush(),true);
    assert.equal(await ops.flush(),true);
    assert.equal(calls,2);
    for(const table of ['ytmr_connections_v1','ytmr_usage_v1','ytmr_ops_events_v1','ytmr_ops_latency_v1','ytmr_ops_metrics_v1']){
      assert.equal((await query('SELECT count(*)::int AS n FROM '+table))[0].n,0);
    }
    assert.deepEqual(await query('SELECT id,CAST(observed_ms AS TEXT) AS observed_ms FROM ytmr_relay_sessions_v1'),[current]);
  }finally{await db.close();}
});

const {operations}=require('./cloud-operations');
const {migration}=require('./cloud-portable');
let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}
for(const provider of ['Neon','Supabase','Cloudflare D1','Turso'])test(provider+' live telemetry services use named batches, recover lost acknowledgements and isolate history',{
  skip:['Cloudflare D1','Turso'].includes(provider)&&!DatabaseSync
},async t=>{
  const pg=['Neon','Supabase'].includes(provider),at=Date.parse('2026-12-23T12:00Z');
  let now=at,dropAck=false,rawCalls=0,batchCalls=0,seq=0,db,initialize,run;
  if(pg){
    db=new PGlite();t.after(()=>db.close());
    const q=async(sql,params)=>(await db.query(sql,params)).rows;
    // Existing PostgreSQL migration path; after setup every persistence call
    // below is through an explicit operation, never the legacy SQL fallback.
    await createSystem(q).init();await createOps(q).init();
    initialize=async()=>{};
    run=batch=>db.transaction(async tx=>{
      const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);
      return out;
    });
  }else{
    db=new DatabaseSync(':memory:');t.after(()=>db.close());
    initialize=async()=>{for(const {sql} of migration(undefined,provider==='Cloudflare D1'?'d1':'turso'))db.exec(sql);};
    run=async batch=>{
      db.exec('BEGIN');try{
        const out=batch.map(({sql,params})=>db.prepare(sql).all(...params));
        db.exec('COMMIT');return out;
      }catch(e){db.exec('ROLLBACK');throw e;}
    };
  }
  const adapter=operations(provider,async batch=>{
    batchCalls++;
    const rows=await run(batch);
    if(dropAck){dropAck=false;throw Error('Lost acknowledgement after commit');}
    return rows;
  });
  await initialize();
  const raw=async()=>{rawCalls++;throw Error('Unexpected raw SQL');};
  const options={operations:adapter,schemaInitializer:async()=>{},now:()=>now,id:()=>`fixture-${++seq}`,warn:()=>{}};
  const system=createSystem(raw,options),ops=createOps(raw,options);
  await system.init();await ops.init();
  now+=1800000;
  system.transition('room-a','pc',true);system.transition('room-b','helper',true);system.observe(true);
  await system.track(async()=>42);
  batchCalls=0;dropAck=true;
  assert.equal(await system.flush(),false);
  assert.equal(await system.flush(),true);
  assert.equal(await system.flush(),true);
  assert.equal(batchCalls,2);
  const h=await system.history('room-a');
  assert.equal(h.entries.filter(e=>e.kind==='pc_connected').length,1);
  assert.equal(h.entries.filter(e=>e.kind==='helper_connected').length,0);
  assert.equal(h.sessions.filter(e=>e.current).length,1);
  const m=await system.usage();
  assert.equal(m.week.at(-1).calls,1);
  assert.equal(m.storage.supported,pg);
  assert.equal(m.storage.tables.length,pg?13:0);

  ops.emit('room-a','paired');ops.emit('room-b','calendar_allowed');
  ops.sample('room-a','pc',31);ops.sample('room-b','helper',56);
  ops.measure('SELECT * FROM ytmr_calendar_v1',8,true);
  batchCalls=0;dropAck=true;
  assert.equal(await ops.flush(),false);
  ops.measure('SELECT * FROM ytmr_calendar_v1',4,false);
  assert.equal(await ops.flush(),true);
  assert.equal(await ops.flush(),true);
  assert.equal(batchCalls,2);
  assert.equal((await ops.list('room-a')).filter(e=>e.kind==='paired').length,1);
  assert.equal((await ops.list('room-a')).filter(e=>e.kind==='calendar_allowed').length,0);
  assert.deepEqual((await ops.analytics('room-a')).map(x=>x.ms),[31]);
  const [counts]=await ops.breakdown();assert.deepEqual(counts,{name:'Calendar',calls:2,errors:1,ms:12});
  batchCalls=0;await ops.setPreference('room-a',{push:true,cloud:{provider:false}});
  assert.equal(batchCalls,1,'ordinary preference write has no additional read');
  const restored=createOps(raw,options);await restored.init();
  assert.equal(restored.preference('room-a').push,true);
  assert.equal(restored.cloudEnabled(require('./calendar-neon').roomKey('room-a'),'cloud_provider_down'),false);
  assert.equal(restored.preference('room-b').push,false);
  // A committed preference patch may lose its acknowledgement. A later
  // independent owner patch must re-read and preserve the committed field.
  dropAck=true;await assert.rejects(ops.setPreference('room-a',{documents:false}),/Lost acknowledgement/);
  assert.equal(ops.preference('room-a').documents,true,'failed ACK cannot change cache');
  batchCalls=0;const read=await ops.setPreference('room-a',{readAt:now});
  assert.equal(batchCalls,2,'one fresh read then one exact conditional mutation');
  assert.equal(read.documents,false);assert.equal(read.push,true);assert.equal(read.readAt,now);
  // A concurrently stale instance has no authority to overwrite either.
  batchCalls=0;await assert.rejects(restored.setPreference('room-a',{calendar:false}),/changed or write unconfirmed/);
  assert.equal(batchCalls,1,'conflict is not automatically replayed');
  assert.equal(restored.preference('room-a').calendar,true);
  batchCalls=0;const next=await restored.setPreference('room-a',{calendar:false});
  assert.equal(batchCalls,2);assert.equal(next.documents,false);assert.equal(next.push,true);assert.equal(next.readAt,now);assert.equal(next.calendar,false);
  now+=31*86400000;assert.equal(await system.flush(),true);assert.equal(await ops.flush(),true);
  assert.equal((await system.history('room-a')).entries.filter(e=>e.kind==='pc_connected').length,0);
  assert.equal((await ops.list('room-a')).filter(e=>e.kind==='paired').length,0);
  assert.equal(rawCalls,0);
});

test('raw PostgreSQL preferences merge from verified base after lost ACK, preserve future fields and refuse lossy values',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const {roomKey}=require('./calendar-neon'),token='synthetic-room',scope=roomKey(token);
 let at=1700000000000,lose=false,reads=0,writes=0;
 const actual=async(sql,p)=>(await db.query(sql,p)).rows;
 const query=async(sql,p)=>{
   const rows=await actual(sql,p);
   if(/^SELECT scope,data::text AS data FROM ytmr_ops_prefs_v1 WHERE/.test(sql))reads++;
   if(/^(INSERT INTO|UPDATE) ytmr_ops_prefs_v1/.test(sql)){
     writes++;if(lose){lose=false;throw Error('synthetic lost preference ACK');}
   }
   return rows;
 };
 const opts={now:()=>at,warn:()=>{}};
 const ops=createOps(query,opts);await ops.init();
 lose=true;await assert.rejects(ops.setPreference(token,{push:true}),/lost preference ACK/);
 assert.equal(writes,1);assert.equal(ops.preference(token).push,false);
 assert.equal(JSON.parse((await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[scope]))[0].data).push,true);
 const p=await ops.setPreference(token,{readAt:at});
 assert.equal(p.push,true);assert.equal(p.readAt,at);assert.equal(reads,1);assert.equal(writes,2);
 const stale=createOps(query,opts);await stale.init();
 await ops.setPreference(token,{cloud:{provider:false}});
 const beforeReads=reads,beforeWrites=writes;
 await assert.rejects(stale.setPreference(token,{calendar:false}),/changed or write unconfirmed/);
 assert.equal(reads,beforeReads);assert.equal(writes,beforeWrites+1);
 const next=await stale.setPreference(token,{calendar:false});
 assert.equal(reads,beforeReads+1);assert.equal(writes,beforeWrites+2);
 assert.equal(next.cloud.provider,false);assert.equal(next.push,true);assert.equal(next.calendar,false);
 const future=roomKey('future-room'),wide=roomKey('wide-room'),legacy=roomKey('legacy-room');
 await actual('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES ($1,$2::jsonb),($3,$4::jsonb),($5,$6::jsonb)',
  [future,'{"readAt":7,"future":{"nested":"value"},"cloud":{"unknownFlag":true}}',wide,'{"readAt":8,"future":9223372036854775807}',
   legacy,'{"readAt":"9223372036854775807","cloud":{"provider":false,"backup":null,"future":true}}']);
 const reopened=createOps(query,opts);await reopened.init();
 await reopened.setPreference('future-room',{push:true,cloud:{provider:false}});
 const result=JSON.parse((await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[future]))[0].data);
 assert.deepEqual(result.future,{nested:'value'});assert.equal(result.cloud.unknownFlag,true);assert.equal(result.readAt,7);
 await reopened.setPreference('legacy-room',{push:true,cloud:{provider:true}});
 const legacyResult=JSON.parse((await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[legacy]))[0].data);
 assert.equal(legacyResult.readAt,'9223372036854775807','untouched known legacy field stays exact on wire');
 assert.equal(legacyResult.cloud.backup,null,'untouched normalized cloud field stays exact');
 assert.equal(legacyResult.cloud.future,true);assert.equal(legacyResult.cloud.provider,true);
 await reopened.setPreference('legacy-room',{readAt:at,cloud:{backup:false}});
 const explicit=JSON.parse((await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[legacy]))[0].data);
 assert.equal(explicit.readAt,at);assert.equal(explicit.cloud.backup,false);assert.equal(explicit.cloud.future,true);
 const old=(await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[wide]))[0].data;
 const count=writes;await assert.rejects(reopened.setPreference('wide-room',{push:true}),/cannot be merged safely/);
 assert.equal(writes,count);assert.equal((await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[wide]))[0].data,old);
});
