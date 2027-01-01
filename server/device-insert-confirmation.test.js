'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {operations}=require('./cloud-operations'),{migration}=require('./cloud-portable');
const {createDeviceStore}=require('./neon-store');
const id='1'.repeat(16),token='synthetic_test_room_12345678';
const device={id,hash:'2'.repeat(64),token,created:1,lastSeen:2,name:'Old',profile:'viewer',paused:false,calendar:true};
for(const provider of ['Neon','Supabase','Cloudflare D1','Turso','raw Neon'])test(provider+' inserts exact device payload and accepts only private-field-free confirmation',async t=>{
 const pg=['Neon','Supabase','raw Neon'].includes(provider),db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 if(!pg)for(const {sql} of migration(undefined,provider==='Turso'?'turso':'d1'))db.exec(sql);
 const returned=[];
 const raw=async(sql,params=[])=>{assert(pg);const rows=(await db.query(sql,params)).rows;if(sql.startsWith('INSERT INTO ytmr_devices_v1 (id,data) VALUES'))returned.push(rows);return rows;};
 const execute=async batch=>{let out;if(pg)out=await db.transaction(async tx=>{const rows=[];for(const {sql,params} of batch)rows.push((await tx.query(sql,params)).rows);return rows;});
 else {db.exec('BEGIN IMMEDIATE');try{out=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
 if(batch.some(x=>x.sql.startsWith('INSERT INTO ytmr_devices_v1(id,data) VALUES')))returned.push(out[0]);return out;};
 const store=createDeviceStore(raw,provider==='raw Neon'?null:operations(provider,execute),{schemaInitializer:pg?null:async()=>{}});
 await store.init();assert.equal(await store.insert(device),true);assert.deepEqual(returned.map(rows=>rows.map(row=>({...row}))),[[{id,applied:'yes'}]]);
 assert.deepEqual(await store.lookup(id),device);
 await assert.rejects(store.insert({...device,calendar:false}));assert.deepEqual(await store.lookup(id),device);
 assert.equal(await store.remove(id,token),true);assert.deepEqual(await store.init([device]),[],'old file import cannot resurrect a revoked device');
});
test('raw/named zero, wrong identity/payload, sparse/inherited or ambiguous insert acknowledgment fails closed; no redispatch',async()=>{
 const row={id,applied:'yes'};
 const inherited=new Array(1);Object.setPrototypeOf(inherited,Object.assign(Object.create(Array.prototype),{0:row}));
 const batchInherited=new Array(1);Object.setPrototypeOf(batchInherited,Object.assign(Object.create(Array.prototype),{0:[row]}));
 for(const [rows,pass] of [[[],false],[[row],true],[[{...row,id:'3'.repeat(16)}],false],[[{...row,applied:'no'}],false],[[{...row,hash:'private'}],false],[[row,row],false],[new Array(1),false],[inherited,false],[{},false]]){
  for(const mode of ['raw','named']){
   let calls=0;const run=async()=>{calls++;return rows;};
   const store=mode==='raw'?createDeviceStore(run):createDeviceStore(null,operations('Neon',async()=>[await run()]));
   if(pass)assert.equal(await store.insert(device),true);else await assert.rejects(store.insert(device),/unconfirmed/);
   assert.equal(calls,1);
  }
 }
 for(const batch of [[[row],[]],new Array(1),batchInherited]){
  let calls=0;const store=createDeviceStore(null,operations('Neon',async()=>{calls++;return batch}));
  await assert.rejects(store.insert(device),/unconfirmed/);assert.equal(calls,1);
 }
 for(const mode of ['raw','named']){
  let calls=0;const fail=async()=>{calls++;throw Error('lost insert acknowledgment');};
  const store=mode==='raw'?createDeviceStore(fail):createDeviceStore(null,operations('Neon',fail));
  await assert.rejects(store.insert(device),/lost insert acknowledgment/);assert.equal(calls,1);
 }
});
test('actual pair claim branch consumes one-time code and issues key only after exact persisted insert and current authority',async()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 const start=source.indexOf('  if (info.pair) {',source.indexOf("wss.on('connection'"));const end=source.indexOf('  let viaDevice = null;',start);assert(start>=0&&end>start);
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const handler=new AsyncFunction('ws','info','pairCodes','noteBadCode','ip','ops','device','MAX_BAD_CODES','deviceList','pendingPairs','MAX_DEVICES_PER_ROOM','crypto','sha','cloudDevices','devices','saveDevices','activity','log','roomId','send','rooms','setTimeout','databaseRouter','console',source.slice(start,end));
 for(const outcome of [true,false,undefined,'throw','closed','authority','collision']){
  const devices=new Map(),pending=new Map(),pairCodes=new Map([['fixture-code',{token,exp:Date.now()+10000}]]),sent=[],records=[],closed=[],logs=[];
  let uncertainty=false,saved=0,activities=0,events=0;const ws={readyState:1,close(code,reason){closed.push([code,reason]);}};
  const cryptoFixture={randomBytes(n){return Buffer.alloc(n,n===8?1:7)}};
  const expectedId=cryptoFixture.randomBytes(8).toString('hex'),expectedSecret=cryptoFixture.randomBytes(24).toString('base64url');
  if(outcome==='collision')devices.set(expectedId,{...device,id:expectedId});
  const cloudDevices={insert:async record=>{records.push(record);assert.equal(pairCodes.size,0);assert.equal(pending.get(token),1);assert.equal(devices.has(record.id),false);
   if(outcome==='throw')throw Error('lost insert acknowledgment');
   if(outcome==='closed')ws.readyState=3;
   if(outcome==='authority')uncertainty=true;
   return outcome===true||outcome==='closed'||outcome==='authority'?true:outcome;}};
  await handler(ws,{pair:'fixture-code'},pairCodes,()=>({n:1}),'synthetic',{emit:()=>events++},'synthetic',5,()=>[],pending,8,cryptoFixture,
   s=>crypto.createHash('sha256').update(s).digest('hex'),cloudDevices,devices,()=>saved++,{record:()=>activities++},(...a)=>logs.push(a),()=>'',(_,m)=>sent.push(m),new Map(),()=>0,{uncertain:()=>uncertainty},{warn:(...a)=>logs.push(a),log:(...a)=>logs.push(a)});
  assert.equal(pairCodes.size,0);assert.equal(pending.size,0);assert.equal(records.length,outcome==='collision'?0:1);assert.equal(saved,outcome===true?1:0);assert.equal(activities,outcome===true?1:0);assert.equal(events,outcome===true?1:0);
  assert.equal(sent.length,outcome===true?1:0);assert.equal(devices.has(expectedId),outcome===true||outcome==='collision');
  if(outcome===true){assert.deepEqual(sent,[{type:'paired',device:expectedId+'.'+expectedSecret}]);assert.equal(devices.get(expectedId).hash,crypto.createHash('sha256').update(expectedSecret).digest('hex'));}
  else assert.equal(closed[0][0],1013);
  assert.doesNotMatch(JSON.stringify(logs),new RegExp(expectedSecret));
 }
});
