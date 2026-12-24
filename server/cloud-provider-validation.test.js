'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {turso}=require('./cloud-atomic');
const {createTursoValidation,MAX_BATCHES}=require('./cloud-provider-validation');
const a='a'.repeat(32),b='b'.repeat(32);
function fixture(t,{fault}={}){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("CREATE TABLE real_user_data(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO real_user_data VALUES (1,'preserve')");
  let calls=0;
  function match(c,results,errors){
    if(!c)return true;
    return c.type==='not'?!match(c.cond,results,errors):!!results[c.step]&&!errors[c.step];
  }
  const run=turso(async ({steps})=>{
    calls++;
    const step_results=[],step_errors=[];
    for(const {condition,stmt} of steps){
      if(!match(condition,step_results,step_errors)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);
        const args=(stmt.args||[]).map(v=>v.type==='integer'?BigInt(v.value):v.type==='null'?null:v.value);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(r=>cols.map(({name})=>{
          const v=r[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};
        }));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    if(fault)fault(calls,steps);
    return {step_results,step_errors};
  });
  return {db,run,calls:()=>calls,probe:(reserve=()=>true)=>{let i=0;return createTursoValidation({run,reserve,nonce:()=>i++%2===0?a:b});}};
}
test('synthetic Hrana probe checks exact I64, rollback, CAS, fresh readback and cleanup',async t=>{
  const f=fixture(t),p=f.probe();
  const r=await p.validate();
  assert.equal(r.status,'verified');
  assert.deepEqual(r.checks,{i64:true,rollback:true,cas:true,freshReadback:true});
  assert.equal(r.cleanup,'verified');assert.equal(r.eligible,false);assert.equal(r.batches,MAX_BATCHES);
  assert.equal(f.calls(),MAX_BATCHES);assert.deepEqual(f.db.prepare('SELECT name FROM sqlite_schema WHERE type=\'table\'').all().map(r=>r.name),['real_user_data']);
  assert.equal(f.db.prepare('SELECT value FROM real_user_data').get().value,'preserve');
});
test('quota gate makes no requests, coalesces simultaneous validation calls',async t=>{
  const f=fixture(t);assert.equal((await f.probe(()=>false).validate()).status,'deferred');assert.equal(f.calls(),0);
  let release;const p=f.probe(()=>new Promise(r=>{release=r;}));const first=p.validate(),second=p.validate();
  release(true);assert.deepEqual(await first,await second);assert.equal(f.calls(),MAX_BATCHES);
});
test('collision or lost create acknowledgement cannot discard an unrelated table',async t=>{
  const table='ytmr_capability_probe_'+a;
  const f=fixture(t);
  f.db.exec('CREATE TABLE '+table+" (id INTEGER PRIMARY KEY, owner TEXT, high INTEGER, low INTEGER, version INTEGER, winner TEXT); INSERT INTO "+table+" VALUES (1,'existing',0,0,0,NULL)");
  const r=await f.probe().validate();assert.equal(r.status,'blocked');assert.equal(r.cleanup,'ownership_unconfirmed');
  assert.equal(f.db.prepare('SELECT owner FROM '+table).get().owner,'existing');
  const g=fixture(t,{fault:(calls)=>{if(calls===1)throw Error('Turso outcome unknown');}});
  const lost=await g.probe().validate();
  assert.equal(lost.status,'blocked');assert.equal(lost.cleanup,'verified');
  assert.equal(g.db.prepare('SELECT COUNT(*) AS n FROM sqlite_schema WHERE name=?').get(table).n,0);
});
test('lost DROP acknowledgement does not prove cleanup',async t=>{
  const f=fixture(t,{fault:(calls,steps)=>{if(steps.some(s=>s.stmt.sql.startsWith('DROP TABLE')))throw Error('Turso outcome unknown');}});
  const p=f.probe(),r=await p.validate();assert.equal(r.status,'blocked');assert.equal(r.cleanup,'unconfirmed');assert.equal(r.eligible,false);
  const calls=f.calls();assert.deepEqual(await p.validate(),r);assert.equal(f.calls(),calls,'unknown cleanup blocks subsequent probe attempts');
});
