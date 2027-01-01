// Closed typed registry for ONE prospective synthetic journal step.
// Reuses the explicit independently measured typed effect implementations. It is
// neither a runtime dispatcher nor an authority/authorization, persistence,
// replay, or hosted-qualification mechanism. The caller supplies a pinned
// synthetic predecessor; chain-level acceptance/durability is not proved.
import {createHash} from 'node:crypto';
import manager from './cloud-manager.js';
import portable from './cloud-portable.js';
import {isolatedLayoutSequenceStep,isolatedLayoutCreateStep} from './cloud-journal-first-layout-decision-fixture.mjs';
import {createIsolatedAlertReadEffect} from './cloud-alert-read-effect-fixture.mjs';
import {createIsolatedCalendarSnapshotEffect} from './cloud-calendar-refresh-effect-fixture.mjs';
import {createIsolatedCloudWarningEnableEffect} from './cloud-warning-enable-effect-fixture.mjs';
import {createIsolatedOpsMetricEffect} from './cloud-ops-metric-effect-fixture.mjs';
import {createIsolatedDeviceConnectedEffect} from './cloud-device-connected-effect-fixture.mjs';
const {schemaVersion,schemas}=portable;
const names=Object.keys(schemas).sort();
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const cursor=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const MAX=1024*1024,MAX_CIPHER=Math.ceil(MAX*4/3)+64;
const compare=([a],[b])=>a<b?-1:a>b?1:0;
const err=code=>Object.assign(Error(code),{code});
// Historical name: this is the explicit EXISTING admitted history/slot list.
// Adding a prospective validation model must not expand it: history, decree
// candidates and archive qualification rely on this closed list.
export const isolatedTypedEffectNames=Object.freeze(['layout-update','alert-mark-read','layout-create','calendar-refresh','ops-metric-refresh','cloud-warning-enable']);
export const isolatedProspectiveTypedEffectNames=Object.freeze(['device-connected']);
// Only measured legacy PostgreSQL statement-fence cases:
// layout UPDATE plus receipt INSERT = 2. Alert existing-row UPSERT fires
// INSERT + UPDATE statement triggers plus receipt INSERT = 3.
// Initial layout INSERT plus receipt INSERT = 2 on exact absence.
// Never use these counters for another engine or a different row operation.
const models=Object.freeze({'layout-update':Object.freeze({model:'legacy-postgres-layout-update',delta:2n}),
 'alert-mark-read':Object.freeze({model:'legacy-postgres-existing-upsert',delta:3n}),
 'layout-create':Object.freeze({model:'legacy-postgres-layout-create',delta:2n}),
 'calendar-refresh':Object.freeze({model:'legacy-postgres-calendar-existing-upsert',delta:3n}),
 'ops-metric-refresh':Object.freeze({model:'legacy-postgres-ops-metric-existing-upsert',delta:3n}),
 'cloud-warning-enable':Object.freeze({model:'legacy-postgres-warning-enable-existing-upsert',delta:3n}),
 // Independently measured for isolated prospective validation only.
 'device-connected':Object.freeze({model:'legacy-postgres-device-connected-insert',delta:2n})});
function pack(data){
 if(!exact(data,['rows','digests','digest','count']))throw err('invalid_inventory');
 const rows=data.rows;if(!(rows instanceof Map)||rows.size!==names.length||!Number.isSafeInteger(data.count)||data.count<0||data.count>256)throw err('invalid_inventory');
 let total=0;
 const packed=names.map(n=>{const m=rows.get(n);if(!(m instanceof Map)||(total+=m.size)>256)throw err('invalid_inventory');return [n,[...m].sort(compare)];});
 if(total!==data.count)throw err('invalid_inventory');
 return {...data,rows:packed};
}
function unpack(data){
 if(!exact(data,['rows','digests','digest','count'])||!Array.isArray(data.rows)||data.rows.length!==names.length||
 !data.rows.every((entry,i)=>Array.isArray(entry)&&entry.length===2&&entry[0]===names[i]&&Array.isArray(entry[1])&&entry[1].length<=256&&entry[1].every(row=>Array.isArray(row)&&row.length===2)&&new Map(entry[1]).size===entry[1].length))throw err('invalid_inventory');
 return {...data,rows:new Map(data.rows.map(([n,r])=>[n,new Map(r)]))};
}
export function createIsolatedTypedEffectRegistry(config={}){
 if(!exact(config,['namespace','generation','scope','owner','epoch','head','fixtureTime','key']))throw err('invalid_binding');
 const {namespace,generation,scope,owner,epoch,head,fixtureTime,key}=config;
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||
 epoch!=='1'||!Number.isSafeInteger(fixtureTime)||fixtureTime<=0||fixtureTime>253402300739999||
 !Buffer.isBuffer(key)||key.length!==32||
 !exact(head,['sequence','decisionDigest','proof'])||typeof head.sequence!=='string'||!/^[0-7]$/.test(head.sequence)||!hex(head.decisionDigest)||
 !exact(head.proof,['ready','epoch','cursor','digest','schema'])||head.proof.ready!==true||head.proof.epoch!==epoch||
 !cursor(head.proof.cursor)||!hex(head.proof.digest)||head.proof.schema!==schemaVersion)throw err('invalid_binding');
 const proof=Object.freeze({ready:true,epoch,cursor:head.proof.cursor,digest:head.proof.digest,schema:schemaVersion});
 const predecessor=Object.freeze({sequence:head.sequence,decisionDigest:head.decisionDigest,proof});
 const binding=Object.freeze({namespace,generation,scope,owner,epoch,fixtureTime,nativeFamily:'legacy-postgres-fixture',head:predecessor});
 const bindingDigest=hash(JSON.stringify(binding)),secret=Buffer.from(key),codec=manager.codec(secret);
 const typedConfig={namespace,generation,scope,owner,epoch,fixtureTime,baseProof:proof,key:secret};
 const sequence=String(BigInt(predecessor.sequence)+1n);
 function derive(type,base,input){
  if(typeof type!=='string'||!Object.hasOwn(models,type))throw err('unsupported_type');
  const opId=input?.operationId;if(!uuid(opId))throw err('invalid_operation');
  // Cross-type operation id collisions are refused when any supported
  // terminal receipt prefix is already present in the verified inventory.
  // This is not a general persistent historical id registry.
  const packed=pack(base);
  if(!hex(input?.digest))throw err('invalid_operation');
  // Dispatch only trusted named effect code; inputs cannot supply functions,
  // table names, native SQL, a receipt shape, or an engine model.
  let d;
  if(type==='layout-update'){
   d=isolatedLayoutSequenceStep({...typedConfig,expectedVersion:input.expectedVersion},packed,input);
   // The existing legacy native proof measured prior NULL lease only. Do
   // not expand this registry to the sequence's expired-lease fixture path.
   if(d.effect.before.lease_until!==null)throw err('unsupported_prior_lease');
   d={...d,data:unpack(d.data)};
  }else if(type==='layout-create'){
   d=isolatedLayoutCreateStep(typedConfig,packed,input);d={...d,data:unpack(d.data)};
  }else if(type==='calendar-refresh'){
   d=createIsolatedCalendarSnapshotEffect(typedConfig).effect(unpack(packed),input);
  }else if(type==='cloud-warning-enable'){
   d=createIsolatedCloudWarningEnableEffect(typedConfig).effect(unpack(packed),input);
  }else if(type==='ops-metric-refresh'){
   d=createIsolatedOpsMetricEffect(typedConfig).effect(unpack(packed),input);
  }else if(type==='device-connected'){
   d=createIsolatedDeviceConnectedEffect(typedConfig).effect(unpack(packed),input);
  }else{
   d=createIsolatedAlertReadEffect(typedConfig).effect(unpack(packed),input);
  }
  // Now the prior canonical inventory has been validated by typed effect.
  const prior=unpack(packed).rows.get('ytmr_private_config_v1');
  // Prospective standalone receipts also consume their operation identity.
  // Reject reuse without admitting their types to history/decree/archive.
  for(const prefix of ['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:','ai-share-revoke-fixture:','listening-youtube-disable-fixture:','ai-schedule-snapshot-fixture:','companion-backup-refresh-fixture:'])if(prior.has(JSON.stringify({name:prefix+opId})))throw err('operation_id_seen');
  const expected=BigInt(proof.cursor)+models[type].delta;
  if(expected>9223372036854775807n||!exact(d.proof,['ready','epoch','cursor','digest','schema'])||d.proof.ready!==true||d.proof.epoch!==epoch||
 d.proof.cursor!==expected.toString()||!hex(d.proof.digest)||d.proof.schema!==schemaVersion||d.data.digest!==d.proof.digest||
 d.operation.operationId!==opId||d.operation.digest!==input.digest||d.operation.scope!==scope||d.operation.owner!==owner)throw err('native_effect_mismatch');
  const result={version:1,type,bindingDigest,logicalSequence:sequence,previousDecisionDigest:predecessor.decisionDigest,operation:d.operation,
   nativeCursor:{model:models[type].model,before:proof.cursor,after:d.proof.cursor},
   proof:d.proof,effect:d.effect,data:pack(d.data),applicationAck:false,authorityGranted:false,productionEligible:false};
  const encoded=JSON.stringify(result),complete={...result,decisionDigest:hash(encoded)};
  if(Buffer.byteLength(JSON.stringify(complete))>MAX)throw err('capacity');
  return complete;
 }
 function expectedRaw(type,base,operation){return JSON.stringify(derive(type,base,operation));}
 function context(type,operation){return 'isolated-typed-effect-v1:'+bindingDigest+':'+type+':'+operation.operationId+':'+operation.digest;}
 function seal(type,base,operation){const raw=expectedRaw(type,base,operation);if(Buffer.byteLength(raw)>MAX)throw err('capacity');return codec.seal(raw,context(type,operation));}
 function open(type,base,operation,cipher){
  const raw=expectedRaw(type,base,operation);
  if(typeof cipher!=='string'||cipher.length>MAX_CIPHER||codec.open(cipher,context(type,operation)).toString()!==raw)throw err('decision_mismatch');
  return JSON.parse(raw); // expose rederived data, never caller ciphertext
 }
 function verify(type,base,operation,raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX||raw!==expectedRaw(type,base,operation))throw err('decision_mismatch');
  return JSON.parse(raw);
 }
 // No method applies decisions, verifies real ownership, acknowledges an
 // operation, promotes a provider, or performs I/O.
 return Object.freeze({binding,bindingDigest,derive,verify,seal,open,productionEligible:false});
}


