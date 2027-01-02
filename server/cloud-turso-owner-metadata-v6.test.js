'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash,generateKeyPairSync,sign,createPublicKey,diffieHellman,hkdfSync,createDecipheriv}=require('node:crypto');
const {createOwnerTursoMetadataCollector}=require('./cloud-turso-owner-metadata-v6');
const {createTursoOperatorMetadataBridge,serveOperatorMetadataV6,operatorMetadataPathV6,operatorMetadataAdmissionHeaderV6}=require('./cloud-turso-operator-metadata-v6');
const EventEmitter=require('node:events');
const H=x=>createHash('sha256').update(x).digest('hex');
const t=Date.UTC(2027,0,2,15),src='a'.repeat(40),acc='00000000-0000-4000-8000-000000000001',grp='00000000-0000-4000-8000-000000000002';
const ids=['00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005'];
const names=['ytmr-scope-a-270102','ytmr-scope-b-270102'];
const prod={Name:'fixture-only',DbId:ids[0],Hostname:'fixture-only-example.turso.io',group:'default',parent:null,delete_protection:false,block_reads:false,block_writes:false};
const cand=names.map((Name,i)=>({...prod,Name,DbId:ids[i+1],Hostname:'synthetic-'+i+'.turso.io'}));
const testEnv={YTMR_TURSO_V6_METADATA_OWNER_READ:'1',TURSO_ORG_SLUG:'almogmaman12',TURSO_API_TOKEN:'fixture-never-real',TURSO_DATABASE_URL:'libsql://'+prod.Hostname,RENDER_GIT_COMMIT:src};
const ack=['1'.repeat(64),'2'.repeat(64)];
const baseline=H(JSON.stringify([{idDigest:H(ids[0]),hostDigest:H(prod.Hostname),resourceDigest:H(JSON.stringify(['ytmr-turso-db-identity-v6',acc,ids[0],prod.Hostname,prod.Name,grp])),groupDigest:H(grp)}]));
const em=()=>({headersSent:false,destroyed:false,writeHead(code){this.headersSent=true;this.code=code;},end(body){this.body=body;}});
function fixture({count=0,modify=(p,x)=>x}={}){
 let current=count,requests=[];const group={name:'default',uuid:grp,locations:['aws-eu-central-1']};
 async function fake(url,opts){
  const prefix='https://api.turso.tech/v1/organizations/almogmaman12';
  assert.ok(url.startsWith(prefix));const p=url.slice(prefix.length);requests.push(p);
  assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer fixture-never-real');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');assert.equal(opts.body,undefined);
  const rows=[prod,...cand.slice(0,current)];
  const payloads={'':{organization:{slug:'almogmaman12',plan_id:'starter',overages:false,blocked_reads:false,blocked_writes:false,platform:'',plan_timeline:'monthly'}},
   '/plans':{plans:[{name:'starter',price:'0',prices:[{value:'0'}],quotas:{databases:100,storage:5000000000,rowsRead:500000000,rowsWritten:10000000,bytesSynced:3000000000,groups:1,locations:3}}]},
   '/subscription':{subscription:{plan:'starter',overages:false}},'/groups':{groups:[group]},'/groups/default':{group},'/databases':{databases:rows},
   '/usage':{organization:{uuid:acc,usage:{databases:rows.length,storage_bytes:14300001,rows_read:336701,rows_written:2619,bytes_synced:0,groups:0,locations:2},databases:rows.map(x=>({uuid:x.DbId}))}}};
  if(p.startsWith('/databases/')){assert.ok(names.includes(p.slice(11)));const x=rows.find(x=>x.Name===p.slice(11));if(x)payloads[p]={database:x};}
  const val=modify(p,payloads[p]);const status=val===undefined?404:val===403?403:200;
  return {status,url,redirected:false,body:new Response(JSON.stringify(status===200?val:{error:'private provider response'})).body};
 }
 return {fake,requests,set:n=>current=n};
}
function config(purpose='pre'){
 const ed=generateKeyPairSync('ed25519'),x=generateKeyPairSync('x25519');
 const pd=H(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v6',acc,...ids.slice(1).sort()]));
 const c={version:1,kind:'ytmr-turso-operator-metadata-v6',activationId:'b'.repeat(64),purpose,sourceSha:src,
  claimDigest:purpose==='final'?'c'.repeat(64):null,accountDigest:purpose==='final'?H(acc):null,pairDigest:purpose==='final'?pd:null,baselineInventoryDigest:purpose==='final'?baseline:null,
  candidateIdDigests:purpose==='final'?ids.slice(1).map(H):[],creationAckDigests:purpose==='final'?ack:[],org:'almogmaman12',candidateNames:names,notBefore:t-1,expiresAt:t+600000,
  requestPublicKey:ed.publicKey.export({type:'spki',format:'der'}).toString('base64url'),recipientPublicKey:x.publicKey.export({type:'spki',format:'der'}).toString('base64url')};
 let sequence=0;
 function message(phase,bootId=null,knownCandidateIds=[],creationAckDigests=[],mods={}){
  const request={version:1,kind:'ytmr-turso-operator-metadata-request-v6',activationId:c.activationId,purpose:c.purpose,sourceSha:src,claimDigest:c.claimDigest,accountDigest:c.accountDigest,pairDigest:c.pairDigest,configDigest:H(JSON.stringify(c)),
   phase,bootId,knownCandidateIds,creationAckDigests,issuedAt:t,nonce:H('fixture'+ ++sequence),...mods};
  return JSON.stringify({request,signature:sign(null,Buffer.from(JSON.stringify(request)),ed.privateKey).toString('base64url')});
 }
 function open(r){
  const eph=createPublicKey({key:Buffer.from(r.ephemeralKey,'base64url'),type:'spki',format:'der'});
  const shared=diffieHellman({privateKey:x.privateKey,publicKey:eph});
  const aad=JSON.stringify(['ytmr-turso-operator-metadata-response-v6',c.activationId,c.purpose,c.sourceSha,c.claimDigest,r.requestDigest,r.ephemeralKey]);
  const key=Buffer.from(hkdfSync('sha256',shared,Buffer.from(r.salt,'base64url'),aad,32));
  const d=createDecipheriv('aes-256-gcm',key,Buffer.from(r.iv,'base64url'));d.setAAD(Buffer.from(aad));d.setAuthTag(Buffer.from(r.tag,'base64url'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(r.ciphertext,'base64url')),d.final()]).toString('utf8'));
 }
 return {env:{...testEnv,YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG:JSON.stringify(c)},message,open,c};
}
function bridge(c,f,extra={}){return createTursoOperatorMetadataBridge({env:c.env,clock:()=>t,elapsed:()=>1,canOperate:()=>true,fetchImpl:f.fake,...extra});}
async function handshake(c,b){const r=await b.handleRaw(c.message('challenge'));assert.ok(r);const p=c.open(r);assert.equal(p.providerPermit,false);return p.bootId;}

test('dormant, wrong org and missing owner never run provider GETs',async()=>{
 const f=fixture(),disabled=createOwnerTursoMetadataCollector({env:{...testEnv,YTMR_TURSO_V6_METADATA_OWNER_READ:'0'},fetchImpl:f.fake});
 assert.equal((await disabled.observe({phase:'before',stillOwner:()=>true})).status,'blocked');
 const wrong=createOwnerTursoMetadataCollector({env:{...testEnv,TURSO_ORG_SLUG:'wrong'},fetchImpl:f.fake});
 assert.equal((await wrong.observe({phase:'before',stillOwner:()=>true})).status,'blocked');
 const o=createOwnerTursoMetadataCollector({env:testEnv,fetchImpl:f.fake});
 assert.equal((await o.observe({phase:'before',stillOwner:()=>false})).reason,'owner_required');assert.equal(f.requests.length,0);
 assert.equal(createTursoOperatorMetadataBridge({env:testEnv,fetchImpl:f.fake}).enabled,false);
});
test('signed boot-bound pre phases return only encrypted exact quota, hashed baseline and disposable identities',async()=>{
 const c=config(),f=fixture(),b=bridge(c,f);assert.equal(b.enabled,true);
 const boot=await handshake(c,b);assert.equal(f.requests.length,0);
 const req=c.message('before',boot),sealed=await b.handleRaw(req);assert.ok(sealed);
 assert.equal(sealed.requestDigest,H(req));assert.ok(!JSON.stringify(sealed).includes(acc));
 const first=c.open(sealed).observation;
 assert.equal(first.status,'metadata_verified');assert.equal(first.quota.usage.storage_bytes,14300001);
 assert.equal(first.quota.usage.rows_read,336701);assert.equal(first.quota.subscriptionOverages,false);
 assert.equal(first.quota.organizationOverages,false);assert.equal(first.quota.groupCount,1);
 assert.deepEqual(first.billingInfrastructure,{groups:0,locations:2});assert.equal(first.inventory.length,1);
 assert.equal(first.inventory[0].idDigest,H(ids[0]));assert.equal(first.candidates.length,0);
 assert.ok(!JSON.stringify(first).includes(prod.Name));assert.ok(!JSON.stringify(first).includes(prod.Hostname));assert.ok(!JSON.stringify(first).includes(ids[0]));
 assert.equal(f.requests.length,9);assert.equal(await b.handleRaw(req),null);assert.equal(f.requests.length,9);
 f.set(1);const middle=c.open(await b.handleRaw(c.message('middle',boot,[],ack.slice(0,1)))).observation;
 assert.equal(middle.candidates[0].id,ids[1]);assert.equal(middle.candidates[0].name,names[0]);assert.equal(middle.inventory.length,2);
 f.set(2);const after=c.open(await b.handleRaw(c.message('after',boot,[H(ids[1])],ack))).observation;
 assert.deepEqual(after.candidates.map(x=>x.id),ids.slice(1));assert.equal(after.inventory.length,3);assert.equal(f.requests.length,27);
 assert.notEqual(first.quota.receiptDigest,after.quota.receiptDigest);
 assert.equal(await b.handleRaw(c.message('after',boot,[H(ids[1])],ack)),null);assert.equal(f.requests.length,27);
 assert.throws(()=>c.open({...sealed,tag:'A'.repeat(sealed.tag.length)}));
});
test('wrong signature, wrong boot, stale request, wrong deployment and attempted restart cannot access provider',async()=>{
 const c=config(),f=fixture(),b=bridge(c,f);const raw=JSON.parse(c.message('challenge'));raw.signature='A'.repeat(raw.signature.length);
 assert.equal(await b.handleRaw(JSON.stringify(raw)),null);
 const boot=await handshake(c,b);
 assert.equal(await b.handleRaw(c.message('before','f'.repeat(64))),null);
 assert.equal(await b.handleRaw(c.message('before',boot,[],[],{issuedAt:t-30001})),null);
 const second=bridge(c,f);assert.equal(await second.handleRaw(c.message('before',boot)),null);
 assert.equal(createTursoOperatorMetadataBridge({env:{...c.env,RENDER_GIT_COMMIT:'f'.repeat(40)},clock:()=>t,fetchImpl:f.fake}).enabled,false);
 assert.equal(f.requests.length,0);
});
test('official denial or unknown exact quota is encrypted blocked, no retry or candidate probes',async()=>{
 for(const variant of ['denied','overages','meter','inventory']){
  const c=config(),f=fixture({modify:(p,x)=>{
   if(p==='/subscription'&&variant==='denied')return 403;
   if(p==='/subscription'&&variant==='overages')return {subscription:{plan:'starter'}};
   if(p==='/usage'&&variant==='meter')delete x.organization.usage.storage_bytes;
   if(p==='/usage'&&variant==='inventory')x.organization.databases.push({uuid:ids[2]});
   return x;
  }}),b=bridge(c,f),boot=await handshake(c,b);
  const sealed=await b.handleRaw(c.message('before',boot));assert.ok(sealed);
  const result=c.open(sealed).observation;assert.equal(result.status,'blocked');assert.equal(result.providerPermit,false);assert.equal(f.requests.length,7);
  assert.equal(await b.handleRaw(c.message('before',boot)),null);assert.equal(f.requests.length,7);
 }
});
test('post-claim final and cleanup each require exact immutable pair/ack pin and restored baseline',async()=>{
 const c=config('final'),f=fixture({count:2}),b=bridge(c,f),boot=await handshake(c,b);
 assert.equal(await b.handleRaw(c.message('final',boot,ids.slice(1).map(H),['f'.repeat(64),ack[1]])),null);
 const result=c.open(await b.handleRaw(c.message('final',boot,ids.slice(1).map(H),ack))).observation;
 assert.equal(result.status,'metadata_verified');assert.equal(result.quota.usage.databases,3);assert.equal(f.requests.length,9);
 assert.equal(await b.handleRaw(c.message('final',boot,ids.slice(1).map(H),ack)),null);assert.equal(f.requests.length,9);
 f.set(0);const cleanup=c.open(await b.handleRaw(c.message('cleanup',boot,ids.slice(1).map(H),ack))).observation;assert.equal(cleanup.status,'metadata_verified');assert.equal(cleanup.quota.usage.databases,1);assert.equal(cleanup.candidates.length,0);assert.equal(H(JSON.stringify(cleanup.inventory)),baseline);assert.equal(f.requests.length,18);
 assert.equal(await b.handleRaw(c.message('cleanup',boot,ids.slice(1).map(H),ack)),null);assert.equal(f.requests.length,18);
});
test('HTTP fixed route rejects default-off, query, non-HTTPS forwarded origin and wrong content type',async()=>{
 const req=()=>Object.assign(new EventEmitter(),{url:operatorMetadataPathV6,method:'POST',headers:{'content-type':'application/json','content-length':'10','x-forwarded-proto':'https'}});
 let called=0;const b={enabled:true,handleRaw:async()=>{called++;return null;}};
 for(const mod of [{url:operatorMetadataPathV6+'?x=1'},{method:'GET'},{headers:{'content-type':'text/plain'}},{headers:{'content-type':'application/json','content-length':'10'}},{}]){
  const r=Object.assign(req(),mod),s=em();await serveOperatorMetadataV6(r,s,mod&&Object.keys(mod).length?b:{enabled:false},{});
  assert.equal(s.code,404);assert.equal(called,0);
 }
});
test('external controller keeps key objects private and interoperates without network, stops on uncertain/repeated response',async()=>{
 const {createTursoMetadataOperatorControllerV6}=require('./cloud-turso-operator-controller-v6');
 const controller=createTursoMetadataOperatorControllerV6({purpose:'pre',sourceSha:src,clock:()=>t,durationMs:600000});
 assert.deepEqual(Object.keys(controller),['publicConfig','request','admissionHeader','accept','stop']);
 const f=fixture(),b=bridge({env:{...testEnv,YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG:controller.publicConfig}},f);
 const challenge=await b.handleRaw(controller.request('challenge'));assert.equal(controller.accept(challenge).providerPermit,false);
 const first=await b.handleRaw(controller.request('before'));assert.equal(controller.accept(first).observation.status,'metadata_verified');
 f.set(1);const second=await b.handleRaw(controller.request('middle',{ackDigests:ack.slice(0,1)}));assert.equal(controller.accept(second).observation.candidates[0].id,ids[1]);
 f.set(2);const last=await b.handleRaw(controller.request('after',{ackDigests:ack}));assert.equal(controller.accept(last).observation.candidates.length,2);
 assert.throws(()=>controller.request('after',{ackDigests:ack}));assert.equal(f.requests.length,27);
 const closed=createTursoMetadataOperatorControllerV6({purpose:'pre',sourceSha:src,clock:()=>t});
 closed.request('challenge');assert.throws(()=>closed.request('challenge'));assert.throws(()=>closed.accept(challenge));
});
test('owner request disconnect terminates in-flight metadata and seals no response or retry',async()=>{
 const c=config(),f=fixture(),b1=bridge(c,f),boot=await handshake(c,b1);let connected=true;
 // The phase starts while connected, then the first metadata response loses
 // the operator connection. No subsequent exact candidate lookup is allowed.
 const closed={...f,fake:async(...args)=>{const r=await f.fake(...args);connected=false;return r;}};
 const b=bridge(c,closed),newBoot=await handshake(c,b);
 assert.equal(await b.handleRaw(c.message('before',newBoot),{stillConnected:()=>connected}),null);
 assert.ok(f.requests.length<=7);const n=f.requests.length;connected=true;
 assert.equal(await b.handleRaw(c.message('before',newBoot)),null);assert.equal(f.requests.length,n);
 assert.notEqual(boot,newBoot);
});
test('external controller final+cleanup pins exact original inventory and handles only two observations',async()=>{
 const {createTursoMetadataOperatorControllerV6}=require('./cloud-turso-operator-controller-v6');
 const controller=createTursoMetadataOperatorControllerV6({purpose:'final',sourceSha:src,clock:()=>t,claimDigest:'c'.repeat(64),accountDigest:H(acc),
  pairDigest:H(JSON.stringify(['ytmr-turso-scoped-reader-attempt-v6',acc,...ids.slice(1).sort()])),baselineInventoryDigest:baseline,candidateIdDigests:ids.slice(1).map(H),creationAckDigests:ack});
 const f=fixture({count:2}),b=bridge({env:{...testEnv,YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG:controller.publicConfig}},f);
 controller.accept(await b.handleRaw(controller.request('challenge')));
 const final=controller.accept(await b.handleRaw(controller.request('final',{ackDigests:ack})));assert.equal(final.observation.status,'metadata_verified');
 f.set(0);const post=controller.accept(await b.handleRaw(controller.request('cleanup',{ackDigests:ack})));
 assert.equal(post.observation.status,'metadata_verified');assert.equal(post.observation.quota.usage.databases,1);
 assert.throws(()=>controller.request('cleanup',{ackDigests:ack}));assert.equal(f.requests.length,18);
});
function httpFixture(raw,header){
 const req=Object.assign(new EventEmitter(),{url:operatorMetadataPathV6,method:'POST',headers:{'content-type':'application/json','content-length':String(Buffer.byteLength(raw)),'x-forwarded-proto':'https',[operatorMetadataAdmissionHeaderV6]:header},aborted:false});
 const response=Object.assign(new EventEmitter(),em());return {req,response};
}
test('public HTTP preauth rejects invalid header, saturates global verification, never buffers or tracks invalid requests',async()=>{
 const {createTursoMetadataOperatorControllerV6}=require('./cloud-turso-operator-controller-v6');
 const controller=createTursoMetadataOperatorControllerV6({purpose:'pre',sourceSha:src,clock:()=>t});
 const f=fixture();let mono=1,tracked=0;
 const b=bridge({env:{...testEnv,YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG:controller.publicConfig}},f,{elapsed:()=>mono});
 const raw=controller.request('challenge'),header=controller.admissionHeader();
 const track=async task=>{tracked++;return task();};
 for(let i=0;i<6;i++){
  const invalid=httpFixture(raw,'A'.repeat(40));await serveOperatorMetadataV6(invalid.req,invalid.response,b,{},track);
  assert.equal(invalid.response.code,404);assert.equal(invalid.req.listenerCount('data'),0);
 }
 const saturated=httpFixture(raw,header);await serveOperatorMetadataV6(saturated.req,saturated.response,b,{},track);
 assert.equal(saturated.response.code,404);assert.equal(saturated.req.listenerCount('data'),0);assert.equal(f.requests.length,0);assert.equal(tracked,0);
 // Fresh window; diagnostic-only throttling does not hold relay drain.
 mono+=5000;const good=httpFixture(raw,header),waiting=serveOperatorMetadataV6(good.req,good.response,b,{},track);
 assert.equal(good.req.listenerCount('data'),1);
 const concurrent=httpFixture(raw,header);await serveOperatorMetadataV6(concurrent.req,concurrent.response,b,{},track);
 assert.equal(concurrent.response.code,404);assert.equal(concurrent.req.listenerCount('data'),0);assert.equal(tracked,0);
 good.req.emit('data',Buffer.from(raw));good.req.emit('end');await waiting;assert.equal(good.response.code,200);controller.accept(JSON.parse(good.response.body));
 assert.equal(f.requests.length,0);assert.equal(tracked,0); // challenge is not metadata work
 const before=controller.request('before'),beforeHeader=controller.admissionHeader(),valid=httpFixture(before,beforeHeader);
 const promise=serveOperatorMetadataV6(valid.req,valid.response,b,{},track);
 assert.equal(tracked,0);valid.req.emit('data',Buffer.from(before));valid.req.emit('end');await promise;
 assert.equal(valid.response.code,200);assert.equal(controller.accept(JSON.parse(valid.response.body)).observation.status,'metadata_verified');
 assert.equal(f.requests.length,9);assert.equal(tracked,1);
 const replay=httpFixture(before,beforeHeader);await serveOperatorMetadataV6(replay.req,replay.response,b,{},track);
 assert.equal(replay.response.code,404);assert.equal(replay.req.listenerCount('data'),0);assert.equal(tracked,1);
});
test('signed header cannot authorize mutated body or an aborted request; terminal, no provider, no tracking',async()=>{
 const {createTursoMetadataOperatorControllerV6}=require('./cloud-turso-operator-controller-v6');
 for(const variant of ['tamper','abort']){
  const c=createTursoMetadataOperatorControllerV6({purpose:'pre',sourceSha:src,clock:()=>t}),f=fixture(),b=bridge({env:{...testEnv,YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG:c.publicConfig}},f);
  const raw=c.request('challenge'),header=c.admissionHeader(),http=httpFixture(raw,header);let tracked=0;
  const done=serveOperatorMetadataV6(http.req,http.response,b,{},async task=>{tracked++;return task();});
  if(variant==='tamper'){http.req.emit('data',Buffer.from(raw.replace('challenge','challengf')));http.req.emit('end');}
  else {http.req.aborted=true;http.req.emit('aborted');}
  await done;
  const repeat=httpFixture(raw,header);await serveOperatorMetadataV6(repeat.req,repeat.response,b,{},async task=>{tracked++;return task();});
  assert.equal(repeat.response.code,404);assert.equal(repeat.req.listenerCount('data'),0);assert.equal(tracked,0);assert.equal(f.requests.length,0);
 }
});
