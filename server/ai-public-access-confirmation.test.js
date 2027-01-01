'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,confirmPublicShareRow,confirmPublicShareAccess}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),hash='d'.repeat(64);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('public access requires exact dense identity and scope',async()=>{
 const row={id,room,secret_hash:hash,slot:0,config:'{}',history:'[]',synced:'1'},proof={id,room};
 for(const rows of [null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,secret_hash:'e'.repeat(64)}],[{...row,slot:null}],[{...row,config:{}}]])assert.throws(()=>confirmPublicShareRow(rows,hash),/unconfirmed/);
 for(const rows of [null,{},Array(1),inherited(proof),[Object.create(proof)],[proof,proof],[{id,room:foreign}],[{id,room,secret_hash:hash}],[{id:'e'.repeat(32),room}]])assert.throws(()=>confirmPublicShareAccess(rows,id,room),/unconfirmed/);
 assert.equal(confirmPublicShareRow([row],hash),row);assert.equal(confirmPublicShareAccess([proof],id,room),true);
 const access={at:'1',bytes:'1',view:'other',savedBytes:'0'};
 for(const result of [undefined,[],Array(1),inherited([proof]),[[proof],[]],[inherited(proof)]]){const ops=createAppOps('postgres',async()=>result);await assert.rejects(ops.confirmShareAccess(id,hash,access,row),/unconfirmed/);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('public '+mode+' exact snapshot authorization and single dispatch',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let beforeCount=null,afterCount=null,count=0,online=true,stamp=1800000000000;
 const accounting=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET requests=requests+1');
 async function raw(sql,params){if(accounting(sql)){count++;if(beforeCount){const f=beforeCount;beforeCount=null;await f();}}const rows=await native(sql,params);if(accounting(sql)&&afterCount){const f=afterCount;afterCount=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>stamp,isOnline:()=>online,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 const {share,url}=await api.manage(room,{action:'create',source:id,mode:'document',allowOffline:true,consent:true});
 await api.sync(room,{action:'publish',id,configVersion:share.configVersion,paragraphs:['private fixture']});
 const get=async(method='GET',headers={})=>{const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=body;}};await api.handle({method,url,headers,socket:{remoteAddress:'127.0.0.1'}},res);return res;};
 const original=await get();assert.equal(original.status,200);assert.doesNotMatch(original.body,/secret_hash/);
 assert.equal((await get('HEAD')).body,undefined);assert.equal((await get('GET',{'if-none-match':original.headers.ETag})).status,304);
 for(const bad of [()=>[{id,room:foreign}],()=>inherited({id,room}),()=>[{id,room},{id,room}],()=>{throw Error('lost ack');}]){
  afterCount=bad;const n=count,r=await get();assert.equal(r.status,503);assert.doesNotMatch(String(r.body),/private fixture/);assert.equal(count,n+1);
 }
 beforeCount=()=>{online=false;};assert.equal((await get()).status,503);online=true;
 // A concurrent config change with a numerically distinct wide JSON value
 // cannot reauthorize the old read, including PostgreSQL JSONB text scale.
 const mark=sqlite?'?1':'$1';
 const read=async()=>JSON.parse((await native('SELECT CAST(config AS TEXT) AS config FROM ytmr_ai_shares_v1 WHERE id='+mark,[id]))[0].config);
 const cfg=await read();
 const set=async rawConfig=>native('UPDATE ytmr_ai_shares_v1 SET config='+(sqlite?'?1':'$1::jsonb')+' WHERE id='+(sqlite?'?2':'$2'),[rawConfig,id]);
 await set(JSON.stringify(cfg).replace(/}$/,',"wide":9007199254740993}'));
 beforeCount=()=>set(JSON.stringify(cfg).replace(/}$/,',"wide":9007199254740994}'));
 const blocked=await get();assert.equal(blocked.status,404);assert.doesNotMatch(String(blocked.body),/private fixture/);
 if(!sqlite){
  await set(JSON.stringify(cfg).replace(/}$/,',"wide":1.0}'));beforeCount=()=>set(JSON.stringify(cfg).replace(/}$/,',"wide":1.00}'));assert.equal((await get()).status,404);
 }
 beforeCount=()=>api.manage(room,{action:'revoke',id});const revoked=await get();assert.equal(revoked.status,404);assert.doesNotMatch(String(revoked.body),/private fixture/);
});
