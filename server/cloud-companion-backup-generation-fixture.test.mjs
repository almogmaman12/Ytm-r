import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createIsolatedBackupGenerationFixture} from './cloud-companion-backup-generation-fixture.mjs';
import {PGlite} from '@electric-sql/pglite';
import {DatabaseSync} from 'node:sqlite';
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope=sha('fixture scope'),other=sha('other scope'),env=Buffer.alloc(64,1).toString('base64');
const op=(name,g,action,at)=>({scope,operationId:sha(name),expectedGeneration:String(g),action,at:String(at),encryptedEnvelope:action==='delete'?null:env});
for(const provider of ['postgres','sqlite'])test(provider+' isolated tombstone native CAS',async()=>{
 const db=provider==='postgres'?new PGlite():new DatabaseSync(':memory:');
 const query=provider==='postgres'?async(sql,params=[])=> (await db.query(sql,params)).rows:
  async(sql,params=[])=>db.prepare(sql.replace(/\?(\d+)/g,'$$$1')).all(Object.fromEntries(params.map((x,i)=>[String(i+1),x])));
 try{
  const schema='CREATE TABLE ytmr_companion_backup_v1(room TEXT PRIMARY KEY,envelope TEXT NOT NULL,updated BIGINT NOT NULL)';
  if(provider==='postgres')await db.exec(schema);else db.exec(schema);
  const fixture=(q=query,allowGenesis=false)=>createIsolatedBackupGenerationFixture({scope,provider,query:q,mode:'isolated-local',allowGenesis});
  const a=fixture(query,true),first=op('first',0,'put',1);
  assert.equal((await fixture().apply(first)).status,'pending_confirmation');
  const firstResult=await a.apply(first);assert.equal(firstResult.status,'applied_fixture');assert.equal(firstResult.applicationAck,false);
  assert.equal((await a.apply(first)).status,'already_applied_fixture');
  assert.equal((await a.apply({...first,at:'2'})).status,'conflict');
  const deleteOp=op('delete',1,'delete',2),stale=op('stale',1,'put',3);
  let resume,arrived;const gate=new Promise(r=>resume=r),read=new Promise(r=>arrived=r);
  const delayed=fixture(async(sql,p)=>{const rows=await query(sql,p);if(sql.startsWith('SELECT')){arrived();await gate;}return rows;});
  const pending=delayed.apply(stale);await read;
  assert.equal((await a.apply(deleteOp)).status,'applied_fixture');resume();
  assert.equal((await pending).status,'conflict');
  const row=await query('SELECT envelope FROM ytmr_companion_backup_v1');
  assert.match(row[0].envelope,/"state":"deleted"/);assert.match(row[0].envelope,/"encryptedEnvelope":null/);assert.ok(!row[0].envelope.includes(env));
  assert.equal((await fixture().apply(stale)).status,'conflict');
  assert.equal((await fixture().apply(op('auto-recreate',2,'put',4))).status,'conflict');
  const explicit=op('explicit-recreate',2,'recreate',4);
  let inject=true;const uncertain=fixture(async(sql,p)=>{const rows=await query(sql,p);if(inject&&sql.startsWith('UPDATE')){inject=false;throw Error('lost ACK');}return rows;});
  assert.equal((await uncertain.apply(explicit)).status,'pending_confirmation');
  const recovered=await fixture().apply(explicit);assert.equal(recovered.status,'already_applied_fixture');assert.equal(recovered.generation,'3');assert.equal(recovered.authorityGranted,false);
  assert.equal((await fixture().apply(deleteOp)).status,'conflict');
  await assert.rejects(()=>a.apply({...op('foreign',3,'put',5),scope:other}));
  const bad=fixture(async(sql,p)=>sql.startsWith('UPDATE')?[{room:other,envelope:'bad',updated:'5'}]:query(sql,p));
  assert.equal((await bad.apply(op('bad-ack',3,'put',5))).status,'pending_confirmation');
  const current=await query('SELECT envelope FROM ytmr_companion_backup_v1');assert.match(current[0].envelope,/"generation":"3"/);
 }finally{await db.close();}
});
