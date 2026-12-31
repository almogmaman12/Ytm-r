'use strict';
// Test-only ledger for successful local named invocations. It does not certify
// hosts, authorize operations, enable replay, or change the application API.
const assert=require('node:assert/strict');
const exactGroups=Object.freeze({
  appCore:Object.freeze(['importDevices','listDevices','lookupDevice','readLayoutLease','readShareSnapshot','recordShareAccess','renameDevice','revokeDevice','revokeShare','saveLayoutIfCurrent','saveShareSnapshotIfCurrent','setDeviceAccess','setDeviceProfile']),
  shareLifecycle:Object.freeze(['confirmShareAccess','createShare','failShareSync','heartbeatShare','listShares','readShare','readShareByHash','readShareForSync','readShareSnapshot','reconfigureShare','revokeShare','rotateShare','saveShareSnapshotIfCurrent']),
  batches:Object.freeze(['clearListening','exportListening','flushOps','flushSystem','getListeningSettings','getOpsPreferences','listeningStats','pruneListening','pruneOps','pruneSystem','setListeningSettings','setOpsPreferences','startRelay','upsertListening']),
  operations:Object.freeze(['appendActivity','deleteCalendar','deleteCompanionBackup','flushOps','flushSystem','getCompanionBackup','insertDevice','listListeningSettings','loadCalendar','loadLayout','loadNotificationKey','loadPreferences','loadSubscriptions','measureTableStorage','pruneActivity','putCompanionBackup','readActivity','readConnections','readEvents','readHostCalendarSnapshots','readHostDevices','readHostPushSubscriptions','readLatency','readOpsBreakdown','readRelaySession','readRelaySessions','readUsageTotals','recordNotifications','saveCalendar','saveLayout','savePreferences','setListeningSettings','startRelay','subscribe','unsubscribe'])
});
function trackSuccessful(api,group){
  assert(Object.hasOwn(exactGroups,group));
  const expected=exactGroups[group],seen=new Set(),wrapped=Object.create(null);
  for(const method of expected)assert.equal(typeof api[method],'function',method);
  for(const [method,fn] of Object.entries(api)){
    wrapped[method]=async(...args)=>{
      const result=await fn(...args);seen.add(method);return result;
    };
  }
  return Object.freeze({api:Object.freeze(wrapped),verify(){assert.deepEqual([...seen].sort(),[...expected].sort(),group+' successful named operation coverage');}});
}
module.exports={exactGroups,trackSuccessful};
