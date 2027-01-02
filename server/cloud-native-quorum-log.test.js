'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {PGlite}=require('@electric-sql/pglite');
const {localWireTransport}=require('./cloud-local-named-wire-fixture');
const {createJournalStore,journalStoreDDL}=require('./cloud-native-journal-store');
const {createQuorumLog,membershipDigest}=require('./cloud-native-quorum-log');
const {createNativeWriteLogSlot,nativeWriteLogKeyDigest,nativeWriteLogNamespace,quorumGrantSubject}=require('./cloud-native-write-log-protocol');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
test('signed SQL slots survive one outage with distinct remaining supplier groups and process restart without DO',async t=>{
 const key=crypto.randomBytes(32).toString('hex'),keys=crypto.generateKeyPairSync('ed25519');
 const verificationKey=keys.publicKey.export({type:'spki',format:'pem'});
 const verificationKeyDigest=sha(keys.publicKey.export({type:'spki',format:'der'}));
 let at=Date.now();
 const sign=(kind,subjectDigest)=>{
  const body=JSON.stringify({version:1,kind,subjectDigest,issuedAt:at-1,expiresAt:at+30000});
  return {body,signature:crypto.sign(null,Buffer.from(body),keys.privateKey).toString('base64url')};
 };
 const unavailable=new Set(),all=[];
 for(const provider of ['Neon','Supabase','Cloudflare D1','Turso']){
  const pg=all.length<2,db=pg?new PGlite():new DatabaseSync(':memory:');
  t.after(()=>db.close());await db.exec(journalStoreDDL);
  const opts={provider,reserve:()=>!unavailable.has(provider),verifyRetained:()=>false};
  if(pg)opts.transaction=fn=>db.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows));
  else if(provider==='Turso'){
   const local=localWireTransport('turso',db);
   opts.env={TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'fixture'};
   opts.fetchImpl=async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await local(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]});
  }else opts.binding=localWireTransport('d1',db);
  all.push({db,opts,provider,resourceDigest:sha(provider),store:createJournalStore(opts)});
 }
 for(const owner of all){
  const members=all.filter(x=>x!==owner),authorityNamespace=sha('authority-'+owner.provider);
  const deploymentDigest=sha('fixture-'+owner.provider),generation=sha('generation'),authorityDigest=sha('active');
  const namespace=nativeWriteLogNamespace(deploymentDigest);
  const raw=JSON.stringify({version:1,kind:'native-independent-app-log-baseline-v1',namespace,generation,index:'1',authorityDigest,checkpointDigest:sha('base')});
  const retainedHead={index:'1',authorityDigest,headDigest:sha(raw),raw};
  const binding={version:1,deploymentDigest,generation,authorityDigest,ownerProvider:owner.provider,ownerResourceDigest:owner.resourceDigest,
   ownerEpoch:'2',journalDomain:'SQL quorum',journalResourceDigest:membershipDigest(authorityNamespace,members),journalKeyDigest:nativeWriteLogKeyDigest(key),
   scope:sha('scope'),operationId:crypto.randomUUID(),readAt:at,acceptedAt:at};
  const namedBatch={name:'savePreferences',ordinal:0,baseRevision:'8',statementDigest:sha('stmt'),parameters:[['private']]};
  const grantProof=sign('native-named-batch-grant-quorum-v1',quorumGrantSubject(binding,key,namedBatch,retainedHead));
  const options={binding,namedBatch,key,retainedHead,verificationKey,verificationKeyDigest,grantProof,now:()=>at};
  let latest=retainedHead,rewound=false;
  const open=()=>{
   const slot=createNativeWriteLogSlot(options);
   return createQuorumLog({slot,authorityNamespace,members,now:()=>at,readLatestPinProof:({observedHead})=>{
    if(!rewound&&BigInt(observedHead.index)>BigInt(latest.index))latest=observedHead;
    return {head:latest,proof:sign('native-write-log-latest-pin-v1',slot.latestPinSubject(latest))};
   }});
  };
  assert.throws(()=>createNativeWriteLogSlot({...options,namedBatch:{...namedBatch,name:'revokeDevice'}}));
  assert.throws(()=>membershipDigest(authorityNamespace,[members[0],members[0],members[1]]));
  unavailable.clear();
  const other=members.find(x=>!['Supabase','Turso'].includes(x.provider));
  if(members.some(x=>x.provider==='Supabase')&&members.some(x=>x.provider==='Turso')){
   unavailable.add(other.provider);await assert.rejects(open().admit());unavailable.clear();
  }
  const failed=members.find(x=>['Supabase','Turso'].includes(x.provider)).provider;
  unavailable.add(failed);unavailable.add(other.provider);
  await assert.rejects(open().admit());
  unavailable.delete(other.provider);
  const replicas=require('./cloud-native-quorum-log').createQuorumRetentionStore({authorityNamespace,members,binding});
  const to={namespace:authorityNamespace,generation,authorityDigest,epoch:'2',revision:'9',index:'3',digest:sha('data'),headDigest:sha('terminal')};
  const ciphertext=crypto.randomBytes(256).toString('base64');
  await replicas.putIfAbsent(to,{to,ciphertext});
  const id=sha('chunk'+owner.provider);
  await replicas.payloadStore.putIfAbsent(id,ciphertext);
  unavailable.clear();
  const retry=crypto.randomBytes(256).toString('base64');
  await replicas.putIfAbsent(to,{to,ciphertext:retry});
  await replicas.payloadStore.putIfAbsent(id,retry);
  assert.equal(await replicas.payloadStore.read(id),ciphertext);
  assert.equal((await replicas.read(to)).ciphertext,ciphertext);
  unavailable.add(failed);unavailable.add(other.provider);
  await assert.rejects(replicas.read(to));
  await assert.rejects(replicas.payloadStore.read(id));
  unavailable.delete(other.provider);
  const first=await open().admit(),log=open(),again=await log.admit();
  assert.deepEqual(first.intentHead,again.intentHead);
  assert(!again.intentHead.raw.includes('private'));
  await assert.rejects(log.finalize(first.admission,{}));
  const receipt=log.slot.batchReceipt(again.intentHead);
  const done=await log.finalize(again.admission,receipt);
  assert.deepEqual(await open().admit(),done);
  unavailable.add(other.provider);await assert.rejects(log.confirmResult());
  unavailable.clear();
  assert.deepEqual(await log.confirmResult(),done);
  const pin=latest;rewound=true;latest=retainedHead;await assert.rejects(log.confirmResult());latest=pin;rewound=false;
  await exerciseOwner({owner,members,key,verificationKey,verificationKeyDigest});
  at+=30001;await assert.rejects(log.confirmResult());
 }
});

async function exerciseOwner({owner,members,key}){
 const {provider,resourceDigest,opts,db}=owner;
 const {nativeProviderMigration,createNativeProvider}=require('./cloud-native-provider');
 const namespace=sha('ns'+provider),generation=sha('g'+provider),authorityDigest=sha('active'+provider);
 const deploymentDigest=sha('app'+provider),logNamespace=nativeWriteLogNamespace(deploymentDigest);
 const schema=provider==='Cloudflare D1'||provider==='Turso'?require('./cloud-portable').migration(undefined,provider==='Turso'?'turso':'d1'):
   require('./cloud-portable-recovery').postgresRecoveryMigration();
 for(const {sql} of [...schema,...nativeProviderMigration(provider)])await db.exec(sql);
 await db.exec("INSERT INTO ytmr_native_owner_binding VALUES (1,'"+namespace+"','"+provider+"','"+resourceDigest+"')");
 await db.exec("UPDATE "+require('./cloud-sqlite-fence').GUARD+" SET phase='active',epoch=2");
 const lease={provider,resourceDigest,namespace,epoch:'2',revision:'0'};
 const base=await createNativeProvider(opts).capture(lease,()=>true);
 const raw=JSON.stringify({version:1,kind:'native-independent-app-log-baseline-v1',namespace:logNamespace,generation,index:'1',authorityDigest,checkpointDigest:base.digest});
 const floor={index:'1',authorityDigest,headDigest:sha(raw),raw};
 const pair=crypto.generateKeyPairSync('ed25519');
 const pin={...lease,generation,authorityDigest,deploymentDigest,qualificationDigest:sha('qualified'),index:'1',headDigest:floor.headDigest,
  digest:base.digest,verificationKeyDigest:sha(pair.publicKey.export({type:'spki',format:'der'})),
  journalKeyDigest:nativeWriteLogKeyDigest(key),journalResourceDigest:membershipDigest(namespace,members),uncertaintyMs:1000,commitMarginMs:1000};
 let latest=floor,checkpoint=pin,moving=false;
 const validators=[1,2,3].map(()=>{
  const keys=crypto.generateKeyPairSync('ed25519');
  return {publicKey:keys.publicKey.export({type:'spki',format:'pem'}),transfer:request=>{
   if(!moving)throw Error('old writer still active');
   return crypto.sign(null,Buffer.from(JSON.stringify(request)),keys.privateKey).toString('base64url');
  },read:request=>{
   const {revision,digest,index,headDigest}=checkpoint;
   const signature=crypto.sign(null,Buffer.from(JSON.stringify([request,revision,digest,index,headDigest])),keys.privateKey).toString('base64url');
   return {revision,digest,index,headDigest,signature};
  }};
 });
 const at=Date.now();
 const sign=(kind,subjectDigest)=>{
  const body=JSON.stringify({version:1,kind,subjectDigest,issuedAt:at-1,expiresAt:at+120000});
  return {body,signature:crypto.sign(null,Buffer.from(body),pair.privateKey).toString('base64url')};
 };
 const journal={domain:'SQL quorum',key,members,verificationKey:pair.publicKey.export({type:'spki',format:'pem'}),
  loadBase:()=>({data:base,digest:base.digest}),verifyPin:p=>{
   if(p.headDigest===floor.headDigest)return true;
   if(p.headDigest!==latest.headDigest)return false;
   checkpoint=p;return true;
  },resolveSlot:()=>({readAt:at,acceptedAt:at,retainedHead:floor,baseRevision:'0'}),
  readGrant:({subjectDigest})=>sign('native-named-batch-grant-quorum-v1',subjectDigest),
  readLatestPinProof:({observedHead,grantSubjectDigest})=>{
   if(BigInt(observedHead.index)>BigInt(latest.index))latest=observedHead;
   const {index,authorityDigest,headDigest}=latest,kind='native-write-log-latest-pin-v1';
   return {head:latest,proof:sign(kind,sha(JSON.stringify({kind,grantSubjectDigest,namespace:logNamespace,generation,head:{index,authorityDigest,headDigest}})))};
  }};
 // Inject a lost response strictly after the real PostgreSQL transaction
 // has committed. The retry must drain the authenticated receipt and image
 // without replaying SQL or fabricating the lost RETURNING rows.
 let loseResponse=provider==='Neon',lost=false,applies=0;
 const transport=loseResponse?{...opts,transaction:async fn=>{
  let writesNativeReceipt=false;
  const result=await opts.transaction(query=>fn(async(sql,params)=>{
   if(/INSERT INTO ytmr_native_operation_receipts/.test(sql))writesNativeReceipt=true;
   return query(sql,params);
  }));
  if(writesNativeReceipt){applies++;if(loseResponse){loseResponse=false;lost=true;throw Error('lost committed native response');}}
  return result;
 }}:opts;
 const scope=sha('calendar'),effects=[{name:'saveCalendar',id:crypto.randomUUID()}];
 const retainedIdentity=new Map(),requestIdentity=loseResponse?require('./cloud-native-request-identity').createDurableRequestIdentity({key:crypto.randomBytes(32),namespace,authorize:()=>true,budget:()=>true,
  store:{putIfAbsent:(id,body)=>{if(!retainedIdentity.has(id))retainedIdentity.set(id,body);},read:id=>retainedIdentity.get(id),verifyRetained:({id,digest})=>sha(retainedIdentity.get(id))===digest}}):null;
 const plan=requestIdentity?await requestIdentity.prepare({scope,requestId:crypto.randomUUID(),effects:[{name:'saveCalendar',args:[{room_key:scope,at_ms:String(at),data:require('./cloud-portable').canonicalJson(JSON.stringify({at,events:[]}))}]}]}):null;
 const config={pin,validators,transports:{[provider]:{...transport,resourceDigest}},journal,authorize:()=>true,budget:()=>true,requestIdentity};
 for(let i=0;i<2;i++){
  const host=require('./cloud-native-service-runtime').createNativeServiceRuntime(config);
  const services=host.bindServices({pcCode:()=>null,calendarSecure:()=>true});
  const save=()=>services.cloudCalendar.writeSnapshot(scope,{at,events:[]});
  await assert.rejects(save());
  if(provider==='Neon'){
   if(i===0){
    // Even a caller incorrectly swallowing the real service rejection cannot
    // turn the prepared ingress into a successful application response.
    await assert.rejects(host.runPrepared(plan,async()=>{try{await save();}catch{}return true;}));
    assert.equal(lost,true);assert.equal(applies,1);
   }
   else{
    await assert.rejects(host.runPrepared(plan,save),{code:'NATIVE_COMMITTED_REPLY_UNAVAILABLE'});
    assert.equal(checkpoint.revision,'1');
    assert.equal(applies,1);
    // Refresh and read under the advanced independently witnessed head.
    await host.refresh();
    assert.equal(host.status().state,'verified');
    assert.equal(host.status().revision,'1');
   }
  }else{
   await host.run(scope,effects,save);
   assert.equal(host.status().revision,'1');
  }
  host.close();
 }

 const {createNativeFleet,rankSuccessors}=require('./cloud-native-fleet');
 const initial={...pin,...checkpoint};
 const replacement={...initial,epoch:'3',authorityDigest:sha('next authority')};
 const measurement={provider,resourceDigest,health:'healthy',quotaSource:'provider',quotaVerified:true,checkedAt:Date.now(),
  remainingFraction:.9,latencyMs:100,transferCost:{epoch:'2',digest:initial.digest,revision:'1',observedAt:Date.now(),fraction:.05}};
 const candidates=[{pin:replacement,measurement}];
 assert.deepEqual(rankSuccessors(initial,candidates,Date.now()+60000),[]);
 const fleet=createNativeFleet({initial,validators,configuration:()=>config,discover:()=>candidates,
   serviceOptions:{pcCode:()=>null,calendarSecure:()=>true}});
 await assert.rejects(fleet.tick());
 assert.equal(fleet.status().epoch,'2');
 await db.exec("UPDATE "+require('./cloud-sqlite-fence').GUARD+" SET epoch=3 WHERE epoch=2 AND revision=1");
 moving=true;
 assert.equal(await fleet.run(scope,[],async services=>typeof services.cloudDevices.lookup),'function');
 assert.equal(fleet.status().epoch,'3');
 assert.equal(fleet.status().state,'verified');
 fleet.close();
 await assert.rejects(fleet.tick());
}
