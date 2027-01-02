'use strict';
// Actual legacy-native mark-read receipt. This is not an independent accepted
// log, writer grant, quorum proof, or distributed journal ACK.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const PREFIX='native-alert-receipt-v1:',LIMIT=512,MAX_PREF=65536,MAX_ENVELOPE=2048;
// Use one physical global UUID row for both operations. A rollback to
// the first release sees any warning ciphertext at the same reserved key
// and fails authenticated decryption rather than creating a duplicate.
// The warning AAD has a distinct purpose/version even on the shared key.
const warningName=id=>PREFIX+id;
const warningAAD=id=>PREFIX+'cloud-warning-v1:'+id;
const {validWarningIntent,validLegacyNotificationIntent:validNotificationIntent}=require('./cloud-native-preference-toggle-intent');
const attempts=new WeakSet(),adapters=new WeakSet(),notificationRecovery=new WeakSet();
const isAttempt=x=>attempts.has(x),isAdapter=x=>adapters.has(x);
const receiptName=id=>PREFIX+id;
const validIntent=x=>exact(x,['version','operationId','readAt'])&&x.version===1&&uuid(x.operationId)&&clock(x.readAt)&&x.readAt>0;
const rejected=()=>Error('Native alert receipt unconfirmed');
const stale=()=>Object.assign(Error('Native warning predecessor changed'),{code:'NATIVE_WARNING_STALE_BASE'});
const baseDigest=raw=>sha(raw===null?'absent':canonicalJson(raw));
const warningEnabled=(raw,category)=>require('./system-ops').preferenceDocument(raw).cloud.get(category)!=='false';
const notificationEnabled=(raw,category)=>{const value=require('./system-ops').preferenceDocument(raw).fields.get(category);return category==='push'?value==='true':value!=='false';};
const full=()=>Object.assign(Error('Native alert receipt capacity reached'),{code:'NATIVE_ALERT_RECEIPT_CAPACITY'});
function keyBytes(value){
 if(typeof value!=='string')return null;
 let bytes;
 if(/^[0-9a-f]{64}$/.test(value))bytes=Buffer.from(value,'hex');
 else if(/^[A-Za-z0-9+/]{43}=$/.test(value)){bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value)return null;}
 return bytes?.length===32&&!bytes.equals(Buffer.alloc(32))?bytes:null;
}
function parsePrefs(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_PREF)throw rejected();
 const {preferenceDocument}=require('./system-ops');
 // Use the exact normal-service document decoder, including nested cloud
 // shape validation, before committing anything or returning a receipt.
 const {fields}=preferenceDocument(raw);
 const readAt=fields.has('readAt')?JSON.parse(fields.get('readAt')):0;
 if(!clock(readAt))throw rejected();
 return {fields,readAt};
}
function effect(raw,readAt,now){
 const next=raw===null?{fields:new Map([['push','false'],['documents','true'],['calendar','true']]),readAt:0}:parsePrefs(raw);
 const applied=Math.max(next.readAt,Math.min(readAt,now));
 next.fields.set('readAt',JSON.stringify(applied));
 const canonical=canonicalJson('{'+[...next.fields].map(([k,v])=>JSON.stringify(k)+':'+v).join(',')+'}');
 if(Buffer.byteLength(canonical)>MAX_PREF||parsePrefs(canonical).readAt!==applied)throw rejected();
 return {canonical,applied};
}
function codec(secret,domain='ytmr-native-alert-receipt-v1'){
 const key=crypto.hkdfSync('sha256',secret,domain,'legacy-native-receipts',32);
 return {
  seal(body,name){
   const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
   cipher.setAAD(Buffer.from(name));
   const ciphertext=Buffer.concat([iv,cipher.update(JSON.stringify(body),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
   const raw=canonicalJson(JSON.stringify({version:1,ciphertext}));
   if(Buffer.byteLength(raw)>MAX_ENVELOPE)throw rejected();return raw;
  },
  open(raw,name){
   if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_ENVELOPE)throw rejected();
   const value=JSON.parse(canonicalJson(raw));
   if(!exact(value,['version','ciphertext'])||value.version!==1||typeof value.ciphertext!=='string')throw rejected();
   const bytes=Buffer.from(value.ciphertext,'base64');
   if(bytes.length<29||bytes.toString('base64')!==value.ciphertext)throw rejected();
   const cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
   cipher.setAAD(Buffer.from(name));cipher.setAuthTag(bytes.subarray(-16));
   const plain=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]));
   const body=JSON.parse(plain);
   if(JSON.stringify(body)!==plain)return null;
   return body;
  }
 };
}
function warningEffect(raw,intent,notification=false){
 const doc=require('./system-ops').preferenceDocument(raw);
 // Preserve every untouched raw field, including unknown fields and exact
 // numbers; only the explicit category changes. Match default legacy view.
 if(raw===null){doc.fields.set('push','false');doc.fields.set('documents','true');doc.fields.set('calendar','true');doc.fields.set('readAt','0');}
 if(notification)doc.fields.set(intent.category,JSON.stringify(intent.enabled));
 else doc.cloud.set(intent.category,JSON.stringify(intent.enabled));
 const object=fields=>canonicalJson('{'+[...fields].map(([k,v])=>JSON.stringify(k)+':'+v).join(',')+'}');
 if(!notification)doc.fields.set('cloud',object(doc.cloud));
 const canonical=object(doc.fields);
 if(Buffer.byteLength(canonical)>MAX_PREF||(notification?parsePrefs(canonical).fields.get(intent.category)!==JSON.stringify(intent.enabled):parsePrefs(canonical).fields.get('cloud')!==object(doc.cloud)))throw rejected();
 return {canonical};
}
const warningFields=['version','kind','scope','operationId','at','category','enabled','expectedDigest','expectedRevision','expectedEnabled','priorDigest','effectDigest','provider','epoch','baseRevision','effectRevision','createdAt'];
function validWarningBody(b,scope,intent,notification=false){
 return exact(b,warningFields)&&b.version===1&&b.kind===(notification?'legacy-native-notification-category':'legacy-native-cloud-warning')&&b.scope===scope&&b.operationId===intent.operationId&&
 b.at===intent.at&&b.category===intent.category&&b.enabled===intent.enabled&&b.expectedDigest===intent.expectedDigest&&b.expectedRevision===intent.expectedRevision&&b.expectedEnabled===intent.expectedEnabled&&b.baseRevision===b.expectedRevision&&b.at<=b.createdAt+30000&&(b.priorDigest===null||hex(b.priorDigest))&&hex(b.effectDigest)&&
 ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&
 BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n&&clock(b.createdAt)&&b.createdAt>0;
}
const receiptFields=['version','kind','scope','operationId','readAt','appliedReadAt','priorDigest','effectDigest','provider','epoch','baseRevision','effectRevision','createdAt'];
function validBody(b,scope,intent){
 return exact(b,receiptFields)&&b.version===1&&b.kind==='legacy-native-alert-mark-read'&&b.scope===scope&&b.operationId===intent.operationId&&
 b.readAt===intent.readAt&&clock(b.appliedReadAt)&&b.readAt<=b.createdAt+30000&&b.appliedReadAt>=Math.min(b.readAt,b.createdAt)&&(b.priorDigest===null||hex(b.priorDigest))&&hex(b.effectDigest)&&
 ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&
 BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n&&clock(b.createdAt)&&b.createdAt>0;
}
function validIndependentBody(body,scope,intent,admission){
 if(!exact(body,[...receiptFields,'intentHeadDigest','grantSubjectDigest','operationDigest'])||body.kind!=='legacy-native-alert-mark-read-independent-v1')return false;
 const {slot,intentHead}=admission,b=slot.binding;
 if(body.intentHeadDigest!==intentHead.headDigest||body.grantSubjectDigest!==slot.grantSubjectDigest||
    body.operationDigest!==slot.operationDigest||body.provider!==b.ownerProvider||body.epoch!==b.ownerEpoch||!slot.containsTimestamp(body.createdAt))return false;
 const original=Object.fromEntries(receiptFields.map(k=>[k,k==='kind'?'legacy-native-alert-mark-read':body[k]]));
 return validBody(original,scope,intent);
}
// Historical inspection only. Independent receipts require their original
// independently accepted bound intent, and cannot be classified here.
function inspectHistoricalReceipt(key,name,raw){
 const material=keyBytes(key),id=typeof name==='string'&&name.startsWith(PREFIX)?name.slice(PREFIX.length):null;
 if(!material||!uuid(id))throw rejected();
 const value=canonicalJson(raw),modes=[
  ['alert-mark-read','ytmr-native-alert-receipt-v1',name,false,false],
  ['cloud-warning','ytmr-native-cloud-warning-receipt-v1',warningAAD(id),true,false],
  ['notification-category','ytmr-native-notification-category-receipt-v1',PREFIX+'notification-category-v1:'+id,true,true]
 ];
 for(const [kind,domain,aad,toggle,notification] of modes){
  let body;try{body=codec(material,domain).open(value,aad);}catch{continue;}
  if(!body||!hex(body.scope)||body.operationId!==id)throw rejected();
  const intent=toggle?Object.fromEntries(['version','operationId','at','category','enabled','expectedDigest','expectedRevision','expectedEnabled'].map(k=>[k,body[k]])):
   {version:body.version,operationId:id,readAt:body.readAt};
  if(!(toggle?(notification?validNotificationIntent(intent):validWarningIntent(intent))&&validWarningBody(body,body.scope,intent,notification):
   validIntent(intent)&&validBody(body,body.scope,intent)))throw rejected();
  return Object.freeze({kind,provider:body.provider,epoch:body.epoch,baseRevision:body.baseRevision,effectRevision:body.effectRevision,receiptDigest:sha(value)});
 }
 throw rejected();
}
function createNativeAlertReceipts({router,key,now=Date.now}={}){
 const material=keyBytes(key);
 if(!require('./cloud-router').isNativeAlertReceiptSource(router)||!material||typeof now!=='function')return null;
 // An independent stable service key only; never derive from a rotating
 // database URL or change the existing backup encryption key.
 const alertCrypt=codec(material),warningCrypt=codec(material,'ytmr-native-cloud-warning-receipt-v1'),notificationCrypt=codec(material,'ytmr-native-notification-category-receipt-v1'),independentCrypt=codec(material,'ytmr-native-alert-independent-receipt-v1');
 async function applyKind(warning,scope,intent,{verifyOwner,onMutation=()=>{},independent=null,verifyPushSubscription}={},notification=false,ordinary=false,readOnly=false){
  if(!hex(scope)||!(warning?(notification?validNotificationIntent(intent):validWarningIntent(intent)):validIntent(intent))||typeof verifyOwner!=='function'||typeof onMutation!=='function')throw rejected();
  if(independent!==null&&(warning||notification||ordinary||readOnly||!independent.slot.current()||independent.slot.binding.scope!==scope||
     independent.slot.binding.operationId!==intent.operationId||independent.slot.binding.readAt!==intent.readAt))throw rejected();
  let observedGrantEpoch=null;
  const request=Object.freeze({...intent}),name=receiptName(request.operationId),aad=independent?PREFIX+'independent-alert-v1:'+request.operationId:notification?PREFIX+'notification-category-v1:'+request.operationId:warning?warningAAD(request.operationId):name,crypt=independent?independentCrypt:notification?notificationCrypt:warning?warningCrypt:alertCrypt;
  const read=async q=>{
   // Bounded receipt count and two exact indexed row lookups under the
   // actual owner guard. No receipt body from another scope is returned.
   const rows=await q("SELECT p.scope,CASE WHEN octet_length(p.data::text)<=$3::int THEN p.data::text END AS preference,"+
     "r.name,CASE WHEN octet_length(r.data::text)<=$4::int THEN r.data::text END AS receipt,"+
     "(SELECT count(*)::text FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT "+LIMIT+") n) AS receipt_count "+
     "FROM (SELECT 1) a LEFT JOIN ytmr_ops_prefs_v1 p ON p.scope=$1 LEFT JOIN ytmr_private_config_v1 r ON r.name=$2",
     [scope,name,MAX_PREF,MAX_ENVELOPE]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['scope','preference','name','receipt','receipt_count'])||
      !(row.scope===null&&row.preference===null||row.scope===scope&&typeof row.preference==='string')||
      !(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||
      !dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(LIMIT))throw rejected();
   return row;
  };
  const confirmed=(observed,revision,plan=null)=>{
   if(ordinary){
    if(observed.name!==null||!dec(revision)||plan&&(observed.preference===null||revision!==plan.body.effectRevision||sha(canonicalJson(observed.preference))!==plan.body.effectDigest))throw rejected();
    if(observed.preference!==null)parsePrefs(observed.preference);
    return Object.freeze({raw:observed.preference,nativeNotificationBase:Object.freeze({expectedDigest:baseDigest(observed.preference),expectedRevision:revision}),
     nativeNotificationOrdinary:Object.freeze({version:1,scope,...request,currentEnabled:notificationEnabled(observed.preference,request.category),
      currentDigest:baseDigest(observed.preference),currentRevision:revision,currentStateVerified:true,receiptAbsent:true,
      nativeReceipt:false,independentAcceptance:false,durableJournalAck:false})});
   }
   if(observed.name!==name||observed.scope!==scope||independent&&!plan&&observedGrantEpoch!==independent.slot.binding.ownerEpoch)throw rejected();
   const envelope=canonicalJson(observed.receipt),body=crypt.open(envelope,aad);
   if(!(independent?validIndependentBody(body,scope,request,independent):warning?validWarningBody(body,scope,request,notification):validBody(body,scope,request))||!dec(revision)||BigInt(revision)<BigInt(body.effectRevision)||
      revision===body.effectRevision&&sha(canonicalJson(observed.preference))!==body.effectDigest||
      plan&&(!exact(plan,['body','envelope','after','before'])||
      envelope!==plan.envelope||JSON.stringify(body)!==JSON.stringify(plan.body)))throw rejected();
   const prefs=parsePrefs(observed.preference);
   if(!warning&&prefs.readAt<body.appliedReadAt)throw rejected();
   if(warning&&revision===body.effectRevision&&(notification?require('./system-ops').preferenceDocument(observed.preference).fields:require('./system-ops').preferenceDocument(observed.preference).cloud).get(request.category)!==JSON.stringify(request.enabled))throw rejected();
   return Object.freeze({raw:observed.preference,...(independent?{nativeEvidence:Object.freeze({envelope,provider:body.provider,epoch:body.epoch,baseRevision:body.baseRevision,effectRevision:body.effectRevision,priorDigest:body.priorDigest,effectDigest:body.effectDigest})}:{}),...(warning?{[notification?'nativeNotificationBase':'nativeWarningBase']:Object.freeze({expectedDigest:baseDigest(observed.preference),expectedRevision:revision})}:{}),nativeReceipt:Object.freeze({version:1,kind:'legacy-native-only',
     operationId:request.operationId,...(warning?{operation:notification?'notification-category':'cloud-warning',scope,at:request.at,category:request.category,enabled:request.enabled,expectedDigest:request.expectedDigest,expectedRevision:request.expectedRevision,expectedEnabled:request.expectedEnabled}:{readAt:request.readAt,appliedReadAt:body.appliedReadAt}),
     receiptDigest:sha(envelope),verified:true,independentAcceptance:false,durableJournalAck:false})});
  };
  // The existing owner-phone subscription precondition governs new
  // push enables, not exact historical receipt recovery. The trusted relay
  // holds the existing subscription mutex during the entire operation.
  const checkPush=()=>{if(notification&&request.category==='push'&&request.enabled===true&&
    (typeof verifyPushSubscription!=='function'||verifyPushSubscription()!==true))throw Object.assign(rejected(),{code:'NATIVE_PUSH_SUBSCRIPTION_REQUIRED'});};
  const plan=(observed,fence)=>{
   if(observed.name!==null||readOnly)throw rejected();
   checkPush();
   if(!warning&&BigInt(observed.receipt_count)>=BigInt(LIMIT))throw full();
   const at=now();
   if(!clock(at)||at===0||(warning?request.at:request.readAt)>at+30000||!exact(fence,['provider','epoch','revision'])||
      !['Neon','Supabase'].includes(fence.provider)||!dec(fence.epoch)||!dec(fence.revision)||
      BigInt(fence.revision)>9223372036854775805n)throw rejected();
   if(independent&&(!independent.slot.current()||fence.provider!==independent.slot.binding.ownerProvider||fence.epoch!==independent.slot.binding.ownerEpoch||!independent.slot.containsTimestamp(at)))throw rejected();
   if(warning&&observed.preference!==null)parsePrefs(observed.preference);
   if(warning&&(baseDigest(observed.preference)!==request.expectedDigest||fence.revision!==request.expectedRevision||(notification?notificationEnabled:warningEnabled)(observed.preference,request.category)!==request.expectedEnabled))throw stale();
   if(ordinary?BigInt(observed.receipt_count)!==BigInt(LIMIT):BigInt(observed.receipt_count)>=BigInt(LIMIT))throw full();
   const next=warning?warningEffect(observed.preference,request,notification):effect(observed.preference,request.readAt,at);
   const body={version:1,kind:independent?'legacy-native-alert-mark-read-independent-v1':notification?'legacy-native-notification-category':warning?'legacy-native-cloud-warning':'legacy-native-alert-mark-read',scope,operationId:request.operationId,...(warning?{at:request.at,category:request.category,enabled:request.enabled,expectedDigest:request.expectedDigest,expectedRevision:request.expectedRevision,expectedEnabled:request.expectedEnabled}:{readAt:request.readAt,appliedReadAt:next.applied}),priorDigest:observed.preference===null?null:sha(observed.preference),effectDigest:sha(next.canonical),
    provider:fence.provider,epoch:fence.epoch,baseRevision:fence.revision,effectRevision:String(BigInt(fence.revision)+(ordinary?1n:2n)),createdAt:at,...(independent?{intentHeadDigest:independent.intentHead.headDigest,grantSubjectDigest:independent.slot.grantSubjectDigest,operationDigest:independent.slot.operationDigest}:{})};
   return Object.freeze({body:Object.freeze(body),envelope:ordinary?null:crypt.seal(body,aad),after:next.canonical,before:observed.preference});
  };
  const commit=async(q,p)=>{
   if(readOnly)throw rejected();
   checkPush();
   if(ordinary){
    // Deliberate ordinary action after definitive nonadmission. No receipt
    // claim; exact current fresh predecessor and full cap checked twice.
    const full="NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$4) AND (SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT "+LIMIT+") n)="+LIMIT;
    const change=p.before===null?
      "INSERT INTO ytmr_ops_prefs_v1(scope,data) SELECT $1,$2::jsonb WHERE $3::text IS NULL AND "+full+" AND NOT EXISTS(SELECT 1 FROM ytmr_ops_prefs_v1 WHERE scope=$1)":
      "UPDATE ytmr_ops_prefs_v1 SET data=$2::jsonb WHERE scope=$1 AND CAST(data AS TEXT) COLLATE \"C\"=$3 AND "+full;
    const rows=await q(change+" RETURNING scope,CAST(data AS TEXT) AS data",[scope,p.after,p.before,name]);
    const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
    if(!exact(row,['scope','data'])||row.scope!==scope||typeof row.data!=='string'||canonicalJson(row.data)!==p.after)throw rejected();
    return;
   }
   // One explicitly mutating CTE, dispatched only inside the actual
   // legacy owner guard after setting the native writer epoch. The receipt
   // INSERT depends on the exact scoped changed row; no ON CONFLICT overwrite.
   const room="NOT EXISTS (SELECT 1 FROM ytmr_private_config_v1 WHERE name=$4) AND "+
    "(SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT "+LIMIT+") n)<"+LIMIT;
   const change=p.before===null?
    "INSERT INTO ytmr_ops_prefs_v1(scope,data) SELECT $1,$2::jsonb WHERE $3::text IS NULL AND "+room+" AND NOT EXISTS (SELECT 1 FROM ytmr_ops_prefs_v1 WHERE scope=$1)":
    "UPDATE ytmr_ops_prefs_v1 SET data=$2::jsonb WHERE scope=$1 AND CAST(data AS TEXT) COLLATE \"C\"=$3 AND "+room;
   const rows=await q("WITH changed AS ("+change+" RETURNING scope,CAST(data AS TEXT) AS data), "+
    "recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $4,$5::jsonb FROM changed RETURNING name,CAST(data AS TEXT) AS receipt) "+
    "SELECT changed.scope,changed.data,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",
    [scope,p.after,p.before,name,p.envelope]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['scope','data','name','receipt'])||row.scope!==scope||row.name!==name||
      typeof row.data!=='string'||canonicalJson(row.data)!==p.after||typeof row.receipt!=='string'||
      canonicalJson(row.receipt)!==p.envelope)throw rejected();
  };
  const attempt=Object.freeze({read,confirmed,plan,commit,verifyOwner,onMutation,...(readOnly?{readOnly:true}:{}),...(independent?{
    verifyNativeResource:(provider,digest,epoch,ready)=>{
      const b=independent.slot.binding;
      if(provider!==b.ownerProvider||digest!==b.ownerResourceDigest||!dec(epoch)||
         !(epoch===b.ownerEpoch||ready===true&&BigInt(epoch)+1n===BigInt(b.ownerEpoch)))return false;
      observedGrantEpoch=epoch;return true;
    }}:{})});attempts.add(attempt);if(readOnly&&notification&&ordinary)notificationRecovery.add(attempt);
  return router.writeNativeAlertReceipt(attempt);
 }
 async function warningBase(scope,verifyOwner,explicitNotification=false){
  if(!hex(scope)||typeof verifyOwner!=='function')throw rejected();
  const read=async q=>{
   const rows=await q("SELECT scope,CASE WHEN octet_length(data::text)<=$2::int THEN data::text END AS preference FROM ytmr_ops_prefs_v1 WHERE scope=$1",[scope,MAX_PREF]);
   if(!Array.isArray(rows)||rows.length>1||rows.length===1&&(!exact(rows[0],['scope','preference'])||rows[0].scope!==scope||typeof rows[0].preference!=='string'))throw rejected();
   const raw=rows.length?rows[0].preference:null;
   if(raw!==null)parsePrefs(raw);return raw;
  };
  const confirmed=(raw,revision)=>{
   if(!dec(revision))throw rejected();
   return Object.freeze({raw,expectedDigest:baseDigest(raw),expectedRevision:revision});
  };
  const attempt=Object.freeze({readOnly:true,read,confirmed,verifyOwner});attempts.add(attempt);if(explicitNotification)notificationRecovery.add(attempt);
  return router.writeNativeAlertReceipt(attempt);
 }
 // Private staged seam only; no production server route imports it.
 // A real durable PG mirror intent readback is required before this exact
 // legacy owner operation, and its receipt is cryptographically distinct.
 async function applyRetainedIntent(admitted,{verifyOwner,onMutation=()=>{}}={}){
  const independent=require('./cloud-pg-native-write-log').nativePgWriteLogAdmission(admitted)??require('./cloud-native-do-write-log').nativeDoWriteLogAdmission(admitted);
  if(!independent||typeof verifyOwner!=='function'||!independent.slot.current())throw rejected();
  const b=independent.slot.binding;
  if(!['Neon','Supabase'].includes(b.ownerProvider))throw rejected();
  return applyKind(false,b.scope,{version:1,operationId:b.operationId,readAt:b.readAt},{
    verifyOwner:async()=>independent.slot.current()&&await verifyOwner()===true&&independent.slot.current(),onMutation,independent});
 }
 const ordinary=(warning,scope,intent,options={})=>applyKind(warning,scope,intent,{verifyOwner:options.verifyOwner,onMutation:options.onMutation});
 const api=Object.freeze({warningBase,applyRetainedIntent,apply:(...args)=>ordinary(false,...args),applyWarning:(...args)=>ordinary(true,...args),applyNotification:(scope,intent,context)=>applyKind(true,scope,intent,context,true),ordinaryNotification:(scope,intent,context)=>applyKind(true,scope,intent,context,true,true),verifyOrdinaryNotification:(scope,intent,context)=>applyKind(true,scope,intent,context,true,true,true),notificationBase:(scope,verifyOwner)=>warningBase(scope,verifyOwner,true),available:()=>router.nativeAlertReceiptAvailable()===true});adapters.add(api);return api;
}
module.exports={inspectHistoricalReceipt,createNativeAlertReceipts,isNativeAlertReceiptAttempt:isAttempt,isNativeAlertReceipts:isAdapter,validIntent,validWarningIntent,validNotificationIntent,isExplicitNotificationRecovery:x=>notificationRecovery.has(x),receiptName,warningName,LIMIT};
