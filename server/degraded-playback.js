'use strict';
// Isolated direct-code capability. No application DB, room registry, guest
// device lookup, cloud authority, file access, calendar or queue persistence.
const crypto=require('node:crypto');
const BASIC=new Set(['get_state','play','pause','toggle','next','previous','volume','seek','skip']);
const tokenPattern=/^[A-Za-z0-9_-]{20,200}$/;
const ready=ws=>ws?.readyState===1;
const number=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
const safeArt=value=>{try{const u=new URL(value);if(u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=500)return u.href;}catch{}return '';};
function command(msg){
  if(!msg||msg.type!=='cmd'||!BASIC.has(msg.cmd))return null;
  const out={type:'cmd',cmd:msg.cmd};
  if(msg.cmd==='volume'){if(!number(msg.value,0,100))return null;out.value=msg.value;}
  if(msg.cmd==='seek'){if(!number(msg.value,0,86400))return null;out.value=msg.value;}
  if(msg.cmd==='skip'){if(!number(msg.value,-120,120))return null;out.value=Math.round(msg.value);}
  return out;
}
function stateOf(s){
  if(!s||typeof s!=='object'||Array.isArray(s))return null;
  const text=x=>typeof x==='string'?x.slice(0,300):'';
  return {title:text(s.title),artist:text(s.artist),videoId:typeof s.videoId==='string'&&/^[A-Za-z0-9_-]{11}$/.test(s.videoId)?s.videoId:'',
    playing:s.playing===true,volume:number(s.volume,0,100)?s.volume:null,position:number(s.position,0,86400)?s.position:null,
    duration:number(s.duration,0,86400)?s.duration:null,art:safeArt(s.art),site:s.site==='yt'?'yt':'ytm',like:'',repeat:'none',shuffle:null,boost:100,speed:1};
}
function createDegradedPlayback({ownerCode,pcCode,proofOk,isBlocked=()=>false,noteBadCode=()=>{},now=Date.now,onActivity=()=>{},observeTraffic=()=>{},log=()=>{}}){
  const rooms=new Map(),clients=new Set(),pending=new Map(),ipPending=new Map();
  let closing=false,attemptWindow=now(),attempts=0;
  const enabled=()=>typeof ownerCode()==='string'&&ownerCode().length>=8&&typeof pcCode()==='string'&&pcCode().length>=8&&ownerCode()!==pcCode();
  const send=(ws,value)=>{if(!ready(ws)||ws.bufferedAmount>65536)return false;try{ws.send(JSON.stringify(value));return true;}catch{return false;}};
  const status=(room,ws)=>send(ws,{type:'pc_status',online:ready(room.pc),wake:false,helper:false,yt:false,version:'',ago:ready(room.pc)?0:-1,why:ready(room.pc)?'':'never',degraded:true});
  const broadcast=(room,value)=>{for(const phone of room.phones)send(phone,value);};
  const notify=room=>{for(const phone of room.phones)status(room,phone);};
  // Only the current authenticated PC can produce a live state. Opening a
  // phone never replays cached playback as fresh, and reconnect bursts share
  // an existing get_state probe; the peer reports every 10 s independently.
  const requestState=(room,at)=>{
    if(!ready(room.pc)||(room.lastStateProbe!==null&&at-room.lastStateProbe<2000))return;
    if(send(room.pc,{type:'cmd',cmd:'get_state'}))room.lastStateProbe=at;
  };
  function canAccept(token,role,ip){
    if(now()-attemptWindow>=60000){attemptWindow=now();attempts=0;}
    return attempts<120&&!closing&&enabled()&&tokenPattern.test(token)&&['pc','phone'].includes(role)&&!isBlocked(ip)&&clients.size<32&&(ipPending.get(ip)||0)<4;
  }
  function finish(id,result){
    const item=pending.get(id);if(!item)return;
    pending.delete(id);clearTimeout(item.timer);send(item.phone,{type:'command_receipt',request:item.request,status:result});
  }
  function attach(ws,{token,role,ip}){
    if(!canAccept(token,role,ip)){ws.close(1013,'protected playback unavailable');return;}
    attempts++;clients.add(ws);ipPending.set(ip,(ipPending.get(ip)||0)+1);ws.isAlive=true;
    let authenticated=false,room=null,closed=false,window=now(),calls=0;const seenReceipts=new Map();
    const nonce=crypto.randomBytes(16).toString('hex');
    const releasePending=()=>{const n=(ipPending.get(ip)||1)-1;if(n<=0)ipPending.delete(ip);else ipPending.set(ip,n);};
    const authTimer=setTimeout(()=>ws.close(4003,'code required'),8000);authTimer.unref();
    ws.on('error',()=>{});
    ws.on('ping',()=>observeTraffic(role,authenticated,'ping'));
    ws.on('pong',()=>{observeTraffic(role,authenticated,'pong');ws.isAlive=true;if(authenticated)onActivity();});
    ws.on('close',()=>{
      if(closed)return;closed=true;clients.delete(ws);clearTimeout(authTimer);if(!authenticated)releasePending();
      if(!room)return;
      if(room.pc===ws){room.pc=null;room.lastStateProbe=null;notify(room);}
      room.phones.delete(ws);
      for(const [id,p] of pending){if(p.pc===ws||p.phone===ws)finish(id,'unknown');}
      if(!room.pc&&!room.phones.size)rooms.delete(token);
    });
    send(ws,{type:'challenge',nonce});
    ws.on('message',raw=>{
      if(closing||closed||!ready(ws))return;
      const at=now();if(at-window>=1000){window=at;calls=0;}
      if(++calls>(role==='phone'?10:50)||raw.length>(role==='phone'?1024:65536)){observeTraffic(role,authenticated,null);return;}
      let msg;try{msg=JSON.parse(String(raw));}catch{observeTraffic(role,authenticated,null);return;}
      observeTraffic(role,authenticated,msg?.type);
      if(!msg||typeof msg!=='object'||Array.isArray(msg))return;
      if(!authenticated){
        if(msg.type!=='auth')return;
        if(isBlocked(ip)||!enabled()||typeof msg.proof!=='string'||!proofOk(role==='phone'?ownerCode():pcCode(),token,role,nonce,msg.proof)){
          noteBadCode(ip);ws.close(4003,'wrong code');return;
        }
        const existing=rooms.get(token);
        if((!existing&&rooms.size>=8)||(existing&&role==='phone'&&existing.phones.size>=4)||(existing&&role==='pc'&&ready(existing.pc))){
          ws.close(1013,'protected room unavailable');return;
        }
        clearTimeout(authTimer);releasePending();authenticated=true;
        room=existing||{pc:null,phones:new Set(),lastStateProbe:null,stateReported:false};rooms.set(token,room);
        if(role==='pc')room.pc=ws;else room.phones.add(ws);
        log('Protected playback authenticated:',role,'both connected',!!room.pc&&room.phones.size>0);onActivity();
        send(ws,{type:'authed',serverTime:at,guarded:false,calendar:false,degraded:true});
        if(role==='pc'){room.lastStateProbe=null;notify(room);requestState(room,at);}
        else{status(room,ws);requestState(room,at);}
        return;
      }
      if(!enabled()){ws.close(1013,'protected playback unavailable');return;}
      if(msg.type==='ping'){send(ws,{type:'pong'});return;}
      // Direct owner only: report the existing room's music socket boolean,
      // never probe the player, helper or Companion, request DB initialization,
      // or disclose data from another room. No legacy response fallback.
      if(role==='phone'&&room.phones.has(ws)&&msg.type==='cmd'&&msg.cmd==='connection_check'){
        const v=msg.value;
        if(Object.keys(msg).length!==4||!['type','cmd','value','expiresAt'].every(k=>Object.hasOwn(msg,k))||
          !number(msg.expiresAt,at,at+20000)||!v||typeof v!=='object'||Array.isArray(v)||
          Object.keys(v).length!==1||typeof v.request!=='string'||!/^[A-Za-z0-9_-]{1,32}$/.test(v.request))return;
        send(ws,{type:'connection_check',request:v.request,stage:'protected_snapshot',pc:ready(room.pc)});
        return;
      }
      onActivity();
      if(role==='pc'){
        if(room.pc!==ws)return;
        if(msg.type==='state'){const state=stateOf(msg.state);if(state){broadcast(room,{type:'state',state});if(room.phones.size&&!room.stateReported){room.stateReported=true;log('Protected playback live state delivered');}}}
        if(msg.type==='command_receipt'&&typeof msg.id==='string'){
          const item=pending.get(msg.id);if(item&&item.pc===ws&&item.room===room){finish(msg.id,msg.expired===true?'expired':'received');if(msg.expired!==true)log('Protected playback command acknowledged');}
        }
        return;
      }
      if(!room.phones.has(ws))return;
      const request=typeof msg.receipt==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(msg.receipt)?msg.receipt:null;
      const reply=result=>{if(request)send(ws,{type:'command_receipt',request,status:result});};
      if(Object.hasOwn(msg,'receipt')&&!request)return;
      if(Object.hasOwn(msg,'expiresAt')&&!number(msg.expiresAt,at,at+20000))return reply('expired');
      const out=command(msg);
      if(!out){
        // A configured owner may see the protected-mode explanation, never a
        // synthesized successful reply to a blocked privileged operation.
        reply('not_sent');return;
      }
      if(!ready(room.pc))return reply('not_sent');
      if(!request){send(room.pc,out);return;}
      if(!number(msg.expiresAt,at,at+20000))return reply('expired');
      for(const [id,expiry] of seenReceipts)if(expiry<at)seenReceipts.delete(id);
      if(seenReceipts.has(request))return reply('unknown');
      if(seenReceipts.size>=256||pending.size>=128)return reply('not_sent');
      seenReceipts.set(request,msg.expiresAt);
      const id=crypto.randomBytes(16).toString('hex'),pc=room.pc;
      const receiptTimer=setTimeout(()=>finish(id,'unknown'),5000);receiptTimer.unref();
      pending.set(id,{phone:ws,request,pc,room,timer:receiptTimer});
      if(!send(pc,{...out,receipt:id,expiresAt:msg.expiresAt}))finish(id,'not_sent');
    });
  }
  function closeAll(){
    closing=true;
    for(const [id] of pending)finish(id,'unknown');
    for(const ws of clients)try{ws.close(1012,'relay recovered');}catch{}
    rooms.clear();
  }
  return {enabled,canAccept,attach,closeAll,active:()=>clients.size>0};
}
module.exports={createDegradedPlayback,command,stateOf};
