import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import cloud from './cloud-operations.js';
import portable from './cloud-portable.js';
const {operations,confirmHostPushSubscriptionRows}=cloud,{migration}=portable;
const scope='a'.repeat(64),other='b'.repeat(64),key='c'.repeat(64),oldKey='d'.repeat(64);
const endpoint='https://fcm.googleapis.com/fcm/send/synthetic',oldEndpoint='https://fcm.googleapis.com/fcm/send/synthetic-old';
const row={endpoint,room_key:scope,key_id:key,sent:'{"future":9223372036854775807}',push_keys:null};
test('host read accepts only complete bounded exact-key subscription rows, no private values in errors',async()=>{
 assert.deepEqual(confirmHostPushSubscriptionRows([row],key),[row]);
 assert.deepEqual(confirmHostPushSubscriptionRows([],key),[]);
 for(const malformed of [null,{},Array(1),[null],[row,row],[{...row,key_id:oldKey}],[{...row,room_key:'other'}],[{...row,extra:true}],
   [{...row,endpoint:''}],[{...row,endpoint:'x'.repeat(501)}],[{...row,sent:'[]'}],[{...row,sent:'{"x":1,"x":2}'}],[{...row,sent:'x'.repeat(512*1024+1)}],
   [{...row,push_keys:'null'}],[{...row,push_keys:'x'.repeat(4097)}],Array.from({length:1001},(_,i)=>({...row,endpoint:endpoint+i}))]){
  assert.throws(()=>confirmHostPushSubscriptionRows(malformed,key),{message:'Host subscription load unconfirmed'});
 }
 for(const bad of [undefined,null,{},[],Array(1),[[row],[]],[[{...row,key_id:oldKey}]]]){
  let calls=0;const ops=operations('Neon',async()=>{calls++;return bad;});
  await assert.rejects(ops.readHostPushSubscriptions(key),{message:'Host subscription load unconfirmed'});assert.equal(calls,1);
 }
 let calls=0;const ops=operations('Neon',async()=>{calls++;return [[row]];});
 await assert.rejects(ops.readHostPushSubscriptions(''),/unconfirmed/);assert.equal(calls,0);
 assert.deepEqual(await ops.readHostPushSubscriptions(key),[row]);assert.equal(calls,1);
});
for(const name of ['Neon','Supabase','Cloudflare D1','Turso'])test(name+' actual read-only exact key scope preserves every mismatched subscription',async t=>{
 const sqlite=['Cloudflare D1','Turso'].includes(name),db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,name==='Cloudflare D1'?'d1':'turso'))db.exec(sql);
 else await db.exec("CREATE TABLE ytmr_push_v1(endpoint text PRIMARY KEY,room_key text NOT NULL,key_id text NOT NULL,sent jsonb NOT NULL,push_keys jsonb)");
 const q=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 let calls=0;
 const run=async batch=>{calls++;assert.equal(batch.length,1);assert.match(batch[0].sql,/^SELECT endpoint,room_key,key_id,/);const {sql,params}=batch[0];return [await q(sql,params)];};
 const bindings=sqlite?'?1,?2,?3,?4,?5':'$1,$2,$3,$4::jsonb,$5::jsonb';
 await q('INSERT INTO ytmr_push_v1 VALUES ('+bindings+')',[endpoint,scope,key,row.sent,null]);
 await q('INSERT INTO ytmr_push_v1 VALUES ('+bindings+')',[oldEndpoint,other,oldKey,'{}','{"auth":"synthetic"}']);
 const ops=operations(name,run);
 const actual=await ops.readHostPushSubscriptions(key);assert.equal(actual.length,1);assert.equal(actual[0].endpoint,endpoint);assert.equal(actual[0].room_key,scope);assert.equal(actual[0].key_id,key);
 assert.equal(portable.canonicalJson(actual[0].sent),portable.canonicalJson(row.sent));assert.equal(actual[0].push_keys,null);
 const old=await ops.readHostPushSubscriptions(oldKey);assert.equal(old.length,1);assert.equal(old[0].endpoint,oldEndpoint);assert.equal(old[0].room_key,other);assert.equal(old[0].key_id,oldKey);
 assert.deepEqual(await ops.readHostPushSubscriptions('unknown'),[]);assert.equal(calls,3);
 assert.equal((await q('SELECT endpoint FROM ytmr_push_v1')).length,2);
});
