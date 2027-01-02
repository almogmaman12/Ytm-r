// Actual local cross-script Workerd D1 + independent SQLite DO. No external
// provider I/O: each worker explicitly denies outbound traffic, cf:false.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {buildSingleD1HostedArtifacts} from './single-d1-qualification-artifacts.mjs';
import {singleD1RateIds,singleD1RateProof,rateRootName} from './single-d1-isolated-rate.mjs';
import {buildSingleD1SyntheticRecipe} from './single-d1-qualification-recipe.mjs';
import {proveSingleD1ListeningService} from '../cloud-single-d1-listening-service-evidence.mjs';
const h=x=>createHash('sha256').update(x).digest('hex'),priv=()=>generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'});
const qid=h('single-D1 local listening service group'),workerName='ytmr-d1-qualification-localtest',authorityWorkerName='ytmr-d1-authority-localtest',origin='https://'+workerName+'.synthetic.workers.dev';
const keys={authorityPrivate:priv(),floorPrivate:priv(),appPrivate:priv(),journalKey:h('journal'),SINGLE_D1_TOKEN:h('wrapper'),NATIVE_AUTHORITY_READ_KEY:h('authority read'),NATIVE_AUTHORITY_CAS_KEY:h('authority cas'),NATIVE_APP_LOG_READ_KEY:h('app read'),NATIVE_APP_LOG_APPEND_KEY:h('app append')};
test('actual listening entrypoint uses the single native D1/DO fenced write and four named reads; no hosted expansion',{timeout:120000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-single-d1-'));let mf,outbound=0;
 t.after(async()=>{await mf?.dispose();await rm(dir,{recursive:true,force:true});assert.equal(outbound,0);});
 const artifact=await buildSingleD1HostedArtifacts(),common={modules:true,compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],cf:false,outboundService:()=>{outbound++;return new Response('Denied',{status:502});}};
 const rateRoot=randomBytes(32).toString('hex'),[authorityId,applicationId]=singleD1RateIds(qid);
 const rates={NATIVE_AUTHORITY_RATE_LIMITER:{namespace_id:authorityId,simple:{limit:100,period:60}},NATIVE_APP_LOG_RATE_LIMITER:{namespace_id:applicationId,simple:{limit:100,period:60}}},d1Id='12345678-1234-4234-8234-123456789abc';
 const start=(appBindings={},authBindings={})=>new Miniflare(convertV4MiniflareOptions({cf:false,resourcePersistencePath:dir,telemetry:{enabled:false},workers:[
  {...common,name:workerName,script:artifact.app.script,d1Databases:{D1_SINGLE_APP:d1Id},durableObjects:{NATIVE_AUTHORITY_DO:{className:'SingleD1QualificationAuthority',scriptName:authorityWorkerName,useSQLite:true}},ratelimits:rates,bindings:appBindings},
  {...common,name:authorityWorkerName,script:artifact.authority.script,durableObjects:{NATIVE_AUTHORITY_DO:{className:'SingleD1QualificationAuthority',useSQLite:true}},ratelimits:rates,bindings:authBindings}
 ]}));
 mf=start();const namespace=await mf.getDurableObjectNamespace('NATIVE_AUTHORITY_DO',authorityWorkerName),objectId=namespace.idFromName('single-d1-'+qid).toString();
 await mf.dispose();mf=null;
 const at=Date.now(),expiresAt=at+180000,r=await buildSingleD1SyntheticRecipe({sourceSha:'a'.repeat(40),qualificationId:qid,accountDigest:h('account'),workerName,authorityWorkerName,origin,databaseId:d1Id,
 excludedDatabaseIds:['22345678-1234-4234-8234-123456789abc','32345678-1234-4234-8234-123456789abc'],doObjectId:objectId,operationId:'42345678-1234-4234-8234-123456789abc',
 issuedAt:at,expiresAt,quota:{observedAt:at,periodEnd:expiresAt+10000,freePlan:true,remainingReads:200000,remainingWrites:10000,remainingStorageBytes:2097152,remainingWorkerRequests:100,remainingDoRequests:100,remainingDoReads:400000,remainingDoWrites:10000},keys});
 const open=()=>start({...r.appVars,...r.appSecrets,[rateRootName]:rateRoot},{...r.authorityVars,...r.authoritySecrets,[rateRootName]:rateRoot});
 mf=open();
 const fetchImpl=async(url,o)=>{assert.ok(url.startsWith(origin+'/'));const headers=new Headers(o.headers);headers.set('x-qualification-token',keys.SINGLE_D1_TOKEN);return mf.dispatchFetch(url,{method:o.method,headers,body:o.body});};
 const post=async(path,body)=>fetchImpl(origin+'/qualification/single-d1/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)});
 let resp=await post('seed-do',r.seedRaw);assert.equal(resp.status,200);
 assert.equal(await r.createAuthorityRead(fetchImpl).readCommittedAuthority(),r.plan.authorityRaw);
 resp=await post('seed-app',r.reqProofs(r.baseline));assert.equal(resp.status,200);assert.equal((await resp.json()).status,'synthetic_seed_verified');
 const s=r.slot();let latest=r.baseline;
 const observeLatest=async head=>{if(BigInt(head.index)>BigInt(latest.index)){if(head.index===s.indices.intent)s.decodeIntent(head);else assert.fail('unexpected head');latest=head;}return latest;};
 let log=r.openLog({fetchImpl,latest,observeLatest}),admitted=await log.admit();assert.equal(admitted.state,'intent');latest=admitted.intentHead;
 const appBinding=await mf.getD1Database('D1_SINGLE_APP',workerName),liveNamespace=await mf.getDurableObjectNamespace('NATIVE_AUTHORITY_DO',authorityWorkerName),object=liveNamespace.get(liveNamespace.idFromString(objectId));
 let claims=0;const claimDispatch=async payload=>{claims++;const response=await object.fetch(new Request(origin+'/qualification/single-d1/v1/claim-dispatch',{method:'POST',headers:{'x-qualification-token':keys.SINGLE_D1_TOKEN},body:JSON.stringify(payload)}));return response.ok&&(await response.json()).consumed===true;};
 const args={planRaw:r.planRaw,planDigest:r.planDigest,appBinding,authorityClient:r.createAuthorityRead(fetchImpl),log,claimDispatch};
 const native=await proveSingleD1ListeningService(args);assert.equal(native.status,'local_single_d1_listening_service_verified');assert.equal(claims,1);assert.equal(native.revision,'101');assert.equal(native.applicationAck,false);
 assert.deepEqual(native.trace,[{method:'listListeningSettings',statements:1},{method:'setListeningSettings',statements:1},{method:'getListeningSettings',statements:1},{method:'listeningStats',statements:5},{method:'exportListening',statements:1}]);
 assert.deepEqual(native.coverage.actualServiceEntrypoints,['listening']);assert.equal(native.coverage.remainingNamedMethods.length,63);assert.equal(native.coverage.full18_68_9Certified,false);assert.equal(native.coverage.hostedQualificationComplete,false);assert.equal(native.coverage.emptyHistoryOnly,true);
 assert.deepEqual(s.decodeResult(native.encryptedResult,latest).nativeResult,native.nativeReceipt);
 await assert.rejects(proveSingleD1ListeningService(args));assert.equal(claims,1);
 log=r.openLog({fetchImpl,latest,observeLatest:async head=>{if(BigInt(head.index)>BigInt(latest.index))latest=head;return latest;}});
 admitted=await log.admit();assert.equal(admitted.state,'intent');
 const finalized=await log.finalize(admitted.admission,native.nativeReceipt);assert.equal(finalized.state,'result');latest=finalized.resultHead;
 resp=await post('readback',r.reqProofs(latest));assert.equal(resp.status,200);assert.equal((await resp.json()).revision,'101');
 assert.equal(outbound,0);
});
