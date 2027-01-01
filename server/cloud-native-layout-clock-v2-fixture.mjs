// Prospective version-2 layout CAS proof: immutable accepted timestamp and
// short edit lease, checked against the real PostgreSQL clock. No clock
// substitution, production routing, live admission or application ACK.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
import layouts from './phone-layout.js';
const {canonicalRow,schemaVersion,schemas}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const time=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const iso=x=>new Date(x).toISOString().replace(/Z$/,'000Z');
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const table='fixture_layout_clock_v2',layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const MAX_BYTES=4*1024*1024,MAX_INVENTORY=1024*1024;
const contract='native-layout-accepted-clock-fixture-v2';
const domain='isolated-layout-accepted-clock-v2\0';
const modelFor=type=>type==='layout-create'?'legacy-postgres-layout-create-accepted-clock-v2':'legacy-postgres-layout-update-accepted-clock-v2';
export const nativeLayoutClockV2FixtureMigration='CREATE TABLE '+table+' (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';

const names=Object.keys(schemas).sort(),cmp=([a],[b])=>a<b?-1:a>b?1:0;
const rowKey=(name,row)=>JSON.stringify(Object.fromEntries(schemas[name].keys.map(k=>[k,row[k]])));
function inventoryOf(rows){
 if(!(rows instanceof Map)||rows.size!==names.length)throw Error('Invalid inventory');
 const digests={};let count=0,bytes=0;
 for(const name of names){
  const data=rows.get(name);
  if(!(data instanceof Map))throw Error('Invalid inventory');
  for(const [key,item] of data){
   if(!exact(item,['value','digest']))throw Error('Invalid inventory');
   const value=canonicalRow(name,item.value),raw=JSON.stringify(value);
   if(!eq(value,item.value)||rowKey(name,value)!==key||sha(raw)!==item.digest||
    ++count>256||(bytes+=Buffer.byteLength(raw))>MAX_INVENTORY)throw Error('Invalid inventory');
  }
  digests[name]=sha(JSON.stringify([...data].map(([k,v])=>[k,v.digest]).sort(cmp)));
 }
 const digest=sha(JSON.stringify([schemaVersion,digests]));
 return {rows,digests,digest,count};
}
function checkedBase(base){
 if(!exact(base,['rows','digests','digest','count']))throw Error('Invalid inventory');
 const x=inventoryOf(base.rows);
 if(x.digest!==base.digest||x.count!==base.count||!eq(x.digests,base.digests))throw Error('Invalid inventory');
 return inventoryOf(new Map([...x.rows].map(([name,m])=>[name,new Map([...m].map(([k,v])=>[k,copy(v)]))])));
}
function pack(data){return {...data,rows:names.map(n=>[n,[...data.rows.get(n)].sort(cmp)])};}
// New proofs arise only from the pinned predecessor and a freshly accepted
// intent. Never convert a v1 synthetic-clock decision or receipt.
export function createIsolatedLayoutClockV2Decision({namespace,generation,scope,owner,epoch,head,acceptedAt,key}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||
 epoch!=='1'||!time(acceptedAt)||!Buffer.isBuffer(key)||key.length!==32||
 !exact(head,['sequence','decisionDigest','proof'])||typeof head.sequence!=='string'||!/^[0-7]$/.test(head.sequence)||!hex(head.decisionDigest)||
 !exact(head.proof,['ready','epoch','cursor','digest','schema'])||head.proof.ready!==true||head.proof.epoch!==epoch||
 !dec(head.proof.cursor)||BigInt(head.proof.cursor)>9223372036854775805n||!hex(head.proof.digest)||head.proof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const predecessor=copy(head),binding=Object.freeze({version:2,contract,namespace,generation,scope,owner,epoch,acceptedAt,head:predecessor});
 const bindingDigest=sha(JSON.stringify(binding)),codec=manager.codec(Buffer.from(key));
 function derive(type,base,input){
  const creating=type==='layout-create',model=modelFor(type);
  if(!['layout-create','layout-update'].includes(type)||!exact(input,['operationId','scope','owner','expectedVersion','layout','acceptedAt','expiresAt','digest'])||
   !uuid(input.operationId)||input.scope!==scope||input.owner!==owner||input.acceptedAt!==acceptedAt||input.expiresAt!==acceptedAt+60000||
   (creating?input.expectedVersion!==null:!dec(input.expectedVersion)||BigInt(input.expectedVersion)>=9223372036854775807n)||
   !eq(layouts.cleanLayout(input.layout),input.layout))throw Error('Invalid layout intent');
  const {operationId,expectedVersion,layout,expiresAt,digest}=input;
  const op={operationId,scope,owner,expectedVersion,layout,acceptedAt,expiresAt};
  if(sha(domain+type+'\0'+JSON.stringify(op))!==digest)throw Error('Invalid intent digest');
  const data=checkedBase(base);
  if(data.digest!==predecessor.proof.digest)throw Error('Base changed');
  const before=data.rows.get(layoutTable).get(JSON.stringify({room:scope}))?.value??null;
  if(creating?before!==null:before===null||before.updated!==expectedVersion||before.lease_until!==null)throw Error('Invalid layout predecessor');
  // The existing receipt namespaces are retained for operation UUID uniqueness
  // across v1/v2. Content and cryptographic domain are unequivocally versioned.
  const receiptName=(creating?'layout-create-fixture:':'layout-receipt:')+operationId,prior=data.rows.get(receiptTable);
  for(const prefix of ['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:','ai-share-revoke-fixture:'])
   if(prior.has(JSON.stringify({name:prefix+operationId})))throw Error('Operation already seen');
  const nextVersion=creating?String(acceptedAt):String(BigInt(expectedVersion)+1n>BigInt(acceptedAt)?BigInt(expectedVersion)+1n:BigInt(acceptedAt));
  const leaseUntil=acceptedAt+6000;
  const after=canonicalRow(layoutTable,{room:scope,layout:JSON.stringify(layout),updated:nextVersion,lease_until:iso(leaseUntil)});
  const result={version:2,model,operationId,scope,owner,expectedVersion,digest,acceptedAt,expiresAt,leaseUntil,status:'applied_fixture',updated:nextVersion};
  const receipt=canonicalRow(receiptTable,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[layoutTable,after],[receiptTable,receipt]])data.rows.get(n).set(rowKey(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const next=inventoryOf(data.rows),beforeCursor=predecessor.proof.cursor,afterCursor=String(BigInt(beforeCursor)+2n);
  const decision={version:2,type,bindingDigest,logicalSequence:String(BigInt(predecessor.sequence)+1n),
   previousDecisionDigest:predecessor.decisionDigest,operation:{...op,digest},nativeCursor:{model,before:beforeCursor,after:afterCursor},
   proof:{ready:true,epoch,cursor:afterCursor,digest:next.digest,schema:schemaVersion},effect:{before,after,receipt,result},
   data:pack(next),applicationAck:false,authorityGranted:false,productionEligible:false};
  const raw=JSON.stringify(decision),complete={...decision,decisionDigest:sha(raw)};
  if(Buffer.byteLength(JSON.stringify(complete))>MAX_BYTES)throw Error('Capacity');
  return complete;
 }
 const context=(type,op)=>contract+':'+bindingDigest+':'+type+':'+op.operationId+':'+op.digest;
 function seal(type,base,op){return codec.seal(JSON.stringify(derive(type,base,op)),context(type,op));}
 function verify(type,base,op,raw){
  const expected=JSON.stringify(derive(type,base,op));
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES||raw!==expected)throw Error('Decision mismatch');
  return JSON.parse(expected);
 }
 function open(type,base,op,cipher){
  if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX_BYTES*4/3)+64)throw Error('Capacity');
  return verify(type,base,op,codec.open(cipher,context(type,op)).toString());
 }
 return Object.freeze({derive,seal,open,verify,bindingDigest,productionEligible:false});
}
export function createNativeLayoutClockV2Fixture({mode,transaction,decision,decisionConfig,base,operation,reservationId,baseDigest,verifyAccepted,verifyAdmission}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||typeof verifyAdmission!=='function'||!uuid(reservationId)||!hex(baseDigest))throw Error('unqualified fixture');
 // Re-derive the complete byte-exact accepted decision instead of trusting
 // caller-supplied effect/clock fields or any v1 record.
 const raw=JSON.stringify(decision);
 const d=createIsolatedLayoutClockV2Decision(decisionConfig).verify(decision?.type,base,operation,raw);
 if(base.digest!==baseDigest)throw Error('decision mismatch');
 const bind=Object.freeze({contract,version:2,type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',
 scope:d.operation.scope,owner:d.operation.owner,baseCursor:d.nativeCursor.before,baseDigest,receiptDigest:sha(JSON.stringify(d.effect.receipt)),
 previousDecisionDigest:d.previousDecisionDigest,bindingDigest:d.bindingDigest,acceptedAt:d.operation.acceptedAt,expiresAt:d.operation.expiresAt,
 leaseUntil:d.effect.result.leaseUntil,updated:d.effect.result.updated});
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
   await checkClock(q);
   if(last===next)return result('claimed_fixture',{attemptId:next});
   if(last!==previous||x.attempts.includes(next)||x.attempts.length>=8)return result('stale');
   const attempts=[...x.attempts,next],raw=JSON.stringify(attempts);
   if(last===null)await exactAttemptWrite(q,'INSERT INTO '+table+' VALUES($1,$2,$3,$4,false)',[bind.operationId,bindingRaw,reservationId,raw],attempts,false);
   else await exactAttemptWrite(q,'UPDATE '+table+' SET attempts=$2 WHERE op=$1 AND attempts=$3 AND committed=false',[bind.operationId,raw,JSON.stringify(x.attempts)],attempts,false);
   await prove('claim',next);
   await checkClock(q);
   return result('claimed_fixture',{attemptId:next});
  });
 }
 // Real, schema-qualified PostgreSQL clock, never transaction-start time
 // and never fixture clock override. A long-delayed request cannot renew its
 // fixed 6-second edit lease or manufacture a new accepted version.
 const windowArgs=[iso(bind.acceptedAt),iso(bind.leaseUntil),iso(bind.expiresAt)];
 const clockSql='WITH clock AS MATERIALIZED (SELECT pg_catalog.clock_timestamp() AS now) SELECT now >= $1::timestamptz AND now < $2::timestamptz AND now < $3::timestamptz AS allowed FROM clock';
 async function checkClock(q){
  const rows=await q(clockSql,windowArgs);
  if(!Array.isArray(rows)||rows.length!==1||!exact(rows[0],['allowed'])||rows[0].allowed!==true)throw Error('accepted clock window unavailable');
 }
 async function materialize(attemptId,{rollback=false}={}){
  if(!uuid(attemptId))return result('invalid');
  return transaction(async q=>{
   const x=await locked(q,'materialize',attemptId),last=x.attempts.at(-1);
   if(x.done)return result('committed_fixture',{attemptId:last});
   if(last!==attemptId)return result('stale');
   await q("SELECT set_config('ytmr.writer_epoch','1',true)");
   await prove('materialize',attemptId);
   await checkClock(q);
   const projection=' RETURNING room,layout::text AS layout,updated::text AS updated,to_char(lease_until AT TIME ZONE \'UTC\',\'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\') AS lease_until';
   // This is a prospective explicit scoped CAS; the established legacy
   // receipt API still derives its version/lease from its mutation clock.
   // No caller SQL/table identifiers or host clock are accepted.
   let rows;
   if(d.type==='layout-create'){
    rows=await q('WITH clock AS MATERIALIZED (SELECT pg_catalog.clock_timestamp() AS now) INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until) SELECT $1,$2::jsonb,$3::bigint,$4::timestamptz FROM clock WHERE now >= $5::timestamptz AND now < $4::timestamptz AND now < $6::timestamptz ON CONFLICT(room) DO NOTHING'+projection,
     [bind.scope,d.effect.after.layout,bind.updated,windowArgs[1],windowArgs[0],windowArgs[2]]);
   }else{
    rows=await q('WITH clock AS MATERIALIZED (SELECT pg_catalog.clock_timestamp() AS now) UPDATE ytmr_phone_layout_v1 SET layout=$2::jsonb,updated=$3::bigint,lease_until=$4::timestamptz FROM clock WHERE room=$1 AND updated=$5::bigint AND layout=$6::jsonb AND lease_until IS NULL AND now >= $7::timestamptz AND now < $4::timestamptz AND now < $8::timestamptz'+projection,
     [bind.scope,d.effect.after.layout,bind.updated,windowArgs[1],d.effect.before.updated,d.effect.before.layout,windowArgs[0],windowArgs[2]]);
   }
   if(!Array.isArray(rows)||rows.length!==1||!exact(rows[0],['room','layout','updated','lease_until'])||!eq(canonicalRow(layoutTable,rows[0]),d.effect.after))throw Error('layout write unconfirmed');
   await prove('materialize',attemptId);
   await checkClock(q);
   await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES($1,$2::jsonb)',[d.effect.receipt.name,d.effect.receipt.data]);
   await proveInventory(q,true);
   await prove('commit',attemptId);
   await exactAttemptWrite(q,'UPDATE '+table+' SET committed=true WHERE op=$1 AND attempts=$2 AND committed=false',[bind.operationId,JSON.stringify(x.attempts)],x.attempts,true);
   await prove('commit',attemptId);
   if(rollback)throw Error('synthetic rollback');
   // This edit lease is not the writer-ownership lease. A commit response
   // can arrive after it ends; the exact receipt remains readable, but
   // no new mutation is authorized by the expired timestamp.
   await checkClock(q);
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
