'use strict';
// Staged typed registry seam only. Default closed; no production import or
// automatic system usage scans. The 68 existing named methods remain intact;
// an untrusted caller cannot select the explicit logical measurement lane.
const c=require('node:crypto');
const {methods}=require('./cloud-named-dispatch');
const {schemas}=require('./cloud-portable');
const {createIsolatedSqliteLogicalMeasurement,measureRetainedLogicalTableBytes}=require('./cloud-sqlite-logical-table-measurement');
const fail=()=>Object.assign(Error('Logical storage registry unconfirmed'),{code:'LOGICAL_STORAGE_REGISTRY_UNCONFIRMED'});
const sha=x=>c.createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const providers=['Neon','Supabase','Cloudflare D1','Turso'];
const sqlite=p=>['Cloudflare D1','Turso'].includes(p);
const results=new WeakSet();
const pinFields=['provider','namespace','generation','authorityDigest','resourceDigest','epoch','revision','index','headDigest','digest','observedAt','expiresAt'];
function retainedConfig(provider,o){
 if(!exact(o,['pin','proof','verificationKey','verificationKeyDigest','captured'])||!exact(o.pin,pinFields)||o.pin.provider!==provider||
 !['namespace','generation','authorityDigest','resourceDigest','headDigest','digest'].every(k=>hex(o.pin[k]))||
 !['epoch','revision','index'].every(k=>dec(o.pin[k]))||o.pin.epoch==='0'||o.pin.index==='0'||o.pin.namespace===o.pin.generation||
 ![o.pin.observedAt,o.pin.expiresAt].every(Number.isSafeInteger)||o.pin.observedAt<=0||o.pin.expiresAt<=o.pin.observedAt||o.pin.expiresAt-o.pin.observedAt>300000)throw fail();
 const pin=Object.freeze(Object.fromEntries(pinFields.map(k=>[k,o.pin[k]])));
 let key;try{key=c.createPublicKey(o.verificationKey);}catch{throw fail();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==o.verificationKey||sha(key.export({type:'spki',format:'der'}))!==o.verificationKeyDigest)throw fail();
 const proof=o.proof,expected=JSON.stringify({version:1,kind:'ytmr-logical-storage-retained-checkpoint-v1',source:'independently_authenticated_retained_checkpoint',pin});
 if(!exact(proof,['body','signature'])||proof.body!==expected||typeof proof.signature!=='string')throw fail();
 const sig=Buffer.from(proof.signature,'base64url');if(sig.length!==64||sig.toString('base64url')!==proof.signature||!c.verify(null,Buffer.from(expected),key,sig))throw fail();
 // The retained ciphertext/snapshot must have been acquired and decrypted by
 // the qualified host already. This module never loads it or calls a provider.
 return Object.freeze({pin,captured:o.captured});
}
const physicalUnavailable=Object.freeze({supported:false,tables:Object.freeze([])});
function project(provider,metric,native,observedAt){
 if(!sqlite(provider)||!metric||metric.physicalBytes!==null||!Array.isArray(metric.tables)||!metric.tables.length||metric.tables.length>18||!Number.isSafeInteger(observedAt))throw fail();
 if(native?metric.metric!=='sqlite_cast_blob_payload_bytes'||metric.scope!=='isolated_native_read_only'||metric.nativeReadBatch!==true||metric.provider!==provider:
  metric.metric!=='portable_canonical_row_utf8_bytes'||metric.quality!=='integrity_checked_snapshot_only'||metric.nativeMeasurement!==false||!hex(metric.checkpointDigest))throw fail();
 const seen=new Set();const tables=metric.tables.map(r=>{
  const fields=native?['name','logicalBytes','rowsSampled','quality','physicalBytes']:['name','logicalBytes','rows','quality','physicalBytes'];
  if(!exact(r,fields)||typeof r.name!=='string'||!Object.hasOwn(schemas,r.name)||seen.has(r.name)||!dec(r.logicalBytes)||r.physicalBytes!==null)throw fail();
  seen.add(r.name);const count=native?r.rowsSampled:r.rows;
  if(!Number.isSafeInteger(count)||count<0||count>(native?65:100000)||count===0&&r.logicalBytes!=='0'||
   (native?(count<65?r.quality!=='exact_bounded_logical':r.quality!=='measured_logical_lower_bound'):r.quality!=='exact_snapshot_logical'))throw fail();
  return Object.freeze({name:r.name,logicalBytes:r.logicalBytes,quality:r.quality,rowCount:count,physicalBytes:null});
 });
 const logical=Object.freeze({status:'completed_logical_only',metric:metric.metric,provider,source:native?'isolated_native_bounded_read':'authenticated_retained_snapshot',
  observedAt,checkpointDigest:native?null:metric.checkpointDigest,revision:native?metric.revision:null,nativeActionCompleted:native,
  // The exact existing physical action is unavailable; this alternative is
  // never a quota meter or independently verified hosted receipt.
  physicalCapabilityAvailable:false,physicalBytes:null,quotaSource:false,hostedActionVerified:false,tables:Object.freeze(tables)});
 const envelope=Object.freeze({...physicalUnavailable,physicalBytes:null,logicalStorage:logical,productionEligible:false,applicationAck:false});
 results.add(envelope);return envelope;
}
function createStagedLogicalStorageRegistry({provider,operations,mode='disabled',nativeConfig=null,retained=null,clock=Date.now}={}){
 if(!providers.includes(provider)||!operations||methods.some(n=>typeof operations[n]!=='function')||
 !['disabled','isolated_native_v1','retained_snapshot_v1'].includes(mode)||typeof clock!=='function')throw fail();
 // Default closed returns the original exact registry identity, behavior and
 // shape (PG physical semantics untouched). Explicit mode cannot be selected
 // by a request, UI option or unbranded provider object.
 if(mode==='disabled'){
  if(nativeConfig!==null||retained!==null)throw fail();
  return Object.freeze({api:operations,measureLogical:async()=>{throw fail();},productionEligible:false});
 }
 if(!sqlite(provider))throw fail();
 let operator,snapshot;
 if(mode==='isolated_native_v1'){
  if(retained!==null||nativeConfig?.pin?.provider!==provider)throw fail();
  operator=createIsolatedSqliteLogicalMeasurement(nativeConfig);
 }else{
  if(nativeConfig!==null)throw fail();
  snapshot=retainedConfig(provider,retained);
 }
 const token=Object.freeze({}),api=Object.create(null);
 let high=0,used=false;
 const time=()=>{const x=clock();if(!Number.isSafeInteger(x)||x<high||x<=0)throw fail();high=x;return x;};
 for(const name of methods)api[name]=name==='measureTableStorage'?async(names,capability)=>{
  // All ordinary registry calls, including system-center's automatic usage
  // refresh, retain existing unsupported physical behavior. An arbitrary
  // second argument cannot enable a native or retained measurement.
  if(capability===undefined)return operations.measureTableStorage(names);
  if(capability!==token||used)throw fail();used=true;
  const at=time();
  if(snapshot&&(at<snapshot.pin.observedAt||at>=snapshot.pin.expiresAt))throw fail();
  // The reviewed SQLite physical contract is unsupported. Do not call
  // the ordinary adapter at all in this explicit logical lane: even a
  // misbound legacy adapter cannot cause an extra query or fallback.
  if(snapshot){
   const logical=measureRetainedLogicalTableBytes({captured:snapshot.captured,expectedDigest:snapshot.pin.digest,names});
   if(time()>=snapshot.pin.expiresAt)throw fail();
   return project(provider,logical,false,snapshot.pin.observedAt);
  }
  const logical=await operator.measure(names);time();return project(provider,logical,true,at);
 }: (...args)=>operations[name](...args);
 Object.freeze(api);
 return Object.freeze({api,measureLogical:names=>api.measureTableStorage(names,token),productionEligible:false});
}
// For a future trusted Cloud Manager composition. No numeric downcast/cost
// implication and no claim that this is the existing physical measurement.
// Reject arbitrary caller-created objects instead of displaying fake proof.
function projectLogicalStorageForCloudManager(result){
 if(!results.has(result))throw fail();
 return Object.freeze({supported:false,tables:Object.freeze([]),physicalBytes:null,logicalStorage:result.logicalStorage});
}
function projectQualifiedRetainedLogicalStorage(metric,observedAt){
 if(!require('./cloud-sqlite-logical-table-measurement').isCurrentRetainedLogicalStorage(metric))throw fail();
 return project(metric.provider,metric,true,observedAt);
}
module.exports={createStagedLogicalStorageRegistry,projectLogicalStorageForCloudManager,projectQualifiedRetainedLogicalStorage};
