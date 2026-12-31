import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import checkpoint from './cloud-checkpoints.js';
import layouts from './phone-layout.js';
import {createIsolatedTypedEffectRegistry,isolatedTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,canonicalRow,statements,migration}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex');
const scope='a'.repeat(64),owner='b'.repeat(64),namespace='c'.repeat(64),generation='d'.repeat(64);
const fixtureTime=1800000000000,version='9007199254740993';
const layoutId='12345678-1234-4234-8234-123456789abc',alertId='22345678-1234-4234-8234-123456789abc';
const layoutTable='ytmr_phone_layout_v1',prefsTable='ytmr_ops_prefs_v1';
const calendarTable='ytmr_calendar_v1',metricTable='ytmr_ops_metrics_v1';
const metricBoot=sha('isolated-ops-metric-boot-v1\0'+JSON.stringify([namespace,generation,scope,owner])).slice(0,32),metricDay=new Date(fixtureTime).toISOString().slice(0,10),metricName='Diagnostics / setup';
const initialMetric=canonicalRow(metricTable,{boot:metricBoot,day:metricDay,name:metricName,calls:'5',errors:'1',ms:'50'});
const snapshot=(at)=>({type:'calendar',status:'cached',at,items:[{title:'Synthetic event',date:'2027-01-15',start:at+60000,end:at+120000,time:'Synthetic',allDay:false,live:false}],emptyConfirmed:false});
const initialCalendar=canonicalRow(calendarTable,{room_key:scope,at_ms:String(fixtureTime-1000),data:JSON.stringify(snapshot(fixtureTime-1000))});
const initialLayout=canonicalRow(layoutTable,{room:scope,layout:'{}',updated:version,lease_until:null});
const initialPrefs=canonicalRow(prefsTable,{scope,data:JSON.stringify({readAt:fixtureTime-1,push:true,documents:false,calendar:true,cloud:{quota:false,provider:true,sync:true,routing:false,backup:true}})});
const input={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const layoutOp=(patch={},time=fixtureTime)=>{
 const i={operationId:layoutId,scope,owner,expectedVersion:version,layout:layouts.cleanLayout(input),...patch};
 return {...i,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(i)),expiresAt:time+60000};
};
const alertOp=(patch={},time=fixtureTime)=>{
 const i={operationId:alertId,scope,owner,expectedDigest:sha(initialPrefs.data),readAt:time,...patch};
 return {...i,digest:sha('isolated-alert-mark-read-v1\0'+JSON.stringify(i))};
};
const unpack=d=>({...d,rows:new Map(d.rows.map(([n,r])=>[n,new Map(r)]))});
const inputConfig=(head,time=fixtureTime)=>({namespace,generation,scope,owner,epoch:'1',head,fixtureTime:time,key:Buffer.alloc(32,8)});
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const m of migration(schemaVersion,'turso'))db.exec(m.sql);
 for(const [n,r] of [[layoutTable,initialLayout],[prefsTable,initialPrefs],[calendarTable,initialCalendar],[metricTable,initialMetric]]){const {sql,params}=statements('turso',n).upsert(r);db.prepare(sql).run(...params);}
 const base=await checkpoint.inventory({provider:'turso',run:async list=>list.map(({sql,params})=>db.prepare(sql).all(...params))});
 const head={sequence:'0',decisionDigest:sha('synthetic independently pinned root only'),proof:{ready:true,epoch:'1',cursor:'12',digest:base.digest,schema:schemaVersion}};
 return {db,base,head};
}
test('closed registry composes the two proven effects without equating logical sequence and legacy native cursor',async t=>{
 const {base,head}=await fixture(t);
 const config=inputConfig(head),r=createIsolatedTypedEffectRegistry(config);
 // Copy/pin original key and head fields, not shared mutable caller views.
 config.head.proof.cursor='9';config.key.fill(9);
 const op=layoutOp(),d=r.derive('layout-update',base,op);
 assert.deepEqual(isolatedTypedEffectNames,['layout-update','alert-mark-read','layout-create','calendar-refresh','ops-metric-refresh','cloud-warning-enable']);assert(Object.isFrozen(isolatedTypedEffectNames));
 assert.equal(d.logicalSequence,'1');assert.deepEqual(d.nativeCursor,{model:'legacy-postgres-layout-update',before:'12',after:'14'});
 assert.equal(d.proof.cursor,'14');assert.equal(d.previousDecisionDigest,r.binding.head.decisionDigest);
 assert.equal(d.productionEligible,false);assert.equal(d.authorityGranted,false);assert.equal(d.applicationAck,false);
 assert.deepEqual(r.open('layout-update',base,op,r.seal('layout-update',base,op)),d);
 assert.deepEqual(r.verify('layout-update',base,op,JSON.stringify(d)),d);
 const prior=unpack(d.data);
 const nextHead={sequence:d.logicalSequence,decisionDigest:d.decisionDigest,proof:d.proof};
 const next=createIsolatedTypedEffectRegistry(inputConfig(nextHead,fixtureTime+7000));
 const a=alertOp({},fixtureTime+7000),step=next.derive('alert-mark-read',prior,a);
 assert.deepEqual(step.nativeCursor,{model:'legacy-postgres-existing-upsert',before:'14',after:'17'});
 assert.equal(step.logicalSequence,'2');assert.equal(step.proof.cursor,'17');assert.equal(step.previousDecisionDigest,d.decisionDigest);
 const all=unpack(step.data);
 assert.equal(all.rows.size,18);assert.equal(all.rows.get('ytmr_private_config_v1').size,2);
 assert.deepEqual(all.rows.get(layoutTable).get(JSON.stringify({room:scope})).value,d.effect.after);
 assert.deepEqual(JSON.parse(all.rows.get(prefsTable).get(JSON.stringify({scope})).value.data),{...JSON.parse(initialPrefs.data),readAt:a.readAt});
 assert.equal(step.productionEligible,false);assert.equal(step.authorityGranted,false);assert.equal(step.applicationAck,false);
 assert.deepEqual(next.open('alert-mark-read',prior,a,next.seal('alert-mark-read',prior,a)),step);
 assert.equal(base.rows.get('ytmr_private_config_v1').size,0);assert.equal(prior.rows.get('ytmr_private_config_v1').size,1);
 assert.throws(()=>next.derive('alert-mark-read',prior,alertOp({operationId:layoutId},fixtureTime+7000)),/operation_id_seen/);
 assert.throws(()=>next.derive('layout-update',prior,layoutOp({operationId:alertId,expectedVersion:d.effect.after.updated},fixtureTime+7000)),/unsupported_prior_lease/);
});
test('registry refuses types, scopes, stale predecessors, wrong native cursors and ciphertext substitution; no mutation API',async t=>{
 const {base,head}=await fixture(t),r=createIsolatedTypedEffectRegistry(inputConfig(head));
 const l=layoutOp(),a=alertOp(),d=r.derive('layout-update',base,l),cipher=r.seal('layout-update',base,l);
 for(const type of ['__proto__','constructor','setDeviceAccess','deleteCalendar','upsert','sql'])assert.throws(()=>r.derive(type,base,l),/unsupported_type/);
 assert.throws(()=>r.derive('layout-update',base,a));assert.throws(()=>r.derive('alert-mark-read',base,l));
 assert.throws(()=>r.derive('alert-mark-read',base,alertOp({scope:'e'.repeat(64)})));
 assert.throws(()=>r.verify('layout-update',base,l,JSON.stringify({...d,logicalSequence:'14'})),/decision_mismatch/);
 assert.throws(()=>r.verify('layout-update',base,l,JSON.stringify({...d,nativeCursor:{...d.nativeCursor,after:'1'},proof:{...d.proof,cursor:'1'}})),/decision_mismatch/);
 assert.throws(()=>r.open('alert-mark-read',base,a,cipher));
 const bad=Buffer.from(cipher,'base64');bad[bad.length-1]^=1;assert.throws(()=>r.open('layout-update',base,l,bad.toString('base64')));
 const wrong=createIsolatedTypedEffectRegistry(inputConfig({...head,decisionDigest:'f'.repeat(64)}));
 assert.throws(()=>wrong.open('layout-update',base,l,cipher));
 const next=createIsolatedTypedEffectRegistry(inputConfig({sequence:'1',decisionDigest:d.decisionDigest,proof:d.proof},fixtureTime+7000));
 assert.throws(()=>next.derive('alert-mark-read',base,alertOp({},fixtureTime+7000)));
 assert.throws(()=>r.derive('layout-update',{...base,count:999},l),/invalid_inventory/);
 const firstAlert=r.derive('alert-mark-read',base,a);
 const afterAlert=createIsolatedTypedEffectRegistry(inputConfig({sequence:'1',decisionDigest:firstAlert.decisionDigest,proof:firstAlert.proof},fixtureTime+7000));
 const alertBase=unpack(firstAlert.data);
 assert.throws(()=>afterAlert.derive('layout-update',alertBase,layoutOp({operationId:alertId},fixtureTime+7000)),/operation_id_seen/);
 const reversed=afterAlert.derive('layout-update',alertBase,layoutOp({},fixtureTime+7000));
 assert.equal(reversed.logicalSequence,'2');assert.equal(reversed.nativeCursor.after,'17');
 assert.equal(unpack(reversed.data).rows.get('ytmr_private_config_v1').size,2);
 assert.throws(()=>createIsolatedTypedEffectRegistry({...inputConfig(head),provider:'Turso'}),/invalid_binding/);
 assert.throws(()=>createIsolatedTypedEffectRegistry(inputConfig({...head,sequence:'8'})),/invalid_binding/);
 assert.deepEqual(Object.keys(r).sort(),['binding','bindingDigest','derive','open','productionEligible','seal','verify'].sort());
});



test('calendar refresh participates in mixed exact accepted history; cross-type identity and stale predecessor rejected',async t=>{
 const {base,head}=await fixture(t);
 const {createIsolatedTypedHistory,isolatedTypedHistorySeed,isolatedTypedHistoryContract}=await import('./cloud-typed-effect-history-fixture.mjs');
 const config={namespace,generation,scope,owner,epoch:'1',baseProof:head.proof,firstTime:fixtureTime,key:Buffer.alloc(32,8),maxEntries:3,maxBytes:4*1024*1024};
 const seed=isolatedTypedHistorySeed(config,base);
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE slot(id INTEGER PRIMARY KEY,raw TEXT NOT NULL)');db.prepare('INSERT INTO slot VALUES (1,?)').run(seed.raw);
 const raw=()=>db.prepare('SELECT raw FROM slot WHERE id=1').get().raw;
 let accepted=seed.head,proposal=null,casCalls=0,allowed=true;
 const store={transport:isolatedTypedHistoryContract,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,productionEligible:false,
  read:async()=>raw(),cas:async(before,after)=>{casCalls++;assert.equal(db.prepare('UPDATE slot SET raw=? WHERE id=1 AND raw=?').run(after,before).changes,1);proposal=JSON.parse(after).head;throw Error('synthetic lost acknowledgement');}};
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const make=()=>createIsolatedTypedHistory({config,seedRaw:seed.raw,store,
  verifyHead:async q=>({...q,accepted:same(q.head,accepted)}),
  verifyAdmission:async q=>({...q,allowed:allowed&&q.scope===scope&&q.owner===owner}),
  verifyCapture:async q=>({...q,allowed:same(q.head,accepted)})});
 let api=make();
 const a=alertOp(),first={type:'alert-mark-read',time:fixtureTime,operation:a,expectedHead:accepted};
 assert.equal((await api.append(first)).status,'pending_confirmation');assert.equal(casCalls,1);
 await assert.rejects(api.capture(proposal),/head_unconfirmed/);
 accepted=proposal;assert.equal((await api.append(first)).status,'decided_fixture');
 const time=fixtureTime+7000,cur=await api.capture(accepted),r=createIsolatedTypedEffectRegistry(inputConfig({sequence:accepted.sequence,decisionDigest:accepted.decisionDigest,proof:accepted.proof},time));
 const cal=(operationId)=>{const i={operationId,scope,owner,expectedVersion:initialCalendar.at_ms,expectedDigest:sha(initialCalendar.data),snapshot:snapshot(time)};return {...i,digest:sha('isolated-calendar-refresh-v1\0'+JSON.stringify(i))};};
 const op=cal('32345678-1234-4234-8234-123456789abc'),request={type:'calendar-refresh',time,operation:op,expectedHead:accepted};
 assert.throws(()=>r.derive('calendar-refresh',cur.data,cal(alertId)),/operation_id_seen/);
 assert.throws(()=>r.derive('calendar-refresh',base,op),/Base changed/);
 const decision=r.derive('calendar-refresh',cur.data,op);assert.equal(decision.nativeCursor.model,'legacy-postgres-calendar-existing-upsert');
 assert.deepEqual(r.open('calendar-refresh',cur.data,op,r.seal('calendar-refresh',cur.data,op)),decision);
 assert.equal((await api.append({...request,expectedHead:seed.head})).status,'conflict');
 allowed=false;assert.equal((await api.append(request)).status,'admission_unconfirmed');allowed=true;assert.equal(casCalls,1);
 assert.equal((await api.append(request)).status,'pending_confirmation');assert.equal(casCalls,2);
 await assert.rejects(api.capture(proposal),/head_unconfirmed/);
 accepted=proposal;api=make();
 const completed=await api.append(request);assert.equal(completed.status,'decided_fixture');assert.equal(completed.applicationAck,false);assert.equal(completed.authorityGranted,false);assert.equal(completed.productionEligible,false);assert.equal(casCalls,2);
 const final=await api.capture(accepted);assert.equal(final.data.rows.size,18);assert.equal(final.data.digest,decision.proof.digest);assert.equal(final.head.proof.cursor,String(BigInt(head.proof.cursor)+6n));assert.equal(final.decisions.length,2);
 assert.deepEqual(final.data.rows.get(calendarTable).get(JSON.stringify({room_key:scope})).value,decision.effect.after);
 assert.deepEqual(final.data.rows.get(prefsTable).get(JSON.stringify({scope})).value,cur.data.rows.get(prefsTable).get(JSON.stringify({scope})).value);
 assert.equal(final.data.rows.get('ytmr_private_config_v1').size,2);assert.equal(base.rows.get('ytmr_private_config_v1').size,0);
 const warningTime=time+7000,previousPrefs=final.data.rows.get(prefsTable).get(JSON.stringify({scope})).value;
 const wr=createIsolatedTypedEffectRegistry(inputConfig({sequence:accepted.sequence,decisionDigest:accepted.decisionDigest,proof:accepted.proof},warningTime));
 const warning=(operationId,patch={})=>{const i={operationId,scope,owner,expectedDigest:sha(previousPrefs.data),category:'quota',enabled:true,at:warningTime,...patch};return {...i,digest:sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify(i))};};
 const wo=warning('52345678-1234-4234-8234-123456789abc'),wreq={type:'cloud-warning-enable',time:warningTime,operation:wo,expectedHead:accepted};
 assert.throws(()=>wr.derive(wreq.type,final.data,warning(alertId)),/operation_id_seen/);
 assert.throws(()=>wr.derive(wreq.type,cur.data,wo),/Base changed/);
 assert.throws(()=>wr.derive(wreq.type,final.data,warning(wo.operationId,{enabled:false})),/Invalid warning-enable/);
 const w=wr.derive(wreq.type,final.data,wo);assert.deepEqual(wr.open(wreq.type,final.data,wo,wr.seal(wreq.type,final.data,wo)),w);
 const {createIsolatedTypedHistorySlot}=await import('./cloud-typed-effect-history-fixture.mjs');
 const warningSlot=createIsolatedTypedHistorySlot(config,raw()),warningCandidate=warningSlot.candidate(wreq.type,wreq.time,wreq.operation);assert.equal(warningSlot.inspect(warningCandidate).identity.sequence,'3');assert.equal(warningSlot.archiveQualified(warningCandidate),false);
 allowed=false;assert.equal((await api.append(wreq)).status,'admission_unconfirmed');allowed=true;assert.equal(casCalls,2);
 assert.equal((await api.append(wreq)).status,'pending_confirmation');assert.equal(casCalls,3);await assert.rejects(api.capture(proposal),/head_unconfirmed/);
 accepted=proposal;api=make();const done=await api.append(wreq);assert.equal(done.status,'decided_fixture');assert.equal(done.applicationAck,false);assert.equal(done.authorityGranted,false);assert.equal(done.productionEligible,false);assert.equal(casCalls,3);
 assert.equal(warningSlot.inspect(raw()).identity.sequence,'3');assert.equal(warningSlot.archiveQualified(raw()),false);
 const latest=await api.capture(accepted);assert.equal(latest.head.proof.cursor,String(BigInt(head.proof.cursor)+9n));assert.equal(latest.data.rows.size,18);assert.equal(latest.data.digest,w.proof.digest);assert.equal(latest.decisions.length,3);
 assert.deepEqual(JSON.parse(latest.data.rows.get(prefsTable).get(JSON.stringify({scope})).value.data),{...JSON.parse(previousPrefs.data),cloud:{...JSON.parse(previousPrefs.data).cloud,quota:true}});
 assert.deepEqual(latest.data.rows.get(calendarTable),final.data.rows.get(calendarTable));assert.deepEqual(latest.data.rows.get(metricTable),final.data.rows.get(metricTable));
 const unavailable={...store,read:async()=>{throw Object.assign(Error('isolated offline'),{code:'JOURNAL_TRANSPORT_UNAVAILABLE'});}};
 const deniedArchive=createIsolatedTypedHistory({config,seedRaw:seed.raw,store:unavailable,verifyHead:async q=>({...q,accepted:same(q.head,accepted)}),verifyAdmission:async q=>({...q,allowed:false}),verifyCapture:async q=>({...q,allowed:true}),readUnavailableArchive:async q=>({...q,raw:raw()})});
 await assert.rejects(deniedArchive.capture(accepted),/admission_unconfirmed/);assert.equal(casCalls,3);

});

test('global metric history requires separate synthetic admission and allows exact lost-ACK recovery only',async t=>{
 const {base,head}=await fixture(t),{createIsolatedTypedHistory,isolatedTypedHistorySeed,isolatedTypedHistoryContract,createIsolatedTypedHistorySlot}=await import('./cloud-typed-effect-history-fixture.mjs');
 const config={namespace,generation,scope,owner,epoch:'1',baseProof:head.proof,firstTime:fixtureTime,key:Buffer.alloc(32,8),maxEntries:3,maxBytes:4*1024*1024};
 const seed=isolatedTypedHistorySeed(config,base);
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE slot(id INTEGER PRIMARY KEY,raw TEXT NOT NULL)');db.prepare('INSERT INTO slot VALUES(1,?)').run(seed.raw);
 const read=()=>db.prepare('SELECT raw FROM slot WHERE id=1').get().raw;
 let pin=seed.head,proposal,casCalls=0,allowMetric=false;
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),store={transport:isolatedTypedHistoryContract,bindingDigest:seed.bindingDigest,seedDigest:seed.seedDigest,productionEligible:false,read:async()=>read(),cas:async(before,after)=>{casCalls++;assert.equal(db.prepare('UPDATE slot SET raw=? WHERE id=1 AND raw=?').run(after,before).changes,1);proposal=JSON.parse(after).head;throw Error('lost ACK');}};
 const make=(extra={})=>createIsolatedTypedHistory({config,seedRaw:seed.raw,store,verifyHead:async q=>({...q,accepted:same(q.head,pin)}),verifyAdmission:async q=>({...q,allowed:q.scope===scope&&q.owner===owner}),verifyCapture:async q=>({...q,allowed:true}),...extra});
 const grant=async q=>({...q,allowed:allowMetric&&q.globalTelemetryFixture===true&&q.scope===scope&&q.owner===owner});
 const op=(patch={})=>{const i={operationId:'42345678-1234-4234-8234-123456789abc',scope,owner,expectedDigest:sha(JSON.stringify(initialMetric)),boot:metricBoot,day:metricDay,name:metricName,calls:'7',errors:'2',ms:'61',...patch};return {...i,digest:sha('isolated-ops-metric-refresh-v1\0'+JSON.stringify(i))};};
 const request={type:'ops-metric-refresh',time:fixtureTime,operation:op(),expectedHead:pin};
 const r=createIsolatedTypedEffectRegistry(inputConfig(head)),d=r.derive(request.type,base,request.operation);
 assert.deepEqual(d.nativeCursor,{model:'legacy-postgres-ops-metric-existing-upsert',before:'12',after:'15'});
 assert.deepEqual(r.open(request.type,base,request.operation,r.seal(request.type,base,request.operation)),d);
 // The existing quorum slot has no global grant and may never accept this type.
 const slot=createIsolatedTypedHistorySlot(config,seed.raw);assert.throws(()=>slot.candidate(request.type,request.time,request.operation),/global_metric_slot_unqualified/);
 assert.equal((await make().append(request)).status,'admission_unconfirmed');
 const api=make({verifyMetricAdmission:grant});assert.equal((await api.append(request)).status,'admission_unconfirmed');assert.equal(casCalls,0);
 allowMetric=true;assert.equal((await api.append(request)).status,'pending_confirmation');assert.equal(casCalls,1);
 await assert.rejects(api.capture(proposal),/head_unconfirmed/);pin=proposal;
 assert.throws(()=>slot.inspect(read()),/global_metric_slot_unqualified/);
 assert.throws(()=>createIsolatedTypedHistorySlot(config,read()),/global_metric_slot_unqualified/);
 assert.equal((await make().append(request)).status,'admission_unconfirmed');
 await assert.rejects(make().capture(pin),/admission_unconfirmed/);
 const fresh=make({verifyMetricAdmission:grant}),done=await fresh.append(request);assert.equal(done.status,'decided_fixture');assert.equal(done.applicationAck,false);assert.equal(casCalls,1);
 const captured=await fresh.capture(pin);assert.equal(captured.data.digest,d.proof.digest);assert.equal(captured.data.rows.size,18);assert.equal(captured.decisions.length,1);
 // Even a separately granted global metric may not enter the owner-only archive fallback.
 let archiveReads=0;const unavailable={...store,read:async()=>{throw Object.assign(Error('isolated offline'),{code:'JOURNAL_TRANSPORT_UNAVAILABLE'});}};
 const archiveMetric=make({store:unavailable,verifyMetricAdmission:grant,readUnavailableArchive:async q=>{archiveReads++;return {...q,raw:read()};}});
 await assert.rejects(archiveMetric.capture(pin),/admission_unconfirmed/);assert.equal(archiveReads,1);assert.equal(casCalls,1);
 // A later ordinary room operation may not cross the existing metric prefix without the independent global grant.
 const next={type:'alert-mark-read',time:fixtureTime+1000,operation:alertOp({},fixtureTime+1000),expectedHead:pin};
 assert.equal((await make().append(next)).status,'admission_unconfirmed');assert.equal(casCalls,1);
 allowMetric=false;assert.equal((await fresh.append(next)).status,'admission_unconfirmed');await assert.rejects(fresh.capture(pin),/admission_unconfirmed/);
 // Cross-type operation identity never duplicates the exact accepted record.
 const nextReg=createIsolatedTypedEffectRegistry(inputConfig({sequence:pin.sequence,decisionDigest:pin.decisionDigest,proof:pin.proof},fixtureTime+1000));
 assert.throws(()=>nextReg.derive('alert-mark-read',captured.data,alertOp({operationId:request.operation.operationId},fixtureTime+1000)),/operation_id_seen/);
 assert.equal(casCalls,1);
});
