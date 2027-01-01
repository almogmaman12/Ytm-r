// Isolated one-time materialization of the exact already committed legacy
// terminal receipt. Archive copies are not ownership, live head or write grants.
import {createHash} from 'node:crypto';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {terminalReceiptObserverTransport,terminalReceiptTransportUnavailable,terminalReceiptArchiveEmpty} from './cloud-terminal-receipt-observer-fixture.mjs';
export const terminalArchiveTransport='isolated-terminal-receipt-archive-cas-v1';
const domains=['Cloudflare','Supabase','Turso'];
const sha=x=>createHash('sha256').update(x).digest('hex'),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const bad=()=>Object.assign(Error('Terminal archive conflict'),{code:'TERMINAL_ARCHIVE_CONFLICT'});
const viewConflict=()=>Object.assign(Error('Archive slot conflict'),{code:'TERMINAL_RECEIPT_CONFLICT'});
export function terminalArchiveEmpty({namespace,domain,identity,genesisDigest,legacyReceiptDigest}){
 if(![namespace,identity,genesisDigest,legacyReceiptDigest].every(hex)||!domains.includes(domain))throw bad();
 return JSON.stringify({version:1,namespace,domain,identity,genesisDigest,legacyReceiptDigest,phase:'empty',receipt:null});
}
export function createTerminalReceiptArchiveFixture({mode,namespace,genesisRaw,legacyReceiptDigest,bootstrapMarker,stores,original,verifyLineage,timeoutMs=5000}={}){
 if(mode!=='fixture'||!hex(namespace)||!hex(legacyReceiptDigest)||!exact(stores,domains)||typeof verifyLineage!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000||typeof bootstrapMarker!=='string'||Buffer.byteLength(bootstrapMarker)>16384)throw bad();
 const genesis=validateAuthorityRecord(genesisRaw,namespace),marker=JSON.parse(bootstrapMarker),genesisDigest=sha(genesisRaw);
 if(genesis.phase!=='retired_read_only'||genesis.index!=='1'||JSON.stringify(marker)!==bootstrapMarker||!exact(marker,['version','namespace','phase','beforeDigest','afterDigest'])||marker.version!==0||marker.namespace!==namespace||marker.phase!=='bootstrap_ready'||marker.afterDigest!==genesisDigest||marker.beforeDigest!==genesis.legacy.retiredWitnessDigest)throw bad();
 if(original?.namespace!==namespace||original.failureDomain!=='legacy-original'||original.transport!==terminalReceiptObserverTransport||original.productionEligible!==false||!hex(original.identity)||typeof original.read!=='function')throw bad();
 const ids=new Set([original.identity]),source=original.read.bind(original),bound={},seen=new Set(),attempted=new Set();let busy=false,poisoned=false;
 for(const domain of domains){
  const s=stores[domain];if(s?.namespace!==namespace||s.failureDomain!==domain||s.transport!==terminalArchiveTransport||s.productionEligible!==false||!hex(s.identity)||ids.has(s.identity)||typeof s.read!=='function'||typeof s.cas!=='function')throw bad();
  ids.add(s.identity);const empty=terminalArchiveEmpty({namespace,domain,identity:s.identity,genesisDigest,legacyReceiptDigest});bound[domain]={identity:s.identity,empty,read:s.read.bind(s),cas:s.cas.bind(s)};
 }
 const result=(status,reason,verifiedCopies=0)=>Object.freeze({status,reason,verifiedCopies,productionEligible:false,authorityGranted:false,applicationAck:false});
 function receipt(raw){if(typeof raw!=='string'||Buffer.byteLength(raw)>131072||sha(raw)!==legacyReceiptDigest)throw bad();return raw;}
 function sealed(domain,r){return JSON.stringify({...JSON.parse(bound[domain].empty),phase:'sealed',receipt:receipt(r)});}
 function inspect(domain,value){
  if(value===bound[domain].empty&&!seen.has(domain))return null;
  if(typeof value!=='string'||Buffer.byteLength(value)>300000)throw bad();
  let parsed;try{parsed=JSON.parse(value);}catch{throw bad();}
  const r=receipt(parsed?.receipt);if(value!==sealed(domain,r))throw bad();seen.add(domain);return r;
 }
 async function run(write){
  if(poisoned)return result('protected','archive_conflict');if(busy)return result('protected','busy');busy=true;
  const started=performance.now(),ctl=new AbortController();let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(Error('Terminal archive deadline'));},timeoutMs);});
  async function bounded(fn){if(performance.now()-started>=timeoutMs)throw Error('Terminal archive deadline');const value=await Promise.race([Promise.resolve().then(()=>fn({signal:ctl.signal})),deadline]);if(performance.now()-started>=timeoutMs)throw Error('Terminal archive deadline');return value;}
  async function authority(){const p=await bounded(verifyLineage);if(!exact(p,['genesisRaw','legacyReceiptDigest','bootstrapMarker'])||p.genesisRaw!==genesisRaw||p.legacyReceiptDigest!==legacyReceiptDigest||p.bootstrapMarker!==bootstrapMarker)throw bad();return receipt(await bounded(source));}
  async function observe(domain){try{return inspect(domain,await bounded(bound[domain].read));}catch(e){if(e?.code===terminalReceiptTransportUnavailable)return null;throw e;}}
  async function round(){const reads=await Promise.allSettled(domains.map(observe));if(reads.some(r=>r.status==='rejected'&&r.reason?.code==='TERMINAL_ARCHIVE_CONFLICT'))throw bad();if(reads.some(r=>r.status==='rejected'))throw Error('Archive read unconfirmed');return reads.map(r=>r.value);}
  try{
   const originalRaw=write?await authority():null;const first=await round();
   if(write)for(let i=0;i<domains.length;i++){
    const domain=domains[i];if(first[i]!==null||attempted.has(domain))continue;
    if(await authority()!==originalRaw)throw bad();
    const before=await bounded(bound[domain].read).catch(e=>{if(e?.code===terminalReceiptTransportUnavailable)return undefined;throw e;});
    if(before===undefined||inspect(domain,before)!==null)continue;
    attempted.add(domain);try{await bounded(ctx=>bound[domain].cas(bound[domain].empty,sealed(domain,originalRaw),ctx));}catch{/* lost ACK needs exact readback; do not replay */}
   }
   const second=await round(),third=await round();if(write&&await authority()!==originalRaw)throw bad();
   const n=second.filter((r,i)=>r!==null&&r===third[i]).length;return n>=2?result('terminal_receipt_archived_fixture',null,n):result('protected','archive_quorum_unconfirmed',n);
  }catch(e){if(e?.code==='TERMINAL_ARCHIVE_CONFLICT'){poisoned=true;return result('protected','archive_conflict');}return result('protected','archive_unconfirmed');}
  finally{clearTimeout(timer);ctl.abort();busy=false;}
 }
 const archiveViews=Object.freeze(Object.fromEntries(domains.map(domain=>[domain,Object.freeze({namespace,transport:terminalReceiptObserverTransport,failureDomain:domain,identity:bound[domain].identity,productionEligible:false,async read(ctx){
  if(poisoned)throw viewConflict();
  try{const r=inspect(domain,await bound[domain].read(ctx));if(r===null)throw Object.assign(Error('Archive slot empty'),{code:terminalReceiptArchiveEmpty});return r;}
  catch(e){if(e?.code==='TERMINAL_ARCHIVE_CONFLICT'){poisoned=true;throw viewConflict();}throw e;}
 }})])));
 return Object.freeze({replicate:()=>run(true),verify:()=>run(false),archiveViews,productionEligible:false,authorityGranted:false,applicationAck:false});
}
