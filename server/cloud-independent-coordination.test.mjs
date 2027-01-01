import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import postgres from './cloud-postgres.js';
import d1 from './cloudflare-d1.js';
import preflight from './cloudflare-preflight.js';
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
 let offline=false,calls=0,tail=Promise.resolve();
 // Actual local PostgreSQL native SQL; intercept pool connection before
 // constructing endpoint. No real network or credentials involved.
 pool.connect=async()=>{calls++;if(offline)throw Error('Synthetic provider unavailable');
  let release;const prior=tail;tail=new Promise(r=>{release=r;});await prior;
  return {async query(sql,params){if(sql.startsWith('BEGIN;')){await db.exec(sql);return {rows:[]};}return db.query(sql,params);},release};
 };
 const endpoint=postgres.endpoint(name,pool,()=>{},null,{existing:true});
 return {endpoint,setOffline:x=>offline=x,calls:()=>calls,seed:(pin,raw)=>db.query('INSERT INTO ytmr_coordination_private.acceptor_state VALUES($1,$2,$3)',[pin.slot,JSON.stringify(pin),raw]),state:async()=>(await db.query('SELECT state_raw FROM ytmr_coordination_private.acceptor_state')).rows[0].state_raw,close:async()=>{await db.close();await pool.end();}};
}
function d1Holder(){
 const db=new DatabaseSync(':memory:');db.exec(d1DDL);let offline=false,calls=0;
 const endpoint=d1.createD1({CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_D1_DATABASE_ID:database,CLOUDFLARE_API_TOKEN:'synthetic-local-token'},async(_url,init)=>{
  calls++;if(offline)throw Error('Synthetic provider unavailable');const {sql,params}=JSON.parse(init.body);
  return Response.json({success:true,result:[{success:true,results:db.prepare(sql).all(...params),meta:{served_by_primary:true}}]});
 });
 return {endpoint,setOffline:x=>offline=x,calls:()=>calls,seed:(pin,raw)=>db.prepare('INSERT INTO coordination_private_acceptor_state VALUES(?,?,?)').run(pin.slot,JSON.stringify(pin),raw),state:async()=>db.prepare('SELECT state_raw FROM coordination_private_acceptor_state').get().state_raw,restore:raw=>db.prepare('UPDATE coordination_private_acceptor_state SET state_raw=?').run(raw),close:async()=>db.close()};
}
test('fixed native Cloudflare/Neon/Supabase election reuses Paxos, exact native votes; current-owner passive status never queries quorum', {timeout:120000},async()=>{
 const holders={Cloudflare:d1Holder(),Neon:await pgHolder('Neon'),Supabase:await pgHolder('Supabase')};
 try{
  const cf=preflight.d1NativeResourceDigests(account,database);
  const voters=[{domain:'Cloudflare',provider:'Cloudflare D1',voterId:h('1'),resourceDigest:cf.databaseDigest,qualificationDigest:sha('synthetic CF scope'),...cf},
   ...['Neon','Supabase'].map((domain,i)=>({domain,provider:domain,voterId:h(String(i+2)),resourceDigest:postgres.endpointResourceDigest(holders[domain].endpoint),qualificationDigest:sha(domain+' synthetic scope')}))];
  const pinInput={deploymentIdentityDigest,generation,priorAuthorityRaw,priorAcceptedHeadDigest:sha('synthetic externally retained head'),voters};
  const pin=nativeCoordinationPin(pinInput),retainedStates={},endpoints={};
  for(const v of voters){
   const identity={version:1,namespace,generation,membershipDigest:pin.membershipDigest,pinDigest:pin.pinDigest,slot:pin.slot,provider:v.provider,domain:v.domain,voterId:v.voterId,...(v.domain==='Cloudflare'?cf:{})};
   retainedStates[v.domain]=JSON.stringify({slot:pin.slot,domain:v.domain,voterId:v.voterId,promise:null,accepted:null});
   endpoints[v.domain]=holders[v.domain].endpoint;await holders[v.domain].seed(identity,retainedStates[v.domain]);
  }
  let scope=true,deniedTarget=null,verifiedCalls=0;
  const evidence=req=>{verifiedCalls++;return {kind:req.kind,subjectDigest:req.subjectDigest,evidenceDigest:sha('synthetic independently reviewed '+req.subjectDigest),issuedAt:Date.now()-10,expiresAt:Date.now()+60000,verified:true};};
  const options={pinInput,endpoints,retainedStates,verifyScopeEvidence:async req=>scope?evidence(req):null,verifyFloorEvidence:async req=>evidence(req),verifyCandidateEvidence:async req=>req.candidate.owner===deniedTarget?null:evidence(req),reserveD1:async()=>true};
  const make=()=>createNativeIndependentCoordination(options),x=make(),calls=()=>Object.values(holders).reduce((n,v)=>n+v.calls(),0);
  assert.equal(x.status().normalOwnerMajorityRequired,false);assert.equal(x.status().requiredForNewWriter,2);assert.equal(calls(),0);assert.equal(verifiedCalls,0);
  assert.throws(()=>createNativeIndependentCoordination({...options,endpoints:{...endpoints,Neon:endpoints.Supabase}}));
  assert.throws(()=>nativeCoordinationPin({...pinInput,voters:[voters[0],voters[1],{...voters[2],resourceDigest:voters[1].resourceDigest}]}));
  const renewed=nativeCoordinationPin({...pinInput,voters:voters.map(v=>({...v,qualificationDigest:sha(v.domain+' renewed evidence')}))});
  assert.equal(renewed.membershipDigest,pin.membershipDigest);assert.equal(renewed.pinDigest,pin.pinDigest);assert.equal(renewed.slot,pin.slot);
  scope=false;assert.equal((await x.proposeElection(a,'1')).status,'blocked');assert.equal(calls(),0);
  scope=true;assert.equal((await x.proposeElection(candidate('Cloudflare D1','invalid'),'1')).reason,'candidate_invalid');assert.equal(calls(),0);
  holders.Neon.setOffline(true);
  const first=await x.proposeElection(a,'1');
  assert.equal(first.status,'decided_pending');assert.equal(first.receipt.certificate.owner,'Supabase');assert.deepEqual(first.receipt.accepted,['Cloudflare','Supabase']);
  assert.equal(first.authorityGranted,false);assert.equal(first.applicationAck,false);assert.equal(first.independentLogAppendConfirmed,false);
  assert.equal(await x.verifyElectionReceipt(first.receipt),true);
  const falseBody={...first.receipt,accepted:['Cloudflare','Neon']};delete falseBody.receiptDigest;assert.equal(await x.verifyElectionReceipt({...falseBody,receiptDigest:sha(JSON.stringify(falseBody))}),false);
  // Restart/later ballot must adopt the highest accepted exact value, not
  // elect another target. No new owner/ACK is granted by this receipt.
  const y=make(),second=await y.proposeElection(b,'2');assert.equal(second.status,'conflict');assert.equal(second.adopted,true);assert.equal(second.receipt.value,a);assert.equal(await y.verifyElectionReceipt(second.receipt),true);
  assert.equal(await y.verifyElectionReceipt(first.receipt),false);
  // Adoption's specific candidate must itself retain eligibility: prepare
  // may advance, but no accept of an unverified adopted value is allowed.
  deniedTarget='Supabase';const blocked=await make().proposeElection(b,'3');
  assert.equal(blocked.reason,'candidate_proof_unconfirmed');assert.equal(JSON.parse(await holders.Cloudflare.state()).accepted.ballot.round,'2');
  deniedTarget=null;holders.Supabase.setOffline(true);
  const minority=await make().proposeElection(a,'4');assert.equal(minority.reason,'prepare_quorum_unconfirmed');
  const total=calls();assert.equal(x.status().normalOwnerMajorityRequired,false);assert.equal(calls(),total);
  // A voter known to this coordinator rolled back. Even two other
  // reachable voters cannot erase that known contradictory floor.
  holders.Neon.setOffline(false);holders.Supabase.setOffline(false);holders.Cloudflare.restore(retainedStates.Cloudflare);
  assert.equal((await y.proposeElection(a,'5')).reason,'voter_conflict');
  assert.equal((await y.proposeElection(a,'6')).reason,'voter_conflict');
 }finally{await Promise.all(Object.values(holders).map(x=>x.close()));}
});
