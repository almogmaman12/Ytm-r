'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {initial,ledger,transition}=require('./cloud-ledger');

const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'unit-test'};
const proof={source:'Neon',epoch:9,ready:true,cursor:'9007199254740993',digest:'a'.repeat(64),verifiedAt:1000,tables:18,history:[]};

function database(state,{primary=true}={}){
  let body=state&&JSON.stringify(state);
  const calls=[];
  const witness=ledger(env,()=>{},undefined,async(_url,request)=>{
    const {sql,params}=JSON.parse(request.body);
    calls.push(sql);
    let rows=[];
    if(sql.startsWith('SELECT body')||sql.startsWith('UPDATE ytmr_writer_v1 SET id=id')){
      if(body)rows=[{body}];
    }else if(sql.startsWith('UPDATE ytmr_writer_v1 SET body=')){
      if(body===params[1]){body=params[0];rows=[{id:1}];}
    }else assert.fail('Unexpected witness statement '+sql);
    return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows,meta:{served_by_primary:primary}}]})};
  });
  return {witness,calls};
}

test('boot requires an existing witness and never seeds a missing row',async()=>{
  const primary=database();
  await assert.rejects(primary.witness.init(),{code:'WITNESS_MISSING'});
  assert.deepEqual(primary.calls,['SELECT body FROM ytmr_writer_v1 WHERE id=1']);

  const fallback=database(undefined,{primary:false});
  await assert.rejects(fallback.witness.init(),{code:'WITNESS_MISSING'});
  assert.equal(fallback.calls.length,2);
  assert.match(fallback.calls[1],/^UPDATE .*RETURNING body$/);
  const restored=database(proof,{primary:false});
  assert.deepEqual(await restored.witness.init(),proof);
  assert.equal(restored.calls.length,2);
});

test('empty seed and malformed persisted checkpoint states fail closed',async()=>{
  for(const state of [initial(),{...proof,epoch:1,source:'Supabase'},{...proof,epoch:0},{...proof,epoch:1,ready:false},
    {...proof,source:'__proto__'},{...proof,source:['Neon']},{...proof,digest:''},{...proof,cursor:9007199254740992},
    {...proof,cursor:'9223372036854775808'},{...proof,history:[{from:'Neon',to:'Neon'}]}]){
    await assert.rejects(database(state).witness.load(),{code:'WITNESS_INVALID'});
  }
});

test('a previously sealed first epoch remains compatible without minting an empty seed',async()=>{
  const sealed={...proof,epoch:1};
  const {witness}=database(sealed);
  assert.deepEqual(await witness.init(),sealed);
  const advanced=transition(sealed,'Neon','write_pending',2000);
  assert.equal(advanced.epoch,2);
  assert.deepEqual(await witness.cas(sealed,advanced),advanced);
});

test('only a valid next generation wins ownership and an old CAS cannot replay',async()=>{
  const {witness,calls}=database(proof);
  const handoff=transition(proof,'Supabase','provider_quota',2000);
  handoff.neonQuotaHoldAt=2000;
  for(const next of [{...handoff,epoch:11},{...handoff,ready:true},{...handoff,digest:'b'.repeat(64)},
    {...handoff,history:[]},{...handoff,neonQuotaHoldAt:1000}]){
    await assert.rejects(witness.cas(proof,next),{code:'WITNESS_INVALID'});
  }
  assert.equal(calls.length,0);
  assert.deepEqual(await witness.cas(proof,handoff),handoff);
  await assert.rejects(witness.cas(proof,handoff),/Lost ownership race/);
  const sealed={...handoff,ready:true,cursor:'9007199254740994',digest:'c'.repeat(64),verifiedAt:3000};
  await assert.rejects(witness.cas(handoff,{...sealed,cursor:'9007199254740992'}),{code:'WITNESS_INVALID'});
  await assert.rejects(witness.cas(handoff,{...sealed,neonQuotaHoldAt:3000}),{code:'WITNESS_INVALID'});
  assert.deepEqual(await witness.cas(handoff,sealed),sealed);
  assert.deepEqual(await witness.load(),sealed);
});

test('same-owner writes and a verified repair still advance the epoch',async()=>{
  const {witness}=database(proof);
  const dirty=transition(proof,'Neon','write_pending',2000);
  assert.deepEqual(await witness.cas(proof,dirty),dirty);
  const sealed={...dirty,ready:true,verifiedAt:3000};
  await witness.cas(dirty,sealed);
  const repair=transition(sealed,'Neon','verification_failed',4000);
  repair.history=[{kind:'repair',at:4000,from:'Neon',to:'Supabase',reason:'verification_failed'}];
  assert.deepEqual(await witness.cas(sealed,repair),repair);
});

test('failback clears a quota hold and preserves bounded witness history',async()=>{
  const supabase={...proof,source:'Supabase',neonQuotaHoldAt:1000,history:Array.from({length:24},(_,i)=>({
    kind:'repair',at:1000-i,from:'Supabase',to:'Neon',reason:'verification_failed'
  }))};
  const {witness}=database(supabase);
  const failback=transition(supabase,'Neon','recovered',2000);
  delete failback.neonQuotaHoldAt;
  assert.equal(failback.history.length,24);
  assert.equal(failback.history.at(-1).at,978);
  assert.deepEqual(await witness.cas(supabase,failback),failback);
});
