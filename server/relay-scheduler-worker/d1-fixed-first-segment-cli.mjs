// New segment-only native workflow operator. Each phase is prepared and
// published to immutable GitHub artifact storage BEFORE its one allowed
// provider request. Runner-local state is not cross-run recovery authority.
import {open,readFile,stat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyFixedFirstSegmentReview} from './d1-isolated-review-binding.mjs';
import {regenerateFixedFirstSegmentArtifact,readFixedFirstSegmentOperator} from './d1-fixed-hosted-first-operator.mjs';
import {prepareFixedFirstSegmentAttempt,runFixedFirstSegmentAttempt,segmentState} from './d1-fixed-first-segment-client.mjs';
const ensure=x=>{if(!x)throw Error('Unconfirmed fixed segment');};
async function syncWrite(path,data){
 const f=await open(path,'wx',0o600);try{await f.writeFile(JSON.stringify(data)+'\n');await f.sync();}finally{await f.close();}
}
async function syncDir(path){const f=await open(path,'r');try{await f.sync();}finally{await f.close();}}
async function read(path){const raw=await readFile(path,'utf8');ensure(Buffer.byteLength(raw)<=32768);return JSON.parse(raw);}
async function main(){
 const [mode,dir,ordinalString,...rest]=process.argv.slice(2),env=process.env,ordinal=Number(ordinalString);
 ensure(['prepare','invoke'].includes(mode)&&dir&&/^[0-7]$/.test(ordinalString)&&!rest.length&&env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1');
 for(const k of ['YTMR_FIXED_FIRST_APPROVAL','YTMR_FIXED_FIRST_EDITOR_TOKEN','YTMR_ISOLATED_APPROVAL','YTMR_ISOLATED_STATIC_APPROVAL','YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY'])ensure(!env[k]?.trim());
 if(mode==='prepare')for(const k of ['YTMR_SEGMENT_WORKER_READ_TOKEN','YTMR_SEGMENT_ANALYTICS_TOKEN','YTMR_SEGMENT_METADATA_TOKEN','YTMR_SEGMENT_HMAC'])ensure(!env[k]?.trim());
 const real=await realpath(dir),s=await stat(real);ensure(s.isDirectory()&&(s.mode&0o077)===0);
 const a=await verifyFixedFirstSegmentReview({staticAuthorization:env.YTMR_SEGMENT_APPROVAL,env,token:env.GITHUB_TOKEN,fetchImpl:globalThis.fetch});
 ensure(a.githubRunId===env.GITHUB_RUN_ID&&a.githubAction===env.PHASE&&a.githubSha===env.GITHUB_SHA);
 const artifact=await regenerateFixedFirstSegmentArtifact(a);
 const first=a.segment==='before-activation'?0:3,prior=ordinal===first?null:await read(join(real,'state-'+(ordinal-1)+'.json'));
 const ss=segmentState(a,prior);ensure(!ss.complete&&ss.ordinal===ordinal);
 const path=join(real,'attempt-'+ordinal+'.json');
 if(mode==='prepare'){
  if(ordinal!==first){
   const last=await read(join(real,'confirmed-'+(ordinal-1)+'.json')),at=Date.now();
   ensure(Number.isSafeInteger(last.at)&&at>=last.at&&at<a.expiresAt);
   const wait=Math.max(0,9000-(at-last.at));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
   ensure(Date.now()>=last.at+9000&&Date.now()+25000<=a.expiresAt);
  }
  const marker=prepareFixedFirstSegmentAttempt({artifact,approval:a,state:prior,requestedOrdinal:ordinal});
  await syncWrite(path,marker);await syncDir(real);
  // Upload-artifact consumes this exact non-secret marker file.
  console.log('Fixed segment attempt prepared: '+marker.markerDigest);
 }else{
  const marker=await read(path),readToken=env.YTMR_SEGMENT_WORKER_READ_TOKEN,analyticsToken=env.YTMR_SEGMENT_ANALYTICS_TOKEN,metadataToken=env.YTMR_SEGMENT_METADATA_TOKEN;
  ensure(readToken!==analyticsToken&&readToken!==metadataToken&&analyticsToken!==metadataToken);
  const result=await runFixedFirstSegmentAttempt({artifact,approval:a,state:prior,marker,artifactId:env.YTMR_ATTEMPT_ARTIFACT_ID,artifactDigest:env.YTMR_ATTEMPT_ARTIFACT_DIGEST,
   githubToken:env.GITHUB_TOKEN,analyticsToken,metadataToken,key:env.YTMR_SEGMENT_HMAC,
   readScope:()=>readFixedFirstSegmentOperator({artifact,approval:a,readToken,fetchImpl:globalThis.fetch}),claimDispatch:async proof=>{await syncWrite(join(real,'dispatched-'+ordinal+'.json'),proof);await syncDir(real);return true;},fetchImpl:globalThis.fetch});
  await syncWrite(join(real,'state-'+ordinal+'.json'),result.state);await syncWrite(join(real,'confirmed-'+ordinal+'.json'),{at:Date.now(),receiptDigest:result.receipt.digest});await syncDir(real);
  // Actual quota observations remain separate from published plan limits;
  // report only digests and bounded receipt fields, not account metrics/IDs.
  console.log(JSON.stringify({productionEligible:false,segment:a.segment,segmentDigest:a.segmentDigest,ordinal,receipt:result.receipt,quotaDigest:result.quotaDigest,complete:result.complete,cleanupRequired:true}));
  if(result.complete)await syncWrite(join(real,'segment-completion.json'),{segmentDigest:a.segmentDigest,state:result.state,productionEligible:false,hostedQualificationComplete:false});
 }
}
main().catch(()=>{console.error('Fixed isolated segment unconfirmed; no retry or next phase; quarantine exact scope until quiescent.');process.exitCode=1;});
