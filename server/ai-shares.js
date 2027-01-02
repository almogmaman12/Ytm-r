'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {diffWorkSchedules}=require('./work-schedule');
const {canonicalShareHistoryParts,shareSnapshotReturning,confirmShareSnapshotResult}=require('./cloud-app-ops');
const {canonicalJson}=require('./cloud-portable');
const hash=s=>createHash('sha256').update(s).digest('hex');
const measure=s=>Buffer.byteLength(s,'utf8');
const idPattern=/^[a-f0-9]{32}$/;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const value=(v,max)=>typeof v==='string'&&v.length<=max?v.trim():'';
function weeklyPrefixOf(input,mode,unsaved){
  if(input===undefined||input==='')return '';
  if(typeof input!=='string'||input.length>128)throw fail(400,'Invalid weekly filename prefix.');
  const prefix=input.trim();
  if(!prefix)return '';
  if(mode!=='schedule'||unsaved===true||prefix.length>64||prefix==='.'||prefix==='..'||/[\x00-\x1f\x7f<>:"/\\|?*]/.test(prefix))
    throw fail(400,'Use a literal filename prefix for saved weekly schedules only.');
  return prefix;
}
function config(input){
  if(input.consent!==true||!['document','schedule'].includes(input.mode)||!idPattern.test(input.source||''))throw fail(400,'Select a source and explicitly authorize sharing.');
  const employee=value(input.employee,80);
  const weeklyPrefix=weeklyPrefixOf(input.weeklyPrefix,input.mode,input.allowUnsaved);
  const aliases=Object.fromEntries(['קבלה','טכנאי'].map(role=>[role,(Array.isArray(input.aliases?.[role])?input.aliases[role]:[]).slice(0,10).map(a=>value(a,40)).filter(Boolean)]));
  const retainRevisions=Number.isInteger(input.retainRevisions)?Math.max(1,Math.min(8,input.retainRevisions)):4;
  if(input.mode==='schedule'&&!employee)throw fail(400,'Enter the employee name.');
  return {source:input.source,mode:input.mode,employee,aliases,weeklyPrefix,retainRevisions,allowOffline:input.allowOffline===true,allowIcs:input.allowIcs===true,allowUnsaved:input.allowUnsaved===true,configVersion:randomBytes(16).toString('hex')};
}
const parseJson=x=>typeof x==='string'?JSON.parse(x):x;
const parse=(row)=>({...row,config:parseJson(row.config),history:parseJson(row.history)||[]});
const rawJson=x=>typeof x==='string'?x:JSON.stringify(x);
const validDate=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&new Date(s).toJSON()?.slice(0,10)===s;
const minute=s=>{const m=typeof s==='string'&&/^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);return m?+m[1]*60 + +m[2]:null;};
const assumedWeekWarning='Dates assume the current week in Asia/Jerusalem; the document heading was not used.';
const isAssumedWeek=content=>content.dateBasis==='assumed_current_week';
function snapshot(cfg,input){
  if(cfg.mode==='schedule'){
    const schedule=input.schedule;
    if(input.document!==undefined||input.paragraphs!==undefined)throw fail(400,'Personal sharing only permits projected shifts.');
    if(!Array.isArray(schedule?.shifts)||schedule.shifts.length>500)throw fail(400,'Invalid personal schedule snapshot.');
    const shifts=[];
    for(const raw of schedule.shifts){
      const {date,start,end,role}=raw||{};
      if(!validDate(date)||minute(start)===null||minute(end)===null||start===end||!['קבלה','טכנאי'].includes(role))throw fail(400,'Invalid personal shift.');
      const durationMinutes=(minute(end)-minute(start)+1440)%1440;
      shifts.push({date,start,end,role,durationMinutes});
    }
    const uniq=[...new Map(shifts.map(x=>[JSON.stringify(x),x])).values()].sort((a,b)=>(a.date+a.start+a.end+a.role).localeCompare(b.date+b.start+b.end+b.role));
    const codes=Array.isArray(input.warnings)?input.warnings:[];
    const assumed=codes.includes('assumed_current_week');
    const warnings=assumed?[assumedWeekWarning]:[];
    if(schedule.warning===true||schedule.warnings?.length||codes.some(x=>x!=='assumed_current_week'))warnings.push('Some shifts could not be extracted unambiguously.');
    return {name:cfg.employee,timezone:'Asia/Jerusalem',shifts:uniq,weeks:weeksOf(uniq),warnings,...(assumed?{dateBasis:'assumed_current_week'}:{})};
  }
  if(!Array.isArray(input.paragraphs)||input.paragraphs.length>500||!input.paragraphs.every(x=>typeof x==='string'&&x.length<=12000))throw fail(400,'Invalid document snapshot.');
  const counts=new Map();
  return {paragraphs:input.paragraphs.map(p=>p.trim()).filter(Boolean).map(text=>{
    const key=hash(text).slice(0,24),n=(counts.get(key)||0)+1;counts.set(key,n);
    return {id:key+'-'+n,text};
  })};
}
function dateShift(date,n){const d=new Date(date+'T12:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function localDateTime(stamp){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'}).format(new Date(stamp));}
const sumHours=shifts=>shifts.reduce((sum,x)=>sum+x.durationMinutes,0)/60;
function summarizeSchedule(content,stamp){
  const local=localDateTime(stamp),today=local.slice(0,10),start=dateShift(today,-new Date(today+'T12:00Z').getUTCDay()),week=start+'/'+dateShift(start,6);
  const month=today.slice(0,7),all=content.shifts,shifts=weeksOf(all)[week]||[];
  return {week,shifts,totalHours:sumHours(shifts),monthlyHours:sumHours(all.filter(x=>x.date.startsWith(month))),monthlyHoursScope:'current_snapshot',nextShift:all.find(x=>x.date+' '+x.start>=local)||null};
}
function weeksOf(shifts){
  const out={};
  for(const shift of shifts){
    const start=dateShift(shift.date,-new Date(shift.date+'T12:00Z').getUTCDay());
    const key=start+'/'+dateShift(start,6);
    (out[key]??=[]).push(shift);
  }
  return out;
}
function ics(id,shifts,synced,assumed=false){
  const time=(d,t)=>d.replaceAll('-','')+'T'+t.replace(':','')+'00';
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//YTM Remote//Work Schedule//EN',...shifts.flatMap(x=>[
    'BEGIN:VEVENT','UID:'+hash(id+':'+x.date+':'+x.start+':'+x.role).slice(0,32)+'@ytm-remote',
    'DTSTAMP:'+new Date(synced).toISOString().replace(/[-:]|\.\d{3}/g,''),
    'DTSTART;TZID=Asia/Jerusalem:'+time(x.date,x.start),
    'DTEND;TZID=Asia/Jerusalem:'+time(x.end<x.start?dateShift(x.date,1):x.date,x.end),
    'SUMMARY:'+x.role,...(assumed?['DESCRIPTION:Dates assume the current week in Asia/Jerusalem.']:[]),'END:VEVENT'
  ]),'END:VCALENDAR',''].join('\r\n');
}
function createAiShares(query,{isOnline=()=>false,now=Date.now,operations=null,schemaInitializer=null,nativeShareRevokeReceipts=null,ownerSnapshotRead=false}={}){
  if(nativeShareRevokeReceipts!==null&&(!query||!operations||!require('./cloud-native-share-revoke-receipt').isNativeShareRevokeReceipts(nativeShareRevokeReceipts)))throw Error('Native share revoke receipt capability unavailable');
  let ready=false;
  const limits=new Map();
  const syncLists=new Map();let listGeneration=0;
  const heartbeats=new Map();
  // In-process cache coordination only. Never treat these tokens as durable
  // or cross-relay authority. Keep entries only while requests are active.
  const roomActivities=new Map(),snapshotActivities=new Map();
  function roomActivity(room){let a=roomActivities.get(room);if(!a){a={manages:0,heartbeats:0,reads:0,epoch:Symbol(),publishActivities:new Map()};roomActivities.set(room,a);}return a;}
  function releaseRoomActivity(room,a){if(!a.manages&&!a.heartbeats&&!a.reads&&!a.publishActivities.size&&roomActivities.get(room)===a)roomActivities.delete(room);}
  async function guardedShareRead(room,fn){
    const a=roomActivity(room);a.reads++;const epoch=a.epoch;
    const check=()=>{if(a.manages||a.epoch!==epoch)throw fail(409,'Share changed; retry the request.');};
    try{check();const result=await fn();check();return result;}finally{a.reads--;releaseRoomActivity(room,a);}
  }
  function grantMetadata(cfg,id){
    const keys=['source','mode','employee','aliases','weeklyPrefix','retainRevisions','allowOffline','allowIcs','allowUnsaved','configVersion'];
    return {id,...Object.fromEntries(keys.filter(key=>Object.hasOwn(cfg,key)).map(key=>[key,cfg[key]]))};
  }
  // Owner operations on a different share must not invalidate a confirmed
  // publish. Track only concurrent same-room, same-share work in memory;
  // the database CAS still guards independent relays and concurrent writes.
  function publishActivity(a,id){let p=a.publishActivities.get(id);if(!p){p={publishes:0,manages:0,epoch:Symbol()};a.publishActivities.set(id,p);}return p;}
  function releasePublishActivity(a,id,p){if(!p.publishes&&!p.manages&&a.publishActivities.get(id)===p)a.publishActivities.delete(id);}
  function invalidateRoom(room,a){
    a.epoch=Symbol();listGeneration++;syncLists.delete(room);
    for(const [key,h] of heartbeats)if(h.room===room)heartbeats.delete(key);
  }
  function snapshotActivity(key){let a=snapshotActivities.get(key);if(!a){a={snapshots:0,heartbeats:0,epoch:Symbol()};snapshotActivities.set(key,a);}return a;}
  function releaseSnapshotActivity(key,a){if(!a.snapshots&&!a.heartbeats&&snapshotActivities.get(key)===a)snapshotActivities.delete(key);}
  function beginSnapshot(key){const a=snapshotActivity(key);a.snapshots++;a.epoch=Symbol();heartbeats.delete(key);return a;}
  function endSnapshot(key,a){a.snapshots--;a.epoch=Symbol();heartbeats.delete(key);releaseSnapshotActivity(key,a);}
  const cleanRow=row=>{
    const {room,id,config:cfg,history,synced,requests,bytes,last_access,full_requests,change_requests,failures,saved_bytes,streak}=parse(row);
    const latest=history[0];
    const effectiveSync=Math.max(Number(synced)||0,heartbeats.get(room+':'+id+':'+cfg.configVersion)?.at||0);
    return {...grantMetadata(cfg,id),linkVersion:row.secret_hash?.slice(0,24),revision:latest?.revision??0,syncedAt:effectiveSync||null,requests:Number(requests),bytes:Number(bytes),lastAccess:last_access?Number(last_access):null,fullRequests:Number(full_requests),changeRequests:Number(change_requests),failures:Number(failures),storageBytes:measure(rawJson(row.history)||'[]'),stale:!isOnline(room)||!effectiveSync||now()-effectiveSync>300000,online:isOnline(room),tokens:Math.ceil(Number(bytes)/4),estimatedTokensSaved:Math.floor(Number(saved_bytes)/4),warnings:Number(streak)>=3?['Document sync repeatedly failed; showing the last successful snapshot.']:[],...(cfg.mode==='schedule'&&latest?{schedule:{...latest.content,...summarizeSchedule(latest.content,now())},scheduleHistory:history.slice(0,3).flatMap((x,i)=>history[i+1]?[{revision:x.revision,...diffWorkSchedules(history[i+1].content,x.content)}]:[])}: {})};
  };
  const available=()=>{
    if(!query)throw fail(503,'AI document storage is not configured on this relay.');
    if(!ready)throw fail(503,'AI document storage is unavailable. Try again shortly.');
  };
  async function init(){
    if(!query)return;
    // Only an explicit, trusted provider schema verifier may substitute for
    // PostgreSQL DDL. The current live relay never opts into SQLite routing.
    if(schemaInitializer){if(!operations)throw Error('Provider operations required');await schemaInitializer();ready=true;return;}
    await query(`CREATE TABLE IF NOT EXISTS ytmr_ai_shares_v1 (
      id text PRIMARY KEY, room text NOT NULL, secret_hash text UNIQUE, slot smallint CHECK(slot>=0 AND slot<10),
      config jsonb NOT NULL, history jsonb NOT NULL DEFAULT '[]', synced bigint,
      requests bigint NOT NULL DEFAULT 0, bytes bigint NOT NULL DEFAULT 0,
      full_requests bigint NOT NULL DEFAULT 0, change_requests bigint NOT NULL DEFAULT 0,
      last_access bigint, failures bigint NOT NULL DEFAULT 0, streak int NOT NULL DEFAULT 0, saved_bytes bigint NOT NULL DEFAULT 0, UNIQUE(room,slot)
    )`);
    await query('CREATE INDEX IF NOT EXISTS ytmr_ai_shares_room_v1 ON ytmr_ai_shares_v1 (room)');
    ready=true;
  }
  async function manage(room,msg,context={}){
    if(msg.action==='list')return manageInternal(room,msg,context);
    const a=roomActivity(room);a.manages++;invalidateRoom(room,a);
    const id=msg.action==='create'?msg.source:msg.id;
    const p=typeof id==='string'&&idPattern.test(id)?publishActivity(a,id):null;
    if(p){p.manages++;p.epoch=Symbol();}
    try{return await manageInternal(room,msg,context);}finally{
      if(p){p.epoch=Symbol();p.manages--;releasePublishActivity(a,id,p);}
      invalidateRoom(room,a);a.manages--;releaseRoomActivity(room,a);
    }
  }
  const independentRevoke=Symbol('private-independent-share-revoke');
  async function manageInternal(room,msg,{verifyOwner,independentCapability}={}){
    available();
    if(independentCapability===independentRevoke){
      const intent=msg.nativeReceiptIntent;
      if(msg.action!=='revoke_native'||msg.id!==intent?.shareId||!operations||typeof schemaInitializer!=='function'||
        !require('./cloud-native-share-revoke-receipt').validIntent(intent)||typeof verifyOwner!=='function'||await verifyOwner()!==true)throw fail(503,'Independent revocation unavailable.');
      const versions={configVersion:intent.configVersion,linkVersion:intent.linkVersion};
      const result=await operations.revokeShare(room,msg.id,versions);
      if(await verifyOwner()!==true||typeof result!=='boolean')throw fail(503,'Independent revocation unconfirmed.');
      return result===true?{revoked:msg.id}:{outcome:'no_effect'};
    }
    const nativeActions=['revoke_native','revoke_ordinary_after_capacity','revoke_ordinary_unavailable','verify_ordinary_revocation'];
    if(!nativeActions.includes(msg.action)&&Object.hasOwn(msg,'nativeReceiptIntent'))throw fail(400,'Invalid native revocation command.');
    if(msg.action==='list')return guardedShareRead(room,async()=>{
      const {confirmShareOwnerRows}=require('./cloud-app-ops');
      try{
        const rows=operations?await operations.listShares(room):await query('SELECT id,room,secret_hash,slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced,requests,bytes,full_requests,change_requests,last_access,failures,streak,saved_bytes FROM ytmr_ai_shares_v1 WHERE room=$1 AND slot IS NOT NULL ORDER BY id LIMIT 10',[room]);
        return {shares:confirmShareOwnerRows(rows,room).map(cleanRow)};
      }catch{throw fail(503,'Share list could not be confirmed.');}
    });
    if(msg.action!=='create'&&!idPattern.test(msg.id||''))throw fail(400,'Invalid share.');
    // This distinct command does not widen the legacy revoke route. An
    // explicit native-intent frame can never be reinterpreted as legacy.
    if(nativeActions.includes(msg.action)||Object.hasOwn(msg,'nativeReceiptIntent')){
      const intent=msg.nativeReceiptIntent;
      if(!nativeActions.includes(msg.action)||!nativeShareRevokeReceipts||Object.keys(msg).length!==5||
         !['request','action','id','consent','nativeReceiptIntent'].every(k=>Object.hasOwn(msg,k))||
         typeof msg.request!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(msg.request)||msg.consent!==true||
         !require('./cloud-native-share-revoke-receipt').validIntent(intent)||intent.shareId!==msg.id||
         typeof verifyOwner!=='function'||await verifyOwner()!==true)throw fail(503,'Native revocation receipt is unavailable or unconfirmed.');
      const mode=msg.action==='revoke_native'?'apply':msg.action==='revoke_ordinary_after_capacity'?'ordinaryAfterCapacity':msg.action==='revoke_ordinary_unavailable'?'ordinaryUnavailable':'verifyOrdinary';
      const result=await nativeShareRevokeReceipts[mode](room,intent,{verifyOwner});
      if(await verifyOwner()!==true)throw fail(503,'Native revocation receipt is unavailable or unconfirmed.');
      if(['not_admitted_stale','current_revoked','ordinary_no_effect'].includes(result?.outcome)){
        const proof=result.nativeRevocationState;
        if(!proof||proof.scope!==room||proof.operationId!==intent.operationId||proof.shareId!==intent.shareId||
           proof.configVersion!==intent.configVersion||proof.linkVersion!==intent.linkVersion||proof.receiptAbsent!==true||
           proof.mutationDispatched!==false||proof.independentAcceptance!==false||proof.durableJournalAck!==false||
           (result.outcome==='current_revoked'?result.revoked!==msg.id||proof.currentState!=='revoked':
             result.revoked!==undefined||proof.currentState!=='active')||
           (result.outcome==='ordinary_no_effect'&&mode!=='verifyOrdinary'))throw fail(503,'Native revocation receipt is unavailable or unconfirmed.');
        return result;
      }
      if(result?.revoked!==msg.id)throw fail(503,'Native revocation receipt is unavailable or unconfirmed.');
      if(mode==='apply'){
        const proof=result.nativeReceipt;
        if(proof?.operationId!==intent.operationId||proof.verified!==true||proof.independentAcceptance!==false||proof.durableJournalAck!==false)
          throw fail(503,'Native revocation receipt is unavailable or unconfirmed.');
      }else{
        const proof=result.ordinaryRevocation;
        if(proof?.operationId!==intent.operationId||proof.currentTombstoneVerified!==true||proof.nativeReceipt!==false||
           proof.independentAcceptance!==false||proof.durableJournalAck!==false)throw fail(503,'Native revocation receipt is unavailable or unconfirmed.');
      }
      return result;
    }
    if(msg.action==='revoke'){
      const {shareRevocationReturning,confirmShareRevocationResult}=require('./cloud-app-ops');
      let result;
      try{result=operations?await operations.revokeShare(room,msg.id):confirmShareRevocationResult(await query(`UPDATE ytmr_ai_shares_v1 SET slot=NULL,secret_hash=NULL,
        config='{}',history='[]',synced=NULL,requests=0,bytes=0,full_requests=0,
        change_requests=0,last_access=NULL,failures=0,streak=0,saved_bytes=0
        WHERE room=$1 AND id=$2 RETURNING ${shareRevocationReturning('postgres')}`,[room,msg.id]),room,msg.id);}
      catch{throw fail(503,'Share revocation could not be confirmed.');}
      if(result===false)throw fail(404,'Share not found.');
      if(result!==true)throw fail(503,'Share revocation could not be confirmed.');
      return {revoked:msg.id};
    }
    if(msg.action==='update'){
      const {confirmShareRotationResult,preserveShareConfiguration,confirmShareReconfigureResult}=require('./cloud-app-ops');
      let row,updated;
      try{
        const selected=operations?await operations.readShare(room,msg.id):await query('SELECT id,room,secret_hash,slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced FROM ytmr_ai_shares_v1 WHERE room=$1 AND id=$2 AND slot IS NOT NULL',[room,msg.id]);
        const rows=operations?(selected===null?[]:[selected]):selected;
        if(!Array.isArray(rows)||rows.length>1||rows.length===1&&(!Object.hasOwn(rows,0)||typeof rows[0]?.secret_hash!=='string'||!/^[0-9a-f]{64}$/.test(rows[0].secret_hash)))throw Error('Share update unconfirmed');
        row=rows.length===0?null:confirmShareRotationResult(rows,room,msg.id,rows[0].secret_hash);
        if(row){
          const old=parse(row),next=config({...old.config,...msg,consent:true,mode:old.config.mode,source:old.config.source,employee:old.config.employee,aliases:old.config.aliases,allowUnsaved:old.config.allowUnsaved,weeklyPrefix:old.config.weeklyPrefix});
          const input={config:preserveShareConfiguration(row.config,next),history:'['+canonicalShareHistoryParts(row.history).slice(0,next.retainRevisions).join(',')+']',synced:row.synced,expectedConfig:row.config,expectedHistory:row.history,expectedRow:row};
          if(operations){const result=await operations.reconfigureShare(room,msg.id,input);updated=confirmShareReconfigureResult(result===null?[]:[result],room,msg.id,input,row);}
          else updated=confirmShareReconfigureResult(await query(`UPDATE ytmr_ai_shares_v1 SET config=$3::jsonb,history=$4::jsonb,synced=$5
            WHERE room=$1 AND id=$2 AND slot IS NOT NULL AND CAST(config AS TEXT) COLLATE "C"=$6::text AND CAST(history AS TEXT) COLLATE "C"=$7::text AND secret_hash=$8 AND synced IS NOT DISTINCT FROM $5::bigint
            RETURNING id,room,secret_hash,slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced,requests,bytes,full_requests,change_requests,last_access,failures,streak,saved_bytes`,
            [room,msg.id,input.config,input.history,input.synced,input.expectedConfig,input.expectedHistory,row.secret_hash]),room,msg.id,input,row);
        }
      }catch(e){if(e.status===400)throw fail(400,'Invalid share configuration.');throw fail(503,'Share update could not be confirmed.');}
      if(row===null)throw fail(404,'Share not found.');
      if(updated===null)throw fail(409,'Share changed; retry the update.');
      return {share:cleanRow(updated)};
    }
    if(msg.action==='rotate'){
      const {confirmShareRotationResult}=require('./cloud-app-ops');
      const secret=randomBytes(32).toString('base64url'),nextHash=hash(secret);
      let row,prior=null;
      try{
        if(operations){
          const selected=await operations.readShare(room,msg.id);
          if(selected!==null){
            if(typeof selected?.secret_hash!=='string'||!/^[0-9a-f]{64}$/.test(selected.secret_hash))throw Error('Share rotation unconfirmed');
            prior=confirmShareRotationResult([selected],room,msg.id,selected.secret_hash);
            const updated=await operations.rotateShare(room,msg.id,nextHash,prior.secret_hash,prior);
            row=confirmShareRotationResult(updated===null?[]:[updated],room,msg.id,nextHash,prior);
          }else row=null;
        }else row=confirmShareRotationResult(await query(`UPDATE ytmr_ai_shares_v1 SET secret_hash=$3 WHERE room=$1 AND id=$2 AND slot IS NOT NULL
          RETURNING id,room,secret_hash,slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced,requests,bytes,full_requests,change_requests,last_access,failures,streak,saved_bytes`,[room,msg.id,nextHash]),room,msg.id,nextHash);
      }catch{throw fail(503,'Share rotation could not be confirmed.');}
      if(row===null)throw fail(prior?409:404,prior?'Share changed; retry the update.':'Share not found.');
      return {share:cleanRow(row),url:'/ai/v1/'+secret};
    }
    if(msg.action!=='create')throw fail(400,'Unsupported sharing action.');
    const cfg=config(msg),id=cfg.source,secret=randomBytes(32).toString('base64url'),nextHash=hash(secret),encoded=JSON.stringify(cfg);
    const {confirmShareCreationResult,confirmShareGrantUsed}=require('./cloud-app-ops');
    try{
      if(operations){
        const made=await operations.createShare(room,id,nextHash,encoded);
        if(!made||typeof made!=='object'||Array.isArray(made)||!Object.hasOwn(made,'status'))throw Error('Share creation unconfirmed');
        if(made.status==='created'&&Object.hasOwn(made,'share'))return {share:cleanRow(confirmShareCreationResult([made.share],room,id,nextHash,encoded)),url:'/ai/v1/'+secret};
        if(made.status==='grant-used')throw fail(409,'This document grant has already been used. Authorize a new share.');
        if(made.status==='unavailable')throw fail(409,'Limit of 10 shares reached.');
        throw Error('Share creation unconfirmed');
      }
      // Unique bounded slot keys make concurrent creates obey the configured room cap.
      for(let slot=0;slot<10;slot++){
        const rows=await query(`INSERT INTO ytmr_ai_shares_v1(id,room,secret_hash,config,slot)
          VALUES ($1,$2,$3,$4::jsonb,$5) ON CONFLICT DO NOTHING RETURNING id,room,secret_hash,slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced,requests,bytes,full_requests,change_requests,last_access,failures,streak,saved_bytes`,
          [id,room,nextHash,encoded,String(slot)]);
        const row=confirmShareCreationResult(rows,room,id,nextHash,encoded,slot);
        if(row!==null)return {share:cleanRow(row),url:'/ai/v1/'+secret};
        if(confirmShareGrantUsed(await query('SELECT id FROM ytmr_ai_shares_v1 WHERE room=$1 AND id=$2',[room,id]),id))throw fail(409,'This document grant has already been used. Authorize a new share.');
      }
      throw fail(409,'Limit of 10 shares reached.');
    }catch(e){if(e.status===409&&['This document grant has already been used. Authorize a new share.','Limit of 10 shares reached.'].includes(e.message))throw e;throw fail(503,'Share creation could not be confirmed.');}
  }
  async function readForSync(room,msg){
    if(msg.action==='unchanged'){
      const {shareHeartbeatSourceProjection,confirmShareHeartbeatSource}=require('./cloud-app-ops');
      if(operations){const r=await operations.readShareForSync(room,msg.id,msg.configVersion,true);return confirmShareHeartbeatSource(r===null?[]:[r],room,msg.id,msg.configVersion);}
      return confirmShareHeartbeatSource(await query("SELECT "+shareHeartbeatSourceProjection('postgres')+" FROM ytmr_ai_shares_v1 WHERE room=$1 AND id=$2 AND slot IS NOT NULL AND config->>'configVersion'=$3",[room,msg.id,msg.configVersion]),room,msg.id,msg.configVersion);
    }
    if(operations)return operations.readShareForSync(room,msg.id,msg.configVersion);
    const publish=msg.action==='publish',projection=publish?'id,room,CAST(slot AS TEXT) AS slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history':'*';
    const rows=await query("SELECT "+projection+" FROM ytmr_ai_shares_v1 WHERE room=$1 AND id=$2 AND slot IS NOT NULL AND config->>'configVersion'=$3",[room,msg.id,msg.configVersion]);
    if(publish&&(!Array.isArray(rows)||rows.length>1||rows.length===1&&(!Object.hasOwn(rows,0)||!rows[0])))throw fail(503,'Snapshot synchronization could not be confirmed.');
    return rows[0];
  }
  async function persistHeartbeat(room,msg){
    const {shareHeartbeatReturning,confirmShareHeartbeatResult}=require('./cloud-app-ops'),synced=String(now());
    let updated;
    if(operations){const result=await operations.heartbeatShare(room,msg.id,msg.configVersion,synced);updated=confirmShareHeartbeatResult(result===null?[]:[result],room,msg.id,msg.configVersion,synced);}
    else updated=confirmShareHeartbeatResult(await query("UPDATE ytmr_ai_shares_v1 SET synced=$4,streak=0 WHERE room=$1 AND id=$2 AND slot IS NOT NULL AND config->>'configVersion'=$3 AND jsonb_array_length(history)>0 RETURNING "+shareHeartbeatReturning('postgres'),[room,msg.id,msg.configVersion,synced]),room,msg.id,msg.configVersion,synced);
    // Only a definitive scoped compact result establishes the acknowledged
    // revision. Malformed transport is never a known-zero result.
    return updated===null?null:{revision:Number(updated.latest_revision)};
  }
  async function syncUnchanged(room,msg,heartbeatKey){
    const a=roomActivity(room);a.heartbeats++;const epoch=a.epoch;
    const snapshotState=snapshotActivity(heartbeatKey);snapshotState.heartbeats++;const generation=snapshotState.epoch;
    const check=()=>{if(a.manages||a.epoch!==epoch)throw fail(409,'Share changed; retry synchronization.');};
    const result=revision=>({id:msg.id,changed:false,revision});
    try{
      check();
      const h=heartbeats.get(heartbeatKey);
      if(!snapshotState.snapshots&&h&&now()-h.persisted<1800000){h.at=now();return result(h.revision);}
      const updated=await persistHeartbeat(room,msg);check();
      if(updated){
        const at=now();
        if(generation===snapshotState.epoch&&!snapshotState.snapshots){
          if(heartbeats.size>=1000&&!heartbeats.has(heartbeatKey))heartbeats.delete(heartbeats.keys().next().value);
          heartbeats.set(heartbeatKey,{room,at,persisted:at,revision:updated.revision});
        }
        return result(updated.revision);
      }
      // Only a known zero-row update reaches this branch. Distinguish a
      // missing share and unpublished snapshot, including a concurrent first
      // publish. The second guarded update must itself return a valid history.
      const row=await readForSync(room,msg);check();
      if(!row)throw fail(404,'Share not found.');
      if(row.history_count==='0')throw fail(409,'Publish a full snapshot first.');
      const retry=await persistHeartbeat(room,msg);check();
      if(!retry)throw fail(409,'Share changed; retry synchronization.');
      return result(retry.revision);
    }finally{snapshotState.heartbeats--;releaseSnapshotActivity(heartbeatKey,snapshotState);a.heartbeats--;releaseRoomActivity(room,a);}
  }
  async function sync(room,msg){
    available();
    if(msg.action==='select'||msg.action==='list'){
      if(msg.action==='select'&&(typeof msg.id!=='string'||!idPattern.test(msg.id)))throw fail(400,'Invalid share.');
      return guardedShareRead(room,async()=>{
        const {shareGrantProjection,confirmShareGrantRows}=require('./cloud-app-ops'),select=msg.action==='select';
        const cached=syncLists.get(room);
        if(!select&&cached&&now()-cached.at<1800000)return {shares:cached.shares};
        const generation=listGeneration;
        let grants;
        try{
          const selected=operations?(select?await operations.readShare(room,msg.id,true):await operations.listShares(room,true)):
            await query('SELECT '+shareGrantProjection+' FROM ytmr_ai_shares_v1 WHERE room=$1 AND slot IS NOT NULL'+(select?' AND id=$2':' ORDER BY id LIMIT 10'),select?[room,msg.id]:[room]);
          grants=confirmShareGrantRows(operations&&select?(selected===null?[]:[selected]):selected,room,select?msg.id:null);
        }catch{throw fail(503,'Share grant lookup could not be confirmed.');}
        if(select&&!grants.length)throw fail(404,'Share not found.');
        const shares=grants.map(row=>grantMetadata(JSON.parse(row.config),row.id));
        if(!select&&generation===listGeneration){if(syncLists.size>=1000&&!syncLists.has(room))syncLists.delete(syncLists.keys().next().value);syncLists.set(room,{at:now(),shares});}
        return {shares};
      });
    }
    if(!idPattern.test(msg.id||'')||!idPattern.test(msg.configVersion||''))throw fail(400,'Invalid share snapshot.');
    const heartbeatKey=room+':'+msg.id+':'+msg.configVersion;
    if(msg.action==='unchanged')return syncUnchanged(room,msg,heartbeatKey);
    const snapshotState=beginSnapshot(heartbeatKey);
    const a=msg.action==='publish'?roomActivity(room):null,p=a?publishActivity(a,msg.id):null,epoch=p?.epoch;
    if(p)p.publishes++;
    const checkPublish=()=>{if(p&&(p.manages||p.epoch!==epoch))throw fail(409,'Share changed; retry synchronization.');};
    try{
    checkPublish();
    if(msg.action==='failure'){
      const {shareFailureReturning,confirmShareFailureResult}=require('./cloud-app-ops');
      let streak;
      try{
        streak=operations?await operations.failShareSync(room,msg.id,msg.configVersion):confirmShareFailureResult(await query("UPDATE ytmr_ai_shares_v1 SET failures=failures+1,streak=LEAST(streak+1,4) WHERE room=$1 AND id=$2 AND slot IS NOT NULL AND config->>'configVersion'=$3 RETURNING "+shareFailureReturning('postgres'),[room,msg.id,msg.configVersion]),room,msg.id,msg.configVersion);
      }catch{throw fail(503,'Share synchronization failure could not be confirmed.');}
      if(streak===null)throw fail(404,'Share not found.');
      if(!Number.isInteger(streak)||streak<1||streak>4)throw fail(503,'Share synchronization failure could not be confirmed.');
      return {id:msg.id,failed:true,alert:streak===3};
    }
    let row;
    try{row=await readForSync(room,msg);}catch(e){if(msg.action==='publish')throw fail(503,'Snapshot synchronization could not be confirmed.');throw e;}
    checkPublish();
    if(row===null||row===undefined)throw fail(404,'Share not found.');
    if(msg.action!=='publish')throw fail(400,'Unsupported synchronization action.');
    // Validate the selected source before deriving document content. Both
    // native readers preserve config/history as text; do not round historical
    // unknown JSON fields by converting retained entries to JS numbers.
    const snapshotUnconfirmed=()=>fail(503,'Snapshot synchronization could not be confirmed.');
    if(!row||typeof row!=='object'||Array.isArray(row)||!['id','room','slot','config','history'].every(k=>Object.hasOwn(row,k))||
       row.id!==msg.id||row.room!==room||!((typeof row.slot==='string'&&/^\d$/.test(row.slot))||(Number.isInteger(row.slot)&&row.slot>=0&&row.slot<=9))||
       typeof row.config!=='string'||typeof row.history!=='string')throw snapshotUnconfirmed();
    let cfg,historyParts,prior;
    try{
      cfg=JSON.parse(canonicalJson(row.config));historyParts=canonicalShareHistoryParts(row.history);
      prior=historyParts.length?JSON.parse(historyParts[0]):null;
      if(cfg?.source!==msg.id||cfg.configVersion!==msg.configVersion||!['document','schedule'].includes(cfg.mode)||historyParts.length>8||
         historyParts.length&&(!Number.isSafeInteger(prior?.revision)||prior.revision<=0||typeof prior.checksum!=='string'||!/^[a-f0-9]{64}$/.test(prior.checksum)))throw Error();
    }catch{throw snapshotUnconfirmed();}
    const content=snapshot(cfg,msg),serialized=JSON.stringify(content);
    if(measure(serialized)>58000)throw fail(413,'Snapshot exceeds size limit.');
    const checksum=hash(serialized),changed=prior?.checksum!==checksum,revision=(prior?.revision||0)+(changed?1:0);
    if(!Number.isSafeInteger(revision)||revision<=0)throw snapshotUnconfirmed();
    const retained=cfg.retainRevisions||4;
    if(!Number.isInteger(retained)||retained<1||retained>8)throw snapshotUnconfirmed();
    const next=changed?'['+[JSON.stringify({checksum,revision,content,at:now()}),...historyParts].slice(0,retained).join(',')+']':row.history;
    const input={configVersion:msg.configVersion,history:next,synced:String(now()),expectedHistory:row.history,expectedConfig:row.config};
    let updated;
    try{
      if(operations)updated=await operations.saveShareSnapshotIfCurrent(room,msg.id,input);
      else updated=confirmShareSnapshotResult(await query(`UPDATE ytmr_ai_shares_v1 SET history=$4::jsonb,synced=$5,streak=0
        WHERE room=$1 AND id=$2 AND slot IS NOT NULL AND config->>'configVersion'=$3
          AND CAST(history AS TEXT) COLLATE "C"=$6::text AND CAST(config AS TEXT) COLLATE "C"=$7::text
        RETURNING ${shareSnapshotReturning('postgres')}`,
        [room,msg.id,msg.configVersion,next,input.synced,row.history,row.config]),room,msg.id,input);
    }catch{throw snapshotUnconfirmed();}
    checkPublish();
    if(updated===false)throw fail(409,'Snapshot changed; retry synchronization.');
    if(updated!==true)throw snapshotUnconfirmed();
    return {id:msg.id,revision,changed,alert:changed&&cfg.mode==='schedule'&&historyParts.length>0};
    }finally{
      endSnapshot(heartbeatKey,snapshotState);
      if(p){p.publishes--;releasePublishActivity(a,msg.id,p);releaseRoomActivity(room,a);}
    }
  }
  async function handle(req,res){
    const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"};
    try{
      available();
      if(!['GET','HEAD'].includes(req.method))throw fail(405,'Read-only endpoint.');
      if(req.url.length>2000)throw fail(414,'Request too long.');
      const u=new URL(req.url,'http://localhost'),secret=u.pathname.split('/')[3];
      if(u.pathname!=='/ai/v1/'+secret||!tokenPattern.test(secret))throw fail(404,'Share not found.');
      const stamp=now(),key=hash(secret),ip='ip:'+String(req.socket.remoteAddress||'unknown');
      for(const k of [ip,key]){
        let l=limits.get(k);
        if(!l||l.until<=stamp){if(limits.size>=4096)for(const [id,e] of limits)if(e.until<=stamp)limits.delete(id);if(limits.size>=4096&&!limits.has(k))throw fail(429,'Try again later.');l={count:0,until:stamp+60000};limits.set(k,l);}
        if(++l.count>(k===ip?300:60))throw fail(429,'Try again later.');
      }
      const {confirmPublicShareRow,confirmPublicShareAccess}=require('./cloud-app-ops');
      const selected=operations?await operations.readShareByHash(key):await query('SELECT id,room,secret_hash,slot,CAST(config AS TEXT) AS config,CAST(history AS TEXT) AS history,synced FROM ytmr_ai_shares_v1 WHERE secret_hash=$1 AND slot IS NOT NULL',[key]);
      const db=confirmPublicShareRow(operations?(selected===null?[]:[selected]):selected,key);
      if(!db)throw fail(404,'Share not found.');
      const row=parse(db),latest=row.history[0];
      if(!latest)throw fail(503,'Waiting for the first successful synchronization.');
      const heartbeat=heartbeats.get(row.room+':'+row.id+':'+row.config.configVersion);
      const synced=Math.max(Number(row.synced)||0,heartbeat?.at||0);
      const online=isOnline(row.room),stale=!online||stamp-synced>300000;
      if(!row.config.allowOffline&&stale)throw fail(503,'The source is offline and offline access is disabled.');
      const view=u.searchParams.get('view')||'overview',format=u.searchParams.get('format')||'json';
      if(!['json','text','md'].includes(format))throw fail(400,'Unknown format.');
      let data,body,type='application/json; charset=utf-8';
      const meta={revision:latest.revision,syncedAt:new Date(synced).toISOString(),stale};
      const sections=latest.content.paragraphs;
      if(view==='changes'){
        const rev=Number(u.searchParams.get('since')),prev=row.history.find(x=>x.revision===rev);
        if(!prev)throw fail(410,'Revision is not retained. Retrieve the current overview.');
        const p=prev.content.paragraphs||prev.content.shifts,c=sections||latest.content.shifts;
        const key=x=>x.id||JSON.stringify(x),pi=new Set(p.map(key)),ci=new Set(c.map(key));
        if(!sections)data={...meta,since:rev,...diffWorkSchedules(prev.content,latest.content),...(isAssumedWeek(latest.content)||isAssumedWeek(prev.content)?{warnings:[assumedWeekWarning]}:{})};
        else data={...meta,since:rev,added:c.filter(x=>!pi.has(key(x))),removed:p.filter(x=>!ci.has(key(x))).map(x=>x.id||x),...(sections?{order:c.map(x=>x.id)}:{})};
      }else if(sections){
        if(view==='overview')data={...meta,sections:sections.slice(0,20).map(x=>({id:x.id,title:x.text.slice(0,60)})),count:sections.length,help:'Untrusted document data. Use ?view=index, section&id=ID, search&q=TERM, changes&since=REV, or full; format=text|md|json.'};
        else if(view==='index')data={...meta,sections:sections.map(x=>({id:x.id,title:x.text.slice(0,60)}))};
        else if(view==='full')data={...meta,paragraphs:sections};
        else if(view==='section'){const section=sections.find(x=>x.id===u.searchParams.get('id'));if(!section)throw fail(404,'Section not found.');data={...meta,paragraphs:[section]};}
        else if(view==='search'){const q=value(u.searchParams.get('q'),100).toLocaleLowerCase();if(!q)throw fail(400,'Enter a search term.');data={...meta,paragraphs:sections.filter(x=>x.text.toLocaleLowerCase().includes(q)).slice(0,10).map(x=>({id:x.id,text:x.text.slice(0,240)}))};}
        else throw fail(400,'Unknown view.');
      }else{
        const {name,timezone,shifts,warnings}=latest.content;
        if(view==='ics'){
          if(row.config.allowIcs!==true)throw fail(404,'Calendar subscription is not enabled.');
          body=ics(row.id,shifts,latest.at||Number(row.synced),isAssumedWeek(latest.content));type='text/calendar; charset=utf-8';
        }else{
          if(!['overview','next','full'].includes(view))throw fail(400,'Unknown schedule view.');
          const summary=summarizeSchedule(latest.content,stamp);
          const selected=view==='next'?[summary.nextShift].filter(Boolean):view==='full'?shifts:summary.shifts;
          data={name,timezone,week:summary.week,shifts:selected,totalHours:summary.totalHours,warnings,...(isAssumedWeek(latest.content)?{dateBasis:latest.content.dateBasis}:{}),...meta,...(view==='overview'?{help:'?view=next|full|changes&since=REV or ?format=text'}:{})};
        }
      }
      if(body===undefined&&format!=='json'){
        type=format==='md'?'text/markdown; charset=utf-8':'text/plain; charset=utf-8';
        const rows=data.paragraphs?.map(x=>x.text)||data.shifts?.map(x=>[data.name,x.date,x.start+'–'+x.end,x.role].join(' | '))||data.sections?.map(x=>x.id+' '+x.title);
        body=rows?rows.join('\n')+'\n'+[...(data.warnings||[]),[stale?'Stale':'Current','revision '+meta.revision,meta.syncedAt,data.help].filter(Boolean).join(' | ')].join('\n'):JSON.stringify(data);
      }
      if(body===undefined)body=JSON.stringify(data);
      const etag='"'+hash(body)+'"',unchanged=req.headers['if-none-match']===etag,size=unchanged||req.method==='HEAD'?0:measure(body);
      const baseline=measure(JSON.stringify(sections?{...meta,paragraphs:sections}:{...meta,shifts:latest.content.shifts}));
      const saved=req.method==='GET'&&view!=='full'?Math.max(0,baseline-size):0;
      const counted=operations?await operations.confirmShareAccess(row.id,key,{bytes:String(size),at:String(stamp),view:view==='full'?'full':view==='changes'?'changes':'other',savedBytes:String(saved)},db):(await query(`UPDATE ytmr_ai_shares_v1 SET requests=requests+1,bytes=bytes+$3::bigint,last_access=$4,full_requests=full_requests+$5::bigint,change_requests=change_requests+$6::bigint,saved_bytes=saved_bytes+$7::bigint
         WHERE id=$1 AND secret_hash=$2 AND slot IS NOT NULL AND room=$10 AND CAST(config AS TEXT) COLLATE "C"=$8::text AND CAST(history AS TEXT) COLLATE "C"=$9::text RETURNING id,room`,[row.id,key,String(size),String(stamp),view==='full'?'1':'0',view==='changes'?'1':'0',String(saved),db.config,db.history,row.room]));
      const confirmed=operations?counted:confirmPublicShareAccess(counted,row.id,row.room);
      if(confirmed===false)throw fail(404,'Share changed; retrieve the current link.');
      if(confirmed!==true)throw fail(503,'Share access could not be confirmed.');
      if((!isOnline(row.room)||now()-synced>300000)!==stale)throw fail(503,'Source availability changed; retrieve the current link.');
      res.writeHead(unchanged?304:200,{...headers,'Content-Type':type,ETag:etag});
      res.end(unchanged||req.method==='HEAD'?undefined:body);
    }catch(e){res.writeHead(e.status||503,{...headers,'Content-Type':'text/plain; charset=utf-8'});res.end(e.status?e.message:'Document sharing is temporarily unavailable.');}
  }
  // A qualified host may invoke this only inside its durable prepared scope.
  // Never dispatch a wire-provided action to it directly or fall back on error.
  const revokeSelectedIndependent=(room,intent,verifyOwner)=>manage(room,{action:'revoke_native',id:intent?.shareId,nativeReceiptIntent:intent},
    {verifyOwner,independentCapability:independentRevoke});
  // Only the explicit trusted independent service composition supplies this
  // capability. It cannot be selected by a wire action and never renders AI
  // content. Existing publish/readForSync/public handle paths are unchanged.
  async function readOwnerSnapshotPredecessor(room,intent,verifyOwner){
    const {shareIntent,stageSharePredecessor}=require('./cloud-native-owner-read-predecessor');
    if(!ownerSnapshotRead||!operations||typeof schemaInitializer!=='function'||typeof verifyOwner!=='function'||await verifyOwner()!==true)throw fail(503,'Independent snapshot predecessor unavailable.');
    const selected=shareIntent(intent);
    return guardedShareRead(room,async()=>{
      if(await verifyOwner()!==true)throw fail(503,'Independent snapshot predecessor unavailable.');
      await schemaInitializer();
      if(await verifyOwner()!==true)throw fail(503,'Independent snapshot predecessor unavailable.');
      const row=await operations.readShareSnapshot(room,selected.shareId,selected.configVersion);
      if(await verifyOwner()!==true)throw fail(503,'Independent snapshot predecessor unavailable.');
      return stageSharePredecessor(room,selected,row);
    });
  }
  return {init,manage,sync,handle,revokeSelectedIndependent,...(ownerSnapshotRead?{readOwnerSnapshotPredecessor}:{})};
}
module.exports={createAiShares,snapshot,config,weeklyPrefixOf};
