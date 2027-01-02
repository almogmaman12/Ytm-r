'use strict';
// Immutable native-receipt archive value codec + read-only resolver. No DDL,
// writes, hot-count policy, compaction, election, retention admission, or ACK.
// All original UUID keys stay occupied when a future qualified migration
// stores a pointer. Caller MUST still decode the original purpose-bound
// receipt and verify its operation/current row as before.
const crypto=require('node:crypto');
const {codec}=require('./cloud-archive-codec');
const {canonicalJson}=require('./cloud-portable');
const HOT_PREFIX='native-alert-receipt-v1:',SEGMENT_PREFIX='native-receipt-archive-segment-v1:',PUBLICATION_PREFIX='native-receipt-archive-publication-v1:';
const MAX_HOT=2048,MAX_POINTER=1024,MAX_SEGMENT=128*1024,MAX_ENTRIES=32,MAX_PUBLICATION=8192;
const publicationVerifiers=new WeakSet();
const providers=['Neon','Supabase','Cloudflare D1','Turso'];
const keyName=x=>typeof x==='string'&&new RegExp('^'+HOT_PREFIX+'[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$').test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const sha=x=>crypto.createHash('sha256').update(x,'utf8').digest('hex');
const fail=()=>Error('Native receipt archive unconfirmed');
const canonical=(x,max)=>{try{if(typeof x!=='string'||Buffer.byteLength(x)>max)throw fail();return canonicalJson(x);}catch{throw fail();}};
const b64=(x,max)=>typeof x==='string'&&x.length>=40&&x.length<=max&&Buffer.from(x,'base64').toString('base64')===x;
const checkpointFields=['owner','resourceDigest','authorityDigest','epoch','revision','digest'];
const pick=(x,fields)=>Object.freeze(Object.fromEntries(fields.map(k=>[k,x[k]])));
function checkpointOK(x){
 if(!exact(x,checkpointFields)||!providers.includes(x.owner)||![x.resourceDigest,x.authorityDigest,x.digest].every(hex)||!dec(x.epoch)||x.epoch==='0'||!dec(x.revision))throw fail();
 return pick(x,checkpointFields);
}
function hotValue(raw){
 const value=canonical(raw,MAX_HOT),v=JSON.parse(value);
 if(!exact(v,['version','ciphertext'])||v.version!==1||!b64(v.ciphertext,MAX_HOT))throw fail();
 return value;
}
const pointerFields=['version','kind','namespace','segmentName','receiptDigest','mac'];
const segmentFields=['version','kind','namespace','checkpoint','entriesDigest','ciphertext'];
const segmentKey=x=>typeof x==='string'&&x.startsWith(SEGMENT_PREFIX)&&hex(x.slice(SEGMENT_PREFIX.length));
const publicationName=segment=>{if(!segmentKey(segment))throw fail();return PUBLICATION_PREFIX+segment.slice(SEGMENT_PREFIX.length);};
const same=(a,b)=>canonicalJson(JSON.stringify(a))===canonicalJson(JSON.stringify(b));
const limited=async(fn,ms=5000)=>{const controller=new AbortController();let timer;try{return await Promise.race([Promise.resolve().then(()=>fn(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail());},ms);})]);}finally{clearTimeout(timer);controller.abort();}};
// A signature alone is not immutable publication authority. The host must
// independently pin the same retained publication/floor and exact resource
// readback proof, and preserve that proof for the sole-survivor recovery.
// Historical signatures need not be fresh, but cannot be issued in future.
function createArchivePublicationVerifier({namespace,verificationKey,verificationKeyDigest,readPublication,verifyRetained,now=Date.now}={}){
 if(!hex(namespace)||!hex(verificationKeyDigest)||![readPublication,verifyRetained,now].every(fn=>typeof fn==='function'))throw fail();
 let key;try{key=crypto.createPublicKey(verificationKey);}catch{throw fail();}
 if(key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==verificationKey||crypto.createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')!==verificationKeyDigest)throw fail();
 const fields=['version','kind','namespace','checkpoint','stagedCheckpoint','segmentName','entriesDigest','pointerSetDigest','verificationKeyDigest','copies','issuedAt'];
 const copyFields=['provider','resourceDigest','checkpointDigest','segmentName','readbackEvidenceDigest'];
 async function verifyPublished(binding,{signal}={}){
  if(binding?.namespace!==namespace)throw fail();
  const envelope=await readPublication(publicationName(binding.segmentName),{signal,maxBytes:MAX_PUBLICATION});
  if(!exact(envelope,['body','signature'])||typeof envelope.body!=='string'||Buffer.byteLength(envelope.body)>MAX_PUBLICATION||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw fail();
  const raw=canonical(envelope.body,MAX_PUBLICATION);if(raw!==envelope.body)throw fail();
  const p=JSON.parse(raw),signature=Buffer.from(envelope.signature,'base64url'),at=now();
  if(signature.length!==64||signature.toString('base64url')!==envelope.signature||!crypto.verify(null,Buffer.from(raw),key,signature)||
   !exact(p,fields)||p.version!==1||p.kind!=='native-receipt-archive-publication-v1'||p.namespace!==namespace||p.verificationKeyDigest!==verificationKeyDigest||
   p.segmentName!==binding.segmentName||p.entriesDigest!==binding.entriesDigest||p.pointerSetDigest!==binding.pointerSetDigest||!same(checkpointOK(p.checkpoint),binding.checkpoint)||
   !Number.isSafeInteger(p.issuedAt)||p.issuedAt<=0||!Number.isSafeInteger(at)||p.issuedAt>at||!Array.isArray(p.copies)||p.copies.length<2||p.copies.length>4)throw fail();
  // The stage inserts the segment while keeping every original hot row.
  // This is a later verified checkpoint than the source receipt capture.
  const staged=checkpointOK(p.stagedCheckpoint);
  if(!['owner','resourceDigest','authorityDigest','epoch'].every(k=>staged[k]===binding.checkpoint[k])||
    BigInt(staged.revision)<=BigInt(binding.checkpoint.revision)||staged.digest===binding.checkpoint.digest)throw fail();
  for(const copy of p.copies){
   if(!exact(copy,copyFields)||!providers.includes(copy.provider)||!hex(copy.resourceDigest)||!hex(copy.checkpointDigest)||copy.checkpointDigest!==staged.digest||copy.segmentName!==binding.segmentName||!hex(copy.readbackEvidenceDigest))throw fail();
  }
  if(new Set(p.copies.map(x=>x.provider)).size!==p.copies.length||new Set(p.copies.map(x=>x.resourceDigest)).size!==p.copies.length||new Set(p.copies.map(x=>x.readbackEvidenceDigest)).size!==p.copies.length||
    !p.copies.some(x=>x.provider===binding.checkpoint.owner&&x.resourceDigest===binding.checkpoint.resourceDigest))throw fail();
  // Only a separately trusted host can prove this exact signed publication
  // remains the durable/immutable binding for the UUID key. It must not
  // simply return true because the signature or an encrypted backup exists.
  const request=Object.freeze({...binding,publicationName:publicationName(binding.segmentName),publicationDigest:sha(canonicalJson(JSON.stringify(envelope))),stagedCheckpoint:staged,verificationKeyDigest});
  if(await verifyRetained(request,{signal})!==true)return false;
  return true;
 }
 publicationVerifiers.add(verifyPublished);return verifyPublished;
}

function createNativeReceiptArchiveCodec({key,namespace}={}){
 if(!Buffer.isBuffer(key)||key.length!==32||key.every(x=>x===0)||!hex(namespace))throw fail();
 const material=Buffer.from(crypto.hkdfSync('sha256',key,namespace,'ytmr-native-receipt-archive-v1',32));
 const cipher=codec(Buffer.from(crypto.hkdfSync('sha256',material,namespace,'receipt-segment-aead',32)));
 const pointerKey=crypto.hkdfSync('sha256',material,namespace,'receipt-pointer-mac',32);
 const pointerMac=(name,p)=>crypto.createHmac('sha256',pointerKey).update(JSON.stringify(['ytmr-native-receipt-pointer-auth-v1',name,p.namespace,p.segmentName,p.receiptDigest]),'utf8').digest('hex');
 const aad=(cp,digest)=>JSON.stringify(['ytmr-native-receipt-archive-segment-aad-v1',namespace,cp,digest]);
 function normalizeEntries(input){
  if(!Array.isArray(input)||!input.length||input.length>MAX_ENTRIES)throw fail();
  const entries=[];
  for(let i=0;i<input.length;i++){
   const entry=Object.hasOwn(input,i)?input[i]:null;
   if(!exact(entry,['name','raw'])||!keyName(entry.name))throw fail();
   entries.push(Object.freeze({name:entry.name,raw:hotValue(entry.raw)}));
  }
  entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  if(new Set(entries.map(x=>x.name)).size!==entries.length)throw fail();
  return Object.freeze(entries);
 }
 function pointersFor(name,items){
  const pointers=Object.freeze(items.map(entry=>{
   const p={version:2,kind:'native-receipt-archive-pointer-v1',namespace,segmentName:name,receiptDigest:sha(entry.raw)};
   const value=canonicalJson(JSON.stringify({...p,mac:pointerMac(entry.name,p)}));
   if(Buffer.byteLength(value)>MAX_POINTER)throw fail();
   return Object.freeze({name:entry.name,raw:value,expectedOriginalDigest:p.receiptDigest});
  }));
  const pointerSetDigest=sha(JSON.stringify(pointers.map(p=>[p.name,sha(p.raw),p.expectedOriginalDigest])));
  return {pointers,pointerSetDigest};
 }
 function buildSegment({checkpoint,entries}){
  // This only proposes a segment. A trusted future publisher must verify
  // exact active owner, predecessor and ORIGINAL receipt semantics before
  // publishing, then independently prove durable copies at the same head.
  const cp=checkpointOK(checkpoint),items=normalizeEntries(entries),plain=JSON.stringify(items),entriesDigest=sha(plain);
  const raw=canonicalJson(JSON.stringify({version:1,kind:'native-receipt-archive-segment-v1',namespace,checkpoint:cp,entriesDigest,ciphertext:cipher.seal(plain,aad(cp,entriesDigest))}));
  if(Buffer.byteLength(raw)>MAX_SEGMENT)throw fail();
  const name=SEGMENT_PREFIX+sha(raw),{pointers,pointerSetDigest}=pointersFor(name,items);
  return Object.freeze({name,raw,checkpoint:cp,entriesDigest,pointers,pointerSetDigest,productionEligible:false,pruneAllowed:false});
 }
 function parsePointer(name,raw){
  if(!keyName(name))throw fail();
  const value=canonical(raw,MAX_POINTER),p=JSON.parse(value);
  if(!exact(p,pointerFields)||p.version!==2||p.kind!=='native-receipt-archive-pointer-v1'||p.namespace!==namespace||!segmentKey(p.segmentName)||!hex(p.receiptDigest)||!hex(p.mac))throw fail();
  if(!crypto.timingSafeEqual(Buffer.from(p.mac,'hex'),Buffer.from(pointerMac(name,p),'hex')))throw fail();
  return Object.freeze({...p,pointerDigest:sha(value)});
 }
 function openSegment(name,raw){
  if(!segmentKey(name))throw fail();
  const value=canonical(raw,MAX_SEGMENT),s=JSON.parse(value);
  if(name!==SEGMENT_PREFIX+sha(value)||!exact(s,segmentFields)||s.version!==1||s.kind!=='native-receipt-archive-segment-v1'||s.namespace!==namespace||!hex(s.entriesDigest)||!b64(s.ciphertext,MAX_SEGMENT))throw fail();
  const cp=checkpointOK(s.checkpoint);let plain;
  try{plain=new TextDecoder('utf-8',{fatal:true}).decode(cipher.open(s.ciphertext,aad(cp,s.entriesDigest)));}catch{throw fail();}
  if(Buffer.byteLength(plain)>MAX_SEGMENT||sha(plain)!==s.entriesDigest)throw fail();
  let entries;try{entries=normalizeEntries(JSON.parse(plain));}catch{throw fail();}
  if(JSON.stringify(entries)!==plain)throw fail();
  return Object.freeze({name,checkpoint:cp,entriesDigest:s.entriesDigest,entries,pointerSetDigest:pointersFor(name,entries).pointerSetDigest});
 }
 async function resolve({name,raw,readSegment,verifyPublished,budget}){
  // null is authoritative absence ONLY if supplied by the exact guarded
  // original UUID lookup. Never substitute it for an unavailable segment,
  // malformed pointer, expired/quota-blocked or unverified archive proof.
  if(!keyName(name))throw fail();
  if(raw===null)return Object.freeze({status:'absent',raw:null});
  const value=canonical(raw,MAX_HOT),v=JSON.parse(value);
  if(v?.version===1)return Object.freeze({status:'hot',raw:hotValue(value)});
  const p=parsePointer(name,value);
  if(!publicationVerifiers.has(verifyPublished)||![readSegment,budget].every(x=>typeof x==='function')||budget()!==true)throw fail();
  const segmentRaw=await limited(signal=>readSegment(p.segmentName,{signal,maxBytes:MAX_SEGMENT}));
  if(budget()!==true)throw fail();
  const segment=openSegment(p.segmentName,segmentRaw),entry=segment.entries.find(x=>x.name===name);
  if(!entry||sha(entry.raw)!==p.receiptDigest)throw fail();
  // Verify the exact immutable publication/readback evidence, not merely an
  // AEAD-valid segment. A second valid segment/key for the same UUID cannot
  // be substituted for the independently retained binding. The callback may
  // verify already retained local signed evidence, but must not infer the
  // proof from this pointer itself or call an unqualified mutable provider.
  const binding=Object.freeze({namespace,checkpoint:segment.checkpoint,segmentName:segment.name,entriesDigest:segment.entriesDigest,pointerSetDigest:segment.pointerSetDigest,
   pointerName:name,pointerDigest:p.pointerDigest,receiptDigest:p.receiptDigest});
  if(await limited(signal=>verifyPublished(binding,{signal}))!==true||budget()!==true)throw fail();
  return Object.freeze({status:'archived',raw:entry.raw,binding,applicationAck:false});
 }
 return Object.freeze({buildSegment,openSegment,parsePointer,resolve,productionEligible:false,pruneAllowed:false});
}
module.exports={createNativeReceiptArchiveCodec,createArchivePublicationVerifier,HOT_PREFIX,SEGMENT_PREFIX,PUBLICATION_PREFIX,publicationName,MAX_HOT,MAX_POINTER,MAX_SEGMENT,MAX_ENTRIES};
