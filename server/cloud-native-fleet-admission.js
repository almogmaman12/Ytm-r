'use strict';
// Trusted host bootstrap boundary. This does not issue authority, produce a
// qualification report, provision a signer, or authorize legacy retirement.
// A separate host must provide a pinned, independent Ed25519 admission signer
// whose actual durable evidence covers the precise deployment and resources.
// All configurations passed here must be server-only, lazy transport factories.
const crypto=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createNativeFleet,rankSuccessors}=require('./cloud-native-fleet');
const {nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const {membershipDigest}=require('./cloud-native-quorum-log');
const {journalStoreIdentity}=require('./cloud-native-journal-store');
const fail=()=>Object.assign(Error('Independent host admission unavailable'),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const decimal=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const exact=(v,fields)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(f=>Object.hasOwn(v,f));
const clone=v=>structuredClone(v);
const frozen=v=>Object.freeze(v);
const admittedHosts=new WeakSet();
const pinFields=['namespace','deploymentDigest','generation','provider','resourceDigest','authorityDigest','epoch','revision','digest','index','headDigest','qualificationDigest','journalResourceDigest','verificationKeyDigest','journalKeyDigest','uncertaintyMs','commitMarginMs'];
const profileFields=['provider','resourceDigest','qualificationDigest','journalDomain','journalResourceDigest','verificationKeyDigest','journalKeyDigest','custodyDigest','budgetDigest','retentionResourceDigest'];
const deploymentFields=['namespace','deploymentDigest','releaseDigest','hostedEvidenceDigest','legacyRetirementDigest','profiles'];
function keyOf(pem,digest){
 let key;try{key=crypto.createPublicKey(pem);}catch{throw fail();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==pem||hash(key.export({type:'spki',format:'der'}))!==digest)throw fail();
 return key;
}
function validPin(p){
 if(!exact(p,pinFields)||!names.includes(p.provider)||!pinFields.filter(k=>!['provider','epoch','revision','index','uncertaintyMs','commitMarginMs'].includes(k)).every(k=>hex(p[k]))||
 !['epoch','revision','index'].every(k=>decimal(p[k]))||p.epoch==='0'||p.index==='0'||
 !['uncertaintyMs','commitMarginMs'].every(k=>Number.isSafeInteger(p[k])&&p[k]>0)||p.uncertaintyMs+p.commitMarginMs>30000)throw fail();
 return frozen(Object.fromEntries(pinFields.map(k=>[k,p[k]])));
}
const digestPin=p=>hash(JSON.stringify(['ytmr-native-host-pin-v1',...pinFields.map(k=>p[k])]));
const digestProfile=p=>hash(JSON.stringify(['ytmr-native-host-profile-v1',...profileFields.map(k=>p[k])]));
function deploymentPin(input){
 if(!exact(input,deploymentFields)||!deploymentFields.slice(0,-1).every(k=>hex(input[k]))||
 !Array.isArray(input.profiles)||input.profiles.length<1||input.profiles.length>4)throw fail();
 const profiles=input.profiles.map(x=>{
  if(!exact(x,profileFields)||!names.includes(x.provider)||!['Cloudflare DO','SQL quorum'].includes(x.journalDomain)||
     !profileFields.filter(k=>!['provider','journalDomain'].includes(k)).every(k=>hex(x[k]))||
     x.resourceDigest===x.journalResourceDigest||x.resourceDigest===x.retentionResourceDigest)throw fail();
  return frozen(Object.fromEntries(profileFields.map(k=>[k,x[k]])));
 });
 if(new Set(profiles.map(x=>x.provider)).size!==profiles.length||new Set(profiles.map(x=>x.resourceDigest)).size!==profiles.length)throw fail();
 return frozen({...Object.fromEntries(deploymentFields.slice(0,-1).map(k=>[k,input[k]])),profiles:frozen(profiles)});
}
// A journal can only be opened under the originally signed domain. No
// on-error switch to the other journal, no same-generation local fallback.
function checkConfiguration(config,p,profile){
 if(!config||!exact(config.transports,[p.provider])||config.transports[p.provider]?.resourceDigest!==p.resourceDigest||
   typeof config.budget!=='function'||typeof config.authorize!=='function')throw fail();
 const j=config.journal;
 if(!j||j.domain!==profile.journalDomain||nativeWriteLogKeyDigest(j.key)!==p.journalKeyDigest||
   ![j.resolveSlot,j.readGrant,j.readLatestPinProof,j.loadBase,j.verifyPin].every(x=>typeof x==='function'))throw fail();
 keyOf(j.verificationKey,p.verificationKeyDigest);
 if(j.domain==='SQL quorum'){
  // The fixed quorum itself is the encrypted retention resource. Compare
  // each branded store's bound native identity, not a caller-provided label.
  if(profile.retentionResourceDigest!==p.journalResourceDigest||
    membershipDigest(p.namespace,j.members)!==p.journalResourceDigest||j.members.some(m=>{
     const identity=journalStoreIdentity(m.store);
     return m.provider===p.provider||m.resourceDigest===p.resourceDigest||!identity||identity.provider!==m.provider||identity.resourceDigest!==m.resourceDigest;
    }))throw fail();
 }else{
  // A branded but unpinned isolated store, cloned lookalike, or another
  // native database is not the exact independently admitted ciphertext store.
  const identity=journalStoreIdentity(j.store);
  if(!identity||identity.resourceDigest!==profile.retentionResourceDigest||
    j.doTransport?.appPin?.journalResourceDigest!==p.journalResourceDigest||
    j.doTransport?.appPin?.journalKeyDigest!==p.journalKeyDigest||j.doTransport?.appPin?.grantVerifierDigest!==p.verificationKeyDigest)throw fail();
 }
 return config;
}
function createNativeFleetAdmission({deployment,initial,validators,admissionVerificationKey,admissionVerificationKeyDigest,readAdmission,configuration,discover,serviceOptions,requestIdentity=null,hostDeviceBootstrap=null,selectionAdmission=null,logicalStorageVerifier=null,clock=Date.now,elapsed=()=>performance.now()}={}){
 // Keep pins immutable and separate from the proof envelope or request body.
 // These are provisioned out of band by the host, not supplied by a client.
 const pin=deploymentPin(clone(deployment)),initialPin=validPin(clone(initial));
 const key=keyOf(admissionVerificationKey,admissionVerificationKeyDigest);
 if(![readAdmission,configuration,discover,clock,elapsed].every(x=>typeof x==='function')||!Array.isArray(validators)||validators.length!==3)throw fail();
 const trusted=validators.map(v=>{
  if(typeof v.read!=='function'||typeof v.transfer!=='function')throw fail();
  const k=crypto.createPublicKey(v.publicKey),id=hash(k.export({type:'spki',format:'der'}));
  keyOf(v.publicKey,id);
  if(id===admissionVerificationKeyDigest)throw fail();
  return frozen({publicKey:v.publicKey,read:v.read,transfer:v.transfer,id});
 });
 if(new Set(trusted.map(v=>v.id)).size!==3)throw fail();
 const bootstrapVerifierDigest=hostDeviceBootstrap===null?null:require('./cloud-native-host-device-bootstrap').hostDeviceBootstrapVerifierDigest(hostDeviceBootstrap);
 if(hostDeviceBootstrap!==null&&(!bootstrapVerifierDigest||bootstrapVerifierDigest===admissionVerificationKeyDigest||trusted.some(v=>v.id===bootstrapVerifierDigest)))throw fail();
 if(selectionAdmission!==null&&(!require('./cloud-native-selection-admission').isNativeSelectionAdmission(selectionAdmission)||!selectionAdmission.matchesDeployment(pin)||[admissionVerificationKeyDigest,bootstrapVerifierDigest,...trusted.map(x=>x.id)].includes(selectionAdmission.verificationKeyDigest)))throw fail();
 const logical=require('./cloud-native-logical-storage-admission');
 const logicalKey=logicalStorageVerifier===null?null:logical.logicalStorageVerifierDigest(logicalStorageVerifier);
 const logicalClaimResource=logicalStorageVerifier===null?null:logical.logicalStorageClaimResourceDigest(logicalStorageVerifier);
 if(logicalStorageVerifier!==null&&(!logicalKey||!logicalClaimResource||
  !pin.profiles.some(v=>v.retentionResourceDigest===logicalClaimResource)||pin.profiles.some(v=>v.resourceDigest===logicalClaimResource)||
  [admissionVerificationKeyDigest,bootstrapVerifierDigest,selectionAdmission?.verificationKeyDigest,
  ...trusted.map(v=>v.id),...pin.profiles.flatMap(v=>[v.verificationKeyDigest,v.journalKeyDigest])].includes(logicalKey)))throw fail();
 const validatorSetDigest=hash(JSON.stringify(trusted.map(x=>x.id).sort()));
 const deploymentBindingDigest=hash(JSON.stringify(['ytmr-native-host-deployment-v1',...deploymentFields.slice(0,-1).map(k=>pin[k]),pin.profiles.map(digestProfile).sort(),validatorSetDigest]));
 function profileOf(p){
  if(p.namespace!==pin.namespace||p.deploymentDigest!==pin.deploymentDigest)throw fail();
  const r=pin.profiles.find(v=>v.provider===p.provider);
  if(!r||!['resourceDigest','qualificationDigest','journalResourceDigest','verificationKeyDigest','journalKeyDigest'].every(k=>r[k]===p[k])||
    trusted.some(v=>v.id===p.verificationKeyDigest)||p.verificationKeyDigest===admissionVerificationKeyDigest)throw fail();
  return r;
 }
 profileOf(initialPin);
 let high=0,monotonic=0,stopped=false,ready=false,fleet=null,working=initialPin,generationToken=null,startFlight=null,lastError='not_started';
 // Bounded authorization of a particular operating pin is not a new lease:
 // owner runtime, native fence, journal grant and head checks still run.
 const grants=new Map(),prechecked=new Map(),flights=new Map(),execution=new AsyncLocalStorage();
 function validWork(state,scope){
  try{return state?.active===true&&state.scope===scope&&state.guard()===true;}catch{return false;}
 }
 function time(){
  const at=clock(),m=elapsed();
  if(stopped||!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(m)||m<monotonic){close();throw fail();}
  high=at;monotonic=m;return at;
 }
 function current(p){
  try{
   const at=time(),grant=grants.get(digestPin(p));
   return !!grant&&at<grant.expiresAt&&monotonic<grant.elapsedDeadline;
  }catch{return false;}
 }
 function close(){
  stopped=true;ready=false;grants.clear();prechecked.clear();fleet?.close();
 }
 async function admit(p){
  p=validPin(clone(p));
  const profile=profileOf(p),id=digestPin(p);
  if(current(p))return;
  if(flights.has(id))return flights.get(id);
  const task=(async()=>{
   const issuedAt=time(),elapsedDeadline=monotonic+30000,request=frozen({version:1,kind:'ytmr-native-host-admission-v1',deploymentBindingDigest,
     pinDigest:id,profileDigest:digestProfile(profile),validatorSetDigest,
     nonce:crypto.randomBytes(32).toString('hex'),issuedAt,expiresAt:issuedAt+30000});
   // The custodian must sign this exact fresh challenge only after checking
   // signed exact-release hosted evidence, actual resource/retirement pins,
   // durable validator independence, encrypted custody and quota reservation.
   // A boolean, UI flag, old report or a signed different challenge never grants.
   const controller=new AbortController();let timer;
   try{
    const proof=await Promise.race([Promise.resolve().then(()=>readAdmission(request,{signal:controller.signal})),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail());},4000);})]);
    const at=time();
    if(!exact(proof,['body','signature'])||proof.body!==JSON.stringify(request)||typeof proof.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(proof.signature)||at>=request.expiresAt||monotonic>=elapsedDeadline)throw fail();
    const bytes=Buffer.from(proof.signature,'base64url');
    if(bytes.length!==64||bytes.toString('base64url')!==proof.signature||!crypto.verify(null,Buffer.from(proof.body),key,bytes))throw fail();
    for(const [prior,grant] of grants)if(grant.expiresAt<=at||grant.elapsedDeadline<=monotonic){grants.delete(prior);prechecked.delete(prior);}
    grants.set(id,frozen({expiresAt:request.expiresAt,elapsedDeadline}));
   }finally{clearTimeout(timer);controller.abort();}
  })();
  flights.set(id,task);
  try{return await task;}finally{if(flights.get(id)===task)flights.delete(id);}
 }
 function certifiedConfiguration(p){
  const exactPin=validPin(p),id=digestPin(exactPin),profile=profileOf(exactPin);
  if(!current(exactPin))throw fail();
  const c=checkConfiguration(prechecked.get(id)||configuration(exactPin),exactPin,profile);
  if(c.budget()!==true)throw fail();
  return c;
 }
 function openConfiguration(p){
  const c=certifiedConfiguration(p);
  working=p;generationToken=frozen({});
  for(const id of prechecked.keys())if(id!==digestPin(p))prechecked.delete(id);
  return {...c,logicalStorageVerifier,budget:()=>current(p)&&c.budget()===true,
   authorize:async ctx=>{
    const state=execution.getStore();
    // The existing configured authorizer is still mandatory. This additional
    // exact ingress guard must also survive every asynchronous proof/native
    // materialization check; another socket in the same room cannot replace it.
    return validWork(state,ctx.scope)&&await c.authorize(ctx)===true&&validWork(state,ctx.scope);
   }};
 }
 async function qualifyCandidates(source,context){
  if(!ready)return [];
  if(!current(working))throw fail();
  const options=clone(await (selectionAdmission===null?discover(source,context):selectionAdmission.discover(source,context)));
  if(!Array.isArray(options)||options.length>4)throw fail();
  const possible=[];
  for(const v of options){
   try{
    if(!exact(v,['pin','measurement']))continue;
    const p=validPin(v.pin);profileOf(p);
    // Moving to an alternate journal domain requires separately qualified
    // durable authority and drained journal transfer. It is not a timeout
    // fallback. Fleet transfer signatures bind the exact replacement pin.
    if(profileOf(p).journalDomain!==profileOf(working).journalDomain)continue;
    possible.push({pin:p,measurement:v.measurement});
   }catch{}
  }
  if(new Set(possible.map(x=>x.pin.provider)).size!==possible.length)throw fail();
  const ordered=rankSuccessors(source,possible,time());
  for(const p of ordered){
   try{
    await admit(p);
    // Pure lazy factory validation BEFORE the irreversible transfer. No
    // candidate application operation is executed by this boundary.
    const c=certifiedConfiguration(p);
    if(selectionAdmission!==null&&!selectionAdmission.verify(source,p,possible.find(x=>x.pin===p)))throw fail();
    prechecked.set(digestPin(p),c);
    return [possible.find(x=>x.pin===p)];
   }catch{}
  }
  return [];
 }
 async function start(){
  if(stopped)throw fail();
  if(startFlight)return startFlight;
  if(ready&&status().authorityVerified)return true;
  ready=false;
  startFlight=(async()=>{
   try{
    await admit(fleet?working:initialPin);
    if(!fleet)fleet=createNativeFleet({initial:initialPin,validators:trusted,configuration:openConfiguration,
      discover:qualifyCandidates,serviceOptions:{...serviceOptions},requestIdentity,selectionAdmission,clock,elapsed});
    // Discovery is explicitly disabled until this first actual independently
    // signed lease and exact native capture succeed. No proposed transfer
    // based solely on a retained boot pin.
    const verified=await fleet.tick();
    if(verified.state!=='verified'||!current(working))throw fail();
    lastError=null;ready=true;return true;
   }catch{lastError='authority_or_release_unconfirmed';throw fail();}
  })();
  try{return await startFlight;}finally{startFlight=null;}
 }
 async function execute(scope,effects,fn,plan,guard,retainedOnly=false){
  if(stopped||!ready||!fleet||execution.getStore()||typeof guard!=='function')throw fail();
  const state={scope,guard,active:true};
  if(!validWork(state,scope))throw fail();
  // Existing verified grants may be used only until their deadline; if
  // renewal or the independent journal fails, no owner change or ACK from
  // this boundary. Fleet continues to enforce separate owner leases.
  return execution.run(state,async()=>{
   try{
    // Do not request/touch the admission custodian when the explicit
    // retained-read path is selected. Both independently proven time
    // windows must already be valid; expiry cannot be repaired here.
    if(retainedOnly){if(startFlight||!current(working)||fleet.status().state!=='verified')throw fail();}
    else await admit(working);
    if(!validWork(state,scope))throw fail();
    const work=async services=>{
     if(!validWork(state,scope))throw fail();
     const result=await fn(services);
     if(!validWork(state,scope))throw fail();
     return result;
    };
    const result=retainedOnly?await fleet.runRetainedRead(scope,work):plan===null?await fleet.run(scope,effects,work):await fleet.runPrepared(plan,work);
    if(!current(working)||fleet.status().state!=='verified'||!validWork(state,scope))throw fail();
    return result;
   }catch{lastError='authority_or_journal_unconfirmed';throw fail();}
   finally{state.active=false;}
  });
 }
 function status(){
  const observed=fleet?.status(),verified=ready&&current(working)&&observed?.state==='verified';
  return frozen({state:stopped?'closed':verified?'verified':'protected',provider:verified?observed.provider:null,
   authorityVerified:verified,authorizationReady:false,servicesReady:false,reason:verified?null:lastError||'authority_or_release_unconfirmed',
   productionEligible:false});
 }
 // No ordinary call may bypass durable immutable request identity for a
 // potential mutation. The identity/plan module's private WeakMap brand
 // prevents a user-created object with stable-looking UUIDs from binding.
 function run(scope,effects,fn,guard=()=>true){
  if(!Array.isArray(effects)||effects.length!==0)return Promise.reject(fail());
  return execute(scope,[],fn,null,guard);
 }
 function runPrepared(plan,fn,guard){
  if(!requestIdentity||!require('./cloud-native-request-identity').isDurableRequestPlan(plan,requestIdentity))return Promise.reject(fail());
  return execute(plan.scope,plan.effects,fn,plan,guard);
 }
 // Trusted caller must supply the exact fresh ingress guard. No prepared
 // write plan, automatic renewal, cold startup or fallback is admitted.
 function runRetainedRead(scope,fn,guard){
  return execute(scope,[],fn,null,guard,true);
 }
 // Separate fixed host-global bootstrap capability; disabled unless the
 // trusted composition supplied an independently pinned verifier. No room,
 // socket, caller-selected method/args or generic services access.
 const attemptedBootstrap=new WeakMap();
 async function readHostBootstrap(method,authorizeMethod,fleetMethod){
  if(!hostDeviceBootstrap||stopped||!ready||!fleet||execution.getStore()||!status().authorityVerified)throw fail();
  const p=working,g=generationToken;
  if(!g)throw fail();
  let attempted=attemptedBootstrap.get(g);if(!attempted){attempted=new Set();attemptedBootstrap.set(g,attempted);}
  if(attempted.has(method))throw fail();
  const proof=await hostDeviceBootstrap[authorizeMethod](p);
  const fresh=()=>!stopped&&ready&&working===p&&generationToken===g&&status().authorityVerified&&proof.valid()===true;
  if(!fresh()||attempted.has(method))throw fail();
  attempted.add(method); // no blind retry after a dispatched/unknown read
  const scope=proof.scope;
  const state={scope,guard:fresh,active:true};
  return execution.run(state,async()=>{
   try{
    const result=await fleet[fleetMethod](proof);
    if(!fresh()||!require('./cloud-native-host-device-bootstrap').isHostBootstrapSnapshot(result,p,method))throw fail();
    return result;
   }catch{throw fail();}finally{state.active=false;}
  });
 }
 async function readHostDeviceBootstrap(){if(arguments.length)throw fail();return readHostBootstrap('readHostDevices','authorize','readHostDeviceBootstrap');}
 async function readHostCalendarBootstrap(){if(arguments.length)throw fail();return readHostBootstrap('readHostCalendarSnapshots','authorizeCalendar','readHostCalendarBootstrap');}
 async function readHostPushBootstrap(){if(arguments.length)throw fail();return readHostBootstrap('readHostPushSubscriptions','authorizePush','readHostPushBootstrap');}
 // Fixed qualification storage read; no caller arguments, user route,
 // provider discovery, lease refresh, journal write or automatic usage scan.
 let attemptedLogical=false;
 async function measureQualifiedLogicalStorage(){
  if(arguments.length||!logicalStorageVerifier||stopped||!ready||!fleet||execution.getStore()||!status().authorityVerified)throw fail();
  const p=working,g=generationToken,h=fleet.currentCheckpoint();
  if(!g||!h||attemptedLogical||!['Cloudflare D1','Turso'].includes(p.provider))throw fail();
  const exactPin=frozen({...p,...h});
  attemptedLogical=true;
  const grant=await logicalStorageVerifier.authorize(exactPin);
  const fresh=()=>!stopped&&ready&&working===p&&generationToken===g&&status().authorityVerified&&grant.valid()===true;
  const check=fleet.currentCheckpoint();
  if(!fresh()||!check||['revision','index','headDigest','digest'].some(k=>check[k]!==h[k]))throw fail();
  const result=await execute(grant.scope,[],services=>services.system.measureQualifiedLogicalStorage(grant),null,fresh,true);
  if(!fresh()||!logical.isLogicalStorageResult(result,grant,exactPin))throw fail();
  return result;
 }
 // Exact already verified retained head, not caller-selected owner or
 // new lease. Used only by the private initial layout base admission.
 function verifyCurrentLayoutBase(p){
  try{
   if(!status().authorityVerified||!p||!fleet)return false;
   const h=fleet.currentCheckpoint();
   return !!h&&['provider','namespace','generation','authorityDigest','resourceDigest','epoch'].every(k=>p[k]===working[k])&&
    ['revision','index','headDigest','digest'].every(k=>p[k]===h[k]);
  }catch{return false;}
 }
 const api=frozen({start,run,runPrepared,runRetainedRead,readHostDeviceBootstrap,readHostCalendarBootstrap,readHostPushBootstrap,measureQualifiedLogicalStorage,verifyCurrentLayoutBase,status,currentGeneration:()=>status().authorityVerified?generationToken:null,
   // The token remains pinned during a guarded in-flight write; no successful
   // response may use it alone (runPrepared also requires verified status).
   currentPinnedGeneration:()=>ready&&!stopped&&current(working)?generationToken:null,
   matchesRequestIdentity:identity=>!!requestIdentity&&requestIdentity===identity,
   close,productionEligible:false});
 admittedHosts.add(api);return api;
}
module.exports={createNativeFleetAdmission,isNativeFleetAdmission:host=>admittedHosts.has(host)};
