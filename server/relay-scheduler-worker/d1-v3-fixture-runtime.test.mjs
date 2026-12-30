import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,isBuiltin} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {sqliteV3Fixture,sqliteV3FixtureSchema} from '../cloud-sqlite-v3-fixture.mjs';
import {createD1V3FixtureClient} from '../cloud-d1-v3-fixture-client.mjs';
import {d1V3FixturePath,d1V3ControlFixtureDDL,d1V3AuthorityFixtureDDL} from '../cloud-d1-v3-fixture-worker.mjs';
import atomic from '../cloud-atomic.js';

// Local-only bundle via existing pinned Wrangler esbuild dependency. Worker
// ESM cannot rely on a Node global require; bridge static CJS builtin imports
// to actual nodejs_compat ESM imports. No shims emulate D1 or crypto.
const require=createRequire(import.meta.url);
const wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
const esbuild=wranglerRequire('esbuild');
const builtinBridge={name:'ytmr-worker-node-builtin-esm',setup(build){
  build.onResolve({filter:/.*/},args=>{
    if(!isBuiltin(args.path)||args.kind!=='require-call')return;
    return {path:args.path.startsWith('node:')?args.path:'node:'+args.path,namespace:'ytmr-native-builtin'};
  });
  build.onLoad({filter:/.*/,namespace:'ytmr-native-builtin'},args=>{
    const id=JSON.stringify(args.path);
    return {contents:'import * as native from '+id+'; export * from '+id+'; export default native.default ?? native;',loader:'js'};
  });
}};
async function bundle(){
  const b=await esbuild.build({stdin:{contents:"export { default } from './cloud-d1-v3-fixture-worker.mjs';",resolveDir:fileURLToPath(new URL('../',import.meta.url)),sourcefile:'d1-v3-worker-entry.mjs',loader:'js'},
    bundle:true,write:false,format:'esm',platform:'node',target:'es2022',plugins:[builtinBridge],
    // The existing CJS atomic module also contains dormant PG/Turso paths;
    // do not bring a PostgreSQL driver into this D1-only Worker. Calling an
    // external PG branch would fail; this test requires no such dependency.
    external:['pg','pg-native'],logLevel:'silent'});
  assert.equal(b.outputFiles.length,1);return b.outputFiles[0].text;
}
const NS='a'.repeat(64),GEN='b'.repeat(64),KEY='c'.repeat(64),MIG='d'.repeat(64),TRANSFER='e'.repeat(64);
const PRIOR='9007199254740993',EPOCH='9007199254740994',AUDIENCE='local-d1-v3-worker';
const WORKER_URL='https://local-v3-fixture.example.workers.dev'+d1V3FixturePath;
const DEVICE={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
const GUARD='ytmr_portable_writer_guard_v1',TICKET='ytmr_portable_writer_ticket_v1';
const op=(sql,params=[])=>({sql,params});

test('actual local Workerd bundled v3 Worker: native D1 scope, authenticated named operations, replay and restart',async()=>{
  const script=await bundle(),dir=await mkdtemp(join(tmpdir(),'ytmr-d1-v3-worker-runtime-')),now=Date.now();
  const env={D1_V3_ENABLED:'1',D1_V3_NAMESPACE:NS,D1_V3_GENERATION:GEN,D1_V3_HMAC_KEY:KEY,D1_V3_AUDIENCE:AUDIENCE,
    D1_V3_START_MS:String(now-1000),D1_V3_END_MS:String(now+600000)};
  const start=()=>new Miniflare(convertV4MiniflareOptions({name:'ytmr-d1-v3-isolated-runtime',modules:true,script,
    compatibilityDate:'2026-12-25',compatibilityFlags:['nodejs_compat'],
    d1Databases:{D1_V3_APP_DB:'ytmr-v3-app-runtime',D1_V3_CONTROL_DB:'ytmr-v3-control-runtime',D1_V3_AUTHORITY_DB:'ytmr-v3-authority-runtime'},
    resourcePersistencePath:dir,bindings:env,telemetry:{enabled:false}}));
  let mf;
  try{
    mf=start();
    const app=await mf.getD1Database('D1_V3_APP_DB'),control=await mf.getD1Database('D1_V3_CONTROL_DB'),authority=await mf.getD1Database('D1_V3_AUTHORITY_DB');
    for(const binding of [app,control,authority])assert.equal(typeof binding.withSession,'function','actual Workerd D1 binding required');
    const appRun=atomic.d1(app),controlRun=atomic.d1(control),authorityRun=atomic.d1(authority);
    await appRun(sqliteV3FixtureSchema('d1',{generationBound:true}));
    await appRun([op('INSERT INTO ytmr_v3_fixture_identity VALUES(1,?,?)',[NS,'Cloudflare D1']),
      op('INSERT INTO ytmr_v3_fixture_generation VALUES(1,?,?)',[NS,GEN]),op('UPDATE '+GUARD+' SET epoch=CAST(? AS INTEGER),revision=10',[PRIOR])]);
    await controlRun(d1V3ControlFixtureDDL.map(sql=>op(sql)));
    await controlRun([op('INSERT INTO v3_fixture_control_identity VALUES(1,?,?,?)',['ytmr-d1-v3-control-fixture',NS,GEN])]);
    await authorityRun(d1V3AuthorityFixtureDDL.map(sql=>op(sql)));
    await authorityRun([op('INSERT INTO v3_fixture_authority_identity VALUES(1,?,?,?)',['ytmr-d1-v3-authority-fixture',NS,GEN])]);
    const native=sqliteV3Fixture({namespace:NS,provider:'Cloudflare D1',runAtomic:appRun,readAuthority:async()=>null,fixtureGeneration:GEN});
    const {p}=await native.captureFixtureCheckpoint();
    await appRun([op('UPDATE '+GUARD+' SET digest=?',[p.digest])]);
    const claim={namespace:NS,migrationId:MIG,epoch:EPOCH,transferId:TRANSFER,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:p};
    const legacyEpoch=String(BigInt(PRIOR)-1n),legacy={migrationId:MIG,witnessDigest:'1'.repeat(64),migrationWitnessDigest:'2'.repeat(64),retiredWitnessDigest:'3'.repeat(64),source:'Supabase',epoch:legacyEpoch,checkpoint:p};
    const retirement={namespace:NS,migrationId:MIG,legacyWitnessDigest:legacy.witnessDigest,migrationWitnessDigest:legacy.migrationWitnessDigest,retiredWitnessDigest:legacy.retiredWitnessDigest,
      legacySource:legacy.source,legacyEpoch,retiredEpoch:PRIOR,checkpoint:p,
      floors:Object.fromEntries(['Neon','Supabase'].map(n=>[n,{epoch:PRIOR,phase:'retired_v2:'+MIG,checkpointDigest:p.digest,proofDigest:'4'.repeat(64)}]))};
    const state=phase=>({version:3,namespace:NS,index:'1',phase,epoch:EPOCH,owner:'Cloudflare D1',legacy,retirement,checkpoint:p,
      transfer:{id:TRANSFER,from:null,target:'Cloudflare D1',priorEpoch:PRIOR,checkpoint:p}});
    await authorityRun([op('INSERT INTO v3_fixture_authority_record VALUES(1,?)',[JSON.stringify(state('pending'))])]);
    let last;
    const make=()=>createD1V3FixtureClient({url:WORKER_URL,audience:AUDIENCE,namespace:NS,generation:GEN,key:KEY,
      budget:{reserve:async()=>true},fetchImpl:async(u,init)=>{last={method:init.method,headers:init.headers,body:init.body};return mf.dispatchFetch(u,init);}});
    const c=make();assert.equal(c.productionEligible,false);
    assert.equal((await c.inspect()).phase,'standby');assert.equal(await c.verifySeal(PRIOR,p),true);assert.equal(await c.activate(claim),true);
    await authorityRun([op('UPDATE v3_fixture_authority_record SET raw=?',[JSON.stringify(state('active'))])]);
    assert.equal(await c.verifyActiveSchema(claim),true);
    await c.invoke(claim,'insertDevice',[DEVICE]);assert.deepEqual(await c.invoke(claim,'lookupDevice',[DEVICE.id]),DEVICE);
    const replay=last;
    await mf.dispose();mf=start();
    assert.equal((await mf.dispatchFetch(WORKER_URL,replay)).status,409,'durable nonce must survive actual Workerd restart');
    const cold=make();assert.equal(await cold.freeze(claim),true);assert.equal((await cold.inspect()).phase,'frozen');
    const app2=atomic.d1(await mf.getD1Database('D1_V3_APP_DB'));
    const [guard,tickets,rows]=await app2([op('SELECT CAST(revision AS TEXT) AS revision,phase FROM '+GUARD),op('SELECT COUNT(*) AS n FROM '+TICKET),op('SELECT id FROM ytmr_devices_v1')]);
    assert.deepEqual(guard,[{revision:'11',phase:'frozen'}]);assert.equal(tickets[0].n,0);assert.deepEqual(rows,[{id:DEVICE.id}]);
  }finally{await mf?.dispose();await rm(dir,{recursive:true,force:true});}
});

