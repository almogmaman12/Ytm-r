import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseNativeClaimV6,claimPath,validateFirstParentClaimSnapshots,nativeClaimV6Enabled,verifyNativeClaimAuthorizationV6} from './cloud-turso-native-claim-v6.mjs';
const s='1'.repeat(40),m='2'.repeat(40),root='3'.repeat(40),blob='4'.repeat(40);
const claim={version:1,kind:'ytmr-turso-read-only-one-shot-claim-v6',sourceSha:s,staticPlanDigest:'a'.repeat(64),resourcePairDigest:'b'.repeat(64),preTokenEvidenceDigest:'c'.repeat(64),dispatcherRunId:1,targetRunId:2,targetAttempt:1,environmentId:3,reviewerId:4};
test('canonical hash-only claim and exact unique first-parent addition, prior add/delete or incomplete history denied',()=>{
 const c=parseNativeClaimV6(JSON.stringify(claim));assert.equal(c.path,claimPath(claim.resourcePairDigest));
 for(const patch of [{targetAttempt:2},{targetRunId:1},{rawToken:'nope'},{accountUuid:'not public'}])assert.throws(()=>parseNativeClaimV6(JSON.stringify({...claim,...patch})));
 const input={history:[[m,s],[s,root],[root]],snapshots:[blob,null,null],sourceSha:s,mainSha:m,claimBlob:blob};
 assert.equal(validateFirstParentClaimSnapshots(input),true);
 for(const patch of [{snapshots:[blob,null,blob]},{snapshots:[blob,blob,null]},{history:[[m,s],[s,root]],snapshots:[blob,null]},{history:[[m,s],[root]],snapshots:[blob,null]}])assert.throws(()=>validateFirstParentClaimSnapshots({...input,...patch}));
});
test('default v6 disarmed, cannot reach native or provider requests by env pins',async()=>{
 assert.equal(nativeClaimV6Enabled,false);let called=0;
 await assert.rejects(verifyNativeClaimAuthorizationV6({env:{YTMR_TURSO_V6_ARMED_TARGET_RUN_ID:'2'},fetchImpl:()=>{called++;throw Error('unexpected');}}));
 assert.equal(called,0);
});
