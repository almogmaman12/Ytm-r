'use strict';
// Native PostgreSQL transport for an already provisioned exact independent
// acceptor slot. Never creates tables/rows, elects owner or grants an ACK.
// The caller must provide independently verified membership/retained floor.
const {createHash}=require('node:crypto');
const {isEndpoint}=require('./cloud-postgres');
const MAX=9223372036854775807n,LIMIT=128*1024,STATE_LIMIT=LIMIT*3;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const round=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=MAX;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const ballot=x=>exact(x,['round','proposer'])&&round(x.round)&&hex(x.proposer);
const cmp=(a,b)=>a===null?(b===null?0:-1):b===null?1:BigInt(a.round)<BigInt(b.round)?-1:BigInt(a.round)>BigInt(b.round)?1:a.proposer<b.proposer?-1:a.proposer>b.proposer?1:0;
const sha=x=>createHash('sha256').update(x).digest('hex');
const conflict=()=>Object.assign(Error('Independent PostgreSQL voter conflict'),{code:'DECREE_CONFLICT'});
const unavailable=()=>Error('Independent PostgreSQL voter unavailable');
const bindingFields=['version','namespace','generation','membershipDigest','pinDigest','slot','provider','domain','voterId'];
const stateFields=['slot','domain','voterId','promise','accepted'];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function binding(raw){
 if(!exact(raw,bindingFields)||raw.version!==1||!['Neon','Supabase'].includes(raw.provider)||raw.domain!==raw.provider||
  !['namespace','generation','membershipDigest','pinDigest','slot','voterId'].every(k=>hex(raw[k])))throw conflict();
 const x=Object.fromEntries(bindingFields.map(k=>[k,raw[k]]));
 return Object.freeze(x);
}
function createPgIndependentAcceptor({endpoint,identity,retainedStateRaw,verifyIndependentFloor,validateCandidate}={}){
 const pin=binding(identity);
 if(!isEndpoint(endpoint)||endpoint.name!==pin.provider||typeof verifyIndependentFloor!=='function'||typeof validateCandidate!=='function')throw unavailable();
 const transaction=endpoint.transaction.bind(endpoint);
 // Dedicated schema AND non-application table name: the legacy schema
 // discovery, fence installer, checkpoint and replica copy must never
 // enumerate or overwrite this independent state. No automatic fallback.
 const table='ytmr_coordination_private.acceptor_state';
 const identityRaw=JSON.stringify(pin),identityDigest=sha(identityRaw);
 function candidate(value){
  try{if(typeof value!=='string'||Buffer.byteLength(value)>LIMIT||validateCandidate(value,pin)!==true)throw conflict();}catch{throw conflict();}
 }
 function state(raw){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>STATE_LIMIT)throw conflict();
  let s;try{s=JSON.parse(raw);}catch{throw conflict();}
  if(!exact(s,stateFields)||JSON.stringify(s)!==raw||s.slot!==pin.slot||s.domain!==pin.domain||s.voterId!==pin.voterId||
   (s.promise!==null&&!ballot(s.promise))||(s.accepted!==null&&(!exact(s.accepted,['ballot','value'])||!ballot(s.accepted.ballot)||cmp(s.accepted.ballot,s.promise)>0)))throw conflict();
  if(s.accepted)candidate(s.accepted.value);
  return s;
 }
 function monotone(before,after){
  if(cmp(after.promise,before.promise)<0||(before.accepted&&(after.accepted===null||cmp(after.accepted.ballot,before.accepted.ballot)<0||
    cmp(after.accepted.ballot,before.accepted.ballot)===0&&after.accepted.value!==before.accepted.value)))throw conflict();
 }
 let floor=state(retainedStateRaw),tail=Promise.resolve(),poisoned=false;
 // Never use a rejected/possibly rolled-back connection result as durable
 // evidence. Keep committed/read-backed observations monotonic per instance.
 function serial(fn){
  const p=tail.then(async()=>{if(poisoned)throw conflict();try{return await fn();}catch(e){if(e?.code==='DECREE_CONFLICT')poisoned=true;throw e;}});
  tail=p.catch(()=>{});return p;
 }
 async function proof(){
  if(await verifyIndependentFloor(Object.freeze({identity:pin,identityDigest,retainedStateRaw,retainedStateDigest:sha(retainedStateRaw)}))!==true)throw unavailable();
 }
 // Fixed SQL only; no arbitrary caller-selected identifiers, SQL or role.
 // Force native primary and synchronous WAL before any mutation. Provider
 // failover/no-restore and actual trusted role qualification remain external.
 async function requirePrimary(q,write){
  const rows=await q("SELECT pg_is_in_recovery() AS recovering, current_setting('transaction_read_only') AS read_only");
  if(rows?.length!==1||rows[0].recovering!==false||rows[0].read_only!=='off')throw unavailable();
  if(write){
   await q("SET LOCAL synchronous_commit='on'");
   const check=await q("SELECT current_setting('synchronous_commit') AS sync");
   if(check?.length!==1||check[0].sync!=='on')throw unavailable();
  }
 }
 async function row(q,lock){
  const rows=await q('SELECT CASE WHEN octet_length(identity_raw)<=$3 THEN identity_raw END AS identity_raw, CASE WHEN octet_length(state_raw)<=$2 THEN state_raw END AS state_raw FROM '+table+' WHERE slot=$1'+(lock?' FOR UPDATE':''),[pin.slot,STATE_LIMIT,Buffer.byteLength(identityRaw)]);
  if(rows?.length!==1||rows[0].identity_raw!==identityRaw)throw conflict();
  const raw=rows[0].state_raw,s=state(raw);monotone(floor,s);
  // Existing row is observed before our own mutation. Retain that floor
  // even when the subsequent UPDATE/COMMIT is ambiguous.
  floor=s;return {raw,s};
 }
 async function committedRead(){
  const r=await transaction(async q=>{await requirePrimary(q,false);return row(q,false);});
  monotone(floor,r.s);floor=r.s;return r;
 }
 async function read(){return serial(async()=>{await proof();const r=await committedRead();await proof();return r.raw;});}
 function mutate(kind,b,value){
  return serial(async()=>{
   if(!ballot(b))throw conflict();const vote=Object.freeze({round:b.round,proposer:b.proposer});
   if(kind==='accept')candidate(value);
   await proof();
   const result=await transaction(async q=>{
    await requirePrimary(q,true);
    const {raw,s}=await row(q,true);
    let next;
    if(kind==='prepare'){
     if(cmp(vote,s.promise)<0)return null;
     next={...s,promise:vote};
    }else{
     if(cmp(vote,s.promise)!==0)return null;
     if(s.accepted&&cmp(vote,s.accepted.ballot)===0&&s.accepted.value!==value)throw conflict();
     next={...s,accepted:{ballot:vote,value}};
    }
    const out=JSON.stringify(next);state(out);monotone(s,next);
    if(out!==raw){
     const updated=await q('UPDATE '+table+' SET state_raw=$1 WHERE slot=$2 AND identity_raw=$3 AND state_raw=$4 RETURNING state_raw',[out,pin.slot,identityRaw,raw]);
     if(updated?.length!==1||updated[0].state_raw!==out)throw conflict();
    }
    return {raw:out,s:next};
   });
   // Unknown COMMIT throws; do not issue automatic retry or infer a vote.
   // If COMMIT succeeded, protect that floor before subsequent readback.
   if(result){monotone(floor,result.s);floor=result.s;}
   const actual=await committedRead();
   await proof();
   if(!result)return null;
   if(actual.raw!==result.raw)throw unavailable();
   return actual.raw;
  });
 }
 return Object.freeze({slot:pin.slot,domain:pin.domain,voterId:pin.voterId,membershipDigest:pin.membershipDigest,identityDigest,
  read,prepare:(b)=>mutate('prepare',b),accept:(b,v)=>mutate('accept',b,v),
  productionEligible:false,authorityGranted:false,applicationAck:false});
}
module.exports={createPgIndependentAcceptor};
