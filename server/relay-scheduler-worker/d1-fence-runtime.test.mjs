import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import portable from '../cloud-portable.js';
import atomic from '../cloud-atomic.js';
import fence from '../cloud-sqlite-fence.js';

// Local workerd's actual SQLite-backed D1 binding. Only synthetic rows;
// never runs against a remote provider, production pool or user credential.
const {migration,schemas,statements}=portable;
const {GUARD,TICKET,fenceMigration,guardedBatch,createFencedOperations}=fence;
const scope='a'.repeat(64),other='b'.repeat(64),epoch='9007199254740993',next='9007199254740994';
const denied={code:'PORTABLE_WRITE_UNCONFIRMED'};
const stmt=(sql,...params)=>({sql,params});

test('actual local workerd D1 primary-session binding enforces all portable fences, atomic rollback and restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ytmr-d1-fence-runtime-'));
  const start=()=>new Miniflare(convertV4MiniflareOptions({
    name:'ytmr-d1-fence-runtime',modules:true,
    script:'export default { fetch() { return new Response(null,{status:404}); } };',
    compatibilityDate:'2026-12-25',
    d1Databases:{CAPABILITY_DB:'ytmr-d1-fence-runtime-test'},
    resourcePersistencePath:dir,telemetry:{enabled:false},
  }));
  let mf=start(),run,calls=0,loseAck=false;
  async function connect(){
    const binding=await mf.getD1Database('CAPABILITY_DB');
    assert.equal(typeof binding.withSession,'function','real D1 binding session');
    const actual=atomic.d1(binding);
    run=async ops=>{
      calls++;
      const result=await actual(ops); // NEVER substitute a fake batch.
      if(loseAck){loseAck=false;throw Error('synthetic transport lost committed ACK');}
      return result;
    };
  }
  const direct=(sql,...params)=>run([stmt(sql,...params)]).then(([rows])=>rows);
  const inspect=async()=>{
    const [guard,tickets,rows]=await run([
      stmt('SELECT CAST(epoch AS TEXT) AS epoch,phase,CAST(revision AS TEXT) AS revision,digest FROM '+GUARD),
      stmt('SELECT CAST(COUNT(*) AS TEXT) AS n FROM '+TICKET),
      stmt('SELECT scope,data FROM ytmr_ops_prefs_v1 ORDER BY scope'),
    ]);
    return {guard:guard[0]??null,tickets:tickets[0].n,rows};
  };
  const activate=(phase,e)=>direct('UPDATE '+GUARD+' SET phase=?1,epoch=CAST(?2 AS INTEGER) WHERE id=1',phase,e);
  const ops=e=>createFencedOperations({provider:'Cloudflare D1',epoch:e,runAtomic:run});
  const batch=e=>guardedBatch({epoch:e,runAtomic:run});
  const upsert=(key,value)=>statements('d1','ytmr_ops_prefs_v1').upsert({scope:key,data:value});
  const assertState=async(expected)=>assert.deepEqual(await inspect(),expected);
  try{
    await connect();
    // Exact corrected D1 physical schema (not default Turso dialect).
    assert.equal((await direct("SELECT count(*) AS n FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name<>'_cf_KV'"))[0].n,0);
    await run([...migration(undefined,'d1'),...fenceMigration()]);
    const triggerNames=(await direct("SELECT name FROM sqlite_schema WHERE type='trigger' ORDER BY name")).map(x=>x.name);
    assert.deepEqual(triggerNames,Object.keys(schemas).flatMap(table=>['insert','update','delete'].map(verb=>'fence_'+table+'_'+verb)).sort());
    assert.equal(triggerNames.length,54);
    let initial=await inspect();
    assert.deepEqual(initial,{guard:{epoch:'0',phase:'standby',revision:'0',digest:''},tickets:'0',rows:[]});
    await assert.rejects(ops(epoch).savePreferences({scope,data:'{}'}),denied);
    await assertState(initial);

    // Trusted fixture-only guard activation. No production election path.
    await activate('active',epoch);
    const a=ops(epoch);
    await a.savePreferences({scope,data:'{"wide":9223372036854775807}'});
    let state=await inspect();
    assert.equal(state.guard.epoch,epoch);
    assert.equal(state.guard.revision,'1');
    assert.equal(state.tickets,'0');
    assert.deepEqual(state.rows,[{scope,data:'{"wide":9223372036854775807}'}]);

    // The actual trigger rejects direct INSERT/UPDATE/DELETE without ticket.
    for(const bad of [
      stmt("INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (?1,'{}')",other),
      stmt("UPDATE ytmr_ops_prefs_v1 SET data='{}' WHERE scope=?1",scope),
      stmt('DELETE FROM ytmr_ops_prefs_v1 WHERE scope=?1',scope),
    ])await assert.rejects(run([bad]),/portable writer fenced/);
    await assertState(state);

    // A later invalid statement rolls back the first mutation, revision, ticket.
    await assert.rejects(batch(epoch)([
      upsert(other,'{"probe":true}'),
      stmt('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES (?1,NULL)',other),
    ]),denied);
    await assertState(state);

    // Lost ACK after actual committed batch: one call only, no automatic replay.
    const before=calls;loseAck=true;
    await assert.rejects(batch(epoch)([upsert(other,'{"committed":true}')]),denied);
    assert.equal(calls,before+1);
    state=await inspect();
    assert.equal(state.guard.revision,'2');
    assert.equal(state.tickets,'0');
    assert.deepEqual(state.rows,[{scope,data:'{"wide":9223372036854775807}'},{scope:other,data:'{"committed":true}'}]);

    // Dispose/recreate workerd using only the fresh temporary backing store.
    await mf.dispose();mf=start();await connect();
    await assertState(state);
    await activate('frozen',epoch);
    const frozen=await inspect();
    await assert.rejects(ops(epoch).savePreferences({scope,data:'{"forbidden":1}'}),denied);
    await assertState(frozen);
    await activate('active',next);
    const advanced=await inspect();
    await assert.rejects(ops(epoch).savePreferences({scope,data:'{"stale":1}'}),denied);
    await assertState(advanced);
    await ops(next).savePreferences({scope:other,data:'{"fresh":true}'});
    state=await inspect();
    assert.equal(state.guard.epoch,next);assert.equal(state.guard.revision,'3');assert.equal(state.tickets,'0');
    assert.deepEqual(state.rows,[{scope,data:'{"wide":9223372036854775807}'},{scope:other,data:'{"fresh":true}'}]);

    // Orphaned tickets or counter overflow fail closed, preserving prior rows.
    await direct('INSERT INTO '+TICKET+' VALUES (1,CAST(?1 AS INTEGER),?2)',next,'f'.repeat(64));
    const orphan=await inspect();
    await assert.rejects(ops(next).savePreferences({scope,data:'{}'}),denied);
    await assertState(orphan);
    await direct('DELETE FROM '+TICKET+' WHERE id=1'); // fixture teardown only
    await direct('UPDATE '+GUARD+' SET revision=9223372036854775807 WHERE id=1');
    const exhausted=await inspect();
    await assert.rejects(ops(next).savePreferences({scope,data:'{}'}),denied);
    await assertState(exhausted);
    await direct('DELETE FROM '+GUARD+' WHERE id=1');
    const missing=await inspect();
    assert.equal(missing.guard,null);
    await assert.rejects(ops(next).savePreferences({scope,data:'{}'}),denied);
    await assertState(missing);
  }finally{
    await mf.dispose();await rm(dir,{recursive:true,force:true});
  }
});

// This second test composes the actual nine service constructors with the
// isolated adapter's guarded reads and writes on real local workerd. The
// fixture authorizes only its synthetic epoch: no witness, lease election,
// failover or production activation is implemented by this harness.
test('real local workerd D1 runs all nine named application services and canonical 18-table proof',async()=>{
  const {default:serviceBinding}=await import('../cloud-service-binding.js');
  const {default:dispatchModule}=await import('../cloud-named-dispatch.js');
  const {default:election}=await import('../cloud-portable-election.js');
  const {default:calendar}=await import('../calendar-neon.js');
  const {createHmac,createHash,randomBytes}=await import('node:crypto');
  const {Readable}=await import('node:stream');
  const {createPortableServices}=serviceBinding;
  const {createNamedDispatch}=dispatchModule;
  const {fixtureAdapter,receiptMigration}=election;
  const {roomKey}=calendar;
  const {canonicalRow}=portable;
  const owner='fictional-owner-abcdefghijkl',room=roomKey(owner),foreign='b'.repeat(64),
    secret='synthetic-fixture-only';
  const dev={id:'0123456789abcdef',hash:'c'.repeat(64),token:owner,name:'Fixture',created:1,lastSeen:2,paused:false,calendar:false,profile:'viewer'};
  const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
  const dir=await mkdtemp(join(tmpdir(),'ytmr-d1-services-runtime-'));
  const start=()=>new Miniflare(convertV4MiniflareOptions({
    name:'ytmr-d1-services-runtime',modules:true,
    script:'export default { fetch() { return new Response(null,{status:404}); } };',
    compatibilityDate:'2026-12-25',d1Databases:{CAPABILITY_DB:'ytmr-d1-services-runtime-test'},
    resourcePersistencePath:dir,telemetry:{enabled:false},
  }));
  let mf=start(),run,adapter,rawCalls=0,schemaChecks=0,tail=Promise.resolve(),rejectSchema=false;
  async function connect(){
    run=atomic.d1(await mf.getD1Database('CAPABILITY_DB'));
    adapter=fixtureAdapter({provider:'d1',runAtomic:run});
  }
  function serialize(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p;}
  async function select(){
    const guard=await adapter.inspect();
    if(guard.phase!=='active'||guard.epoch!==epoch)throw Error('Synthetic local writer not confirmed');
    return {provider:'Cloudflare D1',epoch};
  }
  async function dispatch(lease,commands){
    assert.equal(lease.provider,'Cloudflare D1');
    assert.equal(lease.epoch,epoch);
    if(commands.every(({sql})=>/^\s*SELECT\b/i.test(sql))){
      const result=await adapter.read(commands);
      if(result.guard.epoch!==epoch)throw Error('Synthetic local read epoch mismatch');
      return result.rows;
    }
    return adapter.write(epoch,commands);
  }
  function service(){
    const operations=createNamedDispatch({serialize,select,dispatch}).api;
    return createPortableServices({
      operations,verifyExistingSchema:()=>serialize(async()=>{
        schemaChecks++;
        if(rejectSchema)return false;
        const {guard,seal}=await adapter.capture();
        return guard.phase==='active'&&guard.epoch===epoch&&seal.tables===18;
      }),
      pcCode:()=>secret,calendarSecure:()=>true,leases:true,isOnline:()=>true,
      onRawQuery:()=>{rawCalls++},
    });
  }
  async function startup(s,devices=[]){
    await s.phoneLayout.init();
    const loaded=await s.cloudDevices.init(devices);
    await s.cloudCalendar.init();
    assert.equal(await s.listening.init(),true);
    await s.aiShares.init();await s.companionBackup.init();await s.activity.init();
    await s.system.init();await s.ops.init();
    return loaded;
  }
  async function backup(s,payload){
    const body=Buffer.from(JSON.stringify(payload)),ts=String(Date.now()),nonce=randomBytes(16).toString('hex'),
      hash=createHash('sha256').update(body).digest('hex'),proof=createHmac('sha256',secret).update('companion-backup|'+ts+'|'+nonce+'|'+hash).digest('hex');
    const req=Readable.from([body]);req.method='POST';
    req.headers={'x-ytmr-time':ts,'x-ytmr-nonce':nonce,'x-ytmr-proof':proof};
    let status,data;
    await s.companionBackup.handle(req,{writeHead(code){status=code;},end(str){data=JSON.parse(str);}});
    return {status,data};
  }
  async function allRows(){
    // A single real D1 provider transaction, trusted fixture-only reads.
    const names=Object.keys(schemas).sort();
    const {rows}=await adapter.read(names.map(name=>statements('d1',name).page(null,512)));
    return Object.fromEntries(names.map((name,i)=>[name,rows[i].map(row=>canonicalRow(name,row))]));
  }
  function sampleRow(name){
    // Same exact wire-value kinds as the existing synthetic Turso app smoke;
    // fill only tables not already exercised by the nine service workloads.
    const item={text:'synthetic-only',uuid:'550e8400-e29b-41d4-a716-446655440000',
      date:'2024-02-29',timestamp:'2024-02-29T03:15:01.012345Z',
      json:'{"exact":90071992547409931234567891,"text":"בדיקה","items":[true,null]}',
      int16:1,int32:3,int64:'9223372036854775807',bytea:'00ff'};
    const value=Object.fromEntries(Object.entries(schemas[name].columns).map(([field,type])=>[field,item[type.replace(/\?$/,'')]]));
    if(name==='ytmr_device_activity_v1')value.at_ms='-9223372036854775808';
    if(name==='ytmr_relay_sessions_v1')value.ended_ms=null;
    return canonicalRow(name,value);
  }
  try{
    await connect();
    assert.equal((await run([stmt("SELECT count(*) AS n FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name<>'_cf_KV'")]))[0][0].n,0);
    await run([...migration(undefined,'d1'),...fenceMigration(),...receiptMigration()]);
    // Admin-only local fixture precondition, never a production activation API.
    await run([stmt("UPDATE "+GUARD+" SET phase='active',epoch=CAST(?1 AS INTEGER) WHERE id=1",epoch)]);
    const actualSchema=(await run([stmt("SELECT name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger') AND name NOT GLOB 'sqlite_*' AND name<>'_cf_KV'")]))[0];
    const expectedSchema=new Map([...migration(undefined,'d1'),...fenceMigration(),...receiptMigration()].filter(x=>x.sql.startsWith('CREATE ')).map(({sql})=>{
      const match=/^CREATE (?:TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)? (?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);
      return [match[1]||match[2],sql.replace(' IF NOT EXISTS','')];
    }));
    const mismatch=actualSchema.filter(x=>expectedSchema.get(x.name)!==x.sql);
    assert.deepEqual(mismatch,[{name:'_cf_METADATA',sql:'CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )'}]);
    const s=service();assert.deepEqual(await startup(s,[dev]),[dev]);assert.equal(schemaChecks,9);
    await s.cloudDevices.setAccess(dev.id,'calendar',true);
    const revision=(await adapter.inspect()).revision;
    assert.equal((await s.cloudDevices.lookup(dev.id)).calendar,true);
    assert.equal((await adapter.inspect()).revision,revision,'plain named read has no writer ticket/revision bump');
    const snap={at:Date.now(),events:[{title:'Synthetic'}]};
    await s.cloudCalendar.writeSnapshot(room,snap);
    assert.deepEqual(await s.cloudCalendar.loadSnapshots(),[[room,snap]]);
    assert.deepEqual(await s.cloudCalendar.vapid({synthetic:'key'}),{synthetic:'key'});
    await s.cloudCalendar.subscribe('https://example.invalid/synthetic',room,'test-key',{auth:'fake'});
    assert.equal((await s.cloudCalendar.loadSubscriptions('test-key'))[0].roomKey,room);
    await s.activity.record(owner,{id:dev.id,name:'Fixture'},'paired');assert.equal(await s.activity.flush(),true);
    assert.equal((await s.activity.list(owner)).length,1);assert.equal((await s.activity.list('foreign-owner')).length,0);
    const {share}=await s.aiShares.manage(room,{action:'create',source:'0123456789abcdef0123456789abcdef',mode:'document',allowOffline:true,consent:true});
    assert.equal((await s.aiShares.sync(room,{action:'publish',id:share.id,configVersion:share.configVersion,paragraphs:['Fictional']})).revision,1);
    assert.equal((await s.aiShares.manage(foreign,{action:'list'})).shares.length,0);
    assert.equal((await backup(s,{action:'put',token:owner,envelope:'YWJj'})).status,200);
    assert.equal((await backup(s,{action:'get',token:owner})).data.envelope,'YWJj');
    assert.equal((await backup(s,{action:'get',token:'other-synthetic-abcdefghijkl'})).status,404);
    await s.phoneLayout.save(room,layout);assert.deepEqual((await s.phoneLayout.load(room)).layout,layout);
    await s.listening.request(room,'configure',{settings:{enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0}});
    assert.equal((await s.listening.request(room,'settings',{})).settings.enabled,true);
    s.system.transition(owner,'pc',true);assert.equal(await s.system.flush(),true);
    assert((await s.system.history(owner)).entries.some(e=>e.kind==='pc_connected'));
    await s.ops.setPreference(owner,{push:true});s.ops.emit(owner,'pc_connected');
    s.ops.sample(owner,'phone',25);s.ops.measure('SELECT 1',12,true);
    assert.equal(await s.ops.flush(),true);assert.equal(s.ops.preference(owner).push,true);
    assert.equal(rawCalls,0);
    // Exact schema plus each canonical row is validated by capture. The
    // service workload legitimately leaves some rarely-used tables empty;
    // cover the remaining wire formats with static internal fixture upserts,
    // each still guarded by the actual D1 write transaction.
    const serviceRows=await allRows();
    const covered=Object.keys(serviceRows).filter(name=>serviceRows[name].length>0);
    for(const name of ['ytmr_devices_v1','ytmr_calendar_v1','ytmr_device_activity_v1',
      'ytmr_ai_shares_v1','ytmr_companion_backup_v1','ytmr_phone_layout_v1','ytmr_listening_settings_v1',
      'ytmr_connections_v1','ytmr_ops_prefs_v1'])assert(covered.includes(name),name);
    const extras=Object.keys(serviceRows).filter(name=>serviceRows[name].length===0);
    if(extras.length)await adapter.write(epoch,extras.map(name=>statements('d1',name).upsert(sampleRow(name))));
    const complete=await allRows();
    assert.equal(Object.keys(complete).length,18);
    assert(Object.values(complete).every(rows=>rows.length>0));
    for(const name of extras)assert.deepEqual(complete[name],[sampleRow(name)]);
    const captured=await adapter.capture();assert.equal(captured.seal.tables,18);
    assert.match(captured.seal.digest,/^[a-f0-9]{64}$/);
    assert.equal(rawCalls,0);
    // A fresh actual workerd process and D1 binding must observe the same
    // exact canonical snapshot before any constructor can perform writes.
    await mf.dispose();mf=start();await connect();
    assert.deepEqual(await adapter.capture(),captured);
    assert.deepEqual(await allRows(),complete);
    const restored=service();
    assert.deepEqual(await startup(restored),[{...dev,calendar:true}]);
    assert.deepEqual(await restored.cloudCalendar.loadSnapshots(),[[room,snap]]);
    assert.equal((await restored.activity.list(owner)).length,1);
    assert.equal((await restored.aiShares.manage(room,{action:'list'})).shares.length,1);
    assert.equal((await backup(restored,{action:'get',token:owner})).data.envelope,'YWJj');
    assert.deepEqual((await restored.phoneLayout.load(room)).layout,layout);
    assert.equal((await restored.listening.request(room,'settings',{})).settings.enabled,true);
    assert((await restored.system.history(owner)).entries.some(e=>e.kind==='pc_connected'));
    assert.equal(restored.ops.preference(owner).push,true);
    assert.equal(rawCalls,0);assert.equal(schemaChecks,18);
    rejectSchema=true;
    await assert.rejects(service().cloudDevices.init([]),/schema not verified/);
    rejectSchema=false;
    // Freeze through the actual adapter's guarded snapshot/CAS, not an
    // artificial read-only flag. No claim of an independent authority.
    const sealed=await adapter.freeze(await adapter.capture());
    assert.equal(sealed.tables,18);
    await assert.rejects(restored.cloudDevices.lookup(dev.id),/Synthetic local writer not confirmed/);
    await assert.rejects(restored.cloudDevices.setAccess(dev.id,'calendar',false),/Synthetic local writer not confirmed/);
    assert.equal(rawCalls,0);
    console.log('Local workerd service workload populated',covered.length,'of 18 tables; canonical-only fixtures filled',extras.length);
  }finally{
    await mf.dispose();await rm(dir,{recursive:true,force:true});
  }
});
