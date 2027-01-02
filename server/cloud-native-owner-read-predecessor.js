'use strict';
// Private retained read-only predecessor data, never public AI content,
// link token, relay-global history or user/socket-visible credentials.
const {canonicalJson}=require('./cloud-portable');
const {canonicalShareHistoryParts}=require('./cloud-app-ops');
const {relayStartIdentity,confirmRelayStart}=require('./cloud-batch-ops');
const fail=()=>Error('Independent owner predecessor unconfirmed');
const hex=(x,n)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/.test(x);
const dec=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const snapshots=new WeakMap();
function shareIntent(v){
 if(!exact(v,['shareId','configVersion'])||!hex(v.shareId,32)||!hex(v.configVersion,32))throw fail();
 return Object.freeze({shareId:v.shareId,configVersion:v.configVersion});
}
function relayPin(v){
 if(!exact(v,['roomScope','boot','started','minObserved'])||!hex(v.roomScope,64)||!dec(v.started)||!dec(v.minObserved)||BigInt(v.minObserved)<BigInt(v.started))throw fail();
 relayStartIdentity(v.boot,v.started);return Object.freeze({...v});
}
function stageSharePredecessor(room,intent,row){
 const i=shareIntent(intent);
 if(!hex(room,64)||!exact(row,['config','history','synced'])||typeof row.config!=='string'||typeof row.history!=='string'||(row.synced!==null&&!dec(row.synced))||
  Buffer.byteLength(row.config)>32768||Buffer.byteLength(row.history)>512*1024||Buffer.byteLength(JSON.stringify(row))>1024*1024)throw fail();
 let cfg,history;
 try{
  cfg=JSON.parse(canonicalJson(row.config));history=canonicalShareHistoryParts(row.history);
  if(!cfg||Array.isArray(cfg)||cfg.source!==i.shareId||cfg.configVersion!==i.configVersion||!['document','schedule'].includes(cfg.mode)||
   !Number.isInteger(cfg.retainRevisions)||cfg.retainRevisions<1||cfg.retainRevisions>8||history.length>cfg.retainRevisions)throw fail();
  let previous=null;
  for(const raw of history){
   const x=JSON.parse(raw);
   if(!x||typeof x!=='object'||!Number.isSafeInteger(x.revision)||x.revision<=0||previous!==null&&x.revision>=previous||
    !hex(x.checksum,64)||!x.content||Array.isArray(x.content))throw fail();
   // Existing publication is responsible for consent/projection. Never
   // render, return, or re-project retained content here.
   if(cfg.mode==='schedule'&&(!Array.isArray(x.content.shifts)||Object.hasOwn(x.content,'paragraphs'))||
      cfg.mode==='document'&&(!Array.isArray(x.content.paragraphs)||Object.hasOwn(x.content,'shifts')))throw fail();
   previous=x.revision;
  }
 }catch{throw fail();}
 const result=Object.freeze({status:'share_predecessor_staged',applicationAck:false,productionEligible:false});
 snapshots.set(result,{kind:'share',room,intent:i,config:row.config,history:row.history,synced:row.synced});return result;
}
function stageRelayPredecessor(room,expected,rows){
 const r=relayPin(expected);if(room!==r.roomScope)throw fail();
 const actual=confirmRelayStart(rows,r.boot,r.started);
 if(BigInt(actual.observed_ms)<BigInt(r.minObserved)||Buffer.byteLength(JSON.stringify(actual))>4096)throw fail();
 const result=Object.freeze({status:'relay_session_predecessor_staged',applicationAck:false,productionEligible:false});
 snapshots.set(result,{kind:'relay',room,pin:r,row:actual});return result;
}
const isOwnerPredecessor=(value,room,kind)=>{const x=snapshots.get(value);return !!x&&x.room===room&&x.kind===kind;};
module.exports={shareIntent,relayPin,stageSharePredecessor,stageRelayPredecessor,isOwnerPredecessor};
