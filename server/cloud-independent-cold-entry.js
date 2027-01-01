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
   startup:async()=>{throw fail();},
   loadOwnerLayout:route.loadOwnerLayout,
   status:()=>Object.freeze({authorityVerified:false,authorizationReady:false,servicesReady:false,reason:'independent_authority_unqualified'}),
   productionEligible:false
 });
}
// This function is only the local isolated proof composition. It is never
// selected or imported by the production factory above.
function createFixtureIndependentOwnerLayoutEntry(options){return layoutBoundary(options);}
module.exports={createProductionIndependentColdEntry,createFixtureIndependentOwnerLayoutEntry};
