'use strict';
// One startup order for the nine data services. These helpers initialize
// constructors already bound by their caller; neither selects a provider nor
// establishes authority. The legacy entrypoint retains its prior behavior.
const requireFn=(fn,name)=>{if(typeof fn!=='function')throw Error('Missing startup dependency: '+name);};
async function initializeServices(services,{portable,existingDevices,onDevices,onCalendar,onOptionalFailure,shouldContinue}){
  const check=()=>{if(!portable&&shouldContinue()!==true)throw Error('Relay startup stopped');};
  check();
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
    check();await onDevices(loaded);
    check();await cloudCalendar.init();
    check();await onCalendar(cloudCalendar);
  }
  if(portable){if(await listening.init()!==true)throw Error('Listening initialization unconfirmed');await aiShares.init();}
  else{
    check();try{await listening.init();}catch{onOptionalFailure('listening');}
    check();try{await aiShares.init();}catch{onOptionalFailure('aiShares');}
  }
  check();await companionBackup.init();
  check();await activity.init();
  check();const systemReady=await system.init();
  if(portable&&systemReady!==true)throw Error('System initialization unconfirmed');
  check();const opsReady=await ops.init();
  if(portable&&opsReady!==true)throw Error('Operations initialization unconfirmed');
  check();return loaded;
}
function initializeLegacyRelayServices(services,{existingDevices=[],onDevices=()=>{},onCalendar=()=>{},onOptionalFailure=()=>{},shouldContinue=()=>true}={}){
  for(const [name,fn] of Object.entries({onDevices,onCalendar,onOptionalFailure,shouldContinue}))requireFn(fn,name);
  return initializeServices(services,{portable:false,existingDevices,onDevices,onCalendar,onOptionalFailure,shouldContinue});
}
function initializePortableRelayServices(services){
  // No legacy callbacks or file input accepted by this entrypoint.
  if(arguments.length!==1)throw Error('Portable startup accepts verified services only');
  return initializeServices(services,{portable:true});
}
// During actual relay shutdown only: a client that does not acknowledge the
// close handshake must not consume the entire final persistence deadline.
async function closeRelaySockets(wss,{waitMs=500,clock=globalThis}={}){
  for(const client of wss.clients){try{client.close(1001,'server restarting');}catch{}}
  const closed=new Promise(resolve=>{try{wss.close(()=>resolve(true));}catch{resolve(false);}});
  let timer;
  try{
    const graceful=await Promise.race([closed,new Promise(resolve=>{timer=clock.setTimeout(()=>resolve(false),waitMs);})]);
    if(!graceful)for(const client of wss.clients){try{client.terminate();}catch{}}
    return graceful;
  }finally{clock.clearTimeout(timer);}
}
// Only publish a newly loaded subscription set once all rows have been
// processed. A startup retry must not retain a subscription revoked after a
// previous partial initialization; an unavailable load must not look empty.
function replaceCalendarSubscriptions(target,rows,push,now=Date.now){
  if(!Array.isArray(rows))throw Error('Calendar subscriptions unconfirmed');
  const next=new Map(),cutoff=now()-86400000;
  for(const row of rows){
    if(!row||!push.endpoint(row.url)||!/^[0-9a-f]{64}$/.test(row.roomKey))continue;
    const sent=new Map(Object.entries(row.sent||{}).filter(([key,at])=>/^[0-9a-f]{64}$/.test(key)&&Number.isFinite(at)&&at>cutoff));
    next.set(row.url,{roomKey:row.roomKey,sent,pending:new Set(),keys:push.subscriptionKeys(row.keys)});
  }
  target.clear();for(const [url,value] of next)target.set(url,value);
}
module.exports={initializeLegacyRelayServices,initializePortableRelayServices,closeRelaySockets,replaceCalendarSubscriptions};
