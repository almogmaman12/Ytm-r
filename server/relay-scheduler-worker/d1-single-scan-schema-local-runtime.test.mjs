import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {d1V3IsolatedPrimitives as p} from '../cloud-d1-v3-fixture-worker.mjs';
import {sqliteV3FixtureSchema} from '../cloud-sqlite-v3-fixture.mjs';
test('local Workerd D1 native single scan guard: same exact fixture, native metadata diagnostic only',async()=>{
 const ddl=sqliteV3FixtureSchema('d1',{generationBound:true}).filter(x=>x.sql.startsWith('CREATE ')).map(x=>x.sql);
 const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-schema-guard-local',modules:true,script:'export default {fetch(){return new Response("local only")}}',compatibilityDate:'2026-12-25',d1Databases:{DB:'11111111-1111-4111-8111-111111111111'},telemetry:{enabled:false}}));
 try{
  const db=await mf.getD1Database('DB'),s=db.withSession('first-primary');
  for(let i=0;i<ddl.length;i+=25){const result=await s.batch(ddl.slice(i,i+25).map(sql=>s.prepare(sql)));assert(result.every(r=>r.success));}
  const old=await s.prepare('SELECT '+p.schemaGuard(ddl)+' valid').all();
  const next=await s.prepare('SELECT '+p.singleScanSchemaGuard(ddl)+' valid').all();
  assert.equal(old.results[0].valid,1);assert.equal(next.results[0].valid,1);
  assert.equal(next.meta.rows_written,0);assert.equal(old.meta.rows_written,0);
  assert(Number.isSafeInteger(next.meta.rows_read)&&next.meta.rows_read<old.meta.rows_read);
  console.log(JSON.stringify({localWorkerdOnly:true,hostedBillingProven:false,explicitObjects:ddl.length,oldRowsRead:old.meta.rows_read,newRowsRead:next.meta.rows_read,oldRowsWritten:old.meta.rows_written,newRowsWritten:next.meta.rows_written}));
  await s.prepare('CREATE TABLE extra_local_fixture (id INTEGER PRIMARY KEY)').run();
  assert.equal((await s.prepare('SELECT '+p.singleScanSchemaGuard(ddl)+' valid').all()).results[0].valid,0);
 }finally{await mf.dispose();}
});
