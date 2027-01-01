import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import portable from './cloud-portable.js';
import fencing from './cloud-sqlite-fence.js';
import registry from './cloud-operations.js';
import atomic from './cloud-atomic.js';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
const {schemas,schemaVersion,migration,statements}=portable;
const {GUARD,TICKET}=fencing;
const {operations}=registry;
const ID='ytmr_v3_fixture_identity',RECEIPT='ytmr_v3_fixture_receipt';
const claim=s=>({namespace:s.namespace,migrationId:s.legacy?.migrationId,epoch:s.epoch,transferId:s.transfer?.id,target:s.owner,priorEpoch:s.transfer?.priorEpoch,checkpoint:s.transfer?.checkpoint});
import {test} from 'node:test';
import assert from 'node:assert/strict';
const ns='a'.repeat(64),scope='b'.repeat(64),migrationId='c'.repeat(64),transferId='d'.repeat(64),prior='9007199254740993',epoch='9007199254740994';
function native(t,provider,authority){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const dialect=provider==='Turso'?'turso':'d1';
  const ddl=sqliteV3FixtureSchema(dialect);
  // Seed real application schema before mutation trigger installation.
  for(const x of migration(schemaVersion,dialect))db.exec(x.sql);
  db.prepare('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES(?,?)').run(scope,'{"old":true}');
  for(const x of ddl.slice(migration(schemaVersion,dialect).length))db.exec(x.sql);
  db.prepare('INSERT INTO '+ID+' VALUES(1,?,?)').run(ns,provider);
  db.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10').run(prior);
  let loss=false,lossWhen=null,hook=null,hookWhen=null,count=0;
  const emulate=async batch=>{
    count++;if(hook){const fn=hook;hook=null;await fn(batch);}if(hookWhen?.match(batch)){const fn=hookWhen.run;hookWhen=null;await fn(batch);}
    db.exec('BEGIN IMMEDIATE');let rows;
    try{rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
    if(loss||lossWhen?.(batch)){loss=false;lossWhen=null;throw Error('Synthetic lost batch ACK');}return rows;
  };
  const binding={withSession(kind){assert.equal(kind,'first-primary');return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(batch){return (await emulate(batch)).map(results=>({success:true,results}));}};}};
  async function hrana(payload){
    count++;if(hook){const fn=hook;hook=null;await fn(payload);}const stmts=payload.steps.map(x=>x.stmt);if(hookWhen?.match(stmts)){const fn=hookWhen.run;hookWhen=null;await fn(stmts);}
    const step_results=[],step_errors=[];
    const ok=c=>!c||c.type==='not'?!c||!ok(c.cond):!!step_results[c.step]&&!step_errors[c.step];
    for(const {condition,stmt} of payload.steps){
      if(!ok(condition)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);
        const args=(stmt.args||[]).map(a=>a.type==='integer'?BigInt(a.value):a.type==='null'?null:a.value);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(row=>cols.map(({name})=>{const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};}));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    if(loss||lossWhen?.(payload.steps.map(x=>x.stmt))){loss=false;lossWhen=null;throw Error('Synthetic lost batch ACK');}return {step_results,step_errors};
  }
  const runAtomic=provider==='Turso'?atomic.turso(hrana):atomic.d1(binding);
  const make=()=>sqliteV3Fixture({namespace:ns,provider,runAtomic,readAuthority:authority});
  return {db,make,adapter:make(),lose:()=>loss=true,loseWhen:fn=>lossWhen=fn,hookWhen:(match,run)=>hookWhen={match,run},hook:fn=>hook=fn,count:()=>count};
}
function state(c,phase){return {version:3,namespace:ns,legacy:{migrationId},phase,epoch:c.epoch,owner:c.target,transfer:{id:c.transferId,priorEpoch:c.priorEpoch,checkpoint:c.checkpoint}};}
async function ready(t,provider){
  let witness=null;
  const f=native(t,provider,async()=>witness),captured=await f.adapter.captureFixtureCheckpoint();
  f.db.prepare('UPDATE '+GUARD+' SET digest=?').run(captured.p.digest);
  const c={namespace:ns,migrationId,epoch,transferId,target:provider,priorEpoch:prior,checkpoint:captured.p};
  witness=state(c,'pending');return {...f,c,phase:p=>witness=state(c,p),set:v=>witness=v};
}
for(const provider of ['Cloudflare D1','Turso']){
  test(provider+' real SQLite v3 receipt, canonical 18-table seal, fresh scope, frozen writer rejection',async t=>{
    const f=await ready(t,provider),a=f.adapter;
    assert.equal(a.productionEligible,false);assert.equal(f.c.checkpoint.tables,18);
    assert.equal(await a.verifySeal(prior,f.c.checkpoint),true);
    assert.equal(await a.activate(f.c),true);assert.equal(await a.activate(f.c),true);
    f.phase('active');assert.equal(await a.verifyActiveSchema(f.c),true);
    assert.equal((await a.inspect()).revision,'10');
    // Real named configuration operations; verify read-only and mutation.
    const methods=operations(provider,()=>{throw Error()});
    assert.ok(methods.loadLayout&&methods.saveLayout);
    const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
    await a.invoke(f.c,'saveLayout',[scope,layout,'1700000000000',false]);
    assert.equal((await a.inspect()).revision,'11');
    assert.equal((await a.invoke(f.c,'loadLayout',[scope])).updated,'1700000000000');
    assert.equal((await a.inspect()).revision,'11');
    await assert.rejects(a.invoke({...f.c,epoch:'999'},'loadLayout',[scope]));
    await assert.rejects(a.invoke(f.c,'arbitrarySQL',[]));
    const restarted=f.make();assert.equal((await restarted.inspect()).receipt.transferId,transferId);
    assert.equal(await restarted.freeze(f.c),true);assert.equal(await restarted.freeze(f.c),true);
    await assert.rejects(restarted.invoke(f.c,'saveLayout',[scope,layout,'1700000000001',false]));
    assert.equal((await restarted.inspect()).revision,'11');
  });
  test(provider+' incompatible claim and unexpected schema fail closed',async t=>{
    const f=await ready(t,provider),a=f.adapter;
    await assert.rejects(a.activate({...f.c,transferId:'e'.repeat(64)}));assert.equal((await a.inspect()).phase,'standby');
    f.db.exec('CREATE TABLE unrelated_fixture(x TEXT)');
    await assert.rejects(a.activate(f.c),/schema/);assert.equal((await a.inspect()).phase,'standby');
  });
  test(provider+' stale or revoked authority rejects writes without changing guard',async t=>{
    const f=await ready(t,provider),a=f.adapter;await a.activate(f.c);f.phase('active');
    f.set(null);await assert.rejects(a.invoke(f.c,'revokeDevice',['1'.repeat(16)]));assert.equal((await a.inspect()).revision,'10');
    f.phase('active');f.db.prepare('UPDATE '+ID+' SET namespace=?').run('e'.repeat(64));
    await assert.rejects(a.invoke(f.c,'revokeDevice',['1'.repeat(16)]));assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,10);
  });
}

import {createCoordinator} from './cloud-witness-coordinator.mjs';
import {pgV3Fixture} from './cloud-pg-v3-fixture.mjs';
test('native SQLite D1 and Turso canonical 18-table digest agrees with embedded PostgreSQL v3',async t=>{
  const pg=await pgV3Fixture({namespace:ns,provider:'Supabase',priorEpoch:prior,revision:'10',seed:{ytmr_ops_prefs_v1:[{scope,data:'{"old":true}'}]},readAuthority:async()=>null});t.after(()=>pg.close());
  const p=await pg.inspect();
  const d=await ready(t,'Cloudflare D1'),r=await ready(t,'Turso');
  assert.equal(d.c.checkpoint.digest,p.digest);assert.equal(r.c.checkpoint.digest,p.digest);
});
for(const provider of ['Cloudflare D1','Turso'])test(provider+' activation lost ACK can only confirm exact receipt; named mutation lost ACK is never replayed',async t=>{
  const f=await ready(t,provider),a=f.adapter;
  f.loseWhen(batch=>batch.some(x=>x.sql.startsWith('INSERT INTO '+RECEIPT)));
  await assert.rejects(a.activate(f.c),/lost batch ACK/);
  assert.equal((await a.inspect()).receipt.transferId,transferId);
  await assert.rejects(a.activate({...f.c,transferId:'e'.repeat(64)}));
  assert.equal(await a.activate(f.c),true);
  f.phase('active');
  f.loseWhen(batch=>batch.some(x=>x.sql.startsWith('INSERT INTO '+TICKET)));
  await assert.rejects(a.invoke(f.c,'revokeDevice',['1'.repeat(16)]),/not confirmed/);
  assert.equal((await a.inspect()).revision,'11');
  const restarted=f.make();assert.equal((await restarted.inspect()).revision,'11');
  await restarted.freeze(f.c);assert.equal((await restarted.inspect()).revision,'11');
});
test('actual native D1 then Turso v3 coordinator transition from retired state without legacy PG callbacks',async t=>{
  let current;
  const d=native(t,'Cloudflare D1',async()=>structuredClone(current)),r=native(t,'Turso',async()=>structuredClone(current));
  const {p}=await d.adapter.captureFixtureCheckpoint();assert.deepEqual((await r.adapter.captureFixtureCheckpoint()).p,p);
  for(const f of [d,r])f.db.prepare('UPDATE '+GUARD+' SET digest=?').run(p.digest);
  const legacyEpoch=String(BigInt(prior)-1n),legacy={migrationId,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Supabase',epoch:legacyEpoch,checkpoint:p};
  const retirement={namespace:ns,migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch,retiredEpoch:prior,checkpoint:p,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:prior,phase:'retired_v2:'+migrationId,checkpointDigest:p.digest,proofDigest:'4'.repeat(64)}]))};
  current={version:3,namespace:ns,index:'1',phase:'retired_read_only',epoch:prior,owner:null,legacy,retirement,checkpoint:p,transfer:null};
  const witnessDb=new DatabaseSync(':memory:');t.after(()=>witnessDb.close());witnessDb.exec('CREATE TABLE a(id INTEGER PRIMARY KEY, raw TEXT NOT NULL)');witnessDb.prepare('INSERT INTO a VALUES(1,?)').run(JSON.stringify(current));
  const witness={namespace:ns,transport:isolatedTransportContract,read:async()=>witnessDb.prepare('SELECT raw FROM a WHERE id=1').get().raw,cas:async(a,b)=>{const changed=witnessDb.prepare('UPDATE a SET raw=? WHERE id=1 AND raw=?').run(b,a).changes===1;if(changed)current=JSON.parse(b);return changed;}};
  const adapters={'Cloudflare D1':d.adapter,Turso:r.adapter},make=()=>createCoordinator({namespace:ns,witness,adapters,verifyRetirement:async()=>{throw Error('Old PG unavailable');},id:()=>current.owner?'6'.repeat(64):'5'.repeat(64)});
  const c=make();assert.equal((await c.begin('Cloudflare D1')).status,'pending');assert.equal((await c.resume()).status,'active');assert.equal((await make().startup()).owner,'Cloudflare D1');
  const old=claim(current);assert.equal(await d.adapter.verifyActiveSchema(old),true);
  await d.adapter.invoke(old,'loadLayout',[scope]);assert.equal((await c.seal()).status,'sealed');
  assert.equal((await c.begin('Turso')).status,'protected','old standby epoch is not silently promoted');
  // Isolated replica preparation only: unchanged canonical data, advance
  // standby epoch in a synthetic fixture, independently verify full seal.
  r.db.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),digest=?').run(current.epoch,current.checkpoint.digest);
  assert.equal(await r.adapter.verifySeal(current.epoch,current.checkpoint),true);
  assert.equal((await c.begin('Turso')).status,'pending');assert.equal((await c.resume()).status,'active');assert.equal((await make().startup()).owner,'Turso');
  await assert.rejects(d.adapter.invoke(old,'revokeDevice',['1'.repeat(16)]));assert.equal((await d.adapter.inspect()).phase,'frozen');
});

for(const provider of ['Cloudflare D1','Turso']){
  test(provider+' receipt change after witness/inspect but before native mutation aborts the whole ticket batch',async t=>{
    const f=await ready(t,provider),a=f.adapter;await a.activate(f.c);f.phase('active');
    const matching=batch=>batch.some(x=>x.sql.startsWith('INSERT INTO '+TICKET));
    const raw=f.db.prepare('SELECT raw FROM '+RECEIPT).get().raw;
    const changed=JSON.stringify({...JSON.parse(raw),transferId:'f'.repeat(64)});
    f.hookWhen(matching,()=>f.db.prepare('UPDATE '+RECEIPT+' SET raw=?').run(changed));
    const before=f.db.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n;
    const device={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
    await assert.rejects(a.invoke(f.c,'insertDevice',[device]),/not confirmed/);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,before);assert.equal((await a.inspect()).revision,'10');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);assert.equal(f.db.prepare('SELECT raw FROM '+RECEIPT).get().raw,changed);
  });
  test(provider+' activation CAS collision after full capture does not publish or create receipt',async t=>{
    const f=await ready(t,provider),a=f.adapter;
    f.hookWhen(batch=>batch.some(x=>x.sql.startsWith('UPDATE '+GUARD+" SET epoch=CAST")),()=>f.db.prepare('UPDATE '+GUARD+' SET revision=revision+1').run());
    await assert.rejects(a.activate(f.c));
    const after=await a.inspect();assert.equal(after.phase,'standby');assert.equal(after.epoch,prior);assert.equal(after.revision,'11');assert.equal(after.receipt,null);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);assert.equal(f.db.prepare('SELECT data FROM ytmr_ops_prefs_v1 WHERE scope=?').get(scope).data,'{"old":true}');
  });
}

for(const provider of ['Cloudflare D1','Turso'])test(provider+' present invalid receipt, impossible digest/revision and view schema fail closed',async t=>{
  const f=await ready(t,provider),a=f.adapter;await a.activate(f.c);f.phase('active');
  const raw=f.db.prepare('SELECT raw FROM '+RECEIPT).get().raw;
  for(const bad of ['null','false',JSON.stringify({...JSON.parse(raw),revision:'11'})]){
    f.db.prepare('UPDATE '+RECEIPT+' SET raw=?').run(bad);
    await assert.rejects(a.inspect(),/Invalid receipt/);
  }
  f.db.prepare('UPDATE '+RECEIPT+' SET raw=?').run(raw);
  f.db.prepare('UPDATE '+GUARD+' SET digest=?').run('a'.repeat(64));await assert.rejects(a.inspect(),/Invalid guard/);
  f.db.prepare('UPDATE '+GUARD+" SET phase='frozen',digest=''").run();await assert.rejects(a.inspect(),/Invalid guard/);
  f.db.prepare('UPDATE '+GUARD+" SET phase='active'").run();
  f.db.prepare('DELETE FROM '+RECEIPT).run();await assert.rejects(a.inspect(),/receipt missing/);
  f.db.prepare('INSERT INTO '+RECEIPT+' VALUES(1,?)').run(raw);
  f.db.exec('CREATE VIEW stray_fixture_view AS SELECT 1 AS n');
  await assert.rejects(a.verifyActiveSchema(f.c),/schema/);
});


for(const provider of ['Cloudflare D1','Turso'])test(provider+' warm native revision pin denies same-epoch rollback even between inspect and mutation batch',async t=>{
 const f=await ready(t,provider),a=f.adapter;await a.activate(f.c);f.phase('active');
 await a.invoke(f.c,'setOpsPreferences',[scope,'{"once":true}']);assert.equal((await a.inspect()).revision,'11');
 // Actual transport commits a second native mutation, loses reply; explicitly
 // read back current confirmed revision before any subsequent rollback.
 f.loseWhen(batch=>batch.some(x=>x.sql.includes('ytmr_ops_prefs_v1')&&/^INSERT/i.test(x.sql)));
 await assert.rejects(a.invoke(f.c,'setOpsPreferences',[scope,'{"twice":true}']),/Portable writer batch not confirmed/);
 assert.equal((await a.inspect()).revision,'12');
 // Roll back the local guard just before a new same-batch native assertion,
 // retaining exact active epoch and activation receipt. No new write allowed.
 const before=f.db.prepare('SELECT data FROM ytmr_ops_prefs_v1 WHERE scope=?').get(scope).data;
 f.hookWhen(batch=>batch.some(x=>x.sql.includes('invalid fixture guard')&&x.sql.includes('revision>=CAST')),()=>f.db.prepare('UPDATE '+GUARD+' SET revision=11').run());
 await assert.rejects(a.invoke(f.c,'setOpsPreferences',[scope,'{"stale":true}']));
 assert.equal(f.db.prepare('SELECT data FROM ytmr_ops_prefs_v1 WHERE scope=?').get(scope).data,before);
 assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,11);
 await assert.rejects(a.inspect(),/revision rollback/);await assert.rejects(a.freeze(f.c),/revision rollback/);
 // Reconstructed adapter has no independently retained latest floor; this
 // intentionally does NOT establish cold safety, and no mutation is invoked.
 const fresh=f.make();assert.equal((await fresh.inspect()).revision,'11');assert.equal(fresh.productionEligible,false);
});

for(const provider of ['Cloudflare D1','Turso'])test(provider+' retained exact inventory detects same-revision tamper with warm or cold adapter',async t=>{const f=await ready(t,provider),a=f.adapter;await a.activate(f.c);f.phase('active');const pinned=structuredClone(f.c.checkpoint);assert.equal(await a.verifyActiveDataFloor(f.c,pinned),true);const alternate=f.make();await alternate.invoke(f.c,'savePreferences',[{scope,data:'{"tampered":true}'}]);assert.equal((await alternate.inspect()).revision,'11');f.db.prepare('UPDATE '+GUARD+' SET revision=10').run();for(const observer of [a,f.make()]){assert.equal((await observer.inspect()).revision,'10');assert.equal(await observer.verifyActiveSchema(f.c),true);assert.equal(await observer.verifyActiveDataFloor(f.c,pinned),false);assert.equal(await observer.verifyActiveDataFloor(f.c,{...pinned,digest:'bad'}),false);assert.equal(observer.productionEligible,false);}});

for(const provider of ['Cloudflare D1','Turso'])test(provider+' bounded exact pinned row uses one atomic batch and denies equivalent-revision tamper warm/cold',async t=>{
 const f=await ready(t,provider),a=f.adapter;await a.activate(f.c);f.phase('active');
 const row=portable.canonicalRow('ytmr_ops_prefs_v1',{scope,data:'{"old":true}'}),pin={namespace:ns,provider,migrationId,transferId,epoch,checkpointDigest:f.c.checkpoint.digest,revision:'10',scope,rowDigest:createHash('sha256').update(JSON.stringify(row)).digest('hex')};
 const before=f.count(),verified=await a.readPinnedPreferencesFixture(f.c,pin);assert.equal(f.count()-before,1);assert.deepEqual(verified.row,row);assert.equal(verified.status,'verified_fixture_row');assert.equal(verified.applicationAck,false);assert.equal(verified.authorityGranted,false);assert.equal(verified.productionEligible,false);
 await assert.rejects(a.readPinnedPreferencesFixture(f.c,{...pin,rowDigest:'0'.repeat(64)}),/Pinned row unconfirmed/);await assert.rejects(a.readPinnedPreferencesFixture(f.c,{...pin,scope:'foreign'}),/Pinned row unconfirmed/);
 const n=f.count();await assert.rejects(a.readPinnedPreferencesFixture(f.c,{...pin,transferId:'0'.repeat(64)}),/Pinned row unconfirmed/);assert.equal(f.count(),n);
 const alternate=f.make();await alternate.invoke(f.c,'savePreferences',[{scope,data:'{"tampered":true}'}]);assert.equal((await alternate.inspect()).revision,'11');
 const stale=f.make();await assert.rejects(stale.readPinnedPreferencesFixture(f.c,pin),/Pinned row unconfirmed/);
 f.db.prepare('UPDATE '+GUARD+' SET revision=10').run();for(const observer of [a,f.make()]){assert.equal((await observer.inspect()).revision,'10');await assert.rejects(observer.readPinnedPreferencesFixture(f.c,pin),/Pinned row unconfirmed/);}
 f.set(null);await assert.rejects(f.make().readPinnedPreferencesFixture(f.c,pin),/Authority unavailable/);
});
