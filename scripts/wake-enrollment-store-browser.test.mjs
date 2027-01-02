// Real Chromium IndexedDB durability/concurrency test on the actual staged
// extension implementation. No provider or physical device is contacted.
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
function block(source){const a=source.indexOf('// Real staged per-installation durable enrollment/nonce store.'),b=source.indexOf('// Default-off integration seam for a future independent wake transport.',a);assert(a>=0&&b>a);return source.slice(a,b);}
const canonical=block(await readFile(join(root,'extension/background.js'),'utf8'));
assert.equal(block(await readFile(join(root,'server/basic-extension/background.js'),'utf8')),canonical);
const fixture=`
(async()=>{
 const check=(condition,why)=>{if(!condition)throw Error(why);};
 let calls=0,active=true,phaseDeny=null,at=1000000;
 const opts={enabled:true,verifyCurrentAuthority:async p=>{calls++;return active&&p.phase!==phaseDeny;},clock:()=>at};
 const off=createAgentWakeEnrollmentStore({enabled:false,dbFactory:{open(){throw Error('disabled touched storage');}},verifyCurrentAuthority:()=>{throw Error('disabled touched auth');}});
 check(!await off.installVerified({})&&!await off.readCurrentEnrollment('a'.repeat(64))&&!await off.claimDurably({})&&!await off.revoke(),'default-off');
 check(calls===0,'unexpected notice authority');
 const enrollment={scope:'a'.repeat(32),instance:'b'.repeat(32),role:'agent',grantId:'c'.repeat(32),generation:1,issuedAt:999000,expiresAt:1200000,publicKey:'04'+'d'.repeat(128)};
 const pin={binding:'e'.repeat(64),enrollment,qualificationDigest:'f'.repeat(64),qualificationExpiresAt:1200000,consentGeneration:1};
 // The existing public-enrollment store needs its own durable pre-init
 // tombstone, not just the separate possession-key store.
 let enteredEnrollment,resumeEnrollment;
 const enrolledWait=new Promise(resolve=>{enteredEnrollment=resolve;}),enrollmentResume=new Promise(resolve=>{resumeEnrollment=resolve;});
 const enrollmentRaceFactory={open(name,version){return indexedDB.open(name+'-enrollment-race-test',version);}};
 const enrollmentRacing=createAgentWakeEnrollmentStore({...opts,dbFactory:enrollmentRaceFactory,verifyCurrentAuthority:async p=>{
   if(p.phase==='install'){enteredEnrollment();await enrollmentResume;}return true;
 }});
 const enrollmentOther=createAgentWakeEnrollmentStore({...opts,dbFactory:enrollmentRaceFactory});
 const pendingEnrollment=enrollmentRacing.installVerified(pin);await enrolledWait;
 check(await enrollmentOther.revoke(),'public enrollment pre-init revoke');
 resumeEnrollment();check(!await pendingEnrollment&&!await enrollmentOther.installVerified(pin),'public enrollment install raced committed revoke');
 check(await enrollmentOther.revoke(),'public enrollment pre-init tombstone idempotent');
 const a=createAgentWakeEnrollmentStore(opts),b=createAgentWakeEnrollmentStore(opts);
 check(await a.readCurrentEnrollment(pin.binding)===null,'absent enrollment');
 active=false;check(!await a.installVerified(pin),'unverified install');active=true;
 check(await a.installVerified(pin),'qualified install');
 check((await b.readCurrentEnrollment(pin.binding))?.enrollment.generation===1,'durable read from independent instance');
 check(await a.readCurrentEnrollment('0'.repeat(64))===null,'wrong local credential binding');
 const c={binding:pin.binding,enrollment,nonce:'1'.repeat(32),issuedAt:999500,expiresAt:1100000,observedAt:at};
 const results=await Promise.all([a.claimDurably(c),b.claimDurably(c)]);
 check(results.filter(Boolean).length===1,'concurrent exactly one durable claim');
 check(!await createAgentWakeEnrollmentStore(opts).claimDurably(c),'persistent replay');
 check(!await a.installVerified(pin),'no duplicate reinstallation/reset');
 const next={...c,nonce:'2'.repeat(32)};
 phaseDeny='claimed';check(!await a.claimDurably(next),'postcommit authorization denied');phaseDeny=null;
 check(!await b.claimDurably(next),'lost authorization must leave nonce consumed');
 at=999999;check(!await a.readCurrentEnrollment(pin.binding)&&!await a.claimDurably({...c,nonce:'3'.repeat(32),observedAt:at}),'rollback denied');
 at=1000001;active=false;check(!await a.readCurrentEnrollment(pin.binding)&&!await a.claimDurably({...c,nonce:'3'.repeat(32)}),'revoked authority');active=true;
 check(await a.revoke(),'local revoke');check(!await b.readCurrentEnrollment(pin.binding),'revoke retained');
 const upgraded={...pin,enrollment:{...enrollment,generation:2,grantId:'4'.repeat(32)},consentGeneration:2};
 check(await a.installVerified(upgraded),'fresh verified generation');
 check(!await b.claimDurably(c),'prior generation denied');
 // Persist exact next-generation state and a consumed nonce across a real
 // browser process restart, not only a second JavaScript object.
 const persisted={...c,enrollment:upgraded.enrollment,nonce:'5'.repeat(32),observedAt:at};
 check(await a.claimDurably(persisted),'persisted claim before process restart');
 // Real non-exportable P-256 possession key, independent of the public
 // grant/nonce store. Prove exact protocol signature compatibility.
 let deviceAt=1000000,deviceAllowed=true,devicePhaseDeny=null,deviceCalls=0;
 const deviceOpts={enabled:true,verifyCurrentAuthority:async p=>{deviceCalls++;return deviceAllowed&&p.phase!==devicePhaseDeny;},clock:()=>deviceAt};
 const disabled=createAgentWakeDeviceKeyStore({enabled:false,dbFactory:{open(){throw Error('disabled key touched storage');}},verifyCurrentAuthority:()=>{throw Error('disabled key touched auth');}});
 check(!await disabled.prepare({})&&!await disabled.signEnrollment({},{} ,'',0)&&!await disabled.signAttachment({},{} ,'',0)&&!await disabled.revoke(),'key default off');
 const hx=v=>Array.from(new Uint8Array(v),x=>x.toString(16).padStart(2,'0')).join('');
 const unhex=v=>Uint8Array.from(v.match(/../g),x=>parseInt(x,16));
 const encode=v=>new TextEncoder().encode(JSON.stringify(v));
 const kp=async()=>{const p=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);return {...p,raw:hx(await crypto.subtle.exportKey('raw',p.publicKey))};};
 const issuer=await kp(),broker=await kp(),deviceContext={binding:'a'.repeat(64),scope:'1'.repeat(32),instance:'2'.repeat(32),ownerScope:'3'.repeat(32),brokerOrigin:'https://synthetic-broker.example',issuerPublicKey:issuer.raw,brokerPublicKey:broker.raw};
 const deviceA=createAgentWakeDeviceKeyStore(deviceOpts),deviceB=createAgentWakeDeviceKeyStore(deviceOpts);
 deviceAllowed=false;check(!await deviceA.prepare(deviceContext),'denied key creation');deviceAllowed=true;
 devicePhaseDeny='prepare_new';check(!await deviceA.prepare(deviceContext),'unverified fresh identity floor denied');devicePhaseDeny=null;
 // A successful revoke racing an in-flight first key preparation must
 // leave an independent tombstone before the pending preparation resumes.
 let resumePrepare,enteredPrepare;
 const entered=new Promise(resolve=>{enteredPrepare=resolve;}),resume=new Promise(resolve=>{resumePrepare=resolve;});
 const raceFactory={open(name,version){return indexedDB.open(name+'-race-test',version);}};
 const raceOther=createAgentWakeDeviceKeyStore({...deviceOpts,dbFactory:raceFactory});
 const racing=createAgentWakeDeviceKeyStore({...deviceOpts,dbFactory:raceFactory,verifyCurrentAuthority:async p=>{
   if(p.phase==='prepare_new'&&p.proof!==null){enteredPrepare();await resume;}return true;
 }});
 const pendingPrepare=racing.prepare(deviceContext);await entered;
 check(await raceOther.revoke(),'pre-initialization revoke');
 resumePrepare();check(!await pendingPrepare&&!await raceOther.prepare(deviceContext),'preparation raced committed revocation');
 check(await raceOther.revoke(),'unused tombstone idempotent');
 const concurrentKeys=await Promise.all([deviceA.prepare(deviceContext),deviceB.prepare(deviceContext)]);
 check(concurrentKeys.every(v=>v&&Object.keys(v).length===1&&/^04[a-f0-9]{128}$/.test(v.publicKey))&&concurrentKeys[0].publicKey===concurrentKeys[1].publicKey,'concurrent durable single key/public only');
 const devicePublicKey=concurrentKeys[0].publicKey;
 check(!await deviceA.prepare({...deviceContext,binding:'b'.repeat(64)}),'no context rotation');
 devicePhaseDeny='prepare_existing';check(!await deviceA.prepare(deviceContext),'unverified existing identity floor denied');devicePhaseDeny=null;
 const sign=async(payload)=>hx(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},issuer.privateKey,payload));
 const approval={scope:deviceContext.scope,instance:deviceContext.instance,role:'agent',devicePublicKey,brokerPublicKey:broker.raw,generation:1,grantId:'4'.repeat(32),approvalId:'5'.repeat(32),issuedAt:999000,expiresAt:1040000,grantExpiresAt:1200000};
 const vals=Object.values(approval),approvalPayload=encode(['YTM_WAKE_ENROLL_P256_V2','owner-approval',...vals]),approvalSignature=await sign(approvalPayload);
 const envelope={ownerScope:deviceContext.ownerScope,brokerOrigin:deviceContext.brokerOrigin,issuerPublicKey:issuer.raw,ticketNonce:approval.approvalId,ticketChallenge:'A'.repeat(43),ticketExpiresAt:1020000,approval,approvalSignature};
 envelope.signature=await sign(encode(['YTM_WAKE_ISSUER_ENVELOPE_P256_V1',envelope.ownerScope,envelope.brokerOrigin,envelope.issuerPublicKey,envelope.ticketNonce,envelope.ticketChallenge,envelope.ticketExpiresAt,new TextDecoder().decode(approvalPayload),approvalSignature]));
 const challenge='7'.repeat(32),challengeExpiry=1010000;
 check(!await deviceA.signEnrollment(deviceContext,{...envelope,signature:'0'.repeat(128)},challenge,challengeExpiry),'invalid issuer signature');
 check(!await deviceA.signEnrollment(deviceContext,envelope,challenge,1030000),'challenge outside ticket');
 const enrollSig=await deviceA.signEnrollment(deviceContext,envelope,challenge,challengeExpiry);
 const publicCrypto=await crypto.subtle.importKey('raw',unhex(devicePublicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 const verifies=async(signature,payload)=>typeof signature==='string'&&await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicCrypto,unhex(signature),payload);
 check(await verifies(enrollSig,encode(['YTM_WAKE_ENROLL_P256_V2','device-possession',...vals,challenge,challengeExpiry])),'exact enrollment proof wire compatibility');
 check(!await deviceB.signEnrollment(deviceContext,envelope,challenge,challengeExpiry),'repeat enrollment challenge denied');
 const grant={scope:approval.scope,instance:approval.instance,role:'agent',grantId:approval.grantId,generation:1,issuedAt:approval.issuedAt,expiresAt:approval.grantExpiresAt,publicKey:broker.raw,devicePublicKey,brokerOrigin:deviceContext.brokerOrigin,issuerPublicKey:issuer.raw};
 const attach='8'.repeat(32),attachExpiry=1010000;
 check(!await deviceA.signAttachment(deviceContext,{...grant,role:'native'},attach,attachExpiry),'cross-role attach denied');
 check(!await deviceA.signAttachment(deviceContext,{...grant,devicePublicKey:broker.raw},attach,attachExpiry),'wrong key attach denied');
 const attachResults=await Promise.all([deviceA.signAttachment(deviceContext,grant,attach,attachExpiry),deviceB.signAttachment(deviceContext,grant,attach,attachExpiry)]);
 const attachSig=attachResults.find(Boolean);
 check(attachResults.filter(Boolean).length===1&&await verifies(attachSig,encode(['YTM_WAKE_SOCKET_P256_LOCAL_V1',grant.scope,grant.instance,grant.role,grant.grantId,grant.generation,attach,attachExpiry])),'concurrent exactly one compatible attach proof');
 devicePhaseDeny='signed_attach';
 const lost='9'.repeat(32);check(!await deviceA.signAttachment(deviceContext,grant,lost,attachExpiry),'postclaim authority denial');devicePhaseDeny=null;
 check(!await deviceB.signAttachment(deviceContext,grant,lost,attachExpiry),'uncertain signing retains consumed challenge');
 const nonceSigner=await kp(),targetA=createAgentWakeDeviceKeyStore({...deviceOpts,nonceFloorPublicKey:nonceSigner.raw}),targetB=createAgentWakeDeviceKeyStore({...deviceOpts,nonceFloorPublicKey:nonceSigner.raw}),targetPin={roomScope:'a'.repeat(64),bindingDigest:'b'.repeat(64),headSequence:5,headDigest:'c'.repeat(64),ownerPinDigest:'d'.repeat(64),clientOrigin:'chrome-extension://'+'a'.repeat(32),consentGeneration:1,generation:2,qualificationDigest:'e'.repeat(64),nonceFloorPublicKey:nonceSigner.raw};
 const q={roomScope:targetPin.roomScope,scope:deviceContext.scope,instance:deviceContext.instance,role:'agent',ownerScope:deviceContext.ownerScope,ownerSessionId:'a'.repeat(32),targetSessionId:'b'.repeat(32),bindingDigest:targetPin.bindingDigest,headSequence:5,headDigest:targetPin.headDigest,ownerPinDigest:targetPin.ownerPinDigest,clientOrigin:targetPin.clientOrigin,brokerOrigin:deviceContext.brokerOrigin,devicePublicKey,brokerPublicKey:broker.raw,issuerPublicKey:issuer.raw,consentGeneration:1,generation:2,qualificationDigest:targetPin.qualificationDigest,nonce:'c'.repeat(32),issuedAt:deviceAt,expiresAt:deviceAt+3500};
 const targetBytes=encode(['YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1',...Object.values(q)]);
 const reservation={challengeDigest:hx(await crypto.subtle.digest('SHA-256',targetBytes)),nonce:q.nonce,phase:'reserved',previousReceiptDigest:null,observedAt:deviceAt,expiresAt:q.expiresAt};
 reservation.signature=hx(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},nonceSigner.privateKey,encode(['YTM_WAKE_TARGET_PIN_NONCE_FLOOR_V1',...Object.values(reservation)])));
 const msg={type:'wake_target_proof_challenge',challenge:q,reservation};
 let currentOwner=true;
 const guard={stillCurrent:()=>true,checkLocalPin:()=>currentOwner};
 check(!await targetA.signTarget(deviceContext,{...targetPin,headSequence:6},msg,guard),'wrong independent head');
 check(!await targetA.signTarget(deviceContext,targetPin,{...msg,reservation:{...reservation,signature:'0'.repeat(128)}},guard),'bad reservation signature');
 check(!await deviceA.signTarget(deviceContext,targetPin,msg,guard),'missing pinned nonce verifier');
 currentOwner=false;check(!await targetA.signTarget(deviceContext,targetPin,msg,guard),'revoked local owner pin denied');currentOwner=true;
 let targetReply,installed=false;
 let brokerCalls=0;
 const brokerBridge={verifyIssuance:(...args)=>{check(args.length===1,'private local pin sent to broker');return true;},challenge:()=>{brokerCalls++;return {challenge:'e'.repeat(32),expiresAt:challengeExpiry};},
   finish:async x=>verifies(x.proof,encode(['YTM_WAKE_ENROLL_P256_V2','device-possession',...vals,x.challenge,x.expiresAt])),
   readVerifiedPin:()=>({consentGeneration:1,qualificationDigest:targetPin.qualificationDigest,
    qualificationExpiresAt:approval.grantExpiresAt,enrollment:{scope:approval.scope,instance:approval.instance,role:'agent',grantId:approval.grantId,
    generation:1,issuedAt:approval.issuedAt,expiresAt:approval.grantExpiresAt,publicKey:broker.raw}})};
 let bridgePin={...targetPin,qualificationExpiresAt:approval.grantExpiresAt};
 const localPin={binding:deviceContext.binding,ownerPinDigest:targetPin.ownerPinDigest,clientOrigin:targetPin.clientOrigin,stateDigest:'e'.repeat(64)};
 const bridge=createAgentEnrollmentBridge({keys:targetA,local:{installFromAuthenticatedRelay:async saved=>{check(saved.binding===localPin.binding,'local binding not reconstructed');return installed=true;}},
   readPins:()=>({context:deviceContext,pin:bridgePin}),broker:brokerBridge,clientOrigin:targetPin.clientOrigin,
   readLocalPin:()=>currentOwner?localPin:{...localPin,stateDigest:'f'.repeat(64),ownerPinDigest:'0'.repeat(64)},clock:()=>deviceAt});
 check(!await bridge(msg,()=>false,()=>{}),'stale target socket');
 check(await bridge(msg,()=>true,result=>targetReply=result),'authenticated target route');
 bridgePin={...bridgePin,generation:0};
 check(!await bridge({type:'wake_issuer_envelope',envelope:{...envelope,signature:'0'.repeat(128)}},()=>true)&&brokerCalls===0,'bad issuer proof never reached broker');
 currentOwner=false;check(!await bridge({type:'wake_issuer_envelope',envelope},()=>true)&&brokerCalls===0,'changed local owner pin never reached broker');currentOwner=true;
 check(await bridge({type:'wake_issuer_envelope',envelope},()=>true)&&installed,'exact committed enrollment delivery');
 check(targetReply?.nonce===q.nonce&&await verifies(targetReply.signature,targetBytes),'target possession wire');
 check(!await targetB.signTarget(deviceContext,targetPin,msg,guard),'replayed target nonce');
 check(!await bridge({type:'wake_issuer_envelope',envelope},()=>true)&&brokerCalls===1,'same issuer ticket not retried');
 // Actual IndexedDB persisted key is nonextractable, not just omitted from public reply.
 const persistedKey=await new Promise((resolve,reject)=>{const op=indexedDB.open('ytmr-independent-wake-device-key-v1',1);op.onerror=reject;op.onsuccess=()=>{
   const db=op.result,tx=db.transaction('identity','readonly'),get=tx.objectStore('identity').get('current');get.onsuccess=()=>resolve(get.result);
   tx.oncomplete=()=>db.close();tx.onerror=reject;
 };});
 let exportDenied=false;try{await crypto.subtle.exportKey('pkcs8',persistedKey.privateKey);}catch{exportDenied=true;}
 check(persistedKey.privateKey.extractable===false&&exportDenied,'persisted private key non-extractable');
 check(deviceCalls>0,'required authority checks');
 return {pin:upgraded,claim:persisted,device:{context:deviceContext,publicKey:devicePublicKey,grant,challenge:attach,expiresAt:attachExpiry}};

})()`;
const reopen=`(async()=>{
 const {pin,claim}=saved;let at=1000002;const a=createAgentWakeEnrollmentStore({enabled:true,verifyCurrentAuthority:async()=>true,clock:()=>at});
 const check=(condition,why)=>{if(!condition)throw Error(why);};
 const enrollmentRaceAfter=createAgentWakeEnrollmentStore({enabled:true,verifyCurrentAuthority:async()=>true,clock:()=>at,
   dbFactory:{open(name,version){return indexedDB.open(name+'-enrollment-race-test',version);}}});
 check(!await enrollmentRaceAfter.installVerified(pin)&&await enrollmentRaceAfter.revoke(),'public enrollment pre-init tombstone survived browser restart');
 check(await a.readCurrentEnrollment(pin.binding),'browser process restart enrollment failed');
 check(!await a.claimDurably(claim),'browser process restart replay failed');
 check(await a.claimDurably({...claim,nonce:'6'.repeat(32)}),'browser process restart new claim failed');
 const DB='ytmr-independent-wake-enrollment-v1';
 const edit=fn=>new Promise((resolve,reject)=>{
   const op=indexedDB.open(DB,2);op.onerror=reject;op.onsuccess=()=>{
     const db=op.result,tx=db.transaction('enrollment','readwrite',{durability:'strict'});
     tx.oncomplete=()=>{db.close();resolve();};tx.onabort=tx.onerror=e=>{db.close();reject(e);};
     fn(tx.objectStore('enrollment'));
   };
 });
 let current;
 await edit(store=>{const get=store.get('current');get.onsuccess=()=>{current=get.result;store.delete('current');};});
 check(current&&!(await a.installVerified(pin))&&!(await a.readCurrentEnrollment(pin.binding))&&!(await a.claimDurably({...claim,nonce:'7'.repeat(32)}) )&&!(await a.revoke()),'missing initialized current must not reseed');
 await edit(store=>{store.put(current,'current');store.delete('initialized');});
 check(!(await a.installVerified(pin))&&!(await a.readCurrentEnrollment(pin.binding))&&!(await a.claimDurably({...claim,nonce:'8'.repeat(32)})),'missing initialized marker must reject existing enrollment');
 await edit(store=>store.put({version:1,initialized:false},'initialized'));
 check(!(await a.installVerified(pin))&&!(await a.readCurrentEnrollment(pin.binding)),'inconsistent unused marker must reject existing enrollment');
 await edit(store=>store.put({version:1,initialized:true,unexpected:true},'initialized'));
 check(!(await a.installVerified(pin))&&!(await a.readCurrentEnrollment(pin.binding)),'malformed marker must reject existing enrollment');
 // A deployed v1 would lack independent initialization evidence regardless
 // of its contents. Never upgrade it by interpreting missing state as fresh.
 await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(DB);r.onsuccess=resolve;r.onerror=r.onblocked=reject;});
 await new Promise((resolve,reject)=>{
   const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('enrollment').put(current,'current');
   r.onsuccess=()=>{r.result.close();resolve();};r.onerror=r.onblocked=reject;
 });
 check(!(await a.installVerified(pin))&&!(await a.readCurrentEnrollment(pin.binding)),'legacy v1 adoption denied');
 await new Promise((resolve,reject)=>{
   const r=indexedDB.open(DB,1);r.onsuccess=()=>{
     const db=r.result,tx=db.transaction('enrollment','readonly'),g=tx.objectStore('enrollment').get('current');g.onsuccess=()=>check(g.result?.enrollment.generation===pin.enrollment.generation,'legacy v1 record preserved');
     tx.oncomplete=()=>{db.close();resolve();};tx.onerror=reject;
   };r.onerror=r.onblocked=reject;
 });
 const {context,publicKey,grant,challenge,expiresAt}=saved.device;
 let deviceAt=1000002,allowed=true;
 const keyStore=createAgentWakeDeviceKeyStore({enabled:true,verifyCurrentAuthority:async()=>allowed,clock:()=>deviceAt});
 const raceAfterRestart=createAgentWakeDeviceKeyStore({enabled:true,verifyCurrentAuthority:async()=>allowed,clock:()=>deviceAt,
   dbFactory:{open(name,version){return indexedDB.open(name+'-race-test',version);}}});
 check(!await raceAfterRestart.prepare(context)&&await raceAfterRestart.revoke(),'pre-initialization tombstone survived process restart');
 check((await keyStore.prepare(context))?.publicKey===publicKey,'device key persisted across process restart');
 check(!await keyStore.signAttachment(context,grant,challenge,expiresAt),'device challenge replay after process restart');
 const fresh='a'.repeat(32),freshSig=await keyStore.signAttachment(context,grant,fresh,expiresAt);
 const unhex=v=>Uint8Array.from(v.match(/../g),x=>parseInt(x,16));
 const key=await crypto.subtle.importKey('raw',unhex(publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 check(!!freshSig&&await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,unhex(freshSig),new TextEncoder().encode(JSON.stringify(['YTM_WAKE_SOCKET_P256_LOCAL_V1',grant.scope,grant.instance,grant.role,grant.grantId,grant.generation,fresh,expiresAt]))),'persisted device private key signs exact fresh payload');
 deviceAt=999999;check(!await keyStore.signAttachment(context,grant,'b'.repeat(32),expiresAt),'device key clock rollback denied');
 deviceAt=1000003;allowed=false;check(!await keyStore.signAttachment(context,grant,'b'.repeat(32),expiresAt),'device current authority denied');allowed=true;
 check(await keyStore.revoke(),'device local revoke');
 check(!await keyStore.prepare(context)&&!await keyStore.signAttachment(context,grant,'b'.repeat(32),expiresAt),'device revoke persists without regeneration');
 // Partial state loss must not turn into a new private identity.
 await new Promise((resolve,reject)=>{const op=indexedDB.open('ytmr-independent-wake-device-key-v1',1);op.onsuccess=()=>{
   const db=op.result,tx=db.transaction('identity','readwrite',{durability:'strict'});tx.objectStore('identity').delete('current');
   tx.oncomplete=()=>{db.close();resolve();};tx.onerror=tx.onabort=reject;
 };op.onerror=reject;});
 check(!await keyStore.prepare(context)&&!await keyStore.signAttachment(context,grant,'c'.repeat(32),expiresAt),'device key loss must not regenerate');
 return true;
})()`;
const profile=await mkdtemp(join(tmpdir(),'ytmr-wake-idb-'));
const web=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>wake-storage-isolated</title>');});
await new Promise((resolve,reject)=>{web.once('error',reject);web.listen(0,'127.0.0.1',resolve);});
const origin='http://127.0.0.1:'+web.address().port;
const chrome=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser','/opt/google/chrome/chrome'].find(x=>x&&existsSync(x));
assert(chrome,'Chromium/Chrome is required for actual IndexedDB checks');
let child,debugPort;
async function stop(){
 if(child&&child.exitCode===null&&child.signalCode===null){
  let ws;
  try{
   const {webSocketDebuggerUrl}=await (await fetch('http://127.0.0.1:'+debugPort+'/json/version')).json();
   ws=new WebSocket(webSocketDebuggerUrl);
   await Promise.race([new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});}),sleep(1000).then(()=>{throw Error('close timeout');})]);
   ws.send(JSON.stringify({id:1,method:'Browser.close'}));
   await Promise.race([new Promise(resolve=>child.once('exit',resolve)),sleep(3000)]);
  }catch{}finally{ws?.close();}
  if(child.exitCode===null&&child.signalCode===null){
   child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),sleep(3000)]);
   if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve));}
  }
 }child=null;debugPort=null;
}
async function launch(){
 await rm(join(profile,'DevToolsActivePort'),{force:true});
 child=spawn(chrome,['--headless=new','--disable-gpu','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',origin],{stdio:'ignore'});
 const error=new Promise((_,reject)=>child.once('error',reject));const ready=(async()=>{for(let i=0;i<300;i++){try{const p=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];if(/^\d+$/.test(p))return Number(p);}catch{}if(child.exitCode!==null||child.signalCode!==null)throw Error('Chromium exited during startup');await sleep(100);}throw Error('Chromium startup timeout');})();
 const port=await Promise.race([error,ready]);debugPort=port;let pages;
 for(let i=0;i<100;i++){try{pages=await (await fetch('http://127.0.0.1:'+port+'/json')).json();const page=pages.find(x=>x.type==='page'&&x.url.startsWith(origin));if(page&&await evaluate(page.webSocketDebuggerUrl,"document.readyState === 'complete' && location.origin === "+JSON.stringify(origin)))return page.webSocketDebuggerUrl;}catch{}await sleep(50);}
 throw Error('Chromium test tab unavailable');
}
async function evaluate(socketUrl,expr){
 const ws=new WebSocket(socketUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
 try{return await new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>reject(Error('Browser test timed out')),15000);
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id!==1)return;clearTimeout(timeout);if(m.error||m.result?.exceptionDetails)reject(Error(m.result?.exceptionDetails?.exception?.description||m.error?.message||'Browser test failed'));else resolve(m.result?.result?.value);});
  ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:expr,awaitPromise:true,returnByValue:true}}));
 });}finally{ws.close();}
}
try{
 let endpoint=await launch();
 const saved=await evaluate(endpoint,canonical+'\n'+fixture);assert(saved?.pin&&saved?.claim&&saved?.device);
 await stop();endpoint=await launch();
 assert.equal(await evaluate(endpoint,canonical+'\nconst saved='+JSON.stringify(saved)+';\n'+reopen),true);
 console.log('Real Chromium IndexedDB wake enrollment: default-off, durable nonce concurrency, independent restart, revocation, generation, partial loss and unqualified v1 migration rejection; durable non-extractable device key, exact signed enrollment/attach, replay, restart and revocation tests passed');
}finally{await stop();await new Promise(resolve=>web.close(resolve));await rm(profile,{recursive:true,force:true});}
