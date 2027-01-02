'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {mkdtemp,rm}=require('node:fs/promises'),{tmpdir}=require('node:os'),{join}=require('node:path');
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const postgres=require('../cloud-postgres'),{postgresRecoveryMigration}=require('../cloud-portable-recovery');
const {ledger}=require('../cloud-ledger'),{router}=require('../cloud-router'),{budget}=require('../cloud-storage'),{roomKey}=require('../calendar-neon');
const {createNativeAlertReceipts,receiptName}=require('../cloud-native-alert-receipt');
const {createNativeWriteLogSlot,nativeWriteLogNamespace,nativeWriteLogGrantSubject,nativeWriteLogKeyDigest,nativeWriteLogDoBinding,nativeWriteLogDoGrantSubject}=require('../cloud-native-write-log-protocol');
const {createNativeDoWriteLog,nativeDoAppendSubject}=require('../cloud-native-do-write-log');
const {createNativeAlertWriteOrchestration}=require('../cloud-native-alert-write-orchestration');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),raw=JSON.stringify;
const signer=()=>{const s=crypto.generateKeyPairSync('ed25519'),pem=s.publicKey.export({type:'spki',format:'pem'}),digest=sha(s.publicKey.export({type:'spki',format:'der'}));return {pem,digest,sign(v){const body=raw(v);return {body,signature:crypto.sign(null,Buffer.from(body),s.privateKey).toString('base64url')};}};};
const env={DATABASE_URL:'postgresql://synthetic:unused@synthetic.neon.tech:5432/synthetic',SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:unused@aws-0-test.pooler.supabase.com:5432/postgres'};
const d1env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',CLOUDFLARE_API_TOKEN:'isolated-only'};
const stableKey='ab'.repeat(32),scope=roomKey('isolated do receipt owner');
test('actual local DO append-before-native ordering, exact durable result, lost ACK, external pins and owner epoch fencing',{timeout:180000},async t=>{
 const db={},engines={},pools=[],events=[];let nativeCtes=0,loseNativeAck=false;
 for(const name of ['Neon','Supabase']){
  const pg=engines[name]=new PGlite();t.after(()=>pg.close());await pg.exec('CREATE SCHEMA ytmr_live');
  const pool=postgres.poolFor(name,env);pools.push(pool);let tail=Promise.resolve();
  pool.connect=async()=>{let release;const prior=tail;tail=new Promise(r=>{release=r;});await prior;let mutation=false;
   return {release,async query(sql,p){
    if(typeof sql==='object')return pg.query(sql.text,sql.values);
    if(sql.startsWith('BEGIN;')){await pg.exec(sql);return {rows:[]};}
    if(sql.startsWith('WITH changed AS (')){nativeCtes++;mutation=true;events.push('native-effect');}
    const out=await pg.query(sql,p);
    if(sql==='COMMIT'&&mutation&&loseNativeAck){loseNativeAck=false;throw Error('lost native commit response');}
    return out;
   }};
  };
  db[name]=postgres.endpoint(name,pool,()=>{},null);await db[name].init();await db[name].transaction(async q=>{for(const x of postgresRecoveryMigration())await q(x.sql);});
 }
 t.after(async()=>{await Promise.all(pools.map(p=>p.end()));});
 const initial=await db.Supabase.transaction(async q=>{
  await q('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES($1,$2::jsonb)',[scope,'{"readAt":7,"documents":false,"future":9007199254740993123}']);
  const cp=await db.Neon.transaction(target=>postgres.copy(q,target,71,'99',false));
  await q("UPDATE ytmr_writer_guard SET phase='frozen',epoch=71,revision=$1,digest=$2 WHERE id=1",[cp.cursor,cp.digest]);
  return {source:'Supabase',ready:true,epoch:71,cursor:cp.cursor,digest:cp.digest,verifiedAt:Date.now()-1000,tables:18,history:[]};
 });
 const witnessDB=new DatabaseSync(':memory:');t.after(()=>witnessDB.close());witnessDB.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');witnessDB.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(raw(initial));
 let witnessWrites=0;
 const witness=ledger(d1env,()=>{},undefined,async(_url,req)=>{const {sql,params}=JSON.parse(req.body);if(!sql.startsWith('SELECT'))witnessWrites++;return {ok:true,json:async()=>({success:true,result:[{success:true,results:witnessDB.prepare(sql).all(...params),meta:{served_by_primary:true}}]})};});
 const r=router({db,witness,stores:{neon:budget('Neon','writer',50000,true,Date.now),supabase:budget('Supabase','writer',50000,true,Date.now)},now:Date.now,log:()=>{}});await r.init();
 const nativeAlertReceipts=createNativeAlertReceipts({router:r,key:stableKey,now:Date.now});assert(nativeAlertReceipts);
 // Independent DO authority is a *synthetic isolated* post-retirement domain.
 // The legacy native adapter remains separately guarded; this experiment
 // proves journal ordering/recovery, not a valid production cutover.
 const namespace=sha('authority namespace'),generation=sha('generation'),deploymentDigest=sha('deployment');
 const cp={revision:'100',digest:sha('checkpoint'),schema:1,tables:18};
 const legacy={migrationId:sha('migration'),witnessDigest:sha('witness'),migrationWitnessDigest:sha('migration witness'),retiredWitnessDigest:sha('retired witness'),source:'Supabase',epoch:'70',checkpoint:cp};
 const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Supabase',legacyEpoch:'70',retiredEpoch:'71',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'71',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:sha(n)}]))};
 const retired={version:3,namespace,index:'1',phase:'retired_read_only',epoch:'71',owner:null,legacy,retirement,checkpoint:cp,transfer:null};
 const pending={...retired,index:'2',phase:'pending',epoch:'72',owner:'Supabase',transfer:{id:sha('transfer'),from:null,target:'Supabase',priorEpoch:'71',checkpoint:cp}};
 const active={...pending,index:'3',phase:'active'};
 const ptr=x=>({index:x.index,epoch:x.epoch,digest:sha(raw(x)),raw:raw(x)});
 const j1={version:1,namespace,sequence:'1',phase:'committed',committed:ptr(retired),proposal:null};
 const j2={...j1,sequence:'2',phase:'pending',proposal:ptr(pending)};
 const j3={...j1,sequence:'3',committed:ptr(pending)};
 const j4={...j1,sequence:'4',phase:'pending',committed:ptr(pending),proposal:ptr(active)};
 const j5={...j1,sequence:'5',committed:ptr(active)};
 const authoritySigner=signer(),floorSigner=signer(),appSigner=signer();
 const authorityUrl='https://authority.fixture.invalid/v1/native-independent-authority',endpointUrl='https://authority.fixture.invalid/v1/native-independent-application-log',dailyBudget={requests:64,reads:500000,writes:8192};
 const key=()=>crypto.randomBytes(32).toString('hex'),authorityRead=key(),authorityCas=key(),appRead=key(),appAppend=key();
 const dir=await mkdtemp(join(tmpdir(),'ytmr-do-app-journal-'));let mf,stub,objectId=sha('temporary placeholder');
 t.after(async()=>{await mf?.dispose();await rm(dir,{recursive:true,force:true});assert.equal(outboundAttempts,0,'No Workerd outbound network attempts');});
 const floor={index:'1',authorityDigest:sha('synthetic prior authority'),raw:raw({version:1,kind:'native-independent-app-log-baseline-v1',namespace:nativeWriteLogNamespace(deploymentDigest),generation,index:'1',authorityDigest:sha('synthetic prior authority'),checkpointDigest:sha('isolated checkpoint')})};floor.headDigest=sha(floor.raw);
 // Canonical field order, retained head does not carry any user data.
 const retainedFloor={index:floor.index,authorityDigest:floor.authorityDigest,headDigest:floor.headDigest,raw:floor.raw};
 const authorityPin=()=>({namespace,generation,deploymentDigest,objectId,genesisDigest:sha(raw(j1)),endpointDigest:sha(authorityUrl),verifierDigest:authoritySigner.digest,floorVerifierDigest:floorSigner.digest,budgetDigest:sha(raw(dailyBudget))});
 const appPin=()=>({version:1,authorityPinDigest:sha(raw(authorityPin())),namespace:nativeWriteLogNamespace(deploymentDigest),generation,journalResourceDigest:sha(raw(['ytmr-native-do-app-log-resource-v1',objectId,generation,deploymentDigest])),journalKeyDigest:nativeWriteLogKeyDigest(stableKey),grantVerifierDigest:appSigner.digest,ownerResources:{Neon:postgres.endpointResourceDigest(db.Neon),Supabase:postgres.endpointResourceDigest(db.Supabase),'Cloudflare D1':sha('isolated d1'),Turso:sha('isolated turso')},authorityReserveRequests:8});
 // Test-only fixture initialization, never a production Worker route.
 const entry=`import nativeEntry,{NativeIndependentAuthority,NATIVE_AUTHORITY_DO_DDL} from './native-independent-authority-do.mjs';
 import {NATIVE_APPLICATION_LOG_DDL} from './native-independent-application-log-do.mjs';
 import {createHash} from 'node:crypto';
 const sha=x=>createHash('sha256').update(x).digest('hex');
 export class LocalFixture extends NativeIndependentAuthority{
  async fetch(req){const path=new URL(req.url).pathname;
   if(path==='/fixture-init'){const {pin,applicationPin,history,appFloor}=await req.json();
    return this.ctx.storage.transactionSync(()=>{for(const ddl of NATIVE_AUTHORITY_DO_DDL)this.sql.exec(ddl);for(const ddl of NATIVE_APPLICATION_LOG_DDL)this.sql.exec(ddl);
      this.sql.exec('INSERT INTO authority_marker VALUES(1,?,0,?,0,0,0)',JSON.stringify(pin),new Date().toISOString().slice(0,10));
      for(const x of history)this.sql.exec('INSERT INTO authority_history VALUES(?,?,?,?,?)',Number(x.sequence),x.raw,sha(x.raw),x.priorDigest,x.proofRaw);
      this.sql.exec('INSERT INTO application_marker VALUES(1,?,CAST(? AS INTEGER),?)',JSON.stringify(applicationPin),appFloor.index,appFloor.headDigest);
      this.sql.exec("INSERT INTO application_history VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",Number(appFloor.index),appFloor.authorityDigest,appFloor.headDigest,appFloor.raw,'','baseline','','','','','','');
      return new Response(null,{status:201});});}
   if(path==='/fixture-app-count')return Response.json(this.sql.exec('SELECT count(*) AS n FROM application_history').toArray()[0].n);
   return super.fetch(req);
  }
 }
 export default nativeEntry;`;
 const here=__dirname,server=join(here,'..');
 // Source-only safety gate: any global Workerd fetch/connect is handled
 // locally, never forwarded to an external endpoint.
 let outboundAttempts=0;
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-do-app-log-local-test',cf:false,outboundService:()=>{outboundAttempts++;return new Response('Outbound network disabled for local fixture',{status:502});},modulesRoot:server,modules:[
  {type:'ESModule',path:join(here,'native-app-log-test-entry.mjs'),contents:entry},
  {type:'ESModule',path:join(here,'native-independent-authority-do.mjs')},
  {type:'ESModule',path:join(here,'native-independent-application-log-do.mjs')},
  {type:'ESModule',path:join(server,'cloud-witness-journal.mjs')},
  {type:'CommonJS',path:join(server,'cloud-portable.js')},
  {type:'CommonJS',path:join(server,'cloud-native-write-log-protocol.js')}],compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],
  durableObjects:{NATIVE_AUTHORITY_DO:{className:'LocalFixture',useSQLite:true}},resourcePersistencePath:dir,
  ratelimits:{NATIVE_AUTHORITY_RATE_LIMITER:{namespace_id:'1729',simple:{limit:200,period:60}},NATIVE_APP_LOG_RATE_LIMITER:{namespace_id:'1730',simple:{limit:200,period:60}}},
  bindings:{NATIVE_AUTHORITY_ENABLED:'true',NATIVE_AUTHORITY_NAMESPACE:namespace,NATIVE_AUTHORITY_GENERATION:generation,NATIVE_AUTHORITY_DEPLOYMENT_DIGEST:deploymentDigest,NATIVE_AUTHORITY_OBJECT_ID:objectId,NATIVE_AUTHORITY_GENESIS_DIGEST:sha(raw(j1)),NATIVE_AUTHORITY_ENDPOINT_DIGEST:sha(authorityUrl),NATIVE_AUTHORITY_VERIFIER_DIGEST:authoritySigner.digest,NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST:floorSigner.digest,NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY:floorSigner.pem,NATIVE_AUTHORITY_BUDGET_DIGEST:sha(raw(dailyBudget)),NATIVE_AUTHORITY_DAILY_REQUESTS:String(dailyBudget.requests),NATIVE_AUTHORITY_DAILY_READ_ROWS:String(dailyBudget.reads),NATIVE_AUTHORITY_DAILY_WRITE_ROWS:String(dailyBudget.writes),NATIVE_AUTHORITY_VERIFICATION_KEY:authoritySigner.pem,NATIVE_AUTHORITY_READ_KEY:authorityRead,NATIVE_AUTHORITY_CAS_KEY:authorityCas,
   NATIVE_APP_LOG_ENABLED:'true',NATIVE_APP_LOG_PIN_RAW:raw(appPin()),NATIVE_APP_LOG_PIN_DIGEST:sha(raw(appPin())),NATIVE_APP_LOG_READ_KEY:appRead,NATIVE_APP_LOG_APPEND_KEY:appAppend,NATIVE_APP_LOG_VERIFICATION_KEY:appSigner.pem},telemetry:{enabled:false}}));
 const attach=async()=>{const ns=await mf.getDurableObjectNamespace('NATIVE_AUTHORITY_DO'),id=ns.idFromName('isolated-app-authority');stub=ns.get(id);return id.toString();};
 mf=start();objectId=await attach();await mf.dispose();mf=start();assert.equal(await attach(),objectId);
 const ap=authorityPin(),app=appPin(),pinDigest=sha(raw(ap)),authorityFloor={sequence:'5',digest:sha(raw(j5))};
 const now=Date.now(),history=[j1,j2,j3,j4,j5].map((j,i,list)=>({sequence:j.sequence,raw:raw(j),priorDigest:i?sha(raw(list[i-1])):'',proofRaw:i?raw(authoritySigner.sign({version:1,kind:'native-authority-transition-proof-v1',pinDigest,beforeDigest:sha(raw(list[i-1])),afterDigest:sha(raw(j)),evidenceDigest:sha('synthetic test transition'),issuedAt:now-10,expiresAt:now+60000})):''}));
 assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:raw({pin:ap,applicationPin:app,history,appFloor:retainedFloor})})).status,201);
 const binding={version:1,deploymentDigest,generation,authorityDigest:ptr(active).digest,ownerProvider:'Supabase',ownerResourceDigest:app.ownerResources.Supabase,ownerEpoch:'72',journalDomain:'Cloudflare DO',journalResourceDigest:app.journalResourceDigest,journalKeyDigest:app.journalKeyDigest,scope,operationId:crypto.randomUUID(),readAt:now-100,acceptedAt:now};
 const grant=(b=binding,f=retainedFloor)=>appSigner.sign({version:1,kind:'native-alert-write-slot-grant-do-v1',subjectDigest:nativeWriteLogDoGrantSubject(nativeWriteLogDoBinding(b,stableKey),f),issuedAt:now-1,expiresAt:now+240000});
 const slotOptions={binding,retainedHead:retainedFloor,key:stableKey,verificationKey:appSigner.pem,verificationKeyDigest:appSigner.digest,grantProof:grant()};
 const slot=createNativeWriteLogSlot(slotOptions);
 // Exact private identity remains relay-side; even scope/UUID collision
 // across a changed request cannot allocate another opaque handle.
 assert.equal(Object.hasOwn(slot.opaqueBinding,'scope'),false);
 assert.equal(Object.hasOwn(slot.opaqueBinding,'operationId'),false);
 assert.equal(Object.hasOwn(slot.opaqueBinding,'readAt'),false);
 assert.equal(Object.hasOwn(slot.opaqueBinding,'acceptedAt'),false);
 const changedScope=nativeWriteLogDoBinding({...binding,scope:sha('another room'),acceptedAt:binding.acceptedAt+1},stableKey);
 assert.equal(changedScope.operationHandle,slot.opaqueBinding.operationHandle);
 assert.notEqual(changedScope.operationCommitment,slot.opaqueBinding.operationCommitment);
 const changedGeneration=nativeWriteLogDoBinding({...binding,generation:sha('new generation'),ownerEpoch:'73'},stableKey);
 assert.equal(changedGeneration.operationHandle,slot.opaqueBinding.operationHandle);
 assert.notEqual(changedGeneration.operationCommitment,slot.opaqueBinding.operationCommitment);
 assert.throws(()=>nativeWriteLogGrantSubject(binding,retainedFloor),/unavailable/);
 const badRaw=raw({...JSON.parse(retainedFloor.raw),scope:binding.scope}),badFloor={...retainedFloor,raw:badRaw,headDigest:sha(badRaw)};
 assert.throws(()=>nativeWriteLogDoGrantSubject(slot.opaqueBinding,badFloor),/conflict/);
 let externalLatest=retainedFloor,externalAuthority=authorityFloor,loseIntentAck=false,loseResultAck=false,callLog=[],allowReserve=true;
 const make=({useSlot=slot,pin=externalLatest,extra={}}={})=>createNativeDoWriteLog({slot:useSlot,endpointUrl,authorityPin:ap,appPin:app,readKey:appRead,appendKey:appAppend,authorityFloor,retainedLatestHead:pin,verificationKey:appSigner.pem,floorVerificationKey:floorSigner.pem,
  readExternalAuthorityFloorProof:async()=>floorSigner.sign({version:1,kind:'native-authority-external-floor-v1',pinDigest,...externalAuthority,restoreControlDigest:sha('synthetic independently held floor'),issuedAt:Date.now()-1,expiresAt:Date.now()+30000}),
  readLatestPinProof:async()=>({head:externalLatest,proof:appSigner.sign({version:1,kind:'native-write-log-latest-pin-v1',subjectDigest:useSlot.latestPinSubject(externalLatest),issuedAt:Date.now()-1,expiresAt:Date.now()+30000})}),
  readAppendProof:async x=>appSigner.sign({version:1,kind:'native-app-log-append-proof-v1',subjectDigest:nativeDoAppendSubject(useSlot,x.authorityHeadDigest,x.expectedHead,x.record),issuedAt:Date.now()-1,expiresAt:Date.now()+30000}),
  reserve:async()=>allowReserve,
  fetchImpl:async(u,o)=>{const b=JSON.parse(o.body);callLog.push(b.op);
   assert.deepEqual(b.binding,useSlot.opaqueBinding);
   assert(!o.body.includes(binding.scope));assert(!o.body.includes(binding.operationId));
   assert(!o.body.includes('"readAt"'));assert(!o.body.includes('"acceptedAt"'));const response=await mf.dispatchFetch(u,o);if(response.status===200&&b.op==='append'){
   const isIntent=b.record.index===useSlot.indices.intent;events.push(isIntent?'do-intent-committed':'do-result-committed');
   if(isIntent&&loseIntentAck){loseIntentAck=false;throw Error('lost intent response after DO output gate');}
   if(!isIntent&&loseResultAck){loseResultAck=false;throw Error('lost result response after DO output gate');}
  }return response;},...extra});
 const run=log=>createNativeAlertWriteOrchestration({log,nativeAlertReceipts}).submit({verifyOwner:()=>true});
 const count=async()=>await (await stub.fetch('https://fixture.invalid/fixture-app-count',{method:'POST'})).json();
 const nativeRow=async()=> (await engines.Supabase.query('SELECT data::text AS data FROM ytmr_live.ytmr_ops_prefs_v1 WHERE scope=$1',[scope])).rows[0].data;
 const nativeReceipt=async()=> (await engines.Supabase.query('SELECT data::text AS data FROM ytmr_live.ytmr_private_config_v1 WHERE name=$1',[receiptName(binding.operationId)])).rows[0]?.data;
 const before=await nativeRow(),initialCount=await count();
 allowReserve=false;const beforeCalls=callLog.length;assert.equal((await run(make())).status,'pending_confirmation');assert.equal(callLog.length,beforeCalls);allowReserve=true;
 const wrong={...binding,ownerEpoch:'73'},wrongSlot=createNativeWriteLogSlot({...slotOptions,binding:wrong,grantProof:grant(wrong)});
 assert.equal((await run(make({useSlot:wrongSlot}))).status,'pending_confirmation');assert.equal(await count(),initialCount);assert.equal(nativeCtes,0);
 const first=make();loseIntentAck=true;assert.equal((await run(first)).status,'pending_confirmation');assert.equal(await count(),initialCount+1);assert.equal(nativeCtes,0);assert.equal(await nativeRow(),before);
 // Current DO history can be diagnostic before the external antirollback
 // retained latest catches up; no native mutation admitted in that gap.
 const observed=await first.readSlot();assert.equal(observed.state,'intent');assert.equal((await run(first)).status,'pending_confirmation');assert.equal(nativeCtes,0);
 externalLatest=observed.intentHead;
 const reused={...binding,scope:sha('different room reuse')},reusedSlot=createNativeWriteLogSlot({...slotOptions,binding:reused,grantProof:grant(reused)});
 assert.equal(reusedSlot.opaqueBinding.operationHandle,slot.opaqueBinding.operationHandle);
 assert.notEqual(reusedSlot.opaqueBinding.operationCommitment,slot.opaqueBinding.operationCommitment);
 assert.equal((await run(make({useSlot:reusedSlot}))).status,'pending_confirmation');
 assert.equal(nativeCtes,0);assert.equal(await count(),initialCount+1);
 await mf.dispose();mf=start();assert.equal(await attach(),objectId);
 const renewed=createNativeWriteLogSlot(slotOptions),second=make({useSlot:renewed});loseNativeAck=true;
 assert.equal((await run(second)).status,'pending_confirmation');assert.equal(nativeCtes,1);assert.equal(await count(),initialCount+1);assert(await nativeReceipt());assert((await nativeRow()).includes('9007199254740993123'));
 assert(events.indexOf('do-intent-committed')<events.indexOf('native-effect'));
 loseResultAck=true;assert.equal((await run(second)).status,'pending_confirmation');assert.equal(nativeCtes,1);assert.equal(await count(),initialCount+2);
 const observedResult=await second.readSlot();assert.equal(observedResult.state,'result');
 assert.equal((await run(second)).status,'pending_confirmation');externalLatest=observedResult.resultHead;
 const result=renewed.decodeResult(observedResult.resultHead,observedResult.intentHead);
 assert.equal(result.nativeResult.receipt.durableJournalAck,false);assert.equal(result.nativeResult.receipt.independentAcceptance,false);
 const priorNative=nativeCtes,priorWrites=witnessWrites;
 await mf.dispose();mf=start();assert.equal(await attach(),objectId);
 const done=await run(make({useSlot:createNativeWriteLogSlot(slotOptions)}));
 assert.equal(done.status,'historical_do_result_verified');assert.equal(done.applicationAck,false);assert.equal(done.independentAuthorityActivated,false);assert.equal(done.independentDurableLogConfirmed,false);assert.equal(nativeCtes,priorNative);assert.equal(witnessWrites,priorWrites);

 // A second, independently signed named slot follows the legacy alert.
 const {createNativeProvider,nativeProviderMigration}=require('../cloud-native-provider');
 const {createOwnerRuntime}=require('../cloud-native-owner-runtime');
 const {GUARD}=require('../cloud-sqlite-fence');
 const pg=engines.Supabase;
 const lease={namespace,provider:'Supabase',resourceDigest:binding.ownerResourceDigest,epoch:'72',revision:'0'};
 await pg.exec('CREATE SCHEMA isolated_named; SET search_path TO isolated_named');
 for(const {sql} of [...postgresRecoveryMigration(),...nativeProviderMigration('Supabase')])await pg.exec(sql);
 await pg.query('INSERT INTO ytmr_native_owner_binding VALUES(1,$1,$2,$3)',[namespace,lease.provider,lease.resourceDigest]);
 await pg.exec("UPDATE "+GUARD+" SET phase='active',epoch=72");
 const provider=createNativeProvider({provider:'Supabase',transaction:fn=>pg.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows))});
 const namedBinding={...binding,operationId:crypto.randomUUID()};
 const prior=externalLatest;
 let namedSlot;
 const {createJournalStore,journalStoreDDL}=require('../cloud-native-journal-store');
 const {localWireTransport}=require('../cloud-local-named-wire-fixture');
 const backing=new DatabaseSync(':memory:');t.after(()=>backing.close());
 backing.exec(journalStoreDDL);
 const chunks=new Map();
 const store=createJournalStore({provider:'Cloudflare D1',binding:localWireTransport('d1',backing),
  reserve:()=>true,verifyRetained:({ids})=>ids.every(x=>{
   const v=backing.prepare('SELECT body FROM ytmr_native_journal_objects WHERE id=?').get(x.id)?.body;
   if(!v||sha(v)!==x.digest)return false;
   chunks.set(x.id,v);return true;
  })});
 const {payloadStore}=store;
 const base=await provider.capture(lease,()=>true);
 let savedImage,interrupt=true;
 const retention=require('../cloud-native-journal-recovery').createRecoveryRetention({
  key:Buffer.from(stableKey,'hex'),budget:()=>true,loadBase:async()=>({data:base,digest:base.digest}),
  putIfAbsent:store.putIfAbsent,read:async to=>{
   if(interrupt){interrupt=false;throw Error('crash after immutable image insert');}
   return savedImage=await store.read(to);
  },
  verifyPin:async p=>p.headDigest===prior.headDigest||p.headDigest===externalLatest.headDigest
 });
 const validators=Array.from({length:3},()=>{
  const keys=crypto.generateKeyPairSync('ed25519');
  return {publicKey:keys.publicKey.export({type:'spki',format:'pem'}),read:async request=>{
   const {revision,digest,index,headDigest}=savedImage?.to??{...prior,revision:'0',digest:base.digest};
   const signature=crypto.sign(null,Buffer.from(raw([request,revision,digest,index,headDigest])),keys.privateKey).toString('base64url');
   return {revision,digest,index,headDigest,signature};
  }};
 });
 const journal=createOwnerRuntime({retention,provider,validators,budget:()=>true,requestContext:()=>({scope}),authorize:()=>true,
  pin:{...lease,generation,authorityDigest:binding.authorityDigest,qualificationDigest:sha('synthetic qualification'),
   journalResourceDigest:app.journalResourceDigest,deploymentDigest,verificationKeyDigest:appSigner.digest,journalKeyDigest:app.journalKeyDigest,
   index:prior.index,headDigest:prior.headDigest,digest:base.digest,uncertaintyMs:100,commitMarginMs:2000},
  openLog:({namedBatch})=>{
   if(!namedSlot){
    const opaque=nativeWriteLogDoBinding(namedBinding,stableKey,namedBatch);
    const grantProof=appSigner.sign({version:1,kind:'native-named-batch-grant-do-v1',subjectDigest:nativeWriteLogDoGrantSubject(opaque,prior),issuedAt:now-1,expiresAt:now+240000});
    const options={...slotOptions,binding:namedBinding,retainedHead:prior,namedBatch,grantProof};
    assert.throws(()=>createNativeWriteLogSlot({...options,namedBatch:null}));
    assert.throws(()=>createNativeWriteLogSlot({...options,namedBatch:{...namedBatch,name:'revokeDevice'}}));
    namedSlot=createNativeWriteLogSlot(options);
   }
   return make({useSlot:namedSlot,extra:{payloadStore,readLatestPinProof:async({observedHead})=>{
    if(BigInt(observedHead.index)>BigInt(externalLatest.index))externalLatest=observedHead;
    return {head:externalLatest,proof:appSigner.sign({version:1,kind:'native-write-log-latest-pin-v1',subjectDigest:namedSlot.latestPinSubject(externalLatest),issuedAt:Date.now()-1,expiresAt:Date.now()+30000})};
   }}});
  }
 });
 const submit=()=>journal.invoke('savePreferences',[{scope,data:JSON.stringify({named:true,large:'private-marker'.repeat(5500)})}],{scope,operationIds:[namedBinding.operationId]});
 // The fixture custodian learns a new head on the following observation.
 await assert.rejects(submit(),/crash after immutable image insert/);
 assert.equal(journal.status().state,'protected');
 await assert.rejects(journal.invoke('loadPreferences',[{scope}],{scope}));
 const returned=await submit();
 assert.equal(journal.status().revision,'1');
 assert.equal(journal.status().state,'verified');
 lease.revision="1";
 const stored=await make({useSlot:namedSlot}).readSlot();
 assert.equal(stored.state,"result");
 assert(!stored.intentHead.raw.includes(scope));
 assert.deepEqual(externalLatest,stored.resultHead);
 assert.equal(chunks.size,2);
 for(const value of chunks.values())assert(!value.includes('private-marker'));
 await assert.rejects(namedSlot.retainPayload({...payloadStore,read:()=>null}));
 await assert.rejects(namedSlot.retainPayload({...payloadStore,verifyRetained:()=>false}));
 assert.equal(savedImage.to.headDigest,externalLatest.headDigest);
 assert(!JSON.stringify(savedImage).includes(scope));
 assert.deepEqual(await submit(),returned);
 await assert.rejects(journal.invoke('savePreferences',[{scope,data:'{}'}],{scope,operationIds:[namedBinding.operationId]}),/unconfirmed/);
 assert.equal((await pg.query('SELECT count(*) AS n FROM ytmr_native_operation_receipts')).rows[0].n,1);
 assert.equal((await pg.query('SELECT data FROM ytmr_ops_prefs_v1')).rows[0].data.named,true);
});
