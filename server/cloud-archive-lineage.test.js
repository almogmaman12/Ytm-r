'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto'),{gunzipSync,gzipSync}=require('node:zlib');
const {endpoint,copy}=require('./cloud-postgres');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router}=require('./cloud-router'),{budget,storage}=require('./cloud-storage');
const {snapshot,codec,createManager}=require('./cloud-manager'),{recover,recoverWithLineage,verifySlot}=require('./cloud-recovery');
const lineage=require('./cloud-archive-lineage'),{schemas}=require('./cloud-portable');
const sha=x=>createHash('sha256').update(x).digest('hex');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
test('actual existing sealed Supabase archive retains authenticated historical lineage in original gzip, without extra reads or writes',async t=>{
 let clock=1710000000000;const db={},engines={},sqls=[],now=()=>clock;
 let transactions=0;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  const ep=db[name]=endpoint(name,{async connect(){transactions++;return {release(){},async query(sql,p){
   if(typeof sql==='object'){sqls.push([name,sql.text]);return pg.query(sql.text,sql.values);}
   sqls.push([name,sql]);if(sql.startsWith('BEGIN;'))return pg.exec(sql);return pg.query(sql,p);
  }};}},()=>{});
  await ep.init();await ep.transaction(async q=>{for(const op of postgresRecoveryMigration())await q(op.sql);});
 }
 const prior=await db.Supabase.transaction(async q=>{
  await q("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{\"wide\":9007199254740993123}')");
  const verified=await db.Neon.transaction(target=>copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[verified.cursor,verified.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:verified.cursor,digest:verified.digest,verifiedAt:123,tables:18,history:[]};
 });
 const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());
 witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 const raw=JSON.stringify(prior),reordered=JSON.stringify(Object.fromEntries(Object.entries(prior).reverse()));
 witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(raw);
 let reads=0,replaceAt=Infinity,writes=0,replacement=reordered;
 const witness=ledger(env,()=>{},undefined,async(_url,request)=>{
  const {sql,params}=JSON.parse(request.body);
  if(sql.startsWith('SELECT')){if(++reads===replaceAt)witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(replacement);}
  else writes++;
  const results=witnessDB.prepare(sql).all(...params);
  return {ok:true,json:async()=>({success:true,result:[{success:true,results,meta:{served_by_primary:true}}]})};
 });
 const stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)};
 const r=router({db,witness,stores,now,log:()=>{}});
 await r.init();
 sqls.length=0;const beforeReads=reads,beforeTransactions=transactions,beforeWrites=writes;
 const actual=await r.sealedOwnerArchiveSnapshot(snapshot);
 assert(actual?.lineage);assert.equal(actual.lineage.source,'Supabase');assert.equal(actual.lineage.readProvider,'Supabase');
 assert.equal(actual.lineage.rawWitnessDigest,sha(raw));assert.equal(actual.lineage.nativeDigest,prior.digest);
 assert.equal(actual.lineage.cursor,prior.cursor);assert.equal(actual.lineage.tables,18);
 assert.equal(reads-beforeReads,2);assert.equal(transactions-beforeTransactions,1);assert.equal(writes,beforeWrites);
 assert(sqls.every(([name,sql])=>name==='Supabase'&&/^(BEGIN|SELECT|COMMIT)\b/.test(sql)));
 const appReads=sqls.filter(([,sql])=>/SELECT tablename FROM pg_tables|SELECT json_build_object\(/.test(sql));
 assert.equal(appReads.length,2,'same two existing snapshot data SELECTs only');
 const oldPayload=gunzipSync(actual.bytes);
 assert(oldPayload.toString().includes('9007199254740993123'));
 const attached=await lineage.attach(actual.bytes,actual.lineage);
 assert.equal(attached.attached,true);assert.deepEqual(gunzipSync(attached.compressed),oldPayload,'old gzip reader identical data bytes');
 const extra=attached.compressed.readUInt16LE(10);
 assert.deepEqual(attached.compressed.subarray(12+extra),actual.bytes.subarray(10),'deflate bytes and trailer unchanged');
 const crypt=codec(Buffer.alloc(32,7)),slot='snapshot-1.gz.enc',encrypted=crypt.seal(attached.compressed,slot);
 const current=await recoverWithLineage(crypt,slot,encrypted);
 assert.deepEqual(current.bytes,oldPayload);assert.equal(current.lineage.kind,'historical_legacy_seal_observation');
 assert.equal(current.lineage.rawWitnessDigest,sha(raw));assert.equal(current.lineage.payloadDigest,sha(oldPayload));
 assert.deepEqual(await recover(crypt,slot,encrypted),oldPayload);
 const legacy=await recoverWithLineage(crypt,slot,crypt.seal(actual.bytes,slot));
 assert.equal(legacy.lineage,null);assert.deepEqual(legacy.bytes,oldPayload);
 const altered=Buffer.from(attached.compressed),marker=Buffer.from(current.lineage.payloadDigest);
 const at=altered.indexOf(marker);assert(at>0);altered[at]=altered[at]===0x30?0x31:0x30;
 const alteredResult=await recoverWithLineage(crypt,slot,crypt.seal(altered,slot));assert.equal(alteredResult.lineage,null);assert.deepEqual(alteredResult.bytes,oldPayload);
 const tampered=Buffer.from(encrypted,'base64');tampered[30]^=1;
 await assert.rejects(recoverWithLineage(crypt,slot,tampered.toString('base64')));
 const missing=await lineage.attach(gzipSync('{"unknown":[]}'),actual.lineage);assert.equal(missing.attached,false);
 // Equal parsed seal but changed exact serialized witness: ordinary archive
 // is still usable, no claimed lineage. No extra witness reads.
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(raw);
 replaceAt=reads+2;const raced=await r.sealedOwnerArchiveSnapshot(snapshot);replaceAt=Infinity;
 assert.equal(raced.lineage,null);assert.deepEqual(gunzipSync(raced.bytes),oldPayload);
 assert.equal(reads-beforeReads,4);
 // A valid but semantically changed final seal invalidates the whole
 // capture, not merely its metadata. The native transaction rolls back;
 // no extra witness read or retry follows this dispatched archive attempt.
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(raw);
 replacement=JSON.stringify({...prior,verifiedAt:prior.verifiedAt+1});
 const driftReads=reads,driftTx=transactions;
 sqls.length=0;replaceAt=reads+2;
 await assert.rejects(r.sealedOwnerArchiveSnapshot(snapshot),/Archive authority changed/);
 replaceAt=Infinity;replacement=reordered;
 assert.equal(reads-driftReads,2);assert.equal(transactions-driftTx,1);
 assert(sqls.some(([name,sql])=>name==='Supabase'&&sql==='ROLLBACK'));
 assert(!sqls.some(([,sql])=>sql==='COMMIT'));
 // Same old-valid noncanonical body cannot be used as migration evidence.
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(prior,null,2));
 assert.equal((await r.sealedOwnerArchiveSnapshot(snapshot)).lineage,null);
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(raw);
 // Exercise the actual manager backup entrypoint using the real native
 // router above and an instrumented destination that accepts only ciphertext.
 // No hosted request is made, and a semantic seal change never overwrites
 // the already verified rotating slot or takes the ordinary fallback path.
 let savedPath,savedValue,uploadCount=0,fallbackCount=0,readbacks=0,corruptReadback=false;
 const baselineReads=reads,baselineTransactions=transactions;sqls.length=0;
 const baseline=await snapshot(r.query);
 assert.deepEqual(gunzipSync(baseline),oldPayload);
 assert.equal(reads-baselineReads,2);
 assert.equal(transactions-baselineTransactions,2,'ordinary routed snapshot opens two guards');
 assert.equal(sqls.filter(([,sql])=>/FROM ytmr_writer_guard WHERE id=1 FOR UPDATE/.test(sql)).length,2);
 assert.equal(sqls.filter(([,sql])=>/SELECT tablename FROM pg_tables|SELECT json_build_object\(/.test(sql)).length,2);
 const pg=engines.Supabase;
 await pg.exec('CREATE SCHEMA ytmr_private;CREATE TABLE ytmr_private.snapshots_v1(slot text PRIMARY KEY,payload text NOT NULL,saved_at timestamptz NOT NULL DEFAULT now())');
 const pgClient=require('pg').Client.prototype;
 const oldConnect=pgClient.connect,oldQuery=pgClient.query,oldEnd=pgClient.end;
 // Real storage().supabase.save() and savePostgres() entrypoint with a
 // PGlite-backed fake transport; no hosted endpoints or credentials.
 pgClient.connect=async()=>{};
 pgClient.end=async()=>{};
 pgClient.query=async function(sql,p){
  assert(this.user.startsWith('ytmr_backup.'));
  if(sql.startsWith('INSERT INTO ytmr_private.snapshots_v1')){
   savedPath=p[0];savedValue=p[1];uploadCount++;
  }
  if(sql.startsWith('SELECT payload FROM ytmr_private.snapshots_v1')){
   readbacks++;
   const result=await pg.query(sql,p);
   if(corruptReadback)return {rows:[{payload:'fictional-mismatched'}]};
   return result;
  }
  return pg.query(sql,p);
 };
 t.after(()=>{pgClient.connect=oldConnect;pgClient.query=oldQuery;pgClient.end=oldEnd;});
 const makeManager=()=>{
  const destinations=storage({SUPABASE_BACKUP_DATABASE_URL:'postgresql://ytmr_backup.fictional:fictional@db.fictional.supabase.co/postgres'},async()=>{throw Error('No remote requests');},now);
  return createManager({databaseRouter:r,query:async()=>{fallbackCount++;throw Error('Unexpected fallback');},
   env:{DATABASE_URL:'fixture-key'},stores:destinations,now,
   probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
 };
 const manager=makeManager(),managerReads=reads,managerTx=transactions;sqls.length=0;
 await manager.backup();
 assert.equal(reads-managerReads,2);
 assert.equal(transactions-managerTx,1);
 assert.equal(sqls.filter(([,sql])=>/FROM ytmr_writer_guard WHERE id=1 FOR UPDATE/.test(sql)).length,1);
 assert.equal(sqls.filter(([,sql])=>/SELECT tablename FROM pg_tables|SELECT json_build_object\(/.test(sql)).length,2);
 assert.equal(uploadCount,1);assert.equal(readbacks,1);assert.equal(fallbackCount,0);
 const report=await manager.report();
 assert.equal(report.backupStatus,'verified');
 assert.equal(report.backupCopies.Supabase.historicalSealReceipt,true);
 assert.equal((await recoverWithLineage(codec('fixture-key'),savedPath,savedValue)).lineage.rawWitnessDigest,sha(raw));
 assert(!JSON.stringify(report).includes(sha(raw)));
 const confirmed=(await pg.query('SELECT payload FROM ytmr_private.snapshots_v1 WHERE slot=$1',[savedPath])).rows[0].payload;
 assert.equal(confirmed,savedValue);
 // The existing restart recovery read authenticates the same ciphertext;
 // its default API returns the original bytes, and its optional metadata
 // result retains the historical marker without an extra provider read.
 const connection=require('./supabase-postgres'),oldWith=connection.withSupabase;
 const slotIndex=savedPath.match(/^snapshot-([0-6])\.gz\.enc$/)[1];
 let startupReads=0;
 connection.withSupabase=async(url,fn)=>{
  assert.equal(url,'fictional-only');
  return fn({query:async(sql,p)=>{
   assert(sql.startsWith('SELECT payload'));assert.deepEqual(p,[savedPath]);startupReads++;
   return {rows:[{payload:savedValue}]};
  }});
 };
 try{
  const recoveryEnv={DATABASE_URL:'fixture-key',SUPABASE_BACKUP_DATABASE_URL:'fictional-only'};
  assert.deepEqual(await verifySlot('supabase',slotIndex,recoveryEnv),oldPayload);
  const restored=await verifySlot('supabase',slotIndex,recoveryEnv,{withLineage:true});
  assert.deepEqual(restored.bytes,oldPayload);assert.equal(restored.lineage.rawWitnessDigest,sha(raw));
  assert.equal(startupReads,2,'one read per independent verification, not two for lineage');
 }finally{connection.withSupabase=oldWith;}
 const retained=savedValue;
 replacement=JSON.stringify({...prior,verifiedAt:prior.verifiedAt+1});
 replaceAt=reads+2;
 const failManager=makeManager();await failManager.backup();replaceAt=Infinity;
 assert.equal((await failManager.report()).backupStatus,'failed');
 assert.equal(uploadCount,1);assert.equal(fallbackCount,0);
 assert.equal(savedValue,retained);
 replacement=reordered;
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(raw);
 // A real destination readback mismatch rolls back the slot and never
 // publishes a verified receipt marker, even though crypto validation passed.
 corruptReadback=true;
 clock+=7*86400000; // same rotating slot, later actual backup attempt
 await manager.backup();corruptReadback=false;
 const mismatchReport=await manager.report();
 assert.equal(mismatchReport.backupStatus,'failed');
 assert.equal(mismatchReport.backupCopies.Supabase.historicalSealReceipt,undefined);
 assert.equal(mismatchReport.backupCopies.Supabase.lastVerifiedSlot,slotIndex);
 assert.equal((await pg.query('SELECT payload FROM ytmr_private.snapshots_v1 WHERE slot=$1',[savedPath])).rows[0].payload,retained);
 assert.equal(uploadCount,2);assert.equal(readbacks,2);assert.equal(fallbackCount,0);
 // Noncanonical historical witness body yields a valid ordinary encrypted
 // backup, not a false failure or a fabricated marker.
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(JSON.stringify(prior,null,2));
 const noLineage=makeManager();await noLineage.backup();
 const noLineageReport=await noLineage.report();
 assert.equal(noLineageReport.backupStatus,'verified');
 assert.equal(noLineageReport.backupCopies.Supabase.historicalSealReceipt,undefined);
 const ordinary=(await recoverWithLineage(codec('fixture-key'),savedPath,savedValue));
 assert.deepEqual(ordinary.bytes,oldPayload);assert.equal(ordinary.lineage,null);
 assert.equal(uploadCount,3);assert.equal(readbacks,3);assert.equal(fallbackCount,0);
 witnessDB.prepare('UPDATE ytmr_writer_v1 SET body=? WHERE id=1').run(raw);
 // Existing authorized write dirties the owner, and optional sealed capture
 // then abstains before making any provider read or transaction.
 await r.query("UPDATE ytmr_devices_v1 SET data='{}'::jsonb WHERE id='fictional'");
 const afterReads=reads,afterTx=transactions;
 assert.equal(await r.sealedOwnerArchiveSnapshot(snapshot),null);
 assert.equal(reads,afterReads);assert.equal(transactions,afterTx);
});
