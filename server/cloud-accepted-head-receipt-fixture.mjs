// Isolated accepted-head receipt store. Full encrypted typed-history snapshots
// plus append-only receipts; local PostgreSQL/SQLite fixtures, never live authority.
import {createIsolatedTypedHistoryInspector} from './cloud-typed-effect-history-fixture.mjs';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import atomic from './cloud-atomic.js';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX=4*1024*1024,MAX_ENTRIES=8;
const fail=()=>{throw Object.assign(Error('accepted history unconfirmed'),{code:'ACCEPTED_HISTORY_CONFLICT'});};
function createReceiptValidator({mode,key,seedRaw,typedConfig,initialize=false,expected,maxBytes=MAX}={}){
 if(mode!=='fixture'||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX||!Buffer.isBuffer(key)||key.length!==32||
   typeof seedRaw!=='string'||Buffer.byteLength(seedRaw)>maxBytes||typeof initialize!=='boolean'||
   (initialize?expected!==undefined:!exact(expected,['sequence','receipt'])||!Number.isSafeInteger(expected.sequence)||expected.sequence<0||expected.sequence>MAX_ENTRIES||!hex(expected.receipt)))fail();
 let inspector,seed;
 try{inspector=createIsolatedTypedHistoryInspector(typedConfig,seedRaw);seed=JSON.parse(seedRaw);}catch{fail();}
 const secret=Buffer.from(key);
 if(JSON.stringify(seed)!==seedRaw||!hex(seed.bindingDigest)||!Array.isArray(seed.entries)||seed.entries.length!==0||seed.head?.sequence!=='0')fail();
 const binding=seed.bindingDigest,seedDigest=sha(seedRaw);
 function parse(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>maxBytes)fail();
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
 const insertRow=(seq,raw,prev)=>({seq,raw,previous:prev,receipt:authenticate(seq,sha(raw),prev)});
 // Reopening never invents a new floor from the surviving store. A separate
 // trusted fixture input is mandatory; a coherent rollback of all evidence
 // sources is outside this local fixture's guarantees.
 let floor=initialize?null:{seq:expected.sequence,receipt:expected.receipt};
 function readRows(rows){
  if(!atomic.resultRows(rows)||rows.length<1||rows.length>MAX_ENTRIES+1)fail();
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
 function nextRow(current,before,after){
  if(typeof before!=='string'||typeof after!=='string')fail();
  if(current.raw!==before)return null;
  const next=parse(after);
  if(!extendsExactly(parse(before),next))fail();
  return insertRow(current.sequence+1,after,current.receipt);
 }
 // Advance the warm retained floor immediately after an exact confirmed
 // native commit, not only on the following read. Unknown ACK stays unknown.
 function confirmWritten(row){
  if(!floor||row.seq!==floor.seq+1||row.previous!==floor.receipt||!hex(row.receipt)||row.receipt!==authenticate(row.seq,sha(row.raw),row.previous))fail();
  floor={seq:row.seq,receipt:row.receipt};
 }
 return {insertRow,readRows,nextRow,confirmWritten};
}
const ddl='CREATE TABLE fixture_accepted_head(seq INTEGER PRIMARY KEY CHECK(seq>=0 AND seq<=8),raw TEXT NOT NULL,previous TEXT NOT NULL,receipt TEXT NOT NULL)';
const rowParams=r=>[r.seq,r.raw,r.previous,r.receipt];
export function createAcceptedHeadReceiptFixture({db,...options}={}){
 if(typeof db?.prepare!=='function'||typeof db.exec!=='function')fail();
 const codec=createReceiptValidator(options);
 const insert=row=>{if(db.prepare('INSERT INTO fixture_accepted_head VALUES(?,?,?,?)').run(...rowParams(row)).changes!==1)fail();};
 if(options.initialize===true){
  db.exec('BEGIN IMMEDIATE');
  try{db.exec(ddl);insert(codec.insertRow(0,options.seedRaw,'0'.repeat(64)));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }
 const read=()=>codec.readRows(db.prepare('SELECT seq,CASE WHEN length(CAST(raw AS BLOB))<=4194304 THEN raw END AS raw,previous,receipt FROM fixture_accepted_head ORDER BY seq LIMIT 10').all());
 function accept(before,after){
  if(typeof before!=='string'||typeof after!=='string')fail();
  db.exec('BEGIN IMMEDIATE');let written;
  try{
   const current=read();written=codec.nextRow(current,before,after);
   if(!written){db.exec('COMMIT');return false;}
   insert(written);db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  codec.confirmWritten(written);read();return true;
 }
 function verifyHead(head,expectedReceipt){
  const current=read();return eq(current.head,head)&&(expectedReceipt===undefined||current.receipt===expectedReceipt);
 }
 read();return Object.freeze({accept,read,verifyHead,productionEligible:false});
}
// Actual local engine atomic transport seam. A retained external floor is
// still mandatory on reopen. This cannot grant live application authority.
export async function createAcceptedHeadReceiptAtomicFixture({provider,runAtomic,...options}={}){
 if(!['postgres','d1','turso'].includes(provider)||typeof runAtomic!=='function')fail();
 const maxBytes=128*1024,codec=createReceiptValidator({...options,maxBytes});
 const mark=n=>provider==='postgres'?'$'+n+([1,5].includes(n)?'::integer':'::text'):'?'+n;
 const op=(sql,params=[])=>({sql,params});
 async function run(batch){const rows=await runAtomic(atomic.checked(batch));if(!atomic.batchResults(rows,batch.length))fail();return rows;}
 const columns='seq,raw,previous,receipt';
 const returned=(rows,r)=>Array.isArray(rows)&&rows.length===1&&exact(rows[0],['seq','receipt'])&&rows[0].seq===r.seq&&rows[0].receipt===r.receipt;
 if(options.initialize===true){
   const seed=codec.insertRow(0,options.seedRaw,'0'.repeat(64));
   const [created,inserted]=await run([op(ddl),op('INSERT INTO fixture_accepted_head('+columns+') VALUES ('+[1,2,3,4].map(mark).join(',')+') RETURNING seq,receipt',rowParams(seed))]);
   if(created.length!==0||!returned(inserted,seed))fail();
 }
 const size=provider==='postgres'?'octet_length(raw)':'length(CAST(raw AS BLOB))';
 const read=async()=>{const [rows]=await run([op('SELECT seq,CASE WHEN '+size+'<='+maxBytes+' THEN raw END AS raw,previous,receipt FROM fixture_accepted_head ORDER BY seq LIMIT 10')]);return codec.readRows(rows);};
 let tail=Promise.resolve();const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
 async function accept(before,after){
  if(typeof before!=='string'||typeof after!=='string')fail();
  return serial(async()=>{
   const current=await read(),next=codec.nextRow(current,before,after);if(next===null)return false;
   const sql='INSERT INTO fixture_accepted_head('+columns+') SELECT '+[1,2,3,4].map(mark).join(',')+
    ' WHERE EXISTS(SELECT 1 FROM fixture_accepted_head WHERE seq='+mark(5)+' AND raw='+mark(6)+' AND receipt='+mark(3)+')'+
    ' AND NOT EXISTS(SELECT 1 FROM fixture_accepted_head WHERE seq>'+mark(5)+') ON CONFLICT(seq) DO NOTHING RETURNING seq,receipt';
   const [rows]=await run([op(sql,[...rowParams(next),current.sequence,current.raw])]);
   if(rows.length===0)return false;if(!returned(rows,next))fail();codec.confirmWritten(next);await read();return true;
  });
 }
 await read();
 return Object.freeze({accept,read:()=>serial(read),verifyHead:(head,expectedReceipt)=>serial(async()=>{const current=await read();return eq(current.head,head)&&(expectedReceipt===undefined||current.receipt===expectedReceipt);}),productionEligible:false});
}
