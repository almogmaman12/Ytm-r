'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createNativeAuthorityCustodianClient,custodianClientIdentity,createCustodianBoundNativeFleetAdmission}=require('./cloud-native-authority-custodian-client');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const signer=()=>{const k=crypto.generateKeyPairSync('ed25519');return {...k,pem:k.publicKey.export({type:'spki',format:'pem'}),digest:sha(k.publicKey.export({type:'spki',format:'der'}))};};
const endpoint=(mode,label,signerDigest)=>{
 const authenticationKey=crypto.randomBytes(32).toString('hex'),authenticationKeyDigest=sha(Buffer.concat([Buffer.from('ytmr-authority-custodian-auth-v1\0'),Buffer.from(authenticationKey,'hex')]));
 const url='https://'+label+'.invalid/v1/ytmr/native-authority/'+(mode==='lease'?'lease-read':'admission-read'),scopeDigest=sha(label);
 return {url,scopeDigest,endpointDigest:sha(JSON.stringify(['ytmr-native-authority-custodian-endpoint-v1',mode,url,scopeDigest,signerDigest,authenticationKeyDigest])),authenticationKey,authenticationKeyDigest};
};
const now=1800000000000,leaseSubject=sha('synthetic exact lease subject');
const leaseRequest={kind:'ytmr-owner-lease-v1',subject:leaseSubject,nonce:sha('nonce'),issuedAt:now,expiresAt:now+60000};
function response(url,body,status=200){
 const r=new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
 Object.defineProperty(r,'url',{value:url});
 return r;
}
const leaseReply=(k,request)=>{
 const r={revision:'2',digest:sha('data'),index:'5',headDigest:sha('head')};
 return {...r,signature:crypto.sign(null,Buffer.from(JSON.stringify([request,r.revision,r.digest,r.index,r.headDigest])),k.privateKey).toString('base64url')};
};
test('real HTTPS route client uses only exact scoped authorities; transport outage alternate is same signer, no transfer path',async()=>{
 const k=signer(),routes=[endpoint('lease','custodian-one',k.digest),endpoint('lease','custodian-two',k.digest)];
 let seen=[],reserves=0,mode='outage';
 const conf={mode:'lease',signerPublicKey:k.pem,signerDigest:k.digest,endpoints:routes,leaseSubject,
  reserve:()=>{reserves++;return true;},clock:()=>now,elapsed:()=>100,
  fetchImpl:async(url,o)=>{
   seen.push(url);
   const b=routes.find(r=>r.url===url);
   assert.equal(o.redirect,'manual');assert.equal(o.credentials,'omit');
   assert.equal(o.headers['x-ytmr-custodian-scope'],b.scopeDigest);
   assert.equal(o.headers['x-ytmr-custodian-auth'],crypto.createHmac('sha256',Buffer.from(b.authenticationKey,'hex')).update(JSON.stringify(['ytmr-native-authority-custodian-read-v1',b.endpointDigest,b.scopeDigest,o.body])).digest('hex'));
   if(mode==='outage'&&url===routes[0].url)throw new TypeError('synthetic unreachable transport');
   if(mode==='denial')return response(url,{},403);
   if(mode==='redirect')return response(url,{},302);
   return response(url,leaseReply(mode==='wrong'?signer():k,JSON.parse(o.body)));
  }};
 const client=createNativeAuthorityCustodianClient(conf);
 assert.deepEqual(await client.read(leaseRequest),leaseReply(k,leaseRequest));
 assert.deepEqual(seen,routes.map(r=>r.url));assert.equal(reserves,2);
 assert.equal(custodianClientIdentity(client).signerDigest,k.digest);
 assert.equal(custodianClientIdentity({...client}),null);
 await assert.rejects(client.transfer({}));
 for(const next of ['denial','redirect','wrong']){
  mode=next;seen=[];await assert.rejects(client.read(leaseRequest));assert.deepEqual(seen,[routes[0].url]);
 }
 seen=[];await assert.rejects(client.read({...leaseRequest,subject:sha('other authority')}));assert.equal(seen.length,0);
 assert.throws(()=>createNativeAuthorityCustodianClient({...conf,endpoints:[{...routes[0],endpointDigest:sha('wrong endpoint')}]}));
 assert.throws(()=>createNativeAuthorityCustodianClient({...conf,endpoints:[routes[0],routes[0]]}));
 client.close();await assert.rejects(client.read(leaseRequest));
});
test('independent admission client pins deployment/profile and exact challenge; fake host composition is rejected before native construction',async()=>{
 const k=signer(),b=endpoint('admission','custody',k.digest);
 const admissionPin={deploymentBindingDigest:sha('deployment'),validatorSetDigest:sha('members'),profileDigests:[sha('profile')]};
 const req={version:1,kind:'ytmr-native-host-admission-v1',deploymentBindingDigest:admissionPin.deploymentBindingDigest,
  pinDigest:sha('pin'),profileDigest:admissionPin.profileDigests[0],validatorSetDigest:admissionPin.validatorSetDigest,nonce:sha('nonce'),issuedAt:now,expiresAt:now+30000};
 let calls=0,replay=false,denied=false;
 const c=createNativeAuthorityCustodianClient({mode:'admission',signerPublicKey:k.pem,signerDigest:k.digest,endpoints:[b],admissionPin,
  reserve:()=>!denied,clock:()=>now,elapsed:()=>100,fetchImpl:async(url,o)=>{
   calls++;const q=JSON.parse(o.body),body=JSON.stringify(replay?{...q,nonce:sha('other nonce')}:q);
   return response(url,{body,signature:crypto.sign(null,Buffer.from(body),k.privateKey).toString('base64url')});
  }});
 assert.equal((await c.readAdmission(req)).body,JSON.stringify(req));
 await assert.rejects(c.readAdmission({...req,profileDigest:sha('unapproved profile')}));assert.equal(calls,1);
 denied=true;await assert.rejects(c.readAdmission(req));assert.equal(calls,1);denied=false;
 replay=true;await assert.rejects(c.readAdmission(req));assert.equal(calls,2);
 assert.throws(()=>createCustodianBoundNativeFleetAdmission({leaseCustodians:[{publicKey:k.pem,read:()=>true},{},{}],admissionCustodian:c,
  configuration:()=>assert.fail('native construction forbidden')}));
 c.close();
});

test('branded independent HTTPS custodians bind exact existing native admission before lazy native resource construction',async()=>{
 const leaseSigners=[signer(),signer(),signer()],a=signer(),grant=signer();
 const p={namespace:sha('ns'),deploymentDigest:sha('dep'),generation:sha('generation'),provider:'Neon',resourceDigest:sha('owner'),
   authorityDigest:sha('authority'),epoch:'2',revision:'0',digest:sha('data'),index:'1',headDigest:sha('head'),
   qualificationDigest:sha('qualification'),journalResourceDigest:sha('log resource'),verificationKeyDigest:grant.digest,
   journalKeyDigest:sha('key identity'),uncertaintyMs:1000,commitMarginMs:1000};
 const profile={provider:p.provider,resourceDigest:p.resourceDigest,qualificationDigest:p.qualificationDigest,journalDomain:'Cloudflare DO',
   journalResourceDigest:p.journalResourceDigest,verificationKeyDigest:p.verificationKeyDigest,journalKeyDigest:p.journalKeyDigest,
   custodyDigest:sha('custody'),budgetDigest:sha('budget'),retentionResourceDigest:sha('retention')};
 const deployment={namespace:p.namespace,deploymentDigest:p.deploymentDigest,releaseDigest:sha('release'),hostedEvidenceDigest:sha('hosted'),
   legacyRetirementDigest:sha('retirement'),profiles:[profile]};
 const profileDigest=sha(JSON.stringify(['ytmr-native-host-profile-v1',...Object.values(profile)]));
 const ids=leaseSigners.map(k=>k.digest).sort(),validatorSetDigest=sha(JSON.stringify(ids));
 const deploymentBindingDigest=sha(JSON.stringify(['ytmr-native-host-deployment-v1',deployment.namespace,deployment.deploymentDigest,
   deployment.releaseDigest,deployment.hostedEvidenceDigest,deployment.legacyRetirementDigest,[profileDigest],validatorSetDigest]));
 const fields=['namespace','generation','authorityDigest','resourceDigest','qualificationDigest','journalResourceDigest','deploymentDigest','verificationKeyDigest','journalKeyDigest'];
 const subject=sha(JSON.stringify(['ytmr-lease-membership-v1',...fields.map(k=>p[k]),p.provider,p.epoch,p.uncertaintyMs,p.commitMarginMs,ids]));
 let leaseCalls=0,admissionCalls=0,constructed=0;
 const leaseCustodians=leaseSigners.map((k,i)=>createNativeAuthorityCustodianClient({mode:'lease',signerPublicKey:k.pem,signerDigest:k.digest,
   endpoints:[endpoint('lease','vote-'+i,k.digest)],leaseSubject:subject,reserve:()=>true,clock:()=>now,elapsed:()=>100,
   fetchImpl:async(url,o)=>{leaseCalls++;return response(url,leaseReply(k,JSON.parse(o.body)));}}));
 const admissionCustodian=createNativeAuthorityCustodianClient({mode:'admission',signerPublicKey:a.pem,signerDigest:a.digest,endpoints:[endpoint('admission','admit',a.digest)],
  admissionPin:{deploymentBindingDigest,validatorSetDigest,profileDigests:[profileDigest]},reserve:()=>true,clock:()=>now,elapsed:()=>100,
  fetchImpl:async(url,o)=>{admissionCalls++;const body=o.body;return response(url,{body,signature:crypto.sign(null,Buffer.from(body),a.privateKey).toString('base64url')});}});
 const host=createCustodianBoundNativeFleetAdmission({deployment,initial:p,leaseCustodians,admissionCustodian,
  configuration:()=>{constructed++;throw Error('isolated native transport intentionally absent');},clock:()=>now,elapsed:()=>100});
 await assert.rejects(host.start(),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
 assert.equal(admissionCalls,1);assert.equal(constructed,1);assert.equal(leaseCalls,0);
 assert.equal(host.status().authorityVerified,false);
 host.close();for(const c of [...leaseCustodians,admissionCustodian])c.close();
});
