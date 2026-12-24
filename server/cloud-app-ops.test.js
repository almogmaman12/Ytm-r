'use strict';

const assert=require('node:assert/strict');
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

async function openProvider(provider,t) {
  if (provider==='postgres') {
    const db=new PGlite();
    t.after(()=>db.close());
    const query=async (sql,params=[]) => (await db.query(sql,params)).rows;
    await createDeviceStore(query).init();
    await query('DELETE FROM ytmr_migrations_v1');
    await createPhoneLayoutStore(query,{leases:true}).init();
    await createAiShares(query).init();
    return work=>db.transaction(async tx=>{
      const results=[];
      for (const {sql,params} of work) results.push((await tx.query(sql,params)).rows);
      return results;
    });
  }
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const run=async work=>{
    db.exec('BEGIN IMMEDIATE');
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
  await run(migration());
  return run;
}

for (const provider of ['postgres','d1','turso']) {
  test(provider+' named operations preserve leases, revocation and exact counters',
    {skip:provider!=='postgres'&&!DatabaseSync&&'node:sqlite requires Node 22+'},async t=>{
      const run=await openProvider(provider,t);
      const ops=createAppOps(provider,run);
      await ops.importDevices([device]);
      assert.deepEqual(await ops.listDevices(),[device]);
      assert.equal(await ops.setDeviceAccess(device.id,'paused',true),true);
      assert.equal(await ops.setDeviceProfile(device.id,'viewer'),true);
      assert.equal(await ops.renameDevice(device.id,'Renamed',6),true);
      assert.deepEqual(await ops.listDevices(),[{...device,paused:true,profile:'viewer',name:'Renamed',lastSeen:6}]);
      await assert.rejects(ops.setDeviceAccess(device.id,'__proto__',true),/permission/);
      await ops.revokeDevice(device.id);
      await ops.importDevices([device]);
      assert.deepEqual(await ops.listDevices(),[]);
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
