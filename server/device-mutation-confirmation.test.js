'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {operations}=require('./cloud-operations'),{migration}=require('./cloud-portable');
const {createDeviceStore}=require('./neon-store');
const id='1'.repeat(16),otherId='3'.repeat(16),token='synthetic_test_room_12345678',foreign='synthetic_other_room_12345678';
const device={id,hash:'2'.repeat(64),token,created:1,lastSeen:2,name:'Old',profile:'viewer',paused:false,calendar:false};
const other={...device,id:otherId,token:foreign};
const specs=[
 ['setAccess',[id,'calendar',true,token],{id,applied:'true'}],
 ['setProfile',[id,'full',token],{id,applied:'full'}],
 ['rename',[id,'New',7,token],{id,applied:'New',observed:'7'}]
];
for(const provider of ['Neon','Supabase','Cloudflare D1','Turso','raw Neon'])test(provider+' actual scoped permission/name updates require matching row and leave other room intact',async t=>{
 const pg=['Neon','Supabase','raw Neon'].includes(provider),db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 if(!pg)for(const {sql} of migration(undefined,provider==='Turso'?'turso':'d1'))db.exec(sql);
 const raw=async(sql,params=[])=>{assert(pg);return (await db.query(sql,params)).rows};
 const execute=async batch=>{if(pg)return db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
 db.exec('BEGIN IMMEDIATE');try{const out=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}};
 const portable=provider!=='raw Neon',store=createDeviceStore(raw,portable?operations(provider,execute):null,{schemaInitializer:pg?null:async()=>{}});
 await store.init();await store.insert(device);await store.insert(other);
 assert.equal(await store.setAccess(id,'calendar',true,foreign),false);
 assert.equal(await store.setProfile(id,'full',foreign),false);
 assert.equal(await store.rename(id,'Wrong',7,foreign),false);
 assert.deepEqual(await store.lookup(id),device);
 for(const [method,args] of specs)assert.equal(await store[method](...args),true);
 assert.deepEqual(await store.lookup(id),{...device,calendar:true,profile:'full',name:'New',lastSeen:7});
 assert.deepEqual(await store.lookup(otherId),other);
 await store.remove(id);
 for(const [method,args] of specs)assert.equal(await store[method](...args),false);
 assert.equal(await store.lookup(id),null);
});
test('raw and named malformed acknowledgments, wrong result identity/value and ambiguous failure cannot confirm or retry',async()=>{
 for(const [method,args,row] of specs){
  const inheritedRow=new Array(1);Object.setPrototypeOf(inheritedRow,Object.assign(Object.create(Array.prototype),{0:row}));
  const inheritedBatch=new Array(1);Object.setPrototypeOf(inheritedBatch,Object.assign(Object.create(Array.prototype),{0:[row]}));
  for(const [payload,pass] of [[[],false],[[row],true],[[{...row,id:otherId}],null],[[{...row,applied:'wrong'}],null],[[row,row],null],[new Array(1),null],[inheritedRow,null],[[{...row,private:'secret'}],null],[{},null]]){
   for(const mode of ['raw','named']){
    let calls=0;const send=async()=>{calls++;return payload;};
    const store=mode==='raw'?createDeviceStore(send):createDeviceStore(null,operations('Neon',async()=>[await send()]));
    if(pass===null)await assert.rejects(store[method](...args),/unconfirmed/);
    else assert.equal(await store[method](...args),pass);
    assert.equal(calls,1);
   }
  }
  for(const batch of [[[row],[]],new Array(1),inheritedBatch]){
   let calls=0;const store=createDeviceStore(null,operations('Neon',async()=>{calls++;return batch}));
   await assert.rejects(store[method](...args),/unconfirmed/);assert.equal(calls,1);
  }
  for(const mode of ['raw','named']){
   let calls=0;const fail=async()=>{calls++;throw Error('lost ACK')};
   const store=mode==='raw'?createDeviceStore(fail):createDeviceStore(null,operations('Neon',fail));
   await assert.rejects(store[method](...args),/lost ACK/);assert.equal(calls,1);
   await assert.rejects(store[method](...args.slice(0,-1),''),/Invalid device scope/);assert.equal(calls,1);
  }
 }
});
test('actual relay permission command branches never grant or broadcast on false/unconfirmed; owner/guest/room gate preserved',async()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 const start=source.indexOf("        if (viaDevice) return;                     // paired phones cannot manage other phones");
 const end=source.indexOf("        if (msg.cmd === 'device_revoke')",start);
 assert(start>=0&&end>start);
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const handler=new AsyncFunction('msg','viaDevice','calendarOwner','calendarSecure','devices','token','profiles','deviceAccessPending','devicePermissionUnconfirmed','quarantineDevicePermission','cloudDevices','send','ws','saveDevices','activity','room','ops','pauseSocket','mayReadCalendar','calendarFor','log','rid','notifyDeviceOwners','deviceList',source.slice(start,end));
 for(const mode of ['profile','access'])for(const outcome of [false,undefined,true,'throw'])for(const role of ['owner','guest','other']){
  const d={...device},devices=new Map([[id,d]]),sent=[],notifications=[],writes=[],pending=new Set(),quarantine=new Map();
  const apply=async(...args)=>{writes.push(args);assert(pending.has(id));if(outcome==='throw')throw Error('lost');return outcome};
  const phone={dev:d},room={phones:[phone]},send=(p,m)=>{if(p===phone)assert(!pending.has(id));sent.push([p,m]);},quarantined=[];
  await handler({cmd:'device_'+mode,value:mode==='profile'?id+':full':id+':calendar:1'},role==='guest'?d:null,()=>true,()=>true,devices,
   role==='other'?foreign:token,['full','dj','viewer'],pending,quarantine,(r,dev)=>quarantined.push(dev),{setProfile:apply,setAccess:apply},send,{},()=>notifications.push('saved'),{record:()=>notifications.push('activity')},room,{emit:()=>notifications.push('ops')},()=>notifications.push('paused'),()=>true,()=>({}),()=>{},'fixture',()=>notifications.push('owner'),()=>[]);
  const expected=role==='owner'&&outcome===true;
  assert.equal(d.profile,expected&&mode==='profile'?'full':'viewer');assert.equal(d.calendar,expected&&mode==='access');
  assert.equal(notifications.length>0,expected);assert.equal(sent.some(([p])=>p===phone),expected);assert.equal(writes.length,role==='owner'?1:0);
  assert.equal(quarantined.length,role==='owner'&&outcome!==true?1:0);
  if(writes.length)assert.equal(writes[0].at(-1),token);assert.equal(pending.has(id),false);
 }
});
test('actual quarantine detaches only affected paired socket before close; cached calendar permission denied until exact fresh authoritative rejoin',()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 const start=source.indexOf('function deviceActive(d)');const end=source.indexOf('// Explicit pause notification',start);
 const readStart=source.indexOf('function mayReadCalendar(d)');const readEnd=source.indexOf('function notifyDeviceOwners',readStart);
 assert(start>=0&&end>start&&readStart>=0&&readEnd>readStart);
 const d={...device,calendar:true},otherDevice={...other,calendar:true},devices=new Map([[id,d],[otherId,otherDevice]]);
 const quarantine=new Map(),pending=new Set(),events=[];
 let room;
 const target={dev:d,close(code,reason){assert(!room.phones.has(target));events.push([code,reason]);}};
 const sibling={dev:otherDevice,close(){assert.fail('unrelated paired phone closed')}},ownerPhone={dev:null,close(){assert.fail('owner closed')}};
 room={phones:new Set([target,sibling,ownerPhone])};
 const build=new Function('devices','devicePermissionUnconfirmed','deviceAccessPending','profiles','calendarSecure','send','calendarFor',
  source.slice(start,end)+source.slice(readStart,readEnd)+'return {deviceActive,quarantineDevicePermission,refreshQuarantinedDevice,mayReadCalendar,sendCalendar};');
 const api=build(devices,quarantine,pending,['full','dj','viewer'],()=>true,(p,m)=>events.push(p),()=>({}));
 assert.equal(api.mayReadCalendar(d),true);
 pending.add(id);assert.equal(api.deviceActive(d),false);assert.equal(api.mayReadCalendar(d),false);
 api.sendCalendar(room,token);assert.deepEqual(events,[sibling,ownerPhone]);events.length=0;pending.delete(id);assert.equal(api.mayReadCalendar(d),true);
 api.quarantineDevicePermission(room,d);
 assert.equal(api.deviceActive(d),false);assert.equal(api.mayReadCalendar(d),false);
 assert.deepEqual(events,[[1013,'authorization unavailable']]);
 assert.deepEqual([...room.phones],[sibling,ownerPhone]);events.length=0;
 api.sendCalendar(room,token);assert.deepEqual(events,[sibling,ownerPhone]);
 const oldMark=quarantine.get(id);
 api.quarantineDevicePermission(room,d);const mark=quarantine.get(id);assert.notEqual(mark,oldMark);
 assert.equal(api.refreshQuarantinedDevice(d,{...d,calendar:false},oldMark),false);
 assert.equal(api.refreshQuarantinedDevice(d,null,mark),false);
 assert.equal(api.refreshQuarantinedDevice(d,{...d,token:foreign},mark),false);
 assert.equal(api.refreshQuarantinedDevice(d,{...d,calendar:'true'},mark),false);
 assert.equal(api.refreshQuarantinedDevice(d,{...d,profile:'unknown'},mark),false);
 for(const field of ['paused','calendar','profile']){const incomplete={...d};delete incomplete[field];assert.equal(api.refreshQuarantinedDevice(d,incomplete,mark),false);}
 pending.add(id);assert.equal(api.refreshQuarantinedDevice(d,{...d,calendar:false},mark),false);pending.delete(id);
 assert.equal(api.mayReadCalendar(d),false);
 assert.equal(api.refreshQuarantinedDevice(d,{...d,calendar:false,profile:'viewer'},mark),true);
 assert.equal(api.deviceActive(d),true);assert.equal(api.mayReadCalendar(d),false);assert.equal(quarantine.has(id),false);
 api.quarantineDevicePermission(room,d);assert.equal(api.refreshQuarantinedDevice(d,{...d,calendar:true},quarantine.get(id)),true);
 assert.equal(api.mayReadCalendar(d),true);
 assert.match(source,/databaseRouter\|\|quarantineMark/);assert.match(source,/devicePermissionUnconfirmed.get\(viaDevice.id\)!==quarantineMark/);
});
test('actual send guard temporarily suppresses all affected outbound frames, not siblings or owners',()=>{
 const source=fs.readFileSync(__dirname+'/server.js','utf8'),start=source.indexOf('function send(ws, obj) {'),end=source.indexOf('\n}',start)+2;
 assert(start>=0&&end>start);
 const pending=new Set([id]),quarantine=new Map(),seen=[];
 const send=new Function('deviceAccessPending','devicePermissionUnconfirmed','databaseRouter',source.slice(start,end)+';return send;')(pending,quarantine,null);
 const target={dev:device,readyState:1,send:()=>seen.push('target')},sibling={dev:other,readyState:1,send:()=>seen.push('sibling')},owner={readyState:1,send:()=>seen.push('owner')};
 assert.equal(send(target,{type:'state'}),false);send(sibling,{});send(owner,{});assert.deepEqual(seen,['sibling','owner']);
 pending.delete(id);quarantine.set(id,Symbol());assert.equal(send(target,{type:'calendar'}),false);
 quarantine.delete(id);assert.equal(send(target,{}),true);assert.deepEqual(seen,['sibling','owner','target']);
});
