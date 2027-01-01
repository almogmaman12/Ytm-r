'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createCalendarCloud,roomKey,confirmCalendarDeletion}=require('./calendar-neon'),{createCalendarCache,TTL}=require('./calendar-cache'),{operations:createCloudOperations}=require('./cloud-operations'),{migration}=require('./cloud-portable');
const token='synthetic-room-owner',key=roomKey(token),foreign='b'.repeat(64),at=1700000000000;
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('calendar deletion accepts only dense scoped deletion or exact no-row proof',async()=>{
 const row={room_key:key,at_ms:String(at)};
 assert.deepEqual(confirmCalendarDeletion([row],key),{status:'removed'});assert.deepEqual(confirmCalendarDeletion([],key),{status:'absent'});
 assert.deepEqual(confirmCalendarDeletion([],key,at),{status:'not_applied'});
 for(const rows of [undefined,null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room_key:foreign}],[{...row,at_ms:'-1'}],[{...row,at_ms:'9223372036854775808'}],[{...row,at_ms:at}],[{...row,data:'private'}]])assert.throws(()=>confirmCalendarDeletion(rows,key),/unconfirmed/);
 assert.throws(()=>confirmCalendarDeletion([row],key,at-1),/unconfirmed/);
});
test('cache rejects malformed deletion status without blind replay',async()=>{
 let calls=0;const array=[];array.status='removed';
 const cache=createCalendarCache('unused',{now:()=>at,warn:()=>{},cloud:{loadSnapshots:async()=>[[key,{at,items:[{title:'Synthetic'}]}]],writeSnapshot:async()=>{calls++;return array;}}});await cache.init();
 cache.remove(token);assert.equal(await cache.flush(),false);assert.equal(cache.get(token),null);assert.equal(cache.diagnostics(token).pending,true);assert.equal(cache.diagnostics(token).savedAt,null);
 cache.sweep();assert.equal(await cache.flush(),false);assert.equal(calls,1);
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' deletion confirmation, conditional expiry and no background replay',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,deletes=0,time=at;
 const isDelete=sql=>sql.includes('DELETE FROM')&&sql.includes('ytmr_calendar_v1')&&sql.includes('RETURNING');
 async function raw(sql,params){const deleting=isDelete(sql);if(deleting)deletes++;const rows=await native(sql,params);if(deleting&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createCloudOperations({postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'}[mode],async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const cloud=createCalendarCloud(raw,operations,sqlite?{schemaInitializer:async()=>{}}:{});await cloud.init();
 const snapshot={at,items:[{title:'Synthetic'}]};
 await cloud.writeSnapshot(key,snapshot);assert.deepEqual(await cloud.writeSnapshot(key,null,at-1),{status:'not_applied'});
 assert.deepEqual(await cloud.writeSnapshot(key,null,at),{status:'removed'});
 assert.deepEqual(await cloud.writeSnapshot(key,null),{status:'absent'});
 await cloud.writeSnapshot(foreign,snapshot);
 const cache=createCalendarCache('unused',{cloud,now:()=>time,warn:()=>{}});await cache.init();
 for(const fault of [rows=>[{...rows[0],room_key:foreign}],rows=>inherited(rows[0]),()=>{throw Error('lost ACK');}]){
  time++;cache.put(token,{at:time,items:[{title:'Private synthetic'}]});assert.equal(await cache.flush(),true);
  const before=deletes;after=fault;cache.remove(token);assert.equal(await cache.flush(),false);assert.equal(cache.get(token),null);
  assert.equal(cache.diagnostics(token).pending,true);assert.equal(cache.diagnostics(token).savedAt,null);
  for(let n=0;n<3;n++){cache.sweep();assert.equal(await cache.flush(),false);}
  assert.equal(deletes,before+1,'background sweep does not replay unknown delete');
  cache.remove(token);assert.equal(await cache.flush(),true);assert.equal(deletes,before+2);
  cache.remove(token);assert.equal(await cache.flush(),true);assert.equal(deletes,before+2,'confirmed absence is deduped');
 }
 assert.equal((await cloud.loadSnapshots(time)).some(([scope])=>scope===foreign),true,'unrelated room remains');
});
