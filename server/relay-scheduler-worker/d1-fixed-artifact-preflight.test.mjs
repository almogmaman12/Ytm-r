import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {validateSyntheticInputs,exactSourceProof,makeSyntheticOutput} from './d1-fixed-artifact-preflight.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex'),digest=x=>sha(JSON.stringify(x));
const env={
  GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'almogmaman12/Ytm-r',GITHUB_WORKFLOW_REF:'almogmaman12/Ytm-r/.github/workflows/d1-fixed-artifact-preflight.yml@refs/heads/main',
  GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'123',GITHUB_SHA:'a'.repeat(40),EXPECTED_SHA:'a'.repeat(40),
  SYNTHETIC_NAMESPACE:'1'.repeat(64),SYNTHETIC_GENERATION:'2'.repeat(64),SYNTHETIC_REVIEW_DIGEST:'3'.repeat(64),SYNTHETIC_START_AT:'1798801560000',SYNTHETIC_END_AT:'1798803360000'
};
test('strict main-only synthetic input and no provider credential fallback',()=>{
  const p=validateSyntheticInputs(env);assert.equal(p.startAt,1798801560000);
  for(const bad of [{EXPECTED_SHA:'b'.repeat(40)},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_REF:'refs/heads/other'},{SYNTHETIC_NAMESPACE:'../worker'},{SYNTHETIC_GENERATION:env.SYNTHETIC_NAMESPACE},{SYNTHETIC_REVIEW_DIGEST:'0'.repeat(64)},{SYNTHETIC_END_AT:'1798803360001'},{SYNTHETIC_START_AT:'1798801559999'},{CLOUDFLARE_API_TOKEN:'dummy'},{YTMR_D1_FIXED_HMAC_abc:'dummy'}]){
    assert.throws(()=>validateSyntheticInputs({...env,...bad}),/unconfirmed/);
  }
});
test('source proof checks actual exact tracked transitive blob bytes, denies stale or untracked source',async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'ytmr-source-proof-')));
  const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe']}).toString().trim();
  try{
    git('init','--initial-branch=main');git('config','user.name','Synthetic');git('config','user.email','synthetic@invalid.example');
    const paths=['server/cloud-journal-orchestration.js','server/relay-scheduler-worker/package-lock.json','.github/workflows/d1-fixed-artifact-preflight.yml'];
    await mkdir(join(root,'server','relay-scheduler-worker'),{recursive:true});await mkdir(join(root,'.github','workflows'),{recursive:true});
    for(const path of paths)await writeFile(join(root,path),'synthetic:'+path+'\n');
    git('add','.');git('commit','-m','synthetic fixture');
    const commit=git('rev-parse','HEAD'),a=await exactSourceProof(root,commit);
    assert.equal(a.entries.length,3);assert.equal(a.sourceProofDigest,(await exactSourceProof(root,commit)).sourceProofDigest);
    await assert.rejects(exactSourceProof(root,'a'.repeat(40)));
    await writeFile(join(root,paths[0]),'stale\n');await assert.rejects(exactSourceProof(root,commit));
    git('restore',paths[0]);await writeFile(join(root,'server','unexpected.js'),'unexpected');await assert.rejects(exactSourceProof(root,commit));
  }finally{await rm(root,{recursive:true,force:true});}
});
test('fixed synthetic setup files are chunked and hashed, activation is separate and not authorized',()=>{
  const pin=validateSyntheticInputs(env),body={kind:'isolated-d1-fixed-first-v2',productionEligible:false,namespace:pin.namespace,generation:pin.generation,startAt:pin.startAt,endAt:pin.endAt,reviewDigest:pin.reviewDigest};
  const plan={...body,planDigest:digest(body)},prefix='ytmr-v3-test-'+pin.generation.slice(0,20),script='export default {};\n';
  const setup={app:Array.from({length:21},()=>({sql:'INSERT INTO synthetic VALUES(?)',params:["it's fictional"]})),control:[{sql:'SELECT 1',params:[]}],authority:[{sql:'SELECT 2',params:[]}]},activation={sql:'UPDATE synthetic SET x=?',params:[1]};
  const descriptor={kind:'isolated-d1-fixed-first-artifact-v2',productionEligible:false,plan:plan.planDigest,bundleDigest:sha(script),setupDigest:digest(setup),activationDigest:digest(activation),basePlanDigest:'f'.repeat(64),worker:prefix+'-worker',names:Object.fromEntries(['app','control','authority'].map(role=>[role,prefix+'-'+role]))};
  const artifact={plan,descriptor,artifactDigest:digest(descriptor),script,setup,activation};
  const {files,manifest}=makeSyntheticOutput(artifact,pin,{sourceSha:pin.sourceSha,sourceProofDigest:'9'.repeat(64)});
  assert.equal(manifest.authorizationGranted,false);assert.equal(manifest.providerAccess,false);assert.equal(manifest.requiresIndependentlyConfirmedPhase2,true);
  assert.deepEqual(manifest.setupChunkManifest.app.map(x=>[x.first,x.last]),[[1,20],[21,21]]);
  assert.equal(sha(files['worker.mjs']),descriptor.bundleDigest);assert.equal(files['worker.mjs'],script);assert.equal(sha(files['app.sql']),manifest.setupFileDigests['app.sql']);assert.match(files['app.sql'],/'it''s fictional'/);
  assert(!files['authority.sql'].includes('UPDATE'));assert.match(files[manifest.activationFile],/UPDATE synthetic/);
  for(const bad of [{artifactDigest:'0'.repeat(64)},{script:'wrong'},{setup:{...setup,app:[]}},{activation:{...activation,params:[2]}},{plan:{...plan,planDigest:'0'.repeat(64)}},{descriptor:{...descriptor,bundleDigest:'0'.repeat(64)}}])assert.throws(()=>makeSyntheticOutput({...artifact,...bad},pin,{sourceSha:pin.sourceSha,sourceProofDigest:'9'.repeat(64)}),/unconfirmed/);
});
