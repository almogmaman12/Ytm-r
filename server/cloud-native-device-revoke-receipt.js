'use strict';
// Native-only evidence for an existing, explicitly owner-selected pairing
// removal. No independent authority or distributed ACK is granted here.
// The receipt stores only an opaque generation commitment; no room token,
// pairing credential/hash, name, or prior device document is retained.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {validDevice,confirmedDeviceMutation}=require('./neon-store');
const {roomKey}=require('./calendar-neon');
const PREFIX='native-alert-receipt-v1:',LIMIT=512,MAX_ENVELOPE=2048;
const attempts=new WeakSet(),adapters=new WeakSet();
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const fail=()=>Error('Native device revocation unconfirmed');
const capacity=()=>Object.assign(Error('Native device revocation receipt capacity reached'),{code:'NATIVE_DEVICE_REVOKE_RECEIPT_CAPACITY'});
const receiptName=id=>PREFIX+id;
const snapshotDigest="encode(sha256(convert_to(d.data::text,'UTF8')),'hex')";
const receiptCount="(SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE '"+PREFIX+"%' LIMIT "+LIMIT+") n)";
// The exact immutable generation fields are compared inside PostgreSQL.
// A delayed request must never delete a different pairing using the same ID.
const generationMatch="d.data->>'id'=$1 AND d.data->>'token'=$2 AND d.data->>'hash'=$3 AND d.data->'created'=$4::jsonb";
const fields=['version','kind','scope','operationId','deviceId','generationDigest','priorDigest','effectDigest','provider','epoch','baseRevision','effectRevision','createdAt'];
function keyBytes(value){
 if(typeof value!=='string')return null;
 let bytes;
 if(/^[0-9a-f]{64}$/.test(value))bytes=Buffer.from(value,'hex');
 else if(/^[A-Za-z0-9+/]{43}=$/.test(value)){bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value)return null;}
 return bytes?.length===32&&!bytes.equals(Buffer.alloc(32))?bytes:null;
}
function codec(secret){
 const key=crypto.hkdfSync('sha256',secret,'ytmr-native-device-revoke-receipt-v1','legacy-native-receipts',32);
 const aad=name=>Buffer.from('device-revoke-v1:'+name);
 return {
  seal(body,name){
   const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad(name));
   const ciphertext=Buffer.concat([iv,cipher.update(JSON.stringify(body),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
   const raw=canonicalJson(JSON.stringify({version:1,ciphertext}));
   if(Buffer.byteLength(raw)>MAX_ENVELOPE)throw fail();return raw;
  },
  open(raw,name){
   if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_ENVELOPE)throw fail();
   const value=JSON.parse(canonicalJson(raw));
   if(!exact(value,['version','ciphertext'])||value.version!==1||typeof value.ciphertext!=='string')throw fail();
   const bytes=Buffer.from(value.ciphertext,'base64');if(bytes.length<29||bytes.toString('base64')!==value.ciphertext)throw fail();
   const cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAAD(aad(name));cipher.setAuthTag(bytes.subarray(-16));
   const plain=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()])),body=JSON.parse(plain);
   if(JSON.stringify(body)!==plain)throw fail();return body;
  }
 };
}
// Keep exact receipt shape shared with live matching. The historical path
// validates embedded device/operation identity; live matching still requires
// the exact original authorized pairing and the current native row.
function validReceiptShape(b){
 return exact(b,fields)&&b.version===1&&b.kind==='legacy-native-device-revoke'&&hex(b.priorDigest)&&
  ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&
  BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n&&clock(b.createdAt);
}
function generationEffects(hmac,generationDigest){
 const bytes=Buffer.from(hmac(['operation-id',generationDigest]).slice(0,32),'hex');bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const h=bytes.toString('hex');
 return {operationId:[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-'),
  effectDigest:hmac(['confirmed-absent',generationDigest])};
}
function inspectHistoricalReceipt(key,name,raw){
 const material=keyBytes(key),id=typeof name==='string'&&name.startsWith(PREFIX)?name.slice(PREFIX.length):null;
 if(!material||typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))throw fail();
 const value=canonicalJson(raw),b=codec(material).open(value,name);
 if(!validReceiptShape(b)||!hex(b.scope)||b.operationId!==id||
    typeof b.deviceId!=='string'||!/^[0-9a-f]{16}$/.test(b.deviceId)||!hex(b.generationDigest))throw fail();
 const identityKey=crypto.hkdfSync('sha256',material,'ytmr-native-device-revoke-receipt-v1','immutable-pairing-generation',32);
 const hmac=value=>crypto.createHmac('sha256',identityKey).update(JSON.stringify(value),'utf8').digest('hex');
 const expected=generationEffects(hmac,b.generationDigest);
 if(expected.operationId!==id||b.effectDigest!==expected.effectDigest)throw fail();
 return Object.freeze({kind:'device-revoke',provider:b.provider,epoch:b.epoch,baseRevision:b.baseRevision,effectRevision:b.effectRevision,receiptDigest:sha(value)});
}
function createNativeDeviceRevokeReceipts({router,key,now=Date.now}={}){
 const material=keyBytes(key);
 if(!require('./cloud-router').isNativeDeviceRevokeReceiptSource(router)||!material||typeof now!=='function')return null;
 const crypt=codec(material),identityKey=crypto.hkdfSync('sha256',material,'ytmr-native-device-revoke-receipt-v1','immutable-pairing-generation',32);
 const hmac=value=>crypto.createHmac('sha256',identityKey).update(JSON.stringify(value),'utf8').digest('hex');
 async function apply(token,device,{verifyOwner}={}){
  if(!validDevice(device)||device.token!==token||typeof verifyOwner!=='function')throw fail();
  const {id,hash,created}=device,scope=roomKey(token),generationDigest=hmac(['pairing',scope,id,hash,created]);
  // This deletion is a one-shot effect for one generation, so its UUID can
  // be derived on the server even for unchanged old clients. Never base it
  // on lastSeen/name/permissions, which can change during a reconnect.
  const {operationId,effectDigest}=generationEffects(hmac,generationDigest);
  const name=receiptName(operationId);
  const matchesBody=b=>validReceiptShape(b)&&b.scope===scope&&b.operationId===operationId&&b.deviceId===id&&b.generationDigest===generationDigest&&b.effectDigest===effectDigest;
  const read=async q=>{
   const rows=await q("SELECT d.id,CASE WHEN d.id IS NULL THEN 'absent' WHEN "+generationMatch+" THEN 'current' ELSE 'conflict' END AS state,CASE WHEN d.id IS NOT NULL AND "+generationMatch+" THEN "+snapshotDigest+" END AS row_digest,"+
    "r.name,CASE WHEN octet_length(r.data::text)<=$6::int THEN r.data::text END AS receipt,"+receiptCount+"::text AS receipt_count FROM (SELECT 1) a LEFT JOIN ytmr_devices_v1 d ON d.id=$1 LEFT JOIN ytmr_private_config_v1 r ON r.name=$5",
    [id,token,hash,String(created),name,MAX_ENVELOPE]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['id','state','row_digest','name','receipt','receipt_count'])||!['absent','current','conflict'].includes(row.state)||
    (row.state==='absent'?row.id!==null:row.id!==id)||(row.state==='current'?!hex(row.row_digest):row.row_digest!==null)||
    !(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||!dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(LIMIT))throw fail();
   return row;
  };
  const absent=(row,revision)=>{
   if(row.name!==null||row.state!=='absent'||!dec(revision))return null;
   return Object.freeze({status:'confirmed_absent',mutationDispatched:false,nativeReceipt:null,independentAcceptance:false,durableJournalAck:false});
  };
  const confirmed=(observed,revision,plan=null)=>{
   if(observed.name!==name||observed.state!=='absent'||!dec(revision))throw fail();
   const envelope=canonicalJson(observed.receipt),body=crypt.open(envelope,name);
   if(!matchesBody(body)||BigInt(revision)<BigInt(body.effectRevision)||plan&&(envelope!==plan.envelope||JSON.stringify(body)!==JSON.stringify(plan.body)))throw fail();
   return Object.freeze({status:'confirmed_receipt',mutationDispatched:!!plan,nativeReceipt:Object.freeze({version:1,kind:'legacy-native-only-device-revoke',scope,operationId,generationDigest,receiptDigest:sha(envelope),verified:true,independentAcceptance:false,durableJournalAck:false})});
  };
  const plan=(observed,fence)=>{
   if(observed.name!==null||observed.state!=='current'||!hex(observed.row_digest))throw fail();
   if(BigInt(observed.receipt_count)>=BigInt(LIMIT))throw capacity();
   const at=now();if(!clock(at)||!exact(fence,['provider','epoch','revision'])||!['Neon','Supabase'].includes(fence.provider)||!dec(fence.epoch)||fence.epoch==='0'||!dec(fence.revision)||BigInt(fence.revision)>9223372036854775805n)throw fail();
   const body=Object.freeze({version:1,kind:'legacy-native-device-revoke',scope,operationId,deviceId:id,generationDigest,priorDigest:observed.row_digest,effectDigest,provider:fence.provider,epoch:fence.epoch,baseRevision:fence.revision,effectRevision:String(BigInt(fence.revision)+2n),createdAt:at});
   return Object.freeze({body,envelope:crypt.seal(body,name)});
  };
  const commit=async(q,p)=>{
   const rows=await q("WITH changed AS (DELETE FROM ytmr_devices_v1 AS d WHERE d.id=$1 AND "+generationMatch+" AND "+snapshotDigest+"=$5 AND NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$6) AND "+receiptCount+"<"+LIMIT+" RETURNING id), recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $6,$7::jsonb FROM changed RETURNING name,CAST(data AS TEXT) AS receipt) SELECT changed.id,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",
    [id,token,hash,String(created),p.body.priorDigest,name,p.envelope]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['id','name','receipt'])||!confirmedDeviceMutation([{id:row.id}],id,{})||row.name!==name||typeof row.receipt!=='string'||canonicalJson(row.receipt)!==p.envelope)throw fail();
  };
  const attempt=Object.freeze({read,confirmed,preflightConfirmed:absent,plan,commit,verifyOwner,onMutation:()=>{}});attempts.add(attempt);
  return router.writeNativeDeviceRevokeReceipt(attempt);
 }
 const api=Object.freeze({apply,available:()=>router.nativeAlertReceiptAvailable()===true});adapters.add(api);return api;
}
module.exports={inspectHistoricalReceipt,createNativeDeviceRevokeReceipts,isNativeDeviceRevokeReceiptAttempt:x=>attempts.has(x),isNativeDeviceRevokeReceipts:x=>adapters.has(x),receiptName,LIMIT};
