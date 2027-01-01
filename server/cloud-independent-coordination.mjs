// Explicit fixed native coordination election factory, not an app router.
// No automatic provider calls, DDL, activation, normal-owner quorum gate,
// credentials or user-facing route. Existing legacy owner remains untouched.
import {createHash} from 'node:crypto';
import pg from './cloud-pg-independent-acceptor.js';
import postgres from './cloud-postgres.js';
import d1 from './cloud-d1-independent-acceptor.js';
import {checkTransition,validateAuthorityRecord} from './cloud-witness-journal.mjs';
import {createPinnedSingleDecreeCore} from './cloud-single-decree-core.mjs';
const DOMAIN=Object.freeze(['Cloudflare','Neon','Supabase']),PROVIDER=Object.freeze({Cloudflare:'Cloudflare D1',Neon:'Neon',Supabase:'Supabase'});
const sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const nonzero=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const fail=()=>Error('Native independent coordination unconfirmed');
const conflict=()=>Object.assign(fail(),{code:'DECREE_CONFLICT'});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const MAX=9223372036854775807n;
const coordinators=new WeakSet();
export const isNativeIndependentCoordination=value=>coordinators.has(value);
const ballot=x=>exact(x,['round','proposer'])&&typeof x.round==='string'&&/^[1-9][0-9]{0,18}$/.test(x.round)&&BigInt(x.round)<=MAX&&nonzero(x.proposer);
const compare=(a,b)=>a===null?(b===null?0:-1):b===null?1:BigInt(a.round)<BigInt(b.round)?-1:BigInt(a.round)>BigInt(b.round)?1:a.proposer<b.proposer?-1:a.proposer>b.proposer?1:0;
export function nativeCoordinationNamespace(deploymentIdentityDigest){
 if(!nonzero(deploymentIdentityDigest))throw fail();
 return sha('ytmr-independent-coordination-namespace-v1\0'+deploymentIdentityDigest);
}
// Canonical pin construction is pure, not an enrollment/provision command.
export function nativeCoordinationPin({deploymentIdentityDigest,generation,priorAuthorityRaw,priorAcceptedHeadDigest,voters}={}){
 const namespace=nativeCoordinationNamespace(deploymentIdentityDigest);
 if(!nonzero(generation)||generation===namespace||!nonzero(priorAcceptedHeadDigest)||typeof priorAuthorityRaw!=='string'||Buffer.byteLength(priorAuthorityRaw)>16384||
   !Array.isArray(voters)||voters.length!==3||!DOMAIN.every(domain=>voters.some(v=>v?.domain===domain)))throw fail();
 const before=validateAuthorityRecord(priorAuthorityRaw,namespace);
 if(!['retired_read_only','sealed'].includes(before.phase)||BigInt(before.index)>=MAX||BigInt(before.epoch)>=MAX)throw fail();
 const list=DOMAIN.map(domain=>{
  const v=voters.find(v=>v.domain===domain);
  const fields=['domain','provider','voterId','resourceDigest','qualificationDigest',...(domain==='Cloudflare'?['accountDigest','databaseDigest']:[])];
  if(!exact(v,fields)||v.provider!==PROVIDER[domain]||!fields.slice(2).every(k=>nonzero(v[k]))||domain==='Cloudflare'&&v.resourceDigest!==v.databaseDigest)throw fail();
  return Object.fromEntries(fields.map(k=>[k,v[k]]));
 });
 if(new Set(list.map(v=>v.voterId)).size!==3||new Set(list.map(v=>v.resourceDigest)).size!==3||new Set(list.map(v=>v.qualificationDigest)).size!==3)throw fail();
 // Refreshed qualification evidence must never mint another slot for the
 // same immutable membership/head. Only a separately committed joint
 // membership transition may replace voter identities or generation.
 const immutableMembers=list.map(({qualificationDigest,...identity})=>identity);
 const membershipDigest=digest({kind:'ytmr-native-fixed-three-membership-v1',namespace,generation,voters:immutableMembers});
 const predecessorDigest=sha(priorAuthorityRaw),index=String(BigInt(before.index)+1n),epoch=String(BigInt(before.epoch)+1n);
 const head={kind:'ytmr-native-coordination-head-v1',namespace,generation,membershipDigest,priorAcceptedHeadDigest,predecessorDigest,index,epoch};
 const pinDigest=digest(head),slot=digest({kind:'ytmr-native-pending-election-slot-v1',pinDigest,namespace,generation,membershipDigest,predecessorDigest,index});
 return freeze({namespace,generation,membershipDigest,pinDigest,slot,index,epoch,priorAcceptedHeadDigest,predecessorDigest,priorAuthorityRaw,voters:list});
}
const proofFields=['kind','subjectDigest','evidenceDigest','issuedAt','expiresAt','verified'];
// The trusted verifier must authenticate actual independently reviewed evidence;
// returning a caller-supplied boolean is insufficient. No provider calls in factory.
export function createNativeIndependentCoordination({pinInput,endpoints,retainedStates,verifyScopeEvidence,verifyFloorEvidence,verifyCandidateEvidence,reserveD1,now=Date.now,timeoutMs=90000}={}){
 const pin=nativeCoordinationPin(pinInput);
 if(!exact(endpoints,DOMAIN)||!exact(retainedStates,DOMAIN)||![verifyScopeEvidence,verifyFloorEvidence,verifyCandidateEvidence,reserveD1,now].every(fn=>typeof fn==='function'))throw fail();
 const before=validateAuthorityRecord(pin.priorAuthorityRaw,pin.namespace);
 const subject=digest({kind:'native-coordination-scope-subject-v1',pinDigest:pin.pinDigest,membershipDigest:pin.membershipDigest,slot:pin.slot,priorAcceptedHeadDigest:pin.priorAcceptedHeadDigest,qualificationDigests:pin.voters.map(v=>v.qualificationDigest)});
 async function proof(verifier,kind,subjectDigest,details,context){
  const signal=context?.signal;if(signal?.aborted)return false;
  const r=await verifier(freeze({kind,subjectDigest,...details}),context),at=now();
  // This is a strict trusted evidence interface, not evidence creation.
  // Future host integration must verify signatures/actual independent scope,
  // current retained head, qualified voters and stale-writer fencing.
  return !signal?.aborted&&exact(r,proofFields)&&r.kind===kind&&r.subjectDigest===subjectDigest&&nonzero(r.evidenceDigest)&&r.verified===true&&
   Number.isSafeInteger(at)&&Number.isSafeInteger(r.issuedAt)&&Number.isSafeInteger(r.expiresAt)&&r.issuedAt<=at&&at<r.expiresAt&&r.expiresAt-r.issuedAt<=300000;
 }
 const scopeDetails={pin,requiredNativeVoters:DOMAIN,hostedQualificationRequired:true,exactShadowAuthorizationRequired:true,independentHeadRequired:true,retiredOrSealedNativeFencesRequired:true};
 const scopeProof=context=>proof(verifyScopeEvidence,'native-membership-head-scope-v1',subject,scopeDetails,context);
 function candidate(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>16384)throw conflict();
  let next;try{({next}=checkTransition(pin.priorAuthorityRaw,raw,pin.namespace));}catch{throw conflict();}
  // Current scope excludes unqualified D1/Turso as application writer targets.
  if(next.phase!=='pending'||next.index!==pin.index||next.epoch!==pin.epoch||!['Neon','Supabase'].includes(next.owner)||!eq(next.checkpoint,before.checkpoint))throw conflict();
  return raw;
 }
 function inspect(raw){
  candidate(raw);const next=validateAuthorityRecord(raw,pin.namespace);
  return freeze({kind:'native-pending-election-value-v1',slot:pin.slot,pinDigest:pin.pinDigest,membershipDigest:pin.membershipDigest,priorAcceptedHeadDigest:pin.priorAcceptedHeadDigest,predecessorDigest:pin.predecessorDigest,rawDigest:sha(raw),index:next.index,epoch:next.epoch,owner:next.owner,checkpointDigest:next.checkpoint.digest,transferId:next.transfer.id,productionEligible:false,authorityGranted:false,applicationAck:false});
 }
 const verifyChoice=(raw,context)=>{
  const c=inspect(raw),s=digest({kind:'native-election-choice-subject-v1',scope:subject,candidate:c});
  return proof(verifyCandidateEvidence,'native-election-target-seal-v1',s,{pin,candidate:c,exactCandidateRaw:raw,requiresLatestDataAndFence:true},context);
 };
 const acceptors={};
 for(const v of pin.voters){
  if(v.domain!=='Cloudflare'&&postgres.endpointResourceDigest(endpoints[v.domain])!==v.resourceDigest)throw fail();
  const identity={version:1,namespace:pin.namespace,generation:pin.generation,membershipDigest:pin.membershipDigest,pinDigest:pin.pinDigest,slot:pin.slot,provider:v.provider,domain:v.domain,voterId:v.voterId,
   ...(v.domain==='Cloudflare'?{accountDigest:v.accountDigest,databaseDigest:v.databaseDigest}:{})};
  const floor=retainedStates[v.domain];
  const verifyIndependentFloor=async x=>{
   if(!await scopeProof())return false;
   const s=digest({kind:'native-voter-retained-floor-v1',scope:subject,domain:v.domain,resourceDigest:v.resourceDigest,qualificationDigest:v.qualificationDigest,identityDigest:x.identityDigest,floorDigest:x.retainedStateDigest});
   return proof(verifyFloorEvidence,'native-voter-retained-floor-v1',s,{pin,voter:v,identity:x.identity,retainedStateDigest:x.retainedStateDigest,retainedStateRaw:x.retainedStateRaw,requiresExactNativeResourceAndFloor:true});
  };
  const common={endpoint:endpoints[v.domain],identity,retainedStateRaw:floor,verifyIndependentFloor,validateCandidate:raw=>{try{return candidate(raw)===raw;}catch{return false;}}};
  acceptors[v.domain]=v.domain==='Cloudflare'?d1.createD1IndependentAcceptor({...common,reserve:reserveD1}):pg.createPgIndependentAcceptor(common);
 }
 const lineage=freeze({pinDigest:pin.pinDigest,membershipDigest:pin.membershipDigest,priorAcceptedHeadDigest:pin.priorAcceptedHeadDigest,predecessorDigest:pin.predecessorDigest});
 const definition={native:true,ordered:pin.voters.map(v=>({domain:v.domain,voterId:v.voterId})),slot:pin.slot,pinDigest:pin.pinDigest,membershipDigest:pin.membershipDigest,candidate,inspect,matchesProof:p=>eq(p,lineage),
  state(raw,domain){
   if(typeof raw!=='string'||Buffer.byteLength(raw)>384*1024)throw conflict();
   let x;try{x=JSON.parse(raw);}catch{throw conflict();}
   const v=pin.voters.find(v=>v.domain===domain);
   if(!exact(x,['slot','domain','voterId','promise','accepted'])||JSON.stringify(x)!==raw||x.slot!==pin.slot||x.domain!==domain||x.voterId!==v?.voterId||
     x.promise!==null&&!ballot(x.promise)||x.accepted!==null&&(!exact(x.accepted,['ballot','value'])||!ballot(x.accepted.ballot)||compare(x.accepted.ballot,x.promise)>0))throw conflict();
   if(x.accepted)candidate(x.accepted.value);return x;
  }};
 const core=createPinnedSingleDecreeCore({definition,acceptors,timeoutMs,
  verifyRetired:async context=>await scopeProof(context)?lineage:null,
  verifyGenesisPin:async context=>await scopeProof(context)?{status:'native_membership_and_head_verified',pinDigest:pin.pinDigest,membershipDigest:pin.membershipDigest,independentScopeVerified:true,productionEligible:false,authorityGranted:false}:null,
  verifyChoice});
 let last='not_elected';
 // Passive status: does not read/wake any voter. Current owner's legacy
 // authorization and normal transaction path are deliberately not consulted.
 const status=()=>freeze({kind:'native-independent-coordination-status-v1',membershipDigest:pin.membershipDigest,slot:pin.slot,logicalVoters:DOMAIN,requiredForNewWriter:2,normalOwnerMajorityRequired:false,normalOwnerPath:'legacy_unchanged',independentRuntimeActive:false,liveMembershipQualificationConfirmed:false,lastElection:last,productionEligible:false,authorityGranted:false,applicationAck:false});
 async function proposeElection(raw,round){
  let valid;try{valid=candidate(raw);}catch{return freeze({status:'blocked',reason:'candidate_invalid',productionEligible:false,authorityGranted:false,applicationAck:false});}
  // Never begin even prepare ballots when target/fence admission is absent.
  let timer,ctl=new AbortController(),admitted=false;
  try{admitted=await Promise.race([(async()=>await scopeProof({signal:ctl.signal})&&await verifyChoice(valid,{signal:ctl.signal}))(),new Promise(resolve=>{timer=setTimeout(()=>{ctl.abort();resolve(false);},Math.min(30000,timeoutMs));})]);}catch{}finally{clearTimeout(timer);ctl.abort();}
  if(!admitted){last='scope_or_candidate_unconfirmed';return freeze({status:'blocked',reason:last,productionEligible:false,authorityGranted:false,applicationAck:false});}
  const decision=await core.propose(valid,round);last=decision.status;
  if(!['decided_pending','conflict'].includes(decision.status)||decision.reason!=='native_exact_readback')return freeze({...decision,applicationAck:false});
  const body=freeze({kind:'native-pending-election-receipt-v1',membershipDigest:pin.membershipDigest,slot:pin.slot,pinDigest:pin.pinDigest,priorAcceptedHeadDigest:pin.priorAcceptedHeadDigest,
   ballot:decision.ballot,value:decision.value,accepted:[...decision.accepted].sort(),certificate:decision.certificate,productionEligible:false,authorityGranted:false,applicationAck:false});
  // Votes are persisted by transports. This digest is a receipt to retain
  // in the independent accepted log, not proof that the log was appended.
  return freeze({...decision,receipt:{...body,receiptDigest:digest(body)},independentLogAppendConfirmed:false});
 }
 async function verifyElectionReceipt(receipt){
  try{
   const fields=['kind','membershipDigest','slot','pinDigest','priorAcceptedHeadDigest','ballot','value','accepted','certificate','productionEligible','authorityGranted','applicationAck','receiptDigest'];
   if(!exact(receipt,fields)||receipt.kind!=='native-pending-election-receipt-v1'||receipt.membershipDigest!==pin.membershipDigest||receipt.slot!==pin.slot||receipt.pinDigest!==pin.pinDigest||receipt.priorAcceptedHeadDigest!==pin.priorAcceptedHeadDigest||receipt.productionEligible!==false||receipt.authorityGranted!==false||receipt.applicationAck!==false||!ballot(receipt.ballot)||!Array.isArray(receipt.accepted)||receipt.accepted.length<2||receipt.accepted.length>3||new Set(receipt.accepted).size!==receipt.accepted.length||!receipt.accepted.every(x=>DOMAIN.includes(x)))return false;
   const {receiptDigest,...body}=receipt;if(digest(body)!==receiptDigest||!eq(inspect(body.value),body.certificate))return false;
   return core.verifyDecisionCertificate(freeze(structuredClone(body)));
  }catch{return false;}
 }
 const api=Object.freeze({pin,status,proposeElection,verifyElectionReceipt,productionEligible:false,authorityGranted:false,applicationAck:false});coordinators.add(api);return api;
}
