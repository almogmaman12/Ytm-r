'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAiShares}=require('./ai-shares'),{createAppOps,confirmShareHeartbeatResult,confirmShareHeartbeatSource,confirmShareFailureResult}=require('./cloud-app-ops'),{migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),version='d'.repeat(32),synced='123';
const inherited=value=>{const a=Array(1);Object.setPrototypeOf(a,Object.assign(Object.create(Array.prototype),{0:value}));return a;};
test('compact sync and failure proofs reject malformed and inherited rowsets',async()=>{
 const base={id,room,slot:'0',config_version:version},beat={...base,synced,streak:'0',latest_revision:'1',latest_checksum:'a'.repeat(64)},source={...base,history_count:'1'},failed={...base,streak:'3'};
 for(const [valid,check] of [[beat,rows=>confirmShareHeartbeatResult(rows,room,id,version,synced)],[source,rows=>confirmShareHeartbeatSource(rows,room,id,version)],[failed,rows=>confirmShareFailureResult(rows,room,id,version)]]){
  assert.equal(check([]),null);
  for(const bad of [undefined,null,{},Array(1),inherited(valid),[Object.create(valid)],[valid,valid],[{...valid,id:'e'.repeat(32)}],[{...valid,room:foreign}],[{...valid,slot:null}],[{...valid,config_version:'e'.repeat(32)}],[{...valid,history:'[]'}]])assert.throws(()=>check(bad),/unconfirmed/);
 }
 assert.equal(confirmShareHeartbeatResult([beat],room,id,version,synced),beat);assert.equal(confirmShareHeartbeatSource([source],room,id,version),source);assert.equal(confirmShareFailureResult([failed],room,id,version),3);
 for(const bad of [undefined,[],Array(1),inherited([beat]),[[beat],[]],[inherited(beat)]]){let calls=0;const ops=createAppOps('postgres',async()=>{calls++;return bad;});await assert.rejects(ops.heartbeatShare(room,id,version,synced),/unconfirmed/);assert.equal(calls,1);}
});
for(const mode of ['legacy','postgres','d1','turso'])test('actual '+mode+' compact heartbeat and failure proof; unknown result never replays',async t=>{
 const sqlite=mode==='d1'||mode==='turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,mode))db.exec(sql);
 const textRows=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
 const native=async(sql,params=[])=>textRows(sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows);
 let after=null,heartbeatCalls=0,failureCalls=0,sourceCalls=0,time=1800000000000,proofBytes=0;
 const heartbeat=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET synced='),failure=sql=>sql.startsWith('UPDATE ytmr_ai_shares_v1 SET failures=');
 async function raw(sql,params){const hb=heartbeat(sql),fail=failure(sql);if(hb)heartbeatCalls++;if(fail)failureCalls++;if(sql.includes('AS history_count'))sourceCalls++;const rows=await native(sql,params);if(hb&&rows.length)proofBytes=Buffer.byteLength(JSON.stringify(rows));if((hb||fail)&&after){const f=after;after=null;return f(rows);}return rows;}
 const operations=mode==='legacy'?null:createAppOps(mode,async batch=>{const out=[];for(const {sql,params} of batch)out.push(await raw(sql,params));return out;});
 const api=createAiShares(raw,{operations,now:()=>time,isOnline:()=>true,...(sqlite?{schemaInitializer:async()=>{}}:{})});await api.init();
 const {share}=await api.manage(room,{action:'create',source:id,mode:'document',allowOffline:true,retainRevisions:8,consent:true});
 const cmd=action=>({action,id,configVersion:share.configVersion});
 await assert.rejects(api.sync(room,cmd('unchanged')),{status:409});assert.equal(sourceCalls,1);
 for(let n=0;n<8;n++)await api.sync(room,{...cmd('publish'),paragraphs:[('synthetic '.repeat(1000))+n]});
 assert.equal((await api.sync(room,cmd('unchanged'))).revision,8);assert(proofBytes<512,'only compact proof returned');
 const cached=heartbeatCalls;assert.equal((await api.sync(room,cmd('unchanged'))).revision,8);assert.equal(heartbeatCalls,cached);
 for(const change of [r=>({...r,room:foreign}),r=>({...r,synced:'1'}),r=>({...r,latest_checksum:'bad'}),r=>({...r,latest_revision:'9007199254740992'})]){
  time+=1800001;after=rows=>[change(rows[0])];const n=heartbeatCalls,reads=sourceCalls;
  await assert.rejects(api.sync(room,cmd('unchanged')),/unconfirmed/);assert.equal(heartbeatCalls,n+1);assert.equal(sourceCalls,reads);
 }
 time+=1800001;after=()=>{throw Error('lost ACK');};const n=heartbeatCalls;await assert.rejects(api.sync(room,cmd('unchanged')),/lost ACK/);assert.equal(heartbeatCalls,n+1);
 assert.equal((await api.sync(room,cmd('failure'))).failed,true);
 for(const bad of [rows=>[{...rows[0],room:foreign}],rows=>inherited(rows[0]),()=>{throw Error('lost ACK');}]){
  after=bad;const n=failureCalls;await assert.rejects(api.sync(room,cmd('failure')),{status:503});assert.equal(failureCalls,n+1);
 }
 await assert.rejects(api.sync(foreign,cmd('failure')),{status:404});
});
