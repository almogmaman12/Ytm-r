// Diagnostic-only local observer of an already independently pinned terminal
// legacy receipt. Not imported by the migration chain or live writer gate.
import {createHash} from 'node:crypto';
import migration from './cloud-witness-migration.js';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
export const terminalReceiptObserverTransport='isolated-terminal-receipt-read-only-v1';
export const terminalReceiptTransportUnavailable='TERMINAL_RECEIPT_TRANSPORT_UNAVAILABLE';
export const terminalReceiptArchiveEmpty='TERMINAL_RECEIPT_ARCHIVE_EMPTY';
const domains=['Cloudflare','Supabase','Turso'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,ks)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=()=>Object.assign(Error('Terminal receipt conflict'),{code:'TERMINAL_RECEIPT_CONFLICT'});
function parse(raw,max){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();
 let x;try{x=JSON.parse(raw);}catch{throw fail();}
 if(JSON.stringify(x)!==raw)throw fail();return x;
}
function pointer(p){if(!exact(p,['digest','raw'])||!hex(p.digest)||typeof p.raw!=='string'||sha(p.raw)!==p.digest)throw fail();return p.raw;}
export function createTerminalReceiptObserverFixture({mode,namespace,legacyReceiptDigest,bootstrapMarker,genesisRaw,original,archives,timeoutMs=2000}={}){
 if(mode!=='fixture'||!hex(namespace)||!hex(legacyReceiptDigest)||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000||!exact(archives,domains))throw fail();
 const marker=parse(bootstrapMarker,16384),genesis=validateAuthorityRecord(genesisRaw,namespace);
 if(!exact(marker,['version','namespace','phase','beforeDigest','afterDigest'])||marker.version!==0||marker.namespace!==namespace||marker.phase!=='bootstrap_ready'||
  marker.afterDigest!==sha(genesisRaw)||marker.beforeDigest!==genesis.legacy.retiredWitnessDigest||genesis.phase!=='retired_read_only'||genesis.index!=='1')throw fail();
 const members=[['legacy-original',original],...domains.map(d=>[d,archives[d]])],identities=new Set();
 for(const [domain,s] of members){
  if(s?.namespace!==namespace||s?.failureDomain!==domain||s.transport!==terminalReceiptObserverTransport||s.productionEligible!==false||!hex(s.identity)||identities.has(s.identity)||typeof s.read!=='function')throw fail();
  identities.add(s.identity);
 }
 const readers=Object.freeze(Object.fromEntries(members.map(([d,s])=>[d,s.read.bind(s)])));
 function validate(raw){
  try{
   const r=parse(raw,131072);
   if(sha(raw)!==legacyReceiptDigest||!exact(r,['version','namespace','sequence','phase','legacy','proposal'])||r.version!==1||r.namespace!==namespace||r.sequence!=='3'||r.phase!=='migration_committed')throw fail();
   const legacy=pointer(r.legacy),candidate=pointer(r.proposal),{state,prior,proof}=migration.parseMigrationWitness(candidate);
   const retired=JSON.stringify({...state,mode:'retired_read_only'}),cp={revision:proof.revision,digest:proof.digest,schema:proof.schema,tables:proof.tables};
   if(state.legacyBody!==legacy||sha(retired)!==marker.beforeDigest||genesis.legacy.witnessDigest!==sha(legacy)||genesis.legacy.migrationWitnessDigest!==sha(candidate)||
    genesis.legacy.retiredWitnessDigest!==sha(retired)||genesis.legacy.migrationId!==state.migrationId||genesis.legacy.source!==prior.source||genesis.legacy.epoch!==String(prior.epoch)||!eq(genesis.legacy.checkpoint,cp))throw fail();
   // Reconstruct each exact native terminal-floor digest from immutable
   // lineage. This is consistency of retained proof, NOT a fresh PG read.
   for(const provider of ['Neon','Supabase']){
    const native={epoch:state.epoch,revision:prior.cursor,phase:'retired_v2:'+state.migrationId,digest:prior.digest};
    const expected=sha(JSON.stringify({namespace,provider,retiredWitnessDigest:sha(retired),native,canonical:cp}));
    const f=genesis.retirement.floors[provider];
    if(f.epoch!==native.epoch||f.phase!==native.phase||f.checkpointDigest!==cp.digest||f.proofDigest!==expected)throw fail();
   }
   return raw;
  }catch{throw fail();}
 }
 let busy=false,poisoned=false;
 const out=(status,reason,copies=0)=>Object.freeze({status,reason,verifiedCopies:copies,productionEligible:false,authorityGranted:false,applicationAck:false});
 async function observe(){
  if(poisoned)return out('protected','receipt_conflict');if(busy)return out('protected','busy');busy=true;
  const started=performance.now(),controller=new AbortController();let alarm;
  const deadline=new Promise((_,reject)=>{alarm=setTimeout(()=>{controller.abort();reject(Error('observer deadline'));},timeoutMs);});
  async function read(domain){
   // Deadline/error is not positive classification of provider outage.
   if(performance.now()-started>=timeoutMs)throw Error('observer deadline');
   let raw;
   try{raw=await Promise.race([Promise.resolve().then(()=>readers[domain]({signal:controller.signal})),deadline]);}
   catch(e){if(performance.now()-started<timeoutMs&&(e?.code===terminalReceiptTransportUnavailable||domain!=='legacy-original'&&e?.code===terminalReceiptArchiveEmpty))return null;throw e;}
   if(performance.now()-started>=timeoutMs)throw Error('observer deadline');
   return validate(raw);
  }
  try{
   const first=await read('legacy-original');
   if(first!==null){const last=await read('legacy-original');if(last===first)return out('original_receipt_verified_fixture',null);return out('protected','original_changed');}
   // Two independent observations of the same pinned exact receipt from
   // distinct stores. Any visible corruption is conflict, even with quorum.
   const round=async()=>{
    const reads=await Promise.allSettled(domains.map(read));
    if(reads.some(r=>r.status==='rejected'&&r.reason?.code==='TERMINAL_RECEIPT_CONFLICT'))throw fail();
    if(reads.some(r=>r.status==='rejected'))throw Error('archive read unconfirmed');
    return reads.map(r=>r.value);
   };
   const a=await round(),b=await round();
   const count=a.filter((raw,i)=>raw!==null&&raw===b[i]).length;
   if(count<2)return out('protected','archive_quorum_unconfirmed',count);
   const last=await read('legacy-original');
   // Original may have returned; its exact pinned bytes must still match
   // the archives. No original mutation/repair or runtime handoff occurs.
   if(last!==null&&!b.some(x=>x===last))throw fail();
   return out('archived_receipt_verified_fixture',null,count);
  }catch(e){if(e?.code==='TERMINAL_RECEIPT_CONFLICT'){poisoned=true;return out('protected','receipt_conflict');}return out('protected','read_unconfirmed');}
  finally{clearTimeout(alarm);controller.abort();busy=false;}
 }
 return Object.freeze({observe,productionEligible:false,authorityGranted:false,applicationAck:false});
}
