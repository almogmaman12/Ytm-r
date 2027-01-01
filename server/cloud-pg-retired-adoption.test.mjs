import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import pg from './cloud-postgres.js';
import recovery from './cloud-portable-recovery.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
import {createPgRetiredAdoption} from './cloud-pg-retired-adoption.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
test('real existing-schema native adoption stages only verified terminal floor, never retires or activates',async t=>{
  const db=new PGlite();t.after(()=>db.close());await db.exec('CREATE SCHEMA ytmr_live');
  let lostAck=false,creates=0,tx=0,changeAfterInsert=false;
  const endpoint=pg.endpoint('Supabase',{async connect(){tx++;return {release(){},async query(sql,p){
    if(sql.startsWith('BEGIN;'))return db.exec(sql);
    if(sql.startsWith('CREATE TABLE ytmr_native_adoption_guard'))creates++;
    const result=await db.query(sql,p);if(changeAfterInsert&&sql.startsWith('INSERT INTO ytmr_native_adoption_guard'))current='{}';if(sql==='COMMIT'&&lostAck){lostAck=false;throw Error('lost ACK');}return result;
  }};}},()=>{});
  await endpoint.init();
  await endpoint.transaction(async q=>{for(const op of recovery.postgresRecoveryMigration())await q(op.sql);
    await q("UPDATE ytmr_writer_guard SET phase='copying',epoch=71 WHERE id=1");
    await q("INSERT INTO ytmr_devices_v1(id,data) VALUES ('fictional','{\"wide\":9007199254740993123}')");});
  // Seed disposable terminal fixture; no irreversible retirement call.
  const peer=new PGlite();t.after(()=>peer.close());
  const neon=pg.endpoint('Neon',{async connect(){return {release(){},async query(sql,p){if(sql.startsWith('BEGIN;'))return peer.exec(sql);return peer.query(sql,p);}};}},()=>{});
  await neon.init();await neon.transaction(async q=>{for(const op of recovery.postgresRecoveryMigration())await q(op.sql);});
  const fixture=await endpoint.transaction(async q=>{
    const native=await neon.transaction(target=>pg.copy(q,target,71,'99',false));
    const prior={source:'Supabase',ready:true,epoch:71,cursor:native.cursor,digest:native.digest,tables:18,verifiedAt:123,history:[]};
    const inv=await checkpoints.inventory({provider:'postgres',run:async ops=>{const rows=[];for(const o of ops)rows.push(await q(o.sql,o.params));return rows;}});
    const namespace='a'.repeat(64),migrationId='b'.repeat(64),checkpoint={revision:'99',digest:inv.digest,schema:portable.schemaVersion,tables:18};
    const v2={version:2,mode:'migration_read_only',source:'Supabase',epoch:'72',ready:false,legacyBody:JSON.stringify(prior),
      portable:{epoch:'71',...checkpoint},migrationId,createdAt:123};
    const initial=JSON.stringify(v2),retired=JSON.stringify({...v2,mode:'retired_read_only'});
    await q("UPDATE ytmr_writer_guard SET phase=$1,epoch=72,revision=99,digest=$2 WHERE id=1",['retired_v2:'+migrationId,native.digest]);
    const [row]=await q('SELECT epoch::text AS epoch,revision::text AS revision,phase,digest FROM ytmr_writer_guard WHERE id=1');
    const legacy={migrationId,witnessDigest:sha(v2.legacyBody),migrationWitnessDigest:sha(initial),retiredWitnessDigest:sha(retired),source:'Supabase',epoch:'71',checkpoint};
    const floors=Object.fromEntries(['Neon','Supabase'].map(provider=>[provider,{epoch:'72',phase:row.phase,checkpointDigest:checkpoint.digest,
      proofDigest:sha(JSON.stringify({namespace,provider,retiredWitnessDigest:legacy.retiredWitnessDigest,native:row,canonical:checkpoint}))}]));
    const retirement={namespace,migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,
      retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Supabase',legacyEpoch:'71',retiredEpoch:'72',checkpoint,floors};
    const authority=JSON.stringify({version:3,namespace,index:'1',phase:'retired_read_only',epoch:'72',owner:null,legacy,retirement,checkpoint,transfer:null});
    return {namespace,authority,retired,prior,row};
  });
  let current=fixture.authority,allow=false,changeOnAuth=false;
  const make=(extra={})=>createPgRetiredAdoption({mode:'isolated-retired-adoption',endpoint,namespace:fixture.namespace,
    expectedAuthorityDigest:sha(fixture.authority),retiredLegacyRaw:fixture.retired,readPinnedAuthority:async()=>current,
    authorizeStaging:async request=>{assert.equal(request.provider,'Supabase');if(changeOnAuth)current='{}';return allow;},...extra});
  assert.throws(()=>make({mode:'production'}));assert.throws(()=>make({endpoint:{...endpoint}}));const start=tx;
  current='{}';await assert.rejects(make().stage(),/Pinned authority/);assert.equal(tx,start);current=fixture.authority;
  assert.equal((await make().inspect()).status,'not_staged');
  await assert.rejects(make().stage(),/authorization denied/);assert.equal(creates,0);
  allow=true;changeOnAuth=true;await assert.rejects(make().stage(),/Pinned authority/);assert.equal(creates,0);changeOnAuth=false;current=fixture.authority;
  const wrong=JSON.parse(fixture.authority);wrong.retirement.floors.Supabase.proofDigest='c'.repeat(64);
  current=JSON.stringify(wrong);
  await assert.rejects(make({expectedAuthorityDigest:sha(current)}).stage(),/Native retired proof mismatch/);assert.equal(creates,0);current=fixture.authority;
  await assert.rejects(make({budget:()=>false}).stage(),/budget reserved/);assert.equal(creates,0);
  changeAfterInsert=true;await assert.rejects(make().stage(),/Pinned authority/);changeAfterInsert=false;current=fixture.authority;
  assert.equal((await make().inspect()).status,'not_staged');assert.equal(creates,1);
  lostAck=true;await assert.rejects(make().stage(),/lost ACK/);assert.equal(creates,2);
  const confirmed=await make().inspect();assert.deepEqual(confirmed,{status:'standby_unactivated',provider:'Supabase',productionEligible:false,authorityGranted:false,applicationAck:false});
  assert.deepEqual(await make().stage(),confirmed);assert.equal(creates,2);
  await endpoint.transaction(async q=>{assert.deepEqual(await q('SELECT epoch::text AS epoch,revision::text AS revision,phase,digest FROM ytmr_writer_guard WHERE id=1'),[fixture.row]);
    await pg.verify(q,fixture.prior);await assert.rejects(pg.guard(q),/Conflicting database fence/);});
  await assert.rejects(db.query("DELETE FROM ytmr_live.ytmr_devices_v1"),/fenced/);
  await endpoint.transaction(q=>q("UPDATE ytmr_native_adoption_guard SET receipt='wrong' WHERE id=1"));
  await assert.rejects(make().inspect(),/receipt conflict/);assert.equal(creates,2);
});
