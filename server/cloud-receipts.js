'use strict';
// Gated PostgreSQL replay implementation. The injected transaction must
// already hold the current writer guard, with D1 confirmation and local
// writer_epoch set. Receipt and mutation are in the same application tables
// replicated by the existing seal. Never replay on a cache or read replica.
const {cleanLayout}=require('./phone-layout');
const {validVersion,requestDigest,validateReceipt}=require('./cloud-layout-intent');
function receiptKey(op){
  if(!Number.isSafeInteger(op?.expiresAt)||!validVersion(op.expectedVersion)||op.digest!==requestDigest(op))throw Error('Receipt binding mismatch');
  return 'layout-receipt:'+op.operationId;
}
function layoutReceipts({fenced,read,authorizeLocked}){
  if(![fenced,read,authorizeLocked].every(f=>typeof f==='function'))throw Error('Missing transaction boundary');
  async function find(q,op){
    const rows=await q('SELECT data::text AS data FROM ytmr_private_config_v1 WHERE name=$1',[receiptKey(op)]);
    if(!Array.isArray(rows)||rows.length>1)throw Error('Receipt conflict');
    if(!rows.length)return null;
    const proof=JSON.parse(rows[0].data);
    validateReceipt(proof,op);
    return proof;
  }
  // Trusted internal reconciliation only; the supplied read must be authoritative.
  // This is not an owner-facing lookup and must never be exposed as an endpoint.
  const lookupReceipt=op=>find(read,op);
  async function confirmOwner(q,op){
    if(await authorizeLocked(q,{scope:op.scope,owner:op.owner})!==true)throw Error('Receipt authorization unconfirmed');
  }
  const applyLayoutOnce=op=>fenced(async q=>{
    const previous=await find(q,op);
    if(previous){await confirmOwner(q,op);return previous;}
    const {operationId,scope,owner,expectedVersion,digest}=op;
    const result={operationId,scope,owner,expectedVersion,digest};
    const allowed=await authorizeLocked(q,{scope,owner});
    if(typeof allowed!=='boolean')throw Error('Owner unavailable');
    if(!allowed)result.status='revoked';
    else{
      const [entry]=await q(`UPDATE ytmr_phone_layout_v1 SET layout=$2::jsonb,
        updated=GREATEST(updated+1,floor(extract(epoch from clock_timestamp())*1000)::bigint),
        lease_until=clock_timestamp()+interval '6 seconds'
        WHERE room=$1 AND updated=$3::bigint AND (lease_until IS NULL OR lease_until<=clock_timestamp())
        AND clock_timestamp()<to_timestamp($4::bigint/1000.0)
        RETURNING updated::text AS version`,[scope,JSON.stringify(cleanLayout(op.layout)),expectedVersion,String(op.expiresAt)]);
      if(entry){result.status='applied';result.version=entry.version;}
      else{
        const [row]=await q('SELECT clock_timestamp()>=to_timestamp($1::bigint/1000.0) AS expired',[String(op.expiresAt)]);
        result.status=row.expired?'expired':'conflict';
      }
    }
    validateReceipt(result,op);
    // Do not disclose or commit a tentative authorized result after withdrawal.
    // Existing first-time revoked terminal metadata is retained for internal reconciliation.
    if(allowed===true)await confirmOwner(q,op);
    // A racing duplicate must abort the transaction, not silently commit.
    await q('INSERT INTO ytmr_private_config_v1(name,data) VALUES ($1,$2::jsonb)',[receiptKey(op),JSON.stringify(result)]);
    if(allowed===true)await confirmOwner(q,op);
    return result;
  });
  return {applyLayoutOnce,lookupReceipt};
}
module.exports={layoutReceipts};
