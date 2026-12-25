'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{PGlite}=require('@electric-sql/pglite');
const {createDeviceStore}=require('./neon-store'),{createAppOps}=require('./cloud-app-ops');
const {migration}=require('./cloud-portable'),{inventory}=require('./cloud-checkpoints');
for(const provider of ['postgres','d1','turso'])test('actual paired device service uses named operations on '+provider,async t=>{
  const sqlite=provider!=='postgres',db=sqlite?new DatabaseSync(':memory:'):new PGlite();
  t.after(()=>db.close());
  const query=async(sql,params)=>{assert(!sqlite,'no raw PostgreSQL queries on SQLite service');return (await db.query(sql,params)).rows;};
  const run=async ops=>{
    if(sqlite){
      db.exec('BEGIN IMMEDIATE');try{const rows=ops.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}
    }
    await db.exec('BEGIN');try{const rows=[];for(const op of ops)rows.push(await query(op.sql,op.params));await db.exec('COMMIT');return rows;}catch(e){await db.exec('ROLLBACK');throw e;}
  };
  const operations=createAppOps(provider,run);
  const schemaInitializer=sqlite?async()=>{await run(migration(undefined,provider));await inventory({provider,run});}:null;
  const make=()=>createDeviceStore(query,operations,{schemaInitializer});
  const fixture={id:'0123456789abcdef',hash:'c'.repeat(64),token:'fictional-token-abcdefghijkl',name:'Synthetic',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
  const store=make();
  assert.deepEqual(await store.init([fixture]),[fixture]);
  assert.deepEqual(await store.lookup(fixture.id),fixture);
  await store.setAccess(fixture.id,'calendar',true);
  await store.setProfile(fixture.id,'dj');
  await store.rename(fixture.id,'Updated',3);
  assert.deepEqual(await store.lookup(fixture.id),{...fixture,calendar:true,profile:'dj',name:'Updated',lastSeen:3});
  await store.remove(fixture.id);
  await store.rename(fixture.id,'Never resurrect',4);
  await store.setAccess(fixture.id,'calendar',true);
  assert.equal(await store.lookup(fixture.id),null);
  assert.deepEqual(await make().init([fixture]),[],'old file import cannot resurrect a revoked pairing');
  await assert.rejects(store.lookup('invalid'));
});
