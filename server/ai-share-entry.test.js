'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {PGlite}=require('@electric-sql/pglite');
const {createAiShares}=require('./ai-shares');
const {parseWorkSchedule}=require('./work-schedule');

test('AI links exercise real PostgreSQL migrations, snapshots and readback over HTTP', async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  // NeonRawTextOutput returns each non-null column in its Postgres text representation.
  const query=async(sql,params)=>(await db.query(sql,params)).rows.map(row=>Object.fromEntries(
    Object.entries(row).map(([key,v])=>[key,v===null?null:typeof v==='object'?JSON.stringify(v):String(v)])));
  let online=true, time=Date.parse('2026-12-21T06:00:00Z');
  const opts={isOnline:()=>online,now:()=>time};
  let api=createAiShares(query,opts);
  await api.init();
  const server=http.createServer((req,res)=>api.handle(req,res));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const get=(path,opts)=>fetch('http://127.0.0.1:'+server.address().port+path,opts);
  const input={action:'create',source:'0123456789abcdef0123456789abcdef',mode:'document',allowOffline:true};
  await assert.rejects(api.manage('roomA',input),{status:400});
  const {share,url}=await api.manage('roomA',{...input,consent:true});
  const {id,configVersion}=share;
  assert.match(share.linkVersion,/^[0-9a-f]{24}$/);
  assert.equal((await api.manage('roomA',{action:'list'})).shares[0].linkVersion,share.linkVersion);
  const target=await api.sync('roomA',{action:'select',id});
  assert.equal(target.shares.length,1);
  assert.equal(target.shares[0].id,id);
  assert.equal(target.shares[0].configVersion,configVersion);
  assert.doesNotMatch(JSON.stringify(target),/secret_hash|linkVersion/);
  await assert.rejects(api.sync('roomB',{action:'select',id}),{status:404});
  await assert.rejects(api.manage('roomA',{action:'select',id}),{status:400});
  const p={action:'publish',id,configVersion};
  assert.match(url,/^\/ai\/v1\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await get(url)).status,503);
  assert.equal((await api.manage('roomB',{action:'list'})).shares.length,0);
  await assert.rejects(api.sync('roomB',{...p,paragraphs:['foreign']}),{status:404});
  await assert.rejects(api.manage('roomB',{action:'rotate',id}),{status:404});
  assert.equal((await api.sync('roomA',{...p,paragraphs:['A','B']})).revision,1);
  assert.equal((await api.sync('roomA',{...p,paragraphs:['A','B']})).changed,false);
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
  assert.equal((await api.sync('roomA',{...p,paragraphs:['A','C']})).revision,2);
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
  const {url:rotatedUrl,share:rotated}=await api.manage('roomA',{action:'rotate',id});
  assert.notEqual(rotated.linkVersion,share.linkVersion);
  assert.notEqual(rotatedUrl,url);
  assert.equal((await get(url)).status,404);
  assert.equal((await get(rotatedUrl)).status,200);
  await api.manage('roomA',{action:'revoke',id});
  await assert.rejects(api.sync('roomA',{action:'select',id}),{status:404});
  assert.equal((await get(rotatedUrl)).status,404);
  const revoked=(await query('SELECT slot,secret_hash,config,history FROM ytmr_ai_shares_v1 WHERE id=$1',[id]))[0];
  assert.deepEqual(revoked,{slot:null,secret_hash:null,config:'{}',history:'[]'});
  await assert.rejects(api.manage('roomA',{...input,consent:true}),{status:409});

  online=true;
  const schedule=await api.manage('roomA',{action:'create',consent:true,source:'0123456789abcdef1123456789abcdef',
    mode:'schedule',employee:'אופיר',allowIcs:true});
  const sp={action:'publish',id:schedule.share.id,configVersion:schedule.share.configVersion};
  const doc={paragraphs:['Confidential fixture heading'],tables:[[
    {cells:[{text:'22/12/2026',col:2,span:2}]},
    {cells:[{text:'קבלה',col:0},{text:'17:00–01:00',col:1},{text:'נטע, אופיר',col:2},{text:'אופירה',col:3}]}
  ]]};
  await assert.rejects(api.sync('roomA',{...sp,document:doc}),{status:400});
  const projected=parseWorkSchedule(doc,{employeeName:'אופיר',referenceDate:'2026-12-21'});
  assert.equal((await api.sync('roomA',{...sp,schedule:{shifts:projected.shifts}})).revision,1);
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
  await api.sync('roomA',{...sp,schedule:{shifts:projected.shifts},warnings:['assumed_current_week']});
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
});
