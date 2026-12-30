import test from 'node:test';import assert from 'node:assert/strict';
import {isolatedPreflight} from './d1-isolated-preflight.mjs';
const a={githubRunId:'123',githubSha:'abcd',githubAction:'inspect-blank',githubWorkflowRef:'example/path@refs/heads/main',namespace:'1'.repeat(64),generation:'2'.repeat(64),planDigest:'3'.repeat(64)};
const base={GITHUB_RUN_ID:'123',GITHUB_SHA:'abcd',PHASE:'inspect-blank',GITHUB_WORKFLOW_REF:'example/path@refs/heads/main',GITHUB_RUN_ATTEMPT:'1',YTMR_ISOLATED_APPROVAL:JSON.stringify(a)};
test('categoric preflight is strict and never lets unverified inputs reach regeneration or persistence',async()=>{
 let regen=0,writes=0;
 const args={env:base,regenerate:async()=>{regen++;return {planDigest:a.planDigest};},persist:async()=>{writes++;}};
 for(const [patch,reason] of [[{YTMR_ISOLATED_APPROVAL:''},'approval_missing'],[{YTMR_ISOLATED_APPROVAL:'not-json-secret'},'approval_json_invalid'],[{YTMR_ISOLATED_APPROVAL:'null'},'approval_shape_invalid'],[{GITHUB_RUN_ID:'321'},'run_id_pin_mismatch'],[{GITHUB_SHA:'wrong'},'sha_pin_mismatch'],[{PHASE:'wrong'},'phase_pin_mismatch'],[{GITHUB_WORKFLOW_REF:'wrong'},'workflow_ref_pin_mismatch'],[{GITHUB_RUN_ATTEMPT:'2'},'run_attempt_pin_mismatch'],[{YTMR_ISOLATED_APPROVAL:JSON.stringify({...a,namespace:undefined})},'plan_fields_invalid']])assert.equal(await isolatedPreflight({...args,env:{...base,...patch}}),reason);
 assert.equal(await isolatedPreflight({...args,env:{...base,GITHUB_RUN_ID:undefined,YTMR_ISOLATED_APPROVAL:JSON.stringify({...a,githubRunId:undefined})}}),'run_id_pin_mismatch');
 assert.equal(regen,0);assert.equal(writes,0);
 assert.equal(await isolatedPreflight({...args,regenerate:async()=>{throw Error('secret');}}),'plan_regeneration_failed');
 assert.equal(await isolatedPreflight({...args,regenerate:async()=>({planDigest:'wrong-secret'})}),'plan_digest_mismatch');
 assert.equal(await isolatedPreflight({...args,persist:async()=>{throw Error('secret');}}),'private_file_write_failed');
 assert.equal(await isolatedPreflight(args),'ok');assert.equal(writes,1);
});
