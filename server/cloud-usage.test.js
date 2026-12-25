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
  u.record('d1','rows_written',90000,'provider',now,{scope:'account'});
  u.describe('d1',info);assert.equal(stores.d1.deferOptional,true);
  now+=7*HOUR;u.describe('d1',info);assert.equal(stores.d1.deferOptional,true,'stale daily pressure must not release emergency reserve');
  now+=5*HOUR;u.describe('d1',info);assert.equal(stores.d1.deferOptional,false,'a new UTC allowance period can clear prior daily pressure');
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

test('management monitoring discovers the configured Redis database and accepts group-scoped Turso usage',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z');
  const calls=[];
  const env={UPSTASH_REDIS_REST_URL:'https://correct.upstash.io',UPSTASH_API_KEY:'redis-secret',UPSTASH_EMAIL:'test@example.invalid',
    TURSO_DATABASE_URL:'libsql://music-org.turso.io',TURSO_ORG_SLUG:'org',TURSO_API_TOKEN:'turso-secret'};
  const stores={redis:store(),turso:store()};
  const fetch=async(url,options)=>{
    calls.push(url);assert.equal(options.redirect,'error');
    if(url.endsWith('/redis/databases'))return {ok:true,json:async()=>[
      {endpoint:'wrong',database_id:'wrong-id'},{endpoint:'correct',database_id:'target-id'}]};
    if(url.includes('/redis/stats/target-id?'))return {ok:true,json:async()=>({total_monthly_requests:1234,daily_net_commands:20,current_storage:2500000})};
    if(url.endsWith('/organizations/org/usage'))return {ok:false,status:403};
    if(url.includes('/databases/music/usage?'))return {ok:true,json:async()=>({database:{total:{rows_read:321,rows_written:12,storage_bytes:4200000}}})};
    assert.fail('Unexpected management URL');
  };
  const u=usage(env,stores,()=>at,fetch);
  await u.refresh();
  const redis=u.describe('redis',info),turso=u.describe('turso',info);
  assert.equal(get(redis,'commands').used,1234);
  assert.equal(get(redis,'commands').scope,'database');
  assert.equal(get(redis,'daily_commands').used,20);
  assert.equal(get(redis,'storage').used,2.5);
  assert.equal(turso.diagnostic,'partial');
  assert.equal(get(turso,'rows_read').used,321);
  assert.equal(get(turso,'rows_read').scope,'database');
  assert.equal(get(turso,'storage').used,4.2);
  assert(!JSON.stringify({redis,turso}).includes('secret'));
  assert(!calls.some(url=>url.includes('wrong-id')));
  at+=HOUR;await u.refresh();
  assert.equal(calls.filter(url=>url.endsWith('/redis/databases')).length,1,'database identity is cached');
  assert.equal(calls.filter(url=>url.endsWith('/organizations/org/usage')).length,1,'denied organization lookup backs off');
});

test('Cloudflare samples distinguish account operation counts and namespace storage',async()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'private-token',CLOUDFLARE_KV_NAMESPACE_ID:'b'.repeat(32)};
  const u=usage(env,{kv:store(),d1:store()},()=>at,async(url,options)=>{
    assert.equal(url,'https://api.cloudflare.com/client/v4/graphql');
    const q=JSON.parse(options.body).query;
    const account=q.includes('d1AnalyticsAdaptiveGroups')?
      {d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:135,rowsWritten:23}}]}:
      {kvOperationsAdaptiveGroups:[{dimensions:{actionType:'read'},sum:{requests:64}},{dimensions:{actionType:'write'},sum:{requests:3}}],kvStorageAdaptiveGroups:[{max:{byteCount:6000000}}]};
    return {ok:true,json:async()=>({data:{viewer:{accounts:[account]}}})};
  });
  await u.refresh();
  const d1=u.describe('d1',info),kv=u.describe('kv',info);
  assert.equal(get(d1,'rows_read').used,135);assert.equal(get(d1,'rows_read').scope,'account');
  assert.equal(get(kv,'reads').used,64);assert.equal(get(kv,'reads').scope,'account');
  assert.equal(get(kv,'peak_storage').used,6);assert.equal(get(kv,'peak_storage').scope,'database');
  assert.equal(get(kv,'writes').resetAt,Date.UTC(2026,2,3));
  assert(!JSON.stringify({d1,kv}).includes('private-token'));
});

test('Neon pressure requires current verified project telemetry and a matching compute endpoint',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z'),failed=false;
  const env={DATABASE_URL:'postgresql://user:password@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'neon-secret',NEON_PROJECT_ID:'project-one'};
  const neon={...store(),computeHours:()=>4};
  const u=usage(env,{neon},()=>at,async url=>{
    if(url.endsWith('/endpoints'))return {ok:true,json:async()=>({endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]})};
    if(failed)return {ok:false,status:403};
    return {ok:true,json:async()=>({project:{id:'project-one',compute_time_seconds:96*3600,
      consumption_period_start:'2026-03-01T00:00:00Z',consumption_period_end:'2026-04-01T00:00:00Z',data_transfer_bytes:5000000,settings:{quota:{data_transfer_bytes:5000000000}}}})};
  });
  await u.refresh();
  assert.equal(neon.providerPressure(),'critical');
  assert.equal(u.describe('neon',info).computeState,'idle');
  assert.equal(neon.providerPressure(at),'unknown','a prior sample cannot release a quota hold');
  assert.equal(get(u.describe('neon',info),'compute').resetAt,Date.UTC(2026,3,1));
  assert.equal(get(u.describe('neon',info),'transfer').limit,5000);
  assert.equal(get(u.describe('neon',info),'transfer').limitSource,'provider');
  failed=true;at+=HOUR/4;await u.refresh();
  assert.equal(neon.providerPressure(),'unknown','failed refresh cannot authorize routing');
  assert(!JSON.stringify(u.describe('neon',info)).includes('neon-secret'));
});

test('rate limits honor Retry-After and missing credentials never initiate management calls',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z'),calls=0;
  const u=usage({UPSTASH_REDIS_REST_URL:'https://test.upstash.io',UPSTASH_EMAIL:'a@example.invalid',UPSTASH_API_KEY:'secret'},
    {redis:store()},()=>at,async()=>{calls++;return {ok:false,status:429,headers:{get:()=>String(4*3600)}};});
  await u.refresh();assert.equal(u.describe('redis',info).diagnostic,'rate_limited');
  at+=3*HOUR;await u.refresh();assert.equal(calls,1);
  at+=HOUR;await u.refresh();assert.equal(calls,2);
  let missingCalls=0;
  const absent=usage({}, {neon:store(),redis:store(),turso:store()},()=>at,async()=>{missingCalls++;throw Error();});
  await absent.refresh();assert.equal(missingCalls,0);
  assert.equal(absent.describe('redis',info).diagnostic,'management_key_missing');
});


test('non-Neon quota signals reject missing or stale account scope and preserve emergency reserve',()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');let clock=at;
  const d1={...store(),bytes:490000000,sizeAt:at};
  const supabase={...store(),bytes:410000000,sizeAt:at};
  const turso=store();
  const u=usage({}, {d1,supabase,turso},()=>clock);
  assert.equal(d1.providerPressure(),'critical','per database limit is independently meaningful');
  assert.equal(supabase.providerPressure(),'watch');
  const report=u.describe('d1',info);
  assert.equal(get(report,'storage').limitScope,'database');
  assert.equal(get(report,'account_storage').limitScope,'account');
  assert.equal(get(report,'account_storage').used,null);
  assert.equal(get(report,'account_storage').limit,5000);
  u.record('turso','rows_written',9900000,'provider',clock,{scope:'database'});
  assert.equal(turso.providerPressure(),'unknown','database-only samples do not establish account quota');
  u.record('turso','rows_written',9900000,'provider',clock,{scope:'account'});
  assert.equal(turso.providerPressure(),'critical');
  assert.equal(turso.providerPressure(clock),'unknown','same timestamp cannot release quota hold');
  clock+=3*HOUR;
  assert.equal(turso.providerPressure(),'unknown','expired telemetry cannot authorize routing');
  u.describe('turso',info);
  assert.equal(turso.deferOptional,true,'known high monthly use remains conservative while stale');
});

test('local restart-partial daily counters never replace authoritative metrics',()=>{
  let clock=Date.parse('2026-03-02T12:00:00Z');
  let count=80000;
  const d1={...store(),counts:()=>({rows_written:count})};
  const u=usage({}, {d1},()=>clock);
  const local=get(u.describe('d1',info),'rows_written');
  assert.equal(local.scope,'relay');assert.equal(local.partialScope,true);
  assert.equal(d1.providerPressure(),'unknown');
  assert.equal(d1.deferOptional,true,'local lower bound can reserve capacity');
  u.record('d1','rows_written',97000,'provider',clock,{scope:'account'});
  count=0;clock+=HOUR;
  assert.equal(get(u.describe('d1',info),'rows_written').used,97000);
  assert.equal(d1.providerPressure(),'critical');
});

test('optional witness traffic requires fresh verified account row headroom',async()=>{
  let at=Date.parse('2026-12-24T12:00:00Z');
  const stores={d1:{...store(),info:()=>({used:10,limit:100,blockedUntil:0})}};
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'fixture'};
  const u=usage(env,stores,()=>at,async()=>({ok:true,json:async()=>({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:10000,rowsWritten:100}}]}]}}})}));
  assert.equal(stores.d1.witnessRowsReserveReady(),false);
  await u.refresh();u.describe('d1',info);
  assert.equal(stores.d1.witnessRowsReserveReady(),true);
  assert.equal(stores.d1.witnessReserveReady(),false,'manual promotion needs verified storage too');
  u.record('d1','storage',1,'measured',at,{scope:'database'});assert.equal(stores.d1.witnessReserveReady(),true);
  u.record('d1','rows_written',90000,'provider',at,{scope:'account'});assert.equal(stores.d1.witnessRowsReserveReady(),false);
  u.record('d1','rows_written',100,'provider',at,{scope:'account'});at+=3*HOUR;assert.equal(stores.d1.witnessRowsReserveReady(),false);
});

test('cold recovery measurement snapshot uses existing allowlisted samples, never queries providers or reports estimates as actual',()=>{
  let at=Date.parse('2026-03-02T12:00:00Z');
  const stores={neon:{...store(),computeHours:()=>4},supabase:{...store(),bytes:1000000,sizeAt:at},d1:store(),kv:store(),redis:store(),turso:store()};
  const u=usage({},stores,()=>at,()=>assert.fail('measurement must not request provider'));
  u.record('neon','compute',110.06,'provider',at,{scope:'project',secret:'never emit',resetAt:at+HOUR});
  u.record('neon','transfer',100,'estimate',at,{scope:'project'});
  u.record('d1','rows_read',2300,'provider',at,{scope:'account',limit:5000000,limitSource:'provider'});
  u.record('kv','reads',0,'provider',at,{scope:'account'});
  u.record('turso','rows_written',20,'provider',at,{scope:'database'});
  u.record('redis','commands',567,'provider',at,{scope:'database'});
  const m=u.recoveryMeasurements();
  assert.deepEqual(Object.keys(m).sort(),['d1','kv','neon','redis','supabase','turso']);
  assert.deepEqual(m.neon.compute,{used:110.06,unit:'CUh',scope:'project',source:'provider',observedAt:at,fresh:true,providerLimit:null,referenceLimit:100,resetAt:at+HOUR});
  assert.equal(m.neon.transfer.used,null);assert.equal(m.neon.transfer.source,'unknown');
  assert.equal(m.supabase.storage.used,1);assert.equal(m.supabase.storage.source,'measured');assert.equal(m.supabase.storage.scope,'database');
  assert.equal(m.d1.rows_read.providerLimit,5000000);assert.equal(m.kv.reads.used,0);
  assert.equal(m.turso.rows_written.scope,'database');assert.equal(m.redis.commands.used,567);
  assert(!JSON.stringify(m).includes('never emit'));
  at+=3*HOUR;const stale=u.recoveryMeasurements();
  assert.equal(stale.supabase.storage.fresh,false);
  assert.equal(stale.neon.compute.used,null,'expired period rejected');
  assert.equal(stale.d1.rows_read.fresh,false);
});

test('Neon partial current compute never implies full capacity; fresh transfer and project storage warnings count',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z');
  const end=Date.UTC(2026,3,1),env={DATABASE_URL:'postgresql://user:password@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'fixture',NEON_PROJECT_ID:'project-one'};
  const neon=store();
  const u=usage(env,{neon},()=>at,async url=>({ok:true,json:async()=>url.endsWith('/endpoints')?{endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]}:
    {project:{id:'project-one',compute_time_seconds:10*3600,consumption_period_start:'2026-03-01T00:00:00Z',consumption_period_end:'2026-04-01T00:00:00Z'}}}));
  await u.refresh();
  assert.equal(neon.providerPressure(),'unknown');
  assert.equal(neon.providerCapacity().complete,false);
  u.record('neon','transfer',4800,'provider',at-1,{scope:'project',resetAt:end});
  assert.equal(neon.providerPressure(),'critical','same window earlier transfer remains relevant');
  u.record('neon','transfer',5,'provider',at,{scope:'project',resetAt:end});
  u.record('neon','storage',960,'provider',at,{scope:'project'});
  assert.equal(neon.providerPressure(),'critical');
  u.record('neon','storage',20,'provider',at,{scope:'project'});
  assert.equal(neon.providerPressure(),'normal');
  assert.equal(neon.providerCapacity().complete,true);
  assert.equal(neon.providerCapacity().remainingFraction,.9);
  u.record('neon','storage',20,'measured',at,{scope:'database'});
  assert.equal(neon.providerPressure(),'unknown','single database cannot establish entire project storage reserve');
  assert.equal(neon.providerCapacity().complete,false);
});
