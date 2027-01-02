'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {operations}=require('./cloud-operations'),{createNativeProvider,nativeProviderMigration}=require('./cloud-native-provider');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery'),{migration,canonicalJson}=require('./cloud-portable'),{localWireTransport}=require('./cloud-local-named-wire-fixture'),{GUARD}=require('./cloud-sqlite-fence');
const {createIndependentLayoutBaseVerifier,createOwnerIndependentLayoutRoute,namedArgs}=require('./cloud-native-independent-layout-cas');
const {createDurableRequestIdentity}=require('./cloud-native-request-identity');
const h=x=>c.createHash('sha256').update(x).digest('hex'),scope=h('room'),layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true})),actions:['next']};
const prior={...layout,density:'normal'};
const intent=(raw=null,version=null,lease=null)=>({version:1,operationId:c.randomUUID(),at:Date.now(),expectedVersion:version,expectedDigest:raw===null?null:h(canonicalJson(raw)),expectedLease:lease,layout});
const pin=(provider,revision='7')=>({provider,namespace:h('namespace'),generation:h('generation'),authorityDigest:h('authority'),resourceDigest:h('database'),epoch:'3',revision,index:'17',headDigest:h('head'),digest:h('data')});
const base=(p,i,raw,acceptedAt=Date.now())=>({version:1,kind:'independent-native-layout-base-v1',scope,operationId:i.operationId,pin:p,acceptedAt,expectedVersion:i.expectedVersion,expectedDigest:i.expectedDigest,expectedLease:i.expectedLease,expectedRaw:raw});
const fixtureSigner=c.generateKeyPairSync('ed25519');
function fixtureProof(i,b){const challenge={version:1,kind:'ytmr-independent-layout-base-request-v1',scope,operationId:i.operationId,intentDigest:h(JSON.stringify({...i,layout:require('./phone-layout').cleanLayout(i.layout)})),nonce:h('fixture nonce'),issuedAt:b.acceptedAt,expiresAt:b.acceptedAt+15000};
 const body=JSON.stringify({challenge,base:b});return {body,signature:c.sign(null,Buffer.from(body),fixtureSigner.privateKey).toString('base64url')};}
const receipt=()=>({handle:c.randomBytes(32).toString('hex'),ciphertext:c.randomBytes(50).toString('base64')});
for(const provider of ['Neon','Cloudflare D1','Turso'])test(provider+' strict native CAS one transaction + receipt, exact raw predecessor/lease, stale rollback',async t=>{
 const pg=provider==='Neon',dialect=pg?'postgres':provider==='Turso'?'turso':'d1',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 const q=async(sql,args=[])=>pg?(await db.query(sql,args)).rows:db.prepare(sql).all(...args);
 for(const {sql} of pg?postgresRecoveryMigration():migration(undefined,dialect))await db.exec(sql);
 const oldRaw=JSON.stringify(prior),version='100',oldLease='2000-01-01T00:00:00.000000Z';
 if(pg)await db.query('INSERT INTO ytmr_phone_layout_v1 VALUES($1,$2::jsonb,$3,$4::timestamptz)',[scope,oldRaw,version,oldLease]);
 else db.prepare('INSERT INTO ytmr_phone_layout_v1 VALUES(?,?,?,?)').run(scope,oldRaw,version,oldLease);
 for(const {sql} of nativeProviderMigration(provider))await db.exec(sql);
 const p=pin(provider);
 await q(pg?'INSERT INTO ytmr_native_owner_binding VALUES(1,$1,$2,$3)':'INSERT INTO ytmr_native_owner_binding VALUES(1,?,?,?)',[p.namespace,provider,p.resourceDigest]);
 await db.exec("UPDATE "+GUARD+" SET phase='active',epoch=3,revision=7");
 const transport=pg?{transaction:fn=>db.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows))}:provider==='Cloudflare D1'?{binding:localWireTransport('d1',db)}:
  {env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'synthetic'},fetchImpl:async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await localWireTransport('turso',db)(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]})};
 const native=createNativeProvider({provider,...transport}),lease={provider,namespace:p.namespace,resourceDigest:p.resourceDigest,epoch:p.epoch,revision:p.revision};
 const nativeRaw=(await q(pg?'SELECT layout::text AS layout FROM ytmr_phone_layout_v1':'SELECT layout AS layout FROM ytmr_phone_layout_v1'))[0].layout;
 const i=intent(nativeRaw,version,oldLease),b=base(p,i,nativeRaw,Date.now()),r=receipt();
 const wrong=JSON.stringify({...prior,landing:'playing'}),w=intent(wrong,version,oldLease),badReceipt=receipt();
 const badOps=operations(provider,batch=>native.apply(lease,batch,badReceipt));
 const wb=base(p,w,wrong,Date.now());await assert.rejects(badOps.saveLayoutIfCurrent(...namedArgs(scope,w,wb,fixtureProof(w,wb))));
 assert.equal(await native.readReceipt(lease,badReceipt.handle),null);
 const api=operations(provider,batch=>native.apply(lease,batch,r));
 const outcome=await api.saveLayoutIfCurrent(...namedArgs(scope,i,b,fixtureProof(i,b)));assert.equal(outcome.updated,String(b.acceptedAt));
 const next={...lease,revision:'8'};assert.equal((await native.readReceipt(next,r.handle)).revision,'8');
 const rows=await q(pg?'SELECT layout::text AS layout,updated::text AS updated FROM ytmr_phone_layout_v1':'SELECT layout AS layout,CAST(updated AS TEXT) AS updated FROM ytmr_phone_layout_v1');
 assert.deepEqual(JSON.parse(rows[0].layout),layout);assert.equal(rows[0].updated,String(b.acceptedAt));
 const staleReceipt=receipt(),staleApi=operations(provider,batch=>native.apply(next,batch,staleReceipt));
 await assert.rejects(staleApi.saveLayoutIfCurrent(...namedArgs(scope,i,b,fixtureProof(i,b))));assert.equal(await native.readReceipt(next,staleReceipt.handle),null);
});
test('original durable UUID uses authenticated absent proof once, signed exact base and immutable prepared args on retry; no new clock/predecessor and unknown absence fails',async()=>{
 const p=pin('Neon'),value=intent(),records=new Map(),k=c.generateKeyPairSync('ed25519'),pem=k.publicKey.export({type:'spki',format:'pem'});
 let baseReads=0,prepared=0,closed=false,mode='absent',lastArgs=null;
 const identity=createDurableRequestIdentity({key:c.randomBytes(32),namespace:p.namespace,store:{
  inspect:async id=>mode==='unknown'?{state:'unknown'}:records.has(id)?{state:'present',value:records.get(id)}:{state:'absent',proof:{id}},
  verifyAbsent:async({id,proof})=>proof.id===id&&!records.has(id),putIfAbsent:async(id,v)=>{if(!records.has(id)){records.set(id,v);prepared++;}},read:async id=>records.get(id),
  verifyRetained:async({id,digest})=>records.has(id)&&h(records.get(id))===digest
 },authorize:()=>true,authorizeLookup:()=>true,budget:()=>true});
 const proof=createIndependentLayoutBaseVerifier({verificationKey:pem,verificationKeyDigest:h(k.publicKey.export({type:'spki',format:'der'})),readBaseProof:r=>{
  baseReads++;const body=JSON.stringify({challenge:r,base:base(p,value,null,Date.now())});return {body,signature:c.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};
 }});
 const route=createOwnerIndependentLayoutRoute({requestIdentity:identity,baseVerifier:proof,verifyFleet:()=>!closed,verifyCurrentBase:x=>JSON.stringify(x)===JSON.stringify(p),runPrepared:async(plan,fn)=>{
  const effect=plan.effects[0];assert.equal(effect.name,'saveLayoutIfCurrent');return fn({phoneLayout:{saveIndependentLayout:async(...args)=>{const check=args.pop();assert.equal(await check(),true);if(lastArgs)assert.deepEqual(args,lastArgs);lastArgs=structuredClone(args);return {status:'verified',applicationAck:false};}}});
 }});
 const call={roomScope:scope,intent:value,stillOwner:()=>!closed};
 assert.equal((await route.save(call)).status,'verified');assert.equal((await route.save(call)).status,'verified');assert.equal(baseReads,1);assert.equal(prepared,1);
 assert.equal((await route.save({...call,intent:{...value,layout:{...layout,density:'normal'}}})).status,'pending');assert.equal(baseReads,1);
 mode='unknown';assert.equal((await route.save({...call,intent:{...value,operationId:c.randomUUID()}})).status,'pending');assert.equal(baseReads,1);
 closed=true;assert.equal((await route.save(call)).status,'pending');
});

test('typed expired original base cannot open a new journal slot or dispatch native mutation',async()=>{
 const p=pin('Neon'),i=intent(),b=base(p,i,null,Date.now()-10000),a=namedArgs(scope,i,b,fixtureProof(i,b));
 const deny=()=>assert.fail('expired layout cannot open journal or provider');
 const {createRecoveryRetention}=require('./cloud-native-journal-recovery'),{createNativeNamedJournal}=require('./cloud-native-named-journal');
 const retention=createRecoveryRetention({key:c.randomBytes(32),loadBase:deny,putIfAbsent:deny,read:deny,verifyPin:deny,budget:()=>true});
 const journal=createNativeNamedJournal({serialize:fn=>fn(),select:()=>({provider:p.provider,namespace:p.namespace,resourceDigest:p.resourceDigest,epoch:p.epoch,revision:p.revision}),
  providers:{Neon:{read:deny,apply:deny,readReceipt:deny}},authorize:()=>true,openLog:deny,retention,now:Date.now});
 await assert.rejects(journal.invoke('saveLayoutIfCurrent',a,{scope,operationIds:[c.randomUUID()]}),/unconfirmed/);
});
test('private layout service independently verifies persisted predecessor signature before any named dispatch, default closed',async()=>{
 const {createPhoneLayoutStore}=require('./phone-layout'),p=pin('Neon'),i=intent(),b=base(p,i,null),proof=fixtureProof(i,b),args=namedArgs(scope,i,b,proof);
 const verifier=createIndependentLayoutBaseVerifier({verificationKey:fixtureSigner.publicKey.export({type:'spki',format:'pem'}),
  verificationKeyDigest:h(fixtureSigner.publicKey.export({type:'spki',format:'der'})),readBaseProof:()=>assert.fail('retained proof must not be re-read')});
 let calls=0;const operations={loadLayout:()=>assert.fail('ordinary load'),saveLayout:()=>assert.fail('ordinary save'),readLayoutLease:()=>assert.fail('ordinary lease'),saveLayoutIfCurrent:async(...a)=>{calls++;assert.deepEqual(a,args);return {updated:String(b.acceptedAt)};}};
 const disabled=createPhoneLayoutStore(()=>assert.fail('raw SQL'),{operations,schemaInitializer:()=>true});
 assert.equal(typeof disabled.saveIndependentLayout,'undefined');
 const service=createPhoneLayoutStore(()=>assert.fail('raw SQL'),{operations,schemaInitializer:()=>true,ownerLayoutWrite:verifier});
 const altered={...args[3],baseProof:{...proof,signature:c.randomBytes(64).toString('base64url')}};
 await assert.rejects(service.saveIndependentLayout(scope,args[1],null,altered,()=>true));assert.equal(calls,0);
 assert.deepEqual(await service.saveIndependentLayout(...args,()=>true),{status:'verified',applicationAck:false,productionEligible:false});assert.equal(calls,1);
});
test('strict create only from exact absent predecessor; one native SQLite transaction and conflicting create rolls back',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const {sql} of [...migration(undefined,'d1'),...nativeProviderMigration('Cloudflare D1')])db.exec(sql);
 const p=pin('Cloudflare D1');db.prepare('INSERT INTO ytmr_native_owner_binding VALUES(1,?,?,?)').run(p.namespace,p.provider,p.resourceDigest);
 db.exec("UPDATE "+GUARD+" SET phase='active',epoch=3,revision=7");
 const native=createNativeProvider({provider:p.provider,binding:localWireTransport('d1',db)}),lease={provider:p.provider,namespace:p.namespace,resourceDigest:p.resourceDigest,epoch:p.epoch,revision:p.revision};
 const i=intent(),b=base(p,i,null),args=namedArgs(scope,i,b,fixtureProof(i,b)),r=receipt(),api=operations(p.provider,batch=>native.apply(lease,batch,r));
 assert.equal((await api.saveLayoutIfCurrent(...args)).updated,String(b.acceptedAt));
 const next={...lease,revision:'8'},bad=receipt(),badApi=operations(p.provider,batch=>native.apply(next,batch,bad));
 await assert.rejects(badApi.saveLayoutIfCurrent(...args));assert.equal(await native.readReceipt(next,bad.handle),null);
 assert.equal(db.prepare('SELECT count(*) n FROM ytmr_phone_layout_v1').get().n,1);
});
test('journal constructor pins verifier; fresh and delayed/expired original revisions cannot even open a log without independently enforced remote deadline',async()=>{
 const {createRecoveryRetention}=require('./cloud-native-journal-recovery'),{createNativeNamedJournal}=require('./cloud-native-named-journal');
 const verifier=createIndependentLayoutBaseVerifier({verificationKey:fixtureSigner.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(fixtureSigner.publicKey.export({type:'spki',format:'der'})),readBaseProof:()=>assert.fail('no predecessor reread')});
 const p=pin('Neon'),i=intent(),b=base(p,i,null),args=namedArgs(scope,i,b,fixtureProof(i,b));
 let at=b.acceptedAt,opens=0,applies=0;
 const deny=()=>assert.fail('unexpected native/retention operation'),retention=createRecoveryRetention({key:c.randomBytes(32),loadBase:deny,putIfAbsent:deny,read:deny,verifyPin:deny,budget:()=>true});
 const opts={serialize:fn=>fn(),select:()=>p,providers:{Neon:{read:deny,apply:()=>{applies++;},readReceipt:deny}},authorize:async()=>true,openLog:async()=>{opens++;at+=7000;throw Error('must not reach slot');},retention,now:()=>at};
 const context={scope,operationIds:[c.randomUUID()]};
 assert.throws(()=>createNativeNamedJournal({...opts,ownerLayoutWrite:{verifyRetained:()=>true}}));
 await assert.rejects(createNativeNamedJournal(opts).invoke('saveLayoutIfCurrent',args,context));
 const guarded=createNativeNamedJournal({...opts,ownerLayoutWrite:verifier});
 assert.throws(()=>guarded.bindServices({requestContext:()=>context,ownerLayoutWrite:null}));
 await assert.rejects(guarded.invoke('saveLayoutIfCurrent',args,context));
 const delayed=createNativeNamedJournal({...opts,ownerLayoutWrite:verifier,authorize:async()=>{at+=7000;return true;}});
 await assert.rejects(delayed.invoke('saveLayoutIfCurrent',args,context));
 const forged={...args[3],baseProof:{...args[3].baseProof,signature:c.randomBytes(64).toString('base64url')}};
 await assert.rejects(createNativeNamedJournal({...opts,select:()=>({...p,revision:'8'}),ownerLayoutWrite:verifier}).invoke('saveLayoutIfCurrent',[...args.slice(0,3),forged],context));
 assert.equal(opens,0);assert.equal(applies,0);
});
test('old UUID exact preexisting signed terminal can read original native receipt and retained reply only; no new append, image put or SQL',async t=>{
 const {createJournalStore,journalStoreDDL}=require('./cloud-native-journal-store'),{createQuorumLog,membershipDigest}=require('./cloud-native-quorum-log');
 const {createNativeWriteLogSlot,nativeWriteLogKeyDigest,nativeWriteLogNamespace,quorumGrantSubject}=require('./cloud-native-write-log-protocol');
 const {createRecoveryRetention}=require('./cloud-native-journal-recovery'),{createNativeNamedJournal}=require('./cloud-native-named-journal');
 const pg=new PGlite();t.after(()=>pg.close());
 for(const {sql} of [...postgresRecoveryMigration(),...nativeProviderMigration('Neon')])await pg.exec(sql);
 const p=pin('Neon');await pg.query('INSERT INTO ytmr_native_owner_binding VALUES(1,$1,$2,$3)',[p.namespace,p.provider,p.resourceDigest]);await pg.exec("UPDATE "+GUARD+" SET phase='active',epoch=3,revision=7");
 const native=createNativeProvider({provider:'Neon',transaction:fn=>pg.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows))});
 const before=await native.capture(p,()=>true),deploymentDigest=h('terminal fixture');
 const raw=JSON.stringify({version:1,kind:'native-independent-app-log-baseline-v1',namespace:nativeWriteLogNamespace(deploymentDigest),generation:p.generation,index:'17',authorityDigest:p.authorityDigest,checkpointDigest:before.digest});
 const floor={index:'17',authorityDigest:p.authorityDigest,headDigest:h(raw),raw};p.headDigest=floor.headDigest;p.digest=before.digest;
 const at0=Date.now(),i=intent(),b=base(p,i,null,at0),args=namedArgs(scope,i,b,fixtureProof(i,b)),operationId=c.randomUUID();
 let at=at0,latest=floor,applies=0,puts=0;
 const members=[{provider:'Supabase',resourceDigest:h('supabase'),store:createJournalStore({provider:'Supabase',reserve:()=>false,verifyRetained:()=>false,transaction:()=>assert.fail('unavailable member')})}];
 for(const provider of ['Cloudflare D1','Turso']){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(journalStoreDDL);
  const local=localWireTransport(provider==='Turso'?'turso':'d1',db);
  // Count native SQLite SQL inserts via total_changes at each boundary.
  const transport=provider==='Turso'?{env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'fixture'},fetchImpl:async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await local(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]})}:{binding:local};
  members.push({provider,resourceDigest:h(provider),store:createJournalStore({provider,...transport,reserve:()=>true,verifyRetained:()=>false}),db});
 }
 let batch;const compile=operations('Neon',async x=>{batch=x;throw Error('capture only');});await assert.rejects(compile.saveLayoutIfCurrent(...args),/capture only/);
 const description={name:'saveLayoutIfCurrent',ordinal:0,baseRevision:'7',statementDigest:h(JSON.stringify(batch.map(s=>s.sql))),parameters:batch.map(s=>[...s.params])};
 const key=c.randomBytes(32).toString('hex'),pair=c.generateKeyPairSync('ed25519'),verificationKey=pair.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=h(pair.publicKey.export({type:'spki',format:'der'}));
 const binding={version:1,deploymentDigest,generation:p.generation,authorityDigest:p.authorityDigest,ownerProvider:p.provider,ownerResourceDigest:p.resourceDigest,ownerEpoch:p.epoch,journalDomain:'SQL quorum',journalResourceDigest:membershipDigest(p.namespace,members),journalKeyDigest:nativeWriteLogKeyDigest(key),scope,operationId,readAt:at0,acceptedAt:at0};
 const sign=(kind,subjectDigest)=>{const body=JSON.stringify({version:1,kind,subjectDigest,issuedAt:at0-1,expiresAt:at0+120000});return {body,signature:c.sign(null,Buffer.from(body),pair.privateKey).toString('base64url')};};
 const grantProof=sign('native-named-batch-grant-quorum-v1',quorumGrantSubject(binding,key,description,floor)),slot=createNativeWriteLogSlot({binding,retainedHead:floor,key,verificationKey,verificationKeyDigest,grantProof,namedBatch:description,now:()=>at});
 const log=createQuorumLog({slot,authorityNamespace:p.namespace,members,now:()=>at,readLatestPinProof:({observedHead})=>{if(BigInt(observedHead.index)>BigInt(latest.index))latest=observedHead;return {head:latest,proof:sign('native-write-log-latest-pin-v1',slot.latestPinSubject(latest))};}});
 const accepted=await log.admit(),receipt=slot.batchReceipt(accepted.intentHead),returned=await native.apply(p,batch,receipt),terminal=await log.finalize(accepted.admission,receipt),next={...p,revision:'8'};
 let stored;const retention=createRecoveryRetention({key:Buffer.from(key,'hex'),loadBase:()=>({data:before,digest:before.digest}),putIfAbsent:(_,entry)=>{puts++;stored=entry;},read:()=>stored,verifyPin:()=>true,budget:()=>true});
 await retention({log,db:native,lease:next,state:terminal,rows:returned});assert.equal(puts,1);
 const counts=()=>members.filter(m=>m.db).map(m=>m.db.prepare('SELECT total_changes() n').get().n);
 const initial=counts();at=at0+8000;
 const verifier=createIndependentLayoutBaseVerifier({verificationKey:fixtureSigner.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(fixtureSigner.publicKey.export({type:'spki',format:'der'})),readBaseProof:()=>assert.fail('no base reread')});
 const journal=createNativeNamedJournal({serialize:fn=>fn(),select:()=>next,providers:{Neon:{readReceipt:native.readReceipt,capture:native.capture,apply:()=>{applies++;assert.fail('no SQL apply');}}},authorize:()=>true,openLog:()=>log,retention,now:()=>at,ownerLayoutWrite:verifier});
 assert.equal((await journal.invoke('saveLayoutIfCurrent',args,{scope,operationIds:[operationId]})).updated,String(at0));
 assert.equal(puts,1);assert.equal(applies,0);assert.deepEqual(counts(),initial);
 stored=null;await assert.rejects(journal.invoke('saveLayoutIfCurrent',args,{scope,operationIds:[operationId]}));
 assert.equal(puts,1);assert.equal(applies,0);assert.deepEqual(counts(),initial);
});

test('portable layout core shares the exact unforgeable verifier and legacy intent contract with the host route',()=>{
 const leaf=require('./cloud-native-independent-layout-core'),host=require('./cloud-native-independent-layout-cas'),portableIntent=require('./cloud-native-layout-intent'),legacy=require('./cloud-native-layout-receipt');
 for(const name of ['isIndependentLayoutBaseVerifier','createIndependentLayoutBaseVerifier','namedArgs','checkNamedLayoutEffect'])assert.equal(leaf[name],host[name],name);
 assert.equal(portableIntent.validLayoutIntent,legacy.validLayoutIntent);assert.equal(portableIntent.layoutIntentProof,legacy.layoutIntentProof);
 const k=c.generateKeyPairSync('ed25519'),verifier=host.createIndependentLayoutBaseVerifier({verificationKey:k.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(k.publicKey.export({type:'spki',format:'der'})),readBaseProof:()=>assert.fail('no proof read')});
 assert.equal(leaf.isIndependentLayoutBaseVerifier(verifier),true);assert.equal(host.isIndependentLayoutBaseVerifier(Object.freeze({...verifier})),false);
 assert.throws(()=>leaf.checkNamedLayoutEffect(scope,layout,null,{intent:{...intent(),layout:{...layout,unknown:true}},base:{},baseProof:{}}));
 const i=intent();assert.deepEqual(portableIntent.layoutIntentProof(i),legacy.layoutIntentProof(i));
});

test('typed layout malformed arity and explicit undefined cannot downgrade terminal-only admission before compilation',async()=>{
 const {createNativeNamedJournal}=require('./cloud-native-named-journal');
 const p=pin('Neon'),i=intent(),b=base(p,i,null),args=namedArgs(scope,i,b,fixtureProof(i,b));
 let calls=0;const forbidden=()=>{calls++;throw Error('unexpected dispatch');};
 const journal=createNativeNamedJournal({serialize:forbidden,select:forbidden,authorize:forbidden,openLog:forbidden,providers:{}});
 const api=operations('Neon',forbidden),ctx={scope,operationIds:[c.randomUUID()]};
 const forged={...args[3],baseProof:{...args[3].baseProof,signature:c.randomBytes(64).toString('base64url')}};
 for(const input of [[...args,null],[...args.slice(0,3),forged,0],[...args.slice(0,3),undefined],[...args,null,0]]){
  await assert.rejects(journal.invoke('saveLayoutIfCurrent',input,ctx),/unconfirmed/);
  await assert.rejects(api.saveLayoutIfCurrent(...input),/arity/);
 }
 assert.equal(calls,0);
});
