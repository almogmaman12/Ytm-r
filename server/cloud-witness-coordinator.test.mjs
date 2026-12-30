import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createCoordinator,createPendingVerifier,isolatedTransportContract as transport} from './cloud-witness-coordinator.mjs';

const namespace='a'.repeat(64),migrationId='b'.repeat(64),legacyDigest='c'.repeat(64),migrationDigest='d'.repeat(64),retirementDigest='e'.repeat(64);
const legacyEpoch='19',retiredEpoch='20',data=Array.from({length:18},(_,i)=>['fictional-table-'+String(i).padStart(2,'0'),'value-'+i]);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const cp={revision:'100',digest:hash(data),schema:1,tables:18};
function initial(){
  // This is an isolated fixture preprovisioning the same-row migration. The
  // coordinator has no such API and refuses a missing row.
  return {version:3,namespace,index:'1',phase:'migration_read_only',epoch:retiredEpoch,owner:null,
    legacy:{migrationId,witnessDigest:legacyDigest,migrationWitnessDigest:migrationDigest,retiredWitnessDigest:retirementDigest,source:'Supabase',epoch:legacyEpoch,checkpoint:cp},
    retirement:null,checkpoint:cp,transfer:null};
}
function fixtureWitness(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE authority (id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
  db.prepare('INSERT INTO authority VALUES (1,?)').run(JSON.stringify(initial()));
  let offline=false,loseNext=false,failBefore=false,calls=0;
  const read=()=>db.prepare('SELECT raw FROM authority WHERE id=1').get()?.raw;
  return {namespace,transport,
    async read(){if(offline)throw Error('offline');return read();},
    async cas(before,after){
      calls++;
      if(offline||failBefore){failBefore=false;throw Error('CAS unavailable');}
      const r=db.prepare('UPDATE authority SET raw=? WHERE id=1 AND raw=?').run(after,before);
      if(loseNext){loseNext=false;throw Error('Lost acknowledgement');}
      return r.changes===1;
    },
    get calls(){return calls;},get state(){return JSON.parse(read());},get raw(){return read();},
    set offline(v){offline=v;},lose(){loseNext=true;},fail(){failBefore=true;},
    // adversarial fixture-only operations, not coordinator API
    restore(raw){db.prepare('UPDATE authority SET raw=? WHERE id=1').run(raw);},
    remove(){db.exec('DELETE FROM authority');}
  };
}
function fixtureProvider(t,name){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("CREATE TABLE guard(id INTEGER PRIMARY KEY CHECK(id=1),epoch TEXT,phase TEXT,revision TEXT,digest TEXT,receipt TEXT);CREATE TABLE fixture_data(name TEXT PRIMARY KEY,value TEXT NOT NULL)");
  for(const row of data)db.prepare('INSERT INTO fixture_data VALUES (?,?)').run(...row);
  db.prepare("INSERT INTO guard VALUES (1,?,'standby',?,?,NULL)").run(retiredEpoch,cp.revision,cp.digest);
  let offline=false,lostActivation=false,lostFreeze=false,failActivation=false,activationCalls=0;
  const rows=()=>db.prepare('SELECT name,value FROM fixture_data ORDER BY name').all().map(r=>[r.name,r.value]);
  function inspect(){if(offline)throw Error('offline');const r=db.prepare('SELECT epoch,phase,revision,digest,receipt FROM guard WHERE id=1').get();
    return {...r,receipt:r.receipt&&JSON.parse(r.receipt)};}
  function verifySeal(epoch,p){const g=inspect();return g.epoch===epoch&&['standby','frozen'].includes(g.phase)&&
    g.revision===p.revision&&g.digest===p.digest&&p.schema===1&&p.tables===18&&rows().length===18&&hash(rows())===p.digest;}
  function tx(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
  const receiptMatches=(g,c)=>g.receipt?.transferId===c.transferId&&g.receipt?.epoch===c.epoch&&g.receipt?.namespace===c.namespace;
  return {transport,
    async inspect(){return inspect();},async verifySeal(epoch,p){return verifySeal(epoch,p);},
    async activate(claim){
      activationCalls++;
      if(offline||failActivation){failActivation=false;throw Error('Activation not available');}
      tx(()=>{
        if(claim.target!==name||!verifySeal(claim.priorEpoch,claim.checkpoint))throw Error('Activation local guard mismatch');
        const g=inspect();
        if(g.receipt&&BigInt(g.receipt.epoch)>=BigInt(claim.epoch))throw Error('Stale local activation');
        const r={namespace:claim.namespace,migrationId:claim.migrationId,epoch:claim.epoch,transferId:claim.transferId,
          target:name,priorEpoch:claim.priorEpoch,checkpointDigest:claim.checkpoint.digest,revision:claim.checkpoint.revision};
        const result=db.prepare("UPDATE guard SET epoch=?,phase='active',receipt=? WHERE id=1 AND epoch=? AND phase=? AND revision=? AND digest=?")
          .run(claim.epoch,JSON.stringify(r),claim.priorEpoch,g.phase,claim.checkpoint.revision,claim.checkpoint.digest);
        if(result.changes!==1)throw Error('Activation CAS failed');
      });
      if(lostActivation){lostActivation=false;throw Error('Activation ACK lost');}
    },
    async freeze(claim){
      tx(()=>{
        const g=inspect();if(g.phase!=='active'||g.epoch!==claim.epoch||!receiptMatches(g,claim))throw Error('Freeze guard mismatch');
        const result=db.prepare("UPDATE guard SET phase='frozen',digest=? WHERE id=1 AND epoch=? AND revision=? AND phase='active'")
          .run(hash(rows()),g.epoch,g.revision);
        if(result.changes!==1)throw Error('Freeze CAS failed');
      });
      if(lostFreeze){lostFreeze=false;throw Error('Freeze ACK lost');}
    },
    // Synthetic application writes enforce the active epoch in same local TX.
    write(epoch,value){
      tx(()=>{const g=inspect();if(g.phase!=='active'||g.epoch!==epoch||!g.receipt)throw Error('Writer fenced');
        db.prepare('UPDATE fixture_data SET value=? WHERE name=?').run(value,data[0][0]);
        db.prepare("UPDATE guard SET revision=?,digest='' WHERE id=1 AND phase='active' AND epoch=?").run(String(BigInt(g.revision)+1n),epoch);});
    },
    get rows(){return rows();},get guard(){return inspect();},get activationCalls(){return activationCalls;},
    set offline(v){offline=v;},loseActivation(){lostActivation=true;},failActivation(){failActivation=true;},loseFreeze(){lostFreeze=true;},
    corrupt(){db.prepare('UPDATE fixture_data SET value=? WHERE name=?').run('different',data[1][0]);},
    wrongReceipt(){const old=inspect().receipt;db.prepare('UPDATE guard SET receipt=?').run(JSON.stringify({...old,transferId:'0'.repeat(64)}));},
    stage(epoch,p,sourceRows){
      // This represents a separate fully qualified/verified replication
      // adapter, not an automatic write path in the coordinator.
      tx(()=>{const g=inspect();if(g.phase==='active'||hash(sourceRows)!==p.digest)throw Error('Staging not safe');
        db.exec('DELETE FROM fixture_data');for(const row of sourceRows)db.prepare('INSERT INTO fixture_data VALUES (?,?)').run(...row);
        db.prepare("UPDATE guard SET epoch=?,phase='standby',revision=?,digest=?").run(epoch,p.revision,p.digest);});
    }
  };
}
function fixture(t){
  const witness=fixtureWitness(t),d1=fixtureProvider(t,'Cloudflare D1'),turso=fixtureProvider(t,'Turso');
  let legacyOffline=false,wrongFloor=false,legacyReads=0,nonce=0;
  const adapters={'Cloudflare D1':d1,Turso:turso};
  const verifyRetirement=async state=>{
    legacyReads++;
    if(legacyOffline)throw Error('Legacy guards offline');
    assert.equal(state.phase,'migration_read_only');
    const makeFloor=name=>({epoch:wrongFloor&&name==='Neon'?'19':retiredEpoch,phase:'retired_v2:'+migrationId,
      checkpointDigest:cp.digest,proofDigest:hash([name,'fixture retired'])});
    return {namespace,migrationId,legacyWitnessDigest:legacyDigest,migrationWitnessDigest:migrationDigest,retiredWitnessDigest:retirementDigest,legacySource:'Supabase',legacyEpoch,retiredEpoch,
      checkpoint:cp,floors:{Neon:makeFloor('Neon'),Supabase:makeFloor('Supabase')}};
  };
  return {witness,d1,turso,adapters,verifyRetirement,make:(w=witness)=>createCoordinator({namespace,witness:w,adapters,verifyRetirement,id:()=>String(++nonce).padStart(64,'0')}),
    get legacyReads(){return legacyReads;},set legacyOffline(v){legacyOffline=v;},set wrongFloor(v){wrongFloor=v;}};
}
test('missing witness fails closed, never initializes or elects',async t=>{
  const f=fixture(t),c=f.make();f.witness.remove();
  assert.equal((await c.retire()).status,'protected');assert.equal((await c.begin('Turso')).status,'protected');
  assert.equal((await c.startup()).status,'protected');assert.equal(f.witness.calls,0);
});
test('both exact legacy retirements required; cold verifies future owner with both legacy databases unavailable',async t=>{
  const f=fixture(t),c=f.make();
  f.legacyOffline=true;
  assert.equal((await c.retire()).status,'protected');assert.equal(f.witness.calls,0);
  assert.equal((await c.begin('Turso')).status,'protected');
  f.legacyOffline=false;f.wrongFloor=true;
  assert.equal((await c.retire()).status,'protected');assert.equal(f.witness.calls,0);
  f.wrongFloor=false;
  assert.equal((await c.retire()).status,'retired_read_only');assert.equal(f.witness.state.epoch,'20');
  f.legacyOffline=true;const before=f.legacyReads;const cold=f.make();
  assert.equal((await cold.begin('Turso')).status,'pending');
  assert.equal((await cold.resume()).status,'active');
  const restart=f.make();
  assert.deepEqual(await restart.startup(),{status:'active_fixture_verified',owner:'Turso',epoch:'21',productionEligible:false});
  assert.equal(f.legacyReads,before);
});
test('concurrent competing transfers share one CAS; exact pending transfer and one local activation win',async t=>{
  const f=fixture(t),a=f.make(),b=f.make();
  await a.retire();
  const results=await Promise.all([a.begin('Turso'),b.begin('Cloudflare D1')]);
  assert.equal(results.filter(v=>v.status==='pending').length,1);
  const owner=f.witness.state.owner;
  await Promise.all([a.resume(),b.resume()]);
  assert.equal(f.witness.state.phase,'active');assert.equal(f.witness.state.owner,owner);
  const phases=[f.turso.guard.phase,f.d1.guard.phase];
  assert.equal(phases.filter(x=>x==='active').length,1);
  assert.equal(f.witness.state.epoch,'21');
});
test('failed CAS cannot authorize candidate; lost authority ACK uses exact readback',async t=>{
  const f=fixture(t),c=f.make();await c.retire();
  f.witness.fail();
  assert.equal((await c.begin('Turso')).status,'protected');assert.equal(f.witness.state.phase,'retired_read_only');
  assert.equal(f.turso.activationCalls,0);
  f.witness.lose();
  assert.equal((await c.begin('Turso')).status,'pending');
  assert.equal(f.witness.state.phase,'pending');
  assert.equal((await c.begin('Cloudflare D1')).status,'protected');assert.equal(f.d1.activationCalls,0);
  f.turso.failActivation();assert.equal((await c.resume()).status,'protected');
  assert.equal(f.witness.state.phase,'pending');
  f.turso.loseActivation();assert.equal((await f.make().resume()).status,'active');
  assert.equal(f.turso.guard.phase,'active');
});
test('dirty owner unavailable cannot promote; recover freeze lost ACK then transfer exact staged complete checkpoint',async t=>{
  const f=fixture(t),c=f.make();await c.retire();await c.begin('Turso');await c.resume();
  f.turso.write('21','changed');
  const before=f.turso.rows;
  f.turso.offline=true;
  assert.equal((await f.make().startup()).status,'protected');
  assert.equal((await f.make().begin('Cloudflare D1')).status,'protected');assert.equal(f.d1.activationCalls,0);
  f.turso.offline=false;f.turso.loseFreeze();
  assert.equal((await c.seal()).status,'sealed');
  const p=f.witness.state.checkpoint;assert.equal(p.revision,'101');assert.equal(p.digest,hash(before));
  assert.throws(()=>f.turso.write('21','stale'),/fenced/);
  assert.equal((await c.begin('Cloudflare D1')).status,'protected'); // stale snapshot
  f.d1.stage('21',p,before);
  f.d1.corrupt();assert.equal((await c.begin('Cloudflare D1')).status,'protected');
  f.d1.stage('21',p,before);
  f.turso.offline=true; // sealed source may safely be unavailable after proof
  assert.equal((await c.begin('Cloudflare D1')).status,'pending');
  assert.equal((await c.resume()).status,'active');
  assert.equal(f.d1.guard.epoch,'22');assert.equal(f.witness.state.owner,'Cloudflare D1');
});
test('forged activation receipt, witness outage and observed rollback fail closed',async t=>{
  const f=fixture(t),c=f.make();await c.retire();const retired=f.witness.raw;
  await c.begin('Turso');await c.resume();assert.equal((await c.startup()).status,'active_fixture_verified');
  f.witness.offline=true;assert.equal((await c.startup()).status,'protected');f.witness.offline=false;
  f.turso.wrongReceipt();assert.equal((await f.make().startup()).status,'protected');
  f.witness.restore(retired);assert.equal((await c.startup()).status,'protected');
  assert.equal(f.witness.state.phase,'retired_read_only');
});
test('unqualified witness contract and alternate namespace rejected before any use',t=>{
  const f=fixture(t);
  assert.throws(()=>f.make({...f.witness,transport:'unknown'}),/dependencies/);
  assert.throws(()=>f.make({...f.witness,namespace:'9'.repeat(64)}),/dependencies/);
});

test('unknown schema is rejected and cold sealed metadata is report-only',async t=>{
  const f=fixture(t),c=f.make();
  let row=f.witness.state;
  f.witness.restore(JSON.stringify({...row,checkpoint:{...row.checkpoint,schema:2},legacy:{...row.legacy,checkpoint:{...row.legacy.checkpoint,schema:2}}}));
  assert.equal((await c.startup()).status,'protected');
  assert.equal(f.witness.calls,0);
  f.witness.restore(JSON.stringify(row));
  const clean=f.make();
  await clean.retire();await clean.begin('Turso');await clean.resume();assert.equal((await clean.seal()).status,'sealed');
  f.turso.offline=true;
  const report=await f.make().startup();
  assert.equal(report.status,'sealed_report_only');
  assert.equal(report.productionEligible,false);
});

test('real isolated coordinator uses mandatory independent journal through retirement, activation and seal',async t=>{
  const {wrapWitness}=await import('./cloud-witness-journal.mjs');
  const f=fixture(t),original=f.witness.raw,state=f.witness.state;
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
  const pointer={index:state.index,epoch:state.epoch,digest:createHash('sha256').update(original).digest('hex'),raw:original};
  db.prepare('INSERT INTO journal VALUES(1,?)').run(JSON.stringify({version:1,namespace,sequence:'1',phase:'committed',committed:pointer,proposal:null}));
  const authorityStore={namespace,transport,failureDomain:'fixture-authority',read:()=>f.witness.read(),cas:(a,b)=>f.witness.cas(a,b)};
  const journalStore={namespace,transport,failureDomain:'fixture-journal',read:async()=>db.prepare('SELECT raw FROM journal WHERE id=1').get().raw,
    cas:async(a,b)=>db.prepare('UPDATE journal SET raw=? WHERE id=1 AND raw=?').run(b,a).changes===1};
  const wrapper=()=>wrapWitness({namespace,authorityStore,journalStore,verifyPending:async()=>false});
  const c=f.make(wrapper());
  assert.equal((await c.retire()).status,'retired_read_only');
  assert.equal((await c.begin('Turso')).status,'pending');
  assert.equal((await c.resume()).status,'active');
  f.turso.write('21','new-fixture');
  assert.equal((await c.seal()).status,'sealed');
  assert.equal(JSON.parse(await journalStore.read()).committed.raw,f.witness.raw);
  const sealed=f.witness.raw;
  f.witness.restore(original);
  assert.equal((await f.make(wrapper()).startup()).status,'protected');
  assert.equal((await f.make(wrapper()).begin('Cloudflare D1')).status,'protected');
  f.witness.restore(sealed);
  assert.equal((await f.make(wrapper()).startup()).status,'sealed_report_only');
  assert.throws(()=>f.turso.write('21','late-old-writer'),/fenced/);
});

test('durable pending proposals recover only with exact phase evidence after precommit loss',async t=>{
  const {wrapWitness}=await import('./cloud-witness-journal.mjs');
  const f=fixture(t),original=f.witness.raw,state=f.witness.state;
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
  const pointer={index:state.index,epoch:state.epoch,digest:createHash('sha256').update(original).digest('hex'),raw:original};
  db.prepare('INSERT INTO journal VALUES(1,?)').run(JSON.stringify({version:1,namespace,sequence:'1',phase:'committed',committed:pointer,proposal:null}));
  const authorityStore={namespace,transport,failureDomain:'fixture-authority',read:()=>f.witness.read(),cas:(a,b)=>f.witness.cas(a,b)};
  const journalStore={namespace,transport,failureDomain:'fixture-journal',read:async()=>db.prepare('SELECT raw FROM journal WHERE id=1').get().raw,
    cas:async(a,b)=>db.prepare('UPDATE journal SET raw=? WHERE id=1 AND raw=?').run(b,a).changes===1};

  const verify=createPendingVerifier({namespace,adapters:f.adapters,verifyRetirement:f.verifyRetirement});
  const wrapper=()=>wrapWitness({namespace,authorityStore,journalStore,verifyPending:verify});
  const c=f.make(wrapper());
  async function failRecover(action,block,expect){
    f.witness.fail();assert.equal((await action()).status,'protected');
    const j=JSON.parse(await journalStore.read());assert.equal(j.phase,'pending');assert.equal(JSON.parse(j.proposal.raw).phase,expect);assert.equal(f.witness.raw,j.committed.raw);
    assert.equal(await verify({namespace,before:j.committed.raw,after:j.proposal.raw,beforeDigest:'0'.repeat(64),afterDigest:j.proposal.digest}),false);
    block(true);await assert.rejects(wrapper().recoverPending(),/evidence unverified/);assert.equal(f.witness.raw,j.committed.raw);
    block(false);assert.equal((await wrapper().recoverPending()).status,'confirmed');assert.equal(f.witness.state.phase,expect);
    assert.equal(JSON.parse(await journalStore.read()).phase,'committed');
  }
  await failRecover(()=>c.retire(),v=>{f.legacyOffline=v;},'retired_read_only');
  await failRecover(()=>c.begin('Turso'),v=>{f.turso.offline=v;},'pending');
  await failRecover(()=>c.resume(),v=>{f.turso.offline=v;},'active');
  f.turso.write('21','new-fixture');
  await failRecover(()=>c.seal(),v=>{f.turso.offline=v;},'sealed');
  assert.throws(()=>f.turso.write('21','late'),/fenced/);
});

async function recoveryFixture(t){
  const {wrapWitness}=await import('./cloud-witness-journal.mjs');
  const {createRecoveryController}=await import('./cloud-authority-recovery.mjs');
  const f=fixture(t);Object.assign(f.adapters,{Neon:fixtureProvider(t,'Neon'),Supabase:fixtureProvider(t,'Supabase')});
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)');
  const original=f.witness.raw,state=f.witness.state;
  const pointer={index:state.index,epoch:state.epoch,digest:createHash('sha256').update(original).digest('hex'),raw:original};
  db.prepare('INSERT INTO journal VALUES(1,?)').run(JSON.stringify({version:1,namespace,sequence:'1',phase:'committed',committed:pointer,proposal:null}));
  let offline=false,time=100000;
  const authorityStore={namespace,transport,failureDomain:'fixture-authority',read:()=>f.witness.read(),cas:(a,b)=>f.witness.cas(a,b)};
  const journalStore={namespace,transport,failureDomain:'fixture-journal',read:async()=>{if(offline)throw Error('journal offline');return db.prepare('SELECT raw FROM journal WHERE id=1').get().raw;},cas:async(a,b)=>{if(offline)throw Error('journal offline');return db.prepare('UPDATE journal SET raw=? WHERE id=1 AND raw=?').run(b,a).changes===1;}};
  const makeW=()=>wrapWitness({namespace,authorityStore,journalStore,verifyPending:createPendingVerifier({namespace,adapters:f.adapters,verifyRetirement:f.verifyRetirement})});
  const w=makeW(),c=f.make(w),overrides={};let hook=async()=>{};
  const makeR=(coordinator=c,witness=w)=>createRecoveryController({coordinator,witness,adapters:f.adapters,now:()=>time,cooldownMs:1000,maxAgeMs:5000,measure:async n=>{await hook(n);return {provider:n,health:'healthy',quotaSource:'provider',quotaVerified:true,checkedAt:time,remainingFraction:.9,latencyMs:25,...overrides[n]};}});
  return {f,w,c,r:makeR(),makeR,makeW,overrides,advance:(ms=1000)=>{time+=ms;},get time(){return time;},set offline(v){offline=v;},set hook(v){hook=v;},journal:()=>journalStore.read().then(JSON.parse)};
}
test('recovery controller never auto-retires; all four eligible providers can be selected and precisely resumed',async t=>{
  for(const target of ['Neon','Supabase','Cloudflare D1','Turso']){
    const x=await recoveryFixture(t);assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.legacyReads,0);assert.equal(x.f.witness.calls,0);
    await x.c.retire();assert.equal((await x.r.tick()).reason,'cooldown');x.advance();
    for(const n of Object.keys(x.f.adapters))if(n!==target)x.overrides[n]={health:'offline'};
    assert.equal((await x.r.tick()).owner,target);assert.equal(x.f.witness.state.phase,'pending');assert.equal((await x.r.tick()).status,'active');
    assert.equal(x.f.witness.state.owner,target);assert.equal(Object.values(x.f.adapters).filter(a=>a.guard.phase==='active').length,1);assert.equal((await x.journal()).committed.raw,x.f.witness.raw);
  }
});
test('dirty owner unavailable remains protected; failback requires sealed source and exact staged checkpoint',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();x.advance();await x.r.tick();await x.r.tick();
  const a=x.f.adapters.Neon,d=x.f.adapters['Cloudflare D1'];assert.equal(x.f.witness.state.owner,'Neon');a.write('21','dirty');a.offline=true;
  const count=x.f.witness.calls;assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.witness.calls,count);assert.equal(d.activationCalls,0);
  a.offline=false;assert.equal((await x.c.seal()).status,'sealed');let s=x.f.witness.state;
  d.stage(s.epoch,s.checkpoint,a.rows);x.overrides.Neon={remainingFraction:.1};x.overrides.Supabase={quotaVerified:false};x.advance();
  assert.equal((await x.r.tick()).owner,'Cloudflare D1');assert.equal((await x.r.tick()).status,'active');assert.throws(()=>a.write('21','stale'),/fenced/);
  d.write('22','new');await x.c.seal();s=x.f.witness.state;a.stage(s.epoch,s.checkpoint,d.rows);x.overrides.Neon={};x.overrides['Cloudflare D1']={remainingFraction:.3};x.advance();
  assert.equal((await x.r.tick()).owner,'Neon');assert.equal((await x.r.tick()).status,'active');assert.throws(()=>d.write('22','stale'),/fenced/);
});
test('fresh provider quota and exact complete seal mandatory; stale samples during scan excluded',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();x.advance();x.overrides.Neon={quotaSource:'estimate'};x.overrides.Supabase={remainingFraction:.1};x.overrides['Cloudflare D1']={checkedAt:x.time-6000};x.f.turso.corrupt();
  const before=x.f.witness.calls;assert.equal((await x.r.tick()).reason,'no_verified_candidate');assert.equal(x.f.witness.calls,before);
  x.advance(1000);x.overrides.Neon={};x.overrides.Supabase={health:'offline'};x.hook=async n=>{if(n==='Supabase')x.advance(6000);};
  assert.equal((await x.r.tick()).reason,'no_verified_candidate');assert.equal(x.f.witness.calls,before);
  x.advance(2000);x.hook=async()=>{};assert.equal((await x.r.tick()).owner,'Neon');assert.equal(x.f.witness.calls,before+1);
});
test('unconfirmed election recovers exact journal claim only; no alternate, including during provider or journal outage',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();x.advance();x.f.witness.fail();
  const before=x.f.witness.calls;assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.witness.calls,before+1);
  const pending=await x.journal();assert.equal(JSON.parse(pending.proposal.raw).owner,'Neon');
  x.advance(1000);x.overrides.Neon={health:'offline'};x.f.adapters.Neon.offline=true;assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.witness.calls,before+1);
  x.advance(2000);x.f.adapters.Neon.offline=false;x.offline=true;assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.witness.calls,before+1);
  x.advance(4000);x.offline=false;x.f.witness.offline=true;assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.witness.calls,before+1);x.f.witness.offline=false;
  x.advance(8000);assert.equal((await x.r.tick()).status,'pending_recovered');assert.equal(x.f.witness.state.owner,'Neon');
  assert.equal((await x.r.tick()).status,'active');assert.equal(x.f.adapters.Supabase.activationCalls,0);
});
test('automatic recovery never commits unfinished manual legacy retirement or stale observed selection',async t=>{
  const x=await recoveryFixture(t);x.f.witness.fail();assert.equal((await x.c.retire()).status,'protected');
  const before=x.f.witness.calls,legacy=x.f.legacyReads;assert.equal((await x.r.tick()).status,'protected');assert.equal(x.f.witness.calls,before);assert.equal(x.f.legacyReads,legacy);
  await x.w.recoverPending();x.advance();const prior=x.f.witness.raw;let raced=false;
  x.hook=async n=>{if(n==='Supabase'&&!raced){raced=true;assert.equal((await x.f.make(x.makeW()).begin('Turso')).status,'pending');}};
  const count=x.f.witness.calls;assert.equal((await x.r.tick()).reason,'authority_changed');assert.equal(x.f.witness.calls,count+1);assert.equal(x.f.witness.state.owner,'Turso');
  assert.equal((await x.c.begin('Neon',prior)).reason,'authority_changed');assert.equal((await x.c.resume(prior)).reason,'authority_changed');x.advance(2000);assert.equal((await x.r.tick()).status,'active');
});
test('candidate evidence must still be current after the final complete seal check',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();x.advance();
  const target=x.f.adapters.Neon,original=target.verifySeal;
  let checks=0;target.verifySeal=async(...args)=>{const verified=await original(...args);if(++checks===2)x.advance(6000);return verified;};
  const before=x.f.witness.calls;assert.equal((await x.r.tick()).reason,'candidate_evidence_stale');assert.equal(x.f.witness.calls,before);
});

test('adaptive recovery backoff suppresses repeated witness/journal requests, caps delay and never authorizes an owner',async t=>{
  const x=await recoveryFixture(t);let observations=0,recoveries=0;
  const r=x.makeR({...x.c,inspectAuthority:async()=>{observations++;return x.c.inspectAuthority();}},{...x.w,recoverPending:async opts=>{recoveries++;return x.w.recoverPending(opts);}});
  x.offline=true;const before=x.f.witness.calls;
  for(let i=0;i<12;i++){
    const blocked=await r.tick();assert.equal(blocked.status,'protected');assert.equal(blocked.owner,null);assert.equal(observations,i+1);assert.equal(recoveries,i+1);
    const delay=Math.min(300000,1000*2**Math.min(i,9));
    assert.equal((await r.tick()).reason,'recovery_backoff');x.advance(delay-1);assert.equal((await r.tick()).reason,'recovery_backoff');assert.equal(observations,i+1);assert.equal(recoveries,i+1);x.advance(1);
  }
  assert.equal(x.f.witness.calls,before);x.offline=false;assert.equal((await r.tick()).reason,'explicit_retirement_required');
});

test('no-candidate scan backs off; exact unconfirmed election then resumes without alternate activation',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();x.advance();let measures=0;x.hook=async()=>{measures++;};
  for(const n of Object.keys(x.f.adapters))x.overrides[n]={quotaVerified:false};
  assert.equal((await x.r.tick()).reason,'no_verified_candidate');assert.equal(measures,4);
  x.overrides.Neon={};assert.equal((await x.r.tick()).reason,'recovery_backoff');assert.equal(measures,4);x.advance();
  x.f.witness.fail();assert.equal((await x.r.tick()).status,'protected');const calls=x.f.witness.calls;
  assert.equal(JSON.parse((await x.journal()).proposal.raw).owner,'Neon');x.overrides.Supabase={remainingFraction:1};
  assert.equal((await x.r.tick()).reason,'recovery_backoff');assert.equal(x.f.witness.calls,calls);x.advance(2000);
  assert.equal((await x.r.tick()).status,'pending_recovered');assert.equal(x.f.witness.state.owner,'Neon');
  assert.equal((await x.r.tick()).status,'active');assert.equal(x.f.adapters.Supabase.activationCalls,0);
  x.advance(-1);const n=x.f.witness.calls;assert.equal((await x.r.tick()).reason,'clock_unavailable');assert.equal(x.f.witness.calls,n);
});


// The ranking stage is advisory, before any proof/election. It cannot turn
// a stale candidate into a writer or change an unconfirmed proposal.
test('rank before expensive complete proof, favor materially more capacity, retain current safe owner',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();x.advance();
  const checks={};for(const n of Object.keys(x.f.adapters)){const a=x.f.adapters[n],original=a.verifySeal;checks[n]=0;a.verifySeal=async(...args)=>{checks[n]++;return original(...args);};}
  x.overrides.Neon={remainingFraction:.40};x.overrides.Supabase={remainingFraction:.95};
  x.overrides['Cloudflare D1']={remainingFraction:.85};x.overrides.Turso={remainingFraction:.8};
  assert.equal((await x.r.tick()).owner,'Supabase');
  assert.equal(checks.Neon,0);assert.equal(checks['Cloudflare D1'],0);assert.equal(checks.Turso,0);
  assert.equal(checks.Supabase,2,'ranked candidate proof and independent election proof');
  assert.equal((await x.r.tick()).status,'active');
  await x.c.seal();const s=x.f.witness.state;x.f.adapters.Neon.stage(s.epoch,s.checkpoint,x.f.adapters.Supabase.rows);
  x.overrides.Neon={remainingFraction:.93};x.overrides.Supabase={remainingFraction:.84};x.advance();
  assert.equal((await x.r.tick()).owner,'Supabase','healthy current owner retained instead of small quota advantage');
  assert.equal((await x.r.tick()).status,'active');
});

// Post-retirement cold-controller availability matrix. These are isolated
// SQLite protocol fixtures: one authority and an independent journal remain
// intact while every combination of four provider transports is interrupted.
// Restart means constructing a new coordinator/controller/witness wrapper
// over those same stores, not a hosted process restart or production eligibility.
const recoveryNames=['Neon','Supabase','Cloudflare D1','Turso'];
function outageNames(mask){return recoveryNames.filter((_,i)=>(mask&(1<<i))!==0);}
function outageTitle(mask){return outageNames(mask).join(' + ')||'none';}
function restartedRecovery(x){
  const w=x.makeW(),c=x.f.make(w);return {c,r:x.makeR(c,w)};
}
function setOutage(x,mask){
  for(const n of recoveryNames)x.f.adapters[n].offline=outageNames(mask).includes(n);
}
function activationCounts(x){
  return Object.fromEntries(recoveryNames.map(n=>[n,x.f.adapters[n].activationCalls]));
}
for(const owner of recoveryNames){
  test('active '+owner+' cold restart across all sixteen provider availability patterns',async t=>{
    const x=await recoveryFixture(t);
    assert.equal((await x.c.retire()).status,'retired_read_only');
    assert.equal((await x.c.begin(owner)).status,'pending');
    assert.equal((await x.c.resume()).status,'active');
    x.f.adapters[owner].write('21','acknowledged data');
    const before=x.f.witness.raw,committed=await x.journal(),calls=x.f.witness.calls,activations=activationCounts(x),legacy=x.f.legacyReads;
    let measurements=0;x.hook=async()=>{measurements++;};
    for(let mask=0;mask<16;mask++)await t.test('offline: '+outageTitle(mask),async()=>{
      setOutage(x,mask);const {r}=restartedRecovery(x);
      // No telemetry or alternate-provider proposal is necessary or safe
      // for an existing active owner, regardless of apparent spare quota.
      const report=await r.tick(),available=!outageNames(mask).includes(owner);
      assert.equal(report.status,available?'active_fixture_verified':'protected');
      assert.equal(report.owner,available?owner:null);
      assert.equal(report.productionEligible,false);
      assert.equal(x.f.witness.raw,before);assert.deepEqual(await x.journal(),committed);
      assert.equal(x.f.witness.calls,calls);assert.deepEqual(activationCounts(x),activations);
      assert.equal(x.f.legacyReads,legacy);assert.equal(measurements,0);
      setOutage(x,0);assert.equal(x.f.adapters[owner].rows[0][1],'acknowledged data');
      assert.deepEqual(recoveryNames.filter(n=>x.f.adapters[n].guard.phase==='active'),[owner]);
    });
  });

  test('pending '+owner+' cold restart never changes the exact target under provider outages',async t=>{
    for(let mask=0;mask<16;mask++)await t.test('offline: '+outageTitle(mask),async st=>{
      const x=await recoveryFixture(st);await x.c.retire();await x.c.begin(owner);
      const pending=x.f.witness.raw,journal=await x.journal(),calls=x.f.witness.calls,legacy=x.f.legacyReads;
      let measurements=0;x.hook=async()=>{measurements++;};
      setOutage(x,mask);const {r}=restartedRecovery(x),available=!outageNames(mask).includes(owner);
      const report=await r.tick();
      assert.equal(report.status,available?'active':'protected');assert.equal(report.owner,available?owner:null);
      assert.equal(report.productionEligible,false);
      assert.equal(x.f.witness.state.owner,owner);assert.equal(x.f.witness.calls,calls+(available?1:0));
      if(!available){
        assert.equal(x.f.witness.raw,pending);assert.deepEqual(await x.journal(),journal);
        assert.deepEqual(activationCounts(x),Object.fromEntries(recoveryNames.map(n=>[n,0])));
      }
      setOutage(x,0);
      // Fresh restart may now finish only the previously selected transfer;
      // no other candidate received an activation.
      if(!available)assert.equal((await restartedRecovery(x).r.tick()).status,'active');
      assert.deepEqual(activationCounts(x),Object.fromEntries(recoveryNames.map(n=>[n,n===owner?1:0])));
      assert.deepEqual(recoveryNames.filter(n=>x.f.adapters[n].guard.phase==='active'),[owner]);
      assert.equal(x.f.legacyReads,legacy);assert.equal(measurements,0);
      assert.equal((await x.journal()).committed.raw,x.f.witness.raw);
    });
  });

  test('sealed '+owner+' cold restart across all sixteen provider availability patterns',async t=>{
    for(let mask=0;mask<16;mask++)await t.test('offline: '+outageTitle(mask),async st=>{
      const x=await recoveryFixture(st);await x.c.retire();await x.c.begin(owner);await x.c.resume();
      const source=x.f.adapters[owner];source.write('21','last acknowledged canonical value');
      assert.equal((await x.c.seal()).status,'sealed');
      const s=x.f.witness.state,expectedRows=source.rows;
      // Independently staged exact sealed copies, no automatic replication
      // or proof inferred from telemetry (which stays healthy in this test).
      for(const n of recoveryNames)if(n!==owner)x.f.adapters[n].stage(s.epoch,s.checkpoint,expectedRows);
      const before=x.f.witness.raw,journal=await x.journal(),calls=x.f.witness.calls,legacy=x.f.legacyReads,activations=activationCounts(x);
      setOutage(x,mask);const {r}=restartedRecovery(x);x.advance();
      const available=recoveryNames.filter(n=>!outageNames(mask).includes(n));
      const expected=available.includes(owner)?owner:available[0]??null;
      const report=await r.tick();
      assert.equal(report.status,expected?'pending':'protected');assert.equal(report.owner,expected);
      assert.equal(report.productionEligible,false);
      if(!expected){
        assert.equal(x.f.witness.calls,calls);assert.equal(x.f.witness.raw,before);
        assert.deepEqual(await x.journal(),journal);assert.deepEqual(activationCounts(x),activations);
        setOutage(x,0);assert.deepEqual(recoveryNames.filter(n=>x.f.adapters[n].guard.phase==='active'),[]);
      }else{
        assert.equal(x.f.witness.calls,calls+1);
        // A second fresh controller resumes the same claimed provider even
        // during the original transport outage.
        assert.equal((await restartedRecovery(x).r.tick()).status,'active');
        assert.equal((await restartedRecovery(x).r.tick()).status,'active_fixture_verified');
        assert.equal(x.f.witness.state.epoch,'22');assert.equal(x.f.witness.state.owner,expected);
        assert.deepEqual(x.f.witness.state.checkpoint,s.checkpoint);
        assert.equal((await x.journal()).committed.raw,x.f.witness.raw);
        setOutage(x,0);assert.deepEqual(x.f.adapters[expected].rows,expectedRows);
        assert.deepEqual(recoveryNames.filter(n=>x.f.adapters[n].guard.phase==='active'),[expected]);
        assert.throws(()=>source.write('21','late old epoch'),/fenced/);
        assert.equal(x.f.witness.calls,calls+2);
      }
      assert.equal(x.f.legacyReads,legacy);
    });
  });
}

test('sealed failover skips healthy-looking stale/corrupt standbys and ambiguous proof blocks any alternate election',async t=>{
  const x=await recoveryFixture(t);await x.c.retire();await x.c.begin('Neon');await x.c.resume();
  x.f.adapters.Neon.write('21','latest');await x.c.seal();
  const s=x.f.witness.state;
  // Supabase deliberately stays at the earlier epoch. D1 has matching
  // metadata but corrupt rows. Turso holds the complete exact seal.
  for(const n of ['Cloudflare D1','Turso'])x.f.adapters[n].stage(s.epoch,s.checkpoint,x.f.adapters.Neon.rows);
  x.f.adapters['Cloudflare D1'].corrupt();x.f.adapters.Neon.offline=true;
  const {r}=restartedRecovery(x);x.advance();
  assert.equal((await r.tick()).owner,'Turso');
  assert.equal((await restartedRecovery(x).r.tick()).status,'active');
  assert.equal(x.f.witness.state.owner,'Turso');
  assert.equal(x.f.adapters.Supabase.activationCalls,0);assert.equal(x.f.d1.activationCalls,0);
  // An unavailable journal or an independently observed authority rollback
  // must fail closed even when all qualified-looking candidates are present.
  x.f.adapters.Neon.offline=false;const before=x.f.witness.calls,active=x.f.witness.raw,journal=await x.journal();
  x.offline=true;
  assert.equal((await restartedRecovery(x).r.tick()).status,'protected');
  x.offline=false;x.f.witness.restore(JSON.stringify(s));
  assert.equal((await restartedRecovery(x).r.tick()).status,'protected');
  assert.equal(x.f.witness.calls,before);assert.deepEqual(await x.journal(),journal);
  x.f.witness.restore(active);
  assert.equal((await restartedRecovery(x).r.tick()).status,'active_fixture_verified');
});

// Triple application-DB outage acceptance conditions. Independent authority
// and journal remain separate fixture stores. A reachable survivor is not
// proof of data freshness or exclusive ownership; tests use native synthetic
// SQLite guards and data, never hosted failover or production eligibility.
test('a sole application database may start only with the exact retired genesis or sealed checkpoint and available coordination',async t=>{
 for(const survivor of recoveryNames)await t.test(survivor,async st=>{
  const others=recoveryNames.filter(n=>n!==survivor),mask=recoveryNames.reduce((m,n,i)=>m|(n===survivor?0:1<<i),0);
  const old=others[0];
  // Cold, retired genesis; three transports unavailable, but exact survivor
  // data and independently intact coordination suffice.
  {
   const x=await recoveryFixture(st);await x.c.retire();
   const legacy=x.f.legacyReads;x.f.legacyOffline=true;setOutage(x,mask);x.advance();
   const cold=restartedRecovery(x).r;assert.equal((await cold.tick()).reason,'cooldown');x.advance();
   const claimed=await cold.tick();assert.equal(claimed.status,'pending');assert.equal(claimed.owner,survivor);
   assert.equal((await restartedRecovery(x).r.tick()).status,'active');
   const report=await restartedRecovery(x).r.tick();assert.equal(report.status,'active_fixture_verified');assert.equal(report.owner,survivor);assert.equal(report.productionEligible,false);
   assert.equal(x.f.legacyReads,legacy);
   setOutage(x,0);assert.deepEqual(recoveryNames.filter(n=>x.f.adapters[n].guard.phase==='active'),[survivor]);
  }
  // Dirty inaccessible previous writer: even a synthetic exact data copy
  // is insufficient without an independently sealed/fenced source.
  {
   const x=await recoveryFixture(st);await x.c.retire();await x.c.begin(old);await x.c.resume();
   const source=x.f.adapters[old];source.write('21','last acknowledged dirty value');
   const dirtyCopy={...cp,revision:'101',digest:hash(source.rows)};
   x.f.adapters[survivor].stage('21',dirtyCopy,source.rows);
   const before=x.f.witness.raw,journal=await x.journal(),calls=x.f.witness.calls,activations=activationCounts(x);
   setOutage(x,mask);
   assert.equal((await restartedRecovery(x).r.tick()).status,'protected');
   assert.equal(x.f.witness.raw,before);assert.deepEqual(await x.journal(),journal);assert.equal(x.f.witness.calls,calls);assert.deepEqual(activationCounts(x),activations);
   setOutage(x,0);assert.equal(source.guard.phase,'active');assert.equal(x.f.adapters[survivor].guard.phase,'standby');
  }
  // A sealed prior writer and the only reachable standby; stale epoch,
  // corrupt data, and either missing independent coordination store
  // individually block. Recovery uses the verified copy without old owner.
  {
   const x=await recoveryFixture(st);await x.c.retire();await x.c.begin(old);await x.c.resume();
   const source=x.f.adapters[old];source.write('21','latest sealed value');assert.equal((await x.c.seal()).status,'sealed');
   const sealed=x.f.witness.state,rows=source.rows,before=x.f.witness.raw,journal=await x.journal(),calls=x.f.witness.calls,activations=activationCounts(x);
   function unchanged(){assert.equal(x.f.witness.calls,calls);assert.equal(x.f.witness.raw,before);assert.deepEqual(activationCounts(x),activations);}
   setOutage(x,mask);
   const coldEligible=()=>{const {r}=restartedRecovery(x);x.advance();return r;};
   assert.equal((await coldEligible().tick()).status,'protected');unchanged();
   x.f.adapters[survivor].stage(sealed.epoch,sealed.checkpoint,rows);x.f.adapters[survivor].corrupt();
   assert.equal((await coldEligible().tick()).status,'protected');unchanged();
   x.f.adapters[survivor].stage(sealed.epoch,sealed.checkpoint,rows);
   x.offline=true;
   assert.equal((await coldEligible().tick()).status,'protected');unchanged();x.offline=false;
   x.f.witness.offline=true;
   assert.equal((await coldEligible().tick()).status,'protected');unchanged();x.f.witness.offline=false;
   assert.deepEqual(await x.journal(),journal);
   const claimed=await coldEligible().tick();assert.equal(claimed.status,'pending');assert.equal(claimed.owner,survivor);
   assert.equal((await restartedRecovery(x).r.tick()).status,'active');
   assert.equal((await restartedRecovery(x).r.tick()).status,'active_fixture_verified');
   assert.equal(x.f.witness.state.owner,survivor);
   setOutage(x,0);assert.deepEqual(x.f.adapters[survivor].rows,rows);
   assert.deepEqual(recoveryNames.filter(n=>x.f.adapters[n].guard.phase==='active'),[survivor]);
   assert.throws(()=>source.write('21','late old epoch'),/fenced/);
  }
 });
});

