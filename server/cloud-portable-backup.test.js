'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {gunzipSync}=require('node:zlib');
const {exportPortableBackup}=require('./cloud-portable-backup');
const {createPortableServiceHealth}=require('./cloud-portable-health');
const {inventory}=require('./cloud-checkpoints');
const {migration,schemas,schemaVersion,statements}=require('./cloud-portable');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const fixtures={
  text:'fictional',json:'{"n":9007199254740995,"name":"אלפא"}',int64:'9007199254740995',int32:1,int16:1,
  uuid:'12345678-1234-4234-8234-123456789abc',date:'2026-12-24',timestamp:'2026-12-24T10:01:02.123456Z',bytea:'01ff'
};
async function fixture(name,t){
  const pg=['Neon','Supabase'].includes(name),db=pg?new PGlite():new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const provider=pg?'postgres':name==='Cloudflare D1'?'d1':'turso';
  const run=async batch=>{
    if(pg)return db.transaction(async tx=>{const rows=[];for(const {sql,params} of batch)rows.push((await tx.query(sql,params)).rows);return rows;});
    db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}
  };
  await run(pg?postgresRecoveryMigration():migration(undefined,provider));
  for(const [table,definition] of Object.entries(schemas)){
    const row=Object.fromEntries(Object.entries(definition.columns).map(([column,type])=>
      [column,column==='slot'?1:fixtures[type.replace(/\?$/,'')]]));
    await run([statements(provider,table).upsert(row)]);
  }
  const captured=await inventory({provider,run});
  const proof={provider:name,epoch:'127',revision:'3',digest:captured.digest,schema:schemaVersion,tables:18};
  const withSealedSource=async cb=>cb({proof,confirm:async actual=>JSON.stringify(actual)===JSON.stringify(proof),run});
  return {proof,run,withSealedSource};
}
test('all providers produce identical legacy-compatible canonical archive bytes and lossless integers',async t=>{
  let prior;
  for(const name of ['Neon','Supabase','Cloudflare D1','Turso']){
    const f=await fixture(name,t);
    const result=await exportPortableBackup({withSealedSource:f.withSealedSource,budget:()=>true});
    const text=gunzipSync(result.compressed).toString();
    const crypt=require('./cloud-manager').codec('synthetic-archive-only');
    const slot='snapshot-0.gz.enc';
    const recovered=await require('./cloud-recovery').recover(crypt,slot,crypt.seal(result.compressed,slot));
    assert.equal(recovered.toString(),text);
    const parsed=JSON.parse(text);
    assert.deepEqual(Object.keys(parsed),Object.keys(schemas).sort());
    assert.equal(result.rows,18);assert.equal(result.proof.provider,name);
    assert.equal(result.bytes,Buffer.byteLength(text));
    assert.equal(parsed.ytmr_devices_v1[0].data.name,'אלפא');
    assert.match(text,/"n":9007199254740995/);
    assert.match(text,/"updated":9007199254740995/);
    if(prior)assert.equal(result.archiveDigest,prior);
    prior=result.archiveDigest;
    await assert.rejects(exportPortableBackup({withSealedSource:f.withSealedSource,budget:()=>true,maxBytes:10}),/Snapshot size/);
    let confirmations=0;
    await assert.rejects(exportPortableBackup({withSealedSource:cb=>cb({proof:f.proof,run:f.run,confirm:async()=>++confirmations===1}),budget:()=>true}),/authority changed/);
    await assert.rejects(exportPortableBackup({withSealedSource:cb=>cb({proof:{...f.proof,digest:'0'.repeat(64)},run:f.run,confirm:async()=>true}),budget:()=>true}),/digest mismatch/);
    await assert.rejects(exportPortableBackup({withSealedSource:async cb=>{await f.withSealedSource(cb);return null;},budget:()=>true}),/not confirmed/);
  }
});
test('quota reservation prevents archive scan',async()=>{
  await assert.rejects(exportPortableBackup({withSealedSource:cb=>cb({proof:{provider:'Turso',epoch:'1',revision:'0',digest:'a'.repeat(64),schema:schemaVersion,tables:18},confirm:async()=>true,run:()=>{throw Error('unexpected scan');}})}),/authority unavailable/);
});
test('portable health reports the exact verified provider only, caches safely and avoids old-provider probes',async()=>{
  let provider='Turso',epoch='2',verified=true,probes=0,clock=0,releaseCalls=0;
  const present=()=>({primary:provider,witness:verified?'verified':'uncertain',database:verified?'verified':'uncertain',replication:{epoch}});
  const options={authorityStatus:present,now:()=>clock,fetchImpl:async()=>{releaseCalls++;return {status:302};},
    probeCurrent:async p=>{probes++;assert.equal(p.provider,provider);return {...p,ok:true};}};
  let health=createPortableServiceHealth(options);
  assert.deepEqual((await health.probe()).database,{provider:'Turso',status:'verified',latency:null,source:'authority'});
  assert.equal(probes,0,'passive mode never wakes a database');
  health=createPortableServiceHealth({...options,mayProbe:()=>true});
  assert.equal((await health.probe()).database.status,'connected');assert.equal(probes,1);
  await health.probe();assert.equal(probes,1);
  provider='Supabase';epoch='3';
  assert.equal((await health.probe()).database.provider,'Supabase');assert.equal(probes,2);
  verified=false;clock+=60000;
  assert.equal((await health.probe()).database.status,'unavailable');assert.equal(probes,2);
  verified=true;
  const race=createPortableServiceHealth({...options,mayProbe:()=>true,probeCurrent:async p=>{provider='Cloudflare D1';epoch='4';return {...p,ok:true};}});
  assert.deepEqual((await race.probe()).database,{provider:'Cloudflare D1',status:'unconfirmed',latency:null,source:'authority'});
  assert(releaseCalls>=4);
});


test('portable health coalesces only guarded observations, rejects clock rollback and never trusts a failed authority read',async()=>{
  let provider='Neon',epoch='7',clock=100000,probes=0,breakAuthority=false,releaseProbe;
  let began;const probing=new Promise(resolve=>{began=resolve;});
  const health=createPortableServiceHealth({authorityStatus:()=>{if(breakAuthority)throw Error('fixture');return {primary:provider,witness:'verified',database:'verified',replication:{epoch}};},now:()=>clock,mayProbe:()=>true,
    fetchImpl:async()=>({status:302}),probeCurrent:async selected=>{probes++;if(probes===1){began();await new Promise(resolve=>{releaseProbe=resolve;});}return {...selected,ok:true};}});
  const first=health.probe();await probing;
  provider='Turso';epoch='8';const afterTransition=health.probe();await Promise.resolve();releaseProbe();
  assert.equal((await first).database.status,'unconfirmed');const pending=await afterTransition;
  assert.equal(pending.database.provider,'Turso');assert.equal(pending.database.status,'unconfirmed');assert.equal(probes,1,'no overlapping probes');
  assert.equal((await health.probe()).database.status,'connected');assert.equal(probes,2);
  clock-=1;assert.equal((await health.probe()).database.status,'connected');assert.equal(probes,3,'backward clock cannot extend cache');
  breakAuthority=true;const failed=await health.probe();assert.equal(failed.database.provider,null);assert.equal(failed.database.status,'pending');assert.equal(probes,3);
});
// Exercise the actual Cloud Manager encrypted publication path with real local
// canonical data. Destinations are in-memory and no provider is contacted.
function managerFixture(proof,{source,mode='portable',now=100000000,uncertain=()=>false,changeStatus}={}){
  const {createManager,codec}=require('./cloud-manager');
  const {storage}=require('./cloud-storage');
  const stores=storage({SUPABASE_BACKUP_DATABASE_URL:'fixture'},null,()=>now);
  const saved=new Map();let legacy=0;
  stores.supabase.save=async (key,value)=>{saved.set(key,value);};
  const status=()=>({primary:proof.provider,witness:'verified',database:'verified',health:{Neon:'pending',Supabase:'pending'},
    replication:{ready:true,epoch:proof.epoch,cursor:proof.revision,tables:proof.tables},...changeStatus?.()});
  const m=createManager({archiveMode:mode,portableArchiveSource:source,env:{CLOUD_BACKUP_KEY:'fictional-backup-key',CLOUD_VALIDATE_TURSO:'0'},
    now:()=>now,stores,query:async()=>{legacy++;throw Error('Never query old provider');},
    databaseRouter:{uncertain,status,standbySnapshot:async()=>{legacy++;throw Error('Never inspect old provider');}},
    probes:{probe:async()=>({providers:{}})}});
  return {m,saved,legacy:()=>legacy,read:async()=>{
    const [[path,value]]=saved;return require('./cloud-recovery').recover(codec('fictional-backup-key'),path,value);
  }};
}
for(const provider of ['Cloudflare D1','Turso'])test('Cloud Manager portable backup securely publishes canonical '+provider+' archive without legacy access',async t=>{
  const f=await fixture(provider,t);let enters=0,confirms=0;
  const source={withSealedSource:cb=>{enters++;return f.withSealedSource(cb);},budget:()=>true,
    confirmCurrent:async proof=>{confirms++;return JSON.stringify(proof)===JSON.stringify(f.proof);}};
  const harness=managerFixture(f.proof,{source});
  await harness.m.backup();
  assert.equal((await harness.m.report()).backupStatus,'verified');
  assert.equal(harness.saved.size,1);assert.equal(enters,1);assert.equal(confirms,2);assert.equal(harness.legacy(),0);
  const plain=(await harness.read()).toString();assert.deepEqual(Object.keys(JSON.parse(plain)),Object.keys(schemas).sort());
  assert.match(plain,/"updated":9007199254740995/);assert.match(plain,/"n":9007199254740995/);
});

test('Cloud Manager portable backup refuses incomplete source, unconfirmed authority, budget, changed seal, and unconfirmed capture with no legacy fallback',async t=>{
  const f=await fixture('Turso',t);let opens=0,confirms=0;
  const valid={withSealedSource:cb=>{opens++;return f.withSealedSource(cb);},budget:()=>true,confirmCurrent:async()=>{confirms++;return true;}};
  for(const [source,expected] of [[undefined,'not_configured'],[{},'not_configured'],[{...valid,budget:()=>false},'failed'],
    [{...valid,withSealedSource:async cb=>{await f.withSealedSource(cb);return null;}},'failed'],
    [{...valid,withSealedSource:cb=>cb({proof:{...f.proof,digest:'f'.repeat(64)},run:f.run,confirm:async()=>true})},'failed'],
    [{...valid,confirmCurrent:async()=>false},'failed']]){
    const before=opens,h=managerFixture(f.proof,{source});await h.m.backup();assert.equal((await h.m.report()).backupStatus,expected);
    assert.equal(h.legacy(),0);assert.equal(h.saved.size,0);
    if(expected==='not_configured'||source?.budget?.()===false)assert.equal(opens,before,'no source lock entered on missing source or denied budget');
  }
  let changed=false;const changing={...valid,confirmCurrent:async()=>{changed=true;return true;}};
  const h=managerFixture(f.proof,{source:changing,changeStatus:()=>changed?{primary:'Neon'}:{}});
  await h.m.backup();assert.equal((await h.m.report()).backupStatus,'failed');assert.equal(h.legacy(),0);assert.equal(h.saved.size,0);
  const old=opens,unavailable=managerFixture(f.proof,{source:valid,uncertain:()=>true});await unavailable.m.backup();
  assert.equal(opens,old);assert.equal(unavailable.saved.size,0);assert.equal(unavailable.legacy(),0);
  assert.throws(()=>managerFixture(f.proof,{mode:'legacy',source:valid}),/Explicit archive mode/);
});
