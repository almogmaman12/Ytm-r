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
  await ops.setPreference('room-a',{push:true,cloud:{provider:false}});
  const restored=createOps(raw,options);await restored.init();
  assert.equal(restored.preference('room-a').push,true);
  assert.equal(restored.cloudEnabled(require('./calendar-neon').roomKey('room-a'),'cloud_provider_down'),false);
  assert.equal(restored.preference('room-b').push,false);
  now+=31*86400000;assert.equal(await system.flush(),true);assert.equal(await ops.flush(),true);
  assert.equal((await system.history('room-a')).entries.filter(e=>e.kind==='pc_connected').length,0);
  assert.equal((await ops.list('room-a')).filter(e=>e.kind==='paired').length,0);
  assert.equal(rawCalls,0);
});
