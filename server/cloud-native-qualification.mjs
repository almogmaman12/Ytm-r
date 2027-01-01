// Read-only qualification assessment. No provider, SQL, credentials, signer,
// election or activation API. Production eligibility is intentionally false.
import {createPublicKey,createHash,verify} from 'node:crypto';
import {sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import named from './cloud-named-dispatch.js';
const CONTRACT=Object.freeze({'Cloudflare D1':'d1-worker:first-primary-atomic-batch-v3',Turso:'hrana-v2:pipeline-begin-immediate-v3'});
const CHECKS=Object.freeze(['nativeTransport','exactSchema','all18Tables','all9Services','all68Operations','wideIntegerRoundTrip','atomicCommit',
  'constraintRollback','directUnfencedRejected','staleEpochRejected','receiptInterleavingRejected','activationSingleWinner',
  'freezeSealVerified','ticketCleared','lostAckNoReplay','independentRestartReadback','retiredAuthorityNoLegacy',
  'isolatedAuthorizedScope','quotaReserveVerified','cleanupVerified']);
const DIGESTS=Object.freeze(['accountDigest','databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest','regionDigest',
  'adapterDigest','transportDigest','schemaDigest']);
const SHA=/^[a-f0-9]{64}$/,isHash=x=>typeof x==='string'&&SHA.test(x);
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const safeInt=x=>Number.isSafeInteger(x)&&x>0;
const canonical=x=>{
  if(x===null)return 'null';
  if(typeof x==='string'||typeof x==='boolean'||Number.isSafeInteger(x))return JSON.stringify(x);
  if(!x||Array.isArray(x)||typeof x!=='object')throw Error('Canonical record required');
  return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
};
const hash=x=>createHash('sha256').update(x).digest('hex');
// V2 binds the exact complete current named operation inventory. A future
// registry change requires explicitly reviewed new evidence, never partial coverage.
export function nativeQualificationOperationInventoryDigest(){
  const names=[...named.methods].sort();
  if(names.length!==68||new Set(names).size!==68||names.some(n=>typeof n!=='string'||!n))throw Error('Operation inventory unconfirmed');
  return hash(JSON.stringify(names));
}
const equal=(a,b)=>canonical(a)===canonical(b);
export function nativeQualificationSchemaDigest(provider){
  if(!Object.hasOwn(CONTRACT,provider))throw Error('Unknown provider');
  return hash(JSON.stringify(sqliteV3FixtureSchema(provider==='Turso'?'turso':'d1',{generationBound:true})));
}
const resources=['databaseDigest','deploymentDigest','bindingDigest','principalScopeDigest'];
const descriptor=x=>exact(x,['provider','contract',...DIGESTS])&&Object.hasOwn(CONTRACT,x.provider)&&x.contract===CONTRACT[x.provider]&&DIGESTS.every(k=>isHash(x[k]))&&
  x.schemaDigest===nativeQualificationSchemaDigest(x.provider)&&new Set(resources.map(k=>x[k])).size===resources.length;
const currentFields=['status','source','observedAt','descriptor','metadataDigest','inventoryDigest','nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified'];
const sameImplementation=(a,b)=>['provider','contract','accountDigest','regionDigest','adapterDigest','transportDigest','schemaDigest'].every(k=>a[k]===b[k]);
const isolation=(fixture,candidate,excluded)=>resources.every(k=>fixture[k]!==candidate[k]&&!excluded.has(fixture[k]));
function current(value,candidate,inventoryDigest,at,metadataMaxAge,notBefore){
  return exact(value,currentFields)&&value.status==='verified'&&value.source==='authenticated_provider_metadata'&&
    safeInt(value.observedAt)&&value.observedAt>=notBefore&&value.observedAt<=at&&at-value.observedAt<=metadataMaxAge&&
    descriptor(value.descriptor)&&equal(value.descriptor,candidate)&&isHash(value.metadataDigest)&&value.inventoryDigest===inventoryDigest&&
    ['nativeBindingVerified','principalScopeVerified','noUnrelatedAccess','freePlanVerified'].every(k=>value[k]===true);
}
function report(raw,signature,key){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>16384||typeof signature!=='string'||! /^[A-Za-z0-9_-]{86}$/.test(signature))throw Error('Evidence envelope invalid');
  const bytes=Buffer.from(signature,'base64url');
  if(bytes.length!==64||bytes.toString('base64url')!==signature||!verify(null,Buffer.from(raw),key,bytes))throw Error('Evidence signature invalid');
  const r=JSON.parse(raw);
  if(canonical(r)!==raw)throw Error('Noncanonical or duplicate evidence fields');
  return r;
}
export function nativeQualification({candidate,excludedLiveResourceDigests,verificationKey,verificationKeyDigest,readEvidence,observeCandidate,now=Date.now,
  evidenceMaxAgeMs=7*86400000,metadataMaxAgeMs=5*60000,timeoutMs=15000}={}){
  if(!descriptor(candidate)||!Array.isArray(excludedLiveResourceDigests)||excludedLiveResourceDigests.length<1||excludedLiveResourceDigests.length>4096||
    !Array.from({length:excludedLiveResourceDigests.length},(_,i)=>Object.hasOwn(excludedLiveResourceDigests,i)&&isHash(excludedLiveResourceDigests[i])).every(Boolean)||new Set(excludedLiveResourceDigests).size!==excludedLiveResourceDigests.length||
    !resources.every(k=>excludedLiveResourceDigests.includes(candidate[k]))||
    typeof readEvidence!=='function'||typeof observeCandidate!=='function'||typeof now!=='function'||!isHash(verificationKeyDigest)||
    !Number.isSafeInteger(evidenceMaxAgeMs)||evidenceMaxAgeMs<1||evidenceMaxAgeMs>7*86400000||
    !Number.isSafeInteger(metadataMaxAgeMs)||metadataMaxAgeMs<1||metadataMaxAgeMs>5*60000||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<10||timeoutMs>30000)throw Error('Qualification configuration invalid');
  // Pin the independent verifier public key. This module never holds its
  // private key, creates an attestation, or accepts caller-selected keys.
  // Both key and fingerprint MUST come from independently pinned trusted
  // server configuration, never UI, request body, or evidence envelope.
  if(typeof verificationKey!=='string'||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/]{59}=\n-----END PUBLIC KEY-----\n$/.test(verificationKey))throw Error('Untrusted evidence verifier');
  let key;try{key=createPublicKey(verificationKey);}catch{throw Error('Untrusted evidence verifier');}
  if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({format:'pem',type:'spki'})!==verificationKey||hash(key.export({type:'spki',format:'der'}))!==verificationKeyDigest)throw Error('Untrusted evidence verifier');
  const expected=Object.freeze({...candidate}),excluded=new Set(excludedLiveResourceDigests),inventoryDigest=hash(JSON.stringify([...excluded].sort())),operationInventoryDigest=nativeQualificationOperationInventoryDigest();
  const base=(status,reason,checkedAt)=>Object.freeze({provider:expected.provider,status,reason,checkedAt,capabilityConfirmed:false,productionEligible:false});
  let flight;
  async function assess(){
    if(flight)return flight;
    flight=(async()=>{
      let started;try{started=now();}catch{return base('blocked','clock_unconfirmed',null);}
      if(!safeInt(started))return base('blocked','clock_unconfirmed',null);
      const ctl=new AbortController();let timer;
      const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(Error('Qualification deadline'));},timeoutMs);});
      const bounded=fn=>Promise.race([Promise.resolve().then(()=>fn({signal:ctl.signal})),deadline]);
      try{
        const envelope=await bounded(readEvidence);
        if(!exact(envelope,['body','signature']))return base('blocked','evidence_unconfirmed',started);
        let r;try{r=report(envelope.body,envelope.signature,key);}
        catch{return base('blocked','evidence_signature_unconfirmed',started);}
        if(!exact(r,['version','kind','source','status','provider','attemptId','candidate','fixture','startedAt','completedAt','cleanedAt','issuedAt','expiresAt',
          'authorizationDigest','setupInventoryDigest','candidateInventoryDigest','operationInventoryDigest','candidateMetadataDigest','hostedReportDigest','providerObservationDigest','cleanupObservationDigest','checks'])||r.version!==2||
          r.kind!=='native_transport_qualification'||r.source!=='authenticated_hosted_isolated_execution'||r.status!=='verified'||
          r.provider!==expected.provider||![r.attemptId,r.authorizationDigest,r.setupInventoryDigest,r.candidateInventoryDigest,r.operationInventoryDigest,r.candidateMetadataDigest,r.hostedReportDigest,r.providerObservationDigest,r.cleanupObservationDigest].every(isHash))
          return base('blocked','hosted_proof_required',started);
        // Version-1 and local/log-shaped receipts cannot establish V2 complete
        // named coverage. Signed "local" results are explicitly rejected.
        if(!descriptor(r.candidate)||!descriptor(r.fixture)||!equal(r.candidate,expected)||
          !sameImplementation(r.fixture,expected)||!isolation(r.fixture,expected,excluded)||r.candidateInventoryDigest!==inventoryDigest||r.operationInventoryDigest!==operationInventoryDigest)
          return base('blocked','scope_or_build_mismatch',started);
        if(![r.startedAt,r.completedAt,r.cleanedAt,r.issuedAt,r.expiresAt].every(safeInt)||
          r.startedAt>r.completedAt||r.completedAt>r.cleanedAt||r.cleanedAt>r.issuedAt||r.issuedAt>started||
          r.expiresAt<=started||r.expiresAt-r.completedAt>evidenceMaxAgeMs||
          started-r.completedAt>evidenceMaxAgeMs||r.completedAt-r.startedAt>3600000)
          return base('blocked','evidence_expired_or_unconfirmed',started);
        if(!exact(r.checks,CHECKS)||CHECKS.some(k=>r.checks[k]!==true))
          return base('blocked','required_checks_unconfirmed',started);
        // Provider-side binding/config evidence is independently read twice
        // from trusted server-only observer, not supplied by UI or receipt.
        // Each callback MUST perform a real authenticated provider metadata
        // read for this invocation, never return a cached observation.
        const a=await bounded(observeCandidate),first=now();
        if(!safeInt(first)||first<started||first-started>timeoutMs||!current(a,expected,inventoryDigest,first,metadataMaxAgeMs,started)||a.metadataDigest!==r.candidateMetadataDigest)
          return base('blocked','candidate_metadata_unconfirmed',first);
        const snapshot={observedAt:a.observedAt,metadataDigest:a.metadataDigest};
        const b=await bounded(observeCandidate),finished=now();
        if(!safeInt(finished)||finished<first||finished-started>timeoutMs||finished>=r.expiresAt||
          !current(b,expected,inventoryDigest,finished,metadataMaxAgeMs,first)||b.observedAt<snapshot.observedAt||snapshot.metadataDigest!==b.metadataDigest||b.metadataDigest!==r.candidateMetadataDigest)
          return base('blocked','candidate_metadata_changed',finished);
        // Confirmation is narrowly about the isolated capability report and
        // unchanged candidate configuration. It never proves ownership,
        // current application replica integrity, or approval to write.
        return Object.freeze({provider:expected.provider,status:'capability_confirmed',reason:null,checkedAt:finished,
          expiresAt:r.expiresAt,capabilityConfirmed:true,productionEligible:false});
      }catch{return base('blocked','read_unconfirmed',started);}
      finally{clearTimeout(timer);ctl.abort();}
    })();
    try{return await flight;}finally{flight=null;}
  }
  return Object.freeze({assess,productionEligible:false});
}
export const nativeQualificationContracts=CONTRACT;
export const nativeQualificationChecks=CHECKS;

