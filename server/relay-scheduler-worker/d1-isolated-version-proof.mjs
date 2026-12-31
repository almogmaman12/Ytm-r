// Isolated, manually authorized diagnostic only. The caller must independently
// establish the disposable Worker identity and scoped Content Read-Only token.
// No app database IDs, SQL, code retrieval, deployment, or production eligibility.
const hexId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const workerName=x=>typeof x==='string'&&/^ytmr-d1-readback-[a-z0-9][a-z0-9-]{0,39}$/.test(x);
const result=status=>Object.freeze({status,productionEligible:false,verifiedVersionRead:status==='ok',verifiedD1:false,verifiedDeployment:false});
const maxBytes=256*1024;
async function readBounded(res){
 const reader=res.body?.getReader();
 if(!reader)throw Error('body');
 let bytes=0;const chunks=[];
 try{for(;;){
  const {done,value}=await reader.read();if(done)break;
  bytes+=value.byteLength;if(bytes>maxBytes){await reader.cancel();throw Error('body');}
  chunks.push(Buffer.from(value));
 }}finally{reader.releaseLock();}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
// This accepts a preverified authorization object, not a substitute for
// authenticating approval. The eventual manual workflow must pin its identity,
// one-use dispatch, token scope and reviewed SHA independently. No default fetch.
export async function verifyIsolatedWorkerVersion({authorization,token,fetchImpl,now=Date.now,timeoutMs=10000}={}){
 let timer,controller;
 try{
  const a=Object.freeze(structuredClone(authorization)),t=now();
  if(a?.authorized!==true||a.isolatedOnly!==true||a.freeOnly!==true||
     a.blankWorkerVerified!==true||a.workerScopedTokenVerified!==true||
     a.scope!=='Individual Workers Content Read-Only'||
     !hexId(a.account)||!hexId(a.workerId)||!workerName(a.workerName)||!uuid(a.versionId)||
     !Number.isSafeInteger(a.issuedAt)||!Number.isSafeInteger(a.expiresAt)||
     !Number.isSafeInteger(t)||t<a.issuedAt||t>=a.expiresAt||
     a.expiresAt-a.issuedAt>30*60000||
     typeof token!=='string'||token.length<20||token.length>512||/[^\x21-\x7e]/.test(token)||
     typeof fetchImpl!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)return result('authorization_invalid');
  // Re-check before the sole request; do not retry even on ambiguous failure.
  const start=now();if(!Number.isSafeInteger(start)||start<t||start>=a.expiresAt)return result('authorization_expired');
  const url='https://api.cloudflare.com/client/v4/accounts/'+a.account+'/workers/workers/'+a.workerId+'/versions/'+a.versionId;
  controller=new AbortController();
  const request=async()=>{
  let res;
  try{res=await fetchImpl(url,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:controller.signal});}
  catch{return result('transport_unconfirmed');}
  if(res?.redirected)return result('redirect_rejected');
  if(!res?.ok)return result([401,403,404,429].includes(res?.status)?'http_'+res.status:'http_unconfirmed');
  let body;
  try{body=await readBounded(res);}catch{return result('body_unconfirmed');}
  const end=now();if(!Number.isSafeInteger(end)||end<start||end>=a.expiresAt)return result('authorization_expired');
  if(body?.success!==true||body.result?.id!==a.versionId||
     !Array.isArray(body.result?.bindings)||body.result.bindings.length!==0)return result('version_unconfirmed');
  if(controller.signal.aborted)return result('transport_unconfirmed');
  return result('ok');
  };
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(result('transport_unconfirmed'));},Math.min(timeoutMs,a.expiresAt-start));});
  return await Promise.race([request(),deadline]);
 }catch{return result('authorization_invalid');}
 finally{clearTimeout(timer);controller?.abort();}
}
