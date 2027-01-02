'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {roomKey}=require('./calendar-neon'),{canonicalJson}=require('./cloud-portable');
const {createNativeAlertReceipts,receiptName,warningName,LIMIT}=require('./cloud-native-alert-receipt');
const {createTelemetryServices}=require('./cloud-service-binding');
const {snapshot,codec}=require('./cloud-manager'),{recover}=require('./cloud-recovery');
const token='fictional-room-a',other='fictional-room-b',missing='fictional-room-c',badScopeToken='fictional-bad-scope';
const scope=roomKey(token),otherScope=roomKey(other),missingScope=roomKey(missing),badScope=roomKey(badScopeToken);
let at=1710000000000;const now=()=>at,person=()=>true;
const op=readAt=>({version:1,operationId:crypto.randomUUID(),readAt});
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
const source=fs.readFileSync(require.resolve('./server'),'utf8');
const a=source.indexOf("else if(msg.cmd==='ops_mark_read_native'){"),b=source.indexOf("else if(msg.cmd==='ops_mark_read'){",a);
assert(a>0&&b>a);
const wa=source.indexOf("else if(msg.cmd==='ops_cloud_warning_native'){"),wb=source.indexOf("else if(msg.cmd==='ops_mark_read_native'){",wa);
assert(wa>0&&wb>wa);
const na=source.indexOf("else if(['ops_notification_pref_native','ops_notification_pref_ordinary','ops_notification_pref_verify'].includes(msg.cmd)){"),nb=source.indexOf("else if(msg.cmd==='ops_notification_pref_base'){",na);assert(na>0&&nb>na);
const notificationRun=new Function('deps','return async()=>{const {msg,nativeAlertReceipts,ops,calendarOwner,ws,room,databaseReady,token,request,send,require,isUnconfirmedMutation,roomKey,process,serializeSubscription,subscriptionsFor}=deps;let data;if(false){} '+source.slice(na,nb)+'return {type:msg.cmd,request,data};}');
const warningRun=new Function('deps',`return async()=>{const {msg,nativeAlertReceipts,ops,calendarOwner,ws,room,databaseReady,token,request,send,require,isUnconfirmedMutation,roomKey}=deps;let data;if(false){} ${source.slice(wa,wb)}return {type:msg.cmd,request,data};}`);
const run=new Function('deps',`return async()=>{const {msg,nativeAlertReceipts,ops,calendarOwner,ws,room,databaseReady,token,request,send,require,isUnconfirmedMutation,roomKey}=deps;let data;if(false){} ${source.slice(a,b)}return {type:msg.cmd,request,data};}`);

test('actual legacy native owner mark-read: encrypted atomic receipt, exact readback, dedup, loss recovery, cap, replica and old archive compatibility',async t=>{
 const db={},engines={},sqls=[];let tx=0,loseCommit=false,failCTE=false,badResult=false,revokeOnCTE=false,authorized=true;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){tx++;return {release(){},async query(sql,p){
   if(typeof sql==='object'){sqls.push([name,sql.text]);return pg.query(sql.text,sql.values);}
   sqls.push([name,sql]);
   if(sql.startsWith('BEGIN;'))return pg.exec(sql);
   const result=await pg.query(sql,p);
   if(sql==='COMMIT'&&loseCommit){loseCommit=false;throw Error('commit response lost');}
   if(sql.startsWith('WITH changed AS (')&&failCTE){failCTE=false;throw Error('native transport interrupted before commit');}
   if(sql.startsWith('WITH changed AS (')&&revokeOnCTE){revokeOnCTE=false;authorized=false;}
   if(sql.startsWith('WITH changed AS (')&&badResult){badResult=false;return {rows:[{...result.rows[0],receipt:'wrong'}]};}
   return result;
  }};}},()=>{});
  await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 const rawBase='{"readAt":100,"push":true,"documents":false,"calendar":true,"future":9007199254740993123,"cloud":{"quota":false,"provider":true,"sync":true,"routing":true,"backup":false}}';
 const initial=await db.Supabase.transaction(async q=>{
  await q('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES($1,$2::jsonb),($3,$4::jsonb),($5,$6::jsonb)',[scope,rawBase,otherScope,'{"readAt":50,"push":false}',badScope,'{"readAt":1,"cloud":"invalid"}']);
  const cp=await db.Neon.transaction(target=>copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:at-1000,tables:18,history:[]};
 });
 const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());
 witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 let loads=0,witnessWrites=0,primaryMetadata=true,omitPrimaryAt=null;
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{
  const {sql,params}=JSON.parse(req.body);if(sql.startsWith('SELECT'))loads++;else witnessWrites++;
  return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:primaryMetadata&&loads!==omitPrimaryAt?{served_by_primary:true}:{}}]})};
 });
 const stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)};
 const r=router({db,witness,stores,now,log:()=>{}});
 const nativeAlertReceipts=createNativeAlertReceipts({router:r,key:'ab'.repeat(32),now});
 assert(nativeAlertReceipts);assert.equal(createNativeAlertReceipts({router:{query:()=>{}},key:'ab'.repeat(32)}),null);
 for(const key of [undefined,'fictional-native-key','00'.repeat(32),'ab'.repeat(31),'ab'.repeat(33),'A'.repeat(44)])assert.equal(createNativeAlertReceipts({router:r,key}),null);
 assert(createNativeAlertReceipts({router:r,key:Buffer.alloc(32,5).toString('base64')}));
 const {ops}=createTelemetryServices({query:r.query,operations:r.named(),nativeAlertReceipts,now});
 const ws={joined:true,readyState:1},room={phones:new Set([ws])};
 const invoke=(intent,useToken=token,extra={})=>run({msg:{cmd:'ops_mark_read_native',value:{request:'req',nativeReceiptIntent:intent}},
  nativeAlertReceipts,ops,calendarOwner:()=>authorized,ws,room,databaseReady:true,token:useToken,request:'req',send:(_ws,v)=>v,require,isUnconfirmedMutation,roomKey,...extra})();
 const warning=(intent,useToken=token,extra={})=>warningRun({msg:{cmd:'ops_cloud_warning_native',value:{request:'req',nativeReceiptIntent:intent}},
  nativeAlertReceipts,ops,calendarOwner:()=>authorized,ws,room,databaseReady:true,token:useToken,request:'req',send:(_ws,v)=>v,require,isUnconfirmedMutation,roomKey,...extra})();
 const notification=(intent,useToken=token,extra={})=>notificationRun({msg:{cmd:'ops_notification_pref_native',value:{request:'req',nativeReceiptIntent:intent}},
  nativeAlertReceipts,ops,calendarOwner:()=>authorized,ws,room,databaseReady:true,token:useToken,request:'req',send:(_ws,v)=>v,require,isUnconfirmedMutation,roomKey,process:{env:{YTMR_NATIVE_NOTIFICATION_RECEIPTS:'1'}},...extra})();
 const ordinaryNotif=(intent,verify=false)=>notification(intent,token,{msg:{cmd:verify?'ops_notification_pref_verify':'ops_notification_pref_ordinary',value:{request:'req',nativeReceiptIntent:intent}}});
 const notificationOp=async(category,enabled,useToken=token)=>{const base=await ops.nativeWarningBase(useToken,person);return {version:1,operationId:crypto.randomUUID(),at:at-10,category,enabled,expectedDigest:base.expectedDigest,expectedRevision:base.expectedRevision,expectedEnabled:category==='push'?base.prefs.push===true:base.prefs[category]!==false};};
 const warningOp=async(category,enabled,useToken=token)=>{const base=await ops.nativeWarningBase(useToken,person);return {version:1,operationId:crypto.randomUUID(),at:at-10,category,enabled,expectedDigest:base.expectedDigest,expectedRevision:base.expectedRevision,expectedEnabled:base.prefs.cloud?.[category]!==false};};
 const native=engines.Supabase,guard=async()=> (await native.query('SELECT epoch::text,revision::text,phase FROM ytmr_live.ytmr_writer_guard')).rows[0];
 const receipt=async id=>(await native.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[receiptName(id)])).rows[0]?.data;
 const pref=async key=>(await native.query('SELECT data::text AS data FROM ytmr_live.ytmr_ops_prefs_v1 WHERE scope=$1',[key])).rows[0]?.data;
 const ct=()=>sqls.filter(([,sql])=>sql.startsWith('WITH changed AS (')).length;
 const first=op(at-100);
 const cold=tx;assert.equal((await invoke(first)).outcome,'pending_confirmation');assert.equal(tx,cold);
 await r.init();sqls.length=0;
 const beforeStrict=await guard(),strictWrites=witnessWrites,strictLoads=loads;
 primaryMetadata=false;
 await assert.rejects(ops.nativeWarningBase(token,person),{code:'WITNESS_PRIMARY_UNCONFIRMED'});
 assert.equal(witnessWrites,strictWrites);assert.equal(loads,strictLoads+1);assert.deepEqual(await guard(),beforeStrict);assert.equal(r.uncertain(),false);
 primaryMetadata=true;omitPrimaryAt=loads+2;
 await assert.rejects(ops.nativeWarningBase(token,person),{code:'WITNESS_PRIMARY_UNCONFIRMED'});
 assert.equal(witnessWrites,strictWrites);assert.equal(loads,strictLoads+3);assert.deepEqual(await guard(),beforeStrict);assert.equal(r.uncertain(),false);
 omitPrimaryAt=null;
 const verifiedBase=await ops.nativeWarningBase(token,person);assert.equal(verifiedBase.expectedRevision,beforeStrict.revision);
 assert.equal(witnessWrites,strictWrites);assert.equal(loads,strictLoads+5);
 const explicitBefore=await guard(),explicitWrites=witnessWrites;
 primaryMetadata=false;const explicitNotificationBase=await ops.nativeNotificationBase(token,person);
 assert.equal(explicitNotificationBase.expectedRevision,explicitBefore.revision);assert.deepEqual(await guard(),explicitBefore);
 assert.equal(witnessWrites,explicitWrites+2);primaryMetadata=true;
 // Normalize the existing synthetic witness-write assertions to the
 // observed pre-effect baseline after two explicit no-op confirmations.
 witnessWrites=0;
 const prior=await guard();
 const deniedTx=tx;assert.equal((await invoke(first,token,{calendarOwner:()=>false})).outcome,'pending_confirmation');assert.equal(tx,deniedTx);
 const bad=op(at-100),badRow=await pref(badScope);
 assert.equal((await invoke(bad,badScopeToken)).outcome,'pending_confirmation');
 assert.deepEqual(await guard(),prior);assert.equal(await pref(badScope),badRow);assert.equal(await receipt(bad.operationId),undefined);assert.equal(witnessWrites,0);assert.equal(ct(),0);
 const result=await invoke(first);assert(result.data,result.error);
 assert.equal(result.data.prefs.readAt,first.readAt);
 assert.equal(result.data.nativeReceipt.operationId,first.operationId);
 assert.equal(result.data.nativeReceipt.verified,true);
 assert.equal(result.data.nativeReceipt.independentAcceptance,false);
 assert.equal(result.data.nativeReceipt.durableJournalAck,false);
 const post=await guard();assert.equal(post.epoch,'72');assert.equal(post.revision,String(BigInt(prior.revision)+2n));
 assert.equal(ct(),1);assert.equal(witnessWrites,1);
 const cipher=await receipt(first.operationId);assert(cipher);
 assert(!cipher.includes(scope));assert(!cipher.includes('readAt'));assert(!cipher.includes('legacy-native-alert-mark-read'));
 assert((await pref(scope)).includes('9007199254740993123'));assert.equal(JSON.parse(await pref(scope)).push,true);
 assert.equal(ops.preference(token).readAt,first.readAt);
 const after=await guard();
 const duplicate=await invoke(first);assert.equal(duplicate.data.nativeReceipt.receiptDigest,result.data.nativeReceipt.receiptDigest);
 assert.deepEqual(await guard(),after);assert.equal(ct(),1);assert.equal(await receipt(first.operationId),cipher);
 const wrong=await invoke({...first,readAt:first.readAt+1});assert.equal(wrong.outcome,'pending_confirmation');
 const foreign=await invoke(first,other);assert.equal(foreign.outcome,'pending_confirmation');
 assert.deepEqual(await guard(),after);assert.equal(ct(),1);
 const wrongKey=createNativeAlertReceipts({router:r,key:'cd'.repeat(32),now});
 await assert.rejects(wrongKey.apply(scope,first,{verifyOwner:person}));
 assert.deepEqual(await guard(),after);
 // Distinct service wrappers, same actual serialized owner, same UUID.
 at+=1000;const parallel=op(at-10),service2=createTelemetryServices({query:r.query,operations:r.named(),nativeAlertReceipts,now}).ops;
 const pair=await Promise.all([ops.markReadNative(token,parallel,person),service2.markReadNative(token,parallel,person)]);
 assert.equal(pair[0].nativeReceipt.receiptDigest,pair[1].nativeReceipt.receiptDigest);assert.equal(ct(),2);
 // A lost COMMIT response leaves the mutation and receipt persisted together;
 // exact same identity independently reads them back, no second mutation.
 at+=1000;const lost=op(at-10);loseCommit=true;
 assert.equal((await invoke(lost)).outcome,'pending_confirmation');
 const lostCipher=await receipt(lost.operationId);assert(lostCipher);
 const lostGuard=await guard(),beforeRetry=ct();
 const recovered=await invoke(lost);assert(recovered.data,recovered.error);
 assert.equal(recovered.data.nativeReceipt.verified,true);
 assert.equal(ct(),beforeRetry);assert.deepEqual(await guard(),lostGuard);assert.equal(await receipt(lost.operationId),lostCipher);
 // Failure after CTE but before COMMIT rolls both back. Same UUID may not
 // reattempt while authority is uncertain; ordinary guarded read restores it.
 at+=1000;const failed=op(at-10);const beforeFail=await guard(),beforePref=await pref(scope);failCTE=true;
 assert.equal((await invoke(failed)).outcome,'pending_confirmation');
 assert.equal(await receipt(failed.operationId),undefined);assert.equal(await pref(scope),beforePref);assert.deepEqual(await guard(),beforeFail);
 const failCount=ct();assert.equal((await invoke(failed)).outcome,'pending_confirmation');assert.equal(ct(),failCount);
 await r.query('SELECT 1');const retried=await invoke(failed);assert(retried.data,retried.error);assert.equal(ct(),failCount+1);
 // A malformed mutation result cannot be committed; exact body is validated
 // while native transaction is still held, not just after COMMIT.
 at+=1000;const corrupt=op(at-10),corruptGuard=await guard(),corruptPref=await pref(scope);badResult=true;
 assert.equal((await invoke(corrupt)).outcome,'pending_confirmation');
 assert.equal(await receipt(corrupt.operationId),undefined);assert.equal(await pref(scope),corruptPref);assert.deepEqual(await guard(),corruptGuard);
 await r.query('SELECT 1');
 const revoked=op(at-5),revokedGuard=await guard(),revokedPref=await pref(scope);revokeOnCTE=true;
 assert.equal((await invoke(revoked)).outcome,'pending_confirmation');
 assert.equal(await receipt(revoked.operationId),undefined);assert.equal(await pref(scope),revokedPref);assert.deepEqual(await guard(),revokedGuard);
 authorized=true;await r.query('SELECT 1');
 // Existing ordinary first-scope semantics remain: initial prefs + receipt
 // are one guarded transaction; unknown fields in existing scopes preserved.
 at+=1000;const create=op(at-10),created=await invoke(create,missing);assert(created.data,created.error);
 assert.equal(created.data.prefs.readAt,create.readAt);assert(await receipt(create.operationId));assert.equal(JSON.parse(await pref(missingScope)).documents,true);
 // A subsequent old-client write does not invalidate the immutable native
 // receipt; same request returns current authorized preferences, never stale.
 await ops.setPreference(token,{push:false});const later=await invoke(first);
 assert.equal(later.data.prefs.push,false);assert(later.data.prefs.readAt>first.readAt);
 assert.equal(later.data.nativeReceipt.receiptDigest,result.data.nativeReceipt.receiptDigest);
 // Next real native operation: exact one category, including disabling.
 const w=await warningOp('quota',true),beforeW=await guard(),beforeWP=await pref(scope),wc=ct();
 const wresult=await warning(w);assert(wresult.data,wresult.error);
 assert.equal(wresult.data.prefs.cloud.quota,true);assert.equal(wresult.data.nativeReceipt.operation,'cloud-warning');
 assert.equal(wresult.data.nativeReceipt.independentAcceptance,false);assert.equal(wresult.data.nativeReceipt.durableJournalAck,false);
 assert.equal(ct(),wc+1);assert.equal((await guard()).revision,String(BigInt(beforeW.revision)+2n));
 const wCipher=(await native.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[warningName(w.operationId)])).rows[0].data;
 assert(!wCipher.includes(scope));assert(!wCipher.includes('quota'));assert(!wCipher.includes('cloud-warning'));
 // Original rollback release looked up exactly this same primary key,
 // counted it using the same prefix, and authenticated using this unchanged
 // original alert HKDF+AAD. Its decoder must reject rather than insert.
 assert.equal(warningName(w.operationId),receiptName(w.operationId));
 const olderKey=crypto.hkdfSync('sha256',Buffer.from('ab'.repeat(32),'hex'),'ytmr-native-alert-receipt-v1','legacy-native-receipts',32);
 const olderBytes=Buffer.from(JSON.parse(wCipher).ciphertext,'base64');
 const olderDecipher=crypto.createDecipheriv('aes-256-gcm',olderKey,olderBytes.subarray(0,12));
 olderDecipher.setAAD(Buffer.from(receiptName(w.operationId)));olderDecipher.setAuthTag(olderBytes.subarray(-16));
 olderDecipher.update(olderBytes.subarray(12,-16));assert.throws(()=>olderDecipher.final());

 const expected=JSON.parse(beforeWP);expected.cloud.quota=true;
 assert.deepEqual(JSON.parse(await pref(scope)),expected);assert((await pref(scope)).includes('9007199254740993123'));
 assert.equal((await warning(w)).data.nativeReceipt.receiptDigest,wresult.data.nativeReceipt.receiptDigest);
 assert.equal((await warning({...w,enabled:false,expectedEnabled:true})).outcome,'pending_confirmation');
 assert.equal((await warning(w,other)).outcome,'pending_confirmation');
 assert.equal((await invoke({version:1,operationId:w.operationId,readAt:w.at})).outcome,'pending_confirmation');
 assert.equal((await warning({...w,operationId:first.operationId})).outcome,'pending_confirmation');
 assert.equal(ct(),wc+1);
 const wbad={...w,operationId:crypto.randomUUID()},badGuard=await guard();assert.equal((await warning(wbad,badScopeToken)).outcome,'pending_confirmation');
 assert.deepEqual(await guard(),badGuard);assert.equal(ct(),wc+1);
 const wl=await warningOp('quota',false);loseCommit=true;
 assert.equal((await warning(wl)).outcome,'pending_confirmation');
 const countLost=ct(),gLost=await guard();const wRecover=await warning(wl);assert(wRecover.data,wRecover.error);
 assert.equal(wRecover.data.prefs.cloud.quota,false);assert.equal(ct(),countLost);assert.deepEqual(await guard(),gLost);
 const wHistory=await warning(w);assert.equal(wHistory.data.prefs.cloud.quota,false);
 assert.equal(wHistory.data.nativeReceipt.enabled,true);assert.equal(wHistory.data.nativeReceipt.receiptDigest,wresult.data.nativeReceipt.receiptDigest);
 const wr=await warningOp('provider',false),wrGuard=await guard(),wrPref=await pref(scope);revokeOnCTE=true;
 assert.equal((await warning(wr)).outcome,'pending_confirmation');
 assert.equal(await pref(scope),wrPref);assert.deepEqual(await guard(),wrGuard);
 assert.equal((await native.query('SELECT name FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[warningName(wr.operationId)])).rows.length,0);
 authorized=true;await r.query('SELECT 1');
 // Old uncommitted disable must not replay after a newer preference edit,
 // even when the exact category is again in the same initial state (ABA).
 const oldDisable=await warningOp('provider',false);
 await ops.setPreference(token,{cloud:{provider:false}});
 await ops.setPreference(token,{cloud:{provider:true}});
 const staleGuard=await guard(),stalePref=await pref(scope),staleCT=ct(),staleWrites=witnessWrites;
 const stale=await warning(oldDisable);
 assert.equal(stale.outcome,'not_admitted_stale_predecessor');assert.equal(stale.data.nativeReceiptStale.mutationDispatched,false);
 assert.deepEqual(await guard(),staleGuard);assert.equal(await pref(scope),stalePref);assert.equal(ct(),staleCT);assert.equal(witnessWrites,staleWrites);
 assert.equal((await native.query('SELECT name FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[warningName(oldDisable.operationId)])).rows.length,0);
 // Existing actual 18-table checkpoint copies the exact ciphertext, with no
 // new table. Older gzip/crypto reader still recovers existing data.
 at+=61000;await r.tick(true);assert.equal(r.status().replication.ready,true);
 const replica=(await engines.Neon.query('SELECT data::text AS data FROM public.ytmr_private_config_v1 WHERE name=$1',[receiptName(first.operationId)])).rows[0].data;
 assert.equal(canonicalJson(replica),canonicalJson(cipher));
 const bytes=await r.standbySnapshot(snapshot)||await snapshot(r.query);
 const slot='snapshot-1.gz.enc',crypt=codec('fictional-archive'),archive=JSON.parse((await recover(crypt,slot,crypt.seal(bytes,slot))).toString());
 assert.equal(Object.keys(archive).length,18);
 assert(archive.ytmr_private_config_v1.some(row=>row.name===receiptName(first.operationId)&&typeof row.data.ciphertext==='string'));
 assert(archive.ytmr_private_config_v1.some(row=>row.name===warningName(w.operationId)&&canonicalJson(JSON.stringify(row.data))===canonicalJson(wCipher)));
 // Fill only synthetic receipts through the existing fenced route. Full
 // Separate actual notification category owner route; does not change
 // push, cloud warning, other category or unknown exact numeric fields.
 const notif=await notificationOp('documents',true),notifBefore=await guard(),notifRaw=await pref(scope),notifCount=ct();
 assert.equal((await notification(notif,token,{process:{env:{}}})).outcome,'pending_confirmation');
 assert.equal((await notification(notif,token,{calendarOwner:()=>false})).outcome,'pending_confirmation');
 assert.equal((await notification({...notif,category:'quota'})).outcome,'pending_confirmation');
 assert.equal((await ordinaryNotif(notif)).outcome,'pending_confirmation');assert.equal(await receipt(notif.operationId),undefined);assert.deepEqual(await guard(),notifBefore);
 const notifResult=await notification(notif);assert(notifResult.data,notifResult.error);
 assert.equal(notifResult.data.prefs.documents,true);assert.equal(notifResult.data.nativeReceipt.operation,'notification-category');
 assert.equal(notifResult.data.nativeReceipt.independentAcceptance,false);assert.equal(notifResult.data.nativeReceipt.durableJournalAck,false);
 assert.equal(ops.categoryEnabled(scope,'documents'),true);assert.equal(ct(),notifCount+1);
 assert.equal(BigInt((await guard()).revision),BigInt(notifBefore.revision)+2n);
 const notifAfter=await pref(scope);assert(notifAfter.includes('9007199254740993123'));
 const strip=x=>{const p=JSON.parse(x);delete p.documents;return p;};assert.deepEqual(strip(notifAfter),strip(notifRaw));
 assert(await receipt(notif.operationId));assert.equal((await notification(notif)).data.nativeReceipt.receiptDigest,notifResult.data.nativeReceipt.receiptDigest);
 assert.equal((await warning({...w,operationId:notif.operationId})).outcome,'pending_confirmation');
 assert.equal((await notification({...notif,operationId:w.operationId})).outcome,'pending_confirmation');
 const staleNotif=await notificationOp('documents',false);await ops.setPreference(token,{documents:false});
 const staleProof=await notification(staleNotif);assert.equal(staleProof.outcome,'not_admitted_stale_predecessor');assert.equal(await receipt(staleNotif.operationId),undefined);
 const back=await notificationOp('calendar',false);loseCommit=true;
 assert.equal((await notification(back)).outcome,'pending_confirmation');assert.equal(ops.categoryEnabled(scope,'calendar'),false);
 const nc=ct();const backProof=await notification(back);assert(backProof.data,backProof.error);assert.equal(backProof.data.prefs.calendar,false);assert.equal(ct(),nc);
 assert.equal((await notification(notif)).data.prefs.documents,false); // historic receipt, current preference
 // Master push is the existing real route, default false even for an
 // absent row. Enabling holds the subscription mutex and requires an active
 // current owner subscription at the mutation only, not exact replay.
 const master='synthetic-master-push',masterScope=roomKey(master),masterIntent=await notificationOp('push',true,master);
 assert.equal(masterIntent.expectedEnabled,false);assert.equal(await pref(masterScope),undefined);
 let subscribed=false,heldPush=false,pushLocks=0;
 const pushDeps={serializeSubscription:async fn=>{assert.equal(heldPush,false);heldPush=true;pushLocks++;try{return await fn();}finally{heldPush=false;}},subscriptionsFor:t=>{assert.equal(t,master);assert.equal(heldPush,true);return subscribed?[{}]:[];}};
 assert.equal(require('./cloud-native-preference-toggle-intent').validNotificationIntent(masterIntent),false); // independent route remains unarmed
 const pushGuard=await guard(),pushCount=ct(),pushWitness=witnessWrites;
 assert.equal((await notification(masterIntent,master,pushDeps)).outcome,'not_admitted_subscription_required');
 assert.equal(await receipt(masterIntent.operationId),undefined);assert.equal(await pref(masterScope),undefined);
 assert.deepEqual(await guard(),pushGuard);assert.equal(ct(),pushCount);assert.equal(witnessWrites,pushWitness);
 subscribed=true;assert.equal((await notification(masterIntent,master,{...pushDeps,calendarOwner:()=>false})).outcome,'pending_confirmation');
 const masterOn=await notification(masterIntent,master,pushDeps);assert(masterOn.data,masterOn.error);assert.equal(masterOn.data.prefs.push,true);
 assert.equal(masterOn.data.nativeReceipt.operationId,masterIntent.operationId);
 assert.equal(masterOn.data.nativeReceipt.durableJournalAck,false);assert.equal(ops.pushEnabled(masterScope),true);
 assert.equal(ct(),pushCount+1);assert(await receipt(masterIntent.operationId));
 subscribed=false;const masterOffIntent=await notificationOp('push',false,master);
 const masterOff=await notification(masterOffIntent,master,pushDeps);assert(masterOff.data,masterOff.error);assert.equal(masterOff.data.prefs.push,false);assert.equal(ops.pushEnabled(masterScope),false);
 const historicCount=ct(),historic=await notification(masterIntent,master,pushDeps);
 assert.equal(historic.data.nativeReceipt.receiptDigest,masterOn.data.nativeReceipt.receiptDigest);
 assert.equal(historic.data.prefs.push,false);assert.equal(ct(),historicCount);assert.equal(heldPush,false);assert(pushLocks>=4);
 // capacity is detected under guard BEFORE changing witness or app state.
 const existing=(await native.query("SELECT count(*)::int AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows[0].n;
 await r.query("INSERT INTO ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:synthetic-'||i,'{}'::jsonb FROM generate_series(1,$1::int) i",[LIMIT-existing]);
 at+=61000;await r.tick(true);assert.equal(r.status().replication.ready,true);
 const cappedGuard=await guard(),cappedPref=await pref(scope),cappedWitness=witnessDB.prepare('SELECT body FROM ytmr_writer_v1').get().body,cappedWrites=witnessWrites;
 const full=op(at-10),mutationCount=ct();
 const fullReply=await invoke(full);assert.equal(fullReply.outcome,'not_admitted_capacity');
 assert.deepEqual(fullReply.data.nativeReceiptFull,{version:1,scope,operationId:full.operationId,readAt:full.readAt,limit:LIMIT,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false});
 assert.equal(ct(),mutationCount);assert.equal(await receipt(full.operationId),undefined);
 assert.deepEqual(await guard(),cappedGuard);assert.equal(await pref(scope),cappedPref);
 assert.equal(witnessWrites,cappedWrites);assert.equal(witnessDB.prepare('SELECT body FROM ytmr_writer_v1').get().body,cappedWitness);
 const wf=await warningOp('backup',true),wfReply=await warning(wf);
 assert.equal(wfReply.outcome,'not_admitted_capacity');assert.deepEqual(wfReply.data.nativeReceiptFull,{version:1,scope,operationId:wf.operationId,at:wf.at,category:wf.category,enabled:wf.enabled,expectedDigest:wf.expectedDigest,expectedRevision:wf.expectedRevision,expectedEnabled:wf.expectedEnabled,limit:LIMIT,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false});
 assert.equal(ct(),mutationCount);assert.deepEqual(await guard(),cappedGuard);assert.equal(await pref(scope),cappedPref);assert.equal(witnessWrites,cappedWrites);
 const nf=await notificationOp('documents',true),nfReply=await notification(nf);assert.equal(nfReply.outcome,'not_admitted_capacity');
 assert.equal(nfReply.data.nativeReceiptFull.mutationDispatched,false);assert.equal(await receipt(nf.operationId),undefined);
 const capPush=await notificationOp('push',true,master);
 subscribed=true;const capPushReply=await notification(capPush,master,pushDeps);
 assert.equal(capPushReply.outcome,'not_admitted_capacity');assert.equal(await receipt(capPush.operationId),undefined);
 assert.equal(ops.pushEnabled(masterScope),false);assert.deepEqual(await guard(),cappedGuard);
 assert.equal((await notification(masterIntent,master,pushDeps)).data.nativeReceipt.receiptDigest,masterOn.data.nativeReceipt.receiptDigest);
 assert((await notification(notif)).data.nativeReceipt.verified);
 assert((await warning(w)).data.nativeReceipt.verified);
 // Previously committed exact identity remains recoverable at capacity.
 assert((await invoke(first)).data.nativeReceipt.verified);
 const deliberate=await notificationOp('documents',true),beforeOrd=await guard(),ord=await ordinaryNotif(deliberate);
 assert(ord.data,ord.error);assert.equal(ord.data.prefs.documents,true);assert.equal(ord.data.nativeNotificationOrdinary.nativeReceipt,false);
 assert.equal(ord.data.nativeNotificationOrdinary.currentStateVerified,true);assert.equal(await receipt(deliberate.operationId),undefined);
 assert.equal(BigInt((await guard()).revision),BigInt(beforeOrd.revision)+1n);
 const lostOrd=await notificationOp('calendar',true);loseCommit=true;assert.equal((await ordinaryNotif(lostOrd)).outcome,'pending_confirmation');
 const lostOrdGuard=await guard();at+=61000;await r.tick(true);
 primaryMetadata=false;const ordProof=await ordinaryNotif(lostOrd,true);primaryMetadata=true;
 assert(ordProof.data,ordProof.error);assert.equal(ordProof.data.nativeNotificationOrdinary.currentEnabled,true);
 assert.equal(ordProof.data.nativeNotificationOrdinary.nativeReceipt,false);assert.equal(await receipt(lostOrd.operationId),undefined);
 assert.equal((await guard()).revision,lostOrdGuard.revision);
 // A separately explicit fresh ordinary master mutation at the unchanged
 // cap preserves the subscription precondition and never claims a receipt.
 const explicitMaster=await notificationOp('push',true,master);
 const ordinaryMaster=(intent,verify=false)=>notification(intent,master,{...pushDeps,msg:{cmd:verify?'ops_notification_pref_verify':'ops_notification_pref_ordinary',value:{request:'req',nativeReceiptIntent:intent}}});
 subscribed=false;const beforeMasterOrd=await guard();assert.equal((await ordinaryMaster(explicitMaster)).outcome,'not_admitted_subscription_required');assert.deepEqual(await guard(),beforeMasterOrd);
 subscribed=true;const masterOrd=await ordinaryMaster(explicitMaster);assert(masterOrd.data,masterOrd.error);
 assert.equal(masterOrd.data.prefs.push,true);assert.equal(masterOrd.data.nativeNotificationOrdinary.receiptAbsent,true);assert.equal(masterOrd.data.nativeNotificationOrdinary.nativeReceipt,false);assert.equal(await receipt(explicitMaster.operationId),undefined);
 const confirmedMasterOrd=await guard();subscribed=false;
 const masterReadOnly=await ordinaryMaster(explicitMaster,true);assert.equal(masterReadOnly.data.nativeNotificationOrdinary.currentStateVerified,true);assert.deepEqual(await guard(),confirmedMasterOrd);

});

test('actual phone native mark-read persists one UUID, recovers matching receipt, never sends legacy while pending or on rollback',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/system-center.js'),'utf8'),a=js.indexOf('let nativeAlertContext=null;'),b=js.indexOf('function opsAction(',a);
 const end=js.indexOf('function opsEvents(',b);assert(a>0&&b>a&&end>b);assert.match(js.slice(b,end),/confirmNativeAlertReply\(m\)/);
 assert.match(js,/nativeAlertCapacityMessage\(\)/);
 assert.match(js,/Mark all read',\(\)=>requestNativeAlertMarkRead\(/);
 const storage=new Map(),calls=[],heldLocks=new Set();let t='fictional-native-owner',errors=0,blockedKey=null,lockAvailable=true;
 const scopeOf=t=>roomKey(t),cap=()=>({version:1,mode:'native_only',scope:scopeOf(t)});
 const make=()=>new Function('deps',`const {getToken,getCode,crypto,cloudWarningScope,localStorage,navigator,opsAction,opsMarkUnconfirmed,validOpsPrefs}=deps;let systemTab='overview',systemId='';${js.slice(a,b)}return {requestNativeAlertMarkRead,confirmNativeAlertReply,requestNativeAlertLegacyAfterFull};`)({
   getToken:()=>t,getCode:()=>true,crypto:crypto.webcrypto,cloudWarningScope:async token=>scopeOf(token),
   navigator:lockAvailable?{locks:{request:async(name,opts,fn)=>{assert.equal(opts.ifAvailable,true);if(heldLocks.has(name))return fn(null);heldLocks.add(name);try{return await fn({name});}finally{heldLocks.delete(name);}}}}:{},
   localStorage:{getItem:k=>{if(k===blockedKey)throw Error();return storage.get(k)??null;},setItem:(k,v)=>storage.set(k,v)},
   opsAction:(...args)=>calls.push(args),opsMarkUnconfirmed:()=>errors++,validOpsPrefs:p=>!!p&&Number.isSafeInteger(p.readAt)});
 const first=make();await first.requestNativeAlertMarkRead(null);
 assert.deepEqual(calls.pop(),['mark_read']);
 await first.requestNativeAlertMarkRead(cap());const sent=calls.pop(),intent=sent[1].nativeReceiptIntent;
 assert.equal(sent[0],'mark_read_native');assert.equal(storage.size,2);assert(!JSON.stringify([...storage]).includes(t));
 const replay=make();await replay.requestNativeAlertMarkRead(cap());assert.deepEqual(calls.pop(),sent);
 // Capability disappearing after rollout/rollback only permits same native
 // ID, never the old command (which older relay would interpret as a write).
 await make().requestNativeAlertMarkRead(null);assert.deepEqual(calls.pop(),sent);
 const nativeReceipt={version:1,kind:'legacy-native-only',operationId:intent.operationId,readAt:intent.readAt,appliedReadAt:intent.readAt,
  receiptDigest:'a'.repeat(64),verified:true,independentAcceptance:false,durableJournalAck:false};
 const reply={data:{nativeReceipt,prefs:{readAt:intent.readAt}}};
 assert.equal(await replay.confirmNativeAlertReply({...reply,data:{...reply.data,nativeReceipt:{...nativeReceipt,independentAcceptance:true}}}),false);
 const retry=make();await retry.requestNativeAlertMarkRead(null);assert.deepEqual(calls.pop(),sent);
 assert.equal(await retry.confirmNativeAlertReply(reply),true);
 // Exact receipt success can resolve local pending state; only then is a
 // later new action allowed to generate a new UUID.
 const next=make();await next.requestNativeAlertMarkRead(cap());const sent2=calls.pop();
 assert.equal(sent2[0],'mark_read_native');assert.notEqual(sent2[1].nativeReceiptIntent.operationId,intent.operationId);
 const marker='ytmr:native-alert-ever-v1:'+scopeOf(t),pending='ytmr:native-alert-op-v1:'+scopeOf(t);
 blockedKey=pending;await make().requestNativeAlertMarkRead(null);assert.equal(errors,1);blockedKey=null;
 storage.delete(marker);await make().requestNativeAlertMarkRead(null);assert.deepEqual(calls.pop(),sent2);
 storage.set(marker,'1');storage.delete(pending);await make().requestNativeAlertMarkRead(null);
 assert.equal(errors,2);assert.equal(calls.length,0);
 t='different-owner';await make().requestNativeAlertMarkRead(null);assert.deepEqual(calls.pop(),['mark_read']);
 // Cross-tab allocation cannot overwrite a pending UUID. A competing
 // scoped lock fails closed; after release another explicit attempt reuses
 // the exact same ID.
 t='cross-tab-owner';const tab1=make(),tab2=make(),beforeErrors=errors;
 await Promise.all([tab1.requestNativeAlertMarkRead(cap()),tab2.requestNativeAlertMarkRead(cap())]);
 assert.equal(calls.length,1);const one=calls.pop();assert.equal(errors,beforeErrors+1);
 await tab2.requestNativeAlertMarkRead(cap());assert.deepEqual(calls.pop(),one);
 // Definitive capacity reply permits only a SEPARATE explicit legacy
 // button; normal action continues exact same native ID.
 const fullIntent=one[1].nativeReceiptIntent,capacityReply={outcome:'not_admitted_capacity',error:'Native receipt journal is full. No change was made.',data:{nativeReceiptFull:{
  version:1,scope:scopeOf(t),operationId:fullIntent.operationId,readAt:fullIntent.readAt,limit:512,
  mutationDispatched:false,independentAcceptance:false,durableJournalAck:false}}};
 assert.equal(await tab2.confirmNativeAlertReply(capacityReply),'full');
 await make().requestNativeAlertLegacyAfterFull();assert.deepEqual(calls.pop(),['mark_read']);
 const later=make();await later.requestNativeAlertMarkRead(cap());assert.deepEqual(calls.pop(),one);
 await make().requestNativeAlertLegacyAfterFull();assert.equal(calls.length,0); // unknown pending never downgrades
 // Unsupported secure lock: native route fails closed; no unresolved
 // legacy state is fabricated, ordinary prior behavior still available.
 t='no-lock-owner';lockAvailable=false;
 await make().requestNativeAlertMarkRead(cap());assert.equal(calls.length,0);
 await make().requestNativeAlertMarkRead(null);assert.deepEqual(calls.pop(),['mark_read']);
});

test('actual phone warning toggle stable scoped UUID, historical receipt, exclusive lock and definitive capacity without unsafe fallback',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/system-center.js'),'utf8');
 const lock=js.slice(js.indexOf('function nativeAlertLock('),js.indexOf('function nativeAlertStored('));
 assert.match(source,/e\?\.code==='WITNESS_PRIMARY_UNCONFIRMED'&&verifyOwner\(\)&&databaseRouter\?\.uncertain\(\)===false/);
 assert.match(js,/without a native receipt\?'/);
 const a=js.indexOf('let nativeWarningContext=null;'),b=js.indexOf('function opsAction(',a);assert(a>0&&b>a);
 const storage=new Map(),calls=[],notices=[];let token='fictional-warning-owner',held=false,errors=0,locks=true,blocked=false;
 const make=()=>new Function('deps',`const {getToken,getCode,crypto,cloudWarningScope,localStorage,navigator,opsAction,opsMarkUnconfirmed,validOpsPrefs,systemRequest,requestCloudWarningPreference,invalidateCloudPromotion}=deps;let systemTab='cloud',systemId='';${lock}${js.slice(a,b)}nativeWarningPendingMessage=record=>deps.note(record);return {requestNativeWarning,confirmNativeWarningReply};`)({
  getToken:()=>token,getCode:()=>true,crypto:crypto.webcrypto,cloudWarningScope:async t=>roomKey(t),
  localStorage:{getItem:k=>{if(blocked)throw Error();return storage.get(k)??null;},setItem:(k,v)=>storage.set(k,v)},
  navigator:locks?{locks:{request:async(name,opts,fn)=>{assert.equal(opts.ifAvailable,true);if(held)return fn(null);held=true;try{return await fn({name});}finally{held=false;}}}}:{},
  opsAction:(...x)=>calls.push(x),opsMarkUnconfirmed:()=>errors++,validOpsPrefs:p=>!!p&&Number.isSafeInteger(p.readAt),
  systemRequest:(...x)=>calls.push(x),invalidateCloudPromotion:()=>{},requestCloudWarningPreference:(...x)=>calls.push(['legacy',...x]),note:r=>notices.push(r)});
 const cap=()=>({version:1,mode:'native_only',scope:roomKey(token),expectedDigest:'12'.repeat(32),expectedRevision:'11'}),prefs={readAt:0,push:false,documents:true,calendar:true,cloud:{quota:false,provider:true,sync:true,routing:true,backup:true}};
 const first=make();await first.requestNativeWarning({quota:true},null,null);assert.equal(calls.pop()[0],'legacy');
 const explicit=()=>({version:1,mode:'ordinary_explicit',scope:roomKey(token)});
 await first.requestNativeWarning({quota:true},explicit(),null);assert.equal(calls.length,0);
 await first.requestNativeWarning({quota:true},explicit(),null,{ordinaryExplicit:true});assert.equal(calls.pop()[0],'legacy');
 locks=false;await make().requestNativeWarning({quota:true},explicit(),null,{ordinaryExplicit:true});assert.equal(calls.length,0);locks=true;
 await first.requestNativeWarning({quota:true},cap(),null);const sent=calls.pop(),intent=sent[1].nativeReceiptIntent;
 assert.equal(sent[0],'cloud_warning_native');assert.equal(storage.size,2);assert(!JSON.stringify([...storage]).includes(token));
 const reload=make();await reload.requestNativeWarning({sync:false},explicit(),null,{ordinaryExplicit:true});assert.equal(calls.length,0);await reload.requestNativeWarning({sync:false},null,null);assert.equal(calls.length,0);assert.equal(notices.at(-1).operationId,intent.operationId);
 held=true;await reload.requestNativeWarning(null,null,null,{retry:true});held=false;assert.equal(calls.length,0);
 await reload.requestNativeWarning(null,null,null,{retry:true});assert.deepEqual(calls.pop(),sent);
 await reload.requestNativeWarning(null,null,null,{fallback:true});assert.equal(calls.length,0);
 const nativeWarningBase={expectedDigest:'34'.repeat(32),expectedRevision:'13'};
 const nativeReceipt={...intent,scope:roomKey(token),kind:'legacy-native-only',operation:'cloud-warning',verified:true,receiptDigest:'ab'.repeat(32),independentAcceptance:false,durableJournalAck:false};
 assert.equal(await reload.confirmNativeWarningReply({data:{nativeReceipt:{...nativeReceipt,enabled:false},prefs,nativeWarningBase}}),false);
 await reload.requestNativeWarning(null,null,null,{retry:true});assert.deepEqual(calls.pop(),sent);
 const confirmed=await reload.confirmNativeWarningReply({data:{nativeReceipt,prefs,nativeWarningBase}});assert.equal(confirmed.phase,'confirmed');
 // Current prefs can differ from a historic verified receipt; no stale effect displayed.
 assert.equal(prefs.cloud.quota,false);
 await reload.requestNativeWarning({sync:false},cap(),null);const sent2=calls.pop(),intent2=sent2[1].nativeReceiptIntent;
 assert.notEqual(intent2.operationId,intent.operationId);
 const full={...intent2,scope:roomKey(token),limit:512,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal(await reload.confirmNativeWarningReply({outcome:'not_admitted_capacity',data:{nativeReceiptFull:{...full,mutationDispatched:true}}}),false);
 await reload.requestNativeWarning(null,null,null,{retry:true});assert.deepEqual(calls.pop(),sent2);
 assert.equal((await reload.confirmNativeWarningReply({outcome:'not_admitted_capacity',data:{nativeReceiptFull:full}})).phase,'not_admitted_capacity');
 await reload.requestNativeWarning({sync:false},explicit(),null,{ordinaryExplicit:true});assert.equal(calls.length,0);
 await reload.requestNativeWarning(null,cap(),null,{fallback:true,expectedId:intent2.operationId});assert.equal(calls.length,0);
 // New explicit toggle after definite nonadmission is permitted but never
 // silently downgrades; it must obtain its own capacity reply.
 await reload.requestNativeWarning({backup:false},cap(),null);const third=calls.pop()[1].nativeReceiptIntent;assert.equal(third.category,'backup');
 const staleReply={...third,scope:roomKey(token),mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal((await reload.confirmNativeWarningReply({outcome:'not_admitted_stale_predecessor',data:{nativeReceiptStale:staleReply}})).phase,'not_admitted_stale');
 await reload.requestNativeWarning({backup:false},explicit(),null,{ordinaryExplicit:true});assert.equal(calls.length,0);
 await reload.requestNativeWarning(null,cap(),null,{fallback:true,expectedId:third.operationId});assert.equal(calls.length,0);
 await reload.requestNativeWarning({backup:false},cap(),null);assert.notEqual(calls.pop()[1].nativeReceiptIntent.operationId,third.operationId);
 locks=false;await make().requestNativeWarning(null,null,null,{retry:true});assert.equal(calls.length,0);
 blocked=true;await make().requestNativeWarning({quota:true},null,null);assert.equal(calls.length,0);assert(errors>=4);
});

test('actual phone notification category toggle exact pending, explicit capacity ordinary and read-only recovery',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/system-center.js'),'utf8');
 const lock=js.slice(js.indexOf('function nativeAlertLock('),js.indexOf('function nativeAlertStored('));
 const a=js.indexOf('let nativeNotificationContext=null'),b=js.indexOf('function requestCoordinationInventory(',a);assert(a>0&&b>a);
 const storage=new Map(),calls=[],notices=[];let token='fictional-notification-owner',held=false,errors=0,locks=true,blocked=false;
 const make=()=>new Function('deps','const {getToken,getCode,crypto,cloudWarningScope,localStorage,navigator,opsMarkUnconfirmed,validOpsPrefs}=deps;let systemTab="overview",systemId="",opsPendingAction="",opsData={},ws={readyState:1,phoneAuthed:true};const phoneContextMatches=()=>true;'+lock+js.slice(a,b)+'nativeNotificationPendingMessage=record=>deps.note(record);function opsAction(c,v){deps.opsAction(c,v);if(c!=="notification_pref"){systemId="req";opsPendingAction=c;nativeNotificationRequestContext={owner:nativeNotificationOwner(),request:systemId,action:c};}}return {requestNativeNotification,confirmNativeNotificationReply:async m=>{const result=await confirmNativeNotificationReply({...m,request:systemId},nativeNotificationRequestContext);systemId="";opsPendingAction="";nativeNotificationRequestContext=null;return result;}};')({
  getToken:()=>token,getCode:()=>true,crypto:crypto.webcrypto,cloudWarningScope:async t=>roomKey(t),
  localStorage:{getItem:k=>{if(blocked)throw Error();return storage.get(k)??null;},setItem:(k,v)=>storage.set(k,v)},
  navigator:locks?{locks:{request:async(name,opts,fn)=>{if(held)return fn(null);held=true;try{return await fn({name});}finally{held=false;}}}}:{},
  opsAction:(...x)=>calls.push(x),opsMarkUnconfirmed:()=>errors++,validOpsPrefs:p=>!!p&&typeof p.documents==='boolean',note:r=>notices.push(r)});
 const cap=()=>({version:1,mode:'native_only',scope:roomKey(token),expectedDigest:'12'.repeat(32),expectedRevision:'11'}),prefs={readAt:0,push:false,documents:true,calendar:true};
 const first=make();await first.requestNativeNotification({documents:false},null);assert.equal(calls.pop()[0],'notification_pref');
 await first.requestNativeNotification({documents:false},cap(),{ordinaryCapacity:true});assert.equal(calls.length,0);
 await first.requestNativeNotification({documents:false},cap());const sent=calls.pop(),intent=sent[1].nativeReceiptIntent;
 assert.equal(sent[0],'notification_pref_native');assert.equal(storage.size,2);assert(!JSON.stringify([...storage]).includes(token));
 const reload=make();await reload.requestNativeNotification({calendar:false},null);assert.equal(calls.length,0);assert.equal(notices.at(-1).operationId,intent.operationId);
 held=true;await reload.requestNativeNotification(null,null,{retry:true});held=false;assert.equal(calls.length,0);
 await reload.requestNativeNotification(null,null,{retry:true});assert.deepEqual(calls.pop(),sent);
 const full={...intent,scope:roomKey(token),limit:512,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal(await reload.confirmNativeNotificationReply({outcome:'not_admitted_capacity',data:{nativeReceiptFull:{...full,mutationDispatched:true}}}),false);
 await reload.requestNativeNotification(null,null,{retry:true});assert.deepEqual(calls.pop(),sent);
 assert.equal((await reload.confirmNativeNotificationReply({outcome:'not_admitted_capacity',data:{nativeReceiptFull:full}})).phase,'not_admitted_capacity');
 await reload.requestNativeNotification({calendar:false},cap(),{ordinaryCapacity:true});assert.equal(calls.length,0);
 await reload.requestNativeNotification({documents:false},cap(),{ordinaryCapacity:true});const ordinary=calls.pop(),ord=ordinary[1].nativeReceiptIntent;
 assert.equal(ordinary[0],'notification_pref_ordinary');assert.notEqual(ord.operationId,intent.operationId);
 const next=make();await next.requestNativeNotification({documents:false},cap(),{ordinaryCapacity:true});assert.equal(calls.length,0);
 await next.requestNativeNotification(null,null,{retry:true});assert.deepEqual(calls.pop(),['notification_pref_verify',{nativeReceiptIntent:ord}]);
 const nativeNotificationBase={expectedDigest:'34'.repeat(32),expectedRevision:'13'};
 const proof={...ord,scope:roomKey(token),currentEnabled:true,currentDigest:nativeNotificationBase.expectedDigest,currentRevision:nativeNotificationBase.expectedRevision,currentStateVerified:true,receiptAbsent:true,nativeReceipt:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal(await next.confirmNativeNotificationReply({data:{nativeNotificationOrdinary:{...proof,nativeReceipt:true},prefs,nativeNotificationBase}}),false);
 await next.requestNativeNotification(null,null,{retry:true});assert.equal(calls.pop()[0],'notification_pref_verify');
 assert.equal((await next.confirmNativeNotificationReply({data:{nativeNotificationOrdinary:proof,prefs,nativeNotificationBase}})).phase,'ordinary_confirmed');
 await next.requestNativeNotification({documents:false},cap());const fresh=calls.pop()[1].nativeReceiptIntent;assert.notEqual(fresh.operationId,ord.operationId);
 const stale={...fresh,scope:roomKey(token),mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal((await next.confirmNativeNotificationReply({outcome:'not_admitted_stale_predecessor',data:{nativeReceiptStale:stale}})).phase,'not_admitted_stale');
 await next.requestNativeNotification({documents:false},null);assert.equal(calls.length,0);
 blocked=true;await make().requestNativeNotification({documents:false},null);assert.equal(calls.length,0);assert(errors>0);
});

test('actual notification owner context rejects same-room code/socket changes across dispatch, base and confirmation awaits',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/system-center.js'),'utf8'),owner='same-fictional-owner';
 const lock=js.slice(js.indexOf('function nativeAlertLock('),js.indexOf('function nativeAlertStored('));
 const a=js.indexOf('let nativeNotificationContext=null'),b=js.indexOf('function requestCoordinationInventory(',a),
  ca=js.indexOf('function opsAction('),cb=js.indexOf('function opsEvents(',ca);
 const prefs={readAt:0,push:false,documents:true,calendar:true},grant={version:1,mode:'native_only',scope:roomKey(owner),expectedDigest:'12'.repeat(32),expectedRevision:'10'};
 const storage=new Map(),frames=[],paint=[],errors=[];let code='old-code',socket=()=>({readyState:1,phoneAuthed:true,code}),hashWait=null,lockWait=null,seq=0;
 const gate=()=>{let resume;const promise=new Promise(r=>{resume=r;});return {promise,resume};};
 const setup=()=>new Function('deps','const {getToken,getCode,crypto,cloudWarningScope,localStorage,navigator,phoneContextMatches,rawCmd,reqId,$,setTimeout,clearTimeout,opsMarkUnconfirmed,opsDraw}=deps;let systemTab="overview",systemId="",opsPendingAction="",opsData={prefs:deps.prefs},ws=deps.socket,systemTimer=null,opsUnconfirmedView=null;function systemDisconnected(){systemId="";opsPendingAction="";opsData=null;}'+lock+js.slice(a,b)+js.slice(ca,cb)+'nativeNotificationPendingMessage=()=>{};return {requestNativeNotification,opsAction,opsReceive,view:()=>({systemId,opsPendingAction,opsData}),replaceOwner:(sock,data)=>{ws=sock;opsData=data;systemId="";opsPendingAction="";},replaceSocket:sock=>{ws=sock;}};')({
  getToken:()=>owner,getCode:()=>code,crypto:crypto.webcrypto,cloudWarningScope:async t=>{if(hashWait){const w=hashWait;hashWait=null;await w.promise;}return roomKey(t);},
  localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
  navigator:{locks:{request:async(_name,_opts,fn)=>{if(lockWait){const w=lockWait;lockWait=null;await w.promise;}return fn({held:true});}}},
  phoneContextMatches:s=>s.code===code,rawCmd:(cmd,value)=>{frames.push({cmd,value});return true;},reqId:()=>String(++seq),
  $:()=>({disabled:false,textContent:''}),setTimeout:()=>1,clearTimeout:()=>{},opsMarkUnconfirmed:()=>errors.push(code),opsDraw:()=>paint.push(code),prefs,socket:socket()
 });
 // Same room with changed owner code during the asynchronous scope hash
 // must neither persist an intent nor dispatch nor display old errors.
 const dispatch=setup(),dispatchGate=gate();hashWait=dispatchGate;
 const pendingDispatch=dispatch.requestNativeNotification({documents:false},grant);
 code='new-code';dispatch.replaceSocket(socket());dispatchGate.resume();await pendingDispatch;
 assert.equal(frames.length,0);assert.equal(storage.size,0);assert.equal(errors.length,0);
 // Keep base request occupied until hash completes. Replacing the exact
 // owner context and issuing a new request cannot be overwritten.
 const base=setup();base.opsAction('notification_pref_base');const oldReq=base.view().systemId;
 const baseGate=gate();hashWait=baseGate;
 const oldBase=base.opsReceive({type:'ops_notification_pref_base',request:oldReq,data:{prefs:{...prefs,documents:false},nativeNotificationReceipt:grant}});
 assert.equal(base.view().systemId,oldReq);
 code='third-code';const freshData={prefs:{...prefs,calendar:false}};base.replaceOwner(socket(),freshData);
 base.opsAction('notification_pref_base');const newReq=base.view().systemId;assert.notEqual(newReq,oldReq);
 baseGate.resume();await oldBase;
 assert.equal(base.view().systemId,newReq);assert.equal(base.view().opsData,freshData);assert.equal(paint.length,0);assert.equal(errors.length,0);
 // Also reject an original socket replacement with unchanged code while
 // waiting on the confirmation lock; durable pending survives untouched.
 const confirmation=setup();await confirmation.requestNativeNotification({documents:false},grant);
 const sent=frames.at(-1),intent=sent.value.nativeReceiptIntent,request=sent.value.request,before=JSON.stringify([...storage]);
 const receipt={...intent,scope:roomKey(owner),kind:'legacy-native-only',operation:'notification-category',receiptDigest:'ab'.repeat(32),verified:true,independentAcceptance:false,durableJournalAck:false};
 const confirmGate=gate();lockWait=confirmGate;
 const confirming=confirmation.opsReceive({type:'ops_notification_pref_native',request,data:{prefs:{...prefs,documents:false},nativeReceipt:receipt,nativeNotificationBase:{expectedDigest:'34'.repeat(32),expectedRevision:'12'}}});
 confirmation.replaceSocket(socket());confirmGate.resume();await confirming;
 assert.equal(JSON.stringify([...storage]),before);assert.equal(paint.length,0);assert.equal(errors.length,0);
 // Newly authenticated owner may verify the same stored UUID, not replay
 // or replace it due the former owner's stale acknowledgement.
 const recovered=setup();await recovered.requestNativeNotification(null,null,{retry:true});
 assert.equal(frames.at(-1).value.nativeReceiptIntent.operationId,intent.operationId);
});

test('actual phone master push uses a separate stable native UUID, refuses downgrade, and explicitly handles capacity/subscription denial',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/system-center.js'),'utf8');
 const lock=js.slice(js.indexOf('function nativeAlertLock('),js.indexOf('function nativeAlertStored('));
 const a=js.indexOf('let nativeNotificationContext=null'),b=js.indexOf('function requestCoordinationInventory(',a),owner='master-test-owner';
 const storage=new Map(),calls=[],notices=[],errors=[];
 const make=(supported=true)=>new Function('deps','const {getToken,getCode,crypto,cloudWarningScope,localStorage,navigator,opsMarkUnconfirmed,validOpsPrefs}=deps;let systemTab="overview",systemId="",opsPendingAction="",opsData={nativePushReceiptSupported:deps.supported},ws={readyState:1,phoneAuthed:true};const phoneContextMatches=()=>true;'+lock+js.slice(a,b)+'nativeNotificationPendingMessage=record=>deps.note(record);function opsAction(c,v){deps.opsAction(c,v);if(c!=="notification_pref"&&c!=="push"){systemId="req";opsPendingAction=c;nativeNotificationRequestContext={owner:nativeNotificationOwner(),request:systemId,action:c};}}return {requestNativeNotification,confirmNativeNotificationReply:async m=>{const result=await confirmNativeNotificationReply({...m,request:systemId},nativeNotificationRequestContext);systemId="";opsPendingAction="";nativeNotificationRequestContext=null;return result;}};')({
  getToken:()=>owner,getCode:()=>true,crypto:crypto.webcrypto,cloudWarningScope:async t=>roomKey(t),supported,
  localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},navigator:{locks:{request:async(name,opts,fn)=>fn({name})}},
  opsAction:(...x)=>calls.push(x),opsMarkUnconfirmed:()=>errors.push(1),validOpsPrefs:p=>!!p&&typeof p.push==='boolean',note:r=>notices.push(r)});
 const scope=roomKey(owner),grant={version:1,mode:'native_only',scope,expectedDigest:'12'.repeat(32),expectedRevision:'11'},opts={push:true};
 await make(false).requestNativeNotification({push:true},null,opts);assert.deepEqual(calls.pop(),['push',{enabled:true}]); // old-server compatibility before any native intent
 await make().requestNativeNotification({push:true},null,opts);assert.equal(calls.length,0);
 const first=make();await first.requestNativeNotification({push:true},grant,opts);
 const sent=calls.pop(),intent=sent[1].nativeReceiptIntent;
 assert.equal(sent[0],'notification_pref_native');assert.equal(intent.category,'push');assert.equal(intent.expectedEnabled,false);
 assert(storage.has('ytmr:native-push-master-op-v1:'+scope));assert(!storage.has('ytmr:native-notification-op-v1:'+scope));
 const reload=make(false);await reload.requestNativeNotification({push:false},null,opts);assert.equal(calls.length,0);assert.equal(notices.at(-1).operationId,intent.operationId);
 await reload.requestNativeNotification(null,null,{...opts,retry:true});assert.deepEqual(calls.pop(),sent);
 const proof={...intent,scope,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal(await reload.confirmNativeNotificationReply({outcome:'not_admitted_subscription_required',data:{nativeReceiptStale:{...proof,mutationDispatched:true}}}),false);
 await reload.requestNativeNotification(null,null,{...opts,retry:true});assert.deepEqual(calls.pop(),sent);
 assert.equal((await reload.confirmNativeNotificationReply({outcome:'not_admitted_subscription_required',data:{nativeReceiptStale:proof}})).phase,'not_admitted_subscription');
 await reload.requestNativeNotification({push:true},null,opts);assert.equal(calls.length,0);
 const next=make();await next.requestNativeNotification({push:true},grant,opts);
 const fresh=calls.pop()[1].nativeReceiptIntent;assert.notEqual(fresh.operationId,intent.operationId);
 const full={...fresh,scope,limit:512,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 assert.equal((await next.confirmNativeNotificationReply({outcome:'not_admitted_capacity',data:{nativeReceiptFull:full}})).phase,'not_admitted_capacity');
 await next.requestNativeNotification({push:true},null,opts);assert.equal(calls.length,0);
 await next.requestNativeNotification({push:true},grant,{...opts,ordinaryCapacity:true});
 const ordinary=calls.pop();assert.equal(ordinary[0],'notification_pref_ordinary');assert.notEqual(ordinary[1].nativeReceiptIntent.operationId,fresh.operationId);
 const resumed=make(false);await resumed.requestNativeNotification(null,null,{...opts,retry:true});assert.deepEqual(calls.pop(),['notification_pref_verify',ordinary[1]]);
 assert(errors.length>0);
});
