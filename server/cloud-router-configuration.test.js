'use strict';
// Isolated constructor/startup checks, never connect to a real provider.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const pg=require('pg'),originalPool=pg.Pool;
let poolConstructed=0,poolConnections=0,network=0;
class FixturePool {
  constructor(){poolConstructed++;}
  on(){}
  async connect(){poolConnections++;throw Error('Unexpected provider connection');}
}
pg.Pool=FixturePool;
const {createRouter,isUnconfirmedMutation}=require('./cloud-router');
pg.Pool=originalPool;
const {storage}=require('./cloud-storage'),{methods}=require('./cloud-named-dispatch'),{recoveryState,createRecoveryDemand}=require('./relay-recovery');
const synthetic='postgres://synthetic:secret-fixture@fixture.neon.tech/db';
const replica='postgres://ytmr_live.abcdefghijklmnopqrst:secret-replica@aw-0-us-east-1.pooler.supabase.com/db';
const witness={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'12345678-1234-4234-8234-123456789abc',CLOUDFLARE_API_TOKEN:'secret-witness-fixture'};
const full={DATABASE_URL:synthetic,SUPABASE_REPLICA_DATABASE_URL:replica,...witness};
const failFetch=async()=>{network++;throw Error('Unexpected provider fetch');};
const build=env=>{const original=globalThis.fetch;globalThis.fetch=failFetch;try{return createRouter(env,storage(env,failFetch,Date.now),()=>false);}finally{globalThis.fetch=original;}};
const noIO=()=>assert.equal(network+poolConnections,0);

test('legacy storage adjuncts alone never force a multi-cloud router',()=>{
 for(const env of [{},{DATABASE_URL:synthetic},{DATABASE_URL:synthetic,SUPABASE_DATABASE_URL:replica},{DATABASE_URL:synthetic,SUPABASE_BACKUP_DATABASE_URL:replica},{DATABASE_URL:synthetic,...witness,UPSTASH_REDIS_REST_URL:'https://fixture.upstash.io',UPSTASH_REDIS_REST_TOKEN:'synthetic',CLOUDFLARE_KV_NAMESPACE_ID:'b'.repeat(32),TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'synthetic',SUPABASE_BACKUP_DATABASE_URL:replica,CLOUD_BACKUP_KEY:'synthetic'},{DATABASE_URL:synthetic,SUPABASE_DATABASE_URL:replica,CLOUD_REQUIRE_ROUTER:'0',CLOUD_PORTABLE_SHADOW_TURSO:'0'}])assert.equal(build(env),null);
 noIO();assert.equal(poolConstructed,0);
});

test('explicit independent authority cutover cannot construct any legacy pool, witness, raw fallback or named writer after restart',async()=>{
 const before=poolConstructed;
 for(const credentials of [{},{DATABASE_URL:synthetic},full]){
  const env={...credentials,CLOUD_AUTHORITY_MODE:'independent_required'};
  for(let reboot=0;reboot<2;reboot++){
   const r=build(env),s=r.status();
   assert.equal(r.configurationBlocked,true);assert.equal(r.uncertain(),true);
   assert.equal(s.failure.code,'INDEPENDENT_AUTHORITY_UNQUALIFIED');assert.equal(s.primary,null);assert.equal(s.replication.ready,false);
   assert.deepEqual(await r.requestPromotion({confirmation:true}),{status:'blocked',reason:'independent_authority_unqualified'});
   await assert.rejects(r.init(),e=>e.code==='INDEPENDENT_AUTHORITY_UNQUALIFIED');
   await assert.rejects(r.query('SELECT 1'),e=>e.code==='INDEPENDENT_AUTHORITY_UNQUALIFIED');
   await assert.rejects(r.named().savePreferences({}),e=>e.code==='INDEPENDENT_AUTHORITY_UNQUALIFIED');
  }
 }
 for(const value of ['',undefined,'typo','automatic','independent'])assert.equal(build({...full,CLOUD_AUTHORITY_MODE:value}).status().failure.code,'ROUTER_CONFIGURATION_INVALID');
 assert.equal(poolConstructed,before);noIO();
 assert.equal(build({DATABASE_URL:synthetic,CLOUD_AUTHORITY_MODE:'legacy'}),null);
 const normal=build({...full,CLOUD_AUTHORITY_MODE:'legacy'});assert.equal(normal.configurationBlocked,undefined);normal.stopBackground();noIO();
});

test('explicit partial, malformed and unavailable constructor configurations fail closed without data-plane calls',async()=>{
 const invalid=[
  [{...full,DATABASE_URL:''},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{...full,SUPABASE_REPLICA_DATABASE_URL:''},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{DATABASE_URL:synthetic,CLOUD_REQUIRE_ROUTER:'1',...witness},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{DATABASE_URL:synthetic,SUPABASE_USAGE_PROJECT_REF:'abcdefghijklmnopqrst',...witness},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{DATABASE_URL:synthetic,CLOUD_PORTABLE_SHADOW_TURSO:'1',...witness},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{DATABASE_URL:synthetic,CLOUD_PORTABLE_SHADOW_BOOTSTRAP:'1'},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{...full,CLOUDFLARE_API_TOKEN:''},'ROUTER_CONFIGURATION_INCOMPLETE'],
  [{...full,CLOUDFLARE_D1_DATABASE_ID:'invalid'},'ROUTER_CONFIGURATION_INVALID'],
  [{...full,DATABASE_URL:'invalid-secret-neon'},'ROUTER_CONFIGURATION_INVALID'],
  [{...full,SUPABASE_REPLICA_DATABASE_URL:'invalid-secret-replica'},'ROUTER_CONFIGURATION_INVALID'],
  [{...full,SUPABASE_REPLICA_DATABASE_URL:'postgres://wrong:secret@aw-0-us-east-1.pooler.supabase.com/db'},'ROUTER_CONFIGURATION_INVALID'],
 ];
 for(const [env,code] of invalid){
  const r=build(env);assert.equal(r.configurationBlocked,true);assert.equal(r.uncertain(),true);
  const s=r.status();assert.equal(s.failure.code,code);assert.equal(s.phase,'degraded');assert.equal(s.replication.ready,false);assert.equal(s.primary,null);assert.equal(s.manualPromotion.eligible,false);assert.doesNotMatch(JSON.stringify(s),/secret|fixture\.neon|abcdefghijklmnopqrst|12345678/i);
  const fails=e=>e.code===code&&!isUnconfirmedMutation(e)&&!e.message.includes('secret');
  await assert.rejects(r.init(),fails);await assert.rejects(r.query('SELECT 1'),fails);await assert.rejects(r.batch([{sql:'UPDATE forbidden',params:[]}]),fails);
  let tracking=0;const named=r.named(()=>{tracking++;throw Error('Unexpected named dispatch');});
  assert.deepEqual(Object.keys(named).sort(),[...methods].sort());assert.equal(methods.length,68);
  for(const name of methods)await assert.rejects(named[name](new Proxy({},{get(){throw Error('Unexpected argument inspection');}})),fails);
  assert.equal(tracking,0);assert.deepEqual(await r.requestPromotion({confirmation:true}),{status:'blocked',reason:s.replication.reason});
  assert.equal(await r.standbySnapshot(()=>{throw Error('Unexpected exporter');}),null);assert.equal(await r.portableSnapshot(()=>{throw Error('Unexpected exporter');}),null);assert.equal(await r.confirmSeal({}),false);assert.equal(await r.confirmShadowSeal({}),false);
  r.start();await r.tick();r.stopBackground();assert.equal(r.uncertain(),true);
  const observed=r.routeObservation();assert.equal(observed.totalNamedOperations,68);assert.equal(observed.routes.rawQuery.otherRejected,1);assert.equal(observed.routes.rawBatch.otherRejected,1);assert.equal(observed.routes.named.otherRejected,68);assert.equal(observed.distinctNamedOperations,68);assert.equal(observed.durableJournalAck,false);noIO();
 }
 // A fully valid synthetic configuration still constructs the normal lazy
 // router with the existing real constructor code, not the blocked facade.
 const normal=build(full);assert.equal(normal.configurationBlocked,undefined);assert.equal(normal.uncertain(),true);assert.equal(normal.status().phase,'starting');assert.equal(normal.status().selection.activePolicy,'intelligent');noIO();normal.stopBackground();
});

test('actual server raw selection and lazy startup stay fenced under explicit configuration failure',async()=>{
 const source=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const env={DATABASE_URL:synthetic,CLOUD_REQUIRE_ROUTER:'1',...witness};const databaseRouter=build(env);
 let raw=0,initialized=0,refresh=0,retry=0,prepared=0;
 const rawStart=source.indexOf('const rawQuery=databaseRouter?');const rawEnd=source.indexOf('const {ops,system}',rawStart);assert.ok(rawStart>=0&&rawEnd>rawStart);
 const makeRaw=new Function('databaseRouter','legacyCatalog',source.slice(rawStart,rawEnd)+'return {rawQuery,rawNamedOps};');
 const selected=makeRaw(databaseRouter,null);
 await assert.rejects(selected.rawQuery('SELECT 1'),/configuration unavailable/);await assert.rejects(selected.rawNamedOps.loadLayout('a'.repeat(64)),/configuration unavailable/);assert.equal(raw,0);
 const legacy=makeRaw(null,{query:async()=>{raw++;return [];}});assert.equal(raw,0);assert.deepEqual(await legacy.rawQuery('SELECT 1'),[]);assert.equal(raw,1);assert.equal(legacy.rawNamedOps,null);
 // Execute the exact startup functions with no IO and real recovery-state
 // classification; initialization must halt before any service bootstrap.
 const start=source.indexOf('  async function start(){'),end=source.indexOf('  // Bind immediately.',start);assert.ok(start>=0&&end>start);
 const run=new Function('deps',`return async()=>{let shuttingDown=false,databaseReady=false;const {databaseRouter,legacyCatalog,startup,createRecoveryDemand,cloudManager,initializeLegacyRelayServices,console,setTimeout,process}=deps;${source.slice(start,end)};recoveryDemand.note();await startWhenReady();return {databaseReady};}`);
 const startup=recoveryState();const result=await run({databaseRouter,legacyCatalog:null,startup,createRecoveryDemand,cloudManager:{prepare:async()=>{prepared++;},recoveryQuota:()=>null,refreshRecovery:async()=>{refresh++;throw Error('Unexpected provider refresh');}},initializeLegacyRelayServices:async()=>{initialized++;},console:{log(){},warn(){},error(){}},setTimeout:()=>{retry++;return 1;},process:{exit(){throw Error('Server would exit');}}})();
 assert.deepEqual(result,{databaseReady:false});assert.equal(initialized+prepared+refresh,0);assert.equal(retry,1);assert.equal(startup.publicStatus(false,databaseRouter.status(),null).state,'degraded');noIO();
});

test('actual protected upgrade path allows only isolated direct-code challenge, not normal or paired sessions',async()=>{
 const {createDegradedPlayback}=require('./degraded-playback'),{EventEmitter}=require('node:events');
 const source=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const start=source.indexOf("server.on('upgrade',"),end=source.indexOf("wss.on('connection',",start);assert.ok(start>=0&&end>start);
 const guarded=require('./legacy-catalog-gate').createLegacyCatalogGate(async()=>[{status:'guard_present'}]);await assert.rejects(guarded.verify());
 for(const {databaseRouter,legacyCatalog} of [{databaseRouter:build({DATABASE_URL:synthetic,CLOUD_REQUIRE_ROUTER:'1'}),legacyCatalog:null},{databaseRouter:null,legacyCatalog:guarded}]){
 let upgrade,normal=0,init=0,failedProof=0;const rejects=[],protectedSockets=[];
 const degradedPlayback=createDegradedPlayback({ownerCode:()=> 'synthetic-owner-code',pcCode:()=> 'synthetic-pc-code',proofOk:()=>false,noteBadCode:()=>{failedProof++;}});
 class Socket extends EventEmitter{constructor(){super();this.readyState=1;this.bufferedAmount=0;this.sent=[];}send(raw){this.sent.push(JSON.parse(raw));}close(code){this.code=code;this.readyState=3;this.emit('close');}}
 const deps={relayTraffic:{upgrade(){}},server:{on:(name,fn)=>{assert.equal(name,'upgrade');upgrade=fn;}},databaseReady:false,databaseRouter,legacyCatalog,wss:{clients:new Set(),handleUpgrade:(_req,_socket,_head,fn)=>{const ws=new Socket();protectedSockets.push(ws);fn(ws);},emit:()=>{normal++;}},degradedPlayback,requestInitialization:()=>{init++;},rejectUpgrade:(_socket,code)=>rejects.push(code),isBlocked:()=>false,ops:{emit(){}},calendarSecure:()=>true,clientIp:()=> '127.0.0.1',deviceLabel:()=> 'fixture',MIN_TOKEN_LEN:20,MAX_CLIENTS:32,LOG_COMMANDS:false};
 new Function('deps',`const {relayTraffic,server,databaseReady,databaseRouter,legacyCatalog,wss,degradedPlayback,requestInitialization,rejectUpgrade,isBlocked,ops,calendarSecure,clientIp,deviceLabel,MIN_TOKEN_LEN,MAX_CLIENTS,LOG_COMMANDS}=deps;${source.slice(start,end)}`)(deps);
 const token='synthetic-room-token-1234';const request=url=>upgrade({url,headers:{}},new EventEmitter(),Buffer.alloc(0));
 for(const url of ['/ws?role=phone&pair=ABCDEFGH','/ws?role=phone&device='+('a'.repeat(16))+'.synthetic-device-key-1234','/ws?role=phone&token='+token,'/ws?role=agent&token='+token+'&recovery=1','/ws?role=native&token='+token+'&recovery=1','/ws?role=phone&token='+token+'&recovery=1&device=fake'])request(url);
 assert.equal(protectedSockets.length,0);assert.equal(normal,0);assert.equal(rejects.length,6);assert.ok(rejects.every(x=>x===503));
 request('/ws?role=phone&token='+token+'&recovery=1');assert.equal(protectedSockets.length,1);assert.equal(normal,0);
 const phone=protectedSockets[0];assert.equal(phone.sent[0].type,'challenge');phone.emit('message',JSON.stringify({type:'cmd',cmd:'play'}));assert.equal(phone.sent.length,1);
 phone.emit('message',JSON.stringify({type:'auth',proof:'wrong-code'}));assert.equal(phone.code,4003);assert.equal(failedProof,1);
 request('/ws?role=pc&token='+token);assert.equal(protectedSockets.length,2);assert.equal(protectedSockets[1].sent[0].type,'challenge');
 degradedPlayback.closeAll();assert.equal(normal,0);assert.ok(init>0);noIO();
 }
});

test('actual HTTP bind callback suppresses even explicit administrative Turso flags while router configuration is blocked',()=>{
 const source=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const start=source.indexOf('  server.listen(PORT,()=>{'),end=source.indexOf('\n  });',start);assert.ok(start>=0&&end>start);
 const adminStart=source.indexOf('  let adminQualificationStarted=false;'),adminEnd=source.indexOf('  async function start(){',adminStart);assert.ok(adminStart>=0&&adminEnd>adminStart);
 const execute=new Function('deps',`const {server,PORT,console,process,shuttingDown,databaseRouter,legacyCatalog,cloudManager}=deps;${source.slice(adminStart,adminEnd)}${source.slice(start,end+6)}`);
 const blocked=build({DATABASE_URL:synthetic,CLOUD_REQUIRE_ROUTER:'1'}),normal=build(full);assert.equal(blocked.configurationBlocked,true);assert.equal(normal.configurationBlocked,undefined);
 let calls=0,binds=0;
 const launch=(databaseRouter,env,shuttingDown=false,legacyCatalog=null)=>{const old=calls;execute({server:{listen:(port,fn)=>{assert.equal(port,3000);binds++;fn();}},PORT:3000,console:{log(){},warn(){}},process:{env},shuttingDown,databaseRouter,legacyCatalog,cloudManager:{runIsolatedTursoV2:()=>{calls++;return Promise.resolve();}}});return calls-old;};
 for(const flags of [{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'},{CLOUD_TURSO_SYNTHETIC_V2_REPORT:'1'},{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1',CLOUD_TURSO_SYNTHETIC_V2_REPORT:'1'}]){
  assert.equal(launch(blocked,flags),0);assert.equal(launch(null,flags),1);assert.equal(launch(normal,flags),1);assert.equal(launch(normal,flags,true),0);
 }
 assert.equal(launch(normal,{}),0);assert.equal(launch(null,{}),0);assert.equal(launch(null,{CLOUD_TURSO_SYNTHETIC_V2_TEST:'1'},false,{}),0);assert.equal(binds,15);assert.equal(calls,6);noIO();normal.stopBackground();
});

test('known blocked configuration reports coarse degraded status before demand and /livez remains independent',()=>{
 const source=fs.readFileSync(require.resolve('./server.js'),'utf8');
 const a=source.indexOf('function relayAvailability(){'),b=source.indexOf('const rawQuery=',a);assert.ok(a>=0&&b>a);
 const c=source.indexOf('let lastLivenessLog=0;'),d=source.indexOf("  if(pathname==='/release-notes.json')",c);assert.ok(c>=0&&d>c);
 const statusSource=source.slice(a,b),httpSource=source.slice(c,d);
 const make=new Function('deps',`const {databaseRouter,legacyCatalog,databaseReady,startup,cloudManager,plain,console,SECURITY_HEADERS}=deps;${statusSource}${httpSource}\n}\nreturn {relayAvailability,handleHttp};`);
 const blocked=build({DATABASE_URL:synthetic,CLOUD_REQUIRE_ROUTER:'1'}),normal=build(full);let now=1000000,quotaReads=0,logs=0;
 const startup=recoveryState(()=>now);startup.idle();
 const deps={databaseRouter:blocked,legacyCatalog:null,databaseReady:false,startup,cloudManager:{recoveryQuota:()=>{quotaReads++;return null;}},console:{log(){logs++;}},SECURITY_HEADERS:{},plain:(res,code,body,headers)=>{res.writeHead(code,headers);return res.end(body);}};
 const service=make(deps);assert.deepEqual(service.relayAvailability(),{state:'degraded',retryAfterSeconds:10});
 const liveReq=(method,url)=>{const res={writeHead(code,headers){this.code=code;this.headers=headers;},end(body){this.body=body;return this;}};service.handleHttp({method,url},res);return res;};
 const before=quotaReads;const live=liveReq('GET','/livez');assert.equal(live.code,200);assert.equal(live.body,'ok');assert.equal(quotaReads,before);assert.equal(logs,1);
 const publicStatus=liveReq('GET','/relay-status.json');assert.equal(publicStatus.code,200);assert.deepEqual(JSON.parse(publicStatus.body),{state:'degraded',retryAfterSeconds:10});assert.doesNotMatch(publicStatus.body,/configuration|secret|provider/i);
 const health=liveReq('GET','/healthz');assert.equal(health.code,503);assert.equal(health.body,'degraded');assert.equal(health.headers['Retry-After'],'10');
 assert.equal(startup.failed(blocked.status(),0,null),5000);assert.deepEqual(service.relayAvailability(),{state:'degraded',retryAfterSeconds:5});
 now+=3000;assert.deepEqual(service.relayAvailability(),{state:'degraded',retryAfterSeconds:5});
 const other=recoveryState(()=>now);other.idle();assert.deepEqual(make({...deps,databaseRouter:normal,startup:other}).relayAvailability(),{state:'idle',retryAfterSeconds:10});
 assert.deepEqual(make({...deps,databaseRouter:null,startup:other}).relayAvailability(),{state:'idle',retryAfterSeconds:10});noIO();normal.stopBackground();
});

test('actual server phone_layout branch cannot fall back to legacy read or write with independent mode selected',async()=>{
 const src=fs.readFileSync(require('node:path').join(__dirname,'server.js'),'utf8'),a=src.indexOf("      if(msg.cmd==='phone_layout'){"),b=src.indexOf("      if(msg.cmd==='pc_files'){",a);assert.ok(a>=0&&b>a);
 const make=new Function('d',`return async()=>{const {msg,ws,room,token,send,calendarOwner,databaseRouter,phoneLayout,cloudQuery,roomKey,validLayoutExpectedVersion,isUnconfirmedMutation,isLayoutMutationUnconfirmed,authed,databaseReady}=d;let phoneLayoutBusy=false,lastPhoneLayout=0;${src.slice(a,b)};}`);
 const r=build({...full,CLOUD_AUTHORITY_MODE:'independent_required'}),ws={joined:true,readyState:1,dev:false},messages=[];let legacy=0;
 const base={ws,room:{phones:new Set([ws])},token:'synthetic',send:(_,m)=>messages.push(m),calendarOwner:()=>true,roomKey:()=> 'a'.repeat(64),
   databaseRouter:r,phoneLayout:{load:async()=>{legacy++;return {layout:null};},save:async()=>{legacy++;throw Error('Legacy write touched');}},cloudQuery:null,
   validLayoutExpectedVersion:()=>true,isUnconfirmedMutation:()=>false,isLayoutMutationUnconfirmed:()=>false,authed:true,databaseReady:true};
 assert.equal(r.independentCold.status().authorityVerified,false);
 await make({...base,msg:{cmd:'phone_layout',value:{request:'safe-read',action:'load'}}})();assert.equal(legacy,0);assert.match(messages.at(-1).error,/Independent layout read unavailable/);
 await make({...base,msg:{cmd:'phone_layout',value:{request:'safe-write',action:'save',layout:{}}}})();assert.equal(legacy,0);assert.match(messages.at(-1).error,/writes are not admitted/);
 const count=messages.length;await make({...base,calendarOwner:()=>false,msg:{cmd:'phone_layout',value:{request:'guest',action:'load'}}})();assert.equal(messages.length,count);
 await make({...base,databaseRouter:null,cloudQuery:()=>{},msg:{cmd:'phone_layout',value:{request:'legacy-read',action:'load'}}})();assert.equal(legacy,1);assert.deepEqual(messages.at(-1),{type:'phone_layout',request:'legacy-read',layout:null,expectedVersionSupported:true});
 noIO();
});
