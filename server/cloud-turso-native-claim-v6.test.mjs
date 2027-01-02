import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {parseNativeClaimV6,claimPath,validateFirstParentClaimSnapshots,nativeClaimV6Enabled,verifyNativeClaimAuthorizationV6} from './cloud-turso-native-claim-v6.mjs';
const s='1'.repeat(40),m='2'.repeat(40),root='3'.repeat(40),blob='4'.repeat(40);
const claim={version:1,kind:'ytmr-turso-read-only-one-shot-claim-v6',sourceSha:s,staticPlanDigest:'a'.repeat(64),resourcePairDigest:'b'.repeat(64),preTokenEvidenceDigest:'c'.repeat(64),dispatcherRunId:1,targetRunId:2,targetAttempt:1,environmentId:32967450417,reviewerId:182154130};
test('canonical hash-only claim and exact unique first-parent addition, prior add/delete or incomplete history denied',()=>{
 const c=parseNativeClaimV6(JSON.stringify(claim));assert.equal(c.path,claimPath(claim.resourcePairDigest));
 for(const patch of [{targetAttempt:2},{targetRunId:1},{environmentId:3},{reviewerId:4},{rawToken:'nope'},{accountUuid:'not public'}])assert.throws(()=>parseNativeClaimV6(JSON.stringify({...claim,...patch})));
 const input={history:[[m,s],[s,root],[root]],snapshots:[blob,null,null],sourceSha:s,mainSha:m,claimBlob:blob};
 assert.equal(validateFirstParentClaimSnapshots(input),true);
 for(const patch of [{snapshots:[blob,null,blob]},{snapshots:[blob,blob,null]},{history:[[m,s],[s,root]],snapshots:[blob,null]},{history:[[m,s],[root]],snapshots:[blob,null]}])assert.throws(()=>validateFirstParentClaimSnapshots({...input,...patch}));
});
test('reviewed v6 source eligible, forged caller pins cannot reach native or provider requests',async()=>{
 assert.equal(nativeClaimV6Enabled,true);let called=0;
 await assert.rejects(verifyNativeClaimAuthorizationV6({env:{YTMR_TURSO_V6_ARMED_TARGET_RUN_ID:'2'},fetchImpl:()=>{called++;throw Error('unexpected');}}));
 assert.equal(called,0);
});

// Exercise the real entrypoints using actual process.env/global fetch/cwd
// identities in an isolated child; never import CI runtime secrets or use
// a synthetic native-provenance brand to simulate production eligibility.
test('eligible v6 source is inert without exact independent runtime arm and native proof',()=>{
 const claimUrl=new URL('./cloud-turso-native-claim-v6.mjs',import.meta.url).href;
 const readerUrl=new URL('./cloud-turso-scoped-reader-v6.mjs',import.meta.url).href;
 const code=`
  import assert from 'node:assert/strict';
  import {nativeClaimV6Enabled,dispatchNativeTursoV6,verifyNativeClaimAuthorizationV6} from ${JSON.stringify(claimUrl)};
  import {runProtectedTursoReaderV6} from ${JSON.stringify(readerUrl)};
  let called=0;globalThis.fetch=()=>{called++;throw Error('unexpected native/provider request');};
  assert.equal(nativeClaimV6Enabled,true);
  const base={cwd:process.cwd(),env:process.env,fetchImpl:globalThis.fetch};
  // Actual process.env and expected public GitHub context, but no independent
  // run/plan/pair arm variables. Dispatch must stop before Git or network.
  await assert.rejects(dispatchNativeTursoV6(base),e=>e.message==='Turso native claim v6 unconfirmed'&&e.dispatchStage==='runtime_arm');
  const digests={finalEvidenceDigest:'d'.repeat(64),protectionEvidenceDigest:'e'.repeat(64)};
  await assert.rejects(verifyNativeClaimAuthorizationV6({...base,...digests}));
  // Even a matching dummy final evidence digest does not rescue a wrong
  // environment ID. Missing claim/source/native review still cannot permit.
  process.env.YTMR_TURSO_V6_FINAL_EVIDENCE_DIGEST=digests.finalEvidenceDigest;
  process.env.YTMR_TURSO_V6_ENVIRONMENT_ID='3';
  await assert.rejects(verifyNativeClaimAuthorizationV6({...base,...digests}));
  const r=await runProtectedTursoReaderV6({...base,runnerTemp:process.env.RUNNER_TEMP});
  assert.equal(r.status,'blocked');assert.equal(r.requests,0);
  assert.equal(called,0);
 `;
 const env={GITHUB_REPOSITORY:'almogmaman12/Ytm-r',GITHUB_WORKFLOW_REF:'almogmaman12/Ytm-r/.github/workflows/turso-scoped-reader-v6-dispatch.yml@refs/heads/main',
  GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'2',GITHUB_ACTOR:'almogmaman12',GITHUB_TRIGGERING_ACTOR:'almogmaman12',
  GITHUB_SHA:s,EXPECTED_SOURCE_SHA:s,EXPECTED_PLAN_DIGEST:claim.staticPlanDigest,EXPECTED_RESOURCE_PAIR_DIGEST:claim.resourcePairDigest,
  YTMR_TURSO_V6_ENVIRONMENT_ID:'32967450417',YTMR_TURSO_V6_REVIEWER_ID:'182154130'};
 const child=spawnSync(process.execPath,['--input-type=module','-e',code],{env,encoding:'utf8',timeout:15000});
 assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);
});
