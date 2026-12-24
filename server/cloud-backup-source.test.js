'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite'),{createHash}=require('node:crypto');
const {readSupabaseArchive,confirmSupabaseArchive}=require('./cloud-recovery');
test('existing encrypted backup source is read by exact trusted slot, commit timestamp and byte digest',async t=>{
  const pg=new PGlite();t.after(()=>pg.close());
  await pg.exec('CREATE SCHEMA ytmr_private;CREATE TABLE ytmr_private.snapshots_v1(slot text PRIMARY KEY,payload text NOT NULL,saved_at timestamptz NOT NULL)');
  const path='snapshot-2.gz.enc',payload=Buffer.from('fictional encrypted bytes').toString('base64'),savedAt='2026-12-24T12:00:01.123456Z';
  await pg.query('INSERT INTO ytmr_private.snapshots_v1 VALUES ($1,$2,$3::timestamptz)',[path,payload,savedAt]);
  const opts={withDatabase:async(url,fn)=>{assert.equal(url,'fictional-only');return fn(pg);}},env={SUPABASE_BACKUP_DATABASE_URL:'fictional-only'};
  assert.deepEqual(await readSupabaseArchive(path,env,opts),{payload,savedAt});
  const proof={path,savedAt,digest:createHash('sha256').update(payload).digest('hex'),bytes:Buffer.byteLength(payload)};
  assert.equal(await confirmSupabaseArchive(proof,env,opts),true);
  for(const change of [{savedAt:'2026-12-24T12:00:01.123455Z'},{digest:'a'.repeat(64)},{bytes:proof.bytes+1},{path:'snapshot-3.gz.enc'}])
    assert.equal(await confirmSupabaseArchive({...proof,...change},env,opts),false);
  await pg.query('UPDATE ytmr_private.snapshots_v1 SET payload=$1 WHERE slot=$2',['new encrypted fixture',path]);
  assert.equal(await confirmSupabaseArchive(proof,env,opts),false);
  await assert.rejects(readSupabaseArchive('unrelated',env,opts),/Invalid slot/);
});
