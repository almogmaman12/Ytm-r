// Isolated native attempt fencing for the two already-modeled layout effects.
// No production caller, real clock/owner grant, or application ACK. This is a
// distinct test fixture while the other native effect adapters are evolving.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
import receipts from './cloud-receipts.js';
import intents from './cloud-layout-intent.js';
import layouts from './phone-layout.js';
import portable from './cloud-portable.js';
const {canonicalRow,schemaVersion}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const table='fixture_layout_native_attempt',layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const MAX_BYTES=4*1024*1024;
export const nativeLayoutAttemptFixtureMigration='CREATE TABLE '+table+' (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';
const decisionKeys=['version','type','bindingDigest','logicalSequence','previousDecisionDigest','operation','nativeCursor','proof','effect','data','applicationAck','authorityGranted','productionEligible','decisionDigest'];
function checkedDecision(value){
 const raw=JSON.stringify(value);
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES)throw Error('unqualified fixture');
 const d=JSON.parse(raw);
 if(!exact(d,decisionKeys)||d.version!==1||!['layout-update','layout-create'].includes(d.type)||!hex(d.bindingDigest)||!hex(d.previousDecisionDigest)||
 typeof d.logicalSequence!=='string'||!/^[1-8]$/.test(d.logicalSequence)||!hex(d.decisionDigest)||d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false)throw Error('unqualified fixture');
 const {decisionDigest,...body}=d;
 if(sha(JSON.stringify(body))!==decisionDigest)throw Error('decision digest');
 const op=d.operation,creating=d.type==='layout-create';
 if(!exact(op,['operationId','scope','owner','expectedVersion','layout','digest','expiresAt'])||
 !uuid(op.operationId)||!hex(op.scope)||!hex(op.owner)||!hex(op.digest)||!Number.isSafeInteger(op.expiresAt)||
 op.expiresAt<=60000||op.expiresAt>253402300799999||!eq(layouts.cleanLayout(op.layout),op.layout))throw Error('layout intent');
 const fixtureTime=op.expiresAt-60000;
 const {operationId,scope,owner,expectedVersion,layout}=op;
 const digest=creating?sha('isolated-layout-create-intent-v1\0'+JSON.stringify({operationId,scope,owner,expectedVersion,layout})):intents.requestDigest(op);
 if(digest!==op.digest||(creating?expectedVersion!==null:!dec(expectedVersion)||BigInt(expectedVersion)<=BigInt(fixtureTime)||BigInt(expectedVersion)>=9223372036854775807n))throw Error('layout intent');
 const nextVersion=creating?String(fixtureTime):String(BigInt(expectedVersion)+1n);
 const expectedResult={operationId,scope,owner,expectedVersion,digest,status:creating?'applied_fixture':'applied',version:nextVersion};
 const expectedLayout=canonicalRow(layoutTable,{room:scope,layout:JSON.stringify(layout),updated:nextVersion,
 lease_until:new Date(fixtureTime+6000).toISOString().replace(/Z$/,'000Z')});
 const expectedReceipt=canonicalRow(receiptTable,{name:(creating?'layout-create-fixture:':'layout-receipt:')+operationId,data:JSON.stringify(expectedResult)});
 if(!exact(d.effect,['before','after','receipt','result'])||
 (creating?d.effect.before!==null:!d.effect.before||d.effect.before.room!==scope||d.effect.before.updated!==expectedVersion||d.effect.before.lease_until!==null||
 !eq(canonicalRow(layoutTable,d.effect.before),d.effect.before))||
 !eq(d.effect.after,expectedLayout)||!eq(d.effect.receipt,expectedReceipt)||!eq(d.effect.result,expectedResult))throw Error('layout decision mismatch');
 if(!exact(d.nativeCursor,['model','before','after'])||
 d.nativeCursor.model!==(creating?'legacy-postgres-layout-create':'legacy-postgres-layout-update')||!dec(d.nativeCursor.before)||!dec(d.nativeCursor.after)||
 BigInt(d.nativeCursor.after)!==BigInt(d.nativeCursor.before)+2n||
 !exact(d.proof,['ready','epoch','cursor','digest','schema'])||d.proof.ready!==true||d.proof.epoch!=='1'||d.proof.cursor!==d.nativeCursor.after||
 d.proof.schema!==schemaVersion||!hex(d.proof.digest)||d.data?.digest!==d.proof.digest)throw Error('layout cursor mismatch');
 return {d,fixtureTime};
}
export function createNativeLayoutAttemptFixture({mode,transaction,decision,reservationId,baseDigest,verifyAccepted,verifyAdmission}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||typeof verifyAdmission!=='function'||!uuid(reservationId)||!hex(baseDigest))throw Error('unqualified fixture');
 const {d,fixtureTime}=checkedDecision(decision);
 const bind=Object.freeze({type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',
 scope:d.operation.scope,owner:d.operation.owner,baseCursor:d.nativeCursor.before,baseDigest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),
 previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest,fixtureTime});
 const bindingRaw=JSON.stringify(bind);
 const inventory=q=>checkpoints.inventory({provider:'postgres',run:batch(q)});
 async function prove(phase,attemptId=null){
  const accepted=await verifyAccepted(copy(bind));
  if(!exact(accepted,['binding','verified'])||accepted.verified!==true||!eq(accepted.binding,bind))throw Error('acceptance unavailable');
  const request={binding:copy(bind),phase,attemptId};
  const admission=await verifyAdmission(copy(request));
  if(!exact(admission,['binding','phase','attemptId','allowed'])||admission.allowed!==true||!eq(admission.binding,bind)||
     admission.phase!==phase||admission.attemptId!==attemptId)throw Error('fixture admission unavailable');
 }
 function checkedAttempt(rows){
  if(!Array.isArray(rows)||rows.length>1)throw Error('attempt record');
  if(!rows.length)return {done:false,attempts:[]};
  const row=rows[0];
  if(!exact(row,['op','binding','reservation','attempts','committed'])||row.op!==bind.operationId||row.binding!==bindingRaw||
  row.reservation!==reservationId||typeof row.committed!=='boolean'||typeof row.attempts!=='string')throw Error('reservation conflict');
  const attempts=JSON.parse(row.attempts);
  if(!Array.isArray(attempts)||!attempts.length||attempts.length>8||!attempts.every(uuid)||new Set(attempts).size!==attempts.length||
     JSON.stringify(attempts)!==row.attempts)throw Error('attempt record');
  return {done:row.committed,attempts};
 }
 async function proveInventory(q,done){
  const guard=await postgres.guard(q),s=await inventory(q);
  if(guard.epoch!==1||guard.phase!=='active')throw Error('native authority unavailable');
  const actualReceipt=s.rows.get(receiptTable).get(JSON.stringify({name:d.effect.receipt.name}))?.value;
  const actualLayout=s.rows.get(layoutTable).get(JSON.stringify({room:bind.scope}))?.value??null;
  if(done){
   if(!eq(actualReceipt,d.effect.receipt)||!eq(actualLayout,d.effect.after)||guard.revision!==d.proof.cursor||s.digest!==d.proof.digest)throw Error('receipt conflict');
  }else if(actualReceipt||!eq(actualLayout,d.effect.before)||guard.revision!==bind.baseCursor||s.digest!==bind.baseDigest)throw Error('native base conflict');
 }
 async function locked(q,phase,attemptId=null){
  // The same writer guard serializes claims, token changes, native writes,
  // receipt insertion and independent readback, including absent rows.
  const guard=await postgres.guard(q);
  if(guard.epoch!==1||guard.phase!=='active')throw Error('native authority unavailable');
  await prove(phase,attemptId);
  const record=checkedAttempt(await q('SELECT op,binding,reservation,attempts,committed FROM '+table+' WHERE op=$1 FOR UPDATE',[bind.operationId]));
  await proveInventory(q,record.done);
  await prove(phase,attemptId);
  return record;
 }
 async function exactAttemptWrite(q,sql,params,attempts,done){
  const observed=checkedAttempt(await q(sql+' RETURNING op,binding,reservation,attempts,committed',params));
  if(observed.done!==done||!eq(observed.attempts,attempts))throw Error('attempt outcome unconfirmed');
 }
 async function claim(previous,next){
  if((previous!==null&&!uuid(previous))||!uuid(next))return result('invalid');
  return transaction(async q=>{
   const x=await locked(q,'claim',next),last=x.attempts.at(-1)??null;
   if(x.done)return result('committed_fixture',{attemptId:last});
   if(last===next)return result('claimed_fixture',{attemptId:next});
   if(last!==previous||x.attempts.includes(next)||x.attempts.length>=8)return result('stale');
   const attempts=[...x.attempts,next],raw=JSON.stringify(attempts);
   if(last===null)await exactAttemptWrite(q,'INSERT INTO '+table+' VALUES($1,$2,$3,$4,false)',[bind.operationId,bindingRaw,reservationId,raw],attempts,false);
   else await exactAttemptWrite(q,'UPDATE '+table+' SET attempts=$2 WHERE op=$1 AND attempts=$3 AND committed=false',[bind.operationId,raw,JSON.stringify(x.attempts)],attempts,false);
   await prove('claim',next);
   return result('claimed_fixture',{attemptId:next});
  });
 }
 async function checkClock(q){
  // This must be a separately preprovisioned isolated database clock.
  // Never substitute an actual clock or set the host/system clock.
  const rows=await q('SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint::text AS ms');
  if(!Array.isArray(rows)||rows.length!==1||rows[0]?.ms!==String(fixtureTime))throw Error('fixture clock unavailable');
 }
 async function materialize(attemptId,{rollback=false}={}){
  if(!uuid(attemptId))return result('invalid');
  return transaction(async q=>{
   const x=await locked(q,'materialize',attemptId),last=x.attempts.at(-1);
   if(x.done)return result('committed_fixture',{attemptId:last});
   if(last!==attemptId)return result('stale');
   await q("SELECT set_config('ytmr.writer_epoch','1',true)");
   await q("SELECT set_config('ytmr.fixture_clock_ms',$1,true)",[String(fixtureTime)]);
   await q('SET LOCAL search_path=public,pg_catalog');
   await checkClock(q);
   await prove('materialize',attemptId);
   if(d.type==='layout-update'){
    // Reuse the real guarded layout mutation and receipt, in this same
    // transaction. Owner approval here is strictly an injected fixture proof.
    const api=receipts.layoutReceipts({fenced:fn=>fn(q),read:q,authorizeLocked:async (_q,principal)=>{
      if(principal.scope!==bind.scope||principal.owner!==bind.owner)throw Error('fixture admission unavailable');
      await prove('materialize',attemptId);return true;
    }});
    const applied=await api.applyLayoutOnce(d.operation);
    if(!eq(applied,d.effect.result))throw Error('layout native outcome conflict');
   }else{
    const created=await operations.operations('Neon',batch(q)).saveLayoutIfCurrent(bind.scope,d.operation.layout,null);
    if(!eq(created,{updated:d.effect.result.version}))throw Error('layout native outcome conflict');
    await prove('materialize',attemptId);
    await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
   }
   await checkClock(q);
   await proveInventory(q,true);
   await prove('commit',attemptId);
   await exactAttemptWrite(q,'UPDATE '+table+' SET committed=true WHERE op=$1 AND attempts=$2 AND committed=false',[bind.operationId,JSON.stringify(x.attempts)],x.attempts,true);
   await prove('commit',attemptId);
   if(rollback)throw Error('synthetic rollback');
   return result('committed_fixture',{attemptId});
  });
 }
 async function read(){
  return transaction(async q=>{
   const x=await locked(q,'read'),last=x.attempts.at(-1)??null;
   return result(x.done?'committed_fixture':last?'claimed_fixture':'unclaimed_fixture',{attemptId:last});
  });
 }
 return Object.freeze({claim,materialize,read,productionEligible:false});
}
