
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash,generateKeyPairSync,sign}=require('node:crypto');
const {createNativeEvidenceAssessment:make}=require('./cloud-native-evidence-assessment.js');
const hash=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>x===null?'null':typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const DIGESTS=['accountDigest','databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'],resources=['databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest'];
const observer=observe=>({observe,reserve:async()=>true});
const NOW=1700000000000,fake=x=>hash('synthetic-only:'+x);
async function fixture(provider='Turso'){
 const {nativeQualificationSchemaDigest,nativeQualificationOperationInventoryDigest,nativeQualificationContracts,nativeQualificationChecks}=await import('./cloud-native-qualification.mjs');
 const pair=generateKeyPairSync('ed25519'),verificationKey=pair.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest=hash(pair.publicKey.export({type:'spki',format:'der'}));
 const candidate={provider,contract:nativeQualificationContracts[provider],...Object.fromEntries(DIGESTS.map(k=>[k,fake('candidate:'+k)])),schemaDigest:nativeQualificationSchemaDigest(provider)};
 const disposable={...candidate,...Object.fromEntries(resources.map(k=>[k,fake('disposable:'+k)]))};
 const excludedLiveResourceDigests=[...resources.map(k=>candidate[k]),fake('other-live-resource')],inventoryDigest=hash(JSON.stringify([...excludedLiveResourceDigests].sort()));
 const report={version:2,kind:'native_transport_qualification',source:'authenticated_hosted_isolated_execution',status:'verified',provider,attemptId:fake('attempt'),
  candidate,fixture:disposable,startedAt:NOW-60000,completedAt:NOW-50000,cleanedAt:NOW-40000,issuedAt:NOW-30000,expiresAt:NOW+60000,
  authorizationDigest:fake('approval'),setupInventoryDigest:fake('setup'),candidateInventoryDigest:inventoryDigest,operationInventoryDigest:nativeQualificationOperationInventoryDigest(),candidateMetadataDigest:fake('metadata'),hostedReportDigest:fake('report'),
  providerObservationDigest:fake('provider-response'),cleanupObservationDigest:fake('cleanup'),checks:Object.fromEntries(nativeQualificationChecks.map(k=>[k,true]))};
 // Synthetic signatures prove only the code's rejection/verification path,
 // never a real provider attestation.
 const envelope=(value=report)=>{const body=canonical(value);return {body,signature:sign(null,Buffer.from(body),pair.privateKey).toString('base64url')};};
 const c={candidate,excludedLiveResourceDigests,verificationKey,verificationKeyDigest,evidence:envelope()};
 const observe=(at=NOW)=>({status:'verified',source:'authenticated_provider_metadata',observedAt:at,descriptor:{...candidate},metadataDigest:fake('metadata'),inventoryDigest,
  nativeBindingVerified:true,principalScopeVerified:true,noUnrelatedAccess:true,freePlanVerified:true});
 return {c,report,envelope,observe,provider};
}
test('default and unavailable prerequisites do not invoke any observer or launch an experiment',async()=>{
 let reads=0;const f=await fixture(),hook=observer(async()=>{reads++;throw Error('unexpected');});
 const d=make({observers:{Turso:hook}});assert.equal(d.view().Turso.reason,'candidate_not_configured');await d.refresh();assert.equal(reads,0);
 for(const [patch,reason] of [[{verificationKey:null},'trusted_verifier_unavailable'],[{evidence:null},'signed_evidence_unavailable'],[{candidate:null},'candidate_not_configured']]){
  const m=make({configuration:{Turso:{...f.c,...patch}},observers:{Turso:hook},now:()=>NOW});
  assert.equal((await m.refresh()).Turso.reason,reason);assert.equal(reads,0);
 }
 const m=make({configuration:{Turso:f.c},now:()=>NOW});assert.equal((await m.refresh()).Turso.reason,'trusted_observer_unavailable');assert.equal(reads,0);
});
for(const provider of ['Cloudflare D1','Turso'])test(provider+' manual assessment independently observes twice, safe cache expires and no writer grant',async()=>{
 const f=await fixture(provider);let reads=0,at=NOW;
 const m=make({configuration:{[provider]:f.c},observers:{[provider]:observer(async request=>{
  reads++;assert.equal(request.provider,provider);assert(Object.isFrozen(request.candidate));assert(Object.isFrozen(request.excludedLiveResourceDigests));assert.equal(request.signal.aborted,false);return f.observe(at);
 })},now:()=>at});
 assert.equal(m.view()[provider].status,'not_run');assert.equal(reads,0);
 const a=m.refresh(),b=m.refresh();assert.deepEqual(await a,await b);assert.equal(reads,2);
 const result=m.view()[provider];assert.equal(result.status,'capability_confirmed');assert.equal(result.productionEligible,false);
 assert(!JSON.stringify(result).includes(f.c.candidate.databaseDigest));
 await m.refresh();assert.equal(reads,2);
 at=f.report.expiresAt;assert.equal(m.view()[provider].status,'stale');assert.equal(m.view()[provider].capabilityConfirmed,false);
 at=NOW-1;assert.equal(m.view()[provider].reason,'clock_unconfirmed');await m.refresh();assert.equal(reads,2);
});
test('invalid signature, expired report, scope mismatch and local fixture evidence do not read metadata',async()=>{
 const f=await fixture();let reads=0;
 for(const [evidence,reason] of [[{...f.c.evidence,body:f.c.evidence.body+' '},'evidence_signature_unconfirmed'],
 [f.envelope({...f.report,expiresAt:NOW}),'evidence_expired_or_unconfirmed'],
 [f.envelope({...f.report,candidate:{...f.report.candidate,bindingDigest:fake('wrong')}}),'scope_or_build_mismatch'],
 [f.envelope({...f.report,version:1}),'hosted_proof_required'],
 [f.envelope({...f.report,operationInventoryDigest:fake('different-method-inventory')}),'scope_or_build_mismatch'],
 [f.envelope({...f.report,source:'local_workerd'}),'hosted_proof_required']]){
  const m=make({configuration:{Turso:{...f.c,evidence}},observers:{Turso:observer(async()=>{reads++;return f.observe();})},now:()=>NOW});
  assert.equal((await m.refresh()).Turso.reason,reason);assert.equal(reads,0);
 }
});
test('fresh candidate identity changed across observations, uncached timestamp and malformed report denied',async()=>{
 const f=await fixture();let reads=0;
 const m=make({configuration:{Turso:f.c},observers:{Turso:observer(async()=>{
  const x=f.observe();if(++reads===2)x.descriptor={...x.descriptor,databaseDigest:fake('changed')};return x;
 })},now:()=>NOW});
 assert.equal((await m.refresh()).Turso.reason,'candidate_metadata_changed');assert.equal(reads,2);
 const cached=make({configuration:{Turso:f.c},observers:{Turso:observer(async()=>({...f.observe(),observedAt:NOW-1}))},now:()=>NOW});
 assert.equal((await cached.refresh()).Turso.reason,'candidate_metadata_unconfirmed');
 const fakeObserver=make({configuration:{Turso:f.c},observers:{Turso:observer(async()=>({status:'verified',secret:'private'}))},now:()=>NOW});
 const r=(await fakeObserver.refresh()).Turso;assert.equal(r.capabilityConfirmed,false);assert(!JSON.stringify(r).includes('private'));
});

test('reservation or background activity denial prevents any metadata dispatch',async()=>{
 const f=await fixture();let reserves=0,reads=0;
 const hooks={Turso:{reserve:async()=>{reserves++;return false;},observe:async()=>{reads++;return f.observe();}}};
 const m=make({configuration:{Turso:f.c},observers:hooks,now:()=>NOW});
 assert.equal((await m.refresh()).Turso.capabilityConfirmed,false);assert.equal(reserves,1);assert.equal(reads,0);
 const blocked=make({configuration:{Turso:f.c},observers:hooks,now:()=>NOW,canObserve:()=>false});
 assert.equal((await blocked.refresh()).Turso.capabilityConfirmed,false);assert.equal(reserves,1);assert.equal(reads,0);
});

test('sparse or inherited excluded-resource inventory never invokes any provider observer',async()=>{
 for(const provider of ['Cloudflare D1','Turso']){
   const f=await fixture(provider),sparse=f.c.excludedLiveResourceDigests.slice(),index=sparse.length-1;delete sparse[index];
   let reads=0;
   const check=async()=>{const m=make({configuration:{[provider]:{...f.c,excludedLiveResourceDigests:sparse}},observers:{[provider]:observer(async()=>{reads++;return f.observe();})},now:()=>NOW});
     assert.equal(m.view()[provider].reason,'configuration_unconfirmed');const r=(await m.refresh())[provider];assert.equal(r.reason,'configuration_unconfirmed');assert.equal(r.capabilityConfirmed,false);assert.equal(reads,0);};
   await check();const proto=Object.create(Array.prototype);proto[index]=f.c.excludedLiveResourceDigests[index];Object.setPrototypeOf(sparse,proto);await check();
 }
});

test('noncanonical or private verification pins never dispatch metadata',async()=>{
 const f=await fixture(),pub=f.c.verificationKey,secret=generateKeyPairSync('ed25519').privateKey;let reads=0;
 for(const verificationKey of [secret,secret.export({type:'pkcs8',format:'pem'}),pub+pub,pub+secret.export({type:'pkcs8',format:'pem'}),pub+'\n',pub.replace(/\n/g,'\r\n'),pub.replace(/[A-Za-z0-9+/]{59}=/,'A'.repeat(59)+'=')]){
  const m=make({configuration:{Turso:{...f.c,verificationKey}},observers:{Turso:observer(async()=>{reads++;return f.observe();})},now:()=>NOW});
  const r=(await m.refresh()).Turso;assert.equal(r.status,'blocked');assert.equal(r.reason,'configuration_unconfirmed');assert.equal(r.capabilityConfirmed,false);assert.equal(r.productionEligible,false);assert.equal(reads,0);
 }
});
