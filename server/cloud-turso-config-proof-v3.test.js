'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createHash,createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {TABLE,DDL}=require('./cloud-turso-app-proof');
const {TABLE_V2,DDL_V2}=require('./cloud-turso-app-proof-v2');
const {TABLE_V3,createConfigurationProofV3}=require('./cloud-turso-config-proof-v3');
const scope='a'.repeat(64),now=()=>100000,id='b'.repeat(32),id2='c'.repeat(32),id3='d'.repeat(32);
const key=randomBytes(32);
const codec={seal(x,aad){const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from(aad));const data=Buffer.concat([c.update(x),c.final()]);return Buffer.concat([nonce,c.getAuthTag(),data]).toString('base64');},open(x,aad){const b=Buffer.from(x,'base64'),d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(b.subarray(12,28));return Buffer.concat([d.update(b.subarray(28)),d.final()]);}};
const base={status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0,eligible:false,attempted:true,checkedAt:98000};
const candidateConfiguration={endpointStatus:'available',sizeSyntax:'invalid',sizeWithinTestLimit:'unconfirmed',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'false'};
const result={status:'verified',cleanup:'verified',batches:0,eligible:false,candidateConfiguration:{...candidateConfiguration,sizeSyntax:'bytes',sizeWithinTestLimit:'within',allowAttach:'false'},configurationRepair:{stage:'verified',patchStatus:'available'}};
function fixture(t,changes={},proofResult=result){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(DDL+';'+DDL_V2);
 const p1=codec.seal(JSON.stringify(base),'ytmr-isolated-app-v1:'+scope+':'+id);
 db.prepare('INSERT INTO '+TABLE+' VALUES (1,?,?,?)').run(id,'blocked',p1);
 const b1=createHash('sha256').update(JSON.stringify([id,'blocked',p1])).digest('hex');
 const p2=codec.seal(JSON.stringify({...base,candidateConfiguration,checkedAt:99000,...changes}),'ytmr-isolated-app-v2:'+scope+':'+b1+':'+id2);
 db.prepare('INSERT INTO '+TABLE_V2+' VALUES (1,?,?,?)').run(id2,'blocked',p2);
 let calls=0;
 const run=async batch=>{db.exec('BEGIN');try{const r=batch.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const options={run,scope,codec,budget:()=>true,now,makeLifecycle:claim=>({validate:async()=>{calls++;assert(await claim({operation:'turso-isolated-v3-configuration',attemptId:id3}));if(proofResult===null)throw Error('lost result');return proofResult;}})};
 return {db,options,calls:()=>calls,make:(override={})=>createConfigurationProofV3({...options,...override})};
}
test('immutable V3 claim requires explicit authorization, persists config-only result across restart',async t=>{
 const f=fixture(t);assert.equal((await f.make().check()).reason,'explicit_configuration_v3_opt_in_required');assert.equal(f.calls(),0);
 const a=await f.make({allowConfigurationV3:true}).check();assert.equal(a.status,'verified');assert.equal(a.applicationCertified,false);assert.equal(a.eligible,false);assert.equal(a.kind,'configuration_only');
 assert.deepEqual(await f.make({allowConfigurationV3:true}).check(),a);assert.deepEqual(await f.make().stored(),a);assert.equal(f.calls(),1);
 assert.equal(f.db.prepare('SELECT count(*) FROM '+TABLE_V3).get()['count(*)'],1);
});
test('prior V2 must be exact authenticated zero-batch config blocker with verified cleanup',async t=>{
 for(const changes of [{batches:1},{cleanup:'unconfirmed'},{reason:'other'},{eligible:true},{attempted:false},{checkedAt:97000},{candidateConfiguration:{...candidateConfiguration,allowAttach:'true'}}]){
  const f=fixture(t,changes);assert.equal((await f.make({allowConfigurationV3:true}).check()).reason,'v2_configuration_retry_not_qualified');assert.equal(f.calls(),0);
 }
});
test('post-claim loss remains running and cannot be retried or reset',async t=>{
 const f=fixture(t,{},null);assert.equal((await f.make({allowConfigurationV3:true}).check()).reason,'proof_unconfirmed');assert.equal((await f.make({allowConfigurationV3:true}).check()).reason,'previous_probe_unconfirmed');assert.equal(f.calls(),1);
});
test('unsafe patch readback never upgrades stored qualification',async t=>{
 const f=fixture(t,{}, {...result,candidateConfiguration:{...result.candidateConfiguration,allowAttach:'absent'}});
 const r=await f.make({allowConfigurationV3:true}).check();assert.equal(r.status,'blocked');assert.equal(r.reason,'configuration_proof_unconfirmed');assert.equal(r.applicationCertified,false);
});
test('prior-row tampering blocks stored result and further attempts',async t=>{
 const f=fixture(t);await f.make({allowConfigurationV3:true}).check();f.db.exec("UPDATE "+TABLE_V2+" SET payload='tampered'");
 assert.equal((await f.make().stored()).reason,'v2_configuration_retry_not_qualified');assert.equal(f.calls(),1);
});

test('actual configuration admin restricts writes to durable V3 marker, preserves prior receipts and uses stored mode read-only',async t=>{
 const {createTursoConfigV3Admin}=require('./cloud-turso-config-v3-admin');
 const f=fixture(t),clock=()=>1700000000000;
 let used=0,metadataCalls=0,atomicCalls=0,logs=[];
 const store={configured:true,info:()=>({limit:100,used,blockedUntil:0}),run:async fn=>{used++;return fn();}};
 const metadata=async()=>{metadataCalls++;return {readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:clock()};};
 const opts={clock,now:clock,store,metadata,crypt:codec,makeAtomic:()=>async b=>{atomicCalls++;return f.options.run(b);},makeLifecycle:(env,options)=>f.options.makeLifecycle(options.claimAttempt),log:(...args)=>logs.push(args)};
 const env={TURSO_DATABASE_URL:'fixture',CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_CONFIG_V3_AUTHORIZED_UNTIL:String(clock()+60000)};
 // Fixture encrypted binding uses the configured proof-store scope hash.
 env.TURSO_DATABASE_URL='fixture';const rhs=createHash('sha256').update(env.TURSO_DATABASE_URL).digest('hex');
 // Re-encrypt synthetic prior records only for the exact test scope.
 const p1=codec.seal(JSON.stringify(base),'ytmr-isolated-app-v1:'+rhs+':'+id);
 f.db.prepare('UPDATE '+TABLE+' SET payload=?').run(p1);
 const b1=createHash('sha256').update(JSON.stringify([id,'blocked',p1])).digest('hex');
 const p2=codec.seal(JSON.stringify({...base,candidateConfiguration,checkedAt:99000}),'ytmr-isolated-app-v2:'+rhs+':'+b1+':'+id2);
 f.db.prepare('UPDATE '+TABLE_V2+' SET payload=?').run(p2);
 const fixedPrior=[TABLE,TABLE_V2].map(table=>f.db.prepare('SELECT * FROM '+table).all());
 const instance=createTursoConfigV3Admin({...opts,env});
 assert.equal(instance.active(),false);
 const [r1,r2]=await Promise.all([instance.run(),instance.run()]);
 assert.deepEqual(r1,r2);assert.equal(r1.status,'verified');assert.equal(r1.kind,'configuration_only');assert.equal(r1.applicationCertified,false);assert.equal(r1.eligible,false);assert.equal(f.calls(),1);
 assert.equal(metadataCalls,1);assert.equal(atomicCalls,7);assert.equal(used,7);
 assert.equal((await instance.run()).reason,'already_checked');
 const read=createTursoConfigV3Admin({...opts,env:{TURSO_DATABASE_URL:env.TURSO_DATABASE_URL,CLOUD_TURSO_CONFIG_V3_REPORT:'1'}});
 assert.deepEqual(await read.run(),r1);assert.equal(atomicCalls,10);assert.equal(f.calls(),1);
 assert.deepEqual([TABLE,TABLE_V2].map(table=>f.db.prepare('SELECT * FROM '+table).all()),fixedPrior);
 assert(!JSON.stringify(logs).includes(p1));assert(!JSON.stringify(logs).includes(p2));assert(!JSON.stringify(logs).includes(id3));
});

test('settlement fails atomically when post-claim schema, attached trigger/index, foreign key, running payload, attempt or prior receipt changes',async t=>{
 for(const mode of ['schema','trigger','index','foreign_key','payload','attempt','prior']){
  const f=fixture(t);f.db.exec('CREATE TABLE fixture_side_effect (x INTEGER)');
  const r=await f.make({allowConfigurationV3:true,makeLifecycle:claim=>({validate:async()=>{
    assert(await claim({operation:'turso-isolated-v3-configuration',attemptId:id3}));
    if(mode==='schema')f.db.exec('ALTER TABLE '+TABLE_V3+' ADD COLUMN extra TEXT');
    if(mode==='trigger')f.db.exec('CREATE TRIGGER fixture_side_trigger AFTER UPDATE ON '+TABLE_V3+' BEGIN INSERT INTO fixture_side_effect VALUES (1); END');
    if(mode==='index')f.db.exec('CREATE INDEX fixture_side_index ON '+TABLE_V3+'(payload)');
    if(mode==='foreign_key')f.db.exec('CREATE TABLE fixture_child (id INTEGER REFERENCES '+TABLE_V3+'(id) ON UPDATE CASCADE)');
    if(mode==='payload')f.db.exec("UPDATE "+TABLE_V3+" SET payload='tampered'");
    if(mode==='attempt')f.db.prepare('UPDATE '+TABLE_V3+' SET attempt=?').run('e'.repeat(32));
    if(mode==='prior')f.db.exec("UPDATE "+TABLE_V2+" SET payload='tampered'");
    return result;
  }})}).check();
  assert.equal(r.status,'blocked',mode);assert.equal(r.reason,'proof_unconfirmed',mode);
  assert.equal(f.db.prepare('SELECT state FROM '+TABLE_V3).get().state,'running',mode);
  assert.equal(f.db.prepare('SELECT count(*) as count FROM fixture_side_effect').get().count,0,mode);
  if(mode==='payload')assert.equal(f.db.prepare('SELECT payload FROM '+TABLE_V3).get().payload,'tampered');
 }
});
test('admin allowlist binds final assertion attempt and payload scope; rejects old unguarded update',async t=>{
 const {allowedProofBatch}=require('./cloud-turso-config-proof-v3');
 const f=fixture(t);let captured;
 const result=await f.make({allowConfigurationV3:true,run:async batch=>{
  if(batch.some(x=>x.sql.startsWith('UPDATE '+TABLE_V3))){captured=batch;assert(allowedProofBatch(batch,false));assert(!allowedProofBatch(batch,true));}
  return f.options.run(batch);
 }}).check();
 assert.equal(result.status,'verified');assert(captured);
 const mismatched=structuredClone(captured);mismatched[1].params[2]='e'.repeat(32);assert(!allowedProofBatch(mismatched,false));
 const dropped=structuredClone(captured);dropped[0].sql=dropped[0].sql.replace(" AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','index') AND lower(tbl_name)=lower(?))",'');assert(!allowedProofBatch(dropped,false));
 assert(!allowedProofBatch([captured[1]],false));
});
