'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createNativeFleetAdmission}=require('./cloud-native-fleet-admission');
const {createNativeProvider,nativeProviderMigration}=require('./cloud-native-provider'),{createJournalStore}=require('./cloud-native-journal-store');
const {nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol'),{migration}=require('./cloud-portable');
const {localWireTransport}=require('./cloud-local-named-wire-fixture'),{GUARD}=require('./cloud-sqlite-fence');
const {createLogicalStorageQualificationVerifier}=require('./cloud-native-logical-storage-admission');
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const keys=()=>{const k=c.generateKeyPairSync('ed25519');return {...k,pem:k.publicKey.export({type:'spki',format:'pem'}),digest:sha(k.publicKey.export({type:'spki',format:'der'}))};};
const signed=(k,v)=>{const body=JSON.stringify(v);return {body,signature:c.sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
async function fixture(t,provider,rows=1){
 const db=new DatabaseSync(':memory:'),retentionDb=new DatabaseSync(':memory:');t.after(()=>{db.close();retentionDb.close();});
 const d1=provider==='Cloudflare D1',dialect=d1?'d1':'turso';
 for(const {sql} of migration(undefined,dialect))db.exec(sql);
 for(let i=0;i<rows;i++)db.prepare('INSERT INTO ytmr_devices_v1 VALUES (?,?)').run('synthetic-'+i,JSON.stringify({name:'Synthetic בדיקה '+i}));
 for(const {sql} of nativeProviderMigration(provider))db.exec(sql);
 const namespace=sha('namespace'),resourceDigest=sha(provider+' resource'),generation=sha(provider+' generation'),journalResourceDigest=sha('DO resource'),retentionResourceDigest=sha('retention resource'),qualificationDigest=sha('qualification');
 db.prepare('INSERT INTO ytmr_native_owner_binding VALUES (1,?,?,?)').run(namespace,provider,resourceDigest);db.exec("UPDATE "+GUARD+" SET phase='active',epoch=2");
 const local=localWireTransport(dialect,db),trace=[];let requests=0;
 const record=commands=>{requests++;trace.push(commands.map(x=>x.sql));};
 const transport=d1?{binding:{withSession(mode){const s=local.withSession(mode);return {...s,async batch(cmd){record(cmd);return s.batch(cmd);}};}}}:
 {env:{TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'synthetic-no-network'},fetchImpl:async(_url,req)=>{
  const batch=JSON.parse(req.body).requests[0].batch;requests++;trace.push(batch.steps.map(s=>s.stmt.sql));
  return Response.json({results:[{type:'ok',response:{type:'batch',result:await local(batch)}},{type:'ok'}]});
 }};
 const initialLease={namespace,provider,resourceDigest,epoch:'2',revision:'0'};
 const captured=await createNativeProvider({provider,...transport}).capture(initialLease,()=>true);
 const grantSigner=keys(),admissionSigner=keys(),logicalSigner=keys(),foreign=keys(),journalKey=c.randomBytes(32).toString('hex'),journalKeyDigest=nativeWriteLogKeyDigest(journalKey);
 const initial={...initialLease,deploymentDigest:sha('deployment'),generation,authorityDigest:sha('authority'),digest:captured.digest,index:'1',headDigest:sha('head'),qualificationDigest,
  journalResourceDigest,verificationKeyDigest:grantSigner.digest,journalKeyDigest,uncertaintyMs:1000,commitMarginMs:1000};
 let validatorsCalls=0,admissions=0,journalCalls=0,discover=0,reserves=0,proofs=0,claims=0,transportCalls=0,authorized=[],mode='ok';
 const validators=[1,2,3].map(()=>{const k=keys();return {publicKey:k.pem,read:request=>{validatorsCalls++;const {revision,digest,index,headDigest}=initial;
  return {revision,digest,index,headDigest,signature:c.sign(null,Buffer.from(JSON.stringify([request,revision,digest,index,headDigest])),k.privateKey).toString('base64url')};},
  transfer:()=>assert.fail('unexpected transfer')};});
 const profile={provider,resourceDigest,qualificationDigest,journalDomain:'Cloudflare DO',journalResourceDigest,verificationKeyDigest:grantSigner.digest,journalKeyDigest,
  custodyDigest:sha('custody'),budgetDigest:sha('budget'),retentionResourceDigest};
 const deployment={namespace,deploymentDigest:initial.deploymentDigest,releaseDigest:sha('release'),hostedEvidenceDigest:sha('synthetic, not hosted evidence'),
  legacyRetirementDigest:sha('fixture retirement only'),profiles:[profile]};
 const store=createJournalStore({provider:'Cloudflare D1',resourceDigest:retentionResourceDigest,binding:localWireTransport('d1',retentionDb),reserve:()=>false,verifyRetained:()=>false});
 const forbidden=()=>{journalCalls++;throw Error('unexpected journal path');};
 const options={deployment,initial,validators,admissionVerificationKey:admissionSigner.pem,admissionVerificationKeyDigest:admissionSigner.digest,readAdmission:q=>{admissions++;return signed(admissionSigner,q);},
  configuration:()=>{transportCalls++;return {transports:{[provider]:{...transport,resourceDigest}},journal:{domain:'Cloudflare DO',key:journalKey,verificationKey:grantSigner.pem,store,
   doTransport:{appPin:{journalResourceDigest,journalKeyDigest,grantVerifierDigest:grantSigner.digest}},loadBase:forbidden,verifyPin:forbidden,resolveSlot:forbidden,readGrant:forbidden,readLatestPinProof:forbidden},
   budget:()=>true,authorize:ctx=>{if(ctx.name==='measureTableStorage')authorized.push({scope:ctx.scope,args:ctx.args});return true;}};},
  discover:()=>{discover++;throw Error('forbidden discovery');},serviceOptions:{pcCode:()=>null,calendarSecure:()=>true}};
 // Synthetic local durable one-shot claim store, not a hosted issuer.
 retentionDb.exec('CREATE TABLE fixture_logical_claims(operation_key TEXT PRIMARY KEY,request_digest TEXT NOT NULL)');
 let priorClaim;const logicalOptions={verificationKey:logicalSigner.pem,verificationKeyDigest:logicalSigner.digest,qualificationPlanDigest:sha('actual fixture plan'),namedPlanDigest:sha('fixed fixture named plan'),syntheticAdmissionDigest:sha('fixture admission'),operationRequestId:'11111111-1111-4111-8111-111111111111',claimResourceDigest:retentionResourceDigest,
  claimOnce:q=>{claims++;if(mode==='claim_missing')return null;if(mode==='claim_replay')return priorClaim;
   const changed=retentionDb.prepare('INSERT INTO fixture_logical_claims VALUES (?,?) ON CONFLICT DO NOTHING').run(q.operationKey,q.requestDigest).changes;
   if(changed!==1)throw Error('synthetic durable key already spent');
   return priorClaim=signed(mode==='claim_foreign'?foreign:logicalSigner,{request:q,status:'durably_claimed_new',durableClaimReceiptDigest:sha(JSON.stringify(q))});},
  reserve:q=>{reserves++;assert.equal(typeof q.durableClaimReceiptDigest,'string');assert.equal(q.maxNativeRequests,1);assert.equal(q.appStatements,1);assert.equal(q.maxLogicalSampleRows,65);assert.equal(q.provider,provider);
   return {provider,resourceDigest,scope:q.hostScope,requestId:q.requestId,source:mode==='estimated'?'estimated':'provider_official',receiptDigest:sha('synthetic meter receipt'),noOverage:true,expiresAt:q.expiresAt};},
  readProof:q=>{proofs++;assert.equal(q.meterReservationReceiptDigest,sha('synthetic meter receipt'));assert.equal(typeof q.durableClaimReceiptDigest,'string');return signed(mode==='foreign'?foreign:logicalSigner,q);}};
 const logical=()=>createLogicalStorageQualificationVerifier(logicalOptions);
 requests=0;trace.length=0;
 return {db,options,logical,logicalOptions,setMode:v=>mode=v,trace,authorized,counters:()=>({requests,validatorsCalls,admissions,journalCalls,discover,reserves,proofs,claims,transportCalls})};
}
for(const provider of ['Cloudflare D1','Turso'])test(provider+' actual retained System named qualification logical read single guarded native batch, no restart or journal',async t=>{
 const f=await fixture(t,provider),verifier=f.logical(),host=createNativeFleetAdmission({...f.options,logicalStorageVerifier:verifier});t.after(()=>host.close());
 assert.equal(await host.start(),true);
 const ordinary=await host.runRetainedRead(sha('ordinary usage room'),s=>s.system.usage(),()=>true);
 assert.equal(ordinary.storage.supported,false);assert.deepEqual(ordinary.storage.tables,[]);assert.equal(f.counters().reserves,0);assert.equal(f.counters().proofs,0);
 const before=f.counters(),trace=f.trace.length;
 const result=await host.measureQualifiedLogicalStorage();const after=f.counters();
 assert.equal(result.supported,false);assert.deepEqual(result.tables,[]);assert.equal(result.physicalBytes,null);
 const l=result.logicalStorage;assert.equal(l.provider,provider);assert.equal(l.source,'isolated_native_bounded_read');assert.equal(l.nativeActionCompleted,true);assert.equal(l.physicalCapabilityAvailable,false);assert.equal(l.quotaSource,false);assert.equal(l.hostedActionVerified,false);assert.equal(l.revision,'0');
 assert.deepEqual(l.tables,[{name:'ytmr_devices_v1',logicalBytes:String(Buffer.byteLength('synthetic-0')+Buffer.byteLength(JSON.stringify({name:'Synthetic בדיקה 0'}))),quality:'exact_bounded_logical',rowCount:1,physicalBytes:null}]);
 assert.equal(after.requests,before.requests+1);assert.equal(after.claims,before.claims+1);assert.equal(after.reserves,before.reserves+1);assert.equal(after.proofs,before.proofs+1);
 for(const k of ['admissions','validatorsCalls','journalCalls','discover','transportCalls'])assert.equal(after[k],before[k]);
 assert.equal(f.trace.length,trace+1);
 const sql=f.trace.at(-1);assert(sql.length<=11);assert.equal(sql.filter(s=>s.includes(GUARD)).length,2);
 const app=sql.filter(s=>s.includes('ytmr_devices_v1'));assert.equal(app.length,1);assert.match(app[0],/LIMIT \?1/);
 assert.equal(sql.filter(s=>!s.includes(GUARD)&&!s.includes('ytmr_devices_v1')).every(s=>/^(BEGIN|COMMIT|ROLLBACK)/i.test(s)),true);
 assert.equal(f.authorized.length,2);assert.deepEqual(f.authorized[0],f.authorized[1]);assert.deepEqual(f.authorized[0].args,[['ytmr_devices_v1']]);
 const evidence=require('./cloud-native-logical-storage-admission').logicalStorageExecutionEvidence(result);
 assert.equal(evidence.hostedActionVerified,false);assert.equal(evidence.historicalExecutionOnly,true);assert.equal(typeof evidence.durableClaimReceiptDigest,'string');assert.equal(evidence.requestId,'11111111-1111-4111-8111-111111111111');assert.equal(evidence.meterReservationReceiptDigest,sha('synthetic meter receipt'));
 assert.equal(evidence.resultDigest,sha(JSON.stringify(result)));assert.throws(()=>require('./cloud-native-logical-storage-admission').logicalStorageExecutionEvidence(structuredClone(result)));
 await assert.rejects(host.measureQualifiedLogicalStorage());assert.deepEqual(f.counters(),after);
 // Same fixed UUID cannot be used across another generation or recreated
 // verifier; the latter is denied by the synthetic persistent unique claim.
 const moved={...f.options.initial,generation:sha('another generation')};
 await assert.rejects(verifier.authorize(moved));assert.deepEqual(f.counters(),after);
 await assert.rejects(f.logical().authorize(moved));const restarted=f.counters();assert.equal(restarted.claims,after.claims+1);
 for(const k of ['requests','reserves','proofs','validatorsCalls','journalCalls','discover'])assert.equal(restarted[k],after[k]);
 f.setMode('claim_replay');await assert.rejects(f.logical().authorize(moved));assert.equal(f.counters().reserves,after.reserves);assert.equal(f.counters().proofs,after.proofs);
 assert.throws(()=>createNativeFleetAdmission({...f.options,logicalStorageVerifier:createLogicalStorageQualificationVerifier({...f.logicalOptions,claimResourceDigest:sha('unadmitted resource')})}));
 assert.equal(f.db.prepare('SELECT revision FROM '+GUARD).get().revision,0);
});
test('fixed retained logical lane refuses ordinary access, invalid meter/signer and over-cap result remains lower bound',async t=>{
 const disabled=await fixture(t,'Cloudflare D1'),closed=createNativeFleetAdmission(disabled.options);t.after(()=>closed.close());await closed.start();
 const closedBefore=disabled.counters();await assert.rejects(closed.measureQualifiedLogicalStorage());assert.deepEqual(disabled.counters(),closedBefore);
 for(const mode of ['claim_missing','claim_foreign','estimated','foreign']){
  const f=await fixture(t,'Cloudflare D1'),host=createNativeFleetAdmission({...f.options,logicalStorageVerifier:f.logical()});t.after(()=>host.close());await host.start();
  const before=f.counters();f.setMode(mode);await assert.rejects(host.measureQualifiedLogicalStorage());assert.equal(f.counters().requests,before.requests);
  if(mode.startsWith('claim_'))assert.equal(f.counters().reserves,before.reserves);
  await assert.rejects(host.measureQualifiedLogicalStorage());assert.equal(f.counters().requests,before.requests);
  assert.equal(f.counters().claims,before.claims+1);
  if(mode!=='claim_missing'){f.setMode('ok');await assert.rejects(f.logical().authorize(f.options.initial));assert.equal(f.counters().reserves,before.reserves+(mode.startsWith('claim_')?0:1));}
  assert.throws(()=>createLogicalStorageQualificationVerifier({...f.logicalOptions,claimOnce:undefined}));
 }
 const f=await fixture(t,'Cloudflare D1',65),host=createNativeFleetAdmission({...f.options,logicalStorageVerifier:f.logical()});t.after(()=>host.close());await host.start();
 const before=f.counters();await assert.rejects(host.runRetainedRead(sha('ordinary room'),s=>s.system.measureQualifiedLogicalStorage({scope:sha('ordinary room'),valid:()=>true}),()=>true));
 assert.equal(f.counters().requests,before.requests);
 const result=await host.measureQualifiedLogicalStorage();
 assert.equal(result.logicalStorage.tables[0].rowCount,65);assert.equal(result.logicalStorage.tables[0].quality,'measured_logical_lower_bound');assert.equal(result.logicalStorage.physicalBytes,null);
});
