'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {DatabaseSync}=require('node:sqlite');
const {localWireTransport}=require('./cloud-local-named-wire-fixture');
const {createNativeProvider,nativeProviderMigration}=require('./cloud-native-provider');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery');
const {migration,schemas,statements}=require('./cloud-portable');
const {operations}=require('./cloud-operations');
const {GUARD}=require('./cloud-sqlite-fence');
const namespace='1'.repeat(64),resourceDigest='2'.repeat(64),epoch='9007199254740993';
const receipt={handle:'3'.repeat(64),ciphertext:require('node:crypto').randomBytes(100).toString('base64')};
for(const provider of ['Cloudflare D1','Turso','Neon','Supabase'])test(provider+' isolated exact native application and receipt transaction',async t=>{
  const pg=['Neon','Supabase'].includes(provider),dialect=pg?'postgres':provider==='Turso'?'turso':'d1';
  const db=pg?new PGlite():new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const opts={provider};
  if(pg)opts.transaction=fn=>db.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows));
  else if(dialect==='d1')opts.binding=localWireTransport(dialect,db);
  else{
    const send=localWireTransport(dialect,db);
    opts.env={TURSO_DATABASE_URL:'libsql://fictional.turso.io',TURSO_AUTH_TOKEN:'test'};
    opts.fetchImpl=async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await send(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]});
  }
  for(const {sql} of [...pg?postgresRecoveryMigration():migration(undefined,dialect),...nativeProviderMigration(provider),
    {sql:`INSERT INTO ytmr_native_owner_binding VALUES(1,'${namespace}','${provider}','${resourceDigest}')`},
    {sql:`UPDATE ${GUARD} SET epoch=${epoch},phase='active',revision=${epoch}`}] )await db.exec(sql);
  const {journalStoreDDL,createJournalStore}=require('./cloud-native-journal-store');
  await db.exec(journalStoreDDL);
  const store=()=>createJournalStore({...opts,reserve:()=>true,verifyRetained:()=>true});
  const to={namespace,generation:resourceDigest,authorityDigest:'4'.repeat(64),headDigest:'5'.repeat(64),
    digest:'6'.repeat(64),epoch,index:'3',revision:'1'};
  const image={to,ciphertext:require('node:crypto').randomBytes(220000).toString('base64')};
  await store().putIfAbsent(to,image);
  await store().putIfAbsent(to,{to,ciphertext:receipt.ciphertext});
  assert.deepEqual(await store().read(to),image);
  await assert.rejects(store().read({...to,index:'5'}));
  await store().payloadStore.putIfAbsent(receipt.handle,receipt.ciphertext);
  assert.equal(await store().payloadStore.read(receipt.handle),receipt.ciphertext);
  await assert.rejects(store().payloadStore.putIfAbsent(receipt.handle,'invalid'));
  await assert.rejects(createJournalStore({...opts,reserve:()=>false,verifyRetained:()=>true}).read(to));
  const first={provider,epoch,revision:epoch,namespace,resourceDigest};
  const second={...first,revision:String(BigInt(epoch)+1n)};
  const a=createNativeProvider(opts);
  assert.equal(await a.readReceipt(first,receipt.handle),null);
  const pages=Object.keys(schemas).map(name=>statements(dialect,name).page(null,1));
  assert.equal((await a.read(first,pages)).length,18);
  const before=await a.capture(first,()=>true);
  assert.equal(before.rows.size,18);
  await assert.rejects(a.capture(first,()=>false));
  const writes=operations(provider,b=>a.apply(first,b,receipt));
  assert.equal(Object.keys(writes).length,68);
  for(const mismatch of [{provider:'unknown'},{epoch:'1'},{revision:'0'},{resourceDigest:namespace},{namespace:resourceDigest}]){
    await assert.rejects(a.apply({...first,...mismatch},[pages[0]],receipt));
  }
  await assert.rejects(a.apply(first,[{sql:'DELETE FROM nonexistent',params:[]}],receipt));
  assert.equal(await a.readReceipt(first,receipt.handle),null);
  await writes.savePreferences({scope:namespace,data:JSON.stringify({test:true})});
  const reopened=createNativeProvider(opts);
  assert.deepEqual(await reopened.readReceipt(second,receipt.handle),{...receipt,revision:second.revision});
  await assert.rejects(reopened.read(first,pages));
  await assert.rejects(reopened.capture(first,()=>true));
  const after=await reopened.capture(second,()=>true);
  assert.notEqual(after.digest,before.digest);
  assert.equal(after.count,1);
  const {createOwnerRuntime}=require('./cloud-native-owner-runtime');
  const crypto=require('node:crypto');
  const h=x=>crypto.createHash('sha256').update(x).digest('hex');
  const pin={...second,digest:after.digest,index:'7',headDigest:h('journal'),uncertaintyMs:1000,commitMarginMs:2000};
  for(const field of ['generation','authorityDigest','qualificationDigest','journalResourceDigest','deploymentDigest','verificationKeyDigest','journalKeyDigest'])pin[field]=h(field);
  let unavailable=1,clock=Date.now(),revision=second.revision;
  const validators=[0,1,2].map(i=>{
    const pair=crypto.generateKeyPairSync('ed25519');
    return {publicKey:pair.publicKey.export({format:'pem',type:'spki'}),read:async request=>{
      if(i<unavailable)throw Error('offline');
      const {digest,index,headDigest}=pin;
      return {revision,digest,index,headDigest,signature:crypto.sign(null,Buffer.from(JSON.stringify([request,revision,digest,index,headDigest])),pair.privateKey).toString('base64url')};
    }};
  });
  const deny=()=>assert.fail('no writer or external election expected');
  const retention=require('./cloud-native-journal-recovery').createRecoveryRetention({key:crypto.randomBytes(32),
    loadBase:deny,putIfAbsent:deny,read:deny,verifyPin:deny,budget:deny});
  const options={pin,validators,provider:reopened,retention,openLog:deny,authorize:()=>true,requestContext:deny,budget:()=>true,clock:()=>clock};
  const owner=createOwnerRuntime(options);
  const get=()=>owner.invoke('loadPreferences',[],{scope:namespace});
  await owner.refresh();
  assert.equal(owner.status().state,'verified');
  unavailable=3;
  assert.equal((await get())[0].scope,namespace);
  await assert.rejects(createOwnerRuntime(options).refresh());
  clock+=60000;await assert.rejects(get());
  assert.equal(owner.status().state,'protected');
  clock-=60001;await assert.rejects(owner.refresh());assert.equal(owner.status().state,'closed');
  clock=Date.now();unavailable=0;revision=first.revision;
  await assert.rejects(createOwnerRuntime(options).refresh());
  await assert.rejects(reopened.apply({...second,validFrom:1,validThrough:2},[pages[0]],{...receipt,handle:h('expired')}));
  assert.equal(await reopened.readReceipt(second,h('expired')),null);
  const remove=[{sql:'DELETE FROM ytmr_ops_prefs_v1',params:[]}];
  await assert.rejects(reopened.read(second,remove));
  await assert.rejects(reopened.apply(second,remove,receipt));
  const read=operations(provider,b=>reopened.read(second,b));
  const {createNativeNamedJournal}=require('./cloud-native-named-journal');
  const journal=createNativeNamedJournal({providers:{[provider]:reopened},serialize:fn=>fn(),
    select:()=>second,authorize:()=>true,openLog:()=>assert.fail('unexpected journal access')});
  const services=journal.bindServices({pcCode:()=>'',calendarSecure:()=>false,
    verifyExistingSchema:()=>true,requestContext:()=>({scope:namespace})});
  assert.equal(Object.keys(services).filter(k=>k!=='rawQuery').length,9);
  await assert.rejects(services.rawQuery('SELECT 1'),/disabled/);
  assert.deepEqual((await journal.invoke('loadPreferences',[],{scope:namespace})).map(r=>r.scope),[namespace]);
  await assert.rejects(journal.invoke('savePreferences',[{scope:namespace,data:'{}'}],{scope:namespace}),/unconfirmed/);
  assert.deepEqual((await read.loadPreferences()).map(r=>r.scope),[namespace]);
});
