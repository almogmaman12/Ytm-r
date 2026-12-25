import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,join,dirname} from 'node:path';
import {createFixture as original} from './worker.mjs';
import {createFixture as dashboard} from './worker-dashboard.mjs';
const here=dirname(fileURLToPath(import.meta.url));
const server=resolve(process.env.YTMR_FIXTURE_SERVER||join(here,'../..'));
const req=createRequire(join(server,'relay-scheduler-worker/package.json'));
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(req.resolve('miniflare')).href);
const atomic=req(join(server,'cloud-atomic.js'));
const target=Date.UTC(2026,11,25,17,0),id='11111111-2222-4333-8444-555555555555',foreign='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const stmt=(sql,...params)=>({sql,params});
const digest='5f2bb1e8b56d85d656c9fffeb35f3fbd2d2068d22acc356689a85b20ae590246';
for(const [variant,createFixture,filename] of [['original',original,'schema-statements.json'],['dashboard',dashboard,'dashboard-statements.json']])test('fixed scheduled-only '+variant+' fencing fixture executes actual local workerd D1 binding, rejects wrong marker and duplicate invocation',async()=>{
  const schema=JSON.parse(await readFile(join(here,filename),'utf8'));
  const mf=new Miniflare(convertV4MiniflareOptions({name:'ytmr-fence-fixture',modules:true,
    script:'export default {fetch(){return new Response(null,{status:404})}}',
    compatibilityDate:'2026-12-25',d1Databases:{CAPABILITY_DB:'local-fence-db',WRONG_DB:'local-wrong-fence-db'},telemetry:{enabled:false}}));
  try{
    const b=await mf.getD1Database('CAPABILITY_DB'),wrong=await mf.getD1Database('WRONG_DB');
    const run=atomic.d1(b),other=atomic.d1(wrong);
    async function provision(r,dbId){
      await r(schema.map(sql=>stmt(sql)));
      await r([stmt("INSERT INTO fence_capability_marker(id,purpose,database_id,target_minute,state) VALUES(1,'ytmr-d1-fence-capability-v1',?1,?2,'pending')",dbId,target)]);
    }
    const read=r=>r([stmt('SELECT * FROM fence_capability_marker')]).then(x=>x[0][0]);
    await provision(run,id);await provision(other,foreign);
    const f=createFixture(()=>target),event={scheduledTime:target},env={CAPABILITY_DB:b,CAPABILITY_TARGET_MINUTE:String(target),CAPABILITY_DB_ID:id};
    assert.equal((await f.fetch()).status,404);
    await f.scheduled({...event,scheduledTime:target-60000},env);
    assert.equal((await read(run)).state,'pending');
    await f.scheduled(event,{...env,CAPABILITY_DB:wrong});
    assert.equal((await read(other)).state,'pending');
    await Promise.all([f.scheduled(event,env),f.scheduled(event,env)]);
    const settled=await read(run);
    console.log('Synthetic proof marker',settled);
    assert.equal(settled.state,'verified');
    assert.equal(settled.digest,digest);assert.equal(settled.completed_at,target);
    assert(['a','b'].includes(settled.winner));
    for(const flag of ['activation','write','direct','rollback','stale','freeze','cleanup'])assert.equal(settled[flag+'_verified'],1,flag);
    const [g,t,r,prefs,trigger]=await run([
      stmt("SELECT CAST(epoch AS TEXT) epoch,phase,CAST(revision AS TEXT) revision,digest FROM ytmr_portable_writer_guard_v1"),
      stmt("SELECT COUNT(*) n FROM ytmr_portable_writer_ticket_v1"),
      stmt("SELECT transfer_id FROM portable_election_fixture_receipt"),
      stmt('SELECT COUNT(*) n FROM ytmr_ops_prefs_v1'),stmt("SELECT COUNT(*) n FROM sqlite_schema WHERE type='trigger'"),
    ]);
    assert.deepEqual(g,[{epoch:'9007199254740993',phase:'frozen',revision:'2',digest}]);
    assert.equal(t[0].n,0);assert.equal(r[0].transfer_id,settled.winner.repeat(64));assert.equal(prefs[0].n,0);assert.equal(trigger[0].n,54);
    const restarted=createFixture(()=>target);
    await restarted.scheduled(event,env);assert.deepEqual(await read(run),settled);
  }finally{await mf.dispose();}
});
