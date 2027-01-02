'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readPhoneShell } = require('./phone-shell');
const {webcrypto}=require('node:crypto');

async function main(){
const shell = readPhoneShell();
assert.match(shell, /data-system-owner-group><h3>Database & troubleshooting<\/h3>.*?data-system-tab="cloud"/s);
assert.match(shell, /m\.type\.startsWith\('ops_'\)\)opsReceive\(m\)/);

function scriptSection(from, to) {
  const start = shell.indexOf(from);
  const end = shell.indexOf(to, start);
  assert(start >= 0 && end > start, from);
  return shell.slice(start, end);
}

class Element {
  children = [];
  content = '';
  disabled = false;
  attrs = {};
  style = { setProperty() {} };

  constructor(tag) { this.tag = tag; }

  setAttribute(name, value) { this.attrs[name] = value; }

  get firstElementChild() { return this.children[0]; }

  focus() { this.focused = true; }

  scrollIntoView() { this.scrolled = true; }

  get textContent() {
    return this.content + this.children.map(child => child.textContent).join(' ');
  }

  set textContent(value) {
    this.content = value;
    this.children = [];
  }

  append(...children) {
    for (const child of children) child.parentElement = this;
    this.children.push(...children);
  }
}

const nodes = new Map();
function element(id) {
  if (!nodes.has(id)) nodes.set(id, new Element());
  return nodes.get(id);
}

const sent = [];
let waitForSent=null;
let ownerCode = '';
let nextRequest = 0;
let confirmation=false,confirmationText='',advance=0;
const menuEntry = element('cloudMenuEntry');
menuEntry.dataset = { systemTab: 'cloud' };
const context = vm.createContext({
  $: element,
  document: {
    querySelectorAll: selector => selector === '[data-system-tab]' ? [menuEntry] : [],
    createElement: tag => new Element(tag),createElementNS: (_ns,tag)=>new Element(tag)
  },
  getToken: () => 'test-room',
  getCode: () => ownerCode,
  commandIdentity:()=>ownerCode?'test-room|'+ownerCode:'',
  localStorage: { getItem: key=>key==='phone_language'?'en':null },
  crypto:webcrypto,TextEncoder,
  dateTime: value => String(value),
  rawCmd: (cmd, value) => { sent.push({ cmd, value });const resolve=waitForSent;waitForSent=null;resolve?.();return true; },
  reqId: () => String(++nextRequest),
  confirm: message => { confirmationText=message; return confirmation; },
  Date: class extends Date { static now(){return Date.now()+advance;} },

  setTimeout: () => 1,
  clearTimeout: () => {},
  settingsBody: {},
  buzz: () => {}
});
const viewScripts=[
  'let systemId="",systemTab="",systemTimer,settingsSystemScroll,opsData,opsSearch,opsSeverity,opsReport,opsPendingAction,opsLive;',
  scriptSection('function systemDisconnected()', 'function nativeAction('),
  scriptSection('function opsMetric(', 'function opsEvents('),
  scriptSection('let notificationFilter=', 'function opsDraw(){'),
  scriptSection('function opsDraw(){', "setInterval(()=>{if(systemTab==='")
].join('\n');
const localization=scriptSection('const phoneLocale=', 'document.documentElement.lang=phoneLocale');
vm.runInContext(localization+viewScripts, context);

menuEntry.onclick();
assert.equal(sent.length, 0, 'Paired phones cannot open owner Cloud Manager');
ownerCode = 'owner-code';
menuEntry.onclick();
assert.equal(sent[0].cmd, 'ops_cloud');
assert.equal(sent[0].value.action, undefined);
const now = Date.now();
const report = {
  primary: 'Supabase',
  checkedAt: now,
  providers: [
    {
      name: 'Neon', role: 'Standby', status: 'connected', limit: 100, used: 91, forecast: 145, latency: 32, pressure: 'critical',
      diagnostic: 'partial', computeState: 'idle', lastIdleAt: now-60000, providerPressure: 'normal',
      lastSuccessAt: now-60000, nextRefreshAt: now+60000, exhaustAt: now+10000,
      history: [{at:now-10000,value:52},{at:now,value:91}],
      metrics: [
        {key:'compute',unit:'CUh',limit:100,used:5.2,source:'estimate',period:'month',at:now},
        {key:'storage',unit:'MB',limit:500,used:null,source:'reference'}
      ]
    },
    {name:'Supabase',status:'connected',capacity:{complete:false,remainingFraction:.98},metrics:[{key:'storage',unit:'MB',limit:500,used:4.1,source:'measured',at:now}]},
    {name:'Cloudflare KV',status:'unavailable',diagnostic:'rate_limited',metrics:[
      {key:'reads',unit:'requests',limit:100000,used:10000,period:'day',source:'provider',scope:'account',resetAt:now+300000},
      {key:'lists',unit:'requests',limit:1000,used:10,period:'day',source:'provider',scope:'account'}
    ]},
    {name:'Upstash',status:'connected',metrics:[
      {key:'commands',unit:'commands',limit:500000,limitSource:'provider',used:50000,period:'month',source:'provider',scope:'database'}
    ]}
  ],
  migrationPreparation:{status:'pair_verified',checkedAt:now,tables:18,productionEligible:false,gate:{state:'provider_quota_unconfirmed',provider:'Neon'},retryNotBefore:now+3600000},
  legacyRouteObservation:{mode:'process_local_legacy_observation',unit:'route_attempts',durableJournalAck:false,resetOnRestart:true,
    routes:{named:{attempts:1,returned:0,mutationUnconfirmed:1,otherRejected:0},rawQuery:{attempts:4,returned:1,mutationUnconfirmed:1,otherRejected:2},rawBatch:{attempts:2,returned:1,mutationUnconfirmed:1,otherRejected:0}},
    distinctNamedOperations:1,totalNamedOperations:68},
  replication: {
    state: 'ready', ready: true, source: 'Supabase', target: 'Neon', epoch: '9007199254740997', cursor: '9007199254740993',
    tables: ['ytmr_devices_v1', 'ytmr_phone_layout_v1'], verifiedAt: now, lagMs: 1
  },
  resilience: {
    coordinationDesign:require('./cloud-failure-domains').coordinationTopology(),
    witness: 'verified', database:'verified', mode: 'normal', fences: { verified: 18, total: 18 },
    journal:{mode:'staged',active:false},
    queue: { enabled: false, pending: 0 },
    providerValidation:{
      Turso:{status:'verified',eligible:false,checkedAt:now,batches:10,checks:{i64:true,rollback:true,cas:true,freshReadback:true},cleanup:'verified',
        isolatedPreflight:{status:'blocked',reason:'free_plan_catalog_or_subscription_unconfirmed',plan:'unknown',visibleDatabases:2,overages:'disabled',
          accessEvidence:{reads:'allowed',writes:'blocked',management:'direct'},planEvidence:{catalogStatus:'available',subscriptionStatus:'denied',verified:false,check:'billing_endpoint_unconfirmed',timelineEvidence:'conflict'},groupEvidence:{databaseStatus:'available',groupStatus:'available',inventoryStatus:'denied',accountGroups:2,accountLocations:2,selectedLocations:1,check:'group_inventory_unconfirmed'},
          accountScopeVerified:false,liveGroupVerified:true,
          readyForIsolatedCheck:false,usage:{databases:2,rows_read:100,rows_written:null,storage_bytes:1024,bytes_synced:10},eligible:false,checkedAt:now},
        isolatedApplication:{status:'verified',checkedAt:now,batches:8,tables:18,cleanup:'verified',checks:{schema:true,roundTrip:true,rollback:true,paired:true,calendar:true,layout:true,aiShare:true,backup:true,listening:true,cleanup:true},eligible:false}},
      D1:{status:'metadata_checked',eligible:false,writeVerified:false,checkedAt:now,plan:'unknown',
        token:{status:'active',type:'account'},policy:{status:'declared_only'},
        d1:{status:'available',visibleCount:2,visibleStorageBytes:1240,completeVisibleInventory:true},
        workers:{status:'denied',visibleCount:null,countSource:'unknown'},capacityStatus:'unconfirmed',
        deployReady:false,billing:{status:'denied',completeVisibleInventory:false,workersEvidence:'none',credentialSource:'analytics',primaryStatus:'denied',analyticsStatus:'denied'},
        deploymentPolicy:{status:'account_create_declared',effectiveVerified:false},
        namespace:{status:'production_witness_not_isolated',isolatedVerified:false,candidateStorageBytes:null},
        dailyStatus:'unconfirmed',usage:{rowsRead:{source:'provider',used:100,checkedAt:now},rowsWritten:null,workerRequests:null}},
      Redis:{status:'blocked',durable:false,checkedAt:now,metadata:{metadataVerified:true,quotaVerified:false,reason:'eviction_not_disabled',free:true,evictionDisabled:false,singleRegion:true,autoUpgradeDisabled:true}}
    },
    shadow:{provider:'Turso',enabled:true,eligible:false,automaticBootstrap:true,phase:'copying',lastAttempt:now,
      progress:{phase:'copying',batches:2,inserted:9,removed:1,tables:18}}
,
    adapters: [
      { name: 'Supabase', role: 'primary', eligible: true, reason: 'verified' },
      { name: 'Neon', role: 'standby', eligible: true, reason: 'verified' },
      { name: 'Cloudflare D1', role: 'witness', eligible: false, reason: 'shared_failure_domain' },
      { name: 'Turso', role: 'archive', eligible: false, reason: 'adapter_disabled' }
    ]
  },
  hits: 3, misses: 2, readRecoveries: 1, pending: 0, backupAt: now, backupStatus: 'verified',
  history: [{ at: now, kind: 'failover', from: 'Neon', to: 'Supabase', reason: 'quota_pressure' }],
  backups: [{at:now,status:'verified',target:'Supabase'}],
  backupCopies:{Supabase:{status:'verified',at:now,lastVerifiedAt:now},
    Turso:{status:'unknown',at:now}},

  recoveries: [{at:now,kind:'sync_recovered',provider:'Supabase'}],
  notifications: {quota:false,provider:true,sync:true,routing:true,backup:true}
};
const results = element('systemResults');
const refresh = element('systemRefresh');
function receive(data, request = sent.at(-1).value.request) {
  context.opsReceive({ type: 'ops_cloud', request, data });
}
receive(report, 'stale-id');
assert.equal(results.textContent, '');
ownerCode = '';
receive(report);
assert.equal(results.textContent, '', 'A response cannot repopulate Cloud Manager after owner access is cleared');
ownerCode = 'owner-code';
receive(report);
assert.match(results.textContent,/Service availability.*Basic playback Conditional live access.*Calendar and reminders Database prerequisite verified.*Document links and file access Database prerequisite verified.*Persistent writes Database prerequisite verified.*not a live test of these individual services/);
assert.match(results.textContent,/Synchronization and automatic recovery Checkpoint verified.*Database authority Verified.*Synchronization status Ready.*Pending database operations —.*Pending layout copies 0/);
assert.match(results.textContent, /Primary database Supabase.*PostgreSQL failover ready.*Replication lag 1 ms.*Tables in scope 2.*Pending layout copies 0/);
assert.match(results.textContent, /Cloud topology.*Resilience mode Normal.*Ownership witness Verified.*Verified write fences 18 \/ 18/);
assert.match(results.textContent, /Supabase Primary.*Writer ownership Verified.*Neon Standby.*Failover eligibility Eligible/);
assert.match(results.textContent, /Cloudflare D1 Witness.*Shares a failure domain with the witness.*Turso Archive.*Adapter disabled/);
assert.match(results.textContent, /Emergency queue Disabled.*Emergency operations are currently unavailable.*The independent durable write journal is not active in production/);
assert.match(results.textContent,/Supabase Verified.*Sample time.*Last verification.*Turso Unknown.*No verified backup has been reported.*A previous verification does not certify current availability/);

assert.doesNotMatch(results.textContent, /Queued operations/);
assert.match(results.textContent, /Turso transaction validation Verified.*Failover eligibility Ineligible.*Exact integer storage Verified.*Transaction rollback Verified.*Atomic compare and swap Verified.*Fresh readback Verified.*Validation cleanup Verified/);
assert.match(results.textContent,/Database identity metadata Available.*Existing group metadata Available.*Group inventory metadata Denied.*Billing cycle group count 2.*Billing cycle location count 2.*Selected group locations 1.*Group verification detail Group inventory unconfirmed/);
const observedGroup=structuredClone(report);
observedGroup.resilience.providerValidation.Turso.isolatedPreflight.existingConfiguration={
  endpointStatus:'available',sizeSyntax:'units',sizeWithinTestLimit:'exceeds',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'true'};
observedGroup.resilience.providerValidation.Turso.isolatedApplication.candidateConfiguration={
  endpointStatus:'available',sizeSyntax:'bytes',sizeWithinTestLimit:'within',allowAttach:'false',blockReads:'false',blockWrites:'false',deleteProtection:'false'};
observedGroup.resilience.providerValidation.Turso.isolatedApplication.configurationRepair={
  stage:'verified',patchStatus:'available',initial:{sizeSyntax:'invalid',allowAttach:'absent'}};

Object.assign(observedGroup.resilience.providerValidation.Turso.isolatedPreflight.groupEvidence,
  {inventoryStatus:'available',accountGroups:0,accountLocations:0,inventoryGroups:1,inventoryLocations:1,check:'group_verified',inventoryAgreement:{groupCount:true,locationCount:true,selectedName:true,selectedUuid:true,selectedLocations:true,databaseMembership:true}});
refresh.onclick();receive(observedGroup);
assert.match(results.textContent,/Group inventory metadata Available.*Billing cycle group count 0.*Billing cycle location count 0.*Verified inventory groups 1.*Verified inventory locations 1.*Billing group count compatibility Verified.*Selected group identity agreement Verified.*Database group membership agreement Verified.*Group verification detail Group verified/);
assert.match(results.textContent,/Existing database configuration Available.*Size limit format Units.*Database attachment setting Absent.*Delete protection setting True/);
assert.match(results.textContent,/Candidate configuration Available.*Size limit verification Within.*Size limit format Bytes.*Database attachment setting False.*Delete protection setting False/);
assert.match(results.textContent,/Configuration repair stage Repair readback verified.*Repair request Available.*Initial size limit format Invalid.*Initial attachment setting Absent/);

refresh.onclick();receive(report);
assert.match(results.textContent,/Coordination supplier groups Design only.*isolated coordination model, not active production ownership or current provider health.*Modeled logical voters 3.*Known supplier groups 2.*Modeled votes required 2.*Cloudflare Cloudflare.*Supabase group Supabase, Turso.*Supplier independence Unverified.*Tolerates any single supplier outage No/);
assert.match(results.textContent,/Supabase and Turso share a supplier group/);
const invalidSupplier=structuredClone(report);
invalidSupplier.resilience.coordinationDesign.supplierGroupFor.Turso='private-untrusted-supplier';
refresh.onclick();receive(invalidSupplier);
assert.doesNotMatch(results.textContent,/Coordination supplier groups|private-untrusted-supplier/);
// A sparse array can bypass Array.every's callback for a missing slot.
// Exercise the actual VM draw directly rather than JSON transport (which
// would turn that slot into null).
const sparseSupplier=structuredClone(report);
delete sparseSupplier.resilience.coordinationDesign.logicalVoters[1];
context.sparseSupplier=sparseSupplier;
vm.runInContext("cloudDraw($('systemResults'),$('systemStatus'),sparseSupplier)",context);
assert.doesNotMatch(results.textContent,/Coordination supplier groups/);
delete invalidSupplier.resilience.coordinationDesign;
refresh.onclick();receive(invalidSupplier);
assert.doesNotMatch(results.textContent,/Coordination supplier groups/);
refresh.onclick();receive(report);

assert.match(results.textContent,/Isolated application preflight.*Free plan catalog or subscription unconfirmed.*Organization read access Allowed.*Organization write access Blocked.*Organization management Direct.*not verified runtime access.*Plan catalog metadata Available.*Current subscription metadata Denied.*Free subscription evidence Unverified.*Billing verification detail Billing endpoint unconfirmed.*Billing cycle evidence Conflicting billing cycles.*does not reserve quota or authorize production writes/);
assert.match(results.textContent,/Isolated application preflight.*Billing plan evidence Unknown.*Overages policy Disabled.*Visible databases 2.*Account scope Unverified.*Existing live group verified Verified.*Isolated test prerequisites Unverified.*Rows read 100.*Rows written —.*Storage bytes 1,024.*Bytes synchronized 10.*not reserved capacity/);
assert.match(results.textContent,/Isolated synthetic application test.*Status Verified.*Validation requests 8.*Tables in scope 18.*Validation cleanup Verified.*Schema creation Verified.*Table round-trip Verified.*Document sharing data Verified.*Synthetic record cleanup Verified.*Failover eligibility Ineligible.*not evidence that production writes or promotion are safe/);

assert.match(results.textContent,/Cloudflare D1 capability preflight Metadata checked.*Failover eligibility Ineligible.*Token status Active.*Billing plan evidence Unknown.*Token type Account.*Policy visibility Declared only.*D1 inventory Available.*Visible databases 2.*Visible database storage bytes 1,240.*Visible inventory is complete; account-wide inventory may still be permission-filtered.*Worker inventory Denied.*Visible Workers Unknown.*Count source Unknown.*Capacity assessment Unconfirmed.*D1 rows read 100.*D1 rows written Unknown.*Worker requests Unknown/);
assert.match(results.textContent,/Metadata checks do not establish deployment permission or a verified billing plan/);
assert.match(results.textContent,/Billing read credential source Analytics credential.*Primary credential billing read Denied.*Analytics credential billing read Denied.*Billing credential checks are read-only evidence/);

assert.match(results.textContent,/Billing metadata Denied.*Workers subscription evidence None.*Visible billing inventory complete No.*Deployment policy declaration Account create declared.*Effective deployment permission Unverified.*Candidate database namespace Production witness not isolated.*Namespace isolation Unverified.*Candidate database storage bytes Unknown.*Daily quota assessment Unconfirmed.*Sampled usage is not reserved emergency capacity/);

assert.match(results.textContent,/Provider health Connected.*Health probe batch time.*Provider health does not establish transaction or failover capability/);
assert.match(results.textContent,/Per-table storage is not reported by Cloud Manager. Missing table totals are not zero/);
assert.match(results.textContent,/Checkpoint age at report Just now/);
assert.match(results.textContent,/Redis queue validation Blocked.*Queue quota verification Unverified.*Eviction not disabled.*provider can evict queue records.*Eviction disabled No.*Durable queue confirmed Unverified/);
assert.match(results.textContent,/Portable shadow copy Copying.*Failover eligibility Ineligible.*Automatic initialization Enabled.*Writer promotion remains disabled.*Completed batches 2.*Rows staged for insertion 9.*Rows staged for removal 1.*Tables in scope 18.*not a verified checkpoint or a percentage complete/);

assert.match(results.textContent,/Independent authority preparation Read-only pair verified.*Tables in scope 18.*never authorizes a new writer/);
assert.match(results.textContent,/Legacy route observations Since relay start.*Named route attempts 1.*Raw query attempts 4.*Raw batch attempts 2.*Distinct named operations observed 1 \/ 68.*Unconfirmed mutations 3.*not durable journal acknowledgements/);
assert.match(results.textContent,/Preparation gate Provider quota telemetry unconfirmed · Neon.*Earliest next proof attempt.*ordinary verified checkpoint/);
assert.match(results.textContent,/Capacity for elective failover Incomplete capacity evidence/);
assert.match(results.textContent, /PostgreSQL failover readiness Ready.*Replication epoch 9007199254740997.*Replication cursor 9007199254740993.*Pending database operations —/);
assert.match(results.textContent, /Latency 32 ms.*Requests today \(UTC\) 91 \/ 100.*Projected requests today 145.*Budget pressure Critical/);
assert.match(results.textContent, /Failover Neon → Supabase · Quota pressure/);
assert.match(results.textContent, /Partial.*Compute state Idle.*Last observed idle.*Provider quota pressure Normal.*Last successful usage refresh.*Next usage check/);
assert.match(results.textContent, /Estimated consumption.*activity observed since relay start.*5\.2 CUh.*100 CUh/);
assert.match(results.textContent, /Measured resource usage.*4\.1 MB.*Provider-reported usage.*10,000 requests/);
assert.match(results.textContent, /Rate limited.*Account scope.*Free tier reference used 10%.*Remaining to free tier reference 90,000 requests.*Quota reset .*in 5 min\..*Lists/);
assert.match(results.textContent, /Provider quota limit 500,000 commands.*Provider quota used 10%.*Remaining allowance 450,000 commands.*Quota reset Reset time unavailable/);
assert.equal((results.textContent.match(/Quota reset/g)||[]).length,2);
assert.match(results.textContent, /Estimated exhaustion.*Relay request history.*Backup history.*Verified Supabase.*Read recoveries 1.*Recovery history.*Sync recovered Supabase/);

function descendants(node) {
  return node.children.flatMap(child => [child,...descendants(child)]);
}
const button=text=>descendants(results).find(child=>child.tag==='button'&&child.textContent===text);
for(const [reason,expected] of [['historical_checkpoint','Verified historical checkpoint'],['writer_not_qualified','Writer not qualified'],['verification_required','Verification required']]){
  refresh.onclick();
  receive({...report,resilience:{...report.resilience,adapters:report.resilience.adapters.map(a=>a.name==='Turso'?{...a,role:'shadow',eligible:true,reason}:a),queue:{enabled:false,reason:'durability_unverified'}}});
  const shadowCard=descendants(results).find(node=>node.tag==='details'&&node.textContent.startsWith('Turso Read-only shadow'));
  assert(shadowCard);
  assert.match(shadowCard.textContent,/Failover eligibility Ineligible.*not an authorized writer/);
  assert(shadowCard.textContent.includes(expected));
  assert.match(results.textContent,/Emergency queue Disabled.*durability is not verified/);
}
refresh.onclick();receive(report);

const secondaryV2={status:'verified',at:now,lastVerifiedAt:now,format:'v2',sourceSavedAt:'2026-12-24T10:00:00.123456Z',sourceAt:now-10000,parts:13,requests:55,archiveBytes:1234567,deduplicated:false};
refresh.onclick();
receive({...report,backupCopies:{...report.backupCopies,Turso:secondaryV2}});
assert.match(results.textContent,/Turso Verified.*Last verified archive readback.*Backup copy format V2.*Archive parts 13.*Archive copy requests 55.*Encoded archive ciphertext bytes 1,234,567.*Deduplicated copy No.*not billed provider usage/);
assert.match(results.textContent,/Turso Verified.*Last verified archive readback.*Backup copy format V2.*Copied Supabase commit version \(UTC\) 2026-12-24T10:00:00.123456Z.*Source backup monitor time.*not the source database capture time.*not current backup freshness or writer eligibility/);
refresh.onclick();receive({...report,backupCopies:{...report.backupCopies,Turso:{...secondaryV2,status:'failed',reason:'source_conflict'}}});
assert.match(results.textContent,/Turso Failed.*A previous verification does not certify current availability.*The version shown is from the previous verified copy, not proof of the latest attempt/);
assert.match(results.textContent,/Latest archive attempt reason Source conflict.*Archive copy requests 55.*archive copy counters also refer to the previous verified attempt/);
refresh.onclick();receive({...report,backupCopies:{...report.backupCopies,Turso:{...secondaryV2,parts:37,requests:161,archiveBytes:-1,deduplicated:undefined}}});
assert.match(results.textContent,/Archive parts Unknown.*Archive copy requests Unknown.*Encoded archive ciphertext bytes Unknown.*Deduplicated copy Unknown/);

refresh.onclick();receive({...report,backupCopies:{...report.backupCopies,Turso:{...secondaryV2,sourceSavedAt:'invalid'}}});
assert.match(results.textContent,/Copied Supabase commit version \(UTC\) Unknown/);
refresh.onclick();receive(report);

assert.equal(button('Promote Neon'),undefined,'No default manual promotion without explicit backend eligibility');
const promotion={eligible:true,target:'Neon',source:'Supabase',epoch:'9007199254740997',cursor:'9007199254740993',reason:'verified'};
const promotionReport={...report,manualPromotion:promotion};
for(const invalid of [
  {...promotion,target:'Turso'},
  {...promotion,target:'Cloudflare D1'},
  {...promotion,epoch:'999'},
  {...promotion,source:'Neon'},
  {...promotion,eligible:false,reason:'quota_reserved'},
  {...promotion,reason:'cooldown'}
]){
  refresh.onclick();receive({...report,manualPromotion:invalid});
  assert.equal(button('Promote Neon'),undefined);
  assert.equal(button('Promote Turso'),undefined);
  assert.equal(button('Promote Cloudflare D1'),undefined);
}
refresh.onclick();receive({...promotionReport,resilience:{...report.resilience,witness:'uncertain'}});
assert.equal(button('Promote Neon'),undefined,'Uncertain ownership blocks manual promotion');
refresh.onclick();receive(promotionReport);
assert.match(results.textContent,/Manual PostgreSQL promotion.*Promotion target Neon.*Current writer Supabase/);
let promote=button('Promote Neon');assert(promote);
const before=sent.length;promote.onclick();
assert.equal(sent.length,before,'Cancelled owner confirmation must not send anything');
assert.match(confirmationText,/Switch the active PostgreSQL database to Neon/);
assert.match(confirmationText,/materially greater verified capacity.*ownership and cooldown checks/s);
ownerCode='';confirmation=true;promote.onclick();assert.equal(sent.length,before,'Lost owner access must not send promotion');
ownerCode='owner-code';
advance=31000;promote.onclick();assert.equal(sent.length,before,'Stale report cannot send promotion');
assert.equal(promote.disabled,true);advance=0;
refresh.onclick();receive(promotionReport);
promote=button('Promote Neon');promote.onclick();
assert.equal(sent.at(-1).cmd,'ops_cloud');
assert.equal(sent.at(-1).value.action,'promote');
assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).value.promotion)),{confirmation:true,target:'Neon',source:'Supabase',epoch:promotion.epoch,cursor:promotion.cursor});
assert.equal(promote.disabled,true);
receive({...promotionReport,promotionResult:{status:'unconfirmed',reason:'stale_checkpoint',target:'Neon'}});
assert.match(results.textContent,/Manual promotion result Unconfirmed.*The outcome is unconfirmed. Refresh to verify the active database/);
assert.equal(element('systemStatus').textContent,'Manual promotion result · Unconfirmed');
assert(descendants(results).some(child=>child.tag==='details'&&child.open&&child.textContent.startsWith('Manual promotion result')));

assert.equal(button('Promote Neon'),undefined,'Unconfirmed outcome must not allow a blind retry');
for(const outcome of ['promoted','blocked','unconfirmed']){
  refresh.onclick();
  receive({...promotionReport,reportUnavailable:true,promotionResult:{status:outcome,target:'Neon'}});
  assert.match(results.textContent,/Cloud report unavailable.*Manual promotion result.*The full report is unavailable/);
  assert.match(results.textContent,/Service availability.*Basic playback Not confirmed.*Sign-in and paired devices Not confirmed.*Persistent writes Not confirmed.*full verified cloud report is required/);
  assert.doesNotMatch(results.textContent,/Database prerequisite verified/);

  assert.equal(descendants(results).filter(child=>child.tag==='button').length,0,'Partial report exposes no cloud mutation actions');
}

refresh.onclick();receive({...promotionReport,promotionResult:{status:'promoted',target:'Neon'}});
assert.match(results.textContent,/Manual promotion result Promoted.*Writer authority changed and was confirmed. A new synchronized standby checkpoint is still required/);
assert.equal(button('Promote Neon'),undefined);
refresh.onclick();receive(promotionReport);promote=button('Promote Neon');
refresh.onclick();assert.equal(promote.disabled,true);
context.opsReceive({type:'ops_cloud',request:sent.at(-1).value.request,error:'Cloud unavailable'});
assert.equal(button('Promote Neon').disabled,true,'Retained failed-refresh report remains disabled');
refresh.onclick();receive(report);

assert.equal(button('Initialize shadow copy'),undefined);
refresh.onclick();
receive({...report,resilience:{...report.resilience,
  providerValidation:{...report.resilience.providerValidation,Turso:{...report.resilience.providerValidation.Turso,
    isolatedPreflight:{...report.resilience.providerValidation.Turso.isolatedPreflight,plan:'free',planEvidence:{catalogStatus:'available',subscriptionStatus:'available',verified:true},visibleDatabases:undefined,overages:undefined}}},
  shadow:{...report.resilience.shadow,phase:'deferred',reason:'quota_reserved',attemptMetrics:{targetBatches:19,sourcePages:4}}}});
assert.match(results.textContent,/Isolated application preflight.*Billing plan evidence Free.*Overages policy Unknown.*Visible databases —/);
assert.match(results.textContent,/Free subscription evidence Verified/);
assert.match(results.textContent,/Portable shadow copy Deferred.*Target batch requests 19.*Source inventory pages 4.*Quota reserved.*finite synchronization request budget.*does not mean the provider quota is exhausted/);
refresh.onclick();receive({...report,resilience:{...report.resilience,providerValidation:{...report.resilience.providerValidation,Turso:{...report.resilience.providerValidation.Turso,isolatedPreflight:{...report.resilience.providerValidation.Turso.isolatedPreflight,plan:'free'}}}}});
assert.match(results.textContent,/Isolated application preflight.*Billing plan evidence Unknown.*Free subscription evidence Unverified/);


for(const [reason,expected] of [['source_page_limit','The source inventory page limit was reached'],['target_batch_limit','The target batch request limit was reached']]){
  refresh.onclick();
  receive({...report,resilience:{...report.resilience,shadow:{...report.resilience.shadow,phase:'deferred',reason,attemptMetrics:{targetBatches:19,sourcePages:4}}}});
  assert(results.textContent.includes(expected));
  assert.match(results.textContent,/PostgreSQL source inventory pages and Turso target batch requests have separate bounded budgets/);
}

refresh.onclick();receive(report);

assert.equal(descendants(results).find(child=>child.className==='cloud-topology-nodes').attrs['role'],'group');
refresh.onclick();
receive({...report,resilience:{...report.resilience,shadow:{...report.resilience.shadow,phase:'unprovisioned',automaticBootstrap:true}}});
assert.equal(button('Initialize shadow copy'),undefined,'Deployment-gated bootstrap does not expose a duplicate initialization action');
refresh.onclick();
receive({...report,resilience:{...report.resilience,shadow:{...report.resilience.shadow,phase:'unprovisioned',automaticBootstrap:false}}});
assert(button('Initialize shadow copy'),'Manual initialization remains available when owner action is needed');
refresh.onclick();
receive({...report,resilience:{...report.resilience,shadow:{...report.resilience.shadow,phase:'verified',checkpoint:{epoch:'9007199254740997',cursor:'9007199254740993',tables:18,rows:50},lastVerified:now,stale:undefined}}});
assert.match(results.textContent,/Portable shadow copy Verified.*Failover eligibility Ineligible.*Current checkpoint freshness is unconfirmed/);
refresh.onclick();
receive({...report,resilience:{...report.resilience,shadow:{...report.resilience.shadow,phase:'verified',reason:'source_advanced',sourceAdvanced:true,checkpoint:{epoch:'9007199254740997',cursor:'9007199254740993',tables:18,rows:50},lastVerified:now,stale:false}}});
assert.match(results.textContent,/Portable shadow copy Verified historical.*Failover eligibility Ineligible.*Source advanced.*This immutable historical checkpoint was verified, but the source has advanced.*not a current standby or eligible writer.*This shadow is behind the current writer checkpoint/);
assert(descendants(results).some(child=>child.className==='cloud-pill cloud-pill-muted'&&child.textContent==='Verified historical'));

refresh.onclick();receive(report);

assert(descendants(results).some(child=>child.tag==='meter'&&child.value===91&&child.max===100));
assert(descendants(results).some(child=>child.className==='cloud-chart-bars'&&child.children.length===2));
const findCard=text=>descendants(results).find(child=>child.tag==='details'&&child.textContent.startsWith(text));
const neonCard=descendants(results).find(child=>child.tag==='details'&&child.className?.includes('cloud-provider-card')&&child.firstElementChild.textContent.startsWith('Neon Connected'));
assert.equal(neonCard.open,false);
const neonTopology=findCard('Neon Standby Failover eligibility');
neonTopology.open=true;
neonTopology.ontoggle();
const requestCount=sent.length;
descendants(neonTopology).find(child=>child.tag==='button'&&child.textContent==='Provider details').onclick();
assert.equal(neonCard.open,true);
assert.equal(neonCard.firstElementChild.focused,true);
assert.equal(neonCard.scrolled,true);
assert.equal(sent.length,requestCount,'Topology links open diagnostics locally');

const quota=descendants(results).find(child=>child.tag==='label'&&child.textContent.startsWith('Quota warnings')).children[1];
assert.equal(quota.checked,false);
const quotaSent=new Promise(resolve=>{waitForSent=resolve;});let quotaTimeout;
quota.checked=true;quota.onchange();
assert.equal(quota.checked,false,'The setting stays confirmed by the server while saving');
// The real legacy toggle now proves the scoped journal marker absence
// asynchronously with WebCrypto. Wait for its actual dispatched frame,
// never sleep or replace the existing preference assertion.
try{await Promise.race([quotaSent,new Promise((_,reject)=>{quotaTimeout=setTimeout(()=>reject(Error('Cloud preference frame not sent')),1000);})]);}
finally{clearTimeout(quotaTimeout);waitForSent=null;}
assert.equal(sent.at(-1).value.action,'preferences');
assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).value.preferences)),{quota:true});
receive({...report,notifications:{...report.notifications,quota:true}});
assert.equal(descendants(results).find(child=>child.tag==='input').checked,true);
assert.equal(findCard('Neon Connected').open,true);
assert.equal(findCard('Neon Standby Failover eligibility').open,true);

for (const [text, action] of [['Sync now', 'sync'], ['Verify replicas', 'verify'], ['Run backup', 'backup']]) {
  const oldRequest = sent.at(-1).value.request;
  button(text).onclick();
  assert.equal(sent.at(-1).value.action, action);
  assert.notEqual(sent.at(-1).value.request, oldRequest);
  assert.equal(refresh.disabled, true);
  receive(report);
}
refresh.onclick();
assert.equal(sent.at(-1).value.action, undefined);
receive({
  ...report,
  nextCheck: now + 60000,
  backupStatus: 'running',
  replication: { state: 'syncing', ready: false, reason: 'write_pending', lagMs:50 },
  history: []
});
assert.match(results.textContent, /Not ready.*Write pending/);
assert.match(results.textContent,/Pending replication age 50 ms/);
assert.match(results.textContent, /Next replica check available/);
assert.equal(button('Sync now').disabled, true);
assert.equal(button('Run backup').disabled, true);
assert.equal(button('Verify replicas'), undefined);
assert.match(results.textContent, /No routing events recorded\./);
refresh.onclick();
receive({
  ...report,
  resilience: {...report.resilience,witness:'uncertain',mode:'blocked',fences:undefined},
  replication: {...report.replication,pendingOps:3,epoch:Number.MAX_SAFE_INTEGER+1},
  pending:undefined,
  history: [],phase:'degraded',failure:{provider:'Neon',stage:'standby_guard',code:'53000',resource:'compute_limit'}
});
assert.match(results.textContent, /[Ff]ailover not ready.*Resilience mode Blocked.*Ownership witness Ownership uncertain.*Coverage unavailable/);
assert.match(results.textContent, /Writer ownership Unverified.*Failover eligibility Ineligible/);
assert.match(results.textContent, /Pending layout copies —.*Replication epoch —.*Pending database operations 3/);
assert.doesNotMatch(results.textContent, /[Ff]ailover ready|Failover eligibility Eligible/);
assert.match(results.textContent, /Some functions may be unavailable/);
assert.match(results.textContent,/Service availability.*Basic playback Conditional live access.*Calendar and reminders Restricted by cloud authority.*Persistent writes Restricted by cloud authority.*existing secure owner sessions/);
assert.match(results.textContent,/Synchronization and automatic recovery Recovery not confirmed.*Database authority Verified.*Pending database operations 3.*Pending layout copies —.*Automatic recovery phase Degraded.*Recovery restriction provider Neon.*Recovery restriction stage Standby guard.*Recovery restriction code 53000.*Resource restriction Compute limit/);

assert.match(results.textContent,/Already authenticated owner phones may still use basic playback.*New sign-ins, guest commands, sensitive settings, documents, browser and PC controls, and persistent writes require verified database access/);
assert(descendants(results).some(child=>child.className?.includes('cloud-topology-warning')));
refresh.onclick();
receive({
  ...report,
  resilience:{
    ...report.resilience,mode:'emergency',queue:{enabled:true,pending:2,capacity:10},
    recovery:{state:'syncing',provider:'Neon',phase:'catch_up',completed:2,total:5,updatedAt:now}
  }
});
assert.match(results.textContent,/Emergency queue Enabled.*Durably queued —.*Pending confirmation 2.*Requires conflict resolution —.*Replayed operations —.*Queue capacity 10/);
assert.match(results.textContent,/Recovery progress Syncing.*Provider Neon.*Phase Catch up.*Recovery progress 2 \/ 5/);
assert.doesNotMatch(results.textContent,/[Ff]ailover readiness Ready|Failover eligibility Eligible/);
assert(descendants(results).some(child=>child.tag==='meter'&&child.value===2&&child.max===5));
assert(!descendants(results).some(child=>child.tag==='meter'&&child.max===10),'Pending confirmation must not be shown as durable queue occupancy');
refresh.onclick();
receive({
  ...report,
  resilience:{
    ...report.resilience,
    adapters:[...report.resilience.adapters,{name:'Test standby',role:'standby',eligible:false,reason:'quarantined'}],
    queue:{enabled:true,durable:0,pending:2,conflicts:0,replayed:3,capacity:10}
  }
});
assert.match(results.textContent,/Test standby Standby.*Failover eligibility Ineligible.*No verified checkpoint is available for this adapter.*Quarantined/);
assert.match(results.textContent,/Durably queued 0.*Pending confirmation 2.*Requires conflict resolution 0.*Replayed operations 3/);
refresh.onclick();
receive({...report,resilience:undefined,history:[]});
assert.match(results.textContent,/Detailed topology is unavailable on this relay version/);
assert.doesNotMatch(results.textContent,/[Ff]ailover ready/,'Legacy report cannot assert readiness without authority evidence');

refresh.onclick();
context.opsReceive({ type: 'ops_cloud', request: sent.at(-1).value.request, error: 'Cloud unavailable' });
assert.equal(element('systemStatus').textContent, 'Cloud unavailable');
assert.equal(refresh.disabled, false);
assert.match(results.textContent, /No routing events recorded\./,'A failed refresh retains the previous report');

const hebrewRoot=new Element('main');
const hebrewStatus=new Element('p');
let hebrewScopedReads=0;
const hebrew=vm.createContext({
  // This context tests a static localized report, not an owner socket.
  getToken:()=>'',getCode:()=>'',localStorage:{getItem:key=>{if(key==='phone_language')return 'he';hebrewScopedReads++;return null;}},
  report,hebrewRoot,hebrewStatus,
  document:{createElement:tag=>new Element(tag),createElementNS:(_ns,tag)=>new Element(tag)}});
vm.runInContext(localization+
  scriptSection('let opsUnconfirmedView=null;', 'const systemTitles=')+
  scriptSection('function sysEl(', 'function nativeAction(')+
  scriptSection('function opsButton(', 'function opsAction(')+
  scriptSection('const cloudOpenCards=', "setInterval(()=>{if(systemTab==='")+
  'cloudDraw(hebrewRoot,hebrewStatus,report);',hebrew);
assert.equal(hebrewRoot.children[0].dir,'rtl');
await vm.runInContext('restoreNativeWarningPending()',hebrew);
assert.equal(hebrewScopedReads,0,'Static Hebrew drawing never inspects a private owner pending record');

// The real asynchronous restoration must not carry a previously verified
// owner scope into a new code/session while SHA-256 is still in flight.
{
  let token='',code='',scopes=0,stored=0,marked=0,shown=0,fail=false,resolveScope;
  const action={disabled:false};
  const restoration=vm.createContext({
    getToken:()=>token,getCode:()=>code,
    cloudWarningScope:()=>{scopes++;return new Promise(resolve=>{resolveScope=resolve;});},
    nativeWarningStored:()=>{stored++;if(fail)throw Error('storage unavailable');return {previous:{phase:'pending'}};},
    nativeWarningPendingMessage:()=>shown++,opsMarkUnconfirmed:()=>marked++,
    $:()=>({querySelectorAll:()=>[action]})
  });
  vm.runInContext("let systemTab='cloud',systemId='';"+scriptSection('async function restoreNativeWarningPending()', 'function opsAction('),restoration);
  await restoration.restoreNativeWarningPending();assert.equal(scopes,0);
  token='room';code='owner';const switched=restoration.restoreNativeWarningPending();
  code='new-owner';resolveScope('scope');await switched;
  assert.equal(stored,0);assert.equal(marked,0);assert.equal(shown,0);
  fail=true;const unavailable=restoration.restoreNativeWarningPending();resolveScope('scope');await unavailable;
  assert.equal(stored,1);assert.equal(marked,1);assert.equal(shown,0);
  fail=false;const pending=restoration.restoreNativeWarningPending();resolveScope('scope');await pending;
  assert.equal(stored,2);assert.equal(shown,1);assert.equal(action.disabled,true);
}
assert.match(hebrewRoot.textContent,/הכנה לבעלות עצמאית.*צמד אומת לקריאה בלבד/);
assert.match(hebrewRoot.textContent,/תצפיות על מסלולי הנתונים הקיימים.*ניסיונות פעולות מזוהות 1.*כתיבות ללא אישור ודאי 3.*אינה אישור עמידות של יומן הכתיבות/);
// Real fixed native-receipt observation contract, rendered only as bounded
// aggregate response counts. Never mistake them for occupancy or unique ACK.
{
  const native=require('./cloud-native-receipt-observation').createNativeReceiptObservation();
  const proof={version:1,kind:'legacy-native-only',operationId:'fixture-private-id',receiptDigest:'ab'.repeat(32),verified:true,independentAcceptance:false,durableJournalAck:false};
  native.returned('mark_read',{data:{nativeReceipt:proof}});
  native.returned('mark_read',{data:{nativeReceipt:proof}}); // same receipt, two outbound frames
  native.returned('cloud_warning',{outcome:'not_admitted_stale_predecessor',data:{nativeReceiptStale:{...proof,mutationDispatched:false}}});
  native.returned('layout_capability',{outcome:'pending_confirmation'});
  const observation=native.snapshot({mark_read:{enabled:true,configured:true,eligible:true},cloud_warning:{enabled:true,configured:true,eligible:false},
    layout:{enabled:true,configured:false,eligible:false},ai_share_revoke:{enabled:false,configured:false,eligible:false}});
  const root=new Element('div'),status=new Element('p');context.cloudDraw(root,status,{...report,nativeReceiptRuntimeObservation:observation});
  assert.match(root.textContent,/Native write receipts · observations.*Shared receipt capacity bound 512 · occupancy not observed.*Mark alerts read Configured, local gate eligible.*Verified receipt responses 2/);
  assert.match(root.textContent,/Cloud warnings Configured, local gate unavailable.*Capacity \/ stale \/ lease busy 0 \/ 1 \/ 0/);
  assert.match(root.textContent,/Cloud layout Enabled, not configured.*Capability granted \/ unavailable 0 \/ 1.*AI share revocation Disabled/);
  assert.match(root.textContent,/not unique operations or phone delivery.*not proof of a new durable receipt or independent journal ACK/);
  assert.doesNotMatch(root.textContent,/fixture-private-id|abababab/);
  const heRoot=new Element('div');hebrew.cloudDraw(heRoot,new Element('p'),{...report,nativeReceiptRuntimeObservation:observation});
  assert.match(heRoot.textContent,/קבלות כתיבה מקומיות · תצפיות.*מגבלה משותפת לקבלות 512 · תפוסה לא נמדדה.*סימון התראות כנקראו.*תשובות עם קבלה מאומתת 2/);
  for(const invalid of [{...observation,uniqueOperationsObserved:true},{...observation,durableJournalAck:true},{...observation,globalReceiptCapacity:999},
    {...observation,operations:{...observation.operations,mark_read:{...observation.operations.mark_read,verifiedReceiptReturned:-1}}},
    {...observation,operations:{...observation.operations,layout:{...observation.operations.layout,configured:false,eligible:true}}},
    {...observation,operations:{...observation.operations,mark_read:{...observation.operations.mark_read,scope:'fixture-private-id'}}}]){
    const bad=new Element('div');context.cloudDraw(bad,new Element('p'),{...report,nativeReceiptRuntimeObservation:invalid});
    assert.doesNotMatch(bad.textContent,/Native write receipts · observations|fixture-private-id/);
  }
}
const missingObservation=new Element('main'),invalidObservation=new Element('main');
hebrew.missingObservation=missingObservation;hebrew.invalidObservation=invalidObservation;
vm.runInContext("cloudDraw(missingObservation,hebrewStatus,{...report,legacyRouteObservation:undefined});",hebrew);
vm.runInContext("cloudDraw(invalidObservation,hebrewStatus,{...report,legacyRouteObservation:{...report.legacyRouteObservation,routes:{...report.legacyRouteObservation.routes,named:{attempts:1,returned:1,mutationUnconfirmed:1,otherRejected:0}}}});",hebrew);
for(const root of [missingObservation,invalidObservation]){
  assert.doesNotMatch(root.textContent,/תצפיות על מסלולי הנתונים הקיימים/);
}
assert.match(hebrewRoot.textContent,/קיבולת למעבר יזום.*נתוני קיבולת חלקיים או חסרים/);
assert.match(hebrewRoot.textContent,/מעבר בין מסדי PostgreSQL מוכן.*מכסת בקשות בממסר.*היסטוריית גיבויים.*העדפות התראות/);
assert.match(hebrewRoot.textContent,/מפת תשתית הענן.*מצב שרידות תקין.*עד בלעדיות הכתיבה אומת.*כשירות למעבר בעת תקלה כשיר.*תור חירום מושבת/);
const blockedHebrew=new Element('main');
hebrew.blockedHebrew=blockedHebrew;
vm.runInContext("cloudDraw(blockedHebrew,hebrewStatus,{...report,resilience:{...report.resilience,mode:'blocked',witness:'uncertain'}});",hebrew);
assert.match(blockedHebrew.textContent,/טלפוני מנהל שכבר מחוברים ומאומתים.*כניסות חדשות, פקודות אורח/);
assert.match(blockedHebrew.textContent,/זמינות שירותים.*נגינה בסיסית גישה חיה מותנית.*יומן ותזכורות מוגבל עקב הרשאת הענן.*שמירה מתמשכת מוגבל עקב הרשאת הענן.*סנכרון והתאוששות אוטומטית ההתאוששות לא אומתה/);


assert.match(hebrewRoot.textContent,/מצב המחשוב במצב המתנה.*עדכון שימוש מוצלח אחרון.*בדיקת השימוש הבאה/);
assert.match(hebrewRoot.textContent,/קצב הבקשות הוגבל.*שיעור השימוש ממכסת הייחוס 10%.*יתרה עד למכסת הייחוס 90,000 בקשות.*איפוס מכסה/);
assert.match(hebrewRoot.textContent,/מכסת הספק 500,000 פקודות.*יתרה זמינה 450,000 פקודות.*מועד האיפוס אינו זמין/);
assert(hebrewStatus.textContent.includes(new Intl.DateTimeFormat('he-IL',{dateStyle:'medium',timeStyle:'short'}).format(now)));
hebrewRoot.textContent='';
vm.runInContext("cloudDraw(hebrewRoot,hebrewStatus,{...report,manualPromotion:{eligible:false,target:'Neon',source:'Supabase',reason:'quota_unverified'}});",hebrew);
assert.match(hebrewRoot.textContent,/קידום ידני של PostgreSQL.*יעד הקידום Neon.*כותב נוכחי Supabase.*המכסה לא אומתה.*קידום ידני אינו זמין/);
assert.match(hebrewRoot.textContent,/חזרה אוטומטית דורשת קיבולת מאומתת גבוהה משמעותית.*זמן ההמתנה/);
hebrewRoot.textContent='';
vm.runInContext("cloudDraw(hebrewRoot,hebrewStatus,{reportUnavailable:true,promotionResult:{status:'promoted',target:'Neon'}});",hebrew);
assert.match(hebrewRoot.textContent,/דוח הענן אינו זמין.*תוצאת הקידום הידני.*הדוח המלא אינו זמין/);
hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,report);',hebrew);


assert.match(hebrewRoot.textContent,/מעבר בין מסדי PostgreSQL מוכן.*יומן הכתיבות העצמאי והעמיד עדיין אינו פעיל בייצור/);
  assert.match(hebrewRoot.textContent,/Turso לא ידוע.*טרם דווח גיבוי מאומת עבור ספק זה/);
hebrewRoot.textContent='';
vm.runInContext("cloudDraw(hebrewRoot,hebrewStatus,{...report,resilience:{...report.resilience,adapters:report.resilience.adapters.map(a=>a.name==='Turso'?{...a,role:'shadow',eligible:false,reason:'historical_checkpoint'}:a),queue:{enabled:false,reason:'durability_unverified'}}});",hebrew);
assert.match(hebrewRoot.textContent,/Turso עותק צל לקריאה בלבד.*כשירות למעבר בעת תקלה אינו כשיר.*נקודת סנכרון היסטורית מאומתת.*עמידות תור החירום לא אומתה/);
hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,report);',hebrew);

hebrewRoot.textContent='';
vm.runInContext("cloudDraw(hebrewRoot,hebrewStatus,{...report,backupCopies:{...report.backupCopies,Turso:{status:'verified',at:report.checkedAt,lastVerifiedAt:report.checkedAt,format:'v2',sourceSavedAt:'2026-12-24T10:00:00.123456Z',sourceAt:report.checkedAt-10000,parts:13,requests:55,archiveBytes:1234567,deduplicated:true}}});",hebrew);
assert.match(hebrewRoot.textContent,/חלקי ארכיון 13.*בקשות העתקת ארכיון 55.*בתי ארכיון מוצפן מקודד 1,234,567.*עותק ללא כפילות כן.*לא את השימוש המחויב אצל הספק/);
assert.match(hebrewRoot.textContent,/Turso אומת.*פורמט עותק הגיבוי V2.*גרסת השמירה ב-Supabase שהועתקה \(UTC\) 2026-12-24T10:00:00.123456Z.*מועד המעקב אחר גיבוי המקור.*אינו מועד לכידת מסד נתוני המקור.*אינו מוכיח שהגיבוי עדכני/);
hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,report);',hebrew);

assert.match(hebrewRoot.textContent,/בדיקת יכולות מקדימה של Cloudflare D1.*מטא-נתונים נבדקו.*ראיות למסלול החיוב לא ידוע.*Workers גלויים לא ידוע.*שורות D1 שנכתבו לא ידוע/);
assert.match(hebrewRoot.textContent,/מטא-נתוני חיוב גישה נדחתה.*ראיות למנוי Workers אין.*הרשאת פריסה בפועל לא אומת.*עד הבעלות בייצור אינו מבודד.*בידוד מרחב מסד הנתונים לא אומת/);
assert.match(hebrewRoot.textContent,/אימות תור Redis.*פינוי רשומות אינו מושבת.*הספק עשוי לפנות רשומות מהתור/);
assert.match(hebrewRoot.textContent,/ניהול הענן אינו מדווח על אחסון לפי טבלה/);
assert.match(hebrewRoot.textContent,/מטא-נתוני זיהוי מסד הנתונים זמין.*מטא-נתוני הקבוצה הקיימת זמין.*מטא-נתוני רשימת הקבוצות גישה נדחתה.*פרטי אימות הקבוצה לא ניתן לאמת את רשימת הקבוצות/);
assert.match(hebrewRoot.textContent,/קטלוג החבילות או המנוי החינמי לא אומתו.*הגדרת קריאה בארגון מותר.*הגדרת כתיבה בארגון חסום.*אופן ניהול הארגון ישיר.*מטא-נתוני קטלוג חבילות זמין.*מטא-נתוני המנוי הנוכחי גישה נדחתה.*ראיות למנוי חינמי לא אומת.*פרטי אימות חיוב שירות נתוני החיוב לא אומת.*ראיות לתקופת חיוב תקופות חיוב סותרות/);
assert.match(hebrewRoot.textContent,/בדיקה מקדימה ליישום מבודד.*ראיות למסלול החיוב לא ידוע.*מדיניות חריגה בתשלום מושבת.*אימות קבוצת מסדי הנתונים הפעילה אומת.*בדיקת יישום מבודדת עם נתונים סינתטיים.*כשירות למעבר בעת תקלה אינו כשיר/);
assert.match(hebrewRoot.textContent,/אימות עסקאות Turso.*אחסון מספרים שלמים מדויק.*ביטול עסקה.*אימות תור Redis.*עותק צל נייד.*אתחול אוטומטי.*התקדמות סנכרון עותק הצל.*אצוות שהושלמו 2/);

hebrewRoot.textContent='';
vm.runInContext("cloudDraw(hebrewRoot,hebrewStatus,{...report,resilience:{...report.resilience,mode:'emergency',queue:{enabled:true,pending:2},recovery:{state:'syncing',provider:'Supabase',phase:'catch_up'}}});",hebrew);
assert.match(hebrewRoot.textContent,/מצב שרידות מצב חירום.*נשמרו בתור עמיד —.*ממתינים לאישור 2.*דורשים פתרון התנגשויות —.*התקדמות ההתאוששות/);

hebrewRoot.textContent='';
vm.runInContext("cloudDraw(hebrewRoot,hebrewStatus,{...report,resilience:{...report.resilience,providerValidation:{...report.resilience.providerValidation,Turso:{...report.resilience.providerValidation.Turso,isolatedPreflight:{status:'blocked',reason:'management_token_missing'}}},shadow:{...report.resilience.shadow,phase:'deferred',reason:'source_page_limit',attemptMetrics:{sourcePages:7,targetBatches:4}}}});",hebrew);
assert.match(hebrewRoot.textContent,/בדיקה מקדימה ליישום מבודד.*חסר אסימון ניהול.*מגבלת דפי המקור.*מכסות נפרדות ומוגבלות.*הושגה מגבלת דפי מלאי המקור/);

// Alert links open only their corresponding local panel after verified report
// receipt. They must not send a sync, promotion, or other action.
function alertCard(event,expected,fixture=report){
  const before=sent.length;
  context.systemSelect('cloud',event);
  assert.equal(sent.length,before+1);
  assert.equal(sent.at(-1).cmd,'ops_cloud');
  assert.equal(sent.at(-1).value.action,undefined);
  receive(fixture);
  const picked=descendants(results).filter(node=>node.tag==='details'&&node.scrolled);
  assert.equal(picked.length,1);
  assert.match(picked[0].firstElementChild.textContent,expected);
  assert.equal(picked[0].open,true);
  for(let parent=picked[0].parentElement;parent;parent=parent.parentElement){if(parent.tag==='details')assert.equal(parent.open,true,'Alert opens every ancestor disclosure');}
  assert.equal(picked[0].firstElementChild.focused,true);
}
alertCard({kind:'cloud_quota_critical',provider:'Neon'},/^Neon/);
alertCard({kind:'cloud_failover',provider:'Supabase'},/^Routing history/);
alertCard({kind:'cloud_backup_copy_failed',provider:'Turso'},/^Turso/);
alertCard({kind:'cloud_shadow_failed',provider:'Turso'},/^Portable shadow copy/);
alertCard({kind:'cloud_sync_failed',provider:'invalid'},/^Replication details/);
alertCard({kind:'cloud_provider_down',provider:'__proto__'},/^Replication details/);
context.systemSelect('cloud',{kind:'cloud_arbitrary',provider:'Neon'});
receive(report);
assert.equal(descendants(results).filter(node=>node.tag==='details'&&node.scrolled).length,0);
context.systemSelect('cloud',{kind:'cloud_quota_warning',provider:'Neon'});
const abandoned=sent.at(-1).value.request;
context.systemSelect('cloud');
receive(report,abandoned);
receive(report);
assert.equal(descendants(results).filter(node=>node.tag==='details'&&node.scrolled).length,0);
ownerCode='';
const guestBefore=sent.length;
context.systemSelect('cloud',{kind:'cloud_quota_warning',provider:'Neon'});
assert.equal(sent.length,guestBefore);
ownerCode='owner-code';


context.systemSelect('overview');
context.opsReceive({type:'ops_overview',request:sent.at(-1).value.request,data:{events:[null,{kind:42,at:now,message:'Malformed kind'},{kind:'cloud_quota_warning',at:now,message:'Quota warning',provider:'Neon'}],prefs:{}}});
const actualAlert=button('Cloud Manager');
assert(actualAlert);
actualAlert.onclick();
assert.equal(sent.at(-1).cmd,'ops_cloud');
assert.equal(sent.at(-1).value.action,undefined);
receive(report);
const focusedAlert=descendants(results).find(node=>node.tag==='details'&&node.scrolled);
assert.match(focusedAlert.firstElementChild.textContent,/^Neon/);
context.systemSelect('cloud',{kind:'cloud_quota_warning',provider:'Neon'});
context.systemDisconnected();
refresh.onclick();
receive(report);
assert.equal(descendants(results).filter(node=>node.tag==='details'&&node.scrolled).length,0);

// Verified scheduler settings are actionable only in a full owner report.
context.systemSelect('cloud');
const scheduler={configured:true,state:'active',budget:{estimatedAttemptHours:10,limitHours:30,resetAt:Date.now()+86400000,source:'operator_adaptive',observedWorkspaceUsedHours:45,observedWorkspaceLimitHours:750,observedAt:Date.now()-3000,observationFresh:true,otherReserveHours:24,otherReserveBasis:'worst_case',plannedRemainingAttemptHours:465,remainingAttemptBudgetHours:20,estimatedShortfallHours:445,estimatedExhaustAt:Date.now()+3600000},settings:{enabled:true,alwaysAwake:false,resourceSaving:true,overrideUntil:Date.now()+60000,days:Array.from({length:7},()=>({enabled:true,start:'10:00',end:'01:00'}))},estimatedHoursMonthly:465,history:[]};
const relayTrafficObservation={format:'relay_traffic_window_v1',endedAt:Date.now()-1000,windowSeconds:600,livenessSeen:false,
  roles:{pc:{heartbeat:true,periodic:true,other:false},agent:{heartbeat:true,periodic:false,other:true},native:{heartbeat:false,periodic:false,other:false}}};
const relayIdle={observedAt:Date.now(),quietWindowMs:0,phones:2,suppressed:0,desktopConnected:true,desktopStandbyEnabled:false};
receive({...report,scheduler,relayTrafficObservation,relayIdle});
assert.match(results.textContent,/Phone heartbeats paused 0 \/ 2.*Desktop standby Disabled · desktop connected/);
for(const bad of [{suppressed:3},{observedAt:Date.now()-90000},{quietWindowMs:-1}]){
 const invalid=new Element('div');context.cloudDraw(invalid,new Element('div'),{...report,scheduler,relayIdle:{...relayIdle,...bad}});
 assert.doesNotMatch(invalid.textContent,/Phone heartbeats paused/);
}
assert.match(results.textContent,/Recent relay traffic Observed only.*Observation duration \(seconds\) 600.*Liveness requests Not observed.*Music browser Heartbeats · Periodic snapshots.*Browser helper Heartbeats · Other or possible active work.*Windows Companion Not observed.*not proof of sleep or user inactivity/);
assert.match(results.textContent,/Last authenticated activity notice/);
assert.doesNotMatch(results.textContent,/Last genuine activity/);
assert.match(results.textContent,/Scheduled sleep stops scheduler requests, not the relay itself.*heartbeats may keep Render awake/);
hebrew.scheduler=scheduler;hebrewRoot.textContent='';
hebrew.relayTrafficObservation=relayTrafficObservation;
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,{...report,scheduler,relayTrafficObservation});',hebrew);
assert.match(hebrewRoot.textContent,/תעבורה אחרונה בשרת תצפית בלבד.*בקשות זמינות לא נצפו.*דפדפן מוזיקה אותות חיבור · עדכוני מצב תקופתיים.*לא הוכחה לשינה/);
for(const invalidTraffic of [null,{...relayTrafficObservation,endedAt:Date.now()-900001},{...relayTrafficObservation,endedAt:Date.now()+900001},{...relayTrafficObservation,windowSeconds:1},{...relayTrafficObservation,roles:{...relayTrafficObservation.roles,pc:{heartbeat:'true',periodic:false,other:false}}}]){
  const invalid=new Element('div');context.cloudDraw(invalid,new Element('div'),{...report,scheduler,relayTrafficObservation:invalidTraffic});
  assert.doesNotMatch(invalid.textContent,/Recent relay traffic/);
}
assert.match(hebrewRoot.textContent,/שינה מתוזמנת מפסיקה את בקשות המתזמן.*להשאיר את Render ער/);
assert.match(results.textContent,/Daily active schedule Active from 10:00 Active to 01:00 Next day.*Daily scheduled sleep Sleep from 01:00 Sleep to 10:00/);
assert.match(hebrewRoot.textContent,/לוח פעילות יומי פעיל משעה 10:00 פעיל עד שעה 01:00 ביום הבא.*חלון שינה מתוזמן יומי שינה משעה 01:00 שינה עד שעה 10:00/);
for(const root of [results,hebrewRoot]){
  const summary=descendants(root).find(n=>n.className==='scheduler-summary');
  assert.equal(descendants(summary).filter(n=>n.tag==='bdi'&&n.attrs.dir==='ltr').length,4);
  const inputs=descendants(root).filter(n=>n.type==='time');
  assert.equal(inputs[0].value,'10:00');assert.equal(inputs[1].value,'01:00');
  assert.match(inputs[1].attrs['aria-label'],/next day|ביום הבא/);
  inputs[1].value='21:00';inputs[1].oninput();
  assert.doesNotMatch(inputs[1].attrs['aria-label'],/next day|ביום הבא/);
  inputs[1].value='01:00';inputs[1].oninput();
}

let override=descendants(results).find(n=>n.tag==='select'&&n.children.some(o=>o.value==='preserve'));
let toggle=descendants(results).find(n=>n.className==='scheduler-toggle').firstElementChild;
let saveSchedule=button('Save schedule');
assert.equal(override.value,'preserve');
assert.equal(descendants(results).filter(n=>n.type==='time').length,14);
assert.match(results.textContent,/window continues into the next day/);
assert.match(results.textContent,/Observed Render workspace usage 45.00 \/ 750 h.*Reserved for other services \(estimate\) 24.00 h.*Estimated budget shortfall: 445.00 h/);
const clockPaused={...scheduler,state:'budget_reserved',budget:{...scheduler.budget,clockRollback:true,observationFresh:false,reserved:true,limitHours:0}};
const clockRoot=new Element('div');context.cloudDraw(clockRoot,new Element('div'),{...report,scheduler:clockPaused});
assert.match(clockRoot.textContent,/Scheduler state Clock safety pause/);
assert.match(clockRoot.textContent,/Scheduler clock precedes saved budget evidence.*paused for safety.*normal app use can still wake the relay/);
assert.doesNotMatch(clockRoot.textContent,/Estimated budget shortfall|Estimated exhaustion of current allocation|Budget resets|older than 24 hours|Conservative keep-alive budget used|Reserved for other services/);
hebrew.clockPaused=clockPaused;hebrew.clockRoot=new Element('div');
vm.runInContext('cloudDraw(clockRoot,hebrewStatus,{...report,scheduler:clockPaused});',hebrew);
assert.match(hebrew.clockRoot.textContent,/מצב המתזמן השהיית בטיחות עקב השעון/);
assert.match(hebrew.clockRoot.textContent,/שעון המתזמן מוקדם מנתוני התקציב השמורים.*ליתר ביטחון.*שימוש רגיל עדיין יכול להעיר את השרת/);
assert.doesNotMatch(hebrew.clockRoot.textContent,/מחסור משוער בתקציב|מיצוי משוער של ההקצאה הנוכחית|איפוס תקציב|שעות שמורות לשירותים אחרים/);
const unknownClock={...clockPaused,budget:{...clockPaused.budget,source:'conservative_default',observedWorkspaceUsedHours:null}};
const unknownClockRoot=new Element('div');context.cloudDraw(unknownClockRoot,new Element('div'),{...report,scheduler:unknownClock});
assert.match(unknownClockRoot.textContent,/Current Render workspace usage is unknown/);
assert.doesNotMatch(unknownClockRoot.textContent,/The cap is a conservative estimate|Reserved for other services/);
for(const state of ['workspace_paused','disabled']){
 const precedence=new Element('div');context.cloudDraw(precedence,new Element('div'),{...report,scheduler:{...clockPaused,state}});
 assert.doesNotMatch(precedence.textContent,/Scheduler state Clock safety pause/);
}
saveSchedule.onclick();assert.equal(sent.at(-1).value.action,'scheduler_configure');assert.equal(sent.at(-1).value.scheduler.override,'preserve');assert.equal(saveSchedule.disabled,true);
const oldSave=saveSchedule,request=sent.at(-1).value.request;
context.opsReceive({type:'ops_cloud',request,error:'Scheduler change was not confirmed. Refresh before retrying.'});
const beforeRetry=sent.length;oldSave.onclick();assert.equal(sent.length,beforeRetry,'Unconfirmed save cannot silently repeat');
refresh.onclick();receive({...report,scheduler});
override=descendants(results).find(n=>n.tag==='select'&&n.children.some(o=>o.value==='preserve'));
toggle=descendants(results).find(n=>n.className==='scheduler-toggle').firstElementChild;
override.value='30m';toggle.checked=false;toggle.onchange();assert.equal(override.disabled,true);
button('Save schedule').onclick();assert.equal(sent.at(-1).value.scheduler.enabled,false);assert.equal(sent.at(-1).value.scheduler.override,null);
receive({reportUnavailable:true,scheduler});
assert.match(results.textContent,/Smart Relay Scheduler/);assert.equal(button('Save schedule').disabled,true);
refresh.onclick();receive({reportUnavailable:true,scheduler,schedulerWritable:true});assert.equal(button('Save schedule').disabled,false);assert(!button('Promote Neon'));

// Summary reflects actual configured uniform days, never an inferred pattern.
for(const [variant,expected] of [
  [{days:Array.from({length:7},()=>({enabled:true,start:'08:30',end:'19:15'}))},/Daily scheduled sleep Sleep from 19:15 Sleep to 08:30 Next day/],
  [{days:scheduler.settings.days.map((d,i)=>({...d,end:i?'01:00':'02:00'}))},null],
  [{days:scheduler.settings.days.map((d,i)=>({...d,enabled:i!==0}))},null],
  [{enabled:false},null],[{alwaysAwake:true},null]
]){
  const drawRoot=new Element('div'),drawStatus=new Element('div');
  context.cloudDraw(drawRoot,drawStatus,{...report,scheduler:{...scheduler,settings:{...scheduler.settings,...variant}}});
  const heRoot=new Element('div');hebrew.cloudDraw(heRoot,new Element('div'),{...report,scheduler:{...scheduler,settings:{...scheduler.settings,...variant}}});
  const heSummary=descendants(heRoot).find(n=>n.className==='scheduler-summary');
  if(expected)assert.match(heSummary.textContent,/חלון שינה מתוזמן יומי שינה משעה 19:15 שינה עד שעה 08:30 ביום הבא/);else assert.equal(heSummary,undefined);
  const summary=descendants(drawRoot).find(n=>n.className==='scheduler-summary');
  if(expected){assert(summary);assert.match(summary.textContent,expected);}
  else assert.equal(summary,undefined);
}

// The new screen has only its status and provider tiles initially expanded.
context.systemSelect('cloud');
vm.runInContext('cloudOpenCards.clear()',context);
const tiles=structuredClone(report);
tiles.providers[0].metrics.push({key:'rows_read',source:'provider',limitSource:'provider',scope:'account',limitScope:'account',used:20,limit:100,at:Date.now()});
tiles.providers[1].metrics.push({key:'rows_written',source:'provider',limitSource:'provider',scope:'account',limitScope:'account',used:1,limit:10,at:Date.now()-2*86400000});
tiles.providers[2].metrics.push({key:'writes',source:'provider',limitSource:'provider',scope:'account',limitScope:'account',used:1,limit:10,at:Date.now()});
tiles.providers[3].metrics[0].at=Date.now();tiles.providers[3].metrics[0].partialScope=true;tiles.providers[3].metrics[0].limitScope='database';
receive(tiles);
const screen=results.children[0];
assert(screen.children[0].className.includes('cloud-hero'));
assert.equal(screen.children[1].className,'cloud-quick-nav');
assert.equal(screen.children[2].className,'cloud-section');
const grid=descendants(screen).find(n=>n.className==='cloud-provider-grid');
assert.equal(grid.children.length,tiles.providers.length);
assert(grid.children.every(n=>n.open===false));
const groups=descendants(screen).filter(n=>n.className?.includes('cloud-section-disclosure'));
assert(groups.length>=8&&groups.every(n=>n.open===false));
const shortcuts=screen.children[1];assert.equal(shortcuts.children.length,3);const beforeShortcut=sent.length;shortcuts.children[0].onclick();assert.equal(sent.length,beforeShortcut);assert(groups.some(n=>n.open&&n.firstElementChild.textContent.startsWith('Service availability')));
const tileMeters=grid.children.map(tile=>descendants(tile.firstElementChild).filter(n=>n.tag==='meter').length);
assert.deepEqual(tileMeters,[1,0,0,0],'Miniature meter requires fresh exact provider-reported quota evidence, no partial/old/offline values');
assert.match(grid.children[0].firstElementChild.textContent,/Rows read · 20%/);
// Opening and closing groups does not send any server action.
const beforeGroups=sent.length;groups[0].open=true;groups[0].ontoggle();groups[0].open=false;groups[0].ontoggle();assert.equal(sent.length,beforeGroups);
// CSS preserves mobile/RTL geometry and motion preference; real Chromium fixture also checks layout.
const css=require('node:fs').readFileSync(__dirname+'/phone/css/studio.css','utf8');
assert.match(css,/\.cloud-provider-grid\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
assert.match(css,/prefers-reduced-motion:reduce[^\n]*animation:none/);

// Measured storage is comparable only to the same scope and the reference
// must never be described as a provider-reported plan allowance.
const quotaBlocked=structuredClone(tiles);
quotaBlocked.replication.targetQuotaExhausted=true;
const quotaStandby=quotaBlocked.resilience.adapters.find(a=>a.role==='standby');
quotaStandby.eligible=false;quotaStandby.reason='quota_pressure';
refresh.onclick();receive(quotaBlocked);
assert.match(results.textContent,/[Ff]ailover not ready/);
assert.match(results.textContent,/Supabase Primary.*Writer ownership Verified.*Neon Standby.*Failover eligibility Ineligible.*Quota pressure/);
const detailed=structuredClone(tiles);
detailed.providers[1].metrics=[{key:'storage',source:'measured',scope:'database',limitScope:'database',used:50,limit:500,at:Date.now()}];
detailed.resilience.providerValidation.Redis.reason='eviction_not_disabled';
detailed.resilience.shadow={provider:'Turso',phase:'pending',advisory:{state:'awaiting_first_attempt',observedAt:now,neverAttempted:true,retryNotBefore:now+10000}};
detailed.replication.state='dirty';detailed.replication.ready=false;detailed.replication.lagMs=1000;
for(const adapter of detailed.resilience.adapters)if(['primary','standby'].includes(adapter.role)){adapter.eligible=false;adapter.reason='verification_required';}
refresh.onclick();receive(detailed);
assert.match(results.textContent,/Waiting to sync/);
assert.match(results.textContent,/[Ff]ailover not ready/);
assert.match(results.textContent,/Supabase Primary.*Writer ownership Verified.*Neon Standby.*Failover eligibility Ineligible/);
assert.match(results.textContent,/Replication path Supabase → Neon.*Pending replication age 1 sec/);
assert.match(results.textContent,/Waiting for a fresh standby checkpoint. Automatic transfer is not yet confirmed/);
assert.match(results.textContent,/Queue validation restriction Eviction not disabled/);
assert.match(results.textContent,/Synchronization gate Waiting for the first attempt.*No synchronization attempt has been recorded.*historical archive is not a current shadow copy.*Earliest retry time.*not a schedule or a guarantee/);
const measuredGrid=descendants(results).find(n=>n.className==='cloud-provider-grid');
assert.match(measuredGrid.children[1].firstElementChild.textContent,/Storage · 10%.*Free-tier ref\./);
const currentMeter=descendants(measuredGrid.children[1].firstElementChild).find(n=>n.tag==='meter');
assert.match(currentMeter.attrs['aria-label'],/Free-tier reference/);
assert.equal(descendants(measuredGrid.children[0]).filter(n=>n.className?.includes('cloud-logo-neon')).length,1);
assert.equal(descendants(measuredGrid.children[1]).filter(n=>n.className?.includes('cloud-logo-supabase')).length,1);
assert.equal(descendants(measuredGrid.children[2]).filter(n=>n.className?.includes('cloud-brand-mark')).length,0);
assert.equal(descendants(measuredGrid.children[3]).filter(n=>n.className?.includes('cloud-brand-mark')).length,0);
const hashes=Object.fromEntries([...css.matchAll(/\.cloud-logo-(neon|supabase|turso)\{background-image:url\(data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)\)\}/g)].map(m=>[m[1],require('node:crypto').createHash('sha256').update(Buffer.from(m[2],'base64')).digest('hex')]));
assert.equal(Object.keys(hashes).length,3);
const provenance=require('node:fs').readFileSync(__dirname+'/../docs/cloud-manager-brand-assets.md','utf8');
for(const hash of Object.values(hashes))assert(provenance.includes(hash));
hebrew.detailed=detailed;hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,detailed)',hebrew);
assert.match(hebrewRoot.textContent,/ממתין לסנכרון/);
assert.match(hebrewRoot.textContent,/קבוצות ספקי תיאום מודל תכנון בלבד.*גורמי הצבעה לוגיים במודל 3.*קבוצות ספקים ידועות 2.*הצבעות נדרשות במודל 2.*קבוצת Supabase Supabase, Turso.*עצמאות ספקים לא אומת/);
assert.match(hebrewRoot.textContent,/מעבר אוטומטי טרם אומת/);
assert.match(hebrewRoot.textContent,/חסם לאימות התור פינוי רשומות אינו מושבת/);
assert.match(hebrewRoot.textContent,/תנאי לסנכרון ממתין לניסיון הראשון.*לא נרשם ניסיון סנכרון.*אינו עותק צל עדכני.*אינו לוח זמנים או הבטחה/);
assert.match(hebrewRoot.textContent,/אחסון · 10%.*ייחוס חינם/);
// All newly collected metrics render with clear scope and billing quality.
const quotaDetail=structuredClone(detailed),observed=Date.now();
quotaDetail.providers[1].metrics=[
 {key:'egress',source:'provider',quality:'hourly_provisional',scope:'account',limitScope:'account',used:1200,limit:5000,limitSource:'provider',at:observed},
 {key:'cached_egress',source:'provider',quality:'hourly_provisional',scope:'account',limitScope:'account',used:300,limit:5000,limitSource:'provider',at:observed},
 {key:'account_storage',source:'provider',scope:'account',limitScope:'account',used:12,limit:5000,at:observed},
 {key:'bytes_synced',source:'provider',scope:'account',limitScope:'account',used:5,limit:null,at:observed}
];
quotaDetail.providers[1].capacity={complete:true,quality:'hourly_provisional',remainingFraction:.76,limitBasis:'provider',electionReady:false};
refresh.onclick();receive(quotaDetail);
assert.match(results.textContent,/Uncached egress · 24%.*Provisional provider quota/);
assert.match(results.textContent,/Capacity for elective failover 76% · Provisional provider quota/);
assert.match(results.textContent,/Cached egress.*Account storage.*Synchronized data/);
hebrew.quotaDetail=quotaDetail;hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,quotaDetail)',hebrew);
assert.match(hebrewRoot.textContent,/תעבורה יוצאת ללא מטמון.*נתוני מכסה ראשוניים של הספק/);
assert.match(hebrewRoot.textContent,/תעבורה יוצאת מהמטמון.*אחסון בחשבון.*נתונים שסונכרנו/);

// The connected Neon branch is a separate passive observation; never
// substitute it for project usage, election eligibility, or a fake limit.
const branchReport=structuredClone(quotaDetail),branchAt=Date.now()-100;
branchReport.providers[0].branchStorage={quality:'observational_only',usedBytes:12000000,limitBytes:1000000000,observedAt:branchAt,limitObservedAt:branchAt};
branchReport.providers[0].capacity={complete:false,electionReady:false};
const branchDraw=new Element('div');context.cloudDraw(branchDraw,new Element('div'),branchReport);
assert.match(branchDraw.textContent,/Incomplete capacity evidence.*Connected branch storage Usage 12 MB.*Provider quota limit 1,000 MB.*Connected branch only\. Project-wide storage and historical branch usage remain unverified/);
const branchGroup=descendants(branchDraw).find(n=>n.className==='cloud-quota'&&n.firstElementChild.textContent==='Connected branch storage');
assert.equal(descendants(branchGroup).filter(n=>n.tag==='meter').length,1);
const heBranchDraw=new Element('div');hebrew.cloudDraw(heBranchDraw,new Element('div'),branchReport);
assert.match(heBranchDraw.textContent,/אחסון בענף המחובר.*ענף מחובר בלבד\. האחסון בכל הפרויקט וצריכת ענפים היסטורית טרם אומתו/);
for(const patch of [{limitBytes:null},{limitObservedAt:Date.now()-7200001},{limitBytes:'1000000000'},{limitObservedAt:Date.now()+3600000}]){
  const stale=structuredClone(branchReport);Object.assign(stale.providers[0].branchStorage,patch);
  const root=new Element('div');context.cloudDraw(root,new Element('div'),stale);
  assert.match(root.textContent,/Connected branch storage Usage 12 MB.*Branch quota limit not confirmed/);
  const group=descendants(root).find(n=>n.className==='cloud-quota'&&n.firstElementChild.textContent==='Connected branch storage');
  assert.equal(descendants(group).filter(n=>n.tag==='meter').length,0);
}
for(const patch of [{quality:'private-token'},{usedBytes:'12000000'},{observedAt:Date.now()-7200001},{observedAt:Date.now()+3600000}]){
  const stale=structuredClone(branchReport);Object.assign(stale.providers[0].branchStorage,patch);
  const root=new Element('div');context.cloudDraw(root,new Element('div'),stale);
  assert.match(root.textContent,/Connected branch storage Branch storage not confirmed/);
  assert.doesNotMatch(root.textContent,/private-token/);
  const group=descendants(root).find(n=>n.className==='cloud-quota'&&n.firstElementChild.textContent==='Connected branch storage');
  assert.equal(descendants(group).filter(n=>n.tag==='meter').length,0);
}

const malformed=structuredClone(detailed);
malformed.resilience.shadow.advisory.state='untrusted-value-not-for-display';
malformed.resilience.providerValidation.Redis.reason='private-raw-provider-text';
malformed.resilience.providerValidation.Turso.isolatedApplication.configurationRepair={stage:'private-stage',patchStatus:'private-token',initial:{sizeSyntax:'private-data',allowAttach:'private-flag'}};
refresh.onclick();receive(malformed);
assert.doesNotMatch(results.textContent,/untrusted.value.not.for.display|private.raw.provider.text|private-stage|private-token|private-data|private-flag/);
malformed.resilience.providerValidation.Turso.isolatedApplication.configurationRepair.stage={toString:null};
refresh.onclick();receive(malformed);
assert.match(results.textContent,/Configuration repair stage Unknown/);



// Selection is read-only, provider names and reasons are allowlisted,
// and the recommendation never raises live promotion eligibility.
const selection={mode:'automatic',advisory:true,activePolicy:'legacy',current:'Supabase',reason:'current_evidence_incomplete',retentionDetail:'quota_unverified',nextConsiderAt:now+3600000,
  syncPayload:{source:'Supabase',target:'Neon',epoch:report.replication.epoch,cursor:report.replication.cursor,observedAt:report.replication.verifiedAt,quality:'logical_payload_only',rowPayloadBytes:1024,deleteKeyPayloadBytes:2048,manifestPayloadBytes:3072,sourceLookupKeyPayloadBytes:4096},
  providers:[
    {name:'Supabase',certified:true,eligible:false,reason:'quota_unverified',remainingFraction:.98,quotaMissing:['compute'],score:null},
    {name:'Neon',certified:true,eligible:true,reason:'insufficient_advantage',remainingFraction:.72,quotaLimitBasis:'provider',score:null,availableFactors:['forecast','latency','stability','private.factor'],compared:['forecast','latency','stability'],probeEvidence:{samples:4,latencyMs:50,successFraction:.75,observedAt:Date.now()}},
    {name:'Cloudflare D1',certified:false,eligible:false,reason:'not_certified'},
    {name:'Turso',certified:false,eligible:false,reason:'not_certified'}
  ]};
refresh.onclick();receive({...report,selection});
assert.match(results.textContent,/Automatic selection preview Current provider evidence incomplete/);
const selectionPanel=descendants(results).find(n=>n.tag==='details'&&n.firstElementChild.textContent.startsWith('Database selection'));
assert(selectionPanel);
assert.equal(selectionPanel.open,false,'Selection details start closed');
assert.match(selectionPanel.textContent,/Current writer Supabase.*Ranking reason Current provider evidence incomplete.*Earliest reconsideration/);
assert.match(selectionPanel.textContent,/Neon Certified for primary use.*Ranking eligibility Meets ranking criteria.*No material advantage.*Provider quota headroom 72%/);
assert.match(selectionPanel.textContent,/Cloudflare D1 Not certified for primary use.*Not currently eligible for ranking.*Turso Not certified for primary use/);
assert.match(selectionPanel.textContent,/Supabase Certified for primary use.*Quota headroom Quota evidence incomplete/);
assert.match(selectionPanel.textContent,/Supabase Certified for primary use.*Provider role Current verified writer.*Comparison readiness Comparison blocked.*Reason Quota evidence incomplete/);
assert.match(selectionPanel.textContent,/Neon Certified for primary use.*Missing comparison evidence Quota · Transfer cost/);
assert.match(selectionPanel.textContent,/Specific ranking blocker Quota evidence incomplete/);
assert.match(selectionPanel.textContent,/Comparable evidence available Forecast · Latency · Stability.*Factors used in ranking None/);
assert.doesNotMatch(selectionPanel.textContent,/private.factor/);
assert.match(selectionPanel.textContent,/Comparable recent checks 4.*Median paired check latency.*Recent check success 75%/);
assert.match(selectionPanel.textContent,/Comparable performance evidence not yet available/);
assert.match(selectionPanel.textContent,/Verified sync payload Supabase → Neon.*Copied row JSON 1.0 KB.*Deleted key JSON 2.0 KB.*Source lookup key JSON 4.0 KB.*Comparison manifest JSON 3.0 KB/);
assert.match(selectionPanel.textContent,/Protocol overhead and billable transfer are not measured/);
assert.match(selectionPanel.textContent,/The existing automatic failover policy remains active/);
const strictSelection={...selection,activePolicy:'intelligent',reason:'retain_current',retentionDetail:'selection_evidence_incomplete',emergencyPolicy:'guarded_postgres_pair',lastElectiveCheck:{at:now-1000,target:'Neon',stage:'fenced_recheck',reason:'witness_reserve_unverified'},providers:selection.providers.map(p=>p.name==='Neon'?{...p,eligible:false,reason:'selection_evidence_incomplete'}:p)};
refresh.onclick();receive({...report,selection:strictSelection});
assert.match(results.textContent,/Specific ranking blocker Comparison evidence incomplete/);
assert.match(results.textContent,/Discretionary transfer requires complete comparison evidence and sustained advantage/);
assert.match(results.textContent,/Last elective check.*Neon.*Check stage Guarded recheck.*Observed result Coordination reserve not verified/);
assert.match(results.textContent,/Past observation only; not current authorization or a scheduled transfer/);
assert.match(results.textContent,/Emergency failover follows separate PostgreSQL ownership and checkpoint safeguards. This does not establish readiness/);
assert.doesNotMatch(results.textContent,/The existing automatic failover policy remains active/);
assert.equal(button('Promote Neon'),undefined);
hebrew.strictSelection=strictSelection;hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,{...report,selection:strictSelection});',hebrew);
assert.match(hebrewRoot.textContent,/נתוני ההשוואה אינם מלאים/);
assert.match(hebrewRoot.textContent,/מעבר יזום מחייב נתוני השוואה מלאים ויתרון מתמשך/);
assert.match(hebrewRoot.textContent,/בדיקת מעבר יזום אחרונה.*Neon.*שלב הבדיקה בדיקה חוזרת תחת הגנה.*תוצאה שנצפתה עתודת התיאום טרם אומתה/);
assert.match(hebrewRoot.textContent,/תצפית קודמת בלבד; לא הרשאה נוכחית ולא מעבר מתוזמן/);
assert.match(hebrewRoot.textContent,/מעבר בחירום כפוף להגנות בעלות ונקודת סנכרון נפרדות/);
for(const patch of [{at:now-7200001},{at:now+7200000},{target:'Supabase'},{target:'D1'},{reason:'private-raw-gate-message'},{stage:'private-raw-gate-stage'}]){
  refresh.onclick();receive({...report,selection:{...strictSelection,lastElectiveCheck:{...strictSelection.lastElectiveCheck,...patch}}});
  assert.match(results.textContent,/No recent elective check observation/);
  assert.doesNotMatch(results.textContent,/Last elective check|private.raw.gate/);
}
refresh.onclick();receive({...report,selection:strictSelection,resilience:{...report.resilience,witness:'uncertain',mode:'blocked'}});
assert.match(results.textContent,/Past observation only/);
assert.doesNotMatch(results.textContent,/Healthy writer retained/);
assert.equal(button('Promote Neon'),undefined);
refresh.onclick();receive({...report,selection});
assert.doesNotMatch(selectionPanel.textContent,/98%/);
assert.match(selectionPanel.textContent,/Ranking is advisory.*requires verified ownership, synchronization and durability.*Automatic selection policy is currently read-only/);
assert.equal(button('Promote Neon'),undefined,'Ranking cannot enable manual promotion');
const beforeSelection=sent.length;selectionPanel.open=true;selectionPanel.ontoggle();selectionPanel.open=false;selectionPanel.ontoggle();
assert.equal(sent.length,beforeSelection,'Opening selection details is entirely local');
refresh.onclick();receive({...report,selection:{...selection,providers:selection.providers.map(item=>item.name==='Neon'?{...item,quotaLimitBasis:'published_reference'}:item)}});
assert.match(results.textContent,/Reference quota headroom 72%/);
assert.doesNotMatch(results.textContent,/Provider quota headroom 72%/);
refresh.onclick();receive({...report,selection:{...selection,providers:selection.providers.map(item=>item.name==='Neon'?{...item,quotaLimitBasis:'unknown'}:item)}});
assert.doesNotMatch(results.textContent,/quota headroom 72%/);
for(const invalid of [undefined,-1,'4096',Number.MAX_SAFE_INTEGER+1]){
  const oldPayload={...selection.syncPayload,sourceLookupKeyPayloadBytes:invalid};
  refresh.onclick();receive({...report,selection:{...selection,syncPayload:oldPayload}});
  assert.match(results.textContent,/Verified sync payload Supabase → Neon/);
  assert.doesNotMatch(results.textContent,/Source lookup key JSON/);
}
refresh.onclick();receive({...report,selection:{...selection,syncPayload:{...selection.syncPayload,transactionBytes:{Neon:8192,Supabase:4096}},
  syncCost:{fraction:.025,observedAt:selection.syncPayload.observedAt}}});
assert.match(results.textContent,/Neon · PostgreSQL RX . TX 8.0 KB.*Supabase · PostgreSQL RX . TX 4.0 KB.*Transfer cost 2.5%/);
refresh.onclick();receive({...report,selection:{...selection,syncPayload:{...selection.syncPayload,cursor:'1'}}});
assert.doesNotMatch(results.textContent,/Copied row JSON 1.0 KB/);
assert.match(results.textContent,/Verified sync payload not available/);
const misleading={...selection,reason:'raw-private-selection-reason',providers:[
  {name:'Neon',certified:false,eligible:true,reason:'raw-private-provider-reason',remainingFraction:1.1},
  {name:'Neon',certified:true,eligible:true},
  {name:'raw-private-provider-name',certified:true,eligible:true}
]};
refresh.onclick();receive({...report,selection:misleading});
assert.doesNotMatch(results.textContent,/raw.private.selection.reason|raw.private.provider.reason|raw.private.provider.name|110%/);
assert.match(results.textContent,/Neon Certification unknown.*Ranking eligibility Ranking eligibility unknown.*Quota headroom Unknown/);
refresh.onclick();receive({...report,selection,resilience:{...report.resilience,witness:'uncertain',mode:'blocked'}});
assert.match(results.textContent,/Automatic selection preview Write authority not verified/);
assert.match(results.textContent,/Provider role Last reported writer; authority not verified/);
assert.doesNotMatch(results.textContent,/Provider role Current verified writer/);
assert.equal(button('Promote Neon'),undefined);
refresh.onclick();receive({...report,selection:{...selection,current:'Neon'}});
assert.doesNotMatch(results.textContent,/Automatic selection preview Current provider evidence incomplete/);
hebrew.selection=selection;hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,{...report,selection});',hebrew);
assert.match(hebrewRoot.textContent,/תצוגה מקדימה של בחירה אוטומטית נתוני הספק הנוכחי אינם מלאים/);
assert.match(hebrewRoot.textContent,/בחירת מסד נתונים.*סיבת הדירוג נתוני הספק הנוכחי אינם מלאים.*Cloudflare D1 טרם הוסמך כמסד ראשי/);
assert.match(hebrewRoot.textContent,/מדיניות הבחירה האוטומטית זמינה כרגע לקריאה בלבד/);
assert.match(hebrewRoot.textContent,/נתוני השוואה זמינים.*תחזית.*זמן תגובה.*יציבות.*נתוני השוואה חסרים.*מכסה.*עלות.*נתונים ששימשו בדירוג אין/);
assert.match(hebrewRoot.textContent,/תפקיד הספק כותב נוכחי מאומת.*מוכנות להשוואה ההשוואה חסומה/);
assert.match(hebrewRoot.textContent,/נפח נתוני סנכרון מאומת.*נתוני שורות שהועתקו.*לא נמדדה תעבורת פרוטוקול/);

console.log('PASS: Cloud Manager access, topology, replication, quotas, histories, settings and Hebrew locale');

context.systemSelect('overview');
context.opsReceive({type:'ops_overview',request:sent.at(-1).value.request,data:{prefs:{push:true,readAt:123,calendar:true,documents:true},events:[],mode:'neon'}});
context.opsAction('push',{enabled:false});
let uncertainBefore=sent.length;
context.opsReceive({type:'ops_push',request:sent.at(-1).value.request,outcome:'pending_confirmation'});
assert.match(element('systemStatus').textContent,/not confirmed/);
assert.equal(vm.runInContext('opsData.prefs.push',context),true);
context.opsDraw();assert.match(results.textContent,/not confirmed/);assert.equal(sent.length,uncertainBefore);
context.systemRequest();
context.opsReceive({type:'ops_overview',request:sent.at(-1).value.request,data:{prefs:{push:true},events:[],mode:'neon'}});
assert.match(results.textContent,/not confirmed/,'A refresh does not prove the original write committed');
ownerCode='other-owner-code';assert.equal(vm.runInContext('opsUnconfirmedHere()',context),false);ownerCode='owner-code';
context.systemDisconnected();assert.equal(vm.runInContext('opsUnconfirmedHere()',context),false);
assert.match(vm.runInContext("phoneT('Cloud change not confirmed. Values shown may be from before the request. Do not repeat until independently verified.')",hebrew),/שינוי הענן לא אומת/);
console.log('PASS: unconfirmed owner preferences preserve prior values, survive redraw and do not replay');

context.systemSelect('overview');
context.opsReceive({type:'ops_overview',request:sent.at(-1).value.request,data:{prefs:{push:true,readAt:123,calendar:true,documents:true},events:[],mode:'neon'}});
context.opsAction('push',{enabled:false});
context.opsReceive({type:'ops_push',request:sent.at(-1).value.request,data:{prefs:{}}});
assert.match(element('systemStatus').textContent,/not confirmed/);
assert.equal(vm.runInContext('opsData.prefs.push',context),true);

// Actual cold protected diagnostic UI and rawCmd: no private data or network
// work outside the authenticated current owner socket.
{
  const map=new Map(),sentFrames=[],updates=[];
  let owner=true,code='fixture-code',identity=true,requestNumber=0,fetches=0,versionChecks=0;
  const mk=()=>{
    const row={dataset:{},children:[],nodes:{},disabled:false,textContent:'',replaceChildren(){this.children=[];},append(x){this.children.push(x);},get lastElementChild(){return this.children.at(-1);},
      querySelector(k){return this.nodes[k]??(this.nodes[k]={textContent:'',className:''});}};
    return row;
  };
  const $=id=>{if(!map.has(id))map.set(id,mk());return map.get(id);};
  const makeSocket=()=>({relayDegraded:true,phoneAuthed:true,readyState:1,serverOffset:0,send:raw=>sentFrames.push(JSON.parse(raw))});
  const first=makeSocket();
  const proto=vm.createContext({$,getToken:()=>owner?'owner-room':'',getCode:()=>code,phoneContextMatches:s=>identity&&s===first,
    phonePaused:false,phoneLocale:'en',ws:first,phoneT:x=>x,reqId:()=>String(++requestNumber),
    navigator:{onLine:true},setTimeout:()=>1,clearTimeout:()=>{},sysEvent:(root,title,detail)=>{const row=mk();row.querySelector('span').textContent=title;row.querySelector('small').textContent=detail;root.append(row);if(root===$('connectionCheckUpdates'))updates.push({title,detail});},
    fetch:()=>{fetches++;throw Error('Unexpected update fetch');},checkAppUpdate:()=>{versionChecks++;},
    Date,toast:()=>{},commandFailure:()=>{},chosenChromeProfile:()=>null});
  vm.runInContext(scriptSection('function rawCmd(c, value)', 'let pairTimer = null;')+
    scriptSection('// Read-only checks. Existing companion check actions', 'function systemDisconnected()'),proto);
  proto.connectionCheckStart();
  assert.equal(sentFrames.length,1);
  assert.deepEqual(Object.keys(sentFrames[0]).sort(),['cmd','expiresAt','type','value']);
  assert.equal(sentFrames[0].cmd,'connection_check');assert(Number.isSafeInteger(sentFrames[0].expiresAt));
  const request=sentFrames[0].value.request;
  proto.connectionCheckReceive({request,stage:'snapshot',pc:true,companion:true});
  assert.equal($('connectionCheckRows').children[1].dataset.state,'checking','normal private snapshot not rendered during protected diagnostic');
  identity=false;proto.connectionCheckReceive({request,stage:'protected_snapshot',pc:true});
  assert.equal($('connectionCheckRows').children[1].dataset.state,'checking','changed owner context cannot populate diagnostics');
  identity=true;proto.connectionCheckReceive({request,stage:'protected_snapshot',pc:true});
  assert.equal($('connectionCheckRows').children[1].dataset.state,'ok');
  assert.deepEqual($('connectionCheckRows').children.map(x=>x.dataset.state),['ok','ok','unknown','unknown','unknown']);
  assert.equal($('connectionCheckRun').disabled,false);assert.equal(fetches,0);assert.equal(versionChecks,0);assert.equal(sentFrames.length,1);
  proto.connectionCheckStart();
  const disconnectedRequest=sentFrames.at(-1).value.request;
  proto.connectionCheckReceive({request:disconnectedRequest,stage:'protected_snapshot',pc:false});
  assert.deepEqual($('connectionCheckRows').children.map(x=>x.dataset.state),['ok','ok','unknown','failed','unknown']);
  assert.equal(fetches,0);assert.equal(versionChecks,0);
  const n=sentFrames.length;
  assert.equal(proto.rawCmd('native_action',{action:'companion_check'}),false);
  assert.equal(proto.rawCmd('connection_check',{request:'r',extra:true}),false);
  owner=false;assert.equal(proto.rawCmd('connection_check',{request:'r'}),false);
  owner=true;identity=false;assert.equal(proto.rawCmd('connection_check',{request:'r'}),false);
  identity=true;proto.phonePaused=true;assert.equal(proto.rawCmd('connection_check',{request:'r'}),false);
  assert.equal(sentFrames.length,n);
}

// Regressed D1 account observations cannot render a low-usage bar or fake
// allowance. Distinguish the latest observed value from retained same-day
// peak and the currently listed database storage inventory.
context.systemSelect('cloud');vm.runInContext('cloudOpenCards.clear()',context);
const retainedD1=structuredClone(report);
retainedD1.providers.push({name:'Cloudflare D1',role:'Witness',status:'connected',deferred:true,providerPressure:'watch',metrics:[
  {key:'rows_written',unit:'rows',limit:100000,used:null,source:'reference',scope:'account',limitScope:'account',period:'day',quality:'account_counter_regressed',providerObservedUsed:100,historicalAccountUsageFloor:90000,at:Date.now()},
  {key:'account_storage',unit:'MB',limit:5000,used:1,source:'provider',scope:'account',limitScope:'account',period:'storage',at:Date.now()}]});
receive(retainedD1);
const retainedTile=descendants(results).find(n=>n.className==='cloud-provider-grid').children.at(-1);
assert.match(retainedTile.textContent,/Account quota observations conflict; remaining capacity unconfirmed.*Latest provider observation 100 rows.*Retained same-day usage peak 90,000 rows/);
assert.match(retainedTile.textContent,/Account-wide UTC-day row totals, not filtered by current database inventory/);
assert.match(retainedTile.textContent,/Storage covers the currently observed database inventory, not historical row charges/);
assert.equal(descendants(retainedTile.firstElementChild).filter(n=>n.tag==='meter').length,0);

// Explicit owner coordination metadata: no new request on load/redraw,
// exact bounded command on click, merge report without discarding cloud state.
context.systemSelect('cloud');vm.runInContext('cloudOpenCards.clear()',context);
receive({...report,coordinationInventoryAvailable:true});
const coordinationBefore=sent.length;
assert(button('Check coordination metadata'));context.opsDraw();assert.equal(sent.length,coordinationBefore);
button('Check coordination metadata').onclick();assert.equal(sent.length,coordinationBefore+1);
assert.equal(sent.at(-1).cmd,'ops_coordination_inventory');
assert.deepEqual(Object.keys(sent.at(-1).value),['request']);
const inventory={status:'partial_metadata',checkedAt:Date.now(),productionEligible:false,authorityGranted:false,providers:{Neon:{status:'not_checked',reason:'no_neon_wake'},Supabase:{status:'observed',schema:'absent',acceptor:'absent',acceptedHeadLog:'absent',runtimeRole:'no_elevated_flags_observed'},'Cloudflare D1':{status:'observed',acceptor:'absent'}}};
context.opsReceive({type:'ops_coordination_inventory',request:sent.at(-1).value.request,data:inventory});
assert.match(results.textContent,/Coordination metadata.*Neon.*Not checked.*Neon wake avoided.*Supabase.*Observed.*Coordination schema Missing.*Accepted-head log table Missing/);
assert.match(results.textContent,/Catalog metadata is not hosted voter qualification or production readiness/);
assert.equal(sent.length,coordinationBefore+1);
assert.equal(vm.runInContext('opsData.primary',context),report.primary);
hebrew.reportWithCoordination={...report,coordinationInventoryAvailable:true,coordinationInventory:inventory};hebrewRoot.textContent='';
vm.runInContext('cloudDraw(hebrewRoot,hebrewStatus,reportWithCoordination)',hebrew);
assert.match(hebrewRoot.textContent,/בדיקת תשתית התיאום/);
assert.match(hebrewRoot.textContent,/נמנעה התעוררות Neon/);

}
main().catch(error=>{console.error(error);process.exitCode=1;});
