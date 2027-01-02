'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),{PGlite}=require('@electric-sql/pglite'),{DatabaseSync}=require('node:sqlite');
const {operations}=require('./cloud-operations'),{createNativeProvider,nativeProviderMigration}=require('./cloud-native-provider');
const {postgresRecoveryMigration}=require('./cloud-portable-recovery'),{migration,canonicalJson}=require('./cloud-portable'),{localWireTransport}=require('./cloud-local-named-wire-fixture'),{GUARD}=require('./cloud-sqlite-fence');
const contract=require('./cloud-native-independent-preference-core'),{createOwnerIndependentPreferenceRoute}=require('./cloud-native-independent-preference-cas');
const {createDurableRequestIdentity}=require('./cloud-native-request-identity');
const h=x=>c.createHash('sha256').update(x).digest('hex'),scope=h('owner-room');
const raw='{"push":false,"documents":true,"calendar":true,"readAt":1700000000000,"future":9007199254740993,"cloud":{"quota":true,"provider":false,"future":1.234567890123456789}}';
const pin=provider=>({provider,namespace:h('namespace'),generation:h('generation'),authorityDigest:h('authority'),resourceDigest:h('database'),epoch:'3',revision:'7',index:'17',headDigest:h('head'),digest:h('data')});
const intent=(p,raw,category='documents')=>({version:1,operationId:c.randomUUID(),at:Date.now(),category,enabled:false,expectedDigest:h(raw===null?'absent':canonicalJson(raw)),expectedRevision:p.revision,expectedEnabled:true});
const base=(p,i,raw,at=Date.now())=>({version:1,kind:'independent-native-preference-base-v1',scope,operationId:i.operationId,pin:p,acceptedAt:at,expectedDigest:i.expectedDigest,expectedRevision:i.expectedRevision,expectedEnabled:i.expectedEnabled,expectedRaw:raw});
const signer=c.generateKeyPairSync('ed25519'),pem=signer.publicKey.export({type:'spki',format:'pem'}),fingerprint=h(signer.publicKey.export({type:'spki',format:'der'}));
function proof(i,b,challenge={version:1,kind:'ytmr-independent-preference-base-request-v1',scope,operationId:i.operationId,intentDigest:h(JSON.stringify(i)),nonce:h('fixture nonce'),issuedAt:b.acceptedAt,expiresAt:b.acceptedAt+15000}){
 const body=JSON.stringify({challenge,base:b});return {body,signature:c.sign(null,Buffer.from(body),signer.privateKey).toString('base64url')};
}
const receipt=()=>({handle:c.randomBytes(32).toString('hex'),ciphertext:c.randomBytes(50).toString('base64')});
async function nativeFixture(t,provider,{present=true}={}){
 const pg=provider==='Neon',dialect=pg?'postgres':provider==='Turso'?'turso':'d1',db=pg?new PGlite():new DatabaseSync(':memory:');t.after(()=>db.close());
 const q=async(sql,args=[])=>pg?(await db.query(sql,args)).rows:db.prepare(sql).all(...args);
 for(const {sql} of pg?postgresRecoveryMigration():migration(undefined,dialect))await db.exec(sql);
 if(present){if(pg)await db.query('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES($1,$2::jsonb)',[scope,raw]);else db.prepare('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES(?,?)').run(scope,raw);}
 for(const {sql} of nativeProviderMigration(provider))await db.exec(sql);
 const p=pin(provider);await q(pg?'INSERT INTO ytmr_native_owner_binding VALUES(1,$1,$2,$3)':'INSERT INTO ytmr_native_owner_binding VALUES(1,?,?,?)',[p.namespace,provider,p.resourceDigest]);
 await db.exec("UPDATE "+GUARD+" SET phase='active',epoch=3,revision=7");
 const transport=pg?{transaction:fn=>db.transaction(tx=>fn(async(sql,args)=>(await tx.query(sql,args)).rows))}:provider==='Cloudflare D1'?{binding:localWireTransport('d1',db)}:
  {env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'synthetic'},fetchImpl:async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await localWireTransport('turso',db)(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]})};
 const native=createNativeProvider({provider,...transport}),lease={provider,namespace:p.namespace,resourceDigest:p.resourceDigest,epoch:p.epoch,revision:p.revision};
 const read=async()=>((await q('SELECT CAST(data AS TEXT) AS data FROM ytmr_ops_prefs_v1'))[0]?.data??null);
 return {p,native,lease,read};
}
for(const provider of ['Neon','Cloudflare D1','Turso'])test(provider+' actual atomic native preference CAS preserves exact unknown numerals + single receipt, stale exact raw rolls back',async t=>{
 const {p,native,lease,read}=await nativeFixture(t,provider),prior=await read(),i=intent(p,prior,provider==='Turso'?'quota':'documents'),b=base(p,i,prior),a=contract.namedArgs(scope,i,b,proof(i,b));
 const wrongRaw=prior.replace('9007199254740993','9007199254740992'),wrong=intent(p,wrongRaw,i.category),wb=base(p,wrong,wrongRaw),bad=receipt();
 await assert.rejects(operations(provider,batch=>native.apply(lease,batch,bad)).savePreferences(...contract.namedArgs(scope,wrong,wb,proof(wrong,wb))));
 assert.equal(await native.readReceipt(lease,bad.handle),null);assert.equal(await read(),prior);
 const r=receipt(),result=await operations(provider,batch=>native.apply(lease,batch,r)).savePreferences(...a);
 assert.equal(canonicalJson(result[0].data),a[0].data);assert.match(result[0].data,/9007199254740993/);assert.match(result[0].data,/1\.234567890123456789/);
 assert.equal((await native.readReceipt({...lease,revision:'8'},r.handle)).revision,'8');
 const retry=receipt();await assert.rejects(operations(provider,batch=>native.apply({...lease,revision:'8'},batch,retry)).savePreferences(...a));assert.equal(await native.readReceipt({...lease,revision:'8'},retry.handle),null);
});
test('strict absent predecessor creates only expected preference, conflicting insert aborts receipt/guard',async t=>{
 const {p,native,lease,read}=await nativeFixture(t,'Cloudflare D1',{present:false}),i=intent(p,null),b=base(p,i,null),args=contract.namedArgs(scope,i,b,proof(i,b)),r=receipt();
 const out=await operations('Cloudflare D1',batch=>native.apply(lease,batch,r)).savePreferences(...args);
 assert.deepEqual(JSON.parse(out[0].data),{calendar:true,documents:false,push:false,readAt:0});
 const next={...lease,revision:'8'},bad=receipt();await assert.rejects(operations('Cloudflare D1',batch=>native.apply(next,batch,bad)).savePreferences(...args));
 assert.equal(await native.readReceipt(next,bad.handle),null);assert.equal(canonicalJson(await read()),args[0].data);
});
test('real named guarded PG and quorum journal: original signed prepared UUID -> atomic receipt and encrypted retained image, retry terminal read-only without new predecessor/SQL',async t=>{
 const {createJournalStore,journalStoreDDL}=require('./cloud-native-journal-store'),{createQuorumLog,membershipDigest}=require('./cloud-native-quorum-log');
 const {createNativeWriteLogSlot,nativeWriteLogKeyDigest,nativeWriteLogNamespace,quorumGrantSubject}=require('./cloud-native-write-log-protocol');
 const {createRecoveryRetention}=require('./cloud-native-journal-recovery'),{createNativeNamedJournal}=require('./cloud-native-named-journal'),{createRequestScope}=require('./cloud-native-service-runtime');
 const {p,native,lease:initialLease,read}=await nativeFixture(t,'Neon'),prior=await read(),before=await native.capture(initialLease,()=>true),deploymentDigest=h('synthetic preference');
 const rawHead=JSON.stringify({version:1,kind:'native-independent-app-log-baseline-v1',namespace:nativeWriteLogNamespace(deploymentDigest),generation:p.generation,index:p.index,authorityDigest:p.authorityDigest,checkpointDigest:before.digest});
 const floor={index:p.index,authorityDigest:p.authorityDigest,headDigest:h(rawHead),raw:rawHead};p.headDigest=floor.headDigest;p.digest=before.digest;
 const i=intent(p,prior),at0=Date.now(),b=base(p,i,prior,at0);let baseReads=0,puts=0,applies=0,opens=0,at=at0,latest=floor,lease=initialLease,oldLog,stored;
 const verifier=contract.createIndependentPreferenceBaseVerifier({verificationKey:pem,verificationKeyDigest:fingerprint,now:()=>at,readBaseProof:r=>{baseReads++;return proof(i,b,r);}});
 const key=c.randomBytes(32).toString('hex'),pair=c.generateKeyPairSync('ed25519'),verificationKey=pair.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=h(pair.publicKey.export({type:'spki',format:'der'}));
 const members=[{provider:'Supabase',resourceDigest:h('supabase'),store:createJournalStore({provider:'Supabase',reserve:()=>false,verifyRetained:()=>false,transaction:()=>assert.fail('unavailable member')})}];
 for(const provider of ['Cloudflare D1','Turso']){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(journalStoreDDL);
  const local=localWireTransport(provider==='Turso'?'turso':'d1',db);
  const transport=provider==='Turso'?{env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'fixture'},fetchImpl:async(_,req)=>Response.json({results:[{type:'ok',response:{type:'batch',result:await local(JSON.parse(req.body).requests[0].batch)}},{type:'ok'}]})}:{binding:local};
  members.push({provider,resourceDigest:h(provider),store:createJournalStore({provider,...transport,reserve:()=>true,verifyRetained:()=>false}),db});
 }
 const sign=(kind,subjectDigest)=>{const body=JSON.stringify({version:1,kind,subjectDigest,issuedAt:at0-1,expiresAt:at0+120000});return {body,signature:c.sign(null,Buffer.from(body),pair.privateKey).toString('base64url')};};
 const retention=createRecoveryRetention({key:Buffer.from(key,'hex'),loadBase:()=>({data:before,digest:before.digest}),putIfAbsent:(_,entry)=>{puts++;stored=entry;},read:()=>stored,verifyPin:()=>true,budget:()=>true});
 const records=new Map(),identity=createDurableRequestIdentity({key:c.randomBytes(32),namespace:p.namespace,authorize:()=>true,authorizeLookup:()=>true,budget:()=>true,store:{inspect:async id=>records.has(id)?{state:'present',value:records.get(id)}:{state:'absent',proof:{id}},verifyAbsent:async({id,proof})=>proof.id===id&&!records.has(id),putIfAbsent:(id,v)=>{if(!records.has(id))records.set(id,v);},read:id=>records.get(id),verifyRetained:({id,digest})=>records.has(id)&&h(records.get(id))===digest}});
 const journal=createNativeNamedJournal({serialize:fn=>fn(),select:()=>lease,providers:{Neon:{readReceipt:native.readReceipt,capture:native.capture,apply:async(...args)=>{applies++;return native.apply(...args);}}},
  authorize:()=>true,retention,ownerPreferenceWrite:verifier,requestIdentity:identity,openLog:async ctx=>{
   opens++;assert.deepEqual(ctx.expectedBase,p);
   if(oldLog)return oldLog;
   const binding={version:1,deploymentDigest,generation:p.generation,authorityDigest:p.authorityDigest,ownerProvider:p.provider,ownerResourceDigest:p.resourceDigest,ownerEpoch:p.epoch,journalDomain:'SQL quorum',journalResourceDigest:membershipDigest(p.namespace,members),journalKeyDigest:nativeWriteLogKeyDigest(key),scope,operationId:ctx.operationId,readAt:at0,acceptedAt:at0};
   const grantProof=sign('native-named-batch-grant-quorum-v1',quorumGrantSubject(binding,key,ctx.namedBatch,floor)),slot=createNativeWriteLogSlot({binding,retainedHead:floor,key,verificationKey,verificationKeyDigest,grantProof,namedBatch:ctx.namedBatch,now:()=>at});
   oldLog=createQuorumLog({slot,authorityNamespace:p.namespace,members,now:()=>at,readLatestPinProof:({observedHead})=>{if(BigInt(observedHead.index)>BigInt(latest.index))latest=observedHead;return {head:latest,proof:sign('native-write-log-latest-pin-v1',slot.latestPinSubject(latest))};}});
   return oldLog;
  },onRetained:retained=>{lease={...initialLease,revision:retained.revision};return true;}});
 const args=contract.namedArgs(scope,i,b,proof(i,b));
 // Bare UUID array and structural proof are not the prepared original plan.
 await assert.rejects(journal.invoke('savePreferences',args,{scope,operationIds:[c.randomUUID()]}));
 const {createPreparedEffectContext}=require('./cloud-native-request-identity'),wrongPlan=await identity.prepare({scope,requestId:c.randomUUID(),effects:[{name:'savePreferences',args}]});
 await assert.rejects(journal.invoke('savePreferences',args,createPreparedEffectContext(wrongPlan,0,'savePreferences',args,identity)));
 assert.equal(opens,0);
 const sc=createRequestScope(identity),services=journal.bindServices({requestContext:sc.requestContext,settleContext:sc.settleContext,verifyExistingSchema:()=>true,pcCode:()=>null,calendarSecure:()=>true});
 const route=createOwnerIndependentPreferenceRoute({requestIdentity:identity,baseVerifier:verifier,verifyFleet:()=>true,verifyCurrentBase:x=>same(x,p),runPrepared:(plan,fn)=>sc.runPrepared(plan,()=>fn(services))});
 const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
 const first=await route.save({roomScope:scope,intent:i,stillOwner:()=>true});assert.equal(first.status,'verified',JSON.stringify({opens,baseReads,applies,puts}));assert.equal(first.applicationAck,false);assert.equal(applies,1);assert.equal(puts,1);assert.equal(baseReads,1);
 at+=20000;
 const retry=await route.save({roomScope:scope,intent:i,stillOwner:()=>true});assert.equal(retry.status,'verified');assert.equal(applies,1);assert.equal(puts,1);assert.equal(baseReads,1);
 assert.equal((await route.save({roomScope:scope,intent:{...i,category:'calendar'},stillOwner:()=>true})).status,'pending');assert.equal(baseReads,1);
 assert.match(await read(),/9007199254740993/);
});
test('actual relay native notification/warning command independent branch forwards only matching authenticated original toggle, never legacy ACK or fallback',async()=>{
 const fs=require('node:fs'),source=fs.readFileSync(require.resolve('./server'),'utf8'),start=source.indexOf("if(databaseRouter?.independentCold&&['ops_mark_read_native'"),end=source.indexOf("if(msg.cmd==='ops_overview'",start);assert(start>0&&end>start);
 const run=new Function('deps',`return async()=>{const {databaseRouter,msg,calendarOwner,ws,room,databaseReady,require,roomKey,token,request,send}=deps;${source.slice(start,end)}return 'legacy';}`);
 const ws={joined:true,readyState:1},room={phones:new Set([ws])},p=pin('Neon'),notification=intent(p,raw,'documents'),warning=intent(p,raw,'quota');
 let calls=[],events=[],allowed=true;
 const deps={databaseRouter:{independentCold:{toggleOwnerPreference:async v=>{calls.push(v.intent);assert.equal(v.roomScope,scope);assert.equal(v.stillOwner(),true);return {status:'verified',applicationAck:false};}}},calendarOwner:()=>allowed,ws,room,databaseReady:true,require,roomKey:()=>scope,token:'synthetic',request:'req',send:(_,v)=>{events.push(v);}};
 for(const [cmd,i,expected] of [['ops_notification_pref_native',notification,true],['ops_cloud_warning_native',warning,true],['ops_notification_pref_native',warning,false],['ops_cloud_warning_native',notification,false],['ops_notification_pref_ordinary',notification,false],['ops_notification_pref_verify',notification,false],['ops_notification_pref_base',notification,false]]){
  const initial=calls.length;events=[];await run({...deps,msg:{cmd,value:{request:'req',nativeReceiptIntent:i}}})();assert.equal(calls.length,initial+Number(expected));if(expected)assert.deepEqual(calls.at(-1),i);assert.equal(events.length,1);assert.equal(events[0].outcome,'pending_confirmation');assert.equal(events[0].nativeReceipt,undefined);
 }
 allowed=false;events=[];await run({...deps,msg:{cmd:'ops_notification_pref_native',value:{request:'req',nativeReceiptIntent:notification}}})();assert.equal(calls.length,2);assert.equal(events.length,0);
});

test('typed preference malformed arity and explicit undefined rejected before compilation or independent log admission',async()=>{
 const {createNativeNamedJournal}=require('./cloud-native-named-journal');
 const p=pin('Neon'),i=intent(p,raw),b=base(p,i,raw),args=contract.namedArgs(scope,i,b,proof(i,b));
 let calls=0;const forbidden=()=>{calls++;throw Error('unexpected dispatch');};
 const journal=createNativeNamedJournal({serialize:forbidden,select:forbidden,authorize:forbidden,openLog:forbidden,providers:{}});
 const api=operations('Neon',forbidden),ctx={scope,operationIds:[c.randomUUID()]};
 const forged={...args[2],baseProof:{...args[2].baseProof,signature:c.randomBytes(64).toString('base64url')}};
 for(const input of [[...args,null],[...args.slice(0,2),forged,0],[...args.slice(0,2),undefined],[args[0],undefined,args[2]],[...args,null,0]]){
  await assert.rejects(journal.invoke('savePreferences',input,ctx),/unconfirmed/);
  await assert.rejects(api.savePreferences(...input),/arity/);
 }
 assert.equal(calls,0);
});
