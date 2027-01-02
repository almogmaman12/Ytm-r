'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres'),{postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {createNativeDeviceRevokeReceipts,receiptName,LIMIT}=require('./cloud-native-device-revoke-receipt');
const {createDeviceStore}=require('./neon-store');
const token='synthetic_test_room_12345678',foreign='synthetic_other_room_12345678',key='ab'.repeat(32);
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
let at=1800000000000;const now=()=>at;
const device=(i,room=token)=>({id:i.toString(16).padStart(16,'0'),token:room,hash:crypto.createHash('sha256').update('private-fixture-'+i).digest('hex'),created:at,lastSeen:at,name:'Private synthetic device',profile:'viewer',paused:false,calendar:false});
test('real guarded owner device revoke freezes exact generation and encrypted receipt atomically; safe readback, capacity and rollback',async t=>{
 const db={},engines={},sqls=[];let loseCommit=false,badResult=false,revokeOnCTE=false,authorized=true;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){return {release(){},async query(sql,p){
   if(typeof sql==='object')return pg.query(sql.text,sql.values);
   sqls.push(sql);if(sql.startsWith('BEGIN;'))return pg.exec(sql);
   const result=await pg.query(sql,p);
   if(sql==='COMMIT'&&loseCommit){loseCommit=false;throw Error('native commit response lost');}
   if(sql.startsWith('WITH changed AS (DELETE FROM ytmr_devices_v1')&&revokeOnCTE){revokeOnCTE=false;authorized=false;}
   if(sql.startsWith('WITH changed AS (DELETE FROM ytmr_devices_v1')&&badResult){badResult=false;return {rows:[{...result.rows[0],receipt:'wrong'}]};}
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
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:{served_by_primary:true}}]})};});
 const r=router({db,witness,stores:{neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)},now,log:()=>{}});
 const adapter=createNativeDeviceRevokeReceipts({router:r,key,now});assert(adapter);
 assert.equal(createNativeDeviceRevokeReceipts({router:{writeNativeDeviceRevokeReceipt:r.writeNativeDeviceRevokeReceipt},key,now}),null);
 await r.init();const devices=createDeviceStore(r.query,r.named(),{schemaInitializer:async()=>true});
 const native=engines.Supabase,guard=async()=> (await native.query('SELECT epoch::text,revision::text,phase FROM ytmr_live.ytmr_writer_guard')).rows[0];
 const count=()=>sqls.filter(x=>x.startsWith('WITH changed AS (DELETE FROM ytmr_devices_v1')).length;
 const receipt=async id=>(await native.query('SELECT data::text FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[receiptName(id)])).rows[0]?.data;
 const inspect=async id=>(await native.query('SELECT id FROM ytmr_live.ytmr_devices_v1 WHERE id=$1',[id])).rows[0]?.id;
 const apply=(d,room=token)=>adapter.apply(room,d,{verifyOwner:()=>authorized});
 const other=device(2,foreign),d=device(1);await devices.insert(other);await devices.insert(d);
 const prior=await guard();await assert.rejects(apply(other));await assert.rejects(apply({...d,hash:'a'.repeat(64)}));
 authorized=false;await assert.rejects(apply(d));authorized=true;
 assert.deepEqual(await guard(),prior);assert.equal(count(),0);assert.equal(await inspect(d.id),d.id);
 const first=await apply(d);assert.equal(first.status,'confirmed_receipt');assert.equal(first.nativeReceipt.verified,true);assert.equal(first.nativeReceipt.durableJournalAck,false);
 assert.equal(await inspect(d.id),undefined);assert.equal(await inspect(other.id),other.id);assert.equal(BigInt((await guard()).revision),BigInt(prior.revision)+2n);
 const stored=await receipt(first.nativeReceipt.operationId);assert(stored);assert(!stored.includes(token)&&!stored.includes(d.hash)&&!stored.includes(d.name));
 const old=count(),retry=await apply({...d,lastSeen:d.lastSeen+1,name:'Changed'});assert.equal(retry.nativeReceipt.operationId,first.nativeReceipt.operationId);assert.equal(retry.nativeReceipt.receiptDigest,first.nativeReceipt.receiptDigest);assert.equal(count(),old);
 // An existing corrupt/conflicting envelope cannot be interpreted as absence
 // or authorize a replacement receipt; authentication fails closed.
 await r.query('UPDATE ytmr_private_config_v1 SET data=$1::jsonb WHERE name=$2',['{}',receiptName(first.nativeReceipt.operationId)]);
 await assert.rejects(apply(d));assert.equal(count(),old);
 await r.query('UPDATE ytmr_private_config_v1 SET data=$1::jsonb WHERE name=$2',[stored,receiptName(first.nativeReceipt.operationId)]);

 // Reuse of the 16-char row ID cannot revoke a distinct pairing generation.
 const fresh={...d,hash:'b'.repeat(64),created:d.created+1};await devices.insert(fresh);await assert.rejects(apply(d));assert.equal(await inspect(d.id),d.id);
 const newResult=await apply(fresh);assert.notEqual(newResult.nativeReceipt.operationId,first.nativeReceipt.operationId);assert.equal(await inspect(d.id),undefined);
 const absent=device(3),absentGuard=await guard(),absentWrites=count();assert.deepEqual(await apply(absent),{status:'confirmed_absent',mutationDispatched:false,nativeReceipt:null,independentAcceptance:false,durableJournalAck:false});assert.deepEqual(await guard(),absentGuard);assert.equal(count(),absentWrites);
 // Lost actual transaction response remains unconfirmed; recovery reads the
 // exact same receipt, never retries DELETE or attributes a foreign deletion.
 const lost=device(4);await devices.insert(lost);loseCommit=true;await assert.rejects(apply(lost),e=>isUnconfirmedMutation(e));assert.equal(await inspect(lost.id),undefined);const lostWrites=count();at+=60000;await r.tick(true);assert.equal((await apply(lost)).status,'confirmed_receipt');assert.equal(count(),lostWrites);
 const faulty=device(5);await devices.insert(faulty);const faultyGuard=await guard();badResult=true;await assert.rejects(apply(faulty),e=>isUnconfirmedMutation(e));assert.equal(await inspect(faulty.id),faulty.id);assert.deepEqual(await guard(),faultyGuard);at+=60000;await r.tick(true);
 const revokedOwner=device(6);await devices.insert(revokedOwner);const revokedGuard=await guard();revokeOnCTE=true;await assert.rejects(apply(revokedOwner));assert.equal(await inspect(revokedOwner.id),revokedOwner.id);assert.deepEqual(await guard(),revokedGuard);authorized=true;at+=60000;await r.tick(true);
 // Existing shared 512 aggregate cap blocks before any mutation. New route
 // deliberately remains deployment disabled until a cap-safe revoke policy.
 const cap=device(7);await devices.insert(cap);const rows=(await native.query("SELECT count(*)::text AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows;
 await r.query("INSERT INTO ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:synthetic-device-cap-'||i,'{}'::jsonb FROM generate_series(1,$1::int) i",[LIMIT-Number(rows[0].n)]);
 const capGuard=await guard(),capWrites=count();await assert.rejects(apply(cap),e=>e.code==='NATIVE_DEVICE_REVOKE_RECEIPT_CAPACITY'&&!isUnconfirmedMutation(e));assert.deepEqual(await guard(),capGuard);assert.equal(count(),capWrites);assert.equal(await inspect(cap.id),cap.id);
});

test('actual paired-device removal helper leaves default legacy behavior unchanged; only explicit owner context may enter dormant receipt path',async()=>{
 const source=fs.readFileSync(require.resolve('./server'),'utf8'),a=source.indexOf('function deviceActive(d)'),b=source.indexOf('// Explicit pause notification',a);assert(a>0&&b>a);
 const make=new Function('devices','devicePermissionUnconfirmed','deviceAccessPending','cloudDevices','saveDevices','nativeDeviceRevokeReceipts','process',source.slice(a,b)+'return {removePairedDevice,deviceActive};');
 for(const [enabled,owner,mode] of [[false,true,'legacy'],[true,false,'legacy'],[true,true,'ok'],[true,true,'absent'],[true,true,'uncertain'],[true,true,'capacity'],[true,true,'owner_lost']]){
  const d=device(1),devices=new Map([[d.id,d]]),pending=new Set(),quarantine=new Map(),events=[];let legacy=0,native=0,authorized=true;
  const room={phones:new Set()},target={dev:d,close:code=>events.push(code)};room.phones.add(target);
  const api=make(devices,quarantine,pending,{remove:async()=>{legacy++;return true;}},()=>{}, {apply:async(_token,dev,{verifyOwner})=>{
   native++;assert.equal(dev,d);assert.equal(verifyOwner(),true);assert.equal(api.deviceActive(d),false);
   if(mode==='uncertain'||mode==='capacity')throw Error(mode);
   if(mode==='owner_lost')authorized=false;
   if(mode==='absent')return {status:'confirmed_absent',mutationDispatched:false,nativeReceipt:null};
   return {status:'confirmed_receipt',nativeReceipt:{verified:true,independentAcceptance:false,durableJournalAck:false}};
  }},{env:{YTMR_NATIVE_DEVICE_REVOKE_RECEIPTS:enabled?'1':'0'}});
  const result=await api.removePairedDevice(room,d,token,owner?{verifyOwner:()=>authorized}:null);
  assert.equal(legacy,mode==='legacy'?1:0);assert.equal(native,mode==='legacy'?0:1);
  const success=['legacy','ok','absent'].includes(mode);assert.equal(result,success?'confirmed':'unconfirmed');assert.equal(devices.has(d.id),!success);assert.deepEqual(events,[success?4005:1013]);assert.equal(pending.size,0);assert.equal(quarantine.has(d.id),!success);
 }
});


test('actual owner revoke command provides exact live owner context without stronger auth or guest escalation',async()=>{
 const source=fs.readFileSync(require.resolve('./server'),'utf8'),a=source.indexOf("        if (msg.cmd === 'device_revoke')"),b=source.indexOf('        // pair_start',a);assert(a>0&&b>a);
 const run=new Function('deps',`return async()=>{const {msg,token,devices,removePairedDevice,room,send,ws,activity,ops,log,rid,who,deviceList,role,viaDevice}=deps;let authed=deps.authed,databaseReady=deps.databaseReady;${source.slice(a,b)}}`);
 const d=device(1),ws={joined:true,readyState:1},room={phones:new Set([ws])};let calls=0,events=[];
 const deps={msg:{cmd:'device_revoke',value:d.id},token,devices:new Map([[d.id,d]]),room,ws,role:'phone',viaDevice:null,authed:true,databaseReady:true,
  send:(_ws,msg)=>events.push(msg),activity:{record:()=>events.push('activity')},ops:{emit:()=>{}},log:()=>{},rid:'fixture',who:'fixture',deviceList:()=>[],
  removePairedDevice:async(_room,dev,scope,{verifyOwner})=>{calls++;assert.equal(dev,d);assert.equal(scope,token);assert.equal(verifyOwner(),true);ws.joined=false;assert.equal(verifyOwner(),false);return 'unconfirmed';}};
 await run(deps)();assert.equal(calls,1);assert.equal(events.some(x=>x.type==='devices'),false);assert.equal(events.includes('activity'),false);
});
