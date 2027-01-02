'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto');
const {createNativeSelectionAdmission,isNativeSelectionAdmission}=require('./cloud-native-selection-admission');
const hash=x=>c.createHash('sha256').update(x).digest('hex');
const names=['Neon','Supabase','Cloudflare D1','Turso'],now=Date.UTC(2027,0,2,12);
const pfields={namespace:hash('room'),deploymentDigest:hash('deployment'),generation:hash('generation'),authorityDigest:hash('old owner'),epoch:'7',revision:'9',digest:hash('data'),index:'21',headDigest:hash('head'),uncertaintyMs:1000,commitMarginMs:1000};
const profiles=names.map(provider=>({provider,resourceDigest:hash(provider),qualificationDigest:hash('hosted '+provider),journalDomain:'Cloudflare DO',journalResourceDigest:hash('journal'),verificationKeyDigest:hash('journal signer'),journalKeyDigest:hash('journal key'),custodyDigest:hash('custody '+provider),budgetDigest:hash('budget '+provider),retentionResourceDigest:hash('image '+provider)}));
const deployment={namespace:pfields.namespace,deploymentDigest:pfields.deploymentDigest,releaseDigest:hash('release'),hostedEvidenceDigest:hash('hosted matrix'),legacyRetirementDigest:hash('retired'),profiles};
const pin=(provider,current=false)=>{const f=profiles.find(x=>x.provider===provider);return {...pfields,provider,resourceDigest:f.resourceDigest,qualificationDigest:f.qualificationDigest,journalResourceDigest:f.journalResourceDigest,verificationKeyDigest:f.verificationKeyDigest,journalKeyDigest:f.journalKeyDigest,...(!current?{epoch:'8',authorityDigest:hash('new '+provider)}:{})};};
const scopes={Neon:{transfer:['project','month','MB'],compute:['project','month','CUh'],storage:['project','storage','MB']},Supabase:{storage:['database','storage','MB'],egress:['account','month','MB'],cached_egress:['account','month','MB']},'Cloudflare D1':{rows_read:['account','day','rows'],rows_written:['account','day','rows'],storage:['database','storage','MB'],account_storage:['account','storage','MB']},Turso:{rows_read:['account','month','rows'],rows_written:['account','month','rows'],storage:['account','storage','MB']}};
function metrics(provider,remaining,current=false){
 const p=pin(provider,current);
 return {pin:p,observedAt:now,healthySince:now-3600000,checkpointAt:now,checkpointReceiptDigest:hash('checkpoint '+provider),
 meters:Object.fromEntries(Object.entries(scopes[provider]).map(([key,[scope,period,unit]])=>[key,{scope,period,unit,used:100*(1-remaining),limit:100,source:'provider',limitSource:'provider',quality:'verified',observedAt:now,startAt:period==='storage'?null:Date.UTC(2027,0,period==='day'?2:1),resetAt:period==='storage'?null:period==='day'?Date.UTC(2027,0,3):Date.UTC(2027,1,1),inventoryComplete:true,receiptDigest:hash(provider+key)}])),
 forecast:{remainingFraction:remaining,observedAt:now,receiptDigest:hash('forecast '+provider)},latency:{ms:current?100:20,observedAt:now,receiptDigest:hash('latency '+provider),sampleCount:3,comparisonDigest:hash('same paired latency window')},
 stability:{successFraction:1,observedAt:now,receiptDigest:hash('stability '+provider),sampleCount:3,comparisonDigest:hash('same stability window')},transferCost:current?null:{fraction:.05,observedAt:now,epoch:'7',revision:'9',digest:pfields.digest,receiptDigest:hash('cost '+provider),bounded:true}};
}
const key=c.generateKeyPairSync('ed25519'),verificationKey=key.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=hash(key.publicKey.export({type:'spki',format:'der'}));
const source=pin('Neon',true);
function harness(change=x=>x,{settings={},signer=key.privateKey,clockShift=0}={}){
 let at=now,mono=0;let call=0;
 const adapter=createNativeSelectionAdmission({deployment,verificationKey,verificationKeyDigest,settings,clock:()=>at,elapsed:()=>mono,readEvidence:request=>{
  call++;const body=JSON.stringify(change({request,mode:'elective',lastTransferAt:now-3600000,authorityReceiptDigest:hash('independent sealed or current authority receipt'),source:metrics('Neon',.3,true),candidates:[metrics('Supabase',.8),metrics('Cloudflare D1',.9),metrics('Turso',.85)]}));
  at+=clockShift;mono+=clockShift;return {body,signature:c.sign(null,Buffer.from(body),signer).toString('base64url')};
 }});
 return {adapter,advance:ms=>{at+=ms;mono+=ms;},count:()=>call};
}
test('signed exact four-provider plan reuses existing elective scoring and single target; no transfer authority or fallback, plan expires and rollback closes',async()=>{
 const {adapter,advance,count}=harness();assert.equal(isNativeSelectionAdmission(adapter),true);assert.equal(adapter.matchesDeployment(deployment),true);assert.equal(adapter.productionEligible,false);
 const [choice]=await adapter.discover(source);assert.equal(choice.pin.provider,'Cloudflare D1');assert.equal(adapter.verify(source,choice.pin,choice),true);assert.equal(count(),1);
 assert.equal(adapter.verify({...source,headDigest:hash('other head')},choice.pin,choice),false);
 assert.equal(adapter.verify(source,{...choice.pin,qualificationDigest:hash('forged')},choice),false);
 assert.equal(adapter.verify(source,choice.pin,{...choice,measurement:{...choice.measurement,remainingFraction:1}}),false);
 advance(30000);assert.equal(adapter.verify(source,choice.pin,choice),false);advance(-1);assert.equal(adapter.verify(source,choice.pin,choice),false);
});
test('unknown, incomplete, provisional, stale, wrong scope or expired quota, missing forecast/cost, changed floor/qualification or forged signature cannot rank',async()=>{
 const edits=[
 x=>{x.candidates[0].meters.egress.quality='hourly_provisional';return x;},
 x=>{delete x.candidates[0].meters.cached_egress;return x;},
 x=>{x.candidates[1].meters.rows_read.inventoryComplete=false;return x;},
 x=>{x.candidates[1].meters.rows_written.scope='database';return x;},
 x=>{x.candidates[1].meters.rows_read.resetAt=now;return x;},
 x=>{x.candidates[2].meters.storage.source='estimate';return x;},
 x=>{x.candidates[2].transferCost=null;return x;},
 x=>{x.candidates[2].forecast.remainingFraction=null;return x;},
 x=>{x.candidates[2].latency.comparisonDigest=hash('unpaired');return x;},
 x=>{x.candidates[1].pin.revision='8';return x;},
 x=>{x.source.pin.headDigest=hash('changed');return x;},
 x=>{x.candidates[2].pin.qualificationDigest=hash('unknown');return x;},
 x=>{x.request.nonce=hash('different');return x;}
 ];
 for(const edit of edits)await assert.rejects(harness(edit).adapter.discover(source));
 await assert.rejects(harness(x=>x,{signer:c.generateKeyPairSync('ed25519').privateKey}).adapter.discover(source));
 await assert.rejects(harness(x=>x,{clockShift:30000}).adapter.discover(source));
});
test('hysteresis, hold, material gain and sealed recovery only: exactly one verified survivor can be ranked without other DB metering, not elected',async()=>{
 assert.deepEqual(await harness(x=>x,{settings:{mode:'hold'}}).adapter.discover(source),[]);
 assert.deepEqual(await harness(x=>({...x,lastTransferAt:now-1000})).adapter.discover(source),[]);
 assert.deepEqual(await harness(x=>({...x,source:metrics('Neon',.9,true)})).adapter.discover(source),[]);
 const {adapter}=harness(x=>({...x,mode:'sealed_recovery',source:null,candidates:[metrics('Turso',.8)]}));
 const [sole]=await adapter.discover(source);assert.equal(sole.pin.provider,'Turso');assert.equal(adapter.verify(source,sole.pin,sole),true);
 await assert.rejects(harness(x=>({...x,mode:'sealed_recovery',source:null,authorityReceiptDigest:null,candidates:[metrics('Turso',.8)]})).adapter.discover(source));
});
test('existing fleet transfer validators remain mandatory; signed plan expiry during valid votes closes excluded old runtime and never opens target',async()=>{
 // Isolated fake host lifecycle only; actual fleet control flow, actual
 // Ed25519 transfer signatures, no provider or production authority.
 const {adapter,advance}=harness(x=>{x.source.observedAt=now-29000;x.source.checkpointAt=now-29000;return x;});
 const runtimePath=require.resolve('./cloud-native-service-runtime'),fleetPath=require.resolve('./cloud-native-fleet');
 require(runtimePath);const oldRuntime=require.cache[runtimePath].exports,oldFleet=require.cache[fleetPath];
 let opens=0,closes=0,transfers=0,at=now;
 try{
  require.cache[runtimePath].exports={createNativeServiceRuntime:({pin})=>{opens++;return {checkpoint:()=>({revision:pin.revision,digest:pin.digest,index:pin.index,headDigest:pin.headDigest}),status:()=>({state:'verified',provider:pin.provider}),refresh:async()=>{},close:()=>{closes++;}};}};
  delete require.cache[fleetPath];const {createNativeFleet}=require(fleetPath);
  const validators=[1,2,3].map(()=>{const k=c.generateKeyPairSync('ed25519');return {publicKey:k.publicKey.export({type:'spki',format:'pem'}),transfer:request=>{if(++transfers===1){advance(2000);at+=2000;}return c.sign(null,Buffer.from(JSON.stringify(request)),k.privateKey).toString('base64url');}};});
  const fleet=createNativeFleet({initial:source,validators,configuration:()=>({}),discover:adapter.discover,selectionAdmission:adapter,serviceOptions:{},clock:()=>at,elapsed:()=>at-now});
  await assert.rejects(fleet.tick());assert.equal(transfers,3);assert.equal(opens,1);assert.equal(closes,1);
  await assert.rejects(fleet.tick());assert.equal(opens,1); // irreversible exclusion
 }finally{require.cache[runtimePath].exports=oldRuntime;if(oldFleet)require.cache[fleetPath]=oldFleet;else delete require.cache[fleetPath];}
});
