'use strict';
// Isolated direct-code capability. No application DB, room registry, guest
// device lookup, cloud authority, file access, calendar or queue persistence.
const crypto=require('node:crypto');
const BASIC=new Set(['get_state','play','pause','toggle','next','previous','volume','seek','skip']);
const tokenPattern=/^[A-Za-z0-9_-]{20,200}$/;
const ready=ws=>ws?.readyState===1;
const number=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
const searchId=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const searchQuery=v=>typeof v==='string'&&v.length>0&&v.length<=100&&v===v.trim()&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
function validatedSearchRows(rows){
  if(!Array.isArray(rows)||rows.length>20)return null;
  const out=[],seen=new Set(),plain=v=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f]/g,' ').trim().slice(0,160):'';
  for(const row of rows){
    if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.videoId!=='string'||!/^[A-Za-z0-9_-]{11}$/.test(row.videoId)||seen.has(row.videoId))continue;
    const title=plain(row.title);if(!title)continue;
    seen.add(row.videoId);out.push({videoId:row.videoId,title,subtitle:plain(row.subtitle)});
  }
  return out;
}
const searchRows=rows=>validatedSearchRows(rows)?.map(({title,subtitle})=>({title,subtitle}))??null;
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
  const status=(room,ws)=>send(ws,{type:'pc_status',online:ready(room.pc),wake:false,helper:false,yt:false,version:'',ago:ready(room.pc)?0:-1,why:ready(room.pc)?'':'never',degraded:true,protectedSearch:ready(room.pc)&&room.searchPeer===room.pc,protectedSearchPlay:ready(room.pc)&&room.searchPeer===room.pc&&room.searchPlayPeer===room.pc});
  const broadcast=(room,value)=>{for(const phone of room.phones)send(phone,value);};
  const notify=room=>{for(const phone of room.phones)status(room,phone);};
  // Only the current authenticated PC can produce a live state. Opening a
  // phone never replays cached playback as fresh, and reconnect bursts share
  // an existing get_state probe; the peer reports every 10 s independently.
  const requestState=(room,at)=>{
    if(!ready(room.pc)||(room.lastStateProbe!==null&&at-room.lastStateProbe<2000))return;
    if(send(room.pc,{type:'cmd',cmd:'get_state'}))room.lastStateProbe=at;
  };
  // Result selectors belong to exactly one current phone/PC pair and one
  // search. Only opaque tokens leave the relay; video IDs stay in this bounded
  // in-memory map and are consumed before the single selected action is sent.
  function clearSelection(room,phone){
    if(phone){const set=room.selections.get(phone);if(set){clearTimeout(set.timer);room.selections.delete(phone);}return;}
    for(const owner of room.selections.keys())clearSelection(room,owner);
  }
  function finishSearch(room,item,ok,rows=[]){
    if(room.search!==item)return;
    clearTimeout(item.timer);room.search=null;
    if(!room.phones.has(item.phone))return;
    clearSelection(room,item.phone);
    const play=ok&&rows.length>0&&room.pc===item.pc&&ready(item.pc)&&room.searchPlayPeer===item.pc;
    const issuedAt=now(),set=play?{request:item.request,pc:item.pc,issuedAt,expiresAt:issuedAt+30000,ids:new Map()}:null;
    const results=rows.map(({videoId,title,subtitle})=>{
      if(!set)return {title,subtitle};
      const selector=crypto.randomBytes(16).toString('hex');set.ids.set(selector,videoId);
      return {title,subtitle,selector};
    });
    if(set){room.selections.set(item.phone,set);set.timer=setTimeout(()=>{if(room.selections.get(item.phone)===set)clearSelection(room,item.phone);},30000);set.timer.unref();}
    if(!send(item.phone,{type:'protected_search_result',request:item.request,query:item.query,ok,results}))clearSelection(room,item.phone);
  }
  function finishPlay(room,item,peerReported=false){
    if(room.play!==item)return;
    clearTimeout(item.timer);room.play=null;
    // A trusted page observation is not independent proof of playback.
    if(room.phones.has(item.phone))send(item.phone,{type:'protected_search_play_result',request:item.request,selectionId:item.selectionId,status:'unconfirmed',peerReported});
  }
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
    let authenticated=false,room=null,closed=false,window=now(),calls=0;const seenReceipts=new Map(),seenSearch=new Map(),seenPlay=new Map();
    const nonce=crypto.randomBytes(16).toString('hex');
    const releasePending=()=>{const n=(ipPending.get(ip)||1)-1;if(n<=0)ipPending.delete(ip);else ipPending.set(ip,n);};
    const authTimer=setTimeout(()=>ws.close(4003,'code required'),8000);authTimer.unref();
    ws.on('error',()=>{});
    ws.on('ping',()=>observeTraffic(role,authenticated,'ping'));
    ws.on('pong',()=>{observeTraffic(role,authenticated,'pong');ws.isAlive=true;if(authenticated)onActivity();});
    ws.on('close',()=>{
      if(closed)return;closed=true;clients.delete(ws);clearTimeout(authTimer);if(!authenticated)releasePending();
      if(!room)return;
      if(room.pc===ws){room.pc=null;room.lastStateProbe=null;room.searchPeer=null;room.searchPlayPeer=null;clearSelection(room);if(room.search)finishSearch(room,room.search,false);if(room.play)finishPlay(room,room.play);notify(room);}
      room.phones.delete(ws);clearSelection(room,ws);if(room.search?.phone===ws)finishSearch(room,room.search,false);if(room.play?.phone===ws)finishPlay(room,room.play);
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
        room=existing||{pc:null,phones:new Set(),lastStateProbe:null,stateReported:false,searchPeer:null,searchPlayPeer:null,search:null,lastSearchAt:null,selections:new Map(),play:null};rooms.set(token,room);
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
      // Read-only live search has a dedicated protocol, never the old broadcast
      // search/results path. No query or result reaches logs, the DB or a cache.
      if(msg.type==='protected_search_capability'){
        if(role==='pc'&&room.pc===ws&&Object.keys(msg).length===2&&typeof msg.available==='boolean'){
          const peer=msg.available?ws:null;
          if(room.searchPeer!==peer){room.searchPeer=peer;if(!peer){room.searchPlayPeer=null;clearSelection(room);if(room.search)finishSearch(room,room.search,false);if(room.play)finishPlay(room,room.play);}notify(room);}
        }
        return;
      }
      if(msg.type==='protected_search_play_capability'){
        if(role==='pc'&&room.pc===ws&&Object.keys(msg).length===2&&typeof msg.available==='boolean'){
          const peer=msg.available&&room.searchPeer===ws?ws:null;
          if(room.searchPlayPeer!==peer){room.searchPlayPeer=peer;if(!peer){clearSelection(room);if(room.play)finishPlay(room,room.play);}notify(room);}
        }
        return;
      }
      if(msg.type==='protected_search_request'){
        if(role!=='phone'||!room.phones.has(ws)||Object.keys(msg).length!==4||
          !searchId(msg.request)||!searchQuery(msg.query)||!number(msg.expiresAt,at,at+20000))return;
        for(const [id,until] of seenSearch)if(until<at)seenSearch.delete(id);
        if(seenSearch.has(msg.request)||seenSearch.size>=128)return;
        seenSearch.set(msg.request,msg.expiresAt);clearSelection(room,ws);
        const reject=()=>send(ws,{type:'protected_search_result',request:msg.request,query:msg.query,ok:false,results:[]});
        if(!ready(room.pc)||room.searchPeer!==room.pc||room.search||
          room.lastSearchAt!==null&&at-room.lastSearchAt<2000){reject();return;}
        const item={phone:ws,pc:room.pc,request:msg.request,query:msg.query,expiresAt:msg.expiresAt,id:crypto.randomBytes(16).toString('hex')};
        room.lastSearchAt=at;room.search=item;
        item.timer=setTimeout(()=>finishSearch(room,item,false),Math.max(1,msg.expiresAt-at));item.timer.unref();
        if(!send(item.pc,{type:'protected_search_request',id:item.id,query:item.query,expiresAt:item.expiresAt}))finishSearch(room,item,false);
        return;
      }
      if(msg.type==='protected_search_result'){
        const item=room.search;
        if(role!=='pc'||room.pc!==ws||room.searchPeer!==ws||!item||item.pc!==ws||
          Object.keys(msg).length!==5||msg.id!==item.id||msg.query!==item.query||typeof msg.ok!=='boolean')return;
        if(at>item.expiresAt){finishSearch(room,item,false);return;}
        const rows=validatedSearchRows(msg.results);
        finishSearch(room,item,msg.ok===true&&rows!==null,msg.ok===true&&rows!==null?rows:[]);
        return;
      }
      if(msg.type==='protected_search_play'){
        if(role!=='phone'||!room.phones.has(ws)||Object.keys(msg).length!==5||
          !searchId(msg.request)||!searchId(msg.selector)||!searchId(msg.selectionId)||!number(msg.expiresAt,at,at+20000))return;
        // A repeated selection ID after a possibly delivered request must not
        // generate a misleading not_sent result for that original request.
        for(const [id,until] of seenPlay)if(until<at)seenPlay.delete(id);
        if(seenPlay.has(msg.selectionId)||seenPlay.size>=128)return;
        seenPlay.set(msg.selectionId,msg.expiresAt);
        const reject=()=>send(ws,{type:'protected_search_play_result',request:msg.request,selectionId:msg.selectionId,status:'not_sent',peerReported:false});
        const set=room.selections.get(ws);
        if(!set||set.request!==msg.request||set.pc!==room.pc||room.searchPlayPeer!==room.pc||room.searchPeer!==room.pc||
          !ready(room.pc)||at<set.issuedAt||at>set.expiresAt||room.play||!set.ids.has(msg.selector)){reject();return;}
        const videoId=set.ids.get(msg.selector),expiresAt=Math.min(set.expiresAt,msg.expiresAt);
        clearSelection(room,ws); // Consume before forwarding, never restore on ambiguous delivery.
        const item={phone:ws,pc:room.pc,id:crypto.randomBytes(16).toString('hex'),request:msg.request,selectionId:msg.selectionId,videoId,expiresAt};
        room.play=item;item.timer=setTimeout(()=>finishPlay(room,item),Math.max(1,expiresAt-at));item.timer.unref();
        if(!send(item.pc,{type:'protected_search_play',id:item.id,videoId:item.videoId,expiresAt}))finishPlay(room,item);
        return;
      }
      if(msg.type==='protected_search_play_result'){
        const item=room.play;
        if(role!=='pc'||room.pc!==ws||room.searchPlayPeer!==ws||!item||item.pc!==ws||Object.keys(msg).length!==4||
          msg.id!==item.id||msg.videoId!==item.videoId||typeof msg.observed!=='boolean')return;
        finishPlay(room,item,at<=item.expiresAt&&msg.observed===true);return;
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
    for(const room of rooms.values()){clearSelection(room);if(room.search)finishSearch(room,room.search,false);if(room.play)finishPlay(room,room.play);}
    for(const ws of clients)try{ws.close(1012,'relay recovered');}catch{}
    rooms.clear();
  }
  return {enabled,canAccept,attach,closeAll,active:()=>clients.size>0};
}
module.exports={createDegradedPlayback,command,stateOf,searchRows};
