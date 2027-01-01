// Isolated native retry of one prospective synthetic connected-device
// activity. No real connection claim, device metadata change, enrollment,
// password/token disclosure, production replay or application ACK.
import {createHash,randomBytes} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
import {createIsolatedDeviceConnectedEffect} from './cloud-device-connected-effect-fixture.mjs';
const {canonicalJson,schemaVersion}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const table='fixture_device_connected_native_attempt',activityTable='ytmr_device_activity_v1',deviceTable='ytmr_devices_v1',receiptTable='ytmr_private_config_v1';
const contract='native-device-connected-attempt-fixture-v1';
export const nativeDeviceConnectedAttemptFixtureMigration='CREATE TABLE '+table+' (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';
const cmp=([a],[b])=>a<b?-1:a>b?1:0;
// Reuse the established closed effect codec and verify the unchanged
// ciphertext against the exact pinned inventory. No new effect registry
// admission, generic settings patch, or re-interpretation of old history.
export function createNativeDeviceConnectedAttemptFixture({mode,transaction,effectConfig,base,operation,cipher,reservationId,verifyAccepted,authorize}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||typeof authorize!=='function'||!uuid(reservationId))throw Error('unqualified fixture');
 const effect=createIsolatedDeviceConnectedEffect(effectConfig),d=effect.open(base,operation,cipher);
 if(d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false||d.journalSequence!=='1'||
 !exact(d.nativeCursor,['model','before','after'])||d.nativeCursor.model!=='legacy-postgres-device-connected-insert'||
 !dec(d.nativeCursor.before)||!dec(d.nativeCursor.after)||BigInt(d.nativeCursor.after)!==BigInt(d.nativeCursor.before)+2n||
 !exact(d.proof,['ready','epoch','cursor','digest','schema'])||d.proof.ready!==true||d.proof.epoch!=='1'||
 d.proof.cursor!==d.nativeCursor.after||d.proof.schema!==schemaVersion||!hex(d.proof.digest)||d.data.digest!==d.proof.digest)throw Error('unqualified fixture');

 // The unchanged prospective effect already validates the complete
 // canonical inventory, room token hash, existing unpaused device,
 // exact data digest, event absence and sealed content. This retry scope
 // is deliberately narrower: never append before captured lastSeen, or
 // at/before that device's previous scoped activity timestamp.
 const captured=base.rows.get(deviceTable).get(JSON.stringify({id:d.operation.deviceId}))?.value;
 const metadata=JSON.parse(captured?.data??'null');
 if(!metadata||!Number.isSafeInteger(metadata.created)||metadata.created<0||!Number.isSafeInteger(metadata.lastSeen)||
    metadata.lastSeen<metadata.created||metadata.lastSeen>d.operation.at)throw Error('nonmonotonic device metadata');
 for(const {value:row} of base.rows.get(activityTable).values()){
  if(row.room_key!==d.operation.scope)continue;
  const event=JSON.parse(row.data);
  if(event?.deviceId===d.operation.deviceId&&BigInt(row.at_ms)>=BigInt(d.operation.at))throw Error('nonmonotonic device activity');
 }
 // Existing device prospective effect predates newer prospective types.
 // Keep UUID uniqueness across those receipt namespaces too, without
 // enabling any type in the actual registry or history.
 for(const prefix of ['ai-share-revoke-fixture:','listening-youtube-disable-fixture:','ai-schedule-snapshot-fixture:'])
   if(base.rows.get(receiptTable).has(JSON.stringify({name:prefix+d.operation.operationId})))throw Error('operation already seen');
 // Sort the full canonical row inventory only for this stable native proof
 // digest; the existing encrypted effect's own encoding remains unchanged.
 const packed={...d,data:{...d.data,rows:[...d.data.rows].sort(cmp).map(([name,m])=>[name,[...m].sort(cmp)])}};
 const decisionDigest=sha(contract+'\0'+JSON.stringify(packed));
 const bind=Object.freeze({contract,version:1,type:'device-connected',operationId:d.operation.operationId,decisionDigest,
 reservationId,epoch:'1',scope:d.operation.scope,owner:d.operation.owner,baseCursor:d.nativeCursor.before,baseDigest:base.digest,
 receiptDigest:sha(JSON.stringify(d.effect.receipt)),bindingDigest:effect.bindingDigest,cipherDigest:sha(cipher),
 eventId:d.operation.eventId,deviceId:d.operation.deviceId,expectedDeviceDigest:d.operation.expectedDeviceDigest,at:d.operation.at});
 const bindingRaw=JSON.stringify(bind);
 const inventory=q=>checkpoints.inventory({provider:'postgres',run:batch(q)});
 async function prove(phase,attemptId=null){
  const accepted=await verifyAccepted(copy(bind));
  if(!exact(accepted,['binding','verified'])||accepted.verified!==true||!eq(accepted.binding,bind))throw Error('acceptance unavailable');
  // No grant from a stored decision or earlier phase can authorize a new
  // request. Each check binds a fresh nonce and short validity window to the
  // exact scope/device/event, accepted operation, and attempt.
  // These are synthetic authorization callbacks, not real owner passkeys.
  const issuedAt=Date.now(),started=performance.now();
  if(!Number.isSafeInteger(issuedAt)||!Number.isSafeInteger(issuedAt+5000))throw Error('fixture admission unavailable');
  const request={binding:copy(bind),phase,attemptId,nonce:randomBytes(32).toString('hex'),issuedAt,expiresAt:issuedAt+5000};
  const admission=await authorize(copy(request)),checkedAt=Date.now();
  if(!exact(admission,['verified','challenge'])||admission.verified!==true||!eq(admission.challenge,request)||
     !Number.isSafeInteger(checkedAt)||checkedAt<issuedAt||checkedAt>request.expiresAt||performance.now()-started>5000)throw Error('fixture admission unavailable');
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
  const actualEvent=s.rows.get(activityTable).get(JSON.stringify({id:bind.eventId}))?.value;
  const actualDevice=s.rows.get(deviceTable).get(JSON.stringify({id:bind.deviceId}))?.value;
  if(!actualDevice||sha(actualDevice.data)!==bind.expectedDeviceDigest)throw Error('native base conflict');
  if(done){
   if(!eq(actualReceipt,d.effect.receipt)||!eq(actualEvent,d.effect.after)||guard.revision!==d.proof.cursor||s.digest!==d.proof.digest)throw Error('receipt conflict');
  }else if(actualReceipt||actualEvent||guard.revision!==bind.baseCursor||s.digest!==bind.baseDigest)throw Error('native base conflict');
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
   // The full pinned source and existing writer guard establish exact
   // device/event predecessor (including absence). The real named insert
   // uses ON CONFLICT DO NOTHING; it cannot acknowledge zero rows as a
   // connected event. After the append, read the exact scoped latest event
   // in the SAME transaction before writing the terminal receipt.
   await ops.appendActivity([d.effect.after]);
   const rows=await ops.readActivity(bind.scope,String(bind.at-1),bind.deviceId);
   if(!Array.isArray(rows)||rows.length!==1||!exact(rows[0],['data'])||typeof rows[0].data!=='string'||
      canonicalJson(rows[0].data)!==d.effect.after.data)throw Error('activity write unconfirmed');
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
