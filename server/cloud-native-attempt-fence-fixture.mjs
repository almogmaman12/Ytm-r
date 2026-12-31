// Staged native-attempt fence for one typed alert-read decision. Never imported by production.
// All acceptance and authorization proofs are test-local; no application ACK.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
export const nativeAttemptFixtureMigration='CREATE TABLE fixture_native_attempt (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';
export function createNativeAttemptFixture({mode,transaction,decision,reservationId,baseDigest,verifyAccepted}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||!uuid(reservationId)||!hex(baseDigest)||
 decision?.type!=='alert-mark-read'||decision.productionEligible!==false||decision.applicationAck!==false||decision.authorityGranted!==false||
 !uuid(decision.operation?.operationId)||!hex(decision.operation.scope)||!hex(decision.operation.owner)||!hex(decision.decisionDigest)||
 decision.proof?.epoch!=='1'||decision.nativeCursor?.model!=='legacy-postgres-existing-upsert'||decision.effect?.receipt?.name!=='alert-read-fixture:'+decision.operation.operationId)throw Error('unqualified fixture');
 const d=JSON.parse(JSON.stringify(decision)),{decisionDigest,...body}=d;
 if(sha(JSON.stringify(body))!==decisionDigest)throw Error('decision digest');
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
     await operations.operations('Neon',batch(q)).setOpsPreferences(d.operation.scope,d.effect.after.data);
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
