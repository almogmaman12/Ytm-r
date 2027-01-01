import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import portable from './cloud-portable.js';
import {createV3PreferenceJournalFixture,v3PreferenceFixtureSeedCheckpoint,v3PreferenceFixtureOwnerMac,compoundPreferenceContract} from './cloud-v3-preference-journal-fixture.mjs';
import {createV3AcceptedSlotFixture} from './cloud-v3-accepted-slot-fixture.mjs';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
const ns='a'.repeat(64),migration='b'.repeat(64),transfer='c'.repeat(64),scope='d'.repeat(64),owner='e'.repeat(64);
const revision='9007199254740995',priorEpoch='9007199254740993',epoch='9007199254740994';
const initial=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify({readAt:1,push:true,documents:false,calendar:true})});
const seed={ytmr_ops_prefs_v1:[initial]};
const cp=v3PreferenceFixtureSeedCheckpoint(seed,revision),claim={namespace:ns,migrationId:migration,epoch,transferId:transfer,target:'Supabase',priorEpoch,checkpoint:cp};
const key=Buffer.alloc(32,1),receiptKey=Buffer.alloc(32,2),slotKey=Buffer.alloc(32,3),ownerKey=Buffer.alloc(32,4);
const mode='fixture',config={mode,claim,scope,owner,seed,seedFloor:cp,key,receiptKey};
const sha=x=>createHash('sha256').update(x).digest('hex'),fp=x=>sha(JSON.stringify(x));
const ids=['12345678-1234-4234-8234-123456789abc','22345678-1234-4234-8234-123456789abc','32345678-1234-4234-8234-123456789abc','42345678-1234-4234-8234-123456789abc'];
function operation(j,index,before,readAt){
 const x={operationId:ids[index*2],reservationId:ids[index*2+1],scope,owner,expectedDigest:sha(before.data),readAt};
 return {...x,digest:fp([compoundPreferenceContract,'operation',j.bindingDigest,x])};
}
const fixtureArgs={mode,config,slotKey};
test('V3 exact encrypted record and accepted physical head use one CAS; conflicts, lost ACK and cold rollback fail closed',t=>{
 const dir=mkdtempSync(join(tmpdir(),'v3-slot-')),path=join(dir,'journal.sqlite');
 let db=new DatabaseSync(path),peer=new DatabaseSync(path);t.after(()=>{db.close();peer.close();rmSync(dir,{recursive:true,force:true});});
 const j=createV3PreferenceJournalFixture(config);
 // This physical store version is only the alert-read contract.
 const other=new DatabaseSync(':memory:');try{assert.throws(()=>createV3AcceptedSlotFixture({...fixtureArgs,db:other,config:{...config,effectMode:'mixed-preferences-v1'},initialize:true}),/unconfirmed/);assert.equal(other.prepare('SELECT count(*) n FROM sqlite_schema WHERE name=?').get('fixture_v3_accepted_slot').n,0);}finally{other.close();}
 let lost=false,slot=createV3AcceptedSlotFixture({...fixtureArgs,db,initialize:true,loseAck:()=>lost});
 const start=slot.read().head;
 const raced=createV3AcceptedSlotFixture({...fixtureArgs,db:peer,expected:start});
 const first=j.append([],operation(j,0,initial,10)),fork=j.append([],operation(j,0,initial,11));
 // Same semantic content re-encrypted is also a different physical candidate.
 const resealed=j.append([],operation(j,0,initial,10));assert.notEqual(first.entry.cipher,resealed.entry.cipher);
 assert.throws(()=>slot.accept(start,{...first.entry,cipher:first.entry.cipher+'='},first.pin),/unconfirmed/);
 assert.deepEqual(slot.read().head,start);assert.equal(db.prepare('SELECT count(*) n FROM fixture_v3_accepted_slot').get().n,1);
 lost=true;assert.throws(()=>slot.accept(start,first.entry,first.pin),/ACK lost/);lost=false;
 const committed=raced.read();assert.deepEqual(committed.head.pin,first.pin);assert.deepEqual(committed.entries,[first.entry]);
 assert.equal(committed.applicationAck,false);assert.equal(committed.authorityGranted,false);
 assert.equal(raced.accept(start,fork.entry,fork.pin),false);assert.equal(slot.accept(start,resealed.entry,resealed.pin),false);
 db.close();db=new DatabaseSync(path);
 slot=createV3AcceptedSlotFixture({...fixtureArgs,db,expected:committed.head});
 const next=j.append(committed.entries,operation(j,1,first.decision.effect.after,20));
 // Failure during INSERT can never leave a partial record or head.
 db.exec("CREATE TRIGGER injected_fixture_failure BEFORE INSERT ON fixture_v3_accepted_slot WHEN NEW.seq=2 BEGIN SELECT RAISE(ABORT,'simulated crash'); END");
 assert.throws(()=>slot.accept(committed.head,next.entry,next.pin),/simulated crash/);assert.deepEqual(slot.read().head,committed.head);
 db.exec('DROP TRIGGER injected_fixture_failure');
 assert.equal(slot.accept(committed.head,next.entry,next.pin),true);
 const latest=slot.read();assert.deepEqual(latest.entries,[first.entry,next.entry]);assert.equal(latest.head.pin.sequence,2);
 // A wrong or rolled-back external floor is not reconstructed from a
 // potentially stale store, and no automatic genesis is permitted.
 assert.throws(()=>createV3AcceptedSlotFixture({...fixtureArgs,db,expected:{...latest.head,receipt:'0'.repeat(64)}}),/unconfirmed/);
 db.exec('DELETE FROM fixture_v3_accepted_slot WHERE seq=2');
 assert.throws(()=>slot.read(),/unconfirmed/);
 assert.throws(()=>createV3AcceptedSlotFixture({...fixtureArgs,db,expected:latest.head}),/unconfirmed/);
 const empty=new DatabaseSync(':memory:');try{assert.throws(()=>createV3AcceptedSlotFixture({...fixtureArgs,db:empty,expected:latest.head}),/no such table/);}finally{empty.close();}
});

test('lost acknowledgement cannot erase the confirmed warm floor even before first readback',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const j=createV3PreferenceJournalFixture(config),slot=createV3AcceptedSlotFixture({...fixtureArgs,db,initialize:true,loseAck:()=>true});
  const start=slot.read().head,first=j.append([],operation(j,0,initial,10)),fork=j.append([],operation(j,0,initial,11));
  assert.throws(()=>slot.accept(start,first.entry,first.pin),/ACK lost/);
  db.exec('DELETE FROM fixture_v3_accepted_slot WHERE seq=1');
  assert.throws(()=>slot.read(),/unconfirmed/);
  assert.throws(()=>slot.accept(start,fork.entry,fork.pin),/unconfirmed/);
 }finally{db.close();}
});
test('accepted slot supplies exactly encrypted native decision, separate retained floor and fresh owner check to true PostgreSQL materialization',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'v3-slot-native-')),path=join(dir,'slot.sqlite'),pinPath=join(dir,'retained.sqlite');
 let db=new DatabaseSync(path),pinDb=new DatabaseSync(pinPath);t.after(()=>{db.close();pinDb.close();rmSync(dir,{recursive:true,force:true});});
 const j=createV3PreferenceJournalFixture(config);let slot=createV3AcceptedSlotFixture({...fixtureArgs,db,initialize:true});
 const genesis=slot.read().head;let lose=false;
 pinDb.exec('CREATE TABLE retained(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
 pinDb.prepare('INSERT INTO retained VALUES(1,?)').run(JSON.stringify(genesis));
 const retained=()=>JSON.parse(pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body);
 let witness={version:3,namespace:ns,phase:'pending',epoch,owner:'Supabase',legacy:{migrationId:migration},transfer:{id:transfer,priorEpoch,checkpoint:cp}};
 const fixture=await pgV3Fixture({namespace:ns,priorEpoch,revision,seed,readAuthority:async()=>structuredClone(witness),
  loseAck:kind=>{if(kind!=='compoundPreference'||!lose)return false;lose=false;return true;},
  compoundPreferences:{journal:config,ownerKey,readAccepted:async()=>slot.read().entries,
   readRetainedPin:async()=>retained().pin,authorize:async challenge=>({challenge,mac:v3PreferenceFixtureOwnerMac(ownerKey,challenge)})}});
 t.after(()=>fixture.close());
 await fixture.activate(claim);witness.phase='active';
 const first=j.append([],operation(j,0,initial,10));assert.equal(slot.accept(retained(),first.entry,first.pin),true);
 // Local atomic accepted position is not the independently retained pin.
 await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/retained pin/);
 assert(await fixture.verifyActiveDataFloor(claim,cp));
 const accepted=slot.read().head;
 assert.equal(pinDb.prepare('UPDATE retained SET body=? WHERE id=1 AND body=?').run(JSON.stringify(accepted),JSON.stringify(genesis)).changes,1);
 db.close();db=new DatabaseSync(path);pinDb.close();pinDb=new DatabaseSync(pinPath);
 slot=createV3AcceptedSlotFixture({...fixtureArgs,db,expected:retained()});
 lose=true;await assert.rejects(fixture.materializePreferenceFixture(claim,first.pin),/ACK lost/);
 const observed=await fixture.readPreferenceReceiptFixture(claim,first.pin);
 assert.equal(observed.status,'committed_fixture');assert.equal(observed.applicationAck,false);assert.equal(observed.productionEligible,false);
 assert.equal((await fixture.inspect()).revision,first.decision.proof.revision);
 assert.equal((await fixture.materializePreferenceFixture(claim,first.pin)).status,'committed_fixture');
 assert.equal((await fixture.inspect()).revision,first.decision.proof.revision);
});
