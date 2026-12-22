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
const chrome={storage:{local:{get:async()=>structuredClone(state),set:async p=>Object.assign(state,structuredClone(p)),remove:async k=>{for(const n of Array.isArray(k)?k:[k])delete state[n]}}}};
const ws={readyState:1,send:s=>responses.push(JSON.parse(s))};let now=Date.now();const clock={now:()=>now};
const {localPasswordVault,passwordVaultRequest}=new Function('chrome','crypto','agentWs','agentAuthed','agentScope','Date',src.slice(start,end)+'\nreturn {localPasswordVault,passwordVaultRequest};')(chrome,crypto,ws,true,scope,clock);
const b64=b=>Buffer.from(b).toString('base64url'),un=s=>Buffer.from(s,'base64url');
async function derive(code,kind){const ikm=await crypto.subtle.importKey('raw',un(code),'HKDF',false,['deriveKey']);return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(32),info:enc.encode('ytmr-password-v1/extension/'+kind)},ikm,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
async function seal(key,aad,obj){const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(aad)},key,enc.encode(obj));return {iv:b64(iv),data:b64(data)};}
async function open(key,aad,iv,data){return dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un(iv),additionalData:enc.encode(aad)},key,un(data)));}
const aad=(operation,challenge,direction)=>JSON.stringify(['ytmr-password-v1','extension',operation,challenge,direction]);
const req=()=>nodeCrypto.randomBytes(16).toString('hex');
async function remote(action,extra={},guarded=true){responses.length=0;await passwordVaultRequest(ws,{type:'password_vault_request',request:req(),target:'extension',action,...extra},origin,guarded);return responses.at(-1);}
async function challenge(operation){const x=await remote('challenge',{operation});assert.match(x.challenge,/^[A-Za-z0-9_-]{43}$/);return x.challenge;}
(async()=>{
 const before=JSON.stringify(state);assert.equal((await remote('status')).available,false);
 assert(!(await localPasswordVault({action:'enroll',currentPassword:'incorrect'})).ok);assert.equal(JSON.stringify(state),before);
 const enrolled=await localPasswordVault({action:'enroll',currentPassword:original});assert(enrolled.ok);assert.match(enrolled.recoveryKey,/^[A-Za-z0-9_-]{43}$/);
 const auth=await derive(enrolled.recoveryKey,'auth'),vault=await derive(enrolled.recoveryKey,'vault');
 assert(!JSON.stringify(state).includes(original)&&!JSON.stringify(state).includes(enrolled.recoveryKey));
 assert.equal(await remote('challenge',{operation:'reveal'},false),undefined);
 let ch=await challenge('reveal'),payload=await seal(auth,aad('reveal',ch,'request'),'{}');
 const reveal=await remote('execute',{operation:'reveal',challenge:ch,...payload});
 const copy=JSON.parse(await open(auth,aad('reveal',ch,'response'),reveal.iv,reveal.data));
 assert.equal(await open(vault,'ytmr-password-v1/extension/copy',copy.copyIv,copy.copyData),original);
 await assert.rejects(open(auth,'ytmr-password-v1/extension/copy',copy.copyIv,copy.copyData));
 assert(!JSON.stringify(reveal).includes(original));
 assert(!(await remote('execute',{operation:'reveal',challenge:ch,...payload}))?.data);
 ch=await challenge('reveal');payload=await seal(auth,aad('reveal',ch,'request'),'{}');now+=61000;
 assert(!(await remote('execute',{operation:'reveal',challenge:ch,...payload}))?.data);
 ch=await challenge('reveal');payload=await seal(auth,aad('reveal',ch,'request'),'{}');
 assert(!(await remote('execute',{operation:'reveal',challenge:ch,...payload,data:b64(crypto.getRandomValues(new Uint8Array(32)))}))?.data);
 assert(!(await remote('execute',{operation:'reveal',challenge:ch,...payload}))?.data);
 ch=await challenge('change');const newCopy=await seal(vault,'ytmr-password-v1/extension/copy',next);
 payload=await seal(auth,aad('change',ch,'request'),JSON.stringify({password:next,copyIv:newCopy.iv,copyData:newCopy.data}));
 const changed=await remote('execute',{operation:'change',challenge:ch,...payload});
 assert.deepEqual(JSON.parse(await open(auth,aad('change',ch,'response'),changed.iv,changed.data)),{ok:true});
 assert.notEqual(state.lock.salt,lock.salt);assert.equal(state.lock.hash,makeHash(next,Buffer.from(state.lock.salt,'hex')));
 for(const key of ['relayUrl','token','pcCode','calendar','sound','remoteSettings','remoteSettingsScope','agent'])assert.equal(state[key],JSON.parse(before)[key]);
 assert(!JSON.stringify(state).includes(next));
 assert(!(await localPasswordVault({action:'recover',recoveryKey:b64(crypto.getRandomValues(new Uint8Array(32))),password:recovered,confirmation:recovered})).ok);
 assert((await localPasswordVault({action:'recover',recoveryKey:enrolled.recoveryKey,password:recovered,confirmation:recovered})).ok);
 assert.equal(state.lock.hash,makeHash(recovered,Buffer.from(state.lock.salt,'hex')));
 ch=await challenge('disable');payload=await seal(auth,aad('disable',ch,'request'),'{}');
 const disabled=await remote('execute',{operation:'disable',challenge:ch,...payload});
 assert.deepEqual(JSON.parse(await open(auth,aad('disable',ch,'response'),disabled.iv,disabled.data)),{ok:true});
 assert.equal((await remote('status')).available,false);assert.equal(state.lock.hash,makeHash(recovered,Buffer.from(state.lock.salt,'hex')));
 console.log('PASS: extension recovery enrollment, split keys, wrong/replayed/expired request, password change, local recovery and opt-out');
})().catch(e=>{console.error(e);process.exitCode=1});
