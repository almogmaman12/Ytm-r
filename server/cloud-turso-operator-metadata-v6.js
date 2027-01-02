'use strict';
// Default-off authenticated operator transport for read-only Turso metadata.
// Public-key config is an explicit short-lived additional authorization,
// separate from normal phone ownership. Never handles bearer export, token
// issuance, SQL, provider mutation, or arbitrary caller-supplied targets.
const {createHash,createPublicKey,generateKeyPairSync,diffieHellman,hkdfSync,createCipheriv,verify,randomBytes}=require('node:crypto');
const {createOwnerTursoMetadataCollector}=require('./cloud-turso-owner-metadata-v6');
const PATH='/internal/turso-owner-metadata-v6',ORG='almogmaman12';
const NAMES=['ytmr-scope-a-270102','ytmr-scope-b-270102'];
const MAX_REQUEST=2048,MAX_RECEIPT=96*1024,MAX_ACTIVATION_MS=15*60*1000,MAX_REQUEST_AGE=30000;
const ADMISSION_HEADER='x-ytmr-turso-metadata-admission',MAX_ADMISSION_BYTES=768,MAX_ADMISSION_TRIES=48,ADMISSION_WINDOW_MS=5000,ADMISSION_PER_WINDOW=6;
const H=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n=64)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x)&&x!=='0'.repeat(n);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const canonical=(x,k)=>JSON.stringify(Object.fromEntries(k.map(n=>[n,x[n]])));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const must=x=>{if(x!==true)throw Error('Turso operator metadata blocked');};
const bytes=(value,max)=>{
 must(typeof value==='string'&&value.length<=max*2&&/^[A-Za-z0-9_-]+$/.test(value));
 const b=Buffer.from(value,'base64url');must(b.length<=max&&b.toString('base64url')===value);return b;
};
const publicKey=(v,type)=>{
 const b=bytes(v,128),key=createPublicKey({key:b,type:'spki',format:'der'});
 must(key.asymmetricKeyType===type&&Buffer.from(key.export({type:'spki',format:'der'})).equals(b));return key;
};
const CONFIG_FIELDS=['version','kind','activationId','purpose','sourceSha','claimDigest','accountDigest','pairDigest','baselineInventoryDigest','candidateIdDigests','creationAckDigests','org','candidateNames','notBefore','expiresAt','requestPublicKey','recipientPublicKey'];
const HEADER_FIELDS=['version','kind','activationId','configDigest','requestDigest','contentLength','phase','bootId','issuedAt','nonce'];
const REQUEST_FIELDS=['version','kind','activationId','purpose','sourceSha','claimDigest','accountDigest','pairDigest','configDigest','phase','bootId','knownCandidateIds','creationAckDigests','issuedAt','nonce'];
// Separate exact runner-final protocol. Existing 30s v1 header/body
// and pre/final/cleanup sequence remain untouched. New config mode still
// requires explicitly approved activation; no request signer in the runner.
const RUNNER_FINAL_ENABLED=true;
const CONFIG_FIELDS_V2=['version','kind','activationId','purpose','sourceSha','claimMainSha','claimDigest','targetRunId','accountDigest','pairDigest','baselineInventoryDigest','candidateIdDigests','creationAckDigests','org','candidateNames','notBefore','expiresAt','requestPublicKey','recipientPublicKey'];
const REQUEST_FIELDS_V2=['version','kind','activationId','purpose','sourceSha','claimMainSha','claimDigest','targetRunId','accountDigest','pairDigest','configDigest','phase','bootId','knownCandidateIds','creationAckDigests','priorReceiptDigest','issuedAt','expiresAt','nonce'];
const HEADER_FIELDS_V2=['version','kind','activationId','configDigest','requestDigest','contentLength','phase','bootId','issuedAt','expiresAt','nonce'];
function runnerWindow(r,c,at){
 return positive(r.expiresAt)&&r.expiresAt<=c.expiresAt&&r.expiresAt>at&&r.expiresAt>r.issuedAt&&
  r.expiresAt-r.issuedAt<=300000&&(r.phase==='final'?true:at-r.issuedAt<=MAX_REQUEST_AGE);
}
function parseConfig(raw,env,now){
 must(typeof raw==='string'&&Buffer.byteLength(raw)<=4096);
 const c=JSON.parse(raw),runner=c.version===2&&c.purpose==='runner-final';
 const fields=runner?CONFIG_FIELDS_V2:CONFIG_FIELDS;
 must((runner?RUNNER_FINAL_ENABLED&&env.YTMR_TURSO_V6_METADATA_RUNNER_FINAL_READ==='1':c.version===1)&&exact(c,fields)&&canonical(c,fields)===raw&&c.kind==='ytmr-turso-operator-metadata-v6'&&hex(c.activationId)&&
 c.org===ORG&&same(c.candidateNames,NAMES)&&hex(c.sourceSha,40)&&(runner?c.claimMainSha===env.RENDER_GIT_COMMIT:c.sourceSha===env.RENDER_GIT_COMMIT)&&env.TURSO_ORG_SLUG===ORG&&
 positive(c.notBefore)&&positive(c.expiresAt)&&c.notBefore<=now&&now<c.expiresAt&&c.expiresAt-c.notBefore<=MAX_ACTIVATION_MS&&
 Array.isArray(c.candidateIdDigests)&&c.candidateIdDigests.every(x=>hex(x))&&new Set(c.candidateIdDigests).size===c.candidateIdDigests.length&&Array.isArray(c.creationAckDigests)&&c.creationAckDigests.every(x=>hex(x))&&new Set(c.creationAckDigests).size===c.creationAckDigests.length);
 if(c.purpose==='pre')must(c.claimDigest===null&&c.accountDigest===null&&c.pairDigest===null&&c.baselineInventoryDigest===null&&c.candidateIdDigests.length===0&&c.creationAckDigests.length===0);
 else must((runner?hex(c.claimMainSha,40)&&c.claimMainSha!==c.sourceSha&&positive(c.targetRunId):c.purpose==='final')&&hex(c.claimDigest)&&hex(c.accountDigest)&&hex(c.pairDigest)&&hex(c.baselineInventoryDigest)&&c.candidateIdDigests.length===2&&c.creationAckDigests.length===2);
 return {...c,runner,requestFields:runner?REQUEST_FIELDS_V2:REQUEST_FIELDS,headerFields:runner?HEADER_FIELDS_V2:HEADER_FIELDS,configDigest:H(raw),requestKey:publicKey(c.requestPublicKey,'ed25519'),recipientKey:publicKey(c.recipientPublicKey,'x25519')};
}
function encrypt(receipt,c,requestDigest,r){
 const {publicKey:ephemeral,privateKey}=generateKeyPairSync('x25519');
 const ephemeralKey=Buffer.from(ephemeral.export({type:'spki',format:'der'})).toString('base64url');
 const shared=diffieHellman({privateKey,publicKey:c.recipientKey}),salt=randomBytes(32),iv=randomBytes(12);
 const aad=JSON.stringify(c.runner?['ytmr-turso-operator-metadata-runner-final-response-v6',c.activationId,c.purpose,c.sourceSha,c.claimMainSha,c.claimDigest,c.targetRunId,requestDigest,r.bootId,r.nonce,ephemeralKey]:
  ['ytmr-turso-operator-metadata-response-v6',c.activationId,c.purpose,c.sourceSha,c.claimDigest,requestDigest,ephemeralKey]);
 const key=Buffer.from(hkdfSync('sha256',shared,salt,aad,32));
 try{
  const plaintext=Buffer.from(JSON.stringify(receipt));
  try{
   must(plaintext.length<=MAX_RECEIPT);
   const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(aad));
   const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
   return {version:c.runner?2:1,kind:'ytmr-turso-operator-metadata-sealed-v6',requestDigest,ephemeralKey,salt:salt.toString('base64url'),iv:iv.toString('base64url'),ciphertext:ciphertext.toString('base64url'),tag:cipher.getAuthTag().toString('base64url')};
  }finally{plaintext.fill(0);}
 }finally{shared.fill(0);key.fill(0);}
}
function createTursoOperatorMetadataBridge({env=process.env,clock=Date.now,elapsed=()=>performance.now(),fetchImpl=globalThis.fetch,canOperate=()=>false}={}){
 // No route activation, key parsing, metadata token access, or random identity
 // before the exact dormant opt-in flag + separately authorized config.
 if(env.YTMR_TURSO_V6_METADATA_OWNER_READ!=='1')return Object.freeze({enabled:false,handleRaw:async()=>null});
 let cfg;
 try{cfg=parseConfig(env.YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG,env,clock());}catch{return Object.freeze({enabled:false,handleRaw:async()=>null});}
 const bootId=randomBytes(32).toString('hex'),started=clock(),monoStart=elapsed();
 let health=true,challengeUsed=false,inFlight=false,index=0,previousIds=[],previousAcks=[],lastWall=started,lastMono=monoStart,priorReceiptDigest=null;
 let admissionPending=null,admissionTries=0,windowStart=monoStart,windowCount=0;const admittedNonces=new Set();
 const phases=cfg.runner?['prior','final']:cfg.purpose==='pre'?['before','middle','after']:['final','cleanup'],used=new Set();
 const collector=createOwnerTursoMetadataCollector({env,clock,elapsed,fetchImpl,allowRunnerPrior:cfg.runner});
 const live=()=>{
  try{
   if(!health||canOperate()!==true)return false;
   const t=clock(),m=elapsed();
   if(!positive(t)||t<lastWall||!Number.isFinite(m)||m<lastMono||t>=cfg.expiresAt||m-monoStart>=cfg.expiresAt-started)return health=false;
   lastWall=t;lastMono=m;return true;
  }catch{return health=false;}
 };
 async function handleRaw(raw,{stillConnected=()=>true,trackAuthenticated=task=>task()}={}){
  // All public failures use one fixed opaque HTTP response. Neither provider
  // error body, caller input, key, identity nor metadata enters logs.
  let r,digest,requestMonoDeadline=null;
  const connected=()=>{try{return stillConnected()===true;}catch{return false;}};
  const active=()=>connected()&&live()&&(!cfg.runner||!r||clock()<r.expiresAt&&(requestMonoDeadline===null||lastMono<requestMonoDeadline));
  if(!active()||typeof raw!=='string'||Buffer.byteLength(raw)>MAX_REQUEST||inFlight)return null;
  try{
   const b=JSON.parse(raw);must(exact(b,['request','signature'])&&JSON.stringify(b)===raw);
   r=b.request;must(exact(r,cfg.requestFields)&&canonical(r,cfg.requestFields)===JSON.stringify(r)&&r.version===cfg.version&&r.kind==='ytmr-turso-operator-metadata-request-v6'&&
    r.activationId===cfg.activationId&&r.purpose===cfg.purpose&&r.sourceSha===cfg.sourceSha&&r.claimDigest===cfg.claimDigest&&(!cfg.runner||r.claimMainSha===cfg.claimMainSha&&r.targetRunId===cfg.targetRunId)&&r.accountDigest===cfg.accountDigest&&r.pairDigest===cfg.pairDigest&&r.configDigest===cfg.configDigest&&
    positive(r.issuedAt)&&r.issuedAt>=cfg.notBefore&&r.issuedAt<=lastWall&&(cfg.runner?runnerWindow(r,cfg,lastWall):lastWall-r.issuedAt<=MAX_REQUEST_AGE)&&hex(r.nonce)&&!used.has(r.nonce)&&
    Array.isArray(r.knownCandidateIds)&&r.knownCandidateIds.every(x=>hex(x))&&new Set(r.knownCandidateIds).size===r.knownCandidateIds.length&&
    Array.isArray(r.creationAckDigests)&&r.creationAckDigests.every(x=>hex(x))&&new Set(r.creationAckDigests).size===r.creationAckDigests.length);
   const payload=Buffer.from(canonical(r,cfg.requestFields)),signature=bytes(b.signature,64);
   must(signature.length===64&&verify(null,payload,cfg.requestKey,signature));digest=H(raw);
   if(cfg.runner){must(r.phase==='final'?hex(priorReceiptDigest)&&r.priorReceiptDigest===priorReceiptDigest:r.priorReceiptDigest===null);requestMonoDeadline=lastMono+(r.expiresAt-lastWall);}
   if(r.phase==='challenge'){
    must(!challengeUsed&&r.bootId===null&&r.knownCandidateIds.length===0&&r.creationAckDigests.length===0);
    // Challenge alone is not a provider call. The operator MUST never
    // re-handshake after a restart/uncertain response in the same activation.
    challengeUsed=true;used.add(r.nonce);
    return encrypt({version:cfg.version,kind:'ytmr-turso-operator-metadata-challenge-v6',activationId:cfg.activationId,sourceSha:cfg.sourceSha,
     ...(cfg.runner?{claimMainSha:cfg.claimMainSha,claimDigest:cfg.claimDigest,targetRunId:cfg.targetRunId,requestDigest:digest,nonce:r.nonce}:{}),bootId,expiresAt:cfg.expiresAt,providerPermit:false},cfg,digest,r);
   }
   must(challengeUsed&&r.bootId===bootId&&r.phase===phases[index]&&used.size<=phases.length);
   if(cfg.purpose==='pre'){
    // The new DB ID is not invented before provider acknowledgement. The
    // operator binds the actual creation acknowledgements separately; known
    // earlier IDs must match, then this exact GET receipt supplies new IDs.
    must(same(r.knownCandidateIds,previousIds)&&r.creationAckDigests.length===index&&same(r.creationAckDigests.slice(0,previousAcks.length),previousAcks));
   }else must(same(r.knownCandidateIds,cfg.candidateIdDigests)&&same(r.creationAckDigests,cfg.creationAckDigests));
  }catch{return null;}
  inFlight=true;used.add(r.nonce);index++;
  // Track relay work only after both complete-body authentication and phase
  // validation. An invalid request or slow body cannot extend the drain.
  try{return await trackAuthenticated(async()=>{
  try{
   const observation=await collector.observe({phase:r.phase,stillOwner:active});
   if(observation.status!=='metadata_verified'){
    // Authenticated requester learns only a fixed failure classification, not
    // raw provider response/error. The activation then becomes spent.
    must(active());health=false;
    return encrypt({version:cfg.version,kind:'ytmr-turso-operator-metadata-receipt-v6',activationId:cfg.activationId,sourceSha:cfg.sourceSha,...(cfg.runner?{claimMainSha:cfg.claimMainSha,claimDigest:cfg.claimDigest,targetRunId:cfg.targetRunId}:{}),bootId,requestDigest:digest,...(cfg.runner?{nonce:r.nonce,priorReceiptDigest:r.priorReceiptDigest}:{}),
      creationAckDigests:[...r.creationAckDigests],observation,providerPermit:false},cfg,digest,r);
   }
   must(active());
   const ids=observation.candidates.map(x=>H(x.id));
   must(r.phase==='cleanup'?ids.length===0:same(ids.slice(0,r.knownCandidateIds.length),r.knownCandidateIds));
   if((cfg.purpose==='final'||cfg.runner)&&(r.phase==='final'||cfg.runner&&r.phase==='prior')){
    const pair=H(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v6',observation.accountUuid,...observation.candidates.map(x=>x.id).sort()]));
    must(H(observation.accountUuid)===cfg.accountDigest&&pair===cfg.pairDigest&&same(ids,cfg.candidateIdDigests)&&H(JSON.stringify(observation.inventory.filter(x=>!ids.includes(x.idDigest))))===cfg.baselineInventoryDigest);
   }else if(r.phase==='cleanup'){
    must(H(observation.accountUuid)===cfg.accountDigest&&H(JSON.stringify(observation.inventory))===cfg.baselineInventoryDigest&&ids.length===0);
   }
   previousIds=ids;previousAcks=[...r.creationAckDigests];
   const receipt={version:cfg.version,kind:'ytmr-turso-operator-metadata-receipt-v6',activationId:cfg.activationId,sourceSha:cfg.sourceSha,...(cfg.runner?{claimMainSha:cfg.claimMainSha,claimDigest:cfg.claimDigest,targetRunId:cfg.targetRunId}:{}),bootId,requestDigest:digest,...(cfg.runner?{nonce:r.nonce,priorReceiptDigest:r.priorReceiptDigest}:{}),
    creationAckDigests:[...r.creationAckDigests],observation,providerPermit:false};
   if(cfg.runner&&r.phase==='prior'){must(priorReceiptDigest===null);priorReceiptDigest=H(JSON.stringify(receipt));}
   const response=encrypt(receipt,cfg,digest,r);
   must(active());if(index===phases.length)health=false;return response;
  }catch{health=false;return null;}
  });}catch{health=false;return null;}
  finally{inFlight=false;}
 }
 // Bounded pre-body admission: reject invalid clients before installing any
 // data listeners. One signed body at a time; at most 6 header verifications
 // per monotonic 5s window and 48 total per temporary activation. No IP or
 // arbitrary caller identifiers retained. A failed signed body is terminal.
 function admitHeader(value,length){
  if(!live()||inFlight||admissionPending||typeof value!=='string'||value.length>MAX_ADMISSION_BYTES*2||!positive(length)||length>MAX_REQUEST)return null;
  if(lastMono-windowStart>=ADMISSION_WINDOW_MS){windowStart=lastMono;windowCount=0;}
  if(windowCount>=ADMISSION_PER_WINDOW||admissionTries>=MAX_ADMISSION_TRIES)return null;
  windowCount++;admissionTries++;
  try{
   const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes(value,MAX_ADMISSION_BYTES));
   const b=JSON.parse(raw);must(exact(b,['admission','signature'])&&JSON.stringify(b)===raw);
   const a=b.admission;must(exact(a,cfg.headerFields)&&canonical(a,cfg.headerFields)===JSON.stringify(a)&&a.version===cfg.version&&a.kind==='ytmr-turso-operator-metadata-http-admission-v6'&&
    a.activationId===cfg.activationId&&a.configDigest===cfg.configDigest&&hex(a.requestDigest)&&a.contentLength===length&&positive(a.issuedAt)&&
    a.issuedAt>=cfg.notBefore&&a.issuedAt<=lastWall&&(cfg.runner?runnerWindow(a,cfg,lastWall):lastWall-a.issuedAt<=MAX_REQUEST_AGE)&&hex(a.nonce)&&!used.has(a.nonce)&&!admittedNonces.has(a.nonce));
   if(a.phase==='challenge')must(!challengeUsed&&a.bootId===null);
   else must(challengeUsed&&a.bootId===bootId&&a.phase===phases[index]);
   const signature=bytes(b.signature,64);must(signature.length===64&&verify(null,Buffer.from(canonical(a,cfg.headerFields)),cfg.requestKey,signature));
   must(admittedNonces.size<=phases.length);admittedNonces.add(a.nonce);
   const permit=Object.freeze({});admissionPending={permit,request:a};return permit;
  }catch{return null;}
 }
 function abandonAdmission(permit){
  if(admissionPending?.permit===permit){admissionPending=null;health=false;}
 }
 async function handleAdmitted(permit,raw,options){
  if(admissionPending?.permit!==permit)return null;
  const a=admissionPending.request;
  try{
   must(typeof raw==='string'&&Buffer.byteLength(raw)===a.contentLength&&H(raw)===a.requestDigest);
   const r=JSON.parse(raw).request;
   must(r?.phase===a.phase&&r.bootId===a.bootId&&r.issuedAt===a.issuedAt&&r.nonce===a.nonce&&(!cfg.runner||r.expiresAt===a.expiresAt));
   const out=await handleRaw(raw,options);if(!out)health=false;return out;
  }catch{health=false;return null;}
  finally{if(admissionPending?.permit===permit)admissionPending=null;}
 }
 return Object.freeze({enabled:true,handleRaw,admitHeader,abandonAdmission,handleAdmitted});
}
function serveOperatorMetadataV6(req,res,bridge,securityHeaders,trackAuthenticated=task=>task()){
 return new Promise(resolve=>{
 let settled=false,permit=null;
 const finish=()=>{if(!settled){settled=true;resolve();}};
 const abandon=()=>{if(permit){bridge.abandonAdmission(permit);permit=null;}};
 const deny=()=>{abandon();try{if(!res.headersSent&&!res.destroyed){res.shouldKeepAlive=false;res.writeHead(404,{...securityHeaders,'Content-Type':'text/plain','Cache-Control':'no-store','Connection':'close'});res.end('Not found');}}finally{finish();}};
 // Exact path/headers before admission. No query, GET, form, arbitrary
 // payload, CORS, chunked/compressed body or normal auth override.
 if(req.url!==PATH||req.method!=='POST'||!bridge.enabled||req.headers['content-type']!=='application/json'||req.headers['x-forwarded-proto']!=='https'||req.headers['transfer-encoding']!==undefined||req.headers['content-encoding']!==undefined)return deny();
 const len=req.headers['content-length'];
 if(typeof len!=='string'||!/^[1-9][0-9]{0,3}$/.test(len)||Number(len)>MAX_REQUEST)return deny();
 // Authenticate a separately signed, exact body/length/phase/boot commitment
 // before consuming a body or tracking relay work. Public signatures alone
 // never authorize a different body or replay.
 permit=bridge.admitHeader(req.headers[ADMISSION_HEADER],Number(len));if(!permit)return deny();
 let n=0,chunks=[],done=false;
 const timeout=setTimeout(()=>{done=true;chunks=[];deny();},3000);timeout.unref?.();
 const clear=()=>{clearTimeout(timeout);};
 req.on('aborted',()=>{done=true;chunks=[];clear();abandon();finish();});
 req.on('error',()=>{done=true;chunks=[];clear();deny();});
 res.once?.('close',()=>{if(!settled){done=true;chunks=[];clear();abandon();finish();}});
 req.on('data',chunk=>{if(done)return;n+=chunk.length;if(n>Number(len)){done=true;chunks=[];clear();deny();return;}chunks.push(chunk);});
 req.on('end',()=>{
  if(done)return;done=true;clear();
  if(n!==Number(len)||res.destroyed)return deny();
  let raw;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));}catch{return deny();}finally{chunks=[];}
  void bridge.handleAdmitted(permit,raw,{stillConnected:()=>!req.aborted&&!res.destroyed,trackAuthenticated}).then(sealed=>{
   permit=null;
   if(!sealed||res.destroyed||res.headersSent)return deny();
   res.writeHead(200,{...securityHeaders,'Content-Type':'application/json','Cache-Control':'no-store'});
   res.end(JSON.stringify(sealed));finish();
  }).catch(deny);
 });
 });
}
module.exports={operatorMetadataPathV6:PATH,operatorMetadataAdmissionHeaderV6:ADMISSION_HEADER,createTursoOperatorMetadataBridge,serveOperatorMetadataV6};
