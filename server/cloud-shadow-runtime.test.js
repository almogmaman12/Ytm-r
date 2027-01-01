'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {migration,schemas,statements}=require('./cloud-portable');
const {inventory,inspect}=require('./cloud-checkpoints');
const {schemaState,provisionEmpty,createShadowRuntime}=require('./cloud-shadow-runtime');

function sqlite(t,provider){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const adapter={provider,run:async ops=>{
    db.exec('BEGIN IMMEDIATE');
    try{const rows=ops.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }};
  return {db,adapter};
}
test('explicit provisioning leaves an existing archive table intact and rejects a missing marker',async t=>{
  const {db,adapter}=sqlite(t,'turso');
  db.exec("CREATE TABLE ytmr_layout_replica_v1(id TEXT PRIMARY KEY,payload TEXT);INSERT INTO ytmr_layout_replica_v1 VALUES('archive','untouched')");
  assert.equal(await schemaState(adapter),'empty');
  await provisionEmpty(adapter);
  assert.equal(await schemaState(adapter),'ready');
  assert.equal((await inspect(adapter)).token,'new');
  assert.equal(db.prepare('SELECT payload FROM ytmr_layout_replica_v1').get().payload,'untouched');
  db.exec('DELETE FROM ytmr_shadow_checkpoint');
  await assert.rejects(provisionEmpty(adapter));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ytmr_shadow_checkpoint').get().n,0);
});
test('shadow runtime is gated, quota-aware, captures once and never elects an adapter',async t=>{
  const source=sqlite(t,'turso'),target=sqlite(t,'turso');
  await source.adapter.run(migration());
  await source.adapter.run([statements('turso','ytmr_devices_v1').upsert({id:'fictional',data:'{"enabled":true}'})]);
  let permission=false,captures=0,confirms=0,now=1_000_000;
  const proof={source:'Supabase',epoch:'18',cursor:'7',digest:'a'.repeat(64),ready:true};
  const router={portableSnapshot:async()=>{captures++;return {proof,data:await inventory(source.adapter)};},
    confirmSeal:async p=>{confirms++;return p===proof;}};
  const disabled=createShadowRuntime({router,target:target.adapter,budget:()=>true,now:()=>now});
  await disabled.tick();assert.equal(captures,0);assert.equal(disabled.status().phase,'disabled');
  const runtime=createShadowRuntime({enabled:true,router,target:target.adapter,budget:()=>permission,now:()=>now});
  await runtime.tick();assert.equal(runtime.status().phase,'deferred');
  permission=true;await runtime.sync();assert.equal(runtime.status().phase,'unprovisioned');
  assert.equal(captures,0);
  await runtime.initialize();assert.equal(runtime.status().phase,'verified');
  assert.equal(captures,1);assert(confirms>0);assert.equal(runtime.status().eligible,false);
  assert.equal(runtime.status().checkpoint.tables,Object.keys(schemas).length);
  assert.equal((await inventory(target.adapter)).digest,(await inventory(source.adapter)).digest);
  now+=1000;await runtime.tick();assert.equal(captures,1);
  now+=6*60*60*1000;await runtime.tick();assert.equal(captures,2);
});
test('mixed unknown schema is never provisioned or overwritten',async t=>{
  const {db,adapter}=sqlite(t,'d1');
  db.exec("CREATE TABLE ytmr_devices_v1(id TEXT PRIMARY KEY,legacy TEXT);INSERT INTO ytmr_devices_v1 VALUES ('x','keep')");
  await assert.rejects(provisionEmpty(adapter),/Shadow schema mismatch/);
  assert.equal(db.prepare('SELECT legacy FROM ytmr_devices_v1').get().legacy,'keep');
});

test('unknown mixed-case application tables block empty-shadow provisioning, including a race',async t=>{
  for(const provider of ['d1','turso']){
    const {db,adapter}=sqlite(t,provider);
    db.exec("CREATE TABLE YTMR_Future_V2 (id TEXT PRIMARY KEY,body TEXT);INSERT INTO YTMR_Future_V2 VALUES('x','keep')");
    await assert.rejects(provisionEmpty(adapter));
    assert.equal(db.prepare("SELECT body FROM YTMR_Future_V2").get().body,'keep');
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='ytmr_shadow_checkpoint'").get().n,0);
    db.exec('DROP TABLE YTMR_Future_V2');
    const run=adapter.run;let raced=false;
    const racing={...adapter,run:async batch=>{
      if(!raced&&batch.some(op=>op.sql.startsWith('CREATE TABLE ytmr_shadow_checkpoint'))){
        raced=true;
        db.exec("CREATE TABLE YTMR_Future_V2 (id TEXT PRIMARY KEY,body TEXT);INSERT INTO YTMR_Future_V2 VALUES('x','keep')");
      }
      return run(batch);
    }};
    await assert.rejects(provisionEmpty(racing));assert(raced);
    assert.equal(db.prepare("SELECT body FROM YTMR_Future_V2").get().body,'keep');
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='ytmr_shadow_checkpoint'").get().n,0);
  }
});

test('startup waits for a sealed source without provisioning or consuming target quota',async t=>{
  const target=sqlite(t,'turso');let sourceReady=false,captures=0,requests=0;
  const counted={...target.adapter,run:async b=>{requests++;return target.adapter.run(b);}};
  const router={portableSnapshot:async()=>{captures++;return null;},confirmSeal:async()=>false};
  const messages=[];
  const runtime=createShadowRuntime({enabled:true,target:counted,router,budget:()=>true,sourceReady:()=>sourceReady,log:(...x)=>messages.push(x)});
  await runtime.tick();await runtime.initialize();
  assert.equal(requests,0);assert.equal(captures,0);
  assert.equal(runtime.status().reason,'source_not_sealed');assert.equal(runtime.status().lastAttempt,null);
  assert.equal(messages.length,1,'defer reason logs only on state change');
  sourceReady=true;await runtime.sync();assert.equal(runtime.status().phase,'unprovisioned');
  await runtime.initialize();assert.equal(runtime.status().phase,'deferred');assert.equal(captures,1);
});
test('immutable capture can complete after source advances but remains historical and never eligible',async t=>{
  const source=sqlite(t,'turso'),target=sqlite(t,'turso');await source.adapter.run(migration());
  await source.adapter.run([statements('turso','ytmr_devices_v1').upsert({id:'fixture',data:'{"value":"old"}'})]);
  const proof=Object.freeze({source:'Supabase',epoch:'18',cursor:'7',digest:'a'.repeat(64),ready:true});
  let calls=0;
  const router={portableSnapshot:async()=>({proof,data:await inventory(source.adapter)}),
    confirmSeal:async()=>false,confirmShadowSeal:async p=>{assert.equal(p,proof);return ++calls>1?'historical':'current';}};
  const runtime=createShadowRuntime({enabled:true,target:target.adapter,router,budget:()=>true});
  await runtime.tick();await runtime.initialize();
  const status=runtime.status();assert.equal(status.phase,'verified');assert.equal(status.reason,'source_advanced');
  assert.equal(status.sourceAdvanced,true);assert.equal(status.eligible,false);assert.equal(status.checkpoint.tables,18);
  assert.equal((await inventory(source.adapter)).digest,(await inventory(target.adapter)).digest);
});

test('unsupported shadow provider cannot provision a schema or call its transport',async()=>{
  let requests=0;const target={provider:'postgres',run:async()=>{requests++;return [[]];}};
  await assert.rejects(provisionEmpty(target),/Unsupported shadow provider/);
  const runtime=createShadowRuntime({enabled:true,target,router:{portableSnapshot:async()=>null,confirmSeal:async()=>false},budget:()=>true});
  await runtime.tick();await runtime.initialize();
  assert.equal(runtime.status().phase,'blocked');assert.equal(requests,0);
});

test('legacy writer or D1 ownership witness database can never be provisioned as a shadow',async t=>{
  for(const name of ['ytmr_writer_guard','ytmr_writer_v1']){
    const {db,adapter}=sqlite(t,'d1');db.exec(`CREATE TABLE ${name}(id INTEGER PRIMARY KEY,body TEXT);INSERT INTO ${name} VALUES(1,'keep');`);
    await assert.rejects(provisionEmpty(adapter));assert.equal(db.prepare(`SELECT body FROM ${name}`).get().body,'keep');
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='ytmr_shadow_checkpoint'").get().n,0);
  }
});

test('a finite shadow attempt reserves the maximum local budget before target or source work',async t=>{
  const target=sqlite(t,'turso');let requests=0,amount=0,permit=false;
  const counted={...target.adapter,run:async b=>{requests++;return target.adapter.run(b);}};
  const runtime=createShadowRuntime({enabled:true,target:counted,router:{portableSnapshot:async()=>null,confirmSeal:async()=>false},
    budget:()=>true,reserveBudget:n=>{amount=n;return permit;}});
  await runtime.tick();assert.equal(amount,120);assert.equal(requests,0);assert.equal(runtime.status().reason,'quota_reserved');
  permit=true;await runtime.sync();assert.equal(runtime.status().phase,'unprovisioned');assert(requests>0);
});

test('15k-row fixture captures PG pages and copies Turso batches under independent bounded budgets',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
  const pg=new PGlite();t.after(()=>pg.close());
  for(const {sql} of postgresRecoveryMigration())await pg.exec(sql);
  await pg.exec("INSERT INTO ytmr_device_activity_v1(id,room_key,at_ms,data) SELECT 'row-'||lpad(i::text,5,'0'),'fictional',i,'{\"fixture\":true}'::jsonb FROM generate_series(1,15000) AS i");
  const target=sqlite(t,'turso');let reserve=0,sourceRead=0;
  const proof=Object.freeze({source:'Supabase',epoch:'41',cursor:'500',digest:'a'.repeat(64),ready:true});
  const router={portableSnapshot:async exporter=>pg.transaction(async tx=>({proof,data:await exporter(async(sql,params)=>{
    sourceRead++;return (await tx.query(sql,params)).rows;
  },proof)})),confirmSeal:async value=>value===proof};
  const runtime=createShadowRuntime({enabled:true,router,target:target.adapter,budget:()=>true,reserveBudget:n=>{reserve=n;return true;}});
  await runtime.tick();assert.equal(runtime.status().phase,'unprovisioned');
  await runtime.initialize();const status=runtime.status();
  assert.equal(status.phase,'verified',status.reason);
  assert.equal(reserve,120);
  assert.equal(status.checkpoint.rows,15000);assert.equal(status.checkpoint.tables,18);assert.equal(status.eligible,false);
  assert.equal(status.attemptMetrics.sourcePages,sourceRead);assert(sourceRead<60,sourceRead);
  assert(status.attemptMetrics.targetBatches<120,status.attemptMetrics.targetBatches);
  assert.equal(target.db.prepare('SELECT count(*) AS n FROM ytmr_device_activity_v1').get().n,15000);
  t.diagnostic('Synthetic PG pages '+sourceRead+', target batches '+status.attemptMetrics.targetBatches);
});

test('a quiet verified source permits one earlier historical catch-up but retains the 30-minute floor and hard reserves',async t=>{
  const source=sqlite(t,'turso'),target=sqlite(t,'turso');await source.adapter.run(migration());
  await source.adapter.run([statements('turso','ytmr_devices_v1').upsert({id:'fixture',data:'{}'})]);
  let now=1000000,capture=0,allow=true;
  const router={portableSnapshot:async()=>({proof:{source:'Supabase',epoch:String(++capture+10),cursor:String(capture),digest:'a'.repeat(64)},data:await inventory(source.adapter)}),
    confirmSeal:async()=>true,confirmShadowSeal:async()=>capture===1?'historical':'current'};
  const runtime=createShadowRuntime({enabled:true,target:target.adapter,router,now:()=>now,budget:()=>allow});
  await runtime.tick();await runtime.initialize();assert.equal(runtime.status().reason,'source_advanced');
  now+=15*60000;await runtime.tick({quietSeal:true});assert.equal(capture,1);
  now+=15*60000;allow=false;await runtime.tick({quietSeal:true});assert.equal(capture,1);
  // Deferred quota attempts still cannot consume the previous reservation.
  allow=true;now+=3600000;await runtime.tick({quietSeal:true});assert.equal(capture,2);assert.equal(runtime.status().eligible,false);
});

test('shadow busy flag covers the first schema read before the phase changes',async t=>{
  const target=sqlite(t,'turso');let entered,release;
  const reached=new Promise(r=>{entered=r;}),resume=new Promise(r=>{release=r;});
  let first=true;
  const slow={...target.adapter,run:async ops=>{if(first){first=false;entered();await resume;}return target.adapter.run(ops);}};
  const runtime=createShadowRuntime({enabled:true,target:slow,router:{portableSnapshot:async()=>null,confirmSeal:async()=>false},budget:()=>true});
  const work=runtime.tick();await reached;assert.equal(runtime.status().busy,true);release();await work;assert.equal(runtime.status().busy,false);
});

test('D1 provisioning requires its short-pattern physical schema; old DDL is never rewritten',async t=>{
  const d1=sqlite(t,'d1');
  assert.equal(await schemaState(d1.adapter),'empty');
  await provisionEmpty(d1.adapter);
  assert.equal(await schemaState(d1.adapter),'ready');
  const before=(await inventory(d1.adapter)).digest;
  // Legacy exact Turso DDL is not a valid hosted D1 layout. Refuse rather
  // than rebuilding a nonempty database or silently changing constraints.
  const old=sqlite(t,'d1');
  await old.adapter.run(migration());
  await old.adapter.run(require('./cloud-checkpoints').provision());
  await assert.rejects(schemaState(old.adapter),/Shadow schema mismatch/);
  await assert.rejects(provisionEmpty(old.adapter),/Shadow schema mismatch/);
  assert.equal((await inventory(d1.adapter)).digest,before);
});

test('advisory shadow gate reducer distinguishes never attempted, source and all observed maintenance deferrals without action or authority',()=>{
  const {shadowAdvisory}=require('./cloud-shadow-runtime');
  const now=10*3600000;
  const shadow=Object.freeze({enabled:true,phase:'pending',reason:'',busy:false,lastAttempt:null,nextCheck:null});
  const baseline=Object.freeze({shadow,now,authorityVerified:true,qualification:'verified',witnessReserve:true,targetReserve:true,sourceSealed:true});
  const check=(override,state,extra={})=>assert.deepEqual(shadowAdvisory({...baseline,...override}),{state,observedAt:now,neverAttempted:(override.shadow||shadow).lastAttempt===null,...extra});
  check({},'awaiting_first_attempt');
  check({shadow:{...shadow,enabled:false}},'disabled');
  check({shadow:{...shadow,phase:'blocked',reason:'adapter_unavailable'}},'adapter_unavailable');
  check({stopped:true},'stopped');
  check({authorityVerified:false},'authority_unverified');
  check({replicaUnavailable:true},'primary_replication_blocked');
  check({shadow:{...shadow,busy:true}},'shadow_running');
  for(const priority of ['archive_priority','backup_priority','application_validation_priority','maintenance_priority'])check({priority},priority);
  check({qualification:'blocked'},'turso_validation_unverified');
  check({qualification:'not_run',qualificationBusy:true},'turso_validation_running');
  check({witnessReserve:false},'witness_reserve_unconfirmed');
  check({targetReserve:false},'target_budget_reserved');
  check({sourceSealed:false},'source_not_sealed');
  check({shadow:{...shadow,phase:'unprovisioned',lastAttempt:now-1000}},'owner_initialization_required');
  check({shadow:{...shadow,phase:'unprovisioned',lastAttempt:now-1000},automaticBootstrap:true},'awaiting_scheduler');
  check({shadow:{...shadow,lastAttempt:now-1000,nextCheck:now+1000}},'cooldown',{retryNotBefore:now+1000});
  check({shadow:{...shadow,lastAttempt:now-1000,nextCheck:now+3600000,phase:'verified',reason:'source_advanced'},quietSeal:true},'cooldown',{retryNotBefore:now-1000+1800000});
  check({shadow:{...shadow,lastAttempt:now-3600000,nextCheck:now+1,phase:'verified',reason:'source_advanced'},quietSeal:true},'awaiting_scheduler');
  check({shadow:{...shadow,lastAttempt:now-1000,nextCheck:now}},'awaiting_scheduler');
  assert.equal(shadowAdvisory({now}).state,'evidence_unavailable');
  assert.equal(shadowAdvisory({...baseline,now:NaN}).state,'evidence_unavailable');
  assert.deepEqual(shadow,{enabled:true,phase:'pending',reason:'',busy:false,lastAttempt:null,nextCheck:null});
});

test('schema metadata includes trigger targets without a redundant guarded transaction on either SQLite dialect',async t=>{
  for(const provider of ['d1','turso']){
    const {db,adapter}=sqlite(t,provider);
    await provisionEmpty(adapter);
    db.exec('CREATE TABLE unrelated_fixture(id INTEGER PRIMARY KEY); CREATE TRIGGER unrelated_fixture_trigger AFTER INSERT ON unrelated_fixture BEGIN SELECT 1; END;');
    const calls=[];
    const counted={...adapter,run:async ops=>{calls.push(ops.map(o=>o.sql));return adapter.run(ops);}};
    const oldMetadata=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger','view') ORDER BY name").all();
    const oldTriggers=db.prepare("SELECT name,tbl_name FROM sqlite_schema WHERE type='trigger'").all();
    const combined=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger','view') ORDER BY name").all();
    assert.deepEqual(combined.map(({tbl_name,...r})=>r),oldMetadata.map(r=>({...r})));
    assert.deepEqual(combined.filter(r=>r.type==='trigger').map(({name,tbl_name})=>({name,tbl_name})),oldTriggers.map(r=>({...r})));
    assert.equal(await schemaState(counted),'ready');assert.equal(calls.length,2,provider);
    assert(calls.every(ops=>ops.length===2&&ops[0].includes('AS shadow_safe')),'every transaction retains dependency guard');
    assert(calls[0][1].includes('SELECT type,name,tbl_name,sql'));assert(calls[1][1].includes('SELECT token,manifest'));
    calls.length=0;
    db.exec('CREATE TRIGGER unsafe_fixture_trigger AFTER UPDATE ON ytmr_devices_v1 BEGIN SELECT 1; END;');
    await assert.rejects(schemaState(counted));assert.equal(calls.length,1,'unsafe trigger fails first guarded read');
    db.exec('DROP TRIGGER unsafe_fixture_trigger');
    // A dependency appearing after the catalog read but before marker
    // inspection must still fail in the next guarded atomic transaction.
    let attempted=0;
    const raced={...adapter,run:async ops=>{
      if(++attempted===2)db.exec('CREATE TRIGGER late_fixture_trigger AFTER UPDATE ON ytmr_shadow_checkpoint BEGIN SELECT 1; END;');
      return adapter.run(ops);
    }};
    await assert.rejects(schemaState(raced));assert.equal(attempted,2);
  }
});


test('automatic shadow preflight deferrals have separate reason cooldowns before any copy attempt, with explicit sync bypass',async t=>{
  const target=sqlite(t,'turso');
  let at=10_000_000,quota=false,sealed=false,availableChecks=0,sourceChecks=0,reserveChecks=0,requests=0,captures=0;
  const log=[],counted={...target.adapter,run:async b=>{requests++;return target.adapter.run(b);}};
  const runtime=createShadowRuntime({enabled:true,target:counted,
    router:{portableSnapshot:async()=>{captures++;return null;},confirmSeal:async()=>false},
    budget:()=>{availableChecks++;return quota;},sourceReady:()=>{sourceChecks++;return sealed;},
    reserveBudget:()=>{reserveChecks++;return true;},now:()=>at,log:(...x)=>log.push(x)});
  await runtime.tick();assert.equal(runtime.status().reason,'quota_reserved');
  assert.equal(runtime.status().lastAttempt,null);assert.equal(runtime.status().nextCheck,at+3600000);
  assert.equal(availableChecks,1);assert.equal(sourceChecks,0);assert.equal(reserveChecks,0);
  for(let minute=1;minute<60;minute++){at+=60000;quota=minute%2===0;await runtime.tick();}
  assert.equal(availableChecks,1);assert.equal(log.length,1);assert.equal(requests,0);assert.equal(captures,0);
  at+=60000;quota=true;sealed=false;await runtime.tick();
  assert.equal(runtime.status().reason,'source_not_sealed');assert.equal(runtime.status().nextCheck,at+300000);
  assert.equal(availableChecks,2);assert.equal(sourceChecks,1);assert.equal(log.length,2);
  for(let minute=1;minute<5;minute++){at+=60000;quota=false;await runtime.tick();}
  assert.equal(availableChecks,2);assert.equal(log.length,2);assert.equal(requests,0);
  at+=60000;await runtime.tick();assert.equal(runtime.status().reason,'quota_reserved');
  assert.equal(availableChecks,3);assert.equal(log.length,3);assert.equal(runtime.status().lastAttempt,null);
  quota=sealed=true;await runtime.sync();
  assert.equal(runtime.status().phase,'unprovisioned');assert.equal(runtime.status().lastAttempt,at);
  assert(requests>0);assert.equal(captures,0);assert.equal(reserveChecks,1);
  // The existing real-attempt floor still blocks immediate ordinary sync.
  const prior=requests;await runtime.sync();assert.equal(requests,prior);
});

test('dirty sampling cannot indefinitely postpone a sealed opportunity after the original source wait',async t=>{
  const target=sqlite(t,'turso');let at=10_000_000,sealed=false,requests=0,captures=0,reservations=0;
  const runtime=createShadowRuntime({enabled:true,target:{...target.adapter,run:async b=>{requests++;return target.adapter.run(b);}},
    router:{portableSnapshot:async()=>{captures++;return null;},confirmSeal:async()=>false},
    budget:()=>true,reserveBudget:()=>{reservations++;return true;},sourceReady:()=>sealed,now:()=>at});
  await runtime.tick();const due=at+300000;assert.equal(runtime.status().nextCheck,due);
  for(let minute=1;minute<=12;minute++){at+=60000;await runtime.tick();assert.equal(runtime.status().nextCheck,due);}
  assert.equal(requests+captures+reservations,0);
  sealed=true;await runtime.tick();assert.equal(runtime.status().phase,'unprovisioned');
  assert.equal(runtime.status().lastAttempt,at);assert(requests>0);assert.equal(reservations,1);assert.equal(captures,0);
  const before=requests;await runtime.tick();assert.equal(requests,before,'existing actual-attempt floor remains intact');
});

test('sealed opportunity coalesces exact ready hints, drops queued stale authority and stops without optional work',async()=>{
  const {createCheckpointOpportunity}=require('./cloud-shadow-runtime');
  const queue=[],seen=[];let enabled=true,latest=null,release;
  const first={},second={},third={},fourth={},fifth={};
  const opportunity=createCheckpointOpportunity({schedule:fn=>queue.push(fn),active:()=>enabled,
    current:proof=>proof===latest,run:proof=>{seen.push(proof);return new Promise(r=>{release=r;});}});
  assert.equal(opportunity.notify(first),false);assert.equal(queue.length,0);
  latest=first;enabled=false;assert.equal(opportunity.notify(first),false);assert.equal(queue.length,0);
  enabled=true;assert.equal(opportunity.notify(first),true);assert.equal(queue.length,1);
  latest=second;assert.equal(opportunity.notify(second),true);assert.equal(queue.length,1);
  queue.shift()();assert.deepEqual(seen,[second]);assert.equal(queue.length,0);
  latest=third;assert.equal(opportunity.notify(third),false);assert.equal(queue.length,0,'new seal during admitted attempt does not schedule another attempt');
  release();await new Promise(r=>setImmediate(r));
  assert.equal(opportunity.notify(third),true);latest=fourth;queue.shift()();assert.deepEqual(seen,[second],'queued proof became stale');
  assert.equal(opportunity.notify(fourth),true);assert.equal(queue.length,1);
  opportunity.stop();queue.shift()();latest=fifth;assert.equal(opportunity.notify(fifth),false);assert.deepEqual(seen,[second]);
});
