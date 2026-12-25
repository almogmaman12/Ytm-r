// Isolated same-row handoff only. No provisioning, election, provider clients,
// or production qualification. The caller supplies independent pre-bound stores
// with primary read/CAS and an independently revalidated retirement receipt.
import {createHash} from 'node:crypto';
import migration from './cloud-witness-migration.js';
import retirement from './cloud-witness-retirement.js';
import {validateJournalRecord,isolatedJournalTransportContract as transport} from './cloud-witness-journal.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
function parse(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>65536)throw Error('Bootstrap record unavailable');
  const p=JSON.parse(raw);if(JSON.stringify(p)!==raw)throw Error('Bootstrap encoding mismatch');return p;
}
function proofCheck(before,after,namespace){
  const b=parse(before),a=parse(after);
  if(b.version!==2||b.mode!=='retired_read_only')throw Error('Exact retired v2 required');
  const initial=JSON.stringify({...b,mode:'migration_read_only'});
  const {prior,proof}=migration.parseMigrationWitness(initial);
  const cp={revision:proof.revision,digest:proof.digest,schema:proof.schema,tables:proof.tables};
  if(a.version!==3||a.namespace!==namespace||a.index!=='1'||a.phase!=='retired_read_only'||a.owner!==null||
    a.transfer!==null||a.epoch!==b.epoch||JSON.stringify(a.checkpoint)!==JSON.stringify(cp)||
    a.legacy?.migrationId!==b.migrationId||a.legacy?.retiredWitnessDigest!==sha(before)||
    a.legacy?.migrationWitnessDigest!==sha(initial)||a.legacy?.witnessDigest!==sha(b.legacyBody)||
    a.legacy?.source!==prior.source||a.legacy?.epoch!==String(prior.epoch))throw Error('Retirement tuple mismatch');
  const committed={version:1,namespace,sequence:'1',phase:'committed',
    committed:{index:a.index,epoch:a.epoch,digest:sha(after),raw:after},proposal:null};
  const final=JSON.stringify(committed);validateJournalRecord(final,namespace);return final;
}
// Independent floor revalidation of the exact captured v2 receipt. The
// captured read-only witness does not impersonate or overwrite live authority;
// outer bootstrap reads the actual same authority row before and after this.
export function createBootstrapRetirementVerifier({namespace,db,budget}){
  return async ({before,after})=>{
    proofCheck(before,after,namespace);
    const proof=await retirement.createWitnessRetirement({fixtureNamespace:namespace,db,budget,witness:{
      namespace,transport,loadRaw:async()=>before,casRaw:async()=>{throw Error('Read-only proof');}
    }}).deriveV3Fixture();
    return proof.before===before&&proof.after===after&&proof.productionEligible===false;
  };
}
export function createWitnessBootstrap({namespace,authorityStore,journalStore,marker,deriveV3Fixture,verifyRetirement}){
  if(!hex(namespace)||typeof deriveV3Fixture!=='function'||typeof verifyRetirement!=='function'||
     ![authorityStore,journalStore].every(x=>x?.namespace===namespace&&x.transport===transport&&
        typeof x.failureDomain==='string'&&x.failureDomain.length>0&&typeof x.read==='function'&&typeof x.cas==='function')||
     authorityStore.failureDomain===journalStore.failureDomain)throw Error('Independent isolated bootstrap stores required');
  // Marker is preprovisioned externally and pins both exact digests, not a
  // mutable empty-row convention or automatic fallback namespace.
  const ready=parse(marker);
  if(!exact(ready,['version','namespace','phase','beforeDigest','afterDigest'])||
    ready.version!==0||ready.namespace!==namespace||ready.phase!=='bootstrap_ready'||
    !hex(ready.beforeDigest)||!hex(ready.afterDigest))throw Error('Exact bound bootstrap marker required');
  let seen=0,tail=Promise.resolve();
  const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
  function checkedPair(before,after){
    if(sha(before)!==ready.beforeDigest||sha(after)!==ready.afterDigest)throw Error('Pinned bootstrap digest mismatch');
    return proofCheck(before,after,namespace);
  }
  function decode(raw){
    if(raw===marker){if(seen>0)throw Error('Bootstrap journal rollback');return {phase:'ready',raw};}
    const j=parse(raw);
    if(j.version===0){
      if(seen>1||!exact(j,['version','namespace','phase','beforeDigest','afterDigest','before','after'])||
        j.namespace!==namespace||j.phase!=='bootstrap_pending'||j.beforeDigest!==ready.beforeDigest||j.afterDigest!==ready.afterDigest)
        throw Error('Bootstrap pending mismatch');
      const final=checkedPair(j.before,j.after);seen=1;
      return {phase:'pending',raw,before:j.before,after:j.after,final};
    }
    const normal=validateJournalRecord(raw,namespace);
    // Only exact genesis is a completed bootstrap. Subsequent normal journal
    // advancement belongs to wrapWitness and may not be restored by bootstrap.
    if(normal.sequence!=='1'||normal.phase!=='committed'||normal.committed.index!=='1'||
      normal.committed.digest!==ready.afterDigest||sha(normal.committed.raw)!==ready.afterDigest)
      throw Error('Bootstrap already advanced or mismatched');
    const a=parse(normal.committed.raw);
    if(a.phase!=='retired_read_only'||a.legacy.retiredWitnessDigest!==ready.beforeDigest)throw Error('Bootstrap genesis mismatch');
    seen=2;return {phase:'committed',raw,after:normal.committed.raw};
  }
  async function stable(){
    const first=decode(await journalStore.read()),a=await authorityStore.read(),last=decode(await journalStore.read());
    if(first.raw!==last.raw)throw Error('Concurrent bootstrap journal change');
    if(last.phase==='ready'){
      if(typeof a!=='string'||sha(a)!==ready.beforeDigest)throw Error('Bootstrap authority mismatch');
    }else if(last.phase==='pending'){
      if(a!==last.before&&a!==last.after)throw Error('Bootstrap authority mismatch');
    }else if(a!==last.after)throw Error('Bootstrap authority mismatch');
    return {...last,authority:a};
  }
  async function journalCAS(before,after){
    let ack;try{ack=await journalStore.cas(before,after);}catch{}
    const state=await stable();
    if(ack===false)throw Error('Bootstrap journal claim already advanced');
    if(state.raw!==after)throw Error('Bootstrap journal CAS unconfirmed');return state;
  }
  const result=()=>Object.freeze({status:'committed',productionEligible:false});
  async function run(recover){
    let pair=await stable();
    if(pair.phase==='committed')return result();
    if(pair.phase==='ready'){
      if(recover)throw Error('No pending bootstrap');
      const proof=await deriveV3Fixture();
      if(proof?.productionEligible!==false||proof.before!==pair.authority)throw Error('Exact isolated derivation required');
      checkedPair(proof.before,proof.after);
      if(await verifyRetirement(Object.freeze({namespace,before:proof.before,after:proof.after}))!==true)throw Error('Retirement revalidation failed');
      if((await stable()).raw!==pair.raw)throw Error('Bootstrap claim changed');
      const pending=JSON.stringify({...ready,phase:'bootstrap_pending',before:proof.before,after:proof.after});
      pair=await journalCAS(pair.raw,pending);
    }else if(!recover)throw Error('Explicit pending bootstrap recovery required');
    // Revalidate exact retirement on BOTH predecessor and already-applied
    // successor paths: a lost ACK never acts as proof of independent floors.
    if(await verifyRetirement(Object.freeze({namespace,before:pair.before,after:pair.after}))!==true)throw Error('Retirement revalidation failed');
    const confirmed=await stable();
    if(confirmed.raw!==pair.raw)throw Error('Bootstrap claim changed');
    if(confirmed.authority===confirmed.before){
      try{await authorityStore.cas(confirmed.before,confirmed.after);}catch{}
    }
    const got=await stable();
    if(got.raw!==pair.raw||got.authority!==pair.after)throw Error('Bootstrap authority CAS unconfirmed');
    if(await verifyRetirement(Object.freeze({namespace,before:pair.before,after:pair.after}))!==true)throw Error('Retirement revalidation failed');
    const finalRead=await stable();
    if(finalRead.raw!==got.raw||finalRead.authority!==pair.after)throw Error('Bootstrap claim changed');
    // Exact same immutable pending pointer promoted; no restore or election.
    await journalCAS(finalRead.raw,pair.final);
    return result();
  }
  return Object.freeze({start:()=>serial(()=>run(false)),recoverPending:()=>serial(()=>run(true)),productionEligible:false});
}
