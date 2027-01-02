'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {endpoint,copy}=require('./cloud-postgres'),{postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {ledger}=require('./cloud-ledger'),{router,isUnconfirmedMutation}=require('./cloud-router'),{budget}=require('./cloud-storage');
const {createNativeDeviceRenameReceipts,inspectHistoricalReceipt,LIMIT}=require('./cloud-native-device-rename-receipt');
const {createDeviceStore}=require('./neon-store'),{canonicalJson}=require('./cloud-portable'),{codec}=require('./cloud-archive-codec');
const root='ab'.repeat(32),token='synthetic_self_room_12345678',env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
let at=1800000000000;const now=()=>at,hash=x=>c.createHash('sha256').update(x).digest('hex');
const device=(id,name='Before')=>({id:id.toString(16).padStart(16,'0'),token,hash:hash('synthetic private pairing '+id),created:at,lastSeen:at,name,profile:'viewer',paused:false,calendar:false});
const prefix='native-alert-receipt-v1:';
const makeIntent=(base,name)=>({version:1,operationId:c.randomUUID(),generationDigest:base.generationDigest,expectedNameDigest:base.expectedNameDigest,name});
test('actual guarded self-paired name route: stable UUID, exact generation/name CAS, encrypted receipt, historical retry, cap and lost commit',async t=>{
 const db={},engines={},sqls=[];let loseCommit=false,denyOnCTE=false,authorized=true;
 const write=sql=>sql.startsWith('WITH changed AS (UPDATE ytmr_devices_v1 AS d');
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  db[name]=endpoint(name,{async connect(){return {release(){},async query(sql,p){
   const q=typeof sql==='object'?sql.text:sql,args=typeof sql==='object'?sql.values:p;
   sqls.push(q);if(q.startsWith('BEGIN;'))return pg.exec(q);const result=await pg.query(q,args);
   if(q==='COMMIT'&&loseCommit){loseCommit=false;throw Error('isolated lost commit');}
   if(write(q)&&denyOnCTE){denyOnCTE=false;authorized=false;}
   return result;
  }};}},()=>{});
  await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 const d=device(1),foreign=device(2);
 const initial=await db.Supabase.transaction(async q=>{
  await q('INSERT INTO ytmr_devices_v1(id,data) VALUES($1,$2::jsonb),($3,$4::jsonb)',[d.id,JSON.stringify(d).slice(0,-1)+',"future":9007199254740993}',foreign.id,JSON.stringify(foreign)]);
  const cp=await db.Neon.transaction(target=>copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:at-1000,tables:18,history:[]};
 });
 const w=new DatabaseSync(':memory:');t.after(()=>w.close());w.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');w.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify(initial));
 const witness=ledger(env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);return {ok:true,json:async()=>({success:true,result:[{success:true,results:w.prepare(sql).all(...params),meta:{served_by_primary:true}}]})};});
 const r=router({db,witness,stores:{neon:budget('Neon','writer',50000,true,now),supabase:budget('Supabase','writer',50000,true,now)},now,log:()=>{}});await r.init();
 const native=createNativeDeviceRenameReceipts({router:r,key:root,now});assert(native);
 assert.equal(createNativeDeviceRenameReceipts({router:{writeNativeDeviceRenameReceipt:r.writeNativeDeviceRenameReceipt},key:root}),null);
 const source=fs.readFileSync(require.resolve('./server'),'utf8'),a=source.indexOf("    if(role==='phone'&&msg.type==='name_native'){"),b=source.indexOf("    if (role === 'phone' && msg.type === 'name')",a);assert(a>0&&b>a);
 const harness=new Function('deps',`return async()=>{const {msg,role,viaDevice,token,devices,deviceActive,room,ws,authed,databaseReady,renameGenerationReady,deviceNamePending,nativeDeviceRenameReceipts,send,setName,saveDevices,activity,notifyDeviceOwners,require,isUnconfirmedMutation}=deps;let nativeRenameNegotiated=false,renameBaseName=null;${source.slice(a,b)}}`);
 const pending=new Set(),devices=new Map([[d.id,d],[foreign.id,foreign]]),ws={joined:true,readyState:1},room={phones:new Set([ws])},received=[],events=[];
 const active=x=>authorized&&devices.get(x.id)===x&&!x.paused;
 const invoke=async(intent,extra={})=>{received.length=0;await harness({msg:{type:'name_native',intent},role:'phone',viaDevice:d,token,devices,deviceActive:active,room,ws,authed:true,databaseReady:true,renameGenerationReady:true,
  deviceNamePending:pending,nativeDeviceRenameReceipts:native,send:(_ws,value)=>received.push(value),setName:x=>events.push(['display',x]),saveDevices:()=>{},activity:{record:()=>events.push(['activity'])},notifyDeviceOwners:()=>{},require,isUnconfirmedMutation,...extra})();return received[0];};
 const nativeDb=engines.Supabase,guard=async()=>(await nativeDb.query('SELECT epoch::text,revision::text,phase FROM ytmr_live.ytmr_writer_guard')).rows[0];
 const row=async id=>(await nativeDb.query('SELECT data::text AS data FROM ytmr_live.ytmr_devices_v1 WHERE id=$1',[id])).rows[0]?.data;
 const receipt=async id=>(await nativeDb.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[prefix+id])).rows[0]?.data;
 const count=()=>sqls.filter(write).length;
 const first=makeIntent(native.base(d,token),'First name'),before=await guard();
 assert.equal(await invoke(first,{viaDevice:null}),undefined);assert.equal(await invoke(first,{authed:false}),undefined); // server verifyOwner denies
 assert.equal((await invoke({...first,generationDigest:hash('wrong generation')})).outcome,'pending_confirmation');
 assert.equal(count(),0);assert.deepEqual(await guard(),before);
 const applied=await invoke(first);assert.equal(applied.status,'confirmed_receipt');assert.equal(applied.currentName,'First name');assert.equal(applied.nativeReceipt.operationId,first.operationId);assert.equal(applied.nativeReceipt.durableJournalAck,false);
 assert.equal(d.name,'First name');assert.equal(count(),1);assert.equal(BigInt((await guard()).revision),BigInt(before.revision)+2n);
 assert.equal(JSON.parse(await row(d.id)).nativeNameReceiptProtocol,1);
 // The durable marker survives reconnect/legacy clients: ordinary named
 // rename cannot overwrite the native pairing after its first receipt.
 assert.equal(await r.named().renameDevice(d.id,'Old ordinary',String(at),token),false);
 assert.equal(await createDeviceStore(r.query).rename(d.id,'Old raw',at,token),false);
 assert.equal(JSON.parse(await row(d.id)).name,'First name');
 // Existing unrelated device without marker retains ordinary rename.
 assert.equal(await r.named().renameDevice(foreign.id,'Old compatible',String(at),token),true);
 const stored=await receipt(first.operationId),key=c.hkdfSync('sha256',Buffer.from(root,'hex'),'ytmr-native-device-rename-v1','legacy-native-receipts',32),plain=codec(Buffer.from(key)).open(JSON.parse(stored).ciphertext,'ytmr-native-device-rename-v1:'+prefix+first.operationId).toString('utf8');
 assert(!plain.includes(token)&&!plain.includes(d.hash)&&!plain.includes('First name')&&!plain.includes('Before'));
 assert.equal(inspectHistoricalReceipt(root,prefix+first.operationId,stored).kind,'device-rename');
 const inspected=inspectHistoricalReceipt(root,prefix+first.operationId,stored);
 const candidate=require('./cloud-native-receipt-history-candidate').prepareReceiptHistory({receiptKey:root,archiveKey:c.randomBytes(32),namespace:hash('synthetic history namespace'),
  checkpoint:{owner:inspected.provider,resourceDigest:hash('fixture resource'),authorityDigest:hash('fixture authority'),epoch:inspected.epoch,revision:inspected.effectRevision,digest:hash('fixture checkpoint')},
  entries:[{name:prefix+first.operationId,raw:stored}]});
 assert.equal(candidate.evidence[0].kind,'device-rename');assert.equal(candidate.pruneAllowed,false);
 assert.match(await row(d.id),/9007199254740993/);assert.equal(JSON.parse(await row(d.id)).profile,'viewer');assert.equal(JSON.parse(await row(foreign.id)).name,'Old compatible');
 const stale={...first,operationId:c.randomUUID(),name:'Stale name'};assert.equal((await invoke(stale)).outcome,'not_admitted_stale');assert.equal(await receipt(stale.operationId),undefined);assert.equal(count(),1);
 at+=1000;const second=makeIntent(applied.nativeRenameBase,'Second name'),secondReply=await invoke(second);
 assert.equal(secondReply.status,'confirmed_receipt');assert.equal(d.name,'Second name');assert.equal(count(),2);
 const replay=await invoke(first);assert.equal(replay.nativeReceipt.receiptDigest,applied.nativeReceipt.receiptDigest);assert.equal(replay.committedNow,false);assert.equal(replay.currentName,'Second name');assert.equal(d.name,'Second name');assert.equal(count(),2);
 assert.equal(events.filter(e=>e[0]==='activity').length,2);
 at+=1000;const third=makeIntent(secondReply.nativeRenameBase,'Lost name');loseCommit=true;assert.equal((await invoke(third)).outcome,'pending_confirmation');assert.equal(JSON.parse(await row(d.id)).name,'Lost name');assert.equal(d.name,'Second name');const n=count();
 at+=61000;await r.tick(true);const recovered=await invoke(third);assert.equal(recovered.status,'confirmed_receipt');assert.equal(recovered.committedNow,false);assert.equal(d.name,'Lost name');assert.equal(count(),n);
 const fourth=makeIntent(recovered.nativeRenameBase,'Denied');const beforeDenied=await guard();denyOnCTE=true;assert.equal(await invoke(fourth),undefined);assert.equal(JSON.parse(await row(d.id)).name,'Lost name');assert.equal(await receipt(fourth.operationId),undefined);assert.deepEqual(await guard(),beforeDenied);assert.equal(pending.size,0);
 authorized=true;at+=61000;await r.tick(true);
 const used=(await nativeDb.query("SELECT count(*)::int AS n FROM ytmr_live.ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%'")).rows[0].n;
 await r.query("INSERT INTO ytmr_private_config_v1(name,data) SELECT 'native-alert-receipt-v1:synthetic-name-cap-'||i,'{}'::jsonb FROM generate_series(1,$1::int) i",[LIMIT-used]);
 const capGuard=await guard(),capCount=count(),cap=makeIntent(native.base(d,token),'Capacity name');
 const full=await invoke(cap);assert.equal(full.outcome,'not_admitted_capacity');assert.equal(full.nativeNotAdmitted.mutationDispatched,false);assert.equal(await receipt(cap.operationId),undefined);assert.equal(count(),capCount);assert.deepEqual(await guard(),capGuard);
 const old=await invoke(first);assert.equal(old.status,'confirmed_receipt');assert.equal(old.currentName,'Lost name');assert.equal(count(),capCount);
});

test('actual phone self-name persists original UUID across reload/reconnect, refuses downgrade and does not undo newer historical name',async()=>{
 const js=fs.readFileSync(require.resolve('./phone/js/connection.js'),'utf8'),a=js.indexOf('const nativeNameHex='),b=js.indexOf('function phoneConnectionContext()',a);assert(a>0&&b>a);
 const local=new Map(),frames=[],notices=[];let name='Wanted name',deviceKey='1234567890abcdef.synthetic-private-pairing-credential',owner='',context=true;
 const gen=hash('native generation'),prior=hash('prior name'),base=(currentName='Before',expectedNameDigest=prior)=>({version:1,mode:'native_only',generationDigest:gen,expectedNameDigest,currentName});
 const create=(cap,opts={})=>new Function('deps',`const {getName,getToken,getDevice,localStorage,crypto,navigator,phoneContextMatches,toast,setTimeout}=deps;let ws=deps.sock,phonePaused=false;${js.slice(a,b)}return {send:explicit=>nativePairedNameSend(ws,explicit),receive:m=>nativePairedNameReceive(m,ws),ordinary:sendName,queue:nativeNameRecordExplicitEdit};`)({
  getName:()=>name,getToken:()=>owner,getDevice:()=>deviceKey,localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},crypto:c.webcrypto,
  navigator:opts.noLock?{}:{locks:{request:async(_key,_opts,fn)=>fn({held:true})}},phoneContextMatches:()=>context,toast:x=>notices.push(x),setTimeout:()=>0,
  sock:{readyState:opts.offline?3:1,phoneAuthed:!opts.offline,relayDegraded:false,nativeDeviceRename:cap,send:x=>frames.push(JSON.parse(x))}});
 await create(undefined).send(false);assert.deepEqual(frames.pop(),{type:'name',name});assert.equal(local.size,0);
 // A capability observation alone is a permanent no-downgrade marker,
 // not an operation or guessed predecessor. This includes malformed modes.
 await create({version:1,mode:'unavailable'}).send(false);assert.equal(frames.length,0);assert.equal(local.size,1);
 assert(![...local.keys()].some(k=>k.includes('-op-v1:')));
 await create(undefined).send(false);assert.equal(frames.length,0);
 await create(base()).send(false);assert.equal(frames.length,0);
 await create(base()).queue();const queuedFirst=JSON.parse([...local.entries()].find(([k])=>k.includes('-edit-v1:'))[1]);
 const first=create(base());await first.send(false);const sent=frames.pop(),intent=sent.intent;
 assert.equal(sent.type,'name_native');assert.equal(intent.operationId,queuedFirst.operationId);assert.equal(intent.name,name);assert.equal(intent.expectedNameDigest,prior);assert(nativeUUID(intent.operationId));
 assert.equal(local.size,2);assert(!JSON.stringify([...local]).includes(deviceKey));
 await create(undefined).send(false);assert.equal(frames.length,0); // no old-route downgrade after marker
 const reload=create(base('Newer name',hash('newer')));await reload.send(false);assert.deepEqual(frames.pop(),sent);
 const receipt={version:1,kind:'legacy-native-only-device-rename',operationId:intent.operationId,generationDigest:gen,expectedNameDigest:prior,desiredNameDigest:hash('desired'),receiptDigest:hash('receipt'),verified:true,independentAcceptance:false,durableJournalAck:false};
 const historical={status:'confirmed_receipt',committedNow:false,currentName:'Newer name',requestedName:name,nativeRenameBase:base('Newer name',hash('newer')),nativeReceipt:receipt};
 await reload.receive({...historical,nativeReceipt:{...receipt,generationDigest:hash('foreign')}});
 const again=create(base('Newer name',hash('newer')));await again.send(false);assert.deepEqual(frames.pop(),sent);
 context=false;await again.receive(historical);context=true;
 const exact=create(base('Newer name',hash('newer')));await exact.send(false);assert.deepEqual(frames.pop(),sent);await exact.receive(historical);
 const saved=JSON.parse([...local.entries()].find(([k])=>k.includes('-op-v1:'))[1]);assert.equal(saved.phase,'confirmed');assert.equal(saved.operationId,intent.operationId);assert.equal(saved.receiptDigest,receipt.receiptDigest);
 // Old receipt must not be interpreted as current name or cause a new
 // reconnect mutation when the phone's old desired name is unchanged.
 await create(base('Newer name',hash('newer'))).send(false);assert.equal(frames.length,0);assert.equal(name,'Wanted name');
 name='Explicit next';const next=create(base('Newer name',hash('newer')));await next.queue();await next.send(true);const fresh=frames.pop();assert.notEqual(fresh.intent.operationId,intent.operationId);assert.equal(fresh.intent.name,name);
 const full={version:1,operationId:fresh.intent.operationId,generationDigest:gen,expectedNameDigest:hash('newer'),requestedName:name,mutationDispatched:false,independentAcceptance:false,durableJournalAck:false};
 await next.receive({outcome:'not_admitted_capacity',nativeNotAdmitted:full});
 assert.equal(JSON.parse([...local.entries()].find(([k])=>k.includes('-op-v1:'))[1]).phase,'not_admitted_capacity');
 await create(undefined).send(true);assert.equal(frames.length,0);
 name='Offline edit';await create(undefined,{offline:true}).queue();assert.equal(frames.length,0);
 const queued=JSON.parse([...local.entries()].find(([k])=>k.includes('-edit-v1:'))[1]);
 const online=create(base('Newer name',hash('newer')));await online.send(false);
 const offlineSent=frames.pop();assert.equal(offlineSent.intent.operationId,queued.operationId);assert.equal(offlineSent.intent.name,'Offline edit');assert(![...local.keys()].some(k=>k.includes('-edit-v1:')));
 name='Another explicit';await create(undefined,{offline:true}).queue();
 const queued2=JSON.parse([...local.entries()].find(([k])=>k.includes('-edit-v1:'))[1]);assert.notEqual(queued2.operationId,queued.operationId);
 const pending=create(base('Newer name',hash('newer')));await pending.send(false);assert.deepEqual(frames.pop(),offlineSent);
 await pending.receive({...historical,requestedName:'Offline edit',nativeReceipt:{...receipt,operationId:queued.operationId,expectedNameDigest:hash('newer')}});
 await create(base('Newer name',hash('newer'))).send(false);
 assert.equal(frames.pop().intent.operationId,queued2.operationId);assert(![...local.keys()].some(k=>k.includes('-edit-v1:')));

 await create(base('Newer name',hash('newer')),{noLock:true}).send(true);assert.equal(frames.length,0);
 deviceKey='different.synthetic-private-pairing-credential';await create({version:1,mode:'bad'}).send(false);assert.equal(frames.length,0);
 await create(undefined).send(false);assert.equal(frames.length,0);
 owner='existing-owner';create(undefined).ordinary(true);assert.deepEqual(frames.pop(),{type:'name',name});
 function nativeUUID(x){return /^[a-f0-9-]{36}$/.test(x);}
});

test('plain legacy self-name frame remains compatible before negotiated native lane, refuses attached intent or later ordinary persistence',async()=>{
 const source=fs.readFileSync(require.resolve('./server'),'utf8'),a=source.indexOf("    if (role === 'phone' && msg.type === 'name') {"),b=source.indexOf('// Same narrow preference protocol',a);assert(a>0&&b>a);
 const run=new Function('deps',`return async()=>{const {role,msg,viaDevice,devices,token,cloudDevices,saveDevices,activity,notifyDeviceOwners,room,send,ws,log,rid,nativeRenameNegotiated,deviceNamePending}=deps;let who='old',name='';const setName=n=>{name=n;who=n;};${source.slice(a,b)}}`);
 for(const [negotiated,attached,marked,busy,expected] of [[false,false,false,false,1],[true,false,false,false,0],[false,true,false,false,0],[false,false,true,false,0],[false,false,false,true,0]]){
  const d=device(1),devices=new Map([[d.id,d]]);if(marked)d.nativeNameReceiptProtocol=1;let writes=0;
  await run({role:'phone',msg:{type:'name',name:'Legacy name',...(attached?{intent:{}}:{})},viaDevice:d,devices,token,
   cloudDevices:{rename:async()=>{writes++;return true;}},saveDevices:()=>{},activity:{record:()=>{}},notifyDeviceOwners:()=>{},room:{},send:()=>{},ws:{},log:()=>{},rid:'fixture',nativeRenameNegotiated:negotiated,deviceNamePending:new Set(busy?[d.id]:[])} )();
  assert.equal(writes,expected);assert.equal(d.name,expected?'Legacy name':'Before');
 }
});
