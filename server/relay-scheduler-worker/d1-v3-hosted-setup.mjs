// Build a disposable, setup-only Worker source from the reproducible plan.
// No remote calls, credentials, or production bindings in this generator.
import {createHash} from 'node:crypto';
import {prepareD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';
const digest=x=>createHash('sha256').update(x).digest('hex');
const roles=['app','control','authority'];
const bindings=['D1_V3_APP_DB','D1_V3_CONTROL_DB','D1_V3_AUTHORITY_DB'];
export const setupPath='/v1/isolated-setup';
export async function buildHostedSetup(plan) {
  const exact=await prepareD1HostedRehearsal({namespace:plan?.descriptor?.namespace,generation:plan?.descriptor?.generation});
  if(JSON.stringify(exact)!==JSON.stringify(plan))throw Error('Unexpected setup plan');
  // Authorization is exact plan digest and path; HMAC secret is independently
  // supplied to this temporary Worker, never part of its reproducible source.
  const source=`const P=${JSON.stringify({planDigest:exact.planDigest,setupDigest:exact.descriptor.setupDigest,setup:roles.map(r=>exact.setup[r]),bindings,worker:exact.descriptor.worker})};
const PATH=${JSON.stringify(setupPath)};
const reply=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'}});
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
export default {async fetch(req,env){
  // A single fixed action, no body or externally selected binding/SQL.
  const u=new URL(req.url),now=Date.now(),start=Number(env.D1_V3_START_MS),end=Number(env.D1_V3_END_MS);
  if(req.method!=='POST'||u.pathname!==PATH||u.search||req.body!==null||env.D1_V3_ENABLED!=='1'||env.D1_V3_AUDIENCE!==P.worker||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end-start>1800000||now<start||now>=end||!hex(env.D1_V3_HMAC_KEY))return reply(404,{ok:false});
  const mac=req.headers.get('authorization')?.match(/^Setup ([0-9a-f]{64})$/)?.[1];
  if(!hex(mac))return reply(404,{ok:false});
  const bytes=x=>new Uint8Array(x.match(/../g).map(v=>parseInt(v,16)));
  const key=await crypto.subtle.importKey('raw',bytes(env.D1_V3_HMAC_KEY),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('HMAC',key,bytes(mac),new TextEncoder().encode(P.planDigest+'|'+P.setupDigest+'|'+PATH+'|'+start+'|'+end)))return reply(404,{ok:false});
  try{
    // Check every exact binding before modifying any of them. Each SQL batch
    // contains unconditional CREATE TABLE and seeds; replay/concurrency fails
    // transactionally even if another request raced the emptiness reads.
    const dbs=P.bindings.map(n=>env[n]);
    let rowsRead=0,rowsWritten=0,storageBytes=0;
    for(const db of dbs){
      if(!db?.prepare||!db?.batch)throw Error();
      const r=await db.prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT IN ('_cf_KV') LIMIT 1").all();
      if(!r.success||!Array.isArray(r.results)||r.results.length||!Number.isSafeInteger(r.meta?.rows_read)||r.meta.rows_read<0)throw Error();
      rowsRead+=r.meta.rows_read;
    }
    for(let i=0;i<dbs.length;i++){
      if(Date.now()>=end)throw Error();
      const results=await dbs[i].batch(P.setup[i].map(({sql,params})=>params.length?dbs[i].prepare(sql).bind(...params):dbs[i].prepare(sql)));
      if(!Array.isArray(results)||results.length!==P.setup[i].length)throw Error();
      for(const x of results){
        if(!x.success||![x.meta?.rows_read,x.meta?.rows_written,x.meta?.size_after].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error();
        rowsRead+=x.meta.rows_read;rowsWritten+=x.meta.rows_written;
      }
      storageBytes+=results.at(-1).meta.size_after;
    }
    return reply(200,{ok:true,planDigest:P.planDigest,setupDigest:P.setupDigest,rowsRead,rowsWritten,storageBytes});
  }catch{return reply(409,{ok:false,quarantine:true});}
}};
`;
  return Object.freeze({source,setupPath,planDigest:exact.planDigest,sourceDigest:digest(source),productionEligible:false});
}
