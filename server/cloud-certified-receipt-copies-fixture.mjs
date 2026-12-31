// Replication of an ALREADY independently certified typed decision. This
// is not consensus or an authority elector: matching rows alone never
// establish a decision. Local fixture identities model distinct domains;
// no hosted independence/durability is inferred.
import {createHash} from 'node:crypto';
const domains=Object.freeze(['Cloudflare','Supabase','Turso']);
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX=4*1024*1024;
const outcome=(status,reason,extra={})=>Object.freeze({status,reason,...extra,applicationAck:false,authorityGranted:false,productionEligible:false});
function parse(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX)throw Error('Invalid receipt copy');
 const v=JSON.parse(raw);
 if(JSON.stringify(v)!==raw||!hex(v.bindingDigest)||!Array.isArray(v.entries)||v.entries.length>8||
   !v.head||v.head.sequence!==String(v.entries.length)||!hex(v.head.recordDigest))throw Error('Invalid receipt copy');
 return v;
}
export function createCertifiedReceiptCopiesFixture({mode,stores,verifyCertificate,timeoutMs=1000}={}){
 if(mode!=='fixture'||!exact(stores,domains)||typeof verifyCertificate!=='function'||
   !Number.isSafeInteger(timeoutMs)||timeoutMs<50||timeoutMs>10000)throw Error('Invalid receipt-copy dependencies');
 const identities=new Set();
 for(const domain of domains){
   const s=stores[domain];
   if(s?.domain!==domain||!hex(s.identity)||identities.has(s.identity)||s.productionEligible!==false||
      typeof s.read!=='function'||typeof s.accept!=='function')throw Error('Invalid receipt-copy identity');
   identities.add(s.identity);
 }
 const bound=Object.fromEntries(domains.map(d=>[d,Object.freeze({read:stores[d].read.bind(stores[d]),accept:stores[d].accept.bind(stores[d])})]));
 let busy=false;
 async function limited(fn){
   const ctl=new AbortController();let timer;
   try{return await Promise.race([Promise.resolve().then(()=>fn({signal:ctl.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(Error('copy deadline'));},timeoutMs);})]);}
   finally{clearTimeout(timer);ctl.abort();}
 }
 async function synchronize({before,after,certificate}={},write){
   if(busy)return outcome('protected','busy');busy=true;
   try{
    // Pin caller-supplied proof metadata for the entire multi-step copy.
    // No mutation between certificate reads can substitute the evidence.
    const proofRaw=JSON.stringify(certificate);
    if(typeof proofRaw!=='string'||Buffer.byteLength(proofRaw)>MAX*2)return outcome('protected','certificate_unconfirmed');
    const old=parse(before),next=parse(after);
    if(old.bindingDigest!==next.bindingDigest||next.entries.length!==old.entries.length+1||
      !old.entries.every((v,i)=>eq(v,next.entries[i]))||next.entries.at(-1)?.previousRecordDigest!==old.head.recordDigest)
      return outcome('protected','invalid_prefix');
    // The trusted certificate verifier must independently establish the
    // canonical accepted decision. It cannot be supplied by a data replica.
    const request={bindingDigest:next.bindingDigest,priorRawDigest:hash(before),rawDigest:hash(after),sequence:next.head.sequence,recordDigest:next.head.recordDigest};
    const check=async()=>{
      const r=await limited(ctx=>verifyCertificate({...request},JSON.parse(proofRaw),ctx));
      return exact(r,['bindingDigest','priorRawDigest','rawDigest','sequence','recordDigest','verified'])&&r.verified===true&&Object.keys(request).every(k=>r[k]===request[k]);
    };
    if(!await check())return outcome('protected','certificate_unconfirmed');
    async function observe(domain){
      let row;try{row=await limited(ctx=>bound[domain].read(ctx));}catch(e){return {domain,state:e?.code==='ACCEPTED_HISTORY_CONFLICT'?'invalid':'unavailable'};}
      try{
       if(!exact(row,['raw','head','receipt','sequence'])||!hex(row.receipt)||!Number.isSafeInteger(row.sequence))return {domain,state:'invalid'};
       const v=parse(row.raw);
       if(row.sequence!==v.entries.length||!eq(row.head,v.head)||v.bindingDigest!==next.bindingDigest)return {domain,state:'conflict'};
       if(row.raw===after)return {domain,state:'exact'};
       if(row.raw===before)return {domain,state:'prior'};
       // Do not use a different predecessor even if it appears older.
       return {domain,state:'conflict'};
      }catch{return {domain,state:'invalid'};}
    }
    let rows=await Promise.all(domains.map(observe));
    if(rows.some(r=>['invalid','conflict'].includes(r.state)))return outcome('protected','copy_conflict',{copies:rows});
    if(write){
      for(const r of rows.filter(r=>r.state==='prior')){
        if(!await check())return outcome('protected','certificate_unconfirmed',{copies:rows});
        // A failed/lost local append is NOT proof of rollback; never retry.
        try{await limited(ctx=>bound[r.domain].accept(before,after,ctx));}catch{}
      }
      rows=await Promise.all(domains.map(observe));
    }
    if(!await check())return outcome('protected','certificate_unconfirmed',{copies:rows});
    if(rows.some(r=>['invalid','conflict'].includes(r.state)))return outcome('protected','copy_conflict',{copies:rows});
    const copies=rows.filter(r=>r.state==='exact').length;
    return copies>=2?outcome('verified_fixture_copies','certificate_and_two_exact_readbacks',{copies:rows,verifiedCopies:copies}):
      outcome('protected','insufficient_verified_copies',{copies:rows,verifiedCopies:copies});
   }catch{return outcome('protected','receipt_copy_unconfirmed');}
   finally{busy=false;}
 }
 return Object.freeze({replicate:input=>synchronize(input,true),verify:input=>synchronize(input,false),productionEligible:false});
}
