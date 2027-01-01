// Isolated prospective device-connected append activity only. No live
// authorization, activation, replay or queue protocol. Local native tests
// compare the exact named appendActivity and atomic receipt to this inventory.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
import devices from './neon-store.js';
import calendar from './calendar-neon.js';
const {canonicalRow,schemaVersion,schemas}=portable;
const table='ytmr_device_activity_v1',deviceTable='ytmr_devices_v1',receipts='ytmr_private_config_v1';
const names=Object.keys(schemas).sort(),MAX=1024*1024;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const cursor=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775805n;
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
// This exact fixture proves ONE connected activity row for an existing
// unpaused synthetic paired device. It does not prove the connection happened
// in production or authorize replay, election, or any other activity type.
function pairedDevice(raw,scope,idValue){
 const d=JSON.parse(raw);
 if(!devices.validDevice(d)||d.id!==idValue||d.paused!==false||typeof d.name!=='string'||d.name.length<1||d.name.length>24||calendar.roomKey(d.token)!==scope)throw Error('Invalid paired device');
 if(portable.canonicalJson(JSON.stringify(d))!==raw)throw Error('Noncanonical paired device');
 // No token, password hash or device profile is copied into the operation.
 return {id:d.id,name:d.name};
}
export function createIsolatedDeviceConnectedEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-device-connected-insert',fixtureTime,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 function intent(op){
  if(!exact(op,['operationId','scope','owner','eventId','deviceId','expectedDeviceDigest','at','digest'])||!id(op.operationId)||op.scope!==scope||op.owner!==owner||typeof op.eventId!=='string'||!/^[a-f0-9]{32}$/.test(op.eventId)||typeof op.deviceId!=='string'||!/^[a-f0-9]{16}$/.test(op.deviceId)||!hex(op.expectedDeviceDigest)||op.at!==fixtureTime)throw Error('Invalid device-connected intent');
  const i={operationId:op.operationId,scope,owner,eventId:op.eventId,deviceId:op.deviceId,expectedDeviceDigest:op.expectedDeviceDigest,at:fixtureTime};
  if(op.digest!==sha('isolated-device-connected-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const record=data.rows.get(deviceTable).get(JSON.stringify({id:op.deviceId}))?.value;
  const eventKey=JSON.stringify({id:op.eventId}),receiptName='device-connected-fixture:'+op.operationId;
  const receiptPrefixes=['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:'];
  if(!record||sha(record.data)!==op.expectedDeviceDigest||data.rows.get(table).has(eventKey)||receiptPrefixes.some(prefix=>data.rows.get(receipts).has(JSON.stringify({name:prefix+op.operationId}))))throw Error('Conflict');
  const d=pairedDevice(record.data,scope,op.deviceId);
  const event={id:op.eventId,at:op.at,deviceId:d.id,name:d.name,type:'connected'};
  const after=canonicalRow(table,{id:op.eventId,room_key:scope,at_ms:String(op.at),data:JSON.stringify(event)});
  const result={operationId:op.operationId,scope,owner,digest:op.digest,eventId:op.eventId,deviceId:op.deviceId,at:op.at,status:'applied_fixture'};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  // Actual legacy PG statement fence: appendActivity INSERT ON CONFLICT
  // DO NOTHING plus receipt INSERT advance exactly two ticks. Native
  // cursor is not a portable logical journal sequence.
  const next=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+2n),digest:next.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{before:null,after,receipt,result},data:next,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){
  const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');return body;
 }
 function context(op){return 'isolated-device-connected:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64||Buffer.from(cipher,'base64').toString('base64')!==cipher)throw Error('Invalid ciphertext');if(codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');return x;}
 return Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
}
