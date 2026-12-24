'use strict';
// Inactive dedicated Turso queue candidate; no generic SQL endpoint, remote
// calls or automatic provisioning on import. Only a preauthorized server may
// construct a store with a dedicated queue database credential.
const {turso}=require('./cloud-atomic');
const {endpoint}=require('./cloud-probes');
const MAX_RESPONSE=65536;
const COST=Object.freeze({requests:1,rowsRead:8192,rowsWritten:16});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const GENERATION=/^[a-f0-9]{64}$/;
const STATES=new Set(['queued','dispatching','uncertain','applied','conflict','revoked','expired']);
const TERMINAL=new Set(['conflict','revoked','expired']);
const CAPACITY=128;
const MAX_CIPHERTEXT=4096;
const PURPOSE='ytmr-turso-outbox-v1';
// Manual, separately authorized provisioning only, never executed by store.
const OUTBOX_TURSO_SCHEMA=`
CREATE TABLE outbox_marker (
 id INTEGER PRIMARY KEY CHECK(id=1),
 purpose TEXT NOT NULL CHECK(purpose='ytmr-turso-outbox-v1'),
 generation TEXT NOT NULL CHECK(length(generation)=64)
) STRICT;
CREATE TABLE outbox_operations (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 expires_at INTEGER NOT NULL CHECK(expires_at>=0),
 ciphertext TEXT NOT NULL CHECK(length(ciphertext)<=4096),
 status TEXT NOT NULL CHECK(status IN ('queued','dispatching','uncertain','applied','conflict','revoked','expired')),
 settled_at INTEGER CHECK(settled_at>=0)
) STRICT;
CREATE INDEX outbox_history ON outbox_operations(status,settled_at,id);`;
// Exact binding identity, same atomic server-side Hrana transaction as
// mutation. A foreign application/witness table is a hard failure.
const guard=`(EXISTS(SELECT 1 FROM outbox_marker WHERE id=1 AND purpose='ytmr-turso-outbox-v1' AND generation=?)
 AND (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*')=2
 AND (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('outbox_marker','outbox_operations'))=2
 AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger') AND name NOT GLOB 'sqlite_*')
 AND (SELECT count(*) FROM outbox_marker)=1
 AND (SELECT count(*) FROM (SELECT id FROM outbox_operations LIMIT 257))<=256)`;
const stable=`(${guard}
 AND (SELECT count(*) FROM (SELECT id FROM outbox_operations WHERE status='applied' LIMIT 129))<=128
 AND (SELECT count(*) FROM (SELECT id FROM outbox_operations WHERE status<>'applied' LIMIT 129))<=128)`;
const usable=row=>row&&typeof row.id==='string'&&UUID.test(row.id)&&typeof row.ciphertext==='string'&&
 row.ciphertext.length<=MAX_CIPHERTEXT&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>=0&&STATES.has(row.status);
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const fail=()=>Error('Turso outbox unavailable or outcome unverified');
const projection='id,expires_at AS expiresAt,ciphertext,status';

function tursoOutboxStore(sendBatch,{generation,now=Date.now,budget}={}){
  if(!GENERATION.test(generation||'')||typeof sendBatch!=='function'||typeof now!=='function'||
     typeof budget?.reserve!=='function')throw fail();
  const run=turso(sendBatch);
  async function transact(commands){
    // Reserve conservatively before every transaction. The production quota
    // manager must use fresh provider allowance evidence, account-wide
    // budgeting and sufficient primary/witness reserves. This candidate
    // does not infer headroom from local successful requests.
    if(await budget.reserve({...COST})!==true)throw fail();
    try{
      const all=[[`SELECT CASE WHEN ${stable} THEN 1 ELSE 0 END AS authorized`,[generation]],...commands];
      const result=await run(all.map(([sql,params])=>({sql,params})));
      if(!Array.isArray(result)||result.length!==all.length||result.some(r=>!Array.isArray(r))||
        result[0].length!==1||result[0][0].authorized!==1)throw fail();
      return result.slice(1);
    }catch{throw fail();}
  }
  function checkId(id){if(typeof id!=='string'||!UUID.test(id))throw fail();}
  function checkCipher(ciphertext){if(typeof ciphertext!=='string'||ciphertext.length>MAX_CIPHERTEXT)throw fail();}
  function readResult(rows,id){
    if(rows.length===0)return undefined;
    if(rows.length!==1||!usable(rows[0])||rows[0].id!==id)throw fail();
    return rows[0];
  }
  async function get(id){
    checkId(id);
    const [rows]=await transact([[`SELECT ${projection} FROM outbox_operations WHERE id=? AND ${stable}`,[id,generation]]]);
    return readResult(rows,id);
  }
  async function putIfAbsent(row,_started,capacity){
    const record={id:row?.id,expiresAt:row?.expiresAt,ciphertext:row?.ciphertext,status:'queued'};
    if(!usable(record)||!Number.isSafeInteger(capacity)||capacity<1||capacity>CAPACITY)throw fail();
    const [inserted,existing]=await transact([
      [`INSERT INTO outbox_operations(id,expires_at,ciphertext,status)
        SELECT ?,?,?,'queued' WHERE ${stable}
        AND (SELECT count(*) FROM outbox_operations WHERE status<>'applied')<?
        ON CONFLICT(id) DO NOTHING RETURNING id`,[record.id,record.expiresAt,record.ciphertext,generation,capacity]],
      [`SELECT ${projection} FROM outbox_operations WHERE id=? AND ${stable}`,[record.id,generation]]
    ]);
    const found=readResult(existing,record.id);
    if(inserted.length===0)return found?'existing':'full';
    if(inserted.length!==1||inserted[0].id!==record.id||!found||found.ciphertext!==record.ciphertext||
       found.expiresAt!==record.expiresAt||found.status!=='queued')throw fail();
    return 'inserted';
  }
  async function changed(commands,id){
    const [rows]=await transact(commands);
    if(rows.length>1||rows.length===1&&rows[0].id!==id)throw fail();
    return rows.length===1;
  }
  async function claim(id,at,ciphertext){
    checkId(id);checkCipher(ciphertext);if(!integer(at))throw fail();
    return changed([[`UPDATE outbox_operations SET status='dispatching' WHERE id=? AND status='queued'
      AND expires_at>? AND ciphertext=? AND ${stable} RETURNING id`,[id,at,ciphertext,generation]]],id);
  }
  async function revoke(id,ciphertext){
    checkId(id);checkCipher(ciphertext);
    return changed([[`UPDATE outbox_operations SET status='revoked' WHERE id=? AND status='queued'
      AND ciphertext=? AND ${stable} RETURNING id`,[id,ciphertext,generation]]],id);
  }
  async function settle(id,status,ciphertext){
    checkId(id);checkCipher(ciphertext);
    if(!STATES.has(status)||status==='queued'||status==='dispatching')throw fail();
    const at=now();if(!integer(at))throw fail();
    // The core may mark applied only with an independently verified receipt.
    // Preserve all ambiguous/nonapplied outcomes. Keep bounded recent applied
    // history; duplicate prevention lives in the authoritative receipt table.
    return changed([
      [`UPDATE outbox_operations SET status=?,settled_at=? WHERE id=? AND status IN ('dispatching','uncertain')
        AND ciphertext=? AND ${stable} RETURNING id`,[status,at,id,ciphertext,generation]],
      [`DELETE FROM outbox_operations WHERE ${guard} AND status='applied' AND changes()=1 AND id IN
        (SELECT id FROM outbox_operations WHERE status='applied'
         ORDER BY settled_at DESC,id DESC LIMIT 1 OFFSET 128)`,[generation]]
    ],id);
  }
  async function acknowledge(id,status,ciphertext){
    checkId(id);checkCipher(ciphertext);if(!TERMINAL.has(status))throw fail();
    // Trusted caller must verify the authoritative terminal receipt and fresh
    // owner authorization via createCloudOutbox. Never delete uncertain rows.
    return changed([[`DELETE FROM outbox_operations WHERE id=? AND status=? AND status IN ('conflict','revoked','expired')
      AND ciphertext=? AND ${stable} RETURNING id`,[id,status,ciphertext,generation]]],id);
  }
  return {durable:false,get,putIfAbsent,claim,revoke,settle,acknowledge};
}
async function bounded(response){
  const stream=response.body?.getReader?.();
  if(!stream)throw fail();
  let total=0;const chunks=[];
  try{
    for(;;){const {done,value}=await stream.read();if(done)break;
      total+=value.byteLength;if(total>MAX_RESPONSE){await stream.cancel();throw fail();}chunks.push(Buffer.from(value));}
  }finally{stream.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// Dedicated remote factory, no generic SQL interface is exposed to callers.
function createTursoOutbox({env=process.env,generation=env.TURSO_QUEUE_GENERATION,budget,now=Date.now,fetchImpl=globalThis.fetch}={}){
  const origin=endpoint(env.TURSO_QUEUE_DATABASE_URL||'','.turso.io',true);
  const active=endpoint(env.TURSO_DATABASE_URL||'','.turso.io',true);
  const token=env.TURSO_QUEUE_AUTH_TOKEN;
  if(origin===active||typeof token!=='string'||!token||token===env.TURSO_AUTH_TOKEN||
     token.length>8192||/[\r\n\0]/.test(token))throw fail();
  return tursoOutboxStore(async batch=>{
    try{
      const response=await fetchImpl(origin+'/v2/pipeline',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({requests:[{type:'batch',batch},{type:'close'}]})});
      if(!response.ok||response.redirected)throw fail();
      const {results}=await bounded(response);
      if(!Array.isArray(results)||results.length!==2||results[0]?.type!=='ok'||
         results[0].response?.type!=='batch'||results[1]?.type!=='ok')throw fail();
      return results[0].response.result;
    }catch{throw fail();}
  },{generation,budget,now});
}
module.exports={tursoOutboxStore,createTursoOutbox,OUTBOX_TURSO_SCHEMA,PURPOSE,COST};
