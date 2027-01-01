'use strict';

const {schemas,canonicalRow,canonicalJson,encodeValue,statements}=require('./cloud-portable');
const aggregate=require('./cloud-exact-aggregate');
const sessions='ytmr_listening_sessions_v1';
const settings='ytmr_listening_settings_v1';
const metrics='ytmr_ops_metrics_v1';
const usage='ytmr_usage_v1';
const operations='ytmr_ops_events_v1';
const connections='ytmr_connections_v1';
const latency='ytmr_ops_latency_v1';
const relay='ytmr_relay_sessions_v1';

function count(value) {
  return encodeValue('int64',Number.isSafeInteger(value)?String(value):value);
}
function relayStartTime(value){
  const raw=count(value);
  if(!/^(0|[1-9][0-9]{0,18})$/.test(raw))throw Error('Invalid relay start timestamp');
  return raw;
}
function relayStartIdentity(boot,started){
  const id=encodeValue('text',boot);
  if(!id||id.length>256)throw Error('Invalid relay boot identity');
  return {id,started_ms:relayStartTime(started)};
}
// A boot identity and creation timestamp are immutable. A known duplicate
// insert may refer to this same active boot after a prior lost ACK, but only
// an exact readback (not an arbitrary existing session) can establish that.
function confirmRelayStart(rows,boot,started,fresh=false){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  try{
    const identity=relayStartIdentity(boot,started),at=identity.started_ms;
    if(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===4&&
      ['id','started_ms','observed_ms','ended_ms'].every(key=>Object.hasOwn(row,key))&&row.id===boot&&
      row.started_ms===at&&typeof row.observed_ms==='string'&&relayStartTime(row.observed_ms)===row.observed_ms&&
      (fresh===true?row.observed_ms===at:BigInt(row.observed_ms)>=BigInt(at))&&row.ended_ms===null)
      return {id:row.id,started_ms:row.started_ms,observed_ms:row.observed_ms,ended_ms:null};
  }catch{}
  throw Error('Relay start outcome unconfirmed');
}
// A committed batch with a zero-row checkpoint UPDATE is not an
// observed session checkpoint. Exact int64 strings avoid driver rounding.
function confirmRelayCheckpoint(rows,boot,observed,ended){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  try{
    if(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===3&&
      ['id','observed_ms','ended_ms'].every(key=>Object.hasOwn(row,key))&&row.id===boot&&
      typeof row.observed_ms==='string'&&count(row.observed_ms)===row.observed_ms&&
      BigInt(row.observed_ms)>=BigInt(count(observed))&&row.ended_ms===(ended===null?null:count(ended)))
      return {id:row.id,observed_ms:row.observed_ms,ended_ms:row.ended_ms};
  }catch{}
  throw Error('Relay checkpoint outcome unconfirmed');
}
function exactOpsPreference(rows,scope,raw=false){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||
     !Object.hasOwn(row,'scope')||!Object.hasOwn(row,'data')||row.scope!==scope||typeof row.data!=='string')
    throw Error('Notification preference outcome unconfirmed');
  const canonical=canonicalJson(row.data);
  return raw===true?row.data:canonical;
}
// Exact provider result. Preserve the raw readback for a future CAS, but
// validate its lossless JSON representation and scope before use.
function exactListeningSettingsRow(rows,room,expectedCanonical){
  if(Array.isArray(rows)&&rows.length===0)return null;
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||
     !Object.hasOwn(row,'room')||!Object.hasOwn(row,'data')||row.room!==room||typeof row.data!=='string')
    throw Error('Listening settings outcome unconfirmed');
  try{const canonical=canonicalJson(row.data);if(expectedCanonical!==undefined&&canonical!==expectedCanonical)throw Error();}
  catch{throw Error('Listening settings outcome unconfirmed');}
  return row.data;
}
function date(value) {
  return encodeValue('date',value);
}
function stripRoom(row) {
  const {room,...rest}=row;
  return rest;
}
function listeningRow(row) {
  return canonicalRow(sessions,{...row,started:count(row.started),ended:count(row.ended),listened:count(row.listened)});
}
const listeningIdentity=row=>JSON.stringify([row.room,row.id,row.day]);
function listeningExpectedRows(rows){
  if(!Array.isArray(rows)||rows.length>10000)throw Error('Invalid listening batch');
  const expected=rows.map(listeningRow),keys=new Set();
  for(const row of expected){
    const key=listeningIdentity(row);
    if(keys.has(key))throw Error('Duplicate listening session identity');
    keys.add(key);
  }
  return expected;
}
function listeningReturning(provider){
  if(!['postgres','d1','turso'].includes(provider))throw Error('Invalid listening provider');
  const pg=provider==='postgres';
  return Object.keys(schemas[sessions].columns).map(field=>{
    const col='"'+field+'"';
    if(field==='day'&&pg)return "to_char("+col+",'YYYY-MM-DD') AS "+col;
    if(['id','day','duration','started','ended','listened','plays','short'].includes(field))return 'CAST('+col+' AS TEXT) AS '+col;
    return col;
  }).join(',');
}
function confirmListeningBatch(rows,expected){
  const requested=listeningExpectedRows(expected);
  if(!Array.isArray(rows)||rows.length!==requested.length)throw Error('Listening history outcome unconfirmed');
  const remaining=new Map(requested.map(row=>[listeningIdentity(row),row]));
  try{
    for(const source of rows){
      // The provider must return wide timestamps/counts as text, not a
      // potentially rounded driver number. Canonical field validation also
      // rejects malformed or extra data.
      if(!source||!['started','ended','listened'].every(k=>typeof source[k]==='string'))throw Error();
      const row=canonicalRow(sessions,source),key=listeningIdentity(row),wanted=remaining.get(key);
      if(!wanted||!['track','title','artist','site','duration','started'].every(k=>row[k]===wanted[k])||
        BigInt(row.ended)<BigInt(wanted.ended)||BigInt(row.listened)<BigInt(wanted.listened)||
        row.plays<wanted.plays||row.short<wanted.short||
        (wanted.art&&row.art!==wanted.art)||(wanted.video_id&&row.video_id!==wanted.video_id))throw Error();
      remaining.delete(key);
    }
    if(remaining.size)throw Error();
  }catch{throw Error('Listening history outcome unconfirmed');}
  return rows;
}
const activityTable='ytmr_device_activity_v1';
const activityReturning='id,room_key,CAST(at_ms AS TEXT) AS at_ms,CAST(data AS TEXT) AS data';
function activityExpectedRows(rows){
  if(!Array.isArray(rows)||rows.length>10000)throw Error('Invalid activity batch');
  const normalized=rows.map(row=>canonicalRow(activityTable,row)),ids=new Set();
  for(const row of normalized){
    if(ids.has(row.id))throw Error('Duplicate activity identity');
    ids.add(row.id);
  }
  return normalized;
}
// Verify only exact immutable rows, never conflate a duplicate primary key
// with an identical event. A definitively empty/subset insert result can be
// checked against the existing same-room record, without a second mutation.
function activityMissingRows(rows,expected){
  const requested=activityExpectedRows(expected);
  if(!Array.isArray(rows)||rows.length>requested.length)throw Error('Activity outcome unconfirmed');
  const missing=new Map(requested.map(row=>[row.id,row]));
  try{
    for(const row of rows){
      const wanted=row&&missing.get(row.id);
      if(!wanted||Object.keys(row).length!==4||typeof row.at_ms!=='string'||typeof row.data!=='string'||
        row.room_key!==wanted.room_key||row.at_ms!==wanted.at_ms||canonicalJson(row.data)!==wanted.data)throw Error();
      missing.delete(row.id);
    }
  }catch{throw Error('Activity outcome unconfirmed');}
  return [...missing.values()];
}
function confirmActivityBatch(rows,expected){
  if(activityMissingRows(rows,expected).length)throw Error('Activity outcome unconfirmed');
  return rows;
}
function activityLookup(provider,rows){
  const identities=rows.map(({id,room_key})=>({id,room_key}));
  const pg=provider==='postgres';
  const source=pg?'jsonb_to_recordset($1::jsonb) AS wanted(id text,room_key text)':'json_each(?1) AS wanted';
  const field=key=>pg?'wanted.'+key:"json_extract(wanted.value,'$."+key+"')";
  return {sql:'SELECT a.id,a.room_key,CAST(a.at_ms AS TEXT) AS at_ms,CAST(a.data AS TEXT) AS data FROM '+activityTable+
    ' AS a JOIN '+source+' ON a.id='+field('id')+' AND a.room_key='+field('room_key'),params:[JSON.stringify(identities)]};
}
function chunks(rows) {
  const groups=[];
  let current=[],bytes=2;
  for(const row of rows){
    const encoded=JSON.stringify(row);
    const size=Buffer.byteLength(encoded)+1;
    if(size>256*1024-2) throw Error('Portable batch row is too large');
    if(bytes+size>256*1024||current.length===1000){
      groups.push('['+current.join(',')+']');
      current=[];bytes=2;
    }
    current.push(encoded);bytes+=size;
  }
  if(current.length) groups.push('['+current.join(',')+']');
  return groups;
}

function createBatchOps(provider,runAtomic) {
  if(!['postgres','d1','turso'].includes(provider)) throw Error('Unknown portable provider');
  if(typeof runAtomic!=='function') throw Error('Atomic batch execution is required');
  const pg=provider==='postgres';
  const mark=n=>(pg?'$':'?')+n;
  const number=n=>pg?mark(n)+'::bigint':'CAST('+mark(n)+' AS INTEGER)';
  const day=n=>pg?mark(n)+'::date':mark(n);
  const uuid=n=>pg?mark(n)+'::uuid':mark(n);
  const binary=value=>pg?value+' COLLATE "C"':value;
  const maxValue=pg?'GREATEST':'max';
  const statement=(sql,params)=>({sql,params});
  async function execute(batch){
    if(batch.length===0) return [];
    const result=await runAtomic(batch);
    if(!Array.isArray(result)||result.length!==batch.length||!result.every(Array.isArray)){
      throw Error('Incomplete atomic batch result');
    }
    return result;
  }
  // Each call describes a named operation over allowlisted tables and
  // bindings. SQLite batches use one JSON binding per insert, leaving room
  // for D1's bound-parameter limit. Values are validated before any SQL runs.
  function insert(table,rows,conflict) {
    const columns=Object.keys(schemas[table].columns);
    if(!Array.isArray(rows)||rows.length>10000) throw Error('Invalid portable batch size');
    const values=rows.map(row=>canonicalRow(table,row));
    const expressions=columns.map(column=>{
      const type=schemas[table].columns[column].replace(/\?$/,'');
      if(pg) return type==='json'?column+'::jsonb':column;
      const value="json_extract(value,'$."+column+"')";
      return type==='int64'?'CAST('+value+' AS INTEGER)':value;
    });
    // WHERE true disambiguates the SQLite INSERT SELECT ON CONFLICT syntax.
    const types={text:'text',int16:'smallint',int32:'integer',int64:'bigint',uuid:'uuid',date:'date',json:'text',timestamp:'timestamptz'};
    const wire=columns.map(column=>column+' '+types[schemas[table].columns[column].replace(/\?$/,'')]).join(',');
    const source=pg?'jsonb_to_recordset($1::jsonb) AS wire('+wire+')':'json_each(?1) WHERE true';
    return chunks(values).map(payload=>statement(
      'INSERT INTO '+table+' ('+columns.join(',')+') SELECT '+expressions.join(',')+
      ' FROM '+source+' ON CONFLICT '+conflict,[payload]
    ));
  }

  async function startRelay(boot,started){
    const {id:key,started_ms:at}=relayStartIdentity(boot,started),batch=insert(relay,[{id:key,started_ms:at,observed_ms:at,ended_ms:null}],
      '(id) DO NOTHING');
    batch[0].sql+=' RETURNING id,CAST(started_ms AS TEXT) AS started_ms,CAST(observed_ms AS TEXT) AS observed_ms,CAST(ended_ms AS TEXT) AS ended_ms';
    const [rows]=await execute(batch);
    if(Array.isArray(rows)&&rows.length===0){
      // Only a definitively empty INSERT result can precede this bounded
      // existing-row check. Malformed/lost ACKs never trigger a retry/read.
      const [existing]=await execute([statements(provider,relay).read({id:key})]);
      return confirmRelayStart(existing,key,at);
    }
    return confirmRelayStart(rows,key,at,true);
  }
  async function flushSystem({boot,events=[],totals=[],checkpoint}){
    const eventRows=events.map(({id,scope,kind,at})=>({id,scope,kind,at_ms:count(at)}));
    const totalRows=totals.map(({day:at,calls,errors,ms})=>({boot,day:date(at),calls:count(calls),errors:count(errors),ms:count(ms)}));
    const batch=[
      ...insert(connections,eventRows,'(id) DO NOTHING'),
      ...insert(usage,totalRows,'(boot,day) DO UPDATE SET calls=excluded.calls, errors=excluded.errors, ms=excluded.ms')
    ];
    if(checkpoint) batch.push(statement(
      'UPDATE '+relay+' SET observed_ms='+maxValue+'(observed_ms,'+number(2)+'),ended_ms='+number(3)+' WHERE id='+mark(1)+
      ' RETURNING id,CAST(observed_ms AS TEXT) AS observed_ms,CAST(ended_ms AS TEXT) AS ended_ms',
      [encodeValue('text',boot),count(checkpoint.observed),checkpoint.ended===null?null:count(checkpoint.ended)]
    ));
    const result=await execute(batch);
    if(checkpoint)return confirmRelayCheckpoint(result.at(-1),boot,checkpoint.observed,checkpoint.ended);
  }
  async function pruneSystem(cutoff,beforeDay,currentBoot=undefined){
    const until=count(cutoff),keep=currentBoot!==undefined;
    await execute([
      statement('DELETE FROM '+connections+' WHERE at_ms<='+number(1),[until]),
      statement('DELETE FROM '+relay+' WHERE observed_ms<='+number(1)+(keep?' AND id<>'+mark(2):''),keep?[until,encodeValue('text',currentBoot)]:[until]),
      statement('DELETE FROM '+usage+' WHERE day<'+mark(1),[date(beforeDay)])
    ]);
  }
  async function flushOps({boot,events=[],points=[],totals=[]}){
    const eventRows=events.map(({id,scope,kind,at})=>({id,scope,kind,at_ms:count(at)}));
    const sampleRows=points.map(({id,scope,role,ms,at})=>({id,scope,role,ms,at_ms:count(at)}));
    const totalRows=totals.map(({day:at,name,calls,errors,ms})=>({boot,day:date(at),name,calls:count(calls),errors:count(errors),ms:count(ms)}));
    await execute([
      ...insert(operations,eventRows,'(id) DO NOTHING'),
      ...insert(latency,sampleRows,'(id) DO NOTHING'),
      ...insert(metrics,totalRows,'(boot,day,name) DO UPDATE SET calls=excluded.calls, errors=excluded.errors, ms=excluded.ms')
    ]);
  }
  async function pruneOps(cutoff,beforeDay){
    const until=count(cutoff);
    await execute([
      statement('DELETE FROM '+operations+' WHERE at_ms<='+number(1),[until]),
      statement('DELETE FROM '+latency+' WHERE at_ms<='+number(1),[until]),
      statement('DELETE FROM '+metrics+' WHERE day<'+mark(1),[date(beforeDay)])
    ]);
  }
  async function appendActivity(rows){
    const expected=activityExpectedRows(rows),batch=insert(activityTable,expected,'(id) DO NOTHING');
    for(const op of batch)op.sql+=' RETURNING '+activityReturning;
    const result=await execute(batch),confirmed=[],lookups=[],missing=[];
    for(let i=0;i<batch.length;i++){
      const absent=activityMissingRows(result[i],JSON.parse(batch[i].params[0]));
      confirmed.push(...result[i]);
      if(absent.length){lookups.push(activityLookup(provider,absent));missing.push(absent);}
    }
    // No lookup after malformed or thrown responses; only definite missing
    // identities are eligible for bounded same-room readback.
    const recovered=await execute(lookups);
    for(let i=0;i<recovered.length;i++)confirmed.push(...confirmActivityBatch(recovered[i],missing[i]));
    return confirmActivityBatch(confirmed,expected);
  }
  async function getOpsPreferences(scope,raw=false){
    const [rows]=await execute([statements(provider,'ytmr_ops_prefs_v1').read({scope})]);
    return exactOpsPreference(rows,scope,raw);
  }
  async function setOpsPreferences(scope,data,expected=undefined,raw=false){
    const value=canonicalJson(data),key=encodeValue('text',scope);
    const json=n=>mark(n)+(pg?'::jsonb':'');
    let op;
    if(expected===undefined)op=statements(provider,'ytmr_ops_prefs_v1').upsert({scope,data:value});
    else if(expected===null)op=statement('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES ('+mark(1)+','+json(2)+') ON CONFLICT(scope) DO NOTHING',[key,value]);
    else{
      const prior=canonicalJson(expected);
      // The live service opts into exact native text CAS, including raw
      // PostgreSQL numeric-scale differences and noncanonical SQLite JSON.
      // Existing callers of the canonical contract keep their old behavior.
      const match=raw===true?'CAST(data AS TEXT) COLLATE '+(pg?'"C"':'BINARY')+'='+mark(3):'data='+json(3);
      op=statement('UPDATE ytmr_ops_prefs_v1 SET data='+json(2)+' WHERE scope='+mark(1)+' AND '+match,[key,value,raw===true?expected:prior]);
    }
    op.sql+=' RETURNING scope,CAST(data AS TEXT) AS data';
    const [rows]=await execute([op]),stored=exactOpsPreference(rows,key,raw);
    if(stored!==null&&canonicalJson(stored)!==value)throw Error('Notification preference outcome unconfirmed');
    return stored;
  }

  async function upsertListening(rows){
    const expected=listeningExpectedRows(rows),latest=['ended','listened','plays','short'].map(field=>
      field+'='+maxValue+'('+sessions+'.'+field+',excluded.'+field+')');
    const metadata=['art','video_id'].map(field=>field+"=coalesce(nullif(excluded."+field+",''),"+sessions+'.'+field+')');
    const batch=insert(sessions,expected,'(room,id,day) DO UPDATE SET '+[...latest,...metadata].join(','));
    for(const op of batch)op.sql+=' RETURNING '+listeningReturning(provider);
    const result=await execute(batch),confirmed=[];
    for(let i=0;i<batch.length;i++)confirmed.push(...confirmListeningBatch(result[i],JSON.parse(batch[i].params[0])));
    return confirmed;
  }
  async function getListeningSettings(room){
    const [rows]=await execute([statements(provider,settings).read({room})]);
    return exactListeningSettingsRow(rows,room);
  }
  async function setListeningSettings(room,data,expectedData){
    // Omitted predecessor retains the old named-operation contract.
    // Explicit null means observed absence, not an unavailable/unknown read.
    if(expectedData===undefined){await execute([statements(provider,settings).upsert({room,data})]);return;}
    if(typeof room!=='string'||!/^[a-f0-9]{64}$/.test(room)||(expectedData!==null&&typeof expectedData!=='string'))throw Error('Invalid listening settings predecessor');
    if(expectedData!==null)canonicalJson(expectedData);
    const next=canonicalRow(settings,{room,data}).data;
    const value=mark(2)+(pg?'::jsonb':''),projection=' RETURNING room,CAST(data AS TEXT) AS data';
    const sql=expectedData===null?'INSERT INTO '+settings+'(room,data) VALUES ('+mark(1)+','+value+') ON CONFLICT(room) DO NOTHING'+projection:
      'UPDATE '+settings+' SET data='+value+' WHERE room='+mark(1)+' AND CAST(data AS TEXT) COLLATE '+(pg?'"C"':'BINARY')+'='+mark(3)+projection;
    const [rows]=await execute([statement(sql,expectedData===null?[room,next]:[room,next,expectedData])]);
    return exactListeningSettingsRow(rows,room,next);
  }
  async function clearListening(room){
    // The service serializes this operation with observed playback and checks
    // owner consent before invoking the adapter.
    await execute([statement('DELETE FROM '+sessions+' WHERE room='+mark(1),[encodeValue('text',room)])]);
  }
  async function pruneListening(){
    const retention=pg?"CAST(p.data->>'retentionDays' AS INTEGER)":"json_extract(p.data,'$.retentionDays')";
    const threshold=pg?'CURRENT_DATE-('+retention+'-1)':"date('now','-'||("+retention+"-1)||' days')";
    await execute([statement('DELETE FROM '+sessions+' AS s WHERE EXISTS (SELECT 1 FROM '+settings+
      ' p WHERE p.room=s.room AND '+retention+' IN (30,90,365) AND s.day<'+threshold+')',[])]);
  }

  function range(room,from,to){
    if(date(from)>date(to)) throw Error('Invalid listening range');
    return {
      params:[encodeValue('text',room),from,to],
      where:'room='+mark(1)+' AND day BETWEEN '+day(2)+' AND '+day(3)
    };
  }
  async function exportListening(room,from,to,cursor=null){
    const {where,params}=range(room,from,to);
    const projection=Object.keys(schemas[sessions].columns).filter(field=>field!=='room').map(field=>
      ['started','ended','listened','day','id'].includes(field)?'CAST('+field+' AS TEXT) AS '+field:field
    );
    if(cursor) params.push(date(cursor.day),encodeValue('uuid',cursor.id));
    const boundary=cursor?' AND (day,id)>('+day(4)+','+uuid(5)+')':'';
    const [data]=await execute([statement(
      'SELECT '+projection.join(',')+' FROM '+sessions+' WHERE '+where+boundary+' ORDER BY day,id LIMIT 201',params
    )]);
    const rows=data.slice(0,200).map(row=>stripRoom(canonicalRow(sessions,{room,...row})));
    const last=rows.at(-1);
    return {rows,next:data.length>200?{day:last.day,id:last.id}:null};
  }

  async function listeningStats(room,from,to){
    const {where,params}=range(room,from,to);
    const track="CASE WHEN video_id<>'' THEN site||':'||video_id ELSE track END";
    const maximum=name=>'max('+binary(name)+') AS '+name;
    const trackFields=['title','artist','site','video_id','art'].map(maximum).join(',');
    const scope='WITH r AS (SELECT * FROM '+sessions+' WHERE '+where+') ';
    const numericTotals='CAST(sum(listened) AS TEXT) AS ms,CAST(sum(plays) AS TEXT) AS plays';
    // Keep read-only CTEs inside a SELECT without relaxing router fencing.
    // Apply sorting and limits at the outer level, before serializing totals.
    const read=(fields,body,order='')=>statement('SELECT '+fields+' FROM ('+scope+body+') AS stats'+order,params);
    if(!pg){
      const grouped=(column,alias)=>aggregate.parts(column,alias);
      const sums=(empty=false)=>[
        aggregate.parts('listened','ms',{empty}),aggregate.parts('plays','plays',{empty}),
        aggregate.parts('short','short',{empty})
      ].join(',');
      const project=names=>names.map(n=>aggregate.projection(n)).join(',');
      const groupTotals=grouped('listened','total')+','+grouped('plays','play_count');
      const ranking=aggregate.projection('ms','total')+','+aggregate.projection('plays','play_count');
      const order=aggregate.descending('total');
      const lengths=['ms','plays','short'];
      const batch=[
        read(project(lengths)+',tracks,artists,days','SELECT '+sums(true)+
          ',CAST(count(DISTINCT '+track+') AS TEXT) AS tracks,'+
          "CAST(count(DISTINCT nullif(artist,'')) AS TEXT) AS artists,CAST(count(DISTINCT day) AS TEXT) AS days FROM r"),
        read('track,title,artist,site,video_id,art,'+ranking,
          ', grouped AS (SELECT '+track+' AS track,'+trackFields+','+groupTotals+' FROM r GROUP BY 1) SELECT * FROM grouped',
          ' ORDER BY '+order+','+binary('track')+' LIMIT 10'),
        read('artist,art,video_id,'+ranking,
          ", refs AS (SELECT artist,listened,plays,first_value(nullif(art,'')) OVER (PARTITION BY artist ORDER BY CASE WHEN art='' THEN 1 ELSE 0 END,listened DESC,id,day) AS preferred_art,"+
          "first_value(nullif(video_id,'')) OVER (PARTITION BY artist ORDER BY CASE WHEN video_id='' THEN 1 ELSE 0 END,listened DESC,id,day) AS preferred_video FROM r),"+
          ' grouped AS (SELECT artist,max(preferred_art) AS art,max(preferred_video) AS video_id,'+groupTotals+' FROM refs GROUP BY artist) SELECT * FROM grouped',
          ' ORDER BY '+order+','+binary('artist')+' LIMIT 10'),
        read('CAST(day AS TEXT) AS day,'+project(['ms','plays']),
          ', days AS (SELECT day,'+grouped('listened','ms')+','+grouped('plays','plays')+' FROM r GROUP BY day ORDER BY day DESC LIMIT 366) SELECT * FROM days',
          ' ORDER BY day'),
        read('CAST(id AS TEXT) AS id,CAST(first_at AS TEXT) AS started,CAST(last_at AS TEXT) AS ended,title,artist,site,video_id,art,duration,'+project(lengths),
          ', grouped AS (SELECT id,min(started) AS first_at,max(ended) AS last_at,'+trackFields+',max(duration) AS duration,'+sums()+' FROM r GROUP BY id) SELECT * FROM grouped',
          ' ORDER BY last_at DESC,id LIMIT 100')
      ];
      const [[totals],topTracks,topArtists,daily,history]=await execute(batch);
      const decode=(rows,names)=>rows.map(row=>aggregate.decode(row,names));
      return {...aggregate.decode(totals,lengths),topTracks:decode(topTracks,['ms','plays']),topArtists:decode(topArtists,['ms','plays']),
        daily:decode(daily,['ms','plays']),history:decode(history,lengths)};
    }
    const batch=[
      read('*','SELECT CAST(coalesce(sum(listened),0) AS TEXT) AS ms,CAST(coalesce(sum(plays),0) AS TEXT) AS plays,'+
        'CAST(coalesce(sum(short),0) AS TEXT) AS short,CAST(count(DISTINCT '+track+') AS TEXT) AS tracks,'+
        "CAST(count(DISTINCT nullif(artist,'')) AS TEXT) AS artists,CAST(count(DISTINCT day) AS TEXT) AS days FROM r"),
      read('track,title,artist,site,video_id,art,CAST(total AS TEXT) AS ms,CAST(play_count AS TEXT) AS plays',
        ', grouped AS (SELECT '+track+' AS track,'+trackFields+',sum(listened) AS total,sum(plays) AS play_count FROM r GROUP BY 1) '+
        'SELECT * FROM grouped',' ORDER BY total DESC,'+binary('track')+' LIMIT 10'),
      read('artist,art,video_id,CAST(total AS TEXT) AS ms,CAST(play_count AS TEXT) AS plays',
        ", refs AS (SELECT artist,listened,plays,first_value(nullif(art,'')) OVER (PARTITION BY artist ORDER BY CASE WHEN art='' THEN 1 ELSE 0 END,listened DESC,id,day) AS preferred_art,"+
        "first_value(nullif(video_id,'')) OVER (PARTITION BY artist ORDER BY CASE WHEN video_id='' THEN 1 ELSE 0 END,listened DESC,id,day) AS preferred_video FROM r),"+
        ' grouped AS (SELECT artist,max(preferred_art) AS art,max(preferred_video) AS video_id,sum(listened) AS total,sum(plays) AS play_count FROM refs GROUP BY artist) '+
        'SELECT * FROM grouped',' ORDER BY total DESC,'+binary('artist')+' LIMIT 10'),
      read('CAST(day AS TEXT) AS day,ms,plays',
        ', days AS (SELECT day,'+numericTotals+' FROM r GROUP BY day ORDER BY day DESC LIMIT 366) '+
        'SELECT * FROM days',' ORDER BY day'),
      read('CAST(id AS TEXT) AS id,CAST(first_at AS TEXT) AS started,CAST(last_at AS TEXT) AS ended,title,artist,site,video_id,art,duration,ms,plays,short',
        ', grouped AS (SELECT id,min(started) AS first_at,max(ended) AS last_at,'+trackFields+
        ',max(duration) AS duration,'+numericTotals+',CAST(sum(short) AS TEXT) AS short FROM r GROUP BY id) '+
        'SELECT * FROM grouped',' ORDER BY last_at DESC,id LIMIT 100'),
    ];
    const [[totals],topTracks,topArtists,daily,history]=await execute(batch);
    const plain=rows=>rows.map(row=>({...row}));
    return {...totals,topTracks:plain(topTracks),topArtists:plain(topArtists),daily:plain(daily),history:plain(history)};
  }

  return {startRelay,flushSystem,pruneSystem,flushOps,pruneOps,appendActivity,getOpsPreferences,setOpsPreferences,
    upsertListening,getListeningSettings,setListeningSettings,clearListening,pruneListening,exportListening,listeningStats};
}

module.exports={activityExpectedRows,activityMissingRows,confirmActivityBatch,activityLookup,activityReturning,exactListeningSettingsRow,createBatchOps,relayStartIdentity,confirmRelayStart,confirmRelayCheckpoint,exactOpsPreference,listeningExpectedRows,listeningReturning,confirmListeningBatch};
