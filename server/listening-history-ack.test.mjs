// Disposable local SQL engines and synthetic playback only. No real music,
// documents, hosted database or provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import portable from './cloud-portable.js';
import recovery from './cloud-portable-recovery.js';
import cloud from './cloud-operations.js';
import batchOps from './cloud-batch-ops.js';
import listening from './listening-stats.js';
const {migration}=portable,{operations}=cloud,{createBatchOps,confirmListeningBatch}=batchOps;
const room='a'.repeat(64),other='b'.repeat(64),id=i=>String(i).padStart(8,'0')+'-1111-4111-8111-123456789abc';
const day='2027-01-01',name={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'};
const session=(i,patch={})=>({room,id:id(i),day,track:'synthetic',title:'Synthetic song',artist:'Fixture',site:'ytm',video_id:'abcdefghijk',duration:1000,started:'9007199254740993',ended:'9007199254741993',listened:'1000',plays:1,short:0,art:'https://lh3.googleusercontent.com/synthetic',...patch});
test('listening batch confirmation rejects missing, duplicate, wrong scope/key/immutable fields and regressed wide counters before releasing pending data',async()=>{
 const expected=session(1),advanced={...expected,ended:'9007199254742993',listened:'2000',plays:2,short:1};
 assert.deepEqual(confirmListeningBatch([expected],[expected]),[expected]);
 assert.deepEqual(confirmListeningBatch([advanced],[expected]),[advanced]);
 assert.deepEqual(confirmListeningBatch([advanced],[{...expected,art:'',video_id:''}]),[advanced]);
 assert.deepEqual(confirmListeningBatch([],[]),[]);
 for(const bad of [undefined,null,{},[],Array(1),[null],[{}],[expected,expected],
  ...[{room:other},{id:id(2)},{day:'2027-01-02'},{title:'wrong'},{artist:'wrong'},{track:'wrong'},{site:'yt'},{duration:1001},
  {started:'9007199254740992'},{started:9007199254740992},{ended:'9007199254741992'},{ended:9007199254741992},
  {listened:'999'},{listened:1000},{plays:0},{short:-1},{art:'wrong'},{video_id:'wrong'},{extra:'unexpected'}].map(p=>[{...expected,...p}])])
   assert.throws(()=>confirmListeningBatch(bad,[expected]),/unconfirmed/);
 let calls=0;
 const adapter=createBatchOps('postgres',async()=>{calls++;return [[expected]];});
 await assert.rejects(adapter.upsertListening([expected,expected]),/Duplicate listening session identity/);assert.equal(calls,0);
 assert.deepEqual(await adapter.upsertListening([expected]),[expected]);assert.equal(calls,1);
 for(const malformed of [undefined,null,{},[],Array(1),[[expected],[]],[undefined],[[{}]],[[]],[[expected,expected]]]){
  let n=0;const a=createBatchOps('postgres',async()=>{n++;return malformed;});
  await assert.rejects(a.upsertListening([expected]));assert.equal(n,1,'no retry/read after malformed result');
 }
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' actual listening history ACK retains pending on malformed/lost replies, stable retry accumulates once',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
 t.after(()=>db.close());
 const dialect=mode==='Cloudflare D1'?'d1':'turso';
 if(sqlite)for(const {sql} of migration(undefined,dialect))db.exec(sql);
 else for(const {sql} of recovery.postgresRecoveryMigration())await db.query(sql);
 const native=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const isWrite=sql=>/^INSERT INTO ytmr_listening_sessions_v1\s*\(/i.test(sql)&&sql.includes('RETURNING');
 let writes=0,fault=null,outerFault=null,afterCommit=null;
 const apply=async rows=>{const fn=fault;fault=null;if(afterCommit){const hook=afterCommit;afterCommit=null;await hook();}return fn?fn(rows):rows;};
 const raw=async(sql,params=[])=>{const write=isWrite(sql);if(write)writes++;const rows=await native(sql,params);return write?apply(rows):rows;};
 const run=async batch=>{
  const write=batch.some(x=>isWrite(x.sql));let rows;
  if(write)writes++;
  await db.exec('BEGIN');
  try{rows=[];for(const {sql,params} of batch)rows.push(await native(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
  if(write&&outerFault){const fn=outerFault;outerFault=null;return fn(rows);}
  return write?[await apply(rows[0]),...rows.slice(1)]:rows;
 };
 const named=mode==='raw'?null:operations(mode,run),base=1800000000000;
 let clock=base,position=0;
 const store=listening.createListeningStore(mode==='raw'?raw:()=>{throw Error('Raw SQL reached named service');},()=>clock,named?{operations:named,schemaInitializer:async()=>{}}:{});
 await store.init();
 const settings={enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0};
 await store.request(room,'configure',{settings});await store.request(other,'configure',{settings});
 const art1='https://lh3.googleusercontent.com/synthetic-old',art2='https://lh3.googleusercontent.com/synthetic-new';
 const song=(pos,art=art1)=>({title:'Synthetic playback',artist:'Fixture',videoId:'abcdefghijk',duration:1000,site:'ytm',playing:true,position:pos,speed:1,art});
 const step=(art)=>{clock+=10000;position+=10;store.observe(room,song(position,art),clock);};
 const sessions=async scope=>{const p=sqlite?'?1':'$1';return native('SELECT room,CAST(id AS TEXT) AS id,CAST(listened AS TEXT) AS listened,art,video_id FROM ytmr_listening_sessions_v1 WHERE room='+p+' ORDER BY id',[scope]);};
 // Another owner's independently observed track remains untouched by
 // malformed acknowledgements for this owner's stable session.
 store.observe(other,song(0),clock);store.observe(other,song(10),clock+10000);await store.flush();
 const unrelated=await sessions(other);assert.equal(unrelated.length,1);assert.equal(unrelated[0].listened,'10000');
 store.observe(room,song(0),clock);step();
 let n=writes;fault=()=>[];await store.flush();assert.equal(writes,n+1);assert.equal(store.pendingCount(),1);
 assert.equal((await store.request(room,'settings',{})).writeFailed,true);
 assert.equal((await sessions(room))[0].listened,'10000');
 await store.flush();assert.equal(writes,n+2);assert.equal(store.pendingCount(),0);assert.equal((await sessions(room)).length,1);
 assert.equal((await store.request(room,'settings',{})).writeFailed,false);
 // Genuine commit followed by a lost response may be retried only using
 // the same stable session key and cumulative monotonic fields.
 step();fault=()=>{throw Error('synthetic lost ACK SECRET');};n=writes;await store.flush();
 assert.equal(writes,n+1);assert.equal(store.pendingCount(),1);assert.equal((await sessions(room))[0].listened,'20000');
 step(art2);await store.flush();assert.equal(writes,n+2);assert.equal(store.pendingCount(),0);
 let current=(await sessions(room))[0];assert.equal(current.listened,'30000');assert.equal(current.art,art2);assert.equal(current.video_id,'abcdefghijk');
 const stableId=current.id;
 const faults=[()=>undefined,()=>null,()=>[{}],()=>[null],rows=>[rows[0],rows[0]],rows=>[{...rows[0],room:other}],
  rows=>[{...rows[0],title:'wrong'}],rows=>[{...rows[0],id:id(999)}],rows=>[{...rows[0],day:'2027-01-02'}],
  rows=>[{...rows[0],listened:'1'}],rows=>[{...rows[0],listened:Number(rows[0].listened)}],
  rows=>[{...rows[0],art:'wrong'}],rows=>[{...rows[0],video_id:'wrong'}]];
 for(const bad of faults){
  step(art2);fault=bad;const calls=writes;
  await store.flush();assert.equal(writes,calls+1);assert.equal(store.pendingCount(),1);
  assert.equal((await store.request(room,'settings',{})).writeFailed,true);
  await store.flush();assert.equal(writes,calls+2);assert.equal(store.pendingCount(),0);
  current=(await sessions(room))[0];assert.equal(current.id,stableId);assert.equal(current.listened,String(position*1000));
 }
 if(named){
  step(art2);outerFault=rows=>[...rows,[]];const calls=writes;await store.flush();assert.equal(writes,calls+1);assert.equal(store.pendingCount(),1);
  await store.flush();assert.equal(writes,calls+2);assert.equal(store.pendingCount(),0);
 }
 // Observation that arrives while a previously dispatched write is awaiting
 // confirmation must not be evicted with the older snapshot's object.
 step(art2);afterCommit=()=>step(art2);
 await store.flush();assert.equal(store.pendingCount(),1,'newer pending object survives older confirmed write');
 const previous=(await sessions(room))[0].listened;
 await store.flush();assert.equal(store.pendingCount(),0);assert.ok(BigInt((await sessions(room))[0].listened)>BigInt(previous));
 const final=await sessions(room);assert.equal(final.length,1);assert.equal(final[0].id,stableId);assert.equal(final[0].listened,String(position*1000));
 assert.deepEqual(await sessions(other),unrelated);
});

test('local SQLite multi-chunk listening upsert verifies every statement result and retries stable cumulative rows without duplicate keys',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const {sql} of migration())db.exec(sql);
 let calls=0,chunks=0,drop=false;
 const run=async batch=>{
  calls++;chunks=batch.length;
  db.exec('BEGIN IMMEDIATE');let out;
  try{out=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  if(drop){drop=false;out[out.length-1]=[];}
  return out;
 };
 const adapter=createBatchOps('d1',run);
 const rows=Array.from({length:300},(_,i)=>session(i+1,{art:'https://lh3.googleusercontent.com/'+('x'.repeat(950))}));
 drop=true;await assert.rejects(adapter.upsertListening(rows),/unconfirmed/);assert.equal(calls,1);assert.ok(chunks>1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ytmr_listening_sessions_v1').get().n,300);
 const confirmed=await adapter.upsertListening(rows);assert.equal(calls,2);assert.equal(confirmed.length,300);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ytmr_listening_sessions_v1').get().n,300);
});
