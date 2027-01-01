'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,confirmShareCreationResult,confirmShareGrantUsed}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),hash='d'.repeat(64);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('creation and used grant require dense exact identity, slot, configuration and empty initial data',async()=>{
 const config=JSON.stringify({source:id,mode:'document',configVersion:id,retainRevisions:4}),row={room,id,secret_hash:hash,slot:0,config,history:'[]',synced:null,last_access:null,requests:'0',bytes:'0',full_requests:'0',change_requests:'0',failures:'0',streak:0,saved_bytes:'0'};
 assert.equal(confirmShareCreationResult([row],room,id,hash,config,0),row);assert.equal(confirmShareCreationResult([],room,id,hash,config,0),null);
 for(const bad of [undefined,null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room:foreign}],[{...row,id:'e'.repeat(32)}],[{...row,secret_hash:'e'.repeat(64)}],[{...row,slot:1}],[{...row,config:'{}'}],[{...row,history:'[1]'}],[{...row,requests:'1'}],[{...row,synced:'1'}]])assert.throws(()=>confirmShareCreationResult(bad,room,id,hash,config,0),/unconfirmed/);
 for(const bad of [null,Array(1),inherited({id}),[Object.create({id})],[{id:'e'.repeat(32)}],[{id,room}]])assert.throws(()=>confirmShareGrantUsed(bad,id),/unconfirmed/);
 assert.equal(confirmShareGrantUsed([{id}],id),true);assert.equal(confirmShareGrantUsed([],id),false);
 for(const bad of [undefined,null,{},[],inherited([row]),[[row],[]],[inherited(row)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return bad;});await assert.rejects(ops.createShare(room,id,hash,config),/unconfirmed/);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' creation proof, no replay after lost ACK and slot cap',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,calls=0,sequence=0;
 const writing=sql=>sql.startsWith('INSERT INTO ytmr_ai_shares_v1(id,room,secret_hash,config,slot)');
 async function raw(sql,params){const write=writing(sql);if(write)calls++;const rows=await native(sql,params);if(write&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>1800000000000,isOnline:()=>true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 const input=()=>({action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});
 const create=(msg,scope=room)=>api.manage(scope,msg);
 const get=async(url)=>{const res={writeHead(status){this.status=status;},end(body){this.body=body;}};await api.handle({method:'GET',url,headers:{},socket:{remoteAddress:'127.0.0.1'}},res);return res;};
 const unrelated=await create(input(),foreign);
 await assert.rejects(create({...input(),consent:false}),{status:400});
 for(const fault of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[{...rows[0],secret_hash:hash}],rows=>[{...rows[0],config:'{}'}],rows=>[{...rows[0],requests:'1'}],()=>{throw Error('lost ACK');}]){
  const msg=input();const n=calls;after=fault;await assert.rejects(create(msg),{status:503});assert.equal(calls,n+1);
  await assert.rejects(create(msg),{status:409});
  const recovered=await api.manage(room,{action:'rotate',id:msg.source});assert.equal((await get(recovered.url)).status,503,'first synchronization remains required');
  await api.manage(room,{action:'revoke',id:msg.source});
 }
 const made=[];
 for(let n=0;n<10;n++)made.push(await create(input()));
 await assert.rejects(create(input()),{status:409});assert.equal(new Set(made.map(x=>x.share.id)).size,10);
 assert.equal((await api.manage(room,{action:'list'})).shares.length,10);assert.equal((await api.manage(foreign,{action:'list'})).shares[0].id,unrelated.share.id);
 assert.doesNotMatch(JSON.stringify(made),/secret_hash/);
});
