// Isolated prospective revoke of ONE active AI share. Not a live dispatcher,
// owner grant verifier, history admission, offline queue or replay protocol.
// All data-plane calls below are for trusted disposable SQL fixture adapters.
import {createHash,randomBytes} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
import checkpoint from './cloud-checkpoints.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
const {canonicalRow,schemaVersion,schemas}=portable;
const table='ytmr_ai_shares_v1',receipts='ytmr_private_config_v1';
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

const shareId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
function tombstone(row){
 return canonicalRow(table,{id:row.id,room:row.room,secret_hash:null,slot:null,config:'{}',history:'[]',synced:null,
 requests:'0',bytes:'0',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:0,saved_bytes:'0'});
}
export function createIsolatedAiShareRevokeEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-ai-share-revoke',fixtureTime,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 function intent(op){
  if(!exact(op,['operationId','scope','owner','shareId','expectedShareDigest','at','digest'])||!id(op.operationId)||op.scope!==scope||op.owner!==owner||!shareId(op.shareId)||!hex(op.expectedShareDigest)||op.at!==fixtureTime)throw Error('Invalid revoke intent');
  const i={operationId:op.operationId,scope,owner,shareId:op.shareId,expectedShareDigest:op.expectedShareDigest,at:fixtureTime};
  if(op.digest!==sha('isolated-ai-share-revoke-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const rowKey=JSON.stringify({id:op.shareId}),prior=data.rows.get(table).get(rowKey);
  const receiptName='ai-share-revoke-fixture:'+op.operationId;
  const prefixes=['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:','ai-share-revoke-fixture:'];
  if(!prior||prior.value.room!==scope||prior.value.slot===null||!hex(prior.value.secret_hash)||prior.digest!==op.expectedShareDigest||prefixes.some(p=>data.rows.get(receipts).has(JSON.stringify({name:p+op.operationId}))))throw Error('Conflict');
  const after=tombstone(prior.value);
  // No previous configuration, document history, secret hash or bearer secret
  // is copied into the operation or receipt. The decision inventory is sensitive
  // and must remain encrypted inside an isolated fixture; never export it.
  const result={operationId:op.operationId,scope,owner,digest:op.digest,shareId:op.shareId,at:op.at,status:'revoked_fixture'};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const next=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+2n),digest:next.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{beforeDigest:prior.digest,after,receipt,result},data:next,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');return body;}
 function context(op){return 'isolated-ai-share-revoke:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64||Buffer.from(cipher,'base64').toString('base64')!==cipher||codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');return x;}
 return Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
}
// Materializer fixture consumes one attempt, obtains a fresh bound challenge
// from an independently supplied SYNTHETIC authorization oracle inside the
// locked transaction, never accepts a grant stored in the decision, and
// never retries a dispatched write on failure. Real deployment must bind to
// existing owner authentication and prove fencing/receipt durability first.
export function createIsolatedAiShareRevokeMaterializer({effect,provider,transaction,authorize,now=Date.now}={}){
 if(effect?.productionEligible!==false||!['postgres','d1','turso'].includes(provider)||typeof transaction!=='function'||typeof authorize!=='function'||typeof now!=='function')throw Error('Invalid materializer');
 let attempted=false;
 const names={postgres:'Neon',d1:'Cloudflare D1',turso:'Turso'},status=(state)=>Object.freeze({status:state,productionEligible:false,applicationAck:false,authorityGranted:false});
 const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
 const snap=q=>checkpoint.inventory({provider,run:batch(q)});
 async function verify(decision){
  try{return await transaction(async q=>{
   if(provider==='postgres'){const g=await postgres.guard(q);if(g.epoch!==1||g.phase!=='active'||g.revision!==decision.proof.cursor)return status('unconfirmed');}
   const data=await snap(q),r=data.rows.get(receipts).get(JSON.stringify({name:decision.effect.receipt.name}));
   if(data.digest!==decision.proof.digest||r?.digest!==sha(JSON.stringify(decision.effect.receipt)))return status('unconfirmed');
   const row=data.rows.get(table).get(JSON.stringify({id:decision.operation.shareId}));
   return row?.digest===sha(JSON.stringify(decision.effect.after))?status('verified_fixture'):status('unconfirmed');
  });}catch{return status('unconfirmed');}
 }
 async function materialize(base,op){
  if(attempted)return status('fresh_request_required');
  attempted=true;
  let dispatched=false,decision;
  try{
   decision=effect.effect(base,op);
   const outcome=await transaction(async q=>{
    if(provider==='postgres'){const g=await postgres.guard(q);if(g.epoch!==1||g.phase!=='active'||g.revision!==effect.binding.baseProof.cursor)return status('conflict');}
    if((await snap(q)).digest!==effect.binding.baseProof.digest)return status('conflict');
    const issuedAt=now();if(!clock(issuedAt))return status('authorization_required');
    const challenge=Object.freeze({nonce:randomBytes(32).toString('hex'),bindingDigest:effect.bindingDigest,
      operationDigest:decision.operation.digest,scope:decision.operation.scope,owner:decision.operation.owner,issuedAt,expiresAt:issuedAt+5000});
    const grant=await authorize(challenge);const checkedAt=now();
    if(!exact(grant,['verified','challenge'])||grant.verified!==true||!exact(grant.challenge,Object.keys(challenge))||
     Object.keys(challenge).some(k=>grant.challenge[k]!==challenge[k])||!clock(checkedAt)||checkedAt<issuedAt||checkedAt>challenge.expiresAt)return status('authorization_required');
    if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    dispatched=true;
    if(!await operations.operations(names[provider],batch(q)).revokeShare(decision.operation.scope,decision.operation.shareId))throw Error('Unconfirmed revoke');
    const receipt=decision.effect.receipt;
    await q(provider==='postgres'?'INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)':'INSERT INTO ytmr_private_config_v1(name,data) VALUES (?1,?2)',[receipt.name,receipt.data]);
    if(provider==='postgres'&&(await postgres.guard(q)).revision!==decision.proof.cursor)throw Error('Fence mismatch');
    if((await snap(q)).digest!==decision.proof.digest)throw Error('Inventory mismatch');
    return status('committed_fixture');
   });
   if(outcome.status==='committed_fixture')return verify(decision);return outcome;
  }catch{return dispatched&&decision?verify(decision):status('unconfirmed');}
 }
 // Readback derives the exact decision again; no mutation/replay through it.
 return Object.freeze({materialize,readback:(base,op)=>verify(effect.effect(base,op)),productionEligible:false});
}
