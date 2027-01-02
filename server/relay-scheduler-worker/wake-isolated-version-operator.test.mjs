import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalWakeReviewPlan,makeWakeVersionReviewComment,verifyWakeIsolatedVersion} from './wake-isolated-version-operator.mjs';
const tick=1800000000000,hash=s=>createHash('sha256').update(s).digest('hex');
const repo='almogmaman12/Ytm-r',wf=repo+'/.github/workflows/wake-isolated-version-readback.yml@refs/heads/main';
const env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:wf,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'e'.repeat(40),GITHUB_RUN_ID:'123'};
const id=n=>String(n).repeat(32),key=n=>'04'+String(n).repeat(128);
const a={format:'ytmr-wake-version-readback-v1',isolatedOnly:true,freeOnly:true,syntheticOnly:true,scopedTokenVerified:true,noZoneRoutesVerified:true,noBuildsVerified:true,headroomVerified:true,environmentRulesVerified:true,adminBypassDisabledVerified:true,reviewNonce:'f'.repeat(64),scope:'Individual Workers Content Read-Only',account:id(1),workerId:id(2),namespaceId:id(3),workerName:'ytmr-wake-qualification-disposable',accountSubdomain:'fictional',versionId:'12345678-aaaa-bbbb-cccc-123456789012',deploymentId:'12345678-aaaa-bbbb-cccc-123456789013',mainModule:'worker.mjs',modules:[{name:'worker.mjs',sha256:hash('fixture-only')}],vars:{WAKE_QUALIFICATION_ENABLED:'isolated-p256-v1',WAKE_QUALIFICATION_ID:id(4),WAKE_QUALIFICATION_EXPIRES_AT:String(tick+600000),WAKE_QUALIFICATION_ORIGIN:'https://ytmr-wake-qualification-disposable.fictional.workers.dev',SCOPE:id(5),INSTANCE:id(6),OWNER_SCOPE:id(7),ROLE:'native',OWNER:key(1),ISSUER:key(2),BROKER:key(3),CREDENTIAL:'abc',PASSKEY:'abc',OWNER_ORIGIN:'https://fictional.invalid'},issuedAt:tick-10,expiresAt:tick+600000,sha:env.GITHUB_SHA,environmentId:111,reviewerId:222};
const staticPlan=canonicalWakeReviewPlan(a),comment=makeWakeVersionReviewComment({staticPlan,env,now:()=>tick});
const review=[{state:'approved',user:{id:a.reviewerId},environments:[{id:a.environmentId,name:'isolated-wake-version-readback'}],comment}];
const worker={id:a.workerId,name:a.workerName,subdomain:{url:a.vars.WAKE_QUALIFICATION_ORIGIN,enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}};
const deployment={deployments:[{id:a.deploymentId,versions:[{percentage:100,version_id:a.versionId}]}]};
const version={id:a.versionId,main_module:a.mainModule,compatibility_date:'2026-12-25',compatibility_flags:[],migration_tag:'v1',modules:[{name:a.mainModule,content_type:'application/javascript+module',content_base64:Buffer.from('fixture-only').toString('base64')}],bindings:[...Object.entries(a.vars).map(([name,text])=>({name,type:'plain_text',text})),...['WAKE_QUALIFICATION_TOKEN','WAKE_QUALIFICATION_ISSUER_PRIVATE','WAKE_QUALIFICATION_BROKER_PRIVATE'].map(name=>({name,type:'secret_text'})),{name:'WAKE_QUALIFICATION',type:'durable_object_namespace',class_name:'WakeQualification',namespace_id:a.namespaceId}]};
function harness(change=()=>{},extras={}){
 const calls=[];let i=0;
 const fetchImpl=async(url,options)=>{calls.push({url,options});assert.equal(options.method,'GET');assert.equal(options.redirect,'error');const n=i++;
 const data=n===0?review:url.endsWith('/schedules')?{schedules:[]}:url.includes('/deployments?')?deployment:url.includes('/versions/')?version:worker;
 const clone=structuredClone(data);change(clone,n,url);
 const envelope=n===0?clone:{success:true,result:clone};extras.responseEnvelope?.(envelope,n,url);
 const response=Response.json(envelope);if(extras.responseUrl)Object.defineProperty(response,'url',{value:extras.responseUrl(n,url)});return response;};
 const run=()=>verifyWakeIsolatedVersion({staticPlan,env,githubToken:'g'.repeat(24),cloudToken:'c'.repeat(24),fetchImpl,now:()=>tick,...extras});
 return {calls,run};
}
test('exact native review first, only seven scoped provider GETs and verified readback',async()=>{
 const {calls,run}=harness();const r=await run();assert.equal(r.status,'ok');assert.equal(r.hostedWakeVerified,false);assert.equal(r.productionEligible,false);assert.equal(calls.length,8);
 assert(calls[0].url.startsWith('https://api.github.com/'));assert(calls.slice(1).every(x=>x.url.startsWith('https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/')&&x.options.headers.Authorization==='Bearer '+'c'.repeat(24)));
});
test('missing, forged, wrong attempt, expired and changed review authorizes no provider read',async()=>{
 for(const extras of [{staticPlan:'{}'},{env:{...env,GITHUB_RUN_ATTEMPT:'2'}},{now:()=>a.expiresAt},{staticPlan:canonicalWakeReviewPlan({...a,versionId:a.deploymentId})}]){
  const h=harness(()=>{},extras);assert.notEqual((await h.run()).status,'ok');assert(h.calls.every(c=>c.url.startsWith('https://api.github.com/')));
 }
 for(const mutate of [r=>r[0].comment='bad',r=>r.push(r[0]),r=>r[0].bypassed=true,r=>r[0].user.id++]){const h=harness((r,n)=>{if(n===0)mutate(r);});assert.equal((await h.run()).status,'review_record_unconfirmed');assert.equal(h.calls.length,1);}
});
test('wrong namespace, secret data, foreign binding, artifact, Cron, version drift and external references fail closed',async()=>{
 for(const mutate of [
  (r,n)=>{if(n===1)r.references.durable_objects.push({worker_id:id(9)});},
  (r,n)=>{if(n===3)r.bindings.at(-1).namespace_id=id(9);},
  (r,n)=>{if(n===3)delete r.bindings.at(-1).namespace_id;},
  (r,n)=>{if(n===3)r.bindings.push({name:'unexpected',type:'d1'});},
  (r,n)=>{if(n===3)r.bindings.find(x=>x.type==='secret_text').text='secret';},
  (r,n)=>{if(n===3)r.modules[0].content_base64=Buffer.from('different').toString('base64');},
  (r,n)=>{if(n===4)r.schedules.push({cron:'* * * * *'});},
  (r,n)=>{if(n===6)r.deployments[0].versions[0].version_id=a.deploymentId;},
  (r,n)=>{if(n===7)delete r.schedules;},
 ]){const h=harness(mutate);assert.notEqual((await h.run()).status,'ok');}
});
test('functional profile requires independent native approval in dedicated environment and sole writer',async()=>{
 const fenv={...env,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/wake-isolated-functional.yml@refs/heads/main'},functional=canonicalWakeReviewPlan({...a,soleWriterVerified:true});
 const fcomment=makeWakeVersionReviewComment({staticPlan:functional,env:fenv,now:()=>tick});
 const positive=harness((r,n)=>{if(n===0){r[0].comment=fcomment;r[0].environments[0].name='isolated-wake-functional';}},{staticPlan:functional,env:fenv});
 assert.equal((await positive.run()).status,'ok');
 for(const h of [harness(()=>{},{staticPlan:functional,env:fenv}),harness(()=>{},{staticPlan,env:fenv}),harness(()=>{},{staticPlan:functional})]){
  assert.match((await h.run()).status,/^review_(?:plan|record)_unconfirmed$/);assert(h.calls.every(c=>c.url.startsWith('https://api.github.com/')));
 }
});

test('bounded opaque GitHub installation token accepted; provider length and header controls unchanged',async()=>{
 const ok=harness(()=>{},{githubToken:'g'.repeat(8192)});assert.equal((await ok.run()).status,'ok');assert.equal(ok.calls[0].options.headers.Authorization.length,8199);
 for(const [extras,status] of [[{githubToken:'g'.repeat(8193)},'review_github_token_unconfirmed'],[{githubToken:'g'.repeat(600)+'\r\n'},'review_github_token_unconfirmed'],[{cloudToken:'c'.repeat(513)},'review_provider_token_unconfirmed']]){
  const h=harness(()=>{},extras);assert.equal((await h.run()).status,status);assert.equal(h.calls.length,0);
 }
});

test('documented version metadata omitted empty flags and exact binding mirror accepted; contradictions denied',async()=>{
 const mirror=v=>Object.fromEntries(v.bindings.map(({name,...binding})=>[name,binding]));
 const valid=harness((r,n)=>{if(n===3){delete r.compatibility_flags;r.env=mirror(r);}});
 assert.equal((await valid.run()).status,'ok');assert.equal(valid.calls.length,8);assert(valid.calls.every(c=>c.options.cache==='no-store'));
 for(const mutate of [
  r=>{r.compatibility_flags=null;},r=>{r.compatibility_flags=['nodejs_compat'];},
  r=>{r.env=null;},r=>{r.env=mirror(r);r.env.EXTRA={type:'plain_text',text:'unknown'};},
  r=>{r.env=mirror(r);r.env.SCOPE.text='changed';},r=>{r.env=mirror(r);r.env.WAKE_QUALIFICATION_TOKEN.value='should-not-be-exposed';},
  r=>{r.env=mirror(r);delete r.env.WAKE_QUALIFICATION;},r=>{r.assets=false;},r=>{r.containers=false;},r=>{r.usage_model=null;},
  r=>{r.env=mirror(r);delete r.bindings;},
 ]){const bad=harness((r,n)=>{if(n===3)mutate(r);});assert.equal((await bad.run()).status,'version_unconfirmed');assert.equal(bad.calls.length,4);}
});
test('documented version transport rejects contradictory success errors and incorrect response URL',async()=>{
 for(const errors of [null,{},[{code:10021}]]){
  const q=harness(()=>{},{responseEnvelope:(r,n)=>{if(n===3)r.errors=errors;}});
  assert.equal((await q.run()).status,'version_unconfirmed');assert.equal(q.calls.length,4);
 }
 const q=harness(()=>{},{responseUrl:(n,url)=>n===3?url+'/different':url});
 assert.equal((await q.run()).status,'version_unconfirmed');assert.equal(q.calls.length,4);
 const ok=harness(()=>{},{responseEnvelope:(r,n)=>{if(n>0)r.errors=[];},responseUrl:(n,url)=>url});
 assert.equal((await ok.run()).status,'ok');assert.equal(ok.calls.length,8);
});
