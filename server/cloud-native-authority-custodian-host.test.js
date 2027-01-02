'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const {openCustodianHost,custodianHostSchema}=require('./cloud-native-authority-custodian-host');
const {createNativeAuthorityCustodianClient}=require('./cloud-native-authority-custodian-client');
const H=x=>crypto.createHash('sha256').update(x).digest('hex');
const keys=()=>{const k=crypto.generateKeyPairSync('ed25519');return {privateKey:k.privateKey.export({type:'pkcs8',format:'pem'}),publicKey:k.publicKey.export({type:'spki',format:'pem'}),digest:H(k.publicKey.export({type:'spki',format:'der'}))};};
const env=(s,k)=>{const body=JSON.stringify(s);return JSON.stringify({body,signature:crypto.sign(null,Buffer.from(body),k.privateKey).toString('base64url')});};
function setup(t,mode){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-custodian-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'existing.sqlite'),signer=keys(),root=keys(),scopeDigest=H('scope'),authenticationKey=crypto.randomBytes(32).toString('hex');
 const url='https://custodian.invalid/v1/ytmr/native-authority/'+(mode==='lease'?'lease-read':'admission-read');
 const pins=crypto.pbkdf2Sync(Buffer.from(authenticationKey,'hex'),JSON.stringify(['ytmr-native-authority-custodian-pins-v2',mode,url,scopeDigest,signer.digest]),600000,64,'sha256');
 const endpoint={url,scopeDigest,authenticationKey,authenticationKeyDigest:pins.subarray(0,32).toString('hex'),endpointDigest:pins.subarray(32).toString('hex')};pins.fill(0);
 let now=1800000000000,elapsed=100;
 const binding=mode==='lease'?{subject:H('sole incumbent'),revision:'2',digest:H('data'),index:'5',headDigest:H('head')}:
  {deploymentBindingDigest:H('deployment'),pinDigest:H('pin'),profileDigest:H('profile'),validatorSetDigest:H('validators')};
 const state={version:2,kind:'ytmr-custodian-incumbent-floor-v2',mode,signerDigest:signer.digest,endpointDigest:endpoint.endpointDigest,scopeDigest,
  termId:H('existing term'),sequence:'1',priorStateDigest:H('prior retained proof'),notBefore:now-1000,expiresAt:now+180000,binding};
 const raw=env(state,root),pin=H(raw),db=new DatabaseSync(file);
 for(const sql of custodianHostSchema)db.exec(sql);
 db.prepare('INSERT INTO custodian_state VALUES(1,?,?)').run(raw,pin);db.close();
 const config={file,mode,...endpoint,signerPrivateKey:signer.privateKey,signerDigest:signer.digest,authorityPublicKey:root.publicKey,authoritySignerDigest:root.digest,expectedStateDigest:pin,clock:()=>now,elapsed:()=>elapsed};
 let host=openCustodianHost(config);
 const calls=[];
 const c=createNativeAuthorityCustodianClient({mode,signerPublicKey:signer.publicKey,signerDigest:signer.digest,endpoints:[endpoint],
  ...(mode==='lease'?{leaseSubject:binding.subject}:{admissionPin:{deploymentBindingDigest:binding.deploymentBindingDigest,validatorSetDigest:binding.validatorSetDigest,profileDigests:[binding.profileDigest]}}),
  reserve:()=>true,clock:()=>now,elapsed:()=>elapsed,fetchImpl:async(url,o)=>{
   const args={method:o.method,path:new URL(url).pathname,scope:o.headers['x-ytmr-custodian-scope'],mac:o.headers['x-ytmr-custodian-auth'],body:o.body};
   calls.push(args);const result=host.handle(args),r=new Response(result.body,{status:result.status,headers:{'content-type':'application/json'}});
   Object.defineProperty(r,'url',{value:url});return r;
  }});
 t.after(()=>{host.close();c.close();});
 const tick=(n=1)=>{now+=n;elapsed+=n;};
 const request=()=>mode==='lease'?{kind:'ytmr-owner-lease-v1',subject:binding.subject,nonce:crypto.randomBytes(32).toString('hex'),issuedAt:now,expiresAt:now+60000}:
  {version:1,kind:'ytmr-native-host-admission-v1',...binding,nonce:crypto.randomBytes(32).toString('hex'),issuedAt:now,expiresAt:now+30000};
 return {file,state,pin,root,config,c,calls,tick,advanceElapsed:n=>elapsed+=n,request,mode,get host(){return host;},restart:(nextPin=pin)=>{host.close();host=openCustodianHost({...config,expectedStateDigest:nextPin});},sign:s=>env(s,root)};
}
test('actual v2 client and durable SQLite incumbent signer: restart replay, pinned higher floor CAS, moved subject/fork, stale DB rejected',async t=>{
 const f=setup(t,'lease');f.tick();
 const req=f.request(),result=await f.c.read(req);
 assert.equal(result.revision,'2');assert.equal(f.host.handle(f.calls[0]).status,403);
 assert.equal(f.host.handle({...f.calls[0],mac:'f'.repeat(64)}).status,403);
 f.restart();f.tick();
 // replay from previous boot also fails; a fresh authenticated nonce works.
 assert.equal(f.host.handle(f.calls[0]).status,403);
 assert.equal((await f.c.read(f.request())).revision,'2');
 const next={...f.state,sequence:'2',priorStateDigest:f.pin,binding:{...f.state.binding,revision:'3',index:'7',digest:H('new data'),headDigest:H('new head')}};
 const raw=f.sign(next),pin=H(raw),oldPath=f.file+'.snapshot';fs.copyFileSync(f.file,oldPath);
 f.host.advance(raw,pin);f.tick();assert.equal((await f.c.read(f.request())).revision,'3');
 assert.throws(()=>f.restart(f.pin));f.restart(pin);f.tick();assert.equal((await f.c.read(f.request())).revision,'3');
 // A valid external signature alone cannot change owner/term or fork.
 const fork=f.sign({...next,sequence:'3',priorStateDigest:pin,binding:{...next.binding,headDigest:H('fork')}});
 assert.throws(()=>f.host.advance(fork,H(fork)));await assert.rejects(f.c.read(f.request()));
 f.restart(pin);f.tick();
 const move=f.sign({...next,sequence:'3',priorStateDigest:pin,binding:{...next.binding,revision:'4',index:'9',subject:H('different owner')}});
 assert.throws(()=>f.host.advance(move,H(move)));await assert.rejects(f.c.read(f.request()));
 f.restart(pin);f.tick();f.advanceElapsed(1000);await assert.rejects(f.c.read(f.request()));
 f.restart(pin);f.tick(180000);await assert.rejects(f.c.read(f.request()));
 // Restore old durable bytes but retain the trusted latest pin, not the DB's
 // stale claim. Startup cannot authorize the old checkpoint.
 f.host.close();fs.copyFileSync(oldPath,f.file);assert.throws(()=>f.restart(pin));
});
test('exact admission proof contract rejects alternate profile/pin and requires persisted signed preauthorized term',async t=>{
 const f=setup(t,'admission');f.tick();
 const req=f.request();assert.equal((await f.c.readAdmission(req)).body,JSON.stringify(req));
 await assert.rejects(f.c.readAdmission({...f.request(),pinDigest:H('not authorized')}));
 f.restart();f.tick();assert.equal((await f.c.readAdmission(f.request())).body.includes('ytmr-native-host-admission-v1'),true);
});
