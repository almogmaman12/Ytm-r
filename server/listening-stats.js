'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {canonicalJson}=require('./cloud-portable');
const {exactListeningSettingsRow,listeningExpectedRows,listeningReturning,confirmListeningBatch,listeningClearSQL,confirmListeningClear,listeningPruneSQL}=require('./cloud-batch-ops');
const DEFAULT={enabled:false,includeYoutube:false,allowPaired:false,retentionDays:0};
const DAY=86400000,SESSION_GAP=5*60000,HISTORY_GAP=15*60000;
function cleanArtwork(value){
  if(typeof value!=='string'||value.length>1000)return '';
  try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!['ytimg.com','googleusercontent.com','ggpht.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))return '';return u.href;}catch{return '';}
}
function sameTrack(a,b){
  if(!a||!b||a.site!==b.site)return false;
  const x=a.videoId||a.video_id,y=b.videoId||b.video_id;
  if(x&&y)return x===y;
  return !!a.title&&a.title===b.title&&(a.artist||'')===(b.artist||'')&&(!a.duration||!b.duration||Math.abs(a.duration-b.duration)<=3);
}
// The portable adapters intentionally return wide integers as decimal text.
 // Retain that precision while keeping normal millisecond/count values numeric
 // for the existing phone dashboard.
function exactInteger(v){if(typeof v==='number'&&Number.isSafeInteger(v))return BigInt(v);if(typeof v==='string'&&/^-?\d+$/.test(v))return BigInt(v);throw Error('Invalid listening aggregate');}
function displayInteger(v){const n=exactInteger(v);return n>=BigInt(Number.MIN_SAFE_INTEGER)&&n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):n.toString();}
function exactSum(a,b){return displayInteger((exactInteger(a??0)+exactInteger(b??0)).toString());}
function historyGap(a,b){
  const gap=exactInteger(a)-exactInteger(b);
  return gap>=0n&&gap<=BigInt(HISTORY_GAP);
}
function sameDay(a,b){
  const x=Number(a),y=Number(b);
  return Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&Math.abs(x)<=8640000000000000&&Math.abs(y)<=8640000000000000&&dayOf(x)===dayOf(y);
}
function normalizeStats(result){
  const clean=(row,fields)=>{const next={...row};for(const field of fields)if(next[field]!==undefined&&next[field]!==null)next[field]=displayInteger(next[field]);return next;};
  const stats=clean(result,['ms','plays','short','tracks','artists','days']);
  for(const key of ['topTracks','topArtists','daily','history'])stats[key]=(result[key]||[]).map(row=>clean(row,key==='history'?['started','ended','ms','plays','short']:['ms','plays']));
  return stats;
}
function groupHistory(rows){
  const out=[];
  for(const source of rows||[]){
    const r={...source,segments:1},p=out.at(-1);
    if(p&&sameTrack(p,r)&&historyGap(p.started,r.ended)&&sameDay(p.started,r.started)){
      p.started=displayInteger(exactInteger(p.started)<exactInteger(r.started)?p.started:r.started);p.ended=displayInteger(exactInteger(p.ended)>exactInteger(r.ended)?p.ended:r.ended);p.ms=exactSum(p.ms,r.ms);p.plays=exactSum(p.plays,r.plays);p.short=exactSum(p.short,r.short);p.segments++;p.art=p.art||r.art||'';p.video_id=p.video_id||r.video_id||'';
    }else out.push(r);
  }
  return out;
}
const dayOf=ms=>new Date(ms).toISOString().slice(0,10);
const validScope=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const dateValid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&dayOf(Date.parse(s))===s;
function cleanSettings(v){
  if(!v||typeof v.enabled!=='boolean'||typeof v.includeYoutube!=='boolean'||typeof v.allowPaired!=='boolean'||![0,30,90,365].includes(v.retentionDays))throw Error('Invalid listening settings');
  return {enabled:v.enabled,includeYoutube:v.includeYoutube,allowPaired:v.allowPaired,retentionDays:v.retentionDays};
}
// Preserve every unknown field and its exact canonical JSON number lexemes.
// Complete legacy phone settings are the four explicitly requested fields;
// only those fields change. Never stringify a parsed predecessor document.
function mergeSettings(raw,next){
  if(raw===null)return canonicalJson(JSON.stringify(next));
  const text=canonicalJson(raw);
  cleanSettings(JSON.parse(text));
  if(text[0]!=='{')throw Error('Invalid listening settings predecessor');
  const replacements=new Map(Object.entries(next)),fields=[];
  function stringEnd(i){for(i++;i<text.length;i++){if(text[i]==='\\')i++;else if(text[i]==='"')return i+1;}throw Error('Invalid settings string');}
  let at=1;
  while(at<text.length-1){
    const keyEnd=stringEnd(at),key=JSON.parse(text.slice(at,keyEnd));
    if(text[keyEnd]!==':')throw Error('Invalid listening settings predecessor');
    const begin=keyEnd+1;let i=begin,depth=0;
    for(;i<text.length;i++){
      const c=text[i];
      if(c==='"'){i=stringEnd(i)-1;continue;}
      if(c==='{'||c==='['){depth++;continue;}
      if(c===']'||c==='}'){if(depth===0)break;depth--;continue;}
      if(c===','&&depth===0)break;
    }
    const value=replacements.has(key)?JSON.stringify(replacements.get(key)):text.slice(begin,i);
    replacements.delete(key);fields.push(text.slice(at,begin)+value);at=i+1;
  }
  if(replacements.size)throw Error('Invalid listening settings predecessor');
  return canonicalJson('{'+fields.join(',')+'}');
}
function cleanRange(v){
  if(!v||!dateValid(v.from)||!dateValid(v.to)||v.from>v.to)throw Error('Invalid date range');
  return [v.from,v.to];
}
function trackOf(s){
  if(!s||!s.title||s.ad||!Number.isFinite(s.duration)||s.duration<=0||!Number.isFinite(s.position)||s.position<0)return null;
  const site=s.site==='yt'?'yt':'ytm',title=String(s.title).slice(0,300),artist=String(s.artist||'').slice(0,300);
  const id=/^[A-Za-z0-9_-]{11}$/.test(s.videoId||'')?s.videoId:'';
  const key=site+':'+(id||createHash('sha256').update(JSON.stringify([title,artist,Math.round(s.duration)])).digest('hex'));
  return {key,site,title,artist,videoId:id,duration:Math.round(s.duration),art:cleanArtwork(s.art)};
}
// Count only observed forward playback, not wall-clock gaps, buffering or seek jumps.
function observedMs(prev,next,elapsed){
  if(!prev.playing||!Number.isFinite(elapsed)||elapsed<=0||elapsed>25000)return 0;
  const speed=Number.isFinite(prev.speed)?Math.max(.25,Math.min(2,prev.speed)):1;
  const advance=next.position-prev.position;
  if(advance<=0||advance>elapsed/1000*speed+2)return 0;
  return Math.round(Math.min(elapsed,advance/speed*1000));
}
function createListeningStore(query,now=Date.now,{operations,schemaInitializer}={}){
  if(operations&&['listListeningSettings','getListeningSettings','upsertListening','setListeningSettings','clearListening','pruneListening','listeningStats','exportListening'].some(name=>typeof operations[name]!=='function'))throw Error('Invalid listening operation adapter');
  if(schemaInitializer!==undefined&&typeof schemaInitializer!=='function')throw Error('Invalid listening schema initializer');
  const available=!!operations||typeof query==='function';
  const settings=new Map(),rawSettings=new Map(),uncertainSettings=new Set(),active=new Map(),pending=new Map();
  let initialized=null,tail=Promise.resolve(),lastFlush=0,flushQueued=false,writeFailed=false,lastPrune=0;
  function serial(fn){const task=tail.then(fn);tail=task.catch(()=>{});return task;}
  function init(){
    if(!available)return Promise.resolve(false);
    if(!initialized)initialized=(async()=>{
      if(schemaInitializer)await schemaInitializer();
      else if(!operations){
      await query("CREATE TABLE IF NOT EXISTS ytmr_listening_settings_v1 (room text PRIMARY KEY, data jsonb NOT NULL)");
      await query("CREATE TABLE IF NOT EXISTS ytmr_listening_sessions_v1 (room text NOT NULL, id uuid NOT NULL, day date NOT NULL, track text NOT NULL, title text NOT NULL, artist text NOT NULL, site text NOT NULL, video_id text NOT NULL, duration integer NOT NULL, started bigint NOT NULL, ended bigint NOT NULL, listened bigint NOT NULL, plays integer NOT NULL, short integer NOT NULL, PRIMARY KEY(room,id,day))");
      await query("ALTER TABLE ytmr_listening_sessions_v1 ADD COLUMN IF NOT EXISTS art text NOT NULL DEFAULT ''");
      await query("CREATE INDEX IF NOT EXISTS ytmr_listening_room_day_v1 ON ytmr_listening_sessions_v1(room,day DESC,started DESC)");
      }
      const rows=operations?await operations.listListeningSettings():await query("SELECT room,data::text AS data FROM ytmr_listening_settings_v1");
      const seen=new Set();
      for(const r of rows){
        if(!validScope(r?.room))continue;
        if(seen.has(r.room)){invalidateSettings(r.room);continue;}
        seen.add(r.room);
        try{rememberSettings(r.room,exactListeningSettingsRow([r],r.room));}catch{invalidateSettings(r.room);}
      }
      return true;
    })().catch(e=>{initialized=null;throw e;});
    return initialized;
  }
  function prefs(scope){return settings.get(scope)||DEFAULT;}
  function rememberSettings(scope,raw){
    if(raw===null){rawSettings.delete(scope);settings.delete(scope);}
    else{
      const view=cleanSettings(JSON.parse(canonicalJson(raw)));
      rawSettings.set(scope,raw);settings.set(scope,view);
    }
    uncertainSettings.delete(scope);
  }
  function invalidateSettings(scope){
    // Never keep a stale enabling/paired permission from a conflicting or
    // ambiguous save. No pending history is deleted or replayed here.
    settings.delete(scope);rawSettings.delete(scope);uncertainSettings.add(scope);active.delete(scope);
  }
  async function refreshSettings(scope){
    // A new independent owner action may obtain a fresh exact base once.
    // Failed or malformed reads do not prove row absence.
    try{
      const raw=operations?await operations.getListeningSettings(scope):
        exactListeningSettingsRow(await query('SELECT room,CAST(data AS TEXT) AS data FROM ytmr_listening_settings_v1 WHERE room=$1',[scope]),scope);
      rememberSettings(scope,raw);
    }catch{throw Error('Listening settings read unconfirmed. Reload settings and try again.');}
  }
  function queue(row){
    const key=row.room+':'+row.id+':'+row.day;
    if(!pending.has(key)&&pending.size>=10000){writeFailed=true;return;}
    pending.set(key,{...row});
  }
  function end(scope){
    const a=active.get(scope);active.delete(scope);
    if(a?.row&&a.total>0&&!a.qualified){a.row.short=1;queue(a.row);}
  }
  function suspend(scope){const a=active.get(scope);if(a)a.suspended=true;}
  function add(a,scope,from,to,ms){
    // UTC day boundaries are split before persisting; integer milliseconds are conserved.
    let remaining=ms;
    while(from<to&&remaining>0){
      const day=dayOf(from),boundary=Date.parse(day)+DAY,until=Math.min(to,boundary);
      const part=until===to?remaining:Math.min(remaining,Math.round(ms*(until-from)/(to-a.prevAt)));
      if(part>0){
        if(!a.row||a.row.day!==day)a.row={room:scope,id:a.id,day,track:a.track.key,title:a.track.title,artist:a.track.artist,site:a.track.site,video_id:a.track.videoId,art:a.track.art||'',duration:a.track.duration,started:from,ended:until,listened:0,plays:0,short:0};
        a.row.ended=until;a.row.listened+=part;a.total+=part;
        if(!a.qualified&&a.total>=Math.min(30000,a.track.duration*500)){a.qualified=true;a.row.plays=1;}
        queue(a.row);
      }
      remaining-=part;from=until;
    }
  }
  function observe(scope,s,at=now()){
    if(!available||!validScope(scope))return;
    const p=prefs(scope),t=trackOf(s);
    if(!p.enabled||(t?.site==='yt'&&!p.includeYoutube)){end(scope);return;}
    if(!t){suspend(scope);return;}
    let a=active.get(scope);
    const matching=a&&sameTrack(a.track,t),repeat=matching&&a.prev.position>=a.track.duration-3&&s.position<=3&&a.prev.position-s.position>5;
    let scheduledFlush;
    if(a&&(!matching||at-a.prevAt>SESSION_GAP||repeat||(!a.prev.playing&&at-a.lastPlaying>900000))){
      end(scope);a=null;
      // Existing relay callers may ignore this promise as before; scoped
      // portable callers can now wait for the internal flush before closing.
      if(at-lastFlush>=10000)scheduledFlush=flush();
    }
    if(!a){if(active.size>=1000)return scheduledFlush;a={id:randomUUID(),track:t,prev:s,prevAt:at,lastPlaying:at,total:0,qualified:false,row:null};active.set(scope,a);return scheduledFlush;}
    // Metadata becoming available must not create a second session. Keep the
    // original session key, while improving the stored metadata in place.
    if(t.art&&t.art!==a.track.art||t.videoId&&!a.track.videoId){
      a.track.art=t.art||a.track.art;a.track.videoId=t.videoId||a.track.videoId;
      if(a.row){a.row.art=a.track.art||'';a.row.video_id=a.track.videoId;queue(a.row);}
    }
    const ms=a.suspended?0:observedMs(a.prev,s,at-a.prevAt);a.suspended=false;
    if(ms>0)add(a,scope,a.prevAt,at,ms);
    a.prev=s;a.prevAt=at;if(s.playing)a.lastPlaying=at;
    return scheduledFlush;
  }
  async function write(){
    if(!available||!pending.size)return;
    const batch=[...pending.entries()].slice(0,1000);
    try{
      await init();
      const expected=listeningExpectedRows(batch.map(([,r])=>r));
      const rows=operations?await operations.upsertListening(expected):
        await query("INSERT INTO ytmr_listening_sessions_v1(room,id,day,track,title,artist,site,video_id,art,duration,started,ended,listened,plays,short) SELECT room,id,day,track,title,artist,site,video_id,art,duration,started,ended,listened,plays,short FROM jsonb_to_recordset($1::jsonb) AS r(room text,id uuid,day date,track text,title text,artist text,site text,video_id text,art text,duration integer,started bigint,ended bigint,listened bigint,plays integer,short integer) ON CONFLICT(room,id,day) DO UPDATE SET ended=GREATEST(ytmr_listening_sessions_v1.ended,EXCLUDED.ended),listened=GREATEST(ytmr_listening_sessions_v1.listened,EXCLUDED.listened),plays=GREATEST(ytmr_listening_sessions_v1.plays,EXCLUDED.plays),short=GREATEST(ytmr_listening_sessions_v1.short,EXCLUDED.short),art=coalesce(nullif(EXCLUDED.art,''),ytmr_listening_sessions_v1.art),video_id=coalesce(nullif(EXCLUDED.video_id,''),ytmr_listening_sessions_v1.video_id) RETURNING "+listeningReturning('postgres'),[JSON.stringify(expected)]);
      confirmListeningBatch(rows,expected);
      for(const [k,r] of batch)if(pending.get(k)===r)pending.delete(k);
      lastFlush=now();writeFailed=false;
    }catch{writeFailed=true;throw Error('Listening history could not be saved');}
  }
  function flush(){
    if(flushQueued||!available)return tail;
    flushQueued=true;
    return serial(async()=>{try{await write();}catch{}finally{flushQueued=false;}});
  }
  async function prune(){
    if(!available)return;
    for(const [scope,a] of active)if(now()-a.prevAt>SESSION_GAP)end(scope);
    if(now()-lastPrune<DAY)return;
    return serial(async()=>{try{await init();if(operations)await operations.pruneListening();else await query(listeningPruneSQL('postgres'));lastPrune=now();}catch{}});
  }
  async function request(scope,action,value,paired=false){
    if(!validScope(scope)||!available)throw Error('Persistent database is required for listening statistics');
    await init();
    return serial(async()=>{
      let p=prefs(scope);
      if(paired&&(!p.allowPaired||!['read','settings'].includes(action)))throw Error('Listening statistics are private');
      if(action==='settings'){
        if(!paired&&uncertainSettings.has(scope))await refreshSettings(scope);
        p=prefs(scope);return {settings:paired?{enabled:p.enabled}:p,writeFailed};
      }
      if(action==='configure'){
        if(paired)throw Error('Owner only');
        const next=cleanSettings(value.settings);
        if(uncertainSettings.has(scope)){await refreshSettings(scope);p=prefs(scope);}
        const expected=rawSettings.get(scope)??null;
        const merged=mergeSettings(expected,next);
        let saved;
        try{
          if(operations)saved=await operations.setListeningSettings(scope,merged,expected);
          else saved=exactListeningSettingsRow(await query(expected===null?
            'INSERT INTO ytmr_listening_settings_v1(room,data) VALUES ($1,$2::jsonb) ON CONFLICT(room) DO NOTHING RETURNING room,CAST(data AS TEXT) AS data':
            'UPDATE ytmr_listening_settings_v1 SET data=$2::jsonb WHERE room=$1 AND CAST(data AS TEXT) COLLATE "C"=$3 RETURNING room,CAST(data AS TEXT) AS data',
            expected===null?[scope,merged]:[scope,merged,expected]),scope,merged);
          if(saved!==null&&(typeof saved!=='string'||canonicalJson(saved)!==merged))throw Error('Unconfirmed listening settings result');
        }catch{
          invalidateSettings(scope);
          // No automatic retry or readback from an ambiguous write. The next
          // authorized owner action can read the actual saved state once.
          throw Error('Listening settings could not be confirmed. Reload settings and try again.');
        }
        if(saved===null){invalidateSettings(scope);throw Error('Listening settings changed. Reload settings and try again.');}
        if(p.enabled!==next.enabled||p.includeYoutube!==next.includeYoutube)end(scope);
        rememberSettings(scope,saved);lastPrune=0;return {settings:prefs(scope)};
      }
      if(action==='clear'){
        if(paired||value.confirm!==true)throw Error('Confirmation required');
        // Serialized with writes: no buffered record can resurrect deleted history.
        active.delete(scope);for(const [k,r] of pending)if(r.room===scope)pending.delete(k);
        try{
          const confirmed=operations?await operations.clearListening(scope):
            confirmListeningClear('postgres',await query(listeningClearSQL('postgres'),[scope]),scope);
          if(confirmed!==true)throw Error();
        }catch{throw Error('Listening history deletion could not be confirmed. Check history before trying again.');}
        return {cleared:true,settings:p};
      }
      const [from,to]=cleanRange(value);
      // Flush observed playback before reading. A failure is surfaced, never reported as empty success.
      await write();
      const params=[scope,from,to];
      if(action==='read'){
        let stats;
        if(operations)stats=normalizeStats(await operations.listeningStats(scope,from,to));
        else {
        const rows=await query("WITH r AS (SELECT * FROM ytmr_listening_sessions_v1 WHERE room=$1 AND day BETWEEN $2::date AND $3::date), tracks AS (SELECT CASE WHEN video_id<>'' THEN site||':'||video_id ELSE track END track,max(title) title,max(artist) artist,max(site) site,max(video_id) video_id,max(art) art,sum(listened) ms,sum(plays) plays FROM r GROUP BY 1 ORDER BY ms DESC,track LIMIT 10), artists AS (SELECT artist,(array_agg(art ORDER BY listened DESC) FILTER (WHERE art<>''))[1] art,(array_agg(video_id ORDER BY listened DESC) FILTER (WHERE video_id<>''))[1] video_id,sum(listened) ms,sum(plays) plays FROM r GROUP BY artist ORDER BY ms DESC,artist LIMIT 10), days AS (SELECT day,sum(listened) ms,sum(plays) plays FROM r GROUP BY day ORDER BY day DESC LIMIT 366), history AS (SELECT id,min(started) started,max(ended) ended,max(title) title,max(artist) artist,max(site) site,max(video_id) video_id,max(art) art,max(duration) duration,sum(listened) ms,sum(plays) plays,sum(short) short FROM r GROUP BY id ORDER BY ended DESC LIMIT 100) SELECT jsonb_build_object('ms',coalesce(sum(listened),0),'plays',coalesce(sum(plays),0),'short',coalesce(sum(short),0),'tracks',count(DISTINCT CASE WHEN video_id<>'' THEN site||':'||video_id ELSE track END),'artists',count(DISTINCT nullif(artist,'')),'days',count(DISTINCT day),'topTracks',coalesce((SELECT jsonb_agg(to_jsonb(tracks) ORDER BY ms DESC,track) FROM tracks),'[]'::jsonb),'topArtists',coalesce((SELECT jsonb_agg(to_jsonb(artists) ORDER BY ms DESC,artist) FROM artists),'[]'::jsonb),'daily',coalesce((SELECT jsonb_agg(to_jsonb(days) ORDER BY day) FROM days),'[]'::jsonb),'history',coalesce((SELECT jsonb_agg(to_jsonb(history) ORDER BY ended DESC) FROM history),'[]'::jsonb))::text AS data FROM r",params);
        stats=JSON.parse(rows[0].data);
        }
        // Reuse artwork already saved by another session in this result, without
        // external requests or guesses about historical songs.
        const all=[...(stats.topTracks||[]),...(stats.history||[])];
        for(const item of all){
          if(!item.art){const match=all.find(r=>r.art&&sameTrack(item,r));if(match)item.art=match.art;}
          if(!item.video_id){const ids=[...new Set(all.filter(r=>r.video_id&&sameTrack(item,r)).map(r=>r.video_id))];if(ids.length===1)item.video_id=ids[0];}
        }
        for(const item of stats.topArtists||[]){if(!item.art&&!item.video_id){const match=all.find(r=>r.artist===item.artist&&(r.art||r.video_id));if(match){item.art=match.art;item.video_id=match.video_id;}}}
        stats.history=groupHistory(stats.history);
        return {stats,settings:paired?{enabled:p.enabled}:p,writeFailed};
      }
      if(action==='export'){
        if(paired)throw Error('Owner only');
        const cursor=value.cursor;
        if(cursor&&(!dateValid(cursor.day)||typeof cursor.id!=='string'||!/^[a-f0-9-]{36}$/.test(cursor.id)))throw Error('Invalid export cursor');
        if(operations)return operations.exportListening(scope,from,to,cursor||null);
        const rows=await query("SELECT id::text,day::text,track,title,artist,site,video_id,art,duration,started,ended,listened,plays,short FROM ytmr_listening_sessions_v1 WHERE room=$1 AND day BETWEEN $2::date AND $3::date AND ($4::date IS NULL OR (day,id)>($4::date,$5::uuid)) ORDER BY day,id LIMIT 201",[...params,cursor?.day||null,cursor?.id||null]);
        const page=rows.slice(0,200),last=page.at(-1);
        return {rows:page,next:rows.length>200?{day:last.day,id:last.id}:null};
      }
      throw Error('Unknown listening action');
    });
  }
  return {init,observe,end,suspend,flush,prune,request,prefs,pendingCount:()=>pending.size};
}
module.exports={createListeningStore,observedMs,trackOf,cleanSettings,cleanRange,cleanArtwork,sameTrack,groupHistory};
