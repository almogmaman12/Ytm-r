'use strict';
const {isDurableRequestIdentity}=require('./cloud-native-request-identity');
const {validIntent}=require('./cloud-native-alert-receipt');
const pending=()=>Object.freeze({status:'pending',applicationAck:false});
function createOwnerNativeMarkReadRoute({requestIdentity,runPrepared,verifyFleet,now=Date.now}={}){
 if(!isDurableRequestIdentity(requestIdentity)||typeof runPrepared!=='function'||typeof verifyFleet!=='function'||typeof now!=='function')throw Error('Independent mark-read unavailable');
 async function markOwnerRead({roomScope,intent,stillOwner}={}){
  try{
   const check=async()=>typeof stillOwner==='function'&&await stillOwner()===true&&await verifyFleet()===true&&await stillOwner()===true;
   if(typeof roomScope!=='string'||!/^[0-9a-f]{64}$/.test(roomScope)||!validIntent(intent)||!await check())return pending();
   const original=Object.freeze({...intent});
   // Future reads are rejected rather than clamped to a changing retry clock.
   // No effect or receipt issued; same UUID may retry once time catches up.
   const at=now();if(!Number.isSafeInteger(at)||original.readAt>at)return pending();
   const plan=await requestIdentity.prepare({scope:roomScope,requestId:original.operationId,effects:[{name:'savePreferences',args:[{scope:roomScope,readAt:original.readAt},true]}]});
   if(!await check())return pending();
   const result=await runPrepared(plan,async services=>{
    if(!await check()||typeof services?.ops?.markReadIndependent!=='function')throw Error('Independent mark-read unavailable');
    return services.ops.markReadIndependent(roomScope,original,check);
   });
   if(!await check()||result?.status!=='verified')return pending();
   return Object.freeze({status:'verified',operationId:original.operationId,applicationAck:false});
  }catch{return pending();}
 }
 return Object.freeze({markOwnerRead,productionEligible:false});
}
module.exports={createOwnerNativeMarkReadRoute};
