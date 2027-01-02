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
    if(url.endsWith('/organizations/org/databases'))return {ok:true,json:async()=>({databases:[{Name:'music',DbId:'11111111-1111-4111-8111-111111111111',Hostname:'music-org.turso.io'}]})};
    if(url.endsWith('/organizations/org/usage'))return {ok:false,status:403};
    if(url.includes('/databases/music/usage?'))return {ok:true,json:async()=>({database:{uuid:'11111111-1111-4111-8111-111111111111',total:{rows_read:321,rows_written:12,storage_bytes:4200000,bytes_synced:1000000}}})};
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
  assert.equal(get(turso,'storage').used,4.2);assert.equal(get(turso,'bytes_synced').used,1);assert.equal(get(turso,'bytes_synced').limit,null);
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
  u.record('turso','rows_written',20,'provider',at,{scope:'database',limit:100,limitSource:'provider'});
  u.record('redis','commands',567,'provider',at,{scope:'database'});
  const m=u.recoveryMeasurements();
  assert.deepEqual(Object.keys(m).sort(),['d1','kv','neon','redis','supabase','turso']);
  assert.deepEqual(m.neon.compute,{used:110.06,unit:'CUh',scope:'project',limitScope:'project',partialScope:false,source:'provider',quality:'provider_reported',observedAt:at,fresh:true,providerLimit:null,referenceLimit:100,resetAt:at+HOUR});
  assert.equal(m.neon.transfer.used,null);assert.equal(m.neon.transfer.source,'unknown');
  assert.equal(m.supabase.storage.used,1);assert.equal(m.supabase.storage.source,'measured');assert.equal(m.supabase.storage.scope,'database');
  assert.equal(m.d1.rows_read.providerLimit,5000000);assert.equal(m.kv.reads.used,0);
  assert.equal(m.turso.rows_written.scope,'database');assert.equal(m.turso.rows_written.limitScope,'account');assert.equal(m.turso.rows_written.partialScope,true);assert.equal(m.turso.rows_written.providerLimit,null);assert.equal(m.redis.commands.used,567);
  assert.equal(m.supabase.storage.quality,'local_measurement');assert.equal(m.neon.transfer.quality,'unknown');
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

test('Supabase SQL credentials and size never imply organization egress or wake a database for ranking',async()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');
  const supabase={...store(),bytes:1000000,sizeAt:at,size:()=>assert.fail('must not wake Supabase')};
  const u=usage({SUPABASE_DATABASE_URL:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture'}, {supabase},()=>at,()=>assert.fail('must not send a management request'));
  await u.refresh();
  const c=supabase.providerCapacity();
  assert.equal(c.complete,false);assert.equal(c.observedAt,null);
  assert.deepEqual(c.missing,['egress','cached_egress']);
  assert.equal(c.missingReasons.egress,'management_evidence_unavailable');
  assert.deepEqual(c.unverifiedLimits,['storage']);assert.equal(c.forecastRemainingFraction,null);
  assert.equal(c.transferEvidence,null);
  assert.equal(c.managementDiagnostic,'management_key_missing');
  assert.equal(supabase.providerPressure(),'unknown');assert.equal(supabase.manualPromotionReady(),false);
});
test('Neon extended allocation uses only explicit provider quota; missing project storage is not inferred from byte-hours or database size',async()=>{
  const at=Date.parse('2026-03-02T12:00:00Z'),start=Date.UTC(2026,2,1),end=Date.UTC(2026,3,1);
  const env={DATABASE_URL:'postgresql://fixture@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'fixture',NEON_PROJECT_ID:'project-one'};
  let calls=0;const neon={...store(),bytes:1000000,sizeAt:at};
  const u=usage(env,{neon},()=>at,async url=>{calls++;return {ok:true,json:async()=>url.endsWith('/endpoints')?{endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]}:
    {project:{id:'project-one',compute_time_seconds:166*3600,data_storage_bytes_hour:10000000,data_transfer_bytes:1000000,consumption_period_start:new Date(start).toISOString(),consumption_period_end:new Date(end).toISOString(),settings:{quota:{compute_time_seconds:500*3600,data_transfer_bytes:5000000000}}}}};});
  await u.refresh();const c=neon.providerCapacity();
  assert.equal(c.complete,false);assert.equal(c.observedAt,null);assert.equal(c.missingReasons.storage,'project_storage_unverified');
  assert.equal(c.remainingFraction,1-166/500);assert.equal(c.forecastRemainingFraction,null);assert.equal(neon.providerPressure(),'unknown');
  u.record('neon','storage',1,'measured',at,{scope:'database'});
  assert.equal(neon.providerCapacity().missingReasons.storage,'scope_mismatch');
  assert.equal(neon.providerCapacity().complete,false);assert.equal(calls,2);
});
test('capacity timestamps and forecasts require complete fresh scoped evidence and exact provider limits',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z');const start=Date.UTC(2026,2,1),end=Date.UTC(2026,3,1);
  const neon=store(),env={DATABASE_URL:'postgresql://fixture@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'fixture',NEON_PROJECT_ID:'project-one'};
  const u=usage(env,{neon},()=>at,async url=>({ok:true,json:async()=>url.endsWith('/endpoints')?{endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]}:
    {project:{id:'project-one',compute_time_seconds:2.2*3600,data_transfer_bytes:3000000,consumption_period_start:new Date(start).toISOString(),consumption_period_end:new Date(end).toISOString(),settings:{quota:{compute_time_seconds:500*3600,data_transfer_bytes:5000000000}}}}}));
  for(const [key,values,limit] of [['compute',[2,2.1],500],['transfer',[1,2],5000]])for(let i=0;i<2;i++)u.record('neon',key,values[i],'provider',at-(2-i)*HOUR,{scope:'project',limit,limitSource:'provider',startAt:start,resetAt:end});
  const storageAt=at-HOUR/2;
  u.record('neon','storage',50,'provider',storageAt,{scope:'project'});
  await u.refresh();
  let c=neon.providerCapacity();assert.equal(c.complete,true);assert.equal(c.observedAt,storageAt);
  assert.deepEqual(c.unverifiedLimits,['storage']);assert.equal(c.forecastRemainingFraction,null);
  assert.equal(c.transferEvidence.limitBytes,5000000000);assert.equal(c.transferEvidence.electionReady,false);
  u.record('neon','storage',50,'provider',storageAt,{scope:'project',limit:1000,limitSource:'provider'});
  c=neon.providerCapacity();assert.equal(c.observedAt,storageAt);assert.equal(c.forecastObservedAt,storageAt);
  assert(c.forecastRemainingFraction>0&&c.forecastRemainingFraction<c.remainingFraction);
  at+=3*HOUR;c=neon.providerCapacity();assert.equal(c.complete,false);assert.equal(c.observedAt,null);assert.equal(c.forecastObservedAt,null);
  assert.equal(c.missingReasons.storage,'stale');assert.equal(c.transferEvidence,null);
});

function supabaseUsageFixture(at=Date.parse('2026-03-02T12:30:00Z')){
  const ref='abcdefghijklmnopqrst',org='fixture-org',start=Date.UTC(2026,2,1),end=Date.UTC(2026,3,1),sampleAt=Math.floor(at/HOUR)*HOUR;
  const env={SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.'+ref+':fixture@aws-0-region.pooler.supabase.com:5432/postgres',SUPABASE_USAGE_PROJECT_REF:ref,SUPABASE_USAGE_ORG_SLUG:org,SUPABASE_USAGE_MANAGEMENT_TOKEN:'secret-fixture'};
  const rate=(meter,variant,scope,quantity)=>({meter,variant,unit:{name:'GB',base_units:1e9},included:{scope,quantity},effective_to:null});
  const fixtures={projects:{projects:[{ref,is_branch:false,databases:[{type:'PRIMARY'}]}]},subscription:{data:{id:org,type:'billing_subscription',attributes:{plan:{id:'free'},billing_cycle:{start:new Date(start).toISOString(),end:new Date(end).toISOString()},rates:[rate('egress','uncached','organization',5e9),rate('egress','cached','organization',5e9),rate('database_size',null,'project',500e6)]}}},catalogue:{data:[{type:'usage_meter',id:'egress',attributes:{unit:'byte',status:'active',kind:'counter',display_aggregation:'sum',variants:['uncached','cached'].map(id=>({id,status:'active'}))}},{type:'usage_meter',id:'database_size',attributes:{unit:'byte',status:'active',kind:'gauge_max',display_aggregation:'max',resource_type:'database',variants:[]}}]}};
  const calls=[];const iso=t=>new Date(t).toISOString();
  fixtures.egress={data:{type:'organization_usage_meter',id:'egress',attributes:{start_at:iso(start),end_at:iso(sampleAt),aggregation:'sum',summary:{quantity:1500e6,variants:[{variant:'uncached',quantity:1200e6},{variant:'cached',quantity:300e6}]}}}};
  fixtures.storage={data:{type:'organization_usage_meter',id:'database_size',attributes:{start_at:iso(sampleAt-HOUR),end_at:iso(sampleAt),aggregation:'max',summary:{quantity:100e6},buckets:[{start_at:iso(sampleAt-HOUR),end_at:iso(sampleAt),quantity:100e6}]}}};
  const fetch=async(url,opts)=>{
    const u=new URL(url);calls.push(u.pathname);assert.equal(u.origin,'https://api.supabase.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer secret-fixture');
    let data;
    if(u.pathname===`/v1/organizations/${org}/projects`){assert.equal(u.searchParams.get('offset'),'0');data=fixtures.projects;}
    else if(u.pathname===`/v2/organizations/${org}/billing/subscription`)data=fixtures.subscription;
    else if(u.pathname==='/v2/public/usage-meter-catalog')data=fixtures.catalogue;
    else if(u.pathname===`/v2/organizations/${org}/usage/meters/egress`){assert.equal(u.searchParams.has('project_refs'),false);assert.equal(u.searchParams.get('start_at'),iso(start));data=fixtures.egress;}
    else if(u.pathname===`/v2/organizations/${org}/usage/meters/database_size`){assert.equal(u.searchParams.get('project_refs'),ref);assert.equal(u.searchParams.get('start_at'),iso(sampleAt-HOUR));data=fixtures.storage;}
    else assert.fail('unexpected metadata endpoint');
    return {ok:true,json:async()=>data};
  };
  return {env,fixtures,calls,fetch,at,sampleAt,end};
}
test('optional Supabase scoped metadata binds live membership, billing cycle and actual provider limits without database calls',async()=>{
  const f=supabaseUsageFixture(),supabase={...store(),bytes:90e6,sizeAt:f.at,size:()=>assert.fail('must not wake Supabase')};
  f.fixtures.subscription.data.attributes.rates[2].unit={name:'MB',base_units:1e6};
  const u=usage(f.env,{supabase},()=>f.at,f.fetch);await u.refresh(true);
  const c=supabase.providerCapacity();assert.equal(c.complete,true);assert.equal(c.observedAt,f.sampleAt);assert.equal(c.limitBasis,'provider');assert.equal(c.remainingFraction,.76);
  assert.equal(supabase.providerPressure(),'unknown');assert.equal(supabase.manualPromotionReady(),false);assert.equal(c.electionReady,false);assert.equal(c.quality,'hourly_provisional');
  assert.deepEqual(c.transferEvidence,{metric:'egress',scope:'account',observedAt:f.sampleAt,limitBytes:5000000000,reportedUsedFraction:.24,quality:'hourly_provisional',electionReady:false});
  const view=u.describe('supabase',info);assert.equal(get(view,'egress').used,1200);assert.equal(get(view,'cached_egress').used,300);assert.equal(get(view,'egress').resetAt,f.end);assert.equal(get(view,'storage').used,100);
  assert.equal(supabase.providerCapacity().limitBasis,'provider','active DB measurement cannot erase provider gauge');
  const recovery=u.recoveryMeasurements();
  assert.equal(recovery.supabase.egress.quality,'hourly_provisional');assert.equal(recovery.supabase.egress.observedAt,f.sampleAt);
  assert.equal(recovery.supabase.egress.limitScope,'account');assert.equal(recovery.supabase.egress.providerLimit,5000);
  assert.equal(recovery.supabase.storage.used,100);assert.equal(recovery.supabase.storage.quality,'hourly_provisional');
  assert(!JSON.stringify(recovery).includes('secret-fixture'));
  assert.equal(f.calls.length,5);await u.refresh();assert.equal(f.calls.length,5,'usage cache prevents duplicate polling');
  assert(!JSON.stringify(view).includes('secret-fixture'));
});
test('Supabase rejects wrong project, incompatible scope, malformed meter and ambiguous cycle',async()=>{
  for(const bad of ['ref','org','scope','variant','cycle','unit','rate_effective_from','rate_display_unit']){
    const f=supabaseUsageFixture(),supabase=store();
    if(bad==='ref')f.env.SUPABASE_USAGE_PROJECT_REF='z'.repeat(20);
    if(bad==='org')f.fixtures.subscription.data.id='another-org';
    if(bad==='scope')f.fixtures.subscription.data.attributes.rates[0].included.scope='project';
    if(bad==='variant')f.fixtures.egress.data.attributes.summary.variants[1].quantity='300000000';
    if(bad==='cycle')f.fixtures.subscription.data.attributes.billing_cycle.start='2026-03-01T00:12:00Z';
    if(bad==='unit')f.fixtures.catalogue.data[0].attributes.unit='gigabyte';
    if(bad==='rate_effective_from')f.fixtures.subscription.data.attributes.rates[0].effective_from='2026-03-02T00:00:00Z';
    if(bad==='rate_display_unit')f.fixtures.subscription.data.attributes.rates[0].unit.name='GB-hour';
    const u=usage(f.env,{supabase},()=>f.at,f.fetch);await u.refresh();
    assert.equal(supabase.providerCapacity().complete,false,bad);assert.equal(supabase.manualPromotionReady(),false,bad);assert.equal(get(u.describe('supabase',info),'egress').used,null,bad);
    if(bad==='ref')assert.equal(f.calls.length,0);if(bad==='org'||bad==='cycle')assert.equal(f.calls.length,2);
  }
});
test('Supabase management denial identifies only the fixed stage, preserves measured storage, backoff and safe election',async()=>{
  const stages=['membership','billing','catalog','egress_usage','storage_usage'];
  for(const [index,stage] of stages.entries()){
    for(const status of [401,403]){
      let f=supabaseUsageFixture(),at=f.at,denyStage=index;
      const calls=[],supabase={...store(),bytes:90e6,sizeAt:at,size:()=>assert.fail('must not wake Supabase')};
      f.fixtures.subscription.data.attributes.rates[2].unit={name:'MB',base_units:1e6};
      const fetch=async(url,opts)=>{
        const u=new URL(url),i=stages.indexOf(u.pathname.endsWith('/projects')?'membership':u.pathname.endsWith('/billing/subscription')?'billing':
          u.pathname.endsWith('/usage-meter-catalog')?'catalog':u.pathname.endsWith('/egress')?'egress_usage':u.pathname.endsWith('/database_size')?'storage_usage':'unexpected');
        assert(i>=0);assert.equal(u.origin,'https://api.supabase.com');assert.equal(opts.method,'GET');
        assert.equal(opts.headers.Authorization,'Bearer secret-fixture');assert.equal(opts.redirect,'error');
        calls.push(i);
        if(i===denyStage)return {ok:false,status,headers:{get:n=>n==='retry-after'?'25200':null},json:async()=>assert.fail('denied provider body must not be read')};
        return f.fetch(url,opts);
      };
      const u=usage(f.env,{supabase},()=>at,fetch);
      await u.refresh(true);
      assert.deepEqual(calls,Array.from({length:index+1},(_,i)=>i),'no request after denial');
      const v=u.describe('supabase',info);
      assert.equal(v.diagnostic,'analytics_access_denied');
      assert.deepEqual(v.managementDenial,{stage,partial:stage==='storage_usage'});
      assert.equal(get(v,'storage').source,'measured');assert.equal(get(v,'storage').used,90);
      assert.equal(get(v,'egress').used,stage==='storage_usage'?1200:null);
      assert.equal(v.nextRefreshAt,at+7*HOUR);assert.equal(supabase.providerPressure(),'unknown');
      assert.equal(supabase.manualPromotionReady(),false);assert.equal(supabase.providerCapacity().electionReady,false);
      assert(!JSON.stringify(v).includes('secret-fixture')&&!JSON.stringify(v).includes('fixture-org')&&!JSON.stringify(v).includes('abcdefghijklmnopqrst'));
      v.managementDenial.stage='invalid';assert.deepEqual(u.describe('supabase',info).managementDenial,{stage,partial:stage==='storage_usage'});
      at+=7*HOUR-1;await u.refresh();assert.equal(calls.length,index+1);
      at+=1;denyStage=-1;f=supabaseUsageFixture(at);f.fixtures.subscription.data.attributes.rates[2].unit={name:'MB',base_units:1e6};
      await u.refresh();assert.equal(calls.length,index+6);
      const recovered=u.describe('supabase',info);
      assert.equal(recovered.managementDenial,null);assert.equal(recovered.diagnostic,'available');
      assert.equal(get(recovered,'storage').used,100);
    }
  }
});
test('Supabase non-denial partial and rate limit retain distinct diagnostics without false stage',async()=>{
  for(const status of [200,429]){
    const f=supabaseUsageFixture(),supabase={...store(),bytes:90e6,sizeAt:f.at,size:()=>assert.fail('must not wake Supabase')};
    f.fixtures.subscription.data.attributes.rates[2].unit={name:'MB',base_units:1e6};
    const calls=[];
    const u=usage(f.env,{supabase},()=>f.at,async(url,opts)=>{
      calls.push(new URL(url).pathname);
      if(url.includes('/usage/meters/database_size')){
        if(status===429)return {ok:false,status,headers:{get:()=>null},json:async()=>assert.fail('must not read error body')};
        return {ok:true,json:async()=>({data:{unverified:'private-provider-payload'}})};
      }
      return f.fetch(url,opts);
    });
    await u.refresh();
    const v=u.describe('supabase',info);
    assert.equal(v.diagnostic,status===429?'rate_limited':'partial');assert.equal(v.managementDenial,null);
    assert.equal(get(v,'egress').used,1200);assert.equal(get(v,'storage').source,'measured');
    assert.equal(v.nextRefreshAt,f.at+(status===429?2*HOUR:HOUR));
    assert.equal(supabase.manualPromotionReady(),false);assert.equal(supabase.providerCapacity().electionReady,false);
    assert.equal(calls.length,5);assert(!JSON.stringify(v).includes('private-provider-payload'));
  }
});
test('D1 optional metadata reports only a complete account size list matched to existing database',async()=>{
  const at=Date.parse('2026-03-02T12:00:00Z'),id='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  for(const malformed of [false,true]){
    const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'graph-token',CLOUDFLARE_D1_USAGE_METADATA_TOKEN:'metadata-token',CLOUDFLARE_D1_DATABASE_ID:id};const d1=store();let count=0;
    const u=usage(env,{d1},()=>at,async(url,opts)=>{count++;assert.equal(opts.redirect,'error');
      if(url==='https://api.cloudflare.com/client/v4/graphql')return {ok:true,json:async()=>({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:100,rowsWritten:50}}]}]}}})};
      const p=new URL(url);assert.equal(p.origin,'https://api.cloudflare.com');assert.equal(p.pathname,'/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/d1/database');assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer metadata-token');
      return {ok:true,json:async()=>({success:true,errors:[],result:[{uuid:id,file_size:1e6},{uuid:second,file_size:2e6}],result_info:{page:1,count:2,per_page:100,total_count:malformed?3:2}})};
    });await u.refresh(true);assert.equal(count,2);
    const view=u.describe('d1',info);assert.equal(get(view,'rows_read').used,100);assert.equal(get(view,'account_storage').used,malformed?null:3);
    assert.equal(d1.providerCapacity().storageDiagnostic,malformed?'no_samples':'available');assert.equal(d1.providerCapacity().complete,!malformed);
    assert.notEqual(get(view,'account_storage').limitSource,'provider','published quota is not actual entitlement');
  }
});

test('Turso account usage must bind to the configured database and complete current inventory',async()=>{
  const id='11111111-1111-4111-8111-111111111111',orgId='22222222-2222-4222-8222-222222222222';
  const original={Name:'actual-db',DbId:id,Hostname:'special.zone.turso.io'};
  const env={TURSO_DATABASE_URL:'libsql://special.zone.turso.io',TURSO_ORG_SLUG:'org',TURSO_API_TOKEN:'fixture'};
  for(const variant of ['ok','wrong_inventory','duplicate_host','paginated','wrong_rollup','partial_count','wrong_fallback','denied_inventory']){
    let at=Date.parse('2026-03-02T12:00:00Z'),calls=[],turso=store();
    const u=usage(env,{turso},()=>at,async raw=>{
      const p=new URL(raw).pathname;calls.push(p);
      if(p.endsWith('/org/databases')){
        if(variant==='denied_inventory')return {ok:false,status:403};
        const databases=variant==='wrong_inventory'?[{...original,Hostname:'other.turso.io'}]:variant==='duplicate_host'?[original,{...original,Name:'second',DbId:orgId}]:[original];
        return {ok:true,json:async()=>({databases,...(variant==='paginated'?{next:'page'}:{})})};
      }
      if(p.endsWith('/org/usage'))return {ok:true,json:async()=>({organization:{uuid:orgId,
        usage:{rows_read:27,rows_written:38,storage_bytes:800000,bytes_synced:32000000,databases:variant==='partial_count'?2:1},
        databases:[{uuid:['wrong_rollup','wrong_fallback'].includes(variant)?orgId:id}]}})};
      assert(p.endsWith('/databases/actual-db/usage'),'fallback uses exact provider inventory name, not guessed hostname');
      return {ok:true,json:async()=>({database:{uuid:variant==='wrong_fallback'?orgId:id,total:{rows_read:123,rows_written:12,storage_bytes:2000000}}})};
    });
    await u.refresh(true);let v=u.describe('turso',info);
    if(variant==='ok'){
      assert.equal(v.diagnostic,'available');assert.equal(get(v,'rows_read').scope,'account');assert.equal(get(v,'bytes_synced').used,32);
      assert.equal(turso.providerCapacity().complete,true);assert.equal(turso.providerCapacity().electionReady,false);
      assert.equal(calls.length,2);await u.refresh(true);assert.equal(calls.length,2);
    }else if(['wrong_rollup','partial_count'].includes(variant)){
      assert.equal(v.diagnostic,'partial');assert.equal(get(v,'rows_read').scope,'database');assert.equal(turso.providerPressure(),'unknown');assert.equal(turso.providerCapacity().complete,false);assert.equal(calls.length,3);
    }else{
      assert.notEqual(v.diagnostic,'available');assert.equal(get(v,'rows_read').used,null);assert.equal(turso.providerPressure(),'unknown');
      assert.equal(calls.length,variant==='wrong_fallback'?3:1);
    }
  }
});
test('Turso incomplete new sample cannot requalify cached storage as current complete capacity',async()=>{
  const id='11111111-1111-4111-8111-111111111111',org='22222222-2222-4222-8222-222222222222';
  let at=Date.parse('2026-03-02T12:00:00Z'),missing=false;
  const turso=store();
  const u=usage({TURSO_DATABASE_URL:'libsql://music-org.turso.io',TURSO_ORG_SLUG:'org',TURSO_API_TOKEN:'fixture'},{turso},()=>at,async url=>{
    if(url.endsWith('/databases'))return {ok:true,json:async()=>({databases:[{Name:'music',DbId:id,Hostname:'music-org.turso.io'}]})};
    return {ok:true,json:async()=>({organization:{uuid:org,databases:[{uuid:id}],usage:{databases:1,rows_read:27,rows_written:38,...(missing?{}:{storage_bytes:400000})}}})};
  });
  await u.refresh(true);assert.equal(turso.providerPressure(),'normal');assert.equal(turso.providerCapacity().complete,true);
  missing=true;at+=HOUR;await u.refresh(true);assert.equal(turso.providerPressure(),'unknown');assert.equal(turso.providerCapacity().complete,false);
  assert.equal(u.describe('turso',info).diagnostic,'partial');
});


test('monthly observations without a complete billing window do not manufacture forecasts or release a known high reserve at month rollover',()=>{
  let at=Date.parse('2026-03-31T22:00:00Z');
  const stores={neon:store(),supabase:store(),d1:store(),turso:store(),redis:store()};
  let unexpectedCalls=0;
  const u=usage({},stores,()=>at,async()=>{unexpectedCalls++;throw Error('Unexpected fetch');});
  const start=Date.parse('2026-03-23T00:00:00Z'),reset=Date.parse('2026-04-23T00:00:00Z');
  for(const [name,key,scope] of [['neon','transfer','project'],['supabase','egress','account'],['turso','rows_read','account'],['redis','commands','database']]){
    for(const [time,value] of [[at-2*HOUR,10],[at-HOUR,20],[at,30]])
      u.record(name,key,value,'provider',time,{scope,limit:1000,limitSource:'provider'});
    let metric=get(u.describe(name,info),key);
    assert.equal(metric.used,30);assert.equal(metric.forecast,undefined);assert.equal(metric.exhaustAt,undefined);assert.equal(metric.resetAt,undefined);
    u.record(name,key,40,'provider',at,{scope,limit:1000,limitSource:'provider',resetAt:reset});
    metric=get(u.describe(name,info),key);assert.equal(metric.forecast,undefined,'reset without start is not a complete billing window');
    for(const [time,value] of [[at-2*HOUR,10],[at-HOUR,20],[at,30]])
      u.record(name,key,value,'provider',time,{scope,limit:1000,limitSource:'provider',startAt:start,resetAt:reset});
    metric=get(u.describe(name,info),key);assert.equal(metric.forecast,Math.round((30+10/HOUR*(reset-at))*100)/100);assert.equal(metric.resetAt,reset);
    u.record(name,key,950,'provider',at,{scope,limit:1000,limitSource:'provider'});
    assert.equal(u.describe(name,info).deferred,true);
  }
  for(const [time,value] of [[at-2*HOUR,10],[at-HOUR,20],[at,30]])
    u.record('d1','rows_written',value,'provider',time,{scope:'account'});
  assert.equal(get(u.describe('d1',info),'rows_written').forecast,50,'documented daily UTC forecast remains available');
  at+=3*HOUR; // New calendar month: no reset evidence for these samples.
  for(const [name,key,scope] of [['neon','transfer','project'],['supabase','egress','account'],['turso','rows_read','account'],['redis','commands','database']]){
    const view=u.describe(name,info),metric=get(view,key);
    assert.equal(metric.used,null,'old reading is not shown as current');assert.equal(metric.forecast,undefined);assert.equal(view.deferred,true,'unknown reset cannot release high conservative reserve');
    u.record(name,key,5,'provider',at,{scope,limit:1000,limitSource:'provider'});
    assert.equal(u.describe(name,info).deferred,false,'fresh low observation replaces old high reading');
  }
  // A genuinely observed provider reset still clears the old period.
  u.record('turso','rows_read',950,'provider',at,{scope:'account',limit:1000,limitSource:'provider',startAt:at-HOUR,resetAt:at+HOUR});
  assert.equal(u.describe('turso',info).deferred,true);at+=HOUR;
  assert.equal(u.describe('turso',info).deferred,false);
  // A malformed future start never manufactures a provider forecast.
  u.record('turso','rows_read',20,'provider',at,{scope:'account',limit:1000,limitSource:'provider',startAt:at+1,resetAt:at+HOUR});
  assert.equal(get(u.describe('turso',info),'rows_read').forecast,undefined);
  assert.equal(unexpectedCalls,0);
});


test('Cloudflare daily reports crossing UTC midnight are not relabeled as current usage or witness reserve evidence',async()=>{
  let at=Date.parse('2026-03-31T23:59:59Z'),cross=true,calls=[];
  const stores={d1:store(),kv:store()};
  const u=usage({CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'synthetic'},stores,()=>at,async(url,options)=>{
    assert.match(url,/graphql$/);
    const body=JSON.parse(options.body);calls.push(body.variables.day);
    const isD1=body.query.includes('d1AnalyticsAdaptiveGroups');
    if(cross)await Promise.resolve(); // both requests capture original day
    if(cross)at=Date.parse('2026-04-01T00:00:01Z');
    return {ok:true,json:async()=>({data:{viewer:{accounts:[isD1?
      {d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:10,rowsWritten:20}}]}:
      {kvOperationsAdaptiveGroups:[{sum:{requests:42},dimensions:{actionType:'write'}}]}]}}})};
  });
  await u.refresh(true);
  assert.deepEqual(calls,['2026-03-31','2026-03-31']);
  for(const [name,key] of [['d1','rows_read'],['d1','rows_written'],['kv','writes']]){
    const view=u.describe(name,info);assert.equal(view.diagnostic,'partial');assert.equal(get(view,key).used,null);
  }
  assert.equal(stores.d1.providerPressure(),'unknown');
  assert.equal(stores.d1.witnessRowsReserveReady(),false);
  cross=false;
  await u.refresh(true);assert.equal(calls.length,2,'boundary does not trigger an extra request');
  at+=HOUR;
  await u.refresh(true);assert.deepEqual(calls.slice(2),['2026-04-01','2026-04-01']);
  assert.equal(get(u.describe('d1',info),'rows_written').used,20);
  assert.equal(get(u.describe('kv',info),'writes').used,42);
});

test('a malformed D1 row dimension never partially replaces prior valid telemetry',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z'),invalid=false;
  const d1=store();
  const u=usage({CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'synthetic'},{d1},()=>at,async()=>({ok:true,json:async()=>({data:{viewer:{accounts:[{
    d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:invalid?999:100,rowsWritten:invalid?null:200}}]
  }]}}})}));
  await u.refresh(true);
  const sample=get(u.describe('d1',info),'rows_read');
  invalid=true;at+=HOUR;await u.refresh(true);
  const v=u.describe('d1',info);
  assert.equal(get(v,'rows_read').used,sample.used);
  assert.equal(get(v,'rows_read').at,sample.at);
  assert.equal(get(v,'rows_written').used,200);
  assert.notEqual(v.diagnostic,'available');
  assert.equal(d1.providerPressure(),'unknown');
});


test('Turso account rollup requires exact inventory ID set, not just target ID and count',async()=>{
  const at=Date.parse('2026-03-02T12:00:00Z');
  const target='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',
    unrelated='33333333-3333-4333-8333-333333333333',org='44444444-4444-4444-8444-444444444444';
  for(const [kind,ids] of [['permuted',[other.toUpperCase(),target]],['substituted',[unrelated,target]],['duplicate',[target,target]]]){
    const calls=[],turso=store();
    const u=usage({TURSO_DATABASE_URL:'libsql://actual.turso.io',TURSO_ORG_SLUG:'org',TURSO_API_TOKEN:'fixture'},{turso},()=>at,async url=>{
      const path=new URL(url).pathname;calls.push(path);
      if(path.endsWith('/databases'))return {ok:true,json:async()=>({databases:[
        {Name:'actual',DbId:target,Hostname:'actual.turso.io'},
        {Name:'other',DbId:other,Hostname:'other.turso.io'}
      ]})};
      if(path.endsWith('/org/usage'))return {ok:true,json:async()=>({organization:{uuid:org,
        databases:ids.map(uuid=>({uuid})),usage:{databases:2,rows_read:20,rows_written:30,storage_bytes:300000}}})};
      assert.match(path,/\/databases\/actual\/usage$/);
      return {ok:true,json:async()=>({database:{uuid:target,total:{rows_read:5,rows_written:6,storage_bytes:100000}}})};
    });
    await u.refresh(true);
    const v=u.describe('turso',info),m=get(v,'rows_read');
    if(kind==='permuted'){
      assert.equal(v.diagnostic,'available');assert.equal(m.scope,'account');assert.equal(m.used,20);
      assert.equal(turso.providerCapacity().complete,true);assert.equal(turso.providerCapacity().electionReady,false);assert.equal(calls.length,2);
    }else{
      assert.equal(v.diagnostic,'partial');assert.equal(m.scope,'database');assert.equal(m.used,5);
      assert.equal(turso.providerCapacity().complete,false);assert.equal(turso.providerPressure(),'unknown');assert.equal(calls.length,3);
    }
    await u.refresh(true);assert.equal(calls.length,kind==='permuted'?2:3,'no immediate recheck');
  }
});


test('a clock rewind between a daily provider sample and its receipt does not authorize optional witness work',async()=>{
  const start=Date.parse('2026-03-02T12:00:00Z');let at=start,high=false,calls=0;
  const d1={...store(),info:()=>({used:10,limit:100,blockedUntil:0}),counts:()=>({rows_read:17,rows_written:10})};
  const u=usage({CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'synthetic'},{d1},()=>at,async()=>{
    calls++;at+=10000;
    return {ok:true,json:async()=>({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:10000,rowsWritten:high?90000:100}}]}]}}})};
  });
  await u.refresh(true);assert(d1.witnessRowsReserveReady());assert.equal(calls,1);
  at=start+1000; // sampleAt precedes this clock; receipt does not.
  const stale=u.describe('d1',info);assert.equal(stale.diagnostic,'stale');assert.equal(stale.lastSuccessAt,null);
  assert.equal(get(stale,'rows_written').used,10);assert.equal(get(stale,'rows_written').source,'measured');
  assert.equal(get(stale,'rows_written').scope,'relay');assert.equal(d1.witnessRowsReserveReady(),false);
  assert.equal(u.exportHistory()['d1.rows_written'].source,'provider','local fallback does not erase future provider evidence');
  assert.equal(u.recoveryMeasurements().d1.rows_written.used,null);
  await u.refresh(true);assert.equal(calls,1);
  at=start+2*HOUR;high=true;await u.refresh(true);assert.equal(u.describe('d1',info).deferred,true);
  at-=5000;
  for(let i=0;i<3;i++){
    const view=u.describe('d1',info);
    assert.equal(view.deferred,true,'future receipt cannot release a known-high optional reserve');
    assert.equal(get(view,'rows_written').used,10);assert.equal(get(view,'rows_written').scope,'relay');
    assert.equal(u.exportHistory()['d1.rows_written'].used,90000);
    assert.equal(d1.witnessRowsReserveReady(),false);
  }
  assert.equal(calls,2);
  at+=HOUR;high=false;await u.refresh(true);
  assert.equal(u.describe('d1',info).deferred,true,'lower observation within the same account UTC day cannot erase prior charged usage');
  assert.equal(u.exportHistory()['d1.rows_written'].source,'provider');assert.equal(u.exportHistory()['d1.rows_written'].used,100);
  assert.equal(u.exportHistory()['d1.rows_written'].accountDayHighWater,90000);
  assert.equal(d1.witnessRowsReserveReady(),false);assert.equal(calls,3);
  at=Date.parse('2026-03-03T00:01:00Z');await u.refresh(true);
  assert.equal(u.describe('d1',info).deferred,false,'new verified UTC day clears the prior day floor');assert(d1.witnessRowsReserveReady());assert.equal(calls,4);
});

test('a future Neon endpoint observation cannot certify current capacity, quota exhaustion, or idle state',async()=>{
  const start=Date.parse('2026-03-02T12:00:00Z');let at=start,calls=0;
  const neon=store(),env={DATABASE_URL:'postgresql://fixture@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'fixture',NEON_PROJECT_ID:'project-one'};
  const u=usage(env,{neon},()=>at,async url=>{
    calls++;
    if(url.endsWith('/endpoints')){
      // Let the project metadata complete first, then observe endpoint later.
      return {ok:true,json:async()=>{await Promise.resolve();await Promise.resolve();at=start+10000;return {endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]};}};
    }
    return {ok:true,json:async()=>({project:{id:'project-one',compute_time_seconds:500*3600,data_transfer_bytes:1000000,
      consumption_period_start:'2026-03-01T00:00:00Z',consumption_period_end:'2026-04-01T00:00:00Z',
      settings:{quota:{compute_time_seconds:500*3600,data_transfer_bytes:5000000000}}}})};
  });
  await u.refresh(true);
  assert.equal(neon.providerPressure(),'critical');assert.equal(u.recoveryQuota().exhausted,true);
  assert.equal(u.describe('neon',info).computeState,'idle');
  at=start+1000;
  assert.equal(neon.providerPressure(),'unknown');assert.equal(u.recoveryQuota(),null);
  const stale=u.describe('neon',info);assert.equal(stale.computeState,undefined);assert.equal(stale.lastIdleAt,undefined);
  assert.equal(neon.providerCapacity().complete,false);assert.equal(calls,2);
});


test('Neon estimate and measured storage cannot erase future provider high observations during rollback',async()=>{
  const start=Date.parse('2026-03-02T12:00:00Z');let at=start+10000,high=true,calls=0;
  const neon={...store(),computeHours:()=>1,bytes:1000000,sizeAt:start+5000};
  const env={DATABASE_URL:'postgresql://fixture@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'fixture',NEON_PROJECT_ID:'project-one'};
  const u=usage(env,{neon},()=>at,async url=>{
    calls++;return {ok:true,json:async()=>url.endsWith('/endpoints')?
      {endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]}:
      {project:{id:'project-one',compute_time_seconds:(high?500:1)*3600,data_transfer_bytes:1000000,
        consumption_period_start:'2026-03-01T00:00:00Z',consumption_period_end:'2026-04-01T00:00:00Z',
        settings:{quota:{compute_time_seconds:500*3600,data_transfer_bytes:5000000000}}}}};
  });
  await u.refresh(true);
  u.record('neon','storage',990,'provider',start,{scope:'project',receivedAt:at});
  at=start+6000; // storage sample precedes measured size, receipt does not
  for(let n=0;n<3;n++){
    const view=u.describe('neon',info);
    assert.equal(get(view,'compute').source,'estimate');assert.equal(get(view,'compute').used,1);
    assert.equal(get(view,'storage').source,'measured');assert.equal(get(view,'storage').scope,'database');
    assert.equal(u.exportHistory()['neon.compute'].used,500);assert.equal(u.exportHistory()['neon.storage'].used,990);
    assert.equal(view.deferred,true);assert.equal(neon.providerCapacity().complete,false);
  }
  assert.equal(calls,2);
  at+=2*HOUR;high=false;await u.refresh(true);
  assert.equal(u.exportHistory()['neon.compute'].used,1);
  // A fresh provider reading replaces prior storage and compute evidence.
  u.record('neon','storage',1,'provider',at,{scope:'project',receivedAt:at});
  assert.equal(u.describe('neon',info).deferred,false);
});


test('provider forecast history is bound to identical entitlement, time window and meter quality',()=>{
  let at=Date.parse('2026-03-15T12:00:00Z');
  const start=Date.parse('2026-03-01T00:00:00Z'),reset=Date.parse('2026-04-01T00:00:00Z'),stores={neon:store(),supabase:store(),d1:store()};
  let calls=0;const u=usage({},stores,()=>at,async()=>{calls++;throw Error('Unexpected provider fetch');});
  const base={scope:'project',limit:1000,limitSource:'provider',startAt:start,resetAt:reset};
  for(const [when,value] of [[at-2*HOUR,10],[at-HOUR,20],[at,30]])u.record('neon','compute',value,'provider',when,base);
  assert.equal(get(u.describe('neon',info),'compute').forecast,30+10/HOUR*(reset-at));
  // Entitlement change: observed quantity still usable, forecast does not
  // borrow the old plan's points before the new basis is observed.
  at+=HOUR;const changed={...base,limit:500};u.record('neon','compute',40,'provider',at,changed);
  assert.equal(get(u.describe('neon',info),'compute').used,40);assert.equal(get(u.describe('neon',info),'compute').forecast,undefined);
  at+=HOUR;u.record('neon','compute',50,'provider',at,changed);assert.equal(get(u.describe('neon',info),'compute').forecast,50+10/HOUR*(reset-at));
  // Corrected overlapping dates: old points happen to be in the new
  // interval, but belong to the previous provider cycle.
  at+=HOUR;const corrected={...changed,startAt:start-HOUR,resetAt:reset+HOUR};u.record('neon','compute',60,'provider',at,corrected);
  assert.equal(get(u.describe('neon',info),'compute').forecast,undefined);
  // A change in source quality must not promote provisional trend evidence.
  const supa={...base,scope:'account',quality:'hourly_provisional'};
  for(const [when,value] of [[at-2*HOUR,1],[at-HOUR,2],[at,3]])u.record('supabase','egress',value,'provider',when,supa);
  assert.equal(get(u.describe('supabase',info),'egress').forecast,3+1/HOUR*(reset-at));
  at+=HOUR;u.record('supabase','egress',4,'provider',at,{...supa,quality:'verified'});
  assert.equal(get(u.describe('supabase',info),'egress').forecast,undefined);
  const legacy=usage({},stores,()=>at);
  legacy.importHistory({'neon.compute':{at,used:20,source:'provider',...base,history:[{at:at-HOUR,value:10},{at,value:20}]}});
  assert.equal(get(legacy.describe('neon',info),'compute').forecast,undefined,'unbound imported provider history is not forecast evidence');
  at+=HOUR;legacy.record('neon','compute',30,'provider',at,base);
  assert.equal(get(legacy.describe('neon',info),'compute').forecast,undefined);
  // Daily account meter retains only its documented UTC day.
  at=Date.parse('2026-03-15T23:00:00Z');u.record('d1','rows_written',10,'provider',at-HOUR,{scope:'account'});u.record('d1','rows_written',20,'provider',at,{scope:'account'});
  assert.equal(get(u.describe('d1',info),'rows_written').forecast,30);
  at+=2*HOUR;u.record('d1','rows_written',30,'provider',at,{scope:'account'});
  assert.equal(get(u.describe('d1',info),'rows_written').forecast,undefined);
  assert.equal(calls,0);
});

test('D1 account-day cumulative lower refresh retains historical charge floor across restart, not fresh capacity; only UTC reset or catch-up clears',async()=>{
  let at=Date.parse('2027-01-01T12:00:00Z'),accounts=[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:2000,rowsWritten:55000}},{sum:{rowsRead:3000,rowsWritten:35000}}]}],fetches=0;
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'fixture'};
  const makeStore=()=>({...store(),info:()=>({used:10,limit:100,blockedUntil:0})});
  const fetcher=async(url,options)=>{
    fetches++;assert.equal(url,'https://api.cloudflare.com/client/v4/graphql');const q=JSON.parse(options.body);
    assert(q.query.includes('d1AnalyticsAdaptiveGroups'));assert(!q.query.includes('databaseId'));assert.equal(q.variables.day,new Date(at).toISOString().slice(0,10));
    return {ok:true,json:async()=>({data:{viewer:{accounts}}})};
  };
  let d1=makeStore(),u=usage(env,{d1},()=>at,fetcher);
  await u.refresh();assert.equal(get(u.describe('d1',info),'rows_written').used,90000);assert.equal(d1.deferOptional,true);
  at+=HOUR;accounts=[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:5000,rowsWritten:100}}]}];
  await u.refresh();const m=get(u.describe('d1',info),'rows_written');
  assert.equal(m.used,null);assert.equal(m.source,'reference');assert.equal(m.quality,'account_counter_regressed');assert.equal(m.providerObservedUsed,100);assert.equal(m.historicalAccountUsageFloor,90000);assert.equal(m.forecast,undefined);
  assert.equal(d1.deferOptional,true);assert.equal(d1.providerPressure(),'watch');assert.equal(d1.witnessRowsReserveReady(),false);assert.equal(d1.providerCapacity().missingReasons.rows_written,'account_counter_regressed');
  const recovered=u.recoveryMeasurements().d1.rows_written;assert.equal(recovered.used,null);assert.equal(recovered.fresh,false);assert.equal(recovered.historicalAccountUsageFloor,90000);
  // Actual existing quota history export/import, including a dedicated floor
  // which does not disappear when the 48-point chart history rolls over.
  const retained=JSON.parse(JSON.stringify(u.exportHistory()));
  d1=makeStore();u=usage(env,{d1},()=>at,fetcher);u.importHistory(retained);assert.equal(d1.witnessRowsReserveReady(),false);
  at+=HOUR;await u.refresh();assert.equal(get(u.describe('d1',info),'rows_written').historicalAccountUsageFloor,90000);assert.equal(d1.deferOptional,true);
  at+=HOUR;accounts=[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:5000,rowsWritten:91000}}]}];await u.refresh();
  assert.equal(get(u.describe('d1',info),'rows_written').used,91000);assert.equal(d1.deferOptional,true);
  at=Date.parse('2027-01-02T00:01:00Z');assert.equal(get(u.describe('d1',info),'rows_written').used,null);assert.equal(d1.witnessRowsReserveReady(),false);
  accounts=[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:0,rowsWritten:0}}]}];await u.refresh();
  assert.equal(get(u.describe('d1',info),'rows_written').used,0);assert.equal(d1.deferOptional,false);assert.equal(d1.witnessRowsReserveReady(),true);
  at+=HOUR;accounts=[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:12,rowsWritten:34}}]},{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:1,rowsWritten:2}}]}];
  await u.refresh();assert.equal(get(u.describe('d1',info),'rows_written').used,0);assert.equal(d1.witnessRowsReserveReady(),false);
  assert.equal(fetches,6);
});

test('D1 historical import racing a fresh provider sample merges same-day peaks without granting stale/latest ambiguous capacity',async()=>{
 const day=Date.parse('2027-01-01T00:00:00Z');let at=day+HOUR,reported=90000;
 const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'fixture'};
 const makeStore=()=>({...store(),info:()=>({used:10,limit:100,blockedUntil:0})});
 const fetcher=async()=>({ok:true,json:async()=>({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:5000,rowsWritten:reported}}]}]}}})});
 const historical=usage(env,{d1:makeStore()},()=>at,fetcher);await historical.refresh();
 const old=JSON.parse(JSON.stringify(historical.exportHistory()));
 at+=HOUR;reported=100;let d1=makeStore(),u=usage(env,{d1},()=>at,fetcher);
 assert.equal(d1.witnessRowsReserveReady(),false,'cold missing history is not reserve evidence');
 await u.refresh();assert(d1.witnessRowsReserveReady(),'fresh correctly scoped account sample under existing policy');
 u.importHistory(old);const m=get(u.describe('d1',info),'rows_written');
 assert.equal(m.used,null);assert.equal(m.providerObservedUsed,100);assert.equal(m.historicalAccountUsageFloor,90000);assert.equal(m.at,at,'old persisted snapshot cannot replace fresher observed timestamp');
 assert.equal(d1.witnessRowsReserveReady(),false);assert.equal(d1.deferOptional,true);
 // An older low snapshot cannot erase a later high provider sample.
 at+=HOUR;reported=95000;await u.refresh();const olderLow=structuredClone(old);olderLow['d1.rows_written'].used=1;olderLow['d1.rows_written'].accountDayHighWater=1;olderLow['d1.rows_written'].history=[];
 u.importHistory(olderLow);assert.equal(get(u.describe('d1',info),'rows_written').used,95000);assert.equal(d1.providerPressure(),'critical');
 // Equal time contradictory snapshots are not interchangeable. Actual newer
 // provider read resolves only when it catches up to known account floor.
 const conflict=structuredClone(u.exportHistory());conflict['d1.rows_written'].used=5;
 u.importHistory(conflict);assert.equal(get(u.describe('d1',info),'rows_written').quality,'account_counter_regressed');
 at=day+24*HOUR+1000;reported=1;await u.refresh();u.importHistory(old);
 assert.equal(get(u.describe('d1',info),'rows_written').used,1);assert.equal(d1.deferOptional,false);
 // A later imported observation is not a fresh authenticated fetch by this
 // process; the old successful refresh cannot qualify that stored value.
 const newer=structuredClone(u.exportHistory());newer['d1.rows_written'].at=at+1000;newer['d1.rows_written'].receivedAt=at+1000;
 at+=1000;u.importHistory(newer);assert.equal(d1.witnessRowsReserveReady(),false);
});


test('connected Neon branch size uses matched management metadata without qualifying project headroom',async()=>{
  let at=Date.parse('2026-03-02T12:00:00Z'),branch='br-live-1',cap=2**30,custom,logical=12_345_678,endpointKind='read_write',duplicates=false,identityMismatch=false,failed=false;
  const calls=[],env={DATABASE_URL:'postgresql://owner:password@ep-current-pooler.example.neon.tech/db',NEON_API_KEY:'secret',NEON_PROJECT_ID:'project-one'};
  const neon={...store(),size:()=>{assert.fail('Management-only refresh must not wake storage');}};
  const u=usage(env,{neon},()=>at,async(url,options)=>{
    calls.push(url);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer secret');
    if(url.endsWith('/endpoints')){
      const match={host:'ep-current.example.neon.tech',project_id:'project-one',branch_id:branch,type:endpointKind,current_state:'active'};
      return {ok:true,json:async()=>({endpoints:duplicates?[match,match]:[match]})};
    }
    if(url.includes('/branches/')){
      assert.equal(url,'https://console.neon.tech/api/v2/projects/project-one/branches/'+branch);
      return failed?{ok:false,status:403}:{ok:true,json:async()=>({branch:{id:identityMismatch?'br-other-9':branch,project_id:'project-one',current_state:'ready',logical_size:logical}})};
    }
    assert.equal(url,'https://console.neon.tech/api/v2/projects/project-one');
    return {ok:true,json:async()=>({project:{id:'project-one',compute_time_seconds:3600,
      data_transfer_bytes:500000,consumption_period_start:'2026-03-01T00:00:00Z',consumption_period_end:'2026-04-01T00:00:00Z',
      branch_logical_size_limit_bytes:cap,settings:{quota:{compute_time_seconds:1800000,data_transfer_bytes:5000000000,logical_size_bytes:custom}}}})};
  });
  await u.refresh(true);
  const branchCalls=()=>calls.filter(url=>url.includes('/branches/')).length;
  const report=()=>u.describe('neon',info);
  assert.deepEqual(report().branchStorage,{quality:'observational_only',usedBytes:12_345_678,observedAt:at,limitBytes:2**30,limitObservedAt:at});
  assert.equal(branchCalls(),1);assert.equal(get(report(),'storage').used,null);
  assert.equal(neon.providerCapacity().complete,false);assert.equal(neon.providerCapacity().electionReady,false);
  assert(neon.providerCapacity().missing.includes('storage'));assert.equal(neon.providerPressure(),'unknown');
  assert.equal(JSON.stringify(report()).includes(branch),false);assert(!JSON.stringify(report()).includes('secret'));
  assert(!JSON.stringify(u.exportHistory()).includes('branchStorage'));assert(!Object.keys(u.recoveryMeasurements().neon).includes('branch_storage'));
  for(let i=0;i<5;i++)report();assert.equal(branchCalls(),1,'view never wakes or fetches');
  const saved=at;at-=1;assert.equal(report().branchStorage,null,'clock rollback hides future evidence');at=saved;
  at+=6*60000;await u.refresh(true);assert.equal(branchCalls(),1,'endpoint active cadence cannot add branch requests');
  branch='br-replaced-2';at+=6*60000;await u.refresh(true);
  assert.equal(report().branchStorage,null,'old branch measurement cannot follow a changed endpoint binding');assert.equal(branchCalls(),1);
  at+=47*60000;logical=0;cap=undefined;await u.refresh(true);
  at+=60000;await u.refresh(true);assert.equal(branchCalls(),1,'due branch never fetches without a fresh ordinary endpoint match');
  at+=5*60000;await u.refresh(true);
  assert.equal(branchCalls(),2);assert.equal(report().branchStorage.usedBytes,0);assert.equal(report().branchStorage.limitBytes,null,'never presume a Free branch entitlement');
  at+=HOUR;cap=2**30;custom=123;await u.refresh(true);
  assert.equal(report().branchStorage.limitBytes,null,'conflicting explicit quota fields do not establish applicable cap');
  at+=HOUR;custom=cap;duplicates=true;await u.refresh(true);
  assert.equal(report().branchStorage,null,'ambiguous endpoint does not publish branch evidence');assert.equal(branchCalls(),3);
  at+=HOUR;duplicates=false;endpointKind='read_only';await u.refresh(true);
  assert.equal(report().branchStorage,null);assert.equal(branchCalls(),3);
  at+=HOUR;endpointKind='read_write';identityMismatch=true;await u.refresh(true);
  assert.equal(report().branchStorage,null);assert.equal(branchCalls(),4);
  // A new matched endpoint can be observed during independent branch backoff,
  // with no branch request or provider-election side effect.
  at+=HOUR;identityMismatch=false;await u.refresh(true);assert.equal(branchCalls(),4);
  at+=HOUR;failed=true;await u.refresh(true);assert.equal(branchCalls(),5);
  assert.equal(report().branchStorage,null);assert.equal(report().diagnostic,'available');
  const before=branchCalls();at+=HOUR;await u.refresh(true);assert.equal(branchCalls(),before,'denied branch metadata backs off independently');
  assert.equal(neon.providerCapacity().electionReady,false);
});

test('new Neon metadata refresh omitting transfer cannot reuse the previous meter for election or burden',async()=>{
 let at=Date.parse('2026-03-02T12:00:00Z'),omit=false;const start=Date.UTC(2026,2,1),end=Date.UTC(2026,3,1),neon=store();
 const env={DATABASE_URL:'postgresql://fixture@ep-safe-pooler.example.neon.tech/db',NEON_API_KEY:'fixture',NEON_PROJECT_ID:'project-one'};
 const u=usage(env,{neon},()=>at,async url=>({ok:true,json:async()=>url.endsWith('/endpoints')?{endpoints:[{project_id:'project-one',host:'ep-safe.example.neon.tech',current_state:'idle'}]}:{project:{id:'project-one',compute_time_seconds:3600,...(!omit?{data_transfer_bytes:3000000}:{}),consumption_period_start:new Date(start).toISOString(),consumption_period_end:new Date(end).toISOString(),settings:{quota:{compute_time_seconds:500*3600,data_transfer_bytes:5000000000}}}}}));
 await u.refresh();u.record('neon','storage',10,'provider',at,{scope:'project',limit:1000,limitSource:'provider'});
 assert.equal(neon.providerCapacity().electionReady,true);assert.equal(neon.providerCapacity().transferEvidence.limitBytes,5000000000);
 omit=true;at+=HOUR;await u.refresh();const c=neon.providerCapacity();assert.equal(c.complete,true,'cached meter may be displayed');assert.equal(c.transferEvidence,null);assert.equal(c.electionReady,false);assert.equal(c.transferLimitBytes,undefined);
});
