'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {PGlite}=require('@electric-sql/pglite');
const {poolFor,endpoint,endpointLastCommittedAt}=require('./cloud-postgres');
const {createD1}=require('./cloudflare-d1');
const {createCoordinationInventory}=require('./cloud-coordination-inventory');
async function pg(t){
 const db=new PGlite();await db.exec('CREATE SCHEMA ytmr_live; CREATE ROLE coordination_runtime NOLOGIN;');
 const pool=poolFor('Supabase',{SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:synthetic@aws-0-test.pooler.supabase.com:5432/postgres'});
 let calls=0;const sqls=[];
 pool.connect=async()=>{calls++;return {async query(sql,params){
  sqls.push(sql);
  if(sql.startsWith('BEGIN;')){await db.exec(sql);await db.exec('SET LOCAL ROLE coordination_runtime');return {rows:[]};}
  return db.query(sql,params);
 },release(){}};};
 const ep=endpoint('Supabase',pool,()=>{},null,{existing:true});
 t.after(async()=>{await db.close();await pool.end();});
 return {db,ep,calls:()=>calls,sqls};
}
function d1(t){
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL); INSERT INTO ytmr_writer_v1 VALUES(1,'private fixture body');");t.after(()=>db.close());
 let primary=true,calls=0, revoke=null;const sqls=[];
 const ep=createD1({CLOUDFLARE_ACCOUNT_ID:'0'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'11111111-1111-4111-8111-111111111111',CLOUDFLARE_API_TOKEN:'synthetic-token'},async(_url,init)=>{
  calls++;const {sql,params}=JSON.parse(init.body);sqls.push(sql);
  const rows=db.prepare(sql).all(...params);if(revoke)revoke();
  return Response.json({success:true,result:[{success:true,results:rows,meta:{served_by_primary:primary}}]});
 });
 return {db,ep,calls:()=>calls,sqls,primary:v=>{primary=v;},revoke:fn=>{revoke=fn;}};
}
test('actual native catalog-only read, current recent restricted PG and primary D1, never Neon/standby or app content',async t=>{
 const p=await pg(t),c=d1(t),never={name:'Neon',transaction(){assert.fail('Neon must not be queried');}};
 let allowed=true,owner=true,meters=0;
 const make=()=>createCoordinationInventory({db:{Supabase:p.ep,Neon:never},d1:c.ep,admit:()=>allowed,meterD1:async fn=>{meters++;return fn();}});
 const observer=make();assert.equal(p.calls(),0);assert.equal(c.calls(),0);assert.equal(endpointLastCommittedAt(p.ep),null);
 const denied=await observer.inspect('Supabase',()=>false);assert.equal(denied.status,'blocked');assert.equal(p.calls(),0);assert.equal(c.calls(),0);
 allowed=false;await observer.inspect('Supabase',()=>owner);assert.equal(p.calls(),0);assert.equal(c.calls(),0);
 allowed=true;await p.ep.transaction(q=>q('SELECT 1'));assert(Number.isSafeInteger(endpointLastCommittedAt(p.ep)));
 const baseline=p.calls(),report=await observer.inspect('Supabase',()=>owner);
 assert.equal(report.providers.Supabase.status,'observed');assert.equal(report.providers.Supabase.schema,'absent');assert.equal(report.providers.Supabase.runtimeRole,'no_elevated_flags_observed');assert.equal(report.providers.Supabase.completeAccountEntitlementVerified,false);
 assert.equal(report.providers['Cloudflare D1'].status,'observed');assert.equal(report.providers['Cloudflare D1'].legacyWitnessTable,'present');assert.equal(report.providers['Cloudflare D1'].acceptor,'absent');
 assert.equal(report.providers.Neon.reason,'no_neon_wake');assert.equal(p.calls(),baseline+1);assert.equal(c.calls(),1);assert.equal(meters,1);
 assert(!JSON.stringify(report).includes('coordination_runtime'));assert(!JSON.stringify(report).includes('private fixture body'));assert(!JSON.stringify(report).includes('11111111'));
 assert.equal(report.productionEligible,false);assert.equal(report.authorityGranted,false);
 const n=p.calls();assert.equal((await observer.inspect('Supabase',()=>owner)).reason,'cooldown');assert.equal(p.calls(),n);assert.equal(c.calls(),1);
 const standby=await make().inspect('Neon',()=>owner);assert.equal(standby.providers.Supabase.reason,'standby_not_probed');assert.equal(p.calls(),n);
 c.primary(false);const unknown=await make().inspect('Neon',()=>owner);assert.equal(unknown.providers['Cloudflare D1'].status,'unconfirmed');
 assert(c.sqls.every(sql=>sql.startsWith('SELECT')&&!/FROM ytmr_writer_v1(?:\s|$)/.test(sql)));
 c.primary(true);c.revoke(()=>{owner=false;});const revoked=await make().inspect('Neon',()=>owner);assert.equal(revoked.reason,'owner_unavailable');assert(!JSON.stringify(revoked).includes('legacyWitnessTable'));
});
test('actual narrow PG privileges observed only after native catalog proof; D1 exact table metadata without rows',async t=>{
 const p=await pg(t),c=d1(t);
 await p.db.exec('CREATE SCHEMA ytmr_coordination_private; CREATE TABLE ytmr_coordination_private.acceptor_state(slot TEXT PRIMARY KEY,identity_raw TEXT NOT NULL,state_raw TEXT NOT NULL); CREATE TABLE ytmr_coordination_private.accepted_head_log(namespace TEXT NOT NULL,generation TEXT NOT NULL,idx BIGINT NOT NULL,authority_digest TEXT NOT NULL,head_digest TEXT NOT NULL,record_raw TEXT NOT NULL,PRIMARY KEY(namespace,generation,idx)); GRANT USAGE ON SCHEMA ytmr_coordination_private TO coordination_runtime; GRANT SELECT,UPDATE(state_raw) ON ytmr_coordination_private.acceptor_state TO coordination_runtime; GRANT SELECT,INSERT ON ytmr_coordination_private.accepted_head_log TO coordination_runtime;');
 c.db.exec('CREATE TABLE coordination_private_acceptor_state (slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL) WITHOUT ROWID');
 await p.ep.transaction(q=>q('SELECT 1'));
 const make=()=>createCoordinationInventory({db:{Supabase:p.ep},d1:c.ep,admit:()=>true,meterD1:fn=>fn()});
 const actual=await make().inspect('Supabase',()=>true);
 assert.equal(actual.providers.Supabase.narrowEffectivePrivilegesObserved,true);
 assert.equal(actual.providers.Supabase.acceptedHeadLog,'table_present');assert.equal(actual.providers['Cloudflare D1'].acceptor,'exact_table_present');
 assert.equal(actual.hostedQualificationComplete,false);
 await p.db.exec('GRANT SELECT ON ytmr_coordination_private.accepted_head_log TO coordination_runtime WITH GRANT OPTION');
 const grant=await make().inspect('Supabase',()=>true);assert.equal(grant.providers.Supabase.narrowEffectivePrivilegesObserved,false);
 await p.db.exec('REVOKE GRANT OPTION FOR SELECT ON ytmr_coordination_private.accepted_head_log FROM coordination_runtime; GRANT UPDATE ON ytmr_coordination_private.accepted_head_log TO coordination_runtime');
 c.db.exec('CREATE TRIGGER unexpected AFTER UPDATE ON coordination_private_acceptor_state BEGIN SELECT 1; END');
 const broad=await make().inspect('Supabase',()=>true);
 assert.equal(broad.providers.Supabase.narrowEffectivePrivilegesObserved,false);
 assert.equal(broad.providers['Cloudflare D1'].acceptor,'conflict');
 assert.equal(c.db.prepare('SELECT count(*) AS n FROM coordination_private_acceptor_state').get().n,0);
 const pgReads=p.sqls.filter(x=>x.startsWith('WITH n AS'));
 assert(pgReads.every(x=>!x.includes('FROM ytmr_coordination_private.acceptor_state')&&!x.includes('FROM ytmr_coordination_private.accepted_head_log')));
});
test('existing owner route isolates exact metadata command from ordinary cloud report and checks owner before and after',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'server.js'),'utf8');
 const block=source.slice(source.indexOf("if(msg.cmd==='ops_coordination_inventory')"),source.indexOf("if(msg.cmd==='ops_cloud'){",source.indexOf("if(msg.cmd==='ops_coordination_inventory')")));
 assert.match(block,/calendarOwner\(\).*room\.phones\.has\(ws\).*databaseReady.*uncertain\(\)===false/s);
 assert.match(block,/Object\.keys\(msg\.value\)\.length!==1/);
 assert.match(block,/await databaseRouter\.coordinationInventory\(verifyOwner\);\s*if\(!verifyOwner\(\)\)/);
 assert.match(block,/return send\(ws,\{type:msg\.cmd,request,data:inventory\}\)/);
 assert(!/await cloudManager\.report/.test(block));
});
