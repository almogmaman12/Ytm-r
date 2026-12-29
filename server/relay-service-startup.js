'use strict';
// One startup order for the nine data services. These helpers initialize
// constructors already bound by their caller; neither selects a provider nor
// establishes authority. The legacy entrypoint retains its prior behavior.
const requireFn=(fn,name)=>{if(typeof fn!=='function')throw Error('Missing startup dependency: '+name);};
async function initializeServices(services,{portable,existingDevices,onDevices,onCalendar,onOptionalFailure}){
  const {cloudDevices,cloudCalendar,activity,aiShares,companionBackup,phoneLayout,listening,system,ops}=services;
  let loaded=[];
  if(portable){
    // Portable activation may not import an old file, bootstrap a schema or
    // fall back to a local store. The caller verifies authority around this
    // entire sequence, and each portable initializer checks existing schema.
    if(!cloudDevices||!cloudCalendar)throw Error('Persistent services required');
    await phoneLayout.init();
    loaded=await cloudDevices.initExisting();
    if(!Array.isArray(loaded))throw Error('Device load unconfirmed');
    await cloudCalendar.init();
  }else if(cloudDevices){
    loaded=await cloudDevices.init(existingDevices);
    await onDevices(loaded);
    await cloudCalendar.init();
    await onCalendar(cloudCalendar);
  }
  if(portable){if(await listening.init()!==true)throw Error('Listening initialization unconfirmed');await aiShares.init();}
  else{
    try{await listening.init();}catch{onOptionalFailure('listening');}
    try{await aiShares.init();}catch{onOptionalFailure('aiShares');}
  }
  await companionBackup.init();
  await activity.init();
  const systemReady=await system.init();
  if(portable&&systemReady!==true)throw Error('System initialization unconfirmed');
  const opsReady=await ops.init();
  if(portable&&opsReady!==true)throw Error('Operations initialization unconfirmed');
  return loaded;
}
function initializeLegacyRelayServices(services,{existingDevices=[],onDevices=()=>{},onCalendar=()=>{},onOptionalFailure=()=>{}}={}){
  for(const [name,fn] of Object.entries({onDevices,onCalendar,onOptionalFailure}))requireFn(fn,name);
  return initializeServices(services,{portable:false,existingDevices,onDevices,onCalendar,onOptionalFailure});
}
function initializePortableRelayServices(services){
  // No legacy callbacks or file input accepted by this entrypoint.
  if(arguments.length!==1)throw Error('Portable startup accepts verified services only');
  return initializeServices(services,{portable:true});
}
module.exports={initializeLegacyRelayServices,initializePortableRelayServices};
