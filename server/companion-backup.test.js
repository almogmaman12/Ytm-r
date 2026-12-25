'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
const {createCompanionBackup}=require('./companion-backup');
(async()=>{
  const db=new Map(),code='test-pc-code';
  const service=createCompanionBackup(async(sql,p=[])=>{
    if(sql.startsWith('CREATE'))return [];
    if(sql.startsWith('INSERT')){db.set(p[0],{envelope:p[1],updated:p[2]});return [];}
    if(sql.startsWith('DELETE')){db.delete(p[0]);return [];}
    if(sql.startsWith('SELECT'))return db.has(p[0])?[db.get(p[0])]:[];
    throw Error('unexpected query');
  },()=>code,()=>true);
  await service.init();
  const server=http.createServer((req,res)=>void service.handle(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port;
  const token='abcdefghijklmnopqrstuvwx_1234',other='zzzzzzzzzzzzzzzzzzzzzzzzzzzz';
  function signed(action,room=token,envelope='YWJj',key=code){
    const body=JSON.stringify({token:room,action,envelope}),time=String(Date.now()),nonce=crypto.randomBytes(16).toString('hex');
    const proof=crypto.createHmac('sha256',key).update('companion-backup|'+time+'|'+nonce+'|'+crypto.createHash('sha256').update(body).digest('hex')).digest('hex');
    return {method:'POST',body,headers:{'x-ytmr-time':time,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof}};
  }
  try{
    assert.equal((await fetch(url,signed('get'))).status,404);
    assert.equal((await fetch(url,signed('put',token,'YWJj','wrong'))).status,401);
    const request=signed('put');assert.equal((await fetch(url,request)).status,200);
    assert.equal((await fetch(url,request)).status,429);
    assert.equal((await (await fetch(url,signed('get'))).json()).envelope,'YWJj');
    assert.equal((await fetch(url,signed('get',other))).status,404);
    assert(![...db.keys()].includes(token));
    assert.equal((await fetch(url,signed('delete'))).status,200);
    assert.equal((await fetch(url,signed('get'))).status,404);
    console.log('PASS: authenticated encrypted backup storage, replay prevention, room isolation and deletion');
  }finally{await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

// Exercise the actual calendar and backup service entry points, not merely
// standalone SQL adapter methods. All databases are synthetic and ephemeral.
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {operations}=require('./cloud-operations');
const {migration}=require('./cloud-portable');
const {createCalendarCloud,roomKey}=require('./calendar-neon');
const {TTL}=require('./calendar-cache');
let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}

async function fixture(provider,t){
  if(provider==='Neon'||provider==='Supabase'){
    const db=new PGlite();
    t.after(()=>db.close());
    const query=async(sql,params)=>(await db.query(sql,params)).rows;
    const ops=operations(provider,work=>db.transaction(async tx=>{
      const out=[];
      for(const {sql,params} of work)out.push((await tx.query(sql,params)).rows);
      return out;
    }));
    return {query,ops,options:{}};
  }
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const run=async work=>{
    db.exec('BEGIN IMMEDIATE');
    try{
      const out=work.map(({sql,params})=>db.prepare(sql).all(...params));
      db.exec('COMMIT');
      return out;
    }catch(e){db.exec('ROLLBACK');throw e;}
  };
  const ops=operations(provider,run);
  const options={schemaInitializer:()=>run(migration(undefined,provider==='Cloudflare D1'?'d1':'turso'))};
  const query=()=>{throw Error('PostgreSQL query reached SQLite service');};
  return {ops,query,options};
}
for(const provider of ['Neon','Supabase','Cloudflare D1','Turso']){
  test(provider+' calendar and backup service entry points preserve provider-independent data and authorization',
    {skip:!DatabaseSync&&['Cloudflare D1','Turso'].includes(provider)},async t=>{
    const {query,ops,options}=await fixture(provider,t);
    const calendar=createCalendarCloud(query,ops,options);
    await calendar.init();
    const now=Date.now(),scope=roomKey('test-calendar-room'),other=roomKey('other-calendar-room');
    const newest={at:now,items:[{title:'פגישה 🎵',start:now+1000}]};
    await calendar.writeSnapshot(scope,newest);
    await calendar.writeSnapshot(scope,{at:now-1,items:[{title:'old'}]});
    await calendar.writeSnapshot(other,{at:now-TTL,items:[]});
    assert.deepEqual(await calendar.loadSnapshots(now),[[scope,newest]]);
    const key={publicKey:'synthetic-public',privateKey:'synthetic-private'};
    assert.deepEqual(await calendar.vapid(key),key);
    assert.deepEqual(await calendar.vapid({...key,privateKey:'must-not-replace'}),key);
    const restartedCalendar=createCalendarCloud(query,ops,options);
    await restartedCalendar.init();
    assert.deepEqual(await restartedCalendar.loadSnapshots(now),[[scope,newest]]);
    assert.deepEqual(await restartedCalendar.vapid({}),key);
    const url='https://example.invalid/push',keys={p256dh:'synthetic',auth:'synthetic'};
    await calendar.subscribe(url,scope,'key-a',keys);
    await calendar.saveSent(url,scope,'key-a',{id:true});
    await restartedCalendar.subscribe(url,scope,'key-a',{...keys,auth:'updated'});
    assert.deepEqual(await restartedCalendar.loadSubscriptions('key-a'),[
      {url,roomKey:scope,sent:{id:true},keys:{...keys,auth:'updated'}}
    ]);
    await calendar.subscribe(url,other,'key-a',keys);
    await calendar.saveSent(url,scope,'key-a',{injected:true});
    await calendar.unsubscribe(url,scope,'key-a');
    assert.deepEqual(await calendar.loadSubscriptions('key-a'),[{url,roomKey:other,sent:{},keys}]);
    await calendar.subscribe(url,other,'key-b',keys);
    assert.deepEqual(await calendar.loadSubscriptions('key-a'),[]);
    assert.deepEqual(await calendar.loadSubscriptions('key-b'),[]);
    await calendar.writeSnapshot(scope,null);
    assert.deepEqual(await calendar.loadSnapshots(now),[]);

    const code='synthetic-pc-code',token='abcdefghijklmnopqrstuvwx_1234';
    let secure=true,service=createCompanionBackup(query,()=>code,()=>secure,ops,options);
    await service.init();
    const server=http.createServer((req,res)=>void service.handle(req,res));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const base='http://127.0.0.1:'+server.address().port;
    function signed(action,room=token,envelope='YWJj',key=code){
      const body=JSON.stringify({token:room,action,envelope}),time=String(Date.now()),nonce=crypto.randomBytes(16).toString('hex');
      const hash=crypto.createHash('sha256').update(body).digest('hex');
      const proof=crypto.createHmac('sha256',key).update('companion-backup|'+time+'|'+nonce+'|'+hash).digest('hex');
      return {method:'POST',body,headers:{'x-ytmr-time':time,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof}};
    }
    assert.equal((await fetch(base,signed('get'))).status,404);
    assert.equal((await fetch(base,signed('put',token,'YWJj','wrong'))).status,401);
    secure=false;assert.equal((await fetch(base,signed('put'))).status,503);secure=true;
    const request=signed('put');
    assert.equal((await fetch(base,request)).status,200);
    assert.equal((await fetch(base,request)).status,429);
    assert.equal((await fetch(base,signed('get','zzzzzzzzzzzzzzzzzzzzzzzzzzzz'))).status,404);
    const storedRoom=crypto.createHash('sha256').update('companion-backup|'+token).digest('hex');
    // Stored timestamps are bigint; preserve exact bytes on the C# JSON wire.
    await ops.putCompanionBackup({room:storedRoom,envelope:'YWJj',updated:'9223372036854775807'});
    service=createCompanionBackup(query,()=>code,()=>secure,ops,options);
    await service.init();
    const raw=await (await fetch(base,signed('get'))).text();
    assert.equal(raw,'{"envelope":"YWJj","updated":9223372036854775807}');
    assert.equal((await fetch(base,signed('delete'))).status,200);
    assert.equal((await fetch(base,signed('get'))).status,404);
  });
}
