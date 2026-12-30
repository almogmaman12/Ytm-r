// Isolated native receipt + authenticated canonical checkpoint/effect test.
// Only the existing bounded layout receipt operation is invoked. The exact
// effect is captured with the native synthetic writer transaction, then
// recovered as part of a complete non-electable shadow snapshot; never
// re-execute a user's mutation on another owner or expose generic replay.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import portable from './cloud-portable.js';
import receipts from './cloud-receipts.js';
import layouts from './phone-layout.js';
import checkpoint from './cloud-checkpoints.js';
import recovery from './cloud-portable-recovery.js';
import manager from './cloud-manager.js';
const {canonicalRow,statements,migration,schemaVersion}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),version='9007199254740993';
const operationId='12345678-1234-4234-8234-123456789abc';
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const intent={operationId,scope,owner,expectedVersion:version,layout:layouts.cleanLayout(input)};
const digest=sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(intent));
const receiptName='layout-receipt:'+operationId;
const readLayout=statements('postgres',layoutTable).read({room:scope});
const readReceipt=statements('postgres',receiptTable).read({name:receiptName});
test('actual guarded native layout receipt produces exact encrypted recoverable canonical effect; no cross-owner replay',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 const endpoint=postgres.endpoint('Neon',{async connect(){return{release(){},async query(sql,p){const text=typeof sql==='string'?sql:sql.text;if(text.startsWith('BEGIN;'))return pg.exec(text);return typeof sql==='string'?pg.query(sql,p):pg.query(sql.text,sql.values);}};}},()=>{});
 await endpoint.init();await endpoint.transaction(async q=>{
  for(const op of recovery.postgresRecoveryMigration())await q(op.sql);
  await q("INSERT INTO ytmr_phone_layout_v1(room,layout,updated) VALUES($1,'{}',$2)",[scope,version]);
  await postgres.install(q,await postgres.schemaOf(q));
 });
 // Trusted synthetic fixture authority, not a real owner authorization.
 let sourceOnline=true,sourceCalls=0,authorityPhase='active',beforeAfter=null,failReceipt=false;
 const source=fn=>{sourceCalls++;if(!sourceOnline)throw Error('Source offline');return endpoint.transaction(fn);};
 async function exactState(q){
  const guard=await postgres.guard(q),[row]=await q(readLayout.sql,readLayout.params),[receipt]=await q(readReceipt.sql,readReceipt.params);
  return {revision:guard.revision,layout:canonicalRow(layoutTable,row),receipt:receipt?canonicalRow(receiptTable,receipt):null};
 }
 const adapter=receipts.layoutReceipts({
  read:(sql,p)=>source(async q=>{const g=await postgres.guard(q);if(g.epoch!==1||g.phase!==authorityPhase)throw Error('Fixture authority mismatch');return q(sql,p);}),
  authorizeLocked:async(q,p)=>{const g=await postgres.guard(q);return authorityPhase==='active'&&g.phase==='active'&&g.epoch===1&&p.scope===scope&&p.owner===owner;},
  fenced:async fn=>{
   const outcome=await source(async q=>{
    const g=await postgres.guard(q);if(authorityPhase!=='active'||g.phase!=='active'||g.epoch!==1)throw Error('Fixture writer unavailable');
    await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    const before=await exactState(q);
    const result=await fn((sql,p)=>{if(failReceipt&&sql.startsWith('INSERT INTO ytmr_private_config'))throw Error('Synthetic receipt failure');return q(sql,p);});
    const after=await exactState(q);
    return {before,after,result};
   });
   // This is after confirmed native transaction return, not an atomic
   // independent durable journal append. A crash here remains a blocker.
   beforeAfter=outcome;
   return outcome.result;
  }
 });
 const op={...intent,digest,expiresAt:Date.now()+60000};
 failReceipt=true;await assert.rejects(adapter.applyLayoutOnce(op),/receipt failure/);failReceipt=false;
 const initial=await source(exactState);assert.equal(initial.layout.updated,version);assert.equal(initial.receipt,null);assert.equal(beforeAfter,null);
 const result=await adapter.applyLayoutOnce(op);assert.equal(result.status,'applied');assert.equal(result.version,'9007199254740994');
 const effect={namespace,provider:'Neon',epoch:'1',operation:intent,intentDigest:digest,before:beforeAfter.before,after:beforeAfter.after,result:beforeAfter.result};
 assert.deepEqual(effect.before,initial);assert.deepEqual(JSON.parse(effect.after.layout.layout),intent.layout);assert.equal(effect.after.layout.updated,result.version);
 assert.deepEqual(JSON.parse(effect.after.receipt.data),result);
 assert.equal(BigInt(effect.after.revision)-BigInt(effect.before.revision),2n,'layout update and receipt insert both hit native writer fence');
 assert.deepEqual(await adapter.lookupReceipt(op),result);
 assert.deepEqual(await adapter.applyLayoutOnce(op),result);
 assert.deepEqual(beforeAfter.before,beforeAfter.after,'duplicate terminal receipt causes no second application mutation or revision increment');
 await assert.rejects(adapter.applyLayoutOnce({...op,digest:'0'.repeat(64)}),/Receipt binding mismatch/);
 assert.deepEqual(await source(exactState),effect.after);
 // Lock, capture and seal the existing fixture source; no new owner grant.
 const captured=await source(async q=>{
  const g=await postgres.guard(q);assert.equal(g.phase,'active');assert.equal(g.epoch,1);
  const data=await checkpoint.inventory({provider:'postgres',run:async batch=>{const rows=[];for(const item of batch)rows.push(await q(item.sql,item.params));return rows;}});
  const again=await postgres.guard(q);assert.deepEqual(again,g);
  await q("UPDATE ytmr_writer_guard SET phase='frozen',digest=$1 WHERE id=1",[data.digest]);
  return {proof:{ready:true,epoch:'1',cursor:g.revision,digest:data.digest,schema:schemaVersion},data};
 });
 authorityPhase='frozen';
 assert.equal(captured.proof.cursor,effect.after.revision);assert.equal(captured.data.rows.size,18);

 // Also exercise the actual existing canonical gzip archive and recovery
 // reader under the native fixture's frozen local guard. It returns exact
 // bytes; do not parse wide versions through JS Number or use that archive
 // to authorize ownership. The separate canonical effect envelope below
 // retains explicit before/after strings for the synthetic shadow rehearsal.
 const {default:backup}=await import('./cloud-portable-backup.js');
 const {default:archiveRecovery}=await import('./cloud-recovery.js');
 const archiveProof={provider:'Neon',epoch:captured.proof.epoch,revision:captured.proof.cursor,digest:captured.proof.digest,schema:schemaVersion,tables:18};
 const standard=await backup.exportPortableBackup({budget:()=>true,withSealedSource:callback=>source(async q=>{
  const confirm=async p=>{const g=await postgres.guard(q);return JSON.stringify(p)===JSON.stringify(archiveProof)&&authorityPhase==='frozen'&&g.phase==='frozen'&&g.epoch===1&&g.revision===archiveProof.revision&&g.digest===archiveProof.digest;};
  return callback({proof:archiveProof,confirm,run:async batch=>{const rows=[];for(const item of batch)rows.push(await q(item.sql,item.params));return rows;}});
 })});
 const backupCipher=manager.codec('synthetic-layout-standard-archive-fixture-only'),slot='snapshot-0.gz.enc';
 const standardBytes=await archiveRecovery.recover(backupCipher,slot,backupCipher.seal(standard.compressed,slot));
 assert.equal(sha(standardBytes),standard.archiveDigest);
 assert.match(standardBytes.toString(),/"updated":9007199254740994/);
 assert(standardBytes.toString().includes(receiptName));assert(standardBytes.toString().includes(digest));

 // Existing AEAD codec, fixture-only envelope. Not a new production archive
 // format or claimed durable journal. Canonical row values stay lossless
 // strings including wide int64 and embedded JSON across serialization.
 const proofDb=new DatabaseSync(':memory:');t.after(()=>proofDb.close());proofDb.exec('CREATE TABLE proof(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL)');
 proofDb.prepare('INSERT INTO proof VALUES(1,?)').run(JSON.stringify(captured.proof));
 const archiveDb=new DatabaseSync(':memory:');t.after(()=>archiveDb.close());archiveDb.exec('CREATE TABLE archive(id INTEGER PRIMARY KEY CHECK(id=1),cipher TEXT NOT NULL)');
 const crypt=manager.codec('synthetic-layout-effect-fixture-only');
 const context='isolated-layout-effect:'+namespace+':1:'+operationId+':'+digest;
 const serialized=JSON.stringify({effect,proof:captured.proof,data:{...captured.data,rows:[...captured.data.rows].map(([name,rows])=>[name,[...rows]])}});
 assert(Buffer.byteLength(serialized)<1024*1024);
 const cipher=crypt.seal(serialized,context);archiveDb.prepare('INSERT INTO archive VALUES(1,?)').run(cipher);
 assert(!cipher.includes(scope));assert.throws(()=>crypt.open(cipher,context+':wrong'));
 function load(){
  const row=archiveDb.prepare('SELECT cipher FROM archive WHERE id=1').get();
  if(!row)throw Error('Missing independent fixture effect archive');
  const plain=JSON.parse(crypt.open(row.cipher,context).toString());
  const e=plain.effect;
  // This exact synthetic operation/result and checkpoint are verified;
  // no arbitrary operation or effect is accepted as a replay command.
  assert.deepEqual(e,effect);assert.equal(e.intentDigest,digest);
  assert.equal(e.before.layout.updated,intent.expectedVersion);
  assert.equal(e.after.layout.updated,e.result.version);
  assert.deepEqual(JSON.parse(e.after.receipt.data),e.result);
  plain.data.rows=new Map(plain.data.rows.map(([name,rows])=>[name,new Map(rows)]));
  assert.deepEqual(plain.data.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,e.after.layout);
  assert.deepEqual(plain.data.rows.get(receiptTable).get(JSON.stringify({name:receiptName})).value,e.after.receipt);
  return {proof:plain.proof,data:plain.data};
 }
 const targetDb=new DatabaseSync(':memory:');t.after(()=>targetDb.close());
 for(const item of [...migration(schemaVersion,'turso'),...checkpoint.provision()])targetDb.exec(item.sql);
 const seed=statements('turso',layoutTable).upsert(effect.before.layout);targetDb.prepare(seed.sql).run(...seed.params);
 const runAtomic=async batch=>{targetDb.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>targetDb.prepare(sql).all(...params));targetDb.exec('COMMIT');return rows;}catch(e){targetDb.exec('ROLLBACK');throw e;}};
 const shadow=recovery.createSqliteRecoveryTarget({provider:'turso',runAtomic,authorize:i=>i.provider==='turso'&&i.eligible===false});
 const confirm=async proof=>{
  const row=proofDb.prepare('SELECT body FROM proof WHERE id=1').get();
  const p=row&&JSON.parse(row.body);return !!p&&Object.keys(p).length===Object.keys(proof).length&&Object.keys(p).every(k=>Object.hasOwn(proof,k)&&p[k]===proof[k]);
 };
 const options={capture:async()=>load(),confirm,target:shadow.target,authorizeTarget:i=>i.provider==='turso'&&i.eligible===false,budget:()=>true};
 const before=await checkpoint.inspect(shadow.target);
 sourceOnline=false;const calls=sourceCalls;
 // A native receipt and sealed proof alone do not reconstruct the missing
 // canonical payload once its source is unavailable. Never replay the intent.
 archiveDb.exec('DELETE FROM archive');await assert.rejects(recovery.recoverPortable(options),/Missing independent fixture effect archive/);
 assert.deepEqual(await checkpoint.inspect(shadow.target),before);
 archiveDb.prepare('INSERT INTO archive VALUES(1,?)').run(cipher);
 const corrupt=Buffer.from(cipher,'base64');corrupt[corrupt.length-1]^=1;archiveDb.prepare('UPDATE archive SET cipher=?').run(corrupt.toString('base64'));
 await assert.rejects(recovery.recoverPortable(options));assert.deepEqual(await checkpoint.inspect(shadow.target),before);
 archiveDb.prepare('UPDATE archive SET cipher=?').run(cipher);
 proofDb.exec('DELETE FROM proof');await assert.rejects(recovery.recoverPortable(options),/Seal changed/);
 assert.deepEqual(await checkpoint.inspect(shadow.target),before);
 proofDb.prepare('INSERT INTO proof VALUES(1,?)').run(JSON.stringify(captured.proof));
 const restored=await recovery.recoverPortable(options);
 assert.equal(restored.eligible,false);assert.equal(restored.digest,captured.proof.digest);assert.equal(restored.tables,18);
 const [[actualLayout]]=await shadow.target.run([statements('turso',layoutTable).read({room:scope})]);
 const [[actualReceipt]]=await shadow.target.run([statements('turso',receiptTable).read({name:receiptName})]);
 assert.deepEqual(canonicalRow(layoutTable,actualLayout),effect.after.layout);assert.deepEqual(canonicalRow(receiptTable,actualReceipt),effect.after.receipt);
 assert.equal((await checkpoint.inventory(shadow.target)).digest,captured.proof.digest);
 assert.equal((await recovery.recoverPortable(options)).batches,0);
 assert.equal(sourceCalls,calls);assert.equal(targetDb.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='ytmr_portable_writer_guard_v1'").get().n,0);
});

