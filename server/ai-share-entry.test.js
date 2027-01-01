'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {PGlite}=require('@electric-sql/pglite');
const {createAiShares}=require('./ai-shares');
const {parseWorkSchedule}=require('./work-schedule');

for(const mode of ['legacy','postgres','d1','turso'])test('AI links exercise real migrations, snapshots and readback over HTTP ('+mode+')', async t=>{
  const sqlite=mode==='d1'||mode==='turso';
  const db=sqlite?new (require('node:sqlite').DatabaseSync)(':memory:'):new PGlite();
  t.after(()=>db.close());
  const asText=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,v])=>[key,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
  // Test-only exact inspection statements, not a runtime SQL dialect rewriter.
  const sqliteInspection=new Map([
    ['SELECT secret_hash FROM ytmr_ai_shares_v1 WHERE id=$1','SELECT secret_hash FROM ytmr_ai_shares_v1 WHERE id=?1'],
    ['SELECT slot,secret_hash,config,history FROM ytmr_ai_shares_v1 WHERE id=$1','SELECT slot,secret_hash,config,history FROM ytmr_ai_shares_v1 WHERE id=?1'],
    ['SELECT history FROM ytmr_ai_shares_v1 WHERE id=$1','SELECT history FROM ytmr_ai_shares_v1 WHERE id=?1']
  ]);
  const query=async(sql,params)=>sqlite?asText(db.prepare(sqliteInspection.get(sql)||'FAIL UNSUPPORTED TEST QUERY').all(...params)):asText((await db.query(sql,params)).rows);
  const run=async batch=>{
    if(sqlite){
      db.exec('BEGIN IMMEDIATE');try{const rows=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}
    }
    await db.exec('BEGIN');try{const results=[];for(const {sql,params} of batch)results.push(await query(sql,params));await db.exec('COMMIT');return results;}catch(e){await db.exec('ROLLBACK');throw e;}
  };
  const namedOperations=mode==='legacy'?null:require('./cloud-app-ops').createAppOps(mode,run);
  let changeBeforeConfirm=false;
  const operations=namedOperations?{...namedOperations,confirmShareAccess:async(id,hash,access,expected)=>{
    if(changeBeforeConfirm){
      changeBeforeConfirm=false;
      const prior=JSON.parse(expected.config);
      const next={...prior,allowOffline:false,configVersion:'f'.repeat(32)};
      const updated=await namedOperations.reconfigureShare(expected.room,id,{config:JSON.stringify(next),history:expected.history,synced:expected.synced,
        expectedConfig:expected.config,expectedHistory:expected.history});
      assert(updated,'concurrent configuration change committed');
    }
    return namedOperations.confirmShareAccess(id,hash,access,expected);
  }}:null;
  const schemaInitializer=sqlite?async()=>{
    await run(require('./cloud-portable').migration(undefined,mode));
    await require('./cloud-checkpoints').inventory({provider:mode,run});
  }:null;
  let online=true,time=Date.parse('2026-12-21T06:00:00Z');
  const opts={isOnline:()=>online,now:()=>time,operations,schemaInitializer};
  const roomA='a'.repeat(64),roomB='b'.repeat(64);
  let api=createAiShares(query,opts);
  await api.init();
  const server=http.createServer((req,res)=>api.handle(req,res));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const get=(path,opts)=>fetch('http://127.0.0.1:'+server.address().port+path,opts);
  const input={action:'create',source:'0123456789abcdef0123456789abcdef',mode:'document',allowOffline:true};
  await assert.rejects(api.manage(roomA,input),{status:400});
  const {share,url}=await api.manage(roomA,{...input,consent:true});
  const {id,configVersion}=share;
  assert.match(share.linkVersion,/^[0-9a-f]{24}$/);
  assert.equal((await api.manage(roomA,{action:'list'})).shares[0].linkVersion,share.linkVersion);
  const target=await api.sync(roomA,{action:'select',id});
  assert.equal(target.shares.length,1);
  assert.equal(target.shares[0].id,id);
  assert.equal(target.shares[0].configVersion,configVersion);
  assert.doesNotMatch(JSON.stringify(target),/secret_hash|linkVersion/);
  await assert.rejects(api.sync(roomB,{action:'select',id}),{status:404});
  await assert.rejects(api.manage(roomA,{action:'select',id}),{status:400});
  const p={action:'publish',id,configVersion};
  assert.match(url,/^\/ai\/v1\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await get(url)).status,503);
  assert.equal((await api.manage(roomB,{action:'list'})).shares.length,0);
  await assert.rejects(api.sync(roomB,{...p,paragraphs:['foreign']}),{status:404});
  await assert.rejects(api.manage(roomB,{action:'rotate',id}),{status:404});
  assert.equal((await api.sync(roomA,{...p,paragraphs:['A','B']})).revision,1);
  assert.equal((await api.sync(roomA,{...p,paragraphs:['A','B']})).changed,false);
  const overview=await get(url);
  assert.equal(overview.status,200);
  assert.equal(overview.headers.get('referrer-policy'),'no-referrer');
  assert.match(overview.headers.get('cache-control'),/no-store/);
  assert.match(overview.headers.get('x-robots-tag'),/noindex/);
  const data=await overview.json();
  assert.equal(data.count,2);
  const aId=data.sections[0].id;
  assert.equal((await get(url,{headers:{'If-None-Match':overview.headers.get('etag')}})).status,304);
  assert.equal((await get(url,{method:'POST'})).status,405);
  assert.equal((await (await get(url+'?view=section&id='+aId)).json()).paragraphs[0].text,'A');
  assert.equal((await (await get(url+'?view=search&q=B')).json()).paragraphs[0].text,'B');
  time+=1000;
  assert.equal((await api.sync(roomA,{...p,paragraphs:['A','C']})).revision,2);
  const changed=await (await get(url+'?view=changes&since=1')).json();
  assert.deepEqual(changed.added.map(x=>x.text),['C']);
  assert.equal(changed.order[0],aId);
  api=createAiShares(query,opts); // relay/module restart against same database
  await api.init();
  online=false;
  const stored=await (await get(url+'?view=full')).json();
  assert.equal(stored.stale,true);
  assert.equal(stored.revision,2);
  assert.deepEqual(stored.paragraphs.map(x=>x.text),['A','C']);
  const row=(await query('SELECT secret_hash FROM ytmr_ai_shares_v1 WHERE id=$1',[id]))[0];
  assert.match(row.secret_hash,/^[a-f0-9]{64}$/);
  assert.notEqual(row.secret_hash,url.split('/').pop());
  const {url:rotatedUrl,share:rotated}=await api.manage(roomA,{action:'rotate',id});
  assert.notEqual(rotated.linkVersion,share.linkVersion);
  assert.notEqual(rotatedUrl,url);
  assert.equal((await get(url)).status,404);
  assert.equal((await get(rotatedUrl)).status,200);
  await api.manage(roomA,{action:'revoke',id});
  await assert.rejects(api.sync(roomA,{action:'select',id}),{status:404});
  assert.equal((await get(rotatedUrl)).status,404);
  const revoked=(await query('SELECT slot,secret_hash,config,history FROM ytmr_ai_shares_v1 WHERE id=$1',[id]))[0];
  assert.deepEqual(revoked,{slot:null,secret_hash:null,config:'{}',history:'[]'});
  await assert.rejects(api.manage(roomA,{...input,consent:true}),{status:409});

  online=true;
  const schedule=await api.manage(roomA,{action:'create',consent:true,source:'0123456789abcdef1123456789abcdef',
    mode:'schedule',employee:'אופיר',allowIcs:true});
  const sp={action:'publish',id:schedule.share.id,configVersion:schedule.share.configVersion};
  const doc={paragraphs:['Confidential fixture heading'],tables:[[
    {cells:[{text:'22/12/2026',col:2,span:2}]},
    {cells:[{text:'קבלה',col:0},{text:'17:00–01:00',col:1},{text:'נטע, אופיר',col:2},{text:'אופירה',col:3}]}
  ]]};
  await assert.rejects(api.sync(roomA,{...sp,document:doc}),{status:400});
  const projected=parseWorkSchedule(doc,{employeeName:'אופיר',referenceDate:'2026-12-21'});
  assert.equal((await api.sync(roomA,{...sp,schedule:{shifts:projected.shifts}})).revision,1);
  const storedSchedule=(await query('SELECT history FROM ytmr_ai_shares_v1 WHERE id=$1',[schedule.share.id]))[0].history;
  assert.doesNotMatch(storedSchedule,/נטע|אופירה|Confidential/);
  const personal=await (await get(schedule.url)).json();
  assert.equal(personal.shifts.length,1);
  assert.equal(personal.totalHours,8);
  assert.equal(personal.name,'אופיר');
  assert.doesNotMatch(JSON.stringify(personal),/נטע|אופירה|Confidential|b{32}|roomA/);
  const ics=await (await get(schedule.url+'?view=ics')).text();
  assert.match(ics,/DTEND;TZID=Asia\/Jerusalem:20261223T010000/);
  const compact=await (await get(schedule.url+'?format=text')).text();
  assert.match(compact,/אופיר .*17:00–01:00.*קבלה/);
  t.diagnostic('Synthetic one-shift payload: '+Buffer.byteLength(JSON.stringify(personal))+
    ' JSON bytes, '+Buffer.byteLength(compact)+' text bytes');
  await api.sync(roomA,{...sp,schedule:{shifts:projected.shifts},warnings:['assumed_current_week']});
  const assumed=await (await get(schedule.url)).json();
  assert.equal(assumed.dateBasis,'assumed_current_week');
  assert.equal(assumed.warnings.length,1);
  assert.match(assumed.warnings[0],/assume the current week/);
  assert.match(await (await get(schedule.url+'?format=text')).text(),/assume the current week/);
  assert.match(await (await get(schedule.url+'?view=ics')).text(),/DESCRIPTION:Dates assume the current week/);
  assert.match(JSON.stringify(await (await get(schedule.url+'?view=changes&since=1')).json()),/assume the current week/);
  online=false;
  assert.equal((await get(schedule.url)).status,503);
  assert.equal((await get(schedule.url+'?view=ics')).status,503);
  if(namedOperations){
    online=true;
    const fixture=await api.manage(roomA,{action:'create',consent:true,source:'f123456789abcdef0123456789abcde0',mode:'document',allowOffline:true});
    await api.sync(roomA,{action:'publish',id:fixture.share.id,configVersion:fixture.share.configVersion,paragraphs:['PRIVATE SYNTHETIC CONTENT']});
    changeBeforeConfirm=true;
    const racing=await get(fixture.url+'?view=full');
    assert.equal(racing.status,404);
    assert.doesNotMatch(await racing.text(),/PRIVATE SYNTHETIC CONTENT/,'stale authorization cannot release a prepared response');
  }
});

// Deterministic races at completed local SQL boundaries. The peer instance
// simulates an independently authorized management/publication commit without
// sharing this instance's cache; no remote DB or real document is involved.
for(const mode of ['legacy','postgres','d1','turso'])test('unchanged AI heartbeat exact no-op, revoke/config race, lost ACK and cache invalidation ('+mode+')',async t=>{
  const sqlite=mode==='d1'||mode==='turso',db=sqlite?new (require('node:sqlite').DatabaseSync)(':memory:'):new PGlite();t.after(()=>db.close());
  const asText=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
  const baseQuery=async(sql,params=[])=>{assert(!sqlite,'Raw legacy SQL reached SQLite');return asText((await db.query(sql,params)).rows);};
  const run=async batch=>{if(sqlite){db.exec('BEGIN IMMEDIATE');try{const out=batch.map(({sql,params})=>db.prepare(sql).all(...params));db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
    await db.exec('BEGIN');try{const out=[];for(const {sql,params} of batch)out.push(await baseQuery(sql,params));await db.exec('COMMIT');return out;}catch(e){await db.exec('ROLLBACK');throw e;}};
  const baseOps=mode==='legacy'?null:require('./cloud-app-ops').createAppOps(mode,run);
  let hbCalls=0,readCalls=0,beforeManage=null,afterHeartbeat=null,afterRead=null,schemaReady=false;
  async function beat(fn){hbCalls++;const row=await fn();const next=afterHeartbeat;if(next){afterHeartbeat=null;const overridden=await next(row);if(overridden!==undefined)return overridden;}return row;}
  async function read(fn){readCalls++;const row=await fn();const next=afterRead;if(next){afterRead=null;await next(row);}return row;}
  async function manage(fn){const hook=beforeManage;if(hook){beforeManage=null;await hook();}return fn();}
  const query=async(sql,params)=>{
    if(sql.startsWith('UPDATE ytmr_ai_shares_v1 SET synced='))return beat(()=>baseQuery(sql,params));
    if(sql.startsWith('SELECT id,room,CAST(slot AS TEXT) AS slot,')&&sql.includes('AS history_count')&&sql.includes("config->>'configVersion'"))return read(()=>baseQuery(sql,params));
    if(sql.startsWith('UPDATE ytmr_ai_shares_v1 SET slot=NULL')||sql.startsWith('UPDATE ytmr_ai_shares_v1 SET secret_hash='))return manage(()=>baseQuery(sql,params));
    return baseQuery(sql,params);
  };
  const operations=baseOps?{...baseOps,heartbeatShare:(...a)=>beat(()=>baseOps.heartbeatShare(...a)),readShareForSync:(...a)=>read(()=>baseOps.readShareForSync(...a)),revokeShare:(...a)=>manage(()=>baseOps.revokeShare(...a)),rotateShare:(...a)=>manage(()=>baseOps.rotateShare(...a))}:null;
  const schemaInitializer=sqlite?async()=>{if(!schemaReady){await run(require('./cloud-portable').migration(undefined,mode));schemaReady=true;}}:null;
  let time=Date.parse('2026-12-21T06:00:00Z');
  const opts={isOnline:()=>true,now:()=>time,operations,schemaInitializer};
  const api=createAiShares(query,opts),peer=createAiShares(baseQuery,{...opts,operations:baseOps});await api.init();await peer.init();
  const room='a'.repeat(64),other='b'.repeat(64);let sequence=0;
  const make=async(scope=room)=>api.manage(scope,{action:'create',source:(++sequence).toString(16).padStart(32,'0'),mode:'document',allowOffline:true,consent:true});
  const cmd=(share,action='unchanged')=>({action,id:share.id,configVersion:share.configVersion});
  const publish=(service,share,text,scope=room)=>service.sync(scope,{...cmd(share,'publish'),paragraphs:[text]});
  const missing=row=>baseOps?row===null:Array.isArray(row)&&row.length===0;
  const actualRow=row=>baseOps?row:row?.[0];
  const get=async(url)=>{const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=body;}};await api.handle({method:'GET',url,headers:{},socket:{remoteAddress:'127.0.0.1'}},res);return res;};
  const latch=()=>{let open;const wait=new Promise(resolve=>{open=resolve;});return {wait,open};};

  // First heartbeat's actual no-op is followed by a concurrent first publish.
  // A peer revoke/config update wins after the fallback SELECT, before its
  // second UPDATE. The raw path previously claimed success without RETURNING.
  for(const action of ['revoke','update']){
    const {share,url}=await make();let updated;
    afterHeartbeat=async row=>{assert.ok(missing(row));await publish(peer,share,'first publication');afterRead=async selected=>{assert.ok(actualRow(selected));updated=await peer.manage(room,{action,id:share.id,allowOffline:false});};};
    const before=hbCalls;await assert.rejects(api.sync(room,cmd(share)),{status:409});assert.equal(hbCalls-before,2);
    if(action==='revoke'){assert.equal((await get(url)).status,404);await assert.rejects(api.sync(room,cmd(share)),{status:404});}
    else{assert.notEqual(updated.share.configVersion,share.configVersion);await assert.rejects(api.sync(room,cmd(share)),{status:404});assert.equal((await api.sync(room,cmd(updated.share))).revision,1);}
  }
  {
    const {share}=await make();
    afterHeartbeat=async row=>{assert.ok(missing(row));await publish(peer,share,'first publication');afterRead=async selected=>{assert.equal(actualRow(selected).history_count,'1');await publish(peer,share,'second publication');};};
    const before=hbCalls;const result=await api.sync(room,cmd(share));assert.equal(result.revision,2,'return actual guarded UPDATE history, not selected revision');assert.equal(hbCalls-before,2);
  }
  // Explicit post-commit ACK loss must propagate without a second mutation.
  for(const fallback of [false,true]){
    const {share}=await make();if(!fallback)await publish(api,share,'first publication');
    const lost=Error('synthetic lost heartbeat acknowledgement');
    const lose=row=>{assert.ok(!missing(row));throw lost;};
    afterHeartbeat=fallback?async row=>{assert.ok(missing(row));await publish(peer,share,'first publication');afterHeartbeat=lose;}:lose;
    const before=hbCalls;await assert.rejects(api.sync(room,cmd(share)),e=>e===lost);assert.equal(hbCalls-before,fallback?2:1);
    await peer.manage(room,{action:'revoke',id:share.id});const after=hbCalls;await assert.rejects(api.sync(room,cmd(share)),{status:404});assert.equal(hbCalls-after,1,'uncertain response cannot seed a fresh cached heartbeat');
  }
  // A malformed returned projection is not a confirmed zero-row update.
  // This also models a driver losing the RETURNING result after commit.
  {
    const {share}=await make();await publish(api,share,'document');
    afterHeartbeat=row=>{assert.ok(!missing(row));return baseOps?{history:'[]'}:[{history:'[]'}];};
    const before=hbCalls;await assert.rejects(api.sync(room,cmd(share)),/synchronization unconfirmed/);assert.equal(hbCalls-before,1);
    await peer.manage(room,{action:'revoke',id:share.id});await assert.rejects(api.sync(room,cmd(share)),{status:404});
  }
  // A normal same-config local publication may advance the revision while
  // an earlier committed heartbeat is delayed. It must not restore stale
  // cache evidence after the publication finishes (other shares unaffected).
  {
    const {share}=await make();await publish(api,share,'one');
    const entered=latch(),release=latch();afterHeartbeat=async row=>{assert.ok(!missing(row));entered.open();await release.wait;};
    const late=api.sync(room,cmd(share));await entered.wait;await publish(api,share,'two');release.open();assert.equal((await late).revision,1);
    const before=hbCalls;assert.equal((await api.sync(room,cmd(share))).revision,2);assert.equal(hbCalls-before,1);
  }
  // A local management mutation first clears the existing cache, then blocks
  // further cached heartbeat success until its final invalidation. Other
  // rooms continue to use independent authorized operations.
  {
    const {share,url}=await make(),foreign=await make(other);await publish(api,share,'document');await publish(api,foreign.share,'other',other);
    await api.sync(room,cmd(share));const cached=hbCalls;await api.sync(room,cmd(share));assert.equal(hbCalls,cached);
    const entered=latch(),release=latch();beforeManage=async()=>{entered.open();await release.wait;};
    const revoke=api.manage(room,{action:'revoke',id:share.id});await entered.wait;
    await assert.rejects(api.sync(room,cmd(share)),{status:409});assert.equal(hbCalls,cached,'pending management never reuses cache or dispatches heartbeat');
    assert.equal((await api.sync(other,cmd(foreign.share))).revision,1);assert.equal(hbCalls,cached+1);
    release.open();await revoke;assert.equal((await get(url)).status,404);await assert.rejects(api.sync(room,cmd(share)),{status:404});
  }
  // A heartbeat COMMITTED before revocation/rotation but delayed on return
  // must not advertise stale success or restore an in-memory cache afterward.
  for(const action of ['revoke','rotate','update']){
    const {share,url}=await make();await publish(api,share,'document');
    const entered=latch(),release=latch();afterHeartbeat=async row=>{assert.ok(!missing(row));entered.open();await release.wait;};
    const late=api.sync(room,cmd(share));await entered.wait;const management=await api.manage(room,{action,id:share.id});release.open();await assert.rejects(late,{status:409});
    assert.equal((await get(url)).status,action==='update'?200:404);const before=hbCalls;
    if(action==='revoke'||action==='update')await assert.rejects(api.sync(room,cmd(share)),{status:404});
    else{assert.equal((await api.sync(room,cmd(share))).revision,1,'same config remains authorized under rotated bearer');assert.equal((await get(management.url)).status,200);}
    assert.equal(hbCalls-before,1,'late heartbeat cannot resurrect cache after management completion');
    if(action==='update')assert.equal((await api.sync(room,cmd(management.share))).revision,1);
  }
});
