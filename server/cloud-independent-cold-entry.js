'use strict';
// Private qualification boundary for the actual independent_required relay
// mode and the first narrow existing named-read route. Production cannot
// accept an injected host, an environment flag, a wire token, fixture
// capability or provider-selected fallback. There is no hosted verifier
// capable of granting this mode today.
const fail=()=>Object.assign(Error('Cloud router configuration unavailable'),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
const scope=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const request=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(x);
const socket=x=>x!==null&&(typeof x==='object'||typeof x==='function');
const pendingShare=()=>Object.freeze({status:'pending',applicationAck:false});
const current=fn=>{try{return typeof fn==='function'&&fn()===true;}catch{return false;}};

// Fixed route; no general named dispatch or externally selected operation.
// The only live counterpart remains closed. Isolated callers must pass the
// existing private cold host factory and current authenticated owner closures.
function layoutBoundary({createHost,send,closeSocket}={}){
 const sessions=new WeakMap(),pending=new WeakMap();
 if(typeof createHost!=='function'){
   return Object.freeze({loadOwnerLayout:async()=>false});
 }
 if(typeof send!=='function'||typeof closeSocket!=='function')throw fail();
 const host=createHost({
   closeSocket(ws,code,reason){sessions.delete(ws);pending.delete(ws);return closeSocket(ws,code,reason);},
   send(ws,data){
     const bound=sessions.get(ws),call=pending.get(ws);
     // Final *local* owner/session identity is checked in the very turn that
     // the existing host releases its fully proof-gated response.
     if(!bound||!call||call.bound!==bound||!current(bound.stillOwner)||!current(call.stillOwner)||
       data?.type!=='phone_layout'||data.request!==call.request||data.expectedVersionSupported!==true)return false;
     return send(ws,data)===true;
   }
 });
 if(host?.productionEligible!==false||!['refresh','admit','sendVerified','removeSocket','close'].every(k=>typeof host[k]==='function'))throw fail();
 async function bindOwner({ws,roomScope,stillOwner,authenticate,authorize}={}){
   if(!socket(ws)||!scope(roomScope)||!current(stillOwner)||typeof authenticate!=='function'||typeof authorize!=='function'||sessions.has(ws))return false;
   const ticket=await host.admit(ws,{
     authenticate:async services=>current(stillOwner)&&await authenticate(services)===true&&current(stillOwner),
     authorize:async services=>current(stillOwner)&&await authorize(services)===true&&current(stillOwner)
   });
   if(!ticket||!current(stillOwner)){if(ticket)host.removeSocket(ws);return false;}
   sessions.set(ws,Object.freeze({roomScope,stillOwner,ticket}));return true;
 }
 async function loadOwnerLayout({ws,roomScope,request:rid,stillOwner}={}){
   if(!socket(ws)||!scope(roomScope)||!request(rid)||!current(stillOwner))return false;
   const bound=sessions.get(ws);
   if(!bound||bound.roomScope!==roomScope||!current(bound.stillOwner)||pending.has(ws))return false;
   const call=Object.freeze({bound,request:rid,stillOwner});pending.set(ws,call);
   try{
     return await host.sendVerified(bound.ticket,async services=>{
       if(sessions.get(ws)!==bound||pending.get(ws)!==call||!current(bound.stillOwner)||!current(stillOwner))throw fail();
       const value=await services.phoneLayout.load(bound.roomScope);
       if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['layout','updated','version'].includes(k))||
         !Object.hasOwn(value,'layout')||sessions.get(ws)!==bound||pending.get(ws)!==call||!current(bound.stillOwner)||!current(stillOwner))throw fail();
       if(value.layout===null){if(Object.keys(value).length!==1)throw fail();}
       else if(!value.layout||typeof value.layout!=='object'||Array.isArray(value.layout))throw fail();
       else if(Object.hasOwn(value,'version')){
         if(value.updated!==null||typeof value.version!=='string'||!require('./phone-layout').validLayoutExpectedVersion(value.version))throw fail();
       }else if(!Number.isSafeInteger(value.updated)||value.updated<0)throw fail();
       return {type:'phone_layout',request:rid,...value,expectedVersionSupported:true};
     })===true;
   }catch{return false;}
   finally{if(pending.get(ws)===call)pending.delete(ws);}
 }
 function removeSocket(ws){if(!socket(ws))return;sessions.delete(ws);pending.delete(ws);host.removeSocket(ws);}
 return Object.freeze({loadOwnerLayout,bindOwner,refresh:()=>host.refresh(),removeSocket,close:()=>host.close(),productionEligible:false});
}

function createProductionIndependentColdEntry(){
 if(arguments.length)throw fail();
 // Actual future private verifier construction must occur here from
 // separately qualified deployment resources and authenticated authority.
 // There is deliberately no setter or constructor injection. An isolated
 // adapter or signed test proof cannot bind this immutable production entry.
 const route=layoutBoundary();
 return Object.freeze({
   startup:async()=>{
     // Private no-argument trust loader: no fixture or environment can
     // supply a production enrollment. Even the existing DO-only hosted
     // capability contract is not the required universal authority proof.
     await require('./cloud-native-production-enrollment').loadProductionIndependentEnrollment();
     throw fail();
   },
   loadOwnerLayout:route.loadOwnerLayout,
   revokeOwnerShare:async()=>pendingShare(),
   markOwnerRead:async()=>pendingShare(),
   toggleOwnerPreference:async()=>pendingShare(),
   status:()=>Object.freeze({authorityVerified:false,authorizationReady:false,servicesReady:false,reason:'independent_authority_unqualified'}),
   productionEligible:false
 });
}
// This function is only the local isolated proof composition. It is never
// selected or imported by the production factory above.
function createFixtureIndependentOwnerLayoutEntry(options){return layoutBoundary(options);}
// Explicit isolated integration of the signed native-fleet host boundary.
// The production entry above cannot instantiate this from a request,
// imported fixture or environment toggle. A real provisioned authority
// loader and qualified owner-auth routing remain separate prerequisites.
function createFixtureIndependentFleetEntry({admission,requestIdentity,send=null,layoutBaseVerifier=null,preferenceBaseVerifier=null}={}){
 if(!require('./cloud-native-fleet-admission').isNativeFleetAdmission(admission)||
    !require('./cloud-native-request-identity').isDurableRequestIdentity(requestIdentity)||!admission.matchesRequestIdentity(requestIdentity)||send!==null&&typeof send!=='function')throw fail();
 const sessions=new WeakMap(),inflight=new WeakMap();
 let closed=false;
 const stagedHost=new Map();
 // Explicit isolated startup phases; opaque private snapshots, no socket
 // or room owner route, no cache readiness/ACK. No arbitrary operation API.
 async function stageHostProjection(kind,read,countField,status){
  if(closed||stagedHost.has(kind))throw fail();
  await admission.start();const g=admission.currentGeneration();
  if(!g)throw fail();
  const value=await admission[read]();
  if(closed||admission.currentGeneration()!==g||value?.status!==status)throw fail();
  stagedHost.set(kind,Object.freeze({g,value}));
  return Object.freeze({status:value.status,[countField]:value[countField],authorityVerified:true,authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 }
 async function stageHostDevices(){if(arguments.length)throw fail();return stageHostProjection('devices','readHostDeviceBootstrap','deviceCount','host_device_projection_staged');}
 async function stageHostCalendar(){if(arguments.length)throw fail();return stageHostProjection('calendar','readHostCalendarBootstrap','calendarCount','host_calendar_projection_staged');}
 async function stageHostPushSubscriptions(){if(arguments.length)throw fail();return stageHostProjection('push','readHostPushBootstrap','subscriptionCount','host_push_projection_staged');}
 const generation=()=>closed?null:admission.currentGeneration();
 async function bindOwner({ws,roomScope,stillOwner,authenticate,authorize}={}){
  if(!socket(ws)||!scope(roomScope)||!current(stillOwner)||sessions.has(ws)||inflight.has(ws)||
    typeof authenticate!=='function'||typeof authorize!=='function')return false;
  const call=Object.freeze({});inflight.set(ws,call);
  let g;try{await admission.start();g=generation();}catch{if(inflight.get(ws)===call)inflight.delete(ws);return false;}
  if(!g||inflight.get(ws)!==call||!current(stillOwner)){if(inflight.get(ws)===call)inflight.delete(ws);return false;}
  const fresh=()=>generation()===g&&current(stillOwner)&&inflight.get(ws)===call;
  try{
   const ok=await admission.run(roomScope,[],async services=>
    fresh()&&await authenticate(services)===true&&fresh()&&await authorize(services)===true&&fresh(),fresh);
   if(ok!==true||!fresh())return false;
   sessions.set(ws,Object.freeze({roomScope,g,stillOwner}));return true;
  }catch{return false;}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 async function revokeOwnerShare({ws,roomScope,request:rid,intent,stillOwner}={}){
  if(!socket(ws)||!scope(roomScope)||!request(rid)||!current(stillOwner)||inflight.has(ws))return pendingShare();
  const session=sessions.get(ws);
  if(!session||session.roomScope!==roomScope||!current(session.stillOwner))return pendingShare();
  const call=Object.freeze({});inflight.set(ws,call);
  // Recheck the exact socket/room and opaque generation across each async
  // preparation/materialization phase, including a demand-driven transfer.
  const pinFresh=()=>sessions.get(ws)===session&&inflight.get(ws)===call&&session.g===admission.currentPinnedGeneration()&&
   current(session.stillOwner)&&current(stillOwner);
  const fresh=()=>pinFresh()&&session.g===generation();
  try{
   await admission.start();
   if(!fresh())return pendingShare();
   // A call-specific guard is propagated into the runtime's actual named
   // authorizer, not merely checked before and after the public command.
   const route=require('./cloud-owner-native-share-route').createOwnerNativeShareRoute({
    requestIdentity,runPrepared:(plan,fn)=>admission.runPrepared(plan,fn,pinFresh),
    verifyFleet:()=>fresh()
   });
   const result=await route.revokeOwnerShare({roomScope,intent,stillOwner:fresh});
   if(!fresh()||result?.applicationAck!==false)return pendingShare();
   return result;
  }catch{return pendingShare();}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 async function markOwnerRead({ws,roomScope,request:rid,intent,stillOwner}={}){
  if(!socket(ws)||!scope(roomScope)||!request(rid)||!current(stillOwner)||inflight.has(ws))return pendingShare();
  const session=sessions.get(ws);
  if(!session||session.roomScope!==roomScope||!current(session.stillOwner))return pendingShare();
  const call=Object.freeze({});inflight.set(ws,call);
  // Recheck the exact socket/room and opaque generation across each async
  // preparation/materialization phase, including a demand-driven transfer.
  const pinFresh=()=>sessions.get(ws)===session&&inflight.get(ws)===call&&session.g===admission.currentPinnedGeneration()&&
   current(session.stillOwner)&&current(stillOwner);
  const fresh=()=>pinFresh()&&session.g===generation();
  try{
   await admission.start();
   if(!fresh())return pendingShare();
   // A call-specific guard is propagated into the runtime's actual named
   // authorizer, not merely checked before and after the public command.
   const route=require('./cloud-owner-native-mark-read-route').createOwnerNativeMarkReadRoute({
    requestIdentity,runPrepared:(plan,fn)=>admission.runPrepared(plan,fn,pinFresh),
    verifyFleet:()=>fresh()
   });
   const result=await route.markOwnerRead({roomScope,intent,stillOwner:fresh});
   if(!fresh()||result?.applicationAck!==false)return pendingShare();
   return result;
  }catch{return pendingShare();}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 // Existing authenticated owner only. This is a fixed pure layout read,
 // not a generic operation proxy. In particular configured layout leases
 // are read-shaped writes, so the retained-only runtime blocks them.
 // Do not call startup() here: it would try to renew authority and could
 // contact the unavailable coordinator.
 async function loadOwnerLayout({ws,roomScope,request:rid,stillOwner}={}){
  if(!send||!socket(ws)||!scope(roomScope)||!request(rid)||!current(stillOwner)||inflight.has(ws))return false;
  const session=sessions.get(ws);
  if(!session||session.roomScope!==roomScope||session.g!==generation()||!current(session.stillOwner))return false;
  const call=Object.freeze({});inflight.set(ws,call);
  const fresh=()=>sessions.get(ws)===session&&inflight.get(ws)===call&&session.g===generation()&&
   current(session.stillOwner)&&current(stillOwner);
  try{
   if(!fresh())return false;
   const value=await admission.runRetainedRead(roomScope,async services=>{
    if(!fresh())throw fail();
    const result=await services.phoneLayout.load(roomScope);
    if(!fresh())throw fail();
    return result;
   },fresh);
   if(!fresh()||!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['layout','updated','version'].includes(k))||
    !Object.hasOwn(value,'layout'))return false;
   if(value.layout===null){if(Object.keys(value).length!==1)return false;}
   else if(!value.layout||typeof value.layout!=='object'||Array.isArray(value.layout))return false;
   else if(Object.hasOwn(value,'version')){
    if(value.updated!==null||typeof value.version!=='string'||!require('./phone-layout').validLayoutExpectedVersion(value.version))return false;
   }else if(!Number.isSafeInteger(value.updated)||value.updated<0)return false;
   if(!fresh())return false;
   return send(ws,{type:'phone_layout',request:rid,...value,expectedVersionSupported:true})===true;
  }catch{return false;}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 // Explicit isolated owner predecessor paths. No user-visible contents,
 // caller-selected boot IDs or public HTTP/WS routing; authenticated socket
 // identity and exact generation persist through actual retained service call.
 async function stageOwnerPredecessor({ws,roomScope,stillOwner,intent},kind){
  if(!socket(ws)||!scope(roomScope)||!current(stillOwner)||inflight.has(ws))return pendingShare();
  const session=sessions.get(ws);
  if(!session||session.roomScope!==roomScope||session.g!==generation()||!current(session.stillOwner))return pendingShare();
  const helper=require('./cloud-native-owner-read-predecessor');
  let selected;
  try{if(kind==='share')selected=helper.shareIntent(intent);else if(intent!==undefined)return pendingShare();}catch{return pendingShare();}
  const call=Object.freeze({});inflight.set(ws,call);
  const fresh=()=>sessions.get(ws)===session&&inflight.get(ws)===call&&session.g===generation()&&current(session.stillOwner)&&current(stillOwner);
  try{
   const result=await admission.runRetainedRead(roomScope,async services=>{
    if(!fresh())throw fail();
    const value=kind==='share'?await services.aiShares.readOwnerSnapshotPredecessor(roomScope,selected,fresh):await services.system.readOwnerRelayPredecessor(roomScope,fresh);
    if(!fresh()||!helper.isOwnerPredecessor(value,roomScope,kind))throw fail();
    return value;
   },fresh);
   if(!fresh()||!helper.isOwnerPredecessor(result,roomScope,kind))return pendingShare();
   return result; // opaque private brand; JSON metadata has no contents/token
  }catch{return pendingShare();}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 async function readOwnerSharePredecessor(input){if(!input||typeof input!=='object'||Object.keys(input).length!==4||!['ws','roomScope','stillOwner','intent'].every(k=>Object.hasOwn(input,k)))return pendingShare();return stageOwnerPredecessor(input,'share');}
 async function readOwnerRelayPredecessor(input){if(!input||typeof input!=='object'||Object.keys(input).length!==3||!['ws','roomScope','stillOwner'].every(k=>Object.hasOwn(input,k)))return pendingShare();return stageOwnerPredecessor(input,'relay');}
 // Private source-only durable owner layout intent. No existing public
 // native/legacy layout frame is reinterpreted; production remains closed.
 async function saveOwnerLayoutIndependent({ws,roomScope,intent,stillOwner}={}){
  if(!layoutBaseVerifier||!socket(ws)||!scope(roomScope)||!current(stillOwner)||inflight.has(ws))return pendingShare();
  const session=sessions.get(ws);
  if(!session||session.roomScope!==roomScope||session.g!==generation()||!current(session.stillOwner))return pendingShare();
  const call=Object.freeze({});inflight.set(ws,call);
  const pinFresh=()=>sessions.get(ws)===session&&inflight.get(ws)===call&&session.g===admission.currentPinnedGeneration()&&current(session.stillOwner)&&current(stillOwner);
  const fresh=()=>pinFresh()&&session.g===generation();
  try{
   const route=require('./cloud-native-independent-layout-cas').createOwnerIndependentLayoutRoute({requestIdentity,baseVerifier:layoutBaseVerifier,
    runPrepared:(plan,fn)=>admission.runPrepared(plan,fn,pinFresh),verifyFleet:fresh,verifyCurrentBase:p=>fresh()&&admission.verifyCurrentLayoutBase(p)});
   const value=await route.save({roomScope,intent,stillOwner:pinFresh});
   if(!fresh()||value?.applicationAck!==false)return pendingShare();return value;
  }catch{return pendingShare();}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 // Existing owner socket / exact room / pinned generation only.
 // This route never sends a legacy receipt or updates the preference cache.
 async function toggleOwnerPreference({ws,roomScope,request:rid,intent,stillOwner}={}){
  if(!preferenceBaseVerifier||!socket(ws)||!scope(roomScope)||!request(rid)||!current(stillOwner)||inflight.has(ws))return pendingShare();
  const session=sessions.get(ws);
  if(!session||session.roomScope!==roomScope||session.g!==generation()||!current(session.stillOwner))return pendingShare();
  const call=Object.freeze({});inflight.set(ws,call);
  const pinFresh=()=>sessions.get(ws)===session&&inflight.get(ws)===call&&session.g===admission.currentPinnedGeneration()&&current(session.stillOwner)&&current(stillOwner);
  const fresh=()=>pinFresh()&&session.g===generation();
  try{
   const route=require('./cloud-native-independent-preference-cas').createOwnerIndependentPreferenceRoute({requestIdentity,baseVerifier:preferenceBaseVerifier,
    runPrepared:(plan,fn)=>admission.runPrepared(plan,fn,pinFresh),verifyFleet:fresh,
    // Same exact retained checkpoint/owner verification, not an ordinary layout read.
    verifyCurrentBase:p=>fresh()&&admission.verifyCurrentLayoutBase(p)});
   const value=await route.save({roomScope,intent,stillOwner:pinFresh});
   if(!fresh()||value?.applicationAck!==false)return pendingShare();return value;
  }catch{return pendingShare();}finally{if(inflight.get(ws)===call)inflight.delete(ws);}
 }
 function removeSocket(ws){if(socket(ws)){sessions.delete(ws);inflight.delete(ws);}}
 function close(){closed=true;stagedHost.clear();admission.close();}
 return Object.freeze({startup:admission.start,stageHostDevices,stageHostCalendar,stageHostPushSubscriptions,bindOwner,revokeOwnerShare,markOwnerRead,toggleOwnerPreference,
  loadOwnerLayout,readOwnerSharePredecessor,readOwnerRelayPredecessor,saveOwnerLayoutIndependent,status:admission.status,removeSocket,close,productionEligible:false});
}
module.exports={createProductionIndependentColdEntry,createFixtureIndependentOwnerLayoutEntry,createFixtureIndependentFleetEntry};
