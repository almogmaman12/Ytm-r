// DISPOSABLE HOSTED QUALIFICATION ARTIFACT ONLY. Never a production entry.
// Exact reviewed native DO transports are imported without modification.
// No app DB, external fetch, production key, trigger, or automatic init.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import nativeEntry,{NativeIndependentAuthority,NATIVE_AUTHORITY_DO_DDL} from './native-independent-authority-do.mjs';
import {NATIVE_APPLICATION_LOG_DDL,applicationConfig} from './native-independent-application-log-do.mjs';
import {validateJournalRecord,checkJournalCas} from '../cloud-witness-journal.mjs';
import protocol from '../cloud-native-write-log-protocol.js';
import {fictionalDoAuthority} from './native-do-isolated-qualification-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const bad=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
const fail=()=>new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
const prefix='/qualification/native-do/v1',nativePaths=['/v1/native-independent-authority','/v1/native-independent-application-log'];
const admin=['/discover','/seed','/observe','/reset','/close'];
const common=['QUAL_MODE','QUAL_ID','QUAL_ORIGIN','QUAL_ISSUED_AT','QUAL_EXPIRES_AT','QUAL_TOKEN','QUAL_RATE_ROOT','NATIVE_AUTHORITY_DO','NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER'];
const nativeVars=['NATIVE_AUTHORITY_ENABLED','NATIVE_AUTHORITY_NAMESPACE','NATIVE_AUTHORITY_GENERATION','NATIVE_AUTHORITY_DEPLOYMENT_DIGEST','NATIVE_AUTHORITY_OBJECT_ID','NATIVE_AUTHORITY_GENESIS_DIGEST','NATIVE_AUTHORITY_ENDPOINT_DIGEST','NATIVE_AUTHORITY_VERIFIER_DIGEST','NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST','NATIVE_AUTHORITY_BUDGET_DIGEST','NATIVE_AUTHORITY_DAILY_REQUESTS','NATIVE_AUTHORITY_DAILY_READ_ROWS','NATIVE_AUTHORITY_DAILY_WRITE_ROWS','NATIVE_AUTHORITY_VERIFICATION_KEY','NATIVE_AUTHORITY_FLOOR_VERIFICATION_KEY','NATIVE_APP_LOG_ENABLED','NATIVE_APP_LOG_PIN_RAW','NATIVE_APP_LOG_PIN_DIGEST','NATIVE_APP_LOG_VERIFICATION_KEY'];
const nativeSecrets=['NATIVE_AUTHORITY_READ_KEY','NATIVE_AUTHORITY_CAS_KEY','NATIVE_APP_LOG_READ_KEY','NATIVE_APP_LOG_APPEND_KEY'];
export const qualificationBindings=Object.freeze({common:Object.freeze(common),nativeVars:Object.freeze(nativeVars),nativeSecrets:Object.freeze(nativeSecrets),active:Object.freeze([...common,...nativeVars,...nativeSecrets,'QUAL_SEED_DIGEST'])});
// Counter isolation is a separately reviewed, versioned contract. A numeric
// Workers rate-limit namespace can be shared across bindings, but Cloudflare
// documents separate counters per exact key within that namespace/location.
// Preserve both native provider bindings and their per-binding limit/period;
// never send a native/raw/requester-supplied key to either provider limiter.
export const qualificationRateKeyPolicy=Object.freeze({
 format:'ytmr-isolated-do-rate-counter-policy-v2',
 providerScope:'account-namespace-location-exact-key',
 keyAlgorithm:'HMAC-SHA256-independent-256-bit-root',
 precondition:'exact-native-pinned-key-before-prf',
 keyDomain:'YTM-NATIVE-DO-ISOLATED-RATE-KEY-V2',
 proofDomain:'YTM-NATIVE-DO-ISOLATED-RATE-KEY-PROOF-V2',
 keyPrefix:'ytmr-isolated-do-rate-v2:',
 nativeChannels:Object.freeze(['admin','authority','application']),
 providerBindings:Object.freeze(['NATIVE_AUTHORITY_RATE_LIMITER','NATIVE_APP_LOG_RATE_LIMITER']),
 limit:100,period:60
});
export function qualificationRateKeyPolicyDigest(){return sha(JSON.stringify(qualificationRateKeyPolicy));}
export const qualificationRateIds=id=>{
 if(!hex(id))throw Error('Isolated rate identity unconfirmed');
 return ['authority','application'].map(label=>String(1000000+parseInt(sha('ytmr-isolated-do-rate:'+id+':'+label).slice(0,7),16)));
};
function expectedRateKey(env,channel){
 if(!hex(env?.QUAL_RATE_ROOT)||!hex(env.QUAL_TOKEN)||env.QUAL_RATE_ROOT===env.QUAL_TOKEN||!hex(env.QUAL_ID)||!['discover','active'].includes(env.QUAL_MODE))throw Error('Isolated rate root unconfirmed');
 if(channel==='admin')return 'isolated-qualification:'+env.QUAL_ID;
 if(env.QUAL_MODE!=='active')throw Error('Inactive rate key');
 if(channel==='authority'){
  // The unchanged native entry always proves applicationConfig against the
  // exact authority pin digest before invoking its rate binding; the supplied
  // native rate key is the same digest. Reuse that already-derived public pin.
  if(typeof env.NATIVE_APP_LOG_PIN_RAW!=='string'||Buffer.byteLength(env.NATIVE_APP_LOG_PIN_RAW)>4096)throw Error('Isolated rate authority pin unconfirmed');
  const pin=JSON.parse(env.NATIVE_APP_LOG_PIN_RAW);if(!hex(pin?.authorityPinDigest))throw Error('Isolated rate authority pin unconfirmed');
  return 'native-authority:'+pin.authorityPinDigest;
 }
 if(channel==='application'&&hex(env.NATIVE_APP_LOG_PIN_DIGEST))return 'native-app-log:'+env.NATIVE_APP_LOG_PIN_DIGEST;
 throw Error('Isolated rate channel unconfirmed');
}
function counterKey(env,channel,input){
 const expected=expectedRateKey(env,channel);
 if(!exact(input,['key'])||input.key!==expected)throw Error('Isolated rate key rejected');
 const mac=createHmac('sha256',Buffer.from(env.QUAL_RATE_ROOT,'hex')).update(JSON.stringify([qualificationRateKeyPolicy.keyDomain,env.QUAL_ID,channel])).digest('hex');
 return qualificationRateKeyPolicy.keyPrefix+mac;
}
export function qualificationRateKeyProof(env){
 const channels=env.QUAL_MODE==='discover'?['admin']:qualificationRateKeyPolicy.nativeChannels;
 const ids=qualificationRateIds(env.QUAL_ID);if(new Set(ids).size!==2)throw Error('Duplicate isolated binding IDs');
 const commitments=Object.fromEntries(channels.map(channel=>{
  const key=counterKey(env,channel,{key:expectedRateKey(env,channel)});
  return [channel,createHmac('sha256',Buffer.from(env.QUAL_RATE_ROOT,'hex')).update(JSON.stringify([qualificationRateKeyPolicy.proofDomain,env.QUAL_ID,channel,key])).digest('hex')];
 }));
 if(new Set(Object.values(commitments)).size!==channels.length)throw Error('Isolated counter key proof collision');
 return {format:'ytmr-isolated-do-rate-key-proof-v2',policyDigest:qualificationRateKeyPolicyDigest(),namespaceIds:{authority:ids[0],application:ids[1]},commitments};
}
// Only the facade owns the provider rate binding. It checks the exact
// existing native channel key against the pinned identity before deriving
// the private, qualification/channel-specific key. No raw fallback/delta.
export function isolatedQualificationRateLimiter(env,channel){
 const binding=channel==='application'?env.NATIVE_APP_LOG_RATE_LIMITER:env.NATIVE_AUTHORITY_RATE_LIMITER;
 if(typeof binding?.limit!=='function')throw Error('Isolated rate binding absent');
 return Object.freeze({async limit(input){const key=counterKey(env,channel,input);return await binding.limit({key});}});
}
function auth(req,env,at=Date.now()){
 const url=new URL(req.url),discovery=env.QUAL_MODE==='discover',active=env.QUAL_MODE==='active';
 if(!discovery&&!active||!exact(env,active?qualificationBindings.active:common)||req.method!=='POST'||url.origin!==env.QUAL_ORIGIN||
    !/^https:\/\/ytmr-do-qualification-[a-z0-9][a-z0-9-]{0,32}\.[a-z0-9][a-z0-9-]{0,62}\.workers\.dev$/.test(env.QUAL_ORIGIN)||url.search||url.hash||
    !hex(env.QUAL_ID)||!hex(env.QUAL_TOKEN)||!hex(env.QUAL_RATE_ROOT)||env.QUAL_RATE_ROOT===env.QUAL_TOKEN||!/^\d{13}$/.test(env.QUAL_ISSUED_AT)||!/^\d{13}$/.test(env.QUAL_EXPIRES_AT)||
    Number(env.QUAL_ISSUED_AT)>at||at>=Number(env.QUAL_EXPIRES_AT)||Number(env.QUAL_EXPIRES_AT)-Number(env.QUAL_ISSUED_AT)>20*60000)return null;
 const bearer=req.headers.get('x-qualification-token');if(!hex(bearer)||!timingSafeEqual(Buffer.from(bearer,'hex'),Buffer.from(env.QUAL_TOKEN,'hex')))return null;
 const path=url.pathname.startsWith(prefix)?url.pathname.slice(prefix.length):url.pathname;
 if(discovery&&path!=='/discover'||active&&!admin.includes(path)&&!nativePaths.includes(path))return null;
 if(active&&(!hex(env.QUAL_SEED_DIGEST)||env.NATIVE_AUTHORITY_ENABLED!=='true'||env.NATIVE_APP_LOG_ENABLED!=='true'||
    !nativeSecrets.every(k=>hex(env[k]))||new Set([env.QUAL_TOKEN,env.QUAL_RATE_ROOT,...nativeSecrets.map(k=>env[k])]).size!==6||
    !hex(env.NATIVE_AUTHORITY_OBJECT_ID)||env.NATIVE_AUTHORITY_ENDPOINT_DIGEST!==sha(env.QUAL_ORIGIN+nativePaths[0])||
    !['NATIVE_AUTHORITY_DAILY_REQUESTS','NATIVE_AUTHORITY_DAILY_READ_ROWS','NATIVE_AUTHORITY_DAILY_WRITE_ROWS'].every(k=>/^[1-9]\d{0,6}$/.test(env[k]))))return null;
 if(active){const requests=Number(env.NATIVE_AUTHORITY_DAILY_REQUESTS),reads=Number(env.NATIVE_AUTHORITY_DAILY_READ_ROWS),writes=Number(env.NATIVE_AUTHORITY_DAILY_WRITE_ROWS);
   if(requests>48||reads!==requests*4096||writes!==requests*64||env.NATIVE_AUTHORITY_BUDGET_DIGEST!==sha(JSON.stringify({requests,reads,writes})))return null;}
 return {active,path};
}
async function text(req,max=16384){
 const reader=req.body?.getReader();if(!reader)throw Error('Missing body');const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('Over bound');}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
const marker=(env,label)=>sha(JSON.stringify(['isolated-do-qualification-v1',env.QUAL_ID,label]));
function exists(sql,name){return sql.exec('SELECT name FROM sqlite_schema WHERE name=? LIMIT 2',name).toArray().length===1;}
function closed(sql,env){return exists(sql,'authority_nonce')&&sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',marker(env,'close')).toArray().length===1;}
function validateSeed(x,env){
 if(!exact(x,['pin','appPin','baseline','journal'])||JSON.stringify(x.appPin)!==env.NATIVE_APP_LOG_PIN_RAW||sha(JSON.stringify(x.appPin))!==env.NATIVE_APP_LOG_PIN_DIGEST)throw Error();
 const p=x.pin,fixture=fictionalDoAuthority(env.QUAL_ID);
 const fixed={namespace:env.NATIVE_AUTHORITY_NAMESPACE,generation:env.NATIVE_AUTHORITY_GENERATION,deploymentDigest:env.NATIVE_AUTHORITY_DEPLOYMENT_DIGEST,objectId:env.NATIVE_AUTHORITY_OBJECT_ID,genesisDigest:env.NATIVE_AUTHORITY_GENESIS_DIGEST,endpointDigest:env.NATIVE_AUTHORITY_ENDPOINT_DIGEST,verifierDigest:env.NATIVE_AUTHORITY_VERIFIER_DIGEST,floorVerifierDigest:env.NATIVE_AUTHORITY_FLOOR_VERIFIER_DIGEST,budgetDigest:env.NATIVE_AUTHORITY_BUDGET_DIGEST};
 if(JSON.stringify(p)!==JSON.stringify(fixed)||p.namespace!==fixture.namespace||p.generation!==fixture.generation||p.deploymentDigest!==fixture.deploymentDigest||p.genesisDigest!==fixture.genesisDigest||
   JSON.stringify(x.appPin.ownerResources)!==JSON.stringify(fixture.ownerResources)||x.journal?.length!==5||!Array.isArray(x.journal))throw Error();
 for(let i=0;i<5;i++){
  const v=x.journal[i];if(!exact(v,['sequence','raw','digest','priorDigest','proofRaw'])||v.sequence!==String(i+1)||v.raw!==fixture.initial[i]||typeof v.raw!=='string'||sha(v.raw)!==v.digest||v.priorDigest!==(i?x.journal[i-1].digest:'')||typeof v.proofRaw!=='string')throw Error();
  const record=validateJournalRecord(v.raw,p.namespace);if(record.sequence!==v.sequence)throw Error();
  if(i)checkJournalCas(x.journal[i-1].raw,v.raw,p.namespace);
 }
 if(x.journal[0].digest!==p.genesisDigest||x.journal[0].proofRaw!==''||JSON.parse(JSON.parse(x.journal[4].raw).committed.raw).phase!=='active')throw Error();
 const config=applicationConfig(env,p,sha(JSON.stringify(p)));if(!config||config.pinRaw!==env.NATIVE_APP_LOG_PIN_RAW)throw Error();
 const b=protocol.nativeWriteLogDoHead(x.appPin.namespace,p.generation,x.baseline),expectedRaw=JSON.stringify({version:1,kind:'native-independent-app-log-baseline-v1',namespace:x.appPin.namespace,generation:p.generation,index:'8',authorityDigest:sha(JSON.stringify(fixture.retired)),checkpointDigest:fixture.cp.digest});
 if(JSON.stringify(b)!==JSON.stringify(x.baseline)||b.index!=='8'||b.raw!==expectedRaw||b.headDigest!==sha(expectedRaw))throw Error();
}
function sensitiveKeys(x){
 if(!x||typeof x!=='object')return 0;
 return Object.entries(x).reduce((n,[k,v])=>n+(['scope','operationId','readAt','acceptedAt'].includes(k)?1:0)+sensitiveKeys(v),0);
}
export class IsolatedQualificationAuthority extends NativeIndependentAuthority{
 constructor(ctx,env){super(ctx,env);this.qualificationBoot=randomBytes(16).toString('hex');this.qualificationTail=Promise.resolve();}
 fetch(req){const run=this.qualificationTail.then(()=>this.qualificationFetch(req));this.qualificationTail=run.catch(()=>{});return run;}
 async qualificationFetch(req){
  const a=auth(req,this.env);if(!a)return bad();
  if(a.path==='/discover')return a.active||this.sql.exec("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").toArray().length?bad():json({version:1,objectId:this.ctx.id.toString(),storageInitialized:false,rateKeyProof:qualificationRateKeyProof(this.env)});
  if(!a.active||this.ctx.id.toString()!==this.env.NATIVE_AUTHORITY_OBJECT_ID)return bad();
  try{
   if(closed(this.sql,this.env))return bad();
   if(nativePaths.includes(a.path))return exists(this.sql,'authority_marker')?await super.fetch(req):fail();
   if(a.path==='/seed'){
    const raw=await text(req,128*1024);if(sha(raw)!==this.env.QUAL_SEED_DIGEST)return bad();const x=JSON.parse(raw);if(JSON.stringify(x)!==raw)return bad();validateSeed(x,this.env);
    return this.ctx.storage.transactionSync(()=>{
     if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").toArray().length)return new Response(null,{status:409});
     for(const ddl of [...NATIVE_AUTHORITY_DO_DDL,...NATIVE_APPLICATION_LOG_DDL])this.sql.exec(ddl);
     this.sql.exec('INSERT INTO authority_marker VALUES(1,?,0,?,0,0,0)',JSON.stringify(x.pin),new Date().toISOString().slice(0,10));
     for(const v of x.journal)this.sql.exec('INSERT INTO authority_history VALUES(CAST(? AS INTEGER),?,?,?,?)',v.sequence,v.raw,v.digest,v.priorDigest,v.proofRaw);
     const b=x.baseline;this.sql.exec('INSERT INTO application_marker VALUES(1,?,CAST(? AS INTEGER),?)',JSON.stringify(x.appPin),b.index,b.headDigest);
     this.sql.exec('INSERT INTO application_history VALUES(CAST(? AS INTEGER),?,?,?,?,?,?,?,?,?,?,?)',b.index,b.authorityDigest,b.headDigest,b.raw,'','baseline','','','','','','');
     return new Response(null,{status:201,headers:{'Cache-Control':'no-store'}});
    });
   }
   if(!exists(this.sql,'authority_marker'))return fail();
   if(a.path==='/observe'){
    if(await text(req)!=='{}')return bad();
    const r=this.sql.exec('SELECT CAST(sequence AS TEXT) AS sequence,record_digest AS digest FROM authority_history ORDER BY authority_history.sequence DESC LIMIT 1').toArray()[0];
    const rows=this.sql.exec('SELECT CAST(idx AS TEXT) AS idx,head_digest AS digest,phase,raw,operation_handle FROM application_history ORDER BY application_history.idx LIMIT 5').toArray();
    const budget=this.sql.exec('SELECT used_requests AS requests,reserved_reads AS reads,reserved_writes AS writes FROM authority_marker WHERE id=1').toArray()[0];
    if(!r||!rows.length||rows.length>4||!budget)return fail();
    // No plaintext payload, identifier, proof, key, or scope leaves the DO.
    return json({version:1,objectId:this.ctx.id.toString(),boot:this.qualificationBoot,authority:r,appRows:rows.length,appLatest:{index:rows.at(-1).idx,digest:rows.at(-1).digest,phase:rows.at(-1).phase},
     rateKeyProof:qualificationRateKeyProof(this.env),resetMarkerPresent:this.sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',marker(this.env,'reset')).toArray().length===1,opaqueAuditDigest:sha(JSON.stringify(rows.map(x=>[x.idx,x.digest,x.phase,x.operation_handle,sha(x.raw)]))),plainSensitiveKeys:rows.reduce((n,x)=>n+sensitiveKeys(JSON.parse(x.raw)),0),budget});
   }
   if(a.path==='/reset'||a.path==='/close'){
    const raw=await text(req),x=JSON.parse(raw);if(JSON.stringify(x)!==raw||!exact(x,['authorityDigest','appHeadDigest'])||!hex(x.authorityDigest)||!hex(x.appHeadDigest))return bad();
    const label=a.path==='/reset'?'reset':'close',nonce=marker(this.env,label);
    const admitted=this.ctx.storage.transactionSync(()=>{
     const auth=this.sql.exec('SELECT record_digest AS digest FROM authority_history ORDER BY authority_history.sequence DESC LIMIT 1').toArray()[0];
     const app=this.sql.exec('SELECT head_digest AS digest FROM application_history ORDER BY application_history.idx DESC LIMIT 1').toArray()[0];
     if(auth?.digest!==x.authorityDigest||app?.digest!==x.appHeadDigest||this.sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',nonce).toArray().length)return false;
     this.sql.exec('INSERT INTO authority_nonce VALUES(?,?)',nonce,Number(this.env.QUAL_EXPIRES_AT));return true;
    });
    if(!admitted)return new Response(null,{status:409});
    await this.ctx.storage.sync();
    if(label==='reset'){
     const persisted=this.sql.exec('SELECT nonce FROM authority_nonce WHERE nonce=?',nonce).toArray();
     const currentAuth=this.sql.exec('SELECT record_digest AS digest FROM authority_history ORDER BY authority_history.sequence DESC LIMIT 1').toArray()[0];
     const currentApp=this.sql.exec('SELECT head_digest AS digest FROM application_history ORDER BY application_history.idx DESC LIMIT 1').toArray()[0];
     if(!auth(req,this.env)||persisted.length!==1||currentAuth?.digest!==x.authorityDigest||currentApp?.digest!==x.appHeadDigest||closed(this.sql,this.env))return fail();
     this.ctx.abort('Isolated synthetic DO restart qualification',{retryAlarm:false});
    }
    return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
   }
   return bad();
  }catch{return fail();}
 }
}
export default {async fetch(req,env){
 const a=auth(req,env);if(!a)return bad();
 try{
  const id=env.NATIVE_AUTHORITY_DO.idFromName('ytmr-isolated-do-'+env.QUAL_ID);
  if(a.active&&id.toString()!==env.NATIVE_AUTHORITY_OBJECT_ID)return bad();
  if(nativePaths.includes(a.path)){const nativeEnv=Object.freeze({...env,NATIVE_AUTHORITY_RATE_LIMITER:isolatedQualificationRateLimiter(env,'authority'),NATIVE_APP_LOG_RATE_LIMITER:isolatedQualificationRateLimiter(env,'application')});return await nativeEntry.fetch(req,nativeEnv);}
  // Admin traffic also has a fixed native rate limiter; no raw routing or
  // externally supplied Object ID is accepted.
  if((await isolatedQualificationRateLimiter(env,'admin').limit({key:'isolated-qualification:'+env.QUAL_ID})).success!==true)return new Response(null,{status:429});
  return await env.NATIVE_AUTHORITY_DO.get(id).fetch(req);
 }catch{return fail();}
}};
