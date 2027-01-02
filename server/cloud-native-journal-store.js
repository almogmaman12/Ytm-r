'use strict';
// Isolated, insert-only encrypted storage. No election or promotion logic.
// Never read a chunk as authority evidence. Latest pins remain independent.
const {createHash}=require('node:crypto');
const atomic=require('./cloud-atomic');
const stores=new WeakMap();
const table='ytmr_native_journal_objects';
const journalStoreDDL='CREATE TABLE '+table+' (id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=64),body TEXT NOT NULL CHECK(length(body)<=262144))';
const hash=v=>createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const fail=()=>Error('Journal object storage unconfirmed');
const size=192*1024,max=90*1024*1024;
function valid(value,limit){
 if(typeof value!=='string'||value.length<40||value.length>limit||Buffer.from(value,'base64').toString('base64')!==value)throw fail();
}
function imageId(p){
 if(![p.namespace,p.generation,p.authorityDigest,p.headDigest,p.digest].every(hex))throw fail();
 return hash(JSON.stringify(['image-v1',p.namespace,p.generation,p.authorityDigest,p.epoch,p.index,p.revision,p.headDigest,p.digest]));
}
function createJournalStore({provider,resourceDigest,transaction,binding,env,fetchImpl,reserve,verifyRetained}){
 // A trusted lazy host may bind this exact transport to an independently
 // authenticated provider-resource digest. Older explicitly isolated callers
 // remain usable without a pin, but cannot pass the admitted host boundary.
 // The immutable local brand is NOT provider metadata authentication.
 if(resourceDigest!==undefined&&!hex(resourceDigest))throw fail();
 const identity=resourceDigest===undefined?null:Object.freeze({provider,resourceDigest});
 const pg=['Neon','Supabase'].includes(provider);
 if(![reserve,verifyRetained].every(f=>typeof f==='function')||pg&&typeof transaction!=='function')throw fail();
 const run=pg?atomic.postgres(transaction):provider==='Cloudflare D1'?atomic.d1(binding):
   provider==='Turso'?atomic.tursoHTTP(env,fetchImpl,{maxResponseBytes:512*1024}):null;
 if(!run)throw fail();
 const p=pg?'$':'?';
 const reserveBound=cost=>reserve({...cost,provider,...(identity?{resourceDigest:identity.resourceDigest}:{})});
 async function access(id,value,allowEmpty=false){
  const writing=value!==undefined;
  if(!hex(id)||writing&&(typeof value!=='string'||!value.length||value.length>262144))throw fail();
  const ops=[{sql:'SELECT body FROM '+table+' WHERE id='+p+'1',params:[id]}];
  if(writing)ops.unshift({sql:'INSERT INTO '+table+' (id,body) VALUES ('+p+'1,'+p+'2) ON CONFLICT(id) DO NOTHING',params:[id,value]});
  if(await reserveBound({requests:1,statements:ops.length,writeRows:writing?1:0,maxReadBytes:262144,writeBytes:writing?value.length:0})!==true)throw fail();
  let out;
  try{out=await run(ops);}catch{throw fail();}
  if(!atomic.batchResults(out,ops.length))throw fail();
  if(!writing&&allowEmpty&&out.at(-1).length===0)return null;
  if(out.at(-1).length!==1)throw fail();
  const body=out.at(-1)[0].body;
  if(typeof body!=='string'||!body.length||body.length>262144)throw fail();
  return body;
 }
 const payloadStore=Object.freeze({
  reserve:reserveBound,
  verifyRetained,
  async putIfAbsent(id,value){
   valid(value,65576);
   valid(await access(id,value),65576);
  },
  async read(id){
   const body=await access(id);valid(body,65576);return body;
  }
 });
 // Write ciphertext parts under content addresses before publishing the
 // immutable manifest. Concurrent retries can have different random IVs.
 // Only a complete, separately read and authenticated image is usable.
 async function putIfAbsent(to,entry){
  const id=imageId(to),text=entry.ciphertext;
  if(imageId(entry.to)!==id)throw fail();
  valid(text,max);
  const parts=[];
  for(let i=0;i<text.length;i+=size){
   const part=text.slice(i,i+size),key=hash('part-v1:'+part);
   if(await access(key,part)!==part)throw fail();
   parts.push(key);
  }
  await access(id,JSON.stringify({length:text.length,parts}));
 }
 async function read(to){
  const target=Object.freeze({...to});
  const raw=await access(imageId(target));
  let m;
  try{m=JSON.parse(raw);}catch{throw fail();}
  if(!Number.isSafeInteger(m?.length)||m.length<40||m.length>max||
     !Array.isArray(m.parts)||m.parts.length!==Math.ceil(m.length/size)||!m.parts.every(hex)||
     raw!==JSON.stringify({length:m.length,parts:m.parts}))throw fail();
  const chunks=[];
  for(const key of m.parts){
   const chunk=await access(key);
   if(chunk.length!==Math.min(size,m.length-size*chunks.length)||hash('part-v1:'+chunk)!==key)throw fail();
   chunks.push(chunk);
  }
  const ciphertext=chunks.join('');valid(ciphertext,max);
  return Object.freeze({to:target,ciphertext});
 }
 const api=Object.freeze({payloadStore,putIfAbsent,read,provider});
 stores.set(api,Object.freeze({
  identity,
  inspect:id=>access(id,undefined,true),
  insert:(id,value)=>{valid(value,65576);return access(id,value);}
 }));
 return api;
}
module.exports={journalVoter:store=>stores.get(store),journalStoreIdentity:store=>stores.get(store)?.identity??null,
 createJournalStore,journalStoreDDL};
