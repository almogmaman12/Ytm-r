'use strict';
// Trusted server-only helper. Configuration may refer only to a dedicated
// Workers.dev HTTPS endpoint. It cannot transmit application SQL or data.
const {createHash,createHmac,randomBytes}=require('node:crypto');
const PATH='/v1/capability';
function signedRequest({url,audience,key,op='verify-batch',now=Date.now(),nonce=randomBytes(32).toString('hex')}){
  const endpoint=new URL(url);
  if(endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.workers.dev')||endpoint.username||
     endpoint.password||endpoint.port||endpoint.pathname!==PATH||endpoint.search||endpoint.hash||
     !/^[a-z0-9-]{8,64}$/.test(audience||'')||!/^[a-f0-9]{64}$/.test(key||'')||
     !['health','verify-batch'].includes(op)||!/^[a-f0-9]{64}$/.test(nonce))throw Error('Invalid capability configuration');
  const body=JSON.stringify({version:1,op}),stamp=String(Math.floor(now/1000));
  const hash=createHash('sha256').update(body).digest('hex');
  const canon=['ytmr-d1-capability-v1',audience,'POST',PATH,stamp,nonce,hash].join('\n');
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update(canon).digest('hex');
  return {url:endpoint.href,nonce,init:{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'Content-Type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body}};
}
async function readBounded(response){
  if(!response.body)throw Error();
  const reader=response.body.getReader();
  const parts=[];let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>4096){await reader.cancel();throw Error();}
      parts.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
async function check(options,fetchImpl=globalThis.fetch){
  const {url,nonce,init}=signedRequest(options);
  try{
    const response=await fetchImpl(url,init);
    if(!response.ok||response.redirected)throw Error();
    const data=await readBounded(response);
    const op=options.op||'verify-batch';
    if(data.version!==1||data.op!==op||data.nonce!==nonce||data.isolated!==true||
      data.primarySession!==true||data.productionEligible!==false||
      op==='verify-batch'&&(data.atomicCommit!==true||data.atomicRollback!==true||data.cleanup!==true))throw Error();
    return {verified:true,op,isolated:true,primarySession:true,productionEligible:false,
      ...(op==='verify-batch'?{atomicCommit:true,atomicRollback:true,cleanup:true}:{})};
  }catch{
    return {verified:false,productionEligible:false};
  }
}
module.exports={signedRequest,check};
