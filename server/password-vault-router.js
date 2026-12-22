'use strict';
// Transport only. The relay never receives a recovery key or plaintext password.
// Endpoint proof is independent of relay authentication and verified at the target.
const id=/^[0-9a-f]{32}$/;
const challengePattern=/^[A-Za-z0-9_-]{43}$/;
const ivPattern=/^[A-Za-z0-9_-]{16}$/;
const dataPattern=/^[A-Za-z0-9_-]{22,8192}$/;
const credentialPattern=/^[A-Za-z0-9_-]{2,1366}$/;
function validOrigin(value){
  if(typeof value!=='string'||value.length>512)return false;
  try{const u=new URL(value);return u.protocol==='https:'&&u.origin===value&&!u.username&&!u.password;}catch{return false;}
}
const targets=new Set(['companion','extension']);
const operations=new Set(['enroll','reveal','change','recover','disable']);
const match=(pattern,value)=>typeof value==='string'&&pattern.test(value);
const endpoint=(room,target)=>target==='companion'?room.native:room.agent;
function createPasswordVaultRouter(send,{now=Date.now,timeout=setTimeout,clear=clearTimeout}={}){
  const result=(phone,request,target,fields)=>send(phone,{type:'password_vault_result',request,target,...fields});
  function finish(room,p,fields){
    if(room.passwordVaultPending?.get(p.target)!==p)return false;
    room.passwordVaultPending.delete(p.target);clear(p.timer);
    if(fields)result(p.phone,p.request,p.target,fields);
    return true;
  }
  function arm(room,p,ms){
    clear(p.timer);
    p.timer=timeout(()=>finish(room,p,{error:'Password request expired'}),ms);
    p.timer?.unref?.();
  }
  function handle(room,ws,role,owner,msg,rawLength,limited){
    if(msg.type!=='password_vault_request'&&msg.type!=='password_vault_result')return false;
    const {request,target,action,operation}=msg;
    if(!targets.has(target)||!match(id,request)||rawLength>12288||limited)return true;
    const current=endpoint(room,target);
    if(msg.type==='password_vault_request'){
      if(role!=='phone'||!owner||!room.phones.has(ws))return true;
      if(!['status','challenge','execute'].includes(action))return true;
      if(action!=='status'&&!operations.has(operation))return true;
      // Reject extra fields rather than risking accidental forwarding of plaintext.
      const allowed=new Set(['type','request','target','action',...(action!=='status'?['operation']:[]),...(action==='execute'?['challenge','iv','data']:[])]);
      if(Object.keys(msg).some(k=>!allowed.has(k)))return true;
      const reply=fields=>result(ws,request,target,fields);
      if(current?.readyState!==1||!current.joined){reply(action==='status'?{available:false,connected:false}:{error:'Target is offline'});return true;}
      const map=room.passwordVaultPending??=new Map();
      let p=map.get(target);
      if(action==='execute'){
        if(!p||p.phone!==ws||p.endpoint!==current||p.phase!=='ready'||p.operation!==operation
           ||p.challenge!==msg.challenge||p.expires<=now()||!match(challengePattern,msg.challenge)
           ||!match(ivPattern,msg.iv)||!match(dataPattern,msg.data)){
          reply({error:'Authentication failed'});return true;
        }
        // Serialize one execution before forwarding it; another phone cannot steal it.
        p.phase='execute';p.request=request;arm(room,p,operation==='enroll'?120000:20000);
        if(!send(current,{type:'password_vault_request',request,target,action,operation,challenge:msg.challenge,iv:msg.iv,data:msg.data}))
          finish(room,p,{error:'Target is offline'});
        return true;
      }
      if(p){reply({error:'Password request already pending'});return true;}
      if(action==='challenge'){
        const limits=room.passwordVaultRate??=new Map();
        const last=limits.get(target)||0;
        if(last&&now()-last<1200){reply({error:'Try again shortly'});return true;}
        limits.set(target,now());
      }
      p={phone:ws,endpoint:current,target,request,operation,phase:action,timer:null,expires:0};
      map.set(target,p);arm(room,p,15000);
      if(!send(current,{type:'password_vault_request',request,target,action,...(action==='challenge'?{operation}:{})}))
        finish(room,p,{error:'Target is offline'});
      return true;
    }
    const expectedRole=target==='companion'?'native':'agent';
    const p=room.passwordVaultPending?.get(target);
    if(role!==expectedRole||ws!==current||p?.endpoint!==ws||p.request!==request)return true;
    if(msg.error!==undefined){finish(room,p,{error:'Authentication failed'});return true;}
    if(p.phase==='status'){
      if(typeof msg.available!=='boolean'||msg.connected!==true){finish(room,p,{error:'Target unavailable'});return true;}
      finish(room,p,{available:msg.available,connected:true,...(typeof msg.enrolled==='boolean'?{enrolled:msg.enrolled}:{}),...(typeof msg.pairing==='boolean'?{pairing:msg.pairing}:{})});return true;
    }
    if(p.phase==='challenge'){
      if(!match(challengePattern,msg.challenge)||(msg.origin!==undefined&&!validOrigin(msg.origin))||(p.operation==='enroll'&&!validOrigin(msg.origin))||(msg.credentialId!==undefined&&!match(credentialPattern,msg.credentialId))){finish(room,p,{error:'Authentication failed'});return true;}
      const ttl=p.operation==='enroll'?120000:60000;
      p.phase='ready';p.challenge=msg.challenge;p.expires=now()+ttl;arm(room,p,ttl);
      result(p.phone,p.request,target,{challenge:p.challenge,...(msg.origin!==undefined?{origin:msg.origin}:{}),...(msg.credentialId!==undefined?{credentialId:msg.credentialId}:{})});return true;
    }
    if(p.phase==='execute'){
      if(msg.challenge!==p.challenge||!match(ivPattern,msg.iv)||!match(dataPattern,msg.data)){
        finish(room,p,{error:'Authentication failed'});return true;
      }
      finish(room,p,{challenge:p.challenge,iv:msg.iv,data:msg.data});
    }
    return true;
  }
  function disconnect(room,ws){
    for(const p of room.passwordVaultPending?.values()||[]){
      if(p.phone===ws)finish(room,p);
      else if(p.endpoint===ws)finish(room,p,{error:'Target is offline'});
    }
  }
  return {handle,disconnect};
}
module.exports={createPasswordVaultRouter};
