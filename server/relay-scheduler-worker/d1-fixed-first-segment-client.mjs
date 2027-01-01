// Fixed two-segment operator. Separate native review brand; old per-phase
// approval cannot authorize any segment. The actual reviewed Worker/DDL and
// native phase CAS remain unchanged. No arbitrary operation or argument.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isVerifiedFixedFirstSegmentReview,nativeGitHubTokenHeaderSafe} from './d1-isolated-review-binding.mjs';
import {d1V3RequestCanonical,d1V3ResponseCanonical} from '../cloud-d1-v3-fixture-worker.mjs';
import {createFirstHostedPlan,firstHostedGroupPath,firstHostedGroupSteps,firstHostedGroupCaps} from '../cloud-d1-fixed-hosted-first-worker.mjs';
import {observeFixedSegmentQuota,validateSegmentReserve} from './d1-fixed-first-segment-quota.mjs';
const json=JSON.stringify,hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(json(x)),equal=(a,b)=>json(a)===json(b);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),integer=x=>Number.isSafeInteger(x)&&x>=0;
const ensure=x=>{if(!x)throw Error('Fixed segment unconfirmed; quarantine disposable scope; never retry');};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const consumed=new Set();
const ordinals=Object.freeze({'before-activation':Object.freeze([0,1,2]),'after-activation':Object.freeze([3,4,5,6,7])});
export function fixedFirstSegmentReviewDigest(doc){
 const a=structuredClone(doc),phases=ordinals[a.segment];ensure(phases&&a.githubAction===a.segment&&hex(a.artifactDigest)&&hex(a.planDigest)&&hex(a.predecessor)&&hex(a.deploymentDigest)&&hex(a.githubCredentialNonce)&&a.fixedFirstSegmentVersion===1);
 validateSegmentReserve(a);
 if(a.segment==='before-activation')ensure(a.predecessor==='0'.repeat(64)&&!a.beforeSegmentReceiptDigest&&!a.activationEvidenceDigest);
 else ensure(a.beforeSegmentCompletionVerified===true&&a.syntheticAuthorityReadbackVerified===true&&hex(a.beforeSegmentReceiptDigest)&&hex(a.activationDigest)&&hex(a.activationEvidenceDigest));
 return digest({version:1,kind:'isolated-d1-fixed-first-segment',artifactDigest:a.artifactDigest,planDigest:a.planDigest,deploymentDigest:a.deploymentDigest,credentialNonce:a.githubCredentialNonce,segment:a.segment,ordinals:phases,predecessor:a.predecessor,quotaPolicy:a.quotaPolicy,beforeSegmentReceiptDigest:a.beforeSegmentReceiptDigest??null,activationDigest:a.activationDigest??null,activationEvidenceDigest:a.activationEvidenceDigest??null});
}
function verifiedArtifact(artifact,approval){
 ensure(isVerifiedFixedFirstSegmentReview(approval));
 const a=approval,f=freeze(structuredClone(artifact)),p=f.plan,d=f.descriptor;
 ensure(equal(p,createFirstHostedPlan(p))&&d.kind==='isolated-d1-fixed-first-artifact-v2'&&d.plan===p.planDigest&&f.artifactDigest===digest(d)&&hash(f.script)===d.bundleDigest&&digest(f.setup)===d.setupDigest&&digest(f.activation)===d.activationDigest&&a.artifactDigest===f.artifactDigest&&a.planDigest===p.planDigest&&a.reviewDigest===p.reviewDigest&&a.namespace===p.namespace&&a.generation===p.generation&&a.startAt===p.startAt&&a.endAt===p.endAt&&a.segmentDigest===fixedFirstSegmentReviewDigest(a)&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.freeOnly===true&&a.isolatedOnly===true&&a.independentReviewVerified===true&&a.url==='https://'+d.worker+'.'+a.accountSubdomain+'.workers.dev'+firstHostedGroupPath);
 if(a.segment==='after-activation')ensure(a.activationDigest===d.activationDigest);
 return f;
}
function receiptMatches(r,ordinal,previous,planDigest){
 const s=firstHostedGroupSteps[ordinal];
 const expected={planDigest,ordinal,phase:s.id,names:s.names,previous,nonce:r?.nonce,productionEligible:false};
 return hex(r?.nonce)&&equal(r,{...expected,digest:digest(expected)});
}
export function segmentState(approval,state=null){
 ensure(isVerifiedFixedFirstSegmentReview(approval));
 const a=approval,phases=ordinals[a.segment];ensure(a.segmentDigest===fixedFirstSegmentReviewDigest(a));
 const s=state===null?{version:1,segmentDigest:a.segmentDigest,receipts:[]}:freeze(structuredClone(state));
 ensure(Object.keys(s).length===3&&s.version===1&&s.segmentDigest===a.segmentDigest&&Array.isArray(s.receipts)&&s.receipts.length<=phases.length);
 let prior=a.predecessor;
 for(let i=0;i<s.receipts.length;i++){const r=s.receipts[i];ensure(receiptMatches(r,phases[i],prior,a.planDigest));prior=r.digest;}
 return freeze({state:s,ordinal:phases[s.receipts.length]??null,predecessor:prior,complete:s.receipts.length===phases.length});
}
export function prepareFixedFirstSegmentAttempt({artifact,approval,state=null,requestedOrdinal}={}){
 verifiedArtifact(artifact,approval);
 const a=approval,s=segmentState(a,state);ensure(!s.complete&&s.ordinal===requestedOrdinal);
 const marker={version:1,kind:'isolated-d1-fixed-segment-attempt',productionEligible:false,runId:a.githubRunId,segmentDigest:a.segmentDigest,artifactDigest:a.artifactDigest,planDigest:a.planDigest,deploymentDigest:a.deploymentDigest,ordinal:s.ordinal,predecessor:s.predecessor,nonce:randomBytes(32).toString('hex'),stateDigest:digest(s.state),workerRequests:1,nativeBatches:32,reserved:a.quotaPolicy.perAttempt};
 return freeze({...marker,markerDigest:digest(marker)});
}
// GET actual persisted attempt-artifact metadata after actions/upload-artifact
// completes. The immutable artifact was produced from exactly the marker path
// by the trusted action, and the action's id+digest must match official GET.
// No generic artifact URL, secret in marker, arbitrary upload or fallback.
export async function verifyDurableSegmentMarker({approval,marker,artifactId,artifactDigest,token,fetchImpl}={}){
 ensure(isVerifiedFixedFirstSegmentReview(approval)&&/^[1-9][0-9]{0,18}$/.test(String(artifactId))&&hex(artifactDigest)&&nativeGitHubTokenHeaderSafe(token)&&typeof fetchImpl==='function');
 const url='https://api.github.com/repos/almogmaman12/Ytm-r/actions/artifacts/'+artifactId;
 const r=await fetchImpl(url,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'},signal:AbortSignal.timeout(7000)});
 ensure(r?.ok&&!r.redirected&&r.body);const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;ensure(n<=16384);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw Error('Attempt artifact unconfirmed');}finally{reader.releaseLock();}
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8')),name='ytmr-fixed-attempt-'+approval.githubRunId+'-'+marker.ordinal;
 ensure(String(data.id)===String(artifactId)&&data.name===name&&data.expired===false&&data.digest==='sha256:'+artifactDigest&&String(data.workflow_run?.id)===approval.githubRunId&&data.workflow_run?.head_sha===approval.githubSha&&integer(data.size_in_bytes)&&data.size_in_bytes>0&&data.size_in_bytes<=16384);
 return freeze({verified:true,markerDigest:marker.markerDigest,artifactId:String(artifactId),artifactDigest,runId:approval.githubRunId});
}
export async function runFixedFirstSegmentAttempt({artifact,approval,state=null,marker,artifactId,artifactDigest,githubToken,analyticsToken,metadataToken,key,readScope,claimDispatch,fetchImpl,now=Date.now}={}){
 const f=verifiedArtifact(artifact,approval),a=approval,p=f.plan,d=f.descriptor,s=segmentState(a,state),m=freeze(structuredClone(marker)),t=now();
 ensure(integer(t)&&t>=p.startAt&&t+25000<=a.expiresAt&&!s.complete&&m?.version===1&&m.kind==='isolated-d1-fixed-segment-attempt'&&m.productionEligible===false&&m.runId===a.githubRunId&&m.segmentDigest===a.segmentDigest&&m.artifactDigest===a.artifactDigest&&m.planDigest===a.planDigest&&m.deploymentDigest===a.deploymentDigest&&m.ordinal===s.ordinal&&m.predecessor===s.predecessor&&hex(m.nonce)&&m.stateDigest===digest(s.state)&&m.workerRequests===1&&m.nativeBatches===32&&equal(m.reserved,a.quotaPolicy.perAttempt)&&hex(key)&&key!==p.namespace&&key!==p.generation&&typeof readScope==='function'&&typeof claimDispatch==='function'&&typeof fetchImpl==='function');
 const {markerDigest,...rawMarker}=m;ensure(Object.keys(m).length===16&&markerDigest===digest(rawMarker));
 const durable=await verifyDurableSegmentMarker({approval:a,marker:m,artifactId,artifactDigest,token:githubToken,fetchImpl});
 ensure(!consumed.has(markerDigest));consumed.add(markerDigest);
 ensure(await claimDispatch(freeze({markerDigest,artifactId:durable.artifactId,artifactDigest:durable.artifactDigest,ordinal:m.ordinal,runId:a.githubRunId}))===true);
 const scope=await readScope(),scopeAt=now();
 ensure(integer(scopeAt)&&scopeAt>=t&&scopeAt+25000<=a.expiresAt&&scope?.verifiedWorkerArtifact===true&&scope.scopeAuthorized===true&&scope.freePlanVerified===true&&scope.noUnrelatedBindings===true&&scope.noProductionRoutes===true&&scope.noRoutesOrTriggersVerified===true&&scope.bundleDigest===d.bundleDigest&&scope.deploymentDigest===a.deploymentDigest&&scope.accountDigest===a.accountDigest&&scope.url===a.url&&equal(scope.databaseIds,a.databaseIds)&&integer(scope.observedAt)&&scope.observedAt<=scopeAt&&scopeAt-scope.observedAt<=60000);
 // Official read-only current account usage immediately after durable
 // admission and metadata. The quota is not a static claim from the reviewer.
 const q=await observeFixedSegmentQuota({approval:a,analyticsToken,metadataToken,ordinal:m.ordinal,fetchImpl,now});
 const stamp=now();ensure(integer(stamp)&&stamp>=q.receivedAt&&stamp>=scopeAt&&stamp-q.observedAt<=60000&&stamp-scope.observedAt<=60000&&stamp+25000<=q.expiresAt);
 const body=json({version:2,op:'fixedGroup',planDigest:p.planDigest,ordinal:m.ordinal,predecessor:m.predecessor}),mac=x=>createHmac('sha256',Buffer.from(key,'hex')).update(x).digest('hex');
 const signature=mac(d1V3RequestCanonical(d.worker,p.namespace,p.generation,String(stamp),m.nonce,hash(body),firstHostedGroupPath));
 const sendAt=now();ensure(integer(sendAt)&&sendAt>=stamp&&sendAt-q.observedAt<=60000&&sendAt-scope.observedAt<=60000&&sendAt+25000<=q.expiresAt);
 const r=await fetchImpl(a.url,{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-ytmr-timestamp':String(stamp),'x-ytmr-nonce':m.nonce,'x-ytmr-signature':signature},body,signal:AbortSignal.timeout(firstHostedGroupCaps.requestTimeoutMs)});
 ensure(r?.ok&&!r.redirected&&r.body);const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;ensure(n<=4096);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw Error('Phase response unconfirmed');}finally{reader.releaseLock();}
 const text=Buffer.concat(chunks).toString('utf8'),sig=r.headers.get('x-ytmr-response-signature'),expected=mac(d1V3ResponseCanonical(d.worker,p.namespace,p.generation,m.nonce,hash(text),firstHostedGroupPath));
 ensure(hex(sig)&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(expected,'hex')));
 const envelope=JSON.parse(text),receipt=envelope.result;
 ensure(equal(envelope,{version:1,op:'fixedGroup',nonce:m.nonce,result:receipt,productionEligible:false})&&receipt?.nonce===m.nonce&&receiptMatches(receipt,m.ordinal,m.predecessor,p.planDigest));
 const nextState=freeze({version:1,segmentDigest:a.segmentDigest,receipts:[...s.state.receipts,receipt]});
 return freeze({state:nextState,receipt,durableAttempt:durable,quotaDigest:q.quotaDigest,usageObservation:q,complete:segmentState(a,nextState).complete,productionEligible:false});
}
