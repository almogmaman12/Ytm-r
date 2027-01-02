'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createIsolatedSqliteLogicalMeasurement,measureRetainedLogicalTableBytes}=require('./cloud-sqlite-logical-table-measurement');
const {migration,schemas}=require('./cloud-portable'),{nativeProviderMigration,createNativeProvider}=require('./cloud-native-provider');
const {localWireTransport}=require('./cloud-local-named-wire-fixture'),{GUARD}=require('./cloud-sqlite-fence'),{operations}=require('./cloud-operations');
const h=x=>c.createHash('sha256').update(x).digest('hex');
function fixture(t,provider,seedCount=0){
 const dialect=provider==='Turso'?'turso':'d1',db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const {sql} of migration(undefined,dialect))db.exec(sql);
 const data=JSON.stringify({he:'בדיקה',emoji:'🙂'});
 for(let i=0;i<seedCount;i++)db.prepare('INSERT INTO ytmr_devices_v1(id,data) VALUES(?,?)').run(i===0?'abc':'dev'+i,data);
 for(const {sql} of nativeProviderMigration(provider))db.exec(sql);
 const pin={provider,namespace:h('namespace'),resourceDigest:h('resource'),generation:h('generation'),authorityDigest:h('authority'),qualificationPlanDigest:h('plan'),exclusionInventoryDigest:h('excluded'),schemaDigest:h('schema'),admissionDigest:h('admission'),epoch:'3',revision:'7',validFrom:Date.now()-1000,validThrough:Date.now()+45000};
 db.prepare('INSERT INTO ytmr_native_owner_binding VALUES(1,?,?,?)').run(pin.namespace,provider,pin.resourceDigest);
 db.exec("UPDATE "+GUARD+" SET phase='active',epoch=3,revision=7");
 const keys=c.generateKeyPairSync('ed25519'),other=c.generateKeyPairSync('ed25519');
 let mode='valid',allow=true,opened=0,requested=0,reserves=0;
 const local=localWireTransport(dialect,db);
 const transport=provider==='Cloudflare D1'?{binding:{withSession(m){
  const s=local.withSession(m);return {...s,async batch(x){requested++;return s.batch(x);}};
 }}}:{env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'synthetic'},fetchImpl:async(_,req)=>{
  requested++;const batch=JSON.parse(req.body).requests[0].batch;
  return Response.json({results:[{type:'ok',response:{type:'batch',result:await local(batch)}},{type:'ok'}]});
 }};
 const create=()=>createIsolatedSqliteLogicalMeasurement({pin,verificationKey:keys.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(keys.publicKey.export({type:'spki',format:'der'})),
  readAdmission:r=>{const body=JSON.stringify(mode==='wrong_scope'?{...r,scope:'production'}:r);return {body,signature:c.sign(null,Buffer.from(body),mode==='bad_key'?other.privateKey:keys.privateKey).toString('base64url')};},
  reserve:x=>{reserves++;assert.equal(x.maxLogicalSampleRows,x.appStatements*65);assert.equal(x.requests,1);return allow;},
  openTransport:()=>{opened++;return {provider,resourceDigest:pin.resourceDigest,...transport};}});
 return {db,pin,create,transport,counts:()=>({opened,requested,reserves}),mode:v=>mode=v,allow:v=>allow=v};
}
for(const provider of ['Cloudflare D1','Turso'])test(provider+' actual local native read fence and one bounded logical batch; Unicode bytes, cap lower bound, physical remains unknown',async t=>{
 const f=fixture(t,provider,1),data=JSON.stringify({he:'בדיקה',emoji:'🙂'});
 const before=await f.create().measure(['ytmr_devices_v1','ytmr_calendar_v1']);
 assert.equal(before.metric,'sqlite_cast_blob_payload_bytes');assert.equal(before.physicalBytes,null);
 assert.deepEqual(before.tables,[{name:'ytmr_devices_v1',logicalBytes:String(Buffer.byteLength('abc'+data)),rowsSampled:1,quality:'exact_bounded_logical',physicalBytes:null},{name:'ytmr_calendar_v1',logicalBytes:'0',rowsSampled:0,quality:'exact_bounded_logical',physicalBytes:null}]);
 assert.deepEqual(f.counts(),{opened:1,requested:1,reserves:1});
 const large=fixture(t,provider,81);
 const bounded=await large.create().measure(['ytmr_devices_v1']);assert.equal(bounded.tables[0].rowsSampled,65);assert.equal(bounded.tables[0].quality,'measured_logical_lower_bound');
 assert.equal(large.db.prepare('SELECT count(*) n FROM ytmr_devices_v1').get().n,81);
 assert.equal(f.db.prepare('SELECT epoch,revision FROM '+GUARD).get().revision,7);
 const physical=await operations(provider,()=>assert.fail('existing physical operation must stay zero-batch unsupported')).measureTableStorage(['ytmr_devices_v1']);assert.deepEqual(physical,{supported:false,tables:[]});
});
test('invalid table names, duplicate, signer, scope, quota denial never construct transport; wrong native floor refuses and no fallback',async t=>{
 const f=fixture(t,'Cloudflare D1');
 for(const names of [[],['ytmr_devices_v1','ytmr_devices_v1'],['x; DELETE FROM ytmr_devices_v1'],['sqlite_master'],Array(19).fill('ytmr_devices_v1')])await assert.rejects(f.create().measure(names));
 for(const mode of ['bad_key','wrong_scope']){f.mode(mode);await assert.rejects(f.create().measure(['ytmr_devices_v1']));}
 assert.deepEqual(f.counts(),{opened:0,requested:0,reserves:0});
 f.mode('valid');f.allow(false);await assert.rejects(f.create().measure(['ytmr_devices_v1']));assert.deepEqual(f.counts(),{opened:0,requested:0,reserves:1});
 f.allow(true);f.db.exec('UPDATE '+GUARD+' SET revision=8');const one=f.create();await assert.rejects(one.measure(['ytmr_devices_v1']));await assert.rejects(one.measure(['ytmr_devices_v1']));
 assert.deepEqual(f.counts(),{opened:1,requested:1,reserves:2});
});
test('passive integrity-checked existing checkpoint measures canonical UTF8 bytes without another native call; malformed or wrong digest denied',async t=>{
 const f=fixture(t,'Cloudflare D1',1);
 const cap=await createNativeProvider({provider:f.pin.provider,...f.transport}).capture(f.pin,()=>true);
 const before=f.counts(),r=measureRetainedLogicalTableBytes({captured:cap,expectedDigest:cap.digest,names:['ytmr_devices_v1']});
 const row=[...cap.rows.get('ytmr_devices_v1').values()][0].value;
 assert.deepEqual(r.tables,[{name:'ytmr_devices_v1',logicalBytes:String(Buffer.byteLength(JSON.stringify(row))),quality:'exact_snapshot_logical',rows:1,physicalBytes:null}]);
 assert.equal(r.nativeMeasurement,false);assert.equal(r.physicalBytes,null);assert.deepEqual(f.counts(),before);
 assert.throws(()=>measureRetainedLogicalTableBytes({captured:cap,expectedDigest:h('other'),names:['ytmr_devices_v1']}));
 assert.throws(()=>measureRetainedLogicalTableBytes({captured:{...cap,count:cap.count+1},expectedDigest:cap.digest,names:['ytmr_devices_v1']}));
});
