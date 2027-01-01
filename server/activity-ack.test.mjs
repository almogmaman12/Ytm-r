import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import cloud from './cloud-operations.js';
import portable from './cloud-portable.js';
import activity from './device-activity.js';
import batch from './cloud-batch-ops.js';
import calendar from './calendar-neon.js';
const {operations}=cloud,{migration}=portable,{createActivity}=activity,{createBatchOps,confirmActivityBatch}=batch;
const room='a'.repeat(64),other='b'.repeat(64),r={id:'id',room_key:room,at_ms:'9007199254740993',data:'{"deviceId":"synthetic","n":9007199254740993}'};
test('exact immutable event and malformed ACK: no lookup or retry',async()=>{
 assert.deepEqual(confirmActivityBatch([r],[r]),[r]);
 for(const bad of [null,undefined,{},[],[null],[r,r],[{...r,id:'wrong'}],[{...r,room_key:other}],[{...r,at_ms:9007199254740992}],[{...r,data:'{"deviceId":"synthetic","n":9007199254740992}' }],[{...r,extra:0}]])
  assert.throws(()=>confirmActivityBatch(bad,[r]),/unconfirmed/);
 for(const result of [null,undefined,{},[],[[{...r,room_key:other}]],[[r,r]],[undefined]]){
  let calls=0;const ops=createBatchOps('postgres',async()=>{calls++;return result;});
  await assert.rejects(ops.appendActivity([r]));assert.equal(calls,1);
 }
 let calls=0;const ops=createBatchOps('postgres',async()=>{calls++;return [[r]];});
 await assert.rejects(ops.appendActivity([r,r]),/Duplicate activity/);assert.equal(calls,0);
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' real local immutable activity insertion, lost ACK and exact scoped readback',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode==='Cloudflare D1'?'d1':'turso'))db.exec(sql);
 else await db.exec('CREATE TABLE ytmr_device_activity_v1 (id text PRIMARY KEY,room_key text NOT NULL,at_ms bigint NOT NULL,data jsonb NOT NULL)');
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const isWrite=sql=>/^INSERT INTO ytmr_device_activity_v1/i.test(sql),isLookup=sql=>sql.includes(' AS a JOIN ');
 let writes=0,reads=0,fault=null,hook=null;
 const observe=async(rows)=>{const f=fault;fault=null;if(hook){const fn=hook;hook=null;await fn();}return f?f(rows):rows;};
 const raw=async(s,p)=>{if(isLookup(s))reads++;if(isWrite(s)){writes++;return observe(await native(s,p));}return native(s,p);};
 const run=async ops=>{const write=ops.some(x=>isWrite(x.sql));if(write)writes++;if(ops.some(x=>isLookup(x.sql)))reads++;
  await db.exec('BEGIN');let result;
  try{result=[];for(const {sql,params} of ops)result.push(await native(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
  if(write)result[0]=await observe(result[0]);return result;
 };
 const named=mode==='raw'?null:operations(mode,run);
 const clock=1800000000000;let i=0,explicit;
 const store=createActivity(named?()=>{throw Error('unexpected raw query');}:raw,{operations:named,schemaInitializer:named?async()=>{}:null,now:()=>clock,id:()=>explicit||String(++i),warn:()=>{}});
 await store.init();
 const device={id:'synthetic',name:'Demo'};
 store.record('r1',device,'paired');fault=()=>{throw Error('lost ACK');};
 assert.equal(await store.flush(),false);assert.equal(store.pending(),1);assert.equal(writes,1);assert.equal(reads,0);
 assert.equal(await store.flush(),true);assert.equal(store.pending(),0);assert.equal(writes,2);assert.equal(reads,1);
 assert.equal((await store.list('r1')).length,1);
 // Wrong partial response is rejected without a lookup; commit still exists.
 store.record('r1',device,'connected');fault=rows=>rows.map(r=>({...r,room_key:other}));
 assert.equal(await store.flush(),false);assert.equal(store.pending(),1);assert.equal(reads,1);
 hook=()=>store.record('r1',device,'disconnected');
 assert.equal(await store.flush(),true);assert.equal(store.pending(),1);assert.equal(reads,2);
 assert.equal(await store.flush(),true);assert.equal(store.pending(),0);assert.equal(reads,2);
 // Same ID and another owner has a real immutable row; the request must
 // remain pending and cannot learn/overwrite the other owner's stored data.
 explicit='foreign';store.record('r2',device,'paired');assert.equal(await store.flush(),true);
 store.record('r1',device,'connected');assert.equal(await store.flush(),false);assert.equal(store.pending(),1);assert.equal(reads,3);
 const foreign=await store.list('r2');assert.equal(foreign.length,1);assert.equal(foreign[0].type,'paired');
 const rows=await native('SELECT room_key FROM ytmr_device_activity_v1 WHERE id='+(sqlite?'?1':'$1'),['foreign']);
 assert.equal(rows[0].room_key,calendar.roomKey('r2'));
});
