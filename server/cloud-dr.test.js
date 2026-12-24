'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {endpoint}=require('./cloud-postgres');
const {router}=require('./cloud-router');
const {initial}=require('./cloud-ledger');
const {budget}=require('./cloud-storage');
test('two PostgreSQL databases, failover, failback, stale writers and quota pressure',async t=>{
  const engines={},db={},offline=new Set();
  let neonConnections=0;
  let at=Date.parse('2026-01-01T00:00:00Z'),state=initial(),witnessDown=false;
  const now=()=>at;
  const stores={neon:budget('Neon','writer',50,true,now),supabase:budget('Supabase','copy',500,true,now)};
  const witness={
    async init(){return this.load();},
    async load(){if(witnessDown)throw Error('witness down');return structuredClone(state);},
    async cas(a,b){if(witnessDown||JSON.stringify(state)!==JSON.stringify(a))throw Error('CAS rejected');state=structuredClone(b);return b;}
  };
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();
    t.after(()=>pg.close());
    await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=endpoint(name,{async connect(){
      if(name==='Neon')neonConnections++;
      if(offline.has(name))throw Error('offline');
      return {release(){},async query(sql,p){
        if(typeof sql==='object')return pg.query(sql.text,sql.values);
        if(sql.startsWith('BEGIN;'))return pg.exec(sql);
        return pg.query(sql,p);
      }};
    }},()=>{});
  }
  const make=()=>router({db,witness,now,stores,log:(...a)=>t.diagnostic(a.join(' '))});
  const r=make();await r.init();
  await r.query('CREATE TABLE ytmr_docs_v1(id text PRIMARY KEY, config jsonb NOT NULL, clock bigint, secret_hash text UNIQUE)');
  await r.query("INSERT INTO ytmr_docs_v1 VALUES ('a',$1,9223372036854775807,'hash')",['{"title":"saved"}']);
  for(const [file,fn] of [['neon-store','createDeviceStore'],['calendar-neon','createCalendarCloud'],
    ['device-activity','createActivity'],['listening-stats','createListeningStore'],['ai-shares','createAiShares'],
    ['companion-backup','createCompanionBackup'],['system-center','createSystem'],['system-ops','createOps']]){
    await require('./'+file)[fn](r.query).init();
  }
  await require('./phone-layout').createPhoneLayoutStore(r.query,{leases:true}).load('a'.repeat(64));
  await r.query("INSERT INTO ytmr_ai_shares_v1(id,room,secret_hash,config) VALUES ('doc','room','link-hash','{}')");
  await r.query("INSERT INTO ytmr_devices_v1(id,data) VALUES ('device','{}')");
  const stale=make();await stale.init();
  await r.tick(true);assert.equal(state.ready,true);
  assert.equal(await r.standbySnapshot(async()=>42),42);
  const read="SELECT clock::text AS clock,secret_hash FROM ytmr_docs_v1 WHERE id='a'";
  assert.equal((await r.query(read))[0].clock,'9223372036854775807');
  const idleConnections=neonConnections;
  at+=31*60000;
  await r.tick();
  assert.equal((await r.query(read))[0].clock,'9223372036854775807');
  assert.equal(neonConnections,idleConnections,'sealed idle reads and monitoring leave Neon asleep');
  assert.equal(state.source,'Neon');
  await assert.rejects(engines.Neon.query('DELETE FROM ytmr_docs_v1'),/fenced/);
  // Inject replica corruption outside normal application permissions.
  await engines.Supabase.exec("ALTER TABLE ytmr_live.ytmr_docs_v1 DISABLE TRIGGER ytmr_fence; UPDATE ytmr_live.ytmr_docs_v1 SET clock=0; ALTER TABLE ytmr_live.ytmr_docs_v1 ENABLE TRIGGER ytmr_fence");
  await assert.rejects(r.standbySnapshot(async()=>42),/Verification failed/);
  assert.equal(r.status().replication.ready,false,'corrupt standby quarantined');
  offline.add('Neon');
  await assert.rejects(r.query('SELECT 1'),/Verification failed/);
  assert.equal(state.source,'Neon','a diverged standby never wins the election');
  offline.clear();at+=30000;
  await r.tick(true);
  assert.equal(state.ready,true);
  assert.equal(state.history[0].kind,'repair');
  assert.equal((await engines.Supabase.query("SELECT clock::text AS value FROM ytmr_live.ytmr_docs_v1")).rows[0].value,'9223372036854775807');
  offline.add('Neon');
  witnessDown=true;
  await assert.rejects(r.query(read));
  assert.equal(state.source,'Neon');
  witnessDown=false;
  assert.equal((await r.query(read))[0].secret_hash,'hash');
  if(state.source==='Neon')await r.query(read);
  assert.equal(state.source,'Supabase');
  assert.equal((await r.query("SELECT secret_hash FROM ytmr_ai_shares_v1 WHERE id='doc'"))[0].secret_hash,'link-hash');
  assert.equal((await r.query("SELECT id FROM ytmr_devices_v1"))[0].id,'device');
  await r.query("UPDATE ytmr_docs_v1 SET clock=10 WHERE id='a'");
  offline.add('Supabase');
  await assert.rejects(r.query(read));
  offline.delete('Neon');
  await assert.rejects(r.query(read));
  assert.equal(state.source,'Supabase','a dirty writer cannot be replaced');
  offline.clear();
  await stale.query("UPDATE ytmr_docs_v1 SET clock=11 WHERE id='a'");
  assert.equal((await r.query(read))[0].clock,'11');
  at+=61000;await r.tick(true);
  assert.equal(state.ready,true);
  at+=310000;await r.tick(true);
  assert.equal(state.source,'Neon');
  assert.equal((await r.query(read))[0].clock,'11');
  await r.query("DELETE FROM ytmr_docs_v1 WHERE id='a'");
  at+=60000;await r.tick(true);
  assert.equal(state.ready,true);
  for(let i=0;i<50;i++)stores.neon.observe(10);
  at+=60000;await r.tick();
  assert.equal(state.source,'Supabase');
  assert.deepEqual(await r.query(read),[]);
  assert.equal(state.history[0].reason,'quota_pressure');
  assert.equal(state.history.length,4);
  at+=60000;await r.tick(true);
  assert.equal(state.ready,true);
  // Lose the response after the witness commits but before sending the SQL.
  const cas=witness.cas.bind(witness);
  witness.cas=async(a,b)=>{await cas(a,b);witness.cas=cas;throw Error('reply lost');};
  await r.query("INSERT INTO ytmr_docs_v1 VALUES ('once','{}',1,NULL)");
  assert.equal((await r.query("SELECT count(*)::text AS n FROM ytmr_docs_v1"))[0].n,'1');
  // A lost database commit acknowledgement MUST NOT replay the application write.
  const tx=db.Supabase.transaction;
  db.Supabase.transaction=async fn=>{await tx(fn);db.Supabase.transaction=tx;throw Error('ambiguous commit');};
  await assert.rejects(r.query("UPDATE ytmr_docs_v1 SET clock=clock+1 WHERE id='once'"),/ambiguous commit/);
  assert.equal((await r.query("SELECT clock::text AS value FROM ytmr_docs_v1 WHERE id='once'"))[0].value,'2');

  // Verified provider telemetry changes routing while keeping the internal
  // request budget separate. Reset the internal budget before this scenario.
  at+=86400000;await r.tick(true);
  at+=310000;await r.tick(true);
  assert.equal(state.source,'Neon');
  let sample={at,pressure:'critical'};
  stores.neon.providerPressure=after=>sample&&sample.at>(after??-Infinity)?sample.pressure:'unknown';
  await r.query("UPDATE ytmr_docs_v1 SET clock=3 WHERE id='once'");
  offline.add('Supabase');
  at+=30000;await r.tick(true);
  assert.equal(state.ready,false);
  assert.equal(state.source,'Neon','quota pressure cannot transfer a dirty generation');
  offline.clear();
  at+=30000;await r.tick(true);
  assert.equal(state.source,'Supabase');
  assert.equal(state.history[0].reason,'provider_quota');
  assert.equal(state.neonQuotaHoldAt,at);
  assert.equal((await r.query("SELECT clock::text AS value FROM ytmr_docs_v1 WHERE id='once'"))[0].value,'3');

  const restarted=make();await restarted.init();
  sample=null;
  at+=30000;await restarted.tick(true);
  at+=310000;await restarted.tick(true);
  assert.equal(state.ready,true);
  assert.equal(state.source,'Supabase','lost telemetry does not lift a quota hold');
  sample={at:state.neonQuotaHoldAt,pressure:'normal'};
  const heldConnections=neonConnections;
  for(let i=0;i<4;i++)assert.deepEqual(await restarted.query(read),[]);
  assert.equal(neonConnections,heldConnections,'held Neon does not receive optional reads');
  at+=310000;await restarted.tick(true);
  assert.equal(state.source,'Supabase','an old normal sample does not clear the hold');
  sample={at,pressure:'normal'};
  at+=310000;await restarted.tick(true);
  assert.equal(state.source,'Neon');
  assert.equal(state.neonQuotaHoldAt,undefined);
  assert.equal((await restarted.query("SELECT clock::text AS value FROM ytmr_docs_v1 WHERE id='once'"))[0].value,'3');
});
