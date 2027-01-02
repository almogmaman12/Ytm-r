'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {operations}=require('./cloud-operations'),{createOps}=require('./system-ops');
const {createRequestScope}=require('./cloud-native-service-runtime'),{createDurableRequestIdentity}=require('./cloud-native-request-identity');
const {createOwnerNativeMarkReadRoute}=require('./cloud-owner-native-mark-read-route');
const {canonicalJson}=require('./cloud-portable');
const scope='a'.repeat(64),foreign='b'.repeat(64),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
for(const provider of ['Neon','Cloudflare D1','Turso'])test('prepared monotonic mark-read preserves exact preference document on '+provider,async t=>{
 const pg=provider==='Neon',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 await db.exec('CREATE TABLE ytmr_ops_prefs_v1(scope TEXT PRIMARY KEY,data '+(pg?'JSONB':'TEXT CHECK(json_valid(data))')+' NOT NULL)');
 const query=async(sql,args=[])=>pg?(await db.query(sql,args)).rows:db.prepare(sql).all(...args);
 const p=i=>(pg?'$':'?')+i;
 const initial='{"push":true,"calendar":false,"cloud":{"provider":false,"future":9007199254740993},"unknown":9007199254740995,"readAt":100}';
 const set=(key,val)=>query(`INSERT INTO ytmr_ops_prefs_v1 VALUES (${p(1)},${p(2)}${pg?'::jsonb':''})`,[key,val]);
 const row=async key=>(await query(`SELECT CAST(data AS TEXT) AS data FROM ytmr_ops_prefs_v1 WHERE scope=${p(1)}`,[key]))[0]?.data;
 await set(scope,initial);await set(foreign,initial);
 const map=new Map(),identity=createDurableRequestIdentity({key:crypto.randomBytes(32),namespace:sha('installation'),authorize:()=>true,budget:()=>true,store:{putIfAbsent:(id,body)=>{if(!map.has(id))map.set(id,body);},read:id=>map.get(id),verifyRetained:({id,digest})=>sha(map.get(id))===digest}});
 const ctx=createRequestScope(identity);let calls=0,allowed=true,ids=[];
 const adapter=operations(provider,async batch=>{calls++;return Promise.all(batch.map(x=>query(x.sql,x.params)));});
 const ops=createOps(()=>assert.fail('no raw query'),{schemaInitializer:async()=>true,operations:{...adapter,savePreferences:async(...args)=>{
  const context=ctx.requestContext('savePreferences',args);ids.push(context.operationIds[0]);let ok=false;try{const result=await adapter.savePreferences(...args);ok=true;return result;}finally{ctx.settleContext(context,ok);}
 }}});
 const route=createOwnerNativeMarkReadRoute({requestIdentity:identity,verifyFleet:()=>true,now:()=>1000,runPrepared:(plan,fn)=>ctx.runPrepared(plan,()=>fn({ops}))});
 const intent=(readAt)=>({version:1,operationId:crypto.randomUUID(),readAt});const apply=i=>route.markOwnerRead({roomScope:scope,intent:i,stillOwner:()=>allowed});
 const next=intent(200);assert.equal((await apply(next)).status,'verified');assert.equal(canonicalJson(await row(scope)),canonicalJson(initial.replace('"readAt":100','"readAt":200')));assert.equal(canonicalJson(await row(foreign)),canonicalJson(initial));
 assert.equal((await apply(intent(150))).status,'verified');assert.equal(JSON.parse(await row(scope)).readAt,200);
 const firstID=ids[0];assert.equal((await apply(next)).status,'verified');assert.equal(ids.at(-1),firstID);
 const n=calls;assert.equal((await apply({...next,readAt:300})).status,'pending');assert.equal(calls,n);assert.equal((await apply(intent(1001))).status,'pending');assert.equal(calls,n);
 allowed=false;assert.equal((await apply(intent(500))).status,'pending');assert.equal(calls,n);allowed=true;
 await query(`UPDATE ytmr_ops_prefs_v1 SET data=${p(1)}${pg?'::jsonb':''} WHERE scope=${p(2)}`,['{"readAt":"bad"}',scope]);
 assert.equal((await apply(intent(300))).status,'pending');assert.equal(canonicalJson(await row(scope)),'{"readAt":"bad"}');
});
test('actual independent server preference branch forwards only fixed stable mark intent and never ACKs or falls back',async()=>{
 const fs=require('node:fs'),source=fs.readFileSync(require.resolve('./server'),'utf8'),a=source.indexOf("if(databaseRouter?.independentCold&&['ops_mark_read_native'"),b=source.indexOf("if(msg.cmd==='ops_overview'",a);assert(a>0&&b>a);
 const run=new Function('deps',`return async()=>{const {databaseRouter,msg,calendarOwner,ws,room,databaseReady,require,roomKey,token,request,send}=deps;${source.slice(a,b)}return 'legacy';}`);
 const ws={joined:true,readyState:1},room={phones:new Set([ws])},intent={version:1,operationId:crypto.randomUUID(),readAt:100};let calls=0,allowed=true,events=[];
 const deps={databaseRouter:{independentCold:{markOwnerRead:async x=>{calls++;assert.deepEqual(x.intent,intent);assert.equal(x.roomScope,scope);assert.equal(x.stillOwner(),true);return {status:'verified',applicationAck:false};}}},calendarOwner:()=>allowed,ws,room,databaseReady:true,require,roomKey:()=>scope,token:'synthetic',request:'req',send:(_,data)=>{events.push(data);}};
 for(const cmd of ['ops_mark_read_native','ops_cloud_warning_native','ops_notification_pref_native','ops_notification_pref_ordinary','ops_notification_pref_verify','ops_mark_read']){const before=calls;events=[];await run({...deps,msg:{cmd,value:{request:'req',nativeReceiptIntent:intent}}})();assert.equal(calls,before+(cmd==='ops_mark_read_native'?1:0));assert.equal(events[0].outcome,'pending_confirmation');assert.equal(events[0].nativeReceipt,undefined);}
 allowed=false;events=[];await run({...deps,msg:{cmd:'ops_mark_read_native',value:{request:'req',nativeReceiptIntent:intent}}})();assert.equal(calls,1);assert.equal(events.length,0);
 assert.equal(await run({...deps,databaseRouter:{},msg:{cmd:'ops_mark_read_native',value:{}}})(),'legacy');
});
