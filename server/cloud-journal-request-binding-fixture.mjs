// Disposable encrypted request-binding record codec. Not a production authority,
// not a user-data store, and never returns an application acknowledgement.
import {createHash} from 'node:crypto';
import manager from './cloud-manager.js';
import portable from './cloud-portable.js';
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
const MAX=1024*1024;
export function isolatedRequestBindingCodec({mode,key,historyBinding,scope,owner}={}){
 if(mode!=='fixture'||!Buffer.isBuffer(key)||key.length!==32||![historyBinding,scope,owner].every(hex))throw Error('invalid fixture binding');
 const codec=manager.codec(Buffer.from(key));
 const lookup=op=>{if(!uuid(op))throw Error('invalid operation');return sha('isolated-request-binding-id:'+historyBinding+':'+op);};
 const context=id=>'isolated-request-binding-v1:'+historyBinding+':'+id;
 function validate(value,op){
  if(!exact(value,['binding','request','decisionDigest'])||!hex(value.decisionDigest))throw Error('invalid request record');
  const {binding:b,request:r}=value,fields=['mode','provider','epoch','qualificationId','type','scope','owner','operationId','operationDigest','requestDigest','predecessor'];
  if(!exact(b,Object.hasOwn(b||{},'nativeAttemptContract')?[...fields,'nativeAttemptContract']:fields)||
   b.mode!=='staged'||b.provider!=='Neon'||b.epoch!=='1'||b.scope!==scope||b.owner!==owner||b.operationId!==op||
   ![b.qualificationId,b.operationDigest,b.requestDigest,b.predecessor].every(hex)||
   !['layout-update','layout-create','alert-mark-read','calendar-refresh','cloud-warning-enable'].includes(b.type)||
   (Object.hasOwn(b,'nativeAttemptContract')&&(!['alert-mark-read','calendar-refresh','layout-update','layout-create','cloud-warning-enable'].includes(b.type)||b.nativeAttemptContract!=='native-attempt-fenced-fixture-v1'))||
   !exact(r,['type','operation','expectedHead','time'])||r.type!==b.type||r.operation?.operationId!==op||r.operation.scope!==scope||r.operation.owner!==owner||
   r.operation.digest!==b.operationDigest||r.expectedHead?.recordDigest!==b.predecessor||r.expectedHead?.proof?.epoch!==b.epoch||
   !Number.isSafeInteger(r.time)||r.time<=0||sha(JSON.stringify(r))!==b.requestDigest)throw Error('invalid request record');
  return value;
 }
 function seal(value){
  const plain=JSON.stringify(value);
  if(typeof plain!=='string'||Buffer.byteLength(plain)>MAX)throw Error('request capacity');
  const canonical=JSON.parse(plain),op=canonical.binding?.operationId;
  const id=lookup(op);validate(canonical,op);
  return {id,cipher:codec.seal(plain,context(id))};
 }
 function open(op,cipher){
  const id=lookup(op);
  if(typeof cipher!=='string'||cipher.length>2*MAX||Buffer.from(cipher,'base64').toString('base64')!==cipher)throw Error('invalid cipher');
  const plain=codec.open(cipher,context(id)).toString('utf8');
  if(Buffer.byteLength(plain)>MAX)throw Error('request capacity');
  const value=JSON.parse(plain);
  if(JSON.stringify(value)!==plain)throw Error('noncanonical request');
  return validate(value,op);
 }
 return Object.freeze({lookup,seal,open,productionEligible:false});
}

// Separate global telemetry fixture record. No ordinary owner admission,
// generic orchestrator, quorum/archive, live service, or production ACK.
export const isolatedMetricPermission='synthetic-global-metrics-only';
export const isolatedMetricAttemptContract='native-ops-metric-refresh-attempt-fixture-v1';
export function isolatedMetricRequestBindingCodec({mode,key,historyBinding,scope,owner}={}){
 if(mode!=='fixture-metric'||!Buffer.isBuffer(key)||key.length!==32||![historyBinding,scope,owner].every(hex))throw Error('invalid metric fixture binding');
 const codec=manager.codec(Buffer.from(key));
 const lookup=op=>{if(!uuid(op))throw Error('invalid metric operation');return sha('isolated-metric-request-id:'+historyBinding+':'+op);};
 const context=id=>'isolated-metric-request-v1:'+historyBinding+':'+id;
 const canonicalCipher=v=>typeof v==='string'&&v.length>0&&v.length<=2*MAX&&Buffer.from(v,'base64').toString('base64')===v;
 const dec=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
 function validate(value,op){
  if(!exact(value,['binding','request','decisionDigest','nativeCipher'])||!hex(value.decisionDigest)||!canonicalCipher(value.nativeCipher))throw Error('invalid metric request record');
  const {binding:b,request:r}=value;
  if(!exact(b,['mode','provider','epoch','qualificationId','type','scope','owner','operationId','operationDigest','requestDigest','predecessor','nativeAttemptContract','permission','nativeCipherDigest'])||
    b.mode!=='staged-metric'||b.provider!=='Neon'||b.epoch!=='1'||b.type!=='ops-metric-refresh'||b.scope!==scope||b.owner!==owner||b.operationId!==op||
    b.nativeAttemptContract!==isolatedMetricAttemptContract||b.permission!==isolatedMetricPermission||
    ![b.qualificationId,b.operationDigest,b.requestDigest,b.predecessor,b.nativeCipherDigest].every(hex)||b.nativeCipherDigest!==sha(value.nativeCipher)||
    !exact(r,['type','operation','expectedHead','time'])||r.type!==b.type||
    !exact(r.operation,['operationId','scope','owner','expectedDigest','boot','day','name','calls','errors','ms','digest'])||
    r.operation.operationId!==op||r.operation.scope!==scope||r.operation.owner!==owner||r.operation.digest!==b.operationDigest||!hex(r.operation.expectedDigest)||
    typeof r.operation.boot!=='string'||!/^[a-f0-9]{32}$/.test(r.operation.boot)||r.operation.name!=='Diagnostics / setup'||
    ![r.operation.calls,r.operation.errors,r.operation.ms].every(dec)||BigInt(r.operation.errors)>BigInt(r.operation.calls)||
    !exact(r.expectedHead,['sequence','decisionDigest','proof','recordDigest'])||r.expectedHead.recordDigest!==b.predecessor||
    typeof r.expectedHead.sequence!=='string'||!/^[0-7]$/.test(r.expectedHead.sequence)||!hex(r.expectedHead.decisionDigest)||
    !exact(r.expectedHead.proof,['ready','epoch','cursor','digest','schema'])||r.expectedHead.proof.ready!==true||r.expectedHead.proof.epoch!==b.epoch||
    !dec(r.expectedHead.proof.cursor)||!hex(r.expectedHead.proof.digest)||r.expectedHead.proof.schema!==portable.schemaVersion||
    !Number.isSafeInteger(r.time)||r.time<=0||r.time>253402300739999||r.operation.day!==new Date(r.time).toISOString().slice(0,10)||
    sha(JSON.stringify(r))!==b.requestDigest)throw Error('invalid metric request record');
  return value;
 }
 function seal(value){
  const plain=JSON.stringify(value);
  if(typeof plain!=='string'||Buffer.byteLength(plain)>MAX)throw Error('metric request capacity');
  const canonical=JSON.parse(plain),op=canonical.binding?.operationId;
  const id=lookup(op);validate(canonical,op);
  return {id,cipher:codec.seal(plain,context(id))};
 }
 function open(op,cipher){
  const id=lookup(op);
  if(!canonicalCipher(cipher))throw Error('invalid metric cipher');
  const plain=codec.open(cipher,context(id)).toString('utf8');
  if(Buffer.byteLength(plain)>MAX)throw Error('metric request capacity');
  const value=JSON.parse(plain);
  if(JSON.stringify(value)!==plain)throw Error('noncanonical metric request');
  return validate(value,op);
 }
 return Object.freeze({lookup,seal,open,productionEligible:false});
}
