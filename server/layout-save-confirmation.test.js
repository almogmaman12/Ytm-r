'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createPhoneLayoutStore,cleanLayout,confirmLayoutSave,isLayoutMutationUnconfirmed}=require('./phone-layout'),{createAppOps}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const layout=cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
const room='a'.repeat(64),foreign='b'.repeat(64);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('layout save proof is dense exact scope, full content and version',async()=>{
 const row={room,layout:JSON.stringify(layout),updated:'101'};
 assert.deepEqual(confirmLayoutSave([row],room,layout,'100','100'),{updated:'101'});
 assert.equal(confirmLayoutSave([],room,layout,'100',null),null);
 for(const rows of [undefined,null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room:foreign}],[{...row,layout:JSON.stringify({...layout,density:'normal'})}],[{...row,updated:'100'}],[{...row,updated:'102'}],[{...row,updated:101}],[{...row,extra:'unexpected'}]])assert.throws(()=>confirmLayoutSave(rows,room,layout,'100','100'),isLayoutMutationUnconfirmed);
 assert.throws(()=>confirmLayoutSave([row],room,layout,'100',null),isLayoutMutationUnconfirmed);
 for(const result of [undefined,[],Array(1),inherited([row]),[[row],[]],[inherited(row)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return result;});await assert.rejects(ops.saveLayout(room,layout,'100',true,true,'100'),isLayoutMutationUnconfirmed);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' scoped layout save proof, malformed/lost ACK no lease retry',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,writes=0,sequence=0;
 const writing=sql=>(sql.startsWith('INSERT INTO ytmr_phone_layout_v1')||sql.startsWith('UPDATE ytmr_phone_layout_v1 SET layout='))&&sql.includes('RETURNING');
 async function raw(sql,params){const write=writing(sql);if(write)writes++;const rows=await native(sql,params);if(write&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const store=createPhoneLayoutStore(raw,{operations,leases:true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await store.init();
 const mark=sqlite?'?1':'$1';const get=async scope=>(await native('SELECT CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated FROM ytmr_phone_layout_v1 WHERE room='+mark,[scope]))[0];
 const unrelated=await store.save(foreign,layout,null);assert.equal((await get(foreign)).updated,String(unrelated.updated));
 for(const bad of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[{...rows[0],layout:'{}'}],rows=>[{...rows[0],updated:String(BigInt(rows[0].updated)+1n)}],()=>{throw Error('lost ACK');}]){
  const scope=(++sequence).toString(16).padStart(64,'0'),n=writes;after=bad;
  await assert.rejects(store.save(scope,layout,null),error=>isLayoutMutationUnconfirmed(error)||error.message==='lost ACK');assert.equal(writes,n+1);
  assert.deepEqual(JSON.parse((await get(scope)).layout),layout,'actual commit occurred, but no false ACK/retry');
 }
 const scope=(++sequence).toString(16).padStart(64,'0'),created=await store.save(scope,layout,null);
 await native('UPDATE ytmr_phone_layout_v1 SET lease_until=NULL WHERE room='+mark,[scope]);
 const changed={...layout,density:'normal'},next=await store.save(scope,changed,String(created.updated));
 assert(next.updated>created.updated);assert.deepEqual(JSON.parse((await get(scope)).layout),changed);
 assert.equal((await get(foreign)).updated,String(unrelated.updated));
});
