'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {operations}=require('./cloud-operations'),{migration}=require('./cloud-portable');
const {createDeviceStore}=require('./neon-store');
const id='1'.repeat(16),otherId='3'.repeat(16),token='synthetic_test_room_12345678',foreign='synthetic_other_room_12345678';
const device={id,hash:'2'.repeat(64),token,created:1,lastSeen:2,name:'Old',profile:'viewer',paused:false,calendar:true};
const other={...device,id:otherId,token:foreign};
for(const provider of ['Neon','Supabase','Cloudflare D1','Turso','raw Neon'])test(provider+' scoped removal returns confirmed absence without touching another room',async t=>{
 const pg=['Neon','Supabase','raw Neon'].includes(provider),db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 if(!pg)for(const {sql} of migration(undefined,provider==='Turso'?'turso':'d1'))db.exec(sql);
 const raw=async(sql,params=[])=>{assert(pg);return (await db.query(sql,params)).rows};
 const execute=async batch=>{if(pg)return db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
 db.exec('BEGIN IMMEDIATE');try{const out=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}};
 const store=createDeviceStore(raw,provider==='raw Neon'?null:operations(provider,execute),{schemaInitializer:pg?null:async()=>{}});
 await store.init();await store.insert(device);await store.insert(other);
 assert.equal(await store.remove(id,foreign),true);assert.deepEqual(await store.lookup(id),device);
 assert.equal(await store.remove(id,token),true);assert.equal(await store.lookup(id),null);
 assert.equal(await store.remove(id,token),true);assert.deepEqual(await store.lookup(otherId),other);
 assert.deepEqual(await createDeviceStore(raw,provider==='raw Neon'?null:operations(provider,execute),{schemaInitializer:pg?null:async()=>{}}).init([device]),[other],'revoked device cannot resurrect from old file');
});
test('malformed sparse inherited or ambiguous removal acknowledgment cannot confirm; no read or retry',async()=>{
 const inherited=new Array(1);Object.setPrototypeOf(inherited,Object.assign(Object.create(Array.prototype),{0:{id}}));
 const batchInherited=new Array(1);Object.setPrototypeOf(batchInherited,Object.assign(Object.create(Array.prototype),{0:[{id}]}));
 for(const [rows,pass] of [[[],true],[[{id}],true],[[{id:otherId}],false],[[{id,other:'private'}],false],[[{id},{id}],false],[new Array(1),false],[inherited,false],[{},false]]){
  for(const mode of ['raw','named']){
   let calls=0;const run=async()=>{calls++;return rows;};
   const store=mode==='raw'?createDeviceStore(run):createDeviceStore(null,operations('Neon',async()=>[await run()]));
   if(pass)assert.equal(await store.remove(id,token),true);
   else await assert.rejects(store.remove(id,token),/unconfirmed/);
   assert.equal(calls,1);
  }
 }
 for(const batch of [[[{id}],[]],new Array(1),batchInherited]){
  let calls=0;const store=createDeviceStore(null,operations('Neon',async()=>{calls++;return batch}));
  await assert.rejects(store.remove(id,token),/unconfirmed/);assert.equal(calls,1);
 }
 for(const mode of ['raw','named']){
  let calls=0;const fail=async()=>{calls++;throw Error('lost delete acknowledgment');};
  const store=mode==='raw'?createDeviceStore(fail):createDeviceStore(null,operations('Neon',fail));
  await assert.rejects(store.remove(id,token),/lost delete acknowledgment/);assert.equal(calls,1);
  await assert.rejects(store.remove(id,''),/Invalid device scope/);assert.equal(calls,1);
 }
});
test('actual removal helper holds permission lock, suppresses stale outbound and quarantines target only on ambiguous result',async()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 const start=source.indexOf('function deviceActive(d)');const end=source.indexOf('// Explicit pause notification',start);
 const sendStart=source.indexOf('function send(ws, obj)');const sendEnd=source.indexOf('const passwordVaultRouter',sendStart);
 assert(start>=0&&end>start&&sendStart>=0&&sendEnd>sendStart);
 const make=new Function('devices','devicePermissionUnconfirmed','deviceAccessPending','profiles','cloudDevices','saveDevices','databaseRouter',
  source.slice(start,end)+source.slice(sendStart,sendEnd)+'return {deviceActive,quarantineDevicePermission,removePairedDevice,send};');
 for(const outcome of [true,false,undefined,'throw']){
  const d={...device},otherDevice={...other},devices=new Map([[id,d],[otherId,otherDevice]]);
  const quarantine=new Map(),pending=new Set(),events=[];let release,calls=0,saved=0,room;
  const gate=new Promise(resolve=>release=resolve);
  const target={dev:d,readyState:1,send(){events.push('target send');},close(code){assert(!room.phones.has(target));events.push(code);}};
  const sibling={dev:otherDevice,readyState:1,send(){events.push('sibling send')},close(){assert.fail('unrelated closed')}};
  const ownerPhone={dev:null,readyState:1,send(){events.push('owner send')},close(){assert.fail('owner closed')}};
  room={phones:new Set([target,sibling,ownerPhone])};
  const api=make(devices,quarantine,pending,['full','dj','viewer'],{remove:async(...args)=>{calls++;assert.deepEqual(args,[id,token]);await gate;if(outcome==='throw')throw Error('lost');return outcome;}},()=>saved++,null);
  assert.equal(await api.removePairedDevice(room,d,foreign),'unconfirmed');assert.equal(calls,0);
  const first=api.removePairedDevice(room,d,token);assert(pending.has(id));assert.equal(api.deviceActive(d),false);
  assert.equal(api.send(target,{type:'calendar'}),false);assert.equal(api.send(sibling,{type:'calendar'}),true);assert.equal(api.send(ownerPhone,{}),true);
  assert.equal(await api.removePairedDevice(room,d,token),'busy');assert.equal(calls,1);
  release();assert.equal(await first,outcome===true?'confirmed':'unconfirmed');assert.equal(calls,1);assert.equal(pending.has(id),false);
  assert.deepEqual([...room.phones],[sibling,ownerPhone]);assert.deepEqual(events,['sibling send','owner send',outcome===true?4005:1013]);
  assert.equal(devices.has(id),outcome!==true);assert.equal(saved,outcome===true?1:0);assert.equal(quarantine.has(id),outcome!==true);assert.equal(api.deviceActive(d),false);
 }
});
test('actual owner revoke and guest leave command only acknowledge confirmed outcome; foreign and guest removal forbidden',async()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 const start=source.indexOf("        if (msg.cmd === 'device_leave')");const end=source.indexOf('        // pair_start',start);assert(start>=0&&end>start);
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const handler=new AsyncFunction('msg','viaDevice','token','devices','removePairedDevice','room','activity','log','rid','who','send','ws','ops','deviceList',source.slice(start,end));
 for(const mode of ['device_leave','device_revoke'])for(const outcome of ['confirmed','unconfirmed','busy'])for(const role of ['owner','guest','foreign']){
  const d={...device},devices=new Map([[id,d]]),sent=[],activities=[],calls=[];
  const remove=async(room,dev,scope)=>{calls.push([dev,scope]);return outcome};
  await handler({cmd:mode,value:id},role==='guest'?d:null,role==='foreign'?foreign:token,devices,remove,{}, {record:(...args)=>activities.push(args)},()=>{},'fixture','fixture',(_,m)=>sent.push(m),{}, {emit:()=>{}},()=>[]);
  const admitted=mode==='device_leave'?role==='guest':role==='owner';
  assert.equal(calls.length,admitted?1:0);assert.equal(activities.length,admitted&&outcome==='confirmed'?1:0);
  if(admitted){assert.deepEqual(calls[0],[d,token]);if(outcome!=='confirmed')assert.equal(sent.some(m=>m.type==='devices'),false);}
 }
});
