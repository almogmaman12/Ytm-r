import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import cloud from './cloud-operations.js';
import portable from './cloud-portable.js';
import batch from './cloud-batch-ops.js';
import system from './system-ops.js';
const {operations}=cloud,{migration}=portable,{createBatchOps,opsProofExpected,confirmOpsProof}=batch,{createOps}=system;
const scope='a'.repeat(64),other='b'.repeat(64);
const input={boot:'boot',events:[{id:'e',scope,kind:'paired',at:'9007199254740993'}],points:[{id:'p',scope,role:'pc',ms:10,at:'9007199254740993'}],totals:[{day:'2027-01-01',name:'Calendar',calls:'9007199254740993',errors:'1',ms:'9007199254740994'}]};
test('ops exact scoped proof, immutable event/point IDs and wide totals',async()=>{
 const expected=opsProofExpected(input);
 assert.deepEqual(confirmOpsProof(expected,expected),expected);
 const advanced={...expected,totals:[{...expected.totals[0],calls:'9007199254740994',errors:'2',ms:'9007199254740995'}]};
 assert.deepEqual(confirmOpsProof(advanced,expected),advanced);
 assert.throws(()=>opsProofExpected({...input,totals:[{...input.totals[0],errors:'9007199254740994'}]}),/Invalid ops totals/);
 assert.throws(()=>opsProofExpected({...input,totals:[{...input.totals[0],ms:'-1'}]}),/Invalid ops totals/);
 for(const bad of [null,{}, {...expected,events:[]},{...expected,points:[{...expected.points[0],scope:other}]},
  {...expected,events:[{...expected.events[0],at_ms:9007199254740992}]},{...expected,events:[...expected.events,...expected.events]},
  {...expected,totals:[{...expected.totals[0],boot:'bad'}]},{...expected,totals:[{...expected.totals[0],calls:'9007199254740992'}]}])
  assert.throws(()=>confirmOpsProof(bad,expected),/unconfirmed/);
 let calls=0;
 const adapter=createBatchOps('postgres',async()=>{calls++;return [[],expected.points,[{...expected.totals[0],ms:'0'}]];});
 await assert.rejects(adapter.flushOps(input),/unconfirmed/);assert.equal(calls,1,'invalid total must block all duplicate lookups');
 await assert.rejects(adapter.flushOps({...input,events:[...input.events,...input.events]}),/Duplicate ops identity/);assert.equal(calls,1);
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' exact telemetry retries preserve pending after missing or malformed ACK',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode==='Cloudflare D1'?'d1':'turso'))db.exec(sql);
 else await db.exec('CREATE TABLE ytmr_ops_events_v1(id text PRIMARY KEY,scope text NOT NULL,at_ms bigint NOT NULL,kind text NOT NULL);CREATE TABLE ytmr_ops_latency_v1(id text PRIMARY KEY,scope text NOT NULL,at_ms bigint NOT NULL,role text NOT NULL,ms integer NOT NULL);CREATE TABLE ytmr_ops_metrics_v1(boot text NOT NULL,day text NOT NULL,name text NOT NULL,calls bigint NOT NULL,errors bigint NOT NULL,ms bigint NOT NULL,PRIMARY KEY(boot,day,name));CREATE TABLE ytmr_ops_prefs_v1(scope text PRIMARY KEY,data jsonb NOT NULL)');
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const write=sql=>/^(WITH events AS|INSERT INTO ytmr_ops_(events|latency|metrics)_v1)/i.test(sql);
 let writes=0,reads=0,fault=null,hook=null,oldRaw;
 const after=async rows=>{const fn=fault;fault=null;if(hook){const f=hook;hook=null;await f();}return fn?fn(rows):rows;};
 const raw=async(s,p)=>{if(write(s)){writes++;if(fault&&!oldRaw)oldRaw={s,p};return after(await native(s,p));}return native(s,p);};
 const run=async b=>{const writing=b.some(x=>write(x.sql));if(writing)writes++;if(b.some(x=>x.sql.includes(' AS a JOIN ')))reads++;
  await db.exec('BEGIN');let rows;
  try{rows=[];for(const {sql,params} of b)rows.push(await native(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
  return writing?after(rows):rows;
 };
 const named=mode==='raw'?null:operations(mode,run);
 const clock=1800000000000;let i=0,explicit,alerts=0;
 const ops=createOps(named?()=>{throw Error('Unexpected raw');}:raw,{operations:named,schemaInitializer:named?async()=>{}:null,now:()=>clock,id:()=>explicit||String(++i),onAlert:()=>alerts++,warn:()=>{}});
 assert.equal(await ops.init(),true);
 const before=writes;
 ops.emit('r1','document_changed');ops.sample('r1','pc',17);ops.measure('SELECT * FROM ytmr_calendar_v1',12,true);
 fault=()=>{throw Error('lost ACK');};
 assert.equal(await ops.flush(),false);assert.equal(writes,before+1);assert.equal(reads,0);
 ops.measure('SELECT * FROM ytmr_calendar_v1',6,true);
 assert.equal(await ops.flush(),true);assert.equal(writes,before+2);assert.equal(reads,named?1:0);assert.equal(alerts,1);
 assert.equal(await ops.flush(),true);assert.equal(writes,before+2);
 const rows=await native("SELECT CAST(calls AS TEXT) AS calls,CAST(errors AS TEXT) AS errors,CAST(ms AS TEXT) AS ms FROM ytmr_ops_metrics_v1 WHERE name='Calendar'");
 assert.deepEqual(rows.map(r=>({...r})),[{calls:'2',errors:'0',ms:'18'}]);
 // Execute the older absolute payload after the newer total was confirmed.
 // The raw CTE and named adapter must preserve the newer cumulative state.
 if(named){
  const old={boot:'1',totals:[{day:new Date(clock).toISOString().slice(0,10),name:'Calendar',calls:1,errors:0,ms:12}]};
  const proof=await named.flushOps(old);assert.equal(proof.totals[0].calls,'2');assert.equal(proof.totals[0].ms,'18');
 }else await native(oldRaw.s,oldRaw.p);
 const afterward=await native("SELECT CAST(calls AS TEXT) AS calls,CAST(errors AS TEXT) AS errors,CAST(ms AS TEXT) AS ms FROM ytmr_ops_metrics_v1 WHERE name='Calendar'");
 assert.deepEqual(afterward.map(r=>({...r})),[{calls:'2',errors:'0',ms:'18'}]);
 const readCount=reads;
 ops.emit('r1','paired');
 fault=rows=>{if(named)return rows.map((v,i)=>i===0?v.map(row=>({...row,scope:other})):v);return rows.map(r=>({...r,events:JSON.stringify(JSON.parse(r.events).map(row=>({...row,scope:other})))}));};
 assert.equal(await ops.flush(),false);assert.equal(reads,readCount);
 hook=()=>ops.emit('r1','removed');
 assert.equal(await ops.flush(),true);assert.equal(alerts,2);
 assert.equal(await ops.flush(),true);
 const events=await native("SELECT kind FROM ytmr_ops_events_v1 WHERE kind='removed' OR kind='paired' OR kind='document_changed' ORDER BY kind");
 assert.deepEqual(events.map(r=>r.kind),['document_changed','paired','removed']);
 // Immutable key collision remains unconfirmed and cannot overwrite.
 explicit='collision';ops.emit('r2','paired');assert.equal(await ops.flush(),true);
 ops.emit('r1','removed');assert.equal(await ops.flush(),false);
 const foreign=await native("SELECT kind FROM ytmr_ops_events_v1 WHERE id='collision'");
 assert.equal(foreign[0].kind,'paired');
});
