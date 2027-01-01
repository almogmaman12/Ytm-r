'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
const {createCompanionBackup}=require('./companion-backup');
(async()=>{
  const db=new Map(),code='test-pc-code';
  const service=createCompanionBackup(async(sql,p=[])=>{
    if(sql.startsWith('CREATE'))return [];
    if(sql.startsWith('INSERT')){assert.match(sql,/RETURNING room,envelope,CAST\(updated AS TEXT\)/);const row={room:p[0],envelope:p[1],updated:String(p[2])};db.set(p[0],row);return [row];}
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
    const request=signed('put');const put=await fetch(url,request);assert.equal(put.status,200);const saved=await put.json();assert.deepEqual(Object.keys(saved),['updated']);assert(Number.isSafeInteger(saved.updated));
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

function signedFixture(code,token,action,envelope='YWJj'){
  const body=JSON.stringify({token,action,envelope}),time=String(Date.now()),nonce=crypto.randomBytes(16).toString('hex');
  const proof=crypto.createHmac('sha256',code).update('companion-backup|'+time+'|'+nonce+'|'+crypto.createHash('sha256').update(body).digest('hex')).digest('hex');
  return {method:'POST',body,headers:{'x-ytmr-time':time,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof}};
}
async function localService(t,service){
  await service.init();
  const server=http.createServer((req,res)=>void service.handle(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));return 'http://127.0.0.1:'+server.address().port;
}
for(const mode of ['raw','named'])test(mode+' backup refuses false saved acknowledgement and malformed or cross-room restoration',async t=>{
  const code='synthetic-pc-key',token='synthetic-room-abcdefghijk_',cipher='c3ludGhldGlj',otherCipher='ZGlmZmVyZW50';
  let fault='none',calls=0,stored;
  function answer(row){
    if(fault==='empty')return [];
    if(fault==='wrong-room')return [{...row,room:'a'.repeat(64)}];
    if(fault==='wrong-envelope')return [{...row,envelope:otherCipher}];
    if(fault==='wrong-version')return [{...row,updated:'1'}];
    if(fault==='duplicate')return [row,row];
    if(fault==='numeric-version')return [{...row,updated:Number(row.updated)}];
    if(fault==='invalid-envelope')return [{...row,envelope:'not base64!'}];
    if(fault==='oversized-envelope')return [{...row,envelope:'A'.repeat(12001)}];
    if(fault==='lost')throw Error('synthetic lost ACK');
    return [row];
  }
  const put=row=>{calls++;stored=row;return answer(row);};
  const get=()=>{calls++;return answer(stored);};
  const raw=async(sql,p=[])=>{
    if(sql.startsWith('CREATE'))return [];
    if(sql.startsWith('INSERT'))return put({room:p[0],envelope:p[1],updated:p[2]});
    if(sql.startsWith('SELECT'))return get();
    throw Error('unexpected query');
  };
  const ops=mode==='named'?{putCompanionBackup:put,getCompanionBackup:get}:null;
  const url=await localService(t,createCompanionBackup(raw,()=>code,()=>true,ops));
  for(const [i,value] of ['empty','wrong-room','wrong-envelope','wrong-version','duplicate','numeric-version','lost'].entries()){
    fault=value;const request=signedFixture(code,token+i,'put',cipher),before=calls;
    const denied=await fetch(url,request);assert.equal(denied.status,503,value);
    const response=await denied.text();assert(!response.includes(cipher)&&!response.includes(otherCipher)&&!response.includes(stored.room),value);
    assert.equal(calls,before+1,'no automatic write retry');
    if(value==='lost'){assert.equal((await fetch(url,request)).status,429);assert.equal(calls,before+1,'same nonce cannot replay ambiguous write');}
  }
  fault='none';
  const saved=await fetch(url,signedFixture(code,token+'ok','put',cipher));
  assert.equal(saved.status,200);assert.equal(await saved.text(),'{"updated":'+stored.updated+'}');
  for(const value of ['wrong-room','duplicate','numeric-version','invalid-envelope','oversized-envelope']){
    fault=value;const denied=await fetch(url,signedFixture(code,token+'ok','get'));
    assert.notEqual(denied.status,200,value);assert(!(await denied.text()).includes(cipher),value);
  }
  fault='none';const restored=await fetch(url,signedFixture(code,token+'ok','get'));
  assert.equal(restored.status,200);assert.equal(await restored.text(),'{"envelope":'+JSON.stringify(cipher)+',"updated":'+stored.updated+'}');
});

test('actual suppressed PostgreSQL backup write is not reported saved through raw or named paths',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  const query=async(sql,params)=>(await db.query(sql,params)).rows;
  const code='synthetic-backup-key',raw=createCompanionBackup(query,()=>code,()=>true);
  await raw.init();
  // A BEFORE trigger that returns NULL cancels the row mutation while SQL
  // completes successfully. This disposable fixture reproduces the false ACK.
  await query('CREATE FUNCTION fixture_skip_backup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$');
  await query('CREATE TRIGGER fixture_skip_backup BEFORE INSERT ON ytmr_companion_backup_v1 FOR EACH ROW EXECUTE FUNCTION fixture_skip_backup()');
  const ops=operations('Neon',batch=>db.transaction(async tx=>{
    const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;
  }));
  for(const [i,service] of [raw,createCompanionBackup(query,()=>code,()=>true,ops)].entries()){
    const url=await localService(t,service),token='synthetic-backup-test-room-'+i;
    assert.equal((await fetch(url,signedFixture(code,token,'put'))).status,503);
    assert.equal((await fetch(url,signedFixture(code,token,'get'))).status,404);
  }
  assert.deepEqual(await query('SELECT room FROM ytmr_companion_backup_v1'),[]);
});
