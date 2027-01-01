import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,verify,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {devicePossessionPayload} from './wake-enrollment-p256-fixture.mjs';
import {wakeBrokerControlPayload} from './wake-broker-notice-p256-fixture.mjs';
import {acceptSignedWakeReconnect,wakeReconnectPayload} from './wake-client-reconnect-p256-fixture.mjs';
const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const hex=n=>n.toString(16).padStart(32,'0'),prefix='/qualification/wake/v1';
function pair(){const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),j=publicKey.export({format:'jwk'});
 return {privateKey,publicKey,spki:publicKey.export({type:'spki',format:'der'}).toString('base64url'),jwk:privateKey.export({format:'jwk'}),raw:Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('hex'),sign:p=>sign('sha256',Buffer.from(p),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};}
const attachPayload=(g,c,e)=>new TextEncoder().encode(JSON.stringify(['YTM_WAKE_SOCKET_P256_LOCAL_V1',g.scope,g.instance,g.role,g.grantId,g.generation,c,e]));
test('separate deployable wake qualification entry: default denied, exact pins, passkey + device proof + signed reconnect', {timeout:30000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ytmr-wake-isolated-')),owner=pair(),passkey=pair(),issuer=pair(),device=pair(),broker=pair(),attacker=pair(),scope=hex(1),instance=hex(2),ownerScope=hex(3),credentialId=Buffer.alloc(32,7).toString('base64url'),ownerOrigin='https://relay.fixture.invalid',brokerOrigin='https://broker.fixture.invalid',token='a'.repeat(64);
 const bindings={WAKE_QUALIFICATION_ENABLED:'isolated-p256-v1',WAKE_QUALIFICATION_ID:hex(8),WAKE_QUALIFICATION_EXPIRES_AT:String(Date.now()+900000),WAKE_QUALIFICATION_TOKEN:token,WAKE_QUALIFICATION_ORIGIN:brokerOrigin,SCOPE:scope,INSTANCE:instance,ROLE:'native',OWNER:owner.raw,BROKER:broker.raw,ISSUER:issuer.raw,OWNER_SCOPE:ownerScope,CREDENTIAL:credentialId,PASSKEY:passkey.spki,OWNER_ORIGIN:ownerOrigin,WAKE_QUALIFICATION_ISSUER_PRIVATE:JSON.stringify(issuer.jwk),WAKE_QUALIFICATION_BROKER_PRIVATE:JSON.stringify(broker.jwk)};
 const files=['wake-broker-isolated-worker.mjs','wake-enrollment-p256-fixture.mjs','wake-client-reconnect-p256-fixture.mjs','wake-broker-notice-p256-fixture.mjs','wake-owner-approval-fixture.mjs','wake-issued-grant-fixture.mjs'];
 const start=(overrides={})=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-wake-isolated-test',modulesRoot:server,modules:files.map(f=>({type:'ESModule',path:join(here,f)})),compatibilityDate:'2026-12-25',durableObjects:{WAKE_QUALIFICATION:{className:'WakeQualification',useSQLite:true}},resourcePersistencePath:dir,bindings:{...bindings,...overrides},telemetry:{enabled:false}}));
 let mf;
 const call=(p,b={},auth=token,origin=brokerOrigin)=>mf.dispatchFetch(origin+prefix+p,{method:'POST',body:JSON.stringify(b),headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth}});
 const json=async(p,b={})=>{const r=await call(p,b);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.equal(r.headers.get('x-content-type-options'),'nosniff');return r.json();};
 function assertion(ticket,signer=passkey){const auth=Buffer.alloc(37);createHash('sha256').update(new URL(ownerOrigin).hostname).digest().copy(auth);auth[32]=5;
 const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:ownerOrigin,challenge:ticket.challenge,crossOrigin:false}));return {credentialId,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),signer.privateKey).toString('base64url')};}
 const attach=async(g)=>{const c=await json('/challenge'),proof=device.sign(attachPayload(g,c.challenge,c.expiresAt));const r=await mf.dispatchFetch(brokerOrigin+prefix+'/attach',{method:'GET',headers:{Upgrade:'websocket',Authorization:'Bearer '+token,'x-wake-qualification-attach':Buffer.from(JSON.stringify({challenge:c.challenge,proof})).toString('base64url')}});assert.equal(r.status,101);r.webSocket.accept();return r.webSocket;};
 try{
 mf=start({WAKE_QUALIFICATION_ENABLED:'off'});assert.equal((await call('/init')).status,404);await mf.dispose();
 mf=start({WAKE_QUALIFICATION_ISSUER_PRIVATE:JSON.stringify(attacker.jwk)});assert.equal((await call('/init')).status,404);await mf.dispose();
 mf=start();assert.equal((await call('/init',{},'b'.repeat(64))).status,404);
 assert.equal((await call('/init',{},token,'https://wrong.fixture.invalid')).status,404);
 assert.equal((await call('/init',{oversize:'x'.repeat(17000)})).status,404);
 assert.equal((await call('/init',{unexpected:true})).status,404);
 assert.equal((await call('/inspect')).status,404);assert.equal((await call('/fixture-corrupt')).status,404);
 assert.equal((await call('/init')).status,201);assert.equal((await call('/init')).status,409);
 const now=Date.now(),a={scope,instance,role:'native',devicePublicKey:device.raw,brokerPublicKey:broker.raw,generation:1,grantId:hex(110),approvalId:hex(111),issuedAt:now-1000,expiresAt:now+30000,grantExpiresAt:now+600000};
 assert.equal(await json('/owner-begin',{approval:{...a,role:'agent'}}),null);
 const ticket=await json('/owner-begin',{approval:a});assert(ticket?.challenge);
 // A failed passkey consumes its ticket: no issuance or reuse.
 assert.equal(await json('/owner-issue',{approval:a,ticket,assertion:assertion(ticket,attacker)}),null);
 assert.equal(await json('/owner-issue',{approval:a,ticket,assertion:assertion(ticket)}),null);
 const b={...a,grantId:hex(120),approvalId:hex(121)};
 const ticket2=await json('/owner-begin',{approval:b}),envelope=await json('/owner-issue',{approval:b,ticket:ticket2,assertion:assertion(ticket2)});assert(envelope?.signature);
 assert.equal(await json('/owner-issue',{approval:b,ticket:ticket2,assertion:assertion(ticket2)}),null);
 const challenge=await json('/enroll-challenge',{envelope});assert(challenge?.challenge);
 const proof=device.sign(devicePossessionPayload(b,challenge.challenge,challenge.expiresAt));
 const admitted=await json('/enroll-finish',{envelope,challenge:challenge.challenge,expiresAt:challenge.expiresAt,proof});assert(admitted);
 const g={scope,instance,role:'native',grantId:b.grantId,generation:b.generation,issuedAt:b.issuedAt,expiresAt:b.grantExpiresAt,publicKey:broker.raw};
 const socket=await attach(g);const messages=[];socket.addEventListener('message',ev=>messages.push(JSON.parse(ev.data)));
 const at=Date.now(),control={action:'wake',scope,instance,role:'native',grantId:g.grantId,generation:g.generation,brokerPublicKey:broker.raw,grantIssuedAt:g.issuedAt,grantExpiresAt:g.expiresAt,nonce:hex(130),issuedAt:at-1000,expiresAt:at+60000};
 const request={control,signature:owner.sign(wakeBrokerControlPayload(control))};
 assert.equal((await json('/control',{control,signature:attacker.sign(wakeBrokerControlPayload(control))})).status,'denied');
 assert.equal((await json('/control',request)).status,'notice_sent');for(let i=0;i<50&&!messages.length;i++)await new Promise(r=>setTimeout(r,20));assert.equal(messages.length,1);
 assert.equal(await acceptSignedWakeReconnect(messages[0],g,()=>true),false,'agent cannot accept native proof');
 assert.equal(verify('sha256',Buffer.from(wakeReconnectPayload(messages[0])),{key:broker.publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(messages[0].signature,'hex')),true);
 assert.equal(messages[0].role,'native');assert.equal(messages[0].grantId,g.grantId);
 assert.equal((await json('/control',request)).status,'denied');
 assert.equal((await call('/revoke',{unexpected:true})).status,404);
 assert.equal((await call('/revoke')).status,204);
 await mf.dispose();mf=start();assert.equal(await json('/challenge'),false);assert.equal((await json('/control',request)).status,'denied');
 }finally{await mf?.dispose();await rm(dir,{recursive:true,force:true});}
});
