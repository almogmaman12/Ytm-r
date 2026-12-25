'use strict';
// Reproducibly compile exact repository SQL with fictional data. No networking.
const path=require('node:path'),fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const source=path.resolve(process.argv[2]||path.join(__dirname,'../..'));
const {migration,schemas,statements}=require(path.join(source,'cloud-portable.js'));
const {GUARD,TICKET,fenceMigration}=require(path.join(source,'cloud-sqlite-fence.js'));
const {RECEIPT,receiptMigration,fixtureAdapter}=require(path.join(source,'cloud-portable-election.js'));
const purpose='ytmr-d1-fence-capability-v1',prior='9007199254740992',epoch='9007199254740993';
const scope='a'.repeat(64),other='b'.repeat(64),data='{"wide":9223372036854775807,"text":"בדיקה"}';
const markerDDL=`CREATE TABLE fence_capability_marker (
  id INTEGER PRIMARY KEY CHECK(id=1),
  purpose TEXT NOT NULL CHECK(purpose='${purpose}'),
  database_id TEXT NOT NULL CHECK(length(database_id)=36),
  target_minute INTEGER NOT NULL CHECK(target_minute>0 AND target_minute%60000=0),
  state TEXT NOT NULL CHECK(state IN ('pending','running','verified','blocked')),
  completed_at INTEGER CHECK(completed_at IS NULL OR completed_at>=target_minute),
  winner TEXT CHECK(winner IS NULL OR winner IN ('a','b')),
  digest TEXT CHECK(digest IS NULL OR length(digest)=64),
  activation_verified INTEGER NOT NULL DEFAULT 0 CHECK(activation_verified IN (0,1)),
  write_verified INTEGER NOT NULL DEFAULT 0 CHECK(write_verified IN (0,1)),
  direct_verified INTEGER NOT NULL DEFAULT 0 CHECK(direct_verified IN (0,1)),
  rollback_verified INTEGER NOT NULL DEFAULT 0 CHECK(rollback_verified IN (0,1)),
  stale_verified INTEGER NOT NULL DEFAULT 0 CHECK(stale_verified IN (0,1)),
  freeze_verified INTEGER NOT NULL DEFAULT 0 CHECK(freeze_verified IN (0,1)),
  cleanup_verified INTEGER NOT NULL DEFAULT 0 CHECK(cleanup_verified IN (0,1))
)`.replace(/\n/g,'');
const appDDL=[...migration(undefined,'d1'),...fenceMigration(),...receiptMigration()];
const names=Object.keys(schemas).sort(),table=statements('d1','ytmr_ops_prefs_v1');
const upsert=table.upsert({scope,data}),remove=table.remove({scope});
const badNull={sql:'INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (?1,NULL)',params:[other]};
const literal=s=>"'"+String(s).replace(/'/g,"''")+"'";
function setup(){
  const db=new DatabaseSync(':memory:');
  for(const {sql,params} of appDDL)db.prepare(sql).run(...params);
  db.prepare("UPDATE "+GUARD+" SET epoch=CAST(?1 AS INTEGER) WHERE id=1").run(prior);
  const batches=[];
  const run=async batch=>{
    batches.push(structuredClone(batch));
    db.exec('BEGIN IMMEDIATE');
    try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}
    catch(e){db.exec('ROLLBACK');throw e;}
  };
  return {db,batches,adapter:fixtureAdapter({provider:'d1',runAtomic:run})};
}
async function main(){
  const activation=[];
  let proof,freeze,finalSeal,writeEnvelope,schemaRows;
  for(const winner of ['a','b']){
    const f=setup();
    try{
      const captured=await f.adapter.capture();
      proof ||= captured.seal;
      if(JSON.stringify(proof)!==JSON.stringify(captured.seal))throw Error('Empty proof mismatch');
      f.db.prepare("UPDATE "+GUARD+" SET digest=?1 WHERE id=1").run(proof.digest);
      const transfer={id:winner.repeat(64),from:'Supabase'};
      const start=f.batches.length;
      await f.adapter.activate(proof,epoch,'standby',transfer);
      const act=f.batches.slice(start).filter(b=>b.length===2&&b[0].sql.includes("SET phase='active'"));
      if(act.length!==1)throw Error('Activation compiler mismatch');
      activation.push(act[0]);
      if(winner==='a'){
        const before=f.batches.length;
        await f.adapter.write(epoch,[upsert]);
        const [batch]=f.batches.slice(before);
        if(batch.length!==4)throw Error('Fence envelope mismatch');
        const nonce=batch[0].params[1];
        if(!/^[0-9a-f]{64}$/.test(nonce))throw Error('Fence nonce mismatch');
        // Keep exact SQL; runtime replaces only these fixed parameter slots.
        writeEnvelope=[batch[0],batch[2],batch[3]].map(({sql,params})=>({sql,params:params.map(p=>p===nonce?'$NONCE':p===epoch?'$EPOCH':p)}));
        await f.adapter.write(epoch,[remove]);
        const expected=await f.adapter.capture();
        const begin=f.batches.length;finalSeal=await f.adapter.freeze(expected);
        freeze=f.batches.slice(begin).find(b=>b.length===1&&b[0].sql.includes("SET phase='frozen'"));
        if(!freeze||finalSeal.revision!=='2')throw Error('Freeze compiler mismatch');
        f.db.exec(markerDDL);
        schemaRows=f.db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
      }
    }finally{f.db.close();}
  }
  if(names.length!==18||schemaRows.filter(r=>r.type==='trigger').length!==54||schemaRows.length!==82)throw Error('Unexpected fixture schema');
  const intern= "NOT(type='table' AND name=tbl_name AND (name='_cf_KV' OR (name='_cf_METADATA' AND sql="+literal('CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )')+")))";
  // Real D1 caps expression depth at 100. Balance this AND tree rather
  // than dropping any of the 82 exact schema predicates.
  const and=parts=>parts.length===1?parts[0]:'('+and(parts.slice(0,Math.ceil(parts.length/2)))+' AND '+and(parts.slice(Math.ceil(parts.length/2)))+')';
  const buildGuard=rows=>and([`(SELECT COUNT(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND ${intern})=${rows.length}`,...
    rows.map(r=>`EXISTS(SELECT 1 FROM sqlite_schema WHERE type=${literal(r.type)} AND name=${literal(r.name)} AND tbl_name=${literal(r.tbl_name)} AND sql=${literal(r.sql)})`)]);
  const emptyGuard=and(names.map(n=>`NOT EXISTS(SELECT 1 FROM "${n}")`));
  const staticData={purpose,prior,epoch,scope,other,data:upsert.params[1],guard:GUARD,ticket:TICKET,receipt:RECEIPT,
    schemaGuard:buildGuard(schemaRows),emptyGuard,proof,finalSeal,activation,writeEnvelope,upsert,remove,badNull,freeze};
  // SQL dashboard setup only. Never use this file against any existing DB.
  const init=appDDL.map(({sql,params})=>{if(params.length)throw Error('Unexpected parameterized DDL');return sql;});
  init.push(markerDDL,`UPDATE ${GUARD} SET epoch=CAST('${prior}' AS INTEGER),digest='${proof.digest}' WHERE id=1`);
  fs.writeFileSync(path.join(__dirname,'schema.sql'),init.join(';')+';\n');
  fs.writeFileSync(path.join(__dirname,'schema-statements.json'),JSON.stringify(init,null,2)+'\n');
  const body=fs.readFileSync(path.join(__dirname,'worker-template.mjs'),'utf8');
  fs.writeFileSync(path.join(__dirname,'worker.mjs'),'// Offline generated exact isolated D1 fencing SQL.\nconst FIXTURE='+JSON.stringify(staticData,null,2)+';\n'+body);
  // Cloudflare dashboard SQL control is one-line. Use a separately compiled
  // exact guard for the LF-elided definitions, not loose whitespace checks.
  const dashboard=init.map(sql=>sql.replace(/\n/g,''));
  const dashDb=new DatabaseSync(':memory:');
  let dashRows;
  try{for(const sql of dashboard)dashDb.exec(sql);dashRows=dashDb.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();}
  finally{dashDb.close();}
  if(dashRows.length!==82||dashRows.filter(x=>x.type==='trigger').length!==54)throw Error('Dashboard schema mismatch');
  fs.writeFileSync(path.join(__dirname,'dashboard-schema.sql'),dashboard.join(';')+';\n');
  fs.writeFileSync(path.join(__dirname,'dashboard-statements.json'),JSON.stringify(dashboard,null,2)+'\n');
  fs.writeFileSync(path.join(__dirname,'worker-dashboard.mjs'),'// Offline generated exact dashboard D1 fencing SQL.\nconst FIXTURE='+JSON.stringify({...staticData,schemaGuard:buildGuard(dashRows)},null,2)+';\n'+body);
  console.log('Built',names.length,'application tables,',schemaRows.length,'schema objects, final seal',finalSeal);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
