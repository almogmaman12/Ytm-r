import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
import portable from './cloud-portable.js';
import admission from './cloud-owner-alert-admission.js';
import {createV3PreferenceJournalFixture,v3PreferenceFixtureOwnerMac,v3PreferenceFixtureSeedCheckpoint,compoundPreferenceContract} from './cloud-v3-preference-journal-fixture.mjs';
const ns='a'.repeat(64),migration='b'.repeat(64),transfer='c'.repeat(64),scope='d'.repeat(64),owner='e'.repeat(64);
const foreign='f'.repeat(64),prior='9007199254740993',epoch='9007199254740994',revision='9007199254740995';
const id1='12345678-1234-4234-8234-123456789abc',res1='22345678-1234-4234-8234-123456789abc',
 id2='32345678-1234-4234-8234-123456789abc',res2='42345678-1234-4234-8234-123456789abc';
const sha=x=>createHash('sha256').update(x).digest('hex'),fp=x=>sha(JSON.stringify(x));
const noAck=(r,status)=>{assert.equal(r.status,status);assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
const initialRow=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify({readAt:1000,push:true,documents:false,calendar:true,
 cloud:{quota:false,provider:true,sync:false,routing:true,backup:false}})});
const otherRow=portable.canonicalRow('ytmr_ops_prefs_v1',{scope:foreign,data:JSON.stringify({readAt:800,push:false,documents:true,calendar:false})});
const seed={ytmr_ops_prefs_v1:[initialRow,otherRow],ytmr_private_config_v1:[{name:'untouched-fixture',data:'{"safe":true}'}]};
test('V3 closed accepted preference plus immutable receipt increments exactly one revision atomically; stale owner and lost ACK never replay',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'v3-pref-compound-')),path=join(dir,'accepted.sqlite'),pinPath=join(dir,'retained.sqlite');
 let db=new DatabaseSync(path),pinDb=new DatabaseSync(pinPath);t.after(()=>{db.close();pinDb.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE accepted(seq INTEGER PRIMARY KEY,body TEXT NOT NULL)'); // separate local durable record store
 const cp=v3PreferenceFixtureSeedCheckpoint(seed,revision),claim={namespace:ns,migrationId:migration,epoch,transferId:transfer,target:'Supabase',priorEpoch:prior,checkpoint:cp};
 const key=Buffer.alloc(32,1),receiptKey=Buffer.alloc(32,2),ownerKey=Buffer.alloc(32,3);
 const config={mode:'fixture',claim,scope,owner,seed,seedFloor:cp,key,receiptKey};
 const journal=createV3PreferenceJournalFixture(config);
 pinDb.exec('CREATE TABLE retained(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
 pinDb.prepare('INSERT INTO retained VALUES(1,?)').run(JSON.stringify(journal.seedPin));
 let witness={version:3,namespace:ns,phase:'pending',epoch,owner:'Supabase',legacy:{migrationId:migration},transfer:{id:transfer,priorEpoch:prior,checkpoint:cp}};
 let lost=false,unavailable=false,badRead=null,badPin=null,pinCountdown=Infinity,failPhase=null,stalePhase=null,revokePhase=null,withdrawPinPhase=null,phases=[];
 const nonces=new Set(),records=()=>db.prepare('SELECT body FROM accepted ORDER BY seq').all().map(r=>JSON.parse(r.body));
 const write=e=>{db.exec('BEGIN IMMEDIATE');try{assert.equal(db.prepare('INSERT INTO accepted VALUES(?,?)').run(e.sequence,JSON.stringify(e)).changes,1);db.exec('COMMIT');}catch(err){db.exec('ROLLBACK');throw err;}};
 const publish=accepted=>{
  pinDb.exec('BEGIN IMMEDIATE');
  try{
   const raw=pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body,prior=JSON.parse(raw);
   assert.equal(accepted.pin.sequence,prior.sequence+1);assert.equal(accepted.entry.previousReceipt,prior.receipt);
   assert.equal(pinDb.prepare('UPDATE retained SET body=? WHERE id=1 AND body=?').run(JSON.stringify(accepted.pin),raw).changes,1);
   pinDb.exec('COMMIT');
  }catch(err){pinDb.exec('ROLLBACK');throw err;}
 };
 const fixture=await pgV3Fixture({namespace:ns,priorEpoch:prior,revision,seed,readAuthority:async()=>{
   if(unavailable)throw Error('Witness offline');return structuredClone(witness);
 },loseAck:kind=>{if(kind!=='compoundPreference'||!lost)return false;lost=false;return true;},compoundPreferences:{
   journal:config,ownerKey,readAccepted:async()=>badRead??records(),
   readRetainedPin:async()=>--pinCountdown===0?null:badPin??JSON.parse(pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body),authorize:async challenge=>{
    assert.equal(nonces.has(challenge.nonce),false);nonces.add(challenge.nonce);phases.push(challenge.phase);
    if(challenge.phase===stalePhase)witness={...witness,owner:'Neon'};
    if(challenge.phase===revokePhase)badRead=[];
    if(challenge.phase===withdrawPinPhase)badPin=journal.seedPin;
    return {challenge,mac:v3PreferenceFixtureOwnerMac(challenge.phase===failPhase?key:ownerKey,challenge)};
   }
 }});
 t.after(()=>fixture.close());
 assert.equal(fixture.productionEligible,false);assert(await fixture.verifySeal(prior,cp));
 await fixture.activate(claim);witness.phase='active';
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 assert.equal((await fixture.inspect()).revision,revision);
 await assert.rejects(fixture.invoke(claim,'savePreferences',[{scope,data:'{}'}]),/Unjournaled/);
 function operation(operationId,reservationId,before,readAt){
  const x={operationId,reservationId,scope,owner,expectedDigest:sha(before.data),readAt};
  return {...x,digest:fp([compoundPreferenceContract,'operation',journal.bindingDigest,x])};
 }
 const first=journal.append(records(),operation(id1,res1,initialRow,2000));write(first.entry);
 // Exact valid encrypted record persisted but independent acceptance pin not
 // yet committed. Neither caller-provided pin nor one backing file suffices.
 await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/retained pin/);
 assert(await fixture.verifyActiveDataFloor(claim,cp));publish(first);
 // Pin disappears between the two independent reads around journal decode.
 pinCountdown=2;await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/retained pin/);pinCountdown=Infinity;
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 assert.equal(first.decision.contract,compoundPreferenceContract);
 assert.equal(first.decision.base.revision,revision);assert.equal(first.decision.proof.revision,String(BigInt(revision)+1n));
 assert.equal(first.decision.effect.before.data,initialRow.data);
 assert.deepEqual(JSON.parse(first.decision.effect.after.data),{...JSON.parse(initialRow.data),readAt:2000});
 await assert.rejects(fixture.materializePreferenceFixture({...claim,transferId:'9'.repeat(64)},first.pin),/claim/);
 await assert.rejects(fixture.materializePreferenceFixture(claim,{...first.pin,receipt:'0'.repeat(64)}),/retained pin/);
 // Exact independently accepted record and current native floor are required.
 badRead=[{...first.entry,previousReceipt:'0'.repeat(64)}];await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/evidence/);badRead=null;
 badRead=[{...first.entry,cipher:first.entry.cipher+'='}];await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/evidence/);badRead=null;
 assert.deepEqual(noAck(await fixture.readPreferenceReceiptFixture(claim,first.pin),'uncommitted_fixture').proof,cp);
 // An alternative coherent accepted HMAC/cipher chain at the same sequence
 // is NOT permitted to replace an independently observed prior accepted head,
 // even though the native data base is still entirely unchanged.
 const fork=journal.append([],operation(id2,res2,initialRow,2100));
 badRead=[fork.entry];badPin=fork.pin;await assert.rejects(fixture.materializePreferenceFixture(claim,fork.pin),/evidence/);badRead=null;badPin=null;
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 // Fail fresh owner authorization after the real effect SQL, and again
 // after the receipt INSERT; both must roll back every table and revision.
 for(const phase of ['after_effect','after_receipt','before_commit']){
  failPhase=phase;await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/owner authorization/);failPhase=null;
  assert(await fixture.verifyActiveDataFloor(claim,cp));assert.equal((await fixture.inspect()).revision,revision);
  noAck(await fixture.readPreferenceReceiptFixture(claim,first.pin),'uncommitted_fixture');
 }
 // Losing acceptance after the mutation, and a stale owner after the receipt,
 // produce no partial materialization either.
 revokePhase='after_effect';await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/evidence|acceptance/);revokePhase=null;badRead=null;
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 withdrawPinPhase='after_receipt';await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/retained pin/);withdrawPinPhase=null;badPin=null;
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 stalePhase='after_receipt';await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/authority/);stalePhase=null;witness={...witness,owner:'Supabase'};
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 unavailable=true;await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/offline/);unavailable=false;
 // Native commit genuinely succeeds but application loses the acknowledgement.
 // Exercise the same route envelope that the relay now intercepts. Only
 // isolated accepted journal/native fixture dependencies are supplied here.
 // A separate durable claim prevents a repeated native attempt after ACK loss.
 pinDb.exec('CREATE TABLE alert_attempt(id TEXT PRIMARY KEY,body TEXT NOT NULL)');
 let claims=0,allowed=true;
 const bridge=admission.createIsolatedV3AcceptedAlertBridge({mode:'isolated',journal,
   readAccepted:async()=>records(),readRetainedPin:async()=>JSON.parse(pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body),
   claimAttempt:async claim=>{const result=pinDb.prepare('INSERT INTO alert_attempt VALUES(?,?) ON CONFLICT DO NOTHING').run(claim.operationId,JSON.stringify(claim));
     claims++;return {claim,firstAttempt:result.changes===1};},native:fixture});
 assert.throws(()=>admission.createOwnerAlertJournalRoute({policy:'required',bridge}),/Unqualified/);
 const isolated=admission.createOwnerAlertJournalRoute({policy:'required',mode:'isolated',bridge});
 const payload={request:'ws-correlation',journalIntent:{version:1,operationId:id1,readAt:2000,expectedDigest:sha(initialRow.data)}};
 const context={scope,verifyOwner:()=>allowed};
 const live=admission.createOwnerAlertJournalRoute();
 assert.equal(live.handles({request:'ordinary'}),false);assert.equal(live.handles(payload),true);
 noAck(await live.dispatch(payload,context),'unavailable_unqualified');
 const blocked=admission.createOwnerAlertJournalRoute({policy:'required'});
 assert.equal(blocked.handles({request:'ordinary'}),true);
 noAck(await blocked.dispatch({request:'ordinary'},context),'invalid_request');
 allowed=false;noAck(await isolated.dispatch(payload,context),'admission_unconfirmed');allowed=true;
 noAck(await isolated.dispatch(payload,{...context,scope:foreign}),'admission_unconfirmed');
 noAck(await isolated.dispatch({...payload,journalIntent:{...payload.journalIntent,readAt:2001}},context),'pending_confirmation');
 noAck(await isolated.dispatch({...payload,journalIntent:{...payload.journalIntent,expectedDigest:'0'.repeat(64)}},context),'pending_confirmation');
 assert.equal(claims,0);assert(await fixture.verifyActiveDataFloor(claim,cp));
 phases=[];lost=true;noAck(await isolated.dispatch(payload,context),'pending_confirmation');
 assert.equal(lost,false);assert.equal(claims,1);
 assert(phases.includes('after_receipt'));assert(await fixture.verifyActiveDataFloor(claim,first.decision.proof));
 assert.equal((await fixture.inspect()).revision,first.decision.proof.revision);
 db.close();db=new DatabaseSync(path);pinDb.close();pinDb=new DatabaseSync(pinPath); // actual independent journal and pin file reopening
 phases=[];
 noAck(await isolated.dispatch({...payload,request:'new-correlation'},context),'pending_confirmation');
 assert.equal(claims,1);assert.equal((await fixture.inspect()).revision,first.decision.proof.revision);
 phases=[];
 noAck(await fixture.readPreferenceReceiptFixture(claim,first.pin),'committed_fixture');
 noAck(await fixture.materializePreferenceFixture(claim,first.pin),'committed_fixture');
 assert.deepEqual(phases,['readback','readback']);assert.equal((await fixture.inspect()).revision,first.decision.proof.revision);
 assert.deepEqual((await fixture.invoke(claim,'loadPreferences')).map(r=>portable.canonicalRow('ytmr_ops_prefs_v1',r)).sort((a,b)=>a.scope.localeCompare(b.scope)),
  [first.decision.effect.after,otherRow].sort((a,b)=>a.scope.localeCompare(b.scope)));
 // Nonzero predecessor: exact encrypted record + HMAC prior receipt, no
 // reusing an old logical operation or reservation under a new request.
 assert.throws(()=>journal.append(records(),operation(id1,res2,first.decision.effect.after,3000)),/evidence/);
 // A new genesis cannot quietly erase prior native V3 receipt identity.
 const reboundSeed={...seed,ytmr_private_config_v1:[...seed.ytmr_private_config_v1,first.decision.effect.receipt]};
 const reboundFloor=v3PreferenceFixtureSeedCheckpoint(reboundSeed,first.decision.proof.revision);
 assert.throws(()=>createV3PreferenceJournalFixture({...config,seed:reboundSeed,seedFloor:reboundFloor}),/evidence/);
 const second=journal.append(records(),operation(id2,res2,first.decision.effect.after,3000));write(second.entry);publish(second);
 assert.deepEqual(second.decision.predecessor,first.pin);
 await assert.rejects(fixture.readPreferenceReceiptFixture(claim,first.pin),/retained pin/); // historical pin is not current
 assert.deepEqual(noAck(await fixture.readPreferenceReceiptFixture(claim,second.pin),'uncommitted_fixture').proof,first.decision.proof);
 const old=records();badRead=[{...old[0],receipt:'0'.repeat(64)},old[1]];await assert.rejects(fixture.materializePreferenceFixture(claim,second.pin),/evidence/);badRead=null;
 noAck(await fixture.materializePreferenceFixture(claim,second.pin),'committed_fixture');assert(await fixture.verifyActiveDataFloor(claim,second.decision.proof));
 assert.equal((await fixture.inspect()).revision,String(BigInt(revision)+2n));
 // Real native freeze is serialized against this exact compound writer.
 const frozen=fixture.freeze(claim),late=fixture.materializePreferenceFixture(claim,second.pin);
 await frozen;await assert.rejects(late,/guard/);
 assert(await fixture.verifySeal(epoch,second.decision.proof));
});
