import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac} from 'node:crypto';
import {createD1V3FixtureWorker,d1V3FixturePath,d1V3JournalFixturePath,d1V3RequestCanonical,d1V3ControlFixtureDDL,d1V3AuthorityFixtureDDL} from './cloud-d1-v3-fixture-worker.mjs';
import {createD1V3FixtureClient} from './cloud-d1-v3-fixture-client.mjs';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from './cloud-sqlite-v3-fixture.mjs';
import atomic from './cloud-atomic.js';
const NS='a'.repeat(64),GEN='b'.repeat(64),KEY='c'.repeat(64),MIG='d'.repeat(64),TRANSFER='e'.repeat(64),AT=1700000000000;
const PRIOR='9007199254740993',EPOCH='9007199254740994',AUDIENCE='native-v3-test',URL='https://isolated-v3-fixture.example.workers.dev'+d1V3FixturePath;
const DEVICE={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
const GUARD='ytmr_portable_writer_guard_v1',TICKET='ytmr_portable_writer_ticket_v1';
function binding(db){
  let calls=0,hook=null,lose=null;
  return {get calls(){return calls;},hookWhen:(match,action)=>hook={match,action},loseWhen:match=>lose=match,withSession(constraint){
    assert.equal(constraint,'first-primary');return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(rows){
      calls++;if(hook?.match(rows)){const fn=hook.action;hook=null;fn();}
      db.exec('BEGIN IMMEDIATE');let out;try{out=rows.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params)}));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
      if(lose?.(rows)){lose=null;throw Error('synthetic lost ACK');}return out;
    }};
  }};
}
async function fixture(t){
  const app=new DatabaseSync(':memory:'),control=new DatabaseSync(':memory:'),authority=new DatabaseSync(':memory:');t.after(()=>[app,control,authority].forEach(d=>d.close()));
  for(const x of sqliteV3FixtureSchema('d1',{generationBound:true}))app.prepare(x.sql).run(...x.params);
  app.prepare('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)').run(NS,'Cloudflare D1');
  app.prepare('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?)').run(NS,GEN);
  app.prepare('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10').run(PRIOR);
  for(const sql of d1V3ControlFixtureDDL)control.exec(sql);
  control.prepare('INSERT INTO v3_fixture_control_identity VALUES(1,?,?,?)').run('ytmr-d1-v3-control-fixture',NS,GEN);
  for(const sql of d1V3AuthorityFixtureDDL)authority.exec(sql);
  authority.prepare('INSERT INTO v3_fixture_authority_identity VALUES(1,?,?,?)').run('ytmr-d1-v3-authority-fixture',NS,GEN);
  const A=binding(app),C=binding(control),W=binding(authority);
  const native=sqliteV3Fixture({namespace:NS,provider:'Cloudflare D1',runAtomic:atomic.d1(A),readAuthority:async()=>null,fixtureGeneration:GEN});
  const {p}=await native.captureFixtureCheckpoint();app.prepare('UPDATE '+GUARD+' SET digest=?').run(p.digest);
  const claim={namespace:NS,migrationId:MIG,epoch:EPOCH,transferId:TRANSFER,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:p};
  const legacyEpoch=String(BigInt(PRIOR)-1n),legacy={migrationId:MIG,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Supabase',epoch:legacyEpoch,checkpoint:p};
  const retirement={namespace:NS,migrationId:MIG,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,legacySource:legacy.source,legacyEpoch,retiredEpoch:PRIOR,checkpoint:p,floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:PRIOR,phase:'retired_v2:'+MIG,checkpointDigest:p.digest,proofDigest:'4'.repeat(64)}]))};
  const state=phase=>({version:3,namespace:NS,index:'1',phase,epoch:EPOCH,owner:'Cloudflare D1',legacy,retirement,checkpoint:p,transfer:{id:TRANSFER,from:null,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:p}});
  authority.prepare('INSERT INTO v3_fixture_authority_record VALUES(1,?)').run(JSON.stringify(state('pending')));
  const phase=x=>authority.prepare('UPDATE v3_fixture_authority_record SET raw=?').run(JSON.stringify(state(x)));
  const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:NS,D1_V3_GENERATION:GEN,D1_V3_HMAC_KEY:KEY,D1_V3_AUDIENCE:AUDIENCE,D1_V3_START_MS:String(AT-1000),D1_V3_END_MS:String(AT+600000),D1_V3_APP_DB:A,D1_V3_CONTROL_DB:C,D1_V3_AUTHORITY_DB:W};
  let clock=AT,worker=createD1V3FixtureWorker(()=>clock),network=0,reserved=0;
  const fetchImpl=async(u,init)=>{network++;return worker.fetch(new Request(u,init),env);};
  const make=(over={})=>createD1V3FixtureClient({url:URL,audience:AUDIENCE,namespace:NS,generation:GEN,key:KEY,now:()=>AT,budget:{reserve:async cost=>{assert.deepEqual(cost,{workerRequests:1,nativeBatches:32});reserved++;return true;}},fetchImpl,...over});
  const counts=()=>({A:A.calls,C:C.calls,W:W.calls,network,reserved});
  return {app,control,authority,A,C,W,env,phase,claim,make,counts,fetchImpl,setClock:x=>clock=x,restart:()=>worker=createD1V3FixtureWorker(()=>clock)};
}
let nonceCounter=0;
function signed(body,{key=KEY,namespace=NS,stamp=AT,nonce=(++nonceCounter).toString(16).padStart(64,'0'),raw,path=d1V3FixturePath}={}){
  const payload=raw??JSON.stringify(body),digest=createHash('sha256').update(payload).digest('hex');
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update(d1V3RequestCanonical(AUDIENCE,namespace,GEN,String(stamp),nonce,digest,path)).digest('hex');
  return {method:'POST',headers:{'Content-Type':'application/json','x-ytmr-timestamp':String(stamp),'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body:payload};
}
test('authenticated D1 v3 protocol end-to-end via real SQLite first-primary batch, restart and exact independent authority',async t=>{
  const f=await fixture(t),c=f.make();assert.equal(c.productionEligible,false);assert.equal(c.runAtomic,undefined);
  assert.equal((await c.inspect()).phase,'standby');assert.equal(await c.verifySeal(PRIOR,f.claim.checkpoint),true);
  assert.equal(await c.activate(f.claim),true);f.phase('active');assert.equal(await c.verifyActiveSchema(f.claim),true);
  await c.invoke(f.claim,'insertDevice',[DEVICE]);assert.deepEqual(await c.invoke(f.claim,'lookupDevice',[DEVICE.id]),DEVICE);
  f.restart();const fresh=f.make();assert.equal(await fresh.freeze(f.claim),true);
  assert.equal((await fresh.inspect()).phase,'frozen');assert.equal(f.app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,1);
});
test('wrong key/malformed or raw SQL or duplicate fields rejected before any database request; nonce replay reaches only control',async t=>{
  const f=await fixture(t),before=f.counts();
  const attempts=[
    signed({version:1,op:'inspect'},{key:'f'.repeat(64)}),signed({version:1,op:'raw',sql:'SELECT 1'}),
    signed({version:1,op:'invoke',claim:f.claim,name:'rawQuery',args:['SELECT 1']}),
    signed({version:1,op:'invoke',claim:f.claim,name:'lookupDevice',args:[]},{raw:'{"version":1,"version":1,"op":"inspect"}'}),
    signed({version:1,op:'inspect',sql:'SELECT 1'}),
  ];
  for(const init of attempts){const r=await f.fetchImpl(URL,init);assert.ok([400,401].includes(r.status));}
  assert.deepEqual(({A:f.counts().A,C:f.counts().C,W:f.counts().W}),({A:before.A,C:before.C,W:before.W}));
  const init=signed({version:1,op:'inspect'});assert.equal((await f.fetchImpl(URL,init)).status,200);
  const after=f.counts();f.restart();assert.equal((await f.fetchImpl(URL,init)).status,409);
  assert.equal(f.counts().A,after.A);assert.equal(f.counts().W,after.W);
});
test('exact scope guard blocks wrong app or authority, extra schema or alias; control never writes application or authority',async t=>{
  const f=await fixture(t);const original=f.env.D1_V3_APP_DB;f.env.D1_V3_APP_DB=f.env.D1_V3_CONTROL_DB;
  assert.equal((await f.fetchImpl(URL,signed({version:1,op:'inspect'}))).status,404);
  f.env.D1_V3_APP_DB=original;
  f.app.prepare('UPDATE ytmr_v3_fixture_identity SET namespace=?').run('f'.repeat(64));
  await assert.rejects(f.make().inspect());f.app.prepare('UPDATE ytmr_v3_fixture_identity SET namespace=?').run(NS);
  f.app.prepare('UPDATE ytmr_v3_fixture_generation SET generation=?').run('f'.repeat(64));await assert.rejects(f.make().activate(f.claim));
  assert.equal(f.app.prepare('SELECT phase FROM '+GUARD).get().phase,'standby');f.app.prepare('UPDATE ytmr_v3_fixture_generation SET generation=?').run(GEN);
  f.authority.prepare('UPDATE v3_fixture_authority_identity SET generation=?').run('f'.repeat(64));await assert.rejects(f.make().activate(f.claim));
  assert.equal(f.app.prepare('SELECT phase FROM '+GUARD).get().phase,'standby');
  f.authority.prepare('UPDATE v3_fixture_authority_identity SET generation=?').run(GEN);
  f.app.exec('CREATE VIEW unrelated AS SELECT 1');await assert.rejects(f.make().activate(f.claim));assert.equal(f.app.prepare('SELECT phase FROM '+GUARD).get().phase,'standby');
});
test('interleaved schema change before the native ticket batch aborts actual application mutation',async t=>{
  const f=await fixture(t),c=f.make();await c.activate(f.claim);f.phase('active');
  f.A.hookWhen(rows=>rows.some(r=>r.sql.startsWith('INSERT INTO '+TICKET)),()=>f.app.exec('CREATE VIEW injected_schema AS SELECT 1'));
  await assert.rejects(c.invoke(f.claim,'insertDevice',[DEVICE]));
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,0);assert.equal(f.app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
  assert.equal(f.app.prepare('SELECT revision FROM '+GUARD).get().revision,10);
});
test('caller cannot authorize itself or mutate authority; lost ACK retains exactly one committed mutation and client does not retry',async t=>{
  const f=await fixture(t),c=f.make();await c.activate(f.claim); // actual independent record remains pending
  const before=f.authority.prepare('SELECT raw FROM v3_fixture_authority_record').get().raw;
  await assert.rejects(c.invoke(f.claim,'insertDevice',[DEVICE]));assert.equal(f.authority.prepare('SELECT raw FROM v3_fixture_authority_record').get().raw,before);
  f.phase('active');const proper=f.authority.prepare('SELECT raw FROM v3_fixture_authority_record').get().raw;
  f.authority.prepare('UPDATE v3_fixture_authority_record SET raw=?').run(JSON.stringify({...JSON.parse(proper),retirement:{}}));await assert.rejects(c.invoke(f.claim,'insertDevice',[DEVICE]));
  assert.equal(f.app.prepare('SELECT revision FROM '+GUARD).get().revision,10);f.authority.prepare('UPDATE v3_fixture_authority_record SET raw=?').run(proper);
  f.A.loseWhen(rows=>rows.some(r=>r.sql.startsWith('INSERT INTO '+TICKET)));
  const calls=f.counts().network;await assert.rejects(c.invoke(f.claim,'insertDevice',[DEVICE]));assert.equal(f.counts().network,calls+1);
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,1);assert.equal(f.app.prepare('SELECT revision FROM '+GUARD).get().revision,11);
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
});
test('budget denial, invalid expiry, rate limit and response tampering never retry or expose data',async t=>{
  const f=await fixture(t);const before=f.counts().network;
  await assert.rejects(f.make({budget:{reserve:async()=>false}}).inspect());assert.equal(f.counts().network,before);
  const tampered=f.make({fetchImpl:async(u,i)=>{const r=await f.fetchImpl(u,i),body=await r.text();return new Response(body.replace('"standby"','"active"'),{status:r.status,headers:r.headers});}});
  await assert.rejects(tampered.inspect());assert.equal(f.counts().network,before+1);
  for(let i=0;i<7;i++)assert.equal((await f.fetchImpl(URL,signed({version:1,op:'inspect'}))).status,200);
  const counts=f.counts();assert.equal((await f.fetchImpl(URL,signed({version:1,op:'inspect'}))).status,409);assert.equal(f.counts().A,counts.A);
  f.env.D1_V3_END_MS=String(AT);assert.equal((await f.fetchImpl(URL,signed({version:1,op:'inspect'}))).status,404);
});

test('delayed signed body crosses authentication skew before nonce admission and never touches any binding',async t=>{
  const f=await fixture(t),init=signed({version:1,op:'inspect'}),bytes=new TextEncoder().encode(init.body);let pulls=0;
  const body=new ReadableStream({pull(controller){if(++pulls===1){controller.enqueue(bytes.slice(0,1));return;}f.setClock(AT+90001);controller.enqueue(bytes.slice(1));controller.close();}});
  const before=f.counts(),r=await f.fetchImpl(URL,{...init,body,duplex:'half'});assert.equal(r.status,401);assert.equal(pulls,2);
  assert.equal(f.counts().A,before.A);assert.equal(f.counts().C,before.C);assert.equal(f.counts().W,before.W);
  assert.equal(f.control.prepare('SELECT count(*) AS n FROM v3_fixture_requests').get().n,0);
});
test('app generation changes immediately before native ticket batch; native generation/shape assertion prevents mutation',async t=>{
  const f=await fixture(t),c=f.make();await c.activate(f.claim);f.phase('active');
  f.A.hookWhen(rows=>rows.some(r=>r.sql.startsWith('INSERT INTO '+TICKET)),()=>f.app.prepare('UPDATE ytmr_v3_fixture_generation SET generation=?').run('f'.repeat(64)));
  await assert.rejects(c.invoke(f.claim,'insertDevice',[DEVICE]));
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM ytmr_devices_v1').get().n,0);assert.equal(f.app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
  assert.equal(f.app.prepare('SELECT revision FROM '+GUARD).get().revision,10);
});
test('request deadline before another native batch blocks late work and does not claim rollback',async t=>{
  const f=await fixture(t),c=f.make();
  f.A.hookWhen(()=>true,()=>f.setClock(AT+10001));
  await assert.rejects(c.activate(f.claim));
  assert.equal(f.app.prepare('SELECT phase FROM '+GUARD).get().phase,'standby');
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
  assert.equal(f.control.prepare('SELECT count(*) AS n FROM v3_fixture_requests').get().n,1);
});


test('a journal-required configuration cannot silently use the raw authority Worker entrypoint',async t=>{
  const f=await fixture(t),before=f.counts();f.env.D1_V3_JOURNAL_ENABLED='1';
  assert.equal((await f.fetchImpl(URL,signed({version:1,op:'inspect'}))).status,404);
  assert.equal(f.counts().A,before.A);assert.equal(f.counts().C,before.C);assert.equal(f.counts().W,before.W);
});
test('journal-required read-only response is suppressed if the committed generation changes during native read',async t=>{
  const f=await fixture(t);const {isolatedJournalTransportContract:transport}=await import('./cloud-witness-journal.mjs');
  const pointer=state=>{const raw=JSON.stringify(state);return {index:state.index,epoch:state.epoch,digest:createHash('sha256').update(raw).digest('hex'),raw};};
  const initial=JSON.parse(f.authority.prepare('SELECT raw FROM v3_fixture_authority_record').get().raw);
  const changed={...initial,index:'2',phase:'active'};
  const rec=(state,sequence)=>JSON.stringify({version:1,namespace:NS,sequence,phase:'committed',committed:pointer(state),proposal:null});
  let journal=rec(initial,'1');
  const worker=createD1V3FixtureWorker(()=>AT,{journalReader:()=>({namespace:NS,transport,failureDomain:'synthetic-independent-journal',productionEligible:false,read:async()=>journal})});
  f.env.D1_V3_JOURNAL_ENABLED='1';
  f.A.hookWhen(rows=>rows.some(r=>r.sql.startsWith('SELECT CAST(epoch AS TEXT)')),()=>{
    f.authority.prepare('UPDATE v3_fixture_authority_record SET raw=?').run(JSON.stringify(changed));journal=rec(changed,'3');
  });
  const journalURL=new globalThis.URL(d1V3JournalFixturePath,URL);
  const wrong=await worker.fetch(new Request(journalURL,signed({version:1,op:'inspect'})),f.env);assert.equal(wrong.status,401);
  const response=await worker.fetch(new Request(journalURL,signed({version:1,op:'inspect'},{path:d1V3JournalFixturePath})),f.env);
  assert.equal(response.status,503);assert.equal(response.headers.get('x-ytmr-response-signature'),null);
  assert.equal(f.app.prepare('SELECT phase,revision FROM '+GUARD).get().phase,'standby');
  assert.equal(f.app.prepare('SELECT count(*) AS n FROM '+TICKET).get().n,0);
});

test('journal-required client reserves a separate bounded journal allowance before dispatch',async t=>{
 const f=await fixture(t),before=f.counts().network;
 assert.throws(()=>f.make({journalRequired:true}));assert.throws(()=>f.make({url:new globalThis.URL(d1V3JournalFixturePath,URL).href}));
 const c=f.make({url:new globalThis.URL(d1V3JournalFixturePath,URL).href,journalRequired:true,budget:{reserve:async cost=>{assert.deepEqual(cost,{workerRequests:1,nativeBatches:32,journalReads:24});return false;}}});
 await assert.rejects(c.inspect());assert.equal(f.counts().network,before);
});
