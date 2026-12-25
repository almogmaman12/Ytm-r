'use strict';
// Fixture-only capture for a reviewed authority migration. No connection,
// schema changes, activation, automatic authority fallback or raw client SQL.
const {verify,schemaOf}=require('./cloud-postgres');
const {inventory}=require('./cloud-checkpoints');
const {schemas,schemaVersion}=require('./cloud-portable');
const {isDeepStrictEqual}=require('node:util');
const names=Object.freeze(Object.keys(schemas).sort());
const providers=Object.freeze(['Neon','Supabase']);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const i64=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const guardSql='SELECT epoch::text AS epoch,revision::text AS revision,phase,digest FROM ytmr_writer_guard WHERE id=1 FOR UPDATE';
// The legacy digest hashes native PostgreSQL JSONB text and native schema
// strings. It is not the portable row digest and must never be overwritten
// with the portable digest. Retain independent proofs for both.
function validateLegacy(legacy){
  if(!legacy||legacy.ready!==true||!providers.includes(legacy.source)||
     !Number.isSafeInteger(legacy.epoch)||legacy.epoch<1||!i64(legacy.cursor)||
     !hex(legacy.digest)||legacy.tables!==names.length||
     !Number.isSafeInteger(legacy.verifiedAt)||legacy.verifiedAt<=0)throw Error('Invalid legacy seal');
  return structuredClone(legacy);
}
async function exactGuard(q,legacy,provider){
  const rows=await q(guardSql),row=rows[0];
  if(rows.length!==1||!i64(row?.epoch)||!i64(row?.revision)||
     row.epoch!==String(legacy.epoch)||row.revision!==legacy.cursor||row.digest!==legacy.digest||
     row.phase!==(provider===legacy.source?'frozen':'standby'))throw Error('Legacy guard mismatch');
  return Object.freeze({epoch:row.epoch,revision:row.revision,digest:row.digest,phase:row.phase});
}
// Exact catalog evidence for the reviewed legacy guard created by
// cloud-postgres.js endpoint.init(). This proof is intentionally narrow:
// an unknown PostgreSQL catalog/role/schema requires separate qualification.
// It is not protection against an administrator changing executable DDL
// concurrently outside the trusted deployment boundary.
const reviewedGuardBody="\n        BEGIN\n          IF EXISTS (SELECT FROM ytmr_writer_guard WHERE id=1 AND phase='copying') THEN RETURN NULL; END IF;\n          UPDATE ytmr_writer_guard SET revision=revision+1,digest=''\n            WHERE id=1 AND phase='active' AND epoch::text=current_setting('ytmr.writer_epoch',true);\n          IF NOT FOUND THEN RAISE EXCEPTION 'fenced' USING ERRCODE='P0001'; END IF;\n          RETURN NULL;\n        END ";
const guardColumns=[['id','integer'],['epoch','bigint'],['phase','text'],['revision','bigint'],['digest','text']];
async function guardDefinition(q){
  // Shared lock prevents additional guard rows and incompatible table DDL
  // during this fixture verification. Transaction-local retirement UPDATE
  // is allowed under our own lock, not through an external writer.
  await q('LOCK TABLE ytmr_writer_guard IN SHARE MODE');
  const definitions=await q(`SELECT p.prosrc,p.proconfig,p.prokind,p.pronargs,p.prosecdef,p.proleakproof,
      p.provolatile,p.proparallel,p.proretset,l.lanname,p.prorettype::regtype::text AS return_type,
      pg_get_userbyid(p.proowner) AS owner,current_user AS session_role,n.nspname AS schema_name
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
    WHERE p.proname='ytmr_guard_write' AND n.nspname=current_schema()`);
  const f=definitions[0];
  if(definitions.length!==1||!['public','ytmr_live'].includes(f.schema_name)||f.prosrc!==reviewedGuardBody||
     !isDeepStrictEqual(f.proconfig,['search_path='+f.schema_name+', pg_catalog'])||
     f.prokind!=='f'||f.pronargs!==0||f.prosecdef!==false||f.proleakproof!==false||
     f.provolatile!=='v'||f.proparallel!=='u'||f.proretset!==false||f.lanname!=='plpgsql'||f.return_type!=='trigger'||
     typeof f.owner!=='string'||f.owner!==f.session_role)throw Error('Legacy guard function mismatch');
  const relations=await q(`SELECT c.relkind,c.relpersistence,c.relispartition,c.relrowsecurity,c.relforcerowsecurity,
      c.relhasrules,c.relhassubclass,pg_get_userbyid(c.relowner) AS owner,n.nspname AS schema_name,
      NOT EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS no_inheritance,
      NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid) AS no_triggers,
      NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.confrelid=c.oid) AS no_references
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.oid='ytmr_writer_guard'::regclass AND n.nspname=current_schema()`);
  const r=relations[0];
  if(relations.length!==1||r.schema_name!==f.schema_name||r.owner!==f.owner||
     r.relkind!=='r'||r.relpersistence!=='p'||r.relispartition!==false||r.relrowsecurity!==false||
     r.relforcerowsecurity!==false||r.relhasrules!==false||r.relhassubclass!==false||
     r.no_inheritance!==true||r.no_triggers!==true||r.no_references!==true)throw Error('Legacy guard relation mismatch');
  const columns=await q(`SELECT a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) AS type,
       a.attnotnull,a.atthasdef,a.attidentity,a.attgenerated,a.attisdropped
     FROM pg_attribute a WHERE a.attrelid='ytmr_writer_guard'::regclass AND a.attnum>0 ORDER BY a.attnum`);
  if(columns.length!==guardColumns.length||columns.some((c,i)=>c.attnum!==i+1||c.attname!==guardColumns[i][0]||
    c.type!==guardColumns[i][1]||c.attnotnull!==true||c.atthasdef!==false||c.attidentity!==''||
    c.attgenerated!==''||c.attisdropped!==false))throw Error('Legacy guard columns mismatch');
  const constraints=await q(`SELECT pg_get_constraintdef(oid) AS definition,contype,condeferrable,condeferred,convalidated
    FROM pg_constraint WHERE conrelid='ytmr_writer_guard'::regclass`);
  const expected=constraints.filter(c=>c.contype==='n').length?
    ['PRIMARY KEY (id)',...guardColumns.map(([name])=>'NOT NULL '+name)]:['PRIMARY KEY (id)'];
  // PostgreSQL versions before v18 do not list column NOT NULL constraints
  // in pg_constraint; pg_attribute above checks nullability on all versions.
  if(constraints.length!==expected.length||constraints.some(c=>!expected.includes(c.definition)||
     c.contype!==(c.definition==='PRIMARY KEY (id)'?'p':'n')||c.condeferrable!==false||
     c.condeferred!==false||c.convalidated!==true)||new Set(constraints.map(c=>c.definition)).size!==expected.length)
    throw Error('Legacy guard constraints mismatch');
  const indexes=await q(`SELECT indkey::text AS keys,indisvalid,indisready,indislive,indisprimary,indisunique,
      indnkeyatts,indnatts,indpred IS NULL AS no_pred,indexprs IS NULL AS no_expr
    FROM pg_index WHERE indrelid='ytmr_writer_guard'::regclass`);
  if(indexes.length!==1||!isDeepStrictEqual(indexes[0],{keys:'1',indisvalid:true,indisready:true,indislive:true,
      indisprimary:true,indisunique:true,indnkeyatts:1,indnatts:1,no_pred:true,no_expr:true}))
    throw Error('Legacy guard index mismatch');
  const singleton=await q('SELECT count(*)::int AS n FROM ytmr_writer_guard');
  if(singleton.length!==1||singleton[0].n!==1)throw Error('Legacy guard singleton mismatch');
}
async function guardedShape(q){
  await guardDefinition(q);
  const shape=await schemaOf(q);
  if(shape.length!==names.length||shape.some((row,i)=>row.name!==names[i]||!row.guarded||
    row.key_columns!==schemas[row.name].keys.join(',')))throw Error('Legacy schema/fence mismatch');
  // Legacy schemaOf checks trigger name/function and enabled status. Also
  // prove statement-level BEFORE INSERT/UPDATE/DELETE/TRUNCATE semantics.
  const triggers=await q(`SELECT c.relname AS name,t.tgtype::integer AS kind,t.tgenabled AS enabled,
      t.tgnargs::integer AS args,t.tgqual IS NULL AS unconditional
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND t.tgname='ytmr_fence'`);
  if(triggers.length!==names.length||names.some(name=>!triggers.some(row=>row.name===name&&
    row.kind===62&&row.enabled==='O'&&row.args===0&&row.unconditional===true)))throw Error('Legacy trigger coverage mismatch');
}
function createPgBridgeCapture({db,loadLegacy,budget=()=>true}={}){
  if(!providers.every(name=>typeof db?.[name]?.transaction==='function')||
     typeof loadLegacy!=='function'||typeof budget!=='function')throw Error('Fixture PG boundary required');
  let busy=false;
  const bounded=q=>async(sql,params)=>{if(!budget())throw Error('Replica budget reserved');return q(sql,params);};
  async function capture(q,legacy,provider){
    const local=await exactGuard(q,legacy,provider);
    // Lock rows and known data tables. SHARE locks prevent a concurrent
    // writer or DDL from changing the inventory during capture. A lock
    // timeout/deadlock aborts this entire read; never retry across doubt.
    await q('LOCK TABLE '+names.map(name=>'"'+name+'"').join(', ')+' IN SHARE MODE');
    await guardedShape(q);
    await verify(q,legacy);
    const snapshot=await inventory({provider:'postgres',run:async ops=>{
      if(!ops.every(op=>/^SELECT\b/i.test(op.sql)))throw Error('Non-read snapshot operation');
      const results=[];
      for(const op of ops)results.push(await q(op.sql,op.params));
      return results;
    }},budget);
    const actual=await exactGuard(q,legacy,provider);
    if(!isDeepStrictEqual(local,actual))throw Error('Legacy guard changed');
    return Object.freeze({legacy:local,portable:Object.freeze({epoch:local.epoch,revision:local.revision,
      digest:snapshot.digest,schema:schemaVersion,tables:names.length})});
  }
  async function withSealedPair(input,callback,{confirmAuthority}={}){
    if(busy||typeof callback!=='function'||confirmAuthority!==undefined&&typeof confirmAuthority!=='function')throw Error('Pair capture unavailable');
    const legacy=validateLegacy(input),confirm=confirmAuthority|| (async()=>isDeepStrictEqual(await loadLegacy(),legacy));busy=true;
    try{
      if(!budget())throw Error('Replica budget reserved');
      if(await confirm()!==true)throw Error('Legacy witness changed');
      // Both transactions and both row/table locks are held while the
      // caller performs its reviewed single-authority migration CAS.
      // Never assume a commit result after a transport failure.
      return await db.Neon.transaction(async neon=>db.Supabase.transaction(async supabase=>{
        // Fixed lock order across all bridge callers; no reverse-order retry.
        const n=bounded(neon),p=bounded(supabase);
        const first=await capture(n,legacy,'Neon');
        const second=await capture(p,legacy,'Supabase');
        if(!isDeepStrictEqual(first.portable,second.portable))throw Error('Portable pair disagrees');
        if(!budget())throw Error('Replica budget reserved');
        if(await confirm()!==true)throw Error('Legacy witness changed');
        const evidence=Object.freeze({Neon:first,Supabase:second});
        const result=await callback(evidence);
        // The callback may have performed the witness CAS. Verify local
        // guard readback only; never restore an earlier witness or retry.
        await exactGuard(n,legacy,'Neon');await exactGuard(p,legacy,'Supabase');
        return result;
      }));
    }finally{busy=false;}
  }
  return Object.freeze({withSealedPair});
}
// Preserve named transaction compatibility by delegating to the existing
// authority-serialized legacy router rather than adding a second PG writer.
// New authority mode must implement its own reviewed fence and dispatch.
function legacyNamed(router,track){
  if(typeof router?.named!=='function')throw Error('Legacy named boundary required');
  return router.named(track);
}
module.exports={createPgBridgeCapture,legacyNamed,guardedShape};
