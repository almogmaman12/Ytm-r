'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const {migration}=require('./cloud-portable');
const {operations}=require('./cloud-operations');
const atomic=require('./cloud-atomic');
const {createListeningStore,groupHistory}=require('./listening-stats');
const scope='a'.repeat(64),other='b'.repeat(64);
const enabled={enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0};
const at=Date.parse('2026-12-03T23:59:50Z');
const range={from:'2026-12-03',to:'2026-12-04'};
const song=(position,extra={})=>({title:'Test song',artist:'Artist',videoId:'abcdefghijk',duration:180,site:'ytm',playing:true,position,speed:1,...extra});
const cover='https://lh3.googleusercontent.com/sample-art=w120-h120';

function sqlite(t,provider){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let initialized=0;
  const initialize=async()=>{initialized++;for(const {sql} of migration(undefined,provider==='Cloudflare D1'?'d1':'turso'))db.exec(sql);};
  if(provider==='Cloudflare D1'){
    return {initialize,getInitializations:()=>initialized,run:atomic.d1({withSession(mode){
      assert.equal(mode,'first-primary');
      return {prepare(sql){return {sql,params:[],bind(...params){return {sql,params};}};},async batch(commands){
        db.exec('BEGIN');
        try{const rows=commands.map(({sql,params})=>({success:true,results:db.prepare(sql).all(...params)}));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}
      }};
    }})};
  }
  function ok(condition,results,errors){if(!condition)return true;return condition.type==='not'?!ok(condition.cond,results,errors):!!results[condition.step]&&!errors[condition.step];}
  return {initialize,getInitializations:()=>initialized,run:atomic.turso(async({steps})=>{
    const step_results=[],step_errors=[];
    for(const {condition,stmt} of steps){
      if(!ok(condition,step_results,step_errors)){step_results.push(null);step_errors.push(null);continue;}
      try{
        const args=(stmt.args||[]).map(arg=>arg.type==='integer'?BigInt(arg.value):arg.type==='null'?null:arg.value);
        const sql=db.prepare(stmt.sql);sql.setReadBigInts(true);
        const cols=sql.columns().map(({name})=>({name}));
        const rows=sql.all(...args).map(row=>cols.map(({name})=>{const v=row[name];return v===null?{type:'null'}:{type:typeof v==='bigint'?'integer':'text',value:String(v)};}));
        step_results.push({cols,rows});step_errors.push(null);
      }catch(e){step_results.push(null);step_errors.push({message:e.message});}
    }
    return {step_results,step_errors};
  })};
}
async function pg(t){
  const db=new PGlite();t.after(()=>db.close());
  const query=async(sql,params)=>(await db.query(sql,params)).rows;
  let initialized=0;
  return {initialize:async()=>{initialized++;await createListeningStore(query).init();},getInitializations:()=>initialized,run:atomic.postgres(fn=>db.transaction(tx=>fn(async(sql,params)=>(await tx.query(sql,params)).rows)))};
}
for(const provider of ['Neon','Supabase','Cloudflare D1','Turso']){
  test(provider+' listening service named operation integration',async t=>{
    let clock=at,loseAck=true;
    const f=provider==='Neon'||provider==='Supabase'?await pg(t):sqlite(t,provider);
    const ops=operations(provider,f.run);
    const wrapped={...ops,async upsertListening(rows){const proof=await ops.upsertListening(rows);if(loseAck){loseAck=false;throw Error('lost commit ACK');}return proof;}};
    const store=createListeningStore(null,()=>clock,{operations:wrapped,schemaInitializer:f.initialize});
    assert.equal(await store.init(),true);await store.init();assert.equal(f.getInitializations(),1);
    store.observe(scope,song(0),clock);store.observe(scope,song(10),clock+10000);await store.flush();
    assert.equal((await store.request(scope,'read',range)).stats.ms,0);
    await store.request(scope,'configure',{settings:enabled});
    store.observe(scope,song(0),clock);store.observe(scope,song(15,{art:cover}),clock+15000);store.observe(scope,song(30,{art:cover}),clock+30000);
    await store.flush();assert(store.pendingCount()>0,'unknown commit retains pending observations');
    await store.flush();assert.equal(store.pendingCount(),0);
    const result=await store.request(scope,'read',range);
    assert.equal(result.stats.ms,30000);assert.equal(result.stats.plays,1);assert.equal(result.stats.days,2);
    assert.equal(result.stats.topTracks[0].art,cover);assert.equal(result.stats.topArtists[0].art,cover);
    assert.deepEqual(result.stats.daily.map(r=>r.ms),[10000,20000]);
    const page=await store.request(scope,'export',range);
    assert.equal(page.rows.length,2);assert.equal(page.rows.reduce((a,b)=>a+BigInt(b.listened),0n),30000n);
    assert.equal(page.next,null);
    await assert.rejects(store.request(scope,'read',range,true),/private/);
    await store.request(scope,'configure',{settings:{...enabled,allowPaired:true}});
    assert.deepEqual((await store.request(scope,'settings',{},true)).settings,{enabled:true});
    assert.equal((await store.request(scope,'read',range,true)).stats.ms,30000);
    await assert.rejects(store.request(scope,'export',range,true));
    await assert.rejects(store.request(scope,'clear',{confirm:true},true));
    assert.equal((await store.request(other,'read',range)).stats.ms,0);
    const restarted=createListeningStore(null,()=>clock,{operations:ops});await restarted.init();
    assert.equal(restarted.prefs(scope).allowPaired,true);
    await store.request(scope,'clear',{confirm:true});await store.flush();
    assert.equal((await store.request(scope,'read',range)).stats.ms,0);
    const synthetic=id=>({room:scope,id,day:'2000-01-01',track:'ytm:abcdefghijk',title:'Test song',artist:'Artist',site:'ytm',video_id:'abcdefghijk',art:cover,duration:180,started:'946684800000',ended:'946684810000',listened:'4503599627370497',plays:1,short:0});
    await ops.upsertListening([synthetic(randomUUID()),synthetic(randomUUID())]);
    const old={from:'2000-01-01',to:'2000-01-01'};
    const wide=await store.request(scope,'read',old);
    assert.equal(wide.stats.ms,'9007199254740994');assert.equal(wide.stats.topTracks[0].ms,'9007199254740994');assert.equal(wide.stats.daily[0].ms,'9007199254740994');
    // Individual values remain within signed int64; aggregate and rank
    // across that boundary identically on each native dialect.
    const wideId=randomUUID(),otherId=randomUUID();
    const historical=(id,day,listened,rest={})=>({...synthetic(id),day,listened,...rest});
    await ops.upsertListening([
      historical(wideId,'2000-01-02','9223372036854775807'),
      historical(wideId,'2000-01-03','2'),
      historical(otherId,'2000-01-02','9223372036854775806',{artist:'Other Artist',title:'Other Song',track:'ytm:zyxwvutsrqp',video_id:'zyxwvutsrqp'}),
      historical(randomUUID(),'2000-01-03','-1',{artist:'Other Artist',title:'Other Song',track:'ytm:zyxwvutsrqp',video_id:'zyxwvutsrqp'})
    ]);
    const extended=await ops.listeningStats(scope,'2000-01-02','2000-01-03');
    assert.equal(extended.ms,'18446744073709551614');
    assert.equal(extended.topTracks[0].ms,'9223372036854775809');
    assert.equal(extended.topTracks[1].ms,'9223372036854775805');
    assert.equal(extended.topArtists[0].ms,'9223372036854775809');
    assert.equal(extended.daily[0].ms,'18446744073709551613');
    assert.equal(extended.daily[1].ms,'1');
    assert.equal(extended.history.find(r=>r.id===wideId).ms,'9223372036854775809');

    await store.request(scope,'configure',{settings:{...enabled,retentionDays:30}});
    await store.prune();assert.equal((await store.request(scope,'read',old)).stats.ms,0);
  });
}
test('grouped history preserves exact totals beyond JS safe integer range',()=>{
  const first={title:'Test',artist:'Artist',site:'ytm',video_id:'abcdefghijk',duration:180,started:at+20000,ended:at+30000,ms:'4503599627370497',plays:1};
  const second={...first,started:at+10000,ended:at+20000};
  const grouped=groupHistory([first,second]);
  assert.equal(grouped.length,1);assert.equal(grouped[0].ms,'9007199254740994');assert.equal(grouped[0].plays,2);
});
