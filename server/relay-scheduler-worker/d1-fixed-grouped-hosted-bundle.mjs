// Offline-only full closed grouped artifact builder. No provider API,
// deployment, secret, or live execution authorization.
import {createHash} from 'node:crypto';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';
import {buildD1V3FixtureBundle} from './d1-v3-fixture-bundle.mjs';
import {createFixedGroupedHostedPlan} from '../cloud-d1-fixed-grouped-hosted-plan.mjs';
import {fullGroupedControlSetup} from '../cloud-d1-fixed-grouped-hosted-worker.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function prepareFullGroupedHostedArtifact({namespace,generation,reviewDigest,sourceProofDigest,startAt,endAt}={}){
 const base=await prepareD1HostedRehearsal({namespace,generation,oneLineDDL:true}),claim=base.claim;
 const plan=createFixedGroupedHostedPlan({namespace,generation,claimDigest:digest(claim),reviewDigest,sourceProofDigest,startAt,endAt});
 const bundle=await buildD1V3FixtureBundle({localTestEntry:"import {createFullGroupedHostedWorker} from './cloud-d1-fixed-grouped-hosted-worker.mjs'; export default createFullGroupedHostedWorker("+JSON.stringify(plan)+","+JSON.stringify(claim)+");"});
 const setup={...base.setup,control:fullGroupedControlSetup(plan,claim)};
 const descriptor={kind:'isolated-d1-fixed-full-grouped-artifact-v1',schemaProfile:'d1-grouped-one-line-exact-v1',nativeMeterProfile:'d1-native-meta-retry-v2',productionEligible:false,plan:plan.planDigest,sourceProofDigest,
  bundleDigest:bundle.digest,setupDigest:digest(setup),activationDigest:digest(base.activation),basePlanDigest:base.planDigest,worker:base.descriptor.worker,names:base.descriptor.names};
 return Object.freeze({descriptor,artifactDigest:digest(descriptor),plan,claim,script:bundle.script,setup,activation:base.activation,executionAuthorized:false});
}
