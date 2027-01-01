// Isolated V3 accepted-head store. A single local SQLite transaction persists
// the exact encrypted record and its authenticated accepted position together.
// It neither enrolls a provider nor establishes distributed ownership.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {createV3PreferenceJournalFixture,compoundPreferenceContract} from './cloud-v3-preference-journal-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const key=x=>Buffer.isBuffer(x)&&x.length===32;
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(x,fields)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(f=>Object.hasOwn(x,f));
const MAX_RECORD=1_500_000,MAX_ENTRIES=2,MAX_PIN=512;
const fail=()=>{throw Object.assign(Error('V3 accepted slot unconfirmed'),{code:'V3_ACCEPTED_SLOT_CONFLICT'});};
const pinValid=p=>exact(p,['sequence','receipt','recordDigest','decisionDigest'])&&Number.isSafeInteger(p.sequence)&&p.sequence>=0&&p.sequence<=MAX_ENTRIES&&[p.receipt,p.recordDigest,p.decisionDigest].every(hex);
const slotPinValid=p=>exact(p,['sequence','pin','receipt'])&&pinValid(p.pin)&&p.sequence===p.pin.sequence&&hex(p.receipt);
const pinOf=e=>({sequence:e.sequence,receipt:e.receipt,recordDigest:e.recordDigest,decisionDigest:e.decisionDigest});
const parse=(raw,limit)=>{if(typeof raw!=='string'||Buffer.byteLength(raw)>limit)fail();let value;try{value=JSON.parse(raw);}catch{fail();}if(JSON.stringify(value)!==raw)fail();return value;};
const compare=(a,b)=>hex(a)&&hex(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const slots=new WeakSet();
export const isV3AcceptedSlotFixture=value=>slots.has(value);
const ddl=`CREATE TABLE fixture_v3_accepted_slot(
 seq INTEGER PRIMARY KEY CHECK(seq>=0 AND seq<=2),
 entry TEXT NOT NULL, pin TEXT NOT NULL, previous TEXT NOT NULL, receipt TEXT NOT NULL)`;
export function createV3AcceptedSlotFixture({db,mode,config,slotKey,initialize=false,expected,loseAck=()=>false}={}){
 if(mode!=='fixture'||typeof db?.prepare!=='function'||typeof db.exec!=='function'||!key(slotKey)||!key(config?.key)||!key(config?.receiptKey)||
  slotKey.equals(config.key)||slotKey.equals(config.receiptKey)||typeof initialize!=='boolean'||typeof loseAck!=='function'||
  (initialize?expected!==undefined:!slotPinValid(expected)))fail();
 const retainedConfig={...structuredClone({...config,key:null,receiptKey:null}),key:Buffer.from(config.key),receiptKey:Buffer.from(config.receiptKey)};
 let codec;try{codec=createV3PreferenceJournalFixture(retainedConfig);}catch{fail();}
 if(codec.binding.contract!==compoundPreferenceContract)fail();
 const binding=codec.bindingDigest,secret=Buffer.from(slotKey);
 const sign=(seq,entry,pin,previous)=>createHmac('sha256',secret).update(JSON.stringify([
  'ytmr-v3-physical-slot-fixture-v1',compoundPreferenceContract,binding,seq,sha(entry),sha(pin),previous])).digest('hex');
 const make=(seq,entry,pin,previous)=>({seq,entry,pin,previous,receipt:sign(seq,entry,pin,previous)});
 const toPin=r=>({sequence:r.seq,pin:parse(r.pin,MAX_PIN),receipt:r.receipt});
 const genesis=make(0,'null',JSON.stringify(codec.seedPin),'0'.repeat(64));
 let floor=initialize?toPin(genesis):structuredClone(expected);
 const insert=r=>{if(db.prepare('INSERT INTO fixture_v3_accepted_slot VALUES(?,?,?,?,?)').run(r.seq,r.entry,r.pin,r.previous,r.receipt).changes!==1)fail();};
 const readNative=()=>db.prepare(`SELECT seq, CASE WHEN length(CAST(entry AS BLOB))<=${MAX_RECORD} THEN entry END AS entry,
 CASE WHEN length(CAST(pin AS BLOB))<=${MAX_PIN} THEN pin END AS pin, previous, receipt
 FROM fixture_v3_accepted_slot ORDER BY seq LIMIT 4`).all();
 function inspect(rows,{retain=false}={}){
  if(!Array.isArray(rows)||!rows.length||rows.length>MAX_ENTRIES+1)fail();
  const entries=[];let previous='0'.repeat(64);
  for(const [i,row] of rows.entries()){
   if(!exact(row,['seq','entry','pin','previous','receipt'])||row.seq!==i||row.previous!==previous)fail();
   const p=parse(row.pin,MAX_PIN),e=parse(row.entry,MAX_RECORD);
   if(!pinValid(p)||p.sequence!==i||!compare(row.receipt,sign(i,row.entry,row.pin,previous)))fail();
   if(i===0){if(!eq(row,genesis))fail();}
   else{if(!e||!eq(pinOf(e),p))fail();entries.push(e);}
   previous=row.receipt;
  }
  // A fresh detached codec checks the candidate's exact physical prefix
  // and cryptography without ever advancing the store's accepted warm floor.
  const last=rows.at(-1),head=toPin(last);
  if(entries.length){try{createV3PreferenceJournalFixture(retainedConfig).verify(entries,head.pin);}catch{fail();}}
  if(rows.length<=floor.sequence||!eq(toPin(rows[floor.sequence]),floor))fail();
  if(retain)floor=structuredClone(head);
  return {head,entries};
 }
 if(initialize){
  db.exec('BEGIN IMMEDIATE');try{db.exec(ddl);insert(genesis);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }
 const read=()=>{const r=inspect(readNative(),{retain:true});return structuredClone({...r,productionEligible:false,applicationAck:false,authorityGranted:false});};
 function accept(expectedHead,entry,pin){
  if(!slotPinValid(expectedHead)||!pinValid(pin)||!entry||pin.sequence!==expectedHead.sequence+1)fail();
  const raw=JSON.stringify(entry),pinRaw=JSON.stringify(pin);
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_RECORD||Buffer.byteLength(pinRaw)>MAX_PIN||!eq(pinOf(entry),pin))fail();
  db.exec('BEGIN IMMEDIATE');let candidate;
  try{
   const rows=readNative(),current=inspect(rows,{retain:true});
   if(!eq(current.head,expectedHead)){db.exec('COMMIT');return false;}
   candidate=make(pin.sequence,raw,pinRaw,expectedHead.receipt);
   // Verify the full candidate before issuing native INSERT. Failed proof
   // or competing CAS cannot change any durable row or retained floor.
   inspect([...rows,candidate]);insert(candidate);db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  // COMMIT completed on this local connection: advance the warm floor before
  // any simulated lost acknowledgement. A subsequent coherent local rollback
  // must not allow a fork at an already committed sequence. Cold recovery
  // still requires an independently retained floor.
  floor=structuredClone(toPin(candidate));
  // If acknowledgement is lost, do not recreate ciphertext or retry.
  // A subsequent exact readback or explicit retained floor must decide.
  if(loseAck())throw Error('Fixture accepted-slot ACK lost');
  const actual=read();if(!eq(actual.head,toPin(candidate)))fail();
  return true;
 }
 read();const slot=Object.freeze({read,accept,productionEligible:false});slots.add(slot);return slot;
}
