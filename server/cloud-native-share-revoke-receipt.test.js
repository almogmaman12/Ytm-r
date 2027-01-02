'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {createNativeShareRevokeReceipts,receiptName,LIMIT}=require('./cloud-native-share-revoke-receipt');
const {createNativeAlertReceipts}=require('./cloud-native-alert-receipt');
const {createAiShares}=require('./ai-shares');
const room='a'.repeat(64),foreign='b'.repeat(64),key='ab'.repeat(32);
let at=1800000000000;const now=()=>at,owner=()=>true;
const intent=share=>({version:1,operationId:crypto.randomUUID(),shareId:share.id,configVersion:share.configVersion,linkVersion:share.linkVersion});
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
test('real guarded native share revocation: scoped immutable tombstone and shared encrypted operation receipt',async t=>{
 const db={},engines={},sqls=[];let loseCommit=false,failCTE=false,badResult=false,revokeOnCTE=false,authorized=true;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){return {release(){},async query(sql,p){
   if(typeof sql==='object'){sqls.push([name,sql.text]);return pg.query(sql.text,sql.values);}
   sqls.push([name,sql]);
   if(sql.startsWith('BEGIN;'))return pg.exec(sql);
   const result=await pg.query(sql,p);
   if(sql==='COMMIT'&&loseCommit){loseCommit=false;throw Error('native commit response lost');}
   if(sql.startsWith('WITH changed AS (')&&failCTE){failCTE=false;throw Error('native transport interrupted before commit');}
   if(sql.startsWith('WITH changed AS (')&&revokeOnCTE){revokeOnCTE=false;authorized=false;}
   if(sql.startsWith('WITH changed AS (')&&badResult){badResult=false;return {rows:[{...result.rows[0],receipt:'wrong'}]};}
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
 witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 let writes=0,omitPrimary=false,noOpWitnessWrites=0;
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{
  const {sql,params}=JSON.parse(req.body);if(!sql.startsWith('SELECT'))writes++;if(sql.startsWith('UPDATE ytmr_writer_v1 SET id=id'))noOpWitnessWrites++;
  return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:omitPrimary?{}:{served_by_primary:true}}]})};
 });
 const stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)};
 const r=router({db,witness,stores,now,log:()=>{}});
 const adapter=createNativeShareRevokeReceipts({router:r,key,now});
 assert(adapter);assert.equal(createNativeShareRevokeReceipts({router:{writeNativeShareRevokeReceipt:r.writeNativeShareRevokeReceipt},key,now}),null);
 await r.init();
 const api=createAiShares(r.query,{operations:r.named(),schemaInitializer:async()=>true,isOnline:()=>true,now,nativeShareRevokeReceipts:adapter});await api.init();
 let seq=0;
 const make=async(scope=room)=>{
  const last=await api.manage(scope,{action:'create',source:(++seq).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});
  await api.sync(scope,{action:'publish',id:last.share.id,configVersion:last.share.configVersion,paragraphs:['private synthetic document']});return last;
 };
 const native=engines.Supabase;
 const get=async url=>{const res={writeHead(status){this.status=status;},end(body){this.body=body;}};await api.handle({method:'GET',url,headers:{},socket:{remoteAddress:'127.0.0.1'}},res);return res;};
 const inspect=async id=>(await native.query('SELECT slot,secret_hash,config,history FROM ytmr_live.ytmr_ai_shares_v1 WHERE id=$1',[id])).rows[0];
 const encrypted=async id=>(await native.query('SELECT data::text FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[receiptName(id)])).rows[0]?.data;
 const guard=async()=> (await native.query('SELECT epoch::text,revision::text,phase FROM ytmr_live.ytmr_writer_guard')).rows[0];
 const ct=()=>sqls.filter(([,sql])=>sql.startsWith('WITH changed AS (UPDATE ytmr_ai_shares_v1')).length;
 const dispatch=(action,op,scope=room,verifyOwner=()=>authorized)=>api.manage(scope,{action,request:'request',id:op.shareId,consent:true,nativeReceiptIntent:op},{verifyOwner});
 const apply=(op,scope=room,verifyOwner=()=>authorized)=>dispatch('revoke_native',op,scope,verifyOwner);
 const ordinary=(op,scope=room,verifyOwner=()=>authorized)=>dispatch('revoke_ordinary_after_capacity',op,scope,verifyOwner);
 const verifyOrdinary=(op,scope=room,verifyOwner=()=>authorized)=>dispatch('verify_ordinary_revocation',op,scope,verifyOwner);
 const ordinaryWrites=()=>sqls.filter(([,sql])=>sql.startsWith('UPDATE ytmr_ai_shares_v1 AS s SET slot=NULL')).length;
 const target=await make(),unrelated=await make(foreign),before=await guard(),req=intent(target.share);
 assert.equal((await get(unrelated.url)).status,200);
 const beforeNoWrites=ct();
 await assert.rejects(api.manage(room,{action:'revoke',id:target.share.id,nativeReceiptIntent:req},{verifyOwner:owner}));
 await assert.rejects(apply(req,foreign));await assert.rejects(apply(req,room,()=>false));
 for(const bad of [{configVersion:'c'.repeat(32)},{linkVersion:'c'.repeat(24)}]){
  const staleProof=await apply({...req,...bad});assert.equal(staleProof.outcome,'not_admitted_stale');assert.equal(staleProof.nativeRevocationState.receiptAbsent,true);
 }
 // Ordinary capacity exception cannot be used while actual capacity exists.
 await assert.rejects(ordinary(req));assert.equal((await verifyOrdinary(req)).outcome,'ordinary_no_effect');assert.equal(ordinaryWrites(),0);
 assert.equal(ct(),beforeNoWrites);assert(await inspect(target.share.id));assert.equal(await encrypted(req.operationId),undefined);
 const prior=await guard(),first=await apply(req);
 assert.equal(first.revoked,target.share.id);assert.equal(first.nativeReceipt.verified,true);
 assert.equal(first.nativeReceipt.independentAcceptance,false);assert.equal(first.nativeReceipt.durableJournalAck,false);
 assert.equal(BigInt((await guard()).revision),BigInt(prior.revision)+2n);
 assert.deepEqual(await inspect(target.share.id),{slot:null,secret_hash:null,config:{},history:[]});
 const ciphertext=await encrypted(req.operationId);assert(ciphertext&&!ciphertext.includes('private synthetic')&&!ciphertext.includes(room)&&!ciphertext.includes(req.shareId));
 const after=await guard(),count=ct();assert.deepEqual(await apply(req),first);assert.deepEqual(await guard(),after);assert.equal(ct(),count);
 assert.equal((await get(target.url)).status,404);assert.equal((await get(unrelated.url)).status,200);
 await assert.rejects(api.manage(room,{action:'create',source:target.share.id,mode:'document',consent:true}),{status:409});
 // Same UUID in a different native operation cannot dispatch.
 const alerts=createNativeAlertReceipts({router:r,key,now});
 const cross={version:1,operationId:req.operationId,readAt:at};
 await assert.rejects(alerts.apply(room,cross,{verifyOwner:owner}));assert.equal(await encrypted(req.operationId),ciphertext);
 const rotated=await make(),stale=intent(rotated.share);
 await api.manage(room,{action:'rotate',id:rotated.share.id});
 // D1 can omit primary read metadata. Explicit owner security recovery
 // must still work through bounded legacy primary-confirming no-op writes.
 omitPrimary=true;const witnessBefore=witnessDB.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get().body,noOpBefore=noOpWitnessWrites;
 const staleBase=await guard(),staleResponse=await apply(stale);
 assert.equal(noOpWitnessWrites,noOpBefore+2);assert.equal(witnessDB.prepare('SELECT body FROM ytmr_writer_v1 WHERE id=1').get().body,witnessBefore);
 assert.equal(staleResponse.outcome,'not_admitted_stale');assert.equal(staleResponse.nativeRevocationState.operationId,stale.operationId);
 assert.notEqual(staleResponse.nativeRevocationState.currentLinkVersion,stale.linkVersion);assert.deepEqual(await guard(),staleBase);
 assert.notEqual((await inspect(rotated.share.id)).slot,null);
 const ordinaryBase=await guard(),current=await api.manage(room,{action:'list'});
 const currentRotated=current.shares.find(x=>x.id===rotated.share.id),noEffectBefore=noOpWitnessWrites,noEffectProof=await verifyOrdinary(intent(currentRotated));
 assert.equal(noEffectProof.outcome,'ordinary_no_effect');assert.equal(noEffectProof.nativeRevocationState.mutationDispatched,false);
 assert.equal(noOpWitnessWrites,noEffectBefore+2);assert.deepEqual(await guard(),ordinaryBase);omitPrimary=false;
 const existing=await make(),existingOp=intent(existing.share);await api.manage(room,{action:'revoke',id:existing.share.id});
 const existingBase=await guard(),existingProof=await apply(existingOp);
 assert.equal(existingProof.outcome,'current_revoked');assert.equal(existingProof.revoked,existing.share.id);assert.equal(existingProof.nativeReceipt,undefined);assert.deepEqual(await guard(),existingBase);
 // Faults before commit validate atomic rollback; no dispatch to another provider.
 for(const mode of ['malformed','revoked-owner','lost-ack']){
  const current=await make(),op=intent(current.share),c=ct();
  if(mode==='malformed')badResult=true;
  if(mode==='revoked-owner')revokeOnCTE=true;
  if(mode==='lost-ack')loseCommit=true;
  await assert.rejects(apply(op),e=>isUnconfirmedMutation(e)||mode==='lost-ack');
  assert.equal(ct(),c+1);
  authorized=true;
  if(mode==='lost-ack'){
   const proof=await apply(op);assert.equal(proof.revoked,current.share.id);assert.equal(ct(),c+1);
  }else {assert.equal(await encrypted(op.operationId),undefined);assert.notEqual((await inspect(current.share.id)).slot,null);}
  await r.tick(true);
 }
 assert.equal((await get(unrelated.url)).status,200);
 // Shared cap is checked under the guard before dispatch; no receipt
 // deletion or expansion; old exact historical receipt remains readable.
 const ordinaryOnly=createNativeShareRevokeReceipts({router:r,key:'invalid',now,allowOrdinaryOnly:true});
 assert(ordinaryOnly);assert.equal(ordinaryOnly.available(),false);assert.equal(ordinaryOnly.ordinaryUnavailableAvailable(),true);
 const keylessTarget=await make(),keylessIntent=intent(keylessTarget.share),keylessBefore=await guard();
 await assert.rejects(adapter.ordinaryUnavailable(room,keylessIntent,{verifyOwner:owner}));
 await assert.rejects(ordinaryOnly.apply(room,keylessIntent,{verifyOwner:owner}));
 const keylessProof=await ordinaryOnly.ordinaryUnavailable(room,keylessIntent,{verifyOwner:owner});
 assert.equal(keylessProof.ordinaryRevocation.nativeReceipt,false);assert.equal(await encrypted(keylessIntent.operationId),undefined);
 assert.equal(BigInt((await guard()).revision),BigInt(keylessBefore.revision)+1n);
 assert.equal((await get(keylessTarget.url)).status,404);
 const priorOrdinaryWrites=ordinaryWrites();
 const capacityTarget=await make(),capIntent=intent(capacityTarget.share);
 const rows=(await native.query("SELECT count(*)::text AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows;
 const remaining=LIMIT-Number(rows[0].n);assert(remaining>0);
 await r.query("INSERT INTO ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:synthetic-capacity-'||i,'{}'::jsonb FROM generate_series(1,$1::int) i",[remaining]);
 const capGuard=await guard(),capCalls=ct();
 await assert.rejects(apply(capIntent),e=>e.code==='NATIVE_SHARE_REVOKE_RECEIPT_CAPACITY'&&!isUnconfirmedMutation(e));
 assert.deepEqual(await guard(),capGuard);assert.equal(ct(),capCalls);assert.notEqual((await inspect(capIntent.shareId)).slot,null);
 assert.equal(await encrypted(capIntent.operationId),undefined);
 assert.deepEqual(await apply(req),first);assert.equal(ct(),capCalls);
 // Explicit ordinary operation independently rechecks the same full cap,
 // exact current generation, receipt absence, and owner in the same guard.
 assert.equal((await ordinary({...capIntent,configVersion:'d'.repeat(32)})).outcome,'not_admitted_stale');
 await assert.rejects(ordinary(capIntent,foreign));await assert.rejects(ordinary(req));assert.equal(ordinaryWrites(),priorOrdinaryWrites);
 const ordinaryBefore=await guard(),revoked=await ordinary(capIntent);
 assert.equal(revoked.revoked,capIntent.shareId);assert.equal(revoked.ordinaryRevocation.currentTombstoneVerified,true);
 assert.equal(revoked.ordinaryRevocation.nativeReceipt,false);assert.equal(revoked.ordinaryRevocation.durableJournalAck,false);
 assert.equal(BigInt((await guard()).revision),BigInt(ordinaryBefore.revision)+1n);
 assert.equal(await encrypted(capIntent.operationId),undefined);assert.equal((await get(capacityTarget.url)).status,404);
 const verifiedBefore=await guard();assert.deepEqual(await verifyOrdinary(capIntent),revoked);assert.deepEqual(await guard(),verifiedBefore);
 assert.equal((await ordinary(capIntent)).outcome,'current_revoked');assert.equal(ordinaryWrites(),priorOrdinaryWrites+1,'verify-only route cannot perform a new mutation');
 // Lost ordinary COMMIT can be resolved only by current tombstone proof,
 // not another mutation nor a native receipt claim.
 const lostTarget=await make(),lostOp=intent(lostTarget.share),lostCount=ordinaryWrites();loseCommit=true;
 await assert.rejects(ordinary(lostOp),e=>isUnconfirmedMutation(e));
 assert.equal(ordinaryWrites(),lostCount+1);at+=60000;await r.tick(true);assert.equal(r.uncertain(),false);
 const lostProof=await verifyOrdinary(lostOp);assert.equal(lostProof.revoked,lostOp.shareId);
 assert.equal(lostProof.ordinaryRevocation.nativeReceipt,false);assert.equal(ordinaryWrites(),lostCount+1);
 assert.equal(await encrypted(lostOp.operationId),undefined);
});


test('actual owner websocket native revoke branch never dispatches a legacy fallback',async()=>{
 const source=fs.readFileSync(require.resolve('./server'),'utf8'),from=source.indexOf("if((msg.type==='cmd'&&msg.cmd==='ai_share')"),to=source.indexOf("if(msg.type==='ai_share_sync')",from);
 assert(from>0&&to>from);
 const run=new Function('deps','return async()=>{const {msg,role,room,ws,raw,calendarOwner,overLimit,send,token,databaseReady,databaseRouter,aiShares,nativeShareRevokeReceipts,roomKey,require,isUnconfirmedMutation,process}=deps;'+source.slice(from,to)+'}');
 const ws={joined:true,readyState:1},native={readyState:1},roomState={phones:new Set([ws]),native};
 const op=intent({id:'a'.repeat(32),configVersion:'b'.repeat(32),linkVersion:'c'.repeat(24)}),v={request:'request',action:'revoke_native',id:op.shareId,consent:true,nativeReceiptIntent:op};
 let calls=[],sent=[],failure=null,ownerAllowed=true;
 const dependency={
  role:'phone',room:roomState,ws,raw:'bounded',calendarOwner:()=>ownerAllowed,overLimit:()=>false,send:(target,message)=>{sent.push([target,message]);},
  token:'synthetic-owner',databaseReady:true,databaseRouter:Object.freeze({}),roomKey:()=>room,require,isUnconfirmedMutation,process:{env:{YTMR_NATIVE_SHARE_REVOKE_RECEIPTS:'1'}},
  nativeShareRevokeReceipts:{available:()=>true},aiShares:{manage:async(scope,frame,ctx)=>{calls.push(frame.action);assert.equal(scope,room);assert.equal(await ctx.verifyOwner(),true);if(failure)throw failure;
    return frame.action==='list'?{shares:[]}:{revoked:op.shareId,nativeReceipt:{verified:true}};}}
 };
 async function invoke(value){calls=[];sent=[];await run({...dependency,msg:{type:'cmd',cmd:'ai_share',value}})();return sent.map(x=>x[1]);}
 assert.equal((await invoke(v))[0].revoked,op.shareId);assert.deepEqual(calls,['revoke_native']);assert.equal(sent[1][1].revoked,op.shareId);
 ownerAllowed=false;assert.match((await invoke(v))[0].error,/owner connection/);assert.deepEqual(calls,[]);ownerAllowed=true;
 assert.match((await invoke({...v,action:'revoke'}))[0].error,/Invalid native/);assert.deepEqual(calls,[]);
 failure=Error('transport uncertain');assert.equal((await invoke(v))[0].outcome,'pending_confirmation');assert.deepEqual(calls,['revoke_native']);
 failure=Object.assign(Error('full'),{code:'NATIVE_SHARE_REVOKE_RECEIPT_CAPACITY'});const full=(await invoke(v))[0];
 assert.equal(full.outcome,'not_admitted_capacity');assert.equal(full.nativeReceiptFull.operationId,op.operationId);
 assert.equal(full.nativeReceiptFull.mutationDispatched,false);assert.deepEqual(calls,['revoke_native']);
 assert.equal((await invoke({...v,action:'revoke_ordinary_after_capacity'}))[0].outcome,'pending_confirmation');
 assert.deepEqual(calls,['revoke_ordinary_after_capacity']);
 failure=null;assert.deepEqual((await invoke({request:'list',action:'list'}))[0].nativeShareRevokeReceipt,{version:1,mode:'native_only',scope:room});
 dependency.nativeShareRevokeReceipts.available=()=>false;assert.deepEqual((await invoke({request:'list',action:'list'}))[0].nativeShareRevokeReceipt,{version:1,mode:'unavailable',scope:room});
 dependency.nativeShareRevokeReceipts.ordinaryUnavailableAvailable=()=>true;assert.equal((await invoke({request:'list',action:'list'}))[0].nativeShareRevokeReceipt.mode,'ordinary_only');
 dependency.process.env.YTMR_NATIVE_SHARE_REVOKE_RECEIPTS='0';assert.equal((await invoke({request:'list',action:'list'}))[0].nativeShareRevokeReceipt,undefined);
 // Exercise the real cutover branch in this same extracted production handler.
 // A verified independent result must not fabricate an old-phone receipt or
 // dispatch a Companion revocation. All legacy fallback commands stay closed.
 let independentCalls=[],independentFailure=false,revokeOwner=true;
 dependency.databaseRouter={independentCold:{revokeOwnerShare:async input=>{
   assert.deepEqual(Object.keys(input).sort(),['intent','request','roomScope','stillOwner','ws']);
   assert.equal(input.ws,ws);assert.equal(input.roomScope,room);assert.equal(input.request,v.request);
   assert.deepEqual(input.intent,op);assert.equal(input.stillOwner(),true);
   independentCalls.push(input.intent.operationId);
   if(!revokeOwner){ownerAllowed=false;assert.equal(input.stillOwner(),false);}
   if(independentFailure)throw Error('uncertain independent transport');
   return {status:'verified',revoked:op.shareId,operationId:op.operationId,applicationAck:false};
 }}};
 const pending={type:'ai_share',request:v.request,outcome:'pending_confirmation',error:'Independent revocation receipt is unavailable or unconfirmed. Verify the same request.'};
 assert.deepEqual(await invoke(v),[pending]);assert.deepEqual(calls,[]);assert.deepEqual(independentCalls,[op.operationId]);assert.equal(sent[0][0],ws);
 independentFailure=true;assert.deepEqual(await invoke(v),[pending]);assert.deepEqual(calls,[]);assert.deepEqual(independentCalls,[op.operationId,op.operationId]);
 for(const action of ['revoke_ordinary_after_capacity','revoke_ordinary_unavailable','verify_ordinary_revocation']){
   assert.deepEqual(await invoke({...v,action}),[pending]);assert.deepEqual(calls,[]);
 }
 for(const malformed of [{...v,consent:false},{...v,id:'d'.repeat(32)},{...v,nativeReceiptIntent:{...op,operationId:'bad'}},{...v,extra:true}]){
   assert.deepEqual(await invoke(malformed),[pending]);assert.deepEqual(calls,[]);
 }
 assert.equal(independentCalls.length,2);
 ownerAllowed=false;assert.match((await invoke(v))[0].error,/owner connection/);assert.deepEqual(calls,[]);assert.equal(independentCalls.length,2);ownerAllowed=true;
 dependency.databaseReady=false;assert.deepEqual(await invoke(v),[]);assert.deepEqual(calls,[]);assert.equal(independentCalls.length,2);dependency.databaseReady=true;
 independentFailure=false;revokeOwner=false;assert.deepEqual(await invoke(v),[]);assert.deepEqual(calls,[]);assert.equal(independentCalls.length,3);ownerAllowed=true;
 dependency.databaseRouter={independentCold:{}};assert.deepEqual(await invoke(v),[pending]);assert.deepEqual(calls,[]);assert.equal(independentCalls.length,3);

});

test('actual phone native revoke intent survives reload and malformed replies without fallback',async()=>{
 const source=fs.readFileSync(require.resolve('./phone/js/ai-documents.js'),'utf8');
 const from=source.indexOf("const aiNativeMessage="),to=source.indexOf('function aiDocsRequest(action',from);assert(from>0&&to>from);
 const storage=new Map(),calls=[],messages=[],removed=[];
 let token='private-owner',lockAllowed=true,lockBusy=false,allowed=true,identity='session-a';
 const scopeOf=x=>crypto.createHash('sha256').update('ytmr-calendar-v1\0'+x).digest('hex');
 function make(){
  const context=vm.createContext({
   aiDocPending:null,aiDocAuth:null,aiDocNativePending:[],aiDocNativeAdmission:null,aiDocNativeListAt:0,aiDocLinks:[],
   aiDocsAllowed:()=>allowed,getToken:()=>token,getCode:()=> 'private-code',commandIdentity:()=>identity,
   cloudWarningScope:async x=>scopeOf(x),crypto:{randomUUID:()=>crypto.randomUUID()},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
   navigator:{locks:{request:async(_name,_options,callback)=>{if(!lockAllowed||lockBusy)return callback(null);lockBusy=true;try{return await callback({held:true});}finally{lockBusy=false;}}}},
   aiDocsStatus:x=>messages.push(x),aiDocsDrawLinks:()=>{},aiDocsApplyRevocation:(_i,id)=>removed.push(id),
   aiDocsRequest:(action,params,nativeContext)=>{calls.push({action,params,nativeContext});return true;}
  });
  vm.runInContext(source.slice(from,to),context);return context;
 }
 const share={id:'a'.repeat(32),configVersion:'b'.repeat(32),linkVersion:'c'.repeat(24)},grant={version:1,mode:'native_only',scope:scopeOf(token)};
 const c=make();c.aiDocNativeAdmission=grant;await c.requestNativeShareRevoke(share);
 assert.equal(calls.at(-1).action,'revoke_native');const initial=calls.at(-1),op=initial.params.nativeReceiptIntent;
 assert(!JSON.stringify([...storage]).includes(token));assert.equal(storage.size,2);
 const reloaded=make();await reloaded.requestNativeShareRevoke();assert.equal(JSON.stringify(calls.at(-1).params),JSON.stringify(initial.params));
 // Unrelated security revocation does not overwrite or block the original
 // unresolved record, even in another tab. All same-target stale intents
 // continue to bind the original generation.
 const otherTab=make();otherTab.aiDocNativeAdmission=grant;
 const parallel={id:'d'.repeat(32),configVersion:'c'.repeat(32),linkVersion:'b'.repeat(24)};
 await otherTab.requestNativeShareRevoke(parallel);const parallelCall=calls.at(-1),parallelOp=parallelCall.params.nativeReceiptIntent;
 assert.equal(parallelCall.action,'revoke_native');assert.notEqual(parallelOp.operationId,op.operationId);
 const n=calls.length;await reloaded.requestNativeShareRevoke({...share,linkVersion:'d'.repeat(24)});assert.equal(calls.length,n);
 await reloaded.requestNativeShareRevoke(null,share.id);assert.equal(calls.at(-1).params.nativeReceiptIntent.operationId,op.operationId);
 const receipt={version:1,kind:'legacy-native-only-ai-share-revoke',operationId:op.operationId,shareId:op.shareId,
  configVersion:op.configVersion,linkVersion:op.linkVersion,receiptDigest:'f'.repeat(64),verified:true,independentAcceptance:false,durableJournalAck:false};
 const p={identity,nativeContext:calls.at(-1).nativeContext};
 await reloaded.aiDocsConfirmNativeRevoke(p,{revoked:share.id,nativeReceipt:{...receipt,independentAcceptance:true}});assert.equal(removed.length,0);
 await reloaded.requestNativeShareRevoke(null,share.id);assert.equal(calls.at(-1).params.nativeReceiptIntent.operationId,op.operationId);
 await reloaded.aiDocsConfirmNativeRevoke({identity,nativeContext:calls.at(-1).nativeContext},{revoked:share.id,nativeReceipt:receipt});
 assert.deepEqual(removed,[share.id]);assert.equal(calls.at(-1).action,'list');
 // Confirm the independently stored other pending intent; its exact
 // context survived the first confirmation's document update.
 const parallelReceipt={...receipt,operationId:parallelOp.operationId,shareId:parallelOp.shareId,configVersion:parallelOp.configVersion,linkVersion:parallelOp.linkVersion};
 await otherTab.aiDocsConfirmNativeRevoke({identity,nativeContext:parallelCall.nativeContext},{revoked:parallel.id,nativeReceipt:parallelReceipt});
 assert.deepEqual(removed,[share.id,parallel.id]);
 const second={id:'e'.repeat(32),configVersion:'a'.repeat(32),linkVersion:'b'.repeat(24)},newTab=make();newTab.aiDocNativeAdmission=grant;
 await newTab.requestNativeShareRevoke(second);const next=calls.at(-1),op2=next.params.nativeReceiptIntent;
 assert.notEqual(op2.operationId,op.operationId);
 const capacityReply={outcome:'not_admitted_capacity',nativeReceiptFull:{version:1,scope:grant.scope,operationId:op2.operationId,shareId:op2.shareId,
  configVersion:op2.configVersion,linkVersion:op2.linkVersion,limit:512,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false}};
 await newTab.aiDocsConfirmNativeRevoke({identity,nativeContext:next.nativeContext},capacityReply);
 const cap=make();
 const noFallback=calls.length;await cap.requestOrdinaryShareRevokeAfterCapacity(false);await cap.requestOrdinaryShareRevokeAfterCapacity(true);assert.equal(calls.length,noFallback,'fresh visible target required');
 cap.aiDocNativeListAt=Date.now();cap.aiDocLinks=[{...second,linkVersion:'d'.repeat(24)}];
 await cap.requestOrdinaryShareRevokeAfterCapacity(true);assert.equal(calls.length,noFallback,'stale target generation never dispatches ordinary revoke');
 cap.aiDocLinks=[second];await cap.requestOrdinaryShareRevokeAfterCapacity(true);
 assert.equal(calls.at(-1).action,'revoke_ordinary_after_capacity');assert.equal(calls.at(-1).params.nativeReceiptIntent.operationId,op2.operationId);
 const ordinaryContext=calls.at(-1).nativeContext;
 await cap.aiDocsConfirmNativeRevoke({identity,nativeContext:ordinaryContext},{error:'unknown'});
 const ordinaryReload=make();await ordinaryReload.requestNativeShareRevoke();assert.equal(calls.at(-1).action,'verify_ordinary_revocation');
 const count=calls.length;await ordinaryReload.requestOrdinaryShareRevokeAfterCapacity(true);assert.equal(calls.length,count,'ambiguous ordinary revoke cannot dispatch another mutation');
 lockAllowed=false;await ordinaryReload.requestNativeShareRevoke();assert.equal(calls.length,count);lockAllowed=true;
 const replyProof={version:1,kind:'legacy-ordinary-current-tombstone',operationId:op2.operationId,shareId:op2.shareId,configVersion:op2.configVersion,
   linkVersion:op2.linkVersion,currentTombstoneVerified:true,nativeReceipt:false,independentAcceptance:false,durableJournalAck:false};
 await ordinaryReload.aiDocsConfirmNativeRevoke({identity,nativeContext:calls.at(-1).nativeContext},{revoked:op2.shareId,ordinaryRevocation:replyProof});
 assert.deepEqual(removed,[share.id,parallel.id,second.id]);assert.equal(calls.at(-1).action,'list');
 const staleShare={id:'f'.repeat(32),configVersion:'a'.repeat(32),linkVersion:'c'.repeat(24)},staleTab=make();staleTab.aiDocNativeAdmission=grant;
 await staleTab.requestNativeShareRevoke(staleShare);const oldCall=calls.at(-1),oldOp=oldCall.params.nativeReceiptIntent;
 const changed={...staleShare,linkVersion:'b'.repeat(24)},state={version:1,scope:grant.scope,...oldOp,currentState:'active',currentConfigVersion:changed.configVersion,currentLinkVersion:changed.linkVersion,receiptAbsent:true,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 await staleTab.aiDocsConfirmNativeRevoke({identity,nativeContext:oldCall.nativeContext},{outcome:'not_admitted_stale',nativeRevocationState:{...state,receiptAbsent:false}});
 const stopped=calls.length;await staleTab.requestNativeShareRevoke(changed);assert.equal(calls.length,stopped);
 await staleTab.aiDocsConfirmNativeRevoke({identity,nativeContext:oldCall.nativeContext},{outcome:'not_admitted_stale',nativeRevocationState:state});assert.equal(calls.at(-1).action,'list');
 await staleTab.requestNativeShareRevoke(changed);assert.equal(calls.at(-1).action,'revoke_native');assert.notEqual(calls.at(-1).params.nativeReceiptIntent.operationId,oldOp.operationId);
 const ordinaryOnlyShare={id:'9'.repeat(32),configVersion:'b'.repeat(32),linkVersion:'a'.repeat(24)},keylessTab=make();
 keylessTab.aiDocNativeAdmission={...grant,mode:'ordinary_only'};keylessTab.aiDocNativeListAt=Date.now();keylessTab.aiDocLinks=[ordinaryOnlyShare];
 const beforeKeyless=calls.length;await keylessTab.requestNativeShareRevoke(ordinaryOnlyShare);assert.equal(calls.length,beforeKeyless);
 await keylessTab.requestNativeShareRevoke(ordinaryOnlyShare,null,true);assert.equal(calls.at(-1).action,'revoke_ordinary_unavailable');
 const oldKeylessOp=calls.at(-1).params.nativeReceiptIntent;await keylessTab.requestNativeShareRevoke(null,ordinaryOnlyShare.id);
 assert.equal(calls.at(-1).action,'verify_ordinary_revocation');assert.equal(calls.at(-1).params.nativeReceiptIntent.operationId,oldKeylessOp.operationId);
 const noEffect={version:1,scope:grant.scope,...oldKeylessOp,currentState:'active',currentConfigVersion:oldKeylessOp.configVersion,currentLinkVersion:oldKeylessOp.linkVersion,receiptAbsent:true,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 await keylessTab.aiDocsConfirmNativeRevoke({identity,nativeContext:calls.at(-1).nativeContext},{outcome:'ordinary_no_effect',nativeRevocationState:noEffect});
 assert.equal(calls.at(-1).action,'list');
 await keylessTab.requestNativeShareRevoke(ordinaryOnlyShare,null,true);
 assert.equal(calls.at(-1).action,'revoke_ordinary_unavailable');assert.notEqual(calls.at(-1).params.nativeReceiptIntent.operationId,oldKeylessOp.operationId);
 token='old-relay-owner';identity='session-old';const old=make();await old.requestNativeShareRevoke(share);
 assert.equal(calls.at(-1).action,'revoke');assert.equal(calls.at(-1).params.id,share.id);
 const broken=make();broken.localStorage.getItem=()=>{throw Object.assign(Error(),{name:'SecurityError'});};
 const disabledCalls=calls.length;await broken.requestNativeShareRevoke(share);assert.equal(calls.length,disabledCalls);broken.aiDocNativeAdmission={version:1,scope:scopeOf(token),mode:'unavailable'};
 await broken.requestNativeShareRevoke(share);assert.equal(calls.length,disabledCalls);
 broken.aiDocNativeAdmission=null;broken.aiDocNativePending=[{shareId:share.id}];await broken.requestNativeShareRevoke(share);assert.equal(calls.length,disabledCalls);
});
