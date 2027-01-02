'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {createJournalStore,journalStoreDDL}=require('./cloud-native-journal-store');
const {localWireTransport}=require('./cloud-local-named-wire-fixture');
const {nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const {sealJournalKey,createJournalKeyEscrow}=require('./cloud-journal-key-escrow');
const h=x=>crypto.createHash('sha256').update(x).digest('hex');
const pair=type=>{const p=crypto.generateKeyPairSync(type);return {...p,pem:p.publicKey.export({type:'spki',format:'pem'}),id:h(p.publicKey.export({type:'spki',format:'der'}))};};
const sign=(p,body)=>({body,signature:crypto.sign(null,Buffer.from(body),p.privateKey).toString('base64url')});
test('exact same encrypted key independently restored from each single surviving store, never another DB or plaintext copy',async t=>{
 const original=crypto.randomBytes(32),custody=pair('x25519'),otherCustody=pair('x25519'),signer=pair('ed25519'),outsider=pair('ed25519');
 t.after(()=>original.fill(0));
 const keyDigest=nativeWriteLogKeyDigest(original.toString('hex')),deploymentDigest=h('isolated deployment');
 const encoded=sealJournalKey({key:original,deploymentDigest,custodyPublicKey:custody.pem,custodyKeyDigest:custody.id,custodyEpoch:'1'});
 assert.equal(original.length,32);
 assert(!Buffer.from(encoded,'base64').includes(original));
 const envelope=JSON.parse(Buffer.from(encoded,'base64').toString());
 const {version,kind,journalKeyDigest,custodyKeyDigest,custodyEpoch}=envelope;
 assert.equal(journalKeyDigest,keyDigest);
 const resources=['Neon','Supabase','Cloudflare D1','Turso'].map(provider=>({provider,resourceDigest:h('test '+provider)}));
 const manifest=JSON.stringify({version,kind,deploymentDigest,journalKeyDigest,custodyKeyDigest,custodyEpoch,envelopeDigest:h(encoded),resources});
 let available=new Set(resources.map(r=>r.provider)),mode='valid',at=Date.now(),m=1000,unwrapped=0,consumed=0,custodian=custody.privateKey;
 const seen=[];
 const stores=resources.map(r=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(journalStoreDDL);
  const reserve=()=>{seen.push(r.provider);return available.has(r.provider);};
  const opts={...r,reserve,verifyRetained:()=>true};
  if(r.provider==='Neon'||r.provider==='Supabase'){
   opts.transaction=fn=>fn(async(sql,args)=>db.prepare(sql.replace(/\$(\d+)/g,'?$1')).all(...args));
  }else if(r.provider==='Cloudflare D1')opts.binding=localWireTransport('d1',db);
  else{
   const local=localWireTransport('turso',db);opts.env={TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'synthetic'};
   opts.fetchImpl=async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await local(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]});
  }
  return {db,store:createJournalStore(opts),provider:r.provider};
 });
 const options={manifestEnvelope:sign(signer,manifest),expectedManifestDigest:h(manifest),verificationKey:signer.pem,verificationKeyDigest:signer.id,
  expectedDeploymentDigest:deploymentDigest,expectedJournalKeyDigest:keyDigest,expectedCustodyKeyDigest:custody.id,expectedCustodyEpoch:'1',
  readCurrentAuthorization:req=>{
   if(mode==='wrong')return sign(outsider,JSON.stringify(req));
   if(mode==='replay')return sign(signer,JSON.stringify({...req,nonce:h('old')}));
   if(mode==='expired')m+=30001;
   return sign(signer,JSON.stringify(req));
  },getRecoveryPrivateKey:()=>{unwrapped++;return custodian;},clock:()=>at,elapsed:()=>m};
 const escrow=createJournalKeyEscrow(options);
 const consume=key=>{assert.deepEqual(key,original);consumed++;return true;};
 for(const {store,db,provider} of stores){
  assert.deepEqual(await escrow.publish(store,encoded),{status:'encrypted_copy_verified',provider,productionEligible:false});
  const rows=db.prepare('SELECT body FROM ytmr_native_journal_objects').all();
  assert.deepEqual(rows.map(r=>r.body),[encoded]);
 }
 for(const {store,provider} of stores){
  available=new Set([provider]);seen.length=0;
  const result=await escrow.restore(store,consume);
  assert.equal(result.status,'key_identity_verified');assert.equal(result.authorityGranted,false);
  assert.deepEqual([...new Set(seen)],[provider]);
 }
 assert.equal(consumed,4);assert.equal(unwrapped,4);
 const {store,db}=stores[0];available=new Set([stores[0].provider]);
 for(const bad of ['wrong','replay','expired']){
  mode=bad;seen.length=0;
  await assert.rejects(escrow.restore(store,consume));assert.equal(seen.length,0);
 }
 mode='valid';
 custodian=otherCustody.privateKey;
 await assert.rejects(escrow.restore(store,consume));assert.equal(consumed,4);
 custodian=custody.privateKey;
 db.prepare("UPDATE ytmr_native_journal_objects SET body=?").run(encoded.slice(0,-4)+'AAAA');
 await assert.rejects(escrow.restore(store,consume));assert.equal(consumed,4);
 assert.throws(()=>createJournalKeyEscrow({...options,expectedManifestDigest:h('old manifest')}));
 assert.throws(()=>createJournalKeyEscrow({...options,expectedCustodyEpoch:'2'}));
 assert.throws(()=>createJournalKeyEscrow({...options,manifestEnvelope:sign(outsider,manifest)}));
 await assert.rejects(escrow.restore({...store},consume));assert.equal(consumed,4);
});
