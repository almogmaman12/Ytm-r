'use strict';
// Private composition root. Dependencies are provisioned by the trusted
// host. Never accept membership, keys, resource IDs or grants from clients.
const {AsyncLocalStorage}=require('node:async_hooks');
const {createNativeProvider}=require('./cloud-native-provider');
const {createOwnerRuntime}=require('./cloud-native-owner-runtime');
const {createRecoveryRetention}=require('./cloud-native-journal-recovery');
const {createQuorumLog,createQuorumRetentionStore}=require('./cloud-native-quorum-log');
const {createNativeDoWriteLog}=require('./cloud-native-do-write-log');
const {createNativeWriteLogSlot,nativeWriteLogKeyDigest,nativeWriteLogDoBinding,
 nativeWriteLogDoGrantSubject,quorumGrantSubject}=require('./cloud-native-write-log-protocol');
const {mutations}=require('./cloud-native-named-journal');
const {isDurableRequestIdentity,isDurableRequestPlan,argsDigest,createPreparedEffectContext}=require('./cloud-native-request-identity');
const fail=()=>Error('Native service authority unconfirmed');

// One authenticated work item owns an explicit immutable list of effects.
// A replay must supply the original IDs. A changed batch with the same ID
// conflicts at the log. No implicit IDs for timers or detached tasks.
function createRequestScope(identity=null){
 if(identity!==null&&!isDurableRequestIdentity(identity))throw fail();
 const local=new AsyncLocalStorage();
 function runCore(scope,effects,fn,prepared=false,retainedLease=null,preparedPlan=null){
  if(!/^[a-f0-9]{64}$/.test(scope)||typeof scope!=='string'||!Array.isArray(effects)||effects.length>128||
    typeof fn!=='function'||local.getStore())throw fail();
  const queue=Array.from(effects,({name,id,argsDigest:expected})=>{
   if(!mutations.includes(name)||typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))throw fail();
   if(prepared&&!/^[a-f0-9]{64}$/.test(expected))throw fail();
   return {name,id,...(prepared?{expected}:{})};
  });
  if(new Set(queue.map(x=>x.id)).size!==queue.length)throw fail();
  const state={scope,queue,active:true,prepared,preparedPlan,preparedIndex:0,retainedLease,pending:new Set()};
  return local.run(state,async()=>{
   try{
    const result=await fn();
    // A prepared work item cannot report success after swallowing an
    // argument/method mismatch or leaving a declared effect unused.
    if((prepared||retainedLease!==null)&&(!state.active||state.queue.length||state.pending.size))throw fail();
    return result;
   }finally{state.active=false;}
  });
 }
 const run=(scope,effects,fn)=>{
  if(identity!==null&&(!Array.isArray(effects)||effects.length))throw fail();
  return runCore(scope,effects,fn);
 };
 function runPrepared(plan,fn){
  if(!isDurableRequestPlan(plan,identity))throw fail();
  return runCore(plan.scope,plan.effects,fn,true,null,plan);
 }
 function runRetainedRead(scope,lease,fn){
  if(!lease||typeof lease!=='object')throw fail();
  return runCore(scope,[],fn,false,lease);
 }
 // The token is private to the current runtime. A mode flag alone cannot
 // authorize a retained read or request a lease.
 const retainedReadLease=()=>local.getStore()?.retainedLease??null;
 function requestContext(name,args){
  const state=local.getStore();
  if(!state?.active)throw fail();
  // Prepared operations settle serially. A detached/parallel callback cannot
  // start another operation while an earlier outcome is unresolved.
  if((state.prepared||state.retainedLease!==null)&&state.pending.size){state.active=false;throw fail();}
  let context;
  if(!mutations.includes(name))context=Object.freeze({scope:state.scope});
  else{
   if(state.retainedLease!==null){state.active=false;throw fail();}
   const next=state.queue[0];
   try{if(next?.name!==name||next.expected!==undefined&&argsDigest(args)!==next.expected)throw fail();}
   catch{state.active=false;throw fail();}
   const selected=state.queue.shift();
   context=state.prepared?createPreparedEffectContext(state.preparedPlan,state.preparedIndex++,name,args,identity):
    Object.freeze({scope:state.scope,operationIds:Object.freeze([selected.id])});
  }
  if(state.prepared||state.retainedLease!==null)state.pending.add(context);
  return context;
 }
 function settleContext(context,ok){
  const state=local.getStore();
  if(!state||!state.prepared&&state.retainedLease===null)return;
  if(!state.pending.delete(context)){state.active=false;throw fail();}
  if(ok!==true)state.active=false;
 }
 const current=scope=>{
  const state=local.getStore();
  return state?.active===true&&state.scope===scope;
 };
 return Object.freeze({run,runPrepared,runRetainedRead,retainedReadLease,requestContext,settleContext,current});
}
function createNativeServiceRuntime({pin,transports,validators,journal,authorize,budget,requestIdentity=null,clock=Date.now,elapsed=()=>performance.now(),ownerLayoutWrite=null,ownerPreferenceWrite=null,logicalStorageVerifier=null}){
 const p=Object.freeze({...pin}),owner=transports[p.provider];
 if(ownerPreferenceWrite!==null){
  const v=require('./cloud-native-independent-preference-core');
  if(!v.isIndependentPreferenceBaseVerifier(ownerPreferenceWrite)||ownerPreferenceWrite.verificationKeyDigest===p.verificationKeyDigest||!Array.isArray(validators)||validators.some(x=>require('node:crypto').createHash('sha256').update(require('node:crypto').createPublicKey(x.publicKey).export({type:'spki',format:'der'})).digest('hex')===ownerPreferenceWrite.verificationKeyDigest))throw fail();
 }
 if(typeof authorize!=='function'||!owner||owner.resourceDigest!==p.resourceDigest)throw fail();
 const provider=createNativeProvider({...owner,provider:p.provider});
 const {domain,key,verificationKey,loadBase,verifyPin,resolveSlot,readGrant,readLatestPinProof}=journal;
 const sql=domain==='SQL quorum';
 if(!sql&&domain!=='Cloudflare DO'||nativeWriteLogKeyDigest(key)!==p.journalKeyDigest||
    ![resolveSlot,readGrant,readLatestPinProof].every(f=>typeof f==='function'))throw fail();
 const authorityNamespace=p.namespace;
 const members=sql?journal.members.map(m=>Object.freeze({...m})):null;
 const store=sql?createQuorumRetentionStore({authorityNamespace,members,binding:{...p,
  journalDomain:domain,ownerProvider:p.provider,ownerResourceDigest:p.resourceDigest,ownerEpoch:p.epoch}}):journal.store;
 if(!sql&&!require('./cloud-native-journal-store').journalVoter(store))throw fail();
 const retention=createRecoveryRetention({key:Buffer.from(key,key.length===64?'hex':'base64'),loadBase,verifyPin,budget,
  putIfAbsent:store.putIfAbsent,read:store.read});
 const scope=createRequestScope(requestIdentity);
 const openLog=async({operationId,scope,head,namedBatch})=>{
  // Resolve a retry to its original accepted time, predecessor and revision.
  // Never send SQL, parameters, room scope or journal key to the grant signer.
  const {readAt,acceptedAt,retainedHead,baseRevision}=structuredClone(await resolveSlot({operationId,head}));
  const binding={version:1,deploymentDigest:p.deploymentDigest,generation:p.generation,
   authorityDigest:p.authorityDigest,ownerProvider:p.provider,ownerResourceDigest:p.resourceDigest,
   ownerEpoch:p.epoch,journalDomain:domain,journalResourceDigest:p.journalResourceDigest,
   journalKeyDigest:p.journalKeyDigest,scope,operationId,readAt,acceptedAt};
  const batch={...namedBatch,baseRevision};
  const subjectDigest=sql?quorumGrantSubject(binding,key,batch,retainedHead):
    nativeWriteLogDoGrantSubject(nativeWriteLogDoBinding(binding,key,batch),retainedHead);
  const grantProof=await readGrant({subjectDigest,domain});
  const slot=createNativeWriteLogSlot({binding,retainedHead,key,verificationKey,verificationKeyDigest:p.verificationKeyDigest,
   grantProof,namedBatch:batch,now:clock});
  const options={slot,payloadStore:store.payloadStore,readLatestPinProof,now:clock};
  return sql?createQuorumLog({...options,authorityNamespace,members}):
    createNativeDoWriteLog({...journal.doTransport,...options,verificationKey,retainedLatestHead:retainedHead});
 };
 const runtime=createOwnerRuntime({pin:p,provider,validators,retention,openLog,budget,clock,elapsed,ownerLayoutWrite,ownerPreferenceWrite,requestIdentity,logicalStorageVerifier,requestContext:scope.requestContext,settleContext:scope.settleContext,retainedReadLease:scope.retainedReadLease,
  authorize:async ctx=>scope.current(ctx.scope)&&await authorize(ctx)===true&&scope.current(ctx.scope)});
 async function runRetainedRead(roomScope,fn){
  const lease=runtime.retainedLease();
  if(!lease)throw fail();
  const result=await scope.runRetainedRead(roomScope,lease,fn);
  // Do not return even a cached response under a different grant or an
  // expired/dirty incumbent; this path never renews a grant.
  if(runtime.retainedLease()!==lease)throw fail();
  return result;
 }
 // Fixed private host-global read: no ordinary services registry exposure,
 // caller-selected operation or new lease. The outer admitted host verifies
 // a separate one-shot host bootstrap grant and supplies only the exact scope.
 async function readHostBootstrap(grant,method){
  const {consumeHostBootstrapGrant,stageHostDeviceRows,stageHostCalendarRows,stageHostPushRows}=require('./cloud-native-host-device-bootstrap');
  const {scope:hostScope,args,readAt}=consumeHostBootstrapGrant(grant,p,method);
  const checkpoint=runtime.checkpoint();
  if(!checkpoint||['revision','index','digest','headDigest'].some(k=>checkpoint[k]!==p[k]))throw fail();
  return runRetainedRead(hostScope,async()=>{
   const ctx=scope.requestContext(method,args);let ok=false;
   try{
    const rows=await runtime.invoke(method,args,ctx);
    const result=method==='readHostDevices'?stageHostDeviceRows(p,rows):method==='readHostCalendarSnapshots'?stageHostCalendarRows(p,rows,readAt):stageHostPushRows(p,rows,args[0]);
    ok=true;return result;
   }finally{scope.settleContext(ctx,ok);}
  });
 }
 const readHostDeviceBootstrap=grant=>readHostBootstrap(grant,'readHostDevices');
 const readHostCalendarBootstrap=grant=>readHostBootstrap(grant,'readHostCalendarSnapshots');
 const readHostPushBootstrap=grant=>readHostBootstrap(grant,'readHostPushSubscriptions');
 return Object.freeze({run:scope.run,runPrepared:scope.runPrepared,runRetainedRead,readHostDeviceBootstrap,readHostCalendarBootstrap,readHostPushBootstrap,bindServices:runtime.bindServices,refresh:runtime.refresh,
  status:runtime.status,checkpoint:runtime.checkpoint,close:runtime.close,productionEligible:false});
}
module.exports={createNativeServiceRuntime,createRequestScope};
