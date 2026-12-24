import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createScheduledFixture} from './scheduled-dashboard.mjs';
const migration=readFileSync(new URL('./scheduled-fixture/dashboard-schema.sql',import.meta.url),'utf8');
const target=Date.UTC(2026,11,24,12,0,0);
function fixture(t,{lostClaim=false,ambiguous=false,lostResult=false,pending=true}={}){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(migration);
  if(pending)db.prepare("INSERT INTO capability_marker(id,purpose,target_minute,state) VALUES(1,'ytmr-d1-capability-v1',?,'pending')").run(target);
  let calls=0,at=target;
  const binding={withSession(mode){
    assert.equal(mode,'first-primary');
    return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(ops){
      calls++;const result=[];db.exec('BEGIN IMMEDIATE');let committed=false;
      try{
        for(const {sql,params} of ops){
          const st=db.prepare(sql);
          result.push({success:true,results:st.columns().length?st.all(...params):(st.run(...params),[])});
        }
        db.exec('COMMIT');committed=true;
        if(lostClaim&&ops.some(op=>op.sql.includes("SET state='running'")))throw Error('Synthetic lost claim ACK');
        if(lostResult&&ops.some(op=>op.sql.includes("SET state=CASE")))throw Error('Synthetic lost result ACK');
        return result;
      }catch(error){
        if(!committed)db.exec('ROLLBACK');
        if(ambiguous&&ops.some(op=>op.sql.includes('VALUES (?1,2')))throw Error('Synthetic transport loss');
        throw error;
      }
    }};
  }};
  const env={CAPABILITY_DB:binding,CAPABILITY_TARGET_MINUTE:String(target)};
  const worker=createScheduledFixture(()=>at);
  return {db,env,worker,event:{scheduledTime:target},calls:()=>calls,advance:ms=>at+=ms,
    row:()=>db.prepare('SELECT state,completed_at FROM capability_marker').get()};
}
test('scheduled wrapper invokes reviewed handler exactly once, persists verified and removes synthetic rows; HTTP always 404',async t=>{
  const f=fixture(t);
  for(const method of ['GET','POST','DELETE']){
    const res=await f.worker.fetch(new Request('https://fixture.example/v1/capability',{method}),f.env);
    assert.equal(res.status,404);
  }
  assert.equal(f.calls(),0);
  await Promise.all([f.worker.scheduled(f.event,f.env),f.worker.scheduled(f.event,f.env)]);
  assert.equal(f.row().state,'verified');assert.equal(f.row().completed_at,target);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM capability_requests').get().n,1);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM capability_probe').get().n,0);
  const restart=createScheduledFixture(()=>target);await restart.scheduled(f.event,f.env);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM capability_requests').get().n,1);
  f.advance(60000);await f.worker.scheduled({scheduledTime:target+60000},f.env);
  assert.equal(f.row().state,'verified');
});
test('wrong/missing target minute, late schedule, and unrelated DB fail closed without mutation',async t=>{
  const f=fixture(t);
  await f.worker.scheduled({scheduledTime:target-60000},f.env);
  await f.worker.scheduled(f.event,{...f.env,CAPABILITY_TARGET_MINUTE:undefined});
  await f.worker.scheduled(f.event,{...f.env,CAPABILITY_TARGET_MINUTE:String(target+60000)});
  assert.equal(f.calls(),0);
  f.advance(60000);await f.worker.scheduled(f.event,f.env);assert.equal(f.calls(),0);
  const mixed=fixture(t);
  mixed.db.exec("CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT); INSERT INTO ytmr_writer_v1 VALUES(1,'preserved')");
  await mixed.worker.scheduled(mixed.event,mixed.env);
  assert.equal(mixed.row().state,'pending');assert.equal(mixed.db.prepare('SELECT body FROM ytmr_writer_v1').get().body,'preserved');
  const absent=fixture(t,{pending:false});await absent.worker.scheduled(absent.event,absent.env);assert.equal(absent.row(),undefined);
  const mismatch=fixture(t);mismatch.db.prepare('UPDATE capability_marker SET target_minute=?').run(target+60000);
  await mismatch.worker.scheduled(mismatch.event,mismatch.env);assert.equal(mismatch.row().state,'pending');
});
test('lost claim stops execution forever; uncertain rollback produces blocked result; lost result never repeats proof',async t=>{
  const claim=fixture(t,{lostClaim:true});
  await claim.worker.scheduled(claim.event,claim.env);assert.equal(claim.row().state,'running');
  await claim.worker.scheduled(claim.event,claim.env);
  assert.equal(claim.db.prepare('SELECT COUNT(*) n FROM capability_requests').get().n,0);
  const ambiguous=fixture(t,{ambiguous:true});
  await ambiguous.worker.scheduled(ambiguous.event,ambiguous.env);
  assert.equal(ambiguous.row().state,'blocked');
  const result=fixture(t,{lostResult:true});
  await result.worker.scheduled(result.event,result.env);assert.equal(result.row().state,'verified');
  await result.worker.scheduled(result.event,result.env);
  assert.equal(result.db.prepare('SELECT COUNT(*) n FROM capability_requests').get().n,1);
});
test('atomic claim rejects extra views/triggers, malformed same-name table or index definitions, and disguised provider table',async t=>{
  for(const ddl of [
    "CREATE VIEW unexpected AS SELECT state FROM capability_marker",
    "CREATE VIEW _cf_KV AS SELECT state FROM capability_marker",
    "CREATE TRIGGER extra AFTER INSERT ON capability_probe BEGIN SELECT 1; END",
    "DROP INDEX capability_probe_created; CREATE INDEX capability_probe_created ON capability_probe(value)",
    "DROP TABLE capability_probe; CREATE TABLE capability_probe(id TEXT PRIMARY KEY,value INTEGER NOT NULL,created INTEGER NOT NULL); CREATE INDEX capability_probe_created ON capability_probe(created)",
    "ALTER TABLE capability_marker ADD COLUMN unexpected TEXT",
    "DROP INDEX capability_requests_accepted"
  ]){
    const f=fixture(t);f.db.exec(ddl);
    await Promise.all([f.worker.scheduled(f.event,f.env),f.worker.scheduled(f.event,f.env)]);
    assert.equal(f.row().state,'pending',ddl);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM capability_requests').get().n,0);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM capability_probe').get().n,0);
  }
});
test('provider internal _cf_KV table alone does not break a correctly provisioned synthetic fixture',async t=>{
  const f=fixture(t);f.db.exec('CREATE TABLE _cf_KV(key TEXT PRIMARY KEY,value BLOB)');
  await f.worker.scheduled(f.event,f.env);
  assert.equal(f.row().state,'verified');
});
