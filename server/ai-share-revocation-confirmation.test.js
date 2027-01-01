'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,confirmShareRevocationResult}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('revocation accepts only a dense matching complete tombstone proof',async()=>{
 const row={room,id,revoked:'1'};
 assert.equal(confirmShareRevocationResult([row],room,id),true);assert.equal(confirmShareRevocationResult([],room,id),false);
 for(const bad of [undefined,null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room:foreign}],[{...row,id:'d'.repeat(32)}],[{...row,revoked:'0'}],[{...row,revoked:1}],[{...row,secret_hash:'private'}]])assert.throws(()=>confirmShareRevocationResult(bad,room,id),/unconfirmed/);
 for(const bad of [undefined,null,{},[],inherited([row]),[[row],[]],[inherited(row)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return bad;});await assert.rejects(ops.revokeShare(room,id),/unconfirmed/);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' revocation proof, lost acknowledgement and room isolation',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,calls=0,sequence=0;
 const writing=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET slot=NULL,secret_hash=NULL');
 async function raw(sql,params){const write=writing(sql);if(write)calls++;const rows=await native(sql,params);if(write&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>1800000000000,isOnline:()=>true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 async function make(scope=room){const r=await api.manage(scope,{action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});await api.sync(scope,{action:'publish',id:r.share.id,configVersion:r.share.configVersion,paragraphs:['private synthetic share']});return r;}
 const revoke=(share,scope=room)=>api.manage(scope,{action:'revoke',id:share.id});
 const get=async(url)=>{const res={writeHead(status){this.status=status;},end(body){this.body=body;}};await api.handle({method:'GET',url,headers:{},socket:{remoteAddress:'127.0.0.1'}},res);return res;};
 const unrelated=await make(foreign);
 await assert.rejects(revoke(unrelated.share),{status:404});assert.equal((await get(unrelated.url)).status,200);
 const mark=sqlite?'?1':'$1';const inspect=async share=>(await native('SELECT slot,secret_hash,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced,requests,bytes,full_requests,change_requests,last_access,failures,streak,saved_bytes FROM ytmr_ai_shares_v1 WHERE id='+mark,[share.id]))[0];
 for(const fault of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[{...rows[0],revoked:'0'}],()=>{throw Error('lost ACK');}]){
  const target=await make();assert.equal((await get(target.url)).status,200);const n=calls;after=fault;
  await assert.rejects(revoke(target.share),{status:503});assert.equal(calls,n+1);
  assert.deepEqual(await inspect(target.share),{slot:null,secret_hash:null,config:'{}',history:'[]',synced:null,requests:'0',bytes:'0',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:'0',saved_bytes:'0'});
  assert.equal((await get(target.url)).status,404);
 }
 const target=await make();assert.deepEqual(await revoke(target.share),{revoked:target.share.id});assert.equal((await get(target.url)).status,404);assert.equal((await get(unrelated.url)).status,200);
});
