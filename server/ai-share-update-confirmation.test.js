'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,canonicalShareObjectParts,preserveShareConfiguration,confirmShareReconfigureResult}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),hash='d'.repeat(64);
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('update preserves unknown canonical fields and verifies exact native identity and result',async()=>{
 const cfg='{"source":"'+id+'","mode":"document","configVersion":"'+id+'","retainRevisions":4,"wide":9223372036854775807,"a:,}":{"x":[1,"a,b}"]},"allowOffline":true}';
 const fields=canonicalShareObjectParts(cfg);assert.equal(fields.get('wide'),'9223372036854775807');assert.equal(fields.get('a:,}'),'{"x":[1,"a,b}"]}');
 const config=preserveShareConfiguration(cfg,{allowOffline:false,allowIcs:false,retainRevisions:1,configVersion:'e'.repeat(32)});
 assert.equal(canonicalShareObjectParts(config).get('wide'),'9223372036854775807');
 const input={config,history:'[{"wide":9223372036854775807}]',synced:'1'},row={room,id,secret_hash:hash,slot:0,...input};
 assert.equal(confirmShareReconfigureResult([row],room,id,input,row),row);assert.equal(confirmShareReconfigureResult([],room,id,input,row),null);
 for(const bad of [null,Array(1),inherited(row),[Object.create(row)],[row,row],[{...row,room:foreign}],[{...row,secret_hash:'e'.repeat(64)}],[{...row,config:cfg}],[{...row,history:'[{"wide":9223372036854775806}]'}],[{...row,synced:'2'}]])assert.throws(()=>confirmShareReconfigureResult(bad,room,id,input,row),/unconfirmed/);
 let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return []});
 await assert.rejects(ops.reconfigureShare(room,id,{config:config.replace('9223372036854775807','9223372036854775806'),history:'[]',synced:null,expectedConfig:cfg,expectedHistory:'[]'}),/immutable/);assert.equal(calls,0);
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' update exact CAS, lossless history/config, no replay and immutable grant',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let before=null,after=null,calls=0,sequence=0;
 const writing=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET config=');
 async function raw(sql,params){const write=writing(sql);if(write){calls++;if(before){const f=before;before=null;await f();}}const rows=await native(sql,params);if(write&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>1800000000000,isOnline:()=>true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 async function make(scope=room){const r=await api.manage(scope,{action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});await api.sync(scope,{action:'publish',id:r.share.id,configVersion:r.share.configVersion,paragraphs:['synthetic share']});return r;}
 const update=(share,scope=room)=>api.manage(scope,{action:'update',id:share.id,allowOffline:false,retainRevisions:1,mode:'schedule',employee:'foreign',allowUnsaved:true,source:'f'.repeat(32)});
 const unrelated=await make(foreign);await assert.rejects(update(unrelated.share),{status:404});
 const mark=sqlite?'?1':'$1',read=async share=>(await native('SELECT CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,CAST(synced AS TEXT) AS synced FROM ytmr_ai_shares_v1 WHERE id='+mark,[share.id]))[0];
 const target=await make(),original=await read(target.share);
 const set=async(config,history)=>native('UPDATE ytmr_ai_shares_v1 SET config='+(sqlite?'?1':'$1::jsonb')+',history='+(sqlite?'?2':'$2::jsonb')+' WHERE id='+(sqlite?'?3':'$3'),[config,history,target.share.id]);
 await set(original.config.replace(/}$/,',"wide":9223372036854775807}'),original.history.replace(/}\s*]$/,',"unknownWide":9223372036854775807}]'));
 const saved=await update(target.share);assert.equal(saved.share.mode,'document');assert.equal(saved.share.employee,'');assert.equal(saved.share.allowUnsaved,false);assert.equal(saved.share.allowOffline,false);assert.equal(saved.share.id,target.share.id);
 const retained=await read(target.share);assert.match(retained.config,/9223372036854775807/);assert.match(retained.history,/9223372036854775807/);
 for(const fault of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),rows=>[{...rows[0],config:'{}'}],()=>{throw Error('lost ACK');}]){
  const n=calls;after=fault;await assert.rejects(update(target.share),{status:503});assert.equal(calls,n+1);
 }
 const prior=await read(target.share);before=()=>set(prior.config.replace('9223372036854775807','9223372036854775806'),prior.history);
 const n=calls;await assert.rejects(update(target.share),{status:409});assert.equal(calls,n+1);assert.match((await read(target.share)).config,/9223372036854775806/);
 const old=await read(target.share);before=()=>native('UPDATE ytmr_ai_shares_v1 SET synced=synced+1 WHERE id='+mark,[target.share.id]);await assert.rejects(update(target.share),{status:409});assert.equal(BigInt((await read(target.share)).synced),BigInt(old.synced)+1n);
 const other=await read(unrelated.share);assert.equal(JSON.parse(other.config).allowOffline,true);
});
