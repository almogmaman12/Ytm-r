import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyIsolatedWorkerVersion} from './d1-isolated-version-proof.mjs';
const clock=1700000000000;
const authorization=Object.freeze({
 authorized:true,isolatedOnly:true,freeOnly:true,blankWorkerVerified:true,
 workerScopedTokenVerified:true,scope:'Individual Workers Content Read-Only',
 account:'1'.repeat(32),workerId:'2'.repeat(32),workerName:'ytmr-d1-readback-fixture',
 versionId:'00000000-1111-2222-3333-444444444444',issuedAt:clock-1000,expiresAt:clock+1000,
});
const token='synthetic-test-token-never-real';
const payload={success:true,result:{id:authorization.versionId,bindings:[]}};
const response=(body=payload)=>new Response(JSON.stringify(body));
const args=(fetchImpl,extra={})=>({authorization,token,fetchImpl,now:()=>clock,...extra});
test('version proof makes exactly one fixed-origin metadata GET, no app DB input or modules',async()=>{
 let calls=0;
 const out=await verifyIsolatedWorkerVersion(args(async(url,init)=>{
  ++calls;
  assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+authorization.account+'/workers/workers/'+authorization.workerId+'/versions/'+authorization.versionId);
  assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.body,undefined);
  assert.equal(init.headers.Authorization,'Bearer '+token);assert.equal(init.headers.Accept,'application/json');
  assert.ok(init.signal instanceof AbortSignal);
  return response();
 }));
 assert.equal(calls,1);
 assert.deepEqual(out,{status:'ok',productionEligible:false,verifiedVersionRead:true,verifiedD1:false,verifiedDeployment:false});
 assert.ok(Object.isFrozen(out));
});
test('denied, malformed, unrelated, broad-scope and stale authorizations make no requests',async()=>{
 let calls=0;const fetchImpl=async()=>{++calls;return response();};
 for(const patch of [{authorized:false},{isolatedOnly:false},{freeOnly:false},{workerScopedTokenVerified:false},{blankWorkerVerified:false},
  {scope:'Individual Workers Metadata Read-Only'},{scope:'Workers Scripts Write'},
  {account:'//evil.test'},{workerId:'../scripts'},{workerName:'ytmr-relay-scheduler'},
  {versionId:'?include=modules'},{issuedAt:clock+1},{expiresAt:clock},{expiresAt:clock+31*60000}]){
  assert.equal((await verifyIsolatedWorkerVersion(args(fetchImpl,{authorization:{...authorization,...patch}}))).status,'authorization_invalid');
 }
 assert.equal((await verifyIsolatedWorkerVersion(args(fetchImpl,{token:'token\r\nInjected-Header: true'}))).status,'authorization_invalid');
 assert.equal(calls,0);
});
test('wrong version, missing bindings, nonempty bindings and unsuccessful envelope fail closed',async()=>{
 for(const body of [{success:true,result:{id:'other',bindings:[]}},{success:true,result:{id:authorization.versionId}},
  {success:true,result:{id:authorization.versionId,bindings:[{type:'d1'}]}},{success:false,result:payload.result}]){
  const out=await verifyIsolatedWorkerVersion(args(async()=>response(body)));
  assert.equal(out.status,'version_unconfirmed');assert.equal(out.verifiedVersionRead,false);
 }
});
test('HTTP errors, redirects and thrown transport errors never retry or expose response text',async()=>{
 for(const [status,make] of [['http_401',()=>new Response(token,{status:401})],['http_403',()=>new Response(token,{status:403})],
  ['http_404',()=>new Response(token,{status:404})],['http_429',()=>new Response(token,{status:429})],
  ['http_unconfirmed',()=>new Response(token,{status:500})],['redirect_rejected',()=>({ok:true,redirected:true})],
  ['transport_unconfirmed',()=>{throw Error(token);}] ]){
  let calls=0;const out=await verifyIsolatedWorkerVersion(args(async()=>{++calls;return make();}));
  assert.equal(calls,1);assert.equal(out.status,status);assert.ok(!JSON.stringify(out).includes(token));
 }
});
test('bounded stream, invalid JSON, invalid UTF-8 and missing body fail without leaking content',async()=>{
 for(const make of [()=>new Response('x'.repeat(256*1024+1)),()=>new Response('not JSON '+token),()=>new Response(new Uint8Array([255])),
  ()=>({ok:true,redirected:false})]){
  const out=await verifyIsolatedWorkerVersion(args(async()=>make()));
  assert.equal(out.status,'body_unconfirmed');assert.ok(!JSON.stringify(out).includes(token));
 }
});
test('authorization expiry before or after request and clock rollback reject proof',async()=>{
 for(const [times,expectedCalls] of [[[clock,clock+1000],0],[[clock,clock,clock+1000],1],[[clock,clock,clock-1],1]]){
  let calls=0,i=0;const out=await verifyIsolatedWorkerVersion(args(async()=>{++calls;return response();},{now:()=>times[i++]}));
  assert.equal(out.status,'authorization_expired');assert.equal(calls,expectedCalls);
 }
});

test('nonresponding transport and body are bounded without retry',async()=>{
 for(const body of [false,true]){let calls=0,signal;
 const out=await verifyIsolatedWorkerVersion(args(async(_url,init)=>{calls++;signal=init.signal;if(!body)return new Promise(()=>{});return new Response(new ReadableStream({pull(){return new Promise(()=>{});}}));},{timeoutMs:5}));
 assert.equal(out.status,'transport_unconfirmed');assert.equal(calls,1);assert.equal(signal.aborted,true);}
});

test('manual workflow uses a separate environment, exact approval and isolated secret steps',async()=>{
 const {readFile}=await import('node:fs/promises');const source=await readFile(new URL('../../.github/workflows/d1-isolated-version-readback.yml',import.meta.url),'utf8').catch(()=>readFile(new URL('../../../.github/workflows/d1-isolated-version-readback.yml',import.meta.url),'utf8'));
 assert.match(source,/on:\s+workflow_dispatch:/);assert.doesNotMatch(source,/^\s+(push|schedule|pull_request):/m);assert.match(source,/environment: isolated-d1-version-readback/);assert.match(source,/github.run_attempt == '1'/);assert.match(source,/persist-credentials: false/);
 const [pre,post]=source.split('      - name: Read only the approved blank Worker version');assert(pre.includes('verifyVersionReadbackReview'));assert(!pre.includes('YTMR_VERSION_READ_TOKEN'));assert(!post.includes('YTMR_VERSION_APPROVAL'));assert(post.includes("a.githubRunId!==process.env.GITHUB_RUN_ID"));assert(post.includes('verifyIsolatedWorkerVersion'));assert(!source.includes('YTMR_ISOLATED_D1_HMAC'));assert(!source.includes('wrangler deploy'));
});
