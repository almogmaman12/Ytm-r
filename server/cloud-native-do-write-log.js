'use strict';
// Staged native DO application-log transport. It cannot elect/issue grants,
// provision, seed, alter data-plane authority, or send a production ACK.
const crypto=require('node:crypto');
const {isNativeWriteLogSlot,nativeWriteLogKeyDigest}=require('./cloud-native-write-log-protocol');
const PATH='/v1/native-independent-application-log',MAX_BODY=224*1024;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const unavailable=()=>Error('Native DO application log unavailable');
const conflict=()=>Object.assign(Error('Native DO application log conflict'),{code:'NATIVE_WRITE_LOG_CONFLICT'});
const logs=new WeakSet(),admissions=new WeakMap();
const isNativeDoWriteLog=x=>logs.has(x),nativeDoWriteLogAdmission=x=>admissions.get(x)?.slot.operation.type==='alert-mark-read'?admissions.get(x):null;
const authorityFields=['namespace','generation','deploymentDigest','objectId','genesisDigest','endpointDigest','verifierDigest','floorVerifierDigest','budgetDigest'];
const json=(x,fields)=>JSON.stringify(Object.fromEntries(fields.map(k=>[k,x[k]])));
function nativeDoAppendSubject(slot,authorityHeadDigest,expectedHead,record){
 if(!isNativeWriteLogSlot(slot)||!hex(authorityHeadDigest))throw unavailable();
 const pointer=h=>{const v=slot.validateHead(h);return {index:v.index,authorityDigest:v.authorityDigest,headDigest:v.headDigest};};
 return sha(JSON.stringify({kind:'native-app-log-append-proof-v1',grantSubjectDigest:slot.grantSubjectDigest,authorityHeadDigest,expectedHead:pointer(expectedHead),record:pointer(record)}));
}
function canonical(raw,max=MAX_BODY){if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw unavailable();let v;try{v=JSON.parse(raw);}catch{throw unavailable();}if(JSON.stringify(v)!==raw)throw unavailable();return v;}
function keyOf(pem,fingerprint){try{const k=crypto.createPublicKey(pem);if(k.type!=='public'||k.asymmetricKeyType!=='ed25519'||k.export({type:'spki',format:'pem'})!==pem||sha(k.export({type:'spki',format:'der'}))!==fingerprint)throw unavailable();return k;}catch{throw unavailable();}}
function signed(envelope,key,fields){
 if(!exact(envelope,['body','signature'])||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw unavailable();
 const v=canonical(envelope.body,4096),sig=Buffer.from(envelope.signature,'base64url');
 if(!exact(v,fields)||json(v,fields)!==envelope.body||sig.length!==64||sig.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(envelope.body),key,sig))throw unavailable();
 return v;
}
const fresh=(v,at,max)=>[v.issuedAt,v.expiresAt,at].every(Number.isSafeInteger)&&v.issuedAt>0&&v.issuedAt<=at&&at<v.expiresAt&&v.expiresAt-v.issuedAt<=max;
function authorityFloorProof(envelope,key,pinDigest,at){
 const v=signed(envelope,key,['version','kind','pinDigest','sequence','digest','restoreControlDigest','issuedAt','expiresAt']);
 if(v.version!==1||v.kind!=='native-authority-external-floor-v1'||v.pinDigest!==pinDigest||typeof v.sequence!=='string'||!/^[1-9][0-9]{0,3}$/.test(v.sequence)||Number(v.sequence)>8192||!hex(v.digest)||!hex(v.restoreControlDigest)||!fresh(v,at,60000))throw unavailable();
 return Object.freeze({sequence:v.sequence,digest:v.digest});
}
function appendProof(envelope,key,subject,at){
 const v=signed(envelope,key,['version','kind','subjectDigest','issuedAt','expiresAt']);
 if(v.version!==1||v.kind!=='native-app-log-append-proof-v1'||v.subjectDigest!==subject||!fresh(v,at,300000))throw unavailable();
}
const mac=(key,parts)=>crypto.createHmac('sha256',key).update(parts.join('\n')).digest('hex');
const macEqual=(a,b)=>hex(a)&&hex(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const family=(role,direction)=>'ytmr-native-app-log-'+role+'-'+direction+'-v1';
const boundedCall=async(fn,args)=>{const controller=new AbortController();let timer;try{return await Promise.race([Promise.resolve().then(()=>fn(Object.freeze({...args,signal:controller.signal}))),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(unavailable());},5000);})]);}finally{clearTimeout(timer);}};
async function readBody(r){const reader=r.body?.getReader();if(!reader)throw unavailable();let size=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw unavailable();}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));}
// Exact pin fields and key derivation shared with the native Worker contract.
// No arbitrary caller-supplied URL or provider selector can bypass these.
const appFields=['version','authorityPinDigest','namespace','generation','journalResourceDigest','journalKeyDigest','grantVerifierDigest','ownerResources','authorityReserveRequests'];
const owners=['Neon','Supabase','Cloudflare D1','Turso'];
function createNativeDoWriteLog({slot,payloadStore,endpointUrl,authorityPin,appPin,readKey,appendKey,authorityFloor,retainedLatestHead,readExternalAuthorityFloorProof,readLatestPinProof,readAppendProof,verificationKey,floorVerificationKey,reserve,fetchImpl=globalThis.fetch,now=Date.now,nonceFactory=()=>crypto.randomBytes(32).toString('hex')}={}){
 let url;try{url=new URL(endpointUrl);}catch{throw unavailable();}
 if(!isNativeWriteLogSlot(slot)||slot.binding.journalDomain!=='Cloudflare DO'||!slot.opaqueBinding||url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!==PATH||url.search||url.hash||url.href!==endpointUrl||
    !exact(authorityPin,authorityFields)||!authorityFields.every(k=>hex(authorityPin[k]))||!exact(appPin,appFields)||appPin.version!==1||!appFields.filter(k=>!['version','ownerResources','authorityReserveRequests'].includes(k)).every(k=>hex(appPin[k]))||!Number.isSafeInteger(appPin.authorityReserveRequests)||appPin.authorityReserveRequests<4||appPin.authorityReserveRequests>100||
    !exact(appPin.ownerResources,['Neon','Supabase','Cloudflare D1','Turso'])||!Object.values(appPin.ownerResources).every(v=>hex(v)&&v!==appPin.journalResourceDigest)||new Set(Object.values(appPin.ownerResources)).size!==4||!hex(readKey)||!hex(appendKey)||readKey===appendKey||
    !exact(authorityFloor,['sequence','digest'])||typeof authorityFloor.sequence!=='string'||!/^[1-9][0-9]{0,3}$/.test(authorityFloor.sequence)||Number(authorityFloor.sequence)>8192||!hex(authorityFloor.digest)||
    ![readExternalAuthorityFloorProof,readLatestPinProof,readAppendProof,reserve,fetchImpl,now,nonceFactory].every(fn=>typeof fn==='function'))throw unavailable();
 const ap=JSON.parse(json(authorityPin,authorityFields)),pinDigest=sha(JSON.stringify(ap)),p=JSON.parse(json({...appPin,ownerResources:Object.fromEntries(owners.map(k=>[k,appPin.ownerResources[k]]))},appFields)),appPinDigest=sha(JSON.stringify(p)),b=slot.binding;
 const authorityUrl=new URL(url.href);authorityUrl.pathname='/v1/native-independent-authority';
 if(p.namespace!==slot.namespace||p.generation!==b.generation||p.authorityPinDigest!==pinDigest||ap.endpointDigest!==sha(authorityUrl.href)||
    p.grantVerifierDigest!==slot.verificationKeyDigest||p.journalResourceDigest!==b.journalResourceDigest||p.journalResourceDigest!==sha(JSON.stringify(['ytmr-native-do-app-log-resource-v1',ap.objectId,ap.generation,ap.deploymentDigest]))||p.journalKeyDigest!==b.journalKeyDigest||
    p.ownerResources[b.ownerProvider]!==b.ownerResourceDigest||ap.generation!==b.generation||ap.deploymentDigest!==b.deploymentDigest||[ap.floorVerifierDigest,ap.verifierDigest].includes(p.grantVerifierDigest)||
    [readKey,appendKey].some(k=>Object.values(p).includes(k)||Object.values(ap).includes(k)||Object.values(p.ownerResources).includes(k)||nativeWriteLogKeyDigest(k)===b.journalKeyDigest))throw unavailable();
 const verifier=keyOf(verificationKey,p.grantVerifierDigest),floorVerifier=keyOf(floorVerificationKey,ap.floorVerifierDigest);
 const floor=slot.floor,initialPin=slot.validateHead(retainedLatestHead),fixedAuthority=Object.freeze({sequence:authorityFloor.sequence,digest:authorityFloor.digest});
 if(![floor.index,slot.indices.intent,slot.indices.result].includes(initialPin.index)||initialPin.index===floor.index&&!equal(initialPin,floor))throw conflict();
 let tail=Promise.resolve(),poison=false,seenIntent=null,seenResult=null,retained=initialPin,intentAttempted=false,resultAttempted=false,clockFloor=now();
 if(!Number.isSafeInteger(clockFloor)||clockFloor<=0)throw unavailable();
 const time=()=>{const at=now();if(!Number.isSafeInteger(at)||at<clockFloor){poison=true;throw unavailable();}clockFloor=at;return at;};
 const serial=fn=>{const p=tail.then(async()=>{if(poison)throw conflict();try{return await fn();}catch(e){if(e?.code==='NATIVE_WRITE_LOG_CONFLICT')poison=true;throw e;}});tail=p.catch(()=>{});return p;};
 const k=(root,role,kind)=>Buffer.from(crypto.hkdfSync('sha256',Buffer.from(root,'hex'),Buffer.from(ap.namespace,'hex'),family(role,kind)+'\n'+pinDigest+'\n'+appPinDigest,32));
 const parts=(role,kind,nonce,stamp,body)=>[family(role,kind),pinDigest,appPinDigest,'POST',PATH,nonce,stamp,sha(body)];
 const state=(heads,pin)=>{
  if(!Array.isArray(heads)||heads.length<1||heads.length>3||!equal(slot.validateHead(heads[0]),floor))throw conflict();
  const all=heads.map(slot.validateHead),found=all.find(h=>h.index===pin.index);
  if(!found||!equal(found,pin)||seenIntent&&(!all[1]||!equal(seenIntent,all[1]))||seenResult&&(!all[2]||!equal(seenResult,all[2])))throw conflict();
  if(all[1]){slot.decodeIntent(all[1]);seenIntent=all[1];}
  if(all[2]){slot.decodeResult(all[2],all[1]);seenResult=all[2];}
  if(all[2])return Object.freeze({state:'result',head:all[2],intentHead:all[1],resultHead:all[2]});
  if(all[1])return Object.freeze({state:'intent',head:all[1],intentHead:all[1]});
  return Object.freeze({state:'floor',head:floor});
 };
 async function pins(op,expectedHead=null){
  const proof=structuredClone(await boundedCall(readExternalAuthorityFloorProof,{minimumFloor:fixedAuthority,pinDigest,appPinDigest}));
  const actual=authorityFloorProof(proof,floorVerifier,pinDigest,time());
  if(!equal(actual,fixedAuthority))throw conflict();
  const latest=structuredClone(await boundedCall(readLatestPinProof,{namespace:slot.namespace,generation:b.generation,minimumHead:retained,observedHead:seenResult??seenIntent??floor,grantSubjectDigest:slot.grantSubjectDigest,appPinDigest}));
  if(!exact(latest,['head','proof']))throw unavailable();
  const latestHead=slot.validateHead(latest.head);
  if(BigInt(latestHead.index)<BigInt(retained.index)||latestHead.index===retained.index&&!equal(latestHead,retained))throw conflict();
  slot.verifyLatestPin(latestHead,latest.proof);
  const body=canonical(latest.proof.body,4096);
  if(!fresh(body,time(),300000))throw unavailable();
  if(op==='append'&&!equal(latestHead,expectedHead))throw unavailable();
  retained=latestHead;
  return {authorityFloor:actual,authorityFloorProof:proof,latestHead,latestPinProof:latest.proof};
 }
 async function send(op,fields={}){
  const isAppend=op==='append',role=isAppend?'append':'read',root=isAppend?appendKey:readKey;
  const current=await pins(op,fields.expectedHead);
  let signedAppend;
  if(isAppend){
   if(!slot.current())throw unavailable();
   const subjectDigest=nativeDoAppendSubject(slot,fixedAuthority.digest,fields.expectedHead,fields.record);
   signedAppend=structuredClone(await boundedCall(readAppendProof,{subjectDigest,authorityHeadDigest:fixedAuthority.digest,grantSubjectDigest:slot.grantSubjectDigest,expectedHead:fields.expectedHead,record:fields.record,appPinDigest}));
   appendProof(signedAppend,verifier,subjectDigest,time());
  }
  const raw=JSON.stringify({version:1,pinDigest,appPinDigest,authorityFloor:current.authorityFloor,authorityFloorProof:current.authorityFloorProof,op,binding:slot.opaqueBinding,retainedHead:floor,grantProof:slot.grantProof,latestHead:current.latestHead,latestPinProof:current.latestPinProof,...fields,...(isAppend?{appendProof:signedAppend}:{})});
  if(Buffer.byteLength(raw)>MAX_BODY)throw unavailable();
  if(await boundedCall(reserve,{kind:op,provider:'Cloudflare DO',resourceDigest:b.journalResourceDigest,maxRequests:1,maxReadRows:4096,maxWriteRows:64,maxRequestBytes:MAX_BODY,maxDurationMs:5000})!==true)throw unavailable();
  const nonce=nonceFactory(),stamp=String(time());
  if(!hex(nonce)||!/^\d{13}$/.test(stamp)||isAppend&&!slot.current())throw unavailable();
  if(isAppend){
   const kind=fields.record.index===slot.indices.intent?'intent':'result';
   if(kind==='intent'?intentAttempted:resultAttempted)throw unavailable();
   if(kind==='intent')intentAttempted=true;else resultAttempted=true;
  }
  const response=await fetchImpl(endpointUrl,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
   headers:{'Content-Type':'application/json','x-app-log-role':role,'x-app-log-nonce':nonce,'x-app-log-timestamp':stamp,'x-app-log-signature':mac(k(root,role,'request'),parts(role,'request',nonce,stamp,raw))},body:raw});
  if(response.status!==200||response.redirected)throw unavailable();
  const responseRaw=await readBody(response);
  if(!macEqual(response.headers.get('x-app-log-signature'),mac(k(root,role,'response'),parts(role,'response',nonce,'200',responseRaw))))throw unavailable();
  const v=canonical(responseRaw);
  if(!exact(v,['version','pinDigest','appPinDigest','role','op','nonce','authorityFloor','changed','heads','globalHead','latestConfirmed','productionEligible','authorityGranted','applicationAck'])||
     v.version!==1||v.pinDigest!==pinDigest||v.appPinDigest!==appPinDigest||v.role!==role||v.op!==op||v.nonce!==nonce||!equal(v.authorityFloor,current.authorityFloor)||
     typeof v.changed!=='boolean'||typeof v.latestConfirmed!=='boolean'||!isAppend&&v.changed||v.productionEligible!==false||v.authorityGranted!==false||v.applicationAck!==false)throw unavailable();
  const at=time();authorityFloorProof(current.authorityFloorProof,floorVerifier,pinDigest,at);if(!fresh(canonical(current.latestPinProof.body,4096),at,300000))throw unavailable();
  const observed=state(v.heads,current.latestHead);
  const pointer=Object.fromEntries(['index','authorityDigest','headDigest'].map(k=>[k,observed.head[k]]));
  if(!equal(v.globalHead,pointer)||v.latestConfirmed!==equal(observed.head,current.latestHead))throw conflict();
  if(isAppend&&v.changed&&!equal(fields.record.index===slot.indices.intent?observed.intentHead:observed.resultHead,fields.record))throw conflict();
  return {observed,pinned:v.latestConfirmed};
 }
 async function read(){return send('readSlot');}
 const readSlot=()=>serial(async()=>Object.freeze((await read()).observed));
 function admission(actual){
  if(!slot.current()||actual.observed.state!=='intent'||!actual.pinned)throw unavailable();
  const value=Object.freeze({mode:'staged_native_do_app_log_intent',intentHeadDigest:actual.observed.intentHead.headDigest,productionEligible:false,authorityGranted:false,applicationAck:false});
  admissions.set(value,Object.freeze({slot,intentHead:actual.observed.intentHead,log:api}));return value;
 }
 async function admit(){return serial(async()=>{
  if(slot.retainPayload)await slot.retainPayload(payloadStore);
  let actual=await read();
  if(actual.observed.state==='floor'){if(!actual.pinned)throw unavailable();await send('append',{expectedHead:floor,record:slot.buildIntent()});actual=await read();}
  if(!actual.pinned)throw unavailable();
  if(actual.observed.state==='result')return actual.observed;
  return Object.freeze({...actual.observed,admission:admission(actual)});
 });}
 async function finalize(admitted,native){return serial(async()=>{
  const a=admissions.get(admitted);
  if(!a||a.log!==api||a.slot!==slot||!slot.current())throw unavailable();
  let actual=await read();
  if(!actual.pinned||!equal(actual.observed.intentHead,a.intentHead))throw unavailable();
  if(actual.observed.state==='result'){
   if(!equal(slot.decodeResult(actual.observed.resultHead,a.intentHead).nativeResult,native))throw conflict();return actual.observed;
  }
  if(actual.observed.state!=='intent')throw conflict();
  const result=slot.buildResult(a.intentHead,native);
  await send('append',{expectedHead:a.intentHead,record:result});actual=await read();
  if(!actual.pinned||actual.observed.state!=='result'||!equal(actual.observed.resultHead,result))throw unavailable();
  return actual.observed;
 });}
 const confirmResult=()=>serial(async()=>{
  const actual=await read();
  if(!actual.pinned||actual.observed.state!=='result'||!slot.current())throw unavailable();
  return actual.observed;
 });
 const api=Object.freeze({slot,confirmResult,authorityNamespace:ap.namespace,readSlot,admit,finalize,mode:'staged_native_do_app_log',productionEligible:false,authorityGranted:false,applicationAck:false,independentAuthorityActivated:false});
 logs.add(api);return api;
}
module.exports={createNativeDoWriteLog,isNativeDoWriteLog,nativeDoWriteLogAdmission,nativeDoAppendSubject};
