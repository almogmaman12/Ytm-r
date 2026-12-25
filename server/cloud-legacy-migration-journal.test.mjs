import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {createHash} from 'node:crypto';
import {createLegacyMigrationJournal,isolatedLegacyMigrationTransport as transport} from './cloud-legacy-migration-journal.mjs';
const namespace='a'.repeat(64),sha=x=>createHash('sha256').update(x).digest('hex');
const legacy={source:'Supabase',epoch:1530,ready:true,cursor:'3782',digest:'b'.repeat(64),verifiedAt:123,tables:18,history:[]};
const prior=JSON.stringify(legacy),proof={epoch:'1530',revision:'3782',digest:'c'.repeat(64),schema:1,tables:18};
const candidate=id=>JSON.stringify({version:2,mode:'migration_read_only',source:legacy.source,epoch:'1531',ready:false,legacyBody:prior,portable:proof,migrationId:id.repeat(64),createdAt:123});
const proposed=candidate('d'),alternate=candidate('e'),consent=raw=>({confirmation:true,legacyDigest:sha(prior),candidateDigest:sha(raw)});
const initial=JSON.stringify({version:1,namespace,sequence:'1',phase:'legacy',legacy:{digest:sha(prior),raw:prior},proposal:null});
function fixture(t){
 function store(domain,raw){const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE singleton(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');db.prepare('INSERT INTO singleton VALUES(1,?)').run(raw);let offline=false,fail=new Set(),lose=new Set(),calls=0;const read=()=>db.prepare('SELECT raw FROM singleton WHERE id=1').get()?.raw;
  return {namespace,transport,failureDomain:domain,async read(){if(offline)throw Error('offline');return read();},async cas(a,b){if(offline)throw Error('offline');const n=++calls;if(fail.delete(n))throw Error('before commit');const changed=db.prepare('UPDATE singleton SET raw=? WHERE id=1 AND raw=?').run(b,a).changes===1;if(lose.delete(n))throw Error('lost ACK');return changed;},get raw(){return read();},get calls(){return calls;},fail(n=calls+1){fail.add(n);},lose(n=calls+1){lose.add(n);},restore(raw){db.prepare('UPDATE singleton SET raw=? WHERE id=1').run(raw);},remove(){db.exec('DELETE FROM singleton');},set offline(v){offline=v;}};
 }
 const A=store('synthetic-authority',prior),J=store('independent-migration-journal',initial);let available=true,corrupt=false,reads=0,held=false;
 const witness={namespace,transport,failureDomain:A.failureDomain,loadRaw:()=>A.read(),casRaw:(a,b)=>{assert(held,'authority CAS under sealed pair');return A.cas(a,b);}};
 const withSealedPair=async(s,fn,{confirmAuthority})=>{reads++;if(!available||held||!await confirmAuthority())throw Error('pair unavailable');assert.deepEqual(s,legacy);held=true;try{const evidence=Object.fromEntries(['Neon','Supabase'].map(n=>[n,{legacy:{epoch:'1530',revision:'3782',digest:legacy.digest,phase:n===legacy.source?'frozen':'standby'},portable:{...proof,digest:corrupt?'f'.repeat(64):proof.digest}}]));return await fn(evidence);}finally{held=false;}};
 const make=()=>createLegacyMigrationJournal({namespace,witness,journal:J,withSealedPair});return {A,J,make,reads:()=>reads,set available(v){available=v;},set corrupt(v){corrupt=v;}};
}
test('exact preclaim and terminal receipt survive lost ACKs and restart without writer grant',async t=>{
 const f=fixture(t),g=f.make();assert.equal((await g.inspect()).status,'legacy_read_only');assert.equal((await g.inspect()).legacyWriterAllowed,false);
 assert.equal((await g.migrate(proposed,{...consent(proposed),confirmation:false})).status,'protected');assert.equal(f.A.calls,0);assert.equal(f.J.calls,0);
 f.J.lose(1);f.A.lose();f.J.lose(2);assert.equal((await g.migrate(proposed,consent(proposed))).status,'migration_read_only');
 assert.equal(f.A.raw,proposed);assert.equal(JSON.parse(f.J.raw).phase,'migration_committed');assert.equal(f.A.calls,1);assert.equal(f.J.calls,2);assert.equal(f.reads(),3);
 assert.equal((await f.make().inspect()).status,'migration_read_only');assert.equal((await f.make().migrate(alternate,consent(alternate))).status,'protected');assert.equal(f.A.calls,1);
});
test('exact pending recovery blocks competing, unavailable and corrupt proof',async t=>{
 const f=fixture(t),g=f.make();f.A.fail();assert.equal((await g.migrate(proposed,consent(proposed))).status,'protected');assert.equal(f.A.raw,prior);assert.equal(JSON.parse(f.J.raw).proposal.raw,proposed);
 const calls=f.A.calls;assert.equal((await f.make().inspect()).status,'protected');assert.equal((await f.make().migrate(alternate,consent(alternate))).status,'protected');assert.equal((await f.make().recoverPending(consent(alternate))).status,'protected');assert.equal(f.A.calls,calls);
 f.available=false;assert.equal((await f.make().recoverPending(consent(proposed))).status,'protected');f.available=true;f.corrupt=true;assert.equal((await f.make().recoverPending(consent(proposed))).status,'protected');assert.equal(f.A.calls,calls);f.corrupt=false;
 assert.equal((await f.make().recoverPending(consent(proposed))).status,'migration_read_only');assert.equal(f.A.raw,proposed);assert.equal(f.A.calls,calls+1);
});
test('final precommit failure after actual authority CAS requires fresh proof, no replay',async t=>{
 const f=fixture(t);f.J.fail(2);assert.equal((await f.make().migrate(proposed,consent(proposed))).status,'protected');assert.equal(f.A.raw,proposed);assert.equal(JSON.parse(f.J.raw).phase,'pending');const n=f.A.calls;
 f.available=false;assert.equal((await f.make().recoverPending(consent(proposed))).status,'protected');assert.equal(f.A.calls,n);f.available=true;assert.equal((await f.make().recoverPending(consent(proposed))).status,'migration_read_only');assert.equal(f.A.calls,n);
});
test('missing marker and independent rollback block; correlated restore is explicitly not production proof',async t=>{
 const f=fixture(t),g=f.make();f.J.offline=true;assert.equal((await g.migrate(proposed,consent(proposed))).status,'protected');assert.equal(f.A.calls,0);f.J.offline=false;assert.equal((await g.migrate(proposed,consent(proposed))).status,'migration_read_only');
 const final=f.J.raw;f.A.restore(prior);assert.equal((await f.make().inspect()).status,'protected');assert.equal((await f.make().recoverPending(consent(proposed))).status,'protected');assert.equal(f.A.calls,1);
 f.A.restore(proposed);f.J.restore(initial);assert.equal((await f.make().inspect()).status,'protected');f.A.restore(prior);
 assert.equal((await g.inspect()).status,'protected');const cold=await f.make().inspect();assert.equal(cold.status,'legacy_read_only');assert.equal(cold.legacyWriterAllowed,false);assert.equal(cold.productionEligible,false);
 f.A.restore(proposed);f.J.restore(final);f.J.remove();assert.equal((await f.make().inspect()).status,'protected');assert.equal(f.A.calls,1);
});
test('competing proposal cannot replace durable claim; malformed candidate and wrong proof never preclaim',async t=>{
 const f=fixture(t),g=f.make();
 for(const raw of [JSON.stringify({...JSON.parse(proposed),epoch:'1532'}),JSON.stringify({...JSON.parse(proposed),portable:{...proof,digest:'f'.repeat(64)}})]){
  assert.equal((await g.migrate(raw,consent(raw))).status,'protected');assert.equal(f.A.calls,0);assert.equal(f.J.calls,0);
 }
 const a=f.make(),b=f.make();const result=await Promise.all([a.migrate(proposed,consent(proposed)),b.migrate(alternate,consent(alternate))]);
 assert.equal(result.filter(x=>x.status==='migration_read_only').length,1);assert.equal(f.A.calls,1);assert([proposed,alternate].includes(f.A.raw));assert.equal(JSON.parse(f.J.raw).proposal.raw,f.A.raw);
 const sameDomain={namespace,transport,failureDomain:'same',loadRaw:async()=>prior,casRaw:async()=>assert.fail()};assert.throws(()=>createLegacyMigrationJournal({namespace,witness:sameDomain,journal:{...sameDomain,read:async()=>initial,cas:async()=>assert.fail()},withSealedPair:async()=>assert.fail()}),/independent/i);
});
