// DISPOSABLE SYNTHETIC WORKER ONLY. One precreated D1 app binding and one
// separate SQLite DO. No live imports/routes, provider SQL credential or
// public caller operation arguments. Requires separately reviewed exact plan.
import {createHash,timingSafeEqual,randomBytes} from 'node:crypto';
import nativeEntry,{NativeIndependentAuthority,NATIVE_AUTHORITY_DO_DDL,createNativeDoAuthorityClient} from './native-independent-authority-do.mjs';
import {NATIVE_APPLICATION_LOG_DDL,applicationConfig} from './native-independent-application-log-do.mjs';
import {qualificationBindings} from './native-do-isolated-qualification-worker.mjs';
import {validateJournalRecord,checkJournalCas} from '../cloud-witness-journal.mjs';
import protocol from '../cloud-native-write-log-protocol.js';
import logApi from '../cloud-native-do-write-log.js';
import {validateSingleD1Plan,createSingleD1QualificationCore,singleD1Coverage} from '../cloud-single-d1-qualification-core.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const err=()=>new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
const denied=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
const json=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const prefix='/qualification/single-d1/v1',nativeAuthority='/v1/native-independent-authority',nativeApp='/v1/native-independent-application-log';
const fields=['SINGLE_D1_PLAN_RAW','SINGLE_D1_PLAN_DIGEST','SINGLE_D1_TOKEN','SINGLE_D1_SLOT_CONFIG','D1_SINGLE_APP','NATIVE_AUTHORITY_DO','NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER',...qualificationBindings.nativeVars,...qualificationBindings.nativeSecrets];
export const singleD1QualificationBindings=Object.freeze(fields);
export const singleD1AuthorityBindings=Object.freeze(fields.filter(k=>!['D1_SINGLE_APP','SINGLE_D1_SLOT_CONFIG'].includes(k)));
async function bounded(req,max=262144){
 const reader=req.body?.getReader();if(!reader)throw Error();const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if((size+=value.byteLength)>max){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
function nativePin(e){return {namespace:e.NATIVE_AUTHORITY_NAMESPACE,generation:e.NATIVE_AUTHORITY_GENERATION,deploymentDigest:e.NATIVE_AUTHORITY_DEPLOYMENT_DIGEST,objectId:e.NATIVE_AUTHORITY_OBJECT_ID,genesisDigest:e.NATIVE_AUTHORITY_GENESIS_DIGEST,endpointDigest:e.NATIVE_AUTHORITY_ENDPOINT_DIGEST,verifierDigest:e.NATIVE_AUTHORITY_VERIFIER_DIGEST,floorVerifierDigest:e.NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST,budgetDigest:e.NATIVE_AUTHORITY_BUDGET_DIGEST};}
async function config(env,req,authorityOnly=false){
 if(!exact(env,authorityOnly?singleD1AuthorityBindings:fields)||req.method!=='POST'||!hex(env.SINGLE_D1_TOKEN))return null;
 const token=req.headers.get('x-qualification-token');
 if(!hex(token)||!timingSafeEqual(Buffer.from(token,'hex'),Buffer.from(env.SINGLE_D1_TOKEN,'hex')))return null;
 const p=await validateSingleD1Plan(env.SINGLE_D1_PLAN_RAW,env.SINGLE_D1_PLAN_DIGEST),url=new URL(req.url),pin=nativePin(env);
 if(url.origin!==p.origin||url.search||url.hash||pin.objectId!==p.doObjectId||pin.generation!==p.generation||pin.endpointDigest!==sha(p.origin+nativeAuthority)||
  pin.namespace!==JSON.parse(p.authorityRaw).namespace||
  !/^[1-9][0-9]?$/.test(env.NATIVE_AUTHORITY_DAILY_REQUESTS)||Number(env.NATIVE_AUTHORITY_DAILY_REQUESTS)>64||
  Number(env.NATIVE_AUTHORITY_DAILY_READ_ROWS)!==Number(env.NATIVE_AUTHORITY_DAILY_REQUESTS)*4096||
  Number(env.NATIVE_AUTHORITY_DAILY_WRITE_ROWS)!==Number(env.NATIVE_AUTHORITY_DAILY_REQUESTS)*64||
  sha(JSON.stringify(pin))!==p.authorityPinDigest||
  sha(env.NATIVE_APP_LOG_PIN_RAW)!==p.appPinDigest||!authorityOnly&&sha(env.SINGLE_D1_SLOT_CONFIG)!==p.slotConfigDigest||env.NATIVE_AUTHORITY_ENABLED!=='true'||env.NATIVE_APP_LOG_ENABLED!=='true')return null;
 return {p,pin,path:url.pathname};
}
const rawMarker=(d,label)=>JSON.stringify(['single-d1-lifecycle-v1',d,label]);
const mark=(p)=>sha(JSON.stringify(['single-d1-dispatch-v1',p.qualificationId,p.operationId]));
export class SingleD1QualificationAuthority extends NativeIndependentAuthority{
 constructor(ctx,env){super(ctx,env);this.boot=randomBytes(16).toString('hex');this.tail=Promise.resolve();}
 fetch(req){const next=this.tail.then(()=>this.runQualification(req));this.tail=next.catch(()=>{});return next;}
 async runQualification(req){
  const path=new URL(req.url).pathname;
  if(!exact(this.env,singleD1AuthorityBindings))return denied();
  const lifecycle=label=>sha(rawMarker(this.env.SINGLE_D1_PLAN_DIGEST,label));
  const hasMarker=label=>this.sql.exec("SELECT name FROM sqlite_schema WHERE name='authority_nonce'").toArray().length===1&&this.sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',lifecycle(label)).toArray().length===1;
  if(hasMarker('close'))return denied();
  if(path===nativeAuthority||path===nativeApp)return super.fetch(req);
  try{
   const c=await config(this.env,req,true);if(!c||this.ctx.id.toString()!==c.pin.objectId)return denied();
   const {p,pin}=c;
   if(path===prefix+'/seed-do'){
    const raw=await bounded(req);if(sha(raw)!==p.doSeedDigest)return denied();const v=JSON.parse(raw);
    if(JSON.stringify(v)!==raw||!exact(v,['journal','baseline'])||!Array.isArray(v.journal)||v.journal.length!==5)return denied();
    const app=applicationConfig(this.env,pin,sha(JSON.stringify(pin))),baseline=protocol.nativeWriteLogDoHead(app.pin.namespace,p.generation,v.baseline);
    if(app.pin.ownerResources['Cloudflare D1']!==sha(p.databaseId)||JSON.parse(baseline.raw).checkpointDigest!==JSON.parse(p.authorityRaw).transfer.checkpoint.digest)return denied();
    for(let i=0;i<5;i++){
     const r=v.journal[i];
     if(!exact(r,['sequence','raw','digest','priorDigest','proofRaw'])||r.sequence!==String(i+1)||sha(r.raw)!==r.digest||
      r.priorDigest!==(i?v.journal[i-1].digest:'')||typeof r.proofRaw!=='string'||validateJournalRecord(r.raw,pin.namespace).sequence!==r.sequence)return denied();
     if(i)checkJournalCas(v.journal[i-1].raw,r.raw,pin.namespace);
    }
    const last=validateJournalRecord(v.journal[4].raw,pin.namespace);
    if(v.journal[0].digest!==pin.genesisDigest||v.journal[0].proofRaw!==''||last.phase!=='committed'||last.committed.raw!==p.authorityRaw)return denied();
    return this.ctx.storage.transactionSync(()=>{
     if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").toArray().length)return denied();
     for(const ddl of [...NATIVE_AUTHORITY_DO_DDL,...NATIVE_APPLICATION_LOG_DDL])this.sql.exec(ddl);
     this.sql.exec('INSERT INTO authority_marker VALUES(1,?,0,?,0,0,0)',JSON.stringify(pin),new Date().toISOString().slice(0,10));
     for(const r of v.journal)this.sql.exec('INSERT INTO authority_history VALUES(CAST(? AS INTEGER),?,?,?,?)',r.sequence,r.raw,r.digest,r.priorDigest,r.proofRaw);
     this.sql.exec('INSERT INTO application_marker VALUES(1,?,CAST(? AS INTEGER),?)',app.pinRaw,baseline.index,baseline.headDigest);
     this.sql.exec('INSERT INTO application_history VALUES(CAST(? AS INTEGER),?,?,?,?,?,?,?,?,?,?,?)',baseline.index,baseline.authorityDigest,baseline.headDigest,baseline.raw,'','baseline','','','','','','');
     return json({status:'synthetic_do_seed_written',productionEligible:false});
    });
   }
   if(path===prefix+'/observe-do'){
    const ar=this.sql.exec('SELECT CAST(sequence AS TEXT) AS sequence,record_digest AS digest FROM authority_history ORDER BY authority_history.sequence DESC LIMIT 1').toArray(),jr=this.sql.exec('SELECT CAST(idx AS TEXT) AS idx,head_digest AS digest,phase FROM application_history ORDER BY application_history.idx DESC LIMIT 1').toArray();
    if(ar.length!==1||jr.length!==1)return denied();
    return json({objectId:this.ctx.id.toString(),boot:this.boot,authority:ar[0],application:jr[0],resetMarkerPresent:hasMarker('reset')});
   }
   if(path===prefix+'/reset-do'||path===prefix+'/close-do'){
    const raw=await bounded(req,512),v=JSON.parse(raw),label=path.endsWith('/reset-do')?'reset':'close',nonce=lifecycle(label);
    if(JSON.stringify(v)!==raw||!exact(v,['authorityHeadDigest','appHeadDigest'])||![v.authorityHeadDigest,v.appHeadDigest].every(hex))return denied();
    const matches=()=>{
     const a=this.sql.exec('SELECT record_digest AS digest FROM authority_history ORDER BY sequence DESC LIMIT 1').toArray(),j=this.sql.exec('SELECT head_digest AS digest,phase FROM application_history ORDER BY idx DESC LIMIT 1').toArray();
     return a.length===1&&a[0].digest===v.authorityHeadDigest&&j.length===1&&j[0].digest===v.appHeadDigest&&j[0].phase==='result';
    };
    const admitted=this.ctx.storage.transactionSync(()=>{if(!matches()||hasMarker(label))return false;
     this.sql.exec('INSERT INTO authority_nonce VALUES(?,?)',nonce,p.expiresAt+60000);return true;});
    if(!admitted)return denied();await this.ctx.storage.sync();
    if(label==='reset'){if(!await config(this.env,req,true)||!matches()||!hasMarker(label)||hasMarker('close'))return err();this.ctx.abort('Isolated single D1 DO restart qualification',{retryAlarm:false});}
    return json({closed:label==='close'});
   }
   if(path===prefix+'/claim-phase'){
    const raw=await bounded(req,128),v=JSON.parse(raw);
    if(!exact(v,['phase'])||!['seed-app','materialize','readback'].includes(v.phase))return denied();
    const max=v.phase==='readback'?2:1;
    return this.ctx.storage.transactionSync(()=>{
     for(let i=0;i<max;i++){
      const key=sha(JSON.stringify(['single-d1-phase-v1',p.qualificationId,v.phase,i]));
      if(this.sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',key).toArray().length)continue;
      this.sql.exec('INSERT INTO authority_nonce VALUES(?,?)',key,p.expiresAt+60000);return json({consumed:true});
     }
     return denied();
    });
   }
   if(path===prefix+'/claim-dispatch'){
    const raw=await bounded(req,1024),a=JSON.parse(raw);
    if(!exact(a,['intentHeadDigest','operationHandle','authorityDigest'])||![a.intentHeadDigest,a.operationHandle,a.authorityDigest].every(hex)||a.authorityDigest!==p.authorityDigest)return denied();
    // Existing native nonce storage carries one qualification-only marker.
    // It cannot be pruned during the immutable plan window. Actual latest
    // accepted app head and unchanged authority are checked in same native
    // DO transaction. Outer worker already verified signed native log.
    return this.ctx.storage.transactionSync(()=>{
     const ar=this.sql.exec('SELECT record_raw FROM authority_history ORDER BY sequence DESC LIMIT 1').toArray(),jr=this.sql.exec('SELECT head_digest,operation_handle,phase FROM application_history ORDER BY idx DESC LIMIT 1').toArray();
     if(ar.length!==1||validateJournalRecord(ar[0].record_raw,pin.namespace).committed.raw!==p.authorityRaw||
      validateJournalRecord(ar[0].record_raw,pin.namespace).phase!=='committed'||jr.length!==1||jr[0].head_digest!==a.intentHeadDigest||jr[0].operation_handle!==a.operationHandle||jr[0].phase!=='intent'||
      this.sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',mark(p)).toArray().length)return denied();
     this.sql.exec('INSERT INTO authority_nonce VALUES(?,?)',mark(p),p.expiresAt+60000);
     return json({consumed:true});
    });
   }
   return denied();
  }catch{return err();}
 }
}
function coreConfig(env,c,proofs){
 const {p,pin}=c,staticSlot=JSON.parse(env.SINGLE_D1_SLOT_CONFIG);
 if(!exact(staticSlot,['binding','retainedHead','key','grantProof'])||staticSlot.binding?.operationId!==p.operationId||
  !exact(proofs,['authorityFloor','authorityFloorProof','latestHead','latestPinProof']))throw Error();
 const appPin=JSON.parse(env.NATIVE_APP_LOG_PIN_RAW);
 const slot=protocol.createNativeWriteLogSlot({...staticSlot,namedBatch:p.namedBatch,verificationKey:env.NATIVE_APP_LOG_VERIFICATION_KEY,verificationKeyDigest:appPin.grantVerifierDigest});
 // Internal dispatch to actual bound DO via existing native authenticated
 // Worker entry. No external fetch or arbitrary URL; app-log WRITE forbidden.
 const local=async(url,options)=>{
  const u=new URL(url);if(u.origin!==p.origin||![nativeAuthority,nativeApp].includes(u.pathname))throw Error();
  const req=new Request(url,options);
  if(u.pathname===nativeAuthority&&req.headers.get('x-authority-role')!=='read'||u.pathname===nativeApp&&req.headers.get('x-app-log-role')!=='read')throw Error();
  return nativeEntry.fetch(req,env);
 };
 let requests=0;const reserve=async()=>++requests<=24;
 const authorityClient=createNativeDoAuthorityClient({endpointUrl:p.origin+nativeAuthority,pin,role:'read',key:env.NATIVE_AUTHORITY_READ_KEY,floor:proofs.authorityFloor,reserve,
  verificationKey:env.NATIVE_AUTHORITY_VERIFICATION_KEY,floorVerificationKey:env.NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY,readExternalFloorProof:async()=>proofs.authorityFloorProof,fetchImpl:local});
 const log=logApi.createNativeDoWriteLog({slot,endpointUrl:p.origin+nativeApp,authorityPin:pin,appPin,readKey:env.NATIVE_APP_LOG_READ_KEY,appendKey:env.NATIVE_APP_LOG_APPEND_KEY,
  authorityFloor:proofs.authorityFloor,retainedLatestHead:proofs.latestHead,readExternalAuthorityFloorProof:async()=>proofs.authorityFloorProof,readLatestPinProof:async()=>({head:proofs.latestHead,proof:proofs.latestPinProof}),
  readAppendProof:async()=>{throw Error();},verificationKey:env.NATIVE_APP_LOG_VERIFICATION_KEY,floorVerificationKey:env.NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY,reserve,fetchImpl:local});
 const claimDispatch=async a=>{
  const id=env.NATIVE_AUTHORITY_DO.idFromString(pin.objectId),response=await env.NATIVE_AUTHORITY_DO.get(id).fetch(new Request(p.origin+prefix+'/claim-dispatch',{method:'POST',headers:{'x-qualification-token':env.SINGLE_D1_TOKEN},body:JSON.stringify(a)}));
  return response.ok&&(await response.json()).consumed===true;
 };
 return {planRaw:env.SINGLE_D1_PLAN_RAW,planDigest:env.SINGLE_D1_PLAN_DIGEST,appBinding:env.D1_SINGLE_APP,authorityClient,log,claimDispatch};
}
export default {async fetch(req,env){
 try{
  const c=await config(env,req);if(!c)return denied();
  const {p,pin,path}=c;
  if(path===nativeAuthority||path===nativeApp)return nativeEntry.fetch(req,env);
  const gate=await env.NATIVE_AUTHORITY_RATE_LIMITER.limit({key:'single-d1-qualification:'+p.qualificationId});if(gate?.success!==true)return denied();
  if([prefix+'/seed-do',prefix+'/observe-do',prefix+'/reset-do',prefix+'/close-do'].includes(path))return env.NATIVE_AUTHORITY_DO.get(env.NATIVE_AUTHORITY_DO.idFromString(pin.objectId)).fetch(req);
  if(![prefix+'/seed-app',prefix+'/materialize',prefix+'/readback'].includes(path))return denied();
  const raw=await bounded(req,262144),proofs=JSON.parse(raw);if(JSON.stringify(proofs)!==raw)return denied();
  const phase=path.slice(prefix.length+1),phaseClaim=await env.NATIVE_AUTHORITY_DO.get(env.NATIVE_AUTHORITY_DO.idFromString(pin.objectId)).fetch(new Request(p.origin+prefix+'/claim-phase',{method:'POST',headers:{'x-qualification-token':env.SINGLE_D1_TOKEN},body:JSON.stringify({phase})}));
  if(!phaseClaim.ok||(await phaseClaim.json()).consumed!==true)return denied();
  const core=await createSingleD1QualificationCore(coreConfig(env,c,proofs));
  const result=path.endsWith('/seed-app')?await core.seed():path.endsWith('/materialize')?await core.apply():await core.readback();
  return json({...result,coverage:singleD1Coverage()});
 }catch{return err();}
}};
