'use strict';
// Fixed already-authenticated owner ingress for the independent fleet. The
// current production cold entry cannot construct it until host qualification.
// No fallback to legacy receipts/SQL, no client-selected named operation.
const {isDurableRequestIdentity}=require('./cloud-native-request-identity');
const {validIntent}=require('./cloud-native-share-revoke-receipt');
const pending=()=>Object.freeze({status:'pending',applicationAck:false});
const scope=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const current=async fn=>typeof fn==='function'&&await fn()===true;
function createOwnerNativeShareRoute({requestIdentity,runPrepared,verifyFleet}={}){
 if(!isDurableRequestIdentity(requestIdentity)||typeof runPrepared!=='function'||typeof verifyFleet!=='function')throw Error('Independent revocation unavailable');
 async function revokeOwnerShare({roomScope,intent,stillOwner}={}){
  try{
   if(!scope(roomScope)||!validIntent(intent)||!await current(stillOwner)||!await current(verifyFleet))return pending();
   const original=Object.freeze({...intent});
   const versions={configVersion:original.configVersion,linkVersion:original.linkVersion};
   const check=async()=>await current(stillOwner)&&await current(verifyFleet)&&await current(stillOwner);
   const plan=await requestIdentity.prepare({scope:roomScope,requestId:original.operationId,effects:[{name:'revokeShare',args:[roomScope,original.shareId,versions]}]});
   if(!await check())return pending();
   const result=await runPrepared(plan,async services=>{
    if(!await check()||typeof services?.aiShares?.revokeSelectedIndependent!=='function')throw Error('Independent revocation unavailable');
    await services.aiShares.init();
    if(!await check())throw Error('Independent revocation unavailable');
    return services.aiShares.revokeSelectedIndependent(roomScope,original,check);
   });
   if(!await check()||!result||Object.keys(result).length!==1)return pending();
   // Not a legacy-native receipt. Until the independently qualified host
   // provides its terminal proof and the client validates that new receipt
   // contract, no wire application ACK may be synthesized from this result.
   if(result.revoked===original.shareId)return Object.freeze({status:'verified',revoked:original.shareId,operationId:original.operationId,applicationAck:false});
   if(result.outcome==='no_effect')return Object.freeze({status:'no_effect',operationId:original.operationId,applicationAck:false});
   return pending();
  }catch{return pending();}
 }
 return Object.freeze({revokeOwnerShare,productionEligible:false});
}
module.exports={createOwnerNativeShareRoute};
