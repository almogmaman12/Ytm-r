import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {d1V3IsolatedPrimitives as p} from './cloud-d1-v3-fixture-worker.mjs';
import {sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
const ddl=sqliteV3FixtureSchema('d1',{generationBound:true}).filter(x=>x.sql.startsWith('CREATE ')).map(x=>x.sql);
const previous=p.schemaGuard(ddl),next=p.singleScanSchemaGuard(ddl);
const literal=x=>"'"+x.replaceAll("'","''")+"'";
function values(rows){return rows.map(x=>'('+[x.type,x.name,x.tbl_name,x.sql].map(v=>v===null?'NULL':literal(v)).join(',')+')').join(',');}
test('single scan is exact on all real 83 expected app objects; preserves metadata exception and rejects altered/missing/extra schema',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const sql of ddl)db.exec(sql);
  const check=expected=>{for(const q of [previous,next])assert.equal(db.prepare('SELECT '+q+' valid').get().valid,expected);};
  check(1);
  const plan=db.prepare('EXPLAIN QUERY PLAN SELECT '+next).all().map(x=>x.detail);
  const old=db.prepare('EXPLAIN QUERY PLAN SELECT '+previous).all().map(x=>x.detail);
  assert.equal(old.filter(x=>x==='SCAN sqlite_schema').length,84);
  assert.equal(plan.filter(x=>x==='SCAN sqlite_schema').length,1);
  db.exec('CREATE TABLE _cf_KV (synthetic TEXT)');check(1); // existing narrow provider exception unchanged
  db.exec('CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )');check(1);
  db.exec('DROP TABLE _cf_METADATA; CREATE TABLE _cf_METADATA (unexpected TEXT)');check(0);
  db.exec('DROP TABLE _cf_METADATA');check(1);
  db.exec('CREATE TABLE lookalike (unexpected TEXT)');check(0);db.exec('DROP TABLE lookalike');
  const trigger=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger' LIMIT 1").get();
  db.exec('DROP TRIGGER "'+trigger.name+'"');check(0);
  db.exec(trigger.sql.replace("portable writer fenced","altered trigger"));check(0);
  db.exec('DROP TRIGGER "'+trigger.name+'"');db.exec(trigger.sql);check(1);
  // Existing exact named index/native lookup contract remains intact.
  const idx=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='index' AND sql IS NOT NULL LIMIT 1").get();
  db.exec('DROP INDEX "'+idx.name+'"');check(0);db.exec(idx.sql);check(1);
 }finally{db.close();}
});
test('set proof rejects same-count replacement, duplicate+missing expected row, altered table target, malformed SQL and duplicate expected definition',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const sql of ddl)db.exec(sql);
  const rows=db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema').all();
  const expected=rows.filter(x=>!x.name.startsWith('sqlite_')),missing=expected[0],another=expected[1];
  const check=(rs,value)=>{
   for(const guard of [previous,next]){
    const q=guard.replaceAll('FROM sqlite_schema','FROM actual_rows');
    assert.equal(db.prepare('WITH actual_rows(type,name,tbl_name,sql) AS (VALUES '+values(rs)+') SELECT '+q+' valid').get().valid,value);
   }
  };
  check(rows,1);check(rows.filter(x=>x!==missing),0);
  check(rows.map(x=>x===missing?another:x),0);
  check(rows.map(x=>x===missing?{...x,tbl_name:'unrelated'}:x),0);
  check(rows.map(x=>x===missing?{...x,sql:x.sql+' -- changed'}:x),0);
  check([...rows,{...another}],0);
  assert.throws(()=>p.singleScanSchemaGuard([...ddl,ddl[0]]));
  assert.throws(()=>p.singleScanSchemaGuard(['SELECT 1']));
 }finally{db.close();}
});
