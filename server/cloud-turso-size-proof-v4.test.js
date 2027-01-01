'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{createHash}=require('node:crypto');
const {codec}=require('./cloud-manager');
const {TABLE,DDL}=require('./cloud-turso-app-proof');
const {TABLE_V2,DDL_V2}=require('./cloud-turso-app-proof-v2');
const {TABLE_V3,DDL_V3}=require('./cloud-turso-config-proof-v3');
const {createSizeConfigurationProofV4,TABLE_V4,allowedProofBatch}=require('./cloud-turso-size-proof-v4');
const {createTursoSizeV4Admin,safeReport}=require('./cloud-turso-size-v4-admin');
const at=1700000000000,now=()=>at,ids=['1','2','3','4'].map(x=>x.repeat(32)),url='synthetic',scope=createHash('sha256').update(url).digest('hex'),crypt=codec(Buffer.alloc(32,7));
const base={status:'blocked',reason:'test_database_configuration_unconfirmed',cleanup:'verified',batches:0,eligible:false,attempted:true,checkedAt:at-3000};
const bad={endpointStatus:'available',sizeSyntax:'invalid',sizeWithinTestLimit:'unconfirmed',allowAttach:'absent',blockReads:'false',blockWrites:'false',deleteProtection:'false'};
const prior3={...base,checkedAt:at-1000,kind:'configuration_only',applicationCertified:false,candidateConfiguration:bad,configurationRepair:{initial:bad,stage:'patch_unconfirmed',patchStatus:'unknown'}};
const good={...bad,sizeSyntax:'units',sizeWithinTestLimit:'within',allowAttach:'false'},json={httpStatus:200,kind:'json'};
const result={status:'verified',cleanup:'verified',batches:0,eligible:false,candidateConfiguration:good,configurationRepair:{stage:'not_needed',initial:good},managementEvidence:{create:json,initialConfiguration:json}};
function fixture(t,changes={},outcome=result){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(DDL+';'+DDL_V2+';'+DDL_V3);
 const insert=(table,id,data,aad)=>{const payload=crypt.seal(JSON.stringify(data),aad+':'+id);db.prepare('INSERT INTO '+table+' VALUES (1,?,?,?)').run(id,'blocked',payload);return createHash('sha256').update(JSON.stringify([id,'blocked',payload])).digest('hex');};
 const b1=insert(TABLE,ids[0],base,'ytmr-isolated-app-v1:'+scope);
 const b2=insert(TABLE_V2,ids[1],{...base,checkedAt:at-2000,candidateConfiguration:bad},'ytmr-isolated-app-v2:'+scope+':'+b1);
 insert(TABLE_V3,ids[2],{...prior3,...changes},'ytmr-isolated-config-v3:'+scope+':'+b1+':'+b2);
 let count=0;
 const run=async batch=>{assert(allowedProofBatch(batch,false));db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(x=>db.prepare(x.sql).all(...x.params));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}};
 const options={run,scope,codec:crypt,budget:()=>true,now,makeLifecycle:claim=>({validate:async()=>{count++;assert(await claim({operation:'turso-isolated-v4-size-configuration',attemptId:ids[3]}));if(outcome===null)throw Error('lost');return outcome;}})};
 return {db,run,options,count:()=>count,make:(o={})=>createSizeConfigurationProofV4({...options,...o})};
}
test('V4 requires exact authenticated V3 terminal configuration failure and stores separate one-shot receipt without modifying prior rows',async t=>{
 const f=fixture(t);const old=[TABLE,TABLE_V2,TABLE_V3].map(k=>f.db.prepare('SELECT * FROM '+k).get());
 assert.equal((await f.make().check()).reason,'explicit_size_v4_opt_in_required');assert.equal(f.count(),0);
 const r=await f.make({allowConfigurationV4:true}).check();assert.equal(r.status,'verified');assert.equal(r.applicationCertified,false);assert.equal(r.eligible,false);
 assert.deepEqual(await f.make().stored(),r);assert.deepEqual(await f.make({allowConfigurationV4:true}).check(),r);assert.equal(f.count(),1);
 assert.deepEqual([TABLE,TABLE_V2,TABLE_V3].map(k=>f.db.prepare('SELECT * FROM '+k).get()),old);
 for(const changes of [{cleanup:'unconfirmed'},{batches:1},{reason:'other'},{applicationCertified:true},{kind:'other'},{configurationRepair:{initial:bad,stage:'patch_unconfirmed',patchStatus:'denied'}},{configurationRepair:{initial:bad,stage:'readback_unconfirmed',patchStatus:'unknown'}},{candidateConfiguration:{...bad,allowAttach:'false'}},{checkedAt:at-4000}]){
  const x=fixture(t,changes);assert.equal((await x.make({allowConfigurationV4:true}).check()).reason,'v3_size_retry_not_qualified');assert.equal(x.count(),0);
 }
});
test('V4 never certifies missing attachment despite cap proof; lost claim outcomes remain non-retryable',async t=>{
 const partial={...result,status:'blocked',reason:'attachment_control_unconfirmed',candidateConfiguration:{...good,allowAttach:'absent'}};
 const f=fixture(t,{},partial);const r=await f.make({allowConfigurationV4:true}).check();assert.equal(r.status,'blocked');assert.equal(safeReport(r).sizeCapVerified,true);assert.equal(safeReport(r).attachmentVerified,false);assert.equal(safeReport(r).applicationCertified,false);
 const forged=fixture(t,{}, {...partial,status:'verified'});assert.equal((await forged.make({allowConfigurationV4:true}).check()).reason,'configuration_proof_unconfirmed');
 const lost=fixture(t,{},null);assert.equal((await lost.make({allowConfigurationV4:true}).check()).reason,'proof_unconfirmed');assert.equal((await lost.make({allowConfigurationV4:true}).check()).reason,'previous_probe_unconfirmed');assert.equal(lost.count(),1);
});
test('V4 final settlement same atomic prior and exact marker guards reject schema/trigger/row tampering',async t=>{
 for(const mode of ['trigger','payload','prior','schema','foreign_key']){
  const f=fixture(t);f.db.exec('CREATE TABLE fixture_effect (x INTEGER)');
  const r=await f.make({allowConfigurationV4:true,makeLifecycle:claim=>({validate:async()=>{
   assert(await claim({operation:'turso-isolated-v4-size-configuration',attemptId:ids[3]}));
   if(mode==='trigger')f.db.exec('CREATE TRIGGER fixture_effect_trigger AFTER UPDATE ON '+TABLE_V4+' BEGIN INSERT INTO fixture_effect VALUES (1); END');
   if(mode==='payload')f.db.exec("UPDATE "+TABLE_V4+" SET payload='tampered'");
   if(mode==='prior')f.db.exec("UPDATE "+TABLE_V3+" SET payload='tampered'");
   if(mode==='schema')f.db.exec('ALTER TABLE '+TABLE_V4+' ADD COLUMN tampered TEXT');
   if(mode==='foreign_key')f.db.exec('CREATE TABLE fixture_child(id INTEGER REFERENCES '+TABLE_V4+'(id))');
   return result;
  }})}).check();
  assert.equal(r.status,'blocked',mode);assert.equal(f.db.prepare('SELECT state FROM '+TABLE_V4).get().state,'running',mode);assert.equal(f.db.prepare('SELECT count(*) AS n FROM fixture_effect').get().n,0,mode);
 }
});
test('V4 admin actual durable receipts, explicit default-off+deadline, read-only report and sanitized diagnostics',async t=>{
 const f=fixture(t);let used=0,meta=0,life=0,logs=[];
 const store={configured:true,info:()=>({limit:100,used,blockedUntil:0}),run:async fn=>{used++;return fn();}};
 const opts={store,crypt,now,metadata:async()=>{meta++;return {readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:at};},makeAtomic:()=>f.run,
  makeLifecycle:(env,o)=>{life++;return f.options.makeLifecycle(o.claimAttempt);},log:(...x)=>logs.push(x)};
 for(const flags of [{},{CLOUD_TURSO_SIZE_V4_TEST:'1'},{CLOUD_TURSO_SIZE_V4_TEST:'1',CLOUD_TURSO_CONFIG_V3_TEST:'1'},{CLOUD_TURSO_SIZE_V4_TEST:'1',CLOUD_TURSO_SIZE_V4_REPORT:'1'}])assert.notEqual((await createTursoSizeV4Admin({...opts,env:{TURSO_DATABASE_URL:url,...flags}}).run()).status,'verified');
 assert.equal(meta+used+life,0);
 const launch={TURSO_DATABASE_URL:url,CLOUD_TURSO_SIZE_V4_TEST:'1',CLOUD_TURSO_SIZE_V4_AUTHORIZED_UNTIL:String(at+60000)};
 const r=await createTursoSizeV4Admin({...opts,env:launch}).run();assert.equal(r.status,'verified');assert.equal(r.applicationCertified,false);assert.equal(life,1);assert.equal(used,7);
 assert.deepEqual(await createTursoSizeV4Admin({...opts,env:{TURSO_DATABASE_URL:url,CLOUD_TURSO_SIZE_V4_REPORT:'1'}}).run(),r);assert.equal(life,1);assert.equal(used,10);
 const unsafe=safeReport({status:'blocked',managementEvidence:{patch:{httpStatus:'secret',kind:'secret',body:'secret'},readback:{httpStatus:500,kind:'http_error',raw:'secret'}}});assert.doesNotMatch(JSON.stringify(unsafe),/secret/);assert.deepEqual(unsafe.managementEvidence.patch,{httpStatus:null,kind:'unknown'});
});

test('V4 actual startup entry remains default off, blocked config gates, and V4 has exclusive admin precedence',()=>{
 const fs=require('node:fs'),s=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const a=s.indexOf('  let adminQualificationStarted=false;'),b=s.indexOf('  async function start(){',a);assert(a>=0&&b>a);
 const build=new Function('deps',`const {databaseRouter,shuttingDown,process,console,cloudManager}=deps;${s.slice(a,b)}return maybeRunIsolatedTursoAdmin;`);
 for(const [env,expected] of [[{},null],[{CLOUD_TURSO_SIZE_V4_TEST:'true'},null],[{CLOUD_TURSO_SIZE_V4_TEST:'1'},'v4'],[{CLOUD_TURSO_SIZE_V4_REPORT:'1'},'v4'],[{CLOUD_TURSO_CONFIG_V3_TEST:'1',CLOUD_TURSO_SIZE_V4_TEST:'1'},'v4'],[{CLOUD_TURSO_CONFIG_V3_REPORT:'1'},'v3'],[{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'},'v2']]){
  for(const blocked of [false,true]){let calls=[];const start=build({databaseRouter:{configurationBlocked:blocked},shuttingDown:false,process:{env},console:{warn(){}},cloudManager:{runIsolatedTursoV2:async()=>calls.push('v2'),runIsolatedTursoConfigV3:async()=>calls.push('v3'),runIsolatedTursoSizeV4:async()=>calls.push('v4')}});start();start();assert.deepEqual(calls,expected&&!blocked?[expected]:[]);}
 }
});
test('V4 monotonic expiry or wall regression revokes subsequent provider mutation permissions permanently',async()=>{
 for(const mode of ['expiry','wall','monotonic']){
  let mono=10000,wall=at;
  const env={TURSO_DATABASE_URL:url,CLOUD_TURSO_SIZE_V4_TEST:'1',CLOUD_TURSO_SIZE_V4_AUTHORIZED_UNTIL:String(at+60000)};
  const opts={env,crypt,now:()=>wall,monotonicNow:()=>mono,store:{configured:true,info:()=>({limit:100,used:0,blockedUntil:0})},
   metadata:async()=>({readyForIsolatedCheck:true,plan:'free',overages:'disabled',accountScopeVerified:true,checkedAt:wall}),makeAtomic:()=>async()=>[],
   makeLifecycle:(env,o)=>o,makeProof:o=>({check:async()=>{const l=o.makeLifecycle(async()=>true);assert(await l.claimAttempt({}));assert(l.permitMutation());if(mode==='expiry')mono+=60000;if(mode==='wall')wall--;if(mode==='monotonic')mono--;assert(!l.permitMutation());mono=10001;wall=at+1;assert(!l.permitMutation());return {status:'blocked',reason:'authorization_window_invalid'};}}),log:()=>{}};
  assert.equal((await createTursoSizeV4Admin(opts).run()).reason,'authorization_window_invalid');
 }
});
