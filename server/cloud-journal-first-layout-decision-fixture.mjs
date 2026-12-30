// Strictly isolated journal-first decision component for one bounded layout
// operation on one preprovisioned synthetic base. No production authority,
// network, raw SQL, active writer, real authorization or real clock claims.
// Injected stores/verifiers must be qualified independently; fixture-only.
// Verification and storage CAS are not one atomic distributed operation.
// A late physical decision or a competing fresh wrapper may win the immutable
// synthetic slot; only final verified readback is exposed by decide(), never
// production authorization or application acknowledgment.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import layouts from './phone-layout.js';
import manager from './cloud-manager.js';
const {schemas,schemaVersion,canonicalRow}=portable;
const names=Object.keys(schemas).sort(),layoutTable='ytmr_phone_layout_v1',receiptTable='ytmr_private_config_v1';
const MAX_BYTES=1024*1024,MAX_INT=9223372036854775807n,MAX_CIPHER=Math.ceil(MAX_BYTES*4/3)+64;
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=MAX_INT;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const err=code=>Object.assign(Error(code),{code});
export const isolatedLayoutDecisionContract='isolated-native-layout-decision-one-slot';
const key=(n,r)=>JSON.stringify(Object.fromEntries(schemas[n].keys.map(k=>[k,r[k]])));
const body=rows=>{
 const digests={};let count=0,bytes=0;
 if(!(rows instanceof Map)||rows.size!==names.length)throw err('invalid_inventory');
 for(const n of names){
  const table=rows.get(n);if(!(table instanceof Map))throw err('invalid_inventory');
  for(const [id,item] of table){
   if(!exact(item,['value','digest']))throw err('invalid_inventory');
   const r=canonicalRow(n,item.value),encoded=JSON.stringify(r);
   if(id!==key(n,r)||encoded!==JSON.stringify(item.value)||sha(encoded)!==item.digest||
     ++count>256||(bytes+=Buffer.byteLength(encoded))>MAX_BYTES)throw err('invalid_inventory');
  }
  digests[n]=sha(JSON.stringify([...table].map(([id,r])=>[id,r.digest]).sort(([a],[b])=>a<b?-1:a>b?1:0)));
 }
 return {rows,digests,digest:sha(JSON.stringify([schemaVersion,digests])),count};
};
function pack(data){
 return {...data,rows:[...data.rows].map(([n,rows])=>[n,[...rows]])};
}
function unpack(data){
 if(!exact(data,['rows','digests','digest','count'])||!Array.isArray(data.rows)||data.rows.length!==names.length||
    data.rows.some(x=>!Array.isArray(x)||x.length!==2||!Array.isArray(x[1])||new Map(x[1]).size!==x[1].length))throw err('invalid_inventory');
 const exactData=body(new Map(data.rows.map(([n,rows])=>[n,new Map(rows)])));
 if(exactData.digest!==data.digest||exactData.count!==data.count||JSON.stringify(exactData.digests)!==JSON.stringify(data.digests))throw err('invalid_inventory');
 return exactData;
}

function definition({namespace,generation,scope,owner,epoch,expectedVersion,fixtureTime,baseProof,key:encryptionKey}={}){
 if(![namespace,generation,scope,owner].every(hex)||namespace===generation||!dec(epoch)||epoch==='0'||!dec(expectedVersion)||BigInt(expectedVersion)>=MAX_INT||
    !Number.isSafeInteger(fixtureTime)||fixtureTime<=0||fixtureTime>253402300739999||BigInt(expectedVersion)<=BigInt(fixtureTime)||
    !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!dec(baseProof.cursor)||BigInt(baseProof.cursor)>MAX_INT-2n||!hex(baseProof.digest)||baseProof.schema!==schemaVersion||
    !Buffer.isBuffer(encryptionKey)||encryptionKey.length!==32)throw err('invalid_binding');
 const proof=Object.freeze({ready:true,epoch,cursor:baseProof.cursor,digest:baseProof.digest,schema:schemaVersion});
 const binding=Object.freeze({namespace,generation,scope,owner,epoch,expectedVersion,fixtureTime,baseProof:proof});
 const bindingDigest=sha(JSON.stringify(binding)),crypt=manager.codec(Buffer.from(encryptionKey));
 const baseContext='isolated-layout-base-v1:'+bindingDigest;
 const context=op=>'isolated-layout-decision-v1:'+bindingDigest+':'+op.operationId+':'+op.digest;
 function operation(op){
  if(!exact(op,['operationId','scope','owner','expectedVersion','layout','digest','expiresAt'])||!uuid(op.operationId)||op.scope!==scope||op.owner!==owner||op.expectedVersion!==expectedVersion||op.expiresAt!==fixtureTime+60000||!hex(op.digest))throw err('invalid_operation');
  const intent={operationId:op.operationId,scope,owner,expectedVersion,layout:layouts.cleanLayout(op.layout)};
  const expected={...intent,digest:sha('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(intent)),expiresAt:fixtureTime+60000};
  if(JSON.stringify(expected)!==JSON.stringify(op))throw err('invalid_operation');return expected;
 }
 function createDecision(base,op,{expiredLeaseAllowed=false}={}){
  op=operation(op);const layoutId=JSON.stringify({room:scope}),receiptName='layout-receipt:'+op.operationId,receiptId=JSON.stringify({name:receiptName});
  const prior=base.rows.get(layoutTable).get(layoutId)?.value;
  const admissionTimestamp=new Date(fixtureTime).toISOString().replace(/Z$/,'000Z');
  if(!prior||prior.updated!==op.expectedVersion||(prior.lease_until!==null&&(!expiredLeaseAllowed||prior.lease_until>admissionTimestamp))||base.rows.get(receiptTable).has(receiptId))throw err('conflict');
  // Exact synthetic bounded clock only: wide expected version > fixtureTime.
  // Existing live layoutReceipts uses clock_timestamp and is NOT replayed here.
  const nextVersion=String(BigInt(prior.updated)+1n),leaseUntil=new Date(fixtureTime+6000).toISOString().replace(/Z$/,'000Z');
  const result={operationId:op.operationId,scope,owner,expectedVersion:op.expectedVersion,digest:op.digest,status:'applied',version:nextVersion};
  const next=canonicalRow(layoutTable,{...prior,layout:JSON.stringify(op.layout),updated:nextVersion,lease_until:leaseUntil});
  const receipt=canonicalRow(receiptTable,{name:receiptName,data:JSON.stringify(result)});
  const rows=new Map([...base.rows].map(([n,entries])=>[n,new Map(entries)]));
  for(const [n,r] of [[layoutTable,next],[receiptTable,receipt]])rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
  const data=body(rows),afterProof={ready:true,epoch,cursor:String(BigInt(proof.cursor)+2n),digest:data.digest,schema:schemaVersion};
  return {operation:op,baseProof:proof,effect:{before:prior,after:next,receipt,result},proof:afterProof,data:pack(data)};
 }
 function loadBase(cipher){
  if(typeof cipher!=='string'||cipher.length>MAX_CIPHER)throw err('invalid_record');
  const data=unpack(JSON.parse(crypt.open(cipher,baseContext).toString()));
  if(data.digest!==proof.digest)throw err('invalid_record');return data;
 }
 function decode(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>2*MAX_CIPHER+2048)throw err('invalid_record');
  const row=JSON.parse(raw);
  if(JSON.stringify(row)!==raw||!exact(row,['version','bindingDigest','baseCipher','phase','operationId','operationDigest','cipher'])||
     row.version!==1||row.bindingDigest!==bindingDigest||!['empty','decided'].includes(row.phase))throw err('invalid_record');
  const base=loadBase(row.baseCipher);
  if(row.phase==='empty'){
   if(row.operationId!==null||row.operationDigest!==null||row.cipher!==null)throw err('invalid_record');
   return {row,base,decision:null};
  }
  if(!uuid(row.operationId)||!hex(row.operationDigest)||typeof row.cipher!=='string'||row.cipher.length>MAX_CIPHER)throw err('invalid_record');
  const value=JSON.parse(crypt.open(row.cipher,context({operationId:row.operationId,digest:row.operationDigest})).toString());
  const expected=createDecision(base,value.operation);
  if(value.operation.operationId!==row.operationId||value.operation.digest!==row.operationDigest||JSON.stringify(value)!==JSON.stringify(expected))throw err('invalid_record');
  return {row,base,decision:{proof:value.proof,data:unpack(value.data),effect:value.effect,operation:value.operation}};
 }
 function seed(base){
  const data=unpack(pack(base));if(data.digest!==proof.digest)throw err('invalid_base');
  const payload=JSON.stringify(pack(data));if(Buffer.byteLength(payload)>MAX_BYTES)throw err('capacity');
  return JSON.stringify({version:1,bindingDigest,baseCipher:crypt.seal(payload,baseContext),phase:'empty',operationId:null,operationDigest:null,cipher:null});
 }
 function next(row,base,op,maxBytes){
  const value=createDecision(base,op),payload=JSON.stringify(value);
  if(Buffer.byteLength(payload)>maxBytes)throw err('capacity');
  return JSON.stringify({...row,phase:'decided',operationId:op.operationId,operationDigest:op.digest,cipher:crypt.seal(payload,context(op))});
 }
 return {binding,bindingDigest,operation,decode,seed,next,sequenceStep:(_packed,op)=>{const base=unpack(_packed);if(base.digest!==proof.digest)throw err('invalid_base');return createDecision(base,op,{expiredLeaseAllowed:true});},sequenceBase:_packed=>{const base=unpack(_packed);if(base.digest!==proof.digest)throw err('invalid_base');return pack(base);}};
}
// Explicit provisioning record only. No database create/open or automatic
// reseeding when existing state is missing/unavailable.
// Narrow pure sequence-fixture helpers. Existing one-slot decide still
// requires a null prior lease. Only a canonical previously expired lease
// at the separately pinned synthetic admission time is considered in a
// sequence; no production clock, native mutation or authority involved.
// Separate initial-row creation effect, not the existing update replay path.
// Native named saveLayoutIfCurrent(scope,input,null) uses DB time; this
// isolated prospective model pins deterministic synthetic DB time and exact
// absence. Production clock reservation/admission is not implemented here.
export function isolatedLayoutCreateStep(config,packed,input){
 const {namespace,generation,scope,owner,epoch,fixtureTime,baseProof,key:secret}=config||{};
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||!dec(epoch)||epoch==='0'||
 !Number.isSafeInteger(fixtureTime)||fixtureTime<=0||fixtureTime>253402300739999||
 !exact(baseProof,['ready','epoch','cursor','digest','schema'])||baseProof.ready!==true||baseProof.epoch!==epoch||!dec(baseProof.cursor)||BigInt(baseProof.cursor)>MAX_INT-2n||
 !hex(baseProof.digest)||baseProof.schema!==schemaVersion||!Buffer.isBuffer(secret)||secret.length!==32)throw err('invalid_binding');
 if(!exact(input,['operationId','scope','owner','expectedVersion','layout','digest','expiresAt'])||!uuid(input.operationId)||input.scope!==scope||input.owner!==owner||
 input.expectedVersion!==null||input.expiresAt!==fixtureTime+60000||!hex(input.digest))throw err('invalid_operation');
 const intent={operationId:input.operationId,scope,owner,expectedVersion:null,layout:layouts.cleanLayout(input.layout)};
 const operation={...intent,digest:sha('isolated-layout-create-intent-v1\0'+JSON.stringify(intent)),expiresAt:fixtureTime+60000};
 if(JSON.stringify(operation)!==JSON.stringify(input))throw err('invalid_operation');
 const base=unpack(packed);if(base.digest!==baseProof.digest)throw err('invalid_base');
 const layoutId=JSON.stringify({room:scope}),receiptName='layout-create-fixture:'+operation.operationId;
 if(base.rows.get(layoutTable).has(layoutId)||base.rows.get(receiptTable).has(JSON.stringify({name:receiptName})))throw err('conflict');
 const version=String(fixtureTime),leaseUntil=new Date(fixtureTime+6000).toISOString().replace(/Z$/,'000Z');
 const next=canonicalRow(layoutTable,{room:scope,layout:JSON.stringify(intent.layout),updated:version,lease_until:leaseUntil});
 const result={operationId:operation.operationId,scope,owner,expectedVersion:null,digest:operation.digest,status:'applied_fixture',version};
 const receipt=canonicalRow(receiptTable,{name:receiptName,data:JSON.stringify(result)});
 const rows=new Map([...base.rows].map(([n,r])=>[n,new Map(r)]));
 for(const [n,r] of [[layoutTable,next],[receiptTable,receipt]])rows.get(n).set(key(n,r),{value:r,digest:sha(JSON.stringify(r))});
 const data=body(rows),proof={ready:true,epoch,cursor:String(BigInt(baseProof.cursor)+2n),digest:data.digest,schema:schemaVersion};
 return {operation,proof,effect:{before:null,after:next,receipt,result},data:pack(data)};
}
export function isolatedLayoutSequenceBase(config,packed){return definition(config).sequenceBase(packed);}
export function isolatedLayoutSequenceStep(config,packed,operation){return definition(config).sequenceStep(packed,operation);}
export function isolatedLayoutDecisionSeed(config,base){const d=definition(config);return Object.freeze({binding:d.binding,bindingDigest:d.bindingDigest,raw:d.seed(base),productionEligible:false});}
export function createIsolatedLayoutDecision({store,verifyBase,verifyAdmission,timeoutMs=8000,maxDecisionBytes=MAX_BYTES,...config}={}){
 const d=definition(config);
 if(store?.transport!==isolatedLayoutDecisionContract||store.productionEligible!==false||store.bindingDigest!==d.bindingDigest||
    typeof store.read!=='function'||typeof store.cas!=='function'||typeof verifyBase!=='function'||typeof verifyAdmission!=='function'||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000||!Number.isSafeInteger(maxDecisionBytes)||maxDecisionBytes<1||maxDecisionBytes>MAX_BYTES)throw err('invalid_store');
 const read=store.read.bind(store),cas=store.cas.bind(store);
 let seen=null,poison=false,flight=false,attempted=false;
 const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
 function observe(raw){
  let value;try{value=d.decode(raw);}catch{poison=true;throw err('voter_conflict');}
  if(seen&&(seen.baseCipher!==value.row.baseCipher||seen.phase==='decided'&&seen.raw!==raw||seen.phase==='empty'&&value.row.phase==='empty'&&seen.raw!==raw)){
   poison=true;throw err('voter_conflict');
  }
  seen={baseCipher:value.row.baseCipher,phase:value.row.phase,raw};return value;
 }
 const same=(decision,op)=>decision&&JSON.stringify(decision.operation)===JSON.stringify(op);
 async function boundedWork(fn){
  if(flight||poison)throw err(poison?'voter_conflict':'busy');flight=true;
  const started=performance.now();let timer;
  const ctl=new AbortController(),deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(err('deadline'));},timeoutMs);});
  async function bounded(call){
   if(performance.now()-started>=timeoutMs)throw err('deadline');
   const local=new AbortController(),begin=performance.now(),cap=Math.max(10,Math.floor(timeoutMs/10));let alarm;
   const cancel=()=>local.abort();ctl.signal.addEventListener('abort',cancel,{once:true});
   const limit=new Promise((_,reject)=>{alarm=setTimeout(()=>{local.abort();reject(err('deadline'));},cap);});
   try{const out=await Promise.race([Promise.resolve().then(()=>call({signal:local.signal})),deadline,limit]);
    if(performance.now()-started>=timeoutMs||performance.now()-begin>=cap)throw err('deadline');return out;
   }finally{clearTimeout(alarm);ctl.signal.removeEventListener('abort',cancel);local.abort();}
  }
  try{return await fn(bounded);}finally{clearTimeout(timer);ctl.abort();flight=false;}
 }
 async function verified(op,phase,bounded){
  const proof=await bounded(ctx=>verifyBase(d.binding,ctx));
  if(JSON.stringify(proof)!==JSON.stringify(d.binding))throw err('base_unconfirmed');
  const request=Object.freeze({binding:d.binding,operation:JSON.parse(JSON.stringify(op)),phase});
  const v=await bounded(ctx=>verifyAdmission(request,ctx));
  if(!exact(v,['operationId','digest','scope','owner','phase','bindingDigest','allowed'])||v.allowed!==true||v.phase!==phase||v.bindingDigest!==d.bindingDigest||v.operationId!==op.operationId||v.digest!==op.digest||v.scope!==op.scope||v.owner!==op.owner)throw err('admission_unconfirmed');
 }
 async function lookup(input){
  const op=d.operation(input);
  return boundedWork(async bounded=>{
   await verified(op,'read',bounded);
   const x=observe(await bounded(read));
   if(x.decision&&!same(x.decision,op))throw err('conflict');
   await verified(op,'read',bounded);
   return x.decision?{proof:x.decision.proof,data:x.decision.data,effect:x.decision.effect}:null;
  });
 }
 async function decide(input){
  let op;try{op=d.operation(input);}catch{return result('invalid_operation');}
  try{return await boundedWork(async bounded=>{
   await verified(op,'decide',bounded);
   const before=await bounded(read),x=observe(before);
   if(x.decision&&!same(x.decision,op))return result('conflict');
   if(!x.decision){
    if(attempted)return result('pending_confirmation');
    const next=d.next(x.row,x.base,op,maxDecisionBytes);
    await verified(op,'decide',bounded);
    // One explicit CAS, no speculative replay even if timed out. Underlying
    // commit may finish later; exact read-back is the only confirmation.
    attempted=true;
    try{await bounded(ctx=>cas(before,next,ctx));}catch{}
   }
   const after=observe(await bounded(read));
   if(!after.decision)return result('pending_confirmation');
   if(!same(after.decision,op))return result('conflict');
   await verified(op,'read',bounded);
   return result('decided_fixture',{proof:after.decision.proof});
  });}catch(e){
   return result(['capacity','conflict','voter_conflict','base_unconfirmed','admission_unconfirmed','busy'].includes(e?.code)?e.code:'pending_confirmation');
  }
 }
 return Object.freeze({decide,lookup,bindingDigest:d.bindingDigest,productionEligible:false,authorityGranted:false});
}


