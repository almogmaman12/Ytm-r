'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {budget,storage}=require('./cloud-storage');

test('UTC forecast raises pressure before an optional provider exhausts its cap',async()=>{
  let at=Date.parse('2026-12-23T12:00Z');
  const s=budget('Secondary','Test workload',100,true,()=>at);
  assert.equal(s.info().latency,null);
  assert.equal(s.info().pressure,'normal');
  for(let i=0;i<15;i++)s.observe(20);
  assert.equal(s.info().forecast,75);
  assert.equal(s.info().pressure,'watch');
  for(let i=0;i<5;i++)s.observe(20);
  assert.equal(s.info().forecast,100);
  assert.equal(s.info().pressure,'critical');
  await s.run(async()=>{at+=10;});
  assert.equal(s.info().used,21);
  assert.equal(s.info().latency,18);

  at=Date.parse('2026-12-24T00:00Z');
  assert.equal(s.info().used,0);
  assert.equal(s.info().forecast,0);
  assert.equal(s.info().pressure,'normal');
  assert.equal(s.info().latency,null);
});

test('all six provider budgets can account for their workloads',async()=>{
  const at=Date.parse('2026-12-23T12:00Z');
  const env={
    DATABASE_URL:'configured',SUPABASE_DATABASE_URL:'configured',
    CLOUDFLARE_ACCOUNT_ID:'1'.repeat(32),CLOUDFLARE_API_TOKEN:'test',
    CLOUDFLARE_D1_DATABASE_ID:'11111111-1111-1111-1111-111111111111',
    CLOUDFLARE_KV_NAMESPACE_ID:'2'.repeat(32),
    UPSTASH_REDIS_REST_URL:'https://example.upstash.io',UPSTASH_REDIS_REST_TOKEN:'test',
    TURSO_DATABASE_URL:'libsql://example.turso.io',TURSO_AUTH_TOKEN:'test'
  };
  const stores=storage(env,undefined,()=>at);
  assert.deepEqual(Object.keys(stores).sort(),['d1','kv','neon','redis','supabase','turso']);
  for(const provider of Object.values(stores)){
    assert.equal(provider.configured,true);
    await provider.run(async()=>true);
    provider.observe(5);
    assert.equal(provider.info().used,2);
  }
});

test('essential traffic remains countable when optional work is capped or cooling down',async()=>{
  let at=Date.parse('2026-12-23T12:00Z');
  const s=budget('Database','Test workload',2,true,()=>at);
  await assert.rejects(s.run(async()=>{throw Object.assign(Error('Rate limit'),{status:429});}),/unavailable/);
  assert.equal(s.info().status,'cooldown');
  assert.equal(s.info().pressure,'critical');
  await assert.rejects(s.run(async()=>assert.fail('Must be paused')),/paused/);
  s.observe(5);
  s.observe(5);
  assert.equal(s.info().used,3);
  assert.equal(s.info().status,'budget_exhausted');
  at+=86400000;
  await s.run(async()=>true);
  assert.equal(s.info().used,1);
});


test('local optional allowance cannot reset twice when the wall clock crosses UTC midnight backwards',async()=>{
  const first=Date.parse('2026-12-23T23:59Z'),next=Date.parse('2026-12-24T00:00Z');let at=first,calls=0;
  const s=budget('Secondary','Test workload',10,true,()=>at);
  await s.run(async()=>{calls++;});at=next;assert.equal(s.info().used,0);
  await s.run(async()=>{calls++;});await s.meter(async()=>{calls++;});
  assert.equal(s.info().used,2);s.verify();
  at=first;const hold=s.info();assert.equal(hold.clockRollback,true);assert.equal(hold.used,2);
  assert.equal(hold.status,'cooldown');assert.equal(hold.pressure,'watch','clock safety is not a quota failover trigger');assert.equal(hold.blockedUntil,next);assert.equal(hold.verifiedAt,0);
  await assert.rejects(s.run(async()=>{calls++;}),/paused/);
  await assert.rejects(s.meter(async()=>{calls++;}),/budget/);
  s.observe(5);assert.equal(s.info().used,3,'essential traffic remains counted, not blocked');
  at=next;assert.equal(s.info().clockRollback,false);assert.equal(s.info().used,3,'catchup does not reset counted allowance');
  await s.run(async()=>{calls++;});assert.equal(calls,4);assert.equal(s.info().used,4);
  at=next+86400000;assert.equal(s.info().used,0,'genuinely new UTC day still resets');
});

test('D1/KV local counter rollback retains counts and does not overwrite newer measured storage',()=>{
  const first=Date.parse('2026-12-23T23:59Z'),next=Date.parse('2026-12-24T00:00Z');let at=next;
  const stores=storage({CLOUDFLARE_ACCOUNT_ID:'1'.repeat(32),CLOUDFLARE_API_TOKEN:'synthetic',CLOUDFLARE_D1_DATABASE_ID:'11111111-1111-1111-1111-111111111111',CLOUDFLARE_KV_NAMESPACE_ID:'2'.repeat(32)},()=>assert.fail('No provider fetch'),()=>at);
  stores.d1.track({rows_read:10,size_after:200});stores.kv.track({reads:10});
  at=first;stores.d1.track({rows_read:2,size_after:100});stores.kv.track({reads:2});
  assert.deepEqual(stores.d1.counts(),{});assert.deepEqual(stores.kv.counts(),{});
  assert.equal(stores.d1.bytes,200);assert.equal(stores.d1.sizeAt,next);
  at=next;assert.equal(stores.d1.counts().rows_read,12);assert.equal(stores.kv.counts().reads,12);
  at=next+86400000;assert.deepEqual(stores.d1.counts(),{});stores.d1.track({rows_read:1});assert.equal(stores.d1.counts().rows_read,1);
});
