import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createTursoV3FixtureTransport} from './cloud-turso-v3-fixture-transport.mjs';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import atomic from './cloud-atomic.js';
const NS='a'.repeat(64),GEN='b'.repeat(64),MIG='c'.repeat(64),TR='d'.repeat(64),AT=1700000000000,PRIOR='9007199254740993',EPOCH='9007199254740994';
const GUARD='ytmr_portable_writer_guard_v1',TICKET='ytmr_portable_writer_ticket_v1';
const DEVICE={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
const scope={version:1,kind:'turso-v3-isolated-disposable',provider:'Turso',attemptId:'1'.repeat(64),databaseDigest:'2'.repeat(64),groupDigest:'3'.repeat(64),
  inventoryDigest:'4'.repeat(64),principalScopeDigest:'5'.repeat(64),namespace:NS,generation:GEN,issuedAt:AT,expiresAt:AT+300000,maxBatches:128};
function hrana(db){
  let count=0,hook=null,fail=null;
  const sendBatch=async(payload,options={})=>{
    assert.ok(payload.steps.length<=32);assert.ok(Buffer.byteLength(JSON.stringify(payload))<=262144);if(options.timeoutMs!==undefined)assert.ok(options.timeoutMs>0&&options.timeoutMs<=10000);
    count++;const sql=payload.steps.map(x=>x.stmt.sql);
    if(hook?.match(sql)){const fn=hook.fn;hook=null;fn();}
    const step_results=[],step_errors=[];
    const ok=c=>!c||c.type==='not'?!c||!ok(c.cond):!!step_results[c.step]&&!step_errors[c.step];
    for(const {condition,stmt} of payload.steps){
      if(!ok(condition)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);const args=(stmt.args||[]).map(a=>a.type==='integer'?BigInt(a.value):a.type==='null'?null:a.value);
        const cols=q.columns().map(({name})=>({name}));const rows=q.all(...args).map(row=>cols.map(({name})=>{const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};}));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    if(fail?.(sql)){fail=null;throw Error('Synthetic lost Hrana response');}
    return {step_results,step_errors};
  };
  return {sendBatch,count:()=>count,hook:(match,fn)=>hook={match,fn},lose:match=>fail=match};
}
async function fixture(t,options={}){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const x of sqliteV3FixtureSchema('turso',{generationBound:true}))db.prepare(x.sql).run(...x.params);
  db.prepare('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)').run(NS,'Turso');db.prepare('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?,?)').run(NS,GEN,scope.databaseDigest);
  db.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10').run(PRIOR);
  const h=hrana(db);
  const native=sqliteV3Fixture({namespace:NS,provider:'Turso',fixtureGeneration:GEN,fixtureDatabaseDigest:scope.databaseDigest,runAtomic:atomic.turso(h.sendBatch),readAuthority:async()=>null});
  const {p}=await native.captureFixtureCheckpoint();db.prepare('UPDATE '+GUARD+' SET digest=?').run(p.digest);
  const claim={namespace:NS,migrationId:MIG,epoch:EPOCH,transferId:TR,target:'Turso',priorEpoch:PRIOR,checkpoint:p};
  const legacyEpoch=String(BigInt(PRIOR)-1n),legacy={migrationId:MIG,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Supabase',epoch:legacyEpoch,checkpoint:p};
  const retirement={namespace:NS,migrationId:MIG,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch,retiredEpoch:PRIOR,checkpoint:p,
    floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:PRIOR,phase:'retired_v2:'+MIG,checkpointDigest:p.digest,proofDigest:'4'.repeat(64)}]))};
  const st=phase=>JSON.stringify({version:3,namespace:NS,index:'1',phase,epoch:EPOCH,owner:'Turso',legacy,retirement,checkpoint:p,transfer:{id:TR,from:null,target:'Turso',priorEpoch:PRIOR,checkpoint:p}});
  let raw=st('pending'),clock=AT,budget=true,reserved=0,quarantined=false;
  const make=(over={})=>createTursoV3FixtureTransport({scope,sendBatch:h.sendBatch,readAuthority:async()=>raw,now:()=>clock,
    reserve:async cost=>{assert.deepEqual(cost,{nativeBatches:1});reserved++;return budget;},quarantine:()=>{quarantined=true;},isQuarantined:()=>quarantined,...over});
  return {db,h,claim,make,phase:x=>raw=st(x),setRaw:x=>raw=x,setClock:x=>clock=x,budget:x=>budget=x,reserved:()=>reserved};
}
test('Turso v3 server-owned named/authority transport on real SQLite/Hrana atomic steps and generation marker',async t=>{
  const f=await fixture(t),a=f.make();assert.equal(a.productionEligible,false);assert.equal(a.runAtomic,undefined);
  assert.equal((await a.inspect()).phase,'standby');assert.equal(await a.verifySeal(PRIOR,f.claim.checkpoint),true);assert.equal(await a.activate(f.claim),true);
  f.phase('active');assert.equal(await a.verifyActiveSchema(f.claim),true);await a.invoke(f.claim,'insertDevice',[DEVICE]);assert.deepEqual(await a.invoke(f.claim,'lookupDevice',[DEVICE.id]),DEVICE);
  await a.close();await assert.rejects(a.inspect());const cold=f.make();assert.equal(await cold.freeze(f.claim),true);assert.equal((await cold.inspect()).phase,'frozen');
  assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,11);assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
});
test('Turso scope and exact schema generation checks reject malformed/changed scope, unrelated object, and mutation race',async t=>{
  const f=await fixture(t);assert.throws(()=>f.make({scope:{...scope,kind:'live'}}));assert.throws(()=>f.make({scope:{...scope,expiresAt:AT}}));
  const a=f.make();await a.activate(f.claim);f.phase('active');
  f.h.hook(sql=>sql.some(x=>x.startsWith('INSERT INTO '+TICKET)),()=>f.db.prepare('UPDATE ytmr_v3_fixture_generation SET generation=?').run('f'.repeat(64)));
  await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));assert.equal(f.db.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,10);
  const other=await fixture(t);other.db.prepare('UPDATE ytmr_v3_fixture_generation SET database_digest=?').run('f'.repeat(64));await assert.rejects(other.make().inspect());
  const view=await fixture(t);view.db.exec('CREATE VIEW unknown AS SELECT 1');await assert.rejects(view.make().inspect());
});
test('Turso committed mutation lost ACK quarantines shared lifecycle including a reconstructed adapter',async t=>{
  const f=await fixture(t),a=f.make();await a.activate(f.claim);f.phase('active');
  f.h.lose(sql=>sql.some(x=>x.startsWith('INSERT INTO '+TICKET)));await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));
  assert.equal(a.status().state,'uncertain');assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,11);
  const after=f.h.count();await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));await assert.rejects(a.inspect());
  const reconstructed=f.make();assert.equal(reconstructed.status().state,'uncertain');await assert.rejects(reconstructed.invoke(f.claim,'insertDevice',[DEVICE]));await assert.rejects(reconstructed.inspect());assert.equal(f.h.count(),after);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,1);assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
});
test('Turso authority is independent of caller claim and validates full retirement tuple',async t=>{
  const f=await fixture(t),a=f.make();await a.activate(f.claim);
  await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,10);
  f.phase('active');f.setRaw(JSON.stringify({version:3,namespace:NS,phase:'active'}));await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,0);
});
test('Turso per-batch budget/expiry and post-dispatch deadline fail closed',async t=>{
  const f=await fixture(t),a=f.make();f.budget(false);const initial=f.h.count();await assert.rejects(a.inspect());assert.equal(f.h.count(),initial);
  f.budget(true);f.h.hook(()=>true,()=>f.setClock(AT+10001));await assert.rejects(a.activate(f.claim));assert.equal(f.db.prepare('SELECT phase FROM '+GUARD).get().phase,'standby');
  f.setClock(AT+300000);const current=f.h.count();await assert.rejects(a.inspect());assert.equal(f.h.count(),current);
});

test('post-dispatch deadline on actual committed user mutation reports uncertainty and never repeats',async t=>{
  const f=await fixture(t),a=f.make();await a.activate(f.claim);f.phase('active');
  f.h.hook(sql=>sql.some(x=>x.startsWith('INSERT INTO '+TICKET)),()=>f.setClock(AT+10001));
  await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));assert.equal(a.status().state,'uncertain');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,1);
  assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,11);
  const before=f.h.count();await assert.rejects(a.invoke(f.claim,'insertDevice',[DEVICE]));assert.equal(f.h.count(),before);
});

test('trusted reservation and authority callbacks have bounded waits and do not dispatch when hung',async t=>{
  const f=await fixture(t),initial=f.h.count();let reserveSignal,authoritySignal;
  const a=f.make({maxOperationMs:30,reserve:(_cost,{signal})=>{reserveSignal=signal;return new Promise(()=>{});}});
  await assert.rejects(a.inspect());assert.equal(reserveSignal.aborted,true);assert.equal(f.h.count(),initial);
  const b=f.make({maxOperationMs:30,readAuthority:({signal})=>{authoritySignal=signal;return new Promise(()=>{});}});
  await assert.rejects(b.activate(f.claim));assert.equal(authoritySignal.aborted,true);assert.equal(f.h.count(),initial);
});


 test('Turso exact native phase receipts reject malformed wire proof after actual commit and quarantine replay',async t=>{
  const cases=[
    {phase:'activate',match:sql=>sql.includes('sqlite_schema')&&sql.includes('isolated Turso scope mismatch'),fault:'text'},
    {phase:'activate',match:sql=>sql.includes('generation mismatch'),fault:'extra'},
    {phase:'activate',match:sql=>sql.startsWith('UPDATE '+GUARD)&&sql.includes("phase='active'"),fault:'extra'},
    {phase:'activate',match:sql=>sql.startsWith('INSERT INTO ytmr_v3_fixture_receipt'),fault:'inherited'},
    {phase:'invoke',match:sql=>sql.includes('invalid fixture guard'),fault:'text'},
    {phase:'freeze',match:sql=>sql.startsWith('UPDATE '+GUARD)&&sql.includes("phase='frozen'"),fault:'extra'}
  ];
  for(const c of cases){
    const f=await fixture(t);let armed=false,changed=false;
    const sendBatch=async(payload,options)=>{
      const result=await f.h.sendBatch(payload,options),sql=payload.steps.map(x=>x.stmt.sql);
      const target=sql.findIndex(c.match);
      const effect=sql.some(s=>s.startsWith(c.phase==='invoke'?'INSERT INTO '+TICKET:'UPDATE '+GUARD));
      if(armed&&!changed&&effect&&target>=0){
        const r=result.step_results[target];assert.equal(r.rows.length,1);assert.equal(r.cols.length,1);
        if(c.fault==='text')r.rows[0][0]={type:'text',value:'1'};
        if(c.fault==='extra'){r.cols.push({name:'unexpected'});r.rows[0].push({type:'text',value:'synthetic'});}
        if(c.fault==='inherited')r.rows=Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:r.rows[0]}));
        changed=true;
      }
      return result;
    };
    const a=f.make({sendBatch});
    if(c.phase!=='activate'){assert.equal(await a.activate(f.claim),true);f.phase('active');}
    armed=true;
    const attempt=()=>c.phase==='activate'?a.activate(f.claim):c.phase==='invoke'?a.invoke(f.claim,'insertDevice',[DEVICE]):a.freeze(f.claim);
    await assert.rejects(attempt(),/outcome unconfirmed/);assert.equal(changed,true);
    const native=f.db.prepare('SELECT phase,revision FROM '+GUARD).get();
    assert.equal(native.phase,c.phase==='freeze'?'frozen':'active');
    assert.equal(native.revision,c.phase==='invoke'?11:10);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
    assert.equal(a.status().state,'uncertain');
    const before=f.h.count();await assert.rejects(attempt());await assert.rejects(a.inspect());await assert.rejects(f.make().inspect());assert.equal(f.h.count(),before);
  }
});

// The exact assertion is captured from the actual serialized native batch:
// no separate approximation or normalization of returned schema is tested.
test('Turso native scope assertion scans schema once and rejects alterations before writes',async t=>{
  const f=await fixture(t);
  let sql;
  const a=f.make({sendBatch:async(payload,options)=>{
    sql=payload.steps.find(x=>x.stmt.sql.includes('isolated Turso scope mismatch'))?.stmt.sql;
    return f.h.sendBatch(payload,options);
  }});
  assert.equal((await a.inspect()).phase,'standby');
  assert.equal(typeof sql,'string');
  assert.equal(f.db.prepare('EXPLAIN QUERY PLAN '+sql).all(NS,GEN,scope.databaseDigest).filter(x=>x.detail==='SCAN sqlite_schema').length,1);
  const run=()=>f.db.prepare(sql).get(NS,GEN,scope.databaseDigest);
  assert.equal(run().valid,1);
  const trigger=f.db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger' LIMIT 1").get();
  f.db.exec('DROP TRIGGER "'+trigger.name+'"');assert.throws(run);
  f.db.exec(trigger.sql.replace('portable writer fenced','altered trigger'));assert.throws(run);
  f.db.exec('DROP TRIGGER "'+trigger.name+'"');f.db.exec(trigger.sql);assert.equal(run().valid,1);
  f.db.exec('CREATE TABLE _cf_KV (synthetic TEXT)');assert.throws(run); // no D1 metadata exceptions
  f.db.exec('DROP TABLE _cf_KV');assert.equal(run().valid,1);
  f.db.exec('CREATE VIEW unrelated AS SELECT 1');assert.throws(run);
  f.db.exec('DROP VIEW unrelated');assert.equal(run().valid,1);
  const rows=f.db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
  const literal=x=>x===null?'NULL':"'"+x.replaceAll("'","''")+"'";
  const fake=rs=>{
    const values=rs.map(r=>'('+[r.type,r.name,r.tbl_name,r.sql].map(literal).join(',')+')').join(',');
    return f.db.prepare('WITH actual_rows(type,name,tbl_name,sql) AS (VALUES '+values+') '+sql.replaceAll('FROM sqlite_schema','FROM actual_rows')).get(NS,GEN,scope.databaseDigest);
  };
  assert.equal(fake(rows).valid,1);assert.throws(()=>fake(rows.map((r,i)=>i===0?rows[1]:r)));
  assert.throws(()=>fake(rows.map((r,i)=>i===0?{...r,tbl_name:'unrelated'}:r)));
  assert.throws(()=>fake([...rows,rows[0]]));
});

// Local-only geometry: every segment uses a separately constructed bounded
// fixture facade over the SAME private in-memory SQLite database. This is
// not a token renewal mechanism, durable segment receipt, provider quota
// measurement, or permission to bypass today's one-shot hosted limit.
test('all 68 fixed named operations through fenced Turso Hrana with local bounded segment geometry',async t=>{
  const {createFixedSyntheticOperations}=await import('./cloud-d1-fixed-synthetic-operations.mjs');
  const {steps}=createFixedSyntheticOperations({namespace:NS,generation:GEN});
  const {default:named}=await import('./cloud-named-dispatch.js');
  assert.deepEqual(steps.map(s=>s.name).sort(),[...named.methods].sort());
  const f=await fixture(t);
  const segmentCounts=[],opsCounts=[];
  let current,geometry;
  const make=()=>{
    geometry={batches:0,steps:0,bytes:0,maxBatchBytes:0,maxBatchSteps:0};
    current=f.make({sendBatch:async(payload,options)=>{
      const bytes=Buffer.byteLength(JSON.stringify(payload));
      geometry.batches++;geometry.steps+=payload.steps.length;geometry.bytes+=bytes;
      geometry.maxBatchBytes=Math.max(geometry.maxBatchBytes,bytes);geometry.maxBatchSteps=Math.max(geometry.maxBatchSteps,payload.steps.length);
      return f.h.sendBatch(payload,options);
    }});
  };
  const finish=async label=>{
    assert.equal(current.status().batches,geometry.batches);
    assert.ok(geometry.batches<=128&&geometry.maxBatchSteps<=32&&geometry.maxBatchBytes<=262144);
    segmentCounts.push({label,...geometry});await current.close();
  };
  make();
  assert.equal((await current.inspect()).phase,'standby');
  assert.equal(await current.verifySeal(PRIOR,f.claim.checkpoint),true);
  assert.equal(await current.activate(f.claim),true);
  f.phase('active');
  assert.equal(await current.verifyActiveSchema(f.claim),true);
  await finish('initial-controls');
  for(let i=0;i<steps.length;i+=17){
    make();
    for(const step of steps.slice(i,i+17)){
      const before=geometry.batches;
      step.check(await current.invoke(f.claim,step.name,step.args));
      opsCounts.push({name:step.name,batches:geometry.batches-before});
    }
    await finish(`named-${i+1}-${i+17}`);
  }
  make();
  assert.equal(await current.freeze(f.claim),true);
  const final=await current.inspect();
  assert.equal(final.phase,'frozen');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
  await finish('final-controls');
  assert.equal(opsCounts.length,68);
  const total=segmentCounts.reduce((sum,s)=>sum+s.batches,0);
  assert.ok(total>128, 'a single current admission cannot execute the full workload');
  t.diagnostic(JSON.stringify({kind:'offline_local_geometry_no_hosted_authority',segmentCounts,total,maxNamedBatches:Math.max(...opsCounts.map(x=>x.batches)),finalRevision:final.revision}));
});
