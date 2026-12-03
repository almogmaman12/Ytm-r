'use strict';
const assert=require('node:assert/strict');
const {profileOf,profileAllows}=require('./device-profiles');
const {createServiceHealth}=require('./service-health');
const {createDeviceStore}=require('./neon-store');
(async()=>{
  assert.equal(profileOf({}),'full');assert.equal(profileOf({profile:'invalid'}),'viewer');
  for(const cmd of ['next','volume','save_playlist','queue_clear','open_music','native_action','device_profile'])assert(!profileAllows({profile:'viewer'},cmd));
  for(const cmd of ['next','volume','queue_end','calendar_get'])assert(profileAllows({profile:'dj'},cmd));
  for(const cmd of ['save_playlist','add_to_playlist','like','block_current','activate_sound','native_action'])assert(!profileAllows({profile:'dj'},cmd));
  let time=100000,calls=0,dbCalls=0;
  const svc=createServiceHealth(async sql=>{assert.equal(sql,'SELECT 1 AS ok');dbCalls++;return [];},{now:()=>time,fetchImpl:async(url,opts)=>{assert.equal(url,'https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension-release.json');assert.equal(opts.redirect,'manual');calls++;return {status:302};}});
  const [a,b]=await Promise.all([svc.probe(),svc.probe()]);assert.equal(a,b);assert.equal(a.neon.status,'connected');assert.equal(a.release.status,'reachable');assert.equal(calls,1);assert.equal(dbCalls,1);
  time+=61000;await svc.probe();assert.equal(calls,2);
  const bad=await createServiceHealth(null,{fetchImpl:async()=>{throw Error('offline')}}).probe();assert.equal(bad.neon.status,'not_configured');assert.equal(bad.release.status,'unavailable');
  const queries=[];const store=createDeviceStore(async(sql,p)=>{queries.push([sql,p]);return [];});await store.setProfile('abc','viewer');assert.deepEqual(queries[0][1],['abc','viewer']);await assert.rejects(store.setProfile('abc','admin'));
  console.log('PASS: permission allowlists, persistence validation and cached service probes');
})().catch(e=>{console.error(e);process.exitCode=1;});
