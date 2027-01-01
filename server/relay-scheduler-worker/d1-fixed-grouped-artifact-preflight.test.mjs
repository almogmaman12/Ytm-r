import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {prepareFullGroupedHostedArtifact} from './d1-fixed-grouped-hosted-bundle.mjs';
import {validateSyntheticInputs,makeGroupedSyntheticOutput} from './d1-fixed-grouped-artifact-preflight.mjs';
const h=x=>x.repeat(64),sha=x=>createHash('sha256').update(x).digest('hex'),repo='almogmaman12/Ytm-r',now=1700000000000;
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/d1-fixed-grouped-artifact-preflight.yml@refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'123',EXPECTED_SHA:'a'.repeat(40),GITHUB_SHA:'a'.repeat(40),SYNTHETIC_NAMESPACE:h('b'),SYNTHETIC_GENERATION:h('c'),SYNTHETIC_REVIEW_DIGEST:h('d'),SYNTHETIC_START_AT:String(now),SYNTHETIC_END_AT:String(now+1800000)};
test('full grouped preflight is provider-free main-only and emits exact 31/68 scoped artifact',async()=>{
 const pin=validateSyntheticInputs(env);
 for(const change of [{GITHUB_REF:'refs/heads/other'},{GITHUB_RUN_ATTEMPT:'2'},{EXPECTED_SHA:'b'.repeat(40)},{YTMR_GROUPED_HMAC:'forbidden'}, {CLOUDFLARE_API_TOKEN:'forbidden'}]){
  assert.throws(()=>validateSyntheticInputs({...env,...change}));
 }
 const sourceProof={sourceSha:pin.sourceSha,sourceProofDigest:h('e')};
 const artifact=await prepareFullGroupedHostedArtifact({...pin,sourceProofDigest:sourceProof.sourceProofDigest});
 const o=makeGroupedSyntheticOutput(artifact,pin,sourceProof);
 assert.equal(o.manifest.plan.requestReservation,31);assert.equal(o.manifest.plan.namedOperations,68);assert.equal(o.manifest.plan.segments.length,5);assert.equal(o.manifest.authorizationGranted,false);assert.equal(o.manifest.providerAccess,false);
 assert.equal(sha(o.files['worker.mjs']),o.manifest.descriptor.bundleDigest);
 for(const role of ['app','control','authority'])assert.equal(o.manifest.setupChunkManifest[role].map(x=>o.files['role-chunks/'+x.file]).join(''),o.files[role+'.sql']);
 assert.equal(sha(o.files[o.manifest.activationFile]),o.manifest.activationFileDigest);
 assert.throws(()=>makeGroupedSyntheticOutput({...artifact,script:artifact.script+'\n'},pin,sourceProof));
 const y=await readFile(new URL('../../.github/workflows/d1-fixed-grouped-hosted-operator.yml',import.meta.url),'utf8').catch(()=>null);
 // Workflow lives one level outside server; verify exact static phase inventory.
 const w=y??await readFile(new URL('../../../.github/workflows/d1-fixed-grouped-hosted-operator.yml',import.meta.url),'utf8');
 const matches=[...w.matchAll(/name: Grouped exact phase (\d+)\n\s+if: success\(\) && inputs.phase == 'segment-(\d)'/g)];
 assert.equal(matches.length,31);
 for(const [n,s] of matches.map(m=>[Number(m[1]),Number(m[2])]))assert(artifact.plan.segments[s].ordinals.includes(n));
});
