import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createIsolatedGenesisPin,isolatedGenesisVoterEmpty,isolatedGenesisVoterContract as transport} from './cloud-quorum-genesis-pin.mjs';
const NS='a'.repeat(64),GEN='b'.repeat(64),legacyReceiptDigest='c'.repeat(64);
const voters=['Cloudflare','Supabase','Turso'].map((domain,i)=>({domain,id:String(i+1).repeat(64)}));
const hash=x=>createHash('sha256').update(x).digest('hex');
function lineage(label='real synthetic seal'){
 const cp={revision:'9007199254740993',digest:hash(label),schema:1,tables:18};
 const legacy={migrationId:'d'.repeat(64),witnessDigest:'e'.repeat(64),migrationWitnessDigest:'f'.repeat(64),retiredWitnessDigest:'9'.repeat(64),source:'Supabase',epoch:'19',checkpoint:cp};
 const retirement={namespace:NS,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:hash(n+label)}]))};
 const raw=JSON.stringify({version:3,namespace:NS,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null});
 return {genesisRaw:raw,bootstrapMarker:JSON.stringify({version:0,namespace:NS,phase:'bootstrap_ready',beforeDigest:legacy.retiredWitnessDigest,afterDigest:hash(raw)})};
}
function fixture(t){
 const table={},stores={};
 for(const v of voters){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const empty=isolatedGenesisVoterEmpty({namespace:NS,generation:GEN,voters,domain:v.domain});db.exec('CREATE TABLE voter(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');db.prepare('INSERT INTO voter VALUES(1,?)').run(empty);
  let offline=false,hang=false,lost=false,late=false,releaseLate=null,calls=0,commits=0,reads=0,hook=null;
  const get=()=>db.prepare('SELECT raw FROM voter WHERE id=1').get().raw;
  stores[v.domain]={namespace:NS,generation:GEN,membershipDigest:JSON.parse(empty).membershipDigest,voterId:v.id,failureDomain:v.domain,transport,productionEligible:false,
   async read(){reads++;if(hang)return new Promise(()=>{});if(offline)throw Error('offline');if(hook){const h=hook;hook=null;h();}return get();},
   async cas(before,after){calls++;if(offline)throw Error('offline');if(late){late=false;await new Promise(resolve=>releaseLate=resolve);}const changed=db.prepare('UPDATE voter SET raw=? WHERE id=1 AND raw=?').run(after,before).changes===1;if(changed)commits++;if(lost){lost=false;throw Error('lost ACK');}return changed;}};
  table[v.domain]={get,empty,offline:x=>offline=x,hang:x=>hang=x,lose:()=>lost=true,delay:()=>late=true,release:()=>releaseLate?.(),restore:()=>db.prepare('UPDATE voter SET raw=?').run(empty),corrupt:raw=>db.prepare('UPDATE voter SET raw=?').run(raw),onRead:fn=>hook=fn,calls:()=>calls,commits:()=>commits,reads:()=>reads};
 }
 const base=lineage();
 const make=(options={})=>createIsolatedGenesisPin({namespace:NS,generation:GEN,voters,stores,legacyReceiptDigest,...base,verifyRetired:async()=>({...base,legacyReceiptDigest}),...options});
 return {make,table,stores,base};
}
test('two distinct native durable CAS votes suffice for this exact genesis, never a writer grant',async t=>{
 const f=fixture(t);f.table.Turso.offline(true);
 const a=f.make(),res=await a.pin();assert.equal(res.status,'genesis_pinned_fixture');assert.equal(res.confirmed,2);assert.equal(res.productionEligible,false);assert.equal(res.authorityGranted,false);
 assert.equal(f.table.Cloudflare.commits(),1);assert.equal(f.table.Supabase.commits(),1);assert.equal(f.table.Turso.commits(),0);
 assert.equal((await a.verify()).status,'genesis_pinned_fixture');
 f.table.Supabase.offline(true);assert.equal((await a.verify()).status,'blocked');
});
test('one hanging voter cannot block the exact two responsive voters',async t=>{
 const f=fixture(t);f.table.Turso.hang(true);const r=await f.make({timeoutMs:200}).pin();
 assert.equal(r.status,'genesis_pinned_fixture');assert.equal(r.confirmed,2);assert.equal(f.table.Turso.calls(),0);
});
test('lost CAS acknowledgement is confirmed by exact native readback, not replayed',async t=>{
 const f=fixture(t);f.table.Cloudflare.lose();f.table.Turso.offline(true);
 assert.equal((await f.make().pin()).status,'genesis_pinned_fixture');assert.equal(f.table.Cloudflare.calls(),1);assert.equal(f.table.Cloudflare.commits(),1);
 assert.equal((await f.make().verify()).status,'genesis_pinned_fixture');assert.equal(f.table.Cloudflare.calls(),1);
});
test('concurrent identical pins have one durable slot commit per voter',async t=>{
 const f=fixture(t),a=f.make(),b=f.make();const r=await Promise.all([a.pin(),b.pin()]);assert(r.every(x=>x.status==='genesis_pinned_fixture'));
 for(const v of voters)assert.equal(f.table[v.domain].commits(),1);
});
test('even conflicting trusted fixture proposals cannot both acquire a majority',async t=>{
 const f=fixture(t),other=lineage('different synthetic seal');
 const a=f.make(),b=f.make({...other,verifyRetired:async()=>({...other,legacyReceiptDigest})});
 const r=await Promise.all([a.pin(),b.pin()]);
 assert(r.filter(x=>x.status==='genesis_pinned_fixture').length<=1);
 const counts=new Map();
 for(const v of voters){const x=JSON.parse(f.table[v.domain].get());if(x.phase==='pinned')counts.set(x.pin,(counts.get(x.pin)||0)+1);}
 assert([...counts.values()].filter(n=>n>=2).length<=1);
 const again=await b.pin();if(r[0].status==='genesis_pinned_fixture')assert.equal(again.status,'blocked');
});
test('observed rollback or malformed voter fails closed; a cold wrapper cannot claim no-restore proof',async t=>{
 const f=fixture(t),a=f.make();assert.equal((await a.pin()).status,'genesis_pinned_fixture');
 f.table.Cloudflare.restore();assert.equal((await a.verify()).reason,'voter_conflict');
 // Cold process does not discover arbitrary rollback from absence alone.
 // It still cannot return another pin because pinned genesis is unique and
 // the two existing immutable voter records would conflict.
 const other=lineage('different synthetic seal');assert.equal((await f.make({...other,verifyRetired:async()=>({...other,legacyReceiptDigest})}).pin()).reason,'voter_conflict');
 f.table.Cloudflare.corrupt('{"bad":true}');assert.equal((await f.make().verify()).reason,'voter_conflict');
});
test('no writes without exact currently verified retired lineage; changed postproof never reports pin confirmation',async t=>{
 const f=fixture(t);assert.equal((await f.make({verifyRetired:async()=>null}).pin()).reason,'retirement_unconfirmed');
 for(const v of voters)assert.equal(f.table[v.domain].calls(),0);
 let calls=0;const a=f.make({verifyRetired:async()=>++calls===1?({...f.base,legacyReceiptDigest}):null});assert.equal((await a.pin()).reason,'retirement_unconfirmed');
 assert.equal(f.table.Cloudflare.commits(),1,'exact inert pins may persist without authority grant');
 assert.equal((await a.verify()).status,'blocked');
});
test('verifier never writes, membership and legacy marker must be exact',async t=>{
 const f=fixture(t);assert.equal((await f.make().verify()).reason,'quorum_unconfirmed');
 for(const v of voters)assert.equal(f.table[v.domain].calls(),0);
 assert.throws(()=>f.make({voters:[voters[0],{...voters[0],id:'8'.repeat(64)},voters[2]]}));
 assert.throws(()=>f.make({stores:{...f.stores,Turso:{...f.stores.Turso,failureDomain:'Cloudflare'}}}));
 assert.throws(()=>f.make({bootstrapMarker:JSON.stringify({...JSON.parse(f.base.bootstrapMarker),afterDigest:'0'.repeat(64)})}));
});

test('sticky known conflict blocks even after the conflicting voter becomes unreachable',async t=>{
 const f=fixture(t),a=f.make();assert.equal((await a.pin()).status,'genesis_pinned_fixture');
 f.table.Cloudflare.restore();assert.equal((await a.verify()).reason,'voter_conflict');
 f.table.Cloudflare.offline(true);assert.equal((await a.verify()).reason,'voter_conflict');assert.equal((await a.pin()).reason,'voter_conflict');
});
test('timed out CAS cannot be dispatched again by the same pin instance',async t=>{
 const f=fixture(t),a=f.make({timeoutMs:400});f.table.Cloudflare.delay();f.table.Turso.offline(true);
 assert.equal((await a.pin()).status,'blocked');assert.equal(f.table.Cloudflare.calls(),1);
 assert.equal((await a.pin()).status,'blocked');assert.equal(f.table.Cloudflare.calls(),1);
 f.table.Cloudflare.release();await Promise.resolve();await Promise.resolve();
 assert.equal((await a.verify()).status,'genesis_pinned_fixture');assert.equal(f.table.Cloudflare.calls(),1);
});
test('retirement proof must bind receipt digest and marker, not just genesis raw',async t=>{
 const f=fixture(t);
 for(const invalid of [f.base.genesisRaw,{...f.base,legacyReceiptDigest:'0'.repeat(64)},{...f.base,legacyReceiptDigest,bootstrapMarker:'wrong'}]){
  assert.equal((await f.make({verifyRetired:async()=>invalid}).pin()).reason,'retirement_unconfirmed');
 }
 for(const v of voters)assert.equal(f.table[v.domain].calls(),0);
});
test('retained committed lineage can only verify an existing immutable pin, never create one',async t=>{
 const f=fixture(t);let committedReads=0,retiredReads=0;
 const proof=()=>({...f.base,legacyReceiptDigest});
 const options={verifyRetired:async()=>{retiredReads++;throw Error('genesis phase advanced');},verifyCommitted:async()=>{committedReads++;return proof();}};
 const reader=f.make(options);
 assert.equal((await reader.pin()).status,'blocked');assert.equal(retiredReads,1);assert.equal(committedReads,0);
 assert.equal((await reader.verify()).reason,'quorum_unconfirmed');assert.equal(committedReads,1);
 for(const v of voters)assert.equal(f.table[v.domain].calls(),0);
 assert.equal((await f.make().pin()).status,'genesis_pinned_fixture');
 const confirmed=await reader.verify();assert.equal(confirmed.status,'genesis_pinned_fixture');assert.equal(confirmed.authorityGranted,false);assert.equal(confirmed.productionEligible,false);assert.equal(committedReads,3);
 assert.equal((await reader.pin()).status,'blocked');assert.equal(committedReads,3);
 for(const v of voters)assert.equal(f.table[v.domain].calls(),1);
 let count=0;assert.equal((await f.make({...options,verifyCommitted:async()=>++count===1?proof():null}).verify()).reason,'retirement_unconfirmed');
 assert.throws(()=>f.make({verifyCommitted:true}),/unavailable/);
});
test('whole supplier loss differs from two surviving logical voters in one supplier group',async t=>{
 const {default:domainModel}=await import('./cloud-failure-domains.js');
 const f=fixture(t);assert.equal((await f.make().pin()).status,'genesis_pinned_fixture');
 for(const domain of ['Supabase','Turso'])f.table[domain].offline(true);
 const correlated=domainModel.coordinationFailureModel({unavailableSupplierGroups:['Supabase group']});
 assert.equal(correlated.logicalQuorum,false);
 const blocked=await f.make().verify();assert.equal(blocked.status,'blocked');assert.equal(blocked.confirmed,1);assert.equal(blocked.authorityGranted,false);
 for(const domain of ['Supabase','Turso'])f.table[domain].offline(false);
 f.table.Cloudflare.offline(true);
 const surviving=domainModel.coordinationFailureModel({unavailableSupplierGroups:['Cloudflare']});
 assert.equal(surviving.logicalQuorum,true);assert.equal(surviving.supplierIndependenceVerified,false);
 const logical=await f.make().verify();assert.equal(logical.status,'genesis_pinned_fixture');assert.equal(logical.confirmed,2);assert.equal(logical.authorityGranted,false);
 for(const v of voters)assert.equal(f.table[v.domain].calls(),1);
});
