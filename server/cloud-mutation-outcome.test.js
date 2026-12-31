'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {router,isUnconfirmedMutation}=require('./cloud-router');
test('dispatched mutations with unconfirmed acknowledgement are never replayed or mistaken for ordinary failures',async()=>{
  const state={source:'Supabase',epoch:7,ready:false,cursor:'10',digest:'a'.repeat(64),verifiedAt:123,tables:18,history:[]};
  let revision=11,mode='normal',dispatches=0,writes=0,cas=0;
  const lost=Error('synthetic lost mutation ACK'),pre=Error('synthetic pre-dispatch failure'),readLost=Error('synthetic lost read ACK'),namedLost=Error('synthetic lost named mixed batch ACK');
  const owner={init:async()=>{},transaction:async fn=>{
    if(mode==='pre')throw pre;
    const value=await fn(async sql=>sql.startsWith('SELECT set_config')?[]:[{epoch:'7',revision:String(revision),phase:'active',digest:''}],{
      async query({text}){dispatches++;if(!text.startsWith('SELECT')){writes++;revision++;}return {rows:[{ok:true}]};}
    });
    if(mode==='lost')throw lost;
    if(mode==='readLost')throw readLost;
    if(mode==='namedLost')throw namedLost;
    return value;
  }};
  const peer={init:async()=>{},transaction:async fn=>fn(async()=>[{epoch:'6',revision:'10',phase:'standby',digest:state.digest}])};
  const witness={init:async()=>structuredClone(state),load:async()=>{if(mode==='pre')throw pre;return structuredClone(state);},
    cas:async()=>{cas++;throw Error('unexpected CAS');}};
  const stores={neon:{info:()=>({pressure:'normal'})},supabase:{info:()=>({pressure:'normal'})},d1:{}};
  const r=router({db:{Neon:peer,Supabase:owner},witness,stores,log:()=>{}});
  await r.init();
  mode='lost';
  await assert.rejects(r.query('UPDATE ytmr_phone_layout_v1 SET updated=updated+1',[]),e=>e===lost&&isUnconfirmedMutation(e));
  assert.equal(dispatches,1);assert.equal(writes,1);assert.equal(r.uncertain(),true);assert.equal(cas,0);
  mode='normal';assert.deepEqual(await r.query('SELECT 1'),[{ok:true}]);assert.equal(dispatches,2);
  mode='readLost';await assert.rejects(r.query('SELECT 1'),e=>e===readLost&&!isUnconfirmedMutation(e));
  assert.equal(dispatches,3);assert.equal(writes,1);
  mode='pre';await assert.rejects(r.query('UPDATE ytmr_phone_layout_v1 SET updated=updated+1',[]),e=>e===pre&&!isUnconfirmedMutation(e));
  assert.equal(writes,1);assert.equal(cas,0);assert.equal(isUnconfirmedMutation({code:'mutation_unconfirmed'}),false);
  // The legacy API's named read-shaped calendar operation includes an
  // expiry DELETE before a SELECT. Losing the batch ACK is not a safe read.
  mode='namedLost';
  const before={dispatches,writes,cas};let tracked=0;
  const named=r.named((batch,run)=>{
    tracked++;assert.equal(batch.length,2);
    assert.match(batch[0].sql,/^DELETE FROM ytmr_calendar_v1/);
    assert.match(batch[1].sql,/^SELECT/);
    return run();
  });
  await assert.rejects(named.loadCalendar('1'),e=>e===namedLost&&isUnconfirmedMutation(e));
  assert.equal(tracked,1);assert.equal(dispatches,before.dispatches+2);
  assert.equal(writes,before.writes+1);assert.equal(cas,before.cas);assert.equal(r.uncertain(),true);
});
