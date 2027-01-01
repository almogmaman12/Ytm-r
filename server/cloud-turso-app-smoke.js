'use strict';
// No credentials, endpoints or networking in this module. The caller must
// provision a disposable *empty* database and supply a scoped Hrana transport;
// production/replica/backup databases must never be passed in. A successful
// rehearsal is not ownership, writer-fencing, or promotion evidence.
const {turso}=require('./cloud-atomic');
const {schemas,schemaVersion,migration,canonicalRow,canonicalJson,statements}=require('./cloud-portable');
const {operations}=require('./cloud-operations');
const MAX_BATCHES=24,MAX_STEPS=32,MAX_BYTES=256*1024;
const names=Object.keys(schemas);
const MAX='9223372036854775807',MIN='-9223372036854775808';
const WIDE='9007199254740993';
const fixtureJson='{"exact":90071992547409931234567891,"text":"בדיקה","items":[true,null]}';
const sample={text:'synthetic-only',uuid:'550e8400-e29b-41d4-a716-446655440000',date:'2024-02-29',timestamp:'2024-02-29T03:15:01.012345Z',json:fixtureJson,int16:1,int32:3,int64:MAX,bytea:'00ff'};
const stmt=(sql,params=[])=>({sql,params});
const check=(condition)=>{if(!condition)throw Error('Synthetic assertion failed');};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const key=(name,row)=>Object.fromEntries(schemas[name].keys.map(k=>[k,row[k]]));
function row(name){
  const value=Object.fromEntries(Object.entries(schemas[name].columns).map(([field,type])=>[field,sample[type.replace(/\?$/,'')]]));
  if(name==='ytmr_device_activity_v1')value.at_ms=MIN;
  if(name==='ytmr_relay_sessions_v1')value.ended_ms=null;
  return canonicalRow(name,value);
}
const room='a'.repeat(64),device={id:'1'.repeat(16),hash:'2'.repeat(64),token:'synthetic_device_token_12345678',created:1,lastSeen:2};
const share='d'.repeat(32),hash='c'.repeat(64),version='e'.repeat(32);
const layout={landing:'dashboard',density:'compact',cards:['music','pc','chrome','calendar','health'].map(id=>({id,show:true,wide:false})),actions:['next'],nav:['dashboard','playing','search','library','queue','pc'].map(id=>({id,show:true}))};
const listen={room,id:sample.uuid,day:sample.date,track:'synthetic-track',title:'Synthetic song',artist:'Synthetic artist',site:'ytm',video_id:'abcdefghijk',duration:180,started:'1709176500000',ended:'1709176530000',listened:WIDE,plays:1,short:0,art:''};

async function runTursoAppSmoke({sendBatch}={}){
  if(typeof sendBatch!=='function')throw Error('Scoped synthetic Hrana transport required');
  let batches=0,steps=0,bytes=0,stage='schema',rollbackEvidence=false;
  const run=turso(async payload=>{
    const size=Buffer.byteLength(JSON.stringify(payload));
    if(batches>=MAX_BATCHES||payload.steps.length>MAX_STEPS||size>MAX_BYTES)throw Error('Synthetic rehearsal limit');
    batches++;steps+=payload.steps.length;bytes+=size;
    const reply=await sendBatch(payload);
    // Distinguish a confirmed constraint failure and successful rollback from
    // an unrelated transport/adapter rejection. The first insert must really
    // have run; COMMIT must be skipped and ROLLBACK acknowledged.
    if(stage==='rollback'&&payload.steps.length===5){
      const r=reply?.step_results,e=reply?.step_errors,code=e?.[2]?.code;
      const constraint=typeof code==='string'&&/^SQLITE_CONSTRAINT(?:_PRIMARYKEY|_UNIQUE)?$/.test(code)||
        typeof e?.[2]?.message==='string'&&e[2].message.includes('UNIQUE constraint failed: ytmr_migrations_v1.name');
      rollbackEvidence=Array.isArray(r)&&r.length===5&&Array.isArray(e)&&e.length===5&&
        !!r[0]&&!!r[1]&&r[2]===null&&r[3]===null&&!!r[4]&&constraint&&
        !e[0]&&!e[1]&&!!e[2]&&!e[3]&&!e[4];
    }
    return reply;
  });
  const tables=Object.fromEntries(names.map(name=>[name,statements('turso',name)]));
  const checks={schema:false,roundTrip:false,rollback:false,paired:false,calendar:false,layout:false,aiShare:false,backup:false,listening:false,cleanup:false};
  try{
    // No read/then-write race: the empty schema assertion is the first
    // statement in the same write transaction as the bounded migration.
    const ddls=migration(schemaVersion);
    check(names.length===18&&ddls.length===24);
    await run([stmt("SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*') THEN 1 ELSE json_extract('nonempty rehearsal scope','$') END AS isolated"),...ddls]);
    const [objects]=await run([stmt("SELECT name,type,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name")]);
    const expected=ddls.map(({sql})=>{
      const m=/^CREATE (TABLE|INDEX) IF NOT EXISTS "([a-z0-9_]+)"/.exec(sql);
      check(m);return {name:m[2],type:m[1].toLowerCase(),sql:sql.replace(' IF NOT EXISTS','')};
    }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
    check(same(objects.map(({name,type,sql})=>({name,type,sql})),expected));
    checks.schema=true;
    stage='round_trip';
    const rows=names.map(name=>row(name));
    await run(names.map((name,i)=>tables[name].upsert(rows[i])));
    const stored=await run(names.map((name,i)=>tables[name].read(key(name,rows[i]))));
    check(stored.length===18&&stored.every((result,i)=>result.length===1&&same(canonicalRow(names[i],result[0]),rows[i])));
    await run(names.map((name,i)=>tables[name].remove(key(name,rows[i]))));
    check((await run(names.map((name,i)=>tables[name].read(key(name,rows[i]))))).every(result=>result.length===0));
    checks.roundTrip=true;
    stage='rollback';
    const marker='synthetic-rollback-marker';
    let rejected=false;
    try{
      await run([stmt('INSERT INTO ytmr_migrations_v1(name) VALUES (?1)',[marker]),stmt('INSERT INTO ytmr_migrations_v1(name) VALUES (?1)',[marker])]);
    }catch(e){if(e.message==='Turso batch not confirmed')rejected=true;else throw e;}
    check(rejected&&rollbackEvidence);
    check((await run([tables.ytmr_migrations_v1.read({name:marker})]))[0].length===0);
    checks.rollback=true;
    const ops=operations('Turso',run);
    stage='paired';
    await ops.insertDevice(device);
    // Device reads normalize JSON object key order while strictly validating
    // the native identity and complete credential. Compare canonical content,
    // not the incidental insertion order of synthetic object properties.
    check(canonicalJson(JSON.stringify(await ops.lookupDevice(device.id)))===canonicalJson(JSON.stringify(device)));
    await ops.revokeDevice(device.id);
    checks.paired=true;
    stage='calendar';
    await ops.saveCalendar({room_key:room,at_ms:MAX,data:fixtureJson});
    const calendar=await ops.loadCalendar('0');
    check(calendar.length===1&&calendar[0].room_key===room&&canonicalJson(calendar[0].data)===canonicalJson(fixtureJson));
    checks.calendar=true;
    stage='layout';
    check(await ops.saveLayout(room,layout,WIDE,false));
    const saved=await ops.loadLayout(room);
    check(saved?.updated===WIDE&&same(saved.layout,layout));
    checks.layout=true;
    stage='ai_share';
    const config=JSON.stringify({source:share,mode:'document',retainRevisions:2,configVersion:version});
    check((await ops.createShare(room,share,hash,config)).status==='created');
    const linked=await ops.readShareByHash(hash);
    check(linked?.room===room&&linked.id===share&&canonicalJson(linked.config)===canonicalJson(config));
    check(await ops.revokeShare(room,share));
    check(await ops.readShareByHash(hash)===null);
    checks.aiShare=true;
    stage='backup';
    await ops.putCompanionBackup({room,envelope:'synthetic-opaque-envelope',updated:MAX});
    const backup=await ops.getCompanionBackup(room);
    check(backup.length===1&&backup[0].room===room&&backup[0].envelope==='synthetic-opaque-envelope'&&backup[0].updated===MAX);
    checks.backup=true;
    stage='listening';
    await ops.upsertListening([listen]);
    const stats=await ops.listeningStats(room,listen.day,listen.day);
    check(stats?.ms===WIDE&&stats.plays==='1'&&stats.topTracks[0]?.ms===WIDE&&stats.history[0]?.id===listen.id);
    checks.listening=true;
    stage='cleanup';
    // Exact synthetic keys only. The caller still deletes the disposable
    // database even if this check cannot complete or an ACK is ambiguous.
    const namedKeys={ytmr_devices_v1:{id:device.id},ytmr_calendar_v1:{room_key:room},ytmr_phone_layout_v1:{room},
      ytmr_ai_shares_v1:{id:share},ytmr_companion_backup_v1:{room},ytmr_listening_sessions_v1:{room,id:listen.id,day:listen.day}};
    const removals=Object.entries(namedKeys).map(([name,k])=>tables[name].remove(k));
    const verified=await run([...removals,...names.map(name=>stmt('SELECT CAST(count(*) AS TEXT) AS n FROM "'+name+'"'))]);
    check(verified.slice(removals.length).length===18&&verified.slice(removals.length).every(result=>result.length===1&&result[0].n==='0'));
    checks.cleanup=true;
    return {status:'verified',tables:names.length,ddl:ddls.length,batches,steps,bytes,schemaVersion,checks,scope:'synthetic_disposable_only',eligible:false};
  }catch{
    // Never include provider responses, SQL, credentials, or data in errors.
    throw Object.assign(Error('Synthetic Turso application rehearsal unconfirmed'),{code:'TURSO_APP_SMOKE_UNCONFIRMED',stage,batches,steps,bytes});
  }
}
module.exports={runTursoAppSmoke,MAX_BATCHES,MAX_STEPS,MAX_BYTES};
