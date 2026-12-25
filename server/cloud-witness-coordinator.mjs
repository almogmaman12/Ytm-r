// Isolated protocol experiment ONLY. Never use this module to initialize a
// missing production witness or create a second authority namespace.
import {createHash,randomBytes} from 'node:crypto';
import portable from './cloud-portable.js';
import {checkTransition} from './cloud-witness-journal.mjs';
const {schemaVersion,schemas}=portable;
const TABLES=Object.keys(schemas).length;
const MAX=9223372036854775807n;
const LEGACY=['Neon','Supabase'];
const NAMES=['Neon','Supabase','Cloudflare D1','Turso'];
const PHASES=['migration_read_only','retired_read_only','pending','active','sealed'];
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=MAX;
const add=x=>{if(!int(x)||BigInt(x)>=MAX)throw Error('Monotonic counter exhausted');return String(BigInt(x)+1n);};
const gt=(a,b)=>BigInt(a)>BigInt(b);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const cpFields=['revision','digest','schema','tables'];
function checkpoint(p){
  if(!exact(p,cpFields)||!int(p.revision)||!hex(p.digest)||p.schema!==schemaVersion||p.tables!==TABLES)throw Error('Checkpoint invalid');
  return p;
}
function receipt(r,namespace,legacy){
  if(!exact(r,['namespace','migrationId','legacyWitnessDigest','migrationWitnessDigest','retiredWitnessDigest','legacySource','legacyEpoch','retiredEpoch','checkpoint','floors'])||
      r.namespace!==namespace||r.migrationId!==legacy.migrationId||r.legacyWitnessDigest!==legacy.witnessDigest||r.migrationWitnessDigest!==legacy.migrationWitnessDigest||r.retiredWitnessDigest!==legacy.retiredWitnessDigest||
      r.legacySource!==legacy.source||r.legacyEpoch!==legacy.epoch||r.retiredEpoch!==add(legacy.epoch)||
      !eq(checkpoint(r.checkpoint),legacy.checkpoint)||!exact(r.floors,LEGACY))throw Error('Retirement receipt mismatch');
  for(const name of LEGACY){
    const floor=r.floors[name];
    if(!exact(floor,['epoch','phase','checkpointDigest','proofDigest'])||floor.epoch!==r.retiredEpoch||
      floor.phase!=='retired_v2:'+legacy.migrationId||floor.checkpointDigest!==legacy.checkpoint.digest||!hex(floor.proofDigest))
      throw Error('Legacy retirement floor missing');
  }
  return r;
}
function parse(raw,namespace){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>16_384)throw Error('Existing witness unavailable');
  const s=JSON.parse(raw);
  if(JSON.stringify(s)!==raw||!exact(s,['version','namespace','index','phase','epoch','owner','legacy','retirement','checkpoint','transfer'])||
      s.version!==3||s.namespace!==namespace||!int(s.index)||!int(s.epoch)||s.epoch==='0'||!PHASES.includes(s.phase))
    throw Error('Witness malformed');
  const l=s.legacy;
  if(!exact(l,['migrationId','witnessDigest','migrationWitnessDigest','retiredWitnessDigest','source','epoch','checkpoint'])||
      !hex(l.migrationId)||!hex(l.witnessDigest)||!hex(l.migrationWitnessDigest)||!hex(l.retiredWitnessDigest)||!LEGACY.includes(l.source)||!int(l.epoch)||l.epoch==='0')
    throw Error('Legacy migration mismatch');
  checkpoint(l.checkpoint);checkpoint(s.checkpoint);
  if(s.phase==='migration_read_only'){
    if(s.epoch!==add(l.epoch)||s.owner!==null||s.retirement!==null||s.transfer!==null||!eq(l.checkpoint,s.checkpoint))
      throw Error('Read-only migration tuple changed');
  }else{
    receipt(s.retirement,namespace,l);
    if(s.phase==='retired_read_only'){
      if(s.epoch!==s.retirement.retiredEpoch||s.owner!==null||s.transfer!==null||!eq(s.checkpoint,l.checkpoint))
        throw Error('Retired tuple changed');
    }else{
      const t=s.transfer;
      if(!NAMES.includes(s.owner)||!exact(t,['id','from','target','priorEpoch','checkpoint'])||
        !hex(t.id)||(t.from!==null&&!NAMES.includes(t.from))||t.target!==s.owner||!int(t.priorEpoch)||
        add(t.priorEpoch)!==s.epoch||gt(s.retirement.retiredEpoch,t.priorEpoch))
        throw Error('Transfer tuple changed');
      checkpoint(t.checkpoint);
      if(s.phase==='pending'||s.phase==='active'){
        if(!eq(t.checkpoint,s.checkpoint))throw Error('Pending checkpoint changed');
      }else if(gt(t.checkpoint.revision,s.checkpoint.revision))throw Error('Sealed revision rollback');
    }
  }
  return s;
}
function next(s,patch){return {...s,...patch,index:add(s.index)};}
function monotonic(prev,next){
  if(prev.namespace!==next.namespace||!eq(prev.legacy,next.legacy)||
    (prev.retirement&&!eq(prev.retirement,next.retirement))||
    gt(prev.index,next.index)||gt(prev.epoch,next.epoch)||gt(prev.checkpoint.revision,next.checkpoint.revision))throw Error('Authority rollback');
  if(prev.index===next.index&&!eq(prev,next))throw Error('Conflicting equal-index authority');
  if(prev.epoch===next.epoch&&prev.transfer&&!eq(prev.transfer,next.transfer))throw Error('Conflicting equal-epoch transfer');
  const rank={migration_read_only:0,retired_read_only:1,pending:2,active:3,sealed:4};
  if(prev.epoch===next.epoch&&rank[next.phase]<rank[prev.phase])throw Error('Authority phase rollback');
}
function transferred(s,g){
  const r=g?.receipt;
  return r&&exact(r,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpointDigest','revision'])&&
    r.namespace===s.namespace&&r.migrationId===s.legacy.migrationId&&r.epoch===s.epoch&&r.transferId===s.transfer.id&&
    r.target===s.owner&&r.priorEpoch===s.transfer.priorEpoch&&r.checkpointDigest===s.transfer.checkpoint.digest&&
    r.revision===s.transfer.checkpoint.revision;
}
function inspectActive(s,g){
  if(!g||g.phase!=='active'||g.epoch!==s.epoch||!int(g.revision)||gt(s.checkpoint.revision,g.revision)||!transferred(s,g))
    throw Error('Active fence not independently confirmed');
}
function inspectSealed(g,epoch,p){
  if(!g||!['standby','frozen'].includes(g.phase)||g.epoch!==epoch||g.revision!==p.revision||g.digest!==p.digest)
    throw Error('Sealed candidate mismatch');
}
function activationClaim(s){
  return Object.freeze({namespace:s.namespace,migrationId:s.legacy.migrationId,epoch:s.epoch,transferId:s.transfer.id,
    target:s.owner,priorEpoch:s.transfer.priorEpoch,checkpoint:structuredClone(s.transfer.checkpoint)});
}
function blocked(reason){return {status:'protected',reason,productionEligible:false};}
const required='isolated-strong-cas-durable-no-restore';
// Read-only revalidation for an exact durable journal proposal; never elects
// a different target or mutates any provider. Dependencies remain fixtures.
export function createPendingVerifier({namespace,adapters,verifyRetirement}={}){
  if(!hex(namespace)||typeof verifyRetirement!=='function'||!adapters||Object.keys(adapters).some(n=>!NAMES.includes(n))||Object.values(adapters).some(a=>a?.transport!==required||!['inspect','verifySeal'].every(k=>typeof a[k]==='function')))throw Error('Isolated proof dependencies required');
  const digestRaw=raw=>createHash('sha256').update(raw).digest('hex');
  async function sealed(name,epoch,p,phase,receiptState=null){
    const a=adapters[name];if(!a)throw Error('Fixture provider unavailable');
    const check=g=>{inspectSealed(g,epoch,p);if(g.phase!==phase||receiptState&&!transferred(receiptState,g))throw Error('Exact pending seal not confirmed');};
    check(await a.inspect());if(await a.verifySeal(epoch,structuredClone(p))!==true)throw Error('Complete seal not verified');check(await a.inspect());
  }
  return async function verifyPending(proposal){try{
    if(!exact(proposal,['namespace','before','after','beforeDigest','afterDigest'])||proposal.namespace!==namespace||typeof proposal.before!=='string'||typeof proposal.after!=='string'||digestRaw(proposal.before)!==proposal.beforeDigest||digestRaw(proposal.after)!==proposal.afterDigest)return false;
    checkTransition(proposal.before,proposal.after,namespace);const old=parse(proposal.before,namespace),next=parse(proposal.after,namespace);
    switch(old.phase+'>'+next.phase){
      case 'migration_read_only>retired_read_only':
        return eq(receipt(await verifyRetirement(structuredClone(old)),namespace,old.legacy),next.retirement);
      case 'retired_read_only>pending':case 'sealed>pending':
        await sealed(next.owner,old.epoch,old.checkpoint,next.owner===old.owner?'frozen':'standby',next.owner===old.owner?old:null);return true;
      case 'pending>active':{
        const a=adapters[next.owner];if(!a)return false;inspectActive(next,await a.inspect());return true;
      }
      case 'active>sealed':
        await sealed(old.owner,next.epoch,next.checkpoint,'frozen',old);return true;
      default:return false;
    }
  }catch{return false;}};
}

// witness and adapter claims below are explicit contract assumptions, never a
// claim of qualification for any production provider. Provide fixtures only.
export function createCoordinator({namespace,witness,adapters,verifyRetirement,id=()=>randomBytes(32).toString('hex')}){
  if(!hex(namespace)||witness?.namespace!==namespace||witness?.transport!==required||
    typeof witness.read!=='function'||typeof witness.cas!=='function'||typeof verifyRetirement!=='function'||
    !adapters||Object.keys(adapters).some(k=>!NAMES.includes(k))||
    Object.values(adapters).some(a=>a?.transport!==required||!['inspect','verifySeal','activate','freeze'].every(k=>typeof a[k]==='function')))
    throw Error('Isolated qualified-contract dependencies required');
  let tail=Promise.resolve(),seen=null;
  function serial(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p;}
  async function live(){
    const raw=await witness.read(),state=parse(raw,namespace);
    if(seen)monotonic(seen,state);
    seen=state;
    return {raw,state};
  }
  async function confirm(previous){
    const observed=await live();
    if(observed.raw!==previous.raw)throw Error('Authority changed');
    return observed;
  }
  async function advance(previous,state){
    parse(JSON.stringify(state),namespace);monotonic(previous.state,state);
    const encoded=JSON.stringify(state);
    // Only exact CAS on the single witness; uncertain outcome requires
    // exact authoritative readback, never speculative next-state execution.
    try{await witness.cas(previous.raw,encoded);}catch{}
    const got=await live();
    if(got.raw!==encoded)throw Error('Authority transition unconfirmed');
    return got;
  }
  function provider(name){
    if(!Object.hasOwn(adapters,name))throw Error('Qualified fixture provider unavailable');
    return adapters[name];
  }
  async function verifySealed(target,epoch,p,phase=null,receiptState=null){
    const a=provider(target),check=g=>{inspectSealed(g,epoch,p);if(phase&&g.phase!==phase||receiptState&&!transferred(receiptState,g))throw Error('Exact pending seal not confirmed');};
    check(await a.inspect());
    if(await a.verifySeal(epoch,structuredClone(p))!==true)throw Error('Complete seal proof unavailable');
    check(await a.inspect());
  }
  async function retirement(){
    let previous;
    try{
      previous=await live();
      const s=previous.state;
      if(s.phase==='retired_read_only')return {status:'retired_read_only',productionEligible:false};
      if(s.phase!=='migration_read_only')return blocked('migration_state_required');
      // Trusted verifier must inspect the exact same-row migration and both
      // legacy durable post-retirement floors. Inputs cannot supply a receipt.
      const r=receipt(await verifyRetirement(structuredClone(s)),namespace,s.legacy);
      await confirm(previous);
      const out=await advance(previous,next(s,{phase:'retired_read_only',epoch:r.retiredEpoch,retirement:r}));
      return {status:out.state.phase,retirementProof:hash(r),productionEligible:false};
    }catch{return blocked('retirement_unverified');}
  }
  async function begin(target,expectedRaw,stillEligible){
    try{
      let previous=await live(),s=previous.state;
      if(expectedRaw!==undefined&&previous.raw!==expectedRaw)return blocked('authority_changed');
      if(!['retired_read_only','sealed'].includes(s.phase))return blocked('sealed_authority_required');
      await verifySealed(target,s.epoch,s.checkpoint,target===s.owner?'frozen':'standby',target===s.owner?s:null);
      await confirm(previous);
      if(stillEligible!==undefined&&(typeof stillEligible!=='function'||stillEligible()!==true))return blocked('candidate_evidence_stale');
      const nonce=id();if(!hex(nonce))throw Error('Transfer nonce invalid');
      const t={id:nonce,from:s.owner,target,priorEpoch:s.epoch,checkpoint:structuredClone(s.checkpoint)};
      previous=await advance(previous,next(s,{phase:'pending',epoch:add(s.epoch),owner:target,transfer:t}));
      return {status:previous.state.phase,owner:target,epoch:previous.state.epoch,productionEligible:false};
    }catch{return blocked('transfer_unconfirmed');}
  }
  async function resume(expectedRaw){
    try{
      const previous=await live(),s=previous.state;
      if(expectedRaw!==undefined&&previous.raw!==expectedRaw)return blocked('authority_changed');
      if(s.phase!=='pending')return blocked('pending_transfer_required');
      const a=provider(s.owner);let g=await a.inspect();
      if(g?.phase==='active'){
        // Lost activation acknowledgement or concurrent recovery: accept
        // only the exact local atomic activation receipt.
        inspectActive(s,g);
      }else{
        await verifySealed(s.owner,s.transfer.priorEpoch,s.checkpoint);
        await confirm(previous);
        try{await a.activate(activationClaim(s));}catch{}
        g=await a.inspect();inspectActive(s,g);
      }
      await confirm(previous);
      const out=await advance(previous,next(s,{phase:'active'}));
      return {status:out.state.phase,owner:s.owner,epoch:s.epoch,productionEligible:false};
    }catch{return blocked('activation_unconfirmed');}
  }
  async function startup(){
    try{
      const previous=await live(),s=previous.state;
      // No legacy reads after a verified retirement transition. A dirty
      // active writer may recover ONLY itself, never a different candidate.
      if(s.phase==='active'){
        inspectActive(s,await provider(s.owner).inspect());await confirm(previous);
        return {status:'active_fixture_verified',owner:s.owner,epoch:s.epoch,productionEligible:false};
      }
      if(s.phase==='pending')return blocked('pending_transfer');
      if(s.phase==='migration_read_only')return blocked('retirement_unverified');
      return {status:s.phase==='sealed'?'sealed_report_only':s.phase,owner:s.owner,epoch:s.epoch,productionEligible:false};
    }catch{return blocked('authority_or_writer_unavailable');}
  }
  async function seal(){
    try{
      const previous=await live(),s=previous.state;
      if(s.phase!=='active')return blocked('active_writer_required');
      const a=provider(s.owner);let g=await a.inspect();
      if(g.phase==='active'){
        inspectActive(s,g);await confirm(previous);
        try{await a.freeze(activationClaim(s));}catch{}
        g=await a.inspect();
      }
      // Lost freeze ACK: permit publication only of the exact local sealed
      // epoch with this transfer receipt and independently verified digest.
      if(g.phase!=='frozen'||g.epoch!==s.epoch||!transferred(s,g)||!int(g.revision)||
         gt(s.checkpoint.revision,g.revision)||!hex(g.digest))throw Error('Freeze unconfirmed');
      const p={revision:g.revision,digest:g.digest,schema:s.checkpoint.schema,tables:s.checkpoint.tables};
      await verifySealed(s.owner,s.epoch,p);
      await confirm(previous);
      const out=await advance(previous,next(s,{phase:'sealed',checkpoint:p}));
      return {status:out.state.phase,owner:s.owner,epoch:s.epoch,productionEligible:false};
    }catch{return blocked('seal_unconfirmed');}
  }
  return Object.freeze({retire:()=>serial(retirement),begin:(target,expectedRaw,stillEligible)=>serial(()=>begin(target,expectedRaw,stillEligible)),resume:expectedRaw=>serial(()=>resume(expectedRaw)),inspectAuthority:()=>serial(async()=>structuredClone((await live()).state)),
    startup:()=>serial(startup),seal:()=>serial(seal),productionEligible:false});
}
export const isolatedTransportContract=required;
