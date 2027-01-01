// Manual, separate native scope review. Discovery only exact Worker name;
// upload only independently reviewed immutable first artifact. No retries.
import {open,realpath,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyFixedFirstScopeReview,nativeReviewDiagnostic,nativeGitHubTokenClass} from './d1-isolated-review-binding.mjs';
import {diagnoseBlankFixedFirstScope,discoverBlankFixedFirstScope,regenerateFixedFirstScopeUploadArtifact,uploadFixedFirstScopeOperator,fixedFirstDiagnostic} from './d1-fixed-hosted-first-operator.mjs';
let stage='arguments';
const ensure=x=>{if(!x)throw Error('Unconfirmed scope');};
async function main(){
 const [dir,...rest]=process.argv.slice(2),env=process.env,action=env.PHASE;
 ensure(dir&&!rest.length&&['discover-blank','diagnose-blank','diagnose-native-review','upload'].includes(action)&&env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1');
 for(const k of ['YTMR_FIXED_FIRST_APPROVAL','YTMR_SEGMENT_APPROVAL','YTMR_ISOLATED_APPROVAL','YTMR_ISOLATED_STATIC_APPROVAL','YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY'])ensure(!env[k]?.trim());
 if(action==='discover-blank'||action==='diagnose-blank'||action==='diagnose-native-review')for(const k of ['YTMR_SCOPE_EDITOR_TOKEN','YTMR_SCOPE_ANALYTICS_TOKEN','YTMR_SCOPE_METADATA_TOKEN','YTMR_SCOPE_HMAC'])ensure(!env[k]?.trim());
 stage='private_directory';
 const real=await realpath(dir),s=await stat(real);ensure(s.isDirectory()&&(s.mode&0o077)===0);
 if(action==='diagnose-native-review')ensure(!env.YTMR_SCOPE_WORKER_READ_TOKEN?.trim());
 stage='native_review';
 const tokenClass=nativeGitHubTokenClass(env.GITHUB_TOKEN);
 const a=await verifyFixedFirstScopeReview({staticAuthorization:env.YTMR_SCOPE_APPROVAL,env,token:env.GITHUB_TOKEN,fetchImpl:globalThis.fetch});
 ensure(a.githubRunId===env.GITHUB_RUN_ID&&a.githubAction===action&&a.githubSha===env.GITHUB_SHA);
 stage='run_pin_confirmed';
 if(action==='diagnose-native-review'){
  console.log(JSON.stringify({diagnosticOnly:true,productionEligible:false,nativeReviewVerified:true,githubTokenLengthClass:tokenClass,cloudflareAccess:false}));
  return;
 }
 delete env.GITHUB_TOKEN;delete env.YTMR_SCOPE_APPROVAL;
 let r;
 if(action==='diagnose-blank'){
  stage='provider_shape_diagnostic';
  r=await diagnoseBlankFixedFirstScope({approval:a,readToken:env.YTMR_SCOPE_WORKER_READ_TOKEN,fetchImpl:globalThis.fetch});
  console.log(JSON.stringify(r));
 }else if(action==='discover-blank'){
  stage='provider_blank_discovery';
  r=await discoverBlankFixedFirstScope({approval:a,readToken:env.YTMR_SCOPE_WORKER_READ_TOKEN,fetchImpl:globalThis.fetch});
  // Synthetic disposable-only IDs, not account ID/password/token or any DB
  // data. These exact UUIDs solve the bootstrap name/id circularity.
  console.log(JSON.stringify(r));
 }else{
  stage='artifact';const artifact=await regenerateFixedFirstScopeUploadArtifact(a);
  const claimUpload=async proof=>{const f=await open(join(real,'attempt.json'),'wx',0o600);try{await f.writeFile(JSON.stringify(proof)+'\n');await f.sync();}finally{await f.close();}const d=await open(real,'r');try{await d.sync();}finally{await d.close();}return true;};
  stage='provider_upload';
  r=await uploadFixedFirstScopeOperator({artifact,approval:a,readToken:env.YTMR_SCOPE_WORKER_READ_TOKEN,editorToken:env.YTMR_SCOPE_EDITOR_TOKEN,analyticsToken:env.YTMR_SCOPE_ANALYTICS_TOKEN,metadataToken:env.YTMR_SCOPE_METADATA_TOKEN,key:env.YTMR_SCOPE_HMAC,fetchImpl:globalThis.fetch,claimUpload});
  console.log(JSON.stringify({productionEligible:false,verifiedWorkerArtifact:r.verifiedWorkerArtifact,artifactDigest:artifact.artifactDigest,planDigest:artifact.plan.planDigest,bundleDigest:r.bundleDigest,deploymentDigest:r.deploymentDigest,versionId:r.versionId,deploymentId:r.deploymentId,quotaDigest:r.quotaDigest,cleanupRequired:true}));
 }
 stage='receipt_write';
 const f=await open(join(real,'receipt.json'),'wx',0o600);try{await f.writeFile(JSON.stringify(r)+'\n');await f.sync();}finally{await f.close();}
}
main().catch(e=>{console.error('Fixed scope operator unconfirmed: '+stage+'.'+(stage==='native_review'?nativeReviewDiagnostic(e):fixedFirstDiagnostic(e))+'; no retry; quarantine exact disposable scope.');process.exitCode=1;});
