import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {createNativeDoAuthorityClient} from './native-independent-authority-do.mjs';
const h=x=>x.repeat(64),sha=x=>createHash('sha256').update(x).digest('hex'),namespace=h('a'),generation=h('b'),deploymentDigest=h('c');
const cp={revision:'100',digest:h('d'),schema:1,tables:18};
const legacy={migrationId:h('e'),witnessDigest:h('f'),migrationWitnessDigest:h('1'),retiredWitnessDigest:h('2'),source:'Supabase',epoch:'19',checkpoint:cp};
const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Supabase',legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:sha(n)}]))};
const retired={version:3,namespace,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null};
const raw=JSON.stringify,ptr=x=>({index:x.index,epoch:x.epoch,digest:sha(raw(x)),raw:raw(x)});
const initial={version:1,namespace,sequence:'1',phase:'committed',committed:ptr(retired),proposal:null},initialRaw=raw(initial),genesisDigest=sha(initialRaw);
const target=(owner,id)=>({...retired,index:'2',phase:'pending',epoch:'21',owner,transfer:{id,from:null,target:owner,priorEpoch:'20',checkpoint:cp}});
const pending=x=>({...initial,sequence:'2',phase:'pending',proposal:ptr(x)});
const final=x=>({...initial,sequence:'3',committed:ptr(x)});
const endpointUrl='https://authority.fixture.invalid/v1/native-independent-authority',endpointDigest=sha(endpointUrl),dailyBudget={requests:64,reads:500000,writes:8192},budgetDigest=sha(raw(dailyBudget)),here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const entry=`import nativeEntry,{NativeIndependentAuthority,NATIVE_AUTHORITY_DO_DDL} from './native-independent-authority-do.mjs';
import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
export class LocalQualificationOnly extends NativeIndependentAuthority {
 async fetch(req){const path=new URL(req.url).pathname;
  if(path==='/fixture-init'){const {pin,raw}=await req.json();return this.ctx.storage.transactionSync(()=>{if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name='authority_marker'").toArray().length)return new Response(null,{status:409});for(const ddl of NATIVE_AUTHORITY_DO_DDL)this.sql.exec(ddl);this.sql.exec('INSERT INTO authority_marker VALUES(1,?,0,?,0,0,0)',JSON.stringify(pin),new Date().toISOString().slice(0,10));this.sql.exec('INSERT INTO authority_history VALUES(1,?,?,?,?)',raw,sha(raw),'','');return new Response(null,{status:201});});}
  if(path==='/fixture-budget-count')return Response.json(this.sql.exec('SELECT used_requests FROM authority_marker').toArray()[0].used_requests);
  if(path==='/fixture-middle-tamper'){this.sql.exec("UPDATE authority_history SET proof_raw='{}' WHERE sequence=2");return new Response(null,{status:201});}
  if(path==='/fixture-middle-restore'){const body=await req.json();this.sql.exec('UPDATE authority_history SET proof_raw=? WHERE sequence=2',JSON.stringify(body));return new Response(null,{status:201});}
  if(path==='/fixture-budget-exhaust'){const previous=this.sql.exec('SELECT used_requests,reserved_reads,reserved_writes FROM authority_marker').toArray()[0];this.sql.exec('UPDATE authority_marker SET used_requests=64,reserved_reads=262144,reserved_writes=4096');return Response.json(previous);}
  if(path==='/fixture-budget-restore'){const previous=await req.json();this.sql.exec('UPDATE authority_marker SET used_requests=?,reserved_reads=?,reserved_writes=?',previous.used_requests,previous.reserved_reads,previous.reserved_writes);return new Response(null,{status:201});}
  if(path==='/fixture-tamper-proof'){this.sql.exec("UPDATE authority_history SET proof_raw='{}' WHERE sequence=3");return new Response(null,{status:201});}
  if(path==='/fixture-restore-proof'){const body=await req.json();this.sql.exec('UPDATE authority_history SET proof_raw=? WHERE sequence=3',JSON.stringify(body));return new Response(null,{status:201});}
  if(path==='/fixture-rollback'){this.sql.exec('DELETE FROM authority_history WHERE sequence>1');return new Response(null,{status:201});}
  if(path==='/fixture-inject-trigger'){this.sql.exec("CREATE TRIGGER corrupt AFTER INSERT ON authority_nonce BEGIN DELETE FROM authority_history WHERE sequence=1; END");return new Response(null,{status:201});}
  return super.fetch(req);
 }
}
export default nativeEntry;`;
test('native Workerd DO authority has no application DB, fixed signed exact CAS, persistent restart and replay rejection; rollback/unknown ACK fail closed',{timeout:120000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-native-authority-do-'));
 const root=randomBytes(32).toString('hex'),readerKey=randomBytes(32).toString('hex'),{publicKey,privateKey}=generateKeyPairSync('ed25519');
 const verificationKey=publicKey.export({type:'spki',format:'pem'}),verifierDigest=sha(publicKey.export({type:'spki',format:'der'}));
 const floorSigner=generateKeyPairSync('ed25519'),floorVerificationKey=floorSigner.publicKey.export({type:'spki',format:'pem'}),floorVerifierDigest=sha(floorSigner.publicKey.export({type:'spki',format:'der'}));
 let mf,stub,objectId=h('9'),calls=0,budget=true;
 // Source-only safety gate: any global Workerd fetch/connect is handled
 // locally, never forwarded to an external endpoint.
 let outboundAttempts=0;
 const start=(enabled=true,rate=200)=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-native-do-authority-local-test',modulesRoot:server,modules:[
  {type:'ESModule',path:join(here,'native-authority-local-entry.mjs'),contents:entry},
  {type:'ESModule',path:join(here,'native-independent-authority-do.mjs')},
  {type:'ESModule',path:join(here,'native-independent-application-log-do.mjs')},
  {type:'CommonJS',path:join(server,'cloud-native-write-log-protocol.js')},
  {type:'ESModule',path:join(server,'cloud-witness-journal.mjs')},
  {type:'CommonJS',path:join(server,'cloud-portable.js')}],compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],cf:false,outboundService:()=>{outboundAttempts++;return new Response('Outbound network disabled for local fixture',{status:502});},
  durableObjects:{NATIVE_AUTHORITY_DO:{className:'LocalQualificationOnly',useSQLite:true}},resourcePersistencePath:dir,
  ...(rate?{ratelimits:{NATIVE_AUTHORITY_RATE_LIMITER:{namespace_id:rate===1?'1730':'1729',simple:{limit:rate,period:60}}}}:{}),
  bindings:{NATIVE_AUTHORITY_ENABLED:enabled?'true':'false',NATIVE_AUTHORITY_NAMESPACE:namespace,NATIVE_AUTHORITY_GENERATION:generation,NATIVE_AUTHORITY_DEPLOYMENT_DIGEST:deploymentDigest,NATIVE_AUTHORITY_OBJECT_ID:objectId,NATIVE_AUTHORITY_GENESIS_DIGEST:genesisDigest,NATIVE_AUTHORITY_ENDPOINT_DIGEST:endpointDigest,NATIVE_AUTHORITY_VERIFIER_DIGEST:verifierDigest,NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST:floorVerifierDigest,NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY:floorVerificationKey,NATIVE_AUTHORITY_BUDGET_DIGEST:budgetDigest,NATIVE_AUTHORITY_DAILY_REQUESTS:String(dailyBudget.requests),NATIVE_AUTHORITY_DAILY_READ_ROWS:String(dailyBudget.reads),NATIVE_AUTHORITY_DAILY_WRITE_ROWS:String(dailyBudget.writes),NATIVE_AUTHORITY_VERIFICATION_KEY:verificationKey,NATIVE_AUTHORITY_READ_KEY:readerKey,NATIVE_AUTHORITY_CAS_KEY:root},telemetry:{enabled:false}}));
 const attach=async()=>{const ns=await mf.getDurableObjectNamespace('NATIVE_AUTHORITY_DO');const id=ns.idFromName('exact-isolated-authority');stub=ns.get(id);return id.toString();};
 try{
  mf=start(false);objectId=await attach();await mf.dispose();mf=start(false);assert.equal(await attach(),objectId);
  const pin={namespace,generation,deploymentDigest,objectId,genesisDigest,endpointDigest,verifierDigest,floorVerifierDigest,budgetDigest},pinDigest=sha(raw(pin)),floor={sequence:'1',digest:genesisDigest};
  let externalFloor=floor;
  const floorProof=(f=externalFloor,at=Date.now())=>{const body=raw({version:1,kind:'native-authority-external-floor-v1',pinDigest,sequence:f.sequence,digest:f.digest,restoreControlDigest:sha('local synthetic restore control evidence'),issuedAt:at-10,expiresAt:at+30000});return {body,signature:sign(null,Buffer.from(body),floorSigner.privateKey).toString('base64url')};};
  const budgetCount=async()=>await (await stub.fetch('https://fixture.invalid/fixture-budget-count',{method:'POST'})).json();
  const fetchImpl=async(...a)=>{calls++;return mf.dispatchFetch(...a);};
  const make=(role='cas',extra={})=>createNativeDoAuthorityClient({endpointUrl,pin,role,key:role==='cas'?root:readerKey,floor,reserve:async r=>{assert.equal(r.maxRequests,1);assert.equal(r.maxWriteRows,64);return budget;},verificationKey,floorVerificationKey,readExternalFloorProof:async()=>floorProof(),fetchImpl,...extra});
  const proof=(before,after,at=Date.now())=>{const body=raw({version:1,kind:'native-authority-transition-proof-v1',pinDigest,beforeDigest:sha(before),afterDigest:sha(after),evidenceDigest:sha('local synthetic independent reviewed proof'),issuedAt:at-10,expiresAt:at+60000});return {body,signature:sign(null,Buffer.from(body),privateKey).toString('base64url')};};
  assert.equal((await mf.dispatchFetch(endpointUrl,{method:'POST',body:'{}'})).status,404);
  await assert.rejects(make().read()); // disabled before any database state
  await mf.dispose();mf=start();assert.equal(await attach(),objectId);
  assert.equal((await mf.dispatchFetch(endpointUrl,{method:'POST',body:'{}'})).status,401);
  await assert.rejects(make().read()); // no runtime auto initialize
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:raw({pin,raw:initialRaw})})).status,201);
  const read=make('read');assert.equal(Object.hasOwn(read,'cas'),false);assert.equal(await read.readCommittedAuthority(),raw(retired));assert.equal(read.status().authorityGranted,false);
  const noCalls=calls;budget=false;await assert.rejects(read.read());assert.equal(calls,noCalls);budget=true;
  const nonce=h('4'),same=make('read',{nonceFactory:()=>nonce});
  assert.equal(await same.read(),initialRaw);const beforeReplay=await budgetCount();await assert.rejects(same.read());assert.equal(await budgetCount(),beforeReplay+1);
  const wrongFloor={sequence:'1',digest:h('8')};const beforeWrong=await budgetCount();await assert.rejects(make('read',{floor:wrongFloor,readExternalFloorProof:async()=>floorProof(wrongFloor)}).read());assert.equal(await budgetCount(),beforeWrong+1);
  const noFloorCalls=calls;await assert.rejects(make('read',{readExternalFloorProof:async()=>({...floorProof(),signature:'A'.repeat(86)})}).read());assert.equal(calls,noFloorCalls);
  await assert.rejects(make('read',{now:()=>Date.now()-60000}).read());
  const a=target('Turso',h('5')),b=target('Cloudflare D1',h('6')),ar=raw(pending(a)),br=raw(pending(b));
  await assert.rejects(make('cas',{key:readerKey}).cas(initialRaw,ar,proof(initialRaw,ar)));
  const invalid=calls;await assert.rejects(make().cas(initialRaw,ar,{...proof(initialRaw,ar),signature:'A'.repeat(86)}));assert.equal(calls,invalid);
  const ap=proof(initialRaw,ar),bp=proof(initialRaw,br);
  const race=await Promise.all([make().cas(initialRaw,ar,ap),make().cas(initialRaw,br,bp)]);assert.equal(race.filter(Boolean).length,1);
  const winner=await read.read(),candidate=winner===ar?a:b,winnerProof=winner===ar?ap:bp;assert([ar,br].includes(winner));await assert.rejects(read.readCommittedAuthority());
  const finish=raw(final(candidate)),finishProof=proof(winner,finish);
  assert.equal(read.status().externalFloorConfirmed,false);const beforeStale=calls;await assert.rejects(make().cas(winner,finish,finishProof));assert.equal(calls,beforeStale);
  externalFloor={sequence:'2',digest:sha(winner)};
  const lost=make('cas',{fetchImpl:async(...args)=>{await fetchImpl(...args);throw Error('simulated lost after durable response');}});
  await assert.rejects(lost.cas(winner,finish,finishProof));assert.equal(lost.status().uncertainCas,true);assert.equal(await make().read(),finish);await assert.rejects(make('read').readCommittedAuthority());
  const beforeBlocked=calls;await assert.rejects(lost.cas(winner,finish,finishProof));assert.equal(calls,beforeBlocked);
  const anchor={sequence:'3',digest:sha(finish)};externalFloor=anchor;assert.equal(await make('read',{floor:anchor}).readCommittedAuthority(),raw(candidate));
  await mf.dispose();mf=start();assert.equal(await attach(),objectId);
  assert.equal(await make('read',{floor:anchor}).read(),finish);await assert.rejects(make('read',{floor:anchor,nonceFactory:()=>nonce}).read());
  const tamper=make('read',{floor:anchor,fetchImpl:async(...args)=>{const r=await fetchImpl(...args);return new Response((await r.text()).replace('"applicationAck":false','"applicationAck":true'),{status:r.status,headers:r.headers});}});
  await assert.rejects(tamper.read());
  const consumed=await (await stub.fetch('https://fixture.invalid/fixture-budget-exhaust',{method:'POST'})).json();
  await assert.rejects(make('read',{floor:anchor}).read());
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-budget-restore',{method:'POST',body:raw(consumed)})).status,201);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-tamper-proof',{method:'POST'})).status,201);
  await assert.rejects(make('read',{floor:anchor}).read());
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-restore-proof',{method:'POST',body:raw(finishProof)})).status,201);
  assert.equal(await make('read',{floor:anchor}).read(),finish);
  // Full bounded suffix, not just latest/prior equality; unretained newer head
  // remains diagnostic after old externally signed floor.
  externalFloor=floor;assert.equal((await stub.fetch('https://fixture.invalid/fixture-middle-tamper',{method:'POST'})).status,201);
  const beforeGap=await budgetCount();await assert.rejects(make('read').read());assert.equal(await budgetCount(),beforeGap+1);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-middle-restore',{method:'POST',body:raw(winnerProof)})).status,201);
  assert.equal(await make('read').read(),finish);await assert.rejects(make('read').readCommittedAuthority());externalFloor=anchor;
  await mf.dispose();mf=start(true,0);assert.equal(await attach(),objectId);const noRate=await budgetCount();
  await assert.rejects(make('read',{floor:anchor}).read());assert.equal(await budgetCount(),noRate);
  await mf.dispose();mf=start(true,1);assert.equal(await attach(),objectId);
  assert.equal(await make('read',{floor:anchor}).read(),finish);const limitCount=await budgetCount();
  await assert.rejects(make('read',{floor:anchor}).read());assert.equal(await budgetCount(),limitCount);
  await mf.dispose();mf=start();assert.equal(await attach(),objectId);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-rollback',{method:'POST'})).status,201);
  await assert.rejects(make('read',{floor:anchor}).read()); // independently retained floor cannot be discarded
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-inject-trigger',{method:'POST'})).status,201);
  await assert.rejects(make('read').read()); // schema tamper; no mutation through unexpected trigger
 }finally{await mf?.dispose();await rm(dir,{recursive:true,force:true});assert.equal(outboundAttempts,0,'No Workerd outbound network attempts');}
});
