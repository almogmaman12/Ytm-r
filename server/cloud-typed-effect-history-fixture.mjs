// Isolated bounded typed journal sequence. The injected store is a separate
// exact raw CAS contract, not the layout-only native sequence store. Caller
// fixture proofs must be independently qualified; this does not provide live
// ownership, authorization, distributed durability, or application ACK.
import {createHash} from 'node:crypto';
import manager from './cloud-manager.js';
import portable from './cloud-portable.js';
import {createIsolatedTypedEffectRegistry,isolatedTypedEffectNames} from './cloud-typed-effect-registry-fixture.mjs';
const {schemaVersion,schemas,canonicalRow}=portable;
const names=Object.keys(schemas).sort(),MAX_BYTES=4*1024*1024,MAX_PAYLOAD=1024*1024,MAX_CIPHER=2*1024*1024;
const sha=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const cursor=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const err=code=>Object.assign(Error(code),{code});
const sort=([a],[b])=>a<b?-1:a>b?1:0;
const clock=x=>Number.isSafeInteger(x)&&x>0&&x<=253402300739999;
const validType=t=>typeof t==='string'&&isolatedTypedEffectNames.includes(t);
// Closed read-only archive effect allowlist, independent of the extensible registry.
const archiveTypes=new Set(['layout-update','alert-mark-read','layout-create','calendar-refresh','cloud-warning-enable']);
const proofValid=(p,epoch)=>exact(p,['ready','epoch','cursor','digest','schema'])&&p.ready===true&&p.epoch===epoch&&cursor(p.cursor)&&hex(p.digest)&&p.schema===schemaVersion;
export const isolatedTypedHistoryContract='isolated-typed-effect-history-exact-cas-v1';
function inventory(data,packed=false){
 if(!exact(data,['rows','digests','digest','count'])||!exact(data.digests,names)||!Number.isSafeInteger(data.count)||data.count<0||data.count>256||!hex(data.digest))throw err('invalid_inventory');
 let rows=data.rows;
 if(packed){
  if(!Array.isArray(rows)||rows.length!==names.length||!rows.every((v,i)=>Array.isArray(v)&&v.length===2&&v[0]===names[i]&&Array.isArray(v[1])&&v[1].length<=256&&v[1].every(r=>Array.isArray(r)&&r.length===2)&&new Map(v[1]).size===v[1].length))throw err('invalid_inventory');
  rows=new Map(rows.map(([n,r])=>[n,new Map(r)]));
 }
 if(!(rows instanceof Map)||rows.size!==names.length)throw err('invalid_inventory');
 const out=new Map(),digests={};let count=0,bytes=0;
 for(const n of names){
  const table=rows.get(n);if(!(table instanceof Map)||table.size>256)throw err('invalid_inventory');
  const copy=new Map();
  for(const [id,r] of [...table].sort(sort)){
   if(!exact(r,['value','digest'])||!hex(r.digest))throw err('invalid_inventory');
   const v=canonicalRow(n,r.value),s=JSON.stringify(v);
   if(id!==JSON.stringify(Object.fromEntries(schemas[n].keys.map(k=>[k,v[k]])))||!eq(v,r.value)||sha(s)!==r.digest||++count>256||(bytes+=Buffer.byteLength(s))>MAX_PAYLOAD)throw err('invalid_inventory');
   copy.set(id,{value:v,digest:r.digest});
  }
  digests[n]=sha(JSON.stringify([...copy].map(([k,v])=>[k,v.digest])));
  if(digests[n]!==data.digests[n])throw err('invalid_inventory');
  out.set(n,copy);
 }
 const digest=sha(JSON.stringify([schemaVersion,digests]));
 if(count!==data.count||digest!==data.digest)throw err('invalid_inventory');
 return {rows:out,digests,digest,count};
}
const pack=data=>({...data,rows:[...data.rows].map(([n,r])=>[n,[...r]])});
const semantic=h=>({sequence:h.sequence,decisionDigest:h.decisionDigest,proof:h.proof});
const validHead=(h,epoch)=>exact(h,['sequence','decisionDigest','proof','recordDigest'])&&typeof h.sequence==='string'&&/^[0-8]$/.test(h.sequence)&&hex(h.decisionDigest)&&hex(h.recordDigest)&&proofValid(h.proof,epoch);
function definition(config={}){
 if(!exact(config,['namespace','generation','scope','owner','epoch','baseProof','firstTime','key','maxEntries','maxBytes']))throw err('invalid_binding');
 const {namespace,generation,scope,owner,epoch,baseProof,firstTime,key,maxEntries,maxBytes}=config;
 if(![namespace,generation,scope,owner].every(hex)||new Set([namespace,generation,scope,owner]).size!==4||epoch!=='1'||!proofValid(baseProof,epoch)||
 !clock(firstTime)||!Buffer.isBuffer(key)||key.length!==32||!Number.isSafeInteger(maxEntries)||maxEntries<2||maxEntries>8||!Number.isSafeInteger(maxBytes)||maxBytes<1024||maxBytes>MAX_BYTES)throw err('invalid_binding');
 const proof=Object.freeze({ready:true,epoch,cursor:baseProof.cursor,digest:baseProof.digest,schema:schemaVersion});
 const binding=Object.freeze({namespace,generation,scope,owner,epoch,baseProof:proof,firstTime,maxEntries,maxBytes,nativeFamily:'legacy-postgres-fixture'});
 const bindingDigest=sha(JSON.stringify(binding)),secret=Buffer.from(key),codec=manager.codec(secret);
 const rootContext='isolated-typed-history-root:'+bindingDigest;
 const rootHead=seedCipher=>({sequence:'0',decisionDigest:sha(JSON.stringify(['semantic-root',bindingDigest,seedCipher,proof])),proof,recordDigest:sha(JSON.stringify(['physical-root',bindingDigest,seedCipher,proof]))});
 const registry=(head,time)=>createIsolatedTypedEffectRegistry({namespace,generation,scope,owner,epoch,head:semantic(head),fixtureTime:time,key:secret});
 const context=h=>'isolated-typed-history-entry:'+bindingDigest+':'+sha(JSON.stringify(h));
 function seed(base){
  const data=pack(inventory(base));
  if(data.digest!==proof.digest)throw err('invalid_base');
  const payload=JSON.stringify(data);if(Buffer.byteLength(payload)>MAX_PAYLOAD)throw err('capacity');
  const seedCipher=codec.seal(payload,rootContext),head=rootHead(seedCipher);
  const raw=JSON.stringify({version:1,bindingDigest,seedCipher,entries:[],head});
  if(Buffer.byteLength(raw)>maxBytes)throw err('capacity');
  return {raw,head};
 }
 function decode(raw,expectedCipher){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>maxBytes)throw err('invalid_record');
  const row=JSON.parse(raw);
  if(JSON.stringify(row)!==raw||!exact(row,['version','bindingDigest','seedCipher','entries','head'])||row.version!==1||row.bindingDigest!==bindingDigest||
   typeof row.seedCipher!=='string'||row.seedCipher.length>MAX_CIPHER||(expectedCipher!==undefined&&row.seedCipher!==expectedCipher)||!Array.isArray(row.entries)||row.entries.length>maxEntries)throw err('invalid_record');
  const payload=codec.open(row.seedCipher,rootContext).toString();if(Buffer.byteLength(payload)>MAX_PAYLOAD)throw err('capacity');
  let data=inventory(JSON.parse(payload),true),head=rootHead(row.seedCipher),time=firstTime;
  if(JSON.stringify(pack(data))!==payload||data.digest!==proof.digest)throw err('invalid_base');
  const history=[],seen=new Set();
  for(const [i,e] of row.entries.entries()){
   if(!exact(e,['sequence','previousRecordDigest','type','time','operationId','operationDigest','cipher','recordDigest'])||
    e.sequence!==String(i+1)||e.previousRecordDigest!==head.recordDigest||!validType(e.type)||!clock(e.time)||e.time<time||(i>0&&e.time===time)||
    !uuid(e.operationId)||seen.has(e.operationId)||!hex(e.operationDigest)||typeof e.cipher!=='string'||e.cipher.length>MAX_CIPHER||!hex(e.recordDigest))throw err('invalid_record');
   const header={sequence:e.sequence,previousRecordDigest:e.previousRecordDigest,type:e.type,time:e.time,operationId:e.operationId,operationDigest:e.operationDigest};
   if(sha(JSON.stringify({...header,cipher:e.cipher}))!==e.recordDigest)throw err('invalid_record');
   const opened=JSON.parse(codec.open(e.cipher,context(header)).toString());
   if(!exact(opened,['operation','decision'])||opened.operation.operationId!==e.operationId||opened.operation.digest!==e.operationDigest)throw err('invalid_record');
   const decision=registry(head,e.time).open(e.type,data,opened.operation,opened.decision);
   if(decision.logicalSequence!==e.sequence||decision.previousDecisionDigest!==head.decisionDigest||decision.nativeCursor.before!==head.proof.cursor||
    decision.productionEligible!==false||decision.applicationAck!==false||decision.authorityGranted!==false)throw err('invalid_record');
   const before=head;data=inventory(decision.data,true);
   head={sequence:e.sequence,decisionDigest:decision.decisionDigest,proof:decision.proof,recordDigest:e.recordDigest};
   history.push({before,head,type:e.type,time:e.time,operation:decision.operation,decision});
   time=e.time;seen.add(e.operationId);
  }
  if(!eq(head,row.head))throw err('invalid_record');
  return {row,head,data,history,time};
 }
 function next(state,type,time,op){
  if(state.history.length>=maxEntries)throw err('capacity');
  if(!validType(type)||!clock(time)||time<state.time||(state.history.length&&time===state.time)||!uuid(op?.operationId)||!hex(op?.digest))throw err('invalid_operation');
  const r=registry(state.head,time),decision=r.derive(type,state.data,op),inner=r.seal(type,state.data,op);
  const canonical=JSON.stringify({operation:decision.operation,decision:inner});
  if(Buffer.byteLength(canonical)>Math.floor(MAX_CIPHER*3/4)-64)throw err('capacity');
  const header={sequence:decision.logicalSequence,previousRecordDigest:state.head.recordDigest,type,time,operationId:decision.operation.operationId,operationDigest:decision.operation.digest};
  const cipher=codec.seal(canonical,context(header)),recordDigest=sha(JSON.stringify({...header,cipher}));
  if(cipher.length>MAX_CIPHER)throw err('capacity');
  const head={sequence:header.sequence,decisionDigest:decision.decisionDigest,proof:decision.proof,recordDigest};
  const raw=JSON.stringify({...state.row,entries:[...state.row.entries,{...header,cipher,recordDigest}],head});
  if(Buffer.byteLength(raw)>maxBytes)throw err('capacity');
  // Prevalidate the exact candidate before any CAS.
  decode(raw,state.row.seedCipher);
  return raw;
 }
 return {binding,bindingDigest,seed,decode,next};
}
export function isolatedTypedHistorySeed(config,base){
 const d=definition(config),s=d.seed(base);
 return Object.freeze({binding:d.binding,bindingDigest:d.bindingDigest,raw:s.raw,seedDigest:sha(s.raw),head:s.head,productionEligible:false});
}
// Verify the exact encrypted seed and every successor with the same typed
// decoder used for replay. This does not grant admission or ownership.
// Capture keys/config once so a caller cannot alter validation after opening.
export function createIsolatedTypedHistoryInspector(config,seedRaw){
 const d=definition(config),seed=d.decode(seedRaw);
 if(seed.history.length)throw err('invalid_base');
 // Pure cryptographic validation of exact immutable raw bytes only. Cache
 // detached HEAD metadata, not decoded rows, operation data, authorization,
 // receipt MACs, store readback, or retained-floor decisions. Both limits
 // are per-inspector, independent of current provider state.
 const memo=new Map(),cap=d.binding.maxBytes;let memoBytes=0;
 function remember(raw,head){
  const bytes=Buffer.byteLength(raw),encoded=JSON.stringify(head);
  while(memo.size&&(memo.size>=9||memoBytes+bytes>cap)){
   const first=memo.keys().next().value;memoBytes-=memo.get(first).bytes;memo.delete(first);
  }
  if(bytes<=cap){memo.set(raw,{bytes,encoded});memoBytes+=bytes;}
  return JSON.parse(encoded);
 }
 remember(seedRaw,seed.head);
 return Object.freeze({bindingDigest:d.bindingDigest,seedDigest:sha(seedRaw),
  inspect(raw){
   if(typeof raw!=='string'||Buffer.byteLength(raw)>cap)throw err('invalid_record');
   const prior=memo.get(raw);if(prior)return JSON.parse(prior.encoded);
   const s=d.decode(raw,seed.row.seedCipher);return remember(raw,s.head);
  },
  productionEligible:false});
}
// Reuse the private decoder; no regeneration of randomized ciphertext.
// A valid independent candidate must extend the exact authenticated prefix
// by precisely one record, including its physical predecessor digest.
export function createIsolatedTypedHistorySlot(config,previousRaw){
 const d=definition(config),before=d.decode(previousRaw);
 // Global telemetry still requires independent system admission. Warning
 // decisions can use this isolated slot, but warning archives stay ineligible.
 if(before.history.some(e=>e.type==='ops-metric-refresh'))throw err('global_metric_slot_unqualified');
 if(before.history.length>=d.binding.maxEntries)throw err('capacity');
 const identity=Object.freeze({namespace:d.binding.namespace,generation:d.binding.generation,bindingDigest:d.bindingDigest,
  predecessorRawDigest:sha(previousRaw),predecessorRecordDigest:before.head.recordDigest,sequence:String(before.history.length+1)});
 function checkedAfter(raw){
  const after=d.decode(raw,before.row.seedCipher);
  if(after.history.some(e=>e.type==='ops-metric-refresh'))throw err('global_metric_slot_unqualified');
  if(after.history.length!==before.history.length+1||before.row.entries.some((e,i)=>!eq(e,after.row.entries[i])))throw err('history_conflict');
  return after;
 }
 function inspect(raw){
  const after=checkedAfter(raw);
  return Object.freeze({identity,rawDigest:sha(raw),recordDigest:after.head.recordDigest,head:JSON.parse(JSON.stringify(after.head))});
 }
 function archiveQualified(raw){try{return checkedAfter(raw).history.every(e=>archiveTypes.has(e.type));}catch{return false;}}
 function candidate(type,time,operation){if(type==='ops-metric-refresh')throw err('global_metric_slot_unqualified');const raw=d.next(before,type,time,operation);inspect(raw);return raw;}
 return Object.freeze({identity,inspect,candidate,archiveQualified,productionEligible:false});
}
export function createIsolatedTypedHistory({config,seedRaw,store,verifyHead,verifyAdmission,verifyCapture,verifyMetricAdmission=null,readUnavailableArchive=null,verifyWarningArchive=null,timeoutMs=8000}={}){
 const d=definition(config),seed=d.decode(seedRaw);
 if(seed.history.length||!store||store.transport!==isolatedTypedHistoryContract||store.productionEligible!==false||
  store.bindingDigest!==d.bindingDigest||store.seedDigest!==sha(seedRaw)||typeof store.read!=='function'||typeof store.cas!=='function'||
  ![verifyHead,verifyAdmission,verifyCapture].every(fn=>typeof fn==='function')||(verifyMetricAdmission!==null&&typeof verifyMetricAdmission!=='function')||(readUnavailableArchive!==null&&typeof readUnavailableArchive!=='function')||(verifyWarningArchive!==null&&typeof verifyWarningArchive!=='function')||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw err('invalid_store');
 const read=store.read.bind(store),cas=store.cas.bind(store),attempted=new Set();
 let observed=seed,poison=false,busy=false;
 const result=(status,extra={})=>({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
 function observe(raw){
  let s;try{s=d.decode(raw,seed.row.seedCipher);}catch{poison=true;throw err('history_conflict');}
  if(s.row.entries.length<observed.row.entries.length||observed.row.entries.some((e,i)=>!eq(e,s.row.entries[i]))){poison=true;throw err('history_conflict');}
  observed=s;return s;
 }
 async function boundedWork(fn){
  if(busy||poison)throw err(poison?'history_conflict':'busy');busy=true;
  const start=performance.now(),controller=new AbortController();let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(err('deadline'));},timeoutMs);});
  const bounded=async call=>{
   if(performance.now()-start>=timeoutMs)throw err('deadline');
   const child=new AbortController(),began=performance.now(),cap=Math.max(10,Math.floor(timeoutMs/10));let alarm;
   const cancel=()=>child.abort();controller.signal.addEventListener('abort',cancel,{once:true});
   const limit=new Promise((_,reject)=>{alarm=setTimeout(()=>{child.abort();reject(err('deadline'));},cap);});
   try{const out=await Promise.race([Promise.resolve().then(()=>call({signal:child.signal})),deadline,limit]);
    if(performance.now()-start>=timeoutMs||performance.now()-began>=cap)throw err('deadline');return out;
   }finally{clearTimeout(alarm);controller.signal.removeEventListener('abort',cancel);child.abort();}
  };
  try{return await fn(bounded);}finally{clearTimeout(timer);controller.abort();busy=false;}
 }
 // Proof callbacks receive private copies, no mutable internal record
 // references. They represent independent fixture evidence, not authority.
 async function requireProof(fn,request,flag,bounded){
  const plain=JSON.stringify(request),reply=await bounded(ctx=>fn(JSON.parse(plain),ctx));
  if(!exact(reply,[...Object.keys(request),flag])||reply[flag]!==true||!Object.keys(request).every(k=>eq(reply[k],request[k])))throw err(flag==='accepted'?'head_unconfirmed':'admission_unconfirmed');
 }
 const accept=(h,purpose,b)=>requireProof(verifyHead,{bindingDigest:d.bindingDigest,head:h,purpose},'accepted',b);
 const admission=(h,prior,type,time,op,purpose,b)=>requireProof(verifyAdmission,{bindingDigest:d.bindingDigest,head:h,prior,type,time,operationId:op.operationId,operationDigest:op.digest,scope:d.binding.scope,owner:d.binding.owner,purpose},'allowed',b);
 // Global aggregate telemetry is not owned by a room. In this local-only
 // fixture, ordinary owner admission never suffices for a new metric record
 // or any later use of a prefix containing one. A separately supplied
 // fixture callback is necessary; it is not a real system-writer grant.
 const hasMetric=s=>s.history.some(e=>e.type==='ops-metric-refresh');
 async function metricAdmission(s,type,op,purpose,b){
  if(type!=='ops-metric-refresh'&&!hasMetric(s))return;
  if(verifyMetricAdmission===null)throw err('admission_unconfirmed');
  await requireProof(verifyMetricAdmission,{bindingDigest:d.bindingDigest,head:s.head,scope:d.binding.scope,owner:d.binding.owner,globalTelemetryFixture:true,type,operationId:op?.operationId??null,operationDigest:op?.digest??null,purpose},'allowed',b);
 }
 const same=(e,type,time,op,prior)=>e.type===type&&e.time===time&&eq(e.operation,op)&&eq(e.before,prior);
 async function append(input={}){
  let op,prior,expectedHead,type,time,operation;
  try{if(!exact(input,['expectedHead','type','time','operation']))throw err('invalid_operation');
   ({expectedHead,type,time,operation}=input);
   if(!validType(type)||!clock(time)||!uuid(operation?.operationId)||!hex(operation?.digest)||operation.scope!==d.binding.scope||operation.owner!==d.binding.owner||!validHead(expectedHead,d.binding.epoch))throw err('invalid_operation');
   const raw=JSON.stringify(operation);if(Buffer.byteLength(raw)>MAX_PAYLOAD)throw err('capacity');
   op=JSON.parse(raw);prior=JSON.parse(JSON.stringify(expectedHead));
  }catch{return result('invalid_operation');}
  let dispatched=false;
  try{return await boundedWork(async b=>{
   const beforeRaw=await b(read),before=observe(beforeRaw),existing=before.history.find(x=>x.operation.operationId===op.operationId);
   const finish=async(state,found)=>{
    if(!found||!same(found,type,time,op,prior))return result('conflict');
    await accept(state.head,'read',b);await admission(state.head,prior,type,time,op,'read',b);await metricAdmission(state,type,op,'read',b);await accept(state.head,'read',b);
    // Return an exact logical receipt/head only, not full private state
    // or application/native authority.
    return result('decided_fixture',{head:JSON.parse(JSON.stringify(state.head)),decisionHead:JSON.parse(JSON.stringify(found.head))});
   };
   if(existing)return finish(before,existing);
   if(!eq(before.head,prior))return result('conflict');
   await accept(before.head,'append',b);await admission(before.head,prior,type,time,op,'append',b);await metricAdmission(before,type,op,'append',b);
   if(attempted.has(before.head.recordDigest))return result('pending_confirmation');
   let next;try{next=d.next(before,type,time,op);}catch(e){return result(e.code==='capacity'?'capacity':'invalid_operation');}
   await accept(before.head,'append',b);await admission(before.head,prior,type,time,op,'append',b);await metricAdmission(before,type,op,'append',b);
   // One dispatch per exact observed predecessor. Abort/deadline does not
   // prove cancellation: a late native CAS may still commit.
   attempted.add(before.head.recordDigest);dispatched=true;
   try{await b(ctx=>cas(beforeRaw,next,ctx));}catch{}
   const after=observe(await b(read)),found=after.history.find(x=>x.operation.operationId===op.operationId);
   if(!found)return result(after.head.recordDigest===before.head.recordDigest?'pending_confirmation':'conflict');
   return finish(after,found);
  });}catch(e){return result(e.code==='history_conflict'?'history_conflict':dispatched||e.code==='head_unconfirmed'?'pending_confirmation':e.code||'unavailable');}
 }
 async function captureCurrent(expectedHead,lastRequest=null){
  if(!validHead(expectedHead,d.binding.epoch))throw err('invalid_head');
  const pinned=JSON.parse(JSON.stringify(expectedHead));
  return boundedWork(async b=>{
   await accept(pinned,'capture',b);await requireProof(verifyCapture,{bindingDigest:d.bindingDigest,head:pinned,purpose:'capture'},'allowed',b);
   // Only a positively classified fixture transport outage allows an
   // archive read. Generic errors, deadlines, corrupt data, rejected proofs
   // and observed rollback never enter this branch. Append is unchanged.
   let raw,archived=false;
   const request={bindingDigest:d.bindingDigest,head:pinned,scope:d.binding.scope,owner:d.binding.owner,purpose:'capture'};
   const archive=async()=>{
    const answer=await b(ctx=>readUnavailableArchive(JSON.parse(JSON.stringify(request)),ctx));
    if(!exact(answer,[...Object.keys(request),'raw'])||!Object.keys(request).every(k=>eq(answer[k],request[k]))||typeof answer.raw!=='string')throw err('archive_unconfirmed');
    return answer.raw;
   };
   try{raw=await b(read);}catch(e){
    if(e?.code!=='JOURNAL_TRANSPORT_UNAVAILABLE'||readUnavailableArchive===null)throw e;
    archived=true;raw=await archive();
   }
   const s=observe(raw);
   if(!eq(s.head,pinned)){
    // A newer coherent primary extension may be awaiting acceptance.
    // It is not a fallback permission, but a later newly pinned read may
    // succeed. An archive mismatch or old/different same-sequence head
    // is a conflict and poisons this reader.
    if(archived||BigInt(s.head.sequence)<=BigInt(pinned.sequence))poison=true;
    throw err('head_unconfirmed');
   }
   // The last request's physical predecessor is authenticated by the
   // same immutable ciphertext decode that establishes the accepted head.
   // Semantic decisions deliberately omit this physical digest; matching
   // only the resulting decision would accept a coherently resealed request
   // referencing a different encrypted predecessor.
   if(lastRequest&&!same(s.history.at(-1)||{},lastRequest.type,lastRequest.time,lastRequest.operation,lastRequest.expectedHead))throw err('request_unconfirmed');
   // Closed read-only archive contract. Metrics and every future unqualified
   // effect remain blocked; a verified archive never grants authority.
   if(archived&&!s.history.every(e=>archiveTypes.has(e.type)))throw err('admission_unconfirmed');
   const warningArchive=archived&&s.history.some(e=>e.type==='cloud-warning-enable');
   const checkWarningArchive=async bytes=>{
    if(!warningArchive)return;
    // Existing transport callback must not silently qualify a new effect.
    // An explicit fixture verifier rechecks current exact certificate/copies.
    if(verifyWarningArchive===null)throw err('admission_unconfirmed');
    await requireProof(verifyWarningArchive,{...request,rawDigest:sha(bytes)},'allowed',b);
   };
   await checkWarningArchive(raw);
   await accept(s.head,'capture',b);await requireProof(verifyCapture,{bindingDigest:d.bindingDigest,head:s.head,purpose:'capture'},'allowed',b);await metricAdmission(s,null,null,'capture',b);await accept(s.head,'capture',b);
   if(archived){
    // Re-read the exact bytes under fresh independent archive evidence;
    // a changed or withdrawn proof cannot be accepted as a confirmed read.
    const checked=await archive();if(checked!==raw){poison=true;throw err('history_conflict');}
    await checkWarningArchive(checked);
    await requireProof(verifyCapture,{bindingDigest:d.bindingDigest,head:s.head,purpose:'capture'},'allowed',b);await accept(s.head,'capture',b);
   }
   return {head:JSON.parse(JSON.stringify(s.head)),data:inventory(s.data),decisions:s.history.map(e=>JSON.parse(JSON.stringify(e.decision))),eligible:false,applicationAck:false,authorityGranted:false,productionEligible:false};
  });
 }
 // Retain the original capture API. The separate bound-request read is
 // deliberately read-only and validates the exact last request, including
 // its full authenticated predecessor, without exposing history internals.
 function capture(expectedHead){return captureCurrent(expectedHead);}
 async function captureMetricRequest(expectedHead,request){
  if(!validHead(expectedHead,d.binding.epoch)||!exact(request,['expectedHead','type','time','operation']))throw err('invalid_operation');
  const raw=JSON.stringify(request);if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_PAYLOAD)throw err('capacity');
  const pinned=JSON.parse(JSON.stringify(expectedHead)),plain=JSON.parse(raw);
  // Validate the detached serialized values too. An inherited toJSON
  // must not turn a mandatory bound request into an unbound capture.
  if(!validHead(pinned,d.binding.epoch)||!exact(plain,['expectedHead','type','time','operation'])||
   !validHead(plain.expectedHead,d.binding.epoch)||BigInt(pinned.sequence)!==BigInt(plain.expectedHead.sequence)+1n||
   plain.type!=='ops-metric-refresh'||!clock(plain.time)||!uuid(plain.operation?.operationId)||!hex(plain.operation?.digest)||
   plain.operation.scope!==d.binding.scope||plain.operation.owner!==d.binding.owner)throw err('invalid_operation');
  return captureCurrent(pinned,plain);
 }
 return Object.freeze({append,capture,captureMetricRequest,productionEligible:false,bindingDigest:d.bindingDigest});
}

