// Isolated prospective existing cached Calendar snapshot refresh only. No live
// authorization, activation, generic mutation or queue protocol. Native test
// checks the same existing saveCalendar named operation and an atomic
// receipt against this complete canonical inventory before accepting recovery.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
const {canonicalRow,schemaVersion,schemas}=portable;
const table='ytmr_calendar_v1',receipts='ytmr_private_config_v1';
const names=Object.keys(schemas).sort(),MAX=1024*1024;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const cursor=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775804n;
const packed=d=>({...d,rows:[...d.rows].map(([n,r])=>[n,[...r]])});
function key(n,r){return JSON.stringify(Object.fromEntries(schemas[n].keys.map(k=>[k,r[k]])));}
function inv(rows){
 if(!(rows instanceof Map)||rows.size!==names.length)throw Error('Invalid inventory');
 const digests={};let count=0,bytes=0;
 for(const n of names){
  const r=rows.get(n);if(!(r instanceof Map))throw Error('Invalid inventory');
  for(const [k,item] of r){const value=canonicalRow(n,item.value),s=JSON.stringify(value);if(!exact(item,['value','digest'])||JSON.stringify(item.value)!==s||key(n,value)!==k||sha(s)!==item.digest||++count>256||(bytes+=Buffer.byteLength(s))>MAX)throw Error('Invalid inventory');}
  digests[n]=sha(JSON.stringify([...r].map(([k,v])=>[k,v.digest]).sort(([a],[b])=>a<b?-1:a>b?1:0)));
 }
 return {rows,digests,digest:sha(JSON.stringify([schemaVersion,digests])),count};
}
function cloneValidated(base){
 if(!exact(base,['rows','digests','digest','count'])||!(base.rows instanceof Map)||base.rows.size!==names.length)throw Error('Invalid inventory');
 const d=inv(base.rows);
 if(d.digest!==base.digest||d.count!==base.count||JSON.stringify(d.digests)!==JSON.stringify(base.digests))throw Error('Invalid inventory');
 const rows=new Map([...d.rows].map(([n,m])=>[n,new Map([...m].map(([k,r])=>[k,{value:{...r.value},digest:r.digest}]))]));
 return inv(rows);
}
function snapshot(value,at){
 const fields=['type','status','at','items','emptyConfirmed'];
 if(!exact(value,fields)||value.type!=='calendar'||value.status!=='cached'||value.at!==at||
 !clock(at)||at<=0||value.emptyConfirmed!==false||!Array.isArray(value.items)||value.items.length<1||value.items.length>80)throw Error('Unsupported calendar snapshot');
 const items=value.items.map(x=>{
  if(!exact(x,['title','date','start','end','time','allDay','live'])||
   typeof x.title!=='string'||x.title.length>160||typeof x.time!=='string'||x.time.length>50||
   typeof x.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||typeof x.allDay!=='boolean'||x.live!==false||
   !(x.start===null||clock(x.start)&&Math.abs(x.start-at)<61*86400000)||
   !(x.end===null||clock(x.end)&&x.start!==null&&x.end>x.start&&x.end-x.start<=7*86400000))throw Error('Invalid calendar item');
  let date;try{date=portable.encodeValue('date',x.date);}catch{throw Error('Invalid calendar item');}
  return {title:x.title,date,start:x.start,end:x.end,time:x.time,allDay:x.allDay,live:false};
 });
 return {type:'calendar',status:'cached',at,items,emptyConfirmed:false};
}
export function createIsolatedCalendarSnapshotEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-calendar-existing-upsert',fixtureTime,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 function intent(op){
  if(!exact(op,['operationId','scope','owner','expectedVersion','expectedDigest','snapshot','digest'])||!id(op.operationId)||op.scope!==scope||op.owner!==owner||!hex(op.expectedDigest)||typeof op.expectedVersion!=='string'||!/^\d{1,15}$/.test(op.expectedVersion)||String(Number(op.expectedVersion))!==op.expectedVersion||!clock(Number(op.expectedVersion)))throw Error('Invalid calendar refresh intent');
  const normalized=snapshot(op.snapshot,fixtureTime);
  const i={operationId:op.operationId,scope,owner,expectedVersion:op.expectedVersion,expectedDigest:op.expectedDigest,snapshot:normalized};
  if(op.digest!==sha('isolated-calendar-refresh-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const before=data.rows.get(table).get(JSON.stringify({room_key:scope}))?.value,receiptName='calendar-refresh-fixture:'+op.operationId;
  if(!before||before.at_ms!==op.expectedVersion||sha(before.data)!==op.expectedDigest||data.rows.get(receipts).has(JSON.stringify({name:receiptName})))throw Error('Conflict');
  const prior=snapshot(JSON.parse(before.data),Number(before.at_ms));
  if(portable.canonicalJson(JSON.stringify(prior))!==before.data||fixtureTime<=prior.at||fixtureTime-prior.at>=14*86400000)throw Error('Non-increasing or stale calendar refresh');
  const after=canonicalRow(table,{room_key:scope,at_ms:String(fixtureTime),data:JSON.stringify(op.snapshot)});
  const result={operationId:op.operationId,scope,owner,digest:op.digest,expectedDigest:op.expectedDigest,expectedVersion:op.expectedVersion,status:'applied_fixture',at:fixtureTime};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  // Existing-row saveCalendar UPSERT + atomic receipt INSERT. Native
  // revision delta verified separately on legacy PostgreSQL fixture only.
  const next=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+3n),digest:next.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{before,after,receipt,result},data:next,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){
  const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');
  return body;
 }
 function context(op){return 'isolated-calendar-refresh:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){
  const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64)throw Error('Capacity');
  if(codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');
  return x;
 }
 return Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
}

