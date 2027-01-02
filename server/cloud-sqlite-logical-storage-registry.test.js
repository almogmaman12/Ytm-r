'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createStagedLogicalStorageRegistry,projectLogicalStorageForCloudManager}=require('./cloud-sqlite-logical-storage-registry');
const {operations}=require('./cloud-operations'),{methods}=require('./cloud-named-dispatch');
const {migration}=require('./cloud-portable'),{nativeProviderMigration,createNativeProvider}=require('./cloud-native-provider');
const {localWireTransport}=require('./cloud-local-named-wire-fixture'),{GUARD}=require('./cloud-sqlite-fence');
const h=x=>c.createHash('sha256').update(x).digest('hex');
const keys=()=>{const k=c.generateKeyPairSync('ed25519');return {...k,pem:k.publicKey.export({type:'spki',format:'pem'}),digest:h(k.publicKey.export({type:'spki',format:'der'}))};};
const sign=(k,v)=>{const body=JSON.stringify(v);return {body,signature:c.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const {sql} of migration(undefined,'d1'))db.exec(sql);
 db.prepare('INSERT INTO ytmr_devices_v1 VALUES (?,?)').run('abc',JSON.stringify({he:'בדיקה'}));
 for(const {sql} of nativeProviderMigration('Cloudflare D1'))db.exec(sql);
 const provider='Cloudflare D1',pin={provider,namespace:h('ns'),generation:h('generation'),authorityDigest:h('authority'),resourceDigest:h('resource'),epoch:'3',revision:'7',validFrom:Date.now()-1000,validThrough:Date.now()+45000,
  qualificationPlanDigest:h('plan'),exclusionInventoryDigest:h('excluded'),schemaDigest:h('schema'),admissionDigest:h('admission')};
 db.prepare('INSERT INTO ytmr_native_owner_binding VALUES(1,?,?,?)').run(pin.namespace,provider,pin.resourceDigest);db.exec("UPDATE "+GUARD+" SET phase='active',epoch=3,revision=7");
 const local=localWireTransport('d1',db);let batches=0,opens=0,allowed=true,signed=true;
 const cfg={provider,resourceDigest:pin.resourceDigest,binding:{withSession(mode){const s=local.withSession(mode);return {...s,async batch(commands){batches++;return s.batch(commands);}};}}};
 const k=keys(),other=keys();
 const nativeConfig={pin,verificationKey:k.pem,verificationKeyDigest:k.digest,readAdmission:r=>sign(signed?k:other,r),reserve:()=>allowed,openTransport:()=>{opens++;return cfg;}};
 return {provider,pin,db,k,nativeConfig,transport:cfg,allow:v=>allowed=v,signed:v=>signed=v,counters:()=>({batches,opens})};
}
test('default closed exact registry identity; legacy physical calls unchanged for PG and SQLite; no automatic scan or unauthorized second arg',async t=>{
 const names=['ytmr_devices_v1'];
 for(const provider of ['Neon','Supabase','Cloudflare D1','Turso']){
  let called=0;const api=operations(provider,async()=>{called++;return [[{name:names[0],bytes:'123'}]];});
  const closed=createStagedLogicalStorageRegistry({provider,operations:api});
  assert.equal(closed.api,api);await assert.rejects(closed.measureLogical(names));assert.equal(called,0);
  const actual=await closed.api.measureTableStorage(names);
  assert.deepEqual(actual,['Neon','Supabase'].includes(provider)?{supported:true,tables:[{name:names[0],bytes:'123'}]}:{supported:false,tables:[]});
 }
 const f=fixture(t),api=operations(f.provider,()=>assert.fail('legacy no query'));
 const staged=createStagedLogicalStorageRegistry({provider:f.provider,operations:api,mode:'isolated_native_v1',nativeConfig:f.nativeConfig});
 assert.deepEqual(Object.keys(staged.api).sort(),[...methods].sort());assert.deepEqual(await staged.api.measureTableStorage(names),{supported:false,tables:[]});
 await assert.rejects(staged.api.measureTableStorage(names,{logical:true}));assert.deepEqual(f.counters(),{batches:0,opens:0});
 assert.throws(()=>projectLogicalStorageForCloudManager({supported:false,tables:[],logicalStorage:{status:'completed'}}));
});
test('private explicit named logical lane uses exactly one signed bounded native SQLite batch, preserves physical unknown and no automatic fallback',async t=>{
 const f=fixture(t),api=operations(f.provider,()=>assert.fail('ordinary adapter must not be called'));
 const stage=createStagedLogicalStorageRegistry({provider:f.provider,operations:api,mode:'isolated_native_v1',nativeConfig:f.nativeConfig});
 const r=await stage.measureLogical(['ytmr_devices_v1']);
 assert.equal(r.supported,false);assert.deepEqual(r.tables,[]);assert.equal(r.physicalBytes,null);
 assert.equal(r.logicalStorage.status,'completed_logical_only');assert.equal(r.logicalStorage.nativeActionCompleted,true);assert.equal(r.logicalStorage.physicalCapabilityAvailable,false);
 assert.equal(r.logicalStorage.hostedActionVerified,false);assert.equal(r.logicalStorage.quotaSource,false);
 assert.equal(r.logicalStorage.tables[0].physicalBytes,null);assert.equal(r.logicalStorage.tables[0].quality,'exact_bounded_logical');
 assert.equal(projectLogicalStorageForCloudManager(r).logicalStorage,r.logicalStorage);
 assert.deepEqual(f.counters(),{batches:1,opens:1});await assert.rejects(stage.measureLogical(['ytmr_devices_v1']));
 f.signed(false);
 const denied=createStagedLogicalStorageRegistry({provider:f.provider,operations:api,mode:'isolated_native_v1',nativeConfig:f.nativeConfig});
 await assert.rejects(denied.measureLogical(['ytmr_devices_v1']));assert.deepEqual(f.counters(),{batches:1,opens:1});
 f.signed(true);f.allow(false);
 await assert.rejects(createStagedLogicalStorageRegistry({provider:f.provider,operations:api,mode:'isolated_native_v1',nativeConfig:f.nativeConfig}).measureLogical(['ytmr_devices_v1']));
 assert.deepEqual(f.counters(),{batches:1,opens:1});
});
test('signed retained passive snapshot lane has no transport or ordinary call, exact logical bytes and historical age; wrong pin, signature, expiry or changed data fail',async t=>{
 const f=fixture(t),captured=await createNativeProvider({provider:f.provider,...f.transport}).capture(f.pin,()=>true),before=f.counters(),k=f.k;
 const now=Date.now(),pin={provider:f.provider,namespace:f.pin.namespace,generation:f.pin.generation,authorityDigest:f.pin.authorityDigest,resourceDigest:f.pin.resourceDigest,
  epoch:f.pin.epoch,revision:f.pin.revision,index:'17',headDigest:h('head'),digest:captured.digest,observedAt:now,expiresAt:now+20000};
 const make=(p=pin,cap=captured,key=k)=>({pin:p,captured:cap,verificationKey:k.pem,verificationKeyDigest:k.digest,
  proof:sign(key,{version:1,kind:'ytmr-logical-storage-retained-checkpoint-v1',source:'independently_authenticated_retained_checkpoint',pin:p})});
 const api=operations(f.provider,()=>assert.fail('no ordinary query')),build=(retained,clock=()=>now)=>createStagedLogicalStorageRegistry({provider:f.provider,operations:api,mode:'retained_snapshot_v1',retained,clock});
 const r=await build(make()).measureLogical(['ytmr_devices_v1']);
 assert.equal(r.supported,false);assert.equal(r.logicalStorage.nativeActionCompleted,false);assert.equal(r.logicalStorage.source,'authenticated_retained_snapshot');
 assert.equal(r.logicalStorage.observedAt,now);assert.equal(r.logicalStorage.checkpointDigest,captured.digest);assert.equal(r.logicalStorage.hostedActionVerified,false);
 assert.deepEqual(f.counters(),before);
 assert.throws(()=>build(make(pin,captured,keys())));
 assert.throws(()=>build({...make(),pin:{...pin,digest:h('other')}}));
 await assert.rejects(build(make({...pin,digest:h('wrong signed digest')})).measureLogical(['ytmr_devices_v1']));
 await assert.rejects(build(make(pin,{...captured,count:captured.count+1})).measureLogical(['ytmr_devices_v1']));
 await assert.rejects(build(make(),()=>pin.expiresAt).measureLogical(['ytmr_devices_v1']));
 assert.deepEqual(f.counters(),before);
});
