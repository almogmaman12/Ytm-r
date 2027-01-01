import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import postgres from './cloud-postgres.js';
import {createNativeCurrentOwnerContinuity} from './cloud-native-current-owner-continuity.mjs';
const H=x=>createHash('sha256').update(x).digest('hex'),h=x=>x.repeat(64);
const namespace=h('a'),generation=h('b'),membershipDigest=h('c'),pendingHeadDigest=h('d');
const cp={revision:'15',digest:h('e'),schema:1,tables:18};
const legacy={migrationId:h('1'),witnessDigest:h('2'),migrationWitnessDigest:h('3'),retiredWitnessDigest:h('4'),source:'Supabase',epoch:'19',checkpoint:cp};
const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:H(n)}]))};
const pending={version:3,namespace,index:'2',phase:'pending',epoch:'21',owner:'Supabase',legacy,retirement,checkpoint:cp,transfer:{id:h('5'),from:null,target:'Supabase',priorEpoch:'20',checkpoint:cp}};
test('exact independently pinned ACTIVE continuity signature and real native PG read/lock; never ACK, no voter, read-only role, revoked or expired denied',async()=>{
 const db=new PGlite(),pool=postgres.poolFor('Supabase',{SUPABASE_REPLICA_DATABASE_URL:'postgresql://ytmr_live.abcdefghijklmnopqrst:unused@aws-0-test.pooler.supabase.com:5432/postgres'});
 let queries=[],captured;
 try{
  await db.exec('CREATE SCHEMA ytmr_live; CREATE SCHEMA ytmr_coordination_private; CREATE TABLE ytmr_coordination_private.current_owner_grant(namespace TEXT,generation TEXT,grant_raw TEXT,revoked BOOLEAN,head_digest TEXT,epoch BIGINT,PRIMARY KEY(namespace,generation)); CREATE ROLE continuity_runtime LOGIN; GRANT USAGE ON SCHEMA ytmr_coordination_private TO continuity_runtime; GRANT SELECT ON ytmr_coordination_private.current_owner_grant TO continuity_runtime;');
  pool.connect=async()=>({async query(sql,params){queries.push(sql);if(sql.startsWith('BEGIN;')){await db.exec(sql);await db.exec('SET LOCAL ROLE continuity_runtime');return {rows:[]};}return db.query(sql,params);},release(){}});
  const endpoint=postgres.endpoint('Supabase',pool,()=>{},null,{existing:true});
  const activeAuthorityRaw=JSON.stringify({...pending,index:'3',phase:'active'});
  const pendingAuthorityRaw=JSON.stringify(pending),pendingAuthorityDigest=H(pendingAuthorityRaw),activeAuthorityDigest=H(activeAuthorityRaw),logDomain='Neon',logResourceDigest=h('6');
  const head={version:1,kind:'native-accepted-active-head-v1',namespace,generation,membershipDigest,priorHeadDigest:pendingHeadDigest,priorAuthorityDigest:pendingAuthorityDigest,authorityRaw:activeAuthorityRaw,authorityDigest:activeAuthorityDigest,index:'3',logDomain,logResourceDigest};
  const activeHeadRaw=JSON.stringify(head),activeHeadDigest=H(activeHeadRaw),pin={namespace,generation,membershipDigest,pendingHeadDigest,pendingAuthorityDigest,pendingAuthorityRaw,activeHeadDigest,activeAuthorityDigest,logDomain,logResourceDigest};
  const {publicKey,privateKey}=generateKeyPairSync('ed25519'),verificationKey=publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=H(publicKey.export({type:'spki',format:'der'}));
  const now=Date.now(),body={version:1,kind:'native-current-owner-continuity-grant-v1',namespace,generation,membershipDigest,pendingHeadDigest,pendingAuthorityDigest,activeHeadDigest,activeAuthorityDigest,owner:'Supabase',ownerResourceDigest:postgres.endpointResourceDigest(endpoint),roleDigest:H('continuity_runtime'),epoch:'21',leaseId:h('7'),notBefore:now-1000,expiresAt:now+20000,authorizationExpiresAt:now+20000,clockFloorMs:now-1500,uncertaintyMs:10,maxCommitLatencyMs:100,clockEvidenceDigest:h('8'),fenceEvidenceDigest:h('9'),journalEvidenceDigest:h('a'),qualificationDigest:h('b')};
  const envelopeFor=value=>{const body=JSON.stringify(value);return {body,signature:sign(null,Buffer.from(body),privateKey).toString('base64url')};};
  const envelope=envelopeFor(body),opts={endpoint,pin,activeHeadRaw,envelope,verificationKey,verificationKeyDigest};
  assert.throws(()=>createNativeCurrentOwnerContinuity({...opts,activeHeadRaw:pendingAuthorityRaw}));
  assert.throws(()=>createNativeCurrentOwnerContinuity({...opts,envelope:{...envelope,signature:'A'.repeat(86)}}));
  assert.throws(()=>createNativeCurrentOwnerContinuity({...opts,pin:{...pin,pendingAuthorityDigest:h('f')}}));
  assert.throws(()=>createNativeCurrentOwnerContinuity({...opts,envelope:envelopeFor({...body,ownerResourceDigest:h('f')})}));
  assert.equal(queries.length,0);
  const missing=createNativeCurrentOwnerContinuity(opts);
  await assert.rejects(missing.inspect()); // missing row, no automatic initialization
  await db.query('INSERT INTO ytmr_coordination_private.current_owner_grant VALUES($1,$2,$3,false,$4,21)',[namespace,generation,JSON.stringify(envelope),activeHeadDigest]);
  await assert.rejects(missing.inspect()); // no resurrection after missing
  const verifier=createNativeCurrentOwnerContinuity(opts);
  await assert.rejects(verifier.checkInsideTransaction(async()=>[]));
  const seen=await endpoint.transaction(async q=>{captured=q;return verifier.checkInsideTransaction(q);});
  assert.equal(seen.status,'native_precommit_fence_observed');assert.equal(seen.commitTimeFenceVerified,false);assert.equal(seen.authorityGranted,false);assert.equal(seen.applicationAck,false);
  await assert.rejects(verifier.checkInsideTransaction(captured));
  let abandoned;await endpoint.transaction(q=>{abandoned=verifier.checkInsideTransaction(q);abandoned.catch(()=>{});return null;});
  await assert.rejects(abandoned); // no stale asynchronous query provenance after callback closes
  await db.exec('GRANT UPDATE(revoked) ON ytmr_coordination_private.current_owner_grant TO continuity_runtime');
  await assert.rejects(verifier.inspect());
  await db.exec('REVOKE UPDATE(revoked) ON ytmr_coordination_private.current_owner_grant FROM continuity_runtime');
  assert.equal((await verifier.inspect()).status,'native_precommit_fence_observed');
  const version=Number((await db.query("SELECT current_setting('server_version_num') AS version")).rows[0].version);
  if(version>=170000){
   await db.exec('GRANT MAINTAIN ON ytmr_coordination_private.current_owner_grant TO continuity_runtime');
   await assert.rejects(verifier.inspect());
   await db.exec('REVOKE MAINTAIN ON ytmr_coordination_private.current_owner_grant FROM continuity_runtime');
   assert.equal((await verifier.inspect()).status,'native_precommit_fence_observed');
  }
  await assert.rejects(endpoint.transaction(q=>q('UPDATE ytmr_coordination_private.current_owner_grant SET revoked=false')),/permission denied/);
  await db.exec('UPDATE ytmr_coordination_private.current_owner_grant SET revoked=true');
  await assert.rejects(verifier.inspect());
  await db.exec('UPDATE ytmr_coordination_private.current_owner_grant SET revoked=false,epoch=21');
  await assert.rejects(verifier.inspect()); // reject restored revoked grant in same process
  await db.exec('UPDATE ytmr_coordination_private.current_owner_grant SET epoch=22');
  await assert.rejects(createNativeCurrentOwnerContinuity(opts).inspect());
  const expired=envelopeFor({...body,clockFloorMs:now-10000,notBefore:now-9000,expiresAt:now-5000,authorizationExpiresAt:now-5000});
  await db.query('UPDATE ytmr_coordination_private.current_owner_grant SET epoch=21,grant_raw=$1',[JSON.stringify(expired)]);
  await assert.rejects(createNativeCurrentOwnerContinuity({...opts,envelope:expired}).inspect());
  assert(queries.some(q=>q.includes('pg_advisory_xact_lock')));
  assert(!queries.some(q=>/acceptor_state|accepted_head_log/.test(q)));
 }finally{await pool.end();await db.close();}
});
