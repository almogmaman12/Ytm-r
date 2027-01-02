'use strict';
// The current owner is pinned outside the data plane. A standby cannot
// promote itself by reading another provider's state or by waiting out a
// timeout. Only a new independently authorized generation may change owners.
const crypto=require('node:crypto');
const {createNativeNamedJournal,mutations}=require('./cloud-native-named-journal');
const {isRecoveryRetention}=require('./cloud-native-journal-recovery');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const fail=()=>Error('Independent owner unconfirmed');
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)&&v!=='0'.repeat(64);
const counter=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const fields=['namespace','generation','authorityDigest','resourceDigest','qualificationDigest','journalResourceDigest','deploymentDigest','verificationKeyDigest','journalKeyDigest'];
const providers=['Neon','Supabase','Cloudflare D1','Turso'];
function createOwnerRuntime({pin,validators,provider,retention,openLog,authorize,requestContext,settleContext=null,retainedReadLease=()=>null,budget,clock=Date.now,elapsed=()=>performance.now(),ownerLayoutWrite=null,ownerPreferenceWrite=null,requestIdentity=null,logicalStorageVerifier=null}){
 const p=Object.freeze({...pin});
 const logical=require('./cloud-native-logical-storage-admission');
 const storageVerifierDigest=logicalStorageVerifier===null?null:logical.logicalStorageVerifierDigest(logicalStorageVerifier);
 if(logicalStorageVerifier!==null&&(!storageVerifierDigest||[p.verificationKeyDigest,p.journalKeyDigest].includes(storageVerifierDigest)))throw fail();
 if(!fields.every(k=>hex(p[k]))||!providers.includes(p.provider)||!counter(p.epoch)||p.epoch==='0'||
    !counter(p.revision)||!hex(p.digest)||!hex(p.headDigest)||!counter(p.index)||p.index==='0'||
    !Number.isSafeInteger(p.uncertaintyMs)||p.uncertaintyMs<1||!Number.isSafeInteger(p.commitMarginMs)||p.commitMarginMs<1||
    p.commitMarginMs+p.uncertaintyMs>30000||!isRecoveryRetention(retention)||
    ![openLog,authorize,requestContext,retainedReadLease,budget,clock,elapsed].every(f=>typeof f==='function')||
    settleContext!==null&&typeof settleContext!=='function'||!Array.isArray(validators)||validators.length!==3)throw fail();
 const trusted=validators.map(({read,publicKey})=>{
  const key=crypto.createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='ed25519'||typeof read!=='function')throw fail();
  return {key,read,id:hash(key.export({type:'spki',format:'der'}))};
 });
 if(new Set(trusted.map(x=>x.id)).size!==3||trusted.some(v=>v.id===p.verificationKeyDigest||v.id===storageVerifierDigest))throw fail();
 const subject=hash(JSON.stringify(['ytmr-lease-membership-v1',...fields.map(k=>p[k]),p.provider,p.epoch,
  p.uncertaintyMs,p.commitMarginMs,trusted.map(x=>x.id).sort()]));
 let high=0,mono=0,closed=false,lease=null,head=p,tail=Promise.resolve(),pending=0,dirty=false;
 function time(){
  const at=clock(),m=elapsed();
  if(closed||!Number.isSafeInteger(at)||at<=0||!Number.isFinite(m)||at<high||m<mono){
   closed=true;throw fail();
  }
  high=at;mono=m;return at;
 }
 function live(){
  const t=time();
  return !!lease&&t>=lease.validFrom&&t<lease.validThrough&&mono<lease.deadline;
 }
 function serial(fn){
  if(pending>=32||closed)return Promise.reject(fail());
  pending++;
  const task=tail.then(fn).finally(()=>pending--);tail=task.catch(()=>{});return task;
 }
 async function refresh(allowRecovery=false){
  const at=time(),start=mono,nonce=crypto.randomBytes(32).toString('hex');
  if(budget()!==true)throw fail();
  const request=Object.freeze({kind:'ytmr-owner-lease-v1',subject,nonce,issuedAt:at,expiresAt:at+60000});
  const replies=await Promise.allSettled(trusted.map(async v=>{
   const controller=new AbortController();let timer;
   try{
    const reply=structuredClone(await Promise.race([v.read(request,{signal:controller.signal}),
     new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail());},4000);})]));
    const {revision,digest,index,headDigest,signature}=reply;
    if(!counter(revision)||!counter(index)||!hex(digest)||!hex(headDigest)||typeof signature!=='string')throw fail();
    const body=JSON.stringify([request,revision,digest,index,headDigest]);
    const bytes=Buffer.from(signature,'base64url');
    if(bytes.length!==64||bytes.toString('base64url')!==signature||!crypto.verify(null,Buffer.from(body),v.key,bytes))throw fail();
    return {revision,digest,index,headDigest};
   }finally{clearTimeout(timer);}
  }));
  const votes=replies.filter(r=>r.status==='fulfilled').map(r=>r.value);
  const next=votes.find(a=>votes.filter(b=>JSON.stringify(a)===JSON.stringify(b)).length>=2);
  // A signed reply to this fresh membership challenge is evidence, not
  // an outage. Never continue on the cached lease if a verified custodian
  // reports a higher floor or a fork than the elected/current floor.
  // Mere transport absence adds no floor evidence; an existing lease
  // may remain valid only under its original wall/monotonic deadline.
  const selected=next||head;
  const contradicts=v=>BigInt(v.revision)>BigInt(selected.revision)||
   v.revision===selected.revision&&(v.index!==selected.index||v.digest!==selected.digest||v.headDigest!==selected.headDigest);
  if(votes.some(contradicts)||!next&&votes.some(v=>BigInt(v.revision)<BigInt(head.revision))){
   lease=null;closed=true;throw fail();
  }
  if(!next)throw fail();
  if(BigInt(next.revision)<BigInt(head.revision)||BigInt(next.index)-BigInt(head.index)!==2n*(BigInt(next.revision)-BigInt(head.revision))||
    next.revision===head.revision&&(next.headDigest!==head.headDigest||next.digest!==head.digest)){
   lease=null;closed=true;throw fail();
  }
  const validThrough=request.expiresAt-p.uncertaintyMs-p.commitMarginMs;
  const verified=Object.freeze({provider:p.provider,namespace:p.namespace,resourceDigest:p.resourceDigest,
    epoch:p.epoch,revision:next.revision,validFrom:at-p.uncertaintyMs,validThrough,deadline:start+validThrough-at});
  if(time()>=validThrough||mono>=verified.deadline)throw fail();
  if(!lease||dirty||next.revision!==head.revision){
   let data;
   try{data=await provider.capture(verified,budget);}
   catch(error){
    // A native commit can survive a crash before its image is retained.
    // Only a retry of that signed slot may inspect the next revision.
    // This capability never permits SQL application or ordinary reads.
    if(!allowRecovery||time()>=validThrough||mono>=verified.deadline)throw error;
    const candidate=Object.freeze({...verified,revision:String(BigInt(next.revision)+1n),recoveryOnly:true});
    await provider.capture(candidate,budget);
    if(time()>=validThrough||mono>=verified.deadline)throw fail();
    lease=candidate;head=next;dirty=false;
    return;
   }
   if(data.digest!==next.digest||time()>=validThrough||mono>=verified.deadline)throw fail();
  }
  lease=verified;head=next;dirty=false;
 }
 const retainedReady=token=>!!token&&live()&&!dirty&&!lease.recoveryOnly&&lease===token&&budget()===true;
 const retainedLease=()=>pending===0&&retainedReady(lease)?lease:null;
 const select=()=>{
  const token=retainedReadLease();
  if(token!==null&&!retainedReady(token)||!live()||dirty)throw fail();
  return lease;
 };
 const journal=createNativeNamedJournal({providers:{[p.provider]:provider},select,retention,now:clock,ownerLayoutWrite,ownerPreferenceWrite,requestIdentity,
  serialize:(fn,name)=>serial(async()=>{
   const token=retainedReadLease();
   if(token!==null){
    if(mutations.includes(name)||!retainedReady(token))throw fail();
   }else if(!live()||dirty)await refresh(mutations.includes(name));
   try{
    const result=await fn();
    if(token!==null&&!retainedReady(token))throw fail();
    return result;
   }catch(e){lease=null;throw e;}
   finally{if(lease?.recoveryOnly)lease=null;}
  }),
  onRetained:async retained=>{
   await refresh();
   return retained.headDigest===head.headDigest&&retained.digest===head.digest&&retained.index===head.index&&retained.revision===head.revision;
  },
  authorize:async ctx=>{
   const token=retainedReadLease();
   const valid=()=>live()&&time()<ctx.lease.validThrough&&(token===null||retainedReady(token));
   return valid()&&await authorize(ctx)===true&&valid();
  },
  openLog:async ctx=>{
   if(retainedReadLease()!==null)throw fail();
   if(ctx.expectedBase&&head.revision===ctx.expectedBase.revision&&['index','headDigest','digest'].some(k=>head[k]!==ctx.expectedBase[k]))throw fail();
   const log=await openLog({...ctx,head:Object.freeze({...head})});
   const b=log.slot.binding;
   if(!live()||!['generation','authorityDigest','journalResourceDigest','deploymentDigest','journalKeyDigest'].every(k=>b[k]===p[k])||
      log.slot.verificationKeyDigest!==p.verificationKeyDigest)throw fail();
   if(ctx.lease.recoveryOnly&&log.slot.operation.batch.baseRevision!==head.revision)throw fail();
   if(log.slot.floor.headDigest!==head.headDigest||log.slot.floor.index!==head.index){
    // A lost client response may be recovered only at the exact retained
    // terminal head. No historical result can override a newer generation.
    if(log.slot.indices.result!==head.index||BigInt(log.slot.operation.batch.baseRevision)+1n!==BigInt(head.revision))throw fail();
    const terminal=await log.confirmResult();
    if(!live()||terminal.resultHead.headDigest!==head.headDigest)throw fail();
   }
   dirty=true;
   return log;
  }});
 // Exact named private qualification read through the same retained
 // runtime serial boundary and current native adapter. No general SQL or
 // caller-selected table/room/owner. The fixed operation consumes a signed
 // plan/meter grant once; ordinary runtime/usage paths cannot invoke it.
 async function readQualifiedLogicalStorage(grant){
  const token=retainedReadLease();
  if(!logicalStorageVerifier||!retainedReady(token))throw fail();
  const ctx=requestContext('measureTableStorage',[['ytmr_devices_v1']]);let ok=false;
  try{
   const result=await serial(async()=>{
    const currentPin=Object.freeze({...p,...head});
    const valid=()=>retainedReady(token)&&grant?.valid()===true&&ctx.scope===grant.scope;
    if(!valid())throw fail();
    const proof=logical.consumeLogicalStorageGrant(grant,currentPin,logicalStorageVerifier,ctx.scope);
    const named={lease:token,scope:ctx.scope,name:'measureTableStorage',ordinal:0,operationId:undefined,args:[proof.names]};
    if(await authorize(named)!==true||!valid())throw fail();
    const observedAt=time();
    // The native guard itself sees the narrower independently signed
    // measurement deadline (including current owner clock margin).
    const validThrough=Math.min(token.validThrough,proof.validThrough-p.uncertaintyMs-p.commitMarginMs);
    if(observedAt>=validThrough||validThrough<=token.validFrom)throw fail();
    const measurementLease=Object.freeze({...token,validThrough});
    const metric=await require('./cloud-sqlite-logical-table-measurement').measureCurrentRetainedLogicalStorage({native:provider,lease:measurementLease,names:proof.names,verifyCurrent:valid});
    if(await authorize(named)!==true||!valid())throw fail();
    const value=require('./cloud-sqlite-logical-storage-registry').projectQualifiedRetainedLogicalStorage(metric,observedAt);
    return logical.markLogicalStorageResult(grant,value,currentPin,logicalStorageVerifier);
   });ok=true;return result;
  }finally{if(settleContext!==null)await settleContext(ctx,ok);}
 }
 function status(){
  let usable=false;try{usable=live()&&!dirty&&!lease.recoveryOnly;}catch{}
  return Object.freeze({provider:p.provider,state:closed?'closed':usable?'verified':'protected',
   revision:head.revision,epoch:p.epoch,validThrough:usable?lease.validThrough:null,productionEligible:false});
 }
 return Object.freeze({checkpoint:()=>closed||dirty||pending?null:Object.freeze({revision:head.revision,index:head.index,digest:head.digest,headDigest:head.headDigest}),refresh:()=>serial(refresh),status,close:()=>{closed=true;lease=null;},
  retainedLease,invoke:journal.invoke,bindServices:options=>journal.bindServices({...options,requestContext,settleContext,qualifiedLogicalStorageRead:logicalStorageVerifier?readQualifiedLogicalStorage:null,ownerReadAuthorized:()=>{const token=retainedReadLease();return token!==null&&retainedReady(token);},
   verifyExistingSchema:()=>serial(async()=>{
    const token=retainedReadLease();
    if(token!==null)return retainedReady(token);
    if(!live()||dirty)await refresh();return live();
   })})});
}
module.exports={createOwnerRuntime};
