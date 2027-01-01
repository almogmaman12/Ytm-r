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
  assert.equal(batchCalls,3,'two dispatches and one bounded scoped duplicate readback');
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
  assert.equal(batchCalls,3,'two dispatches plus exactly one scoped readback for definite immutable duplicates');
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

test('raw PostgreSQL preferences merge from verified base after lost ACK, preserve future fields and wide values losslessly',async t=>{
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
 const count=writes;await reopened.setPreference('wide-room',{push:true});
 assert.equal(writes,count+1);
 const persistedWide=(await actual('SELECT data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[wide]))[0].data;
 assert.match(persistedWide,/"future"\s*:\s*9223372036854775807/);
 assert.equal(JSON.parse(persistedWide).push,true);
});

for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' lossless owner preference patch preserves unknown wide JSON and exact native predecessor',
 {skip:!DatabaseSync&&['Cloudflare D1','Turso'].includes(mode)},async t=>{
 const {canonicalJson}=require('./cloud-portable'),{postgresRecoveryMigration}=require('./cloud-portable-recovery'),{roomKey}=require('./calendar-neon');
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 const dialect=mode==='Cloudflare D1'?'d1':'turso';
 if(sqlite)for(const {sql} of migration(undefined,dialect))db.exec(sql);
 else for(const {sql} of postgresRecoveryMigration())await db.query(sql);
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const mark1=sqlite?'?1':'$1',mark2=sqlite?'?2':'$2::jsonb',token='synthetic-wide-owner',scope=roomKey(token),badToken='synthetic-bad-owner',bad=roomKey(badToken),dupToken='synthetic-dup-owner',dup=roomKey(dupToken);
 const initial=String.raw` { "push": true, "readAt":"9223372036854775807", "cloud":{"provider":false,"backup":null,"future":{"wide":-9223372036854775808,"fraction":0.00000000000000000000000000001,"text":"quote \" comma , bracket ]"}}, "unknown":{"wide":9223372036854775807,"scale":1.000,"arr":[true,{"wide":9223372036854775806}]}, "__proto__":{"polluted":true} } `;
 const put=async(k,data)=>native('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES ('+mark1+','+mark2+') ON CONFLICT(scope) DO UPDATE SET data=excluded.data',[k,data]);
 const read=async k=>(await native('SELECT CAST(data AS TEXT) AS data FROM ytmr_ops_prefs_v1 WHERE scope='+mark1,[k]))[0]?.data;
 await put(scope,initial);await put(bad,'{"push":true,"cloud":[false,true]}');
 const duplicate='{"cloud":{"provider":true,"future":{"same":1,"same":2}}}';
 if(sqlite)await put(dup,duplicate);
 let reads=0,writes=0,lose=false,now=1700000000000;
 const prefWrite=sql=>/^(INSERT INTO|UPDATE) "?ytmr_ops_prefs_v1"?/.test(sql);
 const prefRead=sql=>/^SELECT/i.test(sql)&&sql.includes('ytmr_ops_prefs_v1')&&/WHERE/i.test(sql);
 const raw=async(sql,params=[])=>{
  const r=await native(sql,params);
  if(prefRead(sql))reads++;
  if(prefWrite(sql)){writes++;if(lose){lose=false;throw Error('synthetic lost ACK');}}
  return r;
 };
 const run=async batch=>{
  let rows;const write=batch.some(x=>prefWrite(x.sql)),query=batch.some(x=>prefRead(x.sql));
  if(sqlite){db.exec('BEGIN IMMEDIATE');try{rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
  else rows=await db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
  if(query)reads++;
  if(write){writes++;if(lose){lose=false;throw Error('synthetic lost ACK');}}
  return rows;
 };
 const named=mode==='raw'?null:operations(mode,run),opts={now:()=>now,warn:()=>{},...(named?{operations:named,schemaInitializer:async()=>{}}:{})};
 if(named){
  const exact=await named.getOpsPreferences(scope,true),ordinary=await named.getOpsPreferences(scope);
  assert.equal(exact,await read(scope));assert.equal(ordinary,canonicalJson(exact));
  if(sqlite)assert.equal(exact,initial,'observe exact noncanonical native SQLite predecessor');
 }
 reads=0;
 const service=createOps(mode==='raw'?raw:()=>{throw Error('raw route reached named adapter');},opts);
 await service.init();assert.equal(reads+writes,0);
 assert.equal(service.preference(token).cloud.provider,false);
 const updated=await service.setPreference(token,{cloud:{provider:true},documents:false});
 assert.equal(updated.cloud.provider,true);assert.equal(updated.documents,false);assert.equal(reads,0);assert.equal(writes,1,'first actual patch has no extra read');
 const actual=canonicalJson(await read(scope));
 const expected=canonicalJson(String.raw`{"readAt":"9223372036854775807","push":true,"documents":false,"calendar":true,"cloud":{"quota":true,"provider":true,"sync":true,"routing":true,"backup":null,"future":{"wide":-9223372036854775808,"fraction":0.00000000000000000000000000001,"text":"quote \" comma , bracket ]"}},"unknown":{"wide":9223372036854775807,"scale":1,"arr":[true,{"wide":9223372036854775806}]},"__proto__":{"polluted":true}}`);
 assert.equal(actual,expected,'all unknown raw canonical values and untouched legacy fields retained exactly');
 assert.equal({}.polluted,undefined,'raw owner fields never mutate JS prototypes');
 // A native representation-only change must conflict with the stale
 // observed base even when the JSON value is semantically equal.
 const observed=await read(scope),rewritten=observed.replace(/"scale"\s*:\s*1(?=[,}])/,'"scale":1.00');
 assert.notEqual(rewritten,observed);await put(scope,rewritten);
 const external=await read(scope);
 assert.notEqual(external,observed,'native JSONB/text preserves alternate numeral scale');
 assert.equal(canonicalJson(external),canonicalJson(observed));
 const n=writes;await assert.rejects(service.setPreference(token,{calendar:false}),/changed or write unconfirmed/);
 assert.equal(writes,n+1);assert.equal(reads,0,'no automatic retry/read on conflict');
 const fresh=await service.setPreference(token,{calendar:false});assert.equal(fresh.calendar,false);assert.equal(reads,1);assert.equal(writes,n+2);
 assert.equal(canonicalJson(await read(scope)),expected.replace('"calendar":true','"calendar":false'));
 lose=true;const before=writes;await assert.rejects(service.setPreference(token,{push:false}),/lost ACK/);
 assert.equal(writes,before+1);assert.equal(reads,1);assert.equal(service.preference(token).push,true,'existing cache behavior on uncertain write unchanged');
 const next=await service.setPreference(token,{readAt:now});assert.equal(next.push,false);assert.equal(reads,2);assert.equal(writes,before+2);
 const final=canonicalJson(await read(scope));
 assert.equal(final,expected.replace('"calendar":true','"calendar":false').replace('"push":true','"push":false').replace('"readAt":"9223372036854775807"','"readAt":1700000000000'));
 const beforeBad=writes;await assert.rejects(service.setPreference(badToken,{push:false}),/cannot be merged safely/);assert.equal(writes,beforeBad,'malformed cloud object cannot be overwritten');
 assert.equal(canonicalJson(await read(bad)),'{"cloud":[false,true],"push":true}');
 if(sqlite){
  const beforeRead=reads;await assert.rejects(service.setPreference(dupToken,{push:false}));assert.equal(writes,beforeBad);assert.equal(reads,beforeRead+1,'valid scope with malformed nested duplicate cannot be treated as absent');
  assert.equal(await read(dup),duplicate);
 }
 if(named){
  // Existing canonical callers are unaffected by the optional exact-native
  // contract. All persisted fields are still returned canonically by default.
  const old=await named.getOpsPreferences(scope);
  assert.equal(old,final);
  assert.equal(await named.setOpsPreferences(scope,old,old),old);
  assert.equal(await named.getOpsPreferences(scope,true),await read(scope));
 }
});

test('relay start proof refuses malformed/ended/wrong boot and reads only after definite no-row insert',async()=>{
 const {createBatchOps,confirmRelayStart}=require('./cloud-batch-ops'),boot='synthetic-boot',at='9007199254740993';
 const fresh={id:boot,started_ms:at,observed_ms:at,ended_ms:null},advanced={...fresh,observed_ms:'9007199254740994'};
 assert.deepEqual(confirmRelayStart([fresh],boot,at,true),fresh);
 assert.deepEqual(confirmRelayStart([advanced],boot,at),advanced);
 for(const rows of [undefined,null,{},Array(1),[],[null],[{}],[fresh,fresh],[advanced],
  ...[{id:'other'},{started_ms:'9007199254740992'},{observed_ms:'9007199254740992'},{started_ms:9007199254740992},
    {observed_ms:9007199254740992},{ended_ms:at},{observed_ms:'-0'},{extra:true}].map(p=>[{...fresh,...p}])])
   assert.throws(()=>confirmRelayStart(rows,boot,at,true),/Relay start outcome unconfirmed/);
 for(const result of [undefined,null,{},[],Array(1),[[fresh],[]],[undefined],[null],[{}],[[{}]],[[fresh,fresh]],[[advanced]]]){
  let calls=0;const adapter=createBatchOps('postgres',async()=>{calls++;return result;});
  await assert.rejects(adapter.startRelay(boot,at));assert.equal(calls,1,'malformed result cannot trigger readback');
 }
 let calls=0;
 const good=createBatchOps('postgres',async batch=>{calls++;assert.match(batch[0].sql,/INSERT INTO ytmr_relay_sessions_v1.*RETURNING id/);return [[fresh]];});
 assert.deepEqual(await good.startRelay(boot,at),fresh);assert.equal(calls,1);
 await assert.rejects(good.startRelay(boot,'-1'));await assert.rejects(good.startRelay('',at));assert.equal(calls,1,'invalid identity rejected before dispatch');
 for(const existing of [[advanced],[],[{...advanced,started_ms:'9007199254740992'}],[{...advanced,ended_ms:at}] ]){
  let n=0;const adapter=createBatchOps('postgres',async batch=>{
   n++;if(n===1)return [[]];assert.match(batch[0].sql,/SELECT.*FROM "ytmr_relay_sessions_v1"/);assert.deepEqual(batch[0].params,[boot]);return [existing];
  });
  if(existing[0]===advanced)assert.deepEqual(await adapter.startRelay(boot,at),advanced);
  else await assert.rejects(adapter.startRelay(boot,at),/Relay start outcome unconfirmed/);
  assert.equal(n,2,'known conflict gets exactly one scoped read, no retry');
 }
 let unknownCalls=0;const unknown=createBatchOps('postgres',async()=>{unknownCalls++;throw Error('lost commit ACK');});
 await assert.rejects(unknown.startRelay(boot,at),/lost commit ACK/);assert.equal(unknownCalls,1);
});

for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' real relay startup lost ACK, immutable boot conflict and one startup event across retries',
 {skip:!DatabaseSync&&['Cloudflare D1','Turso'].includes(mode)},async t=>{
 const {postgresRecoveryMigration}=require('./cloud-portable-recovery'),{roomKey}=require('./calendar-neon');
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 const dialect=mode==='Cloudflare D1'?'d1':'turso';
 if(sqlite)for(const {sql} of migration(undefined,dialect))db.exec(sql);else for(const {sql} of postgresRecoveryMigration())await db.query(sql);
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const mark1=sqlite?'?1':'$1',mark2=sqlite?'CAST(?2 AS INTEGER)':'$2::bigint';
 const boot='synthetic-current-boot',otherBoot='synthetic-foreign-boot',now=1700000000000;
 await native('INSERT INTO ytmr_relay_sessions_v1(id,started_ms,observed_ms) VALUES ('+mark1+','+mark2+','+mark2+')',[otherBoot,String(now)]);
 const foreignScope=roomKey('other-synthetic-room');
 if(sqlite)await native('INSERT INTO ytmr_connections_v1(id,scope,at_ms,kind) VALUES (?1,?2,CAST(?3 AS INTEGER),?4)',['foreign-event',foreignScope,String(now),'pc_connected']);
 else await native('INSERT INTO ytmr_connections_v1(id,scope,at_ms,kind) VALUES ($1,$2,$3::bigint,$4)',['foreign-event',foreignScope,String(now),'pc_connected']);
 let startWrites=0,startReads=0,eventWrites=0,loseStart=true,loseEvent=false,readFault=null,schemas=0,seq=0;
 const startWrite=sql=>/^INSERT INTO ytmr_relay_sessions_v1/.test(sql)&&sql.includes('RETURNING');
 const startRead=sql=>/^SELECT/i.test(sql)&&sql.includes('ytmr_relay_sessions_v1')&&/WHERE.*id.*=/.test(sql);
 const eventWrite=sql=>sql.includes('INSERT INTO ytmr_connections_v1');
 function after(batch,result){
  if(batch.some(x=>startWrite(x.sql))){startWrites++;if(loseStart){loseStart=false;throw Error('lost boot commit ACK');}}
  if(batch.some(x=>startRead(x.sql))){startReads++;if(readFault){const f=readFault;readFault=null;return [f(result[0])];}}
  if(batch.some(x=>eventWrite(x.sql))){eventWrites++;if(loseEvent){loseEvent=false;throw Error('lost startup event ACK');}}
  return result;
 }
 const raw=async(sql,p=[])=>after([{sql,params:p}],[await native(sql,p)])[0];
 const run=async batch=>{
  let rows;
  if(sqlite){db.exec('BEGIN IMMEDIATE');try{rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
  else rows=await db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
  return after(batch,rows);
 };
 const named=mode==='raw'?null:operations(mode,run),service=createSystem(mode==='raw'?raw:()=>{throw Error('Raw route reached named adapter');},{
  now:()=>now,id:()=>seq++===0?boot:'synthetic-event-'+seq,warn:()=>{},...(named?{operations:named,schemaInitializer:async()=>{schemas++;return true;}}:{})});
 const events=()=>native('SELECT id,scope,kind FROM ytmr_connections_v1 ORDER BY id');
 const bootRow=async who=>(await native('SELECT id,CAST(started_ms AS TEXT) AS started_ms,CAST(observed_ms AS TEXT) AS observed_ms,CAST(ended_ms AS TEXT) AS ended_ms FROM ytmr_relay_sessions_v1 WHERE id='+mark1,[who]))[0];
 service.transition('synthetic-own-room','pc',true);
 await assert.rejects(service.init(),/lost boot commit ACK/);
 assert.equal(startWrites,1);assert.equal(startReads,0,'ambiguous boot ACK never triggers readback automatically');
 assert.equal(eventWrites,0);assert.equal((await events()).length,1,'no relay-started before boot proof');
 assert.equal((await bootRow(boot)).started_ms,String(now),'actual boot insert committed before lost ACK');
 assert.equal(await service.flush(),false,'pending events cannot be reported saved before startup proof');
 assert.equal(eventWrites,0);
 // Next independent startup retry can verify exact active duplicate and
 // attempt telemetry flush. Inject a lost event ACK after actual commit.
 loseEvent=true;assert.equal(await service.init(),false);
 assert.equal(startWrites,2);assert.equal(startReads,1);assert.equal(eventWrites,1);
 let persisted=await events();assert.equal(persisted.length,3);
 assert.equal(persisted.filter(r=>r.kind==='relay_started'&&r.scope==='*').length,1);
 assert.equal(persisted.filter(r=>r.scope===roomKey('synthetic-own-room')&&r.kind==='pc_connected').length,1);
 assert.equal(await service.init(),true);assert.equal(startWrites,3);assert.equal(startReads,2);assert.equal(eventWrites,2);
 persisted=await events();assert.equal(persisted.length,3,'stable pending ID replay creates no duplicate start or connection');
 assert.equal(await service.init(),true);assert.equal(startWrites,4);assert.equal(startReads,3);assert.equal(eventWrites,2,'no new relay_started after successful revalidation');
 if(named)assert.equal(schemas,4,'every independent startup attempt verifies schema again');
 // A malformed existing-row result cannot establish readiness.
 readFault=rows=>[{...rows[0],id:otherBoot}];
 await assert.rejects(service.init(),/Relay start outcome unconfirmed/);assert.equal(startWrites,5);assert.equal(startReads,4);assert.equal(eventWrites,2);
 // A later independent attempt sees the same active boot and does not
 // overwrite its legitimately advanced observation.
 await native('UPDATE ytmr_relay_sessions_v1 SET observed_ms='+mark2+' WHERE id='+mark1,[boot,String(now+5000)]);
 assert.equal(await service.init(),true);assert.equal((await bootRow(boot)).observed_ms,String(now+5000));assert.equal(eventWrites,2);
 // A collided start timestamp or ended boot must not be silently accepted.
 await native('UPDATE ytmr_relay_sessions_v1 SET started_ms='+mark2+' WHERE id='+mark1,[boot,String(now-1)]);
 await assert.rejects(service.init(),/Relay start outcome unconfirmed/);assert.equal(eventWrites,2);
 await native('UPDATE ytmr_relay_sessions_v1 SET started_ms='+mark2+' WHERE id='+mark1,[boot,String(now)]);
 await native('UPDATE ytmr_relay_sessions_v1 SET ended_ms='+mark2+' WHERE id='+mark1,[boot,String(now+5000)]);
 await assert.rejects(service.init(),/Relay start outcome unconfirmed/);assert.equal(eventWrites,2);
 assert.deepEqual({...await bootRow(otherBoot)},{id:otherBoot,started_ms:String(now),observed_ms:String(now),ended_ms:null});
 assert.deepEqual(await events(),persisted,'foreign and existing telemetry not changed by failed boot verification');
});
