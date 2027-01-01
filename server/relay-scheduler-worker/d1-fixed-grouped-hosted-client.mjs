// Protected closed full grouped client. No generic method/SQL arguments,
// arbitrary URLs, automatic retries, production authority or application ACK.
import {checkGroupedNativeMeter,checkGroupedNativeCompletion} from '../cloud-d1-grouped-native-meter.mjs';
import {checkedGroupedBudgetAnchor,groupedCompletionBudget,groupedBudgetObservation} from './d1-fixed-grouped-budget.mjs';
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isVerifiedFixedGroupedHostedReview} from './d1-fixed-grouped-hosted-review.mjs';
import {nativeGitHubTokenHeaderSafe} from './d1-isolated-review-binding.mjs';
import {d1V3RequestCanonical,d1V3ResponseCanonical} from '../cloud-d1-v3-fixture-worker.mjs';
import {verifyFixedGroupedHostedPlan,fixedGroupedHostedCaps as CAP} from '../cloud-d1-fixed-grouped-hosted-plan.mjs';
import {fullGroupedHostedPath as PATH} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
import {observeGroupedSegmentQuota,validateGroupedReserve} from './d1-fixed-grouped-hosted-quota.mjs';
const json=JSON.stringify,hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(json(x)),equal=(a,b)=>json(a)===json(b);
const ZERO='0'.repeat(64),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),nonzero=x=>hex(x)&&x!==ZERO,integer=x=>Number.isSafeInteger(x)&&x>=0;
const ensure=x=>{if(!x)throw Error('Fixed full grouped segment unconfirmed; quarantine disposable scope; never retry');};
const freeze=x=>{if(x&&typeof x==='object'&&!Object.isFrozen(x)){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const dense=x=>Array.isArray(x)&&Object.keys(x).length===x.length&&Array.from({length:x.length},(_,i)=>Object.hasOwn(x,i)).every(Boolean);
const consumed=new Set(),requestCapacity=25000;
const idOK=x=>Number.isSafeInteger(x)&&x>0,runIdOK=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x);
export function fixedGroupedSegmentReviewDigest(a,rawPlan){
 const p=verifyFixedGroupedHostedPlan(rawPlan),s=p.segments.find(x=>a.githubAction==='segment-'+x.index);
 ensure(s&&a.groupedHostedVersion===1&&a.segmentIndex===s.index&&a.planDigest===p.planDigest&&nonzero(a.artifactDigest)&&hex(a.predecessor)&&nonzero(a.deploymentDigest)&&nonzero(a.githubCredentialNonce));
 validateGroupedReserve(a,p);
 const budget=checkedGroupedBudgetAnchor(a,p);
 if(s.index===0)ensure(a.predecessor===ZERO&&!a.priorSegmentReceiptDigest&&!a.priorSegmentCompletion&&!a.activationEvidenceDigest);
 else ensure(a.priorSegmentCompletionVerified===true&&nonzero(a.predecessor)&&nonzero(a.priorSegmentReceiptDigest)&&a.syntheticAuthorityReadbackVerified===true&&nonzero(a.activationDigest)&&nonzero(a.activationEvidenceDigest)&&runIdOK(a.priorSegmentRunId)&&idOK(a.priorSegmentArtifactId)&&nonzero(a.priorSegmentArchiveDigest)&&a.priorSegmentReceiptDigest===digest(a.priorSegmentCompletion));
 return digest({version:4,kind:'isolated-d1-fixed-full-grouped-segment',artifactDigest:a.artifactDigest,planDigest:p.planDigest,sourceProofDigest:p.pin.sourceProofDigest,deploymentDigest:a.deploymentDigest,credentialNonce:a.githubCredentialNonce,segment:s.index,ordinals:s.ordinals,predecessor:a.predecessor,quotaPolicy:a.quotaPolicy,budgetDigest:budget.budgetDigest,uploadBudgetReceiptDigest:budget.uploadBudgetReceiptDigest,retainedUnknownFloor:budget.retainedUnknownFloor,priorSegmentReceiptDigest:a.priorSegmentReceiptDigest??null,priorSegmentRunId:a.priorSegmentRunId??null,priorSegmentArtifactId:a.priorSegmentArtifactId??null,priorSegmentArchiveDigest:a.priorSegmentArchiveDigest??null,activationDigest:a.activationDigest??null,activationEvidenceDigest:a.activationEvidenceDigest??null});
}
export function verifyGroupedArtifact(artifact,approval){
 ensure(isVerifiedFixedGroupedHostedReview(approval));
 const a=approval,f=freeze(structuredClone(artifact)),p=verifyFixedGroupedHostedPlan(f.plan),d=f.descriptor;
 ensure(d.kind==='isolated-d1-fixed-full-grouped-artifact-v1'&&d.schemaProfile==='d1-grouped-one-line-exact-v1'&&d.nativeMeterProfile==='d1-native-meta-retry-v2'&&d.productionEligible===false&&f.executionAuthorized===false&&d.plan===p.planDigest&&d.sourceProofDigest===p.pin.sourceProofDigest&&f.artifactDigest===digest(d)&&hash(f.script)===d.bundleDigest&&digest(f.setup)===d.setupDigest&&digest(f.activation)===d.activationDigest&&digest(f.claim)===p.pin.claimDigest&&a.artifactDigest===f.artifactDigest&&a.planDigest===p.planDigest&&a.sourceProofDigest===p.pin.sourceProofDigest&&a.claimDigest===p.pin.claimDigest&&a.setupDigest===d.setupDigest&&a.workerName===d.worker&&a.reviewDigest===p.pin.reviewDigest&&a.namespace===p.pin.namespace&&a.generation===p.pin.generation&&a.startAt===p.pin.startAt&&a.endAt===p.pin.endAt&&a.soleWriterVerified===true&&a.noRoutesOrTriggersVerified===true&&a.freeOnly===true&&a.isolatedOnly===true&&a.independentReviewVerified===true&&a.url==='https://'+d.worker+'.'+a.accountSubdomain+'.workers.dev'+PATH);
 if(a.githubAction.startsWith('segment-')){ensure(a.segmentDigest===fixedGroupedSegmentReviewDigest(a,p));if(a.segmentIndex>0){ensure(a.activationDigest===d.activationDigest);validatePriorCompletion(a,f);}}
 return f;
}
export function validateGroupedReceipt(r,phase,previous,plan,claim,caps){
 const base=BigInt(claim.checkpoint.revision)+BigInt(plan.phases.slice(0,phase.ordinal).flatMap(x=>x.operations).filter(x=>x.mode==='write').length);
 let revision=base;
 ensure(exact(r,['planDigest','ordinal','phase','previous','nonce','proof','nativeMeterPrefix','productionEligible','applicationAck','digest'])&&r.planDigest===plan.planDigest&&r.ordinal===phase.ordinal&&r.phase===phase.id&&r.previous===previous&&nonzero(r.nonce)&&r.productionEligible===false&&r.applicationAck===false);
 checkGroupedNativeMeter(r.nativeMeterPrefix,caps,phase);
 const q=r.proof,final=phase.id==='inspect-frozen';
 ensure(exact(q,final?['revision','operations','freezeDigest']:['revision','operations'])&&dense(q.operations)&&q.operations.length===phase.operations.length&&(!final||nonzero(q.freezeDigest)));
 for(let i=0;i<q.operations.length;i++){const a=q.operations[i],o=phase.operations[i];if(o.mode==='write')revision++;ensure(exact(a,['ordinal','operationId','resultDigest','revision'])&&a.ordinal===o.ordinal&&a.operationId===o.operationId&&nonzero(a.resultDigest)&&a.revision===String(revision));}
 ensure(q.revision===String(revision));
 const {digest:rd,...body}=r;ensure(nonzero(rd)&&rd===digest(body));
 return true;
}
const nativeCaps=anchor=>({budgetDigest:anchor.budgetDigest,maxRowsRead:anchor.immutable.perAttempt.RowsRead,maxRowsWritten:anchor.immutable.perAttempt.RowsWritten,initialStorageUpperBytes:anchor.immutable.initialStorageUpperBytes,setupStorageBytes:anchor.immutable.setupAndActivationReserve.StorageBytes,maxStorageGrowthBytes:anchor.immutable.perAttempt.StorageBytes});
const observedZero=()=>({RowsRead:0,RowsWritten:0,ChargedRowsRead:0,ChargedRowsWritten:0});
const observedCounts=x=>exact(x,['RowsRead','RowsWritten','ChargedRowsRead','ChargedRowsWritten'])&&integer(x.RowsRead)&&integer(x.RowsWritten)&&integer(x.ChargedRowsRead)&&integer(x.ChargedRowsWritten)&&x.ChargedRowsRead>=x.RowsRead&&x.ChargedRowsWritten>=x.RowsWritten;
function meterState(prior,receipts,meters,phases,plan,caps){
 ensure(observedCounts(prior)&&dense(meters)&&meters.length===receipts.length);
 const cumulative={...prior};
 for(let i=0;i<meters.length;i++){
  const r=receipts[i],m=meters[i];ensure(exact(m,['receiptDigest','nativeMeter','responseDigest','responseSignature'])&&m.receiptDigest===r.digest&&nonzero(m.responseDigest)&&hex(m.responseSignature)&&hash(json({version:1,op:'fixedFullGroup',nonce:r.nonce,result:r,nativeMeter:m.nativeMeter,productionEligible:false}))===m.responseDigest);
  checkGroupedNativeCompletion(r.nativeMeterPrefix,m.nativeMeter,caps,plan.phases[phases[i]]);
  cumulative.RowsRead+=m.nativeMeter.rowsRead;cumulative.RowsWritten+=m.nativeMeter.rowsWritten;cumulative.ChargedRowsRead+=m.nativeMeter.chargedRowsRead;cumulative.ChargedRowsWritten+=m.nativeMeter.chargedRowsWritten;
  ensure(observedCounts(cumulative));
 }
 return cumulative;
}
function verifyRetainedMeterSignatures(s,f,a,key){
 for(let i=0;i<s.meterReceipts.length;i++){
  const r=s.receipts[i],m=s.meterReceipts[i],expected=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3ResponseCanonical(f.descriptor.worker,a.namespace,a.generation,r.nonce,m.responseDigest,PATH)).digest('hex');
  ensure(timingSafeEqual(Buffer.from(m.responseSignature,'hex'),Buffer.from(expected,'hex')));
 }
}
function validatePriorCompletion(a,f){
 const c=a.priorSegmentCompletion,p=f.plan,prior=p.segments[a.segmentIndex-1];
 ensure(exact(c,['version','kind','segmentIndex','segmentDigest','artifactDigest','planDigest','deploymentDigest','runId','predecessor','state','budget','productionEligible','hostedQualificationComplete'])&&c.version===4&&c.kind==='isolated-d1-fixed-full-grouped-completion'&&c.segmentIndex===prior.index&&nonzero(c.segmentDigest)&&c.artifactDigest===f.artifactDigest&&c.planDigest===p.planDigest&&c.deploymentDigest===a.deploymentDigest&&c.runId===a.priorSegmentRunId&&hex(c.predecessor)&&(prior.index===0?c.predecessor===ZERO:nonzero(c.predecessor))&&c.productionEligible===false&&c.hostedQualificationComplete===false&&digest(c)===a.priorSegmentReceiptDigest);
 const s=c.state;ensure(exact(s,['version','segmentDigest','receipts','retainedUnknownFloor','meterPrior','meterReceipts','cumulativeObserved'])&&s.retainedUnknownFloor===c.budget.retainedUnknownFloor&&s.version===4&&s.segmentDigest===c.segmentDigest&&dense(s.receipts)&&s.receipts.length===prior.ordinals.length);
 const caps=nativeCaps(checkedGroupedBudgetAnchor(a,p));
 ensure(equal(meterState(s.meterPrior,s.receipts,s.meterReceipts,prior.ordinals,p,caps),s.cumulativeObserved));
 if(prior.index===0)ensure(equal(s.meterPrior,observedZero()));
 ensure(s.meterPrior.ChargedRowsRead<=prior.ordinals[0]*caps.maxRowsRead&&s.meterPrior.ChargedRowsWritten<=prior.ordinals[0]*caps.maxRowsWritten);
 let predecessor=c.predecessor;const used=new Set();
 for(let i=0;i<s.receipts.length;i++){const r=s.receipts[i];validateGroupedReceipt(r,p.phases[prior.ordinals[i]],predecessor,p,f.claim,caps);ensure(!used.has(r.nonce));used.add(r.nonce);predecessor=r.digest;}
 ensure(predecessor===a.predecessor);
}
export function createGroupedSegmentCompletion({artifact,approval,state}={}){
 const a=approval,s=groupedSegmentState(artifact,a,state);ensure(s.complete);
 return freeze({version:4,kind:'isolated-d1-fixed-full-grouped-completion',segmentIndex:a.segmentIndex,segmentDigest:a.segmentDigest,artifactDigest:a.artifactDigest,planDigest:a.planDigest,deploymentDigest:a.deploymentDigest,runId:a.githubRunId,predecessor:a.predecessor,state:s.state,budget:groupedCompletionBudget(checkedGroupedBudgetAnchor(a,artifact.plan),s.state.retainedUnknownFloor),productionEligible:false,hostedQualificationComplete:false});
}
export function groupedSegmentState(artifact,approval,state=null){
 const f=verifyGroupedArtifact(artifact,approval),a=approval,p=f.plan,phases=p.segments[a.segmentIndex].ordinals;
 const anchor=checkedGroupedBudgetAnchor(a,p),caps=nativeCaps(anchor),meterPrior=a.segmentIndex===0?observedZero():a.priorSegmentCompletion.state.cumulativeObserved;
 const s=state===null?{version:4,segmentDigest:a.segmentDigest,receipts:[],retainedUnknownFloor:anchor.retainedUnknownFloor,meterPrior,meterReceipts:[],cumulativeObserved:meterPrior}:freeze(structuredClone(state));
 ensure(exact(s,['version','segmentDigest','receipts','retainedUnknownFloor','meterPrior','meterReceipts','cumulativeObserved'])&&integer(s.retainedUnknownFloor)&&s.retainedUnknownFloor>=anchor.retainedUnknownFloor&&s.retainedUnknownFloor<10&&s.version===4&&s.segmentDigest===a.segmentDigest&&dense(s.receipts)&&s.receipts.length<=phases.length&&equal(s.meterPrior,meterPrior)&&equal(meterState(meterPrior,s.receipts,s.meterReceipts,phases,p,caps),s.cumulativeObserved));
 let prior=a.predecessor;const used=new Set();
 for(let i=0;i<s.receipts.length;i++){const r=s.receipts[i];validateGroupedReceipt(r,p.phases[phases[i]],prior,p,f.claim,caps);ensure(!used.has(r.nonce));used.add(r.nonce);prior=r.digest;}
 return freeze({state:s,ordinal:phases[s.receipts.length]??null,predecessor:prior,complete:s.receipts.length===phases.length});
}
export function prepareFixedGroupedAttempt({artifact,approval,state=null,requestedOrdinal}={}){
 const a=approval,s=groupedSegmentState(artifact,a,state);ensure(!s.complete&&s.ordinal===requestedOrdinal);
 const marker={version:1,kind:'isolated-d1-fixed-full-grouped-attempt',productionEligible:false,runId:a.githubRunId,segmentDigest:a.segmentDigest,artifactDigest:a.artifactDigest,planDigest:a.planDigest,deploymentDigest:a.deploymentDigest,ordinal:s.ordinal,predecessor:s.predecessor,nonce:randomBytes(32).toString('hex'),stateDigest:digest(s.state),workerRequests:1,nativeBatches:32,reserved:a.quotaPolicy.perAttempt};
 return freeze({...marker,markerDigest:digest(marker)});
}
async function bounded(r,limit){
 ensure(r?.ok&&!r.redirected&&r.body);const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;ensure(n<=limit);chunks.push(Buffer.from(value));}}catch{await reader.cancel().catch(()=>{});throw Error('Grouped response unconfirmed');}finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
export async function verifyDurableGroupedMarker({approval,marker,artifactId,artifactDigest,token,fetchImpl}={}){
 ensure(isVerifiedFixedGroupedHostedReview(approval)&&/^[1-9][0-9]{0,18}$/.test(String(artifactId))&&nonzero(artifactDigest)&&nativeGitHubTokenHeaderSafe(token)&&typeof fetchImpl==='function');
 const r=await fetchImpl('https://api.github.com/repos/almogmaman12/Ytm-r/actions/artifacts/'+artifactId,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'},signal:AbortSignal.timeout(7000)});
 const data=JSON.parse(await bounded(r,16384)),name='ytmr-grouped-attempt-'+approval.githubRunId+'-'+marker.ordinal;
 ensure(String(data.id)===String(artifactId)&&data.name===name&&data.expired===false&&data.digest==='sha256:'+artifactDigest&&String(data.workflow_run?.id)===approval.githubRunId&&data.workflow_run?.head_sha===approval.githubSha&&integer(data.size_in_bytes)&&data.size_in_bytes>0&&data.size_in_bytes<=16384);
 return freeze({verified:true,markerDigest:marker.markerDigest,artifactId:String(artifactId),artifactDigest,runId:approval.githubRunId});
}
async function verifyUploadBudgetArtifact(a,token,fetchImpl){
 ensure(nativeGitHubTokenHeaderSafe(token)&&idOK(a.uploadBudgetArtifactId)&&runIdOK(a.uploadBudgetRunId)&&nonzero(a.uploadBudgetArchiveDigest));
 const r=await fetchImpl('https://api.github.com/repos/almogmaman12/Ytm-r/actions/artifacts/'+a.uploadBudgetArtifactId,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'},signal:AbortSignal.timeout(7000)});
 const d=JSON.parse(await bounded(r,16384));
 ensure(d.id===a.uploadBudgetArtifactId&&d.expired===false&&d.name==='ytmr-grouped-scope-receipt-'+a.uploadBudgetRunId&&d.digest==='sha256:'+a.uploadBudgetArchiveDigest&&String(d.workflow_run?.id)===a.uploadBudgetRunId&&d.workflow_run?.head_sha===a.githubSha&&integer(d.size_in_bytes)&&d.size_in_bytes>0&&d.size_in_bytes<=32768);
}
async function verifyPriorCompletionArtifact(a,token,fetchImpl){
 ensure(nativeGitHubTokenHeaderSafe(token)&&idOK(a.priorSegmentArtifactId)&&runIdOK(a.priorSegmentRunId)&&nonzero(a.priorSegmentArchiveDigest));
 const r=await fetchImpl('https://api.github.com/repos/almogmaman12/Ytm-r/actions/artifacts/'+a.priorSegmentArtifactId,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'},signal:AbortSignal.timeout(7000)});
 const d=JSON.parse(await bounded(r,16384));
 ensure(d.id===a.priorSegmentArtifactId&&d.expired===false&&d.name==='ytmr-grouped-completion-'+a.priorSegmentRunId&&d.digest==='sha256:'+a.priorSegmentArchiveDigest&&String(d.workflow_run?.id)===a.priorSegmentRunId&&d.workflow_run?.head_sha===a.githubSha&&integer(d.size_in_bytes)&&d.size_in_bytes>0&&d.size_in_bytes<=32768);
}
export async function runFixedGroupedAttempt({artifact,approval,state=null,marker,artifactId,artifactDigest,githubToken,analyticsToken,key,readScope,claimDispatch,fetchImpl,now=Date.now}={}){
 const f=verifyGroupedArtifact(artifact,approval),a=approval,p=f.plan,d=f.descriptor,s=groupedSegmentState(f,a,state),m=freeze(structuredClone(marker)),t=now();
 ensure(integer(t)&&t>=p.pin.startAt&&t+requestCapacity<=a.expiresAt&&t+requestCapacity<=p.pin.endAt&&!s.complete&&m?.version===1&&m.kind==='isolated-d1-fixed-full-grouped-attempt'&&m.productionEligible===false&&m.runId===a.githubRunId&&m.segmentDigest===a.segmentDigest&&m.artifactDigest===a.artifactDigest&&m.planDigest===a.planDigest&&m.deploymentDigest===a.deploymentDigest&&m.ordinal===s.ordinal&&m.predecessor===s.predecessor&&nonzero(m.nonce)&&m.stateDigest===digest(s.state)&&m.workerRequests===1&&m.nativeBatches===32&&equal(m.reserved,a.quotaPolicy.perAttempt)&&nonzero(key)&&key!==p.pin.namespace&&key!==p.pin.generation&&typeof readScope==='function'&&typeof claimDispatch==='function'&&typeof fetchImpl==='function');
 const {markerDigest,...rawMarker}=m;ensure(Object.keys(m).length===16&&markerDigest===digest(rawMarker));
 verifyRetainedMeterSignatures(s.state,f,a,key);
 if(a.segmentIndex>0)verifyRetainedMeterSignatures(a.priorSegmentCompletion.state,f,a,key);
 if(a.segmentIndex===0&&s.state.receipts.length===0)await verifyUploadBudgetArtifact(a,githubToken,fetchImpl);
 if(a.segmentIndex>0&&s.state.receipts.length===0)await verifyPriorCompletionArtifact(a,githubToken,fetchImpl);
 const durable=await verifyDurableGroupedMarker({approval:a,marker:m,artifactId,artifactDigest,token:githubToken,fetchImpl});
 ensure(!consumed.has(markerDigest));consumed.add(markerDigest);
 ensure(await claimDispatch(freeze({markerDigest,artifactId:durable.artifactId,artifactDigest:durable.artifactDigest,ordinal:m.ordinal,runId:a.githubRunId}))===true);
 const scope=await readScope(),scopeAt=now();
 ensure(integer(scopeAt)&&scopeAt>=t&&scopeAt+requestCapacity<=a.expiresAt&&scope?.verifiedWorkerArtifact===true&&scope.scopeAuthorized===true&&scope.freePlanVerified===true&&scope.noUnrelatedBindings===true&&scope.noProductionRoutes===true&&scope.noRoutesOrTriggersVerified===true&&scope.bundleDigest===d.bundleDigest&&scope.deploymentDigest===a.deploymentDigest&&scope.accountDigest===a.accountDigest&&scope.url===a.url&&equal(scope.databaseIds,a.databaseIds)&&integer(scope.observedAt)&&scope.observedAt<=scopeAt&&scopeAt-scope.observedAt<=60000);
 const quota=await observeGroupedSegmentQuota({approval:a,plan:p,analyticsToken,ordinal:m.ordinal,retainedUnknownFloor:s.state.retainedUnknownFloor,fetchImpl,now});
 const stamp=now();ensure(integer(stamp)&&stamp>=quota.receivedAt&&stamp>=scopeAt&&stamp-quota.observedAt<=60000&&stamp-scope.observedAt<=60000&&stamp+requestCapacity<=quota.expiresAt&&stamp+requestCapacity<=p.pin.endAt);
 const anchor=checkedGroupedBudgetAnchor(a,p),caps=nativeCaps(anchor),body=json({version:3,op:'fixedFullGroup',planDigest:p.planDigest,ordinal:m.ordinal,predecessor:m.predecessor,...caps}),mac=x=>createHmac('sha256',Buffer.from(key,'hex')).update(x).digest('hex');
 const signature=mac(d1V3RequestCanonical(d.worker,p.pin.namespace,p.pin.generation,String(stamp),m.nonce,hash(body),PATH));
 const sendAt=now();ensure(integer(sendAt)&&sendAt>=stamp&&sendAt-quota.observedAt<=60000&&sendAt-scope.observedAt<=60000&&sendAt+requestCapacity<=quota.expiresAt&&sendAt+requestCapacity<=p.pin.endAt);
 const r=await fetchImpl(a.url,{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-ytmr-timestamp':String(stamp),'x-ytmr-nonce':m.nonce,'x-ytmr-signature':signature},body,signal:AbortSignal.timeout(CAP.requestTimeoutMs)});
 const text=await bounded(r,4096),sig=r.headers.get('x-ytmr-response-signature'),expected=mac(d1V3ResponseCanonical(d.worker,p.pin.namespace,p.pin.generation,m.nonce,hash(text),PATH));
 const received=now();ensure(integer(received)&&received>=sendAt&&received<=a.expiresAt&&received<=p.pin.endAt&&hex(sig)&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(expected,'hex')));
 const envelope=JSON.parse(text),receipt=envelope.result;
 const nativeMeter=envelope.nativeMeter;
 ensure(equal(envelope,{version:1,op:'fixedFullGroup',nonce:m.nonce,result:receipt,nativeMeter,productionEligible:false})&&receipt?.nonce===m.nonce&&validateGroupedReceipt(receipt,p.phases[m.ordinal],m.predecessor,p,f.claim,caps));
 checkGroupedNativeCompletion(receipt.nativeMeterPrefix,nativeMeter,caps,p.phases[m.ordinal]);
 const meters=[...s.state.meterReceipts,{receiptDigest:receipt.digest,nativeMeter,responseDigest:hash(text),responseSignature:sig}],receipts=[...s.state.receipts,receipt];
 const nextState=freeze({version:4,segmentDigest:a.segmentDigest,receipts,retainedUnknownFloor:groupedBudgetObservation(anchor,quota,s.state.retainedUnknownFloor),meterPrior:s.state.meterPrior,meterReceipts:meters,cumulativeObserved:meterState(s.state.meterPrior,receipts,meters,p.segments[a.segmentIndex].ordinals,p,caps)});
 return freeze({state:nextState,receipt,durableAttempt:durable,quotaDigest:quota.quotaDigest,usageObservation:quota,nativeMeter,cumulativeObserved:nextState.cumulativeObserved,complete:groupedSegmentState(f,a,nextState).complete,productionEligible:false,hostedQualificationComplete:false});
}
