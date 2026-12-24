'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {usage,project}=require('./cloud-usage');
const {monitor}=require('./cloud-monitor');
const {createOps}=require('./system-ops');
const {roomKey}=require('./calendar-neon');
const {storage}=require('./cloud-storage');

const HOUR=3600000;
const info={used:1,limit:100,forecast:1,status:'connected'};
const get=(result,key)=>result.metrics.find(m=>m.key===key);
const store=()=>({configured:true,meter:fn=>fn()});

test('provider metrics stay distinct from local estimates and missing data',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z'),calls=0;
  const stores={neon:{...store(),computeHours:()=>4},d1:store(),kv:store(),redis:store(),turso:store(),supabase:store()};
  const env={NEON_API_KEY:'secret',NEON_PROJECT_ID:'example',CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'secret'};
  const fetch=async(url,options)=>{
    calls++;
    assert.equal(options.redirect,'error');
    if(url.includes('console.neon.tech'))return {ok:true,json:async()=>({project:{id:'example',compute_time_seconds:7200}})};
    return {ok:false};
  };
  const u=usage(env,stores,()=>at,fetch);
  const estimate=get(u.describe('neon',info),'compute');
  assert.equal(estimate.source,'estimate');assert.equal(estimate.used,4);
  await u.refresh();
  const actual=get(u.describe('neon',info),'compute');
  assert.equal(actual.source,'provider');assert.equal(actual.used,2);
  assert.equal(u.describe('d1',info).diagnostic,'analytics_unavailable');
  assert.equal(get(u.describe('d1',info),'rows_read').used,null);
  assert.equal(u.describe('redis',info).diagnostic,'management_key_missing');
  assert.equal(get(u.describe('redis',info),'commands').used,null);
  assert.equal(calls,3);
  at+=HOUR;await u.refresh();
  assert.equal(calls,4,'denied analytics backs off without disabling other providers');
  assert.equal(JSON.stringify(u.describe('neon',info)).includes('secret'),false);
});

test('quota projection uses observed trend and defers optional work near a provider limit',()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');
  const forecast=project(50,100,[{at:at-HOUR,value:25}],at,'day');
  assert.equal(forecast.exhaustAt,at+2*HOUR);
  assert.equal(project(50,100,[{at:at-1000,value:25}],at,'day').forecast,undefined);
  let now=at;
  const stores={d1:store()};
  const u=usage({},stores,()=>now);
  u.record('d1','rows_written',90000,'provider');
  u.describe('d1',info);assert.equal(stores.d1.deferOptional,true);
  now+=7*HOUR;u.describe('d1',info);assert.equal(stores.d1.deferOptional,false);
});

test('alerts deduplicate failures and recoveries while preserving preference categories',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z');
  const seen=[];
  const m=monitor({env:{},crypt:null,stores:{},now:()=>at,notify:k=>seen.push(k),usage:{exportHistory:()=>({})}});
  const provider={...info,name:'d1',metrics:[]};
  m.inspect([{...provider,status:'authentication_failed'}]);
  m.inspect([{...provider,status:'authentication_failed'}]);
  m.backup('failed','');m.backup('failed','');
  assert.deepEqual(seen,['cloud_provider_down','cloud_backup_failed']);
  at+=60001;
  m.inspect([provider]);m.backup('verified','Supabase');
  assert.deepEqual(seen,['cloud_provider_down','cloud_backup_failed','cloud_provider_up','cloud_backup_verified']);
  assert.equal(m.view().backups.length,3);
  const ops=createOps(null,{now:()=>at});
  const token='owner-token',key=roomKey(token);
  await ops.setPreference(token,{cloud:{provider:false}});
  assert.equal(ops.cloudEnabled(key,'cloud_provider_down'),false);
  assert.equal(ops.cloudEnabled(key,'cloud_backup_failed'),true);
  await ops.setPreference(token,{cloud:{backup:false}});
  assert.equal(ops.cloudEnabled(key,'cloud_provider_down'),false);
  assert.equal(ops.cloudEnabled(key,'cloud_backup_failed'),false);
});

test('counter resets do not project from older high readings',()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');
  assert.deepEqual(project(10,100,[{at:at-3*HOUR,value:90},{at:at-HOUR,value:5}],at,'month'),
    {forecast:Math.round((10+5/HOUR*(Date.UTC(2026,3,1)-at))*100)/100,exhaustAt:at+18*HOUR});
  assert.deepEqual(project(10,100,[{at:at-HOUR,value:90}],at,'month'),{});
});

test('D1 size metadata is sampled without another request',()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');
  const stores=storage({CLOUDFLARE_ACCOUNT_ID:'1'.repeat(32),CLOUDFLARE_API_TOKEN:'x',CLOUDFLARE_D1_DATABASE_ID:'11111111-1111-1111-1111-111111111111'},null,()=>at);
  stores.d1.track({size_after:1230000,rows_read:7});
  const u=usage({},stores,()=>at);
  const measured=get(u.describe('d1',info),'storage');
  assert.equal(measured.used,1.23);
  assert.equal(measured.source,'measured');
  assert.equal(measured.at,at);
});

test('pending checks still trigger high quota warning and identify the provider',async()=>{
  const at=Date.parse('2026-03-02T12:00:00Z'),seen=[];
  const m=monitor({env:{},crypt:null,stores:{},now:()=>at,notify:(...v)=>seen.push(v),usage:{exportHistory:()=>({})}});
  m.inspect([{...info,name:'Cloudflare D1',status:'pending',metrics:[{used:90,limit:100,at,source:'provider'}]}]);
  m.inspect([{...info,name:'Cloudflare D1',status:'pending',metrics:[{used:90,limit:100,at,source:'provider'}]}]);
  assert.deepEqual(seen,[['cloud_quota_warning','Cloudflare D1']]);
  const alerts=[];
  const ops=createOps(null,{now:()=>at,onAlert:(key,event)=>alerts.push(event)});
  const token='owner-token',key=roomKey(token);
  ops.cloudAlert('cloud_quota_warning','Cloudflare D1');
  assert.equal(alerts[0].provider,'Cloudflare D1');
  assert.equal((await ops.list(token))[0].provider,'Cloudflare D1');
  await ops.setPreference(token,{cloud:{quota:false}});
  assert.equal(ops.cloudEnabled(key,alerts[0].kind),false);
  assert.deepEqual(await ops.list(token),[]);
});
