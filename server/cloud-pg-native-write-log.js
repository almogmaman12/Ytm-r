'use strict';
// Actual restricted native PostgreSQL append/readback MIRROR transport for
// one closed typed app-write slot. Never authoritative; no seed, DDL, UPDATE,
// DELETE, runtime admission grant, quorum or application ACK.
const {isEndpoint,endpointResourceDigest}=require('./cloud-postgres');
const {isNativeWriteLogSlot}=require('./cloud-native-write-log-protocol');
const TABLE='ytmr_coordination_private.accepted_head_log',MAX_RAW=16384;
const unavailable=()=>Error('Native write log mirror unavailable');
const conflict=()=>Object.assign(Error('Native write log mirror conflict'),{code:'NATIVE_WRITE_LOG_CONFLICT'});
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const mirrors=new WeakSet(),admissions=new WeakMap();
const isNativePgWriteLog=x=>mirrors.has(x);
// Only actual durable native readback creates this private in-process
// admission for the isolated staged legacy adapter, not an authority grant.
const nativePgWriteLogAdmission=x=>admissions.get(x)??null;
function createNativePgWriteLog({slot,endpoint,retainedLatestHead,retainedLatestProof,verifyRetainedFloor,reserve}={}){
 if(!isNativeWriteLogSlot(slot)||!isEndpoint(endpoint)||!['Neon','Supabase'].includes(endpoint.name)||endpoint.name!==slot.binding.journalDomain||
    endpointResourceDigest(endpoint)!==slot.binding.journalResourceDigest||typeof verifyRetainedFloor!=='function'||typeof reserve!=='function')throw unavailable();
 const transaction=endpoint.transaction.bind(endpoint),floor=slot.floor,pin=slot.validateHead(retainedLatestHead);
 if(![floor.index,slot.indices.intent,slot.indices.result].includes(pin.index)||pin.index===floor.index&&!equal(pin,floor))throw conflict();
 if(pin.index===slot.indices.intent)slot.decodeIntent(pin);
 const pinProofDigest=slot.verifyLatestPin(pin,retainedLatestProof);
 let tail=Promise.resolve(),poison=false,seenIntent=null,seenResult=null,intentAttempted=false,resultAttempted=false;
 const serial=fn=>{const p=tail.then(async()=>{if(poison)throw conflict();try{return await fn();}catch(e){if(e?.code==='NATIVE_WRITE_LOG_CONFLICT')poison=true;throw e;}});tail=p.catch(()=>{});return p;};
 // The caller supplies an independently retained expected floor verifier.
 // This transport never invents it from the current database contents.
 async function verifyFloor(){
  if(await verifyRetainedFloor(Object.freeze({namespace:slot.namespace,generation:slot.binding.generation,retainedHead:floor,retainedLatestHead:pin,pinProofDigest,
    grantSubjectDigest:slot.grantSubjectDigest,journalDomain:endpoint.name,journalResourceDigest:slot.binding.journalResourceDigest}))!==true)throw unavailable();
 }
 async function budget(kind){
  if(await reserve(Object.freeze({kind,provider:endpoint.name,resourceDigest:slot.binding.journalResourceDigest,maxTransactions:kind==='append'?2:1,maxInsertRows:kind==='append'?1:0}))!==true)throw unavailable();
 }
 async function primary(q,write=false){
  const r=await q("SELECT pg_is_in_recovery() AS recovering,current_setting('transaction_read_only') AS read_only");
  if(r?.length!==1||r[0].recovering!==false||r[0].read_only!=='off')throw unavailable();
  if(write){await q("SET LOCAL synchronous_commit='on'");const c=await q("SELECT current_setting('synchronous_commit') AS sync");if(c?.length!==1||c[0].sync!=='on')throw unavailable();}
 }
 async function latest(q){
  // Read only the exact retained floor and at most two known adjacent
  // records (and one possible conflicting extra); no history scan or
  // caller-selected SQL. A missing floor never seeds anything.
  const rows=await q('SELECT idx::text AS "index",authority_digest AS "authorityDigest",head_digest AS "headDigest",CASE WHEN octet_length(record_raw)<=$3 THEN record_raw END AS raw FROM '+TABLE+' WHERE namespace=$1 AND generation=$2 AND idx>=$4::bigint ORDER BY idx ASC LIMIT 4',[slot.namespace,slot.binding.generation,MAX_RAW,floor.index]);
  if(!Array.isArray(rows)||rows.length<1||rows.length>3||!equal(slot.validateHead(rows[0]),floor))throw conflict();
  if(rows.length===1){if(pin.index!==floor.index||seenIntent||seenResult)throw conflict();return Object.freeze({state:'floor',head:floor});}
  const intent=slot.validateHead(rows[1]);slot.decodeIntent(intent);
  if(pin.index===slot.indices.intent&&!equal(pin,intent)||seenIntent&&!equal(seenIntent,intent))throw conflict();
  if(rows.length===2){if(pin.index===slot.indices.result||seenResult)throw conflict();seenIntent=intent;return Object.freeze({state:'intent',head:intent,intentHead:intent});}
  const result=slot.validateHead(rows[2]);slot.decodeResult(result,intent);
  if(pin.index===slot.indices.result&&!equal(pin,result)||seenResult&&!equal(seenResult,result))throw conflict();
  seenIntent=intent;seenResult=result;
  return Object.freeze({state:'result',head:result,intentHead:intent,resultHead:result});
 }
 const readNative=()=>transaction(async q=>{await primary(q);return latest(q);});
 async function observed(){
  await verifyFloor();await budget('read');const actual=await readNative();await verifyFloor();return actual;
 }
 function readSlot(){return serial(observed);}
 function append(kind,record,expectedHead){
  // Immutable input snapshot and exact protocol validation before I/O.
  const value=slot.validateHead(structuredClone(record)),expected=slot.validateHead(structuredClone(expectedHead));
  if(kind==='intent'){slot.decodeIntent(value);if(!equal(expected,floor))throw conflict();}
  else if(kind==='result')slot.decodeResult(value,expected);
  else throw conflict();
  return serial(async()=>{
   if(!slot.current())throw unavailable();await verifyFloor();await budget('append');
   const actual=await transaction(async q=>{
    await primary(q,true);const old=await latest(q);
    if(kind==='intent'&&old.state!=='floor'){
      if(!equal(old.intentHead,value))throw conflict();return old;
    }
    if(kind==='result'&&old.state==='result'){
      if(!equal(old.resultHead,value)||!equal(old.intentHead,expected))throw conflict();return old;
    }
    if(!equal(old.head,expected)||kind==='result'&&old.state!=='intent')throw conflict();
    if(kind==='intent'?intentAttempted:resultAttempted)throw unavailable();
    if(!slot.current())throw unavailable();
    if(kind==='intent')intentAttempted=true;else resultAttempted=true;
    // Exact immutable predecessor + no later row, unique next index.
    // SELECT/INSERT-only role needs no FOR UPDATE and cannot overwrite.
    const rows=await q('INSERT INTO '+TABLE+'(namespace,generation,idx,authority_digest,head_digest,record_raw) SELECT $1,$2,$3::bigint,$4,$5,$6 WHERE EXISTS(SELECT 1 FROM '+TABLE+' WHERE namespace=$1 AND generation=$2 AND idx=$7::bigint AND authority_digest=$8 AND head_digest=$9 AND record_raw=$10) AND NOT EXISTS(SELECT 1 FROM '+TABLE+' WHERE namespace=$1 AND generation=$2 AND idx>$7::bigint) ON CONFLICT(namespace,generation,idx) DO NOTHING RETURNING idx::text AS "index",head_digest AS "headDigest"',[slot.namespace,slot.binding.generation,value.index,value.authorityDigest,value.headDigest,value.raw,expected.index,expected.authorityDigest,expected.headDigest,expected.raw]);
    if(rows?.length!==1||rows[0].index!==value.index||rows[0].headDigest!==value.headDigest)throw unavailable();
    if(!slot.current())throw unavailable();
    return kind==='intent'?{state:'intent',head:value,intentHead:value}:{state:'result',head:value,intentHead:expected,resultHead:value};
   });
   // Even a successful native COMMIT is not the readback. Preserve the
   // process minimum so a known committed record cannot disappear later.
   if(actual.intentHead)seenIntent=actual.intentHead;if(actual.resultHead)seenResult=actual.resultHead;
   const confirmed=await readNative();await verifyFloor();
   if(!slot.current()||!equal(kind==='intent'?confirmed.intentHead:confirmed.resultHead,value))throw conflict();
   return confirmed;
  });
 }
 function admission(head){
  if(!slot.current()||!seenIntent||!equal(seenIntent,head))throw unavailable();
  const value=Object.freeze({mode:'staged_native_pg_mirror_intent',intentHeadDigest:head.headDigest,productionEligible:false,authorityGranted:false,applicationAck:false});
  admissions.set(value,Object.freeze({slot,intentHead:head,mirror:api}));return value;
 }
 async function admit(){
  const old=await readSlot();
  if(old.state==='result')return Object.freeze({state:'result',resultHead:old.resultHead,intentHead:old.intentHead});
  if(old.state==='intent')return Object.freeze({state:'intent',admission:admission(old.intentHead),intentHead:old.intentHead});
  const next=await append('intent',slot.buildIntent(),floor);
  if(next.state==='result')return Object.freeze({state:'result',resultHead:next.resultHead,intentHead:next.intentHead});
  return Object.freeze({state:'intent',admission:admission(next.intentHead),intentHead:next.intentHead});
 }
 async function finalize(admitted,native){
  const a=nativePgWriteLogAdmission(admitted);
  if(!a||a.mirror!==api||a.slot!==slot||!slot.current())throw unavailable();
  const old=await readSlot();
  if(old.state==='result'){
   const body=slot.decodeResult(old.resultHead,old.intentHead);
   // Existing exact result only; no ciphertext regeneration on retry.
   if(!equal(body.nativeResult,native))throw conflict();return old;
  }
  if(old.state!=='intent'||!equal(old.intentHead,a.intentHead))throw conflict();
  return append('result',slot.buildResult(a.intentHead,native),a.intentHead);
 }
 const api=Object.freeze({slot,readSlot,admit,finalize,productionEligible:false,authorityGranted:false,applicationAck:false,independentAuthorityActivated:false,mode:'native_pg_mirror_only'});
 mirrors.add(api);return api;
}
module.exports={createNativePgWriteLog,isNativePgWriteLog,nativePgWriteLogAdmission};
