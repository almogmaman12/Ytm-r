'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {runTursoAppSmoke,MAX_BATCHES,MAX_STEPS,MAX_BYTES}=require('./cloud-turso-app-smoke');
function fixture(t,{fault}={}){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const calls=[];
  function ok(c,results,errors){if(!c)return true;return c.type==='not'?!ok(c.cond,results,errors):!!results[c.step]&&!errors[c.step];}
  async function sendBatch(payload){
    calls.push(payload);
    const step_results=[],step_errors=[];
    for(const {condition,stmt} of payload.steps){
      if(!ok(condition,step_results,step_errors)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const args=(stmt.args||[]).map(arg=>arg.type==='integer'?BigInt(arg.value):arg.type==='null'?null:arg.value);
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(row=>cols.map(({name})=>{
          const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};
        }));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    const result={step_results,step_errors};
    return fault?fault(calls.length,result,payload):result;
  }
  return {db,sendBatch,calls};
}
test('all eighteen tables and six named application domains pass through bounded real SQLite/Hrana batches',async t=>{
  const f=fixture(t);
  const result=await runTursoAppSmoke({sendBatch:f.sendBatch});
  assert.equal(result.status,'verified');assert.equal(result.tables,18);assert.equal(result.ddl,24);assert.equal(result.eligible,false);
  assert.equal(result.batches,MAX_BATCHES);
  assert(Object.values(result.checks).every(Boolean));
  t.diagnostic('Rehearsal: '+JSON.stringify({batches:result.batches,steps:result.steps,requestBytes:result.bytes}));
  assert.equal(result.steps,f.calls.reduce((n,p)=>n+p.steps.length,0));
  assert.equal(result.bytes,f.calls.reduce((n,p)=>n+Buffer.byteLength(JSON.stringify(p)),0));
  for(const p of f.calls){assert(p.steps.length<=MAX_STEPS);assert(Buffer.byteLength(JSON.stringify(p))<=MAX_BYTES);}
  const tables=f.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all();
  assert.equal(tables.length,18);
  for(const {name} of tables)assert.equal(f.db.prepare('SELECT count(*) AS n FROM "'+name+'"').get().n,0);
});
test('canonical credential comparison still rejects an altered valid token',async t=>{
  let tampered=false;
  const f=fixture(t,{fault:(n,result,payload)=>{
    const index=payload.steps.findIndex(({stmt})=>stmt.sql.startsWith('SELECT id,CAST(data AS TEXT) AS data FROM ytmr_devices_v1 WHERE id='));
    if(index>=0){
      const cell=result.step_results[index].rows[0][1];
      const device=JSON.parse(cell.value);device.token='synthetic_other_token_12345678';
      cell.value=JSON.stringify(device);tampered=true;
    }
    return result;
  }});
  await assert.rejects(runTursoAppSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_APP_SMOKE_UNCONFIRMED'&&e.stage==='paired'&&e.batches===10);
  assert.equal(tampered,true);assert.equal(f.calls.length,10);
});
test('nonempty database aborts before migrations, preserving existing tables',async t=>{
  const f=fixture(t);
  f.db.exec("CREATE TABLE real_user_data(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO real_user_data VALUES (1,'untouched')");
  await assert.rejects(runTursoAppSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_APP_SMOKE_UNCONFIRMED'&&e.stage==='schema'&&e.batches===1);
  assert.equal(f.db.prepare('SELECT value FROM real_user_data').get().value,'untouched');
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'ytmr_%'").get().n,0);
});
test('ambiguous transport acknowledgement is not retried or reported verified',async t=>{
  const f=fixture(t,{fault:(n,result)=>{if(n===3)throw Error('transport lost ACK: private detail');return result;}});
  await assert.rejects(runTursoAppSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_APP_SMOKE_UNCONFIRMED'&&e.stage==='round_trip'&&e.batches===3&&!e.message.includes('private'));
  assert.equal(f.calls.length,3);
});
test('failed rollback acknowledgement does not count as proven rollback',async t=>{
  const f=fixture(t,{fault:(n,result)=>{if(n===7)throw Error('network unavailable');return result;}});
  await assert.rejects(runTursoAppSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_APP_SMOKE_UNCONFIRMED'&&e.stage==='rollback'&&e.batches===7);
  assert.equal(f.calls.length,7);
});

test('an unrelated adapter rejection cannot masquerade as verified rollback',async t=>{
  const f=fixture(t,{fault:(n,result)=>{
    if(n===7)result.step_errors[2]={message:'unrelated error'};
    return result;
  }});
  await assert.rejects(runTursoAppSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_APP_SMOKE_UNCONFIRMED'&&e.stage==='rollback'&&e.batches===7);
});
test('empty scope uses literal sqlite_ prefix, not SQL LIKE wildcard',async t=>{
  const f=fixture(t);
  f.db.exec("CREATE TABLE sqlitex_unrelated(id INTEGER PRIMARY KEY); INSERT INTO sqlitex_unrelated VALUES (1)");
  await assert.rejects(runTursoAppSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_APP_SMOKE_UNCONFIRMED'&&e.stage==='schema'&&e.batches===1);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM sqlitex_unrelated').get().n,1);
});

test('combined isolated application plus fencing revalidates scope and exact wide-epoch rollback evidence',async t=>{
  const f=fixture(t),{runTursoCombinedSmoke}=require('./cloud-turso-fence-smoke');
  const result=await runTursoCombinedSmoke({sendBatch:f.sendBatch});
  assert.equal(result.status,'verified');assert.equal(result.tables,18);assert.equal(result.batches,36);
  assert.equal(result.appBatches,24);assert.equal(result.fenceBatches,12);assert.equal(result.eligible,false);
  assert.equal(result.cleanup,undefined,'Only the lifecycle verifies disposable database cleanup');
  assert(Object.values(result.checks).every(Boolean));assert(Object.values(result.fencing).every(Boolean));
  for(const p of f.calls){assert(p.steps.length<=MAX_STEPS);assert(Buffer.byteLength(JSON.stringify(p))<=MAX_BYTES);}
  t.diagnostic('Combined synthetic rehearsal: '+JSON.stringify({batches:result.batches,steps:result.steps,requestBytes:result.bytes}));
});
test('fence smoke rejects changed nonempty or unexpected scope before any fence is created',async t=>{
  const f=fixture(t),{runTursoFenceSmoke}=require('./cloud-turso-fence-smoke');
  await runTursoAppSmoke({sendBatch:f.sendBatch});
  f.db.exec("INSERT INTO ytmr_migrations_v1(name) VALUES ('unexpected')");
  await assert.rejects(runTursoFenceSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_FENCE_UNCONFIRMED'&&e.stage==='schema'&&e.batches===1);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='trigger'").get().n,0);
  assert.equal(f.db.prepare("SELECT name FROM ytmr_migrations_v1").get().name,'unexpected');
});
test('fence rehearsal cannot certify an unrelated failure or missing rollback ACK',async t=>{
  const {runTursoCombinedSmoke}=require('./cloud-turso-fence-smoke');
  for(const fault of [(n,r)=>{if(n===30)r.step_errors[1]={message:'unrelated failure'};return r;},(n,r)=>{if(n===33)r.step_results[r.step_results.length-1]=null;return r;}]){
    const f=fixture(t,{fault});await assert.rejects(runTursoCombinedSmoke({sendBatch:f.sendBatch}),e=>e.code==='TURSO_FENCE_UNCONFIRMED');
    assert(f.calls.length<36);
  }
});
