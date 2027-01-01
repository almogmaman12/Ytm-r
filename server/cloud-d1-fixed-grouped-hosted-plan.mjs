// Pure planning prerequisite for a separately reviewed fixed hosted suite.
// No database/network calls, generic command execution, hosted approval,
// production authorization or automatic retry are provided here.
import {createHash} from 'node:crypto';
import {createFixedSyntheticOperations} from './cloud-d1-fixed-synthetic-operations.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const freeze=x=>{if(x&&typeof x==='object'&&!Object.isFrozen(x)){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const ensure=x=>{if(!x)throw Error('Fixed synthetic grouped plan unconfirmed');};
export const fixedGroupedHostedCaps=Object.freeze({nativePerRequest:32,requestsPerSegment:8,totalRequests:32,totalNativeUnits:1024,spacingMs:9000,requestTimeoutMs:10000,marginMs:15000,bodyBytes:32768,maxWindowMs:1800000});
const inputs=['namespace','generation','claimDigest','reviewDigest','sourceProofDigest','startAt','endAt'];
export function createFixedGroupedHostedPlan(pin){
 ensure(exact(pin,inputs)&&inputs.slice(0,5).every(k=>hex(pin[k]))&&new Set(inputs.slice(0,5).map(k=>pin[k])).size===5);
 const p=Object.fromEntries(inputs.map(k=>[k,pin[k]])),c=fixedGroupedHostedCaps;
 ensure([p.startAt,p.endAt].every(x=>Number.isSafeInteger(x)&&/^\d{13}$/.test(String(x)))&&p.endAt>p.startAt&&p.endAt-p.startAt<=c.maxWindowMs);
 const {steps}=createFixedSyntheticOperations({namespace:p.namespace,generation:p.generation});
 const scopes=digest(['ytmr-fixed-grouped-hosted-synthetic-plan-v1',p]);
 const groups=[];let current=null;
 for(const op of steps){
   // Source proof pins the exact assertion implementation. A runtime function
   // toString hash would change after esbuild transpilation, even for identical
   // reviewed source; use a stable identity bound to that exact source proof.
   const entry={ordinal:op.ordinal,name:op.name,mode:op.mode,nativeUnits:op.units,argsDigest:digest(op.args),assertionDigest:digest(['fixed-synthetic-assertion-v1',p.sourceProofDigest,op.ordinal,op.name])};
   const operationId=digest([scopes,entry]);
   ensure(Buffer.byteLength(JSON.stringify({name:op.name,args:op.args}))<=c.bodyBytes);
   if(!current||current.nativeLimit+op.units>c.nativePerRequest){
     current={nativeLimit:3,operations:[]};groups.push(current);
   }
   current.nativeLimit+=op.units;current.operations.push({...entry,operationId});
   ensure(current.nativeLimit<=c.nativePerRequest);
 }
 const phases=[];
 const control=name=>phases.push({ordinal:phases.length,id:name,kind:'control',nativeLimit:c.nativePerRequest,operations:[]});
 ['inspect-standby','verify-seal','activate','verify-active'].forEach(control);
 for(const g of groups)phases.push({ordinal:phases.length,id:'group-'+(phases.length-3),kind:'named_group',...g});
 ['freeze','inspect-frozen'].forEach(control);
 ensure(phases.length<=c.totalRequests&&phases.length*c.nativePerRequest<=c.totalNativeUnits);
 const ops=phases.flatMap(x=>x.operations);
 ensure(ops.length===68&&new Set(ops.map(x=>x.name)).size===68&&ops.every((x,i)=>x.ordinal===i+1));
 // Phase 2 native activation leaves separate authority pending until exact
 // independent CAS/readback. Do not fold authority activation into a request.
 const segments=[];
 function addSegment(seq,requiresAuthorityActivation=false){
   ensure(seq.length>0&&seq.length<=c.requestsPerSegment);
   const minimumMs=seq.length*c.requestTimeoutMs+(seq.length-1)*c.spacingMs+c.marginMs;
   segments.push({index:segments.length,ordinals:seq.map(x=>x.ordinal),predecessorOrdinal:seq[0].ordinal-1,
     nativeReservation:seq.length*c.nativePerRequest,minimumMs,requiresAuthorityActivation});
 }
 addSegment(phases.slice(0,3));
 for(let i=3;i<phases.length;i+=c.requestsPerSegment)addSegment(phases.slice(i,i+c.requestsPerSegment),i===3);
 const minimumMs=segments.reduce((n,s)=>n+s.minimumMs,0)+(segments.length-1)*c.spacingMs;
 ensure(p.endAt-p.startAt>=minimumMs);
 const body={version:1,kind:'isolated-d1-fixed-full-grouped-plan-v1',pin:p,caps:c,scopes,phases,segments,minimumMs,
   namedOperations:68,requestReservation:phases.length,nativeReservation:phases.length*c.nativePerRequest,
   retryPolicy:'never_replay_ambiguous',separateAuthorityActivation:true,requiresIndependentlyReviewedQuota:true,
   productionEligible:false,executionAuthorized:false,hostedQualificationComplete:false};
 return freeze({...body,planDigest:digest(body)});
}
// Verify exact deterministic plan rather than trusting caller-selected group,
// phase identities, operation arguments, predecessor, reservation or counts.
export function verifyFixedGroupedHostedPlan(plan){
 ensure(plan?.pin);
 const expected=createFixedGroupedHostedPlan(plan.pin);
 ensure(JSON.stringify(plan)===JSON.stringify(expected));
 return expected;
}
