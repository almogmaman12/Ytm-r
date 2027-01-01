// Offline, isolated preparation of an UNSIGNED review draft. No signer,
// provider access, resources, authority, writes, configuration or activation.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {nativeQualificationContracts,nativeQualificationChecks,nativeQualificationSchemaDigest,nativeQualificationOperationInventoryDigest} from './cloud-native-qualification.mjs';
import named from './cloud-named-dispatch.js';
import portable from './cloud-portable.js';

const sha=x=>createHash('sha256').update(x).digest('hex');
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const fields=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const demand=x=>{if(x!==true)throw Error('Independent qualification evidence incomplete or unconfirmed');};
const roles=['hosted','operator','observer'];
const resources=['databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest'];
const digestFields=['accountDigest',...resources,'regionDigest','adapterDigest','transportDigest','schemaDigest'];
const services=Object.freeze(['pairedDevices','calendar','activity','aiShares','companionBackup','phoneLayout','listening','system','ops']);
const requirements=Object.freeze({checks:nativeQualificationChecks,operations:Object.freeze([...named.methods].sort()),
  tables:Object.freeze(Object.keys(portable.schemas).sort()),services});
export const nativeEvidenceAssemblyRequirements=requirements;

// Arrays are permitted only in artifact receipts; the final draft is a
// canonical object whose shape agrees with nativeQualification's parser.
export function canonicalEvidence(value){
  if(value===null||typeof value==='string'||typeof value==='boolean'||Number.isSafeInteger(value))return JSON.stringify(value);
  if(Array.isArray(value)){demand(value.length<=4096&&dense(value));return '['+value.map(canonicalEvidence).join(',')+']';}
  demand(!!value&&typeof value==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(value)));
  return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalEvidence(value[k])).join(',')+'}';
}
const same=(a,b)=>canonicalEvidence(a)===canonicalEvidence(b);
const exactHashes=(obj,keys)=>fields(obj,keys)&&keys.every(k=>hash(obj[k]));
const dense=xs=>Array.isArray(xs)&&Object.keys(xs).length===xs.length&&Array.from({length:xs.length},(_,i)=>Object.hasOwn(xs,i)).every(Boolean);
const uniqueHashes=xs=>Array.isArray(xs)&&xs.length>0&&xs.length<=4096&&dense(xs)&&xs.every(hash)&&new Set(xs).size===xs.length;
const descriptor=d=>fields(d,['provider','contract',...digestFields])&&Object.hasOwn(nativeQualificationContracts,d.provider)&&
  d.contract===nativeQualificationContracts[d.provider]&&digestFields.every(k=>hash(d[k]))&&
  d.schemaDigest===nativeQualificationSchemaDigest(d.provider)&&new Set(resources.map(k=>d[k])).size===resources.length;
function pinnedKeys(config){
  demand(fields(config,roles));const keys={};
  for(const role of roles){
    const pin=config[role];demand(fields(pin,['publicKey','fingerprint'])&&hash(pin.fingerprint)&&typeof pin.publicKey==='string'&&
      /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(pin.publicKey));
    // Exactly one canonical public-only Ed25519 SPKI PEM block. Do not
    // accept Node's private-key-to-public-key conversion or extra PEM data.
    let key;try{key=createPublicKey(pin.publicKey);}catch{demand(false);}
    demand(key.type==='public'&&key.asymmetricKeyType==='ed25519'&&key.export({format:'pem',type:'spki'})===pin.publicKey&&
      sha(key.export({format:'der',type:'spki'}))===pin.fingerprint);
    keys[role]=key;
  }
  demand(new Set(roles.map(r=>config[r].fingerprint)).size===roles.length);
  return keys;
}
function read(envelope,key){
  demand(fields(envelope,['body','signature'])&&typeof envelope.body==='string'&&Buffer.byteLength(envelope.body)<=128*1024&&
    typeof envelope.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(envelope.signature));
  const signature=Buffer.from(envelope.signature,'base64url');
  demand(signature.length===64&&signature.toString('base64url')===envelope.signature&&verify(null,Buffer.from(envelope.body),key,signature));
  const value=JSON.parse(envelope.body);demand(canonicalEvidence(value)===envelope.body);
  return {value,digest:sha(envelope.body)};
}
const metricKeys=['rowsRead','rowsWritten','storageBytes'];
// Use the already conservative isolated D1 rehearsal reserve caps for
// either transport; a larger experiment requires a separate revised review.
const maxIsolatedReserve={rowsRead:500000,rowsWritten:5000,storageBytes:50000000};
export function assembleNativeEvidenceDraft({candidate,excludedLiveResourceDigests,trustedKeys,envelopes,now=Date.now}={}){
  // These are private, independently pinned local configuration inputs, NOT
  // fields selected by an evidence source or supplied by a remote UI.
  demand(descriptor(candidate)&&uniqueHashes(excludedLiveResourceDigests)&&resources.every(k=>excludedLiveResourceDigests.includes(candidate[k]))&&
    typeof now==='function'&&fields(envelopes,['hosted','scope','observation','cleanup']));
  const at=now();demand(positive(at));const keys=pinnedKeys(trustedKeys);
  const h=read(envelopes.hosted,keys.hosted),s=read(envelopes.scope,keys.operator),
    o=read(envelopes.observation,keys.observer),c=read(envelopes.cleanup,keys.observer);
  const hosted=h.value,scope=s.value,observation=o.value,cleanup=c.value;
  const common=['kind','source','status','attemptId','candidate','fixture'];
  const fixture=hosted.fixture,attempt=hosted.attemptId,excluded=new Set(excludedLiveResourceDigests);
  const inventoryDigest=sha(JSON.stringify([...excluded].sort()));
  demand(hash(attempt)&&descriptor(fixture)&&['provider','contract','accountDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'].every(k=>fixture[k]===candidate[k])&&
    resources.every(k=>!excluded.has(fixture[k])));
  // All typed, signed artifacts must be bound to the SAME attempted hosted
  // execution and the same exact candidate and isolated fixture.
  for(const evidence of [hosted,scope,observation,cleanup])demand(evidence.status==='verified'&&evidence.attemptId===attempt&&same(evidence.candidate,candidate)&&same(evidence.fixture,fixture));
  demand(requirements.checks.length===20&&requirements.operations.length===68&&requirements.tables.length===18&&requirements.services.length===9);
  demand(fields(hosted,[...common,'startedAt','completedAt','checks','operations','tables','services','hostedLogDigest'])&&hosted.kind==='hosted_execution_report'&&
    hosted.source==='authenticated_hosted_isolated_execution'&&hash(hosted.hostedLogDigest)&&positive(hosted.startedAt)&&positive(hosted.completedAt)&&
    hosted.startedAt<=hosted.completedAt&&hosted.completedAt-hosted.startedAt<=3600000&&hosted.completedAt<=at&&at-hosted.completedAt<7*86400000&&
    Object.entries(requirements).every(([key,names])=>exactHashes(hosted[key],names)));
  demand(fields(scope,[...common,'authorizedAt','expiresAt','setupInventoryDigest','candidateInventoryDigest','isolatedOnly','freeOnly','soleWriter','noUnrelatedAccess','quotaReserve','quotaBeforeDigest'])&&
    scope.kind==='isolated_scope_authorization'&&scope.source==='independent_operator_review'&&positive(scope.authorizedAt)&&positive(scope.expiresAt)&&
    scope.authorizedAt<=hosted.startedAt&&scope.expiresAt>=hosted.completedAt&&scope.expiresAt-scope.authorizedAt<=3600000&&
    hash(scope.setupInventoryDigest)&&scope.candidateInventoryDigest===inventoryDigest&&
    ['isolatedOnly','freeOnly','soleWriter','noUnrelatedAccess'].every(k=>scope[k]===true)&&hash(scope.quotaBeforeDigest)&&
    fields(scope.quotaReserve,metricKeys)&&metricKeys.every(k=>positive(scope.quotaReserve[k])&&scope.quotaReserve[k]<=maxIsolatedReserve[k]));
  demand(fields(observation,[...common,'observedAt','metadataDigest','candidateInventoryDigest','nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified','actualProviderMetrics','quotaAfterDigest','actualUse','remainingBefore'])&&
    observation.kind==='independent_provider_observation'&&observation.source==='authenticated_provider_metadata_and_usage'&&positive(observation.observedAt)&&
    observation.observedAt>=hosted.completedAt&&observation.observedAt<=at&&at-observation.observedAt<=5*60000&&
    hash(observation.metadataDigest)&&observation.candidateInventoryDigest===inventoryDigest&&hash(observation.quotaAfterDigest)&&
    ['nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified','actualProviderMetrics'].every(k=>observation[k]===true)&&
    fields(observation.actualUse,metricKeys)&&fields(observation.remainingBefore,metricKeys)&&metricKeys.every(k=>
      nonnegative(observation.actualUse[k])&&observation.actualUse[k]<=scope.quotaReserve[k]&&positive(observation.remainingBefore[k])&&
      BigInt(observation.remainingBefore[k])>=10n*BigInt(scope.quotaReserve[k])));
  demand(fields(cleanup,[...common,'cleanedAt','beforeInventoryDigest','afterInventoryDigest','removedResourceDigests','cleanupLogDigest','inventoryAuthenticatedComplete','tokenRevoked','temporaryAuthorizationRemoved'])&&
    cleanup.kind==='independent_cleanup_observation'&&cleanup.source==='authenticated_provider_cleanup'&&positive(cleanup.cleanedAt)&&
    cleanup.cleanedAt>=hosted.completedAt&&cleanup.cleanedAt<=observation.observedAt&&cleanup.beforeInventoryDigest===scope.setupInventoryDigest&&
    cleanup.afterInventoryDigest===scope.setupInventoryDigest&&uniqueHashes(cleanup.removedResourceDigests)&&
    same([...cleanup.removedResourceDigests].sort(),resources.map(k=>fixture[k]).sort())&&hash(cleanup.cleanupLogDigest)&&
    ['inventoryAuthenticatedComplete','tokenRevoked','temporaryAuthorizationRemoved'].every(k=>cleanup[k]===true));
  // This is a draft, not a receipt envelope. It can be reviewed independently
  // but cannot pass nativeQualification without its separately pinned signer.
  const expiresAt=Math.min(hosted.completedAt+7*86400000,at+24*3600000);
  const body=canonicalEvidence({version:2,kind:'native_transport_qualification',source:'authenticated_hosted_isolated_execution',status:'verified',
    provider:candidate.provider,attemptId:attempt,candidate,fixture,startedAt:hosted.startedAt,completedAt:hosted.completedAt,cleanedAt:cleanup.cleanedAt,
    issuedAt:at,expiresAt,authorizationDigest:s.digest,setupInventoryDigest:scope.setupInventoryDigest,candidateInventoryDigest:inventoryDigest,operationInventoryDigest:nativeQualificationOperationInventoryDigest(),
    candidateMetadataDigest:observation.metadataDigest,hostedReportDigest:h.digest,providerObservationDigest:o.digest,cleanupObservationDigest:c.digest,
    checks:Object.fromEntries(requirements.checks.map(k=>[k,true]))});
  return Object.freeze({status:'unsigned_review_draft',body,bodyDigest:sha(body),capabilityConfirmed:false,productionEligible:false,authorityGranted:false});
}
