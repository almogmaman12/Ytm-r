'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,confirmShareGrantRows,confirmShareOwnerRows}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),version='d'.repeat(32);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('share grant read requires dense exact scope, source, active slots and cap',async()=>{
 const row={room,id,slot:'0',config:JSON.stringify({source:id,configVersion:version,mode:'document'})};
 assert.equal(confirmShareGrantRows([row],room,id)[0],row);assert.deepEqual(confirmShareGrantRows([],room),[]);
 for(const bad of [undefined,null,{},Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room:foreign}],[{...row,id:'e'.repeat(32)}],[{...row,slot:null}],[{...row,slot:'01'}],[{...row,config:'{}'}],[{...row,secret_hash:'private'}],Array.from({length:11},()=>row)])assert.throws(()=>confirmShareGrantRows(bad,room),/unconfirmed/);
 for(const result of [undefined,[],Array(1),inherited([row]),[[row],[]],[inherited(row)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return result;});await assert.rejects(ops.listShares(room,true),/unconfirmed/);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' scoped metadata, compact grants, cache and local revoke race',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,reads=0,compactReads=0,time=1800000000000,sequence=0;
 const read=sql=>sql.startsWith('SELECT id,room,')&&sql.includes(' AS config')&&sql.includes('ytmr_ai_shares_v1');
 async function raw(sql,params){const selected=read(sql);if(selected){reads++;if(!sql.includes('history')&&!sql.includes('secret_hash'))compactReads++;}const rows=await native(sql,params);if(selected&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>time,isOnline:()=>true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 async function make(scope=room){const r=await api.manage(scope,{action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});await api.sync(scope,{action:'publish',id:r.share.id,configVersion:r.share.configVersion,paragraphs:['private synthetic share']});return r;}
 const target=await make(),other=await make(foreign),mark=sqlite?'?1':'$1';
 const cfg=(await native('SELECT CAST(config AS TEXT) AS config FROM ytmr_ai_shares_v1 WHERE id='+mark,[target.share.id]))[0].config;
 await native('UPDATE ytmr_ai_shares_v1 SET config='+(sqlite?'?1':'$1::jsonb')+' WHERE id='+(sqlite?'?2':'$2'),[cfg.replace(/}$/,',"id":"'+other.share.id+'","secret_hash":"private fake config field","future":"private future metadata"}'),target.share.id]);
 const select=()=>api.sync(room,{action:'select',id:target.share.id}),list=()=>api.sync(room,{action:'list'}),owner=()=>api.manage(room,{action:'list'});
 const before=compactReads,selected=await select();assert.equal(compactReads,before+1);assert.equal(selected.shares[0].id,target.share.id);assert.doesNotMatch(JSON.stringify(selected),/private|secret_hash|linkVersion/);
 const owned=await owner();assert.equal(owned.shares[0].id,target.share.id);assert.doesNotMatch(JSON.stringify(owned),/private fake|private future|secret_hash/);
 for(const change of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[rows[0],rows[0]]]){
  for(const op of [select,list,owner]){after=change;const n=reads;await assert.rejects(op(),{status:503});assert.equal(reads,n+1);}
 }
 const initial=await list();assert.equal(initial.shares.length,1);const cached=reads;assert.deepEqual(await list(),initial);assert.equal(reads,cached);
 time+=1800001;
 after=async rows=>{await api.manage(room,{action:'revoke',id:target.share.id});return rows;};
 await assert.rejects(list(),{status:409});assert.deepEqual(await list(),{shares:[]});
 assert.equal((await api.sync(foreign,{action:'select',id:other.share.id})).shares[0].id,other.share.id);
 await assert.rejects(api.sync(room,{action:'select',id:other.share.id}),{status:404});
});
