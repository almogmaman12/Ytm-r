// Isolated protocol experiment only. No production provisioning, API clients,
// credentials, writer election or alternate authority namespace.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
const {schemaVersion,schemas}=portable;
const TABLES=Object.keys(schemas).length;
const MAX=9223372036854775807n;
const contract='isolated-strong-cas-durable-no-restore';
const phases=['migration_read_only','retired_read_only','pending','active','sealed'];
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=MAX;
const inc=x=>{if(!int(x)||BigInt(x)>=MAX)throw Error('Counter exhausted');return String(BigInt(x)+1n);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const digest=raw=>createHash('sha256').update(raw).digest('hex');
function canonical(raw,max){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw Error('Record unavailable');
  const x=JSON.parse(raw);if(JSON.stringify(x)!==raw)throw Error('Record encoding mismatch');return x;
}
function cp(p){return exact(p,['revision','digest','schema','tables'])&&int(p.revision)&&hex(p.digest)&&p.schema===schemaVersion&&p.tables===TABLES;}
function retirementMatches(r,legacy,namespace){
  if(!exact(r,['namespace','migrationId','legacyWitnessDigest','migrationWitnessDigest','retiredWitnessDigest','legacySource','legacyEpoch','retiredEpoch','checkpoint','floors'])||
    r.namespace!==namespace||r.migrationId!==legacy.migrationId||r.legacyWitnessDigest!==legacy.witnessDigest||
    r.migrationWitnessDigest!==legacy.migrationWitnessDigest||r.retiredWitnessDigest!==legacy.retiredWitnessDigest||r.legacySource!==legacy.source||
    r.legacyEpoch!==legacy.epoch||r.retiredEpoch!==inc(legacy.epoch)||!eq(r.checkpoint,legacy.checkpoint)||
    !exact(r.floors,['Neon','Supabase']))throw Error('Retirement receipt malformed');
  for(const name of ['Neon','Supabase']){
    const f=r.floors[name];
    if(!exact(f,['epoch','phase','checkpointDigest','proofDigest'])||f.epoch!==r.retiredEpoch||
      f.phase!=='retired_v2:'+legacy.migrationId||f.checkpointDigest!==legacy.checkpoint.digest||!hex(f.proofDigest))
      throw Error('Retirement floor missing');
  }
}
function authority(raw,namespace){
  const x=canonical(raw,16384);
  if(!exact(x,['version','namespace','index','phase','epoch','owner','legacy','retirement','checkpoint','transfer'])||
      x.version!==3||x.namespace!==namespace||!int(x.index)||!int(x.epoch)||x.epoch==='0'||!phases.includes(x.phase)||!cp(x.checkpoint)||
      !exact(x.legacy,['migrationId','witnessDigest','migrationWitnessDigest','retiredWitnessDigest','source','epoch','checkpoint'])||
      !hex(x.legacy.migrationId)||!hex(x.legacy.witnessDigest)||!hex(x.legacy.migrationWitnessDigest)||!hex(x.legacy.retiredWitnessDigest)||
      !['Neon','Supabase'].includes(x.legacy.source)||!int(x.legacy.epoch)||x.legacy.epoch==='0'||!cp(x.legacy.checkpoint))
    throw Error('Authority metadata invalid');
  if(x.phase==='migration_read_only'){
    if(x.epoch!==inc(x.legacy.epoch)||x.owner!==null||x.retirement!==null||x.transfer!==null||!eq(x.checkpoint,x.legacy.checkpoint))
      throw Error('Migration tuple changed');
  }else{
    retirementMatches(x.retirement,x.legacy,namespace);
    if(x.phase==='retired_read_only'){
      if(x.epoch!==x.retirement.retiredEpoch||x.owner!==null||x.transfer!==null||!eq(x.checkpoint,x.legacy.checkpoint))
        throw Error('Retired tuple changed');
    }else{
      const tr=x.transfer;
      if(!names.includes(x.owner)||!exact(tr,['id','from','target','priorEpoch','checkpoint'])||!hex(tr.id)||
        (tr.from!==null&&!names.includes(tr.from))||tr.target!==x.owner||!int(tr.priorEpoch)||inc(tr.priorEpoch)!==x.epoch||
        BigInt(tr.priorEpoch)<BigInt(x.retirement.retiredEpoch)||!cp(tr.checkpoint)||
        (x.phase==='sealed'?BigInt(tr.checkpoint.revision)>BigInt(x.checkpoint.revision):!eq(tr.checkpoint,x.checkpoint)))
        throw Error('Transfer tuple malformed');
    }
  }
  return x;
}
export function checkTransition(before,after,namespace){
  const old=authority(before,namespace),next=authority(after,namespace);
  if(next.index!==inc(old.index)||!eq(next.legacy,old.legacy)||BigInt(next.epoch)<BigInt(old.epoch)||
      BigInt(next.checkpoint.revision)<BigInt(old.checkpoint.revision))throw Error('Monotonic proposal invalid');
  if(old.retirement&&!eq(next.retirement,old.retirement))throw Error('Retirement identity changed');
  const pair=old.phase+'>'+next.phase;
  if(pair==='migration_read_only>retired_read_only'){
    const r=next.retirement;
    if(next.epoch!==old.epoch||next.epoch!==inc(old.legacy.epoch)||old.owner!==null||next.owner!==null||
      old.retirement!==null||old.transfer!==null||next.transfer!==null||!eq(next.checkpoint,old.checkpoint)||
      !exact(r,['namespace','migrationId','legacyWitnessDigest','migrationWitnessDigest','retiredWitnessDigest','legacySource','legacyEpoch','retiredEpoch','checkpoint','floors'])||
      r.namespace!==namespace||r.migrationId!==old.legacy.migrationId||r.legacyWitnessDigest!==old.legacy.witnessDigest||
      r.migrationWitnessDigest!==old.legacy.migrationWitnessDigest||r.retiredWitnessDigest!==old.legacy.retiredWitnessDigest||r.legacySource!==old.legacy.source||
      r.legacyEpoch!==old.legacy.epoch||r.retiredEpoch!==next.epoch||!eq(r.checkpoint,old.legacy.checkpoint)||
      !exact(r.floors,['Neon','Supabase']))throw Error('Retirement proposal invalid');
    for(const name of ['Neon','Supabase']){
      const f=r.floors[name];
      if(!exact(f,['epoch','phase','checkpointDigest','proofDigest'])||f.epoch!==next.epoch||
        f.phase!=='retired_v2:'+old.legacy.migrationId||f.checkpointDigest!==old.legacy.checkpoint.digest||!hex(f.proofDigest))
        throw Error('Retirement floor missing');
    }
  }else if(['retired_read_only>pending','sealed>pending'].includes(pair)){
    const tr=next.transfer;
    if(next.epoch!==inc(old.epoch)||!names.includes(next.owner)||!eq(next.checkpoint,old.checkpoint)||
      !old.retirement||!exact(tr,['id','from','target','priorEpoch','checkpoint'])||!hex(tr.id)||tr.from!==old.owner||
      tr.target!==next.owner||tr.priorEpoch!==old.epoch||!eq(tr.checkpoint,old.checkpoint))throw Error('Pending proposal invalid');
  }else if(pair==='pending>active'){
    if(next.epoch!==old.epoch||next.owner!==old.owner||!eq(next.transfer,old.transfer)||!eq(next.checkpoint,old.checkpoint))
      throw Error('Activation proposal invalid');
  }else if(pair==='active>sealed'){
    if(next.epoch!==old.epoch||next.owner!==old.owner||!eq(next.transfer,old.transfer)||
      next.checkpoint.schema!==old.checkpoint.schema||next.checkpoint.tables!==old.checkpoint.tables)
      throw Error('Seal proposal invalid');
  }else throw Error('Authority phase transition invalid');
  return {old,next};
}
function pointer(raw,namespace){
  const x=authority(raw,namespace);return {index:x.index,epoch:x.epoch,digest:digest(raw),raw};
}
function checkedPointer(p,namespace){
  if(!exact(p,['index','epoch','digest','raw'])||!int(p.index)||!int(p.epoch)||!hex(p.digest)||!eq(pointer(p.raw,namespace),p))
    throw Error('Journal pointer invalid');
  return p;
}
function journalRecord(raw,namespace){
  const j=canonical(raw,65_536);
  if(!exact(j,['version','namespace','sequence','phase','committed','proposal'])||
    j.version!==1||j.namespace!==namespace||!int(j.sequence)||!['committed','pending'].includes(j.phase))
    throw Error('Journal malformed');
  checkedPointer(j.committed,namespace);
  if(j.phase==='pending'){
    checkedPointer(j.proposal,namespace);checkTransition(j.committed.raw,j.proposal.raw,namespace);
  }else if(j.proposal!==null)throw Error('Journal proposal unexpected');
  return j;
}
function nextJournal(j,patch){return {...j,...patch,sequence:inc(j.sequence)};}
function monotonic(old,next){
  if(old.namespace!==next.namespace||BigInt(next.sequence)<BigInt(old.sequence)||
    BigInt(next.committed.index)<BigInt(old.committed.index))throw Error('Journal rollback');
  if(next.sequence===old.sequence&&!eq(next,old))throw Error('Conflicting journal sequence');
  if(next.committed.index===old.committed.index&&!eq(next.committed,old.committed))throw Error('Conflicting journal high-water');
  if(old.phase==='pending'){
    if(next.committed.index===old.committed.index&&
      (next.phase!=='pending'||!eq(next.proposal,old.proposal)))throw Error('Pending proposal abandoned or replaced');
    if(next.committed.index===old.proposal.index&&!eq(next.committed,old.proposal))throw Error('Pending proposal readback changed');
  }
}
// Shared exact journal CAS validation for the isolated transport. A durable
// journal can only preclaim the next exact proposal, then finalize that same
// proposal. It does not independently elect or mutate application authority.
export const validateJournalRecord=journalRecord;
export function checkJournalCas(before,after,namespace){
  const old=journalRecord(before,namespace),next=journalRecord(after,namespace);
  if(next.sequence!==inc(old.sequence))throw Error('Journal sequence mismatch');
  if(old.phase==='committed'){
    if(next.phase!=='pending'||!eq(next.committed,old.committed)||next.proposal===null)throw Error('Exact journal preclaim required');
  }else if(next.phase!=='committed'||!eq(next.committed,old.proposal)||next.proposal!==null)throw Error('Exact journal finalisation required');
  monotonic(old,next);
  return {old,next};
}
// Deliberately no helper for provisioning the journal. Production bootstrap
// would require verified exact live authority and independently retired
// legacy/migration state; fixtures provision the row outside this module.
export function wrapWitness({namespace,authorityStore,journalStore,verifyPending}){
  if(!hex(namespace)||typeof verifyPending!=='function'||
    ![authorityStore,journalStore].every(x=>x?.namespace===namespace&&x.transport===contract&&
       typeof x.failureDomain==='string'&&x.failureDomain.length>0&&typeof x.read==='function'&&typeof x.cas==='function')||
    authorityStore.failureDomain===journalStore.failureDomain)
    throw Error('Independent isolated contract dependencies required');
  let seen=null,tail=Promise.resolve();
  function serial(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p;}
  async function journal(){
    const raw=await journalStore.read(),state=journalRecord(raw,namespace);
    if(seen)monotonic(seen,state);seen=state;
    return {raw,state};
  }
  async function stable(){
    const first=await journal(),raw=await authorityStore.read();
    authority(raw,namespace);
    const last=await journal();
    if(first.raw!==last.raw)throw Error('Concurrent journal change');
    const j=last.state;
    const committed=raw===j.committed.raw;
    const proposed=j.phase==='pending'&&raw===j.proposal.raw;
    if(!committed&&!proposed)throw Error('Journal / authority mismatch');
    return {journal:last,raw,committed,proposed};
  }
  async function journalCAS(previous,next){
    const encoded=JSON.stringify(next);
    checkJournalCas(previous.raw,encoded,namespace);
    try{await journalStore.cas(previous.raw,encoded);}catch{}
    const now=await journal();
    if(now.raw!==encoded)throw Error('Journal transition unconfirmed');
    return now;
  }
  async function finalise(pair){
    const j=pair.journal.state;
    if(j.phase!=='pending'||!pair.proposed)throw Error('Exact proposal readback required');
    // The independent journal only records a primary-confirmed authority
    // result. It never publishes a competing writer or changes authority.
    await journalCAS(pair.journal,nextJournal(j,{phase:'committed',committed:j.proposal,proposal:null}));
  }
  async function verifiedRead(){
    // Bounded; if a competing transition keeps advancing, retry at caller.
    for(let i=0;i<3;i++){
      const pair=await stable();
      if(pair.journal.state.phase==='committed'&&pair.committed)return pair.raw;
      if(pair.proposed){await finalise(pair);continue;}
      throw Error('Exact pending proposal requires recovery');
    }
    throw Error('Journal busy');
  }
  async function applyClaim(pair){
    const j=pair.journal.state;
    if(j.phase!=='pending')throw Error('Durable preclaim missing');
    if(pair.proposed){await finalise(pair);return true;}
    if(!pair.committed)throw Error('Authoritative predecessor not confirmed');
    const current=await stable();
    if(current.journal.raw!==pair.journal.raw)throw Error('Pending claim changed');
    if(current.proposed){await finalise(current);return true;}
    // Exactly one logical CAS proposal is authorized; missing ACK is
    // resolved by exact authoritative readback, not a speculative retry.
    try{await authorityStore.cas(j.committed.raw,j.proposal.raw);}catch{}
    const got=await stable();
    if(got.journal.raw!==pair.journal.raw)throw Error('Pending claim changed');
    if(!got.proposed)throw Error('Pending authority CAS unconfirmed');
    await finalise(got);
    return true;
  }
  async function cas(before,after){
    checkTransition(before,after,namespace);
    const observed=await stable(),j=observed.journal.state;
    if(j.phase==='pending'){
      // A caller with a competing proposal cannot overwrite a pending claim.
      // Ordinary readback handles a committed next; explicit recovery only
      // may reissue an uncertain predecessor CAS.
      throw Error('Exact pending proposal requires recovery');
    }
    if(observed.raw!==before)return false;
    const pending=nextJournal(j,{phase:'pending',proposal:pointer(after,namespace)});
    const claimed=await journalCAS(observed.journal,pending);
    // If the journal was restored/mismatched or unavailable after claiming,
    // stable() denies authority I/O and leaves recovery blocked.
    const pair=await stable();
    if(pair.journal.raw!==claimed.raw)throw Error('Pending claim changed');
    return applyClaim(pair);
  }
  async function recoverPending({allowedTransitions}={}){
    const pair=await stable(),j=pair.journal.state;
    if(j.phase==='committed')return {status:'committed',productionEligible:false};
    const {old,next}=checkTransition(j.committed.raw,j.proposal.raw,namespace);
    if(allowedTransitions!==undefined&&(!Array.isArray(allowedTransitions)||!allowedTransitions.includes(old.phase+'>'+next.phase)))throw Error('Pending transition not authorized');
    if(pair.proposed){await finalise(pair);return {status:'confirmed',productionEligible:false};}
    // The verifier is a trusted coordinator dependency (not caller data).
    // It must revalidate exact migration/retirement, candidate seal, local
    // activation receipt or freeze evidence as appropriate for this proposal.
    if(await verifyPending(Object.freeze({
      namespace,before:j.committed.raw,after:j.proposal.raw,
      beforeDigest:j.committed.digest,afterDigest:j.proposal.digest
    }))!==true)throw Error('Pending proposal evidence unverified');
    const verified=await stable();
    if(verified.journal.raw!==pair.journal.raw)throw Error('Pending claim changed');
    await applyClaim(verified);
    return {status:'confirmed',productionEligible:false};
  }
  return Object.freeze({namespace,transport:contract,read:()=>serial(verifiedRead),
    cas:(before,after)=>serial(()=>cas(before,after)),
    recoverPending:options=>serial(()=>recoverPending(options)),productionEligible:false});
}
export const isolatedJournalTransportContract=contract;

export const validateAuthorityRecord=authority;

// Strict read-only committed view. Unlike wrapWitness.read(), never finalizes,
// claims or recovers a pending proposal. Use lineage-gated stores when a
// migration chain exists; these strings alone do not establish authority.
export function createReadOnlyWitness({namespace,authorityStore,journalStore,maxPending=16,timeoutMs=10000,now=Date.now,monotonicClock=()=>performance.now()}={}){
  if(!hex(namespace)||![authorityStore,journalStore].every(x=>x?.namespace===namespace&&x.transport===contract&&
       typeof x.failureDomain==='string'&&x.failureDomain.length>0&&typeof x.read==='function')||
    authorityStore.failureDomain===journalStore.failureDomain||!Number.isSafeInteger(maxPending)||maxPending<1||maxPending>32||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<10||timeoutMs>10000||typeof now!=='function'||typeof monotonicClock!=='function')throw Error('Independent isolated read dependencies required');
  let seen=null,tail=Promise.resolve(),pending=0,poisoned=false;
  const failure=()=>Error('Journal read deadline unconfirmed');
  function stamp(){const at=now(),mono=monotonicClock();if(!Number.isSafeInteger(at)||at<=0||!Number.isFinite(mono))throw failure();return {at,mono};}
  async function journal(bounded){
    const raw=await bounded(journalStore),state=journalRecord(raw,namespace);
    if(seen)monotonic(seen,state);seen=state;
    if(state.phase!=='committed')throw Error('Journal pending; read-only authority unavailable');
    return {raw,state};
  }
  async function read(started,limit){
    const remaining=()=>{const t=stamp(),wall=t.at-started.at,elapsed=t.mono-started.mono;
      if(wall<0||elapsed<0||wall>=limit||elapsed>=limit)throw failure();
      return Math.max(1,Math.floor(Math.min(limit-wall,limit-elapsed)));
    };
    let ctl,timer;
    try{
      if(poisoned)throw failure();
      const ms=remaining();ctl=new AbortController();
      const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{poisoned=true;ctl.abort();reject(failure());},ms);});
      const bounded=async store=>{remaining();const value=await Promise.race([Promise.resolve().then(()=>store.read({signal:ctl.signal})),timeout]);remaining();return value;};
      const first=await journal(bounded),raw=await bounded(authorityStore);authority(raw,namespace);
      const last=await journal(bounded);remaining();
      if(first.raw!==last.raw||raw!==last.state.committed.raw)throw Error('Journal / authority mismatch');
      return raw;
    }finally{clearTimeout(timer);ctl?.abort();}
  }
  return Object.freeze({namespace,transport:contract,productionEligible:false,read:({timeoutMs:limit=timeoutMs}={})=>{
    if(poisoned||pending>=maxPending||!Number.isSafeInteger(limit)||limit<10||limit>timeoutMs)return Promise.reject(failure());
    let started;try{started=stamp();}catch{return Promise.reject(failure());}
    pending++;const p=tail.then(()=>read(started,limit));tail=p.catch(()=>{});return p.finally(()=>{pending--;});
  }});
}
