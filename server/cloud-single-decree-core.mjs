// Shared exact single-decree Paxos algorithm. No SQL, provider, fs, or authority.
// The old fixture and native staged election factory supply distinct closed
// definitions; outputs never confer production authority or application ACK.
import {createHash,randomBytes} from 'node:crypto';
const MAX=9223372036854775807n,TYPED_LIMIT=128*1024;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const round=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=MAX;
const ballot=x=>exact(x,['round','proposer'])&&round(x.round)&&hex(x.proposer);
const cmp=(a,b)=>a===null?(b===null?0:-1):b===null?1:BigInt(a.round)<BigInt(b.round)?-1:BigInt(a.round)>BigInt(b.round)?1:a.proposer<b.proposer?-1:a.proposer>b.proposer?1:0;
const unavailable=()=>Error('Pinned decree unavailable');
const conflict=()=>Object.assign(Error('Pinned decree state conflicting'),{code:'DECREE_CONFLICT'});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function createPinnedSingleDecreeCore({definition:d,acceptors,verifyRetired,verifyGenesisPin,verifyChoice=null,timeoutMs=8000}={}){
 const DOMAINS=d?.ordered?.map(v=>v.domain);
 if(!Array.isArray(DOMAINS)||DOMAINS.length!==3||new Set(DOMAINS).size!==3||d.native&&typeof verifyChoice!=='function')throw unavailable();
 if(!exact(acceptors,DOMAINS)||typeof verifyRetired!=='function'||typeof verifyGenesisPin!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<(d.native?5000:100)||timeoutMs>(d.native?120000:10000))throw unavailable();
 const bound=Object.fromEntries(d.ordered.map(v=>{
  const s=acceptors[v.domain];if(s?.slot!==d.slot||s.domain!==v.domain||s.voterId!==v.voterId||s.membershipDigest!==d.membershipDigest||s.productionEligible!==false||
   !['read','prepare','accept'].every(k=>typeof s[k]==='function'))throw unavailable();
  return [v.domain,Object.freeze(Object.fromEntries(['read','prepare','accept'].map(k=>[k,s[k].bind(s)])))];
 }));
 const seen=new Map(),seenValues=new Map();let flight=false,poison=false,attemptCount=0;
 function observe(raw,domain){
  if(raw===null)return null;
  const s=d.state(raw,domain),old=seen.get(domain);
  if(old&&(cmp(s.promise,old.promise)<0||
    (old.accepted&&(s.accepted===null||cmp(s.accepted.ballot,old.accepted.ballot)<0||
      cmp(s.accepted.ballot,old.accepted.ballot)===0&&s.accepted.value!==old.accepted.value))))throw conflict();
  if(s.accepted){
   const key=s.accepted.ballot.round+':'+s.accepted.ballot.proposer,oldValue=seenValues.get(key);
   if(oldValue!==undefined&&oldValue!==s.accepted.value)throw conflict();
   if(oldValue===undefined&&seenValues.size>=384)throw conflict();
   seenValues.set(key,s.accepted.value);
  }
  seen.set(domain,s);return s;
 }
 const result=(status,reason,extra={})=>Object.freeze({status,reason,slot:d.slot,pinDigest:d.pinDigest,...extra,productionEligible:false,authorityGranted:false});
 async function propose(value,counter){
  if(poison)return result('blocked','voter_conflict');
  if(flight)return result('blocked','busy');
  if(attemptCount>=64)return result('blocked','fixture_attempt_limit');attemptCount++;flight=true;
  let timer,ctl;
  try{
   d.candidate(value);if(!round(counter))throw unavailable();
   const b=Object.freeze({round:counter,proposer:randomBytes(32).toString('hex')});
   const start=performance.now();ctl=new AbortController();
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(unavailable());},timeoutMs);});
   const bounded=async fn=>{
    if(performance.now()-start>=timeoutMs)throw unavailable();
    let alarm;const cap=d.native?Math.min(45000,Math.floor(timeoutMs/3)):Math.max(10,Math.floor(timeoutMs/10)),local=new AbortController(),started=performance.now();
    const abort=()=>local.abort();ctl.signal.addEventListener('abort',abort,{once:true});
    const localDeadline=new Promise((_,reject)=>{alarm=setTimeout(()=>{local.abort();reject(unavailable());},cap);});
    try{
     const r=await Promise.race([Promise.resolve().then(()=>fn({signal:local.signal})),deadline,localDeadline]);
     if(performance.now()-start>=timeoutMs||performance.now()-started>=cap)throw unavailable();return r;
    }finally{clearTimeout(alarm);ctl.signal.removeEventListener('abort',abort);local.abort();}
   };
   async function proof(){
    if(!d.matchesProof(await bounded(verifyRetired)))return false;
    const p=await bounded(verifyGenesisPin);
    return p?.pinDigest===d.pinDigest&&p.productionEligible===false&&p.authorityGranted===false&&(d.native?p.status==='native_membership_and_head_verified'&&p.membershipDigest===d.membershipDigest&&p.independentScopeVerified===true:p.status===(d.typed?'typed_prefix_pinned_fixture':'genesis_pinned_fixture')&&Number.isSafeInteger(p.confirmed)&&p.confirmed>=2&&p.confirmed<=3&&p.required===2);
   }
   if(!await proof())return result('blocked','lineage_unconfirmed');
   async function phase(kind,chosen){
    return Promise.all(DOMAINS.map(async domain=>{
     const s=bound[domain];try{
      // At most one outbound request per voter per phase. An uncertain
      // acknowledgement is resolved by exact read-back, never another send.
      // The timeout bounds the wait, not underlying work: a late native
      // commit may occur and must be recovered by a later higher ballot.
      let raw;
      try{raw=await bounded(ctx=>kind==='prepare'?s.prepare(b,ctx):s.accept(b,chosen,ctx));}
      catch(e){if(e?.code==='DECREE_CONFLICT')throw e;raw=await bounded(s.read);}
      const x=observe(raw,domain);
      if(!x)return null;
      if(kind==='prepare')return cmp(x.promise,b)===0?{domain,state:x}:null;
      return x.accepted&&cmp(x.accepted.ballot,b)===0&&x.accepted.value===chosen?{domain,state:x}:null;
     }catch(e){if(e?.code==='DECREE_CONFLICT')poison=true;return null;}
    }));
   }
   const prepared=(await phase('prepare')).filter(Boolean);
   if(poison)return result('blocked','voter_conflict');
   if(prepared.length<2)return result('blocked','prepare_quorum_unconfirmed');
   let highest=null;
   for(const {state:s} of prepared)if(s.accepted){
    if(highest&&cmp(s.accepted.ballot,highest.ballot)===0&&s.accepted.value!==highest.value){poison=true;return result('blocked','voter_conflict');}
    if(!highest||cmp(s.accepted.ballot,highest.ballot)>0)highest=s.accepted;
   }
   const chosen=highest?.value??value;
   if(d.native&&await bounded(ctx=>verifyChoice(chosen,ctx))!==true)return result('blocked','candidate_proof_unconfirmed');
   if(!await proof())return result('blocked','lineage_unconfirmed');
   const accepted=(await phase('accept',chosen)).filter(Boolean);
   if(poison)return result('blocked','voter_conflict');
   if(accepted.length<2)return result('blocked','accept_quorum_unconfirmed');
   if(!await proof())return result('blocked','lineage_unconfirmed');
   if(d.typed||d.native){
    // Independently read the native acceptor states, not the proposer reply
    // or copied archives. Require exact ballot + exact ciphertext quorum.
    const verified=(await Promise.all(DOMAINS.map(async domain=>{
      try{const s=observe(await bounded(bound[domain].read),domain);
       return s?.accepted&&cmp(s.accepted.ballot,b)===0&&s.accepted.value===chosen?domain:null;
      }catch(e){if(e?.code==='DECREE_CONFLICT')poison=true;return null;}
    }))).filter(Boolean);
    if(poison||verified.length<2)return result('blocked','accept_readback_unconfirmed');
    if(!await proof())return result('blocked','lineage_unconfirmed');
    if(d.native&&await bounded(ctx=>verifyChoice(chosen,ctx))!==true)return result('blocked','candidate_proof_unconfirmed');
    return result(chosen===value?(d.native?'decided_pending':'decided_fixture'):'conflict',d.native?'native_exact_readback':'typed_exact_readback',{ballot:b,value:chosen,accepted:Object.freeze(verified),adopted:chosen!==value,certificate:d.inspect(chosen),applicationAck:false});
   }
   return result('decided_fixture',null,{ballot:b,value:chosen,accepted:Object.freeze(accepted.map(x=>x.domain)),adopted:chosen!==value});
  }catch{return result('blocked','proof_or_proposal_unconfirmed');}
  finally{clearTimeout(timer);ctl?.abort();flight=false;}
 }
 // Read-only confirmation is deliberately conservative: a later ballot
 // may supersede the original vote, in which case obtain a fresh
 // same-value decision through propose rather than trust an old receipt.
 async function verifyTypedCertificate(receipt){
  if(!(d.typed||d.native)||poison||flight)return false;
  flight=true;let alarm;
  try{
   if(!receipt||receipt.slot!==d.slot||receipt.pinDigest!==d.pinDigest||!ballot(receipt.ballot)||receipt.applicationAck!==false||receipt.productionEligible!==false||
      receipt.authorityGranted!==false)return false;
   // Freeze the specific receipt fields used after asynchronous callbacks.
   const value=receipt.value,acceptedBallot=Object.freeze({round:receipt.ballot.round,proposer:receipt.ballot.proposer});
   if(!ballot(acceptedBallot)||typeof value!=='string'||Buffer.byteLength(value)>TYPED_LIMIT||!eq(receipt.certificate,d.inspect(value)))return false;
   const timeout=new Promise((_,reject)=>{alarm=setTimeout(()=>reject(unavailable()),timeoutMs);});
   const bounded=fn=>Promise.race([Promise.resolve().then(fn),timeout]);
   async function proof(){
    if(!d.matchesProof(await bounded(verifyRetired)))return false;
    const p=await bounded(verifyGenesisPin);
    return p?.pinDigest===d.pinDigest&&p.productionEligible===false&&p.authorityGranted===false&&(d.native?p.status==='native_membership_and_head_verified'&&p.membershipDigest===d.membershipDigest&&p.independentScopeVerified===true:p.status==='typed_prefix_pinned_fixture'&&Number.isSafeInteger(p.confirmed)&&p.confirmed>=2&&p.confirmed<=3&&p.required===2);
   }
   if(!await proof())return false;
   const votes=await Promise.all(DOMAINS.map(async domain=>{
    try{const s=observe(await bounded(bound[domain].read),domain);
     return s?.accepted&&cmp(s.accepted.ballot,acceptedBallot)===0&&s.accepted.value===value?domain:null;
    }catch(e){if(e?.code==='DECREE_CONFLICT')poison=true;return false;}
   }));
   return !poison&&votes.filter(Boolean).length>=2&&(!d.native||Array.isArray(receipt.accepted)&&receipt.accepted.length>=2&&receipt.accepted.every(domain=>votes.includes(domain)))&&await proof()&&(!d.native||await bounded(()=>verifyChoice(value))===true);
  }catch{return false;}finally{clearTimeout(alarm);flight=false;}
 }
 // Bind the existing exact-copy receipt contract to actual native voter
 // readback, not a separate hash-only oracle. Copies never grant authority.
 async function verifyTypedArchiveRequest(request,receipt){
  const keys=['bindingDigest','priorRawDigest','rawDigest','sequence','recordDigest'];
  if(!d.typed||!exact(request,keys))return {verified:false};
  const pinned=Object.fromEntries(keys.map(k=>[k,request[k]]));
  const reject=()=>({...pinned,verified:false});
  try{
   if(!receipt||!['decided_fixture','conflict'].includes(receipt.status)||
      receipt.adopted!==(receipt.status==='conflict')||receipt.reason!=='typed_exact_readback'||
      typeof receipt.value!=='string'||Buffer.byteLength(receipt.value)>TYPED_LIMIT)return reject();
   if(!d.archiveQualified(receipt.value))return reject();
   const inspected=d.inspect(receipt.value);
   const expected={bindingDigest:d.identity.bindingDigest,priorRawDigest:d.identity.predecessorRawDigest,
     rawDigest:inspected.rawDigest,sequence:d.identity.sequence,recordDigest:inspected.recordDigest};
   if(!keys.every(k=>pinned[k]===expected[k]))return reject();
   // Snapshot every field before awaiting the independent ballot check.
   // A later supplied certificate may not alter this archive request.
   const evidence={slot:receipt.slot,pinDigest:receipt.pinDigest,ballot:{...receipt.ballot},
    value:receipt.value,certificate:JSON.parse(JSON.stringify(receipt.certificate)),
    applicationAck:receipt.applicationAck,authorityGranted:receipt.authorityGranted,productionEligible:receipt.productionEligible};
   if(evidence.value!==receipt.value||sha(evidence.value)!==pinned.rawDigest||!eq(evidence.certificate,inspected))return reject();
   return {...pinned,verified:await verifyTypedCertificate(evidence)};
  }catch{return reject();}
 }
 return Object.freeze({propose,...(d.typed?{verifyTypedCertificate,verifyTypedArchiveRequest}:d.native?{verifyDecisionCertificate:verifyTypedCertificate}:{}),productionEligible:false,authorityGranted:false});
}


