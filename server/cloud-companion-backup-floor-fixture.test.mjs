import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import {mkdtempSync,copyFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createIsolatedBackupFloorFixture,isolatedBackupFloorGenesis} from './cloud-companion-backup-floor-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope=sha('synthetic backup scope'),namespace=sha('synthetic backup namespace'),other=sha('foreign'),key=Buffer.alloc(32,73);
const envelope=Buffer.alloc(64,42).toString('base64'),newEnvelope=Buffer.alloc(80,43).toString('base64');
const schema='CREATE TABLE ytmr_companion_backup_v1(room TEXT PRIMARY KEY,envelope TEXT NOT NULL,updated BIGINT NOT NULL)';
const op=(name,generation,action,at,encryptedEnvelope=envelope)=>({operationId:sha(name),scope,expectedGeneration:String(generation),action,encryptedEnvelope:action==='delete'?null:encryptedEnvelope,at:String(at)});
const noAck=r=>{assert.equal(r.productionEligible,false);assert.equal(r.authorityGranted,false);assert.equal(r.applicationAck,false);assert.equal(Object.hasOwn(r,'encryptedEnvelope'),false);return r.status;};
const sqliteQuery=(db,sql,params=[])=>db.prepare(sql.replace(/\?(\d+)/g,'$$$1')).all(Object.fromEntries(params.map((x,i)=>[String(i+1),x])));
test('independent receipt floor denies stale native/receipt restore and resolves exact pending effects',async t=>{
 const root=mkdtempSync(join(tmpdir(),'backup-floor-fixture-')),nativePath=join(root,'native.sqlite'),receiptPath=join(root,'receipts.sqlite');
 let native=new DatabaseSync(nativePath),receipts=new DatabaseSync(receiptPath),nativeWrites=0;
 t.after(()=>{try{native.close();}catch{}try{receipts.close();}catch{}rmSync(root,{recursive:true,force:true});});
 native.exec(schema);native.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
 const query=async(sql,p)=>{if(/^(UPDATE|INSERT|DELETE) /i.test(sql))nativeWrites++;return sqliteQuery(native,sql,p);};
 const genesis=isolatedBackupFloorGenesis(namespace,scope,key);
 let retained=genesis;
 const fixture=(opts={})=>createIsolatedBackupFloorFixture({namespace,scope,key,provider:'sqlite',db:receipts,query,mode:'isolated-local',expectedFloor:retained,...opts});
 assert.throws(()=>fixture()); // no automatic genesis on missing receipt table
 assert.throws(()=>fixture({initialize:true,expectedFloor:{sequence:0,seal:other}}));
 let backup=fixture({initialize:true});
 assert.throws(()=>fixture({initialize:true}));
 // Even an empty initialized receipt chain has a durable exact scope and
 // namespace. A different legitimate genesis cannot reinterpret it.
 assert.throws(()=>fixture({namespace:other,expectedFloor:isolatedBackupFloorGenesis(other,scope,key)}));
 assert.throws(()=>fixture({scope:other,expectedFloor:isolatedBackupFloorGenesis(namespace,other,key)}));
 const first=op('initial',0,'put',1),erase=op('erasure',1,'delete',2),recreate=op('recreation',2,'recreate',3,newEnvelope);
 assert.equal(noAck(await backup.apply(first)),'verified_fixture_receipt');assert.equal(nativeWrites,1);
 retained=backup.observeFloor();assert.equal(retained.sequence,2);
 native.close();receipts.close();
 const oldNative=join(root,'native-old.sqlite'),oldReceipt=join(root,'receipt-old.sqlite');
 copyFileSync(nativePath,oldNative);copyFileSync(receiptPath,oldReceipt);
 native=new DatabaseSync(nativePath);receipts=new DatabaseSync(receiptPath);backup=fixture();
 assert.equal(noAck(await backup.apply(first)),'historical_fixture_receipt');assert.equal(nativeWrites,1);
 // No inherited sparse result index is accepted as native evidence.
 const inherited=fixture({query:async(sql,p)=>{
  const actual=await query(sql,p),fake=new Array(1);
  Object.setPrototypeOf(fake,Object.assign(Object.create(Array.prototype),{0:actual[0]}));return fake;
 }});
 assert.equal(noAck(await inherited.apply(first)),'pending_confirmation');assert.equal(nativeWrites,1);
 // Delayed native observation of old A must not return against a stale
 // receipt head if another fixture instance commits deletion in between.
 let gate,arrived;const wait=new Promise(r=>gate=r),seen=new Promise(r=>arrived=r);
 const delayed=fixture({query:async(sql,p)=>{const out=await query(sql,p);arrived();await wait;return out;}});
 const oldRead=delayed.apply(first);await seen;
 assert.equal(noAck(await backup.apply(erase)),'verified_fixture_receipt');assert.equal(nativeWrites,2);
 gate();assert.equal(noAck(await oldRead),'pending_confirmation');assert.equal(nativeWrites,2);
 retained=backup.observeFloor();assert.equal(retained.sequence,4);
 const deleted=native.prepare('SELECT envelope FROM ytmr_companion_backup_v1').get().envelope;
 assert.match(deleted,/"state":"deleted"/);assert.match(deleted,/"encryptedEnvelope":null/);assert.ok(!deleted.includes(envelope));
 // A restored old native copy cannot use the retained newer receipt floor.
 native.close();const goodDeleted=join(root,'native-deleted.sqlite');copyFileSync(nativePath,goodDeleted);copyFileSync(oldNative,nativePath);
 native=new DatabaseSync(nativePath);backup=fixture();
 assert.equal(noAck(await backup.apply(recreate)),'pending_confirmation');
 assert.equal(noAck(await backup.apply(first)),'pending_confirmation');assert.equal(nativeWrites,2);
 assert.equal(backup.observeFloor().sequence,4);
 native.close();copyFileSync(goodDeleted,nativePath);native=new DatabaseSync(nativePath);
 // Simulate native commit succeeding, but all subsequent reads/ACKs lost.
 // Receipt store keeps the reserved generation, no application ACK.
 let lost=false;
 const uncertain=fixture({query:async(sql,p)=>{if(lost)throw Error('synthetic process transport unavailable');
  const out=await query(sql,p);if(sql.startsWith('UPDATE ')){lost=true;throw Error('synthetic lost native ACK');}return out;}});
 assert.equal(noAck(await uncertain.apply(recreate)),'pending_confirmation');assert.equal(nativeWrites,3);
 const pendingFloor=uncertain.observeFloor();assert.equal(pendingFloor.sequence,5);
 retained=pendingFloor;native.close();receipts.close();native=new DatabaseSync(nativePath);receipts=new DatabaseSync(receiptPath);backup=fixture();
 // Different operation or changed original ID cannot claim the reservation;
 // exact native readback completes the receipt without another write.
 assert.equal(noAck(await backup.apply(op('other',2,'recreate',3,newEnvelope))),'pending_confirmation');
 assert.equal(noAck(await backup.apply({...recreate,at:'4'})),'conflict');
 assert.equal(noAck(await backup.apply(recreate)),'verified_fixture_receipt');assert.equal(nativeWrites,3);
 retained=backup.observeFloor();assert.equal(retained.sequence,6);
 assert.equal(noAck(await backup.apply(first)),'historical_fixture_receipt');
 assert.equal(noAck(await backup.apply(erase)),'historical_fixture_receipt');
 assert.equal(noAck(await backup.apply({...first,expectedGeneration:'3',at:'4'})),'conflict');assert.equal(nativeWrites,3);
 // No obsolete ciphertext retained by the separate receipt chain.
 const ledger=JSON.stringify(receipts.prepare('SELECT raw FROM backup_floor_receipts ORDER BY sequence').all());
 assert.ok(!ledger.includes(envelope)&&!ledger.includes(newEnvelope));
 assert.doesNotMatch(ledger,/encryptedEnvelope|ytmr-backup-fixture-v2:/);
 // Cold restore of receipt store itself must be checked against a floor
 // retained independently of those restored bytes.
 receipts.close();const goodReceipt=join(root,'receipt-good.sqlite');copyFileSync(receiptPath,goodReceipt);copyFileSync(oldReceipt,receiptPath);
 receipts=new DatabaseSync(receiptPath);assert.throws(()=>fixture());
 receipts.close();copyFileSync(goodReceipt,receiptPath);receipts=new DatabaseSync(receiptPath);backup=fixture();
 assert.throws(()=>fixture({namespace:other}));assert.throws(()=>fixture({scope:other}));assert.throws(()=>fixture({key:Buffer.alloc(32,99)}));
 // Even loss of the whole native table row cannot auto-genesis.
 native.exec('DELETE FROM ytmr_companion_backup_v1');
 assert.equal(noAck(await backup.apply(op('new genesis',0,'put',5))),'pending_confirmation');assert.equal(nativeWrites,3);
 assert.equal(backup.observeFloor().sequence,6);
 // Warm truncation cannot silently reset the floor either.
 receipts.exec('DELETE FROM backup_floor_receipts WHERE sequence>4');
 assert.throws(()=>backup.observeFloor());
 assert.equal(noAck(await backup.apply(op('new genesis',0,'put',5))),'pending_confirmation');
});
test('actual local PostgreSQL CAS plus independent receipt append lost acknowledgement',async t=>{
 const root=mkdtempSync(join(tmpdir(),'backup-floor-pg-')),receiptsPath=join(root,'receipts.sqlite');
 let receipts=new DatabaseSync(receiptsPath),native=new PGlite(),writes=0;
 t.after(async()=>{try{receipts.close();}catch{}await native.close();rmSync(root,{recursive:true,force:true});});
 await native.exec(schema);
 const query=async(sql,p)=>{if(/^(UPDATE|INSERT|DELETE) /i.test(sql))writes++;return(await native.query(sql,p)).rows;};
 let retained=isolatedBackupFloorGenesis(namespace,scope,key);
 const fixture=(opts={})=>createIsolatedBackupFloorFixture({namespace,scope,key,provider:'postgres',query,db:receipts,mode:'isolated-local',expectedFloor:retained,...opts});
 let backup=fixture({initialize:true}),first=op('first-pg',0,'put',10),next=op('delete-pg',1,'delete',11);
 assert.equal(noAck(await backup.apply(first)),'verified_fixture_receipt');retained=backup.observeFloor();assert.equal(writes,1);
 // The second receipt append COMMIT happens, but its acknowledgement is
 // lost. The independent floor can validate only the retained prefix until
 // the authenticated exact successor is observed after process restart.
 let commits=0;
 const uncertain=fixture({db:{prepare:receipts.prepare.bind(receipts),exec(sql){const out=receipts.exec(sql);if(sql==='COMMIT'&&++commits===2)throw Error('synthetic lost receipt commit ACK');return out;}}});
 assert.equal(noAck(await uncertain.apply(next)),'pending_confirmation');assert.equal(writes,2);
 receipts.close();receipts=new DatabaseSync(receiptsPath);backup=fixture();
 assert.equal(noAck(await backup.apply(next)),'historical_fixture_receipt');assert.equal(writes,2);
 retained=backup.observeFloor();assert.equal(retained.sequence,4);
 assert.equal(noAck(await backup.apply({...next,expectedGeneration:'2',at:'12'})),'conflict');
 assert.equal(noAck(await backup.apply(op('unauthorized recreate',2,'put',12,newEnvelope))),'conflict');
 assert.equal(noAck(await backup.apply(op('explicit recreate',2,'recreate',12,newEnvelope))),'verified_fixture_receipt');
 assert.equal(writes,3);
});
