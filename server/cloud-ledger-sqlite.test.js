'use strict';
// Independent regression using real in-memory SQLite and the production D1
// HTTP adapter; no cloud credentials or external requests.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {DatabaseSync}=require('node:sqlite');
const {ledger,transition,initial}=require('./cloud-ledger');

function fixture(t){
  const db=new DatabaseSync(':memory:');
  let offline=false,loseAck=false,primary=true,updates=0;
  const previous=globalThis.fetch;
  db.exec('CREATE TABLE ytmr_writer_v1(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
  db.prepare('INSERT INTO ytmr_writer_v1 VALUES(1,?)').run(JSON.stringify({...initial(),ready:true,digest:'a'.repeat(64),cursor:'29',tables:18,verifiedAt:Date.now()}));
  globalThis.fetch=async (url,req)=>{
    assert.match(url,/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[^/]+\/d1\/database\/[^/]+\/query$/);
    assert.equal(req.redirect,'error');
    if(offline)throw Error('offline');
    const {sql,params}=JSON.parse(req.body);
    const stmt=db.prepare(sql);
    const rows=stmt.columns().length?stmt.all(...params):(stmt.run(...params),[]);
    if(/^UPDATE/.test(sql))updates++;
    if(loseAck&&/^UPDATE/.test(sql)&&sql.includes('body=')){loseAck=false;throw Error('ack lost');}
    return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows,meta:primary?{served_by_primary:true}:{}}]})};
  };
  t.after(()=>{globalThis.fetch=previous;db.close();});
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_D1_DATABASE_ID:'00000000-0000-0000-0000-000000000000',CLOUDFLARE_API_TOKEN:'fixture-not-real'};
  return {db,make:()=>ledger(env,()=>{}),down:v=>offline=v,omitPrimary:()=>primary=false,lose:()=>loseAck=true,updates:()=>updates};
}
test('two relay instances, ownership CAS race, lost ACK, stale writer, availability and restart',async t=>{
  const f=fixture(t),a=f.make(),b=f.make();
  const sealed=await a.init();
  assert.equal(sealed.epoch,1);
  const results=await Promise.allSettled([a.cas(sealed,transition(sealed,'Neon','write_pending')),b.cas(sealed,transition(sealed,'Supabase','source_unavailable'))]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const latest=await a.load();
  assert.equal(latest.epoch,2);
  const sealedAgain={...latest,ready:true,digest:'b'.repeat(64)};
  await a.cas(latest,sealedAgain);
  f.lose();
  const winner=transition(sealedAgain,'Supabase','source_unavailable');
  await assert.rejects(a.cas(sealedAgain,winner));
  assert.deepEqual(await b.load(),winner);
  await assert.rejects(b.cas(sealedAgain,transition(sealedAgain,'Neon','write_pending')));
  f.omitPrimary();
  const updates=f.updates();
  assert.equal((await a.load()).epoch,3);
  assert.ok(f.updates()>updates,'must not accept unverified replica read');
  f.down(true);
  await assert.rejects(a.load());
  await assert.rejects(a.cas(sealedAgain,winner));
  f.down(false);
  assert.equal((await f.make().init()).epoch,3);
});
test('lost witness cannot mint a fresh epoch on an established installation',async t=>{
  const f=fixture(t),a=f.make(),sealed=await a.init();
  await a.cas(sealed,transition(sealed,'Supabase','source_unavailable'));
  assert.equal((await a.load()).epoch,2);
  f.db.exec('DELETE FROM ytmr_writer_v1 WHERE id=1');
  await assert.rejects(a.load());
  await assert.rejects(f.make().init(),'restart must not silently bootstrap a missing witness');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM ytmr_writer_v1').get().n,0);
});
