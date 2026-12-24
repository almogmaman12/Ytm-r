// Temporary scheduled-only synthetic wrapper. No HTTP capability endpoint,
// external fetch, production credentials, or database/route provisioning.
import {createWorker} from './worker.mjs';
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
].map(Object.freeze));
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
