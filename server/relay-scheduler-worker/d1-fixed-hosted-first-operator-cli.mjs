// Separate manual workflow. No legacy secret name or old approval accepted.
// Rebuild exact artifact and authenticate native GitHub approval BEFORE any
// provider access. The workflow's unique exact run approval + Worker durable
// CAS prohibit automatic replay; runner markers alone are not durable.
import {open,stat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyFixedFirstReview} from './d1-isolated-review-binding.mjs';
import {regenerateFixedFirstArtifact,readFixedFirstOperator,uploadFixedFirstOperator,fixedFirstDiagnostic} from './d1-fixed-hosted-first-operator.mjs';
import {runFirstHostedGroupPhase} from './d1-fixed-hosted-first-client.mjs';
let stage='arguments';
async function main(){
 const [dir,...rest]=process.argv.slice(2),env=process.env,action=env.PHASE;
 if(!dir||rest.length||env.GITHUB_ACTIONS!=='true'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_RUN_ATTEMPT!=='1'||!['inspect-blank','upload','verify',...Array.from({length:8},(_,i)=>'phase-'+i)].includes(action))throw Error();
 const real=await realpath(dir),s=await stat(real);if(!s.isDirectory()||(s.mode&0o077)!==0)throw Error();
 // Explicitly reject old approval/token variables and broad CF credentials;
 // read/invoke steps are never given the Editor token.
 for(const k of ['YTMR_ISOLATED_APPROVAL','YTMR_ISOLATED_STATIC_APPROVAL','YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY'])if(env[k]?.trim())throw Error();
 if(action!=='upload'&&env.YTMR_FIXED_FIRST_EDITOR_TOKEN?.trim())throw Error();
 if((action==='inspect-blank'||action==='verify')&&env.YTMR_FIXED_FIRST_HMAC?.trim())throw Error();
 stage='native_review';
 const a=await verifyFixedFirstReview({staticAuthorization:env.YTMR_FIXED_FIRST_APPROVAL,env,token:env.GITHUB_TOKEN,fetchImpl:globalThis.fetch});
 if(a.githubRunId!==env.GITHUB_RUN_ID||a.githubAction!==action||a.githubSha!==env.GITHUB_SHA||a.githubReviewExpiresAt!==a.expiresAt)throw Error();
 // Never leave GitHub auth or review secrets available past the checkpoint.
 delete env.GITHUB_TOKEN;delete env.YTMR_FIXED_FIRST_APPROVAL;
 stage='artifact';
 const artifact=await regenerateFixedFirstArtifact(a);
 const claim=async(proof)=>{
  const f=await open(join(real,artifact.artifactDigest+'.'+action+'.attempt'),'wx',0o600);
  try{await f.writeFile(JSON.stringify(proof)+'\n');await f.sync();}finally{await f.close();}
  const d=await open(real,'r');try{await d.sync();}finally{await d.close();}return true;
 };
 const args={artifact,approval:a,readToken:env.YTMR_FIXED_FIRST_READ_TOKEN,fetchImpl:globalThis.fetch};
 stage='provider';
 let result;
 if(action==='upload'){
  result=await uploadFixedFirstOperator({...args,editorToken:env.YTMR_FIXED_FIRST_EDITOR_TOKEN,key:env.YTMR_FIXED_FIRST_HMAC,claimUpload:claim});
 }else if(action==='inspect-blank'||action==='verify'){
  result=await readFixedFirstOperator({...args,blank:action==='inspect-blank'});
  if(action==='verify'&&result.deploymentDigest!==a.deploymentDigest)throw Error();
 }else{
  if(a.ordinal>=3&&(a.syntheticAuthorityReadbackVerified!==true||a.activationDigest!==artifact.descriptor.activationDigest||!/^[a-f0-9]{64}$/.test(a.activationEvidenceDigest||'')))throw Error();
  let reserved=false;
  result=await runFirstHostedGroupPhase({artifact,approval:a,key:env.YTMR_FIXED_FIRST_HMAC,ordinal:a.ordinal,predecessor:a.predecessor,
   readScope:()=>readFixedFirstOperator(args),reserve:async cost=>{
    // The exact reviewed one-attempt budget covers every request whether
    // accepted, rejected, timed out or transport outcome is ambiguous.
    if(reserved||cost.workerRequests!==1||cost.nativeBatches!==32||cost.ordinal!==a.ordinal||cost.predecessor!==a.predecessor||cost.quotaDigest!==a.quotaDigest||Date.now()>=a.quota.expiresAt)return false;
    reserved=true;return true;
   },claimPhase:claim,fetchImpl:globalThis.fetch});
 }
 stage='receipt';
 const f=await open(join(real,artifact.artifactDigest+'.'+action+'.receipt'),'wx',0o600);
 try{await f.writeFile(JSON.stringify(result)+'\n');await f.sync();}finally{await f.close();}
 const d=await open(real,'r');try{await d.sync();}finally{await d.close();}
 // Public logs: redacted digests and exact phase status only, no provider
 // response, HMAC, raw account/worker identifiers, DB IDs or URLs.
 console.log(JSON.stringify({fixtureOnly:true,productionEligible:false,action,artifactDigest:artifact.artifactDigest,planDigest:artifact.plan.planDigest,deploymentDigest:result.deploymentDigest,receipt:result.receipt??undefined,cleanupRequired:true}));
}
main().catch(e=>{console.error('Fixed first isolated operator: '+stage+'.'+fixedFirstDiagnostic(e)+'; quarantine exact disposable scope, no retry.');process.exitCode=1;});
