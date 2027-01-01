// Actual one-shot hosted qualification. No upload, deployment, production
// action or real device. It authenticates the native review and reads back the
// exact pinned artifact before opening the isolated test endpoint.
import {createPrivateKey,createPublicKey,generateKeyPairSync,sign,verify,createHash,randomBytes} from 'node:crypto';
import {verifyWakeIsolatedVersion} from './wake-isolated-version-operator.mjs';
import {devicePossessionPayload} from './wake-enrollment-p256-fixture.mjs';
import {wakeBrokerControlPayload} from './wake-broker-notice-p256-fixture.mjs';
import {wakeReconnectPayload} from './wake-client-reconnect-p256-fixture.mjs';
const workflow='almogmaman12/Ytm-r/.github/workflows/wake-isolated-functional.yml@refs/heads/main';
const prefix='/qualification/wake/v1',fail=()=>Error('Wake qualification unconfirmed'),must=x=>{if(x!==true)throw fail();};
const nonce=()=>randomBytes(16).toString('hex'),delay=ms=>new Promise(r=>setTimeout(r,ms));
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
function fromPrivate(raw){
 must(typeof raw==='string'&&raw.length<=1024);
 const jwk=JSON.parse(raw);must(jwk.kty==='EC'&&jwk.crv==='P-256'&&typeof jwk.d==='string');
 const privateKey=createPrivateKey({key:jwk,format:'jwk'}),publicKey=createPublicKey(privateKey),j=publicKey.export({format:'jwk'});
 return {privateKey,publicKey,raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),
 spki:publicKey.export({type:'spki',format:'der'}).toString('base64url'),sign:p=>sign('sha256',Buffer.from(p),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};
}
function makeAssertion(ticket,id,origin,privateKey){
 const auth=Buffer.alloc(37);createHash('sha256').update(new URL(origin).hostname).digest().copy(auth);auth[32]=5;
 const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge:ticket.challenge,crossOrigin:false}));
 return {credentialId:id,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),privateKey).toString('base64url')};
}
async function smallJson(res){
 const reader=res.body?.getReader();must(!!reader);const parts=[];let bytes=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;must(bytes<=16384);parts.push(Buffer.from(value));}}
 catch{try{await reader.cancel();}catch{}throw fail();}finally{reader.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
}
function socketOpen(Socket,url,headers){
 return new Promise((resolve,reject)=>{
  let socket,timer,finished=false;const end=(err)=>{if(finished)return;finished=true;clearTimeout(timer);if(err){try{socket?.terminate();}catch{}reject(fail());}else resolve(socket);};
  try{socket=new Socket(url,{headers,followRedirects:false,handshakeTimeout:8000,maxPayload:16384,perMessageDeflate:false});
   socket.once('open',()=>end());socket.once('error',()=>end(true));socket.once('unexpected-response',()=>end(true));
   timer=setTimeout(()=>end(true),9000);
  }catch{end(true);}
 });
}
function verifyNotice(n,control,pub,at){
 must(exact(n,['kind','scope','instance','role','grantId','generation','nonce','issuedAt','expiresAt','signature'])&&n.kind==='reconnect'&&['scope','instance','role','grantId','generation','nonce','issuedAt','expiresAt'].every(k=>n[k]===control[k])&&typeof n.signature==='string'&&/^[a-f0-9]{128}$/.test(n.signature)&&at>=n.issuedAt&&at<n.expiresAt&&verify('sha256',Buffer.from(wakeReconnectPayload(n)),{key:pub,dsaEncoding:'ieee-p1363'},Buffer.from(n.signature,'hex')));
}
export async function runHostedWakeQualification({staticPlan,env,githubToken,cloudToken,brokerToken,ownerPrivate,passkeyPrivate,devicePrivate,fetchImpl,Socket,now=Date.now,sleep=delay}={}){
 let status='review',socket,initAttempt=false,revocationAttempt=false,revoked=false,calls=0,clockFloor=0;
 let cleanup=null;
 try{
  must(env?.GITHUB_WORKFLOW_REF===workflow&&typeof Socket==='function'&&typeof fetchImpl==='function'&&typeof sleep==='function'&&typeof brokerToken==='string'&&/^[a-f0-9]{64}$/.test(brokerToken)&&brokerToken!==githubToken&&brokerToken!==cloudToken);
  // No test endpoint can be accessed before native review and exact readback.
  const proof=await verifyWakeIsolatedVersion({staticPlan,env,githubToken,cloudToken,fetchImpl,now});
  if(proof.status!=='ok'){status=proof.status.replace(/_unconfirmed$/,'');throw fail();}calls=8;
  const a=JSON.parse(staticPlan),v=a.vars;clockFloor=now();must(a.soleWriterVerified===true&&a.expiresAt-clockFloor>=150000);
  const owner=fromPrivate(ownerPrivate),passkey=fromPrivate(passkeyPrivate),device=fromPrivate(devicePrivate),attacker=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),brokerRaw=Buffer.from(v.BROKER,'hex'),brokerPublic=createPublicKey({key:{kty:'EC',crv:'P-256',x:brokerRaw.subarray(1,33).toString('base64url'),y:brokerRaw.subarray(33).toString('base64url')},format:'jwk'});
  must(owner.raw===v.OWNER&&passkey.spki===v.PASSKEY&&new Set([owner.raw,passkey.raw,device.raw,v.ISSUER,v.BROKER]).size===5);
  const origin=v.WAKE_QUALIFICATION_ORIGIN,paths=new Set(['/init','/owner-begin','/owner-issue','/enroll-challenge','/enroll-finish','/challenge','/control','/revoke']);
  const check=()=>{const t=now();must(Number.isSafeInteger(t)&&t>=clockFloor&&t<a.expiresAt&&calls<35);clockFloor=t;};
  async function call(path,body={},expected=200,bearer=brokerToken){
   check();must(paths.has(path));calls++;
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.min(8000,a.expiresAt-now()));
   try{const res=await fetchImpl(origin+prefix+path,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal});
    must(res?.status===expected&&!res.redirected&&!controller.signal.aborted);
    if(expected!==200)return null;
    must(res.headers.get('cache-control')==='no-store'&&res.headers.get('referrer-policy')==='no-referrer'&&res.headers.get('x-content-type-options')==='nosniff');
    return await smallJson(res);
   }finally{clearTimeout(timer);controller.abort();}
  }
  cleanup=async()=>{if(revocationAttempt||!initAttempt)return;revocationAttempt=true;await call('/revoke',{},204);revoked=true;};
  status='init';await call('/init',{},404,nonce().repeat(2));initAttempt=true;await call('/init',{},201);await call('/init',{},409);
  status='owner';
  const at=now(),expires=Math.min(a.expiresAt-1000,at+180000);
  const base={scope:v.SCOPE,instance:v.INSTANCE,role:v.ROLE,devicePublicKey:device.raw,brokerPublicKey:v.BROKER,generation:1,grantId:nonce(),approvalId:nonce(),issuedAt:at-100,expiresAt:at+25000,grantExpiresAt:expires};
  const bad=await call('/owner-begin',{approval:{...base,role:v.ROLE==='native'?'agent':'native'}});must(bad===null);
  const ticket=await call('/owner-begin',{approval:base});must(typeof ticket?.challenge==='string');
  must(await call('/owner-issue',{approval:base,ticket,assertion:makeAssertion(ticket,v.CREDENTIAL,v.OWNER_ORIGIN,attacker.privateKey)})===null);
  must(await call('/owner-issue',{approval:base,ticket,assertion:makeAssertion(ticket,v.CREDENTIAL,v.OWNER_ORIGIN,passkey.privateKey)})===null);
  const approval={...base,grantId:nonce(),approvalId:nonce(),issuedAt:now()-100,expiresAt:now()+25000};
  const ticket2=await call('/owner-begin',{approval});must(typeof ticket2?.challenge==='string');
  const envelope=await call('/owner-issue',{approval,ticket:ticket2,assertion:makeAssertion(ticket2,v.CREDENTIAL,v.OWNER_ORIGIN,passkey.privateKey)});must(typeof envelope?.signature==='string');
  must(await call('/owner-issue',{approval,ticket:ticket2,assertion:makeAssertion(ticket2,v.CREDENTIAL,v.OWNER_ORIGIN,passkey.privateKey)})===null);
  status='device';const c=await call('/enroll-challenge',{envelope});must(typeof c?.challenge==='string');
  must(await call('/enroll-finish',{envelope,challenge:c.challenge,expiresAt:c.expiresAt,proof:device.sign(devicePossessionPayload(approval,c.challenge,c.expiresAt))})===true);
  const g={scope:approval.scope,instance:approval.instance,role:approval.role,grantId:approval.grantId,generation:approval.generation,issuedAt:approval.issuedAt,expiresAt:approval.grantExpiresAt};
  async function open(challenge,wrong=false){
   must(typeof challenge?.challenge==='string');const bytes=new TextEncoder().encode(JSON.stringify(['YTM_WAKE_SOCKET_P256_LOCAL_V1',g.scope,g.instance,g.role,g.grantId,g.generation,challenge.challenge,challenge.expiresAt]));
   check();calls++;return socketOpen(Socket,origin.replace(/^https:/,'wss:')+prefix+'/attach',{Authorization:'Bearer '+brokerToken,'x-wake-qualification-attach':Buffer.from(JSON.stringify({challenge:challenge.challenge,proof:wrong?sign('sha256',bytes,{key:attacker.privateKey,dsaEncoding:'ieee-p1363'}).toString('hex'):device.sign(bytes)})).toString('base64url')});
  }
  const badSocket=await call('/challenge');
  try{const x=await open(badSocket,true);x.terminate();throw Error('Unexpected device acceptance');}catch(e){must(e.message==='Wake qualification unconfirmed');}
  try{const x=await open(badSocket);x.terminate();throw Error('Consumed challenge accepted');}catch(e){must(e.message==='Wake qualification unconfirmed');}
  socket=await open(await call('/challenge'));
  const notices=[];let malformed=false;
  socket.on('message',data=>{try{if(notices.length>=4||data.length>16384){malformed=true;return;}notices.push(JSON.parse(data.toString()));}catch{malformed=true;}});
  socket.on('error',()=>{malformed=true;});
  function control(){const t=now();return {action:'wake',scope:g.scope,instance:g.instance,role:g.role,grantId:g.grantId,generation:g.generation,brokerPublicKey:v.BROKER,grantIssuedAt:g.issuedAt,grantExpiresAt:g.expiresAt,nonce:nonce(),issuedAt:t-100,expiresAt:Math.min(t+30000,g.expiresAt)};}
  async function observe(n,index){for(let i=0;i<30&&notices.length<=index&&!malformed;i++)await sleep(100);must(!malformed&&notices.length===index+1);verifyNotice(notices[index],n,brokerPublic,now());}
  const n=control(),signed={control:n,signature:owner.sign(wakeBrokerControlPayload(n))};
  status='notice';
  must((await call('/control',{control:n,signature:sign('sha256',Buffer.from(wakeBrokerControlPayload(n)),{key:attacker.privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')})).status==='denied');
  must((await call('/control',signed)).status==='notice_sent');await observe(n,0);
  must((await call('/control',signed)).status==='denied');
  status='idle';const before=now();await sleep(45000);must(now()-before>=45000&&socket.readyState===1&&notices.length===1&&!malformed);
  const n2=control(),signed2={control:n2,signature:owner.sign(wakeBrokerControlPayload(n2))};
  must((await call('/control',signed2)).status==='notice_sent');await observe(n2,1);must((await call('/control',signed2)).status==='denied');
  status='revoke';await cleanup();must(await call('/challenge')===false);const n3=control();must((await call('/control',{control:n3,signature:owner.sign(wakeBrokerControlPayload(n3))})).status==='denied');
  return Object.freeze({status:'ok',hostedIdleNoticeVerified:true,hostedHibernationConstructorVerified:false,revoked:true,requests:calls,productionEligible:false});
 }catch{
  try{if(cleanup&&!revocationAttempt)await cleanup();}catch{}
  return Object.freeze({status:status+'_unconfirmed',hostedIdleNoticeVerified:false,revoked,cleanupRequired:initAttempt&&!revoked,requests:calls,productionEligible:false});
 }finally{try{socket?.close();socket?.terminate();}catch{}}
}
