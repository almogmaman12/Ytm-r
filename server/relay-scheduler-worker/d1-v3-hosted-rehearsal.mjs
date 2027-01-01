// Explicit isolated hosted-rehearsal driver. No management API, credentials,
// deployment, default network transport, generic SQL interface or live routes.
// A trusted operator must provision the exact disposable scope independently
// and attest its metadata; the driver cannot certify production eligibility.
import {createHash,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {buildD1V3QualificationArtifacts} from './d1-v3-fixture-artifacts.mjs';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from '../cloud-sqlite-v3-fixture.mjs';
import {createD1V3FixtureClient} from '../cloud-d1-v3-fixture-client.mjs';
import {d1V3FixturePath} from '../cloud-d1-v3-fixture-worker.mjs';
import namedDispatch from '../cloud-named-dispatch.js';
import portable from '../cloud-portable.js';
const sha=x=>createHash('sha256').update(x).digest('hex'),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const subdomain=x=>typeof x==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const err=()=>Error('Isolated hosted rehearsal scope or outcome unconfirmed');
const ensure=x=>{if(x!==true)throw err();};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const op=(sql,params=[])=>({sql,params});
const PRIOR='9007199254740993',EPOCH='9007199254740994',GUARD='ytmr_portable_writer_guard_v1';
const ROLE_KEYS=['app','control','authority'];
const limits=freeze({databases:3,workers:1,workerRequests:32,nativeBatches:1024,minRequestSpacingMs:9000,maxWindowMs:30*60000});
// Offline coverage accounting for the existing one-operation-per-request
// fixture protocol. This is a lower bound, not a proposed increase to the
// approved caps or a capability attestation. The six control calls are
// inspect, verifySeal, activate, verifyActiveSchema, freeze and inspect.
const requiredNamed=Object.freeze([...namedDispatch.methods].sort());
const controlRequests=6,reservedNativeBatchesPerRequest=32,workflowTimeoutMs=5*60000;
export function assessD1HostedNamedCoverage(sampledMethods,workerRequests){
  ensure(requiredNamed.length===68&&new Set(requiredNamed).size===68&&Array.isArray(sampledMethods)&&sampledMethods.length<=requiredNamed.length&&
    Object.keys(sampledMethods).length===sampledMethods.length&&Array.from({length:sampledMethods.length},(_,i)=>Object.hasOwn(sampledMethods,i)&&requiredNamed.includes(sampledMethods[i])).every(Boolean)&&
    new Set(sampledMethods).size===sampledMethods.length&&Number.isSafeInteger(workerRequests)&&workerRequests>=sampledMethods.length+controlRequests&&
    workerRequests<=limits.workerRequests&&workerRequests*reservedNativeBatchesPerRequest<=limits.nativeBatches);
  const sampled=[...sampledMethods].sort(),seen=new Set(sampled),missing=requiredNamed.filter(name=>!seen.has(name));
  const minimumRequests=requiredNamed.length+controlRequests,minimumNativeBatchReserve=minimumRequests*reservedNativeBatchesPerRequest,
    minimumSpacingMs=(minimumRequests-1)*limits.minRequestSpacingMs;
  return freeze({kind:'bounded_named_operation_samples',requiredNamedOperations:requiredNamed.length,sampledNamedOperations:sampled.length,
    sampledMethods:sampled,missingMethods:missing,completeNamedCoverage:false,productionEligible:false,
    // Actual calls are supplied by the completed runner; standalone use
    // merely validates shape and budget, never proves these calls happened.
    workerRequests,reservedNativeBatchUnits:workerRequests*reservedNativeBatchesPerRequest,
    currentApprovedLimits:{workerRequests:limits.workerRequests,nativeBatches:limits.nativeBatches,workflowTimeoutMs,minRequestSpacingMs:limits.minRequestSpacingMs},
    futureLowerBoundNotAuthorized:{workerRequests:minimumRequests,nativeBatchUnits:minimumNativeBatchReserve,interRequestSpacingMs:minimumSpacingMs,
      excludesAdditionalFaultTests:true,excludesSetupAndNetworkTime:true,fitsCurrentRequestCap:minimumRequests<=limits.workerRequests,
      fitsCurrentNativeReserve:minimumNativeBatchReserve<=limits.nativeBatches,fitsSingleWorkflowSpacing:minimumSpacingMs<=workflowTimeoutMs}});
}

export async function prepareD1HostedRehearsal({namespace=randomBytes(32).toString('hex'),generation=randomBytes(32).toString('hex'),oneLineDDL=false}={}){
  ensure(hex(namespace)&&hex(generation)&&namespace!==generation&&typeof oneLineDDL==='boolean');
  const artifacts=await buildD1V3QualificationArtifacts();
  const prefix='ytmr-v3-test-'+generation.slice(0,20),worker=prefix+'-worker';
  const names=Object.fromEntries(ROLE_KEYS.map(role=>[role,prefix+'-'+role]));
  const app=oneLineDDL?sqliteV3FixtureSchema('d1',{generationBound:true,oneLineDDL:true}):JSON.parse(artifacts.files['app-schema.json'].content),appSchemaDigest=oneLineDDL?sha(JSON.stringify(app)):artifacts.files['app-schema.json'].digest,control=JSON.parse(artifacts.files['control-schema.json'].content).map(sql=>op(sql)),authority=JSON.parse(artifacts.files['authority-schema.json'].content).map(sql=>op(sql));
  app.push(op('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)',[namespace,'Cloudflare D1']),op('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?)',[namespace,generation]),op('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10',[PRIOR]));
  control.push(op('INSERT INTO v3_fixture_control_identity VALUES(1,?,?,?)',['ytmr-d1-v3-control-fixture',namespace,generation]));
  authority.push(op('INSERT INTO v3_fixture_authority_identity VALUES(1,?,?,?)',['ytmr-d1-v3-authority-fixture',namespace,generation]));
  // Compute the empty synthetic checkpoint locally from the same exact DDL.
  const db=new DatabaseSync(':memory:');let checkpoint;
  try{
    for(const x of app)db.prepare(x.sql).run(...x.params);
    const native=sqliteV3Fixture({namespace,provider:'Cloudflare D1',fixtureGeneration:generation,oneLineDDL,readAuthority:async()=>null,runAtomic:async rows=>rows.map(x=>db.prepare(x.sql).all(...x.params))});
    checkpoint=(await native.captureFixtureCheckpoint()).p;
  }finally{db.close();}
  app.push(op('UPDATE '+GUARD+' SET digest=?',[checkpoint.digest]));
  const migrationId=sha('synthetic-migration:'+generation),transferId=sha('synthetic-transfer:'+generation);
  const legacyEpoch=String(BigInt(PRIOR)-1n),legacy={migrationId,witnessDigest:sha('legacy:'+generation),migrationWitnessDigest:sha('migration:'+generation),retiredWitnessDigest:sha('retired:'+generation),source:'Supabase',epoch:legacyEpoch,checkpoint};
  const retirement={namespace,migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch,retiredEpoch:PRIOR,checkpoint,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:PRIOR,phase:'retired_v2:'+migrationId,checkpointDigest:checkpoint.digest,proofDigest:sha(n+generation)}]))};
  const state=phase=>JSON.stringify({version:3,namespace,index:'1',phase,epoch:EPOCH,owner:'Cloudflare D1',legacy,retirement,checkpoint,transfer:{id:transferId,from:null,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint}});
  authority.push(op('INSERT INTO v3_fixture_authority_record VALUES(1,?)',[state('pending')]));
  const claim={namespace,migrationId,epoch:EPOCH,transferId,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint};
  const setup={app,control,authority};
  const activation=op('UPDATE v3_fixture_authority_record SET raw=? WHERE id=1 AND raw=?',[state('active'),state('pending')]);
  const descriptor={version:1,kind:'isolated-d1-v3-hosted-rehearsal-plan',productionEligible:false,namespace,generation,worker,names,limits,
    bundleDigest:artifacts.files['raw-fixture-worker.mjs'].digest,schemaDigests:Object.fromEntries(ROLE_KEYS.map(role=>[role,role==='app'?appSchemaDigest:artifacts.files[role+'-schema.json'].digest])),
    setupDigest:sha(JSON.stringify(setup)),activationDigest:sha(JSON.stringify(activation)),checkpoint};
  return freeze({descriptor,planDigest:sha(JSON.stringify(descriptor)),setup,activation,claim,script:artifacts.files['raw-fixture-worker.mjs'].content});
}
// The caller's independently approved operator adapter supplies metadata from
// the same account and exact deployment. No resource is created or destroyed
// by this module. IDs are checked against pre-existing inventory and the
// explicit allowlist. A lost/ambiguous outcome is NEVER retried.
// Trusted operator quota receipts must reflect provider-observed row/storage
// headroom, not generic Worker request counts. Setup is already consumed by
// the time the hosted driver runs; its actual bounded consumption is pinned.
const natural=n=>Number.isSafeInteger(n)&&n>=0;
function quotaReceipt(r,{phase,p,approval,now,completed=false}){
  if(!r||r.phase!==phase||r.planDigest!==p.planDigest||r.operationDigest!==(phase==='setup'?p.descriptor.setupDigest:p.descriptor.activationDigest)||
    r.accountDigest!==approval.accountDigest||r.actualProviderMetrics!==true||!equal(r.databaseIds,phase==='setup'?approval.databaseIds:[approval.databaseIds[2]])||
    !natural(r.observedAt)||r.observedAt>now||!natural(r.reservedRowsRead)||r.reservedRowsRead<1||!natural(r.reservedRowsWritten)||r.reservedRowsWritten<1||!natural(r.reservedStorageBytes)||r.reservedStorageBytes<1)return false;
  if(completed)return natural(r.completedAt)&&r.completedAt<=r.observedAt&&['RowsRead','RowsWritten','StorageBytes'].every(k=>natural(r['used'+k])&&r['used'+k]<=r['reserved'+k]);
  return now-r.observedAt<=60000&&natural(r.expiresAt)&&r.expiresAt>now&&r.expiresAt<=approval.expiresAt;
}
function scopeMatches(s,p,approval,now){
  if(!s||!approval||approval.planDigest!==p.planDigest||approval.authorized!==true||approval.freeOnly!==true||approval.isolatedOnly!==true||
    !Number.isSafeInteger(approval.expiresAt)||approval.expiresAt<=now||!Array.isArray(approval.excludedDatabaseIds)||!approval.excludedDatabaseIds.every(uuid)||
    !hex(approval.accountDigest)||s.accountDigest!==approval.accountDigest||s.accountSubdomain!==approval.accountSubdomain||s.url!==approval.url||s.deploymentDigest!==approval.deploymentDigest||s.workerName!==p.descriptor.worker||s.bundleDigest!==p.descriptor.bundleDigest||s.setupDigest!==p.descriptor.setupDigest||
    s.isolated!==true||s.freePlanVerified!==true||s.scopeAuthorized!==true||s.quotaReserveVerified!==true||s.noUnrelatedBindings!==true||s.noProductionRoutes!==true||
    !Number.isSafeInteger(s.observedAt)||s.observedAt>now||now-s.observedAt>60000||!Number.isSafeInteger(s.startAt)||!Number.isSafeInteger(s.endAt)||s.startAt>now||s.endAt<=now||s.endAt-s.startAt>limits.maxWindowMs||s.endAt>approval.expiresAt)return false;
  const ids=ROLE_KEYS.map(role=>s.databases?.[role]?.id);
  if(!ids.every(uuid)||new Set(ids).size!==3||ids.some(id=>approval.excludedDatabaseIds.includes(id))||!equal(ids,approval.databaseIds)||ROLE_KEYS.some(role=>s.databases[role].name!==p.descriptor.names[role]))return false;
  return subdomain(approval.accountSubdomain)&&s.url==='https://'+p.descriptor.worker+'.'+approval.accountSubdomain+'.workers.dev'+d1V3FixturePath&&
    quotaReceipt(s.setupQuota,{phase:'setup',p,approval,now,completed:true})&&sha(JSON.stringify(s.setupQuota))===approval.setupQuotaDigest;
}
const sampleScope='6'.repeat(64),sampleTime='1700000000000',device=freeze({id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2});
const layout=freeze({landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))});
export async function runD1HostedRehearsal({plan,approval,key,readScope,activateSyntheticAuthority,fetchImpl,reserve,reserveActivation,sleep,now=Date.now,phase='full',pendingReceipt=null,claimPhase=null}={}){
  ensure(plan?.descriptor&&hex(key)&&['full','prepare','complete'].includes(phase)&&[readScope,fetchImpl,reserve,sleep,now].every(f=>typeof f==='function')&&(phase!=='full'||typeof activateSyntheticAuthority==='function')&&(phase==='complete'||typeof reserveActivation==='function')&&(phase==='full'||typeof claimPhase==='function'));
  // Rebuild fixed artifacts before any external operation; a manifest alone
  // cannot authorize substituted SQL or a different worker implementation.
  approval=freeze(structuredClone(approval));
  plan=freeze(structuredClone(plan));
  const rebuilt=await prepareD1HostedRehearsal({namespace:plan.descriptor.namespace,generation:plan.descriptor.generation});
  ensure(equal(plan,rebuilt));const p=rebuilt;
  // Refuse even the injected metadata reader until explicit scoped, fresh
  // authorization is present. It must list exact pre-existing and new IDs.
  ensure(approval?.authorized===true&&approval.freeOnly===true&&approval.isolatedOnly===true&&approval.planDigest===p.planDigest&&hex(approval.accountDigest)&&hex(approval.deploymentDigest)&&hex(approval.setupQuotaDigest)&&subdomain(approval.accountSubdomain)&&approval.url==='https://'+p.descriptor.worker+'.'+approval.accountSubdomain+'.workers.dev'+d1V3FixturePath&&
    Number.isSafeInteger(approval.expiresAt)&&approval.expiresAt>now()&&Array.isArray(approval.excludedDatabaseIds)&&approval.excludedDatabaseIds.length<=4096&&approval.excludedDatabaseIds.every(uuid)&&
    Array.isArray(approval.databaseIds)&&approval.databaseIds.length===3&&approval.databaseIds.every(uuid)&&new Set(approval.databaseIds).size===3&&approval.databaseIds.every(id=>!approval.excludedDatabaseIds.includes(id))&&new Set([key,p.descriptor.namespace,p.descriptor.generation]).size===3);
  let scope=freeze(structuredClone(await readScope()));ensure(scopeMatches(scope,p,approval,now()));
  const firstScope=scope;let calls=0,last=null;
  const scopePin=sha(JSON.stringify({accountDigest:scope.accountDigest,databases:scope.databases,url:scope.url,deploymentDigest:scope.deploymentDigest,startAt:scope.startAt,endAt:scope.endAt}));
  if(phase==='complete'){
    pendingReceipt=freeze(structuredClone(pendingReceipt));
    ensure(pendingReceipt?.status==='awaiting_synthetic_authority'&&pendingReceipt.productionEligible===false&&pendingReceipt.planDigest===p.planDigest&&pendingReceipt.scopePin===scopePin&&pendingReceipt.activationDigest===p.descriptor.activationDigest&&pendingReceipt.workerRequests===3&&approval.pendingReceiptDigest===sha(JSON.stringify(pendingReceipt))&&approval.syntheticAuthorityReadbackVerified===true&&hex(approval.syntheticAuthorityReadbackDigest)&&Number.isSafeInteger(pendingReceipt.preparedAt)&&pendingReceipt.preparedAt+limits.minRequestSpacingMs<=now()&&pendingReceipt.preparedAt>=firstScope.startAt);
    const done=approval.activationCompletedQuota,prior=pendingReceipt.activationQuota;
    ensure(quotaReceipt(done,{phase:'activation',p,approval,now:now(),completed:true})&&prior?.phase==='activation'&&prior.planDigest===p.planDigest&&prior.operationDigest===p.descriptor.activationDigest&&prior.accountDigest===approval.accountDigest&&equal(prior.databaseIds,done.databaseIds)&&Number.isSafeInteger(prior.expiresAt)&&done.completedAt>=pendingReceipt.preparedAt&&done.completedAt<=prior.expiresAt&&['reservedRowsRead','reservedRowsWritten','reservedStorageBytes'].every(k=>prior[k]===done[k]));
  }
  if(phase!=='full')ensure(await claimPhase(freeze({phase,planDigest:p.planDigest,scopePin}))===true);

  const checkedScope=async()=>{scope=freeze(structuredClone(await readScope()));ensure(scopeMatches(scope,p,approval,now())&&equal(scope.databases,firstScope.databases)&&scope.url===firstScope.url&&scope.startAt===firstScope.startAt&&scope.endAt===firstScope.endAt);};
  const client=createD1V3FixtureClient({url:scope.url,audience:p.descriptor.worker,namespace:p.descriptor.namespace,generation:p.descriptor.generation,key,now,budget:{reserve:async cost=>{
    const at=now();ensure(calls+(phase==='complete'?pendingReceipt.workerRequests:0)<limits.workerRequests&&at<scope.endAt-15000&&at<approval.expiresAt-15000&&(last===null||at-last>=limits.minRequestSpacingMs));
    ensure(await reserve(cost)===true);calls++;last=at;return true;
  }},fetchImpl});
  const run=async fn=>{if(last!==null){const wait=Math.max(0,last+limits.minRequestSpacingMs-now());if(wait)await sleep(wait);}ensure(now()<scope.endAt-15000);return fn();};
  const namedSamples=[],pendingNamed=[];
  const invoke=async(name,...args)=>{const result=await run(()=>client.invoke(p.claim,name,args));pendingNamed.push(name);return result;};
  const checks=[];
  // Count each pair only after its actual write/readback check has passed.
  // A failed or lost acknowledgement never yields completed coverage.
  const confirmSample=service=>{ensure(pendingNamed.length===2);namedSamples.push(...pendingNamed.splice(0));checks.push(service);};
  if(phase!=='complete'){
  ensure((await run(()=>client.inspect())).phase==='standby');ensure(await run(()=>client.verifySeal(PRIOR,p.claim.checkpoint)));checks.push('exactEmptySchemaAndSeal');
  await checkedScope();
  // Separately reserve the control-plane synthetic authority UPDATE; this
  // request is not a Worker invocation and cannot consume its assumed budget.
  const activationQuota=freeze(structuredClone(await reserveActivation(freeze({phase:'activation',planDigest:p.planDigest,operationDigest:p.descriptor.activationDigest,accountDigest:approval.accountDigest,databaseIds:[firstScope.databases.authority.id]}))));
  ensure(quotaReceipt(activationQuota,{phase:'activation',p,approval,now:now()}));
  // Reserve before the Worker begins even synthetic activation. The
  // authority UPDATE is separately guarded again after the Worker ACK.
  ensure(await run(()=>{ensure(now()<activationQuota.expiresAt);return client.activate(p.claim);}));
  await checkedScope();
  if(phase==='prepare')return freeze({status:'awaiting_synthetic_authority',productionEligible:false,hostedQualificationComplete:false,planDigest:p.planDigest,scopePin,activationDigest:p.descriptor.activationDigest,activationQuota,workerRequests:calls,preparedAt:now(),cleanupRequired:true});
  ensure(now()<activationQuota.expiresAt&&await activateSyntheticAuthority(p.activation,firstScope.databases.authority.id)===true);await checkedScope();
  ensure(await run(()=>client.verifyActiveSchema(p.claim)));
  }else{
    checks.push('exactEmptySchemaAndSeal');
    ensure(await run(()=>client.verifyActiveSchema(p.claim)));
  }
  await invoke('insertDevice',device);ensure(portable.canonicalJson(JSON.stringify(await invoke('lookupDevice',device.id)))===portable.canonicalJson(JSON.stringify(device)));confirmSample('pairedDevices');
  const data={at:Number(sampleTime),items:[{title:'Synthetic'}]};await invoke('saveCalendar',{room_key:sampleScope,at_ms:sampleTime,data:JSON.stringify(data)});ensure(equal(JSON.parse((await invoke('readHostCalendarSnapshots','0'))[0].data),data));confirmSample('calendar');
  await invoke('appendActivity',[{id:'synthetic-activity',room_key:sampleScope,at_ms:sampleTime,data:JSON.stringify({deviceId:'fixture'})}]);ensure(equal(JSON.parse((await invoke('readActivity',sampleScope,'0','fixture'))[0].data),{deviceId:'fixture'}));confirmSample('activity');
  const id='7'.repeat(32),config={source:id,mode:'document',retainRevisions:2,configVersion:'8'.repeat(32)};
  ensure((await invoke('createShare',sampleScope,id,'9'.repeat(64),JSON.stringify(config))).status==='created');ensure((await invoke('readShare',sampleScope,id)).id===id);confirmSample('aiShares');
  await invoke('putCompanionBackup',{room:sampleScope,envelope:'YWJj',updated:sampleTime});ensure((await invoke('getCompanionBackup',sampleScope))[0].envelope==='YWJj');confirmSample('companionBackup');
  await invoke('saveLayout',sampleScope,layout,sampleTime,false);ensure(equal((await invoke('loadLayout',sampleScope)).layout,layout));confirmSample('phoneLayout');
  await invoke('setListeningSettings',sampleScope,JSON.stringify({enabled:true,retentionDays:0}));ensure(equal(JSON.parse(await invoke('getListeningSettings',sampleScope)),{enabled:true,retentionDays:0}));confirmSample('listening');
  await invoke('startRelay','synthetic-boot',sampleTime);ensure((await invoke('readRelaySession','synthetic-boot'))[0].id==='synthetic-boot');confirmSample('system');
  await invoke('setOpsPreferences',sampleScope,JSON.stringify({push:true}));ensure(equal(JSON.parse(await invoke('getOpsPreferences',sampleScope)),{push:true}));confirmSample('ops');
  ensure(await run(()=>client.freeze(p.claim)));const sealed=await run(()=>client.inspect());ensure(sealed.phase==='frozen'&&sealed.epoch===EPOCH&&BigInt(sealed.revision)>10n);checks.push('freezeAndWideEpoch');
  await checkedScope();
  ensure(pendingNamed.length===0);
  const workerRequests=calls+(phase==='complete'?pendingReceipt.workerRequests:0);
  const namedOperationCoverage=assessD1HostedNamedCoverage(namedSamples,workerRequests);
  return freeze({status:'rehearsal_verified',productionEligible:false,hostedQualificationComplete:false,planDigest:p.planDigest,workerRequests,checks,namedOperationCoverage,
    cleanupRequired:true,cleanup:{workerName:p.descriptor.worker,databases:ROLE_KEYS.map(role=>firstScope.databases[role].id)},
    limitations:['syntheticAuthorityOnly','notIndependentJournal','notLostAckOrRestartQualification','operatorMustVerifyCleanupAndActualQuota']});
}

// Read-only inventory comparison for the independently authenticated operator
// readbacks immediately before provisioning and after exact-scope cleanup.
// No DELETE call exists here; unknown creation/deletion ACKs require manual
// identity reconciliation. Compare IDs and names rather than a count alone.
export function compareD1HostedCleanup({plan,approval,before,after}={}){
  const clean=(i)=>{
    if(!i||i.accountDigest!==approval?.accountDigest||i.authenticatedComplete!==true||!Number.isSafeInteger(i.observedAt)||!Array.isArray(i.databases)||!Array.isArray(i.workers)||i.databases.length>4096||i.workers.length>4096)throw err();
    const db=i.databases.map(v=>{ensure(uuid(v.id)&&typeof v.name==='string'&&v.name.length>0&&v.name.length<=128);return [v.id,v.name];});
    const workers=i.workers.map(v=>{ensure(typeof v.name==='string'&&v.name.length>0&&v.name.length<=128&&hex(v.deploymentDigest));return [v.name,v.deploymentDigest];});
    ensure(new Set(db.map(v=>v[0])).size===db.length&&new Set(workers.map(v=>v[0])).size===workers.length);
    return {db:db.sort((a,b)=>a[0].localeCompare(b[0])),workers:workers.sort((a,b)=>a[0].localeCompare(b[0]))};
  };
  ensure(plan?.planDigest===approval?.planDigest&&approval?.authorized===true&&hex(approval.accountDigest)&&Array.isArray(approval.databaseIds)&&approval.databaseIds.length===3&&approval.databaseIds.every(uuid)&&new Set(approval.databaseIds).size===3&&before?.observedAt<=after?.observedAt);
  const a=clean(before),b=clean(after);
  ensure(!a.db.some(([id,name])=>approval.databaseIds.includes(id)||Object.values(plan.descriptor.names).includes(name))&&!a.workers.some(([name])=>name===plan.descriptor.worker));
  ensure(equal(a,b));
  return freeze({comparisonVerified:true,productionEligible:false, databasesRemaining:b.db.length,workersRemaining:b.workers.length});
}
