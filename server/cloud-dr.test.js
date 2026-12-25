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
  // Actual named-operation transport uses a single guarded transaction.
  // A failed second statement cannot leave the first mutation committed.
  const firstBatch=await r.batch([
    {sql:"INSERT INTO ytmr_docs_v1 VALUES ('batch','{}',1,NULL)",params:[]},
    {sql:"UPDATE ytmr_docs_v1 SET clock=2 WHERE id='batch' RETURNING clock::text AS clock",params:[]}
  ]);
  assert.equal(firstBatch[1][0].clock,'2');
  await assert.rejects(r.batch([
    {sql:"UPDATE ytmr_docs_v1 SET clock=3 WHERE id='batch'",params:[]},
    {sql:"INSERT INTO ytmr_docs_v1 VALUES ('batch','{}',4,NULL)",params:[]}
  ]));
  assert.equal((await r.query("SELECT clock::text AS clock FROM ytmr_docs_v1 WHERE id='batch'"))[0].clock,'2');
  await r.query("DELETE FROM ytmr_docs_v1 WHERE id='batch'");

  for(const [file,fn] of [['neon-store','createDeviceStore'],['calendar-neon','createCalendarCloud'],
    ['device-activity','createActivity'],['listening-stats','createListeningStore'],['ai-shares','createAiShares'],
    ['companion-backup','createCompanionBackup'],['system-center','createSystem'],['system-ops','createOps']]){
    await require('./'+file)[fn](r.query).init();
  }
  await require('./phone-layout').createPhoneLayoutStore(r.query,{leases:true}).load('a'.repeat(64));
  await r.query("INSERT INTO ytmr_ai_shares_v1(id,room,secret_hash,config) VALUES ('doc','room','link-hash','{}')");
  await r.query("INSERT INTO ytmr_devices_v1(id,data) VALUES ('device','{}')");
  const named=r.named();
  const namedDevice={id:'a'.repeat(16),hash:'c'.repeat(64),token:'fictional-token-abcdefghijkl',name:'Portable fixture',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
  await named.insertDevice(namedDevice);
  const tracked=r.named(async(batch,run)=>{const result=await run();await assert.rejects(run(),/already dispatched/);return result;});
  assert.deepEqual(await tracked.lookupDevice(namedDevice.id),namedDevice);
  await assert.rejects(r.named(async()=>[[]]).lookupDevice(namedDevice.id),/was not dispatched/);
  assert.deepEqual(await named.lookupDevice(namedDevice.id),namedDevice);
  const stale=make();await stale.init();
  await r.tick(true);assert.equal(state.ready,true);
  const sealedState=structuredClone(state);
  assert.equal((await named.listeningStats('a'.repeat(64),'2026-01-01','2026-01-02')).ms,'0');
  assert.deepEqual(state,sealedState,'reading statistics must preserve the verified seal');
  assert.equal(await r.standbySnapshot(async()=>42),42);
  const beforeSnapshot=neonConnections;
  const snapshot=await r.portableSnapshot(async(q,proof)=>{
    assert.equal(proof.source,'Neon');
    assert.equal(proof.epoch,String(state.epoch));
    return (await q("SELECT clock::text AS value FROM ytmr_docs_v1"))[0].value;
  });
  assert.equal(snapshot.data,'9223372036854775807');
  assert.equal(neonConnections,beforeSnapshot,'optional snapshot uses Supabase and leaves Neon asleep');
  assert.equal(await r.confirmSeal(snapshot.proof),true);
  assert.equal(await r.confirmShadowSeal(snapshot.proof),'current');
  assert.equal(await r.confirmShadowSeal({...snapshot.proof}),false,'only the actual captured immutable proof is recognized');
  assert.equal(await r.confirmSeal({...snapshot.proof,digest:'0'.repeat(64)}),false);
  await assert.rejects(r.portableSnapshot(q=>q('UPDATE ytmr_writer_guard SET epoch=99')),/Read-only snapshot export/);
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
  const oldSeal=structuredClone(state);
  offline.add('Neon');
  witnessDown=true;
  await assert.rejects(r.query(read));
  assert.equal(state.source,'Neon');
  witnessDown=false;
  assert.equal((await r.query(read))[0].secret_hash,'hash');
  if(state.source==='Neon')await r.query(read);
  assert.equal(state.source,'Supabase');
  assert.deepEqual(await named.lookupDevice(namedDevice.id),namedDevice,'same named API continues after verified provider transition');
  assert.equal((await r.query("SELECT secret_hash FROM ytmr_ai_shares_v1 WHERE id='doc'"))[0].secret_hash,'link-hash');
  assert.equal((await r.query("SELECT id FROM ytmr_devices_v1"))[0].id,'device');
  await r.query("UPDATE ytmr_docs_v1 SET clock=10 WHERE id='a'");
  assert.equal(await r.confirmSeal(snapshot.proof),false);
  assert.equal(await r.confirmShadowSeal(snapshot.proof),'historical','older exact capture may finish only as a historical shadow');
  assert.equal(await r.confirmShadowSeal({...snapshot.proof}),false);
  assert.equal(await r.portableSnapshot(async()=>null),null);
  // Reproduce the dangerous exact restore: the old Neon guard is intact,
  // the newly active Supabase has newer writes and is unreachable, and D1
  // is restored to the last old verified seal. Cold startup must not reopen.
  const activeSeal=state;
  state=oldSeal;offline.clear();offline.add('Supabase');
  const restored=make();
  await assert.rejects(restored.init(),/offline/);
  assert(restored.uncertain());
  assert.deepEqual(state,oldSeal);
  state=activeSeal;offline.clear();
  witnessDown=true;
  assert.equal(await r.confirmShadowSeal(snapshot.proof),false,'witness outage blocks historical replication too');
  await assert.rejects(r.query("UPDATE ytmr_docs_v1 SET clock=91 WHERE id='a'"));
  await assert.rejects(r.query(read));
  assert.equal(r.status().witness,'uncertain');
  witnessDown=false;
  assert.equal((await r.query(read))[0].clock,'10');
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

  const validState=state;
  state={...state,epoch:state.epoch-1,source:'Neon',ready:true};
  await assert.rejects(make().init(),/Conflicting database fence/);
  // A restored witness cannot authorize the old frozen owner if the newer
  // owner is unreachable. A single guard would hide divergent committed data.
  offline.add('Supabase');
  await assert.rejects(make().init(),/offline/);
  offline.clear();
  state=validState;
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
  let targetCapacity={complete:false,remainingFraction:.95};
  stores.neon.providerCapacity=()=>targetCapacity;
  stores.supabase.providerCapacity=()=>({complete:true,remainingFraction:.80});
  at+=310000;await restarted.tick(true);
  assert.equal(state.source,'Supabase','incomplete quota cannot cause elective failback');
  targetCapacity={complete:true,remainingFraction:.92};
  at+=310000;await restarted.tick(true);
  assert.equal(state.source,'Supabase','small advantage does not cause elective failback');
  stores.supabase.providerCapacity=()=>({complete:true,remainingFraction:.60});
  at+=310000;await restarted.tick(true);
  assert.equal(state.source,'Neon','material verified headroom can justify fenced failback');
  delete stores.neon.providerCapacity;delete stores.supabase.providerCapacity;
  assert.equal(state.neonQuotaHoldAt,undefined);
  assert.equal((await restarted.query("SELECT clock::text AS value FROM ytmr_docs_v1 WHERE id='once'"))[0].value,'3');
  // Use the real PG routing path and bounded cache operations for every
  // provider subset. Primary-only query avoids hiding a failed writer.
  const {createManager}=require('./cloud-manager');
  let combinations=0;
  at+=60000;await restarted.tick(true);
  assert(state.ready);
  const layout={landing:'dashboard',density:'normal',actions:[],
    cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),
    nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
  for(let mask=0;mask<64;mask++){
    offline.clear();witnessDown=false;
    const running=make();await running.init();
    if(mask&1)offline.add('Neon');
    if(mask&2)offline.add('Supabase');
    witnessDown=!!(mask&4);
    const replicas={};
    for(const [key,bit] of [['d1',4],['redis',8],['kv',16],['turso',32]]){
      const target=replicas[key]=budget(key,'synthetic',500,true,now);
      target.access=async(_,value)=>{
        if(mask&bit)throw Error('provider offline');
        if(value)target.value=value;
        return target.value;
      };
    }
    const mgr=createManager({stores:{...stores,...replicas},env:{DATABASE_URL:'synthetic-only'},now,
      primary:{load:async()=>({layout,updated:42})},probes:{probe:async()=>({providers:{}})},
      serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
    await mgr.layout.load('fixture');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal((await mgr.report()).pending,[4,8,16,32].filter(bit=>mask&bit).length);
    const instance=make();
    const before=structuredClone(state);
    if(witnessDown||offline.size){
      await assert.rejects(instance.init());
      assert.deepEqual(state,before);
      assert(instance.uncertain());
    }else await instance.init();
    // A previously verified relay can fail over using its in-memory
    // high-water mark, but cold starts require both guards.
    const primaryOnly="SELECT clock::text AS v FROM \"ytmr_docs_v1\" WHERE id='once'";
    if(witnessDown||offline.size===2){
      await assert.rejects(running.query(primaryOnly));
      assert(running.uncertain());
      assert.equal(running.status().replication.ready,false);
      assert.deepEqual(state,before);
    }else{
      assert.equal((await running.query(primaryOnly))[0].v,'3');
      assert(!offline.has(state.source));
      assert.equal(running.uncertain(),false);
    }
    offline.clear();witnessDown=false;
    if(!state.ready){at+=60000;await running.tick(true);}
    assert(state.ready);
    combinations++;
  }
  assert.equal(combinations,64);
});

test('warm owner with verified exhausted peer: no checkpoint, no cold bypass, monotonic revision',async t=>{
  const db={},engines={};let at=Date.parse('2026-12-25T00:00:00Z'),state=initial(),neonQuota=false,reportedQuota=false,neonConnections=0,casCalls=0;
  const witness={init:async()=>structuredClone(state),load:async()=>structuredClone(state),
    async cas(a,b){assert.deepEqual(a,state);casCalls++;state=structuredClone(b);return structuredClone(state);}};
  const stores={neon:budget('Neon','writer',500,true,()=>at),supabase:budget('Supabase','copy',500,true,()=>at)};
  stores.neon.providerExhausted=()=>reportedQuota;
  for(const name of ['Neon','Supabase']){
    const pg=engines[name]=new PGlite();t.after(()=>pg.close());
    await pg.exec('CREATE SCHEMA ytmr_live');
    db[name]=endpoint(name,{async connect(){
      if(name==='Neon'){neonConnections++;if(neonQuota)throw Object.assign(Error('synthetic quota'),{code:'53000'});}
      return {release(){},async query(sql,p){if(typeof sql==='object')return pg.query(sql.text,sql.values);if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);}};
    }},()=>{});
  }
  const make=()=>router({db,witness,stores,now:()=>at,log:()=>{}});
  const warm=make();await warm.init();
  await warm.query("CREATE TABLE ytmr_docs_v1(id text PRIMARY KEY, n int NOT NULL)");
  await warm.query("INSERT INTO ytmr_docs_v1 VALUES ('test',1)");
  await warm.tick(true);assert.equal(state.ready,true);
  for(let i=0;i<500;i++)stores.neon.observe(1);
  at+=61000;await warm.tick(true);
  assert.equal(state.source,'Supabase');
  await warm.query("UPDATE ytmr_docs_v1 SET n=2 WHERE id='test'");
  const prior=structuredClone(state),connections=neonConnections,cases=casCalls;
  neonQuota=true;at+=61000;await warm.tick(true);
  assert.equal(warm.status().database,'verified');assert.equal(warm.status().replication.reason,'replica_unavailable');
  assert.equal(warm.status().replication.ready,false);assert.deepEqual(state,prior);
  assert.equal(neonConnections,connections+1,'one real pre-callback failure, no copy');
  assert.equal(casCalls,cases);
  reportedQuota=true;at+=61000;await warm.tick(true);
  assert.equal(neonConnections,connections+1,'verified quota avoids further standby connections');
  assert.equal(warm.status().database,'verified');assert.deepEqual(state,prior);
  await warm.query("UPDATE ytmr_docs_v1 SET n=3 WHERE id='test'");
  assert.deepEqual(await warm.query("SELECT n::text AS n FROM ytmr_docs_v1"),[{n:'3'}]);
  assert.equal(await warm.portableSnapshot(async()=>42),null);
  assert.equal(await warm.standbySnapshot(async()=>42),null);
  const cold=make();await assert.rejects(cold.init(),{code:'53000'});
  assert(cold.uncertain());await assert.rejects(cold.query('SELECT 1'),/Cold authority proof/);
  // A synthetic privileged rollback is intentionally outside application APIs.
  await engines.Supabase.exec("UPDATE ytmr_live.ytmr_writer_guard SET revision=revision-1");
  at+=61000;await warm.tick(true);
  assert.equal(warm.status().database,'uncertain');
  assert.equal(warm.status().replication.reason,'verification_failed');
  assert.equal(casCalls,cases);assert.deepEqual(state,prior);
  // Restore only the synthetic guard fixture, then exercise an actual
  // committed target copy with a lost response. 53000 must NOT be enough.
  await engines.Supabase.exec("UPDATE ytmr_live.ytmr_writer_guard SET revision=revision+1");
  reportedQuota=false;neonQuota=false;at+=61000;await warm.tick(true);
  assert.equal(state.ready,true);assert.equal(warm.status().database,'verified');
  await warm.query("UPDATE ytmr_docs_v1 SET n=4 WHERE id='test'");
  const dirty=structuredClone(state),beforeCas=casCalls;
  const transaction=db.Neon.transaction;
  db.Neon.transaction=async fn=>{await transaction(fn);db.Neon.transaction=transaction;throw Object.assign(Error('synthetic lost commit acknowledgement'),{code:'53000'});};
  at+=61000;await warm.tick(true);
  assert.equal(warm.status().database,'uncertain');assert.equal(warm.status().replication.reason,'verification_failed');
  assert.deepEqual(state,dirty);assert.equal(casCalls,beforeCas);
  at+=61000;await warm.tick(true);
  assert.equal(state.ready,true);assert.equal(warm.status().database,'verified');
  assert.deepEqual(await warm.query("SELECT n::text AS n FROM ytmr_docs_v1"),[{n:'4'}]);
});
