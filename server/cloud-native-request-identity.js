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
const plans=new WeakMap(),identities=new WeakSet();
function createDurableRequestIdentity({key,namespace,store,authorize,budget}){
 if(!Buffer.isBuffer(key)||key.length!==32||key.every(x=>x===0)||!hex(namespace)||
    ![store?.putIfAbsent,store?.read,store?.verifyRetained,authorize,budget].every(x=>typeof x==='function'))throw fail();
 const material=Buffer.from(crypto.hkdfSync('sha256',key,namespace,'ytmr-request-identity-v1',32));
 const cipher=codec(Buffer.from(crypto.hkdfSync('sha256',material,namespace,'encrypted-request',32)));
 const mac=x=>crypto.createHmac('sha256',material).update(JSON.stringify(x)).digest('hex');
 function effectId(scope,requestId,i){
  const buf=Buffer.from(mac(['effect-uuid',scope,requestId,i]).slice(0,32),'hex');
  buf[6]=(buf[6]&15)|64;buf[8]=(buf[8]&63)|128;
  const h=buf.toString('hex');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
 }
 async function prepare({scope,requestId,effects}){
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
  const id=mac(['request',scope,requestId]),aad=JSON.stringify(['ytmr-request-record-v1',namespace,id]);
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
 const api=Object.freeze({prepare});identities.add(api);return api;
}
module.exports={createDurableRequestIdentity,argsDigest,isDurableRequestIdentity:identity=>identities.has(identity),isDurableRequestPlan:(plan,identity)=>identities.has(identity)&&plans.get(plan)===identity};
