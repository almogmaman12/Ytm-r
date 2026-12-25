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

test('all portable services survive a fenced D1 to Turso transition with both PG fixtures offline',async t=>{
  const {createPortableServices}=require('./cloud-service-binding');
  const {schemas,canonicalRow}=require('./cloud-portable');
  const {roomKey}=require('./calendar-neon');
  const {createHmac,createHash,randomBytes}=require('node:crypto');
  const {Readable}=require('node:stream');
  const f=await fixture(t),router=f.make(),owner='fictional-owner-abcdefghijkl',room=roomKey(owner),secret='synthetic-fixture-only';
  const dev={id:'0123456789abcdef',hash:'c'.repeat(64),token:owner,name:'Fixture',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
  const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
  let rawCalls=0;
  const service=()=>createPortableServices({operations:router.named(),verifyExistingSchema:router.verifyExistingSchema,pcCode:()=>secret,calendarSecure:()=>true,leases:true,isOnline:()=>true,onRawQuery:()=>{rawCalls++;}});
  const start=async(s,devices=[])=>{
    await s.phoneLayout.init();const loaded=await s.cloudDevices.init(devices);
    await s.cloudCalendar.init();assert.equal(await s.listening.init(),true);
    await s.aiShares.init();await s.companionBackup.init();await s.activity.init();await s.system.init();await s.ops.init();return loaded;
  };
  async function backup(s,payload){
    const body=Buffer.from(JSON.stringify(payload)),ts=String(Date.now()),nonce=randomBytes(16).toString('hex'),
      hash=createHash('sha256').update(body).digest('hex'),proof=createHmac('sha256',secret).update('companion-backup|'+ts+'|'+nonce+'|'+hash).digest('hex');
    const req=Readable.from([body]);req.method='POST';req.headers={'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof};
    let status,data;await s.companionBackup.handle(req,{writeHead(code){status=code;},end(str){data=JSON.parse(str);}});return {status,data};
  }
  await assert.rejects(router.named().lookupDevice(dev.id),/Cold guard/);
  await router.boot();f.offline.add('Neon');f.offline.add('Supabase');
  await router.promote('Cloudflare D1');assert.deepEqual(f.active(),['Cloudflare D1']);
  const s=service();assert.deepEqual(await start(s,[dev]),[dev]);
  await s.cloudDevices.setAccess(dev.id,'calendar',true);
  const revision=f.guard('Cloudflare D1').revision;
  assert.equal((await s.cloudDevices.lookup(dev.id)).calendar,true);
  assert.equal(f.guard('Cloudflare D1').revision,revision,'plain named read must not issue a writer ticket or increment revision');
  const snap={at:Date.now(),events:[{title:'Synthetic'}]};await s.cloudCalendar.writeSnapshot(room,snap);
  await s.activity.record(owner,{id:dev.id,name:'Fixture'},'paired');assert.equal(await s.activity.flush(),true);
  const {share}=await s.aiShares.manage(room,{action:'create',source:'0123456789abcdef0123456789abcdef',mode:'document',allowOffline:true,consent:true});
  assert.equal((await s.aiShares.sync(room,{action:'publish',id:share.id,configVersion:share.configVersion,paragraphs:['Fictional']})).revision,1);
  assert.equal((await backup(s,{action:'put',token:owner,envelope:'YWJj'})).status,200);
  await s.phoneLayout.save(room,layout);
  await s.listening.request(room,'configure',{settings:{enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0}});
  s.system.transition(owner,'pc',true);assert.equal(await s.system.flush(),true);
  await s.ops.setPreference(owner,{push:true});assert.equal(await s.ops.flush(),true);
  assert.equal(rawCalls,0);
  const seal=await router.freeze();
  await assert.rejects(router.named().lookupDevice(dev.id),/No isolated SQLite writer|not confirmed/i);

  // Isolated admin-only staging across all 18 tables, never a production
  // migration API: source has frozen, destination is nonactive, triggers
  // are recreated exactly, and publish independently checks complete digest.
  const from=f.dbs['Cloudflare D1'],to=f.dbs.Turso;
  assert.equal(f.guard('Cloudflare D1').phase,'frozen');assert.notEqual(f.guard('Turso').phase,'active');
  to.exec('BEGIN IMMEDIATE');
  try{
    const triggers=fenceMigration().filter(x=>x.sql.startsWith('CREATE TRIGGER'));
    for(const {sql} of triggers){const name=/^CREATE TRIGGER "([^"]+)"/.exec(sql)[1];to.exec('DROP TRIGGER "'+name+'"');}
    for(const name of Object.keys(schemas)){
      to.exec('DELETE FROM "'+name+'"');
      const select=statements('d1',name).page(null,512);
      for(const row of from.prepare(select.sql).all(...select.params)){
        const insert=statements('turso',name).upsert(canonicalRow(name,row));to.prepare(insert.sql).run(...insert.params);
      }
    }
    for(const {sql} of triggers)to.exec(sql);
    to.prepare('UPDATE '+GUARD+" SET epoch=CAST(? AS INTEGER),revision=CAST(? AS INTEGER),digest=?,phase='standby'").run(seal.epoch,seal.revision,seal.digest);
    to.exec('COMMIT');
  }catch(e){to.exec('ROLLBACK');throw e;}
  assert.equal((await router.publish(seal,['Turso'])).ready,true);
  await router.promote('Turso');assert.deepEqual(f.active(),['Turso']);
  await assert.rejects(f.adapters['Cloudflare D1'].write(seal.epoch,[upsert()]),/not confirmed/);
  const restored=service();assert.deepEqual(await start(restored),[{...dev,calendar:true}]);
  assert.deepEqual(await restored.cloudCalendar.loadSnapshots(),[[room,snap]]);
  assert.equal((await restored.activity.list(owner)).length,1);
  assert.equal((await restored.aiShares.manage(room,{action:'list'})).shares.length,1);
  assert.equal((await backup(restored,{action:'get',token:owner})).data.envelope,'YWJj');
  assert.deepEqual((await restored.phoneLayout.load(room)).layout,layout);
  assert.equal((await restored.listening.request(room,'settings',{})).settings.enabled,true);
  assert((await restored.system.history(owner)).entries.some(e=>e.kind==='pc_connected'));
  assert.equal(restored.ops.preference(owner).push,true);
  assert.equal(rawCalls,0);
});

test('restored active local revision below exact checkpoint refuses named reads, writes and schema checks',async t=>{
  const f=await fixture(t),router=f.make();await router.boot();
  await router.promote('Cloudflare D1');
  f.dbs['Cloudflare D1'].prepare('UPDATE '+GUARD+' SET revision=9').run();
  const old=f.row('Cloudflare D1');
  await assert.rejects(router.named().lookupDevice('a'.repeat(16)),/Writer not confirmed/);
  await assert.rejects(router.write([upsert('{"invalid":true}')]),/Writer not confirmed/);
  await assert.rejects(router.verifyExistingSchema(),/Writer not confirmed/);
  assert.equal(f.row('Cloudflare D1'),old);
});

test('only exact D1 provider metadata is excluded, unknown objects and same name in Turso fail closed',async t=>{
  const f=await fixture(t),d1=f.dbs['Cloudflare D1'],turso=f.dbs.Turso;
  const expected=await f.adapters['Cloudflare D1'].capture();
  d1.exec('CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )');
  assert.deepEqual(await f.adapters['Cloudflare D1'].capture(),expected);
  d1.exec('CREATE TABLE _cf_unrecognized (id INTEGER PRIMARY KEY)');
  await assert.rejects(f.adapters['Cloudflare D1'].capture(),/Schema mismatch/);
  d1.exec('DROP TABLE _cf_unrecognized; DROP TABLE _cf_METADATA; CREATE TABLE _cf_METADATA (id INTEGER PRIMARY KEY)');
  await assert.rejects(f.adapters['Cloudflare D1'].capture(),/Schema mismatch/);
  turso.exec('CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )');
  await assert.rejects(f.adapters.Turso.capture(),/Schema mismatch/);
});

test('paginated canonical capture preserves historical digest beyond 512 rows and composite Unicode cursor order',async t=>{
  const {schemas,schemaVersion,canonicalRow}=require('./cloud-portable'),{createHash}=require('node:crypto');
  const hash=s=>createHash('sha256').update(s).digest('hex');
  const f=await fixture(t),r=f.make();await r.boot();await r.promote('Turso');
  const a=f.adapters.Turso,e=f.guard('Turso').epoch,table='ytmr_ops_prefs_v1',s=statements('turso',table);
  const keys=Array.from({length:700},(_,i)=>'row'+String(i).padStart(4,'0')).concat(['\uE000','\u{10000}','a\u0301','á','שלום']);
  for(let i=0;i<keys.length;i+=50)await a.write(e,keys.slice(i,i+50).map(scope=>s.upsert({scope,data:'{"n":9223372036854775807}'})));
  const metric='ytmr_ops_metrics_v1',ms=statements('turso',metric);
  for(let i=0;i<300;i+=50)await a.write(e,Array.from({length:50},(_,j)=>ms.upsert({boot:'boot-a',day:'day-a',name:'metric'+String(i+j).padStart(4,'0'),calls:'9223372036854775807',errors:'0',ms:'9007199254740993'})));
  const expected={};
  for(const name of Object.keys(schemas).sort()){
    const values=name===table?f.dbs.Turso.prepare('SELECT scope,data FROM '+table).all():name===metric?f.dbs.Turso.prepare('SELECT boot,day,name,CAST(calls AS TEXT) AS calls,CAST(errors AS TEXT) AS errors,CAST(ms AS TEXT) AS ms FROM '+metric).all():[];
    const rows=values.map(raw=>{const row=canonicalRow(name,raw);return [JSON.stringify(Object.fromEntries(schemas[name].keys.map(k=>[k,row[k]]))),hash(JSON.stringify(row))];}).sort(([a],[b])=>a<b?-1:a>b?1:0);
    expected[name]=hash(JSON.stringify(rows));
  }
  const snap=await a.capture();assert.equal(snap.seal.digest,hash(JSON.stringify([schemaVersion,expected])));
  assert.equal(snap.seal.revision,f.guard('Turso').revision);assert.equal((await a.freeze(snap)).digest,snap.seal.digest);
});
test('fenced writer between capture pages cannot produce a mixed-revision seal',async t=>{
  const f=await fixture(t),r=f.make();await r.boot();await r.promote('Turso');const a=f.adapters.Turso,e=f.guard('Turso').epoch;
  let pages=0;const wait=async batch=>{if(batch.some(x=>x.sql.includes('FROM "ytmr_ops_prefs_v1"')&&x.sql.includes('ORDER BY'))&&++pages===2){await a.write(e,[upsert('{"concurrent":true}')]);return;}f.hook.set('Turso',wait);};
  const s=statements('turso','ytmr_ops_prefs_v1');for(let i=0;i<300;i+=50)await a.write(e,Array.from({length:50},(_,j)=>s.upsert({scope:'page'+String(i+j).padStart(4,'0'),data:'{}'})));
  f.hook.set('Turso',wait);await assert.rejects(a.capture(),/Snapshot guard changed/);f.hook.delete('Turso');
  assert.equal(f.row('Turso'),'{"concurrent":true}');assert.equal(f.guard('Turso').phase,'active');
  const stable=await a.capture();assert.equal(stable.seal.revision,f.guard('Turso').revision);
});
test('capture request/time/row limits fail closed, exact receipt changes and reordered cursor rejected',async t=>{
  const f=await fixture(t),r=f.make();await r.boot();await r.promote('Turso');
  const db=f.dbs.Turso,e=f.guard('Turso').epoch,s=statements('turso','ytmr_ops_prefs_v1');
  await f.adapters.Turso.write(e,[s.upsert({scope:'another',data:'{}'})]);
  const raw=async batch=>{db.exec('BEGIN IMMEDIATE');try{const v=batch.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
  for(const limits of [{maxPages:1,pageSize:1},{maxBytes:1},{maxRows:1},{allowRead:()=>false}]){
    const a=fixtureAdapter({provider:'turso',runAtomic:raw,captureLimits:limits});await assert.rejects(a.capture(),/Snapshot/);
  }
  let calls=0;const changing=async batch=>{if(++calls===2)db.prepare('UPDATE '+RECEIPT+' SET transfer_id=?').run('f'.repeat(64));return raw(batch);};
  const a=fixtureAdapter({provider:'turso',runAtomic:changing,captureLimits:{pageSize:1}});await assert.rejects(a.capture(),/Snapshot guard changed/);
  let clock=0;const deadline=fixtureAdapter({provider:'turso',runAtomic:async b=>{const v=await raw(b);clock+=100;return v;},captureLimits:{clock:()=>clock,maxMs:50}});await assert.rejects(deadline.capture(),/Snapshot time bound/);
  const reordered=fixtureAdapter({provider:'turso',runAtomic:async batch=>{
    const rows=await raw(batch),i=batch.findIndex(x=>x.sql.includes('FROM "ytmr_ops_prefs_v1"')&&x.sql.includes('ORDER BY'));
    if(i>=0)rows[i].reverse();return rows;
  }});
  await assert.rejects(reordered.capture(),/Snapshot cursor mismatch/);
});
