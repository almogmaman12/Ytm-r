'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createCloudOutbox,sqliteOutboxStore,OUTBOX_SCHEMA,TTL_MS}=require('./cloud-outbox');

const layout={landing:'dashboard',density:'compact',actions:['next'],
  cards:['music','chrome','calendar','health','pc'].map(id=>({id,show:true,wide:false})),
  nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const principal={scope:'a'.repeat(64),owner:'b'.repeat(64)};
const unsent={verifiedNotDispatched:true};

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmr-outbox-'));
  const filename=path.join(dir,'outbox.sqlite');
  const connections=[];
  const connect=()=>{
    const db=new DatabaseSync(filename);
    connections.push(db);
    return db;
  };
  const db=connect();
  assert.throws(()=>sqliteOutboxStore(db,{persistentVolume:true}),{code:'unavailable'});
  db.exec(OUTBOX_SCHEMA);
  const store=sqliteOutboxStore(db,{persistentVolume:true});
  t.after(()=>{
    for(const connection of connections)if(connection.isOpen!==false)connection.close();
    for(const file of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,file));
    fs.rmdirSync(dir);
  });
  let at=1800000000000;
  const options={enabled:true,store,key:randomBytes(32),now:()=>at,authorize:async()=>true,lookupReceipt:async()=>null};
  return {db,store,connect,options,advance:amount=>{at+=amount;}};
}

function example(expectedVersion='9007199254740993'){
  return {operationId:randomUUID(),expectedVersion,layout};
}

function receipt(operation,status='applied',version='9007199254740994'){
  const {operationId,scope,owner,expectedVersion,digest}=operation;
  return {operationId,scope,owner,expectedVersion,digest,status,version};
}

test('disabled by default and no acknowledgement on ephemeral or unconfirmed persistence',async t=>{
  assert.deepEqual(createCloudOutbox(),{enabled:false});
  const memory=new DatabaseSync(':memory:');
  try{assert.throws(()=>sqliteOutboxStore(memory,{persistentVolume:true}),{code:'unavailable'});}
  finally{memory.close();}
  const {options,store}=fixture(t);
  const input=example();
  const applyLayoutOnce=async()=>assert.fail('enqueue cannot send');
  assert.throws(()=>createCloudOutbox({...options,store:{...store,durable:false},applyLayoutOnce}),{code:'unavailable'});
  const unknown=createCloudOutbox({...options,applyLayoutOnce,store:{...store,putIfAbsent:async(...args)=>{
    await store.putIfAbsent(...args);
    throw Error('commit response lost');
  }}});
  await assert.rejects(unknown.enqueue(input,principal,unsent),/commit response lost/);
  const noReadback=createCloudOutbox({...options,applyLayoutOnce,store:{...store,get:async()=>null}});
  await assert.rejects(noReadback.enqueue(input,principal,unsent),{code:'persistence_uncertain'});
  const verified=createCloudOutbox({...options,applyLayoutOnce});
  await assert.rejects(verified.enqueue(input,principal),{code:'dispatch_uncertain'});
  assert.equal((await verified.enqueue(input,principal,unsent)).durable,true);
});

test('encrypted atomic enqueue is idempotent, bound to the owner and recoverable after restart',async t=>{
  const {db,store,connect,options}=fixture(t);
  const applyLayoutOnce=async()=>assert.fail('enqueue cannot send');
  const queue=createCloudOutbox({...options,applyLayoutOnce});
  const input={...example(),layout:{...layout,token:'never-store-token'}};
  const first=await queue.enqueue(input,principal,unsent);
  assert.equal(first.status,'queued');
  assert.equal(first.durable,true);
  const raw=await store.get(first.operationId);
  const storedBytes=Buffer.from(raw.ciphertext,'base64').toString();
  assert(!storedBytes.includes('dashboard'));
  assert(!storedBytes.includes('never-store-token'));
  assert(!storedBytes.includes(principal.scope));
  assert(!storedBytes.includes(principal.owner));
  await assert.rejects(queue.enqueue({...input,key:'forbidden'},principal,unsent),{code:'invalid_operation'});
  await assert.rejects(queue.enqueue({...input,expectedVersion:123},principal,unsent),{code:'invalid_operation'});
  await assert.rejects(queue.enqueue({...input,operationId:'not-a-uuid'},principal,unsent),{code:'invalid_operation'});
  db.close();
  const resumed=createCloudOutbox({...options,store:sqliteOutboxStore(connect(),{persistentVolume:true}),applyLayoutOnce});
  assert.deepEqual(await resumed.enqueue(input,principal,unsent),first);
  await assert.rejects(resumed.enqueue({...input,expectedVersion:'4'},principal,unsent),{code:'operation_conflict'});
  await assert.rejects(resumed.enqueue(input,{...principal,owner:'c'.repeat(64)},unsent),{code:'operation_conflict'});
});

test('concurrent replay performs one atomic layout CAS and keeps a receipt with exact integer versions',async t=>{
  const {db,connect,options}=fixture(t);
  db.exec(`CREATE TABLE layouts(scope TEXT PRIMARY KEY,version INTEGER NOT NULL,value TEXT NOT NULL);
    CREATE TABLE receipts(id TEXT PRIMARY KEY,payload TEXT NOT NULL)`);
  db.prepare('INSERT INTO layouts VALUES (?,CAST(? AS INTEGER),?)').run(principal.scope,'9007199254740993','{}');
  let calls=0;
  async function applyLayoutOnce(operation){
    calls++;
    db.exec('BEGIN IMMEDIATE');
    try{
      const previous=db.prepare('SELECT payload FROM receipts WHERE id=?').get(operation.operationId);
      if(previous){db.exec('COMMIT');return JSON.parse(previous.payload);}
      const changed=db.prepare('UPDATE layouts SET version=version+1,value=? WHERE scope=? AND CAST(version AS TEXT)=? RETURNING CAST(version AS TEXT) AS version')
        .get(JSON.stringify(operation.layout),operation.scope,operation.expectedVersion);
      const proof=receipt(operation,changed?'applied':'conflict',changed?.version);
      db.prepare('INSERT INTO receipts VALUES (?,?)').run(operation.operationId,JSON.stringify(proof));
      db.exec('COMMIT');
      return proof;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  const lookupReceipt=async operation=>JSON.parse(db.prepare('SELECT payload FROM receipts WHERE id=?').get(operation.operationId)?.payload||'null');
  const queue=createCloudOutbox({...options,applyLayoutOnce,lookupReceipt});
  const concurrent=createCloudOutbox({...options,store:sqliteOutboxStore(connect(),{persistentVolume:true}),applyLayoutOnce,lookupReceipt});
  const input=example();
  await queue.enqueue(input,principal,unsent);
  const results=await Promise.all([queue.replay(input.operationId),concurrent.replay(input.operationId)]);
  assert(results.some(result=>result.status==='applied'));
  assert.equal(calls,1);
  assert.equal((await concurrent.replay(input.operationId)).status,'applied');
  assert.equal(db.prepare('SELECT CAST(version AS TEXT) AS version FROM layouts').get().version,'9007199254740994');
  const stale=example();
  await queue.enqueue(stale,principal,unsent);
  assert.equal((await concurrent.replay(stale.operationId)).status,'conflict');
  assert.equal(db.prepare('SELECT CAST(version AS TEXT) AS version FROM layouts').get().version,'9007199254740994');
});

test('a lost send acknowledgement remains quarantined until a read-only receipt check',async t=>{
  const {store,options}=fixture(t);
  let proof,calls=0;
  const queue=createCloudOutbox({...options,applyLayoutOnce:async operation=>{
    calls++;
    proof=receipt(operation);
    throw Error('application commit response lost');
  }});
  const input=example();
  await queue.enqueue(input,principal,unsent);
  assert.equal((await queue.replay(input.operationId)).status,'uncertain');
  const wrongDigest=createCloudOutbox({...options,applyLayoutOnce:async()=>assert.fail('must not replay'),
    lookupReceipt:async()=>({...proof,digest:'0'.repeat(64)})});
  assert.equal((await wrongDigest.reconcile(input.operationId)).status,'uncertain');
  const restarted=createCloudOutbox({...options,applyLayoutOnce:async()=>assert.fail('ambiguous send cannot replay'),lookupReceipt:async()=>proof});
  assert.equal((await restarted.replay(input.operationId)).status,'uncertain');
  assert.equal((await restarted.reconcile(input.operationId)).status,'applied');
  assert.equal(calls,1);
  const another=example();
  const unknownClaim=createCloudOutbox({...options,store:{...store,claim:async(...args)=>{
    await store.claim(...args);
    throw Error('claim response lost');
  }},applyLayoutOnce:async()=>assert.fail('unconfirmed claim cannot dispatch')});
  await unknownClaim.enqueue(another,principal,unsent);
  await assert.rejects(unknownClaim.replay(another.operationId),/claim response lost/);
  assert.equal((await restarted.replay(another.operationId)).status,'uncertain');
  assert.equal((await restarted.reconcile(another.operationId)).status,'uncertain');
});

test('expired, revoked and altered operations cannot reach the layout adapter',async t=>{
  const {db,options,advance}=fixture(t);
  let authorized=true;
  const queue=createCloudOutbox({...options,authorize:async()=>authorized,applyLayoutOnce:async()=>assert.fail('must not dispatch')});
  const revoked=example(),expired=example(),tampered=example();
  for(const input of [revoked,expired,tampered])await queue.enqueue(input,principal,unsent);
  authorized=false;
  assert.equal((await queue.replay(revoked.operationId)).status,'revoked');
  await assert.rejects(queue.enqueue(example(),principal,unsent),{code:'unauthorized'});
  authorized=true;
  db.prepare('UPDATE ytmr_outbox_v1 SET expires_at=expires_at+1 WHERE id=?').run(tampered.operationId);
  await assert.rejects(queue.replay(tampered.operationId),{code:'invalid_record'});
  advance(TTL_MS);
  assert.equal((await queue.replay(expired.operationId)).status,'expired');
});

test('outbox capacity is transactional and authority uncertainty leaves queued operations intact',async t=>{
  const {db,options}=fixture(t);
  const queue=createCloudOutbox({...options,authorize:async(_owner,phase)=>phase==='enqueue'?true:null,
    applyLayoutOnce:async()=>assert.fail('uncertain authorization cannot dispatch')});
  const commands=Array.from({length:129},()=>example());
  const accepted=await Promise.allSettled(commands.map(command=>queue.enqueue(command,principal,unsent)));
  assert.equal(accepted.filter(result=>result.status==='fulfilled').length,128);
  assert.equal(accepted.filter(result=>result.status==='rejected')[0].reason.code,'capacity');
  assert.equal(db.prepare('SELECT count(*) AS total FROM ytmr_outbox_v1').get().total,128);
  const chosen=accepted.find(result=>result.status==='fulfilled').value;
  assert.equal((await queue.replay(chosen.operationId)).status,'deferred');
  assert.equal(db.prepare('SELECT status FROM ytmr_outbox_v1 WHERE id=?').get(chosen.operationId).status,'queued');
});

test('PostgreSQL layout replay commits the receipt and revision together, preserves wide revisions and rejects stale versions',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const pg=new PGlite();
  t.after(()=>pg.close());
  const read=async (sql,p)=>(await pg.query(sql,p)).rows;
  await require('./calendar-neon').createCalendarCloud(read).init();
  await require('./phone-layout').createPhoneLayoutStore(read,{leases:true}).init();
  const original=example();
  await read("INSERT INTO ytmr_phone_layout_v1(room,layout,updated) VALUES ($1,'{}',$2)",[principal.scope,original.expectedVersion]);
  const {options}=fixture(t);
  options.now=Date.now;
  let deny=false,failInsert=false;
  const adapter=require('./cloud-receipts').layoutReceipts({read,
    authorizeLocked:async()=>!deny,
    fenced:fn=>pg.transaction(tx=>fn(async(sql,p)=>{
      if(failInsert&&sql.startsWith('INSERT INTO ytmr_private_config'))throw Error('lost storage');
      return (await tx.query(sql,p)).rows;
    }))
  });
  const queue=createCloudOutbox({...options,...adapter});
  const run=async op=>{
    await queue.enqueue(op,principal,unsent);
    return (await queue.replay(op.operationId)).status;
  };
  failInsert=true;
  assert.equal(await run(example()),'uncertain');
  assert.equal((await read('SELECT updated::text AS rev FROM ytmr_phone_layout_v1'))[0].rev,original.expectedVersion);
  failInsert=false;
  assert.equal(await run(original),'applied');
  assert.equal((await queue.replay(original.operationId)).status,'applied');
  assert.equal((await read('SELECT updated::text AS rev FROM ytmr_phone_layout_v1'))[0].rev,'9007199254740994');
  assert.equal(await run(example()),'conflict');
  deny=true;
  assert.equal(await run(example()),'revoked');
});

test('completed intent remains deduplicated after original expiry and retained queue pruning',async t=>{
  const {db,options,advance}=fixture(t);
  let calls=0,proof;
  const lookupReceipt=async operation=>operation.operationId===proof?.operationId?proof:null;
  const queue=createCloudOutbox({...options,lookupReceipt,applyLayoutOnce:async operation=>{calls++;proof=receipt(operation);return proof;}});
  const initial=example(),unfinished=example();
  await queue.enqueue(initial,principal,unsent);
  await queue.enqueue(unfinished,principal,unsent);
  assert.equal((await queue.replay(initial.operationId)).status,'applied');
  advance(8*86400000);
  // Store may prune only successful rows; unresolved queued records remain.
  await queue.enqueue(example(),principal,unsent);
  assert.equal(db.prepare('SELECT status FROM ytmr_outbox_v1 WHERE id=?').get(unfinished.operationId).status,'queued');
  assert.equal((await queue.enqueue(initial,principal,unsent)).status,'applied');
  await assert.rejects(queue.enqueue({...initial,expectedVersion:'4'},principal,unsent),{code:'unverified_receipt'});
  assert.equal(calls,1);
});

test('terminal and uncertain lookup require a fresh owner authorization',async t=>{
  const {options}=fixture(t);
  let allowed=true,proof,lookups=0;
  const queue=createCloudOutbox({...options,authorize:async()=>allowed,
    lookupReceipt:async()=>{lookups++;return proof;},applyLayoutOnce:async operation=>{proof=receipt(operation);return proof;}});
  const command=example();
  await queue.enqueue(command,principal,unsent);
  assert.equal((await queue.replay(command.operationId)).status,'applied');
  const before=lookups;
  allowed=false;
  assert.equal((await queue.replay(command.operationId)).status,'deferred');
  assert.equal((await queue.reconcile(command.operationId)).status,'deferred');
  assert.equal(lookups,before);
  await assert.rejects(queue.enqueue(command,principal,unsent),{code:'unauthorized'});
});

test('Redis candidate remains non-durable and rejects malformed transport replies',async ()=>{
  const {redisOutboxStore}=require('./cloud-outbox-redis');
  const id=randomUUID();
  let value,queries=[];
  const store=redisOutboxStore({env:{UPSTASH_REDIS_REST_URL:'https://fixture.upstash.io',UPSTASH_REDIS_REST_TOKEN:'synthetic'},
    budget:{configured:true,run:fn=>fn()},fetchImpl:async(url,request)=>{
      assert.equal(url,'https://fixture.upstash.io');
      queries.push(JSON.parse(request.body));
      return {ok:true,json:async()=>({result:value})};
    }});
  assert.equal(store.durable,false);
  value='unexpected';
  await assert.rejects(store.putIfAbsent({id,expiresAt:1800000000000,ciphertext:'fixture'},0,128),/response invalid/);
  value=2;
  await assert.rejects(store.claim(id,0,'fixture'),/response invalid/);
  await assert.rejects(store.get(id),/corrupt/);
  value=JSON.stringify({id,expiresAt:1800000000000,ciphertext:'fixture',status:'unknown'});
  await assert.rejects(store.get(id),/corrupt/);
  assert(queries.every(q=>q[0]==='EVAL'&&q[2]==='1'&&q[3]==='ytmr:outbox:v1'&&q[1].includes("schema")));
});

test('owner may acknowledge only a matching verified nonapplied receipt, freeing unresolved capacity',async t=>{
  const {options,store}=fixture(t);
  const receipts=new Map();let consent=true,lookupAvailable=true;
  const queue=createCloudOutbox({...options,
    authorize:async()=>consent,
    lookupReceipt:async op=>lookupAvailable?receipts.get(op.operationId):null,
    applyLayoutOnce:async op=>{const proof=receipt(op,'conflict');receipts.set(op.operationId,proof);return proof;}});
  const cmd=example();await queue.enqueue(cmd,principal,unsent);
  assert.equal((await queue.acknowledgeResolved(cmd.operationId,principal,{confirmed:true})).status,'not_resolved');
  assert.equal((await queue.replay(cmd.operationId)).status,'conflict');
  await assert.rejects(queue.acknowledgeResolved(cmd.operationId,principal),{code:'unauthorized'});
  await assert.rejects(queue.acknowledgeResolved(cmd.operationId,{...principal,owner:'c'.repeat(64)},{confirmed:true}),{code:'unauthorized'});
  consent=false;await assert.rejects(queue.acknowledgeResolved(cmd.operationId,principal,{confirmed:true}),{code:'unauthorized'});
  consent=true;lookupAvailable=false;
  assert.equal((await queue.acknowledgeResolved(cmd.operationId,principal,{confirmed:true})).status,'uncertain');
  assert.equal((await store.get(cmd.operationId)).status,'conflict');
  lookupAvailable=true;
  assert.equal((await queue.acknowledgeResolved(cmd.operationId,principal,{confirmed:true})).status,'acknowledged');
  assert.equal(await store.get(cmd.operationId),undefined);
  assert.equal((await queue.enqueue(cmd,principal,unsent)).status,'conflict');
});

test('bounded restart sweep reconciles independently verified durable receipts without redispatch or disclosure',async t=>{
  const {db,store,connect,options}=fixture(t);let sends=0;
  db.exec('CREATE TABLE synthetic_receipts(id TEXT PRIMARY KEY,payload TEXT NOT NULL)');
  const other={scope:'c'.repeat(64),owner:'d'.repeat(64)};
  const [applied,unknown,foreign,corrupt,queued]=Array.from({length:5},()=>example());
  const q=createCloudOutbox({...options,applyLayoutOnce:async op=>{
    sends++;
    if([applied.operationId,foreign.operationId].includes(op.operationId)){
      db.prepare('INSERT INTO synthetic_receipts VALUES (?,?)').run(op.operationId,JSON.stringify(receipt(op)));
    }
    throw Error('application outcome uncertain');
  }});
  for(const input of [applied,unknown,corrupt,queued])await q.enqueue(input,principal,unsent);
  await q.enqueue(foreign,other,unsent);
  for(const input of [applied,unknown,foreign,corrupt])assert.equal((await q.replay(input.operationId)).status,'uncertain');
  db.prepare('UPDATE ytmr_outbox_v1 SET ciphertext=? WHERE id=?').run('tampered',corrupt.operationId);
  db.close();
  const reopenedDb=connect();
  const reopened=sqliteOutboxStore(reopenedDb,{persistentVolume:true});
  let authorizations=0,lookups=0,lists=0;
  const recovered=createCloudOutbox({...options,store:{...reopened,listUncertainIds:async()=>{lists++;return reopened.listUncertainIds();}},
    authorize:async(p,phase)=>{assert.equal(phase,'reconcile');authorizations++;return p.owner===principal.owner;},
    lookupReceipt:async op=>{lookups++;return JSON.parse(reopenedDb.prepare('SELECT payload FROM synthetic_receipts WHERE id=?').get(op.operationId)?.payload||'null');},
    applyLayoutOnce:async()=>assert.fail('sweep must never dispatch')});
  const first=recovered.reconcileUncertain(),second=recovered.reconcileUncertain();assert.equal(first,second);
  const result=await first;
  assert.deepEqual(result,{scanned:4,confirmed:1,deferred:1,uncertain:1,invalid:1});
  assert.equal(lists,1);assert.equal(authorizations,3);assert.equal(lookups,2);assert.equal(sends,4);
  assert.equal((await reopened.get(applied.operationId)).status,'applied');
  assert.equal((await reopened.get(unknown.operationId)).status,'uncertain');
  assert.equal((await reopened.get(foreign.operationId)).status,'uncertain');
  assert.equal((await reopened.get(corrupt.operationId)).status,'uncertain');
  assert.equal((await reopened.get(queued.operationId)).status,'queued');
  assert(!JSON.stringify(result).includes(applied.operationId));assert(!JSON.stringify(result).includes(principal.owner));
  assert.deepEqual(await recovered.reconcileUncertain(),{scanned:3,confirmed:0,deferred:1,uncertain:1,invalid:1});
});

test('bounded restart sweep rejects unavailable, over-capacity, duplicate, malformed inventories before processing',async t=>{
  const {options,store}=fixture(t);const id=randomUUID();const bad=()=>assert.fail('must not process malformed inventory');
  for(const list of [undefined,async()=>null,async()=>[id,id],async()=>['bad-uuid'],async()=>Array.from({length:129},()=>randomUUID()),async()=>{throw Error('store offline');}]){
    const q=createCloudOutbox({...options,store:{...store,listUncertainIds:list},authorize:bad,lookupReceipt:bad,applyLayoutOnce:bad});
    await assert.rejects(q.reconcileUncertain());
  }
  const empty=createCloudOutbox({...options,store:{...store,listUncertainIds:async()=>[]},applyLayoutOnce:bad});
  assert.deepEqual(await empty.reconcileUncertain(),{scanned:0,confirmed:0,deferred:0,uncertain:0,invalid:0});
});

test('persistent SQLite uncertain enumeration refuses overflow and excludes non-uncertain states',async t=>{
  const {db,store}=fixture(t);const insert=db.prepare('INSERT INTO ytmr_outbox_v1 VALUES (?,?,?,?)');
  insert.run(randomUUID(),1,'x','queued');assert.deepEqual(await store.listUncertainIds(),[]);
  for(let i=0;i<129;i++)insert.run(randomUUID(),1,'x','uncertain');
  await assert.rejects(store.listUncertainIds(),{code:'invalid_record'});
});
