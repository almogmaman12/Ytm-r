import {ECDH} from 'node:crypto';
// Isolated host admission fixture only. The legacy server does not import this.
// A generation is an opaque identity minted by the already-verified runtime,
// not an owner/epoch string or anything supplied by an external client.
// Keep auth decisions in the existing trusted authorizer. The snapshot is
// private bootstrap state, not a credential, permission grant or public API.
const fail=()=>Error('Portable host unavailable');
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const id=v=>typeof v==='string'&&/^[0-9a-f]{16}$/.test(v);
const scope=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
function freeze(value){
  if(value&&typeof value==='object'){
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }
  return value;
}
function unique(list,key,check,limit){
  if(!Array.isArray(list)||list.length>limit)throw fail();
  const seen=new Set();
  for(const row of list){if(!check(row)||seen.has(key(row)))throw fail();seen.add(key(row));}
}
// Read-only bootstrap loader supplies a complete finite snapshot. Fail closed
// on incomplete or malformed state rather than treating it as an empty store.
function validEndpoint(value){
  if(typeof value!=='string'||value.length>500)return false;
  try{const u=new URL(value);if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.search)return false;
    if(u.hostname==='fcm.googleapis.com')return /^\/fcm\/send\/[A-Za-z0-9_:-]+$/.test(u.pathname);
    if(u.hostname==='updates.push.services.mozilla.com')return /^\/wpush\/v[12]\/[A-Za-z0-9_-]+$/.test(u.pathname);
    return u.hostname==='web.push.apple.com'&&/^\/[A-Za-z0-9_./-]+$/.test(u.pathname);
  }catch{return false;}
}
function validPushKeys(keys){
  if(keys===null)return true;
  if(!isObject(keys)||typeof keys.p256dh!=='string'||typeof keys.auth!=='string'||
    !/^[A-Za-z0-9_-]{87}$/.test(keys.p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(keys.auth))return false;
  try{const p=Buffer.from(keys.p256dh,'base64url'),a=Buffer.from(keys.auth,'base64url');
    if(p.length!==65||p[0]!==4||a.length!==16||p.toString('base64url')!==keys.p256dh||a.toString('base64url')!==keys.auth)return false;
    ECDH.convertKey(p,'prime256v1',undefined,undefined,'uncompressed');return true;
  }catch{return false;}
}
function validSent(value){
  return isObject(value)&&Object.keys(value).length<=10000&&Object.entries(value).every(([key,at])=>scope(key)&&Number.isSafeInteger(at)&&at>0);
}
function snapshot(value){
  if(!isObject(value)||Buffer.byteLength(JSON.stringify(value))>16*1024*1024)throw fail();
  const v=structuredClone(value);
  unique(v.devices,d=>d.id,d=>isObject(d)&&id(d.id)&&scope(d.hash)&&typeof d.token==='string'&&
    /^[A-Za-z0-9_-]{20,200}$/.test(d.token)&&Number.isFinite(d.created)&&Number.isFinite(d.lastSeen),10000);
  unique(v.calendar,r=>r[0],r=>Array.isArray(r)&&r.length===2&&scope(r[0])&&isObject(r[1])&&
    Number.isFinite(r[1].at)&&r[1].at>0&&Array.isArray(r[1].items)&&r[1].items.length<=80,100);
  unique(v.subscriptions,r=>r.url,r=>isObject(r)&&validEndpoint(r.url)&&
    scope(r.roomKey)&&validSent(r.sent)&&validPushKeys(r.keys),1000);
  return freeze({devices:v.devices,calendar:v.calendar,subscriptions:v.subscriptions});
}
// runtime contract: isolated hostBootstrap() returns a generation-bound
// private snapshot ONLY after fresh final proof; withHostScope() enters that
// exact generation and awaits all named ops and final proof; matchesGeneration
// is only an additional synchronous local invalidation check; the runtime
// notifies observers before discarding a valid generation.
export function createPortableHost({runtime,closeSocket,send,maxSessions=256}={}){
  if(runtime?.productionEligible!==false||!['hostBootstrap','withHostScope','matchesGeneration','onHostInvalidated'].every(k=>typeof runtime[k]==='function')||
    typeof closeSocket!=='function'||typeof send!=='function'||!Number.isSafeInteger(maxSessions)||maxSessions<1||maxSessions>10000)throw fail();
  let active=null,attempt=0,closed=false;
  const sessions=new Map(),bySocket=new Map(),pending=new Map();
  function disconnect(socket){try{closeSocket(socket,1013,'authorization unavailable');}catch{}}
  function release(ticket,disconnectSocket=true){
    const entry=sessions.get(ticket);
    if(!entry)return;
    sessions.delete(ticket);if(bySocket.get(entry.socket)===ticket)bySocket.delete(entry.socket);
    if(disconnectSocket)disconnect(entry.socket);
  }
  // Drop all sensitive publication and outstanding identity mappings BEFORE
  // invoking external close callbacks (which may re-enter this object).
  function invalidate(){
    const request=++attempt;active=null;
    const sockets=new Set([...bySocket.keys(),...pending.keys()]);
    sessions.clear();bySocket.clear();pending.clear();
    for(const socket of sockets)disconnect(socket);
    return request;
  }
  const unsubscribe=runtime.onHostInvalidated(generation=>{
    if(active?.generation===generation)invalidate();
  });
  if(typeof unsubscribe!=='function')throw fail();
  function current(entry){
    if(closed||!entry||active!==entry)return false;
    try{if(runtime.matchesGeneration(entry.generation)===true)return true;}catch{}
    if(active===entry)invalidate();return false;
  }
  function alive(ticket,bound){
    return current(bound?.entry)&&sessions.get(ticket)===bound&&bySocket.get(bound.socket)===ticket;
  }
  async function refresh(pushKeyId){
    if(closed||!scope(pushKeyId))throw fail();
    // A retry never merges cached identity or subscription state, even in
    // the same epoch. A caller must stop normal admission before refreshing.
    const request=invalidate();
    try{
      const loaded=await runtime.hostBootstrap(pushKeyId);
      if(closed||request!==attempt||!loaded||runtime.matchesGeneration(loaded.generation)!==true)throw fail();
      const data=snapshot(loaded.snapshot);
      if(closed||request!==attempt||runtime.matchesGeneration(loaded.generation)!==true)throw fail();
      active=Object.freeze({generation:loaded.generation,data});
      return true;
    }catch{
      if(request===attempt)invalidate();
      return false;
    }
  }
  async function admit(socket,{authenticate,authorize}={}){
    const entry=active;
    if(!socket||typeof authenticate!=='function'||typeof authorize!=='function'||!current(entry)||
      bySocket.has(socket)||pending.has(socket)||sessions.size+pending.size>=maxSessions)return null;
    const admission={entry};pending.set(socket,admission);
    try{
      const pendingHere=()=>current(entry)&&pending.get(socket)===admission&&!bySocket.has(socket);
      const allowed=await runtime.withHostScope(entry.generation,async services=>{
        if(!pendingHere()||(await authenticate(services))!==true||!pendingHere())return false;
        return (await authorize(services))===true&&pendingHere();
      });
      if(allowed!==true||!current(entry)||pending.get(socket)!==admission||bySocket.has(socket))return null;
      const ticket=Object.freeze({});
      sessions.set(ticket,{entry,socket,authorize});bySocket.set(socket,ticket);
      return ticket;
    }catch{
      if(active===entry)invalidate();
      return null;
    }finally{
      // A concurrently invalidated or replaced admission cannot close a newer
      // session for the same socket object. The invalidation already closed it.
      if(pending.get(socket)===admission){
        pending.delete(socket);
        if(!bySocket.has(socket))disconnect(socket);
      }
    }
  }
  // Trusted handlers stage data only. They may perform supported named DB
  // operations, but MUST NOT send frames, publish host state, or invoke push
  // delivery directly in work(). Those effects belong outside this fixture.
  // A failed final proof may mean a mutation committed: never replay it.
  async function sendVerified(ticket,work){
    const bound=sessions.get(ticket);
    if(typeof work!=='function'||!alive(ticket,bound))return false;
    try{
      const result=await runtime.withHostScope(bound.entry.generation,async services=>{
        if(!alive(ticket,bound)||(await bound.authorize(services))!==true||!alive(ticket,bound))return {allowed:false};
        const payload=await work(services);
        if(!alive(ticket,bound)||(await bound.authorize(services))!==true)return {allowed:false};
        return {allowed:true,payload};
      });
      if(!alive(ticket,bound))return false;
      if(result?.allowed!==true){release(ticket);return false;}
      // Synchronize the final local generation/session check and one delivery
      // in the same turn. This is not a distributed proof-and-send transaction.
      if(send(bound.socket,result.payload)!==true){release(ticket);return false;}
      return true;
    }catch{
      if(active===bound.entry)invalidate();
      return false;
    }
  }
  function status(){
    if(!current(active))return Object.freeze({status:'protected',productionEligible:false});
    const {data}=active;
    return Object.freeze({status:'verified_fixture',productionEligible:false,devices:data.devices.length,
      calendar:data.calendar.length,subscriptions:data.subscriptions.length,sessions:sessions.size});
  }
  function removeSocket(socket){
    pending.delete(socket);
    const ticket=bySocket.get(socket);if(ticket)release(ticket,false);
  }
  function close(){if(closed)return;closed=true;invalidate();unsubscribe();}
  // No public getters for snapshots or credentials. A future host must
  // explicitly bind per-room cache views after its existing auth checks.
  return Object.freeze({productionEligible:false,refresh,admit,sendVerified,
    remove:ticket=>release(ticket,false),removeSocket,invalidate,status,close});
}
