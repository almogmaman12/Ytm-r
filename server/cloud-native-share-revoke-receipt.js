'use strict';
// Native-only receipt for explicitly owner-selected active share revocation.
// No independent acceptance, cross-provider rollback floor, or journal ACK.
const crypto=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {confirmShareRevocationResult}=require('./cloud-app-ops');
// Shared physical UUID namespace and cap; encryption purpose still distinct.
// A UUID already consumed by another native receipt must never be reused.
const PREFIX='native-alert-receipt-v1:',LIMIT=512,MAX_ENVELOPE=2048;
const attempts=new WeakSet(),adapters=new WeakSet();
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const grant=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const link=x=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const receiptName=id=>PREFIX+id;
const validIntent=x=>exact(x,['version','operationId','shareId','configVersion','linkVersion'])&&x.version===1&&uuid(x.operationId)&&grant(x.shareId)&&grant(x.configVersion)&&link(x.linkVersion);
const rejected=()=>Error('Native share revoke receipt unconfirmed');
const capacity=()=>Object.assign(Error('Native share revoke receipt capacity reached'),{code:'NATIVE_SHARE_REVOKE_RECEIPT_CAPACITY'});
function keyBytes(value){
 if(typeof value!=='string')return null;
 let bytes;
 if(/^[a-f0-9]{64}$/.test(value))bytes=Buffer.from(value,'hex');
 else if(/^[A-Za-z0-9+/]{43}=$/.test(value)){bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value)return null;}
 return bytes?.length===32&&!bytes.equals(Buffer.alloc(32))?bytes:null;
}
function codec(secret){
 // Reuse the stable service secret as HKDF input only; distinct key+AAD
 // domain means alert/warning ciphertext cannot be admitted as share receipts.
 const key=crypto.hkdfSync('sha256',secret,'ytmr-native-share-revoke-receipt-v1','legacy-native-receipts',32);
 return {
  seal(body,name){
   const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(name));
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
   const cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAAD(Buffer.from(name));cipher.setAuthTag(bytes.subarray(-16));
   const plain=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]));
   const body=JSON.parse(plain);if(JSON.stringify(body)!==plain)throw rejected();return body;
  }
 };
}
const fields=['version','kind','scope','operationId','shareId','configVersion','linkVersion','priorDigest','effectDigest','provider','epoch','baseRevision','effectRevision','createdAt'];
function validBody(b,scope,request){
 return exact(b,fields)&&b.version===1&&b.kind==='legacy-native-ai-share-revoke'&&b.scope===scope&&
  ['operationId','shareId','configVersion','linkVersion'].every(k=>b[k]===request[k])&&hex(b.priorDigest)&&hex(b.effectDigest)&&
  ['Neon','Supabase'].includes(b.provider)&&dec(b.epoch)&&b.epoch!=='0'&&dec(b.baseRevision)&&dec(b.effectRevision)&&
  BigInt(b.effectRevision)===BigInt(b.baseRevision)+2n&&clock(b.createdAt);
}
function inspectHistoricalReceipt(key,name,raw){
 const material=keyBytes(key),id=typeof name==='string'&&name.startsWith(PREFIX)?name.slice(PREFIX.length):null;
 if(!material||!uuid(id))throw rejected();
 const value=canonicalJson(raw),body=codec(material).open(value,name);
 if(!body||!hex(body.scope)||body.operationId!==id)throw rejected();
 const intent=Object.fromEntries(['version','operationId','shareId','configVersion','linkVersion'].map(k=>[k,body[k]]));
 if(!validIntent(intent)||!validBody(body,body.scope,intent))throw rejected();
 return Object.freeze({kind:'ai-share-revoke',provider:body.provider,epoch:body.epoch,baseRevision:body.baseRevision,effectRevision:body.effectRevision,receiptDigest:sha(value)});
}
// The current retained tombstone is the exact same scoped native row as
// revokeShare(), including existing clearing semantics; never delete it.
const tombstone="slot IS NULL AND secret_hash IS NULL AND config='{}'::jsonb AND history='[]'::jsonb AND synced IS NULL AND requests=0 AND bytes=0 AND full_requests=0 AND change_requests=0 AND last_access IS NULL AND failures=0 AND streak=0 AND saved_bytes=0";
const snapshotDigest="encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex')";
const expectedDigest="encode(sha256(convert_to(jsonb_build_object('id',s.id,'room',s.room,'secret_hash',NULL::text,'slot',NULL::int,'config','{}'::jsonb,'history','[]'::jsonb,'synced',NULL::bigint,'requests',0,'bytes',0,'full_requests',0,'change_requests',0,'last_access',NULL::bigint,'failures',0,'streak',0,'saved_bytes',0)::text,'UTF8')),'hex')";
const revocation="slot=NULL,secret_hash=NULL,config='{}',history='[]',synced=NULL,requests=0,bytes=0,full_requests=0,change_requests=0,last_access=NULL,failures=0,streak=0,saved_bytes=0";
const receiptCount="(SELECT count(*) FROM (SELECT name FROM ytmr_private_config_v1 WHERE name LIKE '"+PREFIX+"%' LIMIT "+LIMIT+") n)";
function createNativeShareRevokeReceipts({router,key,now=Date.now,allowOrdinaryOnly=false}={}){
 const material=keyBytes(key);
 if(!require('./cloud-router').isNativeShareRevokeReceiptSource(router)||(!material&&allowOrdinaryOnly!==true)||typeof now!=='function')return null;
 const crypt=material?codec(material):null;
 async function run(scope,intent,{verifyOwner}={},mode){
  const ordinary=mode!=='native',readOnly=mode==='verify-ordinary',ordinaryUnavailable=mode==='ordinary-unavailable';
  if((!ordinary&&!crypt)||(ordinaryUnavailable&&crypt))throw rejected();
  if(!hex(scope)||!validIntent(intent)||typeof verifyOwner!=='function')throw rejected();
  const request=Object.freeze({...intent}),name=receiptName(request.operationId);
  const read=async q=>{
   // Row digest is computed on the database. This returns neither raw
   // document data nor the full secret hash; room and chosen grant only.
   const rows=await q("SELECT s.id,s.room,CASE WHEN s.id IS NULL THEN 'missing' WHEN "+tombstone+" THEN 'revoked' WHEN s.slot BETWEEN 0 AND 9 AND s.secret_hash~'^[a-f0-9]{64}$' AND jsonb_typeof(s.config)='object' AND s.config->>'source'=s.id AND s.config->>'mode' IN ('document','schedule') AND s.config->>'configVersion'~'^[a-f0-9]{32}$' AND jsonb_typeof(s.history)='array' THEN 'active' ELSE 'invalid' END AS state,"+
    "CASE WHEN s.id IS NOT NULL THEN "+snapshotDigest+" END AS row_digest,CASE WHEN s.id IS NOT NULL THEN "+expectedDigest+" END AS expected_digest,"+
    "CASE WHEN s.slot IS NOT NULL THEN s.config->>'configVersion' END AS config_version,CASE WHEN s.slot IS NOT NULL THEN left(s.secret_hash,24) END AS link_version,"+
    "r.name,CASE WHEN octet_length(r.data::text)<=$4::int THEN r.data::text END AS receipt,"+receiptCount+"::text AS receipt_count "+
    "FROM (SELECT 1) a LEFT JOIN ytmr_ai_shares_v1 s ON s.id=$1 AND s.room=$2 LEFT JOIN ytmr_private_config_v1 r ON r.name=$3",
    [request.shareId,scope,name,MAX_ENVELOPE]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['id','room','state','row_digest','expected_digest','config_version','link_version','name','receipt','receipt_count'])||
      !['missing','active','revoked','invalid'].includes(row.state)||
      !(row.state==='missing'?row.id===null&&row.room===null&&row.row_digest===null&&row.expected_digest===null&&row.config_version===null&&row.link_version===null:
        row.id===request.shareId&&row.room===scope&&hex(row.row_digest)&&hex(row.expected_digest))||
      row.state==='active'&&(!grant(row.config_version)||!link(row.link_version))||
      row.state==='revoked'&&(row.row_digest!==row.expected_digest||row.config_version!==null||row.link_version!==null)||
      !(row.name===null&&row.receipt===null||row.name===name&&typeof row.receipt==='string')||
      !dec(row.receipt_count)||BigInt(row.receipt_count)>BigInt(LIMIT))throw rejected();
   return row;
  };
  // This reports current guarded state, never an independent receipt or
  // historical mutation attribution. No new mutation is dispatched.
  const nonAdmission=(observed,revision)=>{
   if(observed.name!==null||!dec(revision))return null;
   const state=observed.state==='revoked'?'current_revoked':
    observed.state==='active'&&(observed.config_version!==request.configVersion||observed.link_version!==request.linkVersion)?'not_admitted_stale':
    readOnly&&observed.state==='active'?'ordinary_no_effect':null;
   if(!state)return null;
   return Object.freeze({outcome:state,...(state==='current_revoked'?{revoked:request.shareId}:{}),
    nativeRevocationState:Object.freeze({version:1,scope,...request,currentState:state==='current_revoked'?'revoked':'active',
     currentConfigVersion:observed.config_version,currentLinkVersion:observed.link_version,receiptAbsent:true,
     mutationDispatched:false,independentAcceptance:false,durableJournalAck:false})});
  };
  const confirmed=(observed,revision,plan=null)=>{
   if(readOnly&&!plan&&observed.state!=='revoked'){const state=nonAdmission(observed,revision);if(state)return state;}
   if(ordinary){
    // The explicit no-receipt path reports only the currently verified
    // immutable tombstone. It never states which earlier request did it.
    if(observed.name!==null||observed.state!=='revoked'||observed.id!==request.shareId||observed.room!==scope||!dec(revision)||
       plan&&(observed.row_digest!==plan.body.effectDigest||BigInt(revision)<BigInt(plan.body.effectRevision)))throw rejected();
    return Object.freeze({revoked:request.shareId,ordinaryRevocation:Object.freeze({version:1,kind:'legacy-ordinary-current-tombstone',
      operationId:request.operationId,shareId:request.shareId,configVersion:request.configVersion,linkVersion:request.linkVersion,
      currentTombstoneVerified:true,nativeReceipt:false,independentAcceptance:false,durableJournalAck:false})});
   }
   if(observed.name!==name||observed.state!=='revoked'||observed.id!==request.shareId||observed.room!==scope)throw rejected();
   const envelope=canonicalJson(observed.receipt),body=crypt.open(envelope,name);
   if(!validBody(body,scope,request)||!dec(revision)||BigInt(revision)<BigInt(body.effectRevision)||observed.row_digest!==body.effectDigest||
      plan&&(!exact(plan,['body','envelope'])||envelope!==plan.envelope||JSON.stringify(body)!==JSON.stringify(plan.body)))throw rejected();
   return Object.freeze({revoked:request.shareId,nativeReceipt:Object.freeze({version:1,kind:'legacy-native-only-ai-share-revoke',
      operationId:request.operationId,shareId:request.shareId,configVersion:request.configVersion,linkVersion:request.linkVersion,
      receiptDigest:sha(envelope),verified:true,independentAcceptance:false,durableJournalAck:false})});
  };
  const plan=(observed,fence)=>{
   if(observed.name!==null||observed.state!=='active'||observed.config_version!==request.configVersion||observed.link_version!==request.linkVersion)throw rejected();
   if(readOnly)throw rejected();
   if(ordinary){
    // Separate explicitly owner-confirmed standard revocation is allowed
    // only when the current guarded state independently proves aggregate
    // native capacity full and no receipt for this same operation.
    if(!ordinaryUnavailable&&BigInt(observed.receipt_count)!==BigInt(LIMIT))throw rejected();
   }else if(BigInt(observed.receipt_count)>=BigInt(LIMIT))throw capacity();
   const at=now();
   if(!clock(at)||!exact(fence,['provider','epoch','revision'])||!['Neon','Supabase'].includes(fence.provider)||
      !dec(fence.epoch)||!dec(fence.revision)||BigInt(fence.revision)>9223372036854775805n)throw rejected();
   const body={version:1,kind:'legacy-native-ai-share-revoke',scope,operationId:request.operationId,shareId:request.shareId,
      configVersion:request.configVersion,linkVersion:request.linkVersion,priorDigest:observed.row_digest,effectDigest:observed.expected_digest,
      provider:fence.provider,epoch:fence.epoch,baseRevision:fence.revision,effectRevision:String(BigInt(fence.revision)+(ordinary?1n:2n)),createdAt:at};
   return Object.freeze({body:Object.freeze(body),...(ordinary?{}:{envelope:crypt.seal(body,name)})});
  };
  const commit=async(q,p)=>{
   if(readOnly)throw rejected();
   if(ordinary){
    const rows=await q("UPDATE ytmr_ai_shares_v1 AS s SET "+revocation+
      " WHERE s.id=$1 AND s.room=$2 AND s.slot IS NOT NULL AND s.config->>'configVersion'=$3 AND left(s.secret_hash,24)=$4 AND "+snapshotDigest+"=$5 AND NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$6)  "+(ordinaryUnavailable?"":"AND "+receiptCount+"="+LIMIT)+
      " RETURNING id,room,CAST(CASE WHEN "+tombstone+" THEN 1 ELSE 0 END AS TEXT) AS revoked,"+snapshotDigest+" AS effect_digest",
      [request.shareId,scope,request.configVersion,request.linkVersion,p.body.priorDigest,name]);
    const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
    if(!exact(row,['id','room','revoked','effect_digest'])||
       !confirmShareRevocationResult([{id:row.id,room:row.room,revoked:row.revoked}],scope,request.shareId)||row.effect_digest!==p.body.effectDigest)throw rejected();
    return;
   }
   const rows=await q("WITH changed AS (UPDATE ytmr_ai_shares_v1 AS s SET "+revocation+
     " WHERE s.id=$1 AND s.room=$2 AND s.slot IS NOT NULL AND s.config->>'configVersion'=$3 AND left(s.secret_hash,24)=$4 AND "+snapshotDigest+"=$5 AND NOT EXISTS(SELECT 1 FROM ytmr_private_config_v1 WHERE name=$6) AND "+receiptCount+"<"+LIMIT+
     " RETURNING id,room,CAST(CASE WHEN "+tombstone+" THEN 1 ELSE 0 END AS TEXT) AS revoked,"+snapshotDigest+" AS effect_digest), "+
     "recorded AS (INSERT INTO ytmr_private_config_v1(name,data) SELECT $6,$7::jsonb FROM changed WHERE changed.revoked='1' AND changed.effect_digest=$8 RETURNING name,CAST(data AS TEXT) AS receipt) "+
     "SELECT changed.id,changed.room,changed.revoked,changed.effect_digest,recorded.name,recorded.receipt FROM changed CROSS JOIN recorded",
     [request.shareId,scope,request.configVersion,request.linkVersion,p.body.priorDigest,name,p.envelope,p.body.effectDigest]);
   const row=Array.isArray(rows)&&rows.length===1&&Object.hasOwn(rows,0)?rows[0]:null;
   if(!exact(row,['id','room','revoked','effect_digest','name','receipt'])||
      !confirmShareRevocationResult([{id:row.id,room:row.room,revoked:row.revoked}],scope,request.shareId)||
      row.effect_digest!==p.body.effectDigest||row.name!==name||typeof row.receipt!=='string'||canonicalJson(row.receipt)!==p.envelope)throw rejected();
  };
  const attempt=Object.freeze({read,confirmed,preflightConfirmed:nonAdmission,plan,commit,verifyOwner,onMutation:()=>{},...(readOnly?{readOnly:true}:{})});attempts.add(attempt);
  return router.writeNativeShareRevokeReceipt(attempt);
 }
 const value=Object.freeze({apply:(scope,intent,context)=>run(scope,intent,context,'native'),ordinaryAfterCapacity:(scope,intent,context)=>run(scope,intent,context,'ordinary'),ordinaryUnavailable:(scope,intent,context)=>run(scope,intent,context,'ordinary-unavailable'),verifyOrdinary:(scope,intent,context)=>run(scope,intent,context,'verify-ordinary'),available:()=>!!crypt&&router.nativeAlertReceiptAvailable()===true,ordinaryUnavailableAvailable:()=>!crypt&&router.nativeAlertReceiptAvailable()===true});adapters.add(value);return value;
}
module.exports={inspectHistoricalReceipt,createNativeShareRevokeReceipts,isNativeShareRevokeReceiptAttempt:x=>attempts.has(x),isNativeShareRevokeReceipts:x=>adapters.has(x),validIntent,receiptName,LIMIT};
