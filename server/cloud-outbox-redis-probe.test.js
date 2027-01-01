'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inspectRedisQueue,probeRedisQueue,probeRedisArchivePersistence}=require('./cloud-outbox-redis-probe');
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

function archiveFixture({metadata=meta,usage=stats,mutation}={}){
 const calls=[],keys=[],stored=new Map(),state={};
 const fetchImpl=async(url,opts)=>{
   const u=new URL(url);
   if(u.hostname==='api.upstash.com'){assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(u.searchParams.get('credentials')??'hide','hide');return {ok:true,json:async()=>u.pathname.includes('/database/')?metadata:usage};}
   assert.equal(url,env.UPSTASH_REDIS_REST_URL);assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer fixture');assert(opts.signal instanceof AbortSignal);
   const cmd=JSON.parse(opts.body),kind=cmd[0];calls.push(cmd);
   const overridden=await mutation?.(cmd,state,stored);if(overridden!==undefined)return overridden;
   let result;
   if(kind==='SET'){
     const [,key,value,nx,px,ttl]=cmd;assert.match(key,/^ytmr:archive-persistence-probe:[a-f0-9-]{36}$/);assert.match(value,/^synthetic-archive-probe:[a-f0-9-]{36}$/);
     assert.deepEqual([nx,px,ttl],['NX','PX','300000']);state.key=key;state.value=value;keys.push(key);
     if(stored.has(key))result=null;else {stored.set(key,{value,ttl:300000});result='OK';}
   }else if(kind==='WAITAOF'){assert.deepEqual(cmd,['WAITAOF',1,1,1000]);result=[1,1];}
   else if(kind==='GET'){assert.equal(cmd[1],state.key);result=stored.get(cmd[1])?.value??null;}
   else if(kind==='EVAL'){
     const [,script,count,key,value]=cmd;assert.equal(count,'1');assert.match(script,/GET.*~=ARGV\[1\]/);assert.match(script,/PTTL/);assert.match(script,/ttl<=0 or ttl>300000/);assert.match(script,/DEL/);
     const row=stored.get(key);result=row?.value===value&&row.ttl>0&&row.ttl<=300000?1:0;if(result===1)stored.delete(key);
   }else assert.fail('unexpected command');
   return new Response(JSON.stringify({result}));
 };
 return {fetchImpl,calls,keys,stored,state};
}
function archiveInvariant(r){assert.equal(r.durable,false);assert.equal(r.productionEligible,false);assert.equal(r.authorityGranted,false);assert.equal(r.applicationAck,false);}
const jsonReply=result=>new Response(JSON.stringify({result}));
test('archive observation is explicit, free, bounded and does not authorize a durable queue',async()=>{
 for(const explicit of [undefined,false,'true']){const f=archiveFixture();const r=await probeRedisArchivePersistence({explicit,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);assert.equal(r.status,'not_requested');assert.equal(f.calls.length,0);}
 for(const options of [{metadata:{...meta,eviction:true}},{metadata:{...meta,auto_upgrade:true}},{metadata:{...meta,all_members:['us-east-1','us-west-1']}},{usage:{...stats,total_monthly_requests:500000}}]){
   const f=archiveFixture(options);const r=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);assert.equal(r.status,'blocked');assert.equal(f.calls.length,0);
 }
 for(const b of [{},{...budget,info:()=>({used:495,limit:500,pressure:'normal'})},{...budget,info:()=>({used:null,limit:500,pressure:'normal'})}]){
   const f=archiveFixture();const r=await probeRedisArchivePersistence({explicit:true,env,budget:b,fetchImpl:f.fetchImpl});archiveInvariant(r);assert.equal(r.status,'blocked');assert.equal(f.calls.length,0);
 }
 const f=archiveFixture(),r=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);
 assert.equal(r.status,'persistence_observed');assert.equal(r.cleanup,'verified');assert.equal(r.commands,4);assert.equal(r.estimatedMaxBillableCommands,7);assert.equal(r.persistenceObserved,true);assert.equal(r.readback,true);
 assert.deepEqual(f.calls.map(x=>x[0]),['SET','WAITAOF','GET','EVAL']);assert.equal(f.stored.size,0);assert(!JSON.stringify(r).includes(f.state.key));assert(!JSON.stringify(r).includes(f.state.value));assert(!JSON.stringify(r).includes('fixture'));
});
test('archive observation distinguishes short, malformed, rejected or oversized replies without retry',async()=>{
 for(const [value,reason] of [[[1,0],'persistence_ack_short'],[[0,1],'persistence_ack_short'],[[2,1],'persistence_reply_invalid'],[['1',1],'persistence_reply_invalid'],[[1,0.5],'persistence_reply_invalid'],[[1,-1],'persistence_reply_invalid'],[[1],'persistence_reply_invalid']]){
   const f=archiveFixture({mutation:cmd=>cmd[0]==='WAITAOF'?jsonReply(value):undefined});
   const r=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);assert.equal(r.status,'unverified');assert.equal(r.reason,reason);assert.deepEqual(f.calls.map(x=>x[0]),['SET','WAITAOF','EVAL']);assert.equal(f.stored.size,0);
 }
 for(const [response,reason] of [[()=>new Response('rejected',{status:400}),'command_rejected'],[()=>new Response('unavailable',{status:429}),'persistence_unconfirmed'],[()=>new Response('x'.repeat(4097)),'persistence_unconfirmed']]){
   const f=archiveFixture({mutation:cmd=>cmd[0]==='WAITAOF'?response():undefined});const r=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);assert.equal(r.reason,reason);assert.equal(r.status,'unverified');assert.equal(f.calls.length,3);assert.equal(f.stored.size,0);
 }
});
test('archive probe never touches a collision, cleans own ambiguous SET only, and leaves mismatched or nonexpiring keys alone',async()=>{
 const collision=archiveFixture({mutation:cmd=>cmd[0]==='SET'?jsonReply(null):undefined});
 const c=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:collision.fetchImpl});archiveInvariant(c);assert.equal(c.reason,'synthetic_key_collision');assert.equal(c.commands,1);assert.equal(collision.calls.length,1);
 const uncertain=archiveFixture({mutation:(cmd,state,store)=>{if(cmd[0]==='SET'){store.set(cmd[1],{value:cmd[2],ttl:300000});throw Error('lost acknowledgement');}}});
 const u=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:uncertain.fetchImpl});archiveInvariant(u);assert.equal(u.status,'unverified');assert.equal(u.cleanup,'verified');assert.deepEqual(uncertain.calls.map(x=>x[0]),['SET','EVAL']);assert.equal(uncertain.stored.size,0);
 const denied=archiveFixture();const noSend=await probeRedisArchivePersistence({explicit:true,env,budget:{...budget,run:()=>{throw Error('local budget rejected');}},fetchImpl:denied.fetchImpl});archiveInvariant(noSend);assert.equal(noSend.commands,0);assert.equal(denied.calls.length,0);
 for(const row of [{value:'different',ttl:300000},{ttl:-1},{ttl:300001}]){
   const f=archiveFixture({mutation:(cmd,state,store)=>{if(cmd[0]==='GET'){store.set(state.key,{value:state.value,...row});}}});
   const r=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);assert.notEqual(r.status,'persistence_observed');assert.equal(r.cleanup,'unconfirmed');assert.equal(f.stored.size,1);assert.equal(f.calls.length,4);
 }
 const lostClean=archiveFixture({mutation:cmd=>{if(cmd[0]==='EVAL')throw Error('lost cleanup ack');}});const a=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:lostClean.fetchImpl});archiveInvariant(a);assert.equal(a.status,'cleanup_pending');assert.equal(a.readback,true);assert.equal(a.commands,4);
});

test('archive probe pins the inspected endpoint and token even if the caller changes configuration during metadata inspection',async()=>{
 const mutable={...env},f=archiveFixture();
 const r=await probeRedisArchivePersistence({explicit:true,env:mutable,budget,fetchImpl:async(url,opts)=>{
   if(url.startsWith('https://api.upstash.com/')){mutable.UPSTASH_REDIS_REST_URL='https://different.upstash.io';mutable.UPSTASH_REDIS_REST_TOKEN='different-token';}
   return f.fetchImpl(url,opts);
 }});
 archiveInvariant(r);assert.equal(r.status,'persistence_observed');assert.equal(f.calls.length,4);
});

test('archive probe closes even non-Error provider rejections and never retries a dispatched operation',async()=>{
 const before=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:async()=>{throw null;}});
 archiveInvariant(before);assert.equal(before.status,'blocked');assert.equal(before.reason,'metadata_unavailable');
 const f=archiveFixture({mutation:cmd=>{if(cmd[0]==='WAITAOF')throw null;}});
 const r=await probeRedisArchivePersistence({explicit:true,env,budget,fetchImpl:f.fetchImpl});archiveInvariant(r);
 assert.equal(r.status,'unverified');assert.equal(r.cleanup,'verified');assert.deepEqual(f.calls.map(x=>x[0]),['SET','WAITAOF','EVAL']);
});
