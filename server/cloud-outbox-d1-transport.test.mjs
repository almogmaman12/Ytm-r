import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes} from 'node:crypto';
import adapter from './cloud-outbox-d1-transport-store.cjs';
import client from './cloud-outbox-d1-transport-client.cjs';
import {createFixture} from './cloud-outbox-d1-transport-worker.mjs';
import outbox from './cloud-outbox.js';
const generation='a'.repeat(64),key='b'.repeat(64),audience='synthetic-outbox-fixture',url='https://fixture.workers.dev/v1/outbox-fixture';
const principal={scope:'a'.repeat(64),owner:'b'.repeat(64)};
const layout={landing:'dashboard',density:'compact',actions:['next'],cards:['music','chrome','calendar','health','pc'].map(id=>({id,show:true,wide:false})),nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
function fixture(t){
  const db=new DatabaseSync(':memory:');db.exec(adapter.OUTBOX_D1_TRANSPORT_SCHEMA);db.prepare('INSERT INTO outbox_marker VALUES (1,?,?)').run(adapter.PURPOSE,generation);
  t.after(()=>db.close());
  let at=1800000000000,calls=0,loseClaim=false,loseNonce=false;
  const binding={withSession(mode){assert.equal(mode,'first-primary');return {prepare(sql){return {bind(...args){return {sql,args};}};},
    async batch(commands){calls++;db.exec('BEGIN IMMEDIATE');let committed=false;
      try{const result=commands.map(c=>({success:true,results:db.prepare(c.sql).all(...c.args)}));db.exec('COMMIT');committed=true;
        if(loseClaim&&commands.some(c=>c.sql.includes("SET status='dispatching'")))throw Error('Synthetic loss after commit');
        if(loseNonce&&commands.some(c=>c.sql.includes('INSERT OR IGNORE INTO outbox_requests')))throw Error('Synthetic nonce loss ACK');
        return result;
      }catch(e){if(!committed)db.exec('ROLLBACK');throw e;}
    }};
  }};
  const env={OUTBOX_FIXTURE_ENABLED:'true',OUTBOX_FIXTURE_DB:binding,OUTBOX_FIXTURE_AUDIENCE:audience,OUTBOX_FIXTURE_KEY:key,OUTBOX_FIXTURE_GENERATION:generation};
  const worker=createFixture(()=>at),fetchImpl=(url,options)=>worker.fetch(new Request(url,options),env);
  const opts={url,audience,generation,key,now:()=>at,budget:{reserve:async()=>true},fetchImpl};
  const store=client.fixtureClient(opts);
  const signed=(body,changes={})=>client.sign({...opts,now:at,body,...changes});
  const op=()=>({id:randomUUID(),expiresAt:at+15*60000,ciphertext:Buffer.from('synthetic-only').toString('base64')});
  return {db,env,worker,store,opts,signed,op,at:()=>at,advance:ms=>at+=ms,calls:()=>calls,loseClaim:v=>loseClaim=v,loseNonce:v=>loseNonce=v,
    direct:r=>worker.fetch(new Request(r.url,r.init),env),rows:()=>db.prepare('SELECT * FROM outbox_operations ORDER BY id').all()};
}
test('anonymous, wrong signatures, generic SQL, bad shape and wrong generation never touch queue DB',async t=>{
  const f=fixture(t);
  for(const request of [
    new Request(url,{method:'POST',headers:{'content-type':'application/json'},body:'{"version":1,"op":"status"}'}),
    new Request('https://fixture.workers.dev/sql',{method:'POST',body:'SELECT 1'}),
    new Request(url,{method:'GET'})
  ])assert.notEqual((await f.worker.fetch(request,f.env)).status,200);
  assert.equal((await f.direct(f.signed({version:1,op:'status'},{key:'c'.repeat(64)}))).status,401);
  assert.equal((await f.direct(f.signed({version:1,op:'status'},{generation:'c'.repeat(64)}))).status,401);
  assert.equal((await f.direct(f.signed({version:1,op:'sql',statement:'SELECT 1'}))).status,400);
  assert.equal((await f.direct(f.signed({version:1,op:'status',extra:true}))).status,400);
  assert.equal((await f.direct(f.signed({version:1,op:'status'},{now:f.at()-91000}))).status,401);
  assert.equal(f.calls(),0);
});
test('durable nonce CAS rejects exact replay, lost nonce ack never dispatches, status is read-only for payloads',async t=>{
  const f=fixture(t),r=f.signed({version:1,op:'status'});
  assert.equal((await f.direct(r)).status,200);
  assert.equal((await f.direct(r)).status,409);
  const payload=f.op();f.loseNonce(true);
  const write=f.signed({version:1,op:'putIfAbsent',row:payload,capacity:2});
  assert.equal((await f.direct(write)).status,503);
  f.loseNonce(false);assert.equal((await f.direct(write)).status,409);assert.equal(f.rows().length,0);
  assert.equal(await f.store.putIfAbsent(payload,f.at(),2),'inserted');
  const rows=f.rows();assert.deepEqual(await f.store.status(),{total:1,queued:1,uncertain:0,unresolved:0,applied:0});
  assert.deepEqual(f.rows(),rows);assert.equal(f.store.durable,false);
});
test('capacity, atomic claim, expected ciphertext, unresolved and acknowledgement through named methods',async t=>{
  const f=fixture(t),a=f.op(),b=f.op();
  assert.equal(await f.store.putIfAbsent(a,f.at(),2),'inserted');
  assert.equal(await f.store.putIfAbsent(a,f.at(),2),'existing');
  assert.equal(await f.store.putIfAbsent(b,f.at(),2),'inserted');
  assert.equal(await f.store.putIfAbsent(f.op(),f.at(),2),'full');
  const claims=await Promise.all([f.store.claim(a.id,f.at(),a.ciphertext),f.store.claim(a.id,f.at(),a.ciphertext)]);
  assert.equal(claims.filter(Boolean).length,1);
  assert.equal(await f.store.settle(a.id,'conflict','d3Jvbmc='),false);
  assert.equal(await f.store.settle(a.id,'conflict',a.ciphertext),true);
  f.advance(61000);
  assert.deepEqual(await f.store.status(),{total:2,queued:1,uncertain:0,unresolved:1,applied:0});
  assert.equal(await f.store.acknowledge(a.id,'conflict',a.ciphertext),true);
  assert.equal(await f.store.putIfAbsent(f.op(),f.at(),2),'inserted');
});
test('lost claim ack is quarantined; relay owner checks and core encryption remain mandatory',async t=>{
  const f=fixture(t);
  assert.throws(()=>outbox.createCloudOutbox({enabled:true,store:f.store}),{code:'unavailable'});
  // Only local SQLite fixtures may simulate an admitted durable store. The
  // actual transport and D1 adapter always report durable:false.
  let owner=false,writes=0;const options={enabled:true,store:{...f.store,durable:true},key:randomBytes(32),now:f.at,
    authorize:async()=>owner,lookupReceipt:async()=>null,applyLayoutOnce:async()=>{writes++;throw Error('must not replay');}};
  const q=outbox.createCloudOutbox(options),cmd={operationId:randomUUID(),expectedVersion:'1',layout};
  await assert.rejects(q.enqueue(cmd,principal,{verifiedNotDispatched:true}),{code:'unauthorized'});
  assert.equal(f.calls(),0);owner=true;
  await q.enqueue(cmd,principal,{verifiedNotDispatched:true});
  assert(!f.rows()[0].ciphertext.includes('dashboard'));
  f.loseClaim(true);await assert.rejects(q.replay(cmd.operationId),/unverified/);f.loseClaim(false);
  const reopened=outbox.createCloudOutbox(options);
  assert.equal((await reopened.replay(cmd.operationId)).status,'uncertain');
  owner=false;f.advance(61000);
  assert.equal((await reopened.reconcile(cmd.operationId)).status,'deferred');
  assert.equal(writes,0);
});
test('rate limit, wrong namespace and client quota rejection fail closed',async t=>{
  const f=fixture(t);
  for(let i=0;i<8;i++)assert.equal((await f.direct(f.signed({version:1,op:'status'}))).status,200);
  assert.equal((await f.direct(f.signed({version:1,op:'status'}))).status,409);
  f.advance(61000);assert.equal((await f.direct(f.signed({version:1,op:'status'}))).status,200);
  f.db.exec('CREATE TABLE ytmr_writer_v1(id INTEGER)');
  assert.equal((await f.direct(f.signed({version:1,op:'status'}))).status,409);
  const before=f.calls(),blocked=client.fixtureClient({...f.opts,budget:{reserve:async()=>false}});
  await assert.rejects(blocked.status(),/unverified/);assert.equal(f.calls(),before);
});

test('exact canonical schema blocks altered constraints, extra indexes/views/triggers and malformed provider table',async t=>{
  const mutations=[
    "CREATE VIEW unexpected AS SELECT status FROM outbox_operations",
    "CREATE VIEW _cf_KV AS SELECT status FROM outbox_operations",
    "CREATE TRIGGER extra AFTER INSERT ON outbox_operations BEGIN SELECT 1; END",
    "CREATE INDEX extra ON outbox_operations(expires_at)",
    "DROP INDEX outbox_history; CREATE INDEX outbox_history ON outbox_operations(expires_at)",
    "DROP INDEX outbox_request_age",
    "ALTER TABLE outbox_marker ADD COLUMN unexpected TEXT",
    "DROP TABLE outbox_operations; CREATE TABLE outbox_operations(id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL,ciphertext TEXT NOT NULL,status TEXT NOT NULL,settled_at INTEGER) STRICT; CREATE INDEX outbox_history ON outbox_operations(status,settled_at,id)",
    "CREATE TABLE _cf_KV (key TEXT PRIMARY KEY,value TEXT) WITHOUT ROWID",
    "CREATE TABLE _cf_KV (keyTEXT PRIMARY KEY,value BLOB) WITHOUT ROWID"
  ];
  for(const ddl of mutations){
    const f=fixture(t);f.db.exec(ddl);
    const r=await f.direct(f.signed({version:1,op:'status'}));assert.notEqual(r.status,200,ddl);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM outbox_requests').get().n,0,ddl);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM outbox_operations').get().n,0,ddl);
  }
});
test('only exact reviewed provider WITHOUT ROWID schema is accepted; overbound active or applied history blocks nonce and payload writes',async t=>{
  const f=fixture(t);f.db.exec('CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID');
  assert.equal((await f.direct(f.signed({version:1,op:'status'}))).status,200);
  const prepared='INSERT INTO outbox_operations(id,expires_at,ciphertext,status) VALUES (?,?,?,?)';
  for(const status of ['queued','applied']){
    const over=fixture(t);for(let i=0;i<129;i++)over.db.prepare(prepared).run(randomUUID(),over.at()+1000,'Zml4dHVyZQ==',status);
    assert.notEqual((await over.direct(over.signed({version:1,op:'status'}))).status,200);
    assert.notEqual((await over.direct(over.signed({version:1,op:'putIfAbsent',row:over.op(),capacity:128}))).status,200);
    assert.equal(over.db.prepare('SELECT count(*) AS n FROM outbox_requests').get().n,0);
    assert.equal(over.db.prepare('SELECT count(*) AS n FROM outbox_operations').get().n,129);
  }
});
