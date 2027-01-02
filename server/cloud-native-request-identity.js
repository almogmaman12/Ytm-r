'use strict';
// Stable relay ingress identity. An authenticated client/job MUST supply the
// same durable request UUID on retry; an ephemeral socket ID is not a proof.
// The host must select and independently verify durable, insert-only storage.
// This proves immutable request identity, not execution, admission or ACK.
const crypto=require('node:crypto');
const {codec}=require('./cloud-archive-codec');
const {mutations}=require('./cloud-native-named-journal');
const fail=()=>Error('Durable request identity unconfirmed');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)&&x!=='0'.repeat(64);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const limit=32*1024;
function argsText(args){
 if(!Array.isArray(args))throw fail();
 function check(x,depth){
  if(depth>32)throw fail();
  if(x===null||typeof x==='string'||typeof x==='boolean')return;
  if(typeof x==='number'&&Number.isFinite(x)&&!Object.is(x,-0)&&(!Number.isInteger(x)||Number.isSafeInteger(x)))return;
  if(!x||typeof x!=='object'||Object.getOwnPropertySymbols(x).length)throw fail();
  const descriptors=Object.getOwnPropertyDescriptors(x);
  if(Array.isArray(x)){
   if(x.length>limit||Object.keys(descriptors).length!==x.length+1)throw fail();
   for(let i=0;i<x.length;i++){const d=descriptors[i];if(!d?.enumerable||!Object.hasOwn(d,'value'))throw fail();check(d.value,depth+1);}
  }else{
   if(![Object.prototype,null].includes(Object.getPrototypeOf(x))||Object.keys(descriptors).length>1024)throw fail();
   for(const d of Object.values(descriptors)){if(!d.enumerable||!Object.hasOwn(d,'value'))throw fail();check(d.value,depth+1);}
  }
 }
 check(args,0);
 const raw=JSON.stringify(args);
 if(Buffer.byteLength(raw)>limit)throw fail();
 return raw;
}
const argsDigest=args=>sha(argsText(args));
const plans=new WeakMap(),identities=new WeakSet(),preparedContexts=new WeakMap();
function createDurableRequestIdentity({key,namespace,store,authorize,budget,authorizeLookup=null}){
 if(!Buffer.isBuffer(key)||key.length!==32||key.every(x=>x===0)||!hex(namespace)||
    ![store?.putIfAbsent,store?.read,store?.verifyRetained,authorize,budget].every(x=>typeof x==='function'))throw fail();
 if(authorizeLookup!==null&&(typeof authorizeLookup!=='function'||![store.inspect,store.verifyAbsent].every(x=>typeof x==='function')))throw fail();
 const absences=new WeakMap();
 const material=Buffer.from(crypto.hkdfSync('sha256',key,namespace,'ytmr-request-identity-v1',32));
 const cipher=codec(Buffer.from(crypto.hkdfSync('sha256',material,namespace,'encrypted-request',32)));
 const mac=x=>crypto.createHmac('sha256',material).update(JSON.stringify(x)).digest('hex');
 function effectId(scope,requestId,i){
  const buf=Buffer.from(mac(['effect-uuid',scope,requestId,i]).slice(0,32),'hex');
  buf[6]=(buf[6]&15)|64;buf[8]=(buf[8]&63)|128;
  const h=buf.toString('hex');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
 }
 function normalize({scope,requestId,effects}){
  if(!hex(scope)||!uuid(requestId)||!Array.isArray(effects)||effects.length===0||effects.length>128)throw fail();
  // Validate before cloning so accessors/unsupported values cannot disappear.
  const normalized=Array.from(effects,(effect,i)=>{
   if(!effect||![Object.prototype,null].includes(Object.getPrototypeOf(effect))||Object.getOwnPropertySymbols(effect).length)throw fail();
   const d=Object.getOwnPropertyDescriptors(effect);
   if(Object.keys(d).length!==2||!d.name?.enumerable||!d.args?.enumerable||!Object.hasOwn(d.name,'value')||!Object.hasOwn(d.args,'value')||!mutations.includes(d.name.value))throw fail();
   return {name:d.name.value,id:effectId(scope,requestId,i),args:JSON.parse(argsText(d.args.value))};
  });
  const plan=Object.freeze({scope,requestId,effects:Object.freeze(normalized.map(({name,id,args})=>Object.freeze({name,id,argsDigest:argsDigest(args)})))});
  const body=JSON.stringify({version:1,scope,requestId,effects:normalized});
  if(Buffer.byteLength(body)>limit)throw fail();
  return {plan,body,normalized};
 }
 const location=(scope,requestId)=>{const id=mac(['request',scope,requestId]);return {id,aad:JSON.stringify(['ytmr-request-record-v1',namespace,id])};};
 function lookupCheck(scope,requestId){
  if(!hex(scope)||!uuid(requestId)||authorizeLookup===null)throw fail();
  const subject=Object.freeze({scope,requestId});
  return async()=>{if(budget()!==true||await authorizeLookup(subject)!==true||budget()!==true)throw fail();};
 }
 async function prepare({scope,requestId,effects}){
  const {plan,body}=normalize({scope,requestId,effects});
  const {id,aad}=location(scope,requestId);
  const check=async()=>{if(budget()!==true||await authorize(plan)!==true||budget()!==true)throw fail();};
  await check();
  // Insert-if-absent must never overwrite an existing record. Races/retries
  // can pick different IVs; only exact authenticated retained content wins.
  await store.putIfAbsent(id,cipher.seal(body,aad));
  await check();
  const saved=await store.read(id);
  try{
   if(typeof saved!=='string'||saved.length>45000||Buffer.from(saved,'base64').toString('base64')!==saved||cipher.open(saved,aad).toString('utf8')!==body)throw fail();
  }catch{throw fail();}
  if(await store.verifyRetained({id,digest:sha(saved)})!==true)throw fail();
  await check();
  plans.set(plan,api);return plan;
 }
 // Authenticated lookup is an explicitly provisioned optional host capability.
 // Never interpret a read exception, null, missing proof, or transport outage
 // as proof of absence. Returning args is private to this trusted host.
 async function readPrepared({scope,requestId,validateRetained}){
  // The fixed route must compare immutable recovered effect arguments to the
  // original client intent / independently authorized base proof before use.
  if(typeof validateRetained!=='function')throw fail();
  const check=lookupCheck(scope,requestId),{id,aad}=location(scope,requestId);
  await check();const observed=await store.inspect(id);await check();
  if(observed?.state==='absent'){
   if(Object.keys(observed).length!==2||!Object.hasOwn(observed,'state')||!Object.hasOwn(observed,'proof')||observed.proof===null||observed.proof===undefined)throw fail();
   const proof=structuredClone(observed.proof),raw=JSON.stringify(proof);
   if(typeof raw!=='string'||Buffer.byteLength(raw)>16384||await store.verifyAbsent({id,proof:structuredClone(proof)})!==true)throw fail();
   await check();
   const absence=Object.freeze({status:'absent',scope,requestId});
   absences.set(absence,proof);return absence;
  }
  if(observed?.state!=='present'||Object.keys(observed).length!==2||!Object.hasOwn(observed,'state')||!Object.hasOwn(observed,'value')||typeof observed.value!=='string')throw fail();
  const saved=observed.value;let body,parsed,plan,normalized;
  try{
   if(saved.length>45000||Buffer.from(saved,'base64').toString('base64')!==saved)throw fail();
   body=new TextDecoder('utf-8',{fatal:true}).decode(cipher.open(saved,aad));parsed=JSON.parse(body);
   if(parsed?.version!==1||parsed.scope!==scope||parsed.requestId!==requestId||!Array.isArray(parsed.effects))throw fail();
   const candidate=normalize({scope,requestId,effects:parsed.effects.map(({name,args})=>({name,args}))});
   if(candidate.body!==body)throw fail();({plan,normalized}=candidate);
  }catch{throw fail();}
  if(await store.verifyRetained({id,digest:sha(saved)})!==true)throw fail();
  await check();if(await authorize(plan)!==true)throw fail();
  // Give the fixed route only an immutable clone (not storage/cipher handles).
  const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
  const retained=freeze(normalized);
  if(await validateRetained({scope,requestId,effects:retained})!==true)throw fail();
  await check();if(await authorize(plan)!==true)throw fail();
  plans.set(plan,api);return Object.freeze({status:'present',plan,effects:retained});
 }
 async function prepareAbsent(absence,effects){
  // A read-only absence observation never permits overwrite or bypass. Recheck
  // the exact externally retained absence proof, then use the existing
  // insert-if-absent + authenticated byte readback. A concurrent different
  // plan wins and this caller fails; it cannot execute or replace that plan.
  if(!absences.has(absence))throw fail();
  const proof=absences.get(absence);absences.delete(absence);
  const {scope,requestId}=absence,check=lookupCheck(scope,requestId),{id}=location(scope,requestId);
  await check();if(await store.verifyAbsent({id,proof})!==true)throw fail();await check();
  const plan=await prepare({scope,requestId,effects});await check();return plan;
 }
 const api=Object.freeze({prepare,...(authorizeLookup===null?{}:{readPrepared,prepareAbsent})});identities.add(api);return api;
}
// A fixed named typed ingress must carry the exact branded original plan
// and derived effect UUID, not a bare caller-supplied operationIds array.
function createPreparedEffectContext(plan,index,name,args,identity){
 if(!identities.has(identity)||plans.get(plan)!==identity||!Number.isSafeInteger(index)||index<0)throw fail();
 const effect=plan.effects[index];
 if(!effect||effect.name!==name||effect.argsDigest!==argsDigest(args))throw fail();
 const context=Object.freeze({scope:plan.scope,operationIds:Object.freeze([effect.id])});
 preparedContexts.set(context,Object.freeze({scope:plan.scope,requestId:plan.requestId,name,argsDigest:effect.argsDigest,id:effect.id,identity}));
 return context;
}
function isPreparedEffectContext(context,{scope,requestId,name,args,identity}={}){
 try{const x=preparedContexts.get(context);return !!x&&x.identity===identity&&x.scope===scope&&x.requestId===requestId&&x.name===name&&x.argsDigest===argsDigest(args)&&
  context.scope===scope&&context.operationIds.length===1&&context.operationIds[0]===x.id;}catch{return false;}
}
module.exports={createDurableRequestIdentity,argsDigest,createPreparedEffectContext,isPreparedEffectContext,isDurableRequestIdentity:identity=>identities.has(identity),isDurableRequestPlan:(plan,identity)=>identities.has(identity)&&plans.get(plan)===identity};
