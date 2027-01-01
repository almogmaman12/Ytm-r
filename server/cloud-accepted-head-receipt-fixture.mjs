// Isolated accepted-head receipt store. Full encrypted typed-history snapshots
// plus append-only receipts; separate SQLite fixture, never live authority.
import {createIsolatedTypedHistoryInspector} from './cloud-typed-effect-history-fixture.mjs';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX=4*1024*1024,MAX_ENTRIES=8;
const fail=()=>{throw Object.assign(Error('accepted history unconfirmed'),{code:'ACCEPTED_HISTORY_CONFLICT'});};
export function createAcceptedHeadReceiptFixture({mode,db,key,seedRaw,typedConfig,initialize=false,expected}={}){
 if(mode!=='fixture'||typeof db?.prepare!=='function'||typeof db.exec!=='function'||!Buffer.isBuffer(key)||key.length!==32||
   typeof seedRaw!=='string'||Buffer.byteLength(seedRaw)>MAX||typeof initialize!=='boolean'||
   (initialize?expected!==undefined:!exact(expected,['sequence','receipt'])||!Number.isSafeInteger(expected.sequence)||expected.sequence<0||expected.sequence>MAX_ENTRIES||!hex(expected.receipt)))fail();
 let inspector,seed;
 try{inspector=createIsolatedTypedHistoryInspector(typedConfig,seedRaw);seed=JSON.parse(seedRaw);}catch{fail();}
 const secret=Buffer.from(key);
 if(JSON.stringify(seed)!==seedRaw||!hex(seed.bindingDigest)||!Array.isArray(seed.entries)||seed.entries.length!==0||seed.head?.sequence!=='0')fail();
 const binding=seed.bindingDigest,seedDigest=sha(seedRaw);
 function parse(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX)fail();
  let v;try{v=JSON.parse(raw);}catch{fail();}
  if(JSON.stringify(v)!==raw||!exact(v,['version','bindingDigest','seedCipher','entries','head'])||v.version!==1||v.bindingDigest!==binding||
     v.seedCipher!==seed.seedCipher||!Array.isArray(v.entries)||v.entries.length>MAX_ENTRIES||
     !exact(v.head,['sequence','decisionDigest','proof','recordDigest'])||v.head.sequence!==String(v.entries.length)||
     !hex(v.head.decisionDigest)||!hex(v.head.recordDigest)||v.head.proof?.ready!==true||v.head.proof.epoch!==seed.head.proof.epoch)fail();
  if(v.entries.length===0&&!eq(v,seed))fail();
  if(v.entries.length&&(v.entries.at(-1)?.recordDigest!==v.head.recordDigest||v.entries.at(-1)?.sequence!==v.head.sequence))fail();
  try{if(!eq(inspector.inspect(raw),v.head))fail();}catch{fail();}
  return v;
 }
 function extendsExactly(prior,next){
  return next.entries.length===prior.entries.length+1&&prior.entries.every((e,i)=>eq(e,next.entries[i]))&&
   next.entries.at(-1)?.previousRecordDigest===prior.head.recordDigest;
 }
 const authenticate=(seq,rawDigest,previousReceipt)=>createHmac('sha256',secret)
  .update(JSON.stringify(['isolated-accepted-head-v1',binding,seedDigest,seq,rawDigest,previousReceipt])).digest('hex');
 const insert=(seq,raw,prev)=>{const digest=sha(raw),receipt=authenticate(seq,digest,prev);
  db.prepare('INSERT INTO fixture_accepted_head VALUES(?,?,?,?)').run(seq,raw,prev,receipt);};
 if(initialize){
  db.exec('BEGIN IMMEDIATE');
  try{db.exec('CREATE TABLE fixture_accepted_head(seq INTEGER PRIMARY KEY CHECK(seq>=0 AND seq<=8),raw TEXT NOT NULL,previous TEXT NOT NULL,receipt TEXT NOT NULL)');
     insert(0,seedRaw,'0'.repeat(64));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }
 // Reopening never invents a new floor from the surviving store. A separate
 // trusted fixture input is mandatory; a coherent rollback of all evidence
 // sources is outside this local fixture's guarantees.
 let floor=initialize?null:{seq:expected.sequence,receipt:expected.receipt};
 function read(){
  const rows=db.prepare('SELECT seq,CASE WHEN length(CAST(raw AS BLOB))<=4194304 THEN raw END AS raw,previous,receipt FROM fixture_accepted_head ORDER BY seq LIMIT 10').all();
  if(rows.length<1||rows.length>MAX_ENTRIES+1)fail();
  let prior=null,prev='0'.repeat(64);
  for(const [i,row] of rows.entries()){
   const v=parse(row.raw);
   if(row.seq!==i||v.head.sequence!==String(i)||row.previous!==prev||!hex(row.receipt)||
      !timingSafeEqual(Buffer.from(row.receipt,'hex'),Buffer.from(authenticate(i,sha(row.raw),prev),'hex'))||
      (i===0?row.raw!==seedRaw:!extendsExactly(prior,v)))fail();
   prior=v;prev=row.receipt;
  }
  const last=rows.at(-1);
  if(floor&&(rows.length<=floor.seq||rows[floor.seq]?.receipt!==floor.receipt))fail();
  floor={seq:last.seq,receipt:last.receipt};
  return {raw:last.raw,head:prior.head,receipt:last.receipt,sequence:last.seq};
 }
 function accept(before,after){
  if(typeof before!=='string'||typeof after!=='string')fail();
  db.exec('BEGIN IMMEDIATE');
  try{
   const current=read();
   if(current.raw!==before){db.exec('COMMIT');return false;}
   const next=parse(after);
   if(!extendsExactly(parse(before),next))fail();
   insert(current.sequence+1,after,current.receipt);
   db.exec('COMMIT');return true;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function verifyHead(head,expectedReceipt){
  const current=read();
  return eq(current.head,head)&&(expectedReceipt===undefined||current.receipt===expectedReceipt);
 }
 read();
 return Object.freeze({accept,read,verifyHead,productionEligible:false});
}
