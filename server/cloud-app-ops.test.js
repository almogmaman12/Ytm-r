'use strict';
const nativeCoverage=require('./cloud-native-coverage-fixture');

const assert=require('node:assert/strict');
const {trackSuccessful,createOperationTrace,noteFixtureNativeBatch}=require('./cloud-operation-coverage-fixture');
const {localWireAtomic}=require('./cloud-local-named-wire-fixture');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {createAppOps}=require('./cloud-app-ops');
const {migration,statements}=require('./cloud-portable');
const {createDeviceStore}=require('./neon-store');
const {createPhoneLayoutStore}=require('./phone-layout');
const {createAiShares}=require('./ai-shares');

let DatabaseSync;
try { ({DatabaseSync}=require('node:sqlite')); }
catch (error) { if (error.code!=='ERR_UNKNOWN_BUILTIN_MODULE') throw error; }

const room='a'.repeat(64);
const other='b'.repeat(64);
const link='c'.repeat(64);
const share='d'.repeat(32);
const version='e'.repeat(32);
const device={id:'1'.repeat(16),hash:'2'.repeat(64),token:'local_test_id_12345678',created:1,lastSeen:2};
const layout={
  landing:'dashboard',density:'compact',
  cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),
  actions:['next'],
  nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))
};
const shareRow={
  id:share,room,secret_hash:link,slot:1,config:JSON.stringify({configVersion:version}),history:'[]',synced:null,
  requests:'9007199254740993',bytes:'1',full_requests:'0',change_requests:'0',last_access:null,
  failures:'0',streak:2,saved_bytes:'0'
};

async function openProvider(provider,t,wire=false,label=null) {
  if (provider==='postgres') {
    const db=new PGlite();
    t.after(()=>db.close());
    const query=async (sql,params=[]) => (await db.query(sql,params)).rows;
    await createDeviceStore(query).init();
    await query('DELETE FROM ytmr_migrations_v1');
    await createPhoneLayoutStore(query,{leases:true}).init();
    await createAiShares(query).init();
    if(label)return nativeCoverage.nativeRun(db,label);
    return work=>{noteFixtureNativeBatch('local_postgres_transaction');return db.transaction(async tx=>{
      const results=[];
      for (const {sql,params} of work) results.push((await tx.query(sql,params)).rows);
      return results;
    });};
  }
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const run=async work=>{
    noteFixtureNativeBatch('local_sqlite_transaction');db.exec('BEGIN IMMEDIATE');
    try{
      const results=work.map(({sql,params})=>{
        const bindings=Object.fromEntries(params.map((value,i)=>[String(i+1),value]));
        return db.prepare(sql).all(bindings);
      });
      db.exec('COMMIT');
      return results;
    }catch(error){
      db.exec('ROLLBACK');
      throw error;
    }
  };
  await run(migration(undefined,provider));
  if(label)return nativeCoverage.nativeRun(db,label);
  return wire?localWireAtomic(provider,db):run;
}

const localVariants=nativeCoverage.enabled?[['postgres',false,'Neon'],['postgres',false,'Supabase'],['d1',true,'Cloudflare D1'],['turso',true,'Turso']]:[['postgres',false],['d1',false],['turso',false],['d1',true],['turso',true]];
const traceKind=(provider,wire)=>provider==='postgres'?'local_postgres_transaction':!wire?'local_sqlite_transaction':provider==='d1'?'local_mock_d1_primary_batch':'local_mock_turso_hrana_pipeline';
const traceOptions=wire=>({enabled:!wire&&process.env.YTMR_LOCAL_NAMED_COST_TRACE==='1'});
for(const [provider,wire,label] of localVariants){
  test((label||provider)+(wire?' local wire':'')+' named operations preserve leases, revocation and exact counters',
    {skip:provider!=='postgres'&&!DatabaseSync&&'node:sqlite requires Node 22+'},async t=>{
      const run=await openProvider(provider,t,wire,label);
      const trace=createOperationTrace(provider,'appCore',run,traceKind(provider,wire),traceOptions(wire));
      const tracked=trackSuccessful(createAppOps(provider,trace.run),'appCore',trace),ops=tracked.api;
      await ops.importDevices([device]);
      assert.deepEqual(await ops.listDevices(),[device]);
      assert.deepEqual(await ops.lookupDevice(device.id),device);
      assert.equal(await ops.lookupDevice("f".repeat(16)),null);
      await assert.rejects(ops.lookupDevice("invalid"),/device ID/);
      assert.equal(await ops.setDeviceAccess(device.id,'paused',true),true);
      assert.equal(await ops.setDeviceProfile(device.id,'viewer'),true);
      assert.equal(await ops.renameDevice(device.id,'Renamed',6),true);
      assert.deepEqual(await ops.listDevices(),[{...device,paused:true,profile:'viewer',name:'Renamed',lastSeen:6}]);
      await assert.rejects(ops.setDeviceAccess(device.id,'__proto__',true),/permission/);
      await ops.revokeDevice(device.id);
      await ops.importDevices([device]);
      assert.deepEqual(await ops.listDevices(),[]);
      assert.equal(await ops.lookupDevice(device.id),null);
      assert.equal(await ops.renameDevice(device.id,'Delay',7),false);
      assert.equal(await ops.setDeviceAccess(device.id,'paused',false),false);

      assert.equal(await ops.saveLayoutIfCurrent(room,layout,'100'),null,'wrong revision cannot create a row');
      const created=await ops.saveLayoutIfCurrent(room,layout,null);
      const databaseClock=BigInt(created.updated);
      assert(databaseClock>0n);
      assert.equal(await ops.saveLayoutIfCurrent(room,layout,null),null,'create cannot overwrite');
      assert.deepEqual(await ops.readLayoutLease(room),{layout,updated:created.updated});
      const changed={...layout,density:'normal'};
      assert.equal(await ops.readLayoutLease(other),null);
      assert.equal(await ops.saveLayoutIfCurrent(room,changed,created.updated),null,'active read lease');
      await run([{sql:'UPDATE ytmr_phone_layout_v1 SET lease_until=NULL',params:[]}]);
      const [result1,result2]=await Promise.all([
        ops.saveLayoutIfCurrent(room,changed,created.updated),
        ops.saveLayoutIfCurrent(room,layout,created.updated)
      ]);
      assert.equal([result1,result2].filter(Boolean).length,1);
      const loaded=await ops.readLayoutLease(room);
      assert(BigInt(loaded.updated)>databaseClock);
      assert.equal(loaded.layout.density,result1?'normal':'compact');

      const store=statements(provider,'ytmr_ai_shares_v1');
      await run([store.upsert(shareRow)]);
      assert.equal(await ops.readShareSnapshot(other,share),null);
      const target=await ops.readShareSnapshot(room,share);
      const input={
        configVersion:version,expectedConfig:target.config,expectedHistory:target.history,
        history:'[{"revision":1,"value":9007199254740993}]',synced:'9007199254740993'
      };
      assert.equal(await ops.saveShareSnapshotIfCurrent(room,share,input),true);
      assert.equal(await ops.saveShareSnapshotIfCurrent(room,share,input),false,'stale snapshot conflict');
      const current=await ops.readShareSnapshot(room,share);
      assert.match(current.history,/9007199254740993/);
      assert.equal(current.synced,'9007199254740993');
      const access={at:'9007199254740994',bytes:'9007199254740995',savedBytes:'42',view:'changes'};
      assert.equal(await ops.recordShareAccess(share,other,access),false);
      assert.equal(await ops.recordShareAccess(share,link,access),true);
      const [[counted]]=await run([store.read({id:share})]);
      assert.equal(counted.requests,'9007199254740994');
      assert.equal(counted.bytes,'9007199254740996');
      assert.equal(counted.change_requests,'1');
      assert.equal(counted.saved_bytes,'42');
      assert.equal(await ops.revokeShare(other,share),false);
      assert.equal(await ops.revokeShare(room,share),true);
      assert.equal(await ops.recordShareAccess(share,link,access),false);
      assert.equal(await ops.readShareSnapshot(room,share),null);
      assert.equal(await ops.saveShareSnapshotIfCurrent(room,share,
        {...input,expectedHistory:current.history}),false);
      const [[revoked]]=await run([store.read({id:share})]);
      assert.equal(revoked.secret_hash,null);
      assert.equal(revoked.slot,null);
      assert.equal(revoked.requests,'0');
      tracked.verify();
    });
}

test('SQLite device import rolls back if the migration marker cannot be recorded',
  {skip:!DatabaseSync&&'node:sqlite requires Node 22+'},async t=>{
    const run=await openProvider('d1',t);
    const ops=createAppOps('d1',run);
    await run([{sql:`CREATE TRIGGER reject_marker BEFORE INSERT ON ytmr_migrations_v1 BEGIN
      SELECT RAISE(ABORT,'simulated marker error');
    END`,params:[]}]);
    await assert.rejects(ops.importDevices([device]),/simulated marker error/);
    assert.deepEqual(await ops.listDevices(),[]);
    await run([{sql:'DROP TRIGGER reject_marker',params:[]}]);
    await ops.importDevices([device]);
    assert.deepEqual(await ops.listDevices(),[device]);
  });

for(const [provider,wire,label] of localVariants){
  test((label||provider)+(wire?' local wire':'')+' complete share lifecycle preserves cap, CAS, link rotation and irrevocable grant tombstones',
    {skip:provider!=='postgres'&&!DatabaseSync&&'node:sqlite requires Node 22+'},async t=>{
    const run=await openProvider(provider,t,wire,label),trace=createOperationTrace(provider,'shareLifecycle',run,traceKind(provider,wire),traceOptions(wire)),tracked=trackSuccessful(createAppOps(provider,trace.run,{atomicShare:!!label}),'shareLifecycle',trace),ops=tracked.api;
    const makeId=i=>i.toString(16).padStart(32,'0');
    const makeHash=i=>i.toString(16).padStart(64,'0');
    const makeCfg=(id,configVersion=version,patch={})=>JSON.stringify({source:id,mode:'document',employee:'',
      aliases:{},allowUnsaved:false,weeklyPrefix:'',retainRevisions:4,allowOffline:true,configVersion,...patch});
    const created=await Promise.all(Array.from({length:11},(_,i)=>{
      const id=makeId(i+10);
      return ops.createShare(room,id,makeHash(i+100),makeCfg(id));
    }));
    assert.equal(created.filter(r=>r.status==='created').length,10);
    assert.equal(created.filter(r=>r.status==='unavailable').length,1);
    const all=await ops.listShares(room);
    assert.equal(all.length,10);
    assert.equal(new Set(all.map(row=>row.slot)).size,10);
    assert.deepEqual(await ops.listShares(other),[]);
    const original=all[0],id=original.id,hash=original.secret_hash;
    assert.equal((await ops.createShare(room,id,makeHash(800),makeCfg(id))).status,'grant-used');
    assert.equal(await ops.readShare(other,id),null);
    assert.equal(await ops.readShareForSync(room,id,'f'.repeat(32)),null);
    assert.equal((await ops.readShareForSync(room,id,version)).id,id);
    assert.equal((await ops.readShareByHash(hash)).id,id);
    assert.equal(await ops.heartbeatShare(room,id,version,'9'),null,'requires first full sync');
    for(const expected of [1,2,3,4,4])assert.equal(await ops.failShareSync(room,id,version),expected);
    assert.equal(await ops.failShareSync(other,id,version),null);
    const old=await ops.readShareSnapshot(room,id);
    assert.equal(await ops.saveShareSnapshotIfCurrent(room,id,{configVersion:version,expectedConfig:old.config,
      expectedHistory:old.history,history:'[{"revision":1,"checksum":"'+'a'.repeat(64)+'","value":9007199254740993}]',synced:'10'}),true);
    const heartbeat=await ops.heartbeatShare(room,id,version,'11');
    assert.equal(heartbeat.latest_revision,'1');assert.equal(heartbeat.latest_checksum,'a'.repeat(64));assert.equal(heartbeat.synced,'11');
    assert.equal(Object.hasOwn(heartbeat,'history'),false);
    assert.match((await ops.readShareSnapshot(room,id)).history,/9007199254740993/);
    const loaded=await ops.readShare(room,id),nextVersion='f'.repeat(32);
    const change={config:makeCfg(id,nextVersion,{allowOffline:false}),history:loaded.history,synced:loaded.synced,
      expectedConfig:loaded.config,expectedHistory:loaded.history};
    await assert.rejects(ops.reconfigureShare(room,id,{...change,config:makeCfg(id,nextVersion,{allowUnsaved:true})}),/immutable/);
    assert.equal(await ops.reconfigureShare(other,id,change),null);
    assert.equal((await ops.reconfigureShare(room,id,change)).synced,'11');
    assert.equal(await ops.reconfigureShare(room,id,change),null,'old config CAS cannot overwrite');
    assert.equal(await ops.heartbeatShare(room,id,version,'12'),null,'old sync cannot refresh');
    assert.equal(await ops.failShareSync(room,id,version),null);
    const access={at:'12',bytes:'20',savedBytes:'0',view:'other'};
    assert.equal(await ops.confirmShareAccess(id,hash,access,loaded),false,'stale response must not be served');
    const allowed=await ops.readShareByHash(hash);
    assert.equal(await ops.confirmShareAccess(id,hash,access,allowed),true);
    const rotated=makeHash(999);
    assert.equal(await ops.rotateShare(other,id,rotated,hash),null);
    assert.equal((await ops.rotateShare(room,id,rotated,hash)).secret_hash,rotated);
    assert.equal(await ops.rotateShare(room,id,makeHash(1000),hash),null);
    assert.equal(await ops.readShareByHash(hash),null);
    assert.equal(await ops.confirmShareAccess(id,hash,access,allowed),false);
    assert.equal(await ops.revokeShare(room,id),true);
    assert.equal(await ops.readShareByHash(rotated),null);
    assert.equal((await ops.createShare(room,id,makeHash(1001),makeCfg(id))).status,'grant-used');
    const fresh=makeId(99);
    assert.equal((await ops.createShare(room,fresh,makeHash(1002),makeCfg(fresh))).status,'created','revocation frees slot only');
    tracked.verify();
  });
}

test('named heartbeat only treats an exact empty result as no-op',async()=>{
 const valid={id:share,room,slot:'0',config_version:version,synced:'12',streak:'0',latest_revision:'1',latest_checksum:'a'.repeat(64)};
 for(const provider of ['postgres','d1','turso']){
   const make=result=>createAppOps(provider,async()=>[result]);
   assert.equal(await make([]).heartbeatShare(room,share,version,'12'),null);
   assert.deepEqual(await make([valid]).heartbeatShare(room,share,version,'12'),valid);
   for(const malformed of [undefined,null,{},Array(1),[null],[{}],[{history:null}],[{history:[]}],[valid,valid],[{...valid,id:'e'.repeat(32)}],[{...valid,room:'e'.repeat(64)}],[{...valid,slot:null}],[{...valid,config_version:'f'.repeat(32)}],[{...valid,synced:'13'}],[{...valid,streak:'1'}],[{...valid,latest_revision:'9007199254740992'}],[{...valid,latest_checksum:'bad'}],[{...valid,extra:'unexpected'}]])
     await assert.rejects(()=>make(malformed).heartbeatShare(room,share,version,'12'),/Share synchronization unconfirmed/);
 }
});
