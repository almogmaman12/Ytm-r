'use strict';
// Review inventory, NOT an authorization, replay allowlist, or routing policy.
// A new named operation or application table must receive explicit review before
// the journal coverage acceptance test can pass. All listed methods still need
// their native fence and their actual caller authorization.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {methods}=require('./cloud-named-dispatch');
const {mutations}=require('./cloud-native-named-journal');
const {operations}=require('./cloud-operations');
const {schemas}=require('./cloud-portable');
const groups={
  scopedRead:[
    'getCompanionBackup','getListeningSettings','getOpsPreferences','listDevices',
    'listListeningSettings','listShares','listeningStats','loadLayout','loadPreferences',
    'lookupDevice','exportListening','measureTableStorage','readActivity','readConnections',
    'readEvents','readHostCalendarSnapshots','readHostDevices','readHostPushSubscriptions',
    'readLatency','readOpsBreakdown','readRelaySession','readRelaySessions','readShare',
    'readShareByHash','readShareForSync','readShareSnapshot','readUsageTotals'
  ],
  readActuallyWrites:[
    'confirmShareAccess','loadCalendar','loadNotificationKey','loadSubscriptions','readLayoutLease'
  ],
  securityOrConsentMutation:[
    'importDevices','insertDevice','revokeDevice','setDeviceAccess','setDeviceProfile',
    'createShare','reconfigureShare','rotateShare','revokeShare','subscribe','unsubscribe',
    'deleteCalendar','deleteCompanionBackup','clearListening'
  ],
  scopedMutationNeedsTypedConflictAndReceipt:[
    'renameDevice','saveCalendar','saveLayout','saveLayoutIfCurrent','setListeningSettings',
    'savePreferences','setOpsPreferences','putCompanionBackup','saveShareSnapshotIfCurrent',
    'heartbeatShare','failShareSync','recordNotifications','recordShareAccess','upsertListening'
  ],
  backgroundMutationNeedsRetentionOrIdempotencyReview:[
    'appendActivity','flushOps','flushSystem','pruneActivity','pruneListening','pruneOps',
    'pruneSystem','startRelay'
  ]
};
const tableFamilies={
  identity:['ytmr_devices_v1','ytmr_migrations_v1'],
  calendar:['ytmr_calendar_v1','ytmr_push_v1','ytmr_private_config_v1'],
  activity:['ytmr_device_activity_v1'],
  documentSharing:['ytmr_ai_shares_v1'],
  companionBackup:['ytmr_companion_backup_v1'],
  phoneLayout:['ytmr_phone_layout_v1'],
  listening:['ytmr_listening_sessions_v1','ytmr_listening_settings_v1'],
  system:['ytmr_connections_v1','ytmr_relay_sessions_v1','ytmr_usage_v1'],
  ops:['ytmr_ops_events_v1','ytmr_ops_latency_v1','ytmr_ops_metrics_v1','ytmr_ops_prefs_v1']
};
test('explicit review inventory covers the full named API on all four dialects',()=>{
  const declared=Object.values(groups).flat();
  assert.deepEqual([...mutations].sort(),declared.filter(n=>!groups.scopedRead.includes(n)).sort());
  assert.equal(new Set(declared).size,declared.length,'operation classified more than once');
  assert.deepEqual(declared.sort(),[...methods].sort());
  for(const provider of ['Neon','Supabase','Cloudflare D1','Turso']){
    const names=Object.keys(operations(provider,()=>{throw Error('Inventory only; no DB calls');})).sort();
    assert.deepEqual(names,declared);
  }
});
test('successful local operation coverage groups cover all 68 named methods without a gap',()=>{
  const {exactGroups}=require('./cloud-operation-coverage-fixture');
  assert.deepEqual([...new Set(Object.values(exactGroups).flat())].sort(),[...methods].sort());
});
test('all 18 current tables have an explicit family in the nine-service review inventory',()=>{
  const declared=Object.values(tableFamilies).flat();
  assert.equal(Object.keys(tableFamilies).length,9);
  assert.equal(new Set(declared).size,declared.length);
  assert.deepEqual(declared.sort(),Object.keys(schemas).sort());
  // Tables have overlapping owners; the primary family is an inventory index,
  // not proof of exclusive access, referential integrity or service coverage.
});
test('typed fixture coverage is narrower than its underlying named operations',()=>{
  // Existing local synthetic types. These names DO NOT authorize generic
  // saveLayoutIfCurrent or setOpsPreferences, and are not live replayable.
  const {supported}=require('./cloud-journal-orchestration');
  // The existing warning-enable effect now has a narrow staged native fixture.
  // It does NOT admit arbitrary preference writes, hosted operation or live ACK.
  // The prospective metric still requires independent system admission.
  assert.deepEqual([...supported].sort(),['alert-mark-read','calendar-refresh','cloud-warning-enable','layout-create','layout-update']);
  assert.ok(groups.scopedMutationNeedsTypedConflictAndReceipt.includes('saveLayoutIfCurrent'));
  assert.ok(groups.scopedMutationNeedsTypedConflictAndReceipt.includes('saveCalendar'));
  assert.ok(groups.scopedMutationNeedsTypedConflictAndReceipt.includes('setOpsPreferences'));
  assert.ok(groups.readActuallyWrites.includes('confirmShareAccess'));
  assert.ok(groups.readActuallyWrites.includes('readLayoutLease'));
  assert.ok(groups.backgroundMutationNeedsRetentionOrIdempotencyReview.includes('flushOps'));
  assert.ok(!supported.includes('ops-metric-refresh'));
  assert.ok(supported.includes('cloud-warning-enable'));
});
