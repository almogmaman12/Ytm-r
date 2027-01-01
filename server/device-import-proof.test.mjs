import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
import portable from './cloud-portable.js';
import cloud from './cloud-operations.js';
import devices from './neon-store.js';
import wireFixture from './cloud-local-named-wire-fixture.js';
const {migration}=portable,{operations}=cloud,{createDeviceStore,deviceImportStatements,confirmDeviceImportResults}=devices;
const marker='paired-devices-file-v1',verified={marker,verified:'1'};
const device=(id,name)=>({id,hash:'a'.repeat(64),token:'synthetic-device-token-abcdefghi',name,created:1,lastSeen:2,paused:false,profile:'viewer',calendar:false});
const existing=device('1'.repeat(16),'Existing authority'),incoming=device(existing.id,'Legacy conflicting name'),suppressed=device('2'.repeat(16),'Suppressed'),fresh=device('3'.repeat(16),'Legacy first'),duplicate=device(fresh.id,'Legacy duplicate');
const source=[incoming,suppressed,fresh,duplicate];
const inherited=row=>Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:row}));
test('import plan exposes compact proof only, stable IDs, exact dense result',()=>{
 const pg=deviceImportStatements('postgres',source),sqlite=deviceImportStatements('d1',source);
 assert.equal(pg.length,1);assert.equal(sqlite.length,3);
 assert.deepEqual(JSON.parse(pg[0].params[0]),[incoming,suppressed,fresh]);
 assert.deepEqual(JSON.parse(sqlite[1].params[0]),[incoming.id,suppressed.id,fresh.id]);
 assert.equal(sqlite[2].params.length,0);
 assert.doesNotMatch(sqlite[1].params[0],/synthetic-device-token/);
 assert.doesNotMatch(pg[0].sql.split('SELECT \'paired-devices-file-v1\' AS marker').at(-1),/data|token|hash/);
 for(const p of ['postgres','d1','turso']){
   const good=p==='postgres'?[[verified]]:[[],[],[verified]];
   confirmDeviceImportResults(good,p);
   const bad=[undefined,null,{},[],Array(good.length),inherited([verified]),[...[...good].slice(0,-1),inherited(verified)],
    [...good.slice(0,-1),[{...verified,marker:'wrong'}]], [...good.slice(0,-1),[{...verified,private:'secret'}]],
    [...good.slice(0,-1),[{...verified,verified:1}]], [...good.slice(0,-1),[Object.assign(Object.create({marker}),{verified:'1',extra:true})]]];
   for(const result of bad)assert.throws(()=>confirmDeviceImportResults(result,p),/unconfirmed/);
 }
});
for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso','Cloudflare D1 wire','Turso wire'])test(mode+' import marker atomically rolls back incomplete first import and never resurrects a revoked ID after lost ACK',async t=>{
 const wire=mode.endsWith(' wire'),name=mode.replace(/ wire$/,''),sqlite=['Cloudflare D1','Turso'].includes(name),dialect=name==='Cloudflare D1'?'d1':'turso',db=sqlite?new DatabaseSync(':memory:'):new PGlite();t.after(()=>db.close());
 if(sqlite)for(const {sql} of migration(undefined,dialect))db.exec(sql);
 else await db.exec('CREATE TABLE ytmr_devices_v1(id text PRIMARY KEY,data jsonb NOT NULL);CREATE TABLE ytmr_migrations_v1(name text PRIMARY KEY)');
 const q=async(sql,p=[])=>sqlite?db.prepare(sql).all(...p):(await db.query(sql,p)).rows;
 const isImport=sql=>sql.startsWith('WITH migration AS')||sql.startsWith('INSERT INTO ytmr_devices_v1(id,data)\n      SELECT');
 let dispatches=0,loseAck=false,lastProof;
 const raw=async(sql,p=[])=>{const importing=isImport(sql);if(importing)dispatches++;const rows=await q(sql,p);if(importing){lastProof=[rows];if(loseAck){loseAck=false;throw Error('synthetic lost import ACK');}}return rows;};
 const wireAtomic=wire?wireFixture.localWireAtomic(dialect,db):null;
 const run=async batch=>{const importing=batch.some(x=>isImport(x.sql));if(importing){dispatches++;assert.equal(batch.length,sqlite?3:1);}
   let rows;
   if(wireAtomic)rows=await wireAtomic(batch);
   else{
     await db.exec('BEGIN');
     try{rows=[];for(const {sql,params} of batch)rows.push(await q(sql,params));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}
   }
   if(importing){lastProof=rows;if(loseAck){loseAck=false;throw Error('synthetic lost import ACK');}}
   return rows;
 };
 const named=mode==='raw'?null:operations(name,run),store=createDeviceStore(named?()=>{throw Error('Unexpected raw');}:raw,named,named?{schemaInitializer:async()=>{}}:{});
 const mark=()=>q('SELECT name FROM ytmr_migrations_v1'),rows=async()=>{
  const result=await q('SELECT id,CAST(data AS TEXT) AS data FROM ytmr_devices_v1 ORDER BY id');
  return result.map(r=>JSON.parse(r.data));
 };
 const seed=sqlite?'INSERT INTO ytmr_devices_v1(id,data) VALUES(?1,?2)':'INSERT INTO ytmr_devices_v1(id,data) VALUES($1,$2::jsonb)';
 await q(seed,[existing.id,JSON.stringify(existing)]);
 async function createRowSuppression(){
  if(sqlite)db.exec("CREATE TRIGGER fixture_skip_device BEFORE INSERT ON ytmr_devices_v1 WHEN NEW.id='"+suppressed.id+"' BEGIN SELECT RAISE(IGNORE); END");
  else await db.exec("CREATE FUNCTION fixture_skip_device() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+suppressed.id+"' THEN RETURN NULL; END IF; RETURN NEW; END; $$; CREATE TRIGGER fixture_skip_device BEFORE INSERT ON ytmr_devices_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_device()");
 }
 async function dropRowSuppression(){
  if(sqlite)db.exec('DROP TRIGGER fixture_skip_device');else await db.exec('DROP TRIGGER fixture_skip_device ON ytmr_devices_v1;DROP FUNCTION fixture_skip_device()');
 }
 async function createMarkerSuppression(){
  if(sqlite)db.exec('CREATE TRIGGER fixture_skip_marker BEFORE INSERT ON ytmr_migrations_v1 BEGIN SELECT RAISE(IGNORE); END');
  else await db.exec("CREATE FUNCTION fixture_skip_marker() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$; CREATE TRIGGER fixture_skip_marker BEFORE INSERT ON ytmr_migrations_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_marker()");
 }
 async function dropMarkerSuppression(){
  if(sqlite)db.exec('DROP TRIGGER fixture_skip_marker');else await db.exec('DROP TRIGGER fixture_skip_marker ON ytmr_migrations_v1;DROP FUNCTION fixture_skip_marker()');
 }
 await createRowSuppression();
 await assert.rejects(store.init(source));assert.equal(dispatches,1);assert.deepEqual(await mark(),[]);
 assert.deepEqual(await rows(),[existing],'partial native device insert must roll back');
 await dropRowSuppression();await createMarkerSuppression();
 await assert.rejects(store.init(source));assert.equal(dispatches,2);assert.deepEqual(await mark(),[]);
 assert.deepEqual(await rows(),[existing],'suppressed marker must not allow partial migration commit');
 await dropMarkerSuppression();
 loseAck=true;await assert.rejects(store.init(source),/lost import ACK/);assert.equal(dispatches,3);
 assert.equal((await mark())[0].name,marker);assert.deepEqual(await rows(),[existing,suppressed,fresh]);
 assert.deepEqual(lastProof.at(-1).map(r=>({...r})),[verified]);assert.doesNotMatch(JSON.stringify(lastProof),/synthetic-device-token|Legacy/);
 // Revocation after committed-but-unacknowledged import must remain
 // effective on restart. The old file is not authoritative again.
 await store.remove(suppressed.id);
 // A BEFORE INSERT trigger aborts ANY attempted row insert after the marker
 // was committed, even a conflict/ignored revoked row. Normal restart must
 // still succeed, proving no legacy row is reimported at all.
 if(sqlite)db.exec("CREATE TRIGGER fixture_reject_reimport BEFORE INSERT ON ytmr_devices_v1 BEGIN SELECT RAISE(ABORT,'legacy import attempted twice'); END");
 else await db.exec("CREATE FUNCTION fixture_reject_reimport() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'legacy import attempted twice'; END; $$; CREATE TRIGGER fixture_reject_reimport BEFORE INSERT ON ytmr_devices_v1 FOR EACH ROW EXECUTE FUNCTION fixture_reject_reimport()");
 const restarted=await store.init(source);assert.equal(dispatches,4);
 assert.deepEqual(restarted.sort((a,b)=>a.id.localeCompare(b.id)),[existing,fresh]);
 assert.deepEqual(await rows(),[existing,fresh]);assert.equal((await mark()).length,1);
});
