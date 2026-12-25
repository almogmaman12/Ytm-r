'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {migration,statements}=require('./cloud-portable');
const {GUARD,TICKET,fenceMigration,guardedBatch}=require('./cloud-sqlite-fence');
const {RECEIPT,receiptMigration,providers,fixtureAdapter,isolatedElection}=require('./cloud-portable-election');
const epoch='9007199254740993',scope='a'.repeat(64),other='b'.repeat(64);
const upsert=(value='{}')=>statements('d1','ytmr_ops_prefs_v1').upsert({scope,data:value});
async function fixture(t,{initialEpoch=epoch}={}){
  const dbs={},adapters={},offline=new Set(),lost=new Map(),hook=new Map();
  for(const name of providers){
    const db=dbs[name]=new DatabaseSync(':memory:');t.after(()=>db.close());
    for(const {sql} of migration(undefined,name==='Turso'?'turso':'d1'))db.exec(sql);
    db.prepare('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (?,?)').run(scope,'{"old":true}');
    for(const {sql} of [...fenceMigration(),...receiptMigration()])db.exec(sql);
    db.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10,phase=?').run(initialEpoch,name==='Neon'?'frozen':'standby');
    const runAtomic=async batch=>{
      if(offline.has(name))throw Error('Provider offline');
      const before=hook.get(name);if(before){hook.delete(name);await before(batch);}
      db.exec('BEGIN IMMEDIATE');let rows;
      try{
        rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
      const predicate=lost.get(name);
      if(predicate&&predicate(batch)){lost.delete(name);throw Error('Lost provider acknowledgement');}
      return rows;
    };
    const adapter=adapters[name]=fixtureAdapter({provider:name==='Turso'?'turso':'d1',runAtomic});
    const snap=await adapter.capture();
    db.prepare('UPDATE '+GUARD+' SET digest=?').run(snap.seal.digest);
  }
  const initial={version:1,source:'Neon',epoch:initialEpoch,ready:true,checkpoint:(await adapters.Neon.capture()).seal,transfer:null};
  // The ONLY witness is an isolated SQLite emulation of a single linearizable
  // Cloudflare D1 CAS table. No independent fallback or production bootstrap.
  const authorityDb=new DatabaseSync(':memory:');t.after(()=>authorityDb.close());
  authorityDb.exec('CREATE TABLE writer_fixture(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  authorityDb.prepare('INSERT INTO writer_fixture VALUES (1,?)').run(JSON.stringify(initial));
  let witnessDown=false,loseCas=false,reads=0,casCalls=0;
  const get=()=>JSON.parse(authorityDb.prepare('SELECT body FROM writer_fixture WHERE id=1').get().body);
  const restore=state=>authorityDb.prepare('UPDATE writer_fixture SET body=? WHERE id=1').run(JSON.stringify(state));
  const witness={
    async load(){reads++;if(witnessDown)throw Error('Witness offline');return get();},
    async cas(old,next){
      casCalls++;if(witnessDown)throw Error('Witness offline');
      const rows=authorityDb.prepare('UPDATE writer_fixture SET body=? WHERE id=1 AND body=? RETURNING id').all(JSON.stringify(next),JSON.stringify(old));
      if(rows.length!==1)throw Error('CAS lost');
      if(loseCas){loseCas=false;witnessDown=true;throw Error('Lost CAS acknowledgement');}
      return next;
    }
  };
  const guard=n=>dbs[n].prepare('SELECT CAST(epoch AS TEXT) AS epoch,phase,CAST(revision AS TEXT) AS revision,digest FROM '+GUARD).get();
  const row=n=>dbs[n].prepare('SELECT data FROM ytmr_ops_prefs_v1 WHERE scope=?').get(scope).data;
  const active=()=>providers.filter(n=>guard(n).phase==='active');
  function replica(target,seal,value){
    // Test-only emulation of a separate verified replication engine:
    // invalidate the guard, copy synthetic data as privileged fixture setup,
    // then re-install all mutation triggers and mark exact nonactive seal.
    const db=dbs[target];
    db.prepare('UPDATE '+GUARD+" SET phase='standby',digest=''").run();
    for(const verb of ['insert','update','delete'])db.exec('DROP TRIGGER fence_ytmr_ops_prefs_v1_'+verb);
    db.prepare('UPDATE ytmr_ops_prefs_v1 SET data=? WHERE scope=?').run(value,scope);
    for(const {sql} of fenceMigration().filter(x=>x.sql.startsWith('CREATE TRIGGER "fence_ytmr_ops_prefs_v1_')))db.exec(sql);
    db.prepare('UPDATE '+GUARD+" SET epoch=CAST(? AS INTEGER),revision=CAST(? AS INTEGER),digest=?,phase='standby'").run(seal.epoch,seal.revision,seal.digest);
  }
  return {initial,dbs,adapters,offline,lost,hook,witness,get,restore,guard,row,active,replica,
    down:v=>witnessDown=v,lose:()=>loseCas=true,reads:()=>reads,casCalls:()=>casCalls,
    make:()=>isolatedElection({witness,adapters})};
}
test('single verified D1 authority promotes an identical sealed D1/Turso fixture despite both PGs offline, then freezes and fails back',async t=>{
  const f=await fixture(t),router=f.make();
  assert.equal((await router.boot()).eligible,false);
  f.offline.add('Neon');f.offline.add('Supabase');
  const elected=await router.promote('Cloudflare D1');
  assert.deepEqual(elected,{source:'Cloudflare D1',epoch:'9007199254740994',writerConfirmed:true,eligible:false});
  assert.deepEqual(f.active(),['Cloudflare D1']);
  assert.equal(f.guard('Neon').phase,'frozen');
  await router.write([upsert('{"new":true}')]);
  assert.equal(f.row('Cloudflare D1'),'{"new":true}');
  const seal=await router.freeze();
  assert.equal(seal.epoch,elected.epoch);assert.equal(seal.revision,'11');
  assert.deepEqual(f.active(),[]);assert.equal(f.get().ready,false);
  await assert.rejects(router.write([upsert('{"late":true}')]),/not confirmed/);
  await assert.rejects(router.promote('Turso'),/No locally certified/);
  await assert.rejects(router.publish(seal,['Turso']),/Sealed data mismatch/);
  assert.equal(f.get().ready,false);
  f.replica('Turso',seal,'{"new":true}');
  assert.equal((await router.publish(seal,['Turso'])).ready,true);
  assert.equal((await router.promote('Turso')).source,'Turso');
  assert.deepEqual(f.active(),['Turso']);
  await assert.rejects(f.adapters['Cloudflare D1'].write(elected.epoch,[upsert()]),/not confirmed/);
  f.offline.clear();
  const newer=await router.freeze();
  f.replica('Neon',newer,'{"new":true}');
  await router.publish(newer,['Neon']);
  const back=await router.promote('Neon');
  assert.equal(back.epoch,'9007199254740996');
  assert.deepEqual(f.active(),['Neon']);assert.equal(f.row('Neon'),'{"new":true}');
});
test('two independent relays racing the same sealed authority cannot activate different writers',async t=>{
  const f=await fixture(t),a=f.make(),b=f.make();await a.boot();await b.boot();
  const results=await Promise.allSettled([a.promote('Turso'),b.promote('Cloudflare D1')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(f.active().length,1);assert.deepEqual(f.active(),[f.get().source]);
  assert.equal(f.get().epoch,'9007199254740994');
  assert.equal(f.get().ready,false);
  assert.equal(f.guard('Neon').phase,'frozen');
});
test('lost witness CAS acknowledgement with partition never activates speculative writer; cold verified restart resolves exact winner',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();f.lose();
  await assert.rejects(a.promote('Turso'),/Witness offline/);
  assert.equal(f.get().source,'Turso');assert.equal(f.get().ready,false);assert.deepEqual(f.active(),[]);
  await assert.rejects(a.write([upsert()]),/Witness offline/);
  await assert.rejects(a.recover(),/Witness offline/);
  f.down(false);
  const restarted=f.make();await restarted.boot();
  assert.equal((await restarted.recover()).source,'Turso');
  assert.deepEqual(f.active(),['Turso']);
});
test('lost activation and freeze acknowledgements require exact readback recovery and never replay application SQL',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();
  f.lost.set('Turso',ops=>ops.some(x=>x.sql.includes("SET phase='active',epoch=")));
  await assert.rejects(a.promote('Turso'),/Lost provider acknowledgement/);
  assert.deepEqual(f.active(),['Turso']);assert.equal(f.get().ready,false);
  assert.equal((await a.recover()).writerConfirmed,true);
  f.lost.set('Turso',ops=>ops.some(x=>x.sql.includes("SET phase='frozen',digest=")));
  await assert.rejects(a.freeze(),/Lost provider acknowledgement/);
  assert.deepEqual(f.active(),[]);assert.equal(f.get().ready,false);
  await assert.rejects(a.promote('Supabase'),/No locally certified/);
  const proof=await a.freeze();f.replica('Supabase',proof,'{"old":true}');
  assert.equal((await a.publish(proof,['Supabase'])).ready,true);
});
test('activation receipt binds exact witness transfer and rejects fabricated or rolled-back local proof',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();await a.promote('Turso');
  const receipt=f.dbs.Turso.prepare('SELECT transfer_id FROM '+RECEIPT).get();
  assert.equal(receipt.transfer_id,f.get().transfer.id);
  f.dbs.Turso.prepare('UPDATE '+RECEIPT+' SET transfer_id=?').run('1'.repeat(64));
  await assert.rejects(a.recover(),/Activation receipt mismatch/);
  await assert.rejects(a.write([upsert()]),/Writer not confirmed/);
  await assert.rejects(f.make().boot(),/Activation receipt mismatch/);
});
test('witness outages block fresh elections, writes, freeze and seal publication; no independent fallback',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();f.down(true);
  await assert.rejects(a.promote('Turso'),/Witness offline/);
  assert.deepEqual(f.active(),[]);assert.equal(f.casCalls(),0);
  f.down(false);await a.promote('Turso');
  f.down(true);
  await assert.rejects(a.write([upsert('{"unsafe":true}')]),/Witness offline/);
  await assert.rejects(a.freeze(),/Witness offline/);
  assert.equal(f.row('Turso'),'{"old":true}');
  f.down(false);const proof=await a.freeze();f.replica('Supabase',proof,'{"old":true}');
  f.down(true);await assert.rejects(a.publish(proof,['Supabase']),/Witness offline/);
  assert.equal(f.get().ready,false);assert.deepEqual(f.active(),[]);
});
test('stale/corrupt/schema-divergent candidates are never elected',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();
  f.dbs.Turso.prepare('UPDATE '+GUARD+" SET digest=?").run('1'.repeat(64));
  await assert.rejects(a.promote('Turso'),/Sealed data mismatch/);
  f.replica('Turso',f.initial.checkpoint,'{"corrupt":true}');
  await assert.rejects(a.promote('Turso'),/Sealed data mismatch/);
  f.replica('Turso',f.initial.checkpoint,'{"old":true}');
  f.dbs.Turso.exec('CREATE TABLE unrelated_fixture(id INTEGER PRIMARY KEY)');
  await assert.rejects(a.promote('Turso'),/Schema mismatch/);
  assert.equal(f.casCalls(),0);assert.deepEqual(f.active(),[]);
});
test('cold start refuses restored old witness when newer active peer is unavailable or observable',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();await a.promote('Turso');await a.write([upsert('{"newer":true}')]);
  f.restore(f.initial);f.offline.add('Turso');
  const cold=f.make();await assert.rejects(cold.boot(),/Provider offline/);
  await assert.rejects(cold.promote('Cloudflare D1'),/Cold guard verification required/);
  f.offline.clear();await assert.rejects(cold.boot(),/Conflicting guard/);
  assert.deepEqual(f.active(),['Turso']);assert.equal(f.row('Turso'),'{"newer":true}');
  await assert.rejects(a.write([upsert()]),/Authority rollback/);
});
test('a newer write after snapshot prevents freezing an older revision, and maximum epoch cannot wrap',async t=>{
  const f=await fixture(t),a=f.make();await a.boot();await a.promote('Turso');
  // Adapter-level race: capture a consistent proof, then write before the
  // atomic guarded freeze CAS. No old snapshot can become a frozen proof.
  const captured=await f.adapters.Turso.capture();
  await a.write([upsert('{"afterCapture":true}')]);
  await assert.rejects(f.adapters.Turso.freeze(captured),/Freeze not confirmed/);
  assert.equal(f.guard('Turso').phase,'active');
  assert.equal((await a.freeze()).revision,'11');
  const max=await fixture(t,{initialEpoch:'9223372036854775807'}),b=max.make();await b.boot();
  await assert.rejects(b.promote('Turso'),/Epoch exhausted/);assert.equal(max.casCalls(),0);
});
