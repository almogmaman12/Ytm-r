'use strict';
// Offline builder only. No cloud APIs or credentials.
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const source=path.resolve(process.argv[2]||path.join(__dirname,'../..'));
const {migration,schemas,canonicalRow,statements,schemaVersion}=require(path.join(source,'cloud-portable.js'));
const {operations}=require(path.join(source,'cloud-operations.js'));
const purpose='ytmr-d1-app-capability-v1';
const markerDDL=`CREATE TABLE app_capability_marker (
  id INTEGER PRIMARY KEY CHECK(id=1),
  purpose TEXT NOT NULL CHECK(purpose='${purpose}'),
  target_minute INTEGER NOT NULL CHECK(target_minute>0 AND target_minute%60000=0),
  state TEXT NOT NULL CHECK(state IN ('pending','running','verified','blocked')),
  completed_at INTEGER CHECK(completed_at IS NULL OR completed_at>=target_minute),
  rows_verified INTEGER NOT NULL DEFAULT 0 CHECK(rows_verified IN (0,18)),
  digest TEXT,
  rollback_verified INTEGER NOT NULL DEFAULT 0 CHECK(rollback_verified IN (0,1)),
  named_verified INTEGER NOT NULL DEFAULT 0 CHECK(named_verified IN (0,1)),
  cleanup_verified INTEGER NOT NULL DEFAULT 0 CHECK(cleanup_verified IN (0,1))
)`.replace(/\n/g,'');
const ddl=[markerDDL,...migration(undefined,'d1').map(x=>x.sql)];
const fixtures={
  text:'fixture-20261225',json:'{"n":9007199254740995,"name":"אלפא"}',int64:'9007199254740995',int32:1,int16:1,
  uuid:'12345678-1234-4234-8234-123456789abc',date:'2026-12-24',timestamp:'2026-12-24T10:01:02.123456Z',bytea:'01ff'
};
const commands=[],reads=[],expected=[],deleteRows=[];
for(const name of Object.keys(schemas).sort()){
  const schema=schemas[name],data=canonicalRow(name,Object.fromEntries(Object.entries(schema.columns).map(([k,type])=>
    [k,k==='slot'?1:fixtures[type.replace(/\?$/,'')]])));
  const key=Object.fromEntries(schema.keys.map(k=>[k,data[k]]));
  const table=statements('d1',name);
  commands.push(table.upsert(data));reads.push(table.read(key));expected.push([data]);deleteRows.push(table.remove(key));
}
const expectedDigest=crypto.createHash('sha256').update(JSON.stringify(expected)).digest('hex');
const db=new DatabaseSync(':memory:');
for(const sql of ddl)db.exec(sql);
const schemaRows=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
db.close();
const literal=s=>"'"+String(s).replace(/'/g,"''")+"'";
const schemaGuard=`(SELECT COUNT(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND NOT(name='_cf_KV' AND type='table' AND tbl_name='_cf_KV'))=${schemaRows.length} AND `+
  schemaRows.map(r=>`EXISTS(SELECT 1 FROM sqlite_schema WHERE type=${literal(r.type)} AND name=${literal(r.name)} AND tbl_name=${literal(r.tbl_name)} AND sql=${literal(r.sql)})`).join(' AND ');
const emptyGuard=Object.keys(schemas).sort().map(n=>`NOT EXISTS(SELECT 1 FROM "${n}")`).join(' AND ');
const id='0123456789abcdef',room='a'.repeat(64),token='synthetic-owner-abcdefghijkl';
const device={id,hash:'c'.repeat(64),token,name:'Synthetic',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
async function main(){
  const namedWrite=[],namedRead=[],namedRevoke=[];
  let sink=namedWrite;
  // Capture the exact commands while executing them against a disposable
  // local SQLite database, so strict RETURNING checks observe real rows.
  // This is offline fixture generation, not a hosted provider proof.
  const namedDb=new DatabaseSync(':memory:');
  try{
    for(const sql of ddl)namedDb.exec(sql);
    const op=operations('Cloudflare D1',async batch=>{
      sink.push(...batch);namedDb.exec('BEGIN IMMEDIATE');
      try{const rows=batch.map(({sql,params})=>namedDb.prepare(sql).all(...params));namedDb.exec('COMMIT');return rows;}
      catch(e){namedDb.exec('ROLLBACK');throw e;}
    });
    await op.insertDevice(device);await op.setDeviceAccess(id,'calendar',true);await op.renameDevice(id,'Synthetic two',3);
    await op.saveLayout(room,layout,'1234',true);await op.readLayoutLease(room);
    sink=namedRead;await op.lookupDevice(id);await op.loadLayout(room);
    namedRead.push({sql:'SELECT lease_until FROM ytmr_phone_layout_v1 WHERE room=?1',params:[room]});
    sink=namedRevoke;await op.revokeDevice(id);await op.setDeviceAccess(id,'calendar',false);
    namedRevoke.push({sql:'DELETE FROM ytmr_phone_layout_v1 WHERE room=?1',params:[room]});
  }finally{namedDb.close();}
  const staticData={purpose,schemaVersion,schemaGuard,emptyGuard,commands,reads,expected,expectedDigest,deleteRows,namedWrite,namedRead,namedRevoke,
    namedExpected:{device:{...device,calendar:true,name:'Synthetic two',lastSeen:3},layout,room,id}};
  fs.writeFileSync(path.join(__dirname,'schema.sql'),ddl.join(';')+';\n');
  const body=fs.readFileSync(path.join(__dirname,'worker-template.mjs'),'utf8');
  fs.writeFileSync(path.join(__dirname,'worker.mjs'),'// Offline generated from exact repository D1 SQL. Synthetic only.\nconst FIXTURE='+JSON.stringify(staticData,null,2)+';\n'+body);
  console.log('Built',Object.keys(schemas).length,'application tables,',schemaRows.length,'schema objects, fixture digest',expectedDigest);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
