'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {randomBytes,createHash}=require('node:crypto');
const {gzipSync}=require('node:zlib');
const {createArchiveCopy,readVerifiedArchive,manifestKey,stageKey,previousKey,partKey,MAX_CALLS}=require('./cloud-archive-copy');
// This file can run next to production server modules or in the isolated
// phase scratch checkout. All database handles below are in-memory fixtures.
function local(name){try{return require('./'+name);}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;return require('../../ytm-mc2-phase6/source/server/'+name);}}
const {turso}=local('cloud-atomic');
const {codec}=local('cloud-manager');
const {recover,readTurso}=local('cloud-recovery');
const sha=s=>createHash('sha256').update(s).digest('hex');
const path='snapshot-3.gz.enc',table='ytmr_layout_replica_v1';
function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE '+table+' (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  db.prepare('INSERT INTO '+table+' VALUES (?,?)').run('unrelated-layout','preserve');
  const crypt=codec('synthetic-test-only-key');
  let source,calls=0;
  const runAtomic=turso(async ({steps})=>{
    calls++;
    const results=[],errors=[];
    const allowed=c=>!c||(c.type==='not'?!allowed(c.cond):!!results[c.step]&&!errors[c.step]);
    for(const {condition,stmt} of steps){
      if(!allowed(condition)){results.push(null);errors.push(null);continue;}
      try{
        const bind=(stmt.args||[]).map(a=>a.type==='null'?null:a.type==='integer'?BigInt(a.value):a.value);
        const q=db.prepare(stmt.sql);q.setReadBigInts(true);
        const cols=q.columns().map(({name})=>({name}));
        const rows=q.all(...bind).map(row=>cols.map(({name})=>row[name]===null?{type:'null'}:{type:typeof row[name]==='bigint'?'integer':'text',value:String(row[name])}));
        results.push({cols,rows});errors.push(null);
      }catch(e){results.push(null);errors.push({message:e.message});}
    }
    return {step_results:results,step_errors:errors};
  });
  const get=id=>db.prepare('SELECT payload FROM '+table+' WHERE id=?').get(id)?.payload??null;
  const set=(id,value)=>db.prepare('INSERT INTO '+table+' VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(id,value);
  function make(n,{large=false}={}){
    const bytes=gzipSync(JSON.stringify({ytmr_docs_v1:[{id:'fixture-'+n,wide:'9223372036854775807',...(large?{data:randomBytes(400000).toString('base64')}:{})}]}));
    return {payload:crypt.seal(bytes,path),savedAt:'2026-12-24T12:00:0'+n+'.123456Z'};
  }
  function use(value){source=value;}
  function copier(extra={}){return createArchiveCopy({runAtomic,crypt,readSource:async()=>({...source}),confirmSource:async p=>source.savedAt===p.savedAt&&sha(source.payload)===p.digest&&source.payload.length===p.bytes,validateArchive:recover,budget:()=>true,...extra});}
  const read=(extra={})=>readVerifiedArchive({runAtomic,crypt,path,validateArchive:recover,...extra});
  return {db,crypt,runAtomic,get,set,make,use,copier,read,calls:()=>calls};
}
const stageWrite=ops=>ops.some(o=>o.sql.startsWith('INSERT INTO '+table)&&o.params[0]===stageKey(path));
const partWrite=ops=>ops.some(o=>o.sql.startsWith('INSERT INTO '+table)&&o.sql.endsWith('DO NOTHING'));
const publishing=ops=>ops.some(o=>o.sql.startsWith('INSERT INTO '+table)&&o.params[0]===manifestKey(path));
function decode(f,key){return JSON.parse(f.crypt.open(f.get(key),'ytmr-archive-proof-v2:'+path).toString());}
test('authenticated copy, same-generation dedup, exact multipart readback and bounded previous retention',async t=>{
  const f=fixture(t),one=f.make(1,{large:true}),two=f.make(2,{large:true}),three=f.make(3);
  f.use(one);const first=await f.copier().copy(path);assert.equal(first.status,'verified');assert.equal(first.eligible,false);assert(first.parts>=2);assert(first.calls<=MAX_CALLS);
  assert.equal((await f.read()).value,one.payload);
  assert.equal((await f.copier().copy(path)).deduplicated,true);
  const firstProof=decode(f,manifestKey(path));
  f.use(two);await f.copier().copy(path);assert.equal((await f.read()).value,two.payload);assert.equal((await f.read({previous:true})).value,one.payload);
  f.use(three);await f.copier().copy(path);assert.equal((await f.read()).value,three.payload);assert.equal((await f.read({previous:true})).value,two.payload);
  for(let i=0;i<firstProof.parts;i++)assert.equal(f.get(partKey(path,firstProof.generation,i)),null);
  assert.equal(f.get(stageKey(path)),null);
  assert.equal(f.get('unrelated-layout'),'preserve');
  f.use(two);await assert.rejects(f.copier().copy(path),/Older source/);
  f.use({...one,savedAt:three.savedAt});await assert.rejects(f.copier().copy(path),/Conflicting source/);
  assert.equal((await f.read()).value,three.payload);
});
test('lost stage, part and publication acknowledgements never blind replay or lose verified generation',async t=>{
  const f=fixture(t),one=f.make(1,{large:true}),two=f.make(2);f.use(one);
  let loseStage=true,losePart=true,losePublish=true;
  const wrapper=async ops=>{
    const result=await f.runAtomic(ops);
    if(loseStage&&stageWrite(ops)){loseStage=false;throw Error('stage lost');}
    if(losePart&&partWrite(ops)){losePart=false;throw Error('part lost');}
    if(losePublish&&publishing(ops)){losePublish=false;throw Error('publish lost');}
    return result;
  };
  await assert.rejects(f.copier({runAtomic:wrapper}).copy(path),/stage lost/);
  assert(f.get(stageKey(path)));assert.equal(f.get(manifestKey(path)),null);
  assert.equal((await f.copier({runAtomic:wrapper}).copy(path)).status,'verified');
  assert.equal((await f.read()).value,one.payload);assert.equal(f.get(stageKey(path)),null);
  f.use(two);await f.copier().copy(path);assert.equal((await f.read({previous:true})).value,one.payload);
});
test('concurrent newer source fences stale uploader, discards obsolete stage only, and keeps previous archive',async t=>{
  const f=fixture(t),baseline=f.make(1),old=f.make(2,{large:true}),fresh=f.make(3);
  f.use(baseline);await f.copier().copy(path);f.use(old);
  let enter,release,paused=false;
  const entered=new Promise(r=>{enter=r;}),resume=new Promise(r=>{release=r;});
  const delayed=async ops=>{
    if(!paused&&partWrite(ops)){paused=true;enter();await resume;}
    return f.runAtomic(ops);
  };
  const first=f.copier({runAtomic:delayed}).copy(path);
  const rejected=assert.rejects(first);
  await entered;
  const stage=decode(f,stageKey(path));
  f.use(fresh);await f.copier().copy(path);
  release();await rejected;
  for(let i=0;i<stage.parts;i++)assert.equal(f.get(partKey(path,stage.generation,i)),null);
  assert.equal((await f.read()).value,fresh.payload);assert.equal((await f.read({previous:true})).value,baseline.payload);
  assert.equal(f.get(stageKey(path)),null);
});
test('corrupted staged chunk, corrupted authenticated manifest, and corrupt source fail closed',async t=>{
  const f=fixture(t),one=f.make(1,{large:true}),two=f.make(2);f.use(one);
  let stop=true;
  const interrupted=async ops=>{if(stop&&partWrite(ops))throw Error('offline');return f.runAtomic(ops);};
  await assert.rejects(f.copier({runAtomic:interrupted}).copy(path));
  const staged=decode(f,stageKey(path));f.set(partKey(path,staged.generation,0),'corrupt');
  await assert.rejects(f.copier().copy(path),/part conflict/);
  f.use(two);await f.copier().copy(path);assert.equal((await f.read()).value,two.payload);
  const manifest=f.get(manifestKey(path));f.set(manifestKey(path),'invalid');
  await assert.rejects(f.read({readLegacy:()=>one.payload}),/Invalid authenticated archive proof/);
  f.set(manifestKey(path),manifest);
  const current=decode(f,manifestKey(path));f.set(partKey(path,current.generation,0),'corrupt');
  await assert.rejects(f.read({readLegacy:()=>one.payload}),/Missing archive part/);
  f.use({...one,payload:'A'.repeat(40)});await assert.rejects(f.copier().copy(path));
});
test('legacy slot remains read-compatible without dated proof; no fallback when v2 exists',async t=>{
  const f=fixture(t),one=f.make(1);f.set(sha('archive:'+path+':a:0'),one.payload);f.set(sha('archive-manifest:'+path),'a:1:'+sha(one.payload));
  const readLegacy=p=>readTurso({access:async id=>f.get(id)},p);
  const legacy=await f.read({readLegacy});assert.equal(legacy.legacy,true);assert.equal(legacy.savedAt,null);assert.equal(legacy.value,one.payload);
  f.use(one);await f.copier().copy(path);assert.equal((await f.read({readLegacy})).legacy,false);
  assert.equal(f.get(sha('archive:'+path+':a:0')),one.payload);
});
test('unexpected inbound archive-table dependency blocks mutation without touching unrelated referenced row',async t=>{
  const f=fixture(t),one=f.make(1);f.use(one);
  f.db.exec('CREATE TABLE unrelated_reference(id INTEGER PRIMARY KEY,ref TEXT REFERENCES '+table+"(id) ON DELETE CASCADE); INSERT INTO unrelated_reference VALUES(1,'unrelated-layout')");
  await assert.rejects(f.copier().copy(path));assert.equal(f.get('unrelated-layout'),'preserve');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM unrelated_reference').get().n,1);
  assert.equal(f.get(manifestKey(path)),null);assert.equal(f.get(stageKey(path)),null);
});

test('quota reserve blocks staging and an independent dated read high-water rejects rollback',async t=>{
  const f=fixture(t),one=f.make(1),two=f.make(2);f.use(one);
  await assert.rejects(f.copier({budget:()=>false}).copy(path),/budget reserved/);
  assert.equal(f.calls(),0);
  let asked;
  await assert.rejects(f.copier({reserve:n=>{asked=n;return false;}}).copy(path),/budget reserved/);
  assert.equal(asked,6);assert.equal(f.get(stageKey(path)),null);
  await f.copier().copy(path);
  await assert.rejects(f.read({minimumSavedAt:two.savedAt}),/proof rollback/);
  assert.equal((await f.read({minimumSavedAt:one.savedAt})).value,one.payload);
  f.use(two);await f.copier().copy(path);
  assert.equal((await f.read({minimumSavedAt:two.savedAt})).value,two.payload);
  await assert.rejects(f.read({previous:true,minimumSavedAt:two.savedAt}),/proof rollback/);
});
