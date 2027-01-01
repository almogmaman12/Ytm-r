'use strict';
// Existing owner overview route, explicit typed read only. No arbitrary
// scope/provider/SQL, writes, legacy fallback, or production fixture grant.
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const safe=status=>Object.freeze({status,productionEligible:false,authorityGranted:false,applicationAck:false});
const isolatedBridges=new WeakSet();
async function createIsolatedArchivedPreferenceReadBridge(router){
 // Load the staged adapter only when the trusted isolated fixture explicitly
 // asks. Relay startup never imports local PG engines or fixture secrets.
 const {retiredPreferenceReadRouterScope}=await import('./cloud-retired-preference-read-router-fixture.mjs');
 const scope=retiredPreferenceReadRouterScope(router);if(!hex(scope))throw Error('Unqualified archived preference reader');
 const bridge=Object.freeze({scope,async read(){return router.read();}});isolatedBridges.add(bridge);return bridge;
}
function createOwnerArchivedPreferenceAdmission({mode='relay',bridge=null}={}){
 if(!['relay','isolated'].includes(mode)||bridge!==null&&(mode!=='isolated'||!isolatedBridges.has(bridge)))throw Error('Unqualified archived preference admission');
 const handles=value=>!!value&&typeof value==='object'&&Object.hasOwn(value,'journalRead');
 async function dispatch(value,{scope,verifyOwner}={}){
  if(!handles(value))throw Error('Legacy request outside archived preference admission');
  if(!exact(value,['request','journalRead'])||typeof value.request!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(value.request)||
      !exact(value.journalRead,['version','type'])||value.journalRead.version!==1||value.journalRead.type!=='accepted-preference'||!hex(scope))return safe('invalid_request');
  try{
   if(typeof verifyOwner!=='function'||await verifyOwner()!==true)return safe('admission_unconfirmed');
   if(!bridge)return safe('unavailable_unqualified');
   if(scope!==bridge.scope)return safe('admission_unconfirmed');
   const result=await bridge.read();
   if(await verifyOwner()!==true||scope!==bridge.scope)return safe('admission_unconfirmed');
   if(!exact(result,['status','reason','row','revision','productionEligible','authorityGranted','applicationAck'])||
      result.status!=='retired_preference_read_verified_fixture'||result.reason!==null||result.productionEligible!==false||result.authorityGranted!==false||result.applicationAck!==false||
      !exact(result.row,['scope','data'])||result.row.scope!==scope||typeof result.row.data!=='string'||Buffer.byteLength(result.row.data)>65536||
      typeof result.revision!=='string'||!/^(0|[1-9]\d{0,18})$/.test(result.revision))return safe('proof_unconfirmed');
   // Local synthetic bridge only. The production route cannot accept this
   // bridge or return fixture row data. No mutation or permission grant.
   return Object.freeze({...safe('verified_fixture_read'),row:Object.freeze(structuredClone(result.row)),revision:result.revision});
  }catch{return safe('proof_unconfirmed');}
 }
 return Object.freeze({handles,dispatch,productionEligible:false});
}
module.exports={createOwnerArchivedPreferenceAdmission,createIsolatedArchivedPreferenceReadBridge};
