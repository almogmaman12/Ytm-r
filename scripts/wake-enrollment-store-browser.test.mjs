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
 return {pin:upgraded,claim:persisted};
})()`;
const reopen=`(async()=>{
 const {pin,claim}=saved;let at=1000002;const a=createAgentWakeEnrollmentStore({enabled:true,verifyCurrentAuthority:async()=>true,clock:()=>at});
 const check=(condition,why)=>{if(!condition)throw Error(why);};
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
 const saved=await evaluate(endpoint,canonical+'\n'+fixture);assert(saved?.pin&&saved?.claim);
 await stop();endpoint=await launch();
 assert.equal(await evaluate(endpoint,canonical+'\nconst saved='+JSON.stringify(saved)+';\n'+reopen),true);
 console.log('Real Chromium IndexedDB wake enrollment: default-off, durable nonce concurrency, independent restart, revocation, generation, partial loss and unqualified v1 migration rejection tests passed');
}finally{await stop();await new Promise(resolve=>web.close(resolve));await rm(profile,{recursive:true,force:true});}
