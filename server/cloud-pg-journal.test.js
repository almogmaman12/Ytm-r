'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ddl,hints,MAX_EVENTS}=require('./cloud-pg-journal');
const table='ytmr_device_activity_v1';
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const schema='ytmr_journal_fixture_'+randomUUID().replaceAll('-','');
  const ns='"'+schema+'"',q=async(sql,params=[])=> (await db.query(sql,params)).rows;
  const run=fn=>db.transaction(tx=>fn(async(sql,params=[])=> (await tx.query(sql,params)).rows));
  const install=ddl(schema);
  await run(async q=>{await q('CREATE SCHEMA '+ns);await q('SET LOCAL search_path TO '+ns);
    for(const x of postgresRecoveryMigration())await q(x.sql,x.params);
    for(const sql of install.sql)await q(sql);
  });
  const cursor=(revision='0',epoch='1',provider='Supabase')=>({provider,epoch,generation:install.generation,revision});
  const read=(base,changed=[table],other={})=>run(q=>hints({schema,q,guard:()=>true,provider:'Supabase',epoch:'1',base,changed,...other}));
  const insert=(id,ms='9223372036854775807')=>q('INSERT INTO '+ns+'.'+table+' (id,room_key,at_ms,data) VALUES($1,$2,$3,$4)',[id,'synthetic',ms,'{"large":9007199254740993}']);
  return {db,q,run,ns,cursor,read,insert};
}
test('only explicitly isolated fixture names accepted',()=>assert.throws(()=>ddl('public'),/Synthetic fixture/));
test('row change, rollback, old and new key, duplicate-safe canonical keys, no-op and exact bigints',async t=>{
  const f=await fixture(t);await f.insert('old');
  await assert.rejects(f.run(async q=>{await q('UPDATE '+f.ns+'.'+table+" SET id='rollback' WHERE id='old'");throw Error('rollback');}),/rollback/);
  await f.q('UPDATE '+f.ns+'.'+table+" SET at_ms=at_ms WHERE id='old'");
  await f.q('UPDATE '+f.ns+'.'+table+" SET id='new' WHERE id='old'");
  await f.q('DELETE FROM '+f.ns+'.'+table+" WHERE id='new'");
  const result=await f.read(f.cursor());assert.equal(result.method,'hints');assert.equal(result.current.revision,'3');
  assert.equal(result.eligible,false);assert.deepEqual(result.journal[1].keys.map(x=>x.key.id),['old','new']);
  assert.deepEqual(result.candidates.map(x=>x.key.id),['old','new']);
  await f.q('UPDATE '+f.ns+'.journal_state SET revision=9223372036854775000');
  await f.insert('wide');const wide=await f.read(f.cursor('9223372036854775000'));
  assert.equal(wide.current.revision,'9223372036854775001');assert.equal(wide.method,'hints');
  assert.equal((await f.q('SELECT at_ms::text AS ms,data::text AS data FROM '+f.ns+'.'+table))[0].ms,'9223372036854775807');
});
test('all 18 table triggers installed, composite keys preserved; truncate, source transition, revoked fence invalidate hints',async t=>{
  const f=await fixture(t);
  const [{count}]=await f.q("SELECT count(*)::int AS count FROM pg_trigger WHERE tgname IN ('journal_row','journal_truncate')");assert.equal(count,36);
  const composite='ytmr_usage_v1';
  await f.q("INSERT INTO "+f.ns+"."+composite+" VALUES ('a','2026-12-31',1,0,5)");
  await f.q("UPDATE "+f.ns+"."+composite+" SET boot='b' WHERE boot='a'");
  const result=await f.read(f.cursor(),[composite]);
  assert.deepEqual(result.journal[1].keys.map(x=>x.key),[{boot:'a',day:'2026-12-31'},{boot:'b',day:'2026-12-31'}]);
  assert.equal((await f.read(f.cursor(),[composite],{provider:'Neon'})).reason,'source_changed');
  assert.equal((await f.read(f.cursor(),[composite],{epoch:'2'})).reason,'source_changed');
  assert.equal((await f.read(f.cursor(),[composite],{guard:()=>false})).reason,'fence_unconfirmed');
  await f.q('TRUNCATE '+f.ns+'.'+composite);
  assert.equal((await f.read(f.cursor(),[composite])).reason,'invalidated');
});
test('bounded ring retention, gap fallback, oversized key becomes invalidation instead of blocking data',async t=>{
  const f=await fixture(t);
  await f.q("INSERT INTO "+f.ns+"."+table+" SELECT 'id'||n,'fixture',1,'{}'::jsonb FROM generate_series(1,1026) n");
  assert.equal((await f.q('SELECT count(*)::int AS count FROM '+f.ns+'.journal_events'))[0].count,MAX_EVENTS);
  assert.equal((await f.read(f.cursor())).reason,'gap');
  const last=await f.read(f.cursor('1025'));assert.equal(last.method,'hints');assert.equal(last.candidates.length,1);
  await f.insert('x'.repeat(5000));assert.equal((await f.read(f.cursor('1026'))).reason,'invalidated');
  await f.q('DELETE FROM '+f.ns+'.journal_events WHERE revision=1026');assert.equal((await f.read(f.cursor('1025'))).reason,'gap');
});
