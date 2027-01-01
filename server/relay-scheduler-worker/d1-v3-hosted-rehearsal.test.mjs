import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {prepareD1HostedRehearsal,runD1HostedRehearsal,compareD1HostedCleanup,assessD1HostedNamedCoverage} from './d1-v3-hosted-rehearsal.mjs';
import {createD1V3FixtureWorker,d1V3FixturePath} from '../cloud-d1-v3-fixture-worker.mjs';
const ns='a'.repeat(64),gen='b'.repeat(64),key='c'.repeat(64),account='d'.repeat(64);
const sampleNames=['insertDevice','lookupDevice','saveCalendar','readHostCalendarSnapshots','appendActivity','readActivity','createShare','readShare',
  'putCompanionBackup','getCompanionBackup','saveLayout','loadLayout','setListeningSettings','getListeningSettings','startRelay','readRelaySession','setOpsPreferences','getOpsPreferences'].sort();
const roles=['app','control','authority'];
const ids=roles.map((_r,i)=>`${String(i+1).repeat(8)}-1111-4111-8111-111111111111`);
const original='99999999-1111-4111-8111-111111111111';
function binding(db,tamperDeviceRead=()=>{}){return {withSession(mode){assert.equal(mode,'first-primary');return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(rows){db.exec('BEGIN IMMEDIATE');try{const out=rows.map(({sql,params})=>({success:true,results:(()=>{const results=db.prepare(sql).all(...params);tamperDeviceRead(sql,results);return results;})()}));db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}};}};}
async function fixture(t,{tamperDeviceRead}={}){
  const plan=await prepareD1HostedRehearsal({namespace:ns,generation:gen});
  let at=1700000000000,fetches=0,reservations=0,activations=0,observations=0;
  const dbs=Object.fromEntries(roles.map(r=>[r,new DatabaseSync(':memory:')]));t.after(()=>Object.values(dbs).forEach(d=>d.close()));
  for(const role of roles)for(const x of plan.setup[role])dbs[role].prepare(x.sql).run(...x.params);
  const worker=createD1V3FixtureWorker(()=>at),startAt=at-1000,endAt=at+600000;
  const setupQuota={phase:'setup',planDigest:plan.planDigest,operationDigest:plan.descriptor.setupDigest,accountDigest:account,databaseIds:ids,actualProviderMetrics:true,observedAt:at,completedAt:at-1000,reservedRowsRead:10000,reservedRowsWritten:1000,reservedStorageBytes:1000000,usedRowsRead:100,usedRowsWritten:20,usedStorageBytes:10000};
  const scope={accountDigest:account,accountSubdomain:'example',deploymentDigest:'e'.repeat(64),setupQuota,workerName:plan.descriptor.worker,bundleDigest:plan.descriptor.bundleDigest,setupDigest:plan.descriptor.setupDigest,isolated:true,freePlanVerified:true,scopeAuthorized:true,quotaReserveVerified:true,noUnrelatedBindings:true,noProductionRoutes:true,startAt,endAt,
    databases:Object.fromEntries(roles.map((r,i)=>[r,{id:ids[i],name:plan.descriptor.names[r]}])),url:'https://'+plan.descriptor.worker+'.example.workers.dev'+d1V3FixturePath};
  const approval={accountSubdomain:scope.accountSubdomain,url:scope.url,deploymentDigest:scope.deploymentDigest,setupQuotaDigest:createHash('sha256').update(JSON.stringify(setupQuota)).digest('hex'),authorized:true,freeOnly:true,isolatedOnly:true,planDigest:plan.planDigest,accountDigest:account,expiresAt:endAt,excludedDatabaseIds:[original],databaseIds:ids};
  const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:ns,D1_V3_GENERATION:gen,D1_V3_HMAC_KEY:key,D1_V3_AUDIENCE:plan.descriptor.worker,D1_V3_START_MS:String(startAt),D1_V3_END_MS:String(endAt),D1_V3_APP_DB:binding(dbs.app,tamperDeviceRead),D1_V3_CONTROL_DB:binding(dbs.control),D1_V3_AUTHORITY_DB:binding(dbs.authority)};
  const args={plan,approval,key,now:()=>at,sleep:async ms=>{at+=ms;},readScope:async()=>{observations++;return {...scope,observedAt:at};},reserveActivation:async x=>({...x,actualProviderMetrics:true,observedAt:at,reservedRowsRead:10,reservedRowsWritten:1,reservedStorageBytes:1024,expiresAt:at+60000}),reserve:async cost=>{assert.deepEqual(cost,{workerRequests:1,nativeBatches:32});reservations++;return true;},fetchImpl:async(u,init)=>{fetches++;return worker.fetch(new Request(u,init),env);},activateSyntheticAuthority:async(statement,id)=>{activations++;assert.equal(id,ids[2]);assert.deepEqual(statement,plan.activation);return dbs.authority.prepare(statement.sql).run(...statement.params).changes===1;}};
  return {args,scope,dbs,counts:()=>({fetches,reservations,activations,observations})};
}
test('fixed rehearsal manifest and nine service driver runs only in synthetic scoped SQLite Worker, keeps production eligibility false',async t=>{
  const f=await fixture(t),p=f.args.plan;assert.equal(p.descriptor.checkpoint.tables,18);assert.deepEqual(await prepareD1HostedRehearsal({namespace:ns,generation:gen}),p);
  const report=await runD1HostedRehearsal(f.args);assert.equal(report.productionEligible,false);assert.equal(report.hostedQualificationComplete,false);assert.equal(report.checks.length,11);assert.equal(report.workerRequests,24);assert.equal(report.cleanupRequired,true);assert.deepEqual(report.cleanup.databases,ids);assert.equal(f.counts().activations,1);assert.equal(f.counts().fetches,24);
  assert.deepEqual(report.namedOperationCoverage,assessD1HostedNamedCoverage(sampleNames,24));
  assert.equal(report.namedOperationCoverage.sampledNamedOperations,18);
  assert.equal(report.namedOperationCoverage.missingMethods.length,50);
  assert.equal(report.namedOperationCoverage.completeNamedCoverage,false);
});
test('canonical paired credential proof rejects a changed valid token',async t=>{
  let tampered=false;
  const f=await fixture(t,{tamperDeviceRead:(sql,rows)=>{
    if(sql.startsWith('SELECT id,CAST(data AS TEXT) AS data FROM ytmr_devices_v1 WHERE id=')&&rows.length===1){
      const device=JSON.parse(rows[0].data);device.token='synthetic_other_token_12345678';
      rows[0].data=JSON.stringify(device);tampered=true;
    }
  }});
  await assert.rejects(runD1HostedRehearsal(f.args));
  assert.equal(tampered,true);
  assert(f.counts().fetches<24);
});
test('unapproved, substituted bundle, overlapping live identity, wrong bound database or quota reject before any transport mutation',async t=>{
  const f=await fixture(t);
  for(const args of [{...f.args,approval:{...f.args.approval,authorized:false}},{...f.args,plan:{...f.args.plan,script:'substitution'}},{...f.args,approval:{...f.args.approval,excludedDatabaseIds:[ids[0]]}},{...f.args,readScope:async()=>({...f.scope,observedAt:f.args.now(),quotaReserveVerified:false})},{...f.args,readScope:async()=>({...f.scope,observedAt:f.args.now(),databases:{...f.scope.databases,app:{...f.scope.databases.app,id:ids[1]}}})}])await assert.rejects(runD1HostedRehearsal(args));
  assert.equal(f.counts().fetches,0);assert.equal(f.counts().activations,0);
  await assert.rejects(runD1HostedRehearsal({...f.args,reserve:async()=>false}));assert.equal(f.counts().fetches,0);
});
test('ambiguous transport failure does not retry or update synthetic authority',async t=>{
  const f=await fixture(t);let calls=0;
  await assert.rejects(runD1HostedRehearsal({...f.args,fetchImpl:async(u,init)=>{calls++;await f.args.fetchImpl(u,init);throw Error('lost response');}}));
  assert.equal(calls,1);assert.equal(f.counts().activations,0);
});
test('cleanup inventory comparison rejects residual, missing, replaced or unknown objects',async t=>{
  const f=await fixture(t),{plan,approval}=f.args;
  const before={accountDigest:account,authenticatedComplete:true,observedAt:1,databases:[{id:original,name:'existing'}],workers:[{name:'existing-worker',deploymentDigest:'e'.repeat(64)}]};
  const after={...structuredClone(before),observedAt:2};
  assert.equal(compareD1HostedCleanup({plan,approval,before,after}).comparisonVerified,true);
  for(const bad of [{...after,authenticatedComplete:false},{...after,databases:[]},{...after,databases:[...after.databases,{id:ids[0],name:plan.descriptor.names.app}]},{...after,workers:[{name:'existing-worker',deploymentDigest:'f'.repeat(64)}]},{...after,workers:[...after.workers,{name:plan.descriptor.worker,deploymentDigest:plan.descriptor.bundleDigest}]}])assert.throws(()=>compareD1HostedCleanup({plan,approval,before,after:bad}));
});
test('exact independent account subdomain, deployment and setup row/storage reserve pinned before dispatch',async t=>{
  const f=await fixture(t);
  for(const patch of [{url:f.scope.url.replace('.example.','.other.')},{accountSubdomain:'other'},{deploymentDigest:'f'.repeat(64)},{setupQuota:{...f.scope.setupQuota,usedRowsWritten:1001}},{setupQuota:{...f.scope.setupQuota,actualProviderMetrics:false}}]){
    await assert.rejects(runD1HostedRehearsal({...f.args,readScope:async()=>({...f.scope,...patch,observedAt:f.args.now()})}));
  }
  assert.equal(f.counts().fetches,0);
  await assert.rejects(runD1HostedRehearsal({...f.args,reserveActivation:async()=>false}));
  assert.equal(f.counts().fetches,2,'separate synthetic authority reservation must precede Worker activation write');assert.equal(f.counts().activations,0);
});
test('operator cannot mutate previously verified scope or approval snapshot during a staged invocation',async t=>{
  const f=await fixture(t);let reads=0;
  const mutable={...structuredClone(f.scope),observedAt:f.args.now()};
  await assert.rejects(runD1HostedRehearsal({...f.args,readScope:async()=>{reads++;mutable.observedAt=f.args.now();if(reads===2){mutable.databases.authority.id='77777777-1111-4111-8111-111111111111';f.args.approval.databaseIds[2]=mutable.databases.authority.id;}return mutable;}}));
  assert.equal(f.counts().activations,0);
});
test('separate claimed phases require exact pending receipt and independent synthetic authority readback before any service writes',async t=>{
 const f=await fixture(t),claimPhase=async()=>true;
 const pending=await runD1HostedRehearsal({...f.args,phase:'prepare',claimPhase});
 assert.equal(pending.status,'awaiting_synthetic_authority');assert.equal(f.counts().fetches,3);assert.equal(f.counts().activations,0);
 await f.args.sleep(9000);
 const q=pending.activationQuota,activationCompletedQuota={...q,completedAt:f.args.now(),observedAt:f.args.now(),usedRowsRead:1,usedRowsWritten:1,usedStorageBytes:1024};
 const approval={...f.args.approval,pendingReceiptDigest:createHash('sha256').update(JSON.stringify(pending)).digest('hex'),syntheticAuthorityReadbackVerified:true,syntheticAuthorityReadbackDigest:'9'.repeat(64),activationCompletedQuota};
 const args={...f.args,approval,phase:'complete',pendingReceipt:pending,claimPhase};
 await assert.rejects(runD1HostedRehearsal({...args,approval:{...approval,syntheticAuthorityReadbackVerified:false}}));assert.equal(f.counts().fetches,3);
 // Actual fixed CAS in isolated authority DB, separate from driver.
 assert.equal(await f.args.activateSyntheticAuthority(f.args.plan.activation,ids[2]),true);
 const report=await runD1HostedRehearsal(args);assert.equal(report.checks.length,11);assert.equal(report.workerRequests,24);assert.equal(f.counts().fetches,24);
  assert.deepEqual(report.namedOperationCoverage,assessD1HostedNamedCoverage(sampleNames,24));
  assert.equal(report.namedOperationCoverage.sampledNamedOperations,18);
  assert.equal(report.namedOperationCoverage.missingMethods.length,50);
  assert.equal(report.namedOperationCoverage.completeNamedCoverage,false);
});

test('offline exact inventory budget denies full coverage and never promotes 18/68 sample to certification',()=>{
  const c=assessD1HostedNamedCoverage(sampleNames,24),future=c.futureLowerBoundNotAuthorized;
  assert.deepEqual(c.sampledMethods,sampleNames);
  assert.equal(c.requiredNamedOperations,68);assert.equal(c.sampledNamedOperations,18);assert.equal(c.missingMethods.length,50);
  assert(c.missingMethods.includes('saveLayoutIfCurrent'));assert(c.missingMethods.includes('revokeShare'));
  assert.equal(c.reservedNativeBatchUnits,768);assert.equal(c.productionEligible,false);assert.equal(c.completeNamedCoverage,false);
  assert.deepEqual(future,{workerRequests:74,nativeBatchUnits:2368,interRequestSpacingMs:657000,excludesAdditionalFaultTests:true,excludesSetupAndNetworkTime:true,
    fitsCurrentRequestCap:false,fitsCurrentNativeReserve:false,fitsSingleWorkflowSpacing:false});
  assert.throws(()=>assessD1HostedNamedCoverage([...sampleNames,...c.missingMethods],74),/unconfirmed/);
  assert.throws(()=>assessD1HostedNamedCoverage([...sampleNames,...c.missingMethods],32),/unconfirmed/);
  assert.throws(()=>assessD1HostedNamedCoverage([...sampleNames,'notApplicationOperation'],25),/unconfirmed/);
  assert.throws(()=>assessD1HostedNamedCoverage([...sampleNames,sampleNames[0]],25),/unconfirmed/);
  assert.throws(()=>assessD1HostedNamedCoverage(sampleNames,23),/unconfirmed/);
  assert.throws(()=>assessD1HostedNamedCoverage(sampleNames,33),/unconfirmed/);
  const sparse=[...sampleNames];delete sparse[0];assert.throws(()=>assessD1HostedNamedCoverage(sparse,24),/unconfirmed/);
  Object.setPrototypeOf(sparse,Object.assign(Object.create(Array.prototype),{0:sampleNames[0]}));assert.throws(()=>assessD1HostedNamedCoverage(sparse,24),/unconfirmed/);
});
test('a lost named readback ACK after actual isolated named write cannot yield completed coverage or replay',async t=>{
  const f=await fixture(t);let namedCalls=0;
  await assert.rejects(runD1HostedRehearsal({...f.args,fetchImpl:async(u,init)=>{
    const request=JSON.parse(init.body);const response=await f.args.fetchImpl(u,init);
    if(request.op==='invoke'){namedCalls++;if(request.name==='lookupDevice')throw Error('synthetic readback acknowledgement lost');}
    return response;
  }}));
  assert.equal(namedCalls,2);assert.equal(f.counts().fetches,6);assert.equal(f.counts().activations,1);
});
