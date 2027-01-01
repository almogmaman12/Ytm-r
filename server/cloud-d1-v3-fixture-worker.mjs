// Isolated D1 v3 Worker data-plane fixture. Node-compatible bundling is
// required for the existing native adapter. Never deploy this to a live DB.
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import portable from './cloud-portable.js';
import atomic from './cloud-atomic.js';
import named from './cloud-named-dispatch.js';
import {validateAuthorityRecord,createReadOnlyWitness,isolatedJournalTransportContract} from './cloud-witness-journal.mjs';
const {schemas,schemaVersion}=portable;
const PATH='/v1/native-v3-fixture',JOURNAL_PATH='/v1/native-v3-journal-fixture',DOMAIN='ytmr-d1-native-v3-fixture-v1',TARGET='Cloudflare D1';
const MAX_BODY=32768,MAX_RESPONSE=262144,MAX_NATIVE_BATCHES=32,MAX_BATCH_ROWS=2048,MAX_BATCH_BYTES=1048576;
const MAX_REQUESTS=64,MAX_MINUTE=8,MAX_WINDOW=30*60000,MAX_SKEW=90000,MAX_REQUEST_MS=10000;
export const maxFixtureJournalReads=24;
const HEX=/^[a-f0-9]{64}$/,AUD=/^[a-z0-9-]{8,64}$/;
const hex=x=>typeof x==='string'&&HEX.test(x),int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const utf8=new TextEncoder(),toHex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const unhex=x=>Uint8Array.from(x.match(/../g),v=>parseInt(v,16));
const op=(sql,params=[])=>({sql,params});
const SIZE=x=>utf8.encode(JSON.stringify(x)).byteLength;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
const invalid=()=>Error('Isolated fixture outcome unconfirmed');
const names=Object.keys(schemas).length;
const cp=x=>exact(x,['revision','digest','schema','tables'])&&int(x.revision)&&hex(x.digest)&&x.schema===schemaVersion&&x.tables===names;
const claim=(x,namespace)=>exact(x,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpoint'])&&x.namespace===namespace&&
  hex(x.migrationId)&&int(x.epoch)&&hex(x.transferId)&&x.target===TARGET&&int(x.priorEpoch)&&BigInt(x.epoch)===BigInt(x.priorEpoch)+1n&&cp(x.checkpoint);
// Pinned reviewed registry names: no newly added generic or unknown operation
// automatically becomes reachable from the HTTP transport.
const permitted=new Set(('appendActivity clearListening confirmShareAccess createShare deleteCalendar deleteCompanionBackup exportListening failShareSync flushOps flushSystem getCompanionBackup getListeningSettings getOpsPreferences heartbeatShare importDevices insertDevice listDevices listListeningSettings listShares listeningStats loadCalendar loadLayout loadNotificationKey loadPreferences loadSubscriptions lookupDevice measureTableStorage pruneActivity pruneListening pruneOps pruneSystem putCompanionBackup readActivity readConnections readEvents readHostCalendarSnapshots readHostPushSubscriptions readLatency readLayoutLease readOpsBreakdown readRelaySession readRelaySessions readShare readShareByHash readShareForSync readShareSnapshot readUsageTotals reconfigureShare recordNotifications recordShareAccess renameDevice revokeDevice revokeShare rotateShare saveCalendar saveLayout saveLayoutIfCurrent savePreferences saveShareSnapshotIfCurrent setDeviceAccess setDeviceProfile setListeningSettings setOpsPreferences startRelay subscribe unsubscribe upsertListening').split(' '));
const actual=new Set(named.methods);
function argsSafe(args){
  let nodes=0;
  const valid=(x,depth)=>{
    if(++nodes>4096||depth>16)return false;
    if(x===null||typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&x.length<=32768)return true;
    if(Array.isArray(x))return x.length<=256&&x.every(v=>valid(v,depth+1));
    return !!x&&typeof x==='object'&&Object.keys(x).length<=128&&Object.keys(x).every(k=>!['__proto__','prototype','constructor'].includes(k)&&valid(x[k],depth+1));
  };
  return Array.isArray(args)&&args.length<=32&&valid(args,0);
}
function command(x,namespace){
  if(x?.version!==1)return false;
  if(x.op==='inspect')return exact(x,['version','op']);
  if(x.op==='verifySeal')return exact(x,['version','op','epoch','checkpoint'])&&int(x.epoch)&&x.epoch!=='0'&&cp(x.checkpoint);
  if(['activate','freeze','verifyActiveSchema'].includes(x.op))return exact(x,['version','op','claim'])&&claim(x.claim,namespace);
  return x.op==='invoke'&&exact(x,['version','op','claim','name','args'])&&claim(x.claim,namespace)&&permitted.has(x.name)&&actual.has(x.name)&&argsSafe(x.args);
}
const CONTROL_MARKER="CREATE TABLE v3_fixture_control_identity (id INTEGER PRIMARY KEY CHECK(id=1),purpose TEXT NOT NULL,namespace TEXT NOT NULL,generation TEXT NOT NULL)";
const NONCE_SQL="CREATE TABLE v3_fixture_requests (nonce TEXT PRIMARY KEY,accepted INTEGER NOT NULL)";
const AUTH_MARKER="CREATE TABLE v3_fixture_authority_identity (id INTEGER PRIMARY KEY CHECK(id=1),purpose TEXT NOT NULL,namespace TEXT NOT NULL,generation TEXT NOT NULL)";
const AUTH_RECORD="CREATE TABLE v3_fixture_authority_record (id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL)";
export const d1V3ControlFixtureDDL=Object.freeze([CONTROL_MARKER,NONCE_SQL]);
export const d1V3AuthorityFixtureDDL=Object.freeze([AUTH_MARKER,AUTH_RECORD]);
const literal=x=>"'"+String(x).replace(/'/g,"''")+"'";
const and=parts=>parts.length===1?parts[0]:'('+and(parts.slice(0,Math.ceil(parts.length/2)))+' AND '+and(parts.slice(Math.ceil(parts.length/2)))+')';
const metadata="NOT(type='table' AND name=tbl_name AND (name='_cf_KV' OR (name='_cf_METADATA' AND sql="+literal('CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )')+")))";
function schemaRows(ddl){
  return ddl.map(sql=>{
    const m=/^CREATE (TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)? (?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);if(!m)throw invalid();
    const type=m[1].toLowerCase(),name=m[2]||m[3];
    const on=type==='table'?name:/(?:\sON\s)(?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
    if(!on)throw invalid();const table=type==='table'?on:on[1]||on[2];
    return {type,name,table,sql:sql.replace(' IF NOT EXISTS','')};
  });
}
function schemaGuard(ddl){
  // The balanced exact conjunction avoids D1 expression-depth limits.
  const rows=schemaRows(ddl);
  return and([`(SELECT COUNT(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND ${metadata})=${rows.length}`,
    ...rows.map(r=>`EXISTS(SELECT 1 FROM sqlite_schema WHERE type=${literal(r.type)} AND name=${literal(r.name)} AND tbl_name=${literal(r.table)} AND sql=${literal(r.sql)})`)]);
}
// Exact equivalent for the fixed grouped protocol: one scan of sqlite_schema.
// DISTINCT expected ordinal + exact total proves every expected row appears
// once. Missing, duplicate and unexpected rows all fail, even if an engine
// ever exposed duplicate schema rows. Existing provider metadata exception
// is unchanged. No digest/approximate schema comparison.
function singleScanSchemaGuard(ddl){
  const rows=schemaRows(ddl);
  if(rows.length<1||new Set(rows.map(r=>JSON.stringify([r.type,r.name,r.table,r.sql]))).size!==rows.length||rows.some(r=>r.name.startsWith('sqlite_')||r.name==='_cf_KV'||r.name==='_cf_METADATA'))throw invalid();
  const cases=rows.map((r,i)=>'WHEN type='+literal(r.type)+' AND name='+literal(r.name)+' AND tbl_name='+literal(r.table)+' AND sql='+literal(r.sql)+' THEN '+(i+1)).join(' ');
  return '(SELECT COUNT(*)='+rows.length+' AND COUNT(DISTINCT CASE '+cases+' ELSE NULL END)='+rows.length+' FROM sqlite_schema WHERE name NOT GLOB '+literal('sqlite_*')+' AND '+metadata+')';
}
const appShape=schemaGuard(sqliteV3FixtureSchema('d1',{generationBound:true}).filter(x=>x.sql.startsWith('CREATE ')).map(x=>x.sql));
const controlShape=schemaGuard(d1V3ControlFixtureDDL),authorityShape=schemaGuard(d1V3AuthorityFixtureDDL);
const fixtureMarker=(table,purpose)=>`EXISTS(SELECT 1 FROM ${table} WHERE id=1 AND purpose=${literal(purpose)} AND namespace=?1 AND generation=?2)`;
const controlIdentity=fixtureMarker('v3_fixture_control_identity','ytmr-d1-v3-control-fixture'),authorityIdentity=fixtureMarker('v3_fixture_authority_identity','ytmr-d1-v3-authority-fixture');
const appIdentity="EXISTS(SELECT 1 FROM ytmr_v3_fixture_identity WHERE id=1 AND namespace=?1 AND provider='Cloudflare D1') AND EXISTS(SELECT 1 FROM ytmr_v3_fixture_generation WHERE id=1 AND namespace=?1 AND generation=?2)";
function assertion(shape,identity,params){return op(`SELECT CASE WHEN (${shape}) AND ${identity} THEN 1 ELSE json_extract('isolated scope unconfirmed','$') END AS valid`,params);}
function config(env,at){
  const namespace=env?.D1_V3_NAMESPACE,generation=env?.D1_V3_GENERATION,key=env?.D1_V3_HMAC_KEY,audience=env?.D1_V3_AUDIENCE;
  const start=Number(env?.D1_V3_START_MS),end=Number(env?.D1_V3_END_MS);
  if(env?.D1_V3_ENABLED!=='1'||!hex(namespace)||!hex(generation)||namespace===generation||!hex(key)||key===namespace||key===generation||!AUD.test(audience||'')||
    !/^\d{13}$/.test(env?.D1_V3_START_MS||'')||!/^\d{13}$/.test(env?.D1_V3_END_MS||'')||!positive(at)||start>at||end<=at||end-start>MAX_WINDOW)return null;
  const bindings=[env.D1_V3_APP_DB,env.D1_V3_CONTROL_DB,env.D1_V3_AUTHORITY_DB];
  if(bindings.some(b=>typeof b?.withSession!=='function')||new Set(bindings).size!==3)return null;
  return {namespace,generation,key,audience,start,end,app:bindings[0],control:bindings[1],authority:bindings[2]};
}
export const d1V3RequestCanonical=(audience,namespace,generation,stamp,nonce,digest,path=PATH)=>[DOMAIN,audience,namespace,generation,'POST',path,stamp,nonce,digest].join('\n');
export const d1V3ResponseCanonical=(audience,namespace,generation,nonce,digest,path=PATH)=>[DOMAIN,audience,namespace,generation,'response',path,nonce,digest].join('\n');
async function boundedRequest(req){
  const length=req.headers.get('content-length');
  if(length!==null&&(!/^\d{1,6}$/.test(length)||Number(length)>MAX_BODY)||!req.body)throw invalid();
  const reader=req.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw invalid();}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let i=0;for(const b of chunks){bytes.set(b,i);i+=b.byteLength;}return bytes;
}
async function authenticate(request,c,at,path){
  const stamp=request.headers.get('x-ytmr-timestamp'),nonce=request.headers.get('x-ytmr-nonce'),signature=request.headers.get('x-ytmr-signature');
  if(!/^\d{13}$/.test(stamp||'')||Math.abs(at-Number(stamp))>MAX_SKEW||Number(stamp)<c.start||Number(stamp)>=c.end||!hex(nonce)||!hex(signature))return null;
  const bytes=await boundedRequest(request),digest=toHex(await crypto.subtle.digest('SHA-256',bytes));
  const key=await crypto.subtle.importKey('raw',unhex(c.key),{name:'HMAC',hash:'SHA-256'},false,['verify','sign']);
  if(!await crypto.subtle.verify('HMAC',key,unhex(signature),utf8.encode(d1V3RequestCanonical(c.audience,c.namespace,c.generation,stamp,nonce,digest,path))))return null;
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes),body=JSON.parse(raw);
  if(JSON.stringify(body)!==raw)return null; // duplicate fields/noncanonical input
  return {body,nonce,key,stamp:Number(stamp)};
}
function requestBatches(c,clock,requestStarted,monoStarted,{isolatedControlShape=controlShape,isolatedAppShape=appShape,isolatedAuthorityShape=authorityShape,isolatedNativeTransport=null}={}){
  let count=0;
  function time(){const at=clock(),elapsed=performance.now()-monoStarted;if(!positive(at)||at<c.start||at>=c.end||at<requestStarted||at-requestStarted>=MAX_REQUEST_MS||!Number.isFinite(elapsed)||elapsed<0||elapsed>=MAX_REQUEST_MS)throw invalid();return at;}
  function remaining(){const at=time();return Math.floor(Math.min(MAX_REQUEST_MS-(at-requestStarted),MAX_REQUEST_MS-(performance.now()-monoStarted),c.end-at));}
  const run=(binding,shape,identity,params,role)=>async batch=>{
    time();if(++count>MAX_NATIVE_BATCHES||!Array.isArray(batch)||batch.length<1||batch.length>99)throw invalid();
    // Native D1 batch proves scope and exact schema inside each operation,
    // not merely during a separate preflight. No caller controls this SQL.
    const transport=isolatedNativeTransport?isolatedNativeTransport(binding,role):atomic.d1(binding);
    const rows=await transport([assertion(shape,identity,params),...batch]);
    time();if(rows[0]?.length!==1||Number(rows[0][0].valid)!==1||rows.slice(1).reduce((n,x)=>n+x.length,0)>MAX_BATCH_ROWS||SIZE(rows)>MAX_BATCH_BYTES)throw invalid();
    return rows.slice(1);
  };
  return {app:run(c.app,isolatedAppShape,appIdentity,[c.namespace,c.generation],'app'),control:run(c.control,isolatedControlShape,controlIdentity,[c.namespace,c.generation],'control'),
    authority:run(c.authority,isolatedAuthorityShape,authorityIdentity,[c.namespace,c.generation],'authority'),time,remaining};
}
async function admit(run,nonce,at){
  // No cleanup or nonce reuse during the bounded fixture window. This
  // separate control DB never contains application data or authority.
  const [rows]=await run([op(`INSERT OR IGNORE INTO v3_fixture_requests(nonce,accepted) SELECT ?,?
    WHERE (SELECT count(*) FROM v3_fixture_requests)<${MAX_REQUESTS}
    AND (SELECT count(*) FROM v3_fixture_requests WHERE accepted>=?)<${MAX_MINUTE} RETURNING nonce`,[nonce,at,at-60000])]);
  return rows.length===1&&rows[0].nonce===nonce;
}
async function readAuthorityRaw(run){
  // Independently seeded synthetic authority is READ ONLY from this Worker.
  // No route creates or changes authority, and no client claim supplies it.
  const [rows]=await run([op('SELECT raw FROM v3_fixture_authority_record WHERE id=1')]);
  if(rows.length!==1||typeof rows[0].raw!=='string'||utf8.encode(rows[0].raw).length>16384)throw invalid();
  return rows[0].raw;
}
function parseAuthority(raw,namespace){
  // The same complete v3 authority/retirement tuple validator is retained.
  const s=validateAuthorityRecord(raw,namespace);
  if(s.phase==='migration_read_only')throw invalid();return s;
}
async function signedResponse(result,c,a,path,nativeMeter=undefined){
  const body=JSON.stringify({version:1,op:a.body.op,nonce:a.nonce,result:result===undefined?null:result,...(nativeMeter===undefined?{}:{nativeMeter}),productionEligible:false});
  const bytes=utf8.encode(body);if(bytes.byteLength>MAX_RESPONSE)throw invalid();
  const digest=toHex(await crypto.subtle.digest('SHA-256',bytes));
  const signature=toHex(await crypto.subtle.sign('HMAC',a.key,utf8.encode(d1V3ResponseCanonical(c.audience,c.namespace,c.generation,a.nonce,digest,path))));
  return new Response(body,{status:200,headers:{...headers,'x-ytmr-response-signature':signature}});
}
export function createD1V3FixtureWorker(clock=Date.now,{journalReader=null}={}){
  if(journalReader!==null&&typeof journalReader!=='function')throw invalid();
  const path=journalReader===null?PATH:JOURNAL_PATH;
  return {async fetch(req,env){
    let c,a,url,requestStarted,monoStarted;
    try{requestStarted=clock();monoStarted=performance.now();url=new URL(req.url);if(url.protocol!=='https:'||url.pathname!==path||url.search||req.method!=='POST'||env?.D1_V3_ENABLED!=='1'||journalReader===null&&env?.D1_V3_JOURNAL_ENABLED==='1')return reply(404,{error:'Not found'});c=config(env,requestStarted);if(!c)return reply(404,{error:'Not found'});
      if(req.headers.get('content-type')!=='application/json'||req.headers.has('content-encoding'))return reply(415,{error:'Invalid request'});
      a=await authenticate(req,c,clock(),path);if(!a)return reply(401,{error:'Unauthorized'});if(!command(a.body,c.namespace))return reply(400,{error:'Invalid operation'});}
    catch{return reply(400,{error:'Invalid request'});}
    try{
      // Body streaming and HMAC verification are asynchronous. Recheck the
      // signed time immediately before admission, not only before reading.
      const admittedAt=clock();
      if(!positive(admittedAt)||Math.abs(admittedAt-a.stamp)>MAX_SKEW||a.stamp<c.start||a.stamp>=c.end)return reply(401,{error:'Unauthorized'});
      const runs=requestBatches(c,clock,requestStarted,monoStarted);
      // Spend the nonce only in the exact isolated control fixture first.
      // Replayed requests do not touch app/authority. A misconfigured
      // app/authority can spend this synthetic nonce but never mutate data.
      const nonceAt=runs.time();if(Math.abs(nonceAt-a.stamp)>MAX_SKEW)return reply(401,{error:'Unauthorized'});
      if(!await admit(runs.control,a.nonce,nonceAt))return reply(409,{error:'Replay or rate limit',productionEligible:false});
      await runs.app([op('SELECT 1 AS ok')]);await runs.authority([op('SELECT 1 AS ok')]);
      // Factory-only journal mode, never a request-selected mode. A required
      // reader cannot fail over to the older synthetic raw authority path.
      let readRaw=()=>readAuthorityRaw(runs.authority);
      if(journalReader!==null){
        const journal=journalReader({env,namespace:c.namespace,generation:c.generation});
        if(!journal||journal.productionEligible!==false||Object.hasOwn(journal,'cas'))throw invalid();
        let reads=0;
        const boundedJournal=Object.freeze({...journal,read:async options=>{
          runs.time();if(++reads>maxFixtureJournalReads)throw invalid();
          const raw=await journal.read(options);runs.time();return raw;
        }});
        const pair=createReadOnlyWitness({namespace:c.namespace,
          authorityStore:Object.freeze({namespace:c.namespace,transport:isolatedJournalTransportContract,
            failureDomain:'isolated-local-d1-authority',read:readRaw}),journalStore:boundedJournal,maxPending:1});
        readRaw=()=>pair.read({timeoutMs:runs.remaining()});
      }
      const readAuthority=async()=>{runs.time();const raw=await readRaw();runs.time();return parseAuthority(raw,c.namespace);};
      // The distinct journal-required variant checks even read-only protocol
      // requests. It does not try to recover or finalise a pending journal.
      const initial=journalReader!==null?JSON.stringify(await readAuthority()):null;
      const adapter=sqliteV3Fixture({namespace:c.namespace,provider:TARGET,runAtomic:runs.app,readAuthority,fixtureGeneration:c.generation,
        captureLimits:{pageSize:64,maxPages:16,maxRows:1024,maxBytes:1048576,maxMs:5000}});
      const x=a.body;let result;
      switch(x.op){
        case 'inspect':result=await adapter.inspect();break;
        case 'verifySeal':result=await adapter.verifySeal(x.epoch,x.checkpoint);break;
        case 'activate':result=await adapter.activate(x.claim);break;
        case 'freeze':result=await adapter.freeze(x.claim);break;
        case 'verifyActiveSchema':result=await adapter.verifyActiveSchema(x.claim);break;
        case 'invoke':result=await adapter.invoke(x.claim,x.name,x.args);break;
        default:throw invalid();
      }
      if(journalReader!==null&&JSON.stringify(await readAuthority())!==initial)throw invalid();
      runs.time();const response=await signedResponse(result,c,a,path);runs.time();return response;
    }catch{return reply(503,{error:'Fixture outcome unconfirmed',productionEligible:false});}
  }};
}
export const d1V3FixturePath=PATH;
export const d1V3JournalFixturePath=JOURNAL_PATH;
export default createD1V3FixtureWorker();



// These primitives are shared only with the separately compiled, exact-plan
// disposable fixed group Worker. They do not introduce a new legacy route.
export const d1V3IsolatedPrimitives=Object.freeze({
  config,authenticate,requestBatches,schemaGuard,singleScanSchemaGuard,controlIdentity,appShape,appIdentity,authorityShape,authorityIdentity,
  readAuthorityRaw,parseAuthority,claim,signedResponse,reply,op,exact,hex,positive,invalid,utf8,toHex,
  limits:Object.freeze({MAX_BODY,MAX_REQUEST_MS,MAX_REQUESTS,MAX_NATIVE_BATCHES,MAX_MINUTE,MAX_WINDOW,MAX_SKEW})
});
