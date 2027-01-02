'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {DatabaseSync}=require('node:sqlite');
const {createNativeFleetAdmission}=require('./cloud-native-fleet-admission');
const {nativeProviderMigration,createNativeProvider}=require('./cloud-native-provider');
const {createJournalStore,journalStoreIdentity}=require('./cloud-native-journal-store');
const {nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const keys=()=>{const k=crypto.generateKeyPairSync('ed25519');return {...k,pem:k.publicKey.export({type:'spki',format:'pem'}),digest:hash(k.publicKey.export({type:'spki',format:'der'}))};};
const signed=(k,v)=>{const body=JSON.stringify(v);return {body,signature:crypto.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
async function fixture(t,{layout=null}={}){
 let at=Date.now(),readAdmissionCalls=0,constructs=0,transactions=0,probes=0,transfers=0,validatorReads=0,journalCalls=0,elapsedOffset=0;
 let proofMode='valid',budget=true,reachable=true,discoverEnabled=false,voteModes=['valid','valid','valid'];
 const namespace=hash('namespace'),deploymentDigest=hash('deployment'),resourceDigest=hash('exact owner'),generation=hash('generation'),journalResourceDigest=hash('DO'),qualificationDigest=hash('qualification');
 const verifier=keys(),admissionSigner=keys(),outsider=keys();
 const journalKey=crypto.randomBytes(32).toString('hex'),journalKeyDigest=nativeWriteLogKeyDigest(journalKey);
 const db=new PGlite(),storeDb=new DatabaseSync(':memory:');
 t.after(()=>{storeDb.close();return db.close();});
 const transaction=fn=>{transactions++;return db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows));};
 for(const {sql} of [...require('./cloud-portable-recovery').postgresRecoveryMigration(),...nativeProviderMigration('Neon')])await db.exec(sql);
 await db.query('INSERT INTO ytmr_native_owner_binding VALUES (1,$1,$2,$3)',[namespace,'Neon',resourceDigest]);
 await db.exec("UPDATE "+require('./cloud-sqlite-fence').GUARD+" SET phase='active',epoch=2");
 if(layout)await db.query('INSERT INTO ytmr_phone_layout_v1(room,layout,updated) VALUES ($1,$2::jsonb,$3)',[hash('verified room'),JSON.stringify(layout),'9007199254740993']);
 const initialLease={namespace,provider:'Neon',resourceDigest,epoch:'2',revision:'0'};
 const base=await createNativeProvider({provider:'Neon',transaction}).capture(initialLease,()=>true);
 const initial={...initialLease,deploymentDigest,generation,authorityDigest:hash('current authority'),digest:base.digest,index:'1',headDigest:hash('current head'),
  qualificationDigest,journalResourceDigest,verificationKeyDigest:verifier.digest,journalKeyDigest,uncertaintyMs:1000,commitMarginMs:1000};
 const validators=[1,2,3].map((_,i)=>{
  const k=keys();return {publicKey:k.pem,read:request=>{
   validatorReads++;if(!reachable)throw Error('test authority unavailable');
   const mode=voteModes[i];
   if(mode==='unavailable')throw Error('test authority unavailable');
   let {revision,digest,index,headDigest}=initial;
   if(mode==='higher'){revision=String(BigInt(revision)+1n);index=String(BigInt(index)+2n);digest=hash('higher owner floor');headDigest=hash('higher owner head');}
   if(mode==='fork')headDigest=hash('conflicting owner head');
   const signature=crypto.sign(null,Buffer.from(JSON.stringify([request,revision,digest,index,headDigest])),k.privateKey).toString('base64url');
   return {revision,digest,index,headDigest,signature};
  },transfer:()=>{transfers++;throw Error('forbidden transfer');}};
 });
 const profile={provider:'Neon',resourceDigest,qualificationDigest,journalDomain:'Cloudflare DO',journalResourceDigest,verificationKeyDigest:verifier.digest,
   journalKeyDigest,custodyDigest:hash('custody'),budgetDigest:hash('quota'),retentionResourceDigest:hash('encrypted retention')};
 const deployment={namespace,deploymentDigest,releaseDigest:hash('release'),hostedEvidenceDigest:hash('hosted evidence fixture only'),
   legacyRetirementDigest:hash('retirement fixture only'),profiles:[profile]};
 // This store is initialized locally only. None of its methods is invoked
 // during the read-only proof; no app/DO traffic leaves this process.
 const makeStore=resourceDigest=>createJournalStore({provider:'Cloudflare D1',resourceDigest,binding:require('./cloud-local-named-wire-fixture').localWireTransport('d1',storeDb),reserve:()=>false,verifyRetained:()=>false});
 const store=makeStore(profile.retentionResourceDigest);
 const forbidden=()=>{journalCalls++;throw Error('Unexpected journal write');};
 const configuration=p=>{
  constructs++;
  return {transports:{[p.provider]:{transaction,resourceDigest}},journal:{domain:'Cloudflare DO',key:journalKey,verificationKey:verifier.pem,
   store,doTransport:{appPin:{journalResourceDigest,journalKeyDigest,grantVerifierDigest:verifier.digest}},loadBase:forbidden,verifyPin:forbidden,
   resolveSlot:forbidden,readGrant:forbidden,readLatestPinProof:forbidden},budget:()=>budget,authorize:()=>true};
 };
 const options={deployment,initial,validators,admissionVerificationKey:admissionSigner.pem,admissionVerificationKeyDigest:admissionSigner.digest,
  readAdmission:request=>{
   readAdmissionCalls++;
   if(proofMode==='boolean')return true;
   if(proofMode==='wrong')return signed(outsider,request);
   if(proofMode==='replay')return signed(admissionSigner,{...request,nonce:hash('old nonce')});
   if(proofMode==='expired')at+=30001;
   if(proofMode==='unavailable')throw Error('test admission unavailable');
   return signed(admissionSigner,request);
  },configuration,discover:()=>{
   probes++;
   if(!discoverEnabled)throw Error('unexpected discovery');
   return [{pin:{...initial,provider:'Turso',resourceDigest:hash('unqualified provider'),epoch:'3',authorityDigest:hash('next')},
     measurement:{provider:'Turso',resourceDigest:hash('unqualified provider'),health:'healthy',quotaSource:'provider',quotaVerified:true,checkedAt:at,
      remainingFraction:.9,latencyMs:10,transferCost:{epoch:'2',digest:initial.digest,revision:'0',observedAt:at,fraction:0}}}];
  },clock:()=>at,elapsed:()=>performance.now()+elapsedOffset,serviceOptions:{pcCode:()=>null,calendarSecure:()=>true}};
 transactions=0;
 return {options,initial,makeStore,external:()=>({readAdmissionCalls,validatorReads,journalCalls,probes,transfers}),bumpGuard:()=>db.exec('UPDATE '+require('./cloud-sqlite-fence').GUARD+' SET revision=revision+1'),
  controls:{mode:v=>proofMode=v,budget:v=>budget=v,reachable:v=>reachable=v,discover:v=>discoverEnabled=v,advance:n=>at+=n,advanceElapsed:n=>elapsedOffset+=n,votes:v=>voteModes=v},
  counts:()=>({readAdmissionCalls,constructs,transactions,probes,transfers})};
}
test('signed fresh host admission precedes lazy construction; no startup transfer and no unsigned evidence or stale challenge',async t=>{
 const f=await fixture(t);
 for(const mode of ['boolean','wrong','replay','expired']){
  f.controls.mode(mode);
  const host=createNativeFleetAdmission(f.options);
  await assert.rejects(host.start(),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
  assert.equal(host.status().state,'protected');
  host.close();
 }
 assert.deepEqual(f.counts(),{readAdmissionCalls:4,constructs:0,transactions:0,probes:0,transfers:0});
 assert.throws(()=>createNativeFleetAdmission({...f.options,initial:{...f.initial,resourceDigest:hash('wrong resource')}}));
 assert.throws(()=>createNativeFleetAdmission({...f.options,admissionVerificationKeyDigest:hash('unknown verifier')}));
 f.controls.mode('valid');
 f.controls.advance(-30001);
 f.controls.budget(false);
 const denied=createNativeFleetAdmission(f.options);
 await assert.rejects(denied.start());
 assert.equal(f.counts().transactions,0);denied.close();
 f.controls.budget(true);
 const host=createNativeFleetAdmission(f.options);
 assert.equal(await host.start(),true);
 assert.equal(host.status().authorityVerified,true);
 assert.equal(host.status().productionEligible,false);
 assert.equal(host.status().authorizationReady,false);
 assert.equal(f.counts().probes,0);
 assert.equal(f.counts().transfers,0);
 assert.ok(f.counts().transactions>0);
 f.controls.discover(true);
 // Caller provides the authenticated scope; this is only a native test fixture
 // and not a relay session or application readiness assertion.
 assert.deepEqual(await host.run(hash('room'),[],s=>s.cloudDevices.initExisting()),[]);
 assert.equal(f.counts().transfers,0);
 assert.equal(f.counts().probes,1);
 // No mandatory per-request admission call: the exact incumbent may keep
 // reading within its still-valid host grant and owner lease. This does not
 // confer a fresh lease, transfer or new journal admission.
 f.controls.mode('unavailable');f.controls.reachable(false);f.controls.advance(1000);
 assert.deepEqual(await host.run(hash('room'),[],s=>s.cloudDevices.initExisting()),[]);
 assert.equal(f.counts().transfers,0);
 // An absent custodian may not be replaced by healthy/unqualified Turso or a
 // previously valid signature once the signed grant expires.
 const tx=f.counts().transactions;
 f.controls.advance(30001);f.controls.mode('unavailable');
 await assert.rejects(host.run(hash('room'),[],s=>s.cloudDevices.initExisting()));
 assert.equal(host.status().state,'protected');
 assert.equal(f.counts().transactions,tx);
 // Even if admission signer returns, an expired native lease cannot be
 // fabricated from budget, telemetry or a cached boot pin.
 f.controls.mode('valid');f.controls.advance(30000);
 await assert.rejects(host.run(hash('room'),[],s=>s.cloudDevices.initExisting()));
 assert.equal(f.counts().transactions,tx);
 assert.equal(f.counts().transfers,0);
 host.close();
});
test('mismatched journal key or unsupported transport configuration cannot reach owner database',async t=>{
 const f=await fixture(t);
 const altered={...f.options,configuration:p=>{
  const c=f.options.configuration(p);
  return {...c,journal:{...c.journal,key:crypto.randomBytes(32).toString('hex')}};
 }};
 const host=createNativeFleetAdmission(altered);
 await assert.rejects(host.start());
 assert.equal(f.counts().transactions,0);
 assert.equal(f.counts().probes,0);
 host.close();
});

test('actual fixed cold-entry boundary denies production injection, guest, crossed scope and unjournaled revoke',async t=>{
 const f=await fixture(t),{createDurableRequestIdentity}=require('./cloud-native-request-identity');
 const {createProductionIndependentColdEntry,createFixtureIndependentFleetEntry}=require('./cloud-independent-cold-entry');
 const production=createProductionIndependentColdEntry();
 await assert.rejects(production.startup(),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
 assert.deepEqual(await production.revokeOwnerShare({}),{status:'pending',applicationAck:false});
 assert.throws(()=>createProductionIndependentColdEntry({host:'injected'}));
 const map=new Map(),requestIdentity=createDurableRequestIdentity({key:crypto.randomBytes(32),namespace:f.initial.namespace,
  authorize:()=>true,budget:()=>true,store:{putIfAbsent:(id,v)=>{if(!map.has(id))map.set(id,v);},read:id=>map.get(id),verifyRetained:({id,digest})=>hash(map.get(id))===digest}});
 const admission=createNativeFleetAdmission({...f.options,requestIdentity});
 const cold=createFixtureIndependentFleetEntry({admission,requestIdentity});
 assert.throws(()=>createFixtureIndependentFleetEntry({admission:{...admission},requestIdentity}));
 await cold.startup();f.controls.discover(true);
 const ws={},roomScope=hash('verified room'),intent={version:1,operationId:crypto.randomUUID(),shareId:'c'.repeat(32),configVersion:'d'.repeat(32),linkVersion:'e'.repeat(24)};
 const input={ws,roomScope,request:'req',intent,stillOwner:()=>true};
 assert.deepEqual(await cold.revokeOwnerShare(input),{status:'pending',applicationAck:false});
 assert.equal(map.size,0);
 const bind={ws,roomScope,stillOwner:()=>true,authenticate:()=>true,authorize:()=>true};
 assert.equal(await cold.bindOwner({...bind,authorize:()=>false}),false);
 assert.equal(await cold.bindOwner(bind),true);
 await assert.rejects(admission.run(roomScope,[{name:'revokeShare',id:crypto.randomUUID()}],()=>assert.fail('unprepared mutation reached fleet')));
 assert.deepEqual(await cold.revokeOwnerShare({...input,stillOwner:()=>false}),{status:'pending',applicationAck:false});
 assert.deepEqual(await cold.revokeOwnerShare({...input,roomScope:hash('different room')}),{status:'pending',applicationAck:false});
 assert.equal(map.size,0);
 // An authenticated exact owner may retain its immutable request; the
 // absent write grant in this fixture must not materialize or acknowledge it.
 assert.deepEqual(await cold.revokeOwnerShare(input),{status:'pending',applicationAck:false});
 assert.equal(map.size,1);
 assert.equal(admission.status().productionEligible,false);
 assert.equal(f.counts().transfers,0);
 cold.removeSocket(ws);cold.close();
});

test('exact caller guard is rechecked inside the actual named authorizer after an asynchronous authorization decision',async t=>{
 const f=await fixture(t);let stillOwner=true;
 const host=createNativeFleetAdmission({...f.options,configuration:p=>{
  const c=f.options.configuration(p);
  return {...c,authorize:async()=>{await Promise.resolve();stillOwner=false;return true;}};
 }});
 await host.start();f.controls.discover(true);
 const tx=f.counts().transactions;
 await assert.rejects(host.run(hash('owner room'),[],s=>s.cloudDevices.initExisting(),()=>stillOwner));
 assert.equal(f.counts().transactions,tx);
 assert.equal(f.counts().transfers,0);
 host.close();
});


test('native journal store identity stays branded, immutable and bound to the signed retention resource',async t=>{
 const f=await fixture(t),expected=f.options.deployment.profiles[0].retentionResourceDigest;
 const actual=f.makeStore(expected),id=journalStoreIdentity(actual);
 assert.deepEqual(id,{provider:'Cloudflare D1',resourceDigest:expected});
 assert.equal(Object.isFrozen(id),true);
 assert.throws(()=>{id.resourceDigest=hash('swapped');});
 assert.equal(journalStoreIdentity({...actual}),null);
 assert.equal(journalStoreIdentity(f.makeStore(undefined)),null);
 assert.throws(()=>f.makeStore('0'.repeat(64)));
 let reservation;
 const branded=createJournalStore({provider:'Cloudflare D1',resourceDigest:expected,binding:{withSession:()=>assert.fail('reserve must not invoke transport')},
  reserve:cost=>{reservation=cost;return true;},verifyRetained:()=>false});
 assert.equal(await branded.payloadStore.reserve({provider:'Turso',resourceDigest:hash('injected'),requests:1}),true);
 assert.deepEqual(reservation,{provider:'Cloudflare D1',resourceDigest:expected,requests:1});
 for(const store of [f.makeStore(undefined),f.makeStore(hash('wrong retention resource')),{...actual}]){
  const host=createNativeFleetAdmission({...f.options,configuration:p=>{
   const c=f.options.configuration(p);return {...c,journal:{...c.journal,store}};
  }});
  await assert.rejects(host.start(),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
  assert.equal(host.status().state,'protected');host.close();
 }
 assert.equal(f.counts().transactions,0);
 assert.equal(f.counts().probes,0);
 const good=createNativeFleetAdmission(f.options);
 assert.equal(await good.start(),true);
 good.close();
});

test('SQL retention quorum must bind every branded store to the exact signed member and fixed membership digest',async t=>{
 const f=await fixture(t);
 const journalDb=new DatabaseSync(':memory:');t.after(()=>journalDb.close());
 const make=(provider,resourceDigest)=>createJournalStore({provider,resourceDigest,
  transaction:()=>assert.fail('journal transaction on bootstrap'),binding:require('./cloud-local-named-wire-fixture').localWireTransport('d1',journalDb),
  env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'fixture'},fetchImpl:()=>assert.fail('journal HTTP on bootstrap'),
  reserve:()=>false,verifyRetained:()=>false});
 // These are isolated lazy synthetic endpoints; no journal/provider access
 // runs as part of this test because bootstrap permits only owner capture.
 const members=['Supabase','Cloudflare D1','Turso'].map(provider=>({provider,resourceDigest:hash('journal '+provider)}));
 for(const m of members)m.store=make(m.provider,m.resourceDigest);
 const resource=require('./cloud-native-quorum-log').membershipDigest(f.initial.namespace,members);
 const options={...f.options,initial:{...f.initial,journalResourceDigest:resource},deployment:{...f.options.deployment,profiles:[
  {...f.options.deployment.profiles[0],journalDomain:'SQL quorum',journalResourceDigest:resource,retentionResourceDigest:resource}]}};
 const config=members=>p=>{
  const c=f.options.configuration(p);return {...c,journal:{...c.journal,domain:'SQL quorum',members}};
 };
 const altered=members.map((m,i)=>i===0?{...m,store:make(m.provider,hash('wrong member'))}:m);
 const host=createNativeFleetAdmission({...options,configuration:config(altered)});
 await assert.rejects(host.start());assert.equal(f.counts().transactions,0);host.close();
 const mismatched=createNativeFleetAdmission({...options,deployment:{...options.deployment,profiles:[
  {...options.deployment.profiles[0],retentionResourceDigest:hash('wrong retention')}]},configuration:config(members)});
 await assert.rejects(mismatched.start());assert.equal(f.counts().transactions,0);mismatched.close();
 const good=createNativeFleetAdmission({...options,configuration:config(members)});
 // The fixture's signed owner read still binds its exact app head. Opening
 // the fixed log membership must not make calls to the other three DBs.
 assert.equal(await good.start(),true);
 good.close();
});


function requestIdentityFor(f){
 const map=new Map();return require('./cloud-native-request-identity').createDurableRequestIdentity({key:crypto.randomBytes(32),
  namespace:f.initial.namespace,authorize:()=>true,budget:()=>true,store:{
   putIfAbsent:(id,v)=>{if(!map.has(id))map.set(id,v);},read:id=>map.get(id),verifyRetained:({id,digest})=>hash(map.get(id))===digest}});
}
const continuityLayout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
test('retained incumbent continuity: existing owner reads actual layout with signer/validators/discovery/journal unavailable, no renewal or transfer',async t=>{
 const f=await fixture(t,{layout:continuityLayout}),requestIdentity=requestIdentityFor(f);
 const admission=createNativeFleetAdmission({...f.options,requestIdentity}),sent=[];
 const cold=require('./cloud-independent-cold-entry').createFixtureIndependentFleetEntry({admission,requestIdentity,send:(ws,data)=>{sent.push({ws,data});return true;}});
 await cold.startup();f.controls.discover(true);
 const ws={},roomScope=hash('verified room');let owner=true;
 const bind={ws,roomScope,stillOwner:()=>owner,authenticate:()=>true,authorize:()=>true};
 assert.equal(await cold.bindOwner(bind),true);
 f.controls.mode('unavailable');f.controls.reachable(false);f.controls.discover(false);
 const external=f.external(),tx=f.counts().transactions,input={ws,roomScope,request:'retained-read',stillOwner:()=>owner};
 assert.equal(await cold.loadOwnerLayout(input),true);
 assert.deepEqual(sent[0].data.layout,continuityLayout);
 assert.equal(sent[0].data.updated,null);
 assert.equal(require('./phone-layout').validLayoutExpectedVersion(sent[0].data.version),true);
 assert.ok(f.counts().transactions>tx);
 assert.deepEqual(f.external(),external);
 assert.equal(await cold.loadOwnerLayout({...input,roomScope:hash('wrong room')}),false);
 owner=false;assert.equal(await cold.loadOwnerLayout(input),false);owner=true;
 assert.equal(sent.length,1);assert.deepEqual(f.external(),external);
 // Native revision changes cannot be served from an earlier exact retained
 // head. Neither the read nor its failure contacts an independent custodian.
 await f.bumpGuard();
 assert.equal(await cold.loadOwnerLayout(input),false);
 assert.equal(sent.length,1);assert.deepEqual(f.external(),external);
 cold.close();
});

test('retained incumbent continuity: no read-shaped write, swallowed mutation, renewal, cold restart or expired monotonic grant',async t=>{
 const f=await fixture(t,{layout:continuityLayout}),scope=hash('verified room');
 const admission=createNativeFleetAdmission({...f.options,serviceOptions:{...f.options.serviceOptions,leases:true}});
 await admission.start();f.controls.mode('unavailable');f.controls.reachable(false);f.controls.discover(false);
 const external=f.external(),tx=f.counts().transactions;
 // The actual load path with lease enabled is a named mutation. Even
 // swallowing its thrown error cannot return a "successful" read.
 await assert.rejects(admission.runRetainedRead(scope,async services=>{
  try{await services.phoneLayout.load(scope);}catch{}
  return {layout:null};
 },()=>true));
 assert.equal(f.counts().transactions,tx);assert.deepEqual(f.external(),external);
 // A plain existing read is still allowed before both retained bounds expire.
 assert.deepEqual(await admission.runRetainedRead(scope,s=>s.cloudDevices.initExisting(),()=>true),[]);
 assert.deepEqual(f.external(),external);
 const after=f.counts().transactions;
 // Freeze wall clock while moving the independent monotonic deadline.
 f.controls.advanceElapsed(30001);
 await assert.rejects(admission.runRetainedRead(scope,s=>s.cloudDevices.initExisting(),()=>true));
 assert.equal(f.counts().transactions,after);assert.deepEqual(f.external(),external);
 // A fresh process with just the retained boot pin cannot invent a lease.
 const fresh=createNativeFleetAdmission(f.options);
 await assert.rejects(fresh.runRetainedRead(scope,s=>s.cloudDevices.initExisting(),()=>true));
 assert.equal(f.counts().transactions,after);assert.deepEqual(f.external(),external);
 fresh.close();admission.close();
});

test('retained incumbent continuity: no concurrent normal review or write while exact retained read is in flight',async t=>{
 const f=await fixture(t),scope=hash('room');
 const admission=createNativeFleetAdmission(f.options);
 await admission.start();
 let release,entered;const inside=new Promise(r=>entered=r),barrier=new Promise(r=>release=r);
 const read=admission.runRetainedRead(scope,async services=>{entered();await barrier;return services.cloudDevices.initExisting();},()=>true);
 await inside;
 const external=f.external();
 await assert.rejects(admission.run(scope,[],s=>s.cloudDevices.initExisting()));
 assert.deepEqual(f.external(),external);
 release();
 assert.deepEqual(await read,[]);
 assert.deepEqual(f.external(),external);
 admission.close();
});

test('incumbent floor cannot silently fall back after signed higher/fork evidence; absence alone retains bounded read',async t=>{
 const f=await fixture(t),{createNativeFleet}=require('./cloud-native-fleet');
 const make=()=>createNativeFleet({...f.options,discover:async()=>[],configuration:f.options.configuration});
 const room=hash('verified room'),call=()=>assert.fail('closed/suspended incumbent must not enter application callback');
 const fleet=make();
 assert.equal((await fleet.tick()).state,'verified');
 f.controls.votes(['unavailable','unavailable','unavailable']);
 await assert.rejects(fleet.tick());
 assert.equal(fleet.status().state,'verified');
 const e=f.external();
 assert.deepEqual(await fleet.runRetainedRead(room,services=>services.phoneLayout.load(room)),{layout:null});
 assert.deepEqual(f.external(),e);
 // The wall clock has not advanced, but the same monotonic deadline used
 // by fleet/owner must expire even without host admission's shorter bound.
 f.controls.advanceElapsed(58001);
 assert.equal(fleet.status().state,'protected');
 await assert.rejects(fleet.runRetainedRead(room,call));
 assert.deepEqual(f.external(),e);
 fleet.close();
 for(const votes of [['valid','valid','higher'],['unavailable','fork','unavailable'],['unavailable','higher','unavailable']]){
  f.controls.votes(['valid','valid','valid']);
  const h=make();assert.equal((await h.tick()).state,'verified');
  f.controls.votes(votes);
  await assert.rejects(h.tick());
  assert.equal(h.status().state,'closed');
  await assert.rejects(h.runRetainedRead(room,call));
  // Ordinary work also must not execute a named read after a failed
  // demand-driven renewal; no stale retained proof becomes usable again.
  await assert.rejects(h.run(room,[],s=>s.phoneLayout.load(room)));
  assert.equal(h.status().state,'closed');
  h.close();
 }
});
