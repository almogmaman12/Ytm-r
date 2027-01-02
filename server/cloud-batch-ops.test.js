'use strict';
const nativeCoverage=require('./cloud-native-coverage-fixture');
const {trackSuccessful,createOperationTrace,noteFixtureNativeBatch}=require('./cloud-operation-coverage-fixture');
const {localWireAtomic}=require('./cloud-local-named-wire-fixture');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {migration,canonicalJson}=require('./cloud-portable');
const {createBatchOps}=require('./cloud-batch-ops');

let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}
const at='2026-03-02';
const room='a'.repeat(64);
const uid=i=>i.toString(16).padStart(8,'0')+'-e29b-41d4-a716-446655440000';
function session(i,patch={}){
  return {room,id:uid(i),day:at,track:'track',title:'Song',artist:'Artist',site:'ytm',
    video_id:'',duration:200000,started:'100',ended:'225',listened:'125',plays:1,short:0,art:'',...patch};
}
async function postgres(){
  const db=new PGlite();
  const q=async (sql,params)=>(await db.query(sql,params)).rows;
  await require('./system-center').createSystem(q).init();
  await require('./system-ops').createOps(q).init();
  await require('./listening-stats').createListeningStore(q).init();
  return {
    db,close:()=>db.close(), q,
    atomic:(batch,failAt)=>{noteFixtureNativeBatch('local_postgres_transaction');return db.transaction(async tx=>{
      const rows=[];
      for(const [i,{sql,params}] of batch.entries()){
        if(i===failAt) throw Error('synthetic transaction loss');
        rows.push((await tx.query(sql,params)).rows);
      }
      return rows;
    });}
  };
}
function sqlite(wireProvider=null){
  const db=new DatabaseSync(':memory:');
  for(const {sql} of migration()) db.exec(sql);
  return {
    db,close:()=>db.close(),q:(sql,params=[])=>db.prepare(sql).all(...params),
    async atomic(batch,failAt){
      if(wireProvider)return localWireAtomic(wireProvider,db,{failAt:()=>failAt})(batch);
      noteFixtureNativeBatch('local_sqlite_transaction');db.exec('BEGIN');
      try{
        const rows=batch.map(({sql,params},i)=>{
          if(i===failAt) throw Error('synthetic transaction loss');
          return db.prepare(sql).all(...params);
        });
        db.exec('COMMIT');
        return rows;
      }catch(e){
        db.exec('ROLLBACK');
        throw e;
      }
    }
  };
}

async function exerciseBatches(t,providers){
  let expected,pgIndex=0;
  for(const [provider,wire] of providers){
    const backend=provider==='postgres'?await postgres():sqlite(wire?provider:null);
    t.after(()=>backend.close());
    if(nativeCoverage.enabled)backend.atomic=await nativeCoverage.nativeRun(backend.db,provider==='postgres'?['Neon','Supabase'][pgIndex++]:provider==='d1'?'Cloudflare D1':'Turso');
    let failAt;
    const trace=createOperationTrace(provider,'batches',batch=>backend.atomic(batch,failAt),provider==='postgres'?'local_postgres_transaction':!wire?'local_sqlite_transaction':provider==='d1'?'local_mock_d1_primary_batch':'local_mock_turso_hrana_pipeline',{enabled:!wire&&process.env.YTMR_LOCAL_NAMED_COST_TRACE==='1'});
    const tracked=trackSuccessful(createBatchOps(provider,trace.run),'batches',trace),adapter=tracked.api;
    await adapter.startRelay('test',100);
    const request={
      boot:'test',events:[{id:'conn',scope:room,kind:'pc_connected',at:120}],
      totals:[{day:at,calls:'9007199254740993',errors:1,ms:22}],checkpoint:{observed:135,ended:null}
    };
    failAt=1;
    await assert.rejects(adapter.flushSystem(request),nativeCoverage.enabled?/Native provider outcome unconfirmed/:wire?/D1 transaction rolled back|Turso batch not confirmed/:/synthetic transaction loss/);
    assert.equal((await backend.q("SELECT id FROM ytmr_connections_v1 WHERE id='conn'")).length,0);
    failAt=undefined;
    await adapter.flushSystem(request);
    await adapter.flushSystem({...request,checkpoint:{observed:130,ended:150}});
    assert.deepEqual((await backend.q("SELECT CAST(observed_ms AS TEXT) AS observed,CAST(ended_ms AS TEXT) AS ended FROM ytmr_relay_sessions_v1 WHERE id='test'")).map(row=>({...row})),
      [{observed:'135',ended:'150'}]);
    assert.equal((await backend.q("SELECT CAST(calls AS TEXT) AS calls FROM ytmr_usage_v1 WHERE boot='test'"))[0].calls,'9007199254740993');
    await adapter.flushOps({boot:'test',events:[{id:'ops',scope:room,kind:'paired',at:130}],
      points:[{id:'timing',scope:room,role:'phone',ms:12,at:131}],totals:[{day:at,name:'layout',calls:3,errors:0,ms:12}]});
    await adapter.setOpsPreferences(room,'{"enabled": true}');
    assert.equal(canonicalJson(await adapter.getOpsPreferences(room)),canonicalJson('{"enabled": true}'));
    await adapter.pruneSystem(135,'2026-03-03');
    await adapter.pruneOps(130,'2026-03-03');
    assert.equal((await backend.q("SELECT id FROM ytmr_connections_v1 WHERE id='conn'")).length,0);
    assert.equal((await backend.q("SELECT id FROM ytmr_ops_events_v1 WHERE id='ops'")).length,0);
    assert.equal((await backend.q("SELECT id FROM ytmr_ops_latency_v1 WHERE id='timing'")).length,1);
    assert.equal((await backend.q("SELECT name FROM ytmr_ops_metrics_v1 WHERE boot='test'")).length,0);

    await adapter.setListeningSettings(room,'{"enabled": true}');
    assert.equal(canonicalJson(await adapter.getListeningSettings(room)),canonicalJson('{"enabled": true}'));
    await adapter.upsertListening([
      session(1,{listened:'9007199254740993',art:'https://example.invalid/art'}),
      session(2,{video_id:'known',listened:'333',ended:'350',short:1}),
      session(3,{room:'b'.repeat(64),listened:'9000'})
    ]);
    await adapter.upsertListening([session(1,{listened:'123',ended:'120',plays:0})]);
    const stats=await adapter.listeningStats(room,at,at);
    assert.equal(stats.ms,'9007199254741326');
    assert.equal(stats.tracks,'2');
    assert.equal(stats.topArtists[0].video_id,'known');
    assert.equal(stats.topArtists[0].art,'https://example.invalid/art');
    const history=await adapter.exportListening(room,at,at);
    assert.equal(history.rows.length,2);
    assert.equal(history.rows[0].listened,'9007199254740993');
    assert.equal(history.rows[0].art,'https://example.invalid/art');
    assert.equal(history.rows[0].ended,'225');
    assert.deepEqual(await adapter.exportListening(room,at,at,{day:at,id:uid(1)}),
      {rows:[history.rows[1]],next:null});
    if(expected) assert.deepEqual({stats,history},expected,provider);
    else expected={stats,history};
    await adapter.clearListening(room);
    assert.equal((await adapter.listeningStats(room,at,at)).ms,'0');
    assert.equal((await adapter.listeningStats('b'.repeat(64),at,at)).ms,'9000');
    await adapter.setListeningSettings(room,'{"enabled":false,"includeYoutube":false,"allowPaired":false,"retentionDays":30}');
    await adapter.upsertListening([session(1,{day:'2000-01-01'}),session(2,{day:'9999-12-31'})]);
    await adapter.pruneListening();
    assert.deepEqual((await adapter.exportListening(room,'2000-01-01','9999-12-31')).rows.map(row=>row.day),['9999-12-31']);
    tracked.verify();
  }
}
test('portable system, operations and listening batches match across four isolated adapters',{skip:!DatabaseSync},t=>exerciseBatches(t,[['postgres',false],['postgres',false],['d1',false],['turso',false]]));
test('portable system, operations and listening batches also match over local D1/Hrana wire envelopes',{skip:!DatabaseSync},t=>exerciseBatches(t,[['d1',true],['turso',true]]));

test('portable listening export keyset crosses the page boundary without missing rows', {skip:!DatabaseSync},async t=>{
  const backend=sqlite();
  t.after(()=>backend.close());
  const calls=[];
  const adapter=createBatchOps('d1',batch=>{calls.push(batch);return backend.atomic(batch);});
  await adapter.upsertListening(Array.from({length:205},(_,i)=>session(i+1)));
  assert.equal(calls.length,1);
  assert.equal(calls[0][0].params.length,1);
  const first=await adapter.exportListening(room,at,at);
  assert.equal(first.rows.length,200);
  assert.deepEqual(first.next,{day:at,id:uid(200)});
  const next=await adapter.exportListening(room,at,at,first.next);
  assert.deepEqual(next.rows.map(row=>row.id),[201,202,203,204,205].map(uid));
  assert.equal(next.next,null);
});

test('portable batches reject malformed values and incomplete multi-statement results',async()=>{
  let calls=0;
  const adapter=createBatchOps('turso',async()=>{calls++;return [[]];});
  await assert.rejects(adapter.upsertListening([session(1),session(2,{listened:'9223372036854775808'})]),/Invalid portable column/);
  assert.equal(calls,0);
  await assert.rejects(adapter.pruneSystem(111,at),/Incomplete atomic batch result/);
  assert.equal(calls,1);
});
