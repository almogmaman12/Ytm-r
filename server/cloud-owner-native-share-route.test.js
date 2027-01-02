'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {createAppOps}=require('./cloud-app-ops'),{createAiShares}=require('./ai-shares');
const {createRequestScope}=require('./cloud-native-service-runtime');
const {createDurableRequestIdentity}=require('./cloud-native-request-identity');
const {createOwnerNativeShareRoute}=require('./cloud-owner-native-share-route');
const {migration}=require('./cloud-portable');
const room='a'.repeat(64),foreign='b'.repeat(64),id='c'.repeat(32),version='d'.repeat(32),secret='e'.repeat(64);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
for(const mode of ['postgres','d1','turso'])test('owner selected versioned revoke uses prepared scope and atomic '+mode+' CAS without legacy fallback',async t=>{
 const pg=mode==='postgres',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 const raw=async(sql,args=[])=>pg?(await db.query(sql,args)).rows:db.prepare(sql).all(...args);
 if(pg)await createAiShares(raw).init();else for(const {sql} of migration(undefined,mode))db.exec(sql);
 const p=i=>(pg?'$':'?')+i;
 const insert=async(id,room,secret,version)=>raw(`INSERT INTO ytmr_ai_shares_v1(id,room,secret_hash,slot,config) VALUES (${p(1)},${p(2)},${p(3)},0,${p(4)}${pg?'::jsonb':''})`,[id,room,secret,JSON.stringify({source:id,mode:'document',configVersion:version})]);
 await insert(id,room,secret,version);const other='f'.repeat(32);await insert(other,foreign,'1'.repeat(64),version);
 const map=new Map(),identity=createDurableRequestIdentity({key:crypto.randomBytes(32),namespace:hash('stable'),budget:()=>true,authorize:()=>true,
  store:{putIfAbsent:(id,body)=>{if(!map.has(id))map.set(id,body);},read:id=>map.get(id),verifyRetained:({id,digest})=>hash(map.get(id))===digest}});
 const context=createRequestScope(identity);let writes=0,allowed=true,fleet=true,lose=false,seen=[];
 const named=createAppOps(mode,async batch=>{writes++;return Promise.all(batch.map(({sql,params})=>raw(sql,params)));});
 const operations={revokeShare:async(...args)=>{
  const ctx=context.requestContext('revokeShare',args);seen.push(ctx.operationIds[0]);let ok=false;try{const result=await named.revokeShare(...args);ok=true;return result;}finally{context.settleContext(ctx,ok);}
 }};
 const aiShares=createAiShares(()=>assert.fail('raw query forbidden'),{operations,schemaInitializer:async()=>true});
 // This fixture proves the ingress and SQL, not provider/cloud qualification.
 const route=createOwnerNativeShareRoute({requestIdentity:identity,verifyFleet:()=>fleet,runPrepared:(plan,fn)=>context.runPrepared(plan,async()=>{
  const result=await fn({aiShares});if(lose)throw Error('transport lost acknowledgement');return result;
 })});
 const call=(intent,roomScope=room)=>route.revokeOwnerShare({roomScope,intent,stillOwner:()=>allowed});
 const make=fields=>({version:1,operationId:crypto.randomUUID(),shareId:id,configVersion:version,linkVersion:secret.slice(0,24),...fields});
 const check=async who=>({...((await raw(`SELECT slot,secret_hash FROM ytmr_ai_shares_v1 WHERE id=${p(1)}`,[who]))[0])});
 const intent=make();
 allowed=false;assert.equal((await call(intent)).status,'pending');assert.equal(writes,0);allowed=true;
 fleet=false;assert.equal((await call(intent)).status,'pending');assert.equal(writes,0);fleet=true;
 assert.equal((await call(make({configVersion:'0'.repeat(32)}))).status,'no_effect');assert.equal((await check(id)).secret_hash,secret);
 assert.equal((await call(make({linkVersion:'0'.repeat(24)}))).status,'no_effect');assert.equal((await check(id)).secret_hash,secret);
 assert.equal((await call(make({shareId:other}))).status,'no_effect');assert.equal((await check(other)).secret_hash,'1'.repeat(64));
 const before=writes;lose=true;
 const uncertain=await call(intent);assert.equal(uncertain.status,'pending');assert.equal(uncertain.applicationAck,false);assert.equal(writes,before+1);
 assert.deepEqual(await check(id),{slot:null,secret_hash:null});assert.equal((await check(other)).secret_hash,'1'.repeat(64));
 // No invented proof on lost response or mismatched operation UUID reuse.
 lose=false;const old=seen.at(-1),n=writes;assert.equal((await call({...intent,linkVersion:'0'.repeat(24)})).status,'pending');assert.equal(writes,n);
 const retry=await call(intent);assert.equal(retry.status,'no_effect');assert.equal(seen.at(-1),old);assert.equal(retry.applicationAck,false);
 // A full native log can recover original RETURNING rows. This SQL fixture
 // intentionally cannot attest that history or claim actual deduplication.
 const target='9'.repeat(32);await insert(target,room,'8'.repeat(64),version);
 const ok=await call(make({shareId:target,linkVersion:'8'.repeat(24)}));
 assert.deepEqual(ok,{status:'verified',revoked:target,operationId:ok.operationId,applicationAck:false});
 assert.deepEqual(await check(target),{slot:null,secret_hash:null});
});
