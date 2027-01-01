import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign,randomBytes,randomUUID,createCipheriv,hkdfSync} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import protocol from '../cloud-native-write-log-protocol.js';
import {createNativeDoAuthorityClient} from './native-independent-authority-do.mjs';
import {applicationConfig,appMac,appAppendSubject,appDrainSubject,appResourceDigest} from './native-independent-application-log-do.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),h=x=>sha(x),raw=JSON.stringify;
const namespace=h('authority namespace'),generation=h('generation'),deploymentDigest=h('deployment'),cp={revision:'100',digest:h('checkpoint'),schema:1,tables:18};
const legacy={migrationId:h('migration'),witnessDigest:h('witness'),migrationWitnessDigest:h('migration witness'),retiredWitnessDigest:h('retired witness'),source:'Supabase',epoch:'19',checkpoint:cp};
const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Supabase',legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:h(n+' floor')}]))};
const retired={version:3,namespace,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null};
const pending={...retired,index:'2',phase:'pending',epoch:'21',owner:'Supabase',transfer:{id:h('transfer'),from:null,target:'Supabase',priorEpoch:'20',checkpoint:cp}};
const active={...pending,index:'3',phase:'active'},sealed={...active,index:'4',phase:'sealed'};
const ptr=x=>({index:x.index,epoch:x.epoch,digest:sha(raw(x)),raw:raw(x)});
const j=(seq,committed,proposal=null)=>raw({version:1,namespace,sequence:String(seq),phase:proposal?'pending':'committed',committed:ptr(committed),proposal:proposal?ptr(proposal):null});
const journal=[j(1,retired),j(2,retired,pending),j(3,pending),j(4,pending,active),j(5,active)],genesisDigest=sha(journal[0]);
const endpointUrl='https://authority.fixture.invalid/v1/native-independent-authority',appUrl='https://authority.fixture.invalid/v1/native-independent-application-log';
const dailyBudget={requests:64,reads:500000,writes:8192},budgetDigest=sha(raw(dailyBudget)),here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const entry=`import nativeEntry,{NativeIndependentAuthority,NATIVE_AUTHORITY_DO_DDL} from './native-independent-authority-do.mjs';
import {NATIVE_APPLICATION_LOG_DDL} from './native-independent-application-log-do.mjs';
export class LocalApplicationOnly extends NativeIndependentAuthority{
 async fetch(req){if(new URL(req.url).pathname==='/fixture-init'){const x=await req.json();return this.ctx.storage.transactionSync(()=>{
  if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name='authority_marker'").toArray().length)return new Response(null,{status:409});
  for(const ddl of [...NATIVE_AUTHORITY_DO_DDL,...NATIVE_APPLICATION_LOG_DDL])this.sql.exec(ddl);
  this.sql.exec('INSERT INTO authority_marker VALUES(1,?,0,?,0,0,0)',JSON.stringify(x.pin),new Date().toISOString().slice(0,10));
  for(const v of x.journal)this.sql.exec('INSERT INTO authority_history VALUES(CAST(? AS INTEGER),?,?,?,?)',v.sequence,v.raw,v.digest,v.priorDigest,v.proofRaw);
  this.sql.exec('INSERT INTO application_marker VALUES(1,?,CAST(? AS INTEGER),?)',JSON.stringify(x.appPin),x.baseline.index,x.baseline.headDigest);
  this.sql.exec('INSERT INTO application_history VALUES(CAST(? AS INTEGER),?,?,?,?,?,?,?,?,?,?,?)',x.baseline.index,x.baseline.authorityDigest,x.baseline.headDigest,x.baseline.raw,'','baseline','','','','','','');
  return new Response(null,{status:201});
 });}
 if(new URL(req.url).pathname==='/fixture-app-count')return Response.json(this.sql.exec('SELECT count(*) AS count FROM application_history').toArray()[0].count);
 if(new URL(req.url).pathname==='/fixture-authority-summary')return Response.json({sequence:this.sql.exec('SELECT CAST(sequence AS TEXT) AS sequence FROM authority_history ORDER BY authority_history.sequence DESC LIMIT 1').toArray()[0]?.sequence??null,appPhase:this.sql.exec('SELECT phase FROM application_history ORDER BY application_history.idx DESC LIMIT 1').toArray()[0]?.phase??null,charged:this.sql.exec('SELECT used_requests FROM authority_marker WHERE id=1').toArray()[0]?.used_requests??null});
 if(new URL(req.url).pathname==='/fixture-app-audit')return Response.json(this.sql.exec('SELECT operation_handle,raw,binding_digest,grant_subject,authority_head_digest,grant_proof,latest_proof,append_proof FROM application_history ORDER BY application_history.idx LIMIT 4').toArray());
 return super.fetch(req);}
}
export default nativeEntry;`;
const signer=()=>{const {publicKey,privateKey}=generateKeyPairSync('ed25519');return {pem:publicKey.export({type:'spki',format:'pem'}),digest:sha(publicKey.export({type:'spki',format:'der'})),envelope:v=>{const body=raw(v);return {body,signature:sign(null,Buffer.from(body),privateKey).toString('base64url')};}};};
const key=()=>randomBytes(32).toString('hex');
test('actual single native DO serializes encrypted typed app intents/results with ACTIVE authority and blocks transfer until verified drain',{timeout:120000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-native-app-log-do-')),transition=signer(),floorSigner=signer(),appSigner=signer();
 const authRead=key(),authCas=key(),appRead=key(),appAppend=key(),journalKey=key(),ownerResources=Object.fromEntries(['Neon','Supabase','Cloudflare D1','Turso'].map(n=>[n,h(n+' resource')]));
 let mf,stub,objectId=h('unresolved local object'),env,p,config,appPin,baseline;
 // Source-only safety gate: any global Workerd fetch/connect is handled
 // locally, never forwarded to an external endpoint.
 let outboundAttempts=0;
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-native-app-log-local',modulesRoot:server,modules:[
  {type:'ESModule',path:join(here,'native-app-local-entry.mjs'),contents:entry},
  {type:'ESModule',path:join(here,'native-independent-authority-do.mjs')},
  {type:'ESModule',path:join(here,'native-independent-application-log-do.mjs')},
  {type:'ESModule',path:join(server,'cloud-witness-journal.mjs')},
  {type:'CommonJS',path:join(server,'cloud-portable.js')},
  {type:'CommonJS',path:join(server,'cloud-native-write-log-protocol.js')}],compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],cf:false,outboundService:()=>{outboundAttempts++;return new Response('Outbound network disabled for local fixture',{status:502});},
  durableObjects:{NATIVE_AUTHORITY_DO:{className:'LocalApplicationOnly',useSQLite:true}},resourcePersistencePath:dir,
  ratelimits:{NATIVE_AUTHORITY_RATE_LIMITER:{namespace_id:'1951',simple:{limit:100,period:60}},NATIVE_APP_LOG_RATE_LIMITER:{namespace_id:'1952',simple:{limit:100,period:60}}},
  bindings:env??{NATIVE_AUTHORITY_ENABLED:'false'},telemetry:{enabled:false}}));
 const attach=async()=>{const ns=await mf.getDurableObjectNamespace('NATIVE_AUTHORITY_DO'),id=ns.idFromName('single-actual-local-native-app-authority');stub=ns.get(id);return id.toString();};
 try{
  mf=start();objectId=await attach();await mf.dispose();
  p={namespace,generation,deploymentDigest,objectId,genesisDigest,endpointDigest:sha(endpointUrl),verifierDigest:transition.digest,floorVerifierDigest:floorSigner.digest,budgetDigest};
  const pinDigest=sha(raw(p));
  appPin={version:1,authorityPinDigest:pinDigest,namespace:protocol.nativeWriteLogNamespace(deploymentDigest),generation,journalResourceDigest:appResourceDigest(p),journalKeyDigest:protocol.nativeWriteLogKeyDigest(journalKey),grantVerifierDigest:appSigner.digest,ownerResources,authorityReserveRequests:4};
  env={NATIVE_AUTHORITY_ENABLED:'true',NATIVE_AUTHORITY_NAMESPACE:namespace,NATIVE_AUTHORITY_GENERATION:generation,NATIVE_AUTHORITY_DEPLOYMENT_DIGEST:deploymentDigest,NATIVE_AUTHORITY_OBJECT_ID:objectId,NATIVE_AUTHORITY_GENESIS_DIGEST:genesisDigest,NATIVE_AUTHORITY_ENDPOINT_DIGEST:p.endpointDigest,NATIVE_AUTHORITY_VERIFIER_DIGEST:transition.digest,NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST:floorSigner.digest,NATIVE_AUTHORITY_BUDGET_DIGEST:budgetDigest,NATIVE_AUTHORITY_DAILY_REQUESTS:String(dailyBudget.requests),NATIVE_AUTHORITY_DAILY_READ_ROWS:String(dailyBudget.reads),NATIVE_AUTHORITY_DAILY_WRITE_ROWS:String(dailyBudget.writes),NATIVE_AUTHORITY_VERIFICATION_KEY:transition.pem,NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY:floorSigner.pem,NATIVE_AUTHORITY_READ_KEY:authRead,NATIVE_AUTHORITY_CAS_KEY:authCas,NATIVE_APP_LOG_ENABLED:'true',NATIVE_APP_LOG_PIN_RAW:raw(appPin),NATIVE_APP_LOG_PIN_DIGEST:sha(raw(appPin)),NATIVE_APP_LOG_READ_KEY:appRead,NATIVE_APP_LOG_APPEND_KEY:appAppend,NATIVE_APP_LOG_VERIFICATION_KEY:appSigner.pem};
  assert(!Object.values(env).includes(journalKey));config=applicationConfig(env,p,pinDigest);
  const time=Date.now(),transitionProof=(before,after)=>transition.envelope({version:1,kind:'native-authority-transition-proof-v1',pinDigest,beforeDigest:sha(before),afterDigest:sha(after),evidenceDigest:h('local exact transition qualification'),issuedAt:Date.now()-100,expiresAt:Date.now()+60000});
  // Independently seeded synthetic retained baseline at idx8; the actual
  // mark-read intent/result must cross the decimal 9→10 boundary.
  const baselineRaw=raw({version:1,kind:'native-independent-app-log-baseline-v1',namespace:appPin.namespace,generation,index:'8',authorityDigest:sha(raw(retired)),checkpointDigest:cp.digest});
  baseline={index:'8',authorityDigest:sha(raw(retired)),headDigest:sha(baselineRaw),raw:baselineRaw};
  const chain=journal.map((v,i)=>({sequence:String(i+1),raw:v,digest:sha(v),priorDigest:i?sha(journal[i-1]):'',proofRaw:i?raw(transitionProof(journal[i-1],v)):''}));
  mf=start();assert.equal(await attach(),objectId);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:raw({pin:p,appPin,baseline,journal:chain})})).status,201);
  let authorityFloor={sequence:'5',digest:sha(journal[4])};
  const floorProof=(f=authorityFloor)=>floorSigner.envelope({version:1,kind:'native-authority-external-floor-v1',pinDigest,sequence:f.sequence,digest:f.digest,restoreControlDigest:h('local independently retained floor'),issuedAt:Date.now()-10,expiresAt:Date.now()+30000});
  const signed=(kind,subject,issuedAt=Date.now()-100)=>appSigner.envelope({version:1,kind,subjectDigest:subject,issuedAt,expiresAt:Date.now()+60000});
  const binding={version:1,deploymentDigest,generation,authorityDigest:sha(raw(active)),ownerProvider:'Supabase',ownerResourceDigest:ownerResources.Supabase,ownerEpoch:'21',journalDomain:'Cloudflare DO',journalResourceDigest:appPin.journalResourceDigest,journalKeyDigest:appPin.journalKeyDigest,scope:h('scope'),operationId:randomUUID(),readAt:time-1000,acceptedAt:time};
  const grantProof=signed('native-alert-write-slot-grant-do-v1',protocol.nativeWriteLogDoGrantSubject(protocol.nativeWriteLogDoBinding(binding,journalKey),baseline),time-100);
  const slot=protocol.createNativeWriteLogSlot({binding,retainedHead:baseline,key:journalKey,verificationKey:appSigner.pem,verificationKeyDigest:appSigner.digest,grantProof});
  const latestProof=(s,h)=>signed('native-write-log-latest-pin-v1',s.latestPinSubject(h));
  const appCount=async()=>await (await stub.fetch('https://fixture.invalid/fixture-app-count',{method:'POST'})).json();
  async function call(op,s,latest,{record:rec,authorityAnchor=authorityFloor,nonce=key(),role=op==='append'?'append':'read',grant=grantProof}={}){
   const body={version:1,pinDigest,appPinDigest:config.digest,authorityFloor:authorityAnchor,authorityFloorProof:floorProof(authorityAnchor),op,binding:s.opaqueBinding,retainedHead:s.floor,grantProof:grant,latestHead:latest,latestPinProof:latestProof(s,latest)};
   if(rec)Object.assign(body,{expectedHead:latest,record:rec,appendProof:signed('native-app-log-append-proof-v1',appAppendSubject(s.grantSubjectDigest,authorityAnchor.digest,latest,rec))});
   const text=raw(body);assert(!text.includes(s.binding.scope)&&!text.includes(s.binding.operationId)&&!Object.hasOwn(body.binding,'readAt')&&!Object.hasOwn(body.binding,'acceptedAt'));
   const stamp=String(Date.now()),r=await mf.dispatchFetch(appUrl,{method:'POST',headers:{'Content-Type':'application/json','x-app-log-role':role,'x-app-log-timestamp':stamp,'x-app-log-nonce':nonce,'x-app-log-signature':appMac(config,p,role,'request',nonce,stamp,text)},body:text});
   if(r.status!==200)return {status:r.status};
   const response=await r.text();assert.equal(r.headers.get('x-app-log-signature'),appMac(config,p,role,'response',nonce,'200',response));return {status:r.status,...JSON.parse(response)};
  }
  const initial=await call('readSlot',slot,baseline);assert.deepEqual(initial.heads,[baseline]);assert.equal(initial.latestConfirmed,true);
  const intent=slot.buildIntent();assert.equal(intent.index,'9');const accepted=await call('append',slot,baseline,{record:intent});assert.equal(accepted.changed,true);assert.equal(accepted.latestConfirmed,false);assert.equal(accepted.applicationAck,false);assert.equal(await appCount(),2);
  // Lost transport ACK is resolved by exact read, never repeated append.
  const observed=await call('readSlot',slot,baseline);assert.deepEqual(observed.heads,[baseline,intent]);assert.equal(observed.latestConfirmed,false);
  assert.equal((await call('readSlot',slot,intent)).latestConfirmed,true);
  const repeated=await call('append',slot,baseline,{record:intent});assert.equal(repeated.changed,false);assert.equal(await appCount(),2);
  // Same stable UUID with independently signed DIFFERENT request cannot append.
  const otherBinding={...binding,readAt:binding.readAt+1},otherGrant=signed('native-alert-write-slot-grant-do-v1',protocol.nativeWriteLogDoGrantSubject(protocol.nativeWriteLogDoBinding(otherBinding,journalKey),baseline),time-100);
  const other=protocol.createNativeWriteLogSlot({binding:otherBinding,retainedHead:baseline,key:journalKey,verificationKey:appSigner.pem,verificationKeyDigest:appSigner.digest,grantProof:otherGrant});
  assert.equal(other.opaqueBinding.operationHandle,slot.opaqueBinding.operationHandle);assert.notEqual(other.opaqueBinding.operationCommitment,slot.opaqueBinding.operationCommitment);
  assert.equal((await call('readSlot',other,baseline,{grant:otherGrant})).status,503);assert.equal(await appCount(),2);
  // Local-only sanitized diagnostics keep the actual server/client proof
  // behavior untouched. An unexpected rejected CAS identifies its phase,
  // HTTP status and persisted native sequence/phase, not keys or payload.
  const authorityClient=(trace={})=>createNativeDoAuthorityClient({endpointUrl,pin:p,role:'cas',key:authCas,floor:authorityFloor,reserve:async()=>true,verificationKey:transition.pem,floorVerificationKey:floorSigner.pem,readExternalFloorProof:async()=>floorProof(),fetchImpl:async(...args)=>{const res=await mf.dispatchFetch(...args);trace.httpStatus=res.status;return res;}});
  async function checkedAuthorityCas(label,before,after,proof,appDrain){
   const trace={httpStatus:null};
   try{const changed=await authorityClient(trace).cas(before,after,proof,appDrain);assert.equal(changed,true);assert.equal(trace.httpStatus,200);}
   catch(e){
    let state={sequence:null,appPhase:null,charged:null};
    try{const observed=await stub.fetch('https://fixture.invalid/fixture-authority-summary',{method:'POST'});if(observed.status===200)state=await observed.json();}catch{}
    throw new Error('Local authority CAS '+label+' '+JSON.parse(before).sequence+'→'+JSON.parse(after).sequence+' failed: HTTP '+String(trace.httpStatus)+', native sequence '+String(state.sequence)+', app phase '+String(state.appPhase)+', charged '+String(state.charged),{cause:e});
   }
  }
  const authorityBefore=journal[4],preseal=j(6,active,sealed);
  const drain=h=>({head:h,proof:signed('native-app-log-drain-proof-v1',appDrainSubject(config,authorityFloor.digest,h))});
  // Even a valid external drain signature over an OPEN intent cannot pass
  // native same-object authority CAS. No old physical work can be licensed
  // across an unresolved intent. Future recoverable transfer is separate.
  const openDrainTrace={httpStatus:null};
  await assert.rejects(authorityClient(openDrainTrace).cas(authorityBefore,preseal,transitionProof(authorityBefore,preseal),drain(intent)));
  assert.equal(openDrainTrace.httpStatus,503,'Open intent must be denied by native authority drain, not an invalid request or transport');
  assert.equal(await authorityClient().read(),authorityBefore);
  // Synthetic native receipt ciphertext (actual protocol AEAD validation).
  // No application database is bound to the DO; agent's separate combined
  // test uses real PGlite native materialization.
  const material=cryptoNative(journalKey,binding,slot,intent,Date.now());
  const result=slot.buildResult(intent,material);assert.equal(result.index,'10');const completed=await call('append',slot,intent,{record:result});assert.equal(completed.changed,true);assert.equal(await appCount(),3);
  const rows=await (await stub.fetch('https://fixture.invalid/fixture-app-audit',{method:'POST'})).json();assert.deepEqual(rows.map(r=>r.operation_handle),['',slot.opaqueBinding.operationHandle,slot.opaqueBinding.operationHandle]);const saved=raw(rows);assert(!saved.includes(binding.operationId)&&!saved.includes(binding.scope));
  assert.equal((await call('readSlot',slot,result)).latestConfirmed,true);
  // Native safe seal preclaim now works only with independent exact result
  // drain. The previous ACTIVE grant cannot accept new logical app records.
  await checkedAuthorityCas('seal-preclaim',authorityBefore,preseal,transitionProof(authorityBefore,preseal),drain(result));
  const stale=await call('append',slot,intent,{record:result});assert.equal(stale.status,503);assert.equal(await appCount(),3);
  authorityFloor={sequence:'6',digest:sha(preseal)};const committedSeal=j(7,sealed);
  await checkedAuthorityCas('seal-finalize',preseal,committedSeal,transitionProof(preseal,committedSeal),drain(result));
  authorityFloor={sequence:'7',digest:sha(committedSeal)};
  assert.equal((await call('readSlot',slot,result)).status,503);
  // New ACTIVE epoch under independently anchored same-object history.
  const nextPending={...sealed,index:'5',phase:'pending',epoch:'22',owner:'Neon',transfer:{id:h('second exact transfer'),from:'Supabase',target:'Neon',priorEpoch:'21',checkpoint:cp}};
  const nextActive={...nextPending,index:'6',phase:'active'},nextJournal=[j(8,sealed,nextPending),j(9,nextPending),j(10,nextPending,nextActive),j(11,nextActive)];
  let previous=committedSeal;
  const stages=['new-owner-pending-preclaim','new-owner-pending-finalize','new-owner-active-preclaim','new-owner-active-finalize'];
  for(const [i,after] of nextJournal.entries()){await checkedAuthorityCas(stages[i],previous,after,transitionProof(previous,after),drain(result));authorityFloor={sequence:JSON.parse(after).sequence,digest:sha(after)};previous=after;}
  // Exact native authority suffix sequence9,10,11 must sort numerically.
  // This older synthetic external floor is diagnostic-only, never grants
  // the newer authority or allows another CAS without a current pin.
  assert.equal(authorityFloor.sequence,'11');
  const floor9={sequence:'9',digest:sha(nextJournal[1])};
  const suffixReader=createNativeDoAuthorityClient({endpointUrl,pin:p,role:'read',key:authRead,floor:floor9,reserve:async()=>true,verificationKey:transition.pem,floorVerificationKey:floorSigner.pem,readExternalFloorProof:async()=>floorProof(floor9),fetchImpl:(...args)=>mf.dispatchFetch(...args)});
  assert.equal(await suffixReader.read(),previous);assert.equal(suffixReader.status().observedFloor.sequence,'11');assert.equal(suffixReader.status().externalFloorConfirmed,false);await assert.rejects(suffixReader.readCommittedAuthority());
  // Even a fresh valid external authority-floor proof for the new ACTIVE
  // owner cannot make the previous epoch's delayed result logical.
  assert.equal((await call('append',slot,intent,{record:result})).status,503);assert.equal(await appCount(),3);
  await mf.dispose();mf=start();assert.equal(await attach(),objectId);assert.equal(await appCount(),3);assert.equal((await call('readSlot',slot,result)).status,503);
 }finally{await mf?.dispose();await rm(dir,{recursive:true,force:true});assert.equal(outboundAttempts,0,'No Workerd outbound network attempts');}
});
function cryptoNative(key,b,s,intent,createdAt){
 const appliedReadAt=b.readAt,priorDigest=null,effectDigest=h('synthetic exact effect'),baseRevision='100',effectRevision='102';
 const body={version:1,kind:'legacy-native-alert-mark-read-independent-v1',scope:b.scope,operationId:b.operationId,readAt:b.readAt,appliedReadAt,priorDigest,effectDigest,provider:b.ownerProvider,epoch:b.ownerEpoch,baseRevision,effectRevision,createdAt,intentHeadDigest:intent.headDigest,grantSubjectDigest:s.grantSubjectDigest,operationDigest:s.operationDigest};
 const material=hkdfSync('sha256',Buffer.from(key,'hex'),'ytmr-native-alert-independent-receipt-v1','legacy-native-receipts',32),iv=randomBytes(12),c=createCipheriv('aes-256-gcm',material,iv);c.setAAD(Buffer.from('native-alert-receipt-v1:independent-alert-v1:'+b.operationId));
 const bytes=Buffer.concat([iv,c.update(raw(body),'utf8'),c.final(),c.getAuthTag()]),envelope=JSON.stringify({ciphertext:bytes.toString('base64'),version:1});
 return {receipt:{version:1,kind:'legacy-native-only',operationId:b.operationId,readAt:b.readAt,appliedReadAt,receiptDigest:sha(envelope),verified:true,independentAcceptance:false,durableJournalAck:false},evidence:{envelope,provider:b.ownerProvider,epoch:b.ownerEpoch,baseRevision,effectRevision,priorDigest,effectDigest}};
}
