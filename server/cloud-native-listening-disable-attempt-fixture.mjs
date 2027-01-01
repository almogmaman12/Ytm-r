// Isolated native attempt recovery for the exact existing prospective
// listening-youtube-disable-v1 effect. Only true -> false for one scoped
// setting; no historical deletion, privacy relaxation, runtime queue,
// hosted qualification, owner grant or application acknowledgement.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
import {createIsolatedListeningYoutubeDisableEffect} from './cloud-listening-youtube-disable-effect-fixture.mjs';
const {canonicalJson,schemaVersion}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const table='fixture_listening_disable_native_attempt',settingsTable='ytmr_listening_settings_v1',receiptTable='ytmr_private_config_v1';
const contract='native-listening-youtube-disable-attempt-fixture-v1';
export const nativeListeningDisableAttemptFixtureMigration='CREATE TABLE '+table+' (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';
const cmp=([a],[b])=>a<b?-1:a>b?1:0;
// Reuse the established closed effect codec and verify the unchanged
// ciphertext against the exact pinned inventory. No new effect registry
// admission, generic settings patch, or re-interpretation of old history.
export function createNativeListeningDisableAttemptFixture({mode,transaction,effectConfig,base,operation,cipher,reservationId,verifyAccepted,verifyAdmission}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||typeof verifyAdmission!=='function'||!uuid(reservationId))throw Error('unqualified fixture');
 const effect=createIsolatedListeningYoutubeDisableEffect(effectConfig),d=effect.open(base,operation,cipher);
 if(d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false||d.journalSequence!=='1'||
 !exact(d.nativeCursor,['model','before','after'])||d.nativeCursor.model!=='legacy-postgres-listening-settings-cas'||
 !dec(d.nativeCursor.before)||!dec(d.nativeCursor.after)||BigInt(d.nativeCursor.after)!==BigInt(d.nativeCursor.before)+2n||
 !exact(d.proof,['ready','epoch','cursor','digest','schema'])||d.proof.ready!==true||d.proof.epoch!=='1'||
 d.proof.cursor!==d.nativeCursor.after||d.proof.schema!==schemaVersion||!hex(d.proof.digest)||d.data.digest!==d.proof.digest)throw Error('unqualified fixture');
 // Sort the full canonical row inventory only for this stable native proof
 // digest; the existing encrypted effect's own encoding remains unchanged.
 const packed={...d,data:{...d.data,rows:[...d.data.rows].sort(cmp).map(([name,m])=>[name,[...m].sort(cmp)])}};
 const decisionDigest=sha(contract+'\0'+JSON.stringify(packed));
 const bind=Object.freeze({contract,version:1,type:'listening-youtube-disable',operationId:d.operation.operationId,decisionDigest,
 reservationId,epoch:'1',scope:d.operation.scope,owner:d.operation.owner,baseCursor:d.nativeCursor.before,baseDigest:base.digest,
 receiptDigest:sha(JSON.stringify(d.effect.receipt)),bindingDigest:effect.bindingDigest,cipherDigest:sha(cipher),
 expectedSettingsDigest:d.operation.expectedSettingsDigest,at:d.operation.at});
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
  const actualSettings=s.rows.get(settingsTable).get(JSON.stringify({room:bind.scope}))?.value;
  if(done){
   if(!eq(actualReceipt,d.effect.receipt)||!eq(actualSettings,d.effect.after)||guard.revision!==d.proof.cursor||s.digest!==d.proof.digest)throw Error('receipt conflict');
  }else if(actualReceipt||!eq(actualSettings,d.effect.before)||guard.revision!==bind.baseCursor||s.digest!==bind.baseDigest)throw Error('native base conflict');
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
   // PostgreSQL's native JSON text differs from the lossless canonical
   // JSON spelling. Read exact provider data under the already-held writer
   // guard, verify canonical equality, then CAS with the exact raw string.
   // Never parse/stringify unknown wide preferences, never upsert absence.
   const raw=await ops.getListeningSettings(bind.scope);
   if(typeof raw!=='string'||canonicalJson(raw)!==d.effect.before.data)throw Error('settings predecessor unconfirmed');
   const stored=await ops.setListeningSettings(bind.scope,d.effect.after.data,raw);
   if(typeof stored!=='string'||canonicalJson(stored)!==d.effect.after.data)throw Error('settings write unconfirmed');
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
