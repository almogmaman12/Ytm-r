// Isolated HTTP response gate. Never hand a real Node response to a portable
// service, and never commit its status, headers or body until withServices has
// completed its final fresh authority proof. No routes, transport, credentials
// or authentication rules are created here.
import {validateHeaderName,validateHeaderValue} from 'node:http';

const MAX=1024*1024,MAX_FIELDS=64,MAX_HEADER_WRITES=256;
const forbidden=new Set(['connection','keep-alive','proxy-connection','transfer-encoding','upgrade','trailer','te']);
const failureHeaders=Object.freeze({'Content-Type':'text/plain; charset=utf-8','Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
const failureBody='Service temporarily unavailable.';
const within=(v,max)=>Number.isSafeInteger(v)&&v>0&&v<=max;
const closed=(req,res)=>req.aborted===true||res.destroyed===true||res.writableEnded===true;
const noBody=(method,status)=>method==='HEAD'||status===204||status===205||status===304;
function responseBuffer({method,maxBodyBytes,maxHeaderBytes,maxChunks}){
  let headers=new Map(),chunks=[],headerBytes=0,headerFields=0,headerWrites=0,bodyBytes=0,writes=0;
  let status=200,message,head=false,ended=false,sealed=false,locked=false,failed=false;
  function clear(){headers.clear();chunks=[];message=undefined;status=200;headerBytes=headerFields=bodyBytes=0;}
  function reject(){failed=true;locked=true;clear();throw Error('Portable response capture invalid');}
  function mutable(){if(locked||ended)reject();}
  function code(v){if(!Number.isInteger(v)||v<200||v>599)reject();return v;}
  function reason(v){if(v===undefined)return undefined;if(typeof v!=='string'||v.length>128||/[^\x20-\x7e]/.test(v))reject();return v;}
  function headerName(name){if(typeof name!=='string'||name.length>256)reject();try{validateHeaderName(name);}catch{reject();}const key=name.toLowerCase();if(forbidden.has(key))reject();return key;}
  function add(name,v){
    mutable();if(head||++headerWrites>MAX_HEADER_WRITES)reject();
    const key=headerName(name),many=Array.isArray(v),values=many?v:[v];
    if(!values.length||values.length>MAX_FIELDS||key==='content-length'&&many)reject();
    const copy=[];let bytes=0;
    for(const val of values){
      if(typeof val!=='string'&&!(typeof val==='number'&&Number.isFinite(val)))reject();
      const s=String(val);bytes+=Buffer.byteLength(name)+Buffer.byteLength(s)+4;
      if(bytes>maxHeaderBytes)reject();
      try{validateHeaderValue(name,s);}catch{reject();}copy.push(s);
    }
    const old=headers.get(key),newBytes=headerBytes-(old?.bytes||0)+bytes,newFields=headerFields-(old?.fields||0)+copy.length;
    if(newBytes>maxHeaderBytes||newFields>MAX_FIELDS)reject();
    headers.set(key,{name,value:many?copy:copy[0],bytes,fields:copy.length});headerBytes=newBytes;headerFields=newFields;
  }
  function remove(name){mutable();if(head||++headerWrites>MAX_HEADER_WRITES)reject();const key=headerName(name),h=headers.get(key);if(h){headers.delete(key);headerBytes-=h.bytes;headerFields-=h.fields;}}
  function get(name){if(typeof name!=='string')reject();const v=headers.get(name.toLowerCase())?.value;return Array.isArray(v)?[...v]:v;}
  function writeHead(next,reasonOrHeaders,maybeHeaders){
    mutable();if(head)reject();status=code(next);
    let supplied=reasonOrHeaders;
    if(typeof reasonOrHeaders==='string'){message=reason(reasonOrHeaders);supplied=maybeHeaders;}
    else if(maybeHeaders!==undefined)reject();
    if(supplied!==undefined){
      if(!supplied||typeof supplied!=='object'||Array.isArray(supplied)||![Object.prototype,null].includes(Object.getPrototypeOf(supplied)))reject();
      let count=0;for(const k in supplied){if(!Object.hasOwn(supplied,k))continue;if(++count>MAX_FIELDS)reject();add(k,supplied[k]);}
    }
    head=true;return facade;
  }
  function append(data,encoding){
    mutable();if(++writes>maxChunks||encoding!==undefined&&!['utf8','utf-8'].includes(encoding))reject();head=true;
    // Count before allocating a copy. Buffers are copied immediately so a
    // later mutation by the caller cannot alter the authorized response.
    let size;
    if(typeof data==='string')size=Buffer.byteLength(data,'utf8');
    else if(data instanceof Uint8Array)size=data.byteLength;
    else reject();
    if(bodyBytes+size>maxBodyBytes)reject();bodyBytes+=size;
    if(size&&!noBody(method,status))chunks.push(Buffer.from(data));
  }
  const facade=Object.freeze({
    get statusCode(){return status;},set statusCode(v){mutable();if(head)reject();status=code(v);},
    get statusMessage(){return message;},set statusMessage(v){mutable();if(head)reject();message=reason(v);},
    get headersSent(){return head;},get writableEnded(){return ended;},
    setHeader:add,getHeader:get,hasHeader:name=>get(name)!==undefined,removeHeader:remove,
    writeHead,write(data,encoding){append(data,encoding);return true;},
    end(data,encoding){mutable();if(data!==undefined)append(data,encoding);else if(encoding!==undefined)reject();head=true;ended=true;return facade;}
  });
  function seal(){
    if(locked||failed||!ended||!head||sealed)reject();
    const length=headers.get('content-length')?.value;
    if(length!==undefined&&(!/^(0|[1-9]\d{0,15})$/.test(length)||!Number.isSafeInteger(Number(length))||
      (!noBody(method,status)&&Number(length)!==bodyBytes)))reject();
    if((status===204||status===205)&&length!==undefined&&length!=='0')reject();
    sealed=true;
  }
  return Object.freeze({facade,seal,discard(){locked=true;clear();},finish(){
    if(!sealed||locked||failed)reject();
    const result={status,message,headers:Object.fromEntries([...headers.values()].map(h=>[h.name,h.value])),
      body:noBody(method,status)||!chunks.length?undefined:chunks.length===1?chunks[0]:Buffer.concat(chunks,bodyBytes)};
    locked=true;clear();return result;
  }});
}

// The helper accepts only the fixture runtime contract and a trusted internal
// callback. The callback receives the original request, a limited response
// facade, and an AbortSignal, never the real response. Existing request auth
// and the application handler are unchanged. Not a streaming response API.
export async function servePortableHttp({runtime,req,res,handle,signal,maxBodyBytes=256*1024,maxHeaderBytes=8192,maxChunks=256,timeoutMs=30000}={}){
  if(runtime?.productionEligible!==false||typeof runtime.withServices!=='function'||!req||!res||typeof handle!=='function'||
    ![req.once,req.removeListener,res.once,res.removeListener,res.writeHead,res.end,res.getHeaderNames,res.removeHeader].every(f=>typeof f==='function')||
    !within(maxBodyBytes,MAX)||!within(maxHeaderBytes,32768)||!within(maxChunks,1024)||!within(timeoutMs,60000)||
    signal!==undefined&&(!(signal instanceof AbortSignal)))throw Error('Isolated HTTP response contract required');
  const result=status=>Object.freeze({status,productionEligible:false}),method=req.method;
  if(closed(req,res))return result('cancelled');
  if(res.headersSent===true)throw Error('Portable response must not be committed');
  function clearRealHeaders(){for(const name of res.getHeaderNames())res.removeHeader(name);}
  function fail(){
    if(closed(req,res)||res.headersSent===true)return result('cancelled');
    try{clearRealHeaders();res.writeHead(503,failureHeaders);res.end(method==='HEAD'?undefined:failureBody);return result('unavailable');}
    catch{try{res.destroy?.();}catch{}return result('cancelled');}
  }
  // A fresh response is required. Never accidentally forward headers staged
  // outside the proof gate, even on the generic unavailable response.
  if(res.getHeaderNames().length)return fail();
  const capture=responseBuffer({method,maxBodyBytes,maxHeaderBytes,maxChunks});
  const controller=new AbortController();let cancel,reason;
  const cancellation=new Promise(resolve=>{cancel=resolve;});
  const abort=why=>{if(reason)return;reason=why;capture.discard();controller.abort();cancel({cancelled:true});};
  const onAbort=()=>abort('client'),onSignal=()=>abort('external');
  req.once('aborted',onAbort);res.once('close',onAbort);signal?.addEventListener('abort',onSignal,{once:true});
  const deadline=setTimeout(()=>abort('deadline'),timeoutMs);
  try{
    // Abort may arrive before a queued runtime scope actually starts. Do not
    // invoke the handler in that case. Once an operation did start, cancellation
    // only suppresses its response: never release runtime authority or replay it.
    if(signal?.aborted)onSignal();else if(closed(req,res))onAbort();
    const task=Promise.resolve().then(()=>{
      if(controller.signal.aborted)throw Error('Portable request cancelled');
      return runtime.withServices(async services=>{
        if(controller.signal.aborted)throw Error('Portable request cancelled');
        await handle(services,req,capture.facade,controller.signal);
        // A caught overflow, an incomplete response or malformed framing
        // must fail the runtime scope too, before its final authority proof.
        capture.seal();
      });
    }).then(()=>({verified:true}),()=>({verified:false}));
    const settled=await Promise.race([cancellation,task]);
    if(reason||settled.cancelled){capture.discard();return reason==='client'||closed(req,res)?result('cancelled'):fail();}
    if(!settled.verified){capture.discard();return fail();}
    let buffered;try{buffered=capture.finish();}catch{return fail();}
    if(closed(req,res)||res.headersSent===true||reason)return result('cancelled');
    if(res.getHeaderNames().length)return fail(); // no pre-proof staged headers
    try{
      // Synchronous wire commit after observing successful scope settlement.
      // This is not an atomic authority-check-and-network-send transaction.
      if(buffered.message===undefined)res.writeHead(buffered.status,buffered.headers);
      else res.writeHead(buffered.status,buffered.message,buffered.headers);
      res.end(buffered.body);return result('sent');
    }catch{try{res.destroy?.();}catch{}return result('cancelled');}
  }finally{
    capture.discard();clearTimeout(deadline);req.removeListener('aborted',onAbort);res.removeListener('close',onAbort);signal?.removeEventListener('abort',onSignal);
  }
}
