import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,createHmac} from 'node:crypto';
import {createRequire} from 'node:module';
import {createWorker} from './worker.mjs';
const require=createRequire(import.meta.url);
const {signedRequest,check}=require('./client.cjs');
const migration=readFileSync(new URL('./migrations/0001_isolated_capability.sql',import.meta.url),'utf8');
const key='a1'.repeat(32),audience='fixture-capability',url='https://fixture.example.workers.dev/v1/capability';
function fixture(t,{provision=true,partialRollback=false,ambiguous=false}={}){
  let at=Date.UTC(2026,11,24,12,0,0),calls=0;
  const db=new DatabaseSync(':memory:');
  if(provision)db.exec(migration);
  const sessions=[];
  const binding={withSession(mode){
    sessions.push(mode);
    return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},
      async batch(ops){
        calls++;
        const response=[];
        db.exec('BEGIN IMMEDIATE');
        try{
          for(const {sql,params} of ops){
            const stmt=db.prepare(sql);
            const rows=stmt.columns().length?stmt.all(...params):(stmt.run(...params),[]);
            response.push({success:true,results:rows});
          }
          db.exec('COMMIT');
          return response;
        }catch(error){
          const probe=ops.some(op=>op.sql.includes('VALUES (?1,2'));
          db.exec(partialRollback&&probe?'COMMIT':'ROLLBACK');
          throw ambiguous&&probe?Error('HTTP connection lost'):error;
        }
      }};
  }};
  const worker=createWorker(()=>at);
  const env={CAPABILITY_AUDIENCE:audience,CAPABILITY_HMAC_KEY:key,CAPABILITY_DB:binding};
  const nonce=n=>n.toString(16).padStart(64,'0');
  const request=(n,options={})=>{
    const {init}=signedRequest({url,audience,key,now:at,nonce:nonce(n),...options});
    return new Request(url,init);
  };
  t.after(()=>db.close());
  return {db,env,worker,request,sessions,advance:ms=>at+=ms,calls:()=>calls,now:()=>at};
}
test('signed capability probe checks commit and rollback against SQLite transactions, never leaves rows',async t=>{
  const f=fixture(t);
  const res=await f.worker.fetch(f.request(1),f.env);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('cache-control'),'no-store, max-age=0');
  assert.equal(res.headers.get('referrer-policy'),'no-referrer');
  assert.deepEqual(await res.json(),{version:1,op:'verify-batch',nonce:'0'.repeat(63)+'1',
    isolated:true,primarySession:true,atomicCommit:true,atomicRollback:true,cleanup:true,productionEligible:false});
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM capability_probe').get().n,0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM capability_requests').get().n,1);
  assert(f.sessions.every(mode=>mode==='first-primary'));
  const health=await f.worker.fetch(f.request(2,{op:'health'}),f.env);
  assert.equal(health.status,200);
  assert.equal((await health.json()).productionEligible,false);
});
test('durable replay and rate limits survive worker recreation and concurrency',async t=>{
  const f=fixture(t);
  const [a,b]=await Promise.all([f.worker.fetch(f.request(1),f.env),f.worker.fetch(f.request(1),f.env)]);
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  const restarted=createWorker(f.now);
  assert.equal((await restarted.fetch(f.request(1),f.env)).status,409);
  assert.equal((await restarted.fetch(f.request(2),f.env)).status,200);
  assert.equal((await restarted.fetch(f.request(3),f.env)).status,409);
  f.advance(61_000);
  assert.equal((await restarted.fetch(f.request(3),f.env)).status,200);
  assert.equal((await restarted.fetch(f.request(1),f.env)).status,409);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM capability_requests').get().n,3);
});
test('rolling hour budget and nonce retention are bounded',async t=>{
  const f=fixture(t);const old=f.request(1);
  for(let i=0;i<6;i++){
    for(let j=1;j<=2;j++)assert.equal((await f.worker.fetch(f.request(i*2+j),f.env)).status,200);
    f.advance(61_000);
  }
  assert.equal((await f.worker.fetch(f.request(13),f.env)).status,409);
  f.advance(3_601_000);
  assert.equal((await f.worker.fetch(old,f.env)).status,401,'old authenticated request expired before nonce cleanup');
  assert.equal((await f.worker.fetch(f.request(13),f.env)).status,200);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM capability_requests').get().n,1);
});
test('tampering, SQL injection, unknown operations, invalid authentication and oversized bodies do not touch DB',async t=>{
  const f=fixture(t);
  const bad=[
    new Request(url,{method:'GET'}),
    new Request(url,{method:'POST',body:'{}'}),
    new Request(url,{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),
    f.request(1,{key:'b2'.repeat(32)}),
    f.request(1,{audience:'wrong-audience'}),
    f.request(1,{now:f.now()-91_000}),
    f.request(1,{now:f.now()+91_000}),
    new Request(url+'?x=1',await (async()=>{const request=f.request(1);return {method:'POST',headers:request.headers,body:await request.text()};})())
  ];
  for(const request of bad)assert((await f.worker.fetch(request,f.env)).status>=400);
  function signBody(body){
    const nonce='1'.repeat(64),stamp=String(Math.floor(f.now()/1000));
    const hash=createHash('sha256').update(body).digest('hex');
    const signature=createHmac('sha256',Buffer.from(key,'hex')).update(['ytmr-d1-capability-v1',audience,'POST','/v1/capability',stamp,nonce,hash].join('\n')).digest('hex');
    return new Request(url,{method:'POST',headers:{'content-type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body});
  }
  for(const body of [JSON.stringify({version:1,op:'query',sql:'DROP TABLE capability_requests'}),
    JSON.stringify({version:1,op:'health',extra:1}),JSON.stringify({version:2,op:'health'}),'x'.repeat(513),'{"broken"']){
    assert((await f.worker.fetch(signBody(body),f.env)).status>=400);
  }
  const tamper=f.request(2);
  const tampered=new Request(url,{method:'POST',headers:tamper.headers,body:'{"version":1,"op":"health"}'});
  assert.equal((await f.worker.fetch(tampered,f.env)).status,401);
  assert.equal(f.calls(),0);
});
test('missing or non-isolated binding refuses any mutation',async t=>{
  const f=fixture(t);
  f.db.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL); INSERT INTO ytmr_writer_v1 VALUES(1,\'preserve\')');
  const refused=await f.worker.fetch(f.request(1),f.env);
  assert.equal(refused.status,503);
  assert.equal(f.db.prepare('SELECT body FROM ytmr_writer_v1').get().body,'preserve');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM capability_requests').get().n,0);
  assert.equal((await f.worker.fetch(f.request(2),{...f.env,CAPABILITY_DB:undefined})).status,503);
});
test('partial rollback or ambiguous transport failure never passes verification',async t=>{
  for(const mode of [{partialRollback:true},{ambiguous:true}]){
    const f=fixture(t,mode);
    const failed=await f.worker.fetch(f.request(1),f.env);
    assert.equal(failed.status,503);
    assert.equal((await failed.json()).productionEligible,false);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM capability_probe').get().n,0);
  }
});
test('trusted client verifies exact response nonce and never follows redirects or accepts arbitrary query URLs',async t=>{
  const f=fixture(t);
  const options={url,key,audience,now:f.now(),nonce:'2'.repeat(64)};
  const verified=await check(options,async(endpoint,init)=>{
    assert.equal(init.redirect,'error');
    return f.worker.fetch(new Request(endpoint,init),f.env);
  });
  assert.deepEqual(verified,{verified:true,op:'verify-batch',isolated:true,primarySession:true,productionEligible:false,
    atomicCommit:true,atomicRollback:true,cleanup:true});
  assert.throws(()=>signedRequest({...options,url:'https://attacker.example/v1/capability'}),/Invalid/);
  assert.throws(()=>signedRequest({...options,url:url+'?q=sql'}),/Invalid/);
  const replay=await check(options,async()=>new Response(JSON.stringify({version:1,op:'verify-batch',nonce:'3'.repeat(64),isolated:true,
    primarySession:true,productionEligible:false,atomicCommit:true,atomicRollback:true,cleanup:true})));
  assert.deepEqual(replay,{verified:false,productionEligible:false});
});
