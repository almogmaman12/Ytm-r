'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {endpoint,schemaOf,guard,copy}=require('./cloud-postgres');
const {createPgIndependentAcceptor}=require('./cloud-pg-independent-acceptor');
const h=x=>x.repeat(64);
const identity={version:1,namespace:h('a'),generation:h('b'),membershipDigest:h('c'),pinDigest:h('d'),slot:h('e'),provider:'Supabase',domain:'Supabase',voterId:h('1')};
const empty=JSON.stringify({slot:identity.slot,domain:identity.domain,voterId:identity.voterId,promise:null,accepted:null});
const ballot=(round,proposer='2')=>({round:String(round),proposer:h(proposer)});
const value='canonical-encrypted-candidate',other='different-encrypted-candidate';
async function database(){
 const db=new PGlite(); await db.exec('CREATE SCHEMA ytmr_live; CREATE SCHEMA ytmr_coordination_private; CREATE TABLE ytmr_coordination_private.acceptor_state(slot TEXT PRIMARY KEY,identity_raw TEXT NOT NULL,state_raw TEXT NOT NULL);');
 await db.query('INSERT INTO ytmr_coordination_private.acceptor_state VALUES($1,$2,$3)',[identity.slot,JSON.stringify(identity),empty]);
 let lose=false,tail=Promise.resolve(),queries=[];
 const pgPool={async connect(){
  let release;const wait=tail;tail=new Promise(r=>{release=r;});await wait;
  return {async query(sql,params){
   queries.push(sql);
   // PGlite executes the real PostgreSQL statements; the endpoint's
   // multi-statement transaction prologue uses exec instead of query.
   if(sql.startsWith('BEGIN;')){await db.exec(sql);return {rows:[]};}
   const r=await db.query(sql,params);
   if(sql==='COMMIT'&&lose){lose=false;throw Error('Synthetic post-COMMIT disconnect');}
   return r;
  },release};
 }};
 const ep=endpoint('Supabase',pgPool,()=>{},null,{existing:true});
 let verified=true;
 const make=(floor=empty,ext={})=>createPgIndependentAcceptor({endpoint:ep,identity,retainedStateRaw:floor,verifyIndependentFloor:async p=>verified&&p.identity.voterId===identity.voterId,validateCandidate:v=>[value,other].includes(v),...ext});
 return {db,ep,make,queries,initLegacy:()=>endpoint('Supabase',pgPool,()=>{},null).init(),lose(){lose=true;},deny(){verified=false;},close:()=>db.close()};
}
test('real local PostgreSQL native prepare/accept, duplicate and monotonic vote; no authority granted',async()=>{
 const f=await database();try{
  const a=f.make();assert.equal(await a.read(),empty);
  assert.equal(JSON.parse(await a.prepare(ballot(1))).promise.round,'1');
  const got=await a.accept(ballot(1),value);assert.equal(JSON.parse(got).accepted.value,value);
  assert.equal(await a.accept(ballot(1),value),got);
  const count=f.queries.filter(x=>x.startsWith('UPDATE')).length;
  assert.equal(await a.prepare(ballot(1,'1')),null);assert.equal(f.queries.filter(x=>x.startsWith('UPDATE')).length,count);
  assert.equal(JSON.parse(await a.prepare(ballot(2))).accepted.value,value);
  assert.equal(await a.accept(ballot(1),value),null);
  await a.accept(ballot(2),value);
  assert.equal(a.authorityGranted,false);assert.equal(a.productionEligible,false);assert.equal(a.applicationAck,false);
  assert(f.queries.some(x=>x.endsWith(' FOR UPDATE')));assert(f.queries.includes("SET LOCAL synchronous_commit='on'"));
  assert(!f.queries.some(x=>/^CREATE|^INSERT|^DELETE|^TRUNCATE/.test(x)));
 }finally{await f.close();}
});
test('real PostgreSQL commit ambiguity, no resend; reread and conflict/rollback rejection',async()=>{
 const f=await database();try{
  const a=f.make();await a.prepare(ballot(1));f.lose();
  await assert.rejects(a.accept(ballot(1),value),/disconnect/);
  const committed=await a.read();assert.equal(JSON.parse(committed).accepted.value,value);
  const fresh=f.make(committed);
  assert.equal(await fresh.read(),committed);
  await assert.rejects(fresh.accept(ballot(1),other),{code:'DECREE_CONFLICT'});
  await assert.rejects(fresh.read(),{code:'DECREE_CONFLICT'});
  // Cold restoration of a stale row cannot reinitialize the pinned slot.
  const restored=f.make(committed);
  await f.db.query('UPDATE ytmr_coordination_private.acceptor_state SET state_raw=$1',[empty]);
  await assert.rejects(restored.read(),{code:'DECREE_CONFLICT'});
 }finally{await f.close();}
});
test('missing or wrong native identity, unqualified proof and fake endpoint all fail closed',async()=>{
 const f=await database();try{
  assert.throws(()=>f.make(empty,{endpoint:{name:'Supabase',transaction:()=>{}}}),/unavailable/);
  assert.throws(()=>f.make(empty,{identity:{...identity,provider:'Neon',domain:'Neon'}}),/unavailable/);
  const denied=f.make();f.deny();const n=f.queries.length;await assert.rejects(denied.prepare(ballot(1)),/unavailable/);assert.equal(f.queries.length,n);
  const a=f.make(empty,{verifyIndependentFloor:async()=>true});
  await f.db.query('DELETE FROM ytmr_coordination_private.acceptor_state');
  await assert.rejects(a.read(),{code:'DECREE_CONFLICT'});
  const b=f.make(empty,{verifyIndependentFloor:async()=>true});
  await f.db.query('INSERT INTO ytmr_coordination_private.acceptor_state VALUES($1,$2,$3)',[identity.slot,JSON.stringify({...identity,voterId:h('9')}),empty]);
  await assert.rejects(b.read(),{code:'DECREE_CONFLICT'});
 }finally{await f.close();}
});
test('two independent adapters serialize competing votes and reject oversized candidate without native mutation',async()=>{
 const f=await database();try{
  const a=f.make(),b=f.make();
  const votes=await Promise.allSettled([a.prepare(ballot(1,'3')),b.prepare(ballot(2,'4'))]);
  assert.equal(votes[1].status,'fulfilled');assert(votes[1].value);assert.equal(JSON.parse(await a.read()).promise.round,'2');
  assert.equal(await a.accept(ballot(1,'3'),other),null);
  const chosen=await b.accept(ballot(2,'4'),value);
  assert.equal(JSON.parse(chosen).accepted.value,value);
  const count=f.queries.filter(x=>x.startsWith('UPDATE')).length;
  await assert.rejects(a.accept(ballot(2,'4'),'x'.repeat(128*1024+1)),{code:'DECREE_CONFLICT'});
  assert.equal(f.queries.filter(x=>x.startsWith('UPDATE')).length,count);
  assert.equal(JSON.parse(await b.read()).accepted.value,value);
 }finally{await f.close();}
});
test('real legacy PostgreSQL discovery, fence installation and copy never select or overwrite independent voter state',async()=>{
 const source=await database(),target=await database();
 try{
  await source.initLegacy();await target.initLegacy();
  await source.db.exec("CREATE TABLE ytmr_live.ytmr_app_probe_v1(id text PRIMARY KEY, value text NOT NULL); INSERT INTO ytmr_live.ytmr_app_probe_v1 VALUES('synthetic','source');");
  const a=source.make(),b=target.make();
  await a.prepare(ballot(1,'3'));await a.accept(ballot(1,'3'),value);
  await b.prepare(ballot(7,'4'));await b.accept(ballot(7,'4'),other);
  const sourceBefore=await a.read(),targetBefore=await b.read();
  assert.notEqual(sourceBefore,targetBefore);
  const inspect=async f=>f.ep.transaction(q=>schemaOf(q));
  assert.deepEqual((await inspect(source)).map(t=>t.name),['ytmr_app_probe_v1']);
  assert.deepEqual(await inspect(target),[]);
  const result=await source.ep.transaction(async q=>{
   await guard(q);
   return target.ep.transaction(async t=>{await guard(t);return copy(q,t,1,'1',true);});
  });
  assert.equal(result.tables,1);
  assert.deepEqual((await inspect(target)).map(t=>t.name),['ytmr_app_probe_v1']);
  assert.equal((await target.db.query("SELECT value FROM ytmr_live.ytmr_app_probe_v1 WHERE id='synthetic'")).rows[0].value,'source');
  assert.equal(await a.read(),sourceBefore);assert.equal(await b.read(),targetBefore);
  for(const f of [source,target]){
   const triggers=await f.db.query("SELECT tgname FROM pg_trigger WHERE tgrelid='ytmr_coordination_private.acceptor_state'::regclass AND NOT tgisinternal");
   assert.deepEqual(triggers.rows,[]);
   assert.equal(f.queries.filter(x=>/^(CREATE TRIGGER|DELETE FROM|INSERT INTO|ALTER TABLE) .*acceptor_state/.test(x)).length,0);
  }
 }finally{await Promise.all([source.close(),target.close()]);}
});
