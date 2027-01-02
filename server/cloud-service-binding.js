'use strict';
// Provider-neutral constructor wiring. This module never grants authority,
// creates databases, selects a provider, migrates schemas, or runs raw SQL.
// An already-fenced router supplies operations and an independently verified
// existing-schema initializer. The v1 entry point uses the same constructor helpers without changing its authority or DDL behavior.
const {methods}=require('./cloud-named-dispatch');
const {createDeviceStore}=require('./neon-store');
const {createCalendarCloud}=require('./calendar-neon');
const {createActivity}=require('./device-activity');
const {createAiShares}=require('./ai-shares');
const {createCompanionBackup}=require('./companion-backup');
const {createPhoneLayoutStore}=require('./phone-layout');
const {createListeningStore}=require('./listening-stats');
const {createSystem}=require('./system-center');
const {createOps}=require('./system-ops');

// Shared construction used by the existing PostgreSQL/local relay and, only
// after independent authority qualification, by the portable mode. Neither
// factory makes a provider eligible or performs database initialization.
function createTelemetryServices({query,operations=null,schemaInitializer=null,now=Date.now,onAlert=()=>{},alertJournal=null,warningJournal=null,nativeAlertReceipts=null,ownerRelaySessionPin=null,ownerPreferenceWrite=null,qualifiedLogicalStorageRead=null}){
  // The explicitly staged factory is an alert-only capability; building
  // the ordinary system telemetry service here would reopen mixed writes.
  if(warningJournal!==null){
    if(alertJournal!==null)throw Error('Staged service capabilities must remain separate');
    return Object.freeze({ops:createOps(query,{operations,schemaInitializer,now,onAlert,warningJournal})});
  }
  if(alertJournal!==null)return Object.freeze({ops:createOps(query,{operations,schemaInitializer,now,onAlert,alertJournal})});
  return Object.freeze({
    system:createSystem(query,{operations,schemaInitializer,now,ownerRelaySessionPin,qualifiedLogicalStorageRead}),
    ops:createOps(query,{operations,schemaInitializer,now,onAlert,alertJournal,nativeAlertReceipts,ownerPreferenceWrite})
  });
}
function createApplicationServices({query,operations=null,schemaInitializer=null,now=Date.now,
  pcCode,calendarSecure,leases=false,isOnline=()=>false,layoutJournal=null,calendarJournal=null,nativeShareRevokeReceipts=null,nativeBackupDeleteReceipts=null,ownerSnapshotRead=false,ownerLayoutWrite=null}){
  const opts={operations,schemaInitializer,now};
  if(calendarJournal!==null){
    if(layoutJournal!==null)throw Error('Staged service capabilities must remain separate');
    return Object.freeze({cloudCalendar:createCalendarCloud(query,operations,{schemaInitializer,calendarJournal})});
  }
  // Do not construct unrelated legacy writers when using an explicitly
  // staged layout capability, matching the alert-only staged factory.
  if(layoutJournal!==null)return Object.freeze({
    phoneLayout:createPhoneLayoutStore(query,{...opts,leases,layoutJournal})
  });
  return Object.freeze({
    cloudDevices:query?createDeviceStore(query,operations,{schemaInitializer}):null,
    cloudCalendar:query?createCalendarCloud(query,operations,{schemaInitializer}):null,
    activity:createActivity(query,opts),
    aiShares:createAiShares(query,{...opts,isOnline,nativeShareRevokeReceipts,ownerSnapshotRead}),
    companionBackup:createCompanionBackup(query,pcCode,calendarSecure,operations,{schemaInitializer,nativeBackupDeleteReceipts}),
    phoneLayout:createPhoneLayoutStore(query,{...opts,leases,layoutJournal,ownerLayoutWrite}),
    listening:createListeningStore(query,now,{...opts,schemaInitializer:schemaInitializer??undefined})
  });
}

function createPortableServices({operations,telemetryOperations=operations,verifyExistingSchema,
  pcCode,calendarSecure,leases=false,now=Date.now,isOnline=()=>false,onAlert=()=>{},
  onRawQuery=()=>{},ownerReadOptions=null,ownerLayoutWrite=null,ownerPreferenceWrite=null,qualifiedLogicalStorageRead=null}={}){
  for(const adapter of [operations,telemetryOperations]){
    if(!adapter||methods.some(name=>typeof adapter[name]!=='function'))
      throw Error('Complete named operation adapter required');
  }
  if([verifyExistingSchema,pcCode,calendarSecure,now,isOnline,onAlert,onRawQuery]
    .some(fn=>typeof fn!=='function'))throw Error('Portable service dependencies required');
  if(ownerReadOptions!==null&&(!ownerReadOptions||typeof ownerReadOptions!=='object'||Object.keys(ownerReadOptions).length!==2||
    typeof ownerReadOptions.shareSnapshotRead!=='boolean'||!Object.hasOwn(ownerReadOptions,'relaySessionPin')))throw Error('Invalid private owner read configuration');
  // Some services use rawQuery truthiness as the persistent-mode flag.
  // Deliberately supply a function, not null (which selects memory mode).
  // No PostgreSQL fallbacks can reach the selected provider through this path.
  const rawQuery=async()=>{onRawQuery();throw Error('Raw database query disabled in portable mode');};
  const schemaInitializer=async()=>{
    // The supplied check MUST authenticate the precise existing schema under
    // the selected provider's generation/fence. Do not memoize it here; only
    // the authority layer can safely cache validation for a verified generation.
    if(await verifyExistingSchema()!==true)throw Error('Portable schema not verified');
  };
  return Object.freeze({
    rawQuery,
    ...createApplicationServices({query:rawQuery,operations,schemaInitializer,now,pcCode,calendarSecure,leases,isOnline,ownerSnapshotRead:ownerReadOptions?.shareSnapshotRead===true,ownerLayoutWrite}),
    ...createTelemetryServices({query:rawQuery,operations:telemetryOperations,schemaInitializer,now,onAlert,ownerRelaySessionPin:ownerReadOptions?.relaySessionPin??null,ownerPreferenceWrite,qualifiedLogicalStorageRead})
  });
}
module.exports={createPortableServices,createApplicationServices,createTelemetryServices};

