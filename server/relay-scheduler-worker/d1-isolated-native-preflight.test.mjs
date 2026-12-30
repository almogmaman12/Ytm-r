import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {canonicalReviewAuthorization,makeIsolatedReviewComment} from './d1-isolated-review-binding.mjs';
import {isolatedNativePreflight,verifyIsolatedReviewOnly} from './d1-isolated-native-preflight.mjs';
const at=1760000000000,repo='almogmaman12/Ytm-r',ref=repo+'/.github/workflows/d1-isolated-operator.yml@refs/heads/main',name='isolated-d1-v3-temporary';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function fixture(){
 const receipt={status:'awaiting_synthetic_authority',productionEligible:false,planDigest:'2'.repeat(64),activationQuota:{phase:'activation',reservedRowsWritten:5,observedAt:at}};
 const a={authorized:true,isolatedOnly:true,freeOnly:true,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:'1'.repeat(64),planDigest:'2'.repeat(64),namespace:'3'.repeat(64),generation:'4'.repeat(64),githubRepository:repo,githubWorkflowRef:ref,githubEnvironmentName:name,githubEnvironmentId:1234,githubReviewerId:5678,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:'complete-rehearsal',githubSha:'a'.repeat(40),githubReviewExpiresAt:at+60000,expiresAt:at+60000,pendingReceipt:receipt,pendingReceiptDigest:hash(receipt)};
 const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:ref,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:a.githubSha,PHASE:a.githubAction,GITHUB_RUN_ID:'987654321',GITHUB_TOKEN:'synthetic-github-token-only'};
 env.YTMR_ISOLATED_STATIC_APPROVAL=canonicalReviewAuthorization(a);
 const record={state:'approved',comment:makeIsolatedReviewComment({staticAuthorization:env.YTMR_ISOLATED_STATIC_APPROVAL,env,now:()=>at}),user:{id:5678},environments:[{id:1234,name}]};
 let gets=0,regen=0,writes=0,provider=0,persisted;
 const args={env,now:()=>at,fetchImpl:async(url,req)=>{gets++;assert.match(url,/\/approvals$/);assert.equal(req.method,'GET');return new Response(JSON.stringify([record]));},regenerate:async(p)=>{regen++;assert.deepEqual(p,{namespace:a.namespace,generation:a.generation});return {planDigest:a.planDigest};},persist:async(_p,verified)=>{writes++;persisted=verified;}};
 const execute=async overrides=>{const status=await isolatedNativePreflight({...args,...overrides});if(status==='ok')provider++;return status;};
 return {a,env,record,args,execute,counts:()=>({gets,regen,writes,provider}),persisted:()=>persisted};
}
test('stale static secret, missing native review, mismatch, legacy approval or phase/run drift cannot reach provider stage',async()=>{
 const f=fixture();
 assert.equal(await f.execute({env:{...f.env,YTMR_ISOLATED_STATIC_APPROVAL:''}}),'static_approval_missing');
 assert.equal(await f.execute({env:{...f.env,YTMR_ISOLATED_APPROVAL:JSON.stringify({...f.a,githubRunId:f.env.GITHUB_RUN_ID})}}),'legacy_approval_not_allowed');
 assert.equal(await f.execute({env:{...f.env,GITHUB_RUN_ID:'987654322'}}),'native_review_unconfirmed');
 assert.equal(await f.execute({env:{...f.env,PHASE:'replace-setup'}}),'native_review_unconfirmed');
 assert.equal(await f.execute({env:{...f.env,YTMR_ISOLATED_STATIC_APPROVAL:canonicalReviewAuthorization({...f.a,githubReviewNonce:'5'.repeat(64)})}}),'native_review_unconfirmed');
 for(const records of [[],[{...f.record,state:'rejected'}],[f.record,f.record]])assert.equal(await f.execute({fetchImpl:async()=>new Response(JSON.stringify(records))}),'native_review_unconfirmed');
 assert.equal(f.counts().regen,0);assert.equal(f.counts().writes,0);assert.equal(f.counts().provider,0);
});
test('confirmed native review still requires independent preflight and exact retained nested receipt',async()=>{
 const f=fixture();
 assert.equal(await f.execute({regenerate:async()=>({planDigest:'9'.repeat(64)})}),'plan_digest_mismatch');assert.equal(f.counts().provider,0);
 assert.equal(await f.execute({}),'ok');const a=f.persisted();
 assert.equal(a.githubRunId,f.env.GITHUB_RUN_ID);assert.equal(JSON.stringify(a.pendingReceipt),JSON.stringify(f.a.pendingReceipt));assert.equal(hash(a.pendingReceipt),a.pendingReceiptDigest);
 assert.equal(f.counts().writes,1);assert.equal(f.counts().provider,1);
 assert(!JSON.stringify(a).includes(f.env.GITHUB_TOKEN));
});
test('review expiry aligned with actual phase and checked immediately before persistence',async()=>{
 const f=fixture(),a={...f.a,expiresAt:at+61000},env={...f.env,YTMR_ISOLATED_STATIC_APPROVAL:canonicalReviewAuthorization(a)};
 const record={...f.record,comment:makeIsolatedReviewComment({staticAuthorization:env.YTMR_ISOLATED_STATIC_APPROVAL,env,now:()=>at})};
 assert.equal(await f.execute({env,fetchImpl:async()=>new Response(JSON.stringify([record]))}),'native_review_expiry_not_aligned');
 let t=0;assert.equal(await f.execute({now:()=>++t>=3?at+60000:at}),'private_file_write_failed');assert.equal(f.counts().provider,0);assert.equal(f.counts().writes,0);
});
test('manual workflow confines native review and provider credentials to different dependent steps',async()=>{
 const source=await readFile(new URL('../../.github/workflows/d1-isolated-operator.yml',import.meta.url),'utf8');
 assert.match(source,/on:\s*\n\s+workflow_dispatch:/);assert.doesNotMatch(source,/\n\s+push:/);
 const [_,rest]=source.split('      - name: Verify native environment approval and regenerate exact plan');
 const [preflight,after]=rest.split('      - name: Execute independently approved isolated provider phase');
 const [provider,proofOnly]=after.split('  verify_review_only:');
 assert.match(preflight,/GITHUB_TOKEN:.*secrets.GITHUB_TOKEN/);assert.match(preflight,/YTMR_ISOLATED_STATIC_APPROVAL:/);assert.doesNotMatch(preflight,/YTMR_ISOLATED_WORKER_TOKEN:|YTMR_ISOLATED_D1_HMAC:/);
 assert.match(preflight,/if\(status!=='ok'\).*process.exitCode=1/);
 assert.match(preflight,/mkdir -m 700 -- \"\$dir\"\n\s+printf 'created=true\\n' >> \"\$GITHUB_OUTPUT\"/);
 assert.match(provider,/if: success\(\) && steps\.isolated_preflight\.outputs\.created == 'true'/);
 assert.match(provider,/if: always\(\) && steps\.isolated_preflight\.outputs\.created == 'true'/);assert.match(provider,/unset GITHUB_TOKEN YTMR_ISOLATED_STATIC_APPROVAL YTMR_ISOLATED_APPROVAL/);assert.match(provider,/d1-v3-hosted-operator-cli/);
 assert.doesNotMatch(provider,/GITHUB_TOKEN:|YTMR_ISOLATED_STATIC_APPROVAL:/);
 assert.match(source,/operator:\n\s+if: .*inputs.phase != 'verify-review-only'/);
 assert.match(proofOnly,/if: .*inputs.phase == 'verify-review-only'/);
 assert.match(proofOnly,/environment: isolated-d1-v3-temporary/);
 assert.match(proofOnly,/verifyIsolatedReviewOnly/);
 assert.doesNotMatch(proofOnly,/YTMR_ISOLATED_WORKER_TOKEN|YTMR_ISOLATED_D1_HMAC|d1-v3-hosted-operator-cli|approval\.json|plan\.json/);
});

test('review-only exact real plan and native review produce only fixed proof without persistence or provider credentials',async()=>{
 const f=fixture(),{prepareD1HostedRehearsal}=await import('./d1-v3-hosted-rehearsal.mjs'),p=await prepareD1HostedRehearsal({namespace:f.a.namespace,generation:f.a.generation});
 const a={...f.a,githubAction:'verify-review-only',planDigest:p.planDigest};
 const env={...f.env,PHASE:'verify-review-only',YTMR_ISOLATED_STATIC_APPROVAL:canonicalReviewAuthorization(a)};
 let requests=0,regen=0;
 const record={...f.record,comment:makeIsolatedReviewComment({staticAuthorization:env.YTMR_ISOLATED_STATIC_APPROVAL,env,now:()=>at})};
 const args={env,now:()=>at,fetchImpl:async(url,req)=>{requests++;assert.equal(url,'https://api.github.com/repos/'+repo+'/actions/runs/'+env.GITHUB_RUN_ID+'/approvals');assert.equal(req.method,'GET');return new Response(JSON.stringify([record]));},regenerate:async input=>{regen++;return prepareD1HostedRehearsal(input);}};
 assert.deepEqual(await verifyIsolatedReviewOnly(args),{status:'ok',proof:'native_review_and_exact_plan_verified_no_provider_access'});
 assert.equal(requests,1);assert.equal(regen,1);
 for(const key of ['YTMR_ISOLATED_WORKER_TOKEN','YTMR_ISOLATED_D1_HMAC','CLOUDFLARE_API_TOKEN']){
   assert.deepEqual(await verifyIsolatedReviewOnly({...args,env:{...env,[key]:'should-not-be-used'}}),{status:'provider_credentials_present'});
 }
 assert.equal(requests,1);assert.equal(regen,1);
 assert.equal(await isolatedNativePreflight({...args,persist:async()=>assert.fail('proof-only must not persist provider auth')}),'review_only_requires_isolated_entry');
 assert.equal(requests,1);
 assert.deepEqual(await verifyIsolatedReviewOnly({...args,fetchImpl:async()=>new Response('[]')}),{status:'native_review_unconfirmed'});
 assert.deepEqual(await verifyIsolatedReviewOnly({...args,env:{...env,GITHUB_RUN_ID:'987654322'}}),{status:'native_review_unconfirmed'});
 assert.deepEqual(await verifyIsolatedReviewOnly({...args,regenerate:async()=>({planDigest:'9'.repeat(64)})}),{status:'plan_digest_mismatch'});
 assert.deepEqual(await verifyIsolatedReviewOnly({...args,env:{...env,PHASE:'inspect-blank'}}),{status:'review_only_phase_invalid'});
});
