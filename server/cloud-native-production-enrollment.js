'use strict';
// Private startup enrollment preflight. No production trust root, credential,
// provider constructor, network call, socket admission or signing key here.
// This release cannot open independent_required; authenticated hosted proof
// and a concrete approved alternate authority verifier are missing.
const fs=require('node:fs/promises'),constants=require('node:fs').constants,path=require('node:path'),crypto=require('node:crypto');
const {custodianHostIdentity}=require('./cloud-native-authority-custodian-client');
const fail=()=>Object.assign(Error('Independent production host enrollment unconfirmed'),{code:'INDEPENDENT_AUTHORITY_UNQUALIFIED'});
const H=v=>crypto.createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const names=['Neon','Supabase','Cloudflare D1','Turso'];
const brands=new WeakMap();
const buildFields=['currentMainCommit','currentSourceTreeDigest','currentWorkflowDigest','currentEntrypointDigest'];
const fileFields=['enrollment','buildProof','plan','reports'];
const eFields=['version','kind','authorityProfile','releaseDigest','deployment','initial','custodians','hostBootstrapVerifierDigest',
 'qualificationEvidenceDigest','journalEvidenceDigest','retentionEvidenceDigest','escrowEvidenceDigest','legacyRetirementEvidenceDigest','issuedAt','expiresAt'];
const bFields=['version','kind',...buildFields,'releaseDigest','issuedAt','expiresAt'];
function parse(raw,fields,max=1048576){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max)throw fail();
 const v=JSON.parse(raw);
 if(!exact(v,fields)||JSON.stringify(Object.fromEntries(fields.map(k=>[k,v[k]])))!==raw)throw fail();
 return v;
}
function verifier(pem,digest){
 const key=crypto.createPublicKey(pem);
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==pem||H(key.export({type:'spki',format:'der'}))!==digest)throw fail();
 return key;
}
function signed(env,key,fields){
 if(!exact(env,['body','signature'])||typeof env.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(env.signature))throw fail();
 const v=parse(env.body,fields),sig=Buffer.from(env.signature,'base64url');
 if(sig.length!==64||sig.toString('base64url')!==env.signature||!crypto.verify(null,Buffer.from(env.body),key,sig))throw fail();
 return v;
}
// Exact local existing private regular file; no symlinks, hard links or
// group/world-readable credentials/metadata. No implicit file creation.
// Parent directory must be private and supplied by trusted deployment.
async function readPrivate(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||path.normalize(file)!==file||!Number.isInteger(process.getuid?.()))throw fail();
 const dirname=path.dirname(file);
 // O_NOFOLLOW covers the final component only. Require the entire lexical
 // path to resolve to itself before and after opening, and compare the
 // opened inode to the path's current identity. A same-UID/root attacker
 // remains outside this local filesystem boundary; signed exact content
 // digest is still mandatory independently of path identity.
 if(await fs.realpath(dirname)!==dirname||await fs.realpath(file)!==file)throw fail();
 const ancestors=[];
 for(let p=dirname;;p=path.dirname(p)){
  const stat=await fs.lstat(p);
  // Reject writable non-sticky ancestors: another untrusted local user
  // must not be able to rename a trusted private directory while opening.
  // A trusted-owner sticky directory (e.g. /tmp) protects owned children.
  if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()&&stat.uid!==0||
     (stat.mode&0o022)!==0&&(stat.mode&0o1000)===0||p===dirname&&(stat.mode&0o077)!==0)throw fail();
  ancestors.push({p,stat});
  if(path.dirname(p)===p)break;
 }
 const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const s=await handle.stat();
  if(!s.isFile()||s.uid!==process.getuid()&&s.uid!==0||(s.mode&0o077)!==0||s.nlink!==1||s.size<1||s.size>1048576)throw fail();
  const buf=Buffer.alloc(s.size+1),{bytesRead}=await handle.read(buf,0,buf.length,0),after=await handle.stat();
  if(bytesRead!==s.size||s.ino!==after.ino||s.dev!==after.dev||s.size!==after.size||s.mtimeMs!==after.mtimeMs||s.ctimeMs!==after.ctimeMs)throw fail();
  if(await fs.realpath(dirname)!==dirname||await fs.realpath(file)!==file)throw fail();
  for(const {p,stat} of ancestors){
   const current=await fs.lstat(p);
   if(!current.isDirectory()||current.isSymbolicLink()||['dev','ino','uid','mode'].some(k=>current[k]!==stat[k]))throw fail();
  }
  const currentFile=await fs.lstat(file);
  if(!currentFile.isFile()||currentFile.isSymbolicLink()||
     ['dev','ino','uid','mode','nlink','size','mtimeMs','ctimeMs'].some(k=>currentFile[k]!==after[k]))throw fail();
  return new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,bytesRead));
 }finally{await handle.close();}
}
function fresh(v,at,max){
 return Number.isSafeInteger(v.issuedAt)&&Number.isSafeInteger(v.expiresAt)&&v.issuedAt>0&&v.issuedAt<=at&&at<v.expiresAt&&v.expiresAt-v.issuedAt<=max;
}
function identity(e){
 const p=e.initial,d=e.deployment;
 if(!p||!d||!names.includes(p.provider)||!Array.isArray(d.profiles)||d.profiles.length!==1||
    p.namespace!==d.namespace||p.deploymentDigest!==d.deploymentDigest||d.releaseDigest!==e.releaseDigest||
    d.legacyRetirementDigest!==e.legacyRetirementEvidenceDigest||d.hostedEvidenceDigest!==e.qualificationEvidenceDigest)throw fail();
 const r=d.profiles[0];
 if(r.provider!==p.provider||!['resourceDigest','qualificationDigest','journalResourceDigest','verificationKeyDigest','journalKeyDigest'].every(k=>hex(p[k])&&p[k]===r[k])||
    r.custodyDigest!==e.escrowEvidenceDigest||r.journalDomain!=='Cloudflare DO'||!hex(r.retentionResourceDigest))throw fail();
 if(!Array.isArray(e.custodians)||e.custodians.length!==4||e.custodians.some((v,i)=>!exact(v,['mode','signerDigest','endpointDigests'])||
    v.mode!==(i===3?'admission':'lease')||!hex(v.signerDigest)||!Array.isArray(v.endpointDigests)||!v.endpointDigests.length||v.endpointDigests.length>2||
    !v.endpointDigests.every(hex)||new Set(v.endpointDigests).size!==v.endpointDigests.length)||
    new Set(e.custodians.map(v=>v.signerDigest)).size!==4||e.custodians.some(v=>v.signerDigest===e.hostBootstrapVerifierDigest))throw fail();
 return freeze({deployment:d,initial:p,custodians:e.custodians,hostBootstrapVerifierDigest:e.hostBootstrapVerifierDigest});
}
// Trusted pins supplied ONLY by a separately reviewed immutable deployment
// trust configuration. The enrollment file never chooses verification keys,
// release/build, or expected digest. No generic loader callback exists.
async function inspectEnrollmentFile({file,expectedFileDigest,enrollmentKey,enrollmentKeyDigest,buildKey,buildKeyDigest,
 qualificationKey,qualificationKeyDigest,expectedReleaseDigest,expectedLegacyRetirementDigest,expectedPlanDigest,currentBuild,
 clock=Date.now,elapsed=()=>performance.now()}={}){
 if(![expectedFileDigest,enrollmentKeyDigest,buildKeyDigest,qualificationKeyDigest,expectedReleaseDigest,expectedLegacyRetirementDigest,expectedPlanDigest].every(hex)||
    new Set([enrollmentKeyDigest,buildKeyDigest,qualificationKeyDigest]).size!==3||!exact(currentBuild,buildFields))throw fail();
 currentBuild=freeze(structuredClone(currentBuild));
 const ek=verifier(enrollmentKey,enrollmentKeyDigest),bk=verifier(buildKey,buildKeyDigest);verifier(qualificationKey,qualificationKeyDigest);
 const started=clock(),m=elapsed();let high=started,mono=m;
 function time(){
  const at=clock(),n=elapsed();
  if(!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(n)||n<mono||at-started>=30000||n-m>=30000)throw fail();
  high=at;mono=n;return at;
 }
 const raw=await readPrivate(file);
 if(H(raw)!==expectedFileDigest)throw fail();
 const f=parse(raw,fileFields),e=signed(f.enrollment,ek,eFields),b=signed(f.buildProof,bk,bFields);
 if(e.version!==1||e.kind!=='ytmr-production-independent-host-enrollment-v1'||e.releaseDigest!==expectedReleaseDigest||
    e.legacyRetirementEvidenceDigest!==expectedLegacyRetirementDigest||!['hostBootstrapVerifierDigest','qualificationEvidenceDigest','journalEvidenceDigest','retentionEvidenceDigest','escrowEvidenceDigest'].every(k=>hex(e[k]))||
    !fresh(e,time(),30000)||b.version!==1||b.kind!=='ytmr-authenticated-current-deployed-build-v1'||b.releaseDigest!==expectedReleaseDigest||
    !buildFields.every(k=>b[k]===currentBuild[k])||!fresh(b,time(),30000))throw fail();
 const composition=identity(e);
 // Existing four-way certification is explicitly DO-only. Neither a local
 // report nor merely calling an enrollment "independent custodian" proves
 // the nonmandatory control-plane failover needed by production.
 if(e.authorityProfile!=='do-capability-only-v1')throw fail();
 const cert=await import('./cloud-single-survivor-certification.mjs');
 const readCurrentBuild=()=>{if(!fresh(b,time(),30000)||!fresh(e,time(),30000))throw fail();return freeze({...currentBuild});};
 // Exact local measured entrypoint plus independently signed current build
 // proof; all four signed isolated hosted reports still mandatory.
 if(H(await fs.readFile(require.resolve('./server.js')))!==currentBuild.currentEntrypointDigest)throw fail();
 const assess=cert.createSingleSurvivorEvidenceVerifier({plan:f.plan,expectedPlanDigest,verificationKey:qualificationKey,
  verificationKeyDigest:qualificationKeyDigest,readCurrentBuild,clock:time}).assess({envelopes:f.reports});
 if(assess.capabilityConfirmed!==true||assess.productionEligible!==false||assess.authorityGranted!==false||
    H(JSON.stringify(assess.reportDigests))!==e.qualificationEvidenceDigest)throw fail();
 const current=()=>{try{return fresh(e,time(),30000)&&fresh(b,time(),30000);}catch{return false;}};
 const out=Object.freeze({status:'do_only_capability_preflight',authorityProfile:e.authorityProfile,
  universalSingleSurvivorVerified:false,productionEligible:false,authorityGranted:false,applicationAck:false});
 brands.set(out,{composition,current});return out;
}
// Exact no-argument production loader. Until a reviewed independent
// qualified authority verifier, credential/custody factory and real trust
// root exist, no environment or on-disk file may enroll this process.
const PRODUCTION_TRUST=null;
async function loadProductionIndependentEnrollment(){
 if(arguments.length||PRODUCTION_TRUST===null)throw fail();
 return inspectEnrollmentFile(PRODUCTION_TRUST);
}
// Fixed private staging only, no socket/auth publication, generic operation,
// write, lease transfer, or readiness flag. Even DO-qualified enrollment is
// NOT universal capability. Host's real monotonic lease/fresh signed floor
// and separate host bootstrap signatures are independently mandatory. The
// host brand binds actual HTTPS clients and initial profile, not callbacks
// as evidence or actual hosted transport qualification.
function createEnrolledBootstrapView(enrollment,host){
 const e=brands.get(enrollment),identity=custodianHostIdentity(host);
 if(!e||!identity||!e.current()||!same(e.composition,identity)||!hex(identity.hostBootstrapVerifierDigest))throw fail();
 const done=new Set();let closed=false,busy=false;
 async function stage(method,count){
  if(arguments.length!==2||closed||busy||done.has(method)||!e.current())throw fail();
  busy=true;done.add(method);
  try{
   await host.start();const g=host.currentGeneration();
   if(!g||!e.current()||host.status().authorityVerified!==true)throw fail();
   const v=await host[method]();
   if(!e.current()||host.currentGeneration()!==g||host.status().authorityVerified!==true||!Number.isSafeInteger(v?.[count])||v[count]<0)throw fail();
   return Object.freeze({status:'private_bootstrap_staged',[count]:v[count],authorityVerified:true,authorizationReady:false,servicesReady:false,
    universalSingleSurvivorVerified:false,productionEligible:false,applicationAck:false});
  }finally{busy=false;}
 }
 function stageDevices(){if(arguments.length)throw fail();return stage('readHostDeviceBootstrap','deviceCount');}
 function stageCalendar(){if(arguments.length)throw fail();return stage('readHostCalendarBootstrap','calendarCount');}
 function stagePush(){if(arguments.length)throw fail();return stage('readHostPushBootstrap','subscriptionCount');}
 return Object.freeze({stageDevices,stageCalendar,stagePush,close:()=>{closed=true;host.close();},productionEligible:false});
}
module.exports={inspectEnrollmentFile,loadProductionIndependentEnrollment,createEnrolledBootstrapView};
