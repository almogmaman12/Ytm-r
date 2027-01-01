// Isolated compositional handoff gate. The legacy journal must already have
// committed its exact v1->v2 proposal; no provisioning, election, production
// routing or credential access. The three stores must be independent.
import {createHash} from 'node:crypto';
import migration from './cloud-witness-migration.js';
import retirement from './cloud-witness-retirement.js';
import {createWitnessBootstrap,createBootstrapRetirementVerifier} from './cloud-witness-bootstrap.mjs';
import {wrapWitness,createReadOnlyWitness,isolatedJournalTransportContract as transport} from './cloud-witness-journal.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function parse(raw,max=131072){if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw Error('Migration chain record unavailable');const x=JSON.parse(raw);if(JSON.stringify(x)!==raw)throw Error('Migration chain encoding mismatch');return x;}
function pointer(p){if(!exact(p,['digest','raw'])||!hex(p.digest)||typeof p.raw!=='string'||sha(p.raw)!==p.digest)throw Error('Migration chain pointer mismatch');return p.raw;}
function receipt(raw,namespace,digest){
  const x=parse(raw);
  if(sha(raw)!==digest||!exact(x,['version','namespace','sequence','phase','legacy','proposal'])||
    x.version!==1||x.namespace!==namespace||x.sequence!=='3'||x.phase!=='migration_committed')throw Error('Pinned committed legacy receipt required');
  const legacy=pointer(x.legacy),candidate=pointer(x.proposal),{state}=migration.parseMigrationWitness(candidate);
  if(state.legacyBody!==legacy)throw Error('Legacy predecessor mismatch');
  return Object.freeze({legacy,candidate,retired:JSON.stringify({...state,mode:'retired_read_only'}),raw});
}
export function createMigrationChain({namespace,authorityStore,legacyJournal,bootstrapJournal,legacyReceiptDigest,marker,db,budget}){
  if(!hex(namespace)||!hex(legacyReceiptDigest)||
    ![authorityStore,legacyJournal,bootstrapJournal].every(x=>x?.namespace===namespace&&x.transport===transport&&
      typeof x.failureDomain==='string'&&x.failureDomain.length>0&&typeof x.read==='function')||
    typeof authorityStore.cas!=='function'||typeof bootstrapJournal.cas!=='function'||
    new Set([authorityStore,legacyJournal,bootstrapJournal].map(x=>x.failureDomain)).size!==3)
    throw Error('Three independent isolated chain stores required');
  const pin=parse(marker,16384);
  if(!exact(pin,['version','namespace','phase','beforeDigest','afterDigest'])||
    pin.version!==0||pin.namespace!==namespace||pin.phase!=='bootstrap_ready'||!hex(pin.beforeDigest)||!hex(pin.afterDigest))
    throw Error('Exact bound bootstrap marker required');
  async function readReceipt(){
    const r=receipt(await legacyJournal.read(),namespace,legacyReceiptDigest);
    if(sha(r.retired)!==pin.beforeDigest)throw Error('Retired receipt / marker mismatch');return r;
  }
  // Reconstruct the exact immutable genesis from later v3 generations.
  // This binds normal journal/runtime reads to the independently committed
  // legacy receipt and the pinned bootstrap marker, without old PG access.
  function assertLineage(value,r){
    const s=parse(value);
    if(s.version!==3)return;
    if(s.namespace!==namespace||s.legacy?.witnessDigest!==sha(r.legacy)||s.legacy?.migrationWitnessDigest!==sha(r.candidate)||
      s.legacy?.retiredWitnessDigest!==sha(r.retired)||!s.retirement)throw Error('V3 lineage mismatch');
    const genesis=JSON.stringify({version:3,namespace,index:'1',phase:'retired_read_only',epoch:s.retirement.retiredEpoch,
      owner:null,legacy:s.legacy,retirement:s.retirement,checkpoint:s.legacy.checkpoint,transfer:null});
    if(sha(genesis)!==pin.afterDigest)throw Error('V3 genesis lineage mismatch');
    return genesis;
  }
  // No journal inspection bypass after v2 retirement. The terminal legacy
  // journal is immutable by contract; read it independently around *each* new
  // store operation, including lost-ACK verification and completed startup.
  function gate(store){
    return Object.freeze({namespace,transport,failureDomain:store.failureDomain,
      async read(){const first=await readReceipt(),value=await store.read();if(store===authorityStore)assertLineage(value,first);if((await readReceipt()).raw!==first.raw)throw Error('Legacy receipt changed');return value;},
      async cas(before,after){const first=await readReceipt();if(store===authorityStore){assertLineage(before,first);assertLineage(after,first);}let outcome;
        try{outcome=await store.cas(before,after);}finally{if((await readReceipt()).raw!==first.raw)throw Error('Legacy receipt changed');}
        return outcome;}});
  }
  const A=gate(authorityStore),J=gate(bootstrapJournal),W={namespace,transport,loadRaw:A.read,casRaw:A.cas};
  const retirementBridge=()=>retirement.createWitnessRetirement({witness:W,db,budget,fixtureNamespace:namespace});
  const floorVerifier=createBootstrapRetirementVerifier({namespace,db,budget});
  async function verify({before,after}){
    const first=await readReceipt();
    if(before!==first.retired||sha(after)!==pin.afterDigest)return false;
    const v=parse(after,16384);
    if(v.legacy?.witnessDigest!==sha(first.legacy)||v.legacy?.migrationWitnessDigest!==sha(first.candidate)||v.legacy?.retiredWitnessDigest!==sha(first.retired))return false;
    if(await floorVerifier({before,after})!==true)return false;
    return (await readReceipt()).raw===first.raw;
  }
  const boot=createWitnessBootstrap({namespace,authorityStore:A,journalStore:J,marker,
    deriveV3Fixture:async()=>{
      const r=await readReceipt(),p=await retirementBridge().deriveV3Fixture();
      if(p.before!==r.retired||!await verify(p))throw Error('V3 genesis not bound to legacy receipt');return p;
    },verifyRetirement:verify});
  // The retirement stage can only consume a terminal v1->v2 receipt matching
  // this exact marker. Input still uses retirement's exact explicit consent.
  async function retire(input){
    const r=await readReceipt(),current=await A.read();
    if(current!==r.candidate&&current!==r.retired)throw Error('Retirement predecessor mismatch');
    const result=await retirementBridge().advance(input);await readReceipt();return result;
  }
    // No direct writer or bootstrap. Normal use still passes through the
  // strict existing independent v3 journal parser and phase gates; a
  // bootstrap_pending journal is not a normal journal and cannot authorize.
  function runtimeWitness(verifyPending){
    return wrapWitness({namespace,authorityStore:A,journalStore:J,verifyPending});
  }
  // Only a committed journal/authority pair can authorize an ordinary read.
  // Reuse exact legacy receipt/genesis gates around every store operation.
  function runtimeReadOnlyWitness(){return createReadOnlyWitness({namespace,authorityStore:A,journalStore:J});}
  // Isolated exact immutable genesis proof. Both legacy and independently
  // committed v3 journal are checked; no new native writes or promotion.
  async function readPinnedGenesisFixture(){
    const first=await readReceipt();
    const genesisRaw=await runtimeReadOnlyWitness().read(),s=parse(genesisRaw,16384);
    if(s.version!==3||s.namespace!==namespace||s.phase!=='retired_read_only'||s.index!=='1'||sha(genesisRaw)!==pin.afterDigest)
      throw Error('Exact committed genesis unavailable');
    assertLineage(genesisRaw,first);
    const last=await readReceipt();
    if(last.raw!==first.raw)throw Error('Legacy receipt changed');
    return Object.freeze({genesisRaw,legacyReceiptDigest:sha(last.raw),bootstrapMarker:JSON.stringify(pin)});
  }
  // Verify an already-pinned immutable genesis after a normal generation
  // advanced, only against independently retained exact current-generation
  // evidence. This is a read-only fixture, not a new bootstrap or authority
  // grant; no digest is learned from an outage read and the legacy receipt
  // is still required.
  async function readPinnedGenesisFromCommittedFixture({expectedAuthorityDigest}={}){
    if(!hex(expectedAuthorityDigest))throw Error('Exact retained generation digest required');
    const first=await readReceipt(),currentRaw=await runtimeReadOnlyWitness().read(),s=parse(currentRaw,16384);
    if(s.version!==3||s.namespace!==namespace||!['active','sealed'].includes(s.phase)||sha(currentRaw)!==expectedAuthorityDigest)
      throw Error('Exact retained generation unconfirmed');
    const genesisRaw=assertLineage(currentRaw,first);
    const last=await readReceipt();
    if(last.raw!==first.raw)throw Error('Legacy receipt changed');
    return Object.freeze({genesisRaw,legacyReceiptDigest:sha(last.raw),bootstrapMarker:JSON.stringify(pin)});
  }
  return Object.freeze({retire,start:boot.start,recoverPending:boot.recoverPending,runtimeWitness,runtimeReadOnlyWitness,readPinnedGenesisFixture,readPinnedGenesisFromCommittedFixture,productionEligible:false});
}
