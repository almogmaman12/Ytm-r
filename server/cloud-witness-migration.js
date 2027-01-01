'use strict';
// ISOLATED MIGRATION BRIDGE EXPERIMENT. No production transport, bootstrap,
// authority fallback, writer activation, database routing or rollback API.
// Existing witness row must already exist and be read with primary semantics.
const {randomBytes}=require('node:crypto');
const {schemas,schemaVersion}=require('./cloud-portable');
const names=['Neon','Supabase'],tableCount=Object.keys(schemas).length;
const i64=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>0;
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const nextEpoch=x=>String(BigInt(x)+1n);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function parse(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>32768)throw Error('Witness unavailable');
  const p=JSON.parse(raw);
  // Only the exact encoding produced by the old ledger's JSON.stringify is
  // accepted. Reject duplicate keys, extra fields and alternate encodings.
  if(JSON.stringify(p)!==raw)throw Error('Witness encoding mismatch');
  return p;
}
function legacy(raw){
  const s=parse(raw),keys=['source','epoch','ready','cursor','digest','verifiedAt','tables','history'];
  if(Object.hasOwn(s,'neonQuotaHoldAt'))keys.push('neonQuotaHoldAt');
  if(!exact(s,keys)||!names.includes(s.source)||!Number.isSafeInteger(s.epoch)||s.epoch<1||s.ready!==true||
     !i64(s.cursor)||!hex(s.digest)||!time(s.verifiedAt)||s.tables!==tableCount||
     !Array.isArray(s.history)||s.history.length>24||
     s.history.some(e=>!exact(e,['at','kind','from','to','reason'])||!time(e.at)||!names.includes(e.from)||!names.includes(e.to)||e.from===e.to||
         !['repair',e.to==='Neon'?'failback':'failover'].includes(e.kind)||typeof e.reason!=='string'||!/^[a-z][a-z0-9_]{0,63}$/.test(e.reason))||
     (Object.hasOwn(s,'neonQuotaHoldAt')&&(!time(s.neonQuotaHoldAt)||s.source!=='Supabase'))||
     (s.epoch===1&&(s.source!=='Neon'||s.history.length!==0)))throw Error('Legacy witness is not sealed');
  return s;
}
function canonical(p,s){
  if(!exact(p,['epoch','revision','digest','schema','tables'])||p.epoch!==String(s.epoch)||p.revision!==s.cursor||
     !hex(p.digest)||p.schema!==schemaVersion||p.tables!==tableCount)throw Error('Canonical seal mismatch');
  return {epoch:p.epoch,revision:p.revision,digest:p.digest,schema:p.schema,tables:p.tables};
}
function canonicalPair(e,s){
  if(!exact(e,names))throw Error('Both guards required');
  const results=names.map(name=>{
    const v=e[name],native=v?.legacy;
    if(!exact(v,['legacy','portable'])||!exact(native,['epoch','revision','digest','phase'])||
       native.epoch!==String(s.epoch)||native.revision!==s.cursor||native.digest!==s.digest||
       native.phase!==(name===s.source?'frozen':'standby'))throw Error('Native guard mismatch');
    return canonical(v.portable,s);
  });
  if(!same(results[0],results[1]))throw Error('Canonical digest disagreement');
  return results[0];
}
function v2(raw){
  const s=parse(raw);
  if(!exact(s,['version','mode','source','epoch','ready','legacyBody','portable','migrationId','createdAt'])||
     s.version!==2||s.mode!=='migration_read_only'||s.ready!==false||!hex(s.migrationId)||!time(s.createdAt))throw Error('Invalid migration witness');
  const prior=legacy(s.legacyBody),p=canonical(s.portable,prior);
  // The epoch STRING and absent top-level legacy digest/cursor intentionally
  // cause the real v1 loader to reject this body. No v2 writer authorization.
  if(!i64(s.epoch)||s.epoch!==nextEpoch(prior.epoch)||s.source!==prior.source)throw Error('Migration epoch mismatch');
  return {state:s,prior,proof:p};
}
const publicConfirmation=(s,p)=>({source:s.source,epoch:String(s.epoch),cursor:s.cursor,legacyDigest:s.digest,portableDigest:p.digest});
function createWitnessMigration({witness,withSealedPair,now=Date.now,nonce=()=>randomBytes(32).toString('hex')}={}){
  if(typeof witness?.loadRaw!=='function'||typeof witness?.casRaw!=='function'||typeof withSealedPair!=='function'||
     typeof now!=='function'||typeof nonce!=='function')throw Error('Isolated bridge dependencies required');
  let tail=Promise.resolve(),seenV2=null; // process high-water only, NOT rollback-proof durable retirement.
  const serial=fn=>{const r=tail.then(fn);tail=r.catch(()=>{});return r;};
  async function load(){
    const raw=await witness.loadRaw();
    if(seenV2!==null&&raw!==seenV2)throw Error('Migration witness changed');
    const p=parse(raw);
    if(p?.version===2){v2(raw);seenV2=raw;}
    return raw;
  }
  const confirmRaw=async raw=>await load()===raw;
  async function locked(raw,s,action){
    return withSealedPair(s,async evidence=>{
      const p=canonicalPair(evidence,s);
      if(!await confirmRaw(raw))throw Error('Witness changed');
      return action(p);
    },{confirmAuthority:()=>confirmRaw(raw)});
  }
  async function preview(){
    const raw=await load(),s=legacy(raw);
    return locked(raw,s,async p=>({status:'confirmation_required',...publicConfirmation(s,p),eligible:false}));
  }
  async function migrate(input){
    const keys=['confirmation','source','epoch','cursor','legacyDigest','portableDigest'];
    if(!exact(input,keys)||input.confirmation!==true)return {status:'blocked',reason:'explicit_confirmation_required',eligible:false};
    let casAttempt=false;
    try{
      const raw=await load(),s=legacy(raw);
      return await locked(raw,s,async p=>{
        const target=publicConfirmation(s,p);
        if(!Object.keys(target).every(k=>target[k]===input[k]))return {status:'blocked',reason:'stale_confirmation',eligible:false};
        const id=nonce(),at=now();
        if(!hex(id)||!time(at))throw Error('Invalid migration metadata');
        const candidate=JSON.stringify({version:2,mode:'migration_read_only',source:s.source,
          epoch:nextEpoch(s.epoch),ready:false,legacyBody:raw,portable:p,migrationId:id,createdAt:at});
        v2(candidate);
        if(!await confirmRaw(raw))throw Error('Witness changed');
        casAttempt=true;
        // Exactly one CAS. Any missing/negative ACK is resolved only by an
        // independent primary read of the exact candidate, never a retry.
        try{await witness.casRaw(raw,candidate);}catch{}
        if(!await confirmRaw(candidate))throw Error('Migration unconfirmed');
        return {status:'migrated_read_only',source:s.source,epoch:nextEpoch(s.epoch),eligible:false};
      });
    }catch{return {status:casAttempt?'unconfirmed':'blocked',reason:casAttempt?'migration_unconfirmed':'verification_required',eligible:false};}
  }
  async function boot(){
    const raw=await load(),parsed=parse(raw);
    if(parsed?.version!==2){
      const s=legacy(raw);
      return locked(raw,s,async()=>({status:'legacy_read_only',source:s.source,epoch:String(s.epoch),eligible:false}));
    }
    const {state,prior,proof}=v2(raw);
    return locked(raw,prior,async p=>{
      if(!same(p,proof))throw Error('Migration canonical data changed');
      return {status:'migration_read_only',source:state.source,epoch:state.epoch,eligible:false};
    });
  }
  // Deliberately no authority/writer/election/activation/rollback methods.
  return Object.freeze({preview:()=>serial(preview),migrate:i=>serial(()=>migrate(i)),boot:()=>serial(boot),eligible:false});
}
// Strict read-only predecessor parser is shared with the production ledger's
// passive observation seam. Exporting it does not expose a migration writer.
module.exports={createWitnessMigration,parseMigrationWitness:v2,parseSealedLegacyWitness:legacy};
