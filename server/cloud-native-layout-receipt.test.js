'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget,storage}=require('./cloud-storage');
const {roomKey}=require('./calendar-neon'),{canonicalJson}=require('./cloud-portable');
const {createNativeLayoutReceipts,keyName,LIMIT}=require('./cloud-native-layout-receipt');
const {createNativeAlertReceipts}=require('./cloud-native-alert-receipt');
const {createPhoneLayoutStore}=require('./phone-layout'),{createManager}=require('./cloud-manager');
const token='layout-owner-a',other='layout-owner-b',third='layout-owner-c',badToken='layout-bad';
const scope=roomKey(token),otherScope=roomKey(other),thirdScope=roomKey(third),badScope=roomKey(badToken);
let at=1710000000000;const now=()=>at,person=()=>true;
const layout={landing:'playing',density:'normal',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:id==='music'})),actions:['toggle','next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const changed={...layout,density:'compact'};
const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
const source=fs.readFileSync(require.resolve('./server'),'utf8');
const a=source.indexOf("if(msg.cmd==='phone_layout_native'){"),b=source.indexOf("if(msg.cmd==='phone_layout'){",a);
assert(a>0&&b>a);
const invokeRoute=new Function('deps',`let lastNativeLayout=0,preparedNativeLayout=false,phoneLayoutBusy=false;return async(msg)=>{const {calendarOwner,ws,room,databaseReady,send,require,phoneLayout,nativeLayoutReceipts,roomKey,token,isUnconfirmedMutation}=deps; ${source.slice(a,b)} }`);

test('real legacy layout create/update receipts share exact owner fence, UUID, lease, cap, rollback and lost ACK',async t=>{
 const db={},engines={},sqls=[];let tx=0,loseCommit=false,failCTE=false,revokeOnCTE=false,authorized=true;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){tx++;return {release(){},async query(sql,p){
   if(typeof sql==='object')return pg.query(sql.text,sql.values);
   sqls.push([name,sql]);if(sql.startsWith('BEGIN;'))return pg.exec(sql);
   const result=await pg.query(sql,p);
   if(sql==='COMMIT'&&loseCommit){loseCommit=false;throw Error('commit response lost');}
   if(sql.startsWith('WITH changed AS (')&&failCTE){failCTE=false;throw Error('native transport interrupted before commit');}
   if(sql.startsWith('WITH changed AS (')&&revokeOnCTE){revokeOnCTE=false;authorized=false;}
   return result;
  }};}},()=>{});
  await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 const initial=await db.Supabase.transaction(async q=>{
  await q("INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until) VALUES($1,$2::jsonb,10,clock_timestamp()-interval '1 second'),($3,$2::jsonb,11,clock_timestamp()-interval '1 second'),($4,'{}'::jsonb,12,NULL)",[otherScope,JSON.stringify(layout),thirdScope,badScope]);
  const cp=await db.Neon.transaction(target=>copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:at-1000,tables:18,history:[]};
 });
 const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());
 witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 let loads=0,writes=0,primary=true;
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{
  const {sql,params}=JSON.parse(req.body);if(sql.startsWith('SELECT'))loads++;else writes++;
  return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:primary?{served_by_primary:true}:{}}]})};
 });
 const stores={neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)};
 const r=router({db,witness,stores,now,log:()=>{}});
 const nativeLayoutReceipts=createNativeLayoutReceipts({router:r,key:'ab'.repeat(32),now});
 assert(nativeLayoutReceipts);assert.equal(createNativeLayoutReceipts({router:{writeNativeLayoutReceipt:()=>{}},key:'ab'.repeat(32)}),null);
 const old=createPhoneLayoutStore(r.query,{leases:true,operations:r.named()});
 const manager=createManager({databaseRouter:r,primary:old,nativeLayoutReceipts,query:r.query,stores:storage({}),env:{},now,optionalActivity:()=>false});
 const phoneLayout=manager.layout;
 const ws={joined:true,readyState:1},room={phones:new Set([ws])};
 const call=(useToken=token,extra={})=>invokeRoute({calendarOwner:()=>authorized,ws,room,databaseReady:true,send:(_ws,v)=>v,require,phoneLayout,nativeLayoutReceipts,roomKey,token:useToken,isUnconfirmedMutation,...extra});
 // Production route sends through its ordinary send callback, capture it.
 async function route(action,useToken=token,intent,extra={}){
  let sent;const fn=call(useToken,{send:(_ws,v)=>{sent=v;},...extra});
  await fn({cmd:'phone_layout_native',value:{request:'req',action,...(intent?{intent}:{})}});return sent;
 }
 const native=engines.Supabase,guard=async()=> (await native.query('SELECT epoch::text,revision::text,phase FROM ytmr_live.ytmr_writer_guard')).rows[0];
 const receipt=async id=>(await native.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[keyName(id)])).rows[0]?.data;
 const row=async key=>(await native.query('SELECT layout::text AS layout,updated::text,lease_until::text FROM ytmr_live.ytmr_phone_layout_v1 WHERE room=$1',[key])).rows[0];
 const ct=()=>sqls.filter(([,sql])=>sql.startsWith('WITH changed AS (')).length;
 const op=(base,value)=>({version:1,operationId:crypto.randomUUID(),at:at-1,expectedVersion:base.expectedVersion,expectedDigest:base.expectedDigest,expectedLease:base.expectedLease,layout:value});
 const prepare=async (useToken=token)=>{const result=await route('prepare',useToken);assert(result?.nativeLayoutBase,result?.error);return result.nativeLayoutBase;};
 await r.init();sqls.length=0;
 const g=await guard(),w=writes,l=loads;
 primary=false;assert.equal((await route('prepare')).outcome,'pending_confirmation');assert.equal(writes,w);assert.equal(loads,l+1);assert.deepEqual(await guard(),g);
 primary=true;const base=await prepare();assert.equal(base.expectedVersion,null);assert.equal(base.expectedDigest,null);assert.equal(base.expectedLease,null);assert.equal(writes,w);assert.deepEqual(await guard(),g);
 const first=op(base,layout);
 const deniedTx=tx;assert.equal(await route('save',token,first,{calendarOwner:()=>false}),undefined);assert.equal(tx,deniedTx);
 const create=await route('save',token,first);assert(create?.nativeReceipt,create?.error);assert.equal(create.nativeReceipt.verified,true);assert.equal(create.nativeReceipt.independentAcceptance,false);assert.equal(create.nativeReceipt.durableJournalAck,false);
 const createdRow=await row(scope);assert.deepEqual(JSON.parse(createdRow.layout),layout);assert(createdRow.lease_until);assert.equal(createdRow.updated,create.nativeReceipt.appliedVersion);
 assert.equal(ct(),1);assert.equal((await guard()).revision,String(BigInt(g.revision)+2n));
 const cipher=await receipt(first.operationId);assert(cipher&&!cipher.includes(scope)&&!cipher.includes('phone-layout'));
 const duplicate=await route('save',token,first);assert.equal(duplicate.nativeReceipt.receiptDigest,create.nativeReceipt.receiptDigest);assert.equal(ct(),1);
 assert.equal((await route('save',token,{...first,layout:changed})).outcome,'pending_confirmation');
 assert.equal((await route('save',other,first)).outcome,'pending_confirmation');assert.equal(ct(),1);
 // Common physical UUID rejects another operation kind even on rollback.
 const alert=createNativeAlertReceipts({router:r,key:'ab'.repeat(32),now});
 await assert.rejects(alert.apply(scope,{version:1,operationId:first.operationId,readAt:at-1},{verifyOwner:person}));assert.equal(ct(),1);
 // Exact active lease never mutates. After the lease naturally expires, the
 // same UUID and same timestamp/digest/lease may be explicitly verified.
 const busyBase=await prepare();assert.equal(busyBase.leaseReady,false);
 const update=op(busyBase,changed),beforeBusy=await guard(),busyWrites=writes;
 assert.equal((await route('save',token,update)).outcome,'not_admitted_lease_busy');assert.equal(ct(),1);assert.equal(writes,busyWrites);assert.deepEqual(await guard(),beforeBusy);assert.equal(await receipt(update.operationId),undefined);
 await new Promise(resolve=>setTimeout(resolve,6100));at+=6100;
 const updated=await route('save',token,update);assert(updated.nativeReceipt,updated.error);assert.equal(ct(),2);assert.deepEqual(JSON.parse((await row(scope)).layout),changed);
 // Old ordinary lease acquisition changes only lease. Old native prepared
 // version/content are insufficient; exact lease predecessor blocks it.
 const staleBase=await prepare(other),staleOp=op(staleBase,changed);
 await phoneLayout.load(otherScope);const staleGuard=await guard(),staleWrites=writes;
 assert.equal((await route('save',other,staleOp)).outcome,'not_admitted_stale_predecessor');assert.equal(ct(),2);assert.equal(writes,staleWrites);assert.deepEqual(await guard(),staleGuard);
 // Native lost commit ACK recovered by exact ID without repeating.
 const thirdBase=await prepare(third),thirdOp=op(thirdBase,changed);loseCommit=true;
 assert.equal((await route('save',third,thirdOp)).outcome,'pending_confirmation');assert(await receipt(thirdOp.operationId));
 const lostG=await guard(),lostCT=ct();const recovered=await route('save',third,thirdOp);assert(recovered.nativeReceipt,recovered.error);assert.equal(ct(),lostCT);assert.deepEqual(await guard(),lostG);
 // Old load/lease refresh does not invalidate historical verified receipt.
 await phoneLayout.load(thirdScope);const historic=await route('save',third,thirdOp);assert.equal(historic.nativeReceipt.receiptDigest,recovered.nativeReceipt.receiptDigest);assert.equal(ct(),lostCT);
 // Bad layout row cannot become a native base or mutate.
 const badGuard=await guard();assert.equal((await route('prepare',badToken)).outcome,'pending_confirmation');assert.deepEqual(await guard(),badGuard);
 // Failed/revoked native CTE rolls both effects back while current guard
 // remains unchanged. Lost outcome cannot admit new write until repaired.
 const failToken='layout-fail',failureBase=await prepare(failToken),failed=op(failureBase,layout),beforeFailure=await guard();failCTE=true;
 assert.equal((await route('save',failToken,failed)).outcome,'pending_confirmation');assert.equal(await row(roomKey(failToken)),undefined);assert.equal(await receipt(failed.operationId),undefined);assert.deepEqual(await guard(),beforeFailure);
 const afterFailCT=ct();assert.equal((await route('save',failToken,failed)).outcome,'pending_confirmation');assert.equal(ct(),afterFailCT);
 await r.query('SELECT 1');
 const revokedToken='layout-revoke',revokedBase=await prepare(revokedToken),revoked=op(revokedBase,layout),beforeRevoke=await guard();revokeOnCTE=true;
 // Owner revocation before response must not send private result.
 assert.equal(await route('save',revokedToken,revoked),undefined);assert.equal(await row(roomKey(revokedToken)),undefined);assert.equal(await receipt(revoked.operationId),undefined);assert.deepEqual(await guard(),beforeRevoke);
 authorized=true;await r.query('SELECT 1');
 // The existing 18-table checkpoint preserves exact encrypted receipt and
 // layout, including lease, without adding a table or a new provider.
 at+=61000;await r.tick(true);assert.equal(r.status().replication.ready,true);
 const copyReceipt=(await engines.Neon.query('SELECT data::text AS data FROM public.ytmr_private_config_v1 WHERE name=$1',[keyName(first.operationId)])).rows[0].data;
 assert.equal(canonicalJson(copyReceipt),canonicalJson(cipher));
 const {snapshot,codec}=require('./cloud-manager'),{recover}=require('./cloud-recovery');
 const bytes=await r.standbySnapshot(snapshot)||await snapshot(r.query),archiveCrypt=codec('fictional-backup'),slot='snapshot-1.gz.enc';
 const archive=JSON.parse((await recover(archiveCrypt,slot,archiveCrypt.seal(bytes,slot))).toString());
 assert.equal(Object.keys(archive).length,18);assert(archive.ytmr_private_config_v1.some(x=>x.name===keyName(first.operationId)&&canonicalJson(JSON.stringify(x.data))===canonicalJson(cipher)));
 // Fill exact shared global cap without deletion. Existing receipts remain
 // recoverable, new create is definitively unadmitted before native write.
 const n=(await native.query("SELECT count(*)::int AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows[0].n;
 await r.query("INSERT INTO ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:fixture-'||i,'{}'::jsonb FROM generate_series(1,$1::int) i",[LIMIT-n]);
 const capToken='layout-cap',capBase=await prepare(capToken),cap=op(capBase,layout),capGuard=await guard(),capWrites=writes,capCT=ct();
 const full=await route('save',capToken,cap);assert.equal(full.outcome,'not_admitted_capacity');assert.equal(full.nativeNotAdmitted.mutationDispatched,false);assert.equal(await receipt(cap.operationId),undefined);assert.equal(await row(roomKey(capToken)),undefined);assert.equal(ct(),capCT);assert.equal(writes,capWrites);assert.deepEqual(await guard(),capGuard);
 assert((await route('save',token,first)).nativeReceipt.verified);
 // A fresh explicitly unjournaled conditional save uses the unchanged
 // real legacy manager/store path and exact version. A competing save
 // between fresh prepare and dispatch must not be overwritten.
 const freshCap=await prepare(capToken);assert.equal(freshCap.expectedVersion,null);
 const newer=await phoneLayout.save(roomKey(capToken),changed,null);assert(Number.isSafeInteger(newer.updated));
 const noOverwrite=await phoneLayout.save(roomKey(capToken),layout,freshCap.expectedVersion);
 assert.equal(noOverwrite.outcome,'conflict');assert.deepEqual(JSON.parse((await row(roomKey(capToken))).layout),changed);
 const currentCap=await prepare(capToken);assert.equal(currentCap.expectedVersion,String(newer.updated));
 const untracked=await phoneLayout.save(roomKey(capToken),layout,currentCap.expectedVersion);
 assert(Number.isSafeInteger(untracked.updated));assert(untracked.updated>newer.updated);assert.deepEqual(JSON.parse((await row(roomKey(capToken))).layout),layout);
 assert.equal((await native.query("SELECT count(*)::int AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows[0].n,LIMIT);
});

test('actual owner phone layout native button retains exact payload/UUID across reload, validates proof and blocks ordinary downgrade',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/dashboard.js'),'utf8');
 const start=js.indexOf('const DASH_CARDS='),end=js.indexOf('let dashboardPrefs;'),a=js.indexOf('const DASH_NATIVE_EVER='),b=js.indexOf("$('dashCloudSave').onclick",a);
 assert(start>=0&&end>start&&a>0&&b>a);assert.match(js,/dashboardNativeGuardLegacy\(action,\(\)=>dashboardCloudRequestLegacy\(action\)\)/);
 const disk=new Map(),frames=[],statuses=[],held=new Set();let token='phone-layout-owner',code='owner-code',sock={serverOffset:0},next=0,ordinary=0,locks=true,storageError=false;
 const make=()=>{
  const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);};
  return new Function('deps',`const {getToken,getCode,crypto,TextEncoder,localStorage,navigator,rawCmd,reqId,confirm,\$,statuses}=deps;let ws=deps.sock,dashboardCloudJob=null,dashboardCloudTimer=null,dashboardCloudBase=null,dashboardCloudConflict=null,dashboardPrefs;const dashboardOwner=()=>!!getToken()&&!!getCode(),dashboardReady=()=>true,dashRecoveryText=(en,_he)=>en,dashboardCloudObserved=()=>dashboardCloudBase,dashboardCloudUI=()=>{},dashboardCloudStatus=v=>statuses.push(v),dashboardCloudReset=()=>{dashboardCloudJob=null;},setTimeout=()=>1,clearTimeout=()=>{};${js.slice(start,end)} dashboardPrefs=dashboardDefaults();${js.slice(a,b)} return {dashboardNativeLayoutRequest,dashboardNativeLayoutReceive,dashboardNativeGuardLegacy,dashboardNativeOrdinaryReply:m=>dashboardNativeOrdinaryReceive(dashboardCloudJob,m),setObserved:(version,observedAt)=>{dashboardCloudBase={version,observedAction:'load',observedAt};},layout:()=>dashboardPrefs};`)({
   getToken:()=>token,getCode:()=>code,crypto:crypto.webcrypto,TextEncoder,sock,localStorage:{getItem:k=>{if(storageError)throw Error();return disk.get(k)??null;},setItem:(k,v)=>disk.set(k,v)},
   navigator:locks?{locks:{request:async(name,opts,fn)=>{assert.equal(opts.ifAvailable,true);if(held.has(name))return fn(null);held.add(name);try{return await fn({name});}finally{held.delete(name);}}}}:{},
   rawCmd:(cmd,value)=>{frames.push({cmd,value});return true;},reqId:()=>String(++next),confirm:()=>true,$,statuses});
 };
 const run=make(),scope=roomKey(token);await run.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,1);
 await run.dashboardNativeLayoutRequest();const prep=frames.pop();assert.equal(prep.cmd,'phone_layout_native');assert.equal(prep.value.action,'prepare');
 const base={version:1,mode:'native_only',scope,expectedVersion:null,expectedDigest:null,expectedLease:null,leaseReady:true};
 await run.dashboardNativeLayoutReceive({request:prep.value.request,nativeLayoutBase:base});
 const saved=frames.pop(),intent=saved.value.intent;assert.equal(saved.value.action,'save');assert.equal(disk.size,3);assert(!JSON.stringify([...disk]).includes(token));assert(!JSON.stringify([...disk]).includes(code));
 const reload=make();reload.layout().density='compact';await reload.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,1);
 await reload.dashboardNativeLayoutRequest();const retry=frames.pop();assert.deepEqual(retry.value.intent,intent);
 const proof={...require('./cloud-native-layout-receipt').layoutIntentProof(intent),scope,kind:'legacy-native-only',operation:'phone-layout',appliedVersion:'1710000000000',receiptDigest:'ab'.repeat(32),verified:true,independentAcceptance:false,durableJournalAck:false};
 await reload.dashboardNativeLayoutReceive({request:retry.value.request,updated:1710000000000,nativeReceipt:{...proof,layoutDigest:'ff'.repeat(32)}});
 const nextReload=make();await nextReload.dashboardNativeLayoutRequest();const retry2=frames.pop();assert.deepEqual(retry2.value.intent,intent);
 await nextReload.dashboardNativeLayoutReceive({request:retry2.value.request,updated:1710000000000,nativeReceipt:proof});
 await nextReload.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,2);
 const fresh=make();await fresh.dashboardNativeLayoutRequest();const prep2=frames.pop();await fresh.dashboardNativeLayoutReceive({request:prep2.value.request,nativeLayoutBase:{...base,expectedVersion:'1710000000000',expectedDigest:proof.layoutDigest,expectedLease:null}});
 const sent2=frames.pop(),intent2=sent2.value.intent;assert.notEqual(intent2.operationId,intent.operationId);
 const nonadmitted={...require('./cloud-native-layout-receipt').layoutIntentProof(intent2),scope,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 await fresh.dashboardNativeLayoutReceive({request:sent2.value.request,outcome:'not_admitted_stale_predecessor',nativeNotAdmitted:nonadmitted,error:'Layout changed.'});
 // A definitive stale native reply permits a separately confirmed
 // *fresh* ordinary save. It must fetch a base, never replay the old UUID.
 await fresh.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,2);const freshPrep=frames.pop();assert.equal(freshPrep.value.action,'prepare');
 const current={...base,expectedVersion:'1710000009999',expectedDigest:'ef'.repeat(32),expectedLease:null};
 await fresh.dashboardNativeLayoutReceive({request:freshPrep.value.request,nativeLayoutBase:current});
 const fallback=frames.pop();assert.equal(fallback.cmd,'phone_layout');assert.equal(fallback.value.action,'save');assert.equal(fallback.value.expectedVersion,current.expectedVersion);assert(!Object.hasOwn(fallback.value,'intent'));
 await fresh.dashboardNativeOrdinaryReply({request:fallback.value.request,outcome:'pending_confirmation',error:'Unknown',expectedVersionSupported:true});
 const afterUnknown=make();await afterUnknown.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(frames.length,0);assert.equal(ordinary,2);
 await afterUnknown.dashboardNativeLayoutRequest();assert.equal(frames.length,0);
 // Only a separate explicit load observed after the unknown attempt, and
 // a new user confirmation, can permit a NEW conditional replacement.
 afterUnknown.setObserved('1710000010000',1);
 await afterUnknown.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(frames.length,0);
 afterUnknown.setObserved('1710000010000',Date.now()+1000);
 await afterUnknown.dashboardNativeGuardLegacy('save',()=>ordinary++);const freshOrdinary=frames.pop();assert.equal(freshOrdinary.value.expectedVersion,'1710000010000');
 await afterUnknown.dashboardNativeOrdinaryReply({request:freshOrdinary.value.request,outcome:'conflict',error:'Changed',expectedVersionSupported:true});
 // Start a new native operation from the definitely unadmitted ordinary
 // state; capacity response similarly allows fresh explicit ordinary save.
 await afterUnknown.dashboardNativeLayoutRequest();const capPrep=frames.pop();assert.equal(capPrep.value.action,'prepare');
 await afterUnknown.dashboardNativeLayoutReceive({request:capPrep.value.request,nativeLayoutBase:current});
 const capSent=frames.pop(),capIntent=capSent.value.intent,capProof={...require('./cloud-native-layout-receipt').layoutIntentProof(capIntent),scope,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 await afterUnknown.dashboardNativeLayoutReceive({request:capSent.value.request,outcome:'not_admitted_capacity',nativeNotAdmitted:capProof,error:'Full'});
 await afterUnknown.dashboardNativeGuardLegacy('save',()=>ordinary++);const cp=frames.pop();assert.equal(cp.value.action,'prepare');
 await afterUnknown.dashboardNativeLayoutReceive({request:cp.value.request,nativeLayoutBase:current});
 const capOrdinary=frames.pop();assert.equal(capOrdinary.cmd,'phone_layout');assert.equal(capOrdinary.value.expectedVersion,current.expectedVersion);
 await afterUnknown.dashboardNativeOrdinaryReply({request:capOrdinary.value.request,updated:1710000010001,expectedVersionSupported:true});
 await afterUnknown.dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,3);
 storageError=true;await make().dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,3);
 locks=false;storageError=false;await make().dashboardNativeGuardLegacy('save',()=>ordinary++);assert.equal(ordinary,3);
});
