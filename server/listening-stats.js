'use strict';
const {randomUUID,createHash}=require('node:crypto');
const DEFAULT={enabled:false,includeYoutube:false,allowPaired:false,retentionDays:0};
const DAY=86400000;
const dayOf=ms=>new Date(ms).toISOString().slice(0,10);
const validScope=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const dateValid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&dayOf(Date.parse(s))===s;
function cleanSettings(v){
  if(!v||typeof v.enabled!=='boolean'||typeof v.includeYoutube!=='boolean'||typeof v.allowPaired!=='boolean'||![0,30,90,365].includes(v.retentionDays))throw Error('Invalid listening settings');
  return {enabled:v.enabled,includeYoutube:v.includeYoutube,allowPaired:v.allowPaired,retentionDays:v.retentionDays};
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
  return {key,site,title,artist,videoId:id,duration:Math.round(s.duration)};
}
// Count only observed forward playback, not wall-clock gaps, buffering or seek jumps.
function observedMs(prev,next,elapsed){
  if(!prev.playing||!Number.isFinite(elapsed)||elapsed<=0||elapsed>25000)return 0;
  const speed=Number.isFinite(prev.speed)?Math.max(.25,Math.min(2,prev.speed)):1;
  const advance=next.position-prev.position;
  if(advance<=0||advance>elapsed/1000*speed+2)return 0;
  return Math.round(Math.min(elapsed,advance/speed*1000));
}
function createListeningStore(query,now=Date.now){
  const settings=new Map(),active=new Map(),pending=new Map();
  let initialized=null,tail=Promise.resolve(),lastFlush=0,flushQueued=false,writeFailed=false,lastPrune=0;
  function serial(fn){const task=tail.then(fn);tail=task.catch(()=>{});return task;}
  function init(){
    if(!query)return Promise.resolve(false);
    if(!initialized)initialized=(async()=>{
      await query("CREATE TABLE IF NOT EXISTS ytmr_listening_settings_v1 (room text PRIMARY KEY, data jsonb NOT NULL)");
      await query("CREATE TABLE IF NOT EXISTS ytmr_listening_sessions_v1 (room text NOT NULL, id uuid NOT NULL, day date NOT NULL, track text NOT NULL, title text NOT NULL, artist text NOT NULL, site text NOT NULL, video_id text NOT NULL, duration integer NOT NULL, started bigint NOT NULL, ended bigint NOT NULL, listened bigint NOT NULL, plays integer NOT NULL, short integer NOT NULL, PRIMARY KEY(room,id,day))");
      await query("CREATE INDEX IF NOT EXISTS ytmr_listening_room_day_v1 ON ytmr_listening_sessions_v1(room,day DESC,started DESC)");
      const rows=await query("SELECT room,data::text AS data FROM ytmr_listening_settings_v1");
      for(const r of rows){try{if(validScope(r.room))settings.set(r.room,cleanSettings(JSON.parse(r.data)));}catch{}}
      return true;
    })().catch(e=>{initialized=null;throw e;});
    return initialized;
  }
  function prefs(scope){return settings.get(scope)||DEFAULT;}
  function queue(row){
    const key=row.room+':'+row.id+':'+row.day;
    if(!pending.has(key)&&pending.size>=10000){writeFailed=true;return;}
    pending.set(key,{...row});
  }
  function end(scope){
    const a=active.get(scope);active.delete(scope);
    if(a?.row&&a.total>0&&!a.qualified){a.row.short=1;queue(a.row);}
  }
  function add(a,scope,from,to,ms){
    // UTC day boundaries are split before persisting; integer milliseconds are conserved.
    let remaining=ms;
    while(from<to&&remaining>0){
      const day=dayOf(from),boundary=Date.parse(day)+DAY,until=Math.min(to,boundary);
      const part=until===to?remaining:Math.min(remaining,Math.round(ms*(until-from)/(to-a.prevAt)));
      if(part>0){
        if(!a.row||a.row.day!==day)a.row={room:scope,id:a.id,day,track:a.track.key,title:a.track.title,artist:a.track.artist,site:a.track.site,video_id:a.track.videoId,duration:a.track.duration,started:from,ended:until,listened:0,plays:0,short:0};
        a.row.ended=until;a.row.listened+=part;a.total+=part;
        if(!a.qualified&&a.total>=Math.min(30000,a.track.duration*500)){a.qualified=true;a.row.plays=1;}
        queue(a.row);
      }
      remaining-=part;from=until;
    }
  }
  function observe(scope,s,at=now()){
    if(!query||!validScope(scope))return;
    const p=prefs(scope),t=trackOf(s);
    if(!p.enabled||!t||(t.site==='yt'&&!p.includeYoutube)){end(scope);return;}
    let a=active.get(scope);
    const repeat=a&&a.track.key===t.key&&a.prev.position>=a.track.duration-3&&s.position<=3&&a.prev.position-s.position>5;
    if(a&&(a.track.key!==t.key||at-a.prevAt>25000||repeat||(!a.prev.playing&&at-a.lastPlaying>900000))){
      end(scope);a=null;
      if(at-lastFlush>=10000)void flush();
    }
    if(!a){if(active.size>=1000)return;a={id:randomUUID(),track:t,prev:s,prevAt:at,lastPlaying:at,total:0,qualified:false,row:null};active.set(scope,a);return;}
    const ms=observedMs(a.prev,s,at-a.prevAt);
    if(ms>0)add(a,scope,a.prevAt,at,ms);
    a.prev=s;a.prevAt=at;if(s.playing)a.lastPlaying=at;
  }
  async function write(){
    if(!query||!pending.size)return;
    const batch=[...pending.entries()].slice(0,1000);
    try{
      await init();
      await query("INSERT INTO ytmr_listening_sessions_v1(room,id,day,track,title,artist,site,video_id,duration,started,ended,listened,plays,short) SELECT room,id,day,track,title,artist,site,video_id,duration,started,ended,listened,plays,short FROM jsonb_to_recordset($1::jsonb) AS r(room text,id uuid,day date,track text,title text,artist text,site text,video_id text,duration integer,started bigint,ended bigint,listened bigint,plays integer,short integer) ON CONFLICT(room,id,day) DO UPDATE SET ended=GREATEST(ytmr_listening_sessions_v1.ended,EXCLUDED.ended),listened=GREATEST(ytmr_listening_sessions_v1.listened,EXCLUDED.listened),plays=GREATEST(ytmr_listening_sessions_v1.plays,EXCLUDED.plays),short=GREATEST(ytmr_listening_sessions_v1.short,EXCLUDED.short)",[JSON.stringify(batch.map(([,r])=>r))]);
      for(const [k,r] of batch)if(pending.get(k)===r)pending.delete(k);
      lastFlush=now();writeFailed=false;
    }catch{writeFailed=true;throw Error('Listening history could not be saved');}
  }
  function flush(){
    if(flushQueued||!query)return tail;
    flushQueued=true;
    return serial(async()=>{try{await write();}catch{}finally{flushQueued=false;}});
  }
  async function prune(){
    if(!query||now()-lastPrune<DAY)return;
    return serial(async()=>{try{await init();await query("DELETE FROM ytmr_listening_sessions_v1 s USING ytmr_listening_settings_v1 p WHERE s.room=p.room AND (p.data->>'retentionDays')::int>0 AND s.day < CURRENT_DATE-((p.data->>'retentionDays')::int-1)");lastPrune=now();}catch{}});
  }
  async function request(scope,action,value,paired=false){
    if(!validScope(scope)||!query)throw Error('Neon is required for listening statistics');
    await init();
    return serial(async()=>{
      let p=prefs(scope);
      if(paired&&(!p.allowPaired||!['read','settings'].includes(action)))throw Error('Listening statistics are private');
      if(action==='settings')return {settings:paired?{enabled:p.enabled}:p,writeFailed};
      if(action==='configure'){
        if(paired)throw Error('Owner only');
        const next=cleanSettings(value.settings);
        await query("INSERT INTO ytmr_listening_settings_v1(room,data) VALUES ($1,$2::jsonb) ON CONFLICT(room) DO UPDATE SET data=EXCLUDED.data",[scope,JSON.stringify(next)]);
        if(p.enabled!==next.enabled||p.includeYoutube!==next.includeYoutube)end(scope);
        settings.set(scope,next);lastPrune=0;return {settings:next};
      }
      if(action==='clear'){
        if(paired||value.confirm!==true)throw Error('Confirmation required');
        // Serialized with writes: no buffered record can resurrect deleted history.
        active.delete(scope);for(const [k,r] of pending)if(r.room===scope)pending.delete(k);
        await query("DELETE FROM ytmr_listening_sessions_v1 WHERE room=$1",[scope]);
        return {cleared:true,settings:p};
      }
      const [from,to]=cleanRange(value);
      // Flush observed playback before reading. A failure is surfaced, never reported as empty success.
      await write();
      const params=[scope,from,to];
      if(action==='read'){
        const rows=await query("WITH r AS (SELECT * FROM ytmr_listening_sessions_v1 WHERE room=$1 AND day BETWEEN $2::date AND $3::date), tracks AS (SELECT track,max(title) title,max(artist) artist,max(video_id) video_id,sum(listened) ms,sum(plays) plays FROM r GROUP BY track ORDER BY ms DESC,track LIMIT 10), artists AS (SELECT artist,sum(listened) ms,sum(plays) plays FROM r GROUP BY artist ORDER BY ms DESC,artist LIMIT 10), days AS (SELECT day,sum(listened) ms,sum(plays) plays FROM r GROUP BY day ORDER BY day DESC LIMIT 366), history AS (SELECT id,min(started) started,max(ended) ended,max(title) title,max(artist) artist,max(site) site,max(video_id) video_id,sum(listened) ms,sum(plays) plays,sum(short) short FROM r GROUP BY id ORDER BY ended DESC LIMIT 100) SELECT jsonb_build_object('ms',coalesce(sum(listened),0),'plays',coalesce(sum(plays),0),'short',coalesce(sum(short),0),'tracks',count(DISTINCT track),'artists',count(DISTINCT nullif(artist,'')),'days',count(DISTINCT day),'topTracks',coalesce((SELECT jsonb_agg(to_jsonb(tracks) ORDER BY ms DESC,track) FROM tracks),'[]'::jsonb),'topArtists',coalesce((SELECT jsonb_agg(to_jsonb(artists) ORDER BY ms DESC,artist) FROM artists),'[]'::jsonb),'daily',coalesce((SELECT jsonb_agg(to_jsonb(days) ORDER BY day) FROM days),'[]'::jsonb),'history',coalesce((SELECT jsonb_agg(to_jsonb(history) ORDER BY ended DESC) FROM history),'[]'::jsonb))::text AS data FROM r",params);
        return {stats:JSON.parse(rows[0].data),settings:paired?{enabled:p.enabled}:p,writeFailed};
      }
      if(action==='export'){
        if(paired)throw Error('Owner only');
        const cursor=value.cursor;
        if(cursor&&(!dateValid(cursor.day)||typeof cursor.id!=='string'||!/^[a-f0-9-]{36}$/.test(cursor.id)))throw Error('Invalid export cursor');
        const rows=await query("SELECT id::text,day::text,track,title,artist,site,video_id,duration,started,ended,listened,plays,short FROM ytmr_listening_sessions_v1 WHERE room=$1 AND day BETWEEN $2::date AND $3::date AND ($4::date IS NULL OR (day,id)>($4::date,$5::uuid)) ORDER BY day,id LIMIT 201",[...params,cursor?.day||null,cursor?.id||null]);
        const page=rows.slice(0,200),last=page.at(-1);
        return {rows:page,next:rows.length>200?{day:last.day,id:last.id}:null};
      }
      throw Error('Unknown listening action');
    });
  }
  return {init,observe,end,flush,prune,request,prefs,pendingCount:()=>pending.size};
}
module.exports={createListeningStore,observedMs,trackOf,cleanSettings,cleanRange};
