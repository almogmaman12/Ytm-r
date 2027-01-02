'use strict';
// Host-only route. Authenticated original request UUID lookup is mandatory;
// a missing/unknown lookup cannot create a different intent or predecessor.
const {isDurableRequestIdentity}=require('./cloud-native-request-identity');
const {isIndependentPreferenceBaseVerifier,namedArgs,checkNamedPreferenceEffect,normalizeIndependentPreferenceIntent:intentOf}=require('./cloud-native-independent-preference-core');
const pending=()=>Object.freeze({status:'pending',applicationAck:false,productionEligible:false});
const fail=()=>Error('Independent preference CAS unconfirmed');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function createOwnerIndependentPreferenceRoute({requestIdentity,baseVerifier,runPrepared,verifyFleet,verifyCurrentBase}={}){
 if(!isDurableRequestIdentity(requestIdentity)||typeof requestIdentity.readPrepared!=='function'||typeof requestIdentity.prepareAbsent!=='function'||
 !isIndependentPreferenceBaseVerifier(baseVerifier)||![runPrepared,verifyFleet,verifyCurrentBase].every(f=>typeof f==='function'))throw fail();
 async function save({roomScope,intent,stillOwner}={}){
  try{
   const original=intentOf(intent),check=async()=>typeof stillOwner==='function'&&await stillOwner()===true&&await verifyFleet()===true&&await stillOwner()===true;
   if(!hex(roomScope)||!await check())return pending();
   const retained=await requestIdentity.readPrepared({scope:roomScope,requestId:original.operationId,validateRetained:async({effects})=>{
    if(effects.length!==1||effects[0].name!=='savePreferences'||!Array.isArray(effects[0].args)||effects[0].args.length!==3)return false;
    const [value,flag,typed]=effects[0].args;
    try{return value.scope===roomScope&&same(typed.intent,original)&&!!checkNamedPreferenceEffect(value,flag,typed)&&baseVerifier.verifyRetained(roomScope,typed.intent,typed.base,typed.baseProof)&&await check();}catch{return false;}
   }});
   if(!await check())return pending();
   let plan,args;
   if(retained.status==='present'){plan=retained.plan;args=retained.effects[0].args;}
   else if(retained.status==='absent'){
    const {base,proof}=await baseVerifier.read(roomScope,original);
    if(!await check()||await verifyCurrentBase(base.pin)!==true||!await check())return pending();
    args=namedArgs(roomScope,original,base,proof);
    plan=await requestIdentity.prepareAbsent(retained,[{name:'savePreferences',args}]);
   }else return pending();
   if(!await check())return pending();
   const result=await runPrepared(plan,async services=>{
    if(!await check()||typeof services?.ops?.togglePreferenceIndependent!=='function')throw fail();
    return services.ops.togglePreferenceIndependent(...args,check);
   });
   if(!await check()||result?.status!=='verified'||result.applicationAck!==false)return pending();
   return Object.freeze({status:'verified',operationId:original.operationId,applicationAck:false,productionEligible:false});
  }catch{return pending();}
 }
 return Object.freeze({save,productionEligible:false});
}
module.exports={createOwnerIndependentPreferenceRoute};
