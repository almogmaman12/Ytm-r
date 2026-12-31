'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {DatabaseSync}=require('node:sqlite');
const {migration,schemas,statements}=require('./cloud-portable');
const atomic=require('./cloud-atomic');
const {GUARD,TICKET,fenceMigration,guardedBatch,createFencedOperations}=require('./cloud-sqlite-fence');
const scope='a'.repeat(64),other='b'.repeat(64),epoch='9007199254740993';
const op=(sql,...params)=>({sql,params});
const denied={code:'PORTABLE_WRITE_UNCONFIRMED'};
function fixture(t,provider){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const {sql} of [...migration(),...fenceMigration()])db.exec(sql);
  let calls=0,lose=false;
  function execute(commands){
    db.exec('BEGIN IMMEDIATE');
    try{
      const results=commands.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params)}));
      db.exec('COMMIT');
      return results;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  const binding={withSession(mode){
    assert.equal(mode,'first-primary');
    return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},
      async batch(commands){calls++;const rows=execute(commands);if(lose){lose=false;throw Error('lost ack');}return rows;}};
  }};
  function passed(condition,results,errors){
    if(!condition)return true;
    return condition.type==='not'?!passed(condition.cond,results,errors):!!results[condition.step]&&!errors[condition.step];
  }
  const hrana=async({steps})=>{
    calls++;const step_results=[],step_errors=[];
    for(const {condition,stmt} of steps){
      if(!passed(condition,step_results,step_errors)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const args=(stmt.args||[]).map(v=>v.type==='integer'?BigInt(v.value):v.type==='null'?null:v.value);
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...args).map(row=>cols.map(({name})=>{
          const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};
        }));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    if(lose){lose=false;throw Error('lost ack');}
    return {step_results,step_errors};
  };
  const run=provider==='Cloudflare D1'?atomic.d1(binding):atomic.turso(hrana);
  const guard=()=>db.prepare('SELECT CAST(epoch AS TEXT) AS epoch,phase,CAST(revision AS TEXT) AS revision,digest FROM '+GUARD).get();
  const tickets=()=>db.prepare('SELECT COUNT(*) AS n FROM '+TICKET).get().n;
  const count=()=>db.prepare('SELECT COUNT(*) AS n FROM ytmr_ops_prefs_v1').get().n;
  const api=e=>createFencedOperations({provider,epoch:e,runAtomic:run});
  const batch=e=>guardedBatch({epoch:e,runAtomic:run});
  // Explicit test-only trusted fixture. No production activation API exists.
  const setGuard=(phase,e)=>db.prepare('UPDATE '+GUARD+' SET phase=?,epoch=CAST(? AS INTEGER)').run(phase,e);
  return {db,run,calls:()=>calls,lose:()=>lose=true,guard,tickets,count,setGuard,api,batch};
}
for(const provider of ['Cloudflare D1','Turso']){
  test(provider+' isolated local guard denies standby, frozen, missing and stale epochs',async t=>{
    const f=fixture(t,provider),a=f.api(epoch);
    assert.equal(f.guard().phase,'standby');
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='trigger'").get().n,Object.keys(schemas).length*3);
    await assert.rejects(a.savePreferences({scope,data:'{}'}),denied);
    assert.equal(f.count(),0);assert.equal(f.tickets(),0);
    f.setGuard('active',epoch);
    await a.savePreferences({scope,data:'{"wide":9223372036854775807}'});
    assert.equal(f.guard().epoch,epoch);assert.equal(f.guard().revision,'1');assert.equal(f.tickets(),0);
    assert.deepEqual((await a.loadPreferences()).map(row=>({...row})),[{scope,data:'{"wide":9223372036854775807}'}]);
    assert.equal(f.guard().revision,'2');
    // Direct application SQL cannot bypass the transaction ticket.
    assert.throws(()=>f.db.prepare('DELETE FROM ytmr_ops_prefs_v1').run(),/portable writer fenced/);
    assert.throws(()=>f.db.prepare("UPDATE ytmr_ops_prefs_v1 SET data='{}'").run(),/portable writer fenced/);
    assert.throws(()=>f.db.prepare("INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (?,'{}')").run(other),/portable writer fenced/);
    f.setGuard('frozen',epoch);
    await assert.rejects(a.savePreferences({scope,data:'{"forbidden":true}'}),denied);
    const next='9007199254740994';
    f.setGuard('active',next);
    await assert.rejects(a.savePreferences({scope,data:'{"forbidden":true}'}),denied);
    await f.api(next).savePreferences({scope:other,data:'{}'});
    assert.equal(f.count(),2);assert.equal(f.guard().epoch,next);assert.equal(f.guard().revision,'3');
    f.db.exec('DELETE FROM '+GUARD);
    await assert.rejects(f.api(next).savePreferences({scope,data:'{}'}),denied);
    assert.equal(f.guard(),undefined);assert.equal(f.tickets(),0);assert.equal(f.count(),2);
  });
  test(provider+' atomic fences roll back partial batches and never auto-replay ambiguous commits',async t=>{
    const f=fixture(t,provider);
    f.setGuard('active',epoch);
    const batch=f.batch(epoch);
    const upsert=statements('d1','ytmr_ops_prefs_v1').upsert({scope,data:'{}'});
    await assert.rejects(batch([upsert,op('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (?1,NULL)',other)]),denied);
    assert.equal(f.count(),0);assert.equal(f.tickets(),0);assert.equal(f.guard().revision,'0');
    const before=f.calls();f.lose();
    await assert.rejects(batch([upsert]),denied);
    assert.equal(f.calls(),before+1,'lost ack never retried');
    assert.equal(f.count(),1);assert.equal(f.tickets(),0);assert.equal(f.guard().revision,'1');
    // An orphaned ticket is invalid operating state. Do not reuse or clear it.
    f.db.prepare('INSERT INTO '+TICKET+' VALUES (1,CAST(? AS INTEGER),?)').run(epoch,'f'.repeat(64));
    const revision=f.guard().revision;
    await assert.rejects(batch([statements('d1','ytmr_ops_prefs_v1').upsert({scope:other,data:'{}'})]),denied);
    assert.equal(f.count(),1);assert.equal(f.tickets(),1);assert.equal(f.guard().revision,revision);
  });
}
test('revision counter overflow cannot commit a partial write',async t=>{
  const f=fixture(t,'Turso');
  f.setGuard('active',epoch);
  f.db.exec('UPDATE '+GUARD+' SET revision=9223372036854775807');
  await assert.rejects(f.api(epoch).savePreferences({scope,data:'{}'}),denied);
  assert.equal(f.count(),0);assert.equal(f.guard().revision,'9223372036854775807');assert.equal(f.tickets(),0);
});
test('invalid contexts, direct guard mutations and DDL never reach transport',async()=>{
  let calls=0;const runAtomic=async()=>{calls++;return [];};
  for(const invalid of [1,'0','01','-1','9223372036854775808','foo'])assert.throws(()=>guardedBatch({epoch:invalid,runAtomic}),/Invalid/);
  assert.throws(()=>createFencedOperations({provider:'Neon',epoch,runAtomic}),/SQLite/);
  const batch=guardedBatch({epoch,runAtomic});
  for(const invalid of [
    op('UPDATE '+GUARD+' SET phase=\'active\''),
    op('DELETE FROM '+TICKET),
    op('UPDATE portable_election_fixture_receipt SET transfer_id=?1','f'.repeat(64)),
    op('DELETE FROM main."PORTABLE_ELECTION_FIXTURE_RECEIPT"'),
    op("WITH bad AS (SELECT 1) UPDATE portable_election_fixture_receipt SET from_provider='Turso'"),
    op('DELETE FROM ytmr_shadow_checkpoint'),
    op('UPDATE ytmr_writer_v1 SET body=?1','{}'),
    op('UPDATE sqlite_schema SET name=?1','untrusted'),
    op('DROP TABLE ytmr_ops_prefs_v1'),
    op('SELECT 1; SELECT 2'),
    op('PRAGMA writable_schema=1')
  ])await assert.rejects(batch([invalid]),/Invalid fenced/);
  assert.equal(calls,0);
});
test('incomplete provider outcome is rejected without retries',async()=>{
  let calls=0;
  const batch=guardedBatch({epoch,runAtomic:async()=>{calls++;return [[]];}});
  await assert.rejects(batch([op('SELECT 1')]),denied);assert.equal(calls,1);
});

test('even an active guarded writer cannot mutate the activation receipt through a general SQL batch',async t=>{
  for(const provider of ['Cloudflare D1','Turso']){
    const f=fixture(t,provider);f.setGuard('active',epoch);
    const receipt=require('./cloud-portable-election');
    for(const {sql} of receipt.receiptMigration())f.db.exec(sql);
    f.db.prepare(`INSERT INTO ${receipt.RECEIPT} VALUES (1,CAST(?1 AS INTEGER),?2,'Neon',?3,0)`).run(epoch,'a'.repeat(64),'b'.repeat(64));
    const before=f.db.prepare(`SELECT transfer_id,from_provider FROM ${receipt.RECEIPT}`).get();
    const calls=f.calls();
    await assert.rejects(f.batch(epoch)([op(`UPDATE ${receipt.RECEIPT} SET transfer_id=?1`,'c'.repeat(64))]),/Invalid fenced/);
    assert.equal(f.calls(),calls);assert.deepEqual(f.db.prepare(`SELECT transfer_id,from_provider FROM ${receipt.RECEIPT}`).get(),before);
    assert.equal(f.guard().revision,'0');assert.equal(f.tickets(),0);
    await f.api(epoch).savePreferences({scope,data:'{}'});
    assert.equal(f.count(),1);assert.equal(f.guard().revision,'1');
  }
});


test('exact native base revision is checked inside the SQLite ticket transaction',async t=>{
  for(const provider of ['Cloudflare D1','Turso']){
    const f=fixture(t,provider);f.setGuard('active',epoch);
    const change=statements('d1','ytmr_ops_prefs_v1').upsert({scope,data:'{"readAt":1}'});
    const receipt=op('INSERT INTO ytmr_private_config_v1(name,data) VALUES (?1,?2)','synthetic-receipt','{}');
    const guarded=guardedBatch({epoch,expectedRevision:'0',runAtomic:f.run});
    await guarded([change,receipt]);assert.equal(f.guard().revision,'1');
    await assert.rejects(guarded([statements('d1','ytmr_ops_prefs_v1').upsert({scope,data:'{"readAt":2}'})]),denied);
    assert.equal(f.guard().revision,'1');assert.equal(f.tickets(),0);
    assert.equal(f.db.prepare('SELECT data FROM ytmr_ops_prefs_v1').get().data,'{"readAt":1}');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM ytmr_private_config_v1').get().n,1);
    for(const invalid of [0,'01','-1','9223372036854775807'])assert.throws(()=>guardedBatch({epoch,expectedRevision:invalid,runAtomic:f.run}),/Invalid isolated/);
  }
});
