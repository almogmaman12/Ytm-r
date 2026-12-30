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

import {createIsolatedDecreeAcceptor,createIsolatedSingleDecree} from './cloud-quorum-single-decree-fixture.mjs';
import {createIsolatedNativeGenesisVoter} from './cloud-quorum-native-genesis-fixture.mjs';
function candidate(raw,target,id){
 const old=JSON.parse(raw);
 return JSON.stringify({...old,index:'2',phase:'pending',epoch:'21',owner:target,transfer:{id:hash(id),from:null,target,priorEpoch:old.epoch,checkpoint:old.checkpoint}});
}
async function fixture(t){
 const proof={...lineage(),legacyReceiptDigest},config={namespace:NS,generation:GEN,voters,...proof},pins={},holders={},acceptors={};
 for(const v of voters){
  const g=await createIsolatedNativeGenesisVoter({engine:v.domain==='Supabase'?'pglite':'sqlite',...config,domain:v.domain});t.after(()=>g.close());pins[v.domain]=g.adapter();
  const x=holders[v.domain]=createIsolatedDecreeAcceptor({...config,domain:v.domain});t.after(()=>x.close());acceptors[v.domain]=x.adapter();
 }
 const verifyRetired=async()=>proof;
 const pin=createIsolatedGenesisPin({...config,stores:pins,verifyRetired});assert.equal((await pin.pin()).status,'genesis_pinned_fixture');
 const make=(options={})=>createIsolatedSingleDecree({...config,acceptors,verifyRetired,verifyGenesisPin:()=>pin.verify(),...options});
 const a=candidate(proof.genesisRaw,'Supabase','a'),b=candidate(proof.genesisRaw,'Turso','b');
 return {make,holders,acceptors,a,b,proof,config,pin};
}
test('concurrent conflicting proposers, restart adopts highest accepted value',async t=>{
 const f=await fixture(t),r=await Promise.all([f.make().propose(f.a,'1'),f.make().propose(f.b,'1')]);
 const decided=r.filter(x=>x.status==='decided_fixture');assert(new Set(decided.map(x=>x.value)).size<=1);
 const prior=decided[0]?.value,proposal=prior===f.a?f.b:f.a;
 const fresh=await f.make().propose(proposal,'2');assert.equal(fresh.status,'decided_fixture');if(prior){assert.equal(fresh.value,prior);assert.equal(fresh.adopted,true);}assert.equal(fresh.authorityGranted,false);assert.equal(fresh.productionEligible,false);
});
test('lost prepare ACK and lost accept ACK are recovered exactly, one voter offline',async t=>{
 const f=await fixture(t);f.holders.Turso.offline(true);f.holders.Cloudflare.loseNextAck('prepare');f.holders.Supabase.loseNextAck('accept');
 const r=await f.make().propose(f.a,'1');assert.equal(r.status,'decided_fixture');assert.equal(r.accepted.length,2);
 // Fresh adapters share independently held native state; no process
 // persistence is asserted by these in-memory test stores.
 const acceptors=Object.fromEntries(voters.map(v=>[v.domain,f.holders[v.domain].adapter()]));
 const fresh=await f.make({acceptors}).propose(f.b,'2');assert.equal(fresh.value,f.a);
});
test('minority cannot decide; later quorum adopts intersecting highest minority accepted',async t=>{
 const f=await fixture(t),acceptors={...f.acceptors};
 for(const domain of ['Supabase','Turso'])acceptors[domain]={...acceptors[domain],async accept(){throw Error('offline for accept');}};
 const r=await f.make({acceptors}).propose(f.a,'1');assert.equal(r.reason,'accept_quorum_unconfirmed');
 const stored=JSON.parse(await f.acceptors.Cloudflare.read());assert.equal(stored.accepted.value,f.a);
 f.holders.Turso.offline(true);const recovered=await f.make().propose(f.b,'2');assert.equal(recovered.status,'decided_fixture');assert.equal(recovered.value,f.a);
 f.holders.Supabase.offline(true);assert.equal((await f.make().propose(f.b,'3')).status,'blocked');
});
test('native acceptors reject stale ballots, same ballot different value and non-next/dirty transition',async t=>{
 const f=await fixture(t),r=await f.make().propose(f.a,'5');assert.equal(r.status,'decided_fixture');
 const a=f.acceptors.Cloudflare,old={round:'4',proposer:'0'.repeat(64)},state=await a.read(),current=JSON.parse(state);
 assert.equal(await a.prepare(old),null);assert.equal(await a.accept(old,f.b),null);
 await assert.rejects(a.accept(current.promise,f.b),/conflicting/);
 assert.equal(await a.read(),state);
 const invalid=JSON.stringify({...JSON.parse(f.a),phase:'active'});
 assert.equal((await f.make().propose(invalid,'6')).status,'blocked');
 assert.equal(await a.read(),state);
});
test('no requests without exact retirement and majority pin proof; no reconfiguration',async t=>{
 const f=await fixture(t),initial=await f.acceptors.Supabase.read();
 assert.equal((await f.make({verifyRetired:async()=>({...f.proof,legacyReceiptDigest:'0'.repeat(64)})}).propose(f.a,'1')).reason,'lineage_unconfirmed');
 assert.equal((await f.make({verifyGenesisPin:async()=>({...await f.pin.verify(),confirmed:1})}).propose(f.a,'1')).reason,'lineage_unconfirmed');
 assert.equal(await f.acceptors.Supabase.read(),initial);
 assert.throws(()=>f.make({acceptors:{...f.acceptors,Turso:{...f.acceptors.Turso,domain:'Cloudflare'}}}));
 assert.throws(()=>f.make({voters:[voters[0],voters[1],{...voters[2],id:'9'.repeat(64)}]}));
});

test('highest accepted ballot, not first or most common value, governs next quorum',async t=>{
 const f=await fixture(t);
 function minority(blockPrepare,acceptDomain){
  return Object.fromEntries(voters.map(v=>[v.domain,{...f.acceptors[v.domain],
   ...(v.domain===blockPrepare?{async prepare(){throw Error('unavailable');},async read(){throw Error('unavailable');}}:{}),
   ...(v.domain!==acceptDomain?{async accept(){throw Error('unavailable');}}:{})
  }]));
 }
 assert.equal((await f.make({acceptors:minority('Turso','Cloudflare')}).propose(f.a,'1')).reason,'accept_quorum_unconfirmed');
 assert.equal((await f.make({acceptors:minority('Cloudflare','Supabase')}).propose(f.b,'2')).reason,'accept_quorum_unconfirmed');
 assert.equal(JSON.parse(await f.acceptors.Cloudflare.read()).accepted.value,f.a);
 assert.equal(JSON.parse(await f.acceptors.Supabase.read()).accepted.value,f.b);
 const result=await f.make().propose(f.a,'3');assert.equal(result.status,'decided_fixture');assert.equal(result.value,f.b);assert.equal(result.adopted,true);
});
test('failed final proof cannot report decision, later ballot recovers durable chosen value',async t=>{
 const f=await fixture(t);let n=0;
 const r=await f.make({verifyRetired:async()=>++n===3?null:f.proof}).propose(f.a,'1');
 assert.equal(r.reason,'lineage_unconfirmed');
 const fresh=await f.make().propose(f.b,'2');assert.equal(fresh.status,'decided_fixture');assert.equal(fresh.value,f.a);
});

test('contradictory equal accepted ballots are detected even when a third accepted ballot is higher',async t=>{
 const f=await fixture(t),acceptors={...f.acceptors};let accepts=0;
 for(const v of voters){
  const base=f.acceptors[v.domain],lower=v.domain!=='Cloudflare';
  acceptors[v.domain]={...base,async prepare(b){const raw=await base.prepare(b);const s=JSON.parse(raw);
    return JSON.stringify({...s,accepted:{ballot:v.domain==='Turso'?{proposer:'7'.repeat(64),round:'1'}:{round:lower?'1':'2',proposer:'7'.repeat(64)},value:v.domain==='Supabase'?f.a:f.b}});},
    async accept(b,value,ctx){accepts++;return base.accept(b,value,ctx);}
  };
 }
 const p=f.make({acceptors});assert.equal((await p.propose(f.a,'3')).reason,'voter_conflict');assert.equal(accepts,0);
 assert.equal((await p.propose(f.b,'4')).reason,'voter_conflict');
});
test('deadline bounds wait only; late native accept can commit and higher ballot preserves it',async t=>{
 const f=await fixture(t),acceptors={...f.acceptors},release=[];
 for(const domain of ['Cloudflare','Supabase']){
  const base=f.acceptors[domain];
  acceptors[domain]={...base,async accept(b,value,ctx){await new Promise(r=>release.push(r));return base.accept(b,value,ctx);}};
 }
 const p=f.make({acceptors,timeoutMs:3000});
 const r=await p.propose(f.a,'1');assert.equal(r.reason,'accept_quorum_unconfirmed');assert.equal(release.length,2);
 for(const r of release)r();await Promise.resolve();await Promise.resolve();
 const fresh=await f.make().propose(f.b,'2');assert.equal(fresh.status,'decided_fixture');assert.equal(fresh.value,f.a);assert.equal(fresh.adopted,true);
});

