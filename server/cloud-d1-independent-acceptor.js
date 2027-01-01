'use strict';
// Fixed conditional atomic D1 acceptor transport. Existing REST transport
// only; no schema creation, polling, routes, authority or application ACK.
const {createHash}=require('node:crypto');
const {d1EndpointIdentity}=require('./cloudflare-d1');
const MAX=9223372036854775807n,LIMIT=128*1024,STATE_LIMIT=LIMIT*3;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const round=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=MAX;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const ballot=x=>exact(x,['round','proposer'])&&round(x.round)&&hex(x.proposer);
const cmp=(a,b)=>a===null?(b===null?0:-1):b===null?1:BigInt(a.round)<BigInt(b.round)?-1:BigInt(a.round)>BigInt(b.round)?1:a.proposer<b.proposer?-1:a.proposer>b.proposer?1:0;
const sha=x=>createHash('sha256').update(x).digest('hex');
const conflict=()=>Object.assign(Error('Independent D1 voter conflict'),{code:'DECREE_CONFLICT'});
const unavailable=()=>Error('Independent D1 voter unavailable');
const bindingFields=['version','namespace','generation','membershipDigest','pinDigest','slot','provider','domain','voterId','accountDigest','databaseDigest'];
const stateFields=['slot','domain','voterId','promise','accepted'];
// D1 cannot isolate a second SQL schema. This table deliberately does not
// start ytmr_ so the legacy application reflection/copy cannot select it.
// Exact native DDL/metadata guard; never execute this DDL in this adapter.
const TABLE='coordination_private_acceptor_state';
const expectedDdl='CREATE TABLE '+TABLE+' (slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL) WITHOUT ROWID';
const stable="EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='"+TABLE+"' AND tbl_name=name AND sql=?) AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE lower(tbl_name)='"+TABLE+"' AND (type='trigger' OR (type='index' AND sql IS NOT NULL)))";
const READ='SELECT CASE WHEN length(CAST(identity_raw AS BLOB))<=? THEN identity_raw END AS identity_raw, CASE WHEN length(CAST(state_raw AS BLOB))<=? THEN state_raw END AS state_raw FROM '+TABLE+' WHERE slot=? COLLATE BINARY AND '+stable+' LIMIT 2';
const CAS='UPDATE '+TABLE+' SET state_raw=? WHERE slot=? COLLATE BINARY AND identity_raw=? COLLATE BINARY AND state_raw=? COLLATE BINARY AND '+stable+' RETURNING state_raw';
function createD1IndependentAcceptor({endpoint,identity,retainedStateRaw,verifyIndependentFloor,validateCandidate,reserve}={}){
 const resource=d1EndpointIdentity(endpoint);
 if(!resource||!exact(identity,bindingFields)||identity.version!==1||identity.provider!=='Cloudflare D1'||identity.domain!=='Cloudflare'||
    !['namespace','generation','membershipDigest','pinDigest','slot','voterId','accountDigest','databaseDigest'].every(k=>hex(identity[k]))||
    resource.accountDigest!==identity.accountDigest||resource.databaseDigest!==identity.databaseDigest||
    typeof verifyIndependentFloor!=='function'||typeof validateCandidate!=='function'||typeof reserve!=='function')throw unavailable();
 const pin=Object.freeze(Object.fromEntries(bindingFields.map(k=>[k,identity[k]])));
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
 function serial(fn){
  const p=tail.then(async()=>{if(poisoned)throw conflict();try{return await fn();}catch(e){if(e?.code==='DECREE_CONFLICT')poisoned=true;throw e;}});
  tail=p.catch(()=>{});return p;
 }
 async function proof(){
  if(await verifyIndependentFloor(Object.freeze({identity:pin,identityDigest,retainedStateRaw,retainedStateDigest:sha(retainedStateRaw)}))!==true)throw unavailable();
 }
 async function budget(kind){
  // Pre-reserve the complete possible request envelope. Uncertain calls are
  // not refunded by this adapter, and this is not a verified billed-row cap.
  if(await reserve(Object.freeze({provider:pin.provider,accountDigest:pin.accountDigest,databaseDigest:pin.databaseDigest,slot:pin.slot,operation:kind,maxRequests:kind==='read'?1:3,maxMutationRequests:kind==='read'?0:1}))!==true)throw unavailable();
 }
 async function primary(sql,params){
  // Existing REST transport exposes primary confirmation through the third
  // arg. No fallback write, replica read, guessed ACK or provider retry.
  const rows=await endpoint(sql,params,true);
  if(!Array.isArray(rows))throw unavailable();
  return rows;
 }
 async function committedRead(){
  const rows=await primary(READ,[Buffer.byteLength(identityRaw),STATE_LIMIT,pin.slot,expectedDdl]);
  if(rows.length!==1||!exact(rows[0],['identity_raw','state_raw'])||rows[0].identity_raw!==identityRaw)throw conflict();
  const raw=rows[0].state_raw,s=state(raw);monotone(floor,s);floor=s;return {raw,s};
 }
 async function read(){return serial(async()=>{await proof();await budget('read');const r=await committedRead();await proof();return r.raw;});}
 function mutate(kind,b,value){
  return serial(async()=>{
   if(!ballot(b))throw conflict();const vote=Object.freeze({round:b.round,proposer:b.proposer});
   if(kind==='accept')candidate(value);
   await proof();await budget(kind);const {raw,s}=await committedRead();
   let next;
   if(kind==='prepare'){
    if(cmp(vote,s.promise)>=0)next={...s,promise:vote};
   }else if(cmp(vote,s.promise)===0){
    if(s.accepted&&cmp(vote,s.accepted.ballot)===0&&s.accepted.value!==value)throw conflict();
    next={...s,accepted:{ballot:vote,value}};
   }
   if(!next){await proof();return null;}
   const out=JSON.stringify(next);state(out);monotone(s,next);
   if(out!==raw){
    // SQLite/D1 conditional UPDATE is one atomic statement. A racing newer
    // state cannot satisfy the exact predecessor, identity and DDL guards.
    // Absent/ambiguous result never sends again; a new higher ballot must
    // resolve independently observed state through the proposer.
    await proof();const rows=await primary(CAS,[out,pin.slot,identityRaw,raw,expectedDdl]);
    if(rows.length===0){await committedRead();await proof();throw unavailable();}
    if(rows.length!==1||!exact(rows[0],['state_raw'])||rows[0].state_raw!==out)throw conflict();
    // Successful primary-confirmed UPDATE may already be durable. Retain
    // floor ahead of separate readback even if the latter loses its ACK.
    monotone(floor,next);floor=next;
   }
   const actual=await committedRead();await proof();
   if(actual.raw!==out)throw unavailable();
   return actual.raw;
  });
 }
 return Object.freeze({slot:pin.slot,domain:pin.domain,voterId:pin.voterId,membershipDigest:pin.membershipDigest,identityDigest,
  read,prepare:b=>mutate('prepare',b),accept:(b,v)=>mutate('accept',b,v),
  productionEligible:false,authorityGranted:false,applicationAck:false});
}
module.exports={createD1IndependentAcceptor};
