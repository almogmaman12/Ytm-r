'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {inventory,mirror,inspect,provision}=require('./cloud-checkpoints');
const {migration,schemaVersion,statements}=require('./cloud-portable');

let DatabaseSync;
try{({DatabaseSync}=require('node:sqlite'));}catch(e){if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw e;}
const eventTable='ytmr_device_activity_v1';
const metricsTable='ytmr_ops_metrics_v1';
const large='9223372036854775807';
const largeJson='{"n":90071992547409931234567890}';
const key=n=>({id:'event-'+String(n).padStart(3,'0')});
const event=(n,patch={})=>({...key(n),room_key:'room',at_ms:large,data:largeJson,...patch});

function backend(t,provider,{marker=true}={}){
  const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
  t.after(()=>db.close());
  const run=async batch=>{
    db.exec('BEGIN IMMEDIATE');
    try{
      const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));
      db.exec('COMMIT');
      return rows;
    }catch(e){db.exec('ROLLBACK');throw e;}
  };
  const adapter={provider,run};
  adapter.put=(name,row)=>adapter.run([statements(provider,name).upsert(row)]);
  adapter.remove=(name,id)=>adapter.run([statements(provider,name).remove(id)]);
  adapter.get=async(name,id)=>(await adapter.run([statements(provider,name).read(id)]))[0][0];
  adapter.query=async(sql,params=[])=>(await adapter.run([{sql,params}]))[0];
  for(const {sql} of migration(undefined,provider))db.exec(sql);
  if(marker){
    for(const {sql} of provision())db.exec(sql);
  }
  return adapter;
}

async function seal(source,epoch='1',cursor='1000'){
  return {ready:true,epoch,cursor,digest:(await inventory(source)).digest,schema:schemaVersion};
}

const guardBatch=batch=>batch.some(op=>op.sql.startsWith('INSERT INTO ytmr_shadow_checkpoint'));
const confirm=async()=>true;

test('shadow checkpoints resume a partial generation and retain exact rows and deletions', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'turso'),target=backend(t,'d1');
  const sourceEvents=Array.from({length:150},(_,i)=>event(i));
  const obsoleteEvents=Array.from({length:34},(_,i)=>event(i+150));
  await source.run(sourceEvents.map(statements('turso',eventTable).upsert));
  await target.run([...obsoleteEvents,event(0)].map(statements('d1',eventTable).upsert));
  const metric={boot:'boot',day:'2026-04-24',name:'exact',calls:large,errors:'0',ms:'9007199254740993'};
  await source.put(metricsTable,metric);
  const proof=await seal(source,'19','9007199254740993');
  let lost=true;
  const unstable={...target,run:async batch=>{
    const result=await target.run(batch);
    if(lost&&guardBatch(batch)){
      lost=false;
      throw Error('Synthetic committed batch lost acknowledgement');
    }
    return result;
  }};
  await assert.rejects(mirror({source,target:unstable,proof,confirm}),/batch lost acknowledgement/);
  assert.equal((await inspect(target)).manifest.phase,'copying');
  assert.equal((await inventory(target)).count,3,'only the first 32 deletes committed');
  const result=await mirror({source,target,proof,confirm});
  assert.equal(result.tables,18);
  assert.equal(result.removed,2);
  assert.equal(result.inserted,150,'the untouched row was reused');
  assert.equal(result.eligible,false);
  assert.equal((await inventory(target)).digest,proof.digest);
  assert.equal((await inspect(target)).manifest.phase,'verified');
  assert.equal(await target.get(eventTable,key(151)),undefined);
  assert.equal((await target.get(eventTable,key(149))).data,largeJson);
  assert.equal((await target.get(eventTable,key(149))).at_ms,large);
  const {boot,day,name}=metric;
  assert.deepEqual({...await target.get(metricsTable,{boot,day,name})},metric);
  const again=await mirror({source,target,proof,confirm});
  assert.equal(again.batches,0,'an unchanged verified copy performs no writes');
});

test('a competing copy wins one token and rolls back the loser batch', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.put(eventTable,event(1));
  const proof=await seal(source);
  let notify,unblock;
  const reached=new Promise(resolve=>{notify=resolve;});
  const resume=new Promise(resolve=>{unblock=resolve;});
  const delayed={...target,run:async batch=>{
    if(guardBatch(batch)){notify();await resume;}
    return target.run(batch);
  }};
  const first=mirror({source,target:delayed,proof,confirm});
  const rejected=assert.rejects(first,/NOT NULL/);
  await reached;
  try{
    const won=await mirror({source,target,proof,confirm});
    assert.equal(won.eligible,false);
    const checkpoint=await inspect(target);
    unblock();
    await rejected;
    assert.deepEqual(await inspect(target),checkpoint);
    assert.equal((await inventory(target)).count,1);
    assert.equal((await inventory(target)).digest,proof.digest);
  }finally{unblock();}
});

test('an existing checkpoint repairs corruption and rejects stale and conflicting seals', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.put(eventTable,event(1));
  const proof=await seal(source,'3','50');
  await mirror({source,target,proof,confirm});
  await target.put(eventTable,event(1,{data:'{"corrupted":true}'}));
  assert.notEqual((await inventory(target)).digest,proof.digest);
  const repaired=await mirror({source,target,proof,confirm});
  assert.equal(repaired.removed,1);
  assert.equal(repaired.inserted,1);
  assert.equal((await inventory(target)).digest,proof.digest);
  for(const stale of [{...proof,epoch:'2'},{...proof,epoch:'4',cursor:'49'},
    {...proof,digest:'b'.repeat(64)},{...proof,cursor:'51'}]){
    await assert.rejects(mirror({source,target,proof:stale,confirm}),/Stale or conflicting seal/);
  }
  await target.query("UPDATE ytmr_shadow_checkpoint SET manifest='{}'");
  await assert.rejects(mirror({source,target,proof,confirm}),/Invalid shadow checkpoint/);
  await target.query('DELETE FROM ytmr_shadow_checkpoint');
  await assert.rejects(mirror({source,target,proof,confirm}),/Missing shadow checkpoint/);
});

test('budget and seal checks interrupt copying without publishing completion', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'turso'),target=backend(t,'d1');
  await source.run(Array.from({length:70},(_,i)=>statements('turso',eventTable).upsert(event(i))));
  const proof=await seal(source);
  let permits=10;
  await assert.rejects(mirror({source,target,proof,confirm,budget:()=>permits-->0}),/Replica budget reserved/);
  assert.equal((await inspect(target)).token,'new');
  let unchanged=true;
  await assert.rejects(mirror({source,target,proof,confirm:async()=>unchanged,progress:()=>{unchanged=false;}}),/Seal changed/);
  assert.equal((await inspect(target)).manifest.phase,'copying');
  assert.equal((await inventory(target)).count,32);
  const wrong={...proof,epoch:'2',digest:'f'.repeat(64)};
  await assert.rejects(mirror({source,target,proof:wrong,confirm}),/Source mismatch/);
  assert.equal((await inventory(target)).count,32);
  await source.remove(eventTable,key(0));
  const updated=await seal(source,'2','1001');
  await mirror({source,target,proof:updated,confirm});
  assert.equal((await inspect(target)).manifest.phase,'verified');
  assert.equal((await inventory(target)).count,69);
  assert.equal(await target.get(eventTable,key(0)),undefined);
  assert.equal((await inventory(target)).digest,updated.digest);
});

test('equivalent JSON spelling has equal digest and schema drift blocks the copy', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'turso'),target=backend(t,'d1');
  await source.put(eventTable,event(1,{data:'{"b":2.000,"a":9007199254740993}'}));
  await target.put(eventTable,event(1));
  // Actual SQLite rows may have been written through domain SQL rather than
  // the portable upsert, so deliberately introduce an alternate encoding.
  await target.query('UPDATE ytmr_device_activity_v1 SET data=?',['{ "a": 9007199254740993, "b": 2e0 }']);
  const proof=await seal(source);
  assert.equal((await inventory(target)).digest,proof.digest);
  const done=await mirror({source,target,proof,confirm});
  assert.equal(done.inserted,0);
  await target.query('CREATE TABLE YTMR_Future_V2 (id TEXT)');
  await assert.rejects(inventory(target),/Unknown application table/);
  await assert.rejects(mirror({source,target,proof,confirm}),/malformed JSON/);
  await target.query('DROP TABLE YTMR_Future_V2');
  await target.query('CREATE TABLE ytmr_future_v2 (id TEXT)');
  await assert.rejects(inventory(target),/Unknown application table/);
  await assert.rejects(mirror({source,target,proof,confirm}),/malformed JSON/);
  await target.query('DROP TABLE ytmr_future_v2');
  assert.equal((await inventory(target)).digest,proof.digest,'blocked attempts did not change the verified copy');
  await target.query('ALTER TABLE ytmr_device_activity_v1 ADD COLUMN unsupported TEXT');
  await assert.rejects(mirror({source,target,proof,confirm}),/Invalid portable schema/);
});

test('invalid markers, malformed proofs and oversized rows leave the prior copy untouched', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.put(eventTable,event(1));const original=await seal(source);
  for(const proof of [{...original,ready:1},{...original,epoch:'0'},{...original,digest:'no'}]){
    await assert.rejects(mirror({source,target,proof,confirm}),/Unverified source/);
  }
  await target.query("UPDATE ytmr_shadow_checkpoint SET manifest='{\"untrusted\":1}'");
  await assert.rejects(inspect(target),/Invalid shadow checkpoint/);
  await target.query("UPDATE ytmr_shadow_checkpoint SET manifest='{}'");
  await mirror({source,target,proof:original,confirm});
  const checkpoint=await inspect(target);
  await source.put(eventTable,event(1,{data:JSON.stringify('a'.repeat(520000))}));
  const next=await seal(source,'2','1001');
  await assert.rejects(mirror({source,target,proof:next,confirm}),/Row exceeds shadow limit/);
  assert.deepEqual(await inspect(target),checkpoint);
  assert.equal((await inventory(target)).digest,original.digest);
});

test('sealed captured inventory works without live source reads and rejects altered rows', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.put(eventTable,event(1));
  const snapshot=await inventory(source),proof=await seal(source);
  const original=snapshot.rows.get(eventTable).values().next().value;
  const forged=structuredClone(snapshot);
  forged.rows.get(eventTable).values().next().value.value.data='{"forged":true}';
  await assert.rejects(mirror({sourceInventory:forged,target,proof,confirm}),/Invalid captured inventory/);
  assert.equal((await inspect(target)).token,'new');
  // Calling code may mutate its own snapshot when waiting on the target.
  // The copy uses the independently validated clone, not the mutable reference.
  const result=await mirror({sourceInventory:snapshot,target,proof,confirm:async()=>{
    original.value.data='{"tamperedAfterCapture":true}';return true;
  }});
  assert.equal(result.eligible,false);
  assert.equal((await inventory(target)).digest,proof.digest);
});

test('shadow dependency fence rejects FKs that could cascade into unrelated records', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.put(eventTable,event(1));
  await mirror({source,target,proof:await seal(source,'1','1'),confirm});
  const previous=await inspect(target);
  await target.query('CREATE TABLE unrelated(id INTEGER PRIMARY KEY,parent TEXT REFERENCES ytmr_device_activity_v1(id) ON DELETE CASCADE)');
  await target.query('INSERT INTO unrelated VALUES(1,?)',[key(1).id]);
  await source.remove(eventTable,key(1));
  await assert.rejects(mirror({source,target,proof:await seal(source,'2','2'),confirm}));
  assert.equal((await target.query('SELECT count(*) AS n FROM unrelated'))[0].n,1);
  assert.deepEqual(await inspect(target),previous);
  assert.equal((await target.get(eventTable,key(1))).id,key(1).id);
});
test('late inbound dependency is rejected inside the atomic target mutation batch', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.put(eventTable,event(1));await mirror({source,target,proof:await seal(source,'1','1'),confirm});
  const previous=await inspect(target);await source.remove(eventTable,key(1));const proof=await seal(source,'2','2');
  let injected=false;
  const raced={...target,run:async batch=>{
    if(!injected&&guardBatch(batch)){
      injected=true;
      await target.query('CREATE TABLE unrelated(id INTEGER PRIMARY KEY,parent TEXT REFERENCES ytmr_device_activity_v1(id) ON DELETE CASCADE)');
      await target.query('INSERT INTO unrelated VALUES(1,?)',[key(1).id]);
    }
    return target.run(batch);
  }};
  await assert.rejects(mirror({source,target:raced,proof,confirm}));
  assert(injected);assert.equal((await target.query('SELECT COUNT(*) AS n FROM unrelated'))[0].n,1);
  assert.deepEqual(await inspect(target),previous);
});

test('opt-in bulk shadow copying reduces large sync requests, preserving exact values and composite keys', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'turso'),old=backend(t,'d1'),fast=backend(t,'turso');
  const count=1536;
  await source.run(Array.from({length:count},(_,i)=>statements('turso',eventTable).upsert(event(i,{at_ms:i%2?large:'-9223372036854775808'}))));
  const metric=(boot,day,name,calls)=>({boot,day,name,calls,errors:'0',ms:'9007199254740993'});
  const metricRows=[metric('boot','2026-04-24','one',large),metric('boot','2026-04-24','two','1'),metric('boot','2026-04-25','one','2')];
  for(const r of metricRows)await source.put(metricsTable,r);
  const layout='ytmr_phone_layout_v1',shares='ytmr_ai_shares_v1';
  await source.put(layout,{room:'room',layout:largeJson,updated:large,lease_until:'2026-04-24T01:02:03.123456Z'});
  const share=(id,slot,hash)=>({id,room:'room',secret_hash:hash,slot,config:'{}',history:'[]',synced:null,requests:large,bytes:'1',full_requests:'0',change_requests:'0',last_access:null,failures:'0',streak:0,saved_bytes:'0'});
  for(const r of [share('left',1,'hash-left'),share('right',2,'hash-right')])await source.put(shares,r);
  const proof=await seal(source,'2','1000');
  let slowPages=0,fastPages=0;
  const slowInventory=await inventory({...source,run:async ops=>{slowPages++;return source.run(ops);}});
  const fastInventory=await inventory({...source,scanPageSize:512,run:async ops=>{fastPages++;return source.run(ops);}});
  assert.equal(fastInventory.digest,slowInventory.digest);assert.equal(fastPages<slowPages,true);
  await assert.rejects(inventory({...source,scanPageSize:513}),/scan page size/);
  let slowCalls=0,fastCalls=0;
  const legacy=await mirror({sourceInventory:slowInventory,target:{...old,run:async ops=>{slowCalls++;return old.run(ops);}},proof,confirm});
  const grouped=await mirror({sourceInventory:fastInventory,target:{...fast,bulk:true,scanPageSize:512,run:async ops=>{
    fastCalls++;
    assert(Buffer.byteLength(JSON.stringify(ops))<=512000,'bounded exact operation envelope');
    return fast.run(ops);
  }},proof,confirm});
  assert.equal(grouped.digest,legacy.digest);assert.equal(grouped.inserted,legacy.inserted);
  t.diagnostic(JSON.stringify({rows:fastInventory.count,slowScan:slowPages,fastScan:fastPages,slowMutations:legacy.batches,fastMutations:grouped.batches,slowTargetCalls:slowCalls,fastTargetCalls:fastCalls}));
  assert(grouped.batches<legacy.batches/4);assert(fastCalls<slowCalls*.65);
  assert.equal((await inventory(fast)).digest,proof.digest);
  assert.equal((await fast.get(eventTable,key(0))).at_ms,'-9223372036854775808');
  assert.equal((await fast.get(eventTable,key(1))).data,largeJson);
  assert.equal((await fast.get(layout,{room:'room'})).lease_until,'2026-04-24T01:02:03.123456Z');
  // Composite-key removal and unique-value swaps require deleting all
  // divergent rows before the first insertion.
  for(const id of ['left','right'])await source.remove(shares,{id});
  await source.put(shares,share('left',2,'hash-right'));await source.put(shares,share('right',1,'hash-left'));
  await source.remove(metricsTable,{boot:'boot',day:'2026-04-24',name:'one'});
  await source.put(metricsTable,metric('boot','2026-04-24','two',large));
  await source.put(layout,{room:'room',layout:largeJson,updated:large,lease_until:null});
  await source.remove(eventTable,key(0));await source.put(eventTable,event(1,{data:'{"n":90071992547409931234567891}'}));
  const next=await seal(source,'3','1100');
  const updated=await mirror({source,target:{...fast,bulk:true,scanPageSize:512},proof:next,confirm});
  assert.equal(updated.removed,7);assert.equal(updated.inserted,5);assert.equal(updated.digest,next.digest);
  assert.equal((await fast.get(shares,{id:'left'})).slot,2);
  assert.equal((await fast.get(layout,{room:'room'})).lease_until,null);
  assert.equal(await fast.get(metricsTable,{boot:'boot',day:'2026-04-24',name:'one'}),undefined);
  assert.equal((await fast.get(metricsTable,{boot:'boot',day:'2026-04-24',name:'two'})).calls,large);
  assert.equal((await fast.get(eventTable,key(1))).data,'{"n":90071992547409931234567891}');
});

test('bulk lost acknowledgement resumes exact partial generation and stale marker aborts atomically', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'d1'),target=backend(t,'turso');
  await source.run(Array.from({length:1100},(_,i)=>statements('d1',eventTable).upsert(event(i))));
  await target.run(Array.from({length:400},(_,i)=>statements('turso',eventTable).upsert(event(i+2000))));
  const proof=await seal(source,'2','1000');
  let lose=true;
  const unstable={...target,bulk:true,scanPageSize:512,run:async ops=>{
    const result=await target.run(ops);
    if(lose&&guardBatch(ops)){lose=false;throw Error('bulk ACK lost');}
    return result;
  }};
  await assert.rejects(mirror({source,target:unstable,proof,confirm}),/bulk ACK lost/);
  assert.equal((await inspect(target)).manifest.phase,'copying');
  assert.equal((await inventory(target)).count,0,'the bounded grouped delete transaction committed before its ACK was lost');
  const result=await mirror({source,target:{...target,bulk:true,scanPageSize:512},proof,confirm});
  assert.equal(result.removed,0);assert.equal(result.inserted,1100);assert.equal((await inventory(target)).digest,proof.digest);
  await source.put(eventTable,event(100,{data:'{"changed":1}'}));
  const next=await seal(source,'3','1100');
  let notify,resume,blocked=false;
  const entered=new Promise(r=>{notify=r;}),released=new Promise(r=>{resume=r;});
  const delayed={...target,bulk:true,run:async ops=>{
    if(!blocked&&guardBatch(ops)){blocked=true;notify();await released;}
    return target.run(ops);
  }};
  const first=mirror({source,target:delayed,proof:next,confirm});
  const rejected=assert.rejects(first,/NOT NULL/);
  await entered;
  try{
    await mirror({source,target:{...target,bulk:true},proof:next,confirm});
    const won=await inspect(target);resume();await rejected;
    assert.deepEqual(await inspect(target),won);assert.equal((await inventory(target)).digest,next.digest);
  }finally{resume();}
});

test('bulk byte preflight rejects oversize rows before deleting an existing verified generation', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'turso'),target=backend(t,'turso');
  await source.put(eventTable,event(1));
  const first=await seal(source,'2','100');
  await mirror({source,target:{...target,bulk:true},proof:first,confirm});
  await source.remove(eventTable,key(1));
  await source.put(eventTable,event(2,{data:JSON.stringify({large:'x'.repeat(530000)})}));
  const next=await seal(source,'3','101');
  const before=await inspect(target);
  await assert.rejects(mirror({source,target:{...target,bulk:true},proof:next,confirm}),/Row exceeds shadow limit/);
  assert.deepEqual(await inspect(target),before);
  assert.equal((await inventory(target)).digest,first.digest);
});

test('bulk batches split large escaped JSON rows at exact serialized byte envelope', {skip:!DatabaseSync},async t=>{
  const source=backend(t,'turso'),target=backend(t,'turso');
  const text='x'.repeat(125000)+'"\\'.repeat(2000);
  const rows=Array.from({length:7},(_,i)=>event(i,{data:JSON.stringify({text,i,wide:'90071992547409931234567890'})}));
  await source.run(rows.map(statements('turso',eventTable).upsert));
  const proof=await seal(source,'2','100');
  const sizes=[];
  const result=await mirror({source,target:{...target,bulk:true,run:async ops=>{
    if(guardBatch(ops)){
      const bytes=Buffer.byteLength(JSON.stringify(ops));sizes.push(bytes);
      assert(bytes+4096<=512000);
    }
    return target.run(ops);
  }},proof,confirm});
  assert.equal(result.inserted,7);
  assert.equal(result.batches,4,'three bounded mutation batches and final checkpoint');
  assert(sizes.some(n=>n>400000),'fixture approached the actual byte envelope');
  assert.equal((await inventory(target)).digest,proof.digest);
});

test('checkpoint schema drift cannot bypass a stale-token rollback', {skip:!DatabaseSync},async t=>{
  for(const provider of ['d1','turso']){
    const source=backend(t,'d1'),target=backend(t,provider);
    await source.put(eventTable,event(1));
    const proof=await seal(source),run=target.run;
    let raced=false;
    target.run=async batch=>{
      if(!raced&&guardBatch(batch)){
        raced=true;
        await target.query('DROP TABLE ytmr_shadow_checkpoint');
        await target.query('CREATE TABLE ytmr_shadow_checkpoint (id INTEGER PRIMARY KEY CHECK(id=1),token TEXT,manifest TEXT NOT NULL)');
        await target.query("INSERT INTO ytmr_shadow_checkpoint VALUES(1,'changed','{}')");
      }
      return run(batch);
    };
    await assert.rejects(mirror({source,target,proof,confirm}));
    assert.equal(raced,true);
    assert.equal(await target.get(eventTable,key(1)),undefined);
    assert.equal((await target.query('SELECT token FROM ytmr_shadow_checkpoint'))[0].token,'changed');
  }
});
