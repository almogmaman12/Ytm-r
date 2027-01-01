import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import cloud from './cloud-operations.js';
import portable from './cloud-portable.js';
import batch from './cloud-batch-ops.js';
import system from './system-center.js';
const {operations}=cloud,{migration}=portable,{createBatchOps,systemProofExpected,confirmSystemProof,decodeRawSystemProof}=batch,{createSystem}=system;
const scope='a'.repeat(64),other='b'.repeat(64);
const input={boot:'boot',events:[{id:'e',scope,kind:'paired',at:'9007199254740993'}],totals:[{day:'2027-01-01',calls:'9007199254740993',errors:'1',ms:'9007199254740994'}]};
test('exact connection and cumulative usage proof independently from checkpoint',async()=>{
 const expected=systemProofExpected(input),complete={...expected,checkpoint:null};
 assert.deepEqual(confirmSystemProof(complete,expected,'boot',null),complete);
 const advanced={...complete,usage:[{...expected.usage[0],calls:'9007199254740994',errors:'2',ms:'9007199254740995'}]};
 assert.deepEqual(confirmSystemProof(advanced,expected,'boot',null),advanced);
 for(const bad of [null,{}, {...complete,connections:[]},{...complete,connections:[{...expected.connections[0],scope:other}]},
   {...complete,usage:[]},{...complete,usage:[{...expected.usage[0],calls:'9007199254740992'}]},{...complete,checkpoint:{}}])
  assert.throws(()=>confirmSystemProof(bad,expected,'boot',null),/unconfirmed/);
 let calls=0;const adapter=createBatchOps('postgres',async()=>{calls++;return [[],[{...expected.usage[0],ms:'0'}]];});
 await assert.rejects(adapter.flushSystem({...input,proof:true}),/unconfirmed/);assert.equal(calls,1,'invalid usage forbids immutable lookup');
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' exact system telemetry lost ACK, scoped duplicate, cumulative delayed write',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode==='Cloudflare D1'?'d1':'turso'))db.exec(sql);
 else await db.exec('CREATE TABLE ytmr_connections_v1(id text PRIMARY KEY,scope text NOT NULL,at_ms bigint NOT NULL,kind text NOT NULL);CREATE TABLE ytmr_relay_sessions_v1(id text PRIMARY KEY,started_ms bigint NOT NULL,observed_ms bigint NOT NULL,ended_ms bigint);CREATE TABLE ytmr_usage_v1(boot text NOT NULL,day text NOT NULL,calls bigint NOT NULL,errors bigint NOT NULL,ms bigint NOT NULL,PRIMARY KEY(boot,day))');
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const write=sql=>/^(WITH connection_events AS|INSERT INTO ytmr_(connections|usage)_v1)/i.test(sql);
 let writes=0,reads=0,stopReads=0,fault=null,hook=null,oldRaw,stopRaw;
 const after=async rows=>{const fn=fault;fault=null;if(hook){const f=hook;hook=null;await f();}return fn?fn(rows):rows;};
 const raw=async(s,p)=>{if(write(s)){writes++;if(fault&&!oldRaw)oldRaw={s,p};if(p[4]!==null&&p[5]==='true')stopRaw={s,p};return after(await native(s,p));}return native(s,p);};
 const run=async b=>{const writing=b.some(x=>write(x.sql));if(writing)writes++;if(b.some(x=>x.sql.includes(' AS a JOIN ')))reads++;if(b.some(x=>x.sql.startsWith('SELECT id,CAST(observed_ms')&&x.sql.includes(' AND ended_ms=')))stopReads++;
  await db.exec('BEGIN');let rows;
  try{rows=[];for(const {sql,params} of b)rows.push(await native(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
  return writing?after(rows):rows;
 };
 const named=mode==='raw'?null:operations(mode,run);
 const base=1800000000000;let clock=base,i=0,explicit;
 const sys=createSystem(named?()=>{throw Error('Unexpected raw');}:raw,{operations:named,schemaInitializer:named?async()=>{}:null,now:()=>clock,id:()=>explicit||String(++i),warn:()=>{}});
 assert.equal(await sys.init(),true);
 const before=writes;
 clock+=1800000;sys.observe(true);const oldObserved=clock;sys.transition('r1','pc',true);await sys.track(async()=>{clock+=12;});
 fault=()=>{throw Error('lost ACK');};
 assert.equal(await sys.flush(),false);assert.equal(writes,before+1);assert.equal(reads,0);
 await sys.track(async()=>{clock+=6;});
 assert.equal(await sys.flush(),true);assert.equal(writes,before+2);assert.equal(reads,named?1:0);
 assert.equal(await sys.flush(),true);assert.equal(writes,before+2);
 const rows=await native("SELECT CAST(calls AS TEXT) AS calls,CAST(errors AS TEXT) AS errors,CAST(ms AS TEXT) AS ms FROM ytmr_usage_v1");
 assert.deepEqual(rows.map(r=>({...r})),[{calls:'2',errors:'0',ms:'18'}]);
 if(named){
  const proof=await named.flushSystem({boot:'1',totals:[{day:new Date(base).toISOString().slice(0,10),calls:1,errors:0,ms:12}],proof:true});
  assert.equal(proof.usage[0].calls,'2');assert.equal(proof.usage[0].ms,'18');
 }else await native(oldRaw.s,oldRaw.p);
 const afterward=await native("SELECT CAST(calls AS TEXT) AS calls,CAST(errors AS TEXT) AS errors,CAST(ms AS TEXT) AS ms FROM ytmr_usage_v1");
 assert.deepEqual(afterward.map(r=>({...r})),[{calls:'2',errors:'0',ms:'18'}]);
 const readCount=reads;
 sys.transition('r1','helper',true);
 fault=rows=>named?rows.map((v,i)=>i===0?v.map(row=>({...row,scope:other})):v):rows.map(r=>({...r,connections:JSON.stringify(JSON.parse(r.connections).map(row=>({...row,scope:other})))}));
 assert.equal(await sys.flush(),false);assert.equal(reads,readCount);
 hook=()=>sys.transition('r1','helper',false);
 assert.equal(await sys.flush(),true);assert.equal(await sys.flush(),true);
 const events=await native("SELECT kind FROM ytmr_connections_v1 WHERE kind='helper_connected' OR kind='helper_disconnected' ORDER BY kind");
 assert.deepEqual(events.map(r=>r.kind),['helper_connected','helper_disconnected']);
 // A stopped boot is immutable even if a prior observation executes
 // after shutdown. Current relay service never starts a stopped boot again.
 // Wall-clock rollback cannot create ended_ms before the last observed
 // timestamp. The already observed current boot is a monotonic bound.
 clock=oldObserved-1000;const stopAt=oldObserved;await sys.stop();
 const stopped=await native("SELECT CAST(observed_ms AS TEXT) AS observed,CAST(ended_ms AS TEXT) AS ended FROM ytmr_relay_sessions_v1 WHERE id='1'");
 assert.deepEqual(stopped.map(r=>({...r})),[{observed:String(stopAt),ended:String(stopAt)}]);
 assert.equal(stopReads,0,'normal stop does not need readback');
 const beforeStop=writes;clock+=1;await sys.stop();assert.equal(writes,beforeStop,'duplicate service stop not redispatched');
 // Count real row-level mutations, including an UPDATE writing identical
 // data. A definitive duplicate receipt must not touch the stopped row.
 await db.exec('CREATE TABLE fixture_checkpoint_mutations(n INTEGER NOT NULL);INSERT INTO fixture_checkpoint_mutations VALUES(0)');
 if(sqlite)db.exec('CREATE TRIGGER fixture_checkpoint_mutation AFTER UPDATE ON ytmr_relay_sessions_v1 BEGIN UPDATE fixture_checkpoint_mutations SET n=n+1; END');
 else await db.exec("CREATE FUNCTION fixture_checkpoint_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE fixture_checkpoint_mutations SET n=n+1; RETURN NEW; END; $$; CREATE TRIGGER fixture_checkpoint_mutation AFTER UPDATE ON ytmr_relay_sessions_v1 FOR EACH ROW EXECUTE FUNCTION fixture_checkpoint_mutation()");
 const newer=stopAt+100000;
 if(named){
  await assert.rejects(named.flushSystem({boot:'1',checkpoint:{observed:newer,ended:null},proof:true}),/checkpoint outcome unconfirmed/);
  assert.equal(stopReads,0,'stale active checkpoint does not read stopped row');
  const same=await named.flushSystem({boot:'1',checkpoint:{observed:stopAt,ended:stopAt},proof:true});
  assert.equal(same.checkpoint.ended_ms,String(stopAt));assert.equal(stopReads,1,'exact already stopped receipt read only after zero-row update');
  await assert.rejects(named.flushSystem({boot:'1',checkpoint:{observed:newer,ended:stopAt},proof:true}),/checkpoint outcome unconfirmed/);
  await assert.rejects(named.flushSystem({boot:'1',checkpoint:{observed:stopAt,ended:stopAt+1},proof:true}),/checkpoint outcome unconfirmed/);
 }else{
  const payload=oldRaw.p.slice();payload[3]=String(newer);
  const result=await native(oldRaw.s,payload);assert.throws(()=>decodeRawSystemProof(result,'1',{observed:newer,ended:null}),/unconfirmed/);
  assert.equal(decodeRawSystemProof(await native(stopRaw.s,stopRaw.p),'1',{observed:stopAt,ended:stopAt}).checkpoint.ended_ms,String(stopAt));
  const delayed=stopRaw.p.slice();delayed[3]=String(newer);
  const delayedResult=await native(stopRaw.s,delayed);assert.throws(()=>decodeRawSystemProof(delayedResult,'1',{observed:newer,ended:stopAt}),/unconfirmed/);
 }
 const remained=await native("SELECT CAST(observed_ms AS TEXT) AS observed,CAST(ended_ms AS TEXT) AS ended FROM ytmr_relay_sessions_v1 WHERE id='1'");
 assert.deepEqual(remained.map(r=>({...r})),[{observed:String(stopAt),ended:String(stopAt)}]);
 assert.equal((await native('SELECT n FROM fixture_checkpoint_mutations'))[0].n,0);
 explicit='collision';sys.transition('r2','pc',true);assert.equal(await sys.flush(),true);
 sys.transition('r1','pc',false);assert.equal(await sys.flush(),false);
 const foreign=await native("SELECT kind FROM ytmr_connections_v1 WHERE id='collision'");assert.equal(foreign[0].kind,'pc_connected');
});
