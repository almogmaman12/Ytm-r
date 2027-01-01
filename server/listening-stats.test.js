'use strict';
const assert=require('node:assert/strict');
const {createListeningStore,observedMs,trackOf,cleanSettings,cleanRange,cleanArtwork,sameTrack,groupHistory}=require('./listening-stats');
const scope='a'.repeat(64),other='b'.repeat(64);
const enabled={enabled:true,includeYoutube:false,allowPaired:false,retentionDays:0};
const at=Date.parse('2026-12-03T23:59:50Z');
const song=(position,extra={})=>({title:'Test song',artist:'Artist',videoId:'abcdefghijk',duration:180,site:'ytm',playing:true,position,speed:1,...extra});
assert.equal(observedMs(song(0),song(10),10000),10000);
assert.equal(observedMs(song(0),song(20),10000),0);
assert.equal(observedMs(song(0),song(0),10000),0);
assert.equal(observedMs(song(0,{playing:false}),song(10),10000),0);
assert.equal(observedMs(song(0),song(60),60000),0);
assert.equal(observedMs(song(0,{speed:2}),song(20),10000),10000);
assert.equal(trackOf(song(0,{ad:'ad'})),null);
assert.notEqual(trackOf(song(0)).key,trackOf(song(0,{videoId:'12345678901'})).key);
assert.equal(trackOf(song(0,{videoId:''})).key,trackOf(song(3,{videoId:''})).key);
assert.throws(()=>cleanSettings({...enabled,retentionDays:1}));
assert.throws(()=>cleanRange({from:'2026-02-30',to:'2026-03-03'}));
const cover='https://lh3.googleusercontent.com/sample-art=w120-h120';
assert.equal(cleanArtwork(cover),cover);
assert.equal(cleanArtwork('https://googleusercontent.com.evil.example/image'),'');
assert.equal(cleanArtwork('http://i.ytimg.com/a'),'');
assert.equal(cleanArtwork('https://name@i.ytimg.com/a'),'');
assert(sameTrack(trackOf(song(0,{videoId:''})),trackOf(song(1))));
assert(!sameTrack(trackOf(song(0)),trackOf(song(0,{videoId:'12345678901'}))));
const base={title:'Test song',artist:'Artist',site:'ytm',video_id:'abcdefghijk',duration:180};
const grouped=groupHistory([{...base,started:at+120000,ended:at+180000,ms:60000,plays:1},{...base,started:at+30000,ended:at+60000,ms:30000,plays:1,art:cover},{...base,video_id:'12345678901',started:at+10000,ended:at+20000,ms:10000}]);
assert.equal(grouped.length,2);assert.equal(grouped[0].segments,2);assert.equal(grouped[0].ms,90000);assert.equal(grouped[0].plays,2);assert.equal(grouped[0].art,cover);
(async()=>{
  let clock=at,fail=false;const db=new Map(),prefs=new Map();
  const query=async(q,p=[])=>{
    if(q.startsWith('CREATE')||q.startsWith('ALTER TABLE'))return [];
    if(q.startsWith('SELECT room,data'))return [...prefs].map(([room,data])=>({room,data}));
    if(q.startsWith('INSERT INTO ytmr_listening_settings')){if(prefs.has(p[0]))return [];prefs.set(p[0],p[1]);return [{room:p[0],data:p[1]}];}
    if(q.startsWith('UPDATE ytmr_listening_settings')){if(prefs.get(p[0])!==p[2])return [];prefs.set(p[0],p[1]);return [{room:p[0],data:p[1]}];}
    if(q.startsWith('INSERT INTO ytmr_listening_sessions')){
      if(fail)throw Error('test offline');
      assert.match(q,/RETURNING/);
      const confirmed=[];
      for(const raw of JSON.parse(p[0])){
        // Keep the existing numeric test fixture shape for local statistics;
        // the write acknowledgement uses exact text for wide DB columns.
        const r={...raw,started:Number(raw.started),ended:Number(raw.ended),listened:Number(raw.listened)};
        db.set(r.room+':'+r.id+':'+r.day,r);
        confirmed.push({...r,started:String(r.started),ended:String(r.ended),listened:String(r.listened)});
      }
      return confirmed;
    }
    if(q.startsWith('WITH removed AS (DELETE FROM ytmr_listening_sessions_v1 WHERE')){let deleted=0;for(const [k,r] of db)if(r.room===p[0]){db.delete(k);deleted++;}return [{room:p[0],expected:String(deleted),deleted:String(deleted),scoped:'1'}];}
    if(q.startsWith('SELECT id::text'))return [...db.values()].filter(r=>r.room===p[0]&&r.day>=p[1]&&r.day<=p[2]);
    if(q.startsWith('WITH r AS'))return [{data:JSON.stringify({ms:[...db.values()].filter(r=>r.room===p[0]).reduce((n,r)=>n+r.listened,0)})}];
    if(q.startsWith('DELETE FROM'))return [];
    throw Error('Unexpected SQL '+q);
  };
  const store=createListeningStore(query,()=>clock);
  await store.init();
  store.observe(scope,song(0),at);store.observe(scope,song(5),at+5000);await store.flush();assert.equal(db.size,0,'opt-in required');
  await store.request(scope,'configure',{settings:enabled});
  store.observe(scope,song(0),at);
  store.observe(scope,song(15),at+15000);
  store.observe(scope,song(30),at+30000);
  await store.flush();
  const rows=[...db.values()];assert.equal(rows.length,2,'split midnight');assert.equal(rows.reduce((n,r)=>n+r.listened,0),30000);assert.equal(rows.reduce((n,r)=>n+r.plays,0),1);
  store.observe(scope,song(90),at+40000); // seek is not time
  store.observe(scope,song(90,{playing:false}),at+50000);
  store.observe(scope,song(90),at+60000);
  store.observe(scope,song(100),at+70000);
  await store.flush();assert.equal([...db.values()].reduce((n,r)=>n+r.listened,0),40000);
  store.observe(scope,song(0,{videoId:'12345678901',ad:'ad'}),at+80000);
  store.observe(scope,song(0,{site:'yt'}),at+90000);
  store.observe(scope,song(10,{site:'yt'}),at+100000);
  assert.equal(store.pendingCount(),0,'ads and regular YouTube excluded');
  store.observe(scope,song(0),at+110000);store.observe(scope,song(10),at+120000);
  fail=true;await store.flush();assert(store.pendingCount()>0);
  fail=false;await store.flush();assert.equal(store.pendingCount(),0);
  await assert.rejects(()=>store.request(scope,'read',{from:'2026-12-03',to:'2026-12-04'},true));
  await store.request(scope,'configure',{settings:{...enabled,allowPaired:true}});
  assert.equal((await store.request(scope,'read',{from:'2026-12-03',to:'2026-12-04'},true)).stats.ms,50000);
  await assert.rejects(()=>store.request(scope,'clear',{confirm:true},true));
  const isolated=await store.request(other,'export',{from:'2026-12-03',to:'2026-12-04'});assert.equal(isolated.rows.length,0);
  await store.request(scope,'clear',{confirm:true});await store.flush();assert.equal(db.size,0);
  const start=at+180000;store.observe(scope,song(0,{videoId:''}),start);store.observe(scope,song(10,{videoId:'',art:cover}),start+10000);
  store.suspend(scope);store.observe(scope,song(50,{art:cover}),start+50000);store.observe(scope,song(60,{art:cover}),start+60000);await store.flush();
  assert.equal(db.size,1,'Metadata changes and reconnect must not split the session');const resumed=[...db.values()][0];assert.equal(resumed.listened,20000,'Disconnected playback gap must not count');assert.equal(resumed.art,cover);assert.equal(resumed.video_id,'abcdefghijk');
  const restarted=createListeningStore(query);await restarted.init();assert.equal(restarted.prefs(scope).enabled,true);
  console.log('PASS: listening opt-in, real playback, seeks, pause, speed, ads, UTC split, retry, isolation, clear and persisted preferences');
})().catch(e=>{console.error(e);process.exitCode=1;});
