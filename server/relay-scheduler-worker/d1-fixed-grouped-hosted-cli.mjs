// Separate full grouped provider operator: native protected review for every
// segment; immutable attempt artifact published BEFORE every one-shot invoke.
import {open,readFile,stat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyFixedGroupedHostedReview} from './d1-fixed-grouped-hosted-review.mjs';
import {regenerateFixedGroupedHostedArtifact,discoverBlankFixedGroupedScope,uploadFixedGroupedHostedOperator,readFixedGroupedHostedOperator} from './d1-fixed-grouped-hosted-operator.mjs';
import {groupedSegmentState,prepareFixedGroupedAttempt,runFixedGroupedAttempt,createGroupedSegmentCompletion} from './d1-fixed-grouped-hosted-client.mjs';
const ensure=x=>{if(!x)throw Error('Grouped native scope unconfirmed');};
async function syncWrite(path,data){const f=await open(path,'wx',0o600);try{await f.writeFile(JSON.stringify(data)+'\n');await f.sync();}finally{await f.close();}}
async function syncDir(path){const f=await open(path,'r');try{await f.sync();}finally{await f.close();}}
async function read(path){const raw=await readFile(path,'utf8');ensure(Buffer.byteLength(raw)<=128*1024);return JSON.parse(raw);}
const modes=new Set(['discover','upload','prepare','invoke']);
async function main(){
 const [mode,dir,ordinalString,...rest]=process.argv.slice(2),env=process.env,phase=env.PHASE;
 const segment=mode==='prepare'||mode==='invoke',ordinal=Number(ordinalString);
 ensure(modes.has(mode)&&dir&&!rest.length&&(segment?/^(?:[0-9]|[12][0-9]|30)$/.test(ordinalString??'')&&/^segment-[0-4]$/.test(phase??''):ordinalString===undefined&&phase===(mode==='discover'?'discover-blank':'upload'))&&env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1');
 for(const k of ['YTMR_FIXED_FIRST_APPROVAL','YTMR_SEGMENT_APPROVAL','YTMR_SCOPE_APPROVAL','YTMR_ISOLATED_APPROVAL','YTMR_ISOLATED_STATIC_APPROVAL','YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY','YTMR_GROUPED_METADATA_TOKEN'])ensure(!env[k]?.trim());
 if(mode==='prepare')for(const k of ['YTMR_GROUPED_READER','YTMR_GROUPED_EDITOR','YTMR_GROUPED_ANALYTICS','YTMR_GROUPED_HMAC'])ensure(!env[k]?.trim());
 if(mode==='discover')for(const k of ['YTMR_GROUPED_EDITOR','YTMR_GROUPED_ANALYTICS','YTMR_GROUPED_HMAC'])ensure(!env[k]?.trim());
 if(mode==='invoke')ensure(!env.YTMR_GROUPED_EDITOR?.trim());
 const real=await realpath(dir),s=await stat(real);ensure(s.isDirectory()&&(s.mode&0o077)===0);
 const a=await verifyFixedGroupedHostedReview({staticAuthorization:env.YTMR_GROUPED_APPROVAL,env,token:env.GITHUB_TOKEN,fetchImpl:globalThis.fetch});
 ensure(a.githubRunId===env.GITHUB_RUN_ID&&a.githubAction===phase&&a.githubSha===env.GITHUB_SHA);
 if(mode==='discover'){
   const r=await discoverBlankFixedGroupedScope({approval:a,readToken:env.YTMR_GROUPED_READER,fetchImpl:globalThis.fetch});
   await syncWrite(join(real,'scope-receipt.json'),r);console.log(JSON.stringify(r));return;
 }
 const artifact=await regenerateFixedGroupedHostedArtifact(a);
 if(mode==='upload'){
   const r=await uploadFixedGroupedHostedOperator({artifact,approval:a,readToken:env.YTMR_GROUPED_READER,editorToken:env.YTMR_GROUPED_EDITOR,analyticsToken:env.YTMR_GROUPED_ANALYTICS,key:env.YTMR_GROUPED_HMAC,fetchImpl:globalThis.fetch,claimUpload:async proof=>{await syncWrite(join(real,'upload-attempt.json'),proof);await syncDir(real);return true;}});
   await syncWrite(join(real,'scope-receipt.json'),r);console.log(JSON.stringify({productionEligible:false,verifiedWorkerArtifact:r.verifiedWorkerArtifact,artifactDigest:artifact.artifactDigest,planDigest:artifact.plan.planDigest,bundleDigest:r.bundleDigest,deploymentDigest:r.deploymentDigest,versionId:r.versionId,deploymentId:r.deploymentId,quotaDigest:r.quotaDigest,budgetReceipt:r.budgetReceipt,cleanupRequired:true}));return;
 }
 const segmentPlan=artifact.plan.segments[a.segmentIndex];ensure(segmentPlan?.ordinals.includes(ordinal));
 const first=segmentPlan.ordinals[0],prior=ordinal===first?null:await read(join(real,'state-'+(ordinal-1)+'.json'));
 const ss=groupedSegmentState(artifact,a,prior);ensure(!ss.complete&&ss.ordinal===ordinal);
 const path=join(real,'attempt-'+ordinal+'.json');
 if(mode==='prepare'){
  if(ordinal!==first){const last=await read(join(real,'confirmed-'+(ordinal-1)+'.json')),at=Date.now();ensure(Number.isSafeInteger(last.at)&&at>=last.at&&at<a.expiresAt);const wait=Math.max(0,9000-(at-last.at));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));ensure(Date.now()>=last.at+9000&&Date.now()+25000<=a.expiresAt);}
  const marker=prepareFixedGroupedAttempt({artifact,approval:a,state:prior,requestedOrdinal:ordinal});
  await syncWrite(path,marker);await syncDir(real);console.log('Grouped exact attempt prepared: '+marker.markerDigest);
 }else{
  const marker=await read(path),reader=env.YTMR_GROUPED_READER,analytics=env.YTMR_GROUPED_ANALYTICS;
  ensure(reader!==analytics);
  const result=await runFixedGroupedAttempt({artifact,approval:a,state:prior,marker,artifactId:env.YTMR_ATTEMPT_ARTIFACT_ID,artifactDigest:env.YTMR_ATTEMPT_ARTIFACT_DIGEST,githubToken:env.GITHUB_TOKEN,analyticsToken:analytics,key:env.YTMR_GROUPED_HMAC,readScope:()=>readFixedGroupedHostedOperator({artifact,approval:a,readToken:reader,fetchImpl:globalThis.fetch}),claimDispatch:async proof=>{await syncWrite(join(real,'dispatched-'+ordinal+'.json'),proof);await syncDir(real);return true;},fetchImpl:globalThis.fetch});
  await syncWrite(join(real,'state-'+ordinal+'.json'),result.state);await syncWrite(join(real,'confirmed-'+ordinal+'.json'),{at:Date.now(),receiptDigest:result.receipt.digest});await syncDir(real);
  console.log(JSON.stringify({productionEligible:false,segmentIndex:a.segmentIndex,segmentDigest:a.segmentDigest,ordinal,receipt:result.receipt,quotaDigest:result.quotaDigest,nativeMeter:result.nativeMeter,cumulativeObserved:result.cumulativeObserved,complete:result.complete,cleanupRequired:true}));
  if(result.complete){const c=createGroupedSegmentCompletion({artifact,approval:a,state:result.state});await syncWrite(join(real,'segment-completion.json'),c);}
 }
}
main().catch(()=>{console.error('Independent grouped scoped operation unconfirmed; no retry; quarantine exact disposable scope until quiescent.');process.exitCode=1;});
