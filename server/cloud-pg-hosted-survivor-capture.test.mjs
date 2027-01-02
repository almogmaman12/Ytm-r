import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createHostedPgSurvivorCapture} from './cloud-pg-hosted-survivor-capture.mjs';
import {singleSurvivorAcceptanceManifest as manifest,singleSurvivorManifestDigest,singleSurvivorRecordDigest} from './cloud-single-survivor-certification.mjs';
const h=x=>crypto.createHash('sha256').update(x).digest('hex');
const now=1800000000000,role='ytmr_cert_0123456789abcdef',schema='ytmr_cert_abcdef0123456789';
function options(provider){
 let n=0;const d=()=>h('synthetic-only'+(++n)),meters=a=>[...a].sort().map(meter=>({meter,maxConsumption:100}));
 const plan={version:1,kind:'fixed_four_hosted_single_survivor_plan',manifestDigest:singleSurvivorManifestDigest,mainCommit:'a'.repeat(40),
  sourceTreeDigest:d(),workflowDigest:d(),entrypointDigest:d(),authorizationDigest:d(),excludedResourceDigests:[d(),d()].sort(),windowStart:now-1000,windowEnd:now+45000,
  scenarios:manifest.scenarios.map(s=>({provider:s.provider,resources:Object.fromEntries(['appDatabase','appDeployment','nativeBinding','appPrincipal','doNamespace','doObject','doDeployment','doPrincipal'].map(k=>[k,d()])),
   custodyScopeDigest:d(),custodyKind:'independent_encrypted_custody',transferFault:{oldProvider:s.deniedProviders[0],oldDatabase:d(),oldDeployment:d(),oldPrincipal:d(),authorizationDigest:d(),
   quota:meters(manifest.scenarios.find(x=>x.provider===s.deniedProviders[0]).minimumQuotaMeters)},appQuota:meters(s.minimumQuotaMeters),authorityQuota:meters(manifest.authorityMeters)}))};
 const pins={expectedPlanDigest:singleSurvivorRecordDigest(plan),currentMainCommit:plan.mainCommit,currentSourceTreeDigest:plan.sourceTreeDigest,currentWorkflowDigest:plan.workflowDigest,currentEntrypointDigest:plan.entrypointDigest};
 const host=provider==='Neon'?'ep-disposable.region.neon.tech':'db.abcdefghijklmnopqrst.supabase.co';
 const pair=crypto.generateKeyPairSync('ed25519'),other=crypto.generateKeyPairSync('ed25519');
 let checks=0,reserves=0,mode='wrong';
 const ownerPin={provider,namespace:d(),resourceDigest:plan.scenarios.find(s=>s.provider===provider).resources.appDatabase,epoch:'3',revision:'0',validFrom:now-1000,validThrough:now+40000,digest:d()};
 return {config:{provider,plan,pins,connectionUrl:'postgresql://'+role+':synthetic@'+host+'/testdb',schema,
  expectedEndpointDigest:h(JSON.stringify(['ytmr-hosted-pg-isolated-endpoint-v1',provider,host,'5432','testdb',role,schema])),expectedRoleDigest:h(role),ownerPin,
  verificationKey:pair.publicKey.export({type:'spki',format:'pem'}),verificationKeyDigest:h(pair.publicKey.export({type:'spki',format:'der'})),
  readScopeProof:request=>{
   checks++;assert.equal(request.provider,provider);assert.equal(request.deniedProviders.length,3);assert.equal(request.resources.appDatabase,ownerPin.resourceDigest);
   const body=JSON.stringify(mode==='replay'?{...request,nonce:d()}:request);
   return {body,signature:crypto.sign(null,Buffer.from(body),mode==='wrong'?other.privateKey:pair.privateKey).toString('base64url')};
  },reserve:()=>{reserves++;return false;},clock:()=>now,elapsed:()=>100},
  counts:()=>({checks,reserves}),mode:v=>mode=v};
}
for(const provider of ['Neon','Supabase'])test(provider+' real adapter refuses unauthorized or unreserved scope before any driver connection',async()=>{
 const f=options(provider);
 assert.throws(()=>createHostedPgSurvivorCapture({...f.config,schema:'public'}));
 assert.throws(()=>createHostedPgSurvivorCapture({...f.config,connectionUrl:f.config.connectionUrl.replace(role,'postgres')}));
 assert.throws(()=>createHostedPgSurvivorCapture({...f.config,expectedEndpointDigest:h('wrong actual endpoint')}));
 assert.throws(()=>createHostedPgSurvivorCapture({...f.config,ownerPin:{...f.config.ownerPin,resourceDigest:h('other resource')}}));
 for(const mode of ['wrong','replay']){
  f.mode(mode);const a=createHostedPgSurvivorCapture(f.config);await assert.rejects(a.capture(),{code:'HOSTED_PG_CAPTURE_UNCONFIRMED'});
 }
 assert.deepEqual(f.counts(),{checks:2,reserves:0});
 f.mode('valid');const a=createHostedPgSurvivorCapture(f.config);
 await assert.rejects(a.capture(),{code:'HOSTED_PG_CAPTURE_UNCONFIRMED'});
 assert.deepEqual(f.counts(),{checks:3,reserves:1});
 await assert.rejects(a.capture());assert.deepEqual(f.counts(),{checks:3,reserves:1});
});
