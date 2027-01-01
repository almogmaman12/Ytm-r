import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {assembleNativeEvidenceDraft,canonicalEvidence,nativeEvidenceAssemblyRequirements as required} from './cloud-native-evidence-assembly.mjs';
import {nativeQualification,nativeQualificationContracts,nativeQualificationSchemaDigest} from './cloud-native-qualification.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),at=Date.parse('2026-12-31T12:00:00Z');
const key=()=>{const pair=generateKeyPairSync('ed25519');return {privateKey:pair.privateKey,pin:{publicKey:pair.publicKey.export({format:'pem',type:'spki'}),fingerprint:sha(pair.publicKey.export({format:'der',type:'spki'}))}};};
const keys=Object.fromEntries(['hosted','operator','observer'].map(k=>[k,key()]));
const trustedKeys=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,v.pin]));
const seal=(body,role)=>{const raw=canonicalEvidence(body);return {body:raw,signature:sign(null,Buffer.from(raw),keys[role].privateKey).toString('base64url')};};
const resources=['databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest'];
const metricKeys=['rowsRead','rowsWritten','storageBytes'];
const metric=n=>Object.fromEntries(metricKeys.map(k=>[k,n]));
function fixture(provider='Cloudflare D1'){
  const base={provider,contract:nativeQualificationContracts[provider],accountDigest:sha('synthetic account'),regionDigest:sha('region'),adapterDigest:sha('adapter'),transportDigest:sha('transport'),schemaDigest:nativeQualificationSchemaDigest(provider)};
  const descriptor=label=>({...base,...Object.fromEntries(resources.map(k=>[k,sha(label+k)]))});
  const candidate=descriptor('candidate'),fixture=descriptor('fixture'),excludedLiveResourceDigests=[...resources.map(k=>candidate[k]),sha('unrelated live DB')];
  const inv=sha(JSON.stringify([...excludedLiveResourceDigests].sort())),setupInventoryDigest=sha('before/after authenticated full inventory');
  const common={status:'verified',attemptId:sha('synthetic independent attempt'),candidate,fixture};
  const val={
    hosted:{...common,kind:'hosted_execution_report',source:'authenticated_hosted_isolated_execution',startedAt:at-180000,completedAt:at-90000,hostedLogDigest:sha('synthetic hosted log'),
      ...Object.fromEntries(Object.entries(required).map(([key,names])=>[key,Object.fromEntries(names.map(name=>[name,sha(key+name)]))]))},
    scope:{...common,kind:'isolated_scope_authorization',source:'independent_operator_review',authorizedAt:at-240000,expiresAt:at-60000,setupInventoryDigest,candidateInventoryDigest:inv,
      isolatedOnly:true,freeOnly:true,soleWriter:true,noUnrelatedAccess:true,quotaReserve:metric(100),quotaBeforeDigest:sha('synthetic before quota')},
    observation:{...common,kind:'independent_provider_observation',source:'authenticated_provider_metadata_and_usage',observedAt:at-1000,metadataDigest:sha('synthetic metadata'),
      candidateInventoryDigest:inv,nativeBindingVerified:true,principalScopeVerified:true,noUnrelatedAccess:true,freePlanVerified:true,actualProviderMetrics:true,
      quotaAfterDigest:sha('synthetic quota after'),actualUse:metric(10),remainingBefore:metric(1000)},
    cleanup:{...common,kind:'independent_cleanup_observation',source:'authenticated_provider_cleanup',cleanedAt:at-20000,beforeInventoryDigest:setupInventoryDigest,
      afterInventoryDigest:setupInventoryDigest,removedResourceDigests:resources.map(k=>fixture[k]),cleanupLogDigest:sha('synthetic cleanup'),
      inventoryAuthenticatedComplete:true,tokenRevoked:true,temporaryAuthorizationRemoved:true}
  };
  const role={hosted:'hosted',scope:'operator',observation:'observer',cleanup:'observer'};
  const args=()=>({candidate,excludedLiveResourceDigests,trustedKeys,now:()=>at,envelopes:Object.fromEntries(Object.entries(val).map(([k,v])=>[k,seal(v,role[k])]))});
  return {val,args,candidate,excludedLiveResourceDigests,inventoryDigest:inv};
}

test('synthetic complete signed artifact fixture creates only unsigned draft; existing verifier requires its separate final signature',async()=>{
  assert.deepEqual(Object.values(required).map(a=>a.length),[20,68,18,9]);
  for(const provider of ['Cloudflare D1','Turso']){
    const f=fixture(provider),draft=assembleNativeEvidenceDraft(f.args());
    assert.equal(draft.status,'unsigned_review_draft');assert.equal(draft.productionEligible,false);assert.equal(draft.authorityGranted,false);assert.equal(draft.capabilityConfirmed,false);
    assert.equal(draft.bodyDigest,sha(draft.body));assert.equal('signature' in draft,false);
    const body=JSON.parse(draft.body);assert.equal(body.version,2);assert.equal(body.checks.all68Operations,true);assert.equal(body.operationInventoryDigest,sha(JSON.stringify(Object.keys(f.val.hosted.operations).sort())));assert.deepEqual(Object.keys(body.checks).sort(),[...required.checks].sort());
    assert.equal(body.candidateMetadataDigest,f.val.observation.metadataDigest);assert.equal(body.hostedReportDigest,sha(canonicalEvidence(f.val.hosted)));
    const external=key();let evidence=draft,reads=0;
    const k=nativeQualification({candidate:f.candidate,excludedLiveResourceDigests:f.excludedLiveResourceDigests,verificationKey:external.pin.publicKey,
      verificationKeyDigest:external.pin.fingerprint,readEvidence:async()=>evidence,now:()=>at,
      observeCandidate:async()=>{reads++;return {status:'verified',source:'authenticated_provider_metadata',observedAt:at,descriptor:f.candidate,
        metadataDigest:f.val.observation.metadataDigest,inventoryDigest:f.inventoryDigest,nativeBindingVerified:true,principalScopeVerified:true,noUnrelatedAccess:true,freePlanVerified:true};}});
    assert.equal((await k.assess()).capabilityConfirmed,false);assert.equal(reads,0);
    // Synthetic signing in test only. The assembler cannot sign or access this key.
    evidence={body:draft.body,signature:sign(null,Buffer.from(draft.body),external.privateKey).toString('base64url')};
    const checked=await k.assess();assert.equal(checked.capabilityConfirmed,true);assert.equal(checked.productionEligible,false);assert.equal(reads,2);
  }
});

test('existing incomplete hosted rehearsal, local reports, and missing/extra coverage all fail closed even if an artifact signature is valid',()=>{
  const denied=change=>{const f=fixture();change(f.val);assert.throws(()=>assembleNativeEvidenceDraft(f.args()),/unconfirmed/);};
  denied(v=>{v.hosted={status:'rehearsal_verified',productionEligible:false,hostedQualificationComplete:false,checks:['exactEmptySchemaAndSeal'],limitations:['syntheticAuthorityOnly']};});
  denied(v=>v.hosted.source='local_synthetic_execution');
  for(const [group,entries] of Object.entries(required)){
    denied(v=>delete v.hosted[group][entries[0]]);
    denied(v=>v.hosted[group].unknown=sha('unknown'));
    denied(v=>v.hosted[group][entries[0]]=true);
  }
});
test('independent scope, attempt binding, provider quotas, candidate metadata and exact cleanup are mandatory',()=>{
  const deny=change=>{const f=fixture();change(f.val);assert.throws(()=>assembleNativeEvidenceDraft(f.args()),/unconfirmed/);};
  deny(v=>v.scope.attemptId=sha('other attempt'));
  deny(v=>v.scope.authorizedAt=at);
  deny(v=>v.scope.soleWriter=false);
  deny(v=>v.scope.freeOnly=false);
  deny(v=>v.scope.expiresAt=at-200000);
  deny(v=>v.scope.quotaReserve.rowsRead=500001);
  deny(v=>v.observation.observedAt=at-310000);
  deny(v=>v.observation.actualProviderMetrics=false);
  deny(v=>v.observation.actualUse.rowsRead=101);
  deny(v=>v.observation.remainingBefore.storageBytes=999);
  deny(v=>v.observation.nativeBindingVerified=false);
  deny(v=>v.observation.candidateInventoryDigest=sha('unrelated inventory'));
  deny(v=>v.cleanup.cleanedAt=at-200000);
  deny(v=>v.cleanup.afterInventoryDigest=sha('missing unrelated resource'));
  deny(v=>v.cleanup.removedResourceDigests.pop());
  deny(v=>v.cleanup.tokenRevoked=false);
  deny(v=>v.cleanup.temporaryAuthorizationRemoved=false);
  deny(v=>{for(const x of Object.values(v))x.fixture.databaseDigest=x.candidate.databaseDigest;});
});
test('tampered/noncanonical bodies and wrong or reused independently pinned keys are rejected',()=>{
  const f=fixture(),args=f.args();args.envelopes.hosted.body+=' ';assert.throws(()=>assembleNativeEvidenceDraft(args),/unconfirmed/);
  const fresh=f.args();const raw=' '+fresh.envelopes.hosted.body;fresh.envelopes.hosted={body:raw,signature:sign(null,Buffer.from(raw),keys.hosted.privateKey).toString('base64url')};assert.throws(()=>assembleNativeEvidenceDraft(fresh),/unconfirmed/);
  const wrong=f.args();wrong.envelopes.hosted=seal(f.val.hosted,'operator');assert.throws(()=>assembleNativeEvidenceDraft(wrong),/unconfirmed/);
  const reused=f.args();reused.trustedKeys={...trustedKeys,observer:trustedKeys.operator};assert.throws(()=>assembleNativeEvidenceDraft(reused),/unconfirmed/);
  const sparse=f.args();sparse.excludedLiveResourceDigests.length++;assert.throws(()=>assembleNativeEvidenceDraft(sparse),/unconfirmed/);
  const inherited=f.args();const list=[...inherited.excludedLiveResourceDigests];delete list[list.length-1];Object.setPrototypeOf(list,Object.assign(Object.create(Array.prototype),{[list.length-1]:sha('inherited')}));inherited.excludedLiveResourceDigests=list;assert.throws(()=>assembleNativeEvidenceDraft(inherited),/unconfirmed/);
  const badPin=f.args();badPin.trustedKeys={...trustedKeys,hosted:{...trustedKeys.hosted,fingerprint:sha('wrong pinned key')}};assert.throws(()=>assembleNativeEvidenceDraft(badPin),/unconfirmed/);
});

test('key pins must be exactly one public-only canonical Ed25519 SPKI PEM; no malformed, private, object, duplicated role or fingerprint inputs',()=>{
  const f=fixture();
  const deny=trustedKeys=>assert.throws(()=>assembleNativeEvidenceDraft({...f.args(),trustedKeys}),/unconfirmed/);
  const valid=trustedKeys.hosted.publicKey,privatePem=keys.hosted.privateKey.export({format:'pem',type:'pkcs8'});
  for(const publicKey of [privatePem,keys.hosted.privateKey,valid+'\n',valid+valid,valid+privatePem,valid.replace(/\n/g,'\r\n'),
      valid.replace('BEGIN PUBLIC KEY','BEGIN PRIVATE KEY'),valid.replace(/[A-Za-z0-9+/]{59}=/,'A'.repeat(59)+'='),valid.replace(/=/,'?'),null]){
    deny({...trustedKeys,hosted:{...trustedKeys.hosted,publicKey}});
  }
  deny({...trustedKeys,extra:trustedKeys.hosted});
  deny({hosted:trustedKeys.hosted,operator:trustedKeys.operator});
  deny({...trustedKeys,observer:trustedKeys.hosted});
  deny({...trustedKeys,observer:{...trustedKeys.observer,fingerprint:trustedKeys.hosted.fingerprint}});
});
