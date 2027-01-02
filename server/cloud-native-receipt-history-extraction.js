'use strict';
// Fixed bounded read inside an ALREADY held current sealed legacy owner
// native PG transaction. Never open a connection, select a standby, wake a
// provider, run a scan, repair witness state, stage an archive or grant ACK.
const postgres=require('./cloud-postgres');
const {prepareReceiptHistory}=require('./cloud-native-receipt-history-candidate');
const {HOT_PREFIX,MAX_ENTRIES,MAX_HOT}=require('./cloud-native-receipt-archive-codec');
const captures=new WeakSet(),currentGuards=new WeakMap();
const fail=()=>Object.assign(Error('Guarded native receipt capture unconfirmed'),{code:'NATIVE_RECEIPT_CAPTURE_UNCONFIRMED'});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,fields)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const validName=x=>typeof x==='string'&&x.startsWith(HOT_PREFIX)&&/^[a-f0-9]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(x.slice(HOT_PREFIX.length));
const sealFields=['source','epoch','cursor','digest','verifiedAt','tables'];
function pinOf(proof){
 if(!exact(proof,sealFields)||!['Neon','Supabase'].includes(proof.source)||!dec(proof.epoch)||proof.epoch==='0'||
    !dec(proof.cursor)||!hex(proof.digest)||!Number.isSafeInteger(proof.verifiedAt)||proof.verifiedAt<=0||proof.tables!==18)throw fail();
 return Object.freeze({...proof});
}
function sameSeal(live,p){
 return live?.ready===true&&live.source===p.source&&Number.isSafeInteger(live.epoch)&&String(live.epoch)===p.epoch&&
  live.cursor===p.cursor&&live.digest===p.digest&&live.verifiedAt===p.verifiedAt&&live.tables===p.tables;
}
function receiptKeyOK(key){
 if(typeof key!=='string')return false;
 if(/^[0-9a-f]{64}$/.test(key))return key!=='0'.repeat(64);
 if(!/^[A-Za-z0-9+/]{43}=$/.test(key))return false;
 const bytes=Buffer.from(key,'base64');
 return bytes.length===32&&bytes.toString('base64')===key&&!bytes.equals(Buffer.alloc(32));
}
function namesOf(input){
 if(!Array.isArray(input)||!input.length||input.length>MAX_ENTRIES||
   !Array.from({length:input.length},(_,i)=>Object.hasOwn(input,i)&&validName(input[i])).every(Boolean)||
   new Set(input).size!==input.length)throw fail();
 return Object.freeze([...input].sort());
}
const lookup="SELECT name,CASE WHEN octet_length(data::text)<=$2::int THEN data::text END AS raw FROM ytmr_private_config_v1 WHERE name=ANY($1::text[]) ORDER BY name COLLATE \"C\"";
// The exact current proof and isCurrentSeal closure belong to the serialized
// router's existing verified state. No public/client-supplied proof or raw
// query path may invoke this function. readWitnessReadOnly and raw digest
// observation must be the existing primary-only legacy ledger methods;
// missing metadata/primary proof blocks this optional read rather than
// calling the normal witness no-op UPDATE fallback.
async function captureGuardedNativeReceiptHistory({endpoint,query,expectedSeal,isCurrentSeal,readWitnessReadOnly,
 observedSealedDigest,budget,receiptKey,archiveKey,namespace,names:requested}={}){
 try{
  const seal=pinOf(expectedSeal),names=namesOf(requested),resourceDigest=postgres.endpointResourceDigest(endpoint);
  if(!postgres.isEndpoint(endpoint)||endpoint.name!==seal.source||!hex(resourceDigest)||
     !postgres.ownsActiveQuery(endpoint,query)||![isCurrentSeal,readWitnessReadOnly,observedSealedDigest,budget].every(f=>typeof f==='function')||
     !receiptKeyOK(receiptKey)||!Buffer.isBuffer(archiveKey)||archiveKey.length!==32||archiveKey.equals(Buffer.alloc(32))||!hex(namespace))throw fail();
  // The exact already-issued seal object—not a newly reconstructed clone—
  // remains tied to the router; the frozen copy is for field comparisons.
  const current=()=>{
   if(!postgres.ownsActiveQuery(endpoint,query)||isCurrentSeal(expectedSeal)!==true||budget()!==true)throw fail();
  };
  const q=async(sql,params=[])=>{current();const result=await query(sql,params);current();return result;};
  const checkGuard=async()=>{
   const row=await postgres.guard(q);
   if(row.phase!=='frozen'||String(row.epoch)!==seal.epoch||row.revision!==seal.cursor||row.digest!==seal.digest)throw fail();
  };
  const readAuthority=async()=>{
   current();const live=await readWitnessReadOnly();current();
   if(!sameSeal(live,seal))throw fail();
   const rawDigest=observedSealedDigest(live);
   if(!hex(rawDigest))throw fail();
   return rawDigest;
  };
  await checkGuard();
  const authorityDigest=await readAuthority();
  // Bounded exact UUID lookups, with server-side size guard. No prefix LIKE,
  // discovery, missing-row reconstruction, full scan or receipt count probe.
  const rows=await q(lookup,[[...names],MAX_HOT]);
  if(!Array.isArray(rows)||rows.length!==names.length)throw fail();
  const entries=[];
  for(let i=0;i<names.length;i++){
   const row=Object.hasOwn(rows,i)?rows[i]:null;
   if(!exact(row,['name','raw'])||row.name!==names[i]||typeof row.raw!=='string'||Buffer.byteLength(row.raw)>MAX_HOT)throw fail();
   entries.push(Object.freeze({name:row.name,raw:row.raw}));
  }
  await checkGuard();
  if(await readAuthority()!==authorityDigest)throw fail();
  current();
  const checkpoint=Object.freeze({owner:seal.source,resourceDigest,authorityDigest,epoch:seal.epoch,revision:seal.cursor,digest:seal.digest});
  // Reuse purpose-bound historical receipt authentication and overlap
  // rejection. Exact source capture is not independent journal acceptance,
  // proof of history completeness, publication authority or cap admission.
  const candidate=prepareReceiptHistory({receiptKey,archiveKey,namespace,checkpoint,entries});
  current();
  const captured=Object.freeze({status:'captured_guarded_legacy_receipt_candidate',checkpoint,candidate,
   independentAcceptance:false,publicationAuthorized:false,pruneAllowed:false,applicationAck:false,productionEligible:false});
  captures.add(captured);return captured;
 }catch{throw fail();}
}
// Only the actual serialized router binds its captured exact prior state
// to this postcapture *local* guard. It is not a fresh provider or lease
// observation, and cannot establish cross-provider currentness at commit.
function bindGuardedNativeReceiptCurrent(captured,current){
 if(!captures.has(captured)||currentGuards.has(captured)||typeof current!=='function'||current()!==true)throw fail();
 currentGuards.set(captured,current);return captured;
}
function isGuardedNativeReceiptCurrent(captured){
 try{return captures.has(captured)&&currentGuards.get(captured)?.()===true;}catch{return false;}
}
module.exports={captureGuardedNativeReceiptHistory,isGuardedNativeReceiptHistory:x=>captures.has(x),bindGuardedNativeReceiptCurrent,isGuardedNativeReceiptCurrent};
