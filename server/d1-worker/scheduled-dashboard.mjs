// Single-file synthetic dashboard fixture; no production API.
const createWorker=(()=>{
// Deliberately NOT an application SQL/ownership API. Bind only a dedicated
// synthetic database. No compatibility date or external library required.
const PATH='/v1/capability';
const encoder=new TextEncoder();
const MAX_BODY=512, MAX_SKEW=90;
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const unhex=value=>Uint8Array.from(value.match(/../g),v=>parseInt(v,16));
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
const canonical=(audience,stamp,nonce,hash)=>['ytmr-d1-capability-v1',audience,'POST',PATH,stamp,nonce,hash].join('\n');
const allowed=new Set(['health','verify-batch']);
async function boundedBody(request){
  const length=request.headers.get('content-length');
  if(length!==null&&(!/^\d{1,3}$/.test(length)||Number(length)>MAX_BODY))throw Error('Body limit');
  if(!request.body)throw Error('Missing body');
  const reader=request.body.getReader();
  const parts=[];let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BODY){await reader.cancel();throw Error('Body limit');}
      parts.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  return bytes;
}
async function authenticated(request,env,now){
  const audience=env?.CAPABILITY_AUDIENCE,secret=env?.CAPABILITY_HMAC_KEY;
  // Dedicated random key (32 bytes in hex) and endpoint-specific audience.
  // Never initialize this with a room token or provider token.
  if(!/^[a-z0-9-]{8,64}$/.test(audience||'')||!/^[a-f0-9]{64}$/.test(secret||''))return null;
  const stamp=request.headers.get('x-ytmr-timestamp'),nonce=request.headers.get('x-ytmr-nonce');
  const signature=request.headers.get('x-ytmr-signature');
  if(!/^\d{10}$/.test(stamp||'')||Math.abs(now-Number(stamp))>MAX_SKEW||
    !/^[0-9a-f]{64}$/.test(nonce||'')||!/^[a-f0-9]{64}$/.test(signature||''))return null;
  const bytes=await boundedBody(request);
  const digest=hex(await crypto.subtle.digest('SHA-256',bytes));
  const key=await crypto.subtle.importKey('raw',unhex(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('HMAC',key,unhex(signature),encoder.encode(canonical(audience,stamp,nonce,digest))))return null;
  const body=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(bytes));
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||
    body.version!==1||!allowed.has(body.op))return null;
  return {op:body.op,nonce};
}
function session(binding){
  if(typeof binding?.withSession!=='function')throw Error('Not a D1 binding');
  return binding.withSession('first-primary');
}
async function batch(s,commands){
  const results=await s.batch(commands.map(([sql,params=[]])=>{
    const stmt=s.prepare(sql);
    return params.length?stmt.bind(...params):stmt;
  }));
  if(!Array.isArray(results)||results.length!==commands.length||
    results.some(item=>item?.success!==true||!Array.isArray(item.results)))throw Error('D1 outcome unknown');
  return results.map(item=>item.results);
}
async function isolated(binding){
  // A missing marker, any existing application/witness relation or foreign
  // user table is a misconfiguration. Fail before mutating that database.
  const s=session(binding);
  const [tables,marker]=await batch(s,[
    ["SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name<>'_cf_KV' ORDER BY name"],
    ['SELECT purpose FROM capability_marker WHERE id=1']
  ]);
  if(tables.map(t=>t.name).join(',')!=='capability_marker,capability_probe,capability_requests'||
    marker.length!==1||marker[0].purpose!=='ytmr-d1-capability-v1')throw Error('Database is not isolated');
}
async function claim(binding,nonce,now){
  // A durable unique nonce and both rate budgets are checked in ONE write.
  // Cleanup is strictly bounded and pertains only to old synthetic rows.
  const s=session(binding);
  const [rows]=await batch(s,[
    [`INSERT OR IGNORE INTO capability_requests(nonce,accepted)
      SELECT ?1,?2
      WHERE (SELECT COUNT(*) FROM capability_requests WHERE accepted>=?3)<2
      AND (SELECT COUNT(*) FROM capability_requests WHERE accepted>=?4)<12
      RETURNING nonce`,[nonce,now,now-60,now-3600]],
    ['DELETE FROM capability_requests WHERE nonce IN (SELECT nonce FROM capability_requests WHERE accepted<?1 LIMIT 16)',[now-3600]],
    ['DELETE FROM capability_probe WHERE id IN (SELECT id FROM capability_probe WHERE created<?1 LIMIT 16)',[now-3600]]
  ]);
  return rows.length===1&&rows[0].nonce===nonce;
}
async function checkRows(binding,ids,expected){
  const [rows]=await batch(session(binding),[
    ['SELECT id,value FROM capability_probe WHERE id IN (?1,?2) ORDER BY id',ids]
  ]);
  return rows.map(row=>row.id).join(',')===expected.join(',')&&rows.every(row=>row.value===1);
}
async function verifyBatch(binding,nonce,now){
  const ids=[nonce+':a',nonce+':b'];const [a,b]=ids;
  const insert=id=>['INSERT INTO capability_probe(id,value,created) VALUES (?1,1,?2)',[id,now]];
  let failed=false;
  try{
    // A check constraint must abort BOTH statements: a fresh primary session
    // confirms the first valid insert never survived the failing second one.
    try{
      await batch(session(binding),[insert(a),
        ['INSERT INTO capability_probe(id,value,created) VALUES (?1,2,?2)',[b,now]]]);
    }catch(error){
      // A network failure or unknown batch result is not evidence of rollback.
      failed=typeof error?.message==='string'&&/CHECK constraint failed|SQLITE_CONSTRAINT_CHECK/i.test(error.message);
    }
    if(!failed||!await checkRows(binding,ids,[]))throw Error('Rollback not proven');
    // Confirm committed rows by reading from a new primary session.
    await batch(session(binding),[insert(a),insert(b)]);
    if(!await checkRows(binding,ids,ids))throw Error('Commit not proven');
  }finally{
    await batch(session(binding),[['DELETE FROM capability_probe WHERE id IN (?1,?2)',ids]]);
  }
  if(!await checkRows(binding,ids,[]))throw Error('Cleanup not proven');
  return {atomicCommit:true,atomicRollback:true,cleanup:true};
}
function createWorker(clock=Date.now){
  return {async fetch(request,env){
    const url=new URL(request.url);
    if(url.protocol!=='https:'||url.pathname!==PATH||url.search||request.method!=='POST')return reply(404,{error:'Not found'});
    if(request.headers.get('content-type')?.split(';',1)[0].toLowerCase()!=='application/json'||
      request.headers.has('content-encoding'))return reply(415,{error:'Unsupported request'});
    const now=Math.floor(clock()/1000);
    let auth;
    try{auth=await authenticated(request,env,now);}catch{return reply(400,{error:'Invalid request'});}
    if(!auth)return reply(401,{error:'Unauthorized'});
    try{
      const binding=env.CAPABILITY_DB;
      // Never bind or inspect an application's database as a fallback.
      await isolated(binding);
      if(!await claim(binding,auth.nonce,now))return reply(409,{error:'Request replayed or rate-limited'});
      const result=auth.op==='verify-batch'?await verifyBatch(binding,auth.nonce,now):{};
      return reply(200,{version:1,op:auth.op,nonce:auth.nonce,isolated:true,primarySession:true,
        ...result,productionEligible:false});
    }catch{
      // Never echo a provider message, SQL, identifiers, binding or credentials.
      return reply(503,{error:'Capability not verified',productionEligible:false});
    }
  }};
}
return createWorker;

})();
// Temporary scheduled-only synthetic wrapper. No HTTP capability endpoint,
// external fetch, production credentials, or database/route provisioning.

const PURPOSE='ytmr-d1-capability-v1',AUDIENCE='scheduled-capability-fixture';
const PATH='/v1/capability',BODY='{"version":1,"op":"verify-batch"}';
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const validMinute=x=>Number.isSafeInteger(x)&&x>0&&x%60000===0;
const validTarget=x=>typeof x==='string'&&/^[1-9][0-9]{12}$/.test(x)&&validMinute(Number(x));
const fixedReply=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}});
// Fixed reviewed schema, derived from the alternative migration. Exact
// sqlite_schema definitions verify columns/types, constraints, keys and
// indexes. No provider-specific PRAGMA dependency or permissive type guesses.
// SQL normalization differences on a real binding fail closed.
const expectedSchema=Object.freeze([
  ['table','capability_marker','capability_marker',`CREATE TABLE capability_marker (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  purpose TEXT NOT NULL CHECK (purpose = 'ytmr-d1-capability-v1'),
  target_minute INTEGER NOT NULL CHECK (target_minute > 0 AND target_minute % 60000 = 0),
  state TEXT NOT NULL CHECK (state IN ('pending','running','verified','blocked')),
  completed_at INTEGER CHECK (completed_at IS NULL OR completed_at >= target_minute)
)`],
  ['table','capability_requests','capability_requests',`CREATE TABLE capability_requests (
  nonce TEXT PRIMARY KEY CHECK (length(nonce) = 64),
  accepted INTEGER NOT NULL
)`],
  ['index','capability_requests_accepted','capability_requests','CREATE INDEX capability_requests_accepted ON capability_requests(accepted)'],
  ['table','capability_probe','capability_probe',`CREATE TABLE capability_probe (
  id TEXT PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value = 1),
  created INTEGER NOT NULL
)`],
  ['index','capability_probe_created','capability_probe','CREATE INDEX capability_probe_created ON capability_probe(created)']
].map(row=>Object.freeze([row[0],row[1],row[2],row[3].replace(/\n/g,'')])));
function schemaGuard(offset){
  // Check all schema objects, not just table names. SQLite-reserved internal
  // objects and the provider's actual KV table are exempt; an identically
  // named view, trigger or extra index is not exempt.
  const expected=expectedSchema.map((_,i)=>{
    const n=offset+i*4;
    return `EXISTS(SELECT 1 FROM sqlite_schema WHERE type=?${n} AND name=?${n+1} AND tbl_name=?${n+2} AND sql=?${n+3})`;
  });
  return `(SELECT COUNT(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'
      AND NOT (name='_cf_KV' AND type='table' AND tbl_name='_cf_KV'))=${expectedSchema.length}
    AND ${expected.join(' AND ')}`;
}
const schemaBindings=expectedSchema.flat();
function primary(binding){if(typeof binding?.withSession!=='function')throw Error('D1 binding unavailable');return binding.withSession('first-primary');}
async function run(binding,commands){
  const s=primary(binding),results=await s.batch(commands.map(([sql,args=[]])=>{const q=s.prepare(sql);return args.length?q.bind(...args):q;}));
  if(!Array.isArray(results)||results.length!==commands.length||results.some(x=>x?.success!==true||!Array.isArray(x.results)))throw Error('D1 outcome unknown');
  return results.map(x=>x.results);
}
async function sign(now){
  const secret=crypto.getRandomValues(new Uint8Array(32));
  const nonce=hex(crypto.getRandomValues(new Uint8Array(32)));
  const stamp=String(Math.floor(now/1000));
  const digest=hex(await crypto.subtle.digest('SHA-256',encoder.encode(BODY)));
  const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=hex(await crypto.subtle.sign('HMAC',key,encoder.encode([PURPOSE,AUDIENCE,'POST',PATH,stamp,nonce,digest].join('\n'))));
  return {nonce,key:hex(secret),request:new Request('https://fixture.invalid'+PATH,{method:'POST',
    headers:{'content-type':'application/json','x-ytmr-timestamp':stamp,'x-ytmr-nonce':nonce,'x-ytmr-signature':signature},body:BODY})};
}
const responseVerified=(r,nonce)=>!!r&&Object.keys(r).length===9&&r.version===1&&r.op==='verify-batch'&&r.nonce===nonce&&
  r.isolated===true&&r.primarySession===true&&r.atomicCommit===true&&r.atomicRollback===true&&r.cleanup===true&&r.productionEligible===false;
export function createScheduledFixture(clock=Date.now){
  async function scheduled(controller,env){
    // Require both deployment's explicit minute and independent marker's
    // exact minute. A late/early invocation never touches a binding.
    const raw=env?.CAPABILITY_TARGET_MINUTE,at=clock();
    if(!validTarget(raw)||controller?.scheduledTime!==Number(raw)||!Number.isSafeInteger(at)||
      at<Number(raw)||at-Number(raw)>=60000)return;
    const target=Number(raw),binding=env.CAPABILITY_DB;
    try{
      const [claimed]=await run(binding,[[`UPDATE capability_marker SET state='running'
        WHERE id=1 AND purpose=?1 AND target_minute=?2 AND state='pending' AND completed_at IS NULL AND ${schemaGuard(3)}
        AND NOT EXISTS(SELECT 1 FROM capability_requests) AND NOT EXISTS(SELECT 1 FROM capability_probe)
        RETURNING state`,[PURPOSE,target,...schemaBindings]]]);
      // Loss of claim acknowledgement is never retried or adopted.
      if(claimed.length!==1||claimed[0].state!=='running')return;
    }catch{return;}
    let verified=false,nonce='';
    try{
      const signed=await sign(clock());nonce=signed.nonce;
      // Actual existing capability handler, same D1 binding, ephemeral
      // self-signing HMAC. Neither key nor signed request leaves this isolate.
      const res=await createWorker(clock).fetch(signed.request,{
        CAPABILITY_DB:binding,CAPABILITY_AUDIENCE:AUDIENCE,CAPABILITY_HMAC_KEY:signed.key});
      verified=res.status===200&&responseVerified(await res.json(),nonce);
    }catch{}
    try{
      const completed=clock();
      if(!Number.isSafeInteger(completed)||completed<target||completed-target>120000)return;
      // Persist only a bounded result enum. Success also requires fresh
      // primary evidence the nonce was consumed exactly once and all probe
      // rows are absent. Never export the nonce, payload or any credentials.
      const [rows]=await run(binding,[[`UPDATE capability_marker
        SET state=CASE WHEN ?1=1 AND EXISTS(SELECT 1 FROM capability_requests WHERE nonce=?2)
          AND (SELECT COUNT(*) FROM capability_requests)=1 AND NOT EXISTS(SELECT 1 FROM capability_probe)
          THEN 'verified' ELSE 'blocked' END,completed_at=?3
        WHERE id=1 AND purpose=?4 AND target_minute=?5 AND state='running' AND completed_at IS NULL AND ${schemaGuard(6)}
        RETURNING state`,[verified?1:0,nonce,completed,PURPOSE,target,...schemaBindings]]]);
      if(rows.length!==1||!['verified','blocked'].includes(rows[0].state))return;
      const [readback]=await run(binding,[['SELECT state,completed_at FROM capability_marker WHERE id=1 AND purpose=?1 AND target_minute=?2',[PURPOSE,target]]]);
      if(readback.length!==1||readback[0].state!==rows[0].state||readback[0].completed_at!==completed)return;
    }catch{/* Uncertain outcome: leave durable state, never rerun. */}
  }
  return {fetch:fixedReply,scheduled};
}
export default createScheduledFixture();
