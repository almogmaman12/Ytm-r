// Disposable encrypted request-binding record codec. Not a production authority,
// not a user-data store, and never returns an application acknowledgement.
import {createHash} from 'node:crypto';
import manager from './cloud-manager.js';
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
