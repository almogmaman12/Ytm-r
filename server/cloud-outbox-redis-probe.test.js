'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inspectRedisQueue,probeRedisQueue}=require('./cloud-outbox-redis-probe');
const env={UPSTASH_EMAIL:'fixture@example.invalid',UPSTASH_API_KEY:'fixture',UPSTASH_DATABASE_ID:'test-database',
  UPSTASH_REDIS_REST_URL:'https://fixture.upstash.io',UPSTASH_REDIS_REST_TOKEN:'fixture'};
const meta={database_id:env.UPSTASH_DATABASE_ID,endpoint:'fixture',type:'free',state:'active',auto_upgrade:false,
  primary_region:'us-east-1',all_members:['us-east-1'],read_regions:[],eviction:false,db_eviction:false,consistent:false,
  db_request_limit:500000,db_disk_threshold:256*1024*1024};
const stats={total_monthly_requests:100,current_storage:100};
const budget={configured:true,info:()=>({used:0,limit:500,pressure:'normal'}),run:fn=>fn()};
function fixture({metadata=meta,usage=stats,lostInit=false}={}){
  const requests=[],keys=[];let step=0,record;
  const fetchImpl=async(url,options)=>{
    const u=new URL(url);
    requests.push({url,method:options.method});
    if(u.hostname==='api.upstash.com'){
      assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
      if(u.pathname.includes('/database/')){assert.equal(u.searchParams.get('credentials'),'hide');return {ok:true,json:async()=>metadata};}
      return {ok:true,json:async()=>usage};
    }
    assert.equal(u.hostname,'fixture.upstash.io');
    const [command,script,count,key,action,_id,data]=JSON.parse(options.body);
    assert.equal(command,'EVAL');assert.equal(count,'1');assert.match(key,/^ytmr:queue-probe:[0-9a-f-]+$/);
    assert.notEqual(key,'ytmr:outbox:v1');keys.push(key);step++;
    if(step===1){assert.match(script,/PEXPIRE/);if(lostInit)throw Error('lost acknowledgement');return {ok:true,json:async()=>({result:1})};}
    if(step===2){assert.equal(action,'put');record=data;return {ok:true,json:async()=>({result:'inserted'})};}
    if(step===3){assert.equal(action,'get');return {ok:true,json:async()=>({result:record})};}
    if(step===4||step===5){assert.equal(action,'claim');return {ok:true,json:async()=>({result:step===4?1:0})};}
    if(step===6){assert.equal(action,'settle');return {ok:true,json:async()=>({result:1})};}
    if(step===7){assert.match(script,/PTTL/);return {ok:true,json:async()=>({result:1})};}
    throw Error('Too many commands');
  };
  return {fetchImpl,requests,keys};
}
test('metadata inspection is read-only and rejects mismatch, eviction, read regions, upgrade and uncertain quotas',async()=>{
  const ok=fixture();const info=await inspectRedisQueue({env,fetchImpl:ok.fetchImpl});
  assert.equal(info.eligibleForProbe,true);assert.equal(info.durable,false);assert.equal(ok.requests.length,2);
  assert(ok.requests.every(r=>r.method==='GET'));
  for(const metadata of [{...meta,endpoint:'different'},{...meta,db_eviction:true},{...meta,all_members:['us-east-1','us-east-2']},{...meta,auto_upgrade:true},{...meta,type:'payg'},{...meta,db_request_limit:null}]){
    const bad=fixture({metadata});const result=await inspectRedisQueue({env,fetchImpl:bad.fetchImpl});
    assert.equal(result.eligibleForProbe,false);
  }
  for(const usage of [{...stats,total_monthly_requests:499000},{...stats,current_storage:meta.db_disk_threshold},{...stats,total_monthly_requests:null}]){
    const bad=fixture({usage});assert.equal((await inspectRedisQueue({env,fetchImpl:bad.fetchImpl})).eligibleForProbe,false);
  }
});
test('probe requires explicit request and sufficient budget, isolates synthetic key and never asserts durability',async()=>{
  const f=fixture();
  assert.equal((await probeRedisQueue({env,budget,fetchImpl:f.fetchImpl})).status,'not_requested');
  assert.equal(f.requests.length,0);
  const blocked=fixture();
  assert.equal((await probeRedisQueue({explicit:true,env,budget:{...budget,info:()=>({used:490,limit:500,pressure:'normal'})},fetchImpl:blocked.fetchImpl})).status,'blocked');
  assert.equal(blocked.keys.length,0);
  const result=await probeRedisQueue({explicit:true,env,budget,fetchImpl:f.fetchImpl});
  assert.equal(result.status,'capability_verified');assert.equal(result.cleanup,'verified');assert.equal(result.durable,false);
  assert.equal(result.commands,7);assert.equal(result.estimatedMaxBillableCommands,64);assert.equal(new Set(f.keys).size,1);
  const lost=fixture({lostInit:true});
  const pending=await probeRedisQueue({explicit:true,env,budget,fetchImpl:lost.fetchImpl});
  assert.equal(pending.status,'unverified');assert.equal(pending.commands,1);assert.equal(pending.cleanup,'ttl_or_not_created');
});

test('documented alternate metadata fields give explicit evidence and contradictions block',async()=>{
  const alias={...meta,database_type:'free'};delete alias.type;delete alias.db_eviction;delete alias.read_regions;
  const proved=await inspectRedisQueue({env,fetchImpl:fixture({metadata:alias}).fetchImpl});
  assert.equal(proved.eligibleForProbe,true);
  const alternative={...meta,primary_members:['us-east-1']};delete alternative.all_members;
  assert.equal((await inspectRedisQueue({env,fetchImpl:fixture({metadata:alternative}).fetchImpl})).eligibleForProbe,true);
  const contradictory={...meta,database_type:'Pay as You Go'};
  assert.equal((await inspectRedisQueue({env,fetchImpl:fixture({metadata:contradictory}).fetchImpl})).reason,'free_plan_not_verified');
  const missing={...meta};delete missing.eviction;delete missing.db_eviction;
  assert.equal((await inspectRedisQueue({env,fetchImpl:fixture({metadata:missing}).fetchImpl})).reason,'eviction_metadata_missing');
  assert.equal((await inspectRedisQueue({env,fetchImpl:fixture({metadata:{...meta,read_regions:['us-east-2']}}).fetchImpl})).reason,'single_region_not_verified');
  const noToken={...env};delete noToken.UPSTASH_REDIS_REST_TOKEN;
  assert.equal((await probeRedisQueue({explicit:true,env:noToken,budget,fetchImpl:fixture().fetchImpl})).reason,'data_token_missing');
  assert.equal((await probeRedisQueue({explicit:true,env,budget:{...budget,info:()=>({pressure:'critical'})},fetchImpl:fixture().fetchImpl})).reason,'local_budget_pressure');
});
