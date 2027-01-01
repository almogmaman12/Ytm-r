// Isolated deterministic one-slot genesis pin. NOT consensus for future
// choices, a writer lease, migration execution, or production authority.
import {createHash} from 'node:crypto';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
export const isolatedGenesisVoterContract='isolated-native-durable-cas-genesis-no-restore';
const DOMAINS=['Cloudflare','Supabase','Turso'];
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const sha=x=>createHash('sha256').update(x).digest('hex');
const bad=()=>Object.assign(Error('Genesis voter state conflicting'),{code:'GENESIS_CONFLICT'});
const unavailable=()=>Error('Genesis pin unavailable');
function canonical(raw,max){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw bad();
 const x=JSON.parse(raw);if(JSON.stringify(x)!==raw)throw bad();return x;
}
function membership(namespace,generation,voters){
 if(!hex(namespace)||!hex(generation)||namespace===generation||!Array.isArray(voters)||voters.length!==3||voters.some(v=>!exact(v,['domain','id'])||!DOMAINS.includes(v.domain)||!hex(v.id))||
    new Set(voters.map(v=>v.domain)).size!==3||new Set(voters.map(v=>v.id)).size!==3)throw unavailable();
 return [...voters].sort((a,b)=>a.domain<b.domain?-1:a.domain>b.domain?1:0).map(v=>({domain:v.domain,id:v.id}));
}
export function isolatedGenesisVoterEmpty({namespace,generation,voters,domain}){
 const list=membership(namespace,generation,voters),voter=list.find(v=>v.domain===domain);
 if(!voter)throw unavailable();
 const membershipDigest=sha(JSON.stringify({namespace,generation,voters:list}));
 return JSON.stringify({version:1,namespace,generation,membershipDigest,domain:voter.domain,voterId:voter.id,phase:'empty',pin:null});
}
// Inputs (including pin configuration and the lineage callback) are trusted
// fixture dependencies, not phone, HTTP, caller-selected or remote evidence.
export function createIsolatedGenesisPin({namespace,generation,voters,stores,genesisRaw,legacyReceiptDigest,bootstrapMarker,verifyRetired,verifyCommitted,
 timeoutMs=5000,now=Date.now,monotonic=()=>performance.now()}={}){
 const list=membership(namespace,generation,voters),membershipDigest=sha(JSON.stringify({namespace,generation,voters:list}));
 if(!hex(legacyReceiptDigest)||typeof verifyRetired!=='function'||(verifyCommitted!==undefined&&typeof verifyCommitted!=='function')||typeof now!=='function'||typeof monotonic!=='function'||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<10||timeoutMs>10000||!exact(stores,DOMAINS))throw unavailable();
 const genesis=validateAuthorityRecord(genesisRaw,namespace),marker=canonical(bootstrapMarker,16384),genesisDigest=sha(genesisRaw);
 if(genesis.phase!=='retired_read_only'||genesis.index!=='1'||!exact(marker,['version','namespace','phase','beforeDigest','afterDigest'])||
    marker.version!==0||marker.namespace!==namespace||marker.phase!=='bootstrap_ready'||marker.afterDigest!==genesisDigest||
    marker.beforeDigest!==genesis.legacy.retiredWitnessDigest)throw unavailable();
 const pin=JSON.stringify({version:1,kind:'isolated-quorum-genesis-pin',namespace,generation,membershipDigest,legacyReceiptDigest,bootstrapMarker,genesisDigest,genesisRaw});
 const pinDigest=sha(pin),seen=new Set(),attempted=new Set();let conflicted=false;
 const lineageMatches=proof=>exact(proof,['genesisRaw','legacyReceiptDigest','bootstrapMarker'])&&proof.genesisRaw===genesisRaw&&proof.legacyReceiptDigest===legacyReceiptDigest&&proof.bootstrapMarker===bootstrapMarker;
 for(const v of list){
  const s=stores[v.domain];
  if(s?.namespace!==namespace||s.generation!==generation||s.membershipDigest!==membershipDigest||s.voterId!==v.id||
     s.failureDomain!==v.domain||s.transport!==isolatedGenesisVoterContract||s.productionEligible!==false||
     typeof s.read!=='function'||typeof s.cas!=='function')throw unavailable();
 }
 const pinnedStores=Object.freeze(Object.fromEntries(list.map(v=>[v.domain,Object.freeze({read:stores[v.domain].read.bind(stores[v.domain]),cas:stores[v.domain].cas.bind(stores[v.domain])})])));let flight=null;
 const result=(status,reason,confirmed=0)=>Object.freeze({status,reason,confirmed,required:2,pinDigest,productionEligible:false,authorityGranted:false});
 function validate(raw,v){
  const empty=isolatedGenesisVoterEmpty({namespace,generation,voters:list,domain:v.domain});
  const next=JSON.stringify({...JSON.parse(empty),phase:'pinned',pin});
  // The only two possible records. A conflicting pin, changed membership,
  // malformed state or previously observed pin rollback is never ignored.
  if(raw===next){seen.add(v.domain);return {state:'pinned',empty,next};}
  if(raw===empty&&!seen.has(v.domain))return {state:'empty',empty,next};
  throw bad();
 }
 async function assess(write){
  if(conflicted)return result('blocked','voter_conflict');
  if(flight)return result('blocked','busy');
  flight=(async()=>{
   let ctl,timer;
   try{
    const start=now(),mono=monotonic();
    if(!Number.isSafeInteger(start)||start<=0||!Number.isFinite(mono))throw unavailable();
    const time=()=>{const at=now(),elapsed=monotonic()-mono;if(!Number.isSafeInteger(at)||at<start||at-start>=timeoutMs||!Number.isFinite(elapsed)||elapsed<0||elapsed>=timeoutMs)throw unavailable();};
    ctl=new AbortController();
    const expired=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(unavailable());},timeoutMs);});
    const bounded=async fn=>{
     time();const local=new AbortController(),cap=Math.max(1,Math.floor(timeoutMs/8)),started=monotonic();let alarm;
     const localDeadline=new Promise((_,reject)=>{alarm=setTimeout(()=>{local.abort();reject(unavailable());},cap);});
     const abort=()=>local.abort();ctl.signal.addEventListener('abort',abort,{once:true});
     try{
      const r=await Promise.race([Promise.resolve().then(()=>fn({signal:local.signal})),expired,localDeadline]);
      time();const elapsed=monotonic()-started;if(!Number.isFinite(elapsed)||elapsed<0||elapsed>=cap)throw unavailable();return r;
     }finally{clearTimeout(alarm);ctl.signal.removeEventListener('abort',abort);local.abort();}
    };
    // New pins always require the original exact retired genesis. A
    // read-only verification of existing pins may use a separately
    // retained committed-generation proof from the same immutable chain.
    // Neither path grants current write authority.
    const verifyLineage=write?verifyRetired:(verifyCommitted||verifyRetired);
    if(!lineageMatches(await bounded(verifyLineage)))return result('blocked','retirement_unconfirmed');
    const observations=await Promise.all(list.map(async v=>{
     try{
      const s=pinnedStores[v.domain],first=validate(await bounded(s.read.bind(s)),v);
      if(first.state==='pinned')return 'pinned';
      if(!write||attempted.has(v.domain))return 'missing';
      attempted.add(v.domain);
      // Exactly one logical immutable CAS. Lost ACK readback confirms the
      // exact pin; no speculative replay or alternate value.
      try{await bounded(context=>s.cas(first.empty,first.next,context));}catch{}
      const observed=validate(await bounded(s.read.bind(s)),v);
      return observed.state==='pinned'?'pinned':'missing';
     }catch(e){return e?.code==='GENESIS_CONFLICT'?'conflict':'unavailable';}
    }));
    if(observations.includes('conflict')){conflicted=true;return result('blocked','voter_conflict');}
    let n=observations.filter(x=>x==='pinned').length;
    if(n<2)return result('blocked','quorum_unconfirmed',n);
    // Independently re-read the current quorum; never infer confirmation
    // from a past acknowledgement or count duplicate providers.
    const final=await Promise.all(list.map(async v=>{
     try{return validate(await bounded(pinnedStores[v.domain].read),v).state==='pinned'?'pinned':'missing';}
     catch(e){return e?.code==='GENESIS_CONFLICT'?'conflict':'unavailable';}
    }));
    if(final.includes('conflict')){conflicted=true;return result('blocked','voter_conflict');}
    n=final.filter(x=>x==='pinned').length;
    if(n<2)return result('blocked','quorum_unconfirmed',n);
    if(!lineageMatches(await bounded(verifyLineage)))return result('blocked','retirement_unconfirmed',n);
    return result('genesis_pinned_fixture',null,n);
   }catch{return result('blocked','proof_unconfirmed');}
   finally{clearTimeout(timer);ctl?.abort();}
  })();
  try{return await flight;}finally{flight=null;}
 }
 return Object.freeze({pin:()=>assess(true),verify:()=>assess(false),productionEligible:false,authorityGranted:false});
}
