// Executable design counterexamples only. No authority, provider adapters,
// network, production routing or consensus implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
const subsets=values=>Array.from({length:2**values.length},(_,mask)=>values.filter((_,i)=>mask&(1<<i)));
const quorums=(values,k)=>subsets(values).filter(x=>x.length>=k);
const intersects=(a,b)=>a.some(v=>b.includes(v));
const majority=n=>Math.floor(n/2)+1;
const three=['Cloudflare','Supabase','Turso'],four=[...three,'Neon'];
test('one provider outage tolerable in 2/3 and 3/4, never an unsafe 2/4',()=>{
 for(const members of [three,four]){
  const q=majority(members.length),sets=quorums(members,q);
  for(const a of sets)for(const b of sets)assert(intersects(a,b));
  for(const missing of members)assert(members.filter(x=>x!==missing).length>=q);
  assert(members.filter((_,i)=>i>=2).length<q,'cannot tolerate any two outages');
 }
 assert(!intersects(['Cloudflare','Supabase'],['Turso','Neon']),'two of four can certify independently');
});
test('correlated D1 and DO cannot count as two independent voters',()=>{
 const domain={D1:'Cloudflare',DO:'Cloudflare',Supabase:'Supabase',Turso:'Turso'};
 const votes=['D1','DO'];
 assert.equal(votes.length,2);
 assert.equal(new Set(votes.map(x=>domain[x])).size,1);
 assert.deepEqual(Object.keys(domain).filter(x=>domain[x]!=='Cloudflare'),['Supabase','Turso']);
});
test('a previous chosen value intersects every later majority promise set',()=>{
 // This property is necessary for the usual Paxos highest-accepted-value
 // rule, not sufficient proof of a consensus implementation.
 for(const chosen of quorums(three,2))for(const next of quorums(three,2)){
  const observed=next.filter(x=>chosen.includes(x)).map(()=>({ballot:1,value:'A'}));
  assert(observed.some(x=>x.value==='A'));
 }
});
test('rolling back one acceptor can erase the only intersection and permit conflicting histories',()=>{
 const chosen=['Cloudflare','Supabase'],next=['Supabase','Turso'];
 const persisted=new Map(chosen.map(x=>[x,'A']));
 assert(intersects(chosen,next));
 assert(next.some(x=>persisted.get(x)==='A'));
 persisted.delete('Supabase'); // restored stale snapshot, forbidden assumption
 assert(next.every(x=>!persisted.has(x)));
 assert.equal(chosen.length,2);assert.equal(next.length,2);
 // Both certificates are numerically majorities, yet the latter sees no A.
 // A live protocol must quarantine restored voters/rejoin safely, not infer
 // that absence means never accepted.
});
test('one-shot immutable votes alone can deadlock with all domains online',()=>{
 const votes=new Map(three.map((v,i)=>[v,['A','B','C'][i]]));
 assert.equal(new Set(votes.values()).size,3);
 for(const v of votes.values())assert.equal([...votes.values()].filter(x=>x===v).length,1);
 // A lock-free election needs ballots with a proved value-adoption rule,
 // not independent permanent first-vote CAS or arbitrary reset.
});
test('authority quorum alone cannot distinguish dirty unavailable owner from unmodified snapshot',()=>{
 const observed={authorityEpoch:'101',owner:'Neon',sealedRevision:'900',standbyRevision:'900',
  checkpointDigest:'verified-seal-900',reachableVoters:['Cloudflare','Supabase']};
 const worlds=[
  {view:structuredClone(observed),ownerRevision:'900',acknowledged:[/* none */]},
  {view:structuredClone(observed),ownerRevision:'901',acknowledged:['synthetic-committed-op']}
 ];
 assert.deepEqual(worlds[0].view,worlds[1].view,'same healthy quorum and last checkpoint');
 assert.notEqual(worlds[0].ownerRevision,worlds[1].ownerRevision);
 assert.notDeepEqual(worlds[0].acknowledged,worlds[1].acknowledged);
 // Promoting rev900 in the second world loses an acknowledged write.
 // No algorithm using only the observed data can tell the safe case apart.
});
test('old locally admitted transaction can finish after an authority-only election',()=>{
 const old={nativeEpoch:'101',phase:'active',revision:900},next={nativeEpoch:'102',phase:'active',revision:900};
 const queued={admittedUnder:'101',value:'old commit'};
 // Election changes the external authority only; old native guard remains
 // active when its provider is partitioned. Next independent native epoch
 // does not update that guard by magic.
 const authorityEpoch='102';
 assert.equal(next.nativeEpoch,authorityEpoch);
 assert.equal(old.phase,'active');
 assert.equal(queued.admittedUnder,old.nativeEpoch);
 old.revision++; // represents the unrevoked already-admitted native commit
 assert.equal(old.revision,901);assert.equal(next.revision,900);
 // A correct design requires a quorum-ordered write/commit protocol and
 // native stale-writer exclusion, or an independently observed old freeze.
});
test('replacing voter membership without joint consensus can make majorities disjoint',()=>{
 const initial=['Cloudflare','Supabase','Turso'],replacement=['Neon','Supabase','Other'];
 const old=['Cloudflare','Turso'],fresh=['Neon','Other'];
 assert(old.every(x=>initial.includes(x))&&fresh.every(x=>replacement.includes(x)));
 assert.equal(old.length,majority(initial.length));assert.equal(fresh.length,majority(replacement.length));
 assert(!intersects(old,fresh),'a membership change needs a proved transition/joint quorum');
});
test('quorum availability does not establish data candidate eligibility',()=>{
 const available=['Cloudflare','Supabase'];
 assert(available.length>=majority(three.length));
 const candidates=[{provider:'Cloudflare D1',qualified:false,exactSeal:false},{provider:'Supabase',qualified:true,exactSeal:false}];
 assert(!candidates.some(x=>x.qualified&&x.exactSeal));
});
