'use strict';
// Reuse the existing operation assertions against native transactions on
// disposable local databases. Synthetic receipt bytes exercise uniqueness
// and readback only. No external grant, signature or hosted certification.
const {randomBytes}=require('node:crypto');
const {createNativeProvider,nativeProviderMigration}=require('./cloud-native-provider');
const {localWireTransport}=require('./cloud-local-named-wire-fixture');
const {GUARD}=require('./cloud-sqlite-fence');
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
const enabled=process.env.YTMR_LOCAL_NATIVE_COVERAGE==='1';
async function nativeRun(db,provider){
 const opts={provider},ns='1'.repeat(64),resource='2'.repeat(64);
 if(provider==='Cloudflare D1')opts.binding=localWireTransport('d1',db);
 else if(provider==='Turso'){
  const send=localWireTransport('turso',db);
  opts.env={TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'fixture'};
  opts.fetchImpl=async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await send(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]});
 }else opts.transaction=fn=>db.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows));
 for(const {sql} of nativeProviderMigration(provider))await db.exec(sql);
 await db.exec("INSERT INTO ytmr_native_owner_binding VALUES (1,'"+ns+"','"+provider+"','"+resource+"')");
 await db.exec("UPDATE "+GUARD+" SET phase='active',epoch=42");
 const adapter=createNativeProvider(opts);
 let revision=0,tail=Promise.resolve();
 return (batch,failAt)=>{
  const name=context.getStore();
  const next=tail.then(async()=>{
   const lease={provider,namespace:ns,resourceDigest:resource,epoch:'42',revision:String(revision)};
   if(name&&!require('./cloud-native-named-journal').mutations.includes(name))return adapter.read(lease,batch);
   const receipt={handle:randomBytes(32).toString('hex'),ciphertext:randomBytes(40).toString('base64')};
   const work=batch.map((s,i)=>i===failAt?{sql:'DELETE FROM missing_synthetic_table',params:[]}:s);
   const rows=await adapter.apply(lease,work,receipt);
   const saved=await adapter.readReceipt({...lease,revision:String(++revision)},receipt.handle);
   require('node:assert/strict').deepEqual(saved,{...receipt,revision:String(revision)});
   return rows;
  });
  tail=next.catch(()=>{});return next;
 };
}
module.exports={enabled,context,nativeRun};
