'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID,randomBytes}=require('node:crypto');
const {mkdtempSync,readdirSync,unlinkSync,rmdirSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {tursoOutboxStore,createTursoOutbox,OUTBOX_TURSO_SCHEMA,PURPOSE}=require('./cloud-outbox-turso');
const {createCloudOutbox}=require('./cloud-outbox');
const generation='a'.repeat(64),budget={reserve:async cost=>cost.rowsRead===8192&&cost.rowsWritten===16&&cost.requests===1};
const at=1800000000000;
const layout={landing:'dashboard',density:'compact',actions:['next'],
  cards:['music','chrome','calendar','health','pc'].map(id=>({id,show:true,wide:false})),
  nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const principal={scope:'a'.repeat(64),owner:'b'.repeat(64)};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'ytmr-turso-queue-')),path=join(dir,'fixture.sqlite'),connections=[];
  function open(){const db=new DatabaseSync(path);connections.push(db);db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');return db;}
  const db=open();
  t.after(()=>{for(const c of connections)if(c.isOpen)c.close();for(const name of readdirSync(dir))unlinkSync(join(dir,name));rmdirSync(dir);});
  db.exec(OUTBOX_TURSO_SCHEMA);
  db.prepare('INSERT INTO outbox_marker VALUES (1,?,?)').run(PURPOSE,generation);
  function bind(connection,lose=()=>false){
    function passed(condition,results,errors){
      if(!condition)return true;
      if(condition.type==='not')return !passed(condition.cond,results,errors);
      assert.equal(condition.type,'ok');return !!results[condition.step]&&!errors[condition.step];
    }
    return async ({steps})=>{
      const step_results=[],step_errors=[];
      for(const {condition,stmt} of steps){
        if(!passed(condition,step_results,step_errors)){step_results.push(null);step_errors.push(null);continue;}
        try{
          const args=(stmt.args||[]).map(arg=>arg.type==='integer'?BigInt(arg.value):arg.type==='null'?null:arg.value);
          const query=connection.prepare(stmt.sql);query.setReadBigInts(true);
          const rows=query.all(...args),cols=query.columns().map(({name})=>({name}));
          step_results.push({cols,rows:rows.map(row=>cols.map(({name})=>{
            const value=row[name];return value===null?{type:'null'}:typeof value==='bigint'?{type:'integer',value:String(value)}:{type:'text',value};
          }))});step_errors.push(null);
        }catch(e){step_results.push(null);step_errors.push({message:e.message});}
      }
      if(lose(steps.map(s=>s.stmt)))throw Error('synthetic Turso commit ACK lost');
      return {step_results,step_errors};
    };
  }
  return {db,open,bind,store:(connection=db,lose)=>tursoOutboxStore(bind(connection,lose),{generation,budget,now:()=>at})};
}
const op=()=>({id:randomUUID(),expiresAt:at+1000,ciphertext:'opaque-synthetic'});
test('Turso Hrana candidate is disabled; exact generation and dedicated schema fail closed',async t=>{
  const f=fixture(t),o=op(),store=f.store();
  assert.equal(store.durable,false);
  assert.throws(()=>createCloudOutbox({enabled:true,store}),{code:'unavailable'});
  assert.equal(await store.putIfAbsent(o,at,128),'inserted');
  const wrong=tursoOutboxStore(f.bind(f.db),{generation:'b'.repeat(64),budget});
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
test('Turso local primary Hrana fixture: atomic CAS, bounded history, unresolved capacity and restart',async t=>{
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
test('Turso local persistent fixture: lost claim acknowledgment prevents replay; corrupt receipts never settle',async t=>{
  const f=fixture(t);
  let failure='claim',writes=0,proof,correct=false;
  const lost=f.store(f.db,commands=>failure==='claim'&&commands.some(c=>c.sql.includes("SET status='dispatching'")));
  // Only the tested local persistent SQLite fixture is marked durable for the
  // core exercise. The actual Turso adapter always returns durable:false.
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

test('remote factory uses distinct scoped endpoint, private bounded Hrana and quota gate',async t=>{
  const f=fixture(t),env={
    TURSO_QUEUE_DATABASE_URL:'libsql://queue-fixture.turso.io',TURSO_DATABASE_URL:'libsql://live-fixture.turso.io',
    TURSO_QUEUE_AUTH_TOKEN:'synthetic-queue-token',TURSO_AUTH_TOKEN:'synthetic-live-token',TURSO_QUEUE_GENERATION:generation
  };
  assert.throws(()=>createTursoOutbox({env:{...env,TURSO_QUEUE_DATABASE_URL:env.TURSO_DATABASE_URL},budget}),/unavailable/);
  assert.throws(()=>createTursoOutbox({env:{...env,TURSO_QUEUE_AUTH_TOKEN:env.TURSO_AUTH_TOKEN},budget}),/unavailable/);
  let calls=0,oversize=false;
  const transport=f.bind(f.db),fetchImpl=async(url,request)=>{
    calls++;assert.equal(url,'https://queue-fixture.turso.io/v2/pipeline');
    assert.equal(request.redirect,'error');assert.equal(request.headers.Authorization,'Bearer synthetic-queue-token');
    const {requests}=JSON.parse(request.body);
    assert.deepEqual(requests.map(r=>r.type),['batch','close']);
    assert.equal(requests[0].batch.steps[0].stmt.sql,'BEGIN IMMEDIATE');
    if(oversize)return new Response('x'.repeat(65537),{status:200});
    const result=await transport(requests[0].batch);
    return new Response(JSON.stringify({results:[{type:'ok',response:{type:'batch',result}},{type:'ok',response:{type:'close'}}]}),{status:200});
  };
  const blocked=createTursoOutbox({env,budget:{reserve:async()=>false},fetchImpl});
  await assert.rejects(blocked.putIfAbsent(op(),at,128),/unverified/);assert.equal(calls,0);
  const store=createTursoOutbox({env,budget,now:()=>at,fetchImpl}),row=op();
  assert.equal(store.durable,false);assert.equal(await store.putIfAbsent(row,at,128),'inserted');
  assert.equal((await store.get(row.id)).ciphertext,row.ciphertext);
  oversize=true;await assert.rejects(store.get(row.id),/unverified/);
});
