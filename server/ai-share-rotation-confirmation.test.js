'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,confirmShareRotationResult}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),hash='d'.repeat(64);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('rotation requires exact dense active identity, link hash and prior snapshot',async()=>{
 const row={room,id,secret_hash:hash,slot:0,config:JSON.stringify({source:id,mode:'document',configVersion:id}),history:'[]',synced:null};
 assert.equal(confirmShareRotationResult([row],room,id,hash,row),row);assert.equal(confirmShareRotationResult([],room,id,hash),null);
 for(const bad of [undefined,null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room:foreign}],[{...row,id:'e'.repeat(32)}],[{...row,secret_hash:'e'.repeat(64)}],[{...row,slot:null}],[{...row,config:'{}'}],[{...row,history:'[1]'}]])assert.throws(()=>confirmShareRotationResult(bad,room,id,hash,row),/unconfirmed/);
 for(const bad of [undefined,null,{},[],inherited([row]),[[row],[]],[inherited(row)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return bad;});await assert.rejects(ops.rotateShare(room,id,hash,'e'.repeat(64)),/unconfirmed/);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' rotation proof, lost acknowledgement and room isolation',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let before=null,after=null,calls=0,sequence=0;
 const writing=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET secret_hash=');
 async function raw(sql,params){const write=writing(sql);if(write){calls++;if(before){const f=before;before=null;await f();}}const rows=await native(sql,params);if(write&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>1800000000000,isOnline:()=>true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 async function make(scope=room){const r=await api.manage(scope,{action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});await api.sync(scope,{action:'publish',id:r.share.id,configVersion:r.share.configVersion,paragraphs:['synthetic share']});return r;}
 const rotate=(share,scope=room)=>api.manage(scope,{action:'rotate',id:share.id});
 const get=async(url)=>{const res={writeHead(status){this.status=status;},end(body){this.body=body;}};await api.handle({method:'GET',url,headers:{},socket:{remoteAddress:'127.0.0.1'}},res);return res;};
 const unrelated=await make(foreign);await assert.rejects(rotate(unrelated.share),{status:404});assert.equal((await get(unrelated.url)).status,200);
 for(const fault of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[{...rows[0],secret_hash:hash}],rows=>[{...rows[0],config:'{}'}],()=>{throw Error('lost ACK');}]){
  const target=await make();const n=calls;after=fault;await assert.rejects(rotate(target.share),{status:503});assert.equal(calls,n+1);assert.equal((await get(target.url)).status,404);
  const verified=await rotate(target.share);assert.equal((await get(verified.url)).status,200);assert.doesNotMatch(JSON.stringify(verified),/secret_hash/);
 }
 if(operations){
  const target=await make(),mark=sqlite?'?1':'$1',original=(await native('SELECT CAST(config AS TEXT) AS config FROM ytmr_ai_shares_v1 WHERE id='+mark,[target.share.id]))[0].config;
  const sql='UPDATE ytmr_ai_shares_v1 SET config='+(sqlite?'?1':'$1::jsonb')+' WHERE id='+(sqlite?'?2':'$2');
  await native(sql,[original.replace(/}$/,',"wide":9007199254740993}'),target.share.id]);
  const current=(await native('SELECT CAST(config AS TEXT) AS config FROM ytmr_ai_shares_v1 WHERE id='+mark,[target.share.id]))[0].config;
  before=()=>native(sql,[current.replace('9007199254740993','9007199254740994'),target.share.id]);
  const n=calls;await assert.rejects(rotate(target.share),{status:409});assert.equal(calls,n+1);assert.equal((await get(target.url)).status,200);
 }
 const target=await make(),next=await rotate(target.share);assert.equal((await get(target.url)).status,404);assert.equal((await get(next.url)).status,200);assert.equal((await get(unrelated.url)).status,200);
});
