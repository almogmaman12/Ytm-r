'use strict';
// Dedicated queue binding candidate only. Do NOT bind the existing D1 witness
// or application database. No application SQL or production credentials.
// The Worker must supply a D1 binding (not the REST SQL transport).
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const GENERATION=/^[a-f0-9]{64}$/;
const STATES=new Set(['queued','dispatching','uncertain','applied','conflict','revoked','expired']);
const TERMINAL=new Set(['conflict','revoked','expired']);
const CAPACITY=128;
const MAX_CIPHERTEXT=4096;
const PURPOSE='ytmr-d1-outbox-v1';
// Manual, separately authorized provisioning only, never executed by store.
const OUTBOX_D1_SCHEMA=`
CREATE TABLE outbox_marker (
 id INTEGER PRIMARY KEY CHECK(id=1),
 purpose TEXT NOT NULL CHECK(purpose='ytmr-d1-outbox-v1'),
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
// Exact binding identity, same SQL transaction and same primary session as
// mutation. A foreign application/witness table is a hard failure.
const guard=`(EXISTS(SELECT 1 FROM outbox_marker WHERE id=1 AND purpose='ytmr-d1-outbox-v1' AND generation=?)
 AND (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name<>'_cf_KV')=2
 AND (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('outbox_marker','outbox_operations'))=2
 AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger') AND name NOT GLOB 'sqlite_*')
 AND (SELECT count(*) FROM outbox_marker)=1)`;
const usable=row=>row&&typeof row.id==='string'&&UUID.test(row.id)&&typeof row.ciphertext==='string'&&
 row.ciphertext.length<=MAX_CIPHERTEXT&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>=0&&STATES.has(row.status);
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const fail=()=>Error('D1 outbox unavailable or outcome unverified');
const projection='id,expires_at AS expiresAt,ciphertext,status';

function d1OutboxStore(binding,{generation,now=Date.now,budget}={}){
  if(!GENERATION.test(generation||'')||typeof binding?.withSession!=='function'||typeof now!=='function'||
     !budget||typeof budget.run!=='function')throw fail();
  async function transact(commands){
    return budget.run(async()=>{
      try{
        const s=binding.withSession('first-primary');
        if(typeof s?.batch!=='function'||typeof s?.prepare!=='function')throw fail();
        const all=[[`SELECT CASE WHEN ${guard} THEN 1 ELSE 0 END AS authorized`,[generation]],...commands];
        const result=await s.batch(all.map(([sql,args])=>s.prepare(sql).bind(...args)));
        if(!Array.isArray(result)||result.length!==all.length||
          result.some(r=>r?.success!==true||!Array.isArray(r.results))||
          result[0].results.length!==1||result[0].results[0].authorized!==1)throw fail();
        return result.slice(1).map(r=>r.results);
      }catch{throw fail();}
    });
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
    const [rows]=await transact([[`SELECT ${projection} FROM outbox_operations WHERE id=? AND ${guard}`,[id,generation]]]);
    return readResult(rows,id);
  }
  async function putIfAbsent(row,_started,capacity){
    const record={id:row?.id,expiresAt:row?.expiresAt,ciphertext:row?.ciphertext,status:'queued'};
    if(!usable(record)||!Number.isSafeInteger(capacity)||capacity<1||capacity>CAPACITY)throw fail();
    const [inserted,existing]=await transact([
      [`INSERT INTO outbox_operations(id,expires_at,ciphertext,status)
        SELECT ?,?,?,'queued' WHERE ${guard}
        AND (SELECT count(*) FROM outbox_operations WHERE status<>'applied')<?
        ON CONFLICT(id) DO NOTHING RETURNING id`,[record.id,record.expiresAt,record.ciphertext,generation,capacity]],
      [`SELECT ${projection} FROM outbox_operations WHERE id=? AND ${guard}`,[record.id,generation]]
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
      AND expires_at>? AND ciphertext=? AND ${guard} RETURNING id`,[id,at,ciphertext,generation]]],id);
  }
  async function revoke(id,ciphertext){
    checkId(id);checkCipher(ciphertext);
    return changed([[`UPDATE outbox_operations SET status='revoked' WHERE id=? AND status='queued'
      AND ciphertext=? AND ${guard} RETURNING id`,[id,ciphertext,generation]]],id);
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
        AND ciphertext=? AND ${guard} RETURNING id`,[status,at,id,ciphertext,generation]],
      [`DELETE FROM outbox_operations WHERE ${guard} AND status='applied' AND id IN
        (SELECT id FROM outbox_operations WHERE status='applied'
         ORDER BY settled_at DESC,id DESC LIMIT -1 OFFSET 128)`,[generation]]
    ],id);
  }
  async function acknowledge(id,status,ciphertext){
    checkId(id);checkCipher(ciphertext);if(!TERMINAL.has(status))throw fail();
    // Trusted caller must verify the authoritative terminal receipt and fresh
    // owner authorization via createCloudOutbox. Never delete uncertain rows.
    return changed([[`DELETE FROM outbox_operations WHERE id=? AND status=? AND status IN ('conflict','revoked','expired')
      AND ciphertext=? AND ${guard} RETURNING id`,[id,status,ciphertext,generation]]],id);
  }
  return {durable:false,get,putIfAbsent,claim,revoke,settle,acknowledge};
}
module.exports={d1OutboxStore,OUTBOX_D1_SCHEMA,PURPOSE};
