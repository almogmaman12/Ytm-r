import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign,createCipheriv,createDecipheriv,hkdfSync} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import postgres from './cloud-postgres.js';
import d1 from './cloudflare-d1.js';
import preflight from './cloudflare-preflight.js';
import {createNativeAcceptedHeadLog} from './cloud-native-accepted-head-log.mjs';
import manager from './cloud-manager.js';
import archiveCodec from './cloud-archive-codec.js';
import {nativeCoordinationNamespace,nativeCoordinationPin,createNativeIndependentCoordination} from './cloud-independent-coordination.mjs';
const h=x=>x.repeat(64),sha=x=>createHash('sha256').update(x).digest('hex');
const deploymentIdentityDigest=h('a'),generation=h('b'),namespace=nativeCoordinationNamespace(deploymentIdentityDigest);
const account='0'.repeat(32),database='11111111-1111-4111-8111-111111111111';
const cp={revision:'9007199254740993',digest:sha('synthetic sealed checkpoint'),schema:1,tables:18};
const legacy={migrationId:h('c'),witnessDigest:h('d'),migrationWitnessDigest:h('e'),retiredWitnessDigest:h('f'),source:'Supabase',epoch:'19',checkpoint:cp};
const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:sha(n+' synthetic floor')}]))};
const priorAuthorityRaw=JSON.stringify({version:3,namespace,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null});
function candidate(target,label){const old=JSON.parse(priorAuthorityRaw);return JSON.stringify({...old,index:'2',phase:'pending',epoch:'21',owner:target,transfer:{id:sha(label),from:null,target,priorEpoch:old.epoch,checkpoint:old.checkpoint}});}
const a=candidate('Supabase','a'),b=candidate('Neon','b');
const pgDDL='CREATE SCHEMA ytmr_coordination_private; CREATE TABLE ytmr_coordination_private.acceptor_state(slot TEXT PRIMARY KEY,identity_raw TEXT NOT NULL,state_raw TEXT NOT NULL);';
const d1DDL='CREATE TABLE coordination_private_acceptor_state (slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL) WITHOUT ROWID';
async function pgHolder(name){
 const db=new PGlite();await db.exec('CREATE SCHEMA ytmr_live; '+pgDDL);
 const pool=postgres.poolFor(name,{DATABASE_URL:'postgresql://synthetic:unused@synthetic.neon.tech:5432/synthetic',SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:unused@aws-0-test.pooler.supabase.com:5432/postgres'});
 let offline=false,calls=0,tail=Promise.resolve(),loseLog=false,logInserts=0,restricted=false;
 // Actual local PostgreSQL native SQL; intercept pool connection before
 // constructing endpoint. No real network or credentials involved.
 pool.connect=async()=>{calls++;if(offline)throw Error('Synthetic provider unavailable');
  let release;const prior=tail;tail=new Promise(r=>{release=r;});await prior;
  let logInsert=false;
  return {async query(sql,params){if(sql.startsWith('BEGIN;')){await db.exec(sql);if(restricted)await db.exec('SET LOCAL ROLE coordination_log_runtime');return {rows:[]};}
   if(sql.startsWith('INSERT INTO ytmr_coordination_private.accepted_head_log')){logInsert=true;logInserts++;}
   const r=await db.query(sql,params);
   if(sql==='COMMIT'&&logInsert&&loseLog){loseLog=false;throw Error('Synthetic lost log commit ACK');}
   return r;},release};
 };
 const endpoint=postgres.endpoint(name,pool,()=>{},null,{existing:true});
 return {db,endpoint,useRestricted:()=>{restricted=true;},loseLog:()=>{loseLog=true;},logInserts:()=>logInserts,setOffline:x=>offline=x,calls:()=>calls,seed:(pin,raw)=>db.query('INSERT INTO ytmr_coordination_private.acceptor_state VALUES($1,$2,$3)',[pin.slot,JSON.stringify(pin),raw]),state:async()=>(await db.query('SELECT state_raw FROM ytmr_coordination_private.acceptor_state')).rows[0].state_raw,close:async()=>{await db.close();await pool.end();}};
}
function d1Holder(){
 const db=new DatabaseSync(':memory:');db.exec(d1DDL);let offline=false,calls=0;
 const endpoint=d1.createD1({CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_D1_DATABASE_ID:database,CLOUDFLARE_API_TOKEN:'synthetic-local-token'},async(_url,init)=>{
  calls++;if(offline)throw Error('Synthetic provider unavailable');const {sql,params}=JSON.parse(init.body);
  return Response.json({success:true,result:[{success:true,results:db.prepare(sql).all(...params),meta:{served_by_primary:true}}]});
 });
 return {db,endpoint,setOffline:x=>offline=x,calls:()=>calls,seed:(pin,raw)=>db.prepare('INSERT INTO coordination_private_acceptor_state VALUES(?,?,?)').run(pin.slot,JSON.stringify(pin),raw),state:async()=>db.prepare('SELECT state_raw FROM coordination_private_acceptor_state').get().state_raw,restore:raw=>db.prepare('UPDATE coordination_private_acceptor_state SET state_raw=?').run(raw),close:async()=>db.close()};
}
test('branded archive codec preserves exact legacy AES-GCM/HKDF bytes in both directions',()=>{
 const secret=Buffer.from('synthetic archive compatibility secret'),context='legacy-archive-context',plain=Buffer.from('existing encrypted archive bytes');
 const key=hkdfSync('sha256',secret,'ytmr-cloud-v1','storage',32),iv=Buffer.alloc(12,17);
 const old=createCipheriv('aes-256-gcm',key,iv);old.setAAD(Buffer.from(context));
 const body=Buffer.concat([old.update(plain),old.final()]),legacy=Buffer.concat([iv,old.getAuthTag(),body]).toString('base64');
 const codec=manager.codec(secret);assert.equal(manager.codec,archiveCodec.codec);assert(archiveCodec.isArchiveCodec(codec));assert(Object.isFrozen(codec));
 assert.deepEqual(codec.open(legacy,context),plain);assert.throws(()=>codec.open(legacy,'wrong-context'));
 const fresh=Buffer.from(codec.seal(plain,context),'base64'),dec=createDecipheriv('aes-256-gcm',key,fresh.subarray(0,12));
 dec.setAAD(Buffer.from(context));dec.setAuthTag(fresh.subarray(12,28));assert.deepEqual(Buffer.concat([dec.update(fresh.subarray(28)),dec.final()]),plain);
 assert.equal(archiveCodec.isArchiveCodec({...codec}),false);
});
test('native accepted head finalization verifies signed exact decision and encrypted independent archive; commit ambiguity never resends and historical read uses no vote quorum',{timeout:120000},async()=>{
 const holders={Cloudflare:d1Holder(),Neon:await pgHolder('Neon'),Supabase:await pgHolder('Supabase')};
 try{
  const cf=preflight.d1NativeResourceDigests(account,database);
  const voters=[{domain:'Cloudflare',provider:'Cloudflare D1',voterId:h('1'),resourceDigest:cf.databaseDigest,qualificationDigest:sha('synthetic CF scope'),...cf},
   ...['Neon','Supabase'].map((domain,i)=>({domain,provider:domain,voterId:h(String(i+2)),resourceDigest:postgres.endpointResourceDigest(holders[domain].endpoint),qualificationDigest:sha(domain+' synthetic scope')}))];
  const priorRaw=JSON.stringify({kind:'synthetic-retired-independent-terminal-head',authorityRawDigest:sha(priorAuthorityRaw)});
  const retainedHead={index:'1',authorityDigest:sha(priorAuthorityRaw),headDigest:sha(priorRaw),raw:priorRaw};
  const pinInput={deploymentIdentityDigest,generation,priorAuthorityRaw,priorAcceptedHeadDigest:retainedHead.headDigest,voters};
  const pin=nativeCoordinationPin(pinInput),retainedStates={},endpoints={};
  for(const v of voters){
   const identity={version:1,namespace,generation,membershipDigest:pin.membershipDigest,pinDigest:pin.pinDigest,slot:pin.slot,provider:v.provider,domain:v.domain,voterId:v.voterId,...(v.domain==='Cloudflare'?cf:{})};
   retainedStates[v.domain]=JSON.stringify({slot:pin.slot,domain:v.domain,voterId:v.voterId,promise:null,accepted:null});
   endpoints[v.domain]=holders[v.domain].endpoint;await holders[v.domain].seed(identity,retainedStates[v.domain]);
  }
  const evidence=req=>({kind:req.kind,subjectDigest:req.subjectDigest,evidenceDigest:sha('synthetic independently reviewed '+req.subjectDigest),issuedAt:Date.now()-10,expiresAt:Date.now()+60000,verified:true});
  const coordinator=createNativeIndependentCoordination({pinInput,endpoints,retainedStates,verifyScopeEvidence:async req=>evidence(req),verifyFloorEvidence:async req=>evidence(req),verifyCandidateEvidence:async req=>evidence(req),reserveD1:async()=>true});
  const decision=await coordinator.proposeElection(a,'1');assert.equal(decision.status,'decided_pending');
  const receipt=decision.receipt;
  const neon=holders.Neon;
  await neon.db.exec('CREATE TABLE ytmr_coordination_private.accepted_head_log(namespace TEXT NOT NULL,generation TEXT NOT NULL,idx BIGINT NOT NULL,authority_digest TEXT NOT NULL,head_digest TEXT NOT NULL,record_raw TEXT NOT NULL,PRIMARY KEY(namespace,generation,idx));');
  await neon.db.query('INSERT INTO ytmr_coordination_private.accepted_head_log VALUES($1,$2,$3,$4,$5,$6)',[namespace,generation,retainedHead.index,retainedHead.authorityDigest,retainedHead.headDigest,retainedHead.raw]);
  // Actual native restricted role: existing voter table has narrow update
  // permission, but the append-only log has ONLY SELECT/INSERT.
  await neon.db.exec('CREATE ROLE coordination_log_runtime NOLOGIN; GRANT USAGE ON SCHEMA ytmr_coordination_private TO coordination_log_runtime; GRANT SELECT,UPDATE(state_raw) ON ytmr_coordination_private.acceptor_state TO coordination_log_runtime; GRANT SELECT,INSERT ON ytmr_coordination_private.accepted_head_log TO coordination_log_runtime;');
  neon.useRestricted();
  await assert.rejects(neon.endpoint.transaction(q=>q("UPDATE ytmr_coordination_private.accepted_head_log SET head_digest='not allowed'")),/permission denied/);
  await assert.rejects(neon.endpoint.transaction(q=>q('DELETE FROM ytmr_coordination_private.accepted_head_log')),/permission denied/);
  await assert.rejects(neon.endpoint.transaction(q=>q('SELECT * FROM ytmr_coordination_private.accepted_head_log FOR UPDATE')),/permission denied/);
  const key=generateKeyPairSync('ed25519'),verificationKey=key.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=sha(key.publicKey.export({type:'spki',format:'der'}));
  const crypt=manager.codec(Buffer.from('synthetic-only existing archive codec test secret'));
  const archive={domain:'Cloudflare',resourceDigest:cf.databaseDigest,publicationDigest:sha('synthetic exact archive object')};
  const independent=holders.Cloudflare.db;
  independent.exec('CREATE TABLE independent_encrypted_archive(id TEXT PRIMARY KEY,ciphertext TEXT NOT NULL)');
  let archiveAvailable=true,retainedVerified=true,archiveReads=0;
  const options={coordination:coordinator,endpoint:neon.endpoint,retainedHead,crypt,verificationKey,verificationKeyDigest,verifyRetainedHead:async()=>retainedVerified,
   verifyArchiveReadback:async(req,ciphertext)=>{archiveReads++;return archiveAvailable&&req.resourceDigest===archive.resourceDigest&&req.publicationDigest===archive.publicationDigest&&req.ciphertextDigest===sha(ciphertext)&&independent.prepare('SELECT ciphertext FROM independent_encrypted_archive WHERE id=?').get(archive.publicationDigest)?.ciphertext===ciphertext;},reserve:async()=>true};
  assert.throws(()=>createNativeAcceptedHeadLog({...options,crypt:{seal:x=>String(x),open:x=>Buffer.from(x)}}),/unavailable/);
  assert.throws(()=>createNativeAcceptedHeadLog({...options,crypt:{...crypt}}),/unavailable/);
  const log=createNativeAcceptedHeadLog(options),cipher=log.sealPendingReceipt(receipt);
  assert(!cipher.includes(receipt.value));independent.prepare('INSERT INTO independent_encrypted_archive VALUES(?,?)').run(archive.publicationDigest,cipher);
  const body=log.evidenceBody(receipt,cipher,archive,Date.now()-10,Date.now()+60000),signedProof={body,signature:sign(null,Buffer.from(body),key.privateKey).toString('base64url')};
  assert.equal((await log.read()).head.headDigest,retainedHead.headDigest);
  const forged=createNativeAcceptedHeadLog(options);await assert.rejects(forged.append({receipt,ciphertext:cipher,signedProof:{...signedProof,signature:'A'.repeat(86)}}));assert.equal(neon.logInserts(),0);
  const noArchive=createNativeAcceptedHeadLog(options);archiveAvailable=false;await assert.rejects(noArchive.append({receipt,ciphertext:cipher,signedProof}));assert.equal(neon.logInserts(),0);archiveAvailable=true;
  // A genuinely committed PG append loses its transport ACK. No new append
  // is attempted and exact historical local readback works without quorum.
  neon.loseLog();await assert.rejects(log.append({receipt,ciphertext:cipher,signedProof}),/lost log commit ACK/);assert.equal(neon.logInserts(),1);
  holders.Cloudflare.setOffline(true);holders.Supabase.setOffline(true);
  const oldVotes=[holders.Cloudflare.calls(),holders.Supabase.calls()];
  const found=await log.read();assert.equal(found.head.index,'2');assert.equal(found.head.receiptDigest,receipt.receiptDigest);assert.equal(found.authorityGranted,false);
  assert.deepEqual([holders.Cloudflare.calls(),holders.Supabase.calls()],oldVotes);assert.equal(neon.logInserts(),1);
  // A fresh process may recover the exact stored signed head, but cannot
  // claim an independent archive/live decision check from this read alone.
  const fresh=createNativeAcceptedHeadLog(options);assert.equal((await fresh.read()).head.headDigest,found.head.headDigest);
  retainedVerified=false;await assert.rejects(fresh.read(),/unavailable/);retainedVerified=true;
  holders.Cloudflare.setOffline(false);holders.Supabase.setOffline(false);
  const complete=await fresh.append({receipt,ciphertext:cipher,signedProof});assert.equal(complete.independentLogAppendConfirmed,true);assert.equal(complete.authorityGranted,false);assert.equal(neon.logInserts(),1);assert(archiveReads>=3);
  // Log transport never lives on the prospective owner.
  const sameOwner=createNativeAcceptedHeadLog({...options,endpoint:holders.Supabase.endpoint});
  assert.throws(()=>sameOwner.sealPendingReceipt(receipt),/unavailable/);
  // Known warm rollback is quarantined, never seeded.
  await neon.db.query('DELETE FROM ytmr_coordination_private.accepted_head_log WHERE idx=2');await assert.rejects(log.read(),{code:'ACCEPTED_HEAD_CONFLICT'});
 }finally{await Promise.all(Object.values(holders).map(x=>x.close()));}
});
