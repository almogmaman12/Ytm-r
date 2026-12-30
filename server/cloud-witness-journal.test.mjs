import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {wrapWitness,isolatedJournalTransportContract as transport} from './cloud-witness-journal.mjs';
const namespace='a'.repeat(64),migrationId='b'.repeat(64),legacyWitnessDigest='c'.repeat(64),migrationWitnessDigest='d'.repeat(64),retiredWitnessDigest='9'.repeat(64);
const cp={revision:'100',digest:'e'.repeat(64),schema:1,tables:18};
const initial={
  version:3,namespace,index:'1',phase:'migration_read_only',epoch:'20',owner:null,
  legacy:{migrationId,witnessDigest:legacyWitnessDigest,migrationWitnessDigest,retiredWitnessDigest,source:'Supabase',epoch:'19',checkpoint:cp},
  retirement:null,checkpoint:cp,transfer:null
};
const mkFloor=name=>({epoch:'20',phase:'retired_v2:'+migrationId,checkpointDigest:cp.digest,proofDigest:createHash('sha256').update(name).digest('hex')});
const retired={...initial,index:'2',phase:'retired_read_only',retirement:{namespace,migrationId,legacyWitnessDigest,migrationWitnessDigest,retiredWitnessDigest,legacySource:'Supabase',
  legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:{Neon:mkFloor('Neon'),Supabase:mkFloor('Supabase')}}};
const pending=(target,nonce)=>({...retired,index:'3',phase:'pending',epoch:'21',owner:target,transfer:{id:nonce.repeat(64),from:null,target,priorEpoch:'20',checkpoint:cp}});
const raw=x=>JSON.stringify(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
const pointer=x=>({index:x.index,epoch:x.epoch,digest:digest(raw(x)),raw:raw(x)});
const initialJournal={version:1,namespace,sequence:'1',phase:'committed',committed:pointer(initial),proposal:null};
function sqliteStore(t,domain,initialRaw){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE fixture (id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
  db.prepare('INSERT INTO fixture VALUES(1,?)').run(initialRaw);
  let calls=0,offline=false,failBefore=new Set(),loseAfter=new Set(),hook=null;
  const get=()=>db.prepare('SELECT raw FROM fixture WHERE id=1').get()?.raw;
  return {namespace,transport,failureDomain:domain,
    async read(){if(offline)throw Error('Synthetic offline');return get();},
    async cas(before,after){
      if(offline)throw Error('Synthetic offline');
      const count=++calls;if(failBefore.delete(count))throw Error('CAS failed before commit');
      const r=db.prepare('UPDATE fixture SET raw=? WHERE id=1 AND raw=?').run(after,before);
      if(r.changes===1&&hook)hook(count);
      if(loseAfter.delete(count))throw Error('CAS ACK lost after commit');
      return r.changes===1;
    },
    get calls(){return calls;},get raw(){return get();},get state(){return JSON.parse(get());},
    set offline(v){offline=v;},fail(n=calls+1){failBefore.add(n);},lose(n=calls+1){loseAfter.add(n);},after(fn){hook=fn;},
    restore(value){db.prepare('UPDATE fixture SET raw=? WHERE id=1').run(value);},
    remove(){db.exec('DELETE FROM fixture');}
  };
}
function fixture(t){
  const A=sqliteStore(t,'synthetic-authority-A',raw(initial));
  const J=sqliteStore(t,'synthetic-journal-B',raw(initialJournal));
  const verified=[];let verifiedOK=true;
  const make=()=>wrapWitness({namespace,authorityStore:A,journalStore:J,verifyPending:async proposal=>{
    verified.push(proposal);return verifiedOK;
  }});
  return {A,J,make,verified,set allow(v){verifiedOK=v;}};
}
test('normal preclaim then exact authoritative CAS then committed journal receipt',async t=>{
  const f=fixture(t),w=f.make();assert.equal(await w.read(),raw(initial));
  assert.equal(await w.cas(raw(initial),raw(retired)),true);
  assert.equal(f.A.state.phase,'retired_read_only');assert.equal(f.J.state.phase,'committed');
  assert.equal(f.J.state.committed.raw,raw(retired));assert.equal(f.J.state.sequence,'3');
  assert.equal(await f.make().read(),raw(retired));
  assert.equal(f.A.calls,1);assert.equal(f.J.calls,2);
});
test('lost preclaim, authority and final receipt ACKs reconcile by exact readback',async t=>{
  const f=fixture(t),w=f.make();
  f.J.lose(1);f.A.lose();f.J.lose(2);
  assert.equal(await w.cas(raw(initial),raw(retired)),true);
  assert.equal(await f.make().read(),raw(retired));assert.equal(f.A.calls,1);assert.equal(f.J.calls,2);
});
test('unknown authority outcome with exact prior leaves pending; alternate rejected; only trusted exact recovery may reissue same CAS',async t=>{
  const f=fixture(t),w=f.make();await w.cas(raw(initial),raw(retired));
  const a=pending('Turso','1'),b=pending('Cloudflare D1','2');
  f.A.fail();
  await assert.rejects(w.cas(raw(retired),raw(a)),/unconfirmed/);
  assert.equal(f.J.state.phase,'pending');assert.equal(f.J.state.proposal.raw,raw(a));assert.equal(f.A.raw,raw(retired));
  const reboot=f.make();await assert.rejects(reboot.read(),/pending/);
  await assert.rejects(reboot.cas(raw(retired),raw(b)),/pending/);
  const calls=f.A.calls;
  f.allow=false;await assert.rejects(reboot.recoverPending(),/evidence unverified/);assert.equal(f.A.calls,calls);
  f.allow=true;f.A.lose();
  assert.deepEqual(await reboot.recoverPending(),{status:'confirmed',productionEligible:false});
  assert.equal(f.A.raw,raw(a));assert.equal(f.J.state.committed.raw,raw(a));
  assert.equal(f.verified.at(-1).before,raw(retired));assert.equal(f.verified.at(-1).after,raw(a));
});
test('authority already committed but receipt finalize failed, cold read repairs metadata only',async t=>{
  const f=fixture(t),w=f.make();f.J.fail(2);
  await assert.rejects(w.cas(raw(initial),raw(retired)),/Journal transition unconfirmed/);
  assert.equal(f.A.raw,raw(retired));assert.equal(f.J.state.phase,'pending');
  const count=f.A.calls;
  assert.equal(await f.make().read(),raw(retired));
  assert.equal(f.A.calls,count);assert.equal(f.J.state.phase,'committed');
  assert.equal(f.verified.length,0);
});
test('conflicting concurrent pending proposals serialize on shared journal; only one reaches authority CAS',async t=>{
  const f=fixture(t),a=f.make(),b=f.make();await a.cas(raw(initial),raw(retired));
  const p=pending('Turso','3'),q=pending('Cloudflare D1','4'),before=f.A.calls;
  const results=await Promise.allSettled([a.cas(raw(retired),raw(p)),b.cas(raw(retired),raw(q))]);
  assert.equal(results.filter(r=>r.status==='fulfilled'&&r.value===true).length,1);
  assert.equal(f.A.calls,before+1);
  assert([raw(p),raw(q)].includes(await f.make().read()));
  assert.equal(f.J.state.committed.raw,f.A.raw);
});
test('journal unavailable or preclaim not committed => no authority write; missing authority or journal fail closed',async t=>{
  const f=fixture(t),w=f.make();
  f.J.offline=true;await assert.rejects(w.cas(raw(initial),raw(retired)));assert.equal(f.A.calls,0);
  f.J.offline=false;f.J.fail();await assert.rejects(w.cas(raw(initial),raw(retired)));assert.equal(f.A.calls,0);
  f.A.offline=true;await assert.rejects(w.cas(raw(initial),raw(retired)));assert.equal(f.J.state.phase,'committed');
  f.A.offline=false;f.A.remove();await assert.rejects(w.read());assert.equal(f.A.calls,0);
  f.J.remove();await assert.rejects(w.read());
});
test('authority disappears after durable preclaim; restart remains protected until exact pending claim recovered',async t=>{
  const f=fixture(t),w=f.make();
  f.J.after(()=>{f.A.offline=true;});
  await assert.rejects(w.cas(raw(initial),raw(retired)));assert.equal(f.A.calls,0);assert.equal(f.J.state.phase,'pending');
  await assert.rejects(f.make().read());assert.equal(f.verified.length,0);
  f.A.offline=false;f.J.after(null);
  const reboot=f.make();assert.equal((await reboot.recoverPending()).status,'confirmed');
  assert.equal(await reboot.read(),raw(retired));assert.equal(f.A.calls,1);
});
test('restored authority or independent journal mismatch across restart fails closed; no automatic overwrite',async t=>{
  const f=fixture(t),w=f.make();await w.cas(raw(initial),raw(retired));const currentJ=f.J.raw;
  f.A.restore(raw(initial));const count=f.A.calls;
  await assert.rejects(f.make().read(),/mismatch/);await assert.rejects(f.make().recoverPending(),/mismatch/);
  assert.equal(f.A.calls,count);assert.equal(f.A.raw,raw(initial));
  f.A.restore(raw(retired));f.J.restore(raw(initialJournal));
  await assert.rejects(f.make().read(),/mismatch/);assert.equal(f.A.calls,count);
  f.J.restore(currentJ);assert.equal(await f.make().read(),raw(retired));
});
test('correlated rollback of both stores is not detectable after restart, explicit limitation',async t=>{
  const f=fixture(t),w=f.make();await w.cas(raw(initial),raw(retired));
  f.A.restore(raw(initial));f.J.restore(raw(initialJournal));
  await assert.rejects(w.read(),/rollback/); // in-process floor
  assert.equal(await f.make().read(),raw(initial)); // cold process cannot distinguish
});
test('invalid proposal and correlated/same provider contracts rejected before writes',async t=>{
  const f=fixture(t),w=f.make();
  await assert.rejects(w.cas(raw(initial),raw({...retired,index:'3'})),/Monotonic/);
  assert.equal(f.J.calls,0);assert.equal(f.A.calls,0);
  assert.throws(()=>wrapWitness({namespace,authorityStore:f.A,journalStore:{...f.J,failureDomain:f.A.failureDomain},verifyPending:async()=>true}),/Independent/);
});

test('all coordinator phase transitions individually journaled; changing receipt or epoch rejected',async t=>{
  const f=fixture(t),w=f.make();await w.cas(raw(initial),raw(retired));
  const p=pending('Turso','5'),active={...p,index:'4',phase:'active'},
    sealed={...active,index:'5',phase:'sealed',checkpoint:{...cp,revision:'101',digest:'f'.repeat(64)}};
  await w.cas(raw(retired),raw(p));
  await assert.rejects(w.cas(raw(p),raw({...active,owner:'Cloudflare D1'})));
  await w.cas(raw(p),raw(active));
  await assert.rejects(w.cas(raw(active),raw({...sealed,epoch:'22'})));
  await w.cas(raw(active),raw(sealed));
  assert.equal(await f.make().read(),raw(sealed));
  assert.equal(f.J.state.committed.index,'5');assert.equal(f.J.state.sequence,'9');
});

test('read-only committed reader never finalizes a pending proposal or advances authority',async t=>{
  const {createReadOnlyWitness}=await import('./cloud-witness-journal.mjs');
  const f=fixture(t),read=createReadOnlyWitness({namespace,authorityStore:f.A,journalStore:f.J});
  assert.equal(await read.read(),raw(initial));assert.equal(f.A.calls,0);assert.equal(f.J.calls,0);
  f.A.fail();await assert.rejects(f.make().cas(raw(initial),raw(retired)),/unconfirmed/);
  const before=f.A.calls,seq=f.J.raw;await assert.rejects(read.read(),/pending/);
  assert.equal(f.A.calls,before);assert.equal(f.J.raw,seq);assert.equal(Object.hasOwn(read,'cas'),false);
});
test('read-only journal admission and deadline bound hung trusted hooks without touching authority',async()=>{
  const {createReadOnlyWitness}=await import('./cloud-witness-journal.mjs');let journalCalls=0,authorityCalls=0;
  const read=createReadOnlyWitness({namespace,maxPending:2,timeoutMs:20,authorityStore:{namespace,transport,failureDomain:'local-a',async read(){authorityCalls++;return raw(initial);}},journalStore:{namespace,transport,failureDomain:'local-j',async read(){journalCalls++;return new Promise(()=>{});}}});
  const settled=await Promise.allSettled([read.read(),read.read(),read.read()]);assert(settled.every(x=>x.status==='rejected'));assert.equal(journalCalls,1);assert.equal(authorityCalls,0);
  await assert.rejects(read.read(),/deadline/);assert.equal(journalCalls,1);
});
