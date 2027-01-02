import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {
 singleSurvivorAcceptanceManifest as manifest,singleSurvivorManifestDigest as manifestDigest,
 canonicalSingleSurvivorRecord as canonical,singleSurvivorRecordDigest as digest,validateSingleSurvivorPlan,createSingleSurvivorEvidenceVerifier
} from './cloud-single-survivor-certification.mjs';
const keys=generateKeyPairSync('ed25519');
const verificationKey=keys.publicKey.export({type:'spki',format:'pem'});
const verificationKeyDigest=createHash('sha256').update(keys.publicKey.export({type:'spki',format:'der'})).digest('hex');
const now=1800000000000,windowStart=now-3600000,windowEnd=now-5000;
const h=x=>createHash('sha256').update(x).digest('hex');
const fixture=()=>{
 let n=0;const d=()=>h('synthetic-only-'+(++n));
 const meters=names=>[...names].sort().map(meter=>({meter,maxConsumption:100}));
 const plan={version:1,kind:'fixed_four_hosted_single_survivor_plan',manifestDigest,mainCommit:'a'.repeat(40),
 sourceTreeDigest:d(),workflowDigest:d(),entrypointDigest:d(),authorizationDigest:d(),excludedResourceDigests:[d(),d()].sort(),
 windowStart,windowEnd,scenarios:manifest.scenarios.map(s=>({provider:s.provider,
 resources:Object.fromEntries(['appDatabase','appDeployment','nativeBinding','appPrincipal','doNamespace','doObject','doDeployment','doPrincipal'].map(k=>[k,d()])),
 custodyScopeDigest:d(),custodyKind:s.provider==='Supabase'?'supabase_vault':'independent_encrypted_custody',
 transferFault:{oldProvider:s.deniedProviders[0],oldDatabase:d(),oldDeployment:d(),oldPrincipal:d(),authorizationDigest:d(),
 quota:meters(manifest.scenarios.find(x=>x.provider===s.deniedProviders[0]).minimumQuotaMeters)},
 appQuota:meters(s.minimumQuotaMeters),authorityQuota:meters(manifest.authorityMeters)}))};
 const pins={expectedPlanDigest:digest(plan),currentMainCommit:plan.mainCommit,currentSourceTreeDigest:plan.sourceTreeDigest,currentWorkflowDigest:plan.workflowDigest,currentEntrypointDigest:plan.entrypointDigest};
 const phaseStartedAt=windowStart+1000,phaseCompletedAt=windowStart+6000,startedAt=windowStart+10000,completedAt=windowStart+100000,cleanedAt=windowStart+120000;
 const quota=(plan,end=completedAt)=>plan.map(p=>({meter:p.meter,source:'authenticated_provider_meter',observedBeforeAt:phaseStartedAt-100,
 observedAfterAt:end+100,periodEnd:now+10000,limit:10000,usedBefore:20,usedAfter:30,reserved:100,receiptDigest:d(),freePlan:true}));
 // Synthetic records are intentionally test fixtures only. The verifier is
 // pinned by test code, never by untrusted evidence; no provider calls occur.
 const reports=manifest.scenarios.map((s,i)=>{
 const p=plan.scenarios[i],head=d(),key=d(),history=d();return {version:2,kind:'four_way_single_survivor_hosted_report',source:'authenticated_hosted_isolated_execution',
 planDigest:pins.expectedPlanDigest,manifestDigest,provider:s.provider,contract:s.contract,
 mainCommit:plan.mainCommit,sourceTreeDigest:plan.sourceTreeDigest,workflowDigest:plan.workflowDigest,entrypointDigest:plan.entrypointDigest,
 runId:String(i+1),runAttempt:1,startedAt,completedAt,cleanedAt,issuedAt:cleanedAt+10,expiresAt:now+20000,resources:p.resources,
 scopeEvidence:{source:'authenticated_provider_and_runner_observation',nativeAppDatabaseCount:1,applicationDatabaseDigest:p.resources.appDatabase,
 authorityStorage:'sqlite_durable_object',authorityApplicationBindings:0,rawFallbackCalls:0,productionAccesses:0,legacyPgAcceptorCalls:0,legacyDbJournalBindings:0,
 deniedProviders:s.deniedProviders.map(provider=>({provider,state:'unavailable',credentialsPresent:false,outboundAttempts:0,denialReceiptDigest:d()})),
 nativeTransportDigest:d(),providerMetadataDigest:d(),egressTraceDigest:d(),isolatedInventoryDigest:d(),authorityBindingDigest:d()},
 coldProcessEvidence:{entrypoint:'server/server.js',launchMode:'actual_relay_entrypoint',firstProcess:d(),freshProcess:d(),freshStorage:true,configuredKeyRetained:true,
 finalReadbackDigest:d(),initialJournalHead:d(),finalJournalHead:head},
 disasterKeyRecovery:{source:'authenticated_independent_encrypted_custody_restore',recoveryProcess:d(),
 initialConfiguredKeyPresent:false,warmRenderSecretUsed:false,supabaseVaultAccesses:s.provider==='Supabase'?1:0,authorizedCustody:true,plaintextExposed:false,
 custodyKind:p.custodyKind,custodyScopeDigest:p.custodyScopeDigest,custodyReceiptDigest:d(),recoveryReceiptDigest:d(),previousKeyFingerprint:key,recoveredKeyFingerprint:key,
 expectedJournalHead:head,recoveredJournalHead:head,expectedHistoryDigest:history,recoveredHistoryDigest:history},
 oldOwnerLateCommit:{source:'separately_authorized_hosted_transfer_fault',oldProvider:p.transferFault.oldProvider,oldDatabase:p.transferFault.oldDatabase,
 oldDeployment:p.transferFault.oldDeployment,oldPrincipal:p.transferFault.oldPrincipal,authorizationDigest:p.transferFault.authorizationDigest,
 phaseStartedAt,transferConfirmedAt:phaseStartedAt+1000,physicalCommitObservedAt:phaseStartedAt+2000,phaseCompletedAt,
 oldResourcesCleanedAt:phaseCompletedAt+100,oldEpoch:1,newEpoch:2,oldPhysicalCommitObserved:true,oldLogicalAcceptances:0,oldApplicationAcks:0,
 oldReadExposures:0,oldPublicSideEffects:0,oldProviderDeniedAfterPhase:true,transferReceiptDigest:d(),latePhysicalCommitReceiptDigest:d(),
 acceptanceRejectionReceiptDigest:d(),readIsolationReceiptDigest:d(),sideEffectAbsenceReceiptDigest:d(),oldRevocationReceiptDigest:d(),
 quota:quota(p.transferFault.quota,phaseCompletedAt)},
 tables:Object.fromEntries(manifest.tables.map(name=>{const target=d();return [name,{source:'independent_native_readback',expectedDigest:target,nativeReadbackDigest:target,receiptDigest:d()}]})),
 services:Object.fromEntries(manifest.services.map(name=>[name,{source:'relay_http_or_ws',entrypoint:'server/server.js',observedOutcome:'passed',receiptDigest:d()}])),
 operations:Object.fromEntries(Object.entries(manifest.operations).map(([name,effect])=>[name,{source:'actual_relay_service_named_dispatch',effect,nativeReceiptDigest:d(),
 applicationReceiptDigest:d(),journalReceiptDigest:effect==='write'?d():null,ackAfterNativeAndJournal:effect==='write',
 ...(name==='measureTableStorage'?{measurement:{version:1,metric:s.tableStorageMeasurement.metric,source:'actual_native_guarded_read',
  physicalCapabilityAvailable:s.tableStorageMeasurement.physicalCapabilityAvailable,nativeActionCompleted:true,nativeBatches:1,quotaSource:false,table:'ytmr_devices_v1',
  physicalBytes:s.tableStorageMeasurement.physicalCapabilityAvailable?'8192':null,logicalBytes:s.tableStorageMeasurement.physicalCapabilityAvailable?null:'123',
  rowsSampled:s.tableStorageMeasurement.physicalCapabilityAvailable?null:1,quality:s.tableStorageMeasurement.physicalCapabilityAvailable?'exact_physical_relation_bytes':'exact_bounded_logical',
  measurementReceiptDigest:d(),meterReservationReceiptDigest:d()}}:{})}])),
 faults:Object.fromEntries(manifest.faults.map(name=>[name,{source:name==='do-account-quota-denied'?'hosted_simulated_quota_denial_no_production_consumption':'hosted_fault_injection_and_independent_readback',outcome:s.faultOutcomes[name]??'passed',receiptDigest:d()}])),
 quota:{app:quota(p.appQuota),authority:quota(p.authorityQuota)},cleanupDigest:d()};
 });
 return {plan,pins,reports};
};
const envelope=r=>{const body=canonical(r);return {body,signature:sign(null,Buffer.from(body),keys.privateKey).toString('base64url')};};
const make=f=>createSingleSurvivorEvidenceVerifier({plan:f.plan,expectedPlanDigest:f.pins.expectedPlanDigest,verificationKey,verificationKeyDigest,
 readCurrentBuild:()=>{const {expectedPlanDigest,...current}=f.pins;return current;},clock:()=>now});
function assess(f){try{return make(f).assess({envelopes:f.reports.map(envelope)});}catch{return {status:'blocked',productionEligible:false,authorityGranted:false};}}
test('immutable fixed inventory and four scenarios; validates exact synthetic shape only',()=>{
 const f=fixture();assert.equal(manifest.tables.length,18);assert.equal(manifest.services.length,9);assert.equal(Object.keys(manifest.operations).length,68);
 assert.equal(Object.values(manifest.operations).filter(x=>x==='write').length,41);
 assert.ok(Object.isFrozen(manifest.scenarios[0].deniedProviders));assert.throws(()=>manifest.tables.push('bad'));
 const p=validateSingleSurvivorPlan(f.plan,f.pins);assert.ok(Object.isFrozen(p.scenarios[0].resources));assert.equal(assess(f).capabilityConfirmed,true);
 assert.equal(assess(f).productionEligible,false);assert.equal(assess(f).authorityGranted,false);
});
const cases=[
 ['old main',f=>f.pins.currentMainCommit='b'.repeat(40)],
 ['altered plan',f=>f.plan.authorizationDigest='f'.repeat(64)],
 ['live DB alias even when plan repinned',f=>{f.plan.scenarios[0].resources.appDatabase=f.plan.excludedResourceDigests[0];f.pins.expectedPlanDigest=digest(f.plan)}],
 ['cross scenario DB reuse even when plan repinned',f=>{f.plan.scenarios[1].resources.appDatabase=f.plan.scenarios[0].resources.appDatabase;f.pins.expectedPlanDigest=digest(f.plan)}],
 ['one missing run',f=>f.reports.pop()],['one local run',f=>f.reports[0].source='local_fixture'],
 ['same run',f=>f.reports[1].runId=f.reports[0].runId],['rerun',f=>f.reports[0].runAttempt=2],
 ['other DB access',f=>f.reports[3].scopeEvidence.deniedProviders[2].outboundAttempts=1],
 ['other DB credentials',f=>f.reports[3].scopeEvidence.deniedProviders[2].credentialsPresent=true],
 ['second physical app DB',f=>f.reports[2].scopeEvidence.nativeAppDatabaseCount=2],
 ['DO app binding',f=>f.reports[2].scopeEvidence.authorityApplicationBindings=1],
 ['legacy raw fallback',f=>f.reports[0].scopeEvidence.rawFallbackCalls=1],
 ['production access',f=>f.reports[0].scopeEvidence.productionAccesses=1],
 ['fixture-only entrypoint',f=>f.reports[0].coldProcessEvidence.launchMode='fixture'],
 ['same process',f=>f.reports[0].coldProcessEvidence.freshProcess=f.reports[0].coldProcessEvidence.firstProcess],
 ['same journal head',f=>f.reports[0].coldProcessEvidence.finalJournalHead=f.reports[0].coldProcessEvidence.initialJournalHead],
 ['wrong table digest',f=>f.reports[0].tables[manifest.tables[0]].nativeReadbackDigest=h('bad')],
 ['missing table',f=>delete f.reports[1].tables[manifest.tables[0]]],
 ['missing service',f=>delete f.reports[1].services[manifest.services[0]]],
 ['fake service',f=>f.reports[1].services[manifest.services[0]].source='local_fixture'],
 ['missing operation',f=>delete f.reports[0].operations.loadLayout],
 ['reclassified read-shaped write',f=>Object.assign(f.reports[2].operations.loadCalendar,{effect:'read',journalReceiptDigest:null,ackAfterNativeAndJournal:false})],
 ['write no durable prior ACK',f=>f.reports[3].operations.saveLayout.ackAfterNativeAndJournal=false],
 ['duplicate evidence',f=>f.reports[0].operations.loadLayout.nativeReceiptDigest=f.reports[0].operations.loadCalendar.nativeReceiptDigest],
 ['fault skipped',f=>delete f.reports[3].faults['post-accept-pre-native-kill']],
 ['fault failed',f=>f.reports[3].faults['post-accept-pre-native-kill'].outcome='failed'],
 ['quota unverifiable',f=>f.reports[2].quota.app[0].source='estimated'],
 ['quota exceeded',f=>f.reports[2].quota.app[0].usedAfter=1000],
 ['quota reset',f=>f.reports[2].quota.app[0].periodEnd=f.reports[2].completedAt],
 ['expired permission',f=>f.reports[0].cleanedAt=now+10000],
 ['stale report',f=>f.reports[0].expiresAt=now],
 ['missing cleanup',f=>f.reports[0].cleanupDigest=null],
 ['PG acceptor used',f=>f.reports[2].scopeEvidence.legacyPgAcceptorCalls=1],
 ['DB journal binding',f=>f.reports[3].scopeEvidence.legacyDbJournalBindings=1],
 ['D1 loss falsely reported healthy',f=>f.reports[2].faults['d1-logical-loss-do-reachable'].outcome='selected_db_available'],
 ['Cloudflare complete loss falsely available',f=>f.reports[0].faults['complete-cloudflare-loss'].outcome='selected_db_available'],
 ['DO quota consumed instead of simulated',f=>f.reports[0].faults['do-account-quota-denied'].source='hosted_fault_injection_and_independent_readback'],
 ['normal reboot lacks configured key continuity proof',f=>f.reports[0].coldProcessEvidence.configuredKeyRetained=false],
 ['unapproved disaster custody scope',f=>f.reports[0].disasterKeyRecovery.custodyScopeDigest=h('unapproved')],
 ['missing non-Supabase disaster key recovery',f=>f.reports[0].disasterKeyRecovery=null],
 ['disaster recovery borrowed warm Render key',f=>f.reports[2].disasterKeyRecovery.warmRenderSecretUsed=true],
 ['disaster recovery borrowed Supabase vault',f=>f.reports[3].disasterKeyRecovery.supabaseVaultAccesses=1],
 ['disaster recovery had key configured',f=>f.reports[0].disasterKeyRecovery.initialConfiguredKeyPresent=true],
 ['disaster recovery same process',f=>f.reports[0].disasterKeyRecovery.recoveryProcess=f.reports[0].coldProcessEvidence.freshProcess],
 ['disaster recovery altered history',f=>f.reports[2].disasterKeyRecovery.recoveredHistoryDigest=h('bad')],
 ['disaster recovery different key',f=>f.reports[3].disasterKeyRecovery.recoveredKeyFingerprint=h('bad')],
 ['disaster recovery unauthorized',f=>f.reports[0].disasterKeyRecovery.authorizedCustody=false],
 ['missing Supabase disaster key recovery',f=>f.reports[1].disasterKeyRecovery=null],
 ['Supabase Vault custody no actual Vault use',f=>f.reports[1].disasterKeyRecovery.supabaseVaultAccesses=0],
 ['Supabase disaster borrowed warm Render key',f=>f.reports[1].disasterKeyRecovery.warmRenderSecretUsed=true],
 ['late commit never observed',f=>f.reports[0].oldOwnerLateCommit.oldPhysicalCommitObserved=false],
 ['physical commit before transfer',f=>f.reports[0].oldOwnerLateCommit.physicalCommitObservedAt=f.reports[0].oldOwnerLateCommit.transferConfirmedAt],
 ['old owner logical acceptance',f=>f.reports[1].oldOwnerLateCommit.oldLogicalAcceptances=1],
 ['old owner ACK',f=>f.reports[1].oldOwnerLateCommit.oldApplicationAcks=1],
 ['old owner exposed read',f=>f.reports[2].oldOwnerLateCommit.oldReadExposures=1],
 ['old owner public side effect',f=>f.reports[3].oldOwnerLateCommit.oldPublicSideEffects=1],
 ['transfer fixture stays available during survivor',f=>f.reports[3].oldOwnerLateCommit.oldResourcesCleanedAt=f.reports[3].startedAt+1],
 ['transfer old DB scope mismatch',f=>f.reports[3].oldOwnerLateCommit.oldDatabase=h('unapproved')],
 ['old provider transfer quota missing',f=>f.reports[3].oldOwnerLateCommit.quota.pop()],
 ['live eligibility injected',f=>f.reports[0].productionEligible=true]
];
for(const [name,edit] of cases)test('reject '+name,()=>{const f=fixture();edit(f);const a=assess(f);assert.equal(a.status,'blocked');assert.equal(a.productionEligible,false);assert.equal(a.authorityGranted,false);});
test('untrusted signature or duplicate canonical fields rejected',()=>{
 const f=fixture(),es=f.reports.map(envelope);
 const verifier=make(f);
 assert.equal(verifier.assess({envelopes:es,verificationKeyDigest:h('bad')}).status,'blocked');
 assert.equal(verifier.assess({envelopes:es,plan:f.plan}).status,'blocked');
 const rogue=generateKeyPairSync('ed25519');
 const signature=es[0].signature;es[0].signature=sign(null,Buffer.from(es[0].body),rogue.privateKey).toString('base64url');
 assert.equal(verifier.assess({envelopes:es}).status,'blocked');es[0].signature=signature;
 const body='{"version":2,'+es[0].body.slice(1);
 es[0]={body,signature:sign(null,Buffer.from(body),keys.privateKey).toString('base64url')};
 assert.equal(verifier.assess({envelopes:es}).status,'blocked');
});
test('trusted verifier retains exact approved plan and refreshes build pins per assessment',()=>{
 const f=fixture(),verifier=make(f),es=f.reports.map(envelope);
 f.plan.authorizationDigest=h('changed');
 assert.equal(verifier.assess({envelopes:es}).capabilityConfirmed,true);
 f.pins.currentMainCommit='c'.repeat(40);
 assert.equal(verifier.assess({envelopes:es}).status,'blocked');
});

test('approved logical SQLite measurement requires actual native bounded receipt; never passive, physical estimate or quota substitute',()=>{
 const valid=fixture();assert.equal(manifest.version,2);assert.equal(assess(valid).capabilityConfirmed,true);
 for(const [provider,patch] of [[2,{source:'authenticated_retained_snapshot'}],[3,{nativeActionCompleted:false}],[2,{nativeBatches:0}],
  [3,{physicalBytes:'4096'}],[2,{physicalCapabilityAvailable:true}],[3,{quotaSource:true}],[2,{quality:'estimated'}],
  [3,{quality:'measured_logical_lower_bound',rowsSampled:65}],[2,{rowsSampled:0}],[2,{logicalBytes:'0'}],[3,{metric:'postgres_total_relation_bytes'}],
  [0,{metric:'sqlite_cast_blob_payload_bytes',physicalCapabilityAvailable:false,physicalBytes:null,logicalBytes:'12',rowsSampled:1,quality:'exact_bounded_logical'}],
  [1,{physicalBytes:null}],[2,{measurementReceiptDigest:null}],[3,{meterReservationReceiptDigest:null}]]){
  const f=fixture();Object.assign(f.reports[provider].operations.measureTableStorage.measurement,patch);assert.equal(assess(f).status,'blocked');
 }
 const old=fixture();old.reports[2].version=1;delete old.reports[2].operations.measureTableStorage.measurement;assert.equal(assess(old).status,'blocked');
 const reused=fixture();reused.reports[2].operations.measureTableStorage.measurement.meterReservationReceiptDigest=reused.reports[2].operations.measureTableStorage.nativeReceiptDigest;assert.equal(assess(reused).status,'blocked');
});

test('private immutable production enrollment recognizes DO-only proof, never universal alternate authority or production activation',async t=>{
 const {mkdtemp,mkdir,writeFile,chmod,symlink,rm,readFile}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {default:loader}=await import('./cloud-native-production-enrollment.js');
 const dir=await mkdtemp(join(tmpdir(),'ytmr-enrollment-fixture-'));t.after(()=>rm(dir,{recursive:true,force:true}));await chmod(dir,0o700);
 const f=fixture(),entrypointDigest=h(await readFile(new URL('./server.js',import.meta.url)));
 f.plan.entrypointDigest=entrypointDigest;f.pins.currentEntrypointDigest=entrypointDigest;f.pins.expectedPlanDigest=digest(f.plan);
 for(const r of f.reports){r.entrypointDigest=entrypointDigest;r.planDigest=f.pins.expectedPlanDigest;}
 const reports=f.reports.map(envelope),qualificationEvidenceDigest=h(JSON.stringify(reports.map(x=>h(x.body))));
 const ek=generateKeyPairSync('ed25519'),bk=generateKeyPairSync('ed25519'),keyId=k=>h(k.publicKey.export({type:'spki',format:'der'})),pem=k=>k.publicKey.export({type:'spki',format:'pem'});
 const signed=(k,v)=>{const body=JSON.stringify(v);return {body,signature:sign(null,Buffer.from(body),k.privateKey).toString('base64url')};};
 const releaseDigest=h('synthetic release'),legacyRetirementEvidenceDigest=h('synthetic retirement'),escrowEvidenceDigest=h('synthetic escrow');
 const initial={provider:'Neon',namespace:h('ns'),deploymentDigest:h('dep'),resourceDigest:h('app'),qualificationDigest:h('qual'),journalResourceDigest:h('log'),
  verificationKeyDigest:h('journal verifier'),journalKeyDigest:h('journal key'),generation:h('incumbent'),epoch:'1',revision:'0',index:'1',authorityDigest:h('authority'),headDigest:h('head'),digest:h('state'),commitMarginMs:1000,uncertaintyMs:1000};
 const profile={provider:initial.provider,resourceDigest:initial.resourceDigest,qualificationDigest:initial.qualificationDigest,journalDomain:'Cloudflare DO',journalResourceDigest:initial.journalResourceDigest,
  verificationKeyDigest:initial.verificationKeyDigest,journalKeyDigest:initial.journalKeyDigest,custodyDigest:escrowEvidenceDigest,budgetDigest:h('budget'),retentionResourceDigest:h('retention')};
 const deployment={namespace:initial.namespace,deploymentDigest:initial.deploymentDigest,releaseDigest,hostedEvidenceDigest:qualificationEvidenceDigest,legacyRetirementDigest:legacyRetirementEvidenceDigest,profiles:[profile]};
 const e={version:1,kind:'ytmr-production-independent-host-enrollment-v1',authorityProfile:'do-capability-only-v1',releaseDigest,deployment,initial,
  custodians:[0,1,2,3].map(i=>({mode:i===3?'admission':'lease',signerDigest:h('signer '+i),endpointDigests:[h('endpoint '+i)]})),
  hostBootstrapVerifierDigest:h('bootstrap'),qualificationEvidenceDigest,journalEvidenceDigest:h('journal evidence'),retentionEvidenceDigest:h('retention evidence'),
  escrowEvidenceDigest,legacyRetirementEvidenceDigest,issuedAt:now-1000,expiresAt:now+10000};
 const {expectedPlanDigest,...currentBuild}=f.pins;
 const buildProof=signed(bk,{version:1,kind:'ytmr-authenticated-current-deployed-build-v1',...currentBuild,releaseDigest,issuedAt:now-500,expiresAt:now+10000});
 const file=join(dir,'enrollment.json'),opts={file,enrollmentKey:pem(ek),enrollmentKeyDigest:keyId(ek),buildKey:pem(bk),buildKeyDigest:keyId(bk),
  qualificationKey:verificationKey,qualificationKeyDigest:verificationKeyDigest,expectedReleaseDigest:releaseDigest,expectedLegacyRetirementDigest:legacyRetirementEvidenceDigest,expectedPlanDigest,currentBuild,clock:()=>now,elapsed:()=>100};
 const write=async(e,proofs=reports)=>{const raw=JSON.stringify({enrollment:signed(ek,e),buildProof,plan:f.plan,reports:proofs});await writeFile(file,raw,{mode:0o600});return h(raw);};
 const expectedFileDigest=await write(e);
 const result=await loader.inspectEnrollmentFile({...opts,expectedFileDigest});
 assert.deepEqual(result,{status:'do_only_capability_preflight',authorityProfile:'do-capability-only-v1',universalSingleSurvivorVerified:false,productionEligible:false,authorityGranted:false,applicationAck:false});
 assert.throws(()=>loader.createEnrolledBootstrapView(result,{}));
 await assert.rejects(loader.loadProductionIndependentEnrollment());
 // A valid independent-signer envelope naming a different architecture is
 // insufficient; no equivalent non-DO hosted verifier exists.
 await assert.rejects(loader.inspectEnrollmentFile({...opts,expectedFileDigest:await write({...e,authorityProfile:'independent-custodian-v1'})}));
 await assert.rejects(loader.inspectEnrollmentFile({...opts,expectedFileDigest:await write(e,reports.slice(0,3))}));
 await write(e);await chmod(file,0o644);await assert.rejects(loader.inspectEnrollmentFile({...opts,expectedFileDigest}));await chmod(file,0o600);
 const linked=join(dir,'symlink.json');await symlink(file,linked);await assert.rejects(loader.inspectEnrollmentFile({...opts,file:linked,expectedFileDigest}));
 // Immediate dirname is a real private directory, but one of its
 // ancestors is a symlink. O_NOFOLLOW on the leaf alone is insufficient.
 const trueParent=join(dir,'real'),privateChild=join(trueParent,'private');
 await mkdir(trueParent,{mode:0o700});await mkdir(privateChild,{mode:0o700});
 await writeFile(join(privateChild,'enrollment.json'),await readFile(file),{mode:0o600});
 const linkedAncestor=join(dir,'ancestor');await symlink(trueParent,linkedAncestor,'dir');
 await assert.rejects(loader.inspectEnrollmentFile({...opts,file:join(linkedAncestor,'private','enrollment.json'),expectedFileDigest}));
 await chmod(trueParent,0o777);
 await assert.rejects(loader.inspectEnrollmentFile({...opts,file:join(privateChild,'enrollment.json'),expectedFileDigest}));
 await chmod(trueParent,0o700);

 await assert.rejects(loader.inspectEnrollmentFile({...opts,expectedFileDigest:h('tampered')}));
});
