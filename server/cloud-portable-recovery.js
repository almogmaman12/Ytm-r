'use strict';
// Recovery rehearsals restore only a non-electable shadow, never a primary.
// Authority and source capture must be supplied by the already fenced owner;
// this module cannot create or interpret ownership leases.
const {schemas,schemaVersion,statements}=require('./cloud-portable');
const {inventory,mirror,inspect,provision}=require('./cloud-checkpoints');
const identifier=/^[a-z][a-z0-9_]*$/;
const recoverySchema=/^ytmr_recovery_[a-f0-9]{32}$/;
const types={text:'text',int16:'smallint',int32:'integer',int64:'bigint',json:'jsonb',uuid:'uuid',date:'date',timestamp:'timestamptz',bytea:'bytea'};
const names=Object.keys(schemas);
const marker='ytmr_shadow_checkpoint';
const guardedTargets=new WeakMap();
const statement=(sql,params=[])=>({sql,params});
function quote(name){if(!identifier.test(name))throw Error('Invalid recovery identifier');return '"'+name+'"';}
function postgresRecoveryMigration(){
  // Explicit mapping from portable schema definitions; no rewriting SQLite
  // statements into PostgreSQL or arbitrary SQL accepted from a caller.
  return names.flatMap(name=>{
    const table=schemas[name];
    const fields=Object.entries(table.columns).map(([field,type])=>{
      const nullable=type.endsWith('?'),native=types[type.replace(/\?$/,'')];
      if(!native)throw Error('Unsupported recovery column');
      return quote(field)+' '+native+(nullable?'':' NOT NULL')+(Object.hasOwn(table.defaults||{},field)?' DEFAULT '+table.defaults[field]:'');
    });
    const primary='PRIMARY KEY ('+table.keys.map(quote).join(',')+')';
    const unique=(table.unique||[]).map(keys=>'UNIQUE ('+keys.map(quote).join(',')+')');
    const checks=(table.checks||[]).map(check=>'CHECK ('+check+')');
    return [statement('CREATE TABLE '+quote(name)+' ('+[...fields,primary,...unique,...checks].join(',')+')'),
      ...Object.entries(table.indexes||{}).map(([index,fields])=>statement('CREATE INDEX '+quote(index)+' ON '+quote(name)+' ('+fields.map(f=>f.startsWith('-')?quote(f.slice(1))+' DESC':quote(f)).join(',')+')'))];
  });
}
const sampleValue={text:'x',int16:0,int32:0,int64:'0',json:'{}',uuid:'00000000-0000-0000-0000-000000000000',date:'2020-01-01',timestamp:'2020-01-01T00:00:00.000000Z',bytea:'00'};
const schemaInventorySql={
  postgres:`SELECT table_name,column_name,data_type,is_nullable
      FROM information_schema.columns WHERE table_schema=current_schema() AND table_name ~* '^ytmr_[a-z0-9_]+_v[0-9]+$'`,
  sqlite:"SELECT name,tbl_name,type,sql FROM sqlite_schema WHERE lower(name) GLOB 'ytmr_*' AND type IN ('table','index')"
};
function restrictedOperations(provider,ops,{mutations=false}={}){
  require('./cloud-atomic').checked(ops);
  const read=new Set([schemaInventorySql[provider==='postgres'?'postgres':'sqlite'],'SELECT token,manifest FROM '+marker+' WHERE id=1']);
  const writes=new Set();
  for(const name of names){
    const {columns,keys}=schemas[name],table=statements(provider,name);
    const row=Object.fromEntries(Object.entries(columns).map(([k,type])=>[k,sampleValue[type.replace(/\?$/,'')]]));
    const key=Object.fromEntries(keys.map(k=>[k,row[k]]));
    read.add(table.read(key).sql);read.add(table.page(null,1).sql);read.add(table.page(key,1).sql);
    writes.add(table.remove(key).sql);writes.add(table.upsert(row).sql);
  }
  const param=n=>(provider==='postgres'?'$':'?')+n;
  const cas=`INSERT INTO ${marker}(id,token,manifest) VALUES (1,
      CASE WHEN EXISTS(SELECT 1 FROM ${marker} WHERE id=1 AND token=${param(1)}) THEN ${param(2)} ELSE NULL END,${param(3)})
      ON CONFLICT(id) DO UPDATE SET token=CASE WHEN ${marker}.token=${param(1)} THEN excluded.token ELSE NULL END,
      manifest=excluded.manifest`;
  if(mutations&&ops[0].sql===cas){
    if(ops[0].params.length!==3||ops.slice(1).some(op=>!writes.has(op.sql)))throw Error('Invalid recovery operation');
  }else if(ops.some(op=>!read.has(op.sql)))throw Error('Invalid recovery operation');
}
function expectedPostgresShape(schema){
  const defs={...schemas,[marker]:{columns:{id:'int32',token:'text',manifest:'text'},keys:['id'],checks:['id=1']}};
  const columns=[],constraints=[],indexes=[];
  const ordered=Object.entries(defs).sort(([a],[b])=>a<b?-1:1);
  for(const [name,table] of ordered){
    for(const [column,type] of Object.entries(table.columns)){
      const base=type.replace(/\?$/,''),native=types[base]==='timestamptz'?'timestamp with time zone':types[base];
      const fallback=table.defaults?.[column];
      columns.push([name,column,native,!type.endsWith('?'),fallback===undefined?null:fallback.startsWith("'")?fallback+'::'+native:fallback]);
    }
    constraints.push([name,'p','PRIMARY KEY ('+table.keys.join(', ')+')']);
    for(const unique of table.unique||[])constraints.push([name,'u','UNIQUE ('+unique.join(', ')+')']);
    for(const check of table.checks||[]){
      // Explicit version-one checks from the portable definition. A new
      // check is intentionally unsupported until its exact PG form is added.
      if(check==='"slot">=0 AND "slot"<10')constraints.push([name,'c','CHECK (((slot >= 0) AND (slot < 10)))']);
      else if(check==='id=1')constraints.push([name,'c','CHECK ((id = 1))']);
      else throw Error('Unsupported recovery check');
    }
    const make=(index,fields,unique)=>[name,index,'CREATE '+(unique?'UNIQUE ':'')+'INDEX '+index+' ON '+schema+'.'+name+' USING btree ('+fields.map(k=>k.startsWith('-')?k.slice(1)+' DESC':k).join(', ')+')'];
    indexes.push(make(name+'_pkey',table.keys,true));
    for(const keys of table.unique||[])indexes.push(make(name+'_'+keys.join('_')+'_key',keys,true));
    for(const [index,fields] of Object.entries(table.indexes||{}))indexes.push(make(index,fields,false));
  }
  const compare=(a,b)=>{const x=a.join('\0'),y=b.join('\0');return x<y?-1:x>y?1:0;};
  return {columns,constraints:constraints.sort(compare),indexes:indexes.sort(compare)};
}
// The adapter contract is an atomic PostgreSQL transaction. The search path
// and guard run inside EVERY transaction before any data statement. There is
// no public/default search-path fallback even when a relation is missing.
function createPostgresRecoveryTarget({runAtomic,schema,authorize}={}){
  if(typeof runAtomic!=='function'||typeof authorize!=='function'||!recoverySchema.test(schema||''))throw Error('Dedicated recovery schema required');
  const identity=Object.freeze({provider:'postgres',schema,eligible:false});
  const isolation=statement('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  const path=statement('SET LOCAL search_path TO '+quote(schema)+',pg_catalog,pg_temp');
  const scope="n.nspname=$1 AND c.relkind IN ('r','p','v','m','f','S')";
  const expected=[...names,marker];
  const shape=expectedPostgresShape(schema);
  const lock=statement('LOCK TABLE '+expected.map(name=>'ONLY '+quote(schema)+'.'+quote(name)).join(',')+' IN ACCESS EXCLUSIVE MODE');
  function gate(empty){
    const selection=empty
      ?'NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE '+scope+')'
      : "((SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE "+scope+" AND c.relkind='r' AND c.relname IN ("+expected.map((_,i)=>'$'+(i+2)).join(',')+"))="+expected.length+
        " AND (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE "+scope+")="+expected.length+')';
    return statement("SELECT 1/(CASE WHEN pg_catalog.current_schema()=$1 AND "+selection+
      " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1)"+
      " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint f WHERE f.contype='f' AND (f.conrelid IN (SELECT oid FROM pg_catalog.pg_class WHERE relnamespace=(SELECT oid FROM pg_catalog.pg_namespace WHERE nspname=$1)) OR f.confrelid IN (SELECT oid FROM pg_catalog.pg_class WHERE relnamespace=(SELECT oid FROM pg_catalog.pg_namespace WHERE nspname=$1))))"+
      " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid=i.inhrelid OR c.oid=i.inhparent JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1)"+
      " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r JOIN pg_catalog.pg_class c ON c.oid=r.ev_class JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1)"+
      " AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND (c.relrowsecurity OR c.relforcerowsecurity OR c.relispartition)) AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1) THEN 1 ELSE 0 END) AS isolated",
      empty?[schema]:[schema,...expected]);
  }
  const verifyShape=statement(`WITH relations AS (
    SELECT c.oid,c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND c.relkind='r'
    ), cols AS (SELECT jsonb_agg(jsonb_build_array(r.relname,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_catalog.pg_get_expr(d.adbin,d.adrelid)) ORDER BY r.relname COLLATE "C",a.attnum) AS value
      FROM relations r JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum),
    constraints AS (SELECT jsonb_agg(jsonb_build_array(r.relname,c.contype,pg_catalog.pg_get_constraintdef(c.oid)) ORDER BY r.relname COLLATE "C",c.contype,pg_catalog.pg_get_constraintdef(c.oid) COLLATE "C") AS value FROM relations r JOIN pg_catalog.pg_constraint c ON c.conrelid=r.oid WHERE c.contype<>'n'),
    indexes AS (SELECT jsonb_agg(jsonb_build_array(r.relname,ix.relname,pg_catalog.pg_get_indexdef(i.indexrelid)) ORDER BY r.relname COLLATE "C",ix.relname COLLATE "C") AS value FROM relations r JOIN pg_catalog.pg_index i ON i.indrelid=r.oid JOIN pg_catalog.pg_class ix ON ix.oid=i.indexrelid)
    SELECT 1/(CASE WHEN (SELECT value FROM cols)=$2::jsonb AND (SELECT value FROM constraints)=$3::jsonb AND (SELECT value FROM indexes)=$4::jsonb AND
      NOT EXISTS(SELECT 1 FROM relations r JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid WHERE a.attnum>0 AND (a.attidentity<>'' OR a.attgenerated<>'')) AND
      NOT EXISTS(SELECT 1 FROM relations r JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid JOIN pg_catalog.pg_type ty ON ty.oid=a.atttypid WHERE a.attnum>0 AND NOT a.attisdropped AND a.attcollation<>ty.typcollation) AND
      NOT EXISTS(SELECT 1 FROM relations r JOIN pg_catalog.pg_constraint c ON c.conrelid=r.oid WHERE NOT c.convalidated OR c.condeferrable OR c.condeferred) AND
      NOT EXISTS(SELECT 1 FROM relations r JOIN pg_catalog.pg_index i ON i.indrelid=r.oid WHERE NOT i.indisvalid OR NOT i.indisready OR NOT i.indislive)
      THEN 1 ELSE 0 END) AS shape_ok`,[schema,JSON.stringify(shape.columns),JSON.stringify(shape.constraints),JSON.stringify(shape.indexes)]);
  async function run(ops,{empty=false,mutations=false}={}){
    if(await authorize(identity)!==true)throw Error('Recovery target not authorized');
    if(!Array.isArray(ops)||ops.length<1||ops.length>94)throw Error('Invalid recovery batch');
    if(!empty)restrictedOperations('postgres',ops,{mutations});
    // Qualification and ONLY prevent walking inheritance children. Recheck
    // the catalog under exclusive relation locks before any target DML.
    const pre=empty?[isolation,path,gate(true)]:[isolation,path,gate(false),lock,gate(false),verifyShape];
    const result=await runAtomic([...pre,...ops]);
    const ok=v=>v===1||v==='1';
    if(!Array.isArray(result)||result.length!==ops.length+pre.length||!ok(result[2]?.[0]?.isolated)||(!empty&&(!ok(result[4]?.[0]?.isolated)||!ok(result[5]?.[0]?.shape_ok))))throw Error('Recovery target unconfirmed');
    return result.slice(pre.length);
  }
  const target=Object.freeze({provider:'postgres',run:ops=>run(ops)});
  guardedTargets.set(target,{identity,mirrorRun:ops=>run(ops,{mutations:true})});
  async function initialize(){
    // Only an empty dedicated schema may be initialized. Never use IF NOT
    // EXISTS; concurrent provisioners or unexpected objects fail atomically.
    await run([...provision(),...postgresRecoveryMigration()],{empty:true});
    const read=await inspect(target);
    if(read.token!=='new')throw Error('Recovery provisioning unverified');
    return {schema,initialized:true,eligible:false};
  }
  return {target,initialize,identity};
}
// SQLite recovery destinations must be existing, separately authorized
// shadow databases. The guard aborts the entire batch before mutations if
// local writer fencing exists, marker is missing, or a trigger could modify
// application rows. No provisioning or writer-ticket access is exposed.
function createSqliteRecoveryTarget({provider,runAtomic,authorize}={}){
  if(!['d1','turso'].includes(provider)||typeof runAtomic!=='function'||typeof authorize!=='function')throw Error('Dedicated SQLite shadow required');
  const identity=Object.freeze({provider,eligible:false});
  async function run(ops,{mutations=false}={}){
    if(await authorize(identity)!==true)throw Error('Recovery target not authorized');
    if(!Array.isArray(ops)||ops.length<1||ops.length>99)throw Error('Invalid recovery batch');
    const {sqliteShadowGuard}=require('./cloud-checkpoints');
    if(typeof sqliteShadowGuard!=='function')throw Error('SQLite recovery guard unavailable');
    const guard=sqliteShadowGuard();
    const incoming=mutations&&ops[0]?.sql===guard.sql&&JSON.stringify(ops[0].params)===JSON.stringify(guard.params);
    const body=incoming?ops.slice(1):ops;
    restrictedOperations(provider,body,{mutations});
    const result=await runAtomic([guard,...body]);
    if(!Array.isArray(result)||result.length!==body.length+1||![1,'1'].includes(result[0]?.[0]?.shadow_safe))throw Error('Recovery target unconfirmed');
    return incoming?result:result.slice(1);
  }
  const target=Object.freeze({provider,run:ops=>run(ops)});
  guardedTargets.set(target,{identity,mirrorRun:ops=>run(ops,{mutations:true})});
  return {target,identity};
}
// Capture from an independently fenced SQLite source. This is a read-only
// mechanism, not a source election. Each page's guard and read execute in
// the SAME atomic batch; a failed assertion never returns the page. The
// caller must independently confirm authority and keep the source sealed
// through recovery (the target never becomes electable).
async function captureSqliteSealed({provider,runAtomic,proof,confirmSeal,budget=()=>false}={}){
  const decimal=v=>typeof v==='string'&&/^(0|[1-9]\d{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
  if(!['d1','turso'].includes(provider)||typeof runAtomic!=='function'||typeof confirmSeal!=='function'||!budget()||
    proof?.ready!==true||proof.schema!==schemaVersion||!decimal(proof.epoch)||proof.epoch==='0'||!decimal(proof.cursor)||
    typeof proof.digest!=='string'||!/^[a-f0-9]{64}$/.test(proof.digest))throw Error('Unverified SQLite source');
  const sealed=Object.freeze({ready:true,epoch:proof.epoch,cursor:proof.cursor,digest:proof.digest,schema:proof.schema});
  const {GUARD,TICKET,fenceMigration}=require('./cloud-sqlite-fence');
  const assertions=statement(`SELECT CASE WHEN EXISTS(SELECT 1 FROM ${GUARD} WHERE id=1 AND phase='frozen'
    AND CAST(epoch AS TEXT)=?1 AND CAST(revision AS TEXT)=?2 AND digest=?3) AND NOT EXISTS(SELECT 1 FROM ${TICKET})
    THEN 1 ELSE json_extract('unverified recovery source','$') END AS sealed`,[sealed.epoch,sealed.cursor,sealed.digest]);
  // Verify exact guard/ticket/trigger definitions before every page. The
  // check is part of the atomic source batch—not a separate pre-read.
  const definitions=fenceMigration().filter(op=>/^CREATE (TABLE|TRIGGER) /i.test(op.sql)).map(op=>op.sql);
  const filter=statement(`SELECT CASE WHEN (SELECT COUNT(*) FROM sqlite_schema WHERE sql IN (${definitions.map((_,i)=>'?'+(i+1)).join(',')}))=${definitions.length}
    AND (SELECT COUNT(*) FROM sqlite_schema WHERE type='trigger' AND tbl_name IN (${names.map((_,i)=>'?'+(definitions.length+i+1)).join(',')}))=${definitions.length-2}
    THEN 1 ELSE json_extract('unverified recovery fence','$') END AS schema_ok`,[...definitions,...names]);
  async function confirm(){
    if(!budget())throw Error('Replica budget reserved');
    if(await confirmSeal(sealed)!==true)throw Error('Seal changed');
  }
  const source={provider,async run(ops){
    await confirm();
    const result=await runAtomic([assertions,filter,...ops]);
    const ok=value=>value===1||value==='1';
    if(!Array.isArray(result)||result.length!==ops.length+2||!ok(result[0]?.[0]?.sealed)||!ok(result[1]?.[0]?.schema_ok))throw Error('SQLite source unconfirmed');
    return result.slice(2);
  }};
  // inventory validates the portable schema, canonical content, pagination and
  // bounds. No application-row writes occur during capture.
  const data=await inventory(source,budget);
  if(data.digest!==sealed.digest)throw Error('Source mismatch');
  await source.run([statement('SELECT 1 AS final_check')]);
  await confirm();
  return {proof:sealed,data};
}
// Copies a previously sealed, independently confirmed portable snapshot.
// A captured inventory is structurally revalidated by mirror before writes;
// confirm must still verify authoritative generation during each batch.
// No target provisioning, lease changes, or promotion is performed here.
async function recoverPortable({capture,confirm,target,authorizeTarget,budget=()=>false,progress=()=>{}}={}){
  if(typeof capture!=='function'||typeof confirm!=='function'||typeof authorizeTarget!=='function'||
    !target||!['postgres','d1','turso'].includes(target.provider)||typeof target.run!=='function'||
    !guardedTargets.has(target)||!budget())throw Error('Recovery not authorized');
  const {identity,mirrorRun}=guardedTargets.get(target);
  const authorized=async()=>{if(await authorizeTarget(identity)!==true)throw Error('Recovery target not authorized');};
  await authorized();
  const saved=await capture();
  const original=saved?.proof;
  if(!original||original.schema!==schemaVersion||original.ready!==true||!saved.data||saved.data.digest!==original.digest)throw Error('Unverified recovery source');
  const authority=Object.freeze({ready:true,epoch:original.epoch,cursor:original.cursor,schema:original.schema,digest:original.digest});
  // Bound the target separately; this additional gate prevents continued
  // copying after an owner authorization is revoked during a rehearsal.
  const bounded={provider:target.provider,run:async ops=>{
    if(!budget())throw Error('Replica budget reserved');
    await authorized();
    return mirrorRun(ops);
  }};
  const result=await mirror({sourceInventory:saved.data,target:bounded,proof:authority,confirm:()=>confirm(authority),budget,progress});
  if(result.eligible!==false||result.digest!==authority.digest)throw Error('Recovery unconfirmed');
  return {...result,provider:target.provider,mode:'shadow_recovery',eligible:false};
}
module.exports={postgresRecoveryMigration,createPostgresRecoveryTarget,createSqliteRecoveryTarget,captureSqliteSealed,recoverPortable,inventory};
