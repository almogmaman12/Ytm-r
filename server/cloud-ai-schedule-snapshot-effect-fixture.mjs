// Isolated one-person synthetic schedule snapshot append/truncation only.
// No document/share creation, reconfiguration, revoke, real owner grant,
// history admission, automatic queue or production replay. The actual named
// CAS is tested under the local engine's transaction with a synthetic grant.
import {createHash,randomBytes} from 'node:crypto';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
import checkpoint from './cloud-checkpoints.js';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import shares from './ai-shares.js';
const {canonicalRow,canonicalJson,schemaVersion,schemas}=portable;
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


const syntheticName='Synthetic Employee';
const shareId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const safeRevision=x=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
const same=(a,b)=>canonicalJson(JSON.stringify(a))===canonicalJson(JSON.stringify(b));
function projection(raw){
 if(!Array.isArray(raw)||raw.length>32)throw Error('Invalid synthetic shifts');
 const seen=new Set();
 return raw.map(x=>{
  if(!exact(x,['date','start','end','role'])||typeof x.date!=='string'||x.date.length!==10||typeof x.start!=='string'||x.start.length!==5||typeof x.end!=='string'||x.end.length!==5||!['קבלה','טכנאי'].includes(x.role))throw Error('Invalid synthetic shift');
  const key=x.date+'|'+x.start+'|'+x.end;
  // Avoid duplicate or locale-order-dependent equivalent time rows in this
  // narrow fixture. The live extraction parser is unchanged.
  if(seen.has(key))throw Error('Ambiguous synthetic shift');seen.add(key);
  return {date:x.date,start:x.start,end:x.end,role:x.role};
 });
}
function configFor(row,id,version){
 const cfg=JSON.parse(row.config);
 if(!exact(cfg,['source','mode','employee','aliases','weeklyPrefix','retainRevisions','allowOffline','allowIcs','allowUnsaved','configVersion'])||
   cfg.source!==id||cfg.mode!=='schedule'||cfg.employee!==syntheticName||cfg.configVersion!==version||cfg.weeklyPrefix!==''||
   !exact(cfg.aliases,['קבלה','טכנאי'])||!Array.isArray(cfg.aliases['קבלה'])||cfg.aliases['קבלה'].length!==0||!Array.isArray(cfg.aliases['טכנאי'])||cfg.aliases['טכנאי'].length!==0||
   !Number.isInteger(cfg.retainRevisions)||cfg.retainRevisions<1||cfg.retainRevisions>8||!['allowOffline','allowIcs','allowUnsaved'].every(k=>typeof cfg[k]==='boolean'))throw Error('Invalid synthetic share grant');
 return cfg;
}
function verifiedHistory(row,cfg,at){
 const history=JSON.parse(row.history);
 if(!Array.isArray(history)||history.length>cfg.retainRevisions)throw Error('Invalid snapshot history');
 let previousRevision=null,previousAt=at;
 for(const entry of history){
  if(!exact(entry,['checksum','revision','content','at'])||!safeRevision(entry.revision)||entry.revision<1||!clock(entry.at)||entry.at>=previousAt||
   (previousRevision!==null&&entry.revision!==previousRevision-1)||!hex(entry.checksum)||
   !exact(entry.content,['name','timezone','shifts','weeks','warnings'])||entry.content.name!==syntheticName||
   !Array.isArray(entry.content.shifts)||entry.content.shifts.length>32||!Array.isArray(entry.content.warnings)||entry.content.warnings.length)throw Error('Invalid prior projection');
  const shifts=entry.content.shifts.map(x=>{
   if(!exact(x,['date','start','end','role','durationMinutes']))throw Error('Invalid prior shift');
   return {date:x.date,start:x.start,end:x.end,role:x.role};
  });
  const content=shares.snapshot(cfg,{schedule:{shifts:projection(shifts)}});
  if(!same(content,entry.content)||sha(JSON.stringify(content))!==entry.checksum)throw Error('Invalid prior checksum or personal projection');
  previousRevision=entry.revision;previousAt=entry.at;
 }
 // Retained history may omit older revisions but cannot skip an interior one.
 return history;
}
export function createIsolatedAiScheduleSnapshotEffect({namespace,generation,scope,owner,epoch,baseProof,fixtureTime,authorizedShareId,authorizedConfigVersion,key:secret}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!clock(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(secret)||secret.length!==32||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!cursor(baseProof.cursor)||!hex(baseProof.digest)||baseProof.schema!==schemaVersion||!shareId(authorizedShareId)||!shareId(authorizedConfigVersion))throw Error('Invalid fixture binding');
 const proof=Object.freeze({...baseProof}),binding=Object.freeze({namespace,generation,scope,owner,epoch,nativeRevisionModel:'legacy-postgres-ai-schedule-snapshot',fixtureTime,authorizedShareId,authorizedConfigVersion,employee:syntheticName,baseProof:proof}),bindingDigest=sha(JSON.stringify(binding));
 const codec=manager.codec(Buffer.from(secret));
 function intent(op){
  if(!exact(op,['operationId','scope','owner','shareId','configVersion','expectedRevision','expectedShareDigest','shifts','at','digest'])||!id(op.operationId)||op.scope!==scope||op.owner!==owner||op.shareId!==authorizedShareId||op.configVersion!==authorizedConfigVersion||!safeRevision(op.expectedRevision)||!hex(op.expectedShareDigest)||op.at!==fixtureTime)throw Error('Invalid snapshot intent');
  const i={operationId:op.operationId,scope,owner,shareId:authorizedShareId,configVersion:authorizedConfigVersion,expectedRevision:op.expectedRevision,expectedShareDigest:op.expectedShareDigest,shifts:projection(op.shifts),at:fixtureTime};
  if(op.digest!==sha('isolated-ai-schedule-snapshot-v1\0'+JSON.stringify(i)))throw Error('Invalid intent digest');
  return {...i,digest:op.digest};
 }
 function effect(base,input){
  const op=intent(input),data=cloneValidated(base);
  if(data.digest!==proof.digest)throw Error('Base changed');
  const rowKey=JSON.stringify({id:op.shareId}),prior=data.rows.get(table).get(rowKey);
  const receiptName='ai-schedule-snapshot-fixture:'+op.operationId;
  const prefixes=['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:','ai-share-revoke-fixture:','listening-youtube-disable-fixture:','ai-schedule-snapshot-fixture:'];
  if(!prior||prior.value.room!==scope||prior.value.slot===null||!hex(prior.value.secret_hash)||prior.digest!==op.expectedShareDigest||prefixes.some(p=>data.rows.get(receipts).has(JSON.stringify({name:p+op.operationId}))))throw Error('Conflict');
  const before=prior.value,cfg=configFor(before,op.shareId,op.configVersion),history=verifiedHistory(before,cfg,op.at);
  if((history[0]?.revision??0)!==op.expectedRevision||before.synced!==null&&BigInt(before.synced)>=BigInt(op.at)||
   history.length&&(before.synced===null||BigInt(before.synced)<BigInt(history[0].at))||!history.length&&before.synced!==null)throw Error('Stale revision or clock');
  const content=shares.snapshot(cfg,{schedule:{shifts:op.shifts}}),contentRaw=JSON.stringify(content),checksum=sha(contentRaw);
  if(Buffer.byteLength(contentRaw)>58000||history[0]?.checksum===checksum||!safeRevision(op.expectedRevision+1))throw Error('Unsupported unchanged or oversized snapshot');
  const revision=op.expectedRevision+1,next=[{checksum,revision,content,at:op.at},...history].slice(0,cfg.retainRevisions);
  const after=canonicalRow(table,{...before,history:JSON.stringify(next),synced:String(op.at),streak:0});
  // Only immutable operation identity, exact new own revision/checksum and
  // scope in the terminal receipt. No bearer hash, actual content or path.
  const result={operationId:op.operationId,scope,owner,digest:op.digest,shareId:op.shareId,revision,checksum,at:op.at,status:'snapshot_fixture'};
  const receipt=canonicalRow(receipts,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[table,after],[receipts,receipt]])data.rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const nextData=inv(data.rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+2n),digest:nextData.digest,schema:schemaVersion};
  return {operation:op,journalSequence:'1',nativeCursor:{model:binding.nativeRevisionModel,before:proof.cursor,after:afterProof.cursor},proof:afterProof,effect:{beforeDigest:prior.digest,expectedConfigDigest:sha(before.config),expectedHistoryDigest:sha(before.history),expectedSynced:before.synced,after,receipt,result},data:nextData,productionEligible:false,applicationAck:false,authorityGranted:false};
 }
 function encode(value){const body=JSON.stringify({...value,data:packed(value.data)});if(Buffer.byteLength(body)>MAX)throw Error('Capacity');return body;}
 function context(op){return 'isolated-ai-schedule-snapshot:'+bindingDigest+':'+op.operationId+':'+op.digest;}
 function seal(base,op){const x=effect(base,op);return codec.seal(encode(x),context(x.operation));}
 function open(base,op,cipher){const x=effect(base,op);if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX*4/3)+64||Buffer.from(cipher,'base64').toString('base64')!==cipher||codec.open(cipher,context(x.operation)).toString()!==encode(x))throw Error('Decision mismatch');return x;}
 return Object.freeze({binding,bindingDigest,effect,seal,open,productionEligible:false});
}
// Materializer fixture consumes one attempt, obtains a fresh bound challenge
// from an independently supplied SYNTHETIC authorization oracle inside the
// locked transaction, never accepts a grant stored in the decision, and
// never retries a dispatched write on failure. Real deployment must bind to
// existing owner authentication and prove fencing/receipt durability first.
export function createIsolatedAiScheduleSnapshotMaterializer({effect,provider,transaction,authorize,now=Date.now}={}){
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
    const issuedAt=now();if(!clock(issuedAt)||!clock(issuedAt+5000))return status('authorization_required');
    const challenge=Object.freeze({nonce:randomBytes(32).toString('hex'),bindingDigest:effect.bindingDigest,
      operationDigest:decision.operation.digest,scope:decision.operation.scope,owner:decision.operation.owner,shareId:decision.operation.shareId,configVersion:decision.operation.configVersion,issuedAt,expiresAt:issuedAt+5000});
    const grant=await authorize(challenge);const checkedAt=now();
    if(!exact(grant,['verified','challenge'])||grant.verified!==true||!exact(grant.challenge,Object.keys(challenge))||
     Object.keys(challenge).some(k=>grant.challenge[k]!==challenge[k])||!clock(checkedAt)||checkedAt<issuedAt||checkedAt>challenge.expiresAt)return status('authorization_required');
    if(provider==='postgres')await q("SELECT set_config('ytmr.writer_epoch','1',true)");
    const ops=operations.operations(names[provider],batch(q)),op=decision.operation;
    const prior=await ops.readShareSnapshot(op.scope,op.shareId);
    if(!prior||typeof prior.config!=='string'||typeof prior.history!=='string'||
      sha(canonicalJson(prior.config))!==decision.effect.expectedConfigDigest||
      sha(canonicalJson(prior.history))!==decision.effect.expectedHistoryDigest||prior.synced!==decision.effect.expectedSynced)return status('conflict');
    dispatched=true;
    if(!await ops.saveShareSnapshotIfCurrent(op.scope,op.shareId,{configVersion:op.configVersion,
      history:decision.effect.after.history,synced:decision.effect.after.synced,expectedConfig:prior.config,expectedHistory:prior.history}))throw Error('Unconfirmed snapshot');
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
