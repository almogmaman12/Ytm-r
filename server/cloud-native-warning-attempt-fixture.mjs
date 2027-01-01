// Isolated native attempt fencing for one existing warning preference:
// a named category toggles false -> true, no notification delivery, no
// global telemetry, no runtime admission, and no automatic sensitive replay.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
const {canonicalRow,canonicalJson,schemaVersion}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const table='fixture_warning_native_attempt',prefsTable='ytmr_ops_prefs_v1',receiptTable='ytmr_private_config_v1';
const categories=['quota','provider','sync','routing','backup'];
const MAX_BYTES=4*1024*1024;
export const nativeWarningAttemptFixtureMigration='CREATE TABLE '+table+' (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';
const decisionKeys=['version','type','bindingDigest','logicalSequence','previousDecisionDigest','operation','nativeCursor','proof','effect','data','applicationAck','authorityGranted','productionEligible','decisionDigest'];
function checkedDecision(value){
 const raw=JSON.stringify(value);
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES)throw Error('unqualified fixture');
 const d=JSON.parse(raw);
 if(!exact(d,decisionKeys)||d.version!==1||d.type!=='cloud-warning-enable'||!hex(d.bindingDigest)||!hex(d.previousDecisionDigest)||
 typeof d.logicalSequence!=='string'||!/^[1-8]$/.test(d.logicalSequence)||!hex(d.decisionDigest)||d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false)throw Error('unqualified fixture');
 const {decisionDigest,...body}=d;
 if(sha(JSON.stringify(body))!==decisionDigest)throw Error('decision digest');
 const op=d.operation;
 if(!exact(op,['operationId','scope','owner','expectedDigest','category','enabled','at','digest'])||
 !uuid(op.operationId)||!hex(op.scope)||!hex(op.owner)||!hex(op.digest)||!hex(op.expectedDigest)||
 !categories.includes(op.category)||op.enabled!==true||!time(op.at)||op.at===0)throw Error('warning intent');
 const {operationId,scope,owner,expectedDigest,category,enabled,at,digest}=op;
 if(digest!==sha('isolated-cloud-warning-enable-v1\0'+JSON.stringify({operationId,scope,owner,expectedDigest,category,enabled,at})))throw Error('warning intent');
 if(!exact(d.effect,['before','after','receipt','result'])||!exact(d.effect.before,['scope','data'])||
 d.effect.before.scope!==scope||!eq(d.effect.before,canonicalRow(prefsTable,d.effect.before))||sha(d.effect.before.data)!==expectedDigest)throw Error('warning predecessor');
 // This is the existing closed typed model. Unknown/legacy preference
 // schemas are refused, never normalized or overwritten by this fixture.
 const p=JSON.parse(d.effect.before.data);
 if(!exact(p,['readAt','push','documents','calendar','cloud'])||!time(p.readAt)||
 !['push','documents','calendar'].every(k=>typeof p[k]==='boolean')||!exact(p.cloud,categories)||
 !categories.every(k=>typeof p.cloud[k]==='boolean')||p.cloud[category]!==false||
 canonicalJson(JSON.stringify(p))!==d.effect.before.data)throw Error('unsupported warning preference');
 const expectedAfter=canonicalRow(prefsTable,{scope,data:JSON.stringify({...p,cloud:{...p.cloud,[category]:true}})});
 const expectedResult={operationId,scope,owner,digest,expectedDigest,category,enabled:true,at,status:'applied_fixture'};
 const expectedReceipt=canonicalRow(receiptTable,{name:'cloud-warning-enable-fixture:'+operationId,data:JSON.stringify(expectedResult)});
 if(!eq(d.effect.after,expectedAfter)||!eq(d.effect.receipt,expectedReceipt)||!eq(d.effect.result,expectedResult))throw Error('warning decision mismatch');
 if(!exact(d.nativeCursor,['model','before','after'])||d.nativeCursor.model!=='legacy-postgres-warning-enable-existing-upsert'||!dec(d.nativeCursor.before)||!dec(d.nativeCursor.after)||
 BigInt(d.nativeCursor.after)!==BigInt(d.nativeCursor.before)+3n||
 !exact(d.proof,['ready','epoch','cursor','digest','schema'])||d.proof.ready!==true||d.proof.epoch!=='1'||d.proof.cursor!==d.nativeCursor.after||
 d.proof.schema!==schemaVersion||!hex(d.proof.digest)||d.data?.digest!==d.proof.digest)throw Error('warning cursor mismatch');
 return d;
}
export function createNativeWarningAttemptFixture({mode,transaction,decision,reservationId,baseDigest,verifyAccepted,verifyAdmission}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||typeof verifyAdmission!=='function'||!uuid(reservationId)||!hex(baseDigest))throw Error('unqualified fixture');
 const d=checkedDecision(decision);
 const bind=Object.freeze({type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',
 scope:d.operation.scope,owner:d.operation.owner,baseCursor:d.nativeCursor.before,baseDigest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),
 previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest,category:d.operation.category,at:d.operation.at});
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
  const actualPrefs=s.rows.get(prefsTable).get(JSON.stringify({scope:bind.scope}))?.value;
  if(done){
   if(!eq(actualReceipt,d.effect.receipt)||!eq(actualPrefs,d.effect.after)||guard.revision!==d.proof.cursor||s.digest!==d.proof.digest)throw Error('receipt conflict');
  }else if(actualReceipt||!eq(actualPrefs,d.effect.before)||guard.revision!==bind.baseCursor||s.digest!==bind.baseDigest)throw Error('native base conflict');
 }
 async function locked(q,phase,attemptId=null){
  // The active guard serializes exact base verification, attempt ownership,
  // mutation and receipt. There is no unfenced read/modify/write window.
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
 async function materialize(attemptId,{rollback=false}={}){
  if(!uuid(attemptId))return result('invalid');
  return transaction(async q=>{
   const x=await locked(q,'materialize',attemptId),last=x.attempts.at(-1);
   if(x.done)return result('committed_fixture',{attemptId:last});
   if(last!==attemptId)return result('stale');
   await q("SELECT set_config('ytmr.writer_epoch','1',true)");
   await prove('materialize',attemptId);
   const ops=operations.operations('Neon',batch(q));
   // Exact predecessor CAS is established by the full inventory and scope
   // under the held writer guard. Use the named existing-row UPSERT, whose
   // measured native model is +3 (two statement triggers + receipt INSERT).
   // The production conditional UPDATE CAS is +2 and requires a separately
   // versioned typed proof; never reinterpret this fixture as that model.
   const stored=await ops.setOpsPreferences(bind.scope,d.effect.after.data);
   if(stored!==d.effect.after.data)throw Error('warning write unconfirmed');
   await prove('materialize',attemptId);
   await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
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
