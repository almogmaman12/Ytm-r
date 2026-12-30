// Isolated bounded append-only sequence of deterministic named layout
// decisions. No production owner, generic replay, real auth/time or hosted
// durability. The exact canonical effect code is reused from the one-slot
// fixture; every read reconstructs the complete verified chain.
import {createHash} from 'node:crypto';
import manager from './cloud-manager.js';
import {isolatedLayoutSequenceBase,isolatedLayoutSequenceStep} from './cloud-journal-first-layout-decision-fixture.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const seq=x=>typeof x==='string'&&/^(0|[1-9]\d{0,1})$/.test(x);
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const err=code=>Object.assign(Error(code),{code});
const MAX=4*1024*1024,MAX_CIPHER=2*1024*1024;
export const isolatedLayoutSequenceContract='isolated-layout-sequence-native-cas';
function definition({namespace,generation,scope,owner,epoch,expectedVersion,fixtureTime,baseProof,key,maxEntries=4,maxBytes=MAX}={}){
 if(!Number.isSafeInteger(maxEntries)||maxEntries<2||maxEntries>8||!Number.isSafeInteger(maxBytes)||maxBytes<1024||maxBytes>MAX||!Buffer.isBuffer(key)||key.length!==32)throw err('invalid_binding');
 const config={namespace,generation,scope,owner,epoch,expectedVersion,fixtureTime,baseProof:Object.freeze({...baseProof}),key:Buffer.from(key)};
 const binding=Object.freeze({namespace,generation,scope,owner,epoch,expectedVersion,fixtureTime,baseProof:config.baseProof,maxEntries,maxBytes});
 const bindingDigest=hash(JSON.stringify(binding)),crypt=manager.codec(config.key);
 const baseContext='isolated-layout-sequence-base:'+bindingDigest;
 const rootHead=baseCipher=>({sequence:'0',digest:hash(JSON.stringify({bindingDigest,baseCipher,proof:config.baseProof})),proof:config.baseProof});
 const header=(sequence,previous,operation,time)=>({sequence,previousDigest:previous.digest,operationId:operation.operationId,operationDigest:operation.digest,fixtureTime:time});
 const entryContext=h=>'isolated-layout-sequence-entry:'+bindingDigest+':'+hash(JSON.stringify(h));
 function seed(packed){
  const data=isolatedLayoutSequenceBase(config,packed),payload=JSON.stringify(data);
  if(Buffer.byteLength(payload)>1024*1024)throw err('capacity');
  const baseCipher=crypt.seal(payload,baseContext),head=rootHead(baseCipher);
  const raw=JSON.stringify({version:1,bindingDigest,baseCipher,entries:[],head});
  if(Buffer.byteLength(raw)>maxBytes)throw err('capacity');return {raw,head};
 }
 function step(data,last,op,time,expected){
  return isolatedLayoutSequenceStep({...config,expectedVersion:expected,fixtureTime:time,baseProof:last.proof},data,op);
 }
 function decode(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>maxBytes)throw err('invalid_record');
  const row=JSON.parse(raw);
  if(JSON.stringify(row)!==raw||!exact(row,['version','bindingDigest','baseCipher','entries','head'])||row.version!==1||row.bindingDigest!==bindingDigest||
    typeof row.baseCipher!=='string'||row.baseCipher.length>MAX_CIPHER||!Array.isArray(row.entries)||row.entries.length>maxEntries)throw err('invalid_record');
  let data=isolatedLayoutSequenceBase(config,JSON.parse(crypt.open(row.baseCipher,baseContext).toString())),head=rootHead(row.baseCipher),time=fixtureTime,expected=expectedVersion;
  const history=[],seen=new Set();
  for(const [i,e] of row.entries.entries()){
   if(!exact(e,['sequence','previousDigest','operationId','operationDigest','fixtureTime','cipher','digest'])||e.sequence!==String(i+1)||e.previousDigest!==head.digest||
      !uuid(e.operationId)||seen.has(e.operationId)||!hex(e.operationDigest)||!Number.isSafeInteger(e.fixtureTime)||e.fixtureTime<time||
      i>0&&e.fixtureTime===time||typeof e.cipher!=='string'||e.cipher.length>MAX_CIPHER||!hex(e.digest))throw err('invalid_record');
   const h={sequence:e.sequence,previousDigest:e.previousDigest,operationId:e.operationId,operationDigest:e.operationDigest,fixtureTime:e.fixtureTime};
   if(hash(JSON.stringify({...h,cipher:e.cipher}))!==e.digest)throw err('invalid_record');
   const v=JSON.parse(crypt.open(e.cipher,entryContext(h)).toString());
   const derived=step(data,head,v.operation,e.fixtureTime,expected);
   if(!eq(v,{operation:derived.operation,effect:derived.effect,proof:derived.proof})||v.operation.operationId!==e.operationId||v.operation.digest!==e.operationDigest)throw err('invalid_record');
   const previous=head;head={sequence:e.sequence,digest:e.digest,proof:derived.proof};data=derived.data;time=e.fixtureTime;expected=derived.effect.after.updated;
   history.push({previous,head,operation:derived.operation,effect:derived.effect,fixtureTime:time});seen.add(e.operationId);
  }
  if(!eq(row.head,head))throw err('invalid_record');
  return {row,head,data,time,expected,history};
 }
 function append(state,op,time){
  if(state.row.entries.length>=maxEntries)throw err('capacity');
  if(!Number.isSafeInteger(time)||time<state.time||state.row.entries.length&&time===state.time)throw err('stale_time');
  const derived=step(state.data,state.head,op,time,state.expected),h=header(String(state.row.entries.length+1),state.head,derived.operation,time);
  const payload=JSON.stringify({operation:derived.operation,effect:derived.effect,proof:derived.proof});
  if(Buffer.byteLength(payload)>1024*1024)throw err('capacity');
  const cipher=crypt.seal(payload,entryContext(h)),entry={...h,cipher,digest:hash(JSON.stringify({...h,cipher}))};
  const head={sequence:entry.sequence,digest:entry.digest,proof:derived.proof};
  const raw=JSON.stringify({...state.row,entries:[...state.row.entries,entry],head});
  if(Buffer.byteLength(raw)>maxBytes)throw err('capacity');return {raw,head};
 }
 return {binding,bindingDigest,seed,decode,append,config};
}
export function isolatedLayoutSequenceSeed(config,packedBase){
 const d=definition(config);return Object.freeze({binding:d.binding,bindingDigest:d.bindingDigest,...d.seed(packedBase),productionEligible:false});
}
export function createIsolatedLayoutSequence({store,verifyHead,verifyAdmission,authorizeCapture,timeoutMs=8000,...config}={}){
 const d=definition(config);
 if(store?.transport!==isolatedLayoutSequenceContract||store.productionEligible!==false||store.bindingDigest!==d.bindingDigest||
   typeof store.read!=='function'||typeof store.cas!=='function'||typeof verifyHead!=='function'||typeof verifyAdmission!=='function'||typeof authorizeCapture!=='function'||
   !Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw err('invalid_store');
 const read=store.read.bind(store),cas=store.cas.bind(store);
 let seen=null,poison=false,flight=false;const attempted=new Set();
 const result=(status,extra={})=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false,...extra});
 function observe(raw){
  let x;try{x=d.decode(raw);}catch{poison=true;throw err('voter_conflict');}
  if(seen&&(seen.baseCipher!==x.row.baseCipher||seen.entries.length>x.row.entries.length||
    seen.entries.some((e,i)=>!eq(e,x.row.entries[i])))){poison=true;throw err('voter_conflict');}
  seen={baseCipher:x.row.baseCipher,entries:x.row.entries};return x;
 }
 function request(input){
  if(!exact(input,['expectedHead','operation','fixtureTime'])||!exact(input.expectedHead,['sequence','digest','proof'])||!seq(input.expectedHead.sequence)||!hex(input.expectedHead.digest)||
     !exact(input.operation,['operationId','scope','owner','expectedVersion','layout','digest','expiresAt'])||!uuid(input.operation.operationId)||!hex(input.operation.digest)||input.operation.scope!==d.binding.scope||input.operation.owner!==d.binding.owner||!Number.isSafeInteger(input.fixtureTime)||input.operation.expiresAt!==input.fixtureTime+60000)throw err('invalid_operation');
  let copied;try{const text=JSON.stringify(input);if(Buffer.byteLength(text)>32*1024)throw err('invalid_operation');copied=JSON.parse(text);}catch{throw err('invalid_operation');}
  return copied;
 }
 async function boundedWork(fn){
  if(flight||poison)throw err(poison?'voter_conflict':'busy');flight=true;
  const started=performance.now(),ctl=new AbortController();let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{ctl.abort();reject(err('deadline'));},timeoutMs);});
  async function bounded(call){
   if(performance.now()-started>=timeoutMs)throw err('deadline');
   const local=new AbortController(),begin=performance.now(),cap=Math.max(10,Math.floor(timeoutMs/10));let alarm;
   const cancel=()=>local.abort();ctl.signal.addEventListener('abort',cancel,{once:true});
   const limit=new Promise((_,reject)=>{alarm=setTimeout(()=>{local.abort();reject(err('deadline'));},cap);});
   try{const v=await Promise.race([Promise.resolve().then(()=>call({signal:local.signal})),deadline,limit]);
    if(performance.now()-started>=timeoutMs||performance.now()-begin>=cap)throw err('deadline');return v;
   }finally{clearTimeout(alarm);ctl.signal.removeEventListener('abort',cancel);local.abort();}
  }
  try{return await fn(bounded);}finally{clearTimeout(timer);ctl.abort();flight=false;}
 }
 async function verifyCurrent(head,bounded){
  const proof=Object.freeze({bindingDigest:d.bindingDigest,head:JSON.parse(JSON.stringify(head))});
  const expected=JSON.stringify({...proof,verified:true});
  if(JSON.stringify(await bounded(ctx=>verifyHead(proof,ctx)))!==expected)throw err('head_unconfirmed');
 }
 async function admit(request,phase,bounded){
  const proof={bindingDigest:d.bindingDigest,sequence:request.expectedHead.sequence,predecessor:request.expectedHead.digest,operationId:request.operation.operationId,digest:request.operation.digest,fixtureTime:request.fixtureTime,scope:d.binding.scope,owner:d.binding.owner,phase};
  if(!eq(await bounded(ctx=>verifyAdmission(Object.freeze({...proof}),ctx)),{...proof,allowed:true}))throw err('admission_unconfirmed');
 }
 // Lookup and full checkpoint capture are private isolated fixture results.
 // Full capture is a separate privileged capability, not implied by a
 // read of a named operation receipt or by current head verification.
 async function captureAllowed(head,bounded){
  const proof=Object.freeze({namespace:d.binding.namespace,generation:d.binding.generation,bindingDigest:d.bindingDigest,head:JSON.parse(JSON.stringify(head)),purpose:'non_electable_shadow_restore_fixture'});
  const expected=JSON.stringify({...proof,allowed:true});
  if(JSON.stringify(await bounded(ctx=>authorizeCapture(proof,ctx)))!==expected)throw err('capture_unauthorized');
 }
 function historical(state,r){
  const item=state.history.find(x=>x.operation.operationId===r.operation.operationId);
  if(!item)return null;
  if(!eq(item.previous,r.expectedHead)||!eq(item.operation,r.operation)||item.fixtureTime!==r.fixtureTime)throw err('conflict');
  return item;
 }
 async function append(input){
  let r;try{r=request(input);}catch{return result('invalid_operation');}
  try{return await boundedWork(async bounded=>{
   const raw=await bounded(read),state=observe(raw);
   await verifyCurrent(state.head,bounded);
   const old=historical(state,r);
   if(old){await admit(r,'read',bounded);await verifyCurrent(state.head,bounded);return result('already_decided_fixture',{head:old.head});}
   if(!eq(state.head,r.expectedHead))return result('stale_head');
   if(attempted.has(state.head.digest))return result('pending_confirmation');
   await admit(r,'append',bounded);
   const next=d.append(state,r.operation,r.fixtureTime);
   await verifyCurrent(state.head,bounded);await admit(r,'append',bounded);
   // Only one explicit CAS per observed predecessor on this instance.
   // A timed-out native commit can still complete; read-back is required.
   // Verification and native CAS are not one atomic distributed transaction.
   // A fresh wrapper may compete for the same slot; exact CAS resolves it.
   attempted.add(state.head.digest);
   try{await bounded(ctx=>cas(raw,next.raw,ctx));}catch{}
   const after=observe(await bounded(read));await verifyCurrent(after.head,bounded);
   const saved=historical(after,r);
   if(!saved)return result('pending_confirmation');
   await admit(r,'read',bounded);await verifyCurrent(after.head,bounded);
   return result('decided_fixture',{head:saved.head});
  });}catch(e){return result(['capacity','conflict','stale_time','invalid_operation','voter_conflict','busy','admission_unconfirmed','head_unconfirmed'].includes(e?.code)?e.code:'pending_confirmation');}
 }
 async function lookup(input){
  const r=request(input);return boundedWork(async bounded=>{
   const state=observe(await bounded(read));await verifyCurrent(state.head,bounded);
   const item=historical(state,r);if(!item)return null;
   await admit(r,'read',bounded);await verifyCurrent(state.head,bounded);return item;
  });
 }
 async function captureHead(expectedHead){
  if(!exact(expectedHead,['sequence','digest','proof'])||!seq(expectedHead.sequence)||!hex(expectedHead.digest))throw err('invalid_head');
  const encoded=JSON.stringify(expectedHead);if(Buffer.byteLength(encoded)>2048)throw err('invalid_head');expectedHead=JSON.parse(encoded);
  return boundedWork(async bounded=>{
   await captureAllowed(expectedHead,bounded);
   const state=observe(await bounded(read));if(!eq(state.head,expectedHead))throw err('stale_head');
   await verifyCurrent(state.head,bounded);
   const data={...state.data,rows:new Map(state.data.rows.map(([n,rows])=>[n,new Map(rows)]))};
   const again=observe(await bounded(read));if(!eq(again.head,state.head))throw err('stale_head');
   await verifyCurrent(again.head,bounded);await captureAllowed(again.head,bounded);
   // These are separate verified observations, not atomic proof+return.
   return {proof:state.head.proof,data,head:state.head,productionEligible:false,authorityGranted:false};
  });
 }
 return Object.freeze({append,lookup,captureHead,bindingDigest:d.bindingDigest,productionEligible:false,authorityGranted:false});
}

// Narrow fixture validation for native storage. No mutation or data access
// beyond supplied canonical bytes. Both exact records must be rooted at the
// explicitly provisioned seed; append cannot replace any existing prefix.
export function validateIsolatedLayoutSequenceRecord(config,seed,raw){
 const d=definition(config),initial=d.decode(seed.raw),current=d.decode(raw);
 if(seed.productionEligible!==false||seed.bindingDigest!==d.bindingDigest||!eq(seed.binding,d.binding)||initial.row.entries.length!==0||
    !eq(seed.head,initial.head)||initial.row.baseCipher!==current.row.baseCipher)throw err('invalid_seed');
 return Object.freeze({bindingDigest:d.bindingDigest,head:current.head,entries:current.row.entries.length,productionEligible:false});
}
export function validateIsolatedLayoutSequenceAppend(config,seed,before,after){
 const d=definition(config),a=d.decode(before),b=d.decode(after);
 const first=validateIsolatedLayoutSequenceRecord(config,seed,before),last=validateIsolatedLayoutSequenceRecord(config,seed,after);
 if(b.row.entries.length!==a.row.entries.length+1||a.row.entries.some((e,i)=>!eq(e,b.row.entries[i]))||
    b.row.entries.at(-1).previousDigest!==a.head.digest)throw err('not_exact_append');
 return Object.freeze({before:first.head,after:last.head,productionEligible:false});
}

