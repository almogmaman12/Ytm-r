'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {PGlite} = require('@electric-sql/pglite');
const {endpoint, guard, copy, verify} = require('./cloud-postgres');

async function setup(t, name) {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec('CREATE SCHEMA ytmr_live');
  const db = endpoint(name, {
    async connect() {
      return {
        release() {},
        async query(sql, params) {
          if (sql.startsWith('BEGIN;')) return pg.exec(sql);
          return pg.query(sql, params);
        }
      };
    }
  }, () => {});
  await db.init();
  return db;
}

test('guarded incremental synchronization preserves unchanged rows and exact keys across batches', async t => {
  const source = await setup(t, 'Neon');
  const target = await setup(t, 'Supabase');
  await source.transaction(async q => {
    await q(`CREATE TABLE ytmr_incremental_v1 (
      room text NOT NULL, id bigint NOT NULL, shared text UNIQUE, payload jsonb NOT NULL, PRIMARY KEY (room,id))`);
    await q(`INSERT INTO ytmr_incremental_v1
      SELECT 'room', 9223372036854774000::bigint + n, n::text, '{"counter":9223372036854775807}'::jsonb
      FROM generate_series(1,1600) n`);
  });
  let changedWrites = [], lastStats, splitOnce=false, sourceLookupCalls=0;
  async function sync() {
    const measured={rowPayloadBytes:0,deleteKeyPayloadBytes:0,manifestPayloadBytes:0,sourceLookupKeyPayloadBytes:0};
    const record=async(q,sql,params)=>{
      const result=await q(sql,params);
      if(sql.includes('SELECT key,digest FROM')&&typeof result[0]?.payload==='string')
        measured.manifestPayloadBytes+=Buffer.byteLength(result[0].payload,'utf8');
      if(sql.includes('SELECT row_to_json(r)::text AS row')&&sql.includes(' JOIN ')){
        sourceLookupCalls++;
        measured.sourceLookupKeyPayloadBytes+=Buffer.byteLength(params[0],'utf8');
        // Simulate the SQL payload cap for one multi-key lookup; the genuine
        // PGlite rows are subsequently fetched via the actual split branches.
        if(splitOnce&&JSON.parse(params[0]).length>1){splitOnce=false;return [{...result[0],payload:null}];}
      }
      return result;
    };
    const stats={};
    const checkpoint=await source.transaction(async q => {
      const row = await guard(q);
      return target.transaction(async tq => {
        await guard(tq);
        return copy((sql,params)=>record(q,sql,params), async (sql, params) => {
          if (/^(DELETE|INSERT) .*ytmr_incremental_v1/.test(sql)) changedWrites.push(sql);
          const result=await record(tq,sql,params);
          if(sql.startsWith('INSERT INTO')&&sql.includes('json_populate_recordset'))measured.rowPayloadBytes+=Buffer.byteLength(params[0],'utf8');
          if(sql.startsWith('DELETE FROM')&&sql.includes('USING'))measured.deleteKeyPayloadBytes+=Buffer.byteLength(params[0],'utf8');
          return result;
        }, row.epoch, row.revision, true,stats);
      });
    });
    assert.deepEqual(Object.fromEntries(Object.keys(measured).map(k=>[k,stats[k]])),measured);
    lastStats=stats;return checkpoint;
  }
  await sync();assert(lastStats.rowPayloadBytes>0);assert.equal(lastStats.deleteKeyPayloadBytes,0);assert.equal(lastStats.manifestPayloadBytes,0);assert.equal(lastStats.sourceLookupKeyPayloadBytes,0);
  const untouched = () => target.transaction(q => q(`SELECT id::text,ctid::text,payload::text
    FROM ytmr_incremental_v1 WHERE id = 9223372036854775500`));
  const before = await untouched();
  assert.equal(before.length, 1);
  await source.transaction(async q => {
    await guard(q);
    await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    // Swap values across 1,200 rows, delete one and add one. The replica must
    // release old unique keys before any batch starts reinserting rows.
    await q(`UPDATE ytmr_incremental_v1 SET shared='old-'||shared
      WHERE id<=9223372036854775200`);
    await q(`UPDATE ytmr_incremental_v1 SET shared=(1201-substr(shared,5)::int)::text
      WHERE id<=9223372036854775200`);
    await q('DELETE FROM ytmr_incremental_v1 WHERE id=9223372036854775600');
    await q(`INSERT INTO ytmr_incremental_v1 VALUES ('אלמוג🌍',9223372036854775807,'new','{"counter":9223372036854775807,"text":"אלמוג🌍"}')`);
  });
  changedWrites = [];
  const checkpoint = await sync();
  assert(lastStats.rowPayloadBytes>0&&lastStats.deleteKeyPayloadBytes>0&&lastStats.manifestPayloadBytes>0&&lastStats.sourceLookupKeyPayloadBytes>0);
  assert.equal(changedWrites.filter(sql => sql.includes('USING')).length, 3);
  assert.equal(changedWrites.filter(sql => sql.startsWith('INSERT')).length, 3);
  assert.deepEqual(await untouched(), before);
  await target.transaction(async q => {
    const [removed] = await q('SELECT count(*)::text AS count FROM ytmr_incremental_v1 WHERE id=9223372036854775600');
    assert.equal(removed.count, '0');
    const [inserted] = await q("SELECT payload->>'counter' AS counter FROM ytmr_incremental_v1 WHERE id=9223372036854775807");
    assert.equal(inserted.counter, '9223372036854775807');
    await verify(q, checkpoint);
  });
  changedWrites = [];
  await sync();
  assert.deepEqual(changedWrites, []);
  assert.equal(lastStats.rowPayloadBytes,0);assert.equal(lastStats.deleteKeyPayloadBytes,0);assert.equal(lastStats.manifestPayloadBytes,0);assert.equal(lastStats.sourceLookupKeyPayloadBytes,0);
  await source.transaction(async q=>{
    await guard(q);await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    await q("UPDATE ytmr_incremental_v1 SET payload=jsonb_set(payload,'{split}','true'::jsonb) WHERE id IN (9223372036854774001,9223372036854775807)");
  });
  changedWrites=[];sourceLookupCalls=0;splitOnce=true;
  await sync();
  assert.equal(splitOnce,false);assert.equal(sourceLookupCalls,3);
  assert.equal(changedWrites.filter(sql=>sql.startsWith('INSERT')).length,2);
  assert(lastStats.sourceLookupKeyPayloadBytes>0);
});

test('incremental verification rolls back row changes and keeps the previous fence on failure', async t => {
  const source = await setup(t, 'Neon');
  const target = await setup(t, 'Supabase');
  await source.transaction(async q => {
    await q('CREATE TABLE ytmr_incremental_v1 (id text PRIMARY KEY, value text NOT NULL)');
    await q("INSERT INTO ytmr_incremental_v1 VALUES ('a','before'),('b','unchanged')");
  });
  const sync = () => source.transaction(async q => {
    const row = await guard(q);
    return target.transaction(async tq => {
      await guard(tq);
      return copy(q, tq, row.epoch, row.revision, true);
    });
  });
  const initial = await sync();
  await source.transaction(async q => {
    await guard(q);
    await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    await q("UPDATE ytmr_incremental_v1 SET value='after' WHERE id='a'");
  });
  await target.transaction(async q => {
    await q(`CREATE FUNCTION mutate_replica() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN NEW.value='unexpected'; RETURN NEW; END $fn$`);
    await q('CREATE TRIGGER change_value BEFORE INSERT ON ytmr_incremental_v1 FOR EACH ROW EXECUTE FUNCTION mutate_replica()');
  });
  await assert.rejects(sync(), /Verification failed/);
  await target.transaction(async q => {
    const row = await guard(q);
    assert.equal(row.phase, 'standby');
    assert.equal(row.digest, initial.digest);
    await verify(q, initial);
    const [saved] = await q("SELECT value FROM ytmr_incremental_v1 WHERE id='a'");
    assert.equal(saved.value, 'before');
  });
});
