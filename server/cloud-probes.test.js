'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCloudProbes}=require('./cloud-probes');

test('optional connectivity checks are metered and yield to quota pressure',async()=>{
 const env={
  CLOUDFLARE_ACCOUNT_ID:'1'.repeat(32),
  CLOUDFLARE_API_TOKEN:'token',
  CLOUDFLARE_D1_DATABASE_ID:'11111111-1111-1111-1111-111111111111',
  CLOUDFLARE_KV_NAMESPACE_ID:'2'.repeat(32),
  UPSTASH_REDIS_REST_URL:'https://test.upstash.io',
  TURSO_DATABASE_URL:'libsql://test.turso.io',
  DATABASE_URL:'unused'
 };
 const meterCalls=[],fetchCalls=[],usage=[];
 function store(name,options={}){
  return {meter:fn=>{meterCalls.push(name);return fn();},info:()=>({pressure:'normal'}),...options};
 }
 const stores={
  d1:store('d1',{track:meta=>usage.push(meta.rows_read)}),
  kv:store('kv',{deferOptional:true}),
  redis:store('redis',{info:()=>({pressure:'critical'})}),
  turso:store('turso',{meter:()=>{throw Error('Budget changed');}})
 };
 const fetchImpl=async url=>{
  fetchCalls.push(url);
  return {ok:true,json:async()=>({success:true,result:[{success:true,results:[{ok:1}],meta:{rows_read:1}}]})};
 };
 const probes=createCloudProbes(env,fetchImpl,stores);
 const [report,joined]=await Promise.all([probes.probe(),probes.probe()]);
 assert.equal(report,joined);
 assert.deepEqual(report.providers,{supabase:'not_configured',d1:'connected',kv:'pending',redis:'pending',turso:'pending'});
 assert.deepEqual(meterCalls,['d1']);
 assert.deepEqual(usage,[1]);
 assert.equal(fetchCalls.length,1);
 assert.match(fetchCalls[0],/\/d1\/database\//);
 assert.equal(await probes.probe(),report);
});

test('optional rate-limit cooldown honors retry-after without reporting a provider outage',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,0,1)});
 const hour=3600000;
 const env={UPSTASH_REDIS_REST_URL:'https://test.upstash.io'};
 let attempts=0;
 const probes=createCloudProbes(env,async()=>{
  attempts++;
  if(attempts===1)return {ok:false,status:429,headers:new Headers({'retry-after':'7200'})};
  return {ok:true,status:200,json:async()=>({result:'PONG'})};
 });
 assert.equal((await probes.probe()).providers.redis,'pending');
 t.mock.timers.tick(hour);
 assert.equal((await probes.probe()).providers.redis,'pending');
 assert.equal(attempts,1);
 t.mock.timers.tick(hour);
 assert.equal((await probes.probe()).providers.redis,'connected');
 assert.equal(attempts,2);
});
