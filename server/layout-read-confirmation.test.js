'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createPhoneLayoutStore,cleanLayout,confirmLayoutRead}=require('./phone-layout'),{createAppOps}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const layout=cleanLayout({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
const room='a'.repeat(64),foreign='b'.repeat(64);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('layout read and lease proof require exact scoped dense data, version and lease validity',async()=>{
 const row={room,layout:JSON.stringify(layout),updated:'101'},lease={...row,lease_valid:'1'};
 assert.deepEqual(confirmLayoutRead([row],room),{layout,updated:'101'});
 assert.deepEqual(confirmLayoutRead([lease],room,true),{layout,updated:'101'});
 assert.equal(confirmLayoutRead([],room,true),null);
 for(const bad of [undefined,null,{},Array(1),inherited(lease),[Object.create(lease)],[lease,lease],[{...lease,room:foreign}],[{...lease,layout:'{}'}],[{...lease,updated:'01'}],[{...lease,updated:101}],[{...lease,lease_valid:'0'}],[{...lease,lease_valid:1}],[{...lease,extra:'unexpected'}]])assert.throws(()=>confirmLayoutRead(bad,room,true),/unconfirmed/);
 for(const bad of [undefined,[],Array(1),inherited([lease]),[[lease],[]],[inherited(lease)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return bad;});await assert.rejects(ops.readLayoutLease(room),/unconfirmed/);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' scoped layout read lease preserves longer reserve and refuses wrong proof without retry',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,reads=0;
 const reading=sql=>(sql.startsWith('UPDATE ytmr_phone_layout_v1 SET lease_until=')||sql.startsWith('SELECT room,')&&sql.includes('ytmr_phone_layout_v1'))&&sql.includes(' AS updated');
 async function raw(sql,params){const read=reading(sql);if(read)reads++;const rows=await native(sql,params);if(read&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const opts={operations,...(sqlite?{schemaInitializer:async()=>{}}:{})},leaseStore=createPhoneLayoutStore(raw,{...opts,leases:true}),plain=createPhoneLayoutStore(raw,opts);await leaseStore.init();
 const created=await leaseStore.save(room,layout,null);
 const mark=sqlite?'?1':'$1';
 await native('UPDATE ytmr_phone_layout_v1 SET lease_until='+(sqlite?'?1':'$1::timestamptz')+' WHERE room='+(sqlite?'?2':'$2'),['2099-01-01T00:00:00.000000Z',room]);
 const get=async()=>(await native('SELECT CAST(lease_until AS TEXT) AS lease_until FROM ytmr_phone_layout_v1 WHERE room='+mark,[room]))[0].lease_until;
 const prior=await get(),n=reads;assert.deepEqual(await leaseStore.load(room),{layout,updated:created.updated});assert.equal(reads,n+1);assert.equal(await get(),prior,'longer lease is not shortened');
 for(const fault of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[{...rows[0],lease_valid:'0'}],()=>{throw Error('lost ACK');}]){
  const m=reads;after=fault;await assert.rejects(leaseStore.load(room),/unconfirmed|lost ACK/);assert.equal(reads,m+1);
 }
 after=rows=>[{...rows[0],room:foreign}];const m=reads;await assert.rejects(plain.load(room),/unconfirmed/);assert.equal(reads,m+1);
 assert.deepEqual(await plain.load(room),{layout,updated:created.updated});
 assert.deepEqual(await leaseStore.load(foreign),{layout:null});
});
