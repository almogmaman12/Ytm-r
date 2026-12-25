'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {schemas,schemaVersion,migration,canonicalKey,canonicalRow,canonicalJson,encodeValue,statements}=require('./cloud-portable');

let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}
const exactNumber='90071992547409931234567891';
const data='{"exact": '+exactNumber+'}';
const values={
  text:'synthetic',uuid:'550e8400-e29b-41d4-a716-446655440000',date:'2024-02-29',
  timestamp:'2024-02-29T03:15:01.012345Z',json:data,
  int16:1,int32:3,int64:'9223372036854775807',bytea:'00ff'
};
function sample(name,patch={}) {
  const {columns}=schemas[name];
  return Object.fromEntries(Object.entries(columns).map(([field,type])=>[
    field,Object.hasOwn(patch,field)?patch[field]:values[type.replace(/\?$/,'')]
  ]));
}
function keyOf(name,row) {
  return Object.fromEntries(schemas[name].keys.map(key=>[key,row[key]]));
}
function run(db,{sql,params},mode='run') {
  return db.prepare(sql)[mode](...params);
}

test('PostgreSQL portable definitions cover the migrated application schema and preserve exact rows',async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  const q=async (sql,params)=>(await pg.query(sql,params)).rows;
  for(const [file,fn] of [['neon-store','createDeviceStore'],['calendar-neon','createCalendarCloud'],
    ['device-activity','createActivity'],['listening-stats','createListeningStore'],['ai-shares','createAiShares'],
    ['companion-backup','createCompanionBackup'],['system-center','createSystem'],['system-ops','createOps']]){
    await require('./'+file)[fn](q).init();
  }
  await require('./phone-layout').createPhoneLayoutStore(q,{leases:true}).load('a'.repeat(64));
  const sqlTypes={text:'text',jsonb:'json',bigint:'int64',integer:'int32',smallint:'int16',
    uuid:'uuid',date:'date','timestamp with time zone':'timestamp',bytea:'bytea'};
  const columns=await q(`SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name ~ '^ytmr_[a-z0-9_]+_v[0-9]+$'`);
  // Keyset replication depends on the actual migrated keys, including order.
  const keys=await q(`SELECT c.relname AS name,k.contype AS kind,string_agg(a.attname,',' ORDER BY x.pos) AS fields
    FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
    CROSS JOIN LATERAL unnest(k.conkey) WITH ORDINALITY x(num,pos)
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=x.num
    WHERE c.relnamespace=current_schema()::regnamespace AND k.contype IN ('p','u')
    GROUP BY c.relname,k.oid,k.contype`);
  assert.equal(Object.keys(schemas).length,18);
  assert.deepEqual([...new Set(columns.map(col=>col.table_name))].sort(),Object.keys(schemas).sort());
  for(const [name,table] of Object.entries(schemas)){
    const constraints=keys.filter(k=>k.name===name).map(k=>k.kind+':'+k.fields);
    assert.deepEqual(constraints.sort(),['p:'+table.keys.join(','),...(table.unique||[]).map(u=>'u:'+u.join(','))].sort(),name);
    const actual=Object.fromEntries(columns.filter(col=>col.table_name===name).map(col=>
      [col.column_name,sqlTypes[col.data_type]+(col.is_nullable==='YES'?'?':'')]));
    assert.deepEqual(actual,table.columns,name);
    const adapter=statements('postgres',name),row=sample(name),key=keyOf(name,row);
    const execute=st=>q(st.sql,st.params);
    await execute(adapter.upsert(row));
    const [stored]=await execute(adapter.read(key));
    assert.deepEqual(canonicalRow(name,stored),canonicalRow(name,row),name);
    const [paged]=await execute(adapter.page(null,512));
    assert(paged);
    assert.deepEqual(await execute(adapter.page(key,512)),[]);
    await execute(adapter.remove(key));
    assert.deepEqual(await execute(adapter.read(key)),[]);
  }
  // Portable source discovery must not omit a quoted, mixed-case future
  // PostgreSQL application table either. No production schema is touched.
  const source={provider:'postgres',run:batch=>Promise.all(batch.map(st=>q(st.sql,st.params)))};
  const {inventory}=require('./cloud-checkpoints');
  await inventory(source);
  await q('CREATE TABLE "YTMR_Future_V2" (id text PRIMARY KEY)');
  await assert.rejects(inventory(source),/Unknown application table/);
  await q('DROP TABLE "YTMR_Future_V2"');
  await inventory(source);
});

test('SQLite schema and row operations round-trip on both adapter paths', {skip:!DatabaseSync},()=>{
  for(const provider of ['d1','turso']){
    const db=new DatabaseSync(':memory:');
    try{
      for(let pass=0;pass<2;pass++) for(const st of migration(schemaVersion,provider)) run(db,st);
      for(const name of Object.keys(schemas)){
        const row=sample(name),key=keyOf(name,row),adapter=statements(provider,name);
        run(db,adapter.upsert(row));
        run(db,adapter.upsert(row));
        const saved=run(db,adapter.read(key),'get');
        assert.deepEqual(canonicalRow(name,saved),canonicalRow(name,row),name);
        assert(run(db,adapter.page(null,1),'get'));
        assert.equal(run(db,adapter.page(key,512),'get'),undefined);
        run(db,adapter.remove(key));
        assert.equal(run(db,adapter.read(key),'get'),undefined);
      }
    }finally{db.close();}
  }
});

test('SQLite preserves numeric sort, validates dates and enforces share revocation constraints', {skip:!DatabaseSync},()=>{
  const db=new DatabaseSync(':memory:');
  try{
    for(const st of migration(schemaVersion,'d1')) run(db,st);
    const shares='ytmr_ai_shares_v1',adapter=statements('d1',shares);
    run(db,adapter.upsert(sample(shares,{id:'document-a',secret_hash:'hash-a',slot:1})));
    assert.throws(()=>run(db,adapter.upsert(sample(shares,{id:'document-b',secret_hash:'hash-b',slot:1}))),/UNIQUE/);
    assert.throws(()=>run(db,adapter.upsert(sample(shares,{id:'document-b',secret_hash:'hash-a',slot:2}))),/UNIQUE/);
    assert.throws(()=>run(db,adapter.upsert(sample(shares,{id:'document-b',secret_hash:null,slot:10}))),/CHECK/);
    run(db,adapter.upsert(sample(shares,{id:'document-a',secret_hash:null,slot:null})));
    run(db,adapter.upsert(sample(shares,{id:'document-b',secret_hash:null,slot:null})));
    run(db,adapter.upsert(sample(shares,{id:'document-c',secret_hash:'hash-a',slot:1})));
    assert.equal(run(db,adapter.read({id:'document-a'}),'get').secret_hash,null);
    assert.equal(run(db,adapter.read({id:'document-c'}),'get').secret_hash,'hash-a');

    const sessions='ytmr_listening_sessions_v1',tracks=statements('turso',sessions);
    run(db,tracks.upsert(sample(sessions,{day:'2024-02-29',started:'9223372036854775807'})));
    run(db,tracks.upsert(sample(sessions,{day:'2024-03-01',started:'-9223372036854775808'})));
    const first=run(db,tracks.page(null,1),'get');
    assert.equal(first.day,'2024-02-29');
    assert.equal(run(db,tracks.page(keyOf(sessions,first),1),'get').started,'-9223372036854775808');
    assert.throws(()=>db.exec("UPDATE ytmr_listening_sessions_v1 SET day='2026-02-29'"),/CHECK/);
    assert.throws(()=>db.exec("UPDATE ytmr_listening_sessions_v1 SET started='9223372036854775808'"),/CHECK/);

    const activity='ytmr_device_activity_v1',events=statements('d1',activity);
    run(db,events.upsert(sample(activity,{id:'one',at_ms:'100'})));
    run(db,events.upsert(sample(activity,{id:'two',at_ms:'9'})));
    assert.deepEqual(db.prepare('SELECT at_ms FROM ytmr_device_activity_v1 ORDER BY at_ms').all().map(row=>row.at_ms),[9,100]);
  }finally{db.close();}
});

test('the wire codec rejects ambiguous shapes, types, precisions and SQL identifiers',()=>{
  assert.deepEqual(encodeValue('bytea',Buffer.from([0,255])), '00ff');
  assert.equal(encodeValue('int64',9223372036854775807n),'9223372036854775807');
  assert.equal(encodeValue('json',data),data);
  assert.equal(encodeValue('timestamp',values.timestamp),values.timestamp);
  assert.equal(encodeValue('text','חלל 🎵'),'חלל 🎵');
  for(const [type,value] of [['int64',3],['int64','9223372036854775808'],['int64','-9223372036854775809'],
    ['int64','01'],['int64','-0'],['date','2025-02-29'],['timestamp','2024-02-29T03:15:01.012345+03:00'],
    ['json',{exact:3}],['json','{broken'],['text','\ud800'],['text','abc\0'],['bytea','0xz']]){
    assert.throws(()=>encodeValue(type,value),/Invalid portable column/);
  }
  const name='ytmr_usage_v1';
  assert.throws(()=>canonicalKey(name,{boot:'t'}),/Invalid portable row shape/);
  assert.throws(()=>canonicalKey(name,{boot:'t',day:'1',extra:'t'}),/Invalid portable row shape/);
  assert.throws(()=>statements('d1','ytmr_usage_v1; DROP TABLE ytmr_devices_v1'),/Unknown portable table/);
  assert.throws(()=>statements('sqlite',name),/Unknown portable provider/);
  assert.throws(()=>statements('d1',name).page(null,513),/Invalid portable page limit/);
  assert.throws(()=>migration(99),/Unknown portable schema version/);
  assert.deepEqual(statements('d1','ytmr_devices_v1').read({id:"' OR 1=1 --"}).params,["' OR 1=1 --"]);
});

test('canonical JSON is lossless, independent of key order, numeric spelling and escaping',()=>{
  const fromPg='{ "exact":90071992547409931234567890, "b": {"hello":"\\u05e9", "f":-0.0}, "a": [1.2300, true, null, 0.1e-2] }'.replace('\\\\u','\\u');
  const fromSqlite='{"b":{"f":0,"hello":"ש"},"exact":9007199254740993123456789e1,"a":[1.23,true,null,.001]}'.replace(',.001',',0.001');
  const expected='{"a":[1.23,true,null,0.001],"b":{"f":0,"hello":"ש"},"exact":90071992547409931234567890}';
  assert.equal(canonicalJson(fromPg),expected);
  assert.equal(canonicalJson(fromSqlite),expected);
  assert.equal(canonicalJson('1e400'),canonicalJson('1'+'0'.repeat(400)));
  assert.notEqual(canonicalJson('9007199254740993'),canonicalJson('9007199254740992'));
  for(const invalid of ['{"a":1,"a":2}','"\\u0000"','"\\ud800"','[1,]','{"a":1,}','1e9999999','['.repeat(130)+'0'+']'.repeat(130)]){
    assert.throws(()=>canonicalJson(invalid),/Invalid portable column/);
  }
});

test('D1 timestamp checks fit hosted GLOB limit and preserve Turso physical DDL',()=>{
  const d1=migration(schemaVersion,'d1'),turso=migration(schemaVersion,'turso');
  assert.deepEqual(migration(schemaVersion),turso,'existing Turso physical schema stays byte-for-byte');
  const patterns=d1.flatMap(({sql})=>[...sql.matchAll(/GLOB '([^']+)'/g)].map(m=>m[1]));
  assert(patterns.length>0);
  assert(patterns.every(pattern=>pattern.length<=50),'D1 schema does not rely on long GLOB patterns');
  assert(turso.some(({sql})=>[...sql.matchAll(/GLOB '([^']+)'/g)].some(m=>m[1].length>50)));
  const db=new DatabaseSync(':memory:');
  try{
    for(const st of d1)run(db,st);
    // Use actual SQLite check constraints directly, not application-level validators.
    const table=Object.keys(schemas).find(name=>Object.values(schemas[name].columns).some(x=>x.replace(/\?$/,'')==='timestamp'));
    const def=schemas[table],timeCol=Object.keys(def.columns).find(name=>def.columns[name].replace(/\?$/,'')==='timestamp');
    const valid=sample(table);valid[timeCol]='2026-12-24T23:59:59.123456Z';
    run(db,statements('d1',table).upsert(valid));
    const query=`UPDATE "${table}" SET "${timeCol}"=?`;
    for(const bad of ['2026-12-24T24:00:00.000000Z','2026-12-24T12:60:00.123456Z','2026-12-24T12:34:60.123456Z',
      '2026-02-30T12:34:56.123456Z','2026-12-24T12:34:56.12345Z','2026-12-24T12:34:56.123456Zx','2026-12-24 12:34:56.123456Z'])
      assert.throws(()=>db.prepare(query).run(bad),/CHECK/);
  }finally{db.close();}
});
