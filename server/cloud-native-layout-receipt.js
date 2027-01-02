'use strict';
// Closed legacy-native layout effect; same current owner and shared physical
// UUID reservation as alert/warning receipts. No independent quorum or ACK.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {cleanLayout,LEGACY_LAYOUT_VERSION_MAX}=require('./phone-layout');
const PREFIX='native-alert-receipt-v1:',LIMIT=512,MAX_RAW=65536,MAX_ENVELOPE=2048;
const attempts=new WeakSet(),adapters=new WeakSet();
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const version=x=>dec(x)&&BigInt(x)<=BigInt(LEGACY_LAYOUT_VERSION_MAX);
const lease=x=>x===null||typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(x)&&Number.isFinite(Date.parse(x));
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const bad=()=>Error('Native layout receipt unconfirmed');
const definitive=code=>Object.assign(Error('Native layout not admitted'),{code});
const keyName=id=>PREFIX+id;
const aadName=id=>PREFIX+'phone-layout-v1:'+id;
function material(value){
 if(typeof value!=='string')return null;
 let bytes;
 if(/^[0-9a-f]{64}$/.test(value))bytes=Buffer.from(value,'hex');
 else if(/^[A-Za-z0-9+/]{43}=$/.test(value)){bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value)return null;}
 return bytes?.length===32&&!bytes.equals(Buffer.alloc(32))?bytes:null;
}
function cleanRaw(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_RAW)throw bad();
 const parsed=cleanLayout(JSON.parse(raw));
 if(canonicalJson(JSON.stringify(parsed))!==canonicalJson(raw))throw bad();
 return parsed;
}
const fields=['version','operationId','at','expectedVersion','expectedDigest','expectedLease','layout'];
function intentOf(x){
 if(!exact(x,fields)||x.version!==1||!uuid(x.operationId)||!clock(x.at)||
    !(x.expectedVersion===null?x.expectedDigest===null&&x.expectedLease===null:version(x.expectedVersion)&&hex(x.expectedDigest)&&lease(x.expectedLease)))
   throw bad();
 const layout=cleanLayout(x.layout),raw=canonicalJson(JSON.stringify(x.layout)),canonical=canonicalJson(JSON.stringify(layout));
 if(raw!==canonical||Buffer.byteLength(canonical)>MAX_RAW)throw bad();
 return Object.freeze({version:1,operationId:x.operationId,at:x.at,expectedVersion:x.expectedVersion,expectedDigest:x.expectedDigest,expectedLease:x.expectedLease,layout,canonical});
}
const validLayoutIntent=x=>{try{intentOf(x);return true;}catch{return false;}};
const layoutIntentProof=x=>{const i=intentOf(x);return {version:1,operationId:i.operationId,at:i.at,expectedVersion:i.expectedVersion,expectedDigest:i.expectedDigest,expectedLease:i.expectedLease,layoutDigest:sha(i.canonical)};};
function codec(secret){
 const key=crypto.hkdfSync('sha256',secret,'ytmr-native-phone-layout-receipt-v1','legacy-native-receipts',32);
 return {
  seal(body,aad){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));
   const raw=canonicalJson(JSON.stringify({version:1,ciphertext:Buffer.concat([iv,c.update(JSON.stringify(body),'utf8'),c.final(),c.getAuthTag()]).toString('base64')}));
   if(Buffer.byteLength(raw)>MAX_ENVELOPE)throw bad();return raw;},
  open(raw,aad){if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_ENVELOPE)throw bad();
   const v=JSON.parse(canonicalJson(raw));if(!exact(v,['version','ciphertext'])||v.version!==1||typeof v.ciphertext!=='string')throw bad();
   const b=Buffer.from(v.ciphertext,'base64');if(b.length<29||b.toString('base64')!==v.ciphertext)throw bad();
   const c=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));c.setAAD(Buffer.from(aad));c.setAuthTag(b.subarray(-16));
   const plain=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]));
   const body=JSON.parse(plain);if(JSON.stringify(body)!==plain)throw bad();return body;}
 };
}
const leaseText="to_char(p.lease_until AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')";
const layoutColumns="p.room,CASE WHEN octet_length(p.layout::text)<=$3::int THEN p.layout::text END AS layout,p.updated::text AS updated,"+leaseText+" AS lease_until,CASE WHEN p.room IS NULL OR p.lease_until IS NULL OR p.lease_until<=clock_timestamp() THEN '1' ELSE '0' END AS lease_ready";
function readRow(row,scope){
 if(row.room===null){if(row.layout!==null||row.updated!==null||row.lease_until!==null||row.lease_ready!=='1')throw bad();return null;}
 if(row.room!==scope||!version(row.updated)||!lease(row.lease_until)||!['0','1'].includes(row.lease_ready))throw bad();
 return {raw:row.layout,layout:cleanRaw(row.layout),updated:row.updated,lease:row.lease_until,ready:row.lease_ready==='1',digest:sha(canonicalJson(row.layout))};
}
const receiptFields=['version','kind','scope','operationId','at','expectedVersion','expectedDigest','expectedLease','layoutDigest','appliedVersion','provider','epoch','baseRevision','effectRevision','createdAt'];
// Shared invariant only; the live caller still compares the original
// authenticated request, and historical inspection validates its embedded
// request identity separately. No current owner/row proof is inferred.
function validReceiptShape(b){
 return exact(b,receiptFields)&&b.version===1&&b.kind==='legacy-native-phone-layout'&&version(b.appliedVersion)&&
  ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&
  BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n&&clock(b.createdAt);
}
function inspectHistoricalReceipt(key,name,raw){
 const secret=material(key),id=typeof name==='string'&&name.startsWith(PREFIX)?name.slice(PREFIX.length):null;
 if(!secret||!uuid(id))throw bad();
 const value=canonicalJson(raw),b=codec(secret).open(value,aadName(id));
 if(!validReceiptShape(b)||!hex(b.scope)||b.operationId!==id||!clock(b.at)||b.at>b.createdAt+30000||
  !(b.expectedVersion===null?b.expectedDigest===null&&b.expectedLease===null:version(b.expectedVersion)&&hex(b.expectedDigest)&&lease(b.expectedLease))||
  !hex(b.layoutDigest)||(b.expectedVersion!==null&&BigInt(b.appliedVersion)<=BigInt(b.expectedVersion)))throw bad();
 return Object.freeze({kind:'phone-layout',provider:b.provider,epoch:b.epoch,baseRevision:b.baseRevision,effectRevision:b.effectRevision,receiptDigest:sha(value)});
}
function createNativeLayoutReceipts({router,key,now=Date.now}={}){
 const secret=material(key);
 if(!require('./cloud-router').isNativeLayoutReceiptSource(router)||!secret||typeof now!=='function')return null;
 const crypt=codec(secret);
 async function prepare(scope,verifyOwner){
  if(!hex(scope)||typeof verifyOwner!=='function')throw bad();
  const read=async q=>{
   const rows=await q("SELECT "+layoutColumns+" FROM (SELECT 1) a LEFT JOIN ytmr_phone_layout_v1 p ON p.room=$1 WHERE $2::text IS NULL",[scope,null,MAX_RAW]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['room','layout','updated','lease_until','lease_ready']))throw bad();
   return readRow(row,scope);
  };
  const confirmed=(row,revision)=>{if(!dec(revision))throw bad();return Object.freeze({version:1,mode:'native_only',scope,expectedVersion:row?.updated??null,expectedDigest:row?.digest??null,expectedLease:row?.lease??null,leaseReady:row?.ready??true});};
  const attempt=Object.freeze({readOnly:true,read,confirmed,verifyOwner});attempts.add(attempt);return router.writeNativeLayoutReceipt(attempt);
 }
 async function apply(scope,input,{verifyOwner,onMutation=()=>{}}={}){
  if(!hex(scope)||typeof verifyOwner!=='function'||typeof onMutation!=='function')throw bad();
  const request=intentOf(input),name=keyName(request.operationId),aad=aadName(request.operationId),layoutDigest=sha(request.canonical);
  const read=async q=>{
   const rows=await q("SELECT "+layoutColumns+",r.name,CASE WHEN octet_length(r.data::text)<=$4::int THEN r.data::text END AS receipt,(SELECT count(*)::text FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT "+LIMIT+") n) AS receipt_count FROM (SELECT 1) a LEFT JOIN ytmr_phone_layout_v1 p ON p.room=$1 LEFT JOIN ytmr_private_config_v1 r ON r.name=$2",[scope,name,MAX_RAW,MAX_ENVELOPE]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['room','layout','updated','lease_until','lease_ready','name','receipt','receipt_count'])||
      !(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||!dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(LIMIT))throw bad();
   return {name:row.name,receipt:row.receipt,count:row.receipt_count,layout:readRow(row,scope)};
  };
  const matches=b=>validReceiptShape(b)&&b.scope===scope&&b.operationId===request.operationId&&b.at===request.at&&
    b.expectedVersion===request.expectedVersion&&b.expectedDigest===request.expectedDigest&&b.expectedLease===request.expectedLease&&b.layoutDigest===layoutDigest&&
    (request.expectedVersion===null||BigInt(b.appliedVersion)>BigInt(request.expectedVersion))&&b.at<=b.createdAt+30000;
  const confirmed=(observed,revision,plan=null)=>{
   if(observed.name!==name||!observed.layout||!dec(revision))throw bad();
   const envelope=canonicalJson(observed.receipt),body=crypt.open(envelope,aad),current=observed.layout;
   // Later lease refreshes and legitimate later layout revisions do not
   // rewrite the historical receipt. Return the current row for cache.
   if(!matches(body)||BigInt(revision)<BigInt(body.effectRevision)||BigInt(current.updated)<BigInt(body.appliedVersion)||
      current.updated===body.appliedVersion&&current.digest!==layoutDigest||
      plan&&(envelope!==plan.envelope||JSON.stringify(body)!==JSON.stringify(plan.body)))throw bad();
   return Object.freeze({layout:current.layout,updated:Number(current.updated),committedNow:!!plan,nativeReceipt:Object.freeze({version:1,kind:'legacy-native-only',operation:'phone-layout',scope,operationId:request.operationId,at:request.at,expectedVersion:request.expectedVersion,expectedDigest:request.expectedDigest,expectedLease:request.expectedLease,layoutDigest,appliedVersion:body.appliedVersion,receiptDigest:sha(envelope),verified:true,independentAcceptance:false,durableJournalAck:false})});
  };
  const plan=(observed,fence)=>{
   if(observed.name!==null)throw bad();
   const current=observed.layout,at=now();
   if(!clock(at)||request.at>at+30000||!exact(fence,['provider','epoch','revision'])||!['Neon','Supabase'].includes(fence.provider)||!dec(fence.epoch)||!dec(fence.revision)||BigInt(fence.revision)>9223372036854775805n)throw bad();
   if((current?.updated??null)!==request.expectedVersion||(current?.digest??null)!==request.expectedDigest||(current?.lease??null)!==request.expectedLease)throw definitive('NATIVE_LAYOUT_STALE_BASE');
   if(current&&!current.ready)throw definitive('NATIVE_LAYOUT_LEASE_BUSY');
   if(BigInt(observed.count)>=BigInt(LIMIT))throw definitive('NATIVE_LAYOUT_CAPACITY');
   const applied=String(current?BigInt(current.updated)+1n>BigInt(at)?BigInt(current.updated)+1n:BigInt(at):BigInt(at));
   if(!version(applied)||current&&BigInt(current.updated)>=BigInt(LEGACY_LAYOUT_VERSION_MAX))throw bad();
   const body={version:1,kind:'legacy-native-phone-layout',scope,operationId:request.operationId,at:request.at,expectedVersion:request.expectedVersion,expectedDigest:request.expectedDigest,expectedLease:request.expectedLease,layoutDigest,appliedVersion:applied,provider:fence.provider,epoch:fence.epoch,baseRevision:fence.revision,effectRevision:String(BigInt(fence.revision)+2n),createdAt:at};
   return Object.freeze({body:Object.freeze(body),envelope:crypt.seal(body,aad),before:current?.raw??null,after:request.canonical});
  };
  const commit=async(q,p)=>{
   // Existing production leases are always preserved: an exact inactive
   // predecessor is required, and the actual save installs a new 6s lease.
   const room="NOT EXISTS (SELECT 1 FROM ytmr_private_config_v1 WHERE name=$4) AND (SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE 'native-alert-receipt-v1:%' LIMIT "+LIMIT+") n)<"+LIMIT;
   const change=p.before===null?
    "INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until) SELECT $1,$2::jsonb,$3::bigint,clock_timestamp()+interval '6 seconds' WHERE $6::text IS NULL AND $7::text IS NULL AND $8::text IS NULL AND "+room+" AND NOT EXISTS (SELECT 1 FROM ytmr_phone_layout_v1 WHERE room=$1)":
    "UPDATE ytmr_phone_layout_v1 SET layout=$2::jsonb,updated=$3::bigint,lease_until=clock_timestamp()+interval '6 seconds' WHERE room=$1 AND CAST(layout AS TEXT) COLLATE \"C\"=$6 AND updated=$7::bigint AND lease_until IS NOT DISTINCT FROM $8::timestamptz AND (lease_until IS NULL OR lease_until<=clock_timestamp()) AND "+room;
   const rows=await q("WITH changed AS ("+change+" RETURNING room,layout::text AS layout,updated::text AS updated,CASE WHEN lease_until>=statement_timestamp()+interval '6 seconds' THEN '1' ELSE '0' END AS lease_valid), recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $4,$5::jsonb FROM changed RETURNING name,data::text AS receipt) SELECT changed.*,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",[scope,p.after,p.body.appliedVersion,name,p.envelope,p.before,request.expectedVersion,request.expectedLease]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['room','layout','updated','lease_valid','name','receipt'])||row.room!==scope||row.updated!==p.body.appliedVersion||row.lease_valid!=='1'||row.name!==name||typeof row.layout!=='string'||canonicalJson(row.layout)!==p.after||typeof row.receipt!=='string'||canonicalJson(row.receipt)!==p.envelope)throw bad();
  };
  const attempt=Object.freeze({read,confirmed,plan,commit,verifyOwner,onMutation});attempts.add(attempt);return router.writeNativeLayoutReceipt(attempt);
 }
 const api=Object.freeze({prepare,apply,available:()=>router.nativeAlertReceiptAvailable()===true});adapters.add(api);return api;
}
module.exports={inspectHistoricalReceipt,createNativeLayoutReceipts,isNativeLayoutReceiptAttempt:x=>attempts.has(x),isNativeLayoutReceipts:x=>adapters.has(x),validLayoutIntent,layoutIntentProof,LIMIT,keyName};
