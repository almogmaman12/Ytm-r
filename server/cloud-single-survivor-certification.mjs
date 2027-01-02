// Fixed hosted certification acceptance contract, not a test runner, authority,
// provider client, production eligibility gate, or proof signer. All inputs
// are public/sanitized evidence digests; never accept provider credentials.
import {createHash,createPublicKey,verify} from 'node:crypto';
import named from './cloud-named-dispatch.js';
import portable from './cloud-portable.js';

const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const providers=['Neon','Supabase','Cloudflare D1','Turso'];
const services=['activity','aiShares','cloudCalendar','cloudDevices','companionBackup','listening','ops','phoneLayout','system'];
// Reviewed read-only set from cloud-journal-operation-inventory.test.js.
// Everything else requires independent acceptance + native commit before ACK,
// including read-shaped mutations. A registry change requires new review.
const reads=[
'exportListening','getCompanionBackup','getListeningSettings','getOpsPreferences','listDevices','listListeningSettings',
'listShares','listeningStats','loadLayout','loadPreferences','lookupDevice','measureTableStorage','readActivity',
'readConnections','readEvents','readHostCalendarSnapshots','readHostDevices','readHostPushSubscriptions','readLatency',
'readOpsBreakdown','readRelaySession','readRelaySessions','readShare','readShareByHash','readShareForSync','readShareSnapshot','readUsageTotals'
];
const writes=[
'appendActivity','clearListening','confirmShareAccess','createShare','deleteCalendar','deleteCompanionBackup','failShareSync',
'flushOps','flushSystem','heartbeatShare','importDevices','insertDevice','loadCalendar','loadNotificationKey','loadSubscriptions',
'pruneActivity','pruneListening','pruneOps','pruneSystem','putCompanionBackup','readLayoutLease','reconfigureShare','recordNotifications',
'recordShareAccess','renameDevice','revokeDevice','revokeShare','rotateShare','saveCalendar','saveLayout','saveLayoutIfCurrent',
'savePreferences','saveShareSnapshotIfCurrent','setDeviceAccess','setDeviceProfile','setListeningSettings','setOpsPreferences',
'startRelay','subscribe','unsubscribe','upsertListening'
];
const tables=[
'ytmr_ai_shares_v1','ytmr_calendar_v1','ytmr_companion_backup_v1','ytmr_connections_v1','ytmr_device_activity_v1',
'ytmr_devices_v1','ytmr_listening_sessions_v1','ytmr_listening_settings_v1','ytmr_migrations_v1','ytmr_ops_events_v1',
'ytmr_ops_latency_v1','ytmr_ops_metrics_v1','ytmr_ops_prefs_v1','ytmr_phone_layout_v1','ytmr_private_config_v1',
'ytmr_push_v1','ytmr_relay_sessions_v1','ytmr_usage_v1'
];
const contracts={
 Neon:'postgres-native:transaction-fence-v3',Supabase:'postgres-native:transaction-fence-v3',
 'Cloudflare D1':'d1-worker:first-primary-atomic-batch-v3',Turso:'hrana-v2:pipeline-begin-immediate-v3'
};
// Distinct, independently observed quotas, not an invented common provider unit.
// Fixed minimum meters; plan pins full authenticated applicable meter inventory.
const quotaMinimum={
 Neon:['compute','storage','egress'],Supabase:['compute','storage','egress'],
 'Cloudflare D1':['rows_read','rows_written','storage','requests'],Turso:['rows_read','rows_written','storage']
};
const authorityMeters=['requests','duration','rows_read','rows_written','storage'];
const faults=[
 'fresh-process-cold-start','other-three-unavailable','native-rollback','direct-unfenced-rejected',
 'stale-fence-rejected','conflicting-owner-single-winner','corrupt-receipt-rejected','expired-lease-rejected',
 'pre-accept-kill','post-accept-pre-native-kill','post-native-pre-ack-kill','lost-ack-deduplication',
 'ordered-journal-replay','independent-do-restart','fresh-process-final-readback','no-legacy-fallback',
 'd1-logical-loss-do-reachable','complete-cloudflare-loss','do-account-quota-denied','old-owner-delayed-physical-commit'
];
// Explicit user-approved provider-specific semantics for this named read.
 // Physical same-table storage and logical payload bytes are not interchangeable;
 // quota evidence remains the independently authenticated provider meter below.
const storageContract=provider=>['Neon','Supabase'].includes(provider)?
 {metric:'postgres_total_relation_bytes',physicalCapabilityAvailable:true,measurementSource:'actual_native_guarded_read',nativeReadRequired:true,logicalSampleLimit:null}:
 {metric:'sqlite_cast_blob_payload_bytes',physicalCapabilityAvailable:false,measurementSource:'actual_native_guarded_read',nativeReadRequired:true,logicalSampleLimit:65};
export const tableStorageMeasurementContract=provider=>{
 if(!providers.includes(provider))throw Error('unknown_provider');
 return freeze(storageContract(provider));
};
const scenarios=providers.map(provider=>({provider,contract:contracts[provider],tableStorageMeasurement:storageContract(provider),deniedProviders:providers.filter(x=>x!==provider),
 authority:'cloudflare-sqlite-durable-object-separate-no-app-db',minimumQuotaMeters:quotaMinimum[provider],
 disasterKeyRecoveryRequired:true,allowedCustodyKinds:provider==='Supabase'?['independent_encrypted_custody','supabase_vault']:['independent_encrypted_custody'],faultOutcomes:{'d1-logical-loss-do-reachable':provider==='Cloudflare D1'?'fail_closed':'selected_db_available',
 'complete-cloudflare-loss':'fail_closed_no_false_availability','do-account-quota-denied':'fail_closed_no_false_availability','old-owner-delayed-physical-commit':'old_physical_commit_no_logical_or_public_effect'}}));
export const singleSurvivorAcceptanceManifest=freeze({
 version:2,scope:'isolated_hosted_production_entrypoint_capability_only',entrypoint:'server/server.js',
 authorityEntrypoint:'independent_cloudflare_sqlite_durable_object',tables,services,
 operations:Object.fromEntries([...reads.map(x=>[x,'read']),...writes.map(x=>[x,'write'])].sort(([a],[b])=>a<b?-1:1)),
 faults,authorityMeters,scenarios
});
const exact=(o,ks)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype&&
 Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const SHA=/^[a-f0-9]{64}$/;
const digest=x=>typeof x==='string'&&SHA.test(x);
const epoch=x=>Number.isSafeInteger(x)&&x>0;
const count=x=>Number.isSafeInteger(x)&&x>=0;
const sorted=x=>[...x].sort();
const sameList=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const distinct=x=>new Set(x).size===x.length;
const requireThat=(v,error)=>{if(!v)throw Error(error);};
function canonical(x){
 if(x===null||typeof x==='string'||typeof x==='boolean'||Number.isSafeInteger(x))return JSON.stringify(x);
 if(Array.isArray(x)){
  requireThat(Object.keys(x).length===x.length&&Array.from({length:x.length},(_,i)=>Object.hasOwn(x,i)).every(Boolean),'invalid_array');
  return '['+x.map(canonical).join(',')+']';
 }
 requireThat(x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype,'invalid_canonical_record');
 return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
}
const hash=x=>createHash('sha256').update(x).digest('hex');
const hashRecord=x=>hash(canonical(x));
export const singleSurvivorManifestDigest=hashRecord(singleSurvivorAcceptanceManifest);
export const canonicalSingleSurvivorRecord=canonical;
export const singleSurvivorRecordDigest=hashRecord;
requireThat(reads.length===27&&writes.length===41&&distinct([...reads,...writes])&&sameList(sorted([...reads,...writes]),sorted(named.methods)),'operation_inventory_changed');
requireThat(tables.length===18&&sameList(sorted(tables),sorted(Object.keys(portable.schemas))),'table_inventory_changed');

const ids=['appDatabase','appDeployment','nativeBinding','appPrincipal','doNamespace','doObject','doDeployment','doPrincipal'];
const meterName=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,39}$/.test(x);
const planKeys=['version','kind','manifestDigest','mainCommit','sourceTreeDigest','workflowDigest','entrypointDigest','authorizationDigest',
 'excludedResourceDigests','windowStart','windowEnd','scenarios'];
function quotaPlan(m,min){
 requireThat(Array.isArray(m)&&m.length>=min.length&&m.length<=32&&m.every(x=>exact(x,['meter','maxConsumption'])&&meterName(x.meter)&&epoch(x.maxConsumption))&&
 distinct(m.map(x=>x.meter))&&sameList(m.map(x=>x.meter),sorted(m.map(x=>x.meter)))&&min.every(k=>m.some(x=>x.meter===k)),'quota_plan_incomplete');
}
// The expected plan digest and current exact source/build pins MUST come from
// independent operator/CI configuration, never from the report or request.
export function validateSingleSurvivorPlan(plan,{expectedPlanDigest,currentMainCommit,currentSourceTreeDigest,currentWorkflowDigest,currentEntrypointDigest}={}){
 requireThat(exact(plan,planKeys)&&plan.version===1&&plan.kind==='fixed_four_hosted_single_survivor_plan'&&plan.manifestDigest===singleSurvivorManifestDigest,'plan_schema_mismatch');
 requireThat(digest(expectedPlanDigest)&&hashRecord(plan)===expectedPlanDigest&&/^[a-f0-9]{40}$/.test(plan.mainCommit)&&plan.mainCommit===currentMainCommit&&
 [[plan.sourceTreeDigest,currentSourceTreeDigest],[plan.workflowDigest,currentWorkflowDigest],[plan.entrypointDigest,currentEntrypointDigest]].every(([a,b])=>digest(a)&&a===b)&&
 digest(plan.authorizationDigest),'plan_or_current_build_mismatch');
 requireThat(epoch(plan.windowStart)&&epoch(plan.windowEnd)&&plan.windowEnd>plan.windowStart&&plan.windowEnd-plan.windowStart<=3600000,'authorization_window_invalid');
 const excluded=plan.excludedResourceDigests;
 requireThat(Array.isArray(excluded)&&excluded.length>0&&excluded.length<=4096&&excluded.every(digest)&&distinct(excluded)&&sameList(excluded,sorted(excluded)),'excluded_inventory_invalid');
 requireThat(Array.isArray(plan.scenarios)&&plan.scenarios.length===4,'four_scenarios_required');
 const used=new Set(excluded);
 for(let i=0;i<4;i++){
  const s=plan.scenarios[i],expected=scenarios[i];
  requireThat(exact(s,['provider','resources','appQuota','authorityQuota','custodyScopeDigest','custodyKind','transferFault'])&&s.provider===expected.provider&&exact(s.resources,ids)&&ids.every(k=>digest(s.resources[k])),'scenario_scope_invalid');
  // One dedicated physical app database and fresh independently scoped DO
  // namespace/object per case; no sharing with live or other fixture resources.
  for(const k of ids){
   requireThat(!used.has(s.resources[k]),'resource_alias_or_live_resource');used.add(s.resources[k]);
  }
  requireThat(digest(s.custodyScopeDigest)&&!used.has(s.custodyScopeDigest)&&expected.allowedCustodyKinds.includes(s.custodyKind),'custody_scope_unconfirmed');used.add(s.custodyScopeDigest);
  // The delayed physical commit proof is a separate, approved transfer fault
  // phase before the single-survivor interval. The former provider is disabled
  // and its exact isolated resources cleaned before survivor measurement.
  const t=s.transferFault;
  requireThat(exact(t,['oldProvider','oldDatabase','oldDeployment','oldPrincipal','authorizationDigest','quota'])&&
   expected.deniedProviders.includes(t.oldProvider)&&digest(t.authorizationDigest),'transfer_fixture_unconfirmed');
  for(const k of ['oldDatabase','oldDeployment','oldPrincipal']){
   requireThat(digest(t[k])&&!used.has(t[k]),'transfer_fixture_resource_alias');used.add(t[k]);
  }
  quotaPlan(t.quota,quotaMinimum[t.oldProvider]);
  quotaPlan(s.appQuota,expected.minimumQuotaMeters);quotaPlan(s.authorityQuota,authorityMeters);
 }
 return freeze(JSON.parse(canonical(plan)));
}
const evidenceKeys=['version','kind','source','planDigest','manifestDigest','provider','contract','mainCommit','sourceTreeDigest','workflowDigest',
 'entrypointDigest','runId','runAttempt','startedAt','completedAt','cleanedAt','issuedAt','expiresAt','resources','scopeEvidence',
 'coldProcessEvidence','disasterKeyRecovery','oldOwnerLateCommit','tables','services','operations','faults','quota','cleanupDigest'];
const scopeKeys=['source','nativeAppDatabaseCount','applicationDatabaseDigest','authorityStorage','authorityApplicationBindings',
 'rawFallbackCalls','deniedProviders','nativeTransportDigest','providerMetadataDigest','egressTraceDigest','isolatedInventoryDigest',
 'authorityBindingDigest','productionAccesses','legacyPgAcceptorCalls','legacyDbJournalBindings'];
function scopeCheck(s,p,expected){
 requireThat(exact(s,scopeKeys)&&s.source==='authenticated_provider_and_runner_observation'&&s.nativeAppDatabaseCount===1&&
 s.applicationDatabaseDigest===p.resources.appDatabase&&s.authorityStorage==='sqlite_durable_object'&&s.authorityApplicationBindings===0&&s.rawFallbackCalls===0&&s.productionAccesses===0&&s.legacyPgAcceptorCalls===0&&s.legacyDbJournalBindings===0&&
 ['nativeTransportDigest','providerMetadataDigest','egressTraceDigest','isolatedInventoryDigest','authorityBindingDigest'].every(k=>digest(s[k])),'single_survivor_scope_unconfirmed');
 requireThat(Array.isArray(s.deniedProviders)&&s.deniedProviders.length===3&&s.deniedProviders.every((x,i)=>exact(x,['provider','state','credentialsPresent','outboundAttempts','denialReceiptDigest'])&&
 x.provider===expected.deniedProviders[i]&&x.state==='unavailable'&&x.credentialsPresent===false&&x.outboundAttempts===0&&digest(x.denialReceiptDigest)),'other_providers_not_proven_unavailable');
}
function observations(value,names,fields,check){
 requireThat(exact(value,names),'coverage_inventory_mismatch');
 for(const key of names){const x=value[key];requireThat(exact(x,fields)&&check(x,key),'coverage_evidence_unconfirmed');}
}
// Typed actual native measurement evidence, not a quota meter or a passive
// snapshot. Same fixed synthetic table as the existing named operation suite.
// Independent signer must retrieve/authenticate both referenced receipts.
const measurementFields=['version','metric','source','physicalCapabilityAvailable','nativeActionCompleted','nativeBatches','quotaSource','table','physicalBytes','logicalBytes','rowsSampled','quality','measurementReceiptDigest','meterReservationReceiptDigest'];
const positiveDecimal=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
export function validateTableStorageMeasurementEvidence(provider,x){
 const contract=tableStorageMeasurementContract(provider);
 requireThat(exact(x,measurementFields)&&x.version===1&&x.metric===contract.metric&&x.source===contract.measurementSource&&
  x.physicalCapabilityAvailable===contract.physicalCapabilityAvailable&&x.nativeActionCompleted===true&&x.nativeBatches===1&&x.quotaSource===false&&
  x.table==='ytmr_devices_v1'&&digest(x.measurementReceiptDigest)&&digest(x.meterReservationReceiptDigest)&&
  x.measurementReceiptDigest!==x.meterReservationReceiptDigest,'storage_measurement_unconfirmed');
 if(contract.physicalCapabilityAvailable){
  requireThat(positiveDecimal(x.physicalBytes)&&x.logicalBytes===null&&x.rowsSampled===null&&x.quality==='exact_physical_relation_bytes','physical_storage_measurement_unconfirmed');
 }else{
  // The closed seeded scenario contains a nonempty, bounded device table.
  // It must demonstrate a positive measured logical result rather than
  // an unsupported/zero-batch response, estimate or capped lower bound.
  requireThat(x.physicalBytes===null&&positiveDecimal(x.logicalBytes)&&Number.isSafeInteger(x.rowsSampled)&&
   x.rowsSampled>0&&x.rowsSampled<contract.logicalSampleLimit&&x.quality==='exact_bounded_logical','logical_storage_measurement_unconfirmed');
 }
 return true;
}
function quotaEvidence(q,m,started,completed){
 requireThat(Array.isArray(q)&&q.length===m.length,'quota_evidence_missing');
 for(let i=0;i<m.length;i++){
  const x=q[i],p=m[i];
  requireThat(exact(x,['meter','source','observedBeforeAt','observedAfterAt','periodEnd','limit','usedBefore','usedAfter','reserved','receiptDigest','freePlan'])&&
   x.meter===p.meter&&x.source==='authenticated_provider_meter'&&x.freePlan===true&&digest(x.receiptDigest)&&
   [x.limit,x.reserved].every(epoch)&&[x.usedBefore,x.usedAfter].every(count)&&
   epoch(x.observedBeforeAt)&&epoch(x.observedAfterAt)&&epoch(x.periodEnd)&&x.observedBeforeAt<=started&&started-x.observedBeforeAt<=300000&&
   x.observedAfterAt>=completed&&x.observedAfterAt-completed<=300000&&x.observedAfterAt<x.periodEnd&&
   x.usedBefore<=x.usedAfter&&x.usedBefore<=x.limit&&x.reserved<=x.limit-x.usedBefore&&x.usedAfter<=x.limit&&x.usedAfter-x.usedBefore<=x.reserved&&x.reserved<=p.maxConsumption,
   'quota_reserve_or_meter_unconfirmed');
 }
}
function signedReport(envelope,key){
 requireThat(exact(envelope,['body','signature'])&&typeof envelope.body==='string'&&Buffer.byteLength(envelope.body)<=131072&&
 typeof envelope.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(envelope.signature),'invalid_report_envelope');
 const bytes=Buffer.from(envelope.signature,'base64url');
 requireThat(bytes.length===64&&bytes.toString('base64url')===envelope.signature&&verify(null,Buffer.from(envelope.body),key,bytes),'invalid_independent_signature');
 const r=JSON.parse(envelope.body);
 requireThat(canonical(r)===envelope.body,'noncanonical_or_duplicate_report');
 return r;
}
// Four distinct successful, independently signed actual hosted runs required.
// This never confers live ownership, production access, deployment permission,
// or current production-replica correctness. No report can opt into them.
function assessSingleSurvivorEvidence({plan,pins,envelopes,key,now}){
 try{
  const p=validateSingleSurvivorPlan(plan,pins);
  requireThat(epoch(now)&&Array.isArray(envelopes)&&envelopes.length===4,'four_hosted_reports_required');
  const runs=[],allReceipts=new Set(),reportDigests=[];
  const receipt=(d)=>{requireThat(digest(d)&&!allReceipts.has(d),'reused_or_missing_receipt');allReceipts.add(d);return true;};
  for(let i=0;i<4;i++){
   const r=signedReport(envelopes[i],key),s=p.scenarios[i],expected=scenarios[i];
   requireThat(exact(r,evidenceKeys)&&r.version===2&&r.kind==='four_way_single_survivor_hosted_report'&&r.source==='authenticated_hosted_isolated_execution'&&
    r.planDigest===pins.expectedPlanDigest&&r.manifestDigest===singleSurvivorManifestDigest&&r.provider===s.provider&&r.contract===expected.contract&&
    ['mainCommit','sourceTreeDigest','workflowDigest','entrypointDigest'].every(k=>r[k]===p[k])&&
    typeof r.runId==='string'&&/^[1-9][0-9]{0,19}$/.test(r.runId)&&r.runAttempt===1&&!runs.includes(r.runId)&&hashRecord(r.resources)===hashRecord(s.resources),'hosted_scope_or_build_mismatch');
   runs.push(r.runId);
   requireThat([r.startedAt,r.completedAt,r.cleanedAt,r.issuedAt,r.expiresAt].every(epoch)&&r.startedAt>=p.windowStart&&r.startedAt<r.completedAt&&r.completedAt<=r.cleanedAt&&
    r.cleanedAt<=p.windowEnd&&r.cleanedAt<=r.issuedAt&&r.issuedAt<=now&&now<r.expiresAt&&r.expiresAt-r.completedAt<=7*86400000&&now-r.completedAt<=7*86400000,'stale_or_outside_approval');
   scopeCheck(r.scopeEvidence,s,expected);
   for(const k of ['nativeTransportDigest','providerMetadataDigest','egressTraceDigest','isolatedInventoryDigest','authorityBindingDigest'])receipt(r.scopeEvidence[k]);
   for(const denied of r.scopeEvidence.deniedProviders)receipt(denied.denialReceiptDigest);
   const c=r.coldProcessEvidence;
   requireThat(exact(c,['entrypoint','launchMode','firstProcess','freshProcess','freshStorage','configuredKeyRetained','finalReadbackDigest','initialJournalHead','finalJournalHead'])&&
    c.entrypoint===singleSurvivorAcceptanceManifest.entrypoint&&c.launchMode==='actual_relay_entrypoint'&&c.freshStorage===true&&c.configuredKeyRetained===true&&
    [c.firstProcess,c.freshProcess,c.finalReadbackDigest,c.initialJournalHead,c.finalJournalHead].every(digest)&&c.firstProcess!==c.freshProcess&&c.initialJournalHead!==c.finalJournalHead&&receipt(c.finalReadbackDigest),'cold_process_restart_unconfirmed');
   // A normal fresh process can retain the configured journal key. A distinct
   // disaster process starts without it or a warm Render secret; only the
   // Supabase survivor may use its explicitly pinned Vault custody.
   const k=r.disasterKeyRecovery;
   requireThat(exact(k,['source','recoveryProcess','initialConfiguredKeyPresent','warmRenderSecretUsed','supabaseVaultAccesses',
     'authorizedCustody','plaintextExposed','custodyKind','custodyScopeDigest','custodyReceiptDigest','recoveryReceiptDigest','previousKeyFingerprint',
     'recoveredKeyFingerprint','expectedJournalHead','recoveredJournalHead','expectedHistoryDigest','recoveredHistoryDigest'])&&
     k.source==='authenticated_independent_encrypted_custody_restore'&&k.initialConfiguredKeyPresent===false&&k.warmRenderSecretUsed===false&&
     k.custodyKind===s.custodyKind&&(s.custodyKind==='supabase_vault'?epoch(k.supabaseVaultAccesses):k.supabaseVaultAccesses===0)&&k.authorizedCustody===true&&k.plaintextExposed===false&&
     [k.recoveryProcess,k.custodyScopeDigest,k.previousKeyFingerprint,k.expectedJournalHead,k.expectedHistoryDigest].every(digest)&&
     ![c.firstProcess,c.freshProcess].includes(k.recoveryProcess)&&k.custodyScopeDigest===s.custodyScopeDigest&&
     k.previousKeyFingerprint===k.recoveredKeyFingerprint&&k.expectedJournalHead===c.finalJournalHead&&k.expectedJournalHead===k.recoveredJournalHead&&
     k.expectedHistoryDigest===k.recoveredHistoryDigest&&receipt(k.custodyReceiptDigest)&&receipt(k.recoveryReceiptDigest),'independent_disaster_key_restore_unconfirmed');
   const t=r.oldOwnerLateCommit,tp=s.transferFault;
   requireThat(exact(t,['source','oldProvider','oldDatabase','oldDeployment','oldPrincipal','authorizationDigest','phaseStartedAt','transferConfirmedAt',
    'physicalCommitObservedAt','phaseCompletedAt','oldResourcesCleanedAt','oldEpoch','newEpoch','oldPhysicalCommitObserved',
    'oldLogicalAcceptances','oldApplicationAcks','oldReadExposures','oldPublicSideEffects','oldProviderDeniedAfterPhase',
    'transferReceiptDigest','latePhysicalCommitReceiptDigest','acceptanceRejectionReceiptDigest','readIsolationReceiptDigest',
    'sideEffectAbsenceReceiptDigest','oldRevocationReceiptDigest','quota'])&&
    t.source==='separately_authorized_hosted_transfer_fault'&&['oldProvider','oldDatabase','oldDeployment','oldPrincipal','authorizationDigest'].every(x=>t[x]===tp[x])&&
    [t.phaseStartedAt,t.transferConfirmedAt,t.physicalCommitObservedAt,t.phaseCompletedAt,t.oldResourcesCleanedAt,t.oldEpoch,t.newEpoch].every(epoch)&&
    t.phaseStartedAt>=p.windowStart&&t.phaseStartedAt<t.transferConfirmedAt&&t.transferConfirmedAt<t.physicalCommitObservedAt&&
    t.physicalCommitObservedAt<=t.phaseCompletedAt&&t.phaseCompletedAt<=t.oldResourcesCleanedAt&&t.oldResourcesCleanedAt<=r.startedAt&&
    t.newEpoch>t.oldEpoch&&t.oldPhysicalCommitObserved===true&&t.oldLogicalAcceptances===0&&t.oldApplicationAcks===0&&
    t.oldReadExposures===0&&t.oldPublicSideEffects===0&&t.oldProviderDeniedAfterPhase===true&&
    ['transferReceiptDigest','latePhysicalCommitReceiptDigest','acceptanceRejectionReceiptDigest','readIsolationReceiptDigest','sideEffectAbsenceReceiptDigest','oldRevocationReceiptDigest'].every(x=>receipt(t[x])),
    'late_old_owner_physical_commit_isolation_unconfirmed');
   quotaEvidence(t.quota,tp.quota,t.phaseStartedAt,t.phaseCompletedAt);
   for(const meter of t.quota)receipt(meter.receiptDigest);
   observations(r.tables,tables,['source','expectedDigest','nativeReadbackDigest','receiptDigest'],x=>x.source==='independent_native_readback'&&digest(x.expectedDigest)&&x.expectedDigest===x.nativeReadbackDigest&&receipt(x.receiptDigest));
   observations(r.services,services,['source','entrypoint','observedOutcome','receiptDigest'],x=>x.source==='relay_http_or_ws'&&x.entrypoint===singleSurvivorAcceptanceManifest.entrypoint&&x.observedOutcome==='passed'&&receipt(x.receiptDigest));
   const operationNames=Object.keys(singleSurvivorAcceptanceManifest.operations);
   const operationFields=['source','effect','nativeReceiptDigest','applicationReceiptDigest','journalReceiptDigest','ackAfterNativeAndJournal'];
   requireThat(exact(r.operations,operationNames),'coverage_inventory_mismatch');
   for(const n of operationNames){
    const x=r.operations[n],isStorage=n==='measureTableStorage';
    requireThat(exact(x,isStorage?[...operationFields,'measurement']:operationFields)&&x.source==='actual_relay_service_named_dispatch'&&
     x.effect===singleSurvivorAcceptanceManifest.operations[n]&&receipt(x.nativeReceiptDigest)&&receipt(x.applicationReceiptDigest)&&
     (x.effect==='write'?x.ackAfterNativeAndJournal===true&&receipt(x.journalReceiptDigest):x.ackAfterNativeAndJournal===false&&x.journalReceiptDigest===null),'coverage_evidence_unconfirmed');
    if(isStorage){
     requireThat(validateTableStorageMeasurementEvidence(s.provider,x.measurement)&&receipt(x.measurement.measurementReceiptDigest)&&receipt(x.measurement.meterReservationReceiptDigest),'storage_measurement_unconfirmed');
    }
   }
   observations(r.faults,faults,['source','outcome','receiptDigest'],(x,n)=>
    x.source===(n==='do-account-quota-denied'?'hosted_simulated_quota_denial_no_production_consumption':'hosted_fault_injection_and_independent_readback')&&
    x.outcome===(expected.faultOutcomes[n]??'passed')&&receipt(x.receiptDigest));
   requireThat(exact(r.quota,['app','authority']),'quota_evidence_missing');
   quotaEvidence(r.quota.app,s.appQuota,t.phaseStartedAt,r.completedAt);quotaEvidence(r.quota.authority,s.authorityQuota,t.phaseStartedAt,r.completedAt);
   for(const meter of [...r.quota.app,...r.quota.authority])receipt(meter.receiptDigest);
   requireThat(receipt(r.cleanupDigest),'cleanup_unconfirmed');
   reportDigests.push(hash(envelopes[i].body));
  }
  return freeze({status:'isolated_hosted_capability_confirmed',capabilityConfirmed:true,productionEligible:false,authorityGranted:false,manifestDigest:singleSurvivorManifestDigest,reportDigests});
 }catch(e){return Object.freeze({status:'blocked',reason:typeof e?.message==='string'&&/^[a-z_]+$/.test(e.message)?e.message:'invalid_evidence',capabilityConfirmed:false,productionEligible:false,authorityGranted:false});}
}

// Install only on the trusted certification component, not a request handler.
// The report-facing capability accepts exactly envelopes. Its callers cannot
// swap plan, build pins, clock, verification key or key fingerprint. The
// independent trusted current-build callback must read actual fresh main and
// exact deployed-source pins, not a report or request. This contract never
// proves a caller-created signer is a trusted hosted reviewer.
export function createSingleSurvivorEvidenceVerifier({plan,expectedPlanDigest,verificationKey,verificationKeyDigest,readCurrentBuild,clock=Date.now}={}){
 requireThat(typeof readCurrentBuild==='function'&&typeof clock==='function'&&typeof verificationKey==='string'&&digest(verificationKeyDigest),'untrusted_verifier_configuration');
 const key=createPublicKey(verificationKey);
 requireThat(key.asymmetricKeyType==='ed25519'&&key.export({type:'spki',format:'pem'})===verificationKey&&
  hash(key.export({type:'spki',format:'der'}))===verificationKeyDigest,'untrusted_verifier_configuration');
 const initial=readCurrentBuild();
 const fields=['currentMainCommit','currentSourceTreeDigest','currentWorkflowDigest','currentEntrypointDigest'];
 requireThat(exact(initial,fields),'current_build_unconfirmed');
 const approvedPlan=validateSingleSurvivorPlan(plan,{...initial,expectedPlanDigest});
 const blocked=reason=>Object.freeze({status:'blocked',reason,capabilityConfirmed:false,productionEligible:false,authorityGranted:false});
 return Object.freeze({assess(input){
  try{
   if(!exact(input,['envelopes']))return blocked('report_input_invalid');
   const current=readCurrentBuild();
   if(!exact(current,fields))return blocked('current_build_unconfirmed');
   return assessSingleSurvivorEvidence({plan:approvedPlan,pins:{...current,expectedPlanDigest},envelopes:input.envelopes,key,now:clock()});
  }catch{return blocked('evidence_or_current_build_unconfirmed');}
 }});
}
