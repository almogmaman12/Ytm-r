// Isolated synthetic encrypted-backup refresh. No actual user backup,
// private key, PC code, production authorization, historical admission or replay.
// This fixture only supports one existing opaque synthetic backup.
import {createHash,randomBytes} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
import checkpoint from './cloud-checkpoints.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
const {canonicalRow,schemaVersion,schemas}=portable;
const table='ytmr_companion_backup_v1',receipts='ytmr_private_config_v1';
const names=Object.keys(schemas).sort(),MAX=1024*1024;
const localEffects=new WeakSet();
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

// Canonical standard base64 of fixed synthetic opaque bytes only. The
// candidate bytes are pinned separately in the fixture binding; the intent
// contains only their digest, not an arbitrary user-supplied envelope.
function syntheticEnvelope(raw){
 if(typeof raw!=='string'||raw.length<88||raw.length>344||!(/^[A-Za-z0-9+/]+={0,2}$/.test(raw)))throw Error('Invalid synthetic envelope');
 const bytes=Buffer.from(raw,'base64');
 if(bytes.length<64||bytes.length>256||bytes.toString('base64')!==raw)throw Error('Invalid synthetic envelope');
 return raw;
}
export function createIsolatedCompanionBackupRefreshEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,syntheticNextEnvelope,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const next=syntheticEnvelope(syntheticNextEnvelope),nextDigest=sha(next);
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-existing-companion-backup-upsert',fixtureTime,nextDigest,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 function intent(op){
  if(!exact(op,['operationId','scope','owner','expectedBackupDigest','nextEnvelopeDigest','at','digest'])||!id(op.operationId)||op.scope!==scope||op.owner!==owner||
    !hex(op.expectedBackupDigest)||op.nextEnvelopeDigest!==nextDigest||op.at!==fixtureTime)throw Error('Invalid backup intent');
  const i={operationId:op.operationId,scope,owner,expectedBackupDigest:op.expectedBackupDigest,nextEnvelopeDigest:op.nextEnvelopeDigest,at:fixtureTime};
  if(op.digest!==sha('isolated-companion-backup-refresh-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const rowKey=JSON.stringify({room:scope}),prior=data.rows.get(table).get(rowKey);
  const receiptName='companion-backup-refresh-fixture:'+op.operationId;
  // This independent fixture does not change the shared history registry.
  // Conservatively decline any retained receipt-like name with this UUID.
  if(!prior||prior.digest!==op.expectedBackupDigest||[...data.rows.get(receipts).values()].some(r=>r.value.name.endsWith(':'+op.operationId)))throw Error('Conflict');
  if(syntheticEnvelope(prior.value.envelope)===next||BigInt(prior.value.updated)<0n||BigInt(prior.value.updated)>=BigInt(fixtureTime))throw Error('Non-increasing or unchanged backup');
  const after=canonicalRow(table,{room:scope,envelope:next,updated:String(fixtureTime)});
  // No envelope or prior backup bytes enter the operation/receipt. The full
  // synthetic decision including after is encrypted and never exposed live.
  const result={operationId:op.operationId,scope,owner,digest:op.digest,previousDigest:prior.digest,nextEnvelopeDigest:nextDigest,updated:after.updated,status:'applied_fixture'};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const expected=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+3n),digest:expected.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{beforeDigest:prior.digest,after,receipt,result},data:expected,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');return body;}
 function context(op){return 'isolated-companion-backup-refresh:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64||Buffer.from(cipher,'base64').toString('base64')!==cipher||codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');return x;}
 const instance=Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
 localEffects.add(instance);return instance;
}
// One-shot isolated materialization. Fresh purpose-bound authorization
// before the native write and immediately prior to commit; an expired/revoked
// grant rolls back the entire effect and receipt. No stored grant/replay.
export function createIsolatedCompanionBackupRefreshMaterializer({effect,provider,transaction,authorize,now=Date.now,mode}={}){
 if(mode!=='isolated-local'||!localEffects.has(effect)||effect?.productionEligible!==false||!['postgres','d1','turso'].includes(provider)||typeof transaction!=='function'||typeof authorize!=='function'||typeof now!=='function')throw Error('Invalid materializer');
 let attempted=false;
 const names={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'},status=(state)=>Object.freeze({status:state,productionEligible:false,applicationAck:false,authorityGranted:false});
 const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
 const snap=q=>checkpoint.inventory({provider,run:batch(q)});
 async function authorized(purpose,decision){
  const issuedAt=now();if(!clock(issuedAt)||issuedAt>253402300734999)return false;
  const challenge=Object.freeze({nonce:randomBytes(32).toString('hex'),bindingDigest:effect.bindingDigest,operationDigest:decision.operation.digest,
    scope:decision.operation.scope,owner:decision.operation.owner,purpose,issuedAt,expiresAt:issuedAt+5000});
  const grant=await authorize(challenge),checkedAt=now();
  return exact(grant,['verified','challenge'])&&grant.verified===true&&exact(grant.challenge,Object.keys(challenge))&&
    Object.keys(challenge).every(k=>grant.challenge[k]===challenge[k])&&clock(checkedAt)&&checkedAt>=issuedAt&&checkedAt<=challenge.expiresAt;
 }
 async function verify(decision){
  try{return await transaction(async q=>{
   if(!await authorized('readback',decision))return status('authorization_required');
   if(provider==='postgres'){const g=await postgres.guard(q);if(g.epoch!==1||g.phase!=='active'||g.revision!==decision.proof.cursor)return status('unconfirmed');}
   const data=await snap(q),r=data.rows.get(receipts).get(JSON.stringify({name:decision.effect.receipt.name}));
   if(data.digest!==decision.proof.digest||r?.digest!==sha(JSON.stringify(decision.effect.receipt)))return status('unconfirmed');
   const row=data.rows.get(table).get(JSON.stringify({room:decision.operation.scope}));
   return row?.digest===sha(JSON.stringify(decision.effect.after))?status('verified_fixture'):status('unconfirmed');
  });}catch{return status('unconfirmed');}
 }
 async function materialize(base,op,cipher){
  if(attempted)return status('fresh_request_required');
  attempted=true;
  let dispatched=false,decision;
  try{
   decision=effect.open(base,op,cipher);
   const outcome=await transaction(async q=>{
    if(provider==='postgres'){const g=await postgres.guard(q);if(g.epoch!==1||g.phase!=='active'||g.revision!==effect.binding.baseProof.cursor)return status('conflict');}
    if((await snap(q)).digest!==effect.binding.baseProof.digest)return status('conflict');
    if(!await authorized('materialize',decision))return status('authorization_required');
    if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    const ops=operations.operations(names[provider],batch(q));
    dispatched=true;
    const saved=await ops.putCompanionBackup(decision.effect.after);
    const row=Array.isArray(saved)&&saved.length===1?saved[0]:null,after=decision.effect.after;
    if(!exact(row,['room','envelope','updated'])||row.room!==after.room||row.envelope!==after.envelope||row.updated!==after.updated)throw Error('Unconfirmed backup refresh');
    const receipt=decision.effect.receipt;
    await q(provider==='postgres'?'INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)':'INSERT INTO ytmr_private_config_v1(name,data) VALUES (?1,?2)',[receipt.name,receipt.data]);
    if(provider==='postgres'&&(await postgres.guard(q)).revision!==decision.proof.cursor)throw Error('Fence mismatch');
    if((await snap(q)).digest!==decision.proof.digest)throw Error('Inventory mismatch');
    if(!await authorized('commit',decision))throw Error('Authorization revoked');
    return status('committed_fixture');
   });
   if(outcome.status==='committed_fixture')return verify(decision);return outcome;
  }catch{return dispatched&&decision?verify(decision):status('unconfirmed');}
 }
 return Object.freeze({materialize,readback:(base,op,cipher)=>verify(effect.open(base,op,cipher)),productionEligible:false});
}
