// Local packaging only. Exact reviewed entry paths; no deploy command,
// credential, network or resource discovery.
import {buildD1V3FixtureBundle} from './d1-v3-fixture-bundle.mjs';
export async function buildSingleD1QualificationArtifacts(){
 const app=await buildD1V3FixtureBundle({localTestEntry:"export {default} from './relay-scheduler-worker/single-d1-qualification-worker.mjs';"});
 const authority=await buildD1V3FixtureBundle({localTestEntry:"export {default,SingleD1QualificationAuthority} from './relay-scheduler-worker/single-d1-qualification-authority-worker.mjs';"});
 return Object.freeze({app,authority,productionEligible:false});
}

// Hosted v1 private-counter adapter only. Preserve byte-identical narrow
// fixture entrypoints and local artifact builder above for prior evidence.
export async function buildSingleD1HostedArtifacts(){
 const app=await buildD1V3FixtureBundle({localTestEntry:"export {default} from './relay-scheduler-worker/single-d1-hosted-app-worker.mjs';"});
 const authority=await buildD1V3FixtureBundle({localTestEntry:"export {default,SingleD1QualificationAuthority} from './relay-scheduler-worker/single-d1-hosted-authority-worker.mjs';"});
 return Object.freeze({app,authority,productionEligible:false});
}
