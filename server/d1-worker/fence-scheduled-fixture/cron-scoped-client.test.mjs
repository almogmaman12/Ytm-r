import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {createScopedFixtureSchedule} from './cron-scoped-client.mjs';
const now=Date.UTC(2026,11,25,16),target=now+60*60000,account='a'.repeat(32),worker='ytmr-d1-fence-capability-20261225-1700';
const marker={purpose:'ytmr-d1-fence-capability-v1',state:'pending',database_id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',target_minute:target};
function fixture(){
 let state=[],calls=[],lose=false,ignore=false,fail=false,claimed=false;
 const options={account,worker,token:'synthetic-scoped-editor-token',marker,claimInstall:async()=>{if(claimed)return false;claimed=true;return true;},now:()=>now,fetchImpl:async(url,o)=>{
   assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/'+worker+'/schedules');
   assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer synthetic-scoped-editor-token');
   calls.push(o.method);if(fail)throw Error('synthetic unavailable');
   if(o.method==='PUT'){if(!ignore)state=JSON.parse(o.body);if(lose){lose=false;throw Error('synthetic lost ACK');}}
   return {ok:true,text:async()=>JSON.stringify({success:true,result:state})};
 }};
 return {options,make:()=>createScopedFixtureSchedule(options),calls,set state(v){state=v;},set lose(v){lose=v;},set ignore(v){ignore=v;},set fail(v){fail=v;}};
}
test('exact marker and explicit window, lost ACK readback, cleanup only exact schedule once',async()=>{
 const f=fixture(),c=f.make();assert.equal((await c.install(false)).status,'blocked');assert.deepEqual(f.calls,[]);
 f.lose=true;assert.equal((await c.install(true)).status,'exact');assert.deepEqual(f.calls,['GET','PUT','GET']);
 assert.equal((await c.install(true)).status,'blocked');assert.equal((await f.make().install(true)).reason,'already_verified_do_not_repeat');
 f.lose=true;assert.equal((await c.cleanup(true)).status,'empty');assert.equal((await c.inspect()).status,'empty');
 assert.equal(f.calls.filter(v=>v==='PUT').length,2);
});
test('do not overwrite unexpected schedule or retry an uncertain fixture install',async()=>{
 const f=fixture(),c=f.make();f.state=[{cron:'1 2 3 4 *'}];assert.equal((await c.install(true)).status,'blocked');
 assert.equal((await c.cleanup(true)).status,'blocked');assert.equal(f.calls.filter(v=>v==='PUT').length,0);
 f.state=[];f.ignore=true;assert.equal((await c.install(true)).status,'unconfirmed');assert.equal((await c.install(true)).status,'blocked');
 assert.equal(f.calls.filter(v=>v==='PUT').length,1);
 assert.equal((await f.make().install(true)).status,'blocked','restart must respect durable claim');
 assert.equal(f.calls.filter(v=>v==='PUT').length,1);
});
test('reject non-fixture worker, wrong marker and target outside bounded time, no credential output',async()=>{
 const f=fixture();assert.throws(()=>createScopedFixtureSchedule({...f.options,worker:'ytmr-relay-scheduler'}),/fixture/);
 assert.throws(()=>createScopedFixtureSchedule({...f.options,marker:{...marker,state:'verified'}}),/fixture/);
 const c=createScopedFixtureSchedule({...f.options,now:()=>target-60000});
 assert.equal((await c.install(true)).status,'blocked');assert.deepEqual(f.calls,[]);
 f.fail=true;assert.equal((await f.make().inspect()).status,'unconfirmed');
 assert(!JSON.stringify(await f.make().inspect()).includes(f.options.token));
});

test('actual SQLite exact preclaim survives controller restart after unconfirmed PUT',async t=>{
 const f=fixture(),db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE claim (id integer PRIMARY KEY CHECK(id=1), body text not null)');
 const claimInstall=async p=>db.prepare('INSERT OR IGNORE INTO claim VALUES(1,?)').run(JSON.stringify(p)).changes===1;
 const opts={...f.options,claimInstall};
 f.ignore=true;const first=createScopedFixtureSchedule(opts);
 assert.equal((await first.install(true)).status,'unconfirmed');
 assert.equal(JSON.parse(db.prepare('SELECT body FROM claim WHERE id=1').get().body).databaseId,marker.database_id);
 assert.equal((await createScopedFixtureSchedule(opts).install(true)).reason,'durable_install_claim_unavailable');
 assert.equal(f.calls.filter(v=>v==='PUT').length,1);
});
