// Exact isolated artifact generator. This does not deploy; the old operator
// must never accept this new plan kind. A separate fresh reviewed workflow
// may upload this exact digest only to a verified disposable Worker.
import {buildD1V3FixtureBundle} from './d1-v3-fixture-bundle.mjs';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';
import {createFirstHostedPlan,firstHostedGroupSetup} from '../cloud-d1-fixed-hosted-first-worker.mjs';
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function prepareFirstHostedGroupArtifact({namespace,generation,startAt,endAt,reviewDigest}={}){
 const base=await prepareD1HostedRehearsal({namespace,generation});
 const plan=createFirstHostedPlan({namespace,generation,claim:base.claim,startAt,endAt,reviewDigest});
 const bundle=await buildD1V3FixtureBundle({localTestEntry:"import {createFirstHostedGroupWorker} from './cloud-d1-fixed-hosted-first-worker.mjs'; export default createFirstHostedGroupWorker("+JSON.stringify(plan)+");"});
 const setup={...base.setup,control:firstHostedGroupSetup(plan)};
 const descriptor={kind:'isolated-d1-fixed-first-artifact-v2',productionEligible:false,plan:plan.planDigest,bundleDigest:bundle.digest,setupDigest:hash(setup),activationDigest:hash(base.activation),basePlanDigest:base.planDigest,worker:base.descriptor.worker,names:base.descriptor.names};
 return Object.freeze({descriptor,artifactDigest:hash(descriptor),plan,script:bundle.script,setup,activation:base.activation});
}
