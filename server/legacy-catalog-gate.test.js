'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {createLegacyCatalogGate}=require('./legacy-catalog-gate'),{recoveryState,createRecoveryDemand}=require('./relay-recovery');
const fails=code=>e=>e.code===code&&!e.message.includes('secret');
const drain=()=>new Promise(resolve=>setImmediate(resolve));

test('legacy catalog gate does not dispatch before explicit demand, deduplicates verification and rejects unreadable/malformed results',async()=>{
 let calls=0,finish,verifyArgs;
 const raw=async(sql,params)=>{calls++;verifyArgs=[sql,params];return new Promise(resolve=>{finish=resolve;});};
 const gate=createLegacyCatalogGate(raw);assert.equal(gate.status(),null);
 await assert.rejects(gate.query('SELECT private'),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(calls,0);
 const a=gate.verify(),b=gate.verify();assert.equal(a,b);await drain();assert.equal(calls,1);
 assert.match(verifyArgs[0],/^SELECT CASE WHEN/);assert.doesNotMatch(verifyArgs[0],/FOR UPDATE|INSERT INTO|DELETE FROM|CREATE TABLE|SELECT \*/i);assert.deepEqual(verifyArgs[1],[]);
 await assert.rejects(gate.query('SELECT private'),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(calls,1);
 finish([{status:'clear'}]);assert.equal(await a,true);await drain();assert.equal(await gate.verify(),true);assert.equal(calls,1);assert.equal(gate.status(),null);
 for(const bad of [[],null,[{status:'clear'},{status:'clear'}],[{status:'clear',extra:'x'}],[{status:true}],[{guard_present:false}],[{status:'unknown'}]]){
  let reads=0;const x=createLegacyCatalogGate(async()=>{reads++;return bad;});await assert.rejects(x.verify(),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(x.status().phase,'degraded');await assert.rejects(x.query('CREATE TABLE forbidden(id int)'),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(reads,1);
 }
 const x=createLegacyCatalogGate(async()=>{throw Error('secret provider unavailable');});await assert.rejects(x.verify(),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.doesNotMatch(JSON.stringify(x.status()),/secret/i);
});

test('timeout cannot authorize a late clear catalog reply or overlap transport attempts',async()=>{
 let count=0,finish;
 const gate=createLegacyCatalogGate(async()=>{count++;if(count===1)return new Promise(resolve=>{finish=resolve;});return [{status:'clear'}];},{timeoutMs:10});
 await assert.rejects(gate.verify(),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(count,1);
 await assert.rejects(gate.verify(),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(count,1);
 finish([{status:'clear'}]);await drain();await assert.rejects(gate.query('SELECT forbidden'),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(count,1);
 assert.equal(await gate.verify(),true);assert.equal(count,2);
});

test('actual local PostgreSQL catalogs detect each exact writer artifact, not legacy cache/backup or similarly named objects',async t=>{
 const db=new PGlite();t.after(()=>db.close());let rawCalls=0;
 const raw=async(sql,params)=>{rawCalls++;return (await db.query(sql,params)).rows;};
 // Fixture simulates ordinary legacy application and storage adjunct tables;
 // a D1 witness name alone and similarly named backup objects are not fences.
 await db.exec("CREATE TABLE ytmr_ops_prefs_v1(scope text PRIMARY KEY,data jsonb); CREATE TABLE ytmr_layout_replica_v1(id text PRIMARY KEY,payload text); CREATE TABLE ytmr_writer_v1(id int); CREATE TABLE ytmr_writer_guard_backup(id int); CREATE FUNCTION ytmr_guard_write_backup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$; CREATE TRIGGER ytmr_fence_backup BEFORE INSERT ON ytmr_writer_guard_backup FOR EACH ROW EXECUTE FUNCTION ytmr_guard_write_backup(); CREATE SCHEMA alternate;");
 const legacy=createLegacyCatalogGate(raw);assert.equal(await legacy.verify(),true);assert.equal(rawCalls,1);assert.deepEqual(await legacy.query("SELECT count(*)::text AS n FROM ytmr_ops_prefs_v1"),[{n:'0'}]);
 assert.equal(await legacy.verify(),true);assert.equal(rawCalls,2);
 const artifacts=[
   ['CREATE TABLE alternate.ytmr_writer_guard(id int)','DROP TABLE alternate.ytmr_writer_guard'],
   ['CREATE TABLE alternate.ytmr_portable_writer_guard_v1(id int)','DROP TABLE alternate.ytmr_portable_writer_guard_v1'],
   ['CREATE TABLE alternate.ytmr_portable_writer_ticket_v1(id int)','DROP TABLE alternate.ytmr_portable_writer_ticket_v1'],
   ["CREATE FUNCTION alternate.ytmr_guard_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$",'DROP FUNCTION alternate.ytmr_guard_write()'],
   ['CREATE TRIGGER ytmr_fence BEFORE INSERT ON ytmr_writer_guard_backup FOR EACH ROW EXECUTE FUNCTION ytmr_guard_write_backup()','DROP TRIGGER ytmr_fence ON ytmr_writer_guard_backup'],
 ];
 for(const [create,drop] of artifacts){
  await db.exec(create);const gate=createLegacyCatalogGate(raw),before=rawCalls;
  await assert.rejects(gate.verify(),fails('LEGACY_AUTHORITY_PRESENT'));assert.equal(rawCalls,before+1);assert.equal(gate.status().failure.code,'LEGACY_AUTHORITY_PRESENT');
  await assert.rejects(gate.query('SELECT private'),fails('LEGACY_AUTHORITY_PRESENT'));assert.equal(rawCalls,before+1);
  await db.exec(drop); // a previously observed guard cannot be forgotten in this process.
  await assert.rejects(gate.verify(),fails('LEGACY_AUTHORITY_PRESENT'));assert.equal(rawCalls,before+1);
 }
 const after=createLegacyCatalogGate(raw);assert.equal(await after.verify(),true);
});

test('actual relay startup gates raw legacy service initialization and defers explicit admin until genuine demand and proof',async()=>{
 const source=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const start=source.indexOf('  let adminQualificationStarted=false;'),end=source.indexOf('  // Bind immediately.',start);assert.ok(start>=0&&end>start);
 const make=new Function('deps',`return async()=>{let shuttingDown=false,databaseReady=false;const {databaseRouter,legacyCatalog,startup,createRecoveryDemand,cloudManager,initializeLegacyRelayServices,console,setTimeout,process,cloudQuery,cloudDevices,cloudCalendar,listening,aiShares,companionBackup,activity,system,ops,primaryLayout,devices,degradedPlayback,cloudProbes}=deps;${source.slice(start,end)};recoveryDemand.note();await startWhenReady();return {databaseReady};}`);
 for(const outcome of ['clear','guard_present','unconfirmed']){
  let calls=0,prepare=0,init=0,refresh=0,admin=0,retry=0,normal=0;const sequence=[];
  const gate=createLegacyCatalogGate(async sql=>{calls++;if(sql.startsWith('SELECT CASE WHEN')){sequence.push('catalog');if(outcome==='unconfirmed')throw Error('secret denied');return [{status:outcome}];}sequence.push('service');return [];});
  await assert.rejects(gate.query('SELECT private'),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(calls,0);
  const startup=recoveryState();startup.idle();
  const deps={databaseRouter:null,legacyCatalog:gate,startup,createRecoveryDemand,cloudManager:{prepare:async()=>{prepare++;},start:()=>{},recoveryQuota:()=>null,refreshRecovery:async()=>{refresh++;throw Error('Unexpected refresh');},runIsolatedTursoV2:async()=>{admin++;sequence.push('admin');}},initializeLegacyRelayServices:async()=>{init++;await gate.query('SELECT fixture service');},console:{log(){},warn(){},error(){}},setTimeout:()=>{retry++;return 1;},process:{env:{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'},exit(){throw Error('Server would exit');}},cloudQuery:gate.query,cloudDevices:{},cloudCalendar:{},listening:{},aiShares:{},companionBackup:{},activity:{mode:'neon'},system:{},ops:{mode:'neon'},primaryLayout:{},devices:new Map(),degradedPlayback:{closeAll(){normal++;}},cloudProbes:{probe:async()=>({providers:[]})}};
  const result=await make(deps)();
  if(outcome==='clear'){assert.deepEqual(result,{databaseReady:true});assert.deepEqual(sequence,['catalog','service','admin']);assert.equal(calls,2);assert.equal(init,1);assert.equal(admin,1);assert.equal(normal,1);assert.equal(retry,0);assert.equal(startup.publicStatus(true,null,null).state,'ready');}
  else{assert.deepEqual(result,{databaseReady:false});assert.deepEqual(sequence,['catalog']);assert.equal(calls,1);assert.equal(init+admin+normal,0);assert.equal(retry,1);assert.equal(startup.publicStatus(false,gate.status(),null).state,'degraded');await assert.rejects(gate.query('SELECT private'));assert.equal(calls,1);}
  assert.equal(prepare+refresh,0);
 }
});

test('actual raw legacy selection and liveness/status handlers never wake the database before genuine demand',async()=>{
 const source=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const a=source.indexOf('const legacyDatabaseUrl='),b=source.indexOf('const startup=',a);assert.ok(a>=0&&b>a);
 const rawStart=source.indexOf('const rawQuery=databaseRouter?'),rawEnd=source.indexOf('const {ops,system}',rawStart);assert.ok(rawStart>=0&&rawEnd>rawStart);
 const build=new Function('databaseRouter','process','neonQuery','require',source.slice(a,b)+source.slice(rawStart,rawEnd)+'return {legacyCatalog,rawQuery,databaseReady,rawNamedOps};');
 let constructed=0,queries=0;const cfg=build(null,{env:{DATABASE_URL:'synthetic-fixture'}},url=>{assert.equal(url,'synthetic-fixture');constructed++;return async sql=>{queries++;assert.match(sql,/^SELECT CASE WHEN/);return [{status:'guard_present'}];};},require);
 assert.equal(cfg.databaseReady,false);assert.equal(cfg.rawNamedOps,null);assert.equal(constructed+queries,0);
 await assert.rejects(cfg.rawQuery('SELECT private'),fails('LEGACY_CATALOG_UNCONFIRMED'));assert.equal(constructed+queries,0);
 const statusStart=source.indexOf('function relayAvailability(){'),statusEnd=source.indexOf('const rawQuery=',statusStart);
 const httpStart=source.indexOf('let lastLivenessLog=0;'),httpEnd=source.indexOf("  if(pathname==='/release-notes.json')",httpStart);
 const makeHttp=new Function('deps',`const {databaseRouter,legacyCatalog,databaseReady,startup,cloudManager,plain,console,SECURITY_HEADERS}=deps;${source.slice(statusStart,statusEnd)}${source.slice(httpStart,httpEnd)}\n}\nreturn handleHttp;`);
 const startup=recoveryState();startup.idle();const handler=makeHttp({databaseRouter:null,legacyCatalog:cfg.legacyCatalog,databaseReady:false,startup,cloudManager:{recoveryQuota:()=>null},plain:(res,code,body,headers)=>{res.writeHead(code,headers);res.end(body);},console:{log(){}},SECURITY_HEADERS:{}});
 function req(url){const res={writeHead(code,headers){this.code=code;this.headers=headers;},end(body){this.body=body;}};handler({method:'GET',url},res);return res;}
 assert.equal(req('/livez').code,200);assert.deepEqual(JSON.parse(req('/relay-status.json').body),{state:'idle',retryAfterSeconds:10});assert.equal(req('/healthz').code,503);assert.equal(constructed+queries,0);
 await assert.rejects(cfg.legacyCatalog.verify(),fails('LEGACY_AUTHORITY_PRESENT'));assert.equal(constructed,1);assert.equal(queries,1);
 assert.equal(req('/livez').code,200);assert.deepEqual(JSON.parse(req('/relay-status.json').body),{state:'degraded',retryAfterSeconds:10});assert.equal(req('/healthz').body,'degraded');assert.equal(queries,1);
 await assert.rejects(cfg.rawQuery('SELECT private'),fails('LEGACY_AUTHORITY_PRESENT'));assert.equal(queries,1);
 const memory=build(null,{env:{}},()=>{throw Error('Unexpected memory transport');},require);assert.equal(memory.legacyCatalog,null);assert.equal(memory.rawQuery,null);assert.equal(memory.databaseReady,true);
});
