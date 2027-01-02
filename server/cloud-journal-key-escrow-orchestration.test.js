'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createJournalStore,journalStoreDDL}=require('./cloud-native-journal-store');
const {localWireTransport}=require('./cloud-local-named-wire-fixture');
const {nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const {createEscrowOrchestration}=require('./cloud-journal-key-escrow-orchestration');
const h=x=>crypto.createHash('sha256').update(x).digest('hex');
const pair=type=>{const p=crypto.generateKeyPairSync(type);return {...p,pem:p.publicKey.export({type:'spki',format:'pem'}),id:h(p.publicKey.export({type:'spki',format:'der'}))};};
const sign=(p,body)=>({body,signature:crypto.sign(null,Buffer.from(body),p.privateKey).toString('base64url')});
test('signed enrollment, exact resumable ciphertext, only eligible stores; separate unwrap proof restores from sole verified copy without external ciphertext',async t=>{
 const original=crypto.randomBytes(32),recipient=pair('x25519'),verifier=pair('ed25519'),unwrap=pair('ed25519'),other=pair('x25519');
 t.after(()=>original.fill(0));
 let now=Date.now(),mono=100,permit=true,unwrapMode='valid',used=0;
 const resources=['Neon','Supabase','Cloudflare D1','Turso'].map(provider=>({provider,resourceDigest:h(provider)}));
 const enrollment={version:1,kind:'ytmr-journal-key-escrow-enrollment-v1',namespace:h('namespace'),deploymentDigest:h('deployment'),
  journalKeyDigest:nativeWriteLogKeyDigest(original.toString('hex')),custodyKeyDigest:recipient.id,custodyEpoch:'7',resources,
  eligible:['Neon','Cloudflare D1'],issuedAt:now,prepareUntil:now+60000};
 const body=JSON.stringify(enrollment),options={enabled:true,enrollmentEnvelope:sign(verifier,body),expectedEnrollmentDigest:h(body),
  expectedNamespace:enrollment.namespace,expectedDeploymentDigest:enrollment.deploymentDigest,expectedJournalKeyDigest:enrollment.journalKeyDigest,
  expectedCustodyKeyDigest:recipient.id,expectedCustodyEpoch:'7',custodyPublicKey:recipient.pem,verificationKey:verifier.pem,verificationKeyDigest:verifier.id,
  unwrapVerificationKey:unwrap.pem,unwrapVerificationKeyDigest:unwrap.id,clock:()=>now,elapsed:()=>mono,
  readCurrentAuthorization:req=>permit?sign(verifier,JSON.stringify(req)):true,
  readUnwrapAuthorization:req=>{used++;return unwrapMode==='wrong'?sign(verifier,JSON.stringify(req)):
   unwrapMode==='replay'?sign(unwrap,JSON.stringify({...req,nonce:h('old nonce')})):sign(unwrap,JSON.stringify(req));}};
 assert.throws(()=>createEscrowOrchestration({...options,enabled:false}));
 assert.throws(()=>createEscrowOrchestration({...options,expectedNamespace:h('another namespace')}));
 assert.throws(()=>createEscrowOrchestration({...options,unwrapVerificationKey:verifier.pem,unwrapVerificationKeyDigest:verifier.id}));
 let available=new Set(['Neon','Cloudflare D1']),seen=[];
 const stores=resources.slice(0,3).map(r=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(journalStoreDDL);
  const opts={...r,reserve:()=>{seen.push(r.provider);return available.has(r.provider);},verifyRetained:()=>true};
  if(r.provider==='Cloudflare D1')opts.binding=localWireTransport('d1',db);
  else opts.transaction=fn=>fn(async(sql,args)=>db.prepare(sql.replace(/\$(\d+)/g,'?$1')).all(...args));
  return {db,store:createJournalStore(opts)};
 });
 const o=createEscrowOrchestration(options),candidate=o.prepareConfiguredKey(original);
 assert(!Buffer.from(candidate.ciphertext,'base64').includes(original));
 assert.throws(()=>o.prepareConfiguredKey(original));
 const pinned={manifestEnvelope:sign(verifier,candidate.manifestBody),expectedManifestDigest:h(candidate.manifestBody)};
 assert.throws(()=>o.resume({...pinned,candidate:{...candidate,ciphertext:candidate.ciphertext+'A'}}));
 const pub=o.resume({...pinned,candidate});
 permit=false;await assert.rejects(pub.publishTo(stores[0].store));assert.deepEqual(seen,[]);permit=true;
 await assert.rejects(pub.publishTo(stores[1].store));assert.deepEqual(seen,[]);
 for(const index of [0,2])assert.equal((await pub.publishTo(stores[index].store)).status,'encrypted_copy_verified');
 o.close();
 // Restart can resume exact prepared ciphertext even after preparation
 // window; cannot generate another envelope through the expired enrollment.
 now+=61000;mono+=61000;
 const restarted=createEscrowOrchestration(options),resume=restarted.resume({...pinned,candidate});
 assert.throws(()=>restarted.prepareConfiguredKey(original));
 await resume.publishTo(stores[0].store);
 for(const index of [0,2]){
  const {db}=stores[index];assert.deepEqual(db.prepare('SELECT body FROM ytmr_native_journal_objects').all().map(r=>r.body),[candidate.ciphertext]);
 }
 // No external ciphertext passed to recovery: only authenticated pins.
 const recovery=restarted.openRecovery(pinned),consume=material=>{assert.deepEqual(material,original);return true;};
 available=new Set(['Cloudflare D1']);seen=[];
 await assert.rejects(recovery.restoreFrom(stores[2].store,{recipientPrivateKey:other.privateKey,consume}));assert.deepEqual(seen,[]);
 for(const mode of ['wrong','replay']){
  unwrapMode=mode;await assert.rejects(recovery.restoreFrom(stores[2].store,{recipientPrivateKey:recipient.privateKey,consume:()=>assert.fail('unapproved unwrap')}));
 }
 unwrapMode='valid';
 const result=await recovery.restoreFrom(stores[2].store,{recipientPrivateKey:recipient.privateKey,consume});
 assert.equal(result.status,'key_identity_verified');assert.equal(result.authorityGranted,false);
 assert.deepEqual([...new Set(seen)],['Cloudflare D1']);assert.equal(used,3);
});
