'use strict';
const crypto=require('node:crypto');
const {roomKey}=require('./calendar-neon');
const DAY=86400000,TTL=30*DAY;
const EVENTS={
 ai_document_sync_failed:['warning','documents','A shared document could not synchronize'],
 ai_schedule_changed:['info','documents','Your work schedule changed'],
 document_changed:['info','documents','A watched document was saved'],
 calendar_reminder:['info','calendar','A calendar reminder was sent'],
 relay_started:['info','system','Relay started'],relay_stopped:['info','system','Relay stopped'],
 pc_connected:['info','connection','PC playback connected'],pc_disconnected:['info','connection','PC playback disconnected'],
 helper_connected:['info','connection','PC helper connected'],helper_disconnected:['info','connection','PC helper disconnected'],
 pc_long_offline:['warning','connection','PC playback disconnected for at least 15 minutes'],pc_recovered:['success','connection','PC playback recovered'],
 database_error:['error','database','Application database request failed'],database_recovered:['success','database','Application database responding again'],
 backup_failed:['error','calendar','Calendar backup write failed'],backup_recovered:['success','calendar','Calendar backup recovered'],
 auth_failed:['warning','security','Access code rejected'],pair_failed:['warning','security','Invalid or expired pairing code'],
 device_key_failed:['warning','security','Invalid or revoked device key'],blocked:['warning','security','Rate-limit block activated'],
 blocked_request:['info','security','Blocked connection refused'],paired:['info','device','New device paired'],
 paused:['info','device','Device paused'],resumed:['info','device','Device resumed'],removed:['info','device','Device removed'],
 calendar_allowed:['info','device','Calendar permission granted'],calendar_denied:['info','device','Calendar permission revoked']
};
const ALERTS=new Set(['pc_long_offline','pc_recovered','database_error','database_recovered','backup_failed','backup_recovered','blocked','paired','document_changed','calendar_reminder']);
const {events:cloudEvents,preferences:cloudPreferences}=require('./cloud-monitor');
const {canonicalJson}=require('./cloud-portable');
const {exactOpsPreference,opsProofExpected,opsProofReturning,confirmOpsProof,decodeRawOpsProof}=require('./cloud-batch-ops');
const providerNames=['Neon','Supabase','Upstash Redis','Cloudflare D1','Cloudflare KV','Turso'];
const cloudKinds=new Map();
for(const [key,[,message]] of Object.entries(cloudEvents)){
  const kind='cloud_'+key;
  EVENTS[kind]=[/up$|recovered|verified|failback/.test(key)?'success':/failed|down|critical/.test(key)?'error':'warning','system',message];
  ALERTS.add(kind);
  for(const [index,provider] of providerNames.entries()){
    const scoped=kind+'_'+index;
    EVENTS[scoped]=EVENTS[kind];
    cloudKinds.set(scoped,{kind,provider});
    ALERTS.add(scoped);
  }
}
function feature(sql){const q=String(sql);if(/ytmr_ai_shares_v1/.test(q))return 'AI document sync';if(/ytmr_listening_/.test(q))return 'Listening statistics';if(/ytmr_device_activity_v1/.test(q))return 'Device activity';if(/ytmr_calendar_v1/.test(q))return 'Calendar';if(/ytmr_push_v1|ytmr_private_config_v1/.test(q))return 'Notifications';if(/ytmr_devices_v1|ytmr_migrations_v1/.test(q))return 'Paired devices';return 'Diagnostics / setup';}
// canonicalJson rejects duplicate keys at every depth and preserves exact
// JSON numerals. Split canonical object fields as raw values so a preference
// patch does not round or discard unknown data introduced by a future version.
function preferenceFields(input){
 const text=canonicalJson(input);
 if(text[0]!=='{')throw Error('Notification preference base cannot be merged safely');
 const fields=new Map();
 function stringEnd(i){for(i++;i<text.length;i++){if(text[i]==='\\')i++;else if(text[i]==='"')return i+1;}throw Error('Invalid preference field');}
 let at=1;
 while(at<text.length-1){
  const end=stringEnd(at),key=JSON.parse(text.slice(at,end));
  if(text[end]!==':')throw Error('Invalid preference field');
  const begin=end+1;let i=begin,depth=0;
  for(;i<text.length;i++){
   const c=text[i];
   if(c==='"'){i=stringEnd(i)-1;continue;}
   if(c==='{'||c==='['){depth++;continue;}
   if(c==='}'||c===']'){if(depth===0)break;depth--;continue;}
   if(c===','&&depth===0)break;
  }
  fields.set(key,text.slice(begin,i));at=i+1;
 }
 return fields;
}
const preferenceValue=value=>canonicalJson(JSON.stringify(value));
const preferenceObject=fields=>canonicalJson('{'+[...fields].map(([k,v])=>JSON.stringify(k)+':'+v).join(',')+'}');
function preferenceDocument(data){
 if(data===null)return {fields:new Map(),cloud:new Map(),view:{}};
 const canonical=canonicalJson(data),fields=preferenceFields(canonical),rawCloud=fields.get('cloud');
 const cloud=rawCloud===undefined||rawCloud==='null'?new Map():preferenceFields(rawCloud);
 // View is only used to derive known display/notification values. It is
 // never serialized back as the persisted predecessor.
 return {fields,cloud,view:JSON.parse(canonical)};
}
function mergePreferenceDocument(data,projected,patch){
 const before=preferenceDocument(data);
 const merged=new Map(Object.entries(projected).map(([k,v])=>[k,preferenceValue(v)]));
 for(const [k,v] of before.fields)merged.set(k,v);
 // Match existing explicit patch/default behavior without reconstructing
 // any untouched old field through a lossy JS representation.
 for(const k of Object.keys(patch))if(k!=='cloud')merged.set(k,preferenceValue(projected[k]));
 if(projected.cloud){
  const cloud=new Map(Object.entries(projected.cloud).map(([k,v])=>[k,preferenceValue(v)]));
  for(const [k,v] of before.cloud)cloud.set(k,v);
  if(patch.cloud)for(const k of Object.keys(patch.cloud))if(Object.hasOwn(projected.cloud,k))cloud.set(k,preferenceValue(projected.cloud[k]));
  merged.set('cloud',preferenceObject(cloud));
 }else if(Object.hasOwn(patch,'cloud'))merged.set('cloud',preferenceValue(projected.cloud));
 return preferenceObject(merged);
}
function createOps(raw,{operations=null,schemaInitializer=null,now=Date.now,id=()=>crypto.randomBytes(16).toString('hex'),warn=()=>console.warn('System Center telemetry write failed.'),onAlert=()=>{},alertJournal=null,warningJournal=null,nativeAlertReceipts=null}={}){
 // Deliberately separate staged capability: normal telemetry initialization
 // emits relay_started and flushes/prunes, and preference cache is not an
 // authoritative journal base. Expose none of those methods in staged mode.
 if(warningJournal!==null){
  if(alertJournal!==null)throw Error('Staged service capabilities must remain separate');
  if(!raw||!operations||typeof schemaInitializer!=='function'||!require('./cloud-named-dispatch').isStagedWarningCapability(warningJournal,operations))throw Error('Staged warning capability unavailable');
  const outcome=status=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false});
  const categories=['quota','provider','sync','routing','backup'];
  const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/.test(v);
  const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n));
  async function enableCloudWarningJournaled(scope,category,at,request,context){
   let intent;
   try{
    if(!hex(scope)||!categories.includes(category)||!Number.isSafeInteger(at)||at<=0||at>253402300739999||
       !context||typeof context!=='object')return outcome('invalid_request');
    const encoded=JSON.stringify(request);if(typeof encoded!=='string'||Buffer.byteLength(encoded)>1024*1024)return outcome('invalid_request');intent=JSON.parse(encoded);
    if(!exact(intent,['type','operation','expectedHead','time'])||intent.type!=='cloud-warning-enable'||intent.time!==at)return outcome('invalid_request');
    const op=intent.operation;
    if(!exact(op,['operationId','scope','owner','expectedDigest','category','enabled','at','digest'])||!uuid(op.operationId)||
       op.scope!==scope||op.category!==category||op.at!==at||op.enabled!==true||
       !hex(op.owner)||!hex(op.expectedDigest)||!hex(op.digest))return outcome('invalid_request');
   }catch{return outcome('invalid_request');}
   try{if(await schemaInitializer()!==true)return outcome('unavailable_unqualified');}catch{return outcome('unavailable_unqualified');}
   try{
    const result=await warningJournal.submit(intent,context);
    if(!result||result.applicationAck!==false||result.authorityGranted!==false||result.productionEligible!==false)return outcome('pending_confirmation');
    const safe=['committed_fixture_verified','pending_confirmation','invalid_request','requires_conflict_resolution','unavailable_unqualified','admission_unconfirmed','authority_changed','qualification_changed','busy'];
    return outcome(safe.includes(result.status)?result.status:'pending_confirmation');
   }catch{return outcome('pending_confirmation');}
  }
  // No general preferences, cache, telemetry, or public request route.
  return Object.freeze({enableCloudWarningJournaled,mode:'staged-warning-enable',productionEligible:false});
 }
 if(alertJournal!==null){
  if(!raw||!operations||typeof schemaInitializer!=='function'||!require('./cloud-named-dispatch').isStagedAlertCapability(alertJournal,operations))throw Error('Staged alert capability unavailable');
  const outcome=status=>Object.freeze({status,applicationAck:false,authorityGranted:false,productionEligible:false});
  async function markReadJournaled(scope,readAt,request,context){
   let intent;
   try{
    if(typeof scope!=='string'||!/^[0-9a-f]{64}$/.test(scope)||!Number.isSafeInteger(readAt)||readAt<=0||readAt>253402300739999||
       !context||typeof context!=='object')return outcome('invalid_request');
    const encoded=JSON.stringify(request);if(typeof encoded!=='string'||Buffer.byteLength(encoded)>1024*1024)return outcome('invalid_request');intent=JSON.parse(encoded);
    if(!intent||typeof intent!=='object'||Array.isArray(intent)||Object.keys(intent).length!==4||
       !['type','operation','expectedHead','time'].every(k=>Object.hasOwn(intent,k))||intent.type!=='alert-mark-read'||intent.time!==readAt)return outcome('invalid_request');
    const op=intent.operation;
    if(!op||op.scope!==scope||op.readAt!==readAt||typeof op.expectedDigest!=='string'||!/^[0-9a-f]{64}$/.test(op.expectedDigest))return outcome('invalid_request');
   }catch{return outcome('invalid_request');}
   try{if(await schemaInitializer()!==true)return outcome('unavailable_unqualified');}catch{return outcome('unavailable_unqualified');}
   try{
    const result=await alertJournal.submit(intent,context);
    if(!result||result.applicationAck!==false||result.authorityGranted!==false||result.productionEligible!==false)return outcome('pending_confirmation');
    const safe=['committed_fixture_verified','pending_confirmation','invalid_request','requires_conflict_resolution','unavailable_unqualified','admission_unconfirmed','authority_changed','qualification_changed','busy'];
    return outcome(safe.includes(result.status)?result.status:'pending_confirmation');
   }catch{return outcome('pending_confirmation');}
  }
  // No preference cache, telemetry init/flush, legacy mutation or public
  // request route. A future globally fenced owner integration must explicitly
  // provide accepted current head, digest, scope and independently admitted context.
  return Object.freeze({markReadJournaled,mode:'staged-alert-read',productionEligible:false});
 }
 if(nativeAlertReceipts!==null&&(!raw||!require('./cloud-native-alert-receipt').isNativeAlertReceipts(nativeAlertReceipts)))
  throw Error('Native alert receipt capability unavailable');
 if(operations&&['loadPreferences','getOpsPreferences','setOpsPreferences','flushOps','pruneOps','readEvents','readLatency','readOpsBreakdown'].some(name=>typeof operations[name]!=='function'))throw Error('Invalid ops operation adapter');
 let pending=[],local=[],samples=[],metrics=new Map(),flight=null,ready=false,lastPrune=0,dbState=null,failed=false;
 const prefs=new Map(),storedPrefs=new Map(),uncertainPrefs=new Set(),verifiedPrefs=new Set(),states=new Map(),lastEvent=new Map(),lastSample=new Map(),boot=id();
 let preferencesComplete=!raw;
 const scope=t=>t?roomKey(t):'*';
 const validScope=key=>typeof key==='string'&&(key==='*'||/^[0-9a-f]{64}$/.test(key));
 const preferenceStateKnown=key=>!raw||(!uncertainPrefs.has(key)&&(preferencesComplete||verifiedPrefs.has(key)));
 function cloudAlert(kind,provider){
   const variant=kind+'_'+providerNames.indexOf(provider);
   emit(null,cloudKinds.has(variant)?variant:kind);
 }
 function emit(token,kind){return emitScope(scope(token),kind);}
 function emitScope(key,kind){if(!EVENTS[kind]||!(key==='*'||/^[0-9a-f]{64}$/.test(key)))return;const at=now(),k=key+':'+kind;
  // Reduce attack/reconnect storms without storing addresses, names, secrets or input.
  const interval=['auth_failed','pair_failed','device_key_failed','blocked_request','blocked'].includes(kind)?60000:0;
  if(interval&&lastEvent.has(k)&&at-lastEvent.get(k)<interval)return;
  lastEvent.set(k,at);if(lastEvent.size>2000)lastEvent.delete(lastEvent.keys().next().value);
  const row={id:id(),scope:key,at,kind};local.push(row);if(local.length>1000)local.shift();
  if(raw){pending.push(row);if(pending.length>1000)pending.shift();}
  if(ALERTS.has(kind)){const [severity,category,message]=EVENTS[kind];try{onAlert(key,{id:row.id,kind,...cloudKinds.get(kind),at,severity,category,message,alert:true});}catch{}}
 }
 function conn(token,role,online){if(!['pc','helper'].includes(role))return;const key=scope(token)+':'+role,prev=states.get(key);
  if(prev?.online===online)return;
  states.set(key,{token,role,online,at:now(),alerted:false});if(states.size>1000)states.delete(states.keys().next().value);
  emit(token,role+(online?'_connected':'_disconnected'));
  if(online&&prev?.alerted)emit(token,'pc_recovered');
 }
 function tick(){for(const s of states.values())if(s.role==='pc'&&!s.online&&!s.alerted&&now()-s.at>=900000){s.alerted=true;emit(s.token,'pc_long_offline');}}
 function sample(token,role,ms){if(!token||!['pc','helper','phone'].includes(role)||!Number.isFinite(ms)||ms<0||ms>60000)return;
  const key=scope(token),k=key+':'+role,at=now();if(lastSample.has(k)&&at-lastSample.get(k)<300000)return;
  lastSample.set(k,at);if(lastSample.size>2000)lastSample.delete(lastSample.keys().next().value);
  samples.push({id:id(),scope:key,at,role,ms:Math.round(ms)});if(samples.length>1000)samples.shift();
 }
 function measure(q,ms,ok){const day=new Date(now()).toISOString().slice(0,10),name=feature(q),key=day+'|'+name,d=metrics.get(key)||{day,name,calls:0,errors:0,ms:0};
  d.calls++;d.errors+=ok?0:1;d.ms+=Math.max(0,ms);metrics.set(key,d);
  if(!ok&&dbState!==false)emit(null,'database_error');if(ok&&dbState===false)emit(null,'database_recovered');dbState=ok;
 }
 async function init(){if(raw){
  if(schemaInitializer){if(!operations)throw Error('Provider operations required');await schemaInitializer();}
  else {await raw('CREATE TABLE IF NOT EXISTS ytmr_ops_events_v1 (id text PRIMARY KEY,scope text NOT NULL,at_ms bigint NOT NULL,kind text NOT NULL)');
  await raw('CREATE INDEX IF NOT EXISTS ytmr_ops_events_scope_at ON ytmr_ops_events_v1 (scope,at_ms DESC)');
  await raw('CREATE TABLE IF NOT EXISTS ytmr_ops_latency_v1 (id text PRIMARY KEY,scope text NOT NULL,at_ms bigint NOT NULL,role text NOT NULL,ms integer NOT NULL)');
  await raw('CREATE INDEX IF NOT EXISTS ytmr_ops_latency_scope_at ON ytmr_ops_latency_v1 (scope,at_ms DESC)');
  await raw('CREATE TABLE IF NOT EXISTS ytmr_ops_metrics_v1 (boot text NOT NULL,day text NOT NULL,name text NOT NULL,calls bigint NOT NULL,errors bigint NOT NULL,ms bigint NOT NULL,PRIMARY KEY(boot,day,name))');
  await raw('CREATE TABLE IF NOT EXISTS ytmr_ops_prefs_v1 (scope text PRIMARY KEY,data jsonb NOT NULL)');}
  const rows=operations?await operations.loadPreferences():await raw('SELECT scope,data::text AS data FROM ytmr_ops_prefs_v1');
  preferencesComplete=Array.isArray(rows);
  const seen=new Set();
  if(Array.isArray(rows))for(let i=0;i<rows.length;i++){
    if(!Object.hasOwn(rows,i)){preferencesComplete=false;continue;}
    const r=rows[i];
    if(!r||typeof r!=='object'||Array.isArray(r)||!Object.hasOwn(r,'scope')||!validScope(r.scope)){preferencesComplete=false;continue;}
    const key=r.scope;
    try{
      if(seen.has(key))throw Error('Duplicate preferences');
      seen.add(key);
      const native=exactOpsPreference([r],key,true),p=JSON.parse(canonicalJson(native));
      if(!p||typeof p!=='object'||Array.isArray(p))throw Error('Invalid preferences');
      storedPrefs.set(key,native);prefs.set(key,preferenceView(p));verifiedPrefs.add(key);
    }catch{
      storedPrefs.delete(key);prefs.delete(key);verifiedPrefs.delete(key);uncertainPrefs.add(key);
    }
  }
 }ready=true;emit(null,'relay_started');return flush();}
 async function flush(){if(!ready||!raw)return true;if(flight)return flight;
  const batch=pending.slice(),points=samples.slice(),counts=[...metrics.values()].filter(d=>d.saved!==d.calls||d.savedMs!==d.ms||d.savedErrors!==d.errors).map(d=>({day:d.day,name:d.name,calls:d.calls,errors:d.errors,ms:d.ms}));
  if(!batch.length&&!points.length&&!counts.length&&now()-lastPrune<DAY)return true;
  flight=(async()=>{try{
   if(batch.length||points.length||counts.length){
    const input={boot,events:batch,points,totals:counts},expected=opsProofExpected(input);
    let proof;
    if(operations)proof=await operations.flushOps(input);
    else proof=decodeRawOpsProof(await raw(`WITH events AS (
      INSERT INTO ytmr_ops_events_v1 (id,scope,at_ms,kind)
      SELECT x->>'id',x->>'scope',(x->>'at')::bigint,x->>'kind'
      FROM jsonb_array_elements($2::jsonb) t(x) ON CONFLICT DO NOTHING
      RETURNING `+opsProofReturning('events')+`
    ), latency AS (
      INSERT INTO ytmr_ops_latency_v1 (id,scope,at_ms,role,ms)
      SELECT x->>'id',x->>'scope',(x->>'at')::bigint,x->>'role',(x->>'ms')::integer
      FROM jsonb_array_elements($3::jsonb) t(x) ON CONFLICT DO NOTHING
      RETURNING `+opsProofReturning('points')+`
    ), metrics AS (
      INSERT INTO ytmr_ops_metrics_v1 (boot,day,name,calls,errors,ms)
      SELECT $1,x->>'day',x->>'name',(x->>'calls')::bigint,(x->>'errors')::bigint,(x->>'ms')::bigint
      FROM jsonb_array_elements($4::jsonb) t(x)
      ON CONFLICT (boot,day,name) DO UPDATE SET
      calls=GREATEST(ytmr_ops_metrics_v1.calls,EXCLUDED.calls),
      errors=GREATEST(ytmr_ops_metrics_v1.errors,EXCLUDED.errors),
      ms=GREATEST(ytmr_ops_metrics_v1.ms,EXCLUDED.ms)
      RETURNING `+opsProofReturning('totals')+`
    ), verified_events AS (
      SELECT * FROM events
      UNION ALL SELECT `+opsProofReturning('events','e.')+` FROM ytmr_ops_events_v1 e
      JOIN jsonb_array_elements($2::jsonb) t(x) ON e.id=x->>'id' AND e.scope=x->>'scope'
      WHERE NOT EXISTS(SELECT 1 FROM events i WHERE i.id=e.id)
    ), verified_latency AS (
      SELECT * FROM latency
      UNION ALL SELECT `+opsProofReturning('points','l.')+` FROM ytmr_ops_latency_v1 l
      JOIN jsonb_array_elements($3::jsonb) t(x) ON l.id=x->>'id' AND l.scope=x->>'scope'
      WHERE NOT EXISTS(SELECT 1 FROM latency i WHERE i.id=l.id)
    ) SELECT coalesce((SELECT jsonb_agg(v) FROM verified_events v),'[]'::jsonb)::text AS events,
      coalesce((SELECT jsonb_agg(v) FROM verified_latency v),'[]'::jsonb)::text AS points,
      coalesce((SELECT jsonb_agg(v) FROM metrics v),'[]'::jsonb)::text AS totals`,[boot,JSON.stringify(batch),JSON.stringify(points),JSON.stringify(counts)]));
    confirmOpsProof(proof,expected);
    const eventRows=new Set(batch),sampleRows=new Set(points);
    pending=pending.filter(r=>!eventRows.has(r));
    samples=samples.filter(r=>!sampleRows.has(r));
    for(const c of counts){const d=metrics.get(c.day+'|'+c.name);if(d){d.saved=c.calls;d.savedMs=c.ms;d.savedErrors=c.errors;}}
   }
   if(now()-lastPrune>=DAY){
    const cut=now()-TTL,day=new Date(cut).toISOString().slice(0,10);
    if(operations)await operations.pruneOps(cut,day);
    else await raw(`WITH old_events AS (DELETE FROM ytmr_ops_events_v1 WHERE at_ms<=$1::bigint),
      old_latency AS (DELETE FROM ytmr_ops_latency_v1 WHERE at_ms<=$1::bigint),
      old_metrics AS (DELETE FROM ytmr_ops_metrics_v1 WHERE day<$2) SELECT 1`,[String(cut),day]);
    for(const [k,d] of metrics)if(d.day<day)metrics.delete(k);
    lastPrune=now();
   }
   failed=false;return true;
  }catch{if(!failed)warn();failed=true;return false;}})().finally(()=>{flight=null;});return flight;
 }
 async function list(token,liveOnly=false){const key=scope(token),cut=now()-TTL,before=local.slice();let rows=[];
  if(raw&&!liveOnly){const r=operations?await operations.readEvents(key,String(cut)):await raw("SELECT id,kind,at_ms FROM ytmr_ops_events_v1 WHERE scope IN ($1,'*') AND at_ms>$2::bigint ORDER BY at_ms DESC LIMIT 400",[key,String(cut)]);rows=r.map(x=>({id:x.id,kind:x.kind,at:Number(x.at_ms)}));}
  for(const r of [...before,...local])if((r.scope===key||r.scope==='*')&&r.at>cut)rows.push(r);
  return [...new Map(rows.map(r=>[r.id,r])).values()].filter(r=>EVENTS[r.kind]&&cloudEnabled(key,r.kind)).sort((a,b)=>b.at-a.at).slice(0,400).map(r=>{const [severity,category,message]=EVENTS[r.kind];return {id:r.id,kind:r.kind,...cloudKinds.get(r.kind),at:r.at,severity,category,message,alert:ALERTS.has(r.kind)};});
 }
 function preferenceView(p){return {readAt:Number(p.readAt)||0,push:p.push===true,documents:p.documents!==false,calendar:p.calendar!==false,...(p.cloud?{cloud:cloudPreferences(p.cloud)}:{})};}
 function preference(token){return prefs.get(scope(token))||preferenceView({});}
 async function refreshPreference(key){
   const row=operations?await operations.getOpsPreferences(key,true):
     exactOpsPreference(await raw('SELECT scope,data::text AS data FROM ytmr_ops_prefs_v1 WHERE scope=$1',[key]),key,true);
   if(row!==null&&typeof row!=='string')throw Error('Notification preference outcome unconfirmed');
   const document=preferenceDocument(row);
   if(row===null){storedPrefs.delete(key);prefs.delete(key);}
   else{storedPrefs.set(key,row);prefs.set(key,preferenceView(document.view));}
   verifiedPrefs.add(key);uncertainPrefs.delete(key);
 }
 let prefTail=Promise.resolve();
 function setPreference(token,patch){
   const run=prefTail.then(async()=>{
     const key=scope(token);
     // Never retry an uncertain mutation automatically. A subsequent explicit
     // patch can first re-read its base and use exact CAS, preserving any
     // different field that the earlier request actually committed.
     if(raw&&!preferenceStateKnown(key))await refreshPreference(key);
     const prev=preference(token),p={...prev,...patch,...(patch.cloud?{cloud:cloudPreferences({...prev.cloud,...patch.cloud})}:{})};
     if(raw){
       const expected=storedPrefs.get(key)??null,data=mergePreferenceDocument(expected,p,patch);
       // Do not send notifications using cached permission while the native
       // mutation could already have committed but its ACK has not arrived.
       uncertainPrefs.add(key);
       try{
         let saved;
         if(operations)saved=await operations.setOpsPreferences(key,data,expected,true);
         else if(expected===null)saved=exactOpsPreference(await raw('INSERT INTO ytmr_ops_prefs_v1(scope,data) VALUES ($1,$2::jsonb) ON CONFLICT(scope) DO NOTHING RETURNING scope,data::text AS data',[key,data]),key,true);
         else saved=exactOpsPreference(await raw('UPDATE ytmr_ops_prefs_v1 SET data=$2::jsonb WHERE scope=$1 AND CAST(data AS TEXT) COLLATE "C"=$3 RETURNING scope,data::text AS data',[key,data,expected]),key,true);
         if(typeof saved!=='string'||canonicalJson(saved)!==data)throw Error('Notification preferences changed or write unconfirmed');
         storedPrefs.set(key,saved);
       }catch(e){uncertainPrefs.add(key);throw e;}
     }
     prefs.set(key,p);if(raw){verifiedPrefs.add(key);uncertainPrefs.delete(key);}return p;
   });
   prefTail=run.catch(()=>{});return run;
 }
 // Same preference serialization/cache and uncertain-notification rules
 // as ordinary setPreference. The adapter has no permission to mutate any
 // other preference, silently fall back or claim an independent journal ACK.
 function applyNativePreference(token,intent,verifyOwner,warning,notification=false){
   const key=scope(token);
   const run=prefTail.then(async()=>{
     if(!nativeAlertReceipts||typeof verifyOwner!=='function'||await verifyOwner()!==true)
       throw Error('Native alert receipt unavailable');
     const result=await nativeAlertReceipts[notification?'applyNotification':warning?'applyWarning':'apply'](key,intent,{verifyOwner,onMutation:()=>uncertainPrefs.add(key)});
     if(typeof result?.raw!=='string'||result.nativeReceipt?.verified!==true||
        result.nativeReceipt.operationId!==intent.operationId||(warning?(result.nativeReceipt.operation!==(notification?'notification-category':'cloud-warning')||result.nativeReceipt.scope!==key||result.nativeReceipt.at!==intent.at||result.nativeReceipt.category!==intent.category||result.nativeReceipt.enabled!==intent.enabled||result.nativeReceipt.expectedDigest!==intent.expectedDigest||result.nativeReceipt.expectedRevision!==intent.expectedRevision||result.nativeReceipt.expectedEnabled!==intent.expectedEnabled):result.nativeReceipt.readAt!==intent.readAt)||
        result.nativeReceipt.independentAcceptance!==false||result.nativeReceipt.durableJournalAck!==false)
       throw Error('Native receipt outcome unconfirmed');
     const document=preferenceDocument(result.raw),p=preferenceView(document.view);
     if(!warning&&p.readAt<result.nativeReceipt.appliedReadAt)throw Error('Native receipt preference unconfirmed');
     storedPrefs.set(key,result.raw);prefs.set(key,p);verifiedPrefs.add(key);uncertainPrefs.delete(key);
     return {prefs:p,nativeReceipt:result.nativeReceipt,...(warning?{[notification?'nativeNotificationBase':'nativeWarningBase']:notification?result.nativeNotificationBase:result.nativeWarningBase}:{})};
   });
   prefTail=run.catch(()=>{});return run;
 }
 async function nativeWarningBase(token,verifyOwner,notification=false){
   const key=scope(token);
   const run=prefTail.then(async()=>{
     const result=await nativeAlertReceipts[notification?'notificationBase':'warningBase'](key,verifyOwner);
     const document=preferenceDocument(result.raw),p=preferenceView(document.view);
     if(result.raw===null){storedPrefs.delete(key);prefs.delete(key);}else{storedPrefs.set(key,result.raw);prefs.set(key,p);}
     verifiedPrefs.add(key);uncertainPrefs.delete(key);
     return {prefs:p,expectedDigest:result.expectedDigest,expectedRevision:result.expectedRevision};
   });prefTail=run.catch(()=>{});return run;
 }
 // A prepared independent scope admits a predetermined monotonic effect,
 // not a lossy cache-based merge. Never populate a current cache from a
 // historical RETURNING reply: the ordinary authenticated refresh owns it.
 async function markReadIndependent(key,intent,verifyOwner){
   if(typeof schemaInitializer!=='function'||!operations||!require('./cloud-native-alert-receipt').validIntent(intent)||
      typeof verifyOwner!=='function'||await verifyOwner()!==true)throw Error('Independent mark-read unavailable');
   uncertainPrefs.add(key);
   const rows=await operations.savePreferences({scope:key,readAt:intent.readAt},true);
   if(await verifyOwner()!==true||!Array.isArray(rows)||rows.length!==1||rows[0]?.scope!==key)throw Error('Independent mark-read unconfirmed');
   return {status:'verified'};
 }
 const markReadNative=(...args)=>applyNativePreference(...args,false);
 const setCloudWarningNative=(...args)=>applyNativePreference(...args,true);
 const setNotificationNative=(token,intent,verifyOwner)=>applyNativePreference(token,intent,verifyOwner,true,true);
 const nativeNotificationBase=(token,verifyOwner)=>nativeWarningBase(token,verifyOwner,true);
 function ordinaryNotificationNative(token,intent,verifyOwner,readOnly=false){
   const key=scope(token),run=prefTail.then(async()=>{
     if(!nativeAlertReceipts||typeof verifyOwner!=='function'||await verifyOwner()!==true)throw Error('Native notification unavailable');
     const result=await nativeAlertReceipts[readOnly?'verifyOrdinaryNotification':'ordinaryNotification'](key,intent,{verifyOwner,onMutation:()=>uncertainPrefs.add(key)});
     const proof=result?.nativeNotificationOrdinary,base=result?.nativeNotificationBase;
     if(!proof||proof.scope!==key||proof.operationId!==intent.operationId||['at','category','enabled','expectedDigest','expectedRevision','expectedEnabled'].some(k=>proof[k]!==intent[k])||
        proof.currentStateVerified!==true||proof.receiptAbsent!==true||proof.nativeReceipt!==false||proof.independentAcceptance!==false||proof.durableJournalAck!==false||
        proof.currentDigest!==base?.expectedDigest||proof.currentRevision!==base?.expectedRevision||typeof proof.currentEnabled!=='boolean'||!(result.raw===null||typeof result.raw==='string'))
       throw Error('Ordinary notification current state unconfirmed');
     const document=preferenceDocument(result.raw),p=preferenceView(document.view);
     if(p[intent.category]!==proof.currentEnabled)throw Error('Ordinary notification current state invalid');
     if(result.raw===null){storedPrefs.delete(key);prefs.delete(key);}else{storedPrefs.set(key,result.raw);prefs.set(key,p);}
     verifiedPrefs.add(key);uncertainPrefs.delete(key);
     return {prefs:p,nativeNotificationOrdinary:proof,nativeNotificationBase:base};
   });prefTail=run.catch(()=>{});return run;
 }
 async function analytics(token){const key=scope(token),cut=now()-DAY,before=samples.slice();let points=[];
  if(raw){const r=operations?await operations.readLatency(key,String(cut)):await raw('SELECT id,role,at_ms,ms FROM ytmr_ops_latency_v1 WHERE scope=$1 AND at_ms>$2::bigint ORDER BY at_ms DESC LIMIT 900',[key,String(cut)]);points=r.map(x=>({id:x.id,role:x.role,at:Number(x.at_ms),ms:Number(x.ms)}));}
  for(const r of [...before,...samples])if(r.scope===key&&r.at>cut)points.push(r);
  return [...new Map(points.map(r=>[r.id,r])).values()].sort((a,b)=>a.at-b.at).slice(-900).map(({role,at,ms})=>({role,at,ms}));
 }
 async function breakdown(){const day=new Date(now()).toISOString().slice(0,10),totals=new Map();if(raw){const rows=operations?await operations.readOpsBreakdown(day,boot):await raw('SELECT name,sum(calls)::text calls,sum(errors)::text errors,sum(ms)::text ms FROM ytmr_ops_metrics_v1 WHERE day=$1 AND boot<>$2 GROUP BY name',[day,boot]);for(const r of rows)totals.set(r.name,{name:r.name,calls:Number(r.calls),errors:Number(r.errors),ms:Number(r.ms)});}
  for(const d of metrics.values())if(d.day===day){const t=totals.get(d.name)||{name:d.name,calls:0,errors:0,ms:0};t.calls+=d.calls;t.errors+=d.errors;t.ms+=d.ms;totals.set(d.name,t);}
  return [...totals.values()].sort((a,b)=>b.calls-a.calls);
 }
 function cloudEnabled(key,kind){
   kind=cloudKinds.get(kind)?.kind||kind;
   const category=kind.startsWith('cloud_')&&cloudEvents[kind.slice(6)]?.[0];
   return !category||prefs.get(key)?.cloud?.[category]!==false;
 }
 function cloudDeliveryEnabled(key,kind){
   const normalized=cloudKinds.get(kind)?.kind||kind;
   const category=normalized.startsWith('cloud_')&&cloudEvents[normalized.slice(6)]?.[0];
   return (!category||preferenceStateKnown(key))&&cloudEnabled(key,kind);
 }
 function recentAlerts(key,after){return local.filter(r=>r.at>after&&cloudEnabled(key,r.kind)&&(r.scope===key||r.scope==='*')&&ALERTS.has(r.kind)&&!['document_changed','calendar_reminder'].includes(r.kind));}
 function pushEnabled(key){return preferenceStateKnown(key)&&prefs.get(key)?.push===true;}
 function categoryEnabled(key,kind){return preferenceStateKnown(key)&&['documents','calendar'].includes(kind)&&prefs.get(key)?.[kind]!==false;}
 return {cloudAlert,cloudEnabled,cloudDeliveryEnabled,init,flush,emit,emitScope,conn,tick,sample,measure,list,preference,setPreference,...(typeof schemaInitializer==='function'&&operations?{markReadIndependent}:{}),...(nativeAlertReceipts?{markReadNative,setCloudWarningNative,setNotificationNative,nativeNotificationBase,ordinaryNotificationNative,nativeWarningBase}:{}),analytics,breakdown,recentAlerts,pushEnabled,categoryEnabled,mode:raw?'neon':'memory'};
}
module.exports={createOps,feature,preferenceDocument};
