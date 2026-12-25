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
