'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres'),{postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {createNativeBackupDeleteReceipts,LIMIT}=require('./cloud-native-backup-delete-receipt');
const {createCompanionBackup}=require('./companion-backup');
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
const key='ab'.repeat(32),token='synthetic_test_room_12345678',secret='synthetic PC code';
let at=1800000000000;const now=()=>at,sha=x=>crypto.createHash('sha256').update(x).digest('hex'),room=sha('companion-backup|'+token),other=sha('other');
const makeIntent=(envelope,updated=String(at))=>({version:1,operationId:crypto.randomUUID(),expectedUpdated:updated,expectedDigest:sha(envelope)});
test('real guarded backup delete uses one immutable generation, encrypted receipt, lost-commit recovery and bounded quota',async t=>{
 const db={},engines={},sqls=[];let loseCommit=false,badResult=false,revokeOnCTE=false,authorized=true,witnessWrites=0,receiptOverride=null;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){return {release(){},async query(sql,p){
   if(typeof sql==='object')return pg.query(sql.text,sql.values);
   sqls.push(sql);if(sql.startsWith('BEGIN;'))return pg.exec(sql);
   const result=await pg.query(sql,p);
   if(receiptOverride&&sql.startsWith('SELECT b.room,CAST(b.updated AS TEXT)')&&result.rows[0]?.receipt)return {rows:[{...result.rows[0],receipt:receiptOverride}]};
   if(sql==='COMMIT'&&loseCommit){loseCommit=false;throw Error('native commit response lost');}
   if(sql.startsWith('WITH changed AS (DELETE FROM ytmr_companion_backup_v1')&&revokeOnCTE){revokeOnCTE=false;authorized=false;}
   if(sql.startsWith('WITH changed AS (DELETE FROM ytmr_companion_backup_v1')&&badResult){badResult=false;return {rows:[{...result.rows[0],receipt:'wrong'}]};}
   return result;
  }};}},()=>{});
  await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 const initial=await db.Supabase.transaction(async q=>{
  const cp=await db.Neon.transaction(target=>copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:at-1000,tables:18,history:[]};
 });
 const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());
 witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);if(!/^\s*SELECT\b/i.test(sql))witnessWrites++;return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:{served_by_primary:true}}]})};});
 const r=router({db,witness,stores:{neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)},now,log:()=>{}});
 const adapter=createNativeBackupDeleteReceipts({router:r,key});assert(adapter);assert.equal(createNativeBackupDeleteReceipts({router:{writeNativeBackupDeleteReceipt:r.writeNativeBackupDeleteReceipt},key}),null);await r.init();
 const native=engines.Supabase,guard=async()=> (await native.query('SELECT epoch::text,revision::text,phase FROM ytmr_live.ytmr_writer_guard')).rows[0];
 const count=()=>sqls.filter(x=>x.startsWith('WITH changed AS (DELETE FROM ytmr_companion_backup_v1')).length;
 const get=async scope=>(await native.query('SELECT envelope FROM ytmr_live.ytmr_companion_backup_v1 WHERE room=$1',[scope])).rows[0]?.envelope;
 const put=async(scope,env,updated=String(at))=>r.named().putCompanionBackup({room:scope,envelope:env,updated});
 const apply=(intent,scope=room)=>adapter.apply(scope,intent,{verifyOwner:()=>authorized});
 const verifyHistorical=(intent,scope=room)=>adapter.verifyHistorical(scope,intent,{verifyOwner:()=>authorized});
 const original=Buffer.from('private synthetic backup').toString('base64'),replacement=Buffer.from('fresh synthetic backup').toString('base64');
 await put(room,original);await put(other,replacement);const intent=makeIntent(original),before=await guard();
 await assert.rejects(apply({...intent,expectedDigest:sha('wrong')}));await assert.rejects(apply(intent,other));assert.deepEqual(await guard(),before);assert.equal(count(),0);
 authorized=false;await assert.rejects(apply(intent));authorized=true;
 const result=await apply(intent);assert.equal(result.status,'confirmed_receipt');assert.equal(result.nativeReceipt.durableJournalAck,false);assert.equal(await get(room),undefined);assert.equal(await get(other),replacement);assert.equal(BigInt((await guard()).revision),BigInt(before.revision)+2n);
 const stored=(await native.query("SELECT data::text FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1",['native-alert-receipt-v1:'+intent.operationId])).rows[0].data;assert(!stored.includes(original)&&!stored.includes(token));const inspector=require('./cloud-native-backup-delete-receipt').inspectHistoricalReceipt,name='native-alert-receipt-v1:'+intent.operationId;
 const evidence=inspector(key,name,stored);assert.deepEqual(evidence,{kind:'companion-backup-delete',provider:'Supabase',epoch:before.epoch,baseRevision:before.revision,effectRevision:(await guard()).revision,receiptDigest:result.nativeReceipt.receiptDigest});
 assert.throws(()=>inspector(key,'native-alert-receipt-v1:'+crypto.randomUUID(),stored));
 assert.throws(()=>inspector('ab'.repeat(31)+'aa',name,stored));assert.throws(()=>inspector(key,name,'{}'));
 const n=count();assert.deepEqual(await apply(intent),result);assert.equal(count(),n);await assert.rejects(verifyHistorical(intent));
 at+=1;await put(room,replacement);await assert.rejects(apply(intent));assert.equal(await get(room),replacement);assert.equal(count(),n);
 const historyGuard=await guard(),historyWitness=witnessWrites,historyCount=count();
 const history=await verifyHistorical(intent);assert.deepEqual(history,{status:'confirmed_historical',currentState:'newer_backup_retained',nativeReceipt:result.nativeReceipt});
 for(const bad of [{...intent,operationId:crypto.randomUUID()},{...intent,expectedDigest:sha('wrong historical digest')},{...intent,expectedUpdated:String(at)}])await assert.rejects(verifyHistorical(bad));
 await assert.rejects(verifyHistorical(intent,other));authorized=false;await assert.rejects(verifyHistorical(intent));authorized=true;
 // Even a validly AEAD-sealed historical body claiming an unobserved future
 // revision is rejected. This only overrides the injected local read response.
 const codec=require('./cloud-archive-codec').codec(Buffer.from(crypto.hkdfSync('sha256',Buffer.from(key,'hex'),'ytmr-native-backup-delete-v1','legacy-native-receipts',32)));
 const aad='ytmr-native-backup-delete-v1:native-alert-receipt-v1:'+intent.operationId,body=JSON.parse(codec.open(JSON.parse(stored).ciphertext,aad).toString('utf8'));
 body.baseRevision=String(BigInt(historyGuard.revision)+2n);body.effectRevision=String(BigInt(historyGuard.revision)+4n);
 receiptOverride=JSON.stringify({version:1,ciphertext:codec.seal(JSON.stringify(body),aad)});await assert.rejects(verifyHistorical(intent));receiptOverride=null;
 assert.deepEqual(await guard(),historyGuard);assert.equal(witnessWrites,historyWitness);assert.equal(count(),historyCount);assert.equal(await get(room),replacement);assert.equal(await get(other),replacement);

 const newer=makeIntent(replacement);loseCommit=true;await assert.rejects(apply(newer),e=>isUnconfirmedMutation(e));assert.equal(await get(room),undefined);const lost=count();at+=60000;await r.tick(true);assert.equal((await apply(newer)).status,'confirmed_receipt');assert.equal(count(),lost);
 await put(room,original);const rollback=makeIntent(original),rollbackGuard=await guard();badResult=true;await assert.rejects(apply(rollback));assert.equal(await get(room),original);assert.deepEqual(await guard(),rollbackGuard);at+=60000;await r.tick(true);
 const cap=makeIntent(original,String(at-60000));const prior=(await native.query("SELECT count(*)::text AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows[0].n;
 await r.query("INSERT INTO ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:synthetic-backup-cap-'||i,'{}'::jsonb FROM generate_series(1,$1::int) i",[LIMIT-Number(prior)]);
 const capped=await guard(),writes=count();await assert.rejects(apply(cap),e=>e.code==='NATIVE_BACKUP_DELETE_CAPACITY'&&!isUnconfirmedMutation(e));assert.deepEqual(await guard(),capped);assert.equal(count(),writes);assert.equal(await get(room),original);
 // Existing HMAC-authenticated endpoint, exact request body and no legacy fallback.
 let ordinary=0;
 const service=createCompanionBackup(()=>assert.fail('raw fallback'),()=>secret,()=>true,{deleteCompanionBackup:async()=>{ordinary++;return [];}},{now,nativeBackupDeleteReceipts:adapter});
 const request=async m=>{const body=Buffer.from(JSON.stringify(m)),ts=String(at),nonce=crypto.randomBytes(16).toString('hex'),proof=crypto.createHmac('sha256',secret).update('companion-backup|'+ts+'|'+nonce+'|'+sha(body.toString())).digest('hex');let status,response;
  await service.handle({method:'POST',headers:{'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof},async *[Symbol.asyncIterator](){yield body;}},{writeHead(s){status=s;},end(raw){response=JSON.parse(raw);}});return {status,response};};
 assert.equal((await request({token,action:'delete_native',intent:cap})).status,503);assert.equal(ordinary,0);
 const capReadWitness=witnessWrites,capReadGuard=await guard(),capReadWrites=count();
 const verified=await request({token,action:'verify_delete_native',intent});assert.equal(verified.status,200);assert.deepEqual(verified.response,{outcome:'historical_delete_verified',currentState:'newer_backup_retained',nativeReceipt:result.nativeReceipt});assert.equal(Object.hasOwn(verified.response,'deleted'),false);
 assert.equal((await request({token,action:'verify_delete_native',intent:cap})).status,503);assert.equal((await request({token,action:'verify_delete_native',intent,extra:true})).status,503);
 assert.equal(ordinary,0);assert.equal(await get(room),original);assert.deepEqual(await guard(),capReadGuard);assert.equal(count(),capReadWrites);assert.equal(witnessWrites,capReadWitness);
 assert.equal((await request({token,action:'delete',intent:cap})).status,400);assert.equal(ordinary,0);
 assert.equal((await request({token,action:'delete'})).status,200);assert.equal(ordinary,1); // fixture ordinary adapter only, not a production deletion.
});
