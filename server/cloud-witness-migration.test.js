'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createWitnessMigration}=require('./cloud-witness-migration');
const {ledger,transition}=require('./cloud-ledger');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'fixture-only'};
const state={source:'Supabase',epoch:9,ready:true,cursor:'9007199254740993',digest:'a'.repeat(64),verifiedAt:1000,tables:18,history:[],neonQuotaHoldAt:999};
const portable={epoch:'9',revision:state.cursor,digest:'b'.repeat(64),schema:1,tables:18};
function fixture(t,{initial=state}={}){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE ytmr_writer_v1 (id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
  if(initial!==null)db.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
  let fault='',locked=false,peerUnavailable=false,changes=0,casAttempts=0,reads=0,lastCandidate;
  let e={Neon:{legacy:{epoch:'9',revision:state.cursor,digest:state.digest,phase:'standby'},portable:{...portable}},
    Supabase:{legacy:{epoch:'9',revision:state.cursor,digest:state.digest,phase:'frozen'},portable:{...portable}}};
  const raw=()=>db.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get()?.body;
  const old=ledger(env,()=>{},undefined,async(_url,request)=>{
    const {sql,params}=JSON.parse(request.body);
    // The real old ledger parser/CAS against actual SQLite, not a string
    // simulation. All HTTP calls are stubbed locally.
    const rows=db.prepare(sql).all(...params);
    return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows,meta:{served_by_primary:true}}]})};
  });
  const witness={
    async loadRaw(){reads++;if(fault==='unavailable')throw Error('fixture unavailable');return raw();},
    async casRaw(expected,next){
      casAttempts++;assert(locked,'CAS requires both guard locks');lastCandidate=next;
      if(fault==='race'){
        const winner=transition(state,state.source,'write_pending',2000);
        db.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(winner));
      }
      if(fault==='lost_before')throw Error('fixture ACK lost before commit');
      const rows=db.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1 AND body=? RETURNING id').all(next,expected);
      changes+=rows.length;
      if(fault==='lost_after')throw Error('fixture ACK lost after commit');
      if(fault==='lost_and_down'){fault='unavailable';throw Error('fixture ACK lost and unavailable');}
      return rows.length===1;
    }
  };
  const withSealedPair=async(s,fn,{confirmAuthority})=>{
    if(peerUnavailable)throw Error('Peer unavailable');
    assert.deepEqual(s,state);assert.equal(await confirmAuthority(),true);
    assert(!locked);locked=true;
    try{return await fn(structuredClone(e));}finally{locked=false;}
  };
  const make=()=>createWitnessMigration({witness,withSealedPair,nonce:()=> 'c'.repeat(64),now:()=>2000});
  return {db,old,raw,make,fault:f=>{fault=f;},peerUnavailable:value=>{peerUnavailable=value;},
    modifyEvidence:fn=>fn(e),reads:()=>reads,candidate:()=>lastCandidate,changes:()=>changes,attempts:()=>casAttempts};
}
async function confirmed(bridge){const p=await bridge.preview();const {source,epoch,cursor,legacyDigest,portableDigest}=p;return {confirmation:true,source,epoch,cursor,legacyDigest,portableDigest};}
test('exact same-row v2 migration rejects actual v1 loader and stale legacy CAS, never activates',async t=>{
  const f=fixture(t),b=f.make();
  assert.deepEqual(await f.old.load(),state);
  const c=await confirmed(b);
  assert.equal(f.attempts(),0);
  assert.deepEqual(await b.migrate(c),{status:'migrated_read_only',source:'Supabase',epoch:'10',eligible:false});
  assert.equal(f.changes(),1);assert.equal(f.attempts(),1);
  const parsed=JSON.parse(f.raw());assert.equal(parsed.version,2);assert.equal(parsed.ready,false);
  assert.equal(parsed.legacyBody,JSON.stringify(state));assert.deepEqual(parsed.portable,portable);
  await assert.rejects(f.old.init(),{code:'WITNESS_INVALID'});
  await assert.rejects(f.old.cas(state,transition(state,state.source,'write_pending',2001)),/Lost ownership race/);
  assert.deepEqual(await f.make().boot(),{status:'migration_read_only',source:'Supabase',epoch:'10',eligible:false});
  assert.deepEqual(Object.keys(b).sort(),['boot','eligible','migrate','preview']);
  assert.equal((await b.migrate(c)).status,'blocked');assert.equal(f.attempts(),1);
});
test('requires explicit exact confirmation and rejects mismatched canonical/native guards',async t=>{
  const f=fixture(t),b=f.make(),c=await confirmed(b);
  assert.equal((await b.migrate({...c,confirmation:false})).reason,'explicit_confirmation_required');
  assert.equal((await b.migrate({...c,portableDigest:'d'.repeat(64)})).reason,'stale_confirmation');
  f.modifyEvidence(e=>e.Neon.portable.digest='d'.repeat(64));
  assert.equal((await b.migrate(c)).status,'blocked');
  f.modifyEvidence(e=>{e.Neon.portable.digest=portable.digest;e.Neon.legacy.phase='active';});
  assert.equal((await b.migrate(c)).status,'blocked');
  f.modifyEvidence(e=>{e.Neon.legacy.phase='standby';e.Neon.legacy.revision='9007199254740992';});
  assert.equal((await b.migrate(c)).status,'blocked');
  assert.equal(f.attempts(),0);assert.equal(f.raw(),JSON.stringify(state));
});
test('lost ACK after actual CAS commit is confirmed by exact primary read, never replay',async t=>{
  const f=fixture(t),b=f.make(),c=await confirmed(b);
  f.fault('lost_after');assert.equal((await b.migrate(c)).status,'migrated_read_only');
  assert.equal(f.changes(),1);assert.equal(f.attempts(),1);
  await assert.rejects(f.old.load(),{code:'WITNESS_INVALID'});
});
test('lost ACK before commit or stale legacy race remains unconfirmed and no retry',async t=>{
  for(const mode of ['lost_before','race']){
    const f=fixture(t),b=f.make(),c=await confirmed(b);f.fault(mode);
    assert.equal((await b.migrate(c)).status,'unconfirmed');
    assert.equal(f.attempts(),1);assert.equal(f.changes(),0);
    assert.equal(JSON.parse(f.raw()).version,undefined);
  }
});
test('lost commit ACK plus unavailable witness is unconfirmed until cold read and guard revalidation',async t=>{
  const f=fixture(t),b=f.make(),c=await confirmed(b);f.fault('lost_and_down');
  assert.equal((await b.migrate(c)).status,'unconfirmed');
  assert.equal(f.attempts(),1);assert.equal(f.changes(),1);
  await assert.rejects(b.boot(),/fixture unavailable/);
  f.fault('');f.peerUnavailable(true);await assert.rejects(f.make().boot(),/Peer unavailable/);
  f.peerUnavailable(false);assert.equal((await f.make().boot()).status,'migration_read_only');
  assert.equal(f.attempts(),1);
});
test('dirty, empty, missing or malformed old witness never seeds or migrates',async t=>{
  for(const initial of [null,{...state,ready:false},{...state,digest:''},{...state,epoch:'9'},{...state,tables:17},{...state,extra:1}]){
    const f=fixture(t,{initial}),b=f.make();
    await assert.rejects(b.preview());
    assert.equal((await b.migrate({confirmation:true,source:state.source,epoch:'9',cursor:state.cursor,legacyDigest:state.digest,portableDigest:portable.digest})).status,'blocked');
    assert.equal(f.attempts(),0);
  }
});
test('in-process observed v2 rejects a witness rollback; cold recovery caveat is explicitly verified',async t=>{
  const f=fixture(t),b=f.make(),c=await confirmed(b);
  await b.migrate(c);
  f.db.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(state));
  await assert.rejects(b.boot(),/Migration witness changed/);
  // Cold v1 parser has no durable retirement evidence. A restored witness can
  // look valid, therefore this experiment is NOT eligible for activation.
  assert.deepEqual(await f.old.init(),state);
  assert.equal((await f.make().boot()).status,'legacy_read_only');
});
test('cold v2 read rejects canonical data drift and malformed migration metadata',async t=>{
  const f=fixture(t),b=f.make(),c=await confirmed(b);await b.migrate(c);
  f.modifyEvidence(e=>{e.Neon.portable.digest='d'.repeat(64);e.Supabase.portable.digest='d'.repeat(64);});
  await assert.rejects(f.make().boot(),/Migration canonical data changed/);
  f.modifyEvidence(e=>{e.Neon.portable.digest=portable.digest;e.Supabase.portable.digest=portable.digest;});
  const v=JSON.parse(f.raw());v.epoch='9';
  f.db.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(v));
  await assert.rejects(f.make().boot(),/Migration epoch mismatch/);
});
