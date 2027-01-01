// Staged native-attempt fence for typed alert-read and calendar-refresh decisions. Never imported by production.
// All acceptance and authorization proofs are test-local; no application ACK.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const calendarTable='ytmr_calendar_v1';
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const types=Object.freeze({'alert-mark-read':Object.freeze({model:'legacy-postgres-existing-upsert',receipt:'alert-read-fixture:'}),
 'calendar-refresh':Object.freeze({model:'legacy-postgres-calendar-existing-upsert',receipt:'calendar-refresh-fixture:'})});
// The new prospective calendar case must be an exact existing-row transition.
// It is still not admitted by a real authorization system: the fixture's
// independently accepted decision callback remains mandatory on every attempt.
function calendarDecisionValid(d){
 try{
  const op=d.operation,{before,after,receipt,result:effectResult}=d.effect;
  if(!eq(before,portable.canonicalRow(calendarTable,before))||!eq(after,portable.canonicalRow(calendarTable,after))||
   before.room_key!==op.scope||after.room_key!==op.scope||before.at_ms!==op.expectedVersion||sha(before.data)!==op.expectedDigest||
   !dec(before.at_ms)||!dec(after.at_ms)||BigInt(after.at_ms)<=BigInt(before.at_ms)||!Number.isSafeInteger(op.snapshot?.at)||
   after.at_ms!==String(op.snapshot.at)||after.data!==portable.canonicalJson(JSON.stringify(op.snapshot))||
   !dec(d.nativeCursor.before)||!dec(d.nativeCursor.after)||d.nativeCursor.after!==d.proof.cursor||BigInt(d.proof.cursor)!==BigInt(d.nativeCursor.before)+3n||
   d.proof.ready!==true||d.proof.schema!==portable.schemaVersion||!hex(d.proof.digest)||d.data?.digest!==d.proof.digest)return false;
  const {digest,...intent}=op;
  if(digest!==sha('isolated-calendar-refresh-v1\0'+JSON.stringify(intent)))return false;
  const expected={operationId:op.operationId,scope:op.scope,owner:op.owner,digest:op.digest,expectedDigest:op.expectedDigest,expectedVersion:op.expectedVersion,status:'applied_fixture',at:op.snapshot.at};
  return eq(effectResult,expected)&&eq(receipt,portable.canonicalRow('ytmr_private_config_v1',{name:'calendar-refresh-fixture:'+op.operationId,data:JSON.stringify(expected)}));
 }catch{return false;}
}
export const nativeAttemptFixtureMigration='CREATE TABLE fixture_native_attempt (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';
export function createNativeAttemptFixture({mode,transaction,decision,reservationId,baseDigest,verifyAccepted}={}){
 const type=decision?.type,definition=Object.hasOwn(types,type)?types[type]:null;
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||!uuid(reservationId)||!hex(baseDigest)||
 !definition||decision.productionEligible!==false||decision.applicationAck!==false||decision.authorityGranted!==false||
 !uuid(decision.operation?.operationId)||!hex(decision.operation.scope)||!hex(decision.operation.owner)||!hex(decision.decisionDigest)||
 decision.proof?.epoch!=='1'||decision.nativeCursor?.model!==definition.model||decision.effect?.receipt?.name!==definition.receipt+decision.operation.operationId)throw Error('unqualified fixture');
 const d=JSON.parse(JSON.stringify(decision)),{decisionDigest,...body}=d;
 if(sha(JSON.stringify(body))!==decisionDigest)throw Error('decision digest');
 if(type==='calendar-refresh'&&!calendarDecisionValid(d))throw Error('unqualified calendar fixture');
 const bind={operationId:d.operation.operationId,decisionDigest,reservationId,epoch:'1',scope:d.operation.scope,owner:d.operation.owner,
   baseCursor:d.nativeCursor.before,baseDigest,receiptDigest:sha(JSON.stringify(d.effect.receipt))};
 // Caller acceptance must bind the separately authenticated native base inventory proof.
 const inventory=q=>checkpoints.inventory({provider:'postgres',run:batch(q)});
 async function locked(q){
   const guard=await postgres.guard(q);
   if(guard.epoch!==1||guard.phase!=='active')throw Error('native authority unavailable');
   const accepted=await verifyAccepted({...bind});
   if(!accepted||!eq(accepted.binding,bind)||accepted.verified!==true)throw Error('acceptance unavailable');
   const s=await inventory(q),rows=await q('SELECT binding,reservation,attempts,committed FROM fixture_native_attempt WHERE op=$1 FOR UPDATE',[bind.operationId]);
   const row=rows[0];
   if(row&&(row.binding!==JSON.stringify(bind)||row.reservation!==reservationId))throw Error('reservation conflict');
   const attempts=row?JSON.parse(row.attempts):[];
   if(!Array.isArray(attempts)||attempts.length>8||!attempts.every(uuid)||new Set(attempts).size!==attempts.length||row&&attempts.length===0)throw Error('attempt record');
   const receipt=s.rows.get('ytmr_private_config_v1').get(JSON.stringify({name:d.effect.receipt.name}))?.value;
   if(row?.committed){
     if(!receipt||sha(JSON.stringify(receipt))!==bind.receiptDigest||guard.revision!==d.proof.cursor||s.digest!==d.proof.digest)throw Error('receipt conflict');
     return {done:true,attempts};
   }
   if(receipt||guard.revision!==bind.baseCursor||s.digest!==bind.baseDigest)throw Error('native base conflict');
   if(type==='calendar-refresh'&&!eq(s.rows.get(calendarTable).get(JSON.stringify({room_key:bind.scope}))?.value,d.effect.before))throw Error('calendar predecessor conflict');
   return {done:false,attempts};
 }
 async function claim(previous,next){
   if((previous!==null&&!uuid(previous))||!uuid(next))return result('invalid');
   return transaction(async q=>{
     const x=await locked(q),last=x.attempts.at(-1)??null;
     if(x.done)return result('committed_fixture',{attemptId:last});
     if(last===next)return result('claimed_fixture',{attemptId:next});
     if(last!==previous||x.attempts.includes(next)||x.attempts.length>=8)return result('stale');
     const attempts=JSON.stringify([...x.attempts,next]);
     if(last===null)await q('INSERT INTO fixture_native_attempt VALUES($1,$2,$3,$4,false)',[bind.operationId,JSON.stringify(bind),reservationId,attempts]);
     else await q('UPDATE fixture_native_attempt SET attempts=$2 WHERE op=$1',[bind.operationId,attempts]);
     return result('claimed_fixture',{attemptId:next});
   });
 }
 async function materialize(attemptId,{rollback=false}={}){
   if(!uuid(attemptId))return result('invalid');
   return transaction(async q=>{
     const x=await locked(q),last=x.attempts.at(-1);
     if(x.done)return result('committed_fixture',{attemptId:last});
     if(last!==attemptId)return result('stale');
     await q("SELECT set_config('ytmr.writer_epoch','1',true)");
     const ops=operations.operations('Neon',batch(q));
     if(type==='calendar-refresh'){
       const written=await ops.saveCalendar(d.effect.after);
       if(!Array.isArray(written)||written.length!==1||!eq(portable.canonicalRow(calendarTable,written[0]),d.effect.after))throw Error('calendar write unconfirmed');
     }else await ops.setOpsPreferences(d.operation.scope,d.effect.after.data);
     await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
     const guard=await postgres.guard(q),s=await inventory(q);
     if(guard.revision!==d.proof.cursor||s.digest!==d.proof.digest)throw Error('effect mismatch');
     await q('UPDATE fixture_native_attempt SET committed=true WHERE op=$1',[bind.operationId]);
     if(rollback)throw Error('synthetic rollback');
     return result('committed_fixture',{attemptId});
   });
 }
 // Independent transaction readback under same guard and base/receipt proof.
 async function read(){
   return transaction(async q=>{
     const x=await locked(q),last=x.attempts.at(-1)??null;
     return result(x.done?'committed_fixture':last?'claimed_fixture':'unclaimed_fixture',{attemptId:last});
   });
 }
 return Object.freeze({claim,materialize,read,productionEligible:false});
}
