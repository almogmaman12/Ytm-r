'use strict';
// An alternative fixed journal membership. Never switch memberships on a
// timeout. An externally retained authority and head are still required.
const {createHash}=require('node:crypto');
const {journalVoter}=require('./cloud-native-journal-store');
const {isNativeWriteLogSlot}=require('./cloud-native-write-log-protocol');
const logs=new WeakSet();
const fail=()=>Error('Quorum journal unconfirmed');
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function membershipDigest(namespace,members){
 if(!hex(namespace)||!Array.isArray(members)||members.length!==3)throw fail();
 const ids=members.map(({provider,resourceDigest})=>{
  if(!['Neon','Supabase','Cloudflare D1','Turso'].includes(provider)||!hex(resourceDigest))throw fail();
  return [provider,resourceDigest];
 }).sort();
 if(new Set(ids.map(x=>x[0])).size!==3||new Set(ids.map(x=>x[1])).size!==3)throw fail();
 return digest(['ytmr-journal-members-v1',namespace,ids]);
}
function createQuorumLog({slot,authorityNamespace,members,readLatestPinProof,payloadStore,now=Date.now}){
 if(!isNativeWriteLogSlot(slot)||slot.binding.journalDomain!=='SQL quorum'||
    membershipDigest(authorityNamespace,members)!==slot.binding.journalResourceDigest||
    typeof readLatestPinProof!=='function'||typeof now!=='function')throw fail();
 // Supabase and Turso cannot by themselves provide two independent
 // supplier votes. Membership stays fixed for the whole generation.
 const groups=members.map(m=>m.provider==='Turso'?'Supabase':m.provider);
 const voters=members.map(({store,provider,resourceDigest})=>{
  const v=journalVoter(store);
  if(!v||store.provider!==provider||provider===slot.binding.ownerProvider||resourceDigest===slot.binding.ownerResourceDigest)throw fail();
  return v;
 });
 const b=slot.binding,opaque=slot.opaqueBinding;
 const key=index=>digest(['ytmr-journal-index-v1',b.deploymentDigest,b.generation,index]);
 const handle=digest(['ytmr-journal-handle-v1',b.deploymentDigest,opaque.operationHandle]);
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64');
 const reservation=encode([slot.grantSubjectDigest,opaque.operationCommitment]);
 const decode=value=>{
  const head=slot.validateHead(JSON.parse(Buffer.from(value,'base64').toString('utf8')));
  if(encode(head)!==value)throw fail();
  return head;
 };
 let tail=Promise.resolve(),last=slot.floor,lastTime=now();
 const serial=fn=>{
  const p=tail.then(fn);tail=p.catch(()=>{});return p;
 };
 function current(){
  const at=now();
  if(!Number.isSafeInteger(at)||at<lastTime||!slot.current())throw fail();
  lastTime=at;return at;
 }
 async function pins(observed){
  current();
  const {head,proof}=structuredClone(await readLatestPinProof({minimumHead:last,observedHead:observed,
   grantSubjectDigest:slot.grantSubjectDigest,authorityNamespace}));
  const h=slot.validateHead(head);
  slot.verifyLatestPin(h,proof);
  if(current()>=JSON.parse(proof.body).expiresAt||BigInt(h.index)<BigInt(last.index)||
     h.index===last.index&&!same(h,last))throw fail();
  last=h;return h;
 }
 async function round(fn){
  const settled=await Promise.allSettled(voters.map(async v=>{
   let timer;
   try{return await Promise.race([fn(v),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),5000);})]);}
   finally{clearTimeout(timer);}
  }));
  current();
  const votes=settled.flatMap((x,i)=>x.status==='fulfilled'?[{group:groups[i],value:x.value}]:[]);
  if(new Set(votes.map(x=>x.group)).size<2)throw fail();
  return votes;
 }
 const read=id=>round(v=>v.inspect(id));
 function majority(values){
  const winner=values.find(x=>values.some(y=>y.value===x.value&&y.group!==x.group));
  if(!winner)throw fail();
  return winner.value;
 }
 async function ensure(id,value){
  current();
  if(majority(await round(v=>v.insert(id,value)))!==value||majority(await read(id))!==value)throw fail();
 }
 async function append(prior,index,build,validate){
  const id=key(index);
  const values=await read(id);
  const existing=values.map(x=>x.value).filter(x=>x!==null);
  // Prefer an already chosen value. A lone matching vote can be completed
  // after process loss. Divergent values without a majority stop progress.
  const chosen=existing.find(x=>existing.filter(y=>y===x).length>=2);
  if(!chosen&&new Set(existing).size>1)throw fail();
  const h=existing.length?decode(chosen||existing[0]):build();
  validate(h);
  if(!same(await pins(prior),prior))throw fail();
  await ensure(id,encode(h));
  if(!same(await pins(h),h))throw fail();
  return h;
 }
 async function verified(h,index,validate){
  const actual=decode(majority(await read(key(index))));
  if(!same(h,actual))throw fail();
  validate(actual);return actual;
 }
 const admitted=new WeakMap();
 async function result(head){
  const intentHead=decode(majority(await read(key(slot.indices.intent))));
  slot.decodeIntent(intentHead);
  const resultHead=await verified(head,slot.indices.result,h=>slot.decodeResult(h,intentHead));
  if(majority(await read(handle))!==reservation||!same(await pins(head),head))throw fail();
  return Object.freeze({state:'result',intentHead,resultHead,head:resultHead});
 }
 const admit=()=>serial(async()=>{
  const start=await pins(last);
  if(slot.retainPayload)await slot.retainPayload(payloadStore);
  if(start.index===slot.indices.result)return result(start);
  await ensure(handle,reservation);
  const intentHead=start.index===slot.indices.intent?
   await verified(start,slot.indices.intent,slot.decodeIntent):
   await append(slot.floor,slot.indices.intent,slot.buildIntent,slot.decodeIntent);
  if(!same(await pins(intentHead),intentHead))throw fail();
  const admission=Object.freeze({});
  admitted.set(admission,intentHead);
  return Object.freeze({state:'intent',head:intentHead,intentHead,admission});
 });
 const finalize=(admission,receipt)=>serial(async()=>{
  const intent=admitted.get(admission);
  if(!intent||!same(receipt,slot.batchReceipt(intent)))throw fail();
  const start=await pins(intent);
  if(start.index===slot.indices.result)return result(start);
  if(!same(start,intent))throw fail();
  const head=await append(intent,slot.indices.result,()=>slot.buildResult(intent,receipt),h=>slot.decodeResult(h,intent));
  return result(head);
 });
 const confirmResult=()=>serial(async()=>result(await pins(last)));
 const api=Object.freeze({slot,authorityNamespace,admit,finalize,confirmResult,productionEligible:false,applicationAck:false});
 logs.add(api);return api;
}
module.exports={createQuorumLog,membershipDigest,isQuorumLog:x=>logs.has(x)};

// Use the same fixed membership for detached payloads and recovery images.
// Randomized encryption produces different bytes on retry. Reuse an existing
// opaque value and require exact independent readback before authentication.
// Never overwrite a conflicting copy or decide authority from these objects.
function createQuorumRetentionStore({authorityNamespace,members,binding}){
 if(binding?.journalDomain!=='SQL quorum'||membershipDigest(authorityNamespace,members)!==binding.journalResourceDigest)throw fail();
 const peers=members.map(({provider,resourceDigest,store})=>{
  if(!journalVoter(store)||store.provider!==provider||provider===binding.ownerProvider||resourceDigest===binding.ownerResourceDigest)throw fail();
  return {store,group:provider==='Turso'?'Supabase':provider};
 });
 async function collect(fn){
  const results=await Promise.allSettled(peers.map(async({store,group})=>{
   let timer;
   try{
    const value=await Promise.race([fn(store),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),30000);})]);
    return {value,group};
   }finally{clearTimeout(timer);}
  }));
  return results.filter(x=>x.status==='fulfilled').map(x=>x.value);
 }
 async function agree(fn){
  const values=await collect(fn);
  const vote=values.find(x=>values.some(y=>x.group!==y.group&&x.value===y.value));
  if(!vote)throw fail();
  return vote.value;
 }
 async function replicate(value,read,insert){
  const existing=await collect(read);
  const chosen=existing.find(x=>existing.some(y=>x.group!==y.group&&x.value===y.value))?.value??
    existing.map(x=>x.value).sort()[0]??value;
  await agree(async store=>{
   await insert(store,chosen);
   if(await read(store)!==chosen)throw fail();
   return true;
  });
 }
 const payloadStore=Object.freeze({
  reserve:async cost=>await agree(async s=>{if(await s.payloadStore.reserve(cost)!==true)throw fail();return true;}),
  putIfAbsent:(id,value)=>replicate(value,s=>s.payloadStore.read(id),(s,v)=>s.payloadStore.putIfAbsent(id,v)),
  read:id=>agree(s=>s.payloadStore.read(id)),
  verifyRetained:proof=>agree(async s=>{if(await s.payloadStore.verifyRetained(proof)!==true)throw fail();return true;})
 });
 const target=to=>{
  if(to?.namespace!==authorityNamespace||to.generation!==binding.generation||to.authorityDigest!==binding.authorityDigest||to.epoch!==binding.ownerEpoch)throw fail();
  return Object.freeze({...to});
 };
 const read=async to=>{
  const p=target(to);
  return Object.freeze({to:p,ciphertext:await agree(async s=>(await s.read(p)).ciphertext)});
 };
 async function putIfAbsent(to,entry){
  const p=target(to);
  if(!same(p,entry.to))throw fail();
  await replicate(entry.ciphertext,async s=>(await s.read(p)).ciphertext,
    (s,ciphertext)=>s.putIfAbsent(p,{to:p,ciphertext}));
 }
 return Object.freeze({payloadStore,putIfAbsent,read});
}
module.exports.createQuorumRetentionStore=createQuorumRetentionStore;
