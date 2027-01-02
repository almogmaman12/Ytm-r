'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const postgres=require('./cloud-postgres'),{router}=require('./cloud-router'),{ledger}=require('./cloud-ledger');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery'),{canonicalJson}=require('./cloud-portable');
const {storage}=require('./cloud-storage'),{createManager}=require('./cloud-manager');
const {HOT_PREFIX,SEGMENT_PREFIX,createNativeReceiptArchiveCodec}=require('./cloud-native-receipt-archive-codec');
const {SLOT_PREFIX,MAX_SLOTS}=require('./cloud-native-receipt-history-preservation');
const sha=s=>c.createHash('sha256').update(s).digest('hex'),root=c.randomBytes(32),ref='abcdefghijklmnopqrst';
const env={DATABASE_URL:'postgresql://synthetic:unused@synthetic.neon.tech:5432/synthetic',
 SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.'+ref+':fixture@aws-0-test.pooler.supabase.com:5432/postgres',
 SUPABASE_BACKUP_DATABASE_URL:'postgresql://ytmr_backup.'+ref+':fixture@aws-0-test.pooler.supabase.com:5432/postgres',
 SUPABASE_USAGE_PROJECT_REF:ref,YTMR_NATIVE_ALERT_RECEIPT_KEY:root.toString('hex'),
 CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'synthetic-no-network'};
let clock=1800000000000;const now=()=>clock;
function receipt(epoch,base){
 const id=c.randomUUID(),name=HOT_PREFIX+id,body={version:1,kind:'legacy-native-alert-mark-read',scope:sha('private synthetic room'),operationId:id,readAt:now(),appliedReadAt:now(),priorDigest:null,effectDigest:sha('effect'+id),provider:'Supabase',epoch,baseRevision:String(base),effectRevision:String(base+2),createdAt:now()};
 const k=c.hkdfSync('sha256',root,'ytmr-native-alert-receipt-v1','legacy-native-receipts',32),iv=c.randomBytes(12),cipher=c.createCipheriv('aes-256-gcm',k,iv);cipher.setAAD(Buffer.from(name));
 return {name,raw:canonicalJson(JSON.stringify({version:1,ciphertext:Buffer.concat([iv,cipher.update(JSON.stringify(body)),cipher.final(),cipher.getAuthTag()]).toString('base64')}))};
}
test('actual sealed legacy router and dedicated immutable encrypted backup preserve exact current-epoch receipts; no overwrite, prune, rotation or ACK',async t=>{
 const db={},engines={},sqls=[];let witnessReads=0,witnessWrites=0,primary=true,quota=true,owner=true;
 const rows=[receipt('9',10),receipt('9',12),receipt('9',14),receipt('8',4)];
 const stores=storage(env,()=>assert.fail('remote call'),now);
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  const pool=postgres.poolFor(name,env);
  pool.connect=async()=>({release(){},async query(sql,p){
   const q=typeof sql==='object'?sql.text:sql,args=typeof sql==='object'?sql.values:p;
   sqls.push([name,q,args]);if(q.startsWith('BEGIN;'))return pg.exec(q);return pg.query(q,args);
  }});
  db[name]=postgres.endpoint(name,pool,()=>{},stores[name.toLowerCase()]);
  assert(postgres.endpointResourceDigest(db[name]));await db[name].init();
  await db[name].transaction(async q=>{for(const op of postgresRecoveryMigration())await q(op.sql);});
 }
 const sealed=await db.Supabase.transaction(async q=>{
  for(const row of rows)await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[row.name,row.raw]);
  const copy=await db.Neon.transaction(target=>postgres.copy(q,target,9,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=9,revision=$1,digest=$2 WHERE id=1",[copy.cursor,copy.digest]);
  return {source:'Supabase',ready:true,epoch:9,cursor:copy.cursor,digest:copy.digest,verifiedAt:now()-1000,tables:18,history:[]};
 });
 const w=new DatabaseSync(':memory:');t.after(()=>w.close());w.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');w.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(sealed));
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);if(sql.startsWith('SELECT'))witnessReads++;else witnessWrites++;
  return {ok:true,json:async()=>({success:true,result:[{success:true,results:w.prepare(sql).all(...params),meta:{served_by_primary:primary}}]})};});
 const r=router({db,witness,stores,isActive:()=>true,now,log:()=>{}});await r.init();
 const backup=new PGlite();t.after(()=>backup.close());
 await backup.exec("CREATE SCHEMA ytmr_private;CREATE TABLE ytmr_private.snapshots_v1(slot text PRIMARY KEY,payload text NOT NULL,saved_at timestamptz NOT NULL DEFAULT now());INSERT INTO ytmr_private.snapshots_v1(slot,payload) VALUES ('snapshot-0.gz.enc','existing-private-backup');CREATE ROLE ytmr_fixture_backup;GRANT USAGE ON SCHEMA ytmr_private TO ytmr_fixture_backup;GRANT SELECT,INSERT ON ytmr_private.snapshots_v1 TO ytmr_fixture_backup;");
 const pgClient=require('pg').Client.prototype,oldConnect=pgClient.connect,oldQuery=pgClient.query,oldEnd=pgClient.end;
 let connections=0,uploadCount=0,readbacks=0,loseCommit=false,corruptReadbackAt=-1,advanceAfterCommit=false;
 pgClient.connect=async function(){assert.equal(this.user,'ytmr_backup.'+ref);connections++;await backup.exec('SET ROLE ytmr_fixture_backup');};
 pgClient.end=async()=>{await backup.exec('RESET ROLE');};
 pgClient.query=async function(sql,p){
  assert.equal(this.user,'ytmr_backup.'+ref);assert(!/^(UPDATE|DELETE|CREATE|GRANT)/i.test(sql));
  if(sql.startsWith('INSERT')){uploadCount++;assert.match(sql,/ON CONFLICT\(slot\) DO NOTHING/);assert(p[0].startsWith(SLOT_PREFIX));}
  if(sql.startsWith('SELECT CASE WHEN octet_length(payload)')){readbacks++;const result=await backup.query(sql,p);return connections===corruptReadbackAt?{rows:[{payload:'corrupted fixture'}]}:result;}
  const result=await backup.query(sql,p);if(sql==='COMMIT'&&loseCommit){loseCommit=false;throw Error('synthetic commit response lost');}
  if(sql==='COMMIT'&&advanceAfterCommit){advanceAfterCommit=false;await r.query("INSERT INTO ytmr_devices_v1(id,data) VALUES ('synthetic-newer-owner-row','{}'::jsonb)");}
  return result;
 };
 t.after(()=>{pgClient.connect=oldConnect;pgClient.query=oldQuery;pgClient.end=oldEnd;});
 const manager=createManager({databaseRouter:r,query:r.query,env,stores,now,probes:{probe:async()=>({providers:{}})},serviceHealth:{probe:async()=>({neon:{status:'connected'}})}});
 assert.equal(typeof manager.preserveNativeReceiptHistory,'function');
 for(const name of ['neon','supabase']){stores[name].providerPressure=()=>quota?'normal':'unknown';stores[name].manualPromotionReady=()=>quota;}
 stores.d1.providerPressure=()=>quota?'normal':'unknown';stores.d1.witnessRowsReserveReady=()=>quota;
 const preserve=names=>manager.preserveNativeReceiptHistory(names,()=>owner);
 const before={r:witnessReads,w:witnessWrites},source=engines.Supabase;
 const all=async()=> (await backup.query("SELECT slot,payload FROM ytmr_private.snapshots_v1 ORDER BY slot")).rows;
 quota=false;await assert.rejects(preserve([rows[0].name]));assert.equal(witnessReads,before.r);assert.equal(uploadCount,0);
 quota=true;owner=false;await assert.rejects(preserve([rows[0].name]));assert.equal(witnessReads,before.r);owner=true;
 const result=await preserve([rows[0].name]);assert.equal(result.status,'encrypted_historical_capture_preserved');assert.equal(result.preservedCopyVerified,true);assert.equal(result.historicalCaptureOnly,true);assert.equal(result.currentAtCaptureVerified,true);assert.equal(result.currentlyLatestVerified,false);
 assert.equal(result.independentRetentionVerified,false);assert.equal(result.publicationAuthorized,false);assert.equal(result.pruneAllowed,false);assert.equal(result.applicationAck,false);
 assert.equal(witnessReads,before.r+2);assert.equal(witnessWrites,before.w);assert.equal(connections,2);assert.equal(uploadCount,1);assert.equal(readbacks,2);
 const saved=(await all()).find(x=>x.slot.startsWith(SLOT_PREFIX));assert(saved);
 await assert.rejects(stores.supabase.save(saved.slot,'ordinary-overwrite-forbidden'));
 await assert.rejects(require('./supabase-postgres').savePostgres(env.SUPABASE_BACKUP_DATABASE_URL,saved.slot,'ordinary-overwrite-forbidden',fn=>fn()));
 assert.equal(connections,2);assert.equal((await all()).find(x=>x.slot===saved.slot).payload,saved.payload);assert(!saved.payload.includes(rows[0].name));assert(!saved.payload.includes(root.toString('hex')));
 const namespace=c.createHmac('sha256',root).update('ytmr-legacy-native-receipt-history-namespace-v1').digest('hex');
 const archiveKey=Buffer.from(c.hkdfSync('sha256',root,namespace,'ytmr-legacy-native-receipt-history-key-v1',32));
 const segment=createNativeReceiptArchiveCodec({key:archiveKey,namespace}).openSegment(SEGMENT_PREFIX+sha(saved.payload),saved.payload);
 assert.equal(segment.checkpoint.owner,'Supabase');assert.equal(segment.checkpoint.resourceDigest,postgres.endpointResourceDigest(db.Supabase));assert.equal(segment.checkpoint.epoch,'9');assert.equal(segment.checkpoint.revision,sealed.cursor);assert.equal(segment.checkpoint.authorityDigest,sha(JSON.stringify(sealed)));assert.deepEqual(segment.entries,[rows[0]]);
 const repeat=await preserve([rows[0].name]);assert.equal(repeat.segmentDigest,result.segmentDigest);assert.equal((await all()).find(x=>x.slot===saved.slot).payload,saved.payload);assert.equal((await all()).length,2);
 assert.equal((await all()).find(x=>x.slot==='snapshot-0.gz.enc').payload,'existing-private-backup');
 const oldUploads=uploadCount;await assert.rejects(preserve([rows[3].name]));assert.equal(uploadCount,oldUploads);
 primary=false;await assert.rejects(preserve([rows[1].name]));primary=true;assert.equal(uploadCount,oldUploads);assert.equal(witnessWrites,before.w);
 // Immutable collision with bad ciphertext cannot replace even an invalid
 // existing row. Inject corruption only from the synthetic owner fixture.
 await backup.query('UPDATE ytmr_private.snapshots_v1 SET payload=$2 WHERE slot=$1',[saved.slot,'bad-fixture']);
 await assert.rejects(preserve([rows[0].name]));assert.equal((await all()).find(x=>x.slot===saved.slot).payload,'bad-fixture');
 await backup.query('UPDATE ytmr_private.snapshots_v1 SET payload=$2 WHERE slot=$1',[saved.slot,saved.payload]);
 clock+=300000;
 // Existing exact slot can resolve after a lost commit, but no automatic
 // retry/readback is performed in the ambiguous invocation.
 const countBefore=connections;loseCommit=true;await assert.rejects(preserve([rows[1].name]));assert.equal(connections,countBefore+1);assert.equal((await all()).length,3);
 const committed=(await all()).find(x=>x.slot.startsWith(SLOT_PREFIX)&&x.slot!==saved.slot);assert(committed);
 clock+=300000;await preserve([rows[1].name]);assert.equal((await all()).find(x=>x.slot===committed.slot).payload,committed.payload);
 // A fresh readback mismatch after commit never reports a verified copy.
 corruptReadbackAt=connections+2;await assert.rejects(preserve([rows[0].name]));corruptReadbackAt=-1;clock+=300000;assert.equal((await all()).find(x=>x.slot===saved.slot).payload,saved.payload);
 for(let i=2;i<MAX_SLOTS;i++)await backup.query('INSERT INTO ytmr_private.snapshots_v1(slot,payload) VALUES($1,$2)',[SLOT_PREFIX+'synthetic-'+i,'opaque']);
 const capped=await all();await assert.rejects(preserve([rows[2].name]));assert.deepEqual(await all(),capped);
 assert.deepEqual((await source.query('SELECT name,data::text AS raw FROM ytmr_live.ytmr_private_config_v1 ORDER BY name COLLATE "C"')).rows.map(r=>({name:r.name,raw:canonicalJson(r.raw)})),[...rows].sort((a,b)=>a.name.localeCompare(b.name)));
 assert.equal(witnessWrites,before.w);assert.equal(r.status().replication.cursor,sealed.cursor);
 // Explicit synthetic race: the source owner advances after the backup's
 // actual commit, before fresh destination readback. No current-state
 // result and no automatic read or retry; immutable historical ciphertext
 // may remain. Remove only synthetic cap fixture rows to exercise commit.
 await backup.query("DELETE FROM ytmr_private.snapshots_v1 WHERE slot LIKE $1",[SLOT_PREFIX+'synthetic-%']);clock+=300000;
 const raceConnections=connections,raceReadbacks=readbacks;
 advanceAfterCommit=true;await assert.rejects(preserve([rows[2].name]));
 assert.equal(connections,raceConnections+1);assert.equal(readbacks,raceReadbacks+1);
 assert.notEqual(String(r.status().replication.epoch),String(sealed.epoch));
 const historical=(await all()).filter(x=>x.slot.startsWith(SLOT_PREFIX));assert.equal(historical.length,3);
 assert(historical.some(x=>createNativeReceiptArchiveCodec({key:archiveKey,namespace}).openSegment(SEGMENT_PREFIX+sha(x.payload),x.payload).entries.some(e=>e.name===rows[2].name)));
 assert.equal((await all()).find(x=>x.slot==='snapshot-0.gz.enc').payload,'existing-private-backup');
});

test('private history backup destination denies unscoped, replaced or fallback-only role without egress',()=>{
 const {isNativeReceiptHistoryBackupStore,nativeReceiptHistoryBackupIdentity}=require('./cloud-storage');
 const S=e=>storage(e,()=>assert.fail('no remote requests'),now).supabase;
 assert.equal(isNativeReceiptHistoryBackupStore({}),false);
 for(const bad of [{...env,SUPABASE_USAGE_PROJECT_REF:'z'.repeat(20)},{...env,SUPABASE_BACKUP_DATABASE_URL:undefined,SUPABASE_DATABASE_URL:env.SUPABASE_REPLICA_DATABASE_URL},
  {...env,SUPABASE_BACKUP_DATABASE_URL:env.SUPABASE_REPLICA_DATABASE_URL},{...env,SUPABASE_BACKUP_DATABASE_URL:env.SUPABASE_BACKUP_DATABASE_URL.replace('aws-0-test','aws-9-other')}])
  assert.equal(isNativeReceiptHistoryBackupStore(S(bad)),false);
 const valid=S(env);assert.equal(isNativeReceiptHistoryBackupStore(valid),true);assert.equal(typeof nativeReceiptHistoryBackupIdentity(valid),'string');
 valid.nativeReceiptHistoryAvailable=()=>true;assert.equal(isNativeReceiptHistoryBackupStore(valid),false);assert.equal(nativeReceiptHistoryBackupIdentity(valid),null);
});
