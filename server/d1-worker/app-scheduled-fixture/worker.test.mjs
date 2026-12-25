import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createFixture} from './worker.mjs';
const schema=readFileSync(new URL('./schema.sql',import.meta.url),'utf8');
const target=Date.UTC(2026,11,25,12,0);
function setup(t,{badSchema=false,wrongMarker=false,lostClaim=false,lostRollback=false,unacknowledgedResult=false,missingMarker=false}={}){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(schema);
  if(!missingMarker)db.prepare("INSERT INTO app_capability_marker(id,purpose,target_minute,state) VALUES(1,'ytmr-d1-app-capability-v1',?,'pending')").run(wrongMarker?target+60000:target);
  if(badSchema)db.exec('CREATE TABLE wrong_fixture(id INTEGER PRIMARY KEY)');
  let at=target,calls=0,stmts=0;
  const binding={withSession(mode){
    assert.equal(mode,'first-primary');
    return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},
      async batch(ops){
        calls++;stmts+=ops.length;
        assert(ops.every(op=>op.params.length<=100&&Buffer.byteLength(op.sql)<100000));
        db.exec('BEGIN IMMEDIATE');let committed=false;
        try{
          const results=ops.map(({sql,params})=>{
            const st=db.prepare(sql);
            return {success:true,results:st.columns().length?st.all(...params):(st.run(...params),[])};
          });
          db.exec('COMMIT');committed=true;
          if(lostClaim&&ops.some(o=>o.sql.includes("SET state='running'")))throw Error('synthetic lost claim ack');
          if(unacknowledgedResult&&ops.some(o=>o.sql.includes('rows_verified=?3')))throw Error('synthetic lost final ack');
          return results;
        }catch(e){
          if(!committed)db.exec('ROLLBACK');
          if(lostRollback&&ops.some(o=>o.params.includes('2026-12-24T24:01:02.123456Z')))throw Error('synthetic transport loss');
          throw e;
        }
      }
    };
  }};
  const marker=()=>db.prepare('SELECT * FROM app_capability_marker').get();
  const appCounts=()=>db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'ytmr_*_v1'").all().map(({name})=>db.prepare('SELECT COUNT(*) AS n FROM "'+name+'"').get().n);
  const env={CAPABILITY_DB:binding,CAPABILITY_TARGET_MINUTE:String(target)};
  const worker=createFixture(()=>at);
  return {db,marker,appCounts,env,worker,event:{scheduledTime:target},calls:()=>calls,stmts:()=>stmts,advance:ms=>at+=ms};
}
test('exact generated all-18 portable fixture passes once, validates real SQLite rollback, named operations and cleanup',async t=>{
  const f=setup(t);
  for(const method of ['GET','POST','DELETE']){
    assert.equal((await f.worker.fetch(new Request('https://fictional.invalid/sql',{method}),f.env)).status,404);
  }
  assert.equal(f.calls(),0);
  await f.worker.scheduled(f.event,f.env);
  const result=f.marker();
  assert.equal(result.state,'verified',JSON.stringify(result));
  assert.equal(result.rows_verified,18);
  assert.match(result.digest,/^[a-f0-9]{64}$/);
  assert.equal(result.rollback_verified,1);
  assert.equal(result.named_verified,1);
  assert.equal(result.cleanup_verified,1);
  assert.deepEqual(f.appCounts(),Array(18).fill(0));
  assert(f.calls()<=20);assert(f.stmts()<180);
  t.diagnostic('batch calls '+f.calls()+' SQL statements '+f.stmts());
  const prior=f.stmts();await f.worker.scheduled(f.event,f.env);
  assert.equal(f.marker().state,'verified');
  assert.equal(f.stmts(),prior+1,'only the failed claim query is allowed');
});
test('wrong target minute or invocation late performs no binding call',async t=>{
  const f=setup(t);
  await f.worker.scheduled({scheduledTime:target+60000},f.env);
  await f.worker.scheduled(f.event,{...f.env,CAPABILITY_TARGET_MINUTE:undefined});
  f.advance(60000);await f.worker.scheduled(f.event,f.env);
  assert.equal(f.calls(),0);assert.equal(f.marker().state,'pending');
});
test('wrong marker, extra schema, missing marker, altered schema and occupied data all fail before application mutation',async t=>{
  const cases=[
    setup(t,{badSchema:true}),setup(t,{wrongMarker:true}),setup(t,{missingMarker:true}),
    setup(t),setup(t)
  ];
  cases[3].db.exec('ALTER TABLE ytmr_devices_v1 ADD COLUMN unexpected TEXT');
  cases[4].db.exec("INSERT INTO ytmr_devices_v1(id,data) VALUES ('unrelated','{}')");
  for(const f of cases){
    const before=f.appCounts();await f.worker.scheduled(f.event,f.env);
    assert.deepEqual(f.appCounts(),before);
    assert.notEqual(f.marker()?.state,'running');assert.notEqual(f.marker()?.state,'verified');
    assert.equal(f.calls(),1);
  }
});
test('lost claim acknowledgement never executes application writes; unknown rollback remains blocked; lost final ack never replays',async t=>{
  const claim=setup(t,{lostClaim:true});
  await claim.worker.scheduled(claim.event,claim.env);
  assert.equal(claim.marker().state,'running');assert.deepEqual(claim.appCounts(),Array(18).fill(0));
  await claim.worker.scheduled(claim.event,claim.env);assert.equal(claim.calls(),2);
  const uncertain=setup(t,{lostRollback:true});
  await uncertain.worker.scheduled(uncertain.event,uncertain.env);
  assert.equal(uncertain.marker().state,'blocked');assert.equal(uncertain.marker().rollback_verified,0);
  assert.deepEqual(uncertain.appCounts(),Array(18).fill(1),'retains synthetic rows for diagnosis');
  const final=setup(t,{unacknowledgedResult:true});
  await final.worker.scheduled(final.event,final.env);
  assert.equal(final.marker().state,'verified');assert.deepEqual(final.appCounts(),Array(18).fill(0));
  const before=final.stmts();await final.worker.scheduled(final.event,final.env);assert.equal(final.stmts(),before+1);
});
test('provider internal KV table accepted, an unrelated production-shaped witness denied',async t=>{
  const f=setup(t);f.db.exec('CREATE TABLE _cf_KV(key TEXT PRIMARY KEY,value BLOB)');
  await f.worker.scheduled(f.event,f.env);assert.equal(f.marker().state,'verified');
  const other=setup(t);other.db.exec("CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT); INSERT INTO ytmr_writer_v1 VALUES(1,'preserved')");
  await other.worker.scheduled(other.event,other.env);assert.equal(other.marker().state,'pending');
  assert.equal(other.db.prepare('SELECT body FROM ytmr_writer_v1').get().body,'preserved');
});
