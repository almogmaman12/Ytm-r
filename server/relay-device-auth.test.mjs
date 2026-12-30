import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import portable from './cloud-portable.js';
import registry from './cloud-operations.js';
import deviceStore from './neon-store.js';
import profiles from './device-profiles.js';
import resilience from './cloud-resilience.js';
import {createPortableHost} from './cloud-portable-host.mjs';
import relayDeviceAuth from './relay-device-auth.js';
const {pairedDeviceFromKey,pairedPermissionState}=relayDeviceAuth;
const {verifyGuestAuthority}=resilience;
const {profileOf}=profiles;
const secret='synthetic-device-key-abcdefghijkl',key='b'.repeat(64),token='synthetic-room-owner-abcdefghijk';
const dev={id:'a'.repeat(16),hash:createHash('sha256').update(secret).digest('hex'),token,name:'Fixture',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
const deviceKey=dev.id+'.'+secret;
test('paired key matching unchanged, identity and paused/profile comparisons fail closed',()=>{
 const guest={...dev},devices=new Map([[guest.id,guest]]);
 assert.equal(pairedDeviceFromKey(devices,deviceKey),guest);
 for(const bad of [guest.id+'.'+'x'.repeat(30),'fake',guest.id+'.'+secret+'x'])assert.equal(pairedDeviceFromKey(devices,bad),null);
 let row={...guest};const check=()=>pairedPermissionState(guest,row,d=>devices.get(d.id)===d,profileOf);
 assert.equal(check(),'verified');
 row.profile='dj';assert.equal(check(),'changed');
 row={...guest};guest.paused=true;row.paused=true;assert.equal(check(),'verified','admission pause notification remains caller responsibility');
 assert.equal(pairedPermissionState(guest,row,d=>devices.get(d.id)===d&&d.paused!==true,profileOf),'removed','command active check still rejects paused record');
 row={...guest};row.token+='x';assert.equal(check(),'removed');
 row={...guest};devices.set(guest.id,{...guest});assert.equal(check(),'removed');
});
test('actual named SQLite device store under portable host uses the same real admission and command permission seams',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const op of portable.migration(portable.schemaVersion,'d1'))db.exec(op.sql);
 const atomic=async batch=>{db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}};
 const ops=registry.operations('Cloudflare D1',atomic),store=deviceStore.createDeviceStore(()=>assert.fail('raw query'),ops,{schemaInitializer:async()=>true});
 await store.insert(dev);
 const loaded=await store.initExisting(),devices=new Map(loaded.map(d=>[d.id,d]));
 const gen=Object.freeze({});let matching=true,observer,sent=0,closed=0,works=0;
 const runtime={productionEligible:false,hostBootstrap:async()=>({generation:gen,snapshot:{devices:await store.initExisting(),calendar:[],subscriptions:[]}}),
   withHostScope:async(g,fn)=>{assert.equal(g,gen);if(!matching)throw Error('proof');const result=await fn({cloudDevices:store});if(!matching)throw Error('proof');return result;},
   matchesGeneration:g=>matching&&g===gen,onHostInvalidated:fn=>{observer=fn;return()=>{observer=null;}}};
 const host=createPortableHost({runtime,send:()=>{sent++;return true;},closeSocket:()=>{closed++;}});t.after(()=>host.close());
 assert.equal(await host.refresh(key),true);
 const guest=pairedDeviceFromKey(devices,deviceKey),socket={readyState:1};
 let admission=true;
 const ticket=await host.admit(socket,{authenticate:()=>pairedDeviceFromKey(devices,deviceKey)===guest,
  authorize:async s=>{
    if(admission){
      const current=await s.cloudDevices.lookup(guest.id);
      return socket.readyState===1&&pairedPermissionState(guest,current,d=>devices.get(d.id)===d,profileOf)==='verified'&&guest.paused!==true;
    }
    return (await verifyGuestAuthority(guest,{lookup:id=>s.cloudDevices.lookup(id),active:d=>devices.get(d.id)===d&&d.paused!==true,profile:profileOf,uncertain:()=>!matching}))==='verified';
  }});
 admission=false;
 assert.ok(ticket);assert.equal(await host.sendVerified(ticket,()=>++works),true);assert.equal(sent,1);
 await store.setAccess(dev.id,'calendar',true);
 assert.equal(await host.sendVerified(ticket,()=>++works),false);assert.equal(works,1);assert.equal(sent,1);assert.equal(closed,1);
 matching=false;observer?.(gen);assert.equal(host.status().status,'protected');
});
