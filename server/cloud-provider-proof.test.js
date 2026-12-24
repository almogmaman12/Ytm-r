'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {createTursoProof,DDL,TABLE}=require('./cloud-provider-proof');
const {codec}=require('./cloud-manager');
function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let requests=0;
  const run=async ops=>{
    requests++;db.exec('BEGIN IMMEDIATE');
    try{const result=ops.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return result;}
    catch(e){db.exec('ROLLBACK');throw Error('Turso batch not confirmed');}
  };
  return {db,run,count:()=>requests};
}
test('verified capability proof survives restart without repeating synthetic writes',async t=>{
  const f=fixture(t),now=()=>1000000,config={run:f.run,budget:()=>true,codec:codec('synthetic-proof-key'),scope:'test-db',now};
  const first=await createTursoProof(config).check();
  assert.equal(first.status,'verified');
  assert.equal(first.cleanup,'verified');
  assert.equal(first.eligible,false);
  const count=f.count();
  assert.deepEqual(await createTursoProof(config).check(),first);
  assert.equal(f.count()-count,3,'metadata, orphan check and receipt read only');
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name GLOB 'ytmr_capability_probe_*'").get().n,0);
});
test('running or missing proof never dispatches another probe, even after restart',async t=>{
  const f=fixture(t),config={run:f.run,budget:()=>true,codec:codec('key'),scope:'test-db',now:()=>1000000};
  f.db.exec(DDL+";INSERT INTO "+TABLE+" VALUES(1,'fixture','running','')");
  assert.equal((await createTursoProof(config).check(true)).reason,'previous_probe_unconfirmed');
  f.db.exec('DELETE FROM '+TABLE);
  assert.equal((await createTursoProof(config).check(true)).reason,'proof_missing');
  f.db.exec('CREATE TABLE ytmr_capability_probe_fixture(id INTEGER)');
  assert.equal((await createTursoProof(config).check(true)).reason,'cleanup_unconfirmed');
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name='ytmr_capability_probe_fixture'").get().n,1);
});
test('unknown quota and tampered proof cannot authorize capability success',async t=>{
  const f=fixture(t),config={run:f.run,budget:()=>false,codec:codec('key'),scope:'test-db',now:()=>1000000};
  assert.equal((await createTursoProof(config).check()).status,'deferred');
  assert.equal(f.count(),0);
  f.db.exec(DDL+";INSERT INTO "+TABLE+" VALUES(1,'fixture','verified','not-authenticated')");
  assert.equal((await createTursoProof({...config,budget:()=>true}).check()).reason,'proof_unconfirmed');
});
