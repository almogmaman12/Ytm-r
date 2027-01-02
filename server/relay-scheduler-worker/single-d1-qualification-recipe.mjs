// Deterministic synthetic plan + runner recipe. Caller must supply fresh
// explicitly authorized fictional keys and verified resource metadata.
// No default network transport, provider credentials, or deployment.
import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {applicationConfig,appResourceDigest} from './native-independent-application-log-do.mjs';
import {createNativeDoAuthorityClient} from './native-independent-authority-do.mjs';
import protocol from '../cloud-native-write-log-protocol.js';
import logApi from '../cloud-native-do-write-log.js';
import {singleD1SeedCheckpoint,singleD1FixedNamedBatch,validateSingleD1Plan} from '../cloud-single-d1-qualification-core.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),raw=JSON.stringify;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const fail=()=>{throw Error('Single D1 synthetic recipe unconfirmed');};
const keysNames=['authorityPrivate','floorPrivate','appPrivate','journalKey','SINGLE_D1_TOKEN','NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'];
const authPath='/v1/native-independent-authority',appPath='/v1/native-independent-application-log',prefix='/qualification/single-d1/v1';
function signer(pem){
 const k=createPrivateKey(pem),pub=createPublicKey(k);if(k.asymmetricKeyType!=='ed25519'||k.export({type:'pkcs8',format:'pem'})!==pem)fail();
 return {pem:pub.export({type:'spki',format:'pem'}),digest:sha(pub.export({type:'spki',format:'der'})),envelope:v=>{const body=raw(v);return {body,signature:sign(null,Buffer.from(body),k).toString('base64url')};}};
}
// Exact public deterministic synthetic authority records only. The generic
// DO fixture includes unused transfer and receipt scenarios; the D1 recipe
// constructs only its own incumbent path. No signing key, read credential,
// journal key or other secret is accepted by this public record builder.
// Labels/field order retain the existing native protocol bytes exactly.
export function singleD1PublicAuthorityFixture(qualificationId,scope){
 if(!hex(qualificationId)||scope!==sha(raw(['single-d1-fictional-room-v1',qualificationId])))fail();
 const publicId=label=>sha(raw(['ytmr-isolated-hosted-do-v1',qualificationId,label]));
 const namespace=publicId('authority namespace'),generation=publicId('generation'),deploymentDigest=publicId('deployment'),cp=singleD1SeedCheckpoint(scope);
 const legacy={migrationId:publicId('migration'),witnessDigest:publicId('witness'),migrationWitnessDigest:publicId('migration witness'),retiredWitnessDigest:publicId('retired witness'),source:'Supabase',epoch:'19',checkpoint:cp};
 const retirement={namespace,migrationId:legacy.migrationId,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:'Supabase',legacyEpoch:'19',retiredEpoch:'20',checkpoint:cp,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:'20',phase:'retired_v2:'+legacy.migrationId,checkpointDigest:cp.digest,proofDigest:publicId(n+' floor')}]))};
 const retired={version:3,namespace,index:'1',phase:'retired_read_only',epoch:'20',owner:null,legacy,retirement,checkpoint:cp,transfer:null};
 const pending={...retired,index:'2',phase:'pending',epoch:'21',owner:'Cloudflare D1',transfer:{id:publicId('transfer'),from:null,target:'Cloudflare D1',priorEpoch:'20',checkpoint:cp}},active={...pending,index:'3',phase:'active'};
 const ptr=x=>({index:x.index,epoch:x.epoch,digest:sha(raw(x)),raw:raw(x)});
 const j=(sequence,committed,proposal=null)=>raw({version:1,namespace,sequence:String(sequence),phase:proposal?'pending':'committed',committed:ptr(committed),proposal:proposal?ptr(proposal):null});
 const initial=[j(1,retired),j(2,retired,pending),j(3,pending),j(4,pending,active),j(5,active)];
 const ownerResources=Object.fromEntries(['Neon','Supabase','Cloudflare D1','Turso'].map(n=>[n,publicId(n+' synthetic resource')]));
 return {namespace,generation,deploymentDigest,cp,retired,active,initial,genesisDigest:sha(initial[0]),ownerResources};
}
export async function buildSingleD1SyntheticRecipe({sourceSha,qualificationId,accountDigest,workerName,authorityWorkerName,origin,databaseId,excludedDatabaseIds,doObjectId,operationId,issuedAt,expiresAt,quota,keys,now=Date.now}={}){
 if(!keys||Object.keys(keys).length!==keysNames.length||keysNames.some(k=>!Object.hasOwn(keys,k))||!keysNames.slice(3).every(k=>hex(keys[k]))||new Set(keysNames.slice(3).map(k=>keys[k])).size!==6)fail();
 const transition=signer(keys.authorityPrivate),floor=signer(keys.floorPrivate),app=signer(keys.appPrivate);
 if(new Set([transition.digest,floor.digest,app.digest]).size!==3)fail();
 const scope=sha(raw(['single-d1-fictional-room-v1',qualificationId])),f=singleD1PublicAuthorityFixture(qualificationId,scope);
 const budget={requests:64,reads:64*4096,writes:64*64};
 const pin={namespace:f.namespace,generation:f.generation,deploymentDigest:f.deploymentDigest,objectId:doObjectId,genesisDigest:f.genesisDigest,endpointDigest:sha(origin+authPath),verifierDigest:transition.digest,floorVerifierDigest:floor.digest,budgetDigest:sha(raw(budget))};
 const pinDigest=sha(raw(pin)),ownerResources={...f.ownerResources,'Cloudflare D1':sha(databaseId)},appPin={version:1,authorityPinDigest:pinDigest,namespace:protocol.nativeWriteLogNamespace(f.deploymentDigest),generation:f.generation,journalResourceDigest:appResourceDigest(pin),journalKeyDigest:protocol.nativeWriteLogKeyDigest(keys.journalKey),grantVerifierDigest:app.digest,ownerResources,authorityReserveRequests:4};
 const baselineRaw=raw({version:1,kind:'native-independent-app-log-baseline-v1',namespace:appPin.namespace,generation:f.generation,index:'8',authorityDigest:sha(raw(f.retired)),checkpointDigest:f.cp.digest});
 const baseline={index:'8',authorityDigest:sha(raw(f.retired)),headDigest:sha(baselineRaw),raw:baselineRaw};
 const journal=f.initial.map((v,i)=>({sequence:String(i+1),raw:v,digest:sha(v),priorDigest:i?sha(f.initial[i-1]):'',proofRaw:i?raw(transition.envelope({version:1,kind:'native-authority-transition-proof-v1',pinDigest,beforeDigest:sha(f.initial[i-1]),afterDigest:sha(v),evidenceDigest:sha('single D1 synthetic '+qualificationId),issuedAt:issuedAt-100,expiresAt:issuedAt+60000})):''}));
 const seedRaw=raw({journal,baseline}),authorityRaw=raw(f.active),authorityDigest=sha(authorityRaw),namedBatch=await singleD1FixedNamedBatch(scope);
 const binding={version:1,deploymentDigest:pin.deploymentDigest,generation:pin.generation,authorityDigest,ownerProvider:'Cloudflare D1',ownerResourceDigest:sha(databaseId),ownerEpoch:f.active.epoch,journalDomain:'Cloudflare DO',journalResourceDigest:appPin.journalResourceDigest,journalKeyDigest:appPin.journalKeyDigest,scope,operationId,readAt:issuedAt,acceptedAt:issuedAt};
 const grantProof=app.envelope({version:1,kind:'native-named-batch-grant-do-v1',subjectDigest:protocol.nativeWriteLogDoGrantSubject(protocol.nativeWriteLogDoBinding(binding,keys.journalKey,namedBatch),baseline),issuedAt:issuedAt-100,expiresAt:Math.min(expiresAt,issuedAt+240000)});
 const slotConfig={binding,retainedHead:baseline,key:keys.journalKey,grantProof},slotRaw=raw(slotConfig);
 const plan={version:1,kind:'single-d1-native-qualified-fixture-v1',sourceSha,qualificationId,accountDigest,workerName,authorityWorkerName,origin,databaseId,excludedDatabaseIds,bindingName:'D1_SINGLE_APP',doObjectId,doSeedDigest:sha(seedRaw),authorityPinDigest:pinDigest,appPinDigest:sha(raw(appPin)),slotConfigDigest:sha(slotRaw),authorityRaw,authorityDigest,generation:f.generation,scope,operationId,issuedAt,expiresAt,namedBatch,quota};
 const planRaw=raw(plan),planDigest=sha(planRaw);await validateSingleD1Plan(planRaw,planDigest,now());
 const vars={SINGLE_D1_PLAN_RAW:planRaw,SINGLE_D1_PLAN_DIGEST:planDigest,NATIVE_AUTHORITY_ENABLED:'true',NATIVE_AUTHORITY_NAMESPACE:pin.namespace,NATIVE_AUTHORITY_GENERATION:pin.generation,NATIVE_AUTHORITY_DEPLOYMENT_DIGEST:pin.deploymentDigest,NATIVE_AUTHORITY_OBJECT_ID:pin.objectId,NATIVE_AUTHORITY_GENESIS_DIGEST:pin.genesisDigest,NATIVE_AUTHORITY_ENDPOINT_DIGEST:pin.endpointDigest,NATIVE_AUTHORITY_VERIFIER_DIGEST:pin.verifierDigest,NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST:pin.floorVerifierDigest,NATIVE_AUTHORITY_BUDGET_DIGEST:pin.budgetDigest,NATIVE_AUTHORITY_DAILY_REQUESTS:String(budget.requests),NATIVE_AUTHORITY_DAILY_READ_ROWS:String(budget.reads),NATIVE_AUTHORITY_DAILY_WRITE_ROWS:String(budget.writes),NATIVE_AUTHORITY_VERIFICATION_KEY:transition.pem,NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY:floor.pem,NATIVE_APP_LOG_ENABLED:'true',NATIVE_APP_LOG_PIN_RAW:raw(appPin),NATIVE_APP_LOG_PIN_DIGEST:sha(raw(appPin)),NATIVE_APP_LOG_VERIFICATION_KEY:app.pem};
 const secretBindings=Object.fromEntries(keysNames.slice(4).map(k=>[k,keys[k]]));
 const authorityFloor={sequence:'5',digest:sha(f.initial[4])};
 const fresh=(kind,subject)=>app.envelope({version:1,kind,subjectDigest:subject,issuedAt:now()-100,expiresAt:Math.min(expiresAt,now()+60000)});
 const floorProof=()=>floor.envelope({version:1,kind:'native-authority-external-floor-v1',pinDigest,sequence:authorityFloor.sequence,digest:authorityFloor.digest,restoreControlDigest:sha('fictional retained floor '+qualificationId),issuedAt:now()-100,expiresAt:Math.min(expiresAt,now()+30000)});
 const slot=()=>protocol.createNativeWriteLogSlot({...slotConfig,namedBatch,verificationKey:app.pem,verificationKeyDigest:app.digest,now});
 const reqProofs=(head,s=slot())=>({authorityFloor,authorityFloorProof:floorProof(),latestHead:head,latestPinProof:fresh('native-write-log-latest-pin-v1',s.latestPinSubject(head))});
 function openLog({fetchImpl,latest,observeLatest}){
  if(typeof fetchImpl!=='function'||typeof observeLatest!=='function')fail();
  const s=slot();
  return logApi.createNativeDoWriteLog({slot:s,endpointUrl:origin+appPath,authorityPin:pin,appPin,readKey:keys.NATIVE_APP_LOG_READ_KEY,appendKey:keys.NATIVE_APP_LOG_APPEND_KEY,
   authorityFloor,retainedLatestHead:latest,readExternalAuthorityFloorProof:async()=>floorProof(),
   readLatestPinProof:async({observedHead})=>{const head=await observeLatest(observedHead);return {head,proof:fresh('native-write-log-latest-pin-v1',s.latestPinSubject(head))};},
   readAppendProof:async({subjectDigest})=>fresh('native-app-log-append-proof-v1',subjectDigest),verificationKey:app.pem,floorVerificationKey:floor.pem,reserve:async()=>true,fetchImpl,now});
 }
 return Object.freeze({plan,planRaw,planDigest,seedRaw,baseline,appVars:{...vars},authorityVars:{...vars},appSecrets:{...secretBindings,SINGLE_D1_SLOT_CONFIG:slotRaw},authoritySecrets:{...secretBindings},slot,reqProofs,openLog,
  createAuthorityRead:fetchImpl=>createNativeDoAuthorityClient({endpointUrl:origin+authPath,pin,role:'read',key:keys.NATIVE_AUTHORITY_READ_KEY,floor:authorityFloor,reserve:async()=>true,verificationKey:transition.pem,floorVerificationKey:floor.pem,readExternalFloorProof:async()=>floorProof(),fetchImpl,now})});
}
