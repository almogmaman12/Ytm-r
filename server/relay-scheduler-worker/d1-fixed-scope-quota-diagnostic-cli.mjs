// Standalone native-reviewed analytics-only CLI. It does not import the
// scoped Worker editor/operator or compiler, and cannot upload or invoke.
import {verifyFixedFirstScopeReview,nativeReviewDiagnostic} from './d1-isolated-review-binding.mjs';
import {diagnoseFixedScopeQuota} from './d1-fixed-scope-quota-diagnostic.mjs';
const ensure=x=>{if(!x)throw Error('Diagnostic unconfirmed');};let stage='arguments';
async function main(){
 const env=process.env;
 ensure(process.argv.length===2&&env.GITHUB_ACTIONS==='true'&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&env.PHASE==='diagnose-quota');
 const forbidden=['YTMR_SCOPE_WORKER_READ_TOKEN','YTMR_SCOPE_EDITOR_TOKEN','YTMR_SCOPE_METADATA_TOKEN','YTMR_SCOPE_HMAC','YTMR_SEGMENT_WORKER_READ_TOKEN','YTMR_SEGMENT_METADATA_TOKEN','YTMR_SEGMENT_HMAC','YTMR_FIXED_FIRST_EDITOR_TOKEN','YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CF_API_TOKEN','CF_API_KEY'];
 for(const k of forbidden)ensure(!env[k]?.trim());
 stage='native_review';
 const approval=await verifyFixedFirstScopeReview({staticAuthorization:env.YTMR_SCOPE_APPROVAL,env,token:env.GITHUB_TOKEN,fetchImpl:globalThis.fetch});
 ensure(approval.githubRunId===env.GITHUB_RUN_ID&&approval.githubSha===env.GITHUB_SHA&&approval.githubAction==='diagnose-quota');
 stage='analytics_readonly';delete env.GITHUB_TOKEN;delete env.YTMR_SCOPE_APPROVAL;
 const result=await diagnoseFixedScopeQuota({approval,analyticsToken:env.YTMR_SCOPE_ANALYTICS_TOKEN,fetchImpl:globalThis.fetch});
 console.log(JSON.stringify(result));
}
main().catch(e=>{console.error('Read-only quota diagnostic unconfirmed: '+stage+(stage==='native_review'?'.'+nativeReviewDiagnostic(e):'')+'; no provider mutation or retry.');process.exitCode=1;});
