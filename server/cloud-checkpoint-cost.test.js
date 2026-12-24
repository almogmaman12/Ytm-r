'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {migration,schemaVersion,schemas,statements,canonicalRow}=require('./cloud-portable');
const {planHints,copyWithHints}=require('./cloud-checkpoint-cost');
const tables=Object.keys(schemas).sort(),table='ytmr_calendar_v1';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const base='9007199254740993',current='9007199254740994';
const entry=(keys,revision=current)=>({schema:schemaVersion,revision,keys:keys.map(room_key=>({table,key:{room_key}}))});
function fixture(t){
  const source=new DatabaseSync(':memory:'),target=new DatabaseSync(':memory:');
  t.after(()=>{source.close();target.close();});
  const read=(db,op)=>db.prepare(op.sql).all(...op.params);
  const write=(db,op)=>db.prepare(op.sql).run(...op.params);
  for(const db of [source,target]){for(const step of migration())db.exec(step.sql);db.exec('BEGIN');
    const upsert=statements('turso',table).upsert;
    for(let i=0;i<10000;i++)write(db,upsert({room_key:'room-'+String(i).padStart(5,'0'),at_ms:'100',data:'{"label":"before"}'}));
    db.exec('COMMIT');}
  for(const tableName of tables.filter(x=>x==='ytmr_connections_v1'))for(const db of [source,target])write(db,statements('turso',tableName).upsert({id:'other-table',scope:'*',kind:'relay_started',at_ms:'1'}));
  const upsert=v=>write(source,statements('turso',table).upsert(v));
  upsert({room_key:'room-00001',at_ms:'9223372036854775807',data:'{"wide":9223372036854775807}'});
  write(source,statements('turso',table).remove({room_key:'room-00002'}));
  upsert({room_key:'room-new',at_ms:'101',data:'{"label":"new"}'});
  let verificationRows=0,discoveryRows=0,ordinaryCalls=0,savepoints=0;
  function inventory(db,name,phase){
    const tableOps=statements('turso',name),rows=[];let after=null;
    while(true){const page=read(db,tableOps.page(after,512));
      if(phase==='verification')verificationRows+=page.length;
      if(phase==='discovery')discoveryRows+=page.length;
      for(const row of page)rows.push(canonicalRow(name,row));
      if(page.length<512)break;
      after=Object.fromEntries(schemas[name].keys.map(k=>[k,page.at(-1)[k]]));}
    return rows;
  }
  function full(db){return hash(tables.map(name=>[name,inventory(db,name,'verification')]));}
  const expectedDigest=full(source);full(target); // initial proof checks
  return {source,target,expectedDigest,full,
    options:{base,current,changed:[table],expectedDigest,
      readSource:(name,key)=>{const result=read(source,statements('turso',name).read(key));discoveryRows+=result.length;return result[0]??null;},
      readTarget:(name,key)=>{const result=read(target,statements('turso',name).read(key));discoveryRows+=result.length;return result[0]??null;},
      removeTarget:(name,key)=>write(target,statements('turso',name).remove(key)),
      insertTarget:(name,row)=>write(target,statements('turso',name).upsert(row)),
      async withSavepoint(work){savepoints++;target.exec('SAVEPOINT hinted');try{await work();target.exec('RELEASE hinted');}catch(e){target.exec('ROLLBACK TO hinted; RELEASE hinted');throw e;}},
      verifyTarget:()=>full(target),
      ordinaryCopy:()=>{ordinaryCalls++; // independently recompute full key manifests
        const from=inventory(source,table,'discovery'),to=inventory(target,table,'discovery');
        const a=new Map(from.map(r=>[r.room_key,r])),b=new Map(to.map(r=>[r.room_key,r]));
        target.exec('BEGIN');try{for(const [k,r] of b)if(JSON.stringify(a.get(k))!==JSON.stringify(r))write(target,statements('turso',table).remove({room_key:k}));
          for(const [k,r] of a)if(JSON.stringify(b.get(k))!==JSON.stringify(r))write(target,statements('turso',table).upsert(r));
          target.exec('COMMIT');}catch(e){target.exec('ROLLBACK');throw e;}}
    },stats:()=>({verificationRows,discoveryRows,ordinaryCalls,savepoints})};
}

test('journal hints keep exact revision and key bounds and reject gaps or unsupported bulk events',()=>{
  assert.equal(planHints({base,current,journal:[entry(['a','a','b'])],changed:[table]}).length,2);
  assert.equal(planHints({base,current,journal:[],changed:[table]}),null);
  assert.equal(planHints({base,current,journal:[entry(['a'],'9007199254740995')],changed:[table]}),null);
  assert.equal(planHints({base,current,journal:[{...entry(['a']),schema:999}],changed:[table]}),null);
  assert.equal(planHints({base,current,journal:[{...entry(['a']),truncate:true}],changed:[table]}),null);
  assert.equal(planHints({base,current,journal:[entry(['a'])],changed:[table,'ytmr_devices_v1']}),null);
});

test('three keys out of 10,000: actual returned discovery rows drop while all full proof reads remain',async t=>{
  const normal=fixture(t),hinted=fixture(t);
  const a=await copyWithHints({...normal.options,journal:[]});
  const b=await copyWithHints({...hinted.options,journal:[entry(['room-00001','room-00002','room-new'])]});
  assert.equal(a.method,'ordinary');assert.equal(b.method,'hints');assert.equal(b.eligible,false);
  const ordinary=normal.stats(),optimized=hinted.stats();
  assert.equal(ordinary.verificationRows,optimized.verificationRows);
  assert.equal(ordinary.discoveryRows,20000);assert.equal(optimized.discoveryRows,4);
  assert.equal(optimized.ordinaryCalls,0);assert.equal(b.candidateReads,6);
  assert.equal(hinted.full(hinted.target),hinted.expectedDigest);
  t.diagnostic(`Synthetic rows returned for discovery: ${ordinary.discoveryRows} -> ${optimized.discoveryRows}; full proof rows in each path: ${ordinary.verificationRows}. Indexed point lookups: ${b.candidateReads}. Not provider billing or measured production compute.`);
});

test('contiguous but incomplete journal rolls back tentative rows and falls back with complete verification',async t=>{
  const f=fixture(t);
  const result=await copyWithHints({...f.options,journal:[entry(['room-00001','room-new'])]});
  assert.equal(result.method,'ordinary');assert.equal(result.fullVerifications,2);assert.equal(f.stats().ordinaryCalls,1);
  assert.equal(f.full(f.target),f.expectedDigest);
});

test('unknown corruption fails full verification rather than promoting or trusting a valid-looking journal',async t=>{
  const f=fixture(t);f.target.exec("UPDATE ytmr_connections_v1 SET kind='corrupt'");
  await assert.rejects(copyWithHints({...f.options,journal:[entry(['room-00001','room-00002','room-new'])]}),/Checkpoint verification failed/);
});

test('uncertain operation or rollback never triggers a replay or ordinary copy',async t=>{
  const f=fixture(t);
  await assert.rejects(copyWithHints({...f.options,journal:[entry(['room-00001','room-00002','room-new'])],
    withSavepoint:async work=>{try{await f.options.withSavepoint(work);}catch{}throw Error('Lost rollback acknowledgement');}}),/Lost rollback acknowledgement/);
  assert.equal(f.stats().ordinaryCalls,0);
});

test('a wrapper that skips its callback cannot fabricate checkpoint evidence',async t=>{
  const f=fixture(t);
  await assert.rejects(copyWithHints({...f.options,journal:[entry(['room-00001','room-00002','room-new'])],
    withSavepoint:async()=>{}}),/Missing checkpoint verification/);
  assert.equal(f.stats().ordinaryCalls,0);
});
