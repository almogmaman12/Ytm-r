// Compose the reviewed native approval binding and independent existing
// preflight without exposing provider credentials or changing nested receipts.
// No default network transport; workflow explicitly injects official GET.
import {verifyIsolatedGitHubReview} from './d1-isolated-review-binding.mjs';
import {isolatedPreflight} from './d1-isolated-preflight.mjs';
export async function isolatedNativePreflight({env,fetchImpl,regenerate,persist,now=Date.now,timeoutMs=10000}={}){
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
