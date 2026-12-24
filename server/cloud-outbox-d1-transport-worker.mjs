// TEST ONLY. No hosting, routes, production bindings or auto-provisioning.
// Importing this module does not make provider calls.
import adapter from './cloud-outbox-d1-transport-store.cjs';
const {d1OutboxStore,stable}=adapter;
const PATH='/v1/outbox-fixture',DOMAIN='ytmr-d1-outbox-transport-v1';
const MAX_BODY=8192,MAX_SKEW=90000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const audiencePattern=/^[a-z0-9-]{8,64}$/;
const states=new Set(['conflict','revoked','expired','applied','uncertain']);
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
const unhex=v=>Uint8Array.from(v.match(/../g),b=>parseInt(b,16));
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}});
function exactly(obj,fields){return obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===fields.length&&fields.every(k=>Object.hasOwn(obj,k));}
const id=v=>typeof v==='string'&&UUID.test(v);
const cipher=v=>typeof v==='string'&&v.length>=1&&v.length<=4096&&/^[A-Za-z0-9+/]+={0,2}$/.test(v);
const natural=v=>Number.isSafeInteger(v)&&v>=0;
async function bytes(request){
  const size=request.headers.get('content-length');
  if(size!==null&&(!/^\d{1,5}$/.test(size)||Number(size)>MAX_BODY)||!request.body)throw Error();
  const reader=request.body.getReader();let total=0;const parts=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BODY){await reader.cancel();throw Error();}parts.push(value);}}
  finally{reader.releaseLock();}
  const result=new Uint8Array(total);let offset=0;for(const p of parts){result.set(p,offset);offset+=p.byteLength;}return result;
}
const canonical=(audience,generation,stamp,nonce,digest)=>[DOMAIN,audience,generation,'POST',PATH,stamp,nonce,digest].join('\n');
async function auth(request,env,now){
  if(env?.OUTBOX_FIXTURE_ENABLED!=='true'||!audiencePattern.test(env.OUTBOX_FIXTURE_AUDIENCE||'')||
    !HEX.test(env.OUTBOX_FIXTURE_KEY||'')||!HEX.test(env.OUTBOX_FIXTURE_GENERATION||''))return null;
  const stamp=request.headers.get('x-ytmr-timestamp'),nonce=request.headers.get('x-ytmr-nonce'),signature=request.headers.get('x-ytmr-signature');
  if(!/^\d{13}$/.test(stamp||'')||Math.abs(now-Number(stamp))>MAX_SKEW||!HEX.test(nonce||'')||!HEX.test(signature||''))return null;
  const body=await bytes(request),digest=hex(await crypto.subtle.digest('SHA-256',body));
  const key=await crypto.subtle.importKey('raw',unhex(env.OUTBOX_FIXTURE_KEY),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('HMAC',key,unhex(signature),encoder.encode(canonical(env.OUTBOX_FIXTURE_AUDIENCE,env.OUTBOX_FIXTURE_GENERATION,stamp,nonce,digest))))return null;
  return {nonce,body:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body))};
}
function command(body,now){
  if(!body||body.version!==1||typeof body.op!=='string')return null;
  switch(body.op){
    case 'status':return exactly(body,['version','op'])?body:null;
    case 'get':return exactly(body,['version','op','id'])&&id(body.id)?body:null;
    case 'putIfAbsent':return exactly(body,['version','op','row','capacity'])&&
      exactly(body.row,['id','expiresAt','ciphertext'])&&id(body.row.id)&&cipher(body.row.ciphertext)&&natural(body.row.expiresAt)&&
      body.row.expiresAt>now&&body.row.expiresAt<=now+16*60000&&Number.isSafeInteger(body.capacity)&&body.capacity>=1&&body.capacity<=128?body:null;
    case 'claim':return exactly(body,['version','op','id','ciphertext','at'])&&id(body.id)&&cipher(body.ciphertext)&&natural(body.at)&&Math.abs(now-body.at)<=MAX_SKEW?body:null;
    case 'revoke':return exactly(body,['version','op','id','ciphertext'])&&id(body.id)&&cipher(body.ciphertext)?body:null;
    case 'settle':case 'acknowledge':return exactly(body,['version','op','id','ciphertext','status'])&&id(body.id)&&cipher(body.ciphertext)&&states.has(body.status)&&
      (body.op!=='acknowledge'||['conflict','revoked','expired'].includes(body.status))?body:null;
    default:return null;
  }
}
async function batch(binding,statements){
  const s=binding.withSession('first-primary');
  const result=await s.batch(statements.map(([sql,args])=>s.prepare(sql).bind(...args)));
  if(!Array.isArray(result)||result.length!==statements.length||result.some(r=>r?.success!==true||!Array.isArray(r.results)))throw Error();
  return result.map(r=>r.results);
}
async function admit(binding,generation,nonce,now){
  // Every mutation repeats the exact dedicated-schema and generation guard.
  // The nonce is durably spent before dispatch. A lost response never retries.
  // Signed requests have a 90-second lifetime; cleanup only affects synthetic
  // nonces older than one hour. No pending queue payload has a TTL.
  const [,claimed]=await batch(binding,[
    [`DELETE FROM outbox_requests WHERE nonce IN(SELECT nonce FROM outbox_requests WHERE accepted<? LIMIT 32)
      AND ${stable}`,[now-3600000,generation]],
    [`INSERT OR IGNORE INTO outbox_requests(nonce,accepted)
      SELECT ?,? WHERE ${stable}
      AND (SELECT count(*) FROM outbox_requests WHERE accepted>=?)<8
      AND (SELECT count(*) FROM outbox_requests WHERE accepted>=?)<32
      AND (SELECT count(*) FROM outbox_requests)<64 RETURNING nonce`,
      [nonce,now,generation,now-60000,now-3600000]]
  ]);
  return claimed.length===1&&claimed[0].nonce===nonce;
}
async function status(binding,generation){
  const [identity,rows]=await batch(binding,[[`SELECT CASE WHEN ${stable} THEN 1 ELSE 0 END AS allowed`,[generation]],[`SELECT COUNT(*) AS total,
    COUNT(CASE WHEN status='queued' THEN 1 END) AS queued,
    COUNT(CASE WHEN status IN ('dispatching','uncertain') THEN 1 END) AS uncertain,
    COUNT(CASE WHEN status IN ('conflict','revoked','expired') THEN 1 END) AS unresolved,
    COUNT(CASE WHEN status='applied' THEN 1 END) AS applied
    FROM outbox_operations WHERE ${stable}`,[generation]]]);
  if(rows.length!==1||!['total','queued','uncertain','unresolved','applied'].every(k=>natural(rows[0][k])&&rows[0][k]<=256)||
    rows[0].total!==rows[0].queued+rows[0].uncertain+rows[0].unresolved+rows[0].applied||
    rows[0].applied>128||rows[0].queued+rows[0].uncertain+rows[0].unresolved>128)throw Error();
  // Aggregate read must not silently return zero for a changed/missing marker.
  if(identity.length!==1||identity[0].allowed!==1)throw Error();
  return rows[0];
}
function createFixture(clock=Date.now){
  return {async fetch(request,env){
    const url=new URL(request.url);
    if(url.protocol!=='https:'||url.pathname!==PATH||url.search||request.method!=='POST'||env?.OUTBOX_FIXTURE_ENABLED!=='true')return reply(404,{error:'Not found'});
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json'||request.headers.has('content-encoding'))return reply(415,{error:'Unsupported request'});
    const now=clock();if(!natural(now))return reply(503,{error:'Unavailable'});
    let authenticated,body;
    try{authenticated=await auth(request,env,now);if(!authenticated)return reply(401,{error:'Unauthorized'});
      body=command(authenticated.body,now);if(!body)return reply(400,{error:'Invalid operation'});}
    catch{return reply(400,{error:'Invalid request'});}
    try{
      const binding=env.OUTBOX_FIXTURE_DB,generation=env.OUTBOX_FIXTURE_GENERATION;
      if(!await admit(binding,generation,authenticated.nonce,now))return reply(409,{error:'Replay or rate limit'});
      const store=d1OutboxStore(binding,{generation,now:clock,budget:{run:fn=>fn()}});
      let result;
      switch(body.op){
        case 'status':result=await status(binding,generation);break;
        case 'get':result=await store.get(body.id)??null;break;
        case 'putIfAbsent':result=await store.putIfAbsent(body.row,now,body.capacity);break;
        case 'claim':result=await store.claim(body.id,Math.max(now,body.at),body.ciphertext);break;
        case 'revoke':result=await store.revoke(body.id,body.ciphertext);break;
        case 'settle':result=await store.settle(body.id,body.status,body.ciphertext);break;
        case 'acknowledge':result=await store.acknowledge(body.id,body.status,body.ciphertext);break;
      }
      return reply(200,{version:1,op:body.op,nonce:authenticated.nonce,durable:false,result});
    }catch{return reply(503,{error:'Outcome unverified',durable:false});}
  }};
}
export {createFixture,canonical,PATH};
export default createFixture();
