import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
import portable from './cloud-portable.js';
import warningAdmission from './cloud-owner-warning-admission.js';
import {createV3PreferenceJournalFixture,v3PreferenceFixtureOwnerMac,v3PreferenceFixtureSeedCheckpoint,compoundPreferenceContract,mixedPreferenceContract} from './cloud-v3-preference-journal-fixture.mjs';
const ns='a'.repeat(64),migration='b'.repeat(64),transfer='c'.repeat(64),scope='d'.repeat(64),owner='e'.repeat(64),foreign='f'.repeat(64);
const prior='9007199254740993',epoch='9007199254740994',revision='9007199254740995';
const ids=['12345678-1234-4234-8234-123456789abc','32345678-1234-4234-8234-123456789abc'],reservations=['22345678-1234-4234-8234-123456789abc','42345678-1234-4234-8234-123456789abc'];
const sha=x=>createHash('sha256').update(x).digest('hex'),fp=x=>sha(JSON.stringify(x));
const initialRow=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify({readAt:1000,push:true,documents:false,calendar:true,
 cloud:{quota:false,provider:true,sync:false,routing:true,backup:false}})});
const otherRow=portable.canonicalRow('ytmr_ops_prefs_v1',{scope:foreign,data:JSON.stringify({readAt:800,push:false,documents:true,calendar:false})});
const seed={ytmr_ops_prefs_v1:[initialRow,otherRow],ytmr_private_config_v1:[{name:'untouched-fixture',data:'{"safe":true}'}]};
const noAck=(r,status)=>{assert.equal(r.status,status);assert.equal(r.applicationAck,false);assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);return r;};
const sortRows=rows=>rows.sort((a,b)=>a.scope.localeCompare(b.scope));
const key=Buffer.alloc(32,4),receiptKey=Buffer.alloc(32,5),ownerKey=Buffer.alloc(32,6);
function configFor(rows=seed,provider='Supabase'){
 const cp=v3PreferenceFixtureSeedCheckpoint(rows,revision);
 const claim={namespace:ns,migrationId:migration,epoch,transferId:transfer,target:provider,priorEpoch:prior,checkpoint:cp};
 return {mode:'fixture',effectMode:'mixed-preferences-v1',claim,scope,owner,seed:rows,seedFloor:cp,key,receiptKey};
}
function signed(journal,unsigned){return {...unsigned,digest:fp([journal.binding.contract,'operation',journal.bindingDigest,unsigned])};}
function operation(journal,type,i,before,patch={}){
 const core={type,operationId:ids[i],reservationId:reservations[i],scope,owner,expectedDigest:sha(before.data)};
 return signed(journal,{...core,...(type==='cloud-warning-enable'?{category:'quota',enabled:true,at:2200+i}:{readAt:2300+i}),...patch});
}
test('mixed V3 contract is explicit, old alert-only history and new typed effects cannot cross-admit; warning permits only one existing false category',()=>{
 const config=configFor(),journal=createV3PreferenceJournalFixture(config),old=createV3PreferenceJournalFixture({...config,effectMode:'alert-only-v1'});
 assert.equal(journal.binding.contract,mixedPreferenceContract);assert.equal(old.binding.contract,compoundPreferenceContract);
 assert.notEqual(journal.bindingDigest,old.bindingDigest);assert.notDeepEqual(journal.seedPin,old.seedPin);
 const oldOp=signed(old,{operationId:ids[0],reservationId:reservations[0],scope,owner,expectedDigest:sha(initialRow.data),readAt:2100});
 const alertOnly=old.append([],oldOp),warning=journal.append([],operation(journal,'cloud-warning-enable',0,initialRow));
 // Deterministic synthetic goldens captured from exact main 5159 before
 // introducing mixed mode. The old contract's meaning and MAC domain must
 // remain byte-equivalent (sealed ciphertext has a random real IV).
 assert.equal(old.bindingDigest,'59fb6900fbbe6e6af7ea13bd0b1e94a70fb3ec6259ac733ca41659f4ab3255c1');
 assert.deepEqual(old.seedPin,{sequence:0,receipt:'e5022b29ebe6d552485fbf44034dffe0264411f2be2d6da7341bc09570f7d2cc',
  recordDigest:'437811a4ae03a155b19c2e88999348f077716dfe81230f374bf9aa5aadfc1cfe',decisionDigest:'4bf5b35ec6c6860029f9d063d79df4324b9fd33bce6dc7553b833e7612562804'});
 assert.equal(alertOnly.pin.decisionDigest,'edb135a4ddc9a7dd9bb43dd09725987272c214dfe61252b992fd8c655dbb0e33');
 assert.deepEqual(alertOnly.decision.proof,{revision:'9007199254740996',digest:'268607749a43c1aa715fdc9d1770a657aef8440ab3d4c13e93608ad5b17ebe43',schema:1,tables:18});
 assert.equal(v3PreferenceFixtureOwnerMac(ownerKey,{contract:compoundPreferenceContract,pin:old.seedPin,nonce:'0'.repeat(64)}),
  '2b8f218a9e09e9a38aeacb5bca44dd0bd3b90050ce48db102ea4cd1ae877022b');
 assert.throws(()=>old.verify([warning.entry],warning.pin),/evidence|auth/);
 assert.throws(()=>journal.verify([alertOnly.entry],alertOnly.pin),/evidence|auth/);
 assert.throws(()=>journal.append([],oldOp),/evidence/);
 assert.throws(()=>old.append([],operation(journal,'cloud-warning-enable',0,initialRow)),/evidence/);
 for(const patch of [{enabled:false},{category:'provider'},{category:'__proto__'},{category:'unknown'},{scope:foreign},{expectedDigest:'0'.repeat(64)},{at:0},{readAt:3000},{push:false}])
  assert.throws(()=>journal.append([],operation(journal,'cloud-warning-enable',0,initialRow,patch)),/evidence/);
 assert.throws(()=>journal.append([warning.entry],operation(journal,'cloud-warning-enable',1,warning.decision.effect.after)),/evidence/); // already enabled
 assert.throws(()=>journal.append([warning.entry],operation(journal,'alert-mark-read',1,warning.decision.effect.after,{reservationId:ids[0]})),/evidence/);
 assert.throws(()=>journal.append([warning.entry],operation(journal,'alert-mark-read',1,warning.decision.effect.after,{operationId:reservations[0]})),/evidence/);
 const noCloud=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:'{"readAt":1000,"push":true,"documents":false,"calendar":true}'});
 const missingCloud=createV3PreferenceJournalFixture(configFor({...seed,ytmr_ops_prefs_v1:[noCloud,otherRow]}));
 assert.throws(()=>missingCloud.append([],operation(missingCloud,'cloud-warning-enable',0,noCloud)),/evidence/);
 const extraCloud=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify({...JSON.parse(initialRow.data),cloud:{...JSON.parse(initialRow.data).cloud,extra:false}})});
 const unsupported=createV3PreferenceJournalFixture(configFor({...seed,ytmr_ops_prefs_v1:[extraCloud,otherRow]}));
 assert.throws(()=>unsupported.append([],operation(unsupported,'cloud-warning-enable',0,extraCloud)),/evidence/);
 // Neither old nor mixed journal may silently start over a retained V3
 // receipt from the other model. Future cross-generation lineage stays off.
 for(const retained of [alertOnly,warning]){
  const rows={...seed,ytmr_private_config_v1:[...seed.ytmr_private_config_v1,retained.decision.effect.receipt]};
  for(const effectMode of ['alert-only-v1','mixed-preferences-v1'])
   assert.throws(()=>createV3PreferenceJournalFixture({...configFor(rows),effectMode}),/evidence/);
 }
});
for(const [provider,order] of [['Supabase',['alert-mark-read','cloud-warning-enable']],['Neon',['cloud-warning-enable','alert-mark-read']]])
test('actual embedded PostgreSQL ('+provider+' logical claim) mixed V3 order '+order.join(' -> ')+' preserves exact +1 receipts and warning rollback/lost ACK',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'v3-mixed-pref-')),journalPath=join(dir,'accepted.sqlite'),pinPath=join(dir,'retained.sqlite');
 let db=new DatabaseSync(journalPath),pinDb=new DatabaseSync(pinPath);
 t.after(()=>{db.close();pinDb.close();rmSync(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE accepted(seq INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 pinDb.exec('CREATE TABLE retained(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
 const config=configFor(seed,provider),claim=config.claim,cp=config.seedFloor,journal=createV3PreferenceJournalFixture(config);
 pinDb.prepare('INSERT INTO retained VALUES(1,?)').run(JSON.stringify(journal.seedPin));
 let witness={version:3,namespace:ns,phase:'pending',epoch,owner:provider,legacy:{migrationId:migration},transfer:{id:transfer,priorEpoch:prior,checkpoint:cp}};
 let lost=false,wrongDomain=false,failPhase=null,stalePhase=null,withdrawPhase=null,badPin=null,claims=[],currentType=null;
 const nonces=new Set(),records=()=>db.prepare('SELECT body FROM accepted ORDER BY seq').all().map(r=>JSON.parse(r.body));
 const retained=()=>JSON.parse(pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body);
 const insert=accepted=>{
  db.exec('BEGIN IMMEDIATE');try{assert.equal(db.prepare('INSERT INTO accepted VALUES(?,?)').run(accepted.entry.sequence,JSON.stringify(accepted.entry)).changes,1);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 };
 const publish=accepted=>{
  pinDb.exec('BEGIN IMMEDIATE');
  try{const raw=pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body,prev=JSON.parse(raw);
   assert.equal(prev.receipt,accepted.entry.previousReceipt);assert.equal(accepted.pin.sequence,prev.sequence+1);
   assert.equal(pinDb.prepare('UPDATE retained SET body=? WHERE id=1 AND body=?').run(JSON.stringify(accepted.pin),raw).changes,1);pinDb.exec('COMMIT');
  }catch(e){pinDb.exec('ROLLBACK');throw e;}
 };
 const fixture=await pgV3Fixture({namespace:ns,provider,priorEpoch:prior,revision,seed,readAuthority:async()=>structuredClone(witness),
  loseAck:kind=>{if(kind!=='compoundPreference'||!lost)return false;lost=false;return true;},compoundPreferences:{journal:config,ownerKey,
   readAccepted:async()=>records(),readRetainedPin:async()=>badPin??retained(),authorize:async challenge=>{
    assert.equal(challenge.contract,mixedPreferenceContract);assert.equal(challenge.effectType,currentType);
    assert.equal(nonces.has(challenge.nonce),false);nonces.add(challenge.nonce);claims.push(challenge.phase);
    if(challenge.phase===stalePhase)witness={...witness,owner:provider==='Neon'?'Supabase':'Neon'};
    if(challenge.phase===withdrawPhase)badPin=journal.seedPin;
    // A validly signed challenge under the OLD domain, even with unchanged
    // mixed challenge fields, is not independent mixed-effect permission.
    const mac=wrongDomain?createHmac('sha256',ownerKey).update(JSON.stringify([compoundPreferenceContract,'owner-challenge',challenge])).digest('hex'):
      v3PreferenceFixtureOwnerMac(challenge.phase===failPhase?key:ownerKey,challenge);
    return {challenge,mac};
   }}});
 t.after(()=>fixture.close());
 assert(await fixture.verifySeal(prior,cp));await fixture.activate(claim);witness.phase='active';
 assert(await fixture.verifyActiveDataFloor(claim,cp));await assert.rejects(fixture.invoke(claim,'savePreferences',[{scope,data:'{}'}]),/Unjournaled/);
 await assert.rejects(fixture.invoke(claim,'listDevices'),/Unjournaled/); // explicitly closed named read scope
 let current=initialRow,floor=cp,priorPin=journal.seedPin;
 for(const [i,type] of order.entries()){
  currentType=type;
  const accepted=journal.append(records(),operation(journal,type,i,current));insert(accepted);
  await assert.rejects(fixture.materializePreferenceFixture(claim,accepted.pin),/retained pin/);assert(await fixture.verifyActiveDataFloor(claim,floor));
  publish(accepted);assert.deepEqual(accepted.decision.predecessor,priorPin);assert.deepEqual(accepted.decision.base,floor);
  assert.equal(accepted.decision.proof.revision,String(BigInt(floor.revision)+1n));
  const pref=JSON.parse(current.data),expected=type==='cloud-warning-enable'?{...pref,cloud:{...pref.cloud,quota:true}}:{...pref,readAt:2300+i};
  assert.deepEqual(JSON.parse(accepted.decision.effect.after.data),expected);
  assert.equal(JSON.parse(accepted.decision.effect.receipt.data).type,type);
  assert.deepEqual(noAck(await fixture.readPreferenceReceiptFixture(claim,accepted.pin),'uncommitted_fixture').proof,floor);
  if(type==='cloud-warning-enable'){
   wrongDomain=true;await assert.rejects(fixture.materializePreferenceFixture(claim,accepted.pin),/owner authorization/);wrongDomain=false;
   for(const phase of ['after_effect','after_receipt','before_commit']){
    failPhase=phase;await assert.rejects(fixture.materializePreferenceFixture(claim,accepted.pin),/owner authorization/);failPhase=null;
    assert(await fixture.verifyActiveDataFloor(claim,floor));assert.equal((await fixture.inspect()).revision,floor.revision);
    noAck(await fixture.readPreferenceReceiptFixture(claim,accepted.pin),'uncommitted_fixture');
   }
   stalePhase='after_receipt';await assert.rejects(fixture.materializePreferenceFixture(claim,accepted.pin),/authority/);stalePhase=null;witness={...witness,owner:provider};
   assert(await fixture.verifyActiveDataFloor(claim,floor));
   withdrawPhase='after_effect';await assert.rejects(fixture.materializePreferenceFixture(claim,accepted.pin),/retained pin/);withdrawPhase=null;badPin=null;
   assert(await fixture.verifyActiveDataFloor(claim,floor));
   pinDb.exec('CREATE TABLE warning_attempt(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
   let attemptClaims=0,ownerAllowed=true;
   const bridge=warningAdmission.createIsolatedV3AcceptedWarningBridge({mode:'isolated',journal,readAccepted:async()=>records(),
     readRetainedPin:async()=>retained(),claimAttempt:async claim=>{const result=pinDb.prepare('INSERT INTO warning_attempt VALUES(1,?) ON CONFLICT DO NOTHING').run(JSON.stringify(claim));
       attemptClaims++;return {claim,firstAttempt:result.changes===1};},native:fixture});
   assert.throws(()=>warningAdmission.createOwnerWarningJournalRoute({policy:'required',bridge}),/Unqualified/);
   const route=warningAdmission.createOwnerWarningJournalRoute({policy:'required',mode:'isolated',bridge});
   const op=accepted.decision.operation,payload={request:'correlation',live:false,action:'preferences',preferences:{quota:true},
     journalIntent:{version:1,type:'cloud-warning-enable',operationId:op.operationId,at:op.at,expectedDigest:op.expectedDigest,category:op.category}};
   const ctx={scope,verifyOwner:()=>ownerAllowed};
   ownerAllowed=false;noAck(await route.dispatch(payload,ctx),'admission_unconfirmed');ownerAllowed=true;
   noAck(await route.dispatch({...payload,preferences:{quota:false}},ctx),'invalid_request');
   noAck(await route.dispatch({...payload,journalIntent:{...payload.journalIntent,at:op.at+1}},ctx),'pending_confirmation');
   noAck(await route.dispatch({...payload,journalIntent:{...payload.journalIntent,expectedDigest:'0'.repeat(64)}},ctx),'pending_confirmation');
   assert.equal(attemptClaims,0);assert(await fixture.verifyActiveDataFloor(claim,floor));
   lost=true;claims=[];noAck(await route.dispatch(payload,ctx),'pending_confirmation');
   assert.equal(lost,false);assert.equal(attemptClaims,1);
   assert(claims.includes('after_receipt'));assert(await fixture.verifyActiveDataFloor(claim,accepted.decision.proof));
   db.close();db=new DatabaseSync(journalPath);pinDb.close();pinDb=new DatabaseSync(pinPath);
   claims=[];noAck(await route.dispatch({...payload,request:'different-correlation'},ctx),'pending_confirmation');
   assert.equal(attemptClaims,1);assert.equal((await fixture.inspect()).revision,accepted.decision.proof.revision);
   claims=[];noAck(await fixture.readPreferenceReceiptFixture(claim,accepted.pin),'committed_fixture');
   noAck(await fixture.materializePreferenceFixture(claim,accepted.pin),'committed_fixture');
   assert.deepEqual(claims,['readback','readback']); // no second native effect/receipt
  }else noAck(await fixture.materializePreferenceFixture(claim,accepted.pin),'committed_fixture');
  assert(await fixture.verifyActiveDataFloor(claim,accepted.decision.proof));
  if(i===1)await assert.rejects(fixture.readPreferenceReceiptFixture(claim,priorPin),/retained pin/);
  floor=accepted.decision.proof;priorPin=accepted.pin;current=accepted.decision.effect.after;
  assert.equal((await fixture.inspect()).revision,floor.revision);
  assert.deepEqual(sortRows((await fixture.invoke(claim,'loadPreferences')).map(r=>portable.canonicalRow('ytmr_ops_prefs_v1',r))),sortRows([current,otherRow]));
 }
 assert.equal((await fixture.inspect()).revision,String(BigInt(revision)+2n));
 assert.equal(JSON.parse(current.data).cloud.quota,true);assert.equal(JSON.parse(current.data).readAt,2300+order.indexOf('alert-mark-read'));
 assert.equal(records().length,2);
 const frozen=fixture.freeze(claim),late=fixture.materializePreferenceFixture(claim,priorPin);
 await frozen;await assert.rejects(late,/guard/);assert(await fixture.verifySeal(epoch,floor));
});
