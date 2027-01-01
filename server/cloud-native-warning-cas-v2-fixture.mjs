// Isolated version-2 native attempt proof for a conditional warning UPDATE:
// a named category toggles false -> true, no notification delivery, no
// global telemetry, no runtime admission, and no automatic sensitive replay.
import {createHash} from 'node:crypto';
import postgres from './cloud-postgres.js';
import operations from './cloud-operations.js';
import checkpoints from './cloud-checkpoints.js';
import portable from './cloud-portable.js';
import manager from './cloud-manager.js';
const {canonicalRow,canonicalJson,schemaVersion,schemas}=portable;
const sha=x=>createHash('sha256').update(x).digest('hex'),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=x=>JSON.parse(JSON.stringify(x));
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=253402300739999;
const batch=q=>async list=>{const out=[];for(const {sql,params} of list)out.push(await q(sql,params));return out;};
const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
const table='fixture_warning_native_cas_v2',prefsTable='ytmr_ops_prefs_v1',receiptTable='ytmr_private_config_v1';
const categories=['quota','provider','sync','routing','backup'];
const MAX_BYTES=4*1024*1024,MAX_INVENTORY=1024*1024;
const model='legacy-postgres-warning-enable-existing-update-cas-v2';
const contract='native-warning-cas-fixture-v2';
const domain='isolated-cloud-warning-enable-cas-v2\0';
export const nativeWarningCasV2FixtureMigration='CREATE TABLE '+table+' (op text PRIMARY KEY,binding text NOT NULL,reservation text NOT NULL,attempts text NOT NULL,committed boolean NOT NULL)';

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
// Deliberately separate from the v1 typed registry/history. A new v2
// decision must be derived from an exact pinned predecessor and expressly
// domain-separated intent; an old committed decision cannot be upgraded.
export function createIsolatedWarningCasV2Decision({namespace,generation,scope,owner,epoch,head,fixtureTime,key}={}){
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||
 epoch!=='1'||!time(fixtureTime)||fixtureTime===0||!Buffer.isBuffer(key)||key.length!==32||
 !exact(head,['sequence','decisionDigest','proof'])||typeof head.sequence!=='string'||!/^[0-7]$/.test(head.sequence)||!hex(head.decisionDigest)||
 !exact(head.proof,['ready','epoch','cursor','digest','schema'])||head.proof.ready!==true||head.proof.epoch!==epoch||
 !dec(head.proof.cursor)||BigInt(head.proof.cursor)>9223372036854775805n||!hex(head.proof.digest)||head.proof.schema!==schemaVersion)throw Error('Invalid fixture binding');
 const predecessor=copy(head),binding=Object.freeze({version:2,contract,model,namespace,generation,scope,owner,epoch,fixtureTime,head:predecessor});
 const bindingDigest=sha(JSON.stringify(binding)),codec=manager.codec(Buffer.from(key));
 function derive(base,input){
  if(!exact(input,['operationId','scope','owner','expectedDigest','category','enabled','at','digest'])||!uuid(input.operationId)||
   input.scope!==scope||input.owner!==owner||!hex(input.expectedDigest)||!categories.includes(input.category)||input.enabled!==true||
   input.at!==fixtureTime)throw Error('Invalid warning intent');
  const {operationId,expectedDigest,category,enabled,at,digest}=input;
  const op={operationId,scope,owner,expectedDigest,category,enabled,at};
  if(sha(domain+JSON.stringify(op))!==digest)throw Error('Invalid intent digest');
  const data=checkedBase(base);
  if(data.digest!==predecessor.proof.digest)throw Error('Base changed');
  const before=data.rows.get(prefsTable).get(JSON.stringify({scope}))?.value;
  if(!before||sha(before.data)!==expectedDigest)throw Error('Invalid warning predecessor');
  // Keep the same receipt ID namespace as v1, so that the exact immutable
  // UUID cannot be reused across versions. Receipt CONTENT is versioned.
  const receiptName='cloud-warning-enable-fixture:'+operationId,prior=data.rows.get(receiptTable);
  for(const prefix of ['layout-receipt:','alert-read-fixture:','layout-create-fixture:','calendar-refresh-fixture:','ops-metric-refresh-fixture:','cloud-warning-enable-fixture:','device-connected-fixture:'])
   if(prior.has(JSON.stringify({name:prefix+operationId})))throw Error('Operation already seen');
  const p=JSON.parse(before.data);
  if(!exact(p,['readAt','push','documents','calendar','cloud'])||!time(p.readAt)||
   !['push','documents','calendar'].every(k=>typeof p[k]==='boolean')||!exact(p.cloud,categories)||
   !categories.every(k=>typeof p.cloud[k]==='boolean')||p.cloud[category]!==false||
   canonicalJson(JSON.stringify(p))!==before.data)throw Error('Unsupported warning preference');
  const after=canonicalRow(prefsTable,{scope,data:JSON.stringify({...p,cloud:{...p.cloud,[category]:true}})});
  const result={version:2,model,operationId,scope,owner,digest,expectedDigest,category,enabled:true,at,status:'applied_fixture'};
  const receipt=canonicalRow(receiptTable,{name:receiptName,data:JSON.stringify(result)});
  for(const [n,r] of [[prefsTable,after],[receiptTable,receipt]])data.rows.get(n).set(rowKey(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const next=inventoryOf(data.rows),beforeCursor=predecessor.proof.cursor,afterCursor=String(BigInt(beforeCursor)+2n);
  const decision={version:2,type:'cloud-warning-enable',bindingDigest,logicalSequence:String(BigInt(predecessor.sequence)+1n),
   previousDecisionDigest:predecessor.decisionDigest,operation:{...op,digest},nativeCursor:{model,before:beforeCursor,after:afterCursor},
   proof:{ready:true,epoch,cursor:afterCursor,digest:next.digest,schema:schemaVersion},effect:{before,after,receipt,result},
   data:pack(next),applicationAck:false,authorityGranted:false,productionEligible:false};
  const raw=JSON.stringify(decision),complete={...decision,decisionDigest:sha(raw)};
  if(Buffer.byteLength(JSON.stringify(complete))>MAX_BYTES)throw Error('Capacity');
  return complete;
 }
 const context=op=>contract+':'+bindingDigest+':'+op.operationId+':'+op.digest;
 function seal(base,op){return codec.seal(JSON.stringify(derive(base,op)),context(op));}
 function verify(base,op,raw){
  const expected=JSON.stringify(derive(base,op));
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES||raw!==expected)throw Error('Decision mismatch');
  return JSON.parse(expected);
 }
 function open(base,op,cipher){
  if(typeof cipher!=='string'||cipher.length>Math.ceil(MAX_BYTES*4/3)+64)throw Error('Capacity');
  return verify(base,op,codec.open(cipher,context(op)).toString());
 }
 return Object.freeze({derive,seal,open,verify,bindingDigest,productionEligible:false});
}

const decisionKeys=['version','type','bindingDigest','logicalSequence','previousDecisionDigest','operation','nativeCursor','proof','effect','data','applicationAck','authorityGranted','productionEligible','decisionDigest'];
function checkedDecision(value){
 const raw=JSON.stringify(value);
 if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES)throw Error('unqualified fixture');
 const d=JSON.parse(raw);
 if(!exact(d,decisionKeys)||d.version!==2||d.type!=='cloud-warning-enable'||!hex(d.bindingDigest)||!hex(d.previousDecisionDigest)||
 typeof d.logicalSequence!=='string'||!/^[1-8]$/.test(d.logicalSequence)||!hex(d.decisionDigest)||d.applicationAck!==false||d.authorityGranted!==false||d.productionEligible!==false)throw Error('unqualified fixture');
 const {decisionDigest,...body}=d;
 if(sha(JSON.stringify(body))!==decisionDigest)throw Error('decision digest');
 const op=d.operation;
 if(!exact(op,['operationId','scope','owner','expectedDigest','category','enabled','at','digest'])||
 !uuid(op.operationId)||!hex(op.scope)||!hex(op.owner)||!hex(op.digest)||!hex(op.expectedDigest)||
 !categories.includes(op.category)||op.enabled!==true||!time(op.at)||op.at===0)throw Error('warning intent');
 const {operationId,scope,owner,expectedDigest,category,enabled,at,digest}=op;
 if(digest!==sha(domain+JSON.stringify({operationId,scope,owner,expectedDigest,category,enabled,at})))throw Error('warning intent');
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
 const expectedResult={version:2,model,operationId,scope,owner,digest,expectedDigest,category,enabled:true,at,status:'applied_fixture'};
 const expectedReceipt=canonicalRow(receiptTable,{name:'cloud-warning-enable-fixture:'+operationId,data:JSON.stringify(expectedResult)});
 if(!eq(d.effect.after,expectedAfter)||!eq(d.effect.receipt,expectedReceipt)||!eq(d.effect.result,expectedResult))throw Error('warning decision mismatch');
 if(!exact(d.nativeCursor,['model','before','after'])||d.nativeCursor.model!==model||!dec(d.nativeCursor.before)||!dec(d.nativeCursor.after)||
 BigInt(d.nativeCursor.after)!==BigInt(d.nativeCursor.before)+2n||
 !exact(d.proof,['ready','epoch','cursor','digest','schema'])||d.proof.ready!==true||d.proof.epoch!=='1'||d.proof.cursor!==d.nativeCursor.after||
 d.proof.schema!==schemaVersion||!hex(d.proof.digest)||d.data?.digest!==d.proof.digest)throw Error('warning cursor mismatch');
 return d;
}
export function createNativeWarningCasV2Fixture({mode,transaction,decision,decisionConfig,base,operation,reservationId,baseDigest,verifyAccepted,verifyAdmission}={}){
 if(mode!=='fixture'||typeof transaction!=='function'||typeof verifyAccepted!=='function'||typeof verifyAdmission!=='function'||!uuid(reservationId)||!hex(baseDigest))throw Error('unqualified fixture');
 const d=checkedDecision(decision);
 // Exact caller-pinned v2 derivation is required in addition to the
 // external acceptance and admission hooks; v1 is never interpreted.
 const verified=createIsolatedWarningCasV2Decision(decisionConfig).verify(base,operation,JSON.stringify(d));
 if(!eq(verified,d)||base.digest!==baseDigest)throw Error('decision mismatch');
 const bind=Object.freeze({contract,version:2,type:d.type,operationId:d.operation.operationId,decisionDigest:d.decisionDigest,reservationId,epoch:'1',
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
   // Exact old data is included as the third parameter in the actual
   // named conditional UPDATE. Unlike UPSERT, one UPDATE statement plus
   // the receipt INSERT advances this legacy PG guard by precisely two.
   // This contract is independent of previously admitted v1 history.
   const stored=await ops.setOpsPreferences(bind.scope,d.effect.after.data,d.effect.before.data);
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
