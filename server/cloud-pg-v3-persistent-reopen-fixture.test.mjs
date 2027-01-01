import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {cpSync,mkdtempSync,existsSync,mkdirSync,readdirSync,renameSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PGlite} from '@electric-sql/pglite';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
import portable from './cloud-portable.js';
import {createV3PreferenceJournalFixture,v3PreferenceFixtureOwnerMac,v3PreferenceFixtureSeedCheckpoint,mixedPreferenceContract} from './cloud-v3-preference-journal-fixture.mjs';

const ns='a'.repeat(64),migration='b'.repeat(64),transfer='c'.repeat(64),scope='d'.repeat(64),owner='e'.repeat(64),foreign='f'.repeat(64);
const prior='9007199254740993',epoch='9007199254740994',revision='9007199254740995';
const initial=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:JSON.stringify({readAt:1000,push:true,documents:false,calendar:true,
 cloud:{quota:false,provider:true,sync:false,routing:true,backup:false}})});
const seed={ytmr_ops_prefs_v1:[initial,portable.canonicalRow('ytmr_ops_prefs_v1',{scope:foreign,data:'{"readAt":25,"push":false,"documents":true,"calendar":false}'})],
 ytmr_private_config_v1:[{name:'unrelated-fixture',data:'{"unchanged":true}'}]};
const sha=x=>createHash('sha256').update(x).digest('hex');
const dir=()=>mkdtempSync(join(tmpdir(),'ytmr-v3-pglite-'));
const flags=(r,status)=>{
 assert.equal(r.status,status);assert.equal(r.applicationAck,false);
 assert.equal(r.authorityGranted,false);assert.equal(r.productionEligible,false);
};
function context(t){
 const historyDir=mkdtempSync(join(tmpdir(),'ytmr-v3-external-proof-'));
 const paths=[join(historyDir,'accepted.sqlite'),join(historyDir,'pin.sqlite'),join(historyDir,'floor.sqlite')];
 let [db,pinDb,floorDb]=paths.map(p=>new DatabaseSync(p));
 t.after(()=>{db.close();pinDb.close();floorDb.close();rmSync(historyDir,{recursive:true,force:true});});
 db.exec('CREATE TABLE accepted(seq INTEGER PRIMARY KEY,body TEXT NOT NULL)');
 pinDb.exec('CREATE TABLE retained(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
 floorDb.exec('CREATE TABLE native_floor(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
 const cp=v3PreferenceFixtureSeedCheckpoint(seed,revision);
 const claim={namespace:ns,migrationId:migration,epoch,transferId:transfer,target:'Supabase',priorEpoch:prior,checkpoint:cp};
 const key=Buffer.alloc(32,11),receiptKey=Buffer.alloc(32,12),ownerKey=Buffer.alloc(32,13);
 const config={mode:'fixture',effectMode:'mixed-preferences-v1',claim,scope,owner,seed,seedFloor:cp,key,receiptKey};
 const journal=createV3PreferenceJournalFixture(config);
 pinDb.prepare('INSERT INTO retained VALUES(1,?)').run(JSON.stringify(journal.seedPin));
 let witness={version:3,namespace:ns,phase:'pending',epoch,owner:'Supabase',legacy:{migrationId:migration},transfer:{id:transfer,priorEpoch:prior,checkpoint:cp}};
 const calls=[],nonces=new Set();
 let lose=false,failOwner=false,withdrawFloor=false,withdrawPin=false,withdrawAuthority=false,withdrawDuringReadback=false;
 const records=()=>db.prepare('SELECT body FROM accepted ORDER BY seq').all().map(r=>JSON.parse(r.body));
 const retained=()=>JSON.parse(pinDb.prepare('SELECT body FROM retained WHERE id=1').get().body);
 const floor=()=>JSON.parse(floorDb.prepare('SELECT body FROM native_floor WHERE id=1').get().body);
 const nativeFloor=proof=>{const x={claim,pin:retained(),proof};floorDb.prepare('INSERT INTO native_floor VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(JSON.stringify(x));return x;};
 const readNativeFloor=async()=>withdrawFloor?null:floor();
 const args={namespace:ns,provider:'Supabase',priorEpoch:prior,revision,readAuthority:async()=>withdrawAuthority?null:structuredClone(witness),
   loseAck:k=>{if(k!=='compoundPreference'||!lose)return false;lose=false;return true;},
   compoundPreferences:{journal:config,ownerKey,readAccepted:async()=>records(),readRetainedPin:async()=>withdrawPin?null:retained(),
    authorize:async challenge=>{
     assert.equal(challenge.contract,mixedPreferenceContract);assert.equal(nonces.has(challenge.nonce),false);
     nonces.add(challenge.nonce);calls.push(challenge.phase);
     if(withdrawDuringReadback&&challenge.phase==='readback')withdrawFloor=true;
     return {challenge,mac:v3PreferenceFixtureOwnerMac(failOwner?key:ownerKey,challenge)};
    }}};
 function create(root){return pgV3Fixture({...args,seed,persistentFixture:{mode:'initialize',directory:root}});}
 function open(root){return pgV3Fixture({...args,persistentFixture:{mode:'reopen_read_only',directory:root,claim,pin:retained(),nativeFloor:floor(),readNativeFloor}});}
 function accept(){
  const unsigned={type:'cloud-warning-enable',operationId:'12345678-1234-4234-8234-123456789abc',reservationId:'22345678-1234-4234-8234-123456789abc',scope,owner,
   expectedDigest:sha(initial.data),category:'quota',enabled:true,at:2200};
  const operation={...unsigned,digest:sha(JSON.stringify([mixedPreferenceContract,'operation',journal.bindingDigest,unsigned]))};
  const a=journal.append(records(),operation);
  db.exec('BEGIN IMMEDIATE');try{assert.equal(db.prepare('INSERT INTO accepted VALUES(?,?)').run(a.entry.sequence,JSON.stringify(a.entry)).changes,1);db.exec('COMMIT');}
  catch(e){db.exec('ROLLBACK');throw e;}
  const before=JSON.stringify(retained());assert.equal(pinDb.prepare('UPDATE retained SET body=? WHERE id=1 AND body=?').run(JSON.stringify(a.pin),before).changes,1);
  return a;
 }
 return {claim,cp,args,create,open,accept,calls,retained,floor,nativeFloor,readNativeFloor,
  switchActive:()=>{witness.phase='active';},lose:()=>{lose=true;},failOwner:v=>{failOwner=v;},withdrawFloor:v=>{withdrawFloor=v;},
  withdrawPin:v=>{withdrawPin=v;},withdrawAuthority:v=>{withdrawAuthority=v;},withdrawDuringReadback:v=>{withdrawDuringReadback=v;},
  restartExternal:()=>{db.close();pinDb.close();floorDb.close();[db,pinDb,floorDb]=paths.map(p=>new DatabaseSync(p));}};
}
test('persisted native V3 readback after lost ACK confirms exact mixed effect once; restoration below independent native post floor fails closed',async t=>{
 const root=dir(),baseRoot=dir();
 const x=context(t);let handles=[];
 t.after(async()=>{for(const p of handles)await p.close();rmSync(root,{recursive:true,force:true});rmSync(baseRoot,{recursive:true,force:true});});
 // A separate coherent base snapshot with the same synthetic identity.
 const original=await x.create(root);handles.push(original);
 const base=await x.create(baseRoot);handles.push(base);
 await original.activate(x.claim);await base.activate(x.claim);x.switchActive();
 const observedBase=await original.captureActiveFloorFixture(x.claim,'fixture');
 assert.equal(observedBase.status,'active_native_floor_observed_fixture');assert.deepEqual(observedBase.floor,x.cp);
 await base.close();
 const accepted=x.accept();x.nativeFloor(observedBase.floor);
 // Before any native commit, the reopened exact base is pending only.
 let opened=await x.open(baseRoot);handles.push(opened);
 assert.deepEqual(Object.keys(opened).sort(),['close','productionEligible','readPreferenceReceiptFixture','transport'].sort());
 flags(await opened.readPreferenceReceiptFixture(x.claim,accepted.pin),'pending_fixture');await opened.close();
 x.calls.length=0;x.lose();
 await assert.rejects(original.materializePreferenceFixture(x.claim,accepted.pin),/ACK lost/);
 assert(x.calls.includes('before_commit'));
 // No post-readback happened before closing the original instance.
 await original.close();x.restartExternal();
 x.calls.length=0;
 opened=await x.open(root);handles.push(opened);
 const outcome=await opened.readPreferenceReceiptFixture(x.claim,accepted.pin);
 flags(outcome,'committed_fixture');assert.deepEqual(outcome.proof,accepted.decision.proof);
 assert(x.calls.length>=2&&x.calls.every(v=>v==='readback'),'reopen never re-dispatches a write or grants owner mutation');
 await assert.rejects(x.open(root),/persistent fixture unconfirmed/); // exclusive lifecycle
 await assert.rejects(opened.readPreferenceReceiptFixture(x.claim,{...accepted.pin,receipt:'0'.repeat(64)}),/scope mismatch/);
 x.withdrawPin(true);await assert.rejects(opened.readPreferenceReceiptFixture(x.claim,accepted.pin),/retained pin/);x.withdrawPin(false);
 x.withdrawFloor(true);await assert.rejects(opened.readPreferenceReceiptFixture(x.claim,accepted.pin),/native floor/);x.withdrawFloor(false);
 x.withdrawDuringReadback(true);await assert.rejects(opened.readPreferenceReceiptFixture(x.claim,accepted.pin),/native floor/);x.withdrawDuringReadback(false);x.withdrawFloor(false);
 x.failOwner(true);await assert.rejects(opened.readPreferenceReceiptFixture(x.claim,accepted.pin),/owner authorization/);x.failOwner(false);
 x.withdrawAuthority(true);await assert.rejects(opened.readPreferenceReceiptFixture(x.claim,accepted.pin),/authority unavailable/);x.withdrawAuthority(false);
 // Independently retain the exact observed native post floor, not just
 // the expected post digest of the accepted decision.
 x.nativeFloor(outcome.proof);await opened.close();x.restartExternal();
 // Coherent native base restore at the same original path; current
 // accepted slot and the independently observed post floor do not move.
 rmSync(join(root,'pgdata'),{recursive:true,force:true});
 cpSync(join(baseRoot,'pgdata'),join(root,'pgdata'),{recursive:true});
 await assert.rejects(x.open(root),/revision rollback|native floor mismatch/);
 assert.equal(existsSync(join(root,'fixture.lock')),false);
 // Even a matching numeric guard revision cannot substitute for the
 // exact post-state tables/floor and immutable receipt.
 const raw=new PGlite(join(root,'pgdata'));try{
  await raw.query('UPDATE ytmr_v3_fixture.fixture_guard SET revision=$1::bigint WHERE id=1',[outcome.proof.revision]);
 }finally{await raw.close();}
 await assert.rejects(x.open(root),/native floor mismatch|receipt conflict/);
 assert.equal(existsSync(join(root,'fixture.lock')),false);
 // A real existing data directory lacking PG_VERSION must never reach
 // PGlite's automatic fresh database initialization path.
 const marker=join(root,'pgdata','PG_VERSION');renameSync(marker,marker+'.saved');
 await assert.rejects(x.open(root),/persistent fixture unconfirmed/);
 assert.equal(existsSync(marker),false);assert.equal(existsSync(join(root,'fixture.lock')),false);

});
test('reopen rejects missing/empty/symlink native roots before auto-initializing, given exact retained accepted and base evidence',async t=>{
 const x=context(t),a=x.accept();x.nativeFloor(a.decision.base);
 const absent=dir();rmSync(absent,{recursive:true});
 const root=dir(),target=dir(),empty=dir();
 t.after(()=>{for(const p of [root,target,empty])rmSync(p,{recursive:true,force:true});});
 mkdirSync(join(empty,'pgdata'),{mode:0o700});symlinkSync(target,join(root,'pgdata'));
 await assert.rejects(x.open(absent),/persistent fixture unconfirmed/);assert.equal(existsSync(absent),false);
 await assert.rejects(x.open(empty),/persistent fixture unconfirmed/);assert.deepEqual(readdirSync(join(empty,'pgdata')),[]);
 await assert.rejects(x.open(root),/persistent fixture unconfirmed/);assert.deepEqual(readdirSync(target),[]);
 for(const p of [root,empty])assert.equal(existsSync(join(p,'fixture.lock')),false);
});
