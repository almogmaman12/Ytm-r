// V3 independent evidence for daily adaptive groups that may contain retired
// IDs. Never authorize a resource from analytics; only charge capacity.
import {createHash} from 'node:crypto';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const ensure=x=>{if(!x)throw Error('Isolated billing observation unconfirmed');};
const quality='official_billing_inventory_and_retired_upper_bounds';
export const retiredStorageQuotaQuality=quality;
const day=x=>new Date(x).toISOString().slice(0,10);
export function checkedRetiredStorageProof(a,q,inventory,at){
 const p=q.retiredInventoryProof;
 ensure(q.version===3&&q.quality===quality&&inventory?.complete===true&&inventory.soleProvisioningVerified===true&&p?.version===1&&p.source==='independently_verified_dashboard_cleanup'&&p.accountDigest===a.accountDigest&&p.inventoryDigest===a.inventoryDigest&&hex(p.accountDigest)&&hex(p.inventoryDigest)&&p.inventoryProofDigest===q.inventoryProofDigest&&p.currentInventoryObservedAt===inventory.observedAt&&integer(p.expiresAt)&&p.expiresAt>inventory.observedAt&&p.expiresAt<=inventory.expiresAt&&p.expiresAt<=a.expiresAt&&p.completeCleanupEvidenceVerified===true&&hex(p.cleanupObservationDigest)&&q.retiredInventoryProofDigest===digest(p)&&Array.isArray(p.retired)&&p.retired.length>0&&p.retired.length<100&&new Set(p.retired.map(x=>x?.databaseId)).size===p.retired.length);
 ensure(p.retired.every(x=>uuid(x?.databaseId)&&!inventory.databaseIds.includes(x.databaseId)&&x.deletedAndAbsent===true&&hex(x.cleanupEvidenceDigest)&&integer(x.deletedAt)&&integer(x.absenceObservedAt)&&x.deletedAt<=x.absenceObservedAt&&x.absenceObservedAt<=inventory.observedAt&&day(x.deletedAt)===day(inventory.observedAt)&&day(x.absenceObservedAt)===day(inventory.observedAt)));
 const prior=p.priorUnknownDiagnostic;
 ensure(prior?.independentlyVerified===true&&hex(prior.evidenceDigest)&&integer(prior.observedAt)&&prior.observedAt>0&&prior.observedAt<=inventory.observedAt&&day(prior.observedAt)===day(inventory.observedAt)&&integer(prior.unknownCount)&&prior.unknownCount<inventory.freeDatabaseCountLimit);
 if(at!==undefined)ensure(integer(at)&&at>=inventory.observedAt&&at+25000<=p.expiresAt&&day(at)===day(inventory.observedAt));
 return p;
}
// v1/v2 callers retain the exact old reject-unexpected-ID rule. V3 still
// validates every sample, and classifies unknown identifiers as possible live
// databases, charged the whole per-DB cap; never trusts their observed size.
export function classifyRetiredStorage({approval:a,quota:q,inventory,at,samples,limits}){
 const p=checkedRetiredStorageProof(a,q,inventory,at),expected=inventory.databaseIds,retired=new Set(p.retired.map(x=>x.databaseId));
 ensure(Array.isArray(samples)&&samples.length<100&&samples.every(x=>uuid(x?.dimensions?.databaseId)&&integer(x?.max?.databaseSizeBytes)&&x.max.databaseSizeBytes<=limits.perDatabaseStorageBytes)&&new Set(samples.map(x=>x.dimensions.databaseId)).size===samples.length);
 const all=new Map(samples.map(x=>[x.dimensions.databaseId,x.max.databaseSizeBytes])),current=new Map(expected.filter(x=>all.has(x)).map(x=>[x,all.get(x)]));
 const retiredCount=[...all.keys()].filter(x=>retired.has(x)).length,unknownCount=[...all.keys()].filter(x=>!expected.includes(x)&&!retired.has(x)).length;
 // Adaptive analytics can omit previously observed groups. Conservatively
 // retain the reviewed prior unknown count and add all current unknowns,
 // even when that double-counts one identity. No raw unknown ID is persisted.
 const unknownCandidateFloor=p.priorUnknownDiagnostic.unknownCount,possibleActiveCount=expected.length+unknownCandidateFloor+unknownCount;
 ensure(possibleActiveCount<inventory.freeDatabaseCountLimit&&possibleActiveCount*limits.perDatabaseStorageBytes<=limits.StorageBytes);
 return {observed:current,accountStorageCharged:possibleActiveCount*limits.perDatabaseStorageBytes,retirementEvidence:{retiredSampleCount:retiredCount,unknownSampleCount:unknownCount,unknownCandidateFloor,priorUnknownDiagnosticEvidenceDigest:p.priorUnknownDiagnostic.evidenceDigest,possibleActiveCount,retiredInventoryProofDigest:q.retiredInventoryProofDigest,unknownSamplesChargedAtFullPerDatabaseLimit:true}};
}
