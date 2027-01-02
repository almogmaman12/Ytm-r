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
async function fixture(t,{layout=null,device=null,calendar=[],push=[],shares=[],relaySession=[]}={}){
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
 for(const row of shares)await db.query('INSERT INTO ytmr_ai_shares_v1(id,room,slot,secret_hash,config,history,synced) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::bigint)',[row.id,row.room,row.slot,row.secretHash,JSON.stringify(row.config),JSON.stringify(row.history),row.synced]);
 for(const row of relaySession)await db.query('INSERT INTO ytmr_relay_sessions_v1 VALUES ($1,$2::bigint,$3::bigint,$4::bigint)',[row.id,row.started,row.observed,row.ended]);
 for(const row of calendar)await db.query('INSERT INTO ytmr_calendar_v1(room_key,at_ms,data) VALUES ($1,$2::bigint,$3::jsonb)',[row.room,String(row.at),JSON.stringify(row.data)]);
 for(const row of push)await db.query('INSERT INTO ytmr_push_v1(endpoint,room_key,key_id,sent,push_keys) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)',[row.endpoint,row.room,row.key,JSON.stringify(row.sent),row.keys===null?null:JSON.stringify(row.keys)]);
 if(device)await db.query('INSERT INTO ytmr_devices_v1(id,data) VALUES ($1,$2::jsonb)',[device.id,JSON.stringify(device)]);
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

test('host device bootstrap fixed private signed scope, one native read, no ordinary room exposure, no credentials or readiness ACK',async t=>{
 const device={id:'a'.repeat(16),hash:hash('synthetic pairing'),token:'synthetic-device-bootstrap-token',created:1,lastSeen:2};
 const f=await fixture(t,{device}),{createHostDeviceBootstrapVerifier,hostDeviceScope}=require('./cloud-native-host-device-bootstrap');
 const identity=requestIdentityFor(f),signer=keys(),other=keys();let mode='valid',proofs=0,hostAuth=0;
 const proof=createHostDeviceBootstrapVerifier({verificationKey:signer.pem,verificationKeyDigest:signer.digest,clock:f.options.clock,elapsed:f.options.elapsed,
  readProof:r=>{proofs++;assert.equal(r.kind,'ytmr-native-host-device-bootstrap-read-v1');assert.equal(r.method,'readHostDevices');assert.equal(r.hostScope,hostDeviceScope(f.initial));
   const v=mode==='wrong_scope'?{...r,hostScope:hash('foreign host')}:r;return signed(mode==='bad_key'?other:signer,v);}});
 const configuration=p=>{const conf=f.options.configuration(p);return {...conf,authorize:ctx=>{
  if(ctx.name==='readHostDevices'){hostAuth++;return ctx.scope===hostDeviceScope(p)&&ctx.ordinal===0&&ctx.operationId===undefined&&Array.isArray(ctx.args)&&ctx.args.length===0;}
  return true;
 }};};
 assert.throws(()=>require('./cloud-native-host-device-bootstrap').consumeHostDeviceBootstrapGrant({scope:hostDeviceScope(f.initial),valid:()=>true},f.initial));
 const noBootstrap=createNativeFleetAdmission({...f.options,requestIdentity:identity});await noBootstrap.start();const noCount=f.counts().transactions;
 await assert.rejects(noBootstrap.readHostDeviceBootstrap());assert.equal(f.counts().transactions,noCount);noBootstrap.close();
 const admission=createNativeFleetAdmission({...f.options,configuration,requestIdentity:identity,hostDeviceBootstrap:proof});
 await admission.start();const before=f.counts().transactions;
 for(const bad of ['bad_key','wrong_scope']){mode=bad;await assert.rejects(admission.readHostDeviceBootstrap());assert.equal(f.counts().transactions,before);}
 mode='valid';
 assert.equal(await admission.runRetainedRead(hash('ordinary room'),async services=>typeof services.cloudDevices.readHostDeviceBootstrap,()=>true),'undefined');
 await assert.rejects(admission.readHostDeviceBootstrap({scope:hash('foreign')}));assert.equal(f.counts().transactions,before);
 const entry=require('./cloud-independent-cold-entry').createFixtureIndependentFleetEntry({admission,requestIdentity:identity});
 const staged=await entry.stageHostDevices();assert.deepEqual(staged,{status:'host_device_projection_staged',deviceCount:1,authorityVerified:true,authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 assert(!JSON.stringify(staged).includes(device.token));assert.equal(f.counts().transactions,before+1);assert.equal(hostAuth,2);assert.equal(proofs,3);
 await assert.rejects(entry.stageHostDevices());await assert.rejects(admission.readHostDeviceBootstrap());assert.equal(f.counts().transactions,before+1);
 assert.equal(f.external().journalCalls,0);assert.equal(f.external().transfers,0);
 assert.equal(typeof require('./cloud-independent-cold-entry').createProductionIndependentColdEntry().stageHostDevices,'undefined');entry.close();
});
test('host device bootstrap rejects invalid credential row and stale native guard; no retry or fallback',async t=>{
 const {createHostDeviceBootstrapVerifier}=require('./cloud-native-host-device-bootstrap');
 for(const fault of ['malformed','stale']){
  const device={id:'b'.repeat(16),hash:hash('synthetic pairing'),token:fault==='malformed'?'bad':'synthetic-device-bootstrap-token',created:1,lastSeen:2};
  const f=await fixture(t,{device}),signer=keys(),proof=createHostDeviceBootstrapVerifier({verificationKey:signer.pem,verificationKeyDigest:signer.digest,
   clock:f.options.clock,elapsed:f.options.elapsed,readProof:r=>signed(signer,r)});
  const admission=createNativeFleetAdmission({...f.options,hostDeviceBootstrap:proof});await admission.start();
  if(fault==='stale')await f.bumpGuard();
  const before=f.counts().transactions;
  await assert.rejects(admission.readHostDeviceBootstrap());assert.equal(f.counts().transactions,before+1);
  await assert.rejects(admission.readHostDeviceBootstrap());assert.equal(f.counts().transactions,before+1);assert.equal(f.external().journalCalls,0);admission.close();
 }
});

test('host startup calendar and push fixed distinct signed requests, exact retained reads only, private data and dormant subscription preserved',async t=>{
 const at=Date.now(),keyId=hash('private push key'),otherKey=hash('dormant push other key'),calendar=[{room:hash('calendar room'),at:at-1000,data:{at:at-1000,items:[{title:'synthetic confidential calendar'}]}},
  {room:hash('expired calendar room'),at:at-20*86400000,data:{at:at-20*86400000,items:[]}}],push=[{endpoint:'https://push.example.invalid/private-endpoint',room:hash('push room'),key:keyId,sent:{},keys:{p256dh:'synthetic private subscription key'}},
  {endpoint:'https://push.example.invalid/dormant',room:hash('push room two'),key:keyId,sent:{},keys:null},{endpoint:'https://push.example.invalid/stale-key',room:hash('other key room'),key:otherKey,sent:{},keys:null}];
 const f=await fixture(t,{calendar,push}),identity=requestIdentityFor(f),signer=keys(),{createHostDeviceBootstrapVerifier}=require('./cloud-native-host-device-bootstrap');
 const requests=[],auth=[],proof=createHostDeviceBootstrapVerifier({verificationKey:signer.pem,verificationKeyDigest:signer.digest,pushKeyId:keyId,clock:f.options.clock,elapsed:f.options.elapsed,
  readProof:r=>{requests.push(r);assert(!JSON.stringify(r).includes(keyId));assert.match(r.requestId,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);return signed(signer,r);}});
 const configuration=p=>{const conf=f.options.configuration(p);return {...conf,authorize:ctx=>{if(['readHostCalendarSnapshots','readHostPushSubscriptions'].includes(ctx.name))auth.push({name:ctx.name,scope:ctx.scope,args:ctx.args});return true;}};};
 const admission=createNativeFleetAdmission({...f.options,configuration,requestIdentity:identity,hostDeviceBootstrap:proof});
 await admission.start();const before=f.counts().transactions;
 const entry=require('./cloud-independent-cold-entry').createFixtureIndependentFleetEntry({admission,requestIdentity:identity});
 const c=await entry.stageHostCalendar(),p=await entry.stageHostPushSubscriptions();
 assert.deepEqual(c,{status:'host_calendar_projection_staged',calendarCount:1,authorityVerified:true,authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 assert.deepEqual(p,{status:'host_push_projection_staged',subscriptionCount:2,authorityVerified:true,authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 assert.equal(f.counts().transactions,before+2);assert.equal(requests.length,2);assert.notEqual(requests[0].hostScope,requests[1].hostScope);assert.notEqual(requests[0].requestId,requests[1].requestId);
 assert.equal(auth.length,4);assert.equal(auth[0].scope,requests[0].hostScope);assert.deepEqual(auth[0].args,[String(f.options.clock()-require('./calendar-cache').TTL)]);assert.equal(auth[2].scope,requests[1].hostScope);assert.deepEqual(auth[2].args,[keyId]);
 assert(!JSON.stringify([c,p]).includes('synthetic confidential'));assert(!JSON.stringify([c,p]).includes('private-endpoint'));assert(!JSON.stringify([c,p]).includes('subscription key'));
 assert.equal(await admission.runRetainedRead(hash('ordinary'),async s=>typeof s.cloudCalendar.readHostPushBootstrap,()=>true),'undefined');
 await assert.rejects(entry.stageHostCalendar());await assert.rejects(entry.stageHostPushSubscriptions());assert.equal(f.counts().transactions,before+2);
 assert.equal(f.external().journalCalls,0);assert.equal(f.external().transfers,0);
 assert.equal(typeof require('./cloud-independent-cold-entry').createProductionIndependentColdEntry().stageHostPushSubscriptions,'undefined');entry.close();
});
test('host startup calendar/push reject wrong method or argument proof and malformed calendar without fallback; proof request UUID stable for unexecuted retry',async t=>{
 const at=Date.now(),keyId=hash('private key'),calendar=[{room:hash('bad calendar'),at:at-1000,data:{at:at-1000,items:'malformed'}}],f=await fixture(t,{calendar});
 const signer=keys(),{createHostDeviceBootstrapVerifier,consumeHostBootstrapGrant}=require('./cloud-native-host-device-bootstrap');let mode='method',requests=[];
 const proof=createHostDeviceBootstrapVerifier({verificationKey:signer.pem,verificationKeyDigest:signer.digest,pushKeyId:keyId,clock:f.options.clock,elapsed:f.options.elapsed,
  readProof:r=>{requests.push(r);return signed(signer,mode==='method'?{...r,method:'readHostDevices'}:mode==='args'?{...r,argsDigest:hash('wrong args')}:r);}});
 const admission=createNativeFleetAdmission({...f.options,hostDeviceBootstrap:proof});await admission.start();const before=f.counts().transactions;
 await assert.rejects(admission.readHostCalendarBootstrap());mode='args';await assert.rejects(admission.readHostCalendarBootstrap());assert.equal(f.counts().transactions,before);
 assert.equal(requests[0].requestId,requests[1].requestId);
 await assert.rejects(admission.readHostPushBootstrap('untrusted key'));assert.equal(f.counts().transactions,before);
 mode='valid';const wrong=await proof.authorizePush(f.initial);
 assert.throws(()=>consumeHostBootstrapGrant(wrong,f.initial,'readHostCalendarSnapshots'));
 await assert.rejects(admission.readHostCalendarBootstrap());assert.equal(f.counts().transactions,before+1);
 await assert.rejects(admission.readHostCalendarBootstrap());assert.equal(f.counts().transactions,before+1);assert.equal(f.external().journalCalls,0);admission.close();
});

test('host startup push malformed JSON is not absence; disabled push key and parser row caps fail closed',async t=>{
 const keyId=hash('bad push fixture'),f=await fixture(t,{push:[{endpoint:'https://push.example.invalid/bad',room:hash('room'),key:keyId,sent:[],keys:null}]}),signer=keys();
 const {createHostDeviceBootstrapVerifier,stageHostCalendarRows,stageHostPushRows}=require('./cloud-native-host-device-bootstrap');
 const conf={verificationKey:signer.pem,verificationKeyDigest:signer.digest,clock:f.options.clock,elapsed:f.options.elapsed,readProof:r=>signed(signer,r)};
 const noKey=createNativeFleetAdmission({...f.options,hostDeviceBootstrap:createHostDeviceBootstrapVerifier(conf)});await noKey.start();const skipped=f.counts().transactions;
 await assert.rejects(noKey.readHostPushBootstrap());assert.equal(f.counts().transactions,skipped);noKey.close();
 const admission=createNativeFleetAdmission({...f.options,hostDeviceBootstrap:createHostDeviceBootstrapVerifier({...conf,pushKeyId:keyId})});await admission.start();const before=f.counts().transactions;
 await assert.rejects(admission.readHostPushBootstrap());assert.equal(f.counts().transactions,before+1);
 await assert.rejects(admission.readHostPushBootstrap());assert.equal(f.counts().transactions,before+1);
 assert.throws(()=>stageHostCalendarRows(f.initial,Array(101).fill({}),f.options.clock()));
 assert.throws(()=>stageHostPushRows(f.initial,Array(1001).fill({}),keyId));
 assert.equal(f.external().journalCalls,0);admission.close();
});

test('host bootstrap exact serialized caps include identity, field names, escaping and JSON array framing',()=>{
 const {stageHostDeviceRows,stageHostCalendarRows,stageHostPushRows}=require('./cloud-native-host-device-bootstrap');
 const p={provider:'Neon',namespace:hash('ns'),deploymentDigest:hash('deployment'),generation:hash('generation'),resourceDigest:hash('resource'),
  authorityDigest:hash('authority'),epoch:'1',revision:'0',index:'1',headDigest:hash('head'),digest:hash('data'),qualificationDigest:hash('qualification'),
  journalResourceDigest:hash('journal'),verificationKeyDigest:hash('verifier'),journalKeyDigest:hash('key')};
 const size=r=>Buffer.byteLength(JSON.stringify(r),'utf8');
 const padded=(factory,n)=>{const empty=factory(''),left=n-size(empty);assert(left>=0);const row=factory('x'.repeat(left));assert.equal(size(row),n);return row;};
 const device=x=>({id:'a'.repeat(16),data:JSON.stringify({id:'a'.repeat(16),hash:hash('device'),token:'synthetic-token-123456789',created:1,lastSeen:2,padding:x})});
 const db=padded(device,65536);
 assert.equal(stageHostDeviceRows(p,[db]).deviceCount,1);
 assert(Buffer.byteLength(padded(device,65537).data)<65536);
 assert.throws(()=>stageHostDeviceRows(p,[padded(device,65537)]));
 const at=Date.now(),calendar=(room,x)=>({room_key:room,at_ms:String(at),data:JSON.stringify({at,items:[{title:x}]})});
 const limit=512*1024,room='1'.repeat(64),cb=padded(x=>calendar(room,x),limit);
 assert.equal(stageHostCalendarRows(p,[cb],at).calendarCount,1);
 assert(Buffer.byteLength(padded(x=>calendar(room,x),limit+1).data)<limit);
 assert.throws(()=>stageHostCalendarRows(p,[padded(x=>calendar(room,x),limit+1)],at));
 const rows=Array.from({length:32},(_,i)=>padded(x=>calendar((i+1).toString(16).padStart(64,'0'),x),limit));
 // All rows individually at cap, weak payload-only total would pass;
 // the complete serialized result array is 33 bytes over firm cap.
 assert(size(rows)>16777216);
 assert.throws(()=>stageHostCalendarRows(p,rows,at));
 rows[31]=padded(x=>calendar((32).toString(16).padStart(64,'0'),x),limit-33);
 assert.equal(size(rows),16777216);assert.equal(stageHostCalendarRows(p,rows,at).calendarCount,32);
 const pushKey=hash('push'),push={endpoint:'https://push.example.invalid/synthetic',room_key:hash('room'),key_id:pushKey,
  sent:JSON.stringify({padding:'"'.repeat(240000)}),push_keys:null};
 assert(Buffer.byteLength(push.sent)<512*1024);
 assert(size(push)>512*1024+4096+1024);
 assert.throws(()=>stageHostPushRows(p,[push],pushKey));
});

test('owner predecessor reads actual named snapshot and exact pinned relay boot under retained room scope; no contents or public fallback',async t=>{
 const room=hash('owner room'),other=hash('other room'),id='a'.repeat(32),revoked='b'.repeat(32),version='c'.repeat(32);
 const config={source:id,configVersion:version,mode:'schedule',employee:'synthetic private employee',retainRevisions:4};
 const history=[{revision:1,checksum:hash('synthetic content'),content:{name:'synthetic private employee',shifts:[]}}];
 const shares=[{id,room,slot:0,secretHash:hash('synthetic secret'),config,history,synced:'100'},
  {id:revoked,room,slot:null,secretHash:null,config:{...config,source:revoked},history:[],synced:null}];
 const relaySession=[{id:'synthetic-current-boot',started:'100',observed:'200',ended:null},{id:'synthetic-other-boot',started:'100',observed:'200',ended:null}];
 const f=await fixture(t,{shares,relaySession}),identity=requestIdentityFor(f);
 const pin={roomScope:room,boot:relaySession[0].id,started:'100',minObserved:'150'},seen=[];
 const options={...f.options,requestIdentity:identity,serviceOptions:{...f.options.serviceOptions,ownerReadOptions:{shareSnapshotRead:true,relaySessionPin:pin}},
  configuration:p=>{const conf=f.options.configuration(p);return {...conf,authorize:ctx=>{if(['readRelaySession','readShareSnapshot'].includes(ctx.name))seen.push({name:ctx.name,scope:ctx.scope,args:ctx.args});return true;}};}};
 const admission=createNativeFleetAdmission(options),entry=require('./cloud-independent-cold-entry').createFixtureIndependentFleetEntry({admission,requestIdentity:identity});
 let owner=true;const ws={},otherWs={},verify=()=>owner;
 assert.equal(await entry.bindOwner({ws,roomScope:room,stillOwner:verify,authenticate:()=>true,authorize:()=>true}),true);
 assert.equal(await entry.bindOwner({ws:otherWs,roomScope:other,stillOwner:verify,authenticate:()=>true,authorize:()=>true}),true);
 const before=f.counts().transactions;
 const share=await entry.readOwnerSharePredecessor({ws,roomScope:room,stillOwner:verify,intent:{shareId:id,configVersion:version}});
 assert.deepEqual(share,{status:'share_predecessor_staged',applicationAck:false,productionEligible:false});
 const relay=await entry.readOwnerRelayPredecessor({ws,roomScope:room,stillOwner:verify});
 assert.deepEqual(relay,{status:'relay_session_predecessor_staged',applicationAck:false,productionEligible:false});
 assert.equal(f.counts().transactions,before+2);
 assert.equal(seen.length,4);assert.deepEqual(seen[0],{name:'readShareSnapshot',scope:room,args:[room,id,version]});assert.deepEqual(seen[2],{name:'readRelaySession',scope:room,args:[pin.boot]});
 assert(!JSON.stringify([share,relay]).includes('synthetic private'));assert(!JSON.stringify([share,relay]).includes('synthetic-current-boot'));
 assert.equal((await entry.readOwnerRelayPredecessor({ws,roomScope:room,stillOwner:verify,boot:'synthetic-other-boot'})).status,'pending');
 assert.equal((await entry.readOwnerRelayPredecessor({ws:otherWs,roomScope:other,stillOwner:verify})).status,'pending');
 assert.equal((await entry.readOwnerSharePredecessor({ws,roomScope:other,stillOwner:verify,intent:{shareId:id,configVersion:version}})).status,'pending');
 assert.equal(f.counts().transactions,before+2);
 // Ordinary non-retained work, even with a trusted-looking closure, cannot
 // invoke the new private read under a different or ordinary scope.
 await assert.rejects(admission.run(room,[],s=>s.aiShares.readOwnerSnapshotPredecessor(room,{shareId:id,configVersion:version},()=>true)));
 assert.equal(f.counts().transactions,before+2);
 // The attempt above invalidates that request but not retained native data;
 // refresh explicit admission if owner lease was discarded, no legacy fallback.
 await admission.start();
 assert.equal(f.external().journalCalls,0);assert.equal(f.external().transfers,0);entry.close();
});
test('owner share predecessor stale version, revoked/wrong room, malformed retained rows and relay ended/min floor refuse without exposing content',async t=>{
 const room=hash('owner room'),other=hash('other room'),id='a'.repeat(32),revoked='b'.repeat(32),foreign='d'.repeat(32),version='c'.repeat(32);
 const cfg=s=>({source:s,configVersion:version,mode:'schedule',retainRevisions:4});
 const f=await fixture(t,{shares:[{id,room,slot:0,secretHash:hash('active'),config:cfg(id),history:[{revision:1,checksum:hash('bad'),content:{paragraphs:[{text:'should never expose'}]}}],synced:'100'},
  {id:revoked,room,slot:null,secretHash:null,config:cfg(revoked),history:[],synced:null},{id:foreign,room:other,slot:0,secretHash:hash('foreign'),config:cfg(foreign),history:[],synced:null}],
  relaySession:[{id:'synthetic-ended-boot',started:'100',observed:'200',ended:'200'}]});
 const identity=requestIdentityFor(f),admission=createNativeFleetAdmission({...f.options,requestIdentity:identity,serviceOptions:{...f.options.serviceOptions,ownerReadOptions:{shareSnapshotRead:true,relaySessionPin:{roomScope:room,boot:'synthetic-ended-boot',started:'100',minObserved:'150'}}}});
 const entry=require('./cloud-independent-cold-entry').createFixtureIndependentFleetEntry({admission,requestIdentity:identity}),ws={},verify=()=>true;
 assert.equal(await entry.bindOwner({ws,roomScope:room,stillOwner:verify,authenticate:()=>true,authorize:()=>true}),true);
 for(const intent of [{shareId:id,configVersion:'e'.repeat(32)},{shareId:revoked,configVersion:version},{shareId:foreign,configVersion:version},{shareId:id,configVersion:version}]){
  const result=await entry.readOwnerSharePredecessor({ws,roomScope:room,stillOwner:verify,intent});assert.equal(result.status,'pending');assert(!JSON.stringify(result).includes('never expose'));
 }
 assert.equal((await entry.readOwnerRelayPredecessor({ws,roomScope:room,stillOwner:verify})).status,'pending');
 assert.equal(f.external().journalCalls,0);entry.close();
});
test('owner predecessor named row identity and active slot are checked, relay exact boot/start/floor and opaque predecessor caps',async()=>{
 const {createAppOps}=require('./cloud-app-ops'),helper=require('./cloud-native-owner-read-predecessor'),room=hash('scope'),id='a'.repeat(32),version='b'.repeat(32);
 const cfg=JSON.stringify({source:id,configVersion:version,mode:'document',retainRevisions:2}),row={id,room,slot:'0',config:cfg,history:'[]',synced:null};
 let actual=[row];
 const api=createAppOps('postgres',async batch=>{assert.equal(batch.length,1);assert.deepEqual(batch[0].params,[room,id,version]);assert(!batch[0].sql.includes('secret_hash'));return [actual];});
 assert.deepEqual(await api.readShareSnapshot(room,id,version),{config:cfg,history:'[]',synced:null});
 for(const value of [[{...row,room:hash('other')}],[{...row,id:'c'.repeat(32)}],[{...row,slot:null}],[{...row,config:JSON.stringify({source:id,configVersion:'d'.repeat(32)})}],[row,row]]){
  actual=value;await assert.rejects(api.readShareSnapshot(room,id,version));
 }
 actual=[];assert.equal(await api.readShareSnapshot(room,id,version),null);
 const pin={roomScope:room,boot:'synthetic-boot',started:'100',minObserved:'150'},relay={id:pin.boot,started_ms:'100',observed_ms:'149',ended_ms:null};
 assert.throws(()=>helper.stageRelayPredecessor(room,pin,[relay]));
 assert.throws(()=>helper.stageRelayPredecessor(hash('other'),pin,[{...relay,observed_ms:'150'}]));
 assert.throws(()=>helper.stageRelayPredecessor(room,pin,[{...relay,id:'other',observed_ms:'150'}]));
 assert.throws(()=>helper.stageRelayPredecessor(room,pin,[{...relay,started_ms:'99',observed_ms:'150'}]));
 assert.deepEqual(helper.stageRelayPredecessor(room,pin,[{...relay,observed_ms:'150'}]),{status:'relay_session_predecessor_staged',applicationAck:false,productionEligible:false});
 assert.throws(()=>helper.stageSharePredecessor(room,{shareId:id,configVersion:version},{config:cfg,history:'[]',synced:null,secret_hash:hash('private')}));
});

test('custodian-bound HTTPS composition forwards exact branded host startup proof for three fixed actual native projections',async t=>{
 const f=await fixture(t),{createNativeAuthorityCustodianClient,createCustodianBoundNativeFleetAdmission,custodianHostIdentity}=require('./cloud-native-authority-custodian-client');
 const {createHostDeviceBootstrapVerifier}=require('./cloud-native-host-device-bootstrap');
 const p=f.initial,d=f.options.deployment,leaseSigners=[keys(),keys(),keys()],a=keys(),bootstrap=keys();
 const ids=leaseSigners.map(k=>k.digest).sort(),validatorSetDigest=hash(JSON.stringify(ids));
 const profileDigest=hash(JSON.stringify(['ytmr-native-host-profile-v1',...Object.values(d.profiles[0])]));
 const deploymentBindingDigest=hash(JSON.stringify(['ytmr-native-host-deployment-v1',d.namespace,d.deploymentDigest,d.releaseDigest,d.hostedEvidenceDigest,d.legacyRetirementDigest,[profileDigest],validatorSetDigest]));
 const fields=['namespace','generation','authorityDigest','resourceDigest','qualificationDigest','journalResourceDigest','deploymentDigest','verificationKeyDigest','journalKeyDigest'];
 const subject=hash(JSON.stringify(['ytmr-lease-membership-v1',...fields.map(k=>p[k]),p.provider,p.epoch,p.uncertaintyMs,p.commitMarginMs,ids]));
 let reads=0,admissions=0,proofs=0;
 function client(mode,k,i){
  const url='https://isolated-'+i+'.invalid/v1/ytmr/native-authority/'+(mode==='lease'?'lease-read':'admission-read'),scopeDigest=hash('scope '+i),authenticationKey=crypto.randomBytes(32).toString('hex');
  const pins=crypto.pbkdf2Sync(Buffer.from(authenticationKey,'hex'),JSON.stringify(['ytmr-native-authority-custodian-pins-v2',mode,url,scopeDigest,k.digest]),600000,64,'sha256');
  const endpoint={url,scopeDigest,endpointDigest:pins.subarray(32).toString('hex'),authenticationKey,authenticationKeyDigest:pins.subarray(0,32).toString('hex')};pins.fill(0);
  return createNativeAuthorityCustodianClient({mode,signerPublicKey:k.pem,signerDigest:k.digest,endpoints:[endpoint],
   ...(mode==='lease'?{leaseSubject:subject}:{admissionPin:{deploymentBindingDigest,validatorSetDigest,profileDigests:[profileDigest]}}),
   reserve:()=>true,clock:f.options.clock,elapsed:f.options.elapsed,fetchImpl:async(url,o)=>{
    const r=JSON.parse(o.body);let v;
    if(mode==='lease'){reads++;const {revision,digest,index,headDigest}=p;v={revision,digest,index,headDigest,signature:crypto.sign(null,Buffer.from(JSON.stringify([r,revision,digest,index,headDigest])),k.privateKey).toString('base64url')};}
    else{admissions++;v=signed(k,r);}
    const response=new Response(JSON.stringify(v),{status:200,headers:{'content-type':'application/json'}});Object.defineProperty(response,'url',{value:url});return response;
   }});
 }
 const leaseCustodians=leaseSigners.map((k,i)=>client('lease',k,i)),admissionCustodian=client('admission',a,3);
 t.after(()=>{for(const c of [...leaseCustodians,admissionCustodian])c.close();});
 const args={deployment:d,initial:p,leaseCustodians,admissionCustodian,configuration:f.options.configuration,serviceOptions:f.options.serviceOptions,clock:f.options.clock,elapsed:f.options.elapsed};
 const absent=createCustodianBoundNativeFleetAdmission(args);
 await absent.start();const beforeAbsent=f.counts().transactions;await assert.rejects(absent.readHostDeviceBootstrap());assert.equal(f.counts().transactions,beforeAbsent);absent.close();
 assert.throws(()=>createCustodianBoundNativeFleetAdmission({...args,hostDeviceBootstrap:{authorize:()=>true}}));
 const proof=createHostDeviceBootstrapVerifier({verificationKey:bootstrap.pem,verificationKeyDigest:bootstrap.digest,pushKeyId:hash('synthetic push'),clock:f.options.clock,elapsed:f.options.elapsed,readProof:r=>{proofs++;return signed(bootstrap,r);}});
 const host=createCustodianBoundNativeFleetAdmission({...args,hostDeviceBootstrap:proof});
 const brand=custodianHostIdentity(host);
 assert.equal(brand.hostBootstrapVerifierDigest,bootstrap.digest);assert.equal(custodianHostIdentity({...host}),null);
 assert.equal(Object.isFrozen(brand.initial),true);assert.equal(brand.custodians.length,4);
 await host.start();const before=f.counts().transactions;
 assert.equal((await host.readHostDeviceBootstrap()).deviceCount,0);
 assert.equal((await host.readHostCalendarBootstrap()).calendarCount,0);
 assert.equal((await host.readHostPushBootstrap()).subscriptionCount,0);
 assert.equal(f.counts().transactions,before+3);assert.equal(proofs,3);assert.equal(reads,6);assert.equal(admissions,2);
 assert.equal(f.external().journalCalls,0);assert.equal(f.external().transfers,0);
 assert.equal(host.status().productionEligible,false);assert.equal(host.status().authorizationReady,false);
 await assert.rejects(host.readHostDeviceBootstrap());assert.equal(f.counts().transactions,before+3);
 host.close();
});
