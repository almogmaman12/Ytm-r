'use strict';
// Fixed-size, in-process counters. Only finite allow-listed classes leave
// request handlers; no user/session fields, raw paths, IDs or payloads.
const ROLES=['pc','phone','agent','native','unknown'];
const HTTP=['liveness','readiness','ota','shell','document','backup','other'];
const CLASSES=['heartbeat','control','other','unknown'];
const PASSIVE=['heartbeat','periodic_snapshot','other_or_possible_work'];
const SESSIONS=['phone','pc','agent','native','pcPlayingReported','pcStateMissing','pcRecentPlayingReported','pcRecentNonplayingReported','pcStateFreshnessUnknown','knownPendingRooms','knownPendingReceipts','protectedConnectionPresent'];
// These are observed message forms, not proof of idleness or user intent.
// State and snapshot messages can be emitted during genuine active playback;
// AI share synchronization and document notifications are intentionally not
// classified as passive, even when polled in the background.
function passiveClass(role,type){
  if(type==='ping'||type==='pong')return 'heartbeat';
  if(role==='pc'&&['state','ytqueue','version'].includes(type)||
     role==='agent'&&type==='caps'||role==='native'&&type==='native_snapshot')return 'periodic_snapshot';
  return 'other_or_possible_work';
}
const MAX=1_000_000,WINDOW_MS=600_000;
const roleOf=(role,joined)=>joined===true&&ROLES.slice(0,-1).includes(role)?role:'unknown';
function httpClass(url){
  // URL is used locally for fixed route categories only, never retained.
  const p=typeof url==='string'?url.split('?',1)[0]:'';
  if(p==='/livez')return 'liveness';
  if(p==='/relay-status.json'||p==='/healthz')return 'readiness';
  if(p.startsWith('/ota/'))return 'ota';
  if(p==='/'||p==='/index.html'||p==='/app-version.json'||p==='/release-notes.json'||p==='/manifest.json'||p==='/sw.js')return 'shell';
  if(p.startsWith('/ai/v1/'))return 'document';
  if(p==='/companion-backup/v1')return 'backup';
  return 'other';
}
function messageClass(type){return type==='ping'||type==='pong'?'heartbeat':type==='cmd'?'control':typeof type==='string'?'other':'unknown';}
// Sample only current in-memory relay relationships, with no DB or socket I/O.
// Reported playback state may be old; an open client can also be active outside
// this observation. These counts must never gate authentication or shutdown.
function sampleRoomSessions(rooms,{deviceActive=()=>false,protectedConnectionPresent=false,knownPendingReceipts=0,observedAt=null}={}){
  const result=Object.fromEntries(SESSIONS.map(k=>[k,0]));
  result.protectedConnectionPresent=protectedConnectionPresent===true?1:0;
  result.knownPendingReceipts=Number.isSafeInteger(knownPendingReceipts)&&knownPendingReceipts>=0?Math.min(MAX,knownPendingReceipts):0;
  const open=ws=>ws?.readyState===1&&ws.joined===true&&!ws.pauseNotified;
  const inc=key=>{result[key]=Math.min(MAX,result[key]+1);};
  for(const room of rooms){
    if(!room||typeof room!=='object')continue;
    for(const role of ['pc','agent','native'])if(open(room[role]))inc(role);
    for(const phone of room.phones||[])if(open(phone)&&(!phone.dev||deviceActive(phone.dev)))inc('phone');
    if(open(room.pc)){
      if(room.lastState?.playing===true)inc('pcPlayingReported');
      else if(typeof room.lastState?.playing!=='boolean')inc('pcStateMissing');
      const at=room.lastStateObservedAt; const recent=Number.isSafeInteger(observedAt)&&Number.isSafeInteger(at)&&at>=0&&observedAt>=at&&observedAt-at<=35000&&typeof room.lastState?.playing==='boolean';
      inc(!recent?'pcStateFreshnessUnknown':room.lastState.playing?'pcRecentPlayingReported':'pcRecentNonplayingReported');
    }
    if(['nativePending','tabsPending','settingsPending','filesPending','aiSyncPending'].some(key=>!!room[key])||room.passwordVaultPending instanceof Map&&room.passwordVaultPending.size>0)inc('knownPendingRooms');
  }
  return result;
}
// Operator-only aggregate of the currently authenticated native/helper
// observations. Numeric release builds only; never room/user/host identities,
// status messages, package hashes, credentials, payloads or per-room pairings.
// This is client-reported running/installed version evidence, NOT a signature
// attestation, update command, owner authentication, or proof of installation
// on any particular physical device in a multi-room relay.
const VERSION_FIELDS=['companionRunning','companionInstalled','extensionRunning','extensionInstalled'];
const VERSION_FRESH_MS=150000,VERSION_VALUES_MAX=8;
const validVersion=(v,min,max)=>typeof v==='string'&&v.length<=23&&/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){1,3}$/.test(v)&&
  v.split('.').length>=min&&v.split('.').length<=max&&v.split('.').every(n=>Number(n)<=65535);
function sampleClientVersions(rooms,observedAt){
 if(!Number.isSafeInteger(observedAt)||observedAt<0)return null;
 const open=ws=>ws?.readyState===1&&ws.joined===true&&!ws.pauseNotified;
 const recent=at=>Number.isSafeInteger(at)&&at>=0&&observedAt>=at&&observedAt-at<=VERSION_FRESH_MS;
 const buckets=Object.fromEntries(VERSION_FIELDS.map(k=>[k,{values:new Map(),unknown:0,overflow:false}]));
 const inc=n=>Math.min(MAX,n+1);
 let nativeConnected=0,agentConnected=0;
 function add(k,v,min,max){
  const b=buckets[k];if(!validVersion(v,min,max)){b.unknown=inc(b.unknown);return;}
  if(!b.values.has(v)&&b.values.size===VERSION_VALUES_MAX){b.overflow=true;return;}
  b.values.set(v,inc(b.values.get(v)||0));
 }
 for(const room of rooms){
  if(!room||typeof room!=='object')continue;
  if(open(room.native)){
   nativeConnected=inc(nativeConnected);
   const state=recent(room.nativeState?.at)?room.nativeState:null;
   add('companionRunning',state?.version,4,4);
   add('companionInstalled',state?.companionUpdate?.current,4,4);
   add('extensionInstalled',state?.extensionUpdate?.current,2,4);
  }
  if(open(room.agent)){
   agentConnected=inc(agentConnected);
   const state=recent(room.browserUpdateObservedAt)?room.browserUpdate:null;
   add('extensionRunning',state?.shellBuild,2,4);
  }
 }
 if(!nativeConnected&&!agentConnected)return null;
 return {format:'client_reported_versions_v1',nativeConnected,agentConnected,freshnessSeconds:VERSION_FRESH_MS/1000,
  fields:Object.fromEntries(VERSION_FIELDS.map(k=>{const b=buckets[k];return [k,{unknown:b.unknown,overflow:b.overflow,
    versions:b.overflow?[]:[...b.values].sort(([a],[b])=>a.localeCompare(b)).map(([version,count])=>({version,count}))}];}))};
}
function createTrafficCounters(now=Date.now){
  const zero=keys=>Object.fromEntries(keys.map(k=>[k,0]));
  const fresh=()=>({http:zero(HTTP),upgrade:0,
    ws:Object.fromEntries(ROLES.map(r=>[r,zero(CLASSES)])),
    authenticatedTraffic:Object.fromEntries(ROLES.slice(0,-1).map(r=>[r,zero(PASSIVE)])),
    sessionSamples:{count:0,peak:zero(SESSIONS),latest:zero(SESSIONS)}});
  let c=fresh(),start=now(),seen=false,saturated=false,lastObservation=null;
  function inc(target,key){
    seen=true;if(target[key]>=MAX){saturated=true;return;}target[key]++;
  }
  function http(url){inc(c.http,httpClass(url));}
  function upgrade(){inc(c,'upgrade');} // upgrade request has not yet authenticated.
  function frame(role,joined,type){
    const r=roleOf(role,joined);
    inc(c.ws[r],r==='unknown'?'unknown':messageClass(type));
    if(r!=='unknown')inc(c.authenticatedTraffic[r],passiveClass(r,type));
  }
  function observeSessions(sample){
    // Called only from the existing heartbeat. Copy finite aggregates only,
    // never raw connection, room, playback, or request objects.
    if(!sample||typeof sample!=='object'||!SESSIONS.every(k=>Number.isSafeInteger(sample[k])&&sample[k]>=0))return;
    const vals=Object.fromEntries(SESSIONS.map(k=>[k,Math.min(MAX,sample[k])]));
    if(SESSIONS.some(k=>sample[k]>MAX))saturated=true;
    if(c.sessionSamples.count<MAX)c.sessionSamples.count++;else saturated=true;
    c.sessionSamples.latest=vals;
    for(const k of SESSIONS)c.sessionSamples.peak[k]=Math.max(c.sessionSamples.peak[k],vals[k]);
    // Do not log otherwise empty windows; zero samples/peaks are not proof
    // Render slept or that no user activity occurred between observations.
    if(SESSIONS.some(k=>vals[k]>0))seen=true;
  }
  function report(){
    const at=now();if(at<start){c=fresh();start=at;seen=false;saturated=false;lastObservation=null;return null;}
    if(at-start<WINDOW_MS)return null;
    const result=seen?{windowSeconds:Math.min(86400,Math.floor((at-start)/1000)),saturated,...c}:null;
    // Retain only the latest completed nonempty window, with fixed boolean
    // evidence. No phone, session/user counts, raw payload, or private paths.
    lastObservation=result?{format:'relay_traffic_window_v1',endedAt:at,windowSeconds:result.windowSeconds,
      livenessSeen:result.http.liveness>0,roles:Object.fromEntries(['pc','agent','native'].map(role=>[role,{
        heartbeat:result.authenticatedTraffic[role].heartbeat>0,
        periodic:result.authenticatedTraffic[role].periodic_snapshot>0,
        other:result.authenticatedTraffic[role].other_or_possible_work>0
      }]))}:null;
    // A report caused solely by omitted phone/private/unknown categories
    // must not reveal their existence through an all-false observation.
    if(lastObservation&&!lastObservation.livenessSeen&&!Object.values(lastObservation.roles).some(role=>Object.values(role).some(Boolean)))lastObservation=null;
    c=fresh();start=at;seen=false;saturated=false;return result;
  }
  function observation(){
    const at=now();
    if(!lastObservation||!Number.isSafeInteger(at)||at<lastObservation.endedAt||at-lastObservation.endedAt>900000){lastObservation=null;return null;}
    return {...lastObservation,roles:Object.fromEntries(Object.entries(lastObservation.roles).map(([role,value])=>[role,{...value}]))};
  }
  return Object.freeze({http,upgrade,frame,observeSessions,report,observation});
}
module.exports={createTrafficCounters,httpClass,messageClass,passiveClass,sampleRoomSessions,sampleClientVersions,MAX,WINDOW_MS};
