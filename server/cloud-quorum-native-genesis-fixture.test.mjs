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

import {createIsolatedNativeGenesisVoter} from './cloud-quorum-native-genesis-fixture.mjs';
test('native SQLite and embedded PostgreSQL enforce one exact immutable pin despite concurrency and rejected DML',async t=>{
 const base=lineage(),instances={},stores={};
 for(const v of voters){const f=instances[v.domain]=await createIsolatedNativeGenesisVoter({engine:v.domain==='Supabase'?'pglite':'sqlite',namespace:NS,generation:GEN,voters,domain:v.domain,...base,legacyReceiptDigest});t.after(()=>f.close());stores[v.domain]=f.adapter();}
 const make=()=>createIsolatedGenesisPin({namespace:NS,generation:GEN,voters,stores,legacyReceiptDigest,...base,verifyRetired:async()=>({...base,legacyReceiptDigest}),timeoutMs:8000});
 const a=make(),b=make(),r=await Promise.all([a.pin(),b.pin()]);assert(r.every(x=>x.status==='genesis_pinned_fixture'));assert(r.every(x=>x.authorityGranted===false));
 for(const v of voters){const s=stores[v.domain],before=isolatedGenesisVoterEmpty({namespace:NS,generation:GEN,voters,domain:v.domain}),pinned=await s.read();
  assert.notEqual(pinned,before);assert.equal(await s.cas(before,pinned),false);
  await assert.rejects(s.cas(pinned,before),/exact immutable/);
  await assert.rejects(s.cas(before,pinned+' '),/exact immutable/);
  for(const probe of ['delete','reset','modifyPin','replace',...(v.domain==='Supabase'?['truncate']:[])])
   await assert.rejects(instances[v.domain].probeMutation(probe),/immutable pin/);
  assert.equal(await instances[v.domain].adapter().read(),pinned);
 }
 const fresh=make();assert.equal((await fresh.verify()).status,'genesis_pinned_fixture');
});
test('native adapter rejects malformed lineage before initializing a fixture',async()=>{
 const base=lineage();
 await assert.rejects(createIsolatedNativeGenesisVoter({engine:'sqlite',namespace:NS,generation:GEN,voters,domain:'Cloudflare',...base,legacyReceiptDigest,bootstrapMarker:'{}'}),/lineage invalid/);
 await assert.rejects(createIsolatedNativeGenesisVoter({engine:'sqlite',namespace:NS,generation:GEN,voters,domain:'Supabase',...base,legacyReceiptDigest}),/engine does not match/);
});
