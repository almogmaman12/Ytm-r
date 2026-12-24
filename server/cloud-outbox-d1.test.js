'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID,randomBytes}=require('node:crypto');
const {mkdtempSync,readdirSync,unlinkSync,rmdirSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {d1OutboxStore,OUTBOX_D1_SCHEMA,PURPOSE}=require('./cloud-outbox-d1');
const {createCloudOutbox}=require('./cloud-outbox');
const generation='a'.repeat(64),budget={run:fn=>fn()};
const at=1800000000000;
const layout={landing:'dashboard',density:'compact',actions:['next'],
  cards:['music','chrome','calendar','health','pc'].map(id=>({id,show:true,wide:false})),
  nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const principal={scope:'a'.repeat(64),owner:'b'.repeat(64)};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'ytmr-d1-queue-')),path=join(dir,'fixture.sqlite'),connections=[];
  function open(){const db=new DatabaseSync(path);connections.push(db);db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');return db;}
  const db=open();
  t.after(()=>{for(const c of connections)if(c.isOpen)c.close();for(const name of readdirSync(dir))unlinkSync(join(dir,name));rmdirSync(dir);});
  db.exec(OUTBOX_D1_SCHEMA);
  db.prepare('INSERT INTO outbox_marker VALUES (1,?,?)').run(PURPOSE,generation);
  function bind(connection,lose=()=>false){
    let sessions=0,batches=0;
    return {get sessions(){return sessions;},get batches(){return batches;},
      withSession(mode){assert.equal(mode,'first-primary');sessions++;
        return {prepare(sql){return {bind(...args){return {sql,args};}};},
          async batch(commands){
            batches++;connection.exec('BEGIN IMMEDIATE');
            let committed=false;
            try{const result=commands.map(({sql,args})=>({success:true,results:connection.prepare(sql).all(...args)}));
              connection.exec('COMMIT');committed=true;
              if(lose(commands))throw Error('synthetic D1 commit ACK lost');
              return result;
            }catch(e){if(!committed)connection.exec('ROLLBACK');throw e;}
          }};
      }};
  }
  return {db,open,bind,store:(connection=db,lose)=>d1OutboxStore(bind(connection,lose),{generation,budget,now:()=>at})};
}
const op=()=>({id:randomUUID(),expiresAt:at+1000,ciphertext:'opaque-synthetic'});
test('D1 binding candidate is disabled; exact generation and dedicated schema fail closed',async t=>{
  const f=fixture(t),o=op(),store=f.store();
  assert.equal(store.durable,false);
  assert.throws(()=>createCloudOutbox({enabled:true,store}),{code:'unavailable'});
  assert.equal(await store.putIfAbsent(o,at,128),'inserted');
  const wrong=d1OutboxStore(f.bind(f.db),{generation:'b'.repeat(64),budget});
  await assert.rejects(wrong.putIfAbsent(op(),at,128),/unverified/);
  await assert.rejects(wrong.get(o.id),/unverified/);
  f.db.exec('CREATE TABLE ytmr_writer_v1(id INTEGER)');
  await assert.rejects(store.claim(o.id,at,o.ciphertext),/unverified/);
  assert.equal(f.db.prepare('SELECT status FROM outbox_operations WHERE id=?').get(o.id).status,'queued');
  f.db.exec('DROP TABLE ytmr_writer_v1');
  f.db.exec('DELETE FROM outbox_marker');
  await assert.rejects(store.putIfAbsent(op(),at,128),/unverified/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM outbox_operations').get().n,1);
});
test('D1 local primary binding fixture: atomic CAS, bounded history, unresolved capacity and restart',async t=>{
  const f=fixture(t),a=f.store(),b=f.store(f.open()),o=op();
  const writes=await Promise.all(Array.from({length:16},(_,i)=>(i%2?a:b).putIfAbsent(o,at,128)));
  assert.equal(writes.filter(v=>v==='inserted').length,1);
  assert.equal(writes.filter(v=>v==='existing').length,15);
  const claims=await Promise.all(Array.from({length:16},(_,i)=>(i%2?a:b).claim(o.id,at,o.ciphertext)));
  assert.equal(claims.filter(Boolean).length,1);
  assert.equal(await a.settle(o.id,'uncertain',o.ciphertext),true);
  assert.equal(await b.claim(o.id,at,o.ciphertext),false);
  assert.equal(await b.settle(o.id,'applied','wrong'),false);
  assert.equal(await b.settle(o.id,'conflict',o.ciphertext),true);
  assert.equal(await b.acknowledge(o.id,'expired',o.ciphertext),false);
  let first,last;
  for(let i=0;i<130;i++){
    const row=op();first??=row;last=row;
    assert.equal(await a.putIfAbsent(row,at,2),'inserted');
    assert.equal(await b.claim(row.id,at,row.ciphertext),true);
    assert.equal(await a.settle(row.id,'applied',row.ciphertext),true);
  }
  const count=f.db.prepare("SELECT count(*) AS n FROM outbox_operations WHERE status='applied'").get().n;
  assert.equal(count,128);
  assert.equal((await a.get(o.id)).status,'conflict');
  const queued=op();
  assert.equal(await a.putIfAbsent(queued,at,2),'inserted');
  assert.equal(await a.putIfAbsent(op(),at,2),'full');
  assert.equal(await b.acknowledge(o.id,'conflict',o.ciphertext),true);
  assert.equal(await a.putIfAbsent(op(),at,2),'inserted');
  const reopened=f.store(f.open());
  assert.equal((await reopened.get(queued.id)).status,'queued');
  assert.equal(await reopened.claim(queued.id,queued.expiresAt,queued.ciphertext),false);
});
test('D1 local persistent fixture: lost claim acknowledgment prevents replay; corrupt receipts never settle',async t=>{
  const f=fixture(t);
  let failure='claim',writes=0,proof,correct=false;
  const lost=f.store(f.db,commands=>failure==='claim'&&commands.some(c=>c.sql.includes("SET status='dispatching'")));
  // Only the tested local persistent SQLite fixture is marked durable for the
  // core exercise. The actual D1 adapter always returns durable:false.
  const opts={enabled:true,key:randomBytes(32),now:()=>at,authorize:async()=>true,
    lookupReceipt:async operation=>proof&&operation.operationId===proof.operationId?(correct?proof:{...proof,digest:'0'.repeat(64)}):null,
    applyLayoutOnce:async op=>{
      writes++;proof={operationId:op.operationId,scope:op.scope,owner:op.owner,expectedVersion:op.expectedVersion,digest:op.digest,status:'applied',version:'2'};
      throw Error('synthetic application commit ACK lost');
    }};
  const input={operationId:randomUUID(),expectedVersion:'1',layout};
  const q=createCloudOutbox({...opts,store:{...lost,durable:true}});
  await q.enqueue(input,principal,{verifiedNotDispatched:true});
  await assert.rejects(q.replay(input.operationId),/unverified/);
  failure=false;
  const reopened=createCloudOutbox({...opts,store:{...f.store(f.open()),durable:true}});
  assert.equal((await reopened.replay(input.operationId)).status,'uncertain');
  assert.equal((await reopened.reconcile(input.operationId)).status,'uncertain');
  assert.equal(writes,0);
  const second={...input,operationId:randomUUID()};
  await reopened.enqueue(second,principal,{verifiedNotDispatched:true});
  assert.equal((await reopened.replay(second.operationId)).status,'uncertain');
  assert.equal((await reopened.reconcile(second.operationId)).status,'uncertain');
  correct=true;
  assert.equal((await reopened.reconcile(second.operationId)).status,'applied');
  assert.equal((await reopened.replay(second.operationId)).status,'applied');
  assert.equal(writes,1);
});
