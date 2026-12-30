// Compose the reviewed native approval binding and independent existing
// preflight without exposing provider credentials or changing nested receipts.
// No default network transport; workflow explicitly injects official GET.
import {verifyIsolatedGitHubReview} from './d1-isolated-review-binding.mjs';
import {isolatedPreflight} from './d1-isolated-preflight.mjs';
async function nativePreflight({env,fetchImpl,regenerate,persist,now=Date.now,timeoutMs=10000}={}){
  if(typeof env?.YTMR_ISOLATED_APPROVAL==='string'&&env.YTMR_ISOLATED_APPROVAL.trim())return 'legacy_approval_not_allowed';
  if(typeof env?.YTMR_ISOLATED_STATIC_APPROVAL!=='string'||!env.YTMR_ISOLATED_STATIC_APPROVAL.trim())return 'static_approval_missing';
  let a;
  try{a=await verifyIsolatedGitHubReview({staticAuthorization:env.YTMR_ISOLATED_STATIC_APPROVAL,env,token:env.GITHUB_TOKEN,fetchImpl,now,timeoutMs});}
  catch{return 'native_review_unconfirmed';}
  // Existing provider-side expiry checks must enforce the native review
  // deadline too, with no modification of authenticated receipt content.
  if(a.githubReviewExpiresAt!==a.expiresAt)return 'native_review_expiry_not_aligned';
  const pins={YTMR_ISOLATED_APPROVAL:JSON.stringify(a),GITHUB_RUN_ID:env.GITHUB_RUN_ID,GITHUB_SHA:env.GITHUB_SHA,PHASE:env.PHASE,GITHUB_WORKFLOW_REF:env.GITHUB_WORKFLOW_REF,GITHUB_RUN_ATTEMPT:env.GITHUB_RUN_ATTEMPT};
  return isolatedPreflight({env:pins,regenerate,persist:async(p,verified)=>{
    if(now()>=a.githubReviewExpiresAt)throw Error('Isolated native approval expired');
    await persist(p,verified);
  }});
}

// Keep the ordinary provider-stage preflight unavailable for the proof-only
// phase even if a future caller mistakenly passes it to this entrypoint.
export async function isolatedNativePreflight(args={}){
  if(args.env?.PHASE==='verify-review-only')return 'review_only_requires_isolated_entry';
  return nativePreflight(args);
}
// Explicit proof-only entry. No provider credentials, caller persistence,
// provider stage, or authorization file is necessary or accepted. The
// workflow runs this in its own mutually exclusive non-provider job.
export async function verifyIsolatedReviewOnly({env,fetchImpl,regenerate,now=Date.now,timeoutMs=10000}={}){
  if(env?.PHASE!=='verify-review-only')return Object.freeze({status:'review_only_phase_invalid'});
  if(['YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CLOUDFLARE_API_EMAIL','CF_API_TOKEN','CF_API_KEY'].some(k=>typeof env[k]==='string'&&env[k].trim()))return Object.freeze({status:'provider_credentials_present'});
  let confirmed=false;
  const status=await nativePreflight({env,fetchImpl,regenerate,now,timeoutMs,persist:async()=>{confirmed=true;}});
  if(status!=='ok'||!confirmed)return Object.freeze({status:status==='ok'?'review_only_unconfirmed':status});
  return Object.freeze({status:'ok',proof:'native_review_and_exact_plan_verified_no_provider_access'});
}
