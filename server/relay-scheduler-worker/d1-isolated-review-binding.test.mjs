import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalReviewAuthorization,makeIsolatedReviewComment,verifyIsolatedGitHubReview,makeVersionReadbackReviewComment,verifyVersionReadbackReview,nativeReviewDiagnostic,nativeGitHubTokenClass,makeFixedFirstScopeReviewComment,verifyFixedFirstScopeReview} from './d1-isolated-review-binding.mjs';
const at=1760000000000,repo='almogmaman12/Ytm-r',workflow=repo+'/.github/workflows/d1-isolated-operator.yml@refs/heads/main',name='isolated-d1-v3-temporary';
function fixture(){
 const a={authorized:true,isolatedOnly:true,freeOnly:true,githubEnvironmentRulesVerified:true,githubAdminBypassDisabledVerified:true,githubReviewNonce:'1'.repeat(64),planDigest:'2'.repeat(64),namespace:'3'.repeat(64),generation:'4'.repeat(64),githubRepository:repo,githubWorkflowRef:workflow,githubEnvironmentName:name,githubEnvironmentId:1234,githubReviewerId:5678,githubRunAttempt:'1',githubEventName:'workflow_dispatch',githubAction:'inspect-blank',githubSha:'a'.repeat(40),githubReviewExpiresAt:at+60000,expiresAt:at+60000,evidence:{reserved:10}};
 const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:workflow,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:a.githubSha,PHASE:a.githubAction,GITHUB_RUN_ID:'987654321'};
 const staticAuthorization=canonicalReviewAuthorization(a),token='synthetic-secret-placeholder',now=()=>at;
 const comment=makeIsolatedReviewComment({staticAuthorization,env,now});
 const record={state:'approved',comment,user:{id:5678,login:'irrelevant'},environments:[{id:1234,name}]};
 const calls=[],fetchImpl=async(url,request)=>{calls.push({url,request});return new Response(JSON.stringify([record]),{status:200});};
 return {a,env,record,calls,args:{staticAuthorization,env,token,now,fetchImpl}};
}
test('one exact GET confirms native environment reviewer identity and only then emits strict run pin',async()=>{
 const f=fixture(),verified=await verifyIsolatedGitHubReview(f.args);
 assert.equal(verified.githubRunId,f.env.GITHUB_RUN_ID);assert.equal(verified.githubSha,f.env.GITHUB_SHA);assert.equal(verified.githubWorkflowRef,f.env.GITHUB_WORKFLOW_REF);assert.equal(verified.githubAction,f.env.PHASE);assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].url,'https://api.github.com/repos/'+repo+'/actions/runs/987654321/approvals');assert.equal(f.calls[0].request.method,'GET');assert.equal(f.calls[0].request.redirect,'error');assert.equal(f.calls[0].request.headers.Authorization,'Bearer '+f.args.token);assert(!JSON.stringify(verified).includes(f.args.token));
 assert.equal(Object.hasOwn(JSON.parse(JSON.parse(f.args.staticAuthorization).authorizationJson),'githubRunId'),false);
});
test('canonical document, nonce, exact run/event/ref/SHA/phase and expiry are enforced before GET',async()=>{
 const f=fixture();
 for(const args of [
   {...f.args,staticAuthorization:' '+f.args.staticAuthorization},
   {...f.args,staticAuthorization:JSON.stringify({...JSON.parse(f.args.staticAuthorization),authorizationJson:JSON.parse(f.args.staticAuthorization).authorizationJson.replace('"authorized":true','"authorized":false,"authorized":true')})},
   ...[{githubRunId:f.env.GITHUB_RUN_ID},{githubReviewNonce:f.a.namespace},{githubReviewNonce:'x'},{githubEnvironmentRulesVerified:false},{githubAdminBypassDisabledVerified:false},{githubReviewExpiresAt:at},{githubReviewExpiresAt:at+31*60000,expiresAt:at+31*60000}].map(p=>({...f.args,staticAuthorization:canonicalReviewAuthorization({...f.a,...p})})),
   ...[{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_EVENT_NAME:'push'},{GITHUB_REF:'refs/heads/other'},{GITHUB_WORKFLOW_REF:'wrong'},{GITHUB_REPOSITORY:'other/repo'},{GITHUB_SHA:'b'.repeat(40)},{PHASE:'upload-setup'},{GITHUB_RUN_ID:'../secret'}].map(p=>({...f.args,env:{...f.env,...p}}))
 ])await assert.rejects(verifyIsolatedGitHubReview(args),{message:'Isolated GitHub review authorization unconfirmed'});
 assert.equal(f.calls.length,0);
});
test('wrong reviewer, environment, comment, rejected, bypassed or duplicate/ambiguous review fails closed',async()=>{
 const f=fixture(),r=f.record;
 for(const records of [[],[{...r,state:'rejected'}],[{...r,state:'bypassed'}],[{...r,bypassed:true}],[{...r,admin_bypass:true}],[{...r,user:{id:5679}}],[{...r,user:{id:'5678'}}],[{...r,environments:[{id:1235,name}]}],[{...r,environments:[{id:1234,name:'other'}]}],[{...r,environments:[...r.environments,{id:22,name:'other'}]}],[{...r,comment:'ytmr-isolated-v1:'+'f'.repeat(64)}],[r,r],[r,{...r,state:'rejected'}]])await assert.rejects(verifyIsolatedGitHubReview({...f.args,fetchImpl:async()=>new Response(JSON.stringify(records))}));
});
test('commitment is scoped to exact current static evidence and one observed run, even with same native reviewer',async()=>{
 const f=fixture();
 for(const change of [{...f.args,staticAuthorization:canonicalReviewAuthorization({...f.a,evidence:{reserved:11}})},{...f.args,env:{...f.env,GITHUB_RUN_ID:'987654322'}}])await assert.rejects(verifyIsolatedGitHubReview(change));
 assert.notEqual(makeIsolatedReviewComment({...f.args,env:{...f.env,GITHUB_RUN_ID:'987654322'}}),f.record.comment);
});
test('HTTP, redirects, malformed/oversized responses, late expiry and transport timeout reveal no underlying secret/error',async()=>{
 const f=fixture();
 for(const fetchImpl of [async()=>new Response('secret',{status:403}),async()=>({status:200,ok:true,redirected:true}),async()=>new Response('bad json'),async()=>new Response('x'.repeat(130*1024)),async()=>{throw Error('secret token')}])await assert.rejects(verifyIsolatedGitHubReview({...f.args,fetchImpl}),{message:'Isolated GitHub review authorization unconfirmed'});
 let n=0;await assert.rejects(verifyIsolatedGitHubReview({...f.args,now:()=>n++?at+60000:at}),{message:'Isolated GitHub review authorization unconfirmed'});
 let signal;await assert.rejects(verifyIsolatedGitHubReview({...f.args,timeoutMs:5,fetchImpl:async(_u,r)=>{signal=r.signal;return new Promise(()=>{});}}));assert.equal(signal.aborted,true);
});

test('outer commitment preserves exact original nested receipt insertion bytes while rejecting dirty inner JSON',async()=>{
 const f=fixture(),q={phase:'setup',planDigest:'2'.repeat(64),operationDigest:'4'.repeat(64),accountDigest:'3'.repeat(64),databaseIds:['app','control','authority'],actualProviderMetrics:true,observedAt:at,reservedRowsWritten:10,usedRowsWritten:2},pendingReceipt={status:'awaiting_synthetic_authority',productionEligible:false,planDigest:'2'.repeat(64),activationQuota:{phase:'activation',reservedRowsWritten:3,observedAt:at}};
 const {createHash}=await import('node:crypto'),digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 const document={...f.a,setupQuota:q,setupQuotaDigest:digest(q),pendingReceipt,pendingReceiptDigest:digest(pendingReceipt)};
 const staticAuthorization=canonicalReviewAuthorization(document),comment=makeIsolatedReviewComment({...f.args,staticAuthorization});
 const result=await verifyIsolatedGitHubReview({...f.args,staticAuthorization,fetchImpl:async()=>new Response(JSON.stringify([{...f.record,comment}]))});
 assert.equal(JSON.stringify(result.setupQuota),JSON.stringify(q));assert.equal(digest(result.setupQuota),result.setupQuotaDigest);
 assert.equal(JSON.stringify(result.pendingReceipt),JSON.stringify(pendingReceipt));assert.equal(digest(result.pendingReceipt),result.pendingReceiptDigest);
 const altered={...document,setupQuota:Object.fromEntries(Object.entries(q).reverse())};
 assert.notEqual(makeIsolatedReviewComment({...f.args,staticAuthorization:canonicalReviewAuthorization(altered)}),comment);
 const envelope=JSON.parse(staticAuthorization);
 for(const authorizationJson of [' '+envelope.authorizationJson,envelope.authorizationJson.replace('"reservedRowsWritten":10','"reservedRowsWritten":0,"reservedRowsWritten":10'),envelope.authorizationJson.replace('"reservedRowsWritten":10','"reservedRowsWritten":10.0')])await assert.rejects(verifyIsolatedGitHubReview({...f.args,staticAuthorization:JSON.stringify({...envelope,authorizationJson})}));
});


test('the complete envelope fits the documented GitHub environment secret ceiling',()=>{
 const f=fixture();assert.throws(()=>canonicalReviewAuthorization({...f.a,evidence:{raw:'x'.repeat(48*1024)}}),/unconfirmed/);
});

function versionFixture(){
 const f=fixture(),a={...f.a,versionReadOnly:true,workerScopedTokenVerified:true,blankWorkerVerified:true,noRoutesOrTriggersVerified:true,scope:'Individual Workers Content Read-Only',account:'1'.repeat(32),workerId:'2'.repeat(32),workerName:'ytmr-d1-readback-fixture',versionId:'00000000-1111-2222-3333-444444444444',issuedAt:at-1000,githubWorkflowRef:repo+'/.github/workflows/d1-isolated-version-readback.yml@refs/heads/main',githubEnvironmentName:'isolated-d1-version-readback',githubAction:'version-readback'};
 delete a.planDigest;delete a.namespace;delete a.generation;
 const env={...f.env,GITHUB_WORKFLOW_REF:a.githubWorkflowRef,PHASE:a.githubAction},staticAuthorization=canonicalReviewAuthorization(a),args={...f.args,env,staticAuthorization},comment=makeVersionReadbackReviewComment(args),record={...f.record,comment,environments:[{id:a.githubEnvironmentId,name:a.githubEnvironmentName}]};
 return {a,args,record};
}
test('distinct version-only profile binds exact disposable identity and one native approval, not database plan',async()=>{
 const f=versionFixture(),calls=[];const result=await verifyVersionReadbackReview({...f.args,fetchImpl:async(url,req)=>{calls.push([url,req.method]);return new Response(JSON.stringify([f.record]));}});
 assert.equal(result.workerId,f.a.workerId);assert.equal(result.versionId,f.a.versionId);assert.equal(result.githubRunId,f.args.env.GITHUB_RUN_ID);assert.equal(calls.length,1);assert(!Object.hasOwn(result,'dbIds'));
 await assert.rejects(verifyIsolatedGitHubReview(f.args));await assert.rejects(verifyVersionReadbackReview(fixture().args));
});
test('version-only profile rejects scope changes, production name, added database ids and mismatched authorization',async()=>{
 const f=versionFixture();let calls=0;
 for(const patch of [{scope:'Workers Scripts Write'},{workerName:'ytmr-relay-scheduler'},{dbIds:[]},{planDigest:'2'.repeat(64)},{issuedAt:at+1},{githubReviewExpiresAt:at+10},{noRoutesOrTriggersVerified:false}]) await assert.rejects(verifyVersionReadbackReview({...f.args,staticAuthorization:canonicalReviewAuthorization({...f.a,...patch}),fetchImpl:async()=>{calls++;return new Response('[]');}}));
 assert.equal(calls,0);
 await assert.rejects(verifyVersionReadbackReview({...f.args,staticAuthorization:canonicalReviewAuthorization({...f.a,versionId:'10000000-1111-2222-3333-444444444444'}),fetchImpl:async()=>new Response(JSON.stringify([f.record]))}));
});


test('stateless GitHub App installation token above 512 characters reaches exact GitHub review GET; safe classification only',async()=>{
 const f=fixture(),token='ghs_12_'+('eyJx'.repeat(300))+'.abc.def';
 assert.equal(nativeGitHubTokenClass(token),'extended_bound');
 const verified=await verifyIsolatedGitHubReview({...f.args,token});
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].request.headers.Authorization,'Bearer '+token);assert(!JSON.stringify(verified).includes(token));
 for(const [bad,code] of [['', 'github_token_missing'],['x','github_token_too_short'],['x'.repeat(8193),'github_token_too_long'],['x'.repeat(30)+'\r\nsecret','github_token_header_unsafe']]){
  await assert.rejects(verifyIsolatedGitHubReview({...f.args,token:bad}),e=>nativeReviewDiagnostic(e)===code&&(!bad||!e.message.includes(bad)));
 }
 assert.equal(f.calls.length,1);
});
test('native review diagnostic distinguishes exact context, HTTP, review count/comment/identity and never logs actual token or response',async()=>{
 const f=fixture(),badcases=[
  [{...f.args,env:{...f.env,GITHUB_WORKFLOW_REF:'wrong'}},'env_workflow_ref'],
  [{...f.args,env:{...f.env,PHASE:'wrong'}},'env_phase'],
  [{...f.args,staticAuthorization:' '+f.args.staticAuthorization},'static_outer_canonical'],
  [{...f.args,fetchImpl:async()=>new Response('sensitive provider text',{status:403})},'github_http_403'],
  [{...f.args,fetchImpl:async()=>new Response(JSON.stringify([]))},'review_count'],
  [{...f.args,fetchImpl:async()=>new Response(JSON.stringify([{...f.record,user:{id:7}}]))},'reviewer_identity'],
  [{...f.args,fetchImpl:async()=>new Response(JSON.stringify([{...f.record,comment:'wrong'}]))},'review_comment']
 ];
 for(const [args,code] of badcases)await assert.rejects(verifyIsolatedGitHubReview(args),e=>nativeReviewDiagnostic(e)===code&&!e.message.includes(f.args.token)&&!e.message.includes('sensitive provider text'));
});
test('separate diagnose-native-review exact action requires native review, no Cloudflare provider use',async()=>{
 const f=fixture(),a={...f.a,fixedFirstVersion:2,fixedFirstScopeVersion:1,workerName:'ytmr-v3-test-'+f.a.generation.slice(0,20)+'-worker',workerScopedTokenVerified:true,readScope:'Individual Workers Content Read-Only',noRoutesOrTriggersVerified:true,soleWriterVerified:true,diagnosticOnly:true,githubWorkflowRef:repo+'/.github/workflows/d1-fixed-first-scope-operator.yml@refs/heads/main',githubEnvironmentName:'isolated-d1-fixed-first-segments-v1',githubAction:'diagnose-native-review'};
 delete a.planDigest;
 const env={...f.env,GITHUB_WORKFLOW_REF:a.githubWorkflowRef,PHASE:a.githubAction,YTMR_SCOPE_APPROVAL_NONCE:a.githubReviewNonce},staticAuthorization=canonicalReviewAuthorization(a),args={...f.args,env,staticAuthorization,token:'ghs_'+('jwt'.repeat(250))},comment=makeFixedFirstScopeReviewComment(args),record={...f.record,comment,environments:[{id:a.githubEnvironmentId,name:a.githubEnvironmentName}]};
 let n=0;const got=await verifyFixedFirstScopeReview({...args,fetchImpl:async(url,init)=>{assert.equal(url,'https://api.github.com/repos/'+repo+'/actions/runs/'+f.env.GITHUB_RUN_ID+'/approvals');assert.equal(init.method,'GET');n++;return Response.json([record]);}});
 assert.equal(got.githubAction,'diagnose-native-review');assert.equal(n,1);
 await assert.rejects(verifyFixedFirstScopeReview({...args,env:{...env,PHASE:'diagnose-blank'}}),e=>nativeReviewDiagnostic(e)==='env_phase');
 for(const nonce of [undefined,'','1'.repeat(63),'A'.repeat(64),'2'.repeat(64),'../GITHUB_TOKEN'])await assert.rejects(verifyFixedFirstScopeReview({...args,env:{...env,YTMR_SCOPE_APPROVAL_NONCE:nonce},fetchImpl:async()=>{throw Error('must not contact GitHub');}}),e=>nativeReviewDiagnostic(e)==='env_approval_nonce');
});
