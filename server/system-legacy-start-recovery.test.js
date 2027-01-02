'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres'),{postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {createSystem}=require('./system-center');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
test('actual guarded legacy relay startup uses exact named boot predecessor only on later attempts; no duplicate insertion or false ACK',async t=>{
 const db={},engines={},trace=[];let at=1800000000000,startFault=null,readFault=null;
 const startWrite=sql=>/^INSERT INTO ytmr_relay_sessions_v1\b/i.test(sql)&&sql.includes('RETURNING');
 const startRead=sql=>/^SELECT\b/i.test(sql)&&/FROM "?ytmr_relay_sessions_v1"?\s/i.test(sql)&&/WHERE "?id"?\s*=/i.test(sql);
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){let start=false;return {release(){},async query(sql,p){
   const statement=typeof sql==='object'?sql.text:sql,args=typeof sql==='object'?sql.values:p;
   if(statement.startsWith('BEGIN;')){start=false;return pg.exec(statement);}
   if(startWrite(statement)){start=true;trace.push(['write',JSON.parse(args[0])[0].id]);if(startFault==='before'){startFault=null;throw Error('isolated pre-insert transport interrupted');}}
   if(startRead(statement)){
    trace.push(['read',args[0]]);
    if(readFault==='throw'){readFault=null;throw Error('isolated read transport unavailable');}
   }
   const out=await pg.query(statement,args);
   if(startRead(statement)&&readFault==='wrong'){readFault=null;return {rows:out.rows.map(row=>({...row,id:'foreign-boot'}))};}
   if(startRead(statement)&&readFault==='empty'){readFault=null;return {rows:[]};}
   if(startRead(statement)&&readFault==='regressed'){readFault=null;return {rows:out.rows.map(row=>({...row,observed_ms:row.started_ms}))};}
   if(statement==='COMMIT'&&start&&startFault==='after'){startFault=null;throw Error('isolated start commit response lost');}
   return out;
  }};}},()=>{});
  await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 const initial=await db.Supabase.transaction(async q=>{
  const cp=await db.Neon.transaction(target=>copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:at-1000,tables:18,history:[]};
 });
 const w=new DatabaseSync(':memory:');t.after(()=>w.close());
 w.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');w.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);return {ok:true,json:async()=>({success:true,result:[{success:true,results:w.prepare(sql).all(...params),meta:{served_by_primary:true}}]})};});
 const r=router({db,witness,stores:{neon:budget('Neon','writer',50000,true,()=>at),supabase:budget('Supabase','writer',50000,true,()=>at)},now:()=>at,log:()=>{}});
 await r.init();const named=r.named();let seq=0;
 const service=boot=>{let first=true;return createSystem(r.query,{operations:named,now:()=>at,id:()=>first?(first=false,boot):'synthetic-event-'+(++seq),warn:()=>{}});};
 const primary=()=>{const name=r.status().primary;assert(['Neon','Supabase'].includes(name));return {native:engines[name],schema:name==='Neon'?'public':'ytmr_live'};};
 const row=async id=>{const {native,schema}=primary();return (await native.query('SELECT id,started_ms::text,observed_ms::text,ended_ms::text FROM '+schema+'.ytmr_relay_sessions_v1 WHERE id=$1',[id])).rows[0];};
 const events=async()=>{const {native,schema}=primary();return (await native.query("SELECT id FROM "+schema+".ytmr_connections_v1 WHERE kind='relay_started'")).rows.length;};
 const first=service('normal-boot');assert.equal(await first.init(),true);assert.deepEqual(trace,[['write','normal-boot']]);assert.equal(await events(),1);
 assert.equal(await first.init(),true);assert.deepEqual(trace.at(-1),['read','normal-boot']);assert.equal(await events(),1);
 const count=boot=>trace.filter(x=>x[0]==='write'&&x[1]===boot).length;
 const lost=service('lost-boot');startFault='after';await assert.rejects(lost.init(),isUnconfirmedMutation);
 assert.equal(count('lost-boot'),1);assert.equal(trace.filter(x=>x[0]==='read'&&x[1]==='lost-boot').length,0);assert(await row('lost-boot'));assert.equal(await events(),1);
 at+=61000;await r.tick(true);
 readFault='throw';await assert.rejects(lost.init());assert.equal(count('lost-boot'),1);assert.equal(await events(),1);
 at+=61000;await r.tick(true);
 readFault='wrong';await assert.rejects(lost.init());assert.equal(count('lost-boot'),1);assert.equal(await events(),1);
 assert.equal(await lost.init(),true);assert.equal(count('lost-boot'),1);assert.equal(await events(),2);
 // A previously confirmed active boot cannot be silently recreated from a
 // later missing read. A stop cannot be undone by relaunching this process.
 readFault='empty';await assert.rejects(lost.init(),/Relay start outcome unconfirmed/);assert.equal(count('lost-boot'),1);assert.equal(await events(),2);
 assert.equal(await lost.init(),true);assert.equal(count('lost-boot'),1);
 at+=1800000;lost.observe(true);assert.equal(await lost.flush(),true);
 const observed=await row('lost-boot');assert(BigInt(observed.observed_ms)>BigInt(observed.started_ms));
 readFault='regressed';await assert.rejects(lost.init(),/Relay start outcome unconfirmed/);assert.equal(count('lost-boot'),1);
 assert.equal(await lost.init(),true);assert.equal(count('lost-boot'),1);
 await lost.stop();const ended=await row('lost-boot');assert(ended.ended_ms);await assert.rejects(lost.init(),/Relay start outcome unconfirmed/);assert.deepEqual(await row('lost-boot'),ended);assert.equal(count('lost-boot'),1);
 const absent=service('absent-boot');startFault='before';await assert.rejects(absent.init());assert.equal(count('absent-boot'),1);assert.equal(await row('absent-boot'),undefined);
 at+=61000;await r.tick(true);
 assert.equal(await absent.init(),true);assert.deepEqual(trace.slice(-2),[['read','absent-boot'],['write','absent-boot']]);assert(await row('absent-boot'));assert.equal(await events(),3);
});
