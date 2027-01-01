// GitHub-only artifact preparation. No provider credentials, deployment,
// provider IDs, data-plane access, or permission to execute its SQL.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstat,readFile,realpath,mkdir,writeFile} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
const REPO='almogmaman12/Ytm-r',WORKFLOW=REPO+'/.github/workflows/d1-fixed-grouped-artifact-preflight.yml@refs/heads/main';
const sourcePath='.github/workflows/d1-fixed-grouped-artifact-preflight.yml';
const hex=(x,n)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const sha=x=>createHash('sha256').update(x).digest('hex');
const digest=x=>sha(JSON.stringify(x));
const fail=()=>Error('Full grouped synthetic artifact preflight unconfirmed');
const must=x=>{if(x!==true)throw fail();};
const roles=['app','control','authority'];
import {verifyFixedGroupedHostedPlan} from '../cloud-d1-fixed-grouped-hosted-plan.mjs';
const forbiddenCredentialNames=/^(?:CLOUDFLARE_API_(?:TOKEN|KEY)|CF_API_(?:TOKEN|KEY)|D1_V3_HMAC_KEY|YTMR_(?:SCOPE|SEGMENT|ISOLATED|FIXED_FIRST|D1_FIXED|GROUPED)_.+)$/;
export function validateSyntheticInputs(env){
  must(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===REPO&&env.GITHUB_WORKFLOW_REF===WORKFLOW&&env.GITHUB_EVENT_NAME==='workflow_dispatch'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&/^[1-9][0-9]{0,18}$/.test(env.GITHUB_RUN_ID??''));
  must(hex(env.EXPECTED_SHA,40)&&env.EXPECTED_SHA===env.GITHUB_SHA&&hex(env.SYNTHETIC_NAMESPACE,64)&&hex(env.SYNTHETIC_GENERATION,64)&&hex(env.SYNTHETIC_REVIEW_DIGEST,64)&&new Set([env.SYNTHETIC_NAMESPACE,env.SYNTHETIC_GENERATION,env.SYNTHETIC_REVIEW_DIGEST,'0'.repeat(64)]).size===4);
  must(!Object.entries(env).some(([k,v])=>forbiddenCredentialNames.test(k)&&typeof v==='string'&&v.length>0));
  must(/^\d{13}$/.test(env.SYNTHETIC_START_AT??'')&&/^\d{13}$/.test(env.SYNTHETIC_END_AT??''));
  const startAt=Number(env.SYNTHETIC_START_AT),endAt=Number(env.SYNTHETIC_END_AT);
  must(positive(startAt)&&positive(endAt)&&endAt-startAt>=158000&&endAt-startAt<=1800000);
  return Object.freeze({sourceSha:env.EXPECTED_SHA,runId:env.GITHUB_RUN_ID,namespace:env.SYNTHETIC_NAMESPACE,generation:env.SYNTHETIC_GENERATION,startAt,endAt,reviewDigest:env.SYNTHETIC_REVIEW_DIGEST});
}
const git=(root,args,maxBuffer=4*1024*1024)=>execFileSync('git',args,{cwd:root,maxBuffer,stdio:['ignore','pipe','pipe']});
export async function exactSourceProof(root,expectedSha){
  must(hex(expectedSha,40)&&await realpath(root)===root&&git(root,['rev-parse','--show-toplevel']).toString().trim()===root&&git(root,['rev-parse','HEAD']).toString().trim()===expectedSha);
  // Check every tracked server file, not merely the generator and direct
  // entrypoint. This catches stale transitive dependencies, lockfiles and SQL.
  must(git(root,['status','--porcelain','--untracked-files=no','--','server',sourcePath]).length===0&&git(root,['ls-files','--others','--exclude-standard','--','server',sourcePath]).length===0);
  const listing=git(root,['ls-tree','-rz','--full-tree',expectedSha,'--','server',sourcePath]).toString('utf8');
  const lines=listing.split('\0');must(lines.pop()===''&&lines.length>0&&lines.length<=5000);
  let total=0;const entries=[];
  for(const line of lines){
    const m=/^(100644|100755) blob ([a-f0-9]{40})\t([^\r\n\t]+)$/.exec(line);
    must(!!m);const [,mode,blob,path]=m;
    must((path.startsWith('server/')||path===sourcePath)&&!isAbsolute(path)&&!path.split('/').some(x=>x==='..'||x==='.'||x===''));
    const file=join(root,path),s=await lstat(file);
    must(s.isFile()&&!s.isSymbolicLink()&&await realpath(file)===file&&s.size<=8*1024*1024);
    total+=s.size;must(total<=64*1024*1024);
    const bytes=await readFile(file);must(bytes.length===s.size);
    const actual=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    must(actual===blob);entries.push({path,mode,blob,sha256:sha(bytes),bytes:bytes.length});
  }
  must(entries.some(x=>x.path==='server/cloud-journal-orchestration.js')&&entries.some(x=>x.path==='server/relay-scheduler-worker/package-lock.json')&&entries.some(x=>x.path===sourcePath));
  const body={sourceSha:expectedSha,gitTree:git(root,['rev-parse',expectedSha+'^{tree}']).toString().trim(),entries,totalBytes:total};
  return Object.freeze({...body,sourceProofDigest:digest(body)});
}
function render({sql,params}){
  must(typeof sql==='string'&&Array.isArray(params));let n=0;
  const text=params.length?sql.replace(/\?/g,()=>{const x=params[n++];if(typeof x==='string')return "'"+x.replaceAll("'","''")+"'";if(Number.isSafeInteger(x))return String(x);if(x===null)return 'NULL';throw fail();}):sql;
  must(n===params.length&&!/[\r\n]/.test(text));return text+';';
}
export function makeGroupedSyntheticOutput(artifact,pin,sourceProof){
  const {plan,claim,descriptor,script,setup,activation}=artifact;
  verifyFixedGroupedHostedPlan(plan);must(digest(claim)===plan.pin.claimDigest&&artifact.executionAuthorized===false);
  const {planDigest,...planBody}=plan,prefix='ytmr-v3-test-'+pin.generation.slice(0,20);
  must(descriptor.kind==='isolated-d1-fixed-full-grouped-artifact-v1'&&descriptor.schemaProfile==='d1-grouped-one-line-exact-v1'&&descriptor.nativeMeterProfile==='d1-native-meta-retry-v2'&&descriptor.productionEligible===false&&plan.kind==='isolated-d1-fixed-full-grouped-plan-v1'&&plan.productionEligible===false&&plan.executionAuthorized===false&&plan.namedOperations===68&&plan.requestReservation<=32&&plan.nativeReservation<=1024&&plan.segments.length===5&&plan.pin.namespace===pin.namespace&&plan.pin.generation===pin.generation&&plan.pin.startAt===pin.startAt&&plan.pin.endAt===pin.endAt&&plan.pin.reviewDigest===pin.reviewDigest&&sourceProof.sourceSha===pin.sourceSha&&hex(sourceProof.sourceProofDigest,64)&&plan.pin.sourceProofDigest===sourceProof.sourceProofDigest&&descriptor.sourceProofDigest===sourceProof.sourceProofDigest);
  must(hex(planDigest,64)&&digest(planBody)===planDigest&&descriptor.plan===planDigest&&hex(artifact.artifactDigest,64)&&digest(descriptor)===artifact.artifactDigest&&hex(descriptor.basePlanDigest,64));
  must(typeof script==='string'&&Buffer.byteLength(script)>0&&Buffer.byteLength(script)<=2*1024*1024&&sha(script)===descriptor.bundleDigest&&digest(setup)===descriptor.setupDigest&&digest(activation)===descriptor.activationDigest);
  must(descriptor.worker===prefix+'-worker'&&descriptor.names&&Object.keys(descriptor.names).join(',')===roles.join(',')&&roles.every(role=>descriptor.names[role]===prefix+'-'+role)&&setup&&Object.keys(setup).join(',')===roles.join(',')&&roles.every(role=>Array.isArray(setup[role])&&setup[role].length>0));
  const files={'worker.mjs':script},setupChunkManifest={},setupFileDigests={};
  for(const role of roles){
    const records=artifact.setup[role].map(render),name=role+'.sql';
    files[name]=records.join('\n')+'\n';setupFileDigests[name]=sha(files[name]);setupChunkManifest[role]=[];
    for(let at=0;at<records.length;at+=20){
      const chunk=role+'-'+String(at/20+1).padStart(2,'0')+'.sql',content=records.slice(at,at+20).join('\n')+'\n';
      files['role-chunks/'+chunk]=content;setupChunkManifest[role].push({file:chunk,first:at+1,last:Math.min(records.length,at+20),sha256:sha(content)});
    }
  }
  const activationFile='activation-only-after-phase2/authority-cas.sql';
  files[activationFile]=render(artifact.activation)+'\nSELECT changes() AS changed;\n';
  const manifest={version:1,productionEligible:false,preparationOnly:true,authorizationGranted:false,providerAccess:false,sourceSha:pin.sourceSha,runId:pin.runId,sourceProofDigest:sourceProof.sourceProofDigest,kind:'isolated-d1-full-grouped-preflight-v1',plan:artifact.plan,claim:artifact.claim,descriptor:artifact.descriptor,artifactDigest:artifact.artifactDigest,setupFileDigests,setupChunkManifest,activationFile,activationFileDigest:sha(files[activationFile]),activationDigest:artifact.descriptor.activationDigest,requiresIndependentlyConfirmedPhase2:true};
  files['manifest.json']=JSON.stringify(manifest,null,2)+'\n';
  files['source-blobs.json']=JSON.stringify(sourceProof,null,2)+'\n';
  return {manifest,files};
}
async function main(){
  const [destination,...rest]=process.argv.slice(2),pin=validateSyntheticInputs(process.env);
  must(!!destination&&rest.length===0&&typeof process.env.RUNNER_TEMP==='string');
  const tmp=await realpath(process.env.RUNNER_TEMP);
  must(resolve(destination)===join(tmp,'ytmr-grouped-artifact-'+pin.runId)&&relative(tmp,destination)!=='');
  const root=await realpath(process.cwd());
  const before=await exactSourceProof(root,pin.sourceSha);
  // These helpers do not contact providers. Even an accidental HTTP call from
  // an imported fixture would fail; only local compiler and SQLite are used.
  globalThis.fetch=async()=>{throw fail();};
  const {prepareFullGroupedHostedArtifact}=await import('./d1-fixed-grouped-hosted-bundle.mjs');
  const artifact=await prepareFullGroupedHostedArtifact({...pin,sourceProofDigest:before.sourceProofDigest});
  const after=await exactSourceProof(root,pin.sourceSha);
  must(before.sourceProofDigest===after.sourceProofDigest);
  const {manifest,files}=makeGroupedSyntheticOutput(artifact,pin,after);
  await mkdir(destination,{mode:0o700});
  await mkdir(join(destination,'role-chunks'),{mode:0o700});
  await mkdir(join(destination,'activation-only-after-phase2'),{mode:0o700});
  for(const [path,content] of Object.entries(files))await writeFile(join(destination,path),content,{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({productionEligible:false,authorizationGranted:false,providerAccess:false,artifactDigest:manifest.artifactDigest,sourceProofDigest:manifest.sourceProofDigest,planDigest:manifest.plan.planDigest,bundleDigest:manifest.descriptor.bundleDigest,setupDigest:manifest.descriptor.setupDigest}));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(()=>{console.error('Full grouped synthetic artifact preflight unconfirmed; no provider access.');process.exitCode=1;});
