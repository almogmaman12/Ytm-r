'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createOps}=require('./system-ops');
const {exactOpsPreference}=require('./cloud-batch-ops');
const {roomKey}=require('./calendar-neon');
const {PGlite}=require('@electric-sql/pglite');
test('raw exact preference proof rejects inherited sparse array',()=>{
 const key=roomKey('room'),row={scope:key,data:'{"push":true}'};
 const rows=new Array(1);Object.setPrototypeOf(rows,Object.assign(Object.create(Array.prototype),{0:row}));
 assert.throws(()=>exactOpsPreference(rows,key,true),/unconfirmed/);
 assert.throws(()=>exactOpsPreference([{...row,scope:roomKey('other')}],key,true),/unconfirmed/);
 assert.equal(exactOpsPreference([row],key,true),row.data);
});
test('preference uncertainty suppresses only affected external notification grants until verified refresh',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const token='fixture-room',other='fixture-other',key=roomKey(token),otherKey=roomKey(other);
 let release,committed,gate,seen,lose=false,reads=0,writes=0;
 const actual=async(sql,params)=>(await db.query(sql,params)).rows;
 const query=async(sql,params)=>{
  const rows=await actual(sql,params);
  if(/^SELECT scope,data::text AS data FROM ytmr_ops_prefs_v1 WHERE/.test(sql))reads++;
  if(/^(INSERT INTO|UPDATE) ytmr_ops_prefs_v1/.test(sql)){
   writes++;
   if(lose){lose=false;committed();await gate;throw Error('lost ACK');}
  }
  return rows;
 };
 const service=createOps(query,{warn:()=>{}});await service.init();
 await service.setPreference(token,{push:true,documents:true,calendar:true});
 await service.setPreference(other,{push:true,documents:true,calendar:true});
 assert.equal(service.pushEnabled(key),true);assert.equal(service.categoryEnabled(key,'documents'),true);assert.equal(service.cloudDeliveryEnabled(key,'cloud_quota_warning'),true);
 lose=true;gate=new Promise(r=>release=r);seen=new Promise(r=>committed=r);
 const pending=service.setPreference(token,{push:false,documents:false,calendar:false,cloud:{provider:false,quota:false}});await seen;
 assert.equal(service.preference(token).push,true,'cached visibility remains unchanged until confirmed');
 assert.equal(service.pushEnabled(key),false);assert.equal(service.categoryEnabled(key,'documents'),false);assert.equal(service.categoryEnabled(key,'calendar'),false);
 assert.equal(service.cloudEnabled(key,'cloud_provider_down'),true,'historical alert visibility remains unchanged');
 assert.equal(service.cloudDeliveryEnabled(key,'cloud_provider_down'),false);assert.equal(service.cloudDeliveryEnabled(key,'paired'),true);
 assert.equal(service.cloudEnabled(key,'cloud_quota_warning'),true);assert.equal(service.cloudDeliveryEnabled(key,'cloud_quota_warning'),false);assert.equal(service.cloudDeliveryEnabled(otherKey,'cloud_quota_warning'),true);
 assert.equal(service.pushEnabled(otherKey),true);assert.equal(service.categoryEnabled(otherKey,'calendar'),true);assert.equal(service.cloudDeliveryEnabled(otherKey,'cloud_provider_down'),true);
 release();await assert.rejects(pending,/lost ACK/);
 assert.equal(service.pushEnabled(key),false);assert.equal(service.categoryEnabled(key,'calendar'),false);assert.equal(reads,0);assert.equal(writes,3);
 const refreshed=await service.setPreference(token,{readAt:Date.now()});assert.equal(refreshed.push,false);assert.equal(refreshed.calendar,false);assert.equal(reads,1);assert.equal(writes,4);
 assert.equal(service.categoryEnabled(key,'calendar'),false);assert.equal(service.cloudDeliveryEnabled(key,'cloud_provider_down'),false);assert.equal(service.cloudEnabled(key,'cloud_quota_warning'),false);assert.equal(service.cloudDeliveryEnabled(key,'cloud_quota_warning'),false);
 await service.setPreference(token,{push:true,calendar:true});assert.equal(service.pushEnabled(key),true);assert.equal(service.categoryEnabled(key,'calendar'),true);
 assert.equal(reads,1);assert.equal(writes,5);
});
test('bulk preference duplicate and incomplete response do not grant unverified scope notifications',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const token='duplicate',other='good',key=roomKey(token),otherKey=roomKey(other);
 const actual=async(sql,params)=>(await db.query(sql,params)).rows;
 const rows=[{scope:key,data:'{"push":true}'},{scope:key,data:'{"push":false}'},{scope:otherKey,data:'{"push":true}'}];rows.length=4;
 const query=async(sql,params)=>sql==='SELECT scope,data::text AS data FROM ytmr_ops_prefs_v1'?rows:actual(sql,params);
 const service=createOps(query,{warn:()=>{}});await service.init();
 assert.equal(service.pushEnabled(key),false);assert.equal(service.categoryEnabled(key,'documents'),false);
 assert.equal(service.pushEnabled(otherKey),true);assert.equal(service.categoryEnabled(otherKey,'documents'),true);
 assert.equal(service.categoryEnabled(roomKey('missing'),'documents'),false);
});
