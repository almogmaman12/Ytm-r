'use strict';
// Private source-only fixed host-global bootstrap proof and opaque retained
// snapshot. Never exposed to user/socket/diagnostic routes. No signer,
// provisioning, generation/lease issuance, credential export or live enable.
const c=require('node:crypto');
const {confirmDeviceReadRows}=require('./neon-store');
const {confirmHostPushSubscriptionRows}=require('./cloud-operations');
const {canonicalJson}=require('./cloud-portable');
const {TTL}=require('./calendar-cache');
const {argsDigest}=require('./cloud-native-request-identity');
const fail=()=>Error('Independent host device bootstrap unconfirmed');
const hash=v=>c.createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const dec=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const fields=['namespace','deploymentDigest','generation','provider','resourceDigest','authorityDigest','epoch','revision','index','headDigest','digest','qualificationDigest','journalResourceDigest','verificationKeyDigest','journalKeyDigest'];
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
function pin(p){
 if(!p||!['Neon','Supabase','Cloudflare D1','Turso'].includes(p.provider)||
 !fields.filter(k=>!['provider','epoch','revision','index'].includes(k)).every(k=>hex(p[k]))||!['epoch','revision','index'].every(k=>dec(p[k]))||p.epoch==='0'||p.index==='0')throw fail();
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,p[k]])));
}
const pinDigest=p=>hash(JSON.stringify(['ytmr-native-host-device-pin-v1',pin(p)]));
const hostDeviceScope=p=>hash(JSON.stringify(['ytmr-native-host-global-device-bootstrap-v1',pinDigest(p)]));
const scopeFor=(p,method,args)=>method==='readHostDevices'?hostDeviceScope(p):hash(JSON.stringify(['ytmr-native-host-global-bootstrap-v1',pinDigest(p),method,argsDigest(args)]));
const allowedMethods=Object.freeze({readHostDevices:{kind:'ytmr-native-host-device-bootstrap-read-v1',maxRows:10000,nativeLimit:10001,maxRowBytes:65536},
 readHostCalendarSnapshots:{kind:'ytmr-native-host-calendar-bootstrap-read-v1',maxRows:100,nativeLimit:101,maxRowBytes:512*1024},
 readHostPushSubscriptions:{kind:'ytmr-native-host-push-bootstrap-read-v1',maxRows:1000,nativeLimit:1001,maxRowBytes:512*1024+4096+1024}});
function requestUuid(p,method,args){const b=Buffer.from(hash(JSON.stringify(['ytmr-native-host-bootstrap-request-v1',pinDigest(p),method,argsDigest(args)])).slice(0,32),'hex');b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=b.toString('hex');return [x.slice(0,8),x.slice(8,12),x.slice(12,16),x.slice(16,20),x.slice(20)].join('-');}
const verifiers=new WeakMap(),grants=new WeakMap(),snapshots=new WeakMap();
function createHostDeviceBootstrapVerifier({verificationKey,verificationKeyDigest,readProof,pushKeyId=null,clock=Date.now,elapsed=()=>performance.now()}={}){
 let key;try{key=c.createPublicKey(verificationKey);}catch{throw fail();}
 if(key.type!=='public'||key.asymmetricKeyType!=='ed25519'||key.export({type:'spki',format:'pem'})!==verificationKey||hash(key.export({type:'spki',format:'der'}))!==verificationKeyDigest||
 ![readProof,clock,elapsed].every(f=>typeof f==='function')||pushKeyId!==null&&!hex(pushKeyId))throw fail();
 let high=0,mono=0,closed=false;const time=()=>{const at=clock(),m=elapsed();if(closed||!Number.isSafeInteger(at)||at<=0||at<high||!Number.isFinite(m)||m<mono){closed=true;throw fail();}high=at;mono=m;return at;};
 const calendarTimes=new Map();
 async function authorize(input,method){
  const p=pin(input),at=time(),deadline=mono+15000,definition=allowedMethods[method];if(!definition)throw fail();
  let args=[],readAt=null;
  if(method==='readHostCalendarSnapshots'){
   const d=pinDigest(p);if(!calendarTimes.has(d)){if(calendarTimes.size>=16||at<TTL)throw fail();calendarTimes.set(d,at);}
   readAt=calendarTimes.get(d);args=[String(readAt-TTL)];
  }else if(method==='readHostPushSubscriptions'){
   if(pushKeyId===null)throw fail();args=[pushKeyId];
  }
  const fixedArgs=Object.freeze(args),scope=scopeFor(p,method,fixedArgs);
  if(verificationKeyDigest===p.verificationKeyDigest||verificationKeyDigest===p.journalKeyDigest)throw fail();
  const request=Object.freeze({version:2,kind:definition.kind,pinDigest:pinDigest(p),hostScope:scope,method,requestId:requestUuid(p,method,fixedArgs),argsDigest:argsDigest(fixedArgs),
   maxRows:definition.maxRows,nativeLimit:definition.nativeLimit,maxRowBytes:definition.maxRowBytes,maxTotalBytes:16777216,
   nonce:c.randomBytes(32).toString('hex'),issuedAt:at,expiresAt:at+15000});
  let timer,ctl=new AbortController();
  const valid=()=>{try{return time()<request.expiresAt&&mono<deadline;}catch{return false;}};
  try{
   // Signer must independently verify exact already-admitted isolated host
   // and current signed owner floor, host-only privilege, quota reserve and
   // no client socket/guest/global credential exposure. No Boolean grants.
   const proof=await Promise.race([Promise.resolve().then(()=>readProof(request,{signal:ctl.signal})),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail()),4000);})]);
   if(!valid()||!exact(proof,['body','signature'])||proof.body!==JSON.stringify(request)||typeof proof.signature!=='string')throw fail();
   const sig=Buffer.from(proof.signature,'base64url');
   if(sig.length!==64||sig.toString('base64url')!==proof.signature||!c.verify(null,Buffer.from(proof.body),key,sig))throw fail();
   const grant=Object.freeze({valid,scope:request.hostScope});grants.set(grant,{pinDigest:request.pinDigest,method,args:fixedArgs,readAt,used:false});return grant;
  }finally{clearTimeout(timer);ctl.abort();}
 }
 const out=Object.freeze({authorize:p=>authorize(p,'readHostDevices'),authorizeCalendar:p=>authorize(p,'readHostCalendarSnapshots'),authorizePush:p=>authorize(p,'readHostPushSubscriptions'),productionEligible:false});verifiers.set(out,verificationKeyDigest);return out;
}
function consumeHostBootstrapGrant(grant,p,method){
 const g=grants.get(grant);if(!g||g.used||g.method!==method||g.pinDigest!==pinDigest(p)||grant.scope!==scopeFor(p,method,g.args)||grant.valid()!==true)throw fail();
 g.used=true;return Object.freeze({scope:grant.scope,args:g.args,readAt:g.readAt});
}
const consumeHostDeviceBootstrapGrant=(grant,p)=>consumeHostBootstrapGrant(grant,p,'readHostDevices').scope;
// Signed limits are the UTF-8 serialized complete app result row and
// JSON array, including field names, all identity/timestamp strings, JSON
// escaping and comma/bracket framing. Existing raw-field caps also apply.
// Actual transport envelope/physical meter overhead is distinct and must
// be reserved by the independent signer; this is not a billing estimate.
function rowBudget(maxRowBytes){
 let total=2,count=0;
 return row=>{
  const text=JSON.stringify(row);if(typeof text!=='string')throw fail();
  const bytes=Buffer.byteLength(text,'utf8');
  if(bytes>maxRowBytes||(total+=bytes+(count++?1:0))>16777216)throw fail();
 };
}
function stageHostDeviceRows(p,rows){
 const current=pin(p);
 if(!Array.isArray(rows)||rows.length>10000)throw fail();
 const budget=rowBudget(allowedMethods.readHostDevices.maxRowBytes);let prior=null;
 for(const r of rows){
  if(!exact(r,['id','data'])||typeof r.data!=='string'||typeof r.id!=='string'||prior!==null&&r.id<=prior)throw fail();
  if(Buffer.byteLength(r.data)>65536)throw fail();budget(r);prior=r.id;
 }
 const devices=confirmDeviceReadRows(rows);
 // Private retained device credentials are never fields on the public
 // result, never JSON/logged, never usable as room authentication.
 const snapshot=Object.freeze({status:'host_device_projection_staged',provider:current.provider,epoch:current.epoch,revision:current.revision,
  deviceCount:devices.length,authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 snapshots.set(snapshot,{pinDigest:pinDigest(current),method:'readHostDevices',devices:structuredClone(devices)});
 return snapshot;
}
function stageHostCalendarRows(p,rows,readAt){
 const current=pin(p);if(!Number.isSafeInteger(readAt)||readAt<TTL||!Array.isArray(rows)||rows.length>100)throw fail();
 const budget=rowBudget(allowedMethods.readHostCalendarSnapshots.maxRowBytes);let prior=null;const seen=new Set(),items=[];
 for(const r of rows){
  if(!exact(r,['room_key','at_ms','data'])||!hex(r.room_key)||seen.has(r.room_key)||!dec(r.at_ms)||typeof r.data!=='string')throw fail();
  const n=Number(r.at_ms),bytes=Buffer.byteLength(r.data);if(!Number.isSafeInteger(n)||n<=readAt-TTL||n>readAt+60000||bytes>512*1024||
   prior&&(n>prior.n||n===prior.n&&r.room_key<=prior.room))throw fail();
  budget(r);let data;try{data=JSON.parse(canonicalJson(r.data));}catch{throw fail();}
  if(!data||Array.isArray(data)||!Number.isSafeInteger(data.at)||data.at!==n||!Array.isArray(data.items))throw fail();
  seen.add(r.room_key);prior={n,room:r.room_key};items.push([r.room_key,data]);
 }
 const snapshot=Object.freeze({status:'host_calendar_projection_staged',provider:current.provider,epoch:current.epoch,revision:current.revision,calendarCount:items.length,
  authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 snapshots.set(snapshot,{pinDigest:pinDigest(current),method:'readHostCalendarSnapshots',calendar:structuredClone(items).reverse()});return snapshot;
}
function stageHostPushRows(p,rows,key){
 const current=pin(p);if(!hex(key))throw fail();
 const checked=confirmHostPushSubscriptionRows(rows,key);
 const budget=rowBudget(allowedMethods.readHostPushSubscriptions.maxRowBytes);
 for(const row of checked)budget(row);
 const subscriptions=checked.map(r=>({url:r.endpoint,roomKey:r.room_key,sent:JSON.parse(canonicalJson(r.sent)),keys:r.push_keys===null?null:JSON.parse(canonicalJson(r.push_keys))}));
 const snapshot=Object.freeze({status:'host_push_projection_staged',provider:current.provider,epoch:current.epoch,revision:current.revision,subscriptionCount:subscriptions.length,
  authorizationReady:false,servicesReady:false,applicationAck:false,productionEligible:false});
 snapshots.set(snapshot,{pinDigest:pinDigest(current),method:'readHostPushSubscriptions',subscriptions:structuredClone(subscriptions)});return snapshot;
}
const isHostBootstrapSnapshot=(snapshot,p,method)=>{const v=snapshots.get(snapshot);return !!v&&v.pinDigest===pinDigest(p)&&v.method===method;};
module.exports={hostDeviceScope,createHostDeviceBootstrapVerifier,consumeHostDeviceBootstrapGrant,consumeHostBootstrapGrant,stageHostCalendarRows,stageHostPushRows,isHostBootstrapSnapshot,hostDeviceBootstrapVerifierDigest:v=>verifiers.get(v)||null,stageHostDeviceRows,
 isHostDeviceSnapshot:(snapshot,p)=>isHostBootstrapSnapshot(snapshot,p,'readHostDevices')};
