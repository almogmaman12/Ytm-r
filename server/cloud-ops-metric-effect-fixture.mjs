// Isolated prospective existing aggregate Ops metric refresh only. No live
// authorization, activation, generic mutation or queue protocol. Native test
// checks the same existing flushOps totals-only named operation and an atomic
// receipt against this complete canonical inventory before accepting recovery.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
const {canonicalRow,schemaVersion,schemas}=portable;
const table='ytmr_ops_metrics_v1',receipts='ytmr_private_config_v1';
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
// No user events/latency points, or new boot/date/name keys. The only
// admitted real aggregate label is Diagnostics / setup; the boot identifies
// a synthetic scope deterministically and never carries an actual relay ID.
const metricName='Diagnostics / setup';
const nonnegative=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
function counts(c){
 if(![c.calls,c.errors,c.ms].every(nonnegative)||BigInt(c.errors)>BigInt(c.calls))throw Error('Invalid metric counts');
}
export function createIsolatedOpsMetricEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-ops-metric-existing-upsert',fixtureTime,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 const boot=sha('isolated-ops-metric-boot-v1\0'+JSON.stringify([namespace,generation,scope,owner])).slice(0,32),day=new Date(fixtureTime).toISOString().slice(0,10);
 // UTC day must also be admissible by the portable schema; no future or
 // stale-day writes or retention override.
 portable.encodeValue('date',day);
 function intent(op){
  if(!exact(op,['operationId','scope','owner','expectedDigest','boot','day','name','calls','errors','ms','digest'])||
     !id(op.operationId)||op.scope!==scope||op.owner!==owner||!hex(op.expectedDigest)||op.boot!==boot||op.day!==day||op.name!==metricName)throw Error('Invalid metric intent');
  counts(op);
  const i={operationId:op.operationId,scope,owner,expectedDigest:op.expectedDigest,boot,day,name:metricName,calls:op.calls,errors:op.errors,ms:op.ms};
  if(op.digest!==sha('isolated-ops-metric-refresh-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const before=data.rows.get(table).get(JSON.stringify({boot,day,name:metricName}))?.value,receiptName='ops-metric-refresh-fixture:'+op.operationId;
  if(!before||sha(JSON.stringify(before))!==op.expectedDigest||data.rows.get(receipts).has(JSON.stringify({name:receiptName})))throw Error('Conflict');
  counts(before);
  const dc=BigInt(op.calls)-BigInt(before.calls),de=BigInt(op.errors)-BigInt(before.errors),dm=BigInt(op.ms)-BigInt(before.ms);
  // The real flush writes absolute counters, not deltas. Monotonic increase
  // is necessary for existing boot/day/name and bounds the new error count.
  if(dc<=0n||de<0n||de>dc||dm<0n)throw Error('Non-increasing or incoherent metric refresh');
  const after=canonicalRow(table,{boot,day,name:metricName,calls:op.calls,errors:op.errors,ms:op.ms});
  const result={operationId:op.operationId,scope,owner,digest:op.digest,expectedDigest:op.expectedDigest,status:'applied_fixture',boot,day,name:metricName,calls:op.calls,errors:op.errors,ms:op.ms};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  // Existing-row flushOps totals-only UPSERT + atomic receipt INSERT. Native
  // revision delta verified separately on legacy PostgreSQL fixture only.
  const next=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+3n),digest:next.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{before,after,receipt,result},data:next,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){
  const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');
  return body;
 }
 function context(op){return 'isolated-ops-metric-refresh:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){
  const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64)throw Error('Capacity');
  if(codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');
  return x;
 }
 return Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
}

