// Actual local Workerd broker and functional runner. Cloudflare/GitHub
// management readback is explicitly simulated; no cloud credentials/network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,createHash} from 'node:crypto';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {canonicalWakeReviewPlan,makeWakeVersionReviewComment} from './wake-isolated-version-operator.mjs';
import {runHostedWakeQualification} from './wake-isolated-hosted-functional.mjs';
import {wakeReviewModuleInputs} from './wake-isolated-deploy-operator.mjs';
const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..'),repo='almogmaman12/Ytm-r';
const id=n=>String(n).repeat(32),sha=x=>createHash('sha256').update(x).digest('hex');
function pair(){const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});return {private:JSON.stringify(privateKey.export({format:'jwk'})),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),spki:publicKey.export({type:'spki',format:'der'}).toString('base64url')};}
test('actual Workerd standalone broker executes reviewed hosted functional runner including idle same-socket notice', {timeout:90000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-wake-functional-actual-')),owner=pair(),passkey=pair(),device=pair(),issuer=pair(),broker=pair(),brokerToken=randomBytes(32).toString('hex');
 const now=Date.now(),env={GITHUB_REPOSITORY:repo,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/wake-isolated-functional.yml@refs/heads/main',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'234',GITHUB_SHA:'a'.repeat(40)};
 const vars={WAKE_QUALIFICATION_ENABLED:'isolated-p256-v1',WAKE_QUALIFICATION_ID:id(4),WAKE_QUALIFICATION_EXPIRES_AT:String(now+600000),WAKE_QUALIFICATION_ORIGIN:'https://ytmr-wake-qualification-fictional.example.workers.dev',SCOPE:id(5),INSTANCE:id(6),OWNER_SCOPE:id(7),ROLE:'native',OWNER:owner.raw,ISSUER:issuer.raw,BROKER:broker.raw,CREDENTIAL:Buffer.alloc(32,9).toString('base64url'),PASSKEY:passkey.spki,OWNER_ORIGIN:'https://fictional.invalid'};
 const flags=Object.fromEntries(['isolatedOnly','freeOnly','syntheticOnly','scopedTokenVerified','noZoneRoutesVerified','noBuildsVerified','headroomVerified','environmentRulesVerified','adminBypassDisabledVerified','soleWriterVerified'].map(k=>[k,true]));
 const modules=await Promise.all(wakeReviewModuleInputs.map(async name=>({name,content_type:'application/javascript+module',content_base64:(await readFile(join(here,name))).toString('base64')})));
 const plan={...flags,format:'ytmr-wake-version-readback-v1',scope:'Individual Workers Content Read-Only',account:id(1),workerId:id(2),namespaceId:id(3),accountSubdomain:'example',workerName:'ytmr-wake-qualification-fictional',versionId:'12345678-aaaa-bbbb-cccc-123456789012',deploymentId:'12345678-aaaa-bbbb-cccc-123456789013',mainModule:modules[0].name,modules:modules.map(m=>({name:m.name,sha256:sha(Buffer.from(m.content_base64,'base64'))})),vars,issuedAt:now-100,expiresAt:now+600000,sha:env.GITHUB_SHA,environmentId:1,reviewerId:2,reviewNonce:'f'.repeat(64)};
 const raw=canonicalWakeReviewPlan(plan),comment=makeWakeVersionReviewComment({staticPlan:raw,env}),review=[{state:'approved',user:{id:2},environments:[{id:1,name:'isolated-wake-functional'}],comment}];
 const secrets={WAKE_QUALIFICATION_TOKEN:brokerToken,WAKE_QUALIFICATION_ISSUER_PRIVATE:issuer.private,WAKE_QUALIFICATION_BROKER_PRIVATE:broker.private};
 const worker={id:plan.workerId,name:plan.workerName,subdomain:{url:vars.WAKE_QUALIFICATION_ORIGIN,enabled:true,previews_enabled:false},logpush:false,observability:{enabled:false},tail_consumers:[],references:{domains:[],workers:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]}};
 const deployment={deployments:[{id:plan.deploymentId,versions:[{percentage:100,version_id:plan.versionId}]}]};
 const version={id:plan.versionId,main_module:plan.mainModule,compatibility_date:'2026-12-25',compatibility_flags:[],migration_tag:'v1',modules,bindings:[...Object.entries(vars).map(([name,text])=>({name,type:'plain_text',text})),...Object.keys(secrets).map(name=>({name,type:'secret_text'})),{name:'WAKE_QUALIFICATION',type:'durable_object_namespace',class_name:'WakeQualification',namespace_id:plan.namespaceId}]};
 const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-actual-functional-local',modulesRoot:server,modules:wakeReviewModuleInputs.map(f=>({type:'ESModule',path:join(here,f)})),compatibilityDate:'2026-12-25',durableObjects:{WAKE_QUALIFICATION:{className:'WakeQualification',useSQLite:true}},resourcePersistencePath:dir,bindings:{...vars,...secrets},telemetry:{enabled:false}}));
 let providerCalls=0,hostCalls=0;
 const fetchImpl=async(url,opt)=>{
  if(url.startsWith(vars.WAKE_QUALIFICATION_ORIGIN)){hostCalls++;return mf.dispatchFetch(url,opt);}
  providerCalls++;if(url.startsWith('https://api.github.com/'))return Response.json(review);
  assert(url.startsWith('https://api.cloudflare.com/client/v4/accounts/'+plan.account+'/workers/'));
  return Response.json({success:true,result:url.includes('/versions/')?version:url.includes('/deployments?')?deployment:url.endsWith('/schedules')?{schedules:[]}:worker});
 };
 class LocalSocket extends EventEmitter{
  readyState=0;
  constructor(url,opt){super();queueMicrotask(async()=>{try{hostCalls++;const r=await mf.dispatchFetch(url.replace(/^wss:/,'https:'),{method:'GET',headers:{Upgrade:'websocket',...opt.headers}});if(r.status!==101){this.emit('unexpected-response');return;}this.ws=r.webSocket;this.ws.accept();this.readyState=1;this.ws.addEventListener('message',ev=>this.emit('message',Buffer.from(ev.data)));this.ws.addEventListener('close',()=>{this.readyState=3;});this.emit('open');}catch(e){this.emit('error',e);}});}
  close(){try{this.ws?.close();}catch{}this.readyState=3;}
  terminate(){this.close();}
 }
 try{
  const result=await runHostedWakeQualification({staticPlan:raw,env,githubToken:'g'.repeat(24),cloudToken:'c'.repeat(24),brokerToken,ownerPrivate:owner.private,passkeyPrivate:passkey.private,devicePrivate:device.private,fetchImpl,Socket:LocalSocket});
  assert.equal(result.status,'ok');assert.equal(result.hostedIdleNoticeVerified,true);assert.equal(result.hostedHibernationConstructorVerified,false);assert.equal(result.revoked,true);assert.equal(providerCalls+hostCalls,result.requests);assert(result.requests<35);
 }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});
