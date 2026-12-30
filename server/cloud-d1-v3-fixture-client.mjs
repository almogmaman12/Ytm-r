// Isolated relay-side D1 fixture transport client; no auto retries,
// generic batch interface, provider credentials or production imports.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
import {d1V3FixturePath,d1V3JournalFixturePath,d1V3RequestCanonical,d1V3ResponseCanonical,maxFixtureJournalReads} from './cloud-d1-v3-fixture-worker.mjs';
const HEX=/^[a-f0-9]{64}$/,AUD=/^[a-z0-9-]{8,64}$/;
const fail=()=>Error('D1 v3 fixture outcome unconfirmed');
const MAX_RESPONSE=262144,MAX_BODY=32768;
const reserveCost=Object.freeze({workerRequests:1,nativeBatches:32});
const hash=x=>createHash('sha256').update(x).digest('hex');
function bounded(response){
  return (async()=>{const reader=response.body?.getReader?.();if(!reader)throw fail();
    let size=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}}
    finally{reader.releaseLock();}return Buffer.concat(chunks).toString('utf8');})();
}
export function createD1V3FixtureClient({url,audience,namespace,generation,key,budget,journalRequired=false,fetchImpl=globalThis.fetch,now=Date.now}={}){
  const endpoint=new URL(url);
  if(endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.workers.dev')||endpoint.username||endpoint.password||endpoint.port||
    endpoint.pathname!==(journalRequired?d1V3JournalFixturePath:d1V3FixturePath)||endpoint.search||endpoint.hash||!AUD.test(audience||'')||
    ![namespace,generation,key].every(x=>typeof x==='string'&&HEX.test(x))||new Set([namespace,generation,key]).size!==3||typeof budget?.reserve!=='function'||typeof journalRequired!=='boolean'||typeof fetchImpl!=='function')throw fail();
  const mac=text=>createHmac('sha256',Buffer.from(key,'hex')).update(text).digest('hex');
  async function send(op,fields={}){
    // The caller's trusted quota accountant must reserve the full bounded
    // job, including actual provider row/storage costs and witness reserve.
    // These two counts alone do not prove quota headroom.
    if(await budget.reserve({...reserveCost,...(journalRequired?{journalReads:maxFixtureJournalReads}:{})})!==true)throw fail();
    const body=JSON.stringify({version:1,op,...fields}),stamp=String(now()),nonce=randomBytes(32).toString('hex');
    if(Buffer.byteLength(body)>MAX_BODY||!/^\d{13}$/.test(stamp))throw fail();
    const signature=mac(d1V3RequestCanonical(audience,namespace,generation,stamp,nonce,hash(body),endpoint.pathname));
    try{
      const response=await fetchImpl(endpoint.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
        headers:{'Content-Type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body});
      if(!response.ok||response.redirected)throw fail();
      const raw=await bounded(response),sig=response.headers.get('x-ytmr-response-signature');
      if(!HEX.test(sig||'')||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(mac(d1V3ResponseCanonical(audience,namespace,generation,nonce,hash(raw),endpoint.pathname)),'hex')))throw fail();
      const r=JSON.parse(raw);
      if(JSON.stringify(r)!==raw||Object.keys(r).length!==5||r.version!==1||r.op!==op||r.nonce!==nonce||r.productionEligible!==false||!Object.hasOwn(r,'result'))throw fail();
      return r.result;
    }catch{throw fail();}
  }
  const bool=async(op,fields)=>{const result=await send(op,fields);if(typeof result!=='boolean')throw fail();return result;};
  return Object.freeze({transport:isolatedTransportContract,productionEligible:false,
    inspect:()=>send('inspect'),verifySeal:(epoch,checkpoint)=>bool('verifySeal',{epoch,checkpoint}),
    activate:claim=>bool('activate',{claim}),freeze:claim=>bool('freeze',{claim}),verifyActiveSchema:claim=>bool('verifyActiveSchema',{claim}),
    invoke:(claim,name,args)=>send('invoke',{claim,name,args})});
}

