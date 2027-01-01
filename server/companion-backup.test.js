'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto');
const {createCompanionBackup}=require('./companion-backup');
(async()=>{
  const db=new Map(),code='test-pc-code';
  const service=createCompanionBackup(async(sql,p=[])=>{
    if(sql.startsWith('CREATE'))return [];
    if(sql.startsWith('INSERT')){assert.match(sql,/RETURNING room,envelope,CAST\(updated AS TEXT\)/);const row={room:p[0],envelope:p[1],updated:String(p[2])};db.set(p[0],row);return [row];}
    if(sql.startsWith('DELETE')){assert.match(sql,/RETURNING room$/);return db.delete(p[0])?[{room:p[0]}]:[];}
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
    if(fault==='sparse')return Array(1);
    if(fault==='inherited-row')return Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:row}));
    if(fault==='inherited-field')return [Object.assign(Object.create({room:row.room}),{envelope:row.envelope,updated:row.updated,extra:true})];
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
  for(const [i,value] of ['empty','wrong-room','wrong-envelope','wrong-version','duplicate','numeric-version','lost','sparse','inherited-row','inherited-field'].entries()){
    fault=value;const request=signedFixture(code,token+i,'put',cipher),before=calls;
    const denied=await fetch(url,request);assert.equal(denied.status,503,value);
    const response=await denied.text();assert(!response.includes(cipher)&&!response.includes(otherCipher)&&!response.includes(stored.room),value);
    assert.equal(calls,before+1,'no automatic write retry');
    if(value==='lost'){assert.equal((await fetch(url,request)).status,429);assert.equal(calls,before+1,'same nonce cannot replay ambiguous write');}
  }
  fault='none';
  const saved=await fetch(url,signedFixture(code,token+'ok','put',cipher));
  assert.equal(saved.status,200);assert.equal(await saved.text(),'{"updated":'+stored.updated+'}');
  for(const value of ['wrong-room','duplicate','numeric-version','invalid-envelope','oversized-envelope','sparse','inherited-row','inherited-field']){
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

test('named backup deletion requires a complete single result, exact room or known scoped absence',async()=>{
  const room='a'.repeat(64),other='b'.repeat(64),valid={room};
  const inherited=Object.setPrototypeOf(Array(1),Object.assign(Object.create(Array.prototype),{0:valid}));
  for(const malformed of [undefined,null,{},[],Array(1),[[valid],[]],[undefined],[null],[{}],[Array(1)],[inherited],[[Object.assign(Object.create({room}),{extra:true})]],[[null]],[[{}]],[[{room:other}]],[[valid,valid]],[[{room,envelope:'private'}]]]){
    let calls=0;
    const ops=operations('Neon',async()=>{calls++;return malformed;});
    await assert.rejects(ops.deleteCompanionBackup(room),/deletion unconfirmed/);
    assert.equal(calls,1,'no automatic mutation retry');
  }
  for(const rows of [[],[valid]]){
    const ops=operations('Neon',async batch=>{assert.equal(batch.length,1);assert.match(batch[0].sql,/DELETE FROM "ytmr_companion_backup_v1".*RETURNING room$/);assert.deepEqual(batch[0].params,[room]);return [rows];});
    assert.deepEqual(await ops.deleteCompanionBackup(room),rows);
  }
});

for(const mode of ['raw','Neon','Supabase','Cloudflare D1','Turso'])test(mode+' backup deletion confirms exact scope and idempotent absence, no lost ACK replay',
  {skip:!DatabaseSync&&['Cloudflare D1','Turso'].includes(mode)},async t=>{
  const sqlite=['Cloudflare D1','Turso'].includes(mode),db=sqlite?new DatabaseSync(':memory:'):new PGlite();
  t.after(()=>db.close());
  const code='synthetic-backup-delete-key',otherToken='synthetic-foreign-backup-abcdefgh',otherCipher='Zm9yZWlnbg==',cipher='c3ludGhldGlj';
  let calls=0,fault=null,outerFault=null;
  const isDelete=sql=>/^DELETE FROM "?ytmr_companion_backup_v1"? WHERE/i.test(sql);
  const native=async(sql,params=[])=>sqlite?db.prepare(sql).all(...params):(await db.query(sql,params)).rows;
  const applyFault=rows=>{const f=fault;fault=null;return f?f(rows):rows;};
  const raw=async(sql,params=[])=>{
    const deleted=isDelete(sql);
    if(deleted){calls++;assert.match(sql,/RETURNING room$/);}
    const rows=await native(sql,params);
    return deleted?applyFault(rows):rows;
  };
  const run=async batch=>{
    const deletion=batch.some(x=>isDelete(x.sql));let rows;
    if(deletion){calls++;assert.equal(batch.length,1);assert.match(batch[0].sql,/RETURNING room$/);}
    if(sqlite){db.exec('BEGIN IMMEDIATE');try{rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
    else rows=await db.transaction(async tx=>{const out=[];for(const {sql,params} of batch)out.push((await tx.query(sql,params)).rows);return out;});
    // All injected failures happen AFTER the real transaction commits.
    if(deletion&&outerFault){const f=outerFault;outerFault=null;return f(rows);}
    return deletion?[applyFault(rows[0])]:rows;
  };
  const ops=mode==='raw'?null:operations(mode,run);
  const options=sqlite?{schemaInitializer:()=>run(migration(undefined,mode==='Cloudflare D1'?'d1':'turso'))}:{};
  const service=createCompanionBackup(mode==='raw'?raw:sqlite?()=>{throw Error('Raw SQL reached SQLite');}:native,()=>code,()=>true,ops,options);
  const url=await localService(t,service);
  const send=(action,token,envelope=cipher,key=code)=>fetch(url,signedFixture(key,token,action,envelope));
  assert.equal((await send('put',otherToken,otherCipher)).status,200);
  let seq=0;const nextToken=()=>('synthetic-backup-delete-room-'+(++seq));
  const verified=nextToken();assert.equal((await send('put',verified)).status,200);
  const prior=calls;assert.equal((await send('delete',verified,cipher,'wrong-key')).status,401);assert.equal(calls,prior);
  let reply=await send('delete',verified);assert.equal(reply.status,200);assert.deepEqual(await reply.json(),{deleted:true});assert.equal(calls,prior+1);
  reply=await send('delete',verified);assert.equal(reply.status,200);assert.deepEqual(await reply.json(),{deleted:true});assert.equal(calls,prior+2,'explicit already-absent deletion has one known zero-row result');
  const faults=[()=>undefined,()=>null,()=>{},()=>Array(1),()=>[{}],()=>[null],
    rows=>[rows[0],rows[0]],rows=>[{...rows[0],room:'0'.repeat(64)}],rows=>[{...rows[0],envelope:'SECRET_PRIVATE'}]];
  for(const fail of faults){
    const token=nextToken();assert.equal((await send('put',token)).status,200);fault=fail;
    const n=calls,denied=await send('delete',token);
    assert.equal(denied.status,503);assert.deepEqual(await denied.json(),{error:'Backup deletion unconfirmed'});assert.equal(calls,n+1);
    assert.equal((await send('get',token)).status,404,'real scoped deletion committed before malformed ACK');
  }
  if(ops){
    const token=nextToken();assert.equal((await send('put',token)).status,200);outerFault=rows=>[...rows,[]];
    const n=calls,denied=await send('delete',token);assert.equal(denied.status,503);assert.equal(calls,n+1);
    assert.equal((await send('get',token)).status,404);
  }
  const lostToken=nextToken();assert.equal((await send('put',lostToken)).status,200);
  const signed=signedFixture(code,lostToken,'delete');fault=()=>{throw Error('SECRET_PRIVATE provider response');};
  const n=calls,lost=await fetch(url,signed);assert.equal(lost.status,503);assert.deepEqual(await lost.json(),{error:'Backup deletion unconfirmed'});assert.equal(calls,n+1);
  assert.equal((await fetch(url,signed)).status,429,'same nonce not replayed after lost ACK');assert.equal(calls,n+1);
  assert.equal((await send('get',lostToken)).status,404);
  assert.equal((await send('delete',lostToken)).status,200,'new explicit authenticated request confirms absence');
  assert.equal(calls,n+2);
  const foreignBackup=await send('get',otherToken);assert.equal(foreignBackup.status,200);assert.equal((await foreignBackup.json()).envelope,otherCipher);
});
