// Local synthetic, closed V3 preference decision/receipt codecs. Deliberately
// separate from all legacy typed histories and from any application route.
// Retained keys, seed inventory and external pin are mandatory fixture inputs;
// this proves an exact bounded history, not distributed durability/election.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
const {schemas,schemaVersion,canonicalRow,canonicalJson}=portable;
const names=Object.keys(schemas).sort(),table='ytmr_ops_prefs_v1',receiptTable='ytmr_private_config_v1';
const LIMIT=1024*1024,MAX_HISTORY=4*LIMIT,MAX=9223372036854775807n;
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const plain=(x,limit=LIMIT)=>{const raw=JSON.stringify(x);if(typeof raw!=='string'||Buffer.byteLength(raw)>limit)throw Error('V3 preference capacity');return JSON.parse(raw);};
const keyOf=(n,v)=>JSON.stringify(Object.fromEntries(schemas[n].keys.map(k=>[k,v[k]])));
const fingerprint=x=>sha(JSON.stringify(x));
const bad=()=>Error('V3 preference evidence unconfirmed');
const keyValid=x=>Buffer.isBuffer(x)&&x.length===32;
const cpValid=x=>exact(x,['revision','digest','schema','tables'])&&dec(x.revision)&&hex(x.digest)&&x.schema===schemaVersion&&x.tables===names.length;
const pinValid=x=>exact(x,['sequence','receipt','recordDigest','decisionDigest'])&&Number.isSafeInteger(x.sequence)&&x.sequence>=0&&x.sequence<=2&&[x.receipt,x.recordDigest,x.decisionDigest].every(hex);
const equalHash=(a,b)=>hex(a)&&hex(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const mac=(key,body)=>createHmac('sha256',key).update(JSON.stringify(body)).digest('hex');
export const compoundPreferenceContract='v3-native-tx-predecided-alert-read-receipt-fixture-v1';
// New explicit history model: never reinterpret or reseal the old alert-only
// accepted ciphertext/head under a mixed effect. Both effects still use the
// same single native UPDATE + immutable receipt INSERT + +1 transaction.
export const mixedPreferenceContract='v3-native-tx-predecided-mixed-preferences-receipt-fixture-v1';
const v3ReceiptPrefixes=['v3-alert-read-receipt-fixture:','v3-mixed-alert-read-receipt-fixture:','v3-mixed-warning-enable-receipt-fixture:'];
const warningCategories=['quota','provider','sync','routing','backup'];
function inventory(rows){
 const digests={};let count=0,bytes=0;
 for(const n of names){
  const m=rows.get(n);if(!(m instanceof Map))throw bad();
  const pairs=[];
  for(const [k,v] of m){
   const canonical=canonicalRow(n,v);const enc=JSON.stringify(canonical);
   if(!eq(canonical,v)||k!==keyOf(n,v)||++count>256||(bytes+=Buffer.byteLength(enc))>LIMIT)throw bad();
   pairs.push([k,sha(enc)]);
  }
  digests[n]=sha(JSON.stringify(pairs.sort(([a],[b])=>a<b?-1:a>b?1:0)));
 }
 return {digest:fingerprint([schemaVersion,digests]),count};
}
function fromSeed(seed){
 if(!seed||typeof seed!=='object'||Array.isArray(seed)||Object.keys(seed).some(n=>!names.includes(n)))throw bad();
 const rows=new Map();
 for(const n of names){
  const raw=Object.hasOwn(seed,n)?seed[n]:[],m=new Map();if(!Array.isArray(raw)||raw.length>256)throw bad();
  for(const [i,v] of raw.entries()){
   if(!Object.hasOwn(raw,i))throw bad();const c=canonicalRow(n,v),k=keyOf(n,c);
   if(m.has(k))throw bad();m.set(k,c);
  }
  rows.set(n,m);
 }
 inventory(rows);return rows;
}
const checkpoint=(rows,revision)=>({revision,digest:inventory(rows).digest,schema:schemaVersion,tables:names.length});
// For a caller-retained synthetic seed only, not a source acquisition API.
export function v3PreferenceFixtureSeedCheckpoint(seed,revision){
 if(!dec(revision))throw bad();return checkpoint(fromSeed(plain(seed)),revision);
}
function prefs(raw){
 const p=JSON.parse(raw),fields=['readAt','push','documents','calendar'];
 if((!exact(p,fields)&&!exact(p,[...fields,'cloud']))||!clock(p.readAt)||fields.slice(1).some(k=>typeof p[k]!=='boolean')||
  (Object.hasOwn(p,'cloud')&&(!exact(p.cloud,['quota','provider','sync','routing','backup'])||Object.values(p.cloud).some(v=>typeof v!=='boolean')))||
  canonicalJson(JSON.stringify(p))!==raw)throw bad();
 return p;
}
function validClaim(c){
 return exact(c,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpoint'])&&[c.namespace,c.migrationId,c.transferId].every(hex)&&
  ['Neon','Supabase'].includes(c.target)&&dec(c.epoch)&&dec(c.priorEpoch)&&BigInt(c.epoch)===BigInt(c.priorEpoch)+1n&&cpValid(c.checkpoint);
}
export function v3PreferenceFixtureOwnerMac(secret,challenge){
 if(!keyValid(secret)||![compoundPreferenceContract,mixedPreferenceContract].includes(challenge?.contract))throw bad();
 return mac(secret,[challenge.contract,'owner-challenge',challenge]);
}
export function createV3PreferenceJournalFixture({mode,claim:inputClaim,scope,owner,seed:inputSeed,seedFloor:inputFloor,key,receiptKey,effectMode='alert-only-v1'}={}){
 if(mode!=='fixture'||!['alert-only-v1','mixed-preferences-v1'].includes(effectMode)||!keyValid(key)||!keyValid(receiptKey)||key.equals(receiptKey)||![scope,owner].every(hex)||scope===owner)throw bad();
 const mixed=effectMode==='mixed-preferences-v1',contract=mixed?mixedPreferenceContract:compoundPreferenceContract;
 const claim=plain(inputClaim),seed=plain(inputSeed),floor=plain(inputFloor);
 if(!validClaim(claim)||![claim.namespace,claim.migrationId,claim.transferId,scope,owner].every(hex)||
  !cpValid(floor)||BigInt(floor.revision)<BigInt(claim.checkpoint.revision)||!eq(v3PreferenceFixtureSeedCheckpoint(seed,floor.revision),floor))throw bad();
 // Do not silently mint a fresh journal genesis over earlier V3 receipts.
 // Cross-generation recovery needs separately authenticated retained lineage.
 if([...fromSeed(seed).get(receiptTable).values()].some(r=>v3ReceiptPrefixes.some(prefix=>r.name.startsWith(prefix))))throw bad();
 const encryption=manager.codec(Buffer.from(key)),secret=Buffer.from(receiptKey);
 const binding={contract:contract,version:1,claim,scope,owner,floor},bindingDigest=fingerprint(binding);
 const seedDecision=fingerprint([contract,'seed-decision',bindingDigest,floor]);
 const seedRecord=fingerprint([contract,'seed-record',bindingDigest,floor]);
 const seedPin=Object.freeze({sequence:0,receipt:mac(secret,[contract,'genesis',bindingDigest,seedDecision,seedRecord]),recordDigest:seedRecord,decisionDigest:seedDecision});
 function operation(op){
  const core=['operationId','reservationId','scope','owner','expectedDigest'],type=mixed?op?.type:'alert-mark-read';
  const warning=mixed&&type==='cloud-warning-enable';
  if(type!=='alert-mark-read'&&!warning)throw bad();
  const ks=[...(mixed?['type']:[]),...core,...(warning?['category','enabled','at']:['readAt']),'digest'];
  if(!exact(op,ks)||!id(op.operationId)||!id(op.reservationId)||op.operationId===op.reservationId||op.scope!==scope||op.owner!==owner||!hex(op.expectedDigest)||
    (warning?(!warningCategories.includes(op.category)||op.enabled!==true||!clock(op.at)||op.at===0):(!clock(op.readAt)||op.readAt===0)))throw bad();
  const unsigned=Object.fromEntries(ks.slice(0,-1).map(k=>[k,op[k]]));
  if(op.digest!==fingerprint([contract,'operation',bindingDigest,unsigned]))throw bad();
  return {...unsigned,digest:op.digest};
 }
 function derive(state,input){
  const op=operation(input),prior=state.pin;
  if(BigInt(state.proof.revision)>=MAX||state.ids.has(op.operationId)||state.ids.has(op.reservationId))throw bad();
  const rows=new Map([...state.rows].map(([n,m])=>[n,new Map(m)])),m=rows.get(table),r=rows.get(receiptTable);
  const type=mixed?op.type:'alert-mark-read',warning=type==='cloud-warning-enable';
  const prefix=mixed?(warning?v3ReceiptPrefixes[2]:v3ReceiptPrefixes[1]):v3ReceiptPrefixes[0];
  const before=m.get(JSON.stringify({scope})),name=prefix+op.operationId;
  if(!before||sha(before.data)!==op.expectedDigest||r.has(JSON.stringify({name})))throw bad();
  for(const prefix of ['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:','ai-share-revoke-fixture:','listening-youtube-disable-fixture:','ai-schedule-snapshot-fixture:','ops-metric-refresh-fixture:','companion-backup-refresh-fixture:'])
   for(const used of [op.operationId,op.reservationId])if(r.has(JSON.stringify({name:prefix+used})))throw bad();
  const p=prefs(before.data);
  // No arbitrary preference patch: a warning only flips one known existing
  // category from false to true; no push, history, other category or readAt
  // change. Missing cloud maps and already-enabled categories are conflicts.
  if(warning?(!Object.hasOwn(p,'cloud')||p.cloud[op.category]!==false):op.readAt<=p.readAt)throw bad();
  const nextPreference=warning?{...p,cloud:{...p.cloud,[op.category]:true}}:{...p,readAt:op.readAt};
  const after=canonicalRow(table,{scope,data:JSON.stringify(nextPreference)}),revision=String(BigInt(state.proof.revision)+1n);
  const receipt=canonicalRow(receiptTable,{name,data:JSON.stringify({contract:contract,...(mixed?{type}:{}),bindingDigest,operationId:op.operationId,
   reservationId:op.reservationId,scope,owner,requestDigest:op.digest,priorReceipt:prior.receipt,priorDecisionDigest:prior.decisionDigest,
   priorRecordDigest:prior.recordDigest,base:state.proof,revision,resultDigest:fingerprint(after)})});
  m.set(keyOf(table,after),after);r.set(keyOf(receiptTable,receipt),receipt);
  const proof=checkpoint(rows,revision),decision={contract:contract,bindingDigest,sequence:prior.sequence+1,predecessor:prior,
   claim,operation:op,base:state.proof,proof,effect:{before,after,receipt,receiptDigest:fingerprint(receipt)}};
  return {decision,rows,proof,ids:new Set([...state.ids,op.operationId,op.reservationId])};
 }
 const context=(sequence,prior)=>contract+':'+bindingDigest+':'+sequence+':'+prior.receipt;
 const authenticate=e=>mac(secret,[contract,'accepted',bindingDigest,e.sequence,e.previousReceipt,e.recordDigest,e.decisionDigest]);
 const head=e=>({sequence:e.sequence,receipt:e.receipt,recordDigest:e.recordDigest,decisionDigest:e.decisionDigest});
 function decode(entries){
  if(!Array.isArray(entries)||entries.length>2)throw bad();
  let state={rows:fromSeed(seed),proof:floor,pin:seedPin,ids:new Set(),decision:null};
  for(const [i,e] of entries.entries()){
   if(!Object.hasOwn(entries,i)||!exact(e,['sequence','previousReceipt','cipher','recordDigest','decisionDigest','receipt'])||e.sequence!==i+1||
    e.previousReceipt!==state.pin.receipt||typeof e.cipher!=='string'||e.cipher.length>Math.ceil(LIMIT*4/3)+64||
    Buffer.from(e.cipher,'base64').toString('base64')!==e.cipher||e.recordDigest!==sha(e.cipher)||
    !hex(e.decisionDigest)||!equalHash(e.receipt,authenticate(e)))throw bad();
   const raw=encryption.open(e.cipher,context(e.sequence,state.pin)).toString('utf8');
   if(Buffer.byteLength(raw)>LIMIT)throw bad();
   const d=JSON.parse(raw),next=derive(state,d.operation);
   if(JSON.stringify(next.decision)!==raw||e.decisionDigest!==fingerprint(d))throw bad();
   state={...next,pin:head(e)};
  }
  return state;
 }
 // Test-only issuer (native PG uses verify alone; no method mints a write grant).
 function append(entries,input){
  const rawEntries=plain(entries,MAX_HISTORY);if(!Array.isArray(rawEntries)||rawEntries.length>=2)throw bad();
  const prior=decode(rawEntries),next=derive(prior,plain(input)),sequence=prior.pin.sequence+1;
  const raw=JSON.stringify(next.decision);if(Buffer.byteLength(raw)>LIMIT)throw bad();
  const cipher=encryption.seal(raw,context(sequence,prior.pin));
  const entry={sequence,previousReceipt:prior.pin.receipt,cipher,recordDigest:sha(cipher),decisionDigest:fingerprint(next.decision)};
  entry.receipt=authenticate(entry);
  return {entry,pin:head(entry),decision:plain(next.decision)};
 }
 let retained=seedPin;
 function verify(entries,pin){
  const pinned=plain(pin),rawEntries=plain(entries,MAX_HISTORY);
  if(!pinValid(pinned)||pinned.sequence===0)throw bad();
  const state=decode(rawEntries);
  if(!eq(state.pin,pinned)||!state.decision||retained.sequence>state.pin.sequence||
   !eq(retained,retained.sequence?head(rawEntries[retained.sequence-1]):seedPin))throw bad();
  // A new valid head must extend the warm retained prefix exactly. The
  // caller's separate retained pin is mandatory on every read; this local
  // memory floor supplements but never replaces durable cold evidence.
  retained=plain(state.pin);
  return plain(state.decision);
 }
 return Object.freeze({binding:plain(binding),bindingDigest,seedPin,append,verify,productionEligible:false});
}
