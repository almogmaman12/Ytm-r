// Offline only: fixed synthetic operations through the existing native SQLite
// V3 fixture and real first-primary D1 batch adapter. No HTTP transport,
// credentials, provider setup, remote authorization or production integration.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
import {readFileSync} from 'node:fs';
import portable from './cloud-portable.js';
import atomic from './cloud-atomic.js';
import fencing from './cloud-sqlite-fence.js';
import named from './cloud-named-dispatch.js';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import {validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {d1FuturePlanRequirements as limits} from './cloud-d1-future-plan.mjs';
import {createLocalFixedGroupProtocol,localGroupedProtocolCaps,localGroupedProtocolFaults} from './cloud-d1-fixed-group-protocol-fixture.mjs';
const {schemas,schemaVersion,canonicalJson}=portable,{GUARD,TICKET}=fencing;
const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x)),size=x=>Buffer.byteLength(JSON.stringify(x));
const hex=n=>n.toString(16).repeat(64),NS=hash('local fixed D1 suite namespace'),GEN=hash('local fixed D1 suite generation');
const PRIOR='9007199254740993',EPOCH='9007199254740994',START_REV='10',BASE_AT=1700000000000;
const room=hex(1),other=hex(2),wide='9007199254740993',wideNext='9007199254740994';
const day='2026-12-31',oldDay='2000-01-01',boot='synthetic-fixed-boot';
const sid='4'.repeat(32),version='5'.repeat(32),newVersion='6'.repeat(32),shareHash=hex(7),newShareHash=hex(8),checksum=hex(9);
const data=canonicalJson('{"a":9223372036854775807,"he":"בדיקה"}'),history=canonicalJson(JSON.stringify([{revision:1,checksum,paragraphs:[{text:'synthetic'}]}]));
const config=canonicalJson(JSON.stringify({source:sid,mode:'document',retainRevisions:2,configVersion:version}));
const nextConfig=canonicalJson(JSON.stringify({source:sid,mode:'document',retainRevisions:1,configVersion:newVersion}));
const grant={id:sid,room,slot:0,secret_hash:shareHash,config,history,synced:wideNext};
const device={id:'a'.repeat(16),hash:hex(10),token:'synthetic-device-one-token-12345',created:1,lastSeen:2,name:'first',paused:false,calendar:false,profile:'viewer'};
const second={...device,id:'b'.repeat(16),token:'synthetic-device-two-token-12345',name:'second'};
const changed={...device,paused:true,profile:'dj',lastSeen:3,name:'renamed'};
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const endpoint='https://push.example.invalid/fixture',pushKey='fixture-key',pushData='{"p256dh":"synthetic"}',sent='{"sent":true}';
const listen={room,id:'550e8400-e29b-41d4-a716-446655440000',day:oldDay,track:'synthetic-track',title:'synthetic',artist:'synthetic',site:'ytm',video_id:'abcdefghijk',duration:180,started:'1700000000000',ended:'1700000003000',listened:wide,plays:1,short:0,art:''};
const listenOther={...listen,room:other};
const listenPref=canonicalJson('{"enabled":true,"includeYoutube":false,"allowPaired":false,"retentionDays":30}');
const backup={room,envelope:'synthetic-opaque-backup',updated:wide};
const activityRows=[{id:'activity-old',room_key:room,at_ms:'1',data:'{"deviceId":"a"}'},{id:'activity-new',room_key:room,at_ms:wide,data:'{"deviceId":"b"}'}];
const eventOld={id:'ops-old',scope:room,kind:'pc_connected',at:1},eventNew={id:'ops-new',scope:room,kind:'pc_connected',at:2};
const pointOld={id:'point-old',scope:room,role:'pc',ms:5,at:1},pointNew={id:'point-new',scope:room,role:'pc',ms:6,at:2};
const metricInput={boot,events:[eventOld,eventNew],points:[pointOld,pointNew],totals:[{day:oldDay,name:'Synthetic',calls:'1',errors:'0',ms:'1'},{day,name:'Synthetic',calls:wide,errors:'0',ms:'1'}]};
const systemInput={boot,checkpoint:{observed:wideNext,ended:null},proof:true,events:[{id:'conn-old',scope:room,kind:'pc_connected',at:1},{id:'conn-new',scope:room,kind:'pc_connected',at:2}],totals:[{day:oldDay,calls:'1',errors:'0',ms:'1'},{day,calls:wide,errors:'0',ms:'1'}]};
const json=raw=>JSON.parse(raw),plain=x=>JSON.parse(JSON.stringify(x)),eq=(x,y)=>assert.deepEqual(plain(x),plain(y)),sameJson=(a,b)=>assert.equal(canonicalJson(a),canonicalJson(b));
// Single fixed sequence: mode predicts at most one application callback. A
// collision/extra readback is a FAILED rehearsal, never an implicit retry.
// The adapter's own assertion, authority reads and each mutation ticket are
// retained; groups do not combine native transactions.
const steps=[];
function add(name,args,mode,check){
  const ordinal=steps.length+1,units={read:9,write:10,zero:6}[mode];
  if(!units||typeof check!=='function')throw Error('Fixed suite definition');
  const step=Object.freeze({ordinal,name,args:deepFreeze(args),mode,check,units});
  steps.push(step);
}
const deepFreeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.values(o).forEach(deepFreeze);Object.freeze(o);}return o;};
const noop=x=>assert.equal(x,undefined),ok=x=>assert.equal(x,true),empty=x=>eq(x,[]);
const currentShare=x=>{assert.equal(x.id,sid);assert.equal(x.room,room);sameJson(x.config,config);};
const layoutResult=x=>eq(x,{layout,updated:wide});
add('importDevices',[[device]],'write',noop);
add('listDevices',[],'read',x=>eq(x,[device]));
add('insertDevice',[second],'write',ok);
add('readHostDevices',[],'read',x=>eq(x.map(r=>json(r.data)),[device,second]));
add('setDeviceAccess',[device.id,'paused',true,device.token],'write',ok);
add('setDeviceProfile',[device.id,'dj',device.token],'write',ok);
add('renameDevice',[device.id,'renamed','3',device.token],'write',ok);
add('lookupDevice',[device.id],'read',x=>eq(x,changed));
add('revokeDevice',[second.id,second.token],'write',ok);
add('saveLayout',[room,layout,wide],'write',x=>eq(x,{updated:wide}));
add('loadLayout',[room],'read',layoutResult);
add('readLayoutLease',[room],'write',layoutResult);
add('saveLayoutIfCurrent',[other,layout,null],'write',x=>assert.match(x.updated,/^[1-9][0-9]{0,18}$/));
add('createShare',[room,sid,shareHash,config],'write',x=>{assert.equal(x.status,'created');currentShare(x.share);assert.equal(x.share.slot,0);});
add('readShare',[room,sid],'read',currentShare);
add('listShares',[room,true],'read',x=>{assert.equal(x.length,1);currentShare(x[0]);assert.equal(x[0].slot,'0');});
add('readShareForSync',[room,sid,version,true],'read',x=>eq(x,{id:sid,room,slot:'0',config_version:version,history_count:'0'}));
add('saveShareSnapshotIfCurrent',[room,sid,{configVersion:version,history,synced:wide,expectedHistory:'[]',expectedConfig:config}],'write',ok);
add('readShareSnapshot',[room,sid],'read',x=>{sameJson(x.config,config);sameJson(x.history,history);assert.equal(x.synced,wide);});
add('heartbeatShare',[room,sid,version,wideNext],'write',x=>{assert.equal(x.synced,wideNext);assert.equal(x.latest_checksum,checksum);assert.equal(x.latest_revision,'1');});
add('readShareByHash',[shareHash],'read',x=>{currentShare(x);assert.equal(x.secret_hash,shareHash);sameJson(x.history,history);});
add('confirmShareAccess',[sid,shareHash,{view:'full',bytes:'30',at:wideNext,savedBytes:'0'},grant],'write',ok);
add('recordShareAccess',[sid,shareHash,{view:'changes',bytes:'5',at:wideNext,savedBytes:'3'}],'write',ok);
add('failShareSync',[room,sid,version],'write',x=>assert.equal(x,1));
add('rotateShare',[room,sid,newShareHash,shareHash],'write',x=>{currentShare(x);assert.equal(x.secret_hash,newShareHash);assert.equal(x.requests,'2');});
add('reconfigureShare',[room,sid,{config:nextConfig,history,synced:wideNext,expectedConfig:config,expectedHistory:history}],'write',x=>{assert.equal(x.id,sid);sameJson(x.config,nextConfig);assert.equal(x.secret_hash,newShareHash);});
add('revokeShare',[room,sid],'write',ok);
add('saveCalendar',[{room_key:room,at_ms:wide,data}],'write',x=>{assert.equal(x.length,1);assert.equal(x[0].at_ms,wide);sameJson(x[0].data,data);});
add('readHostCalendarSnapshots',['0'],'read',x=>{assert.equal(x.length,1);assert.equal(x[0].at_ms,wide);sameJson(x[0].data,data);});
add('loadCalendar',['0'],'write',x=>{assert.equal(x.length,1);assert.equal(x[0].room_key,room);sameJson(x[0].data,data);});
add('deleteCalendar',[room],'write',x=>eq(x,[{room_key:room,at_ms:wide}]));
add('loadNotificationKey',['{"version":1}'],'write',x=>{assert.equal(x[0].name,'vapid-v1');sameJson(x[0].data,'{"version":1}');});
add('subscribe',[endpoint,room,pushKey,pushData],'write',x=>eq(x,[{endpoint,room_key:room,key_id:pushKey,applied:'1'}]));
add('readHostPushSubscriptions',[pushKey],'read',x=>{assert.equal(x[0].room_key,room);assert.equal(x[0].key_id,pushKey);sameJson(x[0].push_keys,pushData);});
add('recordNotifications',[endpoint,room,pushKey,sent],'write',x=>eq(x,[{endpoint,room_key:room,key_id:pushKey,applied:'1'}]));
add('loadSubscriptions',[pushKey],'write',x=>{assert.equal(x.length,1);assert.equal(x[0].endpoint,endpoint);sameJson(x[0].sent,sent);});
add('unsubscribe',[endpoint,room,pushKey],'write',x=>eq(x,[{endpoint,room_key:room,key_id:pushKey}]));
add('putCompanionBackup',[backup],'write',x=>eq(x,[backup]));
add('getCompanionBackup',[room],'read',x=>eq(x,[backup]));
add('deleteCompanionBackup',[room],'write',x=>eq(x,[{room}]));
add('savePreferences',[{scope:room,data:'{"readAt":1}'}],'write',empty);
add('loadPreferences',[],'read',x=>{assert.equal(x[0].scope,room);sameJson(x[0].data,'{"readAt":1}');});
add('setOpsPreferences',[other,'{"push":true}',null,true],'write',x=>sameJson(x,'{"push":true}'));
add('getOpsPreferences',[other,true],'read',x=>sameJson(x,'{"push":true}'));
add('setListeningSettings',[room,listenPref,null],'write',x=>sameJson(x,listenPref));
add('getListeningSettings',[room],'read',x=>sameJson(x,listenPref));
add('listListeningSettings',[],'read',x=>{assert.equal(x[0].room,room);sameJson(x[0].data,listenPref);});
add('upsertListening',[[listen,listenOther]],'write',x=>{assert.equal(x.length,2);assert(x.every(r=>r.listened===wide));});
add('listeningStats',[room,oldDay,oldDay],'read',x=>{assert.equal(x.ms,wide);assert.equal(x.plays,'1');assert.equal(x.topTracks[0].ms,wide);assert.equal(x.history[0].id,listen.id);});
add('exportListening',[other,oldDay,oldDay],'read',x=>{assert.equal(x.rows.length,1);assert.equal(x.rows[0].listened,wide);assert.equal(x.next,null);});
add('pruneListening',[],'write',noop);
add('clearListening',[other],'write',ok);
add('appendActivity',[activityRows],'write',x=>{assert.equal(x.length,2);assert.equal(x.find(r=>r.id==='activity-new').at_ms,wide);});
add('readActivity',[room,'0','b'],'read',x=>{assert.equal(x.length,1);sameJson(x[0].data,'{"deviceId":"b"}');});
add('pruneActivity',['1'],'write',empty);
add('startRelay',[boot,wide],'write',x=>eq(x,{id:boot,started_ms:wide,observed_ms:wide,ended_ms:null}));
add('flushSystem',[systemInput],'write',x=>{assert.equal(x.checkpoint.observed_ms,wideNext);assert.equal(x.connections.length,2);assert.equal(x.usage.find(r=>r.day===day).calls,wide);});
add('readRelaySession',[boot],'read',x=>{assert.equal(x[0].id,boot);assert.equal(x[0].observed_ms,wideNext);});
add('readRelaySessions',['0'],'read',x=>{assert.equal(x.length,1);assert.equal(x[0].started_ms,wide);});
add('readConnections',[room,'1'],'read',x=>eq(x,[{id:'conn-new',kind:'pc_connected',at_ms:'2'}]));
add('readUsageTotals',[day,'excluded-boot'],'read',x=>eq(x,[{day,calls:wide,errors:'0',ms:'1'}]));
add('pruneSystem',['1',day,boot],'write',noop);
add('flushOps',[metricInput],'write',x=>{assert.equal(x.events.length,2);assert.equal(x.points.length,2);assert.equal(x.totals.find(r=>r.day===day).calls,wide);});
add('readOpsBreakdown',[day,'excluded-boot'],'read',x=>eq(x,[{name:'Synthetic',calls:wide,errors:'0',ms:'1'}]));
add('readEvents',[room,'1'],'read',x=>eq(x,[{id:'ops-new',kind:'pc_connected',at_ms:'2'}]));
add('readLatency',[room,'1'],'read',x=>eq(x,[{id:'point-new',role:'pc',at_ms:'2',ms:6}]));
add('pruneOps',['1',day],'write',noop);
add('measureTableStorage',[['ytmr_devices_v1']],'zero',x=>eq(x,{supported:false,tables:[]}));
Object.freeze(steps);
const operationNames=steps.map(s=>s.name);
assert.equal(steps.length,68);assert.deepEqual([...operationNames].sort(),[...named.methods].sort());
const appSchema=sqliteV3FixtureSchema('d1',{generationBound:true});
const emptyCheckpoint={revision:START_REV,digest:digest([schemaVersion,Object.fromEntries(Object.keys(schemas).sort().map(n=>[n,digest([])]))]),schema:schemaVersion,tables:18};
const migrationId=hash('synthetic grouped migration'),transferId=hash('synthetic grouped transfer');
const legacy={migrationId,witnessDigest:hash('legacy grouped'),migrationWitnessDigest:hash('migration grouped'),retiredWitnessDigest:hash('retired grouped'),source:'Supabase',epoch:String(BigInt(PRIOR)-1n),checkpoint:emptyCheckpoint};
const retirement={namespace:NS,migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch:legacy.epoch,retiredEpoch:PRIOR,
  checkpoint:emptyCheckpoint,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:PRIOR,phase:'retired_v2:'+migrationId,checkpointDigest:emptyCheckpoint.digest,proofDigest:hash(n+' grouped')}]))};
const state=phase=>({version:3,namespace:NS,index:'1',phase,epoch:EPOCH,owner:'Cloudflare D1',legacy,retirement,checkpoint:emptyCheckpoint,
  transfer:{id:transferId,from:null,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:emptyCheckpoint}});
const claim=deepFreeze({namespace:NS,migrationId,epoch:EPOCH,transferId,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:emptyCheckpoint});

// The reviewed local plan pins the exact source and schema contracts, not
// an arbitrary set of caller arguments or a claim that a review occurred.
// Fixed repo source files only; no environment/credential/provider reads.
const sourceFiles=['./cloud-d1-grouped-local-suite.mjs','./cloud-d1-fixed-group-protocol-fixture.mjs','./cloud-sqlite-v3-fixture.mjs','./cloud-sqlite-fence.js','./cloud-atomic.js',
  './cloud-portable.js','./cloud-operations.js','./cloud-app-ops.js','./cloud-batch-ops.js','./cloud-exact-aggregate.js','./cloud-named-dispatch.js','./neon-store.js','./phone-layout.js',
  './cloud-witness-journal.mjs','./cloud-witness-coordinator.mjs','./cloud-d1-v3-fixture-worker.mjs','./cloud-d1-future-plan.mjs','./cloud-native-qualification.mjs'];
const sourceDigest=()=>digest(Object.fromEntries(sourceFiles.map(f=>[f,hash(readFileSync(new URL(f,import.meta.url)))])));
const loadedSourceDigest=sourceDigest();
const scopePin=digest(['local-group-fixed-suite-v1',NS,GEN,claim,digest(appSchema),loadedSourceDigest]);
const workerSource=readFileSync(new URL('./cloud-d1-v3-fixture-worker.mjs',import.meta.url),'utf8');
// Offline source inventory audit only; reject an unrecognized permit-list
// representation rather than falsely infer hosted method coverage.
const permitMatch=workerSource.match(/const permitted=new Set\(\('([^']+)'\)\.split\(' '\)\);/);
assert(permitMatch,'Pinned Worker permit list requires review');
const workerPermits=permitMatch[1].split(' ');assert.equal(new Set(workerPermits).size,workerPermits.length);
assert(workerPermits.every(n=>named.methods.includes(n)));
const sourceMissingPermits=Object.freeze(named.methods.filter(n=>!workerPermits.includes(n)));
function fixedArgsSafe(args){
  let nodes=0;
  const dense=(v,max)=>Array.isArray(v)&&v.length<=max&&Object.keys(v).length===v.length&&Array.from({length:v.length},(_,i)=>Object.hasOwn(v,i)).every(Boolean);
  const valid=(x,depth)=>{
    if(++nodes>4096||depth>16)return false;
    if(x===null||typeof x==='boolean'||Number.isSafeInteger(x)||typeof x==='string'&&x.length<=32768)return true;
    if(Array.isArray(x))return dense(x,256)&&x.every(y=>valid(y,depth+1));
    return !!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length<=128&&
      Object.keys(x).every(k=>!['__proto__','prototype','constructor'].includes(k)&&valid(x[k],depth+1));
  };
  return dense(args,32)&&valid(args,0);
}
const pinnedSteps=steps.map(s=>deepFreeze({ordinal:s.ordinal,name:s.name,args:s.args,mode:s.mode,reserved:s.units,
  operationId:digest([scopePin,s.ordinal,s.name,s.mode,s.args,hash(s.check.toString())])}));
const CURRENT=limits.currentLimits,MAX_NATIVE=CURRENT.workerNativeBatchesPerRequest,OVERHEAD=3;
// This is a new local-only envelope geometry, never recognized by the
// hosted Worker. Each step keeps one separate adapter invoke/transaction.
const groupEnvelope=(group,planDigest)=>({version:'local-fixed-d1-group-v1',scopePin,planDigest,groupId:group.id,claim,steps:group.steps});
function constructPlan(){
  assert.equal(sourceDigest(),loadedSourceDigest,'Loaded source pin changed');
  const groups=[];let group=null;
  const fits=(g,s)=>g.reserved+s.reserved<=MAX_NATIVE&&size(groupEnvelope({...g,steps:[...g.steps,s]},'0'.repeat(64)))<=CURRENT.requestBodyBytes;
  for(const s of pinnedSteps){
    assert(fixedArgsSafe(s.args)&&size({version:1,op:'invoke',claim,name:s.name,args:s.args})<=CURRENT.requestBodyBytes,'Fixed operation body/grammar limit');
    if(!group||!fits(group,s)){
      group={ordinal:groups.length+1,id:digest([scopePin,'group',groups.length+1]),reserved:OVERHEAD,steps:[]};
      groups.push(group);
    }
    if(!fits(group,s))throw Error('Fixed suite request limit');
    group.steps.push(s);group.reserved+=s.reserved;
  }
  for(const g of groups)g.id=digest([scopePin,'group',g.ordinal,g.reserved,g.steps.map(s=>s.operationId)]);
  const plan=deepFreeze({version:1,kind:'local-fixed-d1-synthetic-group-plan',scopePin,claim,groups,nativeControlGroups:6,
    sourceDigest:loadedSourceDigest,schemaDigest:digest([appSchema,controlDDL,authorityDDL]),authorityStateDigests:[digest(state('pending')),digest(state('active'))],
    retryPolicy:'never_replay_ambiguous',productionEligible:false,executionAuthorized:false});
  return {plan,planDigest:digest(plan)};
}
export function prepareD1GroupedLocalSuite(){
  const {plan,planDigest}=constructPlan();
  const baseline=plan.groups.length+plan.nativeControlGroups,additionalFaultLowerBound=limits.faultChecks.length*2,all=baseline+additionalFaultLowerBound;
  return deepFreeze({status:'offline_fixed_suite_plan_only',scopePin,planDigest,sourceDigest:plan.sourceDigest,schemaDigest:plan.schemaDigest,namedOperations:68,groupRequests:plan.groups.length,controlRequests:6,
    groups:plan.groups.map(g=>({id:g.id,ordinals:g.steps.map(s=>s.ordinal),operationIds:g.steps.map(s=>s.operationId),reservedNativeBatches:g.reserved,
      exactLocalBodyBytes:size(groupEnvelope(g,planDigest))})),
    baselineRequests:baseline,baselineNativeReservation:baseline*MAX_NATIVE,additionalFaultRequestLowerBound:additionalFaultLowerBound,
    allRequestsLowerBound:all,allNativeReservationLowerBound:all*MAX_NATIVE,allSpacingLowerBoundMs:(all-1)*CURRENT.minRequestSpacingMs,
    conservativeWorkflowLowerBoundWithMarginMs:(all-1)*CURRENT.minRequestSpacingMs+15000,
    fitsCurrentDriverBaseline:baseline<=CURRENT.driverWorkerRequests&&baseline*MAX_NATIVE<=CURRENT.driverNativeBatchUnits,
    fitsCurrentDriverAll:all<=CURRENT.driverWorkerRequests&&all*MAX_NATIVE<=CURRENT.driverNativeBatchUnits,
    fitsCurrentWorkerNonceAll:all<=CURRENT.workerNonceRequests,
    fitsCurrentWorkflowAll:(all-1)*CURRENT.minRequestSpacingMs+15000<CURRENT.workflowTimeoutMs,
    sourcePinnedWorkerMissingPermits:[...sourceMissingPermits],currentHostedGroupedProtocolSupported:false,
    localReceiptsNotApplicationDurability:true,remoteAuthorizationRequired:true,figureForThisFixedPlanOnly:true,
    independentProviderObservationsUnmeasured:true,groupingExcludesSetupAndIndependentReadback:true,representativeInputsOnly:true,
    faultUpperBoundVerified:false,hostedQualificationComplete:false,actualProviderQuotaVerified:false,executionAuthorized:false,productionEligible:false});
}
const op=(sql,params=[])=>({sql,params});
const string=x=>"'"+x.replace(/'/g,"''")+"'";
const and=a=>a.length===1?a[0]:'('+and(a.slice(0,Math.ceil(a.length/2)))+' AND '+and(a.slice(Math.ceil(a.length/2)))+')';
function shape(ddl){
  const rows=ddl.filter(x=>x.sql.startsWith('CREATE ')).map(({sql})=>{
    const m=/^CREATE (TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)? (?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
    assert(m);const type=m[1].toLowerCase(),name=m[2]||m[3];
    const on=type==='table'?name:/(?:\sON\s)(?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
    assert(on);return {type,name,table:type==='table'?name:on[1]||on[2],sql:sql.replace(' IF NOT EXISTS','')};
  });
  // No provider-managed metadata exceptions needed for this local database.
  return and(["(SELECT count(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*')="+rows.length,
    ...rows.map(r=>'EXISTS(SELECT 1 FROM sqlite_schema WHERE type='+string(r.type)+' AND name='+string(r.name)+' AND tbl_name='+string(r.table)+' AND sql='+string(r.sql)+')')]);
}
const controlDDL=[
  op('CREATE TABLE local_group_identity (id INTEGER PRIMARY KEY CHECK(id=1),purpose TEXT NOT NULL,namespace TEXT NOT NULL,generation TEXT NOT NULL)'),
  op('CREATE TABLE local_group_requests (nonce TEXT PRIMARY KEY,accepted INTEGER NOT NULL)'),
  op('CREATE TABLE local_group_receipts (ordinal INTEGER PRIMARY KEY,operation_id TEXT NOT NULL UNIQUE,group_id TEXT NOT NULL,result_digest TEXT NOT NULL,epoch TEXT NOT NULL,revision TEXT NOT NULL,previous_digest TEXT NOT NULL,receipt_digest TEXT NOT NULL UNIQUE)')
];
// Dedicated local-only protocol state. It is not part of the existing hosted
// fixture/control schema and is never provisioned by its deployment scripts.
const protocolControlDDL=[...controlDDL,op("CREATE TABLE local_protocol_state (id INTEGER PRIMARY KEY CHECK(id=1),attempt_id TEXT NOT NULL,scope_pin TEXT NOT NULL,plan_digest TEXT NOT NULL,ordinal INTEGER NOT NULL,predecessor TEXT NOT NULL,phase_id TEXT NOT NULL,nonce TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('ready','pending')),accepted INTEGER NOT NULL,requests INTEGER NOT NULL,reserved_units INTEGER NOT NULL)")];
const authorityDDL=[
  op('CREATE TABLE local_authority_identity (id INTEGER PRIMARY KEY CHECK(id=1),purpose TEXT NOT NULL,namespace TEXT NOT NULL,generation TEXT NOT NULL)'),
  op('CREATE TABLE local_authority_record (id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)')
];
const scoped=(table,purpose)=>"EXISTS(SELECT 1 FROM "+table+" WHERE id=1 AND purpose="+string(purpose)+" AND namespace=?1 AND generation=?2)";
const identities={
  app:"EXISTS(SELECT 1 FROM ytmr_v3_fixture_identity WHERE id=1 AND namespace=?1 AND provider='Cloudflare D1') AND EXISTS(SELECT 1 FROM ytmr_v3_fixture_generation WHERE id=1 AND namespace=?1 AND generation=?2)",
  control:scoped('local_group_identity','local-group-ledger'),authority:scoped('local_authority_identity','local-group-authority')
};
const shapes=Object.fromEntries([['app',appSchema],['control',controlDDL],['authority',authorityDDL]].map(([name,ddl])=>[name,shape(ddl)]));
const protocolControlShape=shape(protocolControlDDL);
function localBinding(db){
  return {withSession(mode){assert.equal(mode,'first-primary');return {
    prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},
    async batch(ops){db.exec('BEGIN IMMEDIATE');try{
      const result=ops.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params)}));db.exec('COMMIT');return result;
    }catch(e){db.exec('ROLLBACK');throw e;}}
  };}};
}
const receiptExpected={namespace:NS,migrationId,epoch:EPOCH,transferId,target:'Cloudflare D1',priorEpoch:PRIOR,checkpointDigest:emptyCheckpoint.digest,revision:START_REV};
const interrupted=Symbol('local lost acknowledgement'),protocolStopped=Symbol('local protocol stopped');
function protocolDefinition(){
  const {plan,planDigest}=constructPlan(),geometry=prepareD1GroupedLocalSuite(),phases=[];
  const control=name=>phases.push({ordinal:phases.length+1,id:digest([scopePin,name]),kind:'control',
    phaseDigest:digest({name,claim}),nativeLimit:MAX_NATIVE,operationIds:[]});
  ['inspect','verifySeal','activate','verifyActiveSchema'].forEach(control);
  for(const g of plan.groups)phases.push({ordinal:phases.length+1,id:g.id,kind:'named_group',
    phaseDigest:digest(groupEnvelope(g,planDigest)),nativeLimit:g.reserved,operationIds:g.steps.map(s=>s.operationId)});
  ['freeze','inspect-final'].forEach(control);
  const protocolPlanDigest=digest(['local-fixed-group-protocol-v1',scopePin,planDigest,digest(protocolControlDDL),phases,localGroupedProtocolCaps,
    limits.faultChecks,'baseline_only','never_replay_ambiguous']);
  return deepFreeze({planDigest,protocolPlanDigest,scopePin,phases,geometry});
}
export function prepareD1GroupedProtocolLocalSuite(){
  const p=protocolDefinition(),baseline=p.geometry.baselineRequests;
  return deepFreeze({status:'offline_fixed_group_protocol_candidate_only',...p,
    baselineReservedNativeUnits:baseline*MAX_NATIVE,baselineMinimumSpacingWithMarginMs:(baseline-1)*CURRENT.minRequestSpacingMs+15000,
    fullHostedVerificationAllowed:false,currentHostedGroupedProtocolSupported:false,hostedQualificationComplete:false,
    productionEligible:false,executionAuthorized:false,actualProviderQuotaVerified:false});
}
export async function runD1GroupedProtocolLocalSuite(options={}){
  assert(options&&typeof options==='object'&&Object.getPrototypeOf(options)===Object.prototype&&Object.keys(options).every(k=>
    ['reviewedProtocolPlanDigest','reviewedLocalPlanDigest','reviewedLocalScopePin','verification','faultPhase','faultKind'].includes(k)),'Only fixed local protocol pins and failure slots are accepted');
  const {reviewedProtocolPlanDigest,reviewedLocalPlanDigest,reviewedLocalScopePin,verification='baseline',faultPhase=null,faultKind=null}=options;
  const p=protocolDefinition();
  assert.equal(reviewedProtocolPlanDigest,p.protocolPlanDigest);assert.equal(reviewedLocalPlanDigest,p.planDigest);assert.equal(reviewedLocalScopePin,p.scopePin);
  assert(['baseline','complete'].includes(verification));
  assert((faultPhase===null&&faultKind===null)||(Number.isSafeInteger(faultPhase)&&faultPhase>=1&&faultPhase<=p.phases.length&&localGroupedProtocolFaults.includes(faultKind)&&
    (faultKind!=='replay_nonce'||faultPhase>1)));
  // The additional fault procedures exceed the current total request/unit/
  // workflow scope. Refuse BEFORE opening even these local database bindings.
  if(verification==='complete')return deepFreeze({status:'blocked_complete_scope_budget',requestAttempts:0,nativeBatches:0,
    geometry:p.geometry,hostedQualificationComplete:false,productionEligible:false,applicationAck:false,executionAuthorized:false});
  const protocol=createLocalFixedGroupProtocol({scopePin,localPlanDigest:p.planDigest,protocolPlanDigest:p.protocolPlanDigest,phases:p.phases,startAt:BASE_AT});
  let loseAckAfterOrdinal=null,loseReceiptAckAfterOrdinal=null;
  if(['lost_native_step_ack','lost_step_receipt_ack'].includes(faultKind)){
    const f=p.phases[faultPhase-1],g=p.geometry.groups.find(x=>x.id===f.id);assert(f.kind==='named_group'&&g);
    if(faultKind==='lost_native_step_ack')loseAckAfterOrdinal=g.ordinals[0];else loseReceiptAckAfterOrdinal=g.ordinals[0];
  }
  return runLocal({reviewedLocalPlanDigest,reviewedLocalScopePin,loseAckAfterOrdinal,loseReceiptAckAfterOrdinal},{protocol,definition:p,faultPhase,faultKind});
}
export async function runD1GroupedLocalSuite(options={}){
  return runLocal(options,null);
}
async function runLocal(options={},protocolCtx=null){
  assert(options&&typeof options==='object'&&Object.getPrototypeOf(options)===Object.prototype&&Object.keys(options).every(k=>
    ['reviewedLocalPlanDigest','reviewedLocalScopePin','loseAckAfterOrdinal','loseReceiptAckAfterOrdinal'].includes(k)),'Only fixed local suite pins and failure slots are accepted');
  const {reviewedLocalPlanDigest,reviewedLocalScopePin,loseAckAfterOrdinal=null,loseReceiptAckAfterOrdinal=null}=options;
  const {plan,planDigest}=constructPlan(),geometry=prepareD1GroupedLocalSuite();
  assert.equal(reviewedLocalPlanDigest,planDigest);assert.equal(reviewedLocalScopePin,scopePin);
  assert([loseAckAfterOrdinal,loseReceiptAckAfterOrdinal].every(n=>n===null||Number.isSafeInteger(n)&&n>=1&&n<=68));
  assert(loseAckAfterOrdinal===null||loseReceiptAckAfterOrdinal===null);
  const dbs=Object.fromEntries(['app','control','authority'].map(name=>[name,new DatabaseSync(':memory:')]));
  let current=null,requests=0,protocolMessagesAttempted=0,nativeCalls=0,observedOrdinal=0,confirmed=0,attempted=0,previousDigest='',revision=START_REV,maxNativeSteps=0,maxNativeRequestBytes=0;
  const groups=[],receipts=[],protocolReceipts=[],protocol=protocolCtx?.protocol||null,native=Object.fromEntries(Object.entries(dbs).map(([k,db])=>[k,atomic.d1(localBinding(db))]));
  try{
    for(const [name,ddl] of [['app',appSchema],['control',protocol?protocolControlDDL:controlDDL],['authority',authorityDDL]])for(const x of ddl)dbs[name].prepare(x.sql).run(...x.params);
    const app=dbs.app,control=dbs.control,authority=dbs.authority;
    app.prepare('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)').run(NS,'Cloudflare D1');
    app.prepare('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?)').run(NS,GEN);
    app.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=CAST(? AS INTEGER),digest=? WHERE id=1').run(PRIOR,START_REV,emptyCheckpoint.digest);
    control.prepare('INSERT INTO local_group_identity VALUES(1,?,?,?)').run('local-group-ledger',NS,GEN);
    if(protocol)control.prepare("INSERT INTO local_protocol_state VALUES(1,?,?,?,0,?,'','','ready',0,0,0)").run(
      protocol.attemptId,scopePin,protocolCtx.definition.protocolPlanDigest,protocol.genesis);
    authority.prepare('INSERT INTO local_authority_identity VALUES(1,?,?,?)').run('local-group-authority',NS,GEN);
    const pending=JSON.stringify(state('pending')),active=JSON.stringify(state('active'));
    // Existing v3 exact authority/retirement decoder, not an invented permissive witness.
    validateAuthorityRecord(pending,NS);validateAuthorityRecord(active,NS);
    authority.prepare('INSERT INTO local_authority_record VALUES(1,?)').run(pending);
    const run=(name)=>async batch=>{
      assert(current&&performance.now()-current.started<10000,'Local group deadline');
      assert(Array.isArray(batch)&&batch.length>=1&&batch.length<=99,'Native steps limit');
      assert(current.calls+1<=current.reserve&&current.calls+1<=MAX_NATIVE,'Native batch reserve exceeded');
      if(current.step)assert(current.calls+1-current.step.start<=current.step.reserve,'Fixed operation callback reserve exceeded; do not borrow or retry');
      if(protocol)assert(current.stamp+Math.max(0,performance.now()-current.started)<protocol.endAt-15000,'Fixed local protocol deadline');
      const bound=[op("SELECT CASE WHEN ("+(protocol&&name==='control'?protocolControlShape:shapes[name])+") AND "+identities[name]+" THEN 1 ELSE json_extract('isolated scope mismatch','$') END AS valid",[NS,GEN]),...batch];
      maxNativeSteps=Math.max(maxNativeSteps,bound.length);maxNativeRequestBytes=Math.max(maxNativeRequestBytes,size(bound));
      current.calls++;nativeCalls++;
      const rows=await native[name](bound);
      assert(atomic.batchResults(rows,bound.length));eq(rows[0],[{valid:1}]);
      assert(rows.slice(1).reduce((n,x)=>n+x.length,0)<=2048&&size(rows)<=1048576&&performance.now()-current.started<10000,'Native result limit');
      return rows.slice(1);
    };
    const runs=Object.fromEntries(['app','control','authority'].map(k=>[k,run(k)]));
    const readAuthority=async()=>{const [rows]=await runs.authority([op('SELECT raw FROM local_authority_record WHERE id=1')]);
      assert.equal(rows.length,1);return validateAuthorityRecord(rows[0].raw,NS);};
    const adapter=sqliteV3Fixture({namespace:NS,provider:'Cloudflare D1',fixtureGeneration:GEN,runAtomic:runs.app,readAuthority,
      captureLimits:{pageSize:64,maxPages:16,maxRows:1024,maxBytes:1048576,maxMs:5000}});
    const nonceInsert=(nonce,stamp)=>op('INSERT INTO local_group_requests(nonce,accepted) SELECT ?,? WHERE (SELECT count(*) FROM local_group_requests)<64 AND (SELECT count(*) FROM local_group_requests WHERE accepted>=?)<8 RETURNING nonce',[nonce,stamp,stamp-60000]);
    const mustChange=op("SELECT CASE WHEN changes()=1 THEN 1 ELSE json_extract('local protocol CAS mismatch','$') END AS valid");
    const protocolState=()=>control.prepare('SELECT ordinal,predecessor,status,requests,reserved_units FROM local_protocol_state WHERE id=1').get();
    const nonceCount=()=>control.prepare('SELECT count(*) AS n FROM local_group_requests').get().n;
    async function admitProtocol(request){
      const b=request.body,stamp=request.stamp;
      const rows=await runs.control([
        nonceInsert(request.nonce,stamp),
        op("UPDATE local_protocol_state SET ordinal=?,phase_id=?,nonce=?,status='pending',accepted=?,requests=requests+1,reserved_units=reserved_units+32 WHERE id=1 AND changes()=1 AND status='ready' AND attempt_id=? AND scope_pin=? AND plan_digest=? AND ordinal=? AND predecessor=? AND (accepted=0 OR accepted<=?) AND requests<32 AND reserved_units<=992 RETURNING ordinal,status,nonce,requests,reserved_units",
          [b.ordinal,b.phaseId,request.nonce,stamp,protocol.attemptId,scopePin,protocolCtx.definition.protocolPlanDigest,b.ordinal-1,b.predecessorDigest,stamp-9000]),
        mustChange
      ]);
      eq(rows[0],[{nonce:request.nonce}]);eq(rows[1],[{ordinal:b.ordinal,status:'pending',nonce:request.nonce,requests:b.ordinal,reserved_units:b.ordinal*32}]);eq(rows[2],[{valid:1}]);
    }
    const responseDigest=(id,response)=>digest({kind:'local-fixed-suite-result',id,response});
    function completionOps(receipt,requiresStepReceipt){
      const request=current.request,b=request.body;
      return [
        op("UPDATE local_protocol_state SET status='ready',predecessor=?,phase_id='',nonce='' WHERE id=1 AND status='pending' AND attempt_id=? AND scope_pin=? AND plan_digest=? AND ordinal=? AND predecessor=? AND phase_id=? AND nonce=?"+(requiresStepReceipt?' AND changes()=1':'')+
          ' RETURNING ordinal,status,predecessor',[receipt.receiptDigest,protocol.attemptId,scopePin,protocolCtx.definition.protocolPlanDigest,b.ordinal,b.predecessorDigest,b.phaseId,request.nonce]),
        mustChange
      ];
    }
    function confirmCompletion(rows,receipt){
      eq(rows[0],[{ordinal:receipt.ordinal,status:'ready',predecessor:receipt.receiptDigest}]);eq(rows[1],[{valid:1}]);
      current.groupReceipt=receipt;
    }
    const groupRun=async(id,reserve,bodyBytes,fn)=>{
      assert(current===null&&Number.isSafeInteger(reserve)&&reserve<=MAX_NATIVE&&reserve>=OVERHEAD&&bodyBytes<=CURRENT.requestBodyBytes);
      assert(requests<CURRENT.workerNonceRequests);
      const stamp=BASE_AT+requests*CURRENT.minRequestSpacingMs;
      const fault=protocol&&protocolCtx.faultPhase===requests+1?protocolCtx.faultKind:null;
      current={id,stamp,started:performance.now(),calls:0,reserve,step:null,groupReceipt:null};
      if(protocol){
        const envelope=protocol.makeRequest(id,stamp,fault);protocolMessagesAttempted++;
        current.protocolRequestBytes=size(envelope);
        try{current.request=protocol.verifyRequest(envelope,id,stamp);}
        catch(e){
          if(!fault||!['tamper_mac','wrong_phase_signed','wrong_predecessor_signed','wrong_scope_signed','extra_operation_signed','expired_signed'].includes(fault))throw e;
          assert.equal(current.calls,0);throw protocolStopped;
        }
        // A fixed phase must match the immutable manifest's per-request cap;
        // no request-selected operation, argument or budget can reach SQL.
        assert.equal(current.request.phase.nativeLimit,reserve);
        const request=current.request;
        if(fault==='competing_claim'){
          // Independent valid signed claim for the same immutable phase. The
          // real control transaction wins once; the next claim must rollback
          // its fresh nonce without any application-native call.
          const contender=protocol.verifyRequest(protocol.makeRequest(id,stamp),id,stamp);
          protocolMessagesAttempted++;assert.notEqual(contender.nonce,request.nonce);
          await admitProtocol(contender);
          const prior=protocolState(),n=nonceCount();requests++;
          await assert.rejects(admitProtocol(request));eq(protocolState(),prior);assert.equal(nonceCount(),n);throw protocolStopped;
        }
        const prior=fault==='replay_nonce'?protocolState():null,n=fault==='replay_nonce'?nonceCount():null;
        requests++;
        try{await admitProtocol(request);}
        catch(e){if(fault!=='replay_nonce')throw e;eq(protocolState(),prior);assert.equal(nonceCount(),n);throw protocolStopped;}
        protocol.confirmClaim(request);
      }else{
        requests++;
        const [admit]=await runs.control([nonceInsert(id,stamp)]);eq(admit,[{nonce:id}]);
      }
      await runs.app([op('SELECT 1 AS ok')]);await runs.authority([op('SELECT 1 AS ok')]);
      const response=await fn();
      const responseBytes=size({kind:'local-fixed-suite-result',id,response});
      assert(responseBytes<=262144&&performance.now()-current.started<10000,'Group response/deadline limit');
      if(protocol){
        const request=current.request,resultDigest=responseDigest(id,response);
        if(request.phase.kind==='control'){
          const receipt=protocol.completion(request,resultDigest);
          confirmCompletion(await runs.control(completionOps(receipt,false)),receipt);
        }
        // Named-group completion was folded into the last step's native
        // control receipt transaction; it cannot consume an extra batch
        // beyond the fixed per-group/native operation reserve.
        assert(current.groupReceipt&&current.groupReceipt.resultDigest===resultDigest);
        const signed=protocol.response(request,current.groupReceipt,fault);
        current.protocolResponseBytes=size(signed);
        // A completed local control receipt is not permission to replay a
        // lost group response or continue with an unknown predecessor.
        if(fault==='lost_response')throw protocolStopped;
        let checked;try{checked=protocol.acceptResponse(signed,request,resultDigest);}
        catch(e){if(fault!=='tamper_response')throw e;throw protocolStopped;}
        protocolReceipts.push({ordinal:checked.ordinal,phaseId:checked.phaseId,receiptDigest:checked.receiptDigest,predecessorDigest:checked.predecessorDigest,resultDigest:checked.resultDigest});
      }
      groups.push(Object.freeze({id,bodyBytes,actualNativeBatches:current.calls,reservedNativeBatches:reserve,responseBytes,
        ...(protocol?{protocolRequestBytes:current.protocolRequestBytes,protocolResponseBytes:current.protocolResponseBytes}:{})}));
      current=null;return response;
    };
    const controlRun=(name,fn)=>groupRun(digest([scopePin,name]),MAX_NATIVE,size({version:1,op:name,claim}),fn);
    const initial=await controlRun('inspect',()=>adapter.inspect());assert.equal(initial.phase,'standby');assert.equal(initial.revision,START_REV);
    assert(await controlRun('verifySeal',()=>adapter.verifySeal(PRIOR,emptyCheckpoint)));
    assert(await controlRun('activate',()=>adapter.activate(claim)));
    // The synthetic authority is changed only by this separate local operator CAS.
    const activatedAuthority=authority.prepare('UPDATE local_authority_record SET raw=? WHERE id=1 AND raw=?').run(active,pending);
    assert.equal(activatedAuthority.changes,1);
    assert(await controlRun('verifyActiveSchema',()=>adapter.verifyActiveSchema(claim)));
    for(const group of plan.groups){
      await groupRun(group.id,group.reserved,size(groupEnvelope(group,planDigest)),async()=>{
        const replies=[];
        for(const pinned of group.steps){
          assert.equal(pinned.ordinal,observedOrdinal+1);
          const step=steps[pinned.ordinal-1];assert.equal(step.name,pinned.name);
          assert.equal(pinned.operationId,pinnedSteps[pinned.ordinal-1].operationId);
          assert(current.reserve-current.calls>=step.units,'Cannot borrow a later slot reserve');
          current.step={start:current.calls,reserve:step.units};attempted++;
          const answer=await adapter.invoke(claim,step.name,step.args);
          step.check(answer);observedOrdinal=step.ordinal;
          // Ambiguity after native commit is never recovered/retried inside
          // a group. No local observation receipt can manufacture an app ACK.
          if(loseAckAfterOrdinal===step.ordinal)throw interrupted;
          const guard=await adapter.inspect();
          const expectedRevision=String(BigInt(revision)+(step.mode==='write'?1n:0n));
          assert.equal(guard.epoch,EPOCH);assert.equal(guard.phase,'active');assert.equal(guard.revision,expectedRevision);
          eq(guard.receipt,receiptExpected);revision=expectedRevision;
          const answerEnvelope=answer===undefined?{kind:'undefined'}:{kind:'value',value:answer};
          const record={ordinal:step.ordinal,operationId:pinned.operationId,groupId:group.id,resultDigest:digest(answerEnvelope),epoch:EPOCH,revision,previousDigest};
          const receiptDigest=digest(record);
          // Separate post-invocation local control receipt. Its native commit
          // is NOT atomic with the application write; lost ACK leaves pending.
          // It serves only ordered synthetic accounting, never durable production ack.
          const reply={ordinal:step.ordinal,result:answerEnvelope,receiptDigest};
          // A protocol step receipt confirms the exact pending group and
          // nonce in the SAME native control transaction. This still does
          // not make the earlier application transaction atomic with it.
          const pendingPredicate=protocol?" AND EXISTS(SELECT 1 FROM local_protocol_state WHERE id=1 AND attempt_id=? AND scope_pin=? AND plan_digest=? AND ordinal=? AND phase_id=? AND nonce=? AND status='pending')":'';
          const pendingParams=protocol?[protocol.attemptId,scopePin,protocolCtx.definition.protocolPlanDigest,current.request.body.ordinal,group.id,current.request.nonce]:[];
          const batch=[op("INSERT INTO local_group_receipts SELECT ?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM local_group_receipts)=? AND COALESCE((SELECT receipt_digest FROM local_group_receipts ORDER BY ordinal DESC LIMIT 1),'')=?"+pendingPredicate+" RETURNING ordinal,receipt_digest",
            [step.ordinal,pinned.operationId,group.id,record.resultDigest,EPOCH,revision,previousDigest,receiptDigest,step.ordinal-1,previousDigest,...pendingParams])];
          const lastInGroup=protocol&&pinned.ordinal===group.steps.at(-1).ordinal;
          const completion=lastInGroup?protocol.completion(current.request,responseDigest(group.id,[...replies,reply])):null;
          if(completion)batch.push(...completionOps(completion,true));
          const returned=await runs.control(batch),r=returned[0];
          if(loseReceiptAckAfterOrdinal===step.ordinal)throw interrupted;
          eq(r,[{ordinal:step.ordinal,receipt_digest:receiptDigest}]);
          if(completion)confirmCompletion(returned.slice(1),completion);
          previousDigest=receiptDigest;confirmed++;
          receipts.push(Object.freeze({...record,receiptDigest,actualNativeBatches:current.calls-current.step.start}));current.step=null;
          replies.push(reply);
        }
        return replies;
      });
    }
    assert(await controlRun('freeze',()=>adapter.freeze(claim)));
    const final=await controlRun('inspect-final',()=>adapter.inspect());
    assert.equal(final.phase,'frozen');assert.equal(final.epoch,EPOCH);assert.equal(final.revision,revision);assert.match(final.digest,/^[a-f0-9]{64}$/);eq(final.receipt,receiptExpected);
    assert.equal(app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
    // Fixed independent local readback after freeze; not hidden provider cost.
    // Every app table must exist, with exact synthetic mutations/deletions.
    const expectedCounts={ytmr_ai_shares_v1:1,ytmr_calendar_v1:0,ytmr_companion_backup_v1:0,ytmr_connections_v1:1,ytmr_device_activity_v1:1,
      ytmr_devices_v1:1,ytmr_listening_sessions_v1:0,ytmr_listening_settings_v1:1,ytmr_migrations_v1:1,ytmr_ops_events_v1:1,
      ytmr_ops_latency_v1:1,ytmr_ops_metrics_v1:1,ytmr_ops_prefs_v1:2,ytmr_phone_layout_v1:2,ytmr_private_config_v1:1,
      ytmr_push_v1:0,ytmr_relay_sessions_v1:1,ytmr_usage_v1:1};
    assert.deepEqual(Object.keys(expectedCounts).sort(),Object.keys(schemas).sort());
    for(const [name,count] of Object.entries(expectedCounts))assert.equal(app.prepare('SELECT count(*) AS n FROM '+name).get().n,count,name);
    eq(json(app.prepare('SELECT data FROM ytmr_devices_v1 WHERE id=?').get(device.id).data),changed);
    eq(app.prepare('SELECT id,slot,secret_hash,config,history FROM ytmr_ai_shares_v1').get(),{id:sid,slot:null,secret_hash:null,config:'{}',history:'[]'});
    assert.equal(app.prepare('SELECT id FROM ytmr_device_activity_v1').get().id,'activity-new');
    assert.equal(app.prepare('SELECT id FROM ytmr_connections_v1').get().id,'conn-new');
    assert.equal(app.prepare('SELECT id FROM ytmr_ops_events_v1').get().id,'ops-new');
    assert.equal(app.prepare('SELECT id FROM ytmr_ops_latency_v1').get().id,'point-new');
    assert.equal(app.prepare('SELECT CAST(calls AS TEXT) AS calls FROM ytmr_usage_v1').get().calls,wide);
    assert.equal(app.prepare('SELECT CAST(calls AS TEXT) AS calls FROM ytmr_ops_metrics_v1').get().calls,wide);
    assert.equal(app.prepare('SELECT CAST(updated AS TEXT) AS updated FROM ytmr_phone_layout_v1 WHERE room=?').get(room).updated,wide);
    assert.equal(confirmed,68);assert.equal(attempted,68);assert.equal(control.prepare('SELECT count(*) AS n FROM local_group_receipts').get().n,68);
    assert.equal(requests,geometry.baselineRequests);assert.equal(control.prepare('SELECT count(*) AS n FROM local_group_requests').get().n,requests);
    if(protocol){
      const saved=protocolState(),client=protocol.state();
      eq(saved,{ordinal:requests,predecessor:client.predecessorDigest,status:'ready',requests,reserved_units:requests*32});
      assert.equal(client.acceptedResponses,requests);assert.equal(client.pending,false);assert.equal(protocolReceipts.length,requests);assert.equal(protocolMessagesAttempted,requests);
    }
    return deepFreeze({status:protocol?'local_fixed_authenticated_group_protocol_verified':'local_fixed_native_operation_suite_verified',scopePin,planDigest,namedOperations:confirmed,groups,receipts,
      nativeBatches:nativeCalls,maxNativeSteps,maxNativeRequestBytes,finalRevision:revision,freezeDigest:final.digest,independentLocalTableCounts:expectedCounts,
      ...(protocol?{protocolReceipts,protocolPlanDigest:protocolCtx.definition.protocolPlanDigest,clientAcceptedPhases:protocol.state().acceptedResponses,
        nativeReservedUnits:requests*32,protocolMessagesAttempted,localProtocolOnly:true,executionAuthorized:false}:{}),
      actualProviderQuotaVerified:false,hostedQualificationComplete:false,productionEligible:false,applicationAck:false,replayAllowed:false,geometry});
  }catch(e){
    if(e!==interrupted&&e!==protocolStopped)throw e;
    if(protocol){
      const saved=dbs.control.prepare('SELECT ordinal,predecessor,status,requests,reserved_units FROM local_protocol_state WHERE id=1').get(),client=protocol.state();
      return deepFreeze({status:'local_fixed_group_protocol_unconfirmed',scopePin,planDigest,protocolPlanDigest:protocolCtx.definition.protocolPlanDigest,
        attemptedOperations:attempted,confirmedOperationReceipts:confirmed,requestAttempts:requests,protocolMessagesAttempted,
        locallyCommittedAdmissions:saved.requests,locallyCommittedCompletions:saved.status==='ready'?saved.ordinal:saved.ordinal-1,
        pendingLocalPhase:saved.status==='pending',clientAcceptedPhases:client.acceptedResponses,
        persistedLocalReceiptRows:dbs.control.prepare('SELECT count(*) AS n FROM local_group_receipts').get().n,
        nativeBatches:nativeCalls,hostedQualificationComplete:false,productionEligible:false,applicationAck:false,replayAllowed:false,executionAuthorized:false});
    }
    // No retry or resume method exists, even after a definite local commit.
    return deepFreeze({status:'local_fixture_outcome_unconfirmed',scopePin,planDigest,attemptedOperations:attempted,confirmedOperationReceipts:confirmed,
      persistedLocalReceiptRows:dbs.control.prepare('SELECT count(*) AS n FROM local_group_receipts').get().n,
      requests,nativeBatches:nativeCalls,hostedQualificationComplete:false,productionEligible:false,applicationAck:false,replayAllowed:false});
  }finally{Object.values(dbs).forEach(db=>db.close());}
}
