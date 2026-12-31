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
  // Routed observations use only the already verified owning generation and
  // never issue an SQL probe, even when unavailable, missing or malformed.
  let observed={primary:'Supabase',ready:true,database:'verified',witness:'verified'},routedQueries=0,releaseCalls=0,reads=0;
  let releasePending=false,finishRelease;
  const routed=createServiceHealth(async()=>{routedQueries++;throw Error('Unexpected SQL');},{
    now:()=>time,routedStatus:()=>{reads++;if(observed===null)throw Error('Unavailable');return observed;},
    fetchImpl:async()=>{releaseCalls++;if(releasePending)await new Promise(r=>{finishRelease=r;});return {status:200};}
  });
  const [r1,r2]=await Promise.all([routed.probe(),routed.probe()]);
  assert.equal(releaseCalls,1);assert.equal(reads,2);assert.equal(routedQueries,0);
  assert.deepEqual(r1.database,{provider:'Supabase',status:'verified',latency:null,source:'authority'});
  assert.deepEqual(r2.database,r1.database);assert.deepEqual(r1.neon,{status:'verified',latency:null});
  observed={...observed,primary:'Turso'};time+=1;
  const r3=await routed.probe();assert.equal(r3.database.provider,'Turso');assert.equal(r3.checkedAt,time);
  assert.equal(r3.releaseCheckedAt,r1.releaseCheckedAt);assert.equal(releaseCalls,1);
  for(const patch of [{ready:false},{database:'uncertain'},{witness:'uncertain'},{primary:'invalid'}]){
    observed={primary:'Cloudflare D1',ready:true,database:'verified',witness:'verified',...patch};
    const r=await routed.probe();assert.equal(r.database.status,'unavailable');assert.equal(r.database.latency,null);
  }
  observed=null;assert.deepEqual((await routed.probe()).database,{provider:null,status:'unavailable',latency:null,source:'authority'});
  assert.equal(routedQueries,0);
  time+=61000;releasePending=true;observed={primary:'Neon',ready:true,database:'verified',witness:'verified'};
  const inFlight=routed.probe();observed={...observed,primary:'Supabase'};finishRelease();
  assert.equal((await inFlight).database.provider,'Supabase');assert.equal(releaseCalls,2);assert.equal(routedQueries,0);
  assert.throws(()=>createServiceHealth(null,{routedStatus:true}),/Invalid routed status callback/);
  // Exercise the actual phone status formatter without loading device data.
  const fs=require('node:fs'),vm=require('node:vm'),ui=fs.readFileSync(require('node:path').join(__dirname,'phone/js/system-center.js'),'utf8');
  const source=ui.slice(ui.indexOf('function databaseHealthView('),ui.indexOf('function relayHealthReceive('));
  const formatter=vm.runInNewContext(source+'\ndatabaseHealthView',{phoneT:s=>s});
  const shown=formatter({dbSource:'authority',dbProvider:'Supabase',db:'verified',latency:null});
  assert.equal(shown.title,'Database authority · Supabase');assert.equal(shown.value,'Authority verified');assert(shown.good);
  assert.match(shown.detail,/no database connection test/);
  const unverified=formatter({dbSource:'authority',dbProvider:'untrusted',db:'verified'});
  assert.equal(unverified.title,'Database authority');assert.equal(unverified.good,false);assert.equal(unverified.value,'Unverified');
  const old=formatter({db:'connected',latency:3});assert.equal(old.title,'Neon database');assert.equal(old.value,'Connected');assert.match(old.detail,/3 ms/);
  const queries=[];const store=createDeviceStore(async(sql,p)=>{queries.push([sql,p]);return [];});await store.setProfile('abc','viewer');assert.deepEqual(queries[0][1],['abc','viewer']);await assert.rejects(store.setProfile('abc','admin'));
  console.log('PASS: permission allowlists, persistence validation and cached service probes');
})().catch(e=>{console.error(e);process.exitCode=1;});
