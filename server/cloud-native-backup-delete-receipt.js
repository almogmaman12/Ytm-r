'use strict';
// Companion explicit backup deletion only. No periodic refresh, no new
// schema, no independent authority or distributed ACK. Default-off host.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {codec}=require('./cloud-archive-codec');
const PREFIX='native-alert-receipt-v1:',LIMIT=512,MAX=2048;
const attempts=new WeakSet(),adapters=new WeakSet();
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const dec=s=>typeof s==='string'&&/^(0|[1-9]\d{0,18})$/.test(s)&&BigInt(s)<=9223372036854775807n;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const fail=()=>Error('Native backup deletion unconfirmed');
const validIntent=x=>exact(x,['version','operationId','expectedUpdated','expectedDigest'])&&x.version===1&&uuid(x.operationId)&&dec(x.expectedUpdated)&&hex(x.expectedDigest);
const receiptCount="(SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE '"+PREFIX+"%' LIMIT "+LIMIT+") n)";
const envelopeDigest="encode(sha256(convert_to(b.envelope,'UTF8')),'hex')";
const fields=['version','kind','room','operationId','expectedUpdated','expectedDigest','provider','epoch','baseRevision','effectRevision'];
function receiptCodec(key){
 if(typeof key!=='string')return null;
 const bytes=/^[a-f0-9]{64}$/.test(key)?Buffer.from(key,'hex'):Buffer.from(key,'base64');
 if(bytes.length!==32||bytes.every(x=>x===0)||(!/^[a-f0-9]{64}$/.test(key)&&bytes.toString('base64')!==key))return null;
 return codec(Buffer.from(crypto.hkdfSync('sha256',bytes,'ytmr-native-backup-delete-v1','legacy-native-receipts',32)));
}
function validBody(b,room,request){
 return exact(b,fields)&&b.version===1&&b.kind==='legacy-native-backup-delete'&&hex(room)&&b.room===room&&validIntent(request)&&
  b.operationId===request.operationId&&b.expectedUpdated===request.expectedUpdated&&b.expectedDigest===request.expectedDigest&&
  ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n;
}
function openReceipt(crypt,name,raw){
 if(!crypt||typeof raw!=='string'||Buffer.byteLength(raw)>MAX||typeof name!=='string'||!name.startsWith(PREFIX)||!uuid(name.slice(PREFIX.length)))throw fail();
 const value=canonicalJson(raw),v=JSON.parse(value);
 if(!exact(v,['version','ciphertext'])||v.version!==1||typeof v.ciphertext!=='string'||Buffer.from(v.ciphertext,'base64').toString('base64')!==v.ciphertext)throw fail();
 const plaintext=new TextDecoder('utf-8',{fatal:true}).decode(crypt.open(v.ciphertext,'ytmr-native-backup-delete-v1:'+name)),body=JSON.parse(plaintext);
 if(JSON.stringify(body)!==plaintext||body?.operationId!==name.slice(PREFIX.length))throw fail();
 return {value,plaintext,body};
}
// Only authenticate previously stored ciphertext for historical retention.
// Never expose the room hash, envelope digest, generation or operation body;
// this cannot grant publication, pruning, or independent acceptance.
function inspectHistoricalReceipt(key,name,raw){
 const x=openReceipt(receiptCodec(key),name,raw),b=x.body;
 const request={version:b?.version,operationId:b?.operationId,expectedUpdated:b?.expectedUpdated,expectedDigest:b?.expectedDigest};
 if(!validBody(b,b?.room,request))throw fail();
 return Object.freeze({kind:'companion-backup-delete',provider:b.provider,epoch:b.epoch,baseRevision:b.baseRevision,effectRevision:b.effectRevision,receiptDigest:sha(x.value)});
}
function createNativeBackupDeleteReceipts({router,key}={}){
 if(!require('./cloud-router').isNativeBackupDeleteReceiptSource(router))return null;
 const crypt=receiptCodec(key);if(!crypt)return null;
 async function run(room,intent,{verifyOwner}={},historical=false){
  if(!hex(room)||!validIntent(intent)||typeof verifyOwner!=='function')throw fail();
  const request=Object.freeze({...intent}),name=PREFIX+request.operationId,aad='ytmr-native-backup-delete-v1:'+name;
  const read=async q=>{
   const rows=await q("SELECT b.room,CAST(b.updated AS TEXT) AS updated,CASE WHEN b.room IS NOT NULL THEN "+envelopeDigest+" END AS envelope_digest,r.name,CASE WHEN octet_length(r.data::text)<=$3::int THEN r.data::text END AS receipt,"+receiptCount+"::text AS receipt_count FROM (SELECT 1) a LEFT JOIN ytmr_companion_backup_v1 b ON b.room=$1 LEFT JOIN ytmr_private_config_v1 r ON r.name=$2",[room,name,MAX]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['room','updated','envelope_digest','name','receipt','receipt_count'])||!(row.room===null&&row.updated===null&&row.envelope_digest===null||row.room===room&&dec(row.updated)&&hex(row.envelope_digest))||
    !(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||!dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(LIMIT))throw fail();
   return row;
  };
  const confirmed=(row,revision,p=null)=>{
   // Current absence and historical deletion are distinct. Historical readback
   // must prove a strictly newer backup is still present, never DELETE it.
   if(row.name!==name||!dec(revision)||(!historical&&row.room!==null)||historical&&(row.room!==room||!dec(row.updated)||BigInt(row.updated)<=BigInt(request.expectedUpdated)))throw fail();
   const {value:raw,plaintext,body}=openReceipt(crypt,name,row.receipt);
   if(!validBody(body,room,request)||BigInt(revision)<BigInt(body.effectRevision)||p&&(p.envelope!==raw||JSON.stringify(p.body)!==plaintext))throw fail();
   return Object.freeze({status:historical?'confirmed_historical':'confirmed_receipt',...(historical?{currentState:'newer_backup_retained'}:{}),nativeReceipt:Object.freeze({version:1,kind:'legacy-native-only-backup-delete',...request,room,verified:true,receiptDigest:sha(raw),independentAcceptance:false,durableJournalAck:false})});
  };
  const plan=(row,fence)=>{
   if(historical)throw fail();
   if(row.name!==null||row.room!==room||row.updated!==request.expectedUpdated||row.envelope_digest!==request.expectedDigest)throw fail();
   if(BigInt(row.receipt_count)>=BigInt(LIMIT))throw Object.assign(fail(),{code:'NATIVE_BACKUP_DELETE_CAPACITY'});
   if(!exact(fence,['provider','epoch','revision'])||!['Neon','Supabase'].includes(fence.provider)||!dec(fence.epoch)||fence.epoch==='0'||!dec(fence.revision)||BigInt(fence.revision)>9223372036854775805n)throw fail();
   const body=Object.freeze({version:1,kind:'legacy-native-backup-delete',room,operationId:request.operationId,expectedUpdated:request.expectedUpdated,expectedDigest:request.expectedDigest,provider:fence.provider,epoch:fence.epoch,baseRevision:fence.revision,effectRevision:String(BigInt(fence.revision)+2n)});
   const envelope=canonicalJson(JSON.stringify({version:1,ciphertext:crypt.seal(JSON.stringify(body),aad)}));if(Buffer.byteLength(envelope)>MAX)throw fail();return Object.freeze({body,envelope});
  };
  const commit=async(q,p)=>{
   if(historical)throw fail();
   const rows=await q("WITH changed AS (DELETE FROM ytmr_companion_backup_v1 b WHERE b.room=$1 AND b.updated=$2::bigint AND "+envelopeDigest+"=$3 AND NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$4) AND "+receiptCount+"<"+LIMIT+" RETURNING room), recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $4,$5::jsonb FROM changed RETURNING name,CAST(data AS TEXT) AS receipt) SELECT changed.room,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",[room,request.expectedUpdated,request.expectedDigest,name,p.envelope]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['room','name','receipt'])||row.room!==room||row.name!==name||canonicalJson(row.receipt)!==p.envelope)throw fail();
  };
  const attempt=Object.freeze({read,confirmed,plan,commit,verifyOwner,onMutation:()=>{},...(historical?{readOnly:true}:{})});attempts.add(attempt);return router.writeNativeBackupDeleteReceipt(attempt);
 }
 const api=Object.freeze({apply:(room,intent,context)=>run(room,intent,context),verifyHistorical:(room,intent,context)=>run(room,intent,context,true)});adapters.add(api);return api;
}
module.exports={createNativeBackupDeleteReceipts,isNativeBackupDeleteReceiptAttempt:x=>attempts.has(x),isNativeBackupDeleteReceipts:x=>adapters.has(x),validIntent,inspectHistoricalReceipt,LIMIT};
