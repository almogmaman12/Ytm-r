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
async function guardedShape(q){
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
      if(await confirm()!==true)throw Error('Legacy witness changed');
      // Both transactions and both row/table locks are held while the
      // caller performs its reviewed single-authority migration CAS.
      // Never assume a commit result after a transport failure.
      return await db.Neon.transaction(async neon=>db.Supabase.transaction(async supabase=>{
        // Fixed lock order across all bridge callers; no reverse-order retry.
        const first=await capture(neon,legacy,'Neon');
        const second=await capture(supabase,legacy,'Supabase');
        if(!isDeepStrictEqual(first.portable,second.portable))throw Error('Portable pair disagrees');
        if(await confirm()!==true)throw Error('Legacy witness changed');
        const evidence=Object.freeze({Neon:first,Supabase:second});
        const result=await callback(evidence);
        // The callback may have performed the witness CAS. Verify local
        // guard readback only; never restore an earlier witness or retry.
        await exactGuard(neon,legacy,'Neon');await exactGuard(supabase,legacy,'Supabase');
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
module.exports={createPgBridgeCapture,legacyNamed};
