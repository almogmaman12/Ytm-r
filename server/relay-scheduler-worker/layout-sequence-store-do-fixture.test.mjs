// Actual local Workerd SQLite DO sequence transport qualification only.
// The Worker stores opaque encrypted sequence records and verifies structural
// append invariants. Node client rederives canonical/AEAD state. No hosted proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import portable from '../cloud-portable.js';
import checkpoints from '../cloud-checkpoints.js';
import layouts from '../phone-layout.js';
import {isolatedLayoutSequenceSeed,createIsolatedLayoutSequence} from '../cloud-layout-decision-sequence-fixture.mjs';
import {localLayoutSequenceStore} from './layout-sequence-store-do-client-fixture.mjs';
import {fixtureSequencePath,fixtureSequenceRequestSignature} from './layout-sequence-store-do-fixture.mjs';
const {schemaVersion,migration,statements}=portable;
const namespace='a'.repeat(64),generation='b'.repeat(64),scope='c'.repeat(64),owner='d'.repeat(64),epoch='1',version='9007199254740993',time=1800000000000;
const hash=x=>createHash('sha256').update(x).digest('hex'),nonce=()=>randomBytes(32).toString('hex');
const here=dirname(fileURLToPath(import.meta.url)),server=resolve(here,'..');
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
function operation(id,expectedVersion,fixtureTime,value=layout){
 const intent={operationId:id,scope,owner,expectedVersion,layout:layouts.cleanLayout(value)};
 return {...intent,digest:hash('ytmr-cloud-outbox-intent-v1\0'+JSON.stringify(intent)),expiresAt:fixtureTime+60000};
}
const entry=`import {SequenceStoreFixture,FIXTURE_SEQUENCE_DDL,validateFixtureSequenceStructural} from './layout-sequence-store-do-fixture.mjs';
export class LocalSequenceStore extends SequenceStoreFixture {
 async fetch(req){const path=new URL(req.url).pathname;
  if(path==='/fixture-inject-trigger'){this.sql.exec("CREATE TRIGGER unexpected_sequence_trigger AFTER INSERT ON sequence_nonce BEGIN UPDATE sequence_state SET raw='corrupt'; END");return new Response(null,{status:201});}
  if(path==='/fixture-state')return Response.json(this.sql.exec('SELECT raw FROM sequence_state').toArray()[0].raw);
  if(path!=='/fixture-init')return super.fetch(req);
  const b=await req.json(),i=this.identity;
  validateFixtureSequenceStructural(b.raw,b.raw,i.bindingDigest,this.seedDigest);
  if(JSON.parse(b.raw).entries.length!==0)return new Response(null,{status:400});
  return this.ctx.storage.transactionSync(()=>{
   if(this.sql.exec("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").toArray().length)return new Response(null,{status:409});
   for(const ddl of FIXTURE_SEQUENCE_DDL)this.sql.exec(ddl);
   this.sql.exec('INSERT INTO sequence_marker VALUES(1,?,?,?,?,?,0)',i.namespace,i.generation,i.bindingDigest,i.objectId,this.seedDigest);
   this.sql.exec('INSERT INTO sequence_state VALUES(1,?,?)',b.raw,b.raw);return new Response(null,{status:201});
  });
 }}export default {fetch(){return new Response(null,{status:404});}};`;
test('actual local Workerd sequence CAS, lost ACK and restart, exact scope and opaque structural guard',async t=>{
 const source=new DatabaseSync(':memory:');t.after(()=>source.close());
 for(const op of migration(schemaVersion,'turso'))source.exec(op.sql);
 const initial=statements('turso','ytmr_phone_layout_v1').upsert({room:scope,layout:'{}',updated:version,lease_until:null});
 source.prepare(initial.sql).run(...initial.params);
 const run=async batch=>{source.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>source.prepare(sql).all(...params));source.exec('COMMIT');return rows;}catch(e){source.exec('ROLLBACK');throw e;}};
 const base=await checkpoints.inventory({provider:'turso',run}),baseProof={ready:true,epoch,cursor:'10',digest:base.digest,schema:schemaVersion};
 const config={namespace,generation,scope,owner,epoch,expectedVersion:version,fixtureTime:time,baseProof,key:Buffer.alloc(32,13),maxEntries:3,maxBytes:65536};
 const packed={...base,rows:[...base.rows].map(([n,rows])=>[n,[...rows]])},seed=isolatedLayoutSequenceSeed(config,packed),rootKey=nonce(),seedDigest=hash(seed.raw);
 const dir=await mkdtemp(join(tmpdir(),'ytmr-local-sequence-do-'));
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-layout-sequence-store-test',modulesRoot:server,modules:[
  {type:'ESModule',path:join(here,'layout-sequence-local-entry.mjs'),contents:entry},
  {type:'ESModule',path:join(here,'layout-sequence-store-do-fixture.mjs')}],
  compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],
  durableObjects:{SEQ:{className:'LocalSequenceStore',useSQLite:true}},resourcePersistencePath:dir,
  bindings:{SEQUENCE_FIXTURE_NAMESPACE:namespace,SEQUENCE_FIXTURE_GENERATION:generation,SEQUENCE_FIXTURE_BINDING:seed.bindingDigest,SEQUENCE_FIXTURE_KEY:rootKey,SEQUENCE_FIXTURE_SEED_DIGEST:seedDigest},telemetry:{enabled:false}}));
 let mf=start(),stub,identity,oracle;
 async function bind(){const ns=await mf.getDurableObjectNamespace('SEQ'),id=ns.idFromName('fixed-sequence');stub=ns.get(id);identity={namespace,generation,bindingDigest:seed.bindingDigest,objectId:id.toString()};return ns;}
 const client=(options={})=>localLayoutSequenceStore({stub,identity,rootKey,config,seed,nonceFactory:nonce,...options});
 function controller(base){
  // Trusted synthetic oracle refreshed from local store read-back only.
  // Not independent ownership or production authority.
  const store={...base,async cas(a,b,ctx){try{return await base.cas(a,b,ctx);}finally{oracle=JSON.parse(await base.read()).head;}}};
  return createIsolatedLayoutSequence({...config,store,verifyHead:async p=>JSON.stringify(p.head)===JSON.stringify(oracle)?{...p,verified:true}:null,
   verifyAdmission:async p=>({...p,allowed:true}),authorizeCapture:async p=>({...p,allowed:true})});
 }
 try{
  const ns=await bind();await assert.rejects(client().read(),/unconfirmed/);
  assert.equal((await mf.dispatchFetch('https://fixture.invalid'+fixtureSequencePath,{method:'POST',body:'{}'})).status,404);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:seed.raw})})).status,201);
  const unused=nonce();await assert.rejects(client({rootKey:'f'.repeat(64),nonceFactory:()=>unused}).read(),/unconfirmed/);
  assert.equal(await client({nonceFactory:()=>unused}).read(),seed.raw);
  const fixed=nonce(),replay=client({nonceFactory:()=>fixed});assert.equal(await replay.read(),seed.raw);await assert.rejects(replay.read(),/unconfirmed/);
  await assert.rejects(client({identity:{...identity,objectId:ns.idFromName('wrong').toString()}}).read(),/unconfirmed/);
  let lose=true,attempts=0;
  const lossy={fetch:async(...args)=>{
   const payload=JSON.parse(args[1].body),r=await stub.fetch(...args);
   if(payload.op==='cas'){attempts++;if(lose){lose=false;await r.text();throw Error('synthetic lost response');}}return r;
  }};
  const c=controller(client({stub:lossy}));oracle=seed.head;
  const first={expectedHead:seed.head,operation:operation('12345678-1234-4234-8234-123456789abc',version,time),fixtureTime:time};
  const a=await c.append(first);assert.equal(a.status,'decided_fixture');assert.equal(a.applicationAck,false);assert.equal(attempts,1);
  const middle=await client().read();
  const second={expectedHead:a.head,operation:operation('22345678-1234-4234-8234-123456789abc','9007199254740994',time+7000,{...layout,density:'normal'}),fixtureTime:time+7000};
  const b=await c.append(second);assert.equal(b.status,'decided_fixture');assert.equal(b.head.sequence,'2');assert.equal(attempts,2);
  const raw=await client().read();assert.equal(await client().cas(seed.raw,middle),false);
  // Direct correctly authenticated but structurally invalid rollback is
  // rejected at DO boundary, not only by client-side validator.
  const stamp=String(Date.now()),badNonce=nonce(),body=JSON.stringify({...identity,op:'cas',before:raw,after:seed.raw});
  const response=await stub.fetch('https://fixture.invalid'+fixtureSequencePath,{method:'POST',headers:{'x-sequence-timestamp':stamp,'x-sequence-nonce':badNonce,'x-sequence-signature':fixtureSequenceRequestSignature(rootKey,identity,stamp,badNonce,body)},body});
  assert.equal(response.status,400);assert.equal(await client({nonceFactory:()=>badNonce}).read(),raw);
  await mf.dispose();mf=start();await bind();oracle=b.head;
  assert.equal(await client().read(),raw);await assert.rejects(client({nonceFactory:()=>fixed}).read(),/unconfirmed/);
  const fresh=controller(client());assert.equal((await fresh.lookup(first)).effect.result.version,'9007199254740994');
  assert.equal((await fresh.captureHead(b.head)).data.rows.size,18);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-init',{method:'POST',body:JSON.stringify({raw:seed.raw})})).status,409);
  assert.equal((await stub.fetch('https://fixture.invalid/fixture-inject-trigger',{method:'POST'})).status,201);
  await assert.rejects(client().read(),/unconfirmed/);
  assert.equal(await (await stub.fetch('https://fixture.invalid/fixture-state')).json(),raw);
 }finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
});

