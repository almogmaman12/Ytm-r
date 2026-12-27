'use strict';
// Fixed-size, in-process counters. Only finite allow-listed classes leave
// request handlers; no user/session fields, raw paths, IDs or payloads.
const ROLES=['pc','phone','agent','native','unknown'];
const HTTP=['liveness','readiness','ota','shell','document','backup','other'];
const CLASSES=['heartbeat','control','other','unknown'];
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
function createTrafficCounters(now=Date.now){
  const fresh=()=>({http:Object.fromEntries(HTTP.map(k=>[k,0])),upgrade:0,
    ws:Object.fromEntries(ROLES.map(r=>[r,Object.fromEntries(CLASSES.map(k=>[k,0]))]))});
  let c=fresh(),start=now(),seen=false,saturated=false;
  function inc(target,key){
    seen=true;if(target[key]>=MAX){saturated=true;return;}target[key]++;
  }
  function http(url){inc(c.http,httpClass(url));}
  function upgrade(){inc(c,'upgrade');} // upgrade request has not yet authenticated.
  function frame(role,joined,type){
    const r=roleOf(role,joined);
    inc(c.ws[r],r==='unknown'?'unknown':messageClass(type));
  }
  function report(){
    const at=now();if(at<start){c=fresh();start=at;seen=false;saturated=false;return null;}
    if(at-start<WINDOW_MS)return null;
    const result=seen?{windowSeconds:Math.min(86400,Math.floor((at-start)/1000)),saturated,...c}:null;
    c=fresh();start=at;seen=false;saturated=false;return result;
  }
  return Object.freeze({http,upgrade,frame,report});
}
module.exports={createTrafficCounters,httpClass,messageClass,MAX,WINDOW_MS};
