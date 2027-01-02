'use strict';
// Existing self-paired phone name update only. Same aggregate native hot
// receipt cap and journal root. No raw name/token/hash in receipt body,
// no permission writes, independent grant, distributed ACK or fallback.
const c=require('node:crypto'),{canonicalJson}=require('./cloud-portable'),{codec}=require('./cloud-archive-codec');
const {validDevice,confirmedDeviceMutation}=require('./neon-store'),{roomKey}=require('./calendar-neon');
const PREFIX='native-alert-receipt-v1:',LIMIT=512,MAX=2048,attempts=new WeakSet(),adapters=new WeakSet();
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const validName=x=>typeof x==='string'&&x.length<=24&&x===x.replace(/[^\p{L}\p{N} ._'’-]/gu,'').trim();
const fail=()=>Error('Native paired name unconfirmed');
const stale=()=>Object.assign(fail(),{code:'NATIVE_DEVICE_RENAME_STALE'});
const full=()=>Object.assign(fail(),{code:'NATIVE_DEVICE_RENAME_CAPACITY'});
const validIntent=x=>exact(x,['version','operationId','generationDigest','expectedNameDigest','name'])&&x.version===1&&uuid(x.operationId)&&hex(x.generationDigest)&&hex(x.expectedNameDigest)&&validName(x.name)&&x.name.length>0;
const receiptCount="(SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE '"+PREFIX+"%' LIMIT "+LIMIT+") n)";
const generationMatch="d.data->>'id'=$1 AND d.data->>'token'=$2 AND d.data->>'hash'=$3 AND d.data->'created'=$4::jsonb AND COALESCE(d.data->>'paused','false')='false'";
const snapshotDigest="encode(sha256(convert_to(d.data::text,'UTF8')),'hex')";
const fields=['version','kind','scope','operationId','deviceId','generationDigest','expectedNameDigest','desiredNameDigest','priorDigest','provider','epoch','baseRevision','effectRevision','createdAt','appliedLastSeen','nativeProtocol'];
function rootKey(key){
 if(typeof key!=='string')return null;
 const b=/^[a-f0-9]{64}$/.test(key)?Buffer.from(key,'hex'):/^[A-Za-z0-9+/]{43}=$/.test(key)?Buffer.from(key,'base64'):null;
 return b?.length===32&&!b.equals(Buffer.alloc(32))&&(key===b.toString('hex')||key===b.toString('base64'))?b:null;
}
function material(root){
 const crypt=codec(Buffer.from(c.hkdfSync('sha256',root,'ytmr-native-device-rename-v1','legacy-native-receipts',32)));
 const identity=c.hkdfSync('sha256',root,'ytmr-native-device-rename-v1','pairing-name-identity',32);
 const hmac=x=>c.createHmac('sha256',identity).update(JSON.stringify(x)).digest('hex');
 return {crypt,hmac};
}
function validBody(b){
 return exact(b,fields)&&b.version===1&&b.kind==='legacy-native-device-rename'&&hex(b.scope)&&uuid(b.operationId)&&typeof b.deviceId==='string'&&/^[a-f0-9]{16}$/.test(b.deviceId)&&
 [b.generationDigest,b.expectedNameDigest,b.desiredNameDigest,b.priorDigest].every(hex)&&b.expectedNameDigest!==b.desiredNameDigest&&
 ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n&&
 b.nativeProtocol===1&&clock(b.createdAt)&&dec(b.appliedLastSeen)&&BigInt(b.appliedLastSeen)>=BigInt(b.createdAt);
}
function open(crypt,name,raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX||!name.startsWith(PREFIX)||!uuid(name.slice(PREFIX.length)))throw fail();
 const value=canonicalJson(raw),v=JSON.parse(value);
 if(!exact(v,['version','ciphertext'])||v.version!==1||typeof v.ciphertext!=='string'||Buffer.from(v.ciphertext,'base64').toString('base64')!==v.ciphertext)throw fail();
 const text=new TextDecoder('utf-8',{fatal:true}).decode(crypt.open(v.ciphertext,'ytmr-native-device-rename-v1:'+name)),body=JSON.parse(text);
 if(text!==JSON.stringify(body)||!validBody(body)||body.operationId!==name.slice(PREFIX.length))throw fail();
 return {value,body};
}
function inspectHistoricalReceipt(key,name,raw){
 const root=rootKey(key);if(!root)throw fail();const {value,body}=open(material(root).crypt,name,raw);
 return Object.freeze({kind:'device-rename',provider:body.provider,epoch:body.epoch,baseRevision:body.baseRevision,effectRevision:body.effectRevision,receiptDigest:sha(value)});
}
function createNativeDeviceRenameReceipts({router,key,now=Date.now}={}){
 const root=rootKey(key);if(!root||!require('./cloud-router').isNativeDeviceRenameReceiptSource(router)||typeof now!=='function')return null;
 const {crypt,hmac}=material(root),nameDigest=(generation,name)=>hmac(['name',generation,name]);
 function pairing(device,token){
  if(!validDevice(device)||device.token!==token||!clock(device.created)||device.paused===true)throw fail();
  const scope=roomKey(token),{id,hash,created}=device;
  return {scope,id,hash,created,generationDigest:hmac(['pairing',scope,id,hash,String(created)])};
 }
 function base(device,token,currentName=device.name??''){
  const g=pairing(device,token);if(!validName(currentName))throw fail();
  return Object.freeze({version:1,mode:'native_only',generationDigest:g.generationDigest,expectedNameDigest:nameDigest(g.generationDigest,currentName),currentName});
 }
 async function apply(token,device,intent,{verifyOwner}={}){
  const g=pairing(device,token);if(!validIntent(intent)||typeof verifyOwner!=='function'||intent.generationDigest!==g.generationDigest)throw fail();
  const request=Object.freeze({...intent}),desiredNameDigest=nameDigest(g.generationDigest,request.name),name=PREFIX+request.operationId;
  if(desiredNameDigest===request.expectedNameDigest)throw fail();
  const params=[g.id,token,g.hash,String(g.created),name,MAX];
  const read=async q=>{
   const rows=await q("SELECT d.id,CASE WHEN d.id IS NOT NULL AND "+generationMatch+" THEN COALESCE(d.data->>'name','') END AS current_name,CASE WHEN d.id IS NOT NULL AND "+generationMatch+" THEN d.data->>'lastSeen' END AS observed,CASE WHEN d.id IS NOT NULL AND "+generationMatch+" THEN "+snapshotDigest+" END AS row_digest,CASE WHEN d.id IS NOT NULL AND "+generationMatch+" THEN CASE WHEN NOT (d.data ? 'nativeNameReceiptProtocol') THEN NULL WHEN d.data->'nativeNameReceiptProtocol'='1'::jsonb THEN '1' ELSE 'invalid' END END AS protocol,r.name,CASE WHEN octet_length(r.data::text)<=$6::int THEN r.data::text END AS receipt,"+receiptCount+"::text AS receipt_count FROM (SELECT 1) a LEFT JOIN ytmr_devices_v1 d ON d.id=$1 LEFT JOIN ytmr_private_config_v1 r ON r.name=$5",params);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['id','current_name','observed','row_digest','protocol','name','receipt','receipt_count'])||row.id!==g.id||!validName(row.current_name)||!dec(row.observed)||!hex(row.row_digest)||![null,'1'].includes(row.protocol)||
      !(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||!dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(LIMIT))throw fail();
   return row;
  };
  const confirmed=(row,revision,plan=null)=>{
   if(row.name!==name||row.protocol!=='1'||!dec(revision))throw fail();
   const {value,body}=open(crypt,name,row.receipt);
   if(body.scope!==g.scope||body.deviceId!==g.id||body.generationDigest!==g.generationDigest||body.operationId!==request.operationId||
    body.expectedNameDigest!==request.expectedNameDigest||body.desiredNameDigest!==desiredNameDigest||BigInt(revision)<BigInt(body.effectRevision)||
    BigInt(row.observed)<BigInt(body.appliedLastSeen)||revision===body.effectRevision&&(row.current_name!==request.name||row.observed!==body.appliedLastSeen)||
    plan&&(value!==plan.envelope||JSON.stringify(body)!==JSON.stringify(plan.body)))throw fail();
   return Object.freeze({status:'confirmed_receipt',committedNow:!!plan,currentName:row.current_name,currentObserved:row.observed,
    requestedName:request.name,nativeRenameBase:base(device,token,row.current_name),nativeReceipt:Object.freeze({version:1,kind:'legacy-native-only-device-rename',
     operationId:request.operationId,generationDigest:g.generationDigest,expectedNameDigest:request.expectedNameDigest,desiredNameDigest,
     receiptDigest:sha(value),verified:true,independentAcceptance:false,durableJournalAck:false})});
  };
  const plan=(row,fence)=>{
   if(row.name!==null||nameDigest(g.generationDigest,row.current_name)!==request.expectedNameDigest)throw stale();
   if(BigInt(row.receipt_count)>=BigInt(LIMIT))throw full();
   const at=now();if(!clock(at)||!exact(fence,['provider','epoch','revision'])||!['Neon','Supabase'].includes(fence.provider)||!dec(fence.epoch)||fence.epoch==='0'||!dec(fence.revision)||BigInt(fence.revision)>9223372036854775805n)throw fail();
   const observed=BigInt(row.observed),appliedLastSeen=String(observed>BigInt(at)?observed:BigInt(at));
   const body=Object.freeze({version:1,kind:'legacy-native-device-rename',scope:g.scope,operationId:request.operationId,deviceId:g.id,generationDigest:g.generationDigest,
    expectedNameDigest:request.expectedNameDigest,desiredNameDigest,priorDigest:row.row_digest,provider:fence.provider,epoch:fence.epoch,baseRevision:fence.revision,
    effectRevision:String(BigInt(fence.revision)+2n),createdAt:at,appliedLastSeen,nativeProtocol:1});
   const envelope=canonicalJson(JSON.stringify({version:1,ciphertext:crypt.seal(JSON.stringify(body),'ytmr-native-device-rename-v1:'+name)}));
   if(Buffer.byteLength(envelope)>MAX)throw fail();return Object.freeze({body,envelope});
  };
  const commit=async(q,p)=>{
   const rows=await q("WITH changed AS (UPDATE ytmr_devices_v1 AS d SET data=d.data || jsonb_build_object('name',$6::text,'lastSeen',$7::bigint,'nativeNameReceiptProtocol',1) WHERE d.id=$1 AND "+generationMatch+" AND "+snapshotDigest+"=$5 AND NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$8) AND "+receiptCount+"<"+LIMIT+" RETURNING d.id,d.data->>'name' AS applied,d.data->>'lastSeen' AS observed,d.data->>'nativeNameReceiptProtocol' AS protocol), recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $8,$9::jsonb FROM changed RETURNING name,CAST(data AS TEXT) AS receipt) SELECT changed.*,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",
    [g.id,token,g.hash,String(g.created),p.body.priorDigest,request.name,p.body.appliedLastSeen,name,p.envelope]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['id','applied','observed','protocol','name','receipt'])||row.protocol!=='1'||!confirmedDeviceMutation([{id:row.id,applied:row.applied,observed:row.observed}],g.id,{applied:request.name,observed:p.body.appliedLastSeen})||
      row.name!==name||typeof row.receipt!=='string'||canonicalJson(row.receipt)!==p.envelope)throw fail();
  };
  const attempt=Object.freeze({read,confirmed,plan,commit,verifyOwner,onMutation:()=>{}});attempts.add(attempt);return router.writeNativeDeviceRenameReceipt(attempt);
 }
 const api=Object.freeze({base,apply,available:()=>router.nativeAlertReceiptAvailable()===true});adapters.add(api);return api;
}
module.exports={createNativeDeviceRenameReceipts,isNativeDeviceRenameReceiptAttempt:x=>attempts.has(x),isNativeDeviceRenameReceipts:x=>adapters.has(x),inspectHistoricalReceipt,validIntent,LIMIT};
