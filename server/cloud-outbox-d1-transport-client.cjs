'use strict';
// Test-only trusted relay-side client. No automatic calls or retries.
// The server's existing owner/fenced receipt core remains the authorization
// boundary. This channel must never be accessible as a phone API.
const {createHash,createHmac,randomBytes}=require('node:crypto');
const PATH='/v1/outbox-fixture',DOMAIN='ytmr-d1-outbox-transport-v1';
const HEX=/^[0-9a-f]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const audiencePattern=/^[a-z0-9-]{8,64}$/;
const MAX_RESPONSE=16384;
const COST=Object.freeze({workerRequests:1,d1RowsRead:8192,d1RowsWritten:256});
const fail=()=>Error('D1 fixture transport unavailable or outcome unverified');
function sign({url,audience,generation,key,now=Date.now(),nonce=randomBytes(32).toString('hex'),body}){
  const endpoint=new URL(url);
  if(endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.workers.dev')||endpoint.username||endpoint.password||
    endpoint.port||endpoint.pathname!==PATH||endpoint.search||endpoint.hash||!audiencePattern.test(audience||'')||
    !HEX.test(generation||'')||!HEX.test(key||'')||!HEX.test(nonce)||!Number.isSafeInteger(now)||!/^\d{13}$/.test(String(now)))throw fail();
  const payload=JSON.stringify(body);
  if(Buffer.byteLength(payload)>8192)throw fail();
  const digest=createHash('sha256').update(payload).digest('hex');
  const canonical=[DOMAIN,audience,generation,'POST',PATH,String(now),nonce,digest].join('\n');
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update(canonical).digest('hex');
  return {url:endpoint.href,nonce,init:{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json','x-ytmr-timestamp':String(now),'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body:payload}};
}
async function bounded(response){
  const reader=response.body?.getReader?.();if(!reader)throw fail();
  const chunks=[];let total=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_RESPONSE){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function fixtureClient({url,audience,generation,key,budget,now=Date.now,fetchImpl=globalThis.fetch}={}){
  if(typeof budget?.reserve!=='function')throw fail();
  async function send(op,params={}){
    // Conservative quota reservation before every request. A fixture never
    // consumes witness/application reserve, retries an uncertain response,
    // or reports provider guarantees based on HTTP success.
    if(await budget.reserve({...COST})!==true)throw fail();
    const signed=sign({url,audience,generation,key,now:now(),body:{version:1,op,...params}});
    try{
      const response=await fetchImpl(signed.url,signed.init);
      if(!response.ok||response.redirected)throw fail();
      const data=await bounded(response);
      if(!data||Object.keys(data).length!==5||data.version!==1||data.op!==op||data.nonce!==signed.nonce||
        data.durable!==false||!Object.hasOwn(data,'result'))throw fail();
      return data.result;
    }catch{throw fail();}
  }
  async function changed(op,params){const r=await send(op,params);if(typeof r!=='boolean')throw fail();return r;}
  return {durable:false,
    async status(){const r=await send('status');if(!r||Object.keys(r).length!==5||!['total','queued','uncertain','unresolved','applied'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0&&r[k]<=256)||
      r.total!==r.queued+r.uncertain+r.unresolved+r.applied||r.applied>128||r.queued+r.uncertain+r.unresolved>128)throw fail();return {total:r.total,queued:r.queued,uncertain:r.uncertain,unresolved:r.unresolved,applied:r.applied};},
    async get(id){const r=await send('get',{id});if(r===null)return undefined;
      if(!r||Object.keys(r).length!==4||r.id!==id||!UUID.test(r.id)||typeof r.ciphertext!=='string'||r.ciphertext.length>4096||
        !Number.isSafeInteger(r.expiresAt)||r.expiresAt<0||!['queued','dispatching','uncertain','applied','conflict','revoked','expired'].includes(r.status))throw fail();
      return {id:r.id,ciphertext:r.ciphertext,expiresAt:r.expiresAt,status:r.status};},
    async putIfAbsent(row,_at,capacity){const r=await send('putIfAbsent',{row:{id:row.id,expiresAt:row.expiresAt,ciphertext:row.ciphertext},capacity});
      if(!['inserted','existing','full'].includes(r))throw fail();return r;},
    claim:(id,at,ciphertext)=>changed('claim',{id,at,ciphertext}),
    revoke:(id,ciphertext)=>changed('revoke',{id,ciphertext}),
    settle:(id,status,ciphertext)=>changed('settle',{id,status,ciphertext}),
    acknowledge:(id,status,ciphertext)=>changed('acknowledge',{id,status,ciphertext})
  };
}
module.exports={fixtureClient,sign,COST};
