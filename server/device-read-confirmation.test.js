'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createDeviceStore,confirmDeviceReadRows}=require('./neon-store'),{createAppOps}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const id='a'.repeat(16),otherId='b'.repeat(16),record={id,hash:'c'.repeat(64),token:'fictional-room-token-12345678',created:1,lastSeen:2};
test('device lookup requires one own dense row, exact native key and valid credential payload',async()=>{
 const row={id,data:JSON.stringify(record)};
 assert.deepEqual(confirmDeviceReadRows([row],id),record);
 assert.deepEqual(confirmDeviceReadRows([row]),[record]);
 assert.equal(confirmDeviceReadRows([],id),null);
 assert.deepEqual(confirmDeviceReadRows([]),[]);
 const sparse=new Array(1);Object.setPrototypeOf(sparse,Object.assign(Object.create(Array.prototype),{0:row}));
 for(const rows of [sparse,[row,row],[{id:otherId,data:row.data}],[{id,data:JSON.stringify({...record,paused:'true'})}],[{id,data:'{"id":"'+id+'","id":"'+otherId+'"}'}],[{data:row.data}]]) {
  assert.throws(()=>confirmDeviceReadRows(rows,id),/unconfirmed/);
  assert.throws(()=>confirmDeviceReadRows(rows),/unconfirmed/);
 }
 let calls=0;
 const outer=new Array(1);Object.setPrototypeOf(outer,Object.assign(Object.create(Array.prototype),{0:[row]}));
 const named=createAppOps('d1',async()=>{calls++;return outer;});
 await assert.rejects(named.lookupDevice(id),/unconfirmed/);
 assert.equal(calls,1);
});
for(const mode of ['raw','postgres','d1','turso'])test(mode+' exact paired-device startup and live lookup reject native/payload identity mismatch',async t=>{
 const pg=mode==='raw'||mode==='postgres',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 const query=async(sql,p=[])=>pg?(await db.query(sql,p)).rows:db.prepare(sql).all(...p);
 if(!pg)for(const {sql} of migration(undefined,mode))db.exec(sql);
 let reads=0;
 const run=async work=>{
   const result=[];for(const {sql,params} of work){if(/^SELECT id,CAST\(data AS TEXT\) AS data FROM ytmr_devices/.test(sql))reads++;result.push(await query(sql,params));}return result;
 };
 const raw=async(sql,p)=>{if(/^SELECT id,data::text AS data FROM ytmr_devices/.test(sql))reads++;return query(sql,p);};
 const make=()=>createDeviceStore(raw,mode==='raw'?null:createAppOps(mode,run),{schemaInitializer:pg?null:async()=>{}});
 const store=make();
 assert.deepEqual(await store.init([record]),[record]);assert.equal(reads,1);
 assert.deepEqual(await store.lookup(id),record);assert.equal(reads,2);
 const p1=pg?'$1':'?1',p2=pg?'$2::jsonb':'?2';
 // The malformed stored row has a real native primary key but payload
 // credentials for a different ID. Do not authorize a phantom device.
 await query('INSERT INTO ytmr_devices_v1(id,data) VALUES ('+p1+','+p2+')',[otherId,JSON.stringify(record)]);
 await assert.rejects(store.lookup(otherId),/unconfirmed/);assert.equal(reads,3);
 await assert.rejects(make().init([record]),/unconfirmed/);assert.equal(reads,4);
 assert.deepEqual(await store.lookup(id),record);assert.equal(reads,5,'unrelated exact valid key still readable');
 assert.equal(await store.lookup('d'.repeat(16)),null);assert.equal(reads,6);
 // Confirm the corrupt startup request did not mutate or replace either ID.
 assert.equal((await query('SELECT id FROM ytmr_devices_v1 ORDER BY id')).length,2);
});
