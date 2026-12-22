'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const nodeCrypto=require('node:crypto'),crypto=nodeCrypto.webcrypto,enc=new TextEncoder(),dec=new TextDecoder();
const src=fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8');
const start=src.indexOf('const vaultTarget='),end=src.indexOf('async function ensureAgent(',start);assert(start>=0&&end>start);
const origin='https://relay.example.invalid',token='abcdefghijklmnopqrstuvwx_1234',scope=origin+'|'+token;
const original='fixture-original-password',next='fixture-replacement-password',recovered='fixture-recovered-password';
const salt=nodeCrypto.randomBytes(16);
const makeHash=(password,s)=>nodeCrypto.pbkdf2Sync(password,s,310000,32,'sha256').toString('hex');
const lock={salt:salt.toString('hex'),hash:makeHash(original,salt)};
const state={relayUrl:origin,token,pcCode:'test-only-pc',calendar:true,sound:false,remoteSettings:true,remoteSettingsScope:scope,agent:true,lock};
const responses=[];
const chrome={runtime:{id:'fixture-extension',getURL:p=>'chrome-extension://fixture-extension/'+p},storage:{local:{get:async()=>structuredClone(state),set:async p=>Object.assign(state,structuredClone(p)),remove:async k=>{for(const n of Array.isArray(k)?k:[k])delete state[n]}}}};
const ws={readyState:1,send:s=>responses.push(JSON.parse(s))};let now=Date.now();const clock={now:()=>now};
const {localPasswordVault,passwordVaultRequest}=new Function('chrome','crypto','agentWs','agentAuthed','agentScope','Date',src.slice(start,end)+'\nreturn {localPasswordVault,passwordVaultRequest};')(chrome,crypto,ws,true,scope,clock);
const b64=b=>Buffer.from(b).toString('base64url'),un=s=>Buffer.from(s,'base64url');
async function derive(code,kind){const ikm=await crypto.subtle.importKey('raw',un(code),'HKDF',false,['deriveKey']);return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(32),info:enc.encode('ytmr-password-v1/extension/'+kind)},ikm,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
async function seal(key,aad,obj){const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(aad)},key,enc.encode(obj));return {iv:b64(iv),data:b64(data)};}
async function open(key,aad,iv,data){return dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un(iv),additionalData:enc.encode(aad)},key,un(data)));}
const aad=(operation,challenge,direction)=>JSON.stringify(['ytmr-password-v1','extension',operation,challenge,direction]);
const req=()=>nodeCrypto.randomBytes(16).toString('hex');
async function remote(action,extra={},guarded=true){responses.length=0;await passwordVaultRequest(ws,{type:'password_vault_request',request:req(),target:'extension',action,...extra},origin,guarded);return responses.at(-1);}
async function challenge(operation){const x=await remote('challenge',{operation});assert.match(x.challenge,/^[A-Za-z0-9_-]{43}$/);assert.equal(x.origin,origin);return x.challenge;}

// Real ES256 WebAuthn-format signatures, not mocked verification functions.
const keypair=nodeCrypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const credentialId=b64(nodeCrypto.randomBytes(32));
const publicKey=b64(keypair.publicKey.export({type:'spki',format:'der'}));
const signer=(challenge,options={})=>{
 const authData=Buffer.alloc(37);
 nodeCrypto.createHash('sha256').update(options.rpId??new URL(origin).hostname).digest().copy(authData);
 authData[32]=options.flags??5;
 const clientDataJSON=Buffer.from(JSON.stringify({type:options.type??'webauthn.get',challenge:options.challenge??challenge,origin:options.origin??origin,crossOrigin:options.crossOrigin??false}));
 const signature=nodeCrypto.sign('sha256',Buffer.concat([authData,nodeCrypto.createHash('sha256').update(clientDataJSON).digest()]),options.key??keypair.privateKey);
 return {credentialId:options.credentialId??credentialId,authenticatorData:b64(authData),clientDataJSON:b64(clientDataJSON),signature:b64(signature)};
};
const sender={tab:{id:1},documentId:'fixture-local-options',id:'fixture-extension',url:'chrome-extension://fixture-extension/options.html'};
const otherSender={...sender,tab:{id:2},documentId:'other-document'};
const local=(action,extra={},who=sender)=>localPasswordVault({action,...extra},who);
async function execute(operation,ch,payload,key){
 return remote('execute',{operation,challenge:ch,...await seal(key,aad(operation,ch,'request'),JSON.stringify(payload))});
}
(async()=>{
 const legacy={scope,authKey:b64(nodeCrypto.randomBytes(32)),copyIv:b64(nodeCrypto.randomBytes(12)),copyData:b64(nodeCrypto.randomBytes(32))};state.passwordVault=legacy;
 const before=structuredClone(state);assert.equal((await remote('status')).available,false);
 assert.equal((await remote('status')).enrolled,false);
 // A room-owner socket or old recovery entry point alone cannot recover a password.
 assert.equal(await remote('challenge',{operation:'recover'},false),undefined);
 assert(!(await remote('challenge',{operation:'recover'}))?.challenge);
 assert(!(await local('recover',{password:next,confirmation:next})).ok);
 assert.deepEqual(state,before);
 // A local pairing code can be prepared without the forgotten password, but cannot authorize
 // remote changes until a matching credential proof is staged and the same local window approves.
 let pairing=await local('pair-start');assert(pairing.ok);assert.match(pairing.recoveryKey,/^[A-Za-z0-9_-]{43}$/);
 assert.equal((await remote('status')).enrolled,false);
 assert(!(await local('pair-confirm')).ok);
 assert((await local('pair-cancel')).ok);
 assert(!(await remote('challenge',{operation:'enroll'}))?.challenge);
 pairing=await local('pair-start');assert(pairing.ok);
 const auth=await derive(pairing.recoveryKey,'auth'),vault=await derive(pairing.recoveryKey,'vault');
 assert(!JSON.stringify(state).includes(pairing.recoveryKey));
 let ch=await challenge('enroll');
 const enrollment={credentialId,publicKey,assertion:signer(ch)};
 await execute('enroll',ch,enrollment,auth);
 assert.equal((await remote('status')).enrolled,false);
 assert(!(await local('pair-confirm',{},otherSender)).ok);
 assert.deepEqual(state,before,'staging must not change password or persisted settings');
 assert.equal((await local('pair-status')).ready,true);
 assert((await local('pair-confirm')).ok);
 assert.equal((await remote('status')).enrolled,true);
 assert(!(await local('pair-start')).ok,'Never allow locked options to replace an existing enrolled pin');
 assert.equal((await remote('status')).available,false,'old hashes cannot be revealed');
 assert.deepEqual(state.lock,before.lock);
 assert(!(await remote('challenge',{operation:'reveal'}))?.challenge);
 // Paired seed is not sufficient: missing/forged WebAuthn proof and replay are rejected.
 const badKey=nodeCrypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey;
 for(const opts of [{flags:1},{flags:4},{rpId:'other.example.invalid'},{origin:'https://other.example.invalid'},{challenge:b64(nodeCrypto.randomBytes(32))},{type:'webauthn.create'},{crossOrigin:true},{key:badKey},{credentialId:b64(nodeCrypto.randomBytes(32))}]){
  ch=await challenge('recover');const payload={password:next,copyIv:'',copyData:'',assertion:signer(ch,opts)};
  assert(!(await execute('recover',ch,payload,auth))?.data,'invalid signed assertion must fail: '+JSON.stringify(opts,(k,v)=>k==='key'?'wrong key':v));
  assert(!(await execute('recover',ch,{password:next,copyIv:'',copyData:'',assertion:signer(ch)},auth))?.data,'invalid attempt consumed challenge');
  assert.deepEqual(state.lock,before.lock);
 }
 ch=await challenge('recover');assert(!(await execute('recover',ch,{password:next,copyIv:'',copyData:''},auth))?.data);
 ch=await challenge('recover');now+=61000;assert(!(await execute('recover',ch,{password:next,copyIv:'',copyData:'',assertion:signer(ch)},auth))?.data);
 assert.deepEqual(state.lock,before.lock);
 // Authenticated recovery with storage disabled still updates the lock and retains passkey enrollment.
 ch=await challenge('recover');
 const noCopy=await execute('recover',ch,{password:next,copyIv:'',copyData:'',assertion:signer(ch)},auth);
 assert.deepEqual(JSON.parse(await open(auth,aad('recover',ch,'response'),noCopy.iv,noCopy.data)),{ok:true});
 assert.equal(state.lock.hash,makeHash(next,Buffer.from(state.lock.salt,'hex')));
 assert.equal((await remote('status')).enrolled,true);assert.equal((await remote('status')).available,false);
 assert(!(await remote('challenge',{operation:'reveal'}))?.challenge);
 // Authenticated recovery changes only the password and opt-in vault, preserving other settings.
 ch=await challenge('recover');const newCopy=await seal(vault,'ytmr-password-v1/extension/copy',recovered);
 const payload={password:recovered,copyIv:newCopy.iv,copyData:newCopy.data,assertion:signer(ch)};
 const changed=await execute('recover',ch,payload,auth);
 assert.deepEqual(JSON.parse(await open(auth,aad('recover',ch,'response'),changed.iv,changed.data)),{ok:true});
 assert.notEqual(state.lock.salt,lock.salt);assert.equal(state.lock.hash,makeHash(recovered,Buffer.from(state.lock.salt,'hex')));
 assert(!(await execute('recover',ch,payload,auth))?.data);
 for(const key of ['relayUrl','token','pcCode','calendar','sound','remoteSettings','remoteSettingsScope','agent'])assert.deepEqual(state[key],before[key]);
 assert(!JSON.stringify(state).includes(recovered));
 ch=await challenge('reveal');const reveal=await execute('reveal',ch,{assertion:signer(ch)},auth);
 const copy=JSON.parse(await open(auth,aad('reveal',ch,'response'),reveal.iv,reveal.data));
 assert.equal(await open(vault,'ytmr-password-v1/extension/copy',copy.copyIv,copy.copyData),recovered);
 await assert.rejects(open(auth,'ytmr-password-v1/extension/copy',copy.copyIv,copy.copyData));
 assert(!JSON.stringify(reveal).includes(recovered));
 // Opt-out must not change hash or remove unrelated settings.
 ch=await challenge('disable');const disabled=await execute('disable',ch,{assertion:signer(ch)},auth);
 assert.deepEqual(JSON.parse(await open(auth,aad('disable',ch,'response'),disabled.iv,disabled.data)),{ok:true});
 assert.equal((await remote('status')).available,false);
 assert.equal(state.lock.hash,makeHash(recovered,Buffer.from(state.lock.salt,'hex')));
 console.log('PASS: local passkey pairing without old password, explicit confirmation, ES256/UV/UP/origin/RP/credential/replay/expiry checks, encrypted recovery/reveal and opt-out');
})().catch(e=>{console.error(e);process.exitCode=1});
