'use strict';
// Host-only durable identity and route admission. Same private verifier brand
// and exact effect contract as the portable leaf; no alternate constructor.
const {isDurableRequestIdentity}=require('./cloud-native-request-identity');
const {isIndependentLayoutBaseVerifier,createIndependentLayoutBaseVerifier,namedArgs,checkNamedLayoutEffect,normalizeIndependentLayoutIntent:intentOf}=require('./cloud-native-independent-layout-core');
const fail=()=>Error('Independent layout CAS unconfirmed');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pending=()=>Object.freeze({status:'pending',applicationAck:false,productionEligible:false});
function createOwnerIndependentLayoutRoute({requestIdentity,baseVerifier,runPrepared,verifyFleet,verifyCurrentBase}={}){
 if(!isDurableRequestIdentity(requestIdentity)||typeof requestIdentity.readPrepared!=='function'||typeof requestIdentity.prepareAbsent!=='function'||
 !isIndependentLayoutBaseVerifier(baseVerifier)||![runPrepared,verifyFleet,verifyCurrentBase].every(f=>typeof f==='function'))throw fail();
 async function save({roomScope,intent,stillOwner}={}){
  try{
   const original=intentOf(intent),check=async()=>typeof stillOwner==='function'&&await stillOwner()===true&&await verifyFleet()===true&&await stillOwner()===true;
   if(!hex(roomScope)||!await check())return pending();
   const retained=await requestIdentity.readPrepared({scope:roomScope,requestId:original.operationId,validateRetained:async({effects})=>{
    if(effects.length!==1||effects[0].name!=='saveLayoutIfCurrent'||!Array.isArray(effects[0].args)||effects[0].args.length!==4)return false;
    const [scope,layout,expected,typed]=effects[0].args;
    try{return scope===roomScope&&same(typed.intent,original)&&!!checkNamedLayoutEffect(scope,layout,expected,typed)&&baseVerifier.verifyRetained(scope,typed.intent,typed.base,typed.baseProof)&&await check();}catch{return false;}
   }});
   if(!await check())return pending();
   let plan,args;
   if(retained.status==='present'){plan=retained.plan;args=retained.effects[0].args;}
   else if(retained.status==='absent'){
    const {base,proof}=await baseVerifier.read(roomScope,original);
    if(!await check()||await verifyCurrentBase(base.pin)!==true||!await check())return pending();
    args=namedArgs(roomScope,original,base,proof);
    plan=await requestIdentity.prepareAbsent(retained,[{name:'saveLayoutIfCurrent',args}]);
   }else return pending();
   if(!await check())return pending();
   const result=await runPrepared(plan,async services=>{
    if(!await check()||typeof services?.phoneLayout?.saveIndependentLayout!=='function')throw fail();
    // Existing authenticated journal retry may resolve the original terminal
    // slot; do not require the old base still be current or re-read it.
    return services.phoneLayout.saveIndependentLayout(...args,check);
   });
   if(!await check()||result?.status!=='verified'||result.applicationAck!==false)return pending();
   return Object.freeze({status:'verified',operationId:original.operationId,applicationAck:false,productionEligible:false});
  }catch{return pending();}
 }
 return Object.freeze({save,productionEligible:false});
}
module.exports={isIndependentLayoutBaseVerifier,createIndependentLayoutBaseVerifier,createOwnerIndependentLayoutRoute,namedArgs,checkNamedLayoutEffect};
