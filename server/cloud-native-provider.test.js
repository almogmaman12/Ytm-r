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
  const first={provider,epoch,revision:epoch,namespace,resourceDigest};
  const second={...first,revision:String(BigInt(epoch)+1n)};
  const a=createNativeProvider(opts);
  assert.equal(await a.readReceipt(first,receipt.handle),null);
  const pages=Object.keys(schemas).map(name=>statements(dialect,name).page(null,1));
  assert.equal((await a.read(first,pages)).length,18);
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
