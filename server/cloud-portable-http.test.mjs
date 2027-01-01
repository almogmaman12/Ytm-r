import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {createHash,createHmac} from 'node:crypto';
import http from 'node:http';
import {servePortableHttp} from './cloud-portable-http.mjs';
import ai from './ai-shares.js';
import backup from './companion-backup.js';
import relayRoutes from './relay-data-http.js';
const {classifyRelayDataRequest,mayRequestRelayDataStartup,dispatchRelayDataRequest}=relayRoutes;
const dispatch=(services,req,res)=>dispatchRelayDataRequest({route:classifyRelayDataRequest(req),services,req,res,calendarSecure:()=>true,notFound:()=>assert.fail('unexpected secure 404')});

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function fixture(services={},final){let calls=0;return {productionEligible:false,get calls(){return calls;},async withServices(callback){calls++;const value=await callback(services);if(final)await final.promise;return value;}};}
function request(method='GET'){return Object.assign(new EventEmitter(),{method,headers:{},url:'/',socket:{remoteAddress:'synthetic'}});}
function response(){
  const events=[],headers=new Map();const r=Object.assign(new EventEmitter(),{events,headers,headersSent:false,writableEnded:false,destroyed:false,
    getHeaderNames:()=>[...headers.keys()],removeHeader:name=>headers.delete(name),
    writeHead(status,message,h){assert.equal(r.headersSent,false);r.headersSent=true;if(h===undefined){h=message;message=undefined;}events.push({status,message,headers:structuredClone(h)});},
    end(body){assert.equal(r.writableEnded,false);r.writableEnded=true;events.push(body===undefined?undefined:Buffer.from(body).toString('utf8'));},destroy(){r.destroyed=true;}});return r;
}
const run=(runtime,req,res,handle,other={})=>servePortableHttp({runtime,req,res,handle,...other});
const bodyOf=r=>r.events[1],fallback=r=>{assert.equal(r.events.length,2);assert.equal(r.events[0].status,503);assert.equal(bodyOf(r),'Service temporarily unavailable.');assert.match(r.events[0].headers['Cache-Control'],/no-store/);assert.equal(r.events[0].headers['Referrer-Policy'],'no-referrer');assert.equal(r.events[0].headers['X-Content-Type-Options'],'nosniff');assert.doesNotMatch(JSON.stringify(r.events),/SECRET|ETag|Cookie/);};

test('status, headers and copied UTF-8 bytes are not committed until final authority succeeds',async()=>{
  const proof=deferred(),prepared=deferred(),runtime=fixture({},proof),req=request(),res=response();let captures;
  const done=run(runtime,req,res,(_s,_q,r)=>{
    captures=r;assert.equal(r.headersSent,false);r.statusCode=201;r.setHeader('Content-Type','text/plain; charset=utf-8');
    const values=['one','two'];r.setHeader('X-Fixture',values);values[0]='changed';assert.deepEqual(r.getHeader('x-fixture'),['one','two']);
    r.setHeader('X-Remove','unused');r.removeHeader('X-Remove');assert.equal(r.hasHeader('X-Remove'),false);
    r.writeHead(201,'Fixture',{'X-Extra':'present'});assert.equal(r.headersSent,true);
    const b=Buffer.from('hello ');r.write(b);b.fill(0);r.end('שלום');assert.equal(r.writableEnded,true);prepared.resolve();
  });await prepared.promise;assert.equal(res.events.length,0);assert.equal(runtime.calls,1);proof.resolve();
  assert.deepEqual(await done,{status:'sent',productionEligible:false});assert.equal(res.events[0].status,201);assert.equal(res.events[0].message,'Fixture');
  assert.deepEqual(res.events[0].headers,{'Content-Type':'text/plain; charset=utf-8','X-Fixture':['one','two'],'X-Extra':'present'});
  assert.equal(bodyOf(res),'hello שלום');assert.throws(()=>captures.write('late'),/capture invalid/);assert.equal(res.events.length,2);
});

test('final proof failure discards all handler bytes and headers, never replays the request',async()=>{
  const proof=deferred(),ready=deferred(),runtime=fixture({},proof),req=request(),res=response();let attempts=0;
  const task=run(runtime,req,res,(_s,_q,r)=>{attempts++;r.writeHead(200,'SECRET',{'ETag':'SECRET','Set-Cookie':'SECRET'});r.end('SECRET private data');ready.resolve();});
  await ready.promise;assert.equal(res.events.length,0);proof.reject(Error('SECRET database details'));
  assert.equal((await task).status,'unavailable');fallback(res);assert.equal(attempts,1);assert.equal(runtime.calls,1);
});

test('invalid, incomplete or oversized capture is permanently poisoned even if the handler swallows the error',async()=>{
  const cases=[
    {f:r=>r.writeHead(200,{'ETag':'SECRET'})},
    {f:r=>{r.writeHead(200);r.end('SECRET');r.end();}},
    {f:r=>{r.writeHead(200);r.writeHead(500);r.end();}},
    {f:r=>{r.setHeader('X-Fixture','SECRET\r\nInjected: yes');r.end();}},
    {f:r=>{r.writeHead(200,{'Content-Length':'2'});r.end('SECRET');}},
    {f:r=>{r.writeHead(200,{'Transfer-Encoding':'chunked'});r.end('SECRET');}},
    {f:r=>{r.end('שלום');},options:{maxBodyBytes:7}},
    {f:r=>{r.write('S');r.write('E');r.end('C');},options:{maxChunks:2}},
    {f:r=>{r.writeHead(200,{'X-Too-Long':'SECRET'.repeat(100)});r.end();},options:{maxHeaderBytes:100}},
    {f:r=>{r.writeHead(200);r.end('SECRET','base64');}}
  ];
  for(const {f,options} of cases){const req=request(),res=response(),runtime=fixture();let calls=0;
    const out=await run(runtime,req,res,(_s,_q,r)=>{calls++;try{f(r);}catch{try{r.writeHead(500);r.end('SECRET replacement');}catch{}}},options);
    assert.equal(out.status,'unavailable');fallback(res);assert.equal(calls,1);assert.equal(runtime.calls,1);
  }
});

test('HEAD and 304 preserve status and representation headers without releasing body; normal handler errors pass through after proof',async()=>{
  for(const [method,status] of [['HEAD',200],['GET',304],['GET',204],['GET',205],['HEAD',404]]){
    const res=response(),out=await run(fixture(),request(method),res,(_s,_q,r)=>{r.writeHead(status,{'ETag':'"fixture"','Content-Type':'text/plain'});r.end('discarded');});
    assert.equal(out.status,'sent');assert.equal(res.events[0].status,status);assert.equal(res.events[0].headers.ETag,'"fixture"');assert.equal(bodyOf(res),undefined);
  }
  const res=response();await run(fixture(),request(),res,(_s,_q,r)=>{r.writeHead(404,{'Content-Type':'text/plain'});r.end('Not found');});
  assert.equal(res.events[0].status,404);assert.equal(bodyOf(res),'Not found');
});

test('client abort and deadline discard staged data, do not release late success, and do not re-run handlers',async()=>{
  for(const mode of ['client','deadline','external']){
    const proof=deferred(),ready=deferred(),runtime=fixture({},proof),req=request(),res=response(),external=new AbortController();let captured,abortSignal,attempts=0;
    const task=run(runtime,req,res,(_s,_q,r,s)=>{attempts++;captured=r;abortSignal=s;r.writeHead(200,{'ETag':'SECRET'});r.end('SECRET');ready.resolve();},
      {signal:external.signal,timeoutMs:mode==='deadline'?15:5000});
    await ready.promise;assert.equal(res.events.length,0);
    if(mode==='client'){res.destroyed=true;res.emit('close');}else if(mode==='external')external.abort('SECRET');
    const outcome=await task;assert.equal(outcome.status,mode==='client'?'cancelled':'unavailable');assert.equal(abortSignal.aborted,true);
    if(mode==='client')assert.equal(res.events.length,0);else fallback(res);
    assert.throws(()=>captured.write('SECRET late'),/invalid/);proof.resolve();await new Promise(r=>setImmediate(r));assert.equal(res.events.length,mode==='client'?0:2);assert.equal(runtime.calls,1);assert.equal(attempts,1);
    assert.equal(req.listenerCount('aborted'),0);assert.equal(res.listenerCount('close'),0);
  }
});

test('cancelled queued scope never enters a handler; an already staged real header is not forwarded',async()=>{
  const gate=deferred(),entered=deferred(),external=new AbortController(),req=request(),res=response();let handlers=0,calls=0;
  const runtime={productionEligible:false,async withServices(callback){calls++;entered.resolve();await gate.promise;return callback({});}};
  const task=run(runtime,req,res,()=>{handlers++;},{signal:external.signal});await entered.promise;external.abort();assert.equal((await task).status,'unavailable');fallback(res);
  gate.resolve();await new Promise(r=>setImmediate(r));assert.equal(handlers,0);assert.equal(calls,1);
  const fresh=response();fresh.headers.set('X-Unsafe','SECRET');const unused=fixture();assert.equal((await run(unused,request(),fresh,()=>assert.fail('pre-staged response should not enter handler'))).status,'unavailable');fallback(fresh);assert.equal(fresh.headers.size,0);assert.equal(unused.calls,0);
  await assert.rejects(run({productionEligible:true,withServices:()=>assert.fail('live runtime')},request(),response(),()=>{}),/isolated/i);
  const delayedProof=deferred(),prepared=deferred(),late=response();
  const pending=run(fixture({},delayedProof),request(),late,(_s,_q,r)=>{r.writeHead(200);r.end('SECRET private');prepared.resolve();});
  await prepared.promise;late.headers.set('X-Late','SECRET');delayedProof.resolve();assert.equal((await pending).status,'unavailable');fallback(late);assert.equal(late.headers.size,0);
});

// Actual existing handler contracts, synthetic data only. Integration through
// an actual loopback HTTP server preserves Node status/headers/body behavior.
test('actual AI-share handler over loopback preserves privacy headers, conditional GET and HEAD; final proof failure withholds a valid prepared document',async t=>{
  const now=Date.now(),secret='x'.repeat(43),id='a'.repeat(32),row={room:'b'.repeat(64),id,secret_hash:createHash('sha256').update(secret).digest('hex'),slot:'0',config:JSON.stringify({source:id,mode:'document',allowOffline:true,configVersion:'c'.repeat(32)}),history:JSON.stringify([{revision:1,content:{paragraphs:[{id:'fixture',text:'SECRET synthetic document שלום'}]},at:now}]),synced:String(now)};let confirmations=0,proof;
  const shares=ai.createAiShares(()=>assert.fail('raw query'),{schemaInitializer:async()=>{},isOnline:()=>true,operations:{readShareByHash:async actualHash=>{assert.equal(actualHash,row.secret_hash);return row;},confirmShareAccess:async(actualId,actualHash,_access,expected)=>{assert.equal(actualId,id);assert.equal(actualHash,row.secret_hash);assert.equal(expected,row);confirmations++;return true;}}});await shares.init();
  const server=http.createServer((req,res)=>{void run(fixture({aiShares:shares},proof),req,res,dispatch);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections();}));
  const url='http://127.0.0.1:'+server.address().port+'/ai/v1/'+secret+'?view=full';
  const success=await fetch(url),etag=success.headers.get('etag');assert.equal(success.status,200);assert.match(await success.text(),/SECRET synthetic document שלום/);assert.match(success.headers.get('cache-control'),/no-store/);assert.equal(success.headers.get('referrer-policy'),'no-referrer');assert.match(success.headers.get('x-robots-tag'),/noindex/);assert.ok(etag);
  const head=await fetch(url,{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');assert.equal(head.headers.get('etag'),etag);
  const unchanged=await fetch(url,{headers:{'If-None-Match':etag}});assert.equal(unchanged.status,304);assert.equal(await unchanged.text(),'');assert.equal(unchanged.headers.get('etag'),etag);
  proof=deferred();const blocked=fetch(url);const before=confirmations;while(confirmations===before)await new Promise(r=>setImmediate(r));proof.reject(Error('SECRET final proof unavailable'));
  const denied=await blocked;assert.equal(denied.status,503);assert.equal(await denied.text(),'Service temporarily unavailable.');assert.equal(denied.headers.get('etag'),null);assert.equal(confirmations,before+1);
});

test('actual backup handler retains exact int64 wire JSON and security headers only on final proof success',async()=>{
  const secret='synthetic-fixture-secret',token='synthetic-owner-abcdefghijkl',updated='9223372036854775806';let calls=0;
  const room=createHash('sha256').update('companion-backup|'+token).digest('hex');let wrongScope=false;
  const service=backup.createCompanionBackup(()=>assert.fail('raw query'),()=>secret,()=>true,{getCompanionBackup:async actualRoom=>{calls++;assert.equal(actualRoom,room);return [{room:wrongScope?'f'.repeat(64):room,envelope:'YWJj',updated}];}},{schemaInitializer:async()=>{}});await service.init();
  function makeRequest(suffix){const body=Buffer.from(JSON.stringify({action:'get',token})),ts=String(Date.now()),nonce='0'.repeat(31)+suffix,hash=createHash('sha256').update(body).digest('hex');
    const proof=createHmac('sha256',secret).update('companion-backup|'+ts+'|'+nonce+'|'+hash).digest('hex');
    return Object.assign(Readable.from([body]),{url:'/companion-backup/v1',method:'POST',headers:{'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof}});}
  const ok=response();assert.equal((await run(fixture({companionBackup:service}),makeRequest('1'),ok,dispatch)).status,'sent');assert.equal(ok.events[0].status,200);assert.equal(bodyOf(ok),'{"envelope":"YWJj","updated":9223372036854775806}');assert.equal(ok.events[0].headers['Content-Type'],'application/json');
  const proof=deferred(),bad=response(),runtime=fixture({companionBackup:service},proof),task=run(runtime,makeRequest('2'),bad,dispatch);while(calls<2)await new Promise(r=>setImmediate(r));assert.equal(bad.events.length,0);proof.reject(Error('SECRET proof unavailable'));
  assert.equal((await task).status,'unavailable');fallback(bad);assert.doesNotMatch(JSON.stringify(bad.events),/YWJj|9223372036854775806/);assert.equal(calls,2);assert.equal(runtime.calls,1);
  wrongScope=true;const rejected=response();
  assert.equal((await run(fixture({companionBackup:service}),makeRequest('3'),rejected,dispatch)).status,'sent');
  assert.equal(rejected.events[0].status,400);assert.equal(bodyOf(rejected),'{"error":"Backup request failed"}');
  assert.doesNotMatch(JSON.stringify(rejected.events),/YWJj|9223372036854775806|f{64}/);assert.equal(calls,3);
});


test('shared legacy data classification and shape-only startup rules preserve exact routing',()=>{
 const ai='/ai/v1/'+'A'.repeat(43),backup='/companion-backup/v1',headers={'x-ytmr-time':'1700000000000','x-ytmr-nonce':'a'.repeat(32),'x-ytmr-proof':'b'.repeat(64)};
 for(const [url,method,expected,wake] of [[ai,'GET','aiShares',true],[ai+'?view=full','HEAD','aiShares',true],[ai,'POST','aiShares',false],['/ai/v1/','GET','aiShares',false],[ai+'/other','GET','aiShares',false],[backup,'POST','companionBackup',true],[backup,'GET','companionBackup',false],[backup+'?x=1','POST',null,false],['/livez','GET',null,false],['/healthz','GET',null,false],['/ai/v1','GET',null,false]]){
  const req={url,method,headers};const route=classifyRelayDataRequest(req);assert.equal(route,expected);assert.equal(mayRequestRelayDataStartup(route,req),wake);
 }
 const req={url:backup,method:'POST',headers:{...headers,'x-ytmr-proof':'bad'}};assert.equal(mayRequestRelayDataStartup('companionBackup',req),false);assert.equal(mayRequestRelayDataStartup('aiShares',req),false);
});
test('shared dispatcher rejects insecure AI without invoking any handler; no unrelated route can select a service',async()=>{
 const req=request();req.url='/ai/v1/'+'A'.repeat(43);
 const res=response();const services={aiShares:{handle:()=>assert.fail('insecure AI handler called')},companionBackup:{handle:()=>assert.fail('unrelated handler called')}};
 const opts={route:classifyRelayDataRequest(req),services,req,res,calendarSecure:()=>false,notFound:r=>{r.writeHead(404,{'Cache-Control':'no-store'});r.end('Not found');}};
 assert.equal((await run(fixture(services),req,res,(_s,_q,r)=>dispatchRelayDataRequest({...opts,res:r}))).status,'sent');assert.equal(res.events[0].status,404);assert.equal(bodyOf(res),'Not found');
 assert.throws(()=>dispatchRelayDataRequest({...opts,route:'companionBackup'}),/unavailable/);
});
