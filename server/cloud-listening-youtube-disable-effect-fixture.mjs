// Isolated one-setting change only: exclude non-music YouTube history.
// No runtime route, queue, replay, provider certification or authority proof.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
import listening from './listening-stats.js';
const {canonicalRow,schemaVersion,schemas,canonicalJson}=portable;
const table='ytmr_listening_settings_v1',receipts='ytmr_private_config_v1';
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


// canonicalJson validates duplicate keys and lossless numeric lexemes.
// Only the known top-level boolean is changed, never stringify a parsed
// document (which can round unknown wide JSON numerals).
function disableYoutube(raw){
 const canonical=canonicalJson(raw);
 const view=listening.cleanSettings(JSON.parse(canonical));
 if(canonical[0]!=='{'||view.enabled!==true||view.includeYoutube!==true)throw Error('Unsupported predecessor');
 const needle='"includeYoutube":true';let depth=0;
 for(let i=0;i<canonical.length;i++){
  const ch=canonical[i];
  if(ch==='"'){
   if(depth===1&&(canonical[i-1]==='{'||canonical[i-1]===',')&&canonical.startsWith(needle,i)&&[',','}'].includes(canonical[i+needle.length]))
    return canonicalJson(canonical.slice(0,i)+'"includeYoutube":false'+canonical.slice(i+needle.length));
   for(i++;i<canonical.length;i++){if(canonical[i]==='\\')i++;else if(canonical[i]==='"')break;}
  }else if(ch==='{'||ch==='[')depth++;
  else if(ch==='}'||ch===']')depth--;
 }
 throw Error('Missing exact setting');
}
export function createIsolatedListeningYoutubeDisableEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-listening-settings-cas',fixtureTime,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 function intent(op){
  if(!exact(op,['operationId','scope','owner','expectedSettingsDigest','at','digest'])||!id(op.operationId)||op.scope!==scope||op.owner!==owner||!hex(op.expectedSettingsDigest)||op.at!==fixtureTime)throw Error('Invalid settings intent');
  const i={operationId:op.operationId,scope,owner,expectedSettingsDigest:op.expectedSettingsDigest,at:fixtureTime};
  if(op.digest!==sha('isolated-listening-youtube-disable-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const rowKey=JSON.stringify({room:scope}),prior=data.rows.get(table).get(rowKey);
  const receiptName='listening-youtube-disable-fixture:'+op.operationId;
  const prefixes=['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:','ai-share-revoke-fixture:','listening-youtube-disable-fixture:'];
  if(!prior||prior.digest!==op.expectedSettingsDigest||prefixes.some(p=>data.rows.get(receipts).has(JSON.stringify({name:p+op.operationId}))))throw Error('Conflict');
  const after=canonicalRow(table,{room:scope,data:disableYoutube(prior.value.data)});
  const result={operationId:op.operationId,scope,owner,digest:op.digest,at:op.at,status:'applied_fixture'};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const next=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+2n),digest:next.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{before:prior.value,after,receipt,result},data:next,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');return body;}
 function context(op){return 'isolated-listening-youtube-disable:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64||Buffer.from(cipher,'base64').toString('base64')!==cipher||codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');return x;}
 return Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
}
